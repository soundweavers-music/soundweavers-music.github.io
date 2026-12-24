// 外部 MIDI 輸出（External Instrument）：把 MIDI 軌的即時／播放音符送到外接合成器或鼓機。
// 只做 Web MIDI 輸出埠管理與訊息送出，不依賴 engine（避免循環 import）。
let access = null;
let outputs = [];
let mock = null;
let mockSent = [];
let initPromise = null;

export function setMidiOutMock(port) {
  mock = port || null;
  mockSent = [];
  if (port) outputs = [port];
  return port;
}
export function midiOutSent() { return mockSent; }
export function midiOutList() { return outputs.map(o => ({ id: o.id, name: o.name || o.id })); }

export async function initMidiOut(force = false) {
  if (mock) return { supported: true, outputs: midiOutList() };
  if (initPromise && !force) return initPromise;
  if (!navigator.requestMIDIAccess) return { supported: false, outputs: [] };
  initPromise = (async () => {
    try {
      access = await navigator.requestMIDIAccess({ sysex: false });
      const bind = () => {
        outputs = [...access.outputs.values()];
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('daw-midi-out', { detail: midiOutList() }));
      };
      access.onstatechange = bind;
      bind();
      return { supported: true, outputs: midiOutList() };
    } catch (e) {
      return { supported: true, denied: true, error: e.message, outputs: [] };
    }
  })();
  return initPromise;
}

export function midiOutPort(idOrName) {
  if (!idOrName) return null;
  if (mock) return mock;
  return outputs.find(o => o.id === idOrName || o.name === idOrName || (o.name && o.name.includes(idOrName))) || null;
}

function send(portId, bytes) {
  const out = midiOutPort(portId);
  if (!out) return false;
  try {
    out.send(Array.from(bytes));
    if (out === mock) mockSent.push(Array.from(bytes));
    return true;
  } catch (_) { return false; }
}

const clamp7 = v => Math.max(0, Math.min(127, Math.round(v)));

export function midiOutNoteOn(portId, ch, note, vel = 100) {
  return send(portId, [0x90 | (ch & 15), clamp7(note), Math.max(1, clamp7(vel))]);
}
export function midiOutNoteOff(portId, ch, note) {
  return send(portId, [0x80 | (ch & 15), clamp7(note), 0]);
}
export function midiOutCC(portId, ch, cc, val) {
  return send(portId, [0xB0 | (ch & 15), clamp7(cc), clamp7(val)]);
}
export function midiOutProgram(portId, ch, program) {
  return send(portId, [0xC0 | (ch & 15), clamp7(program)]);
}
export function midiOutAllNotesOff(portId, ch = null) {
  if (!portId) return;
  if (ch == null) for (let c = 0; c < 16; c++) send(portId, [0xB0 | c, 123, 0]);
  else send(portId, [0xB0 | (ch & 15), 123, 0]);
}

// 依 ctx 時間送音符：delay 秒後 note on，dur 秒後 note off（只取整到計時器解析度）
const timers = new Set();
export function midiOutScheduleNote(portId, ch, note, vel, delaySec = 0, durSec = 0.5) {
  const dMs = Math.max(0, delaySec * 1000);
  const nMs = Math.max(20, durSec * 1000);
  const fire = () => {
    midiOutNoteOn(portId, ch, note, vel);
    const t = setTimeout(() => { timers.delete(t); midiOutNoteOff(portId, ch, note); }, nMs);
    timers.add(t);
  };
  if (dMs <= 4) { fire(); return null; }
  const t = setTimeout(() => { timers.delete(t); fire(); }, dMs);
  timers.add(t);
  return t;
}
export function cancelMidiOutTimers() {
  for (const t of timers) clearTimeout(t);
  timers.clear();
}
