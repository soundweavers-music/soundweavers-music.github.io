// 交換格式：CUE（cue+wav zip）、DDP（DDP 2.00 交換包 zip）、AAF（AAF 編輯決策 XML＋EDL＋分軌 wav zip）、
// DAWproject（project.xml＋metadata.xml＋audio/ 的開放 zip 格式）。密碼學／專利格式不依賴外部服務。
import { store, clipStart, clipDur, isMidiClip, newTrack } from './state.js';
import { engine } from './engine.js';
import { encodeWav, downloadBlob, toast, computePeaks, uid } from './util.js';

const safe = s => String(s || 'project').replace(/[\\/:*?"<>|]/g, '_');
const xmlEsc = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

export function fmtCueTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const f = Math.min(74, Math.floor((sec - Math.floor(sec)) * 75));
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
}

// CUE + 對應 WAV 檔名（一般播放器可讀 .cue＋同名 .wav）
export function buildCueText(project, fileBase, tracks) {
  const lines = [`REM GENRE Electronic`, `REM DATE ${new Date().toISOString().slice(0, 10)}`, `PERFORMER "${safe(project.name)}"`, `TITLE "${safe(project.name)}"`, `FILE "${fileBase}.wav" WAVE`];
  tracks.forEach((t, i) => {
    const start = Math.max(0, t.start || 0);
    lines.push(`  TRACK ${String(i + 1).padStart(2, '0')} AUDIO`);
    lines.push(`    TITLE "${safe(t.name || `Track ${i + 1}`)}"`);
    lines.push(`    PERFORMER "${safe(project.name)}"`);
    lines.push(`    INDEX 01 ${fmtCueTime(start)}`);
  });
  return lines.join('\r\n') + '\r\n';
}

// 只保留有內容的軌道時間（用於 CUE／DDP 曲目表）
export function projectTrackMarkers(project) {
  const list = [];
  for (const t of project.tracks) {
    if (t.kind === 'folder' || t.kind === 'text' || t.kind === 'sub' || t.mute) continue;
    const clips = t.clips.filter(c => c.compActive !== false && (isMidiClip(c) ? c.notes.length : c.bufferId));
    if (!clips.length && !t.inserts?.length) continue;
    const start = Math.min(...(clips.length ? clips.map(c => clipStart(c)) : [0]));
    list.push({ id: t.id, name: t.name, start, duration: clips.reduce((m, c) => Math.max(m, clipStart(c) + clipDur(c)), 0) - start });
  }
  return list.sort((a, b) => a.start - b.start).filter(t => t.duration > 0);
}

export function buildAafXml(project, tracks, opts = {}) {
  const sr = opts.sampleRate || 48000;
  const fps = opts.fps || 30;
  const tc = s => {
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = Math.floor(s) % 60, f = Math.floor((s - Math.floor(s)) * fps);
    return [h, m, sec, f].map(n => String(n).padStart(2, '0')).join(':');
  };
  const trackXml = tracks.map((t, i) => `    <Track id="track-${i + 1}" name="${xmlEsc(t.name)}" audioFile="audio/${String(i + 1).padStart(2, '0')}_${safe(t.name)}.wav" startTimecode="${tc(t.start || 0)}" duration="${(t.duration || 0).toFixed(3)}"
        volumeDb="${(t.volumeDb ?? 0).toFixed(2)}" pan="${(t.pan ?? 0).toFixed(3)}" mute="${!!t.mute}" solo="${!!t.solo}" />`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<AAFExchange version="1.0" generator="Zhiyin AI DAW" project="${xmlEsc(project.name)}" sampleRate="${sr}" timecodeRate="${fps}" editRate="${fps}/1">\n` +
    `  <Summary title="${xmlEsc(project.name)}" tempo="${project.bpm}" timeSignature="${project.sigNum}/${project.sigDen}" duration="${(opts.duration || 0).toFixed(3)}"/>\n` +
    `  <Tracks>\n${trackXml}\n  </Tracks>\n` +
    `  <CompositionMobs>\n${tracks.map((t, i) => `    <CompositionMob id="${i + 1}" name="${xmlEsc(t.name)}" usage="Usage_TopLevel" />`).join('\n')}\n  </CompositionMobs>\n` +
    `</AAFExchange>\n`;
}

export function buildEdlText(project, tracks, fps = 30) {
  const tc = s => {
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = Math.floor(s) % 60, f = Math.floor((s - Math.floor(s)) * fps);
    return [h, m, sec, f].map(n => String(n).padStart(2, '0')).join(':');
  };
  const lines = [`TITLE: ${safe(project.name)}`, `FCM: NON-DROP FRAME`, ''];
  tracks.forEach((t, i) => {
    const a = tc(t.start || 0), b = tc((t.start || 0) + (t.duration || 0));
    lines.push(`${String(i + 1).padStart(3, '0')}  AX       V     C        ${a} ${b} ${a} ${b}`);
    lines.push(`* FROM CLIP NAME: ${safe(t.name)}`);
  });
  return lines.join('\r\n') + '\r\n';
}

export function buildDdpDescriptors(project, tracks, opts = {}) {
  const sr = opts.sampleRate || 44100;
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const catalog = safe(project.name).slice(0, 8).toUpperCase().padEnd(8, '_');
  const totalFrames = Math.max(0, Math.round((opts.duration || 0) * sr));
  // DDPID：128 位元組的固定標頭（DDP 2.00）
  const id = new Array(128).fill(0x20);
  const put = (off, s) => { for (let i = 0; i < s.length && off + i < 128; i++) id[off + i] = s.charCodeAt(i) & 0x7f; };
  put(0, 'DDP 2.00');
  put(8, catalog);
  put(16, 'ZHIYINDAW');
  put(24, date.replace(/-/g, ''));
  put(32, '4MM1/2');
  const ddpId = new TextDecoder().decode(new Uint8Array(id));
  // PQDESCR：每首曲目的 INDEX 0 / INDEX 1 位置（以 CD frame 75/sec 為單位）
  const frame = s => Math.round(Math.max(0, s) * 75);
  const pqLines = tracks.map((t, i) => {
    const no = String(i + 1).padStart(2, '0');
    const start = t.start || 0;
    const end = start + (t.duration || 0);
    return `${no}  INDEX 00  ${fmtCueTime(start)}  INDEX 01  ${fmtCueTime(start)}  END  ${fmtCueTime(end)}  TITLE  ${safe(t.name)}`;
  });
  const pqdescr = `PQDESCR 2.00\r\nCATALOG ${catalog}\r\nTOTAL_FRAMES ${Math.round(totalFrames / sr * 75)}\r\n` + pqLines.join('\r\n') + '\r\n';
  const songs = tracks.map((t, i) => `${String(i + 1).padStart(2, '0')}  ${safe(t.name)}\r\n`).join('');
  const ddpms = `DDPMS 2.00\r\nPROJECT ${safe(project.name)}\r\nSONGS ${tracks.length}\r\nSAMPLERATE ${sr}\r\nBITDEPTH 16\r\nCHANNELS 2\r\nDATE ${date}\r\n`;
  const toc = `TOC 01 ${tracks.length} ${tracks.length ? fmtCueTime(tracks[0].start || 0) : '00:00:00'}\r\n`;
  return { ddpId, pqdescr, songs, ddpms, toc, catalog };
}

// 16-bit little-endian raw PCM（DDP 圖像的 IMAGE.DAT；不含 WAV 標頭）
export function encodeRawPcm16(buffer) {
  const nCh = buffer.numberOfChannels;
  const frames = buffer.length;
  const out = new Uint8Array(frames * 2 * 2);
  const chans = [];
  for (let c = 0; c < nCh; c++) chans.push(buffer.getChannelData(c));
  const v = new DataView(out.buffer);
  let o = 0;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < 2; c++) {
      const s = Math.max(-1, Math.min(1, (chans[Math.min(c, nCh - 1)] || chans[0])[i] || 0));
      const x = s < 0 ? s * 0x8000 : s * 0x7fff;
      v.setInt16(o, x, true); o += 2;
    }
  }
  return out;
}

export function buildDawprojectXml(project, tracks, opts = {}) {
  const sr = opts.sampleRate || 48000;
  const duration = opts.duration || 0;
  const trackBlocks = tracks.map((t, i) => {
    const tid = `track-${i + 1}`;
    const file = `audio/${String(i + 1).padStart(2, '0')}_${safe(t.name)}.wav`;
    return `    <Track id="${tid}" name="${xmlEsc(t.name)}" color="${t.color || '#4f9dff'}" contentType="audio">
      <Channel>
        <Volume unit="db" value="${(t.volumeDb ?? 0).toFixed(2)}"/>
        <Pan unit="norm" value="${(t.pan ?? 0).toFixed(3)}"/>
        <Mute value="${!!t.mute}"/>
        <Solo value="${!!t.solo}"/>
      </Channel>
    </Track>`;
  }).join('\n');
  const laneBlocks = tracks.map((t, i) => {
    const tid = `track-${i + 1}`;
    const file = `audio/${String(i + 1).padStart(2, '0')}_${safe(t.name)}.wav`;
    const start = (t.start || 0) / Math.max(0.01, durOfProject(duration));
    const durSec = t.duration || 0;
    return `      <Lanes trackId="${tid}">
        <Clips>
          <Clip time="${(t.start || 0).toFixed(3)}" duration="${durSec.toFixed(3)}">
            <Audio algorithm="${opts.stretch || 'raw'}" file="${xmlEsc(file)}" start="0"/>
          </Clip>
        </Clips>
      </Lanes>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Project version="1.0" name="${xmlEsc(project.name)}" application="Zhiyin AI DAW">\n` +
    `  <Transport>\n    <Tempo value="${project.bpm}" unit="bpm"/>\n    <TimeSignature numerator="${project.sigNum}" denominator="${project.sigDen}"/>\n  </Transport>\n` +
    `  <Structure>\n${trackBlocks}\n  </Structure>\n` +
    `  <Arrangement>\n    <Lanes>\n${laneBlocks}\n    </Lanes>\n  </Arrangement>\n` +
    `  <MasterTrack>\n    <Channel><Volume unit="db" value="${(project.masterDb ?? 0).toFixed(2)}"/></Channel>\n  </MasterTrack>\n` +
    `</Project>\n`;
}
function durOfProject(d) { return d > 0 ? d : 1; }

export function buildDawprojectMetadata(project) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<MetaData>\n  <Title>${xmlEsc(project.name)}</Title>\n  <Artist>${xmlEsc('隔壁織音人')}</Artist>\n  <Comment>Exported from Zhiyin AI DAW (browser)</Comment>\n  <Tempo>${project.bpm}</Tempo>\n</MetaData>\n`;
}

async function renderRange(opts = {}) {
  await engine.ensure();
  const p = store.project;
  const end = store.projectEnd();
  if (end <= 0) throw new Error('專案裡沒有可交換的片段');
  let range = { start: 0, end };
  if (opts.range === 'loop' && p.loop.end > p.loop.start) range = { start: p.loop.start, end: p.loop.end };
  else if (opts.range === 'selection') {
    const items = [...store.selection.clipIds].map(id => store.findClip(id)).filter(Boolean);
    if (items.length) range.start = Math.min(...items.map(x => clipStart(x.clip)));
    if (items.length) range.end = Math.max(...items.map(x => clipStart(x.clip) + clipDur(x.clip)));
  }
  return range;
}

export async function exportInterchange(format, opts = {}) {
  const p = store.project;
  const range = await renderRange(opts);
  const base = safe(p.name);
  const sr = format === 'ddp' ? 44100 : (opts.sampleRate || 48000);
  const bitDepth = format === 'ddp' ? 16 : (opts.bitDepth || 24);
  const zip = new window.JSZip();
  const tracks = projectTrackMarkers(p);
  if (!tracks.length) { toast('沒有可輸出的軌道', 'warn'); return null; }

  if (format === 'cue') {
    store.emit('export-progress', { text: 'CUE：混音算圖中…', frac: 0.1 });
    const mix = await engine.render({ start: range.start, end: range.end, sampleRate: sr });
    zip.file(`${base}.wav`, encodeWav(mix, bitDepth));
    zip.file(`${base}.cue`, buildCueText(p, base, tracks));
    downloadBlob(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), `${base}_cue.zip`);
    toast(`已輸出 CUE＋WAV 交換包（${tracks.length} 首）`);
    return { format, tracks: tracks.length, files: [`${base}.cue`, `${base}.wav`] };
  }

  if (format === 'ddp') {
    store.emit('export-progress', { text: 'DDP：混音算圖中…', frac: 0.1 });
    const mix = await engine.render({ start: range.start, end: range.end, sampleRate: sr, tail: 0 });
    const desc = buildDdpDescriptors(p, tracks, { sampleRate: sr, duration: range.end - range.start });
    zip.file('DDPID', desc.ddpId);
    zip.file('DDPMS', desc.ddpms);
    zip.file('PQDESCR', desc.pqdescr);
    zip.file('SONGS', desc.songs);
    zip.file('TOC', desc.toc);
    zip.file('IMAGE.DAT', encodeRawPcm16(mix), { binary: true });
    zip.file(`${base}.wav`, encodeWav(mix, 16));
    zip.file('README.txt', `DDP 2.00 exchange package (Zhiyin AI DAW)\r\nProject: ${base}\r\nTracks: ${tracks.length}\r\nSample rate: ${sr} Hz / 16-bit stereo\r\nDDP audio image: IMAGE.DAT (raw PCM little-endian 16-bit stereo)\r\n` + desc.pqdescr + `\r\nNote: exchange descriptor files are generated by Zhiyin AI DAW for inspection and interchange; verify with your mastering house before manufacturing.\r\n`);
    downloadBlob(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), `${base}_ddp.zip`);
    toast(`已輸出 DDP 交換包（${tracks.length} 首、IMAGE.DAT）`);
    return { format, tracks: tracks.length, files: ['DDPID', 'DDPMS', 'PQDESCR', 'SONGS', 'TOC', 'IMAGE.DAT', `${base}.wav`] };
  }

  // AAF / DAWproject：每軌分軌算圖（乾聲、保留音量與聲像）＋ metadata
  const rendered = [];
  let i = 0;
  for (const t of tracks) {
    i++;
    store.emit('export-progress', { text: `${format.toUpperCase()}：軌道 ${i}/${tracks.length}`, frac: i / (tracks.length + 1) });
    const probe = store.project.tracks.find(x => x.id === t.id);
    const buf = await engine.render({ start: range.start, end: range.end, sampleRate: sr, trackIds: [t.id], dry: true, masterFx: false, tail: 0.3 });
    rendered.push({ ...t, track: probe, buffer: buf, start: 0, duration: (range.end - range.start), name: t.name });
  }
  const infoTracks = rendered.map(t => ({ ...t, start: 0, duration: toneDuration(t.buffer, range) }));

  if (format === 'aaf') {
    const dur = range.end - range.start;
    zip.file('meta/AAF.xml', buildAafXml(p, infoTracks, { sampleRate: sr, duration: dur }));
    zip.file('meta/EDL.txt', buildEdlText(p, infoTracks));
    infoTracks.forEach((t, idx) => {
      zip.file(`audio/${String(idx + 1).padStart(2, '0')}_${safe(t.name)}.wav`, encodeWav(t.buffer, bitDepth));
    });
    zip.file('README.txt', `AAF exchange package (ZIP): AAF XML edit decision metadata + CMX3600-style EDL + per-track WAV.\r\nThis is a ZIP exchange container for Zhiyin AI DAW; it is not a Microsoft Structured Storage binary AAF file.\r\n`);
    downloadBlob(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), `${base}.aaf`);
    toast(`已輸出 AAF 交換包（${infoTracks.length} 軌）`);
    return { format, tracks: infoTracks.length };
  }

  if (format === 'dawproject') {
    zip.file('project.xml', buildDawprojectXml(p, infoTracks, { sampleRate: sr, duration: range.end - range.start }));
    zip.file('metadata.xml', buildDawprojectMetadata(p));
    infoTracks.forEach((t, idx) => {
      zip.file(`audio/${String(idx + 1).padStart(2, '0')}_${safe(t.name)}.wav`, encodeWav(t.buffer, bitDepth));
    });
    downloadBlob(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), `${base}.dawproject`);
    toast(`已輸出 DAWproject（${infoTracks.length} 軌、project.xml）`);
    return { format, tracks: infoTracks.length };
  }
  throw new Error('不支援的交換格式：' + format);
}

function toneDuration(buf, range) {
  return buf ? Math.min(range.end - range.start, buf.duration) : range.end - range.start;
}

// ---------------- 匯入交換格式（DAWproject／AAF 交換包）----------------
function xmlNum(el, sel, attr, def) {
  const n = el?.querySelector(sel);
  if (!n) return def;
  const v = Number(n.getAttribute(attr) ?? n.textContent);
  return Number.isFinite(v) ? v : def;
}

async function decodeZipAudio(ctx, zip, filePath) {
  const f = zip.file(filePath) || zip.file(filePath.replace(/^\/+/, ''));
  if (!f) return null;
  try { return await ctx.decodeAudioData(await f.async('arraybuffer')); }
  catch (_) { return null; }
}

export async function importInterchangeFile(file, opts = {}) {
  if (!window.JSZip) throw new Error('交換格式匯入需要 JSZip');
  const zip = await window.JSZip.loadAsync(file);
  const hasDawproject = !!zip.file('project.xml');
  const hasAaf = !!zip.file('meta/AAF.xml');
  if (!hasDawproject && !hasAaf) throw new Error('不是 DAWproject（project.xml）或 AAF 交換包（meta/AAF.xml）');
  const ctx = await engine.ensure();
  const p = store.project;
  store.checkpoint(hasDawproject ? '匯入 DAWproject' : '匯入 AAF 交換包');
  const added = [];
  const addAudio = async (spec) => {
    const buf = await decodeZipAudio(ctx, zip, spec.file);
    if (!buf) return null;
    const bid = uid('buf');
    store.buffers.set(bid, buf);
    store.bufferMeta.set(bid, { name: spec.name || spec.file.split('/').pop(), peaks: computePeaks(buf) });
    return bid;
  };
  if (hasDawproject) {
    const xml = await zip.file('project.xml').async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('DAWproject project.xml 格式錯誤');
    const projEl = doc.querySelector('Project');
    const name = projEl?.getAttribute('name');
    if (!p.tracks.length || opts.replace) { if (name) p.name = name; }
    const tempo = xmlNum(doc, 'Transport Tempo', 'value', null);
    if (tempo != null && (!p.tracks.length || opts.replace)) {
      p.bpm = Math.max(30, Math.min(300, tempo));
      p.tempoMap = [{ beat: 0, bpm: p.bpm }];
    }
    const sig = doc.querySelector('Transport TimeSignature');
    if (sig && (!p.tracks.length || opts.replace)) {
      const num = Number(sig.getAttribute('numerator') || p.sigNum), den = Number(sig.getAttribute('denominator') || p.sigDen);
      if (num >= 1 && den >= 1) { p.sigNum = num; p.sigDen = den; }
    }
    const tracksEls = [...doc.querySelectorAll('Structure > Track')];
    for (const te of tracksEls) {
      const tid = te.getAttribute('id');
      const t = newTrack(p.tracks.length, 'audio');
      t.name = (te.getAttribute('name') || 'Track').slice(0, 40);
      if (te.getAttribute('color')) t.color = te.getAttribute('color');
      t.volumeDb = xmlNum(te, 'Channel Volume', 'value', 0);
      t.pan = xmlNum(te, 'Channel Pan', 'value', 0);
      const mute = te.querySelector('Channel Mute'); if (mute) t.mute = /true|1/i.test(mute.getAttribute('value') || mute.getAttribute('value') === '');
      const solo = te.querySelector('Channel Solo'); if (solo) t.solo = /true|1/i.test(solo.getAttribute('value') || '');
      // 找對應的 Arrangement Lanes trackId，該軌的所有 Clip 都放進時間軸
      const lane = [...doc.querySelectorAll('Arrangement Lanes Lanes')].find(l => l.getAttribute('trackId') === tid)
        || [...doc.querySelectorAll('Lanes')].find(l => l.getAttribute('trackId') === tid);
      let clipsAdded = 0;
      for (const ce of [...(lane?.querySelectorAll('Clips Clip') || [])]) {
        const audioEl = ce.querySelector('Audio');
        const filePath = audioEl?.getAttribute('file');
        if (!filePath) continue;
        const bid = await addAudio({ file: filePath, name: filePath.split('/').pop() });
        if (!bid) continue;
        const buf = store.buffers.get(bid);
        const start = Math.max(0, Number(ce.getAttribute('time')) || 0);
        const dur = Math.min(buf.duration, Math.max(0.01, Number(ce.getAttribute('duration')) || buf.duration));
        t.clips.push({
          id: uid('clip'), bufferId: bid, name: (ce.getAttribute('name') || t.name).slice(0, 60),
          start, offset: 0, duration: dur, gainDb: 0, fadeIn: 0, fadeOut: 0,
        });
        clipsAdded++;
      }
      p.tracks.push(t);
      added.push({ track: t, clips: clipsAdded });
    }
  } else {
    const xml = await zip.file('meta/AAF.xml').async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('AAF XML 格式錯誤');
    const root = doc.querySelector('AAFExchange');
    if (root?.getAttribute('project') && (!p.tracks.length || opts.replace)) p.name = root.getAttribute('project');
    for (const te of [...doc.querySelectorAll('Tracks Track')]) {
      const t = newTrack(p.tracks.length, 'audio');
      t.name = (te.getAttribute('name') || 'Track').slice(0, 40);
      t.volumeDb = Number(te.getAttribute('volumeDb')) || 0;
      t.pan = Number(te.getAttribute('pan')) || 0;
      t.mute = te.getAttribute('mute') === 'true';
      t.solo = te.getAttribute('solo') === 'true';
      const filePath = te.getAttribute('audioFile');
      let clipsAdded = 0;
      if (filePath) {
        const bid = await addAudio({ file: filePath, name: filePath.split('/').pop() });
        if (bid) {
          const buf = store.buffers.get(bid);
          const dur = Math.min(buf.duration, Number(te.getAttribute('duration')) || buf.duration);
          t.clips.push({
            id: uid('clip'), bufferId: bid, name: t.name, start: 0, offset: 0, duration: dur,
            gainDb: 0, fadeIn: 0, fadeOut: 0,
          });
          clipsAdded = 1;
        }
      }
      p.tracks.push(t);
      added.push({ track: t, clips: clipsAdded });
    }
  }
  if (!added.length) {
    store.undo();
    throw new Error('交換包裡沒有可匯入的軌道');
  }
  store.changed('structure');
  store.emit('select', {});
  return { format: hasDawproject ? 'dawproject' : 'aaf', tracks: added.length, clips: added.reduce((n, x) => n + x.clips, 0) };
}
