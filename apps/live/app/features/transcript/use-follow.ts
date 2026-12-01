/**
 * Auto-follow of the active phrase inside the text's own scroll area
 * (docs/sites/transcript-view-design.md §2 "Auto-follow"):
 *
 * - while this shiur plays and follow is on, the area scrolls only when the active phrase leaves the
 *   comfort band (20% to 65% of the area's height), and then puts it at 30%; the page never scrolls;
 * - reader input in the area (wheel, touch, scroll keys, a press on the scrollbar) or a text
 *   selection inside it pauses follow, and the "Back to the current place" button appears; pressing
 *   it scrolls back and resumes follow, and so does any play-from-here click (`resume`). Bare
 *   `scroll` events never pause: our own scrolls (a long smooth one included) fire them too;
 * - with `prefers-reduced-motion: reduce` nothing scrolls by itself: the button appears whenever the
 *   active phrase is out of view and jumps there without animation.
 *
 * Paragraphs use `content-visibility: auto`, so the ones never rendered have a placeholder height and
 * a far target is measured wrong. A jump of more than one area height (a chapter click, a seek, a
 * `?t=` link, play pressed mid-shiur) is therefore instant, then re-measured and corrected frame by
 * frame until the phrase stays put; a short smooth scroll is corrected once it ends (`scrollend`).
 *
 * The active phrase is found by `[data-cue="<index>"]` inside the area.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

export const FOLLOW_BAND: readonly [number, number] = [0.2, 0.65];
export const FOLLOW_TARGET = 0.3;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
/** Frames a correction may take, and how close (px) counts as there. */
const MAX_CORRECTIONS = 12;
const CLOSE_PX = 2;
/** Fallback when the browser has no `scrollend`. */
const SMOOTH_FALLBACK_MS = 1500;

export function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === "function" && globalThis.matchMedia(REDUCED_QUERY).matches;
}

function subscribeReduced(onChange: () => void): () => void {
  const mq = typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(REDUCED_QUERY) : null;
  if (!mq || typeof mq.addEventListener !== "function") return () => {};
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** `prefers-reduced-motion: reduce`, kept current while the tab is open. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduced, prefersReducedMotion, () => false);
}

const raf = (f: FrameRequestCallback): number =>
  typeof globalThis.requestAnimationFrame === "function" ? globalThis.requestAnimationFrame(f) : (setTimeout(() => f(0), 16) as unknown as number);
const cancelRaf = (id: number): void => {
  if (typeof globalThis.cancelAnimationFrame === "function") globalThis.cancelAnimationFrame(id);
  else clearTimeout(id);
};

/** Where the element's top sits in the scroller's visible height (0 = top edge, 1 = bottom edge), or null. */
function placeIn(scroller: HTMLElement, el: HTMLElement): number | null {
  const s = scroller.getBoundingClientRect();
  if (!(s.height > 0)) return null;
  return (el.getBoundingClientRect().top - s.top) / s.height;
}

/** The scrollTop that puts the element at FOLLOW_TARGET, and the area's visible height. */
function targetOf(scroller: HTMLElement, el: HTMLElement): { top: number; height: number } {
  const s = scroller.getBoundingClientRect();
  const top = Math.max(0, scroller.scrollTop + (el.getBoundingClientRect().top - s.top) - FOLLOW_TARGET * s.height);
  const max = scroller.scrollHeight - scroller.clientHeight;
  return { top: max > 0 ? Math.min(top, max) : top, height: s.height };
}

function scrollArea(scroller: HTMLElement, top: number, smooth: boolean): void {
  if (typeof scroller.scrollTo === "function") scroller.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
  else scroller.scrollTop = top;
}

export interface Follow {
  /** Whether the "Back to the current place" button is shown. */
  showBack: boolean;
  /** Where the active phrase is relative to the visible part of the area; null while it is in view. */
  direction: "up" | "down" | null;
  backToCurrent(): void;
  /** Resume following (a play-from-here click). */
  resume(): void;
}

export function useFollow(scrollerRef: RefObject<HTMLElement | null>, active: number, playing: boolean): Follow {
  const reduced = useReducedMotion();
  const [following, setFollowingState] = useState(true);
  const followingRef = useRef(true);
  const setFollowing = useCallback((on: boolean) => {
    followingRef.current = on;
    setFollowingState(on);
  }, []);
  const [outOfView, setOutOfView] = useState<"up" | "down" | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  /** The running programmatic scroll's clean-up (its correction), if any. */
  const job = useRef<(() => void) | null>(null);
  const stopJob = useCallback(() => {
    job.current?.();
    job.current = null;
  }, []);

  const activeEl = useCallback((): HTMLElement | null => {
    const sc = scrollerRef.current;
    if (!sc || activeRef.current < 0) return null;
    return sc.querySelector<HTMLElement>(`[data-cue="${activeRef.current}"]`);
  }, [scrollerRef]);

  const measure = useCallback(() => {
    const sc = scrollerRef.current;
    const el = activeEl();
    const at = sc && el ? placeIn(sc, el) : null;
    setOutOfView(at === null ? null : at < 0 ? "up" : at > 1 ? "down" : null);
    return at;
  }, [scrollerRef, activeEl]);

  /** Instant scrolls to the active phrase, re-measured each frame until it stays put. */
  const correct = useCallback(
    (sc: HTMLElement) => {
      let frame = 0;
      let tries = 0;
      let still = 0;
      const step = () => {
        frame = 0;
        const el = activeEl();
        if (!el || !followingRef.current) return;
        const { top } = targetOf(sc, el);
        if (Math.abs(top - sc.scrollTop) <= CLOSE_PX) still += 1;
        else {
          still = 0;
          scrollArea(sc, top, false);
        }
        tries += 1;
        if (still < 2 && tries < MAX_CORRECTIONS) frame = raf(step);
        else {
          job.current = null;
          measure();
        }
      };
      frame = raf(step);
      job.current = () => {
        if (frame) cancelRaf(frame);
      };
    },
    [activeEl, measure],
  );

  const scrollToActive = useCallback(
    (smooth: boolean) => {
      stopJob();
      const sc = scrollerRef.current;
      const el = activeEl();
      if (!sc || !el) return;
      const { top, height } = targetOf(sc, el);
      setOutOfView(null);
      if (!smooth || Math.abs(top - sc.scrollTop) > height) {
        scrollArea(sc, top, false);
        correct(sc);
        return;
      }
      scrollArea(sc, top, true);
      // When the smooth scroll ends, measure again (placeholders on the way may have been rendered).
      let timer = 0;
      const done = () => {
        sc.removeEventListener("scrollend", done);
        clearTimeout(timer);
        job.current = null;
        correct(sc);
      };
      sc.addEventListener("scrollend", done);
      timer = setTimeout(done, SMOOTH_FALLBACK_MS) as unknown as number;
      job.current = () => {
        sc.removeEventListener("scrollend", done);
        clearTimeout(timer);
      };
    },
    [scrollerRef, activeEl, stopJob, correct],
  );

  // Reader input pauses follow; a bare scroll event only re-measures.
  useEffect(() => {
    const sc = scrollerRef.current;
    if (!sc) return;
    const pause = () => {
      stopJob();
      setFollowing(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(e.key) || !(e.target instanceof Node) || !sc.contains(e.target)) return;
      // Space on a time button presses it; it does not scroll.
      if (e.key === " " && e.target !== sc) return;
      pause();
    };
    const onPointer = (e: PointerEvent) => {
      if (e.target === sc) pause(); // the scrollbar
    };
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = raf(() => {
        frame = 0;
        measure();
      });
    };
    const onSelection = () => {
      const sel = globalThis.getSelection?.();
      if (sel && !sel.isCollapsed && sel.anchorNode && sc.contains(sel.anchorNode)) pause();
    };
    sc.addEventListener("wheel", pause, { passive: true });
    sc.addEventListener("touchmove", pause, { passive: true });
    sc.addEventListener("keydown", onKey);
    sc.addEventListener("pointerdown", onPointer);
    sc.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("selectionchange", onSelection);
    return () => {
      if (frame) cancelRaf(frame);
      sc.removeEventListener("wheel", pause);
      sc.removeEventListener("touchmove", pause);
      sc.removeEventListener("keydown", onKey);
      sc.removeEventListener("pointerdown", onPointer);
      sc.removeEventListener("scroll", onScroll);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [scrollerRef, measure, stopJob, setFollowing]);

  useEffect(() => stopJob, [stopJob]);

  // Follow the active phrase.
  useEffect(() => {
    const at = measure();
    if (at === null || !following || !playing || reduced) return;
    if (at < FOLLOW_BAND[0] || at > FOLLOW_BAND[1]) scrollToActive(true);
  }, [active, playing, following, reduced, measure, scrollToActive]);

  const backToCurrent = useCallback(() => {
    setFollowing(true);
    scrollToActive(!prefersReducedMotion());
  }, [scrollToActive, setFollowing]);
  const resume = useCallback(() => setFollowing(true), [setFollowing]);

  const showBack = active >= 0 && (reduced ? outOfView !== null : !following);
  return { showBack, direction: outOfView, backToCurrent, resume };
}
