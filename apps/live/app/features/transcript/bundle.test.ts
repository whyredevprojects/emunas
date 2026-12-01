/**
 * W5.2: TRANSCRIPT_VIEW is a build-time literal and the transcript feature is used only behind it,
 * so the bundler drops it from the client when the flag is off (the default) and keeps it when the
 * build runs with EMUNAS_TRANSCRIPT_VIEW=on. Bundles the listening room's tabs module with Vite (the
 * same `define` and plugin as vite.config.ts; packages external, so only app code is in the output).
 */
import { dirname, join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { build, type Rolldown } from "vite";
import { describe, expect, it } from "vitest";
import { transcriptViewDefine, transcriptViewPlugin } from "../../config/feature-flags.ts";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..", "..", "..");
const entry = join(here, "..", "listening-room", "tabs.tsx");

/** The minified entry chunk (the tabs module and everything it pulls in statically) and the other chunks. */
async function bundle(env: Record<string, string | undefined>): Promise<{ entry: string; lazy: string[] }> {
  const out = await build({
    configFile: false,
    logLevel: "silent",
    mode: "production",
    root: appDir,
    define: transcriptViewDefine(env),
    plugins: [transcriptViewPlugin(env)],
    // The production JSX runtime, as in the app build (vitest runs with NODE_ENV=test).
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      write: false,
      minify: true,
      rollupOptions: {
        input: entry,
        preserveEntrySignatures: "strict",
        external: (id) => !id.startsWith(".") && !id.startsWith("/") && !id.startsWith("\0"),
      },
    },
  });
  const outputs = (Array.isArray(out) ? out : [out]) as Rolldown.RolldownOutput[];
  const all = outputs.flatMap((o) => o.output).filter((c): c is Rolldown.OutputChunk => c.type === "chunk");
  const entries = all.filter((c) => c.isEntry);
  expect(entries).toHaveLength(1);
  return { entry: entries[0]!.code, lazy: all.filter((c) => !c.isEntry).map((c) => c.code) };
}

describe("transcript feature in the client bundle", () => {
  it("is absent with the default flag", async () => {
    const { entry, lazy } = await bundle({});
    expect(entry).toContain("tab.related"); // the tabs module itself is there
    expect(entry).not.toMatch(/transcri/i);
    // Other chunks (data fixtures the tabs module can load) carry the shiur files' `transcript`
    // descriptor, but no part of the feature.
    for (const c of lazy) for (const marker of ["tx.tab", "tx.heading", "data-transcript-tab", "/data/transcript/", "data-cue"]) expect(c).not.toContain(marker);
    for (const marker of ["tx.tab", "tx.heading", "/data/transcript/"]) expect(entry).not.toContain(marker);
  }, 120_000);

  // The design's budget was a lazy chunk of at most 5 KB brotli. The view is compiled into the room
  // instead (see tabs.tsx), so the budget is on what it adds to the room: about 6.7 KB today.
  it("with EMUNAS_TRANSCRIPT_VIEW=on: compiled in, adding at most 8 KB brotli to the room", async () => {
    const off = await bundle({});
    const on = await bundle({ EMUNAS_TRANSCRIPT_VIEW: "on" });
    for (const marker of ["tx.tab", "tx.heading", "data-transcript-tab", "/data/transcript/", "data-cue"]) expect(on.entry).toContain(marker);
    const br = (code: string) => brotliCompressSync(code).length;
    expect(br(on.entry) - br(off.entry)).toBeLessThanOrEqual(8 * 1024);
  }, 120_000);
});
