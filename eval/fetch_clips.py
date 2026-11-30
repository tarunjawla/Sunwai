"""Download a small, varied test set of Hindi / Hinglish clips from Hugging Face.

Only the chosen clips are downloaded (via the datasets-server rows API), not
the multi-GB datasets. Writes eval/data/<set>/<n>.<ext> and eval/data/manifest.jsonl.

Usage:  python3 -I eval/fetch_clips.py [--per-set 20]
"""

import argparse
import json
import os
import random
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"

# name, dataset, config, split, audio column, reference column, filter
SETS = [
    # Accented Hindi from 132 speakers in 83 districts; prefer unscripted speech.
    ("lahaja", "ai4bharat/Lahaja", "default", "test", "audio_filepath", "text",
     lambda r: r.get("scenario") != "Read"),
    # Read Hindi, phone-quality recordings.
    ("kathbath", "ai4bharat/Kathbath", "hindi", "valid", "audio_filepath", "text", None),
    # Hindi-English code-switched speech (OpenSLR-104 / MUCS), English in Latin script.
    ("hinglish", "ujs/hinglish", "default", "test", "audio", "sentence", None),
]
MAX_SECONDS = 25  # Sarvam REST accepts up to 30 s


def load_env():
    env_file = HERE.parent / ".env"
    for line in env_file.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def get_json(url, token):
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.load(res)


def fetch_rows(dataset, config, split, offset, token):
    q = urllib.parse.urlencode(
        {"dataset": dataset, "config": config, "split": split, "offset": offset, "length": 100}
    )
    return get_json(f"https://datasets-server.huggingface.co/rows?{q}", token)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--per-set", type=int, default=20)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()

    load_env()
    token = os.environ["HF_TOKEN"]
    rng = random.Random(args.seed)
    DATA.mkdir(exist_ok=True)
    manifest = []

    for name, dataset, config, split, audio_col, ref_col, keep in SETS:
        out_dir = DATA / name
        out_dir.mkdir(exist_ok=True)
        total = fetch_rows(dataset, config, split, 0, token)["num_rows_total"]
        picked, tries = 0, 0
        # Sample from several random pages so we get many different speakers.
        while picked < args.per_set and tries < 20:
            tries += 1
            page = fetch_rows(dataset, config, split, rng.randrange(0, max(1, total - 100)), token)
            rows = [r["row"] for r in page["rows"]]
            rng.shuffle(rows)
            for row in rows[:4]:
                if picked >= args.per_set:
                    break
                if keep and not keep(row):
                    continue
                if row.get("duration") and row["duration"] > MAX_SECONDS:
                    continue
                audio = row[audio_col]
                src = (audio[0] if isinstance(audio, list) else audio)["src"]
                ext = Path(urllib.parse.urlparse(src).path).suffix or ".wav"
                path = out_dir / f"{picked:03d}{ext}"
                req = urllib.request.Request(src, headers={"Authorization": f"Bearer {token}"})
                with urllib.request.urlopen(req, timeout=60) as res:
                    path.write_bytes(res.read())
                manifest.append({
                    "id": f"{name}/{picked:03d}",
                    "set": name,
                    "file": str(path.relative_to(HERE)),
                    "reference": row[ref_col],
                    "meta": {k: row[k] for k in ("scenario", "native_state", "gender", "duration") if k in row},
                })
                picked += 1
        print(f"{name}: {picked} clips")

    with open(DATA / "manifest.jsonl", "w") as f:
        for m in manifest:
            f.write(json.dumps(m, ensure_ascii=False) + "\n")
    print(f"Wrote {len(manifest)} clips to {DATA / 'manifest.jsonl'}")


if __name__ == "__main__":
    main()
