#!/usr/bin/env python3
"""檢查 826 件樂器的 YouTube 影片是不是「這件樂器在演奏」。

站上每件樂器最多嵌兩支影片（frontmatter `youtube_ids`）。這些 ID 當初是用
「名稱 + musical instrument」搜尋、按觀看數取前兩名配上的（見
fetch_youtube.py），沒有逐支看過內容。結果就是：有的連結早已下架或禁止嵌入，
有的是教學、開箱、樂器比較、整段 AI 生成音樂，真正在演奏的反而沒被選中。

階段（每一步都寫快取，可以中斷重跑）：
  collect   抓每支影片的中繼資料 → work/instrument_videos.json
  judge     規則先刪掉一定不能用的，其餘交給模型判斷「是不是這件樂器在演奏」
            → work/instrument_video_verdicts.json
  fix       不合格的用 yt-dlp 搜替代，同樣用規則＋模型把關，寫回 frontmatter
  report    只印統計，不改任何東西

用法：
  python scripts/verify_instrument_videos.py collect
  python scripts/verify_instrument_videos.py judge
  python scripts/verify_instrument_videos.py fix [--files a.md] [--dry-run]
  python scripts/verify_instrument_videos.py report
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import anthropic

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE_DIR = Path(__file__).resolve().parent.parent
CONTENT_DIR = BASE_DIR / "content" / "instruments"
WORK_DIR = BASE_DIR / "work"
META_FILE = WORK_DIR / "instrument_videos.json"
VERDICT_FILE = WORK_DIR / "instrument_video_verdicts.json"
CAND_FILE = WORK_DIR / "instrument_video_candidates.json"

MODEL = os.environ.get("REWRITE_MODEL", "fast")
WORKERS = 8
JUDGE_WORKERS = 4      # 平行的模型呼叫數
TARGET = 2                       # 每件樂器最多嵌兩支
MIN_SEC, MAX_SEC = 45, 4 * 3600  # 太短是 shorts，太長是十小時循環

# 標題出現這些，幾乎可以確定不是「這件樂器在演奏」。
BAD_TITLE = [
    "tutorial", "lesson", "how to", "learn to", "masterclass", "explained",
    "reaction", "review", "unboxing", "backing track", "karaoke", "play along",
    "sheet music", "midi", "synthesia", "ai generated", "ai cover", "8-bit",
    "1 hour", "10 hours", "3 hours", "loop", "full album", "podcast",
    "interview", "documentary", "trailer", "teaser", "sample pack", "vst",
    "plugin", "kontakt", "top 10", "top 5", "types of", "buying guide",
    "vs ", "comparison", "asmr", "sleep music", "study music",
    "教學", "開箱", "評測", "比較", "伴奏", "純音樂合輯", "合集", "廣告",
    "十分鐘學會", "一小時", "白噪音", "助眠", "冥想音樂",
]

# 頻道名出現這些＝自動生成或唱片公司轉檔，不是有人拿著樂器在演奏。
BAD_CHANNEL = ["topic", "auto-generated", "vevo", "records", "- topic"]

CJK = re.compile(r"[一-鿿]")
VID = re.compile(r"[A-Za-z0-9_-]{11}")

_last = [0.0]
_lock = threading.Lock()


def rate_wait(rate: float = 0.0) -> None:
    if rate <= 0:
        return
    with _lock:
        elapsed = time.time() - _last[0]
        if elapsed < rate:
            time.sleep(rate - elapsed)
        _last[0] = time.time()


# ── 讀寫 ──────────────────────────────────────────────────────────────
def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def save_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")


def parse_frontmatter(text: str) -> dict:
    if not text.startswith("---"):
        return {}
    fm = text.split("---", 2)[1]
    meta = {}
    for line in fm.splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.strip()
    return meta


def set_field(text: str, field: str, value: str) -> str:
    """改一行 frontmatter；value 是空字串就把那一行整個刪掉。"""
    if re.search(rf"^{field}:", text, re.MULTILINE):
        if value == "":
            return re.sub(rf"^{field}:.*\n?", "", text, count=1, flags=re.MULTILINE)
        return re.sub(rf"^{field}:.*$", f"{field}: {value}", text, count=1, flags=re.MULTILINE)
    if not value:
        return text
    before, sep, after = text.partition("\n---\n")
    return before + f"\n{field}: {value}" + sep + after if sep else text


def load_instruments(files: list[str] | None = None) -> list[dict]:
    paths = ([CONTENT_DIR / f for f in files] if files
             else sorted(CONTENT_DIR.glob("*.md")))
    out = []
    for p in paths:
        if not p.exists():
            print(f"  找不到 {p.name}")
            continue
        text = p.read_text(encoding="utf-8")
        meta = parse_frontmatter(text)
        raw_ids = meta.get("youtube_ids") or ""
        # 有十來個檔案的欄位被寫成 Python 清單（youtube_ids: ['8W2x…']），
        # 站的解析器只認 11 碼，整串會被丟掉、變成沒有影片。這裡先把 ID 撈乾淨。
        cleaned = re.sub(r"[\[\]'\"]", " ", raw_ids)
        ids = [v for v in re.split(r"[,\s]+", cleaned) if VID.fullmatch(v)]
        out.append({
            "slug": p.stem,
            "path": p,
            "text": text,
            "title_zh": meta.get("title_zh", p.stem),
            "title_original": meta.get("title_original", ""),
            "playing_method": meta.get("playing_method", ""),
            "category": meta.get("frontend_class", ""),
            "ids": ids,
            "ids_dirty": " ".join(ids) != " ".join(raw_ids.split()),
        })
    return out


# ── YouTube ───────────────────────────────────────────────────────────
# --dump-json 每支要吐 70 KB 再解析，換成 --print 只要一行，快一倍以上。
# 欄位順序固定，描述放最後（裡面可能有 tab／換行，用 split(maxsplit=9) 接住）。
PRINT_FMT = "\t".join([
    "%(title)s", "%(channel)s", "%(duration)s", "%(view_count)s",
    "%(availability)s", "%(age_limit)s", "%(playable_in_embed)s",
    "%(live_status)s", "%(upload_date)s", "%(description).400s",
])


_RETRY = object()   # 暫時失敗（限流／斷線／要求登入），這次不要寫進快取

TRANSIENT_HINTS = ("429", "too many requests", "timed out", "timeout",
                   "urlopen error", "connection", "not a bot", "sign in to confirm",
                   "please sign in", "403 forbidden")


def is_transient(err: str) -> bool:
    """這個錯誤是「等一下再試」而不是「影片沒了」。"""
    err = (err or "").lower()
    return any(k in err for k in TRANSIENT_HINTS)


def inspect(vid: str) -> dict | None:
    """一支影片的中繼資料；確認下架／私人回 None，暫時失敗回 _RETRY。"""
    for attempt in range(2):
        rate_wait(0.15 if attempt == 0 else 2.0)
        try:
            proc = subprocess.run(
                ["yt-dlp", f"https://www.youtube.com/watch?v={vid}", "--no-download",
                 "--ignore-no-formats-error",   # 只要中繼資料，不需要真的挑格式
                 # 預設的 web client 現在會被擋（Sign in to confirm you're not a bot），
                 # 長度與觀看數也會變成 NA；換 android／web_safari 就正常。
                 "--extractor-args", "youtube:player_client=android,web_safari",
                 "--no-warnings", "--quiet", "--socket-timeout", "20", "--print", PRINT_FMT],
                capture_output=True, text=True, timeout=90, encoding="utf-8",
            )
            line = proc.stdout.strip().splitlines()
            if not line:
                # 「抓不到」有兩種：影片真的下架（要記成 dead），還是被限流／斷線／
                # 要求登入證明不是機器人（要留著下次再試）。分不出來就別寫進快取，
                # 否則一次限流會把幾百支好影片永久標成死連結。
                if is_transient(proc.stderr or ""):
                    return _RETRY
                continue
            parts = line[0].split("\t", 9)
            if len(parts) < 10:
                continue

            # --ignore-no-formats-error 會讓 yt-dlp 對不存在的影片回一筆
            # 「youtube video #<id>」的假資料（頻道 NA），那是死連結不是影片。
            if parts[0].startswith("youtube video #") or parts[1] in ("NA", ""):
                return None

            def num(raw):
                try:
                    return int(float(raw))
                except (TypeError, ValueError):
                    return 0

            embed = parts[6]
            return {
                "title": parts[0],
                "channel": parts[1],
                "duration": num(parts[2]),
                "views": num(parts[3]),
                "availability": None if parts[4] in ("NA", "None", "") else parts[4],
                "age_limit": num(parts[5]),
                "embed": None if embed in ("NA", "None", "") else embed == "True",
                "live": None if parts[7] in ("NA", "None", "") else parts[7],
                "upload_date": "" if parts[8] == "NA" else parts[8],
                "desc": parts[9],
            }
        except Exception:
            pass
    return None


def search(query: str, limit: int = 8) -> list[str]:
    rate_wait(1.5)
    try:
        out = subprocess.run(
            ["yt-dlp", f"ytsearch{limit}:{query}", "--flat-playlist",
             "--print", "%(id)s", "--no-warnings", "--quiet", "--socket-timeout", "20"],
            capture_output=True, text=True, timeout=90, encoding="utf-8",
        ).stdout
        return [x.strip() for x in out.splitlines() if VID.fullmatch(x.strip())]
    except Exception:
        return []


# ── 規則 ──────────────────────────────────────────────────────────────
def rule_reject(info: dict | None) -> str:
    """不用問模型就知道不能用的情況；回傳理由，合格回空字串。"""
    if info is None:
        return "找不到影片（下架或私人）"
    if info["availability"] not in (None, "public"):
        return f"非公開（{info['availability']}）"
    if info["age_limit"]:
        return "年齡限制"
    if info["embed"] is False:
        return "禁止嵌入"
    if info["live"] in ("is_live", "is_upcoming", "was_live"):
        return "直播"
    if not (MIN_SEC <= info["duration"] <= MAX_SEC):
        return f"長度 {info['duration']} 秒不在範圍"
    title = info["title"].lower()
    if any(b in title for b in BAD_TITLE):
        return "標題像教學／開箱／循環／軟體音源"
    channel = info["channel"].lower()
    if any(b in channel for b in BAD_CHANNEL):
        return "頻道像自動生成或轉檔"
    return ""


def terms_for(inst: dict) -> list[str]:
    """這件樂器可能被寫成的名字（給模型與搜尋用）。"""
    words = []
    for key in ("title_original", "title_zh"):
        raw = inst.get(key, "")
        for part in re.split(r"[・／/()（）,，、]", raw):
            part = part.strip()
            if len(part) >= 2:
                words.append(part)
        if raw.strip():
            words.append(raw.strip())
    return list(dict.fromkeys(words))


def norm(text: str) -> str:
    """比對用的正規化：去掉聲調符號、標點，全小寫。

    「Đàn bầu」「Dan Bau」「dan-bau」在標題裡可能是任何一種寫法。
    """
    import unicodedata
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"[^0-9a-z一-鿿]+", " ", text.casefold())


def text_gate(inst: dict, info: dict | None) -> bool:
    """便宜的第一道篩：標題／頻道／描述連樂器名字都沒有，就不用花模型錢。

    寧可漏掉幾支（那一格就先空著），也不要把「同名不同物」的影片嵌上去——
    Angélique Kidjo、Agust D 的〈Haegeum〉都是這樣混進來的。
    """
    if not info:
        return False
    hay = norm(" ".join([info["title"], info["channel"], info["desc"][:200]]))
    for term in terms_for(inst):
        t = norm(term).strip()
        if len(t) >= 3 and t in hay:
            return True
        # 中文名只有兩三個字，逐字比對太寬，用整串
        if CJK.search(term) and len(term) >= 2 and term in info["title"]:
            return True
    return False


def search_queries(inst: dict) -> list[str]:
    # 「Ney / Nai」「Shamisen (Tsugaru)」這種寫法直接丟進搜尋會撈到完全無關的東西
    # （Ney / Nai 會搜到 America's Got Talent 的 Nene Royal）。只取第一個名字。
    orig = re.split(r"[/(（]", inst["title_original"])[0].strip() or inst["title_zh"]
    zh = inst["title_zh"]
    qs = [f"{orig} solo performance", f"{orig} traditional music live"]
    if CJK.search(zh):
        qs.append(f"{zh} 演奏")
    if CJK.search(orig):
        qs.append(f"{orig} 演奏")
    return list(dict.fromkeys(qs))


# ── 模型判定 ───────────────────────────────────────────────────────────
JUDGE_SYSTEM = """你是世界樂器百科的影片策展人。讀者點下示範影片，期待看到這件樂器
真的被人演奏、聽得到它的聲音。你的任務是逐一判斷給定的影片是否符合。

不合格（verdict = "no"）：
  · 教學、開箱、評測、樂器比較、純買賣或廣告（店面導覽、規格介紹、試彈幾下）
    ※ 由樂器行或製琴師上傳、但內容是一整首完整演奏的，仍然算合格——
      「Ana Vidovic plays Asturias on a Jim Redgate guitar」是演奏，不是廣告。
  · KTV／伴奏／純伴奏帶、MIDI／軟體音源／合成器 preset 展示、AI 生成或 AI 翻唱
  · 十小時循環、直播存檔、Podcast、紀錄片、電影或遊戲片段
  · 影片主角其實是另一件樂器（同名不同物、或只是背景配樂）
  · 標題與描述都看不出跟這件樂器有關

合格（verdict = "play"）：
  · 有人拿著這件樂器演奏（獨奏、合奏、樂團裡的獨奏段落都算）
  · 或明確是這件樂器的獨奏錄音

看不出來就給 "unsure"，並在 reason 寫為什麼。reason 用 12 字內中文。

輸出格式：**一行一筆**的 JSON 物件，不要外層陣列、不要程式碼區塊、不要其他文字：
{"id": "給你的 id", "verdict": "play", "reason": "十字內中文"}"""


def llm_judge(batch: list[dict]) -> dict:
    """batch: [{id, instrument, terms, title, channel, duration, desc}]"""
    client = anthropic.Anthropic()
    lines = []
    for b in batch:
        lines.append(json.dumps({
            "id": b["id"],
            "instrument": b["instrument"],
            "also_called": b["terms"],
            "video_title": b["title"],
            "channel": b["channel"],
            "duration_sec": b["duration"],
            "description": b["desc"][:280],
        }, ensure_ascii=False))
    prompt = "以下是 %d 筆待判斷的影片：\n%s" % (len(batch), "\n".join(lines))
    out = {}
    for attempt in range(3):
        try:
            r = client.messages.create(
                model=MODEL, max_tokens=2500,
                system=[{"type": "text", "text": JUDGE_SYSTEM}],
                messages=[{"role": "user", "content": prompt}],
            )
            text = "".join(getattr(b, "text", "") for b in r.content if getattr(b, "type", "") == "text")
            # 一行一筆的 JSON：就算回覆被 max_tokens 截斷，前面幾筆還是救得回來。
            # （之前要求「一個大 JSON 物件」，12 筆就爆 1,800 tokens，整批解析失敗，
            #   全部變成「模型沒有回覆」。）
            for line in text.splitlines():
                line = line.strip().rstrip(",")
                if not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                vid_key = str(obj.get("id") or "").strip()
                if vid_key:
                    out[vid_key] = {"verdict": str(obj.get("verdict", "")).lower(),
                                    "reason": str(obj.get("reason", ""))[:40]}
            if out:
                return out
        except Exception as exc:
            print(f"    llm error: {type(exc).__name__} {str(exc)[:120]}")
            time.sleep(1 + attempt)
    return out


def vkey(slug: str, vid: str) -> str:
    """判定結果的鍵：同一支影片可能被配給不同樂器（1666 支裡有 236 支重複），
    用 vid 單獨當鍵會把「對 A 樂器不合格」的判定套到 B 上面。"""
    return f"{slug}::{vid}"


def judge_items(items: list[dict], verdicts: dict, tag: str = "",
                save_to: Path | None = None) -> None:
    """把 items（每筆含 inst + vid + info）分批丟給模型，結果寫進 verdicts。

    每批（10 支）就存一次檔——上一次跑到一半被系統中止，25 分鐘的判定全部丟掉，
    就是因為只在大功告成時才寫檔。
    """
    todo = [it for it in items if it.get("info")]
    chunks = [todo[i:i + 10] for i in range(0, len(todo), 10)]

    def run(chunk):
        batch = [{
            "id": vkey(it["inst"]["slug"], it["vid"]),
            "instrument": f'{it["inst"]["title_zh"]}（{it["inst"]["title_original"]}）',
            "terms": terms_for(it["inst"])[:6],
            "title": it["info"]["title"],
            "channel": it["info"]["channel"],
            "duration": it["info"]["duration"],
            "desc": it["info"]["desc"],
        } for it in chunk]
        got = llm_judge(batch)
        missing = [b for b in batch if b["id"] not in got]
        if missing:                      # 被截斷或漏掉的，只補問那幾筆
            got.update(llm_judge(missing))
        return chunk, got

    # 一個模型呼叫要 20–40 秒，序列跑 2,900 支要三小時；開四個並行。
    done = 0
    with ThreadPoolExecutor(JUDGE_WORKERS) as ex:
        for chunk, got in ex.map(run, chunks):
            for it in chunk:
                key = vkey(it["inst"]["slug"], it["vid"])
                v = got.get(key) or {}
                verdicts[key] = {
                    "verdict": str(v.get("verdict", "unsure")).lower(),
                    "reason": str(v.get("reason", "模型沒有回覆"))[:40],
                }
            done += len(chunk)
            if save_to:
                save_json(save_to, verdicts)
            print(f"   {tag} 判定 {done}/{len(todo)}", flush=True)


# ── 階段 ──────────────────────────────────────────────────────────────
def cmd_collect(args) -> None:
    insts = load_instruments(args.files)
    ids = list(dict.fromkeys(v for i in insts for v in i["ids"]))
    meta = load_json(META_FILE)
    todo = [v for v in ids if v not in meta]
    print(f"影片 {len(ids)} 支（快取已有 {len(ids) - len(todo)}），要抓 {len(todo)}")

    def work(vid):
        info = inspect(vid)
        with _lock:
            meta[vid] = info
            if len(meta) % 50 == 0:
                save_json(META_FILE, meta)
                print(f"   已抓 {len(meta)} 支", flush=True)
        return vid

    with ThreadPoolExecutor(WORKERS) as ex:
        list(ex.map(work, todo))
    save_json(META_FILE, meta)
    dead = sum(1 for v in ids if meta.get(v) is None)
    print(f"完成：{len(ids)} 支，抓不到 {dead} 支")


def verdict_of(inst: dict, vid: str, verdicts: dict) -> dict:
    return verdicts.get(vkey(inst["slug"], vid)) or {}


def decide_keep(inst: dict, verdicts: dict) -> list[str]:
    return [v for v in inst["ids"] if verdict_of(inst, v, verdicts).get("verdict") == "play"]


def judge_pending(insts: list[dict], meta: dict, verdicts: dict, tag: str) -> None:
    """把這批樂器名下、還沒判過的影片先過規則，過關的再問模型。"""
    items = []
    for inst in insts:
        for vid in inst["ids"]:
            key = vkey(inst["slug"], vid)
            if key in verdicts:
                continue
            reason = rule_reject(meta.get(vid))
            if reason:
                verdicts[key] = {"verdict": "dead", "reason": reason}
            else:
                items.append({"inst": inst, "vid": vid, "info": meta.get(vid)})
    print(f"   規則先刪 {sum(1 for i in insts for v in i['ids'] if verdict_of(i, v, verdicts).get('verdict') == 'dead')} 支，"
          f"剩 {len(items)} 支要問模型")
    if items:
        judge_items(items, verdicts, tag=tag, save_to=VERDICT_FILE)


def cmd_judge(args) -> None:
    insts = load_instruments(args.files)
    meta = load_json(META_FILE)
    verdicts = {} if args.force else load_json(VERDICT_FILE)
    judge_pending(insts, meta, verdicts, "judge")
    save_json(VERDICT_FILE, verdicts)
    print_report(insts, verdicts)


def need_instruments(insts: list[dict], verdicts: dict) -> list[dict]:
    """哪些樂器還缺「確認在演奏」的影片（或欄位格式壞掉要重寫）。"""
    return [i for i in insts if len(decide_keep(i, verdicts)) < TARGET or i["ids_dirty"]]


def gated_candidates(insts: list[dict], cands: dict, meta: dict) -> dict:
    """文字篩只是省錢用的：某件樂器的候選全被篩掉時就整批放行。

    「Pablo Sáinz-Villegas performs Rodrigo's Concierto de Aranjuez」的標題
    沒有「classical guitar」六個字，但那是古典吉他最重要的錄音之一——篩太嚴
    會把整個古典吉他的影片清空，寧可多花幾次模型呼叫。
    """
    out = {}
    for i in insts:
        pool = cands.get(i["slug"], [])
        keep = [v for v in pool if text_gate(i, meta.get(v))]
        out[i["slug"]] = keep or pool
    return out


def cmd_search(args) -> None:
    """① 搜尋候選。先一個查詢取 8 名，結果太少才補第二個查詢。

    候選要逐支抓中繼資料、逐支問模型，名額開太大會跑到天亮；--limit 可以分批。
    """
    insts = load_instruments(args.files)
    verdicts = load_json(VERDICT_FILE)
    cands = load_json(CAND_FILE)
    need = need_instruments(insts, verdicts)
    todo = [i for i in need if i["slug"] not in cands]
    print(f"需要補影片 {len(need)} 件，還沒搜尋 {len(todo)} 件")
    if args.limit:
        todo = todo[:args.limit]

    def find(inst):
        queries = search_queries(inst)
        got = search(queries[0], 8) if queries else []
        if len(got) < 4 and len(queries) > 1:
            got += search(queries[1], 8)
        return inst["slug"], list(dict.fromkeys(got))

    with ThreadPoolExecutor(3) as ex:
        for n, (slug, got) in enumerate(ex.map(find, todo), 1):
            cands[slug] = got
            if n % 10 == 0:
                save_json(CAND_FILE, cands)
                print(f"   搜尋 {n}/{len(todo)}", flush=True)
    save_json(CAND_FILE, cands)
    print(f" 這次搜尋 {len(todo)} 件，累計 {len(cands)} 件有候選清單")


def cmd_fetch(args) -> None:
    """② 抓候選影片的中繼資料（平行，抓過的不重抓）。"""
    insts = load_instruments(args.files)
    verdicts = load_json(VERDICT_FILE)
    cands = load_json(CAND_FILE)
    meta = load_json(META_FILE)
    need = need_instruments(insts, verdicts)
    fresh = list(dict.fromkeys(
        # 原片與候選都要：原片若因為先前限流被誤判成死連結、已從快取刪掉，
        # 這裡也要一起補回來，不然它會被當成「抓不到」再判死一次。
        v for i in need for v in (i["ids"] + cands.get(i["slug"], [])) if v not in meta))
    print(f"待抓候選中繼資料 {len(fresh)} 支")
    if args.limit:
        fresh = fresh[:args.limit]

    def grab(vid):
        return vid, inspect(vid)

    retry = 0
    with ThreadPoolExecutor(WORKERS) as ex:
        for n, (vid, info) in enumerate(ex.map(grab, fresh), 1):
            if info is _RETRY:
                retry += 1        # 暫時失敗：不寫快取，下一批再試
            else:
                meta[vid] = info
            if n % 200 == 0:
                save_json(META_FILE, meta)
                print(f"   抓 {n}/{len(fresh)}", flush=True)
    save_json(META_FILE, meta)
    print(f" 完成 {len(fresh)} 支（暫時失敗 {retry} 支，下次再試），"
          f"中繼資料快取共 {len(meta)} 支")


def cmd_pick(args) -> None:
    """③ 文字篩 → 規則 → 模型判定。--limit 以「樂器」為單位分批。"""
    insts = load_instruments(args.files)
    meta = load_json(META_FILE)
    verdicts = load_json(VERDICT_FILE)
    cands = load_json(CAND_FILE)
    need = need_instruments(insts, verdicts)
    gated = gated_candidates(need, cands, meta)
    raw_total = sum(len(cands.get(i["slug"], [])) for i in need)
    print(f"候選 {raw_total} 支，過文字篩 {sum(len(v) for v in gated.values())} 支")
    todo = [i for i in need
            if any(vkey(i["slug"], v) not in verdicts for v in gated[i["slug"]])]
    print(f"還有候選沒判定的樂器 {len(todo)} 件")
    if args.limit:
        todo = todo[:args.limit]
    judge_pending([dict(i, ids=gated[i["slug"]]) for i in todo], meta, verdicts, "候選")
    save_json(VERDICT_FILE, verdicts)


def plan_changes(insts: list[dict], verdicts: dict, cands: dict, meta: dict) -> list[dict]:
    """④ 選片：留合格的原片，不足的用通過的候選補；補不到就空著。"""
    gated = gated_candidates(insts, cands, meta)
    changes = []
    for inst in need_instruments(insts, verdicts):
        keep = decide_keep(inst, verdicts)[:TARGET]
        dropped = [v for v in inst["ids"] if v not in keep]
        new_ids = list(keep)
        for v in gated.get(inst["slug"], []):
            if len(new_ids) >= TARGET:
                break
            if v not in new_ids and verdict_of(inst, v, verdicts).get("verdict") == "play":
                new_ids.append(v)
        if not new_ids:
            # 一支都找不到時，原本只是「看不出來」的留著——它沒有被判定成教學、
            # 別件樂器或死連結，清空整格對讀者不會比較好。
            for v in dropped:
                if verdict_of(inst, v, verdicts).get("verdict") == "unsure":
                    new_ids.append(v)
                    break
        if new_ids != inst["ids"] or inst["ids_dirty"]:
            changes.append({"slug": inst["slug"], "old": inst["ids"], "new": new_ids,
                            "dropped": dropped,
                            "why": {v: verdict_of(inst, v, verdicts).get("reason", "")
                                    for v in dropped}})
    return changes


def cmd_apply(args) -> None:
    """⑤ 依快取選片並寫回 md（--dry-run 只印不寫）。"""
    insts = load_instruments(args.files)
    verdicts = load_json(VERDICT_FILE)
    cands = load_json(CAND_FILE)
    meta = load_json(META_FILE)
    changes = plan_changes(insts, verdicts, cands, meta)
    save_json(WORK_DIR / "instrument_video_changes.json", changes)
    for ch in changes:
        print(f"   {ch['slug']:<26} {' '.join(ch['old']) or '—'} → {' '.join(ch['new']) or '—'}",
              flush=True)
    filled = sum(len(c["new"]) for c in changes)
    print(f"會動 {len(changes)} 件樂器，換完後這些樂器共有 {filled} 支影片")
    if args.dry_run:
        return
    by_slug = {i["slug"]: i for i in insts}
    for ch in changes:
        inst = by_slug[ch["slug"]]
        inst["path"].write_text(set_field(inst["text"], "youtube_ids", " ".join(ch["new"])),
                                encoding="utf-8")
    print(f"已寫回 {len(changes)} 個 md 檔（清單在 work/instrument_video_changes.json）")


def cmd_fix(args) -> None:
    """一次跑完 search → fetch → pick → apply。"""
    cmd_search(args)
    cmd_fetch(args)
    cmd_pick(args)
    cmd_apply(args)


def print_report(insts: list[dict], verdicts: dict) -> None:
    from collections import Counter
    c = Counter()
    for inst in insts:
        for v in inst["ids"]:
            c[verdict_of(inst, v, verdicts).get("verdict", "未判")] += 1
    total = sum(c.values())
    print(f"影片 {total} 支：" + "、".join(f"{k} {v}" for k, v in c.most_common()))
    bad = [(i["slug"], v, verdict_of(i, v, verdicts).get("reason", "未判"))
           for i in insts for v in i["ids"]
           if verdict_of(i, v, verdicts).get("verdict") not in ("play", None)]
    print(f"需要處理的樂器：{len({b[0] for b in bad})} 件")
    for slug, vid, why in bad[:20]:
        print(f"   {slug:<28} {vid}  {why}")


def cmd_report(args) -> None:
    insts = load_instruments(args.files)
    print_report(insts, load_json(VERDICT_FILE))


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("phase", choices=["collect", "judge", "search", "fetch", "pick",
                                      "apply", "fix", "report"])
    ap.add_argument("--files", help="只處理這幾個 md（逗號分隔）")
    ap.add_argument("--dry-run", action="store_true", help="apply 只印不寫回 md")
    ap.add_argument("--force", action="store_true", help="judge 重判已判過的")
    ap.add_argument("--limit", type=int, default=0, help="這次最多處理幾件／幾支（分批跑）")
    args = ap.parse_args(argv)
    if args.files:
        args.files = [f.strip() for f in args.files.split(",") if f.strip()]
    {"collect": cmd_collect, "judge": cmd_judge, "search": cmd_search,
     "fetch": cmd_fetch, "pick": cmd_pick, "apply": cmd_apply,
     "fix": cmd_fix, "report": cmd_report}[args.phase](args)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
