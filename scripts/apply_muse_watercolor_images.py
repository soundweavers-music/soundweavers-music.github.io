#!/usr/bin/env python3
"""套用 Muse.ai 2026-12-29 的教學段落補圖（605 張）與樂器段落補圖（3,028 張）。

來源資料夾（ Downloads 下由 Ji 提供的包）：
  soundweavers-paragraph-images-for-claude/soundweavers-paragraph-images/
  soundweavers-instrument-images-part1-of4/

做兩件事：
  1. 把 webp 原檔（不重新壓縮、不改檔名）複製到站上的既有圖片目錄。
  2. 依 image_map.csv 在對應章節／樂器 Markdown 的指定段落插入 <figure class="paragraph-fig">。
     中文與英文課程都插；英文 alt 用英文章名＋小節名。找不到英文對應小節時，插在前一節結尾或章末。

用法：
  python scripts/apply_muse_watercolor_images.py --dry-run
  python scripts/apply_muse_watercolor_images.py --apply
"""
from __future__ import annotations
import argparse
import csv
import html
import re
import shutil
import sys
from collections import Counter, defaultdict
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
PARA_DIR = Path(r"C:\Users\timmychi\Downloads\soundweavers-paragraph-images-for-claude\soundweavers-paragraph-images")
INST_DIR = Path(r"C:\Users\timmychi\Downloads\soundweavers-instrument-images-part1-of4")

COURSE_ASSET = {
    "daw": "assets/daw-course",
    "vocal": "assets/vocal",
    "digitalmusic": "assets/digitalmusic",
    "guitar": "assets/guitar",
    "ukulele": "assets/ukulele",
    "mandolin": "assets/mandolin/img",
    "songwriting": "assets/songwriting",
    "theory": "assets/theory",
}
COURSE_UNIT = {"daw": "dawcourse"}

H2_RE = re.compile(r"^##[ \t]+(.+?)[ \t]*\r?$", re.M)
ZH_THEORY_CH = re.compile(r"^## 第 (\d+) 章[^\n]*$", re.M)
EN_THEORY_CH = re.compile(r"^## Chapter (\d+)[:：][^\n]*$", re.M)


def norm(s: str) -> str:
    s = re.sub(r"[*`]", "", s).replace("\u3000", " ")
    s = re.sub(r"\s*([\uff1a:])\s*", r"\1", s)
    s = re.sub(r"\s*([\uff08(])\s*", r"\1", s)
    s = re.sub(r"\s*([\uff09)])\s*", r"\1", s)
    return re.sub(r"\s+", " ", s).strip()


def title_from_en(text: str, path: Path, theory: bool = False, chapter_num: int | None = None) -> str:
    if theory and chapter_num is not None:
        for m in EN_THEORY_CH.finditer(text):
            if int(m.group(1)) == chapter_num:
                line = text[m.start():m.end()].splitlines()[0]
                return re.sub(r"^##\s*Chapter\s+\d+\s*[:：]\s*", "", line).strip()
    if path.name.endswith(".md") and text.startswith("---"):
        fm = text.split("\n---", 1)[0]
        m = re.search(r"^title:\s*(.+)$", fm, re.M)
        if m:
            return m.group(1).strip().strip('"').strip("'")
    first = text.lstrip().splitlines()[0] if text.strip() else ""
    m = re.match(r"^#\s*(?:Chapter|Lesson)\s+\d+\s*[:：]\s*(.+)$", first)
    if m:
        return m.group(1).strip()
    return path.stem


def en_course_path(course: str, ch: int) -> Path:
    c, cn = ch, f"{ch:02d}"
    rel = {
        "vocal": f"en/vocal/vocal_ch{c}.md",
        "digitalmusic": f"en/digitalmusic/digitalmusic{c}.md",
        "guitar": f"en/guitar/{c}.md",
        "ukulele": f"en/ukulele/{c}.md",
        "mandolin": f"en/mandolin/ch{cn}.md",
        "songwriting": f"en/songwriting/{c}.md",
        "daw": f"en/dawcourse/{cn}.md",
    }[course]
    return BASE / "content" / rel


def zh_course_path(course: str, ch: int) -> Path:
    c, cn = ch, f"{ch:02d}"
    rel = {
        "vocal": f"vocal/vocal_ch{c}.md",
        "digitalmusic": f"digitalmusic/digitalmusic{c}.md",
        "guitar": f"guitar/{c}.md",
        "ukulele": f"ukulele/{c}.md",
        "mandolin": f"mandolin/ch{cn}.md",
        "songwriting": f"songwriting/{c}.md",
        "daw": f"dawcourse/{cn}.md",
    }[course]
    return BASE / "content" / rel


def theory_files(lang: str) -> list[Path]:
    d = BASE / "content" / ("en/musictheory" if lang == "en" else "musictheory")
    return sorted(d.glob("musictheory*.md"))


def find_theory_segment(text: str, lang: str, ch: int):
    rx = EN_THEORY_CH if lang == "en" else ZH_THEORY_CH
    ms = list(rx.finditer(text))
    for i, m in enumerate(ms):
        if int(m.group(1)) == ch:
            end = ms[i + 1].start() if i + 1 < len(ms) else len(text)
            return m.start(), m.end(), end, m.group(0).strip()
    return None


def sections_in_range(text: str, start: int, end: int):
    out = []
    for m in H2_RE.finditer(text, start, end):
        out.append({
            "start": m.start(), "heading_end": m.end(),
            "heading": norm(m.group(1).strip()),
            "body_start": m.end() + (1 if m.end() < len(text) and text[m.end()] == "\n" else 0),
        })
    for i, s in enumerate(out):
        s["body_end"] = out[i + 1]["start"] if i + 1 < len(out) else end
    return out


def first_block_insert_pos(text: str, sec: dict) -> int:
    body_start, body_end = sec["body_start"], sec["body_end"]
    body = text[body_start:body_end]
    blocks = []
    pos = 0
    cur = None
    for line in body.splitlines(keepends=True):
        if not line.strip():
            if cur is not None:
                blocks.append((cur, pos))
                cur = None
        else:
            if cur is None:
                cur = pos
        pos += len(line)
    if cur is not None:
        blocks.append((cur, pos))
    chosen = None
    for s, e in blocks:
        blk = body[s:e].strip()
        if not blk:
            continue
        if blk.startswith("![") or blk.startswith("<figure") or blk.startswith("<img"):
            continue
        if re.match(r"^#{1,6}\s", blk):
            continue
        chosen = e
        break
    if chosen is None:
        chosen = blocks[-1][1] if blocks else 0
    return body_start + chosen


def mkfig(src: str, alt: str, w: int, h: int) -> str:
    return (
        f'<figure class="paragraph-fig"><img src="{html.escape(src, quote=True)}" '
        f'alt="{html.escape(alt, quote=True)}" width="{w}" height="{h}" '
        f'loading="lazy" decoding="async"></figure>'
    )


def numpref(s: str):
    s = norm(s)
    m = re.match(r"^(\d+)[-.．](\d+)\b", s)
    if m:
        return f"{int(m.group(1))}.{int(m.group(2))}"
    m = re.match(r"^([一二三四五六七八九十]+)、", s)
    if m:
        cn = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}
        return str(cn.get(m.group(1), "?")) + "."
    m = re.match(r"^(\d+)\.\s", s)
    if m:
        return m.group(0).strip()
    return None


def build_global_learn(zh_sections_by_ch, en_sections_by_ch):
    learn = defaultdict(Counter)
    for (co, ch), zs in zh_sections_by_ch.items():
        es = en_sections_by_ch.get((co, ch), [])
        if len(zs) == len(es):
            for z, e in zip(zs, es):
                learn[norm(z["heading"])][norm(e["heading"])] += 1
    return learn


def build_en_mapping(rows, zh_sections_by_ch, en_sections_by_ch, course, learn):
    """回傳 {(course, ch, section_index): english_section_index}；以章為單位做翻譯對齊。"""

    def find_assoc(z, es):
        en = [norm(e) for e in es]
        zn = norm(z)
        if zn in en:
            return en.index(zn)
        if learn.get(zn):
            for e, _ in learn[zn].most_common():
                if e in en:
                    return en.index(e)
        np = numpref(zn)
        if np:
            for j, e in enumerate(es):
                if numpref(e) == np:
                    return j
        low = zn.lower()

        def anykw(*ks):
            return [i for i, e in enumerate(en) if any(k in e.lower() for k in ks)]

        if low.startswith(("延伸查證", "本章主要查證")) or low == "參考來源":
            c = [i for i, e in enumerate(en) if e.lower().startswith(("further", "sources", "references", "further reading", "further checking"))]
            if c:
                return c[0]
        if low == "練習設定":
            c = [i for i, e in enumerate(en) if "practice settings" in e.lower()]
            if c:
                return c[0]
        if low.startswith("給你的"):
            c = anykw("homework", "assignment", "practice", "exercise")
            if c:
                return c[0]
        if low.startswith("結語") or low == "結論" or low.startswith("總結"):
            c = [i for i, e in enumerate(en) if e.lower().startswith(("conclusion", "closing", "summary", "recap", "afterword"))]
            if c:
                return c[-1]
        if low.startswith("本堂目標"):
            c = [i for i, e in enumerate(en) if e.lower().startswith(("the goal of this lesson", "goal of this lesson", "what this lesson covers"))]
            if c:
                return c[0]
        if low.startswith("課程目標"):
            c = [i for i, e in enumerate(en) if e.lower().startswith("course goal")]
            if c:
                return c[0]
        if low.startswith("課程總覽"):
            c = [i for i, e in enumerate(en) if e.lower().startswith("course overview")]
            if c:
                return c[0]
        if low.startswith("本堂課綱"):
            c = [i for i, e in enumerate(en) if e.lower().startswith(("what this lesson covers", "what this lesson is about"))]
            if c:
                return c[0]
        if low.startswith(("本章重點", "本章過關", "本章重點檢核")):
            c = anykw("checklist", "key points", "chapter summary", "recap")
            if c:
                return c[-1]
        return None

    mapping = {}
    for r in rows:
        if r["course"] != course:
            continue
        ch = int(r["chapter"])
        idx = int(r["section_index"])
        zs = zh_sections_by_ch.get((course, ch), [])
        es = en_sections_by_ch.get((course, ch), [])
        if not zs or not es or idx > len(zs):
            continue
        t = find_assoc(zs[idx - 1]["heading"], [e["heading"] for e in es])
        # DAW / vocal 的英文版通常只少最後一節「延伸查證」，前面的順序完全對應
        if t is None and course in ("daw", "vocal") and idx <= len(es):
            t = idx - 1
        if t is not None:
            mapping[(course, ch, idx)] = t
    return mapping


def apply_inserts(text: str, inserts: list[dict]) -> str:
    # 由後往前套用；同一位置的多張圖依 section_index 由大到小插入，最後會照小到大排列
    inserts = sorted(inserts, key=lambda x: (x["pos"], x["sidx"]), reverse=True)
    for ins in inserts:
        pos = ins["pos"]
        if ins["mode"] == "after":
            before = text[:pos].rstrip("\n")
            after = text[pos:].lstrip("\n")
            text = before + "\n\n" + ins["fig"] + ("\n\n" + after if after else "\n")
        else:  # before / end
            before = text[:pos].rstrip("\n")
            after = text[pos:].lstrip("\n")
            text = before + "\n\n" + ins["fig"] + "\n\n" + after
    return text


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    if not args.apply and not args.dry_run:
        args.dry_run = True

    # ---------- 讀 maps ----------
    with (PARA_DIR / "image_map.csv").open(encoding="utf-8-sig", newline="") as f:
        para_rows = list(csv.DictReader(f))
    with (INST_DIR / "image_map.csv").open(encoding="utf-8-sig", newline="") as f:
        inst_rows = list(csv.DictReader(f))

    errors = []
    copied = 0

    # ---------- 課程段落圖：複製 ----------
    if args.apply:
        for r in para_rows:
            src = PARA_DIR / r["file"]
            dst_dir = BASE / COURSE_ASSET[r["course"]]
            dst_dir.mkdir(parents=True, exist_ok=True)
            dst = dst_dir / src.name
            if not src.exists():
                errors.append(f"missing image: {src}")
                continue
            if not dst.exists() or dst.read_bytes() != src.read_bytes():
                shutil.copy2(src, dst)
                copied += 1

    # ---------- 課程：建立中文／英文章節的 section 結構 ----------
    zh_sections_by_ch = {}
    en_sections_by_ch = {}
    zh_meta = {}
    en_meta = {}
    by_chapter = defaultdict(list)
    for r in para_rows:
        by_chapter[(r["course"], int(r["chapter"]))].append(r)

    for (course, ch), rs in by_chapter.items():
        if course == "theory":
            # 中文
            for p in theory_files("zh"):
                t = p.read_text(encoding="utf-8")
                seg = find_theory_segment(t, "zh", ch)
                if seg:
                    start, _, end, _ = seg
                    secs = sections_in_range(t, start, end)
                    # 第一個 h2 是章標題
                    zh_sections_by_ch[(course, ch)] = secs[1:]
                    zh_meta[(course, ch)] = (p, t, seg, secs[1:])
                    break
            # 英文
            for p in theory_files("en"):
                t = p.read_text(encoding="utf-8")
                seg = find_theory_segment(t, "en", ch)
                if seg:
                    start, _, end, _ = seg
                    secs = sections_in_range(t, start, end)
                    en_sections_by_ch[(course, ch)] = secs[1:]
                    en_meta[(course, ch)] = (p, t, seg, secs[1:])
                    break
        else:
            zp = zh_course_path(course, ch)
            if not zp.exists():
                errors.append(f"missing zh chapter {course} {ch}: {zp}")
                continue
            zt = zp.read_text(encoding="utf-8")
            zsecs = sections_in_range(zt, 0, len(zt))
            zh_sections_by_ch[(course, ch)] = zsecs
            zh_meta[(course, ch)] = (zp, zt, None, zsecs)
            ep = en_course_path(course, ch)
            if ep.exists():
                et = ep.read_text(encoding="utf-8")
                esecs = sections_in_range(et, 0, len(et))
                en_sections_by_ch[(course, ch)] = esecs
                en_meta[(course, ch)] = (ep, et, None, esecs)

    # 建立英文對應
    en_mapping = {}
    global_learn = build_global_learn(zh_sections_by_ch, en_sections_by_ch)
    for course in ["daw", "vocal", "guitar", "ukulele", "mandolin", "songwriting", "digitalmusic"]:
        en_mapping.update(build_en_mapping(para_rows, zh_sections_by_ch, en_sections_by_ch, course, global_learn))

    inserts_by_file = defaultdict(list)  # Path -> list
    files_text = {}
    missing_en = []

    def add_insert(path: Path, text: str, insert: dict):
        files_text[path] = text
        inserts_by_file[path].append(insert)

    # 統計
    stats = Counter()
    for r in para_rows:
        course = r["course"]
        ch = int(r["chapter"])
        idx = int(r["section_index"])
        src_name = Path(r["file"]).name
        src_url = f"/{COURSE_ASSET[course]}/{src_name}"
        alt_zh = r["alt_text_suggestion"].strip()
        fig_zh = mkfig(src_url, alt_zh, 1024, 768)

        # --- 中文 ---
        zmeta = zh_meta.get((course, ch))
        if not zmeta:
            errors.append(f"zh chapter not found: {course} {ch}")
            continue
        zp, zt, zseg, zsecs = zmeta
        if idx < 1 or idx > len(zsecs):
            errors.append(f"zh section index out of range: {course} {ch} idx={idx} (have {len(zsecs)})")
        else:
            sec = zsecs[idx - 1]
            if norm(sec["heading"]) != norm(r["section_heading"]) and norm(r["section_heading"]) not in norm(sec["heading"]) and norm(sec["heading"]) not in norm(r["section_heading"]):
                errors.append(f"zh heading mismatch: {course} {ch} idx={idx}: csv={r['section_heading']!r} src={sec['heading']!r}")
            if src_url not in zt:
                pos = first_block_insert_pos(zt, sec)
                add_insert(zp, zt, {"pos": pos, "sidx": idx, "mode": "after", "fig": fig_zh})
                stats["zh"] += 1
            else:
                stats["zh_already"] += 1

        # --- 英文 ---
        emeta = en_meta.get((course, ch))
        if not emeta:
            missing_en.append((course, ch, idx, r["section_heading"], "no en chapter"))
            continue
        ep, et, eseg, esecs = emeta
        en_title = title_from_en(et, ep, theory=(course == "theory"), chapter_num=ch)
        mapped = en_mapping.get((course, ch, idx))
        if mapped is not None and mapped < len(esecs):
            esec = esecs[mapped]
            en_sec_title = esec["heading"]
            pos = first_block_insert_pos(et, esec)
            mode = "after"
        else:
            # 英文版沒有這一節：插在下一個對應得到的英文小節前；沒有就放章末
            en_sec_title = {
                "延伸查證": "Further reading",
                "參考來源": "References",
                "給你的「練習作業」": "Practice assignment",
                "本章主要查證來源": "Sources checked in this chapter",
            }.get(r["section_heading"].strip(), r["section_heading"].strip())
            next_pos = None
            for j in range(idx + 1, len(zsecs) + 1):
                mj = en_mapping.get((course, ch, j))
                if mj is not None and mj < len(esecs):
                    next_pos = esecs[mj]["start"]
                    break
            if next_pos is not None:
                pos, mode = next_pos, "before"
            else:
                if eseg is not None:
                    pos, mode = eseg[2], "end"
                else:
                    pos, mode = len(et), "end"
            missing_en.append((course, ch, idx, r["section_heading"], en_sec_title))
        alt_en = f"{en_title} — {en_sec_title} (hand-drawn watercolor illustration)"
        fig_en = mkfig(src_url, alt_en, 1024, 768)
        if src_url not in et:
            # 如果已由前一個插入畫面帶進同 URL，就跳過
            add_insert(ep, et, {"pos": pos, "sidx": idx, "mode": mode, "fig": fig_en})
            stats["en"] += 1
        else:
            stats["en_already"] += 1

    # ---------- 樂器圖：複製與插入 ----------
    inst_alts = {}
    if args.apply:
        dst_dir = BASE / "assets" / "instruments"
        dst_dir.mkdir(parents=True, exist_ok=True)
        for r in inst_rows:
            src = INST_DIR / r["file"]
            dst = dst_dir / src.name
            if not src.exists():
                errors.append(f"missing instrument image: {src}")
                continue
            if not dst.exists() or dst.read_bytes() != src.read_bytes():
                shutil.copy2(src, dst)
                copied += 1

    inst_ins = defaultdict(list)
    inst_text = {}
    inst_heading = {"歷史背景": "歷史背景", "音色描述": "音色描述", "樂器材質": "樂器材質", "教學與演奏": "教學"}
    inst_heading_en = {"歷史背景": "History", "音色描述": "Timbre", "樂器材質": "Materials", "教學與演奏": "Technique"}
    inst_stats = Counter()
    for r in inst_rows:
        slug = r["slug"]
        p = BASE / "content" / "instruments" / f"{slug}.md"
        if not p.exists():
            errors.append(f"missing instrument md: {p}")
            continue
        if p not in inst_text:
            inst_text[p] = p.read_text(encoding="utf-8")
        t = inst_text[p]
        hl = inst_heading.get(r["heading"].strip())
        if not hl:
            errors.append(f"unknown instrument heading {r['heading']} ({slug})")
            continue
        m = re.search(rf"^##\s+{re.escape(hl)}\s*$", t, re.M)
        if not m:
            errors.append(f"heading not found in {p}: ## {hl}")
            continue
        src_url = f"/assets/instruments/{Path(r['file']).name}"
        if src_url in t:
            inst_stats["already"] += 1
            continue
        alt = r["alt_text_suggestion"].strip()
        fig = mkfig(src_url, alt, 800, 600)
        # 插在標題行下方、第一段文字之前
        pos = m.end()
        # 取下一個非空白字元位置；直接在標題換行後插入
        after = t[pos:]
        if after.startswith("\r\n"):
            pos += 2
        elif after.startswith("\n"):
            pos += 1
        inst_ins[p].append({"pos": pos, "sidx": 0, "mode": "before", "fig": fig})
        inst_stats["added"] += 1
        # 英文 alt 對照表（頁面翻譯用）
        try:
            meta = t[:t.find("\n---", 4)] if t.startswith("---") else ""
            mm = re.search(r"^title_original:\s*(.+)$", meta, re.M)
            orig = mm.group(1).strip().strip('"').strip("'") if mm else r["title"]
            if not orig:
                orig = r["title"]
            inst_alts[alt] = f"{orig} — {inst_heading_en[r['heading'].strip()]} watercolor illustration"
        except Exception:
            pass

    print("paragraph rows:", len(para_rows), "instrument rows:", len(inst_rows))
    print("zh inserts:", stats["zh"], "en inserts:", stats["en"], "already:", stats["zh_already"], stats["en_already"])
    print("en unmatched (placed at section end/chapter end):", len(missing_en))
    print("  by course:", dict(Counter(x[0] for x in missing_en)))
    print("  top headings:", Counter(x[3] for x in missing_en).most_common(8))
    print("instrument inserts:", inst_stats["added"], "already:", inst_stats["already"])
    print("errors:", len(errors))
    for e in errors[:20]:
        print("  !", e)

    if not args.apply:
        print("dry run: no files changed")
        return 1 if errors else 0

    # ---------- 寫回檔案 ----------
    written = 0
    for p, ins in inserts_by_file.items():
        text = files_text[p]
        new = apply_inserts(text, ins)
        if new != text:
            p.write_text(new, encoding="utf-8")
            written += 1
    for p, ins in inst_ins.items():
        text = inst_text[p]
        new = apply_inserts(text, ins)
        if new != text:
            p.write_text(new, encoding="utf-8")
            written += 1

    # 英文樂器頁 alt 翻譯寫進各樂器的 page dictionary
    pages_dir = BASE / "content" / "en" / "_pages"
    for r in inst_rows:
        alt = r["alt_text_suggestion"].strip()
        if alt not in inst_alts:
            continue
        fp = pages_dir / f"instruments__{r['slug']}.json"
        import json
        d = json.loads(fp.read_text(encoding="utf-8")) if fp.exists() else {}
        if d.get(alt) != inst_alts[alt]:
            d[alt] = inst_alts[alt]
            fp.write_text(json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")

    print("copied images:", copied, "markdown files written:", written)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
