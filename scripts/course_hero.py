#!/usr/bin/env python3
"""Course chapter hero images (Muse.ai watercolor set, 256 chapters).

The image map lives in content/course_images.json (generated from the handoff
CSV); image files live under assets/<course>/<course>-chNN.webp.
No build step transforms them: the original 1280x960 webp files are used as-is.
"""
from __future__ import annotations

import html
import json
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
OUTPUT_DIR = BASE_DIR / "outputs" / "world-instruments-static"
DATA_FILE = BASE_DIR / "content" / "course_images.json"
SITE_BASE_PATH = os.environ.get("SITE_BASE_PATH", "").strip().strip("/")
SITE_BASE_PATH = f"/{SITE_BASE_PATH}" if SITE_BASE_PATH else ""

with open(DATA_FILE, encoding="utf-8") as _f:
    DATA = json.load(_f)


def entry(course_key: str, chapter: int):
    return DATA.get(course_key, {}).get(str(int(chapter)))


def resolve_asset(page_path: Path | None, rel: str) -> str:
    rel = rel.lstrip("/")
    if SITE_BASE_PATH:
        return f"{SITE_BASE_PATH}/{rel}"
    if page_path is None:
        return f"/{rel}"
    target = OUTPUT_DIR / rel
    url = os.path.relpath(target, page_path.parent).replace("\\", "/")
    return "/" + url if not url.startswith(".") else url


def hero_html(course_key: str, chapter: int, title: str, page_path: Path | None,
              lang: str = "zh", eager: bool = False, alt: str | None = None) -> str:
    item = entry(course_key, chapter)
    if not item:
        return ""
    src = resolve_asset(page_path, item["file"])
    if alt is None:
        if lang == "en":
            alt = f"{title} (hand-drawn watercolor illustration)"
        else:
            alt = item["alt_zh"]
    loading = "eager" if eager else "lazy"
    return (
        f'<figure class="chapter-hero">'
        f'<img src="{html.escape(src)}" alt="{html.escape(alt)}" '
        f'width="1280" height="960" loading="{loading}" decoding="async">'
        f'</figure>'
    )


def hero_file_exists(course_key: str, chapter: int) -> bool:
    item = entry(course_key, chapter)
    return bool(item and (BASE_DIR / item["file"]).exists())
