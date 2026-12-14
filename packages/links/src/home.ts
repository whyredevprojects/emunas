/**
 * The home site's paths (the landing site on the apex). Every home page exists once per interface
 * language (`UI_LANGS` of `@emunas/i18n`): the default language at the root (`/about/`), every other
 * one under its code (`/yi/about/`, `/he/about/`). There is no `/en/` prefix and no redirect.
 * Library and Analyze link the home Privacy page through `homePrivacyUrl`.
 */
import { UI_LANGS, isUiLang, type UiLang } from "@emunas/i18n";

/** The language served at the root, without a path prefix. `@emunas/i18n` names no default. */
export const HOME_DEFAULT_LANG = "en" as const satisfies UiLang;

/** The language-neutral path of the home Privacy page (with the analytics opt-out). */
export const HOME_PRIVACY_PAGE = "/privacy/";

/** Every prefixed language, in `UI_LANGS` order. */
const PREFIXED: readonly UiLang[] = UI_LANGS.filter((l) => l !== HOME_DEFAULT_LANG);
const PREFIX = new RegExp(`^/(${PREFIXED.join("|")})(?=/|$)`);

function assertRooted(path: string, fn: string): void {
  if (!path.startsWith("/") || /[?#]/.test(path)) {
    throw new TypeError(`@emunas/links: ${fn}: expected a bare root-relative path, got ${JSON.stringify(path)}`);
  }
}

/** The path of home page `page` (language-neutral, e.g. `/about/`) in `lang`: `/about/`, `/he/about/`. */
export function homePath(lang: UiLang, page: string): string {
  assertRooted(page, "homePath");
  return lang === HOME_DEFAULT_LANG ? page : `/${lang}${page}`;
}

/** The language of a home path: its prefix, or the default language. */
export function homeLangOf(path: string): UiLang {
  const m = PREFIX.exec(path);
  return m && isUiLang(m[1]) ? m[1] : HOME_DEFAULT_LANG;
}

/** The language-neutral page of a home path: `/he/about/` → `/about/`, `/he/` → `/`. */
export function homePageOf(path: string): string {
  assertRooted(path, "homePageOf");
  const m = PREFIX.exec(path);
  return m ? path.slice(m[0].length) || "/" : path;
}

/** The same home page in language `to`: `switchHomeLang("/he/about/", "yi")` → `/yi/about/`. */
export function switchHomeLang(path: string, to: UiLang): string {
  return homePath(to, homePageOf(path));
}

/** Absolute URL of the home Privacy page in `lang`, on the home site at `homeOrigin` (no trailing slash). */
export function homePrivacyUrl(homeOrigin: string, lang: UiLang): string {
  return homeOrigin + homePath(lang, HOME_PRIVACY_PAGE);
}
