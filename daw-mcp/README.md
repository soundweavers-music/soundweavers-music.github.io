# 織音 MCP server — 讓 AI 直接產出編曲專案檔

一個**跑在自己電腦上**的 [MCP](https://modelcontextprotocol.io) server。Claude 用幾個工具寫出
`.zyproj` 專案檔，使用者拖進「織音AI線上編曲製作」（`/tools/daw/`）打開就有一首歌。

```
Claude ──stdio──> zhiyin-daw-mcp（本機 Python）──> ~/Downloads/歌名.zyproj
                                                        │
                                              拖進 /tools/daw/ 開啟
```

**網站本身不用改任何一行**：不連線、不加後端、不動 CSP，`不上傳雲端` 的宣稱照舊成立。
GitHub 在這裡只放程式碼，server 是在使用者電腦上被 Claude 啟動的子行程。

## 安裝

```bash
pip install -e daw-mcp          # 裝在目前的 Python；只用標準函式庫 + mcp
```

## 掛到 Claude Code

```bash
claude mcp add zhiyin-daw -- python -m zhiyin_daw_mcp.server
```

Claude Desktop 則是加進 `claude_desktop_config.json`：

```json
{
  "mcpServers": {
    "zhiyin-daw": { "command": "python", "args": ["-m", "zhiyin_daw_mcp.server"] }
  }
}
```

輸出資料夾預設是 `~/Downloads`，可用環境變數 `ZHIYIN_DAW_OUT` 改。

## 工具

| 工具 | 作用 |
|---|---|
| `list_reference()` | 15 種編曲型態、段落 id、19 種音色、9 種和弦性質 |
| `new_song(name, bpm, sig, key, minor)` | 開一首歌 |
| `set_sections([{bar, bars, sec}])` | 排段落（前奏／主歌／導歌／副歌／間奏／尾奏） |
| `set_chords([{bar, beats, chord}])` | 寫和弦軌，和弦用符號 `C`／`Am`／`G7`／`Fmaj7`／`Bsus4` |
| `add_melody(notes, track_name, instrument)` | 加一條 MIDI 旋律軌（`{bar, beat, pitch: "A4", dur, vel}`） |
| `arrange(style, variation, seed, parts)` | 指定編曲型態 |
| `status()` | 看目前這首歌長什麼樣 |
| `export(filename)` | 寫出 `.zyproj`，回傳路徑 |

### 為什麼 `arrange` 這麼小

編曲演算法**不在 server 裡**。專案檔帶著 `arrange: {styleId, parts, variation, seed}`，
DAW 開啟時會呼叫自己的「② 一鍵編曲」把鼓、貝斯、鋼琴、吉他、弦樂、琶音、主旋律編好
（`daw-studio/js/project-io.js` 的 `applyEmbeddedArrangement()`，轉譜工具匯出的專案也是走這條路）。
所以 server 只要決定「和弦、段落、型態」，產出的檔案通常不到 10 KB。

**純 MIDI 專案不需要任何音檔**——DAW 用內建的合成器音色發聲。

## 對話長什麼樣

> 使用者：幫我做一首 90 BPM 的華語抒情，C 大調，四段結構。
>
> Claude：`list_reference()` → `new_song("你的名字", 90, key="C")`
> → `set_sections([intro 4, verse1 8, chorus1 8, chorus2 8])`
> → `set_chords([C, G, Am, Em, F, C, Dm7, G7] × 2)`
> → `add_melody([...])` → `arrange("cballad", variation=0.4)`
> → `export()` → `/Users/xxx/Downloads/你的名字.zyproj`

## 驗證

```bash
python daw-mcp/test_build.py    # 產檔並拆開驗 project.json 的每個欄位
python daw-mcp/check_daw.py     # 用無頭 Chrome 真的把檔案開進 DAW（會自動編曲）
```

`check_daw.py` 跑的是 `daw-studio/_mcptest.html`（底線開頭，建置時不會發佈），
會依 `sample.py` 的三個情境各開一次檔並驗結果：

| 情境 | 內容 | 驗什麼 |
|---|---|---|
| `ballad` | 4/4 C 大調、36 小節、64 個旋律音、掛 `cballad` | 開得起來、自動編出 7 條伴奏軌 |
| `waltz` | 6/8 A 小調、24 個和弦、沒有旋律、掛 `waltz` | 只有和弦也編得出來 |
| `melody_only` | 只有 32 個音符、沒有和弦與 `arrange` | 不該冒出任何伴奏軌 |

每個情境都會檢查：專案名稱／速度／和弦與段落數量／主旋律音符數／軌道欄位齊全／
音符音高與長度合法／`arrange` 只套用一次就清掉。

**別用 `--virtual-time-budget` ＋ `--dump-dom` 跑這個檢查**：`openProjectFile()` 會卡死、收不到結果。
要照 `scripts/daw_shots/ui_check.py` 的參數（`--headless=new --disable-gpu --no-sandbox --mute-audio
--autoplay-policy=no-user-gesture-required`），留著 Chrome 跑、等頁面把 `/__RESULT__` 送上來。

## 檔案

- `zhiyin_daw_mcp/zyproj.py` — 專案模型與 `.zyproj`（ZIP_STORED，只有 `project.json`）
- `zhiyin_daw_mcp/server.py` — MCP 工具
- 格式來源：`chord-detection/index.html` 的 `exportToDaw()`、`daw-studio/js/state.js` 的 `newProject()`
