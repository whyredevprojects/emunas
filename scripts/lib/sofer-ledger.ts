// Sofer.ai purchase planning, the submission ledger (data/sofer/ledger.json) and the submit/fetch steps.
// The HTTP layer is scripts/lib/sofer.ts; the CLI is scripts/sofer.ts.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  MAX_ITEMS_PER_MANIFEST,
  SoferHttpError,
  STANDARD_USD_PER_HOUR,
  type BatchFileResponse,
  type HebrewWordFormat,
  type SoferClient,
  type TranscriptionStatus,
} from "./sofer.js";

export const LEDGER_PATH = "data/sofer/ledger.json";
export const RAW_DIR = "data/sofer/raw";
export const TRANSCRIPTS_DIR = "data/transcripts";
export const TRANSCODED_PATH = "site-policy/audio-transcoded.json";
/** The emunas bucket's public custom domain (checked publicly fetchable with a HEAD request). */
export const DEFAULT_MEDIA_ORIGIN = "https://media.emunas.com";
/** `model` prefix of compact transcripts made from Sofer output (config/asr-policy.json). */
export const SOFER_MODEL_PREFIX = "sofer.ai/";

export type Lang = "yi" | "en";

// ---------------- ledger ----------------

/**
 * Sofer's transcription statuses, plus UNKNOWN: create-batch failed in a way that may still have been
 * accepted (network error or 5xx). An UNKNOWN row blocks resubmission until someone checks the Sofer
 * dashboard and edits the row by hand.
 */
export type RowStatus = TranscriptionStatus | "UNKNOWN";
/** Rows in these states may be planned and submitted again (a new row is added). */
export const FAILED_STATES: ReadonlySet<RowStatus> = new Set<RowStatus>(["FAILED", "CANCELLED", "INSUFFICIENT_FUNDS"]);

export interface SoferOptions {
  processing_mode: "standard";
  primary_language: Lang;
  hebrew_word_format: HebrewWordFormat[];
}

export interface LedgerRow {
  recordingId: string;
  shiurId: string;
  lang: Lang;
  audioKey: string;
  /** The URL Sofer downloads (the mp3 transcode for the listed WMA files). */
  audioUrl: string;
  durationSec: number;
  estUsd: number;
  soferModel: "v1";
  options: SoferOptions;
  /** Manifest id from upload-batch-file. */
  batchFileId: string | null;
  batchId: string | null;
  transcriptionId: string | null;
  /** = recordingId. */
  clientItemId: string;
  /** COMPLETED only once the raw response is in data/sofer/raw/<recordingId>.json. */
  status: RowStatus;
  submittedAt: string;
  completedAt: string | null;
  error: string | null;
}

export interface Ledger {
  version: 1;
  rows: LedgerRow[];
}

export function loadLedger(path = LEDGER_PATH): Ledger {
  if (!existsSync(path)) return { version: 1, rows: [] };
  const l = JSON.parse(readFileSync(path, "utf8")) as Ledger;
  if (l.version !== 1 || !Array.isArray(l.rows)) throw new Error(`${path}: not a version 1 ledger`);
  return l;
}

/** Atomic write (tmp file + rename); one row per line so git diffs stay small. */
export function saveLedger(l: Ledger, path = LEDGER_PATH): void {
  const lines = l.rows.map((r) => `  ${JSON.stringify(r)}`);
  writeAtomic(path, `{"version":1,"rows":[\n${lines.join(",\n")}\n]}\n`);
}

export function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function isFailed(r: LedgerRow): boolean {
  return FAILED_STATES.has(r.status);
}

/** Polled by fetch: submitted, not finished, not failed, not UNKNOWN. */
export function isInProgress(r: LedgerRow): boolean {
  return r.status !== "COMPLETED" && r.status !== "UNKNOWN" && !isFailed(r) && r.batchId !== null;
}

// ---------------- ingest ----------------

export interface IngestShiur {
  id: string;
  lang: Lang;
  seriesId: string | null;
  recordingIds: string[];
  inScope: boolean;
}
export interface IngestRecording {
  id: string;
  audioKey: string;
  durationSec: number | null;
  duplicateOf: string | null;
  partOf: string | null;
}
export interface IngestLike {
  shiurim: IngestShiur[];
  recordings: IngestRecording[];
  series?: { id: string; shiurIds: string[] }[];
}

// ---------------- plan ----------------

export interface Selection {
  shiurIds?: string[];
  seriesId?: string;
  lang?: Lang;
  limitHours?: number;
}

export interface PlanContext {
  ingest: IngestLike;
  ledger: Ledger;
  transcriptsDir?: string;
  rawDir?: string;
  /** Original keys whose `.mp3` transcode is served instead (site-policy/audio-transcoded.json). */
  transcoded: ReadonlySet<string>;
  mediaOrigin: string;
}

export interface PlannedRecording {
  recordingId: string;
  shiurId: string;
  lang: Lang;
  audioKey: string;
  audioUrl: string;
  durationSec: number;
  estUsd: number;
}

export interface Exclusion {
  recordingId: string;
  reason: string;
  /** True for the pre-check (already bought or in flight), false for duplicates and unusable files. */
  precheck: boolean;
}

export interface PlannedShiur {
  shiurId: string;
  lang: Lang;
  recordings: PlannedRecording[];
  excluded: Exclusion[];
  hours: number;
  estUsd: number;
}

export interface Plan {
  shiurim: PlannedShiur[];
  /** Shiurim not in the plan, with why. */
  skipped: { shiurId: string; reason: string }[];
  totalHours: number;
  totalUsd: number;
}

export function estUsd(durationSec: number): number {
  return Math.round((durationSec / 3600) * STANDARD_USD_PER_HOUR * 10000) / 10000;
}

/** Same encoding as packages/audio encodeKeyPath (each `/` segment with encodeURIComponent). */
export function mediaUrl(key: string, origin: string): string {
  return `${origin.replace(/\/$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** The key Sofer should download: mp3 as is, a listed WMA's `.mp3` sibling, else null. */
export function submitKey(audioKey: string, transcoded: ReadonlySet<string>): string | null {
  if (/\.mp3$/i.test(audioKey)) return audioKey;
  if (!transcoded.has(audioKey)) return null;
  const dot = audioKey.lastIndexOf(".");
  return dot > audioKey.lastIndexOf("/") + 1 ? `${audioKey.slice(0, dot)}.mp3` : null;
}

/** Model of the compact transcript, or null when there is none. */
function transcriptModel(dir: string, id: string): string | null {
  const p = join(dir, `${id}.json`);
  if (!existsSync(p)) return null;
  return (JSON.parse(readFileSync(p, "utf8")) as { model?: string | null }).model ?? "";
}

/** Why a recording must not be bought again, or null. */
export function precheckReason(id: string, ctx: PlanContext): string | null {
  const model = transcriptModel(ctx.transcriptsDir ?? TRANSCRIPTS_DIR, id);
  if (model?.startsWith(SOFER_MODEL_PREFIX)) return `already has a Sofer transcript (${model})`;
  if (existsSync(join(ctx.rawDir ?? RAW_DIR, `${id}.json`))) return "raw Sofer output already fetched";
  const live = ctx.ledger.rows.find((r) => r.recordingId === id && !isFailed(r));
  if (live) return `ledger row ${live.status} (batch ${live.batchId ?? "?"})`;
  return null;
}

function selectShiurim(sel: Selection, ingest: IngestLike, skipped: Plan["skipped"]): IngestShiur[] {
  const byId = new Map(ingest.shiurim.map((s) => [s.id, s]));
  let ids: string[] | null = null;
  if (sel.shiurIds?.length || sel.seriesId) {
    ids = [...(sel.shiurIds ?? [])];
    if (sel.seriesId) {
      const series = ingest.series?.find((x) => x.id === sel.seriesId);
      const members = series?.shiurIds ?? ingest.shiurim.filter((s) => s.seriesId === sel.seriesId).map((s) => s.id);
      if (!members.length) throw new Error(`unknown series ${sel.seriesId}`);
      ids.push(...members);
    }
  }
  const out: IngestShiur[] = [];
  const seen = new Set<string>();
  for (const id of ids ?? ingest.shiurim.map((s) => s.id)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const s = byId.get(id);
    if (!s) throw new Error(`unknown shiur ${id}`);
    if (sel.lang && s.lang !== sel.lang) continue;
    if (!s.inScope) {
      if (ids) skipped.push({ shiurId: id, reason: "out of scope" });
      continue;
    }
    out.push(s);
  }
  return out;
}

/** Whole shiurim in selection order, after the pre-check; `limitHours` stops at the first shiur that no longer fits. */
export function makePlan(sel: Selection, ctx: PlanContext): Plan {
  const skipped: Plan["skipped"] = [];
  const recById = new Map(ctx.ingest.recordings.map((r) => [r.id, r]));
  const taken = new Set<string>();
  const shiurim: PlannedShiur[] = [];
  let totalHours = 0;
  let full = false;
  for (const s of selectShiurim(sel, ctx.ingest, skipped)) {
    if (full) {
      skipped.push({ shiurId: s.id, reason: "over --limit-hours" });
      continue;
    }
    const ps: PlannedShiur = { shiurId: s.id, lang: s.lang, recordings: [], excluded: [], hours: 0, estUsd: 0 };
    for (const rid of s.recordingIds) {
      const r = recById.get(rid);
      const ex = (reason: string, precheck: boolean) => ps.excluded.push({ recordingId: rid, reason, precheck });
      if (!r) ex("not in ingest recordings", false);
      else if (r.duplicateOf) ex(`duplicate of ${r.duplicateOf}`, false);
      else if (r.partOf) ex(`part of ${r.partOf}`, false);
      else if (taken.has(rid)) ex("already planned under another shiur", false);
      else {
        const pre = precheckReason(rid, ctx);
        const key = submitKey(r.audioKey, ctx.transcoded);
        if (pre) ex(pre, true);
        else if (!key) ex("no mp3 to submit", false);
        else if (!r.durationSec || r.durationSec <= 0) ex("no duration in ingest", false);
        else {
          ps.recordings.push({
            recordingId: rid,
            shiurId: s.id,
            lang: s.lang,
            audioKey: r.audioKey,
            audioUrl: mediaUrl(key, ctx.mediaOrigin),
            durationSec: r.durationSec,
            estUsd: estUsd(r.durationSec),
          });
        }
      }
    }
    if (!ps.recordings.length) {
      skipped.push({ shiurId: s.id, reason: ps.excluded.map((e) => `${e.recordingId}: ${e.reason}`).join("; ") || "no recordings" });
      continue;
    }
    ps.hours = ps.recordings.reduce((a, r) => a + r.durationSec, 0) / 3600;
    ps.estUsd = ps.recordings.reduce((a, r) => a + r.estUsd, 0);
    if (sel.limitHours !== undefined && totalHours + ps.hours > sel.limitHours) {
      full = true;
      skipped.push({ shiurId: s.id, reason: "over --limit-hours" });
      continue;
    }
    totalHours += ps.hours;
    shiurim.push(ps);
    for (const r of ps.recordings) taken.add(r.recordingId);
  }
  return { shiurim, skipped, totalHours, totalUsd: shiurim.reduce((a, s) => a + s.estUsd, 0) };
}

export function planRecordings(plan: Plan): PlannedRecording[] {
  return plan.shiurim.flatMap((s) => s.recordings);
}

// ---------------- guards ----------------

export function utcDay(iso: string): string {
  return iso.slice(0, 10);
}

/** Estimated USD of ledger rows submitted on `day` (UTC), whatever their status. */
export function spentOnDay(ledger: Ledger, day: string): number {
  return ledger.rows.filter((r) => utcDay(r.submittedAt) === day).reduce((a, r) => a + r.estUsd, 0);
}

export interface BudgetCheck {
  ok: boolean;
  planUsd: number;
  spentTodayUsd: number;
  totalUsd: number;
  maxUsd: number;
  filesToday: number;
  message: string;
}

/** --max-usd guard: plan + today's ledger spend must not exceed maxUsd; also the daily file quota. */
export function checkBudget(plan: Plan, ledger: Ledger, maxUsd: number, nowIso: string, maxFilesPerDay: number): BudgetCheck {
  const day = utcDay(nowIso);
  const spentTodayUsd = spentOnDay(ledger, day);
  const totalUsd = plan.totalUsd + spentTodayUsd;
  const filesToday = ledger.rows.filter((r) => utcDay(r.submittedAt) === day).length + planRecordings(plan).length;
  let message = `plan $${plan.totalUsd.toFixed(2)} + already submitted today (UTC ${day}) $${spentTodayUsd.toFixed(2)} = $${totalUsd.toFixed(2)} (max $${maxUsd.toFixed(2)})`;
  let ok = Number.isFinite(maxUsd) && maxUsd > 0 && totalUsd <= maxUsd + 1e-9;
  if (filesToday > maxFilesPerDay) {
    ok = false;
    message += `; ${filesToday} files today exceeds the ${maxFilesPerDay}/day standard batch quota`;
  }
  return { ok, planUsd: plan.totalUsd, spentTodayUsd, totalUsd, maxUsd, filesToday, message };
}

// ---------------- submit ----------------

export function soferOptions(lang: Lang, hebrewWordFormat: HebrewWordFormat[]): SoferOptions {
  return { processing_mode: "standard", primary_language: lang, hebrew_word_format: hebrewWordFormat };
}

export interface SubmitDeps {
  client: SoferClient;
  ledgerPath?: string;
  /** hebrew_word_format per language. Defaults: en ["hybrid"] (the owner's choice), yi ["he"] (the only format Sofer.ai supports for a non-English primary language). */
  hebrewWordFormat?: Partial<Record<Lang, HebrewWordFormat[]>>;
  now?: () => string;
  log?: (msg: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Manifest validation polling. */
  validationPollMs?: number;
  validationTimeoutMs?: number;
}

async function waitValid(dep: SubmitDeps, up: BatchFileResponse, id: string): Promise<void> {
  const sleep = dep.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = Date.now() + (dep.validationTimeoutMs ?? 15 * 60_000);
  let f = up;
  while (f.status === "PENDING_VALIDATION") {
    if (Date.now() > deadline) throw new Error(`manifest ${id} still PENDING_VALIDATION; nothing was submitted (rerun later)`);
    await sleep(dep.validationPollMs ?? 15_000);
    f = await dep.client.getBatchFile(id);
  }
  if (f.status !== "VALID") throw new Error(`manifest ${id} is ${f.status}: ${(f.validation_errors ?? []).join("; ")}`);
}

export interface SubmitResult {
  batches: { lang: Lang; batchId: string; count: number }[];
  rowsAdded: number;
}

/**
 * Uploads one manifest per language (chunks of ≤1,000), waits for VALID, creates a standard batch and
 * writes the ledger right after each create-batch call, before any polling. Stops at the first error.
 */
export async function submitPlan(plan: Plan, dep: SubmitDeps): Promise<SubmitResult> {
  const ledgerPath = dep.ledgerPath ?? LEDGER_PATH;
  const now = dep.now ?? (() => new Date().toISOString());
  const log = dep.log ?? ((m: string) => console.log(m));
  const result: SubmitResult = { batches: [], rowsAdded: 0 };
  const recs = planRecordings(plan);
  for (const lang of ["yi", "en"] as const) {
    const all = recs.filter((r) => r.lang === lang);
    for (let i = 0; i < all.length; i += MAX_ITEMS_PER_MANIFEST) {
      const chunk = all.slice(i, i + MAX_ITEMS_PER_MANIFEST);
      const opts = soferOptions(lang, dep.hebrewWordFormat?.[lang] ?? (lang === "en" ? ["hybrid"] : ["he"]));
      const title = `emunas ${lang} ${now().slice(0, 16)}Z`;
      const up = await dep.client.uploadBatchFile({
        content_type: "json",
        json_items: chunk.map((r) => ({ audio_url: r.audioUrl, title: r.recordingId, client_item_id: r.recordingId })),
        metadata: { title },
      });
      const batchFileId = up.batch_file_id ?? up.id;
      if (!batchFileId) throw new Error("upload-batch-file returned no batch_file_id");
      log(`manifest ${batchFileId}: ${up.item_count} items, ${up.status}`);
      await waitValid(dep, up, batchFileId);
      const rows = (status: RowStatus, error: string | null): LedgerRow[] =>
        chunk.map((r) => ({
          recordingId: r.recordingId,
          shiurId: r.shiurId,
          lang,
          audioKey: r.audioKey,
          audioUrl: r.audioUrl,
          durationSec: r.durationSec,
          estUsd: r.estUsd,
          soferModel: "v1",
          options: opts,
          batchFileId,
          batchId: null,
          transcriptionId: null,
          clientItemId: r.recordingId,
          status,
          submittedAt: now(),
          completedAt: null,
          error,
        }));
      let created;
      try {
        created = await dep.client.createBatch({
          processing_mode: "standard",
          batch_file_id: batchFileId,
          batch_title: title,
          info: { model: "v1", primary_language: opts.primary_language, hebrew_word_format: opts.hebrew_word_format },
        });
      } catch (err) {
        // A 4xx other than 429 is a definite refusal (402: balance too low, no job started): record nothing.
        const definite = err instanceof SoferHttpError && err.status >= 400 && err.status < 500;
        if (!definite) {
          const ledger = loadLedger(ledgerPath);
          ledger.rows.push(...rows("UNKNOWN", `create-batch outcome unknown: ${(err as Error).message}`));
          saveLedger(ledger, ledgerPath);
          log(`!!! create-batch for manifest ${batchFileId} may or may not have been accepted. ${chunk.length} rows written as UNKNOWN.`);
          log(`!!! Check the Sofer dashboard, then fix those rows in ${ledgerPath} by hand.`);
        }
        throw err;
      }
      const ledger = loadLedger(ledgerPath);
      const added = rows(created.status === "RECEIVED" ? "RECEIVED" : "PENDING", null).map((r) => ({ ...r, batchId: created.batch_id }));
      if (added.length === 1 && created.transcription_ids.length === 1) added[0]!.transcriptionId = created.transcription_ids[0]!;
      ledger.rows.push(...added);
      saveLedger(ledger, ledgerPath);
      result.batches.push({ lang, batchId: created.batch_id, count: added.length });
      result.rowsAdded += added.length;
      log(`batch ${created.batch_id}: ${created.total_count} transcriptions (${lang}), ${created.status}; ledger written`);
    }
  }
  return result;
}

// ---------------- fetch ----------------

export interface FetchDeps {
  client: SoferClient;
  ledgerPath?: string;
  rawDir?: string;
  now?: () => string;
  log?: (msg: string) => void;
}

export interface FetchResult {
  polled: number;
  completed: string[];
  failed: { recordingId: string; status: RowStatus }[];
  stillRunning: number;
  warnings: string[];
}

/** Polls every in-progress batch, writes the raw get-transcription response of each completed item and updates the ledger. */
export async function fetchUpdates(dep: FetchDeps): Promise<FetchResult> {
  const ledgerPath = dep.ledgerPath ?? LEDGER_PATH;
  const rawDir = dep.rawDir ?? RAW_DIR;
  const now = dep.now ?? (() => new Date().toISOString());
  const log = dep.log ?? ((m: string) => console.log(m));
  const ledger = loadLedger(ledgerPath);
  const res: FetchResult = { polled: 0, completed: [], failed: [], stillRunning: 0, warnings: [] };
  const batchIds = [...new Set(ledger.rows.filter(isInProgress).map((r) => r.batchId!))];
  for (const batchId of batchIds) {
    const st = await dep.client.getBatchStatus(batchId);
    res.polled++;
    log(`batch ${batchId}: ${st.status} (${st.completed_count} completed, ${st.failed_count} failed, ${st.pending_count} pending of ${st.total_count})`);
    const items = new Map(st.transcriptions.map((t) => [t.client_item_id ?? "", t]));
    for (const row of ledger.rows.filter((r) => r.batchId === batchId && isInProgress(r))) {
      const item = items.get(row.clientItemId);
      if (!item) {
        res.warnings.push(`${row.recordingId}: not in batch ${batchId} status`);
        continue;
      }
      row.transcriptionId = item.id;
      if (item.status === "COMPLETED") {
        const raw = await dep.client.getTranscription(item.id);
        if (raw.info?.status !== "COMPLETED") {
          res.warnings.push(`${row.recordingId}: batch says COMPLETED, transcription says ${raw.info?.status}`);
          continue;
        }
        writeAtomic(join(rawDir, `${row.recordingId}.json`), `${JSON.stringify(raw, null, 2)}\n`);
        row.status = "COMPLETED";
        row.completedAt = now();
        row.error = null;
        res.completed.push(row.recordingId);
      } else if (FAILED_STATES.has(item.status)) {
        row.status = item.status;
        row.completedAt = now();
        row.error =
          item.status === "INSUFFICIENT_FUNDS"
            ? "INSUFFICIENT_FUNDS: not processed; add funds, then plan and submit it again"
            : `Sofer status ${item.status}`;
        res.failed.push({ recordingId: row.recordingId, status: item.status });
      } else {
        row.status = item.status;
        res.stillRunning++;
      }
      saveLedger(ledger, ledgerPath);
    }
    saveLedger(ledger, ledgerPath);
  }
  return res;
}

// ---------------- status ----------------

export interface LedgerSummary {
  byStatus: Record<string, { count: number; hours: number; usd: number }>;
  totalHours: number;
  totalUsd: number;
  /** estUsd of rows that cost money (everything but failed states). */
  billableUsd: number;
}

export function summarize(ledger: Ledger): LedgerSummary {
  const byStatus: LedgerSummary["byStatus"] = {};
  let totalHours = 0;
  let totalUsd = 0;
  let billableUsd = 0;
  for (const r of ledger.rows) {
    const b = (byStatus[r.status] ??= { count: 0, hours: 0, usd: 0 });
    b.count++;
    b.hours += r.durationSec / 3600;
    b.usd += r.estUsd;
    totalHours += r.durationSec / 3600;
    totalUsd += r.estUsd;
    if (!isFailed(r)) billableUsd += r.estUsd;
  }
  return { byStatus, totalHours, totalUsd, billableUsd };
}
