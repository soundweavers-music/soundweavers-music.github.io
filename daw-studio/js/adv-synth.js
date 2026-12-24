// 進階合成器（Advanced Synth）：波表編輯器 + 顆粒合成 + 模組化調變矩陣（modulation matrix）。
// 使用標準 Web Audio 節點即時合成，播放與離線輸出共用同一套 voice，不必載入 worklet。
// 設定存在 track.advSynth，波形／濾波器／顆粒／矩陣全部可以即時調整。

export const MOD_SOURCES = [
  ['none', '—'], ['lfo1', 'LFO 1'], ['lfo2', 'LFO 2'], ['ampEnv', 'Amp Envelope'],
  ['filterEnv', 'Filter Envelope'], ['velocity', 'Velocity'], ['keytrack', 'Key Track'], ['random', 'Random'],
];
export const MOD_DESTS = [
  ['pitch', 'Pitch'], ['detune', 'Detune'], ['cutoff', 'Filter Cutoff'], ['resonance', 'Resonance'],
  ['level', 'Level'], ['pan', 'Pan'], ['grainPos', 'Grain Position'], ['grainSize', 'Grain Size'],
];
export const MOD_DEST_SCALE = { pitch: 400, detune: 100, cutoff: 6000, resonance: 12, level: 0.5, pan: 1, grainPos: 0.5, grainSize: 0.5 };
export const HARMONICS = 16;

export const WAVETABLE_PRESETS = {
  sine: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  saw: Array.from({ length: HARMONICS }, (_, k) => Math.round((1 / (k + 1)) * 1000) / 1000),
  square: Array.from({ length: HARMONICS }, (_, k) => (k % 2 === 0 ? Math.round((1 / (k + 1)) * 1000) / 1000 : 0)),
  organ: [1, 0.55, 0.22, 0.42, 0.12, 0.25, 0.08, 0.22, 0.05, 0.12, 0.04, 0.1, 0.03, 0.08, 0.02, 0.06],
  bell: [1, 0, 0.42, 0.08, 0.28, 0.04, 0.18, 0.02, 0.12, 0, 0.08, 0, 0.05, 0, 0.03, 0],
  hollow: [1, 0, 0, 0.5, 0, 0, 0.3, 0, 0, 0, 0.18, 0, 0, 0, 0.1, 0],
  bright: Array.from({ length: HARMONICS }, (_, k) => Math.round((0.25 + 0.75 * Math.abs(Math.sin((k + 1) * 1.7))) / Math.sqrt(k + 1) * 0.6 * 1000) / 1000),
  soft: Array.from({ length: HARMONICS }, (_, k) => Math.round(1 / Math.pow(k + 1, 2.2) * 1000) / 1000),
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, d) => Number.isFinite(Number(v)) ? Number(v) : d;
const clone = o => JSON.parse(JSON.stringify(o));

export function defaultAdvSynth() {
  return {
    osc1: { wave: 'sawtooth', level: 0.5, octave: 0, detune: 0 },
    osc2: { wave: 'sine', level: 0.22, octave: -1, detune: 7 },
    wavetable: WAVETABLE_PRESETS.saw.slice(),
    filter: { type: 'lowpass', cutoff: 2600, resonance: 3.5, envAmount: 1.5, attack: 0.02, decay: 0.35, sustain: 0.45, release: 0.35 },
    amp: { attack: 0.01, decay: 0.18, sustain: 0.82, release: 0.32 },
    lfo1: { rate: 4.8, wave: 'sine' },
    lfo2: { rate: 0.45, wave: 'triangle' },
    matrix: [
      { id: 'mod_lfo1_cutoff', src: 'lfo1', dest: 'cutoff', amount: 22 },
      { id: 'mod_vel_level', src: 'velocity', dest: 'level', amount: 18 },
    ],
    grain: { on: false, density: 18, size: 0.085, pos: 0.35, scatter: 0.3, pitch: 0, level: 0.7, bufferId: null },
    master: 0.72,
  };
}

export function normalizeAdvSynth(raw) {
  const base = defaultAdvSynth();
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {
    osc1: { ...base.osc1, ...(r.osc1 || {}) },
    osc2: { ...base.osc2, ...(r.osc2 || {}) },
    wavetable: Array.from({ length: HARMONICS }, (_, i) => clamp(num((r.wavetable || base.wavetable)[i], i === 0 ? 1 : 0), -1, 1)),
    filter: { ...base.filter, ...(r.filter || {}) },
    amp: { ...base.amp, ...(r.amp || {}) },
    lfo1: { ...base.lfo1, ...(r.lfo1 || {}) },
    lfo2: { ...base.lfo2, ...(r.lfo2 || {}) },
    matrix: [],
    grain: { ...base.grain, ...(r.grain || {}) },
    master: clamp(num(r.master, base.master), 0, 1.5),
  };
  out.osc1.wave = ['sine', 'triangle', 'sawtooth', 'square', 'custom'].includes(out.osc1.wave) ? out.osc1.wave : 'sawtooth';
  out.osc2.wave = ['sine', 'triangle', 'sawtooth', 'square', 'custom'].includes(out.osc2.wave) ? out.osc2.wave : 'sine';
  out.osc1.level = clamp(num(out.osc1.level, 0.5), 0, 1);
  out.osc2.level = clamp(num(out.osc2.level, 0.22), 0, 1);
  out.osc1.octave = clamp(Math.round(num(out.osc1.octave, 0)), -3, 3);
  out.osc2.octave = clamp(Math.round(num(out.osc2.octave, -1)), -3, 3);
  out.osc1.detune = clamp(num(out.osc1.detune, 0), -100, 100);
  out.osc2.detune = clamp(num(out.osc2.detune, 7), -100, 100);
  out.filter.type = ['lowpass', 'bandpass', 'highpass'].includes(out.filter.type) ? out.filter.type : 'lowpass';
  out.filter.cutoff = clamp(num(out.filter.cutoff, 2600), 60, 16000);
  out.filter.resonance = clamp(num(out.filter.resonance, 3.5), 0.1, 24);
  out.filter.envAmount = clamp(num(out.filter.envAmount, 1.5), -3, 4);
  out.filter.attack = clamp(num(out.filter.attack, 0.02), 0.001, 4);
  out.filter.decay = clamp(num(out.filter.decay, 0.35), 0.005, 6);
  out.filter.sustain = clamp(num(out.filter.sustain, 0.45), 0, 1);
  out.filter.release = clamp(num(out.filter.release, 0.35), 0.005, 6);
  out.amp.attack = clamp(num(out.amp.attack, 0.01), 0.001, 4);
  out.amp.decay = clamp(num(out.amp.decay, 0.18), 0.005, 6);
  out.amp.sustain = clamp(num(out.amp.sustain, 0.82), 0, 1);
  out.amp.release = clamp(num(out.amp.release, 0.32), 0.01, 8);
  for (const k of ['lfo1', 'lfo2']) {
    out[k].rate = clamp(num(out[k].rate, k === 'lfo1' ? 4.8 : 0.45), 0.02, 40);
    out[k].wave = ['sine', 'triangle', 'sawtooth', 'square'].includes(out[k].wave) ? out[k].wave : 'sine';
  }
  out.matrix = normalizeMatrix(r.matrix != null ? r.matrix : base.matrix);
  const g = out.grain;
  if (g.bufferId === undefined) g.bufferId = null;
  g.on = !!g.on;
  g.density = clamp(Math.round(num(g.density, 18)), 1, 48);
  g.size = clamp(num(g.size, 0.085), 0.012, 0.4);
  g.pos = clamp(num(g.pos, 0.35), 0, 1);
  g.scatter = clamp(num(g.scatter, 0.3), 0, 0.6);
  g.pitch = clamp(num(g.pitch, 0), -24, 24);
  g.level = clamp(num(g.level, 0.7), 0, 1.5);
  return out;
}

export function normalizeMatrix(rows) {
  const out = [];
  for (const [i, r] of (Array.isArray(rows) ? rows : []).entries()) {
    if (!r || r.src === 'none') continue;
    const src = MOD_SOURCES.some(([v]) => v === r.src) && r.src !== 'none' ? r.src : null;
    const dest = MOD_DESTS.some(([v]) => v === r.dest) ? r.dest : null;
    if (!src || !dest) continue;
    out.push({ id: r.id || `mod_${i}`, src, dest, amount: clamp(Math.round(num(r.amount, 0)), -100, 100) });
  }
  return out;
}

export function getAdvSynth(track) {
  if (!track) return defaultAdvSynth();
  if (!track.advSynth || typeof track.advSynth !== 'object') track.advSynth = defaultAdvSynth();
  else track.advSynth = normalizeAdvSynth(track.advSynth);
  return track.advSynth;
}

// 諧波振幅 → 一個週期的波形取樣（0..n-1）；純函式，波表編輯器與測試共用
export function wavetableSamples(harmonics, n = 256) {
  const h = Array.from({ length: HARMONICS }, (_, i) => clamp(num((harmonics || [])[i], 0), -1, 1));
  let norm = 0;
  for (let k = 0; k < h.length; k++) norm += Math.abs(h[k]);
  const scale = norm > 0 ? Math.min(1, 1 / norm) : 0;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / n) * Math.PI * 2;
    let v = 0;
    for (let k = 0; k < h.length; k++) if (h[k]) v += h[k] * Math.sin((k + 1) * x);
    out[i] = Math.max(-1, Math.min(1, v * scale));
  }
  return out;
}

const waveCache = new WeakMap();
export function makePeriodicWave(ctx, harmonics) {
  let m = waveCache.get(ctx);
  if (!m) { m = new Map(); waveCache.set(ctx, m); }
  const key = Array.from({ length: HARMONICS }, (_, i) => Math.round(num((harmonics || [])[i], 0) * 1000)).join(',');
  if (m.has(key)) return m.get(key);
  const real = new Float32Array(HARMONICS + 1), imag = new Float32Array(HARMONICS + 1);
  for (let k = 0; k < HARMONICS; k++) imag[k + 1] = clamp(num((harmonics || [])[k], 0), -1, 1);
  const pw = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  if (m.size > 64) m.delete(m.keys().next().value);
  m.set(key, pw);
  return pw;
}

export const ADV_PRESETS = [
  {
    id: 'pad', name: '模組 Pad', desc: '雙鋸齒波、緩起音與 LFO 掃濾波',
    patch: { osc1: { wave: 'sawtooth', level: 0.42, octave: 0, detune: -4 }, osc2: { wave: 'sawtooth', level: 0.34, octave: -1, detune: 9 }, filter: { cutoff: 1500, resonance: 2.8, envAmount: 1.2, attack: 0.35, decay: 0.8, sustain: 0.55, release: 0.8 }, amp: { attack: 0.45, decay: 0.4, sustain: 0.85, release: 0.9 }, lfo1: { rate: 0.28, wave: 'sine' }, lfo2: { rate: 0.18, wave: 'triangle' }, matrix: [{ id: 'mp1', src: 'lfo1', dest: 'cutoff', amount: 26 }, { id: 'mp2', src: 'lfo2', dest: 'pan', amount: 30 }, { id: 'mp3', src: 'velocity', dest: 'level', amount: 15 }], grain: { on: false }, master: 0.7 },
  },
  {
    id: 'lead', name: '波表 Lead', desc: '自訂諧波波表、LFO 顫音與亮度調變',
    patch: { osc1: { wave: 'custom', level: 0.62, octave: 0, detune: 0 }, osc2: { wave: 'sine', level: 0.16, octave: 1, detune: 6 }, wavetable: WAVETABLE_PRESETS.bright, filter: { cutoff: 3600, resonance: 4.5, envAmount: 1.8, attack: 0.005, decay: 0.22, sustain: 0.5, release: 0.25 }, amp: { attack: 0.005, decay: 0.15, sustain: 0.85, release: 0.22 }, lfo1: { rate: 5.4, wave: 'sine' }, matrix: [{ id: 'ml1', src: 'lfo1', dest: 'pitch', amount: 12 }, { id: 'ml2', src: 'velocity', dest: 'cutoff', amount: 28 }], grain: { on: false }, master: 0.7 },
  },
  {
    id: 'granular', name: '顆粒雲', desc: '顆粒取樣層 + 緩慢移動的濾波與空間感',
    patch: { osc1: { wave: 'sine', level: 0.12, octave: 0, detune: 0 }, osc2: { wave: 'triangle', level: 0.08, octave: -1, detune: 4 }, filter: { cutoff: 4200, resonance: 1.8, envAmount: 0.8, attack: 0.2, decay: 0.6, sustain: 0.6, release: 0.7 }, amp: { attack: 0.08, decay: 0.3, sustain: 0.8, release: 0.5 }, matrix: [{ id: 'mg1', src: 'lfo2', dest: 'pan', amount: 25 }, { id: 'mg2', src: 'velocity', dest: 'grainSize', amount: 20 }], grain: { on: true, density: 24, size: 0.11, pos: 0.42, scatter: 0.38, pitch: 0, level: 0.9, bufferId: null }, master: 0.72 },
  },
  {
    id: 'bell', name: '玻璃鐘', desc: '鐘形諧波波表與長釋音',
    patch: { osc1: { wave: 'custom', level: 0.52, octave: 0, detune: 0 }, osc2: { wave: 'custom', level: 0.22, octave: 1, detune: 11 }, wavetable: WAVETABLE_PRESETS.bell, filter: { cutoff: 5200, resonance: 2.5, envAmount: 1.4, attack: 0.003, decay: 0.8, sustain: 0.24, release: 1.2 }, amp: { attack: 0.003, decay: 1.4, sustain: 0.2, release: 1.6 }, matrix: [{ id: 'mb1', src: 'velocity', dest: 'cutoff', amount: 35 }, { id: 'mb2', src: 'lfo1', dest: 'detune', amount: 8 }], grain: { on: false }, master: 0.66 },
  },
];

export function applyAdvPreset(track, id) {
  const P = ADV_PRESETS.find(x => x.id === id) || ADV_PRESETS[0];
  const base = defaultAdvSynth();
  track.advSynth = normalizeAdvSynth({
    ...base, ...clone(P.patch),
    osc1: { ...base.osc1, ...clone(P.patch.osc1 || {}) },
    osc2: { ...base.osc2, ...clone(P.patch.osc2 || {}) },
    filter: { ...base.filter, ...clone(P.patch.filter || {}) },
    amp: { ...base.amp, ...clone(P.patch.amp || {}) },
    lfo1: { ...base.lfo1, ...clone(P.patch.lfo1 || {}) },
    lfo2: { ...base.lfo2, ...clone(P.patch.lfo2 || {}) },
    grain: { ...base.grain, ...clone(P.patch.grain || {}) },
  });
  return track.advSynth;
}

export function advSynthTail(params) {
  const P = normalizeAdvSynth(params);
  const g = P.grain.on ? (P.grain.size || 0.08) * 1.2 : 0;
  return Math.min(5, P.amp.release * 1.5 + g + 0.25);
}

// 內建顆粒音源：程式產生 2 秒帶泛音的柔和樣本（沒有載入音檔時使用）
const cloudCache = new WeakMap();
function cloudBuffer(ctx) {
  let b = cloudCache.get(ctx);
  if (b) return b;
  const sr = ctx.sampleRate || 48000;
  const len = Math.round(sr * 2);
  b = ctx.createBuffer(1, len, sr);
  const d = b.getChannelData(0);
  let seed = 0x13572468;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 2147483648) - 1; };
  const f0 = 220;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let v = 0;
    for (const [ratio, amp, dec] of [[1, 0.45, 1.1], [2.01, 0.22, 1.5], [3.02, 0.14, 2.0], [4.97, 0.08, 2.8], [6.1, 0.05, 3.6]]) {
      v += amp * Math.sin(2 * Math.PI * f0 * ratio * t) * Math.exp(-t * dec);
    }
    v += rnd() * 0.05 * Math.exp(-t * 1.6);
    const fade = Math.min(1, t * 12) * Math.min(1, (2 - t) * 8);
    d[i] = clamp(v * fade * 0.75, -1, 1);
  }
  cloudCache.set(ctx, b);
  return b;
}

function grainSourceBuffer(ctx, params, buffers) {
  const id = params.grain.bufferId;
  if (id && buffers && buffers.get) {
    const b = buffers.get(id);
    if (b) return b;
  }
  return cloudBuffer(ctx);
}

function staticModValue(src, midi, vel, rnd) {
  if (src === 'velocity') return clamp(vel / 127, 0, 1);
  if (src === 'keytrack') return clamp((midi - 60) / 48, -1, 1);
  if (src === 'random') return rnd();
  return 0;
}

function spawnGrains(ctx, dest, P, midi, vel, when, totalDur, buffers) {
  if (!P.grain.on) return [];
  const g = P.grain;
  const buf = grainSourceBuffer(ctx, P, buffers);
  const sr = buf.sampleRate || 48000;
  let seed = (Math.round(midi * 97) + Math.round(g.pos * 1000) + Math.round(g.size * 1000) + Math.round(g.density * 13)) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let posMod = 0, sizeMod = 0;
  for (const row of P.matrix) {
    if (row.dest !== 'grainPos' && row.dest !== 'grainSize') continue;
    const amt = row.amount / 100;
    const val = ['lfo1', 'lfo2', 'ampEnv', 'filterEnv'].includes(row.src) ? 0 : staticModValue(row.src, midi, vel, rnd);
    if (row.dest === 'grainPos') posMod += val * amt;
    else sizeMod += val * amt;
  }
  const gSize = clamp(g.size * (1 + sizeMod * 0.7), 0.012, 0.4);
  const basePos = clamp(g.pos + posMod * 0.45, 0, 1) * Math.max(0.01, buf.duration - gSize);
  const count = Math.min(72, Math.max(1, Math.round(g.density * Math.max(0.2, totalDur))));
  const amp = clamp(g.level * 0.32 / Math.sqrt(Math.max(1, g.density * gSize)), 0.005, 0.5) * (0.35 + 0.65 * clamp(vel / 127, 0, 1));
  const nodes = [];
  for (let i = 0; i < count; i++) {
    const slot = totalDur / count;
    const st = Math.max(when, when + i * slot + (rnd() - 0.5) * slot * 0.7);
    if (st >= when + totalDur - 0.005) break;
    const off = clamp(basePos + (rnd() * 2 - 1) * g.scatter * buf.duration, 0, Math.max(0, buf.duration - 0.02));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const rate = Math.pow(2, ((midi - 60) + (g.pitch || 0)) / 12);
    src.playbackRate.value = clamp(rate, 0.125, 8);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, st);
    gain.gain.linearRampToValueAtTime(amp, st + gSize * 0.42);
    gain.gain.linearRampToValueAtTime(0, st + gSize);
    src.connect(gain);
    let out = gain;
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = (rnd() * 2 - 1) * 0.55;
      gain.connect(pan); out = pan;
    }
    out.connect(dest);
    try { src.start(st, off); src.stop(st + gSize + 0.03); } catch (_) { /* noop */ }
    nodes.push(src);
  }
  return nodes;
}

// 即時 voice：回傳 { end, release(t), kill(t) }
export function startAdvVoice(ctx, dest, rawParams, midi, vel, when = ctx.currentTime, buffers = null, opts = {}) {
  const P = normalizeAdvSynth(rawParams);
  const t0 = Math.max(0, when);
  const baseHz = 440 * Math.pow(2, (midi - 69) / 12);
  const velGain = 0.3 + 0.7 * Math.pow(clamp(vel / 127, 0, 1), 1.2);

  const master = ctx.createGain();
  master.gain.value = P.master * velGain;
  const levelMod = ctx.createGain();
  levelMod.gain.value = 1;
  let panner = null;
  let tailOut = levelMod;
  if (ctx.createStereoPanner) {
    panner = ctx.createStereoPanner(); panner.pan.value = 0;
    levelMod.connect(panner); tailOut = panner;
  }
  tailOut.connect(master); master.connect(dest);

  const amp = ctx.createGain();
  amp.gain.value = 0;
  const filter = ctx.createBiquadFilter();
  filter.type = P.filter.type;
  filter.frequency.value = P.filter.cutoff;
  filter.Q.value = P.filter.resonance;
  const mix = ctx.createGain();
  mix.connect(filter); filter.connect(amp); amp.connect(levelMod);

  // 振幅包絡
  const a = P.amp.attack, d = P.amp.decay, s = P.amp.sustain, r = P.amp.release;
  amp.gain.setValueAtTime(0, t0);
  amp.gain.linearRampToValueAtTime(1, t0 + a);
  amp.gain.setTargetAtTime(Math.max(0.0001, s), t0 + a, Math.max(0.002, d / 3));
  // 濾波器包絡
  const cut = clamp(P.filter.cutoff, 40, 16000);
  const peakCut = clamp(cut * Math.pow(2, P.filter.envAmount), 40, 18000);
  const susCut = clamp(cut * Math.pow(2, P.filter.envAmount * P.filter.sustain), 40, 18000);
  filter.frequency.setValueAtTime(peakCut, t0);
  filter.frequency.setTargetAtTime(susCut, t0 + Math.max(0.001, P.filter.attack), Math.max(0.005, P.filter.decay / 3));

  const stopNodes = [];
  const oscs = [];
  const makeOsc = (def) => {
    const osc = ctx.createOscillator();
    if (def.wave === 'custom') osc.setPeriodicWave(makePeriodicWave(ctx, P.wavetable));
    else osc.type = def.wave;
    osc.frequency.value = baseHz * Math.pow(2, def.octave || 0);
    osc.detune.value = def.detune || 0;
    const g = ctx.createGain();
    g.gain.value = def.level;
    osc.connect(g).connect(mix);
    osc.start(t0);
    stopNodes.push(osc);
    oscs.push(osc);
    return { osc, gain: g };
  };
  const o1 = makeOsc(P.osc1);
  const o2 = makeOsc(P.osc2);
  const detuneTargets = [o1.osc.detune, o2.osc.detune];

  const totalDur = opts.duration != null ? Math.max(0.05, opts.duration) : Math.max(0.25, Math.min(4, 0.7 + r));
  const grainNodes = spawnGrains(ctx, mix, P, midi, vel, t0, totalDur, buffers);

  // ---- 模組化調變矩陣 ----
  let rngSeed = (Math.round(midi * 131) + Math.round(vel * 17)) >>> 0;
  const rnd = () => { rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0; return rngSeed / 4294967296; };
  const envMods = [];
  const destTargets = (dest) => {
    if (dest === 'pitch' || dest === 'detune') {
      const scale = MOD_DEST_SCALE[dest];
      return [{ params: detuneTargets, scale }];
    }
    if (dest === 'cutoff') return [{ params: [filter.frequency], scale: MOD_DEST_SCALE.cutoff }];
    if (dest === 'resonance') return [{ params: [filter.Q], scale: MOD_DEST_SCALE.resonance }];
    if (dest === 'level') return [{ params: [levelMod.gain], scale: MOD_DEST_SCALE.level }];
    if (dest === 'pan' && panner) return [{ params: [panner.pan], scale: MOD_DEST_SCALE.pan }];
    return [];
  };
  const modulationEnd = () => {
    if (opts.duration != null) return t0 + Math.max(0.05, opts.duration) + r * 1.5 + 0.2;
    return null;
  };
  for (const row of P.matrix) {
    if (row.src === 'none' || !row.amount) continue;
    const amt = row.amount / 100;
    if (row.src === 'lfo1' || row.src === 'lfo2') {
      const cfg = P[row.src];
      const lfo = ctx.createOscillator();
      lfo.type = cfg.wave;
      lfo.frequency.value = clamp(cfg.rate, 0.02, 40);
      const lfoGain = ctx.createGain();
      const targets = destTargets(row.dest);
      let connected = false;
      if (targets.length) {
        lfoGain.gain.value = amt * targets[0].scale;
        for (const { params } of targets) for (const p of params) { lfoGain.connect(p); connected = true; }
        if (connected) lfo.connect(lfoGain);
      }
      if (connected) {
        lfo.start(t0);
        const endAt = modulationEnd();
        if (endAt != null) { try { lfo.stop(endAt); } catch (_) { /* noop */ } }
        stopNodes.push(lfo);
      }
      continue;
    }
    if (row.src === 'ampEnv' || row.src === 'filterEnv') {
      const envCfg = row.src === 'ampEnv' ? { a, d, s, r } : { a: P.filter.attack, d: P.filter.decay, s: P.filter.sustain, r: P.filter.release };
      const cs = ctx.createConstantSource();
      cs.offset.setValueAtTime(0, t0);
      cs.offset.linearRampToValueAtTime(1, t0 + Math.max(0.001, envCfg.a));
      cs.offset.setTargetAtTime(envCfg.s, t0 + Math.max(0.001, envCfg.a), Math.max(0.003, envCfg.d / 3));
      const mg = ctx.createGain();
      const targets = destTargets(row.dest);
      let connected = false;
      if (targets.length) {
        mg.gain.value = amt * targets[0].scale;
        for (const { params } of targets) for (const p of params) { mg.connect(p); connected = true; }
        if (connected) cs.connect(mg);
      }
      if (connected) {
        cs.start(t0);
        const endAt = modulationEnd();
        if (endAt != null) { try { cs.stop(endAt); } catch (_) { /* noop */ } }
        stopNodes.push(cs);
        envMods.push({ cs, cfg: envCfg });
      }
      continue;
    }
    // velocity / keytrack / random：常數調變
    const val = staticModValue(row.src, midi, vel, rnd);
    if (!val) continue;
    const cs = ctx.createConstantSource();
    cs.offset.value = val * amt;
    const targets = destTargets(row.dest);
    let connected = false;
    if (targets.length) {
      const mg = ctx.createGain();
      mg.gain.value = targets[0].scale;
      for (const { params } of targets) for (const p of params) { mg.connect(p); connected = true; }
      if (connected) cs.connect(mg);
    }
    if (connected) {
      cs.start(t0);
      const endAt = modulationEnd();
      if (endAt != null) { try { cs.stop(endAt); } catch (_) { /* noop */ } }
      stopNodes.push(cs);
    }
  }

  let stopped = false;
  const stopAll = (at) => {
    if (stopped) return;
    stopped = true;
    for (const n of stopNodes) { try { n.stop(at); } catch (_) { /* noop */ } }
    for (const n of grainNodes) { try { n.stop(at); } catch (_) { /* noop */ } }
  };
  const voice = {
    end: Infinity,
    nodes: [amp, filter, levelMod, master, ...stopNodes, ...grainNodes],
    release(t) {
      const tt = Math.max(t, t0);
      try { amp.gain.cancelScheduledValues(tt); } catch (_) { /* noop */ }
      try { amp.gain.setTargetAtTime(0, tt, Math.max(0.005, r / 4)); } catch (_) { /* noop */ }
      for (const em of envMods) {
        try { em.cs.offset.cancelScheduledValues(tt); em.cs.offset.setTargetAtTime(0, tt, Math.max(0.005, em.cfg.r / 4)); } catch (_) { /* noop */ }
      }
      stopAll(tt + r + 0.08);
    },
    kill(t) {
      const tt = Math.max(t, t0);
      try { master.gain.cancelScheduledValues(tt); master.gain.setTargetAtTime(0, tt, 0.01); } catch (_) { /* noop */ }
      stopAll(tt + 0.06);
    },
  };
  return voice;
}

export function scheduleAdvNote(ctx, dest, rawParams, midi, vel, when, dur, buffers = null) {
  const v = startAdvVoice(ctx, dest, rawParams, midi, vel, when, buffers, { duration: dur });
  const releaseAt = when + Math.max(0.01, dur);
  v.release(releaseAt);
  const P = normalizeAdvSynth(rawParams);
  v.end = releaseAt + P.amp.release + 0.12;
  return v;
}
