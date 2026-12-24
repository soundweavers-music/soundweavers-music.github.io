// 本機音訊修復：偵測削波、咔噠、底噪與 50／60 Hz 嗡嗡聲，再用 DSP 修復（不上傳）。
// 所有分析與處理都在瀏覽器記憶體完成；結果會換成新的 AudioBuffer，原音訊保留在 buffers 供復原。
import { store } from './state.js';
import { engine } from './engine.js';
import { uid, computePeaks, toast } from './util.js';

const abs = Math.abs;

function channelArrays(buffer) {
  const arr = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) arr.push(buffer.getChannelData(c).slice());
  return arr;
}

function makeBufferFrom(chans, sr) {
  const out = new AudioBuffer({ numberOfChannels: chans.length, length: chans[0].length, sampleRate: sr });
  chans.forEach((d, c) => out.copyToChannel(d, c));
  return out;
}

// 統計：削波比例、明顯咔噠數、底噪、50/60 Hz 能量
export function analyzeAudio(buffer) {
  const sr = buffer.sampleRate;
  let clipSamples = 0, total = 0, clickCount = 0, peak = 0;
  let sumSq = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    total += d.length;
    for (let i = 0; i < d.length; i++) {
      const v = d[i];
      if (abs(v) >= 0.985) clipSamples++;
      const a = abs(v); if (a > peak) peak = a;
      sumSq += v * v;
      if (i > 0 && i < d.length - 1) {
        const second = abs(v - (d[i - 1] + d[i + 1]) / 2);
        const local = abs(d[i - 1]) + abs(d[i + 1]) + 1e-4;
        if (second > 0.35 && second > local * 0.9 && abs(v) > 0.4) clickCount++;
      }
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, total));
  // 以 Goertzel 比較 50 Hz 與 60 Hz（含二次諧波）的能量
  const goertzel = (d, freq) => {
    const w = 2 * Math.PI * freq / sr, coeff = 2 * Math.cos(w);
    let s0 = 0, s1 = 0, s2 = 0;
    const step = Math.max(1, Math.floor(d.length / 200000));
    for (let i = 0; i < d.length; i += step) { s0 = d[i] + coeff * s1 - s2; s2 = s1; s1 = s0; }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2)) / Math.sqrt(d.length / step);
  };
  const d0 = buffer.getChannelData(0);
  const e50 = goertzel(d0, 50) + 0.5 * goertzel(d0, 100);
  const e60 = goertzel(d0, 60) + 0.5 * goertzel(d0, 120);
  const humFreq = e60 > e50 ? 60 : 50;
  const humLevel = Math.max(e50, e60);
  // 底噪估計：每 20ms 的 RMS 取第 10 百分位
  const hop = Math.max(1, Math.round(sr * 0.02));
  const frames = [];
  for (let i = 0; i + hop <= d0.length; i += hop) {
    let s = 0; for (let k = i; k < i + hop; k++) s += d0[k] * d0[k];
    frames.push(Math.sqrt(s / hop));
  }
  frames.sort((a, b) => a - b);
  const noiseFloor = frames.length ? frames[Math.floor(frames.length * 0.1)] : 0;
  return {
    cliplings: clipSamples / Math.max(1, total),
    clipSamples, clicks: clickCount,
    peakDb: 20 * Math.log10(Math.max(peak, 1e-9)),
    rmsDb: 20 * Math.log10(Math.max(rms, 1e-9)),
    noiseFloorDb: 20 * Math.log10(Math.max(noiseFloor, 1e-9)),
    humFreq, humLevel,
    duration: buffer.duration,
  };
}

// 二階陷波（notch）直接處理樣本
export function notchChannel(d, sr, freq, q = 9) {
  const w0 = 2 * Math.PI * freq / sr;
  if (w0 <= 0 || w0 >= Math.PI) return;
  const alpha = Math.sin(w0) / (2 * q);
  const b0 = 1, b1 = -2 * Math.cos(w0), b2 = 1;
  const a0 = 1 + alpha, a1 = -2 * Math.cos(w0), a2 = 1 - alpha;
  const B0 = b0 / a0, B1 = b1 / a0, B2 = b2 / a0, A1 = a1 / a0, A2 = a2 / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < d.length; i++) {
    const x = d[i];
    const y = B0 * x + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    d[i] = y;
  }
}

export function deHumBuffer(buffer, freq = 50, harmonics = 5) {
  const chans = channelArrays(buffer);
  for (const d of chans) for (let h = 1; h <= harmonics; h++) notchChannel(d, buffer.sampleRate, freq * h, 12);
  return makeBufferFrom(chans, buffer.sampleRate);
}

export function deClickBuffer(buffer, strength = 1) {
  const chans = channelArrays(buffer);
  const th = 0.42 / Math.max(0.3, strength);
  for (const d of chans) {
    for (let i = 2; i < d.length - 2; i++) {
      // 用鄰居的中位數（順序統計）估基準值，連續兩個爆音也不會把平均值帶歪
      const nb = [d[i - 2], d[i - 1], d[i + 1], d[i + 2]].sort((a, b) => a - b);
      const med = (nb[1] + nb[2]) / 2;
      const dev = abs(d[i] - med);
      const local = (abs(d[i - 2] - med) + abs(d[i - 1] - med) + abs(d[i + 1] - med) + abs(d[i + 2] - med)) / 4;
      if (dev > th && dev > local * 1.4) d[i] = med * 0.9 + d[i] * 0.1;
    }
  }
  return makeBufferFrom(chans, buffer.sampleRate);
}

export function deClipBuffer(buffer) {
  const chans = channelArrays(buffer);
  const cap = 0.999;
  for (const d of chans) {
    let i = 0;
    while (i < d.length) {
      if (abs(d[i]) < cap) { i++; continue; }
      let j = i;
      while (j < d.length && abs(d[j]) >= cap) j++;
      const len = j - i;
      const a = i > 0 ? d[i - 1] : 0;
      const b = j < d.length ? d[j] : 0;
      if (len <= 256) {
        for (let k = 0; k < len; k++) {
          const t = (k + 1) / (len + 1);
          // 邊界不用滿刻度，避免修完仍是平的
          d[i + k] = (a * (1 - t) + b * t) * 0.82;
        }
      } else {
        // 很長的削波段：做輕微淡出／淡入，避免突然斷裂
        for (let k = 0; k < len; k++) d[i + k] *= (1 - k / len) * 0.5;
      }
      i = j;
    }
  }
  return makeBufferFrom(chans, buffer.sampleRate);
}

// ---------- FFT 光譜修復（光譜降噪／去殘響）----------
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len;
    const wRe0 = Math.cos(ang), wIm0 = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1, wIm = 0;
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const uRe = re[a], uIm = im[a];
        const vRe = re[b] * wRe - im[b] * wIm;
        const vIm = re[b] * wIm + im[b] * wRe;
        re[a] = uRe + vRe; im[a] = uIm + vIm;
        re[b] = uRe - vRe; im[b] = uIm - vIm;
        const nr = wRe * wRe0 - wIm * wIm0;
        wIm = wRe * wIm0 + wIm * wRe0; wRe = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function hann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
  return w;
}

// STFT → 每格呼叫 fn(frameIndex, re, im, mag)；回傳重疊相加後的新緩衝
function spectralProcess(buffer, fn, frameSize = 1024, hop = 256) {
  const sr = buffer.sampleRate;
  const win = hann(frameSize), half = frameSize / 2;
  const nCh = buffer.numberOfChannels;
  const out = [];
  for (let c = 0; c < nCh; c++) out.push(new Float32Array(buffer.length));
  const norm = new Float32Array(buffer.length + frameSize);
  for (let c = 0; c < nCh; c++) {
    const d = buffer.getChannelData(c);
    const total = Math.max(1, Math.ceil((buffer.length - frameSize) / hop) + 1);
    for (let f = 0; f < total; f++) {
      const start = f * hop;
      const re = new Float32Array(frameSize), im = new Float32Array(frameSize);
      const n = Math.min(frameSize, buffer.length - start);
      for (let i = 0; i < n; i++) re[i] = d[start + i] * win[i];
      fft(re, im, false);
      const mag = new Float32Array(half + 1);
      for (let b = 0; b <= half; b++) mag[b] = Math.hypot(re[b], im[b]);
      fn(f, re, im, mag, start, win);
      // 對稱鏡像（實數訊號）
      for (let b = 1; b < half; b++) { re[frameSize - b] = re[b]; im[frameSize - b] = -im[b]; }
      fft(re, im, true);
      for (let i = 0; i < frameSize && start + i < buffer.length; i++) {
        const w = win[i];
        out[c][start + i] += re[i] * w;
        if (c === 0) norm[start + i] += w * w;
      }
    }
  }
  for (let c = 0; c < nCh; c++) {
    for (let i = 0; i < buffer.length; i++) {
      const g = norm[i] > 1e-4 ? norm[i] : 1;
      out[c][i] = Math.max(-1, Math.min(1, out[c][i] / g));
    }
  }
  return makeBufferFrom(out, sr);
}

// 光譜降噪：先用最低能量的 20% 訊框估各頻率底噪，再 Wiener 型增益抑制
export function spectralDenoiseBuffer(buffer, strength = 0.6) {
  const st = Math.max(0, Math.min(1, strength));
  const N = 1024, hop = 256, half = N / 2;
  const win = hann(N);
  const sr = buffer.sampleRate;
  const nCh = buffer.numberOfChannels;
  // 以第一聲道（或平均）估底噪頻譜
  const d0 = buffer.getChannelData(0);
  const frames = Math.max(1, Math.ceil((buffer.length - N) / hop) + 1);
  const rms = [];
  for (let f = 0; f < frames; f++) {
    let s = 0; const start = f * hop, n = Math.min(N, buffer.length - start);
    for (let i = 0; i < n; i++) { const v = d0[start + i] * win[i]; s += v * v; }
    rms.push({ f, r: s });
  }
  rms.sort((a, b) => a.r - b.r);
  const quiet = rms.slice(0, Math.max(1, Math.floor(frames * 0.2)));
  const noise = new Float32Array(half + 1);
  for (const { f } of quiet) {
    const start = f * hop;
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < N && start + i < buffer.length; i++) re[i] = d0[start + i] * win[i];
    fft(re, im, false);
    for (let b = 0; b <= half; b++) noise[b] += Math.hypot(re[b], im[b]);
  }
  for (let b = 0; b <= half; b++) noise[b] /= quiet.length;
  const over = 1 + st * 2.5;
  const floor = 0.04;
  return spectralProcess(buffer, (f, re, im, mag) => {
    for (let b = 0; b <= half; b++) {
      const th = noise[b] * over;
      const m = mag[b];
      let g = m > th && m > 1e-9 ? Math.sqrt(Math.max(0, 1 - (th * th) / (m * m))) : floor;
      g = Math.max(floor, Math.min(1, g));
      re[b] *= g; im[b] *= g;
    }
  }, N, hop);
}

// 去殘響：追蹤每個頻率的衰減尾巴，把比當下訊號「多出來」的殘響能量壓低
export function deReverbBuffer(buffer, strength = 0.6) {
  const st = Math.max(0, Math.min(1, strength));
  const N = 1024, hop = 256, half = N / 2;
  const late = new Float32Array(half + 1);
  const decay = 0.94;
  const gate = 0.15 + st * 0.7;
  return spectralProcess(buffer, (f, re, im, mag) => {
    for (let b = 0; b <= half; b++) {
      const m = mag[b];
      late[b] = Math.max(m, late[b] * decay);
      const tail = Math.max(0, late[b] - m);
      const ratio = tail / (late[b] + 1e-9);
      const g = Math.max(1 - gate, 1 - st * (0.55 * ratio + 0.35 * Math.sqrt(ratio)));
      re[b] *= g; im[b] *= g;
    }
  }, N, hop);
}

export function deNoiseBuffer(buffer, strength = 0.5) {
  const chans = channelArrays(buffer);
  const sr = buffer.sampleRate;
  const st = Math.max(0, Math.min(1, strength));
  const act = 0.2 + st * 0.8;
  const hop = Math.max(1, Math.round(sr * 0.02));
  for (const d of chans) {
    let rms = 0;
    const gains = new Float32Array(Math.ceil(d.length / hop));
    for (let k = 0; k * hop < d.length; k++) {
      let s = 0; const end = Math.min(d.length, (k + 1) * hop);
      for (let i = k * hop; i < end; i++) s += d[i] * d[i];
      const r = Math.sqrt(s / Math.max(1, end - k * hop));
      rms = rms ? rms * 0.82 + r * 0.18 : r;
      // 底噪以整體前 10% 無聲段近似；比門檻小就衰減
      gains[k] = r < 0.004 ? Math.min(1, 1 - act * 0.9) : 1;
    }
    for (let k = 0; k < gains.length; k++) {
      const g0 = gains[Math.max(0, k - 1)], g1 = gains[k], g2 = gains[Math.min(gains.length - 1, k + 1)];
      for (let i = k * hop; i < Math.min(d.length, (k + 1) * hop); i++) {
        const x = (i - k * hop) / hop;
        const g = x < 0.5 ? (g0 + g1) / 2 : (g1 + g2) / 2;
        d[i] *= g;
      }
    }
  }
  return makeBufferFrom(chans, buffer.sampleRate);
}

export async function repairBuffer(buffer, opts = {}) {
  const before = analyzeAudio(buffer);
  let out = buffer;
  const steps = [];
  if (opts.hum !== false) { out = deHumBuffer(out, opts.humFreq || before.humFreq || 50, opts.harmonics ?? 5); steps.push('去嗡嗡'); }
  if (opts.clicks !== false) { out = deClickBuffer(out, opts.clickStrength ?? 1); steps.push('去咔噠'); }
  if (opts.clip !== false) { out = deClipBuffer(out); steps.push('去削波'); }
  if (opts.spectral) { out = spectralDenoiseBuffer(out, opts.spectral === true ? 0.6 : Number(opts.spectral)); steps.push('光譜降噪'); }
  if (opts.reverb) { out = deReverbBuffer(out, opts.reverb === true ? 0.6 : Number(opts.reverb)); steps.push('去殘響'); }
  if (opts.noise) { out = deNoiseBuffer(out, opts.noise === true ? 0.6 : Number(opts.noise)); steps.push('去底噪'); }
  const after = analyzeAudio(out);
  return { buffer: out, before, after, steps };
}

export async function repairClip(clipId, opts = {}) {
  const found = store.findClip(clipId);
  if (!found) throw new Error('找不到片段');
  const { clip, track } = found;
  const src = store.buffers.get(clip.bufferId);
  if (!src) throw new Error('找不到片段音訊');
  const res = await repairBuffer(src, opts);
  store.checkpoint('音訊修復');
  const id = uid('buf');
  store.buffers.set(id, res.buffer);
  store.bufferMeta.set(id, { name: `${(clip.name || '片段').replace(/\.[^.]+$/, '')} (修復).wav`, peaks: computePeaks(res.buffer) });
  clip.bufferId = id;
  clip.repair = { at: Date.now(), steps: res.steps, before: res.before, after: res.after };
  store.changed('structure');
  return res;
}

// ---------------- 修復面板 ----------------
let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openRepairPanel(clipId) {
  const found = store.findClip(clipId);
  if (!found || isNaN(found.clip.duration)) { toast('請先選一個音訊片段', 'warn'); return; }
  const src = store.buffers.get(found.clip.bufferId);
  if (!src) { toast('找不到片段音訊', 'error'); return; }
  closePanel();
  const a = analyzeAudio(src);
  panel = document.createElement('div');
  panel.className = 'ar-panel';
  panel.innerHTML = `
    <div class="ar-head"><b>AI 音訊修復</b><span>${found.track.name}／${found.clip.name}</span><button class="tbtn ghost ar-x" title="關閉 (Esc)">✕</button></div>
    <div class="ar-body">
      <div class="ar-stats">
        <div><span>長度</span><b>${a.duration.toFixed(2)} 秒</b></div>
        <div><span>峰值</span><b>${a.peakDb.toFixed(1)} dBFS</b></div>
        <div><span>削波樣本</span><b>${a.clipSamples}</b></div>
        <div><span>疑似咔噠</span><b>${a.clicks}</b></div>
        <div><span>嗡嗡聲</span><b>${a.humFreq} Hz</b></div>
        <div><span>底噪（估算）</span><b>${a.noiseFloorDb.toFixed(1)} dB</b></div>
      </div>
      <label><input type="checkbox" name="hum" ${a.humLevel > 0.0004 ? 'checked' : ''}> 去除嗡嗡聲（自動判別 50／60 Hz 與諧波）</label>
      <label><input type="checkbox" name="clicks" checked> 去除咔噠／爆音（脈衝修補）</label>
      <label><input type="checkbox" name="clip" checked> 修復削波（飽和段內插）</label>
      <label><input type="checkbox" name="spectral"> 光譜降噪（FFT 頻譜閘）</label>
      <label><input type="checkbox" name="reverb"> 去殘響（降低空間尾音）</label>
      <label><input type="checkbox" name="noise"> 降低底噪（弱訊噪擴展）　強度 <input type="range" name="noiseAmt" min="0" max="1" step="0.05" value="0.6"></label>
      <p class="ar-note">全部在本機分析與修復，不上傳。套用後會換成新的音訊緩衝，原音訊可用 Ctrl+Z 復原。</p>
      <div class="ar-actions"><button class="tbtn primary ar-run">開始修復</button><button class="tbtn ghost ar-cancel">取消</button></div>
    </div>`;
  document.body.appendChild(panel);
  panel.querySelector('.ar-x').onclick = closePanel;
  panel.querySelector('.ar-cancel').onclick = closePanel;
  panel.querySelector('.ar-run').onclick = async () => {
    const opts = {
      hum: panel.querySelector('[name=hum]').checked,
      clicks: panel.querySelector('[name=clicks]').checked,
      clip: panel.querySelector('[name=clip]').checked,
      spectral: panel.querySelector('[name=spectral]').checked ? 0.6 : false,
      reverb: panel.querySelector('[name=reverb]').checked ? 0.6 : false,
      noise: panel.querySelector('[name=noise]').checked ? Number(panel.querySelector('[name=noiseAmt]').value) : false,
    };
    const btn = panel.querySelector('.ar-run'); btn.disabled = true; btn.textContent = '修復中…';
    try {
      const res = await repairClip(clipId, opts);
      toast(`修復完成：${res.steps.join('、') || '未變更'}（削波 ${res.before.clipSamples} → ${res.after.clipSamples}，咔噠 ${res.before.clicks} → ${res.after.clicks}）`);
      closePanel();
    } catch (e) {
      toast('修復失敗：' + e.message, 'error');
      btn.disabled = false; btn.textContent = '開始修復';
    }
  };
}
