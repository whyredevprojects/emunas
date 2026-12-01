/**
 * Build-time feature flags of the Live app (tech-live §3.5; integration-plan §0.3, C17; W5.2).
 *
 * TRANSCRIPT_VIEW — the Transcript tab of the listening room. Designed, OFF.
 * A compile-time constant: `vite.config.ts` defines `__EMUNAS_TRANSCRIPT_VIEW__` as the literal `true`
 * only when the build runs with EMUNAS_TRANSCRIPT_VIEW=on, and `false` otherwise. Every use of the
 * transcript feature is written as `TRANSCRIPT_VIEW && …` / `if (TRANSCRIPT_VIEW)`, so with the
 * default the bundler folds the condition and drops `app/features/transcript/**` from the client
 * bundle entirely (asserted by `features/transcript/bundle.test.ts` and the e2e bundle grep).
 * Outside a Vite build (unit tests) the define is absent and the flag is false.
 *
 * The room reaches the feature through one seam, `features/transcript/panel.ts`. With the flag off,
 * `transcriptViewPlugin` replaces that module with `export const transcriptPanel = null`, so no module
 * of the feature (code, strings or stylesheet) is even part of the client module graph.
 *
 * Even with the flag on, the Transcript tab appears only for a shiur whose file marks a recording as having
 * text: the data build stamps `recordings[].transcript.eligible` for exactly the recordings whose
 * public file `/data/transcript/<recordingId>.json` it wrote, which needs an approved entry in
 * `site-policy/transcript-eligibility.json` matching the current transcript (the transcript gate).
 */
import type { Plugin } from "vite";

declare const __EMUNAS_TRANSCRIPT_VIEW__: boolean | undefined;

export const TRANSCRIPT_VIEW: boolean =
  typeof __EMUNAS_TRANSCRIPT_VIEW__ === "boolean" ? __EMUNAS_TRANSCRIPT_VIEW__ : false;

/** The `define` entry for vite.config.ts (kept here so the name and the rule live in one place). */
export function transcriptViewDefine(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return { __EMUNAS_TRANSCRIPT_VIEW__: JSON.stringify(env["EMUNAS_TRANSCRIPT_VIEW"] === "on") };
}

/** The feature's one entry module, as the bundler names it. */
export const TRANSCRIPT_PANEL_MODULE = /[\\/]app[\\/]features[\\/]transcript[\\/]panel\.ts$/;

/**
 * Vite plugin for vite.config.ts: with the flag off it loads the seam module as a stub, so the
 * feature is not in the module graph at all. With the flag on it does nothing.
 */
export function transcriptViewPlugin(env: Readonly<Record<string, string | undefined>>): Plugin {
  const on = env["EMUNAS_TRANSCRIPT_VIEW"] === "on";
  return {
    name: "emunas-transcript-view",
    enforce: "pre",
    load(id) {
      if (on || !TRANSCRIPT_PANEL_MODULE.test(id.split("?")[0]!)) return null;
      return "export const transcriptPanel = null;\n";
    },
  };
}
