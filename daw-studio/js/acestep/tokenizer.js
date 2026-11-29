// Qwen2/Qwen3 的 byte-level BPE（ACE-Step 的文字編碼器與作曲 LM 共用同一套）
//
// 只要 vocab.json（2.7 MB）＋ merges.txt（1.6 MB）：
//   - 26 個特殊 token（<|endoftext|>=151643 … </think>=151668）寫死在這裡
//   - LM 的 65,535 個 <|audio_code_N|> 就是 151669 + N，不用下載 added_tokens.json（2.2 MB）
// 跟 Python（transformers 4.57、tokenizers 0.22）逐 token 對照過：work/acestep_spike/browser/tok_check.html
//
// 跟官方一致的細節
//   - 正規化：NFC
//   - 預切：Qwen2 的 regex（下面 PRE），behavior Isolated
//   - 特殊 token 先切出來，不進 BPE
//   - 文字編碼器的 tokenizer 會在結尾自動補 <|endoftext|>（tokenizer.json 的 TemplateProcessing），LM 的不會
//     → encode(text, { eos: true }) 由呼叫端決定
export const SPECIAL = {
  '<|endoftext|>': 151643, '<|im_start|>': 151644, '<|im_end|>': 151645,
  '<|object_ref_start|>': 151646, '<|object_ref_end|>': 151647, '<|box_start|>': 151648, '<|box_end|>': 151649,
  '<|quad_start|>': 151650, '<|quad_end|>': 151651, '<|vision_start|>': 151652, '<|vision_end|>': 151653,
  '<|vision_pad|>': 151654, '<|image_pad|>': 151655, '<|video_pad|>': 151656,
  '<tool_call>': 151657, '</tool_call>': 151658, '<|fim_prefix|>': 151659, '<|fim_middle|>': 151660,
  '<|fim_suffix|>': 151661, '<|fim_pad|>': 151662, '<|repo_name|>': 151663, '<|file_sep|>': 151664,
  '<tool_response>': 151665, '</tool_response>': 151666, '<think>': 151667, '</think>': 151668,
};
export const EOT = 151643, IM_END = 151645, AUDIO_CODE_FIRST = 151669;

// Qwen2 預切 regex（tokenizer.json → pre_tokenizer.pretokenizers[0].pattern.Regex），JS 要 u 旗標
const PRE = /(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;
const SPECIAL_RE = new RegExp(Object.keys(SPECIAL).map(s => s.replace(/[|<>/\\^$.*+?()[\]{}]/g, '\\$&')).join('|'), 'g');

// GPT-2 的 bytes → unicode 對照表
function byteMap() {
  const bs = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice();
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n); n++; }
  const m = new Array(256);
  bs.forEach((b, i) => { m[b] = String.fromCharCode(cs[i]); });
  return m;
}

export class QwenTokenizer {
  // vocab: {token: id}；merges: merges.txt 全文
  constructor(vocab, mergesText) {
    this.vocab = vocab instanceof Map ? vocab : new Map(Object.entries(vocab));
    this.ranks = new Map();
    const lines = mergesText.split('\n');
    let r = 0;
    for (const ln of lines) {
      if (!ln || ln.startsWith('#version')) continue;
      this.ranks.set(ln, r++);              // "a b" → 名次（官方 merges 是「左 空白 右」）
    }
    this.b2u = byteMap();
    this.u2b = new Map(this.b2u.map((c, i) => [c, i]));
    this.inv = null;
    this.cache = new Map();
    this.enc = new TextEncoder();
  }

  static async load(vocabBuf, mergesBuf) {
    const td = new TextDecoder();
    return new QwenTokenizer(JSON.parse(td.decode(vocabBuf)), td.decode(mergesBuf));
  }

  bpe(word) {
    const hit = this.cache.get(word);
    if (hit) return hit;
    let parts = Array.from(word);
    while (parts.length > 1) {
      let best = -1, bestRank = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const rk = this.ranks.get(parts[i] + ' ' + parts[i + 1]);
        if (rk !== undefined && rk < bestRank) { bestRank = rk; best = i; }
      }
      if (best < 0) break;
      const a = parts[best], b = parts[best + 1], out = [];
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1 && parts[i] === a && parts[i + 1] === b) { out.push(a + b); i++; }
        else out.push(parts[i]);
      }
      parts = out;
    }
    const ids = parts.map(p => {
      const id = this.vocab.get(p);
      if (id === undefined) throw new Error('BPE 找不到 token：' + JSON.stringify(p));
      return id;
    });
    if (this.cache.size < 50000) this.cache.set(word, ids);
    return ids;
  }

  encodeOrdinary(text, out) {
    for (const m of text.normalize('NFC').matchAll(PRE)) {
      const bytes = this.enc.encode(m[0]);
      let s = '';
      for (const b of bytes) s += this.b2u[b];
      for (const id of this.bpe(s)) out.push(id);
    }
  }

  // eos：文字編碼器要 true（官方 tokenizer 自動補 <|endoftext|>），LM 用 false
  encode(text, { eos = false } = {}) {
    const out = [];
    let last = 0;
    for (const m of text.matchAll(SPECIAL_RE)) {
      if (m.index > last) this.encodeOrdinary(text.slice(last, m.index), out);
      out.push(SPECIAL[m[0]]);
      last = m.index + m[0].length;
    }
    if (last < text.length) this.encodeOrdinary(text.slice(last), out);
    if (eos) out.push(EOT);
    return out;
  }

  decode(ids) {
    if (!this.inv) {
      this.inv = new Map();
      for (const [t, i] of this.vocab) this.inv.set(i, t);
      for (const [t, i] of Object.entries(SPECIAL)) this.inv.set(i, t);
    }
    const bytes = [];
    let s = '';
    const flush = () => { if (bytes.length) { s += new TextDecoder().decode(new Uint8Array(bytes)); bytes.length = 0; } };
    for (const id of ids) {
      if (id >= AUDIO_CODE_FIRST) { flush(); s += `<|audio_code_${id - AUDIO_CODE_FIRST}|>`; continue; }
      const t = this.inv.get(id);
      if (t === undefined) continue;
      if (SPECIAL[t] !== undefined) { flush(); s += t; continue; }
      for (const ch of t) bytes.push(this.u2b.get(ch));
    }
    flush();
    return s;
  }
}

// Qwen3 的 chat template（只用到 system＋user＋開著的 assistant，跟官方 apply_chat_template 輸出一樣）
export function chatPrompt(system, user) {
  return `<|im_start|>system\n${system}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`;
}
