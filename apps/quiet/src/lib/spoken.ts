/**
 * The spoken-language preference (concept-quiet §8, tech-quiet §7.1). Shiurim are spoken in
 * Yiddish or English; a reader can prefer one. Two parts, both browser-safe and pure:
 *
 * - Build time: which languages a list holds (`langsOf`, the `data-langs` of a filterable list,
 *   whose rows carry `data-lang`) and the order of the few titles "this week" shows
 *   (`weekRowIds`: in the English edition English shiurim first, else the order given).
 * - In the browser: the one stored choice (`SPOKEN_PREF_KEY`, values of `AUDIO_FILTERS`, the same
 *   set as Analyze's audio filter). The choice only filters, by CSS on `:root[data-lang-pref]`;
 *   nothing is reordered after the page is built.
 */
import type { AudioLang } from "@emunas/i18n";
import type { Ed } from "./edition.ts";

/**
 * "both" (the default: no filter) or one spoken language: the values of `AUDIO_FILTERS` in
 * `@emunas/analytics` (a test checks they match), kept here so the page script imports no schema.
 */
export type SpokenPref = "both" | AudioLang;

/** The default: every shiur, whatever its language. */
export const DEFAULT_SPOKEN_PREF: SpokenPref = "both";

/**
 * `localStorage` key of the reader's one choice on this site. Values: `"both"` | a spoken language.
 * Read and write it inside try/catch; only a click on the control writes it.
 */
export const SPOKEN_PREF_KEY = "emunas.spokenLang";

/**
 * The control's options in order: All, then the spoken languages, Yiddish (most of the shiurim)
 * before English. A test checks it covers `SOURCE_LANGS`.
 */
export const SPOKEN_PREFS: readonly SpokenPref[] = [DEFAULT_SPOKEN_PREF, "yi", "en"];

/** Narrows a stored value: a known choice stays, anything else (missing, garbage) is the default. */
export function parseSpokenPref(value: unknown): SpokenPref {
  return SPOKEN_PREFS.find((p) => p === value) ?? DEFAULT_SPOKEN_PREF;
}

/** The `data-langs` of a list: the spoken languages of its rows, sorted, space-separated ("en yi"). */
export function langsOf(rows: readonly { readonly lang: AudioLang }[]): string {
  return [...new Set(rows.map((r) => r.lang))].sort().join(" ");
}

/** True when the rows are spoken in more than one language: only then does a page offer the control. */
export function mixesLangs(rows: readonly { readonly lang: AudioLang }[]): boolean {
  return langsOf(rows).includes(" ");
}

/** The spoken language an edition puts first where a list's order allows it, or null for none. */
export function preferredLang(ed: Ed): AudioLang | null {
  return ed === "en" ? "en" : null;
}

/**
 * The shiurim a "this week" block carries, from the occasion's list (by year): up to `limit` in
 * each spoken language, so the filter always has titles to show. In the English edition the
 * English ones come first; otherwise the order given. The first `limit` are shown unfiltered.
 */
export function weekRowIds(refs: readonly { readonly id: string; readonly lang: string }[], ed: Ed, limit: number): string[] {
  const per = new Map<string, number>();
  const kept = refs.filter((r) => {
    const n = per.get(r.lang) ?? 0;
    per.set(r.lang, n + 1);
    return n < limit;
  });
  const first = preferredLang(ed);
  if (first === null) return kept.map((r) => r.id);
  return [...kept.filter((r) => r.lang === first), ...kept.filter((r) => r.lang !== first)].map((r) => r.id);
}
