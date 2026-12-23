// 進階編輯／混音快照／效果鏈／匯出格式的回歸檢查（不上線；檔名底線開頭）
import { store } from './js/state.js';
import { engine } from './js/engine.js';
import {
  fadeGain, fadeEnv, crossfadePair, findOverlapNeighbor, crossfadeSelectedWithNeighbor,
  rippleDelete, nudgeClips, setFadeCurve, cycleFadeCurve, clipIdsInGroup, isLocked,
} from './js/clip-ops.js';
import { curveRatio, valueAt } from './js/automation.js';
import {
  captureMixSnapshot, applyMixSnapshot, validateMixSnapshot, saveNamedMixSnapshot,
  deleteNamedMixSnapshot, captureAB, toggleAB, recallAB, abStatus,
} from './js/mix-snapshots.js';
import {
  loadVersionSnapshots, saveVersionSnapshot, deleteVersionSnapshot, getVersionSnapshot, missingBufferIds,
} from './js/version-snapshots.js';
import { CHAIN_PRESETS, buildChainPreset, applyChainPreset } from './js/fx-chain-presets.js';
import { encodeAiff } from './js/util.js';
import { freezeTrack, unfreezeTrack, bounceTrackInPlace } from './js/track-render.js';
import { buildDuckingPoints, applyDuckingToTrack } from './js/sidechain.js';

const out = document.getElementById('out');
const checks = [];
const check = (name, cond, detail = '') => checks.push({ name, pass: !!cond, detail });

async function tone(amp = 0.5, hz = 220, sec = 0.6) {
  const sr = 48000;
  const ctx = new OfflineAudioContext(1, Math.round(sr * sec), sr);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.frequency.value = hz; g.gain.value = amp;
  osc.connect(g).connect(ctx.destination); osc.start();
  return ctx.startRendering();
}

const audioClip = (id, start, dur, extra = {}) => ({ id, name: id, bufferId: 'b', start, offset: 0, duration: dur, gainDb: 0, fadeIn: 0, fadeOut: 0, ...extra });
const fakeProject = (tracks, extra = {}) => ({
  version: 6, bpm: 120, name: 'P', masterDb: 0, buses: [], masterInserts: [], mastering: { on: false },
  tracks, mixSnapshots: [], abCompare: null, ...extra,
});

(async () => {
  let fatal = '';
  const oldProject = store.project;
  const oldBuffers = new Map(store.buffers);
  try {
    // ---- 淡入淡出曲線 ----
    check('fadeGain linear 0.5', Math.abs(fadeGain('linear', 0.5) - 0.5) < 1e-9);
    check('fadeGain equalPower midpoint = 0.707', Math.abs(fadeGain('equalPower', 0.5) - Math.SQRT1_2) < 1e-6);
    check('fadeGain sCurve quarter = 0.15625', Math.abs(fadeGain('sCurve', 0.25) - 0.15625) < 1e-9);
    const clipF = audioClip('f1', 0, 4, { fadeIn: 1, fadeOut: 1, fadeCurve: 'equalPower' });
    check('fadeEnv fade-in start 0 / end 1', fadeEnv(clipF, 0) === 0 && Math.abs(fadeEnv(clipF, 1) - 1) < 1e-6);
    check('fadeEnv fade-out end 0', fadeEnv(clipF, 4) === 0 && Math.abs(fadeEnv(clipF, 3) - 1) < 1e-6);
    check('fadeEnv middle full', fadeEnv(clipF, 2) === 1);
    check('cycleFadeCurve wraps', cycleFadeCurve('sCurve', 1) === 'linear' && cycleFadeCurve('linear', -1) === 'sCurve');

    // ---- 交叉淡變 ----
    const a = audioClip('a', 0, 2);
    const b = audioClip('b', 1.5, 2);
    const trk = { id: 'T', clips: [a, b] };
    check('findOverlapNeighbor next', findOverlapNeighbor(trk, a, 1) === b && findOverlapNeighbor(trk, b, -1) === a);
    const xf = crossfadePair(a, b);
    check('crossfade overlap = 0.5s', Math.abs(xf - 0.5) < 1e-6 && Math.abs(a.fadeOut - 0.5) < 1e-6 && Math.abs(b.fadeIn - 0.5) < 1e-6, `xf=${xf}`);
    check('crossfade sets equalPower', a.fadeCurve === 'equalPower' && b.fadeCurve === 'equalPower');
    const noOverlapA = audioClip('x', 0, 1), noOverlapB = audioClip('y', 2, 1);
    check('crossfade without overlap = 0', crossfadePair(noOverlapA, noOverlapB) === 0);

    // ---- 鎖定／群組 ----
    const g1 = audioClip('g1', 0, 1, { group: 'G', locked: true });
    const g2 = audioClip('g2', 1, 1, { group: 'G' });
    const trkG = { id: 'G', clips: [g1, g2] };
    const pG = fakeProject([trkG]);
    check('isLocked', isLocked(g1) && !isLocked(g2));
    check('clipIdsInGroup finds group across tracks', clipIdsInGroup(pG, 'G').length === 2);

    // ---- Ripple 刪除 ----
    const t1 = { id: 'T1', clips: [audioClip('r1', 0, 1), audioClip('r2', 1, 1), audioClip('r3', 2, 1)] };
    const t2 = { id: 'T2', clips: [audioClip('q1', 0.5, 0.5), audioClip('q2', 2.5, 0.5)] };
    const pR = fakeProject([t1, t2]);
    const rr = rippleDelete(pR, new Set(['r2']));
    check('rippleDelete removes selected', rr.removed === 1 && !t1.clips.some(c => c.id === 'r2'));
    check('rippleDelete shifts later on same track', Math.abs(t1.clips.find(c => c.id === 'r3').start - 1) < 1e-9, `start=${t1.clips.find(c => c.id === 'r3').start}`);
    check('rippleDelete shifts other tracks', Math.abs(t2.clips.find(c => c.id === 'q2').start - 1.5) < 1e-9, `start=${t2.clips.find(c => c.id === 'q2').start}`);
    check('rippleDelete leaves earlier clips', Math.abs(t2.clips.find(c => c.id === 'q1').start - 0.5) < 1e-9);
    const pL = fakeProject([{ id: 'L', clips: [audioClip('l1', 0, 1), audioClip('l2', 1, 1, { locked: true }), audioClip('l3', 2, 1)] }]);
    const rl = rippleDelete(pL, new Set(['l1', 'l2']));
    check('rippleDelete honors locked clips', rl.removed === 1 && rl.locked === 1 && pL.tracks[0].clips.some(c => c.id === 'l2') && Math.abs(pL.tracks[0].clips.find(c => c.id === 'l3').start - 1) < 1e-9);

    // ---- 微調與曲線設定（鎖定略過）----
    store.project = fakeProject([]);
    const n1 = audioClip('n1', 1, 1), n2 = audioClip('n2', 1, 1, { locked: true });
    const moved = nudgeClips([n1, n2], -0.01);
    check('nudgeClips moves unlocked only', moved === 1 && Math.abs(n1.start - 0.99) < 1e-9 && n2.start === 1);
    const fc = setFadeCurve([n1, n2], 'equalPower');
    check('setFadeCurve skips locked', fc === 1 && n1.fadeCurve === 'equalPower' && !n2.fadeCurve);

    // ---- 自動化曲線 ----
    check('curveRatio linear = .5', curveRatio(0.5, 0) === 0.5);
    check('curveRatio fast start > linear', curveRatio(0.25, 0.5) > 0.25);
    check('curveRatio slow start < linear', curveRatio(0.25, -0.5) < 0.25);
    check('curveRatio S curve quarter', Math.abs(curveRatio(0.25, 2) - 0.15625) < 1e-9);
    const pts = [{ t: 0, v: 0, c: 0.5 }, { t: 4, v: 10, c: 0 }];
    check('valueAt applies point curve', valueAt(pts, 1) > 2.5 && valueAt(pts, 4) === 10, `v=${valueAt(pts, 1)}`);

    // ---- 混音快照 ----
    const proj = fakeProject([
      { id: 'A', volumeDb: 1, pan: -0.25, mute: false, solo: true, inserts: [{ id: 'fx1', type: 'eq', on: true, params: {} }], sends: [-12, -60], auto: {}, clips: [] },
      { id: 'B', volumeDb: -3, pan: 0, mute: true, solo: false, inserts: [], sends: [-60, -60], auto: {}, clips: [] },
    ], { masterDb: -1, buses: [{ name: 'Bus A', volumeDb: -6, mute: false, inserts: [] }] });
    const snap = captureMixSnapshot(proj, 'S1');
    check('captureMixSnapshot tracks', snap.tracks.length === 2 && snap.tracks[0].solo === true && snap.masterDb === -1);
    proj.tracks[0].volumeDb = -20; proj.tracks[0].solo = false; proj.tracks[1].mute = false; proj.masterDb = 0;
    proj.buses[0].volumeDb = 0; proj.tracks[0].inserts = [];
    const app = applyMixSnapshot(proj, snap);
    check('applyMixSnapshot restores mix', app.ok && app.tracks === 2 && proj.tracks[0].volumeDb === 1 && proj.tracks[0].solo === true && proj.tracks[1].mute === true && proj.masterDb === -1 && proj.buses[0].volumeDb === -6 && proj.tracks[0].inserts.length === 1);
    check('validateMixSnapshot rejects malformed', !validateMixSnapshot({ tracks: 'x' }) && !validateMixSnapshot(null) && validateMixSnapshot(snap));
    const named = saveNamedMixSnapshot(proj, '快照 1');
    check('saveNamedMixSnapshot adds', proj.mixSnapshots.length === 1 && proj.mixSnapshots[0].id === named.id);
    check('deleteNamedMixSnapshot removes', deleteNamedMixSnapshot(proj, named.id) && proj.mixSnapshots.length === 0);

    // ---- A/B 全域比對 ----
    proj.tracks[0].volumeDb = 1; proj.tracks[1].mute = false; proj.masterDb = -1;
    captureAB(proj, 'A');
    proj.tracks[0].volumeDb = -9; proj.tracks[1].mute = true; proj.masterDb = -2;
    captureAB(proj, 'B');
    check('AB status has both', abStatus(proj).hasA && abStatus(proj).hasB && abStatus(proj).active === 'B');
    const next = toggleAB(proj);
    check('toggleAB switches from B to A and restores mix', next === 'A' && proj.tracks[0].volumeDb === 1 && proj.tracks[1].mute === false && proj.masterDb === -1, `next=${next} vol=${proj.tracks[0].volumeDb}`);
    check('recallAB restores B explicitly', recallAB(proj, 'B') && proj.tracks[0].volumeDb === -9 && proj.masterDb === -2);
    const onlyOne = fakeProject([]); captureAB(onlyOne, 'A');
    check('toggleAB returns null without other slot', toggleAB(onlyOne) === null);

    // ---- 版本快照（假 localStorage）----
    const mem = new Map();
    const fakeStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
    const vp = fakeProject([{ id: 'T', kind: 'audio', clips: [audioClip('c', 0, 1, { bufferId: 'bufX' })] }], { name: '版本測試' });
    const vs = saveVersionSnapshot(vp, '第一個版本', fakeStorage);
    check('saveVersionSnapshot persists', loadVersionSnapshots(fakeStorage).length === 1 && getVersionSnapshot(vs.id, fakeStorage).name === '第一個版本');
    check('loadVersionSnapshots isolated by storage', loadVersionSnapshots({ getItem: () => null, setItem: () => {} }).length === 0);
    check('deleteVersionSnapshot removes', deleteVersionSnapshot(vs.id, fakeStorage) && loadVersionSnapshots(fakeStorage).length === 0);
    check('missingBufferIds detects missing', missingBufferIds(vp, new Map()).length === 1 && missingBufferIds(vp, new Map([['bufX', {}]])).length === 0);

    // ---- 效果鏈預設 ----
    check('chain presets include vocal/drum/mastering', CHAIN_PRESETS.some(p => p.id === 'vocal') && CHAIN_PRESETS.some(p => p.id === 'drumbus') && CHAIN_PRESETS.some(p => p.id === 'mastering'));
    const vocal = buildChainPreset('vocal');
    check('buildChainPreset vocal types', vocal.length === 4 && vocal[0].type === 'eq' && vocal[1].type === 'comp' && vocal[2].type === 'deess' && vocal[3].type === 'reverb');
    check('buildChainPreset applies preset params', Math.abs(vocal[1].params.ratio - 5) < 1e-9, `ratio=${vocal[1].params.ratio}`);
    const list = [];
    const cr = applyChainPreset(list, 'drumbus', { mode: 'replace' });
    check('applyChainPreset replace', cr.ok && list.length === 4 && list.some(f => f.type === 'drumglue'));
    const small = [{ id: 'keep', type: 'eq', on: true, params: {} }];
    const ca = applyChainPreset(small, 'vocal', { mode: 'append', max: 3 });
    check('applyChainPreset append respects max', ca.ok && small.length === 3 && small[0].id === 'keep', `len=${small.length}`);
    check('applyChainPreset rejects unknown/missing', !applyChainPreset(list, 'nope').ok && !applyChainPreset(null, 'vocal').ok);

    // ---- AIFF 編碼 ----
    const fakeBuf = { numberOfChannels: 1, length: 4, sampleRate: 48000, getChannelData: () => new Float32Array([0, 0.5, -0.5, 0.25]) };
    const aiff = encodeAiff(fakeBuf, 24);
    const ab = await aiff.arrayBuffer();
    const dv = new DataView(ab);
    const tag = (o, n) => String.fromCharCode(...new Uint8Array(ab, o, n));
    check('AIFF FORM/AIFF header', tag(0, 4) === 'FORM' && tag(8, 4) === 'AIFF' && tag(12, 4) === 'COMM' && tag(38, 4) === 'SSND');
    check('AIFF file size matches FORM size', dv.getUint32(4, false) === ab.byteLength - 8, `form=${dv.getUint32(4, false)} len=${ab.byteLength}`);
    check('AIFF 48kHz extended rate', dv.getUint16(28, false) === 0x400e && dv.getUint32(30, false) === 0xbb800000, `exp=${dv.getUint16(28, false).toString(16)} hi=${dv.getUint32(30, false).toString(16)}`);
    check('AIFF 24-bit PCM samples', dv.getUint8(54) === 0 && dv.getUint8(55) === 0 && dv.getUint8(56) === 0 && dv.getUint8(57) === 0x40 && dv.getUint8(58) === 0 && dv.getUint8(59) === 0);
    check('AIFF 16-bit smaller payload', encodeAiff(fakeBuf, 16).size === 54 + 8, `size=${encodeAiff(fakeBuf, 16).size}`);

    // ---- Sidechain Ducking ----
    const scData = new Float32Array(48000);
    for (let i = 24000; i < 38400; i++) scData[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / 48000);
    const scBuf = { sampleRate: 48000, numberOfChannels: 1, length: scData.length, getChannelData: () => scData };
    const duckPts = buildDuckingPoints(scBuf, { depthDb: 6, thresholdDb: -35, baselineDb: 0, bpm: 120 });
    let maxDuck = 0;
    for (const p of duckPts) maxDuck = Math.max(maxDuck, -p.v);
    check('sidechain detects loud source and ducks', maxDuck > 4, `max=${maxDuck.toFixed(2)} points=${duckPts.length}`);
    check('sidechain returns to baseline at end', duckPts.length >= 2 && Math.abs(duckPts[duckPts.length - 1].v) < 0.05, `last=${duckPts[duckPts.length - 1]?.v}`);
    const duckTarget = { volumeDb: -3, auto: {}, autoParam: 'send0' };
    const duckRes = applyDuckingToTrack(fakeProject([]), duckTarget, scBuf, { depthDb: 6, thresholdDb: -35 });
    check('applyDuckingToTrack enables volume automation', duckRes.ok && duckTarget.auto.volume.on === true && duckTarget.autoParam === 'volume' && duckTarget.auto.volume.points.length > 2 && duckTarget.auto.volume.points.every(p => p.v <= -2.9), `res=${JSON.stringify(duckRes)}`);

    // ---- 引擎：等功率淡入淡出與乾聲算圖 ----
    const testBuf = await tone(0.5, 220, 0.6);
    store.buffers = new Map([['bTest', testBuf]]);
    store.project = fakeProject([{
      id: 'T1', kind: 'audio', name: 'T1', color: '#4f9dff', volumeDb: 0, pan: 0, mute: false, solo: false,
      inserts: [], sends: [-60, -60], auto: {}, clips: [{
        id: 'cTest', bufferId: 'bTest', start: 0, offset: 0, duration: 0.5, gainDb: 0, fadeIn: 0.1, fadeOut: 0.1, fadeCurve: 'equalPower',
      }],
    }]);
    const rendered = await engine.render({ start: 0, end: 0.5, trackIds: ['T1'], masterFx: false, tail: 0 });
    const rd = rendered.getChannelData(0);
    let finite = true, peak = 0;
    for (let i = 0; i < rd.length; i++) { if (!Number.isFinite(rd[i])) finite = false; peak = Math.max(peak, Math.abs(rd[i])); }
    check('engine renders equalPower fade without error', finite && peak > 0.2 && peak < 0.7, `peak=${peak.toFixed(3)}`);
    check('engine equalPower fade ends near silence', Math.abs(rd[Math.max(0, Math.floor(0.495 * 48000))]) < 0.05, `end=${rd[Math.max(0, Math.floor(0.495 * 48000))]}`);
    const dryOut = await engine.render({ start: 0, end: 0.5, trackIds: ['T1'], dry: true, masterFx: false, tail: 0 });
    check('engine dry render returns audio', dryOut.length >= Math.floor(0.5 * 48000) && dryOut.getChannelData(0).some(v => Math.abs(v) > 0.1));

    // ---- 凍結／解凍 ----
    store.project.tracks[0].inserts = [];
    const okFreeze = await freezeTrack('T1');
    const ft = store.track('T1');
    check('freezeTrack replaces clips with frozen audio', okFreeze && ft.frozen && ft.clips.length === 1 && ft.clips[0].frozen === true && ft.clips[0].bufferId !== 'bTest');
    const okUnfreeze = unfreezeTrack('T1');
    check('unfreezeTrack restores original', okUnfreeze && !ft.frozen && ft.clips.length === 1 && ft.clips[0].id === 'cTest');
    const countBeforeBounce = store.project.tracks.length;
    const okBounce = await bounceTrackInPlace('T1');
    const bounced = store.project.tracks.find(t => t.name.includes('Bounce'));
    check('bounceTrackInPlace creates new muted-original track', okBounce && store.project.tracks.length === countBeforeBounce + 1 && ft.mute === true && !!bounced && bounced.clips.length === 1 && bounced.kind === 'audio');
  } catch (e) {
    fatal = e && e.stack ? e.stack : String(e);
  } finally {
    store.project = oldProject;
    store.buffers = oldBuffers;
  }

  const failed = checks.filter(c => !c.pass);
  const ok = !fatal && failed.length === 0;
  document.title = ok ? 'PASS ' + checks.length : 'FAIL';
  out.textContent = (ok ? 'PASS\n' : 'FAIL' + (fatal ? ' FATAL: ' + fatal : '') + '\n') +
    checks.map(c => `- ${c.pass ? 'PASS' : 'FAIL'} ${c.name}${c.pass ? '' : ' (' + c.detail + ')'}`).join('\n');
})();
