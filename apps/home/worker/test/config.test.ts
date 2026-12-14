import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ANALYTICS_WORKER, productionHosts } from "@emunas/links";
import { LIBRARY_ORIGIN_PLACEHOLDER, MEDIA_ORIGIN_PLACEHOLDER, STATS_ORIGIN_PLACEHOLDER, renderHeaders } from "@emunas/site-headers";
import { THEME_INIT_SCRIPT } from "@emunas/tokens";
import { describe, expect, it } from "vitest";
import { readJsonc } from "./jsonc.ts";

const APP = fileURLToPath(new URL("../../", import.meta.url));

interface Route {
  pattern: string;
  custom_domain?: boolean;
}
interface R2Binding {
  binding: string;
  bucket_name: string;
}
interface ServiceBinding {
  binding: string;
  service: string;
  entrypoint?: string;
}
interface AnalyticsEngineBinding {
  binding: string;
  dataset: string;
}
interface Bindings {
  r2_buckets?: R2Binding[];
  services?: ServiceBinding[];
  analytics_engine_datasets?: AnalyticsEngineBinding[];
}
interface WranglerConfig extends Bindings {
  name: string;
  main?: string;
  compatibility_date: string;
  assets: Record<string, unknown>;
  routes?: Route[];
  env: Record<string, Bindings & { name?: string; routes?: Route[] }>;
}

const cfg = readJsonc(`${APP}wrangler.jsonc`) as WranglerConfig;
const headers = readFileSync(`${APP}public/_headers`, "utf8");
const themeHash = `'sha256-${createHash("sha256").update(THEME_INIT_SCRIPT).digest("base64")}'`;

describe("apps/home/wrangler.jsonc", () => {
  it("serves dist/ with the Worker first only for /files/* and /_e/*", () => {
    expect(cfg.name).toBe("emunas-home");
    expect(cfg.main).toBe("worker/index.ts");
    expect(cfg.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(cfg.assets).toEqual({
      directory: "./dist",
      binding: "ASSETS",
      html_handling: "auto-trailing-slash",
      not_found_handling: "404-page",
      run_worker_first: ["/files/*", "/_e/*"],
    });
  });

  it("forwards analytics to the analytics Worker's Collector, per environment", () => {
    expect(cfg.services).toEqual([{ binding: "ANALYTICS", service: ANALYTICS_WORKER, entrypoint: "Collector" }]);
    expect(cfg.env["staging"]?.services).toEqual([{ binding: "ANALYTICS", service: `${ANALYTICS_WORKER}-staging`, entrypoint: "Collector" }]);
  });

  it("writes PDF downloads to the events dataset, per environment", () => {
    expect(cfg.analytics_engine_datasets).toEqual([{ binding: "EVENTS", dataset: "emunas_events" }]);
    expect(cfg.env["staging"]?.analytics_engine_datasets).toEqual([{ binding: "EVENTS", dataset: "emunas_events_staging" }]);
  });

  it("binds the emunas R2 bucket as FILES in production and staging", () => {
    const want = [{ binding: "FILES", bucket_name: "emunas" }];
    expect(cfg.r2_buckets).toEqual(want);
    expect(cfg.env["staging"]?.r2_buckets).toEqual(want);
  });

  it("is on the apex custom domain only (no www host)", () => {
    const routes = cfg.routes ?? [];
    expect(routes).toHaveLength(1);
    expect(routes[0]?.custom_domain).toBe(true);
    const apex = routes[0]?.pattern ?? "";
    expect(`https://${apex}`).toBe(productionHosts(apex).home);
  });

  it("has a staging Worker that claims no route", () => {
    expect(cfg.env["staging"]?.name).toBe("emunas-home-staging");
    expect(cfg.env["staging"]?.routes).toEqual([]);
  });

  it("has no redirects", () => {
    expect(existsSync(`${APP}public/_redirects`)).toBe(false);
  });
});

describe("apps/home/public/_headers", () => {
  const lines = headers.split("\n");
  const value = (pattern: string, name: string): string | undefined => {
    const i = lines.findIndex((l) => l.trim() === pattern);
    if (i === -1) return undefined;
    for (const l of lines.slice(i + 1)) {
      if (!/^\s/.test(l) || l.trim() === "") break;
      const m = /^\s+([A-Za-z-]+):\s*(.*)$/.exec(l);
      if (m?.[1] === name) return m[2];
    }
    return undefined;
  };

  const directives = (csp: string) =>
    new Map(csp.split(";").map((x) => { const [k = "", ...v] = x.trim().split(/\s+/); return [k, v] as const; }));
  const MEDIA = "https://media.example.org";
  const LIBRARY = "https://library.example.org";
  const renderedCsp = (statsOrigin?: string, libraryOrigin: string | null = LIBRARY): string => {
    const base = { mediaOrigin: MEDIA, libraryOrigin };
    const out = renderHeaders(headers, statsOrigin === undefined ? base : { ...base, statsOrigin });
    const ls = out.split("\n");
    const i = ls.findIndex((l) => l.trim() === "/*");
    const line = ls.slice(i + 1).find((l) => /^\s+Content-Security-Policy:/.test(l)) ?? "";
    return line.replace(/^\s+Content-Security-Policy:\s*/, "");
  };

  it("is a template with the media origin in media-src, the stats origin in connect-src and the Library in form-action", () => {
    expect(headers.match(/\{\{[A-Z0-9_]+\}\}/g)).toEqual([MEDIA_ORIGIN_PLACEHOLDER, STATS_ORIGIN_PLACEHOLDER, LIBRARY_ORIGIN_PLACEHOLDER]);
    const csp = directives(value("/*", "Content-Security-Policy") ?? "");
    expect(csp.get("media-src")).toEqual(["'self'", MEDIA_ORIGIN_PLACEHOLDER]);
    expect(csp.get("connect-src")).toEqual(["'self'", STATS_ORIGIN_PLACEHOLDER]);
    expect(csp.get("form-action")).toEqual(["'self'", LIBRARY_ORIGIN_PLACEHOLDER]);
  });

  it("renders the media host for the This week players and the Library for the search field", () => {
    const d = directives(renderedCsp());
    expect(d.get("media-src")).toEqual(["'self'", MEDIA]);
    expect(d.get("form-action")).toEqual(["'self'", LIBRARY]);
    // without configured hosts (dev and PR builds) the search target is not allowed: 'self' only
    expect(directives(renderedCsp(undefined, null)).get("form-action")).toEqual(["'self'"]);
    expect(() => renderHeaders(headers, { mediaOrigin: undefined })).toThrow(/EMUNAS_MEDIA_ORIGIN/);
  });

  it("renders connect-src 'self' without a stats origin, and adds only that origin with one", () => {
    const plain = directives(renderedCsp());
    expect(plain.get("connect-src")).toEqual(["'self'"]);
    const withStats = directives(renderedCsp("https://stats.example.org"));
    expect(withStats.get("connect-src")).toEqual(["'self'", "https://stats.example.org"]);
    for (const k of new Set([...plain.keys(), ...withStats.keys()])) {
      if (k !== "connect-src") expect(withStats.get(k), k).toEqual(plain.get(k));
    }
    expect(directives(renderedCsp()).get("script-src")).toEqual(["'self'", themeHash]);
  });

  it("refuses a stats origin with a path or over http", () => {
    expect(() => renderedCsp("https://stats.example.org/x")).toThrow();
    expect(() => renderedCsp("http://stats.example.org")).toThrow();
  });

  it("has a strict CSP with no inline styles, only the theme init script inline, and no outside origins but its placeholders", () => {
    const csp = value("/*", "Content-Security-Policy") ?? "";
    const d = directives(csp);
    expect(d.get("default-src")).toEqual(["'self'"]);
    // The one inline script, the colour-theme init, is allowed by its hash; nothing else inline.
    expect(d.get("script-src")).toEqual(["'self'", themeHash]);
    expect(d.get("style-src")).toEqual(["'self'"]);
    expect(d.get("font-src")).toEqual(["'self'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(csp).not.toMatch(/unsafe-inline|https?:/);
  });

  it("caches hashed assets forever, fonts for a day, and noindexes workers.dev", () => {
    expect(value("/_astro/*", "Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(value("/fonts/*", "Cache-Control")).not.toMatch(/immutable/);
    expect(value("https://:worker.:subdomain.workers.dev/*", "X-Robots-Tag")).toBe("noindex");
  });

  it("has every line within the platform limit", () => {
    expect(lines.every((l) => l.length <= 2000)).toBe(true);
  });
});
