/**
 * Sizes the Transcript tab's scroll area to the room it has (docs/sites/transcript-view-design.md §2
 * "Layout"): the viewport below the shell's sticky header and above its fixed bottom bars (dock, and
 * the rail bar on narrow screens), less the tab list, heading and note above the area. So once the
 * tab list reaches the top, the whole area, its "Back to the current place" button included, is in
 * view. Measured rather than taken from CSS variables, because the phone header wraps to two rows.
 * Sets `--tx-fit` on the area; without it the stylesheet's estimate applies.
 */
import { useLayoutEffect, type RefObject } from "react";
import { viewportBand } from "../listening-room/viewport.ts";

/** Room left below the area, so its bottom edge does not touch the dock. */
const BOTTOM_GAP_PX = 8;

export function useFitScroller(scrollerRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const sc = scrollerRef.current;
    if (!sc) return;
    const fit = () => {
      const band = viewportBand();
      const list = sc.closest("[data-room-tabs]")?.querySelector('[role="tablist"]') ?? null;
      const above = sc.getBoundingClientRect().top - (list ?? sc).getBoundingClientRect().top;
      const size = Math.floor(band.bottom - band.top - above - BOTTOM_GAP_PX);
      if (size > 0) sc.style.setProperty("--tx-fit", `${size}px`);
    };
    fit();
    const RO = globalThis.ResizeObserver;
    // The header, heading and note re-wrap when the width changes; the area's own size does not count.
    const ro = typeof RO === "function" ? new RO(() => fit()) : null;
    const view = sc.closest("[data-transcript-tab]");
    for (const el of view ? Array.from(view.children) : []) if (!el.contains(sc)) ro?.observe(el);
    globalThis.addEventListener("resize", fit);
    return () => {
      ro?.disconnect();
      globalThis.removeEventListener("resize", fit);
    };
  }, [scrollerRef]);
}
