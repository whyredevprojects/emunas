/**
 * The script of the Download page (pages/[...lang]/download.astro). The page is complete without
 * it; this only
 *
 * - highlights the visitor's platform (`detectPlatform`): on Windows and Mac the matching big
 *   button stays filled, gets "Your computer", moves first, its "first time" steps open and its
 *   row in the file list is marked; on Windows on ARM (from `userAgentData`'s high-entropy
 *   `architecture`, nothing else) the Windows button gets the ARM file; on Linux and on phones a
 *   note is shown. A Mac's chip is never guessed (Safari and Firefox cannot tell), so both Mac rows
 *   are marked and the Intel line stays;
 * - fills in the version, the release date and the file sizes from the release manifest
 *   (`DOWNLOADER_MANIFEST`), with `textContent` only. Any failure leaves the page as it is.
 *
 * Every element it shows was rendered `hidden`. The decisions are pure (`detectPlatform`,
 * `parseManifest`, `formatDay`) and tested without a DOM (test/download.test.ts).
 */
import { formatSize } from "./legacy-schema.ts";
import { DOWNLOADER_MANIFEST, guiFile, type DlPlatform } from "./downloader.ts";

export type Detected = "windows" | "mac" | "linux" | "phone" | null;

export interface PlatformInput {
  readonly ua: string;
  /** `navigator.userAgentData.platform` where the browser has it (Chromium). */
  readonly uaPlatform?: string | undefined;
  readonly maxTouchPoints?: number | undefined;
}

/** The visitor's kind of computer, from the user agent; null when unknown (ChromeOS included). */
export function detectPlatform({ ua, uaPlatform, maxTouchPoints = 0 }: PlatformInput): Detected {
  if (/Android|iPhone|iPad|iPod/.test(ua)) return "phone";
  // iPadOS Safari presents itself as a Mac; a Mac has no touch points.
  if (/Macintosh/.test(ua) && maxTouchPoints > 1) return "phone";
  const p = (uaPlatform ?? "").trim();
  if (p !== "") {
    if (p === "Android" || p === "iOS") return "phone";
    if (p === "Windows") return "windows";
    if (p === "macOS") return "mac";
    if (p === "Linux") return "linux";
    return null;
  }
  if (/CrOS/.test(ua)) return null;
  if (/Windows NT/.test(ua)) return "windows";
  if (/Macintosh/.test(ua)) return "mac";
  if (/X11|Linux/.test(ua)) return "linux";
  return null;
}

export interface ManifestFile {
  readonly path: string;
  readonly size: number;
}

export interface Manifest {
  readonly version: string;
  /** The release's calendar day, `YYYY-MM-DD`. */
  readonly day: string;
  readonly files: readonly ManifestFile[];
}

const VERSION = /^\d+\.\d+\.\d+$/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/**
 * The parts of the release manifest the page uses, or null when it is not one. Extra fields are
 * ignored; a version that is not `x.y.z`, a date that is not ISO, or a file without a path and a
 * positive whole size rejects it.
 */
export function parseManifest(raw: unknown): Manifest | null {
  if (!isRecord(raw)) return null;
  const { version, released, files } = raw;
  if (typeof version !== "string" || !VERSION.test(version)) return null;
  if (typeof released !== "string") return null;
  const m = ISO.exec(released);
  if (m === null || Number.isNaN(Date.parse(released))) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  if (!Array.isArray(files) || files.length === 0) return null;
  const out: ManifestFile[] = [];
  for (const f of files) {
    if (!isRecord(f)) return null;
    const { path, size } = f;
    if (typeof path !== "string" || !path.startsWith("/")) return null;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) return null;
    out.push({ path, size });
  }
  return { version, day, files: out };
}

/** The release day in the page's date locale ("December 14, 2026", "14 בדצמבר 2026"). */
export function formatDay(day: string, locale: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

/** The parts of `navigator.userAgentData` used here (not in every browser, nor in the DOM types). */
interface UaData {
  readonly platform?: string;
  getHighEntropyValues?(hints: string[]): Promise<{ readonly architecture?: string }>;
}

type Win = Pick<Window, "navigator" | "fetch">;

const show = (el: HTMLElement | null): void => {
  if (el) el.hidden = false;
};

/** Marks the GUI rows of these platforms in the "All computers" list (and unmarks the rest). */
function markRows(doc: Document, platforms: readonly DlPlatform[]): void {
  for (const row of doc.querySelectorAll<HTMLElement>("[data-files='gui'] .file-row")) {
    row.toggleAttribute("data-match", platforms.includes(row.dataset["platform"] as DlPlatform));
  }
}

/** Writes a size into its `<bdi dir="ltr">` (the span around it carries the `.meta` separator in the page's direction). */
function setSize(span: HTMLElement, size: number): void {
  (span.querySelector("bdi") ?? span).textContent = formatSize(size);
  span.hidden = false;
}

function fillSizes(root: Document, sizes: ReadonlyMap<string, number>): void {
  for (const btn of root.querySelectorAll<HTMLElement>("[data-file]")) {
    const span = btn.querySelector<HTMLElement>("[data-size]");
    const size = sizes.get(btn.dataset["file"] ?? "");
    if (!span) continue;
    if (size === undefined) {
      span.hidden = true;
      continue;
    }
    setSize(span, size);
  }
  for (const span of root.querySelectorAll<HTMLElement>("[data-size-of]")) {
    const size = sizes.get(span.dataset["sizeOf"] ?? "");
    if (size === undefined) continue;
    setSize(span, size);
  }
}

/** The version line is rendered with an empty `[data-v]` (the version, in a `<bdi dir="ltr">`) and `[data-d]` (the date). */
function fillVersion(el: HTMLElement, manifest: Manifest): void {
  const v = el.querySelector<HTMLElement>("[data-v]");
  const d = el.querySelector<HTMLElement>("[data-d]");
  const locale = el.dataset["locale"];
  if (!v || !d || locale === undefined) return;
  v.textContent = manifest.version;
  d.textContent = formatDay(manifest.day, locale);
  el.hidden = false;
}

/** Highlights the visitor's platform and fills in the manifest's version, date and sizes. */
export function startDownloadPage(doc: Document, win: Win): void {
  const section = doc.querySelector<HTMLElement>("[data-download-page]");
  if (!section) return;
  const nav = win.navigator as Navigator & { readonly userAgentData?: UaData };
  const ua = nav.userAgentData;
  const platform = detectPlatform({ ua: nav.userAgent, uaPlatform: ua?.platform, maxTouchPoints: nav.maxTouchPoints });
  let sizes: ReadonlyMap<string, number> | null = null;

  if (platform === "windows" || platform === "mac") {
    const cell = section.querySelector<HTMLElement>(`.get-cell[data-platform="${platform}"]`);
    if (cell) {
      section.setAttribute("data-match", "");
      cell.setAttribute("data-match", "");
      show(cell.querySelector<HTMLElement>(".get-yours"));
      cell.parentElement?.prepend(cell);
    }
    const howto = doc.querySelector<HTMLDetailsElement>(`details.howto[data-platform="${platform}"]`);
    if (howto) howto.open = true;
    markRows(doc, platform === "windows" ? ["windows"] : ["mac-apple", "mac-intel"]);
  } else if (platform === "linux") {
    show(section.querySelector<HTMLElement>("[data-note='linux']"));
    markRows(doc, ["linux"]);
  } else if (platform === "phone") {
    show(section.querySelector<HTMLElement>("[data-note='phone']"));
  }

  if (platform === "windows" && typeof ua?.getHighEntropyValues === "function") {
    ua.getHighEntropyValues(["architecture"])
      .then(({ architecture }) => {
        if (architecture !== "arm") return;
        const btn = section.querySelector<HTMLAnchorElement>(".get-cell[data-platform='windows'] .get-btn");
        if (!btn) return;
        const arm = guiFile("windows-arm");
        btn.href = arm.path;
        btn.dataset["file"] = arm.path;
        const forLine = btn.querySelector<HTMLElement>("[data-for]");
        const armFor = forLine?.dataset["armFor"];
        if (forLine && armFor !== undefined) forLine.textContent = armFor;
        show(section.querySelector<HTMLElement>("[data-arm-other]"));
        markRows(doc, ["windows-arm"]);
        if (sizes) fillSizes(doc, sizes);
        else {
          const span = btn.querySelector<HTMLElement>("[data-size]");
          if (span) span.hidden = true;
        }
      })
      .catch(() => undefined);
  }

  const versionEl = section.querySelector<HTMLElement>("[data-version]");
  const timeout = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(5000) : undefined;
  win
    .fetch(DOWNLOADER_MANIFEST, timeout ? { cache: "no-cache", signal: timeout } : { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((raw: unknown) => {
      const manifest = parseManifest(raw);
      if (manifest === null) return;
      sizes = new Map(manifest.files.map((f) => [f.path, f.size]));
      fillSizes(doc, sizes);
      if (versionEl) fillVersion(versionEl, manifest);
    })
    .catch(() => undefined);
}
