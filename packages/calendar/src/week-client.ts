/**
 * "This week" in the browser (`@emunas/calendar/week-client`): a page is built for the build day
 * and carries the days around it (`weekWindow` in ./week.ts) as inert templates. On load this shows
 * the visitor's own civil day (local midnight) when it is one of those days; otherwise the built
 * block stays, and its lead still names the day it is for. No calendar table here.
 *
 * The markup it reads (Library's catalog/ThisWeek.astro and home's components/HomeWeek.astro):
 *
 * - `[data-this-week][data-week-date]`: the root, with the day it shows;
 * - `[data-week-grid]`: the blocks of the shown day;
 * - `[data-week-lead]`: the lead line ("as of {date}"), hidden when empty;
 * - `template[data-week-days]`: one `[data-day][data-blocks][data-seasons]` per day, its text the lead;
 * - `template[data-week-block="{key}"]`: each block and season link once;
 * - optionally `[data-week-seasons-line]` holding `[data-week-seasons]`: the season links.
 */

export interface WeekDay {
  /** The rendered "as of {date}" lead, or "" past the calendar table. */
  readonly lead: string;
  readonly blocks: readonly string[];
  /** The long windows shown as links under the blocks. */
  readonly seasons: readonly string[];
}

/** The local civil day of `now` as `YYYY-MM-DD`. */
export function localIsoDay(now: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The `data-blocks` list: block keys separated by spaces. */
export function parseBlocks(attr: string | undefined): string[] {
  return (attr ?? "").split(" ").filter((k) => k !== "");
}

/**
 * The day to swap in, or null to leave the page as built: the visitor's day is the shown day, is
 * outside the window, has nothing to show, or names a block (or season link) the page does not carry.
 */
export function dayToShow(
  days: ReadonlyMap<string, WeekDay>,
  shown: string | undefined,
  today: string,
  carried: ReadonlySet<string>,
): WeekDay | null {
  if (today === shown) return null;
  const day = days.get(today);
  if (day === undefined || day.blocks.length === 0) return null;
  return [...day.blocks, ...day.seasons].every((k) => carried.has(k)) ? day : null;
}

/** Shows the visitor's day in the page's "this week" block; true when it swapped. */
export function showVisitorDay(doc: Document, now: Date): boolean {
  const root = doc.querySelector<HTMLElement>("[data-this-week]");
  const grid = root?.querySelector<HTMLElement>("[data-week-grid]");
  const lead = root?.querySelector<HTMLElement>("[data-week-lead]");
  const daysTemplate = root?.querySelector<HTMLTemplateElement>("template[data-week-days]");
  if (!root || !grid || !lead || !daysTemplate) return false;
  const seasonsLine = root.querySelector<HTMLElement>("[data-week-seasons-line]");
  const seasons = seasonsLine?.querySelector<HTMLElement>("[data-week-seasons]") ?? null;

  const days = new Map<string, WeekDay>();
  for (const el of daysTemplate.content.querySelectorAll<HTMLElement>("[data-day]")) {
    const date = el.dataset["day"];
    if (date !== undefined) {
      days.set(date, { lead: el.textContent ?? "", blocks: parseBlocks(el.dataset["blocks"]), seasons: parseBlocks(el.dataset["seasons"]) });
    }
  }
  const templates = new Map<string, HTMLTemplateElement>();
  for (const t of root.querySelectorAll<HTMLTemplateElement>("template[data-week-block]")) {
    const key = t.dataset["weekBlock"];
    if (key !== undefined) templates.set(key, t);
  }

  const today = localIsoDay(now);
  const day = dayToShow(days, root.dataset["weekDate"], today, new Set(templates.keys()));
  // A page without a season line cannot show a day that has season links.
  if (day === null || (day.seasons.length > 0 && !seasons)) return false;
  const clone = (k: string) => templates.get(k)?.content.cloneNode(true) ?? [];
  grid.replaceChildren(...day.blocks.flatMap(clone));
  if (seasonsLine && seasons) {
    seasons.replaceChildren(...day.seasons.flatMap(clone));
    seasonsLine.hidden = day.seasons.length === 0;
  }
  lead.textContent = day.lead;
  lead.hidden = day.lead === "";
  root.dataset["weekDate"] = today;
  return true;
}
