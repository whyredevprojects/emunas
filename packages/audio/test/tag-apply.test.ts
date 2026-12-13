import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

  it("finds nothing to change in a file tagged as planned", () => {
    const sha = "c".repeat(64);
    const tagged = {
      TPE1: ['Harav Moshe Wolfson zt"l'], TPE2: ['Harav Moshe Wolfson zt"l'], TALB: ["Set A (Yiddish)"], TIT2: ["1 One"], TRCK: ["1/1"],
      TCON: ["Speech"], TLAN: ["yid"], "TXXX:HEBREW_YEAR": ["5771"], "COMM::yid": ["כותרת\nYear 5771\nhand note"],
      "APIC:": [`image/jpeg type3 10B ${sha}`], TCOP: ["x"],
    };
    const d = diffFrames(tagged, entry(), true, ["COMM"], ["TCOP"], {}, sha);
    expect([d.added, d.changed, d.dropped]).toEqual([[], [], []]);
    expect(d.kept).toEqual(["TCOP"]);
    expect(d.carried).toEqual(["hand note"]);
    expect(diffFrames(tagged, entry(), true, ["COMM"], ["TCOP"], {}, "d".repeat(64)).changed).toEqual(["APIC:"]);
  });

  it("keeps publisher attribution, minus the known wrong values", () => {
    const d = diffFrames(
      { TCOP: ["2001-2022 Heichal Menachem"], "TPUB": ["Shlock Rock Inc"], "WPUB:http://www.chassidus.com/": ["http://www.chassidus.com/"], TMED: ["(MC/4)"] },
      entry(),
      false,
      [],
      ["TCOP", "TPUB", "WPUB"],
      { TPUB: ["Shlock Rock Inc"] },
    );
    expect(d.kept.sort()).toEqual(["TCOP", "WPUB:http://www.chassidus.com/"]);
    expect(d.dropped.sort()).toEqual(["TMED", "TPUB"]);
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
  // Setup runs in beforeAll: vitest runs a describe body while collecting, even when it is skipped.
  let dir = "";
  let src = "";
  let cover = "";
  let sha = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "tag-rt-"));
    src = join(dir, "in.mp3");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "1", "-b:a", "32k",
      "-metadata", "title=old", "-metadata", "artist=Shlock Rock", "-metadata", "genre=Blues", "-metadata", "comment=hand note",
      "-metadata", "copyright=2001-2022 Heichal Menachem", "-metadata", "publisher=Shlock Rock Inc",
      "-id3v2_version", "3", "-write_id3v1", "1", src]);
    cover = join(dir, "cover.jpg");
    writeFileSync(cover, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    sha = createHash("sha256").update(readFileSync(cover)).digest("hex");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("writes exactly the planned frames, keeps the audio bytes, carries the hand-written comment", async () => {
    const dst = join(dir, "out.mp3");
    const r = await helper<{ ok: boolean; errors: string[]; carried: string[]; oldFrames: Record<string, string[]> }>(
      "apply",
      { src, dst, entry: entry(), cover: { path: cover, sha256: sha }, carryOver: ["COMM", "TXXX:comment"], keep: ["TCOP", "TPUB"], keepExcept: { TPUB: ["Shlock Rock Inc"] } },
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
    expect(Object.keys(f.frames).sort()).toEqual(["APIC:", "COMM::yid", "TALB", "TCON", "TCOP", "TIT2", "TLAN", "TPE1", "TPE2", "TRCK", "TXXX:HEBREW_YEAR"]);
    expect(f.frames["TCOP"]).toEqual(["2001-2022 Heichal Menachem"]);
    // Small fixed padding, not ~1% of the file.
    const head = readFileSync(dst).subarray(0, 10);
    const size = (head[6]! << 21) | (head[7]! << 14) | (head[8]! << 7) | head[9]!;
    expect(size).toBeLessThan(2048 + 4 + 600);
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
