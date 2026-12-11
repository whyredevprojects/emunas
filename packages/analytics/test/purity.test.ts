import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const ALLOWED = /^(?:\.\/[a-z-]+\.ts|@emunas\/i18n|@emunas\/tokens|@emunas\/search-core|@counterscale\/tracker)$/;

/** Every entry is safe in a browser and a Worker: no Node, no ambient globals beyond the injected ones. */
describe("browser and Worker safety", () => {
  const files = readdirSync(SRC).filter((f) => f.endsWith(".ts"));
  it("has the entries", () => {
    expect(files.sort()).toEqual(["client.ts", "events.ts", "index.ts", "listen.ts", "search-text.ts", "server.ts", "validate.ts", "visit.ts", "worker.ts"]);
  });
  for (const f of files) {
    it(`${f} imports only package modules and browser-safe packages`, () => {
      const text = readFileSync(join(SRC, f), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(text).not.toMatch(/from\s+["']node:|require\(/);
      expect(text).not.toMatch(/(?<![.\w])(?:process|window|document|globalThis|localStorage|location|navigator)\s*[.[]/);
      for (const m of text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|^import\s+)["']([^"']+)["']/gm)) expect(m[1]).toMatch(ALLOWED);
    });
  }
  it("only the tracker loads @counterscale/tracker, lazily", () => {
    for (const f of files) {
      const text = readFileSync(join(SRC, f), "utf8");
      if (f === "client.ts") expect(text).toMatch(/import\("@counterscale\/tracker"\)/);
      expect(text).not.toMatch(/from\s+["']@counterscale\/tracker["']/);
    }
  });
  it("only search-text.ts (and validate.ts through it) loads search-core", () => {
    for (const f of files) {
      const text = readFileSync(join(SRC, f), "utf8");
      if (f !== "search-text.ts") expect(text, f).not.toMatch(/@emunas\/search-core"/);
    }
  });
});
