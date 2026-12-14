/**
 * Build-time reader for "This week" on the home page. Reads only the public corpus contract in
 * `.corpus/` (the output of `npm run corpus:build`): build.json, index.json, occasions.json and
 * audio-table.json. Never `data/`, never anything transcript-derived.
 *
 * Imported from `.astro` frontmatter only (runs in Node during `astro build`); nothing here
 * reaches a browser.
 *
 * Location: `EMUNAS_CORPUS_DIR` when set, otherwise the nearest `.corpus/` with a build.json found
 * walking up from the working directory (the app directory under `npm run build -w`, the repo root
 * in CI), as the Library finds it.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { OccasionsFile } from "@emunas/corpus/aggregate";
import type { AudioTable, BuildInfo, CorpusIndex } from "@emunas/corpus/public";

export interface HomeCorpus {
  readonly dir: string;
  readonly build: BuildInfo;
  readonly index: CorpusIndex;
  readonly occasions: OccasionsFile;
  readonly audio: AudioTable;
}

export const CORPUS_DIR_ENV = "EMUNAS_CORPUS_DIR";

/** The `.corpus/` directory to read, or null when none can be found. */
export function findCorpusDir(env: Readonly<Record<string, string | undefined>> = process.env, from: string = process.cwd()): string | null {
  const explicit = env[CORPUS_DIR_ENV];
  if (explicit !== undefined && explicit !== "") {
    const dir = resolve(from, explicit);
    return existsSync(join(dir, "build.json")) ? dir : null;
  }
  for (let here = resolve(from); ; here = dirname(here)) {
    if (existsSync(join(here, ".corpus", "build.json"))) return join(here, ".corpus");
    if (dirname(here) === here) return null;
  }
}

function readJson<T>(dir: string, name: string): T {
  const path = join(dir, name);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (e) {
    throw new Error(`home: cannot read ${path} (${(e as Error).message}). Run \`npm run corpus:build\` first, or point ${CORPUS_DIR_ENV} at a built .corpus/.`, {
      cause: e,
    });
  }
}

const cache = new Map<string, HomeCorpus>();

/** Reads (once per directory) the files "This week" needs. Throws with a clear message when absent. */
export function loadHomeCorpus(dir?: string): HomeCorpus {
  const where = dir ?? findCorpusDir();
  if (where === null) {
    throw new Error(
      `home: no .corpus/ found (looked for ${CORPUS_DIR_ENV} and .corpus/build.json above ${process.cwd()}). ` +
        "Run `npm run corpus:build` before building the home site.",
    );
  }
  const hit = cache.get(where);
  if (hit) return hit;
  const corpus: HomeCorpus = {
    dir: where,
    build: readJson<BuildInfo>(where, "build.json"),
    index: readJson<CorpusIndex>(where, "index.json"),
    occasions: readJson<OccasionsFile>(where, "occasions.json"),
    audio: readJson<AudioTable>(where, "audio-table.json"),
  };
  cache.set(where, corpus);
  return corpus;
}
