/** The spoken-language control and the emptied-list note (SpokenPref.astro, SpokenEmpty.astro) in every edition. */
import { UI_LANGS } from "@emunas/i18n";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, describe, expect, it } from "vitest";
import SpokenEmpty from "../src/components/SpokenEmpty.astro";
import SpokenPref from "../src/components/SpokenPref.astro";
import { SPOKEN_PREFS } from "../src/lib/spoken.ts";

describe("components", () => {
  let container: AstroContainer;
  beforeAll(async () => {
    container = await AstroContainer.create();
  });

  it("renders the control hidden, All pressed, labelled in every edition", async () => {
    const want = { en: ["Shiurim in:", "All", "Yiddish", "English"], yi: ["שיעורים אויף:", "אלע", "אידיש", "ענגליש"], he: ["שפת השיעור:", "הכול", "אידיש", "אנגלית"] };
    for (const ed of UI_LANGS) {
      const html = await container.renderToString(SpokenPref, { props: { ed } });
      expect(html).toMatch(/<div class="spoken-pref" role="group" aria-labelledby="spoken-pref-label" data-spoken-pref[^>]* hidden/);
      const buttons = [...html.matchAll(/<button type="button" data-lang-set="(\w+)" aria-pressed="(\w+)"[^>]*>([^<]*)<\/button>/g)];
      expect(buttons.map((m) => m[1])).toEqual([...SPOKEN_PREFS]);
      expect(buttons.map((m) => m[2])).toEqual(["true", "false", "false"]);
      const words = want[ed];
      expect(html).toContain(words[0]);
      expect(buttons.map((m) => m[3])).toEqual(words.slice(1));
    }
  });

  it("renders a note only for the languages a list lacks", async () => {
    const yi = await container.renderToString(SpokenEmpty, { props: { ed: "en", langs: "yi" } });
    expect(yi).toContain('data-for="en"');
    expect(yi).not.toContain('data-for="yi"');
    expect(yi).toContain("No shiurim in English here.");
    expect(yi).toMatch(/<button type="button" class="lang-empty-all" data-lang-set="both"[^>]*>Show all<\/button>/);
    expect(await container.renderToString(SpokenEmpty, { props: { ed: "en", langs: "en yi" } })).not.toContain("lang-empty");
    const all = await container.renderToString(SpokenEmpty, { props: { ed: "he", langs: "" } });
    expect(all).toContain("אין כאן שיעורים באנגלית.");
    expect(all).toContain("אין כאן שיעורים באידיש.");
    const yiEd = await container.renderToString(SpokenEmpty, { props: { ed: "yi", langs: "en" } });
    expect(yiEd).toContain("דא זענען נישטא קיין שיעורים אויף אידיש.");
  });
});

