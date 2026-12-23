// 版本快照：把整個專案 JSON 存在 localStorage，可命名、還原、刪除。
// 音訊緩衝不在快照裡：還原時用目前瀏覽器仍保有的 buffers（同一次工作階段或 IndexedDB 暫存）。
const KEY = 'daw.versionSnapshots.v1';
const MAX = 12;

function storageOr(storage) {
  try { return storage || globalThis.localStorage; } catch (_) { return null; }
}

export function loadVersionSnapshots(storage) {
  const s = storageOr(storage);
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(x => x && x.id && x.project && Array.isArray(x.project.tracks)) : [];
  } catch (_) { return []; }
}

function writeAll(list, storage) {
  const s = storageOr(storage);
  if (!s) throw new Error('這個環境沒有 localStorage');
  s.setItem(KEY, JSON.stringify(list));
}

export function saveVersionSnapshot(project, name = '', storage) {
  if (!project || !Array.isArray(project.tracks)) throw new Error('沒有可儲存的專案');
  const list = loadVersionSnapshots(storage);
  const at = Date.now();
  const snap = {
    id: `ver_${at.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: String(name || '').trim() || `${project.name || '專案'} ${new Date(at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`,
    at,
    project: JSON.parse(JSON.stringify(project)),
  };
  list.unshift(snap);
  while (list.length > MAX) list.pop();
  writeAll(list, storage);
  return snap;
}

export function deleteVersionSnapshot(id, storage) {
  const list = loadVersionSnapshots(storage);
  const next = list.filter(x => x.id !== id);
  if (next.length === list.length) return false;
  writeAll(next, storage);
  return true;
}

export function getVersionSnapshot(id, storage) {
  return loadVersionSnapshots(storage).find(x => x.id === id) || null;
}

/** 還原時檢查缺少哪些音訊 buffer（沒有對應 buffer 的片段會無聲，但資料仍保留）。 */
export function missingBufferIds(project, buffers) {
  const out = [];
  const have = id => (buffers instanceof Map ? buffers.has(id) : !!(buffers && buffers[id]));
  for (const t of project?.tracks || []) for (const c of t.clips || []) {
    if (c.bufferId && !have(c.bufferId) && !out.includes(c.bufferId)) out.push(c.bufferId);
  }
  return out;
}
