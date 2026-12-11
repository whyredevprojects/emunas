import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseHeaders, renderHeaders } from "@emunas/site-headers";
import { STATS_PREFIX } from "@emunas/analytics";
import { ANALYTICS_WORKER } from "@emunas/links";
import { readJsonc } from "./jsonc.ts";

const APP = fileURLToPath(new URL("../../", import.meta.url));

interface Service {
  binding: string;
  service: string;
  entrypoint?: string;
}
interface WranglerConfig {
  name: string;
  main?: string;
  compatibility_date: string;
  assets: {
    directory: string;
    binding?: string;
    not_found_handling?: string;
    html_handling?: string;
    run_worker_first?: string[];
  };
  services?: Service[];
  r2_buckets?: unknown;
  vars?: Record<string, string>;
  env: Record<string, Partial<WranglerConfig>>;
}

const cfg = readJsonc(`${APP}wrangler.jsonc`) as WranglerConfig;
const raw = readFileSync(`${APP}wrangler.jsonc`, "utf8");
const template = readFileSync(`${APP}public/_headers`, "utf8");

describe("apps/live/wrangler.jsonc", () => {
  it("is the emunas-live Worker over build/client with SPA fallback", () => {
    expect(cfg.name).toBe("emunas-live");
    expect(cfg.main).toBe("worker/index.ts");
    expect(cfg.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(cfg.assets.directory).toBe("./build/client");
    expect(cfg.assets.binding).toBe("ASSETS");
    expect(cfg.assets.not_found_handling).toBe("single-page-application");
  });

  it("runs the Worker first only for /, /api/*, /admin/* and the analytics paths /_e/* (no audio route, Amendment A1)", () => {
    expect(cfg.assets.run_worker_first).toEqual(["/", "/api/*", "/admin/*", `${STATS_PREFIX}/*`]);
  });

  it("binds API to emunas-api and ANALYTICS to the analytics Collector, -staging in staging", () => {
    expect(cfg.services).toEqual([
      { binding: "API", service: "emunas-api" },
      { binding: "ANALYTICS", service: ANALYTICS_WORKER, entrypoint: "Collector" },
    ]);
    const staging = cfg.env["staging"];
    expect(staging?.name).toBe("emunas-live-staging");
    expect(staging?.services).toEqual([
      { binding: "API", service: "emunas-api-staging" },
      { binding: "ANALYTICS", service: `${ANALYTICS_WORKER}-staging`, entrypoint: "Collector" },
    ]);
  });

  it("has no R2 binding, no audio switch and no audio route", () => {
    expect(cfg.r2_buckets).toBeUndefined();
    expect(raw).not.toMatch(/AUDIO_ENABLED|r2_buckets|\/audio\//);
  });
});

describe("apps/live/public/_headers", () => {
  it("is a valid _headers file within platform limits even before rendering", () => {
    expect(parseHeaders(template).length).toBeGreaterThan(0);
  });

  it("puts the media origin into media-src only", () => {
    const out = renderHeaders(template, { mediaOrigin: "https://media.example.org/" });
    const csp = parseHeaders(out)
      .find((r) => r.pattern === "/*")
      ?.headers.find(([n]) => n === "Content-Security-Policy")?.[1];
    expect(csp).toBeDefined();
    const directives = new Map(
      csp!.split(";").map((d) => {
        const [name = "", ...vals] = d.trim().split(/\s+/);
        return [name, vals] as const;
      }),
    );
    expect(directives.get("media-src")).toEqual(["'self'", "https://media.example.org"]);
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect(directives.has("worker-src")).toBe(false);
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
  });

  it("adds a direct-transport stats origin to connect-src only; the same-origin default keeps 'self'", () => {
    const csp = (statsOrigin: string | null) => {
      const out = renderHeaders(template, { mediaOrigin: "https://media.example.org", statsOrigin });
      expect(out).not.toContain("{{");
      const value = parseHeaders(out)
        .find((r) => r.pattern === "/*")
        ?.headers.find(([n]) => n === "Content-Security-Policy")?.[1];
      return new Map(
        value!.split(";").map((d) => {
          const [name = "", ...vals] = d.trim().split(/\s+/);
          return [name, vals] as const;
        }),
      );
    };
    expect(csp(null).get("connect-src")).toEqual(["'self'"]);
    const direct = csp("https://e.example.org");
    expect(direct.get("connect-src")).toEqual(["'self'", "https://e.example.org"]);
    for (const [name, vals] of direct) if (name !== "connect-src") expect(vals.join(" "), name).not.toContain("e.example.org");
    expect(() => renderHeaders(template, { mediaOrigin: "https://media.example.org", statsOrigin: "https://e.example.org/x" })).toThrow();
    expect(() => renderHeaders(template, { mediaOrigin: "https://media.example.org", statsOrigin: "http://e.example.org" })).toThrow();
  });

  it("falls back to 'self' only when allowed to run without a media origin", () => {
    const out = renderHeaders(template, { mediaOrigin: undefined, allowMissing: true });
    expect(out).toContain("media-src 'self';");
    expect(out).toContain("connect-src 'self';");
    expect(out).not.toContain("{{");
  });

  it("sets the caching rules of §3.3 and noindex on workers.dev", () => {
    const rules = parseHeaders(template);
    const get = (pattern: string, name: string) =>
      rules.find((r) => r.pattern === pattern)?.headers.find(([n]) => n === name)?.[1];
    expect(get("/assets/*", "Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(get("/data/*", "Cache-Control")).toBe("public, max-age=300, stale-while-revalidate=86400");
    // Data files (the read-along files included) are never indexed.
    expect(get("/data/*", "X-Robots-Tag")).toBe("noindex");
    expect(get("https://:worker.:subdomain.workers.dev/*", "X-Robots-Tag")).toBe("noindex");
    expect(get("/*", "X-Content-Type-Options")).toBe("nosniff");
  });

  it("names no audio route", () => {
    expect(template).not.toMatch(/\/audio\//);
  });
});
