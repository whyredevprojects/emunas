/**
 * The shiur page's resume store, as "this week"'s player writes it (scripts/week-player.ts). One
 * localStorage key, `RESUME_KEY`: `{ "<shiur id>": <global seconds> }`, oldest first, the newest
 * `RESUME_MAX`; a position inside the first or last `RESUME_MARGIN` seconds is not kept. The shiur
 * page reads it to offer "Continue from …".
 *
 * MIRROR: this is the format of `scripts/continue.ts` (`RESUME_KEY`, `parseResume`,
 * `withPosition`) on the branch that adds the shiur page's resume; once that is merged, this file
 * goes and the player imports them from there.
 */

export const RESUME_KEY = "emunas:resume";
export const RESUME_MAX = 50;
export const RESUME_MARGIN = 30;
/** How often a playing position is written, in ms. */
export const RESUME_SAVE_MS = 10_000;

export type ResumeMap = Record<string, number>;

/** Parses the stored map; anything malformed reads as empty. */
export function parseResume(raw: string | null): ResumeMap {
  if (raw === null) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const out: ResumeMap = {};
    for (const [k, s] of Object.entries(v)) if (typeof s === "number" && Number.isFinite(s) && s > 0) out[k] = s;
    return out;
  } catch {
    return {};
  }
}

/**
 * The map with `id` at `g` seconds (moved to the newest place), or without `id` when `g` is null
 * or within the margins of `total` (0 when unknown); trimmed to the newest `RESUME_MAX`.
 */
export function withPosition(map: ResumeMap, id: string, g: number | null, total: number): ResumeMap {
  const rest = Object.entries(map).filter(([k]) => k !== id);
  const keep = g !== null && g >= RESUME_MARGIN && (!(total > 0) || g <= total - RESUME_MARGIN);
  if (keep) rest.push([id, Math.floor(g)]);
  return Object.fromEntries(rest.slice(-RESUME_MAX));
}
