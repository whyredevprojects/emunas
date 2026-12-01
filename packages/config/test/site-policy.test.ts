import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./helpers.ts";

const read = (name: string): unknown =>
  JSON.parse(readFileSync(resolve(repoRoot, "site-policy", name), "utf8"));

describe("site-policy", () => {
  it("transcript exclusions are complete, dated and keyed by recording id (integration-plan §0.3)", () => {
    const exclusions = read("transcript-exclusions.json") as Record<string, Record<string, unknown>>;
    expect(typeof exclusions === "object" && exclusions !== null && !Array.isArray(exclusions)).toBe(true);
    for (const [id, e] of Object.entries(exclusions)) {
      expect(id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(Object.keys(e).sort(), id).toEqual(["excludedAt", "excludedBy", "reason"]);
      expect(typeof e["reason"] === "string" && e["reason"].trim() !== "", id).toBe(true);
      expect(typeof e["excludedBy"] === "string" && e["excludedBy"].trim() !== "", id).toBe(true);
      expect(e["excludedAt"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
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
