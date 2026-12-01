import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildCorpus } from "../src/build/build.ts";
import {
  PUBLIC_TRANSCRIPT_DIR,
  defaultEligibilityFile,
  defaultTranscriptsDir,
  findRepoRoot,
  eligibilityEntry,
  emitEligibleTranscripts,
  readEligibleTranscript,
  readPublishedTranscripts,
  transcriptVersion,
  transcriptViewEnabled,
  type PublicTranscriptFile,
} from "../src/transcript-gate.ts";
import { MINI_POLICY, miniCopy, tmp } from "./helpers.ts";

const REC = "y-synthetic-01";
const ON = { EMUNAS_TRANSCRIPT_VIEW: "on" };

function setup(entry: Record<string, unknown> | null, transcript: Record<string, unknown> | null) {
  const d = tmp();
  const eligibilityFile = join(d, "eligibility.json");
  const transcriptsDir = join(d, "tr");
  mkdirSync(transcriptsDir);
  writeFileSync(eligibilityFile, JSON.stringify({ policyVersion: 1, eligible: entry ? { [REC]: entry } : {} }));
  if (transcript) writeFileSync(join(transcriptsDir, `${REC}.json`), JSON.stringify(transcript));
  return { eligibilityFile, transcriptsDir };
}

const identity = { model: "sofer.ai/v1", mode: "careful", transcribedAt: "2026-11-01T00:00:00Z" };
const entry = { ...identity, quality: "reviewed", approvedBy: "reviewer", approvedAt: "2026-11-02", allowSearch: false, note: null };
const transcript = {
  recordingId: REC,
  key: "fixture/a.mp3",
  duration: 12,
  ...identity,
  language: "yi",
  segments: [[0, 5, "synthetic segment one"], [5, 12, "synthetic segment two"]],
};

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ELIGIBILITY_FILE = join(REPO, "site-policy", "transcript-eligibility.json");

describe("default paths", () => {
  it("find the repo by walking up from the working directory to the folder holding site-policy/", () => {
    expect(findRepoRoot(join(REPO, "apps", "quiet", "dist", "_astro"))).toBe(REPO);
    expect(defaultEligibilityFile({}, join(REPO, "packages", "corpus"))).toBe(ELIGIBILITY_FILE);
    expect(defaultTranscriptsDir(join(REPO, "apps", "live"))).toBe(join(REPO, "data", "transcripts"));
  });

  it("take $EMUNAS_SITE_POLICY_DIR first, and name no real file outside a repo", () => {
    expect(defaultEligibilityFile({ EMUNAS_SITE_POLICY_DIR: "/x/policy" }, REPO)).toBe(join("/x/policy", "transcript-eligibility.json"));
    const outside = tmp();
    expect(findRepoRoot(outside)).toBeNull();
    expect(existsSync(defaultEligibilityFile({}, outside))).toBe(false);
  });
});

describe("transcript gate", () => {
  it("is off by default and with any value but 'on'", () => {
    expect(transcriptViewEnabled({})).toBe(false);
    expect(transcriptViewEnabled({ EMUNAS_TRANSCRIPT_VIEW: "1" })).toBe(false);
    expect(transcriptViewEnabled({ EMUNAS_TRANSCRIPT_VIEW: "ON" })).toBe(false);
    expect(transcriptViewEnabled(ON)).toBe(true);
  });

  it("returns null for a recording the shipped eligibility file does not name, even with the flag on", () => {
    expect(eligibilityEntry(REC)).toBeNull();
    expect(readEligibleTranscript(REC, { env: ON })).toBeNull();
    expect(readEligibleTranscript("e-english-sets-emunah-english-01-emunah-english", { env: ON, eligibilityFile: ELIGIBILITY_FILE })).toBeNull();
  });

  it("every shipped eligibility entry still matches its current transcript (re-approval needed otherwise)", () => {
    const shipped = (JSON.parse(readFileSync(ELIGIBILITY_FILE, "utf8")) as { eligible: Record<string, unknown> }).eligible;
    for (const id of Object.keys(shipped)) {
      expect(eligibilityEntry(id), id).not.toBeNull();
      expect(readEligibleTranscript(id, { env: ON })?.recordingId, id).toBe(id);
    }
  });

  it("returns null with the flag off even when the entry matches", () => {
    const o = setup(entry, transcript);
    expect(readEligibleTranscript(REC, { ...o, env: {} })).toBeNull();
  });

  it("returns the transcript when flag, entry and identity all match", () => {
    const o = setup(entry, transcript);
    const t = readEligibleTranscript(REC, { ...o, env: ON });
    expect(t?.recordingId).toBe(REC);
    expect(t?.segments).toHaveLength(2);
  });

  it.each([
    ["model", { model: "other/model" }],
    ["mode", { mode: null }],
    ["transcribedAt", { transcribedAt: "2026-11-03T00:00:00Z" }],
  ])("returns null on identity mismatch (%s): re-transcription voids approval", (_f, change) => {
    const o = setup(entry, { ...transcript, ...change });
    expect(readEligibleTranscript(REC, { ...o, env: ON })).toBeNull();
  });

  it("never approves a non-Sofer (Whisper) model, even when flag, entry and identity match", () => {
    const whisper = { model: "ivrit-ai/yi-whisper-large-v3-ct2", mode: "careful", transcribedAt: null };
    const o = setup({ ...entry, ...whisper }, { ...transcript, ...whisper });
    expect(eligibilityEntry(REC, o)).toBeNull();
    expect(readEligibleTranscript(REC, { ...o, env: ON })).toBeNull();
  });

  it("returns null for an empty eligibility, a missing transcript, a bad entry or a bad id", () => {
    expect(readEligibleTranscript(REC, { ...setup(null, transcript), env: ON })).toBeNull();
    expect(readEligibleTranscript(REC, { ...setup(entry, null), env: ON })).toBeNull();
    expect(readEligibleTranscript(REC, { ...setup({ ...entry, allowSearch: true }, transcript), env: ON })).toBeNull();
    expect(readEligibleTranscript("../x", { ...setup(entry, transcript), env: ON })).toBeNull();
    expect(readEligibleTranscript(REC, { ...setup(entry, { ...transcript, recordingId: "other" }), env: ON })).toBeNull();
    const o = setup(entry, transcript);
    writeFileSync(o.eligibilityFile, "{ not json");
    expect(readEligibleTranscript(REC, { ...o, env: ON })).toBeNull();
  });
});

// ---- W5.2: emit into .corpus/, read back for the sites ------------------------------------------
// Fixture-only: a synthetic transcript for a recording id of the mini corpus; never real ASR text.

const MINI_REC = "e-parsha-bereshes-02-01-noach-english-the-special-qualities-of-the-teivah";
const SYNTH = "zephyr quokka lantern synthetic fixture words that never occur in any real recording";

function emitFixture(opts: { entry?: Record<string, unknown> | null; transcript?: Record<string, unknown> | null } = {}) {
  const d = tmp();
  const dataDir = join(d, "data");
  const policyDir = join(d, "site-policy");
  const outDir = join(d, ".corpus");
  mkdirSync(join(dataDir, "transcripts"), { recursive: true });
  mkdirSync(policyDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  const e = opts.entry === undefined ? entry : opts.entry;
  const t =
    opts.transcript === undefined
      ? { ...transcript, recordingId: MINI_REC, segments: [[0, 4, `  ${SYNTH}  `], [4, 6, "   "], [6, 9, "second cue"]] }
      : opts.transcript;
  const eligibilityFile = join(policyDir, "transcript-eligibility.json");
  writeFileSync(eligibilityFile, JSON.stringify({ policyVersion: 1, eligible: e ? { [MINI_REC]: e } : {} }));
  if (t) writeFileSync(join(dataDir, "transcripts", `${MINI_REC}.json`), JSON.stringify(t));
  return { dataDir, policyDir, outDir, eligibilityFile };
}

describe("emitEligibleTranscripts / readPublishedTranscripts", () => {
  it("flag off: writes nothing, removes a stale folder, reports nothing", () => {
    const f = emitFixture();
    mkdirSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR));
    writeFileSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`), "{}");
    const r = emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC], env: {} });
    expect(r).toEqual({ enabled: false, emitted: [], skipped: [], removed: [`${MINI_REC}.json`] });
    expect(existsSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR))).toBe(false);
  });

  it("flag on + matching identity: exactly one public file with the allow-listed shape", () => {
    const f = emitFixture();
    const r = emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC, "other-rec"], env: ON });
    expect(r.emitted).toEqual([MINI_REC]);
    expect(readdirSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR))).toEqual([`${MINI_REC}.json`]);
    const raw = readFileSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`), "utf8");
    const body = JSON.parse(raw) as PublicTranscriptFile;
    expect(Object.keys(body).sort()).toEqual(["cues", "gaps", "lang", "quality", "recordingId", "schemaVersion", "version"]);
    expect(body.gaps).toEqual([]);
    expect(body.version).toBe(transcriptVersion(identity));
    expect(body.cues).toEqual([[0, 4, SYNTH], [6, 9, "second cue"]]);
    for (const k of ["model", "segments", "transcribedAt", "approvedBy", "key"]) expect(raw).not.toContain(`"${k}"`);
    // The sites read it back only with the flag on.
    expect([...readPublishedTranscripts(f.outDir, { env: ON, eligibilityFile: f.eligibilityFile }).keys()]).toEqual([MINI_REC]);
    expect(readPublishedTranscripts(f.outDir, { env: {}, eligibilityFile: f.eligibilityFile }).size).toBe(0);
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
    emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC], env: ON });
    const raw = readFileSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`), "utf8");
    const body = JSON.parse(raw) as PublicTranscriptFile;
    // duration 12: [11.5, 20] is clamped to [11.5, 12], [30, 40] and the empty [3, 3] drop out.
    expect(body.gaps).toEqual([[1, 2], [8, 11], [11.5, 12]]);
    for (const k of ["alignment", "soferGaps", "soferRepeats", "checks"]) expect(raw).not.toContain(`"${k}"`);
    expect([...readPublishedTranscripts(f.outDir, { env: ON, eligibilityFile: f.eligibilityFile }).keys()]).toEqual([MINI_REC]);
    // Flag off still writes nothing.
    expect(emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC], env: {} }).emitted).toEqual([]);
    expect(existsSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR))).toBe(false);
  });

  it("identity mismatch, out-of-scope recording or empty eligibility: nothing emitted", () => {
    const mismatch = emitFixture({ transcript: { ...transcript, recordingId: MINI_REC, model: "re-transcribed/model" } });
    const r1 = emitEligibleTranscripts({ ...mismatch, recordingIds: [MINI_REC], env: ON });
    expect(r1.emitted).toEqual([]);
    expect(r1.skipped).toEqual([{ recordingId: MINI_REC, reason: "unavailable-or-identity-mismatch" }]);
    expect(existsSync(join(mismatch.outDir, PUBLIC_TRANSCRIPT_DIR))).toBe(false);

    const scope = emitFixture();
    expect(emitEligibleTranscripts({ ...scope, recordingIds: [], env: ON }).skipped).toEqual([
      { recordingId: MINI_REC, reason: "not-in-corpus" },
    ]);

    const empty = emitFixture({ entry: null });
    expect(emitEligibleTranscripts({ ...empty, recordingIds: [MINI_REC], env: ON })).toEqual({
      enabled: true,
      emitted: [],
      skipped: [],
      removed: [],
    });
  });

  it("a Whisper-model entry is never emitted, and a .corpus file for one is never read back", () => {
    const whisper = { model: "ivrit-ai/yi-whisper-large-v3-ct2", mode: "careful", transcribedAt: null };
    const f = emitFixture({ entry: { ...entry, ...whisper }, transcript: { ...transcript, ...whisper, recordingId: MINI_REC } });
    const r = emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC], env: ON });
    expect(r.emitted).toEqual([]);
    expect(r.skipped).toEqual([{ recordingId: MINI_REC, reason: "model-not-approvable" }]);
    // A stale or hand-made public file for it is not served either.
    const body = { schemaVersion: 1, recordingId: MINI_REC, quality: "reviewed", lang: "yi", version: transcriptVersion(whisper), cues: [[0, 1, SYNTH]], gaps: [] };
    mkdirSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR), { recursive: true });
    writeFileSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR, `${MINI_REC}.json`), JSON.stringify(body));
    expect(readPublishedTranscripts(f.outDir, { env: ON, eligibilityFile: f.eligibilityFile }).size).toBe(0);
  });

  it("a site does not re-publish a .corpus file whose approval was withdrawn or changed", () => {
    const f = emitFixture();
    emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC], env: ON });
    const changed = { ...entry, transcribedAt: "2027-01-01T00:00:00Z" };
    writeFileSync(f.eligibilityFile, JSON.stringify({ policyVersion: 1, eligible: { [MINI_REC]: changed } }));
    expect(readPublishedTranscripts(f.outDir, { env: ON, eligibilityFile: f.eligibilityFile }).size).toBe(0);
    writeFileSync(f.eligibilityFile, JSON.stringify({ policyVersion: 1, eligible: {} }));
    expect(readPublishedTranscripts(f.outDir, { env: ON, eligibilityFile: f.eligibilityFile }).size).toBe(0);
    // And never with the shipped eligibility file, which does not name this recording.
    expect(readPublishedTranscripts(f.outDir, { env: ON }).size).toBe(0);
  });

  it("re-running with the approval withdrawn removes the stale file", () => {
    const f = emitFixture();
    emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC], env: ON });
    writeFileSync(f.eligibilityFile, JSON.stringify({ policyVersion: 1, eligible: {} }));
    const r = emitEligibleTranscripts({ ...f, recordingIds: [MINI_REC], env: ON });
    expect(r.removed).toEqual([`${MINI_REC}.json`]);
    expect(existsSync(join(f.outDir, PUBLIC_TRANSCRIPT_DIR))).toBe(false);
  });

  it("buildCorpus emits nothing by default and exactly the approved file with the flag on", () => {
    const data = miniCopy();
    const f = emitFixture();
    cpSync(join(f.dataDir, "transcripts"), join(data, "transcripts"), { recursive: true });
    cpSync(MINI_POLICY, f.policyDir, { recursive: true });
    const out = join(tmp(), ".corpus");
    const lines: string[] = [];
    const base = { dataDir: data, outDir: out, policyDir: f.policyDir, dataSha: null, log: (l: string) => lines.push(l) };
    buildCorpus({ ...base, env: {} });
    expect(existsSync(join(out, PUBLIC_TRANSCRIPT_DIR))).toBe(false);
    expect(lines).toContain("transcript view off");

    buildCorpus({ ...base, env: ON });
    expect(readdirSync(join(out, PUBLIC_TRANSCRIPT_DIR))).toEqual([`${MINI_REC}.json`]);
    // Shiur files keep the literal descriptor; the text lives only in the transcript file.
    const shiur = readFileSync(join(out, "shiurim", "en-parsha-en-nch-01.json"), "utf8");
    const recs = (JSON.parse(shiur) as { recordings: { transcript: unknown }[] }).recordings;
    expect(recs.map((r) => r.transcript)).toEqual([{ eligible: false }]);
    expect(shiur).not.toContain("zephyr");

    // Back to the default: the folder is gone again.
    buildCorpus({ ...base, env: {} });
    expect(existsSync(join(out, PUBLIC_TRANSCRIPT_DIR))).toBe(false);
  });
});
