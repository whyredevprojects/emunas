/**
 * The spoken-language control (components/SpokenPref.astro; tech-quiet §7.1). On a page that has
 * the control: reads the reader's one stored choice (`SPOKEN_PREF_KEY`), shows the control, and
 * sets `data-lang-pref` on `<html>` for any choice but All. The filtering itself is CSS
 * (styles/quiet.css): rows carry `data-lang`, lists `data-langs`. A click on any
 * `button[data-lang-set]` (the control's options, and "Show all" in an emptied list's note)
 * stores and applies the choice; focus leaving a note that disappears goes to the control.
 *
 * Other scripts that build lists (search) listen for `SPOKEN_PREF_EVENT` on the document and read
 * the choice with `currentSpokenPref`. In a build with analytics a change is counted
 * (`lang_filter`, the choice only).
 */
import { withStats } from "../lib/stats.client.ts";
import { DEFAULT_SPOKEN_PREF, SPOKEN_PREF_KEY, parseSpokenPref, type SpokenPref } from "../lib/spoken.ts";

/** Dispatched on the document after the choice is applied (on load when it is not All, and on every change). */
export const SPOKEN_PREF_EVENT = "spokenpref";

/** The choice applied to the page (`data-lang-pref` on `<html>`), All when none. */
export function currentSpokenPref(doc: Document): SpokenPref {
  return parseSpokenPref(doc.documentElement.dataset["langPref"]);
}

/** Applies `pref` to the page: the `<html>` attribute and the pressed state of every option. */
export function applySpokenPref(doc: Document, pref: SpokenPref): void {
  const root = doc.documentElement;
  if (pref === DEFAULT_SPOKEN_PREF) delete root.dataset["langPref"];
  else root.dataset["langPref"] = pref;
  for (const b of doc.querySelectorAll<HTMLButtonElement>("[data-spoken-pref] button[data-lang-set]")) {
    b.setAttribute("aria-pressed", String(b.dataset["langSet"] === pref));
  }
  doc.dispatchEvent(new CustomEvent(SPOKEN_PREF_EVENT));
}

export function initSpokenPref(doc: Document, win: Window): void {
  const controls = doc.querySelectorAll<HTMLElement>("[data-spoken-pref]");
  if (controls.length === 0) return;
  let pref: SpokenPref;
  try {
    pref = parseSpokenPref(win.localStorage.getItem(SPOKEN_PREF_KEY));
  } catch {
    pref = DEFAULT_SPOKEN_PREF;
  }
  for (const c of controls) c.hidden = false;
  if (pref !== DEFAULT_SPOKEN_PREF) applySpokenPref(doc, pref);

  doc.addEventListener("click", (e) => {
    const b = (e.target as Element | null)?.closest?.<HTMLButtonElement>("button[data-lang-set]");
    if (!b) return;
    const next = parseSpokenPref(b.dataset["langSet"]);
    try {
      win.localStorage.setItem(SPOKEN_PREF_KEY, next);
    } catch {
      /* storage blocked: the choice lasts for this page */
    }
    const changed = next !== pref;
    pref = next;
    applySpokenPref(doc, next);
    if (!b.closest("[data-spoken-pref]")) doc.querySelector<HTMLButtonElement>(`[data-spoken-pref] button[data-lang-set="${next}"]`)?.focus();
    if (__EMUNAS_STATS_BASE__ !== null && changed) withStats((t) => t.track("lang_filter", { audio: next }));
  });
}
