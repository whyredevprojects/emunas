import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { quietPaths } from "@emunas/links";

// `public/.well-known/`: this site lets the Emunas app open its shiur pages. Google reads
// assetlinks.json, Apple the other. The keys are those Google Play signs the app with, the same as in
// PHONE_APPS of the torahlearningtools repository (apps/accounts/src/apps.ts); the app's side is
// apps/emunas/lib/src/emunas_links.dart in the lessons2 repository.
const read = (path: string) => readFileSync(new URL(`../../public/${path}`, import.meta.url), "utf8");

describe("links that open the app", () => {
  it("Android: the app's package and its three signing keys", () => {
    const [app] = JSON.parse(read(".well-known/assetlinks.json"));
    expect(app.relation).toEqual(["delegate_permission/common.handle_all_urls"]);
    expect(app.target.package_name).toBe("com.emunas.app");
    expect(app.target.sha256_cert_fingerprints).toHaveLength(3);
    for (const key of app.target.sha256_cert_fingerprints) expect(key).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  it("iOS: the shiur pages of every edition, and no others", () => {
    const { applinks } = JSON.parse(read(".well-known/apple-app-site-association"));
    const [detail] = applinks.details;
    expect(detail.appIDs).toEqual(["25U5MTYA8U.com.emunas.app"]);
    const pattern = new RegExp(`^${detail.components[0]["/"].replaceAll("?", ".").replaceAll("*", ".*")}$`);
    const paths = quietPaths();
    for (const ed of ["en", "yi", "he"] as const) {
      expect(paths.shiur(ed, "a-shiur")).toMatch(pattern);
      expect(paths.home(ed)).not.toMatch(pattern);
      expect(paths.search(ed)).not.toMatch(pattern);
    }
  });

  it("is served as JSON, which its name doesn't say", () => {
    expect(read("_headers")).toContain("/.well-known/apple-app-site-association\n  Content-Type: application/json\n");
  });
});
