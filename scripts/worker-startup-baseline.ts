/**
 * Worker startup baseline from saved run folders (docs/design/worker-startup/README.md).
 * Read-only: reads run folders and the agents' own transcripts, starts nothing,
 * calls no model and prints numbers, ids and step kinds only.
 *
 *   node --import tsx scripts/worker-startup-baseline.ts --runs <workspace>/loop/runs [--repo <checkout>] [--since 2026-12-25] [--json]
 *
 * --repo lets an older folder's revision come from its branch's reflog while the branch survives.
 */
import { assertNoPromptContent, baselineRows, multiAgentCases, startupRecords } from "../src/loop/startupTelemetry.js";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const runs = arg("--runs");
if (!runs) {
  console.error("Pass --runs <the workspace's loop/runs folder>; this script never guesses a workspace.");
  process.exit(2);
}
const since = arg("--since");
const sinceMs = since ? Date.parse(since) : 0;
if (since && !Number.isFinite(sinceMs)) {
  console.error(`--since ${since} isn't a date.`);
  process.exit(2);
}

const records = startupRecords(runs, { sinceMs, repo: arg("--repo") });
const cases = [...records, ...multiAgentCases(records)];
const rows = baselineRows(cases);
const counts = {
  folders: records.length,
  instrumented: records.filter((record) => record.clock === "dispatch").length,
  running: records.filter((record) => record.outcome === "running").length,
  multiAgentCases: cases.length - records.length,
  revisionKnown: records.filter((record) => record.pins.revision !== "unknown").length,
  permissionsKnown: records.filter((record) => record.pins.permissions !== "unknown").length
};
const result = { generatedAt: new Date().toISOString(), since: since ?? null, counts, rows };
assertNoPromptContent({ counts, rows });

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const n = (value: number | null) => (value === null ? "unknown" : String(value));
  const s = (value: number | null) => (value === null ? "unknown" : `${Math.round(value / 100) / 10}s`);
  const m = (value: number | null) => (value === null ? "unknown" : `${Math.round(value / 6000) / 10}m`);
  console.log(`Run folders read: ${counts.folders} (instrumented from dispatch: ${counts.instrumented}; still running, left out: ${counts.running}; multi-agent cases: ${counts.multiAgentCases}; revision pinned: ${counts.revisionKnown}; permissions pinned: ${counts.permissionsKnown})\n`);
  console.log("| case | harness | model | effort | brief | start | cache | runs | no useful action | failed/no outcome | retries | brief bytes | first request total | uncached | cached | to first request | to first useful action | context retrievals | whole attempt | whole tokens |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const row of rows) {
    const k = row.known;
    console.log(
      `| ${row.kind} | ${row.harness} | ${row.model} | ${row.effort} | ${row.briefVariant} | ${row.start} | ${row.cache} | ${row.runs} | ${row.noUsefulAction} | ${row.failedOrNoOutcome} | ${row.retries} | ${n(row.median.briefBytes)} | ${n(row.median.firstRequestTotal)} (${k.firstRequest}) | ${n(row.median.firstRequestUncached)} | ${n(row.median.firstRequestCached)} | ${s(row.median.msToFirstRequest)} | ${s(row.median.msToFirstUseful)} (${k.firstUseful}) | ${n(row.median.contextRetrievals)} | ${m(row.median.wholeAttemptMs)} | ${n(row.median.wholeTokens)} (${k.wholeTokens}) |`
    );
  }
}
