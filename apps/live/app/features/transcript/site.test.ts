/**
 * W5.2 acceptance for the Live site's data output (corpus:build → data-build emit → guard post-pass):
 *
 * - one synthetic fixture recording with a Sofer.ai transcript: exactly one
 *   `public/data/transcript/<id>.json` with the flagged gaps, which the guard accepts (and only that
 *   one), within the transcript budget; the shiur file stamps that recording `transcript.eligible`
 *   and every other shiur file stays unstamped;
 * - not published (the recording is excluded, or its transcript is Whisper): no transcript file in
 *   `.corpus/` or `public/data/`, no stamp, guard clean; a site build over a corpus built before the
 *   exclusion publishes nothing either;
 * - the repo's real data: exactly the in-scope Sofer.ai recordings, accepted by the guard.
 *
 * The fixture transcript is synthetic (fixture words), written into a temp copy of the mini corpus.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeakScanner, createLeakScanner, readTranscriptSources, readVerbatimAllow } from "@emunas/corpus-guard";
import { checkLiveBudgets } from "../../../data-build/budgets.ts";
import { main } from "../../../data-build/cli.ts";
import { GENERATED_AT, MINI_POLICY, REAL_DATA, REAL_POLICY, buildCorpusTo, miniCopy, tmp } from "../../../data-build/test-helpers.ts";

const REC = "e-parsha-bereshes-02-01-noach-english-the-special-qualities-of-the-teivah";
const SHIUR = "en-parsha-en-nch-01";
const SYNTH = "zephyr quokka lantern marmalade synthetic fixture words never spoken in any shiur recording at all";
const SOFER = { model: "sofer.ai/synthetic", mode: "text-anchored", transcribedAt: "2026-11-01T00:00:00Z" };
const exclusion = { reason: "fixture", excludedBy: "fixture", excludedAt: "2026-11-02" };

afterEach(() => {
  vi.unstubAllEnvs();
});

interface Fx {
  data: string;
  policy: string;
  transcripts: string;
}

/** Mini corpus data + a synthetic transcript for REC + a policy dir (exclusions as given). */
function fixture(identity: Record<string, unknown> = SOFER, exclusions: Record<string, unknown> = {}): Fx {
  const data = miniCopy();
  const transcripts = join(data, "transcripts");
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(
    join(transcripts, `${REC}.json`),
    JSON.stringify({
      recordingId: REC,
      key: "fixture/a.mp3",
      duration: 30,
      ...identity,
      language: "en",
      segments: [[0, 10, SYNTH], [10, 20, "second synthetic cue"]],
      alignment: { checks: { soferGaps: [[20.5, 26, 9], [25, 40, 3]], soferRepeats: [] } },
    }),
  );
  const policy = join(tmp(), "site-policy");
  cpSync(MINI_POLICY, policy, { recursive: true });
  writeFileSync(join(policy, "transcript-exclusions.json"), JSON.stringify(exclusions));
  return { data, policy, transcripts };
}

function corpus(f: Fx): string {
  return buildCorpusTo(f.data, f.policy);
}

async function emit(corpusDir: string, f: { data: string; policy: string }): Promise<string> {
  const out = join(tmp(), "public", "data");
  vi.stubEnv("EMUNAS_SITE_POLICY_DIR", f.policy);
  vi.stubEnv("EMUNAS_DATA_DIR", f.data);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const code = await main(["emit", "--corpus", corpusDir, "--out", out, "--neighbors", "off", "--generated-at", GENERATED_AT]);
    expect(code).toBe(0);
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
  }
  return out;
}

function guard(dataDir: string, corpusDir: string, f: Fx) {
  const scanner = createLeakScanner({ corpusDir, transcriptsDir: f.transcripts, siteDir: f.policy, baseDir: dataDir });
  scanner.scanPaths([dataDir]);
  return scanner.result();
}

const transcriptDir = (dir: string) => join(dir, "transcript");
const stampedFiles = (out: string) =>
  readdirSync(join(out, "shiur")).filter((f) => readFileSync(join(out, "shiur", f), "utf8").includes('"eligible":true'));

describe("Live transcript view (W5.2)", () => {
  it("a Sofer.ai transcript: exactly one file, accepted by the guard", async () => {
    const f = fixture();
    const c = corpus(f);
    expect(readdirSync(transcriptDir(c))).toEqual([`${REC}.json`]);
    const out = await emit(c, f);
    expect(readdirSync(transcriptDir(out))).toEqual([`${REC}.json`]);
    const body = JSON.parse(readFileSync(join(transcriptDir(out), `${REC}.json`), "utf8")) as {
      cues: [number, number, string][];
      gaps: [number, number][];
    };
    expect(body.cues[0]).toEqual([0, 10, SYNTH]);
    // Merged, clamped to the duration, word counts dropped.
    expect(body.gaps).toEqual([[20.5, 30]]);
    // The shiur file says which recording has text; no other shiur file is stamped.
    const shiur = JSON.parse(readFileSync(join(out, "shiur", `${SHIUR}.json`), "utf8")) as { recordings: { id: string; transcript: { eligible: boolean } }[] };
    expect(shiur.recordings.map((r) => [r.id, r.transcript.eligible])).toEqual([[REC, true]]);
    expect(stampedFiles(out)).toEqual([`${SHIUR}.json`]);
    // Within the transcript budget, and the data still validates.
    expect(checkLiveBudgets({ dataDir: out, clientDir: null }).findings.filter((x) => x.kind === "transcript-size")).toEqual([]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await main(["validate", "--data", out])).toBe(0);
    } finally {
      log.mockRestore();
    }
    // The synthetic words appear in that file only, never in the shiur's own data files.
    expect(readFileSync(join(out, "shiur", `${SHIUR}.json`), "utf8")).not.toContain("zephyr");

    const ok = guard(out, c, f);
    expect(ok.findings).toEqual([]);
    expect(ok.counts.transcriptFilesAllowed).toBe(1);

    // A second transcript file with no source is rejected while the eligible one stays accepted.
    writeFileSync(join(transcriptDir(out), "y-not-approved-01.json"), JSON.stringify({ ...body, recordingId: "y-not-approved-01" }));
    const two = guard(out, c, f);
    expect(two.findings.map((x) => (x.kind === "transcript-file" ? `${x.recordingId}:${x.reason}` : x.kind))).toEqual([
      "y-not-approved-01:not-eligible",
    ]);
    expect(two.counts.transcriptFilesAllowed).toBe(1);
  }, 120_000);

  it("not approved (excluded): no file in .corpus/ or public/data/, no stamp, guard clean", async () => {
    const f = fixture(SOFER, { [REC]: exclusion });
    const c = corpus(f);
    expect(existsSync(transcriptDir(c))).toBe(false);
    const out = await emit(c, f);
    expect(existsSync(transcriptDir(out))).toBe(false);
    expect(stampedFiles(out)).toEqual([]);
    const g = guard(out, c, f);
    expect(g.findings).toEqual([]);
    expect(g.counts.transcriptFilesAllowed).toBe(0);
  }, 120_000);

  it("excluded after the corpus build: the site build publishes nothing", async () => {
    const f = fixture();
    const c = corpus(f);
    expect(existsSync(transcriptDir(c))).toBe(true);
    writeFileSync(join(f.policy, "transcript-exclusions.json"), JSON.stringify({ [REC]: exclusion }));
    const out = await emit(c, f);
    expect(existsSync(transcriptDir(out))).toBe(false);
    expect(stampedFiles(out)).toEqual([]);
  }, 120_000);

  it("a Whisper transcript: nothing emitted anywhere, and a planted file is rejected", async () => {
    const f = fixture({ model: "ivrit-ai/yi-whisper-large-v3-ct2", mode: "careful", transcribedAt: null });
    const c = corpus(f);
    expect(existsSync(transcriptDir(c))).toBe(false);
    const out = await emit(c, f);
    expect(existsSync(transcriptDir(out))).toBe(false);
    mkdirSync(transcriptDir(out));
    writeFileSync(join(transcriptDir(out), `${REC}.json`), "{}");
    const g = guard(out, c, f);
    expect(g.findings).toEqual([{ kind: "transcript-file", source: `transcript/${REC}.json`, recordingId: REC, reason: "not-eligible" }]);
  }, 120_000);

  it.runIf(existsSync(join(REAL_DATA, "derived", "ingest.json")))(
    "real data: exactly the in-scope Sofer.ai recordings, accepted by the guard (keys, substrings, transcript files)",
    async () => {
      const real = { data: REAL_DATA, policy: REAL_POLICY };
      const c = buildCorpusTo(REAL_DATA, REAL_POLICY);
      const published = existsSync(transcriptDir(c)) ? readdirSync(transcriptDir(c)).sort() : [];
      const transcripts = join(REAL_DATA, "transcripts");
      for (const name of published) {
        expect((JSON.parse(readFileSync(join(transcripts, name), "utf8")) as { model: string }).model, name).toMatch(/^sofer\.ai\//);
      }
      const out = await emit(c, real);
      const shipped = existsSync(transcriptDir(out)) ? readdirSync(transcriptDir(out)).sort() : [];
      expect(shipped).toEqual(published);
      // The verbatim part of the post-pass on real data runs in data-build/real-data.test.ts.
      const scanner = new LeakScanner({
        allow: readVerbatimAllow(REAL_POLICY),
        transcripts: readTranscriptSources(REAL_POLICY, { transcriptsDir: transcripts }),
        baseDir: out,
      });
      scanner.scanPaths([out]);
      const g = scanner.result();
      expect(g.findings).toEqual([]);
      expect(g.counts.transcriptFilesAllowed).toBe(published.length);
    },
    300_000,
  );
});
