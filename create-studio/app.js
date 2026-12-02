// 織音AI線上音樂創作 — 頁面邏輯
//
// 建置時 build_create_tool() 會把這支內嵌成 <script>（跟其他工具頁一樣，成品是單一 HTML）。
// 推論在 daw-studio/js/acestep/worker.js（背景執行緒）；模型由 assets/model-store.js 一鍵安裝。
// 這裡不碰 Web Audio：產生的音訊直接編成 WAV，用 <audio> 播放、給下載，
// 需要 MP3 或 .zyproj 時才即時編碼（省記憶體，也省掉一個 AudioContext）。
(function () {
  'use strict';

  const KEY = 'zhiyin-create';
  const GROUP = 'acestep-core';
  const SR = 48000;

  const TAGS = {
    曲風: ['pop', 'rock', 'ballad', 'electronic', 'hip hop', 'R&B', 'folk', 'jazz', 'lo-fi', 'anime', 'C-pop', 'orchestral', 'cinematic', 'EDM'],
    情緒: ['uplifting', 'emotional', 'melancholic', 'energetic', 'dreamy', 'dark', 'romantic', 'calm', 'epic', 'nostalgic'],
    樂器: ['piano', 'acoustic guitar', 'electric guitar', 'synth', 'strings', 'drums', 'bass', 'brass', 'erhu', 'guzheng', 'pipa', 'dizi'],
    人聲: ['female vocal', 'male vocal', 'duet', 'choir', 'rap', 'instrumental'],
    製作: ['warm', 'bright', 'punchy', 'spacious reverb', 'vintage', 'polished', 'acoustic', 'live'],
  };
  const SECTIONS = ['[Intro]', '[Verse]', '[Pre-Chorus]', '[Chorus]', '[Bridge]', '[Outro]', '[Instrumental]', '[Guitar Solo]', '[Drum Break]'];
  // 介面上的小標要寫成字串常值，page_i18n 的抽取器才看得到（樣板字串裡夾 HTML 會被當成程式碼跳過）
  const LABEL = { genre: '曲風', mood: '情緒', instr: '樂器', vocal: '人聲', prod: '製作', examples: '範例', sections: '插入段落' };
  const GROUP_LABEL = ['genre', 'mood', 'instr', 'vocal', 'prod'];
  const LANGS = [['zh', '中文'], ['en', 'English'], ['ja', '日本語'], ['ko', '한국어'], ['yue', '粵語'], ['es', 'Español'], ['fr', 'Français'], ['unknown', '自動']];
  const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const STAGES = { encode: '理解風格與歌詞', compose: '作曲（寫出音樂碼）', diffuse: '編曲與演奏', decode: '輸出聲音', done: '完成' };
  const EXAMPLES = [
    { name: '抒情', caption: 'warm C-pop ballad, female vocal, piano and strings, emotional, spacious reverb', lyrics: '[Verse]\n夜裡的燈還亮著\n我把想念寫成歌\n\n[Chorus]\n如果風能帶我走\n就把心事都交給星空', lang: 'zh', bpm: 76, key: 'A', minor: false, ts: '4/4' },
    { name: '流行搖滾', caption: 'energetic pop-rock, electric guitar, punchy drums, male vocal, anime opening', lyrics: '[Verse]\n奔跑吧 穿過黑夜\n心跳比雷聲更熱烈\n\n[Chorus]\n我們不會停下來\n把夢想唱到天亮', lang: 'zh', bpm: 150, key: 'E', minor: true, ts: '4/4' },
    { name: 'Lo-fi', caption: 'lo-fi hip hop, mellow piano, vinyl crackle, soft drums, instrumental, relaxing', lyrics: '[Instrumental]', lang: 'unknown', bpm: 82, key: 'F', minor: false, ts: '4/4' },
    { name: '國風', caption: 'traditional Chinese folk, guzheng and dizi, gentle percussion, cinematic, instrumental', lyrics: '[Instrumental]', lang: 'unknown', bpm: 90, key: 'D', minor: false, ts: '4/4' },
  ];

  const DEFAULTS = {
    caption: EXAMPLES[0].caption, lyrics: EXAMPLES[0].lyrics, lang: 'zh',
    instrumental: false, autoDur: true, duration: 30,
    bpm: '', key: '', minor: false, ts: '',
    seed: 0, randomSeed: true, prefer: 'auto',
  };
  let P = Object.assign({}, DEFAULTS);
  try { P = Object.assign(P, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) { /* noop */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (_) { /* noop */ } };

  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // 英文頁：示範歌詞與「AI 作曲 #種子」是 JS 塞進去的，assets/i18n-runtime.js 只換文字節點，
  // textarea.value 換不到，所以在這裡自己查一次字典（字典的鍵把換行寫成 \n）。
  function trText(s) {
    const T = window.__PAGE_I18N;
    if (!T) return s;
    const k = String(s);
    if (T[k] != null) return T[k];
    const esc2 = k.replace(/\n/g, '\\n');
    if (T[esc2] != null) return String(T[esc2]).replace(/\\n/g, '\n');
    return s;
  }
  const fmtS = s => (s >= 90 ? Math.round(s / 60) + ' 分鐘' : Math.round(s) + ' 秒');
  const fmtMB = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');

  // ── 路徑：站台根不能靠 import.meta.url 往上數層（來源與成品深度不同）──
  // 沿用 DAW 的做法：用建置時已改寫好的 <link rel="icon"> 反推 assets/，最可靠。
  function assetsDir() {
    const icon = document.querySelector('link[rel="icon"]');
    const href = icon ? new URL(icon.getAttribute('href'), document.baseURI).href : '';
    const m = href.match(/^(.*\/)assets\//);
    return m ? new URL(m[1] + 'assets/', href) : new URL('../assets/', document.baseURI);
  }
  const assets = assetsDir();
  const base = () => new URL('../', assets);              // 站台根（worker 拿它找 assets/vendor/…）
  const workerUrl = () => new URL('acestep/worker.js', document.baseURI);

  let worker = null, job = null, ready = false, ZM = null;
  let last = null;                                        // { left, right, meta, name, seed, ms, ep }
  let history = [];

  // ── 模型中心 ──
  function loadStore() {
    if (window.ZhiyinModels) return Promise.resolve(window.ZhiyinModels);
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = new URL('model-store.js', assets).href;
      s.onload = () => res(window.ZhiyinModels);
      s.onerror = () => rej(new Error('載入模型中心失敗'));
      document.head.appendChild(s);
    });
  }

  async function renderModel() {
    ZM = await loadStore();
    const box = $('#mc-model');
    if (!box.dataset.mounted) {
      box.dataset.mounted = '1';
      await ZM.mountSet(box, GROUP, {
        title: '音樂創作模型（ACE-Step 1.5）',
        titleEn: 'Music creation model (ACE-Step 1.5)',
        license: 'Apache-2.0',
        why: '只有第一次要下載；之後存在這個瀏覽器裡，不會再連網。建議用 Chrome 或 Edge，硬碟至少留 5 GB。',
        whyEn: 'Downloaded once; afterwards it lives in this browser and nothing connects. Chrome or Edge recommended, with at least 5 GB of free disk space.',
      });
    }
    const keys = await ZM.groupKeys(GROUP);
    // 清掉舊版文字編碼器（q8／舊 f16）留下的檔，別讓它們繼續佔空間。
    // 只在「清單裡真的沒有它」時才刪，避免把剛裝好的檔砍掉。
    for (const k of ['ace-qwen3-text-q8', 'ace-qwen3-text-f16'])
      if (!keys.includes(k)) await ZM.del(k).catch(() => {});
    const st = await ZM.status(keys);
    ready = keys.length > 0 && !st.missing.length;
    updateGo();
  }

  // ── 介面 ──
  function renderTags() {
    $('#mc-tags').innerHTML = Object.entries(TAGS).map(([g, list], gi) =>
      `<div class="mc-tagrow"><b>${LABEL[GROUP_LABEL[gi]] || g}</b>${list.map(t =>
        `<button type="button" class="mc-tag" data-tag="${esc(t)}" aria-pressed="false">${esc(t)}</button>`).join('')}</div>`
    ).join('');
    $('#mc-tags').querySelectorAll('.mc-tag').forEach(b => { b.onclick = () => toggleTag(b.dataset.tag); });
  }

  function renderExamples() {
    $('#mc-examples').innerHTML = `<span class="mc-chips-label">${LABEL.examples}</span>${EXAMPLES.map((e, i) =>
      `<button type="button" class="mc-chip" data-i="${i}">${e.name}</button>`).join('')}`;
    $('#mc-examples').querySelectorAll('[data-i]').forEach(b => {
      b.onclick = () => {
        const e = EXAMPLES[+b.dataset.i];
        Object.assign(P, { caption: trText(e.caption), lyrics: trText(e.lyrics), lang: e.lang, bpm: e.bpm, key: e.key, minor: e.minor, ts: e.ts,
          instrumental: /\[Instrumental\]/i.test(e.lyrics) });
        save(); fill();
      };
    });
  }

  function renderSections() {
    $('#mc-sections').innerHTML = `<span class="mc-chips-label">${LABEL.sections}</span>${SECTIONS.map(s =>
      `<button type="button" class="mc-chip is-code" data-s="${s}">${s}</button>`).join('')}`;
    $('#mc-sections').querySelectorAll('[data-s]').forEach(b => { b.onclick = () => insertSection(b.dataset.s); });
  }

  function fill() {
    $('#mc-caption').value = P.caption;
    $('#mc-lyrics').value = P.lyrics;
    $('#mc-lang').value = P.lang;
    $('#mc-dur').value = P.duration;
    $('#mc-autodur').checked = !!P.autoDur;
    $('#mc-bpm').value = P.bpm === '' || P.bpm == null ? '' : P.bpm;
    $('#mc-key').value = P.key || '';
    $('#mc-minor').value = String(!!P.minor);
    $('#mc-ts').value = P.ts || '';
    $('#mc-seed').value = P.seed;
    $('#mc-randseed').checked = !!P.randomSeed;
    $('#mc-prefer').value = P.prefer;
    $('#mc-instrumental').checked = !!P.instrumental;
    markTags(); applyInstrumental(); applyAutoDur(); renderEst();
  }

  // 「交給 AI」時 BPM／調性／拍號由模型決定，不該讓使用者填
  function applyAutoDur() {
    const on = !!P.autoDur;
    for (const id of ['#mc-bpm', '#mc-key', '#mc-minor', '#mc-ts']) {
      const el = $(id); if (!el) continue;
      el.disabled = on; el.style.opacity = on ? .4 : 1;
    }
  }

  function markTags() {
    const have = new Set(String(P.caption).split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
    $('#mc-tags').querySelectorAll('.mc-tag').forEach(b => {
      const on = have.has(b.dataset.tag.toLowerCase());
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function toggleTag(t) {
    const parts = String(P.caption).split(',').map(s => s.trim()).filter(Boolean);
    const i = parts.findIndex(p => p.toLowerCase() === t.toLowerCase());
    if (i >= 0) parts.splice(i, 1); else parts.push(t);
    P.caption = parts.join(', ');
    save(); $('#mc-caption').value = P.caption; markTags(); syncInstrumental();
  }

  function insertSection(s) {
    const ta = $('#mc-lyrics');
    const a = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    const v = ta.value;
    const pre = a > 0 && v[a - 1] !== '\n' ? '\n\n' : '';
    ta.value = v.slice(0, a) + pre + s + '\n' + v.slice(a);
    ta.selectionStart = ta.selectionEnd = a + pre.length + s.length + 1;
    ta.focus(); P.lyrics = ta.value; save();
  }

  // 描述裡寫了 instrumental，就是不要人聲——順手把「純音樂」勾起來（不然歌詞照樣送出去）
  function syncInstrumental() {
    if (P.instrumental || !/\binstrumental\b/i.test(P.caption)) return;
    P.instrumental = true; save();
    $('#mc-instrumental').checked = true;
    applyInstrumental();
  }

  function applyInstrumental() {
    const on = !!P.instrumental;
    const ta = $('#mc-lyrics');
    ta.disabled = on; ta.style.opacity = on ? .45 : 1;
    const box = $('#mc-sections');
    box.style.opacity = on ? .45 : 1;
    box.querySelectorAll('button').forEach(b => { b.disabled = on; });
  }

  function renderEst() {
    const slider = $('#mc-dur');
    slider.disabled = !!P.autoDur;
    $('#mc-durval').textContent = P.autoDur ? '交給 AI' : `${P.duration} 秒`;
    // 實測（Intel Iris Xe 內顯）：作曲約 0.7 秒／每秒音樂、編曲約 6 秒／每秒音樂；獨立顯卡快 5–10 倍
    const gpu = 'gpu' in navigator && P.prefer !== 'cpu';
    const m = gpu ? [0.5, 4] : [3, 30];
    const sec = (P.autoDur ? 45 : P.duration) + (P.autoDur ? 20 : 0);
    const lo = Math.round(sec * m[0] * 0.4 / 60 + sec * m[1] * 0.25 / 60);
    const hi = Math.round(sec * (m[0] + m[1]) / 60) + 1;
    $('#mc-est').innerHTML = `${P.autoDur ? '長度由 AI 決定（通常 20–60 秒）' : `${P.duration} 秒的歌`}`
      + `大約要 <b>${Math.max(1, lo)}–${hi} 分鐘</b>（${gpu ? '顯示卡越好越快' : '<b>沒有 WebGPU，只能用 CPU，會非常慢</b>'}）。`
      + `產生時可以先去做別的事。`;
  }

  function updateGo() {
    const b = $('#mc-go');
    b.disabled = !ready || !!job;
    b.title = ready ? '' : '先在上面裝好模型';
  }

  function stageUI(stage, f) {
    const order = Object.keys(STAGES);
    const cur = order.indexOf(stage);
    $('#mc-stages').querySelectorAll('.mc-stage').forEach(s => {
      const i = order.indexOf(s.dataset.st);
      s.className = 'mc-stage' + (i < cur ? ' done' : i === cur ? ' on' : '');
    });
    const W = { encode: [0, .04], compose: [.04, .34], diffuse: [.34, .9], decode: [.9, 1], done: [1, 1] }[stage] || [0, 0];
    const g = W[0] + (W[1] - W[0]) * f;
    $('#mc-bar').style.width = (g * 100).toFixed(1) + '%';
    return g;
  }

  // ── 產生 ──
  async function generate() {
    if (job || !ready) return;
    if (!String(P.caption).trim()) { $('#mc-caption').focus(); return; }
    if (P.randomSeed) { P.seed = Math.floor(Math.random() * 1e6); save(); fill(); }
    const ZM2 = await loadStore();
    if (!worker) {
      worker = new Worker(workerUrl(), { type: 'module' });
      worker.onmessage = onMsg;
      worker.onerror = e => finish(new Error(e.message || '背景執行緒出錯'));
    }
    const opts = {
      caption: String(P.caption).trim(),
      lyrics: P.instrumental ? '[Instrumental]' : (String(P.lyrics).trim() || '[Instrumental]'),
      language: P.instrumental ? 'unknown' : P.lang,          // 官方：純音樂時語言一律 unknown，否則模型會硬唱
      instrumental: !!P.instrumental,
      autoDuration: !!P.autoDur,
      duration: P.autoDur ? 0 : +P.duration,
      bpm: P.autoDur ? 0 : (+P.bpm || 0),
      keyscale: P.autoDur || !P.key ? '' : `${P.key} ${P.minor ? 'minor' : 'major'}`,
      timesignature: P.autoDur || !P.ts ? '' : P.ts.replace(/\/4$/, ''),
      seed: +P.seed || 0,
      prefer: P.prefer,
    };
    job = { id: 'job' + Date.now(), t0: performance.now(), opts };
    $('#mc-progress').hidden = false;
    $('#mc-cancel').hidden = false;
    $('#mc-status').textContent = '載入模型…';
    $('#mc-result').hidden = true;
    stageUI('encode', 0);
    updateGo();
    worker.postMessage({
      type: 'generate', id: job.id, opts,
      base: base().href, manifest: await ZM2.manifest(),
      vaeEp: localStorage.getItem('zhiyin-create-vae-ep'),
    });
  }

  function onMsg({ data: m }) {
    if (m.type === 'vae-ep') { try { localStorage.setItem('zhiyin-create-vae-ep', m.ep); } catch (_) {} return; }
    if (!job || m.id !== job.id) return;
    if (m.type === 'progress') {
      const g = stageUI(m.stage, m.f);
      const el = (performance.now() - job.t0) / 1000;
      const eta = g > 0.05 ? el / g - el : 0;
      $('#mc-status').textContent = `${STAGES[m.stage] || ''}${m.f > 0 && m.f < 1 ? ` ${Math.round(m.f * 100)}%` : ''}`
        + ` · 已經 ${fmtS(el)}${eta > 0 ? `，大約還要 ${fmtS(eta)}` : ''}`;
    } else if (m.type === 'done') finish(null, m);
    else if (m.type === 'error') finish(m.aborted ? null : new Error(m.message), null, m.aborted);
  }

  function finish(err, res, aborted) {
    const j = job;
    job = null;
    $('#mc-cancel').hidden = true;
    updateGo();
    if (aborted) { $('#mc-progress').hidden = true; $('#mc-status').textContent = '已停止'; return; }
    if (err) {
      $('#mc-status').textContent = '';
      const raw = String(err.message || err);
      if (raw.includes('還沒安裝')) { renderModel().catch(() => {}); $('#mc-status').textContent = '模型還沒裝好：按上面那張卡片的一鍵安裝，裝完再創作一次。'; return; }
      const hint = /(?:^|：)\s*\d{6,}$/.test(raw)
        ? '（瀏覽器只回了錯誤碼：多半是這個後端跑不動這個模型或記憶體不足）' : '';
      $('#mc-status').textContent = '創作失敗：' + raw + hint;
      return;
    }
    stageUI('done', 1);

    const name = trText('AI 作曲') + ` #${j.opts.seed}`;
    last = { left: res.left, right: res.right, meta: res.meta || {}, name, seed: j.opts.seed,
             ms: res.ms, ep: res.ep, caption: j.opts.caption };
    showResult();
    history.unshift({ name, seed: j.opts.seed, sec: res.left.length / SR, caption: j.opts.caption, ms: res.ms });
    history = history.slice(0, 6);
    renderHist();
  }

  // ── 結果 ──
  let wavBlob = null, wavUrl = null;

  function showResult() {
    const sec = last.left.length / SR;
    $('#mc-audio').src = buildWavUrl();
    $('#mc-dl-wav').href = wavUrl;
    $('#mc-dl-wav').setAttribute('download', last.name + '.wav');
    $('#mc-dl-mp3').removeAttribute('href');
    const m = last.meta || {};
    const ai = [
      m.duration ? `${Math.round(m.duration)} 秒` : '',
      m.bpm ? `${m.bpm} BPM` : '',
      m.keyscale || '',
      m.timesignature ? `${m.timesignature}/4` : '',
    ].filter(Boolean).join('・');
    $('#mc-meta').innerHTML =
      `${sec.toFixed(1)} 秒・${fmtMB(wavBlob.size)}（WAV 16-bit 48 kHz 立體聲）`
      + `・算了 ${fmtS(last.ms / 1000)}（${last.ep === 'webgpu' ? '顯示卡' : 'CPU'}）`
      + (ai ? `<br>AI 決定：${esc(ai)}` : '')
      + `<br><span class="mc-hmeta">${esc(last.caption)}</span>`;
    $('#mc-result').hidden = false;
    $('#mc-progress').hidden = false;
    $('#mc-status').textContent = `完成：${sec.toFixed(0)} 秒。可以試聽、下載，或送進編曲工具繼續編輯。`;
    $('#mc-result').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function buildWavUrl() {
    if (wavUrl) URL.revokeObjectURL(wavUrl);
    wavBlob = encodeWav16(last.left, last.right, SR);
    wavUrl = URL.createObjectURL(wavBlob);
    return wavUrl;
  }

  // WAV（16-bit PCM 立體聲）：自己寫，不依賴任何程式庫
  function encodeWav16(left, right, sr) {
    const n = left.length, ch = 2, bytes = n * ch * 2;
    const ab = new ArrayBuffer(44 + bytes), v = new DataView(ab);
    let p = 0;
    const str = s => { for (let i = 0; i < s.length; i++) v.setUint8(p++, s.charCodeAt(i)); };
    const u32 = x => { v.setUint32(p, x, true); p += 4; };
    const u16 = x => { v.setUint16(p, x, true); p += 2; };
    str('RIFF'); u32(36 + bytes); str('WAVE'); str('fmt '); u32(16); u16(1); u16(ch);
    u32(sr); u32(sr * ch * 2); u16(ch * 2); u16(16);
    str('data'); u32(bytes);
    const clamp = x => Math.max(-1, Math.min(1, x));
    for (let i = 0; i < n; i++) {
      v.setInt16(p, Math.round(clamp(left[i]) * 32767), true); p += 2;
      v.setInt16(p, Math.round(clamp(right[i]) * 32767), true); p += 2;
    }
    return new Blob([ab], { type: 'audio/wav' });
  }

  // MP3：按下去才載入 lamejs 與編碼（一首 3 分鐘的歌要幾秒）
  function loadScript(url) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = url; s.onload = () => res(); s.onerror = () => rej(new Error('程式庫載入失敗：' + url));
      document.head.appendChild(s);
    });
  }

  async function downloadMp3() {
    if (!last) return;
    const btn = $('#mc-dl-mp3');
    const old = btn.textContent;
    btn.textContent = '正在編碼…';
    btn.disabled = true;
    try {
      if (!window.lamejs) await loadScript(new URL('vendor/lamejs/lame.min.js', assets).href);
      if (!window.lamejs) throw new Error('MP3 編碼器載入失敗');
      const enc = new window.lamejs.Mp3Encoder(2, SR, 192);
      const toI16 = (f, out) => { for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); out[i] = s < 0 ? s * 0x8000 : s * 0x7fff; } return out; };
      const block = 1152 * 16, parts = [];
      const L = last.left, R = last.right;
      for (let i = 0; i < L.length; i += block) {
        const n = Math.min(block, L.length - i);
        const l = toI16(L.subarray(i, i + n), new Int16Array(n));
        const r = toI16(R.subarray(i, i + n), new Int16Array(n));
        const out = enc.encodeBuffer(l, r);
        if (out.length) parts.push(new Uint8Array(out));
        if ((i / block) % 40 === 0) await new Promise(res2 => setTimeout(res2));
      }
      const tail = enc.flush();
      if (tail.length) parts.push(new Uint8Array(tail));
      triggerDownload(new Blob(parts, { type: 'audio/mpeg' }), last.name + '.mp3');
    } catch (e) {
      $('#mc-status').textContent = 'MP3 編碼失敗：' + (e.message || e) + '（可以改下載 WAV）';
    } finally {
      btn.textContent = old;
      btn.disabled = false;
    }
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // .zyproj 的 project.json：一軌音訊、速度與拍號照 AI 回報的（沒有就用 120 / 4/4）。
  // 欄位要跟 daw-studio/js/state.js 的 newProject()/newTrack() 一致，少了會讀到 undefined。
  function buildProject({ name, bufId, duration, bpm, sigNum }) {
    return {
      app: 'zhiyin-daw', version: 5,
      name,
      bpm: bpm ? +bpm : 120,
      sigNum: sigNum ? +sigNum : 4,
      sigDen: 4,
      masterDb: 0,
      loop: { on: false, start: 0, end: 8 },
      metronome: false, countIn: false, snap: true,
      chords: [], chordKey: null, chordView: 0, showChords: false,
      sections: [], showSections: false,
      tracks: [{
        id: 'trk_' + Math.random().toString(36).slice(2, 10),
        kind: 'audio', name, color: '#c08bff',
        volumeDb: 0, pan: 0, mute: false, solo: false, arm: false, monitor: false,
        inserts: [], sends: [-60, -60], auto: {},
        clips: [{
          id: 'clip_' + Math.random().toString(36).slice(2, 10),
          bufferId: bufId, name,
          start: 0, offset: 0, duration,
          gainDb: 0, fadeIn: 0, fadeOut: 0.5,
        }],
      }],
      audio: { [bufId]: { name: name + '.wav' } },
      video: {},
    };
  }

  // zip（project.json + audio/<id>.wav）＝織音專案的檔案格式
  async function packZyproj(project, wav) {
    if (!window.JSZip) await loadScript(new URL('vendor/jszip.min.js', assets).href);
    if (!window.JSZip) throw new Error('JSZip 載入失敗');
    const zip = new window.JSZip();
    const bufId = Object.keys(project.audio)[0];
    zip.file(`audio/${bufId}.wav`, wav);
    zip.file('project.json', JSON.stringify(project));
    return zip.generateAsync({ type: 'blob', compression: 'STORE' });
  }

  async function sendToDaw() {
    if (!last) return;
    const btn = $('#mc-todaw');
    const old = btn.textContent;
    btn.textContent = '正在打包…';
    btn.disabled = true;
    try {
      const m = last.meta || {};
      const bufId = 'buf_' + Math.random().toString(36).slice(2, 10);
      const project = buildProject({
        name: last.name, bufId, duration: last.left.length / SR,
        bpm: m.bpm, sigNum: m.timesignature ? String(m.timesignature).split('/')[0] : 0,
      });
      const blob = await packZyproj(project, wavBlob);
      triggerDownload(blob, last.name + '.zyproj');
      $('#mc-status').textContent = '已下載 .zyproj：打開「織音AI線上編曲製作」→ 檔案 → 開啟，選這個檔。';
    } catch (e) {
      $('#mc-status').textContent = '打包 .zyproj 失敗：' + (e.message || e);
    } finally {
      btn.textContent = old;
      btn.disabled = false;
    }
  }

  function renderHist() {
    const card = $('#mc-hist-card');
    card.hidden = !history.length;
    $('#mc-hist').innerHTML = history.map((h, i) => `
      <div class="mc-hrow">
        <b>${esc(h.name)}</b>
        <span class="mc-hmeta">${h.sec.toFixed(0)} 秒・算了 ${fmtS(h.ms / 1000)}・${esc(h.caption.slice(0, 60))}${h.caption.length > 60 ? '…' : ''}</span>
        <button type="button" class="mc-btn" data-seed="${h.seed}" data-i="${i}">用這個種子</button>
      </div>`).join('');
    $('#mc-hist').querySelectorAll('[data-seed]').forEach(b => {
      b.onclick = () => { P.seed = +b.dataset.seed; P.randomSeed = false; save(); fill(); $('#mc-go').scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    });
  }

  // ── 綁事件 ──
  function bind() {
    $('#mc-caption').addEventListener('input', e => { P.caption = e.target.value; save(); markTags(); syncInstrumental(); });
    $('#mc-lyrics').addEventListener('input', e => { P.lyrics = e.target.value; save(); });
    $('#mc-instrumental').addEventListener('change', e => {
      P.instrumental = e.target.checked;
      if (P.instrumental && !/\binstrumental\b/i.test(P.caption)) {
        P.caption = [String(P.caption).trim(), 'instrumental'].filter(Boolean).join(', ');
        $('#mc-caption').value = P.caption; markTags();
      }
      save(); applyInstrumental();
    });
    $('#mc-lang').addEventListener('change', e => { P.lang = e.target.value; save(); });
    $('#mc-dur').addEventListener('input', e => { P.duration = +e.target.value; save(); renderEst(); });
    $('#mc-autodur').addEventListener('change', e => { P.autoDur = e.target.checked; save(); applyAutoDur(); renderEst(); });
    $('#mc-bpm').addEventListener('input', e => { P.bpm = e.target.value; save(); });
    $('#mc-key').addEventListener('change', e => { P.key = e.target.value; save(); });
    $('#mc-minor').addEventListener('change', e => { P.minor = e.target.value === 'true'; save(); });
    $('#mc-ts').addEventListener('change', e => { P.ts = e.target.value; save(); });
    $('#mc-seed').addEventListener('input', e => { P.seed = +e.target.value || 0; save(); });
    $('#mc-randseed').addEventListener('change', e => { P.randomSeed = e.target.checked; save(); });
    $('#mc-prefer').addEventListener('change', e => { P.prefer = e.target.value; save(); renderEst(); });

    $('#mc-go').onclick = generate;
    $('#mc-cancel').onclick = () => { if (job && worker) worker.postMessage({ type: 'cancel', id: job.id }); };
    $('#mc-dl-mp3').addEventListener('click', e => { e.preventDefault(); downloadMp3(); });
    $('#mc-todaw').onclick = sendToDaw;
    $('#mc-again').onclick = () => {
      P.seed = Math.floor(Math.random() * 1e6); P.randomSeed = true; save(); fill();
      $('#mc-go').scrollIntoView({ block: 'center', behavior: 'smooth' });
      generate();
    };
  }

  function initSelects() {
    $('#mc-lang').innerHTML = LANGS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    $('#mc-key').innerHTML = `<option value="">自動</option>` + KEYS.map(k => `<option value="${k}">${k}</option>`).join('');
    $('#mc-stages').innerHTML = Object.entries(STAGES).filter(([k]) => k !== 'done')
      .map(([k, n]) => `<span class="mc-stage" data-st="${k}">${n}</span>`).join('');
  }

  // 安裝時每個檔都會發一次事件（45 個檔就 45 次），合併成一次查詢
  let refreshTimer = 0;
  document.addEventListener('zhiyin-model-changed', e => {
    if (!e.detail || e.detail.progress) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => renderModel().catch(() => {}), 200);
  });

  // 無頭檢查用（正式頁面沒有副作用）：驗 WAV 編碼與 .zyproj 內容
  window.__mcTest = { encodeWav16, buildProject, packZyproj, get P() { return P; } };

  initSelects();
  renderTags();
  renderExamples();
  renderSections();
  bind();
  fill();
  mountRhyme();

  // 押韻小幫手：跟 DAW 的 AI 作曲視窗共用同一支（建置時複製到 /tools/create/rhyme-ui.js），
  // 資料在 assets/rhyme/，第一次用到才抓。
  async function mountRhyme() {
    const box = $('#mc-rhyme');
    if (!box) return;
    try {
      const mod = await import(new URL('rhyme-ui.js', document.baseURI).href);
      const panel = mod.createRhyme({
        base,
        ta: '#mc-lyrics',
        getLines: () => $('#mc-lyrics').value,
        insert: text => {
          const ta = $('#mc-lyrics');
          const a = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
          const v = ta.value;
          ta.value = v.slice(0, a) + text + v.slice(ta.selectionEnd == null ? a : ta.selectionEnd);
          ta.selectionStart = ta.selectionEnd = a + text.length;
          ta.focus();
          P.lyrics = ta.value; save();
        },
      });
      panel.mount(box);
      panel.refresh().catch(() => {});
    } catch (e) {
      box.innerHTML = '';
    }
  }

  // 英文頁的字典是這支 script 之後才注入的，等它到位再把示範歌詞換成英文
  document.addEventListener('DOMContentLoaded', () => {
    if (!window.__PAGE_I18N) return;
    const ly = trText(P.lyrics), cap = trText(P.caption);
    if (ly === P.lyrics && cap === P.caption) return;
    P.lyrics = ly; P.caption = cap; save(); fill();
  });
  renderModel().catch(err => {
    const box = $('#mc-model');
    if (box) box.innerHTML = `<p class="mc-model-empty">模型中心載入失敗：${esc(err.message || err)}</p>`;
  });
})();
