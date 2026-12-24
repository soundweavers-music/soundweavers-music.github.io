// 速度地圖面板：在指定小節加入／修改／刪除速度變化，並顯示換算後的秒數。
import { store } from './state.js';
import { engine } from './engine.js';
import { toast } from './util.js';
import {
  tempoMapOf, beatToSec, secToBeat, setTempoChange, removeTempoChange, clearTempoMap, hasTempoMap,
} from './tempo.js';

let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

function barOfBeat(project, beat) {
  const sig = project.sigNum || 4;
  return Math.floor(beat / sig + 1e-9) + 1;
}

export function tempoChangeRows(project) {
  const sig = project?.sigNum || 4;
  return tempoMapOf(project).map((e, i) => ({
    ...e, index: i, bar: Math.floor(e.beat / sig + 1e-9) + 1,
    beatInBar: Math.round((e.beat - Math.floor(e.beat / sig + 1e-9) * sig) * 100) / 100,
    sec: Math.round(beatToSec(project, e.beat) * 1000) / 1000,
    isBase: i === 0,
  }));
}

export function openTempoPanel() {
  if (panel) { closePanel(); return; }
  panel = document.createElement('div');
  panel.id = 'tempoPanel';
  panel.className = 'ext-panel tempo-panel';
  panel.innerHTML = `<div class="ext-head"><b>速度地圖（Tempo Map）</b><button class="tbtn ghost tp-x">✕</button></div>
    <div class="ext-body">
      <div class="tp-list"></div>
      <div class="ext-row tp-add-row">
        <span>小節</span><input type="number" class="tp-bar" min="2" max="9999" value="5" style="width:64px">
        <span>BPM</span><input type="number" class="tp-bpm" min="30" max="300" step="0.1" value="120" style="width:72px">
        <button class="tbtn primary tp-add">加入速度變化</button>
      </div>
      <div class="ext-row"><button class="tbtn ghost tp-clear">清除所有速度變化（回到單一速度）</button><button class="tbtn ghost tp-close">關閉</button></div>
      <p class="note">速度變化從指定小節的第一拍開始生效；MIDI 片段以拍儲存，會依速度地圖換算時間，音訊片段固定在原本的秒數位置。節拍器、小節尺規、播放與離線輸出都會套用。設成與前一段相同速度會自動移除該段。</p>
    </div>`;
  document.body.appendChild(panel);
  const q = s => panel.querySelector(s);
  q('.tp-x').onclick = closePanel;
  q('.tp-close').onclick = closePanel;
  const render = () => {
    const p = store.project;
    const rows = tempoChangeRows(p);
    q('.tp-list').innerHTML = rows.map(r => `<div class="tp-row" data-beat="${r.beat}">
        <span><b>第 ${r.bar} 小節${r.beatInBar ? `（第 ${r.beatInBar + 1} 拍）` : ''}</b>
          <small>${r.isBase ? '起始速度' : `自 ${r.sec.toFixed(3)} 秒起`}・拍 ${r.beat.toFixed(2)}</small></span>
        <input type="number" class="tp-edit" min="30" max="300" step="0.1" value="${r.bpm}" style="width:72px">
        <button class="tbtn ghost tp-del" ${r.isBase ? 'disabled' : ''} title="${r.isBase ? '起始速度請用上方工具列 BPM 修改' : '刪除這段速度變化'}">✕</button>
      </div>`).join('');
    q('.tp-list').querySelectorAll('.tp-row').forEach(row => {
      const beat = Number(row.dataset.beat);
      const inp = row.querySelector('.tp-edit');
      inp.addEventListener('keydown', e => e.stopPropagation());
      inp.onchange = () => {
        const v = Math.max(30, Math.min(300, Number(inp.value) || 120));
        store.checkpoint('修改速度變化');
        setTempoChange(store.project, beat, v);
        store.changed('structure');
        toast(`第 ${barOfBeat(store.project, beat)} 小節速度改為 ${v} BPM`);
        render();
      };
      row.querySelector('.tp-del').onclick = () => {
        if (beat <= 0) return;
        store.checkpoint('刪除速度變化');
        removeTempoChange(store.project, beat);
        store.changed('structure');
        toast('已刪除速度變化');
        render();
      };
    });
    const p2 = store.project;
    q('.tp-bar').max = String(Math.max(2, Math.ceil(secToBeat(p2, Math.max(8, store.projectEnd())) / (p2.sigNum || 4)) + 4));
  };
  q('.tp-bar').addEventListener('keydown', e => e.stopPropagation());
  q('.tp-bpm').addEventListener('keydown', e => e.stopPropagation());
  q('.tp-bpm').value = String(store.project.bpm);
  q('.tp-add').onclick = () => {
    const p = store.project, sig = p.sigNum || 4;
    const bar = Math.max(1, Math.floor(Number(q('.tp-bar').value) || 1));
    const bpm = Math.max(30, Math.min(300, Number(q('.tp-bpm').value) || p.bpm));
    const beat = (bar - 1) * sig;
    store.checkpoint('加入速度變化');
    setTempoChange(p, beat, bpm);
    store.changed('structure');
    toast(`第 ${bar} 小節速度設為 ${bpm} BPM`);
    render();
  };
  q('.tp-clear').onclick = () => {
    if (!hasTempoMap(store.project)) { toast('目前只有單一速度'); return; }
    store.checkpoint('清除速度地圖');
    clearTempoMap(store.project);
    store.changed('structure');
    toast('已回到單一速度');
    render();
  };
  render();
  panel.style.left = Math.max(8, Math.min(innerWidth - 420, innerWidth / 2 - 210)) + 'px';
  panel.style.top = '90px';
  // 標題列拖曳
  const head = q('.ext-head');
  let drag = null;
  head.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    drag = { x: e.clientX, y: e.clientY, l: parseFloat(panel.style.left) || 0, t: parseFloat(panel.style.top) || 0 };
    head.setPointerCapture?.(e.pointerId);
  });
  head.addEventListener('pointermove', e => {
    if (!drag) return;
    panel.style.left = Math.max(0, drag.l + e.clientX - drag.x) + 'px';
    panel.style.top = Math.max(0, drag.t + e.clientY - drag.y) + 'px';
  });
  head.addEventListener('pointerup', () => { drag = null; });
}
