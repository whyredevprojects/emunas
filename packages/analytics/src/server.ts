/**
 * The Analytics Engine row of every custom event (00-decisions D4), for the analytics Worker and
 * the home Worker (`file_download`). One function builds every row, so the layout lives here only.
 *
 * Dataset `emunas_events` (`emunas_events_staging`), one point per event:
 *
 * | column  | holds                                                        |
 * |---------|--------------------------------------------------------------|
 * | index1  | site                                                         |
 * | blob1   | event name                                                   |
 * | blob2   | site                                                         |
 * | blob3   | UI language ("" when unknown)                                |
 * | blob4   | path (pathname only)                                         |
 * | blob5   | `id` column                                                  |
 * | blob6   | `k1`                                                         |
 * | blob7   | `k2`                                                         |
 * | blob8   | `k3`                                                         |
 * | blob9   | country (ISO 3166 alpha-2 from `cf.country`, else "")        |
 * | blob10  | device type: desktop, mobile, tablet or "" (parsed UA)       |
 * | blob11  | browser name (parsed UA; the raw UA is never stored)         |
 * | blob12  | `k4`                                                         |
 * | blob13  | `q`: scrubbed search text (`search` only, "" otherwise)      |
 * | blob14  | `vh`: daily visitor hash, set by the Worker only, else ""    |
 * | double1 | `v1`                                                         |
 * | double2 | `v2`                                                         |
 * | double3 | weight, always 1                                             |
 * | double4 | `v3`                                                         |
 *
 * Which prop goes to which column is the `col` of its spec in `EVENTS` (./events.ts); booleans
 * are 0|1 doubles, so they sum in SQL. `COLUMN_MAP` is the same map in table form for the docs.
 */
import { isUiLang, type UiLang } from "@emunas/i18n";
import { EVENTS, isSiteId, type Column, type Event, type PropSpec, type SiteId } from "./events.ts";

/** What the Worker knows about the request; never from the client body. */
export interface PointContext {
  readonly site: SiteId;
  readonly ui: UiLang | null;
  /** `request.cf.country`, or null. */
  readonly country: string | null;
  /** The request's user agent; only the device type and browser name are kept. */
  readonly ua: string | null;
  /**
   * The daily visitor hash: the first 16 hex characters of SHA-256(daily salt ‖ IP ‖ user agent),
   * computed by the analytics Worker. Null when there is none; anything else but 16 lowercase hex
   * characters is stored as "".
   */
  readonly visitorHash: string | null;
  /** Keep the `search` event's `q` (the Worker's SEARCH_TEXT kill switch). Default true. */
  readonly searchText?: boolean;
}

export interface DataPoint {
  readonly indexes: [string];
  readonly blobs: string[];
  readonly doubles: number[];
}

export const BLOB_COLUMNS = [
  "name",
  "site",
  "ui",
  "path",
  "id",
  "k1",
  "k2",
  "k3",
  "country",
  "deviceType",
  "browserName",
  "k4",
  "q",
  "vh",
] as const;
export const DOUBLE_COLUMNS = ["v1", "v2", "weight", "v3"] as const;

/** `blobN`/`doubleN` (1-based, as in Analytics Engine SQL) of a column name. */
export function sqlColumn(col: (typeof BLOB_COLUMNS)[number] | (typeof DOUBLE_COLUMNS)[number]): string {
  const b = (BLOB_COLUMNS as readonly string[]).indexOf(col);
  if (b >= 0) return `blob${b + 1}`;
  return `double${(DOUBLE_COLUMNS as readonly string[]).indexOf(col) + 1}`;
}

/** Per event, prop → SQL column (`blob6`, `double1`, …): the documented map. */
export const COLUMN_MAP: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.fromEntries(
  Object.entries(EVENTS).map(([name, def]) => [
    name,
    Object.fromEntries(Object.entries(def.props as Readonly<Record<string, PropSpec>>).map(([k, s]) => [k, sqlColumn(s.col)])),
  ]),
);

const VH_RE = /^[0-9a-f]{16}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

export type DeviceType = "desktop" | "mobile" | "tablet" | "";

/** Device type and browser name from a user agent; nothing else of it is kept. */
export function parseUA(ua: string | null): { deviceType: DeviceType; browserName: string } {
  if (ua === null || ua.trim() === "") return { deviceType: "", browserName: "" };
  const deviceType: DeviceType = /ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(ua)
    ? "tablet"
    : /mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(ua)
      ? "mobile"
      : "desktop";
  const browserName = /edg(e|a|ios)?\//i.test(ua)
    ? "Edge"
    : /opr\/|opera/i.test(ua)
      ? "Opera"
      : /samsungbrowser\//i.test(ua)
        ? "Samsung Internet"
        : /firefox\/|fxios\//i.test(ua)
          ? "Firefox"
          : /chrome\/|crios\/|chromium\//i.test(ua)
            ? "Chrome"
            : /safari\//i.test(ua)
              ? "Safari"
              : "Other";
  return { deviceType, browserName };
}

/** The Analytics Engine point of one event (layout in the module doc). */
export function toPoint(event: Event, ctx: PointContext): DataPoint {
  if (!isSiteId(ctx.site)) throw new Error(`@emunas/analytics: unknown site ${JSON.stringify(ctx.site)}`);
  const cols: Partial<Record<Column, string | number>> = {};
  const specs = EVENTS[event.n].props as Readonly<Record<string, PropSpec>>;
  const values = event as unknown as Readonly<Record<string, unknown>>;
  for (const [key, spec] of Object.entries(specs)) {
    const v = values[key];
    if (v === undefined) continue;
    if (spec.t === "text" && ctx.searchText === false) continue;
    cols[spec.col] = typeof v === "boolean" ? (v ? 1 : 0) : typeof v === "number" ? v : String(v);
  }
  const str = (c: Column): string => {
    const v = cols[c];
    return typeof v === "string" ? v : "";
  };
  const num = (c: Column): number => {
    const v = cols[c];
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
  };
  const country = ctx.country !== null && COUNTRY_RE.test(ctx.country) ? ctx.country : "";
  const { deviceType, browserName } = parseUA(ctx.ua);
  const vh = ctx.visitorHash !== null && VH_RE.test(ctx.visitorHash) ? ctx.visitorHash : "";
  const ui = ctx.ui !== null && isUiLang(ctx.ui) ? ctx.ui : "";
  return {
    indexes: [ctx.site],
    blobs: [
      event.n,
      ctx.site,
      ui,
      event.p,
      str("id"),
      str("k1"),
      str("k2"),
      str("k3"),
      country,
      deviceType,
      browserName,
      str("k4"),
      str("q"),
      vh,
    ],
    doubles: [num("v1"), num("v2"), 1, num("v3")],
  };
}
