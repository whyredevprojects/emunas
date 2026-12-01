// npm run scripts:test  (node:test via tsx; the HTTP layer is stubbed, nothing reaches Sofer)
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SoferClient, type FetchLike } from "../lib/sofer.js";
import {
  checkBudget,
  fetchUpdates,
  loadLedger,
  makePlan,
  saveLedger,
  submitPlan,
  summarize,
  type IngestLike,
  type Ledger,
  type LedgerRow,
  type PlanContext,
} from "../lib/sofer-ledger.js";
import { transcriptAsr } from "../lib/manifest.js";

const ORIGIN = "https://media.test";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "sofer-test-"));
}

function ingest(): IngestLike {
  return {
    shiurim: [
      { id: "s1", lang: "yi", seriesId: "ser", recordingIds: ["r1", "r1dup"], inScope: true },
      { id: "s2", lang: "yi", seriesId: "ser", recordingIds: ["r2a", "r2b"], inScope: true },
      { id: "s3", lang: "en", seriesId: null, recordingIds: ["r3"], inScope: true },
      { id: "s4", lang: "yi", seriesId: null, recordingIds: ["r4"], inScope: false },
      { id: "s5", lang: "yi", seriesId: null, recordingIds: ["r5wma", "r5wmx"], inScope: true },
    ],
    recordings: [
      { id: "r1", audioKey: "Y/a b/r1.mp3", durationSec: 3600, duplicateOf: null, partOf: null },
      { id: "r1dup", audioKey: "Y/r1dup.mp3", durationSec: 3600, duplicateOf: "r1", partOf: null },
      { id: "r2a", audioKey: "Y/r2a.mp3", durationSec: 1800, duplicateOf: null, partOf: null },
      { id: "r2b", audioKey: "Y/r2b.mp3", durationSec: 1800, duplicateOf: null, partOf: null },
      { id: "r3", audioKey: "E/r3.mp3", durationSec: 7200, duplicateOf: null, partOf: null },
      { id: "r4", audioKey: "Y/r4.mp3", durationSec: 600, duplicateOf: null, partOf: null },
      { id: "r5wma", audioKey: "Y/r5 #1.WMA", durationSec: 900, duplicateOf: null, partOf: null },
      { id: "r5wmx", audioKey: "Y/r5other.WMA", durationSec: 900, duplicateOf: null, partOf: null },
    ],
    series: [{ id: "ser", shiurIds: ["s1", "s2"] }],
  };
}

function ctx(dir: string, ledger: Ledger = { version: 1, rows: [] }): PlanContext {
  mkdirSync(join(dir, "transcripts"), { recursive: true });
  mkdirSync(join(dir, "raw"), { recursive: true });
  return {
    ingest: ingest(),
    ledger,
    transcriptsDir: join(dir, "transcripts"),
    rawDir: join(dir, "raw"),
    transcoded: new Set(["Y/r5 #1.WMA"]),
    mediaOrigin: ORIGIN,
  };
}

function row(over: Partial<LedgerRow>): LedgerRow {
  return {
    recordingId: "r1",
    shiurId: "s1",
    lang: "yi",
    audioKey: "Y/a b/r1.mp3",
    audioUrl: `${ORIGIN}/Y/a%20b/r1.mp3`,
    durationSec: 3600,
    estUsd: 1,
    soferModel: "v1",
    options: { processing_mode: "standard", primary_language: "yi", hebrew_word_format: ["he"] },
    batchFileId: "bf",
    batchId: "b1",
    transcriptionId: null,
    clientItemId: "r1",
    status: "RECEIVED",
    submittedAt: "2026-12-01T10:00:00.000Z",
    completedAt: null,
    error: null,
    ...over,
  };
}

test("selection: all in scope, duplicates, out of scope, WMA sibling, unservable", () => {
  const p = makePlan({}, ctx(tmp()));
  assert.deepEqual(p.shiurim.map((s) => s.shiurId), ["s1", "s2", "s3", "s5"]);
  const s1 = p.shiurim[0]!;
  assert.deepEqual(s1.recordings.map((r) => r.recordingId), ["r1"]);
  assert.equal(s1.recordings[0]!.audioUrl, `${ORIGIN}/Y/a%20b/r1.mp3`);
  assert.match(s1.excluded[0]!.reason, /duplicate of r1/);
  const s5 = p.shiurim.find((s) => s.shiurId === "s5")!;
  assert.equal(s5.recordings[0]!.audioUrl, `${ORIGIN}/Y/r5%20%231.mp3`);
  assert.match(s5.excluded[0]!.reason, /no mp3/);
  assert.equal(p.totalHours, 1 + 1 + 2 + 0.25);
  assert.equal(p.totalUsd, 4.25);
});

test("selection: --shiur, --series, --lang, --limit-hours", () => {
  const c = ctx(tmp());
  assert.deepEqual(makePlan({ seriesId: "ser" }, c).shiurim.map((s) => s.shiurId), ["s1", "s2"]);
  assert.deepEqual(makePlan({ lang: "en" }, c).shiurim.map((s) => s.shiurId), ["s3"]);
  const named = makePlan({ shiurIds: ["s3", "s4"] }, c);
  assert.deepEqual(named.shiurim.map((s) => s.shiurId), ["s3"]);
  assert.deepEqual(named.skipped, [{ shiurId: "s4", reason: "out of scope" }]);
  const lim = makePlan({ limitHours: 2.5 }, c);
  assert.deepEqual(lim.shiurim.map((s) => s.shiurId), ["s1", "s2"]);
  assert.deepEqual(lim.skipped.map((s) => s.shiurId), ["s3", "s5"]);
  assert.throws(() => makePlan({ shiurIds: ["nope"] }, c), /unknown shiur/);
});

test("pre-check: Sofer transcript, raw output, live ledger row; failed rows are re-planned", () => {
  const dir = tmp();
  const ledger: Ledger = {
    version: 1,
    rows: [row({ recordingId: "r3", status: "PROCESSING" }), row({ recordingId: "r1", status: "INSUFFICIENT_FUNDS" })],
  };
  const c = ctx(dir, ledger);
  writeFileSync(join(dir, "transcripts", "r2a.json"), JSON.stringify({ model: "sofer.ai/v1", mode: null }));
  writeFileSync(join(dir, "transcripts", "r2b.json"), JSON.stringify({ model: "ivrit-ai/x", mode: "careful" }));
  writeFileSync(join(dir, "raw", "r5wma.json"), "{}");
  const p = makePlan({}, c);
  assert.deepEqual(p.shiurim.map((s) => s.shiurId), ["s1", "s2"]);
  const s2 = p.shiurim[1]!;
  assert.deepEqual(s2.recordings.map((r) => r.recordingId), ["r2b"]);
  assert.equal(s2.excluded[0]!.precheck, true, "partly excluded shiur is reported");
  assert.match(s2.excluded[0]!.reason, /Sofer transcript/);
  assert.match(p.skipped.find((s) => s.shiurId === "s3")!.reason, /ledger row PROCESSING/);
  assert.match(p.skipped.find((s) => s.shiurId === "s5")!.reason, /raw Sofer output/);
});

test("max-usd guard counts today's ledger rows only", () => {
  const plan = makePlan({ seriesId: "ser" }, ctx(tmp())); // $2
  const ledger: Ledger = {
    version: 1,
    rows: [row({ estUsd: 3, submittedAt: "2026-12-01T01:00:00Z" }), row({ estUsd: 50, submittedAt: "2026-11-30T23:00:00Z" })],
  };
  assert.equal(checkBudget(plan, ledger, 5, "2026-12-01T12:00:00Z", 5000).ok, true);
  const over = checkBudget(plan, ledger, 4.99, "2026-12-01T12:00:00Z", 5000);
  assert.equal(over.ok, false);
  assert.equal(over.spentTodayUsd, 3);
  assert.equal(checkBudget(plan, ledger, 100, "2026-12-01T12:00:00Z", 2).ok, false, "daily file quota");
});

test("ledger round-trip, atomic write", () => {
  const dir = tmp();
  const path = join(dir, "sofer", "ledger.json");
  assert.deepEqual(loadLedger(path), { version: 1, rows: [] });
  const l: Ledger = { version: 1, rows: [row({}), row({ recordingId: "r2", status: "COMPLETED", completedAt: "2026-12-02T00:00:00Z" })] };
  saveLedger(l, path);
  assert.deepEqual(loadLedger(path), l);
  assert.deepEqual(readdirSync(join(dir, "sofer")), ["ledger.json"]);
  assert.equal(readFileSync(path, "utf8").split("\n").length, 5, "one row per line");
  assert.equal(summarize(l).totalHours, 2);
});

type Handler = (method: string, path: string, body: unknown) => { status: number; body: unknown; headers?: Record<string, string> };

function stubClient(handler: Handler): { client: SoferClient; calls: { method: string; path: string; body: unknown; auth: string }[] } {
  const calls: { method: string; path: string; body: unknown; auth: string }[] = [];
  const fetch: FetchLike = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, path, body, auth: init.headers.Authorization ?? "" });
    const r = handler(init.method, path, body);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers ?? {} });
  };
  return { client: new SoferClient({ apiKey: "k", fetch, minIntervalMs: 0, sleep: async () => {}, log: () => {} }), calls };
}

test("submit then fetch, HTTP stubbed", async () => {
  const dir = tmp();
  const ledgerPath = join(dir, "ledger.json");
  const rawDir = join(dir, "raw");
  const plan = makePlan({ shiurIds: ["s2", "s3"] }, ctx(dir));
  let fileGets = 0;
  const { client, calls } = stubClient((m, p) => {
    if (m === "POST" && p === "/v1/transcriptions/batch-files") return { status: 200, body: { batch_file_id: `bf-${calls.length}`, item_count: 1, status: "PENDING_VALIDATION" } };
    if (m === "GET" && p.startsWith("/v1/transcriptions/batch-files/")) return { status: 200, body: { id: "x", item_count: 1, status: fileGets++ ? "VALID" : "PENDING_VALIDATION" } };
    if (m === "POST" && p === "/v1/transcriptions/batch") {
      const n = calls.filter((c) => c.path === p).length;
      return { status: 200, body: { batch_id: `B${n}`, transcription_ids: n === 1 ? ["t2a", "t2b"] : ["t3"], total_count: n === 1 ? 2 : 1, status: "RECEIVED" } };
    }
    throw new Error(`unexpected ${m} ${p}`);
  });
  const res = await submitPlan(plan, { client, ledgerPath, sleep: async () => {}, now: () => "2026-12-01T10:00:00.000Z", log: () => {} });
  assert.deepEqual(res.batches, [
    { lang: "yi", batchId: "B1", count: 2 },
    { lang: "en", batchId: "B2", count: 1 },
  ]);
  const upload = calls[0]!.body as { content_type: string; json_items: Record<string, unknown>[] };
  assert.equal(calls[0]!.auth, "Bearer k");
  assert.equal(upload.content_type, "json");
  assert.deepEqual(upload.json_items[0], { audio_url: `${ORIGIN}/Y/r2a.mp3`, title: "r2a", client_item_id: "r2a" });
  const create = calls.find((c) => c.path === "/v1/transcriptions/batch")!.body as Record<string, unknown>;
  assert.deepEqual(create.info, { model: "v1", primary_language: "yi", hebrew_word_format: ["he"] });
  assert.equal(create.processing_mode, "standard");
  let l = loadLedger(ledgerPath);
  assert.deepEqual(l.rows.map((r) => [r.recordingId, r.batchId, r.status, r.transcriptionId]), [
    ["r2a", "B1", "RECEIVED", null],
    ["r2b", "B1", "RECEIVED", null],
    ["r3", "B2", "RECEIVED", "t3"],
  ]);

  const item = (id: string, cid: string, status: string) => ({ id, client_item_id: cid, title: cid, created_at: "", status });
  const f = stubClient((m, p) => {
    if (p === "/v1/transcriptions/batch/B1/status")
      return { status: 200, body: { batch_id: "B1", status: "PROCESSING", total_count: 2, completed_count: 1, failed_count: 1, pending_count: 0, transcriptions: [item("t2a", "r2a", "COMPLETED"), item("t2b", "r2b", "INSUFFICIENT_FUNDS")] } };
    if (p === "/v1/transcriptions/batch/B2/status")
      return { status: 200, body: { batch_id: "B2", status: "PROCESSING", total_count: 1, completed_count: 0, failed_count: 0, pending_count: 1, transcriptions: [item("t3", "r3", "PROCESSING")] } };
    if (p === "/v1/transcriptions/t2a") return { status: 200, body: { text: "...", timestamps: [], info: { id: "t2a", title: "r2a", created_at: "", status: "COMPLETED", client_item_id: "r2a" } } };
    throw new Error(`unexpected ${m} ${p}`);
  });
  const fr = await fetchUpdates({ client: f.client, ledgerPath, rawDir, now: () => "2026-12-02T00:00:00.000Z", log: () => {} });
  assert.deepEqual(fr.completed, ["r2a"]);
  assert.deepEqual(fr.failed, [{ recordingId: "r2b", status: "INSUFFICIENT_FUNDS" }]);
  assert.equal(fr.stillRunning, 1);
  assert.equal(JSON.parse(readFileSync(join(rawDir, "r2a.json"), "utf8")).info.id, "t2a");
  l = loadLedger(ledgerPath);
  assert.deepEqual(l.rows.map((r) => [r.recordingId, r.status, r.transcriptionId]), [
    ["r2a", "COMPLETED", "t2a"],
    ["r2b", "INSUFFICIENT_FUNDS", "t2b"],
    ["r3", "PROCESSING", "t3"],
  ]);
  // the next plan re-plans only the INSUFFICIENT_FUNDS recording
  const again = makePlan({ shiurIds: ["s2", "s3"] }, { ...ctx(dir, l), rawDir });
  assert.deepEqual(again.shiurim.flatMap((s) => s.recordings.map((r) => r.recordingId)), ["r2b"]);
});

test("create-batch: 500 is not retried and writes UNKNOWN rows; 402 writes nothing", async () => {
  for (const [status, expectRows] of [[500, 1], [402, 0]] as const) {
    const dir = tmp();
    const ledgerPath = join(dir, "ledger.json");
    const plan = makePlan({ shiurIds: ["s3"] }, ctx(dir));
    const { client, calls } = stubClient((m, p) => {
      if (p === "/v1/transcriptions/batch-files") return { status: 200, body: { batch_file_id: "bf", item_count: 1, status: "VALID" } };
      return { status, body: "nope" };
    });
    await assert.rejects(submitPlan(plan, { client, ledgerPath, log: () => {} }));
    assert.equal(calls.filter((c) => c.path === "/v1/transcriptions/batch").length, 1);
    const rows = loadLedger(ledgerPath).rows;
    assert.equal(rows.length, expectRows);
    if (expectRows) assert.equal(rows[0]!.status, "UNKNOWN");
    // an UNKNOWN row blocks resubmission
    assert.equal(makePlan({ shiurIds: ["s3"] }, ctx(dir, loadLedger(ledgerPath))).shiurim.length, expectRows ? 0 : 1);
  }
});

test("client retries GETs on 503 and 429", async () => {
  let n = 0;
  const { client } = stubClient(() => {
    n++;
    if (n === 1) return { status: 503, body: "busy" };
    if (n === 2) return { status: 429, body: "slow down", headers: { "Retry-After": "1" } };
    return { status: 200, body: { available_balance: 500, pending_balance: 0 } };
  });
  assert.equal((await client.getBalance()).available_balance, 500);
  assert.equal(n, 3);
  const daily = stubClient(() => ({ status: 429, body: "daily", headers: { "Retry-After": "3600" } }));
  await assert.rejects(daily.client.getBalance(), /HTTP 429/);
});

test("asr policy: array of alternatives, modelPrefix", () => {
  const dir = tmp();
  const policy = join(dir, "policy.json");
  writeFileSync(policy, JSON.stringify({ yi: [{ mode: "careful" }, { modelPrefix: "sofer.ai/" }], en: null, he: [{ mode: "careful" }], xx: { mode: "careful" } }));
  const tdir = join(dir, "t");
  mkdirSync(tdir);
  writeFileSync(join(tdir, "a.json"), JSON.stringify({ model: "ivrit-ai/x", mode: "careful" }));
  writeFileSync(join(tdir, "b.json"), JSON.stringify({ model: "sofer.ai/v1", mode: null }));
  writeFileSync(join(tdir, "c.json"), JSON.stringify({ model: "ivrit-ai/x", mode: null }));
  assert.equal(transcriptAsr(["a", "b"], "yi", tdir, policy).redone, true);
  assert.equal(transcriptAsr(["a", "c"], "yi", tdir, policy).redone, false);
  assert.equal(transcriptAsr(["c"], "en", tdir, policy).redone, true);
  assert.equal(transcriptAsr(["b"], "he", tdir, policy).redone, false);
  assert.ok(existsSync(policy));
  assert.throws(() => transcriptAsr(["b"], "xx", tdir, policy), /must be null or a non-empty array/); // a single object is not accepted
});
