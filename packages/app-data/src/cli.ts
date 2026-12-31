/**
 * app-data:build [--corpus <dir>] [--package-dir <dir>] [--server-dir <dir>]
 *
 * Run after `corpus:build`. Defaults: `<repo>/.corpus`, `<repo>/dart/emunas_snapshot/data/v1` and
 * `dist/` here.
 * Relative paths resolve against INIT_CWD. Exit codes: 0 ok, 1 error, 2 usage.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "@emunas/corpus/build";
import tanyaStarts from "../tanya-starts.json" with { type: "json" };
import tanyaTimings from "../tanya-timings.json" with { type: "json" };
import titles from "../titles.json" with { type: "json" };
import { emitAppData } from "./emit.ts";

const USAGE = "app-data:build [--corpus <dir>] [--package-dir <dir>] [--server-dir <dir>]";

function main(argv: string[]): number {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        corpus: { type: "string" },
        "package-dir": { type: "string" },
        "server-dir": { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const base = process.env["INIT_CWD"] ?? process.cwd();
  try {
    const r = emitAppData({
      corpusDir: values.corpus ? resolve(base, values.corpus) : resolve(REPO_ROOT, ".corpus"),
      packageDir: values["package-dir"] ? resolve(base, values["package-dir"]) : resolve(REPO_ROOT, "dart/emunas_snapshot/data/v1"),
      serverDir: values["server-dir"] ? resolve(base, values["server-dir"]) : resolve(import.meta.dirname, "../dist"),
      titles,
      tanyaTimings,
      tanyaStarts,
    });
    const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
    console.log(`app-data:build ${r.classes} classes, ${r.notes} with notes; ${mb(r.bytes)}, ${mb(r.packedBytes)} packed`);
    if (r.unplayable.length > 0) console.log(`  left out, no playable audio: ${r.unplayable.join(", ")}`);
    return 0;
  } catch (e) {
    console.error(`app-data:build failed: ${(e as Error).message}`);
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
