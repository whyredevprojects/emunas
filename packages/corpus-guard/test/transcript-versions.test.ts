// Every version of a transcript is leak-checked: the current one (transcripts/), the Whisper one a
// Sofer transcript replaced (transcripts-whisper/) and the raw Sofer response (sofer/raw/). And
// nothing in the site build but this package's transcripts.ts reads data/sofer/.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createLeakScanner, extraTranscriptDirs, transcriptTexts } from "../src/index.ts";
import { runPrePass } from "../src/pre.ts";
import { SHIUR, REC, makeFixture, shiurJson, writeFile, type Fixture } from "./fixtures.ts";

/** 22 tokens that appear in no fixture transcript. */
const RUN = "quartz lantern meadow copper violin harbor pepper candle orbit falcon velvet summit marble ginger thunder willow saddle pebble cobalt maple drizzle anchor";

let fx: Fixture | null = null;
afterEach(() => {
  fx?.cleanup();
  fx = null;
});

function compact(text: string, model: string): string {
  return JSON.stringify({ recordingId: REC, key: "x", duration: 15, model, mode: null, transcribedAt: null, language: "yi", segments: [[0, 15, text]] });
}

type Version = "whisper" | "sofer-text" | "sofer-timestamps";

/** Fixture whose current transcript lacks RUN, with RUN only in the given older/raw version. */
function withVersion(v: Version | null): Fixture {
  const f = makeFixture({ shiur: shiurJson({ paragraph: RUN }) });
  writeFile(join(f.transcripts, `${REC}.json`), compact("an entirely different aligned text about something else", "sofer.ai/v1"));
  if (v === "whisper") writeFile(join(f.root, "transcripts-whisper", `${REC}.json`), compact(`um ${RUN} so`, "whisper"));
  if (v === "sofer-text") writeFile(join(f.root, "sofer", "raw", `${REC}.json`), JSON.stringify({ text: `<i>um</i> ${RUN}.`, info: { status: "COMPLETED" } }));
  if (v === "sofer-timestamps") {
    const timestamps = RUN.split(" ").map((word, i) => ({ word, start: i, end: i + 0.5 }));
    writeFile(join(f.root, "sofer", "raw", `${REC}.json`), JSON.stringify({ timestamps, info: { status: "COMPLETED" } }));
  }
  return f;
}

function postFindings(f: Fixture): string[] {
  const d = join(f.root, "dist");
  writeFile(join(d, "en", "shiur", SHIUR, "index.html"), `<!doctype html><html><body><p>${RUN}</p></body></html>`);
  const s = createLeakScanner({ corpusDir: f.corpus, transcriptsDir: f.transcripts, siteDir: f.site, env: {}, baseDir: f.root });
  s.scanPaths([d]);
  return s.result().findings.map((x) => x.kind);
}

describe("superseded and raw transcript versions", () => {
  it("control: text only in no transcript version is not a finding", () => {
    fx = withVersion(null);
    expect(extraTranscriptDirs(fx.transcripts)).toEqual([]);
    expect(runPrePass(fx.corpus, { transcriptsDir: fx.transcripts }).suppress).toEqual([]);
    expect(postFindings(fx)).toEqual([]);
  });

  for (const v of ["whisper", "sofer-text", "sofer-timestamps"] as const) {
    it(`text only in the ${v} version is suppressed by the pre-pass and found by the post-pass`, () => {
      fx = withVersion(v);
      expect(extraTranscriptDirs(fx.transcripts)).toHaveLength(1);
      const r = runPrePass(fx.corpus, { transcriptsDir: fx.transcripts });
      expect(r.suppress.map((s) => [s.id, s.runLength])).toEqual([[`${SHIUR}~w-en-0-p0`, 22]]);
      expect(postFindings(fx)).toEqual(["verbatim"]);
    });
  }

  it("reads raw Sofer text without its <i> tags, and timestamps when there is no text", () => {
    expect(transcriptTexts({ text: "<i>shalom</i> aleichem" })).toEqual([" shalom  aleichem"]);
    expect(transcriptTexts({ timestamps: [{ word: "a" }, { word: "b" }] })).toEqual(["a b"]);
    expect(transcriptTexts({ segments: [[0, 1, "x"]], text: "ignored" })).toEqual(["x"]);
  });
});

describe("data/sofer/ is read by the guard only", () => {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const ALLOWED = new Set(["packages/corpus-guard/src/transcripts.ts", "packages/corpus-guard/src/index.ts", "packages/corpus-guard/test/transcript-versions.test.ts"]);
  const SKIP = new Set(["node_modules", "dist", "build", ".astro", ".wrangler", ".react-router", ".corpus"]);
  const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|astro|json|toml|ya?ml)$/;

  function* walk(dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name) || name.startsWith(".")) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) yield* walk(p);
      else if (CODE.test(name)) yield p;
    }
  }

  it("no site, package or worker source references the Sofer folder or the replaced Whisper transcripts", () => {
    const hits: string[] = [];
    for (const top of ["apps", "packages", "workers"]) {
      for (const file of walk(join(ROOT, top))) {
        const rel = relative(ROOT, file);
        if (ALLOWED.has(rel)) continue;
        if (/data\/sofer|sofer\/raw|transcripts-whisper|EXTRA_TRANSCRIPT_DIRS/.test(readFileSync(file, "utf8"))) hits.push(rel);
      }
    }
    expect(hits).toEqual([]);
  });
});
