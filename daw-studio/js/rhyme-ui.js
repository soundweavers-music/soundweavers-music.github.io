// 押韻小幫手：中文寫歌的韻腳查詢（掛在「AI 作曲」視窗的歌詞欄下面）
//
// 資料：assets/rhyme/（scripts/build_rhyme_index.py 產生，CC-CEDICT 詞＋中華新韻十四韻）
// 用法：
//   const panel = createRhyme({ getLines, insert }); panel.mount(el); panel.refresh();
//   getLines() → 歌詞全文（用來取「上一行句尾」）；insert(text, {replaceLast}) → 寫回歌詞

const RHYMES = ['麻', '波', '皆', '開', '微', '豪', '尤', '寒', '文', '唐', '庚', '齊', '支', '姑'];
const RHYME_HINT = {
  麻: 'a、ia、ua（花、家、華）', 波: 'o、e、uo（歌、河、說）', 皆: 'ie、üe（謝、月、別）',
  開: 'ai、uai（愛、來、快）', 微: 'ei、ui（誰、飛、美）', 豪: 'ao、iao（好、笑、老）',
  尤: 'ou、iu（手、走、留）', 寒: 'an、ian、uan（天、年、願）', 文: 'en、in、un（心、真、春）',
  唐: 'ang、iang、uang（光、想、忘）', 庚: 'eng、ing、ong（風、夢、星）', 齊: 'i、ü、er（你、雨、兒）',
  支: 'zhi、chi、shi、ri、zi（時、是、子）', 姑: 'u（路、哭、孤）',
};
const POS_ORDER = ['名詞', '動詞', '形容詞', '副詞', '擬聲詞'];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ta：歌詞框的選擇器（「用上一行句尾」要讀游標在哪一行）。預設是 DAW 的 AI 作曲視窗，
// 其他頁面（例如 /tools/create/）傳自己的選擇器進來。
export function createRhyme({ getLines, insert, base, ta: taSel = '.acs-lyrics' }) {
  let root = null, data = null, cur = { group: '寒', pos: '全部', len: 0, swap: false, strict: true, query: '' }   // 預設從嚴（注音韻母）;
  const cache = new Map();

  async function load(group) {
    if (cache.has(group)) return cache.get(group);
    const v = (data && data.version) || 1;          // index.json 的版本：資料改版就換網址，避免吃到舊快取
    const r = await fetch(new URL(`assets/rhyme/r${group}.json?v=${v}`, base()));
    if (!r.ok) throw new Error(`載入韻部資料失敗（${group}）`);
    const j = await r.json();
    cache.set(group, j);
    return j;
  }

  // 一行歌詞的句尾詞：去掉標點，取最後 1–3 個漢字
  function lastWord(line) {
    const s = String(line || '').replace(/[\s，。！？、,.!?；;：:「」『』（）()…\-—~～"'“”]+$/g, '');
    const m = s.match(/[一-鿿]{1,3}$/);
    return m ? m[0] : '';
  }
  function lines() { return String(getLines() || '').split('\n'); }

  function build() {
    root.innerHTML = `
      <div class="rh-head">
        <b>押韻小幫手</b>
        <span class="rh-note">查同韻的 2–3 字詞，點一下放進歌詞</span>
        <div class="spacer"></div>
        <button type="button" class="tbtn ghost rh-toggle" title="收合／展開">▾</button>
      </div>
      <div class="rh-body">
        <div class="rh-row">
          <input class="rh-q" placeholder="查一個詞的韻腳（例如：思念）" spellcheck="false">
          <button type="button" class="tbtn ghost rh-prev" title="抓上一行的句尾詞">用上一行句尾</button>
        </div>
        <div class="rh-row rh-chips"></div>
        <div class="rh-row">
          <label class="rh-sel">韻部 <select class="rh-group">${RHYMES.map(g => `<option value="${g}">${g}　${RHYME_HINT[g]}</option>`).join('')}</select></label>
          <label class="rh-sel">字數 <select class="rh-len"><option value="0">全部</option><option value="2">2 字</option><option value="3">3 字</option></select></label>
          <label class="rh-sel">韻腳 <select class="rh-strict">
            <option value="0">新韻（寬）</option><option value="1" selected>注音韻母（嚴）</option></select></label>
          <label class="rh-swap"><input type="checkbox" class="rh-swapbox"> 保留句尾前半（換韻）</label>
        </div>
        <div class="rh-pos"></div>
        <div class="rh-out"></div>
      </div>`;
    root.querySelector('.rh-toggle').onclick = () => root.classList.toggle('rh-min');
    root.querySelector('.rh-group').onchange = e => { cur.group = e.target.value; render(); };
    root.querySelector('.rh-len').onchange = e => { cur.len = +e.target.value; render(); };
    root.querySelector('.rh-swapbox').onchange = e => { cur.swap = e.target.checked; render(); };
    root.querySelector('.rh-strict').onchange = e => { cur.strict = e.target.value === '1'; render(); };
    root.querySelector('.rh-prev').onclick = () => {
      const ls = lines();
      // 游標在哪一行就取「那一行的上一行」；沒有游標才取最後一行
      const box = taSel ? document.querySelector(taSel) : null;
      const pos = box && box.selectionStart != null ? box.value.slice(0, box.selectionStart).split(String.fromCharCode(10)).length - 1 : ls.length - 1;
      const from = Math.min(Math.max(pos, 0), ls.length - 1);
      for (let i = from - 1; i >= 0; i--) {
        const w = lastWord(ls[i]);
        if (w) { root.querySelector('.rh-q').value = w; look(w); return; }
      }
      for (let i = ls.length - 1; i > from; i--) {
        const w = lastWord(ls[i]);
        if (w) { root.querySelector('.rh-q').value = w; look(w); return; }
      }
    };
    root.querySelector('.rh-q').addEventListener('input', e => look(e.target.value.trim()));
    root.querySelector('.rh-pos').innerHTML = ['全部', ...POS_ORDER]
      .map(p => `<button type="button" class="rh-pb${p === cur.pos ? ' on' : ''}" data-p="${p}">${p}</button>`).join('');
    root.querySelectorAll('.rh-pb').forEach(b => b.onclick = () => {
      cur.pos = b.dataset.p;
      root.querySelectorAll('.rh-pb').forEach(x => x.classList.toggle('on', x === b));
      render();
    });
  }

  // 查一個詞：顯示它的拼音／韻部／聲調，並把韻部切過去
  async function look(word) {
    cur.query = word;
    const box = root.querySelector('.rh-chips');
    if (!word) { box.innerHTML = ''; render(); return; }
    // 用「最後一個字的拼音」推韻部：這裡先向所有韻部要拼音？太貴 → 只查快取過的
    // 簡化：用資料檔的 s（詞頻）不包含拼音查詢，改用 pypinyin 的結果？前端沒有。
    // 折衷：data/index.json 有一個「字→韻部」的小表（build 時產生）
    const table = await loadCharTable();
    const zoo = (data && data.zhuyin) || {};
    const g = table[word[word.length - 1]] || (word.length > 1 ? table[word[word.length - 2]] : null);
    if (g && RHYMES.includes(g)) {
      cur.group = g;
      root.querySelector('.rh-group').value = g;
    }
    const z = zoo ? zoo[word[word.length - 1]] || (word.length > 1 ? zoo[word[word.length - 2]] : '') : '';
    cur.z = z || '';
    box.innerHTML = g
      ? `<span class="rh-cur">「${esc(word)}」${z ? `注音韻母 <b>${z}</b>｜` : ''}押 <b>${g}</b> 韻${RHYME_HINT[g] ? '（' + RHYME_HINT[g] + '）' : ''}${cur.strict && z ? '　→ 從嚴只列韻母相同的' : ''}</span>`
      : `<span class="rh-cur">查不到「${esc(word)}」的韻部（只認常用字）</span>`;
    render();
  }

  async function loadCharTable() {
    if (!data) data = await (await fetch(new URL('assets/rhyme/index.json', base()))).json();
    return data.char || {};
  }

  async function render() {
    const out = root.querySelector('.rh-out');
    out.innerHTML = '<span class="rh-note">載入中…</span>';
    let j;
    try { j = await load(cur.group); } catch (e) { out.textContent = e.message; return; }
    const curWord = cur.query;
    const qWords = [];
    if (cur.swap && curWord.length >= 2) {
      const head = curWord.slice(0, -1);            // 保留前半：思念 → 思
      for (const pos of Object.keys(j)) {
        for (const e of j[pos]) if (e.w.length === curWord.length && e.w.startsWith(head) && e.w !== curWord) qWords.push(e);
      }
    }
    const parts = [];
    const groups = cur.pos === '全部' ? POS_ORDER : [cur.pos];
    if (cur.strict) {
      // 依注音韻母分組（有查詞就只留同一個韻母）
      const byZ = new Map();
      for (const pos of groups) for (const e of (j[pos] || [])) {
        if (cur.len && e.w.length !== cur.len) continue;
        if (!e.z) continue;                       // 舊版資料沒有注音韻母
        if (cur.z && e.z !== cur.z) continue;
        if (!byZ.has(e.z)) byZ.set(e.z, []);
        byZ.get(e.z).push(e);
      }
      const zs = [...byZ.entries()].sort((a, b) => b[1].length - a[1].length);
      for (const [z, list] of zs) {
        parts.push(`<div class="rh-sec"><b>韻母 ${esc(z)}</b><span class="rh-note">${list.length}${cur.z ? '' : `（${cur.group}韻裡的一支）`}</span><div class="rh-list">${list.slice(0, 60).map(chip).join('')}</div></div>`);
      }
      if (!parts.length) out.innerHTML = `<span class="rh-note">${cur.z ? '這個韻母在這組條件下沒有詞' : '這個韻部沒有詞'}</span>`;
      else out.innerHTML = parts.join('');
      out.querySelectorAll('[data-w]').forEach(b => b.onclick = () => insert(b.dataset.w));
      return;
    }
    if (qWords.length) parts.push(`<div class="rh-sec"><b>同開頭（保留前半）</b><div class="rh-list">${
      qWords.slice(0, 24).map(e => chip(e)).join('')}</div></div>`);
    for (const pos of groups) {
      const list = (j[pos] || []).filter(e => !cur.len || e.w.length === cur.len);
      if (!list.length) continue;
      parts.push(`<div class="rh-sec"><b>${pos}</b><span class="rh-note">${list.length}</span><div class="rh-list">${
        list.slice(0, 60).map(e => chip(e)).join('')}</div></div>`);
    }
    out.innerHTML = parts.join('') || '<span class="rh-note">這個韻部在目前的條件下沒有詞。</span>';
    out.querySelectorAll('[data-w]').forEach(b => b.onclick = () => insert(b.dataset.w));
  }

  function chip(e) {
    const t = e.t === 5 ? '' : e.t;
    return `<button type="button" class="rh-chip" data-w="${esc(e.w)}" title="${esc(e.p)}${e.z ? '｜韻母 ' + esc(e.z) : ''}${e.d ? '｜' + esc(e.d) : ''}">${esc(e.w)}<i>${t}</i></button>`;
  }

  return {
    mount(el) { root = el; root.classList.add('rhyme'); root.setAttribute('data-i18n-keep', ''); build(); },
    async refresh() { if (!root) return; try { await loadCharTable(); } catch (_) { /* noop */ } render(); },
    setGroup(g) { cur.group = g; if (root) { root.querySelector('.rh-group').value = g; render(); } },
    get group() { return cur.group; },
    _lastWord: lastWord,
  };
}
