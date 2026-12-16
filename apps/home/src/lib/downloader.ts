/**
 * The Shiurim Downloader (tools/downloader) as the Download page (pages/[...lang]/download.astro)
 * offers it: one window program and one console program per platform, each at a stable same-origin
 * URL that the Worker serves from R2 (`/files/downloader/latest/<asset name, lowercased>`, with
 * the original name in Content-Disposition), the checksums file, and the release manifest that
 * lib/download.client.ts reads for the version, date and sizes.
 *
 * The names are the release assets of .github/workflows/downloader-release.yml
 * (tools/downloader/publish.sh). Pure data, imported by pages and by the browser script.
 */
import type { UiLang } from "@emunas/i18n";
import type { UiKey } from "../i18n/index.ts";

export type DlPlatform = "windows" | "windows-arm" | "mac-apple" | "mac-intel" | "linux";

export interface DlFile {
  readonly platform: DlPlatform;
  /** The console program (no window), for scripts and servers. */
  readonly console: boolean;
  /** The release asset's name, shown on the page and sent in Content-Disposition. */
  readonly name: string;
  /** Same-origin URL: `/files/downloader/latest/` + the name in lower case. */
  readonly path: string;
  readonly ext: ".exe" | ".zip";
}

/** Where the Worker serves the latest release. */
export const DOWNLOADER_BASE = "/files/downloader/latest/";

/** Release asset suffix per platform, in page order: the two primaries first. */
const ASSET: Readonly<Record<DlPlatform, { readonly suffix: string; readonly ext: DlFile["ext"] }>> = {
  windows: { suffix: "Windows", ext: ".exe" },
  "mac-apple": { suffix: "Mac-AppleSilicon", ext: ".zip" },
  "windows-arm": { suffix: "Windows-ARM", ext: ".exe" },
  "mac-intel": { suffix: "Mac-Intel", ext: ".zip" },
  linux: { suffix: "Linux", ext: ".zip" },
};

export const DL_PLATFORMS: readonly DlPlatform[] = ["windows", "mac-apple", "windows-arm", "mac-intel", "linux"];

function file(platform: DlPlatform, consoleProgram: boolean): DlFile {
  const { suffix, ext } = ASSET[platform];
  const name = `Shiurim-Downloader-${consoleProgram ? "Console-" : ""}${suffix}${ext}`;
  return { platform, console: consoleProgram, name, path: DOWNLOADER_BASE + name.toLowerCase(), ext };
}

/** Ten files: for each platform (`DL_PLATFORMS` order) the window program, then the console one. */
export const DOWNLOADER_FILES: readonly DlFile[] = DL_PLATFORMS.flatMap((p) => [file(p, false), file(p, true)]);

/** The window program for a platform. */
export function guiFile(platform: DlPlatform): DlFile {
  const f = DOWNLOADER_FILES.find((x) => x.platform === platform && !x.console);
  if (f === undefined) throw new Error(`downloader: no file for ${platform}`);
  return f;
}

export const DOWNLOADER_SUMS = { name: "SHA256SUMS.txt", path: `${DOWNLOADER_BASE}sha256sums.txt` } as const;

/** The release manifest: `{ version, released, files: [{ path, size, … }] }`. */
export const DOWNLOADER_MANIFEST = "/files/downloader/latest.json";

/** Every downloader URL the pages may link (the build's /files/ link check accepts these). */
export const DOWNLOADER_PATHS: readonly string[] = [...DOWNLOADER_FILES.map((f) => f.path), DOWNLOADER_SUMS.path];

/** The row label of each platform in the file lists. */
export const ROW_KEY: Readonly<Record<DlPlatform, UiKey>> = {
  windows: "download.rowWindows",
  "windows-arm": "download.rowWindowsArm",
  "mac-apple": "download.rowMacApple",
  "mac-intel": "download.rowMacIntel",
  linux: "download.rowLinux",
};

/**
 * What the visitor's screen shows, in English on every page (the program and the operating
 * systems' dialogs are in English); rendered `<strong lang="en" dir="ltr">` or `<bdi>`.
 */
export const OS_WORDS = {
  more: "More info",
  run: "Run anyway",
  smartscreen: "“Windows protected your PC”",
  done: "Done",
  settings: "System Settings → Privacy & Security",
  anyway: "Open Anyway",
  open: "Open",
  aboutMac: "Apple menu → About This Mac",
  chip: "“Chip: Apple…”",
  intel: "“Processor: …Intel…”",
} as const;

/**
 * The locale of the release date ("Version 1.1.0 · December 14, 2026"). Yiddish uses the Hebrew
 * month names (the Hebrew word where Yiddish has no natural one).
 */
export const DATE_LOCALE: Readonly<Record<UiLang, string>> = { en: "en-US", yi: "he", he: "he" };

/** The console example on the page. */
export const CONSOLE_EXAMPLE = "Shiurim-Downloader-Console --collections yiddish,english --version both --dest /media/usb/Shiurim --yes";
