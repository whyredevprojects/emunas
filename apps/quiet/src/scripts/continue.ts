/**
 * Keeping a listener going on the shiur page: resume and up next. Loaded with `import()` from the
 * shiur page's script once the player is up, so the player's own budget is untouched. Without
 * script neither appears: both are rendered `hidden`.
 *
 * Resume: while a shiur plays, its global position is kept in this browser's localStorage
 * (`RESUME_KEY`, one small map of shiur id → seconds, the newest `RESUME_MAX` shiurim). On the
 * next visit to the page, when no `#t=` time was asked for, `p[data-resume]` (above the tracks)
 * shows "Continue from 12:34" (with the part, "(part 2)", and the time within it, on a shiur of
 * several parts); its button seeks there, plays, and moves focus to that part's player. A position in the first or last
 * `RESUME_MARGIN` seconds, or a shiur heard to the end, is not kept. Nothing is ever sent.
 *
 * Up next: when the last recording ends, `aside[data-up-next]` (the next shiur in the series or
 * section, the same neighbour as the previous/next line; inside the player, so in view when it is
 * docked) is shown and its link focused without scrolling, so the listener is one keypress from the
 * next shiur. No autoplay into another page.
 */
import { formatClock } from "@emunas/i18n";
import { RESUME_KEY, RESUME_SAVE_MS, parseResume, withPosition } from "../lib/resume-store.ts";

/**
 * Where a global position falls: the part's index, its 1-based number (null for a one-part shiur)
 * and the time within that part, which is what the player then shows.
 */
export function resumeAt(offsets: readonly number[], g: number): { index: number; part: number | null; local: number } {
  let index = 0;
  offsets.forEach((o, i) => {
    if (o <= g) index = i;
  });
  return { index, part: offsets.length > 1 ? index + 1 : null, local: g - (offsets[index] ?? 0) };
}

/** What this needs of the page's player (`initPlayer()`'s return value). */
export interface ContinuePlayer {
  now(): number;
  seekGlobal(g: number, play: boolean): void;
  readonly audios: readonly HTMLAudioElement[];
}

/** Total length of the shiur in global seconds, when every part's end is known. */
function totalOf(audios: readonly HTMLAudioElement[]): number {
  const last = audios[audios.length - 1];
  if (!last || !Number.isFinite(last.duration)) return 0;
  return (Number(last.dataset["offset"]) || 0) + last.duration;
}

export function initContinue(doc: Document, win: Window, player: ContinuePlayer): void {
  const id = doc.querySelector<HTMLElement>("[data-shiur]")?.dataset["shiur"];
  const { audios } = player;
  const last = audios[audios.length - 1];
  if (!id || !last) return;

  let storage: Storage | null = null;
  try {
    storage = win.localStorage;
  } catch {
    /* storage blocked: no resume */
  }
  const read = () => parseResume(storage?.getItem(RESUME_KEY) ?? null);
  const save = (g: number | null) => {
    try {
      storage?.setItem(RESUME_KEY, JSON.stringify(withPosition(read(), id, g, totalOf(audios))));
    } catch {
      /* quota or blocked: the position is simply not kept */
    }
  };

  // Resume: offered only when the page was not opened at a time of its own.
  const resume = doc.querySelector<HTMLElement>("[data-resume]");
  const button = resume?.querySelector("button");
  const text = resume?.querySelector<HTMLElement>("[data-resume-text]");
  const saved = read()[id];
  if (resume && button && text && saved !== undefined && !/^#t=/.test(win.location.hash)) {
    const at = resumeAt(audios.map((a) => Number(a.dataset["offset"]) || 0), saved);
    const label = at.part === null ? resume.dataset["label"] : resume.dataset["labelPart"];
    text.textContent = (label ?? "").replace("{time}", formatClock(at.local)).replace("{part}", String(at.part ?? ""));
    resume.hidden = false;
    button.addEventListener("click", () => {
      player.seekGlobal(saved, true);
      // The button hides itself: keep keyboard and screen reader users in the player.
      const playing = audios[at.index];
      if (playing) {
        playing.focus({ preventScroll: true });
      }
      resume.hidden = true;
    });
  }

  let lastSave = 0;
  for (const a of audios) {
    a.addEventListener("play", () => {
      if (resume) resume.hidden = true;
    });
    a.addEventListener("timeupdate", () => {
      if (a.paused) return;
      const t = Date.now();
      if (t - lastSave < RESUME_SAVE_MS) return;
      lastSave = t;
      save(player.now());
    });
    a.addEventListener("pause", () => {
      if (!a.ended) save(player.now());
    });
  }

  // Up next: the last part ended, so the shiur is heard; forget its place and point onward.
  const upNext = doc.querySelector<HTMLElement>("[data-up-next]");
  upNext?.querySelector("[data-up-next-close]")?.addEventListener("click", () => {
    upNext.hidden = true;
    audios.find((a) => a.closest(".track")?.hasAttribute("data-current"))?.focus({ preventScroll: true });
  });
  last.addEventListener("ended", () => {
    save(null);
    if (!upNext) return;
    upNext.hidden = false;
    // Inside the docked player the card is in view; in the page flow (never scrolled) it may be cut
    // off at the bottom of a phone screen: bring it in, by the least scroll, then focus its link.
    upNext.scrollIntoView({ block: "nearest" });
    upNext.querySelector<HTMLAnchorElement>("a[rel=next]")?.focus({ preventScroll: true });
  });
}
