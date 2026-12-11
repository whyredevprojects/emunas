/**
 * The "Privacy" link of Analyze's shell links row (cs-plan 00-decisions, owner decisions of
 * 2026-12-11): the Privacy page on the home site, in the current interface language. Analyze has no
 * privacy panel and no opt-out control of its own; the home page has the opt-out.
 *
 * The home origin comes from build config (`VITE_EMUNAS_HOME_ORIGIN`, or `VITE_EMUNAS_DOMAIN` → the
 * apex) and otherwise from the Analyze host itself, by the host scheme of `@emunas/links`
 * (`analyze.<domain>` → `<domain>`, `emunas-live[-staging].<sub>.workers.dev` →
 * `emunas-home[-staging].<sub>.workers.dev`). Null when it cannot be told (local dev): no link.
 */
import { LIVE_SUBDOMAIN, LIVE_WORKER, normalizeOrigin, productionHosts, workersDevHosts } from "@emunas/links";

export interface HomeOriginEnv {
  VITE_EMUNAS_HOME_ORIGIN?: string | undefined;
  VITE_EMUNAS_DOMAIN?: string | undefined;
}

function tryOrigin(fn: () => string): string | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export function homeOrigin(env: HomeOriginEnv, here: { protocol: string; host: string } | null): string | null {
  const explicit = env.VITE_EMUNAS_HOME_ORIGIN?.trim();
  if (explicit) return tryOrigin(() => normalizeOrigin(explicit));
  const domain = env.VITE_EMUNAS_DOMAIN?.trim();
  if (domain) return tryOrigin(() => productionHosts(domain).home);
  if (!here) return null;
  const host = here.host.toLowerCase();
  if (host.startsWith(`${LIVE_SUBDOMAIN}.`)) return tryOrigin(() => productionHosts(host.slice(LIVE_SUBDOMAIN.length + 1)).home);
  const workers = new RegExp(`^${LIVE_WORKER}(-staging)?\\.([a-z0-9-]+)\\.workers\\.dev$`).exec(host);
  if (workers) return tryOrigin(() => workersDevHosts(workers[2]!, workers[1] ? "staging" : "production").home);
  return null;
}

/** The home origin for this build and page. */
export function currentHomeOrigin(): string | null {
  const env = import.meta.env as unknown as HomeOriginEnv;
  const loc = typeof location === "undefined" ? null : location;
  return homeOrigin(env, loc);
}
