// 共用的圖形元件（純 SVG 字串）：智慧編曲、智慧混音、專輯母帶三個視窗共用。
// 這裡只畫圖，不碰資料；呼叫端把量到的數字丟進來就好。

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ── 圖示：16×16 線條圖，stroke 用 currentColor 跟著主題變 ──────
const PATHS = {
  spark: 'M8 1.5l1.6 4.2L14 7.3l-4.4 1.6L8 13.1 6.4 8.9 2 7.3l4.4-1.6z',
  mixer: 'M3 3v10M8 3v10M13 3v10M1.5 10h3M6.5 6h3M11.5 8h3',
  vinyl: 'M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM8 6.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z',
  wave: 'M1 8h1.6l1-4 1.6 8 1.6-6 1.4 3 1.4-2 1.4 4 1.6-7 1 4H15',
  mic: 'M8 1.5a2.2 2.2 0 00-2.2 2.2v3.6a2.2 2.2 0 004.4 0V3.7A2.2 2.2 0 008 1.5zM3.6 7.5a4.4 4.4 0 008.8 0M8 12v2.5',
  drum: 'M2 5.5h12M2 10.5h12M2 5.5c0 2.8 2.7 5 6 5s6-2.2 6-5M2 5.5c0-1.4 2.7-2.5 6-2.5s6 1.1 6 2.5',
  note: 'M6 12.5a1.8 1.8 0 11-3.6 0 1.8 1.8 0 013.6 0zM12.6 10.8a1.8 1.8 0 11-3.6 0 1.8 1.8 0 013.6 0zM6 12.5V3.2l6.6-1.4v9',
  eq: 'M2 12V9M5 12V6M8 12V4M11 12V7M14 12V3',
  comp: 'M2 11c1-5 3-7 6-7s5 2 6 7M2 14h12',
  verb: 'M2.5 6.5a5.5 5.5 0 0111 0M4 9a4 4 0 018 0M5.5 11.5a2.5 2.5 0 015 0',
  breath: 'M2 8c1.6 0 2.4-2.5 4-2.5S8.4 10 10 10s2.4-2 4-2',
  check: 'M2.5 8.5l3.5 3.5 7-8',
  piano: 'M2 4.5h12v8H2zM5.3 4.5v5M8 4.5v5M10.7 4.5v5',
  guitar: 'M10.5 2.5l3 3-4.6 4.6M8.9 10.1a2.9 2.9 0 11-4.1 4.1 2.9 2.9 0 014.1-4.1zM6.6 6.8l2.6 2.6',
  violin: 'M9.6 2.4l4 4M11 4l-4.6 4.6M5.2 7.4a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6zM5.2 5v2.4M5.2 13v-2.4',
  drumsKit: 'M2 6.5h6v4H2zM10 8.5h4v4h-4zM5 6.5V4M12 8.5V6',
  synth: 'M2 5h12v6.5H2zM4.4 5v3.6M6.8 5v3.6M9.2 5v3.6M11.6 5v3.6M3.6 13v1.4M12.4 13v1.4',
  film: 'M2.5 4h11v8h-11zM2.5 6.5h11M2.5 9.5h11M5 4v2.5M8 4v2.5M11 4v2.5M5 9.5V12M8 9.5V12M11 9.5V12',
  textT: 'M4 3h8M8 3v10M6 13h4',
  person: 'M8 3.2a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4zM3.5 13.5a4.5 4.5 0 019 0',
};

export function icon(name, size = 16, cls = '') {
  const d = PATHS[name] || PATHS.spark;
  return `<svg class="uiv ${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">`
    + `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

// ── 頻譜：八段長條（dB 相對值，-60～0）────────────────────────
const BAND_LABEL = ['sub', 'low', 'lowm', 'mid', 'himid', 'pres', 'sib', 'air'];
export function spectrumSVG(bands, { w = 220, h = 46 } = {}) {
  const vals = BAND_LABEL.map(k => Math.max(-58, Math.min(0, bands?.[
    { sub: 'sub', low: 'low', lowm: 'lowmid', mid: 'mid', himid: 'himid', pres: 'presence', sib: 'sib', air: 'air' }[k]] ?? -58)));
  const bw = w / vals.length;
  const bars = vals.map((v, i) => {
    const bh = Math.max(2, (v + 58) / 58 * (h - 8));
    const col = i < 2 ? '#7a9cc4' : i < 5 ? '#A67C52' : '#c79a6a';
    return `<rect x="${(i * bw + 1.2).toFixed(1)}" y="${(h - 4 - bh).toFixed(1)}" width="${(bw - 2.4).toFixed(1)}" `
      + `height="${bh.toFixed(1)}" rx="2" fill="${col}" opacity="${0.45 + 0.55 * Math.min(1, (v + 58) / 40)}"/>`;
  }).join('');
  return `<svg class="uiv spectrum" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="頻譜">`
    + `<line x1="0" y1="${h - 4}" x2="${w}" y2="${h - 4}" stroke="var(--line)" stroke-width="1"/>${bars}</svg>`;
}

// ── 迷你波形：把 AudioBuffer 取樣成幾個峰值 ────────────────────
export function peaksOf(buffer, n = 64) {
  if (!buffer) return [];
  const d = buffer.getChannelData(0);
  const step = Math.floor(d.length / n) || 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j += 8) m = Math.max(m, Math.abs(d[j]));
    out.push(m);
  }
  const top = Math.max(0.001, ...out);
  return out.map(v => v / top);
}

export function waveSVG(peaks, { w = 160, h = 32, color = 'var(--accent)' } = {}) {
  if (!peaks?.length) return `<svg class="uiv wave" width="${w}" height="${h}"></svg>`;
  const mid = h / 2, bw = w / peaks.length;
  const bars = peaks.map((p, i) => {
    const bh = Math.max(1, p * (h - 4));
    return `<rect x="${(i * bw).toFixed(1)}" y="${(mid - bh / 2).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" `
      + `height="${bh.toFixed(1)}" rx="${Math.min(1.4, bw / 3).toFixed(1)}" fill="${color}" opacity="0.72"/>`;
  }).join('');
  return `<svg class="uiv wave" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="波形">${bars}</svg>`;
}

// ── 響度表：目前值 + 目標刻度 ──────────────────────────────────
export function meterSVG(value, target, { min = -30, max = -5, w = 150, h = 10 } = {}) {
  const p = v => Math.max(0, Math.min(1, (v - min) / (max - min)));
  const x = v => (p(v) * w).toFixed(1);
  const t = target != null ? `<line x1="${x(target)}" y1="-2" x2="${x(target)}" y2="${h + 2}" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 2" opacity=".8"/>` : '';
  const grad = `<defs><linearGradient id="uivg" x1="0" x2="1"><stop offset="0" stop-color="#7a9cc4"/><stop offset=".6" stop-color="#A67C52"/><stop offset="1" stop-color="#c2553c"/></linearGradient></defs>`;
  return `<svg class="uiv meter" width="${w}" height="${h + 4}" viewBox="0 -2 ${w} ${h + 4}" aria-label="響度">`
    + `${grad}<rect x="0" y="0" width="${w}" height="${h}" rx="${h / 2}" fill="var(--line)" opacity=".5"/>`
    + `<rect x="0" y="0" width="${x(value)}" height="${h}" rx="${h / 2}" fill="url(#uivg)"/>${t}</svg>`;
}

// ── 和弦條：每個和弦一格，級數或和弦名 ────────────────────────
const DEG = ['I', '♭II', 'II', '♭III', 'III', 'IV', '♭V', 'V', '♭VI', 'VI', '♭VII', 'VII'];
const ROOT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export function chordStrip(chords, key, { w = 420 } = {}) {
  if (!chords?.length) return '';
  const cols = Math.min(chords.length, 16);
  const cw = Math.max(28, Math.floor(w / cols));
  const tiles = chords.slice(0, 16).map((c, i) => {
    const deg = (((c.root - (key?.key ?? 0)) % 12) + 12) % 12;
    const label = key ? DEG[deg] + (c.q === 'm' ? 'm' : c.q === '7' ? '7' : c.q === 'maj7' ? 'M7' : c.q === 'm7' ? 'm7' : '') : (ROOT[c.root] || '');
    const major = c.q === '' || c.q === 'maj7';
    return `<div class="uiv-chord${major ? '' : ' minor'}" style="width:${cw - 4}px" title="${esc(ROOT[c.root])}${esc(c.q)}">${esc(label)}</div>`;
  }).join('');
  return `<div class="uiv-chords">${tiles}</div>`;
}

// ── 段落時間軸：按小節數等比的小色塊 ──────────────────────────
const SEC_COLOR = {
  intro: '#9db4c8', verse: '#8fb59a', verse2: '#7aa887', pre: '#d8b26a', chorus: '#c98b62',
  chorus2: '#b9784f', bridge: '#a68bc4', interlude: '#c4a58b', solo: '#c49a9a',
  outro: '#8d8d8d', ending: '#8d8d8d', fill: '#c8c8c8', start: '#c8c8c8',
};
export const secColor = id => SEC_COLOR[id] || '#b3a79b';

export function sectionStrip(segs, { w = 520, h = 26 } = {}) {
  if (!segs?.length) return '';
  const total = segs.reduce((a, s) => a + Math.max(0, s.bars), 0) || 1;
  let x = 0;
  const blocks = segs.map(s => {
    const bw = Math.max(6, Math.max(0, s.bars) / total * w);
    const b = `<g><rect x="${x.toFixed(1)}" y="0" width="${(bw - 2).toFixed(1)}" height="${h}" rx="5" fill="${secColor(s.sec)}" opacity=".9"/>`
      + `<text x="${(x + bw / 2).toFixed(1)}" y="${h / 2 + 4}" text-anchor="middle" font-size="10.5" fill="#fff" font-weight="700">${esc(s.label || '')}</text></g>`;
    x += bw;
    return b;
  }).join('');
  return `<svg class="uiv sections" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="段落">${blocks}</svg>`;
}

// ── 效果器鏈：圖示 → 名稱 → 圖示 → … ─────────────────────────
const FX_ICON = { eq: 'eq', comp: 'comp', deess: 'breath', gate: 'breath', reverb: 'verb', delay: 'wave',
  tune: 'note', harm: 'mic', sat: 'comp', limiter: 'comp', transient: 'drum', width: 'mixer', mbcomp: 'comp' };
const FX_NAME = { eq: 'EQ', comp: 'Comp', deess: 'De-ess', gate: 'Gate', reverb: 'Verb', delay: 'Delay',
  tune: '修音', harm: '和聲', sat: 'Sat', limiter: 'Limit', transient: 'Trans', width: 'Width', mbcomp: 'MB' };

export function chainHTML(chain) {
  if (!chain?.length) return '<span class="uiv-none">（不加工）</span>';
  return chain.map(([type], i) => (i ? '<span class="uiv-arrow">→</span>' : '')
    + `<span class="uiv-fx" title="${esc(type)}">${icon(FX_ICON[type] || 'spark', 13)}${FX_NAME[type] || esc(type)}</span>`).join('');
}

// ── 軌道圖示：合成器 preset → 圖示；音訊軌用 waveform ────────────
const PRESET_ICON = {
  piano: 'piano', epiano: 'piano', organ: 'piano', strings: 'violin', pizz: 'violin',
  pad: 'synth', lead: 'synth', pluck: 'guitar', aguitar: 'guitar', aguitarStrum: 'guitar', aguitarMute: 'guitar', nguitar: 'guitar',
  eguitar: 'guitar', dguitar: 'guitar', bass: 'guitar', fbass: 'guitar',
  bells: 'note', marimba: 'drumsKit', drums: 'drumsKit',
};
export const TRACK_ICONS = ['piano', 'guitar', 'violin', 'drumsKit', 'synth', 'mic', 'wave',
  'note', 'vinyl', 'film', 'textT', 'person'];

export function trackIconName(t) {
  if (!t) return 'wave';
  if (t.icon && (TRACK_ICONS.includes(t.icon) || t.icon === 'wave')) return t.icon;
  if (t.kind === 'video') return 'film';
  if (t.kind === 'text' || t.kind === 'sub') return 'textT';
  if (t.kind === 'midi') return PRESET_ICON[t.instrument] || 'piano';
  const n = (t.name || '').toLowerCase();
  if (/主唱|人聲|vocal|vox|唱/.test(n)) return 'mic';
  if (/鼓|drum|perc/.test(n)) return 'drumsKit';
  if (/bass|低音|貝斯/.test(n)) return 'guitar';
  if (/吉他|guitar/.test(n)) return 'guitar';
  if (/鋼琴|piano|keys/.test(n)) return 'piano';
  return 'wave';
}

export function trackIconHTML(t, size = 15) {
  if (t?.iconImage) {
    return `<img class="uiv-img" src="${t.iconImage}" width="${size + 3}" height="${size + 3}" alt="">`;
  }
  return icon(trackIconName(t), size);
}

export const _uiv = { icon, spectrumSVG, waveSVG, meterSVG, chordStrip, sectionStrip, chainHTML,
  peaksOf, secColor, trackIconHTML, trackIconName, TRACK_ICONS };
