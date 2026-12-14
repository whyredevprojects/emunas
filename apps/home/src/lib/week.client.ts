/**
 * The script of "This week" on the home page (components/HomeWeek.astro):
 *
 * - shows the visitor's own day (`showVisitorDay` of @emunas/calendar/week-client, as the Library);
 * - one card plays at a time: starting one pauses the others;
 * - in a build with analytics only, counts listening (lib/listen-stats.ts, loaded with `import()`
 *   on the first play, so it is its own chunk and nothing is fetched by a page nobody plays).
 *
 * The audio listeners are delegated (capture on the root), so they hold for cards swapped in.
 */
import { showVisitorDay } from "@emunas/calendar/week-client";

export function startWeek(doc: Document, now: Date = new Date()): void {
  const root = doc.querySelector<HTMLElement>("[data-this-week]");
  if (!root) return;
  showVisitorDay(doc, now);
  let stats = false;
  root.addEventListener(
    "play",
    (e) => {
      const playing = e.target;
      if (!(playing instanceof HTMLAudioElement)) return;
      for (const a of root.querySelectorAll<HTMLAudioElement>("[data-week-grid] audio")) if (a !== playing) a.pause();
      if (__EMUNAS_STATS_BASE__ !== null && !stats) {
        stats = true;
        void import("./listen-stats.ts").then((m) => m.listenStats(root, playing));
      }
    },
    true,
  );
}
