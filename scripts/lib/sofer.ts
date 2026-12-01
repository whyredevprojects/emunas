// Typed client for the Sofer.ai transcription API: standard batch (text only, $1.00/audio hour for v1).
//
// Docs (the request and response shapes below follow them):
//   auth (Authorization: Bearer <key>)      https://docs.sofer.ai/api-limits-and-errors , https://docs.sofer.ai/welcome
//   limits, 429 + Retry-After / X-RateLimit https://docs.sofer.ai/api-limits-and-errors
//   upload batch manifest                   https://docs.sofer.ai/api-reference/batch-transcribe/upload-batch-file
//   get batch manifest                      https://docs.sofer.ai/api-reference/batch-transcribe/get-batch-file
//   create batch transcription              https://docs.sofer.ai/api-reference/batch-transcribe/create-batch-transcription
//   get batch status                        https://docs.sofer.ai/api-reference/batch-transcribe/get-batch-status
//   get transcription                       https://docs.sofer.ai/api-reference/transcribe/get-transcription
//   get balance                             https://docs.sofer.ai/api-reference/balance/get-balance
//
// Limits (api-limits-and-errors): 5 rate-limited requests/minute per key; standard batch 5,000 files per
// UTC day per account and 1,000 audio URLs per manifest. A 402 means the balance is too low (no job started).
// Batch input is URL only (`audio_url`, a direct download URL); base64 upload exists only for single
// transcriptions (create-transcription), and page-URL extraction is not available for batches.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const SOFER_API_BASE = "https://api.sofer.ai";
/** Standard batch, model v1: USD per audio hour (create-batch-transcription, "Pricing (v1)"). */
export const STANDARD_USD_PER_HOUR = 1.0;
/** Upload-batch-file: up to 1,000 audio sources per manifest. */
export const MAX_ITEMS_PER_MANIFEST = 1000;
/** api-limits-and-errors: standard batch files per UTC day, per account. */
export const MAX_STANDARD_FILES_PER_DAY = 5000;
/** api-limits-and-errors: 5 requests/minute per key. 12.5 s between requests stays under it. */
export const DEFAULT_MIN_INTERVAL_MS = 12_500;
/** Placeholder bearer value when no key is configured; the session proxy may inject the real key. */
export const DUMMY_API_KEY = "sofer-api-key-placeholder";

// ---------------- shapes ----------------

/** Transcription status (get-transcription `info.status`, get-batch-status `transcriptions[].status`). */
export type TranscriptionStatus =
  | "RECEIVED"
  | "PENDING"
  | "PROCESSING"
  | "COMPLETED"
  | "CANCELLED"
  | "FAILED"
  | "UPLOADED"
  | "INSUFFICIENT_FUNDS";

export type BatchStatus = "RECEIVED" | "PROCESSING" | "COMPLETED" | "FAILED";
export type BatchFileStatus = "PENDING_VALIDATION" | "VALID" | "INVALID";
export type PrimaryLanguage = "en" | "he" | "yi" | "fr";
export type HebrewWordFormat = "hybrid" | "he" | "en";

/** One manifest item (upload-batch-file, "Audio Source Fields"). Speaker fields are never sent (they add $0.30/h). */
export interface BatchAudioSource {
  audio_url: string;
  title?: string;
  client_item_id?: string;
}

/** POST /v1/transcriptions/batch-files body (upload-batch-file). */
export interface BatchFileUploadRequest {
  content_type: "json";
  json_items: BatchAudioSource[];
  metadata?: { title?: string; description?: string };
}

/** Upload response; get-batch-file returns the same fields with `id` (upload-batch-file, get-batch-file). */
export interface BatchFileResponse {
  batch_file_id?: string;
  id?: string;
  item_count: number;
  size_bytes?: number;
  checksum?: string;
  created_at?: string;
  status: BatchFileStatus;
  validation_errors?: string[] | null;
  title?: string | null;
  description?: string | null;
}

/** `info` of create-batch-transcription (BatchTranscriptionRequestInfo). */
export interface BatchTranscriptionRequestInfo {
  model?: "v1" | "v0";
  title?: string;
  folder_id?: string;
  primary_language?: PrimaryLanguage;
  hebrew_word_format?: HebrewWordFormat[];
  transliteration_style?: "sephardi" | "ashkenazi";
}

/** POST /v1/transcriptions/batch body, standard mode (create-batch-transcription). */
export interface BatchTranscriptionRequest {
  processing_mode: "standard";
  batch_file_id: string;
  batch_title?: string;
  info: BatchTranscriptionRequestInfo;
}

/** create-batch-transcription response (BatchTranscriptionResponse). */
export interface BatchTranscriptionResponse {
  batch_id: string;
  transcription_ids: string[];
  total_count: number;
  status: BatchStatus;
}

/** One item of get-batch-status `transcriptions` (TranscriptionInfo). */
export interface BatchItemInfo {
  id: string;
  client_item_id: string | null;
  title: string;
  folder_id?: string | null;
  created_at: string;
  primary_language?: PrimaryLanguage;
  hebrew_word_format?: HebrewWordFormat[];
  num_speakers?: number | null;
  status: TranscriptionStatus;
  duration?: number | null;
  model?: string;
}

/** GET /v1/transcriptions/batch/{batch_id}/status (BatchStatusResponse). */
export interface BatchStatusResponse {
  batch_id: string;
  status: BatchStatus;
  total_count: number;
  completed_count: number;
  failed_count: number;
  pending_count: number;
  transcriptions: BatchItemInfo[];
}

/** Word timestamp (get-transcription `timestamps[]`). Standard batch Yiddish is text-only: expect none. */
export interface SoferTimestamp {
  word: string;
  start: number;
  end: number;
  hebrew_word_format?: (HebrewWordFormat | null)[] | null;
  speaker?: string | null;
  timing_kind?: string | null;
}

/** GET /v1/transcriptions/{id} (Transcription). The text is in `text`; metadata in `info`. */
export interface SoferTranscription {
  text: string;
  timestamps: SoferTimestamp[];
  word_timing_status?: "PENDING" | "PARTIAL" | "UNAVAILABLE" | null;
  info: {
    id: string;
    title: string;
    created_at: string;
    status: TranscriptionStatus;
    client_item_id?: string | null;
    folder_id?: string | null;
    primary_language?: PrimaryLanguage | null;
    hebrew_word_format?: HebrewWordFormat[] | null;
    num_speakers?: number | null;
    /** Seconds, a float serialised as a string (or null until known). */
    duration?: string | null;
    model?: string | null;
  };
}

/** GET /v1/balance/ (cents). */
export interface SoferBalance {
  available_balance: number;
  pending_balance: number;
  total_balance?: number;
  all_time_deposits?: number;
  all_time_spend?: number;
}

// ---------------- key ----------------

/** Same .env parsing as scripts/ingest.ts loadEnv. */
export function readDotEnv(path = join(process.cwd(), ".env")): Record<string, string> {
  const env: Record<string, string> = {};
  if (!existsSync(path)) return env;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    env[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return env;
}

/** SOFER_API_KEY from process.env, else .env, else a placeholder (the proxy may inject the real one). */
export function loadApiKey(dotEnvPath?: string): { key: string; placeholder: boolean } {
  const v = process.env.SOFER_API_KEY ?? readDotEnv(dotEnvPath).SOFER_API_KEY;
  return v ? { key: v, placeholder: false } : { key: DUMMY_API_KEY, placeholder: true };
}

// ---------------- client ----------------

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Response>;

export class SoferHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly method: string,
    readonly path: string,
  ) {
    super(`Sofer ${method} ${path}: HTTP ${status}${body ? `: ${body.slice(0, 500)}` : ""}`);
  }
  /** 402: balance too low, no job started (api-limits-and-errors). */
  get insufficientFunds(): boolean {
    return this.status === 402;
  }
}

/**
 * How a failed request may be retried:
 * - "idempotent": GETs and the free manifest upload. Retried on network errors, 429 and 5xx.
 * - "charged": create-batch, which costs money. Retried only on 429 (a documented rejection: nothing
 *   was accepted). A network error or 5xx may have been accepted, so it is thrown for the caller to record.
 */
export type RetryMode = "idempotent" | "charged";

export interface SoferClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Minimum spacing between requests (default 12.5 s, under 5/min). */
  minIntervalMs?: number;
  maxRetries?: number;
  /** A 429 asking to wait longer than this is thrown instead (e.g. the daily file quota). */
  maxRetryAfterSec?: number;
  log?: (msg: string) => void;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export class SoferClient {
  private readonly base: string;
  private readonly doFetch: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly maxRetryAfterSec: number;
  private readonly log: (msg: string) => void;
  private lastRequestAt = -Infinity;

  constructor(private readonly opts: SoferClientOptions) {
    this.base = (opts.baseUrl ?? SOFER_API_BASE).replace(/\/$/, "");
    this.doFetch = opts.fetch ?? ((url, init) => fetch(url, init));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = opts.now ?? Date.now;
    this.minIntervalMs = opts.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.maxRetries = opts.maxRetries ?? 6;
    this.maxRetryAfterSec = opts.maxRetryAfterSec ?? 900;
    this.log = opts.log ?? ((m) => console.error(m));
  }

  private async throttle(): Promise<void> {
    const wait = this.lastRequestAt + this.minIntervalMs - this.now();
    if (wait > 0) await this.sleep(wait);
    this.lastRequestAt = this.now();
  }

  private backoffMs(attempt: number): number {
    return Math.min(60_000, 2_000 * 2 ** attempt) + Math.floor(Math.random() * 1_000);
  }

  /** Returns the parsed JSON body. */
  async request<T>(method: "GET" | "POST", path: string, body: unknown, mode: RetryMode): Promise<T> {
    const url = `${this.base}${path}`;
    const headers: Record<string, string> = { Authorization: `Bearer ${this.opts.apiKey}`, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    for (let attempt = 0; ; attempt++) {
      await this.throttle();
      let res: Response;
      try {
        res = await this.doFetch(url, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      } catch (err) {
        if (mode === "charged" || attempt >= this.maxRetries) throw err;
        const ms = this.backoffMs(attempt);
        this.log(`  Sofer ${method} ${path}: ${(err as Error).message}; retry in ${Math.round(ms / 1000)} s`);
        await this.sleep(ms);
        continue;
      }
      const text = await res.text();
      if (res.ok) return (text ? JSON.parse(text) : null) as T;
      const retryable = res.status === 429 || (mode === "idempotent" && RETRYABLE_STATUS.has(res.status));
      if (!retryable || attempt >= this.maxRetries) throw new SoferHttpError(res.status, text, method, path);
      const retryAfter = Number(res.headers.get("retry-after"));
      if (res.status === 429 && Number.isFinite(retryAfter) && retryAfter > this.maxRetryAfterSec) {
        throw new SoferHttpError(res.status, text, method, path);
      }
      const ms = Math.max(this.backoffMs(attempt), Number.isFinite(retryAfter) ? retryAfter * 1000 : 0);
      this.log(`  Sofer ${method} ${path}: HTTP ${res.status}; retry in ${Math.round(ms / 1000)} s`);
      await this.sleep(ms);
    }
  }

  uploadBatchFile(req: BatchFileUploadRequest): Promise<BatchFileResponse> {
    return this.request("POST", "/v1/transcriptions/batch-files", req, "idempotent");
  }

  getBatchFile(batchFileId: string): Promise<BatchFileResponse> {
    return this.request("GET", `/v1/transcriptions/batch-files/${encodeURIComponent(batchFileId)}`, undefined, "idempotent");
  }

  createBatch(req: BatchTranscriptionRequest): Promise<BatchTranscriptionResponse> {
    return this.request("POST", "/v1/transcriptions/batch", req, "charged");
  }

  getBatchStatus(batchId: string): Promise<BatchStatusResponse> {
    return this.request("GET", `/v1/transcriptions/batch/${encodeURIComponent(batchId)}/status`, undefined, "idempotent");
  }

  /** The full response, unmodified (it is stored as is in data/sofer/raw/). */
  getTranscription(transcriptionId: string): Promise<SoferTranscription> {
    return this.request("GET", `/v1/transcriptions/${encodeURIComponent(transcriptionId)}`, undefined, "idempotent");
  }

  getBalance(): Promise<SoferBalance> {
    return this.request("GET", "/v1/balance/", undefined, "idempotent");
  }
}
