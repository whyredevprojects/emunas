/**
 * ID3 tag plan for every downloadable MP3 in the `emunas` bucket: the originals and their
 * AI-improved copies (`fixed/sidon/<served key>`). Pure: it reads typed ingest data and returns
 * the plan, so it can be tested without the bucket. `scripts/tag-plan.ts` writes it to
 * `out/audio-tags/`, and a separate applier (not here) rewrites the tags in R2 from it.
 *
 * What a file gets (ID3v2.3 frame ids):
 * - TPE1 artist and TPE2 album artist: `Harav Moshe Wolfson zt"l` on every file, so players that
 *   group by album artist put the whole library in one place.
 * - TALB album: one name per bucket folder, from `FOLDER_ALBUMS`. A folder missing from that table is
 *   an error, so a new folder forces a decision. The Purim CD folders share one album per year, with
 *   TPOS disc numbers.
 * - TRCK track `n/total`: file order in the folder (numeric-aware sort of the file name), which is
 *   the order people see on disk.
 * - TIT2 title: Latin script, so that cheap MP3 players can show it. It is the catalog title of an
 *   English shiur when the catalog has one, or the generic file name ("Track 01") replaced by the
 *   catalog title, plus "part i of n". Otherwise it is the file name, tidied.
 * - TCON genre `Speech`. TLAN `yid` or `eng`. TXXX:HEBREW_YEAR when the catalog has a year.
 * - COMM comment lines: the Hebrew catalog title, heading and sub-title, and the year. The applier
 *   appends any description already in the file's COMM or TXXX:comment (`CARRY_OVER_FRAMES`).
 * - APIC front cover: `assets/cover.jpg` (`PlannedCover`), the same picture in every file.
 * - ID3v1: rewritten from the above (Latin-1, 30-character fields, genre 101 = Speech).
 * - Kept from the old tag: the publisher's attribution (`KEEP_FRAMES`), except known wrong values.
 * Every other frame is dropped: the Windows Media Player lookup data (PRIV:WM/*, wrong TPE2/TCOM),
 * "Blues", Hebrew-year TYER/TDRC, and old artist spellings.
 *
 * Out of the plan: duplicate recordings (`duplicateOf`; downloads leave them out too) and non-mp3
 * originals (the `.WMA` files; their `.mp3` transcode is planned when it is listed in
 * `site-policy/audio-transcoded.json`).
 */
import type { IngestOutput, Lang, Recording, Shiur } from "../../../src/types.ts";
import { cleanedKey } from "./cleaned.ts";
import { servedKey } from "./playable.ts";

/** Bump when the rules change for the same input. */
export const TAG_PLAN_VERSION = 3;

export const ARTIST = 'Harav Moshe Wolfson zt"l';
export const GENRE = "Speech";
/** ID3v1 genre number of "Speech". */
export const ID3V1_GENRE_SPEECH = 101;
/** Frames whose existing text the applier keeps, as extra COMM lines (hand-written descriptions). */
export const CARRY_OVER_FRAMES = ["COMM", "TXXX:comment"] as const;
/**
 * Frames the applier copies unchanged from the old tag: the publisher's attribution on the
 * recordings that came with one (Heichal Menachem: copyright, publisher, its web pages and catalog
 * numbers in TIT3). Not copied when the value is in `KEEP_EXCEPT`: those are wrong values from Windows
 * Media Player's music lookup.
 */
export const KEEP_FRAMES = ["TCOP", "TPUB", "WPUB", "WOAF", "TIT3"] as const;
export const KEEP_EXCEPT: Readonly<Record<string, readonly string[]>> = {
  TPUB: ["Shlock Rock Inc", "Mama Doni Productions"],
};

const ID3_LANG: Readonly<Record<Lang, string>> = { yi: "yid", en: "eng" };

export interface FolderAlbum {
  readonly album: string;
  /** Disc `[n, total]` when several folders make up one album. */
  readonly disc?: readonly [number, number];
}

const Y = "01 Harav Moshe Wolfson - Yiddish Shiurim";
const E = "02 Harav Moshe Wolfson - English Shiurim";

/**
 * Album per bucket folder (the key without its file name). Names follow the sites' series and
 * section names where there is one, in one transliteration, with the language when both
 * languages have a set of that name.
 */
export const FOLDER_ALBUMS: Readonly<Record<string, FolderAlbum>> = {
  [`${Y}/Simchos/Bar Mitzvah`]: { album: "Simchos - Bar Mitzvah (Yiddish)" },
  [`${Y}/Simchos/bris pidyon haben`]: { album: "Simchos - Bris Milah and Pidyon Haben (Yiddish)" },
  [`${Y}/Y 01 Parsha/Y 01 Sefer Bereishes`]: { album: "Parsha 1 - Bereishis (Yiddish)" },
  [`${Y}/Y 01 Parsha/Y 02 Sefer Shemois`]: { album: "Parsha 2 - Shemos (Yiddish)" },
  [`${Y}/Y 01 Parsha/Y 03 Vayikra`]: { album: "Parsha 3 - Vayikra (Yiddish)" },
  [`${Y}/Y 01 Parsha/Y 04 Bamidbar`]: { album: "Parsha 4 - Bamidbar (Yiddish)" },
  [`${Y}/Y 01 Parsha/Y 05 Devarim`]: { album: "Parsha 5 - Devarim (Yiddish)" },
  [`${Y}/Y 02 Zemanim/Y Zemanim 01 Elull-Tishery`]: { album: "Zmanim 1 - Elul and Tishrei (Yiddish)" },
  [`${Y}/Y 02 Zemanim/Y Zemanim 02 Kislev and Choref`]: { album: "Zmanim 2 - Kislev and Winter (Yiddish)" },
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim`]: { album: "Zmanim 3 - Adar and Purim (Yiddish)" },
  [`${Y}/Y 02 Zemanim/Y Zemanim 04 Nissan Pesach`]: { album: "Zmanim 4 - Nissan and Pesach (Yiddish)" },
  [`${Y}/Y 02 Zemanim/Y Zemanim 05 Sefirah Shevuous`]: { album: "Zmanim 5 - Sefirah and Shavuos (Yiddish)" },
  [`${Y}/Y 02 Zemanim/Y Zemanim 06 Taamuz Av`]: { album: "Zmanim 6 - Tammuz and Av (Yiddish)" },
  [`${Y}/Y 03 Shoinos`]: { album: "Shonos - Miscellaneous (Yiddish)" },
  [`${Y}/Y 04 Sets/01 Emunah`]: { album: "Emunah (Yiddish)" },
  [`${Y}/Y 04 Sets/02 Teffilah`]: { album: "Tefilah (Yiddish)" },
  [`${Y}/Y 04 Sets/03 Shir Hashirim`]: { album: "Shir Hashirim (Yiddish)" },
  [`${Y}/Y 04 Sets/04 Hisorerus Liavodas Hashem`]: { album: "Shiurim LaBachurim - Hisorerus L'Avodas Hashem (Yiddish)" },
  [`${Y}/Y 04 Sets/05 Eretz Yisrael`]: { album: "Eretz Yisroel (Yiddish)" },
  [`${Y}/Y 04 Sets/06 Tanya`]: { album: "Tanya (Yiddish)" },
  [`${Y}/Y 04 Sets/Kedushas HaShabbos`]: { album: "Kedushas HaShabbos (Yiddish)" },
  [`${Y}/Y 04 Sets/New Tanya`]: { album: "Tanya - New Series (Yiddish)" },
  [`${Y}/Y 04 Sets/Y emunah set new 5771`]: { album: "Emunah - New Series 5771 (Yiddish)" },
  [`${Y}/Y 05 Current/03 EY Bachurim 5769`]: { album: "Eretz Yisroel Bachurim 5769 (Yiddish)" },
  [`${Y}/Y 05 Current/04 EY Bachurim 5770`]: { album: "Eretz Yisroel Bachurim 5770 (Yiddish)" },
  [`${Y}/Y 05 Current/05 Bachurim 5771`]: { album: "Bachurim 5771 (Yiddish)" },
  [`${Y}/Y 05 Current/5773 Bachurim`]: { album: "Bachurim 5773 (Yiddish)" },
  [`${Y}/Y 05 Current/Kayitz 5771`]: { album: "Summer 5771 - Kayitz (Yiddish)" },
  [`${E}/E Parsha/01 Bereshes`]: { album: "Parsha 1 - Bereishis (English)" },
  [`${E}/E Parsha/02 Shemois`]: { album: "Parsha 2 - Shemos (English)" },
  [`${E}/E Parsha/03 Vayikra`]: { album: "Parsha 3 - Vayikra (English)" },
  [`${E}/E Parsha/04 Bamidbar`]: { album: "Parsha 4 - Bamidbar (English)" },
  [`${E}/E Parsha/05 Devarim`]: { album: "Parsha 5 - Devarim (English)" },
  [`${E}/E Zman/01 Elul-Tishrei E`]: { album: "Zmanim 1 - Elul and Tishrei (English)" },
  [`${E}/E Zman/02 Chanukah-Choref E`]: { album: "Zmanim 2 - Kislev and Winter (English)" },
  [`${E}/E Zman/03 Adar-Purim E`]: { album: "Zmanim 3 - Adar and Purim (English)" },
  [`${E}/E Zman/04 Nissan-Pesach E`]: { album: "Zmanim 4 - Nissan and Pesach (English)" },
  [`${E}/E Zman/05 Sefirah-Shevuos E`]: { album: "Zmanim 5 - Sefirah and Shavuos (English)" },
  [`${E}/E Zman/06 Tamuz-Av E`]: { album: "Zmanim 6 - Tammuz and Av (English)" },
  [`${E}/English Sets/E Tanya`]: { album: "Tanya (English)" },
  [`${E}/English Sets/E_Tefilah`]: { album: "Tefilah (English)" },
  [`${E}/English Sets/Emunah_English`]: { album: "Emunah (English)" },
  [`${E}/English Sets/New Emunah Series 5771`]: { album: "Emunah - New Series 5771 (English)" },
  [`${E}/English Topics`]: { album: "Miscellaneous (English)" },
  [`${E}/simchos`]: { album: "Simchos (English)" },
  "PURIM SEUDOS": { album: "Purim Seudos" },
  "PURIM SEUDOS/Purim  5777 Cd #1": { album: "Purim Seudah 5777", disc: [1, 2] },
  "PURIM SEUDOS/Purim 5777 Cd #2": { album: "Purim Seudah 5777", disc: [2, 2] },
  "PURIM SEUDOS/Purim 5778 CD#1": { album: "Purim Seudah 5778", disc: [1, 3] },
  "PURIM SEUDOS/Purim 5778 CD#2": { album: "Purim Seudah 5778", disc: [2, 3] },
  "PURIM SEUDOS/Purim 5778 CD#3": { album: "Purim Seudah 5778", disc: [3, 3] },
};

/**
 * Titles set by hand, by served key, where the rules give a wrong, empty or non-Latin title: file
 * names with no words (DOS short names such as `02-07-~1.MP3`), whose titles come from the title
 * tag the files carried before (it agrees with their catalog rows), and a file name in Hebrew
 * letters. Checked like any other title; a key that matches no file is an error.
 */
export const TITLE_OVERRIDES: Readonly<Record<string, string>> = {
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/02-07-~1.MP3`]: "02-07-01 Purim Katan",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/02-07-~2.MP3`]: "02-07-02 Purim Katan",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/02-07-~3.MP3`]: "02-07-03 Purim Katan",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-01-1.MP3`]: "07-01-01 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-01-2.MP3`]: "07-01-02 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-01-3.MP3`]: "07-01-03 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-01-4.MP3`]: "07-01-04 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-02.MP3`]: "07-02 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-03.MP3`]: "07-03 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-04-1.MP3`]: "07-04-01 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-04-2.MP3`]: "07-04-02 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-07-1.MP3`]: "07-07-01 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 03 Adar - Purim/07-07-2.MP3`]: "07-07-02 Shushan Purim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 06 Taamuz Av/02-01B~1.MP3`]: "02-01 Bein Hametzarim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 06 Taamuz Av/02-02B~1.MP3`]: "02-02 Bein Hametzarim",
  [`${Y}/Y 02 Zemanim/Y Zemanim 06 Taamuz Av/02-03B~1.MP3`]: "02-03 Bein Hametzarim",
  [`${E}/E Zman/01 Elul-Tishrei E/02-02 Rosh Hashana E - Recreating the World through מלכיות זכרונות שופרות _תקיעת שופר.mp3`]:
    "02-02 Rosh Hashana E - Recreating the World through Malchiyos, Zichronos, Shofros and Tekias Shofar",
};

/** The ID3v2 frames to write, by frame id. Absent optional frames are not written. */
export interface PlannedFrames {
  readonly TPE1: string;
  readonly TPE2: string;
  readonly TALB: string;
  readonly TIT2: string;
  /** `n/total` */
  readonly TRCK: string;
  /** `n/total`, only for albums spread over several folders. */
  readonly TPOS?: string;
  readonly TCON: string;
  /** ISO 639-2 */
  readonly TLAN: string;
  readonly "TXXX:HEBREW_YEAR"?: string;
  /** Lines of the one COMM frame (language `TLAN`, empty description); empty → no COMM. */
  readonly COMM: readonly string[];
}

export interface PlannedV1 {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly track: number;
  readonly genre: number;
}

export type TitleSource = "override" | "catalog" | "catalog-for-generic-file-name" | "file-name" | "album-and-track";

export interface TagPlanEntry {
  /** Served key of the original (what the sites link and the downloads hold). */
  readonly key: string;
  /** Key of the improved copy, or null when the recording has none (out of scope, or rejected). */
  readonly improvedKey: string | null;
  readonly recordingId: string;
  readonly shiurId: string | null;
  readonly lang: Lang;
  readonly titleSource: TitleSource;
  readonly frames: PlannedFrames;
  readonly v1: PlannedV1;
}

export interface TagPlanIssue {
  readonly key: string;
  readonly message: string;
}

/**
 * The front-cover picture (APIC, picture type 3) embedded in every file: one small baseline JPEG
 * (old car stereos and MP3 players cannot show progressive JPEGs). The applier reads it from `path`
 * (repo-relative) and refuses a file whose SHA-256 differs from the plan's.
 */
export interface PlannedCover {
  readonly path: string;
  readonly mime: "image/jpeg";
  readonly pictureType: 3;
  readonly bytes: number;
  readonly sha256: string;
}

/** Repo-relative path of the cover picture. */
export const COVER_PATH = "packages/audio/assets/cover.jpg";
/** Largest cover the plan accepts, in bytes: it is copied into every file. */
export const MAX_COVER_BYTES = 32 * 1024;

export interface TagPlan {
  readonly version: number;
  readonly carryOver: readonly string[];
  /** Frames copied unchanged from the old tag, unless their value is listed in `keepExcept`. */
  readonly keep: readonly string[];
  readonly keepExcept: Readonly<Record<string, readonly string[]>>;
  /** Embedded in every entry; null → no picture (and the applier removes any). */
  readonly cover: PlannedCover | null;
  readonly entries: readonly TagPlanEntry[];
  /** The plan must not be applied while there are errors. */
  readonly errors: readonly TagPlanIssue[];
  readonly warnings: readonly TagPlanIssue[];
}

export interface TagPlanInput {
  readonly ingest: Pick<IngestOutput, "shiurim" | "recordings">;
  /** Original keys with an MP3 transcode (`site-policy/audio-transcoded.json` `mp3Siblings`). */
  readonly transcoded: ReadonlySet<string>;
  /** Served keys without an improved copy (`site-policy/audio-cleaned.json` `rejected`). */
  readonly rejected: ReadonlySet<string>;
  readonly albums?: Readonly<Record<string, FolderAlbum>>;
  readonly titleOverrides?: Readonly<Record<string, string>>;
  /** The cover file's size and hash (read by the script); absent → no cover. */
  readonly cover?: { readonly bytes: number; readonly sha256: string; readonly path?: string };
}

// ---------------------------------------------------------------- text

const HEBREW = /[\u0590-\u05ff]/;
/** `catalog.derived` values whose title was written by a person, not read off a path. */
const CATALOG_SOURCES: ReadonlySet<string> = new Set(["catalog", "pocket-guide", "source"]);

/** Typographic punctuation folded to ASCII, whitespace collapsed. */
export function toPlain(s: string): string {
  return s
    .replace(/[\u2018\u2019\u02bc\u05f3]/g, "'")
    .replace(/[\u201c\u201d\u05f4]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when every character is printable Latin-1 (what the Latin fields and ID3v1 may hold). */
export function isLatin1(s: string): boolean {
  return /^[\x20-\x7e\xa0-\xff]*$/.test(s);
}

/** ID3v1 field: Latin-1 (others → `?`), at most `max` characters. */
export function v1Field(s: string, max = 30): string {
  const latin = [...s].map((c) => (isLatin1(c) ? c : "?")).join("");
  if (latin.length <= max) return latin;
  let cut = latin.slice(0, max);
  // A parenthesis cut open ("Emunah (Yiddi") reads worse than none.
  const open = cut.lastIndexOf(" (");
  if (open > 0 && !cut.slice(open).includes(")")) cut = cut.slice(0, open);
  return cut.trimEnd();
}

const fileName = (key: string) => key.slice(key.lastIndexOf("/") + 1);
const folderOf = (key: string) => (key.includes("/") ? key.slice(0, key.lastIndexOf("/")) : "");

/** The file name as a title: no extension, `_` as space, no trailing speaker credit. */
export function titleFromFileName(key: string): string {
  const stem = fileName(key).replace(/\.[^.]+$/, "");
  return capitalizeWords(toPlain(stem.replace(/_/g, " ").replace(/\s*-?\s*R'?\.? Moshe Wolfson\s*$/i, "")));
}

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);

/** Lowercase words get a capital ("bar mitzva" → "Bar Mitzva"); small words do, only first. */
export function capitalizeWords(s: string): string {
  let first = true;
  return s.replace(/[A-Za-z][A-Za-z']*/g, (w) => {
    const isFirst = first;
    first = false;
    if (w !== w.toLowerCase()) return w;
    if (!isFirst && SMALL_WORDS.has(w)) return w;
    return w[0]!.toUpperCase() + w.slice(1);
  });
}

/** File names that say nothing: no word of two letters or more, in any script ("Track 01", "07-01-4", "02-02B~1"). */
export function isGenericTitle(title: string): boolean {
  return !/\p{L}{2,}/u.test(title.replace(/\btrack\b/gi, ""));
}

// ---------------------------------------------------------------- plan

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

interface Candidate {
  readonly key: string;
  readonly rec: Recording;
  readonly shiur: Shiur | null;
}

export function buildTagPlan(input: TagPlanInput): TagPlan {
  const albums = input.albums ?? FOLDER_ALBUMS;
  const overrides = input.titleOverrides ?? TITLE_OVERRIDES;
  const errors: TagPlanIssue[] = [];
  const warnings: TagPlanIssue[] = [];

  const shiurOf = new Map<string, Shiur>();
  for (const s of input.ingest.shiurim) for (const rid of s.recordingIds) if (!shiurOf.has(rid)) shiurOf.set(rid, s);

  const byFolder = new Map<string, Candidate[]>();
  for (const rec of input.ingest.recordings) {
    if (rec.duplicateOf !== null) continue;
    const key = servedKey(rec.audioKey, input.transcoded);
    if (key === null) {
      warnings.push({ key: rec.audioKey, message: "no playable MP3 (not transcoded); not tagged" });
      continue;
    }
    const folder = folderOf(key);
    const list = byFolder.get(folder) ?? [];
    list.push({ key, rec, shiur: shiurOf.get(rec.id) ?? null });
    byFolder.set(folder, list);
  }

  for (const folder of Object.keys(albums)) {
    if (!byFolder.has(folder)) errors.push({ key: folder, message: "album table lists a folder with no recording" });
  }

  const entries: TagPlanEntry[] = [];
  for (const [folder, list] of byFolder) {
    const fa = albums[folder];
    if (!fa) {
      for (const c of list) errors.push({ key: c.key, message: `folder ${JSON.stringify(folder)} has no album in FOLDER_ALBUMS` });
      continue;
    }
    list.sort((a, b) => collator.compare(fileName(a.key), fileName(b.key)) || (a.key < b.key ? -1 : 1));
    list.forEach((c, i) => entries.push(entryOf(c, fa, i + 1, list.length, input.rejected, overrides[c.key], errors)));
  }

  const planned = new Set(entries.map((e) => e.key));
  for (const key of Object.keys(overrides)) {
    if (!planned.has(key)) errors.push({ key, message: "title override for a key that is not in the plan" });
  }

  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const seen = new Map<string, string>();
  for (const e of entries) {
    const disc = e.frames.TPOS ?? "";
    const k = `${e.frames.TALB}\u0000${disc}\u0000${e.frames.TIT2.toLowerCase()}`;
    const other = seen.get(k);
    if (other) warnings.push({ key: e.key, message: `same album and title as ${other}` });
    else seen.set(k, e.key);
  }

  let cover: PlannedCover | null = null;
  if (input.cover) {
    const path = input.cover.path ?? COVER_PATH;
    if (input.cover.bytes > MAX_COVER_BYTES) errors.push({ key: path, message: `cover is ${input.cover.bytes} bytes (max ${MAX_COVER_BYTES})` });
    if (!/^[0-9a-f]{64}$/.test(input.cover.sha256)) errors.push({ key: path, message: "cover sha256 is not a hex SHA-256" });
    cover = { path, mime: "image/jpeg", pictureType: 3, bytes: input.cover.bytes, sha256: input.cover.sha256 };
  }

  return { version: TAG_PLAN_VERSION, carryOver: [...CARRY_OVER_FRAMES], keep: [...KEEP_FRAMES], keepExcept: KEEP_EXCEPT, cover, entries, errors, warnings };
}

function entryOf(
  c: Candidate,
  fa: FolderAlbum,
  track: number,
  total: number,
  rejected: ReadonlySet<string>,
  override: string | undefined,
  errors: TagPlanIssue[],
): TagPlanEntry {
  const s = c.shiur;
  const lang: Lang = s?.lang ?? (c.key.startsWith(E) ? "en" : "yi");
  const catalogTitle = s ? toPlain(s.catalog.titleOriginal) : "";
  const catalogLatin = catalogTitle !== "" && !HEBREW.test(catalogTitle);
  const parts = s?.recordingIds.length ?? 1;
  const part = s ? s.recordingIds.indexOf(c.rec.id) + 1 : 1;
  const partSuffix = parts > 1 && part > 0 ? ` (part ${part} of ${parts})` : "";

  const fromFile = titleFromFileName(c.key);
  let title: string;
  let titleSource: TitleSource;
  if (override !== undefined) {
    title = toPlain(override);
    titleSource = "override";
  } else if (lang === "en" && s?.catalog.derived === "catalog" && catalogLatin) {
    title = catalogTitle + partSuffix;
    titleSource = "catalog";
  } else if (!isGenericTitle(fromFile) && fromFile !== "") {
    title = fromFile;
    titleSource = "file-name";
  } else if (catalogLatin) {
    title = catalogTitle + partSuffix;
    titleSource = "catalog-for-generic-file-name";
  } else {
    title = `${fa.album} - track ${track}`;
    titleSource = "album-and-track";
  }

  const comment: string[] = [];
  // A catalog title read off the file name or folder says nothing the title does not.
  const catalogSaysMore = catalogTitle !== "" && (HEBREW.test(catalogTitle) || CATALOG_SOURCES.has(s?.catalog.derived ?? ""));
  if (catalogSaysMore && titleSource !== "catalog" && titleSource !== "catalog-for-generic-file-name") {
    if (!title.toLowerCase().includes(catalogTitle.toLowerCase())) comment.push(catalogTitle);
  }
  const heading = s?.catalog.heading ? toPlain(s.catalog.heading) : "";
  if (heading !== "" && heading !== catalogTitle) comment.push(heading);
  const sub = s?.catalog.subTitle ? toPlain(s.catalog.subTitle) : "";
  if (sub !== "") comment.push(sub);
  const years = s?.hebrewYears ?? [];
  if (years.length > 0) comment.push(`Year ${years.join(", ")}`);

  const frames: PlannedFrames = {
    TPE1: ARTIST,
    TPE2: ARTIST,
    TALB: fa.album,
    TIT2: title,
    TRCK: `${track}/${total}`,
    ...(fa.disc ? { TPOS: `${fa.disc[0]}/${fa.disc[1]}` } : {}),
    TCON: GENRE,
    TLAN: ID3_LANG[lang],
    ...(years.length > 0 ? { "TXXX:HEBREW_YEAR": years.join(", ") } : {}),
    COMM: comment,
  };

  for (const [name, value] of [["TALB", fa.album], ["TIT2", title]] as const) {
    if (value === "") errors.push({ key: c.key, message: `empty ${name}` });
    else if (!isLatin1(value)) errors.push({ key: c.key, message: `${name} is not Latin-1: ${JSON.stringify(value)}` });
  }

  const improvedKey = s?.inScope && !rejected.has(c.key) ? cleanedKey(c.key) : null;

  return {
    key: c.key,
    improvedKey,
    recordingId: c.rec.id,
    shiurId: s?.id ?? null,
    lang,
    titleSource,
    frames,
    v1: { title: v1Field(title), artist: v1Field(ARTIST), album: v1Field(fa.album), track, genre: ID3V1_GENRE_SPEECH },
  };
}
