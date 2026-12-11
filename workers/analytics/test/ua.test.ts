import counterscale from "counterscale-worker";
import { beforeAll, describe, expect, it } from "vitest";
import { collectorFetch } from "../src/index.ts";
import { reduceUA } from "../src/ua.ts";
import { ctx, forwarded, makeDeps, makeEnv, migrate } from "./helpers.ts";
import { REAL_UAS } from "./real-uas.ts";

beforeAll(migrate);

/** What Counterscale itself stores for a user agent: browser, browser version, device model, device type. */
async function counterscaleSees(ua: string, viaCollector: boolean): Promise<{ blobs: string[] }> {
  const e = makeEnv();
  if (viaCollector) {
    const res = await collectorFetch(forwarded("/_e/collect?p=%2F&ht=1", { ua }), e, ctx, makeDeps());
    expect(res.status).toBe(200);
  } else {
    await counterscale.fetch(new Request("https://cs.test/collect?sid=library&p=%2F&ht=1", { headers: { "user-agent": ua } }), e, ctx);
  }
  const pt = e.WEB_COUNTER_AE.points[0];
  if (pt === undefined) throw new Error("no point written");
  return pt;
}

const major = (v: string | undefined): string => (v ?? "").split(".")[0] ?? "";

describe("UA reduction: Counterscale classifies the reduced UA as the real one", () => {
  for (const [name, ua] of REAL_UAS) {
    it(name, async () => {
      const real = await counterscaleSees(ua, false);
      const reduced = await counterscaleSees(ua, true);
      expect(reduced.blobs[5], "browserName").toBe(real.blobs[5]);
      expect(reduced.blobs[5]).not.toBe("");
      expect(major(reduced.blobs[8]), "browser major").toBe(major(real.blobs[8]));
      expect(reduced.blobs[9], "deviceType").toBe(real.blobs[9]);
      // Nothing of the incoming user agent is stored verbatim.
      expect(reduced.blobs).not.toContain(ua);
      expect(reduced.blobs[1]).toBe(reduceUA(ua));
      // The minor version and the build are gone (a bare WKWebView has only the fixed engine token
      // AppleWebKit/605.1.15, the same in every synthetic iOS user agent).
      if (reduced.blobs[5] !== "WebKit") expect(reduced.blobs[8]).not.toContain(".");
    });
  }
});

describe("reduceUA", () => {
  it("drops OS versions, device models, locales and screen sizes", () => {
    const insta = REAL_UAS.find(([n]) => n === "Instagram in-app, iPhone")?.[1] ?? "";
    const r = reduceUA(insta);
    for (const leak of ["17_6_1", "iPhone14,5", "en_US", "1170x2532", "659519284"]) expect(r).not.toContain(leak);
    const samsung = REAL_UAS.find(([n]) => n === "Samsung Internet")?.[1] ?? "";
    expect(reduceUA(samsung)).not.toContain("SM-S918B");
  });

  it("falls back to a bare platform token for a family it has no template for", () => {
    const odd = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 SomeNewBrowser/2.0 HuaweiBrowser/15.0.4";
    const r = reduceUA(odd);
    expect(r).not.toBe(odd);
    expect(r.length).toBeLessThan(80);
    expect(reduceUA("NotAUserAgent/1")).toBe("Mozilla/5.0 (compatible)");
  });

  it("is never the incoming string for any real user agent in the table", () => {
    for (const [, ua] of REAL_UAS) expect(reduceUA(ua)).not.toBe(ua);
  });
});
