/**
 * The stats origin for the CSP, from the same helper the site builds use (D2/D9), so the built
 * JS and the CSP can't disagree: an origin only under the direct transport (option A), null for
 * the same-origin path (option B), `off` or an unset value outside a deploy build.
 *
 * The only file of this package that imports `@emunas/links`, so `index.ts` stays dependency-free.
 * It also gives the Library origin for home's `form-action` (`libraryOriginFromEnv`).
 */
import { isDeployBuild, productionHosts, siteHostsFromEnv, statsCspSource, statsTarget } from "@emunas/links";

export function statsOriginFromEnv(env: Readonly<Record<string, string | undefined>>): string | null {
  return statsCspSource(statsTarget(env));
}

const HOST_VARS = ["EMUNAS_DOMAIN", "EMUNAS_WORKERS_SUBDOMAIN", "EMUNAS_QUIET_ORIGIN", "EMUNAS_LIVE_ORIGIN"] as const;

/** The domain of the dev placeholder hosts, as home's build uses it (apps/home/src/lib/site-env.ts). */
export const PLACEHOLDER_DOMAIN = "example.invalid";

/**
 * The Library's origin from the same host settings the site builds read, so the search form's
 * target and the CSP can't disagree: `siteHostsFromEnv`, or without configured hosts (dev and PR
 * builds) the placeholder Library host the build links to. A deploy build (`CI` and
 * `EMUNAS_DEPLOY`) without hosts fails, as the build itself does.
 */
export function libraryOriginFromEnv(env: Readonly<Record<string, string | undefined>>): string {
  if (HOST_VARS.some((k) => (env[k] ?? "").trim() !== "")) return siteHostsFromEnv(env).quiet;
  if (isDeployBuild(env)) throw new Error("no site hosts configured; set EMUNAS_DOMAIN or EMUNAS_WORKERS_SUBDOMAIN (the Library origin for form-action)");
  return productionHosts(PLACEHOLDER_DOMAIN).quiet;
}
