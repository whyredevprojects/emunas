/**
 * Apply the ID3 tag plan (`out/audio-tags/plan.json`, from `npm run tags:plan`) to the MP3s in the
 * `emunas` R2 bucket: the originals and their improved copies. Tagging is done by mutagen through
 * `scripts/id3_tag.py`; this script only handles the bucket.
 *
 *   npm run tags:apply --workspace=@emunas/audio                        # dry run (default)
 *   npm run tags:apply --workspace=@emunas/audio -- --sample 48 --keep 6
 *   npm run tags:apply --workspace=@emunas/audio -- --apply [--limit N] [--only <key prefix>]
 *
 * Dry run (writes nothing to R2):
 * 1. Reads the tag block (ID3v2 header, by range request) and the last 128 bytes (ID3v1) of every
 *    planned object. It reports what would change: frames added, changed and dropped, and the
 *    descriptions that would be carried over.
 * 2. Downloads a sample (one file per album, alternating original and improved copy), tags it
 *    locally with mutagen and runs every check of a real run. The first `--keep` tagged files are
 *    left in `out/audio-tags/sample/` to try on a player.
 * Writes `out/audio-tags/dry-run.json` and `dry-run.md`.
 *
 * `--apply`, per object: HEAD, download, tag and check locally (the audio between the tags must be
 * byte-for-byte unchanged, and the tags must read back as planned), back up the original tag
 * blocks to `tag-backup/<key>.head` / `.tail` (never overwritten, so they keep the first original),
 * HEAD again and skip if the object changed meanwhile, PUT with the object's content type, cache
 * and metadata headers, and HEAD to check the size. Done keys go to `out/audio-tags/applied.jsonl`,
 * and a rerun skips them. Restore: `.head` + audio + `.tail`.
 *
 * Needs `python3` with mutagen (`pip install mutagen`) and the R2 credentials in the repo-root `.env`
 * (see transcode-wma.ts). Never reads or writes keys under `transcripts/`.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type HeadObjectCommandOutput } from "@aws-sdk/client-s3";
import { refuseKey } from "../src/media.ts";
import { TAG_PLAN_VERSION, type TagPlan, type TagPlanEntry } from "../src/tag-plan.ts";
import { REPO_ROOT, loadEnv, s3FromEnv, type S3Like } from "./transcode-wma.ts";

const run = promisify(execFile);

export const OUT_DIR = join(REPO_ROOT, "out", "audio-tags");
export const PLAN_PATH = join(OUT_DIR, "plan.json");
export const APPLIED_LOG = join(OUT_DIR, "applied.jsonl");
export const BACKUP_PREFIX = "tag-backup/";
const HELPER = join(dirname(fileURLToPath(import.meta.url)), "id3_tag.py");
/** Largest ID3v2 tag the dry run downloads (the archive's are a few KB). */
const MAX_TAG_BYTES = 4 * 1024 * 1024;

export interface Target {
  readonly key: string;
  readonly kind: "original" | "improved";
  readonly entry: TagPlanEntry;
}

/** Every object the plan tags: each original, then its improved copy when it has one. */
export function targetsOf(plan: Pick<TagPlan, "entries">): Target[] {
  const out: Target[] = [];
  for (const entry of plan.entries) {
    out.push({ key: entry.key, kind: "original", entry });
    if (entry.improvedKey) out.push({ key: entry.improvedKey, kind: "improved", entry });
  }
  return out;
}

/** Throws unless `key` is an MP3 key this script may read and rewrite. */
export function assertTaggableKey(key: string): string {
  if (key.toLowerCase().includes("transcripts/") || key.startsWith(BACKUP_PREFIX) || refuseKey(key) !== null || !/\.mp3$/i.test(key)) {
    throw new Error(`Refusing key ${JSON.stringify(key)}: not a plain .mp3 audio key`);
  }
  return key;
}

/** Size of the ID3v2 tag(s) at the start of `head` (10-byte header + syncsafe size + footer), 0 if none. */
export function id3v2Size(head: Uint8Array): number {
  if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0;
  const size = ((head[6]! & 0x7f) << 21) | ((head[7]! & 0x7f) << 14) | ((head[8]! & 0x7f) << 7) | (head[9]! & 0x7f);
  return 10 + size + (head[5]! & 0x10 ? 10 : 0);
}

/** The frames a planned file gets, as `frames_of` in id3_tag.py names them (COMM text without carry-over). */
export function plannedFrames(entry: TagPlanEntry, hasCover: boolean): Map<string, string> {
  const f = entry.frames;
  const m = new Map<string, string>();
  for (const k of ["TPE1", "TPE2", "TALB", "TIT2", "TRCK", "TPOS", "TCON", "TLAN"] as const) {
    const v = f[k];
    if (v !== undefined) m.set(k, v);
  }
  if (f["TXXX:HEBREW_YEAR"] !== undefined) m.set("TXXX:HEBREW_YEAR", f["TXXX:HEBREW_YEAR"]);
  if (f.COMM.length > 0) m.set(`COMM::${f.TLAN}`, f.COMM.join("\n"));
  if (hasCover) m.set("APIC:", "cover");
  return m;
}

export interface FrameDiff {
  readonly added: string[];
  readonly changed: string[];
  readonly dropped: string[];
  /** Old frames copied unchanged (publisher attribution). */
  readonly kept: string[];
  /** Old COMM / TXXX:comment texts that the new COMM keeps. */
  readonly carried: string[];
}

/** What tagging `entry` does to a file whose current frames are `old` ({key: texts}, from id3_tag.py read). */
export function diffFrames(
  old: Readonly<Record<string, readonly string[]>>,
  entry: TagPlanEntry,
  hasCover: boolean,
  carryOver: readonly string[],
  keep: readonly string[] = [],
  keepExcept: Readonly<Record<string, readonly string[]>> = {},
  coverSha256: string | null = null,
): FrameDiff {
  const want = plannedFrames(entry, hasCover);
  const commKey = `COMM::${entry.frames.TLAN}`;
  const added: string[] = [];
  const changed: string[] = [];
  const dropped: string[] = [];
  for (const [k, v] of want) {
    if (k === commKey && !old[k] && entry.frames.COMM.length === 0) continue;
    const o = old[k];
    if (!o) added.push(k);
    else if (k === "APIC:") {
      // id3_tag.py reads a picture as "<mime> type<n> <bytes>B <sha256>".
      if (coverSha256 === null || !o.some((x) => x.endsWith(` ${coverSha256}`))) changed.push(k);
    } else if (k === commKey) {
      // The planned lines come first; anything after them is a carried-over description.
      if (!o.join("\n").startsWith(v)) changed.push(k);
    } else if (o.join("\n") !== v) changed.push(k);
  }
  const kept: string[] = [];
  for (const [k, texts] of Object.entries(old)) {
    if (want.has(k)) continue;
    // A comment of carried-over descriptions only (the plan has no lines of its own).
    if (k === commKey && entry.frames.COMM.length === 0) continue;
    const name = k.split(":")[0]!;
    const value = name.startsWith("W") && k.includes(":") ? k.slice(k.indexOf(":") + 1) : texts.join("\n");
    if (keep.includes(name) && value.trim() !== "" && !(keepExcept[name] ?? []).includes(value)) kept.push(k);
    else dropped.push(k);
  }
  const carried: string[] = [];
  const planned = new Set(entry.frames.COMM);
  for (const [k, texts] of Object.entries(old)) {
    const name = k.split(":")[0];
    const isComm = name === "COMM" && carryOver.includes("COMM") && !k.startsWith("COMM:iTun");
    const isTxxx = k.toLowerCase() === "txxx:comment" && carryOver.includes("TXXX:comment");
    if (!isComm && !isTxxx) continue;
    for (const t of texts) {
      for (const line of t.split("\n")) {
        const s = line.trim();
        if (s && !planned.has(s) && !carried.includes(s)) carried.push(s);
      }
    }
  }
  return { added, changed, dropped, kept, carried };
}

// ---------------------------------------------------------------- bucket and helper

async function getBytes(client: S3Like, bucket: string, key: string, range?: string): Promise<{ bytes: Uint8Array; total: number | null }> {
  const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key, ...(range ? { Range: range } : {}) }));
  const bytes = await res.Body!.transformToByteArray();
  const total = res.ContentRange ? Number(res.ContentRange.split("/")[1]) : (res.ContentLength ?? null);
  return { bytes, total };
}

export async function helper<T>(mode: "read" | "apply", payload: unknown, dir: string): Promise<T> {
  const path = join(dir, `${mode}-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(path, JSON.stringify(payload));
  try {
    const { stdout } = await run("python3", ["-I", HELPER, mode, path], { maxBuffer: 512 * 1024 * 1024 });
    return JSON.parse(stdout) as T;
  } finally {
    rmSync(path, { force: true });
  }
}

export async function checkMutagen(): Promise<string> {
  try {
    const { stdout } = await run("python3", ["-I", "-c", "import mutagen; print(mutagen.version_string)"]);
    return stdout.trim();
  } catch {
    throw new Error("python3 with mutagen is needed: pip install mutagen");
  }
}

async function pool<T, R>(items: readonly T[], n: number, f: (t: T, i: number) => Promise<R>, progress?: (done: number) => void): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]!, i);
        progress?.(++done);
      }
    }),
  );
  return out;
}

interface ApplyResult {
  ok: boolean;
  errors: string[];
  audioSha256?: string;
  oldVersion?: string | null;
  oldTagBytes?: number;
  oldV1?: boolean;
  newTagBytes?: number;
  oldFrames?: Record<string, string[]>;
  carried?: string[];
  kept?: string[];
  durationSec?: number;
}

interface ReadResult {
  version?: string | null;
  frames?: Record<string, string[]>;
  error?: string;
}

function loadPlan(): TagPlan {
  if (!existsSync(PLAN_PATH)) throw new Error(`${PLAN_PATH} is missing: run npm run tags:plan first`);
  const plan = JSON.parse(readFileSync(PLAN_PATH, "utf8")) as TagPlan;
  if (plan.version !== TAG_PLAN_VERSION) throw new Error(`plan.json is v${plan.version}, this script applies v${TAG_PLAN_VERSION}: rerun tags:plan`);
  if (plan.errors.length > 0) throw new Error(`plan.json has ${plan.errors.length} errors: fix them and rerun tags:plan`);
  if (plan.cover) {
    const sha = createHash("sha256").update(readFileSync(join(REPO_ROOT, plan.cover.path))).digest("hex");
    if (sha !== plan.cover.sha256) throw new Error(`${plan.cover.path} changed since the plan was made: rerun tags:plan`);
  }
  return plan;
}

const coverJob = (plan: TagPlan) => (plan.cover ? { path: join(REPO_ROOT, plan.cover.path), sha256: plan.cover.sha256 } : null);

// ---------------------------------------------------------------- dry run

/** One file per album, alternating original and improved copy, up to `n`. */
export function sampleOf(targets: readonly Target[], n: number): Target[] {
  const byAlbum = new Map<string, Target[]>();
  for (const t of targets) byAlbum.set(t.entry.frames.TALB, [...(byAlbum.get(t.entry.frames.TALB) ?? []), t]);
  const out: Target[] = [];
  let i = 0;
  for (const list of byAlbum.values()) {
    const want = i++ % 2 === 0 ? "original" : "improved";
    out.push(list.find((t) => t.kind === want) ?? list[0]!);
  }
  return out.slice(0, n);
}

async function dryRun(opts: { sample: number; keep: number; concurrency: number }): Promise<void> {
  const plan = loadPlan();
  console.log(`mutagen ${await checkMutagen()}`);
  const env = loadEnv();
  const client = s3FromEnv(env);
  const bucket = env.R2_BUCKET || "emunas";
  const targets = targetsOf(plan);
  for (const t of targets) assertTaggableKey(t.key);
  const work = mkdtempSync(join(tmpdir(), "tag-dry-"));
  const hasCover = plan.cover !== null;

  try {
    // 1. Tag blocks of every object.
    console.log(`reading the tag blocks of ${targets.length} objects …`);
    const missing: string[] = [];
    const tails = new Map<string, boolean>();
    const headPaths = new Map<string, string>();
    const sizes = new Map<string, number>();
    let lastPrint = 0;
    await pool(
      targets,
      opts.concurrency,
      async (t, i) => {
        try {
          const first = await getBytes(client, bucket, t.key, "bytes=0-9");
          const size = id3v2Size(first.bytes);
          if (first.total !== null) sizes.set(t.key, first.total);
          const path = join(work, `h${i}.bin`);
          if (size > 0) {
            const head = await getBytes(client, bucket, t.key, `bytes=0-${Math.min(size, MAX_TAG_BYTES) - 1}`);
            writeFileSync(path, head.bytes);
          } else writeFileSync(path, new Uint8Array());
          headPaths.set(t.key, path);
          const tail = await getBytes(client, bucket, t.key, "bytes=-128");
          tails.set(t.key, tail.bytes[0] === 0x54 && tail.bytes[1] === 0x41 && tail.bytes[2] === 0x47);
        } catch (e) {
          const code = (e as { name?: string }).name;
          if (code === "NoSuchKey" || code === "NotFound") missing.push(t.key);
          else throw e;
        }
      },
      (done) => {
        if (done - lastPrint >= 250 || done === targets.length) {
          lastPrint = done;
          console.log(`  ${done}/${targets.length}`);
        }
      },
    );

    const read = await helper<Record<string, ReadResult>>("read", [...headPaths.values()], work);
    const tally = new Map<string, { added: number; changed: number; dropped: number; kept: number }>();
    const bump = (k: string, field: "added" | "changed" | "dropped" | "kept") => {
      const name = k.startsWith("PRIV:") ? "PRIV:*" : k.startsWith("COMM:") ? "COMM" : k;
      const t = tally.get(name) ?? { added: 0, changed: 0, dropped: 0, kept: 0 };
      t[field]++;
      tally.set(name, t);
    };
    const versions = new Map<string, number>();
    const readErrors: { key: string; error: string }[] = [];
    const carriedAll: { key: string; carried: string[] }[] = [];
    let unchanged = 0;
    for (const t of targets) {
      const p = headPaths.get(t.key);
      if (!p) continue;
      const r = read[p]!;
      if (r.error) {
        readErrors.push({ key: t.key, error: r.error });
        continue;
      }
      const v = r.version ?? "none";
      versions.set(v, (versions.get(v) ?? 0) + 1);
      const d = diffFrames(r.frames ?? {}, t.entry, hasCover, plan.carryOver, plan.keep, plan.keepExcept, plan.cover?.sha256 ?? null);
      d.added.forEach((k) => bump(k, "added"));
      d.changed.forEach((k) => bump(k, "changed"));
      d.dropped.forEach((k) => bump(k, "dropped"));
      d.kept.forEach((k) => bump(k, "kept"));
      if (d.carried.length > 0) carriedAll.push({ key: t.key, carried: d.carried });
      if (d.added.length + d.changed.length + d.dropped.length === 0) unchanged++;
    }
    const withV1 = [...tails.values()].filter(Boolean).length;

    // 2. Full tag-and-check on a sample.
    const sample = sampleOf(
      targets.filter((t) => headPaths.has(t.key)),
      opts.sample,
    );
    const keepDir = join(OUT_DIR, "sample");
    rmSync(keepDir, { recursive: true, force: true });
    mkdirSync(keepDir, { recursive: true });
    console.log(`downloading and tagging a sample of ${sample.length} files …`);
    const sampleResults = await pool(sample, 4, async (t, i) => {
      const src = join(work, `s${i}.mp3`);
      const { bytes } = await getBytes(client, bucket, t.key);
      writeFileSync(src, bytes);
      const keep = i < opts.keep;
      const name = `${String(i + 1).padStart(2, "0")} ${t.kind} - ${t.key.slice(t.key.lastIndexOf("/") + 1)}`;
      const dst = keep ? join(keepDir, name) : join(work, `s${i}.tagged.mp3`);
      const r = await helper<ApplyResult>("apply", { src, dst, entry: t.entry, cover: coverJob(plan), carryOver: plan.carryOver, keep: plan.keep, keepExcept: plan.keepExcept }, work);
      rmSync(src, { force: true });
      if (!keep) rmSync(dst, { force: true });
      return { key: t.key, kind: t.kind, bytes: bytes.length, keptCopy: keep ? dst : null, ...r };
    });

    const totalBytes = targets.reduce((a, t) => a + (sizes.get(t.key) ?? 0), 0);
    const report = {
      generatedAt: new Date().toISOString(),
      planVersion: plan.version,
      objects: targets.length,
      originals: targets.filter((t) => t.kind === "original").length,
      improved: targets.filter((t) => t.kind === "improved").length,
      totalBytes,
      missing,
      readErrors,
      id3v2Versions: Object.fromEntries(versions),
      withId3v1: withV1,
      alreadyAsPlanned: unchanged,
      frames: Object.fromEntries([...tally].sort(([a], [b]) => a.localeCompare(b))),
      carried: carriedAll,
      sample: sampleResults.map(({ oldFrames, ...rest }) => ({ ...rest, oldFrameKeys: Object.keys(oldFrames ?? {}) })),
    };
    writeFileSync(join(OUT_DIR, "dry-run.json"), JSON.stringify(report, null, 1) + "\n");
    writeFileSync(join(OUT_DIR, "dry-run.md"), dryRunMarkdown(report));
    console.log(dryRunMarkdown(report));
    if (missing.length > 0 || readErrors.length > 0 || sampleResults.some((r) => !r.ok)) process.exitCode = 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

type DryRunReport = {
  objects: number;
  originals: number;
  improved: number;
  totalBytes: number;
  missing: string[];
  readErrors: { key: string; error: string }[];
  id3v2Versions: Record<string, number>;
  withId3v1: number;
  alreadyAsPlanned: number;
  frames: Record<string, { added: number; changed: number; dropped: number; kept: number }>;
  carried: { key: string; carried: string[] }[];
  sample: { key: string; kind: string; ok: boolean; errors: string[]; keptCopy: string | null; kept?: string[]; carried?: string[]; oldTagBytes?: number; newTagBytes?: number }[];
};

export function dryRunMarkdown(r: DryRunReport): string {
  const L: string[] = [];
  L.push(`# Tag dry run`, ``);
  L.push(`- Objects: ${r.objects} (${r.originals} originals, ${r.improved} improved copies), ${(r.totalBytes / 1e9).toFixed(2)} GB in all`);
  L.push(`- Missing in the bucket: ${r.missing.length}${r.missing.length ? ` (${r.missing.slice(0, 5).join("; ")})` : ""}`);
  L.push(`- Tags that could not be read: ${r.readErrors.length}`);
  L.push(`- ID3v2 versions now: ${Object.entries(r.id3v2Versions).map(([k, v]) => `${k}: ${v}`).join(", ")}; with an ID3v1 tag: ${r.withId3v1}`);
  L.push(`- Already exactly as planned: ${r.alreadyAsPlanned}`);
  L.push(`- Files with descriptions beyond the plan's comment lines (carried over, or to carry): ${r.carried.length}`, ``);
  L.push(`| Frame | Added | Changed | Dropped | Kept |`, `|---|---:|---:|---:|---:|`);
  for (const [k, v] of Object.entries(r.frames)) L.push(`| ${k} | ${v.added} | ${v.changed} | ${v.dropped} | ${v.kept} |`);
  L.push(``, `## Sample: full download, tag and check (${r.sample.filter((s) => s.ok).length}/${r.sample.length} passed)`, ``);
  for (const s of r.sample) {
    const status = s.ok ? "ok" : `FAILED: ${s.errors.join("; ")}`;
    L.push(`- ${s.kind}: ${s.key} — ${status}; tag ${s.oldTagBytes ?? "?"} → ${s.newTagBytes ?? "?"} bytes${s.carried?.length ? `; carried: ${s.carried.join(" | ").slice(0, 100)}` : ""}${s.kept?.length ? `; kept: ${s.kept.join(", ")}` : ""}`);
  }
  const kept = r.sample.filter((s) => s.keptCopy);
  if (kept.length > 0) L.push(``, `Tagged copies to try on a player: ${kept.length} files in out/audio-tags/sample/`);
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------- apply

const COPY_HEADERS = ["ContentType", "CacheControl", "ContentDisposition", "ContentLanguage", "ContentEncoding", "Metadata"] as const;

function appliedKeys(): Set<string> {
  if (!existsSync(APPLIED_LOG)) return new Set();
  return new Set(
    readFileSync(APPLIED_LOG, "utf8")
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => (JSON.parse(l) as { key: string }).key),
  );
}

async function exists(client: S3Like, bucket: string, key: string): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (e) {
    const name = (e as { name?: string }).name;
    if (name === "NotFound" || name === "NoSuchKey") return false;
    throw e;
  }
}

async function applyAll(opts: { limit: number; only: string | null; concurrency: number }): Promise<void> {
  const plan = loadPlan();
  console.log(`mutagen ${await checkMutagen()}`);
  const env = loadEnv();
  const client = s3FromEnv(env);
  const bucket = env.R2_BUCKET || "emunas";
  const done = appliedKeys();
  let targets = targetsOf(plan).filter((t) => !done.has(t.key));
  if (opts.only) targets = targets.filter((t) => t.key.startsWith(opts.only!));
  targets = targets.slice(0, opts.limit);
  for (const t of targets) assertTaggableKey(t.key);
  console.log(`tagging ${targets.length} objects (${done.size} already done) …`);
  const work = mkdtempSync(join(tmpdir(), "tag-apply-"));
  const failures: { key: string; errors: string[] }[] = [];
  try {
    await pool(
      targets,
      opts.concurrency,
      async (t, i) => {
        const src = join(work, `a${i}.mp3`);
        const dst = join(work, `a${i}.tagged.mp3`);
        try {
          const head: HeadObjectCommandOutput = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: t.key }));
          const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: t.key, IfMatch: head.ETag }));
          const bytes = await res.Body!.transformToByteArray();
          writeFileSync(src, bytes);
          const r = await helper<ApplyResult>("apply", { src, dst, entry: t.entry, cover: coverJob(plan), carryOver: plan.carryOver, keep: plan.keep, keepExcept: plan.keepExcept }, work);
          if (!r.ok) throw new Error(r.errors.join("; "));

          // Back up the original tag blocks once; a rerun never overwrites the first backup.
          const headKey = `${BACKUP_PREFIX}${t.key}.head`;
          if (!(await exists(client, bucket, headKey))) {
            const oldHead = bytes.subarray(0, r.oldTagBytes ?? 0);
            await client.send(new PutObjectCommand({ Bucket: bucket, Key: headKey, Body: oldHead, ContentType: "application/octet-stream" }));
            if (r.oldV1) {
              await client.send(
                new PutObjectCommand({ Bucket: bucket, Key: `${BACKUP_PREFIX}${t.key}.tail`, Body: bytes.subarray(bytes.length - 128), ContentType: "application/octet-stream" }),
              );
            }
          }

          const again = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: t.key }));
          if (again.ETag !== head.ETag) throw new Error("object changed while it was being tagged; skipped");
          const body = readFileSync(dst);
          const headers = Object.fromEntries(COPY_HEADERS.flatMap((h) => (head[h] === undefined ? [] : [[h, head[h]]])));
          await client.send(new PutObjectCommand({ Bucket: bucket, Key: t.key, Body: body, ContentType: "audio/mpeg", ...headers }));
          const after = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: t.key }));
          if (after.ContentLength !== body.length) throw new Error(`uploaded size ${after.ContentLength}, expected ${body.length}`);
          appendFileSync(
            APPLIED_LOG,
            JSON.stringify({ key: t.key, oldEtag: head.ETag, newEtag: after.ETag, audioSha256: r.audioSha256, bytes: body.length, at: new Date().toISOString() }) + "\n",
          );
        } catch (e) {
          failures.push({ key: t.key, errors: [e instanceof Error ? e.message : String(e)] });
        } finally {
          rmSync(src, { force: true });
          rmSync(dst, { force: true });
        }
      },
      (n) => {
        if (n % 50 === 0 || n === targets.length) console.log(`  ${n}/${targets.length} (${failures.length} failed)`);
      },
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  for (const f of failures) console.error(`  FAILED ${f.key}: ${f.errors.join("; ")}`);
  console.log(`done: ${targets.length - failures.length} tagged, ${failures.length} failed. Purge the media domain's cache afterwards.`);
  if (failures.length > 0) process.exitCode = 1;
}

// ---------------------------------------------------------------- cli

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const concurrency = Number(arg("--concurrency") ?? (process.argv.includes("--apply") ? 4 : 16));
  if (process.argv.includes("--apply")) {
    await applyAll({ limit: Number(arg("--limit") ?? Infinity), only: arg("--only"), concurrency });
  } else {
    await dryRun({ sample: Number(arg("--sample") ?? 48), keep: Number(arg("--keep") ?? 6), concurrency });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
