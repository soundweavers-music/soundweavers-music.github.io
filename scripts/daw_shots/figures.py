"""課程圖：從 2 倍截圖裁出「正在講的那一小塊」，加上紅框、編號與箭頭。

座標一律從 raw/<shot>.json 讀——那是 capture.py 在截圖前，把每一個介面元素的
getBoundingClientRect 回報出來的結果。以前的版本把座標寫死在這裡，介面一改版
（多一條軌、換示範專案、面板高度變）標註就全部跑掉，所以現在只寫「標哪個元素」。

`box` 決定裁切範圍，`marks` 是疊上去的標註：

    [x, y, w, h]                  直接用 CSS px
    ("sel", 選擇器, 第幾個, 邊距)   用元素的位置，四周留邊距

    ('r', 框) / ('R', 元素, i, 邊距)     紅色圓角框
    ('s', 框) / ('S', 元素, i, 邊距)     聚光：這個範圍以外壓暗
    ('n', x, y, 文字)                   編號圓標
    ('a', x1, y1, x2, y2)               箭頭
    ('t', x, y, 文字)                   小字標籤

視窗是 1400×840（capture.py 的 W、H）。

用法：python scripts/daw_shots/figures.py [圖 id ...]
"""
import json
import math
import pathlib
import sys

from PIL import Image, ImageDraw, ImageFont

BASE = pathlib.Path(__file__).resolve().parent.parent.parent
# --en：讀英文介面的截圖，輸出到 assets/daw-course/en/（中文版那一批不動）
EN = "--en" in sys.argv
if EN:
    sys.argv.remove("--en")
RAW = BASE / "work" / "daw-shots" / ("raw-en" if EN else "raw")
OUT = BASE / "assets" / "daw-course" / ("en" if EN else "")
DPR = 2
W, H = 1400, 840          # capture.py 的視窗區大小（CSS px）

RED = (226, 74, 52)
WHITE = (255, 255, 255)


def font(size):
    for name in ("msyhbd.ttc", "msjh.ttc", "seguisb.ttf", "arialbd.ttf"):
        p = pathlib.Path(r"C:\Windows\Fonts") / name
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size)
            except OSError:
                pass
    return ImageFont.load_default()


def L(cn, en):
    return en if EN else cn


FIGS = [
    # ── 第 1 堂：五個區塊與播放控制 ──────────────────────────────
    dict(id="daw-01-areas", shot="overview", box=[0, 0, 1400, 840],
         marks=[("n", 520, 157, "1"), ("n", 96, 300, "2"), ("n", 300, 300, "3"),
                ("n", 700, 157, "4"), ("n", 1050, 828, "5")]),
    dict(id="daw-01-transport", shot="overview", box=[570, 0, 300, 52],
         marks=[("r", (580, 3, 270, 44))]),
    dict(id="daw-01-switch", shot="overview", box=[900, 50, 500, 48],
         marks=[("r", (1258, 52, 140, 44))]),

    # ── 第 2 堂：三個選單與快捷鍵 ───────────────────────────────
    dict(id="daw-02-menus", shot="overview", box=[0, 0, 780, 52],
         marks=[("r", (46, 6, 120, 42)), ("r", (176, 6, 76, 42)), ("r", (262, 6, 106, 42))]),
    dict(id="daw-02-settings", shot="settings-menu", box=[130, 0, 640, 430], marks=[]),
    dict(id="daw-02-shortcuts", shot="shortcuts", box=[700, 0, 700, 700], marks=[]),

    # ── 第 3 堂：軌道標頭與右鍵選單 ─────────────────────────────
    dict(id="daw-03-head", shot="overview", box=[0, 172, 200, 66], marks=[]),
    dict(id="daw-03-menu", shot="track-menu", box=[296, 186, 230, 240], marks=[]),

    # ── 第 4 堂：專案與存檔 ────────────────────────────────────
    dict(id="daw-04-name", shot="overview", box=[0, 0, 400, 52],
         marks=[("r", (44, 10, 330, 34))]),
    dict(id="daw-04-file", shot="file-menu", box=[0, 0, 560, 470], marks=[]),

    # ── 第 5 堂：匯入 ─────────────────────────────────────────
    dict(id="daw-05-drop", shot="overview", box=[420, 300, 900, 480], marks=[]),
    dict(id="daw-05-hint", shot="overview", box=[420, 300, 900, 300], marks=[]),
    dict(id="daw-05-clip", shot="overview", box=[0, 170, 200, 330], marks=[]),

    # ── 第 6 堂：片段編輯 ─────────────────────────────────────
    dict(id="daw-06-clip", shot="overview", box=[420, 170, 900, 210], marks=[]),
    dict(id="daw-06-fade", shot="overview", box=[420, 170, 700, 130], marks=[]),
    dict(id="daw-06-split", shot="clip-menu", box=[420, 170, 900, 210], marks=[]),

    # ── 第 7 堂：錄音 ─────────────────────────────────────────
    dict(id="daw-07-rec", shot="overview", box=[0, 160, 830, 250], marks=[]),
    dict(id="daw-07-meter", shot="overview", box=[0, 800, 1400, 40], marks=[]),

    # ── 第 8 堂：延遲與裝置 ───────────────────────────────────
    dict(id="daw-08-latency", shot="overview", box=[520, 800, 560, 40], marks=[]),
    dict(id="daw-08-devices", shot="dlg-devices", box=("sel", "#dlgDevices", 0, 12), marks=[]),

    # ── 第 9 堂：時間伸縮與人聲對齊 ─────────────────────────────
    dict(id="daw-09-stretch", shot="stretch", box=[330, 110, 680, 420], marks=[]),
    dict(id="daw-09-align", shot="align", box=[330, 60, 720, 560], marks=[]),

    # ── 第 10／11 堂：鋼琴捲簾 ────────────────────────────────
    dict(id="daw-10-pr", shot="pianoroll", box=[0, 386, 1378, 434], marks=[]),
    dict(id="daw-10-vel", shot="pianoroll", box=[0, 700, 1378, 120], marks=[]),
    dict(id="daw-11-tools", shot="pianoroll", box=[690, 386, 490, 34], marks=[]),
    dict(id="daw-11-help", shot="piano-help", box=[0, 386, 1378, 434], marks=[]),

    # ── 第 12–14 堂：音色與音色庫 ──────────────────────────────
    dict(id="daw-12-inst", shot="overview", box=[0, 170, 200, 420], marks=[]),
    dict(id="daw-12-sf2", shot="overview", box=[0, 520, 200, 320], marks=[]),
    dict(id="daw-13-picker", shot="zy", box=[205, 95, 990, 650], marks=[]),
    dict(id="daw-13-cats", shot="zy", box=[215, 195, 970, 300], marks=[]),
    dict(id="daw-13-macros", shot="zy-patch", box=[0, 440, 200, 300], marks=[]),
    dict(id="daw-14-banks", shot="dlg-banks", box=("sel", "#dlgBanks", 0, 12), marks=[]),
    dict(id="daw-14-load", shot="load", box=[955, 555, 445, 285], marks=[]),

    # ── 第 15 堂：和弦軌 ─────────────────────────────────────
    dict(id="daw-15-lane", shot="overview", box=[420, 120, 900, 110], marks=[]),
    dict(id="daw-15-detect", shot="chords", box=[0, 170, 200, 470], marks=[]),
    dict(id="daw-15-menu", shot="chord-menu", box=[820, 165, 400, 380], marks=[]),

    # ── 第 16 堂：段落軌 ─────────────────────────────────────
    dict(id="daw-16-lane", shot="overview", box=[420, 120, 900, 110], marks=[]),
    dict(id="daw-16-menu", shot="section-menu", box=[830, 40, 380, 660], marks=[]),

    # ── 第 17–19 堂：自動伴奏 ────────────────────────────────
    dict(id="daw-17-win", shot="arranger", box=[80, 24, 1232, 786], marks=[]),
    dict(id="daw-17-keys", shot="arranger", box=[70, 702, 1232, 108], en_box=[70, 742, 1232, 70], marks=[]),
    dict(id="daw-18-style", shot="arranger", box=[82, 218, 1220, 240], en_box=[82, 256, 1220, 242], marks=[]),
    dict(id="daw-18-seg", shot="arranger", box=[88, 454, 1216, 68], en_box=[88, 494, 1216, 70], marks=[]),
    dict(id="daw-19-parts", shot="arranger", box=[88, 516, 1220, 182], en_box=[88, 558, 1220, 182], marks=[]),
    dict(id="daw-19-rec", shot="arranger", box=[430, 55, 850, 110], marks=[]),

    # ── 第 20／21 堂：智慧編曲與創作 ──────────────────────────
    dict(id="daw-20-tabs", shot="ai", box=[210, 340, 1035, 175], marks=[]),
    dict(id="daw-20-analyze", shot="ai", box=[210, 385, 1035, 300], marks=[]),
    dict(id="daw-20-plan", shot="ai-arrange", box=[205, 340, 1045, 400], marks=[]),
    dict(id="daw-21-form", shot="ai-compose", box=[205, 330, 1045, 420], marks=[]),
    dict(id="daw-21-chords", shot="ai-compose", box=[205, 450, 1045, 330], marks=[]),
    dict(id="daw-21-melody", shot="ai-compose", box=[0, 170, 1400, 300], marks=[]),

    # ── 第 22–25 堂：效果器 ─────────────────────────────────
    dict(id="daw-22-slot", shot="overview", box=[0, 170, 200, 420], marks=[]),
    dict(id="daw-22-menu", shot="fx-menu", box=[360, 55, 760, 700], marks=[]),
    dict(id="daw-22-vis", shot="fx-comp", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-23-eq", shot="fx-eq", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-23-band", shot="fx-eq", box=[381, 65, 620, 330], marks=[]),
    dict(id="daw-24-comp", shot="fx-comp", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-24-mb", shot="fx-mbcomp", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-25-reverb", shot="fx-reverb", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-25-width", shot="fx-width", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-25-delay", shot="fx-delay", box=("sel", ".fx-panel", 0, 12), marks=[]),

    # ── 第 26／27 堂：混音台與自動化 ──────────────────────────
    dict(id="daw-26-mixer", shot="mixer", box=("sel", "#mixer", 0, 6), marks=[]),
    dict(id="daw-26-send", shot="mixer", box=[0, 500, 760, 320], marks=[]),
    dict(id="daw-27-auto", shot="automation", box=[190, 172, 900, 170], marks=[]),
    dict(id="daw-27-tip", shot="auto-height", box=[190, 172, 900, 190], marks=[]),

    # ── 第 28–30 堂：人聲 ───────────────────────────────────
    dict(id="daw-28-tune", shot="fx-tune", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-28-live", shot="fx-tune", box=[376, 372, 630, 206], marks=[]),
    dict(id="daw-29-editor", shot="note-editor", box=[205, 55, 840, 530], marks=[]),
    dict(id="daw-29-bar", shot="note-editor", box=[205, 85, 1040, 46], marks=[]),
    dict(id="daw-30-harm", shot="fx-harm", box=("sel", ".fx-panel", 0, 12), marks=[]),
    dict(id="daw-30-hq", shot="fx-harm", box=[376, 63, 630, 96], marks=[]),

    # ── 第 31／32 堂：呼吸聲與分離 ────────────────────────────
    dict(id="daw-31-menu", shot="track-menu-audio", box=[296, 478, 230, 230], marks=[]),
    dict(id="daw-31-auto", shot="breath", box=[404, 168, 566, 366], marks=[]),
    dict(id="daw-32-menu", shot="clip-menu", box=[560, 160, 620, 400], marks=[]),
    dict(id="daw-32-demucs", shot="demucs", box=[300, 80, 800, 500], marks=[]),

    # ── 第 33 堂：母帶與輸出 ─────────────────────────────────
    dict(id="daw-33-master", shot="master", box=("sel", "#masterPanel", 0, 6), marks=[]),
    dict(id="daw-33-album", shot="album", box=[120, 60, 1160, 720], marks=[]),
    dict(id="daw-33-export", shot="export", box=("sel", "#dlgExport", 0, 12), marks=[]),

    # ── 第 34／35 堂：影片、字幕與影像編輯 ────────────────────
    dict(id="daw-34-tracks", shot="visual", box=[190, 540, 900, 190], marks=[]),
    dict(id="daw-34-preview", shot="preview", box=[205, 500, 470, 320], marks=[]),
    dict(id="daw-35-filter", shot="vid-filter", box=[1090, 45, 300, 690], marks=[]),
    dict(id="daw-35-trans", shot="vid-trans", box=[1082, 40, 314, 706], marks=[]),
    dict(id="daw-35-export", shot="export", box=("sel", "#dlgExport", 0, 12), marks=[]),

    # ── 課程封面（每個檔案開頭那一張，整螢幕）────────────────
    dict(id="course-overview", shot="overview", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-chords", shot="chords0", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-arranger", shot="arranger", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-eq", shot="fx-eq", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-tune", shot="fx-tune", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-mixer", shot="mixer", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-master", shot="master", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-piano", shot="pianoroll", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-album", shot="album", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-sections", shot="sections", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-zy", shot="zy", box=[0, 0, 1400, 840], marks=[]),
    dict(id="course-video", shot="vid-edit", box=[0, 0, 1400, 840], marks=[]),
]


def load_meta(shot):
    p = RAW / (shot + ".json")
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def rect_of(meta, sel, i=0):
    v = meta.get(sel) or []
    if i >= len(v):
        raise SystemExit(f"量不到 {sel}[{i}]（先跑 capture.py）")
    return v[i]


def box_of(meta, spec):
    if isinstance(spec, (list, tuple)) and spec and isinstance(spec[0], str):
        _, sel, i, pad = spec
        x, y, w, h = rect_of(meta, sel, i)
        return [x - pad, y - pad, w + 2 * pad, h + 2 * pad]
    return list(spec)


def load_shot(name):
    p = RAW / (name + ".png")
    if not p.exists():
        raise SystemExit(f"缺 {p}（先跑 capture.py {name}）")
    im = Image.open(p).convert("RGB")
    # Chrome 的截圖是「視窗」大小，左上角才是視窗區
    return im.crop((0, 0, W * DPR, H * DPR))


def rounded(draw, box, r, outline, width):
    x, y, w, h = [int(round(v)) for v in box]
    r, width = int(round(r)), int(round(width))
    draw.rounded_rectangle([x, y, x + w, y + h], radius=r, outline=outline, width=width)


def badge(draw, x, y, text, f, r=17):
    draw.ellipse([x - r, y - r, x + r, y + r], fill=RED, outline=WHITE, width=2)
    tw = draw.textlength(text, font=f)
    draw.text((x - tw / 2, y - r * 0.82), text, font=f, fill=WHITE)


def arrow(draw, x1, y1, x2, y2, width=4):
    draw.line([x1, y1, x2, y2], fill=RED, width=width)
    ang = math.atan2(y2 - y1, x2 - x1)
    L_, Wd = 16, 9
    draw.polygon([
        (x2, y2),
        (x2 - L_ * math.cos(ang) + Wd * math.sin(ang), y2 - L_ * math.sin(ang) - Wd * math.cos(ang)),
        (x2 - L_ * math.cos(ang) - Wd * math.sin(ang), y2 - L_ * math.sin(ang) + Wd * math.cos(ang)),
    ], fill=RED)


def render(fig):
    meta = load_meta(fig["shot"])
    im = load_shot(fig["shot"])
    # en_box：英文介面常常多一行、卡片換行，高度跟中文版不一樣；有寫就用它
    bx, by, bw, bh = box_of(meta, (fig.get("en_box") if EN and fig.get("en_box") else fig["box"]))
    bx, by = max(0, bx), max(0, by)
    bw, bh = min(W - bx, bw), min(H - by, bh)
    crop = im.crop((bx * DPR, by * DPR, (bx + bw) * DPR, (by + bh) * DPR))

    def box_of_mark(spec):
        return box_of(meta, spec)

    # 聚光：先把整張壓暗，再把 focus 範圍貼回去
    spot = [box_of_mark(m[1]) for m in fig.get("marks", []) if m[0] in ("s", "S")]
    if spot:
        base = crop.copy()
        dark = Image.new("RGB", crop.size, (10, 8, 6))
        mask = Image.new("L", crop.size, 170)
        d0 = ImageDraw.Draw(mask)
        for x, y, w, h in spot:
            d0.rounded_rectangle([(x - bx) * DPR, (y - by) * DPR,
                                  (x - bx + w) * DPR, (y - by + h) * DPR],
                                 radius=8 * DPR, fill=0)
        crop = Image.composite(base, Image.blend(base, dark, 0.72), mask)

    d = ImageDraw.Draw(crop)
    f = font(16 * DPR)
    ft = font(12 * DPR)

    def px(v):
        return v * DPR

    for m in fig.get("marks", []):
        kind = m[0]
        if kind in ("r", "s", "R", "S"):
            x, y, w, h = box_of_mark(m[1])
            rounded(d, [px(x - bx), px(y - by), px(w), px(h)], px(7), RED,
                    max(2, int(px(1.6))))
        elif kind == "n":
            x, y, text = (m[1] if len(m) == 2 else m[1:])
            badge(d, px(x - bx), px(y - by), text, f)
        elif kind == "a":
            _, x1, y1, x2, y2 = m
            arrow(d, px(x1 - bx), px(y1 - by), px(x2 - bx), px(y2 - by), max(3, px(1.6)))
        elif kind == "t":
            x, y, text = (m[1] if len(m) == 2 else m[1:])
            tw = d.textlength(text, font=ft)
            d.rectangle([px(x - bx) - 6, px(y - by) - 4, px(x - bx) + tw + 6, px(y - by) + 20],
                        fill=RED)
            d.text((px(x - bx), px(y - by)), text, font=ft, fill=WHITE)
    return crop


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = sys.argv[1:]
    made = []
    for fig in FIGS:
        if wanted and fig["id"] not in wanted:
            continue
        try:
            im = render(fig)
        except SystemExit as e:
            print("  ! " + str(e))
            continue
        p = OUT / (fig["id"] + ".webp")
        im.save(p, quality=88, method=6)
        made.append((fig["id"], im.size, p.stat().st_size // 1024))
    for cid, size, kb in made:
        print(f"  {cid:18s} {size[0]}x{size[1]}  {kb} KB")

    cols, cw = 2, 700
    rows = (len(made) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cw, rows * 460), "#151515")
    for i, (cid, _, _) in enumerate(made):
        im = Image.open(OUT / (cid + ".webp"))
        im.thumbnail((cw - 12, 420))
        sheet.paste(im, ((i % cols) * cw + 6, (i // cols) * 460 + 6))
    sheet.save(RAW.parent / ("_figs-en.png" if EN else "_figs.png"))
    print(f"{len(made)} 張 → work/daw-shots/_figs{' -en' if EN else ''}.png")


if __name__ == "__main__":
    main()
