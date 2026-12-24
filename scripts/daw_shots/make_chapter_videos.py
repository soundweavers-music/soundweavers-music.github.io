#!/usr/bin/env python3
"""產生既有 DAW 課程第 1–35 堂的示範影片（重用 make_course_media 的錄影、游標與音訊管線）。

用法：python scripts/daw_shots/make_chapter_videos.py [ch01 ...] [--lang zh|en]
輸出：assets/daw-course/daw-XX-*.mp4 / *-poster.webp（英文版在 assets/daw-course/en/）
"""
from __future__ import annotations
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_course_media as mcm

PRE = r"""
const sleep = ms => new Promise(r => setTimeout(r, ms));
const d = window.__daw, st = d.store, $ = id => document.getElementById(id);
const q = (s, r = document) => r.querySelector(s);
const qa = (s, r = document) => [...r.querySelectorAll(s)];
const esc = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
async function makeAudio() {
  const sr = 48000, len = sr * 4;
  const buf = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  const data = buf.getChannelData(0);
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  for (let i = 0; i < len; i++) {
    const t = i / sr; let v = 0;
    if (t < 3.3) {
      const f = 220 * (1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t));
      const ph = (t * f) % 1;
      v = (2 * ph - 1) * 0.16 * Math.min(1, t * 30, Math.max(0, (3.3 - t) * 30));
    } else if (t < 3.55) v = rnd() * 0.02;
    data[i] = v;
  }
  let tr = st.project.tracks.filter(x => x.kind === 'audio').pop();
  if (!tr) { $('btnAddTrack').click(); await sleep(350); tr = st.project.tracks[st.project.tracks.length - 1]; }
  if (!tr || tr.kind !== 'audio') return null;
  tr.name = document.documentElement.lang.startsWith('en') ? 'Vocal' : '主唱';
  st.buffers.set('chVox', buf);
  const clip = { id: 'chVoxClip', name: tr.name, start: 2, duration: 4, offset: 0, bufferId: 'chVox', gainDb: 0, fadeIn: 0.01, fadeOut: 0.01 };
  tr.clips.length = 0; tr.clips.push(clip);
  st.selection.trackId = tr.id; st.selection.clipIds = new Set([clip.id]);
  st.changed('structure'); await sleep(450);
  return { track: tr, clip };
}
async function makeVideo() {
  const { buildMp4 } = await import('./js/mp4-writer.js');
  const { importVideoFiles } = await import('./js/video.js');
  const VW = 640, VH = 360, fps = 30, N = 90;
  const cv = new OffscreenCanvas(VW, VH); const g = cv.getContext('2d'); const chunks = []; let avcC = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description && !avcC) avcC = new Uint8Array(meta.decoderConfig.description);
      const dd = new Uint8Array(chunk.byteLength); chunk.copyTo(dd); chunks.push({ data: dd, key: chunk.type === 'key' });
    }, error: e => (window.__ERRS || []).push('vid: ' + (e && e.message)),
  });
  const cfg = { codec: 'avc1.42001f', width: VW, height: VH, bitrate: 900000, framerate: fps };
  const sup = await VideoEncoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
  if (!sup.supported) throw new Error('no H.264 encoder');
  enc.configure(cfg);
  for (let i = 0; i < N; i++) {
    const t = i / fps;
    const grd = g.createLinearGradient(0, 0, VW, VH);
    grd.addColorStop(0, 'hsl(' + (205 + 35 * Math.sin(t * 2)) + ',62%,46%)');
    grd.addColorStop(1, 'hsl(' + (22 + 28 * Math.cos(t * 1.7)) + ',72%,56%)');
    g.fillStyle = grd; g.fillRect(0, 0, VW, VH);
    g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.arc(VW / 2 + 140 * Math.cos(t * 1.6), VH / 2 + 70 * Math.sin(t * 2.2), 44, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 38px sans-serif'; g.fillText('DEMO ' + (i + 1), 22, 58);
    const f = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
    enc.encode(f, { keyFrame: i % 30 === 0 }); f.close();
  }
  await enc.flush();
  const bytes = buildMp4({ width: VW, height: VH, fps, videoSamples: chunks, avcC, audio: null });
  const file = new File([bytes], 'demo.mp4', { type: 'video/mp4' });
  await importVideoFiles([file], null, 0);
  await sleep(1800);
  return file;
}
async function addFx(type, track, params) {
  const { newFx } = await import('./js/effects.js');
  const fx = newFx(type); if (params) Object.assign(fx.params, params);
  const t = track || st.project.tracks[0];
  t.inserts = t.inserts || []; t.inserts.push(fx); st.changed('fx'); await sleep(260);
  d.openFxPanel(t.id, fx.id); await sleep(500);
  const pnl = q('.fx-panel'); if (pnl && window.__curMove) window.__curMove(pnl, true);
  await sleep(250);
  return fx;
}
function firstMidi() { return st.project.tracks.find(t => t.kind === 'midi' && t.clips && t.clips.length); }
"""


def act(core: str, duration: float = 6.0):
    return {
        "stills": [], "duration": duration, "mobile": False,
        "video": "",  # filled below
        "js": "(async () => {\n" + PRE + "\n" + core + "\n})()",
    }


CHAPTERS = {
    "ch01": ("daw-01-overview", 7, r"""
      $('btnMixer').click(); await sleep(750);
      $('btnMixer').click(); await sleep(400);
      const mt = firstMidi(); if (mt) d.openPianoRoll(mt.clips[0].id);
      await sleep(500); const pr = $('pianoroll'); if (pr && window.__curMove) window.__curMove(pr, true);
      await sleep(450); window.__still1 = true; await sleep(650);
    """),
    "ch02": ("daw-02-shortcuts", 7, r"""
      $('btnFile').click(); await sleep(500); esc(); await sleep(380);
      $('btnEdit').click(); await sleep(500); esc(); await sleep(380);
      $('btnSettings').click(); await sleep(650); window.__still1 = true; await sleep(550); esc(); await sleep(350);
      $('btnKeys').click(); await sleep(650);
    """),
    "ch03": ("daw-03-tracks", 6.5, r"""
      const th = q('.thead'); const s = th && th.querySelector('[data-act=solo]');
      if (s) { s.click(); await sleep(700); window.__still1 = true; await sleep(550); s.click(); await sleep(350); }
      const m = th && th.querySelector('[data-act=mute]'); if (m) { m.click(); await sleep(500); m.click(); await sleep(300); }
      const r = th && th.querySelector('[data-act=arm]'); if (r) { r.click(); await sleep(500); r.click(); }
    """),
    "ch04": ("daw-04-project", 5.5, r"""
      const inp = $('projName'); if (inp) { inp.focus(); inp.select && inp.select(); }
      await sleep(450); $('btnFile').click(); await sleep(750); window.__still1 = true; await sleep(550);
      esc(); await sleep(300);
    """),
    "ch05": ("daw-05-import", 5.5, r"""
      await makeAudio(); await sleep(350);
      const insp = $('inspector'); if (insp) insp.scrollTop = 0;
      window.__still1 = true; await sleep(700);
    """),
    "ch06": ("daw-06-edit", 6.5, r"""
      await makeAudio(); await sleep(350);
      d.engine.seek(3); await sleep(300);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', ctrlKey: true, bubbles: true }));
      await sleep(650); window.__still1 = true; await sleep(600);
    """),
    "ch07": ("daw-07-recording", 6, r"""
      await makeAudio(); await sleep(350);
      const th = qa('.thead').find(x => x.querySelector('[data-act=monitor]'));
      const mon = th && th.querySelector('[data-act=monitor]');
      const arm = th && th.querySelector('[data-act=arm]');
      if (arm) { arm.click(); await sleep(450); }
      if (mon) { mon.click(); await sleep(650); window.__still1 = true; await sleep(500); mon.click(); }
      if (arm) arm.click();
    """),
    "ch08": ("daw-08-latency", 5.5, r"""
      $('btnSettings').click(); await sleep(420);
      const b = q('.ctxmenu button'); if (b) b.click();
      await sleep(850); window.__still1 = true; await sleep(650);
      const dlg = $('dlgDevices'); if (dlg && dlg.open) dlg.close();
      await sleep(300);
    """),
    "ch09": ("daw-09-stretch", 6.5, r"""
      const info = await makeAudio(); if (info) {
        const m = await import('./js/stretch-ui.js');
        m.openStretchPanel(info.clip.id); await sleep(750);
        const btn = qa('button').find(x => /150%/.test(x.textContent));
        if (btn) { btn.click(); await sleep(550); }
        window.__still1 = true; await sleep(600);
      }
    """),
    "ch10": ("daw-10-midi", 6, r"""
      const mt = firstMidi(); if (mt) d.openPianoRoll(mt.clips[0].id);
      await sleep(500); const pr = $('pianoroll'); if (pr && window.__curMove) window.__curMove(pr, true);
      await sleep(450); window.__still1 = true; await sleep(650);
    """),
    "ch11": ("daw-11-prtools", 6, r"""
      const mt = firstMidi(); if (mt) d.openPianoRoll(mt.clips[0].id);
      await sleep(750);
      const hb = $('prToolHelp'); if (hb) { hb.click(); await sleep(650); }
      window.__still1 = true; await sleep(550);
    """),
    "ch12": ("daw-12-timbres", 6.5, r"""
      const mt = firstMidi();
      if (mt) {
        st.selection.trackId = mt.id; st.emit('select', {}); await sleep(450);
        const sel = q('.inst-sel');
        if (sel && window.__curMove) window.__curMove(sel, true);
        await sleep(250);
        if (sel && sel.options.length > 1) {
          sel.selectedIndex = sel.selectedIndex === 0 ? 1 : 0;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(700);
        }
        const insp = $('inspector'); if (insp) insp.scrollTop = 0;
      }
      window.__still1 = true; await sleep(600);
    """),
    "ch13": ("daw-13-synth", 6.5, r"""
      const mt = firstMidi();
      if (mt) {
        const m = await import('./js/zy-ui.js');
        m.openSynthPicker(mt.id); await sleep(750);
        const card = q('.zy-item'); if (card) { card.click(); await sleep(650); }
        window.__still1 = true; await sleep(550);
        const dlg = $('dlgSynth'); if (dlg && dlg.open) dlg.close();
      }
    """),
    "ch14": ("daw-14-banks", 5.5, r"""
      $('btnBanks').click(); await sleep(800); window.__still1 = true; await sleep(650);
      const dlg = $('dlgBanks'); if (dlg && dlg.open) dlg.close();
      await sleep(200);
    """),
    "ch15": ("daw-15-chords", 5.5, r"""
      if (st.project.showChords) { $('btnChords').click(); await sleep(450); }
      $('btnChords').click(); await sleep(750);
      window.__still1 = true; await sleep(600);
    """),
    "ch16": ("daw-16-sections", 5.5, r"""
      if (st.project.showSections) { $('btnSections').click(); await sleep(450); }
      $('btnSections').click(); await sleep(750);
      window.__still1 = true; await sleep(600);
    """),
    "ch17": ("daw-17-arranger1", 6, r"""
      $('btnArranger').click(); await sleep(900);
      const key = q('.arr-kb .arr-k, .arr-kb [data-m]'); if (key) { key.click(); await sleep(450); }
      window.__still1 = true; await sleep(600);
    """),
    "ch18": ("daw-18-arranger2", 6.5, r"""
      $('btnArranger').click(); await sleep(800);
      const sb = q('.arr-styles button'); if (sb) { sb.click(); await sleep(550); }
      const sec = q('.arr-secs button'); if (sec) { sec.click(); await sleep(700); }
      window.__still1 = true; await sleep(550);
    """),
    "ch19": ("daw-19-arranger3", 6.5, r"""
      $('btnArranger').click(); await sleep(800);
      const key = q('.arr-kb .arr-k, .arr-kb [data-m]'); if (key) { key.click(); await sleep(450); }
      const part = q('.arr-parts button, .arr-parts .arr-part'); if (part) { part.click(); await sleep(500); }
      window.__still1 = true; await sleep(550);
    """),
    "ch20": ("daw-20-aiarrange", 6, r"""
      $('btnAI').click(); await sleep(650);
      const tab = q('.aiw-tabs [data-tab="arrange"]'); if (tab) { tab.click(); await sleep(750); }
      window.__still1 = true; await sleep(650);
    """),
    "ch21": ("daw-21-aicompose", 6, r"""
      $('btnAI').click(); await sleep(650);
      const tab = q('.aiw-tabs [data-tab="compose"]'); if (tab) { tab.click(); await sleep(800); }
      window.__still1 = true; await sleep(650);
    """),
    "ch22": ("daw-22-effects", 5.5, r"""
      const slot = q('.fx-slot.add'); if (slot) { slot.click(); await sleep(800); }
      window.__still1 = true; await sleep(650);
      esc(); await sleep(250);
    """),
    "ch23": ("daw-23-eq", 5.5, r"""
      await addFx('eq', st.project.tracks[0]); window.__still1 = true; await sleep(700);
    """),
    "ch24": ("daw-24-comp", 5.5, r"""
      await addFx('comp', st.project.tracks[0]); window.__still1 = true; await sleep(700);
    """),
    "ch25": ("daw-25-space", 5.5, r"""
      await addFx('reverb', st.project.tracks[0]); window.__still1 = true; await sleep(700);
    """),
    "ch26": ("daw-26-mixer", 6, r"""
      if ($('mixer').classList.contains('hidden')) $('btnMixer').click();
      await sleep(750);
      const f = q('#mixer input[type=range]'); if (f) { f.value = String(Number(f.min || -60) + 6); f.dispatchEvent(new Event('input', { bubbles: true })); }
      await sleep(550); window.__still1 = true; await sleep(650);
    """),
    "ch27": ("daw-27-automation", 6, r"""
      if (!st.project.showAutomation) $('btnAuto').click();
      await sleep(800); window.__still1 = true; await sleep(700);
    """),
    "ch28": ("daw-28-tune1", 6.5, r"""
      const info = await makeAudio();
      if (info) { await addFx('tune', info.track, { key: 9, retune: 55, amount: 70 }); window.__still1 = true; await sleep(650); }
    """),
    "ch29": ("daw-29-tune2", 9, r"""
      const info = await makeAudio();
      if (info) {
        await addFx('tune', info.track, { key: 9, retune: 55, amount: 70 });
        const b = q('.fx-panel .atx-nopen'); if (b) { b.click(); await sleep(1000); }
        const an = qa('button').find(x => /分析這一軌|Analyze/.test(x.textContent));
        if (an) { an.click(); await sleep(3200); }
        window.__still1 = true; await sleep(650);
      }
    """),
    "ch30": ("daw-30-harmony", 6.5, r"""
      const info = await makeAudio();
      if (info) { await addFx('harm', info.track); window.__still1 = true; await sleep(650); }
    """),
    "ch31": ("daw-31-breath", 7, r"""
      const sr = 48000, len = sr * 3;
      const buf = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr }); const data = buf.getChannelData(0);
      let seed = 12345, lp = 0; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
      for (let i = 0; i < len; i++) {
        const t = i / sr; let v = 0;
        if (t < .5 || (t >= 1 && t < 2)) v = Math.sin(2 * Math.PI * 220 * t) * .3;
        else if (t >= .8 && t < 1) { const w = rnd(); lp = lp * .7 + w * .3; v = lp * .04; }
        data[i] = v;
      }
      const tr = st.project.tracks.find(x => x.kind === 'audio') || st.project.tracks[0];
      st.buffers.set('chBreath', buf);
      tr.clips.push({ id: 'chBreathClip', name: tr.name, start: 0, duration: 3, offset: 0, bufferId: 'chBreath', gainDb: 0, fadeIn: 0, fadeOut: 0 });
      st.selection.trackId = tr.id; st.changed('structure'); await sleep(300);
      d.openBreathPanel(tr.id); await sleep(450);
      const bp = q('.brx-panel'); if (bp && window.__curMove) window.__curMove(bp, true);
      await sleep(500); window.__still1 = true; await sleep(600);
    """),
    "ch32": ("daw-32-separate", 6.5, r"""
      const info = await makeAudio();
      if (info) {
        const m = await import('./js/demucs-ui.js');
        await m.openAiSeparate(info.clip.id); await sleep(900);
        window.__still1 = true; await sleep(650);
      }
    """),
    "ch33": ("daw-33-master", 7, r"""
      $('btnMaster').click(); await sleep(850);
      const b = $('mpAnalyze'); if (b) { b.click(); await sleep(1400); }
      window.__still1 = true; await sleep(650);
    """),
    "ch34": ("daw-34-video", 8.5, r"""
      try {
        await makeVideo(); await sleep(450);
        $('btnAddVisual').click(); await sleep(300);
        let items = qa('.ctxmenu button'); if (items[1]) { items[1].click(); await sleep(450); }
        $('btnAddVisual').click(); await sleep(300);
        items = qa('.ctxmenu button'); if (items[2]) { items[2].click(); await sleep(450); }
        const m = await import('./js/video.js'); m.toggleVideoPreview(true); await sleep(800);
        window.__still1 = true; await sleep(650);
      } catch (e) { (window.__ERRS || []).push('ch34: ' + e.message); window.__still1 = true; await sleep(400); }
    """),
    "ch35": ("daw-35-imageedit", 8.5, r"""
      try {
        await makeVideo(); await sleep(400);
        const vt = st.project.tracks.find(x => x.kind === 'video' && x.clips && x.clips.length);
        if (vt) {
          st.selection.trackId = vt.id; st.selection.clipIds = new Set([vt.clips[0].id]); st.emit('select', {}); await sleep(700);
          const tab = qa('.vp-tabs button').find(b => /濾鏡|Filter/i.test(b.textContent)); if (tab) { tab.click(); await sleep(550); }
          const thumb = q('.vp-thumb'); if (thumb) { thumb.click(); await sleep(500); }
        }
        window.__still1 = true; await sleep(500);
        $('btnExport').click(); await sleep(600);
        const fmt = $('dlgExport [name=format]'); if (fmt) { fmt.value = 'mp4'; fmt.dispatchEvent(new Event('change', { bubbles: true })); await sleep(500); }
      } catch (e) { (window.__ERRS || []).push('ch35: ' + e.message); window.__still1 = true; await sleep(400); }
    """),
}


def build_features():
    out = {}
    for key, (video, dur, core) in CHAPTERS.items():
        out[key] = {
            "stills": [],
            "video": video + ".mp4",
            "duration": dur,
            "mobile": False,
            "js": "(async () => {\n" + PRE + "\n" + core + "\n})()",
        }
    return out


def main():
    mcm.FEATURES = build_features()
    args = sys.argv[1:]
    lang = None
    if "--lang" in args:
        i = args.index("--lang"); lang = args[i + 1]; del args[i:i + 2]
    feats = args or list(CHAPTERS.keys())
    bad = [f for f in feats if f not in CHAPTERS]
    if bad:
        raise SystemExit(f"unknown chapter feature: {bad}")
    sys.argv = [sys.argv[0]] + feats + (["--lang", lang] if lang else [])
    return mcm.main()


if __name__ == "__main__":
    sys.exit(main())
