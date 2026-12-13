import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { IngestOutput, Recording, Shiur } from "../../../src/types.ts";
import {
  ARTIST,
  FOLDER_ALBUMS,
  ID3V1_GENRE_SPEECH,
  buildTagPlan,
  capitalizeWords,
  isGenericTitle,
  isLatin1,
  titleFromFileName,
  toPlain,
  v1Field,
  type FolderAlbum,
} from "../src/tag-plan.ts";
import { servedKeysOf } from "../scripts/verify-cleaned.ts";
import { coverInfo } from "../scripts/tag-plan.ts";

const rec = (id: string, audioKey: string, extra: Partial<Recording> = {}): Recording => ({
  id,
  audioKey,
  hasTranscript: true,
  durationSec: 60,
  asrModel: null,
  sizeBytes: 1,
  duplicateOf: null,
  partOf: null,
  ...extra,
});

const shiur = (id: string, recordingIds: string[], extra: Partial<Shiur> & { title?: string; derived?: Shiur["catalog"]["derived"] } = {}): Shiur => {
  const { title = "כותרת", derived = "catalog", ...rest } = extra;
  return {
    id,
    lang: "yi",
    category: "set",
    seriesId: null,
    seriesOrder: null,
    catalog: {
      source: "pocket-guide-2012",
      sectionId: "s",
      sectionTitle: "s",
      n: null,
      page: null,
      titleOriginal: title,
      subTitle: null,
      derived,
      note: null,
    },
    parsha: null,
    zman: null,
    perek: null,
    hebrewYears: [],
    recordingIds,
    inScope: true,
    outOfScopeReason: null,
    pathNotes: [],
    ...rest,
  };
};

const ALBUMS: Record<string, FolderAlbum> = {
  A: { album: "Set A (Yiddish)" },
  "B/cd1": { album: "Seudah", disc: [1, 2] },
  "B/cd2": { album: "Seudah", disc: [2, 2] },
};

const plan = (recordings: Recording[], shiurim: Shiur[], opts: { rejected?: string[]; transcoded?: string[]; overrides?: Record<string, string>; albums?: Record<string, FolderAlbum> } = {}) =>
  buildTagPlan({
    ingest: { recordings, shiurim },
    transcoded: new Set(opts.transcoded ?? []),
    rejected: new Set(opts.rejected ?? []),
    albums: opts.albums ?? Object.fromEntries(Object.entries(ALBUMS).filter(([f]) => recordings.some((r) => r.audioKey.startsWith(`${f}/`)))),
    titleOverrides: opts.overrides ?? {},
  });

describe("text helpers", () => {
  it("folds typographic punctuation and collapses spaces", () => {
    expect(toPlain("It’s  “new” – ok…")).toBe('It\'s "new" - ok...');
  });

  it("titles from file names", () => {
    expect(titleFromFileName("a/01_Emunah_English.mp3")).toBe("01 Emunah English");
    expect(titleFromFileName("a/01-17 19 Kislev 5774 - 11 - R Moshe Wolfson.mp3")).toBe("01-17 19 Kislev 5774 - 11");
    expect(titleFromFileName("a/13 tanya new.MP3")).toBe("13 Tanya New");
  });

  it("capitalizes lowercase words, not small words after the first", () => {
    expect(capitalizeWords("bar mitzva of the day")).toBe("Bar Mitzva of the Day");
    expect(capitalizeWords("the BeAvodas way")).toBe("The BeAvodas Way");
  });

  it("knows a file name that says nothing", () => {
    for (const t of ["Track 01", "07-01-4", "02-02B~1", "02-07-~1", "01"]) expect(isGenericTitle(t), t).toBe(true);
    for (const t of ["01 Emunah", "07-02 Purim", "Ab 1", "שלום"]) expect(isGenericTitle(t), t).toBe(false);
  });

  it("ID3v1 fields are Latin-1, at most 30 characters, without a cut-open parenthesis", () => {
    expect(v1Field("Simchos - Bar Mitzvah (Yiddish)")).toBe("Simchos - Bar Mitzvah");
    expect(v1Field("Tanya (English)")).toBe("Tanya (English)");
    expect(v1Field("שלום abc")).toBe("???? abc");
    expect(isLatin1('Harav Moshe Wolfson zt"l')).toBe(true);
    expect(isLatin1("שלום")).toBe(false);
  });
});

describe("buildTagPlan", () => {
  it("numbers tracks per folder in file-name order, numerically", () => {
    const recs = [rec("r10", "A/10 Ten.mp3"), rec("r2", "A/2 Two.mp3"), rec("r1", "A/1 One.mp3")];
    const p = plan(recs, [shiur("s", ["r1", "r2", "r10"])]);
    expect(p.errors).toEqual([]);
    const byKey = new Map(p.entries.map((e) => [e.key, e]));
    expect(byKey.get("A/1 One.mp3")!.frames.TRCK).toBe("1/3");
    expect(byKey.get("A/2 Two.mp3")!.frames.TRCK).toBe("2/3");
    expect(byKey.get("A/10 Ten.mp3")!.frames.TRCK).toBe("3/3");
  });

  it("sets artist, album artist, genre, language and ID3v1 the same way on every file", () => {
    const p = plan([rec("r1", "A/1 One.mp3")], [shiur("s", ["r1"], { hebrewYears: [5771] })]);
    const e = p.entries[0]!;
    expect(e.frames).toMatchObject({ TPE1: ARTIST, TPE2: ARTIST, TALB: "Set A (Yiddish)", TCON: "Speech", TLAN: "yid", "TXXX:HEBREW_YEAR": "5771" });
    expect(e.frames.COMM).toEqual(["כותרת", "Year 5771"]);
    expect(e.v1).toEqual({ title: "1 One", artist: ARTIST, album: "Set A (Yiddish)", track: 1, genre: ID3V1_GENRE_SPEECH });
  });

  it("uses the English catalog title of an English shiur, with its part", () => {
    const recs = [rec("a", "A/01 x.mp3"), rec("b", "A/02 x.mp3")];
    const p = plan(recs, [shiur("s", ["a", "b"], { lang: "en", title: "A Coin of Fire" })]);
    expect(p.entries.map((e) => e.frames.TIT2)).toEqual(["A Coin of Fire (part 1 of 2)", "A Coin of Fire (part 2 of 2)"]);
    expect(p.entries[0]!.frames.TLAN).toBe("eng");
    expect(p.entries[0]!.frames.COMM).toEqual([]);
  });

  it("replaces a generic file name with the Latin catalog title and puts discs on split albums", () => {
    const recs = [rec("a", "B/cd1/Track 01.mp3"), rec("b", "B/cd2/Track 01.mp3")];
    const p = plan(recs, [shiur("s", ["a", "b"], { title: "Purim Seudah 5777", derived: "filename" })]);
    expect(p.errors).toEqual([]);
    expect(p.entries.map((e) => [e.frames.TIT2, e.frames.TPOS, e.frames.TRCK, e.titleSource])).toEqual([
      ["Purim Seudah 5777 (part 1 of 2)", "1/2", "1/1", "catalog-for-generic-file-name"],
      ["Purim Seudah 5777 (part 2 of 2)", "2/2", "1/1", "catalog-for-generic-file-name"],
    ]);
  });

  it("does not repeat a catalog title read off the file name", () => {
    const p = plan([rec("a", "A/01 bar mitzva Vaera.mp3")], [shiur("s", ["a"], { title: "bar mitzva Vaera", derived: "filename" })]);
    expect(p.entries[0]!.frames.TIT2).toBe("01 Bar Mitzva Vaera");
    expect(p.entries[0]!.frames.COMM).toEqual([]);
  });

  it("applies title overrides and reports one for an unknown key", () => {
    const p = plan([rec("a", "A/07-01-4.MP3")], [shiur("s", ["a"])], { overrides: { "A/07-01-4.MP3": "07-01-04 Shushan Purim", "A/gone.mp3": "x" } });
    expect(p.entries[0]!.frames.TIT2).toBe("07-01-04 Shushan Purim");
    expect(p.entries[0]!.titleSource).toBe("override");
    expect(p.errors).toEqual([{ key: "A/gone.mp3", message: "title override for a key that is not in the plan" }]);
  });

  it("errors on a folder without an album, a non-Latin title, and a stale album row", () => {
    const p = plan([rec("a", "C/1 x.mp3"), rec("b", "A/שלום.mp3")], [shiur("s", ["a"]), shiur("t", ["b"])], { albums: ALBUMS });
    const messages = p.errors.map((e) => e.message).sort();
    expect(messages).toEqual(
      [
        'TIT2 is not Latin-1: "שלום"',
        "album table lists a folder with no recording",
        "album table lists a folder with no recording",
        'folder "C" has no album in FOLDER_ALBUMS',
      ].sort(),
    );
  });

  it("leaves out duplicates and untranscoded WMA, plans the MP3 transcode", () => {
    const recs = [
      rec("a", "A/1 One.mp3"),
      rec("dup", "A/Copy of 1 One.mp3", { duplicateOf: "a" }),
      rec("w", "A/2 Two.WMA"),
      rec("w2", "A/3 Three.WMA"),
    ];
    const p = plan(recs, [shiur("s", ["a"]), shiur("t", ["w"]), shiur("u", ["w2"])], { transcoded: ["A/2 Two.WMA"] });
    expect(p.entries.map((e) => e.key)).toEqual(["A/1 One.mp3", "A/2 Two.mp3"]);
    expect(p.warnings.map((w) => w.key)).toEqual(["A/3 Three.WMA"]);
  });

  it("improved copy only for in-scope, not rejected recordings", () => {
    const recs = [rec("a", "A/1 One.mp3"), rec("b", "A/2 Two.mp3"), rec("c", "A/3 Three.mp3")];
    const p = plan(recs, [shiur("s", ["a"]), shiur("t", ["b"], { inScope: false }), shiur("u", ["c"])], { rejected: ["A/3 Three.mp3"] });
    expect(p.entries.map((e) => e.improvedKey)).toEqual(["fixed/sidon/A/1 One.mp3", null, null]);
  });

  it("carries the cover into the plan and rejects one that is too large", () => {
    const sha = "a".repeat(64);
    const ok = buildTagPlan({ ingest: { recordings: [], shiurim: [] }, transcoded: new Set(), rejected: new Set(), albums: {}, titleOverrides: {}, cover: { bytes: 9997, sha256: sha } });
    expect(ok.cover).toEqual({ path: "packages/audio/assets/cover.jpg", mime: "image/jpeg", pictureType: 3, bytes: 9997, sha256: sha });
    expect(ok.errors).toEqual([]);
    const big = buildTagPlan({ ingest: { recordings: [], shiurim: [] }, transcoded: new Set(), rejected: new Set(), albums: {}, titleOverrides: {}, cover: { bytes: 40000, sha256: sha } });
    expect(big.errors.map((e) => e.message)).toEqual(["cover is 40000 bytes (max 32768)"]);
    expect(plan([], []).cover).toBeNull();
  });

  it("warns about two files with the same title in one album", () => {
    const p = plan([rec("a", "A/one.mp3"), rec("b", "A/One.MP3")], [shiur("s", ["a"]), shiur("t", ["b"])]);
    expect(p.warnings.map((w) => w.message)).toEqual(["same album and title as A/One.MP3"]);
  });
});

const INGEST = resolve(dirname(fileURLToPath(import.meta.url)), "../../../data/derived/ingest.json");
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

describe.runIf(existsSync(INGEST))("tag plan over the real ingest.json", () => {
  const ingest = JSON.parse(readFileSync(INGEST, "utf8")) as IngestOutput;
  const transcoded = new Set(
    (JSON.parse(readFileSync(resolve(REPO, "site-policy/audio-transcoded.json"), "utf8")) as { mp3Siblings: string[] }).mp3Siblings,
  );
  const p = buildTagPlan({ ingest, transcoded, rejected: new Set() });

  it("the committed cover is a small baseline JPEG", () => {
    const c = coverInfo(resolve(REPO, "packages/audio/assets/cover.jpg"));
    expect(c.bytes).toBeLessThanOrEqual(32 * 1024);
  });

  it("has no errors, and every folder of the album table is used", () => {
    expect(p.errors).toEqual([]);
    const folders = new Set(p.entries.map((e) => e.key.slice(0, Math.max(0, e.key.lastIndexOf("/")))));
    expect([...folders].sort()).toEqual(Object.keys(FOLDER_ALBUMS).sort());
  });

  it("plans every non-duplicate playable recording once, and an improved copy for every in-scope one", () => {
    const keys = p.entries.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    const nonDuplicates = ingest.recordings.filter((r) => r.duplicateOf === null).length;
    expect(keys.length + p.warnings.filter((w) => w.message.startsWith("no playable")).length).toBe(nonDuplicates);
    const expected = servedKeysOf(ingest, transcoded).inScope.map((c) => `fixed/sidon/${c.key}`);
    const planned = p.entries.flatMap((e) => (e.improvedKey ? [e.improvedKey] : [])).sort();
    expect(planned).toEqual(expected);
  });

  it("titles and albums are Latin-1 and not empty; artist is the same everywhere", () => {
    for (const e of p.entries) {
      expect(isLatin1(e.frames.TIT2) && e.frames.TIT2 !== "", e.key).toBe(true);
      expect(isLatin1(e.frames.TALB), e.key).toBe(true);
      expect(e.frames.TPE1).toBe(ARTIST);
      expect(e.frames.TPE2).toBe(ARTIST);
      expect(e.titleSource).not.toBe("album-and-track");
    }
  });

  it("tracks run 1..n in every folder", () => {
    const byFolder = new Map<string, string[]>();
    for (const e of p.entries) {
      const f = e.key.slice(0, Math.max(0, e.key.lastIndexOf("/")));
      byFolder.set(f, [...(byFolder.get(f) ?? []), e.frames.TRCK]);
    }
    for (const [folder, tracks] of byFolder) {
      const n = tracks.length;
      expect(tracks.map((t) => t).sort((a, b) => parseInt(a) - parseInt(b)), folder).toEqual(
        Array.from({ length: n }, (_, i) => `${i + 1}/${n}`),
      );
    }
  });
});
