// 手機／平板觸控版面：底部導覽列、檢閱器抽屜、面板底部彈出與雙指縮放編排區。
// 桌機不啟用；以 CSS media（max-width:760px）或粗指標平板（<=1024px）判定。
import { view, setZoom } from './view.js';
import { store } from './state.js';

const MQ = () => window.matchMedia('(max-width: 760px), (pointer: coarse) and (max-width: 1024px)');
let bar = null;
let backdrop = null;
let isMobile = false;

function clickBtn(id) {
  const el = document.getElementById(id);
  if (el) el.click();
}

function closeVP() {
  if (document.getElementById('vpPanel')) window.__daw?.closeVirtualPiano?.();
}

function ensureBar() {
  if (bar) return bar;
  bar = document.createElement('nav');
  bar.className = 'mob-bar';
  bar.setAttribute('aria-label', '手機版工具列');
  bar.innerHTML = `
    <button type="button" class="mob-btn" data-act="home" title="回到開頭">⏮</button>
    <button type="button" class="mob-btn play" data-act="play" title="播放／停止">▶</button>
    <button type="button" class="mob-btn rec" data-act="rec" title="錄音">●</button>
    <button type="button" class="mob-btn" data-act="mixer" title="混音台">混音</button>
    <button type="button" class="mob-btn" data-act="piano" title="鋼琴捲簾">鋼琴</button>
    <button type="button" class="mob-btn" data-act="keys" title="虛擬鋼琴：沒有 MIDI 也能彈">琴鍵</button>
    <button type="button" class="mob-btn" data-act="inspector" title="檢閱器">檢閱</button>
    <button type="button" class="mob-btn" data-act="more" title="設定與更多">更多</button>`;
  document.body.appendChild(bar);
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'home') clickBtn('btnHome');
    else if (act === 'play') clickBtn('btnPlay');
    else if (act === 'rec') clickBtn('btnRec');
    else if (act === 'mixer') { toggleInspector(false); clickBtn('btnMixer'); closeVP(); }
    else if (act === 'piano') { toggleInspector(false); clickBtn('btnPiano'); closeVP(); }
    else if (act === 'keys') { toggleInspector(false); window.__daw?.toggleVirtualPiano?.(); sync(); }
    else if (act === 'inspector') { closeVP(); toggleInspector(); }
    else if (act === 'more') { toggleInspector(false); clickBtn('btnSettings'); closeVP(); }
  });
  // 更新播放／錄音／虛擬鋼琴按鈕狀態
  const sync = () => {
    if (!bar) return;
    const play = bar.querySelector('[data-act=play]');
    const rec = bar.querySelector('[data-act=rec]');
    const keys = bar.querySelector('[data-act=keys]');
    const eng = window.__daw?.engine;
    if (play) play.textContent = eng?.playing ? '⏸' : '▶';
    if (rec) rec.classList.toggle('on', !!document.getElementById('btnRec')?.classList.contains('on'));
    if (keys) keys.classList.toggle('on', !!document.getElementById('vpPanel'));
  };
  setInterval(sync, 350);
  // 共用事件通知（main.js 的 store 也會觸發）
  try { store.on('transport', sync); store.on('record', sync); } catch (_) { /* noop */ }
  return bar;
}

function ensureBackdrop() {
  if (backdrop) return backdrop;
  backdrop = document.createElement('div');
  backdrop.className = 'mob-backdrop';
  backdrop.addEventListener('click', () => { toggleInspector(false); closePanels(); });
  document.body.appendChild(backdrop);
  return backdrop;
}

export function toggleInspector(force) {
  if (!isMobile) return;
  const open = force == null ? !document.body.classList.contains('mob-inspector-open') : !!force;
  document.body.classList.toggle('mob-inspector-open', open);
  if (backdrop) backdrop.classList.toggle('on', open);
}

function closePanels() {
  // 點背景只關閉手機抽屜；浮動面板自己有關閉鈕，不強制移除
  document.body.classList.remove('mob-inspector-open');
  if (backdrop) backdrop.classList.remove('on');
}

// 雙指縮放：在編排視窗用兩指拉近／拉遠改變 pxPerBeat
function setupPinch() {
  const lanes = document.getElementById('lanes');
  if (!lanes || lanes._pinchBound) return;
  lanes._pinchBound = true;
  const pts = new Map();
  let startDist = 0, startPx = 0, anchorSec = 0, anchorX = 0;
  const dist = () => {
    const a = [...pts.values()];
    return a.length >= 2 ? Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) : 0;
  };
  lanes.addEventListener('pointerdown', e => {
    if (!isMobile || e.pointerType === 'mouse') return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      startDist = dist(); startPx = view.pxPerBeat;
      const r = lanes.getBoundingClientRect();
      anchorX = (pts.get([...pts.keys()][0]).x + pts.get([...pts.keys()][1]).x) / 2 - r.left;
      const pxPerSec = view.pxPerBeat / (60 / (store.project.bpm || 120));
      anchorSec = (lanes.scrollLeft + anchorX) / pxPerSec;
    }
  });
  lanes.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && startDist > 0) {
      const d = dist();
      if (d > 0) {
        e.preventDefault();
        const ratio = d / startDist;
        const next = Math.max(view.minPxPerBeat, Math.min(view.maxPxPerBeat, startPx * ratio));
        setZoom(next);
        const pxPerSec = view.pxPerBeat / (60 / (store.project.bpm || 120));
        lanes.scrollLeft = Math.max(0, anchorSec * pxPerSec - anchorX);
      }
    }
  }, { passive: false });
  const end = e => {
    pts.delete(e.pointerId);
    if (pts.size < 2) startDist = 0;
  };
  lanes.addEventListener('pointerup', end);
  lanes.addEventListener('pointercancel', end);
  lanes.addEventListener('pointerleave', end);
}

export function applyMobileLayout(force = null) {
  isMobile = force == null ? MQ().matches : !!force;
  document.body.classList.toggle('daw-mobile', isMobile);
  document.documentElement.classList.toggle('daw-mobile', isMobile);
  if (isMobile) {
    ensureBar(); ensureBackdrop(); setupPinch();
    bar.style.display = 'grid';
  } else {
    if (bar) bar.style.display = 'none';
    if (backdrop) backdrop.classList.remove('on');
    document.body.classList.remove('mob-inspector-open');
  }
  window.dispatchEvent(new Event('resize'));
  return isMobile;
}

export function setupMobileUi() {
  applyMobileLayout();
  try {
    const mq = MQ();
    if (mq.addEventListener) mq.addEventListener('change', () => applyMobileLayout());
    else if (mq.addListener) mq.addListener(() => applyMobileLayout());
  } catch (_) { /* noop */ }
}
