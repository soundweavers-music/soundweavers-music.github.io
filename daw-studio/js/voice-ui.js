// 人聲／口播綜合效果器面板
//
// 四張圖都由參數即時算出來（不是預先畫好的示意圖）：
//   ① 頻率響應：低切＋厚度／清楚度／空氣感三段
//   ② 清理：噪音閘與去呼吸聲的轉移曲線（輸入 dB → 輸出 dB）
//   ③ 動態：壓縮曲線（門檻、比例、補膝）
//   ④ 變音：半音階尺＋環形調變波形
// 「自動對 EQ」會讀播放中的輸入頻譜（preAnalyser），把三段拉到接近說話／唱歌的平衡。
import { store } from './state.js';
import { engine } from './engine.js';
import { pitchShiftClips } from './pitch-render.js';
import { toast } from './util.js';

const VARY_NAMES = ['關', '機器人', '娃娃音', '男→女', '女→男', '低沉', '巨人', '外星'];
const VARY_SEMIS = [0, 0, 7, 5, -5, -3, -7, 3];

const ROWS = [
  { k: 'lowcut', label: '低切', min: 40, max: 200, step: 5, fmt: v => `${Math.round(v)} Hz`, sub: () => '去掉麥克風的近講隆隆聲' },
  { k: 'body', label: '厚度', min: -8, max: 8, step: 0.5, fmt: dbFmt, sub: v => (v > 0.5 ? '胸腔共鳴更飽' : v < -0.5 ? '收薄、減少濁音' : '不動') },
  { k: 'presence', label: '清楚度', min: -8, max: 8, step: 0.5, fmt: dbFmt, sub: () => '3 kHz：咬字清不清楚' },
  { k: 'air', label: '空氣感', min: -8, max: 8, step: 0.5, fmt: dbFmt, sub: () => '9 kHz：齒音之後的細節' },
  { k: 'denoise', label: '降噪', min: 0, max: 100, step: 1, fmt: pct, sub: v => (v < 5 ? '關' : v < 40 ? '輕：冷氣、底噪' : v < 75 ? '中：房間雜音' : '重：明顯的嘶聲') },
  { k: 'breath', label: '去呼吸聲', min: 0, max: 100, step: 1, fmt: pct, sub: v => (v < 5 ? '關' : '只壓「安靜時的高頻氣音」') },
  { k: 'deess', label: '去齒音', min: 0, max: 18, step: 0.5, fmt: dbFmt, sub: v => (v < 0.5 ? '關' : v < 6 ? '輕' : v < 12 ? '一般' : '很用力（小心大舌頭）') },
  { k: 'deessFreq', label: '齒音頻率', min: 3000, max: 11000, step: 100, fmt: v => `${(v / 1000).toFixed(1)} kHz`, sub: () => '找不到就開下面「只聽齒音」' },
  { k: 'comp', label: '壓縮', min: 0, max: 100, step: 1, fmt: pct, sub: v => (v < 5 ? '關' : v < 40 ? '溫和（口播）' : v < 75 ? '紮實（唱歌）' : '壓很扁（電台）') },
  { k: 'makeup', label: '補償增益', min: 0, max: 18, step: 0.5, fmt: dbFmt, sub: () => '壓縮後把音量補回來' },
  { k: 'varyMix', label: '變音量', min: 0, max: 100, step: 1, fmt: pct, sub: () => '和原聲混合的比例', onlyVary: true },
  { k: 'output', label: '輸出', min: -18, max: 6, step: 0.5, fmt: dbFmt, sub: () => '' },
];

function dbFmt(v) { return `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`; }
function pct(v) { return `${Math.round(v)}%`; }

// 頻率響應的近似曲線（畫圖用，實際聲音是 biquad 算的，兩者形狀一致）
function eqCurveDb(f, P) {
  const lc = Math.max(20, P.lowcut || 90);
  let db = -20 * Math.log10(1 + (lc / f) * (lc / f));          // 12 dB/oct 的高通
  db += (P.body || 0) / (1 + Math.pow(f / 220, 2));            // 低架
  const oct = Math.log2(f / 3000);
  db += (P.presence || 0) * Math.exp(-oct * oct / 0.9);        // 鐘形（Q≈1）
  db += (P.air || 0) * (f * f / (f * f + 9000 * 9000));        // 高架
  return db;
}

export function voiceEditor(owner, desc, onChange) {
  const P = desc.params;
  const root = document.createElement('div');
  root.className = 'vfx';
  root.innerHTML = `
    <div class="vfx-hero">
      <div class="vfx-sexbtns">
        <button type="button" class="vfx-sex" data-sex="0">男聲</button>
        <button type="button" class="vfx-sex" data-sex="1">女聲</button>
      </div>
      <span class="vfx-hint vfx-sexhint"></span>
      <div class="spacer"></div>
      <button type="button" class="tbtn vfx-auto" title="播放這段聲音時按一下，量測 1.2 秒後自動設定三段 EQ">自動對 EQ</button>
    </div>
    <div class="vfx-plots">
      <figure class="vfx-fig"><canvas class="vfx-eq"></canvas><figcaption>① 頻率響應<span class="vfx-cap"></span></figcaption></figure>
      <figure class="vfx-fig"><canvas class="vfx-dyn"></canvas><figcaption>② 清理：噪音閘與去呼吸聲</figcaption></figure>
    </div>
    <div class="vfx-params"></div>
    <div class="vfx-varyhead"><b>③ 變音</b><span class="vfx-hint">即時處理；「高品質」用更長的顆粒窗，音準更穩但延遲更長</span></div>
    <div class="vfx-chips"></div>
    <figure class="vfx-fig vfx-wide"><canvas class="vfx-vary"></canvas><figcaption>④ 音高位移</figcaption></figure>
    <div class="vfx-varyhead"><b>不即時（運算後音質更好）</b>
      <button type="button" class="tbtn vfx-render">算進選取的片段…</button>
      <span class="vfx-hint">用 WSOLA 真的重算音高，音準準確、不會有顆粒感的顫動；要幾秒到幾十秒。</span></div>
    <p class="vfx-hint vfx-foot">順序固定：低切 → 降噪 → 去呼吸聲 → 去齒音 → 壓縮 → 三段 EQ → 變音。播放與輸出檔案結果一致，延遲會自動補償。</p>`;
  const $ = s => root.querySelector(s);
  const box = $('.vfx-params');
  const refresh = [];

  function live() { store.dirty = true; store.emit('fx-live', {}); }
  function changed() { onChange(false); }
  function drawAll() { drawEq(); drawDyn(); drawVary(); refresh.forEach(f => f()); }

  // ── 聲線 ──
  const sexBtns = [...root.querySelectorAll('.vfx-sex')];
  function showSex() {
    sexBtns.forEach(b => b.classList.toggle('on', +b.dataset.sex === (P.sex | 0)));
    $('.vfx-sexhint').textContent = (P.sex | 0) === 0
      ? '低頻留多一點、空氣感在 8 kHz'
      : '低切高一點、清楚度多一點、空氣感在 9 kHz';
  }
  sexBtns.forEach(b => { b.onclick = () => { store.checkpoint(); P.sex = +b.dataset.sex; showSex(); changed(); drawAll(); }; });

  // ── 參數列 ──
  for (const R of ROWS) {
    const row = document.createElement('label');
    row.className = 'fx-row';
    row.innerHTML = `<span class="fx-lbl">${R.label}</span><input type="range" min="0" max="1000" step="1"><span class="fx-val"></span><em class="vfx-sub"></em>`;
    const inp = row.querySelector('input'), val = row.querySelector('.fx-val'), em = row.querySelector('em');
    const toPos = v => (v - R.min) / (R.max - R.min);
    const fromPos = t => Math.round((R.min + t * (R.max - R.min)) / R.step) * R.step;
    const show = () => {
      val.textContent = R.fmt(P[R.k]);
      em.textContent = R.sub ? R.sub(P[R.k], P) : '';
      row.style.display = R.onlyVary && !(P.vary | 0) ? 'none' : '';
      if (document.activeElement !== inp) inp.value = Math.round(toPos(P[R.k]) * 1000);
    };
    inp.value = Math.round(toPos(P[R.k]) * 1000);
    show();
    inp.addEventListener('pointerdown', () => store.checkpoint());
    inp.addEventListener('keydown', e => e.stopPropagation());
    inp.addEventListener('input', () => { P[R.k] = fromPos(inp.value / 1000); show(); live(); drawAll(); });
    inp.addEventListener('change', () => changed());
    box.appendChild(row);
    refresh.push(show);
  }

  // ── 變音預設 ──
  const chips = $('.vfx-chips');
  chips.innerHTML = VARY_NAMES.map((n, i) => `<button type="button" class="vfx-chip${i === (P.vary | 0) ? ' on' : ''}" data-v="${i}">${n}</button>`).join('')
    + `<label class="vfx-hq"><input type="checkbox"><span>高品質</span></label>`;
  const hq = chips.querySelector('.vfx-hq input');
  hq.checked = !!P.varyHQ;
  chips.querySelectorAll('.vfx-chip').forEach(b => {
    b.onclick = () => {
      store.checkpoint();
      P.vary = +b.dataset.v;
      if (P.vary && (P.varyMix ?? 100) < 40) P.varyMix = 100;
      chips.querySelectorAll('.vfx-chip').forEach(x => x.classList.toggle('on', x === b));
      hq.checked = !!P.varyHQ;
      changed(); drawAll();
    };
  });
  hq.addEventListener('change', () => { store.checkpoint(); P.varyHQ = hq.checked ? 1 : 0; changed(); drawAll(); });

  // ── 不即時：把選取的片段用 WSOLA 真的重算音高（跟片段右鍵「升降音…」同一條路） ──
  $('.vfx-render').onclick = async () => {
    const semis = VARY_SEMIS[P.vary | 0] || 0;
    if (!semis) { toast('先選一個有音高位移的變音（機器人、外星沒有位移，請用即時）', 'warn'); return; }
    const ids = [...(store.selection && store.selection.clipIds ? store.selection.clipIds : [])];
    if (!ids.length) { toast('先在時間軸上選取要處理的片段', 'warn'); return; }
    toast(`開始高品質變音：${semis > 0 ? '+' : ''}${semis} 半音（${ids.length} 個片段）`);
    await pitchShiftClips(ids, semis, 0);
  };

  // ── 自動對 EQ ──
  const autoB = $('.vfx-auto');
  autoB.onclick = async () => {
    const inst = engine.ctx && engine.fxInstance(owner, desc.id);
    const ana = inst && (inst.preAnalyser || inst.analyser);
    if (!ana) { autoB.textContent = '先播放再按'; setTimeout(() => { autoB.textContent = '自動對 EQ'; }, 1800); return; }
    autoB.textContent = '分析中…'; autoB.disabled = true;
    const bins = ana.frequencyBinCount, sr = engine.ctx.sampleRate, n = ana.fftSize;
    const acc = new Float64Array(bins);
    let frames = 0;
    const t0 = performance.now();
    await new Promise(res => {
      const tick = () => {
        const a = new Float32Array(bins);
        ana.getFloatFrequencyData(a);
        for (let i = 0; i < bins; i++) acc[i] += Math.pow(10, a[i] / 20);
        frames++;
        if (performance.now() - t0 < 1200) requestAnimationFrame(tick); else res();
      };
      tick();
    });
    const band = (lo, hi) => {
      let s = 0, k = 0;
      for (let i = Math.ceil(lo / (sr / n)); i <= Math.min(bins - 1, Math.floor(hi / (sr / n))); i++) { s += acc[i] / frames; k++; }
      return k ? 20 * Math.log10(s / k + 1e-9) : -90;
    };
    const mid = band(300, 2000), low = band(80, 250), pres = band(2500, 5000), airb = band(8000, 14000);
    const cl = v => Math.max(-8, Math.min(8, Math.round(v * 2) / 2));
    store.checkpoint();
    P.body = cl(mid - 2 - low);
    P.presence = cl(mid - 2 - pres);
    P.air = cl(mid - 9 - airb);
    autoB.textContent = '自動對 EQ';
    autoB.disabled = false;
    changed(); drawAll();
  };

  // ── 畫圖 ──
  function cvSetup(cv, h) {
    const dpr = devicePixelRatio || 1;
    const W = cv.clientWidth || 260, H = h || cv.clientHeight || 150;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#14161c'); bg.addColorStop(1, '#0b0c10');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    return { g, W, H };
  }

  function drawEq() {
    const cv = $('.vfx-eq');
    const { g, W, H } = cvSetup(cv, 150);
    const f0 = 40, f1 = 16000, pad = 8;
    const x = f => pad + (Math.log(f / f0) / Math.log(f1 / f0)) * (W - pad * 2);
    const y = db => H / 2 - (db / 18) * (H / 2 - 10);
    g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 1; g.font = '9px ui-monospace'; g.fillStyle = 'rgba(255,255,255,.25)';
    for (const db of [-18, -12, -6, 6, 12, 18]) { g.beginPath(); g.moveTo(pad, y(db)); g.lineTo(W - pad, y(db)); g.stroke(); }
    for (const f of [100, 1000, 10000]) { g.beginPath(); g.moveTo(x(f), 4); g.lineTo(x(f), H - 4); g.stroke(); g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x(f) + 2, H - 3); }
    g.strokeStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.moveTo(pad, y(0)); g.lineTo(W - pad, y(0)); g.stroke();
    // 曲線
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(53,201,165,.45)'); grad.addColorStop(1, 'rgba(53,201,165,.02)');
    g.beginPath();
    for (let i = 0; i <= 160; i++) {
      const f = f0 * Math.pow(f1 / f0, i / 160);
      const px = x(f), py = y(Math.max(-18, Math.min(18, eqCurveDb(f, P))));
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    const stroke = g.strokeStyle;
    g.strokeStyle = '#35c9a5'; g.lineWidth = 2; g.stroke();
    // 填色
    g.lineTo(x(f1), y(-18)); g.lineTo(x(f0), y(-18)); g.closePath();
    g.fillStyle = grad; g.fill();
    g.strokeStyle = stroke; g.lineWidth = 1;
    // 三個節點的圓點
    for (const [f, k, col] of [[220, 'body', '#f5b83d'], [3000, 'presence', '#4f9dff'], [9000, 'air', '#b58bff']]) {
      if (!P[k]) continue;
      const py = y(Math.max(-18, Math.min(18, eqCurveDb(f, P))));
      g.fillStyle = col; g.beginPath(); g.arc(x(f), py, 3, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,.4)';
    $('.vfx-cap').textContent = ` · ${Math.round(P.lowcut)} Hz 以下切掉`;
  }

  function drawDyn() {
    const cv = $('.vfx-dyn');
    const { g, W, H } = cvSetup(cv, 150);
    const pad = 10;
    const x = v => pad + ((v + 60) / 60) * (W - pad * 2);    // 輸入 -60..0 dB → 左→右
    const y = db => H - pad - ((db + 60) / 60) * (H - pad * 2);
    g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 1;
    for (let d = 0; d >= -60; d -= 12) { g.beginPath(); g.moveTo(pad, y(d)); g.lineTo(W - pad, y(d)); g.stroke(); }
    g.strokeStyle = 'rgba(255,255,255,.1)';
    g.beginPath(); g.moveTo(pad, y(-60)); g.lineTo(W - pad, y(0)); g.stroke();   // 1:1 參考線
    // 噪音閘（全頻）
    // 噪音閘／向下擴展：門檻以下把「低於門檻的 dB 數」乘上 (1 − 1/ratio)，最多壓 range dB
    // （跟 fx-worklet.js 的 Gate 同一個公式）
    const gate = (d, th, ratio, range) => {
      if (d >= th) return d;
      const slope = ratio >= 19.5 ? 1 : 1 - 1 / ratio;
      return d + Math.max(-range, (d - th) * slope);
    };
    const m = Math.max(0, Math.min(1, (P.denoise || 0) / 100));
    const th = -60 + m * 35, ratio = m < 0.02 ? 1 : 1 + m * 19, range = m * 60;
    g.beginPath();
    for (let i = 0; i <= 120; i++) {
      const d = -60 + i * 0.5;
      const outd = d < th ? Math.max(-60, gate(d, th, ratio, range)) : d;
      if (i === 0) g.moveTo(x(d), y(outd)); else g.lineTo(x(d), y(outd));
    }
    g.strokeStyle = '#f5b83d'; g.lineWidth = 2; g.stroke();
    // 去呼吸聲（只聽高頻，門檻以下壓得比較淺）
    const mb = Math.max(0, Math.min(1, (P.breath || 0) / 100));
    const thb0 = -55 + mb * 18, rb0 = 1.5 + mb * 6, rgb0 = mb * 20;
    g.beginPath();
    for (let i = 0; i <= 120; i++) {
      const d = -60 + i * 0.5;
      const outd = d < thb0 ? Math.max(-60, gate(d, thb0, rb0, rgb0)) : d;
      if (i === 0) g.moveTo(x(d), y(outd)); else g.lineTo(x(d), y(outd));
    }
    g.strokeStyle = '#35c9a5'; g.lineWidth = 2; g.stroke();
    // 壓縮
    const c = Math.max(0, Math.min(1, (P.comp || 0) / 100));
    if (c >= 0.02) {
      const cth = -12 - c * 30, cr = 1.5 + c * 6;
      g.beginPath();
      for (let i = 0; i <= 120; i++) {
        const d = -60 + i * 0.5;
        const outd = d > cth ? cth + (d - cth) / cr : d;
        if (i === 0) g.moveTo(x(d), y(outd)); else g.lineTo(x(d), y(outd));
      }
      g.strokeStyle = '#4f9dff'; g.lineWidth = 2; g.setLineDash([4, 3]); g.stroke(); g.setLineDash([]);
    }
    g.font = '9px ui-monospace'; g.fillStyle = 'rgba(255,255,255,.3)';
    g.fillText('輸入 dB →', pad, H - 2);
    g.fillStyle = 'rgba(255,255,255,.45)';
    g.fillText('黃 噪音閘　綠 去呼吸　藍 壓縮', pad + 2, 10);
  }

  function drawVary() {
    const cv = $('.vfx-vary');
    const { g, W, H } = cvSetup(cv, 96);
    const on = (P.vary | 0) > 0;
    const pad = 14, mid = H * 0.62, semis = on ? VARY_SEMIS[P.vary | 0] : 0;
    const x = s => pad + ((s + 12) / 24) * (W - pad * 2);
    // 刻度
    g.strokeStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.moveTo(pad, mid); g.lineTo(W - pad, mid); g.stroke();
    g.font = '9px ui-monospace';
    for (let s = -12; s <= 12; s += 2) {
      const px = x(s);
      g.strokeStyle = s === 0 ? 'rgba(255,255,255,.45)' : 'rgba(255,255,255,.14)';
      g.beginPath(); g.moveTo(px, mid - 5); g.lineTo(px, mid + 5); g.stroke();
      if (s % 4 === 0) { g.fillStyle = 'rgba(255,255,255,.35)'; g.fillText(s === 0 ? '0（原音）' : (s > 0 ? '+' + s : s), px - (s === 0 ? 16 : 5), mid + 20); }
    }
    if (!on) {
      g.fillStyle = 'rgba(255,255,255,.35)'; g.font = '12px sans-serif';
      g.fillText('變音關閉：點上面的預設開始（機器人、娃娃音、男→女…）', pad, mid - 18);
      return;
    }
    // 原音 → 變音 的箭頭
    const x0 = x(0), x1 = x(semis);
    g.strokeStyle = '#b58bff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x0, mid); g.lineTo(x1, mid); g.stroke();
    g.beginPath(); g.moveTo(x1, mid); g.lineTo(x1 - Math.sign(semis || 1) * 7, mid - 4); g.lineTo(x1 - Math.sign(semis || 1) * 7, mid + 4); g.closePath();
    g.fillStyle = '#b58bff'; g.fill();
    g.beginPath(); g.arc(x0, mid, 4, 0, Math.PI * 2); g.fill();
    // 環形調變波形（機器人／外星）
    const ring = [0, 1, 0, 0, 0, 0, 0, 0.55][P.vary | 0] || 0;
    if (ring > 0) {
      g.strokeStyle = 'rgba(245,184,61,.9)'; g.lineWidth = 1.5; g.beginPath();
      for (let i = 0; i <= 200; i++) {
        const t = i / 200 * Math.PI * 6, px = pad + i / 200 * (W - pad * 2);
        const py = H * 0.24 + Math.sin(t) * Math.cos(t * 3) * 10 * ring;
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.stroke();
      g.fillStyle = 'rgba(245,184,61,.8)'; g.font = '9px ui-monospace';
      g.fillText('環形調變（機器人感）', pad, H * 0.24 - 14);
    }
    g.fillStyle = 'rgba(255,255,255,.5)'; g.font = '10px ui-monospace';
    g.fillText(`${VARY_NAMES[P.vary | 0]} · ${semis > 0 ? '+' : ''}${semis} 半音${P.varyHQ ? ' · 高品質' : ''}`, pad, 12);
  }

  showSex();
  drawAll();
  const ro = () => { drawAll(); };
  addEventListener('resize', ro);
  root._dispose = () => removeEventListener('resize', ro);
  root._refresh = () => { showSex(); drawAll(); };
  return root;
}
