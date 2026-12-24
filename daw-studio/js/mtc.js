// MIDI Time Code（MTC）quarter-frame 編碼／解碼：
// 每個 timecode 位置分成 8 個 nibble，以 System Common 0xF1 訊息輪流送出；
// 完整一輪 8 個訊息可還原 hours / minutes / seconds / frames 與 frame rate。
export const MTC_FPS = 30;   // 29.97 用 drop frame 旗標表示，計數仍以名目 30 fps 為基準

export function mtcRateCode(fps = 25) {
  if (Math.abs(fps - 24) < 0.01) return 0;
  if (Math.abs(fps - 25) < 0.01) return 1;
  if (Math.abs(fps - 29.97) < 0.02 || Math.abs(fps - 30) < 0.01) return 2;   // 2 = 29.97 drop，3 = 30 non-drop
  return 1;
}

export function mtcFpsFromCode(code, drop = false) {
  if (code === 0) return 24;
  if (code === 1) return 25;
  if (code === 2) return 29.97;
  return 30;
}

// 秒 → MTC 時間碼。fps 支援 24 / 25 / 29.97 / 30（29.97 以名目 30 格計數）
export function secToMtc(sec, fps = 25) {
  const nominal = Math.abs(fps - 29.97) < 0.02 ? 30 : Math.round(fps);
  const total = Math.max(0, Math.floor((Number(sec) || 0) * (Math.abs(fps - 29.97) < 0.02 ? 29.97 : nominal) + 1e-6));
  const frames = total % nominal;
  const totalSec = Math.floor(total / nominal);
  const seconds = totalSec % 60;
  const minutes = Math.floor(totalSec / 60) % 60;
  const hours = Math.floor(totalSec / 3600) % 24;
  return { hours, minutes, seconds, frames, fps: nominal, drop: Math.abs(fps - 29.97) < 0.02 };
}

// MTC 時間碼 → 秒
export function mtcToSec(tc) {
  const fps = tc.fps || 30;
  const nominal = Math.abs(fps - 29.97) < 0.02 ? 30 : Math.round(fps);
  const total = (((tc.hours || 0) * 60 + (tc.minutes || 0)) * 60 + (tc.seconds || 0)) * nominal + (tc.frames || 0);
  return Math.abs(fps - 29.97) < 0.02 ? total / 29.97 : total / nominal;
}

// 將 timecode 拆成 8 個 quarter-frame 的資料 byte（每個都是 0xF1 的參數）
export function encodeMtcQuarterFrames(tc) {
  const hours = Math.max(0, Math.min(23, Math.round(tc.hours || 0)));
  const minutes = Math.max(0, Math.min(59, Math.round(tc.minutes || 0)));
  const seconds = Math.max(0, Math.min(59, Math.round(tc.seconds || 0)));
  const frames = Math.max(0, Math.min(30, Math.round(tc.frames || 0)));
  const rate = tc.rateCode != null ? tc.rateCode : mtcRateCode(tc.fps || 25);
  const nib = [
    0x00 | (frames % 10),
    0x10 | (Math.floor(frames / 10) % 3),
    0x20 | (seconds % 10),
    0x30 | (Math.floor(seconds / 10) % 6),
    0x40 | (minutes % 10),
    0x50 | (Math.floor(minutes / 10) % 6),
    0x60 | (hours % 10),
    0x70 | (Math.floor(hours / 10) % 3) | ((rate & 3) << 2),
  ];
  return nib.map(v => v & 0x7f);
}

export function decodeMtcQuarterFrames(dataBytes) {
  const nums = new Array(8).fill(0);
  const seen = new Array(8).fill(false);
  for (const raw of dataBytes || []) {
    let b = Number(raw) & 0x7f;
    if ((b & 0x80) || b > 0x7f) continue;
    const type = (b >> 4) & 7;
    nums[type] = b & 0x0f;
    seen[type] = true;
  }
  if (seen.filter(Boolean).length < 8) return null;
  const rateCode = (nums[7] >> 2) & 3;
  const hours = (nums[7] & 0x03) * 10 + nums[6];
  return {
    hours,
    minutes: nums[5] * 10 + nums[4],
    seconds: nums[3] * 10 + nums[2],
    frames: nums[1] * 10 + nums[0],
    rateCode,
    fps: mtcFpsFromCode(rateCode),
    drop: rateCode === 2,
  };
}

// 接收端狀態機：依序收集 8 種 message type；收滿一輪就回傳一個完整 timecode
export class MtcDecoder {
  constructor() { this.nums = new Array(8).fill(0); this.seen = new Set(); this.lastType = -1; this.count = 0; }
  reset() { this.nums = new Array(8).fill(0); this.seen.clear(); this.lastType = -1; this.count = 0; }
  // data：0xF1 的資料 byte（或 [0xF1, data] 兩 byte 陣列）
  feed(data) {
    let b;
    if (Array.isArray(data) || ArrayBuffer.isView(data)) {
      if (data.length >= 2 && data[0] === 0xf1) b = data[1];
      else if (data.length === 1) b = data[0];
      else return null;
    } else b = data;
    if (b == null || b === 0xf1) return null;
    b &= 0x7f;
    const type = (b >> 4) & 7;
    this.nums[type] = b & 0x0f;
    this.seen.add(type);
    this.lastType = type;
    this.count++;
    if (this.seen.size === 8) {
      const tc = decodeMtcQuarterFrames(this.nums.map((v, i) => (i << 4) | v));
      this.seen.clear();
      return tc;
    }
    return null;
  }
}

// 將 quarter-frame 包成 0xF1 訊息：[0xF1, data]
export function mtcMessage(dataByte) {
  return [0xf1, dataByte & 0x7f];
}
