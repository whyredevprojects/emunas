// Tests for scripts/lib/manifest.ts:  npx tsx --test scripts/test/manifest.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { asrPolicy } from "../lib/manifest.js";

test("asrPolicy: an array of alternatives or null; a single object is rejected", () => {
  const dir = mkdtempSync(join(tmpdir(), "asr-policy-test-"));
  try {
    const path = join(dir, "asr-policy.json");
    writeFileSync(path, JSON.stringify({ yi: [{ mode: "careful" }, { modelPrefix: "sofer.ai/" }], en: null, he: { mode: "careful" }, xx: [] }));
    assert.deepEqual(asrPolicy("yi", path), [{ mode: "careful" }, { modelPrefix: "sofer.ai/" }]);
    assert.equal(asrPolicy("en", path), null);
    assert.equal(asrPolicy("missing", path), null);
    assert.throws(() => asrPolicy("he", path), /must be null or a non-empty array/);
    assert.throws(() => asrPolicy("xx", path), /must be null or a non-empty array/);
    assert.equal(asrPolicy("yi", join(dir, "none.json")), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("asrPolicy: the committed config/asr-policy.json is valid", () => {
  assert.ok(Array.isArray(asrPolicy("yi")));
  assert.equal(asrPolicy("en"), null);
});
