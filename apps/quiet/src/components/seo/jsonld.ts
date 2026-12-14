/**
 * Structured data (schema.org JSON-LD) for search engines on Library pages: pure builders, and the
 * serializer that makes a payload safe inside `<script type="application/ld+json">` (rendered by
 * Seo.astro through layouts/Base.astro's `jsonLd` prop).
 *
 * Types:
 * - shiur page: `PodcastEpisode` with its playable recordings as `associatedMedia` (one
 *   `AudioObject` each, in playback order), plus a
 *   `BreadcrumbList` mirroring the visible breadcrumb. schema.org models a recorded talk published
 *   as a numbered set of audio files as an episode (`Episode` → `PodcastEpisode`), with the file
 *   as its `MediaObject`; a bare `AudioObject` would describe only the file, with no series to be
 *   part of. Google offers no rich result for audio episodes today (its podcast features read RSS,
 *   not JSON-LD), so the choice follows schema.org. `BreadcrumbList` is a type Google reads.
 * - series page: `PodcastSeries` (the parent type that `partOfSeries` on an episode points to).
 * - root chooser `/`: `WebSite` with the site name (and the other editions' names as
 *   `alternateName`). Google reads the site name only from the home of a domain or subdomain,
 *   which for Library is this page.
 * - edition home: `WebSite` for the edition, with a `SearchAction` into its search page (`?q=`,
 *   the parameter scripts/search.ts reads). This is plain schema.org description of the site:
 *   Google retired the sitelinks search box in 2024 and does not use the `SearchAction`.
 *
 * Seo.astro emits nothing on pages without a canonical URL (noindex pages and builds with
 * placeholder hosts), as head.ts does for the canonical itself.
 *
 * Input is the public contract only (`PublicShiur`, the page's own shown text); nothing from the
 * transcripts. No `datePublished`: the corpus knows only a Hebrew year, which spans two civil years,
 * so no date is invented.
 */
import type { PublicShiur } from "@emunas/corpus/public";
import { formatQuiet } from "@emunas/links";
import { playableUrl } from "../../lib/audio.ts";
import type { Ed } from "../../lib/edition.ts";
import type { Crumb } from "../../lib/nav.ts";

/** One JSON-LD node (an object with `@context` and `@type`). */
export type JsonLd = { readonly "@context": "https://schema.org"; readonly "@type": string } & Readonly<Record<string, unknown>>;

const CONTEXT = "https://schema.org" as const;

/** The speaker, the same on every shiur. */
export const MASHGIACH = {
  "@type": "Person",
  name: "Rabbi Moshe Wolfson",
  alternateName: ['Harav Moshe Wolfson zt"l', 'הגה"צ רבי משה וולפסון זצ"ל'],
} as const;

/**
 * JSON for a `<script type="application/ld+json">` body. `<`, `>` and `&` become `<`, `>`
 * and `&` (so `</script>` or `<!--` in a title cannot end or alter the block), and U+2028/U+2029
 * are escaped too. The result is still the same JSON value.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** ISO 8601 duration (`PT1H2M3S`) for whole seconds; null for a missing or non-positive length. */
export function isoDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${r || (!h && !m) ? `${r}S` : ""}`;
}

/** Drops keys whose value is null, undefined, "" or an empty array. */
function compact<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)),
  ) as T;
}

export interface ShiurJsonLdInput {
  readonly ed: Ed;
  readonly shiur: PublicShiur;
  /** Absolute origin of the Library site (`https://library.emunas.com`). */
  readonly origin: string;
  /** The one-liner as the page shows it, or null when the page shows none. */
  readonly description: string | null;
  /** The series title as the page shows it (the series crumb), for `partOfSeries`. */
  readonly seriesName?: string | null;
}

/** `PodcastEpisode` for a shiur page. */
export function shiurJsonLd(input: ShiurJsonLdInput): JsonLd {
  const { ed, shiur, origin } = input;
  const url = origin + formatQuiet({ kind: "shiur", ed, id: shiur.id }, {}, { bare: true });
  const duration = isoDuration(shiur.duration);
  const media = shiur.recordings.flatMap((rec) => {
    const contentUrl = playableUrl(rec);
    return contentUrl
      ? [compact({ "@type": "AudioObject", contentUrl, encodingFormat: "audio/mpeg", duration: isoDuration(rec.duration), inLanguage: shiur.lang })]
      : [];
  });
  const series = shiur.series;
  return compact({
    "@context": CONTEXT,
    "@type": "PodcastEpisode",
    "@id": `${url}#shiur`,
    url,
    name: shiur.catalog.titleOriginal,
    description: input.description,
    inLanguage: shiur.lang,
    duration,
    episodeNumber: series?.order ?? null,
    author: MASHGIACH,
    associatedMedia: media,
    partOfSeries: series
      ? compact({
          "@type": "PodcastSeries",
          "@id": `${origin}${formatQuiet({ kind: "series", ed, id: series.id })}#series`,
          url: origin + formatQuiet({ kind: "series", ed, id: series.id }),
          name: input.seriesName ?? null,
        })
      : null,
  });
}

/**
 * `BreadcrumbList` mirroring the visible breadcrumb: the last crumb (the page) gets `pageUrl`, a
 * linked crumb its absolute URL, and a crumb without a link no `item`.
 */
export function breadcrumbJsonLd(crumbs: readonly Crumb[], origin: string, pageUrl: string): JsonLd {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) =>
      compact({
        "@type": "ListItem",
        position: i + 1,
        name: c.label,
        item: i === crumbs.length - 1 ? pageUrl : c.href ? origin + c.href : null,
      }),
    ),
  };
}

export interface SeriesJsonLdInput {
  readonly ed: Ed;
  readonly id: string;
  readonly origin: string;
  /** The series title as the page shows it. */
  readonly name: string;
  /** The overview as the page shows it, or null when the page has none. */
  readonly description: string | null;
  /** Spoken language of the series. */
  readonly lang: string;
}

/** `PodcastSeries` for a series page. */
export function seriesJsonLd(input: SeriesJsonLdInput): JsonLd {
  const url = input.origin + formatQuiet({ kind: "series", ed: input.ed, id: input.id });
  return compact({
    "@context": CONTEXT,
    "@type": "PodcastSeries",
    "@id": `${url}#series`,
    url,
    name: input.name,
    description: input.description,
    inLanguage: input.lang,
    author: MASHGIACH,
  });
}

/** The search page's query parameter (scripts/search.ts reads `q`). */
export const SEARCH_PARAM = "q";

/** `WebSite` for the root chooser `/`: the site name, with the editions' other names as alternates. */
export function rootWebsiteJsonLd(input: {
  readonly origin: string;
  readonly name: string;
  readonly alternateNames: readonly string[];
  readonly description: string;
  readonly languages: readonly string[];
}): JsonLd {
  const url = `${input.origin}/`;
  const alternateName = [...new Set(input.alternateNames)].filter((n) => n !== input.name);
  return compact({
    "@context": CONTEXT,
    "@type": "WebSite",
    "@id": `${url}#website`,
    url,
    name: input.name,
    alternateName,
    description: input.description,
    inLanguage: [...input.languages],
  });
}

/** `WebSite` with a `SearchAction` for an edition home. */
export function websiteJsonLd(input: { readonly ed: Ed; readonly origin: string; readonly name: string; readonly description: string }): JsonLd {
  const { ed, origin } = input;
  return {
    "@context": CONTEXT,
    "@type": "WebSite",
    "@id": `${origin}${formatQuiet({ kind: "home", ed })}#website`,
    url: origin + formatQuiet({ kind: "home", ed }),
    name: input.name,
    description: input.description,
    inLanguage: ed,
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${origin}${formatQuiet({ kind: "search", ed })}?${SEARCH_PARAM}={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };
}
