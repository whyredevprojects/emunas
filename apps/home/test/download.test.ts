/**
 * The Download page's data (src/lib/downloader.ts) and the pure parts of its script
 * (src/lib/download.client.ts): platform detection from real user-agent strings, and the release
 * manifest's validation.
 */
import { describe, expect, it } from "vitest";
import { UI_LANGS } from "@emunas/i18n";
import { detectPlatform, formatDay, parseManifest } from "../src/lib/download.client.ts";
import { DATE_LOCALE, DL_PLATFORMS, DOWNLOADER_FILES, DOWNLOADER_PATHS, DOWNLOADER_SUMS, guiFile } from "../src/lib/downloader.ts";

const UA = {
  winEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  // Edge on Windows on ARM sends the same x64-looking string; only userAgentData tells.
  winArmEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  // iPadOS Safari asks for the desktop site and looks like a Mac, but has touch points.
  ipadSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  ubuntuFirefox: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  chromeOs: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

describe("detectPlatform", () => {
  it.each([
    ["Windows Edge", { ua: UA.winEdge, uaPlatform: "Windows" }, "windows"],
    ["Windows on ARM Edge", { ua: UA.winArmEdge, uaPlatform: "Windows" }, "windows"],
    ["Windows, UA string only", { ua: UA.winEdge }, "windows"],
    ["Mac Safari", { ua: UA.macSafari, maxTouchPoints: 0 }, "mac"],
    ["Mac Chrome", { ua: UA.macChrome, uaPlatform: "macOS", maxTouchPoints: 0 }, "mac"],
    ["iPad Safari", { ua: UA.ipadSafari, maxTouchPoints: 5 }, "phone"],
    ["iPhone", { ua: UA.iphone, maxTouchPoints: 5 }, "phone"],
    ["Android Chrome", { ua: UA.android, uaPlatform: "Android", maxTouchPoints: 5 }, "phone"],
    ["Android, UA string only", { ua: UA.android }, "phone"],
    ["Ubuntu Firefox", { ua: UA.ubuntuFirefox }, "linux"],
    ["Linux Chrome", { ua: UA.ubuntuFirefox, uaPlatform: "Linux" }, "linux"],
    ["ChromeOS", { ua: UA.chromeOs }, null],
    ["ChromeOS (userAgentData)", { ua: UA.chromeOs, uaPlatform: "Chrome OS" }, null],
    ["something else", { ua: "curl/8.5.0" }, null],
  ] as const)("%s", (_, input, want) => {
    expect(detectPlatform(input)).toBe(want);
  });
});

const good = {
  version: "1.1.0",
  released: "2026-12-14T09:30:00Z",
  tag: "downloader-v1.1.0",
  files: [
    { name: "Shiurim-Downloader-Windows.exe", path: "/files/downloader/latest/shiurim-downloader-windows.exe", size: 21759247, sha256: "a".repeat(64) },
    { name: "Shiurim-Downloader-Linux.zip", path: "/files/downloader/latest/shiurim-downloader-linux.zip", size: 15032051, sha256: "b".repeat(64) },
  ],
};

describe("parseManifest", () => {
  it("accepts the release manifest, ignoring fields it does not use", () => {
    expect(parseManifest(good)).toEqual({
      version: "1.1.0",
      day: "2026-12-14",
      files: [
        { path: "/files/downloader/latest/shiurim-downloader-windows.exe", size: 21759247 },
        { path: "/files/downloader/latest/shiurim-downloader-linux.zip", size: 15032051 },
      ],
    });
  });
  it("accepts a bare ISO date", () => {
    expect(parseManifest({ ...good, released: "2026-11-20" })?.day).toBe("2026-11-20");
  });
  it.each([
    ["not an object", "1.1.0"],
    ["null", null],
    ["an array", [good]],
    ["no version", { ...good, version: undefined }],
    ["a version with a v", { ...good, version: "v1.1.0" }],
    ["a two-part version", { ...good, version: "1.1" }],
    ["a date that is not ISO", { ...good, released: "December 14, 2026" }],
    ["an impossible date", { ...good, released: "2026-02-30" }],
    ["a numeric date", { ...good, released: 1765704600000 }],
    ["no files", { ...good, files: [] }],
    ["files not a list", { ...good, files: {} }],
    ["a file without a path", { ...good, files: [{ size: 10 }] }],
    ["a zero size", { ...good, files: [{ path: "/x", size: 0 }] }],
    ["a fractional size", { ...good, files: [{ path: "/x", size: 1.5 }] }],
    ["a size as text", { ...good, files: [{ path: "/x", size: "10" }] }],
  ])("rejects %s", (_, raw) => {
    expect(parseManifest(raw)).toBeNull();
  });
});

describe("formatDay", () => {
  it("writes the release day in each page language's date locale, whatever the time zone", () => {
    expect(formatDay("2026-12-14", DATE_LOCALE.en)).toBe("December 14, 2026");
    expect(formatDay("2026-12-14", DATE_LOCALE.he)).toBe("14 בדצמבר 2026");
    for (const lang of UI_LANGS) expect(formatDay("2026-01-01", DATE_LOCALE[lang]), lang).toMatch(/2026/);
  });
});

describe("the downloader files", () => {
  it("offers a window and a console program for every platform, at lower-case same-origin paths", () => {
    expect(DOWNLOADER_FILES).toHaveLength(DL_PLATFORMS.length * 2);
    for (const f of DOWNLOADER_FILES) {
      expect(f.path).toBe(`/files/downloader/latest/${f.name.toLowerCase()}`);
      expect(f.name.endsWith(f.ext)).toBe(true);
      expect(f.name.startsWith(f.console ? "Shiurim-Downloader-Console-" : "Shiurim-Downloader-")).toBe(true);
    }
    expect(guiFile("windows").name).toBe("Shiurim-Downloader-Windows.exe");
    expect(guiFile("mac-apple").name).toBe("Shiurim-Downloader-Mac-AppleSilicon.zip");
    expect(DOWNLOADER_FILES.slice(0, 4).map((f) => f.platform)).toEqual(["windows", "windows", "mac-apple", "mac-apple"]);
    expect(DOWNLOADER_PATHS).toContain(DOWNLOADER_SUMS.path);
    expect(DOWNLOADER_SUMS.path).toBe("/files/downloader/latest/sha256sums.txt");
  });
});
