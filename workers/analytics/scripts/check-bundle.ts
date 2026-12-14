/**
 * Fails when the bundled analytics Worker holds more than one React.
 *
 * Counterscale's server build renders with the React 18 nested under @counterscale/server, while
 * the repo root hoists Analyze's React 19. Any module that resolves `react`, `react-dom` or one of
 * their subpaths to the root copy creates elements React 18 cannot render ("Objects are not valid
 * as a React child"), and the dashboard answers 500. wrangler.jsonc aliases each specifier to the
 * nested copy; an alias matches only its exact specifier, so a new subpath import slips past it.
 * esbuild marks each bundled module with a `// <path>` comment, which is what this checks.
 *
 * Usage: tsx scripts/check-bundle.ts <bundle/index.js>
 */
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (file === undefined) throw new Error("check-bundle: pass the bundled index.js");
const source = readFileSync(file, "utf8");

const NESTED = "@counterscale/server/node_modules/";
const reactModule = /^\/\/ (\S*node_modules\/(?:react|react-dom)\/\S*)$/gm;
const stray = new Set<string>();
let nested = 0;
for (const m of source.matchAll(reactModule)) {
  const path = m[1] ?? "";
  if (path.includes(NESTED)) nested += 1;
  else stray.add(path);
}

if (nested === 0) throw new Error(`check-bundle: no React from ${NESTED} in ${file} (layout changed?)`);
if (stray.size > 0) {
  throw new Error(`check-bundle: ${file} bundles React from outside ${NESTED}:\n  ${[...stray].join("\n  ")}\nAdd the specifier to "alias" in workers/analytics/wrangler.jsonc.`);
}
if (source.includes('Symbol.for("react.transitional.element")')) {
  throw new Error(`check-bundle: ${file} contains React 19's element type; a React 19 module slipped in.`);
}
console.log(`check-bundle: one React (${nested} modules from ${NESTED}) in ${file}`);
