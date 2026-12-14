/**
 * "This week" on the home page: for the visitor's day, the parsha of the week and the zman in
 * progress or coming soon, with shiurim to play right there, at most three cards. The occasions of
 * a day, the build day and the window of days the page carries come from `@emunas/calendar/week`,
 * the same rule as the Library's "This week" (its catalog/model.ts); this module only picks the
 * shiurim and what a card shows.
 *
 * Which shiurim: the shiurim are spoken in Yiddish or English (`AudioLang`). The parsha gets one
 * card per spoken language the page plays (`shiurLangsFor`): the English page one English and one
 * Yiddish shiur, the Yiddish and Hebrew pages one Yiddish shiur. The zman now or soon gets one card,
 * in the first of those languages that has one. A zman that is only the next one after a gap
 * (weeks away) gets no card: it is a link line under the cards (`NextZman`, carried as the day's
 * "season" so the visitor-day swap moves it too). Within a language the pick is stable between
 * builds: a shiur with notes and a one-line summary first, then the latest year, then the id. Only
 * a shiur whose first recording plays from the media host.
 *
 * Reads only the public corpus contract (lib/corpus.ts). Pure: no I/O, so the tests run it as is.
 */
import { calendar as defaultCalendar, type Calendar } from "@emunas/calendar";
import {
  hebrewDateLabel,
  occasionLabel,
  parshaBlockKey,
  weekOccasions,
  weekWindow,
  zmanBlockKey,
  zmanStartDay,
  type HebrewDayParts,
  type WeekBlockKey,
  type WeekWhen,
  type WeekWindow,
} from "@emunas/calendar/week";
import type { OccasionShiurRef } from "@emunas/corpus/aggregate";
import type { IndexRow } from "@emunas/corpus/public";
import { SOURCE_LANGS, langFor, pickText, type AudioLang, type PickedText, type UiLang } from "@emunas/i18n";
import { livePaths, quietPaths, type Hosts } from "@emunas/links";
import type { HomeCorpus } from "./corpus.ts";

/** The spoken languages a page in `lang` plays: its own, when shiurim are spoken in it, and Yiddish. */
export function shiurLangsFor(lang: UiLang): readonly AudioLang[] {
  const own = (SOURCE_LANGS as readonly string[]).includes(lang) ? [lang as AudioLang] : [];
  return [...new Set<AudioLang>([...own, "yi"])];
}


export interface WeekCard {
  readonly id: string;
  /** Spoken language of the shiur. */
  readonly lang: AudioLang;
  /** The catalog title, and the `lang`/`dir` of its run on the page. */
  readonly title: string;
  readonly titleAttrs: { readonly lang: UiLang; readonly dir: "ltr" | "rtl" };
  /** The one-line summary in the page language, else its fallback (with the language shown). */
  readonly oneLiner: PickedText | null;
  /** Seconds of what the card plays: the first recording (all of the shiur when it has one). */
  readonly duration: number | null;
  /** Number of recordings; the card plays the first. */
  readonly parts: number;
  readonly recordingId: string;
  readonly audioUrl: string;
  /** The shiur's page in the page language's edition of each site. */
  readonly libraryHref: string;
  readonly analyzeHref: string;
}

export interface WeekBlock {
  readonly kind: "parsha" | "zman";
  readonly key: string;
  /** The occasion's name in the page language. */
  readonly label: string;
  /** The occasion in the Library's calendar. */
  readonly href: string;
  readonly when: Exclude<WeekWhen, "next">;
  /** A zman that has not begun yet: the Hebrew day it begins (unless its name says it), and whether it is one day long. */
  readonly startDay: HebrewDayParts | null;
  readonly oneDay: boolean;
  readonly cards: readonly WeekCard[];
}

/** The next zman after a gap: a link to it in the Library, not a card. */
export interface NextZman {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly startDay: HebrewDayParts | null;
}

export interface HomeWeekDay {
  /** The Hebrew date of the day in the page language, or null past the calendar table. */
  readonly hebrewDate: string | null;
}

export type HomeWeek = WeekWindow<HomeWeekDay, WeekBlock, NextZman>;

const isFull = (r: IndexRow) => r.status === "full" && r.oneLiner !== null;
const latest = (r: IndexRow) => (r.years.length > 0 ? Math.max(...r.years) : -Infinity);

/** The order shiurim are picked in (see the module comment). */
export function compareForPick(a: IndexRow, b: IndexRow): number {
  return Number(isFull(b)) - Number(isFull(a)) || latest(b) - latest(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function card(row: IndexRow, corpus: HomeCorpus, lang: UiLang, hosts: Hosts): WeekCard | null {
  const recordingId = row.recordingIds[0];
  const audio = recordingId === undefined ? undefined : corpus.audio[recordingId];
  if (recordingId === undefined || !audio?.playable) return null;
  const picked = row.status === "full" && row.oneLiner ? pickText(row.oneLiner, lang) : null;
  const { lang: tl, dir } = langFor(row.catalog.titleOriginal, row.lang, lang);
  return {
    id: row.id,
    lang: row.lang,
    title: row.catalog.titleOriginal,
    titleAttrs: { lang: tl, dir },
    oneLiner: picked && picked.text.trim() !== "" ? picked : null,
    duration: row.recordingIds.length === 1 ? row.duration : corpus.firstPartSeconds(row.id),
    parts: row.recordingIds.length,
    recordingId,
    audioUrl: audio.url,
    libraryHref: hosts.quiet + quietPaths().shiur(lang, row.id),
    analyzeHref: hosts.live + livePaths().shiur(lang, row.id),
  };
}

/** One card per spoken language in `langs` (by default those of the page), for the shiurim of one occasion. */
export function pickCards(
  refs: readonly OccasionShiurRef[],
  corpus: HomeCorpus,
  lang: UiLang,
  hosts: Hosts,
  langs: readonly AudioLang[] = shiurLangsFor(lang),
): WeekCard[] {
  const rows = new Map(corpus.index.shiurim.map((r) => [r.id, r]));
  const out: WeekCard[] = [];
  for (const l of langs) {
    const candidates = refs
      .filter((r) => r.lang === l)
      .map((r) => rows.get(r.id))
      .filter((r): r is IndexRow => r !== undefined)
      .sort(compareForPick);
    for (const r of candidates) {
      const c = card(r, corpus, lang, hosts);
      if (c) {
        out.push(c);
        break;
      }
    }
  }
  return out;
}

export interface HomeWeekDayParts {
  /** The parsha (a card per language), then the zman now or soon (one card). */
  readonly blocks: [WeekBlockKey, WeekBlock][];
  /** The next zman after a gap, as a link line; only when no zman is now or soon. */
  readonly next: [WeekBlockKey, NextZman][];
}

/** What one day shows (see the module comment). */
export function homeWeekDay(corpus: HomeCorpus, lang: UiLang, date: string, hosts: Hosts, cal: Calendar = defaultCalendar): HomeWeekDayParts {
  const week = weekOccasions(corpus.occasions, date, cal);
  const langs = shiurLangsFor(lang);
  const blocks: [WeekBlockKey, WeekBlock][] = [];
  if (week.parsha) {
    const p = week.parsha.occasion;
    const cards = pickCards(week.parsha.refs, corpus, lang, hosts);
    if (cards.length > 0) {
      blocks.push([
        parshaBlockKey(p.key),
        { kind: "parsha", key: p.key, label: occasionLabel(p, lang), href: hosts.quiet + quietPaths().parsha(lang, p.key), when: "now", startDay: null, oneDay: false, cards },
      ]);
    }
  }
  const next: [WeekBlockKey, NextZman][] = [];
  for (const z of week.zmanim) {
    const o = z.occasion;
    const label = occasionLabel(o, lang);
    const href = hosts.quiet + quietPaths().zman(lang, o.key);
    const startDay = z.hit.active ? null : zmanStartDay(cal, z.hit.start, lang, label);
    if (z.when === "next") {
      // `currentAndUpcoming` gives a next zman only when none is now or soon
      next.push([zmanBlockKey(o.key, z.hit.start, z.when), { key: o.key, label, href, startDay }]);
      break;
    }
    const card = langs.map((l) => pickCards(z.refs, corpus, lang, hosts, [l])[0]).find((c) => c !== undefined);
    if (!card) continue;
    blocks.push([zmanBlockKey(o.key, z.hit.start, z.when), { kind: "zman", key: o.key, label, href, when: z.when, startDay, oneDay: z.hit.length === 1, cards: [card] }]);
    break;
  }
  return { blocks, next };
}

/** "This week" for every day of the window around the build day `date`. */
export function homeWeek(corpus: HomeCorpus, lang: UiLang, date: string, hosts: Hosts, cal: Calendar = defaultCalendar): HomeWeek {
  return weekWindow(date, (d) => {
    const { blocks, next } = homeWeekDay(corpus, lang, d, hosts, cal);
    return { info: { hebrewDate: hebrewDateLabel(cal, d, lang) }, blocks, seasons: next };
  });
}
