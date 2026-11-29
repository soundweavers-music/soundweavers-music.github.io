/* 示意圖互動層：讓 SVG 裡標了 data-midi／data-chord 的元素可以點、可以整張聽。
 *
 * 圖是 scripts/make_theory_figures.py 產生的，只有「字母就是音名」的圖會被標，
 * 標完在建置時把 <img> 換成行內 <svg>（scripts/build_vocal_extra.py 的 inline_figures）。
 * 聲音走 cw.js 的 window.CWAudio，跟課程小工具共用同一個 AudioContext。
 */
(function () {
  'use strict';
  const EN = /^en\b/i.test(document.documentElement.lang || '');
  const T = (zh, en) => (EN ? en : zh);

  function api() { return window.CWAudio || null; }
  function arm() { const a = api(); if (a) a.arm(); }

  function playMidiEl(el) {
    const a = api();
    if (!a) return;
    const chord = el.getAttribute('data-chord');
    if (chord) {
      const notes = chord.split(',').map(Number).filter(n => !isNaN(n));
      a.playChord(notes, 0, 1.4, 0.18);
      return;
    }
    const m = Number(el.getAttribute('data-midi'));
    if (!isNaN(m)) a.playTone(m, 0, 0.9, 0.24);
  }

  function flash(el) {
    el.classList.add('lit');
    setTimeout(() => el.classList.remove('lit'), 260);
  }

  function hitsOf(svg) {
    return [...svg.querySelectorAll('[data-midi],[data-chord]')];
  }

  function bindSequence(svg, btn) {
    btn.onclick = () => {
      if (btn.dataset.playing) {
        delete btn.dataset.playing;
        btn.textContent = T('▶ 聽整張', '▶ Play');
        return;
      }
      btn.dataset.playing = '1';
      btn.textContent = T('■ 停止', '■ Stop');
      const hits = hitsOf(svg);
      let i = 0;
      const tick = () => {
        if (!btn.dataset.playing) return;
        if (i >= hits.length) {
          delete btn.dataset.playing;
          btn.textContent = T('▶ 再聽一次', '▶ Again');
          return;
        }
        const el = hits[i++];
        flash(el);
        playMidiEl(el);
        setTimeout(tick, 460);
      };
      tick();
    };
  }

  function figOf(el) { return el.closest('figure') || el.parentElement; }
  function showSay(fig, text) {
    if (!fig) return;
    const line = fig.querySelector('.cw-fig-say');
    if (line) line.textContent = text;
  }

  function enhance(svg) {
    if (svg.dataset.cwFig) return;
    svg.dataset.cwFig = '1';
    svg.classList.add('cw-fig');
    svg.addEventListener('pointerdown', arm, { capture: true });
    svg.addEventListener('click', e => {
      const hot = e.target.closest('[data-hotspot]');
      if (hot) {
        e.preventDefault();
        hot.dataset.sounded = '1';
        svg.querySelectorAll('.cw-hot.hot').forEach(x => x.classList.remove('hot'));
        hot.classList.add('hot');
        showSay(figOf(svg), hot.getAttribute('data-say') || '');
        const a = api();
        if (a && a.voice) a.voice(hot.getAttribute('data-hotspot'), { dur: 2.6 });
        return;
      }
      let el = e.target.closest('[data-midi],[data-chord]');
      if (!el) {
        // 點到旁邊的符頭／格子也算：找最近的音名標籤（46px 內）
        const r0 = e.target.getBoundingClientRect();
        const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
        let best = null, bestD = 46;
        svg.querySelectorAll('[data-midi],[data-chord]').forEach(c => {
          const r = c.getBoundingClientRect();
          const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
          if (d < bestD) { bestD = d; best = c; }
        });
        el = best;
      }
      if (!el) return;
      e.preventDefault();
      el.dataset.sounded = '1';     // 給測試與除錯看「這一顆真的被點過」
      flash(el);
      playMidiEl(el);
    });

    // 沒有 <figure> 的圖（人聲頁是 <p><svg>）包一層，讓工具列與說明有地方放
    let fig = svg.closest('figure');
    if (!fig) {
      fig = document.createElement('figure');
      fig.className = 'cw-fig-wrap';
      svg.parentNode.insertBefore(fig, svg);
      fig.appendChild(svg);
    }
    const bar = document.createElement('div');
    bar.className = 'cw-figtools';
    const hint = document.createElement('span');
    hint.className = 'cw-fig-hint';
    if (svg.querySelector('[data-hotspot]')) {
      if (window.__cwLoadZY) window.__cwLoadZY();     // 先偷載合成器的人聲
      hint.textContent = T('點圖上的名稱：會亮起來，並播放對應的聲音',
        'Click a label — it lights up and plays that sound');
    } else if (svg.querySelector('[data-chord]')) {
      hint.textContent = T('點圖上的調名聽和弦', 'Click a key to hear its chord');
    } else {
      hint.textContent = T('點圖上的音就聽得到（也可以整張依序聽）',
        'Click any note to hear it — or play the whole figure');
    }
    bar.appendChild(hint);
    if (!svg.querySelector('[data-hotspot]')) {
      const btn = document.createElement('button');
      btn.className = 'cw-btn cw-fig-play';
      btn.type = 'button';
      btn.textContent = T('▶ 聽整張', '▶ Play');
      bar.appendChild(btn);
      bindSequence(svg, btn);
    }
    fig.insertBefore(bar, fig.firstChild);
    const say = document.createElement('div');
    say.className = 'cw-fig-say';
    fig.appendChild(say);            // 說明放在圖的下方，像圖說
  }

  function mount() {
    document.querySelectorAll('svg').forEach(svg => {
      if (svg.closest('.cw')) return;          // 小工具自己的 SVG 不管
      if (!svg.querySelector('[data-midi],[data-chord],[data-hotspot]')) return;
      enhance(svg);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.__cwFigMount = mount;
})();
