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

/**
 * The minified entry chunk, the chunks it imports statically (what the room loads), and the chunks it
 * imports dynamically with their own static imports not already in the room (what a lazy load adds).
 */
async function bundle(env: Record<string, string | undefined>): Promise<{ entry: string; room: string; lazy: string[] }> {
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
  const byName = new Map(all.map((c) => [c.fileName, c]));
  const entries = all.filter((c) => c.isEntry);
  expect(entries).toHaveLength(1);
  const main = entries[0]!;
  const own = (files: readonly string[]) => files.filter((f) => byName.has(f)); // not the externals
  const inRoom = new Set([main.fileName, ...own(main.imports)]);
  const lazy = own(main.dynamicImports).map((f) => {
    const c = byName.get(f)!;
    return [c.code, ...own(c.imports).filter((i) => !inRoom.has(i)).map((i) => byName.get(i)!.code)].join("\n");
  });
  return { entry: main.code, room: [...inRoom].map((f) => byName.get(f)!.code).join("\n"), lazy };
}

describe("transcript feature in the client bundle", () => {
  it("is absent with the default flag", async () => {
    const { entry, lazy } = await bundle({});
    expect(entry).toContain("tab.related"); // the tabs module itself is there
    // Checked by the feature's markers (its string keys, data attributes and file path), not by the
    // word "transcript": the feature's label uses it, and the shiur files' `transcript` descriptor
    // (in the data fixtures the tabs module can load) is not part of the feature.
    for (const c of lazy) for (const marker of ["tx.tab", "tx.heading", "data-transcript-tab", "/data/transcript/", "data-cue"]) expect(c).not.toContain(marker);
    for (const marker of ["tx.tab", "tx.heading", "/data/transcript/"]) expect(entry).not.toContain(marker);
  }, 120_000);

  it("with EMUNAS_TRANSCRIPT_VIEW=on: the view is a lazy chunk of at most 5 KB brotli; the room grows by little", async () => {
    const off = await bundle({});
    const on = await bundle({ EMUNAS_TRANSCRIPT_VIEW: "on" });
    const br = (code: string) => brotliCompressSync(code).length;
    // The room holds the descriptor, the strings and the loading line only.
    for (const marker of ["tx.tab", "tx.heading", "data-transcript-tab"]) expect(on.room).toContain(marker);
    expect(on.room).not.toContain("data-cue");
    expect(br(on.room) - br(off.room)).toBeLessThanOrEqual(2 * 1024);
    const view = on.lazy.filter((c) => c.includes("data-cue"));
    expect(view).toHaveLength(1);
    expect(br(view[0]!)).toBeLessThanOrEqual(5 * 1024);
  }, 120_000);
});
