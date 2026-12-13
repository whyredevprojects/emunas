/**
 * Write the ID3 tag plan (src/tag-plan.ts) for every downloadable MP3 and its improved copy.
 * Reads `data/derived/ingest.json`, `site-policy/audio-transcoded.json` and
 * `site-policy/audio-cleaned.json`. Writes nothing to R2 and needs no credentials.
 *
 *   npm run tags:plan --workspace=@emunas/audio
 *
 * Output in `out/audio-tags/` (gitignored, regenerated on every run):
 * - `plan.json`: the full plan, the input of the tag applier.
 * - `plan.tsv`: one row per file for review (key, album, disc, track, title, title source, comment).
 * - `albums.tsv`: one row per album with its file count, to check names and track totals at a glance.
 * Exits 1 when the plan has errors (a folder without an album, a non-Latin title, …).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { IngestOutput } from "../../../src/types.ts";
import { COVER_PATH, buildTagPlan, type TagPlan } from "../src/tag-plan.ts";
import { INGEST_PATH, POLICY_PATH, REPO_ROOT, readPolicy } from "./transcode-wma.ts";
import { readRejected } from "./verify-cleaned.ts";

export const OUT_DIR = join(REPO_ROOT, "out", "audio-tags");

/** Size and hash of the cover picture; it must be a baseline (not progressive) JPEG. */
export function coverInfo(path: string = join(REPO_ROOT, COVER_PATH)): { bytes: number; sha256: string } {
  const b = readFileSync(path);
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error(`${path}: not a JPEG`);
  // SOF2 (0xFFC2) marks a progressive JPEG; scan the segment markers before the image data.
  for (let i = 2; i + 3 < b.length && b[i] === 0xff; ) {
    const marker = b[i + 1]!;
    if (marker === 0xc2) throw new Error(`${path}: progressive JPEG; save it as baseline`);
    if (marker === 0xda) break;
    i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
  }
  return { bytes: b.length, sha256: createHash("sha256").update(b).digest("hex") };
}

const tsvCell = (s: string) => s.replace(/[\t\r\n]+/g, " ");

export function planTsv(plan: TagPlan): string {
  const head = ["key", "album", "disc", "track", "title", "titleSource", "comment", "improved"];
  const rows = plan.entries.map((e) =>
    [
      e.key,
      e.frames.TALB,
      e.frames.TPOS ?? "",
      e.frames.TRCK,
      e.frames.TIT2,
      e.titleSource,
      e.frames.COMM.join(" | "),
      e.improvedKey ? "yes" : "no",
    ].map(tsvCell),
  );
  return [head, ...rows].map((r) => r.join("\t")).join("\n") + "\n";
}

export function albumsTsv(plan: TagPlan): string {
  const count = new Map<string, number>();
  for (const e of plan.entries) count.set(e.frames.TALB, (count.get(e.frames.TALB) ?? 0) + 1);
  const rows = [...count].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
  return ["album\tfiles", ...rows.map(([a, n]) => `${tsvCell(a)}\t${n}`)].join("\n") + "\n";
}

function main(): void {
  const ingest = JSON.parse(readFileSync(INGEST_PATH, "utf8")) as IngestOutput;
  const plan = buildTagPlan({
    ingest,
    transcoded: new Set(readPolicy(POLICY_PATH).mp3Siblings),
    rejected: readRejected(),
    cover: coverInfo(),
  });

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "plan.json"), JSON.stringify(plan, null, 1) + "\n");
  writeFileSync(join(OUT_DIR, "plan.tsv"), planTsv(plan));
  writeFileSync(join(OUT_DIR, "albums.tsv"), albumsTsv(plan));

  const by = <K extends string>(f: (e: TagPlan["entries"][number]) => K) => {
    const m = new Map<K, number>();
    for (const e of plan.entries) m.set(f(e), (m.get(f(e)) ?? 0) + 1);
    return [...m].map(([k, n]) => `${k} ${n}`).join(", ");
  };
  const improved = plan.entries.filter((e) => e.improvedKey !== null).length;
  console.log(`tag plan v${plan.version}: ${plan.entries.length} originals, ${improved} improved copies`);
  console.log(`  cover: ${plan.cover ? `${plan.cover.path} (${plan.cover.bytes} bytes)` : "none"}`);
  console.log(`  albums: ${new Set(plan.entries.map((e) => e.frames.TALB)).size}`);
  console.log(`  title from: ${by((e) => e.titleSource)}`);
  console.log(`  language: ${by((e) => e.lang)}`);
  console.log(`  written to ${OUT_DIR}/{plan.json,plan.tsv,albums.tsv}`);
  for (const w of plan.warnings) console.log(`  warning: ${w.key}: ${w.message}`);
  for (const e of plan.errors) console.error(`  ERROR: ${e.key}: ${e.message}`);
  if (plan.errors.length > 0) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
