// 參考曲比對：把目前混音與使用者載入的參考音檔做「整首」響度與動態比較，
// 並換算成 Limiter 建議設定。所有計算都沿用 loudness.js 的 BS.1770 / EBU R128 實作。
import { analyze } from './loudness.js';

const finite = v => typeof v === 'number' && Number.isFinite(v);
const round1 = v => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function diff(a, b) {
  return finite(a) && finite(b) ? round1(a - b) : null;
}

/**
 * 比較混音與參考曲的分析結果。
 * @param {object} mix   loudness.analyze() 的輸出（目前混音）
 * @param {object} ref   loudness.analyze() 的輸出（參考曲）
 * @param {object} [opts] { currentGain: 目前 Limiter gain (dB), currentCeiling: 目前 ceiling (dBTP) }
 * @returns {object} 各項差值、建議的 Limiter gain 增量與套用後實際增量
 */
export function compareAnalyses(mix, ref, opts = {}) {
  if (!mix || !ref) throw new Error('compareAnalyses requires both mix and reference analyses');
  // 正值代表混音比參考曲大（要往下修），負值代表混音比參考曲小（要往上推）。
  const lufsDelta = diff(mix.integrated, ref.integrated);
  const tpDelta = diff(mix.truePeakDb, ref.truePeakDb);
  // LRA 與最大短期都需要至少 3 秒的素材；不足時 analyze() 的 maxShortTerm 是 -Infinity，
  // 這時不能拿 lra 的預設 0 來算差值。
  const hasShortTerm = finite(mix.maxShortTerm) && finite(ref.maxShortTerm);
  const lraDelta = hasShortTerm ? diff(mix.lra, ref.lra) : null;
  const maxShortTermDelta = hasShortTerm ? diff(mix.maxShortTerm, ref.maxShortTerm) : null;

  const suggestedGainDb = lufsDelta === null ? null : round1(clamp(-lufsDelta, -24, 24));
  const currentGain = finite(opts.currentGain) ? Number(opts.currentGain) : null;
  let appliedGainDb = suggestedGainDb;
  let gainClamped = false;
  if (suggestedGainDb !== null && currentGain !== null) {
    const target = round1(clamp(currentGain + suggestedGainDb, -6, 18));
    appliedGainDb = round1(target - currentGain);
    gainClamped = Math.abs(appliedGainDb - suggestedGainDb) > 0.05;
  }

  // 上限沿用目前設定（不從參考曲推導，否則安靜的參考曲會把上限壓到不合理的低值）。
  const suggestedCeilingDb = finite(opts.currentCeiling)
    ? round1(clamp(opts.currentCeiling, -6, 0))
    : null;

  return {
    lufsDelta,
    tpDelta,
    lraDelta,
    maxShortTermDelta,
    hasShortTerm,
    suggestedGainDb,
    appliedGainDb,
    gainClamped,
    suggestedCeilingDb,
  };
}

/** 把比較結果轉成簡短文字（給 UI 與測試用）。 */
export function formatCompareSummary(cmp) {
  const s = v => (finite(v) ? (v > 0 ? '+' : '') + v.toFixed(1) : '—');
  return {
    lufs: `${s(cmp.lufsDelta)} LU`,
    truePeak: `${s(cmp.tpDelta)} dB`,
    lra: `${s(cmp.lraDelta)} LU`,
    maxShortTerm: `${s(cmp.maxShortTermDelta)} LU`,
    gain: finite(cmp.suggestedGainDb) ? `${s(cmp.suggestedGainDb)} dB` : '—',
    ceiling: cmp.suggestedCeilingDb === null ? '—' : `${cmp.suggestedCeilingDb.toFixed(1)} dBTP`,
  };
}

/**
 * 把參考曲比較結果套用到母帶 Limiter。
 * 只有 gain 真的改變時才啟用 limiter 與母帶開關；回傳實際套用結果供 UI 顯示。
 */
export function applyReferenceToMaster(master, cmp) {
  if (!master || !master.limiter || !cmp) return null;
  const gain = finite(cmp.appliedGainDb) ? cmp.appliedGainDb : cmp.suggestedGainDb;
  if (gain === null) return null;
  const before = Number(master.limiter.gain) || 0;
  const next = round1(clamp(before + gain, -6, 18));
  const delta = round1(next - before);
  if (cmp.suggestedCeilingDb !== null && cmp.suggestedCeilingDb !== undefined) {
    master.limiter.ceiling = round1(clamp(cmp.suggestedCeilingDb, -6, 0));
  }
  master.limiter.gain = next;
  const applied = Math.abs(delta) > 0.001;
  if (applied) {
    master.limiter.on = true;
    master.on = true;
  }
  return { applied, gainDelta: delta, gain: next, enabled: applied };
}

export { analyze };
