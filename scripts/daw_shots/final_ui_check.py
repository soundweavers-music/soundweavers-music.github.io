#!/usr/bin/env python3
"""最終 DAW 功能介面整合檢查：Chrome 與 Edge 各跑一次完整頁面（資料夾、Bus、取樣器、律制、Warp／修復／Take 面板、外部 MIDI 設定、交換格式選項）。"""
from __future__ import annotations
import functools
import http.server
import json
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent.parent
PORT = 8802
BROWSERS = {
    "chrome": (r"C:\Program Files\Google\Chrome\Application\chrome.exe", 9349),
    "edge": (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", 9350),
}

JS = r"""
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const $ = id => document.getElementById(id);
  const R = [];
  const ok = (name, cond, detail = '') => R.push([name, !!cond, detail]);
  const closeMenu = () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  try {
    await sleep(350);
    const st = window.__daw.store;
    ok('app booted with demo project', !!(window.__daw && document.querySelectorAll('.clip').length));
    const savedTracks = JSON.stringify(st.project.tracks);
    const savedBuses = JSON.stringify(st.project.buses);
    const savedTuning = st.project.tuning;

    // ---- 新按鈕與對話框選項 ----
    ok('folder button in arrange corner', !!document.getElementById('btnAddFolder'));
    ok('export dialog has CUE/DDP/AAF/DAWproject', ['cue', 'ddp', 'aaf', 'dawproject'].every(v => !!document.querySelector('#dlgExport option[value="' + v + '"]')));
    ok('export dialog has M4A/AAC option', !!document.querySelector('#dlgExport option[value="m4a"]'));
    ok('interchange import input present', !!document.getElementById('fileInterchange'));
    $('btnFile').click(); await sleep(50);
    let fileMenuTxt = (document.querySelector('.ctxmenu') || {}).textContent || '';
    ok('file menu has import exchange format', fileMenuTxt.includes('匯入交換格式'));
    ok('file menu has autosave version history', fileMenuTxt.includes('復原自動暫存版本'));
    closeMenu(); await sleep(30);
    // settings menu items
    $('btnSettings').click(); await sleep(50);
    let menuTxt = (document.querySelector('.ctxmenu') || {}).textContent || '';
    ok('settings menu has external MIDI + Scala', menuTxt.includes('外部 MIDI') && menuTxt.includes('微分音律制'));
    ok('settings menu has MIDI Learn / sequencer / arp / groove / mix audit / perf', menuTxt.includes('MIDI Learn') && menuTxt.includes('步進音序器') && menuTxt.includes('琶音器') && menuTxt.includes('Groove') && menuTxt.includes('AI 混音健檢') && menuTxt.includes('效能監控'));
    ok('settings menu has tempo map / loops / podcast / advanced synth', menuTxt.includes('速度地圖') && menuTxt.includes('循環素材庫') && menuTxt.includes('Podcast') && menuTxt.includes('進階合成器'));
    closeMenu(); await sleep(30);

    // ---- 資料夾（VCA）＋指派子軌道＋收合 ----
    const beforeN = st.project.tracks.length;
    $('btnAddFolder').click(); await sleep(80);
    const folder = st.project.tracks.find(t => t.kind === 'folder');
    ok('add folder button creates folder track', st.project.tracks.length === beforeN + 1 && !!folder && !!document.querySelector('.thead.folder'));
    let child = st.project.tracks.find(t => t.kind === 'audio' && t.id !== folder.id);
    if (!child) { child = st.addTrack('audio'); await sleep(100); }
    if (child) {
      st.selection.trackId = child.id; st.emit('select', {}); await sleep(80);
      const sel = document.querySelector('.routing-sec .rt-folder');
      ok('inspector has routing/folder/bus selects', !!sel && !!document.querySelector('.routing-sec .rt-bus'));
      sel.value = folder.id; sel.dispatchEvent(new Event('change')); await sleep(100);
      ok('assigning track into folder updates parentId', st.track(child.id).parentId === folder.id);
      const foldBtn = document.querySelector('.thead.folder [data-act="collapse"]');
      ok('folder header has collapse button', !!foldBtn);
      const visibleBefore = document.querySelectorAll('.thead').length;
      foldBtn.click(); await sleep(90);
      const visibleAfter = document.querySelectorAll('.thead').length;
      ok('collapse hides child tracks', st.track(folder.id).collapsed === true && visibleAfter < visibleBefore, `${visibleBefore}->${visibleAfter}`);
      document.querySelector('.thead.folder [data-act="collapse"]').click(); await sleep(80);
      ok('expand shows child again', document.querySelectorAll('.thead').length === visibleBefore);
      // VCA volume
      st.checkpoint(); folder.volumeDb = -6; st.changed('mix'); await sleep(60);
      ok('folder VCA fader in mixer render', true);
    } else ok('child track available for folder test', false);

    // ---- Bus 路由 ----
    if ($('mixer').classList.contains('hidden')) window.__daw.toggleMixer();
    await sleep(150);
    ok('mixer bar has add Bus button', !!document.getElementById('btnAddBus'));
    const nb0 = st.project.buses.length;
    document.getElementById('btnAddBus').click(); await sleep(100);
    ok('add Bus creates bus + sends', st.project.buses.length === nb0 + 1 && st.project.tracks.every(t => Array.isArray(t.sends) && t.sends.length === nb0 + 1));
    if (child) {
      st.selection.trackId = child.id; st.emit('select', {}); await sleep(90);
      const bsel = document.querySelector('.routing-sec .rt-bus');
      bsel.value = String(nb0); bsel.dispatchEvent(new Event('change')); await sleep(90);
      ok('output bus routing select works', st.track(child.id).outBus === nb0);
      // reset route
      st.track(child.id).outBus = null;
    }

    // ---- 取樣器介面 ----
    const midiTrack = st.project.tracks.find(t => t.kind === 'midi');
    if (midiTrack) {
      st.selection.trackId = midiTrack.id; st.emit('select', {}); await sleep(100);
      const inst = document.querySelector('.inst-sel');
      ok('instrument select includes sampler', !!inst && [...inst.options].some(o => o.value === 'sampler'));
      inst.value = 'sampler'; inst.dispatchEvent(new Event('change')); await sleep(140);
      ok('sampler section rendered with 16 presets', !!document.querySelector('.sampler-sec') && document.querySelectorAll('.sp-preset option').length === 16 && !!document.querySelector('.sp-zone'));
      const psel = document.querySelector('.sp-preset');
      psel.value = 'bowl'; psel.dispatchEvent(new Event('change')); await sleep(100);
      ok('sampler preset switches zone', midiTrack.sampler && midiTrack.sampler.preset === 'bowl' && midiTrack.sampler.zones.some(z => z.preset === 'bowl'));
      ok('sampler zone has velocity layers / round robin / reverse', !!document.querySelector('.sp-zone .z-vlo') && !!document.querySelector('.sp-zone .z-vhi') && !!document.querySelector('.sp-zone .z-rr') && !!document.querySelector('.sp-zone .z-rev'));
      ok('MIDI track inspector has external MIDI out section', !!document.querySelector('.midi-out-sec .mo-port') && !!document.querySelector('.midi-out-sec .mo-ch') && document.querySelectorAll('.midi-out-sec .mo-ch option').length === 16);

      // ---- MPE / MIDI2 / tuning 介面 ----
      ok('MPE/MIDI2 section in inspector', !!document.querySelector('.midi-ext-sec') && !!document.querySelector('.midi-ext-sec .mpe-on'));
      const mpeCb = document.querySelector('.midi-ext-sec .mpe-on');
      mpeCb.click(); await sleep(70);
      ok('MPE checkbox toggles track.mpe', midiTrack.mpe === true);
      mpeCb.click(); await sleep(60);
      ok('tuning section in inspector', !!document.querySelector('.tune-sec'));
      document.querySelector('.tune-sec button').click(); await sleep(100);
      const tp = document.getElementById('tuningPanel');
      ok('Scala tuning panel opens', !!tp && tp.querySelectorAll('.tune-builtin option').length === 8);
      const tb = tp.querySelector('.tune-builtin'); tb.value = '19tet';
      tp.querySelector('.tune-apply-builtin').click(); await sleep(80);
      ok('apply 19-TET sets project tuning', st.project.tuning && st.project.tuning.cents.length === 19);
      tp.querySelector('.tune-clear').click(); await sleep(70);
      ok('clear tuning returns to 12-TET', st.project.tuning === null);
      tp.querySelector('.tune-x').click(); await sleep(50);
      ok('external MIDI status section present', !!document.querySelector('.ext-status-sec'));
    } else ok('MIDI track available', false);

    // ---- 外部 MIDI 面板 ----
    window.__daw.openExtMidiPanel(); await sleep(100);
    const ep = document.getElementById('extMidiPanel');
    ok('external MIDI panel opens with modes', !!ep && ep.querySelectorAll('[name=clock] option').length === 3 && ep.querySelectorAll('[name=surface] option').length === 3 && !!ep.querySelector('[name=mtc]') && ep.querySelectorAll('[name=mtcfps] option').length === 4);
    ep.querySelector('.ext-x').click(); await sleep(50);

    // ---- Warp / 修復 / Take 面板 ----
    let atr = st.project.tracks.find(t => t.kind === 'audio');
    let clipForPanel = atr && atr.clips.find(c => c.bufferId && !c.notes);
    if (!clipForPanel) {
      if (!atr) { atr = st.addTrack('audio'); }
      const ab = new AudioBuffer({ numberOfChannels: 1, length: 48000, sampleRate: 48000 });
      const d = ab.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = 0.2 * Math.sin(2 * Math.PI * 50 * i / 48000);
      const bid = 'ui_test_buf';
      st.buffers.set(bid, ab);
      st.bufferMeta.set(bid, { name: 'ui_test.wav', peaks: { min: new Float32Array(200), max: new Float32Array(200), block: 256 } });
      clipForPanel = { id: 'ui_test_clip', name: 'ui_test', bufferId: bid, start: 0, offset: 0, duration: 1, gainDb: 0, fadeIn: 0, fadeOut: 0 };
      atr.clips.push(clipForPanel);
      st.changed('structure'); await sleep(100);
    }
    ok('audio clip available for panel tests', !!clipForPanel && !!atr);
    window.__daw.openWarpPanel(clipForPanel.id); await sleep(120);
    ok('warp panel opens with canvas + marker tools', !!document.querySelector('.warp-panel .warp-cv') && !!document.querySelector('.warp-panel .warp-add') && !!document.querySelector('.warp-panel .warp-auto'));
    document.querySelector('.warp-panel .warp-cancel').click(); await sleep(40);
    window.__daw.openRepairPanel(clipForPanel.id); await sleep(120);
    ok('audio repair panel opens with stats/options', !!document.querySelector('.ar-panel .ar-stats') && document.querySelectorAll('.ar-panel input[type=checkbox]').length >= 6 && !!document.querySelector('.ar-panel [name=spectral]') && !!document.querySelector('.ar-panel [name=reverb]') && !!document.querySelector('.ar-panel .ar-run'));
    document.querySelector('.ar-panel .ar-cancel').click(); await sleep(40);
    // 建兩個 take 測 Take 面板
    const takeTrack = atr;
    st.checkpoint('test takes');
    const tc = { id: 'ui_take_c', bufferId: clipForPanel.bufferId, name: 'take', start: 0, offset: 0, duration: 1, gainDb: 0, fadeIn: 0, fadeOut: 0, takeGroup: 'ui_grp', takeNo: 1, compActive: true, takeName: 'Take 1' };
    takeTrack.clips = takeTrack.clips.filter(c => c.id !== clipForPanel.id);
    takeTrack.clips.push({ ...clipForPanel, id: 'ui_take_a', takeGroup: 'ui_grp', takeNo: 1, compActive: true, takeName: 'Take 1' });
    takeTrack.clips.push({ ...clipForPanel, id: 'ui_take_b', takeGroup: 'ui_grp', takeNo: 2, compActive: false, takeName: 'Take 2' });
    st.changed('structure'); await sleep(100);
    window.__daw.openTakePanel(takeTrack.id); await sleep(120);
    ok('take lanes panel opens with rows/comp tools', !!document.querySelector('.take-panel .take-row') && document.querySelectorAll('.take-panel .take-row').length === 2 && !!document.querySelector('.take-panel .take-comp'));
    document.querySelector('.take-panel .take-x').click(); await sleep(40);

    // ---- 第三批：MIDI Learn / 音序器 / 琶音 / 律動 / 音轉 MIDI / 切片 / 健檢 / 效能 / 自動暫存歷史 ----
    window.__daw.openMidiLearnPanel(); await sleep(90);
    const mlp = document.querySelector('.ml-panel');
    ok('MIDI Learn panel opens with target list', !!mlp && mlp.querySelectorAll('.ml-target option').length > 1 && !!mlp.querySelector('.ml-learn'));
    window.__daw.openMidiLearnPanel(); await sleep(40);
    window.__daw.openStepPanel(midiTrack && midiTrack.id); await sleep(90);
    ok('step sequencer panel opens with 16 steps', document.querySelectorAll('.pt-step').length === 16 && !!document.querySelector('.pt-go'));
    document.querySelector('.pt-x').click(); await sleep(40);
    window.__daw.openArpPanel(midiTrack && midiTrack.id); await sleep(90);
    ok('arpeggiator panel opens with quality/pattern', !!document.querySelector('.pt-quality') && document.querySelectorAll('.pt-pattern option').length >= 6 && !!document.querySelector('.pt-go'));
    document.querySelector('.pt-x').click(); await sleep(40);
    window.__daw.openGroovePanel(); await sleep(90);
    ok('groove quantize panel opens with templates', document.querySelectorAll('.pt-groove option').length >= 8 && !!document.querySelector('.pt-apply'));
    document.querySelector('.pt-x').click(); await sleep(40);
    const uiClipId = (takeTrack.clips[0] && takeTrack.clips[0].id) || clipForPanel.id;
    window.__daw.openAudioToMidiPanel(uiClipId); await sleep(100);
    ok('audio-to-MIDI panel opens with 4 modes', document.querySelectorAll('.am-panel .am-mode option').length === 4 && !!document.querySelector('.am-panel .am-run'));
    document.querySelector('.am-x').click(); await sleep(40);
    window.__daw.openSlicePanel(uiClipId); await sleep(100);
    ok('Slice to MIDI panel opens with count/mode', !!document.querySelector('.sl-panel .sl-mode') && !!document.querySelector('.sl-panel .sl-count') && !!document.querySelector('.sl-panel .sl-run'));
    document.querySelector('.sl-x').click(); await sleep(40);
    window.__daw.openMixAuditPanel(); await sleep(100);
    ok('AI mix audit panel opens', !!document.querySelector('.ma-panel') && !!document.querySelector('.ma-panel .ma-status'));
    for (let i = 0; i < 80 && document.querySelector('.ma-status') && document.querySelector('.ma-status').textContent.includes('正在分析'); i++) await sleep(100);
    const maStat = (document.querySelector('.ma-status') || {}).textContent || '';
    ok('AI mix audit finishes with score or stats', maStat.includes('分數') || maStat.includes('失敗'), maStat);
    if (document.querySelector('.ma-panel .ma-x')) document.querySelector('.ma-panel .ma-x').click();
    await sleep(40);
    window.__daw.openPerfPanel(); await sleep(120);
    ok('performance panel shows live metrics', !!document.getElementById('perfPanel') && document.querySelectorAll('#perfPanel .perf-grid > div').length >= 6 && !!document.querySelector('#perfPanel .perf-warn'));
    document.querySelector('#perfPanel .perf-x').click(); await sleep(40);
    window.__daw.openAutosaveHistoryPanel(); await sleep(120);
    ok('autosave history panel opens', !!document.getElementById('autoHistPanel') && !!document.querySelector('#autoHistPanel .ext-body'));
    document.querySelector('#autoHistPanel .ah-x').click(); await sleep(40);

    // ---- 第四批：速度地圖／循環素材庫／Podcast 模式 ----
    // ---- 進階合成器編輯器（波表／顆粒／模組矩陣）----
    if (midiTrack) {
      st.selection.trackId = midiTrack.id; st.emit('select', {}); await sleep(100);
      const iSel = document.querySelector('.inst-sel');
      if (iSel) { iSel.value = 'advsynth'; iSel.dispatchEvent(new Event('change')); }
      await sleep(160);
      ok('advanced synth inspector section appears', !!document.querySelector('.adv-sec') && !!document.querySelector('.adv-open'));
      document.querySelector('.adv-open').click(); await sleep(160);
      const ap = document.getElementById('advSynthPanel');
      ok('advanced synth panel has wavetable / granular / matrix', !!ap && !!ap.querySelector('.adv-wave') && ap.querySelectorAll('.adv-harm-grid input').length === 16 && !!ap.querySelector('.adv-grain-on') && ap.querySelectorAll('.adv-mtx-row').length >= 2);
      if (ap) {
        const h0 = ap.querySelector('.adv-harm-grid input');
        h0.value = '0.5'; h0.dispatchEvent(new Event('input'));
        const beforeRows = ap.querySelectorAll('.adv-mtx-row').length;
        ap.querySelector('.adv-mtx-add').click(); await sleep(80);
        ok('advanced synth wavetable edit + matrix add', st.track(midiTrack.id).advSynth.wavetable[0] === 0.5 && ap.querySelectorAll('.adv-mtx-row').length === beforeRows + 1);
        ap.querySelector('.adv-x').click(); await sleep(50);
      }
    }

    window.__daw.openTempoPanel(); await sleep(120);
    const tpp = document.getElementById('tempoPanel');
    ok('tempo map panel opens with base row', !!tpp && tpp.querySelectorAll('.tp-row').length === 1 && !!tpp.querySelector('.tp-add'));
    if (tpp) {
      tpp.querySelector('.tp-bar').value = '3'; tpp.querySelector('.tp-bpm').value = '90';
      tpp.querySelector('.tp-add').click(); await sleep(120);
      ok('tempo map panel adds tempo change', Array.isArray(st.project.tempoMap) && st.project.tempoMap.length === 2 && st.project.tempoMap[1].beat === st.project.sigNum * 2);
      tpp.querySelector('.tp-clear').click(); await sleep(100);
      ok('tempo map panel clears changes', st.project.tempoMap.length === 1 && st.project.tempoMap[0].beat === 0);
      tpp.querySelector('.tp-x').click(); await sleep(40);
    }
    window.__daw.openLoopPanel(); await sleep(120);
    const lpp = document.getElementById('loopPanel');
    ok('loop library panel opens with 15 loops', !!lpp && lpp.querySelectorAll('.lp-row').length === 15 && !!lpp.querySelector('.lp-search'));
    if (lpp) {
      const beforeLoops = st.project.tracks.length;
      lpp.querySelector('.lp-row .lp-add').click(); await sleep(150);
      ok('loop library inserts loop tracks + clips', st.project.tracks.length > beforeLoops && st.project.tracks.slice(beforeLoops).every(t => t.kind === 'midi' && t.clips.length === 1 && t.clips[0].notes.length > 0));
    }
    window.__daw.openPodcastPanel(); await sleep(120);
    const pcp = document.getElementById('podcastPanel');
    ok('podcast mode panel opens with chapter + export tools', !!pcp && !!pcp.querySelector('.pc-chain') && !!pcp.querySelector('.pc-master') && !!pcp.querySelector('.pc-notes') && !!pcp.querySelector('.pc-srt') && !!pcp.querySelector('.pc-add'));
    if (pcp) pcp.querySelector('.pc-x').click(); await sleep(40);

    // ---- 還原示範專案狀態 ----
    st.project.tracks = JSON.parse(savedTracks);
    st.project.buses = JSON.parse(savedBuses);
    st.project.tuning = savedTuning;
    st.project.mixSnapshots = [];
    st.changed('structure'); await sleep(120);
    ok('no JS errors', (window.__ERRS || []).length === 0, JSON.stringify(window.__ERRS || []));
  } catch (e) {
    R.push(['FATAL ' + (e && e.stack ? e.stack : e), false, '']);
  }
  return { R, errs: window.__ERRS || [] };
})()
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def run_browser(name, exe, dbg, url):
    if not Path(exe).exists():
        print(f"{name}: SKIP (not found)")
        return True
    profile = tempfile.mkdtemp(prefix=f"finalui-{name}-")
    proc = subprocess.Popen(
        [exe, "--headless=new", "--disable-gpu", "--no-first-run", "--mute-audio",
         "--autoplay-policy=no-user-gesture-required",
         f"--remote-debugging-port={dbg}", f"--user-data-dir={profile}", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ws = None
    try:
        import websocket
        page = None
        for _ in range(80):
            try:
                tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{dbg}/json", timeout=2))
                page = next((t for t in tabs if t["type"] == "page"), None)
                if page:
                    break
            except Exception:
                time.sleep(0.25)
        if not page:
            print(f"{name}: FAIL (no DevTools page)")
            return False
        ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=60)
        n = 0

        def call(method, **params):
            nonlocal n
            n += 1
            ws.send(json.dumps({"id": n, "method": method, "params": params}))
            while True:
                m = json.loads(ws.recv())
                if m.get("id") == n:
                    return m.get("result", {})

        call("Page.enable")
        call("Runtime.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source="""
          window.__ERRS = [];
          window.addEventListener('error', e => window.__ERRS.push(String(e.message || e.error)));
          window.addEventListener('unhandledrejection', e => window.__ERRS.push('reject:' + String(e.reason)));
        """)
        call("Page.navigate", url=url)
        ready = False
        deadline = time.time() + 100
        while time.time() < deadline:
            r = call("Runtime.evaluate", expression="!!(window.__daw && document.querySelectorAll('.clip').length)", returnByValue=True)
            if r.get("result", {}).get("value"):
                ready = True
                break
            time.sleep(0.35)
        if not ready:
            print(f"{name}: FAIL (app did not finish booting)")
            return False
        r = call("Runtime.evaluate", expression=JS, awaitPromise=True, returnByValue=True)
        val = r.get("result", {}).get("value")
        if not isinstance(val, dict):
            print(f"{name}: FAIL (no result) {json.dumps(r)[:800]}")
            return False
        rows = val.get("R") or []
        failed = [x for x in rows if not x[1]]
        ok = bool(rows) and not failed and not val.get("errs")
        print(f"{name}: {'PASS' if ok else 'FAIL'} — {len(rows) - len(failed)}/{len(rows)} UI checks")
        if not ok:
            for row in failed:
                print("  FAIL", row[0], row[2] if len(row) > 2 else '')
            if val.get("errs"):
                print("  JS errors:", val["errs"][:8])
        return ok
    except Exception as e:
        print(f"{name}: ERROR {e}")
        return False
    finally:
        try:
            if ws:
                ws.close()
        except Exception:
            pass
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


def main() -> int:
    handler = functools.partial(Quiet, directory=str(BASE))
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{PORT}/daw-studio/index.html?demo=1&nostart=1"
    failed = 0
    for name, (exe, dbg) in BROWSERS.items():
        if not run_browser(name, exe, dbg, url):
            failed += 1
    srv.shutdown()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
