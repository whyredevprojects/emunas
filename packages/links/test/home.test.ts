import { UI_LANGS } from "@emunas/i18n";
import { describe, expect, it } from "vitest";
import {
  HOME_DEFAULT_LANG,
  HOME_PRIVACY_PAGE,
  homeLangOf,
  homePageOf,
  homePath,
  homePrivacyUrl,
  productionHosts,
  switchHomeLang,
} from "../src/index.ts";

describe("home paths", () => {
  it("puts the default language at the root and every other UI language under its code", () => {
    expect(HOME_DEFAULT_LANG).toBe("en");
    expect(homePath(HOME_DEFAULT_LANG, "/about/")).toBe("/about/");
    expect(homePath("he", "/about/")).toBe("/he/about/");
    expect(homePath("yi", "/")).toBe("/yi/");
    for (const l of UI_LANGS) expect(homePath(l, "/x/")).toBe(l === HOME_DEFAULT_LANG ? "/x/" : `/${l}/x/`);
  });

  it("rejects pages that are not bare root-relative paths", () => {
    expect(() => homePath("he", "about/")).toThrow(TypeError);
    expect(() => homePath("en", "/about/?q=1")).toThrow(TypeError);
    expect(() => homePath("en", "/about/#x")).toThrow(TypeError);
    expect(() => homePageOf("he/about/")).toThrow(TypeError);
  });

  it("parses a path back into its language and page", () => {
    expect(homeLangOf("/he/about/")).toBe("he");
    expect(homeLangOf("/yi")).toBe("yi");
    expect(homeLangOf("/about/")).toBe(HOME_DEFAULT_LANG);
    expect(homeLangOf("/hebrew/")).toBe(HOME_DEFAULT_LANG);
    expect(homePageOf("/yi/")).toBe("/");
    expect(homePageOf("/yi")).toBe("/");
    expect(homePageOf("/yi/essays/")).toBe("/essays/");
    expect(homePageOf("/hebrew/")).toBe("/hebrew/");
    for (const l of UI_LANGS) {
      expect(homeLangOf(homePath(l, "/about/"))).toBe(l);
      expect(homePageOf(homePath(l, "/about/"))).toBe("/about/");
    }
  });

  it("switches a path to another language", () => {
    expect(switchHomeLang("/about/", "he")).toBe("/he/about/");
    expect(switchHomeLang("/he/about/", "yi")).toBe("/yi/about/");
    expect(switchHomeLang("/he/", HOME_DEFAULT_LANG)).toBe("/");
  });

  it("builds the Privacy page URL on the home origin in every UI language", () => {
    const home = productionHosts("emunas.com").home;
    expect(HOME_PRIVACY_PAGE).toBe("/privacy/");
    expect(homePrivacyUrl(home, "en")).toBe("https://emunas.com/privacy/");
    expect(homePrivacyUrl(home, "yi")).toBe("https://emunas.com/yi/privacy/");
    expect(homePrivacyUrl(home, "he")).toBe("https://emunas.com/he/privacy/");
    for (const l of UI_LANGS) expect(homePrivacyUrl(home, l)).toBe(home + homePath(l, HOME_PRIVACY_PAGE));
  });
});
