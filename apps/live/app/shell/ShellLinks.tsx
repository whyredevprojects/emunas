/**
 * The shell's links row (a labelled navigation landmark), at the end of every page under `/:ui/` and above the dedication, which
 * stays its own last line (root layout). One link: Privacy, to the home site's Privacy page in this
 * interface language (`homePrivacyUrl` of `@emunas/links`, home origin from ./privacy-link.ts), labelled from the shared privacy copy of `@emunas/i18n`.
 * Rendered after mount (pages are prerendered, where there is no `location`); without a home origin
 * (local dev) the row is absent.
 */
import { siteStatsLabel, type UiLang } from "@emunas/i18n";
import { homePrivacyUrl } from "@emunas/links";
import { useEffect, useState, type JSX } from "react";
import { tFor } from "../i18n/index.ts";
import { currentHomeOrigin } from "./privacy-link.ts";
import { styles } from "./styles.ts";

export function ShellLinks({ ui }: { ui: UiLang }): JSX.Element | null {
  const t = tFor(ui);
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => setOrigin(currentHomeOrigin()), []);
  if (origin === null) return null;
  return (
    <nav className={styles.shellLinks} aria-label={t("shell.links")} data-shell-links="">
      <a href={homePrivacyUrl(origin, ui)} hrefLang={ui} className={styles.shellLink}>
        {siteStatsLabel("footerLink", ui)}
      </a>
    </nav>
  );
}
