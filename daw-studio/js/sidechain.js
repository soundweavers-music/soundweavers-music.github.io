// Sidechain Ducking：分析觸發軌的音量包絡，寫成目標軌的音量自動化點。
// 這樣播放與離線輸出都沿用既有自動化系統，不需要額外的即時側鏈路由。
import { lane } from './automation.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * 從觸發軌的 AudioBuffer 算出 ducking 的自動化點。
 * 回傳 [{ t: 拍, v: 目標軌音量 dB }]；沒有偵測到聲音時只會有一條回到基準值的線。
 */
export function buildDuckingPoints(buffer, opts = {}) {
  if (!buffer || !buffer.length || !buffer.numberOfChannels) return [];
  const sr = buffer.sampleRate || 48000;
  const n = buffer.length;
  const depth = clamp(Number(opts.depthDb ?? 6), 0, 24);
  const threshold = Number(opts.thresholdDb ?? -35);
  const baseline = Number(opts.baselineDb ?? 0);
  const windowSec = clamp(Number(opts.windowSec ?? 0.05), 0.01, 0.5);
  const attack = Math.max(0.001, Number(opts.attackMs ?? 5) / 1000);
  const release = Math.max(0.005, Number(opts.releaseMs ?? 150) / 1000);
  const bpm = Number(opts.bpm || 120) || 120;
  const spb = 60 / bpm;
  const step = Math.max(1, Math.round(windowSec * sr));
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));

  const points = [];
  const pushPoint = (sec, v) => {
    const beat = Math.max(0, sec / spb);
    const val = Math.round(v * 100) / 100;
    const last = points[points.length - 1];
    if (last && Math.abs(last.t - beat) < 1e-7) { last.v = val; return; }
    points.push({ t: beat, v: val });
  };
  pushPoint(0, baseline);
  let reduction = 0, lastOut = 0;
  const rangeDb = Math.max(1, Number(opts.rangeDb ?? 12));
  for (let start = 0; start < n; start += step) {
    const end = Math.min(n, start + step);
    let sum = 0, count = 0;
    for (const d of chans) {
      const hi = Math.min(end, d.length);
      for (let i = start; i < hi; i++) { const x = d[i]; sum += x * x; count++; }
    }
    const rms = Math.sqrt(sum / Math.max(1, count));
    const db = 20 * Math.log10(Math.max(rms, 1e-9));
    const target = db > threshold ? depth * Math.min(1, (db - threshold) / rangeDb) : 0;
    const dt = (end - start) / sr;
    const tau = target > reduction ? attack : release;
    const k = 1 - Math.exp(-dt / tau);
    reduction += (target - reduction) * k;
    if (Math.abs(reduction - lastOut) > 0.12 || (reduction === 0 && lastOut !== 0)) {
      pushPoint(end / sr, baseline - reduction);
      lastOut = reduction;
    }
  }
  const last = points[points.length - 1];
  if (last && Math.abs(last.v - baseline) > 0.005) pushPoint(n / sr, baseline);
  return points;
}

/** 把 ducking 曲線套到目標軌（會覆蓋該軌現有的音量自動化）。 */
export function applyDuckingToTrack(project, target, sourceBuffer, opts = {}) {
  if (!target) return { ok: false, points: 0, reason: 'missing-target' };
  const baseline = Number.isFinite(opts.baselineDb) ? opts.baselineDb : (Number.isFinite(target.volumeDb) ? target.volumeDb : 0);
  const points = buildDuckingPoints(sourceBuffer, { ...opts, baselineDb: baseline, bpm: opts.bpm || project?.bpm || 120 });
  if (!points.length) return { ok: false, points: 0, reason: 'no-buffer' };
  const L = lane(target, 'volume');
  L.on = true;
  L.points = points;
  target.autoParam = 'volume';
  let maxDuck = 0;
  for (const p of points) maxDuck = Math.max(maxDuck, baseline - p.v);
  return { ok: true, points: points.length, maxDuckDb: Math.round(maxDuck * 10) / 10 };
}
