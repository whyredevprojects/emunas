/**
 * The stats origin for the CSP, from the same helper the site builds use (D2/D9), so the built
 * JS and the CSP can't disagree: an origin only under the direct transport (option A), null for
 * the same-origin path (option B), `off` or an unset value outside a deploy build.
 *
 * The only file of this package that imports `@emunas/links`, so `index.ts` stays dependency-free.
 */
import { statsCspSource, statsTarget } from "@emunas/links";

export function statsOriginFromEnv(env: Readonly<Record<string, string | undefined>>): string | null {
  return statsCspSource(statsTarget(env));
}
