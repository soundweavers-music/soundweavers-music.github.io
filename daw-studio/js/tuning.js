// 微分音律制：解析 Scala .scl，把 MIDI 音高轉成律制上的頻率／分數 MIDI。
// 專案可套用一個律制（project.tuning）；未設定時走標準 12 平均律。

export const BUILTIN_TUNINGS = [
  { id: '12tet', name: '12 平均律（標準）', cents: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100], period: 1200, refMidi: 60, refHz: 261.625565 },
  { id: 'just', name: '純律大調 Just Intonation', cents: [0, 111.731, 203.91, 315.641, 386.314, 498.045, 590.224, 701.955, 813.686, 884.359, 1017.596, 1088.269], period: 1200, refMidi: 60, refHz: 261.625565 },
  { id: 'pyth', name: '畢氏律 Pythagorean', cents: [0, 113.685, 203.91, 294.135, 407.82, 498.045, 611.73, 701.955, 815.64, 905.865, 996.09, 1109.775], period: 1200, refMidi: 60, refHz: 261.625565 },
  { id: '19tet', name: '19 平均律（19-TET）', cents: Array.from({ length: 19 }, (_, i) => i * 1200 / 19), period: 1200, refMidi: 60, refHz: 261.625565 },
  { id: '24tet', name: '24 平均律（四分之一音）', cents: Array.from({ length: 24 }, (_, i) => i * 50), period: 1200, refMidi: 60, refHz: 261.625565 },
  { id: '31tet', name: '31 平均律（31-TET）', cents: Array.from({ length: 31 }, (_, i) => i * 1200 / 31), period: 1200, refMidi: 60, refHz: 261.625565 },
  { id: 'slendro', name: '爪哇 Slendro（五聲近似）', cents: [0, 231, 474, 717, 955], period: 1200, refMidi: 60, refHz: 261.625565 },
  { id: 'pelog', name: '爪哇 Pelog（七聲近似）', cents: [0, 120, 270, 540, 670, 790, 990], period: 1200, refMidi: 60, refHz: 261.625565 },
];

export function blockTuning(id) {
  const b = BUILTIN_TUNINGS.find(x => x.id === id);
  if (!b || b.id === '12tet') return null;
  return { ...b, builtin: b.id };
}

const num = s => Number(String(s).trim().replace(',', '.'));
export function centsOfToken(tok) {
  const s = tok.trim();
  if (!s || s.startsWith('!')) return null;
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(num);
    if (!(a > 0 && b > 0)) return null;
    return 1200 * Math.log2(a / b);
  }
  const v = num(s.replace(/\.$/, ''));
  return Number.isFinite(v) ? v : null;
}

// Scala .scl：第一行說明、第二行音數、其後每行一個音（分音或比率）。
// 回傳 { name, cents:[0,...], period, refMidi:60, refHz:440*2^((refMidi-69)/12) }
export function parseScala(text, fileName = '') {
  const lines = String(text || '').split(/\r?\n/).map(s => s.replace(/\s*!.*$/, '').trim()).filter(s => s && !s.startsWith('!'));
  if (lines.length < 3) throw new Error('Scala 檔案格式不完整');
  const name = lines[0] || fileName || 'Scala 音階';
  const count = parseInt(lines[1], 10);
  if (!Number.isFinite(count) || count < 1) throw new Error('Scala 音數無效');
  const values = [];
  for (const line of lines.slice(2)) {
    if (values.length >= count) break;
    const tok = line.split(/\s+/)[0];
    const c = centsOfToken(tok);
    if (c !== null) values.push(c);
  }
  if (values.length < count) throw new Error(`Scala 檔案只有 ${values.length}／${count} 個音`);
  const period = values[count - 1] > 0 ? values[count - 1] : 1200;
  // Scala 慣例：第一音通常不列 1/1；若最後一個值是 1200，代表完整八度，不要把重複的 0/1200 留成兩個度
  const cents = [0, ...values.filter(v => v > 0 && Math.abs(v - period) > 1e-6)];
  if (!(period > 0)) throw new Error('Scala 週期無效');
  return {
    name, cents, period, refMidi: 60, refHz: 261.625565,
    source: fileName || '', scala: true,
  };
}

// Scala .kbm 鍵盤映射：把 MIDI 鍵對應到音階度數（可設參考音、八度度數、未指定鍵與逐鍵映射）
export function parseKbm(text, fileName = '') {
  const raw = String(text || '').split(/\r?\n/);
  const lines = [];
  let name = (fileName || 'keyboard.kbm').replace(/\.kbm$/i, '');
  for (const r of raw) {
    const clean = r.replace(/!.*$/, '').trim();
    if (!clean) continue;
    if (!lines.length && !/^[-+]?\d/.test(clean) && !/^x$/i.test(clean)) { name = clean; continue; }
    lines.push(clean);
  }
  const nums = [];
  let idx = 0;
  while (idx < lines.length && nums.length < 8) {
    const tok = lines[idx++];
    if (/^x$/i.test(tok)) break;
    const v = Number(tok.split(/\s+/)[0]);
    if (!Number.isFinite(v)) break;
    nums.push(v);
  }
  if (nums.length < 7) throw new Error('.kbm 檔案欄位不完整（需要至少 7 個數值）');
  const [first, last, middle, refNote, refFreq, octaveDegree, unmapped] = nums;
  if (!(refFreq > 0) || !(octaveDegree > 0) || !(last >= first)) throw new Error('.kbm 數值無效');
  const count = nums.length >= 8 ? Math.max(0, Math.floor(nums[7])) : 0;
  const map = [];
  for (let i = 0; i < count && idx < lines.length; i++) {
    const row = lines[idx++].split(/\s+/);
    if (/^x$/i.test(row[0])) { map[i] = null; continue; }
    const deg = Number(row[0]);
    if (!Number.isFinite(deg)) { map[i] = null; continue; }
    const off = row.length > 1 && Number.isFinite(Number(row[1])) ? Number(row[1]) : 0;
    map[i] = { degree: deg, offsetCents: off };
  }
  return {
    name, kbm: {
      first: Math.max(0, Math.min(127, Math.floor(first))),
      last: Math.max(0, Math.min(127, Math.floor(last))),
      middle, refNote, refFreq, octaveDegree, unmapped, map,
    }, source: fileName || '',
  };
}

export function applyKbm(tuning, kbm) {
  if (!tuning) throw new Error('請先匯入 Scala .scl 音階，再套用 .kbm 鍵盤映射');
  return { ...tuning, kbm: kbm.kbm, kbmName: kbm.name, name: `${tuning.name} × ${kbm.name}` };
}

function degreeCents(tuning, degree, offsetCents = 0) {
  const cents = tuning.cents || [];
  const n = cents.length;
  if (!n) return degree * 100 + offsetCents;
  const period = tuning.period || 1200;
  const lo = Math.floor(degree + 1e-9);
  const frac = degree - lo;
  const oct = Math.floor(lo / n);
  const i = ((lo % n) + n) % n;
  const base = cents[i] + oct * period;
  if (frac < 1e-9) return base + offsetCents;
  const next = i + 1 < n ? cents[i + 1] + oct * period : cents[0] + (oct + 1) * period;
  return base + frac * (next - base) + offsetCents;
}

function kbmDegree(tuning, midi) {
  const k = tuning.kbm;
  if (!k) return null;
  const key = Math.round(midi);
  if (k.map && k.map.length && key >= k.first && key <= k.last) {
    const e = k.map[key - k.first];
    if (e) return { degree: e.degree, offsetCents: e.offsetCents || 0 };
    if (k.unmapped >= 0) return { degree: k.unmapped, offsetCents: 0 };
    return { degree: (key - k.middle) * k.octaveDegree / 12, offsetCents: 0 };
  }
  if (key >= k.first && key <= k.last) {
    return { degree: (key - k.middle) * k.octaveDegree / 12, offsetCents: 0 };
  }
  // 範圍外：以最近的邊界延伸
  const clamped = Math.max(k.first, Math.min(k.last, key));
  const d = (clamped - k.middle) * k.octaveDegree / 12 + (key - clamped) * k.octaveDegree / 12;
  return { degree: d, offsetCents: 0 };
}

export function tuningFrequency(midi, tuning) {
  if (!tuning) return 440 * Math.pow(2, (midi - 69) / 12);
  if (tuning.kbm && Array.isArray(tuning.cents)) {
    const k = tuning.kbm;
    const dRef = kbmDegree(tuning, k.refNote);
    const refCents = degreeCents(tuning, dRef.degree, dRef.offsetCents);
    const m = kbmDegree(tuning, midi);
    const c = degreeCents(tuning, m.degree, m.offsetCents);
    return k.refFreq * Math.pow(2, (c - refCents) / 1200);
  }
  // AnaMark .tun：直接以 128 個 MIDI 音頻率表查表，音與音之間以對數頻率內插
  if (Array.isArray(tuning.noteHz) && tuning.noteHz.length) {
    const table = tuning.noteHz;
    const maxM = table.length - 1;
    const m = Math.max(0, Math.min(maxM, midi));
    const i0 = Math.floor(m), i1 = Math.min(maxM, i0 + 1);
    const a = table[i0], b = table[i1];
    if (!(a > 0)) return 440 * Math.pow(2, (midi - 69) / 12);
    if (!(b > 0) || i1 === i0) return a;
    const t = m - i0;
    return a * Math.pow(b / a, t);
  }
  if (!Array.isArray(tuning.cents) || !tuning.cents.length) return 440 * Math.pow(2, (midi - 69) / 12);
  const refMidi = tuning.refMidi ?? 60;
  const refHz = tuning.refHz || 261.625565;
  const cents = tuning.cents;
  const period = tuning.period || 1200;
  const n = cents.length;
  const rel = midi - refMidi;
  const floor = Math.floor(rel + 1e-9);
  const frac = rel - floor;
  const i = ((floor % n) + n) % n;
  const oct = Math.floor(floor / n);
  const base = cents[i] + oct * period;
  const next = i + 1 < n ? cents[i + 1] : cents[0] + period;
  const c = base + frac * (next - cents[i]);
  return refHz * Math.pow(2, c / 1200);
}

// AnaMark .tun：note N=frequencyHz（可只列部分音，其餘以八度／頻率比補齊）
export function parseTun(text, fileName = '') {
  const lines = String(text || '').split(/\r?\n/);
  const freq = new Map();
  let name = fileName || '.tun';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('!') && name === (fileName || '.tun')) {
      const h = line.replace(/^!\s*/, '').replace(/\.tun$/i, '').trim();
      if (h) name = h;
      continue;
    }
    if (line.startsWith('!') || line.startsWith(';')) continue;
    const m = line.match(/^note\s+(\d+)\s*=\s*([0-9]*\.?[0-9]+)/i);
    if (m) {
      const n = Number(m[1]), f = Number(m[2]);
      if (n >= 0 && n <= 127 && f > 0) freq.set(n, f);
      continue;
    }
    // 也接受「0 261.625」這種兩欄式寫法
    const m2 = line.match(/^(\d+)\s+([0-9]*\.?[0-9]+)\s*(?:Hz)?$/i);
    if (m2) {
      const n = Number(m2[1]), f = Number(m2[2]);
      if (n >= 0 && n <= 127 && f > 0) freq.set(n, f);
    }
  }
  if (freq.size < 2) throw new Error('.tun 檔案裡找不到足夠的 note N=frequency 設定');
  const keys = [...freq.keys()].sort((a, b) => a - b);
  // 缺的音以最接近的已知音對數內插或 2^(n/12) 延伸
  const noteHz = new Array(128).fill(0);
  for (const k of keys) noteHz[k] = freq.get(k);
  const first = keys[0], last = keys[keys.length - 1];
  for (let n = first - 1; n >= 0; n--) noteHz[n] = noteHz[first] * Math.pow(2, (n - first) / 12);
  for (let n = last + 1; n <= 127; n++) noteHz[n] = noteHz[last] * Math.pow(2, (n - last) / 12);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (b === a + 1) continue;
    for (let n = a + 1; n < b; n++) {
      const t = (n - a) / (b - a);
      noteHz[n] = noteHz[a] * Math.pow(noteHz[b] / noteHz[a], t);
    }
  }
  const f60 = noteHz[60] || noteHz[first] || 261.625565;
  const cents = Array.from({ length: 12 }, (_, i) => {
    const hz = noteHz[60 + i] || f60;
    return 1200 * Math.log2(hz / f60);
  });
  return {
    name, noteHz, cents, period: 1200, refMidi: 60, refHz: f60,
    source: fileName || '', tun: true,
  };
}

// 把一般 MIDI 音高依律制轉成「分數 MIDI」：既有合成器只要吃分數 MIDI 就能發出微分音。
// 這樣不用改每一個音色的發聲程式，也能和 12 平均律軌道共用同一套排程。
export function tuningMidi(midi, tuning) {
  if (!tuning || !Array.isArray(tuning.cents) || !tuning.cents.length) return midi;
  const hz = tuningFrequency(midi, tuning);
  return 69 + 12 * Math.log2(hz / 440);
}

export function tuningName(tuning) {
  if (!tuning) return '12 平均律';
  return tuning.name || 'Scala';
}

export function formatCents(c) {
  return `${(Math.round(c * 10) / 10).toFixed(1)}¢`;
}

export function exportScala(tuning) {
  if (!tuning) return '';
  const cents = tuning.cents || [];
  const vals = cents.slice(1).map(c => `${c.toFixed(3)}.`);
  vals.push(`${(tuning.period || 1200).toFixed(3)}.`);
  return [
    `! ${tuning.name || 'scale'}`,
    '!',
    tuning.name || 'scale',
    String(vals.length),
    ...vals,
  ].join('\r\n') + '\r\n';
}
