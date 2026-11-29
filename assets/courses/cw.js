/* 課程互動小工具（沒有任何連線、不上傳）：
 *   <div class="cw" data-cw="keys|interval|chord|fretboard|harmonics|pitch|scale|circle|rhythm|"
 *        "eq|comp|reverb|delay|alias|bit|sat|latency|pan|formant|breath|vibrato" data-json='{...}'></div>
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
    let replay = () => {};
    timbreToggle(box, () => replay());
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
        if (isChord) timbreChord([q.root, q.root + q.st], 0, 1.6, 0.12);
        else { timbreNote(q.root, 0, 0.7, 0.22); timbreNote(q.root + q.st, 0.75, 0.9, 0.22); }
      }
      replay = play;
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
    timbreToggle(box);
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
      if (right) { fb.innerHTML = `<span class="cw-good">${T('對了！', 'Correct!')}</span> ${q.notes.map(nameOf).join('・')}`; timbreChord(q.notes, 0, 1.2); }
      else fb.innerHTML = `<span class="cw-bad">${T('差一點。', 'Not yet.')}</span> ${T('正解：', 'Answer: ')}${q.notes.map(nameOf).join('・')}`;
      check.disabled = true;
      // 每次作答都換一顆「下一題」，不要愈堆愈多（只移除自己加的，不能動到「檢查」）
      acts.querySelectorAll('.cw-next').forEach(b => b.remove());
      const next = el('button', 'cw-btn primary cw-next', T('下一題 →', 'Next →'));
      next.onclick = ask;
      acts.appendChild(next);
    };
    clr.onclick = () => { pick.clear(); kb.box.querySelectorAll('.on').forEach(k => k.classList.remove('on')); fb.textContent = ''; };
    hear.onclick = () => { if (q) timbreChord(q.notes, 0, 1.4); };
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
    const h = head(box, T('泛音列：音色的配方', 'Harmonics: the timbre recipe'),
      T('拉每一根泛音的大小聲，聽同一個音高怎麼變成不同樂器', 'Drag the harmonics and hear one pitch become different instruments'));
    const zyLink = el('a', 'cw-more', T('用 232 種音色聽同一顆音 →', 'Hear one pitch in 232 timbres →'));
    zyLink.href = dawUrl();
    h.appendChild(zyLink);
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
    // 目標音用「人聲」唱給你聽：歌手對照人聲比對鋼琴更直接
    playBtn.onclick = () => singVoice('modal', { midi: notes[idx], dur: 1.4, gain: 0.2 });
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

  // ── ⑩ 等化器（EQ）────────────────────────────────────
  function widgetEq(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('三頻等化器：拉一拉，聽聲音怎麼變', 'Three-band EQ'),
      T('低／中／高三段各推一點，聽同一個和弦的不同長相', 'Push each band and hear the same chord change shape'));
    const bands = [{ f: 200, type: 'lowshelf', name: T('低頻 200 Hz', 'Low 200 Hz') },
      { f: 1000, type: 'peaking', name: T('中頻 1 kHz', 'Mid 1 kHz') },
      { f: 6000, type: 'highshelf', name: T('高頻 6 kHz', 'High 6 kHz') }];
    const gains = [0, 0, 0];
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 開始／停止', '▶ Start / stop'));
    row.appendChild(play);
    box.appendChild(row);
    const curve = el('div', 'cw-curve');
    curve.innerHTML = '<svg viewBox="0 0 320 100" preserveAspectRatio="none" aria-hidden="true"><polyline class="cw-curve-line" points=""/><line class="cw-curve-zero" x1="0" y1="50" x2="320" y2="50"/></svg>';
    box.appendChild(curve);
    const axis = el('div', 'cw-axis');
    axis.innerHTML = '<span>20 Hz</span><span>200</span><span>2 kHz</span><span>20 kHz</span>';
    box.appendChild(axis);
    const sl = el('div', 'cw-eq');
    bands.forEach((b, i) => {
      const lab = el('label');
      lab.innerHTML = `<span>${b.name}</span>
        <input type="range" min="-12" max="12" step="1" value="0">
        <em>0 dB</em>`;
      const inp = lab.querySelector('input'), em = lab.querySelector('em');
      inp.oninput = () => {
        gains[i] = +inp.value; em.textContent = (gains[i] > 0 ? '+' : '') + gains[i] + ' dB';
        apply(); draw();
      };
      sl.appendChild(lab);
    });
    box.appendChild(sl);

    let ctx = null, input = null, chain = [], playing = false, timer = 0;
    function setup() {
      const c = audio(); if (!c) return false;
      if (ctx) return true;
      ctx = c;
      input = ctx.createGain(); input.gain.value = 0.25;
      let node = input;
      chain = bands.map(b => {
        const f = ctx.createBiquadFilter();
        f.type = b.type; f.frequency.value = b.f;
        f.Q.value = b.type === 'peaking' ? 1.1 : 0.9;
        node.connect(f); node = f; return f;
      });
      node.connect(master);
      return true;
    }
    function apply() { chain.forEach((f, i) => { f.gain.value = gains[i]; }); }
    function voice(m, when, dur, gain) {
      if (!ctx) return;
      [1, 2, 3].forEach((h, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = midiHz(m) * h;
        const a = gain / (i + 1.6);
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(a, when + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
        o.connect(g).connect(input); o.start(when); o.stop(when + dur + 0.05);
      });
    }
    const loops = [[60, 64, 67], [65, 69, 72], [67, 71, 74]];
    let chord = 0;
    function tick() {
      if (!playing || !ctx) return;
      const t0 = ctx.currentTime + 0.05;
      loops[chord++ % loops.length].forEach(m => voice(m, t0, 1.1, 0.5));
      timer = setTimeout(tick, 1400);
    }
    play.onclick = () => {
      if (!setup()) return;
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 開始／停止', '▶ Start / stop');
      if (playing) tick(); else clearTimeout(timer);
    };
    function draw() {
      const line = curve.querySelector('.cw-curve-line');
      const pts = [];
      for (let x = 0; x <= 320; x += 8) {
        const f = 20 * Math.pow(1000, x / 320);       // 20 Hz → 20 kHz
        const db = bands.reduce((s, b, i) => {
          if (b.type === 'lowshelf') return s + gains[i] / (1 + Math.pow(f / b.f, 2.4));
          if (b.type === 'highshelf') return s + gains[i] / (1 + Math.pow(b.f / f, 2.4));
          return s + gains[i] * Math.exp(-Math.pow(Math.log2(f / b.f) / 0.9, 2));
        }, 0);
        pts.push(x + ',' + (50 - db * 2.6).toFixed(1));
      }
      line.setAttribute('points', pts.join(' '));
    }
    apply(); draw();
  }

  // ── ⑪ 壓縮器 ──────────────────────────────────────────
  function widgetComp(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('壓縮器：把大聲壓小，整體才推得上去', 'Compressor'),
      T('threshold 決定從多大開始壓、ratio 決定壓多狠；看右邊的衰減量', 'Threshold sets where it starts, ratio how hard'));
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 聽大聲／小聲交替', '▶ Hear loud / soft'));
    const meter = el('b', 'cw-gr', '0 dB');
    row.append(play, meter);
    box.appendChild(row);
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('門檻 threshold', 'Threshold')}</span>
        <input type="range" min="-50" max="0" step="1" value="-24"><em>-24 dB</em></label>
      <label><span>${T('比例 ratio', 'Ratio')}</span>
        <input type="range" min="1" max="20" step="1" value="4"><em>4:1</em></label>`;
    box.appendChild(sl);
    const curve = el('div', 'cw-curve');
    curve.innerHTML = '<svg viewBox="0 0 260 110" preserveAspectRatio="none"><polyline class="cw-curve-line" points=""/><line class="cw-curve-zero" x1="10" y1="100" x2="250" y2="10" stroke-dasharray="3 3"/></svg>';
    box.appendChild(curve);
    const ins = sl.querySelectorAll('input'), ems = sl.querySelectorAll('em');
    let thr = -24, ratio = 4;
    let ctx = null, comp = null, playing = false, timer = 0;
    function setup() {
      const c = audio(); if (!c) return false;
      if (ctx) return true;
      ctx = c; comp = ctx.createDynamicsCompressor();
      comp.knee.value = 6; comp.attack.value = 0.004; comp.release.value = 0.22;
      comp.connect(master);
      return true;
    }
    function apply() { if (comp) { comp.threshold.value = thr; comp.ratio.value = ratio; } }
    ins[0].oninput = () => { thr = +ins[0].value; ems[0].textContent = thr + ' dB'; apply(); draw(); };
    ins[1].oninput = () => { ratio = +ins[1].value; ems[1].textContent = ratio + ':1'; apply(); draw(); };
    function draw() {
      const pts = [];
      for (let i = 0; i <= 60; i++) {
        const inDb = -60 + i;                       // -60..0 dBFS
        let out = inDb;
        if (inDb > thr) out = thr + (inDb - thr) / ratio;
        const x = 10 + (inDb + 60) / 60 * 240;
        const y = 100 - (out + 60) / 60 * 90;
        pts.push(x.toFixed(1) + ',' + y.toFixed(1));
      }
      curve.querySelector('.cw-curve-line').setAttribute('points', pts.join(' '));
    }
    function hit(m, when, gain) {
      [1, 2, 3].forEach((h, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = midiHz(m) * h;
        const a = gain / (i + 1.4);
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(a, when + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, when + 0.55);
        o.connect(g).connect(comp); o.start(when); o.stop(when + 0.6);
      });
    }
    let loud = true;
    function tick() {
      if (!playing || !ctx) return;
      hit(60, ctx.currentTime + 0.05, loud ? 0.95 : 0.22);
      loud = !loud;
      timer = setTimeout(tick, 700);
    }
    function frame() {
      if (comp && playing) {
        const r = comp.reduction || 0;
        meter.textContent = r.toFixed(1) + ' dB';
        meter.style.color = r < -3 ? '#b3453a' : '';
      }
      if (playing) requestAnimationFrame(frame);
    }
    play.onclick = () => {
      if (!setup()) return;
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 聽大聲／小聲交替', '▶ Hear loud / soft');
      if (playing) { tick(); frame(); } else { clearTimeout(timer); meter.textContent = '0 dB'; }
    };
    apply(); draw();
  }

  // ── ⑫ 空間：殘響 ──────────────────────────────────────
  function widgetReverb(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('殘響：聲音在空間裡留下來', 'Reverb'),
      T('decay 是空間多大、mix 是乾濕比例；聽同一顆音在浴室與錄音室的差別', 'Decay is room size, mix is dry/wet'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('殘響長度 decay', 'Decay')}</span>
        <input type="range" min="0.3" max="4" step="0.1" value="1.6"><em>1.6 s</em></label>
      <label><span>${T('乾濕比 mix', 'Mix')}</span>
        <input type="range" min="0" max="100" step="1" value="35"><em>35 %</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 彈幾個音', '▶ Play'));
    row.appendChild(play);
    box.appendChild(row);
    const ins = sl.querySelectorAll('input'), ems = sl.querySelectorAll('em');
    let decay = 1.6, mix = 0.35, ctx = null, dry = null, wet = null, conv = null, playing = false, timer = 0;
    function ir(c, seconds) {
      const n = Math.max(1, Math.floor(c.sampleRate * seconds));
      const buf = c.createBuffer(2, n, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.4);
      }
      return buf;
    }
    function setup() {
      const c = audio(); if (!c) return false;
      if (ctx) return true;
      ctx = c;
      dry = ctx.createGain(); wet = ctx.createGain();
      conv = ctx.createConvolver(); conv.buffer = ir(ctx, decay);
      dry.connect(master); conv.connect(wet); wet.connect(master);
      apply();
      return true;
    }
    function apply() {
      if (!dry) return;
      dry.gain.value = 1 - mix * 0.7;
      wet.gain.value = mix;
      conv.buffer = ir(ctx, decay);      // 換空間就是換一顆 IR
    }
    ins[0].oninput = () => { decay = +ins[0].value; ems[0].textContent = decay.toFixed(1) + ' s'; apply(); };
    ins[1].oninput = () => { mix = +ins[1].value / 100; ems[1].textContent = Math.round(mix * 100) + ' %'; apply(); };
    function pluck(m, when) {
      [1, 2, 3].forEach((h, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = midiHz(m) * h;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(0.28 / (i + 1.5), when + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, when + 0.5);
        o.connect(g); g.connect(dry); g.connect(conv);
        o.start(when); o.stop(when + 0.55);
      });
    }
    const notes = [72, 76, 79, 76];
    let i = 0;
    function tick() {
      if (!playing || !ctx) return;
      pluck(notes[i++ % notes.length], ctx.currentTime + 0.05);
      timer = setTimeout(tick, 800);
    }
    play.onclick = () => {
      if (!setup()) return;
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 彈幾個音', '▶ Play');
      if (playing) tick(); else clearTimeout(timer);
    };
  }

  // ── ⑬ 延遲（Delay）────────────────────────────────────
  function widgetDelay(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('延遲：原音之後再來一次', 'Delay'),
      T('時間拉長像山谷回音、回饋拉高就疊成一串；mix 決定回音多大聲', 'Time, feedback and mix'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('延遲時間', 'Time')}</span>
        <input type="range" min="60" max="600" step="10" value="260"><em>260 ms</em></label>
      <label><span>${T('回饋 feedback', 'Feedback')}</span>
        <input type="range" min="0" max="80" step="1" value="35"><em>35 %</em></label>
      <label><span>${T('回音音量 mix', 'Mix')}</span>
        <input type="range" min="0" max="100" step="1" value="35"><em>35 %</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 彈一個音', '▶ Play'));
    row.appendChild(play);
    box.appendChild(row);
    const ins = sl.querySelectorAll('input'), ems = sl.querySelectorAll('em');
    let ctx = null, delay = null, fb = null, wet = null, dry = null, playing = false, timer = 0;
    function setup() {
      const c = audio(); if (!c) return false;
      if (ctx) return true;
      ctx = c; delay = ctx.createDelay(1.0); fb = ctx.createGain(); wet = ctx.createGain(); dry = ctx.createGain();
      delay.connect(fb); fb.connect(delay);
      delay.connect(wet); wet.connect(master);
      dry.connect(master);
      apply();
      return true;
    }
    function apply() {
      if (!delay) return;
      delay.delayTime.value = (+ins[0].value) / 1000;
      fb.gain.value = (+ins[1].value) / 100;
      wet.gain.value = (+ins[2].value) / 100;
      dry.gain.value = 1;
    }
    ins.forEach((inp, i) => { inp.oninput = () => { ems[i].textContent = inp.value + (i === 0 ? ' ms' : ' %'); apply(); }; });
    function hit(when) {
      [1, 2, 3].forEach((h, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = midiHz(72) * h;
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(0.3 / (i + 1.5), when + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, when + 0.25);
        o.connect(g); g.connect(dry); g.connect(delay);
        o.start(when); o.stop(when + 0.3);
      });
    }
    function tick() {
      if (!playing || !ctx) return;
      hit(ctx.currentTime + 0.05);
      timer = setTimeout(tick, 1100);
    }
    play.onclick = () => {
      if (!setup()) return;
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 彈一個音', '▶ Play');
      if (playing) tick(); else clearTimeout(timer);
    };
  }

  // ── ⑭ 取樣率與折疊（aliasing）─────────────────────────
  function widgetAlias(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('取樣率不夠會折疊出假音', 'Aliasing'),
      T('把取樣率拉到音高的一半以下，聽原本的音變成另一個音', 'Pull the sample rate below twice the pitch'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('音高', 'Pitch')}</span>
        <input type="range" min="200" max="4000" step="10" value="2000"><em>2000 Hz</em></label>
      <label><span>${T('取樣率', 'Sample rate')}</span>
        <input type="range" min="2000" max="48000" step="500" value="48000"><em>48000 Hz</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 聽', '▶ Listen'));
    const read = el('span', 'cw-note');
    row.append(play, read);
    box.appendChild(row);
    const ins = sl.querySelectorAll('input'), ems = sl.querySelectorAll('em');
    let ctx = null, src = null, gain = null, playing = false;
    function folded(f, fs) {
      const nyq = fs / 2;
      if (f <= nyq) return f;
      const k = Math.round(f / fs);
      return Math.abs(f - k * fs);
    }
    function rebuild() {
      const f = +ins[0].value, fs = +ins[1].value;
      ems[0].textContent = f + ' Hz'; ems[1].textContent = fs + ' Hz';
      const a = folded(f, fs);
      read.innerHTML = f > fs / 2
        ? `<span class="cw-bad">${T('超過一半就折疊成', 'folds to')} ${Math.round(a)} Hz</span>`
        : T('還聽得到原本的音', 'No fold yet');
      if (!ctx) return;
      const sr = ctx.sampleRate, dur = 1.0, n = Math.floor(sr * dur);
      const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
      const step = Math.max(1, Math.round(sr / fs));
      let hold = 0;
      for (let i = 0; i < n; i++) {
        if (i % step === 0) hold = Math.sin(2 * Math.PI * f * (i / sr));
        d[i] = hold * 0.35;
      }
      if (src) { try { src.stop(); } catch (_) {} src.disconnect(); }
      src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      if (!gain) { gain = ctx.createGain(); gain.gain.value = 0.7; gain.connect(master); }
      src.connect(gain);
      if (playing) src.start();
    }
    ins.forEach(inp => { inp.oninput = rebuild; });
    rebuild();
    play.onclick = () => {
      const c = audio(); if (!c) return;
      ctx = ctx || c;
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 聽', '▶ Listen');
      if (playing) { rebuild(); } else if (src) { try { src.stop(); } catch (_) {} }
    };
  }

  // ── ⑮ 位元深度（bit depth）────────────────────────────
  function widgetBit(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('位元深度：越小聲越聽得到雜訊', 'Bit depth'),
      T('每一格階梯就是一個位元；位元少，小訊號會被切得坑坑疤疤', 'Fewer bits, coarser steps'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('位元深度', 'Bits')}</span>
        <input type="range" min="3" max="16" step="1" value="16"><em>16 bit</em></label>
      <label><span>${T('音量', 'Level')}</span>
        <input type="range" min="5" max="100" step="1" value="70"><em>70 %</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 聽', '▶ Listen'));
    const read = el('span', 'cw-note');
    row.append(play, read);
    box.appendChild(row);
    const ins = sl.querySelectorAll('input'), ems = sl.querySelectorAll('em');
    let ctx = null, src = null, gain = null, playing = false;
    function rebuild() {
      const bits = +ins[0].value, lvl = +ins[1].value / 100;
      ems[0].textContent = bits + ' bit'; ems[1].textContent = Math.round(lvl * 100) + ' %';
      read.textContent = T('訊噪比約 ', 'SNR ≈ ') + (6.02 * bits + 1.76).toFixed(1) + ' dB';
      if (!ctx) return;
      const sr = ctx.sampleRate, n = Math.floor(sr * 1.0);
      const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
      const step = 2 / Math.pow(2, bits);
      for (let i = 0; i < n; i++) {
        const v = Math.sin(2 * Math.PI * 220 * i / sr) * lvl;
        d[i] = Math.round(v / step) * step;
      }
      if (src) { try { src.stop(); } catch (_) {} src.disconnect(); }
      src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      if (!gain) { gain = ctx.createGain(); gain.gain.value = 0.9; gain.connect(master); }
      src.connect(gain);
      if (playing) src.start();
    }
    ins.forEach(inp => { inp.oninput = rebuild; });
    rebuild();
    play.onclick = () => {
      const c = audio(); if (!c) return;
      ctx = ctx || c;
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 聽', '▶ Listen');
      if (playing) rebuild(); else if (src) { try { src.stop(); } catch (_) {} }
    };
  }

  // ── ⑯ 飽和／失真 ──────────────────────────────────────
  function widgetSat(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('飽和：把訊號推爆，多出諧波', 'Saturation'),
      T('drive 越多，波形越像方形，聲音就越厚、越兇', 'More drive, squarer wave, richer harmonics'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('推力 drive', 'Drive')}</span>
        <input type="range" min="1" max="24" step="1" value="3"><em>3×</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 聽', '▶ Listen'));
    row.appendChild(play);
    box.appendChild(row);
    const inp = sl.querySelector('input'), em = sl.querySelector('em');
    let ctx = null, shaper = null, osc = null, out = null, playing = false;
    function curve(k) {
      const n = 1024, c = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1) * 2 - 1;
        c[i] = Math.tanh(x * k) / Math.tanh(k);
      }
      return c;
    }
    function apply() {
      const k = +inp.value;
      em.textContent = k + '×';
      if (shaper) shaper.curve = curve(k);
    }
    inp.oninput = apply;
    play.onclick = () => {
      const c = audio(); if (!c) return;
      ctx = ctx || c;
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 聽', '▶ Listen');
      if (playing) {
        if (!shaper) {
          shaper = ctx.createWaveShaper();
          out = ctx.createGain(); out.gain.value = 0.18;
          shaper.connect(out).connect(master);
          apply();
        }
        osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = 220;
        const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = 330;
        const mix = ctx.createGain(); mix.gain.value = 0.5;
        osc.connect(mix); o2.connect(mix); mix.connect(shaper);
        osc.start(); o2.start();
        osc.onended = () => { try { o2.stop(); } catch (_) {} };
      } else if (osc) {
        try { osc.stop(); } catch (_) {}
      }
    };
    apply();
  }

  // ── ⑰ Buffer 延遲（監聽的延遲感）──────────────────────
  function widgetLatency(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('Buffer 越大越安全，但監聽越慢', 'Buffer latency'),
      T('每一下點擊都晚一點才聽到；超過 10 ms 就開始覺得「手感黏」', 'Bigger buffer, later sound'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('Buffer 大小', 'Buffer')}</span>
        <input type="range" min="64" max="2048" step="64" value="256"><em>256 格</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 聽滴答', '▶ Tick'));
    const read = el('b', 'cw-gr');
    row.append(play, read);
    box.appendChild(row);
    const inp = sl.querySelector('input'), em = sl.querySelector('em');
    let ctx = null, delay = null, playing = false, timer = 0;
    function ms() { return +inp.value / 48000 * 1000; }
    function apply() {
      em.textContent = inp.value + T(' 格', ' smp');
      read.textContent = ms().toFixed(1) + ' ms';
      if (delay) delay.delayTime.value = ms() / 1000;
    }
    inp.oninput = apply;
    play.onclick = () => {
      const c = audio(); if (!c) return;
      ctx = ctx || c;
      if (!delay) { delay = c.createDelay(0.2); delay.connect(master); }
      apply();
      playing = !playing;
      play.textContent = playing ? T('■ 停止', '■ Stop') : T('▶ 聽滴答', '▶ Tick');
      clearTimeout(timer);
      if (!playing) return;
      const tick = () => {
        if (!playing) return;
        const t0 = ctx.currentTime + 0.02;
        [0, 0.9].forEach((when, i) => {   // 乾的與延遲的兩下
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'square'; o.frequency.value = 1800;
          g.gain.setValueAtTime(0.08, t0 + (i ? ms() / 1000 : 0));
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + (i ? ms() / 1000 : 0) + 0.03);
          if (i) { o.connect(g); g.connect(master); } else { o.connect(g); g.connect(master); g.connect(delay); }
          o.start(t0 + (i ? ms() / 1000 : 0)); o.stop(t0 + (i ? ms() / 1000 : 0) + 0.05);
        });
        timer = setTimeout(tick, 700);
      };
      tick();
    };
  }

  // ── ⑱ 聲像（pan）──────────────────────────────────────
  function widgetPan(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('聲像：同一個聲音放左放右', 'Panning'),
      T('拖中間那條就是左右；聽聽同一個和弦擺在不同位置', 'Drag to move the sound left or right'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('左右 pan', 'Pan')}</span>
        <input type="range" min="-100" max="100" step="5" value="-40"><em>40 % L</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 聽和弦', '▶ Play'));
    row.appendChild(play);
    box.appendChild(row);
    const inp = sl.querySelector('input'), em = sl.querySelector('em');
    let ctx = null, panner = null;
    function label() {
      const v = +inp.value;
      em.textContent = v === 0 ? T('正中', 'Center') : Math.abs(v) + ' % ' + (v < 0 ? T('左', 'L') : T('右', 'R'));
      if (panner) panner.pan.value = v / 100;
    }
    inp.oninput = label;
    play.onclick = () => {
      const c = audio(); if (!c) return;
      ctx = ctx || c;
      if (!panner) { panner = c.createStereoPanner(); panner.connect(master); label(); }
      const t0 = c.currentTime + 0.03;
      [60, 64, 67].forEach(m => [1, 2].forEach((h, i) => {
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sine'; o.frequency.value = midiHz(m) * h;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.16 / (i + 1.4), t0 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.1);
        o.connect(g).connect(panner); o.start(t0); o.stop(t0 + 1.15);
      }));
    };
    label();
  }

  // ── 織音合成器的人聲（跟 DAW 共用同一顆引擎）──────────
  // 課程頁沒有自己的音色庫，直接把 DAW 的 zy-synth 載進來：
  //   /assets/courses/zy/ 是建置時從 daw-studio/js 複製的（見 build_static_site.build_course_zy）
  let zyMod = null, zyLoading = null, zyFailed = false;
  function cwScriptBase() {
    const s = [...document.scripts].find(x => /(^|\/)cw\.js(\?|$)/.test(x.src || ''));
    return s ? s.src.replace(/cw\.js(\?.*)?$/, '') : null;
  }
  function loadZY() {
    if (zyMod) return Promise.resolve(zyMod);
    if (zyLoading) return zyLoading;
    const base = cwScriptBase();
    if (!base || zyFailed) return Promise.resolve(null);
    zyLoading = import(base + 'zy/zy-synth.js')
      .then(m => { zyMod = m; return m; })
      .catch(() => { zyFailed = true; return null; });
    return zyLoading;
  }
  async function zyPlay(kind, midi, opts) {
    const c = audio();
    const m = await loadZY();
    if (!m || !c) return null;
    try { await m.ensureZYWorklet(c); } catch (_) { return null; }
    const P = ZY_VOICE[kind];
    if (!P) return null;
    const patch = m.zyPatchOf(P.base, Object.assign({}, P.over, (opts && opts.over) || {}));
    if (!patch) return null;
    const tail = (opts && opts.dur ? opts.dur : 2.6) + 0.6;
    const v = m.zyVoicePatch(c, master, patch, midi, opts && opts.vel || 92, c.currentTime + 0.03, tail);
    if (!v) return null;
    if (opts && opts.dur) setTimeout(() => { try { v.release(c.currentTime); } catch (_) {} }, opts.dur * 1000);
    return { stop() { try { v.kill(); } catch (_) {} }, zy: true };
  }
  async function zyPlayPatch(patchId, midi, opts) {
    const c = audio();
    const m = await loadZY();
    if (!m || !c) return null;
    try { await m.ensureZYWorklet(c); } catch (_) { return null; }
    opts = opts || {};
    const patch = m.zyPatchOf(patchId, opts.over || null);
    if (!patch) return null;
    const when = c.currentTime + 0.03 + (opts.delay || 0);
    const dur = opts.dur || 1.4;
    const v = m.zyVoicePatch(c, master, patch, midi, opts.vel || 92, when, dur + 0.8);
    if (!v) return null;
    setTimeout(() => { try { v.release(c.currentTime); } catch (_) {} }, dur * 1000);
    return { stop() { try { v.kill(); } catch (_) {} } };
  }

  let zyPatches = null, zyPatchesLoading = null;
  function loadZYPatches() {
    if (zyPatches) return Promise.resolve(zyPatches);
    if (zyPatchesLoading) return zyPatchesLoading;
    const base = cwScriptBase();
    if (!base) return Promise.resolve(null);
    zyPatchesLoading = import(base + 'zy/zy-patches.js')
      .then(m => (zyPatches = m))
      .catch(() => null);
    return zyPatchesLoading;
  }

  // 音色切換：鋼琴（本站內建）或人聲（織音合成器）
  let TIMBRE = 'piano';
  function timbreToggle(box, onChange) {
    const row = el('div', 'cw-row cw-timbre');
    row.appendChild(el('span', 'cw-note', T('音色', 'Timbre')));
    [['piano', T('鋼琴', 'Piano')], ['voice', T('人聲', 'Voice')]].forEach(([k, txt]) => {
      const b = el('button', 'cw-btn' + (TIMBRE === k ? ' on' : ''), txt);
      b.dataset.k = k;
      b.onclick = () => {
        TIMBRE = k;
        row.querySelectorAll('[data-k]').forEach(x => x.classList.toggle('on', x.dataset.k === k));
        if (onChange) onChange();
      };
      row.appendChild(b);
    });
    box.appendChild(row);
    loadZY();                        // 先偷載，切過去就有聲音
    return row;
  }
  function timbreNote(midi, when, dur, gain) {
    if (TIMBRE === 'voice') {
      zyPlayPatch('cho.aah', midi, { delay: when || 0, dur: dur || 1.0 });
      return true;
    }
    playTone(midi, when, dur, gain);
    return false;
  }
  function timbreChord(midis, when, dur, gain) {
    if (TIMBRE === 'voice') {
      midis.forEach((m, i) => zyPlayPatch('cho.aah', m, { delay: (when || 0) + i * 0.02, dur: dur || 1.2 }));
      return true;
    }
    playChord(midis, when, dur, gain);
    return false;
  }

  function dawUrl() {
    const base = cwScriptBase();
    return base ? new URL('../../tools/daw/', base).href : '/tools/daw/';
  }

  // 每一種「人聲狀況」對應到織音合成器的音色與參數
  const ZY_VOICE = {
    supported: { base: 'cho.aah', over: { noise: { lvl: 0.02, hp: 3000, a: 0.1, d: 0.4, s: 0.6, r: 0.3 },
      lfo: [{ to: 'pitch', rate: 4.8, depth: 0.05, delay: 0.4 }] } },
    modal: { base: 'cho.aah', over: {} },
    breathy: { base: 'cho.aah', over: { noise: { lvl: 0.34, hp: 300, a: 0.1, d: 0.4, s: 0.9, r: 0.4 } } },
    shallow: { base: 'cho.aah', over: { noise: { lvl: 0.16, hp: 400, a: 0.1, d: 0.4, s: 0.8, r: 0.4 },
      lfo: [{ to: 'pitch', rate: 5.2, depth: 0.3, delay: 0.1 }] } },
    chest: { base: 'cho.aah', over: { frm: { v: 'o', v2: 'a', morph: 0.25, q: 8, lvl: 0.92 } } },
    mouth: { base: 'cho.aah', over: { frm: { v: 'a', v2: 'e', morph: 0.2, q: 8, lvl: 0.92 } } },
    nasal: { base: 'cho.aah', over: { frm: { v: 'e', v2: 'a', morph: 0.35, q: 9, lvl: 0.9 },
      noise: { lvl: 0.08, hp: 800, a: 0.1, d: 0.4, s: 0.8, r: 0.4 } } },
    head: { base: 'cho.vocal', over: { frm: { v: 'i', v2: 'e', morph: 0.4, q: 10, lvl: 0.85 } } },
    closed: { base: 'cho.aah', over: { noise: { lvl: 0.008, hp: 3000, a: 0.1, d: 0.4, s: 0.6, r: 0.3 } } },
    fry: { base: 'cho.aah', over: { noise: { lvl: 0.2, hp: 200, a: 0.1, d: 0.4, s: 0.9, r: 0.4 },
      lfo: [{ to: 'pitch', rate: 7, depth: 0.5, delay: 0 }] } },
    lungs: { base: 'cho.aah', over: {} },
    diaphragm: { base: 'cho.aah', over: {} },
    ribs: { base: 'cho.aah', over: {} },
    vowel_i: { base: 'cho.vowel', over: { frm: { v: 'i', v2: 'i', morph: 0, q: 10, lvl: 0.88 } } },
    vowel_e: { base: 'cho.vowel', over: { frm: { v: 'e', v2: 'e', morph: 0, q: 10, lvl: 0.88 } } },
    vowel_a: { base: 'cho.vowel', over: { frm: { v: 'a', v2: 'a', morph: 0, q: 10, lvl: 0.88 } } },
    vowel_o: { base: 'cho.vowel', over: { frm: { v: 'o', v2: 'o', morph: 0, q: 10, lvl: 0.88 } } },
    vowel_u: { base: 'cho.vowel', over: { frm: { v: 'u', v2: 'u', morph: 0, q: 10, lvl: 0.88 } } },
  };

  // ── 人聲合成（所有「唱給你聽」的模擬器共用）──────────────
  // 以前用鋸齒波＋高 Q 帶通，聽起來像警報器。人聲的關鍵是：
  //   1. 聲源不是理想鋸齒，而是高次諧波掉得很快的「聲門波」
  //   2. 共振峰用溫和的 peaking（增益分散），不要三個尖銳帶通疊起來
  //   3. 加一點點氣音、一點點顫音、柔和的起音，聽起來才像人
  let glottalWave = null;
  function glottal(c) {
    if (glottalWave) return glottalWave;
    const n = 48, real = new Float32Array(n), imag = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      imag[i] = Math.pow(i, -1.75);          // 比 1/n 掉得更快 → 不刺耳
    }
    glottalWave = c.createPeriodicWave(real, imag);
    return glottalWave;
  }

  function buildVoice(c, dest, opts) {
    const o = Object.assign({
      f0: 165, formants: [600, 1200, 2600], noise: 0.05, srcLevel: 1,
      vib: 5.2, vibCents: 9, gain: 0.22, dur: 3.6, attack: 0.09, release: 0.35,
    }, opts);
    const t0 = c.currentTime + 0.04;
    const src = c.createOscillator();
    src.setPeriodicWave(glottal(c));
    src.frequency.value = o.f0;
    const vib = c.createOscillator(), vibAmt = c.createGain();
    vib.frequency.value = o.vib; vibAmt.gain.value = o.vibCents;
    vib.connect(vibAmt); vibAmt.connect(src.detune);

    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200; lp.Q.value = 0.3;
    const srcGain = c.createGain(); srcGain.gain.value = o.srcLevel;
    const out = c.createGain();
    let node = src;
    node.connect(hp); node = hp;
    o.formants.forEach((f, i) => {
      const p = c.createBiquadFilter();
      p.type = 'peaking'; p.frequency.value = f;
      p.Q.value = Math.max(2.2, 6.5 - i * 1.6);
      p.gain.value = Math.max(2.5, 10 - i * 3);   // 溫和地「抬起來」，不是尖銳的帶通
      node.connect(p); node = p;
    });
    node.connect(srcGain); srcGain.connect(lp); lp.connect(out);

    let noiseSrc = null;
    if (o.noise > 0) {
      const nb = c.createBuffer(1, c.sampleRate, c.sampleRate), nd = nb.getChannelData(0);
      let last = 0;
      for (let i = 0; i < nd.length; i++) {          // 稍微偏粉紅的氣音，不是刺耳的白噪音
        last = 0.90 * last + 0.10 * (Math.random() * 2 - 1);
        nd[i] = last * 2.6;
      }
      noiseSrc = c.createBufferSource(); noiseSrc.buffer = nb; noiseSrc.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.6;
      const ng = c.createGain(); ng.gain.value = o.noise * 0.5;
      noiseSrc.connect(bp); bp.connect(ng); ng.connect(out);
    }

    out.gain.setValueAtTime(0, t0);
    out.gain.linearRampToValueAtTime(o.gain, t0 + o.attack);
    out.gain.setValueAtTime(o.gain, t0 + o.dur - o.release);
    out.gain.linearRampToValueAtTime(0.0001, t0 + o.dur);
    out.connect(dest);
    src.start(t0); vib.start(t0); if (noiseSrc) noiseSrc.start(t0);
    const end = t0 + o.dur + 0.05;
    src.stop(end); vib.stop(end); if (noiseSrc) noiseSrc.stop(end);
    return {
      stop() {
        try { src.stop(); } catch (_) {}
        try { vib.stop(); } catch (_) {}
        if (noiseSrc) { try { noiseSrc.stop(); } catch (_) {} }
      },
    };
  }

  // 各種「人聲狀況」的預設：共鳴峰、氣音、顫音
  const VOICE = {
    supported: { formants: [480, 1350, 2500], noise: 0.025, vibCents: 7 },
    modal: { formants: [600, 1250, 2550], noise: 0.04, vibCents: 8 },
    breathy: { formants: [650, 1400, 2600], noise: 0.34, vibCents: 13, gain: 0.19 },
    shallow: { formants: [700, 1500, 2700], noise: 0.2, vibCents: 22, gain: 0.18 },
    chest: { formants: [420, 1100, 2400], noise: 0.035, vibCents: 6 },
    mouth: { formants: [700, 1200, 2600], noise: 0.04, vibCents: 8 },
    nasal: { formants: [280, 1000, 2200], noise: 0.05, vibCents: 8 },
    head: { formants: [880, 1600, 2900], noise: 0.05, vibCents: 9, gain: 0.19 },
    closed: { formants: [520, 1300, 2550], noise: 0.015, vibCents: 6 },
    lungs: { formants: [480, 1350, 2500], noise: 0.025, vibCents: 7 },
    diaphragm: { formants: [480, 1350, 2500], noise: 0.025, vibCents: 7 },
    ribs: { formants: [480, 1350, 2500], noise: 0.025, vibCents: 7 },
    fry: { f0: 78, formants: [420, 1050, 2350], noise: 0.12, vibCents: 34, gain: 0.2 },
    vowel_i: { formants: [270, 2290, 3010], noise: 0.03 },
    vowel_e: { formants: [530, 1840, 2480], noise: 0.03 },
    vowel_a: { formants: [730, 1090, 2440], noise: 0.03 },
    vowel_o: { formants: [570, 840, 2410], noise: 0.03 },
    vowel_u: { formants: [300, 870, 2240], noise: 0.03 },
  };

  function singVoice(kind, over) {
    const c = audio();
    if (!c) return { stop() {} };
    over = over || {};
    const local = () => buildVoice(c, master, Object.assign({}, VOICE[kind] || VOICE.modal, over));
    if (!zyMod && !zyLoading) loadZY();          // 第一次先聽本機引擎，順便把織音合成器載進來
    if (!zyMod) return local();
    // 已載入織音合成器：把人聲參數換算成它的音色參數
    const zyOver = {};
    if (typeof over.noise === 'number') {
      zyOver.noise = { lvl: Math.min(0.6, over.noise * 0.9), hp: 300, a: 0.1, d: 0.4, s: 0.9, r: 0.4 };
    }
    if (typeof over.vibCents === 'number' || typeof over.vib === 'number') {
      zyOver.lfo = [{ to: 'pitch', rate: over.vib || 5.2, depth: (over.vibCents || 10) / 100, delay: 0.15 }];
    }
    const playing = { stop() {}, zy: true };
    zyPlay(kind, over.midi != null ? over.midi : 57, { over: zyOver, dur: over.dur || 3.0 })
      .then(v => { playing.stop = v ? () => v.stop() : local().stop; });
    return playing;
  }
  window.__cwVoice = singVoice;   // 圖上的 hotspot 會用
  // 給測試用：確認織音合成器真的載得進來、真的生得出聲音
  window.__cwZYReady = () => loadZY().then(m => !!(m && zyMod));
  window.__cwLoadZY = loadZY;
  window.__cwZYState = () => !!zyMod;
  window.__cwZYDemo = (kind, midi) => zyPlay(kind || 'modal', midi || 57, { dur: 1.2 }).then(v => !!(v && v.zy));
  window.__cwZYProbe = async (kind) => {
    const m = await loadZY();
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!m || !OAC) return null;
    const off = new OAC(2, 48000, 48000);
    await m.ensureZYWorklet(off);
    const P = ZY_VOICE[kind] || ZY_VOICE.modal;
    const patch = m.zyPatchOf(P.base, P.over);
    if (!m.zyVoicePatch(off, off.destination, patch, 57, 92, 0.02, 1.2)) return null;
    await new Promise(r => setTimeout(r, 120));   // 讓 worklet 收到 patch/on 再開始算
    const buf = await off.startRendering();
    const d = buf.getChannelData(0);
    let e = 0, peak = 0, diff = 0;
    for (let i = 0; i < d.length; i++) {
      const v = d[i];
      e += v * v; peak = Math.max(peak, Math.abs(v));
      if (i) diff += (v - d[i - 1]) * (v - d[i - 1]);
    }
    return { rms: Math.sqrt(e / d.length), peak, diffRatio: diff / (e || 1) };
  };

  // ── ⑲ 共鳴腔（人聲）──────────────────────────────────
  function widgetFormant(box) {
    loadZY();   // 先偷載，第一次按播放就是合成器的人聲
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('共鳴腔：同一顆音放進不同形狀的管子', 'Vocal resonance'),
      T('換腔體就是換共鳴峰的位置；聽同一個「啊」怎麼變厚、變亮、變悶', 'Switch cavities and hear the same note change colour'));
    const CAV = {
      chest: { zh: '胸腔', en: 'Chest', f: [420, 1100, 2400] },
      mouth: { zh: '口腔', en: 'Mouth', f: [700, 1200, 2600] },
      nasal: { zh: '鼻腔', en: 'Nasal', f: [280, 1000, 2200] },
      head: { zh: '頭腔', en: 'Head', f: [880, 1600, 2900] },
    };
    const row = el('div', 'cw-row');
    const buttons = Object.keys(CAV).map(k => {
      const b = el('button', 'cw-btn', EN ? CAV[k].en : CAV[k].zh);
      b.onclick = () => { set(k); if (playing) restart(); };
      row.appendChild(b);
      return [k, b];
    });
    const play = el('button', 'cw-btn primary', T('▶ 聽「啊」', '▶ Sing "ah"'));
    row.appendChild(play);
    const more = el('a', 'cw-more',
      T('想自己調人聲音色？開織音合成器 →', 'Want to shape the voice yourself? Open the synth →'));
    more.href = dawUrl();
    row.appendChild(more);
    box.appendChild(row);
    const viz = el('div', 'cw-curve');
    viz.innerHTML = '<svg viewBox="0 0 320 112"><line x1="10" y1="72" x2="310" y2="72" stroke="#d9d2c9"/>'
      + '<g class="cw-formants"></g></svg>';
    box.appendChild(viz);
    const g = viz.querySelector('.cw-formants');
    let cur = 'mouth', voice = null, playing = false, timer = 0;
    function xOf(f) { return Math.log2(f / 150) / Math.log2(6000 / 150) * 300 + 10; }
    function draw() {
      const peaks = CAV[cur].f.map((f, i) => {
        const x = xOf(f), h = 58 / (i + 1.15), w = 20 + i * 6;
        return `<path d="M ${x - w} 72 Q ${x} ${72 - h * 1.6} ${x + w} 72" fill="#A67C52" opacity="${0.34 - i * 0.07}"/>
          <line x1="${x}" y1="10" x2="${x}" y2="72" stroke="#A67C52" stroke-width="${2.4 - i * 0.5}" opacity=".85"/>
          <text x="${x}" y="88" font-size="9" text-anchor="middle" fill="#8a8078">${f}</text>
          <text x="${x}" y="102" font-size="9" text-anchor="middle" fill="#A67C52">F${i + 1}</text>`;
      });
      g.innerHTML = peaks.join('');
    }
    function set(k) {
      cur = k;
      buttons.forEach(([key, b]) => b.classList.toggle('on', key === k));
      draw();
    }
    function stop() {
      if (voice) voice.stop();
      voice = null; playing = false; clearTimeout(timer);
      play.textContent = T('▶ 聽「啊」', '▶ Sing "ah"');
    }
    function restart() {
      if (!audio()) return;
      voice = singVoice(cur, { midi: 57, dur: 3.2 });
      playing = true;
      play.textContent = T('■ 停止', '■ Stop');
      clearTimeout(timer);
      timer = setTimeout(stop, 3800);
    }
    play.onclick = () => { if (playing) stop(); else restart(); };
    set('mouth');
  }

  // ── ⑳ 氣息穩定度（人聲）──────────────────────────────
  function widgetBreath(box) {
    loadZY();   // 先偷載，第一次按播放就是合成器的人聲
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('氣息穩不穩，聽長音就知道', 'Breath support'),
      T('支撐不足會抖、漏氣會沙；拉滑桿聽同一段長音的三種狀況', 'Wobble and breathiness on a sustained note'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('支撐穩定度', 'Support')}</span>
        <input type="range" min="0" max="100" step="1" value="20"><em>20 %</em></label>
      <label><span>${T('漏氣（沙沙的）', 'Breathiness')}</span>
        <input type="range" min="0" max="100" step="1" value="30"><em>30 %</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 唱一段「啊」', '▶ Sing "ah"'));
    row.appendChild(play);
    box.appendChild(row);
    const ins = sl.querySelectorAll('input'), ems = sl.querySelectorAll('em');
    let voice = null, playing = false, timer = 0;
    function apply() {
      ems[0].textContent = ins[0].value + ' %';
      ems[1].textContent = ins[1].value + ' %';
    }
    ins.forEach(i => { i.oninput = () => { apply(); if (playing) restart(); }; });
    function stop() {
      if (voice) voice.stop();
      voice = null; playing = false; clearTimeout(timer);
      play.textContent = T('▶ 唱一段「啊」', '▶ Sing "ah"');
    }
    function restart() {
      const support = +ins[0].value / 100, breathy = +ins[1].value / 100;
      voice = singVoice('modal', {
        midi: 57,
        vibCents: (1 - support) * 38 + 4,        // 支撐不足 → 抖
        noise: 0.02 + breathy * 0.5,             // 漏氣 → 沙
        gain: 0.2, dur: 3.4,
      });
      playing = true;
      play.textContent = T('■ 停止', '■ Stop');
      clearTimeout(timer);
      timer = setTimeout(stop, 3600);
    }
    play.onclick = () => { if (playing) stop(); else restart(); };
    apply();
  }

  // ── ㉑ 顫音（vibrato）─────────────────────────────────
  function widgetVibrato(box) {
    loadZY();   // 先偷載，第一次按播放就是合成器的人聲
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('顫音：快慢與深淺', 'Vibrato'),
      T('速度 4–6 Hz 最像人聲；太深會像歌劇、太淺會像沒感情', 'Rate and depth on a held note'));
    const sl = el('div', 'cw-eq');
    sl.innerHTML = `<label><span>${T('速度', 'Rate')}</span>
        <input type="range" min="2" max="9" step="0.5" value="5"><em>5.0 Hz</em></label>
      <label><span>${T('深度', 'Depth')}</span>
        <input type="range" min="0" max="100" step="1" value="35"><em>35 %</em></label>`;
    box.appendChild(sl);
    const row = el('div', 'cw-row');
    const play = el('button', 'cw-btn primary', T('▶ 唱一段「啊」', '▶ Sing "ah"'));
    row.appendChild(play);
    box.appendChild(row);
    const ins = sl.querySelectorAll('input'), ems = sl.querySelectorAll('em');
    let voice = null, playing = false, timer = 0;
    function apply() {
      ems[0].textContent = (+ins[0].value).toFixed(1) + ' Hz';
      ems[1].textContent = ins[1].value + ' %';
    }
    ins.forEach(i => { i.oninput = () => { apply(); if (playing) restart(); }; });
    function stop() {
      if (voice) voice.stop();
      voice = null; playing = false; clearTimeout(timer);
      play.textContent = T('▶ 唱一段「啊」', '▶ Sing "ah"');
    }
    function restart() {
      voice = singVoice('modal', {
        midi: 57, vib: +ins[0].value, vibCents: +ins[1].value / 100 * 55, gain: 0.2, dur: 3.4,
      });
      playing = true;
      play.textContent = T('■ 停止', '■ Stop');
      clearTimeout(timer);
      timer = setTimeout(stop, 3600);
    }
    play.onclick = () => { if (playing) stop(); else restart(); };
    apply();
  }

  // ── ㉒ 232 音色 A/B（織音合成器）────────────────────
  function widgetTimbre(box) {
    box.addEventListener('pointerdown', arm, { capture: true });
    head(box, T('同一顆音，換 232 種音色', 'One pitch, 232 timbres'),
      T('A／B 各挑一個音色，聽同一顆中央 Do 的差別', 'Pick A and B, hear the same middle C'));
    const row = el('div', 'cw-row');
    const selA = el('select', 'cw-sel'), selB = el('select', 'cw-sel');
    selA.disabled = selB.disabled = true;
    row.append(el('span', 'cw-note', 'A'), selA, el('span', 'cw-note', 'B'), selB);
    box.appendChild(row);
    const acts = el('div', 'cw-row');
    const pA = el('button', 'cw-btn primary', T('▶ A', '▶ A'));
    const pB = el('button', 'cw-btn', T('▶ B', '▶ B'));
    const ab = el('button', 'cw-btn', T('A ⇄ B', 'A ⇄ B'));
    const rnd = el('button', 'cw-btn', T('隨機換一組', 'Random pair'));
    acts.append(pA, pB, ab, rnd);
    box.appendChild(acts);
    const fb = el('div', 'cw-note', T('合成器載入中…', 'Loading the synth…'));
    box.appendChild(fb);

    let list = [], cats = [];
    const playOne = (id) => zyPlayPatch(id, 60, { dur: 1.5 }).then(v => {
      if (!v) fb.textContent = T('合成器還沒準備好，再按一次', 'The synth is still loading — try again');
    });
    pA.onclick = () => playOne(selA.value);
    pB.onclick = () => playOne(selB.value);
    ab.onclick = () => { playOne(selA.value); setTimeout(() => playOne(selB.value), 1600); };
    rnd.onclick = () => {
      if (!list.length) return;
      const pick = () => list[Math.floor(Math.random() * list.length)].id;
      selA.value = pick(); selB.value = pick();
    };

    loadZYPatches().then(mod => {
      if (!mod || !mod.ZY_PATCHES) { fb.textContent = T('合成器載不到，請重新整理', 'The synth did not load — try reloading'); return; }
      list = mod.ZY_PATCHES; cats = mod.ZY_CATS;
      const fill = sel => {
        sel.innerHTML = '';
        cats.forEach(cat => {
          const g = document.createElement('optgroup');
          g.label = cat;
          list.filter(p => p.cat === cat).forEach(p => {
            const o = document.createElement('option');
            o.value = p.id;
            o.textContent = (EN && p.nameEn) ? p.nameEn : p.name;
            g.appendChild(o);
          });
          sel.appendChild(g);
        });
        sel.disabled = false;
      };
      fill(selA); fill(selB);
      const has = id => list.some(p => p.id === id);
      selA.value = has('pno.grand') ? 'pno.grand' : list[0].id;
      selB.value = has('cho.aah') ? 'cho.aah' : list[list.length - 1].id;
      fb.innerHTML = T('共 ' + list.length + ' 種音色。A 預設鋼琴、B 預設人聲——先聽 A 再聽 B。',
        list.length + ' timbres in total. A is a piano, B is a choir — play A, then B.');
    });
  }

  // ── 掛載 ──────────────────────────────────────────────
  const MAP = { keys: widgetKeys, interval: widgetInterval, chord: widgetChord, fretboard: widgetFretboard,
    harmonics: widgetHarmonics, pitch: widgetPitch, scale: widgetScale, circle: widgetCircle, rhythm: widgetRhythm,
    eq: widgetEq, comp: widgetComp, reverb: widgetReverb, delay: widgetDelay, alias: widgetAlias,
    bit: widgetBit, sat: widgetSat, latency: widgetLatency, pan: widgetPan,
    formant: widgetFormant, breath: widgetBreath, vibrato: widgetVibrato, timbre: widgetTimbre };
  function mount() {
    document.querySelectorAll('.cw[data-cw]').forEach(box => {
      if (box.dataset.ready) return;
      const fn = MAP[box.dataset.cw];
      if (!fn) return;
      box.dataset.ready = '1';
      try { fn(box); } catch (e) {
        console.warn('cw', box.dataset.cw, e);
        (window.__cwErrors = window.__cwErrors || []).push(box.dataset.cw + ': ' + e);
      }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.__cwMount = mount;
  // 示意圖（cw-fig.js）也要用同一組聲音，不要各開一個 AudioContext
  window.CWAudio = {
    arm, playTone, playPluck, playChord, voice: singVoice, isReady: () => !!ctx,
    // 給測試用：離線渲染一段人聲，回傳音量與「高頻比例」（刺耳與否的客觀指標）
    voiceProbe: async (kind) => {
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OAC) return null;
      const off = new OAC(1, 48000, 48000);
      buildVoice(off, off.destination, Object.assign({ dur: 0.9, attack: 0.05, release: 0.1 },
        VOICE[kind] || VOICE.modal));
      const buf = await off.startRendering();
      const d = buf.getChannelData(0);
      let e = 0, peak = 0, diff = 0;
      for (let i = 0; i < d.length; i++) {
        const v = d[i];
        e += v * v;
        peak = Math.max(peak, Math.abs(v));
        if (i) diff += (v - d[i - 1]) * (v - d[i - 1]);
      }
      return { rms: Math.sqrt(e / d.length), peak, diffRatio: diff / (e || 1) };
    },
  };
})();
