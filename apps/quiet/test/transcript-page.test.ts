/**
 * The read-along view on Library, on real builds (docs/sites/transcript-view-design.md §7
 * Workstream B): a mini corpus with one synthetic Sofer.ai transcript, corpus:build, then
 * `astro build` twice over that corpus: once with the recording excluded in the site policy (not
 * approved), once as is.
 *
 * - excluded: no `dist/transcript/`, no disclosure, no transcript path or Analyze tab link in any
 *   page (checked by these markers, not by the word), no transcript-bearing field name in any HTML,
 *   JS or CSS file; guard 0 findings;
 * - published: exactly one `dist/transcript/<id>.json` (the gate's file), the closed disclosure on that
 *   shiur's page in every edition of `UI_LANGS` and on no other page, every other page byte-identical
 *   to the excluded build, no cue text in any HTML file, the client chunk ≤ 3 KB brotli, and the
 *   guard post-pass over `dist` with 0 findings (one "excluded" finding when the same output is
 *   checked against the policy that excludes it);
 * - without EMUNAS_SITE_POLICY_DIR and EMUNAS_DATA_DIR (a third build, with the gate's files for the
 *   repo's Sofer.ai recordings): the gate, bundled into Astro's prerender chunks, still finds the
 *   repo's `site-policy/` and `data/` from the working directory and ships exactly those files.
 *
 * The first two builds use a synthetic transcript (fixture words) written into a temp copy of the
 * mini corpus. The third reads the repo's transcripts only through the gate
 * (`emitEligibleTranscripts`), as corpus:build does.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync } from "node:zlib";
import { createLeakScanner } from "@emunas/corpus-guard";
import { emitEligibleTranscripts } from "@emunas/corpus/transcript-gate";
import { UI_LANGS } from "@emunas/i18n";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { astroBuild } from "./astro-build.ts";

// No trailing slash: astroBuild keys its build lock on this path, shared with the other build tests.
const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(app, "..", "..");
const mini = join(repo, "packages", "corpus", "test", "fixtures", "mini");
const require = createRequire(import.meta.url);

const REC = "e-parsha-bereshes-02-01-noach-english-the-special-qualities-of-the-teivah";
const SHIUR = "en-parsha-en-nch-01";
const SYNTH = "zephyr quokka lantern marmalade synthetic fixture words never spoken in any shiur recording at all";
const identity = { model: "sofer.ai/synthetic", mode: "text-anchored", transcribedAt: "2026-11-01T00:00:00Z" };

let work = "";
let data = "";
let policy = "";
/** The same policy with REC excluded. */
let policyExcluded = "";
let corpus = "";
let distOff = "";
let distOn = "";
let distRepoPolicy = "";
/** The repo's published recordings (its Sofer.ai transcripts, minus site-policy/transcript-exclusions.json). */
let repoPublished: string[] = [];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const htmlFiles = (dist: string) => walk(dist).filter((f) => f.endsWith(".html"));

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "quiet-read-along-"));
  data = join(work, "data");
  cpSync(join(mini, "data"), data, { recursive: true });
  mkdirSync(join(data, "transcripts"));
  const segments: [number, number, string][] = [[0, 10, SYNTH]];
  for (let t = 10; t < 200; t += 10) segments.push([t, t + 9, `cue number ${t} of the synthetic fixture.`]);
  writeFileSync(
    join(data, "transcripts", `${REC}.json`),
    JSON.stringify({
      recordingId: REC,
      key: "fixture/a.mp3",
      duration: 240,
      ...identity,
      language: "en",
      segments,
      alignment: { checks: { soferGaps: [[100.5, 109.5, 12]] } },
    }),
  );
  policy = join(work, "site-policy");
  cpSync(join(mini, "site-policy"), policy, { recursive: true });
  writeFileSync(join(policy, "transcript-exclusions.json"), "{}");
  policyExcluded = join(work, "site-policy-excluded");
  cpSync(policy, policyExcluded, { recursive: true });
  writeFileSync(
    join(policyExcluded, "transcript-exclusions.json"),
    JSON.stringify({ [REC]: { reason: "fixture", excludedBy: "fixture", excludedAt: "2026-11-02" } }),
  );
  corpus = join(work, "corpus");
  const c = spawnSync(
    process.execPath,
    [
      "--import",
      require.resolve("tsx"),
      join(repo, "packages", "corpus", "src", "cli.ts"),
      "--data-dir",
      data,
      "--policy-dir",
      policy,
      "--out",
      corpus,
      "--media-origin",
      "https://media.example.org",
    ],
    { cwd: repo, env: process.env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (c.status !== 0) throw new Error(`corpus:build failed:\n${c.stdout}\n${c.stderr}`);

  const site = { EMUNAS_CORPUS_DIR: corpus, EMUNAS_DATA_DIR: data, EMUNAS_DEPLOY: "", EMUNAS_SHELL_SAMPLE: "" };
  for (const [sitePolicy, dir] of [[policyExcluded, "dist-off"], [policy, "dist-on"]] as const) {
    const out = join(work, dir);
    const b = astroBuild(app, out, { ...site, EMUNAS_SITE_POLICY_DIR: sitePolicy });
    if (b.status !== 0) throw new Error(`astro build failed:\n${b.stdout.slice(-4000)}\n${b.stderr.slice(-4000)}`);
    if (dir === "dist-off") distOff = out;
    else distOn = out;
  }

  // The same corpus plus the gate's files for the repo's Sofer.ai recordings, built without
  // EMUNAS_SITE_POLICY_DIR and EMUNAS_DATA_DIR: the gate inside Astro's bundled prerender chunks must
  // find the repo's site-policy/ and data/ from the working directory, not from its own (bundled)
  // module location.
  const repoCorpus = join(work, "corpus-repo-policy");
  cpSync(corpus, repoCorpus, { recursive: true });
  rmSync(join(repoCorpus, "transcript"), { recursive: true, force: true });
  const repoIds = readdirSync(join(repo, "data", "transcripts"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length));
  const emitted = emitEligibleTranscripts({ outDir: repoCorpus, recordingIds: repoIds, policyDir: join(repo, "site-policy"), dataDir: join(repo, "data") });
  repoPublished = emitted.emitted;
  distRepoPolicy = join(work, "dist-repo-policy");
  const b = astroBuild(app, distRepoPolicy, { ...site, EMUNAS_CORPUS_DIR: repoCorpus, EMUNAS_SITE_POLICY_DIR: undefined, EMUNAS_DATA_DIR: undefined });
  if (b.status !== 0) throw new Error(`astro build failed:\n${b.stdout.slice(-4000)}\n${b.stderr.slice(-4000)}`);
}, 900_000);

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

function guard(dist: string, siteDir: string) {
  const scanner = createLeakScanner({ corpusDir: corpus, transcriptsDir: join(data, "transcripts"), siteDir, baseDir: dist });
  scanner.scanPaths([dist]);
  return scanner.result();
}

describe("not approved (the recording is excluded)", () => {
  it("has no files, no disclosure and no reference to the client module", () => {
    expect(existsSync(join(corpus, "transcript", `${REC}.json`))).toBe(true);
    expect(existsSync(join(distOff, "transcript"))).toBe(false);
    // By the feature's markers, not the word (its label and class names use it): no disclosure, no
    // file path, no Analyze tab link, no phrase spans.
    for (const f of htmlFiles(distOff)) {
      const html = readFileSync(f, "utf8");
      expect(html, f).not.toMatch(/<details class="transcript"|\/transcript\/|tab=transcript|data-cue/);
    }
    // The rule the e2e shiur suite applies to the default build.
    for (const f of walk(distOff).filter((x) => /\.(html|js|css)$/.test(x))) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/heardAs|asrNotes|audioKey|input\.txt/i);
    }
  });

  it("passes the guard", () => {
    const g = guard(distOff, policyExcluded);
    expect(g.findings).toEqual([]);
    expect(g.counts.transcriptFilesAllowed).toBe(0);
  });
});

describe("without EMUNAS_SITE_POLICY_DIR and EMUNAS_DATA_DIR", () => {
  it("finds the repo's site-policy/ and data/ from the working directory and ships its Sofer.ai files", () => {
    expect(repoPublished.length).toBeGreaterThan(0);
    expect(readdirSync(join(distRepoPolicy, "transcript")).sort()).toEqual(repoPublished.map((id) => `${id}.json`).sort());
  });
});

describe("published", () => {
  it("writes exactly the gate's file", () => {
    expect(readdirSync(join(distOn, "transcript"))).toEqual([`${REC}.json`]);
    const shipped = JSON.parse(readFileSync(join(distOn, "transcript", `${REC}.json`), "utf8"));
    expect(shipped).toEqual(JSON.parse(readFileSync(join(corpus, "transcript", `${REC}.json`), "utf8")));
    expect(shipped.cues[0]).toEqual([0, 10, SYNTH]);
    expect(shipped.gaps).toEqual([[100.5, 109.5]]);
    const raw = readFileSync(join(distOn, "transcript", `${REC}.json`));
    expect(raw.length).toBeLessThanOrEqual(400_000);
    expect(brotliCompressSync(raw).length).toBeLessThanOrEqual(80 * 1024);
  });

  it("puts the closed disclosure on that shiur's page in every edition and nowhere else", () => {
    const withIt = htmlFiles(distOn)
      .filter((f) => readFileSync(f, "utf8").includes('class="transcript"'))
      .map((f) => relative(distOn, f))
      .sort();
    expect(withIt).toEqual(UI_LANGS.map((ed) => join(ed, "shiur", SHIUR, "index.html")).sort());
    for (const ed of UI_LANGS) {
      const html = readFileSync(join(distOn, ed, "shiur", SHIUR, "index.html"), "utf8");
      const details = /<details class="transcript"[^>]*>/.exec(html)?.[0] ?? "";
      expect(details).not.toMatch(/\sopen[\s>=]/);
      expect(details).toContain('data-print="hide"');
      expect(details).toContain('data-src="/transcript/"');
      expect(html).toMatch(/<a class="transcript-analyze" href="[^"]*\/s\/en-parsha-en-nch-01\?tab=transcript"/);
      // The page loads the client module through the shiur page's script only.
      expect(html).not.toMatch(/<script[^>]+transcript/);
    }
  });

  it("leaves every other page byte-identical to the excluded build", () => {
    const pages = htmlFiles(distOff).map((f) => relative(distOff, f));
    expect(htmlFiles(distOn).length).toBe(pages.length);
    const changed = pages.filter((p) => readFileSync(join(distOff, p), "utf8") !== readFileSync(join(distOn, p), "utf8"));
    expect(changed.sort()).toEqual(UI_LANGS.map((ed) => join(ed, "shiur", SHIUR, "index.html")).sort());
  });

  it("never puts cue text in a page", () => {
    for (const f of htmlFiles(distOn)) {
      const html = readFileSync(f, "utf8");
      expect(html, f).not.toContain("zephyr");
      expect(html, f).not.toContain("synthetic fixture");
    }
  });

  it("keeps the client module in its own chunk within 3 KB brotli", () => {
    const html = readFileSync(join(distOn, "en", "shiur", SHIUR, "index.html"), "utf8");
    const page = [...html.matchAll(/<script type="module" src="([^"]+)"/g)].map((m) => m[1]!).find((s) => s.includes("ShiurPage"));
    expect(page).toBeTruthy();
    const pageJs = readFileSync(join(distOn, page!), "utf8");
    const chunk = /["'`]\.\/(transcript\.[\w-]+\.js)["'`]/.exec(pageJs)?.[1];
    expect(chunk, "the dynamic import of the client module").toBeTruthy();
    const size = brotliCompressSync(readFileSync(join(distOn, "_astro", chunk!))).length;
    expect(size).toBeLessThanOrEqual(3 * 1024);
  });

  it("passes the guard, and is a finding once the recording is excluded", () => {
    const on = guard(distOn, policy);
    expect(on.findings).toEqual([]);
    expect(on.counts.transcriptFilesAllowed).toBe(1);
    const off = guard(distOn, policyExcluded);
    expect(off.findings).toEqual([{ kind: "transcript-file", source: `transcript/${REC}.json`, recordingId: REC, reason: "excluded" }]);
  });
});
