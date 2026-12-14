/**
 * Structured data builders (../jsonld.ts): safe serialization, ISO durations, omitted fields, how
 * the speaker is named, and the shape of each node type.
 */
import type { PublicShiur } from "@emunas/corpus/public";
import { describe, expect, it } from "vitest";
import {
  MASHGIACH,
  breadcrumbJsonLd,
  isoDuration,
  rootWebsiteJsonLd,
  serializeJsonLd,
  seriesJsonLd,
  shiurJsonLd,
  websiteJsonLd,
} from "../jsonld.ts";

const ORIGIN = "https://library.emunas.example";

function shiur(over: Partial<PublicShiur> = {}): PublicShiur {
  return {
    id: "yi-tanya-1-01",
    rev: "r",
    lang: "yi",
    category: "tanya",
    catalog: {
      source: "pocket",
      sectionId: "tanya",
      sectionTitle: "תניא",
      n: null,
      page: null,
      titleOriginal: "תניא פרק א",
      subTitle: null,
      derived: {},
      note: null,
      topics: [],
    },
    parsha: null,
    zman: null,
    perek: null,
    years: [5745],
    series: { id: "tanya-1", order: 1, count: 12 },
    pathNotes: [],
    duration: 3723,
    recordings: [
      { id: "r1", offset: 0, duration: 3000, audioUrl: "https://media.example.org/a%20b.mp3", cleanedUrl: null },
      { id: "r2", offset: 3000, duration: 23, audioUrl: "https://media.example.org/c.WMA", cleanedUrl: null },
      { id: "r3", offset: 3023, duration: 700, audioUrl: "https://media.example.org/d.mp3", cleanedUrl: null },
    ],
    status: "catalog-only",
    ...over,
  } as unknown as PublicShiur;
}

describe("serializeJsonLd", () => {
  it("escapes <, > and & so the payload cannot close or alter the script element", () => {
    const out = serializeJsonLd({ name: "</script><!-- a & b -->", sep: "\u2028" });
    expect(out).not.toMatch(/[<>&\u2028]/);
    expect(out).toContain("\\u003c/script\\u003e");
    expect(JSON.parse(out)).toEqual({ name: "</script><!-- a & b -->", sep: "\u2028" });
  });
});

describe("isoDuration", () => {
  it("writes ISO 8601 durations and omits missing ones", () => {
    expect(isoDuration(3723)).toBe("PT1H2M3S");
    expect(isoDuration(3600)).toBe("PT1H");
    expect(isoDuration(59.6)).toBe("PT1M");
    expect(isoDuration(42)).toBe("PT42S");
    expect(isoDuration(0)).toBeNull();
    expect(isoDuration(Number.NaN)).toBeNull();
  });
});

describe("the speaker", () => {
  it('is Rabbi Moshe Wolfson, with Harav Moshe Wolfson zt"l and the Hebrew title as alternate names', () => {
    expect(MASHGIACH).toEqual({
      "@type": "Person",
      name: "Rabbi Moshe Wolfson",
      alternateName: ['Harav Moshe Wolfson zt"l', 'הגה"צ רבי משה וולפסון זצ"ל'],
    });
    expect(JSON.stringify(MASHGIACH)).not.toMatch(/shlit|שליט|the Rav\b/i);
  });
});

describe("shiurJsonLd", () => {
  it("builds a PodcastEpisode from the public shiur", () => {
    const node = shiurJsonLd({ ed: "en", shiur: shiur(), origin: ORIGIN, description: "One line.", seriesName: "Tanya" });
    expect(node).toEqual({
      "@context": "https://schema.org",
      "@type": "PodcastEpisode",
      "@id": `${ORIGIN}/en/shiur/yi-tanya-1-01/#shiur`,
      url: `${ORIGIN}/en/shiur/yi-tanya-1-01/`,
      name: "תניא פרק א",
      description: "One line.",
      inLanguage: "yi",
      duration: "PT1H2M3S",
      episodeNumber: 1,
      author: MASHGIACH,
      // every playable recording, in order (r2 is not playable)
      associatedMedia: [
        { "@type": "AudioObject", contentUrl: "https://media.example.org/a%20b.mp3", encodingFormat: "audio/mpeg", duration: "PT50M", inLanguage: "yi" },
        { "@type": "AudioObject", contentUrl: "https://media.example.org/d.mp3", encodingFormat: "audio/mpeg", duration: "PT11M40S", inLanguage: "yi" },
      ],
      partOfSeries: {
        "@type": "PodcastSeries",
        "@id": `${ORIGIN}/en/series/tanya-1/#series`,
        url: `${ORIGIN}/en/series/tanya-1/`,
        name: "Tanya",
      },
    });
  });

  it("omits what is not known: date, description, series, unplayable media", () => {
    const node = shiurJsonLd({
      ed: "yi",
      shiur: shiur({ series: null, recordings: [{ id: "r1", offset: 0, duration: 10, audioUrl: "https://m.example.org/x.WMA", cleanedUrl: null }] as unknown as PublicShiur["recordings"] }),
      origin: ORIGIN,
      description: null,
    });
    expect(Object.keys(node).sort()).toEqual(["@context", "@id", "@type", "author", "duration", "inLanguage", "name", "url"]);
    expect(node).not.toHaveProperty("datePublished");
  });

  it("names the series by URL only when the page shows no series name", () => {
    const node = shiurJsonLd({ ed: "he", shiur: shiur(), origin: ORIGIN, description: null, seriesName: null });
    expect(node["partOfSeries"]).toEqual({ "@type": "PodcastSeries", "@id": `${ORIGIN}/he/series/tanya-1/#series`, url: `${ORIGIN}/he/series/tanya-1/` });
  });
});

describe("breadcrumbJsonLd", () => {
  it("gives a crumb without a link no item", () => {
    const node = breadcrumbJsonLd([{ label: "A", href: "/en/contents/" }, { label: "B" }, { label: "C" }], ORIGIN, `${ORIGIN}/en/x/`);
    expect(node["itemListElement"]).toEqual([
      { "@type": "ListItem", position: 1, name: "A", item: `${ORIGIN}/en/contents/` },
      { "@type": "ListItem", position: 2, name: "B" },
      { "@type": "ListItem", position: 3, name: "C", item: `${ORIGIN}/en/x/` },
    ]);
  });

  it("mirrors the crumbs, the last one pointing at the page", () => {
    const node = breadcrumbJsonLd(
      [{ label: "Contents", href: "/en/contents/" }, { label: "Tanya", href: "/en/section/tanya/" }, { label: "תניא פרק א" }],
      ORIGIN,
      `${ORIGIN}/en/shiur/x/`,
    );
    expect(node["@type"]).toBe("BreadcrumbList");
    expect(node["itemListElement"]).toEqual([
      { "@type": "ListItem", position: 1, name: "Contents", item: `${ORIGIN}/en/contents/` },
      { "@type": "ListItem", position: 2, name: "Tanya", item: `${ORIGIN}/en/section/tanya/` },
      { "@type": "ListItem", position: 3, name: "תניא פרק א", item: `${ORIGIN}/en/shiur/x/` },
    ]);
  });
});

describe("seriesJsonLd", () => {
  it("builds a PodcastSeries and drops a missing description", () => {
    const node = seriesJsonLd({ ed: "yi", id: "tanya-1", origin: ORIGIN, name: "תניא", description: null, lang: "yi" });
    expect(node).toEqual({
      "@context": "https://schema.org",
      "@type": "PodcastSeries",
      "@id": `${ORIGIN}/yi/series/tanya-1/#series`,
      url: `${ORIGIN}/yi/series/tanya-1/`,
      name: "תניא",
      inLanguage: "yi",
      author: MASHGIACH,
    });
  });
});

describe("rootWebsiteJsonLd", () => {
  it("names the site at the root, with the other editions' distinct names as alternates", () => {
    const node = rootWebsiteJsonLd({
      origin: ORIGIN,
      name: "Library — Shiurim",
      alternateNames: ["ספריה — שיעורים", "Library — Shiurim", "ספריה — שיעורים"],
      description: "d",
      languages: ["yi", "he", "en"],
    });
    expect(node).toEqual({
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${ORIGIN}/#website`,
      url: `${ORIGIN}/`,
      name: "Library — Shiurim",
      alternateName: ["ספריה — שיעורים"],
      description: "d",
      inLanguage: ["yi", "he", "en"],
    });
    expect(node).not.toHaveProperty("potentialAction");
  });
});

describe("websiteJsonLd", () => {
  it("points the SearchAction at the edition's search page with ?q=", () => {
    const node = websiteJsonLd({ ed: "he", origin: ORIGIN, name: "Library", description: "d" });
    expect(node["@type"]).toBe("WebSite");
    expect(node["url"]).toBe(`${ORIGIN}/he/`);
    expect(node["inLanguage"]).toBe("he");
    expect(node["potentialAction"]).toEqual({
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${ORIGIN}/he/search/?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    });
  });
});
