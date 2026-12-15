"""
Build compact sharded offline EN-ZH dictionary (`dict/a.json` .. `dict/z.json`)
from open-source ECDICT (https://github.com/skywind3000/ECDICT, MIT License).

Selects ~25,000-30,000 highest-value English words (Oxford 3000, Collins 1-5,
ZK/GK/CET4/CET6/KY/TOEFL/IELTS/GRE, plus top BNC/FRQ frequency ranks)
and keeps total sharded JSON size lean (~1.5-2.0 MB across 26 lazy-loaded files).
"""

import csv
import json
import pathlib
import re
import sys
import urllib.request

ECDICT_URL = "https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv"
TARGET_MAX_WORDS = 26000
ROOT = pathlib.Path(__file__).resolve().parent.parent
DICT_DIR = ROOT / "dict"


def clean_translation(raw: str) -> str:
    if not raw:
        return ""
    lines = [ln.strip() for ln in raw.replace("\\n", "\n").splitlines() if ln.strip()]
    # Filter out noisy "[网络]" / "[人名]" lines unless no other lines exist
    core = [ln for ln in lines if not ln.startswith("[") and not ln.startswith("人名")]
    picked = (core or lines)[:2]
    joined = "\n".join(picked)
    if len(joined) > 85:
        joined = joined[:84].rstrip("；;，, ") + "…"
    return joined


def score_row(row: dict) -> float:
    score = 0.0
    if row.get("oxford") == "1":
        score += 500
    collins = int(row["collins"]) if (row.get("collins") or "").isdigit() else 0
    score += collins * 90

    tags = set((row.get("tag") or "").split())
    for t, w in (("zk", 260), ("gk", 240), ("cet4", 220), ("cet6", 200), ("ky", 180), ("toefl", 170), ("ielts", 170), ("gre", 130)):
        if t in tags:
            score += w

    bnc = int(row["bnc"]) if (row.get("bnc") or "").isdigit() else 0
    frq = int(row["frq"]) if (row.get("frq") or "").isdigit() else 0
    if 0 < bnc <= 35000:
        score += max(0.0, 400.0 - bnc / 90.0)
    if 0 < frq <= 35000:
        score += max(0.0, 400.0 - frq / 90.0)
    return score


def main():
    csv_path = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else (ROOT / "ecdict.csv")
    if not csv_path.exists():
        print(f"Downloading ECDICT MIT dataset from {ECDICT_URL} ...", flush=True)
        urllib.request.urlretrieve(ECDICT_URL, csv_path)
        print(f"Downloaded {csv_path.stat().st_size / 1024 / 1024:.1f} MB", flush=True)

    candidates = []
    seen = set()
    word_re = re.compile(r"^[a-z]{2,22}$")

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            w = (row.get("word") or "").strip().lower()
            if w in seen or not word_re.match(w):
                continue
            sc = score_row(row)
            if sc <= 0:
                continue
            tr = clean_translation(row.get("translation") or "")
            if not tr:
                continue
            ph = (row.get("phonetic") or "").strip()
            seen.add(w)
            candidates.append((sc, w, ph, tr))

    candidates.sort(key=lambda x: (-x[0], x[1]))
    selected = candidates[:TARGET_MAX_WORDS]

    shards = {chr(c): {} for c in range(ord("a"), ord("z") + 1)}
    for _, w, ph, tr in selected:
        if ph:
            shards[w[0]][w] = [ph, tr]
        else:
            shards[w[0]][w] = tr

    DICT_DIR.mkdir(parents=True, exist_ok=True)
    total_bytes = 0
    for letter, data in shards.items():
        # Sort keys alphabetically for clean diffs & better gzip compression
        ordered = dict(sorted(data.items()))
        out_file = DICT_DIR / f"{letter}.json"
        raw = json.dumps(ordered, ensure_ascii=False, separators=(",", ":"))
        out_file.write_text(raw, encoding="utf-8")
        total_bytes += len(raw.encode("utf-8"))

    print(f"Built 26 ECDICT shards: {len(selected)} words, total {total_bytes / 1024 / 1024:.2f} MB")


if __name__ == "__main__":
    main()
