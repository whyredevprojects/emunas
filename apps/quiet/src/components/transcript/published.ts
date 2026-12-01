/**
 * Build-time side of the read-along view on Library (docs/sites/transcript-view-design.md §2
 * "Library placement", §5). Node only: used in page frontmatter and `getStaticPaths`, never shipped.
 *
 * Which recordings have text comes from `readPublishedTranscripts` (the gate's site-side re-check:
 * the flag, the eligibility entry and the identity version), never from `data/`. The gate finds the
 * eligibility file itself (`$EMUNAS_SITE_POLICY_DIR`, else the repo's, found from the working
 * directory), so it is right inside Astro's bundled prerender chunks too. With the flag off
 * the map is empty, so no page gets the disclosure and the endpoint has no paths.
 */
import { UI_DIR, isUiLang, type UiLang } from "@emunas/i18n";
import type { PublicShiur } from "@emunas/corpus/public";
import { readPublishedTranscripts } from "@emunas/corpus/transcript-gate";
import type { PublicTranscriptFile } from "@emunas/corpus/transcript-view";

/** Where Library serves a recording's file: `/transcript/<recordingId>.json` (§7 "Contract"). */
export const TRANSCRIPT_FILE_DIR = "/transcript/";

/** The Analyze tab id the link opens (`?tab=transcript`, §2 "Analyze placement"). */
export const ANALYZE_TRANSCRIPT_TAB = "transcript";

const cache = new Map<string, ReadonlyMap<string, PublicTranscriptFile>>();

/** The files that may ship, keyed by recording id; read once per corpus directory. */
export function publishedTranscripts(corpusDir: string): ReadonlyMap<string, PublicTranscriptFile> {
  let hit = cache.get(corpusDir);
  if (!hit) {
    hit = readPublishedTranscripts(corpusDir) as ReadonlyMap<string, PublicTranscriptFile>;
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
