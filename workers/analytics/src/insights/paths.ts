/** The dashboard's path on stats.<domain>. Counterscale has no route under it. */
export const INSIGHTS_PATH = "/insights";
/** `/insights/events/<name>`: one event's breakdowns. */
export const EVENT_PATH_RE = /^\/insights\/events\/([a-z_]{1,40})\/?$/;
