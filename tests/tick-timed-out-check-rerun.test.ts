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
const RUN_URL = "https://github.com/pmark/rehearsal/actions/runs/4242/job/77";
const check = (conclusion: string, detailsUrl = RUN_URL): PullRequestCheckRun[] =>
  [{ __typename: "CheckRun", name: "unit-shard-1", status: "COMPLETED", conclusion, detailsUrl, workflowName: "CI" }];
const PASSING_LOG = [
  "unit-shard-1\tRun tests\t2026-11-25T10:00:00.0000000Z  Test Files  41 passed (41)",
  "unit-shard-1\tRun tests\t2026-11-25T10:00:00.0000000Z       Tests  812 passed (812)",
  "unit-shard-1\tRun tests\t2026-11-25T10:29:59.0000000Z ##[error]The operation was canceled."
].join("\n");
const SUMMARY = "Tests 812 passed (812)";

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
  });
  it("refuses failures, a missing or partial summary, and zero passing tests", () => {
    expect(passingTestRunnerSummary(" Test Files  1 failed | 40 passed (41)\n      Tests  2 failed | 810 passed (812)")).toBeNull();
    expect(passingTestRunnerSummary(" Test Files  41 passed (41)\n      Tests  812 passed (812)\n FAIL  tests/a.test.ts > x > y")).toBeNull();
    expect(passingTestRunnerSummary("Run tests\n##[error]The operation was canceled.")).toBeNull();
    expect(passingTestRunnerSummary(" Test Files  41 passed (41)")).toBeNull();
    expect(passingTestRunnerSummary(" Test Files  0 passed (0)\n      Tests  0 passed (0)")).toBeNull();
    expect(passingTestRunnerSummary("")).toBeNull();
  });
});

describe("the worker's one re-run of a check cancelled at its job time limit with every test passed", () => {
  it("re-runs the run once, records it before the GitHub call, and the review continues when the rerun passes", () => {
    const { rehearsal, a } = finishedA();
    rehearsal.github.failedLog = () => PASSING_LOG;
    rehearsal.github.checks = () => rehearsal.github.runReruns.length > 0 ? GREEN : check("CANCELLED");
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
    expect(rehearsal.github.runReruns).toEqual(["4242"]);
    expect(recordedBeforeRerun).toBe(true);
    expect(rehearsal.github.reviewerCalls.map((call) => call.role)).toEqual(["code-review", "qa"]);
    expect(escalation(rehearsal)).toBeUndefined();
  });

  it("shares the once-per-head record, so a restart never re-runs the same head twice", () => {
    const { rehearsal, a } = finishedA();
    rehearsal.github.failedLog = () => PASSING_LOG;
    rehearsal.github.checks = () => check("CANCELLED"); // still cancelled after the rerun
    ticks(rehearsal, 2);
    expect(rehearsal.github.runReruns).toEqual(["4242"]);
    const stored = withDatabase(rehearsal.workspace, (db) =>
      db.prepare("SELECT checks_retrigger_at, checks_retrigger_json FROM production_review_steps WHERE target_head = ? AND checks_retrigger_at IS NOT NULL").all(headOf(rehearsal, a)) as
        Array<{ checks_retrigger_at: string; checks_retrigger_json: string }>);
    expect(stored).toHaveLength(1);
    expect(JSON.parse(stored[0].checks_retrigger_json)).toMatchObject({ route: "rerun", runIds: ["4242"], phase: "done", summary: SUMMARY });
    // Each tick opens the database afresh, as a restarted worker would: the head is never re-run again.
    ticks(rehearsal, 6);
    expect(rehearsal.github.runReruns).toEqual(["4242"]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
  });

  it("names the run id, the head and the summary line, and records a worker recovery, not an escalation", () => {
    const { rehearsal, a } = finishedA();
    rehearsal.github.failedLog = () => PASSING_LOG;
    rehearsal.github.checks = () => rehearsal.github.runReruns.length > 0 ? GREEN : check("TIMED_OUT");
    ticks(rehearsal, 2);
    const rows = recoveryRows(rehearsal);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("escalation");
    expect(rows[0].kind).toBe(`worker_recovery_check_rerun:${headOf(rehearsal, a).slice(0, 12)}`);
    expect(rows[0].message).toContain("4242");
    expect(rows[0].message).toContain(headOf(rehearsal, a).slice(0, 12));
    expect(rows[0].message).toContain(SUMMARY);
    expect(rehearsal.log.some((line) => line.includes("Re-ran GitHub Actions run(s) 4242") && line.includes(SUMMARY))).toBe(true);
    // Only the ordinary verdict wait shows: no required_checks_* stop and no recovery row among the escalations.
    expect(escalation(rehearsal)?.kind).toBe("awaiting_independent_verdicts");
    const escalations = withDatabase(rehearsal.workspace, (db) => db.prepare("SELECT kind FROM production_operator_escalations WHERE kind LIKE 'worker_recovery%'").all());
    expect(escalations).toEqual([]);
  });

  it.each([
    ["a failed test shows in the log", (): string | null => " Test Files  1 failed | 40 passed (41)\n      Tests  1 failed | 811 passed (812)\n FAIL  tests/x.test.ts > a > b"],
    ["the log has no runner summary", (): string | null => "Run tests\n##[error]The operation was canceled."],
    ["the log cannot be read", (): string | null => null]
  ])("never re-runs and escalates required_checks_failed when %s", (_name, log) => {
    const { rehearsal } = finishedA();
    rehearsal.github.failedLog = log;
    rehearsal.github.checks = () => check("CANCELLED");
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
    expect(recoveryRows(rehearsal)).toEqual([]);
    expect(rehearsal.github.reviewerCalls).toEqual([]);
  });

  it("never re-runs a plain failure, even with a passing-looking log", () => {
    const { rehearsal } = finishedA();
    rehearsal.github.failedLog = () => PASSING_LOG;
    rehearsal.github.checks = () => check("FAILURE");
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
  });

  it("never re-runs when another required check is red", () => {
    const { rehearsal } = finishedA();
    rehearsal.github.failedLog = () => PASSING_LOG;
    rehearsal.github.checks = () => [...check("CANCELLED"), { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/pmark/rehearsal/actions/runs/4243/job/78", workflowName: "CI" }];
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
  });

  it("never re-runs a head that already used its one re-trigger", () => {
    const { rehearsal, a } = finishedA();
    rehearsal.github.failedLog = () => PASSING_LOG;
    rehearsal.github.checks = () => check("CANCELLED");
    ticks(rehearsal, 1);
    withDatabase(rehearsal.workspace, (db) => {
      db.prepare("UPDATE production_review_steps SET checks_retrigger_at = ?, checks_retrigger_json = ? WHERE target_head = ?")
        .run(rehearsal.now.toISOString(), JSON.stringify({ route: "reopen", runIds: [], phase: "done", detail: null }), headOf(rehearsal, a));
    });
    ticks(rehearsal, 5);
    expect(rehearsal.github.runReruns).toEqual([]);
    expect(escalation(rehearsal)?.kind).toBe("required_checks_failed");
    expect(recoveryRows(rehearsal)).toEqual([]);
  });
});
