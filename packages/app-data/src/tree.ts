/**
 * The catalog as an app browses it: area (spoken language) → category → … → class. The two printed
 * guides are merged, so a listener finds every Chanukah shiur under Chanukah.
 */
import type { OccasionsFile } from "@emunas/corpus/aggregate";
import type { CorpusIndex, Ed, IndexRow, LayerSeries, PublicSeries, PublicShiur } from "@emunas/corpus/public";
import { AI_LABEL, CONTENT_FALLBACK, LANGUAGE_NAMES, UI_DIR, UI_ENDONYM, UI_LANGS, type LocalizedText } from "@emunas/i18n";
import { OTHER_OCCASION_KEY, PARSHIYOS, type ChumashKey } from "@emunas/normalize";
import { classId } from "./notes.ts";
import { APP_DATA_VERSION, type AppCatalog, type AppClass, type AppGroup, type AppItem } from "./types.ts";

const AREAS: readonly Ed[] = ["en", "yi"];

const T = {
  parsha: { en: "Parsha", yi: "פרשת השבוע", he: "פרשת השבוע" },
  zmanim: { en: "Zmanim", yi: "זמנים", he: "זמנים" },
  purim: { en: "Purim Seudos", yi: "פורים סעודות", he: "סעודות פורים" },
  shonos: { en: "Miscellaneous", yi: "שונות", he: "שונות" },
  simchos: { en: "Simchos", yi: "שמחות", he: "שמחות" },
  current: { en: "Shiurim 5769–5773", yi: "שיעורים תשס״ט–תשע״ג", he: "שיעורים תשס״ט–תשע״ג" },
  other: { en: "Other", yi: "אנדערע", he: "אחר" },
} satisfies Record<string, LocalizedText>;

const CHUMASH: Readonly<Record<ChumashKey, LocalizedText>> = {
  bereishis: { en: "Sefer Bereishis", yi: "ספר בראשית", he: "ספר בראשית" },
  shemos: { en: "Sefer Shemos", yi: "ספר שמות", he: "ספר שמות" },
  vayikra: { en: "Sefer Vayikra", yi: "ספר ויקרא", he: "ספר ויקרא" },
  bamidbar: { en: "Sefer Bamidbar", yi: "ספר במדבר", he: "ספר במדבר" },
  devarim: { en: "Sefer Devarim", yi: "ספר דברים", he: "ספר דברים" },
};

/** Headings of the simchos section, as the catalog prints them. */
const SIMCHOS: readonly { id: string; heading: string; title: LocalizedText }[] = [
  { id: "bris-milah", heading: "ברית מילה", title: { en: "Bris Milah", yi: "ברית מילה", he: "ברית מילה" } },
  { id: "pidyon-haben", heading: "פדיון הבן", title: { en: "Pidyon HaBen", yi: "פדיון הבן", he: "פדיון הבן" } },
  { id: "bar-mitzvah", heading: "בר מצוה", title: { en: "Bar Mitzvah", yi: "בר מצוה", he: "בר מצוה" } },
];

export interface TreeInput {
  build: { buildId: string; dataSha: string | null };
  index: CorpusIndex;
  occasions: Pick<OccasionsFile, "zmanim">;
  shiurim: ReadonlyMap<string, PublicShiur>;
  /** `layer/series/<id>.json`, where a series has one. */
  seriesNotes: ReadonlyMap<string, LayerSeries>;
  /** Display titles by shiur id (`titles.json`). */
  titles: Readonly<Record<string, string>>;
}

export interface TreeResult {
  catalog: AppCatalog;
  /** Recordings left out because the media host has no playable file. */
  unplayable: string[];
}

export function buildCatalog(input: TreeInput): TreeResult {
  const { index, titles } = input;
  const rows = new Map(index.shiurim.map((r) => [r.id, r]));
  for (const id of Object.keys(titles)) {
    if (!rows.has(id)) throw new Error(`titles.json: unknown shiur ${id}`);
  }
  const unplayable: string[] = [];

  /** A shiur as its class, or as a group of its parts. */
  function items(row: IndexRow): AppItem[] {
    const shiur = input.shiurim.get(row.id);
    if (!shiur) throw new Error(`no shiur file for ${row.id}`);
    const { catalog } = row;
    const of = shiur.recordings.length;
    const title = titles[row.id] ?? catalog.titleOriginal;
    // A zman without a group of its own is named only by the catalog's own words for it.
    const heading = catalog.heading ?? (row.zman?.key === OTHER_OCCASION_KEY ? row.zman.raw : undefined);
    const classes: AppClass[] = [];
    shiur.recordings.forEach((rec, i) => {
      if (!rec.playable) {
        unplayable.push(rec.id);
        return;
      }
      classes.push({
        id: classId(shiur, i),
        shiurId: row.id,
        lang: row.lang,
        title,
        ...(title === catalog.titleOriginal ? {} : { catalogTitle: catalog.titleOriginal }),
        ...(heading ? { heading } : {}),
        ...(catalog.subTitle ? { subtitle: catalog.subTitle } : {}),
        ...(catalog.n ? { number: catalog.n } : {}),
        ...(row.perek ? { perek: row.perek } : {}),
        ...(row.years.length > 0 ? { years: row.years } : {}),
        ...(of > 1 ? { part: { number: i + 1, of } } : {}),
        duration: rec.duration,
        audioUrl: rec.audioUrl,
        ...(rec.cleanedUrl === null ? {} : { improvedAudioUrl: rec.cleanedUrl }),
        ...(row.oneLiner ? { oneLiner: row.oneLiner } : {}),
        hasNotes: row.status === "full",
      });
    });
    if (of === 1 || classes.length === 0) return classes;
    return [{ id: row.id, kind: "parts", title: { [row.lang]: title }, items: classes }];
  }

  function group(id: string, kind: AppGroup["kind"], title: AppGroup["title"], children: AppItem[], description?: LocalizedText): AppGroup[] {
    return children.length === 0 ? [] : [{ id, kind, title, ...(description ? { description } : {}), items: children }];
  }

  const seriesGroup = (s: PublicSeries): AppGroup[] =>
    group(
      s.id,
      "series",
      // The area already says the language, so "Tanya (Yiddish)" is just "Tanya" here.
      { ...s.title, en: s.title.en.replace(/ \((?:English|Yiddish)\)$/, "") },
      s.shiurIds.flatMap((id) => items(rows.get(id)!)),
      input.seriesNotes.get(s.id)?.overview,
    );

  /** One group per key, in the order of `keys`; rows with no known key go last, under "Other". */
  function grouped(prefix: string, list: readonly IndexRow[], keys: readonly { key: string; title: LocalizedText }[], keyOf: (r: IndexRow) => string | undefined): AppGroup[] {
    const known = new Set(keys.map((k) => k.key));
    const other = list.filter((r) => !known.has(keyOf(r) ?? ""));
    return [
      ...keys.flatMap((k) => group(`${prefix}-${k.key}`, "occasion", k.title, list.filter((r) => keyOf(r) === k.key).flatMap(items))),
      ...group(`${prefix}-other`, "occasion", T.other, other.flatMap(items)),
    ];
  }

  function area(lang: Ed): AppGroup[] {
    const loose = index.shiurim.filter((r) => r.lang === lang && r.series === null);
    const of = (...categories: IndexRow["category"][]) => loose.filter((r) => categories.includes(r.category));
    const series = index.series.filter((s) => s.lang === lang);
    const isCurrent = (s: PublicSeries) => s.shiurIds.some((id) => rows.get(id)?.category === "current");

    const parsha = of("parsha");
    const names = [...PARSHIYOS].sort((a, b) => a.order - b.order);
    const chumashOf = (r: IndexRow) => names.find((p) => p.key === r.parsha?.key)?.chumash;
    const chumashim = (Object.keys(CHUMASH) as ChumashKey[]).flatMap((c) =>
      group(
        `${lang}-chumash-${c}`,
        "chumash",
        CHUMASH[c],
        grouped(
          `${lang}-parsha`,
          parsha.filter((r) => chumashOf(r) === c),
          names.filter((p) => p.chumash === c).map((p) => ({ key: p.key, title: { en: p.en, yi: p.yi, he: p.he } })),
          (r) => r.parsha?.key,
        ),
      ),
    );
    const noParsha = parsha.filter((r) => chumashOf(r) === undefined).flatMap(items);

    return [
      ...group(`${lang}-parsha`, "category", T.parsha, [...chumashim, ...group(`${lang}-parsha-other`, "occasion", T.other, noParsha)]),
      ...group(
        `${lang}-zmanim`,
        "category",
        T.zmanim,
        grouped(
          `${lang}-zman`,
          of("zman"),
          [...input.occasions.zmanim].sort((a, b) => a.order - b.order).map((z) => ({ key: z.key, title: { en: z.en, yi: z.yi, he: z.he } })),
          (r) => r.zman?.key,
        ),
      ),
      ...group(`${lang}-purim-seudos`, "category", T.purim, of("purim").flatMap(items)),
      ...series.filter((s) => !isCurrent(s)).flatMap(seriesGroup),
      ...group(`${lang}-shonos`, "category", T.shonos, of("shonos", "misc", "set").flatMap(items)),
      ...group(
        `${lang}-simchos`,
        "category",
        T.simchos,
        grouped(
          `${lang}-simcha`,
          of("simcha"),
          SIMCHOS.map((s) => ({ key: s.id, title: s.title })),
          (r) => SIMCHOS.find((s) => s.heading === r.catalog.heading)?.id,
        ),
      ),
      ...group(`${lang}-current`, "category", T.current, [...series.filter(isCurrent).flatMap(seriesGroup), ...of("current").flatMap(items)]),
    ];
  }

  const catalog: AppCatalog = {
    version: APP_DATA_VERSION,
    buildId: input.build.buildId,
    dataSha: input.build.dataSha,
    languages: UI_LANGS.map((code) => ({ code, name: UI_ENDONYM[code], dir: UI_DIR[code], fallback: CONTENT_FALLBACK[code] })),
    aiLabel: AI_LABEL,
    areas: AREAS.map((id) => ({ id, title: LANGUAGE_NAMES[id], items: area(id) })),
  };
  checkCatalog(catalog, input);
  return { catalog, unplayable };
}

/** Every class of a tree, depth first. */
export function classesOf(list: readonly AppItem[]): AppClass[] {
  return list.flatMap((item) => ("items" in item ? classesOf(item.items) : [item]));
}

function idsOf(list: readonly AppItem[]): string[] {
  return list.flatMap((item) => [item.id, ...("items" in item ? idsOf(item.items) : [])]);
}

/** Ids are unique, and no playable shiur is missing (a new category would otherwise vanish quietly). */
function checkCatalog(catalog: AppCatalog, input: TreeInput): void {
  const all = catalog.areas.flatMap((a) => a.items);
  const seen = new Set<string>();
  for (const id of idsOf(all)) {
    if (seen.has(id)) throw new Error(`catalog: duplicate id ${id}`);
    seen.add(id);
  }
  const placed = new Set(classesOf(all).map((c) => c.shiurId));
  const missing = [...input.shiurim.values()].filter((s) => s.recordings.some((r) => r.playable) && !placed.has(s.id)).map((s) => s.id);
  if (missing.length > 0) throw new Error(`catalog: shiurim in no group: ${missing.join(", ")}`);
}
