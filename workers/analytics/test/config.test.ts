import { describe, expect, it } from "vitest";
import { ANALYTICS_WORKER, STATS_SUBDOMAIN } from "@emunas/links";
import wranglerText from "../wrangler.jsonc?raw";
import pkg from "../package.json";
import { EVENT_DATASETS, PAGEVIEW_DATASETS } from "../src/sql.ts";

interface Section {
  name?: string;
  routes?: { pattern: string; custom_domain?: boolean }[];
  workers_dev?: boolean;
  preview_urls?: boolean;
  analytics_engine_datasets?: { binding: string; dataset: string }[];
  d1_databases?: { binding: string; database_name: string; migrations_dir: string }[];
  r2_buckets?: unknown[];
  ratelimits?: { name: string }[];
  triggers?: { crons?: string[] };
  vars?: Record<string, string>;
}
interface Config extends Section {
  main: string;
  compatibility_date: string;
  compatibility_flags: string[];
  alias: Record<string, string>;
  assets: { directory: string; binding: string; run_worker_first?: unknown };
  env: { staging: Section };
}

/** This repo's wrangler.jsonc style: comments on their own lines, no trailing commas. */
const cfg = JSON.parse(
  wranglerText
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("//"))
    .join("\n"),
) as Config;
const staging = cfg.env.staging;
const datasets = (s: Section) => Object.fromEntries((s.analytics_engine_datasets ?? []).map((d) => [d.binding, d.dataset]));

describe("wrangler.jsonc", () => {
  it("names, entry and compat", () => {
    expect(cfg.name).toBe(ANALYTICS_WORKER);
    expect(staging.name).toBe(`${ANALYTICS_WORKER}-staging`);
    expect(cfg.main).toBe("src/index.ts");
    expect(cfg.compatibility_date).toBe("2026-10-28");
    expect(cfg.compatibility_flags).toEqual(["nodejs_compat"]);
    expect(Object.keys(cfg.alias).sort()).toEqual(["counterscale-worker", "react", "react-dom", "react/jsx-dev-runtime", "react/jsx-runtime"]);
    expect(cfg.assets).toEqual({ directory: "./dist/client", binding: "ASSETS" });
  });

  it("datasets: metricsDataset (hardcoded by Counterscale) and emunas_events; *_staging on staging", () => {
    expect(datasets(cfg)).toEqual({ WEB_COUNTER_AE: "metricsDataset", EVENTS_AE: "emunas_events" });
    expect(datasets(staging)).toEqual({ WEB_COUNTER_AE: "metricsDataset_staging", EVENTS_AE: "emunas_events_staging" });
    for (const s of [cfg, staging]) {
      const d = datasets(s);
      expect(s.vars?.["AE_PAGEVIEWS_DATASET"]).toBe(d["WEB_COUNTER_AE"]);
      expect(s.vars?.["AE_EVENTS_DATASET"]).toBe(d["EVENTS_AE"]);
      expect(PAGEVIEW_DATASETS).toContain(d["WEB_COUNTER_AE"]);
      expect(EVENT_DATASETS).toContain(d["EVENTS_AE"]);
    }
  });

  it("no R2, only our rollup cron, D1 and the rate limiter in both envs", () => {
    for (const s of [cfg, staging]) {
      expect(s.r2_buckets).toBeUndefined();
      expect(s.triggers?.crons).toEqual(["17 3 * * *"]);
      expect(s.d1_databases?.map((d) => [d.binding, d.migrations_dir])).toEqual([["DB", "migrations"]]);
      expect(s.ratelimits?.map((r) => r.name)).toEqual(["RATE"]);
    }
    expect(cfg.d1_databases?.[0]?.database_name).toBe("emunas-analytics");
    expect(staging.d1_databases?.[0]?.database_name).toBe("emunas-analytics-staging");
  });

  it("only stats.<domain> in production, nothing on staging, no workers.dev or preview URLs", () => {
    expect(cfg.routes).toEqual([{ pattern: `${STATS_SUBDOMAIN}.${cfg.vars?.["EMUNAS_DOMAIN"] ?? ""}`, custom_domain: true }]);
    expect(staging.routes).toEqual([]);
    for (const s of [cfg, staging]) {
      expect(s.workers_dev).toBe(false);
      expect(s.preview_urls).toBe(false);
    }
  });

  it("vars: rollup and password auth off, Access present, option A off; no Counterscale auth secrets", () => {
    for (const s of [cfg, staging]) {
      const v = s.vars ?? {};
      expect(v["CF_STORAGE_ENABLED"]).toBe("false");
      expect(v["CF_AUTH_ENABLED"]).toBe("false");
      expect(v["COLLECT_HOST"]).toBe("off");
      expect(v["WORKER_NAME"]).toBe(s.name);
      expect(Object.keys(v)).toEqual(expect.arrayContaining(["ACCESS_TEAM_DOMAIN", "ACCESS_AUD", "EMUNAS_DOMAIN", "VERSION"]));
      for (const k of ["CF_TRACKER_SCRIPT_NAME", "CF_PASSWORD_HASH", "CF_JWT_SECRET", "CF_ACCOUNT_ID", "CF_BEARER_TOKEN"]) expect(v).not.toHaveProperty(k);
    }
  });
});

describe("package.json", () => {
  it("pins Counterscale and ua-parser-js exactly", () => {
    expect(pkg.dependencies["@counterscale/server"]).toBe("3.4.1");
    expect(cfg.vars?.["VERSION"]).toBe(pkg.dependencies["@counterscale/server"]);
    for (const v of Object.values({ ...pkg.dependencies, ...pkg.devDependencies })) expect(v).toMatch(/^\d+\.\d+\.\d+(-[\w.]+)?$/);
  });
});
