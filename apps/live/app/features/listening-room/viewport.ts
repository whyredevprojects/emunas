/**
 * The part of the viewport the page's own content can use: below the shell's sticky header and above
 * its fixed bars at the bottom (the player dock, and on narrow screens the rail bar). Measured, not
 * taken from the shell's CSS variables: on a phone the header wraps to two rows and is much taller
 * than `--header-height`. Used by `?tab=` (scroll the tab list to the top of this band) and by the
 * Transcript tab (size its scroll area to it).
 */
export interface ViewportBand {
  top: number;
  bottom: number;
}

export function viewportBand(): ViewportBand {
  const h = globalThis.innerHeight || document.documentElement.clientHeight;
  let top = 0;
  let bottom = h;
  const shell = document.querySelector("[data-ui]");
  for (const el of shell ? Array.from(shell.children) : []) {
    if (!(el instanceof HTMLElement)) continue;
    const pos = getComputedStyle(el).position;
    if (pos !== "fixed" && pos !== "sticky") continue;
    const r = el.getBoundingClientRect();
    if (!(r.height > 0)) continue;
    if (r.top <= 1 && r.bottom < h / 2) top = Math.max(top, r.bottom);
    else if (r.bottom >= h - 1 && r.top > h / 2) bottom = Math.min(bottom, r.top);
  }
  return { top, bottom };
}

/**
 * Scrolls the page so the element's top sits at the top of the band, and keeps doing so while the
 * page below it is still growing (a panel that shows a loading line first), until the reader
 * scrolls or touches the page, or `ms` pass. Returns a stop function.
 */
export function scrollToBandTop(el: Element, ms = 4000): () => void {
  const place = () => {
    const delta = el.getBoundingClientRect().top - viewportBand().top;
    if (Math.abs(delta) > 1 && typeof globalThis.scrollTo === "function") globalThis.scrollTo({ top: globalThis.scrollY + delta, behavior: "auto" });
  };
  place();
  const RO = globalThis.ResizeObserver;
  const ro = typeof RO === "function" ? new RO(() => place()) : null;
  ro?.observe(document.body);
  const stop = () => {
    ro?.disconnect();
    clearTimeout(timer);
    for (const ev of INPUT) globalThis.removeEventListener(ev, stop, true);
  };
  const timer = setTimeout(stop, ms);
  for (const ev of INPUT) globalThis.addEventListener(ev, stop, { capture: true, passive: true });
  return stop;
}

const INPUT = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
