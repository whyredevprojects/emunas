/**
 * The Privacy page lives on the home site, once per interface language (cs-plan owner decisions,
 * 2026-12-11). Its paths come from the home site's own language-path rule (`homePath`, the default
 * language at the root, the others under their code), so a change there changes this link too.
 */
import type { UiLang } from "@emunas/i18n";
import { homePath } from "../../../home/src/lib/lang-path.ts";

/** The home site's page path of the Privacy page (language-neutral). */
export const PRIVACY_PAGE = "/privacy/";

/** Absolute URL of the Privacy page in `lang` on the home site at `homeOrigin`. */
export function privacyHref(homeOrigin: string, lang: UiLang): string {
  return `${homeOrigin}${homePath(lang, PRIVACY_PAGE)}`;
}
