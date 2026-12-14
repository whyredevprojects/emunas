/**
 * What the catalog pages show (W3.1; concept-quiet §5.1–5.3, tech-quiet §2, §4), computed from the
 * `.corpus/` files that `buildCorpusWithAggregates` writes. Pure: no Node imports, no I/O, so the
 * same functions run in the pages and in the tests.
 *
 * Only catalog fields and the published one-line summary of shiurim with notes are read. Rows of
 * catalog-only shiurim carry no AI text at all. Generated text is picked per edition with its own
 * language (`PickedText`, ../../lib/content.ts): the Hebrew edition shows a Hebrew translation where
 * one exists, else the Yiddish, else the English.
 */
import { calendar as defaultCalendar, LONG_WINDOW_DAYS, OCCASION_LOOKAHEAD_DAYS, type Calendar, type OccasionHit } from "@emunas/calendar";
import type { OccasionShiurRef, ParshaOccasion, SeriesEntry, ZmanOccasion } from "@emunas/corpus/aggregate";
import type { CatalogSource, IndexRow, IndexSection } from "@emunas/corpus/public";
import { SOURCE_LANGS, UI_DIR, hebrewNumeral, hebrewYearParts, pickLocalized, pickText, type AudioLang, type LocalizedText, type PickedText } from "@emunas/i18n";
import { formatQuiet } from "@emunas/links";
import { LANG_SCRIPT } from "@emunas/tokens";
import { shownText } from "../../lib/content.ts";
import { langCounts, weekRowIds } from "../../lib/spoken.ts";
import type { Ed } from "../../lib/edition.ts";
import type { CatalogCorpus } from "./corpus.ts";

// ------------------------------------------------------------------ addresses

const GUIDE: CatalogSource = "pocket-guide-2012";
/** Prefix of the slug of a section of the uncatalogued guide (its ids repeat the guide's: `zmanim`). */
export const UNCATALOGUED_SLUG_PREFIX = "unc-";

/**
 * The address segment of a section. Pocket Guide sections keep their id (`/yi/section/zmanim/`);
 * uncatalogued-guide sections, whose ids repeat the guide's, are always prefixed
 * (`/yi/section/unc-zmanim/`), so an address never depends on which other sections exist.
 */
export function sectionSlug(section: Pick<IndexSection, "source" | "id">): string {
  return section.source === GUIDE ? section.id : `${UNCATALOGUED_SLUG_PREFIX}${section.id}`;
}

/** `/{ed}/section/{slug}/` for a section key (`${source}:${id}`) or section. */
export function sectionHref(ed: Ed, section: Pick<IndexSection, "source" | "id">): string {
  return `/${ed}/section/${encodeURIComponent(sectionSlug(section))}/`;
}

export function seriesHref(ed: Ed, id: string): string {
  return formatQuiet({ kind: "series", ed, id });
}

export function shiurHref(ed: Ed, id: string): string {
  return formatQuiet({ kind: "shiur", ed, id });
}

export function contentsHref(ed: Ed): string {
  return formatQuiet({ kind: "index", ed, index: "contents" });
}

// ------------------------------------------------------------------ rows

export interface CatalogRow {
  readonly id: string;
  readonly href: string;
  /** Spoken language of the shiur (decides the script run of its catalog text). */
  readonly lang: AudioLang;
  readonly status: IndexRow["status"];
  readonly title: string;
  readonly heading: string | null;
  readonly subTitle: string | null;
  readonly parsha: { readonly key: string; readonly raw: string } | null;
  readonly zman: { readonly key: string; readonly raw: string } | null;
  readonly perek: string | null;
  readonly years: readonly number[];
  readonly duration: number;
  /** At least one recording can be played from the media host. */
  readonly playable: boolean;
  /**
   * The one-line summary for the edition (its own language, else the fallback, with the language it
   * is in); only for shiurim with notes (status "full").
   */
  readonly oneLiner: PickedText | null;
}

export function catalogRow(row: IndexRow, ed: Ed, audio: CatalogCorpus["audio"]): CatalogRow {
  const oneLiner = row.status === "full" ? shownText(row.oneLiner, ed) : null;
  return {
    id: row.id,
    href: shiurHref(ed, row.id),
    lang: row.lang,
    status: row.status,
    title: row.catalog.titleOriginal,
    heading: row.catalog.heading ?? null,
    subTitle: row.catalog.subTitle,
    parsha: row.parsha,
    zman: row.zman,
    perek: row.perek,
    years: row.years,
    duration: row.duration,
    playable: row.recordingIds.some((id) => audio[id]?.playable === true),
    oneLiner,
  };
}

/** Index rows by id, memoised per corpus object. */
const rowsCache = new WeakMap<CatalogCorpus, Map<string, IndexRow>>();
export function indexRows(corpus: CatalogCorpus): Map<string, IndexRow> {
  let m = rowsCache.get(corpus);
  if (!m) {
    m = new Map(corpus.index.shiurim.map((r) => [r.id, r]));
    rowsCache.set(corpus, m);
  }
  return m;
}

function rowsOf(corpus: CatalogCorpus, ids: readonly string[], ed: Ed): CatalogRow[] {
  const all = indexRows(corpus);
  const out: CatalogRow[] = [];
  for (const id of ids) {
    const r = all.get(id);
    if (r) out.push(catalogRow(r, ed, corpus.audio));
  }
  return out;
}

// ------------------------------------------------------------------ sections and contents

export interface SectionSummary {
  readonly key: string;
  readonly source: CatalogSource;
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  /** Script direction of the printed section title. */
  readonly dir: "rtl" | "ltr";
  /** Language of most of its shiurim. */
  readonly lang: AudioLang;
  readonly count: number;
  readonly order: number;
  readonly uncatalogued: boolean;
  readonly shiurIds: readonly string[];
}

/**
 * Display names for section titles that the catalog prints as file-system or all-caps labels
 * ("TANYA ENGLISH", "Y 05 Current"), by section key, in every edition (`tsc` reports a missing
 * one). A section not listed here shows its title as catalogued. The Hebrew titles of the Yiddish
 * sections need no entry.
 */
export const SECTION_DISPLAY_NAMES: Readonly<Record<string, Readonly<Record<Ed, string>>>> = {
  "pocket-guide-2012:parsha-en": { en: "Parsha (English)", yi: "פרשת השבוע (ענגליש)", he: "פרשת השבוע (אנגלית)" },
  "pocket-guide-2012:zmanim-en": { en: "Zmanim (English)", yi: "זמנים (ענגליש)", he: "זמנים (אנגלית)" },
  "pocket-guide-2012:miscellaneous-en": { en: "Miscellaneous (English)", yi: "שונות (ענגליש)", he: "שונות (אנגלית)" },
  "pocket-guide-2012:emunah-en": { en: "Emunah (English)", yi: "אמונה (ענגליש)", he: "אמונה (אנגלית)" },
  "pocket-guide-2012:tanya-en": { en: "Tanya (English)", yi: "ספר התניא (ענגליש)", he: "ספר התניא (אנגלית)" },
  "pocket-guide-2012:tefila-en": { en: "Tefilah (English)", yi: "תפילה (ענגליש)", he: "תפילה (אנגלית)" },
  "uncatalogued-guide:shir-hashirim": { en: "Shir Hashirim", yi: "שיר השירים", he: "שיר השירים" },
  "uncatalogued-guide:kedushas-hashabbos": { en: "Kedushas HaShabbos", yi: "קדושת השבת", he: "קדושת השבת" },
  "uncatalogued-guide:simchos": { en: "Simchos", yi: "שמחות", he: "שמחות" },
  "uncatalogued-guide:current": { en: "Shiurim 5769–5773", yi: "שיעורים תשס״ט–תשע״ג", he: "שיעורים תשס״ט–תשע״ג" },
  "uncatalogued-guide:parsha-en": { en: "Parsha (English)", yi: "פרשת השבוע (ענגליש)", he: "פרשת השבוע (אנגלית)" },
  "uncatalogued-guide:zmanim-en": { en: "Zmanim (English)", yi: "זמנים (ענגליש)", he: "זמנים (אנגלית)" },
  "uncatalogued-guide:miscellaneous-en": { en: "Miscellaneous (English)", yi: "שונות (ענגליש)", he: "שונות (אנגלית)" },
  "uncatalogued-guide:emunah-en": { en: "Emunah (English)", yi: "אמונה (ענגליש)", he: "אמונה (אנגלית)" },
  "uncatalogued-guide:tanya-en": { en: "Tanya (English)", yi: "ספר התניא (ענגליש)", he: "ספר התניא (אנגלית)" },
  "uncatalogued-guide:shabbos-tefilah-en": { en: "Shabbos Tefilah (English)", yi: "תפילת שבת (ענגליש)", he: "תפילת שבת (אנגלית)" },
  "uncatalogued-guide:simchos-en": { en: "Simchos (English)", yi: "שמחות (ענגליש)", he: "שמחות (אנגלית)" },
  "uncatalogued-guide:purim-seudos": { en: "Purim Seudos", yi: "פורים סעודות", he: "סעודות פורים" },
};

/** A section title as shown in an edition: its display name, else the title as catalogued. */
export function sectionDisplayTitle(key: string, title: string, ed: Ed): string {
  return SECTION_DISPLAY_NAMES[key]?.[ed] ?? title;
}

/**
 * Every section with at least one in-scope shiur, in catalog order (guide, then uncatalogued
 * guide), titled for the edition. A section whose catalog rows have no recording at all is left
 * out: no shiur page links to it.
 */
export function sectionSummaries(corpus: CatalogCorpus, ed: Ed): SectionSummary[] {
  const meta = new Map(corpus.index.sections.map((s) => [s.key, s]));
  const rows = indexRows(corpus);
  return corpus.sections.sections
    .filter((s) => s.count > 0)
    .map((s) => {
      const m = meta.get(s.key);
      const source = (m?.source ?? s.source) as CatalogSource;
      const langs = s.shiurIds.map((id) => rows.get(id)?.lang);
      const yi = langs.filter((l) => l === "yi").length;
      const en = langs.length - yi;
      const title = sectionDisplayTitle(s.key, s.title, ed);
      const dir = title !== s.title ? (/[֐-׿]/.test(title) ? "rtl" : "ltr") : (m?.dir ?? (/[֐-׿]/.test(s.title) ? "rtl" : "ltr"));
      const lang: AudioLang = yi > en ? "yi" : en > yi ? "en" : dir === "rtl" ? "yi" : "en";
      return {
        key: s.key,
        source,
        id: s.id,
        slug: sectionSlug({ source, id: s.id }),
        title,
        dir,
        lang,
        count: s.count,
        order: s.order,
        uncatalogued: source !== GUIDE,
        shiurIds: s.shiurIds,
      };
    })
    .sort((a, b) => a.order - b.order);
}

export interface SeriesSummary {
  readonly id: string;
  readonly href: string;
  /** Title for the edition (its own language, else the fallback). */
  readonly title: string;
  /** `lang`/`dir` of `title` as shown. */
  readonly titleLang: PickedText["lang"];
  readonly titleDir: PickedText["dir"];
  /** Spoken language of the series. */
  readonly lang: AudioLang;
  readonly count: number;
}

export function seriesSummaries(corpus: CatalogCorpus, ed: Ed): SeriesSummary[] {
  return corpus.series.series
    .filter((s) => s.parts.length > 0)
    .map((s) => {
      const title = pickText(s.title, ed);
      return { id: s.id, href: seriesHref(ed, s.id), title: title.text, titleLang: title.lang, titleDir: title.dir, lang: s.lang, count: s.parts.length };
    });
}

export interface ContentsModel {
  /** Pocket Guide sections of Yiddish shiurim, guide order. */
  readonly yiddish: SectionSummary[];
  /** Pocket Guide sections of English shiurim, guide order. */
  readonly english: SectionSummary[];
  /** The other recordings' sections (uncatalogued guide), in that file's order. */
  readonly more: SectionSummary[];
  /** Series by the language they are spoken in. */
  readonly series: Readonly<Record<AudioLang, SeriesSummary[]>>;
}

/** The contents (concept-quiet §5.2): catalog order, Yiddish then English, then the other recordings. */
export function contentsModel(corpus: CatalogCorpus, ed: Ed): ContentsModel {
  const all = sectionSummaries(corpus, ed);
  const guide = all.filter((s) => !s.uncatalogued);
  const series = seriesSummaries(corpus, ed);
  return {
    yiddish: guide.filter((s) => s.lang === "yi"),
    english: guide.filter((s) => s.lang === "en"),
    more: all.filter((s) => s.uncatalogued),
    series: { yi: series.filter((s) => s.lang === "yi"), en: series.filter((s) => s.lang === "en") },
  };
}

// ------------------------------------------------------------------ a section page

export interface RowGroup {
  /** Anchor id on the page (`p-noach`, `z-chanukah`, `other`). */
  readonly id: string;
  readonly label: string;
  /** Language of `label` when it is catalog text rather than UI text. */
  readonly labelLang?: Ed;
  readonly rows: CatalogRow[];
}

export interface ChumashGroup {
  readonly id: string;
  /** Key of the chumash (`bereishis`…), for the UI label. */
  readonly chumash: string;
  readonly parshiyos: RowGroup[];
}

export type SectionLayout =
  | { readonly kind: "flat"; readonly rows: CatalogRow[] }
  | { readonly kind: "parsha"; readonly chumashim: ChumashGroup[]; readonly other: RowGroup | null }
  | { readonly kind: "zman"; readonly zmanim: RowGroup[]; readonly other: RowGroup | null };

export interface SectionModel {
  readonly section: SectionSummary;
  readonly rows: CatalogRow[];
  readonly layout: SectionLayout;
  /** Series that are made of this section's shiurim. */
  readonly series: SeriesSummary[];
  readonly anyNotes: boolean;
}

/** A section is sub-grouped when it is large and nearly all its rows carry the key (parsha, zman). */
export const GROUP_MIN_ROWS = 12;
const GROUP_SHARE = 0.9;

/** An occasion's name in the edition's language (occasions carry a name in every language). */
function occasionLabel(o: Readonly<Record<Ed, string>>, ed: Ed): string {
  return o[ed];
}

function parshaLayout(rows: CatalogRow[], parshiyos: readonly ParshaOccasion[], ed: Ed): SectionLayout {
  const byKey = new Map(parshiyos.map((p) => [p.key, p]));
  const groups = new Map<string, CatalogRow[]>();
  const other: CatalogRow[] = [];
  for (const r of rows) {
    const p = r.parsha ? byKey.get(r.parsha.key) : undefined;
    if (!p) {
      other.push(r);
      continue;
    }
    const list = groups.get(p.key) ?? [];
    list.push(r);
    groups.set(p.key, list);
  }
  const chumashim: ChumashGroup[] = [];
  for (const p of [...parshiyos].sort((a, b) => a.order - b.order)) {
    const list = groups.get(p.key);
    if (!list) continue;
    let c = chumashim.find((x) => x.chumash === p.chumash);
    if (!c) {
      c = { id: `c-${p.chumash}`, chumash: p.chumash, parshiyos: [] };
      chumashim.push(c);
    }
    c.parshiyos.push({ id: `p-${p.key}`, label: occasionLabel(p, ed), rows: list });
  }
  return { kind: "parsha", chumashim, other: other.length ? { id: "other", label: "", rows: other } : null };
}

function zmanLayout(rows: CatalogRow[], zmanim: readonly ZmanOccasion[], ed: Ed): SectionLayout {
  const byKey = new Map(zmanim.map((z) => [z.key, z]));
  const groups = new Map<string, CatalogRow[]>();
  const other: CatalogRow[] = [];
  for (const r of rows) {
    const z = r.zman ? byKey.get(r.zman.key) : undefined;
    if (!z) {
      other.push(r);
      continue;
    }
    const list = groups.get(z.key) ?? [];
    list.push(r);
    groups.set(z.key, list);
  }
  const out: RowGroup[] = [];
  for (const z of [...zmanim].sort((a, b) => a.order - b.order)) {
    const list = groups.get(z.key);
    if (list) out.push({ id: `z-${z.key}`, label: occasionLabel(z, ed), rows: list });
  }
  return { kind: "zman", zmanim: out, other: other.length ? { id: "other", label: "", rows: other } : null };
}

/** How a section's rows are laid out: by chumash and parsha, by zman in the order of the year, or flat. */
export function sectionLayout(rows: CatalogRow[], corpus: CatalogCorpus, ed: Ed): SectionLayout {
  if (rows.length >= GROUP_MIN_ROWS) {
    const withParsha = rows.filter((r) => r.parsha !== null).length;
    const withZman = rows.filter((r) => r.zman !== null).length;
    if (withParsha >= rows.length * GROUP_SHARE && withParsha >= withZman) {
      return parshaLayout(rows, corpus.occasions.parshiyos, ed);
    }
    if (withZman >= rows.length * GROUP_SHARE) return zmanLayout(rows, corpus.occasions.zmanim, ed);
  }
  return { kind: "flat", rows };
}

export function sectionModel(corpus: CatalogCorpus, slug: string, ed: Ed): SectionModel | null {
  const section = sectionSummaries(corpus, ed).find((s) => s.slug === slug);
  if (!section) return null;
  const rows = rowsOf(corpus, section.shiurIds, ed);
  const ids = new Set(section.shiurIds);
  const series = seriesSummaries(corpus, ed).filter((s) => {
    const entry = corpus.series.series.find((x) => x.id === s.id);
    return entry !== undefined && entry.parts.some((p) => ids.has(p.id));
  });
  return { section, rows, layout: sectionLayout(rows, corpus, ed), series, anyNotes: rows.some((r) => r.oneLiner !== null) };
}

// ------------------------------------------------------------------ a series page

export interface SeriesRow extends CatalogRow {
  /** 1-based position in the series. */
  readonly part: number;
  /**
   * With a series introduction: this part is not visible (no notes yet), so it has no arc line and
   * its row says "notes not prepared yet" (Quiet C4.7). Always false without an introduction.
   */
  readonly notPrepared: boolean;
}

export interface PerekGroup {
  readonly id: string;
  readonly perek: string | null;
  readonly rows: SeriesRow[];
}

/**
 * The generated series introduction (Quiet C4.7, `.corpus/layer/series/<id>.json`), in the
 * edition's language. AI wording: it sits inside the notes area, under the notes label, and the
 * catalog name stays the page title.
 */
export interface SeriesIntro {
  /** The generated title, shown as a subtitle (null when blank). */
  readonly subtitle: PickedText | null;
  /** Null when blank (for example a field blanked by the verbatim scan). */
  readonly overview: PickedText | null;
  /** Plain text, never links. */
  readonly keyThemes: readonly PickedText[];
  readonly reviewed: boolean;
}

export interface SeriesModel {
  readonly entry: SeriesEntry;
  /** The catalog title for the edition (its own language, else the fallback). */
  readonly title: PickedText;
  /** The catalog title in the other source language, when it differs (for the subtitle). */
  readonly otherTitle: PickedText | null;
  readonly count: number;
  readonly rows: SeriesRow[];
  /** Tanya: consecutive runs of the same perek, in series order; null when the parts carry no perek. */
  readonly groups: PerekGroup[] | null;
  readonly anyNotes: boolean;
  /** The generated introduction; null for a series with no synthesis or no visible part (no synthesis UI). */
  readonly intro: SeriesIntro | null;
}

/** A generated text per language, read defensively (a `LocalizedText` when well formed). */
type Texts = { readonly [L in Ed]?: unknown } | null | undefined;

/**
 * The parts of a layer series synthesis (`LayerSeries`) the page reads. Typed loosely: the
 * pipeline's shapes keep changing, so every field is read defensively.
 */
export interface SeriesSynthesis {
  readonly title?: Texts;
  readonly overview?: Texts;
  readonly keyThemes?: readonly Texts[] | null;
  readonly arc?: readonly { readonly shiurId?: unknown; readonly oneLiner?: Texts }[] | null;
  readonly reviewed?: boolean;
}

/** The text to show in `ed` along `CONTENT_FALLBACK`, trimmed; null when no language has one. */
function textIn(t: Texts, ed: Ed): PickedText | null {
  const picked = pickLocalized<unknown>(t, ed, (v) => typeof v === "string" && v.trim() !== "");
  return picked && typeof picked.value === "string"
    ? { text: picked.value.trim(), lang: picked.lang, dir: picked.dir, fallback: picked.fallback }
    : null;
}

/**
 * A series page. With `synthesis` (the layer's series file) naming at least one part of the set,
 * the page gains the introduction, each visible part's line becomes its arc one-liner, and the
 * parts without an arc line (not visible: no notes yet) keep their row and number, marked "notes
 * not prepared yet". Without a synthesis the page is the plain catalog list, with no intro.
 */
export function seriesModel(corpus: CatalogCorpus, id: string, ed: Ed, synthesis: SeriesSynthesis | null = null): SeriesModel | null {
  const entry = corpus.series.series.find((s) => s.id === id);
  if (!entry || entry.parts.length === 0) return null;
  const count = entry.parts.length;
  const position = new Map(entry.parts.map((p, i) => [p.id, i + 1]));
  const arcLine = new Map<string, PickedText | null>();
  for (const a of Array.isArray(synthesis?.arc) ? synthesis.arc : []) {
    if (typeof a?.shiurId === "string" && position.has(a.shiurId) && !arcLine.has(a.shiurId)) {
      arcLine.set(a.shiurId, textIn(a.oneLiner, ed));
    }
  }
  // A synthesis that names no part of this set (no visible part): no synthesis UI at all.
  const withIntro = synthesis !== null && arcLine.size > 0;
  const rows: SeriesRow[] = rowsOf(
    corpus,
    entry.parts.map((p) => p.id),
    ed,
  ).map((r) => {
    const part = position.get(r.id) ?? 0;
    if (!withIntro) return { ...r, part, notPrepared: false };
    if (!arcLine.has(r.id)) return { ...r, part, oneLiner: null, notPrepared: true };
    // A visible part whose arc line is blank keeps its own one-line summary.
    return { ...r, part, oneLiner: arcLine.get(r.id) ?? r.oneLiner, notPrepared: false };
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const groups = entry.groups
    ? entry.groups
        .map((g, i) => ({
          id: `perek-${i + 1}`,
          perek: g.perek,
          rows: g.shiurIds.map((x) => byId.get(x)).filter((r): r is SeriesRow => r !== undefined),
        }))
        .filter((g) => g.rows.length > 0)
    : null;
  const title = pickText(entry.title, ed);
  const intro: SeriesIntro | null =
    withIntro && synthesis !== null
      ? {
          subtitle: textIn(synthesis.title, ed),
          overview: textIn(synthesis.overview, ed),
          keyThemes: (Array.isArray(synthesis.keyThemes) ? synthesis.keyThemes : [])
            .map((k) => textIn(k, ed))
            .filter((k): k is PickedText => k !== null),
          reviewed: synthesis.reviewed === true,
        }
      : null;
  return {
    entry,
    title,
    otherTitle: otherSourceTitle(entry.title, title),
    count,
    rows,
    groups,
    anyNotes: rows.some((r) => r.oneLiner !== null || r.notPrepared),
    intro,
  };
}

/**
 * The catalog title in the first source language (en, yi) other than the one shown, when its text
 * differs: the subtitle of a series page (an English page shows the Yiddish title, and the
 * Yiddish and Hebrew pages the English).
 */
function otherSourceTitle(title: LocalizedText, shown: PickedText): PickedText | null {
  for (const lang of SOURCE_LANGS) {
    if (lang === shown.lang) continue;
    const text = title[lang].trim();
    if (text !== "" && text !== shown.text.trim()) return { text, lang, dir: UI_DIR[lang], fallback: true };
  }
  return null;
}

/**
 * A perek heading as printed in the catalog: a Hebrew numeral (`א`, `יב`, `א-ב`) reads "פרק א" /
 * "Perek א"; a word (`הקדמה`) stands alone.
 */
export function perekIsNumeral(perek: string): boolean {
  const parts = perek
    .replace(/["'׳״‘’“”]/g, "")
    .split(/[-–־,\s]+/)
    .filter(Boolean)
    // "י"א וי"ב": a joining vav before the second numeral
    .map((p, i) => (i > 0 && p.length > 1 && p.startsWith("ו") ? p.slice(1) : p));
  return parts.length > 0 && parts.every((p) => /^[א-ת]{1,3}$/.test(p) || /^\d+$/.test(p));
}

// ------------------------------------------------------------------ the title page

export interface OccasionPick {
  readonly kind: "parsha" | "zman";
  readonly key: string;
  readonly label: string;
  readonly href: string;
  /** All shiurim of the occasion (both languages, by year). */
  readonly count: number;
  /** Of those, how many in each spoken language (`langCounts`). */
  readonly counts: Partial<Record<AudioLang, number>>;
  /**
   * The first few, titles only: up to {@link THIS_WEEK_LIMIT} per spoken language, English first in
   * the English edition (`weekRowIds`, ../../lib/spoken.ts); the first {@link THIS_WEEK_LIMIT} show
   * unless the reader filters by spoken language.
   */
  readonly rows: CatalogRow[];
  /** The zman window is open on the day (always true for the parsha). */
  readonly active: boolean;
  /** In progress, starting within the lookahead, or the next one after a gap. */
  readonly when: "now" | "soon" | "next";
  /** First civil day of the zman window (null for the parsha), and its Hebrew day and month in the edition. */
  readonly start: string | null;
  readonly startDay: HebrewDayParts | null;
  /** The window is one day long. */
  readonly oneDay: boolean;
}

/** A long zman window (a month, Sefirah, the Three Weeks) as a compact link. */
export interface SeasonPick {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
  readonly start: string;
  /** The Hebrew day and month `start` falls on, in the edition. */
  readonly startDay: HebrewDayParts | null;
}

export interface ThisWeekModel {
  /** `YYYY-MM-DD` the page was computed for. */
  readonly date: string;
  /** The Hebrew date of `date` in the edition (`5 Kislev 5787` / `ה' כסלו תשפ"ז`), or null past the table. */
  readonly hebrewDate: string | null;
  readonly parsha: OccasionPick | null;
  /**
   * The zmanim with shiurim, by the rule both sites share (`currentAndUpcoming` in
   * @emunas/calendar): every short one in progress, every one starting within
   * {@link OCCASION_LOOKAHEAD_DAYS} days, and when there is none the next one however far ahead.
   * Long windows take blocks here only when nothing else would.
   */
  readonly zmanim: readonly OccasionPick[];
  /** Long windows in progress or starting soon, as links under the blocks; empty when they are blocks. */
  readonly seasons: readonly SeasonPick[];
}

/** How many shiur titles the title page lists per occasion. */
export const THIS_WEEK_LIMIT = 5;

function pick(
  corpus: CatalogCorpus,
  ed: Ed,
  kind: "parsha" | "zman",
  o: { readonly key: string } & Readonly<Record<Ed, string>>,
  refs: readonly OccasionShiurRef[],
  at: { active: boolean; when: OccasionPick["when"]; start: string | null; startDay: HebrewDayParts | null; oneDay: boolean },
): OccasionPick {
  return {
    kind,
    key: o.key,
    label: occasionLabel(o, ed),
    href: formatQuiet({ kind: "occasion", ed, key: o.key, occasion: kind }),
    count: refs.length,
    counts: langCounts(refs),
    rows: rowsOf(corpus, weekRowIds(refs, ed, THIS_WEEK_LIMIT), ed),
    ...at,
  };
}

/** The time zone whose civil day is the build date (the listeners are mostly in New York). */
export const BUILD_TIME_ZONE = "America/New_York";

const buildDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUILD_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The build date: `EMUNAS_BUILD_DATE` (YYYY-MM-DD) when set, else today in {@link BUILD_TIME_ZONE}. */
export function buildDate(env: Record<string, string | undefined> = {}, now: Date = new Date()): string {
  const fixed = env["EMUNAS_BUILD_DATE"];
  if (fixed && /^\d{4}-\d{2}-\d{2}$/.test(fixed)) return fixed;
  const parts = buildDayFormat.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** `YYYY-MM-DD` plus `days` civil days. */
export function addIsoDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * "This week" on the title page (concept-quiet §5.1) for one day: the parsha of the week and the
 * zmanim now and coming that have shiurim in the collection (diaspora schedule).
 */
export function thisWeekModel(corpus: CatalogCorpus, ed: Ed, date: string, cal: Calendar = defaultCalendar): ThisWeekModel {
  const week = cal.thisWeek(date, { lookaheadDays: OCCASION_LOOKAHEAD_DAYS });
  let parsha: OccasionPick | null = null;
  if (week?.parshaKey) {
    const byKey = new Map(corpus.occasions.parshiyos.map((p) => [p.key, p]));
    // A combined parsha: its own shiurim, else those of its parts.
    const main = byKey.get(week.parshaKey);
    const refs = main?.shiurim.length
      ? main.shiurim
      : week.parshaKeys.slice(1).flatMap((k) => byKey.get(k)?.shiurim ?? []);
    // only a parsha with shiurim is shown, as with the zmanim
    if (main && refs.length > 0) parsha = pick(corpus, ed, "parsha", main, refs, { active: true, when: "now", start: null, startDay: null, oneDay: true });
  }
  const zmanim: OccasionPick[] = [];
  let seasons: SeasonPick[] = [];
  const byKey = new Map(corpus.occasions.zmanim.map((z) => [z.key, z]));
  const cu = cal.currentAndUpcoming(date, {
    lookaheadDays: OCCASION_LOOKAHEAD_DAYS,
    longWindowDays: LONG_WINDOW_DAYS,
    has: (k) => (byKey.get(k)?.count ?? 0) > 0,
  });
  if (cu) {
    const zman = (h: OccasionHit, when: OccasionPick["when"]): OccasionPick => {
      const z = byKey.get(h.key)!;
      return pick(corpus, ed, "zman", z, [...z.shiurim, ...z.subs.flatMap((s) => s.shiurim)], {
        active: h.active,
        when,
        start: h.start,
        startDay: hebrewDayParts(cal, h.start, ed),
        oneDay: h.length === 1,
      });
    };
    for (const h of cu.current) zmanim.push(zman(h, "now"));
    for (const h of cu.upcoming) zmanim.push(zman(h, "soon"));
    if (cu.next) zmanim.push(zman(cu.next, "next"));
    if (zmanim.length === 0) {
      // nothing short in progress, coming or ahead: the long windows take the blocks
      for (const h of cu.long) zmanim.push(zman(h, h.active ? "now" : "soon"));
    } else {
      seasons = cu.long.map((h) => {
        const z = byKey.get(h.key)!;
        return {
          key: z.key,
          label: occasionLabel(z, ed),
          href: formatQuiet({ kind: "occasion", ed, key: z.key, occasion: "zman" }),
          active: h.active,
          start: h.start,
          startDay: hebrewDayParts(cal, h.start, ed),
        };
      });
    }
  }
  return { date, hebrewDate: hebrewDateLabel(cal, date, ed), parsha, zmanim, seasons };
}

/**
 * One block on the title page. A zman is keyed by its window and how it is shown (on now, coming,
 * next after a gap), so a block's text never depends on the day it is shown on; a long window shown
 * as a link is a `season`, keyed the same way (on now, or coming from its first day).
 */
export type WeekBlockKey = `parsha:${string}` | `zman:${string}:${string}:${OccasionPick["when"]}` | `season:${string}:${string}:${"now" | "soon"}`;

export function weekBlockKey(p: OccasionPick): WeekBlockKey {
  return p.kind === "parsha" ? `parsha:${p.key}` : `zman:${p.key}:${p.start ?? ""}:${p.when}`;
}

export function seasonBlockKey(p: SeasonPick): WeekBlockKey {
  return `season:${p.key}:${p.start}:${p.active ? "now" : "soon"}`;
}

export interface ThisWeekDay {
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** As in {@link ThisWeekModel}. */
  readonly hebrewDate: string | null;
  /** Parsha first, then the zmanim; empty when there is nothing to show. */
  readonly blocks: readonly WeekBlockKey[];
  /** The long windows shown as links under the blocks. */
  readonly seasons: readonly WeekBlockKey[];
}

export interface ThisWeekWindow {
  /** The build day: what the page shows without script. */
  readonly today: ThisWeekDay;
  /** {@link WEEK_DAYS_BEFORE} days before the build day to {@link WEEK_DAYS_AFTER} after it, in order. */
  readonly days: readonly ThisWeekDay[];
  /** Every occasion block a day in the window refers to, rendered once each. */
  readonly blocks: ReadonlyMap<WeekBlockKey, OccasionPick>;
  /** Every season link a day in the window refers to, rendered once each. */
  readonly seasons: ReadonlyMap<WeekBlockKey, SeasonPick>;
}

/**
 * The days around the build day that the title page carries, so a small script can show the
 * visitor's own day: one behind (visitors west of New York before their midnight) and three ahead,
 * which covers the two days between scheduled rebuilds with a day to spare.
 */
export const WEEK_DAYS_BEFORE = 1;
export const WEEK_DAYS_AFTER = 3;

/** "This week" for every day of the window around `date`, with each block once. */
export function thisWeekWindow(corpus: CatalogCorpus, ed: Ed, date: string, cal: Calendar = defaultCalendar): ThisWeekWindow {
  const blocks = new Map<WeekBlockKey, OccasionPick>();
  const seasons = new Map<WeekBlockKey, SeasonPick>();
  const days: ThisWeekDay[] = [];
  for (let i = -WEEK_DAYS_BEFORE; i <= WEEK_DAYS_AFTER; i++) {
    const m = thisWeekModel(corpus, ed, addIsoDays(date, i), cal);
    const keys: WeekBlockKey[] = [];
    for (const p of [...(m.parsha ? [m.parsha] : []), ...m.zmanim]) {
      const key = weekBlockKey(p);
      if (!blocks.has(key)) blocks.set(key, p);
      keys.push(key);
    }
    const links: WeekBlockKey[] = [];
    for (const p of m.seasons) {
      const key = seasonBlockKey(p);
      if (!seasons.has(key)) seasons.set(key, p);
      links.push(key);
    }
    days.push({ date: m.date, hebrewDate: m.hebrewDate, blocks: keys, seasons: links });
  }
  const today = days[WEEK_DAYS_BEFORE]!;
  return { today, days, blocks, seasons };
}

/** A Hebrew day and month in the edition's script, apart, so a message can join them (`בכ"ה בכסלו`). */
export interface HebrewDayParts {
  /** `25` / `כ"ה` */
  readonly day: string;
  /** `Kislev` / `כסלו` */
  readonly month: string;
}

/** The Hebrew day and month of `date` in the edition, or null past the table. */
export function hebrewDayParts(cal: Calendar, date: string, ed: Ed): HebrewDayParts | null {
  const h = cal.hebrewDate(date);
  if (!h) return null;
  return LANG_SCRIPT[ed] === "latin" ? { day: String(h.day), month: h.monthName } : { day: hebrewNumeral(h.day), month: h.monthNameHe };
}

/** The Hebrew date of `date` in the edition (`5 Kislev 5787` / `ה' כסלו תשפ"ז`). */
export function hebrewDateLabel(cal: Calendar, date: string, ed: Ed): string | null {
  const h = cal.hebrewDate(date);
  const parts = hebrewDayParts(cal, date, ed);
  if (!h || !parts) return null;
  const year = LANG_SCRIPT[ed] === "latin" ? String(h.year) : (hebrewYearParts(h.year)?.hebrew ?? String(h.year));
  return `${parts.day} ${parts.month} ${year}`;
}

export interface CorpusTotals {
  readonly total: number;
  /** Total hours, rounded to the nearest ten ("about 770 hours"). */
  readonly hoursAbout: number;
}

export function corpusTotals(corpus: CatalogCorpus): CorpusTotals {
  const seconds = corpus.index.shiurim.reduce((a, r) => a + (Number.isFinite(r.duration) ? r.duration : 0), 0);
  return {
    total: corpus.build.counts.total,
    hoursAbout: Math.round(seconds / 36000) * 10,
  };
}

/** The 2012 Pocket Guide as a PDF at the root of the media host. */
export function pocketGuideUrl(corpus: { readonly build: { readonly mediaOrigin: string } }): string {
  return `${corpus.build.mediaOrigin}/pocket-guide-2012.pdf`;
}
