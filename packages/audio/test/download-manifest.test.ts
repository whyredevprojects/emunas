import { describe, expect, it } from "vitest";
import {
  MAX_RELATIVE_PATH,
  MAX_SEGMENT,
  buildManifest,
  collectionOf,
  fileNameFor,
  titleForFileName,
  md5FromEtag,
  sanitizeSegment,
  trackNumber,
  type ObjectInfo,
} from "../src/download-manifest.ts";
import { headObject, mapConcurrent } from "../scripts/download-manifest.ts";
import type { PlannedFrames, TagPlan, TagPlanEntry } from "../src/tag-plan.ts";

const Y = "01 Harav Moshe Wolfson - Yiddish Shiurim";
const E = "02 Harav Moshe Wolfson - English Shiurim";

const frames = (f: Partial<PlannedFrames>): PlannedFrames => ({
  TPE1: "a",
  TPE2: "a",
  TALB: "Parsha 1 - Bereishis (Yiddish)",
  TIT2: "01-01 Breishis",
  TRCK: "1/65",
  TCON: "Speech",
  TLAN: "yid",
  COMM: [],
  ...f,
});

const entry = (key: string, f: Partial<PlannedFrames> = {}, improved = true): TagPlanEntry => ({
  key,
  improvedKey: improved ? `fixed/sidon/${key}` : null,
  recordingId: key,
  shiurId: null,
  lang: key.startsWith(E) ? "en" : "yi",
  titleSource: "file-name",
  frames: frames(f),
  v1: { title: "", artist: "", album: "", track: 1, genre: 101 },
});

const plan = (entries: TagPlanEntry[]): Pick<TagPlan, "version" | "entries" | "errors"> => ({ version: 2, entries, errors: [] });
const info = (size = 1000, md5: string | null = "0123456789abcdef0123456789abcdef") => (): ObjectInfo => ({ size, md5 });

describe("sanitizeSegment", () => {
  it("removes or replaces characters Windows forbids", () => {
    expect(sanitizeSegment('a<b>c:d"e/f\\g|h?i*j')).toBe("abc-d'e-f-g-hij");
  });
  it("drops control characters and collapses whitespace", () => {
    expect(sanitizeSegment("a\u0000b\tc\n\nd   e\u007f")).toBe("ab c d e");
  });
  it("has no trailing dots or spaces and no leading spaces", () => {
    expect(sanitizeSegment("  name... . ")).toBe("name");
    expect(sanitizeSegment("Purim  5777 Cd #1.")).toBe("Purim 5777 Cd #1");
  });
  it("is never empty", () => {
    expect(sanitizeSegment("")).toBe("_");
    expect(sanitizeSegment("...")).toBe("_");
    expect(sanitizeSegment("?*")).toBe("_");
  });
  it("avoids reserved Windows names, also with an extension", () => {
    for (const n of ["CON", "con", "NUL", "Aux", "PRN", "COM1", "lpt9"]) expect(sanitizeSegment(n)).toBe(`${n}_`);
    expect(sanitizeSegment("nul.mp3")).toBe("nul_.mp3");
    expect(sanitizeSegment("CONSOLE")).toBe("CONSOLE");
    expect(sanitizeSegment("COM10")).toBe("COM10");
  });
  it("keeps Hebrew and Latin-1 letters", () => {
    expect(sanitizeSegment("Rosh Hashana מלכיות")).toBe("Rosh Hashana מלכיות");
    expect(sanitizeSegment("Café")).toBe("Café");
  });
  it("cuts long names at a word, within the limit", () => {
    const long = "word ".repeat(40);
    const s = sanitizeSegment(long);
    expect(s.length).toBeLessThanOrEqual(MAX_SEGMENT);
    expect(s.endsWith("word")).toBe(true);
    expect(sanitizeSegment("abcdefghij klm", 12)).toBe("abcdefghij");
    expect(sanitizeSegment("Emunah (Yiddish", 9)).toBe("Emunah");
  });
});

describe("file names", () => {
  it("pads the track number to at least two digits, as wide as the total", () => {
    expect(trackNumber("1/8")).toBe("01");
    expect(trackNumber("7/120")).toBe("007");
    expect(() => trackNumber("x/2")).toThrow();
  });
  it("puts the track first and lowercases the extension", () => {
    expect(fileNameFor(entry(`${Y}/a/02-07-~1.MP3`, { TIT2: "02-07-01 Purim Katan", TRCK: "3/51" }), 100)).toBe(
      "03 - 02-07-01 Purim Katan.mp3",
    );
  });
  it("adds the disc number on multi-disc albums", () => {
    expect(fileNameFor(entry("PURIM SEUDOS/x/Track 01.mp3", { TPOS: "2/3", TRCK: "1/7", TIT2: "Purim Seudah 5778" }), 100)).toBe(
      "2-01 - Purim Seudah 5778.mp3",
    );
  });
  it("cuts the title, not the track or extension", () => {
    const name = fileNameFor(entry(`${Y}/a/x.mp3`, { TIT2: "Long title words ".repeat(10) }), 40);
    expect(name.length).toBeLessThanOrEqual(40);
    expect(name).toMatch(/^01 - Long title.*\.mp3$/);
  });
});

describe("collections", () => {
  it("come from the key prefix", () => {
    expect(collectionOf(`${Y}/x/a.mp3`).id).toBe("yiddish");
    expect(collectionOf(`${E}/x/a.mp3`).id).toBe("english");
    expect(collectionOf("PURIM SEUDOS/a.mp3").id).toBe("purim");
    expect(() => collectionOf("Other/a.mp3")).toThrow(/no download collection/);
  });
});

describe("buildManifest", () => {
  const entries = [
    entry(`${Y}/Y 01 Parsha/Y 01 Sefer Bereishes/01-01 Breishis.mp3`),
    entry(`${E}/E Zman/x/02-02 Rosh Hashana #1 מלכיות.mp3`, { TALB: "Zmanim 1 (English)", TIT2: "Rosh Hashana", TRCK: "2/16" }),
    entry("PURIM SEUDOS/Purim 5778 CD#2/Track 01.mp3", { TALB: "Purim Seudah 5778", TPOS: "2/3", TIT2: "Purim Seudah 5778 (part 1 of 7)" }, false),
  ];
  const m = buildManifest(plan(entries), info(), "2026-12-13T00:00:00.000Z");

  it("has a schema version, the collections and the versions", () => {
    expect(m.schemaVersion).toBe(1);
    expect(m.tagPlanVersion).toBe(2);
    expect(m.collections.map((c) => [c.id, c.name, c.language])).toEqual([
      ["yiddish", "Yiddish Shiurim", "yi"],
      ["english", "English Shiurim", "en"],
      ["purim", "Purim Seudos", "yi"],
    ]);
    expect(m.versions.map((v) => v.name)).toEqual(["Original", "Improved by AI"]);
  });

  it("lists each original and its improved copy under separate top folders", () => {
    expect(m.files.map((f) => [f.version, f.collection, f.path])).toEqual([
      ["original", "yiddish", "Original/Yiddish Shiurim/Parsha 1 - Bereishis (Yiddish)/01 - 01-01 Breishis.mp3"],
      ["original", "english", "Original/English Shiurim/Zmanim 1 (English)/02 - Rosh Hashana.mp3"],
      ["original", "purim", "Original/Purim Seudos/Purim Seudah 5778/2-01 - Purim Seudah 5778 (part 1 of 7).mp3"],
      ["improved", "yiddish", "Improved by AI/Yiddish Shiurim/Parsha 1 - Bereishis (Yiddish)/01 - 01-01 Breishis.mp3"],
      ["improved", "english", "Improved by AI/English Shiurim/Zmanim 1 (English)/02 - Rosh Hashana.mp3"],
    ]);
  });

  it("encodes every key segment in the URL like mediaUrl", () => {
    const f = m.files[1]!;
    expect(f.url).toBe(
      "https://media.emunas.com/02%20Harav%20Moshe%20Wolfson%20-%20English%20Shiurim/E%20Zman/x/02-02%20Rosh%20Hashana%20%231%20%D7%9E%D7%9C%D7%9B%D7%99%D7%95%D7%AA.mp3",
    );
    expect(m.files[3]!.url.startsWith("https://media.emunas.com/fixed/sidon/01%20Harav")).toBe(true);
  });

  it("keeps size and md5", () => {
    expect(m.files[0]).toMatchObject({ size: 1000, md5: "0123456789abcdef0123456789abcdef" });
    const nomd5 = buildManifest(plan(entries.slice(0, 1)), info(5, null), "t");
    expect(nomd5.files[0]!.md5).toBeNull();
  });

  it("keeps every path within the length limit", () => {
    const long = entry(`${Y}/Y 04 Sets/04 Hisorerus Liavodas Hashem/a.mp3`, {
      TALB: "Shiurim LaBachurim - Hisorerus L'Avodas Hashem (Yiddish)",
      TIT2: "A very long title that goes on and on ".repeat(5),
      TRCK: "12/120",
    });
    const lm = buildManifest(plan([long]), info(), "t");
    for (const f of lm.files) expect(f.path.length).toBeLessThanOrEqual(MAX_RELATIVE_PATH);
    // The same file name in both versions.
    expect(lm.files[0]!.path.replace(/^Original\//, "")).toBe(lm.files[1]!.path.replace(/^Improved by AI\//, ""));
  });

  it("refuses plans with errors, unknown objects, bad sizes and clashing paths", () => {
    expect(() => buildManifest({ ...plan(entries), errors: [{ key: "k", message: "m" }] }, info(), "t")).toThrow(/errors/);
    expect(() => buildManifest(plan(entries), () => undefined, "t")).toThrow(/No size/);
    expect(() => buildManifest(plan(entries), info(0), "t")).toThrow(/Bad size/);
    expect(() => buildManifest(plan(entries), info(1, "nothex"), "t")).toThrow(/Bad md5/);
    const clash = [entry(`${Y}/a/x.mp3`, { TIT2: "Same" }), entry(`${Y}/b/y.mp3`, { TIT2: "SAME" })];
    expect(() => buildManifest(plan(clash), info(), "t")).toThrow(/Two files/);
  });
});

describe("HEAD", () => {
  it("reads the MD5 from a single-part ETag only", () => {
    expect(md5FromEtag('"05CCCDBB30D3563AB0A0916FADE6FCD7"')).toBe("05cccdbb30d3563ab0a0916fade6fcd7");
    expect(md5FromEtag('"05cccdbb30d3563ab0a0916fade6fcd7-3"')).toBeNull();
    expect(md5FromEtag('W/"abc"')).toBeNull();
    expect(md5FromEtag(null)).toBeNull();
  });

  it("sends the User-Agent, reads size and ETag, retries a 503", async () => {
    const calls: RequestInit[] = [];
    let n = 0;
    const fake = (async (_url: string, init: RequestInit) => {
      calls.push(init);
      if (n++ === 0) return new Response(null, { status: 503 });
      return new Response(null, { status: 200, headers: { "content-length": "42", etag: '"0123456789abcdef0123456789abcdef"' } });
    }) as unknown as typeof fetch;
    await expect(headObject("https://x/a", fake)).resolves.toEqual({ size: 42, md5: "0123456789abcdef0123456789abcdef" });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.method).toBe("HEAD");
    expect((calls[0]!.headers as Record<string, string>)["User-Agent"]).toBe("emunas-manifest");
  });

  it("fails at once on a 404", async () => {
    const fake = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    await expect(headObject("https://x/a", fake)).rejects.toThrow(/HTTP 404/);
  });

  it("runs work concurrently, results in order", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapConcurrent([1, 2, 3, 4, 5], 2, async (x) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return x * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(peak).toBe(2);
  });
});

describe("titleForFileName", () => {
  it("drops a leading number that repeats the track", () => {
    expect(titleForFileName("15 Bris Milah (Chanukah)", "15/62")).toBe("Bris Milah (Chanukah)");
    expect(titleForFileName("01 Bar Mitzva Vaera", "1/8")).toBe("Bar Mitzva Vaera");
  });
  it("keeps numbers that say something else", () => {
    expect(titleForFileName("04-01-3 Oir Hachaim", "8/20")).toBe("04-01-3 Oir Hachaim");
    expect(titleForFileName("06-02 Mishpatim", "6/29")).toBe("06-02 Mishpatim");
    expect(titleForFileName("12 Tanya", "13/46")).toBe("12 Tanya");
    expect(titleForFileName("5 5771", "5/9")).toBe("5 5771");
  });
});
