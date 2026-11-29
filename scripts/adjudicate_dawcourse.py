#!/usr/bin/env python3
"""裁判：把 factcheck_dawcourse.py 的三個角度合起來，逐條判 CONFIRMED／DISPUTED／REFUTED。

裁判看得到原文與三個角度的說法（彼此可能矛盾），要自己決定：
  CONFIRMED  真的錯，照 fix 改（裁判要給「正確說法」）
  DISPUTED   有爭議但不到錯（例如業界有兩派做法）→ 通常改成有條件的寫法
  REFUTED    審查員搞錯了 → 不要改

結果寫到 work/adjudicate-dawcourse/<file>.json。**這支腳本不改 content/**，
要不要動、怎麼動由人決定（模型給的 fix 常常只給片段或有簡體字）。

用法：
  python scripts/adjudicate_dawcourse.py [--files 07.md] [--force]
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import anthropic

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE_DIR = Path(__file__).resolve().parent.parent
SRC_DIR = BASE_DIR / "work" / "factcheck-dawcourse"
OUT_DIR = BASE_DIR / "work" / "adjudicate-dawcourse"
MODEL = os.environ.get("REWRITE_MODEL", "fast")
BATCH = 8                     # 一次判太多條會回出壞 JSON

SYSTEM = """你是這門 DAW 課程的技術主編，負責裁決事實審查員提出的問題。

背景：這是本站自製瀏覽器 DAW 的操作課程。描述「這個軟體本身」如何運作的句子
（面板選項、某效果器的固定延遲、某功能內部演的演算法）預設為真——除非審查員
指出它與課程其他地方自相矛盾。審查員常把「教學簡化」誤判成錯誤，請駁回那種。

對每一條給一個 verdict：
- CONFIRMED：確實會誤導讀者，必須改。你要給出可直接替換的句子（繁體中文，完整句子）。
- DISPUTED：業界有兩派以上做法，或只是不夠精確。給出「加條件」的改法。
- REFUTED：審查員搞錯了、或只是文風偏好。不要改。

輸出嚴格 JSON：
{"items":[{"i":0,"verdict":"CONFIRMED","fix":"正確說法（完整句子）","why":"一句話"}]}
不要有其他文字。"""

_client = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic(
            api_key=os.environ.get("ANTHROPIC_AUTH_TOKEN") or os.environ.get("ANTHROPIC_API_KEY"))
    return _client


def judge(issues: list[dict], body: str) -> list[dict]:
    out: list[dict] = []
    for start in range(0, len(issues), BATCH):
        chunk = issues[start:start + BATCH]
        lines = []
        for k, it in enumerate(chunk):
            lines.append(f"[{start + k}] 引文：{it.get('quote', '')}\n"
                         f"    章節：{it.get('section', '')}\n"
                         f"    審查員說：{it.get('why', '')}\n"
                         f"    審查員的改法：{it.get('fix', '')}")
        prompt = ("課程全文（用來確認引文與上下文）：\n\n" + body[:60000] +
                  "\n\n要裁決的項目：\n\n" + "\n\n".join(lines))
        try:
            resp = client().messages.create(
                model=MODEL, max_tokens=4000, temperature=0.1,
                thinking={"type": "enabled", "budget_tokens": 1500},
                system=SYSTEM, messages=[{"role": "user", "content": prompt}])
            text = next((b.text for b in resp.content if getattr(b, "type") == "text"), "").strip()
            if text.startswith("```"):
                text = text.split("```")[1]
            data = json.loads(text[text.find("{"): text.rfind("}") + 1])
            for it in data.get("items", []):
                k = int(it.get("i", -1))
                if 0 <= k < len(issues):
                    out.append({**issues[k], "verdict": it.get("verdict", "DISPUTED"),
                                "judge_fix": it.get("fix", ""), "judge_why": it.get("why", "")})
        except Exception as exc:  # noqa: BLE001
            for it in chunk:
                out.append({**it, "verdict": "DISPUTED", "judge_fix": "",
                            "judge_why": f"裁判失敗：{exc}"})
    return out


def run(path: Path, force: bool) -> dict:
    dest = OUT_DIR / path.name
    if dest.exists() and not force:
        return json.loads(dest.read_text(encoding="utf-8"))
    src = SRC_DIR / (path.stem + ".json")     # factcheck 寫的是「07.json」，不是「07.md.json」
    if not src.exists():
        return {"file": path.name, "skipped": "no factcheck result"}
    data = json.loads(src.read_text(encoding="utf-8"))
    issues = []
    for angle, items in data.get("by_angle", {}).items():
        for it in items:
            if it.get("kind") == "error" or not it.get("quote"):
                continue
            issues.append({**it, "angle": angle})
    body = path.read_text(encoding="utf-8")
    judged = judge(issues, body) if issues else []
    out = {"file": path.name, "title": data.get("title", ""), "items": judged}
    dest.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--files")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    paths = ([BASE_DIR / "content" / "dawcourse" / f.strip() for f in args.files.split(",")]
             if args.files else sorted((BASE_DIR / "content" / "dawcourse").glob("*.md")))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda p: run(p, args.force), paths))
    total = 0
    for r in results:
        c = sum(1 for i in r.get("items", []) if i["verdict"] == "CONFIRMED")
        d = sum(1 for i in r.get("items", []) if i["verdict"] == "DISPUTED")
        total += c
        print(f"{r['file']:<10} confirmed={c:>2} disputed={d:>2}")
    print(f"\n共 {total} 條 CONFIRMED。逐條看：{OUT_DIR.relative_to(BASE_DIR)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
