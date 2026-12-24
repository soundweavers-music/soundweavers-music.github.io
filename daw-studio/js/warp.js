// Audio Warp Markers：在音訊片段上放時間標記，把原始波形各段拉伸／壓縮到指定時間，
// 用 WSOLA 保持音高。套用後產生新音訊緩衝（原音訊留在 buffers，Ctrl+Z 可復原）。
import { store, clipStart } from './state.js';
import { wsola } from './stretch-ui.js';
import { uid, computePeaks, toast, clamp } from './util.js';

export function newWarpMarkers(clip) {
  return [
    { id: uid('wm'), src: clip.offset || 0, dst: 0, anchor: true },
    { id: uid('wm'), src: (clip.offset || 0) + clip.duration, dst: clip.duration, anchor: true },
  ];
}

export function ensureWarp(clip) {
  if (!clip.warp) clip.warp = { markers: newWarpMarkers(clip), enabled: true };
  if (!Array.isArray(clip.warp.markers) || clip.warp.markers.length < 2) clip.warp.markers = newWarpMarkers(clip);
  return clip.warp;
}

// 依 src 排序的標記；src 對應原始 buffer 秒數、dst 對應片段時間軸（相對片段起點）
export function sortedMarkers(clip) {
  ensureWarp(clip);
  return clip.warp.markers.slice().sort((a, b) => a.src - b.src);
}

// 給定原始時間 src，回傳在片段時間軸上的位置（分段線性）
export function mapSourceToDest(markers, src) {
  const m = markers.slice().sort((a, b) => a.src - b.src);
  if (!m.length) return src;
  if (src <= m[0].src) return m[0].dst + (src - m[0].src);
  for (let i = 0; i < m.length - 1; i++) {
    const a = m[i], b = m[i + 1];
    if (src <= b.src) {
      const span = Math.max(1e-6, b.src - a.src);
      return a.dst + (b.dst - a.dst) * ((src - a.src) / span);
    }
  }
  const last = m[m.length - 1];
  return last.dst + (src - last.src);
}

export function mapDestToSource(markers, dst) {
  const m = markers.slice().sort((a, b) => a.src - b.src);
  if (!m.length) return dst;
  if (dst <= m[0].dst) return m[0].src + (dst - m[0].dst);
  for (let i = 0; i < m.length - 1; i++) {
    const a = m[i], b = m[i + 1];
    if (dst <= b.dst) {
      const span = Math.max(1e-6, b.dst - a.dst);
      return a.src + (b.src - a.src) * ((dst - a.dst) / span);
    }
  }
  const last = m[m.length - 1];
  return last.src + (dst - last.dst);
}

// 把 buffer 上 markers 之間的每個區段用 WSOLA 伸縮後接起來
export function warpBuffer(buffer, markers) {
  const m = markers.slice().sort((a, b) => a.src - b.src);
  if (m.length < 2) return buffer;
  const sr = buffer.sampleRate;
  const dstEnd = Math.max(...m.map(x => x.dst));
  const dst0 = Math.min(...m.map(x => x.dst));
  const totalLen = Math.max(1, Math.round((dstEnd - dst0) * sr));
  const nCh = buffer.numberOfChannels;
  const out = [];
  for (let c = 0; c < nCh; c++) out.push(new Float32Array(totalLen));
  let wroteAny = false;
  for (let i = 0; i < m.length - 1; i++) {
    const a = m[i], b = m[i + 1];
    const srcA = Math.max(0, Math.min(buffer.duration, a.src));
    const srcB = Math.max(0, Math.min(buffer.duration, b.src));
    const srcLen = srcB - srcA;
    const dstA = a.dst - dst0, dstLen = b.dst - a.dst;
    if (dstLen <= 0.0005) continue;
    const o0 = Math.max(0, Math.round(dstA * sr));
    const oLen = Math.max(1, Math.round(dstLen * sr));
    const s0 = Math.max(0, Math.floor(srcA * sr));
    const sLen = Math.min(buffer.length - s0, Math.max(1, Math.round(srcLen * sr)));
    if (sLen <= 0) continue;
    const factor = srcLen > 1e-6 ? dstLen / srcLen : 1;
    for (let c = 0; c < nCh; c++) {
      const slice = buffer.getChannelData(c).subarray(s0, s0 + sLen);
      const stretched = Math.abs(factor - 1) < 0.002 ? slice : wsola(slice, factor);
      const take = Math.min(oLen, stretched.length, totalLen - o0);
      if (take > 0) { out[c].set(stretched.subarray(0, take), o0); wroteAny = true; }
    }
  }
  const nb = new AudioBuffer({ numberOfChannels: nCh, length: totalLen, sampleRate: sr });
  for (let c = 0; c < nCh; c++) nb.copyToChannel(out[c], c);
  return nb;
}

export function addWarpMarker(clip, dst) {
  const w = ensureWarp(clip);
  const markers = sortedMarkers(clip).map(x => ({ ...x }));
  dst = clamp(dst, 0, Math.max(clip.duration, ...markers.map(m => m.dst)));
  const src = mapDestToSource(markers, dst);
  const id = uid('wm');
  markers.push({ id, src, dst, anchor: false });
  markers.sort((a, b) => a.src - b.src);
  // 確保 dst 遞增（避免標記互相跨過）
  for (let i = 1; i < markers.length; i++) if (markers[i].dst < markers[i - 1].dst) markers[i].dst = markers[i - 1].dst;
  w.markers = markers;
  return markers.find(m => m.id === id);
}

export function removeWarpMarker(clip, id) {
  const w = ensureWarp(clip);
  const m = w.markers.find(x => x.id === id);
  if (!m || m.anchor) return false;
  w.markers = w.markers.filter(x => x.id !== id);
  return true;
}

// 自動偵測：用 20ms 能量包絡的上升峰當候選瞬態（最多 24 個，避開頭尾）
export function autoDetectWarpMarkers(clip, limit = 24) {
  const buf = store.buffers.get(clip.bufferId);
  if (!buf) return [];
  const sr = buf.sampleRate, hop = Math.max(1, Math.round(sr * 0.02));
  const d = buf.getChannelData(0);
  const s0 = Math.max(0, Math.floor((clip.offset || 0) * sr));
  const s1 = Math.min(buf.length, Math.ceil(((clip.offset || 0) + clip.duration) * sr));
  const env = [];
  for (let i = s0; i < s1; i += hop) {
    let e = 0; const end = Math.min(s1, i + hop);
    for (let k = i; k < end; k++) e += d[k] * d[k];
    env.push(Math.sqrt(e / Math.max(1, end - i)));
  }
  const peaks = [];
  for (let i = 2; i < env.length - 2; i++) {
    const diff = env[i] - env[i - 1];
    if (diff > Math.max(0.025, env[i] * 0.25) && env[i] >= env[i + 1] && env[i] > env[i - 1]) {
      const src = (clip.offset || 0) + (i * hop) / sr;
      peaks.push({ i, src });
    }
  }
  // 挑能量較大的峰，避免太密
  peaks.sort((a, b) => b.i - a.i).splice(0);
  const chosen = [];
  for (const p of peaks.sort((a, b) => b.i - a.i)) {
    if (chosen.length >= limit) break;
    if (chosen.some(q => Math.abs(q.src - p.src) < 0.12)) continue;
    chosen.push(p);
  }
  chosen.sort((a, b) => a.src - b.src);
  const w = ensureWarp(clip);
  // 重新建立跟目前 dst 對應的標記，保留頭尾
  const cur = sortedMarkers(clip);
  const startM = { ...cur[0] }, endM = { ...cur[cur.length - 1] };
  const src0 = startM.src, src1 = endM.src;
  const added = chosen.filter(p => p.src > src0 + 0.05 && p.src < src1 - 0.05).map(p => {
    const dst = mapSourceToDest([startM, endM], p.src);
    return { id: uid('wm'), src: p.src, dst, anchor: false };
  });
  w.markers = [startM, ...added, endM].sort((a, b) => a.src - b.src);
  return added;
}

export function resetWarpMarkers(clip) {
  clip.warp = { markers: newWarpMarkers(clip), enabled: true };
  return clip.warp;
}

export async function applyWarp(clipId) {
  const found = store.findClip(clipId);
  if (!found) throw new Error('找不到片段');
  const { clip } = found;
  const src = store.buffers.get(clip.bufferId);
  if (!src) throw new Error('找不到片段音訊');
  const markers = sortedMarkers(clip);
  const out = warpBuffer(src, markers);
  store.checkpoint('套用 Warp 標記');
  const id = uid('buf');
  store.buffers.set(id, out);
  store.bufferMeta.set(id, { name: `${(clip.name || '片段').replace(/\.[^.]+$/, '')} (warp).wav`, peaks: computePeaks(out) });
  clip.bufferId = id;
  clip.offset = 0;
  clip.duration = out.duration;
  clip.warp = { markers: newWarpMarkers(clip), enabled: true, applied: true };
  store.changed('structure');
  return out.duration;
}

// ---------------- Warp 面板 ----------------
let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openWarpPanel(clipId) {
  const found = store.findClip(clipId);
  if (!found || found.clip.notes || !found.clip.bufferId) { toast('請選一個音訊片段', 'warn'); return; }
  const { track, clip } = found;
  const buf = store.buffers.get(clip.bufferId);
  if (!buf) { toast('找不到片段音訊', 'error'); return; }
  ensureWarp(clip);
  closePanel();
  panel = document.createElement('div');
  panel.className = 'warp-panel';
  panel.innerHTML = `
    <div class="warp-head"><b>Warp 時間標記</b><span>${track.name}／${clip.name}</span><button class="tbtn ghost warp-x" title="關閉 (Esc)">✕</button></div>
    <div class="warp-tools">
      <button class="tbtn ghost warp-add">＋ 在播放頭加標記</button>
      <button class="tbtn ghost warp-auto">自動偵測瞬態</button>
      <button class="tbtn ghost warp-reset">重設</button>
      <button class="tbtn ghost warp-del" disabled>刪除選取</button>
      <span class="warp-info"></span>
    </div>
    <canvas class="warp-cv" height="150"></canvas>
    <p class="warp-note">拖曳標記改變時間位置（左右移動＝把該段拉長或縮短，音高不變）；雙擊標記刪除。套用後會產生新的音訊，Ctrl+Z 可復原。</p>
    <div class="warp-actions"><button class="tbtn primary warp-apply">套用 Warp</button><button class="tbtn ghost warp-cancel">取消</button></div>`;
  document.body.appendChild(panel);
  const cv = panel.querySelector('.warp-cv');
  const info = panel.querySelector('.warp-info');
  let selected = null;
  const t0 = clipStart(clip);
  const dur = Math.max(clip.duration, 0.1);

  const refresh = () => {
    const m = sortedMarkers(clip);
    const count = m.length;
    info.textContent = `${count} 個標記・${dur.toFixed(2)} 秒`;
    panel.querySelector('.warp-del').disabled = !selected;
  };
  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(300, cv.clientWidth || 640), h = 150;
    cv.width = w * dpr; cv.height = h * dpr;
    cv.style.width = '100%'; cv.style.height = h + 'px';
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const mid = h / 2, top = 16;
    // 波形（只畫目前片段的來源範圍）
    const s0 = Math.floor((clip.offset || 0) * buf.sampleRate);
    const s1 = Math.min(buf.length, Math.ceil(((clip.offset || 0) + dur) * buf.sampleRate));
    const ch = buf.getChannelData(0);
    const span = Math.max(1, s1 - s0);
    g.fillStyle = 'rgba(120,180,255,.45)';
    for (let x = 0; x < w; x++) {
      const a = s0 + Math.floor(x / w * span), b = Math.min(s1, s0 + Math.max(1, Math.floor((x + 1) / w * span)));
      let lo = 0, hi = 0;
      for (let k = a; k < b; k++) { const v = ch[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
      g.fillRect(x, mid - hi * (mid - top), 1, Math.max(1, (hi - lo) * (mid - top)));
    }
    const ms = sortedMarkers(clip);
    const maxDstD = Math.max(dur * 2, ...ms.map(q => q.dst), 0.1);
    for (const m of ms) {
      const x = Math.round((m.dst / maxDstD) * (w - 2)) + 1;
      g.strokeStyle = selected === m.id ? '#f5b83d' : (m.anchor ? '#9bd35a' : '#4f9dff');
      g.lineWidth = selected === m.id ? 2 : 1.5;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      g.fillStyle = g.strokeStyle;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x - 5, 9); g.lineTo(x + 5, 9); g.closePath(); g.fill();
      if (selected === m.id) {
        g.fillStyle = '#fff'; g.font = '11px sans-serif';
        g.fillText(`${m.dst.toFixed(2)}s`, Math.min(w - 48, x + 6), 24);
      }
    }
  };
  const hit = (clientX) => {
    const r = cv.getBoundingClientRect(), w = r.width;
    const ms = sortedMarkers(clip);
    const maxDst = Math.max(dur * 2, ...ms.map(q => q.dst), 0.1);
    let best = null, bd = 10;
    for (const m of ms) {
      const x = (m.dst / maxDst) * (w - 2) + 1;
      const d = Math.abs(clientX - r.left - x);
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  };
  cv.addEventListener('pointerdown', e => {
    const m = hit(e.clientX);
    selected = m ? m.id : null;
    refresh(); draw();
    if (!m) return;
    e.preventDefault();
    store.checkpoint('移動 Warp 標記');
    const r = cv.getBoundingClientRect();
    const ms = sortedMarkers(clip);
    const maxDst = Math.max(dur * 2, ...ms.map(q => q.dst), 0.1);
    const neighbors = ms.slice().sort((a, b) => a.src - b.src);
    const idx = neighbors.findIndex(x => x.id === m.id);
    const lo = idx > 0 ? neighbors[idx - 1].dst : 0;
    const hi = idx < neighbors.length - 1 ? neighbors[idx + 1].dst : maxDst;
    const mv = ev => {
      let nd = ((ev.clientX - r.left - 1) / Math.max(1, r.width - 2)) * maxDst;
      nd = clamp(nd, m.anchor ? lo : lo + 0.01, m.anchor ? hi : hi - 0.01);
      if (m.anchor) {
        // 頭尾 anchor 固定時間，拖曳等於移動整段長度：只更新這端 dst
        if (idx === 0) { m.dst = 0; return; }
        m.dst = Math.max(0.05, nd);
      } else m.dst = nd;
      // 保持 dst 單調遞增
      for (let i = 1; i < neighbors.length; i++) if (neighbors[i].dst < neighbors[i - 1].dst) neighbors[i].dst = neighbors[i - 1].dst;
      refresh(); draw();
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      clip.warp.markers = neighbors;
      store.changed('structure');
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  cv.addEventListener('dblclick', e => {
    const m = hit(e.clientX);
    if (!m) return;
    if (removeWarpMarker(clip, m.id)) { store.changed('structure'); selected = null; refresh(); draw(); }
  });
  panel.querySelector('.warp-add').onclick = () => {
    store.checkpoint('新增 Warp 標記');
    const pos = Math.max(0, Math.min(dur, window.__daw?.engine ? window.__daw.engine.currentTime() - t0 : dur / 2));
    const m = addWarpMarker(clip, pos);
    selected = m.id; store.changed('structure'); refresh(); draw();
  };
  panel.querySelector('.warp-auto').onclick = () => {
    store.checkpoint('自動偵測 Warp 標記');
    const added = autoDetectWarpMarkers(clip);
    store.changed('structure'); refresh(); draw();
    toast(added.length ? `偵測到 ${added.length} 個瞬態標記` : '沒有偵測到明顯瞬態');
  };
  panel.querySelector('.warp-reset').onclick = () => {
    store.checkpoint('重設 Warp 標記');
    resetWarpMarkers(clip);
    store.changed('structure'); selected = null; refresh(); draw();
  };
  panel.querySelector('.warp-del').onclick = () => {
    if (!selected) return;
    store.checkpoint('刪除 Warp 標記');
    removeWarpMarker(clip, selected);
    selected = null; store.changed('structure'); refresh(); draw();
  };
  panel.querySelector('.warp-apply').onclick = async () => {
    const btn = panel.querySelector('.warp-apply'); btn.disabled = true; btn.textContent = '處理中…';
    try {
      const nd = await applyWarp(clipId);
      toast(`Warp 完成：新長度 ${nd.toFixed(2)} 秒`);
      closePanel();
    } catch (e) { toast('Warp 失敗：' + e.message, 'error'); btn.disabled = false; btn.textContent = '套用 Warp'; }
  };
  panel.querySelector('.warp-cancel').onclick = closePanel;
  panel.querySelector('.warp-x').onclick = closePanel;
  refresh(); requestAnimationFrame(draw);
}
