/**
 * The shell's links row (a labelled navigation landmark), at the end of every page under `/:ui/` and above the dedication, which
 * stays its own last line (root layout). One link: Privacy, to the home site's Privacy page in this
 * interface language (./privacy-link.ts), labelled from the shared privacy copy of `@emunas/i18n`.
 * Rendered after mount (pages are prerendered, where there is no `location`); without a home origin
 * (local dev) the row is absent.
 */
import { siteStatsLabel, type UiLang } from "@emunas/i18n";
import { useEffect, useState, type JSX } from "react";
import { tFor } from "../i18n/index.ts";
import { currentHomeOrigin, privacyUrl } from "./privacy-link.ts";
import { styles } from "./styles.ts";

export function ShellLinks({ ui }: { ui: UiLang }): JSX.Element | null {
  const t = tFor(ui);
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => setOrigin(currentHomeOrigin()), []);
  const href = privacyUrl(origin, ui);
  if (href === null) return null;
  return (
    <nav className={styles.shellLinks} aria-label={t("shell.links")} data-shell-links="">
      <a href={href} hrefLang={ui} className={styles.shellLink}>
        {siteStatsLabel("footerLink", ui)}
      </a>
    </nav>
  );
}
