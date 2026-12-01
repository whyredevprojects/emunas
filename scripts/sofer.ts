// Buy Sofer.ai transcriptions (standard batch, model v1, text only, $1.00/audio hour) and fetch the results.
// The raw output goes to data/sofer/raw/<recordingId>.json; scripts/align-sofer.ts turns it into
// data/transcripts/<recordingId>.json. The ledger data/sofer/ledger.json is committed.
//
//   npm run sofer:plan   -- [--shiur <ids...>] [--series <id>] [--lang yi|en] [--limit-hours N] [--check-urls]
//   npm run sofer:submit -- <same selection> --max-usd X [--yes]   (without --yes: plan + guards only)
//   npm run sofer:fetch                                            poll in-progress rows, write raw output
//   npm run sofer:status                                           ledger summary
//
// Common: [--media-origin https://media.emunas.com] (else env EMUNAS_MEDIA_ORIGIN). Key: SOFER_API_KEY
// (env or .env); without it a placeholder is sent and the session proxy may inject the real key.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadApiKey, MAX_STANDARD_FILES_PER_DAY, readDotEnv, SoferClient, SoferHttpError, type HebrewWordFormat } from "./lib/sofer.js";
import {
  checkBudget,
  DEFAULT_MEDIA_ORIGIN,
  fetchUpdates,
  LEDGER_PATH,
  loadLedger,
  makePlan,
  planRecordings,
  submitPlan,
  summarize,
  TRANSCODED_PATH,
  type IngestLike,
  type Lang,
  type Plan,
  type Selection,
} from "./lib/sofer-ledger.js";

const INGEST_PATH = "data/derived/ingest.json";

interface Args {
  cmd: string;
  sel: Selection;
  maxUsd?: number;
  yes: boolean;
  checkUrls: boolean;
  mediaOrigin?: string;
  hebrewWordFormatEn?: HebrewWordFormat[];
}

function fail(msg: string): never {
  console.error(`ERROR ${msg}`);
  process.exit(1);
}

function parseArgs(argv: string[]): Args {
  const [cmd = "", ...rest] = argv;
  const a: Args = { cmd, sel: {}, yes: false, checkUrls: false };
  for (let i = 0; i < rest.length; i++) {
    const f = rest[i]!;
    const val = (): string => {
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) fail(`${f} needs a value`);
      return v;
    };
    switch (f) {
      case "--shiur": {
        const ids: string[] = [];
        while (rest[i + 1] !== undefined && !rest[i + 1]!.startsWith("--")) ids.push(...rest[++i]!.split(",").filter(Boolean));
        if (!ids.length) fail("--shiur needs at least one id");
        a.sel.shiurIds = [...(a.sel.shiurIds ?? []), ...ids];
        break;
      }
      case "--series":
        a.sel.seriesId = val();
        break;
      case "--lang": {
        const l = val();
        if (l !== "yi" && l !== "en") fail("--lang must be yi or en");
        a.sel.lang = l;
        break;
      }
      case "--limit-hours": {
        const n = Number(val());
        if (!(n > 0)) fail("--limit-hours must be a positive number");
        a.sel.limitHours = n;
        break;
      }
      case "--max-usd": {
        const n = Number(val());
        if (!(n > 0)) fail("--max-usd must be a positive number");
        a.maxUsd = n;
        break;
      }
      case "--yes":
        a.yes = true;
        break;
      case "--check-urls":
        a.checkUrls = true;
        break;
      case "--media-origin":
        a.mediaOrigin = val();
        break;
      case "--en-hebrew-word-format": {
        const v = val().split(",") as HebrewWordFormat[];
        if (!v.every((x) => x === "he" || x === "en" || x === "hybrid")) fail("--en-hebrew-word-format: he, en, hybrid or en,he");
        a.hebrewWordFormatEn = v;
        break;
      }
      default:
        fail(`unknown argument ${f}`);
    }
  }
  return a;
}

function mediaOrigin(a: Args): string {
  const o = a.mediaOrigin ?? process.env.EMUNAS_MEDIA_ORIGIN ?? readDotEnv().EMUNAS_MEDIA_ORIGIN ?? DEFAULT_MEDIA_ORIGIN;
  const u = new URL(o);
  if (u.protocol !== "https:" || u.hostname.endsWith(".invalid")) fail(`media origin ${o} is not a public https origin`);
  return u.origin;
}

function buildPlan(a: Args): Plan {
  const ingest = JSON.parse(readFileSync(INGEST_PATH, "utf8")) as IngestLike;
  const transcoded = new Set((JSON.parse(readFileSync(TRANSCODED_PATH, "utf8")) as { mp3Siblings: string[] }).mp3Siblings);
  return makePlan(a.sel, { ingest, ledger: loadLedger(), transcoded, mediaOrigin: mediaOrigin(a) });
}

function printPlan(plan: Plan): void {
  for (const s of plan.shiurim) {
    const partly = s.excluded.filter((e) => e.precheck);
    console.log(`  ${s.shiurId.padEnd(56)} ${s.lang}  ${s.recordings.length} rec  ${s.hours.toFixed(2).padStart(6)} h  $${s.estUsd.toFixed(2).padStart(7)}`);
    for (const e of partly) console.log(`      PARTLY EXCLUDED ${e.recordingId}: ${e.reason}`);
    for (const e of s.excluded.filter((x) => !x.precheck)) console.log(`      skipped ${e.recordingId}: ${e.reason}`);
  }
  const over = plan.skipped.filter((s) => s.reason === "over --limit-hours");
  const other = plan.skipped.filter((s) => s.reason !== "over --limit-hours");
  if (other.length) {
    console.log(`Not planned (${other.length} shiurim):`);
    for (const s of other.slice(0, 40)) console.log(`  ${s.shiurId}: ${s.reason}`);
    if (other.length > 40) console.log(`  ... ${other.length - 40} more`);
  }
  if (over.length) console.log(`Not planned: ${over.length} more shiurim over --limit-hours (next: ${over[0]!.shiurId}).`);
  const recs = planRecordings(plan);
  const byLang = (l: Lang) => recs.filter((r) => r.lang === l).reduce((x, r) => x + r.durationSec, 0) / 3600;
  console.log(
    `TOTAL ${plan.shiurim.length} shiurim, ${recs.length} recordings, ${plan.totalHours.toFixed(2)} h (yi ${byLang("yi").toFixed(2)} h, en ${byLang("en").toFixed(2)} h), est. $${plan.totalUsd.toFixed(2)} (standard batch v1, $1.00/h)`,
  );
}

/** Free public HEAD of each audio URL. Returns the failures. */
async function checkUrls(urls: string[]): Promise<string[]> {
  const bad: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next++]!;
      try {
        const r = await fetch(url, { method: "HEAD" });
        if (!r.ok) bad.push(`${r.status} ${url}`);
      } catch (err) {
        bad.push(`${(err as Error).message} ${url}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return bad;
}

function ledgerDirty(): string {
  return execFileSync("git", ["status", "--porcelain", "--", LEDGER_PATH], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function loudCommit(): void {
  const bar = "!".repeat(78);
  console.log(`\n${bar}\n!!! ${LEDGER_PATH} CHANGED. COMMIT AND PUSH IT NOW:\n!!!   git add ${LEDGER_PATH} && git commit -m "sofer: ledger" && git push\n!!! It is the only record of what was bought; losing it risks paying twice.\n${bar}`);
}

function client(): SoferClient {
  const { key, placeholder } = loadApiKey();
  if (placeholder) console.log("No SOFER_API_KEY in env or .env: sending a placeholder (the session proxy may inject the real key).");
  return new SoferClient({ apiKey: key });
}

async function cmdPlan(a: Args): Promise<Plan> {
  const plan = buildPlan(a);
  printPlan(plan);
  if (a.checkUrls) {
    const bad = await checkUrls(planRecordings(plan).map((r) => r.audioUrl));
    console.log(bad.length ? `URL check: ${bad.length} not fetchable:\n  ${bad.join("\n  ")}` : "URL check: every audio URL answers HEAD 200.");
  }
  return plan;
}

async function cmdSubmit(a: Args): Promise<void> {
  if (a.maxUsd === undefined) fail("sofer:submit requires --max-usd X");
  const dirty = ledgerDirty();
  if (dirty) fail(`${LEDGER_PATH} has uncommitted changes (${dirty}). Commit and push it before submitting more.`);
  const plan = buildPlan(a);
  printPlan(plan);
  const recs = planRecordings(plan);
  if (!recs.length) return void console.log("Nothing to submit.");
  const budget = checkBudget(plan, loadLedger(), a.maxUsd, new Date().toISOString(), MAX_STANDARD_FILES_PER_DAY);
  console.log(`Budget: ${budget.message}`);
  if (!budget.ok) fail("over budget; nothing submitted");
  if (!a.yes) return void console.log("Dry run (no --yes): nothing submitted.");
  const bad = await checkUrls(recs.map((r) => r.audioUrl));
  if (bad.length) fail(`audio URLs not fetchable, nothing submitted:\n  ${bad.join("\n  ")}`);
  const c = client();
  const bal = await c.getBalance();
  console.log(`Sofer balance: available $${(bal.available_balance / 100).toFixed(2)}, pending $${(bal.pending_balance / 100).toFixed(2)}`);
  if (bal.available_balance / 100 < plan.totalUsd) fail(`available balance is below the plan's $${plan.totalUsd.toFixed(2)}; add funds first`);
  try {
    const res = await submitPlan(plan, { client: c, hebrewWordFormat: a.hebrewWordFormatEn ? { en: a.hebrewWordFormatEn } : {} });
    console.log(`Submitted ${res.rowsAdded} recordings in ${res.batches.length} batch(es). Run npm run sofer:fetch later (standard batch: within 24 h).`);
  } finally {
    if (ledgerDirty()) loudCommit();
  }
}

async function cmdFetch(): Promise<void> {
  const res = await fetchUpdates({ client: client() });
  console.log(`Polled ${res.polled} batch(es): ${res.completed.length} completed and fetched, ${res.failed.length} failed, ${res.stillRunning} still running.`);
  for (const f of res.failed) console.log(`  FAILED ${f.recordingId}: ${f.status}`);
  if (res.failed.some((f) => f.status === "INSUFFICIENT_FUNDS")) {
    console.log("!!! INSUFFICIENT_FUNDS: those items were not processed. Add funds, then sofer:plan / sofer:submit picks them up again.");
  }
  for (const w of res.warnings) console.log(`  WARN ${w}`);
  if (ledgerDirty()) loudCommit();
}

function cmdStatus(): void {
  const s = summarize(loadLedger());
  for (const [st, b] of Object.entries(s.byStatus).sort()) {
    console.log(`  ${st.padEnd(20)} ${String(b.count).padStart(5)}  ${b.hours.toFixed(2).padStart(8)} h  $${b.usd.toFixed(2).padStart(8)}`);
  }
  console.log(`TOTAL ${Object.values(s.byStatus).reduce((a, b) => a + b.count, 0)} rows, ${s.totalHours.toFixed(2)} h, est. $${s.totalUsd.toFixed(2)} (excluding failed states: $${s.billableUsd.toFixed(2)})`);
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  switch (a.cmd) {
    case "plan":
      await cmdPlan(a);
      break;
    case "submit":
      await cmdSubmit(a);
      break;
    case "fetch":
      await cmdFetch();
      break;
    case "status":
      cmdStatus();
      break;
    default:
      fail("usage: tsx scripts/sofer.ts plan|submit|fetch|status [options]");
  }
}

main().catch((err) => {
  if (err instanceof SoferHttpError && err.insufficientFunds) console.error("Sofer: HTTP 402, balance too low; no job started.");
  console.error(err instanceof SoferHttpError || !(err instanceof Error) ? String(err) : err.message);
  process.exit(1);
});
