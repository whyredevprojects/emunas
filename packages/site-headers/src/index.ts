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
 * - `{{EMUNAS_LIBRARY_ORIGIN}}`: the Library's origin (from the site hosts, `hostsFromEnv` of
 *   `@emunas/links`), for home's search field, a form that submits to the Library's search page.
 *   It may only stand in a `form-action` directive. The CLI always passes one: without configured
 *   hosts the placeholder Library the dev build links to, and a deploy build without hosts fails
 *   (stats-env.ts `libraryOriginFromEnv`). Rendered without one, it is removed: `form-action 'self'`.
 *
 * Pure: no Node APIs. The command-line wrapper is `cli.ts`.
 */

export const MEDIA_ORIGIN_PLACEHOLDER = "{{EMUNAS_MEDIA_ORIGIN}}";
export const STATS_ORIGIN_PLACEHOLDER = "{{EMUNAS_STATS_ORIGIN}}";
export const LIBRARY_ORIGIN_PLACEHOLDER = "{{EMUNAS_LIBRARY_ORIGIN}}";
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

/** Validates the Library's origin (from the site hosts). */
export function parseLibraryOrigin(raw: string): string {
  return parseCspOrigin(raw, "the Library origin (EMUNAS_DOMAIN, EMUNAS_WORKERS_SUBDOMAIN or EMUNAS_QUIET_ORIGIN)");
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
  /** The Library's origin; null or absent removes the placeholder. */
  libraryOrigin?: string | null;
}

/** Removes a placeholder and the space before it: `connect-src 'self' {{…}};` → `connect-src 'self';`. */
function drop(text: string, placeholder: string): string {
  return text.split(` ${placeholder}`).join("").split(placeholder).join("");
}

/** Throws unless every occurrence of `placeholder` stands in a `directive` directive. */
function checkPlacement(template: string, placeholder: string, directiveName: string): void {
  for (const line of template.split(/\r?\n/)) {
    if (!line.includes(placeholder) || line.trimStart().startsWith("#")) continue;
    const value = line.replace(/^\s+[A-Za-z0-9-]+:\s*/, "");
    for (const directive of value.split(";")) {
      if (directive.includes(placeholder) && directive.trim().split(/\s+/)[0] !== directiveName) {
        throw new Error(`_headers: ${placeholder} may only stand in a ${directiveName} directive`);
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
    checkPlacement(out, STATS_ORIGIN_PLACEHOLDER, "connect-src");
    out = statsOrigin === null ? drop(out, STATS_ORIGIN_PLACEHOLDER) : out.split(STATS_ORIGIN_PLACEHOLDER).join(statsOrigin);
  }

  if (out.includes(LIBRARY_ORIGIN_PLACEHOLDER)) {
    checkPlacement(out, LIBRARY_ORIGIN_PLACEHOLDER, "form-action");
    const library = opts.libraryOrigin?.trim() ?? "";
    out = library === "" ? drop(out, LIBRARY_ORIGIN_PLACEHOLDER) : out.split(LIBRARY_ORIGIN_PLACEHOLDER).join(parseLibraryOrigin(library));
  }

  const left = /\{\{[A-Z0-9_]+\}\}/.exec(out);
  if (left) throw new Error(`_headers still contains the placeholder ${left[0]}`);
  parseHeaders(out);
  return out;
}
