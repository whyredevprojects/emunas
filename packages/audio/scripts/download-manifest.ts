/**
 * Write the downloader's manifest (src/download-manifest.ts) from the tag plan.
 *
 *   npm run tags:plan --workspace=@emunas/audio
 *   npm run downloads:manifest --workspace=@emunas/audio
 *
 * Reads `out/audio-tags/plan.json` and writes `out/downloads/manifest.json` (gitignored). Sizes and
 * MD5s come from one HEAD per object on the public media host (no credentials). R2 bills each
 * request, so this runs once per regeneration, not per download. Uploading the manifest to
 * `downloads/manifest.json` in the bucket is a separate, manual step.
 *
 * Options: `--plan <path>`, `--out <path>`, `--concurrency <n>` (default 8), `--hash-multipart`.
 *
 * A multipart upload's ETag is not its MD5, so those files get `md5: null` and the downloader checks
 * their size only. `--hash-multipart` GETs each of them (one request each, like the HEAD; R2 egress
 * is free, but it reads every such byte) and records the MD5 it computes.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MEDIA_ORIGIN, buildManifest, md5FromEtag, type ObjectInfo } from "../src/download-manifest.ts";
import { mediaUrl } from "../src/media.ts";
import type { TagPlan } from "../src/tag-plan.ts";
import { REPO_ROOT } from "./transcode-wma.ts";

export const PLAN_PATH = join(REPO_ROOT, "out", "audio-tags", "plan.json");
export const MANIFEST_PATH = join(REPO_ROOT, "out", "downloads", "manifest.json");

const USER_AGENT = "emunas-manifest";
const ATTEMPTS = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Size and MD5 of the object behind `url`, from a HEAD. Retries network errors, 429 and 5xx. */
export async function headObject(url: string, fetchImpl: typeof fetch = fetch): Promise<ObjectInfo> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetchImpl(url, { method: "HEAD", headers: { "User-Agent": USER_AGENT } });
      if (res.ok) {
        const size = Number(res.headers.get("content-length"));
        if (!Number.isSafeInteger(size) || size <= 0) throw new Error(`no Content-Length for ${url}`);
        return { size, md5: md5FromEtag(res.headers.get("etag")) };
      }
      if (res.status !== 429 && res.status < 500) throw new Error(`HTTP ${res.status} for ${url}`);
      if (attempt >= ATTEMPTS) throw new Error(`HTTP ${res.status} for ${url} after ${attempt} attempts`);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("HTTP ")) throw e;
      if (attempt >= ATTEMPTS) throw e;
    }
    await sleep(500 * 2 ** attempt);
  }
}

/** MD5 of the object behind `url`, from a full GET. */
export async function hashObject(url: string, fetchImpl: typeof fetch = fetch): Promise<ObjectInfo> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT } });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
      const hash = createHash("md5");
      let size = 0;
      for await (const chunk of res.body) {
        hash.update(chunk);
        size += chunk.byteLength;
      }
      return { size, md5: hash.digest("hex") };
    } catch (e) {
      if (attempt >= ATTEMPTS) throw e;
    }
    await sleep(500 * 2 ** attempt);
  }
}

/** Runs `f` over `items` with at most `n` in flight; results in input order. */
export async function mapConcurrent<T, R>(items: readonly T[], n: number, f: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await f(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      plan: { type: "string", default: PLAN_PATH },
      out: { type: "string", default: MANIFEST_PATH },
      concurrency: { type: "string", default: "8" },
      "hash-multipart": { type: "boolean", default: false },
    },
  });
  const plan = JSON.parse(readFileSync(values.plan, "utf8")) as TagPlan;
  const keys = plan.entries.flatMap((e) => (e.improvedKey === null ? [e.key] : [e.key, e.improvedKey]));
  const concurrency = Math.max(1, Math.min(16, Number(values.concurrency) || 8));

  console.log(`HEAD ${keys.length} objects on ${MEDIA_ORIGIN} (${concurrency} at a time)…`);
  let done = 0;
  const infos = await mapConcurrent(keys, concurrency, async (key) => {
    const url = mediaUrl(key, MEDIA_ORIGIN);
    let info = await headObject(url);
    if (info.md5 === null && values["hash-multipart"]) {
      const hashed = await hashObject(url);
      if (hashed.size !== info.size) throw new Error(`GET gave ${hashed.size} bytes, HEAD said ${info.size}: ${url}`);
      info = hashed;
    }
    if (++done % 200 === 0) console.log(`  ${done}/${keys.length}`);
    return info;
  });
  const byKey = new Map(keys.map((k, i) => [k, infos[i]!]));

  const manifest = buildManifest(plan, (k) => byKey.get(k), new Date().toISOString());
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, JSON.stringify(manifest, null, 1) + "\n");

  const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
  for (const v of manifest.versions) {
    for (const c of manifest.collections) {
      const fs = manifest.files.filter((f) => f.version === v.id && f.collection === c.id);
      console.log(`  ${v.name} / ${c.name}: ${fs.length} files, ${gb(fs.reduce((n, f) => n + f.size, 0))}`);
    }
  }
  const noMd5 = manifest.files.filter((f) => f.md5 === null).length;
  const longest = Math.max(...manifest.files.map((f) => f.path.length));
  console.log(`  ${noMd5} files without an MD5 (multipart), longest path ${longest} characters`);
  console.log(`  written to ${values.out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
