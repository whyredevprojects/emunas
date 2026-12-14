/**
 * Browser side of the light/dark switch (sun and moon) in the header (twice: in the header row and
 * in the narrow screens' menu; both stay in step). Each switch is rendered `hidden` and shown
 * here, so there are no dead buttons without script. The choice is the shared `emunas_theme` cookie
 * (@emunas/tokens), which the Library and Listen sites read too; the inline head script applied it before paint.
 */
import { currentTheme, refreshThemeCookie, resyncTheme, saveTheme, type Theme } from "@emunas/tokens";

export const THEME_SWITCH_SELECTOR = "[data-theme-switch]";

function isTheme(v: string | undefined): v is Theme {
  return v === "light" || v === "dark";
}

export function themeSwitch(
  doc: Document,
  loc: Pick<Location, "hostname" | "protocol">,
  win: Pick<Window, "addEventListener" | "removeEventListener">,
): void {
  refreshThemeCookie(doc, loc);
  const groups = Array.from(doc.querySelectorAll<HTMLElement>(THEME_SWITCH_SELECTOR));
  if (groups.length === 0) return;
  const buttons = groups.flatMap((g) => Array.from(g.querySelectorAll<HTMLButtonElement>("button[data-theme-value]")));
  const show = (theme: Theme): void => {
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset["themeValue"] === theme));
  };
  for (const b of buttons) {
    b.addEventListener("click", () => {
      const theme = b.dataset["themeValue"];
      if (!isTheme(theme)) return;
      saveTheme(doc, loc, theme);
      show(theme);
    });
  }
  show(currentTheme(doc));
  resyncTheme(win, doc, show);
  for (const g of groups) g.hidden = false;
}
