/**
 * Auto-follow of the active phrase inside the text's own scroll area
 * (docs/sites/transcript-view-design.md §2 "Auto-follow"):
 *
 * - while this shiur plays and follow is on, the area scrolls only when the active phrase leaves the
 *   comfort band (20% to 65% of the area's height), and then puts it at 30%; the page never scrolls;
 * - any scroll the reader makes (wheel, touch, keys, scrollbar) or a text selection inside the area
 *   pauses follow, and the "Back to the current place" button appears; pressing it scrolls back and
 *   resumes follow, and so does any play-from-here click (`resume`);
 * - with `prefers-reduced-motion: reduce` nothing scrolls by itself: the button appears whenever the
 *   active phrase is out of view and jumps there without animation.
 *
 * The active phrase is found by `[data-cue="<index>"]` inside the area.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export const FOLLOW_BAND: readonly [number, number] = [0.2, 0.65];
export const FOLLOW_TARGET = 0.3;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

export function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Where the element's top sits in the scroller's visible height (0 = top edge, 1 = bottom edge), or null. */
function placeIn(scroller: HTMLElement, el: HTMLElement): number | null {
  const s = scroller.getBoundingClientRect();
  if (!(s.height > 0)) return null;
  return (el.getBoundingClientRect().top - s.top) / s.height;
}

export interface Follow {
  /** Whether the "Back to the current place" button is shown. */
  showBack: boolean;
  /** Where the active phrase is, relative to the visible part of the area. */
  direction: "up" | "down";
  backToCurrent(): void;
  /** Resume following (a play-from-here click). */
  resume(): void;
}

export function useFollow(scrollerRef: RefObject<HTMLElement | null>, active: number, playing: boolean): Follow {
  const [following, setFollowing] = useState(true);
  const [outOfView, setOutOfView] = useState<"up" | "down" | null>(null);
  const programmaticUntil = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;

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

  const scrollToActive = useCallback(
    (smooth: boolean) => {
      const sc = scrollerRef.current;
      const el = activeEl();
      if (!sc || !el) return;
      const s = sc.getBoundingClientRect();
      const top = Math.max(0, sc.scrollTop + (el.getBoundingClientRect().top - s.top) - FOLLOW_TARGET * s.height);
      programmaticUntil.current = Date.now() + (smooth ? 1000 : 150);
      if (typeof sc.scrollTo === "function") sc.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
      else sc.scrollTop = top;
      setOutOfView(null);
    },
    [scrollerRef, activeEl],
  );

  // Reader input pauses follow.
  useEffect(() => {
    const sc = scrollerRef.current;
    if (!sc) return;
    const pause = () => setFollowing(false);
    const onKey = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key) && e.target === sc) pause();
    };
    const onPointer = (e: PointerEvent) => {
      if (e.target === sc) pause(); // the scrollbar
    };
    let frame = 0;
    const onScroll = () => {
      if (Date.now() > programmaticUntil.current) pause();
      if (frame) return;
      const raf = globalThis.requestAnimationFrame ?? ((f: FrameRequestCallback) => setTimeout(() => f(0), 16) as unknown as number);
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
      sc.removeEventListener("wheel", pause);
      sc.removeEventListener("touchmove", pause);
      sc.removeEventListener("keydown", onKey);
      sc.removeEventListener("pointerdown", onPointer);
      sc.removeEventListener("scroll", onScroll);
      document.removeEventListener("selectionchange", onSelection);
    };
  }, [scrollerRef, measure]);

  // Follow the active phrase.
  useEffect(() => {
    const at = measure();
    if (at === null || !following || !playing || prefersReducedMotion()) return;
    if (at < FOLLOW_BAND[0] || at > FOLLOW_BAND[1]) scrollToActive(true);
  }, [active, playing, following, measure, scrollToActive]);

  const backToCurrent = useCallback(() => {
    scrollToActive(!prefersReducedMotion());
    setFollowing(true);
  }, [scrollToActive]);
  const resume = useCallback(() => setFollowing(true), []);

  const reduced = prefersReducedMotion();
  const showBack = active >= 0 && (reduced ? outOfView !== null : !following);
  return { showBack, direction: outOfView ?? "down", backToCurrent, resume };
}
