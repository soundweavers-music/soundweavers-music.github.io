// 踏板盤（吉他／貝斯的訊號鏈）：把這一軌的插入效果器畫成一整條踏板，
// 可以任意串接、拖曳換順序，最後接上音箱頭 → 箱體 → 麥克風。
// 真正的處理還是原本的插入效果器（同一份資料），這裡只是把它畫成一條「實體鏈」。
import { store } from './state.js';
import { FX_TYPES, FX_CATS, MAX_INSERTS, newFx, fillFxParams } from './effects.js';
import { openFxPanel } from './fx-ui.js';
import { fxIcon } from './fx-icons.js';
import { showMenuCols } from './menu.js';

let root = null, open = false, current = null, drag = null;

const $ = s => root && root.querySelector(s);

// 踏板的顏色：同一家的「牌子」看起來才像一盤
const PEDAL = {
  amp: '#3a3a3c', cab: '#4a3b2c', fuzz: '#7c2f2f', wah: '#2f5b7c', octaver: '#3f6b4a',
  doubler: '#4a3f6b', rotary: '#6b4a3f', tapeecho: '#5a5040', eq: '#3c4a5a',
  comp: '#3c4a5a', drive: '#7c4a2f', chorus: '#2f6b6b', flanger: '#2f6b6b', phaser: '#5a2f6b',
  tremolo: '#2f6b6b', delay: '#4a4a5a', stereodelay: '#4a4a5a', reverb: '#3f4a6b',
  gate: '#3c4a5a', limiter: '#3c4a5a', transient: '#3c4a5a', sat: '#6b4a2f',
  clipper: '#5a3a2f', drumglue: '#4a4a3f', bassenh: '#2f4a6b', sub: '#3f2f5a',
};

function owner() { return current; }
function list() { return store.track(current)?.inserts || []; }

function build() {
  root = document.createElement('div');
  root.className = 'rig hidden';
  root.innerHTML = `
    <div class="rig-win">
      <div class="rig-head"><b>踏板盤</b><span class="rig-track"></span>
        <div class="spacer"></div>
        <span class="rig-hint">點踏板＝調參數　拖曳＝換順序　● ＝開關</span>
        <button type="button" class="tbtn rig-add">＋ 踏板</button>
        <button type="button" class="tbtn ghost rig-x" title="關閉">✕</button></div>
      <div class="rig-stage">
        <div class="rig-flow" aria-hidden="true"></div>
        <div class="rig-board"></div>
      </div>
    </div>`;
  document.body.appendChild(root);
  root.querySelector('.rig-x').onclick = () => toggleRig(false);
  root.querySelector('.rig-add').onclick = e => { e.stopPropagation(); addPedal(e.currentTarget); };
  root.addEventListener('pointerdown', e => { if (!e.target.closest('.rig-win')) toggleRig(false); });
  window.addEventListener('keydown', e => { if (open && e.key === 'Escape') toggleRig(false); });
  store.on('change', ({ kind }) => { if (open && (kind === 'structure' || kind === 'fx')) render(); });
}

// 一顆踏板：身體顏色、LED、名字、三顆小旋鈕（前三個參數）
function pedal(d) {
  const T = FX_TYPES[d.type] || { name: d.type, short: String(d.type).slice(0, 6) };
  const p = document.createElement('div');
  p.className = 'pedal' + (d.on ? '' : ' off');
  p.dataset.fxid = d.id;
  p.style.setProperty('--pc', PEDAL[d.type] || '#4a4a4a');
  fillFxParams(d);
  // 旋鈕的範圍在 FX_TYPES 的定義裡（d.params 存的是「值」）
  const defs = (FX_TYPES[d.type] && FX_TYPES[d.type].params) || {};
  const knobs = Object.entries(defs).filter(([, v]) => v && typeof v.min === 'number').slice(0, 3);
  p.innerHTML = `
    <div class="pedal-top"><i class="pedal-led"></i><span class="pedal-name">${T.short || T.name}</span></div>
    <div class="pedal-body">${knobs.map(([k, v]) => {
      const t = Math.max(0, Math.min(1, ((d.params[k] ?? v.def) - v.min) / Math.max(1e-6, v.max - v.min)));
      const ang = -140 + t * 280;
      return `<div class="pedal-knob" title="${v.label}"><i style="transform:rotate(${ang}deg)"></i></div>`;
    }).join('') || '<span class="pedal-mini">' + (T.short || '') + '</span>'}</div>
    <div class="pedal-foot"><i class="pedal-sw"></i></div>`;
  p.title = `${T.name}${d.on ? '' : '（已停用）'}：點一下調參數，拖曳可以換順序`;
  p.addEventListener('click', () => { if (!suppressClick) openFxPanel(current, d.id); });
  p.querySelector('.pedal-led').addEventListener('click', e => {
    e.stopPropagation();
    store.checkpoint(); d.on = !d.on; store.changed('fx'); render();
  });
  // 拖曳換順序：拖到別顆踏板上就交換
  p.addEventListener('pointerdown', e => {
    if (e.target.closest('.pedal-led')) return;
    drag = { id: d.id, x: e.clientX, moved: false };
    suppressClick = false;
    const mv = ev => {
      if (Math.abs(ev.clientX - drag.x) > 6) { drag.moved = true; suppressClick = true; }
    };
    const up = () => {
      p.removeEventListener('pointermove', mv);
      p.removeEventListener('pointerup', up);
      const drop = document.elementFromPoint(drag.lastX ?? 0, drag.lastY ?? 0)?.closest?.('.pedal');
      if (drag.moved && drop && drop.dataset.fxid && drop.dataset.fxid !== d.id) moveTo(d.id, drop.dataset.fxid);
      drag = null;
      setTimeout(() => { suppressClick = false; }, 30);
    };
    const track = ev => { if (drag) { drag.lastX = ev.clientX; drag.lastY = ev.clientY; } };
    p.addEventListener('pointermove', mv);
    p.addEventListener('pointermove', track);
    p.addEventListener('pointerup', up);
  });
  return p;
}
let suppressClick = false;

function moveTo(id, beforeId) {
  const L = list();
  const from = L.findIndex(x => x.id === id), to = L.findIndex(x => x.id === beforeId);
  if (from < 0 || to < 0 || from === to) return;
  store.checkpoint();
  const [item] = L.splice(from, 1);
  L.splice(to, 0, item);
  store.changed('fx'); render();
}

// 音箱頭／箱體／麥克風：跟踏板同一條鏈，但畫成器材
function ampUnit(d) {
  const p = document.createElement('div');
  p.className = 'pedal amp-unit' + (d.on ? '' : ' off');
  p.dataset.fxid = d.id;
  fillFxParams(d);
  const defs = (FX_TYPES[d.type] && FX_TYPES[d.type].params) || {};
  p.innerHTML = `<div class="amp-face"><span>AMP</span>
      <div class="amp-knobs">${['drive', 'bass', 'mid', 'treble', 'presence', 'level'].map(k => {
        const v = defs[k]; if (!v) return '<i></i>';
        const t = Math.max(0, Math.min(1, ((d.params[k] ?? v.def) - v.min) / Math.max(1e-6, v.max - v.min)));
        return `<i style="--a:${-140 + t * 280}deg"></i>`;
      }).join('')}</div>
    </div><div class="amp-grille"></div>`;
  p.title = 'Amp 音箱：點一下調參數';
  p.addEventListener('click', () => { if (!suppressClick) openFxPanel(current, d.id); });
  return p;
}
function cabUnit(d) {
  const p = document.createElement('div');
  p.className = 'pedal cab-unit' + (d.on ? '' : ' off');
  p.dataset.fxid = d.id;
  p.innerHTML = `<div class="cab-box"><i class="cab-cone"></i><i class="cab-cone in"></i>
      <span class="cab-mic"></span></div><div class="cab-label">CAB · MIC</div>`;
  p.title = 'Cab 箱體與麥克風：點一下調參數';
  p.addEventListener('click', () => { if (!suppressClick) openFxPanel(current, d.id); });
  return p;
}

function render() {
  if (!root) return;
  const t = store.track(current);
  root.querySelector('.rig-track').textContent = t ? `　${t.name}` : '';
  const board = root.querySelector('.rig-board');
  const L = list();
  board.innerHTML = '';
  if (!L.length) board.innerHTML = '<div class="rig-empty">這一軌還沒有插入效果器。按右上角「＋ 踏板」開始串。</div>';
  L.forEach((d, i) => {
    if (i) board.appendChild(cable());
    board.appendChild(d.type === 'amp' ? ampUnit(d) : d.type === 'cab' ? cabUnit(d) : pedal(d));
  });
  // 結尾：輸出
  if (L.length) { board.appendChild(cable()); board.appendChild(outJack()); }
}
function cable() {
  const c = document.createElement('div');
  c.className = 'rig-cable';
  c.innerHTML = '<svg viewBox="0 0 40 40" preserveAspectRatio="none"><path d="M0 12c10 0 10 16 20 16s10-16 20-16"/></svg>';
  return c;
}
function outJack() {
  const o = document.createElement('div');
  o.className = 'rig-out';
  o.innerHTML = '<i></i><span>輸出</span>';
  return o;
}

// 新增踏板的選單：預設列出吉他／貝斯／鼓組這三類，其他類別也找得到
function addPedal(btn) {
  if (list().length >= MAX_INSERTS) return;
  const r = btn.getBoundingClientRect();
  const pick = type => () => {
    store.checkpoint();
    const fx = newFx(type);
    list().push(fx);
    store.changed('fx');
    render();
    openFxPanel(current, fx.id);
  };
  // 踏板盤的選單把「吉他和貝斯」「貝斯與低頻」「鼓組」排最前面，其他類別照舊
  const first = ['gtr', 'bass', 'drum'];
  const cats = [...FX_CATS.filter(c => first.includes(c.key)).sort((a, b) => first.indexOf(a.key) - first.indexOf(b.key)),
    ...FX_CATS.filter(c => !first.includes(c.key))];
  const per = Math.ceil(cats.length / 3);
  const cols = [[]];
  cats.forEach((c, i) => {
    if (i && i % per === 0 && cols.length < 3) cols.push([]);
    const col = cols[cols.length - 1];
    col.push({ header: c.name });
    for (const type of c.types) col.push({ label: FX_TYPES[type].name, icon: fxIcon(type), indent: true, action: pick(type) });
  });
  showMenuCols(Math.max(8, r.left - 200), r.bottom + 4, cols);
}

export function toggleRig(force, trackId) {
  if (!root) build();
  if (trackId) current = trackId;
  if (!current) {
    const t = store.project.tracks.find(x => x.kind === 'midi');
    if (!t) return;
    current = t.id;
  }
  open = force ?? !open;
  root.classList.toggle('hidden', !open);
  if (open) { render(); }
}

export function openRig(trackId) { toggleRig(true, trackId); }
