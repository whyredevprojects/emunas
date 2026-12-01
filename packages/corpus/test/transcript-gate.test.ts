import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildCorpus } from "../src/build/build.ts";
import {
  PUBLIC_TRANSCRIPT_DIR,
  defaultExclusionsFile,
  defaultTranscriptsDir,
  findRepoRoot,
  emitEligibleTranscripts,
  readEligibleTranscript,
  readExclusions,
  readPublishedTranscripts,
  type PublicTranscriptFile,
} from "../src/transcript-gate.ts";
import { MINI_POLICY, miniCopy, tmp } from "./helpers.ts";

const REC = "y-synthetic-01";

const exclusion = { reason: "bad transcript", excludedBy: "reviewer", excludedAt: "2026-11-02" };

function setup(transcript: Record<string, unknown> | null, exclusions: Record<string, unknown> = {}) {
  const d = tmp();
  const exclusionsFile = join(d, "exclusions.json");
  const transcriptsDir = join(d, "tr");
  mkdirSync(transcriptsDir);
  writeFileSync(exclusionsFile, JSON.stringify(exclusions));
  if (transcript) writeFileSync(join(transcriptsDir, `${REC}.json`), JSON.stringify(transcript));
  return { exclusionsFile, transcriptsDir };
}

const identity = { model: "sofer.ai/v1", mode: "careful", transcribedAt: "2026-11-01T00:00:00Z" };
const whisper = { model: "ivrit-ai/yi-whisper-large-v3-ct2", mode: "careful", transcribedAt: null };
const transcript = {
  recordingId: REC,
  key: "fixture/a.mp3",
  duration: 12,
  ...identity,
  language: "yi",
  segments: [[0, 5, "synthetic segment one"], [5, 12, "synthetic segment two"]],
};

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const EXCLUSIONS_FILE = join(REPO, "site-policy", "transcript-exclusions.json");

describe("default paths", () => {
  it("find the repo by walking up from the working directory to the folder holding site-policy/", () => {
    expect(findRepoRoot(join(REPO, "apps", "quiet", "dist", "_astro"))).toBe(REPO);
    expect(defaultExclusionsFile({}, join(REPO, "packages", "corpus"))).toBe(EXCLUSIONS_FILE);
    expect(defaultTranscriptsDir({}, join(REPO, "apps", "live"))).toBe(join(REPO, "data", "transcripts"));
  });

  it("take $EMUNAS_SITE_POLICY_DIR and $EMUNAS_DATA_DIR first, and name no real file outside a repo", () => {
    expect(defaultTranscriptsDir({ EMUNAS_DATA_DIR: "/x/data" }, REPO)).toBe(join("/x/data", "transcripts"));
    expect(defaultExclusionsFile({ EMUNAS_SITE_POLICY_DIR: "/x/policy" }, REPO)).toBe(join("/x/policy", "transcript-exclusions.json"));
    const outside = tmp();
    expect(findRepoRoot(outside)).toBeNull();
    expect(existsSync(defaultExclusionsFile({}, outside))).toBe(false);
  });
});

describe("transcript gate", () => {
  it("publishes every Sofer.ai transcript of the repo that is not excluded, and no other model", () => {
    const dir = join(REPO, "data", "transcripts");
    const excluded = readExclusions(EXCLUSIONS_FILE);
    let sofer = 0;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
      const id = f.slice(0, -".json".length);
      const model = (JSON.parse(readFileSync(join(dir, f), "utf8")) as { model?: unknown }).model;
      const t = readEligibleTranscript(id);
      if (typeof model === "string" && model.startsWith("sofer.ai/") && !Object.hasOwn(excluded, id)) {
        sofer++;
        expect(t?.recordingId, id).toBe(id);
      } else {
        expect(t, id).toBeNull();
      }
    }
    expect(sofer).toBeGreaterThan(0);
  });

  it("returns a Sofer.ai transcript with no approval entry", () => {
    const t = readEligibleTranscript(REC, setup(transcript));
    expect(t?.recordingId).toBe(REC);
    expect(t?.segments).toHaveLength(2);
  });

  it("returns null for an excluded recording", () => {
    expect(readEligibleTranscript(REC, setup(transcript, { [REC]: exclusion }))).toBeNull();
  });

  it("never returns a non-Sofer (Whisper) transcript", () => {
    expect(readEligibleTranscript(REC, setup({ ...transcript, ...whisper }))).toBeNull();
    expect(readEligibleTranscript(REC, setup({ ...transcript, model: "xsofer.ai/v1" }))).toBeNull();
  });

  it("returns null for a missing transcript, a bad transcript or a bad id", () => {
    expect(readEligibleTranscript(REC, setup(null))).toBeNull();
    expect(readEligibleTranscript("../x", setup(transcript))).toBeNull();
    expect(readEligibleTranscript(REC, setup({ ...transcript, recordingId: "other" }))).toBeNull();
    expect(readEligibleTranscript(REC, setup({ ...transcript, segments: "x" }))).toBeNull();
    const o = setup(transcript);
    writeFileSync(join(o.transcriptsDir, `${REC}.json`), "{ not json");
    expect(readEligibleTranscript(REC, o)).toBeNull();
  });

  it("treats a missing exclusions file as empty and a malformed one as fatal", () => {
    const o = setup(transcript);
    expect(readEligibleTranscript(REC, { ...o, exclusionsFile: join(tmp(), "none.json") })?.recordingId).toBe(REC);
    for (const bad of ["{ not json", "[]", JSON.stringify({ [REC]: { reason: "x" } }), JSON.stringify({ [REC]: { ...exclusion, extra: 1 } }), JSON.stringify({ [REC]: { ...exclusion, reason: " " } }), JSON.stringify({ "../x": exclusion })]) {
      writeFileSync(o.exclusionsFile, bad);
      expect(() => readEligibleTranscript(REC, o), bad).toThrow();
    }
  });

  it("the shipped exclusions file is valid", () => {
    expect(() => readExclusions(EXCLUSIONS_FILE)).not.toThrow();
  });
});

// ---- W5.2: emit into .corpus/, read back for the sites ------------------------------------------
// Fixture-only: a synthetic transcript for a recording id of the mini corpus; never real ASR text.

const MINI_REC = "e-parsha-bereshes-02-01-noach-english-the-special-qualities-of-the-teivah";
const SYNTH = "zephyr quokka lantern synthetic fixture words that never occur in any real recording";

function emitFixture(opts: { exclusions?: Record<string, unknown>; transcript?: Record<string, unknown> | null } = {}) {
  const d = tmp();
  const dataDir = join(d, "data");
  const policyDir = join(d, "site-policy");
  const outDir = join(d, ".corpus");
  mkdirSync(join(dataDir, "transcripts"), { recursive: true });
  mkdirSync(policyDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  const t =
    opts.transcript === undefined
      ? { ...transcript, recordingId: MINI_REC, segments: [[0, 4, `  ${SYNTH}  `], [4, 6, "   "], [6, 9, "second cue"]] }
      : opts.transcript;
  const exclusionsFile = join(policyDir, "transcript-exclusions.json");
  writeFileSync(exclusionsFile, JSON.stringify(opts.exclusions ?? {}));
  const transcriptsDir = join(dataDir, "transcripts");
  if (t) writeFileSync(join(transcriptsDir, `${MINI_REC}.json`), JSON.stringify(t));
  return { dataDir, policyDir, outDir, exclusionsFile, transcriptsDir };
}

const readBack = (f: ReturnType<typeof emitFixture>) =>
  readPublishedTranscripts(f.outDir, { exclusionsFile: f.exclusionsFile, transcriptsDir: f.transcriptsDir });

describe("emitEligibleTranscripts / readPublishedTranscripts", () => {
  it("a Sofer.ai transcript: exactly one public file with the allow-listed shape", () => {
    const f = emitFixture();
    const r = emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC, "other-rec"] });
    expect(r).toEqual({ emitted: [MINI_REC], excluded: [], removed: [] });
    expect(readdirSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR))).toEqual([`${MINI_REC}.json`]);
    const raw = readFileSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`), "utf8");
    const body = JSON.parse(raw) as PublicTranscriptFile;
    expect(Object.keys(body).sort()).toEqual(["cues", "gaps", "lang", "recordingId", "schemaVersion"]);
    expect(body.gaps).toEqual([]);
    expect(body.cues).toEqual([[0, 4, SYNTH], [6, 9, "second cue"]]);
    for (const k of ["model", "segments", "transcribedAt", "mode", "key", "quality", "version"]) expect(raw).not.toContain(`"${k}"`);
    expect([...readBack(f).keys()]).toEqual([MINI_REC]);
  });

  it("gaps: from alignment.checks.soferGaps, word counts dropped, sorted, merged, clamped", () => {
    const f = emitFixture({
      transcript: {
        ...transcript,
        recordingId: MINI_REC,
        segments: [[0, 4, SYNTH]],
        alignment: {
          method: "x",
          checks: { soferGaps: [[8, 10, 7], [1, 2, 3], [9.5, 11, 4], [11.5, 20, 9], [30, 40, 2], [3, 3, 1]], soferRepeats: [] },
        },
      },
    });
    emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC] });
    const raw = readFileSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`), "utf8");
    const body = JSON.parse(raw) as PublicTranscriptFile;
    // duration 12: [11.5, 20] is clamped to [11.5, 12], [30, 40] and the empty [3, 3] drop out.
    expect(body.gaps).toEqual([[1, 2], [8, 11], [11.5, 12]]);
    for (const k of ["alignment", "soferGaps", "soferRepeats", "checks"]) expect(raw).not.toContain(`"${k}"`);
    expect([...readBack(f).keys()]).toEqual([MINI_REC]);
  });

  it("not published: an excluded recording, an out-of-scope recording or no Sofer.ai transcript", () => {
    const ex = emitFixture({ exclusions: { [MINI_REC]: exclusion } });
    expect(emitEligibleTranscripts({ ...ex, recordingIds: [MINI_REC] })).toEqual({ emitted: [], excluded: [MINI_REC], removed: [] });
    expect(existsSync(join(ex.outDir, PUBLIC_TRANSCRIPT_DIR))).toBe(false);

    const scope = emitFixture();
    expect(emitEligibleTranscripts({ ...scope, recordingIds: [] }).emitted).toEqual([]);
    expect(existsSync(join(scope.outDir, PUBLIC_TRANSCRIPT_DIR))).toBe(false);

    const none = emitFixture({ transcript: null });
    expect(emitEligibleTranscripts({ ...none, recordingIds: [MINI_REC] })).toEqual({ emitted: [], excluded: [], removed: [] });
  });

  it("a Whisper transcript is never emitted, and a .corpus file for one is never read back", () => {
    const f = emitFixture({ transcript: { ...transcript, ...whisper, recordingId: MINI_REC } });
    expect(emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC] }).emitted).toEqual([]);
    // A stale or hand-made public file for it is not served either.
    const body = { schemaVersion: 1, recordingId: MINI_REC, lang: "yi", cues: [[0, 1, SYNTH]], gaps: [] };
    mkdirSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR), { recursive: true });
    writeFileSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`), JSON.stringify(body));
    expect(readBack(f).size).toBe(0);
  });

  it("a site does not re-publish a .corpus file that was excluded, edited or re-transcribed since", () => {
    const f = emitFixture();
    emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC] });
    const file = join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`);
    const good = readFileSync(file, "utf8");
    writeFileSync(f.exclusionsFile, JSON.stringify({ [MINI_REC]: exclusion }));
    expect(readBack(f).size).toBe(0);
    writeFileSync(f.exclusionsFile, "{}");
    writeFileSync(file, good.replace("second cue", "edited cue"));
    expect(readBack(f).size).toBe(0);
    writeFileSync(file, good);
    writeFileSync(join(f.transcriptsDir, `${MINI_REC}.json`), JSON.stringify({ ...transcript, recordingId: MINI_REC, segments: [[0, 2, "new"]] }));
    expect(readBack(f).size).toBe(0);
    // And never with the repo's transcripts, which hold no file for this synthetic text.
    writeFileSync(join(f.transcriptsDir, `${MINI_REC}.json`), JSON.stringify({ ...transcript, recordingId: MINI_REC, segments: [[0, 4, `  ${SYNTH}  `], [4, 6, "   "], [6, 9, "second cue"]] }));
    expect(readBack(f).size).toBe(1);
    expect(readPublishedTranscripts(f.outDir).size).toBe(0);
  });

  it("re-running with the recording excluded removes the stale file", () => {
    const f = emitFixture();
    emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC] });
    writeFileSync(f.exclusionsFile, JSON.stringify({ [MINI_REC]: exclusion }));
    const r = emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC] });
    expect(r.removed).toEqual([`${MINI_REC}.json`]);
    expect(existsSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR))).toBe(false);
  });

  it("buildCorpus emits the Sofer.ai file, and nothing once the recording is excluded", () => {
    const data = miniCopy();
    const f = emitFixture();
    cpSync(join(f.dataDir, "transcripts"), join(data, "transcripts"), { recursive: true });
    cpSync(MINI_POLICY, f.policyDir, { recursive: true });
    const out = join(tmp(), ".corpus");
    const lines: string[] = [];
    const base = { dataDir: data, outDir: out, policyDir: f.policyDir, dataSha: null, log: (l: string) => lines.push(l) };
    buildCorpus(base);
    expect(readdirSync(join(out, PUBLIC_TRANSCRIPT_DIR))).toEqual([`${MINI_REC}.json`]);
    expect(lines).toContain(`transcripts: 1 Sofer.ai file(s) [${MINI_REC}], 0 excluded`);
    // Shiur files keep the literal descriptor; the text lives only in the transcript file.
    const shiur = readFileSync(join(out, "shiurim", "en-parsha-en-nch-01.json"), "utf8");
    const recs = (JSON.parse(shiur) as { recordings: { transcript: unknown }[] }).recordings;
    expect(recs.map((r) => r.transcript)).toEqual([{ eligible: false }]);
    expect(shiur).not.toContain("zephyr");

    writeFileSync(join(f.policyDir, "transcript-exclusions.json"), JSON.stringify({ [MINI_REC]: exclusion }));
    buildCorpus(base);
    expect(existsSync(join(out, PUBLIC_TRANSCRIPT_DIR))).toBe(false);
    expect(lines).toContain(`transcripts: 0 Sofer.ai file(s) [], 1 excluded [${MINI_REC}]`);
  });
});
