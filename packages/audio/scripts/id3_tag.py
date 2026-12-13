"""ID3 helper for scripts/tag-apply.ts, built on mutagen (pip install mutagen).

The TypeScript script does the bucket work (download, backup, upload); this file only reads and
writes tags, with mutagen doing the ID3 work. Run it with `python3 -I`.

  read  <files.json>                         -> JSON: the ID3v2 frames of each file
  apply <job.json>                           -> JSON: tag one file and check the result

`read` takes a JSON list of paths. A path may hold only the start of an MP3 (its tag block): the
frames are read from the ID3v2 header and nothing else.

`apply` takes {"src", "dst", "entry", "cover", "carryOver", "keep", "keepExcept"}: `entry` is one plan entry
(src/tag-plan.ts `TagPlanEntry`), `cover` is {path, sha256} or null. It copies src to dst, replaces
dst's ID3v2 tag with exactly the planned frames (ID3v2.3), writes an ID3v1 tag from them, and checks
that the audio between the tags is byte-for-byte unchanged and that reading the tags back gives the
plan. Prints {"ok", "errors", ...}; never raises on a bad file.
"""

import hashlib
import json
import shutil
import sys

from mutagen.id3 import (
    APIC,
    COMM,
    ID3,
    TALB,
    TCON,
    TIT2,
    TLAN,
    TPE1,
    TPE2,
    TPOS,
    TRCK,
    TXXX,
    Encoding,
    ID3NoHeaderError,
)
from mutagen.mp3 import MP3

TEXT_FRAMES = {
    "TPE1": TPE1,
    "TPE2": TPE2,
    "TALB": TALB,
    "TIT2": TIT2,
    "TRCK": TRCK,
    "TPOS": TPOS,
    "TCON": TCON,
    "TLAN": TLAN,
}


def enc(text):
    """Latin-1 where it fits (what old players read best), else UTF-16 (ID3v2.3 has no UTF-8)."""
    try:
        text.encode("latin-1")
        return Encoding.LATIN1
    except UnicodeEncodeError:
        return Encoding.UTF16


def audio_bounds(data):
    """(start, end) of what follows the ID3v2 tag(s) and precedes an ID3v1 tag."""
    start = 0
    while data[start : start + 3] == b"ID3" and len(data) >= start + 10:
        s = data[start + 6 : start + 10]
        size = (s[0] << 21) | (s[1] << 14) | (s[2] << 7) | s[3]
        footer = 10 if data[start + 5] & 0x10 else 0
        start += 10 + size + footer
    end = len(data)
    if end - start >= 128 and data[end - 128 : end - 125] == b"TAG":
        end -= 128
    return start, end


def audio_sha(path):
    with open(path, "rb") as f:
        data = f.read()
    a, b = audio_bounds(data)
    return hashlib.sha256(data[a:b]).hexdigest(), a, len(data) - b


def frames_of(tags):
    """Frames as {key: [texts]} (APIC as mime/type/bytes/sha256, PRIV as its owner)."""
    out = {}
    for key, frame in tags.items():
        if key.startswith("APIC"):
            val = "%s type%d %dB %s" % (frame.mime, frame.type, len(frame.data), hashlib.sha256(frame.data).hexdigest())
        elif key.startswith("PRIV"):
            key, val = "PRIV:" + frame.owner, "%dB" % len(frame.data)
        elif hasattr(frame, "text"):
            val = "\n".join(str(t) for t in frame.text)
        elif hasattr(frame, "url"):
            val = frame.url
        else:
            val = repr(frame)[:200]
        out.setdefault(key, []).append(val)
    return out


def read_tags(path):
    # ID3v1 is not read: mutagen would turn its fields into v2 frames, and the archive's ID3v1
    # comments hold Hebrew saved in the wrong encoding.
    try:
        return ID3(path, load_v1=False)
    except ID3NoHeaderError:
        return None


def cmd_read(paths):
    result = {}
    for p in paths:
        try:
            tags = read_tags(p)
            result[p] = {"version": None if tags is None else "2.%d" % tags.version[1], "frames": {} if tags is None else frames_of(tags)}
        except Exception as e:  # a broken tag is a finding, not a crash
            result[p] = {"error": repr(e)}
    return result


def carried_comments(old, carry_over, planned_lines):
    """Hand-written descriptions in the old tag that the new COMM keeps."""
    lines = []
    if old is None:
        return lines
    for key, frame in old.items():
        name = key.split(":")[0]
        wanted = (name == "COMM" and "COMM" in carry_over) or (key.lower() == "txxx:comment" and "TXXX:comment" in carry_over)
        if not wanted:
            continue
        # iTunes writes machine data into COMM (iTunNORM, iTunSMPB, …): not a description.
        if name == "COMM" and getattr(frame, "desc", "").startswith("iTun"):
            continue
        for t in frame.text:
            t = str(t).strip()
            if t and t not in planned_lines and t not in lines:
                lines.append(t)
    return lines


def kept_frames(old, keep, keep_except):
    """Old frames copied unchanged (publisher attribution), minus listed wrong values."""
    out = []
    if old is None:
        return out
    for key, frame in old.items():
        name = key.split(":")[0]
        if name not in keep:
            continue
        value = getattr(frame, "url", None) or "\n".join(str(t) for t in getattr(frame, "text", []))
        if value.strip() == "" or value in keep_except.get(name, []):
            continue
        out.append(frame)
    return out


# A fixed, small padding: mutagen's default leaves about 1% of the file size (tens of KB) free.
def padding(_info):
    return 1024


def build_tag(entry, cover_bytes, extra_lines, kept):
    f = entry["frames"]
    tag = ID3()
    for name, cls in TEXT_FRAMES.items():
        if name in f:
            tag.add(cls(encoding=enc(f[name]), text=[f[name]]))
    if "TXXX:HEBREW_YEAR" in f:
        v = f["TXXX:HEBREW_YEAR"]
        tag.add(TXXX(encoding=enc(v), desc="HEBREW_YEAR", text=[v]))
    lines = list(f["COMM"]) + extra_lines
    if lines:
        text = "\n".join(lines)
        tag.add(COMM(encoding=enc(text), lang=f["TLAN"], desc="", text=[text]))
    for frame in kept:
        tag.add(frame)
    if cover_bytes is not None:
        tag.add(APIC(encoding=Encoding.LATIN1, mime="image/jpeg", type=3, desc="", data=cover_bytes))
    tag.update_to_v23()
    return tag, lines


def expected_keys(entry, has_comment, has_cover, kept):
    f = entry["frames"]
    keys = {n for n in TEXT_FRAMES if n in f}
    if "TXXX:HEBREW_YEAR" in f:
        keys.add("TXXX:HEBREW_YEAR")
    if has_comment:
        keys.add("COMM::" + f["TLAN"])
    if has_cover:
        keys.add("APIC:")
    keys.update(f.HashKey for f in kept)
    return keys


def cmd_apply(job):
    errors = []
    src, dst, entry = job["src"], job["dst"], job["entry"]
    cover_bytes = None
    if job.get("cover"):
        with open(job["cover"]["path"], "rb") as fh:
            cover_bytes = fh.read()
        if hashlib.sha256(cover_bytes).hexdigest() != job["cover"]["sha256"]:
            return {"ok": False, "errors": ["cover file does not match the plan's sha256"]}

    before_sha, before_head, before_tail = audio_sha(src)
    old = read_tags(src)
    old_frames = {} if old is None else frames_of(old)
    old_version = None if old is None else "2.%d" % old.version[1]
    try:
        before_len = MP3(src).info.length
    except Exception as e:
        return {"ok": False, "errors": ["source is not a readable MP3: %r" % e]}

    extra = carried_comments(old, job.get("carryOver", []), list(entry["frames"]["COMM"]))
    kept = kept_frames(old, job.get("keep", []), job.get("keepExcept", {}))
    shutil.copyfile(src, dst)
    tag, lines = build_tag(entry, cover_bytes, extra, kept)
    tag.save(dst, v1=2, v2_version=3, padding=padding)

    # ---- check what was written
    after_sha, after_head, after_tail = audio_sha(dst)
    if after_sha != before_sha:
        errors.append("audio bytes changed")
    with open(dst, "rb") as fh:
        head = fh.read(10)
        fh.seek(-128, 2)
        v1 = fh.read(128)
    if head[:3] != b"ID3" or head[3] != 3:
        errors.append("written tag is not ID3v2.3")
    if v1[:3] != b"TAG":
        errors.append("no ID3v1 tag written")
    elif v1[127] != 101:
        errors.append("ID3v1 genre is %d, not 101 (Speech)" % v1[127])
    back = ID3(dst)
    got = set(back.keys())
    want = expected_keys(entry, bool(lines), cover_bytes is not None, kept)
    if got != want:
        errors.append("frames %s, expected %s" % (sorted(got), sorted(want)))
    f = entry["frames"]
    for name in TEXT_FRAMES:
        if name in f and name in back and str(back[name].text[0]) != f[name]:
            errors.append("%s reads back %r, planned %r" % (name, str(back[name].text[0]), f[name]))
    if lines and "COMM::" + f["TLAN"] in back and str(back["COMM::" + f["TLAN"]].text[0]) != "\n".join(lines):
        errors.append("COMM does not read back as written")
    if cover_bytes is not None and "APIC:" in back and back["APIC:"].data != cover_bytes:
        errors.append("cover does not read back as written")
    try:
        after_len = MP3(dst).info.length
        if abs(after_len - before_len) > 0.05:
            errors.append("duration %.2f s, was %.2f s" % (after_len, before_len))
    except Exception as e:
        errors.append("tagged file is not a readable MP3: %r" % e)

    return {
        "ok": not errors,
        "errors": errors,
        "audioSha256": before_sha,
        "oldVersion": old_version,
        "oldTagBytes": before_head,
        "oldV1": before_tail == 128,
        "newTagBytes": after_head,
        "oldFrames": old_frames,
        "carried": extra,
        "kept": sorted(f.HashKey for f in kept),
        "durationSec": round(before_len, 3),
    }


def main():
    mode, arg = sys.argv[1], sys.argv[2]
    with open(arg, encoding="utf-8") as fh:
        payload = json.load(fh)
    out = cmd_read(payload) if mode == "read" else cmd_apply(payload)
    json.dump(out, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
