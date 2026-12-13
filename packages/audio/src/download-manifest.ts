/**
 * Manifest of the downloadable audio archive, read by the downloader (`tools/downloader`).
 *
 * One entry per file the downloader can fetch: every original in the tag plan (`src/tag-plan.ts`)
 * and its improved copy. Each entry has its public URL, size and MD5 (from a HEAD of the media
 * host, done by `scripts/download-manifest.ts`), its collection and version, and the readable local
 * path the downloader saves it to:
 *
 *   `Original/Yiddish Shiurim/Parsha 1 - Bereishis (Yiddish)/01 - 01-01 Breishis.mp3`
 *   `Improved by AI/Yiddish Shiurim/Parsha 1 - Bereishis (Yiddish)/01 - 01-01 Breishis.mp3`
 *
 * Paths are built to be safe on Windows, macOS and FAT32 USB sticks (`sanitizeSegment`), and short
 * enough to stay under Windows' 260-character limit inside a typical Documents folder
 * (`MAX_RELATIVE_PATH`). Pure: no I/O.
 */
import type { Lang } from "../../../src/types.ts";
import { mediaUrl } from "./media.ts";
import type { TagPlan, TagPlanEntry } from "./tag-plan.ts";

/** Bump when the format changes in a way an older downloader cannot read. */
export const MANIFEST_SCHEMA_VERSION = 1;

/** Where the downloader looks for the manifest. Upload is a separate, manual step. */
export const MANIFEST_URL = "https://media.emunas.com/downloads/manifest.json";
export const MEDIA_ORIGIN = "https://media.emunas.com";

export type CollectionId = "yiddish" | "english" | "purim";
export type VersionId = "original" | "improved";

export interface ManifestCollection {
  readonly id: CollectionId;
  /** Display name, also the collection's folder name. */
  readonly name: string;
  readonly language: Lang;
}

export interface ManifestVersion {
  readonly id: VersionId;
  /** Display name, also the top folder name. */
  readonly name: string;
  readonly description: string;
}

export interface ManifestFile {
  /** Public URL, each key segment percent-encoded (`mediaUrl`). */
  readonly url: string;
  readonly size: number;
  /** Lowercase hex MD5 of the object, or null when unknown (multipart upload); then size only. */
  readonly md5: string | null;
  readonly collection: CollectionId;
  readonly version: VersionId;
  /** Local path relative to the download folder, `/`-separated, sanitized. */
  readonly path: string;
}

export interface DownloadManifest {
  readonly schemaVersion: typeof MANIFEST_SCHEMA_VERSION;
  readonly generatedAt: string;
  readonly tagPlanVersion: number;
  readonly collections: readonly ManifestCollection[];
  readonly versions: readonly ManifestVersion[];
  readonly files: readonly ManifestFile[];
}

/** Size and MD5 of one bucket object, as the media host reports them. */
export interface ObjectInfo {
  readonly size: number;
  readonly md5: string | null;
}

interface CollectionRule extends ManifestCollection {
  /** Bucket key prefix of the collection's originals. */
  readonly prefix: string;
}

export const COLLECTIONS: readonly CollectionRule[] = [
  { id: "yiddish", name: "Yiddish Shiurim", language: "yi", prefix: "01 Harav Moshe Wolfson - Yiddish Shiurim/" },
  { id: "english", name: "English Shiurim", language: "en", prefix: "02 Harav Moshe Wolfson - English Shiurim/" },
  { id: "purim", name: "Purim Seudos", language: "yi", prefix: "PURIM SEUDOS/" },
];

export const VERSIONS: readonly ManifestVersion[] = [
  { id: "original", name: "Original", description: "The recording as it was made." },
  { id: "improved", name: "Improved by AI", description: "The same recording with the sound improved by AI." },
];

// ---------------------------------------------------------------- paths

/** Longest path segment we write (FAT32 allows 255; shorter reads better and leaves room). */
export const MAX_SEGMENT = 100;
/**
 * Longest relative path, in UTF-16 units. Windows' limit is 260 for the full path. A root such as
 * `C:\Users\<20-char name>\OneDrive\Documents\Shiurim - Harav Moshe Wolfson\` is about 80, and the
 * downloader adds `.part` while a file is incomplete; 160 leaves a margin for longer user names.
 */
export const MAX_RELATIVE_PATH = 160;

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * A string made safe as one file or folder name on Windows, macOS and FAT32:
 * `"` → `'`; `: / \ |` → `-`; whitespace collapsed to one space; `< > ? *` and other control characters dropped;
 * no leading spaces, no trailing dots or spaces; reserved Windows names (`CON`, `NUL`, `COM1`…, also
 * with an extension) get a `_`; at most `max` characters, cut at a word where possible. Never empty.
 */
export function sanitizeSegment(s: string, max = MAX_SEGMENT): string {
  let out = s
    .normalize("NFC")
    .replace(/"/g, "'")
    .replace(/[:/\\|]/g, "-")
    .replace(/\s+/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[<>?*\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
  out = trimEnd(out);
  if (out.length > max) out = cut(out, max);
  if (out === "") out = "_";
  const base = out.split(".")[0] ?? out;
  if (RESERVED.test(base.trim())) out = cut(`${base}_${out.slice(base.length)}`, max);
  return out;
}

/** No trailing dots or spaces (Windows drops them, so the name would not round-trip). */
function trimEnd(s: string): string {
  return s.replace(/[. ]+$/, "");
}

/** At most `max` characters, at the last space when that keeps most of the text, without a trailing dot/space/dash. */
function cut(s: string, max: number): string {
  if (s.length <= max) return trimEnd(s);
  let c = s.slice(0, max);
  const space = c.lastIndexOf(" ");
  if (space >= max * 0.6) c = c.slice(0, space);
  // Do not end inside a UTF-16 surrogate pair.
  if (/[\ud800-\udbff]$/.test(c)) c = c.slice(0, -1);
  return trimEnd(c.replace(/[\s\-–(,]+$/, "")) || "_";
}

/** `n/total` → zero-padded `n` (at least two digits, as wide as the total). */
export function trackNumber(trck: string): string {
  const [n = "", total = n] = trck.split("/");
  const width = Math.max(2, total.length);
  if (!/^\d+$/.test(n)) throw new Error(`Track ${JSON.stringify(trck)} is not n/total`);
  return n.padStart(width, "0");
}

/**
 * The title without a leading number that only repeats the track number ("15 Bris Milah" on track
 * 15 → "Bris Milah"), so the file name does not read "15 - 15 Bris Milah". A number that says
 * something else ("04-01-3 Oir Hachaim" on track 8) stays.
 */
export function titleForFileName(title: string, trck: string): string {
  const m = /^(\d+)[\s._-]+(?=\S)/.exec(title);
  if (!m || Number(m[1]) !== Number(trck.split("/")[0])) return title;
  const rest = title.slice(m[0].length);
  return /^\d/.test(rest) || !/\p{L}{2,}/u.test(rest) ? title : rest;
}

/** The file name: `<disc->NN - <title><.ext>`, sanitized and at most `max` characters. */
export function fileNameFor(entry: Pick<TagPlanEntry, "key" | "frames">, max: number): string {
  const ext = (/\.[A-Za-z0-9]{1,5}$/.exec(entry.key)?.[0] ?? ".mp3").toLowerCase();
  const disc = entry.frames.TPOS ? `${entry.frames.TPOS.split("/")[0]}-` : "";
  const prefix = `${disc}${trackNumber(entry.frames.TRCK)} - `;
  const room = Math.min(max, MAX_SEGMENT) - prefix.length - ext.length;
  if (room < 8) throw new Error(`No room for a title in ${max} characters: ${entry.key}`);
  return `${prefix}${sanitizeSegment(titleForFileName(entry.frames.TIT2, entry.frames.TRCK), room)}${ext}`;
}

/** The longest top folder name, so both versions get the same file names. */
const TOP_FOLDER_LENGTH = Math.max(...VERSIONS.map((v) => sanitizeSegment(v.name).length));

/**
 * Path below the version folder: `<collection>/<album>/<file>`. The file name is cut so the whole
 * path, under the longest version folder, stays within `MAX_RELATIVE_PATH`.
 */
export function pathWithinVersion(entry: Pick<TagPlanEntry, "key" | "frames">, collection: ManifestCollection): string {
  const dirs = [sanitizeSegment(collection.name), sanitizeSegment(entry.frames.TALB)];
  const used = TOP_FOLDER_LENGTH + 1 + dirs.reduce((n, d) => n + d.length + 1, 0);
  return [...dirs, fileNameFor(entry, MAX_RELATIVE_PATH - used)].join("/");
}

export function collectionOf(key: string): CollectionRule {
  const c = COLLECTIONS.find((r) => key.startsWith(r.prefix));
  if (!c) throw new Error(`Key is in no download collection: ${key}`);
  return c;
}

// ---------------------------------------------------------------- manifest

/**
 * The manifest for a tag plan. `info` gives the size and MD5 of a bucket key; it throws or returns
 * undefined for an object it does not know, which is an error. Throws on a plan with errors, on a
 * key in no collection, and on two files with the same local path (compared case-insensitively, as
 * Windows and macOS do).
 */
export function buildManifest(
  plan: Pick<TagPlan, "version" | "entries" | "errors">,
  info: (key: string) => ObjectInfo | undefined,
  generatedAt: string,
): DownloadManifest {
  if (plan.errors.length > 0) throw new Error(`The tag plan has ${plan.errors.length} errors; fix them first`);
  const files: ManifestFile[] = [];
  const add = (key: string, version: ManifestVersion, collection: CollectionRule, within: string) => {
    const o = info(key);
    if (!o) throw new Error(`No size for ${key}`);
    if (!Number.isSafeInteger(o.size) || o.size <= 0) throw new Error(`Bad size ${o.size} for ${key}`);
    if (o.md5 !== null && !/^[0-9a-f]{32}$/.test(o.md5)) throw new Error(`Bad md5 ${o.md5} for ${key}`);
    files.push({
      url: mediaUrl(key, MEDIA_ORIGIN),
      size: o.size,
      md5: o.md5,
      collection: collection.id,
      version: version.id,
      path: `${sanitizeSegment(version.name)}/${within}`,
    });
  };
  const [original, improved] = VERSIONS as readonly [ManifestVersion, ManifestVersion];
  for (const e of plan.entries) {
    const collection = collectionOf(e.key);
    const within = pathWithinVersion(e, collection);
    add(e.key, original, collection, within);
    if (e.improvedKey !== null) add(e.improvedKey, improved, collection, within);
  }

  const order = (f: ManifestFile) =>
    `${VERSIONS.findIndex((v) => v.id === f.version)}${COLLECTIONS.findIndex((c) => c.id === f.collection)}`;
  files.sort((a, b) => order(a).localeCompare(order(b)) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const seen = new Map<string, string>();
  for (const f of files) {
    if (f.path.length > MAX_RELATIVE_PATH) throw new Error(`Path too long (${f.path.length}): ${f.path}`);
    const k = f.path.toLowerCase();
    const other = seen.get(k);
    if (other) throw new Error(`Two files would be saved as ${f.path}: ${other} and ${f.url}`);
    seen.set(k, f.url);
  }

  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    generatedAt,
    tagPlanVersion: plan.version,
    collections: COLLECTIONS.map(({ id, name, language }) => ({ id, name, language })),
    versions: VERSIONS,
    files,
  };
}

/**
 * The MD5 in an R2 ETag: a plain 32-hex ETag (single-part upload) is the object's MD5; a multipart
 * ETag (`<hex>-<parts>`), a weak one or none gives null.
 */
export function md5FromEtag(etag: string | null): string | null {
  if (etag === null) return null;
  const m = /^"?([0-9a-fA-F]{32})"?$/.exec(etag.trim());
  return m ? m[1]!.toLowerCase() : null;
}
