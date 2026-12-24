// 軌道資料夾（VCA）、任意 Bus 路由與 Bus 管理。
// 資料夾軌 kind='folder'：不發聲，推桿／靜音／獨奏套用到子軌道（engine 的 trackGainDb／audible）。
import { store, newTrack, MAX_TRACKS } from './state.js';
import { toast } from './util.js';

export function isDescendant(project, candidateId, ancestorId) {
  let cur = project.tracks.find(t => t.id === candidateId);
  const seen = new Set();
  while (cur && cur.parentId && !seen.has(cur.parentId)) {
    if (cur.parentId === ancestorId) return true;
    seen.add(cur.parentId);
    cur = project.tracks.find(t => t.id === cur.parentId);
  }
  return false;
}

export function addFolder() {
  if (store.project.tracks.length >= MAX_TRACKS) { toast(`最多 ${MAX_TRACKS} 軌`, 'warn'); return null; }
  store.checkpoint('新增資料夾');
  const t = newTrack(store.project.tracks.length, 'folder');
  t.name = `資料夾 ${store.project.tracks.filter(x => x.kind === 'folder').length + 1}`;
  store.project.tracks.push(t);
  store.selection.trackId = t.id;
  store.changed('structure');
  store.emit('select', {});
  return t;
}

export function assignFolder(trackId, folderId) {
  const p = store.project;
  const t = p.tracks.find(x => x.id === trackId);
  if (!t) return false;
  if (folderId) {
    const f = p.tracks.find(x => x.id === folderId);
    if (!f || f.kind !== 'folder' || f.id === t.id || isDescendant(p, folderId, t.id)) {
      toast('不能把自己或子資料夾放進自己', 'warn');
      return false;
    }
  }
  store.checkpoint('變更軌道資料夾');
  t.parentId = folderId || null;
  store.changed('structure');
  return true;
}

export function toggleCollapse(folderId) {
  const f = store.project.tracks.find(t => t.id === folderId && t.kind === 'folder');
  if (!f) return;
  f.collapsed = !f.collapsed;
  store.changed('structure');
}

export function addBus(name) {
  const p = store.project;
  if (p.buses.length >= 16) { toast('最多 16 條 Bus', 'warn'); return null; }
  store.checkpoint('新增 Bus');
  let n = p.buses.length;
  const letter = n < 26 ? String.fromCharCode(65 + n) : String(n + 1);
  const b = { name: name || `Bus ${letter}`, volumeDb: 0, mute: false, inserts: [] };
  p.buses.push(b);
  for (const t of p.tracks) {
    if (!Array.isArray(t.sends)) t.sends = [];
    while (t.sends.length < p.buses.length) t.sends.push(-60);
  }
  store.changed('structure');
  return b;
}

export function removeBus(index) {
  const p = store.project;
  if (p.buses.length <= 1) { toast('至少要保留一條 Bus', 'warn'); return false; }
  if (index < 0 || index >= p.buses.length) return false;
  store.checkpoint('刪除 Bus');
  p.buses.splice(index, 1);
  for (const t of p.tracks) {
    if (Array.isArray(t.sends)) t.sends.splice(index, 1);
    if (t.outBus === index) t.outBus = null;
    else if (typeof t.outBus === 'number' && t.outBus > index) t.outBus -= 1;
  }
  store.changed('structure');
  return true;
}

export function setOutBus(trackId, busIndex) {
  const t = store.track(trackId);
  if (!t) return;
  store.checkpoint('變更輸出路由');
  t.outBus = (busIndex === null || busIndex === '' || busIndex === 'master') ? null : Number(busIndex);
  store.changed('structure');
  toast(t.outBus == null ? `${t.name} → Master` : `${t.name} → ${store.project.buses[t.outBus]?.name || 'Bus'}`);
}

export function routingSection(t) {
  const p = store.project;
  const sec = document.createElement('div');
  sec.className = 'sec routing-sec';
  if (t.kind === 'folder') {
    sec.innerHTML = `<h4 style="margin-top:0">資料夾／VCA</h4>
      <div class="row"><span>子軌道</span><span>${p.tracks.filter(x => x.parentId === t.id).length} 條</span></div>
      <div class="row"><span>狀態</span><span>推桿、M／S 會套用到所有子軌道</span></div>
      <div class="row"><button class="tbtn" data-a="collapse" style="width:100%;height:24px">${t.collapsed ? '展開子軌道' : '收合子軌道'}</button></div>
      <p class="note">資料夾軌本身不發聲，音量推桿等於 VCA 群組推桿；子軌道可在下方選單改放進哪個資料夾。</p>`;
    sec.querySelector('[data-a=collapse]').onclick = () => { toggleCollapse(t.id); };
  } else if (t.kind !== 'text' && t.kind !== 'sub' && t.kind !== 'video') {
    const folders = p.tracks.filter(x => x.kind === 'folder' && x.id !== t.id && !isDescendant(p, x.id, t.id));
    sec.innerHTML = `<h4 style="margin-top:0">路由（資料夾／VCA／Bus）</h4>
      <div class="row"><span>所屬資料夾</span><select class="rt-folder"><option value="">（主層）</option>${folders.map(f => `<option value="${f.id}">${f.name.replace(/[<>&]/g, '')}</option>`).join('')}</select></div>
      <div class="row"><span>輸出到</span><select class="rt-bus"><option value="master">Master（主輸出）</option>${p.buses.map((b, i) => `<option value="${i}">${b.name.replace(/[<>&]/g, '')}</option>`).join('')}</select></div>
      <div class="row"><button class="tbtn ghost" data-a="newbus" style="width:100%;height:24px">＋ 新增 Bus</button><button class="tbtn ghost" data-a="newfolder" style="width:100%;height:24px">＋ 新增資料夾</button></div>
      <p class="note">輸出到 Bus 時，聲音會先經過那條 Bus 的效果器再到 Master；Send 仍可另外送到其他 Bus。</p>`;
    const fs = sec.querySelector('.rt-folder');
    fs.value = t.parentId || '';
    fs.addEventListener('keydown', e => e.stopPropagation());
    fs.onchange = () => assignFolder(t.id, fs.value || null);
    const bs = sec.querySelector('.rt-bus');
    bs.value = t.outBus == null ? 'master' : String(t.outBus);
    bs.addEventListener('keydown', e => e.stopPropagation());
    bs.onchange = () => setOutBus(t.id, bs.value === 'master' ? null : Number(bs.value));
    sec.querySelector('[data-a=newbus]').onclick = () => { addBus(); };
    sec.querySelector('[data-a=newfolder]').onclick = () => { const f = addFolder(); if (f) assignFolder(t.id, f.id); };
  } else {
    sec.innerHTML = `<h4 style="margin-top:0">路由</h4><p class="note">這一軌沒有音訊輸出。</p>`;
  }
  return sec;
}

export function setupRoutingUi() {
  const corner = document.querySelector('.corner');
  if (corner && !document.getElementById('btnAddFolder')) {
    const btn = document.createElement('button');
    btn.className = 'tbtn'; btn.id = 'btnAddFolder'; btn.title = '新增資料夾（VCA 群組）';
    btn.textContent = '＋ 資料夾';
    btn.onclick = () => addFolder();
    corner.insertBefore(btn, document.getElementById('btnAddVisual'));
  }
  const bar = document.getElementById('mixerBar');
  if (bar && !document.getElementById('btnAddBus')) {
    const sep = document.createElement('span'); sep.className = 'mb-sep';
    const btn = document.createElement('button');
    btn.className = 'tbtn ghost'; btn.id = 'btnAddBus'; btn.title = '新增一條 Bus（可讓軌道直接輸出到它）';
    btn.textContent = '＋ Bus';
    btn.onclick = () => addBus();
    bar.appendChild(sep); bar.appendChild(btn);
  }
}
