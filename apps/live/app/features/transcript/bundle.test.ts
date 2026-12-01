/**
 * W5.2 page weight: the Transcript tab is part of every Analyze build. Bundles the listening room's
 * tabs module with Vite (packages external, so only app code is in the output) and checks that the
 * view is one lazy chunk within its budget and that the room itself carries only the tab's
 * descriptor, strings and loading line. The room's share is measured against the same bundle with
 * `panel.ts` emptied (a measurement only; the app build has no such variant).
 */
import { dirname, join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { build, type Plugin, type Rolldown } from "vite";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..", "..", "..");
const entry = join(here, "..", "listening-room", "tabs.tsx");
const PANEL = /[\\/]app[\\/]features[\\/]transcript[\\/]panel\.ts$/;

/** For the baseline only: `panel.ts` as a tab that is never listed, so none of the feature is bundled. */
const withoutPanel: Plugin = {
  name: "measure-without-transcript-panel",
  enforce: "pre",
  load(id) {
    if (!PANEL.test(id.split("?")[0]!)) return null;
    return 'export const transcriptPanel = { tab: "transcript", has: () => false, label: () => "", Panel: () => null };\n';
  },
};

/**
 * The minified entry chunk, the chunks it imports statically (what the room loads), and the chunks it
 * imports dynamically with their own static imports not already in the room (what a lazy load adds).
 */
async function bundle(baseline: boolean): Promise<{ entry: string; room: string; lazy: string[] }> {
  const out = await build({
    configFile: false,
    logLevel: "silent",
    mode: "production",
    root: appDir,
    plugins: baseline ? [withoutPanel] : [],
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
  it("the view is a lazy chunk of at most 5 KB brotli; the room grows by at most 2 KB", async () => {
    const without = await bundle(true);
    const room = await bundle(false);
    const br = (code: string) => brotliCompressSync(code).length;
    // The room holds the descriptor, the strings and the loading line only.
    for (const marker of ["tx.tab", "tx.heading", "data-transcript-tab"]) expect(room.room).toContain(marker);
    expect(room.room).not.toContain("data-cue");
    const growth = br(room.room) - br(without.room);
    const view = room.lazy.filter((c) => c.includes("data-cue"));
    expect(view).toHaveLength(1);
    console.log(`[transcript bundle] room +${growth} B brotli, view chunk ${br(view[0]!)} B brotli`);
    expect(growth).toBeLessThanOrEqual(2 * 1024);
    expect(br(view[0]!)).toBeLessThanOrEqual(5 * 1024);
  }, 120_000);
});
