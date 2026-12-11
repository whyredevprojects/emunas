/**
 * The route template of a pathname (`s/:shiurId`, `explore`, `index`, …), for `play_start`'s `from`.
 * The list mirrors `UI_CHILD_ROUTES` (app/routes.ts; a unit test keeps them equal) so the client does
 * not import the route config. A template, never the page's ids: those are in the event's path.
 */
import { isUiLang } from "@emunas/i18n";

export const ROUTE_TEMPLATES = [
  "index",
  "s/:shiurId",
  "explore",
  "seforim",
  "seforim/:workId",
  "seforim/:workId/:chapter",
  "maasios",
  "maasios/:storyId",
  "series",
  "series/:seriesId",
  "p/:personId",
  "c/:conceptId",
  "o/:occasionId",
  "t/:topicId",
  "th/:threadId",
  "search",
  "shelf",
  "shelf/:section",
  "pl",
] as const;

/** Any other path under `/:ui/` (the `*` route). */
export const NOT_FOUND_ROUTE = "not-found";

export type RouteKey = (typeof ROUTE_TEMPLATES)[number] | typeof NOT_FOUND_ROUTE;

const SPLIT = ROUTE_TEMPLATES.map((r) => [r, r === "index" ? [] : r.split("/")] as const);

/** The template of `pathname`; null outside `/:ui/`. */
export function routeKeyOf(pathname: string): RouteKey | null {
  const segs = pathname.split("/").filter((s) => s !== "");
  if (!isUiLang(segs[0])) return null;
  const rest = segs.slice(1);
  for (const [key, parts] of SPLIT) {
    if (parts.length === rest.length && parts.every((p, i) => p.startsWith(":") || p === rest[i])) return key;
  }
  return NOT_FOUND_ROUTE;
}
