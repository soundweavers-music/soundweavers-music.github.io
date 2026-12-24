// Take Lanes／多軌循環錄音／Comping：
// 同一段時間錄多次時，每次保留成一個 take（不覆蓋舊錄音），可切換要播放哪一個，
// 或自動／手動把不同 take 的段落拼接成 comp。
import { store } from './state.js';
import { uid, toast } from './util.js';

export function groupsOf(track) {
  const map = new Map();
  for (const c of track.clips) {
    if (!c.takeGroup) continue;
    if (!map.has(c.takeGroup)) map.set(c.takeGroup, []);
    map.get(c.takeGroup).push(c);
  }
  return map;
}

export function takeClips(track, groupId) {
  return track.clips.filter(c => c.takeGroup === groupId).sort((a, b) => (a.takeNo || 0) - (b.takeNo || 0));
}

export function groupForRange(track, start, end, exclude = null) {
  const overlap = track.clips.filter(c => c !== exclude && !c.notes && !c.isComp && c.start < end - 0.01 && c.start + c.duration > start + 0.01);
  let group = overlap.find(c => c.takeGroup)?.takeGroup || uid('take');
  const maxTake = overlap.reduce((m, c) => Math.max(m, c.takeNo || 0), 0);
  return { group, overlap, nextTake: maxTake + 1 };
}

// 新的 take 加進既有重疊片段所在的 group；原有 take 保留、但先靜音（compActive=false）
export function registerTake(track, clip, start, end) {
  const { group, overlap, nextTake } = groupForRange(track, start, end, clip);
  clip.takeGroup = group;
  clip.takeNo = nextTake;
  clip.compActive = true;
  clip.takeName = clip.name || `Take ${nextTake}`;
  for (const c of overlap) {
    if (!c.takeGroup) c.takeGroup = group;
    if (c.takeGroup === group) c.compActive = false;
  }
  return clip;
}

export function setActiveTake(track, groupId, clipId) {
  let hit = false;
  for (const c of track.clips) {
    if (c.takeGroup !== groupId) continue;
    c.compActive = c.id === clipId;
    if (c.compActive) hit = true;
  }
  return hit;
}

export function rmsOfSlice(buffer, startSec, durSec) {
  if (!buffer) return 0;
  const sr = buffer.sampleRate;
  const s0 = Math.max(0, Math.floor(startSec * sr));
  const s1 = Math.min(buffer.length, Math.ceil((startSec + durSec) * sr));
  if (s1 <= s0) return 0;
  let sum = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = s0; i < s1; i++) sum += d[i] * d[i];
  }
  return Math.sqrt(sum / ((s1 - s0) * buffer.numberOfChannels));
}

// MIDI take 拼接：以拍為單位切段，每段挑音符最多／力度最飽滿的 take，組成 COMP MIDI 片段。
function autoCompMidi(track, groupId, takes, sliceSec) {
  const b = 60 / store.project.bpm;
  const sliceBeats = sliceSec ? Math.max(0.25, sliceSec / b) : store.project.sigNum;
  const start = Math.min(...takes.map(c => c.startBeat));
  const end = Math.max(...takes.map(c => c.startBeat + c.lengthBeats));
  track.clips = track.clips.filter(c => !(c.takeGroup === groupId && c.isComp));
  for (const c of takes) c.compActive = false;
  let n = 0;
  for (let a = start; a < end - 1e-4; a += sliceBeats) {
    const z = Math.min(end, a + sliceBeats);
    let best = null, bestScore = -1;
    for (const c of takes) {
      if (c.startBeat > a + 1e-4 || c.startBeat + c.lengthBeats < z - 1e-4) continue;
      let score = 0;
      for (const note of (c.notes || [])) if (note.t < z - c.startBeat && note.t + note.d > a - c.startBeat) score += 1 + (note.v || 0) / 127;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (!best) continue;
    // 直接用 state 裡的 MIDI clip 格式（避免循環 import）
    const clip = { id: uid('clip'), name: `COMP ${n + 1}`, startBeat: a, lengthBeats: z - a, notes: [] };
    for (const note of (best.notes || [])) {
      const ns = Math.max(note.t, a - best.startBeat);
      const ne = Math.min(note.t + note.d, z - best.startBeat);
      if (ne <= ns) continue;
      clip.notes.push({ ...note, t: ns - (a - best.startBeat), d: Math.max(1 / 64, ne - ns) });
    }
    clip.takeGroup = groupId; clip.isComp = true; clip.compActive = true;
    clip.takeName = `拼接・${best.takeName || best.name}`;
    // 也帶入片段內的踏板／CC／bend 事件
    for (const key of ['pedal', 'cc', 'bend', 'at', 'polyAt']) {
      const arr = (best[key] || []).filter(e => e.t >= a - best.startBeat && e.t < z - best.startBeat).map(e => ({ ...e, t: e.t - (a - best.startBeat) }));
      if (arr.length) clip[key] = arr;
    }
    track.clips.push(clip);
    n++;
  }
  return n;
}

// 依「每段時間」在 take 裡挑品質最好的片段：優先不削波，再看音量與 RMS
export function autoComp(track, groupId, sliceSec = null) {
  const all = takeClips(track, groupId);
  const takes = all.filter(c => !c.isComp);
  if (takes.length < 2) return null;
  if (takes.every(c => Array.isArray(c.notes))) return autoCompMidi(track, groupId, takes, sliceSec);
  const start = Math.min(...takes.map(c => c.start));
  const end = Math.max(...takes.map(c => c.start + c.duration));
  const bar = (60 / store.project.bpm) * store.project.sigNum;
  const slice = sliceSec || Math.max(0.25, bar);
  // 移除舊 comp 片段
  track.clips = track.clips.filter(c => !(c.takeGroup === groupId && c.isComp));
  for (const c of takes) c.compActive = false;
  let n = 0;
  for (let a = start; a < end - 1e-4; a += slice) {
    const b = Math.min(end, a + slice);
    let best = null, bestScore = -Infinity;
    for (const c of takes) {
      const cs = c.start, ce = c.start + c.duration;
      if (a < cs - 0.01 || b > ce + 0.01) continue;
      const buf = store.buffers.get(c.bufferId);
      const off = (c.offset || 0) + (a - cs);
      const dur = b - a;
      let score = rmsOfSlice(buf, off, dur);
      // 削波懲罰
      if (buf) {
        let clipped = 0;
        const sr = buf.sampleRate;
        const d = buf.getChannelData(0);
        const s0 = Math.floor(off * sr), s1 = Math.min(d.length, Math.ceil((off + dur) * sr));
        for (let i = s0; i < s1; i += Math.max(1, Math.floor((s1 - s0) / 2000))) if (Math.abs(d[i]) >= 0.985) clipped++;
        score *= Math.max(0.1, 1 - clipped / 20);
      }
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (!best) continue;
    const nc = {
      id: uid('clip'), bufferId: best.bufferId, name: `COMP ${n + 1}`,
      start: a, offset: (best.offset || 0) + (a - best.start), duration: b - a,
      gainDb: best.gainDb || 0, fadeIn: 0.002, fadeOut: 0.002,
      takeGroup: groupId, takeNo: 0, isComp: true, compActive: true, takeName: `拼接・${best.takeName || best.name}`,
    };
    track.clips.push(nc);
    n++;
  }
  return n;
}

// 在播放頭把某個 group 的選用 take 往後／往前切換（手動 comp）：把該 group 原 take 在該點切開，
// 前半沿用目前選用、後半切到相鄰 take；新 take 先以 slice 片段方式保留。
export function cycleTakeAt(track, groupId, pos, dir = 1) {
  const takes = takeClips(track, groupId).filter(c => !c.isComp);
  if (takes.length < 2) return false;
  if (takes.some(c => Array.isArray(c.notes))) return false;
  const cur = takes.find(c => c.compActive && pos >= c.start && pos < c.start + c.duration);
  if (!cur) return false;
  const idx = takes.indexOf(cur);
  const next = takes[(idx + dir + takes.length) % takes.length];
  const buf = store.buffers.get(next.bufferId);
  if (!buf) return false;
  // 把下一個 take 的 [pos, 結尾] 複製成 comp 片段，並靜音會被它覆蓋的目前 take 後半
  const splitAt = pos;
  for (const c of takes) {
    if (c === cur && c.start < splitAt && c.start + c.duration > splitAt) {
      const right = {
        ...c, id: uid('clip'), start: splitAt, offset: (c.offset || 0) + (splitAt - c.start),
        duration: c.start + c.duration - splitAt, compActive: false, takeGroup: groupId, isComp: false,
      };
      c.duration = splitAt - c.start;
      track.clips.push(right);
    }
  }
  const dur = Math.min(next.start + next.duration, cur.start + cur.duration) - splitAt;
  if (dur <= 0) return false;
  track.clips.push({
    id: uid('clip'), bufferId: next.bufferId, name: `COMP ${next.takeName || next.name}`,
    start: splitAt, offset: (next.offset || 0) + (splitAt - next.start), duration: dur,
    gainDb: next.gainDb || 0, fadeIn: 0.002, fadeOut: 0.002,
    takeGroup: groupId, takeNo: 0, isComp: true, compActive: true, takeName: `拼接・${next.takeName || next.name}`,
  });
  return true;
}

// ---------------- Take Lanes 面板 ----------------
let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openTakePanel(trackId) {
  const track = store.track(trackId);
  if (!track) return;
  if (!groupsOf(track).size) { toast('這一軌還沒有多次錄音（啟動循環錄音後再錄一次就會產生 Take Lanes）', 'warn'); return; }
  closePanel();
  panel = document.createElement('div');
  panel.className = 'take-panel';
  panel.innerHTML = `<div class="take-head"><b>Take Lanes／Comping</b><span>${track.name}</span><button class="tbtn ghost take-x">✕</button></div>
    <div class="take-body"></div>`;
  document.body.appendChild(panel);
  panel.querySelector('.take-x').onclick = closePanel;
  const body = panel.querySelector('.take-body');
  const render = () => {
    const groups = groupsOf(track);
    body.innerHTML = '';
    if (!groups.size) { closePanel(); return; }
    for (const [gid, clips] of groups) {
      const box = document.createElement('div');
      box.className = 'take-group';
      const takes = clips.filter(c => !c.isComp).sort((a, b) => (a.takeNo || 0) - (b.takeNo || 0));
      const comps = clips.filter(c => c.isComp);
      box.innerHTML = `<div class="take-grow-head"><b>Take 群組 ${gid.slice(-5)}</b>
        <span>${takes.length} 個 take${comps.length ? `・${comps.length} 段拼接` : ''}</span></div>`;
      for (const c of takes) {
        const active = c.compActive && !comps.length;
        const row = document.createElement('div');
        row.className = 'take-row' + (active ? ' active' : '');
        row.innerHTML = `<span class="take-name">${(c.takeName || c.name || 'Take').replace(/[<>&]/g, '')}</span>
          <span class="take-meta">${Array.isArray(c.notes) ? `${(c.startBeat).toFixed(2)}–${(c.startBeat + c.lengthBeats).toFixed(2)} 拍` : `${(c.start).toFixed(2)}–${(c.start + c.duration).toFixed(2)} 秒`}</span>
          <button class="tbtn ghost take-use">${active ? '使用中' : '選用'}</button>`;
        row.querySelector('.take-use').onclick = () => {
          store.checkpoint('切換 Take');
          setActiveTake(track, gid, c.id);
          store.changed('structure'); render();
        };
        box.appendChild(row);
      }
      const bar = (60 / store.project.bpm) * store.project.sigNum;
      const tools = document.createElement('div');
      tools.className = 'take-tools';
      tools.innerHTML = `<button class="tbtn ghost take-comp">自動拼接（每小節）</button>
        <button class="tbtn ghost take-comp2">自動拼接（每 0.5 秒）</button>
        <button class="tbtn ghost take-cycle">在播放頭切到下一 take</button>`;
      tools.querySelector('.take-comp').onclick = () => {
        store.checkpoint('自動拼接 Take');
        const n = autoComp(track, gid, bar);
        if (!n) { store.dropUndo(); toast('需要至少 2 個 take 才能拼接', 'warn'); return; }
        store.changed('structure'); toast(`已自動拼接 ${n} 段（每小節挑最佳 take）`); render();
      };
      tools.querySelector('.take-comp2').onclick = () => {
        store.checkpoint('自動拼接 Take');
        const n = autoComp(track, gid, 0.5);
        if (!n) { store.dropUndo(); toast('需要至少 2 個 take 才能拼接', 'warn'); return; }
        store.changed('structure'); toast(`已自動拼接 ${n} 段（每 0.5 秒）`); render();
      };
      tools.querySelector('.take-cycle').onclick = () => {
        store.checkpoint('手動切換 Take');
        const ok = cycleTakeAt(track, gid, window.__daw.engine.currentTime(), 1);
        if (!ok) { store.dropUndo(); toast('播放頭不在任何 take 上', 'warn'); return; }
        store.changed('structure'); toast('已在播放頭切換到下一個 take'); render();
      };
      box.appendChild(tools);
      body.appendChild(box);
    }
  };
  render();
}
