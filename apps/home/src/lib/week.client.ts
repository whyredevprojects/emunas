/**
 * The script of "This week" on the home page (components/HomeWeek.astro):
 *
 * - shows the visitor's own day (`showVisitorDay` of @emunas/calendar/week-client, as the Library),
 *   and unhides the section when the build day had nothing but the visitor's day has;
 * - shows the Hebrew date line only when the cards shown are the visitor's own day's, so a page
 *   served after its window (or a day it cannot swap to) never names a wrong date;
 * - one card plays at a time: starting one pauses the others;
 * - in a build with analytics only, counts listening (lib/listen-stats.ts, loaded with `import()`
 *   on the first play, so it is its own chunk and nothing is fetched by a page nobody plays). The
 *   first play is handed over with where it started, so its `play_start` is counted even when it
 *   is paused before the chunk arrives; a failed load is tried again on the next play.
 *
 * The audio listeners are delegated (capture on the root), so they hold for cards swapped in.
 */
import { localIsoDay, showVisitorDay } from "@emunas/calendar/week-client";

export function startWeek(doc: Document, now: Date = new Date()): void {
  const root = doc.querySelector<HTMLElement>("[data-this-week]");
  if (!root) return;
  if (showVisitorDay(doc, now)) root.hidden = false;
  const lead = root.querySelector<HTMLElement>("[data-week-lead]");
  if (lead) lead.hidden = root.dataset["weekDate"] !== localIsoDay(now) || (lead.textContent ?? "") === "";
  let stats: "idle" | "loading" | "on" = "idle";
  root.addEventListener(
    "play",
    (e) => {
      const playing = e.target;
      if (!(playing instanceof HTMLAudioElement)) return;
      for (const a of root.querySelectorAll<HTMLAudioElement>("[data-week-grid] audio")) if (a !== playing) a.pause();
      if (__EMUNAS_STATS_BASE__ !== null && stats === "idle") {
        stats = "loading";
        const from = playing.currentTime;
        import("./listen-stats.ts").then(
          (m) => {
            stats = "on";
            m.listenStats(root, { audio: playing, from });
          },
          () => {
            stats = "idle";
          },
        );
      }
    },
    true,
  );
}
