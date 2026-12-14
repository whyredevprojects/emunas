/**
 * The one `_headers` renderer for every site (Library, Analyze, home). The app build copies its
 * `public/_headers` template into the asset directory; this fills in the placeholders and checks
 * the result against the Workers `_headers` limits (100 rules, 2,000 characters per line).
 *
 * Placeholders:
 * - `{{EMUNAS_MEDIA_ORIGIN}}`: the media host (Amendment A1: audio is served from `media.<domain>`,
 *   so CSP `media-src`/`connect-src` must name it). Required when the template has it, unless
 *   `allowMissing` is set (PR previews, local checks): then it is removed and the CSP allows only
 *   'self' for media.
 * - `{{EMUNAS_STATS_ORIGIN}}`: the analytics collector origin, only under the direct transport
 *   (option A). Always optional: with no origin it is removed with the space before it, so the
 *   CSP stays `connect-src 'self'`. It may only stand in a `connect-src` directive.
 *
 * Pure: no Node APIs. The command-line wrapper is `cli.ts`.
 */

export const MEDIA_ORIGIN_PLACEHOLDER = "{{EMUNAS_MEDIA_ORIGIN}}";
export const STATS_ORIGIN_PLACEHOLDER = "{{EMUNAS_STATS_ORIGIN}}";
export const MAX_RULES = 100;
export const MAX_LINE = 2000;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Validates an origin for a CSP source list and returns it normalised (`https://host[:port]`, no
 * slash). https only (http only for localhost); no path, query, fragment or credentials. `label`
 * names the setting in error messages.
 */
export function parseCspOrigin(raw: string, label: string): string {
  const value = raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} is not a URL`);
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error(`${label} must use https (http only for localhost)`);
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error(`${label} must be an origin only (no path, query, fragment or credentials)`);
  }
  if (/[\s;,'"]/.test(value)) throw new Error(`${label} contains characters not allowed in a CSP source`);
  return url.origin;
}

/** Validates a media origin (`EMUNAS_MEDIA_ORIGIN`). */
export function parseMediaOrigin(raw: string): string {
  return parseCspOrigin(raw, "EMUNAS_MEDIA_ORIGIN");
}

/** Validates a stats collector origin (from `EMUNAS_STATS_URL`). */
export function parseStatsOrigin(raw: string): string {
  return parseCspOrigin(raw, "the stats origin (EMUNAS_STATS_URL)");
}

export interface HeaderRule {
  pattern: string;
  headers: [name: string, value: string][];
}

/** Parses a `_headers` file; throws on malformed lines and on the platform limits. */
export function parseHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const n = i + 1;
    if (line.length > MAX_LINE) throw new Error(`_headers line ${n} is longer than ${MAX_LINE} characters`);
    if (line.trim() === "" || line.trimStart().startsWith("#")) return;
    if (/^\s/.test(line)) {
      const rule = rules.at(-1);
      if (!rule) throw new Error(`_headers line ${n}: header before any URL pattern`);
      const detach = /^\s+!\s*([A-Za-z0-9-]+)\s*$/.exec(line);
      if (detach) {
        rule.headers.push([`!${detach[1]!}`, ""]);
        return;
      }
      const m = /^\s+([A-Za-z0-9-]+):\s*(.*)$/.exec(line);
      if (!m) throw new Error(`_headers line ${n}: expected "Name: value" or "! Name"`);
      rule.headers.push([m[1]!, m[2]!.trim()]);
      return;
    }
    const pattern = line.trim();
    if (!pattern.startsWith("/") && !pattern.startsWith("https://")) {
      throw new Error(`_headers line ${n}: URL pattern must start with / or https://`);
    }
    rules.push({ pattern, headers: [] });
  });
  if (rules.length > MAX_RULES) throw new Error(`_headers has ${rules.length} rules (max ${MAX_RULES})`);
  for (const r of rules) if (r.headers.length === 0) throw new Error(`_headers rule ${r.pattern} has no headers`);
  return rules;
}

export interface RenderOptions {
  /** `EMUNAS_MEDIA_ORIGIN`. Required when the template has its placeholder, unless `allowMissing`. */
  mediaOrigin: string | undefined;
  /** Remove a missing media origin's placeholder instead of failing. */
  allowMissing?: boolean;
  /** The stats collector origin (`statsCspSource(statsTarget(env))`); null or absent removes the placeholder. */
  statsOrigin?: string | null;
}

/** Removes a placeholder and the space before it: `connect-src 'self' {{…}};` → `connect-src 'self';`. */
function drop(text: string, placeholder: string): string {
  return text.split(` ${placeholder}`).join("").split(placeholder).join("");
}

/** Throws unless every occurrence of the stats placeholder stands in a `connect-src` directive. */
function checkStatsPlacement(template: string): void {
  for (const line of template.split(/\r?\n/)) {
    if (!line.includes(STATS_ORIGIN_PLACEHOLDER) || line.trimStart().startsWith("#")) continue;
    const value = line.replace(/^\s+[A-Za-z0-9-]+:\s*/, "");
    for (const directive of value.split(";")) {
      if (directive.includes(STATS_ORIGIN_PLACEHOLDER) && directive.trim().split(/\s+/)[0] !== "connect-src") {
        throw new Error(`_headers: ${STATS_ORIGIN_PLACEHOLDER} may only stand in a connect-src directive`);
      }
    }
  }
}

export function renderHeaders(template: string, opts: RenderOptions): string {
  let out = template;

  if (out.includes(MEDIA_ORIGIN_PLACEHOLDER)) {
    const media = opts.mediaOrigin?.trim() ?? "";
    if (media === "") {
      if (!opts.allowMissing) throw new Error("EMUNAS_MEDIA_ORIGIN is not set");
      out = drop(out, MEDIA_ORIGIN_PLACEHOLDER);
    } else {
      out = out.split(MEDIA_ORIGIN_PLACEHOLDER).join(parseMediaOrigin(media));
    }
  }

  const stats = opts.statsOrigin?.trim() ?? "";
  // Validate the origin even when the template has no placeholder, so a bad setting never passes silently.
  const statsOrigin = stats === "" ? null : parseStatsOrigin(stats);
  if (out.includes(STATS_ORIGIN_PLACEHOLDER)) {
    checkStatsPlacement(out);
    out = statsOrigin === null ? drop(out, STATS_ORIGIN_PLACEHOLDER) : out.split(STATS_ORIGIN_PLACEHOLDER).join(statsOrigin);
  }

  const left = /\{\{[A-Z0-9_]+\}\}/.exec(out);
  if (left) throw new Error(`_headers still contains the placeholder ${left[0]}`);
  parseHeaders(out);
  return out;
}
