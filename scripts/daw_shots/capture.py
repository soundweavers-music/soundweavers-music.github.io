"""課程截圖產生器：把織音 DAW 的介面操作到指定狀態，用 2 倍解析度截下來。

流程
----
1. 由 daw-studio/index.html 產生 daw-studio/_shot.html（底線開頭，建置時會跳過），
   在最後多掛一段 harness，照 ?do= 的指令把介面操作到指定狀態。
2. 本腳本起一個伺服器：頁面把 /__SLOW__ 這張圖當作「還沒好」的信號，
   等 harness 做完才 fetch /__READY__，伺服器才放行 /__SLOW__，Chrome 這時才截圖。
   （--screenshot 是在 load 事件後拍的，用這個辦法就能精準等到狀態就位。）
3. 輸出 work/daw-shots/raw/<name>.png（產物，不進版控）（2800×1680，等於 1400×840 的兩倍）。

用法
----
    python scripts/daw_shots/capture.py            # 全部
    python scripts/daw_shots/capture.py mixer eq   # 只拍指定幾張
"""
import functools
import http.server
import os
import pathlib
import re
import shutil
import socketserver
import subprocess
import sys
import threading
import time

BASE = pathlib.Path(__file__).resolve().parent.parent.parent
SHOTS = BASE / "work" / "daw-shots"
EN = os.environ.get("DAW_SHOT_LANG") == "en"   # 英文版課程的截圖
RAW = SHOTS / ("raw-en" if EN else "raw")
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
PORT = 8781
# Chrome 的 --window-size 是「視窗」尺寸，不是視窗區：實測內縮 (22, 154)。
W, H, DPR = 1400, 840, 2
# `--headless=new` 的 --window-size 就是「視窗區」（沒有標題列），所以直接等於 W、H。
# 舊版寫成 W+22、H+154，那是舊的 --headless 的內縮值；換成 new 之後截圖會多出
# 右邊 22px、下面 154px，figures.py 再裁掉 → 標註座標全部對不上（狀態列被裁掉）。
WIN_W, WIN_H = W, H

READY = threading.Event()
_SLOW = {"released": False}
RECTS = {"data": None}

# 注意：DAW 的 CSP 是 script-src 'self'，行內腳本會被擋掉，所以要放成外部檔案
HARNESS_TAG = '<script type="module" src="_shot.js"></script>'

HARNESS = """import { newFx, FX_ORDER } from './js/effects.js';
import { toggleArranger } from './js/arranger-ui.js';
import { exportAudio } from './js/exporter.js';
import { engine } from './js/engine.js';
import { detectAndApply } from './js/chord-ui.js';
import { importAudioFiles } from './js/project-io.js';
import { encodeWav } from './js/util.js';
import { analyze } from './js/loudness.js';
import { buildMp4 } from './js/mp4-writer.js';
import { importVideoFiles } from './js/video.js';
// 課程截圖用：照 ?do= 的指令把介面操作到指定狀態，好了才通知伺服器放行截圖
const P = new URLSearchParams(location.search);
const acts = (P.get('do') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

// ── 設定對話框：只改輸出裝置時，提示訊息對不對 ──────────────────
async function runToastTest() {
  const log = [];
  const push = function (m) { log.push(m); window.__shotErr = log.join(' ｜ '); };
  localStorage.setItem('daw.latencyHint', 'interactive');
  document.getElementById('btnSettings').click();
  await sleep(400);
  // 關掉選單再開裝置對話框
  document.body.click();
  await sleep(200);
  const d = document.getElementById('dlgDevices');
  if (!d) { push('找不到裝置對話框'); return; }
  d.showModal();
  await sleep(300);
  const lat = d.querySelector('[name=lat]');
  push('對話框開啟時 lat=' + (lat ? lat.value : 'N/A'));
  if (lat) lat.value = 'interactive';          // 沒有改延遲，只按確定
  const toastEl = document.getElementById('toast');
  const seen = [];
  const mo = new MutationObserver(function () {
    const s = (toastEl.textContent || '').trim();
    if (s && seen.indexOf(s) < 0) seen.push(s);
  });
  if (toastEl) mo.observe(toastEl, { childList: true, characterData: true, subtree: true, attributes: true });
  d.returnValue = 'ok';
  d.close();
  await sleep(3000);
  if (mo) mo.disconnect();
  push('按下確定後跳出的提示：' + (seen.length ? JSON.stringify(seen) : '(沒有抓到)'));
}

// ── 監聽器外漏巡檢：面板開關十次，看 store 上的監聽會不會越疊越多 ──
async function runLeakTest() {
  const E = window.__ERRS, D = window.__daw, st = D.store;
  const log = [];
  const push = function (m) { log.push(m); window.__shotErr = log.join(' ｜ '); };
  const added = {}, removed = {};
  const oa = EventTarget.prototype.addEventListener;
  const orm = EventTarget.prototype.removeEventListener;
  const track = function (self, type, fn, o) {
    if (self === st) {
      added[type] = (added[type] || 0) + 1;
      if (window.__onStore) window.__onStore[type] = (window.__onStore[type] || 0) + 1;
    }
  };
  EventTarget.prototype.addEventListener = function (type, fn, o) { track(this, type); return oa.call(this, type, fn, o); };
  EventTarget.prototype.removeEventListener = function (type, fn, o) {
    if (this === st) removed[type] = (removed[type] || 0) + 1;
    return orm.call(this, type, fn, o);
  };
  window.__onStore = {};
  const base = Object.assign({}, window.__onStore);

  const cycle = async function (fn, times) {
    for (let i = 0; i < times; i++) { await fn(); await sleep(80); }
  };
  const N = 30;
  await cycle(function () { document.getElementById('btnMixer').click(); }, N);
  await cycle(function () { document.getElementById('btnMaster').click(); }, N);
  await cycle(function () { D.toggleArranger(true); D.toggleArranger(false); }, N / 2);
  const midiClip = st.project.tracks.reduce(function (a, x) { return a || (x.clips || []).find(function (c) { return c.notes; }); }, null);
  if (midiClip) await cycle(function () { D.openPianoRoll(midiClip.id); }, 20);

  const diff = {};
  for (const k in window.__onStore) {
    const d = window.__onStore[k] - (base[k] || 0);
    if (d) diff[k] = d;
  }
  push(N + ' 次開關後新增在 store 上的監聽：' + (Object.keys(diff).length ? JSON.stringify(diff) : '沒有'));
  push('移除：' + (Object.keys(removed).length ? JSON.stringify(removed) : '沒有'));
  EventTarget.prototype.addEventListener = oa;
  EventTarget.prototype.removeEventListener = orm;
  push('完成');
}

// ── 智慧創作巡檢：一鍵完成＋輸出音檔的按鈕真的接上了嗎 ──────────────
async function runAiTest() {
  const E = window.__ERRS, st = window.__daw.store;
  const log = [];
  const push = function (m) { log.push(m); window.__shotErr = log.join(' ｜ '); };
  const clipCount = function () { return st.project.tracks.reduce(function (a, x) { return a + x.clips.length; }, 0); };
  document.getElementById('btnAI').click();
  await sleep(600);
  const tab = document.querySelector('.aiw-tabs [data-tab=compose]');
  if (!tab) { push('!! 找不到 ③ 智慧創作分頁'); return; }
  tab.click();
  await sleep(500);
  const btn = document.querySelector('.aic-all');
  if (!btn) { push('!! 找不到「一鍵完成」按鈕'); return; }
  push('按鈕：' + btn.textContent.trim() + '｜風格選單 ' +
       (document.querySelector('.aic-style') ? document.querySelector('.aic-style').options.length + ' 個' : '不見了') +
       '｜輸出鈕 ' + (document.querySelector('.aic-wav') ? '有' : '不見了'));
  const t0 = Date.now();
  btn.click();
  await sleep(3000);
  const arrClips = st.project.tracks.reduce(function (a, x) {
    return a + x.clips.filter(function (c) { return c.aiArr; }).length;
  }, 0);
  const melTrack = st.project.tracks.find(function (x) { return x.aiMelody; });
  push('一鍵完成：' + (Date.now() - t0) + ' ms，伴奏片段 ' + arrClips + ' 個，' +
       (melTrack ? '主旋律軌「' + melTrack.name + '」' + melTrack.clips.length + ' 個片段' : '!! 沒有主旋律軌') +
       '，和弦 ' + (st.project.chords || []).length + ' 個');
  if (!arrClips) E.push('AI-FAIL: 一鍵完成沒有產生任何伴奏片段');
  // 輸出鈕只驗證按下去會不會開始算（不真的等它算完）
  const wav = document.querySelector('.aic-wav');
  if (wav) {
    wav.click();
    await sleep(1500);
    push('輸出鈕按下後：' + (document.getElementById('busy').classList.contains('show') ? '有出現進度遮罩（開始算圖）' : '沒有反應'));
  }
}

// ── 功能巡檢：抓和弦、升降音、母帶最佳化 ────────────────────────
async function runFeatureTest() {
  const E = window.__ERRS, D = window.__daw, st = D.store;
  const log = [];
  const push = function (m) { log.push(m); window.__shotErr = log.join(' ｜ '); };
  const timed = async function (label, ms, fn) {
    const t0 = Date.now();
    const out = await Promise.race([
      Promise.resolve().then(fn).then(function (v) { return 'ok(' + v + ')'; },
                                    function (e) { return 'reject: ' + e.message; }),
      sleep(ms).then(function () { return 'TIMEOUT'; }),
    ]);
    push(label + ' => ' + out + ' ' + (Math.round((Date.now() - t0) / 100) / 10) + 's');
    return out;
  };

  // 1) 抓和弦（會分析整條軌的音高分布）
  const midiTrack = st.project.tracks.find(function (x) { return x.kind === 'midi' && x.clips.length; });
  if (midiTrack) {
    await timed('抓和弦', 40000, function () {
      return detectAndApply(midiTrack.id, 1).then(function (r) { return r ? r.chords.length + ' 個' : 'null'; });
    });
    push('　抓到 ' + (st.project.chords || []).length + ' 個和弦，調性=' +
         JSON.stringify(st.project.chordKey));
  } else push('沒有 MIDI 軌可測');

  // 2) 匯入一個自己生的 WAV（示範專案沒有音訊軌，這條路平常沒被走過）
  const makeWav = function (sec, sr) {
    const n = Math.floor(sec * sr), b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
    const w = function (o, s) { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true);
    v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * 440 * i / sr) * 16384, true);
    return new File([b], 'probe.wav', { type: 'audio/wav' });
  };
  const before = st.project.tracks.length;
  await timed('匯入 WAV', 20000, function () {
    return importAudioFiles([makeWav(1.5, 44100)], null, 0).then(function () {
      const at = st.project.tracks.filter(function (x) { return x.kind === 'audio'; });
      return '音訊軌 ' + at.length + ' 條、片段 ' + at.reduce(function (a, x) { return a + x.clips.length; }, 0);
    });
  });
  push('　軌道 ' + before + ' → ' + st.project.tracks.length);

  // 3) 片段升降音（會重算整個 buffer）
  const clip = st.project.tracks.reduce(function (a, x) {
    return a || x.clips.find(function (c) { return c.bufferId; });
  }, null);
  if (clip) {
    await timed('升降音 +2 半音', 40000, function () {
      return new Promise(function (res) {
        st.emit('open-pitch', { clipIds: [clip.id] });
        setTimeout(function () {
          const d = document.getElementById('dlgPitch');
          if (!d || !d.open) { res('沒有開對話框'); return; }
          d.querySelector('[name=semis]').value = '2';
          d.returnValue = 'ok';
          d.close();
          setTimeout(function () { res('已送出'); }, 2500);
        }, 250);
      });
    });
  } else push('沒有音訊片段可測升降音');

  push('完成');
}

// ── 邊界巡檢：加軌道的成本、縮放極值 ───────────────────────────
async function runLimitTest() {
  const E = window.__ERRS, D = window.__daw, st = D.store;
  const log = [];
  const push = function (m) { log.push(m); window.__shotErr = log.join(' ｜ '); };
  const t0 = Date.now();
  let added = 0;
  for (let i = 0; i < 10 && st.addTrack('audio'); i++) added++;
  const t10 = Date.now() - t0;
  push('前 10 條：' + (t10 / Math.max(added, 1)).toFixed(0) + ' ms/條');
  const t1 = Date.now();
  let added2 = 0;
  for (let i = 0; i < 10 && st.addTrack('audio'); i++) added2++;
  const t20 = Date.now() - t1;
  push('第 11–20 條：' + (t20 / Math.max(added2, 1)).toFixed(0) + ' ms/條，共 ' + st.project.tracks.length + ' 條');
  if (t20 / Math.max(added2, 1) > 4 * (t10 / Math.max(added, 1)) + 20) push('!! 加軌道越後面越慢');
  const t2 = Date.now();
  for (let i = 0; i < added + added2; i++) st.undo();
  push('復原 ' + (added + added2) + ' 次：' + (Date.now() - t2) + ' ms，剩 ' + st.project.tracks.length + ' 條');
  // 全部刪掉再復原（使用者真的會這樣做）
  const n = st.project.tracks.length;
  const t3 = Date.now();
  for (let i = 0; i < n; i++) st.removeTrack(st.project.tracks[0].id);
  push('刪光 ' + n + ' 條：' + (Date.now() - t3) + ' ms，剩 ' + st.project.tracks.length +
       ' 條，selection=' + st.selection.trackId);
  const t4 = Date.now();
  D.renderInspector(); D.renderArrange();
  push('空專案重繪：' + (Date.now() - t4) + ' ms');
  const t5 = Date.now();
  for (let i = 0; i < n; i++) st.undo();
  push('全部復原：' + (Date.now() - t5) + ' ms，剩 ' + st.project.tracks.length + ' 條');
  const t6 = Date.now();
  D.renderInspector(); D.renderArrange();
  push('復原後重繪：' + (Date.now() - t6) + ' ms');
  push('完成');
}

// ── 拖曳巡檢

// ── 拖曳巡檢：片段的像素→拍換算對不對 ──────────────────────────
async function runDragTest() {
  const E = window.__ERRS, D = window.__daw, st = D.store;
  const V = D.view;
  const log = [];
  const push = function (m) { log.push(m); window.__shotErr = log.join(' ｜ '); };
  const clipOf = function () {
    for (const tr of st.project.tracks) for (const c of tr.clips) if (c.notes || c.bufferId) return { tr: tr, c: c };
    return null;
  };
  const first = clipOf();
  if (!first) { push('沒有片段可以拖'); return; }
  const el = document.querySelector('.clip');
  if (!el) { push('找不到 .clip 元素'); return; }
  const r = el.getBoundingClientRect();
  const startOf = function (c) { return c.notes ? c.startBeat : c.start; };
  const before = startOf(first.c);
  const px = 120;
  const beatSec = 60 / st.project.bpm;
  const expectBeat = px * beatSec / V.pxPerBeat / beatSec;   // = px / pxPerBeat
  const x0 = r.left + 30, y0 = r.top + r.height / 2;
  const pd = function (type, x, y, on) {
    (on || el).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
      pointerId: 1, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: x, clientY: y, pointerType: 'mouse' }));
  };
  pd('pointerdown', x0, y0);
  await sleep(60);
  pd('pointermove', x0 + px / 2, y0, window);
  await sleep(60);
  pd('pointermove', x0 + px, y0, window);
  await sleep(60);
  pd('pointerup', x0 + px, y0, window);
  await sleep(400);
  const after = startOf(first.c);
  const moved = first.c.notes ? (after - before) : (after - before) / beatSec;
  push('drag ' + px + 'px → 移動 ' + moved.toFixed(2) + ' 拍（預期 ' + expectBeat.toFixed(2) +
       '，snap=' + st.project.snap + '）');
  if (Math.abs(moved) < 1e-6) push('!! 片段完全沒有移動');
  else if (Math.abs(moved - expectBeat) > 1.01) push('!! 移動量與預期差太多');
}

// ── 輸出巡檢：把 exportAudio 拆開，看是哪一段慢或卡住 ──────────────
async function runExportTest() {
  const E = window.__ERRS;
  const log = [];
  const post = function (m) {
    log.push(m);
    const all = log.join(' ｜ ');
    window.__shotErr = all;
    fetch('/__RECTS__', { method: 'POST',
      body: JSON.stringify({ __errors: [E], __shotErr: [[all]] }) }).catch(function () {});
  };
  const timed = async function (label, ms, fn) {
    const t0 = Date.now();
    const out = await Promise.race([
      Promise.resolve().then(fn).then(function (v) { return 'ok ' + v; },
                                    function (e) { return 'reject: ' + e.message; }),
      sleep(ms).then(function () { return 'TIMEOUT'; }),
    ]);
    post(label + ' => ' + out + ' (' + Math.round((Date.now() - t0) / 100) / 10 + 's)');
    return out;
  };
  let buf = null;
  const ok = await timed('render 10s', 30000, function () {
    return engine.render({ start: 0, end: 10, tail: 0 }).then(function (b) { buf = b; return b.length; });
  });
  if (String(ok).indexOf('ok') !== 0 || !buf) return;
  await timed('encodeWav 16-bit', 30000, function () { return encodeWav(buf, 16).size || 'blob'; });
  await timed('analyze (響度)', 30000, function () { const a = analyze(buf); return a.integrated.toFixed(1) + ' LUFS'; });
  post('完成');
}

// ── 互動巡檢：每一個會改專案的操作做完都要能復原 ────────────────────
async function runUndoTest() {
  const E = window.__ERRS;
  const D = window.__daw, st = D.store;
  const snap = function () { return JSON.stringify(st.project); };
  const names = function (s) { try { return JSON.parse(s).tracks.map(function (x) { return x.id; }); } catch (e) { return []; } };
  const check = function (label, ok, extra) {
    if (!ok) E.push('UNDO-FAIL ' + label + (extra ? ' — ' + extra : ''));
  };

  // 1) 新增軌道 → 復原
  const a = snap();
  st.addTrack('audio');
  check('addTrack 沒有改變專案', snap() !== a);
  st.undo();
  check('addTrack 之後 undo 回不到原狀', snap() === a, 'tracks=' + names(snap()).length + ' vs ' + names(a).length);
  st.redo();
  check('addTrack 之後 redo 沒有回來', snap() !== a);
  st.undo();

  // 2) 刪除軌道 → 復原
  const before = st.project.tracks.length;
  st.removeTrack(st.project.tracks[0].id);
  check('removeTrack 沒有改變專案', st.project.tracks.length === before - 1);
  st.undo();
  check('removeTrack 之後 undo 回不到原狀', st.project.tracks.length === before,
        'tracks=' + st.project.tracks.length + ' 應該是 ' + before);

  // 3) 連續兩次操作，兩次復原
  const b = snap();
  st.addTrack('audio'); st.addTrack('midi');
  st.undo(); st.undo();
  check('兩次 addTrack 之後兩次 undo 回不到原狀', snap() === b);

  // 4) 復原到極限不應該爆
  for (let i = 0; i < 120; i++) st.undo();
  check('連按 120 次復原之後專案變空', st.project.tracks.length > 0);
  for (let i = 0; i < 120; i++) st.redo();
  check('連按 120 次重做之後專案變空', st.project.tracks.length > 0);

  // 5) 復原之後 selection 還指著存在的軌道嗎
  const sel = st.selection.trackId;
  check('selection 指向不存在的軌道', sel === null || !!st.track(sel), 'trackId=' + sel);
  window.__shotErr = 'undo-test done';
}

// ── 全介面巡檢：把每個面板／對話框／效果器都開一次，收集錯誤 ──────────
async function runTour(limit) {
  const E = window.__ERRS;
  const D = window.__daw;
  const tracks = D.store.project.tracks;
  const midiClip = tracks.reduce(function (a, x) {
    return a || (x.clips || []).find(function (c) { return c.notes; });
  }, null);
  const click = function (id) {
    const el = document.getElementById(id);
    if (!el) { E.push('missing element #' + id); return; }
    el.click();
  };
  const closeDlg = function (id) {
    const d = document.getElementById(id);
    if (d && d.open) d.close();
  };
  const S = [];
  const add = function (name, fn) { S.push([name, fn]); };

  add('panel-mixer', function () { click('btnMixer'); });
  add('panel-mixer-close', function () { click('btnMixer'); });
  add('panel-master', function () { click('btnMaster'); });
  add('panel-master-close', function () { click('btnMaster'); });
  add('panel-arranger', function () { D.toggleArranger(true); });
  add('panel-arranger-close', function () { D.toggleArranger(false); });
  add('panel-album', function () { click('btnAlbum'); });
  add('panel-album-close', function () { click('btnAlbum'); });
  add('panel-piano', function () { if (midiClip) D.openPianoRoll(midiClip.id); });
  add('panel-piano-close', function () { if (midiClip) D.openPianoRoll(midiClip.id); });
  add('panel-inspector', function () { click('btnInspector'); });
  add('panel-inspector-back', function () { click('btnInspector'); });
  add('dlg-export', function () { click('btnExport'); });
  add('dlg-export-close', function () { closeDlg('dlgExport'); });
  add('dlg-banks', function () { click('btnBanks'); });
  add('dlg-banks-close', function () { closeDlg('dlgBanks'); });
  add('dlg-settings', function () { click('btnSettings'); });
  add('dlg-settings-close', function () { closeDlg('dlgSettings'); });
  add('dlg-devices', function () { click('btnLearn'); });
  add('dlg-devices-close', function () { closeDlg('dlgDevices'); });
  add('dlg-file', function () { click('btnFile'); });
  add('dlg-file-close', function () {
    document.querySelectorAll('dialog[open]').forEach(function (d) { d.close(); });
  });
  add('toggle-auto', function () { click('btnAuto'); });
  add('toggle-auto-off', function () { click('btnAuto'); });
  add('toggle-chords', function () { click('btnChords'); });
  add('toggle-chords-off', function () { click('btnChords'); });
  add('toggle-metro', function () { click('btnMetro'); });
  add('toggle-snap', function () { click('btnSnap'); });
  add('toggle-typing', function () { click('btnTyping'); });
  add('zoom', function () { click('btnZoomIn'); click('btnZoomIn'); click('btnZoomOut'); });
  add('fx-slots', function () {
    document.querySelectorAll('#inspector .fx-slot').forEach(function (s) { s.click(); });
  });
  add('fx-drag-close', function () {
    document.querySelectorAll('.fx-panel .fx-x').forEach(function (b) { b.click(); });
  });
  add('fx-open-all-types', function () {
    const D2 = window.__daw;
    const tr = D2.store.project.tracks[0];
    if (!tr) return;
    ['eq', 'comp', 'tune', 'reverb', 'harm'].forEach(function (kind, i) {
      try { D2.openFxPanel(tr.id, tr.inserts && tr.inserts[i] ? tr.inserts[i].id : null); } catch (e) {}
    });
  });
  add('track-add', function () { click('btnAddTrack'); });
  add('track-add-midi', function () { click('btnAddMidi'); });
  add('play', function () { click('btnPlay'); });
  add('play-stop', function () { click('btnStop'); });
  add('select-tracks', function () {
    document.querySelectorAll('#headersInner .thead').forEach(function (h) {
      h.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
  });

  const n = limit > 0 ? Math.min(limit, S.length) : S.length;
  for (let i = 0; i < n; i++) {
    const name = S[i][0], fn = S[i][1], n0 = E.length;
    try { await fn(); } catch (e) {
      E.push('THROW ' + name + ': ' + ((e && (e.stack || e.message)) || String(e)));
    }
    await sleep(300);
    for (let k = n0; k < E.length; k++) E[k] = '[' + name + '] ' + E[k];
  }
  window.__shotErr = 'tour steps=' + n + '/' + S.length;
}


const LATE = [];

// 造一段「主唱」音訊片段：示範專案七條軌全是 MIDI，而時間伸縮、人聲對齊、AI 分離
// 都只認音訊片段，沒有這一段就什麼都打不開。
async function shotMakeAudio() {
  const D2 = window.__daw, st = D2.store, sr = 48000, len = sr * 4;
  const buf = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  const d = buf.getChannelData(0);
  let seed = 987654321;
  const rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let v = 0;
    if (t < 3.3) {
      const f = 220 * (1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t));
      const ph = (t * f) % 1;
      v = (2 * ph - 1) * 0.16 * Math.min(1, t * 30, Math.max(0, (3.3 - t) * 30));
    } else if (t < 3.55) {
      v = rnd() * 0.02;              // 換氣
    }
    d[i] = v;
  }
  // 用介面上的「＋ 音訊」新增軌道，專案結構交給程式自己維護
  let tr = st.project.tracks.filter(function (x) { return x.kind === 'audio'; }).pop();
  if (!tr) {
    document.getElementById('btnAddTrack').click();
    await sleep(300);
    tr = st.project.tracks[st.project.tracks.length - 1];
  }
  if (!tr || tr.kind !== 'audio') { window.__ERRS.push('shotMakeAudio: 新增音訊軌失敗'); return null; }
  tr.name = '主唱';
  st.buffers.set('shotVox', buf);
  const clip = { id: 'shotVoxClip', name: '主唱', start: 2, duration: 4, offset: 0,
    bufferId: 'shotVox', gainDb: 0, fadeIn: 0.01, fadeOut: 0.01 };
  tr.clips.length = 0;
  tr.clips.push(clip);
  st.selection.trackId = tr.id;
  st.selection.clipIds = new Set([clip.id]);
  st.changed('structure');
  await sleep(500);
  return { track: tr, clip: clip };
}

// 造一段 3 秒的示範影片（H.264 由瀏覽器編碼、再用專案自己的 MP4 封裝器寫檔），
// 丟回 importVideoFiles 就變成一條真的影片軌。課程的影像編輯章節要有畫面才講得下去。
async function shotMakeVideo() {
  const VW = 640, VH = 360, fps = 30, N = 90;
  const cv = new OffscreenCanvas(VW, VH);
  const g = cv.getContext('2d');
  const chunks = [];
  let avcC = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !avcC) {
        avcC = new Uint8Array(meta.decoderConfig.description);
      }
      const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
      chunks.push({ data: d, key: chunk.type === 'key' });
    },
    error: e => window.__ERRS.push('videmo: 編碼失敗 ' + (e && e.message)),
  });
  const cfg = { codec: 'avc1.42001f', width: VW, height: VH, bitrate: 900000, framerate: fps };
  const sup = await VideoEncoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
  if (!sup.supported) throw new Error('這個瀏覽器沒有 H.264 編碼器');
  enc.configure(cfg);
  for (let i = 0; i < N; i++) {
    const t = i / fps;
    const grd = g.createLinearGradient(0, 0, VW, VH);
    grd.addColorStop(0, 'hsl(' + (205 + 35 * Math.sin(t * 2)) + ',62%,46%)');
    grd.addColorStop(1, 'hsl(' + (22 + 28 * Math.cos(t * 1.7)) + ',72%,56%)');
    g.fillStyle = grd; g.fillRect(0, 0, VW, VH);
    g.fillStyle = 'rgba(255,255,255,.8)';
    g.beginPath();
    g.arc(VW / 2 + 140 * Math.cos(t * 1.6), VH / 2 + 70 * Math.sin(t * 2.2), 44, 0, 7);
    g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 38px sans-serif';
    g.fillText('DEMO ' + (i + 1), 22, 58);
    const f = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
    enc.encode(f, { keyFrame: i % 30 === 0 });
    f.close();
  }
  await enc.flush();
  const bytes = buildMp4({ width: VW, height: VH, fps, videoSamples: chunks, avcC, audio: null });
  return new File([bytes], 'demo.mp4', { type: 'video/mp4' });
}

const waitFor = async function (fn, ms) {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > (ms || 10000)) return false; await sleep(60); }
  return true;
};
await waitFor(function () { return !!window.__daw; });
await waitFor(function () { return document.querySelectorAll('#lanes .clip-row, #lanes canvas, .clip').length > 0; }, 15000);
await waitFor(function () { return document.querySelectorAll('#headersInner .thead').length > 0; }, 15000);
// 內建音色庫（鋼琴 68 MB、弦樂、GM）是**延後**才開始載的，右下角會掛一個進度面板。
// 不等它收起來，每張圖的右下角都會有「正在準備音色 55%」，示範專案也會先用合成音色。
// 三個坑：(1) 載入還沒開始時面板根本不存在，判斷「沒有面板」會立刻放行；
//        (2) 兩個工作之間有一小段空檔，面板會閃一下「關」；
//        (3) 所以要求「連續 3 秒都沒有工作在跑」才放行。
// 「early」是例外：那張圖就是要拍載入中的進度面板，所以不等它。
if (acts.indexOf('early') < 0) {
  await sleep(800);
  // 先等它「真的開始」（音色庫是延後才排進工作的；太早判斷會看到還沒開始就放行）
  await waitFor(function () {
    const L2 = window.__dawLoading;
    return L2 && L2.list().length > 0;
  }, 15000);
  for (let calm = 0; calm < 43; ) {
    const p = document.getElementById('loadPanel');
    const L2 = window.__dawLoading;
    const busy = (p && p.classList.contains('on')) || (L2 && L2.list().length > 0);
    calm = busy ? 0 : calm + 1;
    await sleep(70);
  }
}
await sleep(700);
for (const a of acts) {
  const parts = a.split(':');
  const key = parts[0], arg = parts.slice(1);
  try {
    if (key === 'tour') await runTour(Number(arg[0] || 0));
    else if (key === 'toasttest') await runToastTest();
    else if (key === 'leaktest') await runLeakTest();
    else if (key === 'aitest') await runAiTest();
    else if (key === 'featuretest') await runFeatureTest();
    else if (key === 'limittest') await runLimitTest();
    else if (key === 'dragtest') await runDragTest();
    else if (key === 'exporttest') await runExportTest();
    else if (key === 'undotest') await runUndoTest();
    else if (key === 'selftest') { console.warn('probe-warn'); setTimeout(function () { throw new Error('collector-selftest'); }, 0); await sleep(400); }
    else if (key === 'click') document.getElementById(arg[0]) && document.getElementById(arg[0]).click();
    else if (key === 'aigen') {   // 智慧編曲真的跑一次（檢查聲部有沒有換成這個曲風的編制）
      const b = document.getElementById('btnAI'); if (b) b.click();
      await sleep(400);
      const tab = document.querySelector('.aiw-tabs button[data-tab="arrange"]');
      if (tab) { tab.click(); await sleep(800); }
      const sel = document.querySelector('.aiw-style');
      if (sel && arg[0]) { sel.value = arg[0]; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(300); }
      const g = document.querySelector('.aiw-gen');
      if (g) { g.click(); await sleep(2500); }
      const ai2 = document.getElementById('btnAI'); if (ai2) { ai2.click(); await sleep(600); }
      toggleArranger(true); await sleep(1600);
    }
    else if (key === 'rig') {   // 開踏板盤；arg = 要放進去的效果器種類（例如 rig:amp,cab,fuzz）
      const store2 = window.__daw.store;
      const t = store2.project.tracks.find(function (x) { return x.kind === 'midi'; });
      if (t) {
        for (const type of (arg[0] || '').split('~').filter(Boolean)) {
          if (t.inserts.length >= 6) break;
          t.inserts.push({ id: 'rig-' + type + '-' + t.inserts.length, type, on: true, params: {} });
        }
        store2.changed('fx');
        window.__daw.openRig(t.id);
      }
      await sleep(700);
    }
    else if (key === 'ai') {   // 開智慧編曲面板，可指定分頁（chords／arrange／compose）
      const b = document.getElementById('btnAI'); if (b) b.click();
      await sleep(500);
      if (arg[0]) { const tab = document.querySelector('.aiw-tabs button[data-tab="' + arg[0] + '"]');
        if (tab) tab.click(); await sleep(500); }
    }
    else if (key === 'dlg') { const d = document.getElementById(arg[0]); if (d && d.showModal) d.showModal(); }
    else if (key === 'track') {        // 選第 N 條軌道（0 起算）
      const heads = document.querySelectorAll('#headersInner .track-head');
      const h = heads[Number(arg[0] || 0)];
      if (h) h.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      if (h) h.click();
    }
    else if (key === 'fx') {
      const slots = document.querySelectorAll('#inspector .fx-slot');
      const i = Number(arg[0] || 0);
      if (slots[i]) slots[i].click();
    }
    else if (key === 'clicktext') {
      const re = new RegExp(arg.join(':'));
      const el = Array.from(document.querySelectorAll('#inspector .fx-slot, .track-head, button'))
        .find(function (e) { return re.test(e.textContent); });
      if (el) el.click();
    }
    else if (key === 'pr') {          // 打開第一條 MIDI 軌第一個片段的鋼琴捲簾
      const cands = window.__daw.store.project.tracks.filter(x => x.kind === 'midi' && x.clips.length);
      const t = cands.find(x => x.name.indexOf('鋼琴') >= 0) || cands.sort((a, b) => (b.clips[0].notes || []).length - (a.clips[0].notes || []).length)[0];
      if (t) window.__daw.openPianoRoll(t.clips[0].id);
    }
    else if (key === 'prscroll') {   // 把捲簾所有可捲動的容器都捲到音符位置
      const root = document.getElementById('pianoroll');
      const cands = window.__daw.store.project.tracks.filter(x => x.kind === 'midi' && x.clips.length);
      const t = cands.sort((a, b) => (b.clips[0].notes || []).length - (a.clips[0].notes || []).length)[0];
      const notes = (t && t.clips[0].notes) || [];
      // 注意：這裡是模組的 top level，不能用 return（整支 _shot.js 會語法錯誤、
      // 一個動作都不會跑）。用 if 包起來跳過。
      if (notes.length) {
      const ps = notes.map(n => n.p).sort((a, b) => a - b);
      const med = ps[Math.floor(ps.length / 2)];
      for (const el of [root, ...root.querySelectorAll('*')]) {
        if (el.scrollHeight > el.clientHeight + 20) {
          el.scrollTop = Math.max(0, el.scrollHeight - (127 - med) * (el.scrollHeight / 128) - el.clientHeight / 2);
        }
        if (el.scrollWidth > el.clientWidth + 20) {
          el.scrollLeft = Math.min(el.scrollWidth - el.clientWidth, el.scrollWidth * 0.12);
        }
      }
      window.dispatchEvent(new Event('resize'));
      }
    }
    else if (key === 'fx2') {          // 暫時掛一個效果器並打開它的面板
      const t = window.__daw.store.project.tracks[Number(arg[1] || 0)];
      const fx = newFx(arg[0]);        // 預設參數才不會顯示 NaN
      t.inserts.push(fx);
      window.__daw.store.changed('fx');
      window.__daw.openFxPanel(t.id, fx.id);
    }
    else if (key === 'fxmenu') {          // 開「新增效果器」選單，檢查分類標題有沒有出來
      const E2 = window.__ERRS || (window.__ERRS = []);
      const b = document.querySelectorAll('.fx-slot.add')[0];
      if (!b) E2.push('fxmenu: 找不到新增按鈕');
      else {
        b.click();
        await sleep(300);
        const m = document.querySelector('.ctxmenu.cols');
        if (!m) E2.push('fxmenu: 選單沒有打開');
        else if (!m.querySelector('.ctx-head')) E2.push('fxmenu: 沒有分類標題');
        else if (m.querySelectorAll('button').length < 20) E2.push('fxmenu: 效果器數量不對');
      }
    }
    else if (key === 'breath') {          // 造一段有「歌聲＋吸氣」的音軌，開面板並套用
      const E2 = window.__ERRS || (window.__ERRS = []);
      const D2 = window.__daw, st = D2.store;
      const sr = 48000, len = sr * 3;
      const buf = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
      const d = buf.getChannelData(0);
      let seed = 12345, lp = 0;
      const rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        let v = 0;
        if (t < .5 || (t >= 1 && t < 2)) v = Math.sin(2 * Math.PI * 220 * t) * .3;
        else if (t >= .8 && t < 1) { const w = rnd(); lp = lp * .7 + w * .3; v = lp * .04; }
        d[i] = v;
      }
      const tr = st.project.tracks.find(function (x) { return x.kind === 'audio'; }) || st.project.tracks[0];
      st.buffers.set('breathTest', buf);
      tr.clips.push({ id: 'breathClip', name: '呼吸測試', start: 0, duration: 3, offset: 0, bufferId: 'breathTest', gainDb: 0, fadeIn: 0, fadeOut: 0 });
      st.changed('structure');
      D2.openBreathPanel(tr.id);
      await sleep(600);
      if (!document.querySelector('.brx-panel')) E2.push('breath: 面板沒有打開');
      else if (!document.querySelectorAll('.brx-item').length) E2.push('breath: 沒有抓到呼吸段');
      if (arg[0] !== 'show') {           // 'show' = 只開面板（截圖用）
        document.querySelector('.brx-apply')?.click();
        await sleep(400);
        const L2 = tr.auto && tr.auto.volume;
        if (!L2 || !L2.points.length) E2.push('breath: 沒有寫入音量自動化');
        else if (!L2.on) E2.push('breath: 自動化沒有開啟讀取');
        else {
          const min = Math.min(...L2.points.map(p => p.v));
          if (min > -59) E2.push('breath: 沒有 -∞ 的點（實際 ' + min + '）');
          if (!L2.points.some(p => Math.abs(p.v - (tr.volumeDb ?? 0)) < .01)) E2.push('breath: 沒有回到原本音量的點');
        }
      }
    }
    else if (key === 'autoheight') {      // 自動化曲線要跟著「這一軌」的高度；控制點要顯示數值
      const E2 = window.__ERRS || (window.__ERRS = []);
      const st = window.__daw.store;
      if (!document.querySelector('.auto-ov')) document.getElementById('btnAuto').click();
      await sleep(300);
      st.project.tracks[0].h = 150;
      st.changed('structure');
      await sleep(400);
      const ov = document.querySelector('.auto-ov');
      if (!ov) E2.push('autoheight: 沒有自動化曲線');
      else if (Math.abs(Number(ov.getAttribute('height')) - 150) > 4) E2.push('autoheight: 曲線沒有跟著軌道高度（' + ov.getAttribute('height') + '）');
      const dot = document.querySelector('.auto-pt');
      if (dot) {
        dot.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
        await sleep(100);
        const tip = ov && ov.querySelector('.auto-tip text');
        if (!tip || !tip.textContent.trim()) E2.push('autoheight: 控制點沒有顯示數值');
      }
    }
    else if (key === 'prhelp') {          // 鋼琴捲簾的工具說明選單
      const E2 = window.__ERRS || (window.__ERRS = []);
      const b = document.getElementById('prToolHelp');
      if (!b) E2.push('prhelp: 找不到工具說明按鈕');
      else {
        b.click();
        await sleep(300);
        if (!document.querySelector('.ctxmenu')) E2.push('prhelp: 說明選單沒有打開');
      }
    }
    else if (key === 'wait') await sleep(Number(arg[0]));
    else if (key === 'eval') { const js = decodeURIComponent(arg.join(':'));
      const fn = function () { (0, eval)(js); }; fn(); LATE.push(fn); }
    else if (key === 'piano') {
      const tr = window.__daw.store.project.tracks;
      const cl = tr.reduce(function (a, x) { return a || (x.clips || []).find(function (c) { return c.notes; }); }, null);
      if (cl) window.__daw.openPianoRoll(cl.id); }
    else if (key === 'arr') toggleArranger(arg[0] === 'off' ? false : true);
    else if (key === 'geo') {         // 量尺規／車道的位置，寫進 __shotErr（除錯用）
      const cv = document.getElementById('ruler'), wr = document.getElementById('rulerWrap');
      const pj = window.__daw.store.project;
      window.__ERRS.push('geo ' + JSON.stringify({
        canvas: [cv.clientWidth, cv.clientHeight, cv.getAttribute('height')],
        wrap: [wr.getBoundingClientRect().width, wr.getBoundingClientRect().height],
        cvRect: cv.getBoundingClientRect().top, sec: !!pj.showSections, chord: !!pj.showChords,
      }));
    }
    else if (key === 'prfunc') {      // 鋼琴捲簾「功能 ▾」選單
      // 選單會在版面重排（resize／ResizeObserver）時自己關掉，所以排到最後才點
      LATE.push(function () {
        const b = document.getElementById('prFx');
        if (!b) { window.__ERRS.push('prfunc: 沒有 #prFx'); return; }
        b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        b.click();
        setTimeout(function () {
          if (!document.getElementById('prMenu')) {
            window.__ERRS.push('prfunc: 選單沒開（prMenu 不存在）');
          }
        }, 250);
      });
      await sleep(600);
    }
    // ── 2026-11 新增的介面：右鍵選單、織音合成器、音符編輯器、時間伸縮／人聲對齊、
    //    AI 分離、影像軌。這些平常只能「點開」，截圖時要能直接叫出來。
    else if (key === 'ctxclip' || key === 'ctxtrack') {
      // 在片段／軌道標頭上送出一個真的 contextmenu 事件（選單是監聽 contextmenu 建的）
      const want = key === 'ctxclip' ? '.clip' : '.thead';
      const els = Array.from(document.querySelectorAll(want));
      const el = els[Number(arg[0] || 0)] || els[0];
      if (!el) window.__ERRS.push(key + ': 找不到 ' + want);
      else {
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
          clientX: r.left + Math.min(160, r.width / 2), clientY: r.top + Math.min(40, r.height / 2) }));
        await sleep(400);
      }
    }
    else if (key === 'chordclick' || key === 'sectclick') {
      // 和弦軌／段落軌畫在尺規 canvas 裡，要按在正確的 y 才會開對應的面板。
      // 幾何一律照 arrange.js onRulerDown 的算法：以 #rulerWrap 的高度為準，
      // 段落軌在 (h-56, h-30]、和弦軌在 (h-30, h]。段落在上、和弦在下。
      const pj = window.__daw.store.project;
      const flag = key === 'chordclick' ? 'showChords' : 'showSections';
      if (!pj[flag]) {
        document.getElementById(key === 'chordclick' ? 'btnChords' : 'btnSections').click();
        await sleep(600);
      }
      const wr = document.getElementById('rulerWrap');
      const r = wr.getBoundingClientRect();
      const secH = pj.showSections ? 26 : 0, chordH = pj.showChords ? 30 : 0;
      const cy = key === 'sectclick' ? r.height - chordH - secH / 2 : r.height - chordH / 2;
      document.getElementById('ruler').dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, cancelable: true, button: 0,
        clientX: r.left + 420, clientY: r.top + cy }));
      await sleep(600);
    }
    else if (key === 'zy') {          // 織音合成器音色瀏覽器
      const t = window.__daw.store.project.tracks[Number(arg[0] || 0)];
      const m = await import('./js/zy-ui.js');
      m.openSynthPicker(t.id);
      await sleep(500);
    }
    else if (key === 'zypatch') {     // 把某個織音音色套到軌道上（檢閱器會多出「音色調整」）
      const m = await import('./js/zy-ui.js');
      m.applyPatch(window.__daw.store.project.tracks[Number(arg[1] || 0)].id, arg[0]);
      await sleep(400);
    }
    else if (key === 'neopen') {      // 人聲修音 → 音符編輯器 → 分析這一軌
      // 示範專案的小提琴是 MIDI，沒有音訊可以切音符；這裡先造一段主唱音訊，再掛修音。
      const info = await shotMakeAudio();
      if (!info) window.__ERRS.push('neopen: 造不出音訊片段');
      else {
        const fx = newFx('tune');
        fx.params.key = 9; fx.params.retune = 55; fx.params.amount = 70;
        info.track.inserts = info.track.inserts || [];
        info.track.inserts.push(fx);
        window.__daw.store.changed('fx');
        window.__daw.openFxPanel(info.track.id, fx.id);
        await sleep(900);
        const b = document.querySelector('.fx-panel .atx-nopen');
        if (b) b.click(); else window.__ERRS.push('neopen: 找不到「開啟音符編輯器」');
        await sleep(1000);
        if (arg[0] !== 'blank') {
          const an = Array.from(document.querySelectorAll('button')).find(function (x) { return /分析這一軌/.test(x.textContent); });
          if (an) an.click(); else window.__ERRS.push('neopen: 找不到「分析這一軌」');
          await sleep(4000);
        }
      }
    }
    else if (key === 'stretch' || key === 'align' || key === 'demucs') {
      // 這三個工具都要一段音訊片段才打得開；示範專案全是 MIDI，先用合成音訊做一段
      const info = await shotMakeAudio();
      const m = key === 'demucs' ? await import('./js/demucs-ui.js') : await import('./js/stretch-ui.js');
      if (key === 'stretch') m.openStretchPanel(info.clip.id);
      else if (key === 'align') m.openAlignPanel(info.clip.id);
      else await m.openAiSeparate(info.clip.id);
      await sleep(800);
    }
    else if (key === 'visual') {      // ＋影像 → 新增文字軌／字幕軌
      const want = arg[0] === 'sub' ? '字幕' : '文字';
      document.getElementById('btnAddVisual').click();
      await sleep(300);
      const b = Array.from(document.querySelectorAll('.ctxmenu button'))
        .find(function (x) { return x.textContent.indexOf(want) >= 0; });
      if (b) b.click(); else window.__ERRS.push('visual: 找不到「新增' + want + '軌」');
      await sleep(500);
    }
    else if (key === 'vidpanel') {    // 選一段影片／文字 → 右側影像面板自動打開
      const st = window.__daw.store;
      const wantVideo = arg[0] === 'video';
      const found = (function () {
        for (const x of st.project.tracks) {
          for (const k of (x.clips || [])) {
            if (wantVideo ? k.mediaId : (k.text != null)) return { t: x, c: k };
          }
        }
        return null;
      })();
      if (!found) window.__ERRS.push('vidpanel: 找不到' + (wantVideo ? '影片' : '文字') + '片段');
      else {
        st.selection.trackId = found.t.id;
        st.selection.clipIds = new Set([found.c.id]);
        st.emit('select', {});
        await sleep(600);
        if (arg[1]) {                 // vidpanel:video:轉場
          const tab = Array.from(document.querySelectorAll('.vp-tabs button'))
            .find(function (b) { return b.textContent.indexOf(arg[1]) >= 0; });
          if (tab) { tab.click(); await sleep(500); }
          else window.__ERRS.push('vidpanel: 找不到分頁 ' + arg[1]);
        }
      }
    }
    else if (key === 'compact') {     // 把所有軌道壓成指定高度，讓十條軌塞得進一個畫面
      const st = window.__daw.store;
      const h = Number(arg[0] || 46);
      for (const t of st.project.tracks) t.h = h;
      st.changed('structure');
      await sleep(500);
    }
    else if (key === 'mkclip') {      // 只造一段主唱音訊（不開任何面板）
      await shotMakeAudio();
    }
    else if (key === 'scrollboth') {  // 軌道區與時間軸一起往下捲（影片軌在最下面）
      const px = Number(arg[0] || 0);
      const fn3 = function () {
        for (const sel of ['#headers', '#lanes']) {
          const el = document.querySelector(sel);
          if (el) el.scrollTop = px;
        }
      };
      fn3(); LATE.push(fn3);
      await sleep(400);
    }
    else if (key === 'videmo') {      // 造一段 3 秒示範影片，變成時間軸上真的影片軌
      try {
        const f = await shotMakeVideo();
        await importVideoFiles([f], null, 0);
        await sleep(2500);
        if (arg[0] === '2') {         // 再接一段，轉場才有「兩段相鄰的影片」可以選
          const tr = window.__daw.store.project.tracks.find(function (x) { return x.kind === 'video'; });
          const c0 = tr && tr.clips[0];
          if (c0) {
            tr.clips.push(Object.assign({}, c0, { id: 'vidClip2', start: c0.start + c0.duration, name: c0.name + ' 2' }));
            window.__daw.store.changed('structure');
            await sleep(800);
          }
        }
      } catch (e) { window.__ERRS.push('videmo: ' + (e && e.message)); }
    }
    else if (key === 'prev') {        // 開／關預覽畫面
      document.getElementById('btnPreview').click();
      await sleep(700);
    }
    else if (key === 'lclick') { const id = arg[0];
      LATE.push(function () { const el = document.getElementById(id); if (el) el.click(); }); }
    else if (key === 'scroll') { const sel = arg[0], px = Number(arg[1] || 0);
      const fn2 = function () { const el = document.querySelector(sel); if (el) el.scrollTop = px; };
      fn2(); LATE.push(fn2); }
  } catch (e) { window.__shotErr = (window.__shotErr || '') + a + ' => ' + (e.stack || e.message) + ' || ';
    console.warn('shot action failed', a, e); }
  await sleep(420);
}
await sleep(350);
// 介面重繪會把捲動位置歸零，量座標前再套一次
for (const fn of LATE) { try { fn(); } catch (e) {} }
await sleep(200);
// 把畫面元素的位置回報給截圖腳本，標註框才不會用寫死的座標
try {
  const sels = (P.get('rects') || '').split('|').filter(Boolean);
  const out = {};
  out.__errors = [window.__ERRS || []];
  out.__shotErr = [[window.__shotErr || '']];
  out.__viewport = [[window.innerWidth, window.innerHeight,
                     document.documentElement.scrollHeight, document.body.clientHeight]];
  for (const sel of sels) {
    out[sel] = Array.from(document.querySelectorAll(sel)).slice(0, 8).map(function (el) {
      const r = el.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    });
  }
  await fetch('/__RECTS__', { method: 'POST', body: JSON.stringify(out) });
} catch (e) { console.warn('rects failed', e); }
document.documentElement.setAttribute('data-shot-ready', '1');
fetch('/__READY__').catch(function () {});
"""


ERRORS_JS = """// 在 App 載入前先掛錯誤收集器，模組初始化時的錯也抓得到
window.__ERRS = [];
window.addEventListener('error', function (e) {
  window.__ERRS.push('error: ' + (e.message || '(no message)') + ' @' +
    String(e.filename || '').split('/').pop() + ':' + (e.lineno || 0));
});
window.addEventListener('unhandledrejection', function (e) {
  var r = e.reason;
  window.__ERRS.push('reject: ' + ((r && (r.stack || r.message)) || String(r)));
});
// App 把很多失敗吞進 console.warn（例如 worklet 載入失敗），一般使用者看不到
['warn', 'error'].forEach(function (k) {
  var orig = console[k].bind(console);
  console[k] = function () {
    try {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        parts.push(a && a.stack ? a.stack : (typeof a === 'object' ? JSON.stringify(a) : String(a)));
      }
      window.__ERRS.push('console.' + k + ': ' + parts.join(' ').slice(0, 400));
    } catch (e) { /* ignore */ }
    orig.apply(console, arguments);
  };
});
"""

THEME_JS = """// 課程截圖一律用「世界聲音・木質淺色」。
try { localStorage.setItem('zhiyin-daw-theme', 'wood-light'); } catch (e) {}
document.documentElement.setAttribute('data-theme', 'wood-light');
""" + ("""// 英文版課程：介面先切成英文（DAW 的 i18n 讀這個鍵），不然截圖會是中文。
try { localStorage.setItem('zhiyin-daw-lang', 'en'); } catch (e) {}
""" if EN else "")


def build_shot_page():
    src = (BASE / "daw-studio" / "index.html").read_text(encoding="utf-8")
    if "</body>" not in src:
        raise SystemExit("daw-studio/index.html 沒有 </body>")
    out = src.replace("</body>", HARNESS_TAG + "\n</body>")
    # 在 theme-boot.js 之前先把主題釘成木質淺色
    boot = '<script src="js/theme-boot.js"></script>'
    if boot not in out:
        raise SystemExit("找不到 theme-boot.js")
    out = out.replace(boot, '<script src="_shot-errors.js"></script>\n'
                            '<script src="_shot-theme.js"></script>\n' + boot, 1)
    (BASE / "daw-studio" / "_shot.html").write_text(out, encoding="utf-8")
    (BASE / "daw-studio" / "_shot.js").write_text(HARNESS, encoding="utf-8")
    (BASE / "daw-studio" / "_shot-theme.js").write_text(THEME_JS, encoding="utf-8")
    (BASE / "daw-studio" / "_shot-errors.js").write_text(ERRORS_JS, encoding="utf-8")


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        n = int(self.headers.get("content-length", 0))
        body = self.rfile.read(n)
        if self.path.startswith("/__RECTS__"):
            RECTS["data"] = body
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.path.startswith("/__READY__"):
            READY.set()
            self.send_response(204)
            self.end_headers()
            return
        if self.path.startswith("/__SLOW__"):
            READY.wait(timeout=30)
            time.sleep(0.25)          # 留一點時間讓最後一帧真的畫出來
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()


# 每張圖要開哪些面板。do= 是給 harness 的指令，用逗號分隔。
SHOT_LIST = {
    # 主畫面與四大面板
    "overview":   ("", ""),
    "mixer":      ("click:btnMixer", ""),
    "pianoroll":  ("pr,wait:400,eval:document.dispatchEvent(new Event(&quot;daw-theme&quot;))%2Cwindow.dispatchEvent(new Event(&quot;resize&quot;)),wait:600", ""),
    "piano":      ("piano", ""),
    "piano-help": ("piano,prhelp", ""),
    "master":     ("click:btnMaster", ""),
    "arranger":   ("arr", ""),
    "rig":        ("rig:amp~cab~fuzz~doubler~tapeecho", ""),
    "album":      ("click:btnAlbum", ""),
    "automation": ("click:btnAuto", ""),
    "auto-height": ("autoheight", ""),
    # 和弦區塊在檢閱器下方，要捲下去才看得到
    "chords":     ("scroll:#inspector:560", ""),
    "chords0":    ("", ""),
    "tour":       ("tour", ""),
    "selftest":   ("selftest", ""),
    "undotest":   ("undotest", ""),
    "exporttest": ("exporttest", ""),
    "dragtest":   ("dragtest", ""),
    "limittest":  ("limittest", ""),
    "featuretest": ("featuretest", ""),
    "aitest":     ("aitest", ""),
    # 智慧編曲面板（第 23、24 堂的圖）
    "ai":         ("ai:", ""),
    "ai-arrange": ("ai:arrange", ""),
    "aigen":      ("aigen:cpop", ""),
    "ai-compose": ("ai:compose", ""),
    "leaktest":   ("leaktest", ""),
    "toasttest":  ("toasttest", ""),
    # 效果器面板（檢閱器第一個軌道的插入槽）
    "fx-eq":      ("fx2:eq", ""),
    "fx-tune":    ("fx2:tune", ""),
    "fx-comp":    ("fx2:comp", ""),
    "fx-reverb":  ("fx2:reverb", ""),
    "fx-harm":    ("fx2:harm", ""),
    "fx-sat":     ("fx2:sat", ""),
    "fx-drive":   ("fx2:drive", ""),
    "fx-delay":   ("fx2:delay", ""),
    "fx-chorus":  ("fx2:chorus", ""),
    "fx-deess":   ("fx2:deess", ""),
    "fx-pitch":   ("fx2:pitch", ""),
    "fx-gate":    ("fx2:gate", ""),
    "fx-limiter": ("fx2:limiter", ""),
    "fx-transient": ("fx2:transient", ""),
    "fx-flanger": ("fx2:flanger", ""),
    "fx-phaser":  ("fx2:phaser", ""),
    "fx-tremolo": ("fx2:tremolo", ""),
    "fx-autofilter": ("fx2:autofilter", ""),
    "fx-bitcrush": ("fx2:bitcrush", ""),
    "fx-ringmod": ("fx2:ringmod", ""),
    "fx-exciter": ("fx2:exciter", ""),
    "fx-stereodelay": ("fx2:stereodelay", ""),
    "fx-utility": ("fx2:utility", ""),
    "fx-width":   ("fx2:width", ""),
    "fx-mbcomp":  ("fx2:mbcomp", ""),
    "fx-menu":    ("fxmenu", ""),
    "breath":     ("breath:show", ""),
    "breath-apply": ("breath", ""),
    "breath-zoom": ("breath,click:btnZoomIn,click:btnZoomIn,click:btnZoomIn", ""),
    # 對話框
    "dlg-import": ("dlg:dlgExport", ""),
    "dlg-banks":  ("dlg:dlgBanks", ""),
    "dlg-devices": ("dlg:dlgDevices", ""),
    "dlg-settings": ("dlg:dlgSettings", ""),
    # ── 2026-11 課程改版新增（35 堂）──────────────────────────
    "file-menu":     ("click:btnFile", ""),
    "edit-menu":     ("click:btnEdit", ""),
    "settings-menu": ("click:btnSettings", ""),
    "shortcuts":     ("click:btnKeys", ""),
    "clip-menu":     ("ctxclip:0", ""),
    "track-menu-audio": ("mkclip,compact:46,ctxtrack:7", ""),
    "track-menu":    ("ctxtrack:0", ""),
    "sections":      ("click:btnSections", ""),
    "section-menu":  ("sectclick", ""),
    "chord-menu":    ("chordclick", ""),
    "zy":            ("zy:0", ""),
    "zy-patch":      ("zypatch:pno.felt:0", ""),
    "note-editor":   ("neopen", ""),
    "stretch":       ("stretch", ""),
    "align":         ("align", ""),
    "demucs":        ("demucs", ""),
    "video":         ("videmo,click:vidClose,visual:text,visual:sub,compact:46", ""),
    "visual":        ("visual:text,visual:sub,click:vidClose,compact:46", ""),
    "vid-panel":     ("visual:text,visual:sub,vidpanel", ""),
    "vid-edit":      ("videmo,visual:text,visual:sub,vidpanel:video", ""),
    "vid-filter":    ("videmo,visual:text,visual:sub,vidpanel:video:濾鏡", ""),
    "vid-trans":     ("videmo:2,visual:text,visual:sub,vidpanel:video:轉場", ""),
    "vid-color":     ("videmo,visual:text,visual:sub,vidpanel:video:調色", ""),
    "preview":       ("videmo,visual:text,visual:sub,compact:46", ""),
    "export":        ("dlg:dlgExport", ""),
    "pr-func":       ("pr,prfunc", ""),
    "load":          ("early", ""),
}

TITLE_SLOW = '<img src="/__SLOW__/shot.png" alt="" style="position:fixed;width:1px;height:1px;opacity:0">'

# 要回報位置的元素：標註框與裁切範圍都用得到
RECT_SELECTORS = [
    "#app", "#inspector", "#arrange", "#headers", "#lanes", "#rulerWrap", "#ruler", "#playhead",
    "#btnFile", "#btnSettings", "#btnImport", "#btnImportMidi", "#btnBanks", "#btnLearn", "#btnHelp",
    "#btnPlay", "#btnRec", "#btnStop", "#btnCycle", "#btnRew", "#btnFwd",
    "#lcd", "#bpm", "#sig", "#btnMetro", "#btnCountIn", "#btnSnap", "#btnTyping",
    "#btnInspector", "#btnMixer", "#btnPiano", "#btnMaster", "#btnArranger", "#btnAlbum", "#btnExport",
    "#btnAddTrack", "#btnAddMidi", "#btnAuto", "#btnChords",
    "#mixer", "#masterPanel", "#pianoroll", "#arranger", "#tbMaster", "#tbLUFS", "#tbGR",
    "#velCurve", "#velCurveDemo", "#velLiveVal", "#insVel",
    ".track-head", ".strip", ".strip-name", ".fx-slot", ".inspector-sec", ".ins-sec",
    ".track-head .tname", ".track-head .tctl", "#inspector section", "#inspector > div",
    "#pianoroll .pr-wrap", "#pianoroll canvas", "#masterPanel canvas", ".chord-lane", ".ruler-chords",
    ".thead", "#headersInner .thead", ".clip-row", ".clip", "#rulerChords",
    ".topbar", ".statusbar", "#stEngine", "#inputSel", "#stLatency", "#emptyHint", "#saveInfo",
    "#projName", "#loopbar", "#tbTarget", ".imeter", "#midiLed", "#btnZoomIn", "#btnZoomOut",
    "#inspector h4", "#inspector .sec", "#inspector .row", ".arr", ".arr-win", ".arr-top",
    ".fx-panel", "#dlgBanks", "#dlgDevices", "#dlgSettings", "#dlgExport", "#headersInner .track-head",
]


def capture(name, do, chrome):
    out = RAW / (name + ".png")
    if out.exists():
        out.unlink()
    READY.clear()
    # 每張圖用全新的設定檔：混音器開關、主題等介面狀態會存在 localStorage / IndexedDB，
    # 共用一份的話第二張之後會沿用前一張的狀態（混音器就一直開著）。
    profile = SHOTS / ("profile-" + name)
    shutil.rmtree(profile, ignore_errors=True)
    from urllib.parse import quote
    # do= 裡面可能有 #（例如 '#inspector'），不轉義的話整段 URL 會被當成 fragment 截掉
    do = (do or "").replace("#", "%23")
    url = (f"http://127.0.0.1:{PORT}/daw-studio/_shot.html?demo=1&do={do}"
           f"&rects={quote('|'.join(RECT_SELECTORS))}")
    proc = subprocess.run(
        [chrome, "--headless=new", "--disable-gpu", "--no-sandbox",
         f"--window-size={WIN_W},{WIN_H}", f"--force-device-scale-factor={DPR}",
         "--hide-scrollbars", "--default-background-color=00000000",
         "--autoplay-policy=no-user-gesture-required",
         f"--user-data-dir={profile}",
         f"--screenshot={out}", url],
        capture_output=True, text=True, timeout=120, encoding="utf-8", errors="replace")
    if not out.exists():
        print("  ! 沒有產生圖", (proc.stderr or "")[-300:])
        return None
    shutil.rmtree(profile, ignore_errors=True)
    meta = RAW / (name + ".json")
    meta.write_text((RECTS["data"] or b"{}").decode("utf-8", "replace"), encoding="utf-8")
    RECTS["data"] = None
    return out


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    RAW.mkdir(parents=True, exist_ok=True)
    build_shot_page()

    # 把慢速圖塞進 _shot.html（複製一份，不動原檔）
    p = BASE / "daw-studio" / "_shot.html"
    s = p.read_text(encoding="utf-8")
    if "__SLOW__" not in s:
        s = s.replace("<body>", "<body>\n" + TITLE_SLOW, 1)
        p.write_text(s, encoding="utf-8")

    wanted = sys.argv[1:]
    names = [n for n in SHOT_LIST if not wanted or n in wanted]

    handler = functools.partial(Handler, directory=str(BASE))
    with socketserver.ThreadingTCPServer(("127.0.0.1", PORT), handler) as httpd:
        httpd.daemon_threads = True
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        for n in names:
            do, extra = SHOT_LIST[n]
            do = ",".join(x for x in (do, extra) if x)
            t0 = time.time()
            # 一張逾時不要讓整批停掉：Chrome 偶爾會卡在某一張（實測 album 卡過 120 秒），
            # 但圖其實已經截好了，後面十幾張不該跟著陪葬。
            try:
                out = capture(n, do, CHROME)
            except subprocess.TimeoutExpired:
                out = RAW / (n + ".png")
                print("  ! " + n + "  截圖逾時，看檔案在不在")
            print(("  ✓ " if out and out.exists() else "  ✗ ") + n + f"  ({time.time() - t0:.1f}s)")
        httpd.shutdown()


if __name__ == "__main__":
    main()
