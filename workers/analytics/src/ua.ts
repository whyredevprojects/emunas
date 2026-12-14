/**
 * User-agent reduction (owner decision 2026-12-11). Counterscale stores the user agent it is given
 * verbatim (metricsDataset blob2), so the Collector never gives it the real one. `reduceUA` returns
 * a synthetic user agent that keeps only:
 *
 * - the browser family and its major version,
 * - the OS family (a fixed token per family: no OS version, no device model, build, locale or
 *   screen size),
 * - mobile, tablet or desktop.
 *
 * The synthetic string is built from a template per browser family and then parsed again with
 * ua-parser-js, the parser Counterscale itself uses (same package, same version), so the browser
 * name, the major version and the device type Counterscale derives from it are the ones it would
 * have derived from the real user agent. When a family has no template, or the check fails, the
 * result is a bare `Mozilla/5.0 (<os token>)`: Counterscale then records no browser, which is better
 * than recording a wrong one or the real string.
 *
 * Versions in the synthetic string are majors only (`Chrome/131`, `Version/18`), so it never equals
 * a real browser's user agent. The full user agent is used in memory for the daily visitor hash
 * (./visitor.ts) and is never stored.
 */
import UAParser, { type UAResult } from "ua-parser-js";

export type DeviceClass = "mobile" | "tablet" | "desktop";
type OsFamily = "windows" | "mac" | "ios" | "android" | "chromeos" | "linux" | "other";

interface Parsed {
  readonly name: string;
  readonly major: string;
  readonly os: OsFamily;
  readonly device: DeviceClass;
  /** Chromium major from a `Chrome/<n>` token, for Chromium-based brands. */
  readonly chrome: string;
}

const LINUX_FAMILIES = /^(linux|ubuntu|debian|fedora|mint|arch|centos|red ?hat|suse|opensuse|gentoo|kubuntu|manjaro|elementary os|zenwalk|slackware|mandriva|mageia|deepin|pclinuxos)$/i;

function osFamily(r: UAResult): OsFamily {
  const n = r.os.name ?? "";
  if (/^windows/i.test(n)) return "windows";
  if (/^mac os/i.test(n) || /^macos/i.test(n)) return "mac";
  if (/^ios$/i.test(n)) return "ios";
  if (/^android/i.test(n)) return "android";
  if (/^chromium os$|^chrome os$/i.test(n)) return "chromeos";
  if (LINUX_FAMILIES.test(n)) return "linux";
  return "other";
}

function deviceClass(r: UAResult): DeviceClass {
  if (r.device.type === "mobile") return "mobile";
  if (r.device.type === "tablet") return "tablet";
  return "desktop";
}

function parse(ua: string): Parsed {
  const r = new UAParser(ua).getResult();
  const major = /^\d+/.exec(r.browser.major ?? r.browser.version ?? "")?.[0] ?? "";
  return {
    name: r.browser.name ?? "",
    major,
    os: osFamily(r),
    device: deviceClass(r),
    chrome: /\bChrome\/(\d+)/.exec(ua)?.[1] ?? major,
  };
}

/** The fixed platform token of an OS family (Chromium-style for Android). */
function osToken(p: Parsed, webview = false): string {
  switch (p.os) {
    case "windows":
      return "Windows NT 10.0; Win64; x64";
    case "mac":
      return "Macintosh; Intel Mac OS X 10_15_7";
    case "ios":
      return p.device === "tablet" ? "iPad; CPU OS 17_0 like Mac OS X" : "iPhone; CPU iPhone OS 17_0 like Mac OS X";
    case "android":
      return webview ? "Linux; Android 10; K; wv" : "Linux; Android 10; K";
    case "chromeos":
      return "X11; CrOS x86_64 14541.0.0";
    case "linux":
      return "X11; Linux x86_64";
    case "other":
      return p.device === "mobile" ? "Mobile" : p.device === "tablet" ? "Tablet" : "compatible";
  }
}

/** Chromium on anything but iOS: `pre` goes before `Chrome/…`, `post` after `Safari/…`. */
function chromium(p: Parsed, pre = "", post = "", webview = false): string {
  const mobile = p.device === "mobile" ? "Mobile " : "";
  return `Mozilla/5.0 (${osToken(p, webview)}) AppleWebKit/537.36 (KHTML, like Gecko) ${pre}Chrome/${p.chrome} ${mobile}Safari/537.36${post}`;
}

/** WebKit on iOS (every iOS browser): `brand` goes before `Mobile/…`. */
function iosWebKit(p: Parsed, brand: string, safari = true): string {
  const b = brand === "" ? "" : `${brand} `;
  return `Mozilla/5.0 (${osToken(p)}) AppleWebKit/605.1.15 (KHTML, like Gecko) ${b}Mobile/15E148${safari ? " Safari/604.1" : ""}`;
}

function firefox(p: Parsed): string {
  const m = p.major;
  if (p.os === "ios") return iosWebKit(p, `FxiOS/${m}`);
  if (p.os === "android") return `Mozilla/5.0 (Android 10; ${p.device === "tablet" ? "Tablet" : "Mobile"}; rv:${m}.0) Gecko/${m}.0 Firefox/${m}`;
  return `Mozilla/5.0 (${osToken(p)}; rv:${m}.0) Gecko/20100101 Firefox/${m}`;
}

/** Templates by ua-parser-js browser name. */
const TEMPLATES: Readonly<Record<string, (p: Parsed) => string>> = {
  Chrome: (p) => (p.os === "ios" ? iosWebKit(p, `CriOS/${p.major}`) : chromium({ ...p, chrome: p.major })),
  Edge: (p) =>
    p.os === "ios"
      ? iosWebKit(p, `EdgiOS/${p.major}`)
      : chromium(p, "", p.os === "android" ? ` EdgA/${p.major}` : ` Edg/${p.major}`),
  Opera: (p) => chromium(p, "", ` OPR/${p.major}`),
  "Samsung Internet": (p) => chromium(p, `SamsungBrowser/${p.major} `),
  "Chrome WebView": (p) => chromium({ ...p, chrome: p.major }, "Version/4.0 ", "", true),
  Yandex: (p) => chromium(p, "", ` YaBrowser/${p.major}`),
  DuckDuckGo: (p) => (p.os === "ios" ? iosWebKit(p, `Ddg/${p.major}`) : chromium(p, "Version/4.0 ", ` DuckDuckGo/${p.major}`)),
  "MIUI Browser": (p) => chromium(p, "Version/4.0 ", ` XiaoMi/MiuiBrowser/${p.major}`),
  UCBrowser: (p) => chromium(p, `Version/4.0 `, ` UCBrowser/${p.major}`),
  Silk: (p) => `Mozilla/5.0 (Linux; Android 10; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Silk/${p.major} like Chrome/${p.chrome} Safari/537.36`,
  Facebook: (p) =>
    p.os === "ios"
      ? `${iosWebKit(p, "", false)} [FBAN/FBIOS;FBAV/${p.major};]`
      : chromium(p, "Version/4.0 ", ` [FB_IAB/FB4A;FBAV/${p.major};]`, true),
  Instagram: (p) => (p.os === "ios" ? `${iosWebKit(p, "", false)} Instagram ${p.major}` : chromium(p, "Version/4.0 ", ` Instagram ${p.major}`, true)),
  GSA: (p) => iosWebKit(p, `GSA/${p.major}`),
  WebKit: (p) => iosWebKit(p, "", false),
  Firefox: firefox,
  Safari: (p) => `Mozilla/5.0 (${osToken(p)}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${p.major} Safari/605.1.15`,
  "Mobile Safari": (p) => iosWebKit(p, `Version/${p.major}`),
};

const sameClass = (a: Parsed, b: Parsed): boolean => a.name === b.name && a.major === b.major && a.device === b.device;

/** The synthetic user agent for `ua` (see the module doc). */
export function reduceUA(ua: string): string {
  const p = parse(ua);
  const template = TEMPLATES[p.name];
  if (template !== undefined && p.major !== "") {
    const synthetic = template(p);
    if (sameClass(parse(synthetic), p)) return synthetic;
  }
  return `Mozilla/5.0 (${osToken(p)})`;
}
