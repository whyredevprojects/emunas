/**
 * `scrubSearchText`: the recorded form of a search query (owner decision, 2026-12-11), bound to
 * `@emunas/search-core`'s query folding (`normalizeQuery(q).folded`). Used by the analytics Worker
 * (via `parseBatch`) and by pages that already load search-core. A page that loads search-core lazily
 * can call `scrubSearchTextWith(q, fold)` from ./events.ts with the function it has.
 */
import { normalizeQuery } from "@emunas/search-core";
import { scrubSearchTextWith, type SearchText } from "./events.ts";

/** search-core's normalised (folded) form of a query. */
export const foldQuery = (q: string): string => normalizeQuery(q).folded;

/** The query to record, or null to record none (see `scrubSearchTextWith`). */
export function scrubSearchText(raw: unknown): SearchText | null {
  return scrubSearchTextWith(raw, foldQuery);
}
