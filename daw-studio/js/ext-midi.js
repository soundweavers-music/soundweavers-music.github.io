// 外部 MIDI：MIDI Clock 同步（Master／Slave）與 Mackie Control／HUI 控制介面。
// 全部透過 Web MIDI；沒有硬體時可用模擬埠測試（__extMidiTest）。
import { store } from './state.js';
import { engine } from './engine.js';
import { toast, clamp } from './util.js';
import { addInputHook, setRawInputActive } from './midi-input.js';

const S = {
  access: null,
  outputs: [],
  outputId: localStorage.getItem('daw.extOut') || '',
  clockMode: localStorage.getItem('daw.clockMode') || 'off',     // off | master | slave
  surface: localStorage.getItem('daw.surface') || 'off',         // off | mackie | hui
  enabled: localStorage.getItem('daw.extMidi') !== '0',
  clockBpm: 0,
  pulseCount: 0,
  lastClockAt: 0,
  intervals: [],
  slaveReady: false,
  timer: null,
  lastTickAt: 0,
  transportHooked: false,
  mockOut: null,
};

export const extState = S;

export function clockIntervalMs(bpm) { return 60000 / Math.max(1, bpm) / 24; }

// 把專案推桿 dB（-60..+6）轉成 14-bit fader 位置
export function dbToFader14(db) {
  const p = clamp((Number(db) + 60) / 66, 0, 1);
  return Math.round(p * 16383);
}
export function fader14ToDb(v) {
  const p = clamp((Number(v) || 0) / 16383, 0, 1);
  return Math.round((-60 + p * 66) * 10) / 10;
}

function activeOutput() { return S.mockOut || S.outputs.find(o => o.id === S.outputId) || S.outputs[0] || null; }
export function setMockOutput(port) { S.mockOut = port; }
function send(bytes) {
  const out = activeOutput();
  if (!out || !S.enabled) return false;
  try { out.send(Array.from(bytes)); return true; } catch (_) { return false; }
}

// ---------------- 外部時鐘 ----------------
export function clockTick() {
  if (S.clockMode !== 'master' || !S.enabled) return;
  send([0xF8]);
}
// MIDI Song Position Pointer：位置以 16 分音符（MIDI beat）為單位，14-bit
export function songPositionBeats(sec, bpm = store.project.bpm) {
  return Math.max(0, Math.min(16383, Math.round(sec * bpm / 60 * 4)));
}
export function sendSongPosition(sec) {
  const v = songPositionBeats(sec);
  return send([0xF2, v & 0x7f, (v >> 7) & 0x7f]);
}
// 以 performance.now 為基準、逐 tick 補償 JS 計時器漂移的 MIDI Clock 輸出
function startClockOut() {
  stopClockOut();
  let next = performance.now();
  const loop = () => {
    if (!S.enabled || S.clockMode !== 'master' || !engine.playing) { stopClockOut(); return; }
    const now = performance.now();
    const step = clockIntervalMs(store.project.bpm);
    let guard = 0;
    while (next <= now + 3 && guard < 6) { clockTick(); next += step; guard++; }
    if (next < now - 50) next = now + step;   // 分頁被暫停後重新對齊
    S.timer = setTimeout(loop, Math.max(1, next - performance.now()));
  };
  loop();
}
function stopClockOut() {
  if (S.timer) { clearTimeout(S.timer); clearInterval(S.timer); S.timer = null; }
}

export function setClockMode(mode) {
  S.clockMode = ['off', 'master', 'slave'].includes(mode) ? mode : 'off';
  localStorage.setItem('daw.clockMode', S.clockMode);
  stopClockOut();
  S.intervals = []; S.pulseCount = 0; S.clockBpm = 0; S.slaveReady = false;
  if (S.clockMode === 'master' && engine.playing && S.enabled) startClockOut();
  if (S.clockMode === 'master') send([0xFA]);
  store.emit('ext-midi', extStatus());
  return S.clockMode;
}

export function setSurface(mode) {
  S.surface = ['off', 'mackie', 'hui'].includes(mode) ? mode : 'off';
  localStorage.setItem('daw.surface', S.surface);
  sendSurfaceFeedback();
  store.emit('ext-midi', extStatus());
  return S.surface;
}

export function setExtEnabled(on) {
  S.enabled = !!on;
  setRawInputActive(S.enabled);
  localStorage.setItem('daw.extMidi', S.enabled ? '1' : '0');
  if (!S.enabled) { stopClockOut(); }
  else if (S.clockMode === 'master' && engine.playing) startClockOut();
  store.emit('ext-midi', extStatus());
}

export function setOutputId(id) {
  S.outputId = id || '';
  localStorage.setItem('daw.extOut', S.outputId);
  store.emit('ext-midi', extStatus());
}

// 處理進來的即時時鐘與控制器介面訊息；回傳 true 表示已消耗
export function handleExtMessage(data, nowMs = performance.now()) {
  if (!S.enabled) return false;
  const st = data[0];
  // realtime clock
  if (st === 0xF8) {
    if (S.clockMode === 'slave') {
      const now = nowMs;
      S.pulseCount++;
      if (S.lastClockAt) {
        const dt = now - S.lastClockAt;
        if (dt > 1 && dt < 500) {
          S.intervals.push(dt);
          if (S.intervals.length > 24) S.intervals.shift();
          const avg = S.intervals.reduce((a, b) => a + b, 0) / S.intervals.length;
          const bpm = 60000 / (avg * 24);
          if (bpm >= 30 && bpm <= 300) {
            S.clockBpm = Math.round(bpm * 100) / 100;
            if (S.pulseCount > 24 && S.slaveReady) {
              const nb = Math.round(S.clockBpm * 10) / 10;
              if (Math.abs(nb - store.project.bpm) > 0.05) {
                store.project.bpm = nb;
                store.changed('transport');
              }
            }
            if (S.pulseCount >= 24) S.slaveReady = true;
          }
        }
      }
      S.lastClockAt = now;
      store.emit('ext-midi', extStatus());
    }
    return true;
  }
  if (st === 0xFA || st === 0xFB) {
    if (S.clockMode === 'slave') {
      S.pulseCount = 0; S.intervals = []; S.lastClockAt = 0;
      engine.play(0).catch(() => {});
      store.emit('ext-midi', extStatus());
    }
    return true;
  }
  if (st === 0xFC) {
    if (S.clockMode === 'slave') engine.stop();
    return true;
  }
  if (st === 0xF2) {   // song position pointer
    if (S.clockMode === 'slave') {
      const beats = ((data[1] | (data[2] << 7)) / 24) * 0.25 * store.project.sigNum;
      engine.seek(beats * 60 / store.project.bpm);
    }
    return true;
  }
  if (S.surface !== 'off') {
    const action = parseSurfaceMessage(data, S.surface);
    if (action) { applySurfaceAction(action); return true; }
  }
  return false;
}

// 讀取 Mackie Control／HUI 的按鍵、推桿與旋鈕
export function parseSurfaceMessage(data, mode = S.surface) {
  const st = data[0], a = data[1], b = data[2];
  const type = st & 0xf0, ch = st & 0x0f;
  if (type === 0xb0 && a === 0x0f && b === 0x00) return null;
  if (mode === 'mackie') {
    if (type === 0x90 && b > 0) {
      const map = { 0x5e: { type: 'transport', action: 'play' }, 0x5d: { type: 'transport', action: 'stop' }, 0x5f: { type: 'transport', action: 'record' }, 0x5b: { type: 'transport', action: 'rewind' }, 0x5c: { type: 'transport', action: 'forward' }, 0x56: { type: 'transport', action: 'cycle' } };
      if (map[a]) return map[a];
      if (a >= 0x10 && a <= 0x17) return { type: 'track', index: a - 0x10, action: 'mute' };
      if (a >= 0x08 && a <= 0x0f) return { type: 'track', index: a - 0x08, action: 'solo' };
      if (a >= 0x00 && a <= 0x07) return { type: 'track', index: a, action: 'arm' };
    }
    if (type === 0xe0) {
      const val = (a & 0x7f) | ((b & 0x7f) << 7);
      if (ch === 8) return { type: 'master', action: 'fader', value: val };
      if (ch < 8) return { type: 'track', index: ch, action: 'fader', value: val };
    }
    if (type === 0xb0 && a >= 0x10 && a <= 0x17 && ch === 0) return { type: 'track', index: a - 0x10, action: 'pan', value: b };
    if (type === 0xb0 && a >= 0x00 && a <= 0x07 && ch === 0) return { type: 'track', index: a, action: 'send', value: b };
  } else if (mode === 'hui') {
    if (type === 0x90 && b > 0) {
      const map = { 0x0f: { type: 'transport', action: 'play' }, 0x0c: { type: 'transport', action: 'stop' }, 0x0d: { type: 'transport', action: 'record' }, 0x0b: { type: 'transport', action: 'rewind' }, 0x0e: { type: 'transport', action: 'forward' } };
      if (map[a]) return map[a];
      if (a >= 0x10 && a <= 0x17) return { type: 'track', index: a - 0x10, action: 'mute' };
      if (a >= 0x18 && a <= 0x1f) return { type: 'track', index: a - 0x18, action: 'solo' };
      if (a >= 0x20 && a <= 0x27) return { type: 'track', index: a - 0x20, action: 'arm' };
    }
    if (type === 0xe0) {
      const val = (a & 0x7f) | ((b & 0x7f) << 7);
      if (ch === 8) return { type: 'master', action: 'fader', value: val };
      if (ch < 8) return { type: 'track', index: ch, action: 'fader', value: val };
    }
    if (type === 0xb0 && a >= 0x00 && a <= 0x07) return { type: 'track', index: a, action: 'pan', value: (b - 64) / 64 };
  }
  return null;
}

const tracksForSurface = () => store.project.tracks.filter(t => t.kind !== 'folder' && t.kind !== 'text' && t.kind !== 'sub');

export function applySurfaceAction(action) {
  if (!action) return false;
  if (action.type === 'transport') {
    switch (action.action) {
      case 'play': if (!engine.playing) engine.play().catch(() => {}); break;
      case 'stop': engine.stop(); break;
      case 'record': store.emit('toggle-rec', {}); break;
      case 'rewind': engine.seek(Math.max(0, engine.currentTime() - (60 / store.project.bpm) * store.project.sigNum)); break;
      case 'forward': engine.seek(engine.currentTime() + (60 / store.project.bpm) * store.project.sigNum); break;
      case 'cycle': store.project.loop.on = !store.project.loop.on; store.changed('transport'); break;
    }
    sendSurfaceFeedback();
    return true;
  }
  if (action.type === 'master') {
    if (action.action === 'fader') { store.project.masterDb = fader14ToDb(action.value); store.changed('mix'); }
    return true;
  }
  if (action.type === 'track') {
    const t = tracksForSurface()[action.index];
    if (!t) return false;
    if (action.action === 'fader') { t.volumeDb = fader14ToDb(action.value); store.changed('mix'); }
    else if (action.action === 'pan') { t.pan = action.value > 1 ? (action.value - 64) / 64 : action.value; t.pan = clamp(t.pan, -1, 1); store.changed('mix'); }
    else if (action.action === 'send') { t.sends[0] = Math.round((-60 + (action.value / 127) * 66) * 2) / 2; store.changed('mix'); }
    else if (action.action === 'mute') { t.mute = !t.mute; store.changed('mix'); }
    else if (action.action === 'solo') { t.solo = !t.solo; store.changed('mix'); }
    else if (action.action === 'arm') { t.arm = !t.arm; store.changed('mix'); }
    sendSurfaceFeedback();
    return true;
  }
  return false;
}

export function sendSurfaceFeedback() {
  if (!S.enabled || S.surface === 'off') return false;
  const out = activeOutput();
  if (!out) return false;
  const send1 = bytes => { try { out.send(Array.from(bytes)); return true; } catch (_) { return false; } };
  let ok = false;
  const tracks = tracksForSurface().slice(0, 8);
  tracks.forEach((t, i) => {
    if (S.surface === 'mackie') {
      ok = send1([0x90, 0x10 + i, t.mute ? 127 : 0]) || ok;
      ok = send1([0x90, 0x08 + i, t.solo ? 127 : 0]) || ok;
      ok = send1([0x90, 0x00 + i, t.arm ? 127 : 0]) || ok;
    } else {
      ok = send1([0x90, 0x10 + i, t.mute ? 127 : 0]) || ok;
      ok = send1([0x90, 0x18 + i, t.solo ? 127 : 0]) || ok;
      ok = send1([0x90, 0x20 + i, t.arm ? 127 : 0]) || ok;
    }
    // 推桿位置回饋（14-bit pitch bend；ch0–7 軌道、ch8 Master）
    const v = dbToFader14(t.volumeDb);
    ok = send1([0xE0 | i, v & 0x7f, (v >> 7) & 0x7f]) || ok;
  });
  const mv = dbToFader14(store.project.masterDb ?? 0);
  ok = send1([0xE8, mv & 0x7f, (mv >> 7) & 0x7f]) || ok;
  // LCD：Mackie Control 的 universal device query／文字顯示（sysex 權限被拒時就略過）
  try {
    if (S.surface === 'mackie') {
      const txt = (store.project.name || 'Untitled').slice(0, 55).padEnd(55, ' ');
      const bytes = [0xF0, 0x00, 0x00, 0x66, 0x14, 0x12, ...Array.from(txt).map(c => c.charCodeAt(0) & 0x7f), 0xF7];
      send1(bytes);
      ok = true;
    }
  } catch (_) { /* noop */ }
  return ok;
}

// ---------------- 裝置管理 ----------------
export async function refreshExtMidi() {
  if (!navigator.requestMIDIAccess) return { supported: false, outputs: [] };
  try {
    S.access = await navigator.requestMIDIAccess({ sysex: true });
  } catch (_) {
    try { S.access = await navigator.requestMIDIAccess({ sysex: false }); }
    catch (e) { return { supported: true, denied: true, error: e.message, outputs: [] }; }
  }
  const bind = () => { S.outputs = [...S.access.outputs.values()]; store.emit('ext-midi', extStatus()); };
  S.access.onstatechange = bind;
  bind();
  return { supported: true, outputs: S.outputs.map(o => ({ id: o.id, name: o.name })) };
}

export function extStatus() {
  return {
    enabled: S.enabled, clockMode: S.clockMode, surface: S.surface,
    clockBpm: S.clockBpm, pulses: S.pulseCount,
    output: activeOutput()?.name || '', outputs: S.outputs.length,
  };
}

export function setupExtMidi() {
  // 不主動要求 MIDI 權限（避免一開頁就跳權限）；第一次打開外部 MIDI 面板時才向瀏覽器要裝置
  setRawInputActive(S.enabled);
  // 掛在既有 MIDI 輸入處理之前，即時時鐘與控制介面先吃掉
  addInputHook({ message: data => handleExtMessage(data) });
  if (!S.transportHooked) {
    S.transportHooked = true;
    store.on('transport', ({ playing }) => {
      if (S.clockMode === 'master' && S.enabled) {
        if (playing) {
          const pos = engine.startPos ?? engine.position ?? 0;
          if (pos > 0.01) { sendSongPosition(pos); send([0xFB]); }
          else send([0xFA]);
          startClockOut();
        }
        else { send([0xFC]); stopClockOut(); }
      }
      sendSurfaceFeedback();
    });
    store.on('ext-midi', () => { /* 面板可監聽 */ });
  }
}

export function openExtMidiPanel() {
  let panel = document.getElementById('extMidiPanel');
  if (panel) { panel.remove(); return; }
  panel = document.createElement('div');
  panel.id = 'extMidiPanel';
  panel.className = 'ext-panel';
  panel.innerHTML = `
    <div class="ext-head"><b>外部 MIDI：時鐘同步與控制介面</b><button class="tbtn ghost ext-x">✕</button></div>
    <div class="ext-body">
      <label class="ext-row"><input type="checkbox" name="enabled" ${S.enabled ? 'checked' : ''}> 啟用外部 MIDI 功能</label>
      <label class="ext-row"><span>時鐘同步</span><select name="clock">
        <option value="off">關閉（本機時鐘）</option>
        <option value="master">Master：送出 MIDI Clock（24 ppq）</option>
        <option value="slave">Slave：跟隨外部 MIDI Clock／Start／Stop</option>
      </select></label>
      <label class="ext-row"><span>控制介面</span><select name="surface">
        <option value="off">關閉</option>
        <option value="mackie">Mackie Control（傳輸、8 軌推桿、Mute／Solo／Arm）</option>
        <option value="hui">HUI（傳輸、8 軌推桿、Mute／Solo／Arm）</option>
      </select></label>
      <label class="ext-row"><span>MIDI 輸出埠</span><select name="out"><option value="">（自動選第一個）</option></select></label>
      <div class="ext-row"><button class="tbtn ghost ext-refresh">重新整理 MIDI 裝置</button><button class="tbtn ghost ext-test">送出測試 Note</button></div>
      <p class="ext-status"></p>
      <p class="ext-note">Mackie Control／HUI 走一般 MIDI 按鍵與 14-bit 推桿訊息；LCD 文字使用 Mackie sysex（若瀏覽器拒絕 sysex 仍可用按鍵與推桿）。外部時鐘 Slave 模式會在收到 24 個脈衝後套用估測 BPM，Start／Continue／Stop 控制播放。</p>
    </div>`;
  document.body.appendChild(panel);
  const q = s => panel.querySelector(s);
  q('[name=enabled]').checked = S.enabled;
  q('[name=clock]').value = S.clockMode;
  q('[name=surface]').value = S.surface;
  const fill = () => {
    const sel = q('[name=out]');
    sel.innerHTML = '<option value="">（自動選第一個）</option>' + S.outputs.map(o => `<option value="${o.id}">${String(o.name || o.id).replace(/[<>&]/g, '')}</option>`).join('');
    sel.value = S.outputs.some(o => o.id === S.outputId) ? S.outputId : '';
    const st = extStatus();
    q('.ext-status').textContent = `狀態：${st.enabled ? '啟用' : '停用'}・時鐘 ${st.clockMode}${st.clockBpm ? `（${st.clockBpm} BPM／${st.pulses} 脈衝）` : ''}・控制介面 ${st.surface}・輸出 ${st.output || '未選擇'}`;
  };
  const show = () => {
    q('[name=enabled]').onchange = e => { setExtEnabled(e.target.checked); fill(); };
    q('[name=clock]').onchange = e => { setClockMode(e.target.value); fill(); };
    q('[name=surface]').onchange = e => { setSurface(e.target.value); fill(); };
    q('[name=out]').onchange = e => { setOutputId(e.target.value); fill(); };
    q('.ext-refresh').onclick = async () => { await refreshExtMidi().catch(() => {}); fill(); toast('已重新整理外部 MIDI 裝置'); };
    q('.ext-test').onclick = () => { const ok = send([0x90, 60, 100]) && send([0x80, 60, 0]); toast(ok ? '已送出測試 Note（C4）' : '沒有可用的 MIDI 輸出埠', ok ? 'info' : 'warn'); };
    fill();
  };
  q('.ext-x').onclick = () => panel.remove();
  fill(); show();
  refreshExtMidi().then(fill).catch(() => {});
}
