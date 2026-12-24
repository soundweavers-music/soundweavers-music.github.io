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

export function zoneForMidi(sampler, midi) {
  const zones = sampler?.zones || [];
  const hit = zones.find(z => midi >= (z.low ?? 0) && midi <= (z.high ?? 127));
  if (hit) return hit;
  // 沒有落在任何 zone：挑根音最接近的 zone，才不會突然無聲
  let best = zones[0] || null, bd = Infinity;
  for (const z of zones) {
    const d = Math.abs((z.root ?? 60) - midi);
    if (d < bd) { bd = d; best = z; }
  }
  return best;
}

export function samplerVoice(ctx, dest, sampler, midi, vel, when, buffers = null) {
  const zone = zoneForMidi(sampler, midi);
  const buf = bufferForZone(ctx, zone, buffers);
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
    src.loopStart = Math.min(ls, buf.duration - 0.01);
    src.loopEnd = Math.max(ls + 0.02, le || buf.duration);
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
  const stopAt = zone.loop ? Infinity : when + (buf.duration - (zone.start || 0)) / Math.max(0.01, rate);
  try { src.start(when, Math.max(0, zone.start || 0)); } catch (_) { /* 已經開始 */ }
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
