/**
 * Keeping a listener going on the shiur page: resume and up next. Loaded with `import()` from the
 * shiur page's script once the player is up, so the player's own budget is untouched. Without
 * script neither appears: both are rendered `hidden`.
 *
 * Resume: while a shiur plays, its global position is kept in this browser's localStorage
 * (`RESUME_KEY`, one small map of shiur id → seconds, the newest {@link RESUME_MAX} shiurim). On the
 * next visit to the page, when no `#t=` time was asked for, `p[data-resume]` shows "Continue from
 * 12:34"; its button seeks there and plays. A position in the first or last
 * {@link RESUME_MARGIN} seconds, or a shiur heard to the end, is not kept. Nothing is ever sent.
 *
 * Up next: when the last recording ends, `aside[data-up-next]` (the next shiur in the series or
 * section, the same neighbour as the previous/next line) is shown and its link focused, so the
 * listener is one keypress from the next shiur. No autoplay into another page.
 */
import { formatClock } from "@emunas/i18n";

/** The one localStorage key: `{ "<shiur id>": <global seconds> }`, oldest first. */
export const RESUME_KEY = "emunas:resume";
/** Shiurim remembered at most. */
export const RESUME_MAX = 50;
/** Seconds from the start and from the end within which no position is kept. */
export const RESUME_MARGIN = 30;
/** How often a playing position is written, in ms. */
export const RESUME_SAVE_MS = 10_000;

export type ResumeMap = Record<string, number>;

/** Parses the stored map; anything malformed reads as empty. */
export function parseResume(raw: string | null): ResumeMap {
  if (raw === null) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const out: ResumeMap = {};
    for (const [k, s] of Object.entries(v)) if (typeof s === "number" && Number.isFinite(s) && s > 0) out[k] = s;
    return out;
  } catch {
    return {};
  }
}

/**
 * The map with `id` at `g` seconds (moved to the newest place), or without `id` when `g` is null
 * or within the margins of `total`; trimmed to the newest {@link RESUME_MAX}.
 */
export function withPosition(map: ResumeMap, id: string, g: number | null, total: number): ResumeMap {
  const rest = Object.entries(map).filter(([k]) => k !== id);
  const keep = g !== null && g >= RESUME_MARGIN && (!(total > 0) || g <= total - RESUME_MARGIN);
  if (keep) rest.push([id, Math.floor(g)]);
  return Object.fromEntries(rest.slice(-RESUME_MAX));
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
  const saved = read()[id];
  const offer = resume && button && saved !== undefined && !/^#t=/.test(win.location.hash);
  if (offer) {
    button.textContent = (resume.dataset["label"] ?? "").replace("{time}", formatClock(saved));
    resume.hidden = false;
    button.addEventListener("click", () => {
      resume.hidden = true;
      player.seekGlobal(saved, true);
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
  last.addEventListener("ended", () => {
    save(null);
    if (!upNext) return;
    upNext.hidden = false;
    upNext.querySelector<HTMLAnchorElement>("a")?.focus({ preventScroll: false });
  });
}
