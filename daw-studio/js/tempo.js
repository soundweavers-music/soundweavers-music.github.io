// 速度地圖（Tempo Map）：多段速度變化，把「拍」與「秒」互相換算。
// 專案仍以秒作為時間軸座標（音訊片段固定在秒上），MIDI 片段以拍儲存，
// 透過這支模組換算成秒，所以速度變化會即時影響 MIDI 音符、節拍器、小節尺規與輸出。
// 這個模組不 import 任何東西，方便 state.js／engine.js／view.js 共用而不會循環引用。

export const TEMPO_MIN = 30;
export const TEMPO_MAX = 300;

const clampBpm = b => Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, Number.isFinite(+b) ? +b : 120));
const round6 = x => Math.round(x * 1e6) / 1e6;

// 回傳整理過、依 beat 排序的速度地圖（一定有一段 beat 0）
export function tempoMapOf(project) {
  const p = project || {};
  const base = clampBpm(p.bpm ?? 120);
  const raw = Array.isArray(p.tempoMap) ? p.tempoMap : [];
  let entries = [];
  for (const e of raw) {
    if (!e || !Number.isFinite(Number(e.beat)) || !Number.isFinite(Number(e.bpm))) continue;
    const beat = Math.max(0, round6(Number(e.beat)));
    const bpm = round6(clampBpm(Number(e.bpm)));
    const prev = entries.find(x => Math.abs(x.beat - beat) < 1e-6);
    if (prev) prev.bpm = bpm; else entries.push({ beat, bpm });
  }
  entries.sort((a, b) => a.beat - b.beat);
  if (!entries.length || entries[0].beat > 1e-6) entries.unshift({ beat: 0, bpm: base });
  else entries[0].beat = 0;
  return entries;
}

export function hasTempoMap(project) {
  return tempoMapOf(project).length > 1;
}

export function tempoAtBeat(project, beat) {
  const map = tempoMapOf(project);
  const b = Math.max(0, Number(beat) || 0);
  let hit = map[0];
  for (const e of map) {
    if (e.beat <= b + 1e-9) hit = e; else break;
  }
  return hit.bpm;
}

export function tempoAtSec(project, sec) {
  return tempoAtBeat(project, secToBeat(project, sec));
}

export function spbAt(project, beat = 0) {
  return 60 / tempoAtBeat(project, beat);
}

// 拍 → 秒（以 beat 0 = 0 秒起算，逐段積分）
export function beatToSec(project, beat) {
  const map = tempoMapOf(project);
  const b = Number(beat) || 0;
  if (b <= 0) return b * 60 / map[0].bpm;
  let sec = 0;
  for (let i = 0; i < map.length; i++) {
    const sb = map[i].beat, bpm = map[i].bpm;
    const nb = i + 1 < map.length ? map[i + 1].beat : Infinity;
    if (b <= nb + 1e-9) return sec + (b - sb) * 60 / bpm;
    sec += (nb - sb) * 60 / bpm;
  }
  return sec;
}

// 秒 → 拍（beatToSec 的反函數）
export function secToBeat(project, sec) {
  const map = tempoMapOf(project);
  const s = Number(sec) || 0;
  if (s <= 0) return s * map[0].bpm / 60;
  let consumed = 0;
  for (let i = 0; i < map.length; i++) {
    const sb = map[i].beat, bpm = map[i].bpm;
    const nb = i + 1 < map.length ? map[i + 1].beat : Infinity;
    if (nb === Infinity) return sb + (s - consumed) * bpm / 60;
    const seg = (nb - sb) * 60 / bpm;
    if (s <= consumed + seg + 1e-9) return sb + (s - consumed) * bpm / 60;
    consumed += seg;
  }
  return 0;
}

// 下一個整拍在幾秒（節拍器用；正好在整拍上時回傳同一秒）
export function nextBeatSec(project, sec) {
  const b = secToBeat(project, sec);
  const nb = Math.max(0, Math.ceil(b - 1e-7));
  return beatToSec(project, nb);
}

// 設定 / 修改速度變化；beat = 0 代表起始速度，同時同步 project.bpm
export function setTempoChange(project, beat, bpm) {
  const map = tempoMapOf(project);
  const b = Math.max(0, round6(Number(beat) || 0));
  const v = round6(clampBpm(bpm));
  if (b < 1e-6) {
    project.bpm = v;
    map[0] = { beat: 0, bpm: v };
  } else {
    const hit = map.find(x => Math.abs(x.beat - b) < 1e-6);
    if (hit) hit.bpm = v;
    else map.push({ beat: b, bpm: v });
    map.sort((a, c) => a.beat - c.beat);
    // 跟上一段速度相同就等於沒變化，移除
    const prev = map.filter(x => x.beat < b - 1e-6).pop();
    if (prev && Math.abs(prev.bpm - v) < 1e-9) {
      project.tempoMap = map.filter(x => Math.abs(x.beat - b) >= 1e-6);
      project.bpm = project.tempoMap[0]?.bpm ?? project.bpm;
      return project.tempoMap;
    }
  }
  project.tempoMap = map;
  project.bpm = map[0].bpm;
  return map;
}

export function removeTempoChange(project, beat) {
  const b = round6(Number(beat) || 0);
  if (b < 1e-6) return false;   // 起始速度請直接改 BPM
  const map = tempoMapOf(project).filter(x => Math.abs(x.beat - b) > 1e-6);
  project.tempoMap = map.length ? map : [{ beat: 0, bpm: project.bpm || 120 }];
  project.bpm = project.tempoMap[0].bpm;
  return true;
}

export function clearTempoMap(project) {
  project.tempoMap = [{ beat: 0, bpm: clampBpm(project.bpm ?? 120) }];
  project.bpm = project.tempoMap[0].bpm;
  return project.tempoMap;
}

// 只修改起始速度（保留後面的速度變化）；單一速度時等同舊版行為
export function setBaseBpm(project, bpm) {
  const v = round6(clampBpm(bpm));
  const map = tempoMapOf(project);
  map[0] = { beat: 0, bpm: v };
  project.tempoMap = map;
  project.bpm = v;
  return map;
}

// Standard MIDI File 的 tempo meta events（tick/usq）→ 速度地圖
export function tempoMapFromMidi(tempos, ppq = 480, fallbackBpm = 120) {
  const list = (tempos || [])
    .filter(t => t && Number.isFinite(t.tick) && t.uspq > 0)
    .map(t => ({ beat: round6(t.tick / ppq), bpm: round6(60000000 / t.uspq) }))
    .sort((a, b) => a.beat - b.beat);
  if (!list.length) return [{ beat: 0, bpm: clampBpm(fallbackBpm) }];
  const map = [];
  for (const e of list) {
    const bpm = clampBpm(e.bpm);
    const prev = map.find(x => Math.abs(x.beat - e.beat) < 1e-6);
    if (prev) prev.bpm = bpm;
    else map.push({ beat: Math.max(0, e.beat), bpm });
  }
  if (map[0].beat > 1e-6) map.unshift({ beat: 0, bpm: clampBpm(fallbackBpm) });
  return map;
}

// 速度地圖 → writeMidi 用的 tempo meta events
export function tempoMapToMidi(project, ppq = 480) {
  return tempoMapOf(project).map(e => ({
    tick: Math.max(0, Math.round(e.beat * ppq)),
    uspq: Math.max(1, Math.round(60000000 / clampBpm(e.bpm))),
  }));
}

// 秒 → 小節／拍（依目前拍號；分母固定 4，與全站一致）
export function barBeatAtSec(project, sec, sigNum = project?.sigNum || 4) {
  const beats = Math.max(0, secToBeat(project, sec));
  const bar = Math.floor(beats / sigNum);
  const inBar = beats - bar * sigNum;
  return { bar, beat: Math.floor(inBar), frac: inBar - Math.floor(inBar), beats };
}
