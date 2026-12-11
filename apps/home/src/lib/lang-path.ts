/**
 * Language pages of the home site. Every page exists once per interface language (`UI_LANGS` of
 * `@emunas/i18n`), at the path `homePath` of `@emunas/links` gives it: the default language at the
 * root (`/about/`), every other one under its code (`/yi/about/`, `/he/about/`). There is no `/en/`
 * prefix and no redirect anywhere: each page is generated statically (`langStaticPaths`, used by the
 * pages in src/pages/[...lang]/). The 404 page is a single page outside this scheme.
 */
import { UI_LANGS, type UiLang } from "@emunas/i18n";
import { HOME_DEFAULT_LANG } from "@emunas/links";

export interface LangPathEntry {
  /** `undefined` for the default language: the rest parameter matches the empty path. */
  readonly params: { readonly lang: string | undefined };
  readonly props: { readonly lang: UiLang };
}

/** `getStaticPaths` of every page under src/pages/[...lang]/: one entry per `UI_LANGS` language. */
export function langStaticPaths(): LangPathEntry[] {
  return UI_LANGS.map((lang) => ({ params: { lang: lang === HOME_DEFAULT_LANG ? undefined : lang }, props: { lang } }));
}

/** Attributes for English-only text (essay and sefer titles) on a page in another language; none on an English page. */
export function englishAttrs(lang: UiLang): { lang?: "en"; dir?: "ltr" } {
  return lang === "en" ? {} : { lang: "en", dir: "ltr" };
}
