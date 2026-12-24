// 字幕 SRT／WebVTT 匯入與匯出：字幕軌（kind='sub'）的文字片段 ↔ 字幕檔。
import { store, newTrack } from './state.js';
import { uid, downloadBlob, toast } from './util.js';

export function parseTimecode(s) {
  const t = String(s).trim().replace(',', '.');
  const m = t.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!m) return NaN;
  const h = Number(m[1] || 0), mi = Number(m[2]), sec = Number(m[3]);
  const ms = Number((m[4] || '0').padEnd(3, '0').slice(0, 3));
  return h * 3600 + mi * 60 + sec + ms / 1000;
}

export function parseSubtitles(text) {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const blocks = src.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trimEnd());
    if (!lines.length) continue;
    if (/^WEBVTT\b/i.test(lines[0])) continue;
    let ti = lines.findIndex(l => l.includes('-->'));
    if (ti < 0) continue;
    const tm = lines[ti].match(/^(.+?)\s*-->\s*([^\s]+)/);
    if (!tm) continue;
    const start = parseTimecode(tm[1]), end = parseTimecode(tm[2].split(/\s+/)[0]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const body = lines.slice(ti + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (!body) continue;
    cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function fmtTimecode(sec, sep = ',') {
  sec = Math.max(0, sec || 0);
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(r).padStart(3, '0')}`;
}

export function buildSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${fmtTimecode(c.start, ',')} --> ${fmtTimecode(c.end, ',')}\n${c.text}\n`).join('\n');
}

export function buildVtt(cues) {
  const body = cues.map(c => `${fmtTimecode(c.start, '.')} --> ${fmtTimecode(c.end, '.')}\n${c.text}\n`).join('\n');
  return `WEBVTT\n\n${body}`;
}

export function projectSubtitleCues() {
  const cues = [];
  for (const t of store.project.tracks) {
    if (t.kind !== 'sub') continue;
    for (const c of t.clips) {
      if (typeof c.text !== 'string') continue;
      cues.push({ start: c.start, end: c.start + c.duration, text: c.text });
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function importSubtitles(text, opts = {}) {
  const cues = parseSubtitles(text);
  if (!cues.length) throw new Error('字幕檔裡找不到字幕');
  store.checkpoint('匯入字幕');
  let track = opts.trackId ? store.track(opts.trackId) : null;
  if (!track || track.kind !== 'sub') track = store.project.tracks.find(t => t.kind === 'sub');
  if (!track) {
    if (store.project.tracks.length >= 64) throw new Error('已達 64 軌上限');
    track = newTrack(store.project.tracks.length, 'sub');
    track.name = '字幕';
    store.project.tracks.push(track);
  }
  if (opts.replace !== false) track.clips = [];
  for (const c of cues) {
    track.clips.push({
      id: uid('clip'), text: c.text, start: Math.max(0, c.start), duration: Math.max(0.05, c.end - c.start),
      x: 0.5, y: 0.88, size: 0.055, color: '#ffffff', bold: false, bg: true,
    });
  }
  store.changed('structure');
  return { track, cues: cues.length };
}

export function exportSubtitles(format = 'srt') {
  const cues = projectSubtitleCues();
  if (!cues.length) { toast('字幕軌裡沒有字幕片段', 'warn'); return false; }
  const blob = new Blob([format === 'vtt' ? buildVtt(cues) : buildSrt(cues)], { type: format === 'vtt' ? 'text/vtt' : 'application/x-subrip' });
  const base = (store.project.name || 'subtitles').replace(/[\\/:*?"<>|]/g, '_');
  downloadBlob(blob, `${base}.${format === 'vtt' ? 'vtt' : 'srt'}`);
  toast(`已匯出 ${cues.length} 條字幕（${format.toUpperCase()}）`);
  return true;
}
