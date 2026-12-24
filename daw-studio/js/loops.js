// 循環素材庫（Loops）：內建世界音樂與常見曲風的 MIDI 循環，可試聽並插入播放頭所在小節。
// 全部用程式產生音符，不佔 repo 空間，也不需下載音檔。
import { store, newTrack, newMidiClip, MAX_TRACKS } from './state.js';
import { engine } from './engine.js';
import { scheduleNote, PRESETS } from './synth.js';
import { secToBeat } from './tempo.js';
import { toast, uid } from './util.js';

const n = (p, t, d, v = 100) => ({ p, t, d, v });
const chord = (root, iv, t, d, v = 90) => iv.map(x => n(root + x, t, d, v));
const notesAt = (p, ts, d, v = 100) => ts.map(t => n(p, t, d, v));
const clampPart = (notes, len) => notes
  .filter(x => Number.isFinite(x.p) && x.p >= 0 && x.p <= 127 && x.t >= 0 && x.t < len && x.d > 0)
  .map(x => ({ p: Math.round(x.p), t: Math.round(x.t * 1000) / 1000, d: Math.min(Math.round(x.d * 1000) / 1000, len - x.t), v: Math.max(1, Math.min(127, Math.round(x.v))) }));
const pack = (bars, parts) => {
  const len = bars * 4;
  return { lengthBeats: len, tracks: parts.map(([name, instrument, notes]) => ({ name, instrument, notes: clampPart(notes, len) })) };
};

const BUILD = {
  gamelan: () => {
    const m = [];
    const row1 = [60, 67, 64, 72, 60, 64, 67, 72];
    const row2 = [62, 69, 65, 74, 62, 65, 69, 74];
    row1.forEach((p, i) => m.push(n(p, i * 0.5, 0.45, i % 2 ? 88 : 104)));
    row2.forEach((p, i) => m.push(n(p, 4 + i * 0.5, 0.45, i % 2 ? 88 : 104)));
    for (let i = 0; i < 8; i++) m.push(n([72, 76, 79, 84, 74, 79, 81, 84][i], i * 1, 0.9, 82));
    return pack(2, [
      ['Kotekan 木琴', 'marimba', m],
      ['Gong 鐘琴', 'bells', [n(72, 0, 3.6, 90), n(60, 4, 3.6, 90), n(79, 2, 1.8, 72), n(69, 6, 1.8, 72)]],
      ['Kendang 鼓', 'drums', [...notesAt(36, [0, 4], 0.5, 110), ...notesAt(45, [3, 7], 0.4, 90), ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.15, 62)]],
      ['Bass', 'fbass', [n(36, 0, 1.8, 96), n(43, 2, 0.9, 90), n(36, 4, 1.8, 96), n(43, 6, 0.9, 90)]],
    ]);
  },
  afrobeat: () => pack(2, [
    ['Afrobeat 鼓', 'drums', [
      ...notesAt(36, [0, 1.5, 3, 4, 5.5, 7], 0.3, 112),
      ...notesAt(38, [1, 2.5, 5, 6.5], 0.28, 106),
      ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.14, 76),
      ...notesAt(56, [0.5, 2, 4.5, 6], 0.22, 84),
      ...notesAt(60, [0.75, 2.75, 4.75, 6.75], 0.2, 88),
    ]],
    ['Afrobeat Bass', 'fbass', [
      n(36, 0, 0.7, 108), n(36, 1.5, 0.45, 100), n(43, 2, 1.0, 104), n(41, 3, 0.5, 96),
      n(36, 4, 0.7, 108), n(36, 5.5, 0.45, 100), n(43, 6, 1.0, 104), n(46, 7, 0.5, 96),
    ]],
    ['Afrobeat Guitar', 'eguitar', [
      ...chord(60, [0, 4, 7], 0.5, 0.22, 92), ...chord(60, [0, 4, 7], 1.5, 0.22, 86),
      ...chord(60, [0, 4, 7], 2.5, 0.22, 92), ...chord(60, [0, 4, 7], 4.5, 0.22, 92),
      ...chord(65, [0, 4, 7], 5.5, 0.22, 86), ...chord(60, [0, 4, 7], 6.5, 0.22, 92),
    ]],
  ]),
  bossa: () => pack(2, [
    ['Bossa 鼓', 'drums', [
      ...notesAt(37, [0, 1.5, 4, 5.5], 0.2, 86), ...notesAt(36, [0, 4], 0.28, 88),
      ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.12, 64),
    ]],
    ['Nylon Guitar', 'nguitar', [
      ...[0, 1, 1.5, 2, 3, 3.5].flatMap(t => chord(60, [0, 4, 7, 11], t, 0.42, 86)),
      ...[4, 5, 5.5, 6, 7, 7.5].flatMap(t => chord(59, [0, 3, 6, 10], t, 0.42, 84)),
    ]],
    ['Bossa Bass', 'fbass', [n(36, 0, 0.8, 100), n(36, 1.5, 0.4, 88), n(43, 2.5, 0.8, 96), n(36, 3.5, 0.4, 88), n(43, 4, 0.8, 98), n(43, 5.5, 0.4, 88), n(36, 6.5, 0.6, 94)]],
  ]),
  samba: () => pack(2, [
    ['Samba 打擊', 'drums', [
      ...notesAt(36, [0, 1.5, 4, 5.5], 0.25, 110),
      ...notesAt(37, Array.from({ length: 16 }, (_, i) => i * 0.5 + 0.25), 0.14, 80),
      ...notesAt(42, Array.from({ length: 32 }, (_, i) => i * 0.25), 0.08, 58),
      ...notesAt(54, [0.5, 1, 1.5, 2.5, 3, 4.5, 5, 5.5, 6.5, 7], 0.18, 72),
    ]],
    ['Samba Bass', 'fbass', [...notesAt(36, [0, 1, 2, 3], 0.35, 98), ...notesAt(43, [4, 5, 6, 7], 0.35, 98)]],
    ['Samba Guitar', 'nguitar', [
      ...chord(60, [0, 4, 7], 0, 0.3, 82), ...chord(60, [0, 4, 7], 1.5, 0.3, 82), ...chord(60, [0, 4, 7], 3, 0.3, 82),
      ...chord(62, [0, 4, 7], 4, 0.3, 82), ...chord(62, [0, 4, 7], 5.5, 0.3, 82), ...chord(62, [0, 4, 7], 7, 0.3, 82),
    ]],
  ]),
  reggae: () => pack(2, [
    ['One Drop 鼓', 'drums', [
      ...notesAt(36, [2, 6], 0.35, 112), ...notesAt(37, [1, 3, 5, 7], 0.18, 92),
      ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5 + 0.25), 0.1, 68),
      ...notesAt(39, [1, 3, 5, 7], 0.2, 76),
    ]],
    ['Reggae Skank', 'eguitar', [
      ...[1, 3, 5, 7].flatMap(t => chord(60, [0, 4, 7], t, 0.2, 96)),
      ...[1.5, 3.5, 5.5, 7.5].flatMap(t => chord(60, [0, 4, 7], t, 0.16, 64)),
    ]],
    ['Reggae Bass', 'fbass', [n(36, 0, 0.9, 110), n(36, 1.5, 0.4, 96), n(43, 2.5, 0.8, 104), n(41, 3.5, 0.4, 94), n(36, 4, 0.9, 110), n(36, 5.5, 0.4, 96), n(43, 6.5, 0.8, 104), n(43, 7.5, 0.4, 94)]],
  ]),
  flamenco: () => pack(2, [
    ['Palmas 拍手', 'drums', [
      ...notesAt(39, [0, 1, 1.5, 2, 3, 4, 5, 5.5, 6, 7], 0.12, 96),
      ...notesAt(39, [0.5, 2.5, 4.5, 6.5], 0.1, 68),
      ...notesAt(36, [0, 4], 0.25, 100), ...notesAt(38, [2, 6], 0.2, 96),
    ]],
    ['Flamenco Guitar', 'nguitar', [
      ...chord(57, [0, 4, 7, 12], 0, 0.22, 100), ...chord(57, [0, 4, 7], 0.25, 0.2, 86), ...chord(57, [0, 4, 7], 0.5, 0.4, 92),
      ...chord(57, [0, 4, 7], 1, 0.22, 100), ...chord(57, [0, 4, 7], 1.25, 0.2, 84), ...chord(57, [0, 4, 7], 1.5, 0.4, 90),
      ...chord(57, [0, 4, 7], 2, 0.22, 100), ...chord(57, [0, 4, 7], 2.5, 0.3, 90), ...chord(57, [0, 4, 7], 3, 0.7, 94),
      ...chord(57, [0, 4, 7, 12], 4, 0.22, 100), ...chord(57, [0, 4, 7], 4.25, 0.2, 86), ...chord(57, [0, 4, 7], 4.5, 0.4, 92),
      ...chord(57, [0, 4, 7], 5, 0.22, 100), ...chord(57, [0, 4, 7], 5.25, 0.2, 84), ...chord(57, [0, 4, 7], 5.5, 0.4, 90),
      ...chord(57, [0, 4, 7], 6, 0.22, 100), ...chord(57, [0, 4, 7], 6.5, 0.3, 90), ...chord(57, [0, 4, 7], 7, 0.8, 94),
    ]],
    ['Flamenco Bass', 'fbass', [n(45, 0, 1.6, 100), n(40, 2, 0.8, 96), n(45, 3, 0.8, 96), n(45, 4, 1.6, 100), n(43, 6, 0.8, 96), n(40, 7, 0.8, 96)]],
  ]),
  bhangra: () => pack(2, [
    ['Dhol 鼓', 'drums', [
      ...notesAt(36, [0, 0.75, 1.5, 2.5, 3.25, 4, 4.75, 5.5, 6.5, 7.25], 0.24, 112),
      ...notesAt(38, [1, 2, 3, 5, 6, 7], 0.18, 104),
      ...notesAt(56, [0, 1, 2, 3, 4, 5, 6, 7], 0.15, 86),
      ...notesAt(39, [2.5, 6.5], 0.16, 92),
    ]],
    ['Bhangra Bass', 'fbass', [n(36, 0, 0.6, 108), n(36, 1, 0.5, 100), n(43, 2, 0.8, 104), n(36, 3, 0.6, 104), n(36, 4, 0.6, 108), n(41, 5, 0.6, 100), n(43, 6, 0.8, 104), n(46, 7, 0.6, 102)]],
    ['Tumbi / Pluck', 'pluck', [n(60, 0, 0.2, 94), n(64, 0.5, 0.2, 88), n(67, 0.75, 0.2, 92), n(72, 1.5, 0.3, 96), n(60, 2, 0.2, 94), n(67, 2.5, 0.2, 88), n(72, 3, 0.4, 94), n(60, 4, 0.2, 94), n(64, 4.5, 0.2, 88), n(72, 5, 0.3, 96), n(74, 5.5, 0.2, 90), n(67, 6, 0.2, 90), n(64, 6.5, 0.2, 88), n(60, 7, 0.5, 96)]],
  ]),
  tresillo: () => pack(2, [
    ['3-3-2 打擊', 'drums', [
      ...notesAt(36, [0, 1.5, 3, 4, 5.5, 7], 0.25, 108),
      ...notesAt(38, [2.5, 6.5], 0.2, 88), ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.1, 60),
      ...notesAt(60, [0.75, 2, 3.5, 4.75, 6, 7.5], 0.18, 84),
    ]],
    ['Tresillo Bass', 'fbass', [n(36, 0, 0.9, 100), n(36, 1.5, 0.4, 92), n(43, 2.5, 1.0, 98), n(36, 4, 0.9, 100), n(41, 5, 0.4, 92), n(43, 5.5, 0.5, 96), n(36, 7, 0.8, 98)]],
    ['Marimba', 'marimba', [n(72, 0, 0.3, 94), n(67, 0.5, 0.25, 86), n(69, 0.75, 0.25, 88), n(72, 1.5, 0.35, 94), n(76, 2, 0.3, 90), n(72, 2.5, 0.3, 88), n(69, 3, 0.4, 88), n(72, 4, 0.3, 94), n(67, 4.5, 0.25, 86), n(64, 4.75, 0.25, 84), n(67, 5.5, 0.35, 90), n(72, 6, 0.3, 92), n(69, 6.5, 0.3, 88), n(67, 7, 0.5, 88)]],
  ]),
  lofi: () => pack(2, [
    ['Lo-fi 鼓', 'drums', [
      ...notesAt(36, [0, 1.75, 3, 4, 5.75, 7], 0.28, 102),
      ...notesAt(38, [1, 2.5, 3.5, 5, 6.5, 7.5], 0.22, 96),
      ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5 + (i % 2 ? 0.04 : 0)), 0.12, 62),
    ]],
    ['Lo-fi Keys', 'epiano', [
      ...chord(53, [0, 4, 7, 11], 0, 1.8, 78), ...chord(53, [0, 4, 7, 11], 2, 1.5, 72),
      ...chord(52, [0, 3, 7, 10], 4, 1.8, 76), ...chord(52, [0, 3, 7, 10], 6, 1.5, 70),
    ]],
    ['Lo-fi Bass', 'fbass', [n(41, 0, 1.5, 96), n(41, 2, 1.2, 90), n(40, 4, 1.5, 96), n(40, 6, 1.2, 90)]],
  ]),
  funk: () => pack(2, [
    ['Funk 鼓', 'drums', [
      ...notesAt(36, [0, 0.75, 1.5, 2.5, 3.25, 4, 4.75, 5.5, 6.5, 7.25], 0.2, 110),
      ...notesAt(38, [1, 2, 3, 5, 6, 7], 0.18, 108),
      ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.08, 64),
      ...notesAt(46, [1.5, 3.5, 5.5, 7.5], 0.15, 76),
    ]],
    ['Funk Bass', 'fbass', [
      n(36, 0, 0.45, 112), n(36, 0.5, 0.2, 98), n(43, 1, 0.35, 104), n(36, 1.5, 0.2, 96),
      n(48, 2, 0.4, 100), n(46, 2.5, 0.35, 98), n(43, 3, 0.35, 100), n(41, 3.5, 0.3, 96),
      n(36, 4, 0.45, 112), n(36, 4.5, 0.2, 98), n(43, 5, 0.35, 104), n(46, 5.5, 0.3, 98),
      n(48, 6, 0.4, 100), n(43, 6.5, 0.3, 96), n(41, 7, 0.3, 96), n(43, 7.5, 0.3, 98),
    ]],
    ['Funk Guitar', 'eguitar', Array.from({ length: 16 }, (_, i) => chord(64, [0, 3, 7], i * 0.5, 0.12, i % 4 === 0 ? 90 : 64)).flat()],
  ]),
  house: () => pack(2, [
    ['House 鼓', 'drums', [
      ...notesAt(36, [0, 1, 2, 3, 4, 5, 6, 7], 0.3, 110),
      ...notesAt(46, Array.from({ length: 8 }, (_, i) => i + 0.5), 0.18, 80),
      ...notesAt(39, [1, 3, 5, 7], 0.2, 96),
      ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5 + 0.25), 0.08, 52),
    ]],
    ['House Bass', 'bass', [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5].map((t, i) => n(i >= 4 ? 43 : 36, t, 0.35, 102))],
    ['House Chords', 'pluck', [
      ...chord(60, [0, 4, 7, 11], 0, 0.9, 82), ...chord(60, [0, 4, 7, 11], 2.5, 0.6, 74),
      ...chord(65, [0, 4, 7, 11], 4, 0.9, 82), ...chord(65, [0, 4, 7, 11], 6.5, 0.6, 74),
    ]],
  ]),
  rock: () => pack(2, [
    ['Rock 鼓', 'drums', [
      ...notesAt(36, [0, 1.5, 2, 4, 5.5, 6], 0.26, 110), ...notesAt(38, [1, 3, 5, 7], 0.22, 108),
      ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.1, 78),
      ...notesAt(49, [0], 0.5, 84),
    ]],
    ['Rock Guitar', 'dguitar', [
      ...[0, 2, 4, 6].flatMap(t => chord(40, [0, 7, 12], t, 1.8, 96)),
    ]],
    ['Rock Bass', 'fbass', [n(40, 0, 1.6, 100), n(40, 2, 1.6, 98), n(43, 4, 1.6, 100), n(45, 6, 1.6, 98)]],
  ]),
  asia: () => pack(2, [
    ['五聲音階旋律', 'marimba', [
      ...[60, 62, 64, 67, 69, 72, 69, 67, 64, 62, 64, 67, 72, 74, 76, 72].map((p, i) => n(p, i * 0.5, 0.42, i % 4 === 0 ? 96 : 82)),
    ]],
    ['Bells 點綴', 'bells', [n(84, 1, 0.7, 80), n(79, 3, 0.7, 78), n(84, 5, 0.7, 80), n(86, 7, 0.7, 78)]],
    ['Pad 襯底', 'pad', [...chord(48, [0, 7, 12, 16], 0, 3.8, 70), ...chord(55, [0, 7, 12, 16], 4, 3.8, 70)]],
    ['輕鼓', 'drums', [...notesAt(36, [0, 2, 4, 6], 0.25, 86), ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.08, 54)]],
    ['Bass', 'fbass', [n(36, 0, 1.8, 94), n(43, 2, 1.8, 90), n(36, 4, 1.8, 94), n(43, 6, 1.8, 90)]],
  ]),
  andina: () => pack(2, [
    ['Charango', 'nguitar', [
      ...[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].flatMap(t => chord(57, [0, 4, 7], t, 0.3, 84)),
      ...[4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5].flatMap(t => chord(53, [0, 4, 7], t, 0.3, 84)),
    ]],
    ['Bombo', 'drums', [...notesAt(36, [0, 1, 2, 3, 4, 5, 6, 7], 0.22, 92), ...notesAt(42, Array.from({ length: 16 }, (_, i) => i * 0.5), 0.06, 48)]],
    ['Quena 旋律', 'bells', [n(69, 0, 1.2, 86), n(72, 1, 0.6, 84), n(76, 2, 1.2, 86), n(74, 3, 0.8, 82), n(72, 4, 0.8, 84), n(69, 5, 0.8, 84), n(65, 6, 1.4, 86), n(67, 7.5, 0.4, 80)]],
    ['Bass', 'fbass', [n(45, 0, 1.7, 92), n(45, 2, 1.7, 90), n(41, 4, 1.7, 92), n(36, 6, 1.7, 90)]],
  ]),
  drumcircle: () => pack(2, [
    ['Djembe 高音', 'drums', [...notesAt(38, [0, 1.25, 2, 2.75, 4, 5.25, 6, 6.75], 0.15, 106), ...notesAt(39, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5], 0.12, 84)]],
    ['Djembe 低音', 'drums', [...notesAt(36, [0, 1.5, 2.5, 4, 5.5, 6.5], 0.3, 112), ...notesAt(45, [3, 7], 0.2, 94)]],
    ['Shaker', 'drums', [...notesAt(42, Array.from({ length: 32 }, (_, i) => i * 0.25), 0.07, 56)]],
    ['Cowbell', 'drums', [...notesAt(56, [0.75, 2.75, 4.75, 6.75], 0.14, 80)]],
  ]),
};

export const LOOPS = [
  { id: 'gamelan', name: '甘美朗 Gamelan', category: '世界音樂', bpm: 95, bars: 2, desc: 'Kotekan 交錯木琴、鐘琴與 Kendang 鼓的甘美朗循環' },
  { id: 'afrobeat', name: 'Afrobeat 非洲節奏', category: '世界音樂', bpm: 108, bars: 2, desc: '切分大鼓、Conga、Cowbell 與放克吉他' },
  { id: 'bossa', name: 'Bossa Nova 巴莎諾瓦', category: '拉丁與爵士', bpm: 120, bars: 2, desc: '尼龍吉他七和弦、Bossa 鼓與根五度貝斯' },
  { id: 'samba', name: 'Samba 森巴', category: '拉丁與爵士', bpm: 112, bars: 2, desc: 'Surdo、Tamborim 與巴西吉他切分' },
  { id: 'reggae', name: 'Reggae 雷鬼', category: '世界音樂', bpm: 76, bars: 2, desc: 'One Drop 鼓、反拍吉他與厚實貝斯' },
  { id: 'flamenco', name: 'Flamenco 佛朗明哥', category: '世界音樂', bpm: 126, bars: 2, desc: '輪指刷弦、Palmas 拍手與 Cajón' },
  { id: 'bhangra', name: 'Bhangra 旁遮普', category: '世界音樂', bpm: 140, bars: 2, desc: 'Dhol 鼓、Tumbi 撥弦與高能量節奏' },
  { id: 'tresillo', name: 'Tresillo 3-3-2', category: '拉丁與爵士', bpm: 120, bars: 2, desc: '拉丁 3-3-2 切分與馬林巴旋律' },
  { id: 'lofi', name: 'Lo-fi 嘻哈', category: '電子與流行', bpm: 82, bars: 2, desc: '搖擺鼓組、電鋼琴七和弦與柔和貝斯' },
  { id: 'funk', name: 'Funk 放克', category: '電子與流行', bpm: 104, bars: 2, desc: '切分鼓、Slap 感貝斯與十六分吉他' },
  { id: 'house', name: 'House 四拍', category: '電子與流行', bpm: 124, bars: 2, desc: '四拍大鼓、反拍 Open Hat 與和弦 Stab' },
  { id: 'rock', name: 'Pop Rock 流行搖滾', category: '電子與流行', bpm: 128, bars: 2, desc: '強力和弦、Kick／Snare 與推進貝斯' },
  { id: 'asia', name: '五聲音階 Asia', category: '世界音樂', bpm: 92, bars: 2, desc: '東亞五聲音階木琴旋律與 Pad 襯底' },
  { id: 'andina', name: 'Andean 安地斯', category: '世界音樂', bpm: 100, bars: 2, desc: 'Charango、Bombo 與排笛感旋律' },
  { id: 'drumcircle', name: 'Drum Circle 鼓圈', category: '世界音樂', bpm: 96, bars: 2, desc: '多聲部手鼓、Shaker 與 Cowbell' },
];

export const LOOP_CATEGORIES = ['全部', ...Array.from(new Set(LOOPS.map(l => l.category)))];

export function loopById(id) { return LOOPS.find(l => l.id === id) || null; }

export function buildLoop(id) {
  const def = loopById(id);
  if (!def || !BUILD[def.id]) return null;
  const data = BUILD[def.id]();
  return { ...def, ...data };
}

export function listLoops(opts = {}) {
  const cat = opts.category && opts.category !== '全部' ? opts.category : null;
  const q = String(opts.query || '').trim().toLowerCase();
  const favs = new Set(opts.favorites ? favoriteLoops() : []);
  return LOOPS.filter(l => {
    if (cat && l.category !== cat) return false;
    if (opts.favorites && !favs.has(l.id)) return false;
    if (q && !`${l.name} ${l.desc} ${l.category}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export function favoriteLoops() {
  try { const a = JSON.parse(localStorage.getItem('daw.loopFavs') || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; }
}
export function toggleLoopFavorite(id) {
  const list = new Set(favoriteLoops());
  if (list.has(id)) list.delete(id); else list.add(id);
  try { localStorage.setItem('daw.loopFavs', JSON.stringify([...list])); } catch (_) { /* noop */ }
  return list.has(id);
}

export function insertLoop(id, opts = {}) {
  const data = buildLoop(id);
  if (!data) throw new Error('找不到這個循環素材');
  const p = store.project, sig = p.sigNum || 4;
  const existing = p.tracks.length;
  const room = MAX_TRACKS - existing;
  if (room <= 0) throw new Error(`已達 ${MAX_TRACKS} 軌上限`);
  const parts = data.tracks.slice(0, room);
  if (!parts.length) throw new Error('沒有可插入的軌道');
  store.checkpoint(`插入循環：${data.name}`);
  const atBeat = opts.atBeat != null
    ? Math.max(0, opts.atBeat)
    : Math.floor(secToBeat(p, engine.currentTime()) / sig + 1e-6) * sig;
  const created = [];
  for (const part of parts) {
    const t = newTrack(p.tracks.length, 'midi');
    t.name = `${data.name.slice(0, 12)}・${part.name}`.slice(0, 24);
    t.instrument = PRESETS[part.instrument] ? part.instrument : 'piano';
    const clip = newMidiClip(atBeat, data.lengthBeats, part.notes.map(x => ({ ...x })));
    clip.name = `${data.name}・${part.name}`.slice(0, 32);
    t.clips.push(clip);
    p.tracks.push(t);
    created.push(t);
  }
  store.selection.trackId = created[0].id;
  store.selection.clipIds = new Set(created.map(t => t.clips[0].id));
  store.changed('structure');
  return { loop: data, tracks: created, clips: created.map(t => t.clips[0]), lengthBeats: data.lengthBeats, atBeat };
}

// 試聽：直接用目前專案的 engine 與 tempo 把循環播一次（不修改專案）
export async function previewLoop(id) {
  const data = buildLoop(id);
  if (!data) return false;
  await engine.ensure();
  const ctx = engine.ctx;
  const bpm = engine.playing ? null : store.project.bpm;
  const beatSec = 60 / (bpm || store.project.bpm || 120);
  const t0 = ctx.currentTime + 0.06;
  const dest = engine.masterSum || ctx.destination;
  const total = data.lengthBeats * beatSec;
  for (const part of data.tracks) {
    for (const nt of part.notes) {
      const when = t0 + nt.t * beatSec;
      if (when - ctx.currentTime > total + 0.5) continue;
      scheduleNote(ctx, dest, part.instrument, nt.p, nt.v, when, nt.d * beatSec, {});
    }
  }
  return true;
}

// ---------------- 面板 ----------------
let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openLoopPanel() {
  if (panel) { closePanel(); return; }
  panel = document.createElement('div');
  panel.id = 'loopPanel';
  panel.className = 'ext-panel loop-panel';
  panel.innerHTML = `<div class="ext-head"><b>循環素材庫（Loops）</b><button class="tbtn ghost lp-x">✕</button></div>
    <div class="ext-body">
      <div class="ext-row"><span>分類</span><select class="lp-cat">${LOOP_CATEGORIES.map(c => `<option value="${c}">${c}</option>`).join('')}</select>
        <input type="search" class="lp-search" placeholder="搜尋循環…" style="flex:1;min-width:80px">
        <label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="lp-fav"> 只顯示收藏</label></div>
      <div class="lp-list"></div>
      <p class="note">循環以 MIDI 片段插入播放頭所在小節，每種樂器各建立一條新軌；可先試聽再插入，之後用 Ctrl+Z 復原。插入後可自由改音色、移調或編輯音符。</p>
    </div>`;
  document.body.appendChild(panel);
  const q = s => panel.querySelector(s);
  q('.lp-x').onclick = closePanel;
  const render = () => {
    const favs = new Set(favoriteLoops());
    const items = listLoops({ category: q('.lp-cat').value, query: q('.lp-search').value, favorites: q('.lp-fav').checked });
    q('.lp-list').innerHTML = items.length ? items.map(l => `<div class="lp-row" data-id="${l.id}">
      <button class="tbtn ghost lp-star ${favs.has(l.id) ? 'on' : ''}" title="加入／移除收藏">${favs.has(l.id) ? '★' : '☆'}</button>
      <span class="lp-info"><b>${l.name}</b><small>${l.category}・${l.bpm} BPM・${l.bars} 小節・${BUILD[l.id]().tracks.length} 軌</small><small>${l.desc}</small></span>
      <button class="tbtn ghost lp-try" title="試聽">▶</button>
      <button class="tbtn primary lp-add">插入</button>
    </div>`).join('') : '<p class="note">沒有符合的循環。</p>';
    q('.lp-list').querySelectorAll('.lp-row').forEach(row => {
      const id = row.dataset.id;
      row.querySelector('.lp-star').onclick = () => { toggleLoopFavorite(id); render(); };
      row.querySelector('.lp-try').onclick = async () => {
        try { await previewLoop(id); toast(`試聽：${loopById(id).name}`); }
        catch (e) { toast('試聽失敗：' + e.message, 'error'); }
      };
      row.querySelector('.lp-add').onclick = () => {
        try {
          const res = insertLoop(id);
          toast(`已插入 ${res.loop.name}：${res.tracks.length} 軌（第 ${Math.floor(res.atBeat / (store.project.sigNum || 4)) + 1} 小節）`);
          closePanel();
        } catch (e) { toast('插入失敗：' + e.message, 'error'); }
      };
      row.ondblclick = () => row.querySelector('.lp-add').click();
    });
  };
  q('.lp-cat').onchange = render;
  q('.lp-search').oninput = render;
  q('.lp-fav').onchange = render;
  render();
  panel.style.left = Math.max(8, Math.min(innerWidth - 520, innerWidth / 2 - 260)) + 'px';
  panel.style.top = '80px';
}
