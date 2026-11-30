"""把 Hugging Face 上的模型同步進 assets/ai-models.json（網址、大小、SHA-256、分組）。

為什麼
------
GitHub Release 的下載網址沒有 CORS 標頭，網頁不能直接下載，只能請使用者手動下載再選檔。
Hugging Face 有（實測 huggingface.co 回傳 Access-Control-Allow-Origin、轉址到 *.cdn.hf.co 也是 *），
所以 2026-11-29 起模型改放 HF，網站按一下就能自動下載、驗證、存進瀏覽器。

用法
----
    python scripts/sync_hf_models.py            # 讀 HF、改 assets/ai-models.json
    python scripts/sync_hf_models.py --check    # 只比對，不寫檔

做的事
  1. 既有條目（Fun-ASR、MeloTTS、OpenVoice、V5）：url 換成 HF 的鏡像，原本的 GitHub 網址留在 mirror 欄位當備援
     （雜湊不變——鏡像是同一個檔，HF 那邊用 LFS 的 sha256 再核對一次）
  2. ACE-Step：讀 HF 上的 browser_manifest.json，45 個檔＋兩個 tokenizer 檔，分成三組（bundle）：
       acestep-core   文字生成整首歌（必裝）
       acestep-edit   翻唱／重繪（要分析現有音檔時才裝：audio_tokenizer、vae_encoder）
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import urllib.request

BASE = pathlib.Path(__file__).resolve().parent.parent
MANIFEST = BASE / "assets" / "ai-models.json"
HF_USER = "nextdoor20250726"
REPO_ACE = f"{HF_USER}/zhiyin-acestep"
REPO_MODELS = f"{HF_USER}/zhiyin-models"


def hf_url(repo: str, path: str) -> str:
    return f"https://huggingface.co/{repo}/resolve/main/{path}"


def hf_tree(repo: str) -> dict[str, dict]:
    """HF 檔案樹（含 LFS 的 sha256 與大小）。"""
    out = {}
    todo = [""]
    while todo:
        sub = todo.pop()
        u = f"https://huggingface.co/api/models/{repo}/tree/main" + (f"/{sub}" if sub else "")
        for e in json.load(urllib.request.urlopen(u)):
            if e["type"] == "directory":
                todo.append(e["path"])
            else:
                lfs = e.get("lfs") or {}
                out[e["path"]] = {"size": lfs.get("size", e.get("size")), "sha256": lfs.get("oid")}
    return out


def small_sha(repo: str, path: str) -> str:
    """不是 LFS 的小檔：HF 不給 sha256，自己下載算。"""
    import hashlib
    return hashlib.sha256(urllib.request.urlopen(hf_url(repo, path)).read()).hexdigest()


# ACE-Step 各檔的說明與分組（沒列到的歸 core）
ACE_EDIT = {"audio_tokenizer.onnx", "vae_encoder.onnx"}
# round5 的 fp16 文字編碼器匯出是壞的（第 0 列全 0、跟官方 Qwen3 cosine 0.23）→ 不要放進清單；
# 改回 q8 版（cosine 0.9988），HF 上兩個檔都還在。
ACE_SKIP = {"qwen3_text_f16.onnx"}
ACE_EXTRA = {"qwen3_text_q8.onnx": "文字編碼器 Qwen3（8-bit）"}
ACE_NAMES = {

    "text_embed_i8.bin": "文字詞向量表（int8）",
    "text_embed_scale.bin": "文字詞向量表縮放",
    "cond_lyric_q4.onnx": "歌詞與風格編碼（int4）",
    "timbre_silence_f32.bin": "預設音色向量",
    "silence_latent_f32.bin": "靜音參考",
    "lm_head_q4.onnx": "作曲 LM 輸出層（int4）",
    "lm_embed_i8.bin": "作曲 LM 詞向量表（int8）",
    "lm_embed_scale.bin": "作曲 LM 詞向量表縮放",
    "lm_config.json": "作曲 LM 設定",
    "fsq_decode.onnx": "音樂碼解碼",
    "detokenizer.onnx": "音樂碼展開",
    "audio_tokenizer.onnx": "音檔轉音樂碼（翻唱用）",
    "dit_in_q4.onnx": "DiT 輸入層（int4）",
    "dit_out_q4.onnx": "DiT 輸出層（int4）",
    "vae_decoder.onnx": "聲音解碼器 VAE",
    "vae_encoder.onnx": "聲音編碼器 VAE（翻唱／重繪用）",
    "lm_tokenizer/vocab.json": "分詞表",
    "lm_tokenizer/merges.txt": "分詞合併規則",
}


def ace_name(f: str) -> str:
    if f in ACE_EXTRA:
        return ACE_EXTRA[f]
    if f in ACE_NAMES:
        return ACE_NAMES[f]
    if f.startswith("lm_block_"):
        return f"作曲 LM 第 {int(f[9]) + 1} 段（int4）"
    if f.startswith("dit_layer_"):
        return f"DiT 第 {int(f[10:12]) + 1} 層（int4）"
    return f


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    cur = json.loads(MANIFEST.read_text(encoding="utf-8"))

    # 1. 既有條目 → HF 鏡像
    tm = hf_tree(REPO_MODELS)
    for k, e in cur.items():
        if e.get("acestep"):
            continue
        f = e["file"]
        h = tm.get(f)
        if not h:
            print(f"  ⚠ {REPO_MODELS} 沒有 {f}，{k} 維持原網址")
            continue
        if h["sha256"] != e["sha256"] or h["size"] != e["size"]:
            print(f"  ✗ {k}：HF 上的 {f} 跟清單的雜湊／大小不同，不換")
            continue
        if "github.com" in e.get("url", ""):
            e["mirror"] = e["url"]
        e["url"] = hf_url(REPO_MODELS, f)

    # 2. ACE-Step
    ta = hf_tree(REPO_ACE)
    bm = json.load(urllib.request.urlopen(hf_url(REPO_ACE, "browser_manifest.json")))
    for k in [k for k, e in cur.items() if e.get("acestep")]:
        del cur[k]
    files = [(m["file"], m["bytes"], m["sha256"]) for m in bm if m["file"] not in ACE_SKIP]
    for f in ACE_EXTRA:                       # 清單以外、但一定要有的檔（HF 檔案樹上有）
        h = ta.get(f)
        if not h or not h.get("sha256"):
            print(f"  ✗ HF 上找不到 {f} 或沒有 sha256")
            bad0 = True
        else:
            files.append((f, h["size"], h["sha256"]))
    for f in ("lm_tokenizer/vocab.json", "lm_tokenizer/merges.txt"):
        h = ta[f]
        files.append((f, h["size"], h["sha256"] or small_sha(REPO_ACE, f)))
    bad = 0
    for f, size, sha in files:
        h = ta.get(f)
        if not h or h["size"] != size or (h["sha256"] and h["sha256"] != sha):
            print(f"  ✗ HF 上的 {f} 跟 browser_manifest 不符：{h}")
            bad += 1
            continue
        key = "ace-" + f.replace("lm_tokenizer/", "tok-").rsplit(".", 1)[0].replace("_", "-")
        cur[key] = {
            "name": "ACE-Step " + ace_name(f),
            "file": f.split("/")[-1],
            "size": size,
            "sha256": sha,
            "url": hf_url(REPO_ACE, f),
            "license": "Apache-2.0（ACE-Step 1.5）",
            "group": "acestep-edit" if f in ACE_EDIT else "acestep-core",
            "acestep": True,
        }
    if bad:
        print(f"有 {bad} 個檔不符，沒有寫入")
        return 1
    n_core = sum(1 for e in cur.values() if e.get("group") == "acestep-core")
    s_core = sum(e["size"] for e in cur.values() if e.get("group") == "acestep-core")
    s_edit = sum(e["size"] for e in cur.values() if e.get("group") == "acestep-edit")
    print(f"ACE-Step：core {n_core} 檔 {s_core/1e9:.2f} GB、edit {s_edit/1e9:.2f} GB；其他 {sum(1 for e in cur.values() if not e.get('acestep'))} 個模型改用 HF")
    if a.check:
        return 0
    MANIFEST.write_text(json.dumps(cur, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print("寫入", MANIFEST)
    return 0


if __name__ == "__main__":
    sys.exit(main())
