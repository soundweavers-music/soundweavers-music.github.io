// 第一次打開專案時的「要做什麼？」嚮導：選一個情境，幫你配好軌道。
// 之後可以從軌道空白處右鍵再叫出來；也可以在右上角按 ✕ 直接開始。
import { store } from './state.js';
import { icon } from './ui-vis.js';
import { toggleAlbum } from './album-ui.js';
import { toast } from './util.js';

const KEY = 'zhiyin-daw-start-seen';

const SCENES = [
  {
    id: 'record', name: '錄音', ic: 'mic',
    desc: '唱一首歌，或錄一件樂器。',
    tracks: ['主唱（錄音待命）', '伴奏'],
    apply() {
      addAudio('主唱', t => { t.arm = true; });
      addAudio('伴奏');
      store.project.name = '錄音專案';
      store.project.countIn = true;
    },
  },
  {
    id: 'arrange', name: '編曲', ic: 'piano',
    desc: '用 MIDI 寫伴奏：和弦、鼓、貝斯、弦樂。',
    tracks: ['鋼琴', '鼓', '貝斯', '弦樂'],
    apply() {
      addMidi('鋼琴', 'piano');
      addMidi('鼓', 'drums');
      addMidi('貝斯', 'bass');
      addMidi('弦樂', 'strings');
      store.project.name = '編曲專案';
    },
  },
  {
    id: 'mix', name: '混音', ic: 'mixer',
    desc: '已經有錄好的檔案，要調平衡、加效果。',
    tracks: ['人聲', '伴奏'],
    apply() {
      addAudio('人聲');
      addAudio('伴奏');
      store.project.name = '混音專案';
      toast('把人聲與伴奏的檔案拖到軌道上就可以開始');
    },
  },
  {
    id: 'album', name: '專輯母帶', ic: 'vinyl',
    desc: '一整張專輯統一響度、淡入淡出與輸出。',
    tracks: [],
    apply() {
      store.project.name = '專輯母帶';
      toggleAlbum(true);
    },
  },
  {
    id: 'blank', name: '空白專案', ic: 'spark',
    desc: '什麼都不先加，自己從零開始。',
    tracks: [],
    apply() {},
  },
];

let root = null, open = false;

const pristine = () => !store.project.tracks.some(t => (t.clips || []).length);

function addAudio(name, tweak) {
  const t = store.addTrack('audio');
  if (!t) return null;
  t.name = name;
  tweak?.(t);
  return t;
}

function addMidi(name, inst) {
  const t = store.addTrack('midi');
  if (!t) return null;
  t.name = name;
  t.instrument = inst;
  return t;
}

function build() {
  root = document.createElement('div');
  root.className = 'st hidden';
  root.innerHTML = `
  <div class="st-win" role="dialog" aria-label="開始一個專案">
    <div class="st-head"><b class="uiv-title">${icon('spark', 18)}這個專案想做什麼？</b>
      <span class="st-sub">先選一個情境，幫你把軌道配好；之後都能再改，按 ✕ 也可以直接開始。</span>
      <div class="spacer"></div><button type="button" class="tbtn ghost st-x" title="直接開始">✕</button></div>
    <div class="st-cards"></div>
    <p class="st-note">選「錄音」會把第一軌設成錄音待命；選「編曲」會建立四條 MIDI 軌，音色都已經選好。</p>
  </div>`;
  root.querySelector('.st-cards').innerHTML = SCENES.map(s => `
    <button type="button" class="st-card" data-s="${s.id}">
      <span class="st-ic">${icon(s.ic, 26)}</span>
      <b>${s.name}</b>
      <span class="st-desc">${s.desc}</span>
      <span class="st-tracks">${s.tracks.length ? s.tracks.map(x => `<em>${x}</em>`).join('') : '<em class="none">不新增軌道</em>'}</span>
    </button>`).join('');
  root.addEventListener('click', e => { if (e.target === root) close(); });
  root.querySelector('.st-x').addEventListener('click', close);
  root.querySelectorAll('.st-card').forEach(b => b.addEventListener('click', () => {
    const s = SCENES.find(x => x.id === b.dataset.s);
    if (!s) return;
    store.checkpoint();
    if (pristine()) store.project.tracks = [];      // 全新的專案：把預設的空軌換掉
    s.apply();
    localStorage.setItem(KEY, '1');
    store.changed('structure');
    store.selection.trackId = store.project.tracks[0]?.id ?? null;
    close();
    toast(`已建立「${s.name}」的軌道，可以開始了`);
  }));
  document.body.appendChild(root);
  store.on('open-start', () => show(true));
}

function close() { open = false; root?.classList.add('hidden'); }

export function show(force = true) {
  if (!root) build();
  open = force;
  root.classList.toggle('hidden', !open);
  if (open) root.querySelectorAll('.st-card').forEach(b => b.classList.remove('picked'));
}

export function toggleStart(force) {
  if (!root) build();
  show(force ?? !open);
}

export const startOpen = () => open;

// 第一次進來（沒有舊進度、專案還是空的）才自動問
export function maybeShowStart() {
  if (new URLSearchParams(location.search).has('nostart')) return;   // 截圖／課程用
  if (/acestep|smartmix/.test(location.hash)) return;                 // 連結直接開某個工具視窗：不要蓋在它上面
  if (localStorage.getItem(KEY)) return;
  if (!pristine()) return;
  show(true);
}
