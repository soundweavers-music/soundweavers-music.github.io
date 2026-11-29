/* 課程互動小工具（沒有任何連線、不上傳）：
 *   <div class="cw" data-cw="keys|interval|chord|fretboard|harmonics" data-json='{...}'></div>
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
      const d = el('div', 'b' + (hl.has(m % 12) || hl.has(m) ? ' hl' : ''));
      d.style.left = ((i + 1) * W - W * 0.31) + '%'; d.style.width = (W * 0.62) + '%';
      d.dataset.m = m; d.title = label(m);
      box.appendChild(d);
    });
    return { box, whites, label };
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
    const c = cfg(box, { root: 60, kinds: ['major', 'minor', 'dim', 'aug'], lo: 55, n: 17 });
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
    const kb = keyboard({ lo: c.lo ?? 55, n: c.n ?? 17, labels: 'note' });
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
      const lo = c.lo ?? 55, hi = lo + (c.n ?? 17) - 1;
      const span = Math.max(...KINDS[kind].st);
      let root = c.root + [0, 2, 5, 7, 9][Math.floor(Math.random() * 5)];
      // 題目的音一定要落在琴鍵上看得到、點得到
      while (root + span > hi) root -= 12;
      while (root < lo) root += 12;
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
      const next = el('button', 'cw-btn primary', T('下一題 →', 'Next →'));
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

  // ── 掛載 ──────────────────────────────────────────────
  const MAP = { keys: widgetKeys, interval: widgetInterval, chord: widgetChord, fretboard: widgetFretboard, harmonics: widgetHarmonics };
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
})();
