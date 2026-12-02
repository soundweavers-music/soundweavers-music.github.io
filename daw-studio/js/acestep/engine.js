// ACE-Step 1.5 turbo 瀏覽器推論（onnxruntime-web，WebGPU 優先、wasm 備援）
//
// 流程跟官方 handler（acestep/inference.py → generate_music）一致，且已在 Colab 用同一批 ONNX 檔驗證過
// （work/acestep_spike/colab/round4.py 的 stage_reference，中間值在 golden4/）：
//   1. 文字：SFT prompt（DIT 指令＋caption＋metas）→ 嵌入表 → qwen3_text → cond_lyric（text_projector）
//      歌詞：「# Languages / # Lyric」→ 同一張嵌入表 → cond_lyric（lyric_encoder）
//      條件 = [歌詞, 固定音色向量(沒參考音檔時), 文字]
//   2. 作曲 LM（0.6B）：chat prompt＋<think>{bpm/duration/keyscale/timesignature 的 YAML}</think>\n\n
//      → 逐個產生「秒數×5」個音樂碼：CFG 2.0（無條件 prompt＝"NO USER INPUT"）、只在 64000 個有效碼上取樣、
//        top-p 0.9（在溫度之前）、溫度 0.85
//   3. 音樂碼 → fsq_decode → detokenizer → 25 Hz 提示（cover 模式：DiT 的 context 用它取代 src）
//   4. DiT 8 步（shift 1：t = 1, .875 … .125）＋DCW（haar，low 0.05·t、high 0.02·(1−t)）
//   5. VAE 分段解碼（256 格、左右各 64 格重疊）→ 48 kHz 立體聲；峰值 > 1 整段縮小
//
// 記憶體：不要同時載入全部（3.5 GB）。每一段用完就 release，只有 DiT 的 26 張圖在擴散時一起留著。
import { QwenTokenizer, chatPrompt, IM_END, EOT } from './tokenizer.js';

export const SR = 48000, LAT_HZ = 25, CODE_HZ = 5, MAX_CODE = 64000;
const SCHED = [1.0, 0.875, 0.75, 0.625, 0.5, 0.375, 0.25, 0.125];
const SFT = (instr, cap, metas) => `# Instruction\n${instr}\n\n# Caption\n${cap}\n\n# Metas\n${metas}<|endoftext|>\n`;
// 文字編碼器的指令：官方在「有音樂碼」時會把任務切成 cover（inference.py：
// `cover task: no src_audio but audio codes provided`、task_utils.TASK_INSTRUCTIONS["cover"]），
// 送給 DiT 的就是這一句。2026-11-30 用官方 Colab 實際跑一次，log 裡印出的
// 「DiT TEXT ENCODER INPUT」確認是這句——先前改成 DEFAULT_DIT_INSTRUCTION 是錯的，已改回。
export const INSTR_COVER = 'Generate audio semantic tokens based on the given conditions:';
export const INSTR_DIT = INSTR_COVER;   // 別名：呼叫端沿用 INSTR_DIT 這個名字
const LM_SYSTEM = '# Instruction\nGenerate audio semantic tokens based on the given conditions:\n\n';
// 文字編碼器：fp16，882 MB，**用 onnxconverter／onnxruntime 轉出來的**（keep_io_types，
// I/O 保持 fp32、邊界插 Cast）。先前兩顆都不能用：
//   - torch 內直接 .half() 匯出的 f16：onnxruntime-web 1.22 建不起 session（只回一串數字）
//   - int8（q8，474 MB）：同樣建不起來
// 實機驗證：舊的 converter 版 f16 在瀏覽器跑得起來，所以回到這個寫法。
// 換檔前一定要跑 work/_textenc_f16_check.py（Python + 官方 Qwen3 對照，cosine > 0.999）。
export const TEXT_ENCODER = 'qwen3_text_f16.onnx';

// ── 小工具 ──
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function randn(n, rnd) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const u = Math.max(rnd(), 1e-12), v = rnd(), r = Math.sqrt(-2 * Math.log(u));
    out[i] = r * Math.cos(2 * Math.PI * v);
    if (i + 1 < n) out[i + 1] = r * Math.sin(2 * Math.PI * v);
  }
  return out;
}

// 官方 _format_metadata_as_cot：timesignature "x/4" 只留分子；純數字字串先轉 int 再 PyYAML dump（sort_keys）
// 跟 Python 對照過：work/acestep_spike/browser/unit_check.html（yaml_golden.json）
export function cotYaml({ bpm, duration, keyscale, timesignature, caption, language }) {
  const items = [];
  const val = v => {
    if (typeof v === 'number') return String(Math.round(v));
    const s = String(v).trim();
    return /^\d+$/.test(s) ? String(parseInt(s, 10)) : yamlStr(s);     // Python 的 str.isdigit() → int
  };
  if (bpm) items.push(['bpm', val(+bpm)]);
  if (caption) items.push(['caption', yamlStr(String(caption).trim())]);   // 只有自動模式（CoT 重寫過的描述）才會有
  if (duration) items.push(['duration', val(+duration)]);
  if (keyscale) items.push(['keyscale', val(keyscale)]);
  if (language) items.push(['language', yamlStr(String(language).trim())]);
  if (timesignature) {
    const ts = String(timesignature).trim();
    items.push(['timesignature', val(ts.endsWith('/4') ? ts.split('/')[0] : ts)]);
  }
  return items.map(([k, v]) => `${k}: ${v}`).join('\n');
}
// PyYAML 的 plain scalar 規則（只處理這裡會出現的字串：調性、拍號）：
//   要加單引號的：開頭是指示字元、含 ": " 或 " #"、前後有空白、會被讀成別的型別（數字、布林、null）
function yamlStr(s) {
  const needs = s === '' || /^[-?:,\[\]{}#&*!|>'"%@`\s]/.test(s) || /:\s|:$|\s#|\s$/.test(s) ||
    /^(true|false|yes|no|on|off|null|~|y|n)$/i.test(s) || /^[-+]?(\d[\d_]*)?\.?\d+([eE][-+]?\d+)?$/.test(s);
  return needs ? `'${s.replace(/'/g, "''")}'` : s;
}
// 自動長度時，LM 自己「想」出來的那段 <think>…</think>：把 key: value 抓出來（官方 parse_lm_output）。
// 注意 caption：官方 use_cot_caption 會用 LM 重寫過的那段描述去當 DiT 的文字條件，
// 它比使用者短短的 "solo piano" 具體得多（樂器、織體、情緒、結尾），語意跟隨主要靠這個。
export function parseThought(text) {
  const out = {};
  let cur = null;                                   // 多行的 caption：後面縮排的行要接回去
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = line.match(/^\s*([A-Za-z_]+)\s*:\s*(.*)$/);
    if (m && !/^\s+\S/.test(line)) {
      const k = m[1].toLowerCase(), v = m[2].replace(/^['"]|['"]$/g, '').trim();
      cur = null;
      if (k === 'bpm') { const n = parseInt(v, 10); if (n > 0) out.bpm = n; }
      else if (k === 'duration') { const n = parseInt(v, 10); if (n > 0) out.duration = n; }
      else if (k === 'keyscale') out.keyscale = v;
      else if (k === 'timesignature') out.timesignature = v.replace(/\/\d+$/, '').trim();
      else if (k === 'language' && v && !/^(unknown|n\/a)$/i.test(v)) out.language = v;
      else if (k === 'caption' && v) { out.caption = v; cur = 'caption'; }
      continue;
    }
    if (cur === 'caption' && !/<\/think>|<think>/.test(line)) {
      const add = line.trim();
      if (add) out.caption = `${out.caption} ${add}`.replace(/\s+/g, ' ');
    }
  }
  return out;
}
// 使用者自己填的優先；沒填的欄位才用 LM 想的（自動長度時 duration 一律用 LM 的）
export function mergeMeta(user, thought, autoDuration) {
  const dur = autoDuration ? (thought.duration || user.duration || 30) : (user.duration || thought.duration || 30);
  return {
    bpm: user.bpm || thought.bpm || 120,
    keyscale: user.keyscale || thought.keyscale || '',
    timesignature: user.timesignature || thought.timesignature || 4,
    duration: dur,
    ...(thought.caption ? { caption: thought.caption } : {}),
    ...(thought.language ? { language: thought.language } : {}),
  };
}
export function metasText({ bpm, timesignature, keyscale, duration }) {
  return `- bpm: ${bpm || 'N/A'}\n- timesignature: ${timesignature || 'N/A'}\n- keyscale: ${keyscale || 'N/A'}\n- duration: ${Math.round(duration)} seconds\n`;
}

// 嵌入表（int8＋每列 fp32 縮放）查表
class Embed {
  constructor(q, s, dim) { this.q = new Int8Array(q); this.s = new Float32Array(s); this.dim = dim; }
  lookup(ids) {
    const d = this.dim, out = new Float32Array(ids.length * d);
    for (let i = 0; i < ids.length; i++) {
      const r = ids[i], sc = this.s[r], o = i * d, b = r * d;
      for (let j = 0; j < d; j++) out[o + j] = this.q[b + j] * sc;
    }
    return out;
  }
}

// Haar DCW（官方 dcw_primitives.dcw_double，zero padding、J=1），沿時間軸；x/den: [T,64] 攤平
export function haarDcw(x, den, T, t, low = 0.05, high = 0.02) {
  const C = 64, H = Math.ceil(T / 2), out = new Float32Array(T * C), s2 = Math.SQRT1_2;
  const a = t * low, b = (1 - t) * high;
  for (let k = 0; k < H; k++) {
    const i0 = 2 * k, i1 = 2 * k + 1, has1 = i1 < T;
    for (let c = 0; c < C; c++) {
      const xe = x[i0 * C + c], xo = has1 ? x[i1 * C + c] : 0, ye = den[i0 * C + c], yo = has1 ? den[i1 * C + c] : 0;
      let xl = (xe + xo) * s2, xh = (xe - xo) * s2;
      const yl = (ye + yo) * s2, yh = (ye - yo) * s2;
      xl += a * (xl - yl); xh += b * (xh - yh);
      out[i0 * C + c] = (xl + xh) * s2;
      if (has1) out[i1 * C + c] = (xl - xh) * s2;
    }
  }
  return out;
}

// RoPE（DiT：theta 1e6、head_dim 128），跟 Colab 匯出時一樣用 float64 算再轉 float32
function rope(T2) {
  const cos = new Float32Array(T2 * 128), sin = new Float32Array(T2 * 128);
  for (let p = 0; p < T2; p++) for (let i = 0; i < 64; i++) {
    const f = p / Math.pow(1e6, (2 * i) / 128), c = Math.cos(f), s = Math.sin(f);
    cos[p * 128 + i] = cos[p * 128 + 64 + i] = c;
    sin[p * 128 + i] = sin[p * 128 + 64 + i] = s;
  }
  return { cos, sin };
}

// ── 引擎 ──
// files：async (name) => ArrayBuffer（從 IndexedDB 或網路），name 是 ai-models.json 裡的 file 名
export class AceStep {
  constructor(ort, files, { log = () => {}, ep = null } = {}) {
    this.ort = ort; this.files = files; this.log = log;
    this.ep = ep;                 // 'webgpu' | 'wasm'；null = 自動
    this.sess = new Map();
    this.tok = null; this.embT = null; this.embL = null; this.lmCfg = null;
    this.timbre = null; this.silence = null;
  }

  async providers() {
    if (this.ep) return [this.ep];
    const ok = typeof navigator !== 'undefined' && navigator.gpu && await navigator.gpu.requestAdapter().catch(() => null);
    this.ep = ok ? 'webgpu' : 'wasm';
    return [this.ep];
  }
  // sparse：不用記憶體池、不做圖優化。大模型（文字編碼器 0.6B）在瀏覽器裡
  // 預設模式要配置 ≈ 檔案大小 × 2 的 arena，配置不出來 onnxruntime-web 只丟一個
  // 數字（就是那個位元組數）；sparse 大約只要 1 倍，代價是推論慢一些。
  async open(name, ep, opts) {
    const sparse = !!(opts && opts.sparse);
    const key = (ep ? `${name}@${ep}` : name) + (sparse ? '#sparse' : '');
    if (this.sess.has(key)) return this.sess.get(key);
    let buf = await this.files(name);
    const providers = ep ? [ep] : await this.providers();
    const conf = {
      executionProviders: providers,
      graphOptimizationLevel: sparse ? 'disabled' : 'all',
      enableMemPattern: !sparse,
      enableCpuMemArena: !sparse,
    };
    let s;
    try {
      s = await this.ort.InferenceSession.create(buf, conf);
      buf = null;            // 放掉 JS 這邊的整份模型，讓 GC 收得掉（大模型同時留兩份會爆）
    } catch (err) {
      // onnxruntime-web 有時只丟一個數字（wasm 內的例外），沒有檔名根本不知道是哪一顆
      // 印「這一次實際用的後端」，不是主後端（this.ep）；否則 wasm 的嘗試也會寫 webgpu
      throw new Error(`模型檔 ${name} 載不起來（後端 ${providers.join('+')}${sparse ? '、省記憶體模式' : ''}）：${err && err.message ? err.message : err}`);
    }
    this.sess.set(key, s);
    return s;
  }
  async close(prefix) {
    for (const [k, s] of [...this.sess]) if (!prefix || k.startsWith(prefix)) { await s.release(); this.sess.delete(k); }
  }
  T(type, data, dims) { return new this.ort.Tensor(type, data, dims); }
  f32(data, dims) { return this.T('float32', data, dims); }

  async init() {
    if (this.tok) return;
    const [v, m, cfg, tv, sil] = await Promise.all(['vocab.json', 'merges.txt', 'lm_config.json', 'timbre_silence_f32.bin', 'silence_latent_f32.bin'].map(f => this.files(f)));
    this.tok = await QwenTokenizer.load(v, m);
    this.lmCfg = JSON.parse(new TextDecoder().decode(cfg));
    this.timbre = new Float32Array(tv);
    this.silence = new Float32Array(sil);             // [15000, 64]
  }
  async embedText() {
    if (!this.embT) { const [q, s] = await Promise.all([this.files('text_embed_i8.bin'), this.files('text_embed_scale.bin')]); this.embT = new Embed(q, s, 1024); }
    return this.embT;
  }
  async embedLM() {
    if (!this.embL) { const [q, s] = await Promise.all([this.files('lm_embed_i8.bin'), this.files('lm_embed_scale.bin')]); this.embL = new Embed(q, s, this.lmCfg.hidden); }
    return this.embL;
  }

  // 1. 條件編碼：回傳 ehs Float32Array [Le, 2048] 與 Le
  async encode(o) {
    const { caption, lyrics, language = 'unknown', bpm, keyscale, timesignature, duration } = o;
    await this.init();
    const E = await this.embedText();
    // 文字編碼器的序列長度被寫死在匯出的圖裡（68＝匯出時那句 caption 的 token 數），
    // 餵別的長度會噴 "cannot be reshaped ... requested shape:{68,1}"。
    // caption 都是短句，所以統一截斷／補齊到 68（用 <|endoftext|> 補）。
    const TEXT_LEN = 68, PAD_ID = 151643;
    const tIds = this.tok.encode(SFT(INSTR_DIT, caption, metasText({ bpm, timesignature, keyscale, duration })), { eos: true }).slice(0, TEXT_LEN);
    while (tIds.length < TEXT_LEN) tIds.push(PAD_ID);
    const lIds = this.tok.encode(`# Languages\n${language}\n\n# Lyric\n${lyrics}<|endoftext|>`, { eos: true }).slice(0, 2048);
    let th;
    if (o.textHidden) th = this.f32(o.textHidden, [1, tIds.length, 1024]);          // 測試用：直接給文字向量
    else {
      // 文字編碼器：q8 在 onnxruntime-web 1.22 兩種後端都跑不起來（會丟數字錯誤碼），
      // 所以用 2026-11-30 重匯、驗過 cosine 的 f16（見檔頭）。載不起來就把原因講清楚。
      // 文字編碼器是整條流程裡最大的一顆，各家的限制都不一樣：
      //   WebGPU 對單一 buffer 有上限（大權重會直接配不出來）、wasm 有記憶體上限、
      //   省記憶體模式（不建 arena）又要多花時間。所以照「最省事到最克難」一階一階試，
      //   每次都先把上一顆 session 放掉，成功就繼續跑。
      const feeds = () => ({ embeds: this.f32(E.lookup(tIds), [1, tIds.length, 1024]) });
      const tries = [
        { ep: null, sparse: false, label: '自動後端' },
        { ep: null, sparse: true, label: '自動後端＋省記憶體' },
        { ep: 'wasm', sparse: true, label: 'wasm＋省記憶體' },
        { ep: 'webgpu', sparse: true, label: 'webgpu＋省記憶體' },
      ];
      const errs = [];
      let te = null;
      for (const t of tries) {
        try {
          te = await this.open(TEXT_ENCODER, t.ep || undefined, t.sparse ? { sparse: true } : undefined);
          th = (await te.run(feeds())).hidden;
          break;
        } catch (e) {
          const raw = e && e.message ? e.message : e;
          errs.push(`${t.label}：${raw}`);
          te = null;
          await this.close('qwen3_text').catch(() => {});
        }
      }
      if (!te) {
        throw new Error(`文字編碼器（${TEXT_ENCODER}）在這台裝置上跑不起來，試過 ${errs.length} 種設定：\n` +
          errs.join('\n'));
      }
      await this.close('qwen3_text');
    }
    const ce = await this.open('cond_lyric_q4.onnx');
    const r = await ce.run({ text_hidden: th, lyric_embeds: this.f32(E.lookup(lIds), [1, lIds.length, 1024]) });
    await this.close('cond_lyric');
    const ly = r.lyric_out.data, tx = r.text_out.data, Le = lIds.length + 1 + tIds.length;
    const ehs = new Float32Array(Le * 2048);
    ehs.set(ly, 0); ehs.set(this.timbre, ly.length); ehs.set(tx, ly.length + 2048);
    this.embT = null;                                  // 文字嵌入表 155 MB，之後用不到
    return { ehs, Le, tIds, lIds, textHidden: th.data };
  }

  // 2. 作曲 LM：回傳 Int32Array 音樂碼（0..63999）
  async compose({ caption, lyrics, bpm, keyscale, timesignature, duration, autoDuration, cotOnly, seed = 0, temperature = 0.85, topP = 0.9, cfgScale = 2.0, onCode, onThink, signal }) {
    await this.init();
    const cfg = this.lmCfg, E = await this.embedLM();
    let meta = { bpm, keyscale, timesignature, duration };
    const user = `# Caption\n${caption}\n\n# Lyric\n${lyrics}\n`;
    const uIds = this.tok.encode(chatPrompt(LM_SYSTEM, 'NO USER INPUT') + '<think>\n\n</think>\n\n');
    const nb = 4, blocks = [];
    // KV cache 留在 GPU：圖有 present_k/v（＝past＋new 串好）就讓它們輸出成 gpu-buffer、直接餵下一步。
    // 實測 Intel 內顯一段 7 層 126 → 55 ms。舊版圖（沒有 present）或 wasm 時改在 CPU 串接。
    const gpuKv = (await this.providers())[0] === 'webgpu';
    for (let i = 0; i < nb; i++) {
      const name = `lm_block_${i}_q4.onnx`;
      const buf = await this.files(name);
      const probe = !this.sess.has(name) && gpuKv ? await this.ort.InferenceSession.create(buf, { executionProviders: ['wasm'] }).catch(() => null) : null;
      const hasPresent = probe ? probe.outputNames.includes('present_k') : false;
      if (probe) await probe.release();
      if (gpuKv && hasPresent && !this.sess.has(name)) {
        this.sess.set(name, await this.ort.InferenceSession.create(buf, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all',
          preferredOutputLocation: { h_out: 'gpu-buffer', new_k: 'gpu-buffer', new_v: 'gpu-buffer', present_k: 'gpu-buffer', present_v: 'gpu-buffer' } }));
      }
      blocks.push(await this.open(name));
    }
    const head = await this.open('lm_head_q4.onnx');
    const onGpu = blocks.every(b => b.outputNames.includes('present_k')) && gpuKv;
    const K = 7, KVH = cfg.kv_heads, HD = cfg.head_dim, D = cfg.hidden;
    const first = cfg.audio_code_first, eos = cfg.eos_token_id;
    const newKv = () => Array.from({ length: nb }, () => ({ k: this.f32(new Float32Array(0), [K, KVH, 0, HD]), v: this.f32(new Float32Array(0), [K, KVH, 0, HD]), gpu: [] }));
    const cat = (a, b) => {                            // [K,KVH,P,HD] + [K,KVH,S,HD] 沿第 2 維串接
      const P = a.dims[2], S = b.dims[2], out = new Float32Array(K * KVH * (P + S) * HD), A = a.data, B = b.data;
      for (let x = 0; x < K * KVH; x++) {
        out.set(A.subarray(x * P * HD, (x + 1) * P * HD), x * (P + S) * HD);
        out.set(B.subarray(x * S * HD, (x + 1) * S * HD), x * (P + S) * HD + P * HD);
      }
      return this.f32(out, [K, KVH, P + S, HD]);
    };
    const step = async (ids, kv) => {
      let h = this.f32(E.lookup(ids), [1, ids.length, D]);
      const tmp = [];
      for (let i = 0; i < nb; i++) {
        const r = await blocks[i].run({ h, past_k: kv[i].k, past_v: kv[i].v });
        if (onGpu) {
          r.new_k.dispose(); r.new_v.dispose();
          for (const x of kv[i].gpu) x.dispose();       // 上一步的 present 用完了
          kv[i] = { k: r.present_k, v: r.present_v, gpu: [r.present_k, r.present_v] };
          if (i > 0) tmp.push(h);
        } else kv[i] = { k: cat(kv[i].k, r.new_k), v: cat(kv[i].v, r.new_v), gpu: [] };
        h = r.h_out;
      }
      const lg = (await head.run({ h })).logits;
      if (onGpu) { tmp.forEach(x => x.dispose && x.dispose()); h.dispose && h.dispose(); }
      return lg.data;
    };
    const freeKv = kv => kv.forEach(x => x.gpu.forEach(t => t.dispose()));
    this.log(`作曲 LM：KV cache ${onGpu ? '留在顯示卡' : '在 CPU 串接'}`);
    const rnd = mulberry32(seed ^ 0x5eed);
    // 取樣一個 token：top-p（官方：在溫度之前，用原始 logits 的 softmax）→ 溫度。
    // 機率小於 1e-9 的不可能擠進 top-p 的累積，先篩掉再排序（整串 15 萬個排序會慢很多）。
    const takePick = (lg, offset, count, gp, ip) => {
      let mx = -Infinity;
      for (let i = 0; i < count; i++) { const v = lg[offset + i]; gp[i] = v; if (v > mx) mx = v; }
      let z = 0, m = 0;
      const floor = mx - 20.7;                         // exp(-20.7) ≈ 1e-9
      for (let i = 0; i < count; i++) { const v = gp[i]; if (v > floor) { z += Math.exp(v - mx); ip[m++] = i; } }
      if (!m) return 0;
      const cand = ip.subarray(0, m).sort((a, b) => gp[b] - gp[a]);
      let cum = 0, keep = 0;
      while (keep < m) { cum += Math.exp(gp[cand[keep]] - mx) / z; keep++; if (cum > topP) break; }
      let zt = 0;
      const top = gp[cand[0]];
      for (let i = 0; i < keep; i++) zt += Math.exp((gp[cand[i]] - top) / temperature);
      let r = rnd() * zt, out = cand[keep - 1];
      for (let i = 0; i < keep; i++) { r -= Math.exp((gp[cand[i]] - top) / temperature); if (r <= 0) { out = cand[i]; break; } }
      return out;
    };

    // 第一階段（自動長度）：官方 CoT——讓 LM 自己想 bpm／長度／調性／拍號，停止於 </think>。
    // CFG 這一段一定要關（cfg_scale > 1 會扭曲文字 logits：斷行、caption 被截斷）。
    if (autoDuration) {
      const kv = newKv();
      let lg = await step(this.tok.encode(chatPrompt(LM_SYSTEM, user)), kv);
      const gp = new Float64Array(lg.length), ip = new Int32Array(lg.length), out = [];
      for (let i = 0; i < 220; i++) {
        if (signal && signal.aborted) throw new DOMException('已取消', 'AbortError');
        const id = takePick(lg, 0, lg.length, gp, ip);
        if (id === IM_END || id === EOT) break;
        out.push(id);
        if (onThink) onThink(Math.min(1, i / 60));
        if (this.tok.decode(out).includes('</think>')) break;
        lg = await step([id], kv);
      }
      freeKv(kv);
      const thought = this.tok.decode(out);
      this.thought = thought;                      // 測試用：把 LM 想的那段留下來
      meta = mergeMeta(meta, parseThought(thought), true);
      this.log(`AI 決定：${meta.duration} 秒、${meta.bpm} BPM、${meta.keyscale || '（調性未知）'}、${meta.timesignature}/4`);
      if (cotOnly) {                            // 測試用：只想看「想」了什麼，不跑後面的音樂碼
        await this.close('lm_'); this.embL = null;
        return { codes: new Int32Array(0), meta };
      }
    }
    const dur = Math.max(8, Math.min(240, Math.round(meta.duration || duration || 30)));
    meta.duration = dur;
    const cIds = this.tok.encode(chatPrompt(LM_SYSTEM, user) + `<think>\n${cotYaml(meta)}\n</think>\n\n`);
    const n = Math.round(dur * CODE_HZ);
    const kc = newKv(), ku = newKv();
    let lc = await step(cIds, kc), lu = await step(uIds, ku);
    const codes = new Int32Array(n), g = new Float64Array(MAX_CODE), idx = new Int32Array(MAX_CODE);
    for (let t = 0; t < n; t++) {
      if (signal && signal.aborted) throw new DOMException('已取消', 'AbortError');
      // CFG（只在 64000 個有效碼上；EOS 在到達目標數量前被擋掉，所以不用算）
      for (let i = 0; i < MAX_CODE; i++) g[i] = lu[first + i] + cfgScale * (lc[first + i] - lu[first + i]);
      const code = takePick(g, 0, MAX_CODE, g, idx);
      codes[t] = code;
      if (onCode) onCode(t + 1, n);
      if (t + 1 < n) { const tid = [first + code]; lc = await step(tid, kc); lu = await step(tid, ku); }
    }
    void eos;
    freeKv(kc); freeKv(ku);
    await this.close('lm_');
    this.embL = null;                                  // LM 嵌入表 222 MB
    return { codes, cIds, uIds, meta };
  }

  // 3. 音樂碼 → 25 Hz 提示 [T,64]
  async hints(codes, T) {
    await this.init();
    const fq = await this.open('fsq_decode.onnx');
    const q = (await fq.run({ codes: this.T('int64', BigInt64Array.from(codes, BigInt), [1, codes.length]) })).quantized;
    const dt = await this.open('detokenizer.onnx');
    const h = (await dt.run({ quantized: q })).latents.data;
    await this.close('fsq_'); await this.close('detok');
    const out = new Float32Array(T * 64), have = Math.min(T, h.length / 64);
    out.set(h.subarray(0, have * 64));
    for (let i = have; i < T; i++) out.set(this.silence.subarray((i % 15000) * 64, (i % 15000 + 1) * 64), i * 64);
    return out;
  }

  // 4. DiT 8 步：回傳 latent [T,64]
  async diffuse({ ehs, Le, hints, T, noise, onStep, signal, steps }) {
    // steps：預設 8（官方 turbo）；測試要「只跑一步」時給 1，排程就變成 [1.0]
    const sched = steps ? Array.from({ length: steps }, (_, i) => 1 - i / steps) : SCHED;
    const ctx = new Float32Array(T * 128);
    for (let i = 0; i < T; i++) { ctx.set(hints.subarray(i * 64, (i + 1) * 64), i * 128); ctx.fill(1, i * 128 + 64, (i + 1) * 128); }
    const ehsT = this.f32(ehs, [1, Le, 2048]), ctxT = this.f32(ctx, [1, T, 128]);
    const din = await this.open('dit_in_q4.onnx'), dout = await this.open('dit_out_q4.onnx');
    const layers = [];
    for (let i = 0; i < 24; i++) layers.push(await this.open(`dit_layer_${String(i).padStart(2, '0')}_q4.onnx`));
    const sl1 = this.f32(new Float32Array([1]), [1]), sl0 = this.f32(new Float32Array([0]), [1]);
    let x = noise.slice();
    let rp = null;
    for (let s = 0; s < sched.length; s++) {
      if (signal && signal.aborted) throw new DOMException('已取消', 'AbortError');
      const tc = sched[s], xt = this.f32(x, [1, T, 64]);
      const a = await din.run({ xt, t: this.f32(new Float32Array([tc]), [1]), encoder_hidden_states: ehsT, context_latents: ctxT });
      const Tp = a.h.dims[1];
      if (!rp) { const r = rope(Tp); rp = { cos: this.f32(r.cos, [1, Tp, 128]), sin: this.f32(r.sin, [1, Tp, 128]) }; }
      let h = a.h;
      for (let i = 0; i < 24; i++) {
        h = (await layers[i].run({ h, tproj: a.tproj, enc: a.enc, cos: rp.cos, sin: rp.sin, sliding: i % 2 === 0 ? sl1 : sl0 })).h_out;
        if (onStep) onStep(s + (i + 1) / 24, sched.length);
      }
      const v = (await dout.run({ h, temb: a.temb, xt })).vt.data;
      const dt = s === sched.length - 1 ? tc : tc - sched[s + 1];
      const nx = new Float32Array(T * 64), den = new Float32Array(T * 64);
      for (let i = 0; i < nx.length; i++) { nx[i] = x[i] - v[i] * dt; den[i] = x[i] - v[i] * tc; }
      x = haarDcw(nx, den, T, tc);
    }
    await this.close('dit_');
    // 有的顯示卡後端會靜默算出 NaN/Inf（接下來 VAE 會把它變成雜訊）→ 直接講清楚，不要給使用者一個「雜音檔」
    for (let i = 0; i < x.length; i++)
      if (!Number.isFinite(x[i])) throw new Error('DiT 算出無效值（NaN／Inf），這個顯示卡後端不穩定；請在「處理器」改成「只用 CPU」再試一次');
    return x;
  }

  // VAE 用哪個後端：卷積很多，Intel 內顯的 WebGPU 實測比 CPU 慢一倍（2.56 秒音訊：WebGPU 22 s、wasm 12 s），
  // 獨立顯卡則通常 WebGPU 快很多——所以第一次各跑一小段（64 格）比快慢，記在 localStorage。
  async vaeBackend() {
    if (this._vaeEp) return this._vaeEp;
    if ((await this.providers())[0] !== 'webgpu') return (this._vaeEp = 'wasm');
    const KEY = 'zhiyin-acestep-vae-ep';
    const known = this.vaeHint || (typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null);   // worker 沒有 localStorage：主畫面傳進來
    if (known === 'webgpu' || known === 'wasm') return (this._vaeEp = known);
    const z = this.f32(new Float32Array(64 * 32), [1, 64, 32]), t = {};
    for (const ep of ['webgpu', 'wasm']) {
      const s = await this.open('vae_decoder.onnx', ep);
      await s.run({ latents: z });                       // 第一次含編譯，不算
      const t0 = performance.now();
      await s.run({ latents: z });
      t[ep] = performance.now() - t0;
    }
    this._vaeEp = t.webgpu <= t.wasm ? 'webgpu' : 'wasm';
    await this.close('vae_decoder.onnx@' + (this._vaeEp === 'webgpu' ? 'wasm' : 'webgpu'));
    this.log(`VAE 後端：WebGPU ${t.webgpu.toFixed(0)} ms、CPU ${t.wasm.toFixed(0)} ms → 用 ${this._vaeEp}`);
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, this._vaeEp);
    if (this.onVaeBackend) this.onVaeBackend(this._vaeEp);
    return this._vaeEp;
  }

  // 4b. 翻唱／重繪：音檔（48 kHz 立體聲）→ VAE 編碼 → 音樂碼
  //     vae_encoder：audio [1,2,S] → latents [1,64,S/1920]
  //     audio_tokenizer：latents [1,W,64] → codes [1,W/5]（25 Hz 提示 → 5 Hz 音樂碼）
  async audioCodes(left, right, { maxFrames = 240 * LAT_HZ, signal } = {}) {
    await this.init();
    const W = Math.max(64, Math.min(maxFrames, Math.floor(Math.min(left.length, right.length) / 1920)));
    const S = W * 1920;
    const buf = new Float32Array(2 * S);
    buf.set(left.subarray(0, S), 0);
    buf.set(right.subarray(0, S), S);
    const enc = await this.open('vae_encoder.onnx', await this.vaeBackend());
    if (signal && signal.aborted) throw new DOMException('已取消', 'AbortError');
    const lat = (await enc.run({ audio: this.f32(buf, [1, 2, S]) })).latents;   // [1,64,W]
    await this.close('vae_encoder');
    const x = new Float32Array(W * 64);
    for (let t = 0; t < W; t++) for (let c = 0; c < 64; c++) x[t * 64 + c] = lat.data[c * W + t];
    const tk = await this.open('audio_tokenizer.onnx');
    const out = (await tk.run({ latents: this.f32(x, [1, W, 64]) })).codes;      // [1,N]
    await this.close('audio_tokenizer');
    return { codes: Int32Array.from(out.data, v => v), frames: W };
  }

  // 5. VAE 分段解碼 → [L, R] 兩個 Float32Array（48 kHz）
  async decode(lat, T, { chunk = 256, overlap = 64, onChunk } = {}) {
    const vae = await this.open('vae_decoder.onnx', await this.vaeBackend());
    const stride = chunk - 2 * overlap, n = Math.ceil(T / stride), L = [], R = [];
    for (let i = 0; i < n; i++) {
      const cs = i * stride, ce = Math.min(cs + stride, T), ws = Math.max(0, cs - overlap), we = Math.min(T, ce + overlap), W = we - ws;
      const z = new Float32Array(64 * W);                  // [1,64,W]（channel first）
      for (let t = 0; t < W; t++) for (let c = 0; c < 64; c++) z[c * W + t] = lat[(ws + t) * 64 + c];
      const a = (await vae.run({ latents: this.f32(z, [1, 64, W]) })).audio, S = a.dims[2], up = S / W;
      const ts = Math.round((cs - ws) * up), te = Math.round((we - ce) * up), d = a.data;
      L.push(d.slice(ts, S - te)); R.push(d.slice(S + ts, 2 * S - te));
      if (onChunk) onChunk(i + 1, n);
    }
    await this.close('vae_');
    const join = parts => { const o = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
    const l = join(L), r = join(R);
    let pk = 0;
    for (let i = 0; i < l.length; i++) { const v = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (v > pk) pk = v; }
    if (pk > 1) for (let i = 0; i < l.length; i++) { l[i] /= pk; r[i] /= pk; }
    return { left: l, right: r, peak: pk };
  }

  // 一條龍：文字 → 整首歌。
  // 自動長度（autoDuration）：先讓 LM 自己想長度（CoT），文字條件要用「想出來的」那組 metas 編碼，
  // 所以順序是 compose（含 CoT＋音樂碼）→ encode → DiT。長度不是使用者給的，T 要等 compose 回來才知道。
  async generate(o) {
    const prog = o.onProgress || (() => {});
    prog({ stage: 'encode', f: 0 });
    prog({ stage: 'compose', f: 0 });
    let codes, meta;
    if (o.ref && o.ref.left && o.ref.right) {
      // 翻唱：不跑 LM，直接拿參考音軌的音樂碼當 DiT 的條件（官方 cover = 「有音樂碼、沒有 src_audio」）
      const r = await this.audioCodes(o.ref.left, o.ref.right, { signal: o.signal });
      codes = r.codes;
      const refSec = Math.min(240, Math.max(8, r.frames / LAT_HZ));
      meta = { duration: (o.duration && o.duration >= 8) ? o.duration : refSec, bpm: o.bpm, keyscale: o.keyscale,
               timesignature: o.timesignature, language: o.language };
      this.log(`翻唱參考：${(r.frames / LAT_HZ).toFixed(1)} 秒、${codes.length} 個音樂碼`);
      prog({ stage: 'compose', f: 1 });
    } else {
      ({ codes, meta } = await this.compose({ ...o, signal: o.signal,
        onThink: f => prog({ stage: 'encode', f: 0.7 * f }),
        onCode: (i, n) => prog({ stage: 'compose', f: i / n }) }));
    }
    const duration = Math.max(8, Math.min(240, Math.round(meta.duration || o.duration || 30)));
    const T = Math.max(Math.round(duration * LAT_HZ), 128);
    prog({ stage: 'encode', f: 0.7 });
    // 純音樂時語言一律 unknown（官方也是）；CoT 想出來的語言不能蓋掉這個規則
    const language = o.instrumental ? 'unknown' : (meta.language || o.language);
    const enc = await this.encode({ ...o, ...meta, duration, language });
    prog({ stage: 'encode', f: 1 });
    const hints = await this.hints(codes, T);
    const noise = o.noise || randn(T * 64, mulberry32((o.seed || 0) ^ 0xd17));
    const lat = await this.diffuse({ ehs: enc.ehs, Le: enc.Le, hints, T, noise, signal: o.signal, onStep: (s, n) => prog({ stage: 'diffuse', f: s / n }) });
    const wav = await this.decode(lat, T, { onChunk: (i, n) => prog({ stage: 'decode', f: i / n }) });
    prog({ stage: 'done', f: 1 });
    return { ...wav, codes, meta, sampleRate: SR, duration: wav.left.length / SR };
  }
}
