// 取樣切片（Slice to MIDI）：把音訊片段自動切成多個 zone，建立取樣器 MIDI 軌依序觸發。
import { store, newTrack, newMidiClip, clipStart } from './state.js';
import { secToBeat } from './tempo.js';
import { detectSlices, DEFAULT_SAMPLER } from './sampler.js';
import { uid, toast } from './util.js';

export function buildSliceData(buffer, opts = {}) {
  const baseKey = Math.max(0, Math.min(110, Math.round(opts.root ?? 60)));
  const grid = Math.max(1 / 32, Number(opts.grid) || 0.25);
  let slices;
  if (opts.count && Number(opts.count) >= 2) {
    const n = Math.max(2, Math.min(32, Math.round(opts.count)));
    slices = Array.from({ length: n }, (_, i) => ({ start: buffer.duration * i / n, duration: buffer.duration / n }));
  } else {
    slices = detectSlices(buffer, opts);
  }
  const zones = slices.map((s, i) => ({
    id: uid('zone'), bufferId: opts.bufferId, name: `Slice ${i + 1}`,
    root: Math.min(127, baseKey + i), low: Math.min(127, baseKey + i), high: Math.min(127, baseKey + i),
    gainDb: 0, pan: 0, tuneCents: 0, loop: false, start: s.start, duration: s.duration,
    velLow: 0, velHigh: 127, reverse: false,
  }));
  const notes = slices.map((_, i) => ({
    p: Math.min(127, baseKey + i), t: i * grid, d: Math.max(1 / 32, grid * 0.9), v: 104,
  }));
  return { zones, notes, lengthBeats: Math.max(grid, slices.length * grid) };
}

export function createSliceTrack(clipId, opts = {}) {
  const found = store.findClip(clipId);
  if (!found) throw new Error('找不到片段');
  const { clip } = found;
  const buf = store.buffers.get(clip.bufferId);
  if (!buf) throw new Error('找不到片段音訊');
  const data = buildSliceData(buf, { ...opts, bufferId: clip.bufferId });
  if (!data.zones.length) throw new Error('找不到可切成取樣的片段');
  store.checkpoint('Slice to MIDI');
  const t = newTrack(store.project.tracks.length, 'midi');
  t.name = `切片・${(clip.name || '片段').slice(0, 18)}`;
  t.instrument = 'sampler';
  t.sampler = { ...DEFAULT_SAMPLER(), preset: null, zones: data.zones };
  const atBeat = Math.round(secToBeat(store.project, clipStart(clip)) * 4) / 4;
  const c = newMidiClip(Math.max(0, atBeat), Math.ceil(data.lengthBeats / store.project.sigNum) * store.project.sigNum, data.notes);
  c.name = '切片觸發';
  t.clips.push(c);
  store.project.tracks.push(t);
  store.selection.trackId = t.id;
  store.changed('structure');
  return { track: t, clip: c, slices: data.zones.length };
}

let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openSlicePanel(clipId) {
  const found = store.findClip(clipId);
  if (!found || found.clip.notes || !found.clip.bufferId) { toast('請先選一個音訊片段', 'warn'); return; }
  const buf = store.buffers.get(found.clip.bufferId);
  if (!buf) { toast('找不到片段音訊', 'error'); return; }
  closePanel();
  panel = document.createElement('div');
  panel.className = 'ar-panel sl-panel';
  panel.innerHTML = `
    <div class="ar-head"><b>Slice to MIDI（取樣切片）</b><span>${found.track.name}／${found.clip.name}</span><button class="tbtn ghost sl-x">✕</button></div>
    <div class="ar-body">
      <div class="ext-row"><span>切片方式</span><select class="sl-mode"><option value="auto">自動偵測瞬態／起音</option><option value="fixed">等分固定片數</option></select></div>
      <div class="ext-row"><span>片數</span><input type="number" class="sl-count" min="2" max="32" value="8"><span>格線</span><select class="sl-grid"><option value="0.25">1/16</option><option value="0.5">1/8</option><option value="1">1/4</option><option value="0.125">1/32</option></select></div>
      <div class="ext-row"><span>起始音高</span><input type="number" class="sl-root" min="24" max="96" value="60"></div>
      <p class="note sl-info"></p>
      <div class="ar-actions"><button class="tbtn primary sl-run">建立取樣器切片軌</button><button class="tbtn ghost sl-cancel">取消</button></div>
      <p class="note">每個切片會成為取樣器的一個 zone（根音依序遞增，所以觸發時保持原音高），並建立 MIDI 片段依序觸發；可在取樣器面板調整循環、反向、力度層與 Round Robin。</p>
    </div>`;
  document.body.appendChild(panel);
  const info = () => {
    const mode = panel.querySelector('.sl-mode').value;
    const count = Number(panel.querySelector('.sl-count').value) || 8;
    const root = Number(panel.querySelector('.sl-root').value) || 60;
    const grid = Number(panel.querySelector('.sl-grid').value) || 0.25;
    const data = buildSliceData(buf, { count: mode === 'fixed' ? count : undefined, root, grid });
    panel.querySelector('.sl-info').textContent = `將切成 ${data.zones.length} 片，觸發音高 ${root} → ${Math.min(127, root + data.zones.length - 1)}，總長 ${data.lengthBeats.toFixed(2)} 拍`;
    return data;
  };
  panel.querySelectorAll('select,input').forEach(el => el.addEventListener('input', info));
  info();
  panel.querySelector('.sl-x').onclick = closePanel;
  panel.querySelector('.sl-cancel').onclick = closePanel;
  panel.querySelector('.sl-run').onclick = () => {
    try {
      const mode = panel.querySelector('.sl-mode').value;
      const res = createSliceTrack(clipId, {
        count: mode === 'fixed' ? Number(panel.querySelector('.sl-count').value) : undefined,
        root: Number(panel.querySelector('.sl-root').value) || 60,
        grid: Number(panel.querySelector('.sl-grid').value) || 0.25,
      });
      toast(`已建立切片軌：${res.slices} 片`);
      closePanel();
    } catch (e) { toast('切片失敗：' + e.message, 'error'); }
  };
}
