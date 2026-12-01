import { ESLint } from "eslint";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import config, { importsPipelineData } from "../eslint.config.js";
import { ASR_VARIANTS, AUDITS, CORPUS_RAW, INPUT_TXT, SOFER_PATH, SOFER_RAW, TRANSCRIPTS_PATH, TRANSCRIPTS_WHISPER, configDir, repoRoot } from "./helpers.ts";

let eslint: ESLint;

beforeAll(() => {
  // The config is imported directly: ESLint's own dynamic config import does not run
  // inside Vitest's module runner. The CLI test at the end covers the real loading path.
  eslint = new ESLint({ cwd: repoRoot, overrideConfigFile: true, overrideConfig: config });
});

async function lint(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, { filePath: resolve(repoRoot, filePath) });
  if (!result) throw new Error("no lint result");
  return result.messages;
}

const PIPELINE_DATA = "emunas/no-pipeline-data-import";

const ruleIds = (msgs: { ruleId: string | null }[]) => msgs.map((m) => m.ruleId);

describe("restricted imports (apps may not read the pipeline data folder)", () => {
  it("fails an apps/quiet/src file importing from data/", async () => {
    const msgs = await lint(
      "apps/quiet/src/pages/leak.ts",
      `import ingest from "../../../../data/derived/ingest.json";\nexport default ingest;\n`,
    );
    expect(ruleIds(msgs)).toContain("no-restricted-imports");
    expect(ruleIds(msgs)).toContain(PIPELINE_DATA);
  });

  it("fails a relative climb into the repo-root data folder, whatever the subfolder", async () => {
    const msgs = await lint(
      "apps/live/app/features/shelf/leak.ts",
      `import m from "../../../../../data/derived/manifest.json";\nexport { x } from "../../../../../data";\nexport const y = () => import("../../../../../data/whatever.json");\nexport default m;\n`,
    );
    expect(ruleIds(msgs).filter((r) => r === PIPELINE_DATA)).toHaveLength(3);
  });

  it("allows the Live app's own data module (apps/live/app/data) from any depth", async () => {
    const msgs = await lint(
      "apps/live/app/features/today/test/fixtures.ts",
      `export { fixtureFetch } from "../../../data/fixtures/fetch.ts";\nexport * from "../../../data/index.ts";\nimport { loadShiur } from "../../data/index.ts";\nexport const l = loadShiur;\n`,
    );
    expect(msgs).toEqual([]);
  });

  it("fails an apps/live/app file importing a data path", async () => {
    const msgs = await lint(
      "apps/live/app/routes/leak.tsx",
      `export { default } from "../../../../data/catalog/pocket-guide-2012.json";\n`,
    );
    expect(ruleIds(msgs)).toContain("no-restricted-imports");
  });

  it("fails an app importing the Node-only corpus build entry", async () => {
    const msgs = await lint(
      "apps/live/app/routes/leak.ts",
      `import { build } from "@emunas/corpus/build";\nexport const b = build;\n`,
    );
    expect(ruleIds(msgs)).toContain("no-restricted-imports");
  });

  it("fails an .astro page importing from data/", async () => {
    const msgs = await lint(
      "apps/quiet/src/pages/leak.astro",
      `---\nimport ingest from "../../../../data/derived/ingest.json";\n---\n<p>{ingest.stats}</p>\n`,
    );
    expect(ruleIds(msgs)).toContain("no-restricted-imports");
  });

  it("allows the public corpus entry", async () => {
    const msgs = await lint(
      "apps/live/app/routes/ok.ts",
      `import type { PublicShiur } from "@emunas/corpus/public";\nexport type S = PublicShiur;\n`,
    );
    expect(msgs).toEqual([]);
  });
});

describe("importsPipelineData", () => {
  const root = "/repo";
  it("resolves the specifier against the importing file", () => {
    expect(importsPipelineData("/repo/apps/live/app/x/y.ts", "../../../../data/a.json", root)).toBe(true);
    expect(importsPipelineData("/repo/apps/live/app/x/y.ts", "../../../../data", root)).toBe(true);
    expect(importsPipelineData("/repo/apps/live/app/x/y.ts", "../../data/index.ts", root)).toBe(false);
    expect(importsPipelineData("/repo/apps/live/app/x/y.ts", "../../../../database/a.ts", root)).toBe(false);
    expect(importsPipelineData("/repo/apps/live/app/x/y.ts", "@emunas/data", root)).toBe(false);
    expect(importsPipelineData("/repo/x.ts", "./data/derived/ingest.json?raw", root)).toBe(true);
    expect(importsPipelineData("<text>", "../data", root)).toBe(false);
  });
});

describe("forbidden literals (one door: transcript gate and guard only)", () => {
  it("fails an apps/ file containing the transcripts path", async () => {
    const msgs = await lint("apps/live/app/routes/leak.ts", `export const p = "${TRANSCRIPTS_PATH}/x.json";\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("fails a template literal naming the ASR input file", async () => {
    const msgs = await lint(
      "apps/quiet/src/lib/leak.ts",
      "export const f = (dir: string) => `${dir}/" + INPUT_TXT + "`;\n",
    );
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("fails the audit folder name in a package", async () => {
    const msgs = await lint("packages/corpus/src/load.ts", `export const d = "data/derived/${AUDITS}";\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("fails the literal inside .astro frontmatter and markup", async () => {
    const msgs = await lint(
      "apps/quiet/src/pages/leak.astro",
      `---\nconst p = "${TRANSCRIPTS_PATH}";\n---\n<p>{p}</p>\n<p>${TRANSCRIPTS_PATH}</p>\n`,
    );
    expect(ruleIds(msgs).filter((r) => r === "no-restricted-syntax").length).toBeGreaterThanOrEqual(1);
  });

  it("fails JSX text containing the literal", async () => {
    const msgs = await lint("apps/live/app/routes/leak.tsx", `export const X = () => <p>${TRANSCRIPTS_PATH}</p>;\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("fails worker code containing the literal", async () => {
    const msgs = await lint("workers/api/src/leak.ts", `export const p = "${TRANSCRIPTS_PATH}";\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("allows the literal in packages/corpus/src/transcript-gate.ts", async () => {
    const msgs = await lint("packages/corpus/src/transcript-gate.ts", `export const p = "${TRANSCRIPTS_PATH}";\n`);
    expect(msgs).toEqual([]);
  });

  it("allows the literal in packages/corpus-guard", async () => {
    const msgs = await lint(
      "packages/corpus-guard/src/scan.ts",
      `export const p = "${TRANSCRIPTS_PATH}";\nexport const f = "${INPUT_TXT}";\n`,
    );
    expect(msgs).toEqual([]);
  });

  it("does not flag ordinary words", async () => {
    const msgs = await lint(
      "apps/live/app/routes/ok.ts",
      `export const a = "auditor";\nexport const b = "data/derived-notes";\nexport const c = "input-txt";\n`,
    );
    expect(msgs).toEqual([]);
  });
});

describe("forbidden literals for the Sofer folder and the replaced Whisper transcripts (guard's transcripts.ts only)", () => {
  it("fails an apps/ file naming the Sofer folder", async () => {
    const msgs = await lint("apps/quiet/src/lib/leak.ts", `export const p = "${SOFER_PATH}/ledger.json";\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("fails the transcript gate naming the Whisper folder or the raw Sofer responses", async () => {
    for (const lit of [TRANSCRIPTS_WHISPER, SOFER_RAW]) {
      const msgs = await lint("packages/corpus/src/transcript-gate.ts", `export const p = "${lit}";\n`);
      expect(ruleIds(msgs)).toContain("no-restricted-syntax");
    }
  });

  it("fails other guard files, which may still name the transcripts path", async () => {
    const msgs = await lint("packages/corpus-guard/src/cli.ts", `export const p = "${TRANSCRIPTS_WHISPER}";\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
    const tr = await lint("packages/corpus-guard/src/cli.ts", `export const p = "${TRANSCRIPTS_PATH}";\n`);
    expect(tr).toEqual([]);
  });

  it("fails a corpus package test, which is exempt only from the raw-folder rule", async () => {
    const msgs = await lint("packages/corpus/test/layer/x.test.ts", `export const p = "${SOFER_PATH}";\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("allows them in packages/corpus-guard/src/transcripts.ts", async () => {
    const msgs = await lint(
      "packages/corpus-guard/src/transcripts.ts",
      `export const a = "${SOFER_PATH}";\nexport const b = ["${TRANSCRIPTS_WHISPER}", "${SOFER_RAW}"];\nexport const c = "${TRANSCRIPTS_PATH}";\n`,
    );
    expect(msgs).toEqual([]);
  });
});

describe("forbidden literals for the corpus data's raw folder (guard only, corpus-wave-plan §3.4)", () => {
  it("fails an apps/ file naming the corpus data's raw folder", async () => {
    const msgs = await lint("apps/quiet/src/lib/leak.ts", `export const p = "data/derived/${CORPUS_RAW}/people.json";\n`);
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
    expect(msgs.some((m) => m.message.includes("packages/corpus-guard"))).toBe(true);
  });

  it("fails a template literal naming the ASR variant dump in Live app code", async () => {
    const msgs = await lint("apps/live/app/data/leak.ts", "export const f = (d: string) => `${d}/raw/" + ASR_VARIANTS + ".json`;\n");
    expect(ruleIds(msgs)).toContain("no-restricted-syntax");
  });

  it("fails it in site packages and workers, including the corpus build code", async () => {
    for (const file of ["packages/search-core/src/leak.ts", "packages/corpus/src/layer/leak.ts", "workers/api/src/leak.ts"]) {
      const msgs = await lint(file, `export const p = "${CORPUS_RAW}/${ASR_VARIANTS}.json";\n`);
      expect(ruleIds(msgs), file).toContain("no-restricted-syntax");
    }
  });

  it("is not exempt in the transcript gate, which still may name the transcripts path", async () => {
    const raw = await lint("packages/corpus/src/transcript-gate.ts", `export const p = "${CORPUS_RAW}";\n`);
    expect(ruleIds(raw)).toContain("no-restricted-syntax");
    const tr = await lint("packages/corpus/src/transcript-gate.ts", `export const p = "${TRANSCRIPTS_PATH}";\n`);
    expect(tr).toEqual([]);
  });

  it("allows it in packages/corpus-guard", async () => {
    const msgs = await lint(
      "packages/corpus-guard/src/aliases.ts",
      `export const p = "data/derived/${CORPUS_RAW}/${ASR_VARIANTS}.json";\nexport const t = "${TRANSCRIPTS_PATH}";\n`,
    );
    expect(msgs).toEqual([]);
  });

  it("allows it in the corpus package's tests (which prove the reader refuses it), where the transcript literal still fails", async () => {
    const ok = await lint("packages/corpus/test/layer/x.test.ts", `export const p = "${CORPUS_RAW}/${ASR_VARIANTS}.json";\n`);
    expect(ok).toEqual([]);
    const tr = await lint("packages/corpus/test/layer/x.test.ts", `export const p = "${TRANSCRIPTS_PATH}";\n`);
    expect(ruleIds(tr)).toContain("no-restricted-syntax");
  });

  it("does not flag ordinary words", async () => {
    const msgs = await lint("apps/live/app/routes/ok.ts", `export const a = "corpus/rawness";\nexport const b = "asr";\nexport const c = "variants";\n`);
    expect(msgs).toEqual([]);
  });
});

describe("site:lint CLI path", () => {
  const eslintBin = resolve(repoRoot, "node_modules/eslint/bin/eslint.js");
  const run = (stdinFilename: string, code: string) =>
    spawnSync(
      process.execPath,
      [eslintBin, "--config", resolve(configDir, "eslint.config.js"), "--stdin", "--stdin-filename", stdinFilename],
      { cwd: repoRoot, input: code, encoding: "utf8" },
    );

  it("exits non-zero for an apps/ file importing data/ and naming the transcripts path", () => {
    const res = run(
      "apps/quiet/src/pages/leak.ts",
      `import ingest from "../../../../data/derived/ingest.json";\nexport const p = "${TRANSCRIPTS_PATH}";\nexport default ingest;\n`,
    );
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("no-restricted-imports");
    expect(res.stdout).toContain("no-restricted-syntax");
  });

  it("exits non-zero for an apps/ file naming the corpus data's raw folder", () => {
    const res = run("apps/live/app/routes/leak.ts", `export const p = "data/derived/${CORPUS_RAW}/x.json";\n`);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("no-restricted-syntax");
  });

  it("exits zero for a clean apps/ file", () => {
    const res = run("apps/live/app/routes/ok.ts", `export const ok = 1;\n`);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
  });
});
