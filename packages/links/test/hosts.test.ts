import { describe, expect, it } from "vitest";
import {
  createLinks,
  hostsFromEnv,
  isIndexableOrigin,
  momentId,
  normalizeOrigin,
  parseMomentId,
  productionHosts,
  siteHostsFromEnv,
  validateHosts,
  workersDevHosts,
  ANALYTICS_WORKER,
  COLLECT_SUBDOMAIN,
  SITE_SUBDOMAINS,
  STATS_DEFAULT_PATH,
  STATS_SUBDOMAIN,
  isDeployBuild,
  statsCspSource,
  statsTarget,
  statsTestBuild,
  type StatsEnv,
  type StatsTarget,
} from "../src/index.ts";

describe("host config", () => {
  it("production: apex for home, library. for Quiet, analyze. for Live", () => {
    expect(productionHosts("Example.org")).toEqual({
      home: "https://example.org",
      quiet: "https://library.example.org",
      live: "https://analyze.example.org",
    });
    expect(productionHosts("www.example.org").home).toBe("https://example.org");
    expect(productionHosts("emunas.com")).toEqual({
      home: "https://emunas.com",
      quiet: "https://library.emunas.com",
      live: "https://analyze.emunas.com",
    });
    for (const sub of ["analyze", "library", "media"]) expect(() => productionHosts(`${sub}.example.org`)).toThrow(/apex/);
    expect(() => productionHosts("not a domain")).toThrow();
  });

  it("workers.dev fallbacks, production and staging", () => {
    expect(workersDevHosts("acct")).toEqual({
      home: "https://emunas-home.acct.workers.dev",
      quiet: "https://emunas-quiet.acct.workers.dev",
      live: "https://emunas-live.acct.workers.dev",
    });
    expect(workersDevHosts("acct", "staging")).toEqual({
      home: "https://emunas-home-staging.acct.workers.dev",
      quiet: "https://emunas-quiet-staging.acct.workers.dev",
      live: "https://emunas-live-staging.acct.workers.dev",
    });
    expect(() => workersDevHosts("a.b")).toThrow();
  });

  it("hostsFromEnv precedence: origins > domain > workers.dev", () => {
    expect(hostsFromEnv({ EMUNAS_DOMAIN: "example.org", EMUNAS_WORKERS_SUBDOMAIN: "acct" })).toEqual(
      productionHosts("example.org"),
    );
    expect(hostsFromEnv({ EMUNAS_DOMAIN: "", EMUNAS_WORKERS_SUBDOMAIN: "acct" })).toEqual(workersDevHosts("acct"));
    expect(hostsFromEnv({ EMUNAS_DOMAIN: "example.org", EMUNAS_WORKERS_SUBDOMAIN: "acct", EMUNAS_STAGE: "staging" })).toEqual(
      workersDevHosts("acct", "staging"),
    );
    expect(
      hostsFromEnv({
        EMUNAS_DOMAIN: "example.org",
        EMUNAS_HOME_ORIGIN: "http://localhost:4322",
        EMUNAS_QUIET_ORIGIN: "http://localhost:4321/",
        EMUNAS_LIVE_ORIGIN: "http://localhost:5173",
      }),
    ).toEqual({ home: "http://localhost:4322", quiet: "http://localhost:4321", live: "http://localhost:5173" });
    expect(hostsFromEnv({ EMUNAS_DOMAIN: "example.org", EMUNAS_HOME_ORIGIN: "http://localhost:4322" })).toEqual({
      ...productionHosts("example.org"),
      home: "http://localhost:4322",
    });
    expect(() => hostsFromEnv({})).toThrow(/no hosts configured/);
    expect(() =>
      hostsFromEnv({ EMUNAS_QUIET_ORIGIN: "http://localhost:4321", EMUNAS_LIVE_ORIGIN: "http://localhost:5173" }),
    ).toThrow(/EMUNAS_HOME_ORIGIN/);
  });

  it("siteHostsFromEnv needs only Quiet and Live", () => {
    expect(siteHostsFromEnv({ EMUNAS_DOMAIN: "example.org" })).toEqual({
      quiet: "https://library.example.org",
      live: "https://analyze.example.org",
    });
    expect(
      siteHostsFromEnv({ EMUNAS_QUIET_ORIGIN: "http://localhost:4321/", EMUNAS_LIVE_ORIGIN: "http://localhost:5173" }),
    ).toEqual({ quiet: "http://localhost:4321", live: "http://localhost:5173" });
    expect(() => siteHostsFromEnv({ EMUNAS_LIVE_ORIGIN: "http://localhost:5173" })).toThrow(/no hosts configured/);
  });

  it("rejects a Quiet origin on analyze.* and any two identical origins", () => {
    expect(() => validateHosts({ quiet: "https://analyze.example.org", live: "https://example.org" })).toThrow();
    expect(() => validateHosts({ quiet: "https://a.example", live: "https://A.example/" })).toThrow();
    expect(() =>
      validateHosts({ home: "https://library.example.org", quiet: "https://library.example.org/", live: "https://analyze.example.org" }),
    ).toThrow(/different origins/);
    expect(() =>
      validateHosts({ home: "https://analyze.example.org", quiet: "https://library.example.org", live: "https://analyze.example.org" }),
    ).toThrow(/different origins/);
    expect(validateHosts({ home: "https://Example.org/", quiet: "https://library.example.org", live: "https://analyze.example.org" })).toEqual(
      productionHosts("example.org"),
    );
    expect(() => createLinks({ hosts: { quiet: "https://analyze.x.org", live: "https://x.org" } })).toThrow();
    expect(createLinks({ hosts: productionHosts("example.org") }).hosts).toEqual({
      quiet: "https://library.example.org",
      live: "https://analyze.example.org",
    });
    expect(() => normalizeOrigin("ftp://x.org")).toThrow();
    expect(() => normalizeOrigin("https://x.org/path")).toThrow();
  });

  it("noindex for workers.dev, localhost and IPs", () => {
    expect(isIndexableOrigin("https://example.org")).toBe(true);
    expect(isIndexableOrigin("https://analyze.example.org")).toBe(true);
    expect(isIndexableOrigin("https://library.example.org")).toBe(true);
    expect(isIndexableOrigin("https://emunas-home.acct.workers.dev")).toBe(false);
    expect(isIndexableOrigin("https://emunas-quiet.acct.workers.dev")).toBe(false);
    expect(isIndexableOrigin("https://pr-12-emunas-live.acct.workers.dev")).toBe(false);
    expect(isIndexableOrigin("http://localhost:4321")).toBe(false);
    expect(isIndexableOrigin("http://127.0.0.1:8787")).toBe(false);
    expect(isIndexableOrigin("http://example.org")).toBe(false);
  });
});

describe("moment ids", () => {
  it("round-trips every kind, with hyphenated shiur ids", () => {
    for (const kind of ["s", "i", "q", "st", "tk", "kp"] as const) {
      const id = momentId("yi-zmanim-tv-bb-04", kind, 7);
      expect(parseMomentId(id)).toEqual({ shiurId: "yi-zmanim-tv-bb-04", kind, index: 7 });
    }
    expect(parseMomentId("a~st1")?.kind).toBe("st");
    expect(parseMomentId("a~x1")).toBeNull();
    expect(parseMomentId("a~s")).toBeNull();
    expect(() => momentId("a", "s", 1.5)).toThrow();
  });
});

describe("analytics hosts and target", () => {
  it("reserves the stats and collector subdomains", () => {
    expect(STATS_SUBDOMAIN).toBe("stats");
    expect(COLLECT_SUBDOMAIN).toBe("e");
    expect(ANALYTICS_WORKER).toBe("emunas-analytics");
    expect(SITE_SUBDOMAINS).toEqual(expect.arrayContaining(["library", "analyze", "media", "stats", "e"]));
    for (const sub of ["stats", "e"]) {
      expect(() => productionHosts(`${sub}.example.org`)).toThrow(/apex/);
      expect(() => hostsFromEnv({ EMUNAS_DOMAIN: `${sub}.emunas.com` })).toThrow(/apex/);
    }
  });

  const DEPLOY = { CI: "true", EMUNAS_DEPLOY: "1" } as const;
  it.each<[string, StatsEnv, StatsTarget | null]>([
    ["unset, local build", {}, null],
    ["unset, CI without deploy (unit, e2e, Lighthouse, previews)", { CI: "true" }, null],
    ["unset, deploy flag outside CI", { EMUNAS_DEPLOY: "1" }, null],
    ["unset, deploy build", DEPLOY, { kind: "path", base: "/_e" }],
    ["blank, deploy build", { ...DEPLOY, EMUNAS_STATS_URL: "  " }, { kind: "path", base: "/_e" }],
    ["off, deploy build", { ...DEPLOY, EMUNAS_STATS_URL: "off" }, null],
    ["off, local", { EMUNAS_STATS_URL: "off" }, null],
    ["explicit path, test build", { EMUNAS_STATS_URL: "/_e", EMUNAS_STATS_TEST: "1" }, { kind: "path", base: "/_e" }],
    ["nested path", { EMUNAS_STATS_URL: "/a/b_c" }, { kind: "path", base: "/a/b_c" }],
    ["https origin, normalised", { ...DEPLOY, EMUNAS_STATS_URL: "HTTPS://E.Emunas.com/" }, { kind: "origin", base: "https://e.emunas.com" }],
    ["localhost http for dev", { EMUNAS_STATS_URL: "http://localhost:8787" }, { kind: "origin", base: "http://localhost:8787" }],
    ["127.0.0.1 http for dev", { EMUNAS_STATS_URL: "http://127.0.0.1" }, { kind: "origin", base: "http://127.0.0.1" }],
  ])("%s", (_label, env, want) => {
    expect(statsTarget(env)).toEqual(want);
  });

  it.each<[string, StatsEnv]>([
    ["a path with a trailing slash", { EMUNAS_STATS_URL: "/_e/" }],
    ["a path with a query", { EMUNAS_STATS_URL: "/_e?x" }],
    ["an uppercase path", { EMUNAS_STATS_URL: "/E" }],
    ["http to a real host", { EMUNAS_STATS_URL: "http://e.emunas.com" }],
    ["an origin with a path", { EMUNAS_STATS_URL: "https://e.emunas.com/collect" }],
    ["not a URL", { EMUNAS_STATS_URL: "stats" }],
    ["the test flag in a deploy build", { ...DEPLOY, EMUNAS_STATS_TEST: "1" }],
    ["the test flag in a deploy build with a path", { ...DEPLOY, EMUNAS_STATS_URL: "/_e", EMUNAS_STATS_TEST: "true" }],
  ])("throws on %s", (_label, env) => {
    expect(() => statsTarget(env)).toThrow(/@emunas\/links/);
  });

  it("knows deploy and test builds", () => {
    expect(isDeployBuild(DEPLOY)).toBe(true);
    expect(isDeployBuild({ CI: "1", EMUNAS_DEPLOY: "0" })).toBe(false);
    expect(statsTestBuild({ EMUNAS_STATS_URL: "/_e", EMUNAS_STATS_TEST: "1" })).toBe(true);
    expect(statsTestBuild({ EMUNAS_STATS_URL: "/_e" })).toBe(false);
    expect(() => statsTestBuild({ ...DEPLOY, EMUNAS_STATS_TEST: "1" })).toThrow();
  });

  it("adds a CSP source for an origin target only", () => {
    expect(statsCspSource(null)).toBeNull();
    expect(statsCspSource({ kind: "path", base: "/_e" })).toBeNull();
    expect(statsCspSource(statsTarget({ EMUNAS_STATS_URL: "https://e.emunas.com" }))).toBe("https://e.emunas.com");
    expect(statsCspSource(statsTarget(DEPLOY))).toBeNull();
    expect(STATS_DEFAULT_PATH).toBe("/_e");
  });
});
