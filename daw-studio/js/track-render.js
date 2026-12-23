// 軌道算圖：凍結（Freeze）與 Bounce in Place（另開一軌）。
// 兩者都用 engine.render({trackIds:[id]}) 在瀏覽器離線算圖，不經過伺服器。
import { store, newTrack } from './state.js';
import { engine } from './engine.js';
import { uid, computePeaks, toast } from './util.js';

const trackEnd = t => (t.clips || []).reduce((m, c) => {
  const s = Array.isArray(c.notes) ? c.startBeat * (60 / store.project.bpm) : c.start;
  const d = Array.isArray(c.notes) ? c.lengthBeats * (60 / store.project.bpm) : c.duration;
  return Math.max(m, s + d);
}, 0);

function busy(text) { store.emit('busy', { text }); }

async function renderTrack(t, label) {
  const end = trackEnd(t);
  if (end <= 0) { toast(`${t.name} 沒有可以算圖的片段`, 'warn'); return null; }
  await engine.ensure();
  busy(`${label}：${t.name}`);
  try {
    return await engine.render({ start: 0, end, trackIds: [t.id], masterFx: false });
  } finally {
    busy('');
  }
}

export async function freezeTrack(trackId) {
  const t = store.track(trackId);
  if (!t) return false;
  if (t.frozen) { toast('這一軌已經凍結', 'warn'); return false; }
  if (!t.clips?.length) { toast('這一軌沒有片段可以凍結', 'warn'); return false; }
  let buf;
  try { buf = await renderTrack(t, '凍結算圖中'); }
  catch (e) { toast('凍結失敗：' + e.message, 'error'); console.error(e); return false; }
  if (!buf) return false;
  store.checkpoint('凍結軌道');
  const bufferId = uid('buf');
  store.buffers.set(bufferId, buf);
  store.bufferMeta.set(bufferId, { name: `${t.name}（凍結）.wav`, peaks: computePeaks(buf) });
  t.frozen = {
    kind: t.kind, clips: structuredClone(t.clips), inserts: structuredClone(t.inserts || []),
    sends: structuredClone(t.sends || [-60, -60]), volumeDb: t.volumeDb, pan: t.pan,
    instrument: t.instrument, transpose: t.transpose, velCurve: t.velCurve, synth: t.synth,
    auto: structuredClone(t.auto || {}), autoMode: t.autoMode,
  };
  t.kind = 'audio';
  t.inserts = [];
  t.sends = [-60, -60];
  t.volumeDb = 0;
  t.pan = 0;
  t.auto = {};
  t.clips = [{
    id: uid('clip'), bufferId, name: `❄ ${t.name}`,
    start: 0, offset: 0, duration: buf.duration, gainDb: 0, fadeIn: 0, fadeOut: 0, frozen: true,
  }];
  delete t.instrument;
  delete t.transpose;
  delete t.velCurve;
  delete t.synth;
  store.changed('structure');
  toast(`已凍結「${t.name}」：${buf.duration.toFixed(1)} 秒（可從軌道選單解凍）`);
  return true;
}

export function unfreezeTrack(trackId) {
  const t = store.track(trackId);
  if (!t || !t.frozen) return false;
  store.checkpoint('解凍軌道');
  const f = t.frozen;
  t.kind = f.kind;
  t.clips = f.clips;
  t.inserts = f.inserts || [];
  t.sends = f.sends || [-60, -60];
  t.volumeDb = f.volumeDb;
  t.pan = f.pan;
  if (f.instrument !== undefined) t.instrument = f.instrument;
  if (f.transpose !== undefined) t.transpose = f.transpose;
  if (f.velCurve !== undefined) t.velCurve = f.velCurve;
  if (f.synth !== undefined) t.synth = f.synth;
  t.auto = f.auto || {};
  if (f.autoMode !== undefined) t.autoMode = f.autoMode;
  delete t.frozen;
  store.changed('structure');
  toast(`已解凍「${t.name}」`);
  return true;
}

export async function bounceTrackInPlace(trackId) {
  const t = store.track(trackId);
  if (!t) return false;
  if (!t.clips?.length) { toast('這一軌沒有片段可以 Bounce', 'warn'); return false; }
  let buf;
  try { buf = await renderTrack(t, 'Bounce 算圖中'); }
  catch (e) { toast('Bounce 失敗：' + e.message, 'error'); console.error(e); return false; }
  if (!buf) return false;
  store.checkpoint('Bounce in Place');
  const bufferId = uid('buf');
  store.buffers.set(bufferId, buf);
  store.bufferMeta.set(bufferId, { name: `${t.name}（Bounce）.wav`, peaks: computePeaks(buf) });
  const idx = store.project.tracks.indexOf(t);
  const nt = newTrack(store.project.tracks.length, 'audio');
  nt.name = `${t.name}（Bounce）`;
  nt.color = t.color;
  nt.volumeDb = 0;
  nt.pan = 0;
  nt.mute = false;
  nt.solo = false;
  nt.clips = [{
    id: uid('clip'), bufferId, name: `Bounce：${t.name}`,
    start: 0, offset: 0, duration: buf.duration, gainDb: 0, fadeIn: 0, fadeOut: 0,
  }];
  store.project.tracks.splice(idx + 1, 0, nt);
  t.mute = true;                         // 保留原軌但不重複發聲；用 Ctrl+Z 可還原
  store.selection.trackId = nt.id;
  store.changed('structure');
  toast(`已 Bounce「${t.name}」到新軌（原軌已靜音，可 Ctrl+Z 還原）`);
  return true;
}
