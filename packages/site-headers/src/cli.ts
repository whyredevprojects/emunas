#!/usr/bin/env tsx
/**
 * Renders a built `_headers` file in place.
 *
 *   tsx packages/site-headers/src/cli.ts <asset-dir>/_headers [--allow-missing]
 *
 * Reads EMUNAS_MEDIA_ORIGIN (required where the template has its placeholder, unless
 * `--allow-missing`) and the stats origin from EMUNAS_STATS_URL (through `statsTarget`, see
 * stats-env.ts). See index.ts for the placeholders.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseHeaders, renderHeaders } from "./index.ts";
import { statsOriginFromEnv } from "./stats-env.ts";

export function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): number {
  const allowMissing = argv.includes("--allow-missing");
  const files = argv.filter((a) => !a.startsWith("--"));
  if (files.length !== 1) {
    console.error("usage: render-headers <asset-dir>/_headers [--allow-missing]");
    return 2;
  }
  const file = files[0]!;
  try {
    const rendered = renderHeaders(readFileSync(file, "utf8"), {
      mediaOrigin: env["EMUNAS_MEDIA_ORIGIN"],
      allowMissing,
      statsOrigin: statsOriginFromEnv(env),
    });
    writeFileSync(file, rendered);
    console.log(`rendered ${file} (${parseHeaders(rendered).length} rules)`);
    return 0;
  } catch (e) {
    console.error(`render-headers: ${(e as Error).message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2), process.env);
}
