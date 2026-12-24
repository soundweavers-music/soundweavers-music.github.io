// 編排視窗的座標換算與縮放狀態（速度地圖：格線／對齊都以拍為單位換算成秒）
import { store } from './state.js';
import { beatToSec, secToBeat, tempoAtBeat } from './tempo.js';

export const view = {
  pxPerBeat: 40,
  trackH: 64,
  minPxPerBeat: 4,
  maxPxPerBeat: 640,
};

// 某一拍的速度（秒／拍）；沒給 beat 時用起始速度（等於舊版 60 / bpm）
export const beatSec = (beat = 0) => 60 / tempoAtBeat(store.project, beat);
export const pxPerSec = () => view.pxPerBeat / beatSec(0);
export const secToPx = s => s * pxPerSec();
export const pxToSec = px => px / pxPerSec();

// 依縮放決定格線單位（秒，以起點速度換算；需要精確位置時用 tempo.beatToSec）
export function gridStep() {
  const b = beatSec(0);
  const p = view.pxPerBeat;
  if (p >= 160) return b / 4;
  if (p >= 70) return b / 2;
  if (p >= 18) return b;
  return b * store.project.sigNum;
}

// 對齊格線：先換成拍、吸附到整拍/半拍/四分之一拍，再換回秒（速度變化時格線仍貼著拍）
export function snap(sec, force = false) {
  if (!store.project.snap && !force) return sec;
  const p = store.project, ppx = view.pxPerBeat;
  const gridBeats = ppx >= 160 ? 0.25 : ppx >= 70 ? 0.5 : ppx >= 18 ? 1 : p.sigNum;
  const beat = secToBeat(p, sec);
  const q = Math.round(beat / gridBeats) * gridBeats;
  return Math.max(0, beatToSec(p, q));
}

export function setZoom(pxPerBeat) {
  view.pxPerBeat = Math.min(view.maxPxPerBeat, Math.max(view.minPxPerBeat, pxPerBeat));
  store.emit('zoom', {});
}
