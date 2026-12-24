// 取樣器（Sampler）：多 zone 音域對應、根音、微調、循環、內建世界樂器取樣庫。
// 內建取樣庫是程式即時算出的單發（one-shot）樣本，不連網、不佔 repo 空間；
// 使用者也可以把 WAV／MP3 等音檔載入成自訂 zone，存在專案 buffers 裡一起打包。

export const WORLD_PRESETS = [
  { id: 'kalimba', name: '卡林巴 Kalimba', nameEn: 'Kalimba', dur: 1.8, root: 60, desc: '拇指琴金屬簧片的明亮撥音' },
  { id: 'bansuri', name: '班蘇里笛 Bansuri', nameEn: 'Bansuri', dur: 2.2, root: 60, desc: '竹笛气息與柔和泛音' },
  { id: 'bowl', name: '頌缽 Singing Bowl', nameEn: 'Singing Bowl', dur: 3.8, root: 60, desc: '不諧和金屬泛音與長尾共鳴' },
  { id: 'handdrum', name: '手鼓 Hand Drum', nameEn: 'Hand Drum', dur: 1.2, root: 60, desc: '鼓皮下滑音與擊點噪音' },
  { id: 'didge', name: '迪吉里杜管 Didgeridoo', nameEn: 'Didgeridoo', dur: 2.6, root: 60, desc: '低頻持續音與口腔共振' },
  { id: 'gong', name: '鑼 Gong', nameEn: 'Gong', dur: 3.2, root: 60, desc: '金屬泛音緩慢展開、拍頻起伏' },
  { id: 'pluck', name: '世界撥弦 World Pluck', nameEn: 'World Pluck', dur: 1.8, root: 60, desc: '短促撥弦、適合烏德／曼陀林類音型' },
  { id: 'shaker', name: '沙鈴 Shaker', nameEn: 'Shaker', dur: 0.45, root: 60, desc: '顆粒噪音與篩網質感' },
  { id: 'guzheng', name: '古箏 Guzheng', nameEn: 'Guzheng', dur: 2.4, root: 60, desc: '鋼弦撥奏、清脆泛音與按音下滑' },
  { id: 'erhu', name: '二胡 Erhu', nameEn: 'Erhu', dur: 2.6, root: 60, desc: '絲弦拉奏、滑音與細膩顫音' },
  { id: 'sitar', name: '西塔琴 Sitar', nameEn: 'Sitar', dur: 2.6, root: 60, desc: '共鳴弦嗡嗡聲與明亮撥弦' },
  { id: 'marimba', name: '馬林巴 Marimba', nameEn: 'Marimba', dur: 1.6, root: 60, desc: '木條敲擊、圓潤的四度泛音' },
  { id: 'gamelan', name: '甘美朗 Gamelan', nameEn: 'Gamelan', dur: 2.6, root: 60, desc: '青銅鍵琴成對微失諧的拍頻' },
  { id: 'gayageum', name: '伽倻琴 Gayageum', nameEn: 'Gayageum', dur: 2.2, root: 60, desc: '韓國十二弦箏、指尖推音與共鳴' },
  { id: 'duduk', name: '杜讀克 Duduk', nameEn: 'Duduk', dur: 2.8, root: 60, desc: '亞美尼亞蘆笛、厚實鼻音與氣息' },
  { id: 'taiko', name: '太鼓 Taiko', nameEn: 'Taiko', dur: 1.2, root: 60, desc: '大型鼓皮的低頻衝擊與鼓腔餘韻' },
];

export const DEFAULT_SAMPLER = () => ({
  preset: 'kalimba',
  zones: [{ id: 'zone_default', preset: 'kalimba', root: 60, low: 0, high: 127, gainDb: 0, pan: 0, tuneCents: 0, loop: false, name: '卡林巴 Kalimba' }],
  attack: 0.003,
  release: 0.08,
});

export function normalizeSampler(t) {
  if (t.instrument !== 'sampler') return null;
  if (!t.sampler || !Array.isArray(t.sampler.zones) || !t.sampler.zones.length) t.sampler = DEFAULT_SAMPLER();
  if (!Array.isArray(t.sampler.zones) || !t.sampler.zones.length) t.sampler = DEFAULT_SAMPLER();
  return t.sampler;
}

export function applySamplerPreset(t, presetId) {
  const P = WORLD_PRESETS.find(p => p.id === presetId) || WORLD_PRESETS[0];
  t.sampler = { ...DEFAULT_SAMPLER(), preset: P.id, zones: [{ id: 'zone_' + P.id, preset: P.id, root: P.root, low: 0, high: 127, gainDb: 0, pan: 0, tuneCents: 0, loop: false, name: P.name }] };
  t.instrument = 'sampler';
  return t.sampler;
}

export function presetInfo(id) {
  return WORLD_PRESETS.find(p => p.id === id) || null;
}

const cache = new WeakMap();   // ctx -> Map(id -> AudioBuffer)
const bufCache = new WeakMap(); // AudioBuffer -> Map(id -> AudioBuffer)

function cacheFor(ctx) {
  let m = cache.get(ctx);
  if (!m) { m = new Map(); cache.set(ctx, m); }
  return m;
}

let seed = 0x23456789;
function rnd() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 2147483648) - 1; }

function twoPi() { return Math.PI * 2; }

// 依內建 id 產生單聲道樣本（44.1k/48k 皆可，長度固定秒數）
function synthWorldSample(ctx, id, P) {
  const sr = ctx.sampleRate;
  const len = Math.max(64, Math.round(sr * P.dur));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const f0 = 261.625565;   // 根音 C4 的頻率（播放時依根音換算 playbackRate）
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let v = 0;
    if (id === 'kalimba') {
      v = Math.sin(twoPi() * f0 * t) * Math.exp(-t * 5.2)
        + 0.42 * Math.sin(twoPi() * f0 * 2.756 * t) * Math.exp(-t * 9)
        + 0.2 * Math.sin(twoPi() * f0 * 5.404 * t) * Math.exp(-t * 16)
        + 0.08 * Math.sin(twoPi() * f0 * 8.9 * t) * Math.exp(-t * 28);
      if (t < 0.012) v += rnd() * 0.25 * (1 - t / 0.012);
    } else if (id === 'bansuri') {
      const vib = 1 + 0.004 * Math.sin(twoPi() * 5.1 * t) * Math.min(1, t * 2);
      const attack = Math.min(1, t / 0.12), release = Math.min(1, (P.dur - t) / 0.25);
      const env = Math.sin(Math.PI / 2 * attack) * Math.max(0, release);
      const breath = rnd() * 0.12 * env;
      v = (Math.sin(twoPi() * f0 * vib * t) * 0.8
        + Math.sin(twoPi() * f0 * 2 * vib * t) * 0.18
        + Math.sin(twoPi() * f0 * 3 * vib * t) * 0.06) * env + breath;
      lp = lp * 0.82 + v * 0.18;
      v = lp * 1.15;
    } else if (id === 'bowl') {
      const partials = [[1, 0.7, 1.2], [2.71, 0.34, 1.6], [5.15, 0.22, 2.4], [8.2, 0.12, 3.4], [1.005, 0.22, 1.1]];
      for (const [r, a, dec] of partials) v += a * Math.sin(twoPi() * f0 * r * t) * Math.exp(-t * dec);
      if (t < 0.004) v += rnd() * 0.15;
      v *= 0.82;
    } else if (id === 'handdrum') {
      const f = f0 * 0.72 * (1 + 0.9 * Math.exp(-t * 28));
      v = Math.sin(twoPi() * f * t) * Math.exp(-t * 8.5)
        + Math.sin(twoPi() * f * 1.58 * t) * 0.25 * Math.exp(-t * 12)
        + rnd() * 0.32 * Math.exp(-t * 55);
    } else if (id === 'didge') {
      const f = f0 * 0.3 * (1 + 0.01 * Math.sin(twoPi() * 0.9 * t));
      let s = 0;
      for (let k = 1; k <= 10; k++) s += Math.sin(twoPi() * f * k * t) / k * (k % 2 ? 1 : 0.55);
      const mouth = 0.65 + 0.35 * Math.sin(twoPi() * 2.3 * t) * Math.exp(-((t % 0.8) - 0.15) * 2);
      const env = Math.min(1, t / 0.18) * Math.min(1, (P.dur - t) / 0.3);
      v = (s * 0.34 + rnd() * 0.08) * mouth * env;
    } else if (id === 'gong') {
      const partials = [[1, 0.55, 0.55], [1.51, 0.3, 0.7], [2.37, 0.24, 0.9], [3.42, 0.18, 1.2], [4.74, 0.14, 1.5], [6.23, 0.09, 2.1]];
      const bloom = 1 - Math.exp(-t * 8);
      for (const [r, a, dec] of partials) v += a * bloom * Math.sin(twoPi() * f0 * 0.5 * r * t + rnd() * 0.002) * Math.exp(-t * dec);
      if (t < 0.006) v += rnd() * 0.2;
      v *= 0.65;
    } else if (id === 'pluck') {
      // 短撥弦：衰減正弦泛音與一點撥片噪音
      for (let k = 1; k <= 8; k++) v += Math.sin(twoPi() * f0 * k * t) * Math.exp(-t * (5 + k * 2.4)) / k;
      if (t < 0.015) v += rnd() * 0.2 * (1 - t / 0.015);
      v *= 0.7;
    } else if (id === 'shaker') {
      const env = Math.exp(-t * 22) * Math.min(1, t / 0.008) * Math.min(1, (P.dur - t) / 0.05);
      v = rnd() * env * 0.55;
    } else if (id === 'guzheng') {
      const bend = 1 + 0.006 * Math.exp(-t * 4) + 0.004 * Math.sin(twoPi() * 1.8 * t) * Math.min(1, t * 3);
      for (let k = 1; k <= 9; k++) v += Math.sin(twoPi() * f0 * bend * k * t) * Math.exp(-t * (3.2 + k * 1.9)) / k;
      if (t < 0.012) v += rnd() * 0.22 * (1 - t / 0.012);
      v *= 0.62;
    } else if (id === 'erhu') {
      const vib = 1 + 0.009 * Math.sin(twoPi() * 5.6 * t) * Math.min(1, Math.max(0, t - 0.12) * 2.5);
      const glide = 1 + 0.03 * Math.exp(-t * 16);
      const env = Math.min(1, t / 0.09) * Math.min(1, Math.max(0, (P.dur - t) / 0.28));
      let s = 0;
      for (let k = 1; k <= 8; k++) s += Math.sin(twoPi() * f0 * glide * vib * k * t) / Math.pow(k, 1.25) * (k % 2 ? 1 : 0.52);
      v = (s * 0.34 + rnd() * 0.045) * env;
      lp = lp * 0.72 + v * 0.28; v = lp * 1.12;
    } else if (id === 'sitar') {
      const buzz = 1 + 0.035 * Math.sin(twoPi() * f0 * 6 * t) * Math.exp(-t * 2.5);
      for (let k = 1; k <= 10; k++) v += Math.sin(twoPi() * f0 * buzz * k * t) * Math.exp(-t * (3.4 + k * 1.3)) / Math.pow(k, 0.85) * (k % 2 ? 1 : 0.6);
      v += Math.sin(twoPi() * f0 * 0.5 * t) * 0.08 * Math.exp(-t * 1.4);
      if (t < 0.016) v += rnd() * 0.25 * (1 - t / 0.016);
      v *= 0.5;
    } else if (id === 'marimba') {
      v = Math.sin(twoPi() * f0 * t) * Math.exp(-t * 6.5)
        + 0.28 * Math.sin(twoPi() * f0 * 4 * t) * Math.exp(-t * 18)
        + 0.08 * Math.sin(twoPi() * f0 * 9.2 * t) * Math.exp(-t * 34);
      if (t < 0.008) v += rnd() * 0.18 * (1 - t / 0.008);
      v *= 0.8;
    } else if (id === 'gamelan') {
      const pair = (r, det, a, dec) => a * Math.sin(twoPi() * f0 * r * t) * Math.exp(-t * dec)
        + a * 0.7 * Math.sin(twoPi() * f0 * r * det * t + 0.7) * Math.exp(-t * dec * 1.15);
      v = pair(1, 1.006, 0.55, 2.4) + pair(2.76, 1.004, 0.24, 3.8) + pair(5.4, 1.003, 0.12, 6.2)
        + pair(0.5, 1.002, 0.18, 1.8);
      if (t < 0.006) v += rnd() * 0.16;
      v *= 0.62;
    } else if (id === 'gayageum') {
      const bend = 1 + 0.018 * Math.sin(Math.PI * Math.min(1, t / 0.45)) * Math.exp(-t * 2);
      for (let k = 1; k <= 8; k++) v += Math.sin(twoPi() * f0 * bend * k * t) * Math.exp(-t * (3.8 + k * 2.2)) / k;
      v += 0.12 * Math.sin(twoPi() * f0 * 2.02 * t) * Math.exp(-t * 2.2);
      if (t < 0.02) v += rnd() * 0.18 * (1 - t / 0.02);
      v *= 0.58;
    } else if (id === 'duduk') {
      const vib = 1 + 0.0045 * Math.sin(twoPi() * 4.7 * t) * Math.min(1, t * 2);
      const env = Math.min(1, t / 0.16) * Math.min(1, Math.max(0, (P.dur - t) / 0.35));
      let s = Math.sin(twoPi() * f0 * vib * t) * 0.7 + Math.sin(twoPi() * f0 * 2 * vib * t) * 0.22
        + Math.sin(twoPi() * f0 * 3 * vib * t) * 0.1 + Math.sin(twoPi() * f0 * 4 * vib * t) * 0.04;
      v = (s * 0.3 + rnd() * 0.08) * env;
      lp = lp * 0.86 + v * 0.14; v = lp * 1.25;
    } else if (id === 'taiko') {
      const f = f0 * 0.42 * (1 + 1.4 * Math.exp(-t * 22));
      v = Math.sin(twoPi() * f * t) * Math.exp(-t * 7.5) * 0.95
        + Math.sin(twoPi() * f * 1.52 * t) * 0.28 * Math.exp(-t * 11)
        + Math.sin(twoPi() * f * 2.7 * t) * 0.12 * Math.exp(-t * 17)
        + rnd() * 0.38 * Math.exp(-t * 52);
      v *= 0.85;
    }
    // 頭尾淡入淡出，避免接縫爆音
    if (i < 32) v *= i / 32;
    if (i > len - 64) v *= (len - i) / 64;
    d[i] = Math.max(-1, Math.min(1, v));
  }
  return buf;
}

export function builtinBuffer(ctx, presetId) {
  const P = presetInfo(presetId) || WORLD_PRESETS[0];
  const m = cacheFor(ctx);
  if (!m.has(P.id)) m.set(P.id, synthWorldSample(ctx, P.id, P));
  return m.get(P.id);
}

export function bufferForZone(ctx, zone, buffers) {
  if (!zone) return null;
  if (zone.preset) return builtinBuffer(ctx, zone.preset);
  if (zone.bufferId && buffers) return buffers.get(zone.bufferId) || null;
  return null;
}

// 依 zone 的切片範圍與反向設定，回傳實際播放的 buffer（有快取）
const sliceCache = new WeakMap();
function zonePlaybackBuffer(ctx, zone, buffers) {
  const raw = bufferForZone(ctx, zone, buffers);
  if (!raw) return null;
  const start = Math.max(0, zone.start || 0);
  const dur = zone.duration != null ? Math.max(0.01, Math.min(zone.duration, raw.duration - start)) : raw.duration - start;
  const rev = !!zone.reverse;
  if (start === 0 && !zone.duration && !rev) return raw;
  let m = sliceCache.get(raw);
  if (!m) { m = new Map(); sliceCache.set(raw, m); }
  const key = `${start.toFixed(3)}|${dur.toFixed(3)}|${rev ? 'r' : 'n'}`;
  if (m.has(key)) return m.get(key);
  const sr = raw.sampleRate;
  const s0 = Math.round(start * sr), n = Math.max(1, Math.min(raw.length - s0, Math.round(dur * sr)));
  const out = ctx.createBuffer(raw.numberOfChannels, n, sr);
  for (let c = 0; c < raw.numberOfChannels; c++) {
    const src = raw.getChannelData(c), dst = out.getChannelData(c);
    for (let i = 0; i < n; i++) dst[i] = src[s0 + (rev ? n - 1 - i : i)];
  }
  m.set(key, out);
  return out;
}

const rrCounters = new Map();
export function zoneForMidi(sampler, midi, vel = 100) {
  const zones = sampler?.zones || [];
  const inKey = z => midi >= (z.low ?? 0) && midi <= (z.high ?? 127);
  const inVel = z => vel >= (z.velLow ?? 0) && vel <= (z.velHigh ?? 127);
  const cands = zones.filter(z => inKey(z) && inVel(z));
  if (cands.length === 1) return cands[0];
  if (cands.length > 1) {
    // 有指定 roundRobinGroup 時，同群組輪流播放（Round Robin）
    const groups = new Map();
    for (const z of cands) {
      if (!z.roundRobinGroup) continue;
      if (!groups.has(z.roundRobinGroup)) groups.set(z.roundRobinGroup, []);
      groups.get(z.roundRobinGroup).push(z);
    }
    for (const [g, list] of groups) {
      if (list.length > 1) {
        const key = `${g}:${list[0].low ?? 0}:${list[0].high ?? 127}`;
        const n = rrCounters.get(key) || 0;
        rrCounters.set(key, (n + 1) % list.length);
        return list[n % list.length];
      }
    }
    // 優先挑音域與力度範圍最窄的（最專屬的 zone）
    cands.sort((a, b) => ((a.high - a.low) + (a.velHigh - a.velLow)) - ((b.high - b.low) + (b.velHigh - b.velLow)));
    return cands[0];
  }
  const keyOnly = zones.filter(inKey);
  if (keyOnly.length) return keyOnly[0];
  // 沒有落在任何 zone：挑根音最接近的 zone，才不會突然無聲
  let best = zones[0] || null, bd = Infinity;
  for (const z of zones) {
    const d = Math.abs((z.root ?? 60) - midi);
    if (d < bd) { bd = d; best = z; }
  }
  return best;
}

export function samplerVoice(ctx, dest, sampler, midi, vel, when, buffers = null) {
  const zone = zoneForMidi(sampler, midi, vel);
  const buf = zonePlaybackBuffer(ctx, zone, buffers);
  if (!buf) {
    // 沒有可用樣本：產生一個短靜音，讓排程與 voice 介面保持一致
    const g = ctx.createGain(); g.gain.value = 0; g.connect(dest);
    return { end: when + 0.1, release() {}, kill(t) { try { g.disconnect(); } catch (_) {} }, buffer: null };
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const rate = Math.pow(2, ((midi - (zone.root ?? 60)) + (zone.tuneCents || 0) / 100) / 12);
  src.playbackRate.setValueAtTime(rate, when);
  if (zone.loop) {
    src.loop = true;
    const ls = Math.max(0, zone.loopStart ?? 0);
    const le = Math.min(buf.duration, zone.loopEnd ?? buf.duration);
    src.loopStart = Math.min(ls, Math.max(0, buf.duration - 0.01));
    src.loopEnd = Math.max(src.loopStart + 0.02, Math.min(buf.duration, le || buf.duration));
  }
  const gainDb = zone.gainDb || 0;
  const g = ctx.createGain();
  const peak = Math.pow(10, gainDb / 20) * Math.pow(vel / 127, 1.25);
  const atk = Math.max(0.001, sampler.attack ?? 0.003);
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(peak, when + atk);
  let out = g;
  if ((zone.pan || 0) !== 0 && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner(); p.pan.value = zone.pan || 0;
    g.connect(p); out = p;
  }
  src.connect(g);
  out.connect(dest);
  const stopAt = zone.loop ? Infinity : when + buf.duration / Math.max(0.01, rate);
  try { src.start(when, 0); } catch (_) { /* 已經開始 */ }
  if (!zone.loop) {
    try { src.stop(stopAt + 0.04); } catch (_) { /* noop */ }
  }
  const voice = {
    end: zone.loop ? Infinity : stopAt,
    src, gain: g, buffer: buf,
    release(t) {
      const rel = Math.max(0.01, sampler.release ?? 0.08);
      try { g.gain.cancelScheduledValues(t); } catch (_) {}
      g.gain.setTargetAtTime(0, t, rel / 4);
      try { src.stop(t + rel + 0.03); } catch (_) {}
    },
    kill(t) {
      try { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, 0.005); src.stop(t + 0.02); } catch (_) {}
    },
  };
  return voice;
}

// 偵測切片點：以能量包絡上升峰為主，太少時退回等分
export function detectSlices(buffer, opts = {}) {
  const sr = buffer.sampleRate, dur = buffer.duration;
  const d = buffer.getChannelData(0);
  const hop = Math.max(1, Math.round(sr * 0.01));
  const env = [];
  for (let i = 0; i < d.length; i += hop) {
    let e = 0; const end = Math.min(d.length, i + hop);
    for (let k = i; k < end; k++) e += d[k] * d[k];
    env.push(Math.sqrt(e / Math.max(1, end - i)));
  }
  const peaks = [];
  for (let i = 2; i < env.length - 1; i++) {
    if (env[i] > env[i - 1] * 1.8 && env[i] > 0.02 && env[i] >= env[i + 1]) {
      const t = i * hop / sr;
      if (!peaks.length || t - peaks[peaks.length - 1] > 0.04) peaks.push(t);
    }
  }
  let cuts = [0, ...peaks.filter(t => t > 0.03 && t < dur - 0.02), dur];
  cuts = [...new Set(cuts.map(x => Math.round(x * 1000) / 1000))].sort((a, b) => a - b);
  const maxSlices = opts.maxSlices || 24;
  if (cuts.length - 1 < 2 && opts.count) {
    const n = Math.max(2, Math.min(64, Math.round(opts.count)));
    cuts = Array.from({ length: n + 1 }, (_, i) => dur * i / n);
  }
  if (cuts.length - 1 > maxSlices) {
    const n = maxSlices;
    cuts = Array.from({ length: n + 1 }, (_, i) => dur * i / n);
  }
  const out = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i], z = cuts[i + 1];
    if (z - a > 0.015) out.push({ start: a, duration: z - a });
  }
  return out;
}

export function scheduleSamplerNote(ctx, dest, sampler, midi, vel, when, dur, buffers = null) {
  const v = samplerVoice(ctx, dest, sampler, midi, vel, when, buffers);
  v.release(when + Math.max(0.01, dur));
  return v;
}

export function samplerTail(sampler) {
  let d = 0.5;
  for (const z of (sampler?.zones || [])) {
    if (z.preset) d = Math.max(d, presetInfo(z.preset)?.dur || 1.5);
  }
  return Math.min(6, d);
}
