import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import counterscale from "counterscale-worker";
import { COUNTRY_HEADER, IP_HEADER, SITE_HEADER } from "@emunas/analytics/worker";
import type { CollectorDeps } from "../src/collector.ts";
import type { Env } from "../src/env.ts";
import { SaltStore } from "../src/visitor.ts";

export const ctx = {
  waitUntil: (p: Promise<unknown>) => {
    pending.push(p);
  },
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;
const pending: Promise<unknown>[] = [];

export async function flushWaitUntil(): Promise<void> {
  await Promise.all(pending.splice(0));
}

export async function migrate(): Promise<void> {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
}

/** Records Analytics Engine writes (there is no local AE reader). */
export class FakeAE implements AnalyticsEngineDataset {
  points: { indexes: string[]; blobs: string[]; doubles: number[] }[] = [];
  writeDataPoint(p?: AnalyticsEngineDataPoint): void {
    this.points.push({
      indexes: (p?.indexes ?? []).map(String),
      blobs: (p?.blobs ?? []).map((b) => (b === null ? "" : typeof b === "string" ? b : new TextDecoder().decode(b))),
      doubles: [...(p?.doubles ?? [])],
    });
  }
}

export interface TestEnv extends Env {
  readonly WEB_COUNTER_AE: FakeAE;
  readonly EVENTS_AE: FakeAE;
}

export function makeEnv(overrides: Partial<Env> = {}): TestEnv {
  return {
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    WEB_COUNTER_AE: new FakeAE(),
    EVENTS_AE: new FakeAE(),
    RATE: env.RATE,
    DB: env.DB,
    CF_STORAGE_ENABLED: "false",
    CF_AUTH_ENABLED: "false",
    ACCESS_TEAM_DOMAIN: env.ACCESS_TEAM_DOMAIN,
    ACCESS_AUD: env.ACCESS_AUD,
    AE_PAGEVIEWS_DATASET: env.AE_PAGEVIEWS_DATASET,
    AE_EVENTS_DATASET: env.AE_EVENTS_DATASET,
    EMUNAS_DOMAIN: "emunas.com",
    COLLECT_HOST: "off",
    VERSION: "3.4.1",
    WORKER_NAME: "emunas-analytics",
    ...overrides,
  } as TestEnv;
}

export function makeDeps(now?: () => number): CollectorDeps {
  return now === undefined ? { counterscale, salts: new SaltStore() } : { counterscale, salts: new SaltStore(), now };
}

let ipSeq = 0;
/** A fresh client IP per call, so the rate limiter (keyed site + IP) does not carry over between tests. */
export function freshIp(): string {
  ipSeq++;
  return `10.${(ipSeq >> 8) & 255}.${ipSeq & 255}.1`;
}

export const CHROME_WIN =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** A request as `forwardAnalytics` sends it to the Collector. */
export function forwarded(
  path: string,
  opts: { site?: string | null; ip?: string | null; country?: string | null; ua?: string | null; method?: string; body?: string; headers?: Record<string, string> } = {},
): Request {
  const headers = new Headers(opts.headers ?? {});
  const ua = opts.ua === undefined ? CHROME_WIN : opts.ua;
  if (ua !== null) headers.set("user-agent", ua);
  const site = opts.site === undefined ? "library" : opts.site;
  if (site !== null) headers.set(SITE_HEADER, site);
  const ip = opts.ip === undefined ? freshIp() : opts.ip;
  if (ip !== null) headers.set(IP_HEADER, ip);
  if (opts.country !== undefined && opts.country !== null) headers.set(COUNTRY_HEADER, opts.country);
  const method = opts.method ?? (path.endsWith("/event") ? "POST" : "GET");
  const init: RequestInit = opts.body === undefined ? { method, headers } : { method, headers, body: opts.body };
  return new Request(`https://library.emunas.com${path}`, init);
}
