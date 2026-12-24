// AI 混音健檢：分析混音的峰值、削波、響度、相位相關、單聲道相容、DC、左右平衡與軌道間頻譜遮蔽，給出建議。
import { store } from './state.js';
import { engine } from './engine.js';
import { analyze } from './loudness.js';
import { toast } from './util.js';

function fftMag(re, im) {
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

export function bandEnergies(buffer) {
  const sr = buffer.sampleRate, N = 4096, hop = 2048;
  const ch0 = buffer.getChannelData(0), ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const low = { v: 0 }, mid = { v: 0 }, high = { v: 0 };
  if (buffer.length < N) {
    // 太短就直接以整段能量估
    let e = 0; for (let i = 0; i < ch0.length; i++) e += ch0[i] * ch0[i];
    const db = 10 * Math.log10(e / Math.max(1, ch0.length) + 1e-12);
    return { low: db, mid: db, high: db };
  }
  const re = new Float32Array(N), im = new Float32Array(N);
  let frames = 0;
  for (let p = 0; p + N <= buffer.length; p += hop) {
    for (let i = 0; i < N; i++) { re[i] = (ch0[p + i] + ch1[p + i]) * 0.5 * win[i]; im[i] = 0; }
    fftMag(re, im);
    for (let k = 1; k < N / 2; k++) {
      const f = k * sr / N, m2 = re[k] * re[k] + im[k] * im[k];
      if (f < 200) low.v += m2;
      else if (f < 2500) mid.v += m2;
      else high.v += m2;
    }
    frames++;
  }
  const norm = Math.max(1, frames * N);
  const db = o => 10 * Math.log10(o.v / norm + 1e-12);
  return { low: db(low), mid: db(mid), high: db(high) };
}

function channelStats(buffer) {
  const ch0 = buffer.getChannelData(0), ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  let peak = 0, clip = 0, sumL = 0, sumR = 0, sumLR = 0, dc = 0, monoSum = 0;
  const n = buffer.length;
  for (let i = 0; i < n; i++) {
    const l = ch0[i], r = ch1[i];
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    if (Math.abs(l) >= 0.999) clip++;
    if (Math.abs(r) >= 0.999) clip++;
    sumL += l * l; sumR += r * r; sumLR += l * r;
    dc += (l + r) * 0.5;
    const m = (l + r) * 0.5;
    monoSum += m * m;
  }
  const rmsL = Math.sqrt(sumL / n), rmsR = Math.sqrt(sumR / n);
  const corr = sumL > 1e-12 && sumR > 1e-12 ? sumLR / Math.sqrt(sumL * sumR) : 0;
  const stereoRms = Math.sqrt((sumL + sumR) / (2 * n));
  const monoRms = Math.sqrt(monoSum / n);
  const monoLossDb = stereoRms > 1e-9 && buffer.numberOfChannels > 1 ? 20 * Math.log10(Math.max(1e-9, monoRms / stereoRms)) : 0;
  const balanceDb = stereoRms > 1e-9 ? 20 * Math.log10(Math.max(1e-9, rmsL / Math.max(1e-9, rmsR))) : 0;
  return {
    peakDb: 20 * Math.log10(Math.max(peak, 1e-9)),
    rmsDb: 20 * Math.log10(Math.max(stereoRms, 1e-9)),
    crestDb: 20 * Math.log10(Math.max(peak, 1e-9) / Math.max(stereoRms, 1e-9)),
    clipSamples: clip, corr, monoLossDb, balanceDb, dc: dc / n,
  };
}

export function auditMix(mixBuffer, tracks = [], opts = {}) {
  const ms = channelStats(mixBuffer);
  let loud = null;
  try { loud = opts.loudness || analyze(mixBuffer); } catch (_) { loud = null; }
  const issues = [];
  const add = (level, code, message) => issues.push({ level, code, message });
  if (ms.clipSamples > 0 || ms.peakDb > -0.05) add('warn', 'clipping', `混音峰值 ${ms.peakDb.toFixed(1)} dBFS，有 ${ms.clipSamples} 個削波樣本；建議降低推桿或開啟 Limiter`);
  else if (ms.peakDb > -1) add('info', 'peak', `混音峰值 ${ms.peakDb.toFixed(1)} dBFS 接近 0 dB，建議串流平台留 −1 dBTP`);
  if (Math.abs(ms.dc) > 0.01) add('warn', 'dc', `DC 偏移 ${ms.dc.toFixed(3)}，建議加低切／高通濾波`);
  if (mixBuffer.numberOfChannels > 1) {
    if (ms.corr < -0.05) add('warn', 'phase', `左右相位相關 ${ms.corr.toFixed(2)}（負值），單聲道相加可能出現相位抵銷`);
    else if (ms.corr < 0.25) add('info', 'phase', `左右相位相關 ${ms.corr.toFixed(2)} 偏低，請確認單聲道相容性`);
    if (ms.monoLossDb < -3) add('warn', 'mono', `單聲道摺疊損失 ${(ms.monoLossDb).toFixed(1)} dB，可能在手機喇叭或單聲道音響變小`);
    if (Math.abs(ms.balanceDb) > 3) add('info', 'balance', `左右聲道相差 ${ms.balanceDb.toFixed(1)} dB（${ms.balanceDb > 0 ? '偏左' : '偏右'}）`);
  }
  if (ms.crestDb < 8) add('info', 'crest', `Crest factor 僅 ${ms.crestDb.toFixed(1)} dB，動態可能被壓扁`);
  if (loud && Number.isFinite(loud.integrated)) {
    const target = opts.targetLufs ?? -14;
    const d = loud.integrated - target;
    if (Math.abs(d) > 2.5) add('info', 'loudness', `整合響度 ${loud.integrated.toFixed(1)} LUFS（目標 ${target}，差 ${d > 0 ? '+' : ''}${d.toFixed(1)} LU）`);
    if (Number.isFinite(loud.truePeakDb) && loud.truePeakDb > -0.1) add('warn', 'truepeak', `True Peak ${loud.truePeakDb.toFixed(1)} dBTP，超過 −0.1 dBTP`);
  }
  const trackStats = [];
  for (const tr of tracks) {
    if (!tr.buffer) continue;
    const st = channelStats(tr.buffer);
    const bands = bandEnergies(tr.buffer);
    const entry = { name: tr.name || 'Track', ...st, bands };
    trackStats.push(entry);
    if (st.clipSamples > 0) add('warn', 'track-clip', `軌道「${entry.name}」有 ${st.clipSamples} 個削波樣本`);
    if (st.rmsDb < -45 && st.peakDb > -50) add('info', 'quiet', `軌道「${entry.name}」音量很低（RMS ${st.rmsDb.toFixed(1)} dB）`);
    if (entry.corr < -0.1 && tr.buffer.numberOfChannels > 1) add('info', 'track-phase', `軌道「${entry.name}」左右相位相關偏低（${entry.corr.toFixed(2)}）`);
  }
  // 軌道間遮蔽：中／高頻能量分布接近且兩軌都有一定音量
  for (let i = 0; i < trackStats.length; i++) for (let j = i + 1; j < trackStats.length; j++) {
    const A = trackStats[i], B = trackStats[j];
    if (A.rmsDb < -35 || B.rmsDb < -35) continue;
    const va = [A.bands.low, A.bands.mid, A.bands.high], vb = [B.bands.low, B.bands.mid, B.bands.high];
    const ml = Math.max(va[0], va[1], va[2]), mb = Math.max(vb[0], vb[1], vb[2]);
    const na = va.map(v => v - ml), nb = vb.map(v => v - mb);
    const dot = na.reduce((s, v, k) => s + v * nb[k], 0);
    const la = Math.hypot(...na), lb = Math.hypot(...nb);
    const sim = la > 1e-6 && lb > 1e-6 ? dot / (la * lb) : 1;
    if (sim > 0.985 && Math.abs(A.rmsDb - B.rmsDb) < 10) {
      const sameBand = Math.abs(va[1] - vb[1]) < 6 && Math.abs(va[2] - vb[2]) < 6;
      if (sameBand) add('info', 'masking', `「${A.name}」與「${B.name}」頻譜分布接近，可能有遮蔽；試試 EQ 分工、降低其中一軌或左右錯開`);
    }
  }
  let score = 100;
  for (const it of issues) score -= it.level === 'warn' ? 14 : 5;
  score = Math.max(0, Math.min(100, score));
  if (!issues.length) add('ok', 'clean', '沒有發現明顯的混音問題');
  return { score, issues, metrics: { ...ms, loudness: loud, tracks: trackStats } };
}

export async function auditProject(opts = {}) {
  await engine.ensure();
  const p = store.project;
  const fullEnd = store.projectEnd();
  if (!(fullEnd > 0)) throw new Error('專案裡沒有片段可以檢查');
  // 只分析前段（預設 15 秒）：完整算圖一首長曲再逐軌重算會很慢，取樣本段已足夠做峰值／相位／遮蔽／響度健檢
  const maxSec = Math.max(1, Number(opts.maxSeconds) || 15);
  const start = Math.max(0, Number(opts.start) || 0);
  const end = Math.min(fullEnd, start + maxSec);
  const clipped = fullEnd > end + 0.01;
  const sr = opts.sampleRate || 24000;
  store.emit('export-progress', { text: `混音健檢：混音算圖中${clipped ? `（前 ${Math.round(end - start)} 秒）` : ''}…`, frac: 0 });
  const mix = await engine.render({ start, end, sampleRate: sr, masterFx: false, tail: 0.2 });
  const tracks = [];
  const audioLike = p.tracks.filter(t => t.clips.length && t.kind !== 'folder' && t.kind !== 'text' && t.kind !== 'sub').slice(0, 16);
  for (let i = 0; i < audioLike.length; i++) {
    const t = audioLike[i];
    store.emit('export-progress', { text: `混音健檢：分析軌道 ${i + 1}/${audioLike.length}`, frac: (i + 1) / (audioLike.length + 2) });
    try {
      const buf = await engine.render({ start, end, trackIds: [t.id], dry: true, masterFx: false, tail: 0.2, sampleRate: sr });
      tracks.push({ name: t.name, buffer: buf });
    } catch (_) { /* skip */ }
  }
  store.emit('export-progress', { done: true });
  const res = auditMix(mix, tracks, opts);
  return { ...res, analyzedSeconds: end - start, clipped, fullLength: fullEnd };
}

let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openMixAuditPanel() {
  closePanel();
  panel = document.createElement('div');
  panel.className = 'ar-panel ma-panel';
  panel.style.width = '520px';
  panel.innerHTML = `<div class="ar-head"><b>AI 混音健檢</b><span>峰值／相位／遮蔽／響度</span><button class="tbtn ghost ma-x">✕</button></div>
    <div class="ar-body"><p class="note ma-status">正在分析目前混音…</p><div class="ma-result"></div>
    <div class="ar-actions"><button class="tbtn ghost ma-close">關閉</button></div></div>`;
  document.body.appendChild(panel);
  panel.querySelector('.ma-x').onclick = closePanel;
  panel.querySelector('.ma-close').onclick = closePanel;
  (async () => {
    try {
      const res = await auditProject();
      const st = panel.querySelector('.ma-status');
      if (!st) return;
      st.textContent = `健檢分數 ${res.score}／100${res.clipped ? `（分析前 ${res.analyzedSeconds.toFixed(0)} 秒）` : ''}`;
      const m = res.metrics;
      const rows = [
        ['峰值', `${m.peakDb.toFixed(1)} dBFS`], ['RMS', `${m.rmsDb.toFixed(1)} dB`],
        ['Crest', `${m.crestDb.toFixed(1)} dB`], ['削波樣本', String(m.clipSamples)],
        ['相位相關', m.corr.toFixed(2)], ['單聲道損失', `${m.monoLossDb.toFixed(1)} dB`],
        ['左右平衡', `${m.balanceDb.toFixed(1)} dB`], ['DC 偏移', m.dc.toFixed(4)],
        ...(m.loudness && Number.isFinite(m.loudness.integrated) ? [['整合響度', `${m.loudness.integrated.toFixed(1)} LUFS`]] : []),
      ];
      const stats = `<div class="ar-stats">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
      const list = res.issues.map(it => `<div class="ma-issue ${it.level}"><b>${it.level === 'warn' ? '⚠ 建議修正' : it.level === 'info' ? 'ℹ 提示' : '✓ 正常'}</b><span>${it.message.replace(/[<>&]/g, '')}</span></div>`).join('');
      panel.querySelector('.ma-result').innerHTML = stats + list;
    } catch (e) { panel.querySelector('.ma-status').textContent = '混音健檢失敗：' + e.message; }
  })();
}
