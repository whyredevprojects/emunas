/**
 * Build-time side of the read-along view on Library (docs/sites/transcript-view-design.md §2
 * "Library placement", §5). Node only: used in page frontmatter and `getStaticPaths`, never shipped.
 *
 * Which recordings have text comes from `readPublishedTranscripts` (the gate's site-side re-check:
 * the flag, the eligibility entry and the identity version), never from `data/`. With the flag off
 * the map is empty, so no page gets the disclosure and the endpoint has no paths.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { UI_DIR, isUiLang, type UiLang } from "@emunas/i18n";
import type { PublicShiur } from "@emunas/corpus/public";
import { SITE_POLICY_ENV, readPublishedTranscripts } from "@emunas/corpus/transcript-gate";
import type { PublicTranscriptFile } from "@emunas/corpus/transcript-view";

/** Where Library serves a recording's file: `/transcript/<recordingId>.json` (§7 "Contract"). */
export const TRANSCRIPT_FILE_DIR = "/transcript/";

/** The Analyze tab id the link opens (`?tab=transcript`, §2 "Analyze placement"). */
export const ANALYZE_TRANSCRIPT_TAB = "transcript";

const cache = new Map<string, ReadonlyMap<string, PublicTranscriptFile>>();

const ELIGIBILITY = join("site-policy", "transcript-eligibility.json");

/**
 * The eligibility file the re-check reads: `$EMUNAS_SITE_POLICY_DIR`'s, else the first
 * `site-policy/transcript-eligibility.json` walking up from the working directory (`astro build`
 * runs in `apps/quiet`). The gate's own default is resolved from its module's location, which is
 * wrong once Vite has bundled it into Astro's prerender chunks, so it is never relied on here.
 */
export function eligibilityFile(env: Readonly<Record<string, string | undefined>> = process.env, from = process.cwd()): string | undefined {
  const policyDir = env[SITE_POLICY_ENV]?.trim();
  if (policyDir) return join(policyDir, "transcript-eligibility.json");
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, ELIGIBILITY))) return join(dir, ELIGIBILITY);
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

/** The files that may ship, keyed by recording id; read once per corpus directory. */
export function publishedTranscripts(corpusDir: string): ReadonlyMap<string, PublicTranscriptFile> {
  let hit = cache.get(corpusDir);
  if (!hit) {
    const file = eligibilityFile();
    hit = readPublishedTranscripts(corpusDir, file ? { eligibilityFile: file } : {}) as ReadonlyMap<string, PublicTranscriptFile>;
    cache.set(corpusDir, hit);
  }
  return hit;
}

/** One recording of the shiur as the view needs it. */
export interface TranscriptPart {
  /** 1-based part number in playback order. */
  n: number;
  id: string;
  /** Shiur-global seconds at which the recording starts. */
  offset: number;
  /** Whether this recording has a file. */
  has: boolean;
  /** Language and direction of the text block: the file's `lang`, else the shiur's. */
  lang: UiLang;
  dir: "ltr" | "rtl";
}

export interface TranscriptView {
  parts: TranscriptPart[];
  /** "high-asr" when any part is unchecked machine text: the note then says so. */
  quality: PublicTranscriptFile["quality"];
}

function textLang(file: PublicTranscriptFile | undefined, shiurLang: UiLang): UiLang {
  const primary = file?.lang?.toLowerCase().split(/[-_]/)[0];
  return primary !== undefined && isUiLang(primary) ? primary : shiurLang;
}

/**
 * The parts of a shiur for the view, or null when no recording has a file (then the page shows
 * nothing at all: no disclosure, no link).
 */
export function eligibleParts(
  shiur: Pick<PublicShiur, "lang" | "recordings">,
  published: ReadonlyMap<string, PublicTranscriptFile>,
): TranscriptView | null {
  const recordings = [...shiur.recordings].sort((a, b) => a.order - b.order);
  const parts = recordings.map((r, i): TranscriptPart => {
    const file = published.get(r.id);
    const lang = textLang(file, shiur.lang);
    return { n: i + 1, id: r.id, offset: r.offset, has: file !== undefined, lang, dir: UI_DIR[lang] };
  });
  const files = parts.filter((p) => p.has).map((p) => published.get(p.id)!);
  if (files.length === 0) return null;
  return { parts, quality: files.some((f) => f.quality === "high-asr") ? "high-asr" : "reviewed" };
}

/** The Analyze shiur URL opened on the Transcript tab (`…/s/<id>?tab=transcript`), keeping any query it has. */
export function analyzeTranscriptHref(liveShiurHref: string): string {
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(liveShiurHref);
  const u = new URL(liveShiurHref, "http://relative.invalid");
  u.searchParams.set("tab", ANALYZE_TRANSCRIPT_TAB);
  return absolute ? u.href : `${u.pathname}${u.search}${u.hash}`;
}
