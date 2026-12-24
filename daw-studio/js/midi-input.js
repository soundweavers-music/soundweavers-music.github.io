// MIDI 輸入：Web MIDI 實體鍵盤 + 電腦鍵盤彈奏（Caps Lock 模式）
// 彈奏的聲音送到「選取的 MIDI 軌」（或第一條待命的 MIDI 軌）。
// 錄音時把音符寫進新的 MIDI 片段。
import { store, spb, newMidiClip, recordingClips } from './state.js';
import { engine } from './engine.js';
import { toast, uid } from './util.js';
import { secToBeat } from './tempo.js';

const state = {
  access: null,
  inputs: [],
  typing: false,          // 電腦鍵盤彈奏模式
  octave: 4,              // 電腦鍵盤的 C 對應 C4
  velocity: 100,
  held: new Map(),        // 按下的鍵 -> { trackId, midi(移調後), vel, startPos, ch? }
  transpose: Number(localStorage.getItem('daw.midiTranspose') || 0),   // 輸入移調（半音）
  sustain: false,
  sustained: new Set(),
  recording: null,        // { trackId, clip, origin }
  lastActivity: 0,
  cc: {},                 // 最近收到的控制器數值（CC# -> 0..127）
  bend: 8192,             // 最近 pitch bend（0..16383，中央 8192）
  pressure: 0,
  polyAt: {},
  bendByCh: {},           // MPE：每個聲道的 bend
  pressureByCh: {},
  midi2: false,           // 曾收到 MIDI 2.0 UMP 訊息
};

export const midiState = state;

// 自動伴奏（或其他功能）可以攔截輸入：hook.note(on, midi, vel) 回傳 true = 這個音被吃掉、不發聲
// hook.message(ev) 回傳 true = 這個 MIDI 訊息已處理（MIDI Learn 對應的按鈕）
const hooks = new Set();
export function addInputHook(h) { hooks.add(h); return () => hooks.delete(h); }
const hookNote = (on, key, vel) => { let eat = false; for (const h of hooks) if (h.note && h.note(on, key, vel)) eat = true; return eat; };

// 允許的 MIDI 輸入（空 = 全部）；存在 localStorage，設定視窗可逐台開關
function loadEnabled() {
  try { const v = JSON.parse(localStorage.getItem('daw.midiInputs') || 'null'); return Array.isArray(v) ? new Set(v) : null; } catch (_) { return null; }
}
state.enabled = loadEnabled();
state.midiOn = localStorage.getItem('daw.midiOn') !== '0';

function applyInputHandlers() {
  for (const inp of state.inputs || []) {
    const ok = (state.midiOn || state.rawActive) && (!state.enabled || state.enabled.has(inp.id));
    inp.onmidimessage = ok ? handleMidiMessage : null;
  }
}

// 外部 MIDI（時鐘／控制介面）需要即使一般 MIDI 輸入關閉也收得到 realtime 與控制訊息
export function setRawInputActive(on) {
  state.rawActive = !!on;
  applyInputHandlers();
}

export function setMidiEnabled(on) {
  state.midiOn = !!on;
  localStorage.setItem('daw.midiOn', on ? '1' : '0');
  applyInputHandlers();
}

export function setEnabledInputs(ids) {
  state.enabled = Array.isArray(ids) ? new Set(ids) : null;
  localStorage.setItem('daw.midiInputs', JSON.stringify(ids ?? null));
  applyInputHandlers();
}

export function midiInputs() { return (state.inputs || []).map(i => ({ id: i.id, name: i.name })); }

// 沒有待命／選取的 MIDI 軌時，可以由其他模組（自動伴奏）提供預設的旋律軌
let fallbackTrack = null;
export function setFallbackTrack(fn) { fallbackTrack = fn; }
export function targetTrack() {
  const p = store.project;
  const armed = p.tracks.find(t => t.kind === 'midi' && t.arm);
  if (armed) return armed;
  const sel = store.track(store.selection.trackId);
  if (sel && sel.kind === 'midi') return sel;
  return fallbackTrack ? fallbackTrack() : null;
}

// ---------------- 音符進出 ----------------
// 輸入移調：鍵盤按下的音 + transpose（半音），寫進片段與發聲的都是移調後的音
// key = 實際按下的鍵；held 以 key 為索引，移調途中改值也能正確放開
export function noteOn(key, vel = state.velocity, channel = null) {
  if (hookNote(true, key, vel)) { state.eaten = state.eaten || new Set(); state.eaten.add(key); store.emit('midi-activity', { midi: key, on: true, eaten: true }); return; }
  const t = targetTrack();
  if (!t) return;
  state.lastActivity = performance.now();
  // 同一個鍵再按一次（例如踏板踩住時重彈）：先把舊的音收掉
  const hkey = channel != null ? channel + ':' + key : String(key);
  if (state.held.has(hkey)) { state.sustained.delete(hkey); releaseKey(hkey); }
  const midi = Math.max(0, Math.min(127, key + state.transpose));
  // 這一軌若設了「輸入力度」，就用固定值蓋掉鍵盤送來的力度（錄音也照這個值寫）
  // 相對偏移：保留原本的輕重，只整體加減
  const useVel = Math.max(1, Math.min(127, Math.round(vel + (t.inputVel || 0))));
  engine.noteOn(t.id, midi, useVel);
  state.held.set(hkey, { trackId: t.id, midi, vel: useVel, startPos: engine.currentTime(), ch: channel, key, cycle: state.recording ? (engine.loopCycle || 0) : null });
  store.emit('midi-activity', { midi, on: true, vel: useVel, ch: channel });
}

export function noteOff(key, force = false, channel = null) {
  const hk = channel != null ? channel + ':' + key : String(key);
  if (state.eaten?.has(key)) { state.eaten.delete(key); hookNote(false, key, 0); store.emit('midi-activity', { midi: key, on: false, eaten: true }); return; }
  const h = state.held.get(hk);
  if (!h) return;
  // 錄音：音符長度 = 手實際按住的長度（跟專業 DAW 一樣），踏板另外記成 CC64 事件
  if (!h.written && state.recording && state.recording.trackId === h.trackId) { commitNote(h); h.written = true; }
  // 踏板踩住：手放開了但聲音要繼續，等踏板放開才真正停止發聲
  if (state.sustain && !force) { state.sustained.add(hk); return; }
  state.sustained.delete(hk);
  releaseKey(hk);
}

function releaseKey(key) {
  const h = state.held.get(key);
  if (!h) return;
  engine.noteOff(h.trackId, h.midi);
  state.held.delete(key);
  // 停止錄音時還按著的鍵：在這裡補寫
  if (!h.written && state.recording && state.recording.trackId === h.trackId) commitNote(h);
  store.emit('midi-activity', { midi: h.midi, on: false, ch: h.ch });
}

function setSustain(on) {
  if (state.sustain === on) return;     // 踏板會連續送很多個 CC64（半踩），狀態沒變就不處理
  state.sustain = on;
  if (state.recording) recordPedal(on);
  if (!on) {
    const list = [...state.sustained];
    state.sustained.clear();
    for (const k of list) releaseKey(k);
  }
  store.emit('midi-pedal', { on });
}

function recLocalBeat() {
  const r = state.recording;
  if (!r) return 0;
  const pos = secToBeat(store.project, engine.currentTime());
  if (r.loop) {
    const raw = pos - r.loop.startBeat;
    return ((raw % r.loop.lenBeats) + r.loop.lenBeats) % r.loop.lenBeats;
  }
  return Math.max(0, pos - r.clip.startBeat);
}

function passClip(cycle) {
  const r = state.recording;
  if (!r) return null;
  if (!r.loop) return r.clip;
  const cyc = Math.max(0, cycle | 0);
  let c = r.passes.get(cyc);
  if (!c) {
    c = newMidiClip(r.loop.startBeat, r.loop.lenBeats);
    c.name = `錄音 pass ${cyc + 1}`;
    c.takeGroup = r.group;
    c.compActive = true;
    recordingClips.add(c.id);
    r.passes.set(cyc, c);
    const t = store.track(r.trackId);
    if (t) t.clips.push(c);
    store.emit('midi-rec', { clipId: c.id });
  }
  return c;
}

function recTarget() { return passClip(engine.loopCycle || 0); }

function recordPedal(on) {
  const r = state.recording;
  if (!r) return;
  const clip = recTarget();
  const t = recLocalBeat();
  if (!clip.pedal) clip.pedal = [];
  clip.pedal.push({ t, on });
  store.dirty = true;
  scheduleRecRedraw();
}

function recordCc(cc, val, ch) {
  const r = state.recording;
  if (!r) return;
  const clip = recTarget();
  const t = recLocalBeat();
  if (!clip.cc) clip.cc = [];
  clip.cc.push({ t, cc, val, ch: ch ?? 0 });
  store.dirty = true;
}
function recordBend(val, ch) {
  const r = state.recording;
  if (!r) return;
  const clip = recTarget();
  const t = recLocalBeat();
  if (!clip.bend) clip.bend = [];
  clip.bend.push({ t, val, ch: ch ?? 0 });
  store.dirty = true;
}
function recordPressure(val, ch) {
  const r = state.recording;
  if (!r) return;
  const clip = recTarget();
  const t = recLocalBeat();
  if (!clip.at) clip.at = [];
  clip.at.push({ t, val, ch: ch ?? 0 });
  store.dirty = true;
}
function recordPolyAt(p, val, ch) {
  const r = state.recording;
  if (!r) return;
  const clip = recTarget();
  const t = recLocalBeat();
  if (!clip.polyAt) clip.polyAt = [];
  clip.polyAt.push({ t, p, val, ch: ch ?? 0 });
  store.dirty = true;
}

// 寫入錄音中的片段。
// 注意：這裡「不能」觸發 store.changed('structure')——那會讓 engine 重新排程整個播放，
// 踏板放開時一次結束十幾個音就會重排十幾次，聽起來像一堆亂跳的音符。
// 改送 'midi-rec'，只讓畫面重畫；錄音中的片段 engine 也不會播放（避免重複發聲）。
function commitNote(h) {
  const r = state.recording;
  const p = store.project;
  if (r.loop) {
    const cyc = h.cycle ?? (engine.loopCycle || 0);
    const clip = passClip(cyc);
    const curCyc = engine.loopCycle || 0;
    let endPos = engine.currentTime();
    if (curCyc > cyc) endPos += r.loop.lenSec * (curCyc - cyc);
    let startPos = h.startPos;
    if (endPos < startPos) endPos += r.loop.lenSec;
    let t = secToBeat(p, startPos) - r.loop.startBeat;
    let d = Math.max(1 / 32, secToBeat(p, startPos + (endPos - startPos)) - secToBeat(p, startPos));
    if (t < 0) { d += t; t = 0; }
    const maxD = r.loop.lenBeats - t;
    if (maxD <= 0) return;
    d = Math.min(d, maxD);
    clip.notes.push({ p: h.midi, t, d, v: h.vel, ch: h.ch ?? 0 });
    store.dirty = true;
    scheduleRecRedraw();
    return;
  }
  const clip = r.clip;
  const endPos = engine.currentTime();
  const t = secToBeat(p, h.startPos) - clip.startBeat;
  const d = Math.max(1 / 32, secToBeat(p, endPos) - secToBeat(p, h.startPos));
  if (t + d <= 0) return;
  clip.notes.push({ p: h.midi, t: Math.max(0, t), d: t < 0 ? d + t : d, v: h.vel, ch: h.ch ?? 0 });
  const end = t + d;
  if (end > clip.lengthBeats) clip.lengthBeats = Math.ceil(end / store.project.sigNum) * store.project.sigNum;
  store.dirty = true;
  scheduleRecRedraw();
}

let recRedraw = 0;
function scheduleRecRedraw() {
  if (recRedraw) return;
  recRedraw = requestAnimationFrame(() => { recRedraw = 0; store.emit('midi-rec', { clipId: state.recording?.clip.id }); });
}

// ---------------- 錄 MIDI ----------------
// recorder.js 在按下錄音時呼叫；回傳 true 表示有 MIDI 軌在待命。
// loop = { start, len }（秒）時採循環多圈錄音：每一圈的自動寫成獨立 take、共用 takeGroup。
export function startMidiRecording(fromSec, loop = null) {
  const t = store.project.tracks.find(x => x.kind === 'midi' && x.arm);
  if (!t) return false;
  store.checkpoint();
  const p = store.project;
  if (loop && loop.len > 0.1) {
    const startBeat = secToBeat(p, loop.start);
    const lenBeats = Math.max(0.25, secToBeat(p, loop.start + loop.len) - startBeat);
    const endBeat = startBeat + lenBeats;
    const group = uid('take');
    let nextTake = 1;
    // 既有同區間的 MIDI 片段保留並歸入同一 take 群組（先靜音，之後可切換）
    for (const c of t.clips) {
      if (!Array.isArray(c.notes) || recordingClips.has(c.id)) continue;
      if (c.startBeat < endBeat - 1e-4 && c.startBeat + c.lengthBeats > startBeat + 1e-4) {
        if (!c.takeGroup) c.takeGroup = group;
        if (c.takeGroup === group) {
          c.compActive = false;
          nextTake = Math.max(nextTake, (c.takeNo || 0) + 1);
        }
      }
    }
    const clip = newMidiClip(startBeat, lenBeats);
    clip.name = '錄音';
    clip.takeGroup = group; clip.takeNo = nextTake; clip.compActive = true;
    recordingClips.add(clip.id);
    t.clips.push(clip);
    state.recording = {
      trackId: t.id, clip, loop: { startBeat, lenBeats, startSec: loop.start, lenSec: loop.len },
      passes: new Map([[0, clip]]), group, nextTake,
    };
    if (state.sustain) clip.pedal = [{ t: Math.max(0, secToBeat(p, fromSec) - startBeat), on: true }];
    store.changed('structure');
    return true;
  }
  const bar = store.project.sigNum;
  const startBeat = Math.floor(secToBeat(p, fromSec) / bar + 1e-6) * bar;
  const clip = newMidiClip(startBeat, bar);
  clip.name = '錄音';
  recordingClips.add(clip.id);    // engine 不排程這個片段（不放進專案資料，undo／存檔不會帶到）
  t.clips.push(clip);
  state.recording = { trackId: t.id, clip };
  if (state.sustain) clip.pedal = [{ t: Math.max(0, secToBeat(p, fromSec) - startBeat), on: true }];
  store.changed('structure');
  return true;
}

export function stopMidiRecording() {
  const r = state.recording;
  if (!r) return;
  // 停止時：還按著的鍵以現在位置結束；踏板還踩著就補一個「放開」，播放時才不會一路延音到底
  for (const k of [...state.held.keys()]) { const h = state.held.get(k); if (h && !h.written) { commitNote(h); h.written = true; } }
  if (state.sustain) recordPedal(false);
  state.recording = null;
  const t = store.track(r.trackId);
  if (!r.loop) {
    recordingClips.delete(r.clip.id);
    if (t && !r.clip.notes.length) {
      t.clips = t.clips.filter(c => c !== r.clip);
      toast('MIDI 錄音期間沒有彈任何音，已捨棄', 'warn');
    } else if (t) {
      toast(`已錄下 ${r.clip.notes.length} 個音符`);
    }
  } else {
    const passes = [...r.passes.entries()].sort((a, b) => a[0] - b[0]);
    const keep = [];
    let totalNotes = 0;
    for (const [cyc, c] of passes) {
      recordingClips.delete(c.id);
      const n = c.notes?.length || 0;
      if (n) { totalNotes += n; keep.push([cyc, c]); }
    }
    if (t) {
      const passSet = new Set([...r.passes.values()]);
      const keepSet = new Set(keep.map(x => x[1]));
      t.clips = t.clips.filter(c => !passSet.has(c) || keepSet.has(c));
      keep.forEach(([cyc, c], i) => {
        const no = r.nextTake + i;
        c.takeGroup = r.group; c.takeNo = no;
        c.takeName = `Take ${no}（第 ${cyc + 1} 圈）`;
        c.name = `錄音 take ${no}`;
        c.compActive = i === keep.length - 1;
        c.startBeat = r.loop.startBeat; c.lengthBeats = r.loop.lenBeats;
      });
    }
    if (!keep.length) toast('MIDI 錄音期間沒有彈任何音，已捨棄', 'warn');
    else toast(`已錄下 ${totalNotes} 個音符（${keep.length} 圈／take）`);
  }
  store.changed('structure');
}

export const isMidiRecording = () => !!state.recording;

// ---------------- Web MIDI ----------------
export async function initWebMidi() {
  if (!navigator.requestMIDIAccess) return { supported: false };
  try {
    state.access = await navigator.requestMIDIAccess({ sysex: false });
  } catch (e) {
    return { supported: true, denied: true, error: e.message };
  }
  const bind = () => {
    state.inputs = [...state.access.inputs.values()];
    applyInputHandlers();
    store.emit('midi-devices', { inputs: state.inputs.map(i => i.name) });
  };
  state.access.onstatechange = bind;
  bind();
  return { supported: true, inputs: state.inputs.map(i => i.name) };
}

export function handleMidiMessage(ev) {
  const data = ev && ev.data !== undefined ? ev.data : ev;
  for (const h of hooks) if (h.message && h.message(data)) return;
  if (!state.midiOn) return;
  const [st, a, b] = data;
  const type = st & 0xf0, ch = st & 0x0f;
  if (type === 0x90 && b > 0) noteOn(a, b, ch);
  else if (type === 0x80 || (type === 0x90 && b === 0)) noteOff(a, false, ch);
  else if (type === 0xb0 && a === 64) setSustain(b >= 64);
  else if (type === 0xb0 && (a === 123 || a === 120)) allOff();
  else if (type === 0xb0) {
    state.cc[a] = b;
    if (state.recording) recordCc(a, b, ch);
    store.emit('midi-cc', { cc: a, val: b, ch });
  } else if (type === 0xe0) {
    const val = (a & 0x7f) | ((b & 0x7f) << 7);
    state.bend = val;
    state.bendByCh[ch] = val;
    if (state.recording) recordBend(val, ch);
    store.emit('midi-bend', { val, ch });
  } else if (type === 0xd0) {
    state.pressure = a;
    state.pressureByCh[ch] = a;
    if (state.recording) recordPressure(a, ch);
    store.emit('midi-pressure', { val: a, ch });
  } else if (type === 0xa0) {
    state.polyAt[a] = b;
    if (state.recording) recordPolyAt(a, b, ch);
    store.emit('midi-polyat', { p: a, val: b, ch });
  }
}

// MIDI 2.0 UMP：支援 32 位元（MIDI 1.0 Channel Voice）與 64 位元（MIDI 2.0 Channel Voice）訊息。
// 輸入可以是 Uint32Array、32 位元字組陣列、或 Uint8Array／ArrayBuffer（big-endian UMP 位元組流）。
export function umpWordsFrom(data) {
  if (data instanceof Uint32Array) return [...data];
  if (data instanceof Uint8Array || data instanceof ArrayBuffer) {
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    const out = [];
    for (let i = 0; i + 3 < u8.length; i += 4) {
      out.push(((u8[i] << 24) | (u8[i + 1] << 16) | (u8[i + 2] << 8) | u8[i + 3]) >>> 0);
    }
    return out;
  }
  return Array.isArray(data) ? data : [];
}

// 組出 MIDI 2.0 Note On 64-bit UMP 字組（word0, word1）；velocity 為 1..127
export function encodeUmpNoteOn(group = 0, ch = 0, note = 60, velocity = 100, attrType = 0) {
  const vel16 = Math.max(1, Math.min(65535, Math.round((Math.max(1, Math.min(127, velocity)) / 127) * 65535)));
  const w0 = ((0x4 << 28) | ((group & 0xf) << 24) | (0x9 << 20) | ((ch & 0xf) << 16) | ((note & 0x7f) << 8) | (attrType & 0xff)) >>> 0;
  const w1 = (vel16 & 0xffff) >>> 0;
  return [w0, w1];
}

export function handleUmpData(input) {
  const arr = umpWordsFrom(input);
  let handled = 0;
  for (let i = 0; i < arr.length; i++) {
    const w = arr[i] >>> 0;
    const mt = (w >>> 28) & 0xf;
    if (mt === 0x2) {
      const st = (w >>> 16) & 0xff, a = (w >>> 8) & 0x7f, b = w & 0x7f;
      handleMidiMessage({ data: [st, a, b] });
      handled++;
    } else if (mt === 0x4) {
      if (i + 1 >= arr.length) break;
      const w1 = arr[++i] >>> 0;
      state.midi2 = true;
      const status = (w >>> 20) & 0xf, ch = (w >>> 16) & 0xf, idx = (w >>> 8) & 0x7f;
      const d16 = w1 & 0xffff;
      const to7 = v => Math.max(0, Math.min(127, Math.round(v / 65535 * 127)));
      if (status === 0x9) handleMidiMessage({ data: [0x90 | ch, idx, Math.max(1, to7(d16))] });
      else if (status === 0x8) handleMidiMessage({ data: [0x80 | ch, idx, to7(d16)] });
      else if (status === 0xB) handleMidiMessage({ data: [0xB0 | ch, idx, to7(d16)] });
      else if (status === 0xD) handleMidiMessage({ data: [0xD0 | ch, to7(d16), 0] });
      else if (status === 0xA) handleMidiMessage({ data: [0xA0 | ch, idx, to7(d16)] });
      else if (status === 0xE) {
        const raw = Math.round((w1 / 0xffffffff) * 16383);
        handleMidiMessage({ data: [0xE0 | ch, raw & 0x7f, (raw >> 7) & 0x7f] });
      }
      handled++;
    }
  }
  if (handled) store.emit('midi-activity', { midi: 0, on: true, vel: 0, ump: handled });
  return handled;
}

export function allOff() {
  state.sustained.clear();
  for (const k of [...state.held.keys()]) releaseKey(k);
  state.sustain = false;
  engine.allNotesOff();
}

// 輸入移調：-24 ~ +24 半音。改值時先放掉所有音，避免同一個鍵放開時找不到對應的音
export function setTranspose(n) {
  n = Math.max(-24, Math.min(24, Math.round(n)));
  if (n === state.transpose) return;
  allOff();
  state.transpose = n;
  localStorage.setItem('daw.midiTranspose', String(n));
  store.emit('midi-transpose', { value: n });
}

// ---------------- 電腦鍵盤彈奏 ----------------
// 白鍵 A S D F G H J K L ;，黑鍵 W E   T Y U   O P；Z/X 換八度，C/V 調力度
const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16 };

export function setTyping(on) {
  state.typing = on;
  if (!on) allOff();
  store.emit('typing', { on });
}

export function handleTypingKey(e, down) {
  if (!state.typing || e.ctrlKey || e.metaKey || e.altKey) return false;
  const k = e.key.toLowerCase();
  if (down && k === 'z') { state.octave = Math.max(0, state.octave - 1); allOff(); toast(`鍵盤八度：C${state.octave}`); return true; }
  if (down && k === 'x') { state.octave = Math.min(8, state.octave + 1); allOff(); toast(`鍵盤八度：C${state.octave}`); return true; }
  if (down && k === 'c') { state.velocity = Math.max(10, state.velocity - 15); toast(`力度 ${state.velocity}`); return true; }
  if (down && k === 'v') { state.velocity = Math.min(127, state.velocity + 15); toast(`力度 ${state.velocity}`); return true; }
  if (!(k in KEYMAP)) return false;
  if (e.repeat) return true;
  const midi = (state.octave + 1) * 12 + KEYMAP[k];
  if (down) {
    if (!targetTrack() && !hooks.size) { toast('先選一條 MIDI 軌才能彈', 'warn'); return true; }
    noteOn(midi);
  } else noteOff(midi);
  return true;
}

window.addEventListener('blur', () => { if (state.held.size) allOff(); });
