// 虛擬鋼琴視窗：沒有 MIDI 鍵盤也能用滑鼠、觸控或電腦鍵盤彈奏選取的 MIDI 軌。
// 聲音直接走 engine.noteOn／noteOff（會經過該軌的音量、聲像、插入效果器、Send 與母帶），
// 所以聽到的就是目前軌道的音色。
import { store } from './state.js';
import { engine } from './engine.js';
import { t } from './i18n.js';
import { toast } from './util.js';

const $ = id => document.getElementById(id);
const KEYS = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16 };
const N_KEYS = 25;                       // C3–C5，2 個八度
const isBlack = m => [1, 3, 6, 8, 10].includes(m % 12);
const KEY_REV = Object.fromEntries(Object.entries(KEYS).map(([k, off]) => [off, k.toUpperCase()]));

let panel = null;
let trackId = null;
let octLo = 48;
let baseVel = 100;
let sustain = false;
const held = new Map();                  // midi -> { ptrs:Set, deferred }
const ptrMidi = new Map();               // pointerId -> midi

function midiTracks() {
  return store.project.tracks.filter(t => t.kind === 'midi');
}

function ensureTrack() {
  let t = store.track(trackId);
  if (t && t.kind === 'midi') return t;
  const sel = store.track(store.selection.trackId);
  t = sel && sel.kind === 'midi' ? sel : midiTracks()[0];
  if (!t) t = store.addTrack('midi');
  trackId = t ? t.id : null;
  return t;
}

function updateKeys() {
  if (!panel) return;
  const box = panel.querySelector('.vp-kb-in');
  const whites = [];
  for (let m = octLo; m < octLo + N_KEYS; m++) if (!isBlack(m)) whites.push(m);
  const W = 100 / whites.length;
  let html = '';
  whites.forEach((m, i) => {
    const kl = KEY_REV[m - octLo] || '';
    html += `<div class="vp-key vp-w" data-m="${m}" style="left:${i * W}%;width:${W}%">`
      + `${m % 12 === 0 ? `<span class="vp-note">C${m / 12 - 1}</span>` : ''}`
      + `${kl ? `<kbd class="vp-k">${kl}</kbd>` : ''}</div>`;
  });
  for (let m = octLo; m < octLo + N_KEYS; m++) {
    if (!isBlack(m)) continue;
    const i = whites.indexOf(m - 1);
    html += `<div class="vp-key vp-b" data-m="${m}" style="left:${(i + 1) * W - W * 0.30}%;width:${W * 0.60}%"></div>`;
  }
  box.innerHTML = html;
  for (const m of held.keys()) box.querySelector(`[data-m="${m}"]`)?.classList.add('on');
  const r = panel.querySelector('.vp-range');
  if (r) r.textContent = `C${octLo / 12 - 1}–C${(octLo + N_KEYS - 1) / 12 - 1}`;
  const ob = panel.querySelector('.vp-oct-down'), ou = panel.querySelector('.vp-oct-up');
  if (ob) ob.disabled = octLo <= 12;
  if (ou) ou.disabled = octLo >= 84;
}

function refreshTracks() {
  if (!panel) return;
  const t = ensureTrack();
  const sel = panel.querySelector('.vp-track');
  if (!sel) return;
  const list = midiTracks();
  sel.innerHTML = list.map(x => `<option value="${x.id}">${(x.name || 'MIDI').replace(/[<>&]/g, '')}</option>`).join('');
  if (t) sel.value = t.id;
}

function activeVelocity(el, e) {
  const r = el.getBoundingClientRect();
  const y = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
  return Math.max(1, Math.min(127, Math.round(baseVel * (0.6 + 0.4 * y))));
}

async function press(midi, vel, source) {
  if (!trackId) ensureTrack();
  if (!trackId) { toast(t('請先新增一條 MIDI 軌'), 'warn'); return; }
  midi = Math.max(0, Math.min(127, midi));
  let h = held.get(midi);
  if (h) { h.ptrs.add(source); return; }
  h = { ptrs: new Set([source]), deferred: false };
  held.set(midi, h);
  panel?.querySelector(`.vp-key[data-m="${midi}"]`)?.classList.add('on');
  try { await engine.noteOn(trackId, midi, Math.max(1, Math.min(127, Math.round(vel)))); } catch (_) { /* noop */ }
}

function release(midi, source = null) {
  const h = held.get(midi);
  if (!h) return;
  if (source != null) {
    h.ptrs.delete(source);
    if (h.ptrs.size) return;
  }
  if (sustain) { h.deferred = true; return; }
  h.deferred = false;
  engine.noteOff(trackId, midi);
  held.delete(midi);
  panel?.querySelector(`.vp-key[data-m="${midi}"]`)?.classList.remove('on');
}

function releaseDeferred() {
  for (const [midi, h] of [...held]) {
    if (!h.deferred) continue;
    engine.noteOff(trackId, midi);
    held.delete(midi);
    panel?.querySelector(`.vp-key[data-m="${midi}"]`)?.classList.remove('on');
  }
}

function allOff() {
  for (const [midi] of [...held]) engine.noteOff(trackId, midi);
  held.clear();
  ptrMidi.clear();
  panel?.querySelectorAll('.vp-key.on').forEach(k => k.classList.remove('on'));
}

function setSustain(on) {
  sustain = on == null ? !sustain : !!on;
  const b = panel?.querySelector('.vp-sus');
  if (b) { b.classList.toggle('on', sustain); b.setAttribute('aria-pressed', String(sustain)); }
  if (!sustain) releaseDeferred();
}

function shiftOct(d) {
  allOff();
  octLo = Math.max(12, Math.min(84, octLo + d * 12));
  updateKeys();
}

function isTypingTarget(t) {
  if (!t || !t.tagName) return false;
  return t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
}

function onKeyDown(e) {
  if (!panel) return;
  if (e.key === 'Escape') {
    e.preventDefault(); e.stopImmediatePropagation();
    closeVirtualPiano();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
  const k = e.key.toLowerCase();
  if (k === 'z' || k === 'x') {
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) shiftOct(k === 'z' ? -1 : 1);
    return;
  }
  if (k === ' ' || e.code === 'Space') {
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) setSustain();
    return;
  }
  if (!(k in KEYS)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.repeat) return;
  press(octLo + KEYS[k], baseVel, 'k:' + k);
}

function onKeyUp(e) {
  if (!panel) return;
  if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
  const k = e.key.toLowerCase();
  if (!(k in KEYS)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  release(octLo + KEYS[k], 'k:' + k);
}

function bindPanel() {
  const head = panel.querySelector('.vp-head');
  const kb = panel.querySelector('.vp-kb');

  panel.querySelector('.vp-close').onclick = () => closeVirtualPiano();
  panel.querySelector('.vp-track').onchange = e => {
    allOff();
    trackId = e.target.value;
    store.selection.trackId = trackId;
    store.emit('select', {});
  };
  const vel = panel.querySelector('.vp-vel');
  const velOut = panel.querySelector('.vp-velv');
  vel.oninput = () => { baseVel = Number(vel.value) || 100; velOut.textContent = String(baseVel); };
  panel.querySelector('.vp-oct-down').onclick = () => shiftOct(-1);
  panel.querySelector('.vp-oct-up').onclick = () => shiftOct(1);
  panel.querySelector('.vp-sus').onclick = e => { setSustain(); e.currentTarget.blur(); };
  panel.querySelector('.vp-alloff').onclick = () => { setSustain(false); allOff(); };

  kb.addEventListener('pointerdown', e => {
    const k = e.target.closest('.vp-key');
    if (!k) return;
    e.preventDefault();
    const midi = Number(k.dataset.m);
    const src = 'p:' + e.pointerId;
    ptrMidi.set(e.pointerId, midi);
    press(midi, activeVelocity(k, e), src);
  });
  kb.addEventListener('pointermove', e => {
    if (!ptrMidi.has(e.pointerId)) return;
    e.preventDefault();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const k = el && el.closest && el.closest('.vp-key');
    if (!k || !kb.contains(k)) return;
    const midi = Number(k.dataset.m);
    const old = ptrMidi.get(e.pointerId);
    if (midi === old) return;
    const src = 'p:' + e.pointerId;
    release(old, src);
    ptrMidi.set(e.pointerId, midi);
    press(midi, activeVelocity(k, e), src);
  });
  const endPointer = e => {
    if (!ptrMidi.has(e.pointerId)) return;
    const midi = ptrMidi.get(e.pointerId);
    ptrMidi.delete(e.pointerId);
    release(midi, 'p:' + e.pointerId);
  };
  kb.addEventListener('pointerup', endPointer);
  kb.addEventListener('pointercancel', endPointer);
  kb.addEventListener('lostpointercapture', endPointer);

  // 桌機：拖曳標題列可以移動視窗
  let drag = null;
  head.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || e.target.closest('button,select,input')) return;
    const r = panel.getBoundingClientRect();
    panel.style.left = r.left + 'px';
    panel.style.top = r.top + 'px';
    panel.style.bottom = 'auto';
    panel.style.transform = 'none';
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    e.preventDefault();
  });
  window.addEventListener('pointermove', onDragMove);
  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const w = panel.offsetWidth, h = panel.offsetHeight;
    panel.style.left = Math.max(4, Math.min(innerWidth - w - 4, e.clientX - drag.dx)) + 'px';
    panel.style.top = Math.max(4, Math.min(innerHeight - h - 4, e.clientY - drag.dy)) + 'px';
  }
  window.addEventListener('pointerup', onDragEnd);
  function onDragEnd(e) { if (drag && e.pointerId === drag.id) drag = null; }
  panel._cleanupDrag = () => {
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
  };
}

export function openVirtualPiano(force = true) {
  if (panel) { if (force) return; closeVirtualPiano(); return; }
  const tr = ensureTrack();
  if (!tr) { toast(t('請先新增一條 MIDI 軌'), 'warn'); return; }
  trackId = tr.id;
  panel = document.createElement('section');
  panel.className = 'vp-panel';
  panel.id = 'vpPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '虛擬鋼琴視窗');
  panel.innerHTML = `
    <div class="vp-head">
      <b>虛擬鋼琴</b><span class="vp-sub">沒有 MIDI 鍵盤也能用滑鼠、觸控或電腦鍵盤彈奏</span>
      <button type="button" class="tbtn ghost vp-close" aria-label="關閉虛擬鋼琴">✕</button>
    </div>
    <div class="vp-bar">
      <label class="vp-field">軌道 <select class="vp-track" aria-label="選擇要彈奏的 MIDI 軌"></select></label>
      <label class="vp-field">力度 <input type="range" class="vp-vel" min="20" max="127" step="1" value="${baseVel}" aria-label="力度"><output class="vp-velv">${baseVel}</output></label>
      <button type="button" class="tbtn ghost vp-oct-down" aria-label="降低八度">− 八度</button>
      <span class="vp-range">C3–C5</span>
      <button type="button" class="tbtn ghost vp-oct-up" aria-label="提高八度">＋ 八度</button>
      <button type="button" class="tbtn ghost vp-sus" aria-pressed="false" title="延音（Space）：手放開後聲音繼續留著">延音</button>
      <button type="button" class="tbtn ghost vp-alloff">全部放開</button>
    </div>
    <div class="vp-kb" aria-label="虛擬鋼琴鍵盤"><div class="vp-kb-in"></div></div>
    <p class="vp-hint">點琴鍵越下方越大聲；電腦鍵盤 A–; 白鍵、W E T Y U O P 黑鍵、Z／X 換八度、Space 延音開關。沒有 MIDI 鍵盤也能直接彈目前 MIDI 軌的音色。</p>`;
  document.body.appendChild(panel);
  document.body.classList.add('vp-open');
  bindPanel();
  refreshTracks();
  setSustain(sustain);
  updateKeys();
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  $('btnVPiano')?.classList.add('on');
  return panel;
}

export function closeVirtualPiano() {
  if (!panel) return;
  setSustain(false);
  allOff();
  panel._cleanupDrag?.();
  window.removeEventListener('keydown', onKeyDown, true);
  window.removeEventListener('keyup', onKeyUp, true);
  panel.remove();
  panel = null;
  document.body.classList.remove('vp-open');
  $('btnVPiano')?.classList.remove('on');
}

export function toggleVirtualPiano() {
  if (panel) closeVirtualPiano();
  else openVirtualPiano();
}

export function isVirtualPianoOpen() { return !!panel; }

export function initVirtualPiano() {
  $('btnVPiano')?.addEventListener('click', () => toggleVirtualPiano());
}
