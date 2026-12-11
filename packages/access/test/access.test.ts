import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeTeamDomain, resetAccessCache, verifyAccess } from "../src/index.ts";

const TEAM = "https://emunas-test.cloudflareaccess.com";
const AUD = "test-aud";

let keyPair: CryptoKeyPair;
let otherPair: CryptoKeyPair;
let jwk: JsonWebKey;
let certFetches = 0;
let certsStatus = 200;

function b64url(bytes: Uint8Array | string): string {
  const b = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function sign(payload: Record<string, unknown>, key: CryptoKey = keyPair.privateKey, kid = "k1", alg = "RS256"): Promise<string> {
  const head = b64url(JSON.stringify({ alg, kid, typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

const now = () => Math.floor(Date.now() / 1000);
const goodClaims = () => ({ aud: [AUD], iss: TEAM, exp: now() + 300, iat: now(), email: "owner@example.test" });
const req = (token?: string) =>
  new Request("https://stats.example.org/", token === undefined ? {} : { headers: { "cf-access-jwt-assertion": token } });

beforeAll(async () => {
  const algo = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  keyPair = await crypto.subtle.generateKey(algo, true, ["sign", "verify"]);
  otherPair = await crypto.subtle.generateKey(algo, true, ["sign", "verify"]);
  jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
});

beforeEach(() => {
  resetAccessCache();
  certFetches = 0;
  certsStatus = 200;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (...args: Parameters<typeof fetch>) => {
    const r = new Request(...args);
    if (r.url === `${TEAM}/cdn-cgi/access/certs`) {
      certFetches++;
      if (certsStatus !== 200) return new Response("down", { status: certsStatus });
      return Response.json({ keys: [{ ...jwk, kid: "k1", alg: "RS256", use: "sig" }] });
    }
    return new Response("unexpected", { status: 500 });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("verifyAccess", () => {
  it("accepts a valid token and returns its email", async () => {
    expect(await verifyAccess(req(await sign(goodClaims())), TEAM, AUD)).toEqual({ ok: true, email: "owner@example.test" });
  });

  it("accepts a string aud claim, a bare team domain and a token without email", async () => {
    const { email: _e, ...noEmail } = goodClaims();
    const token = await sign({ ...noEmail, aud: AUD });
    expect(await verifyAccess(req(token), "emunas-test.cloudflareaccess.com/", AUD)).toEqual({ ok: true, email: null });
  });

  it("returns 401 without the Access header", async () => {
    expect(await verifyAccess(req(), TEAM, AUD)).toEqual({ ok: false, status: 401 });
    expect(await verifyAccess(req(""), TEAM, AUD)).toEqual({ ok: false, status: 401 });
  });

  it("rejects forged, foreign, expired, early, wrong-audience and wrong-issuer tokens with 403", async () => {
    const cases = [
      "not-a-jwt",
      "a.b.c",
      await sign(goodClaims(), otherPair.privateKey),
      await sign(goodClaims(), keyPair.privateKey, "unknown-kid"),
      await sign(goodClaims(), keyPair.privateKey, "k1", "none"),
      await sign({ ...goodClaims(), exp: now() - 10 }),
      await sign({ ...goodClaims(), exp: undefined }),
      await sign({ ...goodClaims(), nbf: now() + 3600 }),
      await sign({ ...goodClaims(), aud: ["someone-else"] }),
      await sign({ ...goodClaims(), iss: "https://evil.cloudflareaccess.com" }),
    ];
    for (const token of cases) {
      expect(await verifyAccess(req(token), TEAM, AUD), token.slice(0, 20)).toEqual({ ok: false, status: 403 });
    }
  });

  it("fails closed when Access is not configured", async () => {
    const token = await sign(goodClaims());
    expect(await verifyAccess(req(token), TEAM, "")).toEqual({ ok: false, status: 403 });
    expect(await verifyAccess(req(token), undefined, AUD)).toEqual({ ok: false, status: 403 });
    expect(certFetches).toBe(0);
  });

  it("fails closed when the certs are unavailable", async () => {
    certsStatus = 503;
    expect(await verifyAccess(req(await sign(goodClaims())), TEAM, AUD)).toEqual({ ok: false, status: 403 });
  });

  it("caches the certs between requests and refetches for an unknown key id", async () => {
    await verifyAccess(req(await sign(goodClaims())), TEAM, AUD);
    await verifyAccess(req(await sign(goodClaims())), TEAM, AUD);
    expect(certFetches).toBe(1);
    await verifyAccess(req(await sign(goodClaims(), keyPair.privateKey, "rotated")), TEAM, AUD);
    expect(certFetches).toBe(2);
  });
});

describe("normalizeTeamDomain", () => {
  it.each([
    ["emunas.cloudflareaccess.com", "https://emunas.cloudflareaccess.com"],
    [" https://emunas.cloudflareaccess.com// ", "https://emunas.cloudflareaccess.com"],
  ])("%j → %j", (input, expected) => {
    expect(normalizeTeamDomain(input)).toBe(expected);
  });
});
