import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./helpers.ts";

const read = (name: string): unknown =>
  JSON.parse(readFileSync(resolve(repoRoot, "site-policy", name), "utf8"));

describe("site-policy", () => {
  it("transcript eligibility entries are complete, Sofer-only and never searchable (integration-plan §0.3)", () => {
    // The identity check (entry equals the current transcript) runs through the gate, the only door
    // to the transcripts: packages/corpus/test/transcript-gate.test.ts.
    const policy = read("transcript-eligibility.json") as { policyVersion: unknown; eligible: Record<string, Record<string, unknown>> };
    expect(Object.keys(policy).sort()).toEqual(["eligible", "policyVersion"]);
    expect(policy.policyVersion).toBe(1);
    expect(typeof policy.eligible).toBe("object");
    const allowed = ["allowSearch", "approvedAt", "approvedBy", "mode", "model", "note", "quality", "transcribedAt"];
    for (const [id, e] of Object.entries(policy.eligible)) {
      expect(id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(Object.keys(e).every((k) => allowed.includes(k)), id).toBe(true);
      expect(typeof e["model"] === "string" && e["model"].startsWith("sofer.ai/"), id).toBe(true);
      expect(e["mode"] === null || typeof e["mode"] === "string", id).toBe(true);
      expect(e["transcribedAt"] === null || typeof e["transcribedAt"] === "string", id).toBe(true);
      expect(["reviewed", "high-asr"]).toContain(e["quality"]);
      expect(typeof e["approvedBy"] === "string" && e["approvedBy"].trim() !== "", id).toBe(true);
      expect(e["approvedAt"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e["allowSearch"], id).toBe(false);
      expect(e["note"] === undefined || e["note"] === null || typeof e["note"] === "string", id).toBe(true);
    }
  });

  it("ships the default publish policy", () => {
    const policy = read("publish-policy.json") as Record<string, unknown>;
    expect(policy).toStrictEqual({
      policyVersion: 1,
      confidence: { dropBelow: 0.6, softBelow: 0.75 },
      categoryVisibility: {
        current: { ownSection: true, generalBrowse: false, todayDefaults: false, exploreDefaults: false },
        simcha: { ownSection: true, generalBrowse: false, todayDefaults: false, exploreDefaults: false },
      },
      suppress: [],
      allowVerbatim: [],
    });
  });

  it("ships an empty verbatim allow-list", () => {
    expect(read("verbatim-allow.json")).toStrictEqual([]);
  });

  it("keeps the allow-list for judgments of the shiur small, reviewed and phrase-specific", () => {
    const list = read("meta-comment-allow.json") as Record<string, unknown>[];
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeLessThanOrEqual(12);
    for (const e of list) {
      expect(Object.keys(e).sort()).toEqual(["file", "phrase", "reason", "reviewedAt", "reviewedBy"]);
      expect(String(e["phrase"]).split(/\s+/).length, String(e["phrase"])).toBeGreaterThanOrEqual(3);
      expect(String(e["reviewedAt"])).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
