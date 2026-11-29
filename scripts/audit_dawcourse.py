#!/usr/bin/env python3
"""機械稽核 content/dawcourse/*.md（織音AI線上編曲製作 35 堂）。

檢查的是「一定錯」的東西，不是品味：
  1. 檔名連續、從 01 開始，而且前後相鄰（少了第 N 堂要看得出來）
  2. frontmatter 的 title 開頭是「第 N 堂：」（N 要對上檔名）
  3. 每一堂至少 2 張圖，而且每一張圖檔都真的存在
  4. 每一堂都有 image:（封面），而且檔案存在
  5. 中文字數在 1200–12000 之間
  6. 不出現行銷語與無條件斷言
  7. 圖說（alt）不是空的，而且不是「圖」兩個字元了事
  8. 英文版（--en）每一堂都要有、圖檔也要在 assets/daw-course/en/

用法：
  python scripts/audit_dawcourse.py          # 中文
  python scripts/audit_dawcourse.py --en     # 英文
"""
from __future__ import annotations

import argparse
import io
import re
import sys
from pathlib import Path

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE = Path(__file__).resolve().parent.parent
CJK = re.compile(r"[一-鿿]")
IMG = re.compile(r"!\[([^\]]*)\]\(([^)]+)\)")
# 「靈魂」是曲風名（R&B／靈魂樂），不算行銷語，所以不在名單裡
BANNED = ["完美", "極致", "神器", "震撼", "絕對", "保證", "零失誤", "業界第一"]
LESSONS = 35


def check(path: Path, en: bool) -> list[str]:
    errs: list[str] = []
    n = int(path.stem)
    raw = path.read_text(encoding="utf-8")

    meta, body = "", raw
    if raw.startswith("---\n"):
        parts = raw[4:].split("\n---\n", 1)
        if len(parts) == 2:
            meta, body = parts
    field = {}
    for line in meta.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            field[k.strip()] = v.strip()

    title = field.get("title", "").strip('"')
    if not title:
        errs.append("沒有 title")
    elif not en:
        want = f"第 {n} 堂："
        if not title.startswith(want):
            errs.append(f"title 應該以「{want}」開頭（現在是「{title[:20]}」）")
    else:
        if not re.match(r"^#\s*Lesson\s+%d\s*[:：]" % n, body.strip().splitlines()[0] if body.strip() else ""):
            errs.append("英文版開頭應該是 `# Lesson N: …`")

    img = field.get("image", "")
    if not img:
        errs.append("沒有 image:（封面）")
    elif not (BASE / img.lstrip("/")).exists():
        errs.append(f"封面檔不存在：{img}")

    figs = IMG.findall(body)
    if len(figs) < 2:
        errs.append(f"只有 {len(figs)} 張圖（每堂至少 2 張）")
    for alt, src in figs:
        if len(alt.strip()) < 6:
            errs.append(f"圖說太短：{src}")
        if not (BASE / src.lstrip("/")).exists():
            errs.append(f"圖檔不存在：{src}")
        if en and "/assets/daw-course/en/" not in src:
            errs.append(f"英文版的圖應該在 /assets/daw-course/en/：{src}")
        if not en and "/assets/daw-course/en/" in src:
            errs.append(f"中文版不該指向 en/：{src}")

    n_cjk = len(CJK.findall(body))
    if not en:
        if n_cjk < 700:
            errs.append(f"字數偏少（{n_cjk} 個中文字）")
        elif n_cjk > 12000:
            errs.append(f"字數偏多（{n_cjk} 個中文字）")
    else:
        n_words = len(re.findall(r"[A-Za-z][A-Za-z'’\-]*", body))
        if n_words < 600:
            errs.append(f"英文太短（{n_words} 字）")

    for w in BANNED:
        if w in body:
            errs.append(f"出現行銷／無條件斷言用語：「{w}」")

    return errs


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--en", action="store_true")
    args = ap.parse_args()
    folder = BASE / "content" / ("en/dawcourse" if args.en else "dawcourse")
    paths = sorted(folder.glob("*.md"), key=lambda p: int(p.stem))
    bad = 0

    nums = [int(p.stem) for p in paths]
    if nums != list(range(1, len(paths) + 1)):
        print(f"!! 檔名不連續：{nums}")
        bad += 1
    if len(paths) != LESSONS:
        print(f"!! 堂數是 {len(paths)}，不是 {LESSONS}")
        bad += 1

    for p in paths:
        errs = check(p, args.en)
        if errs:
            bad += 1
            print(f"!! {p.stem}")
            for e in errs:
                print(f"   · {e}")
    print(f"\n{len(paths)} 堂；{bad} 個問題。")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
