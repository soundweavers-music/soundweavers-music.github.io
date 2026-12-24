// 節奏與 MIDI 產生工具：Step Sequencer（步進音序器）、Arpeggiator（琶音器）、Groove Quantize（律動量化）。
import { store, newMidiClip, newTrack } from './state.js';
import { secToBeat } from './tempo.js';
import { engine } from './engine.js';
import { toast, uid } from './util.js';

// ---------------- Groove Quantize ----------------
export const GROOVES = [
  { id: 'straight', name: 'Straight 直線', desc: '基準格線，不搖擺', offsets: Array(16).fill(0), accents: Array(16).fill(1) },
  { id: 'swing8', name: 'Swing 8ths', desc: '8 分音符後半拍延後（約 2:1 搖擺）', offsets: [0, 0.34, 0, 0.34, 0, 0.34, 0, 0.34, 0, 0.34, 0, 0.34, 0, 0.34, 0, 0.34], accents: Array(16).fill(1) },
  { id: 'swing16', name: 'Swing 16ths', desc: '16 分音符的奇數格稍微往後', offsets: [0, 0.2, 0, 0.2, 0, 0.24, 0, 0.2, 0, 0.2, 0, 0.2, 0, 0.24, 0, 0.2], accents: Array(16).fill(1) },
  { id: 'shuffle', name: 'Shuffle 三連音感', desc: '每拍拆成三連音長–短–中', offsets: [0, 0.33, -0.12, 0.17, 0.42, 0.08, 0, 0.33, -0.12, 0.17, 0.42, 0.08, 0, 0.33, -0.12, 0.17], accents: [1.08, 0.92, 0.96, 1.04, 0.9, 0.96, 1.08, 0.92, 0.96, 1.04, 0.9, 0.96, 1.08, 0.92, 0.96, 1.04] },
  { id: 'mpc16A', name: 'MPC 16A', desc: '經典鼓機 16 分律動 A 型', offsets: [0, 0.04, 0, 0.16, 0, 0.06, 0, 0.2, 0, 0.04, 0, 0.18, 0, 0.08, 0, 0.22], accents: [1.1, 0.85, 0.95, 0.9, 1.05, 0.85, 0.95, 0.88, 1.1, 0.85, 0.95, 0.88, 1.05, 0.85, 0.95, 0.92] },
  { id: 'mpc16B', name: 'MPC 16B', desc: 'MPC 16 分律動 B 型（較拖）', offsets: [0, 0.12, -0.04, 0.28, 0, 0.1, -0.02, 0.24, 0, 0.12, -0.04, 0.26, 0, 0.1, -0.02, 0.22], accents: [1.06, 0.9, 1.02, 0.86, 1.04, 0.9, 1.0, 0.84, 1.06, 0.9, 1.02, 0.86, 1.04, 0.9, 1.0, 0.88] },
  { id: 'funk', name: 'Funk 切分', desc: '反拍重音與提前的切分', offsets: [0, -0.1, 0, 0.12, 0, -0.08, 0.1, 0.16, 0, -0.12, 0, 0.12, 0, 0.05, -0.08, 0.14], accents: [1.05, 0.82, 1.0, 1.1, 0.98, 0.86, 1.06, 1.08, 1.04, 0.82, 1.0, 1.1, 0.98, 0.88, 1.06, 1.08] },
  { id: 'latin', name: 'Latin 拉丁', desc: '3+3+2 的拉丁切分感', offsets: [0, 0.06, 0.1, 0, 0.14, 0.04, 0.1, 0, 0.12, 0.04, 0.08, 0, 0.12, 0.04, 0.1, 0], accents: [1.12, 0.86, 0.96, 1.06, 0.9, 1.02, 0.94, 1.06, 0.94, 0.98, 0.9, 1.04, 0.94, 0.98, 0.9, 0.98] },
];

export function grooveById(id) { return GROOVES.find(g => g.id === id) || GROOVES[0]; }

export function quantizeToGroove(notes, opts = {}) {
  const groove = grooveById(opts.grooveId || 'straight');
  const grid = Math.max(1 / 64, Number(opts.grid) || 0.25);
  const strength = Math.max(0, Math.min(1, opts.strength == null ? 1 : Number(opts.strength)));
  const out = notes.map(n => {
    const idx = Math.round(n.t / grid);
    const off = groove.offsets[((idx % 16) + 16) % 16] * grid;
    const targetT = Math.max(0, idx * grid + off);
    const mul = 1 + (groove.accents[((idx % 16) + 16) % 16] - 1) * strength;
    return {
      ...n,
      t: Math.max(0, n.t + (targetT - n.t) * strength),
      v: Math.max(1, Math.min(127, Math.round((n.v ?? 100) * mul))),
    };
  });
  return out;
}

export function applyGrooveToClip(clip, opts = {}) {
  if (!clip || !Array.isArray(clip.notes)) return 0;
  const out = quantizeToGroove(clip.notes, opts);
  clip.notes = out;
  return out.length;
}

function findMidiClip() {
  for (const id of store.selection.clipIds) {
    const f = store.findClip(id);
    if (f && Array.isArray(f.clip.notes)) return f;
  }
  const t = store.track(store.selection.trackId);
  if (t && t.kind === 'midi' && t.clips.length) return { track: t, clip: t.clips[0] };
  const any = store.project.tracks.find(t => t.kind === 'midi' && t.clips.some(c => Array.isArray(c.notes)));
  if (any) return { track: any, clip: any.clips.find(c => Array.isArray(c.notes)) };
  return null;
}

export function openGroovePanel() {
  closePanels();
  const el = mkPanel('Groove Quantize（律動量化）', `
    <div class="ext-row"><span>目標 MIDI 片段</span><span class="pt-target"></span></div>
    <div class="ext-row"><span>律動</span><select class="pt-groove">${GROOVES.map(g => `<option value="${g.id}">${g.name}</option>`).join('')}</select></div>
    <div class="ext-row"><span>格線</span><select class="pt-grid"><option value="0.25">1/16</option><option value="0.5">1/8</option><option value="0.125">1/32</option><option value="0.3333333333">1/8 三連音</option><option value="0.1666666667">1/16 三連音</option></select></div>
    <div class="ext-row"><span>強度</span><input type="range" class="pt-strength" min="0" max="100" value="80"><b class="pt-sval">80%</b></div>
    <p class="pt-desc note"></p>
    <div class="ext-row"><button class="tbtn primary pt-apply">套用律動量化</button><button class="tbtn ghost pt-close">關閉</button></div>
    <p class="note">把選取（或第一段）MIDI 片段的音符對齊到格線，再依律動模板微調時間與重音。可用 Ctrl+Z 復原。</p>`);
  const f = findMidiClip();
  el.querySelector('.pt-target').textContent = f ? `${f.track.name}／${f.clip.name || 'MIDI'}` : '（先選一個 MIDI 片段）';
  const gs = el.querySelector('.pt-groove'), desc = el.querySelector('.pt-desc');
  const updateDesc = () => { desc.textContent = grooveById(gs.value).desc; };
  gs.onchange = updateDesc; updateDesc();
  const st = el.querySelector('.pt-strength'), sv = el.querySelector('.pt-sval');
  st.oninput = () => { sv.textContent = st.value + '%'; };
  el.querySelector('.pt-apply').onclick = () => {
    const cur = findMidiClip();
    if (!cur) { toast('先選一個 MIDI 片段', 'warn'); return; }
    store.checkpoint('Groove 律動量化');
    const n = applyGrooveToClip(cur.clip, { grooveId: gs.value, grid: Number(el.querySelector('.pt-grid').value), strength: Number(st.value) / 100 });
    store.changed('structure');
    toast(`已套用 ${grooveById(gs.value).name} 到 ${n} 個音符`);
  };
  el.querySelector('.pt-close').onclick = closePanels;
}

// ---------------- Arpeggiator ----------------
export const ARP_QUALITIES = {
  maj: [0, 4, 7], min: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10], sus4: [0, 5, 7], dim: [0, 3, 6], penta: [0, 4, 7, 9],
};

function seeded(seed) {
  let s = (seed || 1) >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function arpSequence(opts = {}) {
  const root = Math.max(0, Math.min(127, Math.round(opts.root ?? 60)));
  const iv = ARP_QUALITIES[opts.quality] || ARP_QUALITIES.maj;
  const octaves = Math.max(1, Math.min(4, Math.round(opts.octaves ?? 1)));
  let base = [];
  for (let o = 0; o < octaves; o++) for (const x of iv) base.push(root + x + o * 12);
  const pattern = opts.pattern || 'up';
  let seq;
  if (pattern === 'down') seq = base.slice().reverse();
  else if (pattern === 'updown') seq = base.concat(base.slice(1, -1).reverse());
  else if (pattern === 'downup') seq = base.slice().reverse().concat(base.slice(1, -1));
  else if (pattern === 'random') {
    const rnd = seeded(opts.seed ?? 7);
    seq = base.slice();
    for (let i = seq.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [seq[i], seq[j]] = [seq[j], seq[i]]; }
  } else if (pattern === 'chord') seq = base;
  else seq = base;
  return seq;
}

export function buildArpeggio(opts = {}) {
  const rate = Math.max(1 / 32, Number(opts.rate) || 0.25);
  const gate = Math.max(0.05, Math.min(1, opts.gate == null ? 0.8 : Number(opts.gate)));
  const bars = Math.max(1, Math.min(16, Math.round(opts.bars ?? 1)));
  const sigNum = opts.sigNum ?? store.project.sigNum ?? 4;
  const totalBeats = bars * sigNum;
  const steps = Math.max(1, Math.floor(totalBeats / rate + 1e-6));
  const seq = arpSequence(opts);
  const isChord = (opts.pattern || 'up') === 'chord';
  const swing = Math.max(0, Math.min(0.5, Number(opts.swing) || 0));
  const notes = [];
  for (let i = 0; i < steps; i++) {
    const t = i * rate + ((i % 2) ? rate * swing : 0);
    const vel = i % Math.max(1, Math.round(sigNum / rate)) === 0 ? 112 : (i % 2 ? 86 : 98);
    if (isChord) {
      for (const p of seq) notes.push({ p, t, d: Math.max(1 / 32, rate * gate), v: vel });
    } else {
      const p = seq[i % seq.length];
      notes.push({ p, t, d: Math.max(1 / 32, rate * gate), v: vel });
    }
  }
  return { notes, lengthBeats: totalBeats };
}

export function applyArpeggio(track, clip, opts) {
  const res = buildArpeggio({ ...opts, sigNum: store.project.sigNum });
  // 以播放頭所在小節起點放新片段（不覆蓋原片段，保留可比較）
  const bar = store.project.sigNum;
  const atBeat = Math.floor(secToBeat(store.project, engine.currentTime()) / bar + 1e-6) * bar;
  const nc = newMidiClip(atBeat, res.lengthBeats, res.notes.map(n => ({ ...n })));
  nc.name = `Arp ${opts.pattern || 'up'}`;
  track.clips.push(nc);
  return nc;
}

export function openArpPanel(trackId) {
  closePanels();
  let t = store.track(trackId);
  if (!t || t.kind !== 'midi') t = store.project.tracks.find(x => x.kind === 'midi');
  const el = mkPanel('Arpeggiator（琶音器）', `
    <div class="ext-row"><span>目標軌道</span><select class="pt-track">${store.project.tracks.filter(x => x.kind === 'midi').map(x => `<option value="${x.id}"${x === t ? ' selected' : ''}>${x.name.replace(/[<>&]/g, '')}</option>`).join('')}</select></div>
    <div class="ext-row"><span>根音</span><input type="number" class="pt-root" min="24" max="96" value="60"><span class="pt-note note"></span></div>
    <div class="ext-row"><span>和弦</span><select class="pt-quality">${Object.keys(ARP_QUALITIES).map(q => `<option value="${q}">${q}</option>`).join('')}</select></div>
    <div class="ext-row"><span>型態</span><select class="pt-pattern"><option value="up">Up 上行</option><option value="down">Down 下行</option><option value="updown">Up/Down 上下</option><option value="downup">Down/Up 下上</option><option value="random">Random 隨機</option><option value="chord">Chord 同時和弦</option></select></div>
    <div class="ext-row"><span>速度</span><select class="pt-rate"><option value="0.25">1/16</option><option value="0.5">1/8</option><option value="1">1/4</option><option value="0.3333333333">1/8 三連音</option><option value="0.125">1/32</option></select></div>
    <div class="ext-row"><span>八度</span><input type="number" class="pt-oct" min="1" max="4" value="1"><span>Gate</span><input type="range" class="pt-gate" min="10" max="100" value="80"><span>小節</span><input type="number" class="pt-bars" min="1" max="16" value="1"></div>
    <div class="ext-row"><span>Swing</span><input type="range" class="pt-swing" min="0" max="50" value="0"></div>
    <div class="ext-row"><button class="tbtn primary pt-go">產生琶音片段</button><button class="tbtn ghost pt-close">關閉</button></div>
    <p class="note">會在播放頭所在小節新增一個 MIDI 片段（不覆蓋原本片段）；沒有 MIDI 軌時會自動建立一條。</p>`);
  const rootEl = el.querySelector('.pt-root'), noteEl = el.querySelector('.pt-note');
  const showNote = () => { const m = Number(rootEl.value) || 60; noteEl.textContent = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); };
  rootEl.oninput = showNote; showNote();
  el.querySelector('.pt-go').onclick = () => {
    let tr = store.track(el.querySelector('.pt-track').value);
    if (!tr) { store.checkpoint('建立琶音軌'); tr = newTrack(store.project.tracks.length, 'midi'); store.project.tracks.push(tr); }
    else store.checkpoint('產生琶音片段');
    const nc = applyArpeggio(tr, null, {
      root: Number(rootEl.value) || 60, quality: el.querySelector('.pt-quality').value,
      pattern: el.querySelector('.pt-pattern').value, rate: Number(el.querySelector('.pt-rate').value),
      octaves: Number(el.querySelector('.pt-oct').value) || 1, gate: Number(el.querySelector('.pt-gate').value) / 100,
      bars: Number(el.querySelector('.pt-bars').value) || 1, swing: Number(el.querySelector('.pt-swing').value) / 100,
    });
    store.selection.trackId = tr.id;
    store.changed('structure');
    toast(`已產生琶音片段（${nc.notes.length} 個音符，${nc.lengthBeats} 拍）`);
  };
  el.querySelector('.pt-close').onclick = closePanels;
}

// ---------------- Step Sequencer ----------------
export function buildStepNotes(steps, opts = {}) {
  const rate = Math.max(1 / 32, Number(opts.rate) || 0.25);
  const note = Math.max(0, Math.min(127, Math.round(opts.note ?? 60)));
  const bars = Math.max(1, Math.min(16, Math.round(opts.bars ?? 1)));
  const gate = Math.max(0.1, Math.min(1, opts.gate == null ? 0.9 : Number(opts.gate)));
  const len = Math.max(1, steps.length);
  const patternBeats = len * rate;
  const notes = [];
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < len; i++) {
      const s = steps[i];
      if (!s || !s.on) continue;
      notes.push({
        p: s.note != null ? s.note : note,
        t: b * patternBeats + i * rate,
        d: Math.max(1 / 32, rate * (s.gate ?? gate)),
        v: s.accent ? (s.vel ?? 122) : (s.vel ?? 92),
      });
    }
  }
  return { notes, lengthBeats: patternBeats * bars };
}

export function applySteps(track, steps, opts = {}) {
  const res = buildStepNotes(steps, opts);
  const bar = store.project.sigNum;
  const atBeat = Math.floor(secToBeat(store.project, engine.currentTime()) / bar + 1e-6) * bar;
  const c = newMidiClip(atBeat, res.lengthBeats, res.notes);
  c.name = `Steps ${steps.length}`;
  track.clips.push(c);
  return c;
}

export function openStepPanel(trackId) {
  closePanels();
  let t = store.track(trackId);
  if (!t || t.kind !== 'midi') t = store.project.tracks.find(x => x.kind === 'midi');
  const steps = Array.from({ length: 16 }, () => ({ on: false, accent: false }));
  const el = mkPanel('Step Sequencer（步進音序器）', `
    <div class="ext-row"><span>目標軌道</span><select class="pt-track">${store.project.tracks.filter(x => x.kind === 'midi').map(x => `<option value="${x.id}"${x === t ? ' selected' : ''}>${x.name.replace(/[<>&]/g, '')}</option>`).join('')}</select></div>
    <div class="pt-steps">${steps.map((_, i) => `<button type="button" class="pt-step" data-i="${i}" title="點一下開關；右鍵切換重音"><span class="pt-step-no">${i + 1}</span></button>`).join('')}</div>
    <div class="ext-row"><span>音高</span><input type="number" class="pt-note" min="0" max="127" value="60"><span class="pt-note-name note"></span>
      <span>速度</span><select class="pt-rate"><option value="0.25">1/16</option><option value="0.5">1/8</option><option value="1">1/4</option><option value="0.125">1/32</option></select>
      <span>小節</span><input type="number" class="pt-bars" min="1" max="16" value="1"></div>
    <div class="ext-row"><button class="tbtn ghost pt-all">全開</button><button class="tbtn ghost pt-none">全關</button><button class="tbtn primary pt-go">產生步進片段</button><button class="tbtn ghost pt-close">關閉</button></div>
    <p class="note">16 步格：點一下開／關，右鍵切換重音（力度 122／92）。會在播放頭所在小節新增 MIDI 片段。</p>`);
  const noteEl = el.querySelector('.pt-note'), nameEl = el.querySelector('.pt-note-name');
  const showNote = () => { const m = Number(noteEl.value) || 0; nameEl.textContent = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); };
  noteEl.oninput = showNote; showNote();
  const draw = () => el.querySelectorAll('.pt-step').forEach((b, i) => {
    b.classList.toggle('on', steps[i].on); b.classList.toggle('acc', steps[i].accent);
  });
  el.querySelectorAll('.pt-step').forEach(b => {
    b.onclick = () => { const i = Number(b.dataset.i); steps[i].on = !steps[i].on; draw(); };
    b.oncontextmenu = e => { e.preventDefault(); const i = Number(b.dataset.i); steps[i].on = true; steps[i].accent = !steps[i].accent; draw(); };
  });
  el.querySelector('.pt-all').onclick = () => { steps.forEach((s, i) => { s.on = true; s.accent = i % 4 === 0; }); draw(); };
  el.querySelector('.pt-none').onclick = () => { steps.forEach(s => { s.on = false; s.accent = false; }); draw(); };
  el.querySelector('.pt-go').onclick = () => {
    let tr = store.track(el.querySelector('.pt-track').value);
    if (!tr) { store.checkpoint('建立步進軌'); tr = newTrack(store.project.tracks.length, 'midi'); store.project.tracks.push(tr); }
    else store.checkpoint('產生步進片段');
    const c = applySteps(tr, steps, { note: Number(noteEl.value) || 0, rate: Number(el.querySelector('.pt-rate').value), bars: Number(el.querySelector('.pt-bars').value) || 1 });
    store.selection.trackId = tr.id;
    store.changed('structure');
    toast(`已產生步進片段（${c.notes.length} 個音符）`);
  };
  el.querySelector('.pt-close').onclick = closePanels;
  draw();
}

// ---------------- 面板共用 ----------------
let panel = null;
function closePanels() { if (panel) { panel.remove(); panel = null; } }
function mkPanel(title, html) {
  closePanels();
  panel = document.createElement('div');
  panel.className = 'ext-panel pt-panel';
  panel.innerHTML = `<div class="ext-head"><b>${title}</b><button class="tbtn ghost pt-x">✕</button></div><div class="ext-body">${html}</div>`;
  document.body.appendChild(panel);
  panel.querySelector('.pt-x').onclick = closePanels;
  return panel;
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanels(); });
