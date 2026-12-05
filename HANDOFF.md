# 世界聲音百科 — 交接紀錄（HANDOFF）

最後更新：2026-11-19
線上網址：https://soundweavers-music.github.io/
Repo：soundweavers-music/soundweavers-music.github.io（`main` 推上去就會自動部署）

---

## 1. 內容流程（Content Flow）

```
 content/                       原始內容（Markdown，人工或腳本維護）
 ├─ instruments/*.md            833 件樂器（frontmatter + 各節）
 ├─ sound-journey/              聲音旅圖文章
 ├─ vocal/  digitalmusic/       人聲、錄音後製課程
 ├─ musictheory/                音樂理論八階段（40 章）
 ├─ mandolin/NN.md + _index.json   曼陀林 22 章（由 prepare_mandolin.py 產生）
 └─ 曼陀林知識全書/               原稿（docx + 原圖，gitignore，不進 repo）
        │
        │  （一次性／資料維護腳本：fetch_* / enrich_* / verify_* / factcheck_* …）
        │  prepare_mandolin.py   原稿 → content/mandolin + assets/mandolin/img/*.webp
        │  prepare_brand_assets.py   LOGO / banner → assets/brand/
        ▼
 ① scripts/build_static_site.py   清空 outputs/ 後全量建置
        樂器頁、分類／國家／子分類、地圖、聲音旅圖、合奏、關於（/about/、/about/author/）、
        招募（/recruit/）、學習總覽（/learn/）、工具（指版、和弦偵測）、/tools/experience/ 轉址頁、
        sitemap.xml、robots.txt、404
 ② scripts/build_vocal_extra.py   覆寫首頁、聯絡、人聲、錄音後製、樂理、/experience/（世界樂器體驗）
③ scripts/build_ensembles.py     合奏與編制百科 /ensembles/：七類 40 篇（內容在 content/ensembles/）
 ④ scripts/build_mandolin.py      曼陀林專區 /mandolin/ + 22 章
       （scripts/build_ebook.py 電子書已從 CI 移除，2026-11-18；要出書再手動跑）
        ▼
 outputs/world-instruments-static/   ← 真正部署的內容（gitignore）
        ▼
 GitHub Actions（.github/workflows/deploy-github-pages.yml）
   依序跑 ①→④ → upload-pages-artifact → deploy-pages
```

**順序很重要**：① 會 `rmtree` 整個輸出資料夾，② ③ ④ 必須在它之後跑。

本機預覽：

```bash
export PYTHONIOENCODING=utf-8
python scripts/build_static_site.py && python scripts/build_vocal_extra.py && python scripts/build_ensembles.py && python scripts/build_mandolin.py
python -m http.server 8899 --directory outputs/world-instruments-static
# 開 http://127.0.0.1:8899/
```

---

## 2. 重要設計與檔案位置

| 項目 | 位置 | 說明 |
|---|---|---|
| **導覽列／頁尾（唯一來源）** | `build_static_site.py` → `site_header()` / `site_footer()` | 所有頁面都用這兩個函式。`build_vocal_extra.py` 和 `build_mandolin.py` 透過 `_bss()` 匯入使用。改選單只改這裡。 |
| 手寫頁面套用導覽 | `with_site_chrome()` | `tools/fretboard/index.html` 是手寫原始檔，建置時把 header/footer 換成最新版。 |
| Banner 細條 | `site_header()` 末尾的 `.site-banner` | 每頁都有；頁面已有 `.hero-banner`（首頁）或 `.banner-hero`（大 banner 標題）時會自動隱藏。 |
| 大 banner 標題 | `banner_hero()`（build_static_site.py） | 關於、作者、招募、學習頁使用。 |
| 關於分頁 | `about_tabs()` + `ABOUT_TABS` | 關於世界聲音百科／作者／歷年作品（/about/works/）／招募夥伴四個分頁。 |
| 設計樣式 | `assets/site-refresh.css` | 木質色系 tokens（--ink、--paper、--accent、--wood…）。`site.css` 是舊底層，由建置程式產生。 |
| 品牌圖 | `assets/brand/`（logo.png、favicon.png、banner.webp、banner-narrow.webp、author.webp、albums/） | CSS 內的 url 相對於 `/assets/`，例如 `url("brand/banner.webp")`。 |
| 第三方 JS | `assets/vendor/` | Leaflet、SheetJS、JSZip、html2canvas、jsPDF 都已改為本站託管，CSP 不再允許任何 CDN。和弦偵測自 2026-11-18 起改用自寫 STFT，**不再載入 Meyda**（檔案留在 vendor 但頁面沒引用）。 |
| canonical / og:url | `canonical_for()` | 由輸出路徑算出絕對網址。 |
| 曼陀林建議時數 | `build_mandolin.py` → `study_hours()` | 字數 ÷ 300 字/分 × 各 Part 係數（技法 2.5、專輯 2.0…），以 0.5 小時為單位進位。 |
| 合奏與編制百科 | `content/ensembles/*.md` → `build_ensembles.py` | 七類 40 篇，frontmatter（class/num/title/en/region/summary/keywords）+ 固定七節。B1–B7 分類定義在 `build_static_site.ENSEMBLE_ARCHITECTURE`，改分類只要改那裡。寫作規格見 `content/ensembles/_STYLE.md`。 |
| 合奏條目的影片 | `scripts/fetch_ensemble_videos.py --per-entry 2` | 搜尋並篩選「真的在演這個合奏」的 YouTube 影片（排除教學、改編、器材測試、紀錄片、不可嵌入），寫入 `youtube:` frontmatter。`--set file.md=ID\ ID` 可手動指定。快取在 `work/ensemble_videos.json`。 |
| 人聲教材 | `content/vocal/vocal_ch*.md` → `build_vocal_extra.py` | 50 章，每章五個固定章節（先講結論／常見誤解／原理／現在就做／練完之後）。寫作規格 `content/vocal/_STYLE.md`。示意圖 32 張在 `assets/vocal/*.svg`，由 `scripts/make_vocal_diagrams.py` 產生；`scripts/insert_vocal_figures.py` 負責把圖插到每章「原理」標題下（可重複執行，章節↔圖的對照就在這支腳本裡）。結構檢查 `scripts/audit_vocal.py`，查證 `scripts/verify_vocal_content.py`。 |
| 和弦偵測 | `chord-detection/index.html`（**原始檔**，非產出物） | `build_chord_detection_tool()` 包上站台模板。分析全部在瀏覽器內完成：DP 節拍追蹤 → **自寫 STFT＋諧波/打擊分離＋低頻根音＋調音校正**的 chroma → 整首 chroma 判調 → 帶流行歌順階先驗的 Viterbi → 簡譜式小節表（小節號、級數、歌詞），可移調／標示 Capo、匯入 .lrc、點小節試聽、級數快捷修正、匯出純文字或 Word。`local-agent/`（Python 分析器）只留在 repo，**不部署，頁面上也不得再提到它**（見第 4 節 Safe Browsing）。 |
| 歷年作品 | `content/discography.json` → `discography_section()` | `/about/works/` 分頁的專輯牆。資料來自 `content/歷年作品.md`；`apple` 是 Apple Music collectionId，`ytm` 是 YouTube Music 播放清單 id。新增作品後執行 `python scripts/fetch_album_covers.py` 下載封面到 `assets/brand/albums/{apple}.webp`（480px webp，本站託管）。只上架 KKBOX、還沒有 Apple id 的專輯，封面放 `assets/brand/albums/kkbox-{kkbox}.webp`，`md_to_discography.py` 會自動引用（封面來源：官方影片縮圖 1280×720 中央方形裁切——KKBOX 網站會擋機器人，抓不到 og:image）。 |
| 世界樂器體驗 | `build_vocal_extra.py` → `/experience/` | 首頁、選單、樂器列表的「世界樂器體驗」都連到這裡。舊網址 `/tools/experience/` 只剩轉址頁。 |

---

## 3. 注意事項（Gotchas）

1. **repo 根目錄那些 html 不是線上網站**。Pages 是從 Actions artifact 部署的；根目錄只是歷史鏡像，方便在 GitHub 上瀏覽。同步時**不要** `rmtree` 根目錄的 `instruments/`，因為裡面有 Django app 的程式碼。
2. 同步根目錄的時候，要跳過 `chord-detection/`、`scripts/`、`fonts/` 與 `tools/fretboard/index.html`；前兩者與指版頁都是**原始檔**。不要 `rmtree` 根目錄的 `tools/`：以前這樣做會把產出物蓋回指版原始檔，每建置一次就多疊一條 banner。`with_site_chrome()` 現在會順便吃掉殘留的 banner。
3. 不要再加回 busuanzi 計數器、LINE 連結或任何外部 CDN。CSP 已經收緊（`script-src 'self'`、`form-action 'self'`）。
4. 新增頁面時，記得同時更新 `build_sitemap()` 裡的靜態 URL 清單。
5. 大型檔案：`fonts/` 內的 CJK 字型約 16.8MB，是首頁最大的負載，之後可以考慮做子集化。
6. Windows 執行時請設定 `PYTHONIOENCODING=utf-8`。

---

## 4. 安全性檢查結果（2026-11）

| 項目 | 處理 |
|---|---|
| 外部 CDN 腳本（cdnjs、unpkg、jsdelivr） | 全部改為 `assets/vendor/` 本站託管；CSP 移除 CDN 來源 |
| 不蒜子 busuanzi 第三方計數器 | 移除 |
| 管理頁前端密碼（atob 明碼，形同虛設） | 移除假的保護，頁面改名「資料下載與轉檔」並設為 noindex |
| 和弦偵測 innerHTML 注入 | 加上 `escapeHtml()` |
| 和弦偵測「本地代理」模式（請訪客安裝 Python 程式、連 localhost:8765） | 整個從頁面移除，CSP `connect-src` 只剩 `'self'`。這種「請下載並執行程式」的模式正是 Safe Browsing 判定社交工程的特徵 |
| local-agent CORS 全開 | 限定本站來源，上傳上限 50MB |
| 外站熱連結圖片（yt3、unsplash、example.com 佔位圖） | 改用本站 banner，佔位圖語法在建置時移除 |
| 舊版殘留頁面（eras/、popular/、uncommon/、sound-classes/、舊分類／國家頁） | 從 repo 移除 366 個不再產生、仍含舊追蹤碼的 html |
| 3.4MB 作者大頭貼 | 改為 42KB 的 `assets/brand/author.webp` |
| LINE 官方帳號 | 聯絡頁、首頁、README、Django 模板全部移除 |

### Google Safe Browsing 警告（2026-11-17）

Chrome 開站顯示「危險網站／可能誘騙你安裝軟體」。查詢 `https://transparencyreport.google.com/safe-browsing/search?url=soundweavers-music.github.io` 確認網站被標記。可能原因是舊版和弦偵測頁請訪客下載並執行本地程式，以及先前的第三方腳本與熱連結；這些都已移除。**程式碼修完不會自動解除，需要人工申請審查**：

1. 登入 [Google Search Console](https://search.google.com/search-console)，選 `https://soundweavers-music.github.io/` 資源（驗證檔 `googled81b331c3a5b66a0.html` 已在根目錄）。
2. 左側「安全性與專人介入處理」→「安全性問題」，查看列出的問題與範例網址。
3. 確認範例網址都已修正後，按「要求審查」，說明：已移除要求訪客下載執行程式的功能與所有第三方腳本。
4. 審查通常需要數天到約兩週。期間可以用上面的透明度報告網址追蹤狀態。

---

## 5. 本次變更紀錄

### 2026-11-29（音色切換：音程／和弦聽辨＋232 音色 A/B）

- **音色切換**：音程聽辨與和弦重組各多一組「音色：鋼琴／人聲」。
  鋼琴走本站原本的合成（`playTone`／`playChord`），人聲走織音合成器的 `cho.aah`
  （`timbreNote`／`timbreChord`，切換時會先預載）。切過去之後再按播放、
  「聽答案」、答對時的和弦都是人聲。
- **232 音色 A/B**（新的 `timbre` 小工具）：從 `zy-patches.js` 讀全部音色，依分類
  分組的兩個下拉（例如 A＝平台鋼琴、B＝人聲 Aah），按鈕「▶ A／▶ B／A ⇄ B／隨機換一組」。
  章節對應：樂理第 2 章（音色與泛音列，手動多掛一組）與第 39 章（管弦樂團音色光譜）；
  `TITLE_RULES` 新增 `("timbre", ("音色", "timbre", "tone color"))`，排在 eq 之前。
- 驗證：`work/_simtest.py` 多了 timbre（464 個選項、A＝平台鋼琴、B＝人聲 Aah）與
  音程／和弦切到人聲的檢查，全部 0 失敗。

### 2026-11-29（人聲課改用 DAW 的織音合成器；相關應用）

- **同一顆引擎**：DAW 的織音合成器有「人聲」類 9 個音色（Aah／Ooh／Full Choir／
  Doo／Synth Vox／Boys Choir／Humming／Whisper…）。課程頁現在直接用它：
  `build_static_site.build_course_zy()` 在每次建置時把 `zy-synth.js`、`zy-patches.js`、
  `zy-worklet.js`、`zy-gain.js` 複製到 `/assets/courses/zy/`（`zy-patches` 的 i18n import
  只是音色名的英文對照，複製時拿掉，省 170 KB）。
- **`zy-synth.js` 多兩個匯出**：`zyPatchOf(id, over)` 以現成音色為底換參數、
  `zyVoicePatch(ctx, dest, patch, …)` 直接發聲（DAW 原有行為不變）。
- **課程側**（`cw.js`）：`loadZY()` 用 dynamic import 載入；第一次播放先用本機引擎、
  同時預載合成器，之後就都是合成器的人聲。人聲參數換算：
  漏氣 → `noise.lvl`、支撐／顫音 → `lfo{rate,depth}`、共鳴腔／母音 → `frm{v,v2,morph}`。
- **相關應用**：音準練習的目標音改成人聲唱（比鋼琴更貼近歌手）；共鳴腔小工具與樂理的
  泛音列小工具各加一條「開織音合成器」連結（`/tools/daw/`）。
- 量測：離線渲染 `__cwZYProbe`，八種人聲的高頻比例 0.002–0.035（< 0.12）、
  peak 0.22–0.53、rms 0.075–0.147；`work/_voicetest.py` 同時驗本機引擎與合成器。

### 2026-11-29（人聲換成「人聲」了；解剖圖可以點）

- **人聲合成引擎**（`cw.js` 的 `buildVoice`）：以前的「啊」是鋸齒波＋三個高 Q 帶通，
  聽起來像警報器。現在是：
  1. 聲門波用 `createPeriodicWave`，諧波以 `i^-1.75` 衰減（高頻掉得快，不刺耳）；
  2. 共振峰用溫和的 peaking（Q 2–6、增益 10→4 dB），不是三個尖銳帶通疊起來；
  3. 一點點粉紅氣音、一點點顫音、80 ms 柔起音，最後過 5.2 kHz 低通。
  共鳴腔、氣息、顫音三個模擬器都改用同一顆引擎（`singVoice(kind)`）。
  量測（`CWAudio.voiceProbe`，離線渲染）：15 種聲音的「高頻比例」都是 0.001
  （正弦約 0.01–0.3 才算亮）、peak 0.30–0.39、rms 0.13–0.18。
- **解剖圖 hotspot**（`scripts/build_vocal_extra.py` 的 `annotate_hotspots`）：
  呼吸構造（肺／橫膈膜／肋骨）、閉合三級（氣聲 D／正常 B／閉合 A）、
  氣聲與閉合圖、假聲帶、五個母音（i e a o u 各有自己的共振峰）——點標籤會亮、
  下方出現一句說明、並播放對應的人聲。中文圖與英文圖的檔名與標籤不同，各有一張表。
- **`cw-fig.js`**：沒有 `<figure>` 的圖會自動包一層 `.cw-fig-wrap`（工具列與圖說才有位置），
  說明固定在圖的下方；hotspot 圖不顯示「▶ 聽整張」，改成「點名稱就會亮」。
- 驗證：`work/_voicetest.py` 15 種聲音全部過判準，hotspot 點了會亮、有說明、有發聲。

### 2026-11-29（後製／聲學模擬器：EQ、壓縮、殘響、取樣、共鳴腔…）

- 錄音後製與人聲課多了 12 種**可以拉的模擬器**（都掛在原本的小工具位置）：
  `eq`（三頻等化＋曲線）、`comp`（門檻／比例＋衰減量）、`reverb`（decay／mix，換空間就是換一顆 IR）、
  `delay`（時間／回饋／mix）、`alias`（取樣率不足會折疊，直接算出折疊後的頻率）、
  `bit`（位元深度＋量化雜訊，顯示 SNR）、`sat`（tanh 波形整形）、
  `latency`（Buffer 越大監聽越慢）、`pan`（聲像）、`formant`（胸腔／口腔／鼻腔／頭腔＋F1–F3 共振峰圖）、
  `breath`（支撐造成抖動、漏氣造成沙沙聲）、`vibrato`（速度／深度）。
- 章節對應在 `scripts/course_widgets.py` 的 `TITLE_RULES`：EQ／壓縮／殘響／延遲／取樣率／位元深度／
  Dither／Buffer／飽和／聲像／共鳴腔／氣息／顫音各有關鍵字；`VOCAL_ONLY` 讓共鳴腔、氣息、顫音、
  音準只出現在人聲課。數位音樂預設循環改成 `eq → comp → reverb → delay → harmonics`。
- 驗證：`work/_simtest.py` 12 種各拉一次滑桿／按一次播放，0 失敗
  （例如 EQ 曲線 41 個點、壓縮衰減 −7.8 dB、取樣率 4 kHz 對 3 kHz 算出折疊 1000 Hz、Buffer 1024 格＝21.3 ms）。

### 2026-11-29（示意圖也能點：音符、和弦、整張依序聽）

- **圖上的音名就是按鈕**：`scripts/make_theory_figures.py` 的 `write()` 現在會把
  「整串就是音名」的 `<text>`（C4、E♭5…）標成 `class="cw-hit" data-midi="…"`。
  只標 22 張白名單裡的圖——`song-forms` 的 A/B/C 是段落、`clefs` 的 G/C/F 是譜號、
  六線譜的 A C E G 是弦名，標錯就會「點了響錯的東西」。
- **五度圈**的調名另外處理成 `data-chord`：點 C 響 C 大三和弦、點 E♭ 響 E♭ 大三和弦。
- **吉他和烏克麗麗的和弦圖**沒有預先標記，改成建置時即時標（`build_vocal_extra.annotate_chords`）：
  有品質後綴的（Am、G7、Fmaj7、Bdim…）一律標；只有單字母的（C、F、G）只在檔名
  像和弦圖（chord／seventh／progression／barre／compare／degrees／ch5 這類）的圖才標。
- **`inline_figures()`**：`<img src="…svg">` 裡的 SVG 是另一個文件，點不到；建置時只把
  「有標記」的圖換成行內 `<svg class="cw-fig">`，其餘維持 `<img>`（不增加頁面重量）。
  換進去時把 SVG 內的 `<style>` 全部加上 `.cw-fig` 前綴——不然 `text{font-family}` 會改掉整頁字體。
- **`assets/courses/cw-fig.js`**：點音符／和弦就響（點旁邊的符頭、格子也算，46px 內找最近的標籤），
  每張圖上方有「▶ 聽整張」依序播放；聲音走 `cw.js` 公開的 `window.CWAudio`，共用同一個 AudioContext。
- 小工具位置改到**第一個 `</figure>` 之後**：它是拿來操作那張圖的，貼在章節尾巴太遠。
- 修掉 `.cw-btn` 在 `.cw` 外面（圖的工具列）變透明的問題：CSS 變數補上 fallback。
- 站上目前 **98 頁有可點的圖**（樂理 19、吉他 17、烏克麗麗 13，中英各一份）。
  驗證：`work/_figtest.py` 七個頁面（含中英吉他、烏克）點音符、點圖形、按播放，0 失敗。

### 2026-11-29（每一章都有互動小工具）

- **`assets/courses/cw.js` / `cw.css`**：課程頁的互動小工具庫，九種：
  可彈鍵盤（`keys`）、音程聽辨（`interval`）、和弦重組（`chord`）、指板（`fretboard`）、
  泛音列滑桿（`harmonics`）、音準練習（`pitch`，麥克風只在本機分析）、音階拼組（`scale`）、
  五度圈（`circle`）、跟上節拍（`rhythm`）。教材頁只要放
  `<div class="cw" data-cw="chord" data-json='{...}'></div>` 就會長出來。
  聲音全部即時合成（Karplus-Strong 撥弦、加諧波的正弦和弦），沒有連線、不上傳；
  第一次點擊才建立 AudioContext。練習次數與最佳成績存在 `localStorage['cw-progress']`。
- **`scripts/course_widgets.py`**：中文 233 章（中英加起來 466 頁）不可能手動貼，
  所以改成**建置時注入**：`cw.inject(html, 課程, 章號, 標題)` 依課程與章名挑工具，
  教材裡已經有 `data-cw` 的章節跳過（手寫的優先）。
  彈撥樂器（吉他／烏克麗麗／曼陀林）只用指板、節奏、五度圈，不會出現鋼琴鍵盤。
- 接線：`build_vocal_extra.py`（人聲、錄音後製、樂理）、`build_courses.py`（吉他／烏克／詞曲）、
  `build_en_courses.py`（全部英文課）、`build_mandolin.py`、`build_static_site.py`（DAW 課程）。
- **`scripts/audit_course_widgets.py`**：逐頁數 `data-cw`，少於 1 或多於 2 就回傳 1；
  平常 466 頁、每頁 1–2 個。
- 這輪修掉的小工具 bug：五度圈 12 個標籤在圓內互壓（改成名字放圈外、升降記號貼圈內）；
  鋼琴鍵盤頭尾多畫一顆落在框外的黑鍵；和弦題目可能出現點不到的琴鍵（鍵盤擴到 25 鍵、
  根音先往下搬再往上搬）；音階題「第 5 個音之後點不到」（同一個鍵盤範圍問題）；
  音階完成後音名改成**照字母拼**（F 自然小音階顯示 D♭／E♭，不是 C♯）；
  「下一題」按鈕每答一次就多一顆，而且會把「檢查」按鈕一起清掉。
- 驗證：`work/_cwtest.py`（九種工具各點一次，0 錯誤）、`work/_cwquiz.py`
  （和弦 6 題、音階 4 題、五度圈 5 題真的作答，0 失敗）、手機 390px 鍵盤可左右滑。

### 2026-11-22（自動轉譜：段落自動標記）

- **`detectSongSections()`**：不用新模型，全部用分析完就已經有的訊號。
  - 有沒有在唱：歌詞行時間（LRC 或 AI 聽出來的）＋分離後主唱響度 → 前奏／間奏／尾奏。
  - **自相似矩陣（SSM）**：每個小節 15 維向量（12 個半音的和聲，用分析時的 `chromaStore`；
    沒有的話用和弦根音。再加上音域、音量、起音密度），每個維度做 z 分數後兩兩比餘弦相似度。
    實測：主歌 1 ↔ 主歌 2 = 0.85、副歌 1 ↔ 副歌 2 = 0.78、主歌 ↔ 副歌 = 0.17——
    「哪幾段是同一段」就是用這個判斷（比對塊相似度，短的對到長的上滑動）。
  - 邊界：先看「邊界前 4 小節 vs 後 4 小節」的音高／音量換檔（15 分鐘實測最準）；
    一整段都找不到換檔時，才用棋盤核（checkerboard kernel）的峰值補一刀。
    ⚠ 只用棋盤核找邊界實測不準：主歌中間的 8 小節換句（AABB）分數比真正的「主歌→副歌」還高。
  - 副歌＝同首歌裡音域最高、最大聲、重複最多次的那一組；其餘一律主歌（橋段先不分）。
    同組第二、三次出現自動編號（主歌1／主歌2／副歌1…）。
- 工具列「小節」多了 **分段** 按鈕；剛分析完的譜會自動標一次（改過的譜不動）。
  結果寫在 `marks.section`，跟原本的「段」共用，可以手改。
- 實測整首 3.5 分鐘的〈叮叮噹〉：前奏 4／主歌1 16／副歌1 16／間奏 4／主歌2 16／副歌2 16／
  間奏 15／副歌3 17／尾奏 7，跟 LRC 的段落完全一致（測試：`work/lyric_ai/_dump_state.py` 存狀態、
  `_tune_sections.py` 快速重跑、`_test_sections_ui.py` 按鈕與版面）。
- 已知限制：主歌與副歌音域、音量都很接近的歌（rap、同一組和弦一路到底）會只標出一組；
  純演奏曲只能用響度猜。

### 2026-11-22（自動轉譜：匯入 LRC 後譜上的歌詞）

- **歌詞跟著音走，不再靠「字的總數 ＝ 音的總數」**。以前 `scBuildFromDetection()` 只有在
  字數與音數完全相同時才把字放上譜，差一個字（LRC 幾乎都有「，」「！」；或兩個字擠在同一格）
  整份譜就一個字都沒有——匯入真實 LRC 之後最常發生。現在 `melodyNotesFromLyrics()` 把字記在
  每個音上（`lyric`），`quantizeMelodyNotes()` 合併同格音時把字接起來，譜面直接照著放；
  對齊後撞在同一格的音也把字併到前一個音，不會整句消失。
- **工具列多了「AI 分離主唱」開關**（預設開、記在 localStorage）。關掉就不會下載 38 MB 的
  Spleeter，直接用中央聲道抓旋律；`melodyFrames()` 現在中央聲道也留 16 kHz 主唱給
  「AI 聽歌詞」，所以關掉之後歌詞照樣聽得出來（只是前奏／間奏與文字會比較不準）。
- 測試：`work/lyric_ai/_repro_lyric.py`（不跑模型，用存下來的旋律格重現／驗證歌詞排版）、
  `_test_e2e_lyric.py`（真的跑完整流程；`NOSPL=1` 測關掉分離）。

### 2026-11-21（全站英文版：樂器百科 826 篇＋國家／分類頁）

- **`page_i18n.py` 改成掃描 outputs**：不再手動列頁面清單（1200 多頁一定漏）。
  `discover_pages()` 找所有還帶中文的 `index.html`，英文版一律產生在 `/en/<同一條路徑>`。
- **字典改成「一頁一個 JSON」**，放在 `content/en/_pages/<頁面鍵>.json`（要進版控）。
  以前是 `scripts/page_strings_en.py` 一個大檔，1200 頁會變成幾 MB 的 .py。
  頁面鍵＝輸出路徑去掉 `index.html`、斜線換成 `__`（例如 `instruments__enanga`）。
- **共用外框抽出來**：導覽列、頁尾、播放器這些每頁都有的字串，出現在 20 頁以上
  就集中到 `_pages/_shared.json`，只翻一次。實測 135,929 條字串裡有 253 條是共用，
  抽掉之後各頁只剩 24,801 條——差了一個數量級。
- **課程頁一律不歸 page_i18n 管**（2026-11-21 修掉的一個真 bug）：
  `page_i18n build` 原本會替 `/vocal/1/`、`/guitar/ch01/`、`/theory/ch1/`
  這些課也生一份「英文」頁，但字典裡沒有課程的條目，生出來的其實是**中文副本**，
  而且會把 `build_en_courses.py`／`build_vocal_extra.py` 已經寫好的英文頁**蓋掉**
  （`/en/theory/ch1/`、`/en/guitar/ch01/` 都中過）。現在：
  `EN_COURSE_SLUGS`（vocal、digitalmusic、guitar、ukulele、mandolin、songwriting）
  的頁面 page_i18n 一份都不寫；路徑與英文版不同的（`/vocal/1/` → `/en/vocal/ch01/`、
  `/tools/daw/learn/03/` → `/en/dawcourse/ch03/`）產生轉址頁；
  路徑相同又不能碰的（`/theory/`，英文版由 `build_vocal_extra` 寫在同一條路徑）
  記在 `SAME_PATH_SECTIONS`，直接跳過。`extract` 也不再抽這些頁。
- **合奏與編制百科（40 篇＋分類頁）走 page_i18n**：它沒有 `content/en/` 英文稿，
  所以跟樂器百科、國家頁一樣，中文頁當唯一真相、建置時換字。
- **導覽列三語切換**：右上角 `<select class="nav-lang">`（繁體中文／简体中文／English），
  三個語言指向「同一頁」而不是首頁。學英文／簡中頁的目錄名跟中文不一樣
  （`/vocal/1/` ↔ `/en/vocal/ch01/`、`/tools/daw/learn/03/` ↔ `/en/dawcourse/ch03/`），
  所以 `build_static_site.lang_links()` 有 `en_url_for()`／`zh_url_for()` 兩個方向的對照，
  新增課程或改章節資料夾命名時要一起改。
- **英文導覽列跟中文同一個結構**（`build_vocal_extra.site_header_en`）：下拉選單、
  色調按鈕、banner 都有；`page_i18n` 換標頭時會連中文頁的 banner 一起吃掉，
  不然英文頁會多一條。
- **`/hans/` 簡體版**：`scripts/build_hans.py` 把繁體頁逐字轉字，不另外翻譯。
  轉字表 `scripts/data/zh_hans_map.json` 是從 OpenCC 的 t2s 產生的（3,751 字，
  建置時不需要裝套件）。三個坑：**href／src 不能轉**（站上有中文網址）、
  **相對連結要看指到哪裡**（指到 `/assets/`、`/fonts/` 這種鏡像外的才補一層 `../`，
  指到鏡像內頁面的不用動）、**page_i18n 要跳過 `/hans/`**，不然它會把簡體頁
  再翻一次英文（實際發生過，一次多出 2,736 頁）。
- **`/tools/daw/learn/NN/` 不翻，直接轉址**：那 24 堂的英文版是
  `build_en_courses.py` 建的 `/en/dawcourse/chNN/`，同一門課不再翻第二份。
  `redirect_for()` 會為這些頁產生 `meta refresh` 轉址頁（順帶 canonical），
  `stats` 也不算它們。少翻 1,237 條、也少 24 頁內容不同的重複頁。
- **進度查詢**：`python scripts/page_i18n.py stats`。
- **建置**：`python scripts/page_i18n.py build`，沒翻完會回傳非零。

### 2026-11-28（樂理改成「音樂理論」：8 階段 40 章）

- **課名改為「音樂理論」**（原本「樂理基礎」）：`build_vocal_extra.build_theory_pages()`
  的 `L["course"]`、`course_hours.COURSES`、首頁卡片、`/learn/`、`/about/`、
  英文頁字典 `content/en/_pages/index.html.json`／`learn.json` 都一起改。改字串時
  **英文頁的字典鍵是中文原文**，鍵沒跟著改就會掉回中文（這次就是這樣抓到的）。
- **8 階段、40 章，難度排序**：聲音與節拍(1–5) → 五線譜(6–10) → 時值與拍號(11–15)
  → 音程(16–18) → 音階與調(19–23) → 和弦與和聲(24–29) → 旋律曲式對位(30–33)
  → 樂器人聲與合奏(34–40)。新寫 20 章（2、11、16–33）與改寫 40 章；舊章只重編號。
- **重排工具**：`work/theory_split.py` 把舊檔拆成 `work/theory_parts/oldNN.md`，
  新章寫成 `newNN.md`，`work/assemble_theory.py` 的 `MANIFEST` 是唯一順序來源，
  組檔時順便把 `### 9.2` 這種小節號換成新章號。兩支都是 `work/` 底下的一次性工具
  （不進版控），要再重排就照同樣的流程。
- **圖 46 → 77 張**：`make_theory_figures.py` 新增 31 張（音色包絡、音符時值樹、
  附點與連音線、休止符、三連音、度數、音程品質尺、轉位、協和度、大調配方、調號順序、
  五度圈、三種小音階、關係調／平行調、移調樂器、教會調式、五聲與藍調、四種三和弦、
  七和弦、轉位、數字低音、順階和弦、功能、終止式、副屬和弦、轉調地圖、動機樂句、
  旋律輪廓、曲式、對位、織體）。`harmonic-series.svg` 與 `world-tunings.svg` 兩張舊圖
  原本沒被任何章節引用，現在分別放進第 2 章與第 40 章。
- **修掉一個真的 bug**：`build_theory_pages()` 解析時 `num` 被章號覆蓋，階段頁網址
  變成最後一章的號碼（`/theory/4/`、`/theory/9/`…）。現在階段目錄就是
  `/theory/1/`–`/theory/8/`（英文 `/en/theory/1/`–`8/`）。
- **圖的方向與細節**：`make_theory_figures.py` 新增 `arrow()`／`arc_arrow()`／`staff()`／
  `staff_chord()` 等工具——所有箭頭都畫出箭頭尖（轉調圖、功能和聲、副屬和弦、五度圈），
  和弦圖改成真正的五線譜（符頭、共同符桿、加線、升降記號、音名標籤）。旋律小音階
  補了「上行／下行」兩列，方向箭頭分得出來。改完要跑 `audit_figure_overlap.py theory`。
- **對抗審查改成多引擎**：`scripts/factcheck_musictheory.py` 現在跑 `fast`＋`expert`
  兩顆引擎 × 四個角度（事實／數字／教學／記譜），同一處錯誤用 quote 去重、標出是哪顆
  引擎抓到的。**兩個坑**：這個 proxy 的 expert 後端若自己送 `thinking` 大預算會 400／
  timeout，拿掉參數它反而會自己帶 thinking；`--new-only` 只審這次新寫的章節。

### 2026-11-21（英文版：樂理 20 章＋整條管線）

- **英文內容放 `content/en/<course>/`**，跟中文原稿一個資料夾對一個資料夾。
  課程頁在 `/en/<course>/`，落地頁 `/en/`。
- **`scripts/build_en_courses.py` 是英文課程頁的唯一建置器**：`COURSES` 一筆
  課程 = 目錄頁＋每章一頁＋上下章。`build_courses.py` 從此只建中文
  （以前兩邊都寫 `/en/index.html`，誰後跑誰贏）。樂理例外，仍在
  `build_vocal_extra.build_theory_pages("en")`（它有階段頁），英文那邊只把
  它列進落地頁（`landing_only`）。
- **圖的英文版**：`scripts/figure_i18n.py extract|merge|generate <course>`。
  中文圖先產生好，再逐字串換掉；字串表在 `scripts/figure_strings/<course>.py`，
  工作檔在 `work/figure_strings/<course>/*.json`（gitignore）。
  `generate` 沒翻完會列出來並離開碼 1，所以覆蓋率是可檢查的。
  樂理 46 張圖、470 條字串已全數翻完。英文稿引用圖要用
  `/assets/<course>/en/<name>.svg`（絕對路徑，`relativize()` 會轉相對）。
- **翻譯契約在 `content/en/_STYLE.md`**：語氣、結構、術語表（bar 不用 measure、
  staff 不用 stave…）。翻譯／審查都先讀這一份，不然同一個詞會在兩章長得不一樣。
- **`page()` 的英文外框**：`lang="en"` 時 keywords、og:title、JSON-LD 的
  name/author、回頂部 aria-label 都換英文，只剩語言切換的「中文」是中文（正確）。
- **歌詞不翻**：`_STYLE.md` 有一節講清楚了。譯者很容易把圖上的歌詞格子逐字
  翻成英文——那是衍生作品，而且逐字對拍的英文根本讀不通。做法是保留「一個格子
  一個拍點」的結構，字換成 `la`；課文裡引歌詞的地方改成描述那句的長度。
- **圖的字串表是「一張圖一份」**，不是整門課一張扁平表：同一個中文字在不同圖上
  意思不一樣（歌詞格子的「長」≠ 長音的「長」），扁平表會讓後 merge 的蓋掉前面的。
  `<text>`、`<title>`、`aria-label` 都要換，不然讀屏使用者聽到的還是中文。
- **導覽列**：中文頁最後多一個 `EN` 連到 `/en/`，英文頁的「中文」連回來，兩邊對稱。
- **進度**：樂理 20 章＋前言、詞曲創作 6 堂、吉他 25 章、烏克麗麗 25 章、
  人聲 50 章、曼陀林 22 章、錄音後製 30 堂已完成；DAW 24 堂還沒開始
  （它的截圖是中文介面，要先用 `scripts/daw_shots/` 以 `lang=en` 重拍）。
  `python scripts/figure_i18n.py status` 看每套圖還剩幾條字串。
- **工具／關於頁的英文版**：`scripts/page_i18n.py extract|merge|build`。
  這幾頁是手寫 HTML + JS（指版、抓和弦、調音器、LRC、DAW、關於、聯絡、招募），
  不適合再寫一份英文版；做法是中文頁當唯一真相，建置時換字生出 `/en/…` 的副本。
  兩個坑：**相對連結不能只加一層 `../`**（目的地本身也有英文版時要指到英文版，
  沒有才退回中文頁），**JS 事後塞進畫面的字靜態換不到**——所以每頁會內嵌自己的
  字典，再由 `assets/i18n-runtime.js` 在載入後套上去（`<html lang="en">` 才生效）。
- **收尾檢查**：`python scripts/check_en_site.py`。翻譯是分很多批做的，
  「看起來做完」跟「真的做完」差很遠——它一次檢查：每套課程的英文章數 vs
  中文章數、英文稿引用的 `/assets/<course>/en/*` 在不在、有沒有整段還是中文、
  有沒有指到中文圖。有問題離開碼 1。
- **DAW 課程的英文截圖**：`DAW_SHOT_LANG=en python scripts/daw_shots/capture.py`
  會在注入的 `_shot-theme.js` 多設 `zhiyin-daw-lang=en`（DAW 的 i18n 讀這個鍵），
  截圖存到 `work/daw-shots/raw-en/`，再 `python scripts/daw_shots/figures.py --en`
  產到 `assets/daw-course/en/`。中文那批完全不受影響。
  兩個坑：Chrome 偶爾會卡在某一張（實測 `album`）到 120 秒逾時，`capture()` 現在
  會接住 `TimeoutExpired` 繼續跑下一張；`figures.py` 的標註文字也要跟著雙語，
  不然英文截圖上會貼一張中文紅標。

### 2026-11-20（新課程：流行歌曲詞曲創作）

- **`/songwriting/` 六堂課**：拆歌 → 歌詞 → 旋律 → 和弦 → 詞曲合一 → 寫完拿出去。
  內容在 `content/songwriting/1.md`–`6.md`，用 `build_courses.py` 產生
  （`COURSES` 加一筆就會有一整套：目錄、章節頁、上下章）。
- **19 張示意圖**：`scripts/build_songwriting_figures.py`，沿用
  `build_vocal_figures` 的版面元件。`assets/songwriting/` 要記得在
  `build_static_site.py` 的複製清單裡（漏了會整批 404）。
- **歌詞只用公有領域素材**：李白〈靜夜思〉當「具體勝過抽象」的範例，
  課文其餘引號內容都是自寫的誤解句與範例。分析現有華語流行歌時只談段落、
  和弦級數、旋律走向，不引歌詞。
- **`course_hours.py` 加了 `factor_for()` 與 `UNITS`**：詞曲創作每堂要真的坐下來
  寫 30–60 分鐘，練習倍率 5.0；單位是「堂」不是「章」。課程頁與 `/learn/`
  現在共用同一組數字（之前兩邊會用不同倍率，對不起來）。

### 2026-11-19（DAW 課程截圖：木質淺色、標註改成量出來的）

- **全部改成「世界聲音・木質淺色」**：31 張截圖重拍（22 張課程圖、9 張封面圖）。
  `scripts/daw_shots/capture.py` 在 `theme-boot.js` 之前插一支 `_shot-theme.js`
  把 localStorage 與 `data-theme` 釘成 `wood-light`，主題就不會跟著使用者設定跑。
- **紅色標註不再寫死座標**：截圖前 harness 會把 `RECT_SELECTORS` 裡每個元素的
  `getBoundingClientRect` POST 回 `raw/<shot>.json`；`figures.py` 改成用
  `("sel", "#rulerWrap", 0, 8)` 這種寫法指定「標哪個元素」，不再手算像素。
  介面一改版（多一條軌、換示範專案、面板高度變）標註就不會再跑掉。
- **第 1 堂五區圖**：#5 原本標在檢閱器的插入效果器上（狀態列根本被裁掉）、
  #2 貼在面板左緣被切掉、還有一個說明裡沒有的 #6；現在五個都落在對應區塊。
- **截圖工具鏈現在進版控了**：`scripts/daw_shots/capture.py`（跑介面 → 截圖 →
  回報元素座標）與 `figures.py`（讀座標 → 裁切 → 加紅框／編號）。產物
  （`raw/`、profile、`_figs.png`）仍然留在 `work/daw-shots/`，那裡是本機檔。
  重跑：`python scripts/daw_shots/capture.py` 再 `python scripts/daw_shots/figures.py`。
  以前這兩支放在 `work/` 底下，而 `work/` 是靠 `.git/info/exclude` 排除的
  （每個人自己的檔、不進版控），所以別人 clone 下來根本沒有工具可以用。
- **`--window-size` 是視窗不是視窗區**：Chrome 會內縮約 (22, 154)，要拍 1400×840
  的畫面就得給 1422×994，否則量到的座標和截圖差了 154 px（這就是以前標註
  對不上的根本原因）。截圖也比視窗區大，`figures.py` 会先裁左上角。
- **修掉一個真的 bug**：自動伴奏面板一開就爆——
  `arranger-ui.js` 假設每個 `status === 'ready'` 的音色庫都有 `presets`，
  `b.presets.filter(...)` 直接 `Cannot read properties of undefined`。
  已改成 `(b.presets || [])`。第 12 堂的圖就是修完才拍到的。
- **課程頁截圖外框**從深色 `#0c0d11` 改成 `#f6f2ec`。

### 2026-11-19（樂理版面加寬、補圖）

- **樂理頁跟人聲課程同寬**：`.theory-page` 從 780px 改成 1040px、內文字級 16.5 → 17px
  （樣式在 `scripts/build_vocal_extra.py` 的 `build_theory_pages()` 裡，是逐頁內嵌的
  `<style>`，不是 `site.css`——改寬度要改那裡，改完要跑 ② 才會生效）。
- **每一節再補一張圖，`assets/theory/` 從 23 張變成 46 張**：疏密波、聽覺範圍、
  等響曲線、全音半音、節拍 vs 節奏、切分、彈性速度、記譜演化、三種譜號的地盤、
  C 譜號位移、臨時記號、小節線、附點、2/2、鋼琴身分、弦的三個旋鈕、鼓皮張力、
  音域三層、tessitura、管弦三層樓、世界調音、伴奏型。
  產生器是 `scripts/make_theory_figures.py`（第二批在檔案後半）。
- **修掉舊圖的無效屬性**：`text()` 的第 5 個參數是 anchor，早期有些呼叫把顏色
  傳進去，結果輸出 `text-anchor="#8a8078"`、`fill="700"`（7 張圖共 31 處）。
  現在 `text()` 偵測到色碼會自動撥回正確位置，舊圖不用一張張改。
- **檢查**：`python scripts/audit_figure_overlap.py theory`（46 張、0 處重疊）。

### 2026-11-19（手機寬度與字型）

- **手機版**：`.site-header` 在 700px 以下會換行，但 refresh 樣式把高度鎖在 60px、
  導覽維持單排，窄螢幕時整排會跑出畫面。820px 以下改成可換行、高度自適應。
- **字型從 16.9 MB 降到 1.5 MB**：`fonts/` 原本放整套 Source Han Serif TW VF
  （可變字型 16.9 MB）。改成只留站上實際用到的 3,700 個中文字的 woff2 子集，
  `@font-face` 指向 `fonts/SourceHanSerifTW-VF-subset.woff2`。
  要重新產生跑 `python scripts/subset_font.py`（需要原始 TTF，檔頭有下載網址）；
  原始 TTF 已從 repo 移除，不再跟著部署。

### 2026-11-19（課程圖解補齊）

- **兩套課程現在每個小節都有圖**：`scripts/audit_figure_coverage.py` 會列出沒有圖的
  `## x.y`（檢查表／練習設定／結語不算），目前 149 個小節、0 個缺圖。
- 圖都從程式產生，共用的版面放在兩支產生器的前段：步驟卡、左右對照、曲式時間軸、
  音符時值、拍點格、音程與級數；`scripts/song_card.py` 是兩套課程共用的「歌曲卡」，
  把和弦進行畫成一排方塊，資料直接從章節裡既有的和弦表抓。
- 圖檔：吉他 73 張、烏克麗麗 84 張（含 `song/` 子目錄），全部被引用、沒有缺檔。
- 重新產生：`python scripts/build_guitar_figures.py`、`python scripts/make_ukulele_diagrams.py`，
  再用 `python scripts/audit_figure_coverage.py` 檢查有沒有漏。

### 2026-11-19（吉他／烏克麗麗課程收尾）

- **`assets/ukulele/` 從未複製到輸出目錄**：`build_static_site.py` 的資產複製是一項一項列出來的，加了 guitar 卻漏了 ukulele，線上 18 張烏克麗麗圖全部 404。已補上複製步驟。
- **課程稿裡的 LaTeX 會原樣印出**：站上只有 Python-Markdown，沒有 MathJax／KaTeX。`content/ukulele/` 19 個檔案共 116 處 `$\rightarrow$`、`$\downarrow$`、`$4 \times 4 = 16$` 全部改成 `→ ↓ ↑ ×`；`2.md` 的 `$$\text{...}$$` 也一併改掉。
- **吉他第 3、4、6、9、16 章的純文字譜改成程式畫的圖**：新增 `tab-reading`、`chord-diagram-reading`、`chromatic-walk`、`c-major-scale`、`c-major-scale-run`、`twinkle`、`arpeggio-t1213121`、`soul-strum`、`legato` 九張（`scripts/build_guitar_figures.py`）。第 10、12 章原本「圖＋重複的 ASCII 和弦表」刪掉 ASCII。
- **烏克麗麗新增八張圖**（`scripts/make_ukulele_diagrams.py`）：16 Beat 慢靈魂、16 Beat 放克、錘勾滑、卡農進行、移調夾、三度／六度雙音、指彈分工、打板擊點；`insert_ukulele_figures.py` 的 PLAN 同步補上。
- **`chord-hold.svg` 的 G 改成四指版、Em7 指法修正**：圖上原本的 G 是三指版，和「保留指」的說明對不起來；Em7 有兩條弦都標成小指。
- 圖片路徑統一改成相對路徑 `../../assets/<lib>/x.svg`（`audit_guitar.py` 的檢查也跟著會驗相對路徑）。
- 清掉吉他課程殘留的行銷詞（完美、極致、歡迎來到…）。
- **三段找不到可信來源的流行歌逐音轉譜全部換掉**：〈甜蜜蜜〉的簡譜與六線譜互相矛盾（同一份稿子兩個版本），而網路上的簡譜站不是擋爬蟲就是版本互斥；改成公有領域、旋律沒有版本爭議的〈祝你生日快樂〉（3/4 拍，剛好補上八分音符練習）。〈晴天〉前奏與〈突然好想你〉前奏則改成「同一組和弦＋固定分解」的練習，圖上明確標示不是原曲採譜——和弦進行是公開可查的事實，逐音採譜不是。
- 吉他 `目錄.md` 的節次標題全部改成從章節 `## ` 標題重新產生；原本有多章的小節列表和章內對不上（有的列了不存在的節、有的標題是舊版）。
- **烏克麗麗的純文字譜面同步處理**：46 段降到 16 段。和弦指法圖的方塊字（Dm/Em/G、Bb/Bm/Cm/F#m、D×2、Gm/C7、Cmaj7/Am7/Fmaj7/G6）全部用 `chord_grid()` 畫成圖；切音／雷鬼／倫巴三組節奏型畫成格子圖（`chunk8`、`reggae8`、`rumba8`）；18 段和弦＋歌詞譜改成「和弦進行／節奏指法」表格；指板音名地圖改成表格。第 1、4、6 章各有跟現有圖重複的 ASCII，直接刪除。
- **剩下 13 段純文字譜面全部處理掉**，吉他課程已無 ```text 區塊。先逐行量過視覺欄位：多數段落的間距本身就不一致（同一行裡 3 格與 4 格混用），`|` 小節線的寬度也塞不下自己的拍點，所以**無法機械還原「哪個字對哪一拍」**。因此只有三類改成圖（〈擁抱〉、〈情非得已〉、16 Beat 與 6/8 兩個節奏型——這幾張的欄位是整齊的），其餘一律改成「和弦進行 → 歌詞」的表格，不假造對齊。第 18 章那段編排說明改成表格。

- 導覽列統一：全站 1362 頁只剩一種 header（先前首頁因為少一個 `</div>`，聲音旅圖、合奏百科會被包進樂器百科的下拉選單）。
- 新增 `/learn/` 學習總覽頁；選單中的「學習」連到此頁，下拉內容為人聲、錄音後製、樂理、曼陀林。
- 曼陀林專區：字數改為「建議學習時數」，含各章、各部分與全書合計（約 28.5 小時）。
- 全站加上 banner；關於、作者、招募、學習、體驗聲音頁使用大 banner 標題。
- 關於頁拆成「關於世界聲音百科」與「作者」兩個分頁，另新增「招募夥伴」頁（音樂詞曲創作、人聲配唱）。
- 聯絡我們：移除 LINE，Email 按鈕改為木質色。
- 首頁新增「招募夥伴」卡片。
- 第 4 節所列的安全性修正。

### 2026-11-17

- 作者頁頭像改為 LOGO（`assets/brand/logo.png`）。
- 新增「歷年作品」分頁（/about/works/，關於選單與分頁列都有）：23 張已發行作品的封面牆，附 Apple Music／YouTube Music 連結，另列 4 張即將發行的作品。
- 招募頁「如何報名」簡化為一句「讀完這些資訊，有意願歡迎來信溝通。」加上 Email 按鈕。
- 修正指版和弦圖頁 banner 重複堆疊（原因見第 3 節第 2 點）。
- 首頁、選單、樂器列表的「體驗聲音」改為「世界樂器體驗」（/experience/），舊 `/tools/experience/` 改為轉址。
- 和弦偵測移除本地代理模式（見第 4 節 Safe Browsing）。
- 工具選單圖示區分：🎸 指版和弦圖、🎼 自動抓和弦、🎹 世界樂器體驗。

## 6. 待辦／建議

- **向 Google Search Console 申請 Safe Browsing 審查**（見第 4 節）。
- CJK 字型子集化（減少約 15MB）。
- 研究文章 md 中仍有少量 `http://` 外部連結，可逐步改成 https。
- 招募頁目前只用 Email 報名；之後若改用表單服務，需要調整 CSP 的 `form-action`。
