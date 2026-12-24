// 效能監控面板：取樣率、延遲、軌道／效果器數、活躍發聲數、畫面更新時間與記憶體估算。
import { store } from './state.js';
import { engine } from './engine.js';
import { t as tr, isZh } from './i18n.js';

let panel = null, raf = 0, lastT = 0, frameAvg = 16.7, frames = 0;

function snapshot() {
  const c = engine.ctx;
  const sr = c?.sampleRate ?? 0;
  const base = c?.baseLatency ?? 0, out = c?.outputLatency ?? 0;
  let fx = 0, midi = 0, audio = 0, video = 0;
  for (const t of store.project.tracks) {
    fx += (t.inserts || []).filter(d => d.on).length;
    if (t.kind === 'midi') midi++; else if (t.kind === 'audio') audio++; else if (t.kind === 'video') video++;
  }
  for (const b of store.project.buses || []) fx += (b.inserts || []).filter(d => d.on).length;
  fx += (store.project.masterInserts || []).filter(d => d.on).length;
  const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
  return {
    state: c ? c.state : 'not started', sr, latencyMs: Math.round((base + out) * 1000 * 10) / 10,
    tracks: store.project.tracks.length, audio, midi, video,
    strips: engine.strips?.size ?? 0, voices: engine.voices?.size ?? 0, live: engine.live?.size ?? 0,
    fx, buses: (store.project.buses || []).length, frameMs: frameAvg, mem,
    playing: !!engine.playing, recording: false,
  };
}

function render() {
  if (!panel) return;
  const s = snapshot();
  const en = !isZh();
  const rows = [
    [tr('音訊狀態'), s.state], [tr('取樣率'), s.sr ? `${(s.sr / 1000).toFixed(1)} kHz` : '—'],
    [tr('輸出延遲'), `${s.latencyMs} ms`],
    [tr('軌道'), en ? `${s.tracks} (audio ${s.audio} · MIDI ${s.midi} · video ${s.video})` : `${s.tracks}（音訊 ${s.audio}・MIDI ${s.midi}・影像 ${s.video}）`],
    [tr('已建立 strip'), String(s.strips)],
    [tr('效果器（啟用）'), en ? `${s.fx} on · ${s.buses} buses` : `${s.fx} 個・${s.buses} 條 Bus`],
    [tr('活躍發聲'), en ? `${s.voices} scheduled · ${s.live} live` : `${s.voices} 排程・${s.live} 即時`],
    [tr('畫面更新'), en ? `${s.frameMs.toFixed(1)} ms/frame (~${(1000 / Math.max(1, s.frameMs)).toFixed(0)} fps)` : `${s.frameMs.toFixed(1)} ms／幀（約 ${(1000 / Math.max(1, s.frameMs)).toFixed(0)} fps）`],
    ...(s.mem != null ? [[tr('JS 記憶體'), `${s.mem} MB`]] : []),
  ];
  panel.querySelector('.perf-grid').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  const warn = s.frameMs > 28 || s.voices > 48;
  panel.querySelector('.perf-warn').textContent = warn ? tr('⚠ 即時負載偏高：可凍結軌道、減少同時發聲或關閉部分效果器。') : tr('目前即時負載正常。');
}

function tick(t) {
  if (!panel) return;
  if (lastT) frameAvg = frameAvg * 0.9 + Math.min(200, t - lastT) * 0.1;
  lastT = t;
  if (++frames % 10 === 0) render();
  raf = requestAnimationFrame(tick);
}

export function closePerfPanel() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0; lastT = 0; frames = 0;
  if (panel) { panel.remove(); panel = null; }
}

export function openPerfPanel() {
  if (panel) { closePerfPanel(); return; }
  panel = document.createElement('div');
  panel.className = 'ext-panel perf-panel';
  panel.id = 'perfPanel';
  panel.innerHTML = `<div class="ext-head"><b>${tr('效能監控')}</b><button class="tbtn ghost perf-x">✕</button></div>
    <div class="ext-body">
      <div class="perf-grid"></div>
      <p class="perf-warn note"></p>
      <div class="ext-row"><button class="tbtn ghost perf-reset">${tr('恢復預設建議')}</button><span class="note">${tr('高負載時建議：凍結已完成軌道、關閉未使用效果器、減少同時發聲。')}</span></div>
    </div>`;
  document.body.appendChild(panel);
  panel.querySelector('.perf-x').onclick = closePerfPanel;
  panel.querySelector('.perf-reset').onclick = () => { frameAvg = 16.7; render(); };
  render();
  raf = requestAnimationFrame(tick);
}
