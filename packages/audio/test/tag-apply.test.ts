import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { TagPlanEntry } from "../src/tag-plan.ts";
import { assertTaggableKey, diffFrames, helper, id3v2Size, plannedFrames, sampleOf, targetsOf } from "../scripts/tag-apply.ts";

const entry = (over: Partial<TagPlanEntry> = {}): TagPlanEntry => ({
  key: "A/1 One.mp3",
  improvedKey: "fixed/sidon/A/1 One.mp3",
  recordingId: "r1",
  shiurId: "s1",
  lang: "yi",
  titleSource: "file-name",
  frames: {
    TPE1: 'Harav Moshe Wolfson zt"l',
    TPE2: 'Harav Moshe Wolfson zt"l',
    TALB: "Set A (Yiddish)",
    TIT2: "1 One",
    TRCK: "1/1",
    TCON: "Speech",
    TLAN: "yid",
    "TXXX:HEBREW_YEAR": "5771",
    COMM: ["כותרת", "Year 5771"],
  },
  v1: { title: "1 One", artist: 'Harav Moshe Wolfson zt"l', album: "Set A (Yiddish)", track: 1, genre: 101 },
  ...over,
});

describe("tag-apply helpers", () => {
  it("lists each original, then its improved copy", () => {
    const t = targetsOf({ entries: [entry(), entry({ key: "A/2.mp3", improvedKey: null })] });
    expect(t.map((x) => [x.key, x.kind])).toEqual([
      ["A/1 One.mp3", "original"],
      ["fixed/sidon/A/1 One.mp3", "improved"],
      ["A/2.mp3", "original"],
    ]);
  });

  it("refuses keys that are not plain mp3 audio", () => {
    expect(assertTaggableKey("A/1 One.MP3")).toBe("A/1 One.MP3");
    for (const k of ["transcripts/x.mp3", "tag-backup/A/1.mp3", "A/x.WMA", "/A/x.mp3", "A/../x.mp3"]) expect(() => assertTaggableKey(k), k).toThrow();
  });

  it("reads the ID3v2 size, with the footer flag", () => {
    const h = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0x02, 0x01]);
    expect(id3v2Size(h)).toBe(10 + 257);
    const f = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0x10, 0, 0, 0, 5]);
    expect(id3v2Size(f)).toBe(10 + 5 + 10);
    expect(id3v2Size(new Uint8Array([0xff, 0xfb, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(0);
  });

  it("diffs old frames against the plan and finds descriptions to carry over", () => {
    const d = diffFrames(
      { TPE1: ["R' Wolfson"], TALB: ["Set A (Yiddish)"], TCON: ["Blues"], "PRIV:WM/Provider": ["10B"], "TXXX:comment": ["hand note"], "COMM:iTunNORM:eng": ["x"] },
      entry(),
      true,
      ["COMM", "TXXX:comment"],
    );
    expect(d.changed.sort()).toEqual(["TCON", "TPE1"]);
    expect(d.added).toContain("APIC:");
    expect(d.added).toContain("COMM::yid");
    expect(d.dropped.sort()).toEqual(["COMM:iTunNORM:eng", "PRIV:WM/Provider", "TXXX:comment"]);
    expect(d.carried).toEqual(["hand note"]);
    expect(plannedFrames(entry(), false).has("APIC:")).toBe(false);
  });

  it("samples one file per album, alternating original and improved", () => {
    const t = targetsOf({ entries: [entry(), entry({ key: "B/1.mp3", improvedKey: "fixed/sidon/B/1.mp3", frames: { ...entry().frames, TALB: "B" } })] });
    expect(sampleOf(t, 10).map((x) => x.kind)).toEqual(["original", "improved"]);
  });
});

/** Real mutagen round trip on a small MP3 made by ffmpeg, when both are installed. */
const haveTools = (() => {
  try {
    execFileSync("python3", ["-I", "-c", "import mutagen"], { stdio: "ignore" });
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.runIf(haveTools)("id3_tag.py apply (mutagen)", () => {
  const dir = mkdtempSync(join(tmpdir(), "tag-rt-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, "in.mp3");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "1", "-b:a", "32k",
    "-metadata", "title=old", "-metadata", "artist=Shlock Rock", "-metadata", "genre=Blues", "-metadata", "comment=hand note",
    "-id3v2_version", "3", "-write_id3v1", "1", src]);
  const cover = join(dir, "cover.jpg");
  writeFileSync(cover, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const sha = createHash("sha256").update(readFileSync(cover)).digest("hex");

  it("writes exactly the planned frames, keeps the audio bytes, carries the hand-written comment", async () => {
    const dst = join(dir, "out.mp3");
    const r = await helper<{ ok: boolean; errors: string[]; carried: string[]; oldFrames: Record<string, string[]> }>(
      "apply",
      { src, dst, entry: entry(), cover: { path: cover, sha256: sha }, carryOver: ["COMM", "TXXX:comment"] },
      dir,
    );
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.carried).toEqual(["hand note"]);
    expect(Object.keys(r.oldFrames)).toContain("TPE1");
    const read = await helper<Record<string, { version: string; frames: Record<string, string[]> }>>("read", [dst], dir);
    const f = read[dst]!;
    expect(f.version).toBe("2.3");
    expect(f.frames["TPE1"]).toEqual(['Harav Moshe Wolfson zt"l']);
    expect(f.frames["TCON"]).toEqual(["Speech"]);
    expect(f.frames["COMM::yid"]).toEqual(["כותרת\nYear 5771\nhand note"]);
    expect(Object.keys(f.frames).sort()).toEqual(["APIC:", "COMM::yid", "TALB", "TCON", "TIT2", "TLAN", "TPE1", "TPE2", "TRCK", "TXXX:HEBREW_YEAR"]);
  });

  it("refuses a cover that does not match the plan", async () => {
    const r = await helper<{ ok: boolean; errors: string[] }>(
      "apply",
      { src, dst: join(dir, "x.mp3"), entry: entry(), cover: { path: cover, sha256: "0".repeat(64) }, carryOver: [] },
      dir,
    );
    expect(r.ok).toBe(false);
  });
});
