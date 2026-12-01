/**
 * W5.2: the post-pass accepts a public transcript file only when it equals the gate's projection of
 * a Sofer.ai source that is not excluded. Synthetic fixtures only.
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LeakScanner } from "../src/post.ts";
import { NO_TRANSCRIPTS, checkTranscriptFile, publicProjection, readTranscriptExclusions, readTranscriptSources } from "../src/eligible.ts";

const REC = "y-synthetic-rec-01";
const SYNTH = "zephyr quokka lantern synthetic words for the guard eligibility test only";
const exclusion = { reason: "bad transcript", excludedBy: "reviewer", excludedAt: "2026-11-02" };
const source = {
  recordingId: REC,
  key: "x",
  model: "sofer.ai/synthetic",
  mode: "careful",
  transcribedAt: "2026-11-01T00:00:00Z",
  language: "yi",
  duration: 12,
  segments: [[0, 4, `  ${SYNTH}  `], [4, 5, "  "], [5, 9, "second"]],
  alignment: { checks: { soferGaps: [[9, 10, 3], [9.5, 20, 2]] } },
};

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function site(exclusions: Record<string, unknown> = {}, transcript: Record<string, unknown> | null = source) {
  const root = mkdtempSync(join(tmpdir(), "guard-eligible-"));
  dirs.push(root);
  const siteDir = join(root, "site-policy");
  const transcripts = join(root, "transcripts");
  mkdirSync(siteDir);
  mkdirSync(transcripts);
  writeFileSync(join(siteDir, "transcript-exclusions.json"), JSON.stringify(exclusions));
  if (transcript) writeFileSync(join(transcripts, `${REC}.json`), JSON.stringify(transcript));
  return { root, siteDir, transcripts, sources: () => readTranscriptSources(siteDir, { transcriptsDir: transcripts }) };
}

const expected = { schemaVersion: 1, recordingId: REC, lang: "yi", cues: [[0, 4, SYNTH], [5, 9, "second"]], gaps: [[9, 12]] };
const publicFile = (over: Record<string, unknown> = {}) => JSON.stringify({ ...expected, ...over });

describe("readTranscriptExclusions", () => {
  it("is empty for a missing or empty file", () => {
    const s = site();
    expect(readTranscriptExclusions(s.siteDir).size).toBe(0);
    expect(readTranscriptExclusions(join(s.root, "none")).size).toBe(0);
  });

  it("reads the ids and throws on anything malformed", () => {
    const s = site({ [REC]: exclusion });
    expect([...readTranscriptExclusions(s.siteDir)]).toEqual([REC]);
    for (const bad of ["{", "[]", JSON.stringify({ [REC]: { reason: "x" } }), JSON.stringify({ [REC]: { ...exclusion, extra: 1 } }), JSON.stringify({ [REC]: { ...exclusion, excludedBy: " " } }), JSON.stringify({ "../x": exclusion })]) {
      writeFileSync(join(s.siteDir, "transcript-exclusions.json"), bad);
      expect(() => readTranscriptExclusions(s.siteDir), bad).toThrow();
    }
  });
});

describe("publicProjection", () => {
  it("is the gate's public file of a Sofer.ai source", () => {
    expect(publicProjection(site().transcripts, REC)).toEqual(expected);
  });

  it("is null for a Whisper source, a missing or malformed source, or another recording's file", () => {
    expect(publicProjection(site({}, { ...source, model: "ivrit-ai/yi-whisper-large-v3-ct2" }).transcripts, REC)).toBeNull();
    expect(publicProjection(site({}, null).transcripts, REC)).toBeNull();
    expect(publicProjection(site({}, { ...source, segments: [[0, 1]] }).transcripts, REC)).toBeNull();
    expect(publicProjection(site({}, { ...source, recordingId: "y-other" }).transcripts, REC)).toBeNull();
    expect(publicProjection(site().transcripts, "../x")).toBeNull();
  });
});

describe("checkTranscriptFile", () => {
  it("accepts the gate's public file of an eligible recording", () => {
    expect(checkTranscriptFile(REC, publicFile(), site().sources())).toBeNull();
  });

  it.each([
    ["no-sources", () => NO_TRANSCRIPTS, REC, publicFile()],
    ["excluded", () => site({ [REC]: exclusion }).sources(), REC, publicFile()],
    ["not-eligible", () => site({}, { ...source, model: "ivrit-ai/yi-whisper-large-v3-ct2" }).sources(), REC, publicFile()],
    ["not-eligible", () => site().sources(), "y-other-rec", publicFile({ recordingId: "y-other-rec" })],
    ["not-json", () => site().sources(), REC, "{"],
    ["bad-shape", () => site().sources(), REC, publicFile({ segments: [[0, 1, SYNTH]] })],
    ["bad-shape", () => site().sources(), REC, publicFile({ model: "sofer.ai/synthetic" })],
    ["bad-shape", () => site().sources(), REC, publicFile({ quality: "high-asr" })],
    ["bad-shape", () => site().sources(), REC, publicFile({ cues: [[0, 1]] })],
    ["bad-shape", () => site().sources(), REC, publicFile({ gaps: undefined })],
    ["bad-shape", () => site().sources(), REC, publicFile({ gaps: [[4, 9, 12]] })],
    ["bad-shape", () => site().sources(), REC, publicFile({ gaps: [[4, SYNTH]] })],
    ["bad-shape", () => site().sources(), REC, publicFile({ gaps: [[-1, 2]] })],
    ["id-mismatch", () => site().sources(), REC, publicFile({ recordingId: "y-other-rec" })],
    ["content-mismatch", () => site().sources(), REC, publicFile({ cues: [[0, 4, `${SYNTH} plus words`], [5, 9, "second"]] })],
    ["content-mismatch", () => site().sources(), REC, publicFile({ gaps: [] })],
    ["content-mismatch", () => site().sources(), REC, publicFile({ lang: null })],
  ] as const)("rejects: %s", (reason, sources, id, raw) => {
    expect(checkTranscriptFile(id, raw, sources())).toBe(reason);
  });
});

describe("post-pass with transcript sources", () => {
  it("accepts exactly the eligible file and still scans every other file", () => {
    const s = site();
    const dist = join(s.root, "dist");
    mkdirSync(join(dist, "transcript"), { recursive: true });
    writeFileSync(join(dist, "transcript", `${REC}.json`), publicFile());
    writeFileSync(join(dist, "transcript", "y-other-rec.json"), publicFile({ recordingId: "y-other-rec" }));
    writeFileSync(join(dist, "page.json"), JSON.stringify({ heardAs: "x" }));
    const scanner = new LeakScanner({ transcripts: s.sources(), baseDir: s.root });
    scanner.scanPaths([dist]);
    const r = scanner.result();
    expect(r.counts.transcriptFilesAllowed).toBe(1);
    expect(r.findings).toEqual([
      { kind: "key", source: "dist/page.json", key: "heardAs", field: "heardAs", count: 1 },
      { kind: "transcript-file", source: "dist/transcript/y-other-rec.json", recordingId: "y-other-rec", reason: "not-eligible" },
    ].sort((a, b) => (a.source < b.source ? -1 : 1)));
  });

  it("rejects every transcript file without the transcripts folder", () => {
    const s = site();
    const dist = join(s.root, "dist");
    mkdirSync(join(dist, "transcript"), { recursive: true });
    writeFileSync(join(dist, "transcript", `${REC}.json`), publicFile());
    const scanner = new LeakScanner({ baseDir: s.root });
    scanner.scanPaths([dist]);
    expect(scanner.result().findings).toEqual([
      { kind: "transcript-file", source: `dist/transcript/${REC}.json`, recordingId: REC, reason: "no-sources" },
    ]);
  });
});
