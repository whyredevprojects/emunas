/**
 * "This week" for the sites' front pages (Library's title page, the home page): which occasions a
 * civil day shows, the build day, and the window of days a static page carries so that a small
 * script (`./week-client.ts`) can show the visitor's own day.
 *
 * Pure and table-free: every function takes the `Calendar` to read (the sites pass `calendar` of
 * `@emunas/calendar`), and it is its own entry (`@emunas/calendar/week`), so neither this module
 * nor the runtime entry grows the other's bundle. The occasions come in structurally (the corpus
 * `occasions.json` fits), so the package needs nothing of `@emunas/corpus`. What each site makes
 * of a day (labels, links, titles, cards) stays in the site.
 */
import { UI_DIR, hebrewNumeral, hebrewYearParts, type UiLang } from "@emunas/i18n";
import { LONG_WINDOW_DAYS, OCCASION_LOOKAHEAD_DAYS, type Calendar, type OccasionHit } from "./calendar.ts";

// ------------------------------------------------------------------ the build day

/** The time zone whose civil day is the build date (the listeners are mostly in New York). */
export const BUILD_TIME_ZONE = "America/New_York";

const buildDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUILD_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The build date: `EMUNAS_BUILD_DATE` (YYYY-MM-DD) when set, else today in {@link BUILD_TIME_ZONE}. */
export function buildDate(env: Readonly<Record<string, string | undefined>> = {}, now: Date = new Date()): string {
  const fixed = env["EMUNAS_BUILD_DATE"];
  if (fixed && /^\d{4}-\d{2}-\d{2}$/.test(fixed)) return fixed;
  const parts = buildDayFormat.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** `YYYY-MM-DD` plus `days` civil days. */
export function addIsoDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ the occasions of a day

/** A parsha as the week reads it (the corpus `ParshaOccasion` fits). */
export interface WeekParshaSource<R> {
  readonly key: string;
  readonly shiurim: readonly R[];
}

/** A zman as the week reads it (the corpus `ZmanOccasion` fits). */
export interface WeekZmanSource<R> {
  readonly key: string;
  /** All shiurim, including those under a sub-heading. */
  readonly count: number;
  readonly shiurim: readonly R[];
  readonly subs: readonly { readonly shiurim: readonly R[] }[];
}

export interface WeekSource<P, Z> {
  readonly parshiyos: readonly P[];
  readonly zmanim: readonly Z[];
}

/** A shiur reference of a parsha or zman source. */
export type ParshaRef<P extends WeekParshaSource<unknown>> = P["shiurim"][number];
export type ZmanRef<Z extends WeekZmanSource<unknown>> = Z["shiurim"][number] | Z["subs"][number]["shiurim"][number];

/** How a zman is shown on a day: in progress, starting within the lookahead, or the next one after a gap. */
export type WeekWhen = "now" | "soon" | "next";

export interface WeekParsha<P extends WeekParshaSource<unknown>> {
  readonly occasion: P;
  /** Its own shiurim, else (a combined parsha without its own) those of its two parts. Never empty. */
  readonly refs: readonly ParshaRef<P>[];
}

export interface WeekZman<Z extends WeekZmanSource<unknown>> {
  readonly occasion: Z;
  /** The zman's shiurim and then those under its sub-headings. */
  readonly refs: readonly ZmanRef<Z>[];
  readonly hit: OccasionHit;
  readonly when: WeekWhen;
}

export interface WeekSeason<Z> {
  readonly occasion: Z;
  readonly hit: OccasionHit;
}

export interface WeekOccasions<P extends WeekParshaSource<unknown>, Z extends WeekZmanSource<unknown>> {
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** The parsha of the week, when it has shiurim. */
  readonly parsha: WeekParsha<P> | null;
  /**
   * The zmanim with shiurim, by the rule both sites share (`currentAndUpcoming`): every short one
   * in progress, every one starting within {@link OCCASION_LOOKAHEAD_DAYS} days, and when there is
   * none the next one however far ahead. Long windows take these places only when nothing else would.
   */
  readonly zmanim: readonly WeekZman<Z>[];
  /** Long windows in progress or starting soon, shown compactly; empty when they are the zmanim. */
  readonly seasons: readonly WeekSeason<Z>[];
}

/** The parsha of the week and the zmanim now and coming that have shiurim (diaspora schedule). */
export function weekOccasions<P extends WeekParshaSource<unknown>, Z extends WeekZmanSource<unknown>>(
  source: WeekSource<P, Z>,
  date: string,
  cal: Calendar,
): WeekOccasions<P, Z> {
  let parsha: WeekParsha<P> | null = null;
  const week = cal.thisWeek(date, { lookaheadDays: OCCASION_LOOKAHEAD_DAYS });
  if (week?.parshaKey) {
    const byKey = new Map(source.parshiyos.map((p) => [p.key, p]));
    // A combined parsha: its own shiurim, else those of its parts.
    const main = byKey.get(week.parshaKey);
    const refs: readonly ParshaRef<P>[] = main?.shiurim.length
      ? main.shiurim
      : week.parshaKeys.slice(1).flatMap((k): readonly ParshaRef<P>[] => byKey.get(k)?.shiurim ?? []);
    // only a parsha with shiurim is shown, as with the zmanim
    if (main && refs.length > 0) parsha = { occasion: main, refs };
  }

  const zmanim: WeekZman<Z>[] = [];
  let seasons: WeekSeason<Z>[] = [];
  const byKey = new Map(source.zmanim.map((z) => [z.key, z]));
  const cu = cal.currentAndUpcoming(date, {
    lookaheadDays: OCCASION_LOOKAHEAD_DAYS,
    longWindowDays: LONG_WINDOW_DAYS,
    has: (k) => (byKey.get(k)?.count ?? 0) > 0,
  });
  if (cu) {
    const zman = (hit: OccasionHit, when: WeekWhen): WeekZman<Z> => {
      const z = byKey.get(hit.key)!;
      const refs: ZmanRef<Z>[] = [...z.shiurim, ...z.subs.flatMap((s): readonly ZmanRef<Z>[] => s.shiurim)];
      return { occasion: z, refs, hit, when };
    };
    for (const h of cu.current) zmanim.push(zman(h, "now"));
    for (const h of cu.upcoming) zmanim.push(zman(h, "soon"));
    if (cu.next) zmanim.push(zman(cu.next, "next"));
    if (zmanim.length === 0) {
      // nothing short in progress, coming or ahead: the long windows take the places
      for (const h of cu.long) zmanim.push(zman(h, h.active ? "now" : "soon"));
    } else {
      seasons = cu.long.map((hit) => ({ occasion: byKey.get(hit.key)!, hit }));
    }
  }
  return { date, parsha, zmanim, seasons };
}

/** An occasion's name in a language: the corpus occasions carry one in every UI language. */
export function occasionLabel<L extends string>(occasion: Readonly<Record<L, string>>, lang: L): string {
  return occasion[lang];
}

// ------------------------------------------------------------------ block keys

/**
 * One block of "this week". A zman is keyed by its window and how it is shown (on now, coming, next
 * after a gap), so a block's text never depends on the day it is shown on; a long window shown as a
 * link is a `season`, keyed the same way (on now, or coming from its first day).
 */
export type WeekBlockKey = `parsha:${string}` | `zman:${string}:${string}:${WeekWhen}` | `season:${string}:${string}:${"now" | "soon"}`;

export function parshaBlockKey(key: string): WeekBlockKey {
  return `parsha:${key}`;
}

export function zmanBlockKey(key: string, start: string, when: WeekWhen): WeekBlockKey {
  return `zman:${key}:${start}:${when}`;
}

export function seasonBlockKey(key: string, start: string, active: boolean): WeekBlockKey {
  return `season:${key}:${start}:${active ? "now" : "soon"}`;
}

// ------------------------------------------------------------------ the window of days

/**
 * The days around the build day a page carries, so a small script can show the visitor's own day:
 * one behind (visitors west of New York before their midnight) and three ahead, which covers the
 * two days between scheduled rebuilds with a day to spare.
 */
export const WEEK_DAYS_BEFORE = 1;
export const WEEK_DAYS_AFTER = 3;

/** What a site shows on one day: its own day details, and its blocks and season links by key. */
export interface WeekDayParts<E, B, S> {
  readonly info: E;
  readonly blocks: readonly (readonly [WeekBlockKey, B])[];
  readonly seasons: readonly (readonly [WeekBlockKey, S])[];
}

export interface WeekWindowDay {
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** In order; empty when there is nothing to show. */
  readonly blocks: readonly WeekBlockKey[];
  readonly seasons: readonly WeekBlockKey[];
}

export interface WeekWindow<E, B, S> {
  /** The build day: what the page shows without script. */
  readonly today: E & WeekWindowDay;
  /** {@link WEEK_DAYS_BEFORE} days before the build day to {@link WEEK_DAYS_AFTER} after it, in order. */
  readonly days: readonly (E & WeekWindowDay)[];
  /** Every block a day in the window refers to, once each (the first day's rendering of it). */
  readonly blocks: ReadonlyMap<WeekBlockKey, B>;
  /** Every season link a day in the window refers to, once each. */
  readonly seasons: ReadonlyMap<WeekBlockKey, S>;
}

/** Every day of the window around `date`, with each block and season once. */
export function weekWindow<E, B, S>(date: string, day: (date: string) => WeekDayParts<E, B, S>): WeekWindow<E, B, S> {
  const blocks = new Map<WeekBlockKey, B>();
  const seasons = new Map<WeekBlockKey, S>();
  const days: (E & WeekWindowDay)[] = [];
  for (let i = -WEEK_DAYS_BEFORE; i <= WEEK_DAYS_AFTER; i++) {
    const d = addIsoDays(date, i);
    const parts = day(d);
    for (const [k, b] of parts.blocks) if (!blocks.has(k)) blocks.set(k, b);
    for (const [k, s] of parts.seasons) if (!seasons.has(k)) seasons.set(k, s);
    days.push({ ...parts.info, date: d, blocks: parts.blocks.map(([k]) => k), seasons: parts.seasons.map(([k]) => k) });
  }
  return { today: days[WEEK_DAYS_BEFORE]!, days, blocks, seasons };
}

// ------------------------------------------------------------------ Hebrew dates in a language

/** A Hebrew day and month in the language's script, apart, so a message can join them (`בכ"ה בכסלו`). */
export interface HebrewDayParts {
  /** `25` / `כ"ה` */
  readonly day: string;
  /** `Kislev` / `כסלו` */
  readonly month: string;
}

/** Languages written left to right (English) get the transliterated month and Arabic digits; the others Hebrew. */
const latin = (lang: UiLang) => UI_DIR[lang] === "ltr";

/** The Hebrew day and month of `date` in `lang`, or null past the table. */
export function hebrewDayParts(cal: Calendar, date: string, lang: UiLang): HebrewDayParts | null {
  const h = cal.hebrewDate(date);
  if (!h) return null;
  return latin(lang) ? { day: String(h.day), month: h.monthName } : { day: hebrewNumeral(h.day), month: h.monthNameHe };
}

/** The Hebrew date of `date` in `lang` (`5 Kislev 5787` / `ה' כסלו תשפ"ז`), or null past the table. */
export function hebrewDateLabel(cal: Calendar, date: string, lang: UiLang): string | null {
  const h = cal.hebrewDate(date);
  const parts = hebrewDayParts(cal, date, lang);
  if (!h || !parts) return null;
  const year = latin(lang) ? String(h.year) : (hebrewYearParts(h.year)?.hebrew ?? String(h.year));
  return `${parts.day} ${parts.month} ${year}`;
}

/**
 * The day a zman that has not begun starts, for "on/from {day} {month}", in `lang`; null when its
 * name already says the day (`ט"ו בשבט`, `Yud-Tes Kislev`, a month), so the two never repeat, or
 * past the table.
 */
export function zmanStartDay(cal: Calendar, start: string, lang: UiLang, label: string): HebrewDayParts | null {
  const parts = hebrewDayParts(cal, start, lang);
  return parts && !label.includes(parts.month) ? parts : null;
}
