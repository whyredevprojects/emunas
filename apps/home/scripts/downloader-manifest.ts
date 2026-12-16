/**
 * Check the Shiurim Downloader release assets and plan their upload to the home site
 * (`emunas.com/files/downloader/`), for `.github/workflows/downloader-site.yml`.
 *
 *   node apps/home/scripts/downloader-manifest.ts --dir <assets> --tag downloader-v1.2.3 \
 *     --released <ISO date or timestamp> --out <dir>
 *
 * Runs on plain Node (type stripping), so the workflow needs no `npm ci`. `<assets>` holds the files
 * `gh release download` fetched: the ten programs (`EXPECTED_ASSETS`, the names publish.sh gives)
 * and SHA256SUMS.txt. Every program must be listed there with its own hash, and nothing else may be
 * in the directory or the sums file. The files are only hashed, never opened or run.
 *
 * Writes `<out>/latest.json` (the manifest the download page reads at `/files/downloader/latest.json`)
 * and `<out>/uploads.tsv`: one line per object, `file <TAB> key <TAB> content-type <TAB>
 * content-disposition`, the programs and SHA256SUMS.txt first and the manifest last, so a reader
 * of the manifest never finds a path that is not uploaded yet.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const TAG_RE = /^downloader-v(\d+\.\d+\.\d+)$/;
export const SUMS_NAME = "SHA256SUMS.txt";
/** R2 keys; the home Worker serves `site/files/<rest>` at `/files/<rest>`. */
export const KEY_PREFIX = "site/files/downloader/latest/";
export const MANIFEST_KEY = "site/files/downloader/latest.json";
export const PATH_PREFIX = "/files/downloader/latest/";

/** The release files, as tools/downloader/publish.sh names them; the download page links each one. */
export const EXPECTED_ASSETS = [
  "Shiurim-Downloader-Windows.exe",
  "Shiurim-Downloader-Windows-ARM.exe",
  "Shiurim-Downloader-Mac-AppleSilicon.zip",
  "Shiurim-Downloader-Mac-Intel.zip",
  "Shiurim-Downloader-Linux.zip",
  "Shiurim-Downloader-Console-Windows.exe",
  "Shiurim-Downloader-Console-Windows-ARM.exe",
  "Shiurim-Downloader-Console-Mac-AppleSilicon.zip",
  "Shiurim-Downloader-Console-Mac-Intel.zip",
  "Shiurim-Downloader-Console-Linux.zip",
] as const;

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SHA_RE = /^[0-9a-f]{64}$/;

export interface Asset {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

export interface ManifestFile {
  readonly name: string;
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

export interface Manifest {
  readonly version: string;
  readonly released: string;
  readonly tag: string;
  readonly files: readonly ManifestFile[];
}

export interface Upload {
  readonly file: string;
  readonly key: string;
  readonly contentType: string;
  readonly contentDisposition: string | null;
}

/** `downloader-v1.2.3` → `1.2.3`; throws for anything else. */
export function versionOf(tag: string): string {
  const m = TAG_RE.exec(tag);
  if (!m?.[1]) throw new Error(`the tag must look like downloader-v1.2.3, got: ${JSON.stringify(tag)}`);
  return m[1];
}

/** An ISO date or timestamp → its UTC calendar date `YYYY-MM-DD`; throws for anything else. */
export function releasedDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(value)) throw new Error(`not an ISO date: ${JSON.stringify(value)}`);
  const t = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(t)) throw new Error(`not an ISO date: ${JSON.stringify(value)}`);
  return new Date(t).toISOString().slice(0, 10);
}

/** The lines of `sha256sum` output (`<hex>  <name>`, or `<hex> *<name>` in binary mode) → name → hash. */
export function parseSums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.replace(/\r$/, "");
    if (line.trim() === "") continue;
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
    if (!m?.[1] || !m[2]) throw new Error(`${SUMS_NAME} line ${i + 1} is not "<sha256>  <name>": ${JSON.stringify(line)}`);
    const name = m[2];
    if (sums.has(name)) throw new Error(`${SUMS_NAME} lists ${name} twice`);
    sums.set(name, m[1].toLowerCase());
  }
  return sums;
}

export function contentTypeOf(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".exe")) return "application/vnd.microsoft.portable-executable";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
  throw new Error(`no content type for ${name}`);
}

export const keyOf = (name: string): string => KEY_PREFIX + name.toLowerCase();
export const pathOf = (name: string): string => PATH_PREFIX + name.toLowerCase();

/**
 * Checks the release (the files found, their hashes, SHA256SUMS.txt) and builds the manifest.
 * `assets` are the programs actually found and hashed; `sums` is SHA256SUMS.txt parsed.
 */
export function buildManifest(tag: string, released: string, assets: readonly Asset[], sums: ReadonlyMap<string, string>): Manifest {
  const version = versionOf(tag);
  const byName = new Map(assets.map((a) => [a.name, a]));
  const expected: readonly string[] = EXPECTED_ASSETS;
  const problems: string[] = [];
  for (const name of EXPECTED_ASSETS) if (!byName.has(name)) problems.push(`${name} is missing from the release`);
  for (const a of assets) {
    if (!expected.includes(a.name)) problems.push(`unexpected file ${a.name}`);
    if (!NAME_RE.test(a.name)) problems.push(`bad file name ${JSON.stringify(a.name)}`);
    if (!Number.isSafeInteger(a.size) || a.size <= 0) problems.push(`${a.name} is empty`);
    if (!SHA_RE.test(a.sha256)) problems.push(`${a.name} has no valid sha256`);
    const listed = sums.get(a.name);
    if (listed === undefined) problems.push(`${a.name} is not in ${SUMS_NAME}`);
    else if (listed !== a.sha256) problems.push(`${a.name} does not match ${SUMS_NAME}`);
  }
  for (const name of sums.keys()) if (!byName.has(name)) problems.push(`${SUMS_NAME} lists ${name}, which is not in the release`);
  if (problems.length > 0) throw new Error(`the release ${tag} cannot be published:\n- ${problems.join("\n- ")}`);
  const files = EXPECTED_ASSETS.map((name) => {
    const a = byName.get(name)!;
    return { name, path: pathOf(name), size: a.size, sha256: a.sha256 };
  });
  return { version, released: releasedDate(released), tag, files };
}

/** The objects to put, in order: the programs, SHA256SUMS.txt, then the manifest. */
export function uploadPlan(manifest: Manifest, dir: string, manifestFile: string): Upload[] {
  const attachment = (name: string) => `attachment; filename="${name}"`;
  return [
    ...manifest.files.map((f) => ({ file: join(dir, f.name), key: keyOf(f.name), contentType: contentTypeOf(f.name), contentDisposition: attachment(f.name) })),
    { file: join(dir, SUMS_NAME), key: keyOf(SUMS_NAME), contentType: contentTypeOf(SUMS_NAME), contentDisposition: attachment(SUMS_NAME) },
    { file: manifestFile, key: MANIFEST_KEY, contentType: "application/json; charset=utf-8", contentDisposition: null },
  ];
}

export function planTsv(plan: readonly Upload[]): string {
  return plan.map((u) => [u.file, u.key, u.contentType, u.contentDisposition ?? ""].join("\t")).join("\n") + "\n";
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function args(argv: readonly string[]): { dir: string; tag: string; released: string; out: string } {
  const got = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === undefined || !["--dir", "--tag", "--released", "--out"].includes(flag) || value === undefined) {
      throw new Error(`usage: downloader-manifest.ts --dir <assets> --tag <tag> --released <date> --out <dir> (at ${JSON.stringify(flag)})`);
    }
    got.set(flag.slice(2), value);
  }
  const need = (k: string) => {
    const v = got.get(k);
    if (v === undefined || v === "") throw new Error(`--${k} is required`);
    return v;
  };
  return { dir: resolve(need("dir")), tag: need("tag"), released: need("released"), out: resolve(need("out")) };
}

function main(): void {
  const { dir, tag, released, out } = args(process.argv.slice(2));
  const names = readdirSync(dir).filter((n) => n !== SUMS_NAME);
  const assets = names.map((name) => {
    const path = join(dir, name);
    if (!statSync(path).isFile()) throw new Error(`${name} is not a file`);
    return { name, size: statSync(path).size, sha256: sha256File(path) };
  });
  const sums = parseSums(readFileSync(join(dir, SUMS_NAME), "utf8"));
  const manifest = buildManifest(tag, released, assets, sums);
  const manifestFile = join(out, "latest.json");
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  writeFileSync(join(out, "uploads.tsv"), planTsv(uploadPlan(manifest, dir, manifestFile)));
  console.log(`${manifest.tag}: ${manifest.files.length} files checked against ${SUMS_NAME}, released ${manifest.released}`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    console.error(`::error::${e instanceof Error ? e.message.replaceAll("\n", "%0A") : String(e)}`);
    process.exit(1);
  }
}
