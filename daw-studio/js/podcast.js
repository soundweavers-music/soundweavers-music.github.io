// Podcast／有聲書模式：口播效果鏈、Podcast 母帶目標、章節標記與 Show Notes／章節 SRt 匯出。
import { store } from './state.js';
import { engine } from './engine.js';
import { beatToSec, secToBeat } from './tempo.js';
import { secName } from './section-ui.js';
import { projectSubtitleCues } from './subtitles.js';
import { applyChainPreset } from './fx-chain-presets.js';
import { TARGETS } from './loudness.js';
import { downloadBlob, toast, uid } from './util.js';

export function chaptersOf(project = store.project) {
  const list = Array.isArray(project.chapters) ? project.chapters : [];
  return list
    .filter(c => c && Number.isFinite(Number(c.beat)))
    .map(c => ({ ...c, beat: Math.max(0, Number(c.beat)), sec: Math.max(0, beatToSec(project, Number(c.beat))) }))
    .sort((a, b) => a.beat - b.beat || a.sec - b.sec);
}

export function addChapter(project, beat, title) {
  if (!Array.isArray(project.chapters)) project.chapters = [];
  const c = { id: uid('ch'), beat: Math.max(0, Math.round((Number(beat) || 0) * 1000) / 1000), title: String(title || '').trim() || `Chapter ${project.chapters.length + 1}` };
  project.chapters.push(c);
  project.chapters.sort((a, b) => a.beat - b.beat);
  return c;
}

export function removeChapter(project, id) {
  if (!Array.isArray(project.chapters)) return false;
  const n = project.chapters.length;
  project.chapters = project.chapters.filter(c => c.id !== id);
  return project.chapters.length !== n;
}

// 從段落軌帶入章節（段落可能是主歌／副歌或 Podcast 的 Intro／訪談段落）
export function chaptersFromSections(project = store.project) {
  if (!Array.isArray(project.chapters)) project.chapters = [];
  const existing = new Set(project.chapters.map(c => `${Math.round(c.beat * 100) / 100}|${c.title}`));
  let added = 0;
  for (const s of (project.sections || [])) {
    const beat = Math.max(0, Number(s.t) || 0);
    const title = secName(s.sec);
    if (existing.has(`${Math.round(beat * 100) / 100}|${title}`)) continue;
    project.chapters.push({ id: uid('ch'), beat, title });
    added++;
  }
  project.chapters.sort((a, b) => a.beat - b.beat);
  return added;
}

// 從字幕軌第一句產生章節（適合有字幕的訪談／有聲書）
export function chaptersFromSubtitles(project = store.project) {
  if (!Array.isArray(project.chapters)) project.chapters = [];
  const cues = projectSubtitleCues();
  const existing = new Set(project.chapters.map(c => Math.round(c.beat * 100) / 100));
  let added = 0;
  for (const cue of cues) {
    const beat = Math.round(secToBeat(project, cue.start) * 100) / 100;
    if (existing.has(beat)) continue;
    const title = String(cue.text || '').split('\n')[0].trim().slice(0, 48) || `Chapter ${project.chapters.length + 1}`;
    project.chapters.push({ id: uid('ch'), beat, title });
    existing.add(beat);
    added++;
  }
  project.chapters.sort((a, b) => a.beat - b.beat);
  return added;
}

export function fmtChapterStamp(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function fmtChapterSrtTime(sec) {
  sec = Math.max(0, Number(sec) || 0);
  const ms = Math.round(sec * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
}

export function buildChaptersText(project = store.project) {
  const chs = chaptersOf(project);
  if (!chs.length) return '';
  const lines = chs.map(c => `${fmtChapterStamp(c.sec)} ${c.title}`);
  // 第一個章節不在 0 秒時補一個開頭
  if (chs[0].sec > 0.5) lines.unshift(`00:00 開場`);
  return lines.join('\n') + '\n';
}

export function buildChaptersSrt(project = store.project) {
  const chs = chaptersOf(project);
  if (!chs.length) return '';
  const end = Math.max(project ? projectDuration(project) : 0, chs[chs.length - 1].sec + 2);
  return chs.map((c, i) => {
    const next = i + 1 < chs.length ? chs[i + 1].sec : Math.max(c.sec + 0.5, end);
    return `${i + 1}\n${fmtChapterSrtTime(c.sec)} --> ${fmtChapterSrtTime(next)}\n${c.title}\n`;
  }).join('\n');
}

function projectDuration(project) {
  let end = 0;
  for (const t of project.tracks || []) for (const c of t.clips || []) {
    if (Array.isArray(c.notes)) end = Math.max(end, beatToSec(project, (c.startBeat || 0) + (c.lengthBeats || 0)));
    else end = Math.max(end, (c.start || 0) + (c.duration || 0));
  }
  return end;
}

export function buildShowNotes(project = store.project, opts = {}) {
  const name = project.name || 'Untitled';
  const chs = chaptersOf(project);
  const target = TARGETS.find(t => t.id === 'podcast') || { lufs: -16, tp: -1.5 };
  const lines = [];
  lines.push(`# ${name}`);
  lines.push('');
  if (opts.date) lines.push(`_${opts.date}_`);
  lines.push('');
  lines.push('## Chapters');
  lines.push('');
  if (chs.length) {
    if (chs[0].sec > 0.5) lines.push('- 00:00 開場');
    for (const c of chs) lines.push(`- ${fmtChapterStamp(c.sec)} ${c.title}`);
  } else {
    lines.push('- （尚未設定章節：可在 Podcast 模式面板加入，或從段落軌／字幕帶入）');
  }
  lines.push('');
  lines.push('## Production Notes');
  lines.push('');
  lines.push(`- Loudness target: Podcast / Spoken Word (${target.lufs} LUFS, ${target.tp} dBTP)`);
  lines.push(`- Tracks: ${project.tracks.filter(t => t.kind !== 'folder' && t.kind !== 'text' && t.kind !== 'sub').length}`);
  lines.push(`- Tempo: ${project.bpm} BPM${(project.tempoMap || []).length > 1 ? `（速度地圖 ${project.tempoMap.length} 段）` : ''}`);
  const subs = projectSubtitleCues();
  if (subs.length && opts.includeTranscript) {
    lines.push('');
    lines.push('## Transcript');
    lines.push('');
    for (const c of subs) lines.push(`**${fmtChapterStamp(c.start)}** ${c.text.replace(/\n+/g, ' ')}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function applyPodcastChain(trackId) {
  const t = store.track(trackId) || store.project.tracks.find(x => x.kind === 'audio' && x.clips?.length);
  if (!t || t.kind !== 'audio') throw new Error('請先選一條音訊軌（口播鏈套用在音訊軌上）');
  store.checkpoint('套用 Podcast 口播鏈');
  const r = applyChainPreset(t.inserts, 'podcast');
  store.changed('structure');
  return { track: t, count: r.count };
}

export function applyPodcastMasterTarget() {
  const p = store.project;
  store.checkpoint('套用 Podcast 母帶目標');
  if (!p.mastering) p.mastering = {};
  const m = p.mastering;
  m.on = true;
  m.target = 'podcast';
  if (!m.eq) m.eq = { low: 0, mid: 0, high: 0, hpf: 25 };
  m.eq.hpf = 80;                      // 口播低切，去掉隆隆聲
  m.eq.low = -1; m.eq.mid = 0.5; m.eq.high = 0.5;
  if (!m.glue) m.glue = { on: true, threshold: -18, ratio: 2, attack: 30, release: 200, makeup: 0 };
  m.glue.on = true;
  if (!m.limiter) m.limiter = { on: true, gain: 0, ceiling: -1.5, release: 120 };
  m.limiter.on = true;
  m.limiter.ceiling = -1.5;
  store.changed('structure');
  return m;
}

export function exportPodcastFile(kind = 'notes', opts = {}) {
  const p = store.project;
  const base = (p.name || 'podcast').replace(/[\\/:*?"<>|]/g, '_');
  if (kind === 'chapters') {
    const text = buildChaptersText(p);
    if (!text) { toast('還沒有章節可以匯出', 'warn'); return false; }
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${base}-chapters.txt`);
    toast('已匯出章節文字檔（chapters.txt）');
    return true;
  }
  if (kind === 'srt') {
    const text = buildChaptersSrt(p);
    if (!text) { toast('還沒有章節可以匯出', 'warn'); return false; }
    downloadBlob(new Blob([text], { type: 'application/x-subrip;charset=utf-8' }), `${base}-chapters.srt`);
    toast('已匯出章節 SRT');
    return true;
  }
  const md = buildShowNotes(p, { date: new Date().toISOString().slice(0, 10), includeTranscript: !!opts.includeTranscript });
  downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${base}-show-notes.md`);
  toast('已匯出 Show Notes（Markdown）');
  return true;
}

// ---------------- 面板 ----------------
let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; } }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });

export function openPodcastPanel() {
  if (panel) { closePanel(); return; }
  panel = document.createElement('div');
  panel.id = 'podcastPanel';
  panel.className = 'ext-panel pc-panel';
  panel.innerHTML = `<div class="ext-head"><b>Podcast／有聲書模式</b><button class="tbtn ghost pc-x">✕</button></div>
    <div class="ext-body">
      <div class="ext-row"><button class="tbtn primary pc-chain">套用 Podcast 口播鏈到選取音訊軌</button>
        <button class="tbtn ghost pc-master">設定 Podcast 母帶目標（−16 LUFS／−1.5 dBTP）</button></div>
      <div class="ext-row"><span>章節標題</span><input type="text" class="pc-title" placeholder="例如：開場、訪談 Part 1…" style="flex:1;min-width:100px">
        <button class="tbtn ghost pc-add">在播放頭加入章節</button></div>
      <div class="ext-row"><button class="tbtn ghost pc-from-sec">從段落軌帶入章節</button>
        <button class="tbtn ghost pc-from-sub">從字幕帶入章節</button>
        <button class="tbtn ghost pc-srt">匯出章節 SRT</button></div>
      <div class="pc-list"></div>
      <div class="ext-row"><label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="pc-transcript" checked> Show Notes 附上字幕逐字稿</label>
        <button class="tbtn ghost pc-notes">匯出 Show Notes（Markdown）</button>
        <button class="tbtn ghost pc-txt">匯出章節文字檔</button></div>
      <p class="note">口播鏈＝EQ／人聲綜合 → 壓縮 → 去齒音 → 噪音閘；母帶目標會開啟母帶、低切 80 Hz 並把 Limiter 天花板設 −1.5 dBTP。章節以拍儲存，會依速度地圖換算時間；可用在 Podcast、有聲書與長篇訪談。</p>
    </div>`;
  document.body.appendChild(panel);
  const q = s => panel.querySelector(s);
  q('.pc-x').onclick = closePanel;
  const render = () => {
    const chs = chaptersOf(store.project);
    q('.pc-list').innerHTML = chs.length ? chs.map(c => `<div class="pc-row" data-id="${c.id}">
      <code>${fmtChapterStamp(c.sec)}</code><span>${String(c.title).replace(/[<>&]/g, '')}</span>
      <button class="tbtn ghost pc-del" title="刪除章節">✕</button></div>`).join('') : '<p class="note">尚未設定章節。</p>';
    q('.pc-list').querySelectorAll('.pc-row').forEach(row => {
      row.querySelector('.pc-del').onclick = () => {
        store.checkpoint('刪除章節');
        removeChapter(store.project, row.dataset.id);
        store.changed('structure');
        render();
      };
    });
  };
  q('.pc-chain').onclick = () => {
    try {
      const res = applyPodcastChain(store.selection.trackId);
      toast(`已把 Podcast 口播鏈套到「${res.track.name}」（${res.count} 個效果器）`);
    } catch (e) { toast(e.message, 'warn'); }
  };
  q('.pc-master').onclick = () => {
    applyPodcastMasterTarget();
    toast('已套用 Podcast 母帶目標：−16 LUFS／−1.5 dBTP');
  };
  q('.pc-title').addEventListener('keydown', e => e.stopPropagation());
  q('.pc-add').onclick = () => {
    store.checkpoint('加入章節');
    const beat = secToBeat(store.project, engine.currentTime());
    addChapter(store.project, beat, q('.pc-title').value);
    q('.pc-title').value = '';
    store.changed('structure');
    render();
    toast('已在播放頭加入章節');
  };
  q('.pc-from-sec').onclick = () => {
    store.checkpoint('從段落軌帶入章節');
    const n = chaptersFromSections(store.project);
    store.changed('structure');
    render();
    toast(n ? `已從段落軌帶入 ${n} 個章節` : '段落軌沒有新的章節');
  };
  q('.pc-from-sub').onclick = () => {
    store.checkpoint('從字幕帶入章節');
    const n = chaptersFromSubtitles(store.project);
    store.changed('structure');
    render();
    toast(n ? `已從字幕帶入 ${n} 個章節` : '字幕軌沒有新的章節');
  };
  q('.pc-srt').onclick = () => exportPodcastFile('srt');
  q('.pc-notes').onclick = () => exportPodcastFile('notes', { includeTranscript: q('.pc-transcript').checked });
  q('.pc-txt').onclick = () => exportPodcastFile('chapters');
  render();
  panel.style.left = Math.max(8, Math.min(innerWidth - 520, innerWidth / 2 - 260)) + 'px';
  panel.style.top = '80px';
}
