// Corpus stage: after shiurim are reprocessed (new transcript, new extraction), remap the corpus
// references that point into their extractions by array position, instead of dropping them.
// Matching rules: scripts/lib/remap.ts.
//
// Usage: npm run corpus:remap -- <gitRef> <shiurId...> [--dry-run] [--review <path>] [--decisions <path>] [--force]
//   <gitRef>  a commit where the OLD data/derived/shiurim/<id>/{extraction,meta}.json still exist
//             (batch:reset-changed deletes them from the tree). The NEW ones are read from the tree.
//   --review  where to write the needs-review list (default out/remap/review.json): one entry per
//             old story/insight that needs a decision, with its candidates and the corpus references
//             it carried. Those references are removed from the corpus until someone re-adds them.
//   --decisions  a JSON list of {shiurId, kind: "story"|"insight", old, new} (new: index or null),
//             the answers to review entries; they override the automatic match for those items.
//   --force   remap a shiur even though raw/remap-log.json says this new extraction was remapped already.
//
// Rewrites (only the given shiurim's entries): topic-tags/*.json sections, raw/links/<id>.json
// sourceWorkIds, stories.json tellings, teaching-clusters/*.json members, concepts.json exampleRefs,
// and raw/remap-log.json. A teaching cluster left with fewer than 2 members, or a story with no
// tellings, is removed from its file and listed in the report (git keeps the old version). Shiur-level topics and concept/person/work ids are kept unchanged. Then runs
// corpus:assemble, which rebuilds shiur-tags/, teaching-clusters.json and search/ from those inputs.
// Not touched: raw/ aggregation inputs (raw/stories.json, raw/insights.json, raw/insight-groups/,
// raw/digests/), which corpus:aggregate and group-insights rebuild.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Concept, Story, TeachingCluster } from "../../src/corpus-types.js";
import type { Extraction } from "../../src/types.js";
import { MANIFEST_PATH, SHIURIM_DIR, type ManifestEntry } from "../lib/manifest.js";
import { remapSectionTopics, remapShiur, remapSourceWorkIds, type ItemMatch, type MatchItem, type RecTimes, type ShiurRemap } from "../lib/remap.js";

const CORPUS = "data/derived/corpus";
const LOG_PATH = join(CORPUS, "raw", "remap-log.json");

// ---------- json files that keep their indentation ----------

interface JsonFile<T> {
  path: string;
  data: T;
  indent: number;
  dirty: boolean;
}
function load<T>(path: string): JsonFile<T> {
  const text = readFileSync(path, "utf8");
  const m = /^[[{]\r?\n( +)/.exec(text);
  return { path, data: JSON.parse(text) as T, indent: m ? m[1]!.length : 1, dirty: false };
}
function save(f: JsonFile<unknown>): void {
  mkdirSync(dirname(f.path), { recursive: true });
  writeFileSync(f.path, JSON.stringify(f.data, null, f.indent) + "\n");
}
const jsonFiles = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => join(dir, f)) : [];

// ---------- args ----------

const argv = process.argv.slice(2);
const flag = (name: string): boolean => {
  const i = argv.indexOf(name);
  if (i >= 0) argv.splice(i, 1);
  return i >= 0;
};
const opt = (name: string): string | null => {
  const i = argv.indexOf(name);
  if (i < 0) return null;
  const v = argv[i + 1];
  if (!v) throw new Error(`${name} needs a value`);
  argv.splice(i, 2);
  return v;
};
const dryRun = flag("--dry-run");
const force = flag("--force");
const reviewPath = opt("--review") ?? "out/remap/review.json";
const decisionsPath = opt("--decisions");
interface Decision {
  shiurId: string;
  kind: "story" | "insight";
  old: number;
  new: number | null;
}
const decisions: Decision[] = decisionsPath ? (JSON.parse(readFileSync(decisionsPath, "utf8")) as Decision[]) : [];
const [gitRef, ...shiurIds] = argv;
if (!gitRef || !shiurIds.length) {
  console.error("usage: npm run corpus:remap -- <gitRef> <shiurId...> [--dry-run] [--review <path>] [--force]");
  process.exit(2);
}

// ---------- inputs ----------

interface Meta {
  recordings: RecTimes[];
}
const gitShow = (path: string): string => execFileSync("git", ["show", `${gitRef}:${path}`], { encoding: "utf8", maxBuffer: 1 << 28 });
const sha = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 16);

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as { entries: ManifestEntry[] };
const topicTagFiles = jsonFiles(join(CORPUS, "topic-tags")).map((p) =>
  load<{ shiurim: { shiurId: string; topics: unknown[]; sections: { index: number; topicIds: string[] }[] }[] }>(p),
);
const storiesFile = load<Story[]>(join(CORPUS, "stories.json"));
const clusterFiles = jsonFiles(join(CORPUS, "teaching-clusters")).map((p) => load<TeachingCluster[]>(p));
const conceptsFile = load<Concept[]>(join(CORPUS, "concepts.json"));
const log: Record<string, { gitRef: string; oldExtraction: string; newExtraction: string; remappedAt: string }> = existsSync(LOG_PATH)
  ? (JSON.parse(readFileSync(LOG_PATH, "utf8")) as Record<string, { gitRef: string; oldExtraction: string; newExtraction: string; remappedAt: string }>)
  : {};

interface ReviewEntry {
  shiurId: string;
  kind: "story" | "insight";
  reason: string;
  old: { index: number; label: string; span: MatchItem["span"] };
  candidates: { index: number; label: string; sim: number; overlapSec: number; span: MatchItem["span"] }[];
  /** Corpus references the old item carried, removed until a decision re-adds them. */
  refs: string[];
}
const review: ReviewEntry[] = [];
let failed = false;

// ---------- per shiur ----------

for (const id of shiurIds) {
  console.log(`\n=== ${id}`);
  const entry = manifest.entries.find((e) => e.shiurId === id);
  if (entry?.status !== "done") console.log(`  warning: manifest status is ${entry?.status ?? "missing"}; corpus:assemble only reads done shiurim`);
  const newExPath = join(SHIURIM_DIR, id, "extraction.json");
  const newMetaPath = join(SHIURIM_DIR, id, "meta.json");
  if (!existsSync(newExPath) || !existsSync(newMetaPath)) {
    console.log(`  ERROR: ${newExPath} or meta.json missing; skipped`);
    failed = true;
    continue;
  }
  let oldExText: string;
  let oldMetaText: string;
  try {
    oldExText = gitShow(`${SHIURIM_DIR}/${id}/extraction.json`);
    oldMetaText = gitShow(`${SHIURIM_DIR}/${id}/meta.json`);
  } catch {
    console.log(`  ERROR: no old extraction/meta at ${gitRef}; skipped`);
    failed = true;
    continue;
  }
  const newExText = readFileSync(newExPath, "utf8");
  const oldHash = sha(oldExText);
  const newHash = sha(newExText);
  if (oldHash === newHash) {
    console.log("  ERROR: the extraction is unchanged since gitRef; nothing to remap, skipped");
    failed = true;
    continue;
  }
  const prev = log[id];
  if (prev && prev.newExtraction === newHash && !force) {
    console.log(`  ERROR: already remapped onto this extraction (${prev.remappedAt}, from ${prev.gitRef}); --force to redo. Skipped`);
    failed = true;
    continue;
  }
  const oldEx = JSON.parse(oldExText) as Extraction;
  const newEx = JSON.parse(newExText) as Extraction;
  const oldV = { extraction: oldEx, recordings: (JSON.parse(oldMetaText) as Meta).recordings };
  const newV = { extraction: newEx, recordings: (JSON.parse(readFileSync(newMetaPath, "utf8")) as Meta).recordings };
  const map: ShiurRemap = remapShiur(oldV, newV);
  let badDecision = false;
  for (const d of decisions.filter((x) => x.shiurId === id)) {
    const list = d.kind === "story" ? map.stories : map.insights;
    const n = d.kind === "story" ? newEx.stories.length : newEx.insights.length;
    const m = list[d.old];
    if (!m || (d.new !== null && (d.new < 0 || d.new >= n)) || (d.new !== null && list.some((x) => x !== m && x.status === "mapped" && x.new === d.new))) {
      console.log(`  ERROR: decision ${JSON.stringify(d)} does not fit (index out of range or new item already mapped); skipped shiur`);
      badDecision = true;
      continue;
    }
    Object.assign(m, d.new === null ? { status: "unmatched", new: null, reason: "decision: no match" } : { status: "mapped", new: d.new, reason: "decision" });
  }
  if (badDecision) {
    failed = true;
    continue;
  }

  // Corpus references to this shiur, checked against the old extraction first.
  const tagEntries = topicTagFiles.flatMap((f) => f.data.shiurim.filter((s) => s.shiurId === id).map((s) => ({ f, s })));
  const linkFile = existsSync(join(CORPUS, "raw/links", `${id}.json`)) ? load<{ sourceWorkIds?: (string | null)[] }>(join(CORPUS, "raw/links", `${id}.json`)) : null;
  const tellings = storiesFile.data.flatMap((st) => st.tellings.filter((t) => t.shiurId === id).map((t) => ({ st, t })));
  const members = clusterFiles.flatMap((f) => f.data.flatMap((c) => c.members.filter((m) => m.shiurId === id).map((m) => ({ f, c, m }))));
  const exRefs = conceptsFile.data.flatMap((c) => c.exampleRefs.filter((r) => r.shiurId === id).map((r) => ({ c, r })));
  const bad = [
    ...tagEntries.flatMap(({ s }) => s.sections.filter((x) => x.index >= oldEx.sections.length).map((x) => `section ${x.index}`)),
    ...tellings.filter(({ t }) => t.storyIndex >= oldEx.stories.length).map(({ t }) => `story ${t.storyIndex}`),
    ...members.filter(({ m }) => m.insightIndex >= oldEx.insights.length).map(({ m }) => `insight ${m.insightIndex}`),
    ...exRefs.filter(({ r }) => r.sectionIndex >= oldEx.sections.length).map(({ r }) => `exampleRef ${r.sectionIndex}`),
    ...(linkFile && (linkFile.data.sourceWorkIds ?? []).length !== oldEx.sources.length ? ["sourceWorkIds length"] : []),
  ];
  if (bad.length) {
    console.log(`  ERROR: corpus references do not fit the extraction at ${gitRef} (${bad.join(", ")}); is the corpus already remapped? Skipped`);
    failed = true;
    continue;
  }

  // Sections (topic-tags) and concept exampleRefs.
  for (const { f, s } of tagEntries) {
    const before = s.sections.length;
    s.sections = remapSectionTopics(map.sections, new Map(s.sections.map((x) => [x.index, x.topicIds])));
    f.dirty = true;
    console.log(`  sections: ${oldEx.sections.length} old -> ${newEx.sections.length} new; tagged ${before} -> ${s.sections.length}`);
  }
  if (!tagEntries.length) console.log("  sections: no topic-tags entry");
  map.sections.forNew.forEach((olds, j) =>
    console.log(`    new ${j} "${newEx.sections[j]!.title.en}" <- ${olds.length ? olds.map((i) => `old ${i} "${oldEx.sections[i]!.title.en}"`).join(" + ") : "(none)"}`),
  );
  let refsMoved = 0;
  let refsDropped = 0;
  for (const { c, r } of exRefs) {
    const j = map.sections.forOld[r.sectionIndex] ?? null;
    if (j === null) {
      c.exampleRefs = c.exampleRefs.filter((x) => x !== r);
      refsDropped++;
    } else {
      r.sectionIndex = j;
      refsMoved++;
    }
    c.exampleRefs = c.exampleRefs.filter((x, i, a) => a.findIndex((y) => y.shiurId === x.shiurId && y.sectionIndex === x.sectionIndex) === i);
    conceptsFile.dirty = true;
  }
  if (exRefs.length) console.log(`  concept exampleRefs: ${refsMoved} moved, ${refsDropped} dropped (${exRefs.map(({ c, r }) => `${c.id}->#${r.sectionIndex}`).join(", ")})`);

  // Stories and insights.
  const report = (kind: "story" | "insight", ms: ItemMatch[], items: { old: MatchItem[]; new: MatchItem[] }, refsOf: (i: number) => string[]): void => {
    const n = { mapped: 0, unmatched: 0, review: 0 };
    for (const m of ms) n[m.status]++;
    const linkedNew = new Set(ms.filter((m) => m.new !== null).map((m) => m.new));
    const unlinked = items.new.map((_, i) => i).filter((i) => !linkedNew.has(i));
    console.log(`  ${kind === "story" ? "stories" : "insights"}: ${items.old.length} old -> ${items.new.length} new; mapped ${n.mapped}, unmatched ${n.unmatched}, needs-review ${n.review}, new unlinked ${unlinked.length}`);
    for (const m of ms) {
      const o = items.old[m.old]!;
      const refs = refsOf(m.old);
      const tag = refs.length ? ` [${refs.join(", ")}]` : "";
      if (m.status === "mapped") console.log(`    ${m.old} -> ${m.new} (${m.reason || `sim ${m.sim}`}): "${o.label}" -> "${items.new[m.new!]!.label}"${tag}`);
      else console.log(`    ${m.old} ${m.status} (${m.reason}): "${o.label}"${tag}`);
      if (m.status === "review")
        review.push({
          shiurId: id,
          kind,
          reason: m.reason,
          old: { index: m.old, label: o.label, span: o.span },
          candidates: m.candidates.map((c) => ({ ...c, label: items.new[c.index]!.label, span: items.new[c.index]!.span })),
          refs,
        });
    }
    for (const i of unlinked) console.log(`    new ${i} unlinked: "${items.new[i]!.label}"`);
  };
  report("story", map.stories, map.storyItems, (i) => tellings.filter(({ t }) => t.storyIndex === i).map(({ st }) => `story ${st.id}`));
  report("insight", map.insights, map.insightItems, (i) => members.filter(({ m }) => m.insightIndex === i).map(({ c }) => `cluster ${c.id}`));

  for (const { st, t } of tellings) {
    const m = map.stories[t.storyIndex]!;
    if (m.status === "mapped") t.storyIndex = m.new!;
    else st.tellings = st.tellings.filter((x) => x !== t);
    storiesFile.dirty = true;
  }
  for (const st of new Set(tellings.map(({ st }) => st))) {
    if (st.tellings.length) continue;
    storiesFile.data = storiesFile.data.filter((x) => x !== st);
    console.log(`  REMOVED story ${st.id}: no tellings left`);
  }
  for (const { f, c, m } of members) {
    const mm = map.insights[m.insightIndex]!;
    if (mm.status === "mapped") m.insightIndex = mm.new!;
    else c.members = c.members.filter((x) => x !== m);
    f.dirty = true;
  }
  for (const { f, c } of members) {
    if (c.members.length >= 2 || !f.data.includes(c)) continue;
    f.data = f.data.filter((x) => x !== c);
    console.log(`  REMOVED teaching cluster ${c.id}: ${c.members.length} member left (${c.members.map((x) => `${x.shiurId}[${x.insightIndex}]`).join(", ")})`);
  }

  // Sources.
  const oldIds = linkFile?.data.sourceWorkIds ?? oldEx.sources.map(() => null);
  const newIds = remapSourceWorkIds(oldIds, map.sources, newEx.sources.length);
  const carried = map.sources.filter((x) => x !== null).length;
  const droppedIds = map.sources.filter((x, i) => x === null && oldIds[i] !== null).length;
  const newUnlinked = newEx.sources.filter((_, j) => !map.sources.includes(j));
  console.log(
    `  sources: ${oldEx.sources.length} old -> ${newEx.sources.length} new; matched ${carried}, old with a work id unmatched ${droppedIds}, ` +
      `new unlinked ${newUnlinked.length} (${newUnlinked.filter((s) => s.work).length} name a work; corpus:link can resolve those)`,
  );
  map.sources.forEach((j, i) => {
    const o = oldEx.sources[i]!;
    if (j === null) {
      if (oldIds[i]) console.log(`    old ${i} unmatched: ${o.work} / ${o.ref} (${oldIds[i]})`);
    } else if (oldIds[i]) console.log(`    ${i} -> ${j}: ${o.work} / ${o.ref} -> ${newEx.sources[j]!.work} / ${newEx.sources[j]!.ref} (${oldIds[i]})`);
  });
  if (linkFile) {
    linkFile.data.sourceWorkIds = newIds;
    if (!dryRun) save(linkFile);
  } else console.log("  sources: no raw/links file");

  log[id] = { gitRef, oldExtraction: oldHash, newExtraction: newHash, remappedAt: new Date().toISOString() };
}

// ---------- write ----------

mkdirSync(dirname(reviewPath), { recursive: true });
writeFileSync(reviewPath, JSON.stringify(review, null, 1) + "\n");
console.log(`\nneeds-review: ${review.length} item(s) -> ${reviewPath}`);

if (dryRun) {
  console.log("dry run: corpus files not written");
  process.exit(failed ? 1 : 0);
}
for (const f of [...topicTagFiles, storiesFile, ...clusterFiles, conceptsFile]) if (f.dirty) save(f);
writeFileSync(LOG_PATH, JSON.stringify(log, null, 1) + "\n");

console.log("\n=== corpus:assemble");
const r = spawnSync("npm", ["run", "-s", "corpus:assemble"], { encoding: "utf8" });
const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
for (const line of out.split("\n")) if (/^(counts|integrity|issue|note)/.test(line) || r.status !== 0) console.log(line);
const clean = r.status === 0 && out.includes("integrity: no issues");
process.exit(failed || !clean ? 1 : 0);
