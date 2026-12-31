/**
 * Reads `.corpus/`, writes the app files three times: as JSON under `.corpus/app/v1/`, where the
 * guard's post-pass scans them, and the same bytes gzipped under `dart/emunas_snapshot/data/v1/`
 * and, named by their hash, in the folder that app-data.emunas.com serves.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import type { OccasionsFile } from "@emunas/corpus/aggregate";
import { SCHEMA_VERSION, type BuildInfo, type CorpusIndex, type LayerSeries, type LayerShiurRefs, type LayerWork, type LayerWorksFile, type PublicShiur } from "@emunas/corpus/public";
import { notesOf } from "./notes.ts";
import { tanyaTimingsOf, type TanyaStartsFile, type TanyaTimingsFile } from "./tanya-timings.ts";
import { buildCatalog, classesOf } from "./tree.ts";
import type { AppManifest } from "./types.ts";

/**
 * The packed files' extension. Not `.gz`: Android's build unpacks and renames `.gz` assets, and some
 * web servers send them with `Content-Encoding: gzip`.
 */
export const PACKED_EXTENSION = ".gzip";

/** The app asks for the manifest each time it starts, and may keep any other file for good. */
const HEADERS = `/*
  Access-Control-Allow-Origin: *
  X-Robots-Tag: noindex
  X-Content-Type-Options: nosniff
/v1/manifest.json
  Cache-Control: no-cache
/v1/files/*
  Cache-Control: public, max-age=31536000, immutable
`;

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

export interface EmitOptions {
  corpusDir: string;
  /** The Dart package's data folder (`…/data/v1`). Replaced as a whole. */
  packageDir: string;
  /** What the Worker serves (`wrangler.jsonc`). Replaced as a whole. */
  serverDir: string;
  titles: Readonly<Record<string, string>>;
  tanyaTimings: TanyaTimingsFile;
  tanyaStarts: TanyaStartsFile;
}

export interface EmitResult {
  classes: number;
  notes: number;
  unplayable: string[];
  bytes: number;
  packedBytes: number;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

/** The layer has a file only for the series and shiurim it covers. */
function readIfThere<T>(path: string): T | undefined {
  return existsSync(path) ? readJson<T>(path) : undefined;
}

export function emitAppData(opts: EmitOptions): EmitResult {
  const at = (...p: string[]) => join(opts.corpusDir, ...p);
  const build = readJson<BuildInfo>(at("build.json"));
  if (build.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`.corpus has schema version ${build.schemaVersion}, expected ${SCHEMA_VERSION}: run corpus:build again`);
  }
  const index = readJson<CorpusIndex>(at("index.json"));
  const shiurim = new Map(index.shiurim.map((r) => [r.id, readJson<PublicShiur>(at("shiurim", `${r.id}.json`))]));
  const works = new Map(readJson<LayerWorksFile>(at("layer", "works.json")).works.map((w) => [w.id, w]));
  const seriesNotes = new Map(
    index.series.flatMap((s) => {
      const notes = readIfThere<LayerSeries>(at("layer", "series", `${s.id}.json`));
      return notes ? [[s.id, notes] as const] : [];
    }),
  );

  const { catalog, unplayable } = buildCatalog({
    build,
    index,
    occasions: readJson<OccasionsFile>(at("occasions.json")),
    shiurim,
    seriesNotes,
    titles: opts.titles,
  });
  const classes = classesOf(catalog.areas.flatMap((a) => a.items));

  const files = new Map<string, unknown>([["catalog", catalog]]);
  const withNotes = new Set(classes.filter((c) => c.hasNotes).map((c) => c.id));
  for (const shiur of shiurim.values()) {
    if (!shiur.notes) continue;
    const refs = readIfThere<LayerShiurRefs>(at("layer", "shiur", `${shiur.id}.json`))?.sources ?? [];
    const workOf = new Map<string, LayerWork>();
    for (const s of refs) {
      const w = works.get(s.workId);
      if (w) workOf.set(s.momentId, w);
    }
    for (const notes of notesOf(shiur, workOf)) {
      if (withNotes.has(notes.id)) files.set(`notes/${notes.id}`, notes);
    }
  }

  const notes = files.size - 1;
  files.set("tanya-timings", tanyaTimingsOf(opts.tanyaTimings, opts.tanyaStarts, classes));

  const plainDir = at("app");
  for (const dir of [plainDir, opts.packageDir, opts.serverDir]) rmSync(dir, { recursive: true, force: true });
  let bytes = 0;
  let packedBytes = 0;
  const served: AppManifest["files"] = [];
  for (const [name, value] of files) {
    const json = Buffer.from(JSON.stringify(value));
    const packed = gzipSync(json, { level: 9 });
    bytes += json.length;
    packedBytes += packed.length;
    write(join(plainDir, "v1", `${name}.json`), json);
    write(join(opts.packageDir, `${name}.json${PACKED_EXTENSION}`), packed);
    const hash = sha256(packed);
    write(join(opts.serverDir, "v1", "files", `${hash}.json.gz`), packed);
    served.push({ path: `${name}.json`, bytes: packed.length, sha256: hash });
  }
  served.sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifest: AppManifest = { schema: "1", build: sha256(JSON.stringify(served)).slice(0, 16), files: served };
  write(join(opts.serverDir, "v1", "manifest.json"), Buffer.from(JSON.stringify(manifest)));
  write(join(opts.serverDir, "_headers"), Buffer.from(HEADERS));
  return { classes: classes.length, notes, unplayable, bytes, packedBytes };
}

function write(path: string, data: Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
