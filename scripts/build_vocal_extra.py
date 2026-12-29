#!/usr/bin/env python
"""Post-build script: generates portal homepage, vocal pages, and contact page.
Runs AFTER build_static_site.py to add/overwrite pages in the output directory."""
import json
import markdown
import os
import random
import posixpath
import re
import sys
from collections import Counter, defaultdict
from html import escape
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
CONTENT_DIR = BASE_DIR / "content"
OUTPUT_DIR = BASE_DIR / "outputs" / "world-instruments-static"


# 課程的章數與建議學習時數集中在 scripts/course_hours.py（唯一來源），
# 首頁、/learn/ 與各課程頁都從那裡算，才不會各講各的。
sys.path.insert(0, str(BASE_DIR / "scripts"))
import course_hours  # noqa: E402
import course_widgets as cw  # noqa: E402
import course_hero  # noqa: E402

SITE_BASE_PATH = os.environ.get("SITE_BASE_PATH", "").strip()


def normalize_base_path(value):
    if not value or value == "/":
        return ""
    value = value.strip("/")
    return f"/{value}"

SITE_BASE_PATH = normalize_base_path(SITE_BASE_PATH)


def site_url(path):
    path = f"/{path.lstrip('/')}"
    return f"{SITE_BASE_PATH}{path}" or "/"


def resolve_url(page_path, target):
    target = f"/{target.lstrip('/')}"
    if SITE_BASE_PATH:
        return f"{SITE_BASE_PATH}{target}"
    if page_path is None:
        return target
    page_dir = page_path.parent
    asset_path = OUTPUT_DIR / target.lstrip("/")
    url = os.path.relpath(asset_path, page_dir).replace("\\", "/")
    if target.endswith("/") and not url.endswith("/"):
        url += "/"
    if url == ".":
        return "./"
    return url


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def read_instruments():
    """Read instrument data from content/instruments/*.md frontmatter."""
    instruments = []
    for path in sorted((CONTENT_DIR / "instruments").glob("*.md")):
        text = path.read_text(encoding="utf-8")
        meta = {}
        if text.startswith("---\n"):
            parts = text.split("---", 2)
            if len(parts) >= 3:
                for line in parts[1].strip().split("\n"):
                    if ":" in line:
                        k, v = line.split(":", 1)
                        meta[k.strip()] = v.strip().strip('"')
        # 分類／零件／裝置頁（entry_type: reference）不計入樂器數，也不進首頁卡片；
        # 主建置程式已經排除，這裡先前漏掉，首頁因此把 10 個參考頁算進來（793 vs 783）。
        if meta.get("entry_type") == "reference":
            continue
        # v1.2 frontmatter renamed these fields (title→title_zh,
        # original_name→title_original, category→frontend_class,
        # country→region_culture). Reading only the old names left every
        # homepage card showing the raw slug and the category "其他".
        instruments.append({
            "slug": path.stem,
            "title": meta.get("title_zh") or meta.get("title") or path.stem,
            "original_name": meta.get("title_original") or meta.get("original_name") or "",
            "category": meta.get("frontend_class") or meta.get("category") or "其他",
            "subcategory": meta.get("subcategory", ""),
            "sound_class": meta.get("sound_hs", ""),
            "class_code": meta.get("class_code", ""),
            "country": meta.get("region_culture") or meta.get("country") or "",
            "era": meta.get("era", ""),
            "image": meta.get("image", ""),
            "is_popular": meta.get("is_popular", "").lower() == "true",
            "is_uncommon": meta.get("is_uncommon", "").lower() == "true",
        })
    return instruments


def markdown_to_html(md_text, strip_first_h1=True):
    """Convert lesson Markdown to HTML.

    Every lesson file starts with '# <course> 第 N 堂：<title>'. The page
    template renders that title in its own header, so keeping the H1 prints
    the title twice. Drop a leading H1 when the caller already shows it.
    """
    if strip_first_h1:
        md_text = re.sub(r"\A\s*#\s+.*\n+", "", md_text, count=1)
    # Drafts still carry image placeholders such as
    # ![alt](你的圖片連結_例如：https://example.com/x.jpg) — they render as
    # broken images pointing at example.com, so drop them until real art lands.
    md_text = re.sub(r"!\[[^\]]*\]\((?:你的圖片連結[^)]*|https?://(?:www\.)?example\.com/[^)]*)\)\s*\n?", "", md_text)
    # 課程的自我檢核表常寫成「- [ ] …」；Python-Markdown 不認得任務清單語法，
    # 會把 [ ] 原樣印在頁面上，這裡換成看得懂的核取方塊（中英文課程都走這支）。
    md_text = re.sub(r"(?m)^([ \t]*[-*+][ \t]+)(?:\\\[ \\\]|\[ \])(?=\s)", r"\1☐", md_text)
    md_text = re.sub(r"(?m)^([ \t]*[-*+][ \t]+)(?:\\\[[xX]\\\]|\[[xX]\])(?=\s)", r"\1☑", md_text)
    raw = markdown.markdown(md_text, extensions=["extra", "toc", "tables", "fenced_code", "nl2br"], output_format="html5")
    # 以前會把維基百科連結拆成純文字；現在課程的「延伸查證」要能點，保留連結。
    raw = autolink(raw)
    # 寬表格在手機上會撐破版面：包一層可橫向捲動的容器（CSS 見 assets/site.css）
    raw = re.sub(r'<table\b', '<div class="table-wrap"><table', raw)
    raw = re.sub(r'</table>', '</table></div>', raw)
    return raw


_URL_RE = re.compile(r'https?://[^\s<>"\'　-〿＀-￯]+')


def autolink(html):
    """把內文裡裸寫的網址（來源清單常見）變成可點的連結。

    只處理標籤以外的文字，且不在 <a>、<code>、<pre> 裡面；網址尾端的
    英文標點（句號、逗號、右括號）不算網址的一部分。
    """
    if "http" not in html:
        return html
    parts = re.split(r'(<[^>]+>)', html)
    inside = {"a": 0, "code": 0, "pre": 0}
    out = []
    for p in parts:
        if p.startswith("<") and p.endswith(">"):
            m = re.match(r'<(/?)\s*(a|code|pre)\b', p, re.IGNORECASE)
            if m:
                inside[m.group(2).lower()] += -1 if m.group(1) else 1
            out.append(p)
            continue
        if any(v > 0 for v in inside.values()) or "http" not in p:
            out.append(p)
            continue

        def repl(m):
            url = m.group(0)
            tail = ""
            while url and url[-1] in ".,;:!?)]":
                if url[-1] == ")" and url.count("(") >= url.count(")"):
                    break   # 網址本身帶括號（例如 Chord_diagram_(music)）不切
                tail = url[-1] + tail
                url = url[:-1]
            if not url or url in ("http://", "https://"):
                return m.group(0)
            return '<a href="%s" rel="noopener">%s</a>%s' % (url, url, tail)

        out.append(_URL_RE.sub(repl, p))
    return "".join(out)


def relativize(html, page_path):
    """把稿子裡的站內絕對連結（`/guitar/ch01/`）換成從這一頁出發的相對路徑。

    稿子寫成站內絕對路徑最不會出錯——同一個檔案不管被放到第幾層都對；
    但輸出時要換成相對路徑，`file://` 預覽與 `SITE_BASE_PATH` 才打得開。
    """
    if page_path is None:
        return html
    html = re.sub(r'href="/(?!/)([^"]*)"',
                  lambda m: 'href="%s"' % resolve_url(page_path, "/" + m.group(1)), html)
    # 圖片也一樣：英文頁多一層 /en/，寫死 ../../ 會指到錯的地方
    return re.sub(r'src="/(?!/)([^"]*)"',
                  lambda m: 'src="%s"' % resolve_url(page_path, "/" + m.group(1)), html)


CHORD_QUAL = {"": [0, 4, 7], "maj": [0, 4, 7], "m": [0, 3, 7], "min": [0, 3, 7],
              "dim": [0, 3, 6], "aug": [0, 4, 8], "7": [0, 4, 7, 10], "maj7": [0, 4, 7, 11],
              "m7": [0, 3, 7, 10], "sus2": [0, 2, 7], "sus4": [0, 5, 7], "add9": [0, 4, 7, 14]}
CHORD_TEXT = re.compile(r'(<text\b[^>]*)>([A-G][♯♭]?)(maj7|m7|maj|min|dim|aug|sus2|sus4|add9|m|7)?(</text>)')
NOTE_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
# 只有「和弦圖」才把單字母（C、F、G）當和弦；六線譜上的 A C E G 是弦名
CHORD_FIG_HINT = ("chord", "seventh", "progression", "barre", "compare", "degrees",
                  "ch5", "ch7", "ch9", "study")


def annotate_chords(svg, name):
    """把和弦名（C、Am、Fmaj7…）標成可點的和弦。

    有品質後綴的（Am、G7）一律標；只有單字母的，只在和弦圖裡標，
    免得把六線譜的弦名 A C E G 當成和弦。
    """
    plain_ok = any(h in name for h in CHORD_FIG_HINT)

    def repl(m):
        head, root, qual, tail = m.group(1), m.group(2), m.group(3) or "", m.group(4)
        if not qual and not plain_ok:
            return m.group(0)
        pc = NOTE_PC[root[0]]
        for ch in root[1:]:
            pc += 1 if ch == "♯" else -1
        base = 60 + pc % 12
        notes = [base + s for s in CHORD_QUAL[qual]]
        return '%s class="cw-hit" data-chord="%s">%s%s%s' % (
            head, ",".join(map(str, notes)), root, qual, tail)

    return CHORD_TEXT.sub(repl, svg)


def scope_svg_styles(svg):
    """行內 SVG 的 <style> 是整頁生效的：`text{font-family:…}` 會改掉整頁字體。

    換成行內圖時，把每一條選擇器都加上 .cw-fig 前綴，只影響這張圖裡面。
    """
    def repl(m):
        out = []
        for rule in re.split(r"(?<=})", m.group(1)):
            if not rule.strip():
                continue
            sel, sep, body = rule.partition("{")
            if not sep:
                continue
            out.append(", ".join(".cw-fig " + s.strip() for s in sel.split(",")) + "{" + body)
        return "<style>" + "".join(out) + "</style>"

    return re.sub(r"<style>(.*?)</style>", repl, svg, flags=re.S)


# 點得下去的解剖圖：標籤 → (聲音預設, 一句說明)
HOTSPOTS = {
    "breathing-apparatus.svg": {
        "肺": ("lungs", "空氣進到肺裡；肺自己不會動，是橫膈膜把它拉開的。"),
        "橫膈膜": ("diaphragm", "橫膈膜往下降，胸腔變大，空氣才進得來。"),
        "肋骨": ("ribs", "肋骨外擴，胸腔前後左右一起變大。"),
    },
    "ex/diaphragm.svg": {
        "用肩膀吸": ("shallow", "肩膀代償的吸氣：氣淺、脖子緊、聲音容易抖。"),
        "用下腹（橫膈膜）": ("supported", "下腹外擴、肩膀不動——這是支撐的聲音。"),
    },
    "closure-grades.svg": {
        "氣聲（D）": ("breathy", "兩片分開、氣一直漏：沙沙的，唱不久。"),
        "正常嗓音（B）": ("modal", "輕輕靠攏：乾淨、省力，這才是日常唱歌的位置。"),
        "閉合（A）": ("closed", "完全閉上準備發聲；擋得住氣，但不要用力夾。"),
    },
    "ex/glottis-closed.svg": {
        "完全閉合（圖例 A）": ("closed", "閉合是發聲的起點，不是用力夾。"),
    },
    "ex/glottis-breathy.svg": {
        "氣聲（圖例 D）": ("breathy", "氣聲：氣漏掉、音色沙，是效果不是基準。"),
    },
    "ex/vowel.svg": {
        "i": ("vowel_i", "i：舌位高、前，F1 低、F2 高。"),
        "e": ("vowel_e", "e：比 i 再開一點。"),
        "a": ("vowel_a", "a：口張最大，F1 最高。"),
        "o": ("vowel_o", "o：圓唇、舌位後退。"),
        "u": ("vowel_u", "u：舌位最高、最後，F2 最低。"),
    },
}
# 英文版圖的檔名與標籤都不一樣（assets/vocal/en/），另外一張表
HOTSPOTS_EN = {
    "breathing-apparatus.svg": {
        "lungs": ("lungs", "Air ends in the lungs; the diaphragm is what pulls them open."),
        "diaphragm": ("diaphragm", "The diaphragm drops, the chest grows, air comes in."),
        "ribs": ("ribs", "Ribs expand to the sides and back as well."),
    },
    "diaphragm-support.svg": {
        "Inhale: lower belly spreads": ("supported", "Lower belly spreads, shoulders still — that is support."),
        "ribs open to the sides and back": ("ribs", "The ribs widen; the chest grows all the way round."),
    },
    "closure-grades.svg": {
        "breathy (D)": ("breathy", "Folds apart, air leaking: sandy and tiring."),
        "normal voice (B)": ("modal", "Gently together: clean and efficient."),
        "closed (A)": ("closed", "Fully shut, ready to sound — do not squeeze."),
    },
    "folds-open-closed.svg": {
        "Inhale: open": ("breathy", "Open on inhale so air can pass."),
        "Sing: together": ("modal", "Together on phonation to hold the air back."),
    },
    "false-folds.svg": {
        "vocal folds": ("modal", "These are the ones that sing."),
        "false folds": ("fry", "Squeeze these and the true folds cannot move."),
    },
    "breath-noise.svg": {
        "Clean voice: clear harmonics": ("modal", "Closed folds: the harmonics stand out."),
    },
    "vowel-formants.svg": {
        "i": ("vowel_i", "i: tongue high and front."),
        "e": ("vowel_e", "e: a little more open than i."),
        "a": ("vowel_a", "a: mouth widest, F1 highest."),
        "o": ("vowel_o", "o: rounded lips, tongue back."),
        "u": ("vowel_u", "u: tongue high and back, F2 lowest."),
    },
}
HOTSPOT_TEXT = re.compile(r'(<text\b[^>]*)>([^<]+)(</text>)')


def annotate_hotspots(svg, name):
    """把解剖圖上的器官／狀況標籤變成可點的 hotspot（點下去會亮並播放聲音）。

    中文圖與英文圖檔名、標籤都不同，這裡一張一張試：哪張表真的換到東西就回傳。
    """
    def apply(text, table):
        def repl(m):
            head, label, tail = m.group(1), m.group(2).strip(), m.group(3)
            if label not in table:
                return m.group(0)
            sound, say = table[label]
            return '%s class="cw-hit cw-hot" data-hotspot="%s" data-say="%s"%s %s%s' % (
                head, sound, say.replace('"', "&quot;"), ">", label, tail)
        return HOTSPOT_TEXT.sub(repl, text)

    for table in (HOTSPOTS.get(name), HOTSPOTS.get("ex/" + name), HOTSPOTS_EN.get(name)):
        if not table:
            continue
        out = apply(svg, table)
        if out != svg:
            return out
    return svg


def fix_svg_links(svg, svg_path, page_path):
    """SVG 裡用相對路徑連的圖片（<image xlink:href="../...">）換成從這一頁算的路徑。

    圖還是 <img> 時，裡面的相對路徑是相對 SVG 檔；換成行內就變成相對「頁面」，
    解剖圖這種引用底圖的圖就會 404。
    """
    base = "/" + svg_path.relative_to(OUTPUT_DIR).as_posix().rsplit("/", 1)[0] + "/"

    def repl(m):
        attr, val = m.group(1), m.group(2)
        if val.startswith(("data:", "http", "#", "/")):
            return m.group(0)
        target = posixpath.normpath(posixpath.join(base, val))
        if not (OUTPUT_DIR / target.lstrip("/")).exists():
            # 英文圖被複製到 assets/vocal/en/，但它們引用的底圖仍在 assets/vocal/
            fixed = target.replace("/en/", "/", 1)
            if (OUTPUT_DIR / fixed.lstrip("/")).exists():
                target = fixed
        # 用站內絕對路徑：/hans/ 與 /en/ 的副本不必各自重算相對層數
        return '%s="%s"' % (attr, target)

    return re.sub(r'(xlink:href|href)="([^"]+)"', repl, svg)


def inline_figures(html, page_path):
    """把「可以點」的示意圖從 <img> 換成行內 <svg>。

    <img> 裡的 SVG 是另一個文件，點了也聽不到；只有含 data-midi／data-chord
    （由 make_theory_figures.py 標好）的圖才換，其餘維持 <img> 不變。
    """
    if page_path is None:
        return html

    def repl(m):
        tag = m.group(0)
        src = re.search(r'src="([^"]+)"', tag)
        if not src or not src.group(1).endswith(".svg") or src.group(1).startswith("http"):
            return tag
        url = src.group(1)
        if url.startswith("/"):
            path = (OUTPUT_DIR / url.lstrip("/")).resolve()      # 稿子寫站內絕對路徑
        else:
            path = (page_path.parent / url).resolve()            # 相對路徑（英文稿多半是這種）
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            return tag
        name = url.rsplit("/", 1)[-1]
        if "cw-hit" not in text:
            # 解剖圖標籤（肺、橫膈膜、聲帶狀態）→ 可點的 hotspot
            text = annotate_hotspots(text, name)
        if "cw-hit" not in text:
            # 和弦圖沒有樂理圖的標記，這裡即時補上（C、Am、Fmaj7 點下去聽和弦）
            text = annotate_chords(text, name)
            if 'data-chord=' not in text and 'data-hotspot=' not in text:
                return tag
        svg = text.strip()
        if svg.startswith("<?xml"):
            svg = svg.split("?>", 1)[1].strip()
        svg = scope_svg_styles(svg)
        svg = fix_svg_links(svg, path, page_path)
        return svg.replace("<svg ", '<svg class="cw-fig" ', 1)

    return re.sub(r"<img\b[^>]*>", repl, html)



# ── 英文版的外殼 ────────────────────────────────────────────────
# 英文頁先落地成 /en/<course>/…，導覽列只有英文確實存在的入口，其餘先連到中文頁
# （工具與百科都還是中文），並在右上角放一個語言切換。
EN_NAV = [("/en/", "Courses"), ("/instruments/", "Instruments"),
          ("/en/ensembles/", "Ensembles"), ("/en/tools/", "Tools"), ("/en/about/", "About")]


def _lang_switch(page_path, lang):
    """回中文／去英文的對應頁。英文頁在 /en/x/y/，中文對應就是 /x/y/。"""
    here = str(page_path or "").replace("\\", "/")
    if lang == "en":
        # /en/tools/fretboard/index.html → /tools/fretboard/（英文頁的中文對應）
        i = here.find("/en/")
        back = here[i + 3:] if i != -1 else ""
        back = "/" + (back.split("index.html")[0] or "")
        # 中文對應頁不存在就回首頁：DAW 課程英文在 /en/dawcourse/、中文在
        # /tools/daw/learn/，把 /en 去掉會連到一個不存在的 /dawcourse/
        if not (OUTPUT_DIR / back.strip("/") / "index.html").exists() and back != "/":
            back = "/"
        return resolve_url(page_path, back), "中文"
    # 中文頁 → 英文（只做課程，其他頁先回首頁）
    return resolve_url(page_path, "/en/"), "English"


EN_ENSEMBLE_CLASSES = [
    ("B1", "Regional traditional ensembles"), ("B2", "Folk bands"),
    ("B3", "Drumming and festival ensembles"), ("B4", "Classical and large ensembles"),
    ("B5", "Modern national orchestras"), ("B6", "Jazz and pop line-ups"),
    ("B7", "Hybrid and crossover ensembles"),
]
EN_COURSES = [
    ("/en/vocal/", "🎤", "Voice and Singing"),
    ("/en/digitalmusic/", "🎧", "Recording and Mixing"),
    ("/en/theory/", "🎼", "Music Theory"),
    ("/en/songwriting/", "✍️", "Songwriting for Pop Songs"),
    ("/en/mandolin/", "🎻", "Mandolin"),
    ("/en/guitar/", "🎸", "Pop Guitar for Singers"),
    ("/en/ukulele/", "🎶", "Ukulele: Strumming and Fingerstyle"),
    ("/en/dawcourse/", "🎛", "Producing in a DAW"),
]
EN_JOURNEY_SOON = [
    ("I", "Breath leaves the body"),
    ("II", "Strings in the arms and in the earth"),
    ("III", "Strings drawn across the sky"),
    ("IV", "Faint light from the earth's core and from the hand"),
    ("V", "The rhythm of cities and stardust"),
    ("VI", "Keys open a room, many voices reach the square"),
]
EN_TOOLS = [
    ("/en/tools/fretboard/", "🎸 Fretboard and chords"),
    ("/en/chord-detection/", "🎼 Chord detection"),
    ("/en/tools/tuner/", "🎯 Tuner and metronome"),
    ("/en/tools/lrc/", "📝 AI lyric recognition"),
    ("/en/tools/daw/", "🎛 Zhiyin AI online DAW"),
    ("/en/tools/create/", "🎵 Zhiyin AI music creation"),
    ("/en/tools/dubbing/", "🎙️ Zhiyin AI dubbing and editing"),
]


def _en_dropdown(page_path, title, href, items, soon=()):
    """英文導覽列的一個下拉選單：跟中文版同一個結構。

    `soon` 是還沒建置的條目（中文版用 `.nav-soon` 標「建置中」），只列出來、
    不做成連結。
    """
    if not items and not soon:
        return ""

    def link(u, label):
        # 「隨選樂器」是在這一頁按一下換一顆，不是連到別的頁面
        if u == "#random":
            return '<a href="#" id="random-nav-link" class="random-link">%s</a>' % label
        return '<a href="%s">%s</a>' % (resolve_url(page_path, u), label)

    links = "".join(link(u, label) for u, label in items)
    links += "".join(
        '<span class="nav-soon">Journey %s | %s'
        '<span class="nav-soon-tag">In development</span></span>' % (num, escape(name))
        for num, name in soon)
    return (f'      <div class="nav-dropdown">\n'
            f'        <a href="{resolve_url(page_path, href)}" class="dropdown-trigger">{title}</a>\n'
            f'        <div class="dropdown-menu">\n          {links}\n        </div>\n'
            f'      </div>')


def site_header_en(page_path):
    """英文頁的導覽列：跟中文版同一個外框（下拉選單、語言選單、色調按鈕）。"""
    bss = _bss()
    instruments = _en_dropdown(page_path, "Instruments", "/en/instruments/", [
        ("/en/categories/", "Categories"),
        ("#random", "Random instrument"),
        ("/en/countries/", "Countries & regions"),
        ("/en/map/", "Map"),
    ])
    ensembles = _en_dropdown(page_path, "Ensembles", "/en/ensembles/", [
        ("/en/ensembles/%s/" % code, "%s %s" % (code, name))
        for code, name in EN_ENSEMBLE_CLASSES
    ])
    courses = _en_dropdown(page_path, "Courses", "/en/learn/", [
        ("/en/learn/", "All courses"),
    ] + [(u, "%s %s" % (icon, name)) for u, icon, name in EN_COURSES])
    tools = _en_dropdown(page_path, "Tools", "/en/tools/", EN_TOOLS)
    news = '      <a href="%s">Music News</a>' % resolve_url(page_path, "/en/news/")
    journey = _en_dropdown(page_path, "Sound Journey", "/en/sound-journey/", [
        ("/en/sound-journey/", "The gateway"),
    ], soon=EN_JOURNEY_SOON)
    about = _en_dropdown(page_path, "About", "/en/about/", [
        ("/en/about/", "About World Sound"),
        ("/en/about/author/", "Author"),
        ("/en/about/works/", "Discography"),
        ("/en/recruit/", "Join us"),
        ("/en/contact/", "Contact"),
    ])
    return f"""  <header class="site-header">
    <a class="brand" href="{resolve_url(page_path, '/en/')}"><img class="brand-mark" src="{resolve_url(page_path, '/assets/brand/logo.png')}" alt="" width="34" height="34"><span class="brand-text">World Sound</span></a>
    <nav>
{instruments}
{ensembles}
{courses}
{tools}
{news}
{journey}
{about}
      {bss.lang_selector(page_path, "en")}
    </nav>
    <button id="theme-toggle" class="theme-toggle" aria-label="Switch theme">🎋</button>
  </header>
  <div class="site-banner" role="img" aria-label="World Sound — a guitar, a mandolin, a piano and a microphone in a wooden studio"></div>"""


def site_footer_en(page_path):
    return f"""  <footer class="site-footer">
    <div class="footer-inner">
      <span>World Sound — world instruments, music courses, and a browser DAW</span>
      <span class="footer-links"><a href="{resolve_url(page_path, '/en/instruments/')}">Instruments</a> · <a href="{resolve_url(page_path, '/en/learn/')}">Courses</a> · <a href="{resolve_url(page_path, '/en/tools/')}">Tools</a> · <a href="{resolve_url(page_path, '/en/about/')}">About</a> · <a href="{resolve_url(page_path, '/en/contact/')}">Contact</a></span>
      <span>By <a href="https://www.youtube.com/@NextDoorSoundWeavers/" target="_blank" rel="noopener">Next Door Sound Weavers</a></span>
    </div>
  </footer>"""


def page(title, body, page_path=None, extra_head="", meta_description="", og_image="", lang="zh"):
    desc = meta_description or ("World Sound by Next Door Sound Weavers: an encyclopedia of world instruments, "
                                 "plus courses in singing, recording, music theory and songwriting, and browser-based music tools."
                                 if lang == "en" else
                                 "世界聲音 by 隔壁織音人：世界樂器百科、人聲與歌唱教學、錄音後製與樂理課程，以及在瀏覽器直接使用的音樂工具——指版和弦圖、織音AI自動轉譜、LRC 歌詞工作室與線上編曲軟體。")
    csp = ("default-src 'self'; img-src 'self' https: data:; "
           "style-src 'self' 'unsafe-inline'; "
           "script-src 'self' 'unsafe-inline'; "
           "connect-src 'self'; worker-src 'self' blob:; frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com; "
           "base-uri 'self'; form-action 'self'; object-src 'none'")
    canonical = _bss().canonical_for(page_path)
    og_img = og_image or "https://soundweavers-music.github.io/assets/brand/banner.webp"
    # 英文頁的品牌名與收尾字樣；中文頁維持原名
    brand = "World Sound" if lang == "en" else "世界聲音"
    title_suffix = " · World Sound" if lang == "en" else "｜世界聲音"
    keywords = ("world instruments, instrument encyclopedia, music theory, ear training, "
                "songwriting, mixing, guitar, ukulele, browser music tools") if lang == "en" else \
               ("隔壁織音人,世界聲音,世界樂器,樂器百科,音樂教學,線上編曲,編曲軟體,"
                "織音AI自動轉譜,和弦圖,歌唱教學,錄音後製,吉他教學,基礎樂理")
    jsonld = f'''{{
  "@context": "https://schema.org",
  "@type": "WebSite",
  "name": "{brand}",
  "alternateName": "World Sound Encyclopedia",
  "url": "https://soundweavers-music.github.io/",
  "description": "{escape(desc)}",
  "author": {{
    "@type": "Person",
    "name": "{'Next Door Sound Weavers' if lang == 'en' else '隔壁織音人'}",
    "url": "https://www.youtube.com/@NextDoorSoundWeavers/"
  }},
  "potentialAction": {{
    "@type": "SearchAction",
    "target": {{
      "@type": "EntryPoint",
      "urlTemplate": "https://soundweavers-music.github.io/?q={{search_term_string}}"
    }},
    "query-input": "required name=search_term_string"
  }},
  "sameAs": [
    "https://www.youtube.com/@NextDoorSoundWeavers/"
  ]
}}'''
    html_lang = "en" if lang == "en" else "zh-Hant"
    site_domain = "https://soundweavers-music.github.io"
    if lang == "en":
        en_path = canonical.split(site_domain)[-1] or "/"
        zh_path = en_path[3:] if en_path.startswith("/en") else en_path
        # hreflang 的中文對應要真的存在：DAW 課程英文在 /en/dawcourse/、中文在
        # /tools/daw/learn/，直接去掉 /en 會指向一個不存在的頁面（連結檢查會抓到）
        zh_dir = OUTPUT_DIR / zh_path.strip("/")
        has_zh = (zh_dir / "index.html").exists()
        hreflang = f'<link rel="alternate" hreflang="en" href="{site_domain}{en_path}">\n'
        if has_zh:
            hreflang += (f'  <link rel="alternate" hreflang="zh-Hant" '
                         f'href="{site_domain}{zh_path or "/"}">')
    else:
        hreflang = ""
    _dm_head = '<script>!function(){try{var t=localStorage.getItem("theme");if(t)document.documentElement.setAttribute("data-theme",t);else document.documentElement.setAttribute("data-theme","nextdoor")}catch(e){}}()</script>'
    _dm_foot = '<script>(function(){var t=document.getElementById("theme-toggle"),d=document.documentElement;var I={nextdoor:"🎋",light:"🌤",dark:"🌙"};function s(m){d.setAttribute("data-theme",m);if(t)t.textContent=I[m]||"🎋";try{localStorage.setItem("theme",m)}catch(e){}}var v=(localStorage.getItem("theme")||"nextdoor");s(v);if(t)t.addEventListener("click",function(){var c=d.getAttribute("data-theme");s(c==="nextdoor"?"light":c==="light"?"dark":"nextdoor")});})();</script>'
    return f"""<!doctype html>
<html lang="{html_lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="{escape(desc)}">
  <meta name="keywords" content="{keywords}">
  <meta property="og:title" content="{escape(title) if ("|" in title or "｜" in title) else escape(title) + title_suffix}">
  <meta property="og:description" content="{escape(desc)}">
  <meta property="og:image" content="{og_img}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="{canonical}">
  <link rel="canonical" href="{canonical}">
  <meta http-equiv="Content-Security-Policy" content="{csp}">
  <meta name="google-site-verification" content="AzedQ-PxUmSW7_0jyEHmHCKgN2nIK0Bio5d6LCsJTtE">
  <title>{escape(title) if ("|" in title or "｜" in title or lang == "en") else escape(title) + "｜世界聲音"}</title>

  {hreflang}
  {_dm_head}
  <link rel="icon" href="{resolve_url(page_path, '/assets/brand/favicon.png')}" type="image/png">
  <link rel="apple-touch-icon" href="{resolve_url(page_path, '/assets/brand/logo.png')}">
  <link rel="stylesheet" href="{resolve_url(page_path, '/assets/site.css')}">
  <link rel="stylesheet" href="{resolve_url(page_path, '/assets/site-refresh.css')}">
  <script type="application/ld+json">{jsonld}</script>
  <link rel="stylesheet" href="{resolve_url(page_path, '/assets/courses/cw.css')}">
  <script src="{resolve_url(page_path, '/assets/courses/cw.js')}" defer></script>
  <script src="{resolve_url(page_path, '/assets/courses/cw-fig.js')}" defer></script>
  {extra_head}
</head>
<body>
{site_header_en(page_path) if lang == "en" else _bss().site_header(page_path)}
  {body}
{site_footer_en(page_path) if lang == "en" else _bss().site_footer(page_path)}
  <button id="back-top" class="back-top" aria-label="{"Back to top" if lang == "en" else "回頂部"}">↑</button>
  <script src="{resolve_url(page_path, '/assets/search.js')}"></script>
  <script src="{resolve_url(page_path, '/assets/random-instrument.js')}"></script>
  {_dm_foot}
</body>
</html>"""


def card(instrument, page_path=None):
    img = instrument.get("image", "")
    img_html = f'<img class="card-thumb" src="{img}" alt="" loading="lazy" onerror="this.style.display=\'none\'">' if img else '<div class="card-thumb card-thumb--empty" aria-hidden="true">♩</div>'
    return f"""<a class="instrument-card" href="{resolve_url(page_path, '/instruments/' + instrument['slug'] + '/')}">
      {img_html}
      <div class="card-body">
        <span class="card-cat">{escape(instrument['category'])}</span>
        <strong class="card-title">{escape(instrument['title'])}</strong>
        {f'<span class="card-orig">{escape(instrument["original_name"])}</span>' if instrument.get("original_name") and instrument["original_name"] != instrument["title"] else ""}
        <span class="card-meta">{escape(instrument['country'])}</span>
      </div>
    </a>"""


def _bss():
    """build_static_site owns the one header/nav/footer template."""
    here = str(Path(__file__).resolve().parent)
    if here not in sys.path:
        sys.path.insert(0, here)
    import importlib
    return importlib.import_module("build_static_site")


def _sync_nav(instruments):
    """Import the nav generator and subcategory data from build_static_site.

    build_vocal_extra.read_instruments() keeps only the legacy keys
    (title/original_name/category…), so the class_code + subcategory needed for
    the nav have to come from build_static_site's own reader.
    """
    global _nav_class_links
    here = str(Path(__file__).resolve().parent)
    if here not in sys.path:
        sys.path.insert(0, here)
    import importlib
    _bss = importlib.import_module("build_static_site")
    full = _bss.read_instruments()
    _bss.set_nav_subcategories(full)
    _nav_class_links = _bss.nav_class_links


_nav_class_links = None


def nav_links(page_path, code):
    """Render the nav subcategory block, or '' before _sync_nav() ran."""
    if _nav_class_links is None:
        return ""
    return _nav_class_links(page_path, code)


def build_portal_homepage(instruments):
    print("Building portal homepage...")
    index_path = OUTPUT_DIR / "index.html"

    # Featured instruments. Exclude entries that are not a single instrument
    # (a composition, a material category, a traditional-music umbrella) and
    # the A9 holding pen — they read badly as "latest instruments".
    NOT_AN_INSTRUMENT = {"A9", "待確認", "待分類／偵錯暫存"}

    def showcaseable(item):
        return (item.get("class_code") not in NOT_AN_INSTRUMENT
                and item.get("category") not in NOT_AN_INSTRUMENT
                and item.get("subcategory") not in NOT_AN_INSTRUMENT)

    by_cat = defaultdict(list)
    for item in instruments:
        if showcaseable(item):
            by_cat[item["category"]].append(item)
    featured = []
    rng = random.Random(42)
    for cat_items in sorted(by_cat.items()):
        with_img = [i for i in cat_items[1] if i.get("image")]
        pool = with_img if with_img else cat_items[1]
        shuffled = list(pool)
        rng.shuffle(shuffled)
        featured.extend(shuffled[:2])
    rng.shuffle(featured)
    sample_cards = "\n".join(card(item, index_path) for item in featured[:8])
    course_total = course_hours.totals()
    course_count = len(course_hours.all_courses())
    guitar_ch = course_hours.course_stats("guitar")[0]
    ukulele_ch = course_hours.course_stats("ukulele")[0]
    songwriting_ch = course_hours.course_stats("songwriting")[0]
    digitalmusic_ch = course_hours.course_stats("digitalmusic")[0]
    vocal_ch = course_hours.course_stats("vocal")[0]
    theory_ch = course_hours.course_stats("theory")[0]
    mandolin_ch = course_hours.course_stats("mandolin")[0]
    dawcourse_ch = len(list((BASE_DIR / "content" / "dawcourse").glob("*.md")))

    body = f"""<main>
  <section class="portal-hero hero-banner">
    <div class="hero-scene" role="img" aria-label="木質房間裡，一把吉他、一把曼陀林、一台鋼琴與麥克風"></div>
    <div class="hero-inner">
    <p class="hero-eyebrow">世界樂器・人聲・樂理・錄音・詞曲・吉他・烏克麗麗・曼陀林・線上編曲</p>
    <h1>世界聲音</h1>
    <p class="hero-sub">循著聲音，走進不同文化的現場——從世界樂器到人聲、詞曲、彈唱與線上編曲。</p>
    <form class="hero-search" action="{resolve_url(index_path, '/instruments/')}" method="get" role="search">
      <input type="search" name="q" placeholder="搜尋樂器、國家、分類…　例：尺八、甘美朗、非洲" aria-label="搜尋樂器">
      <button type="submit" aria-label="搜尋">搜尋</button>
    </form>
    <p class="hero-stats"><span><strong>{len(instruments)}</strong> 件樂器</span><span><strong>{course_count}</strong> 套學習課程・共 <strong>{course_total[0]}</strong> 章</span><span>全部讀完約 <strong>{course_total[1]:g}</strong> 小時</span></p>
    </div>
  </section>

  <p class="portal-intro">從數千年的古老樂器到當代的人聲、詞曲、吉他、烏克麗麗、曼陀林與線上編曲——這是一幅連結聲音、文化與創作靈感的知識地圖。</p>

  <div class="portal-grid">
    <a class="portal-card card-instruments" href="{resolve_url(index_path, '/instruments/')}">
      <div class="card-icon">🌍</div>
      <div class="card-label">世界樂器</div>
      <div class="card-desc">探索來自世界各地的傳統與現代樂器，從分類、地域分布到聲音特質，系統認識人類音樂文化的多元面貌。</div>
      <span class="card-badge badge-ready">已上線 {len(instruments)} 件</span>
    </a>
    <a class="portal-card card-digitalmusic" href="{resolve_url(index_path, '/digitalmusic/')}">
	      <div class="card-icon">🎛</div>
	      <div class="card-label">錄音後製</div>
	      <div class="card-desc">從宅錄建置到專業混音母帶的系統化課程</div>
	      <span class="card-badge badge-ready">已上線 {digitalmusic_ch} 堂</span>
	    </a>

	    <a class="portal-card card-vocal" href="{resolve_url(index_path, '/vocal/')}">
      <div class="card-icon">🎤</div>
      <div class="card-label">人聲與歌唱</div>
      <div class="card-desc">從初階發聲啟蒙到進階混聲技術，系統化的流行歌唱教學，搭配研究專欄深入探討聲學與製作觀點。</div>
      <span class="card-badge badge-ready">已上線 {vocal_ch} 章</span>
    </a>
    <a class="portal-card card-theory" href="{resolve_url(index_path, '/theory/')}">
      <div class="card-icon">🎼</div>
      <div class="card-label">音樂理論</div>
      <div class="card-desc">聲音物理、五線譜、節奏、音程、音階、和弦與和聲、旋律曲式到樂器合奏，八個階段四十章，把樂理從聽覺一路教到能自己寫和弦進行。</div>
      <span class="card-badge badge-ready">已上線 {theory_ch} 章</span>
    </a>
    <a class="portal-card card-mandolin" href="{resolve_url(index_path, '/mandolin/')}">
      <div class="card-icon">🪕</div>
      <div class="card-label">曼陀林專區</div>
      <div class="card-desc">{mandolin_ch} 章完整知識庫：從八根弦與五度調弦，到製琴、顫音技法、各地琴型與專輯導聆。全書經多來源查證並改寫為易讀版本。</div>
      <span class="card-badge badge-ready">已上線 {mandolin_ch} 章</span>
    </a>
    <a class="portal-card card-guitar" href="{resolve_url(index_path, '/guitar/')}">
      <div class="card-icon">🎸</div>
      <div class="card-label">流行吉他彈唱指南</div>
      <div class="card-desc">{guitar_ch} 章：從挑琴、調音、基礎和弦到自彈自唱，逐步建立流行吉他伴奏與彈唱能力。</div>
      <span class="card-badge badge-ready">已上線 {guitar_ch} 章</span>
    </a>
    <a class="portal-card card-ukulele" href="{resolve_url(index_path, '/ukulele/')}">
      <div class="card-icon">🎶</div>
      <div class="card-label">烏克麗麗流行彈唱與演奏</div>
      <div class="card-desc">{ukulele_ch} 章：從基礎和弦、節奏刷奏到指法演奏，適合入門與進階練習。</div>
      <span class="card-badge badge-ready">已上線 {ukulele_ch} 章</span>
    </a>
    <a class="portal-card card-songwriting" href="{resolve_url(index_path, '/songwriting/')}">
      <div class="card-icon">✍️</div>
      <div class="card-label">流行歌曲詞曲創作</div>
      <div class="card-desc">{songwriting_ch} 堂課：從旋律、歌詞、和弦進行到 Demo 製作，帶你完成一首自己的歌。</div>
      <span class="card-badge badge-ready">已上線 {songwriting_ch} 堂</span>
    </a>
    <a class="portal-card card-dawcourse" href="{resolve_url(index_path, '/tools/daw/learn/')}">
      <div class="card-icon">🎛️</div>
      <div class="card-label">線上編曲製作（DAW）</div>
      <div class="card-desc">{dawcourse_ch} 堂操作課：從介面、MIDI、音色到混音與輸出，邊做邊學完成作品。</div>
      <span class="card-badge badge-ready">已上線 {dawcourse_ch} 堂</span>
    </a>
    <a class="portal-card card-about" href="{resolve_url(index_path, '/about/')}">
      <div class="card-icon">ℹ️</div>
      <div class="card-label">關於</div>
      <div class="card-desc">了解這個網站的創建理念、作者與服務項目，以及我們正在進行的計畫。</div>
      <span class="card-badge badge-info">了解更多</span>
    </a>
    <a class="portal-card card-recruit" href="{resolve_url(index_path, '/recruit/')}">
      <div class="card-icon">🤝</div>
      <div class="card-label">招募夥伴</div>
      <div class="card-desc">我們正在尋找音樂詞曲創作與人聲配唱夥伴，一起完成原創作品與合作企劃。</div>
      <span class="card-badge badge-new">招募中</span>
    </a>
    <a class="portal-card card-contact" href="{resolve_url(index_path, '/contact/')}">
      <div class="card-icon">✉️</div>
      <div class="card-label">聯絡我們</div>
      <div class="card-desc">有任何建議、發現資料錯誤、或想推薦更多內容？歡迎透過 Email 告訴我們。</div>
      <span class="card-badge badge-info">與我們聯絡</span>
    </a>
    <a class="portal-card card-tools" href="{resolve_url(index_path, '/tools/fretboard/')}" style="border-color:var(--accent);">
      <div class="card-icon">🎸</div>
      <div class="card-label">指版與和弦圖工具</div>
      <div class="card-desc">瀏覽常見彈撥樂器的調弦法、常用和弦圖表與指法建議、各調性順階和弦與指版音位圖。支援吉他、烏克麗麗、班卓琴、琵琶、中阮等 19 種樂器。</div>
      <span class="card-badge badge-info">免費使用</span>
    </a>
    <a class="portal-card card-tools" href="{resolve_url(index_path, '/tools/lrc/')}" style="border-color:var(--accent);">
      <div class="card-icon">📝</div>
      <div class="card-label">織音AI歌詞自動辨識</div>
      <div class="card-desc">沒有歌詞也能用：AI 直接聽出歌詞與時間，再邊聽邊微調；也能貼上歌詞自動對齊，輸出 .lrc 或 .srt。</div>
      <span class="card-badge badge-info">免費使用</span>
    </a>
    <a class="portal-card card-tools" href="{resolve_url(index_path, '/tools/tuner/')}" style="border-color:var(--accent);">
      <div class="card-icon">🎯</div>
      <div class="card-label">線上調音器與節拍器</div>
      <div class="card-desc">對著麥克風彈一個音，即時顯示音準差了幾個音分。內建吉他、烏克麗麗、貝斯、小提琴、二胡、琵琶等 15 種調弦與參考音，旁邊還有節拍器。聲音只在你的瀏覽器裡分析。</div>
      <span class="card-badge badge-info">免費使用</span>
    </a>
    <a class="portal-card card-tools" href="{resolve_url(index_path, '/tools/daw/')}" style="border-color:var(--accent);">
      <div class="card-icon">🎚️</div>
      <div class="card-label">織音AI線上編曲製作</div>
      <div class="card-desc">免安裝的瀏覽器編曲軟體：最多 64 軌多軌錄音、Take Lanes／Comping、Warp、速度地圖、MIDI 與 MPE／MIDI 2.0、16 種世界取樣與 Scala .kbm 微分音、進階合成器（波表編輯器／顆粒合成／模組矩陣）、虛擬鋼琴（無 MIDI 也能彈）、步進音序器／琶音器／Groove 量化、音訊轉 MIDI、循環素材庫、資料夾／VCA／Bus 路由、效果器與 IR 卷積、混音與 AI 混音健檢、母帶、AI 音訊修復、外部 MIDI／MTC／MIDI Learn、Podcast／有聲書模式、SRT／VTT 字幕、手機觸控版面、中／英／日介面、PWA 離線安裝；輸出 WAV／AIFF／FLAC／MP3／M4A／CUE／DDP／AAF／DAWproject／分軌。所有音訊只在你的電腦上處理，不會上傳雲端。</div>
      <span class="card-badge badge-info">免費使用</span>
    </a>
    <a class="portal-card card-tools" href="{resolve_url(index_path, '/chord-detection/')}" style="border-color:var(--accent);">
      <div class="card-icon">🎼</div>
      <div class="card-label">織音AI自動轉譜</div>
      <div class="card-desc">上傳音檔或錄音，AI 自動轉成樂譜與 MIDI，協助抓出旋律與和弦；全部在瀏覽器裡處理，不上傳。</div>
      <span class="card-badge badge-info">免費使用</span>
    </a>
    <a class="portal-card card-tools" href="{resolve_url(index_path, '/tools/create/')}" style="border-color:var(--accent);">
      <div class="card-icon">🎵</div>
      <div class="card-label">織音AI線上音樂創作</div>
      <div class="card-desc">一句話描述風格、寫好歌詞，AI 就在瀏覽器裡做出整首歌：有人聲、有編曲。可試聽、下載 WAV／MP3，或送進編曲工具繼續編輯。</div>
      <span class="card-badge badge-info">免費使用</span>
    </a>
    <a class="portal-card card-tools" href="{resolve_url(index_path, '/tools/dubbing/')}" style="border-color:var(--accent);">
      <div class="card-icon">🎙️</div>
      <div class="card-label">織音AI配音剪輯</div>
      <div class="card-desc">把字幕變成配音，或在瀏覽器裡分段錄口白、AI 判斷還缺哪一句再補錄；自動對齊、調速、降噪與呼吸處理。</div>
      <span class="card-badge badge-info">免費使用</span>
    </a>
  </div>

  <section class="portal-content">
    <div class="section-heading"><h2>最新樂器條目</h2><a href="{resolve_url(index_path, '/instruments/')}">查看全部 →</a></div>
    <div class="instrument-grid">{sample_cards}</div>
  </section>
</main>"""
    write(index_path, page("世界聲音｜世界樂器、音樂教學、線上編曲軟體｜隔壁織音人", body, index_path,
                           meta_description=f"世界聲音 by 隔壁織音人：{len(instruments)} 件世界樂器的分類百科、人聲與歌唱教學、錄音後製與樂理課程，以及指版和弦圖、織音AI自動轉譜、線上編曲軟體等可直接在瀏覽器使用的工具。循著聲音，走進不同文化的現場。"))
    print("  Portal homepage written.")


def build_vocal_pages():
    """Build vocal index + detail pages from content/vocal/*.md."""
    print("Building vocal pages...")
    vocal_dir = CONTENT_DIR / "vocal"
    out_dir = OUTPUT_DIR / "vocal"
    out_dir.mkdir(parents=True, exist_ok=True)

    def parse_h1(h1):
        m = re.search(r"\[歌唱教學\]\s*(初階|進階)\s*第\s*(\d+)\s*章[：:]\s*(.+)", h1)
        if m:
            return m.group(1), int(m.group(2)), m.group(3).strip()
        return None, None, None

    chapters = []
    for fpath in sorted(vocal_dir.glob("*.md")):
        raw = fpath.read_text(encoding="utf-8")
        first = raw.strip().split("\n")[0]
        level, num, title = parse_h1(first)
        if level:
            chapters.append({"num": num, "title": title, "level": level, "filepath": fpath, "raw": raw})

    chapters.sort(key=lambda c: c["num"])
    beginner = [c for c in chapters if c["level"] == "初階"]
    advanced = [c for c in chapters if c["level"] == "進階"]

    # ── Index page ──
    # Build lookup: chapter_num → chapter data
    ch_lookup = {c["num"]: c for c in chapters}

    def ch_range_html(start, end):
        """Generate chapter list items for a range, with 'writing' placeholders.

        右側標的是「這一章建議花幾小時」（字數換算，公式見 course_hours），
        不是「已上線」——上不上線看有沒有連結就知道，讀者想先知道要投入多少時間。
        """
        items = []
        idx_path = out_dir / "index.html"
        factor = course_hours.factor_for("vocal")
        for num in range(start, end + 1):
            if num in ch_lookup:
                c = ch_lookup[num]
                hours = course_hours.study_hours(course_hours.cjk_count(c["raw"]), factor)
                items.append(f"""<li class="chapter-item has-link">
          <a href="{resolve_url(idx_path, f'/vocal/{num}/')}">
            <span class="ch-num done">{num}</span>
            <span class="ch-title">第 {num} 章：{escape(c["title"])}</span>
            <span class="ch-status ch-status-done">約 {hours:g} 小時</span>
          </a>
        </li>""")
            else:
                items.append(f"""<li class="chapter-item">
            <span class="ch-num pending">{num}</span>
            <span class="ch-title">第 {num} 章</span>
            <span class="ch-status ch-status-writing">撰寫中</span>
        </li>""")
        return "\n".join(items)

    bh = ch_range_html(1, 15)
    ah = ch_range_html(16, 50)

    # 研究專欄：清單裡的編號就是 detail 頁的網址（/vocal/research/N/），所以
    # 只放真的寫好的稿。還沒動筆的題目以前會印成「撰寫中」，等於把缺的東西
    # 掛在牆上，現在直接不列。
    research_drafts = [
        "人聲共鳴聲學分析研究.md",
        "人聲修音聲學標準研究.md",
        "Contemporary Pop Harmony Research.md",
    ]

    research_items = []
    research_count = 0
    for idx, fname in enumerate(research_drafts, 1):
        rf = vocal_dir / fname
        if not rf.exists():
            continue
        research_count += 1
        raw = rf.read_text(encoding="utf-8")
        title_line = raw.strip().split("\n")[0].lstrip("#").strip().strip("*")
        research_items.append(f'<div class="research-item has-link"><a href="{resolve_url(out_dir / "index.html", f"/vocal/research/{idx}/")}" class="research-link"><div class="research-num">專欄{idx}</div><div class="research-title">{escape(title_line)}</div><span class="ch-status ch-status-done">可閱讀</span></a></div>')
    research = "\n".join(research_items)
    vocal_ch, vocal_h = course_hours.course_stats("vocal")

    idx_body = f"""<main>
  <section class="vocal-hero">
    <p class="eyebrow">Voice &amp; Singing</p>
    <h1>人聲與歌唱</h1>
    <p class="lead">從啟蒙覺察到錄音室實戰，系統化的流行歌唱教學體系。無論你是零基礎初學者、進階歌者，還是對聲音科學感興趣的音樂人，都能在這裡找到適合的內容。</p>
    <p class="hero-stats" style="text-align:left;margin-top:16px">
      <span><strong>{vocal_ch}</strong> 章</span><span>建議約 <strong>{vocal_h:g}</strong> 小時</span>
    </p>
  </section>
  <div class="vocal-page">
    <div class="vocal-tabs">
      <div class="vocal-tab-bar">
        <button class="vocal-tab-btn is-active" data-tab="beginner">🌱 初階篇 ({len(beginner)}/15)</button>
        <button class="vocal-tab-btn" data-tab="advanced">🌲 進階篇 ({len(advanced)}/35)</button>
        <button class="vocal-tab-btn" data-tab="research">🔬 研究專欄 ({research_count})</button>
      </div>

      <div id="tab-beginner" class="vocal-tab-pane is-active">
        <section class="vocal-level">
          <div class="vocal-level-header"><h2>🌱 初階篇：啟蒙與覺察</h2></div>
          <p class="vocal-level-desc">適合零基礎、常覺得唱歌會累、抓不到音準或氣息，希望在日常中輕鬆唱歌的初學者。建立放鬆的發聲觀念，認識自己的聲音，並具備基礎的氣息與共鳴概念。</p>
          <div class="vocal-progress"><span>{len(beginner)}/15 堂已上線</span><div class="vocal-progress-bar"><div class="vocal-progress-fill" style="width:{100 * len(beginner) // 15}%"></div></div></div>
          <ol class="chapter-list">{bh}</ol>
        </section>
      </div>

      <div id="tab-advanced" class="vocal-tab-pane">
        <section class="vocal-level">
          <div class="vocal-level-header"><h2>🌲 進階篇：肌肉精操與錄音室實戰</h2></div>
          <p class="vocal-level-desc">已具備基礎氣息與音準，希望解決換聲區斷層、豐富音色色彩，並能進階處理錄音室演唱與情感細節的歌者。</p>
          <div class="vocal-progress"><span>{len(advanced)}/35 堂已上線</span><div class="vocal-progress-bar"><div class="vocal-progress-fill" style="width:{100 * len(advanced) // 35}%"></div></div></div>
          <ol class="chapter-list" start="16">{ah}</ol>
        </section>
      </div>

      <div id="tab-research" class="vocal-tab-pane">
        <section class="vocal-level">
          <div class="vocal-level-header"><h2>🔬 研究專欄：音樂製作與聲學探討</h2></div>
          <p class="vocal-level-desc">結合科學數據、編曲邏輯與後製觀點，提供超越單純演唱的全面性視角。適合聲樂教師、音樂製作人、配唱製作人，或是對聲音科學有濃厚興趣的歌者。</p>
          <div class="research-grid">{research}</div>
        </section>
      </div>
    </div>
  </div>
</main>

<script>
document.addEventListener('DOMContentLoaded', function() {{
  var tabs = document.querySelectorAll('.vocal-tab-btn');
  tabs.forEach(function(btn) {{
    btn.addEventListener('click', function() {{
      tabs.forEach(function(b) {{ b.classList.remove('is-active'); }});
      document.querySelectorAll('.vocal-tab-pane').forEach(function(p) {{ p.classList.remove('is-active'); }});
      btn.classList.add('is-active');
      var pane = document.getElementById('tab-' + btn.dataset.tab);
      if (pane) pane.classList.add('is-active');
    }});
  }});
}});
</script>"""
    write(out_dir / "index.html", page("人聲與歌唱", idx_body, out_dir / "index.html", meta_description="從初階發聲啟蒙到進階混聲技術，系統化的流行歌唱教學體系。包含初階15堂、進階35堂與研究專欄。"))

    # ── Detail pages ──
    for c in chapters:
        ch_dir = out_dir / str(c["num"])
        ch_dir.mkdir(parents=True, exist_ok=True)
        html_body = markdown_to_html(c["raw"])
        # Strip unwanted tags
        from bleach.sanitizer import ALLOWED_TAGS as BTAGS, ALLOWED_ATTRIBUTES as BATTRS
        import bleach
        allowed_tags = BTAGS.union({"p","pre","code","h1","h2","h3","h4","ul","ol","li","blockquote","strong","em","table","thead","tbody","tr","th","td","hr","br","img","figure","figcaption","div","span"})
        allowed_attrs = {**BATTRS, "a": ["href","title","target","rel"], "img": ["src","alt","title","width","height","loading","decoding"], "figure": ["class"], "div": ["class","data-cw","data-json"], "span": ["class"]}
        html_body = bleach.clean(html_body, tags=allowed_tags, attributes=allowed_attrs, protocols=["http","https","mailto"], strip=True)
        html_body = inline_figures(cw.inject(html_body, "vocal", c["num"], c.get("title", ""), "zh"),
                                   ch_dir / "index.html")

        level_tag = "level-tag-beginner" if c["level"] == "初階" else "level-tag-advanced"
        level_icon = "🌱" if c["level"] == "初階" else "🌲"
        level_group = "初階篇：啟蒙與覺察" if c["level"] == "初階" else "進階篇：肌肉精操與錄音室實戰"

        prev_num = c["num"] - 1
        next_num = c["num"] + 1
        prev_link = f'<a class="vocal-nav-link" href="{resolve_url(ch_dir / "index.html", f"/vocal/{prev_num}/")}">← 上一章</a>' if c["num"] > 1 else '<span class="vocal-nav-link disabled">← 上一章</span>'
        next_link = f'<a class="vocal-nav-link" href="{resolve_url(ch_dir / "index.html", f"/vocal/{next_num}/")}">下一章 →</a>' if next_num <= max(ch["num"] for ch in chapters) else '<span class="vocal-nav-link disabled">下一章 →</span>'

        detail_body = f"""<main class="vocal-detail-page">
  <div class="vocal-detail-header">
    <div class="breadcrumb">
      <a href="{resolve_url(ch_dir / "index.html", "/vocal/")}">← 人聲與歌唱</a>
      <span>/</span>
      <span>第 {c["num"]} 章</span>
    </div>
    <span class="level-tag {level_tag}">{level_icon} {c["level"]}篇</span>
    <h1>{escape(c["title"])}</h1>
    <p class="level-name">{level_group}</p>
  </div>
  {course_hero.hero_html("vocal", c["num"], c["title"], ch_dir / "index.html", "zh")}
  <div class="vocal-content markdown-body">{html_body}</div>
  <div class="vocal-nav-links">{prev_link}{next_link}</div>
  <a class="back-link" href="{resolve_url(ch_dir / "index.html", "/vocal/")}">← 返回課程總覽</a>
</main>"""
        write(ch_dir / "index.html", page(escape(c["title"]), detail_body, ch_dir / "index.html", meta_description=escape(c["title"])))

    # ── Research article detail pages ──
    research_files = [
        ("人聲共鳴聲學分析研究.md", 1),
        ("人聲修音聲學標準研究.md", 2),
        ("Contemporary Pop Harmony Research.md", 3),
    ]
    for r_fname, r_idx in research_files:
        rf = vocal_dir / r_fname
        if not rf.exists():
            continue
        r_raw = rf.read_text(encoding="utf-8")
        first_line = r_raw.strip().split("\n")[0]
        r_title = first_line.lstrip("#").strip().strip("*")
        r_html = markdown_to_html(r_raw)
        from bleach.sanitizer import ALLOWED_TAGS as BTAGS2, ALLOWED_ATTRIBUTES as BATTRS2
        import bleach as _bl
        allowed_tags = BTAGS2.union({"p","pre","code","h1","h2","h3","h4","ul","ol","li","blockquote","strong","em","table","thead","tbody","tr","th","td","hr","br","img","div","span"})
        allowed_attrs = {**BATTRS2, "a": ["href","title","target","rel"], "img": ["src","alt","title"]}
        r_html = _bl.clean(r_html, tags=allowed_tags, attributes=allowed_attrs, protocols=["http","https","mailto"], strip=True)
        r_dir = out_dir / "research" / str(r_idx)
        r_dir.mkdir(parents=True, exist_ok=True)
        r_body = f"""<main class="vocal-detail-page">
  <div class="vocal-detail-header">
    <div class="breadcrumb">
      <a href="{resolve_url(r_dir / "index.html", "/vocal/")}">← 人聲與歌唱</a>
      <span>/</span>
      <span>研究專欄</span>
    </div>
    <span class="level-tag level-tag-beginner">🔬 研究專欄</span>
    <h1>{escape(r_title)}</h1>
    <p class="level-name">音樂製作與聲學探討</p>
  </div>
  <div class="vocal-content markdown-body">{r_html}</div>
  <a class="back-link" href="{resolve_url(r_dir / "index.html", "/vocal/")}">← 返回課程總覽</a>
</main>"""
        write(r_dir / "index.html", page(escape(r_title), r_body, r_dir / "index.html", meta_description=escape(r_title)))
        print(f"  Research article {r_idx} page written.")

    print(f"  Vocal index + {len(chapters)} chapter pages written.")


def build_digitalmusic_pages():
    """Build digitalmusic index + detail pages from content/digitalmusic/*.md."""
    print("Building digitalmusic pages...")
    dm_dir = CONTENT_DIR / "digitalmusic"
    out_dir = OUTPUT_DIR / "digitalmusic"
    out_dir.mkdir(parents=True, exist_ok=True)

    def parse_title(h1):
        import re as _re
        m = _re.search(r"第\s*(\d+)\s*堂[：:]\s*(.+)", h1)
        if m:
            title = m.group(2).strip().replace("**", "").replace("#", "").strip()
            return int(m.group(1)), title
        return None, None

    lessons = []
    for fpath in sorted(dm_dir.glob("*.md")):
        raw = fpath.read_text(encoding="utf-8")
        first = raw.strip().split("\n")[0]
        num, title = parse_title(first)
        if num:
            has_content = len(raw.strip()) > 300
            level = "基礎篇" if num <= 15 else "進階篇"
            lessons.append({"num": num, "title": title, "level": level, "filepath": fpath, "raw": raw, "published": has_content})

    lessons.sort(key=lambda c: c["num"])
    pub_count = sum(1 for c in lessons if c["published"])
    total = len(lessons)
    beginner_lessons = [c for c in lessons if c["num"] <= 15]
    advanced_lessons = [c for c in lessons if c["num"] > 15]
    b_pub = sum(1 for c in beginner_lessons if c["published"])
    b_total = len(beginner_lessons)
    a_pub = sum(1 for c in advanced_lessons if c["published"])
    a_total = len(advanced_lessons)
    lookup = {c["num"]: c for c in lessons}

    def lesson_range_html(start, end):
        items = []
        idx_path = out_dir / "index.html"
        factor = course_hours.factor_for("digitalmusic")
        for n in range(start, end + 1):
            if n in lookup:
                c = lookup[n]
                if c["published"]:
                    hours = course_hours.study_hours(course_hours.cjk_count(c["raw"]), factor)
                    items.append(f"""<li class="chapter-item has-link">
              <a href="{resolve_url(idx_path, f'/digitalmusic/{n}/')}">
                <span class="ch-num done">{n}</span>
                <span class="ch-title">{escape(c["title"])}</span>
                <span class="ch-status ch-status-done">約 {hours:g} 小時</span>
              </a>
            </li>""")
                else:
                    items.append(f"""<li class="chapter-item">
                <span class="ch-num pending">{n}</span>
                <span class="ch-title">{escape(c["title"])}</span>
                <span class="ch-status ch-status-writing">即將上線</span>
            </li>""")
        return "\n".join(items)

    bh = lesson_range_html(1, 15)
    ah = lesson_range_html(16, 30)
    dm_ch, dm_h = course_hours.course_stats("digitalmusic")

    idx_body = f"""<main>
  <section class="vocal-hero">
    <p class="eyebrow">Recording &amp; Mixing</p>
    <h1>錄音後製</h1>
    <p class="lead">從宅錄設備建置到專業混音母帶，系統化的錄音後製教學體系。無論你是剛起步的獨立音樂人、Podcast 創作者，還是想提升混音實力的工程師，都能在這裡找到適合的內容。</p>
    <p class="hero-stats" style="text-align:left;margin-top:16px">
      <span><strong>{dm_ch}</strong> 堂</span><span>建議約 <strong>{dm_h:g}</strong> 小時</span>
    </p>
  </section>
  <div class="vocal-page">
    <div class="vocal-tabs">
      <div class="vocal-tab-bar">
        <button class="vocal-tab-btn is-active" data-tab="beginner">基礎篇：宅錄建置與錄音混音基礎 ({b_pub}/{b_total})</button>
        <button class="vocal-tab-btn" data-tab="advanced">進階篇：音色雕塑、曲風實戰與母帶後期 ({a_pub}/{a_total})</button>
      </div>
      <div id="tab-beginner" class="vocal-tab-pane is-active">
        <section class="vocal-level">
          <div class="vocal-level-header"><h2>基礎篇：宅錄建置與錄音混音基礎</h2></div>
          <p class="vocal-level-desc">適合剛踏入錄音世界的新手，從設備選擇、聲學處理、DAW 設定到基礎混音概念，一步步建構你的宅錄工作室。</p>
          <div class="vocal-progress"><span>{b_pub}/{b_total} 堂已上線</span></div>
          <ol class="chapter-list">{bh}</ol>
        </section>
      </div>
      <div id="tab-advanced" class="vocal-tab-pane">
        <section class="vocal-level">
          <div class="vocal-level-header"><h2>進階篇：音色雕塑、曲風實戰與母帶後期</h2></div>
          <p class="vocal-level-desc">已具備基礎概念，想進一步掌握 EQ 雕塑、壓縮技巧、空間效果、曲風混音實戰與母帶後製的進階學習者。</p>
          <div class="vocal-progress"><span>{a_pub}/{a_total} 堂已上線</span></div>
          <ol class="chapter-list" start="16">{ah}</ol>
        </section>
      </div>
    </div>
  </div>
</main>
<script>
document.addEventListener('DOMContentLoaded', function() {{
  var tabs = document.querySelectorAll('.vocal-tab-btn');
  tabs.forEach(function(btn) {{
    btn.addEventListener('click', function() {{
      tabs.forEach(function(b) {{ b.classList.remove('is-active'); }});
      document.querySelectorAll('.vocal-tab-pane').forEach(function(p) {{ p.classList.remove('is-active'); }});
      btn.classList.add('is-active');
      var pane = document.getElementById('tab-' + btn.dataset.tab);
      if (pane) pane.classList.add('is-active');
    }});
  }});
}});
</script>"""
    write(out_dir / "index.html", page("錄音後製", idx_body, out_dir / "index.html", meta_description="從宅錄設備建置到專業混音母帶，系統化的錄音後製教學。包含基礎篇15堂與進階篇15堂，適合獨立音樂人與混音工程師。"))

    for c in lessons:
        if not c["published"]:
            continue
        ch_dir = out_dir / str(c["num"])
        ch_dir.mkdir(parents=True, exist_ok=True)
        html_body = markdown_to_html(c["raw"])
        import bleach
        from bleach.sanitizer import ALLOWED_TAGS as BTAGS, ALLOWED_ATTRIBUTES as BATTRS
        allowed_tags = BTAGS.union({"p","pre","code","h1","h2","h3","h4","ul","ol","li","blockquote","strong","em","table","thead","tbody","tr","th","td","hr","br","img","figure","figcaption","div","span"})
        allowed_attrs = {**BATTRS, "a": ["href","title","target","rel"], "img": ["src","alt","title","width","height","loading","decoding"], "figure": ["class"], "div": ["class","data-cw","data-json"], "span": ["class"], "h2": ["id"], "h3": ["id"], "h4": ["id"]}
        html_body = bleach.clean(html_body, tags=allowed_tags, attributes=allowed_attrs, protocols=["http","https","mailto"], strip=True)
        html_body = inline_figures(cw.inject(html_body, "digitalmusic", c["num"], c.get("title", ""), "zh"),
                                   ch_dir / "index.html")

        prev_num = c["num"] - 1
        next_num = c["num"] + 1
        prev_link = f'<a class="vocal-nav-link" href="{resolve_url(ch_dir / "index.html", f"/digitalmusic/{prev_num}/")}">← 上一堂</a>' if prev_num in lookup else '<span class="vocal-nav-link disabled">← 上一堂</span>'
        next_link = f'<a class="vocal-nav-link" href="{resolve_url(ch_dir / "index.html", f"/digitalmusic/{next_num}/")}">下一堂 →</a>' if next_num in lookup else '<span class="vocal-nav-link disabled">下一堂 →</span>'

        # Same structure as the vocal chapter pages so both courses share one
        # layout: detail header (breadcrumb + level tag + title + group line),
        # article body, prev/next row, back link.
        level_tag = "level-tag-beginner" if c["level"] == "基礎篇" else "level-tag-advanced"
        level_icon = "🎛️" if c["level"] == "基礎篇" else "🎚️"
        level_group = ("基礎篇：宅錄建置與錄音混音基礎" if c["level"] == "基礎篇"
                       else "進階篇：音色雕塑、曲風實戰與母帶後期")

        detail_body = f"""<main class="vocal-detail-page">
  <div class="vocal-detail-header">
    <div class="breadcrumb">
      <a href="{resolve_url(ch_dir / "index.html", "/digitalmusic/")}">← 錄音後製</a>
      <span>/</span>
      <span>第 {c["num"]} 堂</span>
    </div>
    <span class="level-tag {level_tag}">{level_icon} {c["level"]}</span>
    <h1>{escape(c["title"])}</h1>
    <p class="level-name">{level_group}</p>
  </div>
  {course_hero.hero_html("digitalmusic", c["num"], c["title"], ch_dir / "index.html", "zh")}
  <div class="vocal-content markdown-body">{html_body}</div>
  <div class="vocal-nav-links">{prev_link}{next_link}</div>
  <a class="back-link" href="{resolve_url(ch_dir / "index.html", "/digitalmusic/")}">← 返回課程總覽</a>
</main>"""
        write(ch_dir / "index.html", page(escape(c["title"]), detail_body, ch_dir / "index.html", meta_description=escape(c["title"])))

    print(f"  Digitalmusic index + {pub_count} lesson pages written.")


def build_contact_page():
    """Build the contact page."""
    print("Building contact page...")
    page_dir = OUTPUT_DIR / "contact"
    page_dir.mkdir(parents=True, exist_ok=True)
    body = f"""<main class="contact-page">
  {_bss().about_tabs(page_dir / "index.html", "/contact/")}
  <section class="contact-hero">
    <p class="eyebrow">Contact Us</p>
    <h1>聯絡我們</h1>
    <p class="lead">如果你對本站有任何建議、發現資料錯誤、或想推薦更多內容，歡迎透過以下方式與我們聯繫。你的回饋是我們持續改善的重要動力。</p>
  </section>
  <div class="contact-card">
    <h2>💬 回饋建議</h2>
    <p class="card-desc">對網站內容有任何想法或建議嗎？歡迎透過 Email 告訴我們！</p>
    <div class="contact-actions">
      <a class="btn-email" href="mailto:nextdoor20250726@gmail.com">✉️ 寄送 Email</a>
    </div>
  </div>
  <div class="contact-card">
    <h2>📬 聯絡方式</h2>
    <p class="card-desc">選擇最適合你的方式與我們保持聯繫。</p>
    <div class="contact-row"><div class="contact-icon email">✉️</div><span class="contact-label">Email</span><a class="contact-value" href="mailto:nextdoor20250726@gmail.com">nextdoor20250726@gmail.com</a></div>
    <div class="contact-row"><div class="contact-icon youtube">▶️</div><span class="contact-label">YouTube 頻道</span><a class="contact-value" href="https://www.youtube.com/@NextDoorSoundWeavers/" target="_blank" rel="noopener">隔壁織音人</a></div>
  </div>
  <div class="contact-card">
    <h2>⏱️ 回應時間</h2>
    <p class="card-desc">我們會在 2-3 個工作日內回覆您的訊息。若您有商業合作、音樂製作相關需求，也歡迎來信洽談；想加入創作或配唱，請見<a href="../recruit/">招募夥伴</a>。</p>
  </div>
</main>"""
    write(page_dir / "index.html", page("聯絡我們", body, page_dir / "index.html", meta_description="對世界聲音有任何建議、發現資料錯誤或想推薦內容？歡迎透過 Email 與我們聯繫。"))
    print("  Contact page written.")


def build_about_page_extra():
    """Retired: 聯絡我們 is now a tab of the 關於 section, so the about page no
    longer needs a hand-injected "前往完整聯絡頁面" button."""
    return


def build_theory_pages(lang="zh"):
    """Build the music theory course: 前言 + 8 階段總覽 + 一頁一章（共 40 章）。

    來源仍是 content/musictheory/*.md；`## 第 N 章` 切成一章一頁，
    章節之間有上一章／下一章，階段頁只留導言與章節清單，不再重複全文。
    """
    import re as _re
    import bleach as _bl
    from bleach.sanitizer import ALLOWED_TAGS as _BT, ALLOWED_ATTRIBUTES as _BA

    allowed_tags = _BT.union({"p", "pre", "code", "h1", "h2", "h3", "h4", "ul", "ol",
                              "li", "blockquote", "strong", "em", "table", "thead",
                              "tbody", "tr", "th", "td", "hr", "br", "img", "figure",
                              "figcaption", "div", "span"})
    allowed_attrs = {**_BA, "a": ["href", "title", "target", "rel"],
                     "img": ["src", "alt", "title", "width", "height", "loading", "decoding"],
                     "figure": ["class"],
                     "div": ["class", "data-cw", "data-json"], "span": ["class"]}

    theory_dir = (CONTENT_DIR / "en" / "musictheory") if lang == "en" else (CONTENT_DIR / "musictheory")
    out_dir = (OUTPUT_DIR / "en" / "theory") if lang == "en" else (OUTPUT_DIR / "theory")
    root = "/en/theory" if lang == "en" else "/theory"
    if not theory_dir.exists():
        print("  en/theory: 還沒有英文稿，跳過")
        return
    out_dir.mkdir(parents=True, exist_ok=True)

    # ── 解析：每個檔案是一個階段，`## 第 N 章` 切成章 ──────────────
    stages = []
    preface = None
    for fpath in sorted(theory_dir.glob("*.md")):
        raw = fpath.read_text(encoding="utf-8")
        # 階段目錄用檔名編號（1…8）；章號另外算，不能共用同一個變數——
        # 以前章號會蓋掉階段編號，階段頁就變成 /theory/4/、/theory/9/ 這種怪網址。
        stage_num = int(fpath.stem.replace("musictheory", ""))
        first = raw.strip().split("\n")[0]
        title = first.lstrip("#").strip().strip("*")
        if stage_num == 0:
            preface = {"title": title, "raw": raw.split("\n", 1)[1].strip() if "\n" in raw else raw}
            continue
        parts = _re.split(r"(?m)^## ", raw)
        intro = parts[0].split("\n", 1)[1].strip() if "\n" in parts[0] else ""
        chapters = []
        for p in parts[1:]:
            head, _, body = p.partition("\n")
            head = _re.sub(r"[*#]", "", head).strip()
            m = _re.search(r"第\s*(\d+)\s*章|Chapter\s+(\d+)", head)
            if not m:
                # 不是章標題的 `## `（例如章內的「## 延伸查證」）接回上一章，別丟掉
                if chapters:
                    chapters[-1]["body"] += "\n\n## " + p.strip()
                continue
            ch_num = int(m.group(1) or m.group(2))
            chapters.append({"num": ch_num, "title": head, "body": body.strip()})
        stages.append({"num": stage_num, "title": title, "intro": intro, "chapters": chapters})

    stages.sort(key=lambda s: s["num"])
    flat = [c for s in stages for c in s["chapters"]]
    flat.sort(key=lambda c: c["num"])
    stage_of = {}
    for s in stages:
        for c in s["chapters"]:
            stage_of[c["num"]] = s

    # ── 外框文字（中文／英文）──────────────────────────────────────
    # 內文來自 content/…；這裡只換標題、麵包屑、導覽這些模板字串。
    def short_title(t: str) -> str:
        """`第 1 章：聲音從哪裡來` / `Chapter 1: Where Sound Comes From` → 冒號後的標題。"""
        for sep in ("：", ": "):
            if sep in t:
                return t.split(sep, 1)[-1].strip()
        return t

    trunc = 40 if lang == "en" else 14
    L = {
        "course": "Music Theory" if lang == "en" else "音樂理論",
        "page_title": "%s · Music Theory" if lang == "en" else "%s｜音樂理論",
        "stage_label": "Stage" if lang == "en" else "階段",
        "before": "Before We Start" if lang == "en" else "開始之前",
        "before_t": "The basic vocabulary" if lang == "en" else "基礎名詞介紹",
        "back": "Back to Music Theory" if lang == "en" else "回音樂理論",
        "go": "Go to the preface" if lang == "en" else "前往前言",
        "ch_count": "chapters" if lang == "en" else "章",
        "ch_word": "Chapter %d" if lang == "en" else "第 %d 章",
        "stage_line": "Chapter %d · %s" if lang == "en" else "第 %d 章 · %s",
        "nav_prev": "← Chapter %d %s" if lang == "en" else "← 第 %d 章 %s",
        "nav_next": "Chapter %d %s →" if lang == "en" else "第 %d 章 %s →",
        "hours": "about <strong>%s</strong> hours" if lang == "en"
                 else "建議約 <strong>%s</strong> 小時",
        "lead": ("From the physics of sound through beat, the staff and time signatures, "
                 "intervals, scales, chords and harmony, melody and form, to instrument "
                 "families and ensembles. Eight stages, forty chapters, one page each, "
                 "with diagrams.") if lang == "en" else
                ("從聲音的物理、五線譜、節奏，一路到音程、音階、和弦與和聲，"
                 "再到旋律、曲式、樂器與合奏。八個階段、四十章，每章一頁，附示意圖。"),
        "meta": ("Music Theory: sound, beat, the staff, time signatures, intervals, scales, "
                 "chords and harmony, melody and form, instrument families and "
                 "ensembles—eight stages, forty chapters.") if lang == "en" else
                ("音樂理論：聲音、五線譜、節奏、音程、音階、和弦與和聲、旋律與曲式、"
                 "樂器與合奏，共八階段四十章。"),
    }

    def md(text: str) -> str:
        html = markdown.markdown(text, extensions=["extra", "tables", "fenced_code"],
                                 output_format="html5")
        html = _bl.clean(html, tags=allowed_tags, attributes=allowed_attrs,
                         protocols=["http", "https", "mailto"], strip=True)
        # 圖片加上圖說（Markdown 的 alt 變成 figcaption）
        html = _re.sub(
            r'<p>\s*<img([^>]*?)alt="([^"]*)"([^>]*?)>\s*</p>',
            lambda m: '<figure class="theory-fig"><img%s%s%s><figcaption>%s</figcaption></figure>'
                      % (m.group(1), ' alt="%s"' % m.group(2), m.group(3), m.group(2)),
            html)
        return html

    css = """
<style>
.theory-page { max-width: 1040px; }
.theory-page .markdown-body { font-size: 17px; line-height: 1.95; }
.theory-page .markdown-body h2:first-child { display: none; }
.theory-page .markdown-body h3 { margin-top: 2.2em; }
.theory-page .markdown-body table { width: 100%; border-collapse: collapse; margin: 1.4em 0; font-size: 14.5px; }
.theory-page .markdown-body th { background: var(--soft); text-align: left; }
.theory-page .markdown-body th, .theory-page .markdown-body td { border: 1px solid var(--line); padding: 8px 12px; }
.theory-fig { margin: 1.8em auto; max-width: 480px; }
.theory-fig img { width: 100%; display: block; border: 1px solid var(--line); border-radius: 10px; background: var(--soft); }
.theory-fig figcaption { font-size: 13px; color: var(--muted); margin-top: 8px; }
.theory-chap-head { margin-bottom: 26px; padding-bottom: 18px; border-bottom: 1px solid var(--line); }
.theory-chap-head .stage { font-size: 12.5px; color: var(--muted); letter-spacing: .04em; }
.theory-chap-head h1 { margin: 6px 0 0; font-size: 28px; line-height: 1.35; }
.theory-outline { display: grid; gap: 10px; margin: 18px 0 8px; }
.theory-outline a { display: flex; gap: 12px; align-items: baseline; padding: 10px 14px;
  border: 1px solid var(--line); border-radius: 9px; text-decoration: none; background: var(--surface); }
.theory-outline a:hover { border-color: var(--accent); }
.theory-outline .n { font-variant-numeric: tabular-nums; color: var(--accent); font-weight: 700; min-width: 2.4em; }
.theory-outline .t { color: var(--ink); font-size: 15px; }
.theory-stage { margin: 34px 0 8px; }
.theory-stage h2 { font-size: 20px; margin: 0 0 4px; }
.theory-stage p { color: var(--muted); font-size: 14px; margin: 0 0 10px; }
</style>
"""

    # ── 章節頁 ────────────────────────────────────────────────
    for idx, ch in enumerate(flat):
        cdir = out_dir / ("ch%d" % ch["num"])
        cdir.mkdir(parents=True, exist_ok=True)
        stage = stage_of[ch["num"]]
        prev_l = next_l = ""
        if idx > 0:
            pch = flat[idx - 1]
            prev_l = '<a class="vocal-nav-link" href="%s">%s</a>' % (
                resolve_url(cdir / "index.html", root + "/ch%d/" % pch["num"]),
                escape(L["nav_prev"] % (pch["num"], short_title(pch["title"])[:trunc])))
        if idx + 1 < len(flat):
            nch = flat[idx + 1]
            next_l = '<a class="vocal-nav-link" href="%s">%s</a>' % (
                resolve_url(cdir / "index.html", root + "/ch%d/" % nch["num"]),
                escape(L["nav_next"] % (nch["num"], short_title(nch["title"])[:trunc])))
        title_only = short_title(ch["title"])
        bc_label = L["course"]
        back_label = L["back"]
        stage_label = L["stage_line"] % (ch["num"], short_title(stage["title"]))
        detail = """<main class="page theory-page">
  <nav class="breadcrumb" style="margin-bottom:20px;">
    <a href="%s">← %s</a> <span>/</span>
    <a href="%s">%s</a>
  </nav>
  <header class="theory-chap-head">
    <div class="stage">%s</div>
    <h1>%s</h1>
  </header>
  %s
  <article class="markdown-body">%s</article>
  <div class="vocal-nav-links">%s%s</div>
  <a class="back-link" href="%s">← %s</a>
</main>""" % (
            resolve_url(cdir / "index.html", root + "/"),
            bc_label,
            resolve_url(cdir / "index.html", root + "/%d/" % stage["num"]),
            escape(stage["title"]),
            stage_label,
            escape(title_only),
            course_hero.hero_html("theory", ch["num"], title_only, cdir / "index.html", lang),
            relativize(inline_figures(cw.inject(md(ch["body"]), "theory", ch["num"], ch["title"], lang),
                                      cdir / "index.html"), cdir / "index.html"), prev_l, next_l,
            resolve_url(cdir / "index.html", root + "/"), back_label)
        write(cdir / "index.html", page(L["page_title"] % title_only, detail,
                                        cdir / "index.html", extra_head=css,
                                        meta_description=escape(title_only), lang=lang))

    # ── 前言 ──────────────────────────────────────────────────
    if preface:
        pdir = out_dir / "preface"
        pdir.mkdir(parents=True, exist_ok=True)
        detail = """<main class="page theory-page">
  <nav class="breadcrumb" style="margin-bottom:20px;"><a href="%s">← %s</a></nav>
  <header class="theory-chap-head"><div class="stage">%s</div><h1>%s</h1></header>
  <article class="markdown-body">%s</article>
  <a class="back-link" href="%s">← %s</a>
</main>""" % (resolve_url(pdir / "index.html", root + "/"), escape(L["course"]),
             escape(L["before"]), escape(preface["title"]), md(preface["raw"]),
             resolve_url(pdir / "index.html", root + "/"), escape(L["back"]))
        write(pdir / "index.html", page(L["page_title"] % preface["title"], detail,
                                        pdir / "index.html", extra_head=css, lang=lang))

    # 舊網址 /theory/0/ 是前言，保留一個轉址頁避免舊連結失效
    zdir = out_dir / "0"
    zdir.mkdir(parents=True, exist_ok=True)
    write(zdir / "index.html",
          '<!doctype html><meta charset="utf-8">'
          '<meta http-equiv="refresh" content="0;url=%s">'
          '<link rel="canonical" href="%s">'
          '<title>%s</title><p><a href="%s">%s</a></p>'
          % (resolve_url(zdir / "index.html", root + "/"),
             resolve_url(zdir / "index.html", root + "/"),
             escape(L["course"]),
             resolve_url(zdir / "index.html", root + "/"),
             escape(L["go"])))

    # ── 階段總覽 ──────────────────────────────────────────────
    for s in stages:
        sdir = out_dir / str(s["num"])
        sdir.mkdir(parents=True, exist_ok=True)
        items = "".join(
            '<a href="%s"><span class="n">%s</span><span class="t">%s</span></a>' % (
                resolve_url(sdir / "index.html", root + "/ch%d/" % c["num"]),
                escape(L["ch_word"] % c["num"]), escape(short_title(c["title"])))
            for c in s["chapters"])
        detail = """<main class="page theory-page">
  <nav class="breadcrumb" style="margin-bottom:20px;"><a href="%s">← %s</a></nav>
  <header class="theory-chap-head"><div class="stage">%s</div><h1>%s</h1></header>
  <article class="markdown-body">%s</article>
  <div class="theory-outline">%s</div>
  <a class="back-link" href="%s">← %s</a>
</main>""" % (resolve_url(sdir / "index.html", root + "/"), escape(L["course"]),
             escape(L["stage_label"]), escape(s["title"]), md(s["intro"]), items,
             resolve_url(sdir / "index.html", root + "/"), escape(L["back"]))
        write(sdir / "index.html", page(L["page_title"] % short_title(s["title"]), detail,
                                        sdir / "index.html", extra_head=css, lang=lang))

    # ── 目錄 ──────────────────────────────────────────────────
    blocks = ""
    if preface:
        blocks += ('<div class="theory-outline" style="margin-top:22px;">'
                   '<a href="%s"><span class="n">%s</span>'
                   '<span class="t">%s</span></a></div>'
                   % (resolve_url(out_dir / "index.html", root + "/preface/"),
                      escape(L["before"]), escape(L["before_t"])))
    for s in stages:
        items = "".join(
            '<a href="%s"><span class="n">%s</span><span class="t">%s</span></a>' % (
                resolve_url(out_dir / "index.html", root + "/ch%d/" % c["num"]),
                escape(L["ch_word"] % c["num"]), escape(short_title(c["title"])))
            for c in s["chapters"])
        blocks += ('<div class="theory-stage"><h2><a href="%s" style="text-decoration:none;color:inherit;">%s</a></h2>'
                   '<div class="theory-outline">%s</div></div>'
                   % (resolve_url(out_dir / "index.html", root + "/%d/" % s["num"]),
                      escape(s["title"]), items))

    th_ch, th_h = course_hours.course_stats("theory")
    index = """<main class="page theory-page">
  <header class="theory-hero">
    <h1 style="font-size:32px;margin:0 0 10px;">%s</h1>
    <p style="color:var(--muted);max-width:640px;">%s</p>
    <p class="hero-stats" style="text-align:left;margin-top:16px">
      <span><strong>%d</strong> %s</span><span>%s</span>
    </p>
  </header>
  %s
</main>""" % (escape(L["course"]), escape(L["lead"]), th_ch, escape(L["ch_count"]),
             L["hours"] % ("%g" % th_h), blocks)
    write(out_dir / "index.html", page(L["course"], index, out_dir / "index.html",
                                       extra_head=css,
                                       meta_description=L["meta"], lang=lang))

    # 中文先擴編、英文還沒翻完時，語言切換選單會連到不存在的 /en/theory/chN/。
    # 這裡替「英文稿還沒有的章」鋪一層轉址頁，指回英文課程首頁，避免 404。
    if lang == "zh":
        en_dir = CONTENT_DIR / "en" / "musictheory"
        en_nums = set()
        if en_dir.exists():
            for f in en_dir.glob("*.md"):
                for part in _re.split(r"(?m)^##\s+", f.read_text(encoding="utf-8"))[1:]:
                    m = _re.search(r"(?i)chapter\s+(\d+)", part.partition("\n")[0])
                    if m:
                        en_nums.add(int(m.group(1)))
        for ch in flat:
            if ch["num"] in en_nums:
                continue
            sdir = OUTPUT_DIR / "en" / "theory" / ("ch%d" % ch["num"])
            sdir.mkdir(parents=True, exist_ok=True)
            write(sdir / "index.html",
                  '<!doctype html><meta charset="utf-8">'
                  '<meta http-equiv="refresh" content="0;url=%s">'
                  '<link rel="canonical" href="%s">'
                  '<title>Music Theory</title><p><a href="%s">Music Theory</a></p>'
                  % (resolve_url(sdir / "index.html", "/en/theory/"),
                     resolve_url(sdir / "index.html", "/en/theory/"),
                     resolve_url(sdir / "index.html", "/en/theory/")))

    print("  Built theory course: %d stages, %d chapters" % (len(stages), len(flat)))


def main():
    instruments = read_instruments()
    print(f"Read {len(instruments)} instruments from content/instruments/")
    # This script runs AFTER build_static_site.py and overwrites the homepage,
    # so it must use the same data-driven nav — otherwise its own hard-coded
    # subcategory list (with names no instrument uses) replaces the good one.
    _sync_nav(instruments)
    append_css()
    build_portal_homepage(instruments)
    build_vocal_pages()
    build_theory_pages("zh")
    build_theory_pages("en")
    build_contact_page()
    build_digitalmusic_pages()
    build_about_page_extra()
    print("\nPost-build complete.")


def append_css():
    """Append portal, vocal, and contact CSS to output site.css."""
    css_path = OUTPUT_DIR / "assets" / "site.css"
    if not css_path.exists():
        print("  site.css not found, skipping CSS append.")
        return
    extra = """
/* ── Portal homepage ──────────────────────── */
.portal-hero {
  padding: 72px 20px 56px;
  text-align: center;
  background: linear-gradient(180deg, #f0fdfa 0%, #fbfcfe 100%);
  border-bottom: 1px solid var(--line);
}
.portal-hero h1 { font-size: clamp(32px,5vw,52px); font-weight:800; letter-spacing:-.02em; margin:0 0 12px; line-height:1.15; }
.portal-hero .hero-sub { color:var(--muted); font-size:clamp(16px,2vw,19px); max-width:600px; margin:0 auto 28px; line-height:1.7; }
.portal-hero .hero-desc { color:var(--muted); font-size:15px; max-width:660px; margin:0 auto; line-height:1.8; }
.portal-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:20px; max-width:1100px; margin:48px auto 0; padding:0 20px; }
.portal-card {
  display:flex; flex-direction:column; border:1px solid var(--line); border-radius:16px;
  padding:28px 24px; text-decoration:none; position:relative; overflow:hidden;
  min-height:320px;
  transition:transform .25s cubic-bezier(.4,0,.2,1), box-shadow .25s cubic-bezier(.4,0,.2,1);
}
.portal-card:hover { transform:translateY(-4px); }
.portal-card .card-icon { font-size:36px; margin-bottom:14px; line-height:1; position:relative; z-index:1; }
.portal-card .card-label { font-size:20px; font-weight:800; margin-bottom:8px; position:relative; z-index:1; }
.portal-card .card-desc { font-size:14px; color:var(--muted); line-height:1.6; flex:1; position:relative; z-index:1; }
.portal-card .card-badge { display:inline-block; margin-top:14px; padding:4px 12px; border-radius:20px; font-size:11px; font-weight:700; align-self:flex-start; position:relative; z-index:1; }
.badge-new { background:rgba(217,119,6,.15); color:#b45309; }
.badge-ready { background:rgba(15,118,110,.15); color:#0f766e; }
.badge-soon { background:rgba(55,48,163,.12); color:#3730a3; }
.badge-info { background:rgba(107,33,168,.12); color:#6b21a8; }
.portal-card::before { content:''; position:absolute; top:0; left:0; right:0; height:5px; z-index:2; }
.portal-card::after { content:''; position:absolute; inset:0; opacity:0; transition:opacity .35s ease; }
.portal-card:hover::after { opacity:1; }
.portal-card:hover { box-shadow:0 12px 32px rgba(0,0,0,.1); }

/* ── Instrument card (#0f766e teal) ── */
.card-instruments { background:linear-gradient(135deg,#f0fdfa 0%,#f8fafc 100%); }
.card-instruments::before { background:linear-gradient(90deg,#0f766e,#14b8a6); }
.card-instruments::after { background:linear-gradient(135deg,rgba(15,118,110,.06) 0%,transparent 60%); }
.card-instruments:hover { box-shadow:0 12px 32px rgba(15,118,110,.15); }
.card-instruments .card-label { color:#0f766e; }

/* ── Digitalmusic card (#0891b2 cyan) ── */
.card-digitalmusic { background:linear-gradient(135deg,#ecfeff 0%,#f8fafc 100%); }
.card-digitalmusic::before { background:linear-gradient(90deg,#0891b2,#22d3ee); }
.card-digitalmusic::after { background:linear-gradient(135deg,rgba(8,145,178,.06) 0%,transparent 60%); }
.card-digitalmusic:hover { box-shadow:0 12px 32px rgba(8,145,178,.15); }
.card-digitalmusic .card-label { color:#0891b2; }

/* ── Vocal card (#d97706 amber) ── */
.card-vocal { background:linear-gradient(135deg,#fffbeb 0%,#fefce8 100%); }
.card-vocal::before { background:linear-gradient(90deg,#d97706,#f59e0b); }
.card-vocal::after { background:linear-gradient(135deg,rgba(217,119,6,.06) 0%,transparent 60%); }
.card-vocal:hover { box-shadow:0 12px 32px rgba(217,119,6,.15); }
.card-vocal .card-label { color:#b45309; }

/* ── Theory card (#7c3aed purple) ── */
.card-theory { background:linear-gradient(135deg,#f5f3ff 0%,#faf5ff 100%); }
.card-theory::before { background:linear-gradient(90deg,#7c3aed,#a78bfa); }
.card-theory::after { background:linear-gradient(135deg,rgba(124,58,237,.06) 0%,transparent 60%); }
.card-theory:hover { box-shadow:0 12px 32px rgba(124,58,237,.15); }
.card-theory .card-label { color:#7c3aed; }

/* ── About card (#4f46e5 indigo) ── */
.card-about { background:linear-gradient(135deg,#eef2ff 0%,#f8faff 100%); }
.card-about::before { background:linear-gradient(90deg,#4f46e5,#818cf8); }
.card-about::after { background:linear-gradient(135deg,rgba(79,70,229,.06) 0%,transparent 60%); }
.card-about:hover { box-shadow:0 12px 32px rgba(79,70,229,.15); }
.card-about .card-label { color:#4f46e5; }

/* ── Contact card (#dc2626 red) ── */
.card-contact { background:linear-gradient(135deg,#fef2f2 0%,#fef8f8 100%); }
.card-contact::before { background:linear-gradient(90deg,#dc2626,#f87171); }
.card-contact::after { background:linear-gradient(135deg,rgba(220,38,38,.06) 0%,transparent 60%); }
.card-contact:hover { box-shadow:0 12px 32px rgba(220,38,38,.15); }
.card-contact .card-label { color:#dc2626; }

/* ── Tools cards (#0d766b teal) ── */
.card-tools { background:linear-gradient(135deg,#f0fdf4 0%,#f8fffa 100%); }
.card-tools::before { background:linear-gradient(90deg,#0d766b,#5eead4); }
.card-tools::after { background:linear-gradient(135deg,rgba(13,118,107,.06) 0%,transparent 60%); }
.card-tools:hover { box-shadow:0 12px 32px rgba(13,118,107,.15); }
.card-tools .card-label { color:#0d766b; }

.portal-content { max-width:1100px; margin:56px auto 0; padding:0 20px 64px; }
@media (max-width:800px) { .portal-grid { grid-template-columns:repeat(2,1fr); } }
@media (max-width:520px) { .portal-grid { grid-template-columns:1fr; } }

/* ── Vocal pages ──────────────────────────── */
.vocal-hero { padding:56px 20px 40px; text-align:center; background:linear-gradient(135deg,#fffbeb 0%,#fefce8 100%); border-bottom:1px solid var(--line); }
.vocal-hero h1 { font-size:clamp(28px,4vw,42px); margin:0 0 12px; }
.vocal-hero .lead { max-width:600px; margin:0 auto; color:var(--muted); line-height:1.7; }
.vocal-page { max-width:980px; margin:0 auto; padding:40px 20px 80px; }
.vocal-level { margin-bottom:48px; }
.vocal-level-header { display:flex; align-items:center; gap:14px; margin-bottom:8px; }
.vocal-level-header h2 { font-size:24px; font-weight:800; }
.vocal-level-desc { color:var(--muted); font-size:15px; line-height:1.6; margin:0 0 6px; max-width:720px; }
.vocal-progress { display:flex; align-items:center; gap:10px; margin-bottom:20px; font-size:13px; color:var(--muted); }
.chapter-list { list-style:none; padding:0; margin:0; display:grid; gap:8px; }
.chapter-item { display:flex; align-items:center; gap:12px; padding:14px 18px; border:1px solid var(--line); border-radius:10px; background:var(--surface); transition:border-color .15s,box-shadow .15s; }
.chapter-item.has-link:hover { border-color:var(--accent); box-shadow:0 2px 8px rgba(0,0,0,.06); }
.chapter-item .ch-num { width:32px; height:32px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:800; font-size:13px; flex-shrink:0; }
.chapter-item .ch-num.done { background:var(--accent); color:#fff; }
.chapter-item .ch-title { flex:1; font-weight:600; font-size:15px; }
.chapter-item .ch-status { font-size:12px; font-weight:600; padding:3px 10px; border-radius:20px; flex-shrink:0; }
.ch-status-done { background:#d1fae5; color:#065f46; }
.ch-status-writing { background:#fef3c7; color:#92400e; }
.chapter-item a { text-decoration:none; color:inherit; display:flex; align-items:center; gap:12px; flex:1; }
.research-grid { display:grid; gap:12px; }
.research-item { padding:18px 20px; border:1px solid var(--line); border-radius:10px; background:var(--surface); }
.research-item.has-link { padding:0; transition:border-color .15s,box-shadow .15s; }
.research-item.has-link:hover { border-color:var(--accent); box-shadow:0 2px 8px rgba(0,0,0,.06); }
.research-link { display:block; padding:18px 20px; text-decoration:none; color:inherit; }
.research-item .research-num { display:inline-block; padding:2px 10px; border-radius:20px; background:#e0e7ff; color:#3730a3; font-size:11px; font-weight:700; margin-bottom:6px; }
.research-item .research-title { font-weight:600; font-size:15px; }
.vocal-detail-page { max-width:1040px; margin:0 auto; padding:32px 20px 80px; }
.vocal-detail-header { margin-bottom:32px; padding-bottom:20px; border-bottom:1px solid var(--line); }
.vocal-detail-header .breadcrumb { display:flex; flex-wrap:wrap; gap:8px; color:var(--muted); font-size:13px; margin-bottom:16px; }
.vocal-detail-header .breadcrumb a { text-decoration:none; color:var(--muted); }
.vocal-detail-header .breadcrumb a:hover { color:var(--accent); }
.vocal-detail-header .level-tag { display:inline-block; padding:4px 12px; border-radius:20px; font-size:12px; font-weight:700; margin-bottom:12px; }
.level-tag-beginner { background:#fef3c7; color:#92400e; }
.level-tag-advanced { background:#e0e7ff; color:#3730a3; }
.vocal-detail-header h1 { font-size:clamp(24px,3.5vw,34px); margin:0; line-height:1.3; }
.vocal-detail-header .level-name { color:var(--muted); font-size:14px; margin-top:8px; }
.vocal-content { color:#344054; line-height:1.95; font-size:17px; }
.vocal-content h2 { font-size:22px; margin:1.6em 0 .6em; padding-bottom:8px; border-bottom:1px solid var(--line); color:var(--ink); }
.vocal-content h3 { font-size:18px; margin:1.4em 0 .5em; color:var(--ink); }
.vocal-content p { margin:0 0 1.2em; }
.vocal-content blockquote { margin:1em 0; padding:.5em 1em; border-left:3px solid var(--accent); color:var(--muted); background:var(--soft); border-radius:0 6px 6px 0; }
.vocal-content img { max-width:100%; border-radius:8px; margin:1.2em 0; }
/* Chapter hero watercolor illustrations (Muse.ai set) */
.chapter-hero { margin: 22px auto 30px; max-width: 480px; }
.chapter-hero img { display:block; width:100%; height:auto; aspect-ratio:4/3; object-fit:contain;
  border-radius:14px; border:1px solid var(--line); background:var(--soft);
  box-shadow:0 10px 28px rgba(15,23,42,.10); }
@media (max-width:640px) { .chapter-hero { margin:16px auto 22px; } .chapter-hero img { border-radius:10px; } }
/* Paragraph watercolor illustrations (Muse.ai 2026-12-29 set) */
.paragraph-fig { margin: 1.8em auto; max-width: 440px; }
.paragraph-fig img { display:block; width:100%; height:auto; border-radius:12px; border:1px solid var(--line); background:var(--soft); box-shadow:0 8px 22px rgba(15,23,42,.08); margin:0; }
.vocal-content .paragraph-fig img, .markdown-body .paragraph-fig img { margin:0; max-width:100%; }
@media (max-width:640px) { .paragraph-fig { margin:1.2em auto; } .paragraph-fig img { border-radius:9px; } }
.vocal-nav-links { display:flex; justify-content:space-between; margin-top:48px; padding-top:24px; border-top:1px solid var(--line); }
.vocal-nav-link { display:inline-flex; align-items:center; gap:6px; padding:10px 18px; border:1px solid var(--line); border-radius:8px; text-decoration:none; font-weight:600; font-size:14px; color:var(--muted); transition:all .15s; }
.vocal-nav-link:hover { border-color:var(--accent); color:var(--accent); }
.vocal-nav-link.disabled { opacity:.35; pointer-events:none; }
.back-link { display:inline-flex; align-items:center; gap:6px; margin-top:40px; padding:10px 18px; border:1px solid var(--line); border-radius:8px; text-decoration:none; font-weight:600; font-size:14px; color:var(--muted); transition:all .15s; }
.back-link:hover { border-color:var(--accent); color:var(--accent); }
.vocal-tabs { margin-top: 8px; }
.vocal-tab-bar { display:flex; gap:4px; margin:0 0 24px; border-bottom:2px solid var(--line); padding-bottom:0; }
.vocal-tab-btn {
  padding:10px 20px; border:1px solid var(--line); border-bottom:none;
  border-radius:8px 8px 0 0; background:var(--soft); color:var(--muted);
  font-weight:700; font-size:14px; cursor:pointer; transition:all .15s;
  position:relative; top:2px;
}
.vocal-tab-btn:hover { color:var(--accent); }
.vocal-tab-btn.is-active { background:var(--surface); color:var(--accent); border-color:var(--line); border-bottom-color:var(--surface); }
.vocal-tab-pane { display:none; }
.vocal-tab-pane.is-active { display:block; }
.vocal-progress-bar { height:6px; border-radius:3px; background:var(--line); flex:1; max-width:260px; overflow:hidden; }
.vocal-progress-fill { height:100%; border-radius:3px; background:linear-gradient(90deg,var(--accent),#34d399); transition:width .4s; }
@media (max-width:700px) { .vocal-tab-bar { flex-wrap:wrap; } .vocal-tab-btn { flex:1; min-width:80px; text-align:center; } }

/* ── Contact page ─────────────────────────── */
.contact-page { max-width:740px; margin:0 auto; padding:48px 20px 80px; }
.contact-hero { text-align:center; padding:48px 0 40px; }
.contact-hero h1 { font-size:clamp(28px,4vw,40px); margin:0 0 12px; }
.contact-hero .lead { color:var(--muted); max-width:520px; margin:0 auto; line-height:1.7; }
.contact-card { border:1px solid var(--line); border-radius:14px; padding:32px; background:var(--surface); margin-bottom:24px; }
.contact-card h2 { font-size:20px; margin:0 0 6px; display:flex; align-items:center; gap:10px; }
.contact-card .card-desc { color:var(--muted); font-size:15px; line-height:1.6; margin:0 0 20px; }
.contact-row { display:flex; align-items:center; gap:14px; padding:14px 0; border-bottom:1px solid var(--line); }
.contact-icon { width:40px; height:40px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:18px; flex-shrink:0; }
.contact-icon.line { background:#e8faf0; }
.contact-icon.email { background:#e8f0fe; }
.contact-icon.youtube { background:#fde8e8; }
.contact-row .contact-label { font-weight:600; font-size:15px; flex:1; }
.contact-row .contact-value { font-size:14px; color:var(--blue); text-decoration:none; font-weight:600; }
.contact-actions { display:flex; gap:16px; flex-wrap:wrap; margin-top:20px; }
.btn-line { display:inline-flex; align-items:center; gap:8px; padding:14px 28px; background:#06C755; color:#fff; border-radius:10px; text-decoration:none; font-weight:700; font-size:16px; transition:background .15s,transform .15s; box-shadow:0 2px 8px rgba(6,199,85,.3); }
.btn-line:hover { background:#05a648; transform:translateY(-2px); box-shadow:0 4px 16px rgba(6,199,85,.4); }
.btn-email { display:inline-flex; align-items:center; gap:8px; padding:14px 28px; background:var(--blue); color:#fff; border-radius:10px; text-decoration:none; font-weight:700; font-size:16px; transition:background .15s,transform .15s; box-shadow:0 2px 8px rgba(29,78,216,.3); }
.btn-email:hover { background:#1e40af; transform:translateY(-2px); box-shadow:0 4px 16px rgba(29,78,216,.4); }

/* Dark mode */
[data-theme="dark"] {
  --ink: #e2e8f0; --ink2: #cbd5e1; --muted: #94a3b8; --line: #334155;
  --surface: #1e293b; --soft: #0f172a; --accent: #5eead4; --accent2: #14b8a6;
  --blue: #60a5fa;
  --shadow: 0 1px 3px rgba(0,0,0,.3), 0 1px 2px rgba(0,0,0,.25);
  --shadow-md: 0 4px 6px -1px rgba(0,0,0,.35), 0 2px 4px -2px rgba(0,0,0,.3);
}
.theme-toggle { background:none; border:1px solid var(--line); border-radius:6px; cursor:pointer; font-size:16px; line-height:1; padding:5px 8px; color:var(--ink2); transition:border-color .15s; flex-shrink:0; margin-left:4px; }
.theme-toggle:hover { border-color:var(--accent); }
/* ── Body font override (思源宋體/Noto Serif TC) ── */
body { font-family: "Noto Serif TC", "Source Han Serif TW VF", Georgia, "Times New Roman", serif !important; }

"""
    css_path.write_text(css_path.read_text(encoding="utf-8") + extra, encoding="utf-8")
    print("  CSS styles appended to site.css.")


if __name__ == "__main__":
    main()
