// MIDI Learn：把外接 MIDI 控制器（CC 或按鍵）綁到混音器、Bus、效果器參數上。
// 綁定存在 localStorage；即時轉動控制器會直接更新對應參數。
import { store } from './state.js';
import { engine } from './engine.js';
import { FX_TYPES } from './effects.js';
import { addInputHook } from './midi-input.js';
import { toast } from './util.js';
import { t as tr, isZh } from './i18n.js';

const KEY = 'daw.midiLearn';
let bindings = [];
try { bindings = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!Array.isArray(bindings)) bindings = []; } catch (_) { bindings = []; }
let learning = null;   // { target, label }
let panel = null;

export function getBindings() { return bindings.slice(); }
export function clearBindings() { bindings = []; localStorage.setItem(KEY, JSON.stringify(bindings)); render(); }
export function removeBinding(i) { bindings.splice(i, 1); localStorage.setItem(KEY, JSON.stringify(bindings)); render(); }

function save() { localStorage.setItem(KEY, JSON.stringify(bindings)); }

// target：track|<id>|volume|pan|send0.. / master|volume / fx|<owner>|<fxId>|<param>
export function buildTargets() {
  const p = store.project;
  const out = [];
  for (const t of p.tracks) {
    if (t.kind === 'folder' || t.kind === 'text' || t.kind === 'sub') continue;
    out.push({ target: `track|${t.id}|volume`, label: `${tr(t.name)}·${tr('音量')}` });
    out.push({ target: `track|${t.id}|pan`, label: `${tr(t.name)}·${tr('聲像')}` });
    (p.buses || []).forEach((b, i) => out.push({ target: `track|${t.id}|send${i}`, label: `${tr(t.name)}·Send ${tr(b.name)}` }));
    out.push({ target: `track|${t.id}|mute`, label: `${tr(t.name)}·${tr('Mute')}` });
    out.push({ target: `track|${t.id}|solo`, label: `${tr(t.name)}·${tr('Solo')}` });
    for (const d of (t.inserts || [])) addFxTargets(out, t.id, t.name, d);
  }
  out.push({ target: 'master|volume', label: 'Master・音量' });
  (p.buses || []).forEach((b, i) => {
    for (const d of (b.inserts || [])) addFxTargets(out, 'bus' + i, b.name, d);
  });
  for (const d of (p.masterInserts || [])) addFxTargets(out, 'master', 'Master', d);
  return out;
}

function addFxTargets(out, owner, ownerName, d) {
  const T = FX_TYPES[d.type];
  if (!T) return;
  for (const [k, def] of Object.entries(T.params)) {
    if (def.choices || def.toggle) continue;
    out.push({ target: `fx|${owner}|${d.id}|${k}`, label: `${tr(ownerName)}·${tr(T.short || T.name)}·${tr(def.label)}` });
  }
}

export function startLearn(target, label) {
  learning = { target, label };
  toast(`MIDI 學習：請轉動控制器或按下按鍵（${label || target}）`);
  render();
}
export function cancelLearn() { learning = null; render(); }

function targetLabel(target) {
  return buildTargets().find(x => x.target === target)?.label || target;
}

export function bindBinding(target, type, ch, num) {
  bindings = bindings.filter(b => b.target !== target);
  const b = { target, label: targetLabel(target), type, ch: ch ?? 0, num, at: Date.now() };
  bindings.push(b); save();
  return b;
}

function mapParam(def, norm) {
  if (def.toggle) return norm >= 0.5 ? 1 : 0;
  if (def.choices) return Math.max(0, Math.min(def.choices.length - 1, Math.round(norm * (def.choices.length - 1))));
  const min = def.min, max = def.max;
  let v = def.log ? min * Math.pow(max / min, norm) : min + norm * (max - min);
  const step = def.step || 1;
  v = Math.round(v / step) * step;
  return Math.max(min, Math.min(max, +v.toFixed(5)));
}

export function applyMidiLearn(target, norm) {
  norm = Math.max(0, Math.min(1, norm));
  const parts = target.split('|');
  if (parts[0] === 'master' && parts[1] === 'volume') {
    store.project.masterDb = mapParam({ min: -60, max: 6, step: 0.1 }, norm);
    engine.applyMix(); store.emit('mixlive', { from: 'midi-learn' });
    return true;
  }
  if (parts[0] === 'track') {
    const t = store.track(parts[1]);
    if (!t) return false;
    const param = parts[2];
    if (param === 'volume') t.volumeDb = mapParam({ min: -60, max: 6, step: 0.1 }, norm);
    else if (param === 'pan') t.pan = Math.round((norm * 2 - 1) * 64) / 64;
    else if (param.startsWith('send')) t.sends[Number(param.slice(4))] = mapParam({ min: -60, max: 6, step: 0.5 }, norm);
    else if (param === 'mute') t.mute = norm >= 0.5;
    else if (param === 'solo') t.solo = norm >= 0.5;
    else return false;
    engine.applyMix(); store.emit('mixlive', { from: 'midi-learn' });
    return true;
  }
  if (parts[0] === 'fx') {
    const owner = parts[1], fxId = parts[2], pkey = parts[3];
    let list = null;
    if (owner === 'master') list = store.project.masterInserts;
    else if (owner.startsWith('bus')) list = store.project.buses[Number(owner.slice(3))]?.inserts;
    else list = store.track(owner)?.inserts;
    const d = list?.find(x => x.id === fxId);
    if (!d) return false;
    const def = FX_TYPES[d.type]?.params?.[pkey];
    if (!def) return false;
    d.params[pkey] = mapParam(def, norm);
    store.dirty = true;
    engine.syncFx();
    store.emit('fx-live', {});
    return true;
  }
  return false;
}

function handleIncoming(data) {
  if (!data || data.length < 2) return false;
  const [st, a, b] = data;
  const type = st & 0xf0, ch = st & 0x0f;
  const isCC = type === 0xb0;
  const isNoteOn = type === 0x90 && b > 0;
  const isNoteOff = type === 0x80 || (type === 0x90 && b === 0);
  if (isCC || isNoteOn) {
    if (learning) {
      bindBinding(learning.target, isCC ? 'cc' : 'note', ch, a);
      toast(`已綁定：${learning.label} ← ${isCC ? 'CC ' + a : 'Note ' + a}（ch ${ch + 1}）`);
      learning = null; render();
      return true;
    }
    for (const bd of bindings) {
      if (bd.type === (isCC ? 'cc' : 'note') && bd.num === a && (bd.ch === ch || bd.ch === -1)) {
        const val = isCC ? b / 127 : Math.max(0.5, b / 127);
        applyMidiLearn(bd.target, val);
        return true;
      }
    }
  } else if (isNoteOff) {
    for (const bd of bindings) {
      if (bd.type === 'note' && bd.num === a && (bd.ch === ch || bd.ch === -1)) {
        // 按鍵放開不重設音量（避免彈一下就跳回 0），只有開關型會在按下時處理
        return true;
      }
    }
  }
  return false;
}

let hooked = false;
export function initMidiLearn() {
  if (hooked) return;
  hooked = true;
  addInputHook({ message: handleIncoming });
  window.addEventListener('storage', e => {
    if (e.key === KEY) { try { bindings = JSON.parse(e.newValue || '[]'); } catch (_) {} render(); }
  });
}

// ---------------- 面板 ----------------
function render() {
  if (!panel) return;
  const list = panel.querySelector('.ml-list');
  if (!list) return;
  const targets = buildTargets();
  const sel = panel.querySelector('.ml-target');
  const cur = sel.value;
  sel.innerHTML = `<option value="">${tr('— 選擇要學習的參數 —')}</option>` + targets.map(t => `<option value="${t.target.replace(/[<>&"]/g, '')}">${t.label.replace(/[<>&]/g, '')}</option>`).join('');
  if (targets.some(t => t.target === cur)) sel.value = cur;
  panel.querySelector('.ml-hint').textContent = learning
    ? tr('正在等待控制器訊號…') + (isZh() ? `（${learning.label}）` : ` (${learning.label})`)
    : tr('選擇參數後按「開始學習」，轉動外接 MIDI 旋鈕或推桿、或按一個鍵。');
  list.innerHTML = bindings.length
    ? bindings.map((b, i) => `<div class="ml-row"><span>${(b.label || b.target).replace(/[<>&]/g, '')}</span><code>${b.type.toUpperCase()} ${b.num}${b.type === 'cc' ? '' : ''}・ch ${b.ch < 0 ? tr('任意') : b.ch + 1}</code><button class="tbtn ghost" data-x="${i}">✕</button></div>`).join('')
    : `<p class="note">${tr('還沒有任何 MIDI 學習綁定。')}</p>`;
  list.querySelectorAll('[data-x]').forEach(btn => btn.onclick = () => removeBinding(Number(btn.dataset.x)));
}

export function openMidiLearnPanel() {
  if (panel) { panel.remove(); panel = null; return; }
  panel = document.createElement('div');
  panel.className = 'ext-panel ml-panel';
  panel.innerHTML = `<div class="ext-head"><b>MIDI Learn（控制器學習）</b><button class="tbtn ghost ml-x">✕</button></div>
    <div class="ext-body">
      <div class="ext-row"><span>參數</span><select class="ml-target"></select></div>
      <div class="ext-row"><button class="tbtn primary ml-learn">開始學習</button><button class="tbtn ghost ml-stop">取消學習</button><button class="tbtn ghost ml-clear">清除全部</button></div>
      <p class="ml-hint note"></p>
      <div class="ml-list"></div>
      <p class="note">可綁定軌道音量／聲像／Send／Mute／Solo、Master 音量與效果器參數；綁定存在這個瀏覽器。學習時會攔截下一個 CC 或 Note On 訊息。</p>
    </div>`;
  document.body.appendChild(panel);
  panel.querySelector('.ml-x').onclick = () => { cancelLearn(); panel.remove(); panel = null; };
  panel.querySelector('.ml-learn').onclick = () => {
    const target = panel.querySelector('.ml-target').value;
    if (!target) { toast('先選擇一個參數', 'warn'); return; }
    startLearn(target, targetLabel(target));
  };
  panel.querySelector('.ml-stop').onclick = cancelLearn;
  panel.querySelector('.ml-clear').onclick = () => { if (confirm('清除全部 MIDI Learn 綁定？')) { clearBindings(); toast('已清除全部 MIDI 學習綁定'); } };
  render();
}

export function midiLearnIncomingForTest(data) { return handleIncoming(data); }
