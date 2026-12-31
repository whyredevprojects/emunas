/**
 * PNG app icons from `public/icons/icon.svg` (W5.4). Run from apps/live after changing the SVG:
 *
 *   npx tsx data-build/icons.ts            # uses the system Chrome (PW_CHANNEL=chromium for Playwright's)
 *
 * and commit the outputs (`public/icons/*.png`). The web manifest lists them; `root.tsx` links the
 * Apple touch icon. Rendering goes through headless Chrome (`playwright-core`, already a dev
 * dependency for the e2e tests), so no image library is added.
 *
 * Outputs:
 * - `icon-192.png`, `icon-512.png` (`purpose: "any"`): the SVG as drawn, rounded corners transparent;
 * - `icon-maskable-192.png`, `icon-maskable-512.png` (`purpose: "maskable"`): square background, the
 *   mark within the safe zone (a radius of 40% of the size around the centre);
 * - `apple-touch-icon.png` (180 × 180): square and opaque (iOS rounds the corners itself), framed as
 *   the Emunas app's icon.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ICONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../public/icons");

export type IconVariant = "any" | "maskable" | "apple";

export interface IconSpec {
  file: string;
  size: number;
  variant: IconVariant;
}

export const ICONS: readonly IconSpec[] = [
  { file: "icon-192.png", size: 192, variant: "any" },
  { file: "icon-512.png", size: 512, variant: "any" },
  { file: "icon-maskable-192.png", size: 192, variant: "maskable" },
  { file: "icon-maskable-512.png", size: 512, variant: "maskable" },
  { file: "apple-touch-icon.png", size: 180, variant: "apple" },
];

/** The smallest circle around the mark, in the SVG's units. */
export const MARK_CIRCLE = { x: 624, y: 663, r: 563 } as const;

/** The square of the SVG's plane that a full-bleed icon shows. */
export interface Frame {
  x: number;
  y: number;
  size: number;
}

const maskableSize = MARK_CIRCLE.r / 0.4;

export const FRAMES: Readonly<Record<Exclude<IconVariant, "any">, Frame>> = {
  maskable: { x: MARK_CIRCLE.x - maskableSize / 2, y: MARK_CIRCLE.y - maskableSize / 2, size: maskableSize },
  // 624, 625 is the middle of the mark's box.
  apple: { x: 624 - 627, y: 625 - 627, size: 1254 },
};

/** The source SVG as drawn, or reframed on a square background for maskable and Apple icons. */
export function iconSvg(source: string, variant: IconVariant): string {
  if (variant === "any") return source;
  const { x, y, size } = FRAMES[variant];
  const out = source
    .replace(/viewBox="[^"]*"/u, `viewBox="${x} ${y} ${size} ${size}"`)
    .replace(/<rect\b[^>]*?\sfill="([^"]*)"\/>/u, `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="$1"/>`);
  if (!out.includes(`viewBox="${x} `) || !out.includes(`<rect x="${x}" `)) {
    throw new Error("icon.svg: expected a viewBox and a background <rect>");
  }
  return out;
}

async function main(): Promise<void> {
  const { chromium } = await import("playwright-core");
  const channel = process.env["PW_CHANNEL"] ?? "chrome";
  const browser = await chromium.launch(channel === "chromium" ? {} : { channel });
  try {
    const source = readFileSync(join(ICONS_DIR, "icon.svg"), "utf8");
    for (const icon of ICONS) {
      const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size }, deviceScaleFactor: 1 });
      const svg = iconSvg(source, icon.variant);
      const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
      await page.setContent(
        `<!doctype html><html><head><style>html,body{margin:0;background:transparent}img{display:block}</style></head>` +
          `<body><img src="${src}" width="${icon.size}" height="${icon.size}" alt=""></body></html>`,
      );
      await page.waitForFunction("document.images[0]?.complete === true");
      const png = await page.screenshot({ omitBackground: icon.variant === "any", clip: { x: 0, y: 0, width: icon.size, height: icon.size } });
      writeFileSync(join(ICONS_DIR, icon.file), png);
      await page.close();
      console.log(`icons: ${icon.file} ${icon.size}×${icon.size} (${png.length} bytes)`);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  });
}
