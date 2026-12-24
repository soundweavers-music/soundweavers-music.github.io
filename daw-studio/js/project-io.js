// 專案存讀：
//  - 專案檔 .zyproj = zip（project.json + audio/<bufferId>.wav），完全在本機
//  - Chrome/Edge 用 File System Access 直接覆寫同一個檔案；其他瀏覽器改成下載
//  - IndexedDB 自動暫存，關掉分頁再開可以還原
import { store, migrateProject } from './state.js';
import { engine } from './engine.js';
import { encodeWav, computePeaks, downloadBlob, toast, uid } from './util.js';
import { getMedia, putMedia } from './media-store.js';
import { t as tr, isZh } from './i18n.js';

const EXT = '.zyproj';
let fileHandle = null;

export const canSaveInPlace = () => 'showSaveFilePicker' in window;

async function packProject() {
  const zip = new window.JSZip();
  const used = store.usedBufferIds();
  const audio = {};
  for (const id of used) {
    const buf = store.buffers.get(id);
    if (!buf) continue;
    zip.file(`audio/${id}.wav`, encodeWav(buf, 32));   // 32-bit float，無損
    audio[id] = { name: store.bufferMeta.get(id)?.name || id };
  }
  // 影片素材：直接放原始檔（不壓縮），換一台電腦開專案也還在
  const video = {};
  for (const id of store.usedMediaIds()) {
    const rec = await getMedia(id);
    if (!rec?.blob) continue;
    zip.file(`video/${id}`, rec.blob, { binary: true });
    video[id] = { name: rec.name, type: rec.type };
  }
  const doc = { app: 'zhiyin-daw', ...store.project, audio, video };
  zip.file('project.json', JSON.stringify(doc, null, 1));
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}

export async function saveProject(saveAs = false) {
  toast('正在儲存…');
  const blob = await packProject();
  const fname = (store.project.name || '專案').replace(/[\\/:*?"<>|]/g, '_') + EXT;
  if (canSaveInPlace()) {
    try {
      if (!fileHandle || saveAs) {
        fileHandle = await window.showSaveFilePicker({
          suggestedName: fname,
          types: [{ description: '織音專案', accept: { 'application/zip': [EXT] } }],
        });
      }
      const w = await fileHandle.createWritable();
      await w.write(blob); await w.close();
      store.dirty = false;
      rememberRecentProject();
      toast(`已存到你的電腦：${fileHandle.name}`);
      store.emit('saved', {});
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
      console.warn(e);
    }
  }
  downloadBlob(blob, fname);
  store.dirty = false;
  rememberRecentProject();
  toast('已下載專案檔');
  store.emit('saved', {});
}

// 自動存檔：使用者按過一次「儲存」（有 fileHandle）之後，改動停手幾秒就寫回同一個檔案。
// 沒有 fileHandle（還沒存過、或瀏覽器不支援）就什麼都不做——IndexedDB 暫存本來就會接手。
export async function autoSave() {
  if (!fileHandle || !store.dirty || store.saving) return;
  store.saving = true;
  try {
    const blob = await packProject();
    const w = await fileHandle.createWritable();
    await w.write(blob); await w.close();
    store.dirty = false;
    store.emit('autosaved', {});
  } catch (e) {
    console.warn('自動存檔失敗', e);       // 權限被收回、檔案被搬走…下一次改動會再試
  } finally {
    store.saving = false;
  }
}

async function decodeWav(ctx, arrayBuf) {
  return ctx.decodeAudioData(arrayBuf);
}

export async function openProjectFile(file, handle = null) {
  const ctx = await engine.ensure();
  const zip = await window.JSZip.loadAsync(file);
  const pj = zip.file('project.json');
  if (!pj) throw new Error('不是織音專案檔（找不到 project.json）');
  const doc = JSON.parse(await pj.async('string'));
  const buffers = new Map(), meta = new Map();
  for (const [id, info] of Object.entries(doc.audio || {})) {
    const f = zip.file(`audio/${id}.wav`);
    if (!f) continue;
    const buf = await decodeWav(ctx, await f.async('arraybuffer'));
    buffers.set(id, buf);
    meta.set(id, { name: info.name, peaks: computePeaks(buf) });
  }
  // 影片素材放回本機 IndexedDB（專案檔本身只記 id）
  for (const [id, info] of Object.entries(doc.video || {})) {
    const f = zip.file(`video/${id}`);
    if (!f) continue;
    const blob = await f.async('blob');
    await putMedia(id, { name: info.name || id, type: info.type || 'video/mp4', blob });
  }
  delete doc.audio; delete doc.video; delete doc.app;
  migrateProject(doc);
  engine.stop(); engine.seek(0);
  store.replaceProject(doc, buffers, meta);
  fileHandle = handle;
  rememberRecentProject();
  toast(`已開啟：${doc.name}`);
  await applyEmbeddedArrangement(doc);
}

// 轉譜工具（「送到編曲工具」）匯出的專案會帶 project.arrange：
// 開起來就照那個型態把伴奏編好（鼓、貝斯、鋼琴、吉他、弦樂、琶音、主旋律），
// 之後存檔就是專案的一部分，不用再手動按一次「② 一鍵編曲」。
export async function applyEmbeddedArrangement(doc) {
  const opt = doc && doc.arrange;
  const proj = store.project;
  if (proj) delete proj.arrange;                       // 只套用一次
  if (!opt || !proj || !Array.isArray(proj.chords) || !proj.chords.length) return 0;
  try {
    const ai = await import('./ai-arrange.js');
    const range = ai.chordRange();
    if (!range) return 0;
    const plan = ai.planFromSections() || ai.planWithBars(ai.autoPlan(range, {}), opt.styleId);
    const res = ai.generate({
      styleId: opt.styleId, plan,
      variation: opt.variation == null ? 0.5 : opt.variation,
      seed: opt.seed || 7, parts: opt.parts, level: opt.level == null ? 0.8 : opt.level,
    });
    if (!res || !res.clips || !Object.keys(res.clips).length) return 0;
    const n = ai.applyArrangement(res, { seed: opt.seed || 7, styleId: opt.styleId, styleName: opt.styleName || '' });
    store.dirty = true;
    toast(`已照「${String(opt.styleName || '智慧編曲').replace(/（.*$/, '')}」編好伴奏：${res.bars} 小節、${n} 個音（在「伴奏-」各軌）`);
    return n;
  } catch (e) {
    console.warn('自動編曲失敗', e);
    return 0;
  }
}

export async function pickAndOpenProject() {
  if ('showOpenFilePicker' in window) {
    try {
      const [h] = await window.showOpenFilePicker({
        types: [{ description: '織音專案', accept: { 'application/zip': [EXT, '.zip'] } }],
      });
      await openProjectFile(await h.getFile(), h);
      return;
    } catch (e) { if (e.name === 'AbortError') return; throw e; }
  }
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = `${EXT},.zip`;
  inp.onchange = () => inp.files[0] && openProjectFile(inp.files[0]).catch(err => toast(err.message, 'error'));
  inp.click();
}

export function resetHandle() { fileHandle = null; }

// ---------- IndexedDB 自動暫存 ----------
const DB = 'zhiyin-daw', VER = 1;
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('buffers')) db.createObjectStore('buffers');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const tx = (db, names, mode, fn) => new Promise((res, rej) => {
  const t = db.transaction(names, mode);
  const out = fn(t);
  t.oncomplete = () => res(out);
  t.onerror = () => rej(t.error);
  t.onabort = () => rej(t.error);
});
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

const savedBufferIds = new Set();

export async function autosave() {
  try {
    const db = await idb();
    const used = store.usedBufferIds();
    // 先寫新出現的音訊，再寫專案，再清掉沒用到的
    for (const id of used) {
      if (savedBufferIds.has(id)) continue;
      const b = store.buffers.get(id);
      if (!b) continue;
      const chans = [];
      for (let c = 0; c < b.numberOfChannels; c++) chans.push(b.getChannelData(c).slice());
      await tx(db, ['buffers'], 'readwrite', t => t.objectStore('buffers').put(
        { sr: b.sampleRate, chans, name: store.bufferMeta.get(id)?.name }, id));
      savedBufferIds.add(id);
    }
    const now = Date.now();
    await tx(db, ['kv'], 'readwrite', t => t.objectStore('kv').put(
      { project: store.project, savedAt: now }, 'current'));
    // 自動暫存歷史：最多保留 8 個版本（至少間隔 15 秒或軌道結構變了才新增）
    let history = await tx(db, ['kv'], 'readonly', t => reqP(t.objectStore('kv').get('history'))) || [];
    if (!Array.isArray(history)) history = [];
    const snapshot = JSON.stringify(store.project);
    const last = history[history.length - 1];
    if (!last || last.snapshot !== snapshot) {
      const structural = !last || last.tracks !== store.project.tracks.length;
      if (structural || now - (last.at || 0) > 15000) {
        history.push({ id: uid('auto'), at: now, name: store.project.name || '未命名專案', tracks: store.project.tracks.length, clips: store.project.tracks.reduce((n, t) => n + (t.clips?.length || 0), 0), snapshot });
        if (history.length > 8) history = history.slice(-8);
        await tx(db, ['kv'], 'readwrite', t => t.objectStore('kv').put(history, 'history'));
      }
    }
    // 清掉目前專案與歷史版本都沒用到的音訊 buffer
    const keep = new Set(used);
    for (const h of history) {
      try { for (const id of projectBufferIds(JSON.parse(h.snapshot))) keep.add(id); } catch (_) { /* noop */ }
    }
    // tx 以 reqP 的 promise resolve，await 會自動攤平
    const all = await tx(db, ['buffers'], 'readonly', t => reqP(t.objectStore('buffers').getAllKeys()));
    const stale = all.filter(k => !keep.has(k));
    if (stale.length) {
      await tx(db, ['buffers'], 'readwrite', t => { for (const k of stale) t.objectStore('buffers').delete(k); });
      stale.forEach(k => savedBufferIds.delete(k));
    }
    db.close();
    store.emit('autosaved', { at: now });
  } catch (e) {
    console.warn('autosave failed', e);
    store.emit('autosaved', { error: e.message });
  }
}

export async function readAutosave() {
  try {
    const db = await idb();
    const cur = await tx(db, ['kv'], 'readonly', t => reqP(t.objectStore('kv').get('current')));
    db.close();
    return cur;
  } catch (_) { return null; }
}

export async function listAutosaveHistory() {
  try {
    const db = await idb();
    const hist = await tx(db, ['kv'], 'readonly', t => reqP(t.objectStore('kv').get('history'))) || [];
    db.close();
    return (hist || []).map(h => ({ id: h.id, at: h.at, name: h.name, tracks: h.tracks, clips: h.clips })).sort((a, b) => b.at - a.at);
  } catch (_) { return []; }
}

export async function restoreAutosaveVersion(id) {
  const db = await idb();
  try {
    const hist = await tx(db, ['kv'], 'readonly', t => reqP(t.objectStore('kv').get('history'))) || [];
    const hit = hist.find(h => h.id === id);
    if (!hit) return false;
    const project = JSON.parse(hit.snapshot);
    const buffers = new Map(), meta = new Map();
    const ids = projectBufferIds(project);
    for (const bid of ids) {
      const rec = await tx(db, ['buffers'], 'readonly', t => reqP(t.objectStore('buffers').get(bid)));
      if (!rec) continue;
      const buf = new AudioBuffer({ numberOfChannels: rec.chans.length, length: rec.chans[0].length, sampleRate: rec.sr });
      rec.chans.forEach((d, c) => buf.copyToChannel(d, c));
      buffers.set(bid, buf);
      meta.set(bid, { name: rec.name || bid, peaks: computePeaks(buf) });
      savedBufferIds.add(bid);
    }
    db.close();
    engine.stop(); engine.seek(0);
    store.replaceProject(migrateProject(project), buffers, meta);
    return true;
  } catch (_) { try { db.close(); } catch (__) {} return false; }
}

export async function openAutosaveHistoryPanel() {
  const old = document.getElementById('autoHistPanel'); if (old) old.remove();
  const el = document.createElement('div');
  el.id = 'autoHistPanel';
  el.className = 'ext-panel';
  el.innerHTML = `<div class="ext-head"><b>${tr('自動暫存版本')}</b><button class="tbtn ghost ah-x">✕</button></div><div class="ext-body"><p class="note">${tr('載入中…')}</p></div>`;
  document.body.appendChild(el);
  el.querySelector('.ah-x').onclick = () => el.remove();
  const list = await listAutosaveHistory();
  const body = el.querySelector('.ext-body');
  const en = !isZh();
  body.innerHTML = list.length
    ? `<p class="note">${tr('選擇一個版本還原（最多保留最近 8 個自動暫存，音訊素材仍在這個瀏覽器裡）。')}</p><div class="ah-list">${list.map(h => `<div class="ah-row"><span><b>${String(h.name || tr('未命名專案')).replace(/[<>&]/g, '')}</b><br><small>${en ? `${new Date(h.at).toLocaleString('en-US')} · ${h.tracks} tracks · ${h.clips} clips` : `${new Date(h.at).toLocaleString('zh-TW')}・${h.tracks} 軌・${h.clips} 片段`}</small></span><button class="tbtn ghost" data-id="${h.id}">${tr('還原')}</button></div>`).join('')}</div>`
    : `<p class="note">${tr('還沒有自動暫存版本。')}</p>`;
  body.querySelectorAll('[data-id]').forEach(btn => btn.onclick = async () => {
    if (!confirm(tr('還原這個自動暫存版本？目前的專案會先放進復原紀錄。'))) return;
    store.checkpoint(tr('還原自動暫存版本'));
    const ok = await restoreAutosaveVersion(btn.dataset.id);
    if (ok) { toast(tr('已還原自動暫存版本')); el.remove(); }
    else { store.dropUndo(); toast(tr('還原失敗'), 'error'); }
  });
}

function projectBufferIds(project) {
  const ids = new Set();
  const scanFx = list => { for (const d of (list || [])) if (d?.params?.irBufferId) ids.add(d.params.irBufferId); };
  for (const t of project.tracks || []) {
    for (const c of t.clips || []) if (c.bufferId) ids.add(c.bufferId);
    for (const z of (t.sampler?.zones || [])) if (z.bufferId) ids.add(z.bufferId);
    scanFx(t.inserts);
  }
  for (const b of project.buses || []) scanFx(b.inserts);
  scanFx(project.masterInserts);
  return ids;
}

export async function restoreAutosave() {
  const db = await idb();
  const cur = await tx(db, ['kv'], 'readonly', t => reqP(t.objectStore('kv').get('current')));
  if (!cur) { db.close(); return false; }
  const project = cur.project;
  const buffers = new Map(), meta = new Map();
  const ids = projectBufferIds(project);
  for (const id of ids) {
    const rec = await tx(db, ['buffers'], 'readonly', t => reqP(t.objectStore('buffers').get(id)));
    if (!rec) continue;
    const buf = new AudioBuffer({ numberOfChannels: rec.chans.length, length: rec.chans[0].length, sampleRate: rec.sr });
    rec.chans.forEach((d, c) => buf.copyToChannel(d, c));
    buffers.set(id, buf);
    meta.set(id, { name: rec.name || id, peaks: computePeaks(buf) });
    savedBufferIds.add(id);
  }
  db.close();
  store.replaceProject(migrateProject(project), buffers, meta);
  rememberRecentProject();
  return true;
}

export async function clearAutosave() {
  try {
    const db = await idb();
    await tx(db, ['kv', 'buffers'], 'readwrite', t => { t.objectStore('kv').clear(); t.objectStore('buffers').clear(); });
    savedBufferIds.clear();
    db.close();
  } catch (_) { /* noop */ }
}

// 最近專案（只存在這個瀏覽器）：檔案選單與開始嚮導可以快速切換
const RECENT_KEY = 'daw.recent';
export function recentProjects() {
  try { const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.slice(0, 8) : []; } catch (_) { return []; }
}
export function rememberRecentProject() {
  try {
    const one = { name: store.project.name || '未命名專案', at: Date.now(), tracks: store.project.tracks.length, clips: store.project.tracks.reduce((n, t) => n + (t.clips?.length || 0), 0) };
    const list = recentProjects().filter(x => x.name !== one.name || Math.abs((x.at || 0) - one.at) > 60000);
    list.unshift(one);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
  } catch (_) { /* noop */ }
}
export function clearRecentProjects() { try { localStorage.removeItem(RECENT_KEY); } catch (_) {} }

// 分軌 zip（例如「自動抓和弦」匯出的人聲／伴奏，或別的分軌包）→ 解成一個一個音檔
async function expandZip(file) {
  if (!window.JSZip) return [];
  const zip = await window.JSZip.loadAsync(file);
  const names = Object.keys(zip.files)
    .filter(n => !zip.files[n].dir && /\.(wav|mp3|flac|ogg|m4a|aac|aif|aiff)$/i.test(n)).sort();
  const out = [];
  for (const n of names) {
    const blob = await zip.files[n].async('blob');
    out.push(new File([blob], n.split('/').pop(), { type: blob.type || '' }));
  }
  return out;
}

// 本機音檔匯入（拖放或檔案選擇）
export async function importAudioFiles(files, trackId, at) {
  // 選到 .zip：當成分軌包，裡面每個音檔各放一軌
  if (files.some(f => /\.zip$/i.test(f.name))) {
    const out = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) {
        try { out.push(...await expandZip(f)); } catch (e) { console.warn('zip', e); toast(`${f.name} 打不開（不是標準 zip？）`, 'error'); }
      } else out.push(f);
    }
    files = out;
    if (!files.length) { toast('這個 zip 裡沒有可以讀的音檔', 'warn'); return; }
  }
  const ctx = await engine.ensure();
  const audioTracks = () => store.project.tracks.filter(x => x.kind === 'audio');
  let t = store.track(trackId);
  // 目標是 MIDI 軌：改放到第一條空的音訊軌；沒有就新增一條
  if (!t || t.kind !== 'audio') t = audioTracks().find(x => !x.clips.length) || audioTracks()[0];
  if (!t) { t = store.addTrack('audio'); if (!t) { toast('沒有音訊軌可以放', 'error'); return; } }
  store.checkpoint();
  let idx = store.project.tracks.indexOf(t);
  for (const f of files) {
    try {
      const buf = await ctx.decodeAudioData(await f.arrayBuffer());
      const bufferId = uid('buf');
      store.buffers.set(bufferId, buf);
      store.bufferMeta.set(bufferId, { name: f.name, peaks: computePeaks(buf) });
      t.clips.push({
        id: uid('clip'), bufferId, name: f.name.replace(/\.[^.]+$/, ''),
        start: Math.max(0, at), offset: 0, duration: buf.duration, gainDb: 0, fadeIn: 0, fadeOut: 0,
      });
      if (t.clips.length === 1 && /^音訊 \d+$/.test(t.name)) t.name = f.name.replace(/\.[^.]+$/, '').slice(0, 24);
      // 多個檔案：往下一軌放
      // 多個檔案：往下一條音訊軌放（跳過 MIDI 軌）
      do { idx++; } while (store.project.tracks[idx] && store.project.tracks[idx].kind !== 'audio');
      if (files.length > 1 && store.project.tracks[idx]) t = store.project.tracks[idx];
    } catch (e) {
      toast(`無法解碼 ${f.name}（瀏覽器不支援這個格式）`, 'error');
    }
  }
  store.changed('structure');
}
