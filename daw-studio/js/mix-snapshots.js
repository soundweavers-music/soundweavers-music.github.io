// 混音快照與全域 A/B 比對：只保存「混音相關」設定，不動片段與軌道結構。
// 快照包含：每軌音量／聲像／靜音／獨奏／插入效果器／Send／自動化，Bus、Master 插入與母帶設定。
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export const MIX_FIELDS = ['volumeDb', 'pan', 'mute', 'solo', 'inserts', 'sends', 'auto'];

export function captureMixSnapshot(project, name = '') {
  if (!project) throw new Error('captureMixSnapshot requires a project');
  return {
    v: 1,
    name: String(name || ''),
    at: Date.now(),
    masterDb: Number.isFinite(project.masterDb) ? project.masterDb : 0,
    masterInserts: clone(project.masterInserts || []),
    mastering: clone(project.mastering || null),
    buses: clone(project.buses || []),
    tracks: (project.tracks || []).map(t => ({
      id: t.id,
      volumeDb: Number.isFinite(t.volumeDb) ? t.volumeDb : 0,
      pan: Number.isFinite(t.pan) ? t.pan : 0,
      mute: !!t.mute,
      solo: !!t.solo,
      inserts: clone(t.inserts || []),
      sends: clone(t.sends || [-60, -60]),
      auto: clone(t.auto || {}),
      autoMode: t.autoMode || 'read',
    })),
  };
}

export function validateMixSnapshot(snap) {
  if (!snap || typeof snap !== 'object' || !Array.isArray(snap.tracks)) return false;
  if (snap.v !== undefined && snap.v !== 1) return false;
  return snap.tracks.every(t => t && typeof t.id === 'string');
}

/** 把快照套回目前專案；片段、軌道名稱、顏色與順序不變。回傳 { tracks, missing }。 */
export function applyMixSnapshot(project, snap) {
  if (!project || !validateMixSnapshot(snap)) return { tracks: 0, missing: 0, ok: false };
  if (Number.isFinite(snap.masterDb)) project.masterDb = snap.masterDb;
  if (Array.isArray(snap.masterInserts)) project.masterInserts = clone(snap.masterInserts);
  if (snap.mastering && typeof snap.mastering === 'object') project.mastering = clone(snap.mastering);
  if (Array.isArray(snap.buses)) project.buses = clone(snap.buses);
  const byId = new Map((project.tracks || []).map(t => [t.id, t]));
  let tracks = 0, missing = 0;
  for (const src of snap.tracks) {
    const t = byId.get(src.id);
    if (!t) { missing++; continue; }
    for (const k of MIX_FIELDS) {
      if (src[k] !== undefined) t[k] = clone(src[k]);
    }
    if (src.autoMode !== undefined) t.autoMode = src.autoMode;
    tracks++;
  }
  return { tracks, missing, ok: true };
}

export function summarizeMixSnapshot(snap) {
  if (!validateMixSnapshot(snap)) return '（無效的快照）';
  const solos = snap.tracks.filter(t => t.solo).length;
  const muted = snap.tracks.filter(t => t.mute).length;
  return `${snap.tracks.length} 軌・${muted} 靜音・${solos} 獨奏`;
}

export function saveNamedMixSnapshot(project, name) {
  if (!Array.isArray(project.mixSnapshots)) project.mixSnapshots = [];
  const snap = captureMixSnapshot(project, name || `快照 ${project.mixSnapshots.length + 1}`);
  snap.id = `mix_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  project.mixSnapshots.push(snap);
  if (project.mixSnapshots.length > 24) project.mixSnapshots.shift();
  return snap;
}

export function deleteNamedMixSnapshot(project, id) {
  if (!Array.isArray(project.mixSnapshots)) return false;
  const i = project.mixSnapshots.findIndex(s => s.id === id);
  if (i < 0) return false;
  project.mixSnapshots.splice(i, 1);
  return true;
}

export function captureAB(project, slot) {
  if (slot !== 'A' && slot !== 'B') return null;
  if (!project.abCompare || typeof project.abCompare !== 'object') project.abCompare = { active: slot, A: null, B: null };
  const snap = captureMixSnapshot(project, slot);
  project.abCompare[slot] = snap;
  project.abCompare.active = slot;
  return snap;
}

export function recallAB(project, slot) {
  if (slot !== 'A' && slot !== 'B') return false;
  const ab = project.abCompare;
  const snap = ab && ab[slot];
  if (!validateMixSnapshot(snap)) return false;
  applyMixSnapshot(project, snap);
  ab.active = slot;
  return true;
}

/** 切換到另一個 A/B 槽；另一個槽還沒存過就回傳 null。 */
export function toggleAB(project) {
  const ab = project.abCompare;
  if (!ab) return null;
  const next = ab.active === 'A' ? 'B' : 'A';
  if (!validateMixSnapshot(ab[next])) return null;
  return recallAB(project, next) ? next : null;
}

export function abStatus(project) {
  const ab = project?.abCompare;
  if (!ab) return { active: null, hasA: false, hasB: false };
  return { active: ab.active || null, hasA: validateMixSnapshot(ab.A), hasB: validateMixSnapshot(ab.B) };
}
