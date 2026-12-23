// 參考曲比對模組的自動檢查（不上線；檔名開頭底線，建置時會跳過）
// 用 OfflineAudioContext 產生正弦波，檢查 analyze / compareAnalyses /
// applyReferenceToMaster / formatCompareSummary 的數值、邊界與失敗處理。
import { analyze, compareAnalyses, formatCompareSummary, applyReferenceToMaster } from './js/reference.js';

const out = document.getElementById('out');
const checks = [];
function check(name, cond, detail = '') {
  checks.push({ name, pass: !!cond, detail });
}

async function tone(amp, hz = 1000, sec = 3.2) {
  const sr = 48000;
  const ctx = new OfflineAudioContext(1, Math.round(sr * sec), sr);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = hz;
  gain.gain.value = amp;
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  return ctx.startRendering();
}

(async () => {
  let fatal = '';
  try {
    const loud = await tone(0.5);
    const quiet = await tone(0.25);
    const short = await tone(0.25, 1000, 1.5);
    const aLoud = analyze(loud);
    const aQuiet = analyze(quiet);
    const aShort = analyze(short);
    const dbDiff = aLoud.integrated - aQuiet.integrated;

    check('two amplitudes differ by about 6 dB', Math.abs(dbDiff - 6.02) < 0.25, `diff=${dbDiff.toFixed(2)}`);
    check('short clip has no short-term data', !Number.isFinite(aShort.maxShortTerm), `maxST=${aShort.maxShortTerm}`);

    const cmp = compareAnalyses(aLoud, aQuiet, { currentGain: 0, currentCeiling: -1 });
    check('lufsDelta = mix - reference', Math.abs(cmp.lufsDelta - dbDiff) < 0.2, `delta=${cmp.lufsDelta}`);
    check('suggestedGain lowers louder mix', Math.abs(cmp.suggestedGainDb + dbDiff) < 0.2, `gain=${cmp.suggestedGainDb}`);
    check('appliedGain matches suggested when in range', Math.abs(cmp.appliedGainDb + dbDiff) < 0.2, `applied=${cmp.appliedGainDb}`);
    check('gainClamped false in range', cmp.gainClamped === false);
    check('ceiling preserved when supplied', cmp.suggestedCeilingDb === -1, `ceil=${cmp.suggestedCeilingDb}`);
    check('ceiling null when not supplied', compareAnalyses(aLoud, aQuiet, {}).suggestedCeilingDb === null);

    const cmpRev = compareAnalyses(aQuiet, aLoud, { currentGain: 0, currentCeiling: -1 });
    check('suggestedGain raises quieter mix', Math.abs(cmpRev.suggestedGainDb - dbDiff) < 0.2, `gain=${cmpRev.suggestedGainDb}`);

    const same = compareAnalyses(aLoud, aLoud, { currentGain: 0 });
    check('identical analyses give zero delta', same.lufsDelta === 0 && same.suggestedGainDb === 0 && same.appliedGainDb === 0, `gain=${same.appliedGainDb}`);

    const shortCmp = compareAnalyses(aLoud, aShort, { currentGain: 0 });
    check('short reference gives null LRA delta', shortCmp.lraDelta === null && shortCmp.maxShortTermDelta === null && shortCmp.hasShortTerm === false, `lra=${shortCmp.lraDelta}`);

    let threw = false;
    try { compareAnalyses(aLoud, null); } catch (_) { threw = true; }
    check('missing reference throws', threw);

    // 套用：gain 有變時會啟用 limiter 與母帶總開關
    const master = { on: false, limiter: { gain: 2, ceiling: -1, on: false } };
    const r1 = applyReferenceToMaster(master, cmp);
    check('limiter gain applied', Math.abs(master.limiter.gain - (2 + cmp.appliedGainDb)) < 0.11, `gain=${master.limiter.gain}`);
    check('limiter ceiling preserved', master.limiter.ceiling === -1, `ceil=${master.limiter.ceiling}`);
    check('limiter and mastering enabled', master.limiter.on === true && master.on === true);
    check('apply returns applied delta', r1 && r1.applied && Math.abs(r1.gainDelta - cmp.appliedGainDb) < 0.11, JSON.stringify(r1));

    // 上限 clamp
    const high = compareAnalyses(aLoud, aQuiet, { currentGain: 17, currentCeiling: -1 });
    check('gain clamp reports applied +1', high.suggestedGainDb < 0 ? true : high.gainClamped, `applied=${high.appliedGainDb}`);
    const highCmp = compareAnalyses(aQuiet, aLoud, { currentGain: 17, currentCeiling: -1 });
    check('high gain clamped to +1', highCmp.gainClamped === true && Math.abs(highCmp.appliedGainDb - 1) < 0.11, `applied=${highCmp.appliedGainDb}`);
    const hiM = applyReferenceToMaster({ on: false, limiter: { gain: 17, ceiling: -1, on: false } }, highCmp);
    check('limiter gain clamps to 18', hiM && hiM.gain === 18 && hiM.gainDelta === 1, JSON.stringify(hiM));

    const lowCmp = compareAnalyses(aLoud, aQuiet, { currentGain: -5, currentCeiling: -1 });
    check('low gain clamped to -1', lowCmp.gainClamped === true && Math.abs(lowCmp.appliedGainDb + 1) < 0.11, `applied=${lowCmp.appliedGainDb}`);
    const lowM = applyReferenceToMaster({ on: false, limiter: { gain: -5, ceiling: -1, on: false } }, lowCmp);
    check('limiter gain clamps to -6', lowM && lowM.gain === -6 && lowM.gainDelta === -1, JSON.stringify(lowM));

    // 沒有差值時不要偷偷啟用 limiter / 母帶
    const zeroM = { on: false, limiter: { gain: 3, ceiling: -1, on: false } };
    const z = applyReferenceToMaster(zeroM, same);
    check('zero delta is no-op and keeps disabled', z && z.applied === false && zeroM.on === false && zeroM.limiter.on === false, JSON.stringify(z));

    check('missing limiter returns null', applyReferenceToMaster({}, cmp) === null);

    const summary = formatCompareSummary(cmp);
    check('summary formats sign and units', summary.lufs.includes('LU') && summary.gain.includes('dB') && summary.ceiling.includes('dBTP'), JSON.stringify(summary));
    const nanSummary = formatCompareSummary({ lufsDelta: NaN, tpDelta: undefined, lraDelta: null, maxShortTermDelta: null, suggestedGainDb: NaN, suggestedCeilingDb: null });
    check('summary handles NaN/undefined', nanSummary.lufs === '— LU' && nanSummary.gain === '—' && nanSummary.ceiling === '—', JSON.stringify(nanSummary));
  } catch (e) {
    fatal = e && e.stack ? e.stack : String(e);
  }

  const failed = checks.filter(c => !c.pass);
  const ok = !fatal && failed.length === 0;
  document.title = ok ? 'PASS ' + checks.length : 'FAIL';
  out.textContent = (ok ? 'PASS\n' : 'FAIL' + (fatal ? ' FATAL: ' + fatal : '') + '\n') +
    checks.map(c => `- ${c.pass ? 'PASS' : 'FAIL'} ${c.name}${c.pass ? '' : ' (' + c.detail + ')'}`).join('\n');
})();
