// 顯示設定：讓使用者勾選左側檢閱器要顯示哪些區塊，以及頂部工具列要顯示哪些按鈕。
// 偏好存在 localStorage，重新整理後仍保留；不影響音訊與專案內容。
const KEY = 'daw.uiVisibility.v1';

export const INS_SECTIONS = [
  ['track', '基本資訊'],
  ['routing', '路由（資料夾／VCA／Bus）'],
  ['instrument', '音色與合成器'],
  ['input', '演奏與 MIDI'],
  ['chords', '和弦軌'],
  ['sections', '段落軌'],
  ['fx', '效果器插入'],
  ['send', 'Send 匯流排'],
  ['clip', '片段資訊'],
  ['strip', '音量推桿'],
  ['video', '畫面設定'],
];

export const TOOLBAR_BUTTONS = [
  ['btnInspector', '檢閱器'],
  ['btnMixer', '混音台'],
  ['btnPiano', '鋼琴捲簾'],
  ['btnVPiano', '虛擬鋼琴'],
  ['btnMaster', '母帶'],
  ['btnArranger', '伴奏'],
  ['btnAI', '智慧編曲'],
  ['btnAceStep', 'AI 作曲'],
  ['btnSmartMix', '智慧混音'],
  ['btnAlbum', '專輯'],
  ['btnPreview', '預覽'],
  ['btnAuto', '自動化'],
  ['btnChords', '和弦'],
  ['btnSections', '段落'],
  ['btnKeys', '快捷鍵'],
  ['btnExport', '輸出'],
];

const DEFAULTS = {
  ins: Object.fromEntries(INS_SECTIONS.map(([k]) => [k, true])),
  toolbar: Object.fromEntries(TOOLBAR_BUTTONS.map(([k]) => [k, true])),
};

const LITE = {
  ins: { track: true, routing: true, instrument: true, input: false, chords: false, sections: false, fx: true, send: true, clip: false, strip: false, video: true },
  toolbar: { btnInspector: true, btnMixer: true, btnPiano: true, btnVPiano: true, btnMaster: true, btnArranger: false, btnAI: false, btnAceStep: false, btnSmartMix: false, btnAlbum: false, btnPreview: false, btnAuto: false, btnChords: false, btnSections: false, btnKeys: false, btnExport: true },
};

function load() {
  const out = { ins: { ...DEFAULTS.ins }, toolbar: { ...DEFAULTS.toolbar } };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (raw && typeof raw === 'object') {
      if (raw.ins && typeof raw.ins === 'object') for (const k of Object.keys(out.ins)) if (typeof raw.ins[k] === 'boolean') out.ins[k] = raw.ins[k];
      if (raw.toolbar && typeof raw.toolbar === 'object') for (const k of Object.keys(out.toolbar)) if (typeof raw.toolbar[k] === 'boolean') out.toolbar[k] = raw.toolbar[k];
    }
  } catch (_) { /* noop */ }
  return out;
}

let prefs = load();
let panel = null;

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (_) { /* noop */ }
}

export function applyInspectorPrefs(root = document) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('[data-ins]').forEach(el => {
    const k = el.dataset.ins;
    el.classList.toggle('ui-hidden', prefs.ins[k] === false);
  });
}

export function applyToolbarPrefs() {
  for (const [id] of TOOLBAR_BUTTONS) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('ui-hidden', prefs.toolbar[id] === false);
  }
}

function applyAll() {
  applyToolbarPrefs();
  applyInspectorPrefs(document);
}

function closePanel() {
  if (!panel) return;
  if (panel._esc) document.removeEventListener('keydown', panel._esc, true);
  panel.remove();
  panel = null;
}

function syncBoxes() {
  if (!panel) return;
  panel.querySelectorAll('input[type=checkbox][data-group]').forEach(cb => {
    const g = cb.dataset.group, k = cb.dataset.key;
    cb.checked = prefs[g][k] !== false;
  });
}

export function openUiLayoutPanel() {
  if (panel) { panel.querySelector('input')?.focus(); return; }
  panel = document.createElement('div');
  panel.className = 'ui-vis-panel';
  panel.id = 'uiVisPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '顯示設定');
  const row = (g, k, label) =>
    `<label class="ui-vis-check"><input type="checkbox" data-group="${g}" data-key="${k}" checked><span>${label}</span></label>`;
  panel.innerHTML = `
    <div class="ui-vis-head"><b>顯示設定</b><button type="button" class="tbtn ghost ui-vis-x" aria-label="關閉顯示設定">✕</button></div>
    <div class="ui-vis-body">
      <p class="ui-vis-note">勾選左側檢閱器要顯示的區塊，以及頂部工具列要顯示的按鈕。設定存在這台電腦，不影響專案內容。</p>
      <h4>檢閱器區塊</h4>
      <div class="ui-vis-grid">${INS_SECTIONS.map(([k, l]) => row('ins', k, l)).join('')}</div>
      <h4>工具列按鈕</h4>
      <div class="ui-vis-grid ui-vis-grid-2">${TOOLBAR_BUTTONS.map(([k, l]) => row('toolbar', k, l)).join('')}</div>
      <div class="ui-vis-actions">
        <button type="button" class="tbtn ghost ui-vis-all">全部顯示</button>
        <button type="button" class="tbtn ghost ui-vis-lite">精簡模式</button>
      </div>
      <div class="ui-vis-done"><button type="button" class="tbtn primary ui-vis-close">完成</button></div>
    </div>`;
  document.body.appendChild(panel);
  syncBoxes();
  panel.querySelector('.ui-vis-x').onclick = closePanel;
  panel.querySelector('.ui-vis-close').onclick = closePanel;
  panel.addEventListener('change', e => {
    const cb = e.target.closest('input[type=checkbox][data-group]');
    if (!cb) return;
    prefs[cb.dataset.group][cb.dataset.key] = cb.checked;
    save();
    applyAll();
  });
  panel.querySelector('.ui-vis-all').onclick = () => {
    prefs = { ins: { ...DEFAULTS.ins }, toolbar: { ...DEFAULTS.toolbar } };
    save(); syncBoxes(); applyAll();
  };
  panel.querySelector('.ui-vis-lite').onclick = () => {
    prefs = { ins: { ...DEFAULTS.ins, ...LITE.ins }, toolbar: { ...DEFAULTS.toolbar, ...LITE.toolbar } };
    save(); syncBoxes(); applyAll();
  };
  panel._esc = e => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(); } };
  document.addEventListener('keydown', panel._esc, true);
}

export function initUiLayout() {
  applyToolbarPrefs();
  window.addEventListener('ui-layout-open', () => openUiLayoutPanel());
}
