import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_LINE, MAX_RULES, parseHeaders, parseLibraryOrigin, parseMediaOrigin, parseStatsOrigin, renderHeaders } from "../src/index.ts";
import { libraryOriginFromEnv } from "../src/stats-env.ts";

const TEMPLATE = `# comment
/*
  Content-Security-Policy: default-src 'self'; media-src 'self' {{EMUNAS_MEDIA_ORIGIN}}; connect-src 'self' {{EMUNAS_MEDIA_ORIGIN}}
  X-Content-Type-Options: nosniff

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

/** A template with the stats placeholder where the site templates put it: in connect-src only. */
const STATS_TEMPLATE = `/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; img-src 'self' data:; media-src 'self' {{EMUNAS_MEDIA_ORIGIN}}; connect-src 'self' {{EMUNAS_STATS_ORIGIN}}; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
`;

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

describe("parseMediaOrigin", () => {
  it.each([
    ["https://media.example.org", "https://media.example.org"],
    ["https://media.example.org/", "https://media.example.org"],
    ["  https://MEDIA.example.org:8443  ", "https://media.example.org:8443"],
    ["http://localhost:8788", "http://localhost:8788"],
    ["http://127.0.0.1:9000/", "http://127.0.0.1:9000"],
  ])("accepts %j", (input, expected) => {
    expect(parseMediaOrigin(input)).toBe(expected);
  });

  it.each([
    "media.example.org",
    "http://media.example.org",
    "https://media.example.org/audio",
    "https://media.example.org/?x=1",
    "https://media.example.org/#x",
    "https://user:pw@media.example.org",
    "https://media.example.org; script-src *",
    "https://media.example.org 'unsafe-inline'",
    "ftp://media.example.org",
    "javascript:alert(1)",
  ])("rejects %j", (input) => {
    expect(() => parseMediaOrigin(input)).toThrow(/EMUNAS_MEDIA_ORIGIN/);
  });
});

describe("renderHeaders", () => {
  it("fills every placeholder", () => {
    const out = renderHeaders(TEMPLATE, { mediaOrigin: "https://media.example.org" });
    expect(out).toContain("media-src 'self' https://media.example.org;");
    expect(out).toContain("connect-src 'self' https://media.example.org\n");
    expect(out).not.toContain("{{");
  });

  it("fails without a media origin unless allowed", () => {
    expect(() => renderHeaders(TEMPLATE, { mediaOrigin: undefined })).toThrow(/not set/);
    expect(() => renderHeaders(TEMPLATE, { mediaOrigin: "  " })).toThrow(/not set/);
    const out = renderHeaders(TEMPLATE, { mediaOrigin: "", allowMissing: true });
    expect(out).toContain("media-src 'self';");
    expect(out).toContain("connect-src 'self'\n");
  });

  it("fails on an unknown placeholder", () => {
    expect(() => renderHeaders(`${TEMPLATE}\n/x\n  X-Y: {{OTHER}}\n`, { mediaOrigin: "https://m.example.org" })).toThrow(
      /\{\{OTHER\}\}/,
    );
  });

  it("is idempotent on an already rendered file", () => {
    const once = renderHeaders(TEMPLATE, { mediaOrigin: "https://media.example.org" });
    expect(renderHeaders(once, { mediaOrigin: "https://media.example.org" })).toBe(once);
  });
});

describe("renderHeaders: media origin", () => {
  it("does not require a media origin when the template has no placeholder", () => {
    const plain = "/*\n  X-Content-Type-Options: nosniff\n";
    expect(renderHeaders(plain, { mediaOrigin: undefined })).toBe(plain);
  });
});

describe("renderHeaders: stats origin", () => {
  const media = "https://media.example.org";

  it("keeps connect-src 'self' by default (no stats origin, null or empty)", () => {
    for (const statsOrigin of [undefined, null, "", "  "]) {
      const out = renderHeaders(STATS_TEMPLATE, statsOrigin === undefined ? { mediaOrigin: media } : { mediaOrigin: media, statsOrigin });
      expect(out).toContain("connect-src 'self'; frame-ancestors");
      expect(cspOf(out).get("connect-src")).toEqual(["'self'"]);
      expect(out).not.toContain("{{");
    }
  });

  it("adds the stats origin to connect-src only", () => {
    const without = cspOf(renderHeaders(STATS_TEMPLATE, { mediaOrigin: media }));
    const out = renderHeaders(STATS_TEMPLATE, { mediaOrigin: media, statsOrigin: "https://e.example.org/" });
    expect(out).not.toContain("{{");
    const d = cspOf(out);
    expect(d.get("connect-src")).toEqual(["'self'", "https://e.example.org"]);
    for (const name of ["default-src", "script-src", "img-src", "media-src", "frame-ancestors"]) {
      expect(d.get(name), name).toEqual(without.get(name));
      expect(d.get(name), name).not.toContain("https://e.example.org");
    }
    expect(out.split("https://e.example.org")).toHaveLength(2);
  });

  it("accepts a localhost collector over http", () => {
    const out = renderHeaders(STATS_TEMPLATE, { mediaOrigin: media, statsOrigin: "http://localhost:8787" });
    expect(cspOf(out).get("connect-src")).toEqual(["'self'", "http://localhost:8787"]);
  });

  it.each([
    "/_e",
    "https://e.example.org/_e",
    "https://e.example.org/?x=1",
    "http://e.example.org",
    "e.example.org",
    "https://e.example.org; script-src *",
  ])("rejects the stats origin %j", (statsOrigin) => {
    expect(() => renderHeaders(STATS_TEMPLATE, { mediaOrigin: media, statsOrigin })).toThrow(/stats origin/);
    // Also when the template has no placeholder: a bad setting never passes silently.
    expect(() => renderHeaders(TEMPLATE, { mediaOrigin: media, statsOrigin })).toThrow(/stats origin/);
  });

  it("refuses the stats placeholder outside connect-src", () => {
    for (const directive of ["script-src", "img-src", "default-src"]) {
      const bad = `/*\n  Content-Security-Policy: ${directive} 'self' {{EMUNAS_STATS_ORIGIN}}; connect-src 'self'\n`;
      expect(() => renderHeaders(bad, { mediaOrigin: undefined }), directive).toThrow(/connect-src/);
    }
  });

  it("leaves no placeholder in any combination", () => {
    for (const statsOrigin of [null, "https://e.example.org"]) {
      for (const mediaOrigin of [undefined, media]) {
        const out = renderHeaders(STATS_TEMPLATE, { mediaOrigin, allowMissing: true, statsOrigin });
        expect(out).not.toMatch(/\{\{|\}\}/);
      }
    }
  });
});

/** Home's shape: the Library origin in form-action, for its search field. */
const LIBRARY_TEMPLATE = `/*
  Content-Security-Policy: default-src 'self'; media-src 'self' {{EMUNAS_MEDIA_ORIGIN}}; connect-src 'self'; form-action 'self' {{EMUNAS_LIBRARY_ORIGIN}}; frame-ancestors 'none'
`;

describe("renderHeaders: Library origin", () => {
  const media = "https://media.example.org";

  it("adds the Library origin to form-action only", () => {
    const d = cspOf(renderHeaders(LIBRARY_TEMPLATE, { mediaOrigin: media, libraryOrigin: "https://library.example.org/" }));
    expect(d.get("form-action")).toEqual(["'self'", "https://library.example.org"]);
    expect(d.get("connect-src")).toEqual(["'self'"]);
    expect(d.get("default-src")).toEqual(["'self'"]);
  });

  it("drops the placeholder without an origin", () => {
    for (const libraryOrigin of [undefined, null, "", " "]) {
      const out = renderHeaders(LIBRARY_TEMPLATE, libraryOrigin === undefined ? { mediaOrigin: media } : { mediaOrigin: media, libraryOrigin });
      expect(cspOf(out).get("form-action")).toEqual(["'self'"]);
      expect(out).not.toContain("{{");
    }
  });

  it("refuses the placeholder outside form-action, and a bad origin", () => {
    const bad = `/*\n  Content-Security-Policy: script-src 'self' {{EMUNAS_LIBRARY_ORIGIN}}; form-action 'self'\n`;
    expect(() => renderHeaders(bad, { mediaOrigin: undefined, libraryOrigin: "https://library.example.org" })).toThrow(/form-action/);
    for (const raw of ["http://library.example.org", "https://library.example.org/search", "library.example.org"]) {
      expect(() => parseLibraryOrigin(raw), raw).toThrow(/Library origin/);
    }
  });
});

describe("libraryOriginFromEnv", () => {
  it("follows the site hosts, is the placeholder Library without them, and fails a deploy build without them", () => {
    expect(libraryOriginFromEnv({ EMUNAS_DOMAIN: "example.org" })).toBe("https://library.example.org");
    // a dev or PR build links the placeholder Library, so its search form may submit there
    expect(libraryOriginFromEnv({})).toBe("https://library.example.invalid");
    expect(() => libraryOriginFromEnv({ CI: "1", EMUNAS_DEPLOY: "1" })).toThrow(/EMUNAS_DOMAIN/);
  });
});

describe("parseStatsOrigin", () => {
  it("normalises an origin", () => {
    expect(parseStatsOrigin(" https://E.example.org/ ")).toBe("https://e.example.org");
  });
});

describe("parseHeaders", () => {
  it("parses rules and headers", () => {
    const rules = parseHeaders(TEMPLATE);
    expect(rules.map((r) => r.pattern)).toEqual(["/*", "/assets/*"]);
    expect(rules[1]?.headers).toEqual([["Cache-Control", "public, max-age=31536000, immutable"]]);
  });

  it("accepts header removal (! Name) and absolute https patterns", () => {
    const rules = parseHeaders("https://:a.:b.workers.dev/*\n  ! Foo\n  X-Robots-Tag: noindex\n");
    expect(rules[0]?.headers.map(([n]) => n)).toEqual(["!Foo", "X-Robots-Tag"]);
  });

  it.each([
    ["header before pattern", "  X-A: b\n"],
    ["bad header line", "/*\n  not a header\n"],
    ["bad pattern", "http://x.example/*\n  X-A: b\n"],
    ["rule without headers", "/*\n\n/x\n  X-A: b\n"],
    ["line too long", `/*\n  X-A: ${"a".repeat(MAX_LINE)}\n`],
    ["too many rules", Array.from({ length: MAX_RULES + 1 }, (_, i) => `/p${i}\n  X-A: b\n`).join("")],
  ])("rejects %s", (_name, text) => {
    expect(() => parseHeaders(text)).toThrow(/_headers/);
  });
});

describe("CLI", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const script = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const tsx = fileURLToPath(new URL("../../../node_modules/tsx/dist/cli.mjs", import.meta.url));

  function run(file: string, env: Record<string, string>, ...args: string[]) {
    try {
      const stdout = execFileSync(process.execPath, [tsx, script, file, ...args], {
        env: { PATH: process.env["PATH"] ?? "", ...env },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { code: 0, stdout };
    } catch (e) {
      const err = e as { status: number; stderr: string };
      return { code: err.status, stdout: err.stderr };
    }
  }

  it("rewrites the file in place, and refuses without EMUNAS_MEDIA_ORIGIN", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-headers-"));
    dirs.push(dir);
    const file = join(dir, "_headers");
    writeFileSync(file, TEMPLATE);

    const missing = run(file, {});
    expect(missing.code).toBe(1);
    expect(readFileSync(file, "utf8")).toBe(TEMPLATE);

    const ok = run(file, { EMUNAS_MEDIA_ORIGIN: "https://media.example.org" });
    expect(ok.code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("media-src 'self' https://media.example.org;");
  });

  it("allows a missing origin with --allow-missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-headers-"));
    dirs.push(dir);
    const file = join(dir, "_headers");
    writeFileSync(file, TEMPLATE);
    expect(run(file, {}, "--allow-missing").code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("media-src 'self';");
  });

  it("puts an EMUNAS_STATS_URL origin into connect-src, and nothing for the same-origin path", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-headers-"));
    dirs.push(dir);
    const file = join(dir, "_headers");
    writeFileSync(file, STATS_TEMPLATE);
    expect(run(file, { EMUNAS_MEDIA_ORIGIN: "https://media.example.org", EMUNAS_STATS_URL: "/_e" }).code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("connect-src 'self'; frame-ancestors");

    writeFileSync(file, STATS_TEMPLATE);
    expect(run(file, { EMUNAS_MEDIA_ORIGIN: "https://media.example.org", EMUNAS_STATS_URL: "https://e.example.org" }).code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("connect-src 'self' https://e.example.org; frame-ancestors");
  });

  it("puts the Library origin from the site hosts into form-action, and needs hosts only for that template", () => {
    const dir = mkdtempSync(join(tmpdir(), "render-headers-"));
    dirs.push(dir);
    const file = join(dir, "_headers");
    const deploy = { CI: "1", EMUNAS_DEPLOY: "1", EMUNAS_MEDIA_ORIGIN: "https://media.example.org" };
    writeFileSync(file, LIBRARY_TEMPLATE);
    expect(run(file, { ...deploy, EMUNAS_DOMAIN: "example.org" }).code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("form-action 'self' https://library.example.org; frame-ancestors");

    writeFileSync(file, LIBRARY_TEMPLATE);
    expect(run(file, deploy).code).toBe(1);
    writeFileSync(file, LIBRARY_TEMPLATE);
    expect(run(file, { EMUNAS_MEDIA_ORIGIN: "https://media.example.org" }).code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("form-action 'self' https://library.example.invalid; frame-ancestors");
    writeFileSync(file, TEMPLATE);
    expect(run(file, deploy).code).toBe(0);
  });
});
