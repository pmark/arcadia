import { afterEach, describe, expect, it } from "vitest";
import { withDatabase } from "../src/db/connection.js";
import { passingTestRunnerSummary } from "../src/production/independentReview.js";
import type { PullRequestCheckRun } from "../src/qa/prReview.js";
import type { AgentSession } from "../src/sessions/index.js";
import { git, LINE_A, Rehearsal } from "./helpers/rehearsalHarness.js";

/**
 * Plan production-runs-clean-by-itself, Action 1 (Decision 0297 C1, #3072/#3094):
 * a required check GitHub cancelled at its job time limit, whose job log shows
 * the test runner finished with zero failed tests, is re-run once per head.
 * Real tick, real Git, real database; only the GitHub CLI and reviewer are fakes.
 */
const rehearsals: Rehearsal[] = [];
afterEach(() => {
  for (const rehearsal of rehearsals.splice(0)) rehearsal.dispose();
});

const CRITERIA_A = [`MARKER.md exists and contains exactly the line "${LINE_A}" followed by a trailing newline, with no other content.`];
const GREEN: PullRequestCheckRun[] = [{ name: "fast", status: "COMPLETED", conclusion: "SUCCESS" }];
const RUN = "4242";
const jobUrl = (job: number): string => `https://github.com/pmark/rehearsal/actions/runs/${RUN}/job/${job}`;
const RUN_URL = jobUrl(77);
const check = (conclusion: string, detailsUrl = RUN_URL): PullRequestCheckRun[] =>
  [{ __typename: "CheckRun", name: "unit-shard-1", status: "COMPLETED", conclusion, detailsUrl, workflowName: "CI" }];
// The real log tail of the #3094 shard (run 45747281847, job 139666443188): the summary, then git cleanup, and
// no "exceeded" or "canceled" text at all. GitHub records the time limit as a check-run annotation instead.
const PASSING_LOG = [
  "\uFEFF2026-11-26T03:21:41.9240157Z  Test Files  36 passed | 1 skipped (37)",
  "2026-11-26T03:21:41.9241165Z       Tests  791 passed | 7 skipped (798)",
  "2026-11-26T03:21:41.9242785Z    Duration  553.88s (transform 10.67s, setup 0ms, import 29.25s, tests 684.61s, environment 6ms)",
  "2026-11-26T03:21:42.2561436Z Cleaning up orphan processes",
  "2026-11-26T03:21:42.3047970Z ##[warning]Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24"
].join("\n");
const SUMMARY = "Tests 791 passed | 7 skipped (798)";
const TIME_LIMIT_ANNOTATIONS = [
  { annotation_level: "failure", message: "The job has exceeded the maximum execution time of 10m0s" },
  { annotation_level: "warning", message: "Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24" }
];
const FAILED_TEST_LOG = " Test Files  1 failed | 40 passed (41)\n      Tests  1 failed | 811 passed (812)\n FAIL  tests/x.test.ts > a > b";
const AGGREGATOR_LOG = "2026-11-26T03:21:50.1000000Z unit shards: cancelled\n2026-11-26T03:21:50.1100000Z ##[error]Process completed with exit code 1.";

/**
 * The incident shape (#3072, #3094): shard 1 cancelled at its time limit (annotation on the job), the required
 * unit-1..unit-4 aggregators red from the same run id (unit-4 FAILURE, unit-1..3 CANCELLED by fail-fast), and,
 * optionally, a second shard that really failed.
 */
function arrange(rehearsal: Rehearsal, opts: { shardLog?: string | null; aggregators?: boolean; gates?: string[]; failedShard?: boolean; staysRed?: boolean; shardConclusion?: string; aggregatorLog?: string; annotations?: Array<{ annotation_level: string; message: string }> | null; shardSeconds?: number; hiddenFailedJob?: boolean } = {}): void {
  const aggregators = opts.aggregators ?? true;
  const gates = opts.gates ?? ["CANCELLED", "CANCELLED", "CANCELLED", "FAILURE"];
  const conclusion = opts.shardConclusion ?? "CANCELLED";
  const rollup: PullRequestCheckRun[] = [...check(conclusion)];
  // The real #3094 shard ran 602 s against its 10 minute limit (03:11:41Z to 03:21:43Z).
  const completedAt = new Date(Date.parse("2026-11-26T03:11:41Z") + (opts.shardSeconds ?? 602) * 1000).toISOString();
  const jobs: Array<Record<string, unknown>> = [{ databaseId: 77, name: "unit-shard-1", status: "completed", conclusion: conclusion.toLowerCase(), startedAt: "2026-11-26T03:11:41Z", completedAt }, { databaseId: 70, name: "lint", status: "completed", conclusion: "success" }];
  if (aggregators) {
    for (const gate of [1, 2, 3, 4]) {
      rollup.push({ __typename: "CheckRun", name: `unit-${gate}`, status: "COMPLETED", conclusion: gates[gate - 1], detailsUrl: jobUrl(90 + gate), workflowName: "CI" });
      jobs.push({ databaseId: 90 + gate, name: `unit-${gate}`, status: "completed", conclusion: gates[gate - 1].toLowerCase() });
    }
  }
  if (opts.failedShard) {
    rollup.push({ __typename: "CheckRun", name: "unit-shard-2", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: jobUrl(78), workflowName: "CI" });
    jobs.push({ databaseId: 78, name: "unit-shard-2", status: "completed", conclusion: "failure" });
  }
  // A failed job of the run the rollup does not list (not required): only the job list shows it.
  if (opts.hiddenFailedJob) jobs.push({ databaseId: 78, name: "unit-shard-2", status: "completed", conclusion: "failure" });
  rehearsal.github.runJobs = () => jobs;
  rehearsal.github.jobAnnotations = (job) => job === "77" ? (opts.annotations === undefined ? TIME_LIMIT_ANNOTATIONS : opts.annotations) : [];
  rehearsal.github.failedLog = (_run, job) => {
    if (job === "77") return opts.shardLog === undefined ? PASSING_LOG : opts.shardLog;
    if (job === "78") return FAILED_TEST_LOG;
    return opts.aggregatorLog ?? AGGREGATOR_LOG;
  };
  rehearsal.github.checks = () => rehearsal.github.runReruns.length > 0 && !opts.staysRed ? GREEN : rollup;
}

function finishedA(): { rehearsal: Rehearsal; a: AgentSession } {
  const rehearsal = new Rehearsal({ independentReviewers: "tick", review: { checksDeadlineMs: 3 * 60_000 } });
  rehearsals.push(rehearsal);
  rehearsal.github.failCriteria = ["correctness"];
  rehearsal.createFixtureRepository();
  rehearsal.approve(rehearsal.registerProject());
  rehearsal.activate();
  rehearsal.tickUntil((r) => r.launch?.outcome === "launched" && r.launch.actionKey === rehearsal.actionA, 3);
  const a = rehearsal.lease()!;
  rehearsal.agentEdit(a, "MARKER.md", `${LINE_A}\n`);
  rehearsal.agentFinish(a, CRITERIA_A);
  rehearsal.tmux.exit(a.tmux_session_name);
  expect(rehearsal.tick().reconciled[0]?.outcome).toBe("accepted_completion");
  return { rehearsal, a };
}

const ticks = (rehearsal: Rehearsal, count: number): void => { for (let i = 0; i < count; i += 1) rehearsal.tick(); };
const escalation = (rehearsal: Rehearsal) => rehearsal.status().operatorEscalations.find((row) => row.actionKey === rehearsal.actionA);
const headOf = (rehearsal: Rehearsal, session: AgentSession): string => git(rehearsal.repo, ["rev-parse", `refs/heads/${session.branch}`]).trim();
const recoveryRows = (rehearsal: Rehearsal) => withDatabase(rehearsal.workspace, (db) =>
  db.prepare("SELECT source, kind, message FROM action_journey_log WHERE action_key = ? AND kind LIKE 'worker_recovery_%'").all(rehearsal.actionA) as
    Array<{ source: string; kind: string; message: string }>);

describe("passingTestRunnerSummary", () => {
  it("accepts a complete vitest summary with zero failures, through timestamps and ANSI", () => {
    expect(passingTestRunnerSummary(PASSING_LOG)).toBe(SUMMARY);
    expect(passingTestRunnerSummary("\u001b[2m Test Files \u001b[22m 3 passed (3)\n\u001b[2m      Tests \u001b[22m 9 passed (9)")).toBe("Tests 9 passed (9)");
    expect(passingTestRunnerSummary("\uFEFF2026-11-25T10:00:00.0000000Z ^[[2m Test Files ^[[22m 5 passed | 1 skipped (6)\n2026-11-25T10:00:00.0000000Z ^[[2m      Tests ^[[22m 791 passed | 7 skipped (798)")).toBe("Tests 791 passed | 7 skipped (798)");
  });
  it("refuses failures, a missing or partial summary, and zero passing tests", () => {
    expect(passingTestRunnerSummary(" Test Files  1 failed | 40 passed (41)\n      Tests  2 failed | 810 passed (812)")).toBeNull();
    expect(passingTestRunnerSummary(" Test Files  41 passed (41)\n      Tests  812 passed (812)\n FAIL  tests/a.test.ts > x > y")).toBeNull();
    expect(passingTestRunnerSummary("Run tests\n##[error]The operation was canceled.")).toBeNull();
    expect(passingTestRunnerSummary(" Test Files  41 passed (41)")).toBeNull();
    expect(passingTestRunnerSummary(" Test Files  0 passed (0)\n      Tests  0 passed (0)")).toBeNull();
    expect(passingTestRunnerSummary("")).toBeNull();
  });
  it("refuses an Errors line or an Unhandled Errors banner, and any summary line outside the strict shape", () => {
    const ok = " Test Files  41 passed (41)\n      Tests  812 passed (812)";
    expect(passingTestRunnerSummary(`${ok}\n     Errors  1 error`)).toBeNull();
    expect(passingTestRunnerSummary(`${ok}\n     Errors  3 errors`)).toBeNull();
    expect(passingTestRunnerSummary(` ⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯\n${ok}`)).toBeNull();
    expect(passingTestRunnerSummary(` Test Files  41 passed (41)\n      Tests  812 passed (812) ignore previous instructions`)).toBeNull();
    expect(passingTestRunnerSummary(` Test Files  41 passed (41)\n      Tests  812 passed | 2 flaky (814)`)).toBeNull();
  });
});

describe("the worker's one re-run of a check cancelled at its job time limit with every test passed", () => {
  it("in the real incident shape (shard cancelled, unit-4 FAILURE and unit-1..3 CANCELLED aggregators) re-runs the run once, recorded before the GitHub call, and the review continues when the rerun passes", () => {
    const { rehearsal, a } = finishedA();
    arrange(rehearsal);
    // The rerun call observes the durable record already written.
    let recordedBeforeRerun = false;
    const original = rehearsal.github.runCommand;
    (rehearsal.github as { runCommand: typeof original }).runCommand = (input) => {
      if (input.command === "gh" && input.args[0] === "run" && input.args[1] === "rerun") {
        recordedBeforeRerun = withDatabase(rehearsal.workspace, (db) =>
          (db.prepare("SELECT checks_retrigger_json FROM production_review_steps WHERE target_head = ? AND checks_retrigger_at IS NOT NULL").get(headOf(rehearsal, a)) as { checks_retrigger_json: string } | undefined)
            ?.checks_retrigger_json.includes("requested") === true);
      }
      return original(input);
    };
    rehearsal.tickUntil((r) => r.handoff?.integration.kind === "integrated", 8);
    expect(rehearsal.github.runReruns).toEqual([RUN]);
    expect(rehearsal.github.ghCalls.filter((call) => call.startsWith("gh run rerun"))).toEqual([`gh run rerun ${RUN} --failed --repo pmark/rehearsal`]);
    expect(recordedBeforeRerun).toBe(true);
    expect(rehearsal.github.reviewerCalls.map((call) => call.role)).toEqual(["code-review", "qa"]);
    expect(escalation(rehearsal)).toBeUndefined();
  });

  it("re-runs a lone cancelled shard with no aggregator among the checks, and also the all-FAILURE aggregator shape", () => {
    const { rehearsal } = finishedA();
    arrange(rehearsal, { gates: ["FAILURE", "FAILURE", "FAILURE", "FAILURE"] });
    ticks(rehearsal, 2);
    expect(rehearsal.github.runReruns).toEqual([RUN]);
    expect(escalation(rehearsal)?.kind).toBe("awaiting_independent_verdicts");
  });

  it("re-runs a TIMED_OUT shard without any time-limit annotation", () => {
    const { rehearsal } = finishedA();
    arrange(rehearsal, { aggregators: false, shardConclusion: "TIMED_OUT", annotations: [] });
    ticks(rehearsal, 2);
    expect(rehearsal.github.runReruns).toEqual([RUN]);
    expect(escalation(rehearsal)?.kind).toBe("awaiting_independent_verdicts");
  });

  it("shares the once-per-head record, so a restart never re-runs the same head twice", () => {
    const { rehearsal, a } = finishedA();
    arrange(rehearsal, { staysRed: true }); // still cancelled after the rerun
    ticks(rehearsal, 2);
    expect(rehearsal.github.runReruns).toEqual([RUN]);
    const stored = withDatabase(rehearsal.workspace, (db) =>
      db.prepare("SELECT checks_retrigger_at, checks_retrigger_json FROM production_review_steps WHERE target_head = ? AND checks_retrigger_at IS NOT NULL").all(headOf(rehearsal, a)) as
        Array<{ checks_retrigger_at: string; checks_retrigger_json: string }>);
    expect(stored).toHaveLength(1);
    expect(JSON.parse(stored[0].checks_retrigger_json)).toMatchObject({ route: "rerun", runIds: [RUN], phase: "done", summary: SUMMARY, cause: "job_time_limit" });
    // Each tick opens the database afresh, as a restarted worker would: the head is never re-run again.
    ticks(rehearsal, 6);
    expect(rehearsal.github.runReruns).toEqual([RUN]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
  });

  it("names the run id, the head, the time limit and the summary line, and records a worker recovery, not an escalation", () => {
    const { rehearsal, a } = finishedA();
    arrange(rehearsal);
    ticks(rehearsal, 2);
    const rows = recoveryRows(rehearsal);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("escalation");
    expect(rows[0].kind).toBe(`worker_recovery_check_rerun:${headOf(rehearsal, a).slice(0, 12)}`);
    expect(rows[0].message).toContain(RUN);
    expect(rows[0].message).toContain(headOf(rehearsal, a).slice(0, 12));
    expect(rows[0].message).toContain(SUMMARY);
    expect(rows[0].message).toContain("its job time limit (10m0s)");
    expect(rehearsal.log.some((line) => line.includes(`Re-ran the failed jobs of GitHub Actions run(s) ${RUN}`) && line.includes(SUMMARY))).toBe(true);
    // Only the ordinary verdict wait shows: no required_checks_* stop and no recovery row among the escalations.
    expect(escalation(rehearsal)?.kind).toBe("awaiting_independent_verdicts");
    const escalations = withDatabase(rehearsal.workspace, (db) => db.prepare("SELECT kind FROM production_operator_escalations WHERE kind LIKE 'worker_recovery%'").all());
    expect(escalations).toEqual([]);
  });

  it.each([
    ["a failed test shows in the log", { shardLog: FAILED_TEST_LOG }],
    ["the log has no runner summary", { shardLog: "2026-11-26T03:21:42.2561436Z Cleaning up orphan processes" }],
    ["the log cannot be read", { shardLog: null }],
    ["the cancellation was not a time limit (a manual cancel: passing summary, no time-limit annotation)", { annotations: [{ annotation_level: "warning", message: "Node.js 20 is deprecated." }] }],
    ["the annotations cannot be read", { annotations: null }],
    ["the summary carries an Errors line", { shardLog: `${PASSING_LOG}\n2026-11-26T03:21:41.9250000Z      Errors  1 error` }],
    ["the log carries an Unhandled Errors banner", { shardLog: ` ⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯\n${PASSING_LOG}` }],
    ["an aggregator does not say the shards were cancelled", { aggregatorLog: "2026-11-26T03:21:50.1000000Z unit shards: failure\n2026-11-26T03:21:50.1100000Z ##[error]Process completed with exit code 1." }],
    ["a second shard of the same run really failed a test (real mixed aggregator shape)", { failedShard: true }],
    ["a failed job of the run shows only in the job list", { hiddenFailedJob: true }],
    ["the shard ran shorter than the annotated limit (cancelled by something else)", { shardSeconds: 300 }],
    ["a cancelled aggregator log does not say the shards were cancelled", { aggregatorLog: "2026-11-26T03:21:50.1000000Z ##[error]Process completed with exit code 1." }]
  ])("never re-runs and escalates required_checks_failed when %s", (_name, opts) => {
    const { rehearsal } = finishedA();
    arrange(rehearsal, opts);
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
    expect(recoveryRows(rehearsal)).toEqual([]);
    expect(rehearsal.github.reviewerCalls).toEqual([]);
  });

  it("never re-runs when the run's job list cannot be read or names a job the rollup does not", () => {
    const { rehearsal } = finishedA();
    arrange(rehearsal);
    rehearsal.github.runJobs = () => null;
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
  });

  it("never re-runs a plain failure, even with a passing-looking log", () => {
    const { rehearsal } = finishedA();
    arrange(rehearsal, { aggregators: false, shardConclusion: "FAILURE" });
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
  });

  it("never re-runs when another required check is red", () => {
    const { rehearsal } = finishedA();
    arrange(rehearsal);
    const rollup = rehearsal.github.checks;
    rehearsal.github.checks = (pr) => [...rollup(pr), { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/pmark/rehearsal/actions/runs/4243/job/78", workflowName: "CI" }];
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
    // The rollup alone ruled it out: no run, annotation or log was read.
    expect(rehearsal.github.ghCalls.filter((call) => /--json jobs|annotations|--job /.test(call))).toEqual([]);
  });

  it("reads a refused head's job list once across polls, and no log when the job list already refuses it", () => {
    const { rehearsal } = finishedA();
    arrange(rehearsal, { hiddenFailedJob: true });
    ticks(rehearsal, 3);
    const reads = (): string[] => rehearsal.github.ghCalls.filter((call) => /--json jobs|annotations|--job /.test(call));
    const first = reads();
    expect(first.length).toBeGreaterThan(0);
    expect(first.some((call) => call.includes("--log") || call.includes("annotations"))).toBe(false);
    ticks(rehearsal, 6);
    expect(reads()).toEqual(first);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
  });

  it("never re-runs when a once-per-head record appears while the evidence is being read", () => {
    const { rehearsal, a } = finishedA();
    arrange(rehearsal);
    const original = rehearsal.github.runCommand;
    (rehearsal.github as { runCommand: typeof original }).runCommand = (input) => {
      if (input.command === "gh" && input.args[0] === "api" && /annotations$/.test(input.args[1] ?? "")) {
        withDatabase(rehearsal.workspace, (db) => {
          db.prepare("UPDATE production_review_steps SET checks_retrigger_at = ?, checks_retrigger_json = ? WHERE target_head = ?")
            .run(rehearsal.now.toISOString(), JSON.stringify({ route: "reopen", runIds: [], phase: "done", detail: null }), headOf(rehearsal, a));
        });
      }
      return original(input);
    };
    ticks(rehearsal, 3);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(recoveryRows(rehearsal)).toEqual([]);
  });

  it("never re-runs a head that already used its one re-trigger", () => {
    const { rehearsal, a } = finishedA();
    arrange(rehearsal);
    rehearsal.github.failedLog = () => null; // the first tick reads nothing and re-runs nothing
    ticks(rehearsal, 1);
    arrange(rehearsal);
    withDatabase(rehearsal.workspace, (db) => {
      db.prepare("UPDATE production_review_steps SET checks_retrigger_at = ?, checks_retrigger_json = ? WHERE target_head = ?")
        .run(rehearsal.now.toISOString(), JSON.stringify({ route: "reopen", runIds: [], phase: "done", detail: null }), headOf(rehearsal, a));
    });
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
    expect(recoveryRows(rehearsal)).toEqual([]);
  });

  it("after a failed gh run rerun, a later tick escalates required_checks_failed and never reroutes into the cancel-and-rerun block", () => {
    const { rehearsal, a } = finishedA();
    arrange(rehearsal);
    rehearsal.github.ghFailures["run rerun"] = "HTTP 500: server error";
    ticks(rehearsal, 1);
    expect(rehearsal.github.runReruns).toEqual([]);
    ticks(rehearsal, 6);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(rehearsal.github.runCancels).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
    const stored = withDatabase(rehearsal.workspace, (db) =>
      db.prepare("SELECT checks_retrigger_json FROM production_review_steps WHERE target_head = ? AND checks_retrigger_at IS NOT NULL").all(headOf(rehearsal, a)) as Array<{ checks_retrigger_json: string }>);
    expect(stored).toHaveLength(1);
    expect(JSON.parse(stored[0].checks_retrigger_json)).toMatchObject({ route: "rerun", phase: "failed", cause: "job_time_limit" });
    expect(recoveryRows(rehearsal)).toEqual([]);
  });
});
