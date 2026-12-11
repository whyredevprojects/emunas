/**
 * Page weight of the analytics (cs-plan 04-teams T6, 03-analyze §6): bundles app/analytics/index.ts
 * with Vite as the app build does (`define` of the stats base, production minify). The app's other
 * modules and the packages already in the app's main bundle are external; `@emunas/analytics` and
 * the Counterscale tracker are bundled, as only the runtime uses them.
 *
 * - With a stats base: the eager entry holds no tracker code (no `counterscale`, no collect path);
 *   the runtime is one lazy chunk of at most 4 KB brotli; the Counterscale tracker is a further lazy
 *   chunk of the runtime's.
 * - Without one (every non-deploy build): the entry has no dynamic import at all.
 */
import { dirname, join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { build, type Plugin, type Rolldown } from "vite";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..", "..", "..");
const entry = join(here, "..", "index.ts");
const BUNDLED = /^@emunas\/analytics(?:\/|$)|^@counterscale\/tracker(?:\/|$)/u;

/** App modules outside app/analytics stay external (they are in the main bundle already). */
const appExternal: Plugin = {
  name: "analytics-app-external",
  enforce: "pre",
  resolveId(source, importer) {
    if (importer?.includes(`${join("app", "analytics")}`) && source.startsWith("../") && !source.startsWith("../analytics")) {
      return { id: source, external: true };
    }
    return null;
  },
};

interface Out {
  entry: Rolldown.OutputChunk;
  byName: Map<string, Rolldown.OutputChunk>;
}

async function bundle(base: string | null): Promise<Out> {
  const out = await build({
    configFile: false,
    logLevel: "silent",
    mode: "production",
    root: appDir,
    plugins: [appExternal],
    define: { __EMUNAS_STATS_BASE__: JSON.stringify(base), __EMUNAS_STATS_TEST__: "false" },
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      write: false,
      minify: true,
      rolldownOptions: {
        input: entry,
        preserveEntrySignatures: "strict",
        treeshake: { manualPureFunctions: ["Object.keys"] },
        external: (id) => !id.startsWith(".") && !id.startsWith("/") && !id.startsWith("\0") && !BUNDLED.test(id),
      },
    },
  });
  const outputs = (Array.isArray(out) ? out : [out]) as Rolldown.RolldownOutput[];
  const chunks = outputs.flatMap((o) => o.output).filter((c): c is Rolldown.OutputChunk => c.type === "chunk");
  const entries = chunks.filter((c) => c.isEntry);
  expect(entries).toHaveLength(1);
  return { entry: entries[0]!, byName: new Map(chunks.map((c) => [c.fileName, c])) };
}

const br = (code: string): number => brotliCompressSync(code).length;

describe("analytics in the client bundle", () => {
  it("with a stats base: no tracker in the entry; the runtime is a lazy chunk ≤ 4 KB brotli; Counterscale lazier still", async () => {
    const { entry: main, byName } = await bundle("/_e");
    for (const marker of [/counterscale/iu, /reporterUrl/u, /\/collect/u, /sendBeacon/u]) expect(main.code).not.toMatch(marker);
    const lazy = main.dynamicImports.map((f) => byName.get(f)!);
    const runtime = lazy.filter((c) => c.code.includes("sendBeacon"));
    expect(runtime).toHaveLength(1);
    const rt = runtime[0]!;
    // The runtime's own code plus what it alone imports statically.
    const own = [rt.code, ...rt.imports.filter((f) => byName.has(f) && f !== main.fileName).map((f) => byName.get(f)!.code)].join("\n");
    console.log(`[analytics bundle] entry ${br(main.code)} B brotli, runtime ${br(own)} B brotli`);
    expect(br(own)).toBeLessThanOrEqual(4 * 1024);
    expect(own).not.toMatch(/trackPageview\(t,|XMLHttpRequest/u);
    const tracker = rt.dynamicImports.map((f) => byName.get(f)!).filter((c) => c.code.includes("XMLHttpRequest"));
    expect(tracker).toHaveLength(1);
  }, 60_000);

  it("without a stats base: nothing is loaded lazily and no analytics path remains", async () => {
    const { entry: main } = await bundle(null);
    expect(main.dynamicImports).toEqual([]);
    expect(main.code).not.toMatch(/analytics-runtime|\/_e|sendBeacon/u);
  }, 60_000);
});
