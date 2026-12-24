// 自動伴奏電子琴面板：LCD、段落按鈕、啟動／同步／過門、聲部混音、可以用滑鼠彈的鍵盤、MIDI Learn
import { store } from './state.js';
import { engine } from './engine.js';
import { arranger, chordLabel, PARTS, SECTIONS, STYLES } from './arranger.js';
import { GUITAR_PATTERNS, styleById } from './arranger-styles.js';
import { zyArt, hasArt } from './zy-art.js';
import { PRESETS, PRESET_GROUPS, instName } from './synth.js';
import { listBanks, sfInstrumentId } from './soundbank.js';
import { addInputHook, noteOn as kbOn, noteOff as kbOff, midiState, setFallbackTrack } from './midi-input.js';
import { toast } from './util.js';
import { toggleAI } from './ai-ui.js';
import { registerTerms } from './i18n.js';
import { setBaseBpm } from './tempo.js';

// 風格名稱、說明與吉他型名稱都是「由資料產生」的字串，翻譯字典收不到（新增風格就得重跑
// 翻譯腳本），所以在這裡直接註冊英文。代號（T1213121、↓ ↓↑、T-3-T-2）原樣保留。
registerTerms({
  // ── 風格 ──────────────────────────────────────────────
  '慢搖滾（Slow Rock）': 'Slow rock',
  'City Pop（城市流行）': 'City Pop',
  'Funk／Disco': 'Funk / Disco',
  '爵士搖擺（Swing）': 'Jazz swing',
  '華語流行（16 Beat）': 'C-pop (16 beat)',
  '抒情（16 Beat 鋼琴）': 'Ballad (16-beat piano)',
  '中國風（古箏・二胡・笛）': 'Chinese style (guzheng, erhu, dizi)',
  '清新民謠（鈴鼓）': 'Fresh folk (tambourine)',
  '華語抒情（8 分鋼琴）': 'C-pop ballad (8th-note piano)',
  '華語流行（中板 8 Beat）': 'C-pop (mid-tempo 8 beat)',
  '校園民謠（木吉他）': 'Campus folk (acoustic guitar)',
  '流行搖滾（8 Beat Rock）': 'Pop rock (8 beat rock)',
  'R&B／靈魂樂（Soul）': 'R&B / Soul',
  '6/8 抒情（搖擺慢歌）': '6/8 ballad (swaying slow song)',
  // ── 風格的說明（滑鼠停在風格卡片上的提示）────────────────
  '慢板抒情歌：主歌 1 只有貝斯＋吉他指彈（T1213121），主歌 2 進鼓，副歌刷弦＋弦樂鋪滿。':
    'Slow ballad: verse 1 is just bass and fingerpicked guitar (T1213121), verse 2 brings the drums in, the chorus strums and lets the strings fill out.',
  '中板流行歌：主歌 1 指彈不打鼓、主歌 2 進鼓，副歌開放鈸與 16 分刷弦。':
    'Mid-tempo pop: verse 1 fingerpicks with no drums, verse 2 brings them in, the chorus opens the hi-hat and strums sixteenths.',
  '木吉他刷弦為主，鈴鼓與鼓框，適合民謠、Coffee shop、自彈自唱。':
    'Strummed acoustic guitar, tambourine and rim clicks; for folk, coffee-shop and self-accompanied songs.',
  '樂團感：八分音貝斯、強力和弦，副歌開疊音鈸。':
    'Band feel: eighth-note bass and power chords, the chorus opens up with the crash.',
  '切分貝斯、鼓框與拍手，電鋼琴和弦，副歌加弦樂。':
    'Syncopated bass, rim and claps, electric-piano chords, strings added in the chorus.',
  '6/8 拍抒情：八分音分解和弦與 6/8 的兩拍感鼓型，副歌加弦樂。（一小節記為 3 拍）':
    '6/8 ballad: eighth-note broken chords over a 6/8 two-pulse drum feel, strings in the chorus. (Each bar is counted as 3 beats.)',
  '台語／華語慢歌最常用的節奏：大鼓踩 1、3，緩慢的 8 分刷弦，副歌才進弦樂。':
    'The most common rhythm in Taiwanese and Mandarin slow songs: kick on 1 and 3, slow eighth-note strumming, strings only in the chorus.',
  '切分貝斯、電鋼琴短和弦、乾淨的電吉他切音；副歌加弦樂與 16 分琶音。':
    'Syncopated bass, short electric-piano chords and a clean chopped electric guitar; strings and sixteenth-note arpeggios in the chorus.',
  '16 分切音吉他、擊弦貝斯、Clavinet 斷奏；副歌用銅管點綴，Disco 的味道。':
    'Sixteenth-note chopped guitar, slap bass and staccato clavinet; brass for punctuation in the chorus, that disco flavour.',
  '尼龍吉他撥奏、低音提琴切分的兩拍根音、鼓框與鈴鼓；適合咖啡廳、輕快的抒情。':
    'Plucked nylon guitar, an upright bass playing syncopated half notes, rim clicks and tambourine; for cafés and light, easy ballads.',
  '三連音的 ride、walking bass、鋼琴在後半拍補和弦；爵士、老歌、餐廳現場。':
    'Triplet ride, walking bass and piano comping on the backbeat; jazz, old standards, live restaurant sets.',
  '鼓跑 16 分音符、鋼琴跑 8 分，比 8 Beat 更有推力；副歌疊 16 分刷弦。':
    'Sixteenth-note drums and eighth-note piano, more drive than 8 beat; the chorus doubles the guitar in sixteenths.',
  '16 分音符的鋼琴分解，比 8 分抒情更流動；副歌加弦樂與 16 分琶音。':
    'Sixteenth-note broken piano, more flowing than the eighth-note ballad; strings and sixteenth-note arpeggios in the chorus.',
  '古箏分解、二胡長音、笛子點綴，鼓用大鼓與中國鈸；抒情的中國風。':
    'Guzheng arpeggios, erhu long notes and dizi sparkle, over a big drum and a Chinese cymbal; a lyrical Chinese-style piece.',
  '鋼弦吉他與鈴鼓為主，副歌加鋼琴點綴、低音提琴墊底；咖啡廳、戶外、廣告配樂。':
    'A steel-string guitar and tambourine up front, piano in the chorus and an upright bass underneath; cafés, outdoors, advertising music.',
  '指彈／刷弦型跟「世界樂器指版與和弦圖」頁同一組':
    'The fingerpicking and strumming patterns are the same set as on the World Instruments fretboard and chords page',
  // ── 吉他型名稱 ────────────────────────────────────────
  'T1213121（民謠分解）': 'T1213121 (folk arpeggio)',
  '53231323（經典分解）': '53231323 (classic arpeggio)',
  '低音交替 T-3-T-2': 'Alternating bass T-3-T-2',
  '8 分民謠分解': 'Eighth-note folk arpeggio',
  'Bossa 拇指＋三指': 'Bossa thumb + three fingers',
  'Travis 交替低音': 'Travis picking',
  '6/8 分解（T-3-4-5）': '6/8 arpeggio (T-3-4-5)',
  'R&B 後半拍切音': 'R&B backbeat chop',
  '8 分刷弦 ↓ ↓↑ ↑ ↓↑': 'Eighth-note strum ↓ ↓↑ ↑ ↓↑',
  '16 分刷弦': 'Sixteenth-note strum',
  '慢歌刷弦（留白）': 'Slow-song strum (sparse)',
  '輕刷兩下（每半小節一下）': 'Two soft strums (one per half bar)',
  'Bossa 輕刷（平均四下）': 'Bossa light strum (four even downstrokes)',
  '民謠刷弦 ↓ ↓↑ ↑↓↑': 'Folk strum ↓ ↓↑ ↑↓↑',
  'Funk 16 分切音': 'Funk sixteenth-note chop',
  '強力和弦 8 分': 'Power chords in eighths',
});

const BLACK = new Set([1, 3, 6, 8, 10]);
const NN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const nn = m => NN[m % 12] + (Math.floor(m / 12) - 1);
// GM 對應：載入 SoundFont 時自動挑
const GM = { drums: { bank: 128, prog: 0 }, bass: { prog: 33 }, keys: { prog: 0 }, guitar: { prog: 25 }, strings: { prog: 48 }, arp: { prog: 4 } };

// 可以對應的動作（MIDI Learn 與電腦鍵盤）
const ACTIONS = [
  { id: 'start', name: '啟動／停止', key: 'Enter' },
  { id: 'sync', name: '同步啟動', key: 'Backspace' },
  { id: 'fill', name: '過門', key: '\\' },
  ...SECTIONS.map(s => ({ id: 'sec:' + s.id, name: s.name, key: s.key })),
  { id: 'tempo-', name: '速度 −', key: '-' },
  { id: 'tempo+', name: '速度 ＋', key: '=' },
  ...PARTS.map(p => ({ id: 'part:' + p.id, name: `${p.name} 開／關`, key: '' })),
];
const LEARN_KEY = 'arr.learn';
let learn = {};   // actionId -> { t: 'note'|'cc', ch, n }
try { learn = JSON.parse(localStorage.getItem(LEARN_KEY) || '{}'); } catch (_) { learn = {}; }
const saveLearn = () => localStorage.setItem(LEARN_KEY, JSON.stringify(learn));

let root = null, open = false, learning = null, raf = 0, kbHeld = new Set(), taps = [];

function doAction(id) {
  if (id === 'start') arranger.toggle();
  else if (id === 'sync') { arranger.syncStart = !arranger.syncStart; arranger.ensureTracks(); arranger.emit({ kind: 'sync' }); }
  else if (id === 'fill') arranger.go(arranger.section);
  else if (id === 'tempo-') arranger.setTempo(arranger.tempo - 2);
  else if (id === 'tempo+') arranger.setTempo(arranger.tempo + 2);
  else if (id.startsWith('sec:')) { const s = id.slice(4); arranger.running || arranger.syncStart ? arranger.go(s) : arranger.start(s); }
  else if (id.startsWith('part:')) { const p = id.slice(5); arranger.partOn[p] = !arranger.partOn[p]; arranger.emit({ kind: 'part' }); }
}

// MIDI：先看有沒有對應到按鈕（或正在學習），再把音交給伴奏
addInputHook({
  message(d) {
    const [st, a, b] = d, type = st & 0xf0, ch = st & 15;
    const isOn = type === 0x90 && b > 0, isCC = type === 0xb0 && b >= 64;
    if (!isOn && !isCC && !(type === 0x80 || (type === 0x90 && b === 0) || type === 0xb0)) return false;
    const sig = { t: type === 0xb0 ? 'cc' : 'note', ch, n: a };
    if (learning && (isOn || isCC)) {
      for (const k of Object.keys(learn)) if (learn[k].t === sig.t && learn[k].n === sig.n && learn[k].ch === sig.ch) delete learn[k];
      learn[learning] = sig; saveLearn();
      toast(`「${ACTIONS.find(x => x.id === learning).name}」已對應到 ${sig.t === 'cc' ? 'CC ' + a : nn(a)}（ch ${ch + 1}）`);
      learning = null; renderLearn(); return true;
    }
    const hit = Object.entries(learn).find(([, v]) => v.t === sig.t && v.n === a && v.ch === ch);
    if (!hit) return false;
    if (isOn || isCC) doAction(hit[0]);
    return true;   // 對應到的鍵：不當作音符
  },
  note(on, key) {
    if (!open || !arranger.enabled) return false;
    return on ? arranger.keyDown(key) : arranger.keyUp(key);
  },
});

// 右手旋律：沒有選 MIDI 軌時，彈在「伴奏-鋼琴」軌（面板開著才生效）
setFallbackTrack(() => (open ? arranger.track('keys') : null));

function build() {
  root = document.createElement('div');
  root.className = 'arr hidden';
  root.innerHTML = `
  <div class="arr-win">
    <div class="arr-head"><b>自動伴奏電子琴</b><span class="arr-sub">左手按和弦、右手彈旋律；段落按鈕切換前奏、主歌、副歌、過門</span>
      <div class="spacer"></div>
      <label class="arr-en"><input type="checkbox" checked> 伴奏接管左手</label>
      <button type="button" class="tbtn ghost arr-aibtn" title="依和弦軌把整首直接編成 MIDI">✦ 智慧整首編曲</button>
      <button type="button" class="tbtn ghost arr-learnbtn">MIDI 鍵位設定</button>
      <button type="button" class="tbtn ghost arr-max" title="最大化">▢</button>
      <button type="button" class="tbtn ghost arr-x" title="關閉">✕</button></div>
    <div class="arr-top">
      <div class="arr-lcd" data-i18n-keep>
        <div class="l1"><span class="sty"></span><span class="bar"></span></div>
        <div class="l2"><b class="chord">—</b><span class="sec"></span></div>
        <div class="l3"><span class="tempo"></span><span class="arr-st"></span><span class="beat"><i></i><i></i><i></i><i></i></span></div>
      </div>
      <div class="arr-ctl">
        <div class="arr-trans">
          <button type="button" class="arr-big start" data-a="start" title="啟動／停止（Enter）">▶ START</button>
          <button type="button" class="arr-big sync" data-a="sync" title="同步啟動：左手按下第一個和弦時才開始（Backspace）">SYNC</button>
          <button type="button" class="arr-big fill" data-a="fill" title="在這一小節最後打過門（\\）">FILL</button>
          <button type="button" class="arr-big rec" title="把伴奏錄成 MIDI 片段">● REC</button>
        </div>
        <div class="arr-tempo">
          <button type="button" class="tbtn ghost" data-a="tempo-">−</button>
          <input type="number" class="arr-bpm" min="30" max="240">
          <button type="button" class="tbtn ghost" data-a="tempo+">＋</button>
          <button type="button" class="tbtn ghost arr-tap" title="連續點按設定速度">TAP</button>
          <button type="button" class="tbtn ghost arr-reset" title="回到這個風格的建議速度">風格速度</button>
          <button type="button" class="tbtn ghost arr-proj" title="把專案速度設成伴奏速度（要錄進 DAW 時對齊小節線）">同步專案速度</button>
        </div>
        <div class="arr-opt">
          <label>和弦辨識 <select class="arr-mode"><option value="single">單指（C=單鍵、Cm=加左邊黑鍵、C7=加白鍵）</option><option value="fingered">多指（照和弦按法）</option><option value="full">整個鍵盤（雙手都認和弦）</option></select></label>
          <label>分割點 <select class="arr-split"></select></label>
          <label class="chk"><input type="checkbox" class="arr-memory"> 放開仍保持和弦</label>
          <label class="chk"><input type="checkbox" class="arr-autofill"> 換段落時自動過門</label>
          <label class="arr-level" title="伴奏整體力度。聲部全開時若聽到破音，往左調">伴奏音量 <input type="range" class="arr-lvl" min="30" max="100" step="1"><b class="arr-lvlv"></b></label>
        </div>
      </div>
    </div>
    <div class="arr-styles"></div>
    <div class="arr-secs"></div>
    <div class="arr-parts"></div>
    <div class="arr-kbwrap"><div class="arr-kb"></div></div>
    <div class="arr-learn" hidden></div>
    <p class="arr-note">電腦鍵盤：按 Caps Lock 開啟「鍵盤彈奏」後，A S D F… 是琴鍵（Z／X 換八度）；數字 1–9 切換段落、Enter 啟動／停止、\\ 過門、− ＝ 調速度。伴奏的六個聲部是專案裡的「伴奏-」MIDI 軌，可以在混音台調音量、加效果，也能換成 SoundFont 音色。</p>
  </div>`;
  document.body.appendChild(root);
  const $ = s => root.querySelector(s);
  $('.arr-x').onclick = () => toggleArranger(false);
  $('.arr-max').onclick = () => root.classList.toggle('max');
  root.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => doAction(b.dataset.a)));
  const en = $('.arr-en input');
  arranger.enabled = true;
  en.onchange = () => { arranger.enabled = en.checked; if (!en.checked) arranger.left.clear(); };
  $('.arr-big.rec').onclick = () => { arranger.rec ? arranger.stopRecording() : arranger.startRecording(); };
  // 速度
  const bpm = $('.arr-bpm');
  bpm.addEventListener('keydown', e => e.stopPropagation());
  bpm.onchange = () => arranger.setTempo(+bpm.value);
  $('.arr-tap').onclick = () => {
    const now = performance.now(); taps = taps.filter(t => now - t < 2500); taps.push(now);
    if (taps.length >= 3) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); arranger.setTempo(60000 / d); }
  };
  $('.arr-reset').onclick = () => arranger.setTempo(arranger.style.bpm);
  $('.arr-proj').onclick = () => { store.checkpoint(); setBaseBpm(store.project, arranger.tempo); store.changed('structure'); toast(`專案速度改為 ${arranger.tempo} BPM`); };
  // 選項
  const mode = $('.arr-mode'), split = $('.arr-split');
  for (let m = 36; m <= 72; m++) split.insertAdjacentHTML('beforeend', `<option value="${m}">${nn(m)} 以下</option>`);
  mode.value = arranger.mode; split.value = arranger.split;
  [mode, split].forEach(el => el.addEventListener('keydown', e => e.stopPropagation()));
  mode.onchange = () => { arranger.setOpt('mode', mode.value); renderKb(); };
  split.onchange = () => { arranger.setOpt('split', +split.value); renderKb(); };
  const mem = $('.arr-memory'), af = $('.arr-autofill');
  mem.checked = arranger.memory; af.checked = arranger.autoFill;
  mem.onchange = () => arranger.setOpt('memory', mem.checked);
  af.onchange = () => arranger.setOpt('autoFill', af.checked);
  // 風格
  const sb = $('.arr-styles');
  sb.innerHTML = STYLES.map(s => `<button type="button" data-s="${s.id}" title="${s.desc}">`
    + `<b>${s.name}</b><span>${s.bpm} BPM · ${s.sig === 3 ? '6/8' : '4/4'}</span>`
    + styleGlyph(s) + partsStrip(s) + `</button>`).join('');
  sb.onclick = e => { const b = e.target.closest('button'); if (!b) return; arranger.setStyle(b.dataset.s); };
  // 段落
  $('.arr-secs').innerHTML = SECTIONS.map(s => `<button type="button" data-sec="${s.id}" class="${s.kind || ''}"><i></i><b>${s.name}</b><kbd>${s.key}</kbd></button>`).join('');
  $('.arr-secs').onclick = e => { const b = e.target.closest('button'); if (b) doAction('sec:' + b.dataset.sec); };
  $('.arr-aibtn').onclick = () => { toggleArranger(false); toggleAI(true); };
  $('.arr-learnbtn').onclick = () => { const l = $('.arr-learn'); l.hidden = !l.hidden; renderLearn(); };
  renderParts();
  bindLevel(); renderKb();
  arranger.on(() => sync());
  store.on('banks', () => open && renderParts());
  store.on('change', ({ kind }) => { if (open && kind === 'structure') renderParts(); });
  store.on('midi-activity', ({ midi, on }) => { if (!open) return; const k = root.querySelector(`.arr-kb [data-m="${midi}"]`); if (k) k.classList.toggle('down', on); });
  // 鍵盤快捷鍵（面板開著才有作用；鍵盤彈奏模式的字母鍵照常彈琴）
  window.addEventListener('keydown', e => {
    if (!open || e.target.closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    const a = ACTIONS.find(x => x.key && x.key === e.key);
    if (!a) return;
    if (midiState.typing && /^[a-z;]$/i.test(e.key)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) doAction(a.id);
  }, true);
}

// 風格的小圖：三條線（大鼓／小鼓／鈸）各畫一小節的點。點的大小＝力度。
// 直接讀這個風格「副歌」的鼓組，所以改資料圖就跟著變，不用另外維護圖片。
const GLYPH_LANES = [[36, 35], [38, 40, 37, 39], [42, 44, 46, 51, 54, 49]];
function styleGlyph(s) {
  const sec = s.sections.chorus1 || s.sections.verse2 || s.sections.intro || {};
  const drums = (sec.parts && sec.parts.drums) || [];
  const steps = (s.sig || 4) * 4;
  let dots = '';
  GLYPH_LANES.forEach((notes, row) => {
    for (const e of drums) {
      if (!notes.includes(e.n)) continue;
      const i = Math.round((e.t / (s.sig || 4)) * steps) % steps;
      const y = row * 6;
      dots += `<rect x="${i * 5}" y="${y}" width="4" height="4" rx="1" opacity="${e.v > 90 ? 1 : 0.55}"/>`;
    }
  });
  return `<svg class="arr-glyph" viewBox="0 0 ${steps * 5} 18" aria-hidden="true" fill="currentColor">${dots}</svg>`;
}
// 這個風格「副歌」用了哪幾個聲部（亮／暗）
function partsStrip(s) {
  const sec = s.sections.chorus1 || {};
  const on = sec.parts || {};
  return '<span class="arr-strip">' + PARTS.filter(p => p.id !== 'lead').map(p =>
    `<i class="${on[p.id] ? 'on' : ''}" style="--c:${p.color}"></i>`).join('') + '</span>';
}
// 吉他型：直接從段落資料反推「主歌／導歌／副歌」實際彈的是哪一組（跟指版頁同一組 id）。
// 不在資料裡另寫一份，卡片就不可能跟聽到的聲音對不上。
const gtrLabel = id => (GUITAR_PATTERNS.find(p => p.id === id) || {}).label || id || '—';
const gtrPatId = evs => {
  if (!evs || !evs.length) return '';
  const key = JSON.stringify(evs);
  const p = GUITAR_PATTERNS.find(x => JSON.stringify(x.pat) === key);
  return p ? p.id : '';
};
function gtrLine(s) {
  const at = sec => gtrPatId(s.sections[sec] && s.sections[sec].parts && s.sections[sec].parts.guitar);
  const v = at('verse1') || at('verse2'), p = at('pre'), c = at('chorus1') || at('chorus2');
  if (!v && !c) return '';
  return `<span class="arr-gtrpat" title="指彈／刷弦型跟「世界樂器指版與和弦圖」頁同一組">`
    + `吉他型：主歌 ${gtrLabel(v)}・導歌 ${gtrLabel(p || v)}・副歌 ${gtrLabel(c || v)}</span>`;
}

function bindLevel() {
  const inp = root.querySelector('.arr-lvl'), val = root.querySelector('.arr-lvlv');
  if (!inp) return;
  const show = () => { inp.value = Math.round((arranger.level || 0.72) * 100); val.textContent = inp.value + '%'; };
  show();
  inp.addEventListener('input', () => { arranger.setLevel(Number(inp.value) / 100); val.textContent = inp.value + '%'; });
  inp.addEventListener('change', () => toast('伴奏音量 ' + inp.value + '%（聲部全開時若破音，往左調）'));
}

// 聲部的樂器圖：織音音色有現成的示意圖（zy-art.js），其他就用聲部顏色的圓點
function instIcon(inst, pid) {
  const id = String(inst || '');
  if (id.startsWith('zy:') && hasArt(id.slice(3))) return zyArt(id.slice(3));
  const p = PARTS.find(x => x.id === pid);
  return `<span class="arr-dot" style="--c:${p ? p.color : '#888'}">${p ? p.name.slice(0, 1) : ''}</span>`;
}

function renderParts() {
  const box = root.querySelector('.arr-parts');
  arranger.ensureTracks();
  const banks = listBanks().filter(b => b.status === 'ready');
  box.innerHTML = '';
  for (const p of PARTS) {
    const t = arranger.track(p.id);
    const row = document.createElement('div');
    row.className = 'arr-part' + (arranger.partOn[p.id] ? '' : ' off');
    row.style.setProperty('--pc', p.color);
    const opts = PRESET_GROUPS.map(g => `<optgroup label="${g}">${Object.entries(PRESETS).filter(([, P]) => P.group === g).map(([id]) => `<option value="${id}">${instName(id)}</option>`).join('')}</optgroup>`).join('')
      + banks.map(b => `<optgroup label="SoundFont：${b.name}">${(b.presets || []).filter(x => (p.id === 'drums') === x.drums).slice(0, 200).map(x => `<option value="${sfInstrumentId(b.id, x.idx)}">${x.program + 1}. ${x.name}</option>`).join('')}</optgroup>`).join('');
    row.innerHTML = `<button type="button" class="pw" title="開／關這個聲部">${arranger.partOn[p.id] ? '●' : '○'}</button>
      <span class="arr-ico" title="${t ? instName(t.instrument) : ''}">${instIcon(t && t.instrument, p.id)}</span><b>${p.name}</b>
      <select class="inst">${opts}</select>
      <input type="range" class="vol" min="-40" max="6" step="0.5" title="音量"><span class="db"></span>
      <button type="button" class="tbtn ghost gm" title="改用 SoundFont 的對應 GM 音色" ${banks.length ? '' : 'hidden'}>GM</button>`;
    const sel = row.querySelector('.inst'), vol = row.querySelector('.vol'), db = row.querySelector('.db');
    if (t) { sel.value = t.instrument; vol.value = t.volumeDb; db.textContent = `${t.volumeDb.toFixed(1)} dB`; }
    sel.addEventListener('keydown', e => e.stopPropagation());
    sel.onchange = () => {
      if (!t) return;
      store.checkpoint();
      t.instrument = sel.value;
      t.arrInstFrom = '';          // 使用者自己挑的：之後換風格不要蓋掉
      store.changed('structure');
      arranger.preview(p.id, p.id === 'drums' ? 38 : 60);
    };
    vol.addEventListener('input', () => { if (!t) return; t.volumeDb = +vol.value; db.textContent = `${t.volumeDb.toFixed(1)} dB`; engine.applyMix(); store.dirty = true; });
    vol.addEventListener('change', () => store.changed('mix'));
    row.querySelector('.pw').onclick = () => doAction('part:' + p.id);
    row.querySelector('.gm').onclick = () => {
      if (!t) return;
      const want = GM[p.id];
      for (const b of banks) {
        const x = b.presets.find(q => (want.bank ? q.bank === 128 : q.bank === 0) && q.program === want.prog) || (want.bank ? b.presets.find(q => q.drums) : null);
        if (x) { store.checkpoint(); t.instrument = sfInstrumentId(b.id, x.idx); store.changed('structure'); toast(`${p.name} → ${x.name}`); return; }
      }
      toast('音色庫裡找不到對應的 GM 音色', 'warn');
    };
    box.appendChild(row);
  }
  const line = gtrLine(styleById(arranger.styleId));
  if (line) box.insertAdjacentHTML('beforeend', `<p class="arr-gtr">${line}</p>`);
}

function renderKb() {
  const kb = root.querySelector('.arr-kb');
  const lo = 36, hi = 96;   // 61 鍵 C2–C7
  kb.innerHTML = '';
  let wi = 0;
  const whites = [];
  for (let m = lo; m <= hi; m++) if (!BLACK.has(m % 12)) whites.push(m);
  const ww = 100 / whites.length;
  for (let m = lo; m <= hi; m++) {
    const k = document.createElement('div');
    const black = BLACK.has(m % 12);
    k.className = 'k ' + (black ? 'b' : 'w') + (arranger.mode !== 'full' && m <= arranger.split ? ' left' : '');
    k.dataset.m = m;
    if (black) k.style.left = `calc(${wi * ww}% - ${ww * 0.32}%)`, k.style.width = ww * 0.64 + '%';
    else { k.style.left = wi * ww + '%'; k.style.width = ww + '%'; wi++; }
    if (m % 12 === 0 && !black) k.innerHTML = `<span>${nn(m)}</span>`;
    kb.appendChild(k);
  }
  // 滑鼠：按下發聲、拖曳滑過去換音
  let down = null;
  const press = m => { if (down === m) return; release(); down = m; kbHeld.add(m); kbOn(m, 100); };
  const release = () => { if (down != null) { kbOff(down, true); kbHeld.delete(down); down = null; } };
  kb.onpointerdown = e => { const k = e.target.closest('.k'); if (!k) return; e.preventDefault(); kb.setPointerCapture?.(e.pointerId); press(+k.dataset.m); };
  kb.onpointermove = e => { if (down == null) return; const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.arr-kb .k'); if (el) press(+el.dataset.m); };
  kb.onpointerup = kb.onpointercancel = () => release();
}

function renderLearn() {
  const box = root.querySelector('.arr-learn');
  if (box.hidden) return;
  const fmt = v => (v ? `${v.t === 'cc' ? 'CC ' + v.n : nn(v.n)} · ch${v.ch + 1}` : '—');
  box.innerHTML = `<div class="arr-lh"><b>MIDI 鍵位設定</b><span>按「學習」後，在 MIDI 鍵盤上按一個鍵（或推一個推桿／踏板），就把它對應到這個功能。對應到的鍵不會發出聲音。</span>
    <button type="button" class="tbtn ghost clr">全部清除</button>
    <button type="button" class="tbtn ghost pre" title="用 C1～A1（最低的幾個鍵）當段落、啟動與過門，適合 88 鍵">快速設定：最低音區當按鈕</button></div>
    <div class="arr-lgrid">${ACTIONS.map(a => `<div class="arr-lrow${learning === a.id ? ' on' : ''}"><span>${a.name}</span><code>${fmt(learn[a.id])}</code>${a.key ? `<kbd>${a.key}</kbd>` : '<kbd></kbd>'}<button type="button" class="tbtn ghost" data-l="${a.id}">${learning === a.id ? '等待輸入…' : '學習'}</button><button type="button" class="tbtn ghost" data-x="${a.id}" ${learn[a.id] ? '' : 'disabled'}>✕</button></div>`).join('')}</div>`;
  box.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { learning = learning === b.dataset.l ? null : b.dataset.l; renderLearn(); });
  box.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { delete learn[b.dataset.x]; saveLearn(); renderLearn(); });
  box.querySelector('.clr').onclick = () => { learn = {}; saveLearn(); renderLearn(); };
  box.querySelector('.pre').onclick = () => {
    const ids = ['sec:intro', 'sec:verse1', 'sec:verse2', 'sec:pre', 'sec:chorus1', 'sec:chorus2', 'sec:bridge', 'sec:ending', 'fill', 'start'];
    learn = {}; ids.forEach((id, i) => { learn[id] = { t: 'note', ch: 0, n: 24 + i }; });
    saveLearn(); renderLearn(); toast('C1 起依序是：前奏、主歌 A、主歌 B、導歌、副歌 1、副歌 2、間奏、尾奏、過門、啟動');
  };
}

function sync() {
  if (!root) return;
  const A = arranger, $ = s => root.querySelector(s);
  const S = A.style;
  $('.sty').textContent = S.name;
  $('.chord').textContent = chordLabel(A.barChord || A.chord);
  const sec = SECTIONS.find(s => s.id === A.section);
  const pend = A.pending && SECTIONS.find(s => s.id === A.pending);
  $('.sec').textContent = (sec ? sec.name : '') + (pend ? ` → ${pend.name}` : '') + (A.running && A.isFill ? '  ·  FILL' : '');
  $('.tempo').textContent = `♩ = ${A.tempo}`;
  $('.arr-st').textContent = A.rec ? '● 錄音中' : A.running ? '演奏中' : A.syncStart ? '同步待命：按下和弦就開始' : '停止';
  if (document.activeElement !== $('.arr-bpm')) $('.arr-bpm').value = A.tempo;
  root.querySelector('.start').classList.toggle('on', A.running);
  root.querySelector('.start').textContent = A.running ? '■ STOP' : '▶ START';
  root.querySelector('.sync').classList.toggle('on', A.syncStart);
  root.querySelector('.rec').classList.toggle('on', !!A.rec);
  root.querySelectorAll('.arr-styles button').forEach(b => b.classList.toggle('on', b.dataset.s === A.styleId));
  root.querySelectorAll('.arr-secs button').forEach(b => {
    b.classList.toggle('on', b.dataset.sec === A.section && (A.running || !A.pending));
    b.classList.toggle('next', b.dataset.sec === A.pending);
    b.classList.toggle('na', !S.sections[b.dataset.sec]);
  });
  root.querySelectorAll('.arr-part').forEach((r, i) => { const on = A.partOn[PARTS[i].id]; r.classList.toggle('off', !on); r.querySelector('.pw').textContent = on ? '●' : '○'; });
  root.querySelectorAll('.arr-kb .k.chord').forEach(k => k.classList.remove('chord'));
  for (const m of A.left) root.querySelector(`.arr-kb [data-m="${m}"]`)?.classList.add('chord');
}

function frame() {
  if (!open) return;
  const A = arranger, $ = s => root.querySelector(s);
  if (A.running && engine.ctx) {
    const barLen = A.barLen(), el = engine.ctx.currentTime - A.barStart;
    const beat = Math.floor(((el % barLen) + barLen) % barLen / (barLen / A.sig));
    $('.bar').textContent = `小節 ${A.bar + 1}`;
    root.querySelectorAll('.beat i').forEach((i, k) => { i.style.display = k < A.sig ? '' : 'none'; i.classList.toggle('on', k === beat); });
  } else { $('.bar').textContent = ''; root.querySelectorAll('.beat i').forEach(i => i.classList.remove('on')); }
  raf = requestAnimationFrame(frame);
}

export function toggleArranger(force) {
  if (!root) build();
  open = force ?? !open;
  root.classList.toggle('hidden', !open);
  if (open) { arranger.ensureTracks(); renderParts(); sync(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); engine.ensure(); }
  else { cancelAnimationFrame(raf); learning = null; }
}
export const arrangerOpen = () => open;
