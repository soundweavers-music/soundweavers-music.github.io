// 進階合成器編輯器 UI：波表編輯器、顆粒合成設定、LFO 與模組化調變矩陣。
import { store } from './state.js';
import { engine } from './engine.js';
import { uid, computePeaks, toast } from './util.js';
import {
  getAdvSynth, normalizeAdvSynth, defaultAdvSynth, applyAdvPreset, ADV_PRESETS,
  WAVETABLE_PRESETS, wavetableSamples, HARMONICS, MOD_SOURCES, MOD_DESTS,
} from './adv-synth.js';

let panel = null;
let curTrackId = null;
const closePanel = () => { if (panel) { panel.remove(); panel = null; curTrackId = null; } };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

const esc = s => String(s ?? '').replace(/[<>&"]/g, '');
const pct = v => `${Math.round(v * 100)}%`;

export function advSynthSection(t) {
  const P = getAdvSynth(t);
  const sec = document.createElement('div');
  sec.className = 'sec adv-sec';
  const opts = ADV_PRESETS.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  sec.innerHTML = `<h4 style="margin-top:0">進階合成器 <span style="color:var(--tx2);font-weight:400">（波表／顆粒／模組矩陣）</span></h4>
    <div class="row"><span>預設</span><select class="adv-preset">${opts}</select></div>
    <div class="row"><button class="tbtn primary adv-open" style="width:100%;height:26px">開啟進階合成器編輯器…</button></div>
    <p class="note">波表振盪器＋顆粒取樣層＋可自由連接的 LFO／Envelope／Velocity 調變矩陣；全部用 Web Audio 即時運算，播放與輸出共用同一套聲音。</p>`;
  const sel = sec.querySelector('.adv-preset');
  sel.addEventListener('keydown', e => e.stopPropagation());
  sel.onchange = () => {
    store.checkpoint('套用進階合成器預設');
    applyAdvPreset(t, sel.value);
    store.changed('structure');
    toast(`已套用進階合成器預設：${ADV_PRESETS.find(p => p.id === sel.value)?.name || sel.value}`);
  };
  sec.querySelector('.adv-open').onclick = () => openAdvSynthPanel(t.id);
  // 目前設定對應哪個內建預設（粗略比對名稱）
  const matched = ADV_PRESETS.find(p => {
    const pp = normalizeAdvSynth({ ...defaultAdvSynth(), ...p.patch, osc1: { ...defaultAdvSynth().osc1, ...(p.patch.osc1 || {}) }, osc2: { ...defaultAdvSynth().osc2, ...(p.patch.osc2 || {}) }, filter: { ...defaultAdvSynth().filter, ...(p.patch.filter || {}) }, amp: { ...defaultAdvSynth().amp, ...(p.patch.amp || {}) }, grain: { ...defaultAdvSynth().grain, ...(p.patch.grain || {}) } });
    return JSON.stringify(pp) === JSON.stringify(P);
  });
  if (matched) sel.value = matched.id;
  return sec;
}

function fmtWave(name) {
  return { sine: 'Sine 正弦', triangle: 'Triangle 三角', sawtooth: 'Saw 鋸齒', square: 'Square 方波', custom: 'Custom 自訂波表' }[name] || name;
}

export function openAdvSynthPanel(trackId) {
  const t = store.track(trackId);
  if (!t || t.kind !== 'midi') { toast('請先選一條 MIDI 軌', 'warn'); return; }
  if (panel && curTrackId === trackId) { closePanel(); return; }
  closePanel();
  curTrackId = trackId;
  panel = document.createElement('div');
  panel.id = 'advSynthPanel';
  panel.className = 'ext-panel adv-panel';
  document.body.appendChild(panel);
  panel.innerHTML = '<div class="ext-head"><b>進階合成器</b><button class="tbtn ghost adv-x">✕</button></div><div class="ext-body adv-body"></div>';
  panel.querySelector('.adv-x').onclick = closePanel;
  const body = panel.querySelector('.adv-body');
  const touch = (soft = true) => {
    store.dirty = true;
    store.emit('fx-live', {});
    if (!soft) store.changed('mix');
  };
  const rangeRow = (label, obj, key, min, max, step, fmt = v => String(v)) => {
    const id = `adv_${Math.random().toString(36).slice(2, 7)}`;
    return `<label class="adv-row" for="${id}"><span>${label}</span><input id="${id}" type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${obj[key]}"><b class="adv-val">${fmt(obj[key])}</b></label>`;
  };
  let P = getAdvSynth(t);
  function drawWave() {
    const cv = panel && panel.querySelector('.adv-wave');
    if (!cv) return;
    const g = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#0f1217'; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(120,150,190,.25)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    const samples = wavetableSamples(P.wavetable, 256);
    g.strokeStyle = '#5ea6ff'; g.lineWidth = 2;
    g.beginPath();
    samples.forEach((v, i) => {
      const x = (i / (samples.length - 1)) * W;
      const y = H / 2 - v * (H * 0.43);
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.stroke();
  }

  function renderAll() {
    P = getAdvSynth(t);
    const grainName = P.grain.bufferId ? (store.bufferMeta.get(P.grain.bufferId)?.name || '自訂樣本') : '內建顆粒音源（程式合成）';
    body.innerHTML = `
      <div class="adv-toolbar">
        <select class="adv-preset">${ADV_PRESETS.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
        <button class="tbtn ghost adv-audition">▶ 試聽 C4</button>
        <button class="tbtn ghost adv-audition2">▶ 試聽 C3</button>
        <button class="tbtn ghost adv-reset">重設</button>
      </div>
      <div class="adv-grid">
        <section class="adv-card adv-osc">
          <h5>振盪器 Oscillators</h5>
          <div class="adv-row-sel"><span>OSC 1 波型</span><select data-osc="1" data-k="wave">${['sine', 'triangle', 'sawtooth', 'square', 'custom'].map(w => `<option value="${w}"${P.osc1.wave === w ? ' selected' : ''}>${fmtWave(w)}</option>`).join('')}</select></div>
          ${rangeRow('OSC 1 音量', P.osc1, 'level', 0, 1, 0.01, pct)}
          <label class="adv-row"><span>OSC 1 八度</span><input type="number" data-osc="1" data-k="octave" min="-3" max="3" step="1" value="${P.osc1.octave}"></label>
          ${rangeRow('OSC 1 微調 cents', P.osc1, 'detune', -50, 50, 1)}
          <div class="adv-row-sel"><span>OSC 2 波型</span><select data-osc="2" data-k="wave">${['sine', 'triangle', 'sawtooth', 'square', 'custom'].map(w => `<option value="${w}"${P.osc2.wave === w ? ' selected' : ''}>${fmtWave(w)}</option>`).join('')}</select></div>
          ${rangeRow('OSC 2 音量', P.osc2, 'level', 0, 1, 0.01, pct)}
          <label class="adv-row"><span>OSC 2 八度</span><input type="number" data-osc="2" data-k="octave" min="-3" max="3" step="1" value="${P.osc2.octave}"></label>
          ${rangeRow('OSC 2 微調 cents', P.osc2, 'detune', -50, 50, 1)}
        </section>
        <section class="adv-card adv-filter">
          <h5>濾波器 Filter</h5>
          <div class="adv-row-sel"><span>類型</span><select data-fk="type">${[['lowpass', 'Low-pass 低通'], ['bandpass', 'Band-pass 帶通'], ['highpass', 'High-pass 高通']].map(([v, n]) => `<option value="${v}"${P.filter.type === v ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
          ${rangeRow('Cutoff Hz', P.filter, 'cutoff', 80, 12000, 10)}
          ${rangeRow('Resonance', P.filter, 'resonance', 0.2, 20, 0.1)}
          ${rangeRow('Env 深度（八度）', P.filter, 'envAmount', -2, 3, 0.1)}
          ${rangeRow('F. Attack s', P.filter, 'attack', 0.001, 2, 0.001)}
          ${rangeRow('F. Decay s', P.filter, 'decay', 0.01, 3, 0.01)}
          ${rangeRow('F. Sustain', P.filter, 'sustain', 0, 1, 0.01, pct)}
          ${rangeRow('F. Release s', P.filter, 'release', 0.01, 3, 0.01)}
        </section>
        <section class="adv-card adv-amp">
          <h5>振幅包絡 Amp Envelope</h5>
          ${rangeRow('Attack s', P.amp, 'attack', 0.001, 2, 0.001)}
          ${rangeRow('Decay s', P.amp, 'decay', 0.01, 3, 0.01)}
          ${rangeRow('Sustain', P.amp, 'sustain', 0, 1, 0.01, pct)}
          ${rangeRow('Release s', P.amp, 'release', 0.01, 4, 0.01)}
          <h5 style="margin-top:10px">LFO</h5>
          <div class="adv-row-sel"><span>LFO 1</span><select data-lfo="lfo1" data-k="wave">${['sine', 'triangle', 'sawtooth', 'square'].map(w => `<option value="${w}"${P.lfo1.wave === w ? ' selected' : ''}>${w}</option>`).join('')}</select></div>
          ${rangeRow('LFO 1 Rate Hz', P.lfo1, 'rate', 0.05, 20, 0.05)}
          <div class="adv-row-sel"><span>LFO 2</span><select data-lfo="lfo2" data-k="wave">${['sine', 'triangle', 'sawtooth', 'square'].map(w => `<option value="${w}"${P.lfo2.wave === w ? ' selected' : ''}>${w}</option>`).join('')}</select></div>
          ${rangeRow('LFO 2 Rate Hz', P.lfo2, 'rate', 0.02, 10, 0.02)}
          ${rangeRow('Master', P, 'master', 0, 1.5, 0.01, pct)}
        </section>
        <section class="adv-card adv-wt">
          <h5>波表編輯器 Wavetable</h5>
          <canvas class="adv-wave" width="300" height="110"></canvas>
          <div class="adv-wt-presets">${Object.keys(WAVETABLE_PRESETS).map(k => `<button type="button" class="tbtn ghost" data-wt="${k}">${k}</button>`).join('')}</div>
          <div class="adv-harm-grid">${Array.from({ length: HARMONICS }, (_, i) => `<label title="Harmonic ${i + 1}"><span>H${i + 1}</span><input type="range" data-h="${i}" min="-1" max="1" step="0.01" value="${P.wavetable[i]}"></label>`).join('')}</div>
        </section>
        <section class="adv-card adv-gran">
          <h5>顆粒合成 Granular</h5>
          <label class="adv-row"><span>啟用顆粒層</span><input type="checkbox" class="adv-grain-on"${P.grain.on ? ' checked' : ''}></label>
          ${rangeRow('Density 密度', P.grain, 'density', 1, 40, 1)}
          ${rangeRow('Grain size', P.grain, 'size', 0.012, 0.35, 0.001, v => `${Math.round(v * 1000)} ms`)}
          ${rangeRow('Position 取樣位置', P.grain, 'pos', 0, 1, 0.01, pct)}
          ${rangeRow('Scatter 隨機擴散', P.grain, 'scatter', 0, 0.6, 0.01, pct)}
          ${rangeRow('Pitch 移調', P.grain, 'pitch', -24, 24, 1)}
          ${rangeRow('Level', P.grain, 'level', 0, 1.5, 0.01, pct)}
          <div class="adv-row-sel"><span>顆粒來源</span><b class="adv-grain-name">${esc(grainName)}</b></div>
          <div class="adv-row"><input type="file" class="adv-grain-file" accept="audio/*" style="flex:1;min-width:0"><button type="button" class="tbtn ghost adv-grain-builtin">內建音源</button></div>
        </section>
        <section class="adv-card adv-matrix">
          <h5>模組化調變矩陣 Modulation Matrix</h5>
          <div class="adv-mtx"></div>
          <button type="button" class="tbtn ghost adv-mtx-add">＋ 新增調變</button>
          <p class="note">來源可以是 LFO、振幅／濾波包絡、力度、鍵盤位置或隨機；目的地包含音高、微調、濾波截止／共振、音量、聲像與顆粒位置／大小。負值代表反向調變。</p>
        </section>
      </div>`;
    renderMatrix();
    drawWave();
    const presetSel = body.querySelector('.adv-preset');
    const matched = ADV_PRESETS.find((p) => {
      const pp = normalizeAdvSynth({ ...defaultAdvSynth(), ...p.patch, osc1: { ...defaultAdvSynth().osc1, ...(p.patch.osc1 || {}) }, osc2: { ...defaultAdvSynth().osc2, ...(p.patch.osc2 || {}) }, filter: { ...defaultAdvSynth().filter, ...(p.patch.filter || {}) }, amp: { ...defaultAdvSynth().amp, ...(p.patch.amp || {}) }, lfo1: { ...defaultAdvSynth().lfo1, ...(p.patch.lfo1 || {}) }, lfo2: { ...defaultAdvSynth().lfo2, ...(p.patch.lfo2 || {}) }, grain: { ...defaultAdvSynth().grain, ...(p.patch.grain || {}) } });
      return JSON.stringify(pp) === JSON.stringify(P);
    });
    if (matched) presetSel.value = matched.id;
    presetSel.onchange = () => { store.checkpoint('套用進階合成器預設'); applyAdvPreset(t, presetSel.value); touch(false); renderAll(); };
    body.querySelector('.adv-audition').onclick = () => engine.audition(t.id, 60, 100, 0.8);
    body.querySelector('.adv-audition2').onclick = () => engine.audition(t.id, 48, 100, 1.0);
    body.querySelector('.adv-reset').onclick = () => { store.checkpoint('重設進階合成器'); t.advSynth = defaultAdvSynth(); touch(false); renderAll(); };
    const bindObj = (cardSel, obj, fmt) => {
      body.querySelectorAll(cardSel + ' input[type=range][data-k]').forEach(inp => {
        const k = inp.dataset.k; const out = inp.parentElement.querySelector('.adv-val');
        inp.oninput = () => {
          obj[k] = Number(inp.value);
          if (out) out.textContent = fmt ? fmt(k, Number(inp.value)) : String(Math.round(Number(inp.value) * 1000) / 1000);
          touch(true);
        };
        inp.onchange = () => touch(false);
      });
    };
    body.querySelectorAll('.adv-osc label.adv-row input[type=range]').forEach(inp => {
      const label = inp.parentElement.querySelector('span')?.textContent || '';
      const obj = label.includes('OSC 1') ? P.osc1 : P.osc2;
      const k = label.includes('音量') ? 'level' : 'detune';
      const out = inp.parentElement.querySelector('.adv-val');
      inp.oninput = () => { obj[k] = Number(inp.value); if (out) out.textContent = k === 'level' ? pct(Number(inp.value)) : String(Math.round(Number(inp.value))); touch(true); };
      inp.onchange = () => touch(false);
    });
    body.querySelectorAll('.adv-osc input[type=number][data-osc]').forEach(inp => {
      inp.oninput = () => { P['osc' + inp.dataset.osc].octave = Math.max(-3, Math.min(3, Math.round(Number(inp.value) || 0))); touch(true); };
      inp.onchange = () => touch(false);
    });
    body.querySelectorAll('.adv-osc select[data-osc]').forEach(sel => {
      sel.onchange = () => { P['osc' + sel.dataset.osc].wave = sel.value; touch(false); if (sel.value === 'custom') drawWave(); };
    });
    body.querySelectorAll('.adv-filter select[data-fk]').forEach(sel => {
      sel.onchange = () => { P.filter[sel.dataset.fk] = sel.value; touch(false); };
    });
    bindObj('.adv-filter', P.filter, (k, v) => String(Math.round(v * 1000) / 1000));
    body.querySelectorAll('.adv-amp input[type=range][data-k]').forEach(inp => {
      const label = inp.parentElement.querySelector('span')?.textContent || '';
      const obj = /LFO/.test(label) ? (/LFO 1/.test(label) ? P.lfo1 : P.lfo2) : (label.includes('Master') ? P : P.amp);
      const k = label.includes('Rate') ? 'rate' : label.includes('Master') ? 'master' : inp.dataset.k;
      const out = inp.parentElement.querySelector('.adv-val');
      inp.oninput = () => { obj[k] = Number(inp.value); if (out) out.textContent = k === 'sustain' || k === 'master' ? pct(Number(inp.value)) : String(Math.round(Number(inp.value) * 1000) / 1000); touch(true); };
      inp.onchange = () => touch(false);
    });
    body.querySelectorAll('.adv-amp select[data-lfo]').forEach(sel => {
      sel.onchange = () => { P[sel.dataset.lfo].wave = sel.value; touch(false); };
    });
    bindObj('.adv-gran', P.grain, (k, v) => k === 'size' ? `${Math.round(v * 1000)} ms` : ['pos', 'scatter', 'level'].includes(k) ? pct(v) : String(Math.round(v * 1000) / 1000));
    body.querySelector('.adv-grain-on').onchange = e => { P.grain.on = e.target.checked; touch(false); };
    body.querySelectorAll('.adv-wt-presets button').forEach(btn => {
      btn.onclick = () => {
        const p = WAVETABLE_PRESETS[btn.dataset.wt];
        if (p) P.wavetable = p.slice();
        body.querySelectorAll('.adv-harm-grid input').forEach((inp, i) => { inp.value = P.wavetable[i]; });
        drawWave(); touch(false);
      };
    });
    body.querySelectorAll('.adv-harm-grid input').forEach(inp => {
      inp.oninput = () => { P.wavetable[Number(inp.dataset.h)] = Number(inp.value); drawWave(); touch(true); };
      inp.onchange = () => touch(false);
    });
    body.querySelector('.adv-grain-file').onchange = async e => {
      const f = e.target.files?.[0]; e.target.value = '';
      if (!f) return;
      try {
        const ctx = await engine.ensure();
        const buf = await ctx.decodeAudioData(await f.arrayBuffer());
        const id = uid('buf');
        store.buffers.set(id, buf);
        store.bufferMeta.set(id, { name: f.name, peaks: computePeaks(buf) });
        P.grain.bufferId = id;
        body.querySelector('.adv-grain-name').textContent = f.name;
        touch(false);
        toast(`已載入顆粒來源：${f.name}（${buf.duration.toFixed(2)} 秒）`);
      } catch (err) { toast('顆粒來源讀不進來：' + err.message, 'error'); }
    };
    body.querySelector('.adv-grain-builtin').onclick = () => {
      P.grain.bufferId = null;
      body.querySelector('.adv-grain-name').textContent = '內建顆粒音源（程式合成）';
      touch(false);
    };
    body.querySelector('.adv-mtx-add').onclick = () => {
      P.matrix.push({ id: uid('mod'), src: 'lfo1', dest: 'cutoff', amount: 20 });
      touch(false); renderMatrix();
    };
  }

  function renderMatrix() {
    const box = body.querySelector('.adv-mtx');
    if (!box) return;
    box.innerHTML = P.matrix.length ? P.matrix.map((row, i) => `<div class="adv-mtx-row" data-i="${i}">
      <select class="adv-m-src">${MOD_SOURCES.map(([v, n]) => `<option value="${v}"${row.src === v ? ' selected' : ''}>${n}</option>`).join('')}</select>
      <span>→</span>
      <select class="adv-m-dest">${MOD_DESTS.map(([v, n]) => `<option value="${v}"${row.dest === v ? ' selected' : ''}>${n}</option>`).join('')}</select>
      <input type="range" class="adv-m-amt" min="-100" max="100" step="1" value="${row.amount}">
      <b class="adv-m-val">${row.amount > 0 ? '+' : ''}${row.amount}%</b>
      <button type="button" class="tbtn ghost adv-m-del" title="刪除這條調變">✕</button>
    </div>`).join('') : '<p class="note">目前沒有任何調變，按下方按鈕新增。</p>';
    box.querySelectorAll('.adv-mtx-row').forEach(r => {
      const i = Number(r.dataset.i), row = P.matrix[i];
      r.querySelector('.adv-m-src').onchange = e => { row.src = e.target.value; touch(false); };
      r.querySelector('.adv-m-dest').onchange = e => { row.dest = e.target.value; touch(false); };
      const amt = r.querySelector('.adv-m-amt'), val = r.querySelector('.adv-m-val');
      amt.oninput = () => { row.amount = Number(amt.value); val.textContent = `${row.amount > 0 ? '+' : ''}${row.amount}%`; touch(true); };
      amt.onchange = () => touch(false);
      r.querySelector('.adv-m-del').onclick = () => { P.matrix.splice(i, 1); touch(false); renderMatrix(); };
    });
  }

  renderAll();
  panel.style.left = Math.max(8, Math.min(innerWidth - 720, innerWidth / 2 - 360)) + 'px';
  panel.style.top = '60px';
}
