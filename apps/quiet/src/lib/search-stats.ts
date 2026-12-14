/**
 * Search statistics for the search page (cs-plan 00-decisions D4, D10; owner decision 2026-12-11:
 * the words searched for are never recorded). Only buckets travel: how many shiurim were found
 * (`results`, `zero`), roughly how long the query was (`qlen`), and its script. The query itself
 * stays in this module's memory, only to report each settled query once.
 *
 * A query counts when it settles: at once for a submit or a linked `?q=`, else after `SETTLE_MS`
 * without another result (typing pauses), or when a result is picked or the page is left. A click on
 * a result sends `search_pick` with its rank in its list and its kind (a shiur or a headword entry).
 *
 * Loaded only through `search.ts` behind `__EMUNAS_STATS_BASE__ !== null`.
 */
import { countBucket, lenBucket, type PropsOf } from "@emunas/analytics";
import { scriptOf } from "@emunas/i18n";
import { withStats } from "./stats.client.ts";

/** Quiet time after a typed query before it counts, in ms. */
export const SETTLE_MS = 2000;

/** The `search` event props of a query and its shiur result count. */
export function searchProps(query: string, total: number): PropsOf<"search"> {
  return { results: countBucket(total), qlen: lenBucket(query), zero: total === 0, mode: "pagefind", script: scriptOf(query) };
}

export interface TimerLike {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface SearchReporter {
  /** A rendered result for `query` with `total` shiurim; `settled` for a submit or a linked query. */
  result(query: string, total: number, settled: boolean): void;
  /** Sends a query still waiting to settle. */
  flush(): void;
}

/** The settle-and-dedupe logic, without a DOM (see module doc). */
export function createSearchReporter(send: (props: PropsOf<"search">) => void, timers: TimerLike, settleMs = SETTLE_MS): SearchReporter {
  let last = "";
  let pending: (() => void) | null = null;
  let timer: unknown = null;
  const flush = (): void => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    const fire = pending;
    pending = null;
    fire?.();
  };
  return {
    result(query, total, settled) {
      if (timer !== null) timers.clear(timer);
      timer = null;
      pending = null;
      const key = query.trim().toLowerCase();
      if (key === "" || key === last) return;
      pending = () => {
        last = key;
        send(searchProps(query, total));
      };
      if (settled) flush();
      else timer = timers.set(flush, settleMs);
    },
    flush,
  };
}

const TIMERS: TimerLike = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** Wires the reporter and result picks to the search root; returns the reporter for `run`. */
export function searchStats(root: HTMLElement): SearchReporter {
  const reporter = createSearchReporter((props) => withStats((t) => t.track("search", props)), TIMERS);
  withStats((t) => t.beforeHide(reporter.flush));
  root.addEventListener("click", (e) => {
    const li = (e.target as Element | null)?.closest?.<HTMLLIElement>("li.search-result, li.search-entry");
    if (!li || !(e.target as Element).closest("a[href]")) return;
    reporter.flush();
    const rank = Array.prototype.indexOf.call(li.parentElement?.children ?? [], li) + 1;
    const kind = li.classList.contains("search-entry") ? "entry" : "shiur";
    withStats((t) => t.track("search_pick", { rank: Math.min(rank, 100), kind }));
  });
  return reporter;
}
