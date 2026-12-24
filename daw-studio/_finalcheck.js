// 最終功能回歸檢查：資料夾／VCA／Bus、取樣器、Scala、Warp、Take Lanes／Comping、
// MIDI CC／Aftertouch／MPE／MIDI 2.0、外部 MIDI Clock／Mackie／HUI、IR 卷積、音訊修復、交換格式。
import { store, newProject, newTrack, migrateProject, newMidiClip, clipStart, clipDur } from './js/state.js';
import { engine, midiEvents, trackGainDb } from './js/engine.js';
import { parseScala, parseTun, parseKbm, applyKbm, tuningFrequency, tuningMidi, blockTuning, BUILTIN_TUNINGS, exportScala } from './js/tuning.js';
import { WORLD_PRESETS, builtinBuffer, samplerVoice, scheduleSamplerNote, applySamplerPreset, DEFAULT_SAMPLER, zoneForMidi, detectSlices } from './js/sampler.js';
import { warpBuffer, mapSourceToDest, mapDestToSource, addWarpMarker, autoDetectWarpMarkers, resetWarpMarkers, ensureWarp, sortedMarkers } from './js/warp.js';
import { registerTake, autoComp, setActiveTake, cycleTakeAt, takeClips, groupsOf } from './js/takes.js';
import { analyzeAudio, deHumBuffer, deClickBuffer, deClipBuffer, deNoiseBuffer, spectralDenoiseBuffer, deReverbBuffer, repairBuffer } from './js/audio-repair.js';
import { parseMidi, writeMidi } from './js/midifile.js';
import { handleMidiMessage, handleUmpData, encodeUmpNoteOn, umpWordsFrom, startMidiRecording, stopMidiRecording, noteOn, noteOff, midiState } from './js/midi-input.js';
import {
  parseSurfaceMessage, applySurfaceAction, dbToFader14, fader14ToDb, handleExtMessage,
  clockIntervalMs, extState, setMockOutput, setExtEnabled, setClockMode, setSurface,
  setOutputId, sendSurfaceFeedback, clockTick, songPositionBeats, setMtcOut, sendMtcFull, mtcTick, stopMtcOut,
} from './js/ext-midi.js';
import { addFolder, assignFolder, addBus, removeBus, setOutBus, isDescendant, toggleCollapse } from './js/routing.js';
import {
  buildCueText, buildAafXml, buildEdlText, buildDdpDescriptors, buildDawprojectXml,
  buildDawprojectMetadata, encodeRawPcm16, projectTrackMarkers, fmtCueTime,
} from './js/interchange.js';
import { convolutionImpulse, buildFx, newFx } from './js/effects.js';
import { recorder } from './js/recorder.js';
import { exportInterchange, importInterchangeFile } from './js/interchange.js';
import { buildSliceData } from './js/slice-ui.js';
import { quantizeToGroove, buildArpeggio, buildStepNotes, GROOVES } from './js/pattern-tools.js';
import { melodyToNotes, drumsToNotes, analyzeChords } from './js/audio-to-midi.js';
import { auditMix } from './js/mix-audit.js';
import { parseSubtitles, buildSrt, buildVtt, importSubtitles, projectSubtitleCues } from './js/subtitles.js';
import { buildMp4 } from './js/mp4-writer.js';
import { startLearn, cancelLearn, midiLearnIncomingForTest, getBindings, clearBindings, applyMidiLearn } from './js/midi-learn.js';
import { setMidiOutMock, midiOutSent, midiOutNoteOn, midiOutScheduleNote, cancelMidiOutTimers } from './js/midi-out.js';
import { rememberRecentProject, recentProjects } from './js/project-io.js';
import {
  tempoMapOf, beatToSec, secToBeat, tempoAtBeat, nextBeatSec,
  setTempoChange, removeTempoChange, clearTempoMap, setBaseBpm, tempoMapFromMidi, tempoMapToMidi, barBeatAtSec,
} from './js/tempo.js';
import { secToMtc, mtcToSec, encodeMtcQuarterFrames, decodeMtcQuarterFrames, MtcDecoder, mtcMessage } from './js/mtc.js';
import { LOOPS, LOOP_CATEGORIES, buildLoop, listLoops, insertLoop, toggleLoopFavorite, favoriteLoops } from './js/loops.js';
import {
  chaptersOf, addChapter, removeChapter, chaptersFromSections, chaptersFromSubtitles,
  buildChaptersText, buildChaptersSrt, buildShowNotes, applyPodcastChain, applyPodcastMasterTarget, fmtChapterStamp,
} from './js/podcast.js';
import {
  defaultAdvSynth, normalizeAdvSynth, wavetableSamples, makePeriodicWave, ADV_PRESETS,
  applyAdvPreset, getAdvSynth, startAdvVoice, scheduleAdvNote, advSynthTail, normalizeMatrix,
  WAVETABLE_PRESETS, HARMONICS,
} from './js/adv-synth.js';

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
    check('world sampler 16 presets produce buffers', WORLD_PRESETS.length === 16 && sampleOk === 16, `${sampleOk}/16`);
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

    // ============ 12. 第三批補完功能 ============
    // 12a. Scala .kbm 鍵盤映射
    const twelve = { name: '12', cents: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100], period: 1200, refMidi: 60, refHz: 261.625565 };
    const kbmLin = parseKbm('Linear Map\n0\n127\n60\n69\n440\n12\n-1\n0\n', 'linear.kbm');
    const tKbm = applyKbm(twelve, kbmLin);
    check('.kbm linear mapping: A4=440, C4~261.63, A3=220', Math.abs(tuningFrequency(69, tKbm) - 440) < 1e-4 && Math.abs(tuningFrequency(60, tKbm) - 261.625565) < 1e-3 && Math.abs(tuningFrequency(57, tKbm) - 220) < 1e-3, `${tuningFrequency(69, tKbm).toFixed(3)}/${tuningFrequency(57, tKbm).toFixed(3)}`);
    const kbmMap = parseKbm('Tiny Map\n60\n61\n60\n60\n261.625565\n12\n-1\n2\n0\n2\n', 'tiny.kbm');
    const tKbm2 = applyKbm(twelve, kbmMap);
    check('.kbm explicit key->degree mapping', kbmMap.kbm.map.length === 2 && Math.abs(tuningFrequency(60, tKbm2) - 261.625565) < 1e-3 && Math.abs(tuningFrequency(61, tKbm2) - 261.625565 * Math.pow(2, 200 / 1200)) < 1e-2, `f61=${tuningFrequency(61, tKbm2).toFixed(3)}`);
    let kbmGuard = false; try { applyKbm(null, kbmLin); } catch (_) { kbmGuard = true; }
    check('.kbm requires loaded scale', kbmGuard);

    // 12b. MIDI Learn
    store.project = fakeProject([audioTrack('ML1')]);
    clearBindings();
    const mlVolHi = applyMidiLearn('track|ML1|volume', 1) && Math.abs(store.track('ML1').volumeDb - 6) < 1e-6;
    const mlVolLo = applyMidiLearn('track|ML1|volume', 0) && Math.abs(store.track('ML1').volumeDb + 60) < 1e-6;
    const mlPan = applyMidiLearn('track|ML1|pan', 0.5) && store.track('ML1').pan === 0;
    check('MIDI Learn maps volume/pan parameters', mlVolHi && mlVolLo && mlPan);
    startLearn('track|ML1|volume', 'ML1 volume');
    const mlCaught = midiLearnIncomingForTest([0xB0 | 2, 7, 64]);
    const mlBound = getBindings();
    const mlApplied = midiLearnIncomingForTest([0xB0 | 2, 7, 127]) && Math.abs(store.track('ML1').volumeDb - 6) < 1e-6;
    check('MIDI Learn captures CC and drives bound param', mlCaught && mlBound.length === 1 && mlBound[0].type === 'cc' && mlBound[0].ch === 2 && mlBound[0].num === 7 && mlApplied, JSON.stringify(mlBound));
    cancelLearn(); clearBindings();
    check('MIDI Learn clearBindings empties bindings', getBindings().length === 0);

    // 12c. 外部 MIDI 輸出（mock port）
    const mSent = [];
    const mockPort = { id: 'mock-out', name: 'Mock Synth', send: bytes => mSent.push(bytes) };
    setMidiOutMock(mockPort);
    const moOn = midiOutNoteOn('mock-out', 1, 60, 100);
    check('MIDI Out sends note on bytes', moOn && mSent.length === 1 && mSent[0][0] === 0x91 && mSent[0][1] === 60 && mSent[0][2] === 100, JSON.stringify(mSent));
    midiOutScheduleNote('mock-out', 0, 64, 90, 0, 0.03);
    await new Promise(r => setTimeout(r, 80));
    check('MIDI Out scheduled note sends on then off', mSent.some(b => b[0] === 0x90 && b[1] === 64) && mSent.some(b => b[0] === 0x80 && b[1] === 64), JSON.stringify(mSent));
    cancelMidiOutTimers(); setMidiOutMock(null);

    // 12d. Step Sequencer / Arpeggiator / Groove Quantize
    const gq = quantizeToGroove([{ p: 60, t: 0.25, d: 0.25, v: 100 }], { grooveId: 'swing8', grid: 0.25, strength: 1 });
    const gqs = quantizeToGroove([{ p: 60, t: 0.25, d: 0.25, v: 100 }], { grooveId: 'straight', grid: 0.25, strength: 1 });
    check('Groove quantize swing shifts off-beat', GROOVES.length >= 8 && Math.abs(gq[0].t - 0.335) < 1e-6 && Math.abs(gqs[0].t - 0.25) < 1e-9, `t=${gq[0].t}`);
    const arpUp = buildArpeggio({ root: 60, quality: 'maj', pattern: 'up', rate: 0.25, bars: 1, sigNum: 4 });
    const arpChord = buildArpeggio({ root: 60, quality: 'maj', pattern: 'chord', rate: 0.5, bars: 1, sigNum: 4 });
    check('Arpeggiator builds up sequence', arpUp.lengthBeats === 4 && arpUp.notes.length === 16 && arpUp.notes[0].p === 60 && arpUp.notes[1].p === 64 && arpUp.notes[3].p === 60, `${arpUp.notes.length}/${arpUp.notes[1]?.p}`);
    check('Arpeggiator chord pattern stacks tones', arpChord.notes.length === 24 && arpChord.notes[0].t === 0 && arpChord.notes[1].p === 64 && arpChord.notes[2].p === 67, `${arpChord.notes.length}`);
    const stp = buildStepNotes([{ on: true }, { on: false }, { on: true, accent: true }], { note: 60, rate: 0.25, bars: 2 });
    check('Step sequencer expands looped steps + accent', stp.notes.length === 4 && stp.lengthBeats === 1.5 && stp.notes[1].v === 122 && Math.abs(stp.notes[2].t - 0.75) < 1e-9, `${stp.notes.length}/${stp.lengthBeats}`);

    // 12e. 音訊轉 MIDI（合成測試音）
    const mkBuf = (sec, fn, ch = 1, sr = 48000) => {
      const b = new AudioBuffer({ numberOfChannels: ch, length: Math.round(sec * sr), sampleRate: sr });
      for (let c = 0; c < ch; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = fn(i / sr, c, i); }
      return b;
    };
    const melBuf = mkBuf(0.8, t => {
      const env = Math.min(1, t / 0.03) * Math.min(1, (t < 0.4 ? 0.4 - t : 0.8 - t) / 0.03);
      return 0.45 * env * Math.sin(2 * Math.PI * (t < 0.4 ? 440 : 660) * t);
    });
    const melRes = melodyToNotes(melBuf, { bpm: 120, grid: 0 });
    const melPs = new Set(melRes.notes.map(n => n.p));
    check('melodyToNotes detects A4 then E5', melRes.notes.length >= 2 && melPs.has(69) && melPs.has(76), JSON.stringify(melRes.notes.map(n => n.p)));
    const drumBuf = mkBuf(1.2, t => {
      let v = 0;
      const burst = (at, amp, decay, f1, f2 = 0) => { if (t >= at) { const dt = t - at; const e = Math.exp(-dt * decay); v += amp * e * (Math.sin(2 * Math.PI * f1 * dt) + (f2 ? 0.5 * Math.sin(2 * Math.PI * f2 * dt) : 0)); } };
      burst(0.1, 0.9, 25, 55); burst(0.3, 0.6, 35, 900, 1400); burst(0.5, 0.9, 25, 55);
      burst(0.7, 0.5, 70, 7500); burst(0.9, 0.6, 35, 900, 1400); burst(1.1, 0.5, 70, 7500);
      return Math.max(-1, Math.min(1, v));
    });
    const drumRes = drumsToNotes(drumBuf, { bpm: 120, grid: 0 });
    const drumPs = new Set(drumRes.notes.map(n => n.p));
    check('drumsToNotes detects kick/snare/hat', drumRes.notes.length >= 4 && drumPs.has(36) && drumPs.has(38) && drumPs.has(42), JSON.stringify(drumRes.notes.map(n => n.p)));
    const chordBuf = mkBuf(1.1, t => 0.3 * (Math.sin(2 * Math.PI * 261.6256 * t) + Math.sin(2 * Math.PI * 329.6276 * t) + Math.sin(2 * Math.PI * 392.0 * t)));
    const chordRes = analyzeChords(chordBuf, { bpm: 120, resolution: 1 });
    check('analyzeChords detects C major', chordRes.chords.length >= 1 && chordRes.chords[0].root === 0 && chordRes.chords[0].q === 'maj', JSON.stringify(chordRes.chords));

    // 12f. 取樣器反向／力度層／Round Robin／切片
    const zSoft = { id: 'zs', low: 0, high: 127, velLow: 0, velHigh: 60, root: 60, name: 'soft' };
    const zLoud = { id: 'zl', low: 0, high: 127, velLow: 61, velHigh: 127, root: 60, name: 'loud' };
    const velSmp = { zones: [zSoft, zLoud], attack: 0.003, release: 0.08 };
    check('Sampler selects velocity layer', zoneForMidi(velSmp, 60, 30).name === 'soft' && zoneForMidi(velSmp, 60, 100).name === 'loud');
    const rrGroup = 'rr' + Math.random().toString(36).slice(2, 7);
    const rrSmp = { zones: [
      { id: 'rr1', low: 0, high: 127, velLow: 0, velHigh: 127, root: 60, name: 'R1', roundRobinGroup: rrGroup },
      { id: 'rr2', low: 0, high: 127, velLow: 0, velHigh: 127, root: 60, name: 'R2', roundRobinGroup: rrGroup },
    ] };
    const rrPicks = [zoneForMidi(rrSmp, 60, 100).name, zoneForMidi(rrSmp, 60, 100).name, zoneForMidi(rrSmp, 60, 100).name].join(',');
    check('Sampler round robin alternates zones', rrPicks === 'R1,R2,R1', rrPicks);
    const revBuf = new AudioBuffer({ numberOfChannels: 1, length: 4, sampleRate: 48000 });
    revBuf.copyToChannel(Float32Array.of(0.1, 0.2, 0.3, 0.4), 0);
    const revSmp = { zones: [{ id: 'rz', bufferId: 'revbuf', root: 60, low: 0, high: 127, gainDb: 0, pan: 0, tuneCents: 0, reverse: true }], attack: 0.001, release: 0.05 };
    const ocRev = new OfflineAudioContext(1, 480, 48000);
    const vRev = samplerVoice(ocRev, ocRev.destination, revSmp, 60, 127, 0, new Map([['revbuf', revBuf]]));
    check('Sampler reverse plays buffer backwards', !!vRev.buffer && Math.abs(vRev.buffer.getChannelData(0)[0] - 0.4) < 1e-6 && Math.abs(vRev.buffer.getChannelData(0)[3] - 0.1) < 1e-6);
    const slBuf = new AudioBuffer({ numberOfChannels: 1, length: 48000, sampleRate: 48000 });
    const slData = buildSliceData(slBuf, { count: 4, root: 60, grid: 0.25, bufferId: 'revbuf' });
    check('Slice to MIDI builds zones + trigger notes', slData.zones.length === 4 && slData.notes.length === 4 && slData.zones[3].root === 63 && slData.lengthBeats === 1, `${slData.zones.length}/${slData.lengthBeats}`);
    const hitBuf = mkBuf(1.0, t => {
      let v = 0;
      for (const at of [0.2, 0.5, 0.8]) if (t >= at && t < at + 0.04) v += 0.8 * Math.exp(-(t - at) * 70) * Math.sin(2 * Math.PI * 1000 * (t - at));
      return v;
    });
    const slDet = detectSlices(hitBuf);
    check('detectSlices finds transient cuts', slDet.length >= 3, `n=${slDet.length}`);

    // 12g. AI 混音健檢
    const clipMix = mkBuf(0.3, () => 1.0);
    const clipAudit = auditMix(clipMix, [], { loudness: { integrated: -8, truePeakDb: 0 } });
    check('Mix audit flags clipping + loudness', clipAudit.metrics.clipSamples > 0 && clipAudit.issues.some(i => i.code === 'clipping') && clipAudit.issues.some(i => i.code === 'loudness') && clipAudit.score < 100, `score=${clipAudit.score}`);
    const phaseMix = mkBuf(0.3, (t, c) => (c === 0 ? 0.5 : -0.5) * Math.sin(2 * Math.PI * 440 * t), 2);
    const phaseAudit = auditMix(phaseMix, [], { loudness: { integrated: -14, truePeakDb: -3 } });
    check('Mix audit detects out-of-phase stereo', phaseAudit.metrics.corr < -0.9 && phaseAudit.issues.some(i => i.code === 'phase') && phaseAudit.issues.some(i => i.code === 'mono'), `corr=${phaseAudit.metrics.corr.toFixed(3)}`);
    const sameTone = await tone(0.3, 440, 0.3);
    const maskAudit = auditMix(sameTone, [{ name: 'A', buffer: sameTone }, { name: 'B', buffer: sameTone }], { loudness: { integrated: -14, truePeakDb: -3 } });
    check('Mix audit reports spectral masking', maskAudit.issues.some(i => i.code === 'masking'), JSON.stringify(maskAudit.issues.map(i => i.code)));

    // 12h. 字幕 SRT / WebVTT
    const srtIn = '1\n00:00:01,000 --> 00:00:02,500\nHello <i>world</i>\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond line\n';
    const cueParsed = parseSubtitles(srtIn);
    check('parseSubtitles SRT strips tags + sorts', cueParsed.length === 2 && cueParsed[0].start === 1 && cueParsed[0].end === 2.5 && cueParsed[0].text === 'Hello world' && cueParsed[1].text === 'Second line', JSON.stringify(cueParsed));
    const srtOut = buildSrt(cueParsed), vttOut = buildVtt(cueParsed);
    check('buildSrt/buildVtt roundtrip', srtOut.includes('00:00:01,000 --> 00:00:02,500') && vttOut.startsWith('WEBVTT') && parseSubtitles(vttOut).length === 2);
    store.project = fakeProject([]);
    const subImp = importSubtitles(srtIn, { replace: true });
    check('importSubtitles creates sub track + clips', subImp.track.kind === 'sub' && subImp.cues === 2 && subImp.track.clips.length === 2 && projectSubtitleCues().length === 2 && projectSubtitleCues()[0].start === 1);

    // 12i. 純音訊 M4A 封裝
    const m4aBytes = buildMp4({
      width: 0, height: 0, fps: 30, videoSamples: [], avcC: null,
      audio: { sampleRate: 48000, channels: 2, asc: Uint8Array.of(0x11, 0x90), bitrate: 192000, samples: [
        { data: Uint8Array.of(1, 2, 3), duration: 1024 }, { data: Uint8Array.of(4, 5), duration: 1024 },
      ] },
    });
    const m4aTag = Array.from(m4aBytes).map(c => String.fromCharCode(c)).join('');
    check('buildMp4 audio-only writes M4A ftyp/moov/mp4a/mdat', m4aBytes.length > 200 && m4aTag.includes('ftyp') && m4aTag.includes('M4A ') && m4aTag.includes('moov') && m4aTag.includes('mp4a') && m4aTag.includes('mdat') && !m4aTag.includes('avc1'), `len=${m4aBytes.length}`);

    // 12j. 最近專案
    try {
      localStorage.removeItem('daw.recent');
      store.project = fakeProject([audioTrack('RC1')], { name: 'RecentCheck' });
      rememberRecentProject();
      const rec = recentProjects();
      check('recentProjects remembers saved project', rec.length === 1 && rec[0].name === 'RecentCheck' && rec[0].tracks === 1 && rec[0].clips === 0, JSON.stringify(rec));
      localStorage.removeItem('daw.recent');
    } catch (_) { check('recentProjects remembers saved project', false, 'localStorage unavailable'); }

    // ============ 12k. 速度地圖（Tempo Map）與 MIDI 速度事件 ============
    const tp = { bpm: 120, sigNum: 4, tempoMap: [{ beat: 0, bpm: 120 }, { beat: 16, bpm: 60 }] };
    check('tempo map beatToSec piecewise', Math.abs(beatToSec(tp, 16) - 8) < 1e-9 && Math.abs(beatToSec(tp, 20) - 12) < 1e-9 && Math.abs(beatToSec(tp, 0)) < 1e-9);
    check('tempo map secToBeat inverse', Math.abs(secToBeat(tp, 12) - 20) < 1e-9 && Math.abs(secToBeat(tp, 8) - 16) < 1e-9);
    check('tempo map tempoAtBeat + nextBeatSec', tempoAtBeat(tp, 15) === 120 && tempoAtBeat(tp, 16) === 60 && Math.abs(nextBeatSec(tp, 8.1) - 9) < 1e-6);
    check('tempo map barBeatAtSec', JSON.stringify(barBeatAtSec(tp, 9, 4)) === JSON.stringify({ bar: 4, beat: 1, frac: 0, beats: 17 }));
    const tp2 = { bpm: 120, tempoMap: [{ beat: 0, bpm: 120 }] };
    setTempoChange(tp2, 16, 90);
    check('setTempoChange adds change and clamps base bpm', tempoMapOf(tp2).length === 2 && tp2.bpm === 120 && Math.abs(beatToSec(tp2, 20) - (8 + 4 * 60 / 90)) < 1e-9);
    removeTempoChange(tp2, 16);
    setBaseBpm(tp2, 100);
    check('removeTempoChange + setBaseBpm', tempoMapOf(tp2).length === 1 && tp2.bpm === 100 && tempoAtBeat(tp2, 99) === 100);
    clearTempoMap(tp2);
    const midiTempos = tempoMapFromMidi([{ tick: 0, uspq: 500000 }, { tick: 960, uspq: 400000 }], 480, 120);
    const midiTempoOut = tempoMapToMidi({ bpm: 120, tempoMap: midiTempos }, 480);
    check('MIDI tempo meta events ↔ tempo map', midiTempos.length === 2 && Math.abs(midiTempos[0].bpm - 120) < 1e-3 && Math.abs(midiTempos[1].bpm - 150) < 1e-3 && midiTempos[1].beat === 2 && midiTempoOut.map(x => x.tick).join(',') === '0,960');
    store.project = fakeProject([], { bpm: 120, tempoMap: [{ beat: 0, bpm: 120 }, { beat: 16, bpm: 60 }] });
    const TMT = newTrack(0, 'midi'); TMT.id = 'TMT'; TMT.instrument = 'piano';
    const tmClip = newMidiClip(16, 8, [{ p: 60, t: 0, d: 4, v: 100 }, { p: 64, t: 4, d: 4, v: 100 }]);
    TMT.clips.push(tmClip);
    store.project.tracks = [TMT];
    const tmEvents = midiEvents(tmClip);
    check('tempo map drives MIDI clip seconds/projectEnd', Math.abs(clipStart(tmClip) - 8) < 1e-6 && Math.abs(clipDur(tmClip) - 8) < 1e-6 && Math.abs(store.projectEnd() - 16) < 1e-6);
    check('tempo map drives midiEvents note seconds', tmEvents.length === 2 && Math.abs(tmEvents[0].s - 8) < 1e-6 && Math.abs(tmEvents[0].e - 12) < 1e-6 && Math.abs(tmEvents[1].s - 12) < 1e-6 && Math.abs(tmEvents[1].e - 16) < 1e-6, JSON.stringify(tmEvents.map(e => [e.s, e.e])));
    const tempoBlob = writeMidi({ bpm: 120, sigNum: 4, sigDen: 4, ppq: 480, tempoMap: tp.tempoMap, tracks: [{ name: 'TempoTest', channel: 0, notes: [{ p: 60, t: 16, d: 2, v: 100 }] }] });
    const tempoParsed = parseMidi(await tempoBlob.arrayBuffer());
    check('MIDI file write/parse preserves tempo map', tempoParsed.tempoChanges === 2 && tempoParsed.tempoMap.length === 2 && Math.abs(tempoParsed.tempoMap[1].bpm - 60) < 1e-3 && Math.abs(tempoParsed.tempoMap[1].beat - 16) < 1e-6 && tempoParsed.tracks[0].notes[0].t === 16, JSON.stringify(tempoParsed.tempoMap));

    // ============ 12l. MIDI Time Code（MTC）============
    const mtcTc = secToMtc(3661.5, 25);
    const mtcBytes = encodeMtcQuarterFrames(mtcTc);
    const mtcBack = decodeMtcQuarterFrames(mtcBytes);
    check('MTC timecode conversion + quarter frames', mtcTc.hours === 1 && mtcTc.minutes === 1 && mtcTc.seconds === 1 && mtcTc.frames === 12 && mtcBytes.length === 8 && mtcBack.hours === 1 && mtcBack.minutes === 1 && mtcBack.seconds === 1 && mtcBack.frames === 12 && mtcBack.fps === 25);
    check('MTC seconds roundtrip', Math.abs(mtcToSec({ ...mtcTc, fps: 25 }) - 3661.48) < 0.04);
    let mdecGot = null; const mdec = new MtcDecoder();
    for (const b of mtcBytes) mdecGot = mdec.feed([0xf1, b]);
    check('MTC decoder state machine', !!mdecGot && mdecGot.frames === 12 && mdecGot.seconds === 1);
    const mtcMock = { id: 'mock-mtc', name: 'Mock MTC', sent: [], send(b) { this.sent.push(Array.from(b)); } };
    setMockOutput(mtcMock); setExtEnabled(true); setOutputId('mock-mtc');
    setMtcOut(true, 25); stopMtcOut(); mtcMock.sent = [];
    const sentTc = sendMtcFull(2);
    check('MTC master sends 8 quarter-frame messages', mtcMock.sent.length === 8 && mtcMock.sent.every(b => b[0] === 0xf1) && sentTc.seconds === 2 && decodeMtcQuarterFrames(mtcMock.sent.map(b => b[1])).seconds === 2, JSON.stringify(mtcMock.sent));
    const mtcBefore = mtcMock.sent.length;
    mtcTick();
    check('MTC mtcTick advances quarter-frame phase', mtcMock.sent.length === mtcBefore + 1 && extState.mtcPhase === 1, `${mtcMock.sent.length}/${mtcBefore}/${extState.mtcPhase}`);
    stopMtcOut(); setMtcOut(false); setExtEnabled(false); setMockOutput(null);

    // ============ 12m. 循環素材庫（Loops）============
    let loopsOk = LOOPS.length >= 14 && LOOP_CATEGORIES.length >= 4;
    let loopsNoteCount = 0;
    for (const l of LOOPS) {
      const b = buildLoop(l.id);
      if (!b || b.lengthBeats !== l.bars * 4 || !b.tracks.length) { loopsOk = false; continue; }
      for (const tr of b.tracks) {
        if (!tr.notes.length) loopsOk = false;
        for (const nt of tr.notes) {
          loopsNoteCount++;
          if (!(nt.p >= 0 && nt.p <= 127 && nt.t >= 0 && nt.d > 0 && nt.t + nt.d <= b.lengthBeats + 1e-6)) loopsOk = false;
        }
      }
    }
    check('built-in loop library has 15 valid loops', loopsOk && LOOPS.length === 15, `${LOOPS.length} loops / ${loopsNoteCount} notes`);
    check('loop library filter + category', listLoops({ category: '世界音樂' }).length >= 8 && listLoops({ query: 'bossa' }).length === 1 && listLoops({ category: '全部' }).length === LOOPS.length);
    try {
      localStorage.removeItem('daw.loopFavs');
      const favOn = toggleLoopFavorite('gamelan');
      const favList = listLoops({ favorites: true });
      const afterOn = favoriteLoops();
      const favOff = toggleLoopFavorite('gamelan');
      check('loop favorites stored + filtered', favOn && afterOn.includes('gamelan') && favList.length === 1 && favList[0].id === 'gamelan' && !favOff && favoriteLoops().length === 0);
      localStorage.removeItem('daw.loopFavs');
    } catch (_) { check('loop favorites stored + filtered', false, 'localStorage unavailable'); }
    store.project = fakeProject([], { name: 'LoopInsert' });
    const loopIns = insertLoop('bossa', { atBeat: 4 });
    check('insertLoop creates tracks + MIDI clips at playback bar', loopIns.tracks.length === 3 && store.project.tracks.length === 3 && loopIns.clips.every(c => c.startBeat === 4 && c.lengthBeats === 8 && c.notes.length > 0), `${loopIns.tracks.length} tracks`);

    // ============ 12n. Podcast／有聲書模式 ============
    const podTrack = audioTrack('PA');
    const podP = fakeProject([podTrack], { name: 'Podcast Test', chapters: [], sections: [{ t: 8, d: 8, sec: 'verse1' }] });
    store.project = podP;
    addChapter(podP, 0, '開場');
    addChapter(podP, 16, '訪談');
    check('podcast chapters sorting + stamps', fmtChapterStamp(65) === '01:05' && fmtChapterStamp(3661) === '1:01:01' && chaptersOf(podP).length === 2 && chaptersOf(podP)[1].sec === 8);
    const chTxt = buildChaptersText(podP);
    const chSrt = buildChaptersSrt(podP);
    check('podcast chapters text + SRT', chTxt.includes('00:00 開場') && chTxt.includes('00:08 訪談') && chSrt.includes('00:00:08,000 -->') && chSrt.includes('訪談'), chTxt);
    const secAdd = chaptersFromSections(podP);
    check('podcast chapters from section track', secAdd === 1 && chaptersOf(podP).some(c => c.sec === 4 && c.title.length > 0));
    podP.tracks.push({ id: 'SUB1', kind: 'sub', clips: [{ id: 'sc1', text: '第一句字幕', start: 6, duration: 2 }] });
    const subAdd = chaptersFromSubtitles(podP);
    check('podcast chapters from subtitle track', subAdd === 1 && chaptersOf(podP).some(c => c.title === '第一句字幕' && Math.abs(c.sec - 6) < 1e-6));
    const notesMd = buildShowNotes(podP, { date: '2026-01-01', includeTranscript: true });
    check('podcast show notes markdown', notesMd.startsWith('# Podcast Test') && notesMd.includes('## Chapters') && notesMd.includes('Podcast / Spoken Word') && notesMd.includes('第一句字幕') && notesMd.includes('## Transcript'));
    const pcChain = applyPodcastChain('PA');
    check('applyPodcastChain inserts 4 effects', pcChain.count === 4 && podTrack.inserts.length === 4 && podTrack.inserts.every(f => f.on !== false));
    const pcMaster = applyPodcastMasterTarget();
    check('applyPodcastMasterTarget sets -16 LUFS / -1.5 dBTP preset', pcMaster.on && pcMaster.target === 'podcast' && pcMaster.eq.hpf === 80 && pcMaster.limiter.ceiling === -1.5);
    const chId = chaptersOf(podP)[0].id;
    check('removeChapter removes one chapter', removeChapter(podP, chId) && chaptersOf(podP).length === 3);

    // ============ 12o. 進階合成器：波表／顆粒／模組矩陣 ============
    const advDef = defaultAdvSynth();
    const advSine = wavetableSamples(WAVETABLE_PRESETS.sine, 64);
    const advSaw = wavetableSamples(WAVETABLE_PRESETS.saw, 64);
    check('advanced synth wavetable pure samples', advDef.wavetable.length === HARMONICS && advSine.length === 64 && Math.abs(advSine[16] - 1) < 1e-6 && advSaw.some(v => Math.abs(v) > 0.2) && advSaw.every(v => Math.abs(v) <= 1.0001));
    const advNorm = normalizeAdvSynth({ osc1: { wave: 'bogus', level: 99 }, filter: { cutoff: 999999, resonance: -5 }, matrix: [{ src: 'lfo1', dest: 'cutoff', amount: 250 }, { src: 'bad', dest: 'cutoff', amount: 10 }, { src: 'velocity', dest: 'nope', amount: 10 }, { src: 'none', dest: 'level', amount: 10 }, { src: 'keytrack', dest: 'pitch', amount: -40 }], wavetable: [2, -3] });
    check('advanced synth normalize clamps + matrix filters', advNorm.osc1.wave === 'sawtooth' && advNorm.osc1.level === 1 && advNorm.filter.cutoff === 16000 && advNorm.filter.resonance === 0.1 && advNorm.matrix.length === 2 && advNorm.matrix[0].amount === 100 && advNorm.matrix[1].amount === -40 && advNorm.wavetable.length === HARMONICS && advNorm.wavetable[0] === 1 && advNorm.wavetable[1] === -1);
    check('advanced synth matrix presets + tail', ADV_PRESETS.length >= 4 && ADV_PRESETS.some(p => p.patch.grain && p.patch.grain.on) && advSynthTail(advDef) > 0.3 && advNorm.matrix.every(r => r.src && r.dest));
    const advTrack = newTrack(0, 'midi'); advTrack.instrument = 'advsynth';
    applyAdvPreset(advTrack, 'granular');
    check('applyAdvPreset sets granular patch', advTrack.advSynth.grain.on === true && advTrack.advSynth.master > 0 && getAdvSynth(advTrack).grain.density > 5);
    const ocAdv = new OfflineAudioContext(1, 48000, 48000);
    const advP = normalizeAdvSynth({ ...defaultAdvSynth(), amp: { attack: 0.002, decay: 0.1, sustain: 0.8, release: 0.05 } });
    const advV = scheduleAdvNote(ocAdv, ocAdv.destination, advP, 60, 100, 0, 0.35, new Map());
    check('advanced synth voice object', !!advV && typeof advV.release === 'function' && typeof advV.kill === 'function' && isFinite(advV.end) && advV.nodes.length > 4);
    const advRendered = await ocAdv.startRendering();
    const advData = advRendered.getChannelData(0);
    let advPeak = 0; for (let i = 0; i < advData.length; i++) advPeak = Math.max(advPeak, Math.abs(advData[i]));
    check('advanced synth renders audible voice', advPeak > 0.02, `peak=${advPeak.toFixed(3)}`);
    const ocGran = new OfflineAudioContext(1, 48000, 48000);
    const granP = normalizeAdvSynth({ ...defaultAdvSynth(), ...applyAdvPreset({ advSynth: null }, 'granular').advSynth });
    scheduleAdvNote(ocGran, ocGran.destination, granP, 60, 110, 0, 0.4, new Map());
    const granRendered = await ocGran.startRendering();
    const granData = granRendered.getChannelData(0);
    let granPeak = 0; for (let i = 0; i < granData.length; i++) granPeak = Math.max(granPeak, Math.abs(granData[i]));
    check('advanced synth granular layer renders audio', granPeak > 0.01, `peak=${granPeak.toFixed(3)}`);
    // 引擎離線輸出也要能吃 advsynth 樂器
    const advEngineTrack = newTrack(0, 'midi'); advEngineTrack.id = 'ADV1'; advEngineTrack.instrument = 'advsynth';
    advEngineTrack.clips.push(newMidiClip(0, 4, [{ p: 60, t: 0, d: 1, v: 100 }]));
    store.project = fakeProject([advEngineTrack], { bpm: 120 });
    const advMix = await engine.render({ start: 0, end: 0.45, dry: true, masterFx: false, tail: 0.2, sampleRate: 24000 });
    let advMixPeak = 0; for (const v of advMix.getChannelData(0)) advMixPeak = Math.max(advMixPeak, Math.abs(v));
    check('engine.render plays advsynth MIDI track', advMixPeak > 0.01, `peak=${advMixPeak.toFixed(3)}`);

    // ============ 13. migration ============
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
