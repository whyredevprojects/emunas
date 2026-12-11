import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { THEME_INIT_SCRIPT } from "@emunas/tokens";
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
  assets: Record<string, unknown> & { directory: string };
  r2_buckets?: unknown;
  services?: Service[];
  vars?: unknown;
  env: Record<string, Partial<WranglerConfig>>;
}

const cfg = readJsonc(`${APP}wrangler.jsonc`) as WranglerConfig;
const raw = readFileSync(`${APP}wrangler.jsonc`, "utf8");
const template = readFileSync(`${APP}public/_headers`, "utf8");
const themeHash = `'sha256-${createHash("sha256").update(THEME_INIT_SCRIPT).digest("base64")}'`;

describe("apps/quiet/wrangler.jsonc", () => {
  it("serves dist/ as static assets, with worker/index.ts only for the analytics paths", () => {
    expect(cfg.name).toBe("emunas-quiet");
    expect(cfg.main).toBe("worker/index.ts");
    expect(cfg.compatibility_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(cfg.assets).toEqual({
      directory: "./dist",
      binding: "ASSETS",
      html_handling: "auto-trailing-slash",
      not_found_handling: "404-page",
      run_worker_first: [`${STATS_PREFIX}/*`],
    });
  });

  it("binds ANALYTICS to the Collector entrypoint of emunas-analytics, and of its staging Worker in staging", () => {
    expect(cfg.services).toEqual([{ binding: "ANALYTICS", service: ANALYTICS_WORKER, entrypoint: "Collector" }]);
    expect(cfg.env["staging"]?.services).toEqual([{ binding: "ANALYTICS", service: `${ANALYTICS_WORKER}-staging`, entrypoint: "Collector" }]);
  });

  it("has no other bindings, no audio switch and no audio route", () => {
    expect(cfg.r2_buckets).toBeUndefined();
    expect(cfg.vars).toBeUndefined();
    expect(raw).not.toMatch(/AUDIO_ENABLED|r2_buckets|\/audio\//);
  });

  it("has a staging environment for staging deploys and PR previews", () => {
    expect(cfg.env["staging"]?.name).toBe("emunas-quiet-staging");
  });

  it("ships one runtime Worker file, worker/index.ts", () => {
    const dir = `${APP}worker`;
    expect(existsSync(`${dir}/index.ts`)).toBe(true);
    expect(readdirSync(dir).filter((f) => f.endsWith(".ts")).sort()).toEqual(["index.ts", "vitest.config.ts"]);
  });
});

describe("no redirects (the site has never been published)", () => {
  it("has no _redirects file and no redirect step in the build", () => {
    expect(existsSync(`${APP}public/_redirects`)).toBe(false);
    const pkg = JSON.parse(readFileSync(`${APP}package.json`, "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["build"]).not.toMatch(/redirect/);
    expect(existsSync(`${APP}scripts/redirects.ts`)).toBe(false);
  });
});

describe("apps/quiet/public/_headers", () => {
  it("is a valid _headers file within platform limits", () => {
    expect(parseHeaders(template).length).toBeGreaterThan(0);
  });

  function cspOf(text: string): Map<string, string[]> {
    const csp = parseHeaders(text)
      .find((r) => r.pattern === "/*")
      ?.headers.find(([n]) => n === "Content-Security-Policy")?.[1];
    expect(csp).toBeDefined();
    return new Map(
      csp!.split(";").map((d) => {
        const [name = "", ...vals] = d.trim().split(/\s+/);
        return [name, vals] as const;
      }),
    );
  }

  it("has the tech-quiet CSP with the media origin in media-src", () => {
    const d = cspOf(renderHeaders(template, { mediaOrigin: "https://media.example.org" }));
    expect(d.get("default-src")).toEqual(["'self'"]);
    // The one inline script, the colour-theme init, is allowed by its hash; nothing else inline.
    expect(d.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'", themeHash]);
    expect(d.get("style-src")).toEqual(["'self'"]);
    expect(d.get("media-src")).toEqual(["'self'", "https://media.example.org"]);
    expect(d.get("connect-src")).toEqual(["'self'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("form-action")).toEqual(["'self'"]);
  });

  it("keeps connect-src at 'self' without a stats origin (the same-origin /_e/* transport)", () => {
    expect(template).toContain("connect-src 'self' {{EMUNAS_STATS_ORIGIN}};");
    const d = cspOf(renderHeaders(template, { mediaOrigin: "https://media.example.org", statsOrigin: null }));
    expect(d.get("connect-src")).toEqual(["'self'"]);
  });

  it("adds a stats origin to connect-src only, and nowhere else", () => {
    const plain = cspOf(renderHeaders(template, { mediaOrigin: "https://media.example.org" }));
    const d = cspOf(renderHeaders(template, { mediaOrigin: "https://media.example.org", statsOrigin: "https://e.example.org" }));
    expect(d.get("connect-src")).toEqual(["'self'", "https://e.example.org"]);
    for (const [name, values] of plain) if (name !== "connect-src") expect(d.get(name), name).toEqual(values);
  });

  it("refuses a stats origin with a path or without https", () => {
    for (const statsOrigin of ["https://e.example.org/collect", "http://e.example.org"]) {
      expect(() => renderHeaders(template, { mediaOrigin: "https://media.example.org", statsOrigin }), statsOrigin).toThrow();
    }
  });

  it("allows only 'self' for media when rendered without an origin", () => {
    const d = cspOf(renderHeaders(template, { mediaOrigin: undefined, allowMissing: true }));
    expect(d.get("media-src")).toEqual(["'self'"]);
  });

  it("sets the caching rules of §3.3 and noindex on workers.dev", () => {
    const rules = parseHeaders(template);
    const get = (pattern: string, name: string) =>
      rules.find((r) => r.pattern === pattern)?.headers.find(([n]) => n === name)?.[1];
    expect(get("/_astro/*", "Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(get("/pagefind/*", "Cache-Control")).toBe("public, max-age=3600");
    // Font file names are not content-hashed, so they must not be immutable.
    expect(get("/fonts/*", "Cache-Control")).not.toMatch(/immutable/);
    expect(get("https://:worker.:subdomain.workers.dev/*", "X-Robots-Tag")).toBe("noindex");
    // The read-along transcript files: never indexed.
    expect(get("/transcript/*", "X-Robots-Tag")).toBe("noindex");
    expect(get("/transcript/*", "Cache-Control")).toBe("public, max-age=3600");
  });
});
