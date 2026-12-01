import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { SOFER_PATH, SOFER_RAW, TRANSCRIPTS_PATH, TRANSCRIPTS_WHISPER, repoRoot } from "./helpers.ts";

/**
 * integration-plan §0.3: only packages/corpus/src/transcript-gate.ts (build) and
 * packages/corpus-guard (leak check) may reference the transcripts folder. ESLint
 * covers JS/TS/Astro; this grep also covers JSON, CSS, HTML, Markdown and YAML in
 * site code, and the CI workflow. The other transcript versions (the Sofer folder and the
 * Whisper transcripts a Sofer one replaced) have a narrower door: the guard's transcripts.ts and
 * the guard test that proves it reads them.
 */
const SCANNED_ROOTS = ["apps", "packages", "workers", "site-policy"];
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".astro", ".react-router", ".wrangler", ".corpus", "coverage"]);
const ALLOWED = (rel: string) =>
  rel === "packages/corpus/src/transcript-gate.ts" || rel.startsWith("packages/corpus-guard/");
const SOFER_ALLOWED = new Set(["packages/corpus-guard/src/transcripts.ts", "packages/corpus-guard/test/transcript-versions.test.ts"]);

function* walk(dir: string): Generator<string> {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* walk(join(dir, e.name));
    } else if (e.isFile()) {
      yield join(dir, e.name);
    }
  }
}

function offenders(needles: string[], allowed: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const files = [...SCANNED_ROOTS.flatMap((r) => [...walk(join(repoRoot, r))]), join(repoRoot, ".github/workflows/ci.yml")];
  for (const file of files) {
    const rel = relative(repoRoot, file).split("\\").join("/");
    if (allowed(rel)) continue;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (needles.some((n) => text.includes(n))) out.push(rel);
  }
  return out;
}

describe("transcript path is referenced only behind the one door", () => {
  it("appears nowhere in site code outside the transcript gate and the guard", () => {
    expect(offenders([TRANSCRIPTS_PATH], ALLOWED)).toEqual([]);
  });

  it("the Sofer folder and the replaced Whisper transcripts appear nowhere outside the guard's transcripts.ts", () => {
    expect(offenders([SOFER_PATH, SOFER_RAW, TRANSCRIPTS_WHISPER], (rel) => SOFER_ALLOWED.has(rel))).toEqual([]);
  });
});
