/* 課程互動小工具（沒有任何連線、不上傳）：
 *   <div class="cw" data-cw="keys|interval|chord|fretboard|harmonics|pitch|scale|circle|rhythm" data-json='{...}'></div>
 *
 * 聲音全部在瀏覽器裡即時合成：鋼琴／撥弦用 Karplus-Strong，測驗用加諧波的正弦疊音。
 * 第一次點擊才建立 AudioContext（瀏覽器要求使用者手勢）。
 */
(function () {
  'use strict';
  const EN = /^en\b/i.test(document.documentElement.lang || '') || document.documentElement.lang === 'en';
  const T = (zh, en) => (EN ? en : zh);
  const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);
  const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const DEG = ['1', '♭2', '2', '♭3', '3', '4', '♭5', '5', '♭6', '6', '♭7', '7'];
  const SOLFEGE = ['Do', 'Di', 'Re', 'Me', 'Mi', 'Fa', 'Fi', 'Sol', 'Le', 'La', 'Te', 'Ti'];
  const nameOf = m => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  // 音階要照「每個字母各用一次」拼：F 自然小音階是 F G A♭ B♭ C D♭ E♭，不是 F G A♭ B♭ C C♯ E♭
  const LETTER = 'CDEFGAB', LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const PC_LETTER = [0, 0, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];   // 音的字母（不分升降）
  function scaleNames(rootMidi, steps) {
    const li0 = PC_LETTER[((rootMidi % 12) + 12) % 12];
    return steps.map((s, i) => {
      const m = rootMidi + s, letter = LETTER[(li0 + i) % 7];
      let d = (((m % 12) + 12) % 12 - LETTER_PC[letter] + 12) % 12;
      if (d > 6) d -= 12;
      const acc = d === 0 ? '' : d > 0 ? '♯'.repeat(d) : '♭'.repeat(-d);
      return letter + acc + (Math.floor(m / 12) - 1);
    });
  }
  const degOf = m => DEG[((m % 12) + 12) % 12];
  const solOf = m => SOLFEGE[((m % 12) + 12) % 12];

  // ── 音訊 ──────────────────────────────────────────────
  let ctx = null, master = null, armed = false;
  function arm() { armed = true; }
  function audio() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = 0.8;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  const ksCache = new Map();
  function pluckBuf(freq, dur, bright) {
    const c = audio();
    const key = freq.toFixed(2) + '|' + dur + '|' + bright;
    if (ksCache.has(key)) return ksCache.get(key);
    const sr = c.sampleRate;
    const N = Math.max(2, Math.round(sr / freq));
    const n = Math.max(64, Math.round(sr * dur));
    const buf = c.createBuffer(1, n, sr);
    const out = buf.getChannelData(0);
    const ring = new Float32Array(N);
    let lp = 0;
    const coef = 0.1 + 0.5 * bright;
    for (let i = 0; i < N; i++) { lp += (Math.random() * 2 - 1 - lp) * coef; ring[i] = lp; }
    const per = Math.pow(0.5, 1 / Math.max(1, freq * dur * 0.6));
    let idx = 0;
    for (let i = 0; i < n; i++) {
      const cur = ring[idx], nxt = ring[(idx + 1) % N];
      out[i] = cur;
      ring[idx] = (cur + nxt) * 0.5 * per;
      idx = (idx + 1) % N;
    }
    let mx = 0;
    for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(out[i]));
    if (mx > 0.001) for (let i = 0; i < n; i++) out[i] *= 0.85 / mx;
    const v = { buf, rate: freq * N / c.sampleRate };
    if (ksCache.size > 64) ksCache.delete(ksCache.keys().next().value);
    ksCache.set(key, v);
    return v;
  }
  function playPluck(midi, when = 0, dur = 2.2, bright = 0.6, gain = 0.9) {
    if (!armed) return null;
    const c = audio();
    const ks = pluckBuf(midiHz(midi), dur, bright);
    const src = c.createBufferSource();
    src.buffer = ks.buf; src.playbackRate.value = ks.rate;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(g).connect(master);
    src.start(c.currentTime + when);
    return src;
  }
  function playTone(midi, when = 0, dur = 0.6, gain = 0.25, type = 'sine') {
    if (!armed) return null;
    const c = audio();
    const t0 = c.currentTime + when;
    const osc = c.createOscillator();
    osc.type = type; osc.frequency.value = midiHz(midi);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
    return osc;
  }
  // 加諧波的和弦（測驗用，比單一正弦厚）
  function playChord(midis, when = 0, dur = 1.2, gain = 0.14) {
    if (!armed) return null;
    const c = audio();
    const t0 = c.currentTime + when;
    midis.forEach(m => {
      [1, 2, 3, 4].forEach((h, i) => {
        const osc = c.createOscillator();
        osc.type = 'sine'; osc.frequency.value = midiHz(m) * h;
        const g = c.createGain();
        const a = gain / (i + 1.6);
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(a, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g).connect(master);
        osc.start(t0); osc.stop(t0 + dur + 0.05);
      });
    });
  }

  // ── 共用 UI ───────────────────────────────────────────
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  function head(box, title, sub) {
    const h = el('div', 'cw-head');
    h.appendChild(el('span', 'cw-title', title));
    if (sub) h.appendChild(el('span', 'cw-sub', sub));
    box.appendChild(h);
    return h;
  }
  function cfg(box, dflt) {
    try { return Object.assign({}, dflt, JSON.parse(box.dataset.json || '{}')); }
    catch (_) { return Object.assign({}, dflt); }
  }

  // ── 鍵盤（給多個 widget 共用） ────────────────────────
  function keyboard(cfg) {
    const lo = cfg.lo ?? 60, n = cfg.n ?? 25, labels = cfg.labels || 'note';
    const hl = new Set(cfg.highlight || []);
    const box = el('div', 'cw-kb');
    const whites = [], blacks = [];
    for (let m = lo; m < lo + n; m++) ([1, 3, 6, 8, 10].includes(m % 12) ? blacks : whites).push(m);
    const W = 100 / whites.length;
    const label = m => labels === 'solfege' ? solOf(m) : labels === 'degree' ? degOf(m) : nameOf(m);
    whites.forEach((m, i) => {
      const d = el('div', 'w' + (hl.has(m % 12) || hl.has(m) ? ' hl' : ''),
        `<span>${m % 12 === 0 ? nameOf(m) : (labels === 'solfege' ? solOf(m) : labels === 'degree' ? degOf(m) : nameOf(m))}</span>`);
      d.style.left = (i * W) + '%'; d.style.width = W + '%'; d.dataset.m = m;
      d.title = label(m);
      box.appendChild(d);
    });
    blacks.forEach(m => {
      const i = whites.indexOf(m - 1);
      // 鍵盤從黑鍵開始／結束時，外側那個黑鍵沒有左邊的白鍵靠，會掛到框外，直接不畫
      if (i < 0 || i + 1 >= whites.length) return;
      const d = el('div', 'b' + (hl.has(m % 12) || hl.has(m) ? ' hl' : ''));
      d.style.left = ((i + 1) * W - W * 0.29) + '%'; d.style.width = (W * 0.58) + '%';
      d.dataset.m = m; d.title = label(m);
      box.appendChild(d);
    });
    // 手機上 25 個鍵會擠成一條，包一層可以左右滑；桌機寬度夠就不會有捲軸
    box.style.minWidth = Math.max(whites.length * 26, 240) + 'px';
    const wrap = el('div', 'cw-kbwrap');
    wrap.appendChild(box);
    return { box: wrap, whites, label, kb: box };
  }

  // ── ① 可彈的鍵盤 ──────────────────────────────────────
  function widgetKeys(box) {
    const c = cfg(box, { lo: 60, n: 25, labels: 'note', highlight: [60, 64, 67], sound: 'pluck' });
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('彈彈看', 'Play it'), T('點琴鍵聽聲音；滑過去的相鄰音聽起來就是半音', 'Click a key; neighbours are a semitone apart'));
    const kb = keyboard(c);
    box.appendChild(kb.box);
    const info = el('div', 'cw-row');
    info.style.marginTop = '6px';
    info.innerHTML = `<span class="cw-note">${T('目前：', 'Now: ')}<b class="cw-cur">—</b></span>`;
    box.appendChild(info);
    const cur = info.querySelector('.cw-cur');
    const down = (e) => {
      const k = e.target.closest('[data-m]');
      if (!k) return;
      const m = Number(k.dataset.m);
      k.classList.add('down');
      cur.textContent = `${kb.label(m)}（${nameOf(m)}）`;
      if (c.sound === 'tone') playTone(m, 0, 0.8, 0.2); else playPluck(m, 0, 2.0, 0.6);
    };
    kb.box.addEventListener('pointerdown', down);
    kb.box.addEventListener('pointerup', e => {
      const k = e.target.closest('[data-m]');
      if (k) k.classList.remove('down');
    });
    kb.box.addEventListener('pointerleave', () => kb.box.querySelectorAll('.down').forEach(x => x.classList.remove('down')));
  }

  // ── ② 音程聽辨 ────────────────────────────────────────
  const INTERVALS = [
    { st: 1, zh: '小二度', en: 'minor 2nd' }, { st: 2, zh: '大二度', en: 'major 2nd' },
    { st: 3, zh: '小三度', en: 'minor 3rd' }, { st: 4, zh: '大三度', en: 'major 3rd' },
    { st: 5, zh: '純四度', en: 'perfect 4th' }, { st: 6, zh: '三全音', en: 'tritone' },
    { st: 7, zh: '純五度', en: 'perfect 5th' }, { st: 8, zh: '小六度', en: 'minor 6th' },
    { st: 9, zh: '大六度', en: 'major 6th' }, { st: 10, zh: '小七度', en: 'minor 7th' },
    { st: 11, zh: '大七度', en: 'major 7th' }, { st: 12, zh: '純八度', en: 'octave' },
  ];
  function widgetInterval(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    const c = cfg(box, { pool: [2, 3, 4, 5, 7, 9, 12], root: 60, style: 'melodic' });
    head(box, T('音程聽辨', 'Interval ear training'), T('先聽兩個音，再選出它們的距離', 'Listen to two notes, then name the distance'));
    const score = el('span', 'cw-score', `${T('答對', 'Score')} <b>0</b> / 0`);
    box.querySelector('.cw-head').appendChild(score);
    const row = el('div', 'cw-row');
    const playBtn = el('button', 'cw-btn primary', T('▶ 聽一次', '▶ Play'));
    const againBtn = el('button', 'cw-btn', T('再聽一次', 'Again'));
    row.append(playBtn, againBtn);
    box.appendChild(row);
    const opts = el('div', 'cw-opts');
    box.appendChild(opts);
    const fb = el('div', 'cw-note');
    fb.style.marginTop = '6px';
    box.appendChild(fb);
    let q = null, ok = 0, total = 0, last = null;
    const pool = (c.pool && c.pool.length) ? c.pool : [2, 3, 4, 5, 7, 9, 12];
    function ask() {
      const st = pool[Math.floor(Math.random() * pool.length)];
      const root = c.root + Math.floor(Math.random() * 3) * 2;
      q = { st, root };
      const isChord = c.style === 'harmonic';
      opts.innerHTML = '';
      pool.slice().sort((a, b) => a - b).forEach(st2 => {
        const it = INTERVALS.find(x => x.st === st2);
        const b = el('button', 'cw-btn', EN ? it.en : it.zh);
        b.dataset.st = st2;
        b.onclick = () => answer(st2, b);
        opts.appendChild(b);
      });
      fb.textContent = T('聽完選一個答案。', 'Pick an answer after listening.');
      play();
      function play() {
        audio();
        if (isChord) playChord([q.root, q.root + q.st], 0, 1.6, 0.12);
        else { playTone(q.root, 0, 0.7, 0.22); playTone(q.root + q.st, 0.75, 0.9, 0.22); }
      }
      playBtn.onclick = play;
      againBtn.onclick = play;
    }
    function answer(st, btn) {
      if (!q) return;
      total++;
      const right = st === q.st;
      if (right) ok++;
      btn.classList.add(right ? 'on' : 'bad');
      const it = INTERVALS.find(x => x.st === q.st);
      fb.innerHTML = right
        ? `<span class="cw-good">${T('答對了', 'Correct')}</span>　${EN ? it.en : it.zh}（${q.st} ${T('個半音', 'semitones')}）`
        : `<span class="cw-bad">${T('再想想', 'Not quite')}</span>　正解是 ${EN ? it.en : it.zh}（${nameOf(q.root)} → ${nameOf(q.root + q.st)}）`;
      score.innerHTML = `${T('答對', 'Score')} <b>${ok}</b> / ${total}`;
      [...opts.children].forEach(b => { b.disabled = true; });
      const next = el('button', 'cw-btn primary', T('下一題 →', 'Next →'));
      next.style.marginLeft = '8px';
      next.onclick = ask;
      fb.appendChild(next);
    }
    ask();
  }

  // ── ③ 和弦組成 ────────────────────────────────────────
  function widgetChord(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    const c = cfg(box, { root: 60, kinds: ['major', 'minor', 'dim', 'aug'], lo: 55, n: 25 });
    const KINDS = {
      major: { zh: '大三和弦', en: 'major triad', st: [0, 4, 7] },
      minor: { zh: '小三和弦', en: 'minor triad', st: [0, 3, 7] },
      dim: { zh: '減三和弦', en: 'diminished triad', st: [0, 3, 6] },
      aug: { zh: '增三和弦', en: 'augmented triad', st: [0, 4, 8] },
      maj7: { zh: '大七和弦', en: 'major 7th', st: [0, 4, 7, 11] },
      dom7: { zh: '屬七和弦', en: 'dominant 7th', st: [0, 4, 7, 10] },
      m7: { zh: '小七和弦', en: 'minor 7th', st: [0, 3, 7, 10] },
      m7b5: { zh: '半減七和弦', en: 'half-diminished 7th', st: [0, 3, 6, 10] },
    };
    head(box, T('和弦重組', 'Build the chord'), T('照題目把和弦的音點出來', 'Click the notes of the requested chord'));
    const score = el('span', 'cw-score', `${T('答對', 'Score')} <b>0</b> / 0`);
    box.querySelector('.cw-head').appendChild(score);
    const target = el('div', 'cw-row');
    target.style.marginBottom = '4px';
    box.appendChild(target);
    // 25 個半音（兩個八度再多一個）：七和弦（根音 + 11）也一定點得到
    const kb = keyboard({ lo: c.lo ?? 55, n: c.n ?? 25, labels: 'note' });
    box.appendChild(kb.box);
    const pick = new Set();
    const fb = el('div', 'cw-note');
    box.appendChild(fb);
    const acts = el('div', 'cw-row');
    const check = el('button', 'cw-btn primary', T('檢查', 'Check'));
    const clr = el('button', 'cw-btn', T('清除', 'Clear'));
    const hear = el('button', 'cw-btn', T('聽答案', 'Hear it'));
    acts.append(check, clr, hear);
    box.appendChild(acts);
    let q = null, ok = 0, total = 0;
    const kinds = (c.kinds || ['major', 'minor']).filter(k => KINDS[k]);
    function ask() {
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      const lo = c.lo ?? 55, hi = lo + (c.n ?? 25) - 1;
      const span = Math.max(...KINDS[kind].st);
      let root = c.root + [0, 2, 5, 7, 9][Math.floor(Math.random() * 5)];
      // 題目的音一定要落在琴鍵上看得到、點得到（先往下搬，再往上搬，最後還會超出就降八度）
      while (root > hi - span) root -= 12;
      while (root < lo) root += 12;
      if (root > hi - span) root -= 12;
      q = { kind, root, notes: KINDS[kind].st.map(s => root + s) };
      pick.clear();
      kb.box.querySelectorAll('.hl,.on,.bad,.down').forEach(x => x.classList.remove('hl', 'on', 'bad', 'down'));
      target.innerHTML = `<b>${T('請做出：', 'Build: ')}</b><span class="cw-btn on" style="pointer-events:none">${nameOf(root)} ${EN ? KINDS[kind].en : KINDS[kind].zh}</span>`;
      fb.textContent = T('提示：先找根音，再往上數三度。', 'Tip: start from the root and stack thirds.');
      check.disabled = false;
    }
    function toggle(m) {
      const k = kb.box.querySelector(`[data-m="${m}"]`);
      if (!k) return;
      if (pick.has(m)) { pick.delete(m); k.classList.remove('on'); }
      else { pick.add(m); k.classList.add('on'); }
      playTone(m, 0, 0.5, 0.2);
    }
    kb.box.addEventListener('pointerdown', e => {
      const k = e.target.closest('[data-m]');
      if (k) toggle(Number(k.dataset.m));
    });
    check.onclick = () => {
      if (!q) return;
      total++;
      const want = new Set(q.notes.map(n => n % 12));
      const got = new Set([...pick].map(n => n % 12));
      const right = want.size === got.size && [...want].every(x => got.has(x));
      if (right) ok++;
      score.innerHTML = `${T('答對', 'Score')} <b>${ok}</b> / ${total}`;
      kb.box.querySelectorAll('[data-m]').forEach(k => {
        const m = Number(k.dataset.m);
        if (want.has(m % 12)) k.classList.add('hl');
      });
      if (right) { fb.innerHTML = `<span class="cw-good">${T('對了！', 'Correct!')}</span> ${q.notes.map(nameOf).join('・')}`; playChord(q.notes, 0, 1.2); }
      else fb.innerHTML = `<span class="cw-bad">${T('差一點。', 'Not yet.')}</span> ${T('正解：', 'Answer: ')}${q.notes.map(nameOf).join('・')}`;
      check.disabled = true;
      // 每次作答都換一顆「下一題」，不要愈堆愈多（只移除自己加的，不能動到「檢查」）
      acts.querySelectorAll('.cw-next').forEach(b => b.remove());
      const next = el('button', 'cw-btn primary cw-next', T('下一題 →', 'Next →'));
      next.onclick = ask;
      acts.appendChild(next);
    };
    clr.onclick = () => { pick.clear(); kb.box.querySelectorAll('.on').forEach(k => k.classList.remove('on')); fb.textContent = ''; };
    hear.onclick = () => { if (q) playChord(q.notes, 0, 1.4); };
    ask();
  }

  // ── ④ 指板 ────────────────────────────────────────────
  function widgetFretboard(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    const c = cfg(box, { tuning: [40, 45, 50, 55, 59, 64], frets: 12, labels: true });
    const tuning = c.tuning || [40, 45, 50, 55, 59, 64];
    head(box, T('點指板聽聲音', 'Click the fretboard'), T('點任何一格；亮起來的是那一格的音名', 'Click any fret; the note name lights up'));
    const wrap = el('div', 'cw-fb');
    const table = el('table');
    const nums = el('tr', 'fbnums');
    nums.innerHTML = '<td class="str"></td>' + Array.from({ length: c.frets + 1 }, (_, f) =>
      `<td>${f ? f : ''}</td>`).join('');
    table.appendChild(nums);
    const nut = el('tr', 'nut');
    nut.innerHTML = `<td class="str"></td><td colspan="${c.frets + 1}"></td>`;
    table.appendChild(nut);
    const info = el('div', 'cw-row');
    info.innerHTML = `<span class="cw-note">${T('這一格：', 'This fret: ')}<b class="cw-cur">—</b></span>`;
    tuning.forEach((open, si) => {
      const tr = el('tr');
      // 由上往下（高音弦→低音弦）弦線愈來愈粗
      tr.style.setProperty('--sl', (1 + si * 0.42).toFixed(2) + 'px');
      const lab = el('td', 'str', nameOf(open));
      tr.appendChild(lab);
      for (let f = 0; f <= c.frets; f++) {
        const marker = [3, 5, 7, 9].includes(f) ? ' dot' : f === 12 ? ' dot2' : '';
        const td = el('td', 'fr' + (f === 0 ? ' open' : '') + marker, '');
        td.dataset.m = open + f;
        tr.appendChild(td);
      }
      table.appendChild(tr);
    });
    wrap.appendChild(table);
    box.appendChild(wrap);
    box.appendChild(info);
    const cur = info.querySelector('.cw-cur');
    wrap.addEventListener('pointerdown', e => {
      const td = e.target.closest('.fr');
      if (!td) return;
      const m = Number(td.dataset.m);
      wrap.querySelectorAll('.lit').forEach(x => x.classList.remove('lit'));
      td.classList.add('lit');
      cur.textContent = nameOf(m);
      playPluck(m, 0, 2.2, 0.62);
    });
  }

  // ── ⑤ 泛音列／音色滑桿 ────────────────────────────────
  function widgetHarmonics(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    const c = cfg(box, { base: 110, n: 8 });
    head(box, T('泛音列：音色的配方', 'Harmonics: the timbre recipe'),
      T('拉每一根泛音的大小聲，聽同一個音高怎麼變成不同樂器', 'Drag the harmonics and hear one pitch become different instruments'));
    const base = c.base ?? 110, n = c.n ?? 8;
    const amps = [1, .7, .55, .4, .28, .2, .14, .1, .07, .05, .03, .02].slice(0, n);
    const grid = el('div', 'cw-harm');
    const inputs = [];
    amps.forEach((a, i) => {
      const lab = el('label');
      lab.innerHTML = `<span>${T('第 ' + (i + 1) + ' 泛音', 'Harmonic ' + (i + 1))}</span>
        <input type="range" min="0" max="100" value="${Math.round(a * 100)}">
        <em>${Math.round(a * 100)}</em>`;
      const inp = lab.querySelector('input');
      const em = lab.querySelector('em');
      inp.oninput = () => { amps[i] = inp.value / 100; em.textContent = inp.value; draw(); };
      inputs.push(inp);
      grid.appendChild(lab);
    });
    box.appendChild(grid);
    const spec = el('div', 'cw-spec');
    box.appendChild(spec);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 聽這個音色', '▶ Hear it'));
    const flute = el('button', 'cw-btn', T('長笛', 'Flute'));
    const violin = el('button', 'cw-btn', T('小提琴', 'Violin'));
    const clear = el('button', 'cw-btn', T('只有基音', 'Fundamental only'));
    row.append(play, flute, violin, clear);
    box.appendChild(row);
    const note = el('div', 'cw-note');
    note.style.marginTop = '6px';
    note.textContent = T('同一個 A2（110 Hz）：泛音越少＝越圓，泛音越多＝越亮。', 'Same A2 (110 Hz): fewer harmonics = rounder, more = brighter.');
    box.appendChild(note);
    function draw() {
      spec.innerHTML = amps.map(a => `<i style="height:${Math.max(2, a * 52)}px"></i>`).join('');
    }
    function set(list) {
      list.forEach((a, i) => { if (i < amps.length) { amps[i] = a; inputs[i].value = Math.round(a * 100); inputs[i].parentElement.querySelector('em').textContent = Math.round(a * 100); } });
      draw();
    }
    function playNow() {
      const cc = audio();
      const t0 = cc.currentTime + 0.02;
      const env = cc.createGain();
      env.gain.setValueAtTime(0.9, t0);
      env.gain.setTargetAtTime(0.0001, t0 + 0.12, 0.9);
      env.connect(master);
      amps.forEach((a, i) => {
        if (a <= 0.001) return;
        const o = cc.createOscillator();
        o.type = 'sine'; o.frequency.value = base * (i + 1);
        const g = cc.createGain(); g.gain.value = a / (1 + i * 0.15);
        o.connect(g).connect(env);
        o.start(t0); o.stop(t0 + 2.6);
      });
    }
    play.onclick = playNow;
    flute.onclick = () => set([1, .12, .08, .04, .02, 0, 0, 0]);
    violin.onclick = () => set([1, .78, .7, .6, .55, .44, .36, .28]);
    clear.onclick = () => set([1, 0, 0, 0, 0, 0, 0, 0]);
    draw();
  }

  // ── 練習紀錄（存在這台電腦的瀏覽器；不上傳）──────────────────
  const PKEY = 'cw-progress';
  function pid(box) {
    const all = [...document.querySelectorAll('.cw[data-cw]')];
    return location.pathname + '#' + all.indexOf(box) + ':' + box.dataset.cw;
  }
  function loadProg() {
    try { return JSON.parse(localStorage.getItem(PKEY) || '{}'); } catch (_) { return {}; }
  }
  function progress(box, fmt) {
    const p = loadProg()[pid(box)] || { n: 0, best: null };
    const span = el('span', 'cw-prog');
    span.textContent = p.n ? `${T('練習', 'Practised')} ${p.n} ${T('次', 'times')}${p.best != null ? '・' + fmt(p.best) : ''}` : '';
    box.querySelector('.cw-head')?.appendChild(span);
    return span;
  }
  function record(box, best, fmt) {
    const all = loadProg(), k = pid(box);
    const p = all[k] || { n: 0, best: null };
    p.n++;
    if (best != null) p.best = p.best == null ? best : Math.max(p.best, best);
    all[k] = p;
    try { localStorage.setItem(PKEY, JSON.stringify(all)); } catch (_) { /* 無痕模式 */ }
    const span = box.querySelector('.cw-prog');
    if (span) span.textContent = `${T('練習', 'Practised')} ${p.n} ${T('次', 'times')}${p.best != null ? '・' + fmt(p.best) : ''}`;
  }

  // ── ⑥ 音準練習（麥克風；按了才要權限）────────────────────
  function widgetPitch(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    const c = cfg(box, { notes: [57, 60, 62, 64, 65, 67], tol: 25 });
    head(box, T('音準練習', 'Pitch practice'),
      T('按「開始收音」才要麥克風；聲音只在這裡分析，不會上傳', 'Mic is only requested after you press Start; audio never leaves the page'));
    progress(box, b => T('最準 ' + b + ' 分', 'best ' + b));
    const notes = c.notes || [57, 60, 64, 67];
    let idx = 0;
    const row = el('div', 'cw-row');
    const prev = el('button', 'cw-btn', '◀');
    const target = el('b', 'cw-target', nameOf(notes[0]));
    target.style.cssText = 'font-size:22px;min-width:70px;text-align:center;color:var(--cw-accent)';
    const nextB = el('button', 'cw-btn', '▶');
    const playBtn = el('button', 'cw-btn', T('聽目標音', 'Hear it'));
    const go = el('button', 'cw-btn primary', T('開始收音', 'Start mic'));
    row.append(prev, target, nextB, playBtn, go);
    box.appendChild(row);
    const meter = el('div', 'cw-meter');
    meter.innerHTML = '<div class="bar"></div><i class="needle"></i><span class="lo">−50</span><span class="mid">0</span><span class="hi">+50</span>';
    box.appendChild(meter);
    const stat = el('div', 'cw-note');
    stat.style.marginTop = '6px';
    stat.textContent = T('先聽目標音，再跟著唱「啊」', 'Listen to the target, then sing "ah"');
    box.appendChild(stat);
    const show = () => { target.textContent = nameOf(notes[idx]); };
    prev.onclick = () => { idx = (idx - 1 + notes.length) % notes.length; show(); };
    nextB.onclick = () => { idx = (idx + 1) % notes.length; show(); };
    playBtn.onclick = () => playChord([notes[idx]], 0, 1.4, 0.2);
    let stream = null, anim = 0, ac = null, an = null, good = 0, total = 0, running = false;
    function stop() {
      running = false;
      cancelAnimationFrame(anim);
      if (stream) stream.getTracks().forEach(tr => tr.stop());
      stream = null;
      try { ac?.close?.(); } catch (_) { /* noop */ }
      ac = null; an = null;
      go.textContent = T('開始收音', 'Start mic');
      meter.querySelector('.needle').style.left = '50%';
    }
    async function startMic() {
      if (!navigator.mediaDevices?.getUserMedia) {
        stat.textContent = T('這個瀏覽器沒有麥克風功能。', 'This browser has no microphone support.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      } catch (e) {
        stat.innerHTML = `<span class="cw-bad">${T('拿不到麥克風', 'No microphone')}</span>　${T('請在瀏覽器允許麥克風，或改用有麥克風的裝置。', 'Allow the mic in your browser, or use a device with one.')}`;
        return;
      }
      ac = new (window.AudioContext || window.webkitAudioContext)();
      an = ac.createAnalyser(); an.fftSize = 2048;
      ac.createMediaStreamSource(stream).connect(an);
      running = true; good = 0; total = 0;
      go.textContent = T('停止', 'Stop');
      loop();
    }
    function detect(buf, sr) {
      let rms = 0;
      for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
      rms = Math.sqrt(rms / buf.length);
      if (rms < 0.01) return 0;
      const lo = Math.floor(sr / 1100), hi = Math.floor(sr / 70);
      let best = -1, bestVal = 0;
      for (let lag = lo; lag < hi; lag++) {
        let s = 0;
        for (let i = 0; i + lag < buf.length; i += 2) s += buf[i] * buf[i + lag];
        if (s > bestVal) { bestVal = s; best = lag; }
      }
      if (best < 0) return 0;
      return sr / best;
    }
    function loop() {
      if (!running) return;
      const buf = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(buf);
      const f = detect(buf, ac.sampleRate);
      const want = midiHz(notes[idx]);
      const needle = meter.querySelector('.needle');
      if (!f) {
        stat.textContent = T('唱「啊」——聲音太小了', 'Sing "ah" — a bit louder');
      } else {
        const cents = 1200 * Math.log2(f / want);
        const clamped = Math.max(-100, Math.min(100, cents));
        needle.style.left = (50 + clamped / 2) + '%';
        const inTune = Math.abs(cents) <= (c.tol || 25);
        needle.style.background = inTune ? '#2f7a4f' : 'var(--cw-accent)';
        stat.innerHTML = inTune
          ? `<span class="cw-good">${T('準了，保持住', 'In tune — hold it')}</span>`
          : `${Math.round(cents)} ${T('音分', 'cents')} ${cents > 0 ? T('偏高', 'sharp') : T('偏低', 'flat')}`;
        total++;
        if (inTune) good++;
        if (total >= 600) {
          const score = Math.round(good / total * 100);
          stat.innerHTML = `<span class="cw-good">${T('這次', 'This round')} ${score} ${T('分準確度', '% in tune')}</span>`;
          record(box, score, b => T('最準 ' + b + ' 分', 'best ' + b));
          stop();
          return;
        }
      }
      anim = requestAnimationFrame(loop);
    }
    go.onclick = () => { if (running) stop(); else startMic(); };
    show();
  }

  // ── ⑦ 音階拼組 ────────────────────────────────────────
  function widgetScale(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    const c = cfg(box, { root: 60, modes: ['major', 'minor'] });
    const MODES = {
      major: { zh: '大調音階', en: 'major scale', st: [0, 2, 4, 5, 7, 9, 11, 12] },
      minor: { zh: '自然小音階', en: 'natural minor', st: [0, 2, 3, 5, 7, 8, 10, 12] },
      penta: { zh: '大調五聲音階', en: 'major pentatonic', st: [0, 2, 4, 7, 9, 12] },
    };
    head(box, T('拼出音階', 'Build the scale'), T('照題目從主音往上，一個音一個音點', 'Click the notes from the tonic upward'));
    progress(box, b => T('最高連對 ' + b + ' 題', 'best streak ' + b));
    const target = el('div', 'cw-row');
    target.style.marginBottom = '4px';
    box.appendChild(target);
    // 鍵盤要一次蓋得住「主音到高八度」：主音最低 c.root、最高 c.root+12 都還在範圍內
    const lo = c.root - 5, hi = lo + 24;
    const kb = keyboard({ lo, n: 25, labels: 'note' });
    box.appendChild(kb.box);
    const fb = el('div', 'cw-note');
    box.appendChild(fb);
    const acts = el('div', 'cw-row');
    const again = el('button', 'cw-btn', T('換一題', 'New scale'));
    acts.appendChild(again);
    box.appendChild(acts);
    let q = null, step = 0, streak = 0;
    const modes = (c.modes || ['major']).filter(k => MODES[k]);
    function ask() {
      const kind = modes[Math.floor(Math.random() * modes.length)] || 'major';
      const mode = MODES[kind] || MODES.major;
      let root = c.root + [0, 2, 5, 7, 9][Math.floor(Math.random() * 5)];
      while (root + 12 > hi) root -= 12;
      while (root < lo) root += 12;
      q = { kind, root, mode };
      step = 0;
      kb.box.querySelectorAll('.hl,.on,.bad').forEach(x => x.classList.remove('hl', 'on', 'bad'));
      target.innerHTML = `<b>${T('請拼出：', 'Build: ')}</b><span class="cw-btn on" style="pointer-events:none">${scaleNames(root, [0])[0]} ${EN ? mode.en : mode.zh}</span>
        <span class="cw-note">${T('點到第 ' + (step + 1) + ' 個音', 'next: note ' + (step + 1))}</span>`;
      fb.textContent = T('主音就是第一個音，不要跳過它。', 'Start on the tonic — do not skip it.');
    }
    kb.box.addEventListener('pointerdown', e => {
      const k = e.target.closest('[data-m]');
      if (!k || !q) return;
      const m = Number(k.dataset.m);
      const want = q.root + q.mode.st[step];
      if (m === want) {
        k.classList.add('on');
        playTone(m, 0, 0.5, 0.22);
        step++;
        if (step >= q.mode.st.length) {
          streak++;
          record(box, streak, b => T('最高連對 ' + b + ' 題', 'best streak ' + b));
          fb.innerHTML = `<span class="cw-good">${T('完成了！', 'Done!')}</span> ${scaleNames(q.root, q.mode.st).join(' → ')}`;
          q.mode.st.forEach((s, i) => playPluck(q.root + s, 0.08 + i * 0.22, 1.6, 0.6, 0.8));
          target.querySelector('.cw-note').textContent = T('連對 ' + streak + ' 題', streak + ' in a row');
          setTimeout(ask, 1400);
        } else {
          target.querySelector('.cw-note').textContent = T('點到第 ' + (step + 1) + ' 個音', 'next: note ' + (step + 1));
        }
      } else {
        k.classList.add('bad');
        fb.innerHTML = `<span class="cw-bad">${T('不是這個音', 'Not that one')}</span>　${T('下一個應該是往上數的下一個階梯。', 'The next note is the next step up.')}`;
        playTone(m, 0, 0.3, 0.16);
        setTimeout(() => k.classList.remove('bad'), 400);
      }
    });
    again.onclick = ask;
    ask();
  }

  // ── ⑧ 五度圈／調號 ────────────────────────────────────
  function widgetCircle(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('五度圈：這個調有幾個升降？', 'Circle of fifths'), T('看題目，點五度圈上正確的調', 'Read the question, then click the right key'));
    progress(box, b => T('答對 ' + b + ' 題', b + ' correct'));
    const NAMES = ['C', 'G', 'D', 'A', 'E', 'B', 'F♯／G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F'];
    const MARKS = ['0', '1♯', '2♯', '3♯', '4♯', '5♯', '6♯／6♭', '5♭', '4♭', '3♭', '2♭', '1♭'];
    const qline = el('div', 'cw-row');
    qline.style.cssText = 'margin:2px 0 6px;font-size:14.5px';
    box.appendChild(qline);
    const wrap = el('div', 'cw-circle');
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    // 名字放圈外、升降記號貼在圈外緣：12 格的名字才不會互相壓到（F♯／G♭ 最長）
    svg.setAttribute('viewBox', '0 0 360 360'); svg.setAttribute('class', 'cw-circle-svg');
    const cx = 180, cy = 180, r0 = 60, r1 = 128;
    const segs = [];
    for (let i = 0; i < 12; i++) {
      const a0 = (-90 + i * 30 - 15) * Math.PI / 180, a1 = (-90 + i * 30 + 15) * Math.PI / 180;
      const p = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
      const xy0 = p(r0, a0), xy1 = p(r1, a0), xy2 = p(r1, a1), xy3 = p(r0, a1);
      const d = 'M' + xy0[0] + ' ' + xy0[1] + ' L' + xy1[0] + ' ' + xy1[1]
        + ' A' + r1 + ' ' + r1 + ' 0 0 1 ' + xy2[0] + ' ' + xy2[1]
        + ' L' + xy3[0] + ' ' + xy3[1] + ' A' + r0 + ' ' + r0 + ' 0 0 0 ' + xy0[0] + ' ' + xy0[1] + ' Z';
      const seg = document.createElementNS(NS, 'path');
      seg.setAttribute('d', d); seg.setAttribute('class', 'cw-seg'); seg.dataset.k = i;
      svg.appendChild(seg); segs.push(seg);
      const ang = (-90 + i * 30) * Math.PI / 180;
      const nameAt = p(148, ang), markAt = p(94, ang);
      const t1 = document.createElementNS(NS, 'text');
      t1.setAttribute('x', nameAt[0]); t1.setAttribute('y', nameAt[1] + 5);
      t1.setAttribute('class', 'cw-seg-name');
      t1.textContent = NAMES[i]; svg.appendChild(t1);
      const t2 = document.createElementNS(NS, 'text');
      t2.setAttribute('x', markAt[0]); t2.setAttribute('y', markAt[1] + 4);
      t2.setAttribute('class', 'cw-seg-mark');
      t2.textContent = MARKS[i]; svg.appendChild(t2);
    }
    wrap.appendChild(svg);
    box.appendChild(wrap);
    const fb = el('div', 'cw-note');
    box.appendChild(fb);
    let q = null, ok = 0;
    const SHARP = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };
    const FLAT = { 1: 11, 2: 10, 3: 9, 4: 8, 5: 7 };
    function ask() {
      if (Math.random() < 0.5) {
        const n = 1 + Math.floor(Math.random() * 5);
        q = { idx: SHARP[n], text: T('有 <b>' + n + ' 個升記號</b>的是哪一個大調？', 'Which major key has <b>' + n + ' sharps</b>?') };
      } else {
        const n = 1 + Math.floor(Math.random() * 5);
        q = { idx: FLAT[n], text: T('有 <b>' + n + ' 個降記號</b>的是哪一個大調？', 'Which major key has <b>' + n + ' flats</b>?') };
      }
      qline.innerHTML = q.text;
      fb.textContent = '';
      segs.forEach(s => s.classList.remove('on', 'bad', 'good'));
    }
    svg.addEventListener('click', e => {
      const seg = e.target.closest('.cw-seg');
      if (!seg || !q) return;
      const k = Number(seg.dataset.k);
      if (k === q.idx) {
        seg.classList.add('good'); ok++;
        record(box, ok, b => T('答對 ' + b + ' 題', b + ' correct'));
        fb.innerHTML = `<span class="cw-good">${T('答對了', 'Correct')}</span>　${NAMES[k]}（${MARKS[k]}）`;
        playChord([60 + ((k * 7) % 12)], 0, 1.2, 0.16);
        const next = el('button', 'cw-btn primary', T('下一題 →', 'Next →'));
        next.onclick = ask; fb.appendChild(next);
        q = null;
      } else {
        seg.classList.add('bad');
        fb.innerHTML = `<span class="cw-bad">${T('不是這個', 'Not this one')}</span>　${T('提示：從 C 順時針，每走一格多一個升記號。', 'Tip: clockwise from C adds one sharp each step.')}`;
        setTimeout(() => seg.classList.remove('bad'), 600);
      }
    });
    ask();
  }

  // ── ⑨ 節奏對拍 ────────────────────────────────────────
  function widgetRhythm(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    const c = cfg(box, { bpm: 80, beats: 8 });
    head(box, T('跟上節拍', 'Tap in time'), T('聽節拍器，預備四拍後跟著點（按鈕或空白鍵）', 'Listen, then tap along after a four-beat count-in (button or Space)'));
    progress(box, b => T('最準 ±' + b + ' ms', 'best ±' + b + ' ms'));
    const row = el('div', 'cw-row');
    row.innerHTML = '<label class="cw-note">' + T('速度', 'Tempo') + ' <input type="range" class="cw-bpm" min="50" max="140" step="2" value="' + c.bpm + '"><b class="cw-bpmv">' + c.bpm + '</b> BPM</label>';
    const go = el('button', 'cw-btn primary', T('▶ 開始', '▶ Start'));
    row.appendChild(go);
    box.appendChild(row);
    const dots = el('div', 'cw-dots');
    dots.innerHTML = Array.from({ length: c.beats || 8 }, () => '<i></i>').join('');   // 先畫好靶，才知道要點幾下
    box.appendChild(dots);
    const tapBtn = el('button', 'cw-btn', T('跟著點', 'Tap'));
    tapBtn.style.cssText = 'margin-top:8px;min-width:160px;height:44px';
    box.appendChild(tapBtn);
    const fb = el('div', 'cw-note');
    box.appendChild(fb);
    let bpm = c.bpm, timer = 0, expected = [], taps = [], playing = false;
    const bpmInput = row.querySelector('.cw-bpm'), bpmVal = row.querySelector('.cw-bpmv');
    bpmInput.oninput = () => { bpm = +bpmInput.value; bpmVal.textContent = bpm; };
    function start() {
      audio();
      if (!ctx) return;
      const cc = ctx;
      const spb = 60 / bpm;
      playing = true; taps = [];
      const t0 = cc.currentTime + 0.25;
      expected = [];
      for (let i = 0; i < (c.beats || 8) + 4; i++) {
        const at = t0 + i * spb;
        if (i >= 4) expected.push(at);
        const o = cc.createOscillator(), g = cc.createGain();
        o.frequency.value = i % 4 === 0 ? 1600 : 1000;
        g.gain.setValueAtTime(i < 4 ? 0.10 : 0.16, at);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
        o.connect(g).connect(master); o.start(at); o.stop(at + 0.06);
      }
      dots.innerHTML = expected.map(() => '<i></i>').join('');
      fb.textContent = T('準備……跟著點！', 'Get ready… tap along!');
      go.textContent = T('■ 停止', '■ Stop');
      clearTimeout(timer);
      timer = setTimeout(stop, (expected.length + 4) * spb * 1000 + 800);
    }
    function tap() {
      if (!playing || !ctx) return;
      const now = ctx.currentTime;
      let best = null;
      for (const e of expected) { const d = (now - e) * 1000; if (best == null || Math.abs(d) < Math.abs(best)) best = d; }
      if (best == null || Math.abs(best) > 400) return;
      taps.push(best);
      const dot = dots.children[taps.length - 1];
      if (dot) {
        dot.className = Math.abs(best) <= 45 ? 'on' : Math.abs(best) <= 90 ? 'near' : 'off';
        dot.title = Math.round(best) + ' ms';
      }
      if (taps.length >= (c.beats || 8)) {
        const avgAbs = Math.round(taps.reduce((a, b) => a + Math.abs(b), 0) / taps.length);
        const avg = Math.round(taps.reduce((a, b) => a + b, 0) / taps.length);
        record(box, avgAbs, b => T('最準 ±' + b + ' ms', 'best ±' + b + ' ms'));
        fb.innerHTML = `<span class="${avgAbs <= 45 ? 'cw-good' : ''}">${T('平均誤差', 'Average error')} ±${avgAbs} ms・${avg > 0 ? T('整體偏慢', 'you are late') : T('整體偏快', 'you are early')} ${Math.abs(avg)} ms</span>`;
        stop();
      }
    }
    function stop() {
      playing = false; clearTimeout(timer);
      go.textContent = T('▶ 開始', '▶ Start');
    }
    go.onclick = () => { if (playing) stop(); else start(); };
    tapBtn.onclick = tap;
    box.tabIndex = 0;
    box.addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); tap(); } });
  }

  // ── 掛載 ──────────────────────────────────────────────
  const MAP = { keys: widgetKeys, interval: widgetInterval, chord: widgetChord, fretboard: widgetFretboard,
    harmonics: widgetHarmonics, pitch: widgetPitch, scale: widgetScale, circle: widgetCircle, rhythm: widgetRhythm };
  function mount() {
    document.querySelectorAll('.cw[data-cw]').forEach(box => {
      if (box.dataset.ready) return;
      const fn = MAP[box.dataset.cw];
      if (!fn) return;
      box.dataset.ready = '1';
      try { fn(box); } catch (e) { console.warn('cw', box.dataset.cw, e); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.__cwMount = mount;
  // 示意圖（cw-fig.js）也要用同一組聲音，不要各開一個 AudioContext
  window.CWAudio = { arm, playTone, playPluck, playChord, isReady: () => !!ctx };
})();
