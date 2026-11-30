// AI 作曲（ACE-Step）的背景執行緒：模型從 IndexedDB（zhiyin-ai-models）讀，推論在這裡跑，主畫面不卡。
// 訊息：{ type:'generate', id, opts }｜{ type:'cancel', id }
// 回覆：{ type:'progress', id, stage, f }｜{ type:'done', id, left, right, peak, codes, ms, ep }｜{ type:'error', id, message }
import { AceStep } from './engine.js';

const DB = 'zhiyin-ai-models', STORE = 'models';
let ort = null, eng = null, byFile = null;
const ctrls = new Map();

function idbGet(key) {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const d = r.result, q = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      q.onsuccess = () => { d.close(); res(q.result || null); };
      q.onerror = () => { d.close(); rej(q.error); };
    };
  });
}

async function setup(base, manifest, prefer) {
  if (!ort) {
    ort = await import(new URL('assets/vendor/ort-webgpu/ort.webgpu.min.mjs', base).href);
    ort.env.wasm.wasmPaths = new URL('assets/vendor/ort-webgpu/', base).href;
    ort.env.wasm.numThreads = Math.min(4, (self.navigator && navigator.hardwareConcurrency) || 2);
  }
  byFile = {};
  for (const [k, e] of Object.entries(manifest)) if (e.acestep) byFile[e.file] = k;
  const files = async f => {
    const k = byFile[f];
    const r = k && await idbGet(k);
    if (!r || !r.buf) throw new Error(`模型檔 ${f} 還沒安裝，請先在「AI 作曲」視窗按一鍵安裝`);
    return r.buf;
  };
  const want = prefer === 'cpu' ? 'wasm' : 'auto';
  if (!eng || eng.want !== want) {
    if (eng) await eng.close().catch(() => {});
    eng = new AceStep(ort, files, { ep: want === 'wasm' ? 'wasm' : null });
    eng.want = want;
  }
  return eng;
}

self.onmessage = async ({ data: m }) => {
  if (m.type === 'cancel') { const c = ctrls.get(m.id); if (c) c.abort(); return; }
  if (m.type !== 'generate') return;
  const ctrl = new AbortController();
  ctrls.set(m.id, ctrl);
  const t0 = performance.now();
  let stage = '';                                    // 出錯時要說是在哪一階段掛掉的
  try {
    const e = await setup(m.base, m.manifest, m.opts.prefer);
    e.vaeHint = m.vaeEp || null;
    e.onVaeBackend = ep => self.postMessage({ type: 'vae-ep', id: m.id, ep });
    const r = await e.generate({ ...m.opts, signal: ctrl.signal,
      onProgress: p => { stage = p.stage || stage; self.postMessage({ type: 'progress', id: m.id, ...p }); } });
    self.postMessage({ type: 'done', id: m.id, left: r.left, right: r.right, peak: r.peak, codes: r.codes, meta: r.meta,
      ms: performance.now() - t0, ep: e.ep, vaeEp: e._vaeEp }, [r.left.buffer, r.right.buffer]);
  } catch (err) {
    await (eng && eng.close().catch(() => {}));
    const raw = err && err.message ? err.message : String(err);
    self.postMessage({ type: 'error', id: m.id, aborted: err && err.name === 'AbortError',
      message: (stage ? `在「${stage}」階段：` : '') + raw });
  } finally { ctrls.delete(m.id); }
};
