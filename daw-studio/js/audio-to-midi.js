// 音訊轉 MIDI：人聲／單音旋律、貝斯、鼓組（Kick／Snare／Hat）與和弦辨識（本機分析）。
import { store, newMidiClip, newTrack, clipStart } from './state.js';
import { secToBeat } from './tempo.js';
import { engine } from './engine.js';
import { detectFrames, mergeNotes } from './note-detect.js';
import { uid, toast } from './util.js';

function sliceBuffer(buf, offsetSec, durSec) {
  const sr = buf.sampleRate;
  const s0 = Math.max(0, Math.floor((offsetSec || 0) * sr));
  const s1 = Math.min(buf.length, Math.ceil(((offsetSec || 0) + durSec) * sr));
  const n = Math.max(1, s1 - s0);
  const out = new AudioBuffer({ numberOfChannels: buf.numberOfChannels, length: n, sampleRate: sr });
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(s0, s1), c);
  return out;
}

function snapBeat(t, grid) {
  if (!(grid > 0)) return t;
  return Math.round(t / grid) * grid;
}

// 單音旋律／貝斯：用 YIN 逐格音高偵測後合併成音符
export function melodyToNotes(buf, opts = {}) {
  const bpm = opts.bpm || 120, beatSec = 60 / bpm;
  const isBass = !!opts.bass;
  const frames = detectFrames(buf, 0, Infinity, {
    fmin: opts.fmin ?? (isBass ? 35 : 110),
    fmax: opts.fmax ?? (isBass ? 500 : 1500),
    gate: opts.gate ?? 0.006,
  });
  const raw = mergeNotes(frames);
  const grid = opts.grid || 0;
  const minDur = opts.minDur || 0.05;
  const notes = [];
  for (const n of raw) {
    if (n.e - n.s < minDur) continue;
    let t = n.s / beatSec, d = (n.e - n.s) / beatSec;
    if (grid > 0) {
      const q = snapBeat(t, grid);
      const end = snapBeat(t + d, grid);
      t = q; d = Math.max(grid, end - q);
    }
    t = Math.max(0, t);
    const p = Math.max(0, Math.min(127, Math.round(n.midi)));
    const v = Math.max(50, Math.min(120, Math.round(90 + (n.conf ?? 0.5) * 30)));
    notes.push({ p, t, d: Math.max(1 / 32, d), v });
  }
  return { notes, lengthBeats: notes.length ? Math.ceil(Math.max(...notes.map(n => n.t + n.d)) * 4) / 4 : 0 };
}

// 鼓組轉 MIDI：以 FFT 頻譜通量找 onset，再依低／中／高頻能量分類 Kick(36)／Snare(38)／Hat(42)
function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export function drumsToNotes(buf, opts = {}) {
  const sr = buf.sampleRate, bpm = opts.bpm || 120, beatSec = 60 / bpm;
  const N = 1024, hop = 512;
  const ch0 = buf.getChannelData(0), ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const frames = [];
  const re = new Float32Array(N), im = new Float32Array(N);
  let prevMag = new Float32Array(N / 2);
  for (let p = 0; p + N <= buf.length; p += hop) {
    for (let i = 0; i < N; i++) { re[i] = (ch0[p + i] + ch1[p + i]) * 0.5 * win[i]; im[i] = 0; }
    fftInPlace(re, im);
    const mag = new Float32Array(N / 2);
    let flux = 0, low = 0, mid = 0, high = 0;
    for (let k = 1; k < N / 2; k++) {
      const m = Math.hypot(re[k], im[k]);
      mag[k] = m;
      const diff = m - prevMag[k];
      if (diff > 0) flux += diff;
      const f = k * sr / N;
      if (f < 160) low += m;
      else if (f < 2500) mid += m;
      else if (f > 4500) high += m;
    }
    frames.push({ t: p / sr, flux, low, mid, high, peak: Math.max(low, mid, high) });
    prevMag = mag;
  }
  if (!frames.length) return { notes: [], lengthBeats: 0 };
  const fluxVals = frames.map(f => f.flux).sort((a, b) => a - b);
  const med = fluxVals[Math.floor(fluxVals.length * 0.5)] || 0;
  const th = Math.max(0.02, med * 2.2);
  const raw = [];
  for (let i = 1; i < frames.length - 1; i++) {
    const f = frames[i];
    if (f.flux < th || f.flux < frames[i - 1].flux || f.flux < frames[i + 1].flux) continue;
    if (raw.length && f.t - raw[raw.length - 1].t < 0.055) continue;
    let p;
    if (f.low > f.high * 1.15 && f.low > f.mid * 0.55) p = 36;
    else if (f.high > f.mid * 0.75) p = 42;
    else p = 38;
    raw.push({ t: f.t, p, energy: f.peak });
  }
  const grid = opts.grid || 0;
  const notes = raw.map(f => {
    let t = f.t / beatSec;
    if (grid > 0) t = snapBeat(t, grid);
    return { p: f.p, t: Math.max(0, t), d: grid > 0 ? Math.min(grid, 0.25) : 0.125, v: 96 };
  });
  return { notes, lengthBeats: notes.length ? Math.ceil(Math.max(...notes.map(n => n.t + n.d)) * 4) / 4 : 0 };
}

// 和弦辨識：每拍（或指定解析度）算 chroma，與大三／小三／七和弦模板比對
const CHORD_TPL = [
  { q: 'maj', iv: [0, 4, 7] }, { q: 'min', iv: [0, 3, 7] },
  { q: '7', iv: [0, 4, 7, 10] }, { q: 'maj7', iv: [0, 4, 7, 11] }, { q: 'm7', iv: [0, 3, 7, 10] },
  { q: 'dim', iv: [0, 3, 6] }, { q: 'sus4', iv: [0, 5, 7] },
];
export function analyzeChords(buf, opts = {}) {
  const sr = buf.sampleRate, bpm = opts.bpm || 120, beatSec = 60 / bpm;
  const slotSec = (opts.resolution || 1) * beatSec;
  const N = 4096, hop = 2048;
  const ch0 = buf.getChannelData(0), ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const nSlots = Math.max(1, Math.ceil(buf.duration / slotSec));
  const chroma = Array.from({ length: nSlots }, () => new Float64Array(12));
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let p = 0; p + N <= buf.length; p += hop) {
    for (let i = 0; i < N; i++) { re[i] = (ch0[p + i] + ch1[p + i]) * 0.5 * win[i]; im[i] = 0; }
    fftInPlace(re, im);
    const t = (p + N / 2) / sr;
    const sl = Math.min(nSlots - 1, Math.floor(t / slotSec));
    for (let k = 1; k < N / 2; k++) {
      const f = k * sr / N;
      if (f < 55 || f > 2000) continue;
      const m = Math.hypot(re[k], im[k]);
      // 只看頻譜局部峰，避免相鄰 FFT bin 的旁瓣被當成半音（例如 C 的旁瓣跑到 B）
      if (k + 1 < N / 2 && (m < Math.hypot(re[k - 1], im[k - 1]) || m < Math.hypot(re[k + 1], im[k + 1]))) continue;
      const midi = 69 + 12 * Math.log2(f / 440);
      if (Math.abs(midi - Math.round(midi)) > 0.35) continue;
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[sl][pc] += m;
    }
  }
  const chords = [];
  for (let s = 0; s < nSlots; s++) {
    const c = chroma[s];
    let total = 0; for (let i = 0; i < 12; i++) total += c[i];
    if (total < 1e-4) continue;
    let best = null, bestScore = -Infinity;
    for (const tp of CHORD_TPL) for (let root = 0; root < 12; root++) {
      let score = 0, inside = 0, present = 0;
      for (let i = 0; i < 12; i++) {
        const rel = (i - root + 12) % 12;
        const inChord = tp.iv.includes(rel);
        const v = c[i] / total;
        if (inChord) { score += v; inside += v; if (v > 0.04) present++; }
        else score -= v * (tp.iv.length === 3 ? 0.55 : 0.45);
      }
      // 同樣都是和弦內音時，偏好完整度高的模板（只有 C-E-G 時選 maj，不選 maj7）
      score += inside * 0.2 * (present / tp.iv.length);
      if (score > bestScore) { bestScore = score; best = { root, q: tp.q }; }
    }
    if (best) {
      const t = s * (opts.resolution || 1);
      const prev = chords[chords.length - 1];
      if (prev && prev.root === best.root && prev.q === best.q && Math.abs(prev.t + prev.d - t) < 1e-6) prev.d += (opts.resolution || 1);
      else chords.push({ t, d: opts.resolution || 1, root: best.root, q: best.q });
    }
  }
  return { chords, lengthBeats: nSlots * (opts.resolution || 1) };
}

// 把分析結果建立成新軌道／片段
export function createMidiFromAnalysis(track, clip, res, kind) {
  const startBeat = clip ? secToBeat(store.project, clipStart(clip)) : 0;
  const nc = newMidiClip(Math.max(0, Math.round(startBeat * 100) / 100), Math.max(0.25, res.lengthBeats), res.notes.map(n => ({ ...n })));
  nc.name = kind;
  track.clips.push(nc);
  return nc;
}

export async function audioClipToMidi(clipId, mode = 'melody', opts = {}) {
  const found = store.findClip(clipId);
  if (!found) throw new Error('找不到片段');
  const { track, clip } = found;
  const src = store.buffers.get(clip.bufferId);
  if (!src) throw new Error('找不到片段音訊');
  const part = sliceBuffer(src, clip.offset || 0, clip.duration || src.duration);
  const bpm = store.project.bpm;
  let res, kind = 'Audio → MIDI', defaultInst = 'piano', isDrum = false;
  if (mode === 'bass') {
    res = melodyToNotes(part, { bpm, bass: true, grid: opts.grid || 0 });
    kind = '音轉 MIDI・貝斯'; defaultInst = 'bass';
  } else if (mode === 'drums') {
    res = drumsToNotes(part, { bpm, grid: opts.grid || 0 });
    kind = '音轉 MIDI・鼓組'; defaultInst = 'drums'; isDrum = true;
  } else if (mode === 'chords') {
    res = analyzeChords(part, { bpm, resolution: opts.resolution || 1 });
    kind = '和弦辨識';
  } else {
    res = melodyToNotes(part, { bpm, grid: opts.grid || 0 });
    kind = '音轉 MIDI・旋律';
  }
  store.checkpoint(`音訊轉 MIDI（${kind}）`);
  if (mode === 'chords') {
    store.project.chords = res.chords.map(c => ({ ...c }));
    store.changed('structure');
    return { kind, chords: res.chords.length, notes: 0, track: null, clip: null };
  }
  const t = newTrack(store.project.tracks.length, 'midi');
  t.name = kind.slice(0, 24);
  t.instrument = defaultInst;
  store.project.tracks.push(t);
  const nc = createMidiFromAnalysis(t, clip, res, kind);
  store.selection.trackId = t.id;
  store.changed('structure');
  return { kind, notes: nc.notes.length, track: t, clip: nc, isDrum };
}

// ---------------- 面板 ----------------
let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openAudioToMidiPanel(clipId) {
  const found = store.findClip(clipId);
  if (!found || found.clip.notes || !found.clip.bufferId) { toast('請先選一個音訊片段', 'warn'); return; }
  closePanel();
  panel = document.createElement('div');
  panel.className = 'ar-panel am-panel';
  panel.innerHTML = `
    <div class="ar-head"><b>音訊轉 MIDI（本機分析）</b><span>${found.track.name}／${found.clip.name}</span><button class="tbtn ghost am-x">✕</button></div>
    <div class="ar-body">
      <div class="ext-row"><span>分析類型</span><select class="am-mode">
        <option value="melody">旋律（人聲／單音樂器）</option>
        <option value="bass">貝斯</option>
        <option value="drums">鼓組（Kick／Snare／Hat）</option>
        <option value="chords">和弦辨識（寫入和弦軌）</option>
      </select></div>
      <div class="ext-row"><span>量化格線</span><select class="am-grid"><option value="0">不量化</option><option value="0.25">1/16</option><option value="0.5">1/8</option><option value="1">1/4</option><option value="1.5">1/8 三連音</option></select></div>
      <p class="note">全部在本機以 YIN 音高偵測／FFT 頻譜分析完成，不上傳。旋律與貝斯會建立新的 MIDI 軌；鼓組會分成 Kick(36)／Snare(38)／Hat(42)；和弦辨識會更新和弦軌。</p>
      <div class="ar-actions"><button class="tbtn primary am-run">開始分析</button><button class="tbtn ghost am-cancel">取消</button></div>
    </div>`;
  document.body.appendChild(panel);
  panel.querySelector('.am-x').onclick = closePanel;
  panel.querySelector('.am-cancel').onclick = closePanel;
  panel.querySelector('.am-run').onclick = async () => {
    const btn = panel.querySelector('.am-run'); btn.disabled = true; btn.textContent = '分析中…';
    try {
      const mode = panel.querySelector('.am-mode').value;
      const grid = Number(panel.querySelector('.am-grid').value);
      const res = await audioClipToMidi(clipId, mode, { grid });
      toast(mode === 'chords' ? `和弦辨識完成：${res.chords} 個和弦` : `${res.kind} 完成：${res.notes} 個音符`);
      closePanel();
    } catch (e) { toast('音訊轉 MIDI 失敗：' + e.message, 'error'); btn.disabled = false; btn.textContent = '開始分析'; }
  };
}
