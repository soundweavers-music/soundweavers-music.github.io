// 本機 AI 模型中心（IndexedDB）——全站所有 AI 工具共用同一個流程
//
//  模型檔不進 repo（GitHub 單檔 100 MB、Pages 1 GB 上限），放在 Hugging Face。
//  使用者第一次用到某個功能時按「一鍵安裝」：瀏覽器直接下載 → 逐檔驗證 SHA-256 → 存進 IndexedDB，
//  之後工具直接從這裡讀，不會再連網。（GitHub Release 的網址沒有 CORS 標頭、網頁不能直接下載，
//  所以 2026-11-29 起改放 HF；舊的 GitHub 網址留在 mirror 欄位，連不上 HF 時改用「選檔案」安裝。）
//
//  用法
//    ZhiyinModels.mount(el, 'funasr-nano')              單一模型的安裝卡
//    ZhiyinModels.mountSet(el, 'acestep-core', {title}) 一整組（例如 ACE-Step 45 個檔）
//    ZhiyinModels.get(key) → {buf, meta} | null        工具讀模型
//    ZhiyinModels.install(keys, onProgress)             程式自己觸發安裝（回傳 Promise）
//    ZhiyinModels.status(keys) → {have, missing, bytes, missingBytes}
//  安裝狀態改變時，document 會收到 "zhiyin-model-changed" 事件。
(function () {
  "use strict";
  var DB_NAME = "zhiyin-ai-models", STORE = "models", VERSION = 1;
  var META = "\u0000meta:";      // 每個模型旁邊放的小抄（只有 meta，沒有 buffer）；模型 key 不可能長這樣
  var BASE = document.currentScript ? new URL(".", document.currentScript.src) : new URL("/assets/", location.origin);
  var MANIFEST = new URL("ai-models.json", BASE);
  var PARALLEL = 2;              // 同時下載幾個檔：太多會吃記憶體（每個檔下載完整個留在記憶體裡驗雜湊）
  var dbp = null, manp = null;

  // 英文頁（<html lang="en">，例如 /en/tools/create/）用英文介面；中文頁與 /hans/ 維持中文。
  // 這裡自己判斷、而不是交給 assets/i18n-runtime.js：那支只換靜態文字節點，
  // 換不到進度、錯誤訊息這種當場組出來的句子。
  // 呼叫端可以另外給 titleEn／whyEn；manifest 的模型名稱可用 nameEn。
  var EN = /^en\b/i.test(document.documentElement.lang || "");
  function T(zh, en) { return EN ? en : zh; }

  // ── IndexedDB ──
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function tx(mode) {
    return db().then(function (d) { return d.transaction(STORE, mode).objectStore(STORE); });
  }
  function req(mode, fn) {
    return tx(mode).then(function (s) {
      return new Promise(function (res, rej) {
        var q = fn(s);
        q.onsuccess = function () { res(q.result); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }
  function get(name) { return req("readonly", function (s) { return s.get(name); }).then(function (r) { return r || null; }); }
  function put(name, buf, meta) {
    var m = meta || {}, at = Date.now();
    return req("readwrite", function (s) {
      s.put({ meta: m, at: at }, META + name);        // 小抄：幾十 bytes，查狀態只看它
      return s.put({ buf: buf, meta: m, at: at }, name);
    }).then(function () { return true; });
  }
  function del(name) {
    return req("readwrite", function (s) { s.delete(META + name); return s.delete(name); }).then(function () { return true; });
  }
  // 只看有沒有、是不是舊版，不把整個 buffer 讀出來。
  // 直接讀整筆會把幾百 MB 的 ArrayBuffer 一起反序列化：實測 3.89 GB 的模型組要 8–10 秒、還吃一堆記憶體。
  // 所以 put() 另外寫一筆只有 meta 的小抄（META + 檔名）；2026-11-30 以前裝的沒有小抄，
  // 這時才回頭讀整筆（一個檔幾百 ms），讀完立刻補上小抄，之後就快了。
  function metaOf(name) {
    return rec(META + name).then(function (m) {
      return m || rec(name).then(function (r) {
        if (r && r.meta && r.meta.sha256)
          req("readwrite", function (s) { return s.put({ meta: r.meta, at: Date.now() }, META + name); }).catch(function () {});
        return r;
      });
    });
  }
  function rec(name) {
    return tx("readonly").then(function (s) {
      return new Promise(function (res) {
        var q = s.openCursor(IDBKeyRange.only(name));
        q.onsuccess = function () { var c = q.result; res(c ? { meta: (c.value && c.value.meta) || {} } : null); };
        q.onerror = function () { res(null); };
      });
    });
  }

  function hex(buf) {
    var b = new Uint8Array(buf), s = "";
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16);
    return s;
  }
  function sha256(buf) { return crypto.subtle.digest("SHA-256", buf).then(hex); }
  function isStale(rec, entry) {
    return !!(rec && entry && entry.sha256 && rec.meta && rec.meta.sha256 && rec.meta.sha256 !== entry.sha256);
  }
  function manifest() {
    if (!manp) manp = fetch(MANIFEST).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { manp = null; return {}; });
    return manp;
  }
  function fmtSize(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + " GB";
    if (n >= 1048576) return (n / 1048576).toFixed(n >= 1e8 ? 0 : 1) + " MB";
    return Math.round(n / 1024) + " KB";
  }
  function emit(detail) { document.dispatchEvent(new CustomEvent("zhiyin-model-changed", { detail: detail })); }

  // 小抄在、本體不在（換檔或瀏覽器回收時可能只消失一邊）：用 getKey 只查鍵，
  // 不會把幾百 MB 的 buffer 讀進記憶體。查不到就當成沒裝，順手把小抄清掉。
  function alive(name, r) {
    if (!r) return Promise.resolve(null);
    return req("readonly", function (s) { return s.getKey(name); }).then(function (k) {
      if (k !== undefined) return r;
      req("readwrite", function (s) { return s.delete(META + name); }).catch(function () {});
      return null;
    }).catch(function () { return r; });
  }

  // ── 狀態 ──
  function status(keys) {
    return manifest().then(function (all) {
      return Promise.all(keys.map(function (k) { return metaOf(k).then(function (r) { return alive(k, r); }); })).then(function (recs) {
        var out = { have: [], missing: [], stale: [], bytes: 0, missingBytes: 0 };
        keys.forEach(function (k, i) {
          var e = all[k] || {}, r = recs[i];
          out.bytes += e.size || 0;
          if (r && !isStale(r, e)) out.have.push(k);
          else { out.missing.push(k); out.missingBytes += e.size || 0; if (r) out.stale.push(k); }
        });
        return out;
      });
    });
  }
  function groupKeys(group) {
    return manifest().then(function (all) {
      return Object.keys(all).filter(function (k) { return all[k].group === group; });
    });
  }

  // ── 下載一個檔：串流讀、回報進度、整檔驗 SHA-256、存進 IndexedDB ──
  function download(key, entry, onBytes, signal) {
    var urls = [entry.url].concat(entry.mirror ? [entry.mirror] : []);
    function tryUrl(i) {
      if (i >= urls.length) return Promise.reject(new Error(T("連不上下載伺服器", "Cannot reach the download server")));
      return fetch(urls[i], { signal: signal, cache: "no-store" }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (b) { onBytes(b.byteLength); return b; });
        var size = entry.size || +r.headers.get("content-length") || 0;
        var buf = size ? new Uint8Array(size) : null, parts = [], got = 0, rd = r.body.getReader();
        function pump() {
          return rd.read().then(function (x) {
            if (x.done) return;
            var c = x.value;
            if (buf && got + c.length <= buf.length) buf.set(c, got);
            else { if (buf) { parts.push(buf.subarray(0, got)); buf = null; } parts.push(c); }
            got += c.length;
            onBytes(c.length);
            return pump();
          });
        }
        return pump().then(function () {
          if (buf) return got === buf.length ? buf.buffer : buf.slice(0, got).buffer;
          var out = new Uint8Array(got), o = 0;
          parts.forEach(function (p) { out.set(p, o); o += p.length; });
          return out.buffer;
        });
      }).catch(function (err) {
        if (signal && signal.aborted) throw err;
        // 第一個網址（HF）失敗：GitHub 備援網址也沒有 CORS，通常一樣失敗，但試一下無妨
        return tryUrl(i + 1).catch(function () { throw err; });
      });
    }
    return tryUrl(0).then(function (b) {
      if (entry.size && b.byteLength !== entry.size)
        throw new Error(entry.file + T(" 下載不完整（", " — download incomplete (")
          + fmtSize(b.byteLength) + " / " + fmtSize(entry.size) + T("）", ")"));
      return sha256(b).then(function (h) {
        if (entry.sha256 && h !== entry.sha256)
          throw new Error(entry.file + T(" 的 SHA-256 不符（檔案壞了），請再按一次安裝",
                                          " — SHA-256 mismatch (the file is damaged); press install again"));
        return put(key, b, { size: b.byteLength, sha256: h }).catch(function (e) {
          throw new Error(T("存不進瀏覽器（空間不足？）：", "Could not store it in this browser (out of space?): ")
            + (e && e.message ? e.message : e));
        });
      });
    });
  }

  // 一次安裝一串模型：已裝好的跳過（＝續傳），失敗的檔自動重試 2 次
  // onProgress({done, total, bytes, totalBytes, file, phase})
  // 除了傳給呼叫者，也用 "zhiyin-model-changed" 廣播（detail.progress）——
  // 工具視窗關掉以後，畫面其他地方還看得到下載進度。
  function install(keys, onProgress, signal) {
    var cb = onProgress || function () {};
    var onProgress2 = function (p) { cb(p); emit({ keys: keys, progress: p }); };
    return Promise.all([manifest(), status(keys)]).then(function (x) {
      var all = x[0], st = x[1];
      var todo = st.missing.slice(), total = todo.length, done = 0, bytes = 0, totalBytes = st.missingBytes;
      if (!total) { onProgress2({ done: 0, total: 0, bytes: 0, totalBytes: 0, phase: "done" }); return st; }
      var pre = navigator.storage && navigator.storage.persist ? navigator.storage.persist().catch(function () {}) : Promise.resolve();
      var est = navigator.storage && navigator.storage.estimate ? navigator.storage.estimate().catch(function () { return null; }) : Promise.resolve(null);
      return Promise.all([pre, est]).then(function (y) {
        var e = y[1];
        if (e && e.quota && e.quota - (e.usage || 0) < totalBytes * 1.05)
          throw new Error(T("瀏覽器可用空間不夠：需要 " + fmtSize(totalBytes) + "，只剩 " + fmtSize(e.quota - (e.usage || 0))
              + "。請清出硬碟空間，或改用 Chrome／Edge。",
              "Not enough free space in the browser: " + fmtSize(totalBytes) + " needed, only "
              + fmtSize(e.quota - (e.usage || 0)) + " left. Free up disk space, or use Chrome / Edge."));
        var errors = [];
        function worker() {
          var k = todo.shift();
          if (!k) return Promise.resolve();
          var en = all[k], before = bytes, attempt = 0;
          onProgress2({ done: done, total: total, bytes: bytes, totalBytes: totalBytes, file: en.file, phase: "download" });
          function go() {
            var mine = 0;
            return download(k, en, function (n) { mine += n; bytes += n; onProgress2({ done: done, total: total, bytes: bytes, totalBytes: totalBytes, file: en.file, phase: "download" }); }, signal)
              .catch(function (err) {
                bytes -= mine;
                if (signal && signal.aborted) throw err;
                if (++attempt <= 2) return new Promise(function (r) { setTimeout(r, 1500 * attempt); }).then(go);
                errors.push(en.file + "：" + (err && err.message ? err.message : err));
              });
          }
          return go().then(function () {
            if (bytes - before < (en.size || 0) && !errors.length) bytes = before + (en.size || 0);
            done++;
            emit({ key: k, installed: true });
            return worker();
          });
        }
        var ws = [];
        for (var i = 0; i < Math.min(PARALLEL, total); i++) ws.push(worker());
        return Promise.all(ws).then(function () {
          onProgress2({ done: done, total: total, bytes: bytes, totalBytes: totalBytes, phase: errors.length ? "error" : "done" });
          if (errors.length) throw new Error(T(
            "有 " + errors.length + " 個檔沒裝好（已裝好的會保留，再按一次只補缺的）：\n",
            errors.length + " file(s) did not install (what is already installed is kept; pressing again only fetches what is missing):\n")
            + errors.slice(0, 4).join("\n"));
          return status(keys);
        });
      });
    });
  }

  // 從使用者選的檔案安裝（連不上 HF 時的備援；也接受整個資料夾）
  function installFiles(keys, files) {
    return manifest().then(function (all) {
      var byName = {};
      keys.forEach(function (k) { byName[all[k].file] = k; });
      var ok = 0, skipped = 0, bad = [];
      var chain = Promise.resolve();
      Array.prototype.forEach.call(files, function (f) {
        chain = chain.then(function () {
          var k = byName[f.name];
          if (!k) { skipped++; return; }
          var e = all[k];
          if (e.size && f.size !== e.size) { bad.push(f.name + T(" 大小不對", " — wrong file size")); return; }
          return f.arrayBuffer().then(function (b) {
            return sha256(b).then(function (h) {
              if (e.sha256 && h !== e.sha256) { bad.push(f.name + T(" 的 SHA-256 不符", " — SHA-256 mismatch")); return; }
              return put(k, b, { size: b.byteLength, sha256: h }).then(function () { ok++; emit({ key: k, installed: true }); });
            });
          });
        });
      });
      return chain.then(function () { return { ok: ok, skipped: skipped, bad: bad }; });
    });
  }

  // ── 介面 ──
  var CSS = '' +
    '.zmodel{border:1px solid var(--line,#e5e0d8);border-radius:10px;background:var(--surface,#fff);padding:14px 16px;margin:14px 0;font-size:13.5px;color:var(--ink2,#4c443a)}' +
    '.zmodel-top{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}' +
    '.zmodel-top b{color:var(--ink,#2e2820)}' +
    '.zmodel-meta{color:var(--muted,#6b6257);font-size:12px}' +
    '.zmodel-state{margin-left:auto;font-size:12px;border-radius:999px;padding:2px 10px;background:var(--soft,#f4efe6);color:var(--muted,#6b6257)}' +
    '.zmodel-state.ok{background:#e8f6ec;color:#2f6b3f}' +
    '.zmodel-state.busy{background:#fdf2dc;color:#8a5a12}' +
    '.zmodel-state.err{background:#fbe9e7;color:#9a3324}' +
    '.zmodel-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center}' +
    '.zmodel-btn{font-size:13px;border-radius:7px;padding:7px 12px;border:1px solid var(--line2,#d6cfc2);background:var(--soft,#f8f5ef);color:var(--ink,#2e2820);cursor:pointer}' +
    '.zmodel-btn.primary{background:var(--accent,#a0522d);border-color:var(--accent,#a0522d);color:#fff}' +
    '.zmodel-btn.link{border:0;background:none;padding:7px 4px;color:var(--muted,#6b6257);text-decoration:underline}' +
    '.zmodel-btn[disabled]{opacity:.45;cursor:not-allowed}' +
    '.zmodel-bar{height:6px;border-radius:3px;background:var(--soft,#f1ece3);overflow:hidden;margin-top:10px}' +
    '.zmodel-bar>i{display:block;height:100%;width:0;background:var(--accent,#a0522d);transition:width .2s}' +
    '.zmodel-prog{font-size:12px;color:var(--muted,#6b6257);margin-top:5px;font-variant-numeric:tabular-nums}' +
    '.zmodel-note{margin:10px 0 0;font-size:12px;color:var(--muted,#6b6257);line-height:1.6}' +
    '.zmodel-err{margin:8px 0 0;font-size:12px;color:#9a3324;white-space:pre-line}';
  var styled = false;
  function style() {
    if (styled) return;
    styled = true;
    var s = document.createElement("style");
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  // 安裝卡：mount（單一模型）與 mountSet（一組）共用
  function card(el, keysP, opts) {
    if (!el) return Promise.resolve(null);
    opts = opts || {};
    style();
    el.classList.add("zmodel");
    el.innerHTML = '' +
      '<div class="zmodel-top"><b class="zmodel-name"></b><span class="zmodel-meta"></span>' +
      '<span class="zmodel-state">' + T("檢查中…", "Checking…") + '</span></div>' +
      '<div class="zmodel-bar" hidden><i></i></div><div class="zmodel-prog" hidden></div>' +
      '<div class="zmodel-act">' +
      '  <button type="button" class="zmodel-btn primary zmodel-go" hidden>' + T("一鍵安裝", "Install") + '</button>' +
      '  <button type="button" class="zmodel-btn zmodel-stop" hidden>' + T("暫停", "Pause") + '</button>' +
      '  <button type="button" class="zmodel-btn zmodel-del" hidden>' + T("移除", "Remove") + '</button>' +
      '  <button type="button" class="zmodel-btn link zmodel-pick">' + T("連不上？改用已下載的檔案…", "Can’t connect? Use files you already have…") + '</button>' +
      '</div>' +
      '<p class="zmodel-err" hidden></p><p class="zmodel-note"></p>' +
      '<input type="file" class="zmodel-file" multiple hidden>';
    var q = function (s) { return el.querySelector(s); };
    var stateEl = q(".zmodel-state"), nameEl = q(".zmodel-name"), metaEl = q(".zmodel-meta");
    var bar = q(".zmodel-bar"), barI = q(".zmodel-bar>i"), prog = q(".zmodel-prog");
    var goB = q(".zmodel-go"), stopB = q(".zmodel-stop"), delB = q(".zmodel-del"), pickB = q(".zmodel-pick");
    var errEl = q(".zmodel-err"), note = q(".zmodel-note"), fileIn = q(".zmodel-file");
    var keys = [], all = {}, busy = false, ctrl = null;

    function setState(txt, cls) { stateEl.textContent = txt; stateEl.className = "zmodel-state" + (cls ? " " + cls : ""); }
    function showErr(msg) { errEl.hidden = !msg; errEl.textContent = msg || ""; }

    function refresh() {
      return status(keys).then(function (st) {
        var ready = !st.missing.length;
        var partial = st.have.length && !ready;
        if (!busy) {
          setState(ready ? T("已安裝", "Installed")
            : st.stale.length ? T("要更新", "Update available")
            : partial ? T("裝了 ", "") + st.have.length + "/" + keys.length + T("", " installed")
            : T("未安裝", "Not installed"),
                   ready ? "ok" : st.stale.length || partial ? "busy" : "");
          goB.hidden = ready;
          goB.textContent = st.stale.length ? T("更新（" + fmtSize(st.missingBytes) + "）", "Update (" + fmtSize(st.missingBytes) + ")")
            : partial ? T("繼續安裝（還要 " + fmtSize(st.missingBytes) + "）", "Resume (" + fmtSize(st.missingBytes) + " left)")
            : T("一鍵安裝（" + fmtSize(st.missingBytes) + "）", "Install (" + fmtSize(st.missingBytes) + ")");
          delB.hidden = !st.have.length;
          bar.hidden = prog.hidden = true;
        }
        metaEl.textContent = (keys.length > 1 ? T(keys.length + " 個檔・", keys.length + " files · ") : "")
          + fmtSize(st.bytes) + (opts.license ? T("・", " · ") + opts.license : "");
        var why = (EN && opts.whyEn) || opts.why || "";
        note.innerHTML = ready
          ? T("已存在這個瀏覽器裡（IndexedDB），之後開啟不用再下載，也不會連網。",
              "Stored in this browser (IndexedDB). Next time nothing is downloaded and nothing connects.")
          : (why ? why + "<br>" : "")
            + T("第一次使用要下載一次（" + fmtSize(st.missingBytes) + "，來源 Hugging Face），每個檔都會驗證 SHA-256。"
                + "中途斷線沒關係，再按一次只補沒裝好的。",
                "Downloaded once on first use (" + fmtSize(st.missingBytes) + ", from Hugging Face); every file is "
                + "verified against its SHA-256. If the connection drops, pressing again only fetches what is missing.");
        emit({ group: opts.group, keys: keys, ready: ready });
        return st;
      });
    }

    goB.onclick = function () {
      if (busy) return;
      busy = true;
      showErr("");
      goB.hidden = true; stopB.hidden = false; delB.hidden = true; pickB.hidden = true;
      bar.hidden = prog.hidden = false;
      setState(T("下載中…", "Downloading…"), "busy");
      ctrl = window.AbortController ? new AbortController() : null;
      var t0 = Date.now();
      install(keys, function (p) {
        var f = p.totalBytes ? p.bytes / p.totalBytes : 0;
        barI.style.width = (f * 100).toFixed(1) + "%";
        var sec = (Date.now() - t0) / 1000, rate = sec > 2 ? p.bytes / sec : 0;
        var left = rate ? (p.totalBytes - p.bytes) / rate : 0;
        prog.textContent = fmtSize(p.bytes) + " / " + fmtSize(p.totalBytes) + "　" + p.done + "/" + p.total
          + T(" 個檔", " files") +
          (rate ? "　" + fmtSize(rate) + "/s　"
            + T("約剩 " + (left > 90 ? Math.ceil(left / 60) + " 分鐘" : Math.ceil(left) + " 秒"),
                "~" + (left > 90 ? Math.ceil(left / 60) + " min" : Math.ceil(left) + " s") + " left") : "");
      }, ctrl && ctrl.signal).then(function () {
        busy = false;
        stopB.hidden = true; pickB.hidden = false;
        refresh();
      }).catch(function (err) {
        busy = false;
        stopB.hidden = true; pickB.hidden = false;
        var aborted = ctrl && ctrl.signal.aborted;
        showErr(aborted ? "" : (err && err.message ? err.message : String(err)));
        refresh().then(function () { if (!aborted) setState(T("沒有裝完", "Not finished"), "err"); });
      });
    };
    stopB.onclick = function () { if (ctrl) ctrl.abort(); };
    delB.onclick = function () {
      var msg = keys.length > 1
        ? T("要把這組 " + keys.length + " 個模型檔從瀏覽器移除嗎？下次使用要重新下載。",
            "Remove these " + keys.length + " model files from the browser? They will have to be downloaded again next time.")
        : T("要把這個模型從瀏覽器移除嗎？下次使用要重新下載。",
            "Remove this model from the browser? It will have to be downloaded again next time.");
      if (!confirm(msg)) return;
      setState(T("移除中…", "Removing…"), "busy");
      Promise.all(keys.map(del)).then(function () { keys.forEach(function (k) { emit({ key: k, installed: false }); }); refresh(); });
    };
    pickB.onclick = function () { fileIn.click(); };
    fileIn.onchange = function () {
      var files = fileIn.files;
      if (!files || !files.length) return;
      setState(T("驗證中…", "Verifying…"), "busy");
      installFiles(keys, files).then(function (r) {
        fileIn.value = "";
        showErr(r.bad.length ? r.bad.join("\n") : "");
        refresh();
      });
    };

    return keysP.then(function (ks) {
      return manifest().then(function (m) {
        all = m;
        keys = ks.filter(function (k) { return all[k]; });
        if (!keys.length) {
          setState(T("找不到模型", "Model not found"), "err");
          note.textContent = T("ai-models.json 裡沒有這個模型。", "ai-models.json does not list this model.");
          return null;
        }
        var first = all[keys[0]];
        nameEl.textContent = (EN && opts.titleEn) || opts.title || (EN && first.nameEn) || first.name || keys[0];
        if (!opts.license && keys.length === 1) opts.license = first.license;
        if (!opts.why && keys.length === 1) opts.why = (EN && first.noteEn) || first.note;
        var links = keys.map(function (k) { return all[k].url; }).join("\n");
        pickB.title = T("到 Hugging Face 下載這些檔案、放在同一個資料夾，再一次選進來（可多選）",
                        "Download these files from Hugging Face into one folder, then select them all here (multi-select)");
        pickB.dataset.links = links;
        return refresh().then(function () { return { keys: keys, refresh: refresh, get: get, entry: first }; });
      });
    });
  }

  function mount(el, key, opts) { return card(el, Promise.resolve([key]), opts); }
  function mountSet(el, group, opts) {
    opts = opts || {};
    opts.group = group;
    return card(el, groupKeys(group), opts);
  }

  window.ZhiyinModels = {
    get: get, put: put, del: del, sha256: sha256, manifest: manifest, isStale: isStale,
    status: status, groupKeys: groupKeys, install: install, installFiles: installFiles,
    mount: mount, mountSet: mountSet, fmtSize: fmtSize,
  };
})();
