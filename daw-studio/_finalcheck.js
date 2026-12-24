// 最終功能回歸檢查：資料夾／VCA／Bus、取樣器、Scala、Warp、Take Lanes／Comping、
// MIDI CC／Aftertouch／MPE／MIDI 2.0、外部 MIDI Clock／Mackie／HUI、IR 卷積、音訊修復、交換格式。
import { store, newProject, newTrack, migrateProject } from './js/state.js';
import { engine, midiEvents, trackGainDb } from './js/engine.js';
import { parseScala, parseTun, tuningFrequency, tuningMidi, blockTuning, BUILTIN_TUNINGS, exportScala } from './js/tuning.js';
import { WORLD_PRESETS, builtinBuffer, samplerVoice, scheduleSamplerNote, applySamplerPreset, DEFAULT_SAMPLER } from './js/sampler.js';
import { warpBuffer, mapSourceToDest, mapDestToSource, addWarpMarker, autoDetectWarpMarkers, resetWarpMarkers, ensureWarp, sortedMarkers } from './js/warp.js';
import { registerTake, autoComp, setActiveTake, cycleTakeAt, takeClips, groupsOf } from './js/takes.js';
import { analyzeAudio, deHumBuffer, deClickBuffer, deClipBuffer, deNoiseBuffer, spectralDenoiseBuffer, deReverbBuffer, repairBuffer } from './js/audio-repair.js';
import { parseMidi, writeMidi } from './js/midifile.js';
import { handleMidiMessage, handleUmpData, encodeUmpNoteOn, umpWordsFrom, startMidiRecording, stopMidiRecording, noteOn, noteOff, midiState } from './js/midi-input.js';
import {
  parseSurfaceMessage, applySurfaceAction, dbToFader14, fader14ToDb, handleExtMessage,
  clockIntervalMs, extState, setMockOutput, setExtEnabled, setClockMode, setSurface,
  setOutputId, sendSurfaceFeedback, clockTick, songPositionBeats,
} from './js/ext-midi.js';
import { addFolder, assignFolder, addBus, removeBus, setOutBus, isDescendant, toggleCollapse } from './js/routing.js';
import {
  buildCueText, buildAafXml, buildEdlText, buildDdpDescriptors, buildDawprojectXml,
  buildDawprojectMetadata, encodeRawPcm16, projectTrackMarkers, fmtCueTime,
} from './js/interchange.js';
import { convolutionImpulse, buildFx, newFx } from './js/effects.js';
import { recorder } from './js/recorder.js';
import { exportInterchange, importInterchangeFile } from './js/interchange.js';

const out = document.getElementById('out');
const checks = [];
const check = (name, cond, detail = '') => checks.push({ name, pass: !!cond, detail });

async function tone(amp = 0.5, hz = 220, sec = 1, sr = 48000, ch = 1) {
  const ctx = new OfflineAudioContext(ch, Math.round(sr * sec), sr);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.frequency.value = hz; g.gain.value = amp;
  osc.connect(g).connect(ctx.destination); osc.start();
  return ctx.startRendering();
}
const fakeProject = (tracks, extra = {}) => ({
  version: 7, bpm: 120, sigNum: 4, sigDen: 4, name: 'FinalCheck', masterDb: 0,
  buses: [], masterInserts: [], mastering: { on: false }, tuning: null,
  tracks, mixSnapshots: [], abCompare: null, loop: { on: false, start: 0, end: 8 }, ...extra,
});
const audioTrack = (id, clips = [], extra = {}) => ({
  id, kind: 'audio', name: id, color: '#4f9dff', volumeDb: 0, pan: 0, mute: false, solo: false,
  inserts: [], sends: [], auto: {}, autoMode: 'read', clips, parentId: null, outBus: null, ...extra,
});
const audioClip = (id, bufferId, start, dur, extra = {}) => ({
  id, name: id, bufferId, start, offset: 0, duration: dur, gainDb: 0, fadeIn: 0, fadeOut: 0, ...extra,
});

(async () => {
  let fatal = '';
  const oldProject = store.project;
  const oldBuffers = store.buffers;
  const oldMeta = store.bufferMeta;
  const oldSelection = store.selection;
  try {
    // ============ 1. Scala 微分音 ============
    const sclText = '! test\n19 tone\n19\n63.158.\n126.316.\n189.474.\n252.632.\n315.789.\n378.947.\n442.105.\n505.263.\n568.421.\n631.579.\n694.737.\n757.895.\n821.053.\n884.211.\n947.368.\n1010.526.\n1073.684.\n1136.842.\n2/1\n';
    const sc = parseScala(sclText, '19.scl');
    check('scala parse name/cents/period', sc.name === '19 tone' && sc.cents.length === 19 && Math.abs(sc.period - 1200) < 1e-6, `${sc.name}/${sc.cents.length}/${sc.period}`);
    check('scala parses ratio token', Math.abs(parseScala('just\n2\n3/2\n2/1\n').cents[1] - 701.955) < 0.01);
    const t19 = blockTuning('19tet');
    check('builtin 19tet waveform', t19 && t19.cents.length === 19 && Math.abs(tuningFrequency(60, null) - 261.625565) < 0.001);
    check('19tet one key = 63.16 cents', Math.abs((tuningMidi(61, t19) - tuningMidi(60, t19)) - (1200 / 19 / 100)) < 0.001, `d=${(tuningMidi(61, t19) - tuningMidi(60, t19)).toFixed(4)}`);
    check('tuning octave doubles freq', Math.abs(tuningFrequency(60 + 19, t19) / tuningFrequency(60, t19) - 2) < 1e-6);
    check('exportScala has header + count', exportScala(sc).includes('19\r\n') && exportScala(sc).includes('1200.000.'));
    const tunText = '! Custom Twelve\nnote 60=261.625565\nnote 61=277.182631\nnote 62=293.664768\nnote 69=440.0\nnote 72=523.251131\n';
    const tun = parseTun(tunText, 'custom.tun');
    check('.tun parser reads note frequencies', tun.tun === true && tun.noteHz.length === 128 && Math.abs(tun.noteHz[69] - 440) < 1e-6 && Math.abs(tuningFrequency(69, tun) - 440) < 1e-6);
    check('.tun interpolates missing notes', tun.noteHz[63] > tun.noteHz[62] && tun.noteHz[63] < tun.noteHz[69] && Math.abs(tuningMidi(60, tun) - 60) < 0.05);

    // ============ 2. 取樣器與世界樂器取樣庫 ============
    const off = new OfflineAudioContext(1, 4800, 48000);
    let sampleOk = 0;
    for (const P of WORLD_PRESETS) {
      const b = builtinBuffer(off, P.id);
      let nz = 0; const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i += 97) if (Math.abs(d[i]) > 1e-4) nz++;
      if (b.duration > 0.2 && nz > 10) sampleOk++;
    }
    check('world sampler 8 presets produce buffers', WORLD_PRESETS.length === 8 && sampleOk === 8, `${sampleOk}/8`);
    const smpTrack = { id: 'S', instrument: 'sampler' };
    const smp = applySamplerPreset(smpTrack, 'bowl');
    check('applySamplerPreset sets sampler zone', smpTrack.instrument === 'sampler' && smp.preset === 'bowl' && smp.zones[0].preset === 'bowl');
    const ocS = new OfflineAudioContext(1, 24000, 48000);
    const sv = scheduleSamplerNote(ocS, ocS.destination, smp, 60, 110, 0, 0.4, new Map());
    check('sampler voice returns node + release', !!sv && !!sv.src && typeof sv.release === 'function');
    const sRendered = await ocS.startRendering();
    const sd = sRendered.getChannelData(0);
    let sPeak = 0; for (let i = 0; i < sd.length; i++) sPeak = Math.max(sPeak, Math.abs(sd[i]));
    check('sampler renders audible audio', sPeak > 0.02, `peak=${sPeak.toFixed(3)}`);

    // ============ 3. Warp 標記 ============
    const wctx = new OfflineAudioContext(1, 48000, 48000);
    const oscW = wctx.createOscillator(); oscW.frequency.value = 440;
    const gw = wctx.createGain(); gw.gain.value = 0.5; oscW.connect(gw).connect(wctx.destination); oscW.start();
    const wbuf = await wctx.startRendering();
    const wOut = warpBuffer(wbuf, [{ src: 0, dst: 0 }, { src: 1, dst: 1.5 }]);
    check('warpBuffer stretches 1s -> 1.5s', Math.abs(wOut.duration - 1.5) < 0.03, `dur=${wOut.duration.toFixed(3)}`);
    const wd = wOut.getChannelData(0); let wrms = 0;
    for (let i = 0; i < wd.length; i++) wrms += wd[i] * wd[i];
    check('warp output has audio', Math.sqrt(wrms / wd.length) > 0.05);
    const ms = [{ src: 0, dst: 0 }, { src: 1, dst: 1.5 }, { src: 2, dst: 3 }];
    check('warp map src<->dest inverse', Math.abs(mapDestToSource(ms, mapSourceToDest(ms, 1.5)) - 1.5) < 1e-6);
    store.buffers = new Map([['wbuf', wbuf]]);
    const wclip = audioClip('wc', 'wbuf', 0, 1);
    ensureWarp(wclip);
    const wm = addWarpMarker(wclip, 0.5);
    check('addWarpMarker adds marker', sortedMarkers(wclip).length === 3 && !!wm);
    autoDetectWarpMarkers(wclip);
    check('autoDetectWarpMarkers keeps anchors', sortedMarkers(wclip).length >= 2);
    resetWarpMarkers(wclip);
    check('resetWarpMarkers restores anchors', wclip.warp.markers.length === 2);

    // ============ 4. Take Lanes / 多軌錄音 / Comping ============
    const bQuiet = await tone(0.1, 220, 2);
    const bLoud = await tone(0.5, 220, 2);
    store.buffers = new Map([['bQ', bQuiet], ['bL', bLoud]]);
    const tTk = audioTrack('Tk', []);
    store.project = fakeProject([tTk]);
    const c1 = audioClip('take1', 'bQ', 0, 2, { takeName: 'Take 1' });
    tTk.clips.push(c1); registerTake(tTk, c1, 0, 2);
    const c2 = audioClip('take2', 'bL', 0, 2, { takeName: 'Take 2' });
    tTk.clips.push(c2); registerTake(tTk, c2, 0, 2);
    const grp = c1.takeGroup;
    check('registerTake shares group and deactivates old', c1.takeGroup === c2.takeGroup && !!grp && c1.compActive === false && c2.compActive === true);
    const nComp = autoComp(tTk, grp, 1);
    const comps = tTk.clips.filter(c => c.isComp);
    check('autoComp slices at bar boundaries', nComp === 2 && comps.length === 2 && comps.every(c => c.compActive && c.bufferId === 'bL'), `n=${nComp}`);
    check('autoComp deactivates original takes', tTk.clips.filter(c => !c.isComp).every(c => c.compActive === false));
    setActiveTake(tTk, grp, c1.id);
    check('setActiveTake selects one take', c1.compActive === true && c2.compActive === false && comps.every(c => !c.compActive));
    tTk.clips = [c1, c2];
    setActiveTake(tTk, grp, c2.id);
    const tkOut = await engine.render({ start: 0, end: 0.5, trackIds: [tTk.id], dry: true, masterFx: false, tail: 0 });
    let tkPeak = 0; for (const v of tkOut.getChannelData(0)) tkPeak = Math.max(tkPeak, Math.abs(v));
    check('engine plays only active take', tkPeak > 0.35 && tkPeak < 0.6, `peak=${tkPeak.toFixed(3)}`);
    // 循環錄音：兩圈連續擷取 → 自動切成兩個 take（同 group、疊在循環起點）
    const recTrack = audioTrack('Rec', []);
    store.project = fakeProject([recTrack], { loop: { on: true, start: 0, end: 1 } });
    const oldCtxForRec = engine.ctx, oldLat = recorder.totalLatency, oldChunks = recorder.chunks, oldArmed = recorder.armedIds, oldLoop = recorder.loopTake, oldTake = recorder._take;
    engine.ctx = { sampleRate: 48000 };
    recorder.totalLatency = () => 0;
    recorder.armedIds = [recTrack.id];
    recorder.loopTake = { start: 0, end: 1, len: 1 };
    recorder.recFrom = 0;
    recorder.chunks = [Array.from({ length: 2 }, (_, c) => { const d = new Float32Array(96000); for (let i = 0; i < d.length; i++) d[i] = 0.2 * Math.sin(2 * Math.PI * 220 * i / 48000); return d; })];
    recorder._commit();
    engine.ctx = oldCtxForRec; recorder.totalLatency = oldLat; recorder.chunks = oldChunks; recorder.armedIds = oldArmed; recorder.loopTake = oldLoop; recorder._take = oldTake;
    const rTakes = recTrack.clips.filter(c => c.takeGroup);
    check('loop recording splits passes into takes', rTakes.length === 2 && rTakes[0].takeGroup === rTakes[1].takeGroup && rTakes.every(c => Math.abs(c.start) < 1e-6 && Math.abs(c.duration - 1) < 0.01) && rTakes[0].compActive === false && rTakes[1].compActive === true, `n=${rTakes.length}`);

    // ============ 5. 音訊修復 ============
    const rctx = new OfflineAudioContext(1, 48000, 48000);
    const rb = rctx.createBuffer(1, 48000, 48000);
    const rd = rb.getChannelData(0);
    for (let i = 0; i < 48000; i++) rd[i] = 0.28 * Math.sin(2 * Math.PI * 50 * i / 48000) + 0.02 * Math.sin(2 * Math.PI * 300 * i / 48000);
    rd[1000] = 0.95; rd[1001] = -0.95;
    for (let i = 5000; i < 5030; i++) rd[i] = 1.0;
    const before = analyzeAudio(rb);
    check('analyze detects clipping/click/hum', before.clipSamples >= 30 && before.clicks > 0 && before.humFreq === 50, JSON.stringify({clip: before.clipSamples, clicks: before.clicks, hum: before.humFreq}));
    const humAfter = deHumBuffer(rb, 50, 3);
    const ha = analyzeAudio(humAfter);
    check('deHum lowers hum level', ha.humLevel < before.humLevel * 0.5, `${before.humLevel.toFixed(5)} -> ${ha.humLevel.toFixed(5)}`);
    const clickAfter = deClickBuffer(rb, 1);
    check('deClick tames impulse spike', Math.abs(clickAfter.getChannelData(0)[1000]) < Math.abs(rd[1000]) * 0.45, `v=${clickAfter.getChannelData(0)[1000].toFixed(3)}`);
    const clipAfter = deClipBuffer(rb);
    check('deClip removes clipped flat samples', analyzeAudio(clipAfter).clipSamples < before.clipSamples);
    const nb = rctx.createBuffer(1, 48000, 48000); const nd = nb.getChannelData(0);
    let ns = 1; const nr = () => { ns = (ns * 1664525 + 1013904223) >>> 0; return ns / 4294967296 * 2 - 1; };
    for (let i = 0; i < 48000; i++) nd[i] = nr() * 0.001;
    const nrms0 = analyzeAudio(nb).rmsDb;
    const ndOut = deNoiseBuffer(nb, 0.8);
    const nrms1 = analyzeAudio(ndOut).rmsDb;
    check('deNoise attenuates low-level noise', nrms1 < nrms0 - 1, `${nrms0.toFixed(1)} -> ${nrms1.toFixed(1)} dB`);
    const rep = await repairBuffer(rb, { hum: true, clicks: true, clip: true, noise: false, spectral: true, reverb: true, humFreq: 50 });
    check('repairBuffer returns report with spectral/reverb', rep.steps.length >= 5 && rep.steps.includes('光譜降噪') && rep.steps.includes('去殘響') && rep.after.clipSamples < rep.before.clipSamples);
    // FFT 光譜降噪：對白噪音＋正弦，降噪後總能量下降且保留主要訊號
    const snb = rctx.createBuffer(1, 48000, 48000); const snd = snb.getChannelData(0);
    for (let i = 0; i < 48000; i++) snd[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / 48000) + nr() * 0.08;
    const sn0 = analyzeAudio(snb);
    const snOut = spectralDenoiseBuffer(snb, 0.7);
    const sn1 = analyzeAudio(snOut);
    check('spectralDenoise reduces noise floor RMS', sn1.rmsDb < sn0.rmsDb - 1.5, `${sn0.rmsDb.toFixed(1)} -> ${sn1.rmsDb.toFixed(1)}`);
    // 去殘響：把脈衝後の尾巴壓低
    const rvb = rctx.createBuffer(1, 48000, 48000); const rvd = rvb.getChannelData(0);
    rvd[1000] = 1;
    for (let i = 1100; i < 30000; i++) rvd[i] = (nr() * 0.3) * Math.exp(-(i - 1100) / 12000);
    const tailRms = (b) => { const d = b.getChannelData(0); let s = 0; for (let i = 6000; i < 20000; i++) s += d[i] * d[i]; return Math.sqrt(s / 14000); };
    const rvbOut = deReverbBuffer(rvb, 0.8);
    check('deReverb attenuates reverb tail', tailRms(rvbOut) < tailRms(rvb) * 0.9, `${tailRms(rvb).toFixed(4)} -> ${tailRms(rvbOut).toFixed(4)}`);

    // ============ 6. MIDI CC / Aftertouch / MPE / MIDI 2.0 ============
    store.project = fakeProject([]);
    const midiClip = {
      id: 'mc', startBeat: 0, lengthBeats: 4,
      notes: [{ p: 60, t: 0, d: 1, v: 100, ch: 1 }, { p: 64, t: 2, d: 1, v: 100, ch: 2 }],
      cc: [{ t: 0, cc: 11, val: 64, ch: 1 }],
      bend: [{ t: 0, val: 12288, ch: 1 }],
      at: [{ t: 0, val: 64, ch: 1 }],
    };
    const plainTrack = { id: 'M', kind: 'midi', transpose: 0, bendRange: 2, mpe: false };
    const evPlain = midiEvents(midiClip, 0, plainTrack);
    check('CC11 scales note velocity', evPlain[0].v < 60 && evPlain[0].v > 45 && Math.abs(evPlain[0].v - 100 * (64 / 127) * 1.07) < 8, `v=${evPlain[0].v}`);
    check('pitch bend shifts pitch', Math.abs(evPlain[0].p - 61) < 0.02, `p=${evPlain[0].p}`);
    const mpeTrack = { id: 'MP', kind: 'midi', transpose: 0, bendRange: 12, mpe: true };
    const evMpe = midiEvents(midiClip, 0, mpeTrack);
    const n1 = evMpe.find(e => Math.abs(e.s) < 1e-6), n2 = evMpe.find(e => Math.abs(e.s - 1) < 0.01);
    check('MPE per-channel bend only affects matching channel', Math.abs(n1.p - 66) < 0.05 && Math.abs(n2.p - 64) < 1e-6, `p1=${n1.p} p2=${n2.p}`);
    const wBlob = writeMidi({
      bpm: 120, sigNum: 4, sigDen: 4,
      tracks: [{
        name: 'T', channel: 0, program: 0,
        notes: [{ p: 60, t: 0, d: 1, v: 100 }, { p: 62, t: 1, d: 1, v: 90 }],
        pedal: [], cc: [{ t: 0.5, cc: 1, val: 77, ch: 0 }], at: [{ t: 0.25, val: 55, ch: 0 }],
        polyAt: [{ t: 0.75, p: 60, val: 88, ch: 0 }], bend: [{ t: 0, val: 12288, ch: 0 }],
      }],
    });
    const parsed = parseMidi(await wBlob.arrayBuffer());
    const pTr = parsed.tracks[0];
    check('MIDI roundtrip notes', pTr.notes.length === 2 && pTr.notes[0].p === 60);
    check('MIDI roundtrip CC/AT/polyAT/bend', pTr.cc.length === 1 && pTr.cc[0].val === 77 && pTr.at[0].val === 55 && pTr.polyAt[0].val === 88 && Math.abs(pTr.bend[0].val - 12288) <= 1, JSON.stringify({cc:pTr.cc.length, at:pTr.at.length, pa:pTr.polyAt.length, b:pTr.bend[0]}));
    handleMidiMessage({ data: [0xb2, 1, 99] });
    handleMidiMessage({ data: [0xe1, 0x40, 0x60] });
    handleMidiMessage({ data: [0xd3, 45, 0] });
    handleMidiMessage({ data: [0xa1, 60, 66] });
    check('handleMidiMessage updates CC/AT/bend/polyAT state', midiState.cc[1] === 99 && midiState.pressure === 45 && midiState.polyAt[60] === 66 && midiState.bend > 8192);
    let activity = 0; const actListener = () => { activity++; };
    store.on('midi-activity', actListener);
    const umpNote = encodeUmpNoteOn(0, 3, 64, 110);
    check('UMP encode 64-bit note on', umpNote.length === 2 && ((umpNote[0] >>> 28) & 0xf) === 4 && ((umpNote[0] >>> 20) & 0xf) === 9 && ((umpNote[0] >>> 16) & 0xf) === 3 && ((umpNote[0] >>> 8) & 0x7f) === 64 && (umpNote[1] & 0xffff) > 50000);
    const umpBytes = new Uint8Array([0x20, 0x90, 60, 100, ...umpNote.flatMap(w => [(w >>> 24) & 255, (w >>> 16) & 255, (w >>> 8) & 255, w & 255])]);
    const umpCount = handleUmpData(umpBytes);
    check('MIDI 2.0 UMP parsed from bytes', umpCount === 2 && umpWordsFrom(umpBytes).length === 3 && midiState.midi2 === true && activity >= 1, `count=${umpCount}`);
    // MIDI 循環錄音：兩圈各自成為 take，同一 takeGroup
    const midiRecTrack = { id: 'MR', kind: 'midi', name: 'MR', arm: true, instrument: 'piano', transpose: 0, clips: [], inserts: [], sends: [], auto: {} };
    store.project = fakeProject([midiRecTrack], { loop: { on: true, start: 0, end: 2 } });
    const oldNoteOn = engine.noteOn, oldNoteOff = engine.noteOff, oldCT = engine.currentTime;
    engine.noteOn = () => {};
    engine.noteOff = () => {};
    let fakePos = 0;
    engine.currentTime = () => fakePos;
    startMidiRecording(0, { start: 0, len: 2 });
    engine.loopCycle = 0; fakePos = 0.5; noteOn(60, 100, 1); fakePos = 1.0; noteOff(60, false, 1);
    engine.loopCycle = 1; fakePos = 0.5; noteOn(64, 100, 1); fakePos = 1.0; noteOff(64, false, 1);
    stopMidiRecording();
    engine.noteOn = oldNoteOn; engine.noteOff = oldNoteOff; engine.currentTime = oldCT;
    const mrClips = midiRecTrack.clips.filter(c => c.takeGroup);
    check('MIDI loop recording creates takes per pass', mrClips.length === 2 && mrClips[0].takeGroup === mrClips[1].takeGroup && mrClips[0].compActive === false && mrClips[1].compActive === true && mrClips[0].notes[0].p === 60 && mrClips[1].notes[0].p === 64 && Math.abs(mrClips[0].notes[0].t - 1) < 0.01, `n=${mrClips.length}`);

    // ============ 7. 外部 MIDI Clock / Mackie / HUI ============
    const mock = { id: 'mock-out', name: 'Mock Out', sent: [], send(b) { this.sent.push(Array.from(b)); } };
    setMockOutput(mock);
    setExtEnabled(true);
    setOutputId('mock-out');
    setSurface('mackie');
    mock.sent = [];
    const parsedPlay = parseSurfaceMessage([0x90, 0x5e, 127], 'mackie');
    const parsedMute = parseSurfaceMessage([0x90, 0x10, 127], 'mackie');
    const parsedFader = parseSurfaceMessage([0xe0, 0x7f, 0x7f], 'mackie');
    const parsedHui = parseSurfaceMessage([0x90, 0x0f, 127], 'hui');
    check('mackie/hui message mapping', parsedPlay?.action === 'play' && parsedMute?.action === 'mute' && parsedFader?.action === 'fader' && parsedHui?.action === 'play', JSON.stringify({parsedPlay, parsedMute, parsedFader, parsedHui}));
    check('fader14 <-> dB conversion', Math.abs(fader14ToDb(dbToFader14(-6)) - (-6)) < 0.3 && dbToFader14(0) > dbToFader14(-6));
    store.project = fakeProject([audioTrack('FT', [], { volumeDb: 0 })], { loop: { on: false, start: 0, end: 8 } });
    applySurfaceAction({ type: 'track', index: 0, action: 'fader', value: 16383 });
    check('surface fader sets track volume', store.project.tracks[0].volumeDb > 5.5 && store.project.tracks[0].volumeDb <= 6.1, `db=${store.project.tracks[0].volumeDb}`);
    applySurfaceAction({ type: 'track', index: 0, action: 'mute' });
    applySurfaceAction({ type: 'transport', action: 'cycle' });
    check('surface mute/cycle update project', store.project.tracks[0].mute === true && store.project.loop.on === true);
    check('clockIntervalMs 120bpm', Math.abs(clockIntervalMs(120) - 20.8333) < 0.01);
    setClockMode('master'); mock.sent = []; clockTick();
    check('clock master sends 0xF8', mock.sent.some(b => b[0] === 0xF8));
    setClockMode('slave'); setExtEnabled(true);
    store.project.bpm = 100;
    let tnow = 0;
    for (let i = 0; i < 32; i++) { handleExtMessage([0xF8], tnow); tnow += 20.8333; }
    check('slave clock estimates 120 BPM', Math.abs(extState.clockBpm - 120) < 0.5 && Math.abs(store.project.bpm - 120) < 0.5, `bpm=${extState.clockBpm}/${store.project.bpm}`);
    check('song position pointer units', songPositionBeats(1, 120) === 8 && songPositionBeats(0, 120) === 0);
    check('slave transport start/stop consumed', handleExtMessage([0xFA], tnow) === true && handleExtMessage([0xFC], tnow) === true);
    setSurface('off'); setClockMode('off'); setExtEnabled(false); setMockOutput(null);

    // ============ 8. 資料夾 / VCA / Bus 路由 ============
    store.project = fakeProject([], { buses: [{ name: 'Bus A', volumeDb: 0, mute: false, inserts: [] }] });
    const folder = addFolder();
    check('addFolder adds folder track', folder && folder.kind === 'folder' && store.project.tracks.some(t => t.id === folder.id));
    const chA = newTrack(1, 'audio'); chA.name = 'ChildA'; chA.parentId = folder.id; chA.volumeDb = -2;
    const chB = newTrack(2, 'audio'); chB.name = 'ChildB'; chB.parentId = folder.id; chB.mute = true;
    store.project.tracks.push(chA, chB);
    folder.volumeDb = -6;
    check('trackGainDb includes folder VCA', Math.abs(trackGainDb(chA, store.project) - (-8)) < 1e-9);
    check('cycle prevention in assignFolder', assignFolder(folder.id, folder.id) === false && isDescendant(store.project, chA.id, folder.id) && !isDescendant(store.project, folder.id, chA.id));
    const bus = addBus('Bus X');
    check('addBus extends buses and sends', bus && store.project.buses.length === 2 && chA.sends.length === 2 && chA.sends[1] === -60);
    setOutBus(chA.id, 1);
    check('setOutBus routes track to custom bus', chA.outBus === 1);
    removeBus(1);
    check('removeBus resets routing and trims sends', store.project.buses.length === 1 && chA.outBus === null && chA.sends.length === 1);
    const toneBuf = await tone(0.5, 220, 0.5);
    store.buffers = new Map([['tone', toneBuf]]);
    const bTrack = audioTrack('B1', [audioClip('bc', 'tone', 0, 0.4)], { parentId: null });
    const folder2 = newTrack(9, 'folder'); folder2.id = 'F2'; folder2.volumeDb = -6; folder2.parentId = null;
    bTrack.parentId = 'F2';
    store.project = fakeProject([folder2, bTrack]);
    const outVca = await engine.render({ start: 0, end: 0.3, dry: true, masterFx: false, tail: 0 });
    let pkVca = 0; for (const v of outVca.getChannelData(0)) pkVca = Math.max(pkVca, Math.abs(v));
    check('engine render applies folder VCA gain', pkVca > 0.14 && pkVca < 0.22, `peak=${pkVca.toFixed(3)}`);
    folder2.mute = true;
    const outMuted = await engine.render({ start: 0, end: 0.3, dry: true, masterFx: false, tail: 0 });
    let pkMuted = 0; for (const v of outMuted.getChannelData(0)) pkMuted = Math.max(pkMuted, Math.abs(v));
    check('folder mute silences children', pkMuted < 0.01, `peak=${pkMuted.toFixed(3)}`);

    // ============ 9. IR 卷積殘響 ============
    const ictx = new OfflineAudioContext(2, 48000, 48000);
    let irOk = 0;
    for (let i = 0; i < 5; i++) {
      const b = convolutionImpulse(ictx, i);
      if (b && b.length > 100 && (b.getChannelData(0).some(v => Math.abs(v) > 1e-5))) irOk++;
    }
    check('5 built-in convolution IRs generated', irOk === 5, `${irOk}/5`);
    const descIr = { id: 'ir_fx', type: 'ir', on: true, params: newFx('ir').params };
    descIr.params.preset = 1; descIr.params.mix = 100; descIr.params.norm = true;
    const fxIr = buildFx(ictx, descIr, 120);
    check('IR FX has convolver with buffer', !!fxIr.conv && !!fxIr.irBuffer() && fxIr.irBuffer().duration > 1, `dur=${fxIr.irBuffer()?.duration}`);
    const userIr = await tone(0.1, 500, 0.3);
    store.buffers = new Map([['irUser', userIr]]);
    descIr.params.preset = 5; descIr.params.irBufferId = 'irUser';
    fxIr.set(descIr.params, 120);
    check('IR FX loads user IR buffer', fxIr.irBuffer() === userIr);
    fxIr.dispose();

    // ============ 10. 交換格式 ============
    store.project = fakeProject([
      audioTrack('G1', [audioClip('gc', 'tone', 0, 2)], { name: 'Guitar' }),
      audioTrack('G2', [audioClip('dc', 'tone', 1, 1)], { name: 'Drum' }),
    ], { name: 'Exchange Test', bpm: 110 });
    const markersT = projectTrackMarkers(store.project);
    check('projectTrackMarkers sorts by start', markersT.length === 2 && markersT[0].name === 'Guitar' && markersT[1].start === 1);
    const cue = buildCueText(store.project, 'ex', markersT);
    check('CUE sheet content', fmtCueTime(65.5) === '01:05:37' && cue.includes('FILE "ex.wav" WAVE') && cue.includes('TRACK 01 AUDIO') && cue.includes('INDEX 01 00:00:00') && cue.includes('INDEX 01 00:01:00'));
    const aafXml = buildAafXml(store.project, markersT, { sampleRate: 48000, duration: 3 });
    const aafDoc = new DOMParser().parseFromString(aafXml, 'application/xml');
    check('AAF XML well-formed', !aafDoc.querySelector('parsererror') && aafDoc.querySelectorAll('Track').length === 2 && aafDoc.querySelector('AAFExchange')?.getAttribute('project') === 'Exchange Test');
    check('EDL contains clips', buildEdlText(store.project, markersT).includes('TITLE: Exchange Test') && buildEdlText(store.project, markersT).includes('FROM CLIP NAME: Guitar'));
    const ddp = buildDdpDescriptors(store.project, markersT, { sampleRate: 44100, duration: 3 });
    check('DDP descriptors', ddp.ddpId.length === 128 && ddp.ddpId.startsWith('DDP 2.00') && ddp.pqdescr.includes('INDEX 01') && ddp.ddpms.includes('SONGS 2') && ddp.toc.startsWith('TOC 01'));
    check('raw PCM16 size stereo frames', encodeRawPcm16({ numberOfChannels: 2, length: 100, getChannelData: () => new Float32Array(100) }).length === 400);
    const dpXml = buildDawprojectXml(store.project, markersT.map(t => ({ ...t, buffer: null })), { sampleRate: 48000, duration: 3 });
    const dpDoc = new DOMParser().parseFromString(dpXml, 'application/xml');
    check('DAWproject project.xml well-formed', !dpDoc.querySelector('parsererror') && dpDoc.querySelectorAll('Track').length === 2 && dpDoc.querySelectorAll('Clip').length === 2 && dpDoc.querySelector('Audio')?.getAttribute('file')?.startsWith('audio/'));
    const metaXml = buildDawprojectMetadata(store.project);
    check('DAWproject metadata.xml well-formed', !new DOMParser().parseFromString(metaXml, 'application/xml').querySelector('parsererror') && metaXml.includes('<Title>Exchange Test</Title>'));

    // ============ 11. 交換格式實際輸出（攔截下載） ============
    store.buffers = new Map([['tone', toneBuf]]);
    const oldCreate = URL.createObjectURL, oldClick = HTMLAnchorElement.prototype.click, oldRevoke = URL.revokeObjectURL;
    let lastBlob = null;
    URL.createObjectURL = b => { lastBlob = b; return 'blob:finalcheck'; };
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = function () {};
    try {
      const cueRes = await exportInterchange('cue', { range: 'all', sampleRate: 48000 });
      const cueZip = await window.JSZip.loadAsync(lastBlob);
      check('exportInterchange CUE downloads zip with cue+wav', cueRes.tracks === 2 && !!cueZip.file('Exchange Test.cue') && !!cueZip.file('Exchange Test.wav'));
      lastBlob = null;
      const ddpRes = await exportInterchange('ddp', { range: 'all' });
      const ddpZip = await window.JSZip.loadAsync(lastBlob);
      check('exportInterchange DDP zip contains DDP descriptors + IMAGE.DAT', ddpRes.format === 'ddp' && !!ddpZip.file('DDPID') && !!ddpZip.file('PQDESCR') && !!ddpZip.file('IMAGE.DAT') && !!ddpZip.file('SONGS'));
      lastBlob = null;
      const aafRes = await exportInterchange('aaf', { range: 'all', sampleRate: 48000 });
      const aafBlob = lastBlob;
      const aafZip = await window.JSZip.loadAsync(lastBlob);
      check('exportInterchange AAF zip contains XML/EDL/audio', aafRes.format === 'aaf' && !!aafZip.file('meta/AAF.xml') && !!aafZip.file('meta/EDL.txt') && Object.keys(aafZip.files).some(n => n.startsWith('audio/')));
      lastBlob = null;
      const dpRes = await exportInterchange('dawproject', { range: 'all', sampleRate: 48000 });
      const dpBlob = lastBlob;
      const dpZip = await window.JSZip.loadAsync(lastBlob);
      const px = await dpZip.file('project.xml')?.async('string');
      check('exportInterchange DAWproject zip contains project.xml/audio', dpRes.format === 'dawproject' && !!px && px.includes('<Project') && !!dpZip.file('metadata.xml') && Object.keys(dpZip.files).some(n => n.startsWith('audio/')));
      // 匯入回專案（append 測試軌，之後還原）
      const beforeTracks = store.project.tracks.length;
      const impDp = await importInterchangeFile(new File([dpBlob], 'roundtrip.dawproject'));
      const impAaf = await importInterchangeFile(new File([aafBlob], 'roundtrip.aaf'));
      check('DAWproject import restores tracks/clips', impDp.format === 'dawproject' && impDp.tracks === 2 && impDp.clips === 2 && store.project.tracks.length === beforeTracks + 4);
      check('AAF package import restores tracks/clips', impAaf.format === 'aaf' && impAaf.tracks === 2 && impAaf.clips === 2, JSON.stringify(impAaf));
      store.project.tracks.splice(beforeTracks);
    } finally {
      URL.createObjectURL = oldCreate; HTMLAnchorElement.prototype.click = oldClick; URL.revokeObjectURL = oldRevoke;
    }

    // ============ 12. migration ============
    const oldP = { version: 6, bpm: 120, tracks: [{ id: 't', kind: 'audio', clips: [] }] };
    migrateProject(oldP);
    check('migrateProject fills new fields', oldP.version === 7 && oldP.tracks[0].parentId === null && oldP.tracks[0].outBus === null && oldP.tuning === null && oldP.tracks[0].mpe === false);
  } catch (e) {
    fatal = e && e.stack ? e.stack : String(e);
  } finally {
    store.project = oldProject;
    store.buffers = oldBuffers;
    store.bufferMeta = oldMeta;
    store.selection = oldSelection;
  }

  const failed = checks.filter(c => !c.pass);
  const ok = !fatal && failed.length === 0;
  document.title = ok ? 'PASS ' + checks.length : 'FAIL';
  out.textContent = (ok ? 'PASS\n' : 'FAIL' + (fatal ? ' FATAL: ' + fatal : '') + '\n') +
    checks.map(c => `- ${c.pass ? 'PASS' : 'FAIL'} ${c.name}${c.pass ? '' : ' (' + c.detail + ')'}`).join('\n');
})();
