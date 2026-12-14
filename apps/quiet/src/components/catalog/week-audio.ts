/**
 * The recording each title of "this week" plays inline (concept-quiet §5.1, tech-quiet §7.2): the
 * shiur's first recording, from the public audio table (`.corpus/audio-table.json`, the one the
 * shiur pages use), when it can be played from the media host under the playability rule of
 * ../../lib/audio.ts. A title whose first recording cannot be played gets no button; its link to
 * the shiur page stays the way to listen. Pure, build time only.
 */
import { cleanedUrl, playableUrl } from "../../lib/audio.ts";
import type { CatalogCorpus } from "./corpus.ts";
import { indexRows, type ThisWeekWindow } from "./model.ts";

export interface WeekTrack {
  /** Recording id (`data-rec`, the id the listening statistics count). */
  readonly rec: string;
  /** The original recording on the media host (what plays by default). */
  readonly url: string;
  /** Its copy with the sound improved by AI, or null. */
  readonly cleaned: string | null;
  /** True when this recording is the whole shiur (one part), so its length is the shiur's. */
  readonly whole: boolean;
}

/** The first recording of one shiur, or null when the shiur has none that can be played. */
export function weekTrack(corpus: Pick<CatalogCorpus, "audio">, recordingIds: readonly string[]): WeekTrack | null {
  const rec = recordingIds[0];
  if (rec === undefined || !Object.hasOwn(corpus.audio, rec)) return null;
  const entry = corpus.audio[rec];
  if (!entry?.playable) return null;
  const r = { audioUrl: entry.url, cleanedUrl: entry.cleanedUrl };
  const url = playableUrl(r);
  return url === null ? null : { rec, url, cleaned: cleanedUrl(r), whole: recordingIds.length === 1 };
}

/** The track of every title the window carries (every day's blocks), by shiur id. */
export function weekTracks(corpus: CatalogCorpus, week: Pick<ThisWeekWindow, "blocks">): ReadonlyMap<string, WeekTrack> {
  const rows = indexRows(corpus);
  const out = new Map<string, WeekTrack>();
  for (const p of week.blocks.values()) {
    for (const r of p.rows) {
      if (out.has(r.id)) continue;
      const track = weekTrack(corpus, rows.get(r.id)?.recordingIds ?? []);
      if (track) out.set(r.id, track);
    }
  }
  return out;
}
