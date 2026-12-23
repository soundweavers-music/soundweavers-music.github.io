// 片段進階編輯的純運算：淡入淡出曲線、交叉淡變、鎖定／群組、Ripple 刪除、微調。
// 不碰 DOM，方便在 _procheck.html 直接測。
import { isMidiClip, clipStart, clipDur, setClipStart } from './state.js';

export const FADE_CURVES = ['linear', 'equalPower', 'sCurve'];
export const FADE_CURVE_LABELS = { linear: '線性', equalPower: '等功率', sCurve: 'S 曲線' };
const FADE_CURVE_DESC = { linear: '直線', equalPower: '等功率（交叉淡變常用，兩片相加能量不變）', sCurve: 'S 曲線（頭尾較平順）' };

export function fadeCurveLabel(c) { return FADE_CURVE_LABELS[c] || FADE_CURVE_LABELS.linear; }
export function fadeCurveDesc(c) { return FADE_CURVE_DESC[c] || FADE_CURVE_DESC.linear; }

/** 淡化曲線在 0..1 的值。x=0 是淡化起點、x=1 是淡化終點。 */
export function fadeGain(curve, x) {
  const t = Math.max(0, Math.min(1, Number(x) || 0));
  if (curve === 'equalPower') return Math.sin(t * Math.PI / 2);
  if (curve === 'sCurve') return t * t * (3 - 2 * t);
  return t;
}

/** 片段內相對時間 rel 秒的淡入淡出係數（0..1）。片段外的時間回傳 0。 */
export function fadeEnv(clip, rel) {
  if (!clip || rel < 0 || rel > (clip.duration || 0)) return 0;
  const fi = Math.max(0, clip.fadeIn || 0);
  const fo = Math.max(0, clip.fadeOut || 0);
  const curve = clip.fadeCurve || 'linear';
  let k = 1;
  if (fi > 0 && rel < fi) k = Math.min(k, fadeGain(curve, rel / fi));
  if (fo > 0 && rel > clip.duration - fo) k = Math.min(k, fadeGain(curve, (clip.duration - rel) / fo));
  return Math.max(0, Math.min(1, k));
}

export function cycleFadeCurve(curve, dir = 1) {
  const i = Math.max(0, FADE_CURVES.indexOf(curve || 'linear'));
  return FADE_CURVES[(i + dir + FADE_CURVES.length) % FADE_CURVES.length];
}

export function isLocked(clip) { return !!(clip && clip.locked); }
export function clipGroup(clip) { return clip && clip.group ? clip.group : null; }

/** 同一群組在所有軌道上的片段 id（用於點一個片段就選取整組）。 */
export function clipIdsInGroup(project, groupId) {
  const ids = [];
  if (!groupId || !project) return ids;
  for (const t of project.tracks || []) for (const c of t.clips || []) if (c.group === groupId) ids.push(c.id);
  return ids;
}

/** 找同一軌上與 clip 有時間重疊的最近鄰居（dir=1 下一個、dir=-1 上一個）。 */
export function findOverlapNeighbor(track, clip, dir = 1) {
  if (!track || !clip) return null;
  const s = clipStart(clip), e = s + clipDur(clip);
  let best = null, bestScore = Infinity;
  for (const c of track.clips || []) {
    if (c === clip || isMidiClip(c) || isMidiClip(clip)) continue;
    const cs = clipStart(c), ce = cs + clipDur(c);
    const overlap = Math.min(e, ce) - Math.max(s, cs);
    if (overlap <= 1e-4) continue;
    if (dir > 0 && cs > s + 1e-6) {
      const score = cs - s;
      if (score < bestScore) { best = c; bestScore = score; }
    } else if (dir < 0 && cs < s - 1e-6) {
      const score = s - cs;
      if (score < bestScore) { best = c; bestScore = score; }
    }
  }
  return best;
}

/** 把兩個重疊的音訊片段設成等功率交叉淡變；回傳實際淡變秒數（0 = 沒有重疊）。 */
export function crossfadePair(left, right) {
  if (!left || !right || left === right || isMidiClip(left) || isMidiClip(right)) return 0;
  const ls = clipStart(left), le = ls + clipDur(left);
  const rs = clipStart(right), re = rs + clipDur(right);
  const overlap = Math.min(le, re) - Math.max(ls, rs);
  if (!(overlap > 1e-4)) return 0;
  const leftMax = Math.max(0, clipDur(left) - (left.fadeIn || 0));
  const rightMax = Math.max(0, clipDur(right) - (right.fadeOut || 0));
  const f = Math.min(overlap, leftMax, rightMax);
  if (!(f > 1e-4)) return 0;
  left.fadeOut = Math.round(f * 1000) / 1000;
  right.fadeIn = Math.round(f * 1000) / 1000;
  left.fadeCurve = 'equalPower';
  right.fadeCurve = 'equalPower';
  return left.fadeOut;
}

/** 對選取片段與指定方向的鄰居做交叉淡變；回傳成功設定的片段數。 */
export function crossfadeSelectedWithNeighbor(project, ids, dir = 1) {
  let n = 0;
  for (const t of project.tracks || []) {
    for (const c of t.clips || []) {
      if (!ids.has(c.id) || isLocked(c) || isMidiClip(c)) continue;
      const nb = findOverlapNeighbor(t, c, dir);
      if (!nb || isLocked(nb)) continue;
      const [left, right] = dir > 0 ? [c, nb] : [nb, c];
      if (crossfadePair(left, right) > 0) n++;
    }
  }
  return n;
}

function mergeIntervals(list) {
  const a = list.slice().sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [s, e] of a) {
    if (!out.length || s > out[out.length - 1][1] + 1e-9) out.push([s, e]);
    else out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
  }
  return out;
}

/**
 * Ripple 刪除：移除選取片段，並把後面的所有片段（含其他軌）往前補齊空出來的時間。
 * 鎖定的片段不刪、也不移動；回傳 { removed, shifted, locked }。
 */
export function rippleDelete(project, ids, opts = {}) {
  const sel = ids instanceof Set ? ids : new Set(ids || []);
  const removed = [];
  let locked = 0;
  for (const t of project.tracks || []) {
    for (const c of t.clips || []) {
      if (!sel.has(c.id)) continue;
      if (isLocked(c)) { locked++; continue; }
      const s = clipStart(c);
      removed.push({ s, e: s + clipDur(c), c, track: t });
    }
  }
  if (!removed.length) return { removed: 0, shifted: 0, locked };
  const gaps = mergeIntervals(removed.map(r => [r.s, r.e]));
  const removedSet = new Set(removed.map(r => r.c));
  const removedTracks = new Set(removed.map(r => r.track));
  let shifted = 0;
  for (const t of project.tracks || []) {
    t.clips = (t.clips || []).filter(c => !removedSet.has(c));
    if (opts.scope === 'track' && !removedTracks.has(t)) continue;
    for (const c of t.clips) {
      if (isLocked(c)) continue;
      const s = clipStart(c);
      let shift = 0;
      for (const [a, b] of gaps) {
        if (b <= s + 1e-9) shift += b - a;
        else if (a < s) shift += s - a;
        else break;
      }
      if (shift > 1e-9) {
        setClipStart(c, Math.max(0, s - shift));
        shifted++;
      }
    }
  }
  return { removed: removed.length, shifted, locked };
}

/** 片段邊界微調：把多個片段依 delta 秒移動（鎖定的不動），不低於 0。 */
export function nudgeClips(clips, deltaSec) {
  let n = 0;
  for (const c of clips || []) {
    if (isLocked(c)) continue;
    setClipStart(c, Math.max(0, clipStart(c) + deltaSec));
    n++;
  }
  return n;
}

/** 設定淡入淡出曲線；鎖定片段略過。回傳變更數。 */
export function setFadeCurve(clips, curve) {
  if (!FADE_CURVES.includes(curve)) return 0;
  let n = 0;
  for (const c of clips || []) {
    if (isLocked(c) || isMidiClip(c)) continue;
    c.fadeCurve = curve;
    n++;
  }
  return n;
}
