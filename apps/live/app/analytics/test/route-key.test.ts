import { UI_LANGS } from "@emunas/i18n";
import { describe, expect, it } from "vitest";
import { UI_CHILD_ROUTES } from "../../routes.ts";
import { NOT_FOUND_ROUTE, ROUTE_TEMPLATES, routeKeyOf } from "../route-key.ts";

describe("routeKeyOf", () => {
  it("lists exactly the routes under /:ui/ (app/routes.ts)", () => {
    const paths = UI_CHILD_ROUTES.map((r) => (r.index ? "index" : r.path!)).filter((p) => p !== "*");
    expect([...ROUTE_TEMPLATES]).toEqual(paths);
  });

  it("maps a page to its template, in every interface language", () => {
    for (const ui of UI_LANGS) {
      expect(routeKeyOf(`/${ui}/`)).toBe("index");
      expect(routeKeyOf(`/${ui}`)).toBe("index");
      expect(routeKeyOf(`/${ui}/s/yi-tanya-1-01`)).toBe("s/:shiurId");
      expect(routeKeyOf(`/${ui}/seforim/bereishis/6`)).toBe("seforim/:workId/:chapter");
      expect(routeKeyOf(`/${ui}/shelf`)).toBe("shelf");
      expect(routeKeyOf(`/${ui}/shelf/queue`)).toBe("shelf/:section");
      expect(routeKeyOf(`/${ui}/nothing/here/at/all`)).toBe(NOT_FOUND_ROUTE);
    }
  });

  it("is null outside /:ui/", () => {
    expect(routeKeyOf("/")).toBeNull();
    expect(routeKeyOf("/fr/s/x")).toBeNull();
  });
});
