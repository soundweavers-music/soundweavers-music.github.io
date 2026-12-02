// AI 作曲視窗（ACE-Step 1.5）：寫風格與歌詞 → 一鍵產生整首歌 → 放進新的音訊軌
// 推論在 acestep/worker.js（背景執行緒）；模型由全站共用的模型中心（assets/model-store.js）一鍵安裝。
// 樣式沿用 .aiw 系列。
import { store, newTrack, MAX_TRACKS } from './state.js';
import { uid, computePeaks, toast } from './util.js';
import { icon } from './ui-vis.js';
import { engine } from './engine.js';
import { createRhyme } from './rhyme-ui.js';

const KEY = 'zhiyin-daw-acestep';
const GROUP = 'acestep-core';
const GROUP_EDIT = 'acestep-edit';   // 翻唱：audio_tokenizer ＋ vae_encoder（沒裝也能純文字生成）
const TAGS = {
  曲風: ['pop', 'rock', 'ballad', 'electronic', 'hip hop', 'R&B', 'folk', 'jazz', 'lo-fi', 'anime', 'C-pop', 'orchestral', 'cinematic', 'EDM'],
  情緒: ['uplifting', 'emotional', 'melancholic', 'energetic', 'dreamy', 'dark', 'romantic', 'calm', 'epic', 'nostalgic'],
  樂器: ['piano', 'acoustic guitar', 'electric guitar', 'synth', 'strings', 'drums', 'bass', 'brass', 'erhu', 'guzheng', 'pipa', 'dizi'],
  人聲: ['female vocal', 'male vocal', 'duet', 'choir', 'rap', 'instrumental'],
  製作: ['warm', 'bright', 'punchy', 'spacious reverb', 'vintage', 'polished', 'acoustic', 'live'],
};
const SECTIONS = ['[Intro]', '[Verse]', '[Pre-Chorus]', '[Chorus]', '[Bridge]', '[Outro]', '[Instrumental]', '[Guitar Solo]', '[Drum Break]'];
const LANGS = [['zh', '中文'], ['en', 'English'], ['ja', '日本語'], ['ko', '한국어'], ['yue', '粵語'], ['es', 'Español'], ['fr', 'Français'], ['unknown', '自動']];
const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const STAGES = { encode: '理解風格與歌詞', compose: '作曲（寫出音樂碼）', diffuse: '編曲與演奏', decode: '輸出聲音', done: '完成' };
const EXAMPLES = [
  { caption: 'warm C-pop ballad, female vocal, piano and strings, emotional, spacious reverb', lyrics: '[Verse]\n夜裡的燈還亮著\n我把想念寫成歌\n\n[Chorus]\n如果風能帶我走\n就把心事都交給星空', lang: 'zh', bpm: 76, key: 'A', minor: false },
  { caption: 'energetic pop-rock, electric guitar, punchy drums, male vocal, anime opening', lyrics: '[Verse]\n奔跑吧 穿過黑夜\n心跳比雷聲更熱烈\n\n[Chorus]\n我們不會停下來\n把夢想唱到天亮', lang: 'zh', bpm: 150, key: 'E', minor: true },
  { caption: 'lo-fi hip hop, mellow piano, vinyl crackle, soft drums, instrumental, relaxing', lyrics: '[Instrumental]', lang: 'unknown', bpm: 82, key: 'F', minor: false },
  { caption: 'traditional Chinese folk, guzheng and dizi, gentle percussion, cinematic, instrumental', lyrics: '[Instrumental]', lang: 'unknown', bpm: 90, key: 'D', minor: false },
];

let P = { caption: EXAMPLES[0].caption, lyrics: EXAMPLES[0].lyrics, lang: 'zh', duration: 30, autoDur: true, bpm: 0, key: '', minor: false, ts: '', seed: 0, randomSeed: true, prefer: 'auto', instrumental: false, refTrack: '' };
try { P = { ...P, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) { /* noop */ }
const save = () => localStorage.setItem(KEY, JSON.stringify(P));

let root = null, open = false, worker = null, job = null, ready = false, readyEdit = false, history = [], rhyme = null;
const $ = s => root.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// 站台根不能只靠 import.meta.url 往上數層：來源是 /daw-studio/js/（上一層就是根），
// 線上發佈在 /tools/daw/js/（要三層）。index.html 的 <link rel="icon"> 指向
// …/assets/brand/favicon.png，建置時已改寫成正確路徑，拿它反推最可靠
// （demucs.js 也是靠改寫過的 jszip script 標籤找 vendor 目錄）。
function assetsDir() {
  const icon = document.querySelector('link[rel="icon"]');
  const href = icon ? new URL(icon.getAttribute('href'), document.baseURI).href : '';
  const m = href.match(/^(.*\/)assets\//);
  return m ? new URL(m[1] + 'assets/', href) : new URL('../../assets/', import.meta.url);  // 備援＝來源目錄
}
const base = () => new URL('../', assetsDir());                  // 站台根（worker 拿它找 assets/vendor/…）

function loadStore() {
  if (window.ZhiyinModels) return Promise.resolve(window.ZhiyinModels);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('model-store.js', assetsDir()).href;
    s.onload = () => res(window.ZhiyinModels);
    s.onerror = () => rej(new Error('載入模型中心失敗'));
    document.head.appendChild(s);
  });
}

function projectMeta() {
  const p = store.project;
  const ck = p.chordKey;
  return { bpm: Math.round(p.bpm), key: ck ? KEYS[((ck.key % 12) + 12) % 12] : 'C', minor: !!(ck && ck.minor), ts: `${p.sigNum}/${p.sigDen}` };
}

function build() {
  root = document.createElement('div');
  root.className = 'aiw hidden';
  const tagHTML = Object.entries(TAGS).map(([g, list]) =>
    `<div class="acs-tagrow"><b>${g}</b>${list.map(t => `<button type="button" class="acs-tag" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>`).join('');
  root.innerHTML = `
  <div class="aiw-win acs-win" role="dialog" aria-label="AI 作曲">
    <div class="aiw-head"><b class="uiv-title">${icon('spark', 18)}AI 作曲</b><span class="aiw-sub">用文字描述風格、寫好歌詞，AI 直接產生一整首有人聲的歌，放進新的軌道——全部在這台電腦上算（ACE-Step 1.5）</span>
      <div class="spacer"></div><button type="button" class="tbtn ghost aiw-x" title="關閉">✕</button></div>

    <section class="aiw-pane acs-pane">
      <div class="acs-model"></div>
      <div class="acs-model acs-model-edit"></div>

      <div class="acs-main">
        <div class="acs-col">
          <label class="f">風格描述（英文效果最好；可以直接點下面的標籤）
            <textarea class="acs-caption" rows="3" spellcheck="false" placeholder="例如：warm C-pop ballad, female vocal, piano and strings, emotional"></textarea></label>
          <div class="acs-tags">${tagHTML}</div>
          <div class="acs-ex"><span class="note">範例：</span>${EXAMPLES.map((e, i) => `<button type="button" class="tbtn ghost acs-exb" data-i="${i}">${['抒情', '搖滾', 'Lo-fi', '國風'][i]}</button>`).join('')}</div>
        </div>
        <div class="acs-col">
          <label class="acs-inst"><input type="checkbox" data-p="instrumental"><b>純音樂（不要人聲）</b>
            <span class="note">勾了就不管下面寫什麼，一律送 <code>[Instrumental]</code></span></label>
          <label class="f">歌詞（用 [Verse]、[Chorus] 標段落；純音樂寫 [Instrumental]）
            <textarea class="acs-lyrics" rows="8" spellcheck="false"></textarea></label>
          <div class="acs-secs">${SECTIONS.map(s => `<button type="button" class="tbtn ghost acs-sec" data-s="${s}">${s}</button>`).join('')}</div>
          <div class="acs-rhyme"></div>
        </div>
      </div>

      <div class="aiw-row acs-params">
        <label class="f" title="選專案裡的一條音軌當參考：AI 會用它的旋律與節奏重新配器與配唱，不是把原曲照抄">翻唱參考
          <select data-p="refTrack"></select></label>
        <label class="f">語言 <select data-p="lang">${LANGS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
        <label class="f">長度 <span class="acs-dur-v"></span><input type="range" min="10" max="240" step="5" data-p="duration">
          <label class="acs-rand"><input type="checkbox" data-p="autoDur" title="讓 AI 自己決定什麼時候結束（官方預設：先自己想 bpm／長度／調性／拍號）">交給 AI</label></label>
        <label class="f">BPM <input type="number" min="40" max="220" data-p="bpm"></label>
        <label class="f">調性 <span class="acs-keyrow"><select data-p="key">${KEYS.map(k => `<option>${k}</option>`).join('')}</select>
          <select data-p="minor"><option value="false">大調</option><option value="true">小調</option></select></span></label>
        <label class="f">拍號 <select data-p="ts"><option>4/4</option><option>3/4</option><option>6/8</option><option>2/4</option></select></label>
        <label class="f acs-seedf">種子 <span class="acs-keyrow"><input type="number" min="0" max="999999" data-p="seed"><label class="acs-rand"><input type="checkbox" data-p="randomSeed">每次換</label></span></label>
        <label class="f">處理器 <select data-p="prefer"><option value="auto">顯示卡優先</option><option value="cpu">只用 CPU（很慢）</option></select></label>
        <button type="button" class="tbtn ghost acs-sync" title="BPM、調性、拍號改成跟目前專案一樣">跟專案同步</button>
      </div>

      <div class="acs-run" hidden>
        <div class="acs-stages">${Object.entries(STAGES).filter(([k]) => k !== 'done').map(([k, n]) => `<span data-st="${k}">${n}</span>`).join('')}</div>
        <div class="ai-bar acs-bar"><i></i></div><p class="note acs-st"></p>
      </div>

      <div class="aiw-row aiw-acts">
        <span class="note acs-est"></span>
        <div class="spacer"></div>
        <button type="button" class="tbtn acs-cancel" hidden>停止</button>
        <button type="button" class="tbtn primary acs-go" disabled title="先在上面裝好模型">✦ 產生並放進新軌道</button>
      </div>

      <div class="acs-hist"></div>
      <p class="note acs-foot">產生的歌放在新的音訊軌（從播放頭開始），可以像一般錄音一樣剪接、加效果；不滿意就換種子再產生一次。</p>

      <details class="acs-about">
        <summary>關於 AI 作曲：授權、硬體建議、預期成效</summary>
        <p><b>我們為什麼做這個</b>：寫歌最難的常常是從零開始的那一步。這裡提供的是一個「先有東西可以聽、可以改」的起點——靈感是拿來被啟發的，不是拿來被取代的。所以它免費、不用註冊、不用登入，模型也只在你自己的電腦上跑。</p>
        <p><b>建議的電腦</b>：Chrome 或 Edge 最新版；有獨立顯示卡最好（走 WebGPU 通常快 5–10 倍）；記憶體至少 8 GB、建議 16 GB；硬碟留 5 GB 以上（模型存在瀏覽器裡，可隨時「移除」）。沒有顯示卡也能用，但走 CPU 會慢很多，下面的「處理器」可以手動選「只用 CPU」。</p>
        <p><b>預期成效（請當成草稿）</b>：30 秒的歌，獨立顯示卡約 1–3 分鐘，內顯或 CPU 可能 5–20 分鐘；第一次還要多等模型載入（約 30 秒–2 分鐘）。人聲會唱出你給的歌詞，但咬字與情緒還不到可發行的程度。風格描述寫英文效果最好，中文也吃得懂，只是準確度差一些。同一個提示詞每次結果都不一樣，不喜歡就換種子。</p>
        <p><b>授權</b>：模型是 <b>ACE-Step 1.5</b>，授權 <b>Apache-2.0</b>，可免費使用（含商業用途），使用時請保留出處標示。模型由 Hugging Face <b>只下載、不上傳</b>，你的歌詞與音檔不會離開這台電腦。<b>AI 產生的音樂，權利與責任在你自己身上</b>：請自行確認用途符合當地法規與各平台規範，也避免用「某某歌手的聲音」這類描述去模仿特定人。</p>
      </details>
    </section>
  </div>`;
  document.body.appendChild(root);
  root.addEventListener('click', e => { if (e.target === root && !job) toggleAceStep(false); });
  $('.aiw-x').onclick = () => toggleAceStep(false);
  root.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape' && !job) toggleAceStep(false); });

  root.querySelectorAll('[data-p]').forEach(el => {
    const k = el.dataset.p;
    const ev = el.type === 'range' || el.type === 'number' || el.tagName === 'TEXTAREA' ? 'input' : 'change';
    el.addEventListener(ev, () => {
      P[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' || el.type === 'number' ? +el.value : k === 'minor' ? el.value === 'true' : el.value;
      if (k === 'instrumental') {                 // 勾了就真的不送歌詞（很多人以為點「instrumental」標籤就夠）
        if (P.instrumental && !/\binstrumental\b/i.test(P.caption)) { P.caption = [P.caption.trim(), 'instrumental'].filter(Boolean).join(', '); $('.acs-caption').value = P.caption; markTags(); }
        applyInstrumental();
      }
      if (k === 'autoDur') applyAutoDur();
      save(); renderEst();
    });
  });
  $('.acs-caption').addEventListener('input', e => { P.caption = e.target.value; save(); markTags(); syncInstrumental(); });
  $('.acs-lyrics').addEventListener('input', e => { P.lyrics = e.target.value; save(); });
  root.querySelectorAll('.acs-tag').forEach(b => b.onclick = () => toggleTag(b.dataset.tag));
  root.querySelectorAll('.acs-sec').forEach(b => b.onclick = () => insertSection(b.dataset.s));
  root.querySelectorAll('.acs-exb').forEach(b => b.onclick = () => {
    const e = EXAMPLES[+b.dataset.i];
    Object.assign(P, { caption: e.caption, lyrics: e.lyrics, lang: e.lang, bpm: e.bpm, key: e.key, minor: e.minor });
    save(); fill();
  });
  $('.acs-sync').onclick = () => { Object.assign(P, projectMeta()); save(); fill(); toast('已改成跟專案一樣的 BPM、調性、拍號'); };
  $('.acs-go').onclick = generate;
  // 押韻小幫手（資料在 assets/rhyme/，第一次用到才載入）
  rhyme = createRhyme({
    base,
    getLines: () => $('.acs-lyrics').value,
    insert: text => {
      const ta = $('.acs-lyrics');
      const a = ta.selectionStart ?? ta.value.length, v = ta.value;
      ta.value = v.slice(0, a) + text + v.slice(ta.selectionEnd ?? a);
      ta.selectionStart = ta.selectionEnd = a + text.length;
      ta.focus(); P.lyrics = ta.value; save();
    },
  });
  rhyme.mount($('.acs-rhyme'));
  $('.acs-cancel').onclick = () => { if (job && worker) worker.postMessage({ type: 'cancel', id: job.id }); };
}

// 翻唱參考：列出專案裡「有音檔的軌」（音訊軌或取樣音色軌都可以）
function fillRefTracks() {
  const sel = $('[data-p="refTrack"]'); if (!sel) return;
  const opts = ['<option value="">不翻唱（純文字生成）</option>'];
  for (const t of store.project.tracks) {
    const hasAudio = t.clips.some(c => c.bufferId && store.buffers.get(c.bufferId));
    if (!hasAudio) continue;
    opts.push(`<option value="${esc(t.id)}">${esc(t.name)}</option>`);
  }
  sel.innerHTML = opts.join('');
  if (P.refTrack && !store.track(P.refTrack)) P.refTrack = '';
  sel.value = P.refTrack || '';
}
// 「交給 AI」：長度、BPM、調性、拍號都由模型自己想，不該讓使用者填
function applyAutoDur() {
  if (!root) return;
  const on = !!P.autoDur;
  for (const k of ['bpm', 'key', 'minor', 'ts']) {
    const el = root.querySelector(`[data-p="${k}"]`); if (!el) continue;
    el.disabled = on; el.style.opacity = on ? .4 : 1;
  }
  $('.acs-params').classList.toggle('autodur', on);
}


// 線性重取樣到 48 kHz（模型固定的取樣率）
function resample48(x, sr) {
  if (sr === 48000) return x;
  const n = Math.floor(x.length * 48000 / sr), y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i * sr / 48000, k = Math.floor(t), f = t - k;
    y[i] = k + 1 < x.length ? x[k] * (1 - f) + x[k + 1] * f : x[k] || 0;
  }
  return y;
}

function fill() {
  $('.acs-caption').value = P.caption; $('.acs-lyrics').value = P.lyrics;
  fillRefTracks();
  root.querySelectorAll('[data-p]').forEach(el => {
    const v = P[el.dataset.p];
    if (el.type === 'checkbox') el.checked = !!v; else el.value = String(v);
  });
  markTags(); renderEst(); applyInstrumental(); applyAutoDur();
  if (rhyme) rhyme.refresh().catch(() => {});
}
// 純音樂：歌詞框與段落按鈕不能填（模型收到的是 [Instrumental]）
function applyInstrumental() {
  if (!root) return;
  const on = !!P.instrumental, ta = $('.acs-lyrics'), secs = root.querySelector('.acs-secs');
  ta.disabled = on; ta.style.opacity = on ? .4 : 1;
  secs.style.opacity = on ? .4 : 1; secs.querySelectorAll('button').forEach(b => b.disabled = on);
}
function toggleTag(t) {
  const parts = P.caption.split(',').map(s => s.trim()).filter(Boolean);
  const i = parts.findIndex(p => p.toLowerCase() === t.toLowerCase());
  if (i >= 0) parts.splice(i, 1); else parts.push(t);
  P.caption = parts.join(', '); save();
  $('.acs-caption').value = P.caption; markTags(); syncInstrumental();
}
// 描述裡寫了 instrumental，就是不要人聲——直接把「純音樂」勾起來（不然歌詞框裡的示範歌詞照樣送出去）
function syncInstrumental() {
  if (P.instrumental || !/\binstrumental\b/i.test(P.caption)) return;
  P.instrumental = true; save();
  const box = root.querySelector('[data-p="instrumental"]');
  if (box) box.checked = true;
  applyInstrumental();
}
function markTags() {
  const have = new Set(P.caption.split(',').map(s => s.trim().toLowerCase()));
  root.querySelectorAll('.acs-tag').forEach(b => b.classList.toggle('on', have.has(b.dataset.tag.toLowerCase())));
}
function insertSection(s) {
  const ta = $('.acs-lyrics'), a = ta.selectionStart ?? ta.value.length, v = ta.value;
  const pre = a > 0 && v[a - 1] !== '\n' ? '\n\n' : (a > 1 && v[a - 2] !== '\n' && a > 0 ? '\n' : '');
  ta.value = v.slice(0, a) + pre + s + '\n' + v.slice(a);
  ta.selectionStart = ta.selectionEnd = a + pre.length + s.length + 1;
  ta.focus(); P.lyrics = ta.value; save();
}
function renderEst() {
  const slider = root.querySelector('[data-p="duration"]');
  slider.disabled = !!P.autoDur; slider.style.opacity = P.autoDur ? .4 : 1;
  $('.acs-dur-v').textContent = P.autoDur ? '交給 AI（自動）' : `${P.duration} 秒`;
  // 實測（Intel Iris Xe 內顯）：作曲 ≈ 0.7 秒／每秒音樂、編曲 ≈ 6 秒／每秒音樂；獨立顯卡約快 5–10 倍
  const gpu = 'gpu' in navigator && P.prefer !== 'cpu';
  const m = gpu ? [0.5, 4] : [3, 30];
  const sec = (P.autoDur ? 45 : P.duration) + (P.autoDur ? 20 : 0);     // 自動長度：還要一段「思考」，抓 20 秒的量
  const lo = Math.round(sec * m[0] * 0.4 / 60 + sec * m[1] * 0.25 / 60), hi = Math.round(sec * (m[0] + m[1]) / 60) + 1;
  $('.acs-est').innerHTML = `${P.autoDur ? '長度由 AI 決定（通常 20–60 秒）' : `${P.duration} 秒的歌`}大約要 <b>${Math.max(1, lo)}–${hi} 分鐘</b>（${gpu ? '顯示卡越好越快' : '<b>沒有 WebGPU，只能用 CPU，會非常慢</b>'}）。產生時可以繼續編輯專案。`;
}

async function renderModel() {
  const ZM = await loadStore();
  const box = $('.acs-model');
  if (!box.dataset.mounted) {
    box.dataset.mounted = '1';
    await ZM.mountSet(box, GROUP, { title: 'AI 作曲模型（ACE-Step 1.5）', license: 'Apache-2.0',
      why: '只有第一次要下載；之後存在這個瀏覽器裡，不會再連網。建議用 Chrome 或 Edge，硬碟至少留 5 GB。' });
  }
  // 翻唱要用「音檔轉音樂碼」與「聲音編碼器」兩個檔（約 760 MB），沒裝也能純文字生成
  const ebox = $('.acs-model-edit');
  if (ebox && !ebox.dataset.mounted) {
    ebox.dataset.mounted = '1';
    await ZM.mountSet(ebox, GROUP_EDIT, { title: '翻唱用的模型（要翻唱才裝）', license: 'Apache-2.0',
      why: '把專案裡的音軌轉成音樂碼，AI 才能「照著原曲重做」。不翻唱的話不用下載。' });
  }
  const ekeys = ebox ? await ZM.groupKeys(GROUP_EDIT) : [];
  const est = ekeys.length ? await ZM.status(ekeys) : { missing: [] };
  readyEdit = !est.missing.length;
  if (ebox) ebox.hidden = readyEdit;
  const keys = await ZM.groupKeys(GROUP);
  // 不在清單裡的舊文字編碼器（q8／舊 f16）清掉，別讓它們繼續佔空間。
  // 只在「清單裡真的沒有它」時才刪，避免又出現上次那種刪掉剛裝好的檔的狀況。
  for (const k of ['ace-qwen3-text-q8', 'ace-qwen3-text-f16'])
    if (!keys.includes(k)) await ZM.del(k).catch(() => {});
  // 這裡以前會刪掉 ace-qwen3-text-f16（q8 時期留下的清理）。但清單現在又回到 f16，
  // 結果每次打開視窗都把剛裝好的 953 MB 砍掉，卡片永遠停在「繼續安裝」。
  // 版本對不上時 status() 會自己判成「要更新」，不需要在這裡硬刪。
  const st = await ZM.status(keys);
  ready = keys.length > 0 && !st.missing.length;
  $('.acs-go').disabled = !ready || !!job;
  $('.acs-go').title = ready ? '' : '先在上面裝好模型';
  $('.acs-main').classList.toggle('soon', !ready);
}

function stageUI(stage, f) {
  const order = Object.keys(STAGES);
  root.querySelectorAll('.acs-stages span').forEach(s => {
    const i = order.indexOf(s.dataset.st), cur = order.indexOf(stage);
    s.className = i < cur ? 'done' : i === cur ? 'on' : '';
  });
  // 各階段占整體的比例（依實測時間）
  const W = { encode: [0, .04], compose: [.04, .34], diffuse: [.34, .9], decode: [.9, 1], done: [1, 1] }[stage] || [0, 0];
  const g = W[0] + (W[1] - W[0]) * f;
  $('.acs-bar i').style.width = (g * 100).toFixed(1) + '%';
  return g;
}


async function generate() {
  if (job || !ready) return;
  try { await startJob(); } catch (e) { toast('產生失敗：' + (e && e.message ? e.message : e), 'error'); console.error(e); }
}

async function startJob() {
  const p = store.project;
  if (p.tracks.length >= MAX_TRACKS) { toast(`軌道已經 ${p.tracks.length} 條（最多 ${MAX_TRACKS}），請先刪掉不用的軌道`, 'warn'); return; }
  if (!P.caption.trim()) { toast('先寫一句風格描述，或點幾個標籤', 'warn'); return; }
  if (P.refTrack && !readyEdit) { toast('翻唱要先在上面安裝「翻唱用的模型」（2 個檔，約 760 MB）', 'warn'); return; }
  if (P.randomSeed) { P.seed = Math.floor(Math.random() * 1e6); save(); fill(); }
  const ZM = await loadStore();
  if (!worker) {
    worker = new Worker(new URL('./acestep/worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = onMsg;
    worker.onerror = e => finish(new Error(e.message || '背景執行緒出錯'));
  }
  const opts = {
    caption: P.caption.trim(), lyrics: P.instrumental ? '[Instrumental]' : (P.lyrics.trim() || '[Instrumental]'),
    language: P.instrumental ? 'unknown' : P.lang,        // 官方：純音樂時語言一律 unknown，否則模型會硬唱
    instrumental: !!P.instrumental,
    autoDuration: !!P.autoDur, duration: P.autoDur ? 0 : P.duration,
    bpm: P.autoDur ? 0 : (P.bpm || Math.round(p.bpm)), keyscale: P.autoDur ? '' : `${P.key || 'C'} ${P.minor ? 'minor' : 'major'}`,
    timesignature: P.autoDur ? '' : (P.ts || `${p.sigNum}/${p.sigDen}`).replace(/\/4$/, ''),
    seed: P.seed, prefer: P.prefer,
  };
  // 翻唱：把參考軌第一段音檔的左右聲道交給引擎（它會算成音樂碼當條件）
  if (P.refTrack) {
    const t = store.track(P.refTrack);
    const clip = t && t.clips.find(c => c.bufferId && store.buffers.get(c.bufferId));
    const buf = clip && store.buffers.get(clip.bufferId);
    if (!buf) { toast('這條軌沒有可用的音檔，換一條或先取消翻唱', 'warn'); return; }
    // 模型讀 48 kHz；專案的 AudioContext 不是 48k 就先做線性重取樣
    const L0 = buf.getChannelData(0), R0 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L0;
    const L = resample48(L0, buf.sampleRate), R = L0 === R0 ? L : resample48(R0, buf.sampleRate);
    const from = Math.floor((clip.start ? (clip.offset || 0) : (clip.offset || 0)) * buf.sampleRate);
    const len = Math.min(buf.length - from, Math.max(8, P.autoDur ? 60 : P.duration) * buf.sampleRate);
    opts.ref = { left: L.slice(from, from + len), right: R.slice(from, from + len) };
    opts.refName = t.name;
  }
  job = { id: uid('ace'), t0: performance.now(), opts, startSec: engine.currentTime() || 0 };
  $('.acs-run').hidden = false; $('.acs-go').disabled = true; $('.acs-cancel').hidden = false;
  $('.acs-st').textContent = '載入模型…';
  stageUI('encode', 0);
  worker.postMessage({ type: 'generate', id: job.id, opts, base: base().href, manifest: await ZM.manifest(),
    vaeEp: localStorage.getItem('zhiyin-acestep-vae-ep') });
}

function onMsg({ data: m }) {
  if (m.type === 'vae-ep') { localStorage.setItem('zhiyin-acestep-vae-ep', m.ep); return; }
  if (!job || m.id !== job.id) return;
  if (m.type === 'progress') {
    const g = stageUI(m.stage, m.f);
    const el = (performance.now() - job.t0) / 1000, eta = g > 0.05 ? el / g - el : 0;
    const lbl = (job.opts.ref && m.stage === 'compose') ? '讀取參考音軌（翻唱）' : (STAGES[m.stage] || '');
    $('.acs-st').textContent = `${lbl}${m.f > 0 && m.f < 1 ? ` ${Math.round(m.f * 100)}%` : ''} · 已經 ${fmtS(el)}${eta > 0 ? `，大約還要 ${fmtS(eta)}` : ''}`;
  } else if (m.type === 'done') finish(null, m);
  else if (m.type === 'error') finish(m.aborted ? null : new Error(m.message), null, m.aborted);
}
const fmtS = s => s >= 90 ? `${Math.round(s / 60)} 分鐘` : `${Math.round(s)} 秒`;

function finish(err, res, aborted) {
  const j = job;
  job = null;
  $('.acs-cancel').hidden = true;
  $('.acs-go').disabled = !ready;
  if (aborted) { $('.acs-run').hidden = true; toast('已停止'); return; }
  if (err) {
    $('.acs-st').textContent = ''; $('.acs-run').hidden = true;
    const raw = String(err.message || err);
    // 模型檔不在這台瀏覽器裡（例如清單換過檔）：重新整理上面的安裝卡，直接叫使用者按安裝
    if (raw.includes('還沒安裝')) {
      renderModel().catch(() => {});
      toast('AI 作曲需要先下載模型：按視窗上方那張卡片的一鍵安裝，裝完再產生一次', 'warn');
      return;
    }
    // onnxruntime-web 的 wasm 後端出錯時常常只丟一串數字，補一句人看得懂的話
    const hint = /(?:^|：)\s*\d{6,}$/.test(raw)
      ? '（瀏覽器只回了錯誤碼：多半是這個後端跑不動這個模型或記憶體不足，請把整行訊息回報給我們）' : '';
    toast('AI 作曲失敗：' + raw + hint, 'error');
    return;
  }
  stageUI('done', 1);
  const buf = new AudioBuffer({ numberOfChannels: 2, length: res.left.length, sampleRate: 48000 });
  buf.copyToChannel(res.left, 0); buf.copyToChannel(res.right, 1);
  const name = `AI 作曲 #${j.opts.seed}`;
  addTrack(buf, name, j.startSec);
  history.unshift({ name, seed: j.opts.seed, caption: j.opts.caption, sec: buf.duration, ms: res.ms, ep: res.ep });
  history = history.slice(0, 6);
  renderHist();
  const m = res.meta || {};
  const ms = m.duration
    ? `AI 決定：${Math.round(m.duration)} 秒${m.bpm ? `、${m.bpm} BPM` : ''}${m.keyscale ? `、${m.keyscale}` : ''}${m.timesignature ? `、${m.timesignature}/4` : ''}。`
    : '';
  $('.acs-st').textContent = `完成：${buf.duration.toFixed(0)} 秒的歌，用了 ${fmtS(res.ms / 1000)}（${res.ep === 'webgpu' ? '顯示卡' : 'CPU'}）。${ms}已放進新軌道「${name}」。`;
  toast(`AI 作曲完成，已放進新軌道「${name}」（可以 Ctrl+Z 復原）`);
}

function addTrack(buf, name, start) {
  const p = store.project;
  store.checkpoint();
  const t = newTrack(p.tracks.length, 'audio');
  t.name = name; t.color = '#c08bff';
  const id = uid('buf');
  store.buffers.set(id, buf);
  store.bufferMeta.set(id, { name: `${name}.wav`, peaks: computePeaks(buf) });
  t.clips.push({ id: uid('clip'), bufferId: id, name, start: Math.max(0, start || 0), offset: 0, duration: buf.duration, gainDb: 0, fadeIn: 0, fadeOut: 0.5 });
  p.tracks.push(t);
  store.selection.trackId = t.id;
  store.selection.clipIds = new Set([t.clips[0].id]);
  store.changed('structure');
}

function renderHist() {
  $('.acs-hist').innerHTML = history.length ? `<h4 class="aiw-h">這次開啟產生過的</h4>` + history.map(h =>
    `<div class="acs-hrow"><b>${esc(h.name)}</b><span class="note">${h.sec.toFixed(0)} 秒 · ${fmtS(h.ms / 1000)} · ${esc(h.caption.slice(0, 70))}${h.caption.length > 70 ? '…' : ''}</span>
      <button type="button" class="tbtn ghost" data-seed="${h.seed}">用這個種子</button></div>`).join('') : '';
  root.querySelectorAll('.acs-hist [data-seed]').forEach(b => b.onclick = () => { P.seed = +b.dataset.seed; P.randomSeed = false; save(); fill(); });
}

export function toggleAceStep(force) {
  if (!root) build();
  open = force ?? !open;
  if (open && !P.bpm) Object.assign(P, projectMeta());
  root.classList.toggle('hidden', !open);
  if (open) { fill(); renderModel().catch(e => toast(e.message, 'error')); }
}
export const _acestepUI = { get P() { return P; }, generate, renderModel, get ready() { return ready; } };

// 安裝時每個檔都會發一次事件（45 個檔就 45 次），合併成一次查詢
let refreshTimer = 0;
document.addEventListener('zhiyin-model-changed', e => {
  if (!e.detail) return;
  if (e.detail.progress) return showDownloadChip(e.detail.progress);     // 下載進度（關掉視窗也看得到）
  if (!open || !(e.detail.group === GROUP || e.detail.key)) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => renderModel().catch(err => toast(err.message, 'error')), 200);
});

// 右下角的下載指示：視窗關掉後下載還會繼續，讓使用者知道進度（點一下把視窗叫回來）
let chipEl = null, chipT = 0, chipHideT = 0;
function showDownloadChip(p) {
  if (open) { if (chipEl) chipEl.hidden = true; return; }   // 視窗開著時安裝卡自己會顯示進度
  if (!chipEl) {
    chipEl = document.createElement('button');
    chipEl.type = 'button';
    chipEl.className = 'acs-dl';
    chipEl.onclick = () => toggleAceStep(true);
    document.body.appendChild(chipEl);
  }
  clearTimeout(chipHideT);
  const fmt = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : Math.round(n / 1048576) + ' MB';
  const done = p.phase === 'done' || p.phase === 'error';
  const now = performance.now();
  if (!done && now - chipT < 200) return;                  // 每 200 ms 最多更新一次
  chipT = now;
  const f = p.totalBytes ? Math.min(1, p.bytes / p.totalBytes) : 0;
  chipEl.hidden = false;
  chipEl.innerHTML = `<span class="acs-dlbar"><i style="width:${(f * 100).toFixed(1)}%"></i></span><span>${
    done ? (p.phase === 'done' ? 'AI 作曲模型安裝完成 ✓' : 'AI 作曲模型下載中斷，可再按一次續傳')
      : `AI 作曲模型下載中 ${p.done}/${p.total} 個檔 · ${fmt(p.bytes)} / ${fmt(p.totalBytes)}`}</span>`;
  chipEl.title = '點一下回到「AI 作曲」視窗';
  if (done) chipHideT = setTimeout(() => { if (chipEl) chipEl.hidden = true; }, p.phase === 'done' ? 2500 : 6000);
}
document.getElementById('btnAceStep')?.addEventListener('click', () => toggleAceStep());
if (location.hash.includes('acestep')) setTimeout(() => toggleAceStep(true), 0);
