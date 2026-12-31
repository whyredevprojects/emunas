import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCorpusWithAggregates } from "@emunas/corpus/build/aggregate";
import type { CorpusIndex, PublicShiur } from "@emunas/corpus/public";
import { UI_LANGS } from "@emunas/i18n";
import titles from "../titles.json" with { type: "json" };
import { emitAppData } from "../src/emit.ts";
import { buildCatalog, classesOf, type TreeInput } from "../src/tree.ts";
import type { AppCatalog, AppItem, AppManifest, AppNotes } from "../src/types.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const MINI = join(REPO, "packages/corpus/test/fixtures/mini");
const root = mkdtempSync(join(tmpdir(), "app-data-"));
const corpusDir = join(root, ".corpus");
const packageDir = join(root, "package");
const serverDir = join(root, "server");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const read = <T>(...p: string[]): T => JSON.parse(readFileSync(join(...p), "utf8")) as T;

describe("on the mini corpus", () => {
  let catalog: AppCatalog;
  let index: CorpusIndex;
  beforeAll(() => {
    buildCorpusWithAggregates({ dataDir: join(MINI, "data"), policyDir: join(MINI, "site-policy"), outDir: corpusDir, dataSha: null });
    emitAppData({ corpusDir, packageDir, serverDir, titles: {}, tanyaTimings: { classes: [] }, tanyaStarts: { classes: [] } });
    catalog = read(corpusDir, "app/v1/catalog.json");
    index = read(corpusDir, "index.json");
  });
  const classes = () => classesOf(catalog.areas.flatMap((a) => a.items));

  it("holds every recording once, in the area of its language", () => {
    expect(classes()).toHaveLength(index.shiurim.flatMap((r) => r.recordingIds).length);
    for (const area of catalog.areas) expect(new Set(classesOf(area.items).map((c) => c.lang))).toEqual(new Set([area.id]));
  });

  it("titles every group in every language, except a class's own printed title", () => {
    const visit = (item: AppItem): void => {
      if (!("items" in item)) return;
      if (item.kind !== "parts") for (const lang of UI_LANGS) expect(item.title[lang] ?? item.title.yi, item.id).toBeTruthy();
      expect(item.items.length, item.id).toBeGreaterThan(0);
      item.items.forEach(visit);
    };
    catalog.areas.flatMap((a) => a.items).forEach(visit);
  });

  it("has a notes file for exactly the classes that say so", () => {
    const files = readdirSync(join(corpusDir, "app/v1/notes")).sort();
    expect(files).toEqual(classes().filter((c) => c.hasNotes).map((c) => `${c.id}.json`).sort());
  });

  it("keeps every time inside its recording, and every index in range", () => {
    for (const c of classes().filter((x) => x.hasNotes)) {
      const n = read<AppNotes>(corpusDir, `app/v1/notes/${c.id}.json`);
      const paragraphs = Object.values(n.writeup).flatMap((blocks) => blocks.flatMap((b) => b.paragraphs));
      for (const x of [...n.keyPoints, ...n.chapters, ...n.stories, ...n.insights, ...n.takeaways, ...n.questions, ...n.sources, ...paragraphs]) {
        expect(x.t, c.id).toBeGreaterThanOrEqual(0);
        expect("end" in x && x.end !== undefined ? x.end : x.t, c.id).toBeLessThanOrEqual(c.duration + 0.001);
      }
      for (const b of Object.values(n.writeup).flat()) expect(n.chapters[b.chapter], c.id).toBeDefined();
      for (const i of paragraphs.flatMap((p) => p.sources ?? [])) expect(n.sources[i], c.id).toBeDefined();
    }
  });

  it("packs the very bytes the guard scans", () => {
    const plain = readFileSync(join(corpusDir, "app/v1/catalog.json"));
    expect(gunzipSync(readFileSync(join(packageDir, "catalog.json.gzip"))).equals(plain)).toBe(true);
    expect(readdirSync(join(packageDir, "notes"))).toHaveLength(readdirSync(join(corpusDir, "app/v1/notes")).length);
  });

  it("serves the package's files, named by their hash, and lists each in the manifest", () => {
    const manifest = read<AppManifest>(serverDir, "v1/manifest.json");
    const notes = readdirSync(join(packageDir, "notes")).map((f) => `notes/${f}`);
    expect(manifest.files.map((f) => `${f.path.slice(0, -".json".length)}.json.gzip`).sort()).toEqual(
      ["catalog.json.gzip", "tanya-timings.json.gzip", ...notes].sort(),
    );
    for (const f of manifest.files) {
      const served = readFileSync(join(serverDir, "v1/files", `${f.sha256}.json.gz`));
      expect(served.equals(readFileSync(join(packageDir, `${f.path}.gzip`))), f.path).toBe(true);
      expect(createHash("sha256").update(served).digest("hex")).toBe(f.sha256);
      expect(served).toHaveLength(f.bytes);
    }
    expect(readdirSync(join(serverDir, "v1/files"))).toHaveLength(new Set(manifest.files.map((f) => f.sha256)).size);
  });

  it("names a build by what is in it", () => {
    const again = join(root, "again");
    emitAppData({ corpusDir, packageDir: join(root, "package-again"), serverDir: again, titles: {}, tanyaTimings: { classes: [] }, tanyaStarts: { classes: [] } });
    const first = read<AppManifest>(serverDir, "v1/manifest.json");
    expect(read<AppManifest>(again, "v1/manifest.json")).toEqual(first);
    const id = classes().find((c) => index.shiurim.some((r) => r.id === c.id))!.id;
    emitAppData({ corpusDir, packageDir: join(root, "package-again"), serverDir: again, titles: { [id]: "New" }, tanyaTimings: { classes: [] }, tanyaStarts: { classes: [] } });
    const other = read<AppManifest>(again, "v1/manifest.json");
    expect(other.build).not.toBe(first.build);
    const kept = new Set(first.files.map((f) => f.sha256));
    expect(other.files.filter((f) => !kept.has(f.sha256)).map((f) => f.path)).toEqual(["catalog.json"]);
    // The next tests read what the first build wrote.
    emitAppData({ corpusDir, packageDir, serverDir, titles: {}, tanyaTimings: { classes: [] }, tanyaStarts: { classes: [] } });
  });

  const input = (over: Partial<TreeInput> = {}): TreeInput => ({
    build: { buildId: "b", dataSha: null },
    index,
    occasions: read(corpusDir, "occasions.json"),
    shiurim: new Map(index.shiurim.map((r) => [r.id, read<PublicShiur>(corpusDir, "shiurim", `${r.id}.json`)])),
    seriesNotes: new Map(),
    titles: {},
    ...over,
  });

  it("replaces a title and keeps the printed one", () => {
    const row = index.shiurim.find((r) => r.recordingIds.length === 1)!;
    const c = classesOf(buildCatalog(input({ titles: { [row.id]: "New" } })).catalog.areas.flatMap((a) => a.items)).find((x) => x.id === row.id);
    expect(c).toMatchObject({ title: "New", catalogTitle: row.catalog.titleOriginal });
    expect(() => buildCatalog(input({ titles: { nobody: "x" } }))).toThrow(/unknown shiur nobody/);
  });

  it("fails on a shiur that no group takes", () => {
    const shiurim = index.shiurim.map((r, i) => (i === 0 ? { ...r, series: null, category: "new" as "misc" } : r));
    const series = index.series.map((s) => ({ ...s, shiurIds: s.shiurIds.filter((id) => id !== shiurim[0]!.id) }));
    expect(() => buildCatalog(input({ index: { ...index, shiurim, series } }))).toThrow(/in no group/);
  });
});

it("titles.json gives every English class a title an English reader can read", () => {
  buildCorpusWithAggregates({ dataDir: join(REPO, "data"), policyDir: join(REPO, "site-policy"), outDir: join(root, "real"), dataSha: null });
  const { shiurim } = read<CorpusIndex>(root, "real/index.json");
  const shown: Readonly<Record<string, string>> = titles;
  expect(Object.keys(shown).filter((id) => !shiurim.some((r) => r.id === id))).toEqual([]);
  expect(shiurim.filter((r) => r.lang === "en" && !/[a-z]/i.test(shown[r.id] ?? r.catalog.titleOriginal)).map((r) => r.id)).toEqual([]);
});
