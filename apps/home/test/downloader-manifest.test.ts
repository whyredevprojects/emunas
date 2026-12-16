import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DOWNLOADER_FILES, DOWNLOADER_MANIFEST, DOWNLOADER_SUMS } from "../src/lib/downloader.ts";
import {
  EXPECTED_ASSETS,
  MANIFEST_KEY,
  SUMS_NAME,
  buildManifest,
  contentTypeOf,
  parseSums,
  planTsv,
  releasedDate,
  uploadPlan,
  versionOf,
  keyOf,
  pathOf,
  type Asset,
} from "../scripts/downloader-manifest.ts";

const SCRIPT = fileURLToPath(new URL("../scripts/downloader-manifest.ts", import.meta.url));
const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const ASSETS: Asset[] = EXPECTED_ASSETS.map((name, i) => ({ name, size: 1000 + i, sha256: hex(name) }));
const SUMS = new Map(ASSETS.map((a) => [a.name, a.sha256]));

describe("the page and the upload agree", () => {
  it("on the ten file names, their paths, SHA256SUMS.txt and the manifest", () => {
    expect([...EXPECTED_ASSETS].sort()).toEqual(DOWNLOADER_FILES.map((f) => f.name).sort());
    for (const f of DOWNLOADER_FILES) expect(pathOf(f.name)).toBe(f.path);
    expect(DOWNLOADER_SUMS).toEqual({ name: SUMS_NAME, path: pathOf(SUMS_NAME) });
    // The Worker serves R2 key site/files/<rest> at /files/<rest>.
    expect(`/${MANIFEST_KEY.replace(/^site\//, "")}`).toBe(DOWNLOADER_MANIFEST);
    expect(`/${keyOf(SUMS_NAME).replace(/^site\//, "")}`).toBe(DOWNLOADER_SUMS.path);
  });
});

describe("versionOf and releasedDate", () => {
  it("accepts only downloader-vX.Y.Z", () => {
    expect(versionOf("downloader-v1.1.0")).toBe("1.1.0");
    for (const bad of ["v1.1.0", "downloader-v1.1", "downloader-v1.1.0-rc1", "downloader-v1.1.0\n", "x downloader-v1.1.0"]) {
      expect(() => versionOf(bad)).toThrow(/downloader-v1\.2\.3/);
    }
  });
  it("turns a date or a gh timestamp into the UTC date", () => {
    expect(releasedDate("2026-11-20")).toBe("2026-11-20");
    expect(releasedDate("2026-11-20T23:30:00Z")).toBe("2026-11-20");
    expect(releasedDate("2026-11-21T01:00:00+02:00")).toBe("2026-11-20");
    expect(() => releasedDate("20 Nov 2026")).toThrow(/ISO/);
    expect(() => releasedDate("2026-13-45")).toThrow(/ISO/);
  });
});

describe("parseSums", () => {
  it("reads sha256sum output in text and binary mode", () => {
    const a = hex("a");
    const b = hex("b").toUpperCase();
    const sums = parseSums(`${a}  A.exe\n${b} *B.zip\r\n\n`);
    expect([...sums]).toEqual([
      ["A.exe", a],
      ["B.zip", b.toLowerCase()],
    ]);
  });
  it("rejects malformed lines and duplicates", () => {
    expect(() => parseSums("abc  A.exe")).toThrow(/line 1/);
    expect(() => parseSums(`${hex("a")}  A.exe\n${hex("b")}  A.exe`)).toThrow(/twice/);
  });
});

describe("buildManifest", () => {
  it("lists the ten programs with lowercase paths, sizes and hashes", () => {
    const m = buildManifest("downloader-v1.1.0", "2026-11-20T10:00:00Z", [...ASSETS].reverse(), SUMS);
    expect(m.version).toBe("1.1.0");
    expect(m.tag).toBe("downloader-v1.1.0");
    expect(m.released).toBe("2026-11-20");
    expect(m.files.map((f) => f.name)).toEqual([...EXPECTED_ASSETS]);
    expect(m.files[0]).toEqual({
      name: "Shiurim-Downloader-Windows.exe",
      path: "/files/downloader/latest/shiurim-downloader-windows.exe",
      size: 1000,
      sha256: hex("Shiurim-Downloader-Windows.exe"),
    });
    expect(m.files.find((f) => f.name === "Shiurim-Downloader-Mac-AppleSilicon.zip")?.path).toBe(
      "/files/downloader/latest/shiurim-downloader-mac-applesilicon.zip",
    );
  });
  it("refuses a missing, extra, empty or mismatched file, and a sums entry without a file", () => {
    const build = (assets: Asset[], sums: Map<string, string> = SUMS) => () => buildManifest("downloader-v1.1.0", "2026-11-20", assets, sums);
    expect(build(ASSETS.slice(1))).toThrow(/Shiurim-Downloader-Windows\.exe is missing/);
    const extra = { name: "Shiurim-Downloader-Extra.exe", size: 5, sha256: hex("x") };
    expect(build([...ASSETS, extra], new Map([...SUMS, [extra.name, extra.sha256]]))).toThrow(/unexpected file Shiurim-Downloader-Extra\.exe/);
    expect(build(ASSETS.map((a, i) => (i === 2 ? { ...a, size: 0 } : a)))).toThrow(/is empty/);
    expect(build(ASSETS.map((a, i) => (i === 3 ? { ...a, sha256: hex("tampered") } : a)))).toThrow(/does not match SHA256SUMS\.txt/);
    const unlisted = new Map(SUMS);
    unlisted.delete("Shiurim-Downloader-Linux.zip");
    expect(build(ASSETS, unlisted)).toThrow(/Linux\.zip is not in SHA256SUMS\.txt/);
    expect(build(ASSETS, new Map([...SUMS, ["Other.zip", hex("o")]]))).toThrow(/lists Other\.zip, which is not in the release/);
    expect(() => buildManifest("downloader-v1", "2026-11-20", ASSETS, SUMS)).toThrow(/downloader-v1\.2\.3/);
  });
});

describe("uploadPlan", () => {
  it("puts the programs and SHA256SUMS.txt as attachments with their types, and the manifest last", () => {
    const m = buildManifest("downloader-v1.1.0", "2026-11-20", ASSETS, SUMS);
    const plan = uploadPlan(m, "/a", "/o/latest.json");
    expect(plan).toHaveLength(12);
    expect(plan[0]).toEqual({
      file: "/a/Shiurim-Downloader-Windows.exe",
      key: "site/files/downloader/latest/shiurim-downloader-windows.exe",
      contentType: "application/vnd.microsoft.portable-executable",
      contentDisposition: 'attachment; filename="Shiurim-Downloader-Windows.exe"',
    });
    expect(plan[2]?.contentType).toBe("application/zip");
    expect(plan[10]).toEqual({
      file: "/a/SHA256SUMS.txt",
      key: "site/files/downloader/latest/sha256sums.txt",
      contentType: "text/plain; charset=utf-8",
      contentDisposition: 'attachment; filename="SHA256SUMS.txt"',
    });
    expect(plan[11]).toEqual({ file: "/o/latest.json", key: MANIFEST_KEY, contentType: "application/json; charset=utf-8", contentDisposition: null });
    expect(MANIFEST_KEY).toBe("site/files/downloader/latest.json");
    const lines = planTsv(plan).replace(/\n$/, "").split("\n");
    expect(lines).toHaveLength(12);
    expect(lines.every((l) => l.split("\t").length === 4)).toBe(true);
  });
  it("has no content type for other extensions", () => {
    expect(() => contentTypeOf("x.dmg")).toThrow();
  });
});

describe("the command line", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("checks a release directory and writes latest.json and uploads.tsv", () => {
    dir = mkdtempSync(join(tmpdir(), "dl-manifest-"));
    const assets = join(dir, "assets");
    const out = join(dir, "out");
    mkdirSync(assets);
    mkdirSync(out);
    const sums = EXPECTED_ASSETS.map((name) => {
      writeFileSync(join(assets, name), `bytes of ${name}`);
      return `${hex(`bytes of ${name}`)}  ${name}`;
    });
    writeFileSync(join(assets, "SHA256SUMS.txt"), sums.join("\n") + "\n");
    const run = () =>
      execFileSync(process.execPath, [SCRIPT, "--dir", assets, "--tag", "downloader-v1.1.0", "--released", "2026-11-20T08:00:00Z", "--out", out], {
        encoding: "utf8",
        stdio: "pipe",
      });
    expect(run()).toContain("10 files checked");
    const manifest = JSON.parse(readFileSync(join(out, "latest.json"), "utf8")) as { version: string; files: { size: number }[] };
    expect(manifest.version).toBe("1.1.0");
    expect(manifest.files[0]?.size).toBe("bytes of Shiurim-Downloader-Windows.exe".length);
    const tsv = readFileSync(join(out, "uploads.tsv"), "utf8").replace(/\n$/, "").split("\n");
    expect(tsv.at(-1)).toBe(`${join(out, "latest.json")}\tsite/files/downloader/latest.json\tapplication/json; charset=utf-8\t`);

    writeFileSync(join(assets, "Shiurim-Downloader-Linux.zip"), "tampered");
    expect(run).toThrow(/Linux\.zip does not match/);
  });
});
