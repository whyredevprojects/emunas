/**
 * Copies Counterscale's prebuilt dashboard client (`@counterscale/server/build/client`) into
 * `dist/client` (gitignored; eslint skips dist/), the Worker's assets directory. `tracker.js` is left out:
 * the sites bundle the tracker from npm and the public host never serves it.
 *
 * Also checks the wrangler.jsonc `alias` targets against where npm actually installed things: the
 * Counterscale Worker module, and the React 18 nested under @counterscale/server (its server
 * build and its hoisted Radix UI must render with one React). Fails loudly if the layout moved.
 *
 * Usage: `npm run copy-assets --workspace=@emunas/analytics-worker` (before any wrangler deploy
 * or dry run of this Worker).
 */
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const require = createRequire(join(root, "package.json"));

const pkgDir = dirname(require.resolve("@counterscale/server/package.json"));
const version = (JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { version: string }).version;
const ownPin = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies[
  "@counterscale/server"
];
if (version !== ownPin) throw new Error(`copy-assets: installed @counterscale/server ${version}, package.json pins ${ownPin}`);

// The alias targets in wrangler.jsonc (JSONC: strip line comments before parsing).
const config = JSON.parse(
  readFileSync(join(root, "wrangler.jsonc"), "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n"),
) as { alias: Record<string, string> };
const expected: Record<string, string> = {
  "counterscale-worker": join(pkgDir, "workers/app.ts"),
  react: join(pkgDir, "node_modules/react"),
  "react/jsx-runtime": join(pkgDir, "node_modules/react/jsx-runtime"),
  "react/jsx-dev-runtime": join(pkgDir, "node_modules/react/jsx-dev-runtime"),
  "react-dom": join(pkgDir, "node_modules/react-dom"),
};
for (const [name, target] of Object.entries(expected)) {
  const configured = config.alias[name];
  if (configured === undefined || resolve(root, configured) !== target) {
    throw new Error(`copy-assets: wrangler.jsonc alias ${name} should be ${JSON.stringify(relative(root, target))}`);
  }
  if (!existsSync(target) && !existsSync(`${target}.js`)) throw new Error(`copy-assets: ${target} is missing (npm layout changed?)`);
}
const reactVersion = (JSON.parse(readFileSync(join(expected["react"] ?? "", "package.json"), "utf8")) as { version: string }).version;
if (!reactVersion.startsWith("18.")) throw new Error(`copy-assets: Counterscale's nested React is ${reactVersion}, expected 18.x`);

const src = join(pkgDir, "build/client");
const out = join(root, "dist/client");
rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true, filter: (path) => relative(src, path) !== "tracker.js" });
console.log(`copy-assets: Counterscale ${version} client → ${relative(process.cwd(), out)} (React ${reactVersion})`);
