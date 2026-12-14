/**
 * The resume store of the shiur page (scripts/continue.ts), apart so that "this week"'s player
 * (scripts/week-player.ts) writes and reads the same map without loading the shiur page's code.
 * One localStorage key; pure helpers only.
 */

/** The one localStorage key: `{ "<shiur id>": <global seconds> }`, oldest first. */
export const RESUME_KEY = "emunas:resume";
/** Shiurim remembered at most. */
export const RESUME_MAX = 50;
/** Seconds from the start and from the end within which no position is kept. */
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
 * or within the margins of `total`; trimmed to the newest {@link RESUME_MAX}.
 */
export function withPosition(map: ResumeMap, id: string, g: number | null, total: number): ResumeMap {
  const rest = Object.entries(map).filter(([k]) => k !== id);
  const keep = g !== null && g >= RESUME_MARGIN && (!(total > 0) || g <= total - RESUME_MARGIN);
  if (keep) rest.push([id, Math.floor(g)]);
  return Object.fromEntries(rest.slice(-RESUME_MAX));
}
