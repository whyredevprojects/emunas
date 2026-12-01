// Tests for scripts/lib/transcripts.ts:  npx tsx --test scripts/test/transcripts.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CompactTranscript } from "../../src/types.js";
import { readTranscripts, transcriptInfo, WHISPER_DIR_NAME } from "../lib/transcripts.js";

const WHISPER_TEXT = "the same shiur twice, as whisper heard it ".repeat(20);

function compact(id: string, text: string, model: string, duration: number): CompactTranscript {
  return { recordingId: id, key: `audio/${id}.mp3`, duration, model, mode: null, transcribedAt: null, language: "yi", segments: [[0, duration, text]] };
}

test("readTranscripts: the duplicate hash survives a Sofer conversion of one copy", () => {
  const root = mkdtempSync(join(tmpdir(), "transcripts-test-"));
  try {
    const dir = join(root, "transcripts");
    const wdir = join(root, WHISPER_DIR_NAME);
    mkdirSync(dir);
    mkdirSync(wdir);
    // "kept" was converted to Sofer (its Whisper transcript set aside); "dup" is the same audio, still Whisper.
    const keptWhisper = compact("kept", WHISPER_TEXT, "whisper", 600);
    writeFileSync(join(wdir, "kept.json"), JSON.stringify(keptWhisper));
    writeFileSync(join(dir, "kept.json"), JSON.stringify(compact("kept", "an entirely different sofer text", "sofer.ai/v1", 601.5)));
    writeFileSync(join(dir, "dup.json"), JSON.stringify(compact("dup", WHISPER_TEXT, "whisper", 600)));
    const info = readTranscripts(dir, [
      { id: "kept", audioKey: "audio/kept.mp3" },
      { id: "dup", audioKey: "audio/dup.mp3" },
    ]);
    const kept = info.get("audio/kept.mp3")!;
    const dup = info.get("audio/dup.mp3")!;
    assert.equal(kept.textHash, dup.textHash);
    assert.equal(kept.textHash, transcriptInfo(keptWhisper).textHash);
    assert.equal(kept.textLen, dup.textLen);
    // Duration and model are the current (Sofer) transcript's.
    assert.equal(kept.model, "sofer.ai/v1");
    assert.equal(kept.duration, 601.5);
    // Without the Whisper copy, the hash is the current transcript's.
    rmSync(join(wdir, "kept.json"));
    const after = readTranscripts(dir, [
      { id: "kept", audioKey: "audio/kept.mp3" },
      { id: "dup", audioKey: "audio/dup.mp3" },
    ]);
    assert.notEqual(after.get("audio/kept.mp3")!.textHash, dup.textHash);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
