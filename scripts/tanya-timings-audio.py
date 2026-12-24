#!/usr/bin/env python3
"""Corrects the start times in packages/app-data/tanya-timings.json against the audio.

  python3 scripts/tanya-timings-audio.py --text <seforim_offline checkout> --cache <dir>

`npm run tanya:timings` takes its times from the transcripts, whose segments can be long, so a
start can be seconds off. This finds the opening words of each reading in the sound itself, with a
speech model that scores letters (MMS forced aligner, 317 MB, kept in the cache folder with the
audio). A start moves only when those words fit the audio better than 12 other phrases of the
Tanya do, and by a few seconds at most.

Needs ffmpeg, numpy and onnxruntime. Rewrites the file in place; see docs/tanya-timings.md.
"""

import argparse
import concurrent.futures
import hashlib
import json
import random
import re
import shutil
import subprocess
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent.parent
TIMINGS = ROOT / "packages/app-data/tanya-timings.json"
MEDIA = "https://media.emunas.com/"
MODEL_URL = "https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/onnx/model_int8.onnx"
MODEL_SHA256 = "2eb5c3d2f6db2ef476aa7a7e1e5800145973e9064eb5292b1b9b8ada1207712a"

RATE = 16000
FRAME = 0.02  # seconds per model output
BEFORE, AFTER = 4.0, 3.0  # how far a start may move
CLIP = 14.0
WORDS = 7
DECOYS = 12

LETTER_ID = dict(a=4, b=20, d=16, f=27, g=17, h=18, k=14, l=15, m=13, n=7, p=21, r=12, s=11, t=10, v=24, z=26)
VOWEL_IDS = [4, 5, 6, 8, 9, 19]  # a i e o u y
CONSONANTS = {
    "ב": "v", "ג": "g", "ד": "d", "ז": "z", "ח": "kh", "ט": "t", "כ": "kh", "ך": "kh", "ל": "l", "מ": "m",
    "ם": "m", "נ": "n", "ן": "n", "ס": "s", "פ": "f", "ף": "f", "צ": "ts", "ץ": "ts", "ק": "k", "ר": "r",
    "ש": "sh", "ת": "s",
}  # fmt: skip
HARD = {"ב": "b", "כ": "k", "פ": "p", "ת": "t"}
VOWEL = re.compile("[\u05b1-\u05bb]")
POINT = re.compile("[\u05b0-\u05bd\u05bf\u05c1\u05c2\u05c7]")


def letters(word):
    """The word as the model spells it. Every vowel is `a`: the accent varies, so any vowel may fill it."""
    out = ""
    i = 0
    while i < len(word):
        c = word[i]
        j = i + 1
        while j < len(word) and POINT.match(word[j]):
            j += 1
        points = word[i + 1 : j]
        vowel = "a" if VOWEL.search(points) else ""
        dagesh = "\u05bc" in points
        if c == "ו":
            if "\u05b9" in points or (dagesh and not vowel):
                out += "a"
            elif vowel or "\u05b0" in points:
                out += "v" + vowel
        elif c in CONSONANTS:
            hard = HARD.get(c) if dagesh else None
            out += (hard or ("s" if "\u05c2" in points else CONSONANTS[c])) + vowel
        else:
            out += vowel
        i = j
    return re.sub("a+", "a", out)


def consonants(word):
    """How many sounds soundsOfText (scripts/lib/line-match.ts) gives the word."""
    n = 0
    for m in re.finditer("([א-ת])([\u05b0-\u05bd\u05bf\u05c1\u05c2\u05c7]*)", word):
        if m[1] == "ו":
            n += "\u05bc" not in m[2] and bool(re.search("[\u05b0-\u05b8\u05bb]", m[2]))
        else:
            n += m[1] in CONSONANTS
    return n


def words(text):
    return re.sub(r"\[[^\]]*\]", "", text).replace("־", " ").split()


def opening(text, start):
    """The letters of the first words from the sound offset `start` on."""
    at, out = 0, []
    for w in words(text):
        if at >= start - 1 and letters(w):
            out.append(letters(w))
        at += consonants(w)
    return "".join(out[:WORDS])


def frames(session, samples):
    """Log-probabilities per frame, relative to the frame's best letter, with the vowels pooled."""
    x = (samples - samples.mean()) / (samples.std() + 1e-7)
    y = session.run(None, {session.get_inputs()[0].name: x[None].astype(np.float32)})[0][0]
    y = y - np.logaddexp.reduce(y, axis=1, keepdims=True)
    y[:, 4] = np.logaddexp.reduce(y[:, VOWEL_IDS], axis=1)
    y[:, VOWEL_IDS[1:]] = -20
    return y - y.max(axis=1, keepdims=True)


def fit(cost, phrases, first, last):
    """The best place for each phrase starting in frames first..last: (score per letter, start frame).

    The phrases have equal lengths. CTC states: letters at odd positions, blanks between.
    """
    n = len(phrases[0])
    ids = np.zeros((len(phrases), 2 * n + 1), int)
    ids[:, 1::2] = [[LETTER_ID[c] for c in p] for p in phrases]
    skip = np.zeros_like(ids, bool)  # from letter to letter, without a blank
    skip[:, 3::2] = ids[:, 3::2] != ids[:, 1:-2:2]
    score = np.full(ids.shape, -1e9)
    begun = np.zeros(ids.shape, int)
    best = np.full(len(phrases), -1e9)
    start = np.zeros(len(phrases), int)
    for f in range(len(cost)):
        new, nb = score.copy(), begun.copy()
        up = score[:, :-1] > new[:, 1:]
        new[:, 1:][up], nb[:, 1:][up] = score[:, :-1][up], begun[:, :-1][up]
        up = skip[:, 2:] & (score[:, :-2] > new[:, 2:])
        new[:, 2:][up], nb[:, 2:][up] = score[:, :-2][up], begun[:, :-2][up]
        if first <= f <= last:
            up = new[:, 1] < 0
            new[up, 1], nb[up, 1] = 0, f
        new[:, 0] = -1e9
        score, begun = new + cost[f][ids], nb
        up = score[:, -2] > best
        best[up], start[up] = score[up, -2], begun[up, -2]
    return best / n, start


def fetch(url, path):
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        # The media host refuses Python's own user agent.
        request = urllib.request.Request(url, headers={"User-Agent": "emunas-pipeline"})
        with urllib.request.urlopen(request) as response, part.open("wb") as out:
            shutil.copyfileobj(response, out)
        part.rename(path)
    return path


def correct(entry, texts, cache, session):
    """Moves the starts of one class; returns (class id, starts found, moves in seconds)."""
    meta = json.loads((ROOT / "data/derived/shiurim" / entry["id"] / "meta.json").read_text())
    key = meta["recordings"][0]["recording"]["audioKey"]
    mp3 = fetch(MEDIA + urllib.parse.quote(key), cache / f"{entry['id']}.mp3")
    decoded = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", mp3, "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"], check=True, capture_output=True
    ).stdout
    audio = np.frombuffer(decoded, np.int16) / 32768
    rng = random.Random(entry["id"])
    pool = sorted(texts)
    moves = []
    for r in entry["lines"]:
        phrase = opening(texts[r["line"]], r["from"])
        if len(phrase) < 8:
            continue
        others = []
        while len(others) < DECOYS:
            line = rng.choice(pool)
            other = "".join(letters(w) for w in words(texts[line])[2:14])
            if line != r["line"] and len(other) >= len(phrase):
                others.append(other[: len(phrase)])
        at = max(0.0, r["start"] - BEFORE)
        clip = audio[int(at * RATE) : int((at + CLIP) * RATE)]
        scores, starts = fit(frames(session, clip), [phrase, *others], 0, int((r["start"] + AFTER - at) / FRAME))
        if scores[0] > scores[1:].max():
            heard = round(at + float(starts[0]) * FRAME, 2)
            moves.append(heard - r["start"])
            r["start"] = heard
            r["end"] = max(r["end"], heard)
    entry["lines"].sort(key=lambda r: r["start"])
    return entry["id"], moves


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--text", type=Path, required=True)
    args.add_argument("--cache", type=Path, required=True)
    args.add_argument("--jobs", type=int, default=4)
    args = args.parse_args()

    model = fetch(MODEL_URL, args.cache / "mms-forced-aligner-int8.onnx")
    if hashlib.sha256(model.read_bytes()).hexdigest() != MODEL_SHA256:
        raise SystemExit(f"{model} is not the expected model")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(str(model), options, providers=["CPUExecutionProvider"])

    texts = {}
    for part in ("part-i-likkutei-amarim-compilers-foreword", "part-i-likkutei-amarim"):
        file = json.loads((args.text / "lib/books/tanya" / f"{part}.json").read_text())
        texts.update((line["id"], line["text"]) for s in file["sections"] for line in s["lines"])

    timings = json.loads(TIMINGS.read_text())
    found, moves = 0, []
    with concurrent.futures.ThreadPoolExecutor(args.jobs) as pool:
        for class_id, m in pool.map(lambda c: correct(c, texts, args.cache, session), timings["classes"]):
            total = len(next(c for c in timings["classes"] if c["id"] == class_id)["lines"])
            print(f"{class_id}: found {len(m)} of {total}", flush=True)
            found += len(m)
            moves += [abs(x) for x in m]
    rows = ",\n".join(json.dumps(c, ensure_ascii=False, separators=(",", ":")) for c in timings["classes"])
    TIMINGS.write_text('{"version":1,"classes":[\n' + rows + "\n]}\n")
    all_ = sum(len(c["lines"]) for c in timings["classes"])
    print(f"{found} of {all_} found in the audio; moved by {np.median(moves):.2f} s (median), {np.percentile(moves, 90):.2f} s (90%)")


if __name__ == "__main__":
    main()
