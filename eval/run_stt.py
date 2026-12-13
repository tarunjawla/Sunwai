"""Score Sarvam speech-to-text configurations on the downloaded test clips.

For every clip x configuration it records the transcript, word error rate
(WER), character error rate (CER) and latency, then writes:
  eval/results/clips.csv   one row per clip x configuration
  eval/results/summary.md  averages per test set, for the README / pitch deck

A "noisy" copy of the Lahaja and Hinglish clips is made with ffmpeg (pink
noise at roughly street/crowd level) to see how recognition holds up in a
loud demo hall. Cost: Sarvam bills ~Rs 0.49 per audio minute.

Usage:  python3 -I eval/run_stt.py [--configs v3:transcribe,v4:transcribe,v4:codemix]
"""

import argparse
import csv
import json
import os
import re
import subprocess
import time
import unicodedata
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
RESULTS = HERE / "results"
NOISY_SETS = {"lahaja", "hinglish"}


def load_env():
    for line in (HERE.parent / ".env").read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


# The hint words the app sends (backend/src/assistant/domain.ts). A mode ending in
# "+kt" sends them, to measure whether they help.
KEYTERMS = ["streetlight", "pothole", "drainage", "garbage", "complaint", "sector", "colony", "nagar nigam"]


def transcribe(path: Path, model: str, mode: str):
    """Multipart POST to Sarvam REST STT. Returns (transcript, seconds)."""
    boundary = uuid.uuid4().hex
    parts = []
    fields = [("model", model), ("mode", mode.removesuffix("+kt"))]
    if mode.endswith("+kt"):
        fields.append(("keyterms", json.dumps(KEYTERMS)))
    for name, value in fields:
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{path.name}"\r\n'
        f"Content-Type: application/octet-stream\r\n\r\n".encode()
        + path.read_bytes()
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode())
    req = urllib.request.Request(
        "https://api.sarvam.ai/speech-to-text",
        data=b"".join(parts),
        headers={
            "api-subscription-key": os.environ["SARVAM_API_KEY"],
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
    )
    for attempt in range(6):
        t0 = time.time()
        try:
            with urllib.request.urlopen(req, timeout=90) as res:
                body = json.load(res)
            return body.get("transcript", ""), time.time() - t0
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503) and attempt < 5:
                time.sleep(3 * (attempt + 1))
                continue
            return f"<error {e.code}: {e.read()[:200]!r}>", time.time() - t0
    return "<error>", 0.0


PUNCT = re.compile(r"[।॥.,!?;:\"'()\[\]{}\-–—…/]")


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFC", text).lower()
    text = re.sub(r"\[[^\]]*\]", " ", text)  # drop "[English]" glosses some references carry
    text = PUNCT.sub(" ", text)
    return " ".join(text.split())


def edit_distance(a, b) -> int:
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def error_rates(ref: str, hyp: str):
    r, h = normalize(ref), normalize(hyp)
    wer = edit_distance(r.split(), h.split()) / max(1, len(r.split()))
    cer = edit_distance(r.replace(" ", ""), h.replace(" ", "")) / max(1, len(r.replace(" ", "")))
    rs, hs = skeleton(r), skeleton(h)
    ser = edit_distance(rs, hs) / max(1, len(rs))
    return wer, cer, ser


# --- Script-independent "sounds-alike" comparison -------------------------
# Raw WER punishes "Healthcare" vs "हेल्थकेयर" or Latin-script Hinglish as
# fully wrong, although an LLM reading the transcript understands both. The
# skeleton reduces either script to its consonant sounds (vowels, aspiration
# and doubled letters dropped), so only genuinely misheard words count.
DEVANAGARI = {
    "क": "k", "ख": "k", "ग": "g", "घ": "g", "ङ": "n", "च": "c", "छ": "c", "ज": "j", "झ": "j",
    "ञ": "n", "ट": "t", "ठ": "t", "ड": "d", "ढ": "d", "ण": "n", "त": "t", "थ": "t", "द": "d",
    "ध": "d", "न": "n", "प": "p", "फ": "f", "ब": "b", "भ": "b", "म": "m", "य": "y", "र": "r",
    "ल": "l", "व": "v", "श": "s", "ष": "s", "स": "s", "ह": "h", "ं": "n", "ँ": "n", "ः": "h",
    "क़": "k", "ख़": "k", "ग़": "g", "ज़": "j", "फ़": "f", "ड़": "d", "ढ़": "d", "ऋ": "r",
}


def skeleton(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    out = []
    for word in text.split():
        if re.search(r"[ऀ-ॿ]", word):
            s = "".join(DEVANAGARI.get(ch, "") for ch in unicodedata.normalize("NFD", word)
                        if not ("ा" <= ch <= "्"))  # drop matras and virama
        else:
            s = word.lower()
            for a, b in (("ch", "c"), ("sh", "s"), ("ph", "f"), ("th", "t"), ("dh", "d"),
                         ("kh", "k"), ("gh", "g"), ("bh", "b"), ("jh", "j"), ("q", "k"),
                         ("x", "ks"), ("w", "v"), ("z", "j")):
                s = s.replace(a, b)
            s = re.sub(r"c(?=[^aeiouy]|$)", "k", s)
            s = re.sub(r"[^a-z0-9]", "", s)
            s = re.sub(r"[aeiou]", "", s)
        s = re.sub(r"(.)\1+", r"\1", s)
        if s:
            out.append(s)
    return "".join(out)


def make_noisy(src: Path) -> Path:
    dst = src.with_name(src.stem + ".noisy.wav")
    if not dst.exists():
        subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-y", "-i", str(src),
             "-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.06:seed=3",
             "-filter_complex", "[0:a]aresample=16000,aformat=channel_layouts=mono[s];"
             "[1:a]aresample=16000[n];[s][n]amix=inputs=2:duration=first:normalize=0",
             "-ar", "16000", "-ac", "1", str(dst)],
            check=True,
        )
    return dst


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--configs", default="saaras:v3:transcribe,saaras:v4:transcribe,saaras:v4:codemix")
    parser.add_argument("--noisy-configs", default="saaras:v4:transcribe,saaras:v4:codemix")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--fresh", action="store_true", help="ignore cached transcripts")
    args = parser.parse_args()
    load_env()
    RESULTS.mkdir(exist_ok=True)

    clips = [json.loads(l) for l in (DATA / "manifest.jsonl").read_text().splitlines()]
    jobs = []
    for cfg in args.configs.split(","):
        model, mode = cfg.rsplit(":", 1)
        for c in clips:
            jobs.append((c, HERE / c["file"], c["set"], model, mode))
    for cfg in args.noisy_configs.split(","):
        model, mode = cfg.rsplit(":", 1)
        for c in clips:
            if c["set"] in NOISY_SETS:
                jobs.append((c, make_noisy(HERE / c["file"]), c["set"] + "+noise", model, mode))

    # Reuse successful transcripts from earlier runs so re-scoring costs nothing.
    cache = {}
    if (RESULTS / "clips.csv").exists() and not args.fresh:
        for r in csv.DictReader(open(RESULTS / "clips.csv")):
            if not r["hypothesis"].startswith("<error"):
                cache[(r["id"], r["set"], r["model"], r["mode"])] = (r["hypothesis"], float(r["latency_s"]))
    todo = sum((c["id"], s, m, md) not in cache for c, _, s, m, md in jobs)
    print(f"{len(jobs)} transcriptions, {todo} new (the rest reused from the last run)...")

    def run(job):
        clip, path, set_name, model, mode = job
        key = (clip["id"], set_name, model, mode)
        hyp, secs = cache[key] if key in cache else transcribe(path, model, mode)
        wer, cer, ser = error_rates(clip["reference"], hyp)
        return {
            "id": clip["id"], "set": set_name, "model": model, "mode": mode,
            "wer": round(wer, 4), "cer": round(cer, 4), "sound_err": round(ser, 4),
            "latency_s": round(secs, 2), "reference": clip["reference"], "hypothesis": hyp,
        }

    with ThreadPoolExecutor(args.workers) as pool:
        rows = list(pool.map(run, jobs))

    with open(RESULTS / "clips.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    groups = {}
    for r in rows:
        groups.setdefault((r["set"], f'{r["model"]} / {r["mode"]}'), []).append(r)
    lines = [
        "# Speech-to-text results",
        "",
        f"{len(clips)} clips, {len(rows)} transcriptions. Lower is better.",
        "",
        "- **Sound error** is the main number: it compares how words sound, so Latin vs",
        "  Devanagari spelling and digits vs number words are not counted as mistakes.",
        "- WER/CER are the strict textbook scores, kept for reference.",
        "",
        "| Test set | Config | Clips | Sound error | WER | CER | Avg latency (s) | Failed |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for (set_name, cfg), rs in sorted(groups.items()):
        ok = [r for r in rs if not r["hypothesis"].startswith("<error")]
        avg = lambda k: sum(r[k] for r in ok) / max(1, len(ok))
        lines.append(
            f"| {set_name} | {cfg} | {len(rs)} | **{avg('sound_err'):.1%}** | {avg('wer'):.1%} | "
            f"{avg('cer'):.1%} | {avg('latency_s'):.2f} | {len(rs) - len(ok)} |"
        )
    (RESULTS / "summary.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
