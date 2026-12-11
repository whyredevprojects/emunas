/**
 * `parseBatch`: the Worker's check of a client event batch (00-decisions D4). Browser-safe, but
 * meant for the analytics Worker; the browser builds batches with `createTracker` (./client.ts).
 *
 * Rejects the whole batch (null) when the body is not JSON, is over `MAX_BODY_BYTES`, has more than
 * `MAX_BATCH_EVENTS` events, has a key other than `v`, `ui`, `ev` and `s`, or a `ui` that is not one
 * of `UI_LANGS`. Inside a good envelope, each event stands alone: one with an unknown name, a name
 * the site may not send, a Worker-only name, an unknown key, a missing or ill-typed prop or a bad
 * path is dropped and the rest are kept.
 *
 * The `search` event's `q` is scrubbed again here (`scrubSearchText`); a query that scrubs to
 * nothing is omitted and the event kept. With `searchText: false` (the Worker's SEARCH_TEXT="off"
 * kill switch) `q` is always omitted.
 */
import { isUiLang, type UiLang } from "@emunas/i18n";
import {
  EVENTS,
  MAX_BATCH_EVENTS,
  MAX_BODY_BYTES,
  fitsSpec,
  isEventName,
  isSiteId,
  isSafePath,
  type Event,
  type PropSpec,
  type SiteId,
} from "./events.ts";
import { scrubSearchText } from "./search-text.ts";

export interface ParseOptions {
  /** Keep the scrubbed search text (`q`). False drops it from every event. Default true. */
  readonly searchText?: boolean;
}

export interface ParsedBatch {
  readonly ui: UiLang;
  readonly ev: readonly Event[];
}

const ENVELOPE_KEYS: ReadonlySet<string> = new Set(["v", "ui", "ev", "s"]);
const EVENT_BASE_KEYS: ReadonlySet<string> = new Set(["n", "p"]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).byteLength;
}

/** One event, checked against the allow-list for `site`; null to drop it. */
export function parseEvent(site: SiteId, raw: unknown, opts: ParseOptions = {}): Event | null {
  if (!isRecord(raw)) return null;
  const { n, p } = raw;
  if (!isEventName(n) || !isSafePath(p)) return null;
  const def = EVENTS[n];
  if (!def.client || !(def.sites as readonly SiteId[]).includes(site)) return null;
  const specs = def.props as Readonly<Record<string, PropSpec>>;
  for (const key of Object.keys(raw)) {
    if (!EVENT_BASE_KEYS.has(key) && !Object.hasOwn(specs, key)) return null;
  }
  const out: Record<string, unknown> = { n, p };
  for (const [key, spec] of Object.entries(specs)) {
    const value = raw[key];
    if (value === undefined) {
      if (spec.opt === true) continue;
      return null;
    }
    if (!fitsSpec(spec, value)) return null;
    if (spec.t === "text") {
      if (opts.searchText === false) continue;
      const q = scrubSearchText(value);
      if (q !== null) out[key] = q;
      continue;
    }
    out[key] = value;
  }
  return out as Event;
}

/** A client batch from `site`, or null when the envelope is bad (see module doc). */
export function parseBatch(site: SiteId, body: string, opts: ParseOptions = {}): ParsedBatch | null {
  if (body.length > MAX_BODY_BYTES || utf8Length(body) > MAX_BODY_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  for (const key of Object.keys(raw)) if (!ENVELOPE_KEYS.has(key)) return null;
  const { v, ui, ev, s } = raw;
  if (s !== undefined && !isSiteId(s)) return null;
  if (v !== 1 || !isUiLang(ui) || !Array.isArray(ev) || ev.length === 0 || ev.length > MAX_BATCH_EVENTS) return null;
  const events: Event[] = [];
  for (const e of ev) {
    const parsed = parseEvent(site, e, opts);
    if (parsed !== null) events.push(parsed);
  }
  return { ui, ev: events };
}
