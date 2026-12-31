/** Shiurim a person decided not to list (`site-policy/skipped-shiurim.json`). */
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { projectCorpus } from "../src/build/build.ts";
import { MINI_DATA, MINI_POLICY, REAL_DATA, REAL_POLICY, tmp } from "./helpers.ts";

const ID = "yi-tanya-1-01";
const entry = { reason: "test", skippedBy: "test", skippedAt: "2026-12-31" };

function build(skipped: unknown) {
  const policyDir = join(tmp(), "site-policy");
  cpSync(MINI_POLICY, policyDir, { recursive: true });
  writeFileSync(join(policyDir, "skipped-shiurim.json"), JSON.stringify(skipped));
  return projectCorpus({ dataDir: MINI_DATA, policyDir });
}

describe("skipped shiurim", () => {
  it("are in no list, and not shown as a gap in the catalog", () => {
    const [before, after] = [build({}), build({ [ID]: entry })];
    expect(JSON.stringify(before.index)).toContain(ID);
    expect(after.counts.total).toBe(before.counts.total - 1);
    expect(JSON.stringify([after.index, after.shiurim, after.audioTable])).not.toContain(ID);
  });

  it("are fatal when the entry is wrong", () => {
    expect(() => build({ "yi-tanya-9-99": entry })).toThrow(/not a shiur in scope/);
    expect(() => build({ [ID]: { ...entry, reason: "" } })).toThrow(/invalid/);
    expect(() => build([])).toThrow(/invalid/);
  });

  it("leave the class nobody can make out off chapter 34", () => {
    const p = projectCorpus({ dataDir: REAL_DATA, policyDir: REAL_POLICY });
    expect(JSON.stringify([p.index, p.shiurim])).not.toContain("yi-tanya-2-17");
  });
});
