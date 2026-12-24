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

export function tuningFrequency(midi, tuning) {
  if (!tuning || !Array.isArray(tuning.cents) || !tuning.cents.length) return 440 * Math.pow(2, (midi - 69) / 12);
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
