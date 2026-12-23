// 整條效果鏈預設：一次把「人聲／鼓組匯流排／吉他／母帶／Lo-fi／Podcast」常用效果器與參數排好。
// 參數取自 fx-presets.js 的單顆預設，套用後仍可逐顆調整。
import { newFx, MAX_INSERTS } from './effects.js';
import { PRESETS } from './fx-presets.js';

const clone = v => JSON.parse(JSON.stringify(v));

function paramsFor(type, presetName) {
  const list = PRESETS[type] || [];
  const found = list.find(p => p.name === presetName) || list[0];
  if (!found) return null;
  return clone(found.params);
}

function makeFx(type, presetName) {
  const fx = newFx(type);
  const p = paramsFor(type, presetName);
  if (p) fx.params = { ...fx.params, ...p };
  return fx;
}

export const CHAIN_PRESETS = [
  {
    id: 'vocal', name: 'Vocal 人聲鏈', desc: 'EQ 清晰 → 壓縮 → 去齒音 → 板式殘響（軌道上建議把殘響改 Send）',
    items: [['eq', '人聲：清晰'], ['comp', '人聲：流行（貼耳）'], ['deess', '溫和'], ['reverb', '人聲：板式（推薦）']],
  },
  {
    id: 'drumbus', name: 'Drum Bus 鼓組匯流排', desc: 'EQ 鼓組 → 鼓組膠合 → 瞬態 → 飽和加厚',
    items: [['eq', '鼓組匯流排'], ['drumglue', 'Gentle（自然黏合）'], ['transient', '大鼓：更有打擊感'], ['sat', '鼓組：有力']],
  },
  {
    id: 'guitar', name: 'Guitar 吉他鏈', desc: 'EQ → Clean Amp → 合唱 → 延遲 → 房間殘響',
    items: [['eq', '電吉他：在混音中站出來'], ['amp', 'Clean（乾淨）'], ['chorus', '輕微加寬'], ['delay', '附點八分（左右）'], ['reverb', '木吉他：小房間']],
  },
  {
    id: 'bass', name: 'Bass 貝斯鏈', desc: 'EQ 結實 → 壓縮穩定 → 低頻諧波 → 微破音',
    items: [['eq', '貝斯：結實'], ['comp', '貝斯：穩定'], ['bassenh', '小喇叭也聽得到（預設）'], ['sat', '貝斯加厚']],
  },
  {
    id: 'mastering', name: 'Mastering 母帶鏈', desc: 'EQ → 多段壓縮 → 磁帶飽和 → Limiter（適合放在 Master 插入）',
    items: [['eq', '整體：溫暖'], ['mbcomp', '母帶：輕微平衡'], ['sat', '磁帶暖度'], ['limiter', '串流安全（−1 dBTP）']],
  },
  {
    id: 'lofi', name: 'Lo-fi 鏈', desc: '電話感 EQ → 位元壓碎 → 磁帶飽和 → 彈簧殘響',
    items: [['eq', 'Lo-fi'], ['bitcrush', '質感：只加一點碎屑'], ['sat', 'Lo-fi'], ['reverb', '彈簧殘響（吉他）']],
  },
  {
    id: 'podcast', name: 'Podcast 口播鏈', desc: 'EQ／人聲綜合 → 壓縮 → 去齒音 → 噪音閘',
    items: [['voice', '男聲口播'], ['comp', 'Podcast／說話'], ['deess', '溫和'], ['gate', '人聲：去掉換氣底噪']],
  },
  {
    id: 'drumroom', name: 'Drum Room 鼓組空間', desc: '鼓組 EQ → 閘門修串音 → 房間殘響 → 並聯壓縮',
    items: [['eq', '鼓組匯流排'], ['gate', '大鼓／小鼓：修掉串音'], ['reverb', '鼓：房間'], ['drumglue', 'Parallel Smash']],
  },
];

export function getChainPreset(id) { return CHAIN_PRESETS.find(p => p.id === id) || null; }

export function buildChainPreset(id, limit = MAX_INSERTS) {
  const p = getChainPreset(id);
  if (!p) return [];
  return p.items.slice(0, Math.max(0, limit)).map(([type, name]) => makeFx(type, name));
}

/** 套用到指定插入槽陣列（就地修改，維持同一個陣列參照）。 */
export function applyChainPreset(list, id, opts = {}) {
  if (!Array.isArray(list)) return { ok: false, count: 0, reason: 'missing-list' };
  const preset = getChainPreset(id);
  if (!preset) return { ok: false, count: 0, reason: 'unknown-preset' };
  const mode = opts.mode === 'append' ? 'append' : 'replace';
  const max = Math.max(0, Math.min(MAX_INSERTS, opts.max ?? MAX_INSERTS));
  const built = buildChainPreset(id, max);
  if (!built.length) return { ok: false, count: 0, reason: 'empty' };
  if (mode === 'replace') {
    list.splice(0, list.length, ...built);
    return { ok: true, count: list.length, mode };
  }
  const room = Math.max(0, max - list.length);
  const add = built.slice(0, room);
  list.push(...add);
  return { ok: true, count: add.length, mode };
}
