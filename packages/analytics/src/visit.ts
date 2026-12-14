/**
 * Unique-visitor flags without an identifier (owner decision, 2026-12-11). Pure and browser-safe.
 *
 * The browser keeps one `localStorage` value per site, `VISIT_KEY` = the UTC date (`YYYY-MM-DD`) of
 * its last counted visit. On each counted pageview the site compares it with today and sends only
 * the result: three booleans (new UTC day, new ISO week, new UTC month) and a bucket of days since
 * the last visit. The stored date itself never leaves the browser, and nothing identifies it.
 *
 * Behaviour:
 * - Nothing stored, or a value that is not a real `YYYY-MM-DD` date: a first visit (all flags true,
 *   `since` "first").
 * - A stored date after today (clock skew): treated as today (all flags false, `since` "today").
 * - Storage missing, blocked or throwing (private modes, quota, disabled): `recordVisit` returns
 *   null and the site sends no visit row at all, so such a browser is never counted as unique.
 * - `recordVisit` is only called after `statsAllowed` (./client.ts `startPageviews`), so with an
 *   opt-out, Do Not Track, GPC, a bot or a test build nothing is read or written. Opting out or back
 *   in removes the key (`setOptOut`, `clearOptOut`).
 */
import { VISIT_KEY, type PropsOf, type SinceBucket } from "./events.ts";

export interface VisitFlags {
  /** First counted visit in this UTC day. */
  readonly day: boolean;
  /** First counted visit in this ISO week (Monday to Sunday, UTC). */
  readonly week: boolean;
  /** First counted visit in this UTC calendar month. */
  readonly month: boolean;
  /** UTC calendar days since the last counted visit. */
  readonly since: SinceBucket;
}

/** The parts of `Storage` used here. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` of `now` in UTC. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Days since 1970-01-01 of a valid `YYYY-MM-DD`, else null. */
function dayNumber(value: string): number | null {
  const m = DATE_RE.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t / DAY_MS;
}

/** Day number of the Monday that starts the ISO week of day `n`. */
const mondayOf = (n: number): number => n - ((new Date(n * DAY_MS).getUTCDay() + 6) % 7);
const monthOf = (n: number): number => {
  const d = new Date(n * DAY_MS);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

function sinceBucket(days: number): SinceBucket {
  if (days <= 0) return "today";
  if (days === 1) return "1d";
  if (days <= 7) return "2-7d";
  if (days <= 30) return "8-30d";
  return "31d+";
}

const FIRST: VisitFlags = { day: true, week: true, month: true, since: "first" };

/** The flags for a visit at `now`, given the stored last-visit date (see module doc). */
export function visitFlags(last: string | null, now: Date): VisitFlags {
  const today = Math.floor(now.getTime() / DAY_MS);
  if (!Number.isFinite(today)) throw new Error("@emunas/analytics: invalid date");
  const prev = last === null ? null : dayNumber(last.trim());
  if (prev === null) return FIRST;
  if (prev >= today) return { day: false, week: false, month: false, since: "today" };
  return {
    day: true,
    week: mondayOf(prev) !== mondayOf(today),
    month: monthOf(prev) !== monthOf(today),
    since: sinceBucket(today - prev),
  };
}

/**
 * Reads the last-visit date, stores today's and returns the flags; null (send nothing) when storage
 * is missing or throws. Call it only when `statsAllowed` is true.
 */
export function recordVisit(storage: StorageLike | null | undefined, now: Date): VisitFlags | null {
  if (storage === null || storage === undefined) return null;
  try {
    const flags = visitFlags(storage.getItem(VISIT_KEY), now);
    storage.setItem(VISIT_KEY, utcDay(now));
    return flags;
  } catch {
    return null;
  }
}

/** Removes the stored date; never throws. */
export function forgetVisit(storage: StorageLike | null | undefined): void {
  try {
    storage?.removeItem(VISIT_KEY);
  } catch {
    // storage blocked: nothing stored either
  }
}

/** The `visit` event props of a set of flags. */
export function visitProps(f: VisitFlags): PropsOf<"visit"> {
  return { d: f.day, w: f.week, m: f.month, since: f.since };
}
