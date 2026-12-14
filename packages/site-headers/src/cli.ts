#!/usr/bin/env tsx
/**
 * Renders a built `_headers` file in place.
 *
 *   tsx packages/site-headers/src/cli.ts <asset-dir>/_headers [--allow-missing]
 *
 * Reads EMUNAS_MEDIA_ORIGIN (required where the template has its placeholder, unless
 * `--allow-missing`), the stats origin from EMUNAS_STATS_URL (through `statsTarget`) and the
 * Library origin from the site hosts (EMUNAS_DOMAIN, EMUNAS_WORKERS_SUBDOMAIN or the explicit
 * origins; see stats-env.ts). See index.ts for the placeholders.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { LIBRARY_ORIGIN_PLACEHOLDER, parseHeaders, renderHeaders } from "./index.ts";
import { libraryOriginFromEnv, statsOriginFromEnv } from "./stats-env.ts";

export function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): number {
  const allowMissing = argv.includes("--allow-missing");
  const files = argv.filter((a) => !a.startsWith("--"));
  if (files.length !== 1) {
    console.error("usage: render-headers <asset-dir>/_headers [--allow-missing]");
    return 2;
  }
  const file = files[0]!;
  try {
    const template = readFileSync(file, "utf8");
    const rendered = renderHeaders(template, {
      mediaOrigin: env["EMUNAS_MEDIA_ORIGIN"],
      allowMissing,
      statsOrigin: statsOriginFromEnv(env),
      // only home's template asks for it, so only home's render needs the hosts
      libraryOrigin: template.includes(LIBRARY_ORIGIN_PLACEHOLDER) ? libraryOriginFromEnv(env) : null,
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
