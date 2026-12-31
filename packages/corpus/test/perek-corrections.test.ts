/** Chapters the printed guide has wrong, corrected in the build (`site-policy/catalog-corrections.json`). */
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { projectCorpus } from "../src/build/build.ts";
import { MINI_DATA, MINI_POLICY, REAL_DATA, REAL_POLICY, tmp } from "./helpers.ts";

const ID = "yi-tanya-1-01";
const fix = { id: ID, printed: "א", perek: "ב", reason: "test" };

function build(perek: unknown[]) {
  const policyDir = join(tmp(), "site-policy");
  cpSync(MINI_POLICY, policyDir, { recursive: true });
  writeFileSync(join(policyDir, "catalog-corrections.json"), JSON.stringify({ policyVersion: 1, perek }));
  return projectCorpus({ dataDir: MINI_DATA, policyDir });
}

describe("perek corrections", () => {
  it("replace the printed chapter in the shiur and the index", () => {
    const p = build([fix]);
    expect(p.shiurim.find((s) => s.id === ID)!.perek).toBe("ב");
    expect(p.index.shiurim.find((s) => s.id === ID)!.perek).toBe("ב");
  });

  it("are fatal when they no longer fit the catalog", () => {
    expect(() => build([{ ...fix, printed: "ג" }])).toThrow(/not ג/);
    expect(() => build([{ ...fix, id: "yi-tanya-9-99" }])).toThrow(/unknown shiur/);
    expect(() => build([fix, fix])).toThrow(/listed twice/);
    expect(() => build([{ ...fix, reason: "" }])).toThrow(/invalid/);
  });

  it("fit today's catalog, and put class 39 on chapter 19", () => {
    const p = projectCorpus({ dataDir: REAL_DATA, policyDir: REAL_POLICY });
    const perek = Object.fromEntries(p.shiurim.map((s) => [s.id, s.perek]));
    expect([30, 38, 39, 40].map((n) => perek[`en-tanya-en-${n}`])).toEqual(['י"ג', 'י"ח', 'י"ט', 'כ"ה']);
  });
});
