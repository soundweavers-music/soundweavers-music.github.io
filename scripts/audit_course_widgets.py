#!/usr/bin/env python3
"""檢查「每一章都有互動小工具」。

走過建置好的站，對每個課程底下的章節頁數一數 `data-cw` 出現幾次：
0 → 這章沒有互動；2 以上 → 重複掛了。順便列出每種工具用在哪幾章。

    python scripts/audit_course_widgets.py

離開碼 1 表示有章節缺互動，部署前可以先擋。
"""
from __future__ import annotations

import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent / "outputs" / "world-instruments-static"

# 章節頁的相對路徑樣式（不含結尾的 index.html）。theory 是 /theory/<階段>/<章>/。
ZH = {
    "theory": r"^theory/ch\d+/$",          # 章在 ch1..ch40；theory/1..8 是階段頁
    "vocal": r"^vocal/\d+/$",
    "digitalmusic": r"^digitalmusic/\d+/$",
    "guitar": r"^guitar/ch\d+/$",
    "ukulele": r"^ukulele/ch\d+/$",
    "songwriting": r"^songwriting/ch\d+/$",
    "mandolin": r"^mandolin/[^/]+/$",
    "dawcourse": r"^tools/daw/learn/[^/]+/$",
}
EN = {
    "theory_en": r"^en/theory/ch\d+/$",
    "vocal_en": r"^en/vocal/ch\d+/$",
    "digitalmusic_en": r"^en/digitalmusic/ch\d+/$",
    "guitar_en": r"^en/guitar/ch\d+/$",
    "ukulele_en": r"^en/ukulele/ch\d+/$",
    "songwriting_en": r"^en/songwriting/ch\d+/$",
    "mandolin_en": r"^en/mandolin/[^/]+/$",
    "dawcourse_en": r"^en/dawcourse/ch\d+/$",
}

CW_RE = re.compile(r'<div class="cw" data-cw="([a-z]+)"')


def pages(pattern: re.Pattern) -> list[Path]:
    found = []
    for idx in BASE.rglob("index.html"):
        rel = idx.relative_to(BASE).as_posix()[: -len("index.html")]
        if pattern.match(rel):
            found.append(idx)
    return sorted(found)


def main() -> int:
    if not BASE.exists():
        print("找不到建置輸出：%s（先跑 build_static_site.py）" % BASE)
        return 2
    bad: list[tuple[str, Path, int]] = []
    kinds: dict[str, Counter] = defaultdict(Counter)
    total = 0
    for course, pattern in {**ZH, **EN}.items():
        rx = re.compile(pattern)
        found = pages(rx)
        print("%-16s %3d 章" % (course, len(found)))
        for idx in found:
            html = idx.read_text(encoding="utf-8")
            kinds_found = CW_RE.findall(html)
            total += 1
            if not 1 <= len(kinds_found) <= 2:   # 少數章節刻意放兩個
                bad.append((course, idx, len(kinds_found)))
            for k in kinds_found:
                kinds[course][k] += 1
    print()
    for course in sorted(kinds):
        print("%-16s %s" % (course, dict(kinds[course].most_common())))
    print()
    if bad:
        print("有問題的章節：")
        for course, idx, n in bad:
            print("  %-16s %s（%d 個）" % (course, idx.relative_to(BASE), n))
        return 1
    print("%d 個章節頁，每個剛好一個互動小工具。" % total)
    return 0


if __name__ == "__main__":
    sys.exit(main())
