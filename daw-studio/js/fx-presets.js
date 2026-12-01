// 效果器預設值（起點，不是標準答案；套用後依實際聲音再微調）
// EQ 的 bands 只寫有改動的段，其餘維持預設（EQ_DEFAULT_BANDS）。
import { EQ_DEFAULT_BANDS } from './effects.js';

// 依「段號：參數」覆寫預設的 8 段
const eq = (over, output = 0) => {
  const bands = EQ_DEFAULT_BANDS.map(b => ({ ...b }));
  for (const [i, o] of Object.entries(over)) Object.assign(bands[i], o);
  return { bands, output };
};

// 人聲／口播：預設值是「整組覆蓋」，所以從完整的一份出發，只覆蓋要動的欄位
const VOICE_BASE = { sex: 1, lowcut: 90, body: 0, presence: 0, air: 0, denoise: 35, breath: 35,
  deess: 6, deessFreq: 6500, comp: 40, makeup: 3, vary: 0, varyMix: 100, varyHQ: 0, output: 0 };
const vx = over => ({ ...VOICE_BASE, ...over });

export const PRESETS = {
  eq: [
    { group: '基本', name: '平直（重設）', params: eq({}), tip: '所有頻段歸零。' },
    { group: '人聲', name: '人聲：清晰', params: eq({ 0: { on: true, freq: 90, slope: 24 }, 2: { freq: 250, gain: -2.5, q: 1.2 }, 4: { freq: 3000, gain: 2, q: 0.9 }, 6: { freq: 10000, gain: 2.5 } }),
      tip: '切掉 90 Hz 以下的低頻雜音、減一點 250 Hz 的混濁、提 3 kHz 咬字與 10 kHz 空氣感。' },
    { group: '人聲', name: '人聲：溫暖', params: eq({ 0: { on: true, freq: 80 }, 1: { freq: 180, gain: 2 }, 4: { freq: 2500, gain: -1.5, q: 1 }, 6: { freq: 9000, gain: -1 } }),
      tip: '保留胸腔共鳴、柔化刺耳頻段，適合抒情歌。' },
    { group: '人聲', name: '人聲：去鼻音', params: eq({ 0: { on: true, freq: 90 }, 3: { freq: 1000, gain: -3.5, q: 2 } }),
      tip: '鼻音感通常集中在 800 Hz–1.2 kHz，用窄 Q 小幅衰減。' },
    { group: '人聲', name: 'Podcast／說話', params: eq({ 0: { on: true, freq: 100, slope: 24 }, 2: { freq: 300, gain: -2, q: 1 }, 4: { freq: 2800, gain: 3, q: 1 }, 6: { freq: 8000, gain: 1 }, 7: { on: true, freq: 14000 } }),
      tip: '讓說話更容易聽清楚，也去掉多餘的高頻雜訊。' },
    { group: '樂器', name: '木吉他', params: eq({ 0: { on: true, freq: 80 }, 2: { freq: 200, gain: -3, q: 1.2 }, 4: { freq: 2500, gain: 1.5 }, 6: { freq: 11000, gain: 2.5 } }),
      tip: '減掉 200 Hz 的「轟」，提亮刷弦的顆粒感。' },
    { group: '樂器', name: '電吉他：在混音中站出來', params: eq({ 0: { on: true, freq: 100 }, 3: { freq: 800, gain: 1.5 }, 5: { freq: 4000, gain: -2, q: 1.5 }, 7: { on: true, freq: 9000 } }),
      tip: '保留中頻厚度，收掉失真的刺耳高頻。' },
    { group: '樂器', name: '鋼琴', params: eq({ 0: { on: true, freq: 50 }, 2: { freq: 300, gain: -1.5 }, 6: { freq: 8000, gain: 1.5 } }),
      tip: '輕微清掉中低頻、增加光澤。' },
    { group: '樂器', name: '貝斯：結實', params: eq({ 0: { on: true, freq: 35 }, 1: { freq: 80, gain: 3 }, 2: { freq: 250, gain: -2, q: 1.2 }, 4: { freq: 1500, gain: 2, q: 1 }, 7: { on: true, freq: 6000 } }),
      tip: '加強 80 Hz 的重量與 1.5 kHz 的撥弦聲，讓小喇叭也聽得到貝斯。' },
    { group: '鼓', name: '大鼓', params: eq({ 0: { on: true, freq: 30 }, 1: { freq: 60, gain: 3.5 }, 3: { freq: 400, gain: -4, q: 1.5 }, 5: { freq: 4000, gain: 3, q: 1.2 } }),
      tip: '60 Hz 是重量、400 Hz 常是紙箱聲、4 kHz 是踩下去的「咔」。' },
    { group: '鼓', name: '小鼓', params: eq({ 0: { on: true, freq: 80 }, 2: { freq: 200, gain: 2 }, 3: { freq: 900, gain: -2, q: 1.5 }, 5: { freq: 5000, gain: 2.5 } }),
      tip: '200 Hz 是鼓身、5 kHz 是響線。' },
    { group: '鼓', name: '鼓組匯流排', params: eq({ 1: { freq: 70, gain: 1.5 }, 2: { freq: 350, gain: -2, q: 0.8 }, 6: { freq: 12000, gain: 2 } }),
      tip: '整組鼓：減少中低頻擁擠、加一點亮度。' },
    { group: '鼓', name: '鈸／Overhead', params: eq({ 0: { on: true, freq: 300, slope: 24 }, 5: { freq: 3500, gain: -1.5 }, 6: { freq: 12000, gain: 2 } }),
      tip: '切掉低頻，只留鈸的空氣感。' },
    { group: '整體', name: '溫暖', params: eq({ 1: { freq: 150, gain: 2 }, 6: { freq: 9000, gain: -2 } }), tip: '低頻多一點、高頻少一點。' },
    { group: '整體', name: '明亮', params: eq({ 2: { freq: 250, gain: -1 }, 6: { freq: 8000, gain: 3 } }), tip: '整體更清亮、更前面。' },
    { group: '整體', name: '去混濁', params: eq({ 0: { on: true, freq: 40 }, 2: { freq: 300, gain: -3, q: 0.9 } }), tip: '多軌疊在一起變悶時，先試這個。' },
    { group: '特效', name: '電話／收音機', params: eq({ 0: { on: true, freq: 400, slope: 24 }, 4: { freq: 1800, gain: 5, q: 1.2 }, 7: { on: true, freq: 3500, slope: 24 } }, -3),
      tip: '只留中頻的老式喇叭聲，常用在歌曲前奏或旁白。' },
    { group: '特效', name: 'Lo-fi', params: eq({ 0: { on: true, freq: 150 }, 3: { freq: 1000, gain: 2 }, 7: { on: true, freq: 6000 } }), tip: '模糊、懷舊的聲音。' },
  ],
  comp: [
    { group: '人聲', name: '人聲：自然', params: { threshold: -18, ratio: 3, attack: 8, release: 120, knee: 6, makeup: 3 }, tip: '溫和地讓忽大忽小的歌聲變平均，衰減量約 3–6 dB 為宜。' },
    { group: '人聲', name: '人聲：流行（貼耳）', params: { threshold: -22, ratio: 5, attack: 3, release: 80, knee: 4, makeup: 6 }, tip: '把人聲推到最前面，常見於流行與饒舌。' },
    { group: '人聲', name: 'Podcast／說話', params: { threshold: -24, ratio: 4, attack: 5, release: 150, knee: 8, makeup: 6 }, tip: '說話音量更穩定，小聲的字也聽得到。' },
    { group: '樂器', name: '木吉他', params: { threshold: -20, ratio: 2.5, attack: 15, release: 150, knee: 8, makeup: 2 }, tip: '保留撥弦的起音，只收大聲的部分。' },
    { group: '樂器', name: '貝斯：穩定', params: { threshold: -20, ratio: 4, attack: 10, release: 100, knee: 4, makeup: 3 }, tip: '讓每一顆音一樣大，低頻更穩。' },
    { group: '鼓', name: '大鼓：打擊感', params: { threshold: -15, ratio: 4, attack: 20, release: 60, knee: 2, makeup: 2 }, tip: '起音放慢讓鼓頭的「咔」先過去，打擊感更強。' },
    { group: '鼓', name: '小鼓：厚實', params: { threshold: -18, ratio: 5, attack: 5, release: 80, knee: 3, makeup: 3 }, tip: '把鼓身的餘韻拉起來。' },
    { group: '鼓', name: '鼓組匯流排（黏合）', params: { threshold: -14, ratio: 2, attack: 30, release: 200, knee: 6, makeup: 1.5 }, tip: '整組鼓一起壓 2–3 dB，聽起來更像同一套鼓。' },
    { group: '整體', name: '溫和平衡', params: { threshold: -12, ratio: 1.5, attack: 30, release: 250, knee: 12, makeup: 1 }, tip: '幾乎聽不出來的壓縮，只是讓整體更穩。' },
    { group: '整體', name: '混音黏合', params: { threshold: -16, ratio: 2, attack: 30, release: 150, knee: 6, makeup: 2 }, tip: '放在 Master 或樂器匯流排，讓各軌融成一體。' },
    { group: '整體', name: '強力壓縮', params: { threshold: -30, ratio: 8, attack: 1, release: 60, knee: 2, makeup: 10 }, tip: '很明顯的壓縮效果，常用在平行壓縮或特效。' },
    { group: '整體', name: '限制器式（擋峰值）', params: { threshold: -6, ratio: 20, attack: 0.3, release: 50, knee: 0, makeup: 0 }, tip: '只擋住偶爾過大的峰值，平常不動作。' },
  ],
  deess: [
    { group: '人聲', name: '女聲', params: { freq: 7500, range: 1.2, threshold: -28, amount: 8, listen: 0 }, tip: '女聲的齒音通常在 6–9 kHz。' },
    { group: '人聲', name: '男聲', params: { freq: 5500, range: 1.2, threshold: -28, amount: 8, listen: 0 }, tip: '男聲的齒音通常在 4–7 kHz。' },
    { group: '人聲', name: '溫和', params: { freq: 6500, range: 1.4, threshold: -24, amount: 5, listen: 0 }, tip: '只稍微收一點，不容易聽出處理痕跡。' },
    { group: '人聲', name: '強力（齒音很重）', params: { freq: 6500, range: 1.6, threshold: -34, amount: 14, listen: 0 }, tip: '齒音特別刺耳的錄音；壓太多會變成大舌頭，請邊聽邊調。' },
    { group: '樂器', name: '鈸／Hi-hat 收刺', params: { freq: 9000, range: 1.8, threshold: -26, amount: 6, listen: 0 }, tip: '也可以用在太刺的鈸。' },
  ],
  sat: [
    { group: '溫和', name: '磁帶暖度', params: { mode: 0, drive: 5, tone: -1.5, output: 0, mix: 100 }, tip: '幾乎聽不出失真，只是更厚、更溫暖。' },
    { group: '溫和', name: '真空管：人聲', params: { mode: 1, drive: 7, tone: 1, output: 0, mix: 60 }, tip: '增加人聲的存在感與一點點毛邊。' },
    { group: '溫和', name: '貝斯加厚', params: { mode: 0, drive: 10, tone: 0, output: 0, mix: 70 }, tip: '加上泛音，讓貝斯在小喇叭上也聽得到。' },
    { group: '明顯', name: '鼓組：有力', params: { mode: 2, drive: 12, tone: 2, output: -1, mix: 50 }, tip: '平行混入，讓鼓更兇但不失真。' },
    { group: '明顯', name: 'Lo-fi', params: { mode: 2, drive: 16, tone: -6, output: -2, mix: 100 }, tip: '粗糙、懷舊的聲音。' },
    { group: '明顯', name: '破音', params: { mode: 3, drive: 22, tone: 2, output: -6, mix: 100 }, tip: '明顯的削波破音。' },
  ],
  pitch: [
    { group: '和聲', name: '和聲：上方三度（+4）', params: { semitones: 4, cents: 0, window: 50, mix: 40 }, tip: '跟原聲混在一起，做簡單的和聲。' },
    { group: '和聲', name: '和聲：下方三度（−3）', params: { semitones: -3, cents: 0, window: 50, mix: 40 }, tip: '' },
    { group: '和聲', name: '和聲：上方五度（+7）', params: { semitones: 7, cents: 0, window: 50, mix: 35 }, tip: '' },
    { group: '加厚', name: '八度疊加（−12）', params: { semitones: -12, cents: 0, window: 80, mix: 35 }, tip: '讓聲音更厚，常用在吉他與 Lead。' },
    { group: '加厚', name: '高八度亮度（+12）', params: { semitones: 12, cents: 0, window: 40, mix: 20 }, tip: '小量混入增加光澤。' },
    { group: '加厚', name: '雙重人聲（+12 cent）', params: { semitones: 0, cents: 12, window: 40, mix: 45 }, tip: '只偏 12 cent 再混進原聲，聽起來像唱了兩次。' },
    { group: '特效', name: '花栗鼠（+7 全濕）', params: { semitones: 7, cents: 0, window: 30, mix: 100 }, tip: '' },
    { group: '特效', name: '怪獸（−7 全濕）', params: { semitones: -7, cents: 0, window: 90, mix: 100 }, tip: '' },
  ],
  reverb: [
    { group: '人聲', name: '人聲：板式（推薦）', params: { space: 2, size: 1.8, predelay: 25, damp: 8000, er: 10, mod: 30, width: 90, mix: 22 }, tip: '板式沒有離散反射，咬字不會糊；預延遲 25 ms 讓字先出來。' },
    { group: '人聲', name: '人聲：大廳', params: { space: 1, size: 3.2, predelay: 30, damp: 6500, er: 40, mod: 25, width: 100, mix: 26 }, tip: '抒情歌、副歌的空間感。' },
    { group: '樂器', name: '木吉他：小房間', params: { space: 0, size: 0.9, predelay: 8, damp: 5500, er: 60, mod: 10, width: 80, mix: 18 }, tip: '早期反射多一點，聽起來像在同一個房間裡彈。' },
    { group: '樂器', name: '鋼琴：大廳', params: { space: 1, size: 3.8, predelay: 25, damp: 6000, er: 45, mod: 20, width: 100, mix: 25 }, tip: '琴身在前、空間在後。' },
    { group: '樂器', name: '弦樂：教堂', params: { space: 3, size: 5.5, predelay: 45, damp: 5000, er: 25, mod: 30, width: 100, mix: 30 }, tip: '很長、很寬的尾巴，適合弦樂群與 Pad。' },
    { group: '鼓', name: '鼓：房間', params: { space: 0, size: 0.7, predelay: 5, damp: 7000, er: 80, mod: 5, width: 60, mix: 15 }, tip: '短、密、有力；早期反射拉高才聽得出「房間」。' },
    { group: '鼓', name: '鼓：閘門（80 年代）', params: { space: 5, size: 1.2, predelay: 0, damp: 9000, er: 30, mod: 0, width: 50, mix: 30 }, tip: '尾巴到 0.35 秒處直接切掉，小鼓的經典聲音。' },
    { group: '特效', name: '彈簧殘響（吉他）', params: { space: 4, size: 1.6, predelay: 0, damp: 9000, er: 20, mod: 15, width: 70, mix: 28 }, tip: '金屬共振的「啾」聲，復古吉他音箱的味道。' },
    { group: '匯流排', name: 'Send 用（100% 濕）', params: { space: 1, size: 2.6, predelay: 20, damp: 6500, er: 40, mod: 20, width: 100, mix: 100 }, tip: '放在 Bus 上時用：混合量交給各軌的 Send。' },
  ],
  width: [
    { group: '單聲道來源', name: '木吉他：自然加寬', params: { mode: 0, width: 110, delay: 12, bass: 140, tone: 0, mix: 100 }, tip: 'Haas 12 ms：聽起來像用兩支麥克風錄的，但單聲道監聽不會出事。' },
    { group: '單聲道來源', name: '單支人聲：去相關', params: { mode: 1, width: 80, delay: 14, bass: 200, tone: 1.5, mix: 80 }, tip: '相位去相關沒有明顯回聲，適合人聲與旁白。' },
    { group: '單聲道來源', name: '貝斯／大鼓：只加一點', params: { mode: 1, width: 35, delay: 10, bass: 250, tone: -1, mix: 60 }, tip: '低頻保持單聲道，只讓中高頻稍微散開。' },
    { group: '立體聲素材', name: '既有立體聲：M-S 加寬', params: { mode: 2, width: 140, delay: 14, bass: 120, tone: 0, mix: 100 }, tip: '已經是立體聲的素材（取樣、MIDI 音源）用這個。' },
    { group: '立體聲素材', name: '合成器：很寬', params: { mode: 3, width: 170, delay: 18, bass: 100, tone: 2, mix: 100 }, tip: '三種方式一起用，Pad 與合成器會鋪滿整個音場。' },
  ],
  delay: [
    { group: '常用', name: '人聲短回音（Slapback）', params: { time: 0.25, feedback: 0, tone: 5000, pingpong: 0, mix: 18 }, tip: '一次很短的回音，讓人聲更有活力。' },
    { group: '常用', name: '四分音符回音', params: { time: 1, feedback: 30, tone: 4500, pingpong: 0, mix: 20 }, tip: '跟著拍子的回音。' },
    { group: '常用', name: '附點八分（左右）', params: { time: 0.75, feedback: 35, tone: 4500, pingpong: 1, mix: 22 }, tip: '流行與搖滾吉他常用的節奏感回音。' },
    { group: '特效', name: '長尾巴', params: { time: 2, feedback: 60, tone: 3000, pingpong: 1, mix: 30 }, tip: '句尾的空間效果。' },
  ],
  chorus: [
    { group: '常用', name: '輕微加寬', params: { rate: 0.4, depth: 2, mix: 30 }, tip: '讓聲音稍微變寬。' },
    { group: '常用', name: '經典合唱', params: { rate: 0.8, depth: 4, mix: 50 }, tip: '吉他、電鋼琴常用。' },
    { group: '特效', name: '晃動', params: { rate: 3, depth: 6, mix: 60 }, tip: '明顯的搖晃感。' },
  ],
  gate: [
    { group: '人聲', name: '人聲：去掉換氣底噪', params: { threshold: -46, ratio: 20, attack: 1, hold: 40, release: 120, range: 40 }, tip: '門檻抓在底噪上面一點；最大衰減 40 dB 留一點自然感。' },
    { group: '人聲', name: '人聲：硬閘（乾淨）', params: { threshold: -40, ratio: 20, attack: 0.5, hold: 20, release: 60, range: 80 }, tip: '完全安靜，適合電子、K-pop；太硬會聽出「切」的感覺。' },
    { group: '鼓', name: '大鼓／小鼓：修掉串音', params: { threshold: -30, ratio: 12, attack: 0.3, hold: 25, release: 90, range: 50 }, tip: '只讓打擊的那一下通過，其他麥克風串進來的鼓聲壓下去。' },
    { group: '樂器', name: '電吉他：雜訊', params: { threshold: -52, ratio: 20, attack: 1, hold: 60, release: 150, range: 60 }, tip: '單線圈拾音器的哼聲。' },
  ],
  limiter: [
    { group: '母帶', name: '串流安全（−1 dBTP）', params: { gain: 3, ceiling: -1, release: 120 }, tip: '平台會再轉檔，留 1 dB 給 true peak。' },
    { group: '母帶', name: '輕微擋峰值', params: { gain: 0, ceiling: -0.3, release: 80 }, tip: '平常不動作，只接住偶爾爆掉的峰值。' },
    { group: '匯流排', name: '鼓組：壓平一點', params: { gain: 6, ceiling: -1, release: 60 }, tip: '推 6 dB 進去，鼓組會更結實、更前面。' },
  ],
  transient: [
    { group: '鼓', name: '大鼓：更有打擊感', params: { attack: 6, sustain: -3, output: 0 }, tip: '起音加 6 dB、尾巴收 3 dB → 更「點」。' },
    { group: '鼓', name: '小鼓：厚實', params: { attack: 2, sustain: 3, output: 0 }, tip: '留一點鼓身。' },
    { group: '鼓', name: '鼓組：柔化', params: { attack: -4, sustain: 2, output: 0 }, tip: '鈸太吵、整體太刺時先把起音收一點。' },
    { group: '樂器', name: '木吉他：撥弦更清楚', params: { attack: 4, sustain: 0, output: 0 }, tip: '' },
    { group: '樂器', name: '貝斯：收掉雜音', params: { attack: 2, sustain: -4, output: 2 }, tip: '延音收掉可以讓低頻不糊。' },
  ],
  flanger: [
    { group: '吉他', name: '經典噴射機', params: { rate: 0.2, depth: 70, delay: 1.8, feedback: 55, stereo: 90, mix: 50 }, tip: '慢速、深回授。' },
    { group: '常用', name: '輕微金屬感', params: { rate: 0.5, depth: 40, delay: 3, feedback: 20, stereo: 180, mix: 30 }, tip: '' },
    { group: '特效', name: '負回授（空心感）', params: { rate: 0.15, depth: 80, delay: 2.5, feedback: -60, stereo: 0, mix: 55 }, tip: '回授改成負值，梳狀的峰谷互換，聲音更「空」。' },
    { group: '特效', name: '快速掃動', params: { rate: 3.5, depth: 45, delay: 1.2, feedback: 30, stereo: 180, mix: 40 }, tip: '' },
  ],
  phaser: [
    { group: '吉他', name: '經典四階', params: { rate: 0.35, freq: 500, depth: 60, feedback: 30, stages: 0, stereo: 90, mix: 50 }, tip: '' },
    { group: '常用', name: '寬廣（六階）', params: { rate: 0.2, freq: 700, depth: 75, feedback: 20, stages: 1, stereo: 180, mix: 45 }, tip: '' },
    { group: '合成器', name: '很深（八階）', params: { rate: 0.6, freq: 900, depth: 85, feedback: 55, stages: 2, stereo: 90, mix: 55 }, tip: '' },
  ],
  tremolo: [
    { group: '常用', name: '輕微顫音', params: { rate: 4.5, depth: 35, shape: 0, stereo: 0, mix: 100 }, tip: '' },
    { group: '常用', name: 'Auto-Pan（左右擺）', params: { rate: 2, depth: 80, shape: 0, stereo: 1, mix: 100 }, tip: '兩個喇叭都聽得到，但聲音會在左右之間移動。' },
    { group: '復古', name: '方波斷音', params: { rate: 6, depth: 90, shape: 2, stereo: 0, mix: 100 }, tip: '老式電鋼琴的機械顫音。' },
    { group: '復古', name: '慢速起伏', params: { rate: 0.8, depth: 55, shape: 1, stereo: 2, mix: 100 }, tip: '' },
  ],
  autofilter: [
    { group: '電子', name: '經典掃頻（低通）', params: { type: 0, freq: 600, q: 8, rate: 1, depth: 75, stereo: 0, mix: 100 }, tip: '' },
    { group: '電子', name: '快速華爾滋', params: { type: 0, freq: 1200, q: 12, rate: 4, depth: 60, stereo: 90, mix: 100 }, tip: 'Trance 常見的快速掃動。' },
    { group: '常用', name: '高通掃動（加亮）', params: { type: 1, freq: 300, q: 3, rate: 0.5, depth: 55, stereo: 0, mix: 100 }, tip: '' },
    { group: '常用', name: '輕微呼吸', params: { type: 2, freq: 1500, q: 2, rate: 0.25, depth: 30, stereo: 0, mix: 60 }, tip: '' },
  ],
  bitcrush: [
    { group: 'Lo-fi', name: '8 位元遊戲機', params: { bits: 8, rate: 12000, mix: 100, output: 0 }, tip: '' },
    { group: 'Lo-fi', name: '電話／無線電', params: { bits: 6, rate: 8000, mix: 100, output: 0 }, tip: '和 EQ 的「電話」預設一起用效果更好。' },
    { group: 'Lo-fi', name: '很兇的破壞', params: { bits: 3, rate: 4000, mix: 100, output: -4 }, tip: '位元太低會爆音，輸出要先收。' },
    { group: '質感', name: '只加一點碎屑', params: { bits: 12, rate: 22000, mix: 25, output: 0 }, tip: '平行混入，當成質感而不是效果。' },
  ],
  ringmod: [
    { group: '特效', name: '鐘聲', params: { freq: 440, depth: 100, mix: 100 }, tip: '頻率對到音高就會有金屬鐘聲。' },
    { group: '特效', name: '機器人', params: { freq: 60, depth: 100, mix: 100 }, tip: '低頻載波，人聲會變成電腦說話。' },
    { group: '常用', name: '輕微金屬感', params: { freq: 180, depth: 35, mix: 50 }, tip: '' },
  ],
  exciter: [
    { group: '人聲', name: '人聲：空氣感', params: { freq: 4000, drive: 6, tone: 1, mix: 30 }, tip: '只加一點高頻泛音，字尾會更清楚。' },
    { group: '樂器', name: '木吉他：光澤', params: { freq: 3000, drive: 5, tone: 0.5, mix: 25 }, tip: '' },
    { group: '整體', name: '混音加亮', params: { freq: 6000, drive: 4, tone: 0, mix: 20 }, tip: '' },
  ],
  stereodelay: [
    { group: '常用', name: '附點八分（立體）', params: { timeL: 0.75, timeR: 0.5, feedback: 30, cross: 0, tone: 5000, mix: 22 }, tip: '左右不同時間，聲音會鋪開。' },
    { group: '常用', name: '交叉彈跳', params: { timeL: 0.5, timeR: 0.5, feedback: 45, cross: 100, tone: 4500, mix: 25 }, tip: '回音在左右之間彈。' },
    { group: '特效', name: '長尾巴（寬）', params: { timeL: 1, timeR: 1.5, feedback: 60, cross: 50, tone: 3500, mix: 30 }, tip: '' },
  ],
  mbcomp: [
    { group: '整體', name: '混音黏合（3 頻段）', params: { x1: 120, x2: 2500, attack: 15, release: 200, lowThr: -24, lowRatio: 2.5, lowGain: 0, midThr: -20, midRatio: 3, midGain: 0, highThr: -22, highRatio: 2, highGain: 0, output: 0 }, tip: '低頻穩住、中頻稍微收、高頻只擋峰值，整體更「黏」。' },
    { group: '整體', name: '廣播／串流（厚實）', params: { x1: 150, x2: 3000, attack: 6, release: 120, lowThr: -30, lowRatio: 4, lowGain: 2, midThr: -24, midRatio: 4, midGain: 1, highThr: -20, highRatio: 3, highGain: 1, output: 0 }, tip: '每個頻段都壓一點，音量更平均、聽起來更大聲。' },
    { group: '人聲', name: '人聲：穩定低頻＋收齒音', params: { x1: 180, x2: 4500, attack: 5, release: 90, lowThr: -34, lowRatio: 4, lowGain: -2, midThr: -20, midRatio: 3, midGain: 1, highThr: -30, highRatio: 6, highGain: -1, output: 0 }, tip: '分頻點拉高（4.5 kHz）讓高頻段專門處理齒音。' },
    { group: '鼓', name: '鼓組：低頻收緊', params: { x1: 100, x2: 2000, attack: 3, release: 80, lowThr: -26, lowRatio: 5, lowGain: 1, midThr: -16, midRatio: 2, midGain: 0, highThr: -24, highRatio: 2, highGain: 0, output: 0 }, tip: '大鼓與貝斯的低頻一起被收乾淨，中高頻幾乎不動。' },
    { group: '貝斯', name: '貝斯：每一顆一樣大', params: { x1: 250, x2: 3000, attack: 8, release: 120, lowThr: -28, lowRatio: 5, lowGain: 2, midThr: -24, midRatio: 4, midGain: 0, highThr: -26, highRatio: 4, highGain: 0, output: 0 }, tip: '' },
    { group: '母帶', name: '母帶：輕微平衡', params: { x1: 110, x2: 2800, attack: 20, release: 300, lowThr: -20, lowRatio: 1.8, lowGain: 0, midThr: -16, midRatio: 1.6, midGain: 0, highThr: -18, highRatio: 1.6, highGain: 0, output: 0 }, tip: '只做 1–2 dB 的平衡，用來讓整體更整齊。' },
  ],
  // ── 吉他／貝斯 ────────────────────────────────────────────
  amp: [
    { group: '吉他', name: 'Clean（乾淨）', params: { drive: 8, bass: 2, mid: 0, treble: 1, presence: 0, cab: 55, level: -4 }, tip: '只推一點點前級，適合分解和弦與刷弦。' },
    { group: '吉他', name: 'Crunch（微破）', params: { drive: 38, bass: 1, mid: 1.5, treble: 0, presence: 2, cab: 60, level: -6 }, tip: '動態還在：彈小力乾淨、用力就破，最適合節奏吉他。' },
    { group: '吉他', name: 'Lead（主奏）', params: { drive: 72, bass: -1, mid: 3.5, treble: 1, presence: 3, cab: 65, level: -9 }, tip: '中頻推出來，solo 才不會被伴奏蓋掉。' },
    { group: '貝斯', name: 'Bass（乾淨厚實）', params: { drive: 6, bass: 4, mid: 1, treble: -1, presence: -2, cab: 70, level: -3 }, tip: '低頻多、破音少，適合指彈貝斯。' },
    { group: '貝斯', name: 'Bass Drive（顆粒）', params: { drive: 45, bass: 2, mid: 2.5, treble: 0, presence: 0, cab: 75, level: -7 }, tip: '中頻破音讓小喇叭也聽得到貝斯。' },
  ],
  cab: [
    { group: '吉他', name: '1×12 開放背板', params: { type: 0, mic: 40, level: 0, mix: 100 }, tip: '中低頻鬆、音場開，適合乾淨與微破。' },
    { group: '吉他', name: '4×12 密閉（厚）', params: { type: 1, mic: 60, level: -1, mix: 100 }, tip: '低頻緊、衝擊大，失真節奏吉他最常用。' },
    { group: '貝斯', name: '2×10 貝斯', params: { type: 2, mic: 55, level: 0, mix: 100 }, tip: '中頻推出來，撥弦聲清楚。' },
    { group: '貝斯', name: '1×15 貝斯（低頻）', params: { type: 3, mic: 30, level: 1, mix: 100 }, tip: '低頻多、高頻少，適合慢歌與根音。' },
  ],
  fuzz: [
    { group: '吉他', name: 'Classic Fuzz', params: { fuzz: 65, bias: 18, tone: 55, level: -9, mix: 100 }, tip: '中頻厚、會唱歌的毛躁。' },
    { group: '吉他', name: 'Splat（鬆散）', params: { fuzz: 85, bias: 45, tone: 45, level: -11, mix: 100 }, tip: '不對稱拉高，音尾會「剝」開。' },
    { group: '貝斯', name: 'Bass Fuzz', params: { fuzz: 55, bias: 10, tone: 35, level: -9, mix: 70 }, tip: '低頻保留、混音 70% 才不會整個糊掉。' },
  ],
  wah: [
    { group: '常用', name: 'Funk（自動）', params: { mode: 0, sens: 4, rate: 1.2, center: 900, range: 65, q: 5, mix: 100 }, tip: '跟著彈奏音量掃，刷越用力越開。' },
    { group: '常用', name: 'Slow Sweep', params: { mode: 1, sens: 3, rate: 0.35, center: 700, range: 75, q: 3.5, mix: 100 }, tip: '慢速掃動，適合長音與鋪底。' },
    { group: '吉他', name: 'Vocal Wah', params: { mode: 2, sens: 3, rate: 1.6, center: 1100, range: 55, q: 7, mix: 100 }, tip: '共振拉高，聽起來像「哇—」。' },
  ],
  octaver: [
    { group: '貝斯', name: 'Sub Bass', params: { sub: 70, sub2: 25, upper: 0, tone: 30, window: 48, mix: 55 }, tip: '補下兩八度，小喇叭聽不到但身體感覺得到。' },
    { group: '吉他', name: '八度主奏', params: { sub: 45, sub2: 0, upper: 45, tone: 55, window: 40, mix: 70 }, tip: '上下各一個八度，像十二弦的錯覺。' },
    { group: '吉他', name: '十二弦（薄）', params: { sub: 0, sub2: 0, upper: 35, tone: 70, window: 32, mix: 45 }, tip: '只加上一八度，混一點點。' },
  ],
  rotary: [
    { group: '常用', name: 'Slow（合唱感）', params: { speed: 0, depth: 65, drive: 15, spread: 80, mix: 100 }, tip: '慢速旋轉，適合乾淨音色與長和弦。' },
    { group: '常用', name: 'Fast（熱鬧）', params: { speed: 1, depth: 75, drive: 25, spread: 90, mix: 100 }, tip: '快速旋轉＋一點破音，副歌很有力。' },
  ],
  tapeecho: [
    { group: '常用', name: 'Slap（短回聲）', params: { time: 95, feedback: 12, wow: 15, tone: 60, drive: 20, mix: 22 }, tip: '像在牆邊彈奏，把聲音往後推一點。' },
    { group: '常用', name: '附點八分', params: { time: 375, feedback: 34, wow: 25, tone: 50, drive: 25, mix: 30 }, tip: '最常用的節奏回聲。' },
    { group: '常用', name: 'Dub（長尾）', params: { time: 560, feedback: 72, wow: 45, tone: 35, drive: 40, mix: 38 }, tip: '回授高、越回越暗，適合空間感。' },
  ],
  doubler: [
    { group: '吉他', name: '雙軌（節奏）', params: { spread: 24, drift: 45, width: 85, tone: 55, mix: 55 }, tip: '把單軌吉他變成左右兩把，副歌會厚一倍。' },
    { group: '吉他', name: '貼近（主奏）', params: { spread: 12, drift: 28, width: 60, tone: 65, mix: 35 }, tip: '' },
    { group: '人聲', name: '人聲加厚', params: { spread: 32, drift: 55, width: 75, tone: 50, mix: 30 }, tip: '只混一點，主唱還是要留在正中央。' },
  ],
  bassenh: [
    { group: '貝斯', name: '小喇叭也聽得到（預設）', params: { freq: 95, drive: 50, level: 0, mix: 60 }, tip: '在 100 Hz 附近生出倍頻，手機喇叭才有低音感。' },
    { group: '貝斯', name: '輕微（保住原音）', params: { freq: 70, drive: 30, level: -2, mix: 35 }, tip: '' },
    { group: '鼓', name: '大鼓補低頻', params: { freq: 60, drive: 55, level: -1, mix: 50 }, tip: '' },
  ],
  sub: [
    { group: '鼓', name: '大鼓 Sub', params: { freq: 45, sens: 3, decay: 180, level: -4, mix: 45 }, tip: '只加一點點，補在 40–60 Hz。' },
    { group: '鼓', name: '808 長尾', params: { freq: 38, sens: 2.5, decay: 520, level: -6, mix: 55 }, tip: '尾巴拉長，像 808 的長低音。' },
    { group: '貝斯', name: '貝斯低八度', params: { freq: 33, sens: 4, decay: 260, level: -8, mix: 35 }, tip: '跟 Octaver 不同：這顆只補一顆乾淨的正弦。' },
  ],
  // ── 鼓組 ──────────────────────────────────────────────────
  drumglue: [
    { group: '鼓', name: 'Gentle（自然黏合）', params: { threshold: -16, ratio: 2.5, attack: 20, release: 220, makeup: 3, mix: 100 }, tip: '只收 2–3 dB，整組更整齊。' },
    { group: '鼓', name: 'Punchy（衝擊）', params: { threshold: -20, ratio: 5, attack: 6, release: 120, makeup: 6, mix: 100 }, tip: '起音快，大鼓與小鼓更有「打」的感覺。' },
    { group: '鼓', name: 'Parallel Smash', params: { threshold: -34, ratio: 12, attack: 1, release: 80, makeup: 10, mix: 35 }, tip: '並聯混音 35%：把壓扁的音混回原聲，鼓會更厚但還保留動態。' },
  ],
  clipper: [
    { group: '鼓', name: 'Soft Knee（類比）', params: { mode: 1, drive: 5, ceiling: -1, mix: 100 }, tip: '像推類比設備，峰值被柔化但不會有方形削波聲。' },
    { group: '鼓', name: 'Hard Clip（大聲）', params: { mode: 0, drive: 9, ceiling: -0.5, mix: 100 }, tip: '直接切平峰值，是讓鼓組變大聲最有效的方法。' },
    { group: '鼓', name: 'Wavefold（狂野）', params: { mode: 2, drive: 6, ceiling: -2, mix: 60 }, tip: '折疊會產生大量泛音，混音只放一點點就很有個性。' },
  ],
  utility: [
    { group: '常用', name: '單聲道檢查', params: { gain: 0, pan: 0, phase: 0, mono: 1 }, tip: '按鈕開著就是在聽 MONO，關掉就恢復。' },
    { group: '常用', name: '左右相位反轉（找問題）', params: { gain: 0, pan: 0, phase: 3, mono: 0 }, tip: '兩邊都反相時，跟其他軌疊在一起會互相抵消 → 用來檢查相位。' },
    { group: '常用', name: '衰減 6 dB', params: { gain: -6, pan: 0, phase: 0, mono: 0 }, tip: '' },
  ],
  // ── 人聲／口播綜合 ────────────────────────────────────────
  voice: [
    { group: '口播', name: '男聲口播', params: vx({ sex: 0, lowcut: 80, body: 2, presence: 1.5, air: 1, comp: 45, makeup: 4 }),
      tip: '低頻留一點胸腔厚度，壓縮 45% 把句子的落差收整齊。' },
    { group: '口播', name: '女聲口播', params: vx({ sex: 1, lowcut: 100, body: 0, presence: 2.5, air: 2, comp: 40, makeup: 3 }),
      tip: '女聲的清楚度在 3 kHz 附近，空氣感多一點會更近。' },
    { group: '口播', name: '電台／播客', params: vx({ comp: 80, makeup: 7, presence: 3, denoise: 45 }),
      tip: '壓得很平、音量很穩，適合長時間聽的節目。' },
    { group: '口播', name: '訪談（兩人一麥）', params: vx({ comp: 55, makeup: 5, denoise: 50, breath: 45, deess: 7 }),
      tip: '距離不固定時壓縮多一些，降噪與去呼吸也開重一點。' },
    { group: '歌唱', name: '乾淨人聲', params: vx({ denoise: 15, breath: 20, deess: 5, comp: 30, makeup: 2, air: 1.5 }),
      tip: '唱歌不要壓太扁；只處理底噪與齒音，其他留給混音。' },
    { group: '效果', name: '電話／對講機', params: vx({ lowcut: 300, air: -8, presence: 4, body: -4, comp: 70 }),
      tip: '300 Hz 以下與高頻都切掉，只留 300 Hz–4 kHz 的「話筒聲」。' },
    { group: '變音', name: '機器人', params: vx({ vary: 1 }), tip: '環形調變把音高抹掉，只剩金屬感的機械聲。' },
    { group: '變音', name: '娃娃音', params: vx({ sex: 1, vary: 2 }), tip: '整顆往上 7 個半音，共振峰跟著跑（像卡通人物）。' },
    { group: '變音', name: '男→女', params: vx({ sex: 1, vary: 3, lowcut: 100 }), tip: '往上 5 個半音；再用低切與清楚度修掉原本男聲的厚度。' },
    { group: '變音', name: '女→男', params: vx({ sex: 0, vary: 4, body: 3 }), tip: '往下 5 個半音，厚度加一點會更像男生。' },
    { group: '變音', name: '低沉旁白', params: vx({ sex: 0, vary: 5, lowcut: 70, body: 4 }), tip: '往下 3 個半音＋厚度，電影預告那種旁白。' },
    { group: '變音', name: '巨人', params: vx({ sex: 0, vary: 6, body: 6, lowcut: 60 }), tip: '往下 7 個半音，怪獸或巨人。' },
    { group: '變音', name: '外星人', params: vx({ vary: 7 }), tip: '上 3 個半音＋一點環形調變，聽起來像科幻片的通訊。' },
  ],
};

export const presetsFor = type => PRESETS[type] || [];
