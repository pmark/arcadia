/**
 * Velocity's delivery measures (src/loop/velocity.ts): completed work, queue
 * change, request-to-completion time, agent against operator wait, retries,
 * failures and measured usage per completion, from known event sequences.
 * Unsized work and missing usage are shown as such, never guessed or zeroed.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeTranscriptUsage, codexEventUsage } from "../src/loop/harness/usage.js";
import { portfolioVelocity, projectVelocity, waitSplit } from "../src/loop/velocity.js";
import { LOOP_SCHEMA, type DecisionCard, type LoopProject, type LoopTask, type TaskAttempt } from "../src/loop/types.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-delivery-"));
  temporary.push(dir);
  return dir;
};

// Sunday 13 Dec 2026, noon Pacific. T(h) is h hours after 01:00 Pacific that day.
const NOW = new Date("2026-12-13T20:00:00Z");
const T0 = Date.parse("2026-12-13T09:00:00Z");
const HOUR = 3_600_000;
const T = (h: number) => new Date(T0 + h * HOUR).toISOString();

function attempt(id: string, start: number, end: number, outcome: TaskAttempt["outcome"], extra: Partial<TaskAttempt> = {}): TaskAttempt {
  return { id, persona: "ellis", workerId: null, startedAt: T(start), endedAt: T(end), outcome, summary: null, links: [], ...extra };
}

function task(id: string, extra: Partial<LoopTask>): LoopTask {
  return {
    id, planId: "plan_1", title: `Task ${id}`, acceptance: ["It works"], persona: "ellis", status: "done", dependsOn: [], order: 0,
    attempts: [], openCardId: null, pendingMerges: [], createdAt: T(0), updatedAt: T(0), ...extra
  };
}

function project(slug: string, tasks: LoopTask[]): LoopProject {
  return {
    schema: LOOP_SCHEMA, slug, title: slug.toUpperCase(), repoPath: "/nowhere", memoryIndex: "docs/MEMORY.md",
    settings: { maxConcurrent: 1, maxStartsPerDay: 10, maxAttempts: 3, stallMinutes: 30, maxRunMinutes: 120, paused: false, timeZone: "America/Los_Angeles" },
    modules: [], proposals: [],
    plans: [{ id: "plan_1", moduleId: null, title: "Plan", outcome: "Done", status: "approved", proposalId: null, priority: 0, approvedAt: T(0), createdAt: T(0), updatedAt: T(0) }],
    tasks, startsByDay: {}, createdAt: T(0), updatedAt: T(0)
  };
}

function card(id: string, slug: string, taskId: string, created: number, answered: number | null, options = 2): DecisionCard {
  return {
    id, project: slug, taskId, kind: "needs-you", questionKey: `k:${id}`, title: "Which way?", body: "", links: [],
    options: Array.from({ length: options }, (_, i) => ({ id: `o${i}`, label: `Option ${i}`, consequence: "" })),
    recommended: null, createdAt: T(created), batchId: null,
    answer: answered === null ? null : { optionId: "o0", note: null, answeredAt: T(answered), by: "operator" }
  };
}

describe("delivery from a known event sequence", () => {
  // Asked at 0h. Attempt 1 runs 1h-2h and fails; attempt 2 runs 3h-5h and is done,
  // asking the operator at 4h (answered 4.5h). Its pull request merges at 6h.
  const sequence = () => project("ppn", [
    task("t1", {
      size: "M", mergedAt: T(6),
      attempts: [attempt("a1", 1, 2, "failed"), attempt("a2", 3, 5, "done", { usage: { tokens: 1_000 } })]
    })
  ]);

  it("splits request to completion into agent work, operator wait and the rest, each moment once", () => {
    const view = projectVelocity(sequence(), NOW, { cards: [card("c1", "ppn", "t1", 4, 4.5)] });
    const [done] = view.delivery.completed;
    expect(done).toMatchObject({
      project: "ppn", taskId: "t1", title: "Task t1", points: 3, requestedAt: T(0), completedAt: T(6),
      leadMs: 6 * HOUR, agentMs: 2.5 * HOUR, operatorMs: 0.5 * HOUR, otherMs: 3 * HOUR, attempts: 2
    });
    expect(done.agentMs + done.operatorMs + done.otherMs).toBe(done.leadMs);
    expect(view.delivery.leadMs).toEqual({ median: 6 * HOUR, longest: 6 * HOUR });
    expect(view.delivery.wait).toEqual({ agentMs: 2.5 * HOUR, operatorMs: 0.5 * HOUR, otherMs: 3 * HOUR });
  });

  it("counts the retry and the failure, keeps planned and merged points, and the queue change", () => {
    const view = projectVelocity(sequence(), NOW);
    expect(view.thisWeek).toMatchObject({ planned: 3, merged: 3, plannedTasks: 1, mergedTasks: 1 });
    expect(view.delivery).toMatchObject({ retries: 1, failures: 1, queueChange: { tasks: 0, points: 0 } });
  });

  it("leaves usage unmeasured when any attempt went unmeasured, never zero", () => {
    const view = projectVelocity(sequence(), NOW);
    expect(view.delivery.completed[0].tokens).toBeNull();
    expect(view.delivery.usage).toEqual({ measured: 0, of: 1, tokensPerCompletion: null });
  });

  it("averages measured usage over the completions that have it, and says how many", () => {
    const p = project("ppn", [
      task("t1", { mergedAt: T(6), attempts: [attempt("a1", 1, 2, "done", { usage: { tokens: 3_000 } })] }),
      task("t2", { mergedAt: T(7), attempts: [attempt("a2", 1, 2, "failed", { usage: { tokens: 1_000 } }), attempt("a3", 3, 4, "done", { usage: { tokens: 4_000 } })] }),
      task("t3", { mergedAt: T(8), attempts: [attempt("a4", 1, 2, "done")] })
    ]);
    const view = projectVelocity(p, NOW);
    expect(view.delivery.completed.map((c) => [c.taskId, c.tokens])).toEqual([["t3", null], ["t2", 5_000], ["t1", 3_000]]);
    expect(view.delivery.usage).toEqual({ measured: 2, of: 3, tokensPerCompletion: 4_000 });
    expect(view.delivery.leadMs).toEqual({ median: 7 * HOUR, longest: 8 * HOUR });
  });

  it("counts unsized completed work as completed with no points, and keeps it in the queue change by tasks", () => {
    const p = project("ppn", [
      task("t1", { size: null, mergedAt: T(6), attempts: [attempt("a1", 1, 2, "done")] }),
      task("t2", { size: "L", status: "ready", mergedAt: null })
    ]);
    const view = projectVelocity(p, NOW);
    expect(view.delivery.completed).toHaveLength(1);
    expect(view.delivery.completed[0]).toMatchObject({ taskId: "t1", points: null });
    expect(view.delivery.queueChange).toEqual({ tasks: 1, points: 5 });
    expect(view.unsizedTasks.map((t) => t.taskId)).toEqual(["t1"]);
  });

  it("charges an operator's own step to the operator, with no attempts and no usage expected", () => {
    const p = project("ppn", [task("t1", { owner: "operator", mergedAt: T(2) })]);
    const view = projectVelocity(p, NOW);
    expect(view.delivery.completed[0]).toMatchObject({ attempts: 0, operatorMs: 2 * HOUR, agentMs: 0, otherMs: 0, tokens: null });
    expect(view.delivery.usage).toEqual({ measured: 0, of: 0, tokensPerCompletion: null });
  });

  it("charges an unanswered card until completion, and ignores informational cards and other tasks' cards", () => {
    const p = project("ppn", [task("t1", { mergedAt: T(6), attempts: [attempt("a1", 1, 3, "done")] })]);
    const cards = [card("c1", "ppn", "t1", 5, null), card("c2", "ppn", "t1", 1, 6, 0), card("c3", "ppn", "t9", 0, 6), card("c4", "other", "t1", 0, 6)];
    expect(projectVelocity(p, NOW, { cards }).delivery.completed[0]).toMatchObject({ agentMs: 2 * HOUR, operatorMs: 1 * HOUR, otherMs: 3 * HOUR });
  });

  it("shows nothing completed as unavailable, not zero, and doesn't count running out of usage or last week", () => {
    const lastWeek = (h: number) => new Date(Date.parse(T(h)) - 8 * 24 * HOUR).toISOString();
    const p = project("ppn", [
      task("t1", { status: "running", attempts: [attempt("a1", 1, 2, "failed", { usageLimited: true }), attempt("a2", 3, 5, null, { endedAt: null })] }),
      task("t2", { status: "failed", attempts: [{ ...attempt("a3", 0, 0, "failed"), startedAt: lastWeek(0), endedAt: lastWeek(1) }, { ...attempt("a4", 0, 0, "failed"), startedAt: lastWeek(2), endedAt: lastWeek(3) }] })
    ]);
    const d = projectVelocity(p, NOW).delivery;
    expect(d.completed).toEqual([]);
    expect(d.leadMs).toBeNull();
    expect(d.wait).toBeNull();
    expect(d.usage).toEqual({ measured: 0, of: 0, tokensPerCompletion: null });
    expect(d.retries).toBe(1);
    expect(d.failures).toBe(0);
  });

  it("sums the portfolio's delivery from every Project, newest completion first", () => {
    const a = project("ppn", [task("t1", { mergedAt: T(2), attempts: [attempt("a1", 0, 1, "failed", { usage: { tokens: 4 } }), attempt("a2", 1, 2, "done", { usage: { tokens: 6 } })] })]);
    const b = project("arc", [task("t2", { mergedAt: T(4), attempts: [attempt("a3", 0, 4, "done", { usage: { tokens: 30 } })] })]);
    const all = portfolioVelocity([a, b], NOW);
    expect(all.delivery.completed.map((c) => c.project)).toEqual(["arc", "ppn"]);
    expect(all.delivery).toMatchObject({ retries: 1, failures: 1, leadMs: { median: 3 * HOUR, longest: 4 * HOUR }, usage: { measured: 2, of: 2, tokensPerCompletion: 20 } });
    expect(all.projects.map((v) => v.delivery.completed.length)).toEqual([1, 1]);
  });

  it("measures only what happened: no target, capacity or utilization field", () => {
    const d = projectVelocity(sequence(), NOW).delivery;
    expect(Object.keys(d).sort()).toEqual(["completed", "failures", "leadMs", "queueChange", "retries", "usage", "wait"]);
    expect(JSON.stringify(d)).not.toMatch(/target|utiliz|capacity/i);
  });
});

describe("waitSplit", () => {
  it("lets operator wait win over overlapping agent work and clips to the request window", () => {
    expect(waitSplit(0, 10, [[-5, 4], [6, 12]], [[3, 7]])).toEqual({ agentMs: 6, operatorMs: 4, otherMs: 0 });
    expect(waitSplit(0, 10, [], [])).toEqual({ agentMs: 0, operatorMs: 0, otherMs: 10 });
    expect(waitSplit(10, 10, [[0, 20]], [])).toEqual({ agentMs: 0, operatorMs: 0, otherMs: 0 });
  });
});

describe("measured usage from the coding agent's own record", () => {
  const since = Date.parse("2026-12-13T10:00:00Z");
  const line = (id: string | null, at: string, usage: Record<string, number>) => JSON.stringify({ type: "assistant", timestamp: at, message: { ...(id ? { id } : {}), usage } });

  it("sums a Claude transcript's messages once each, from the run's start", () => {
    const text = [
      line("m0", "2026-12-13T09:00:00Z", { input_tokens: 999, output_tokens: 999 }),
      line("m1", "2026-12-13T10:01:00Z", { input_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: 1 }),
      line("m1", "2026-12-13T10:01:01Z", { input_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: 7 }),
      JSON.stringify({ type: "user", timestamp: "2026-12-13T10:02:00Z", message: { usage: { input_tokens: 50 } } }),
      "not json"
    ].join("\n");
    const sub = line("s1", "2026-12-13T10:03:00Z", { input_tokens: 20, output_tokens: 3 });
    expect(claudeTranscriptUsage([text, sub], since)).toEqual({ tokens: 122 + 23 });
    expect(claudeTranscriptUsage([line("m0", "2026-12-13T09:00:00Z", { input_tokens: 5 })], since)).toBeNull();
    expect(claudeTranscriptUsage([""], since)).toBeNull();
  });

  it("sums Codex's finished turns, and reads none as unmeasured", () => {
    const events = [{ type: "thread.started", thread_id: "x" }, { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 20 } }, { type: "turn.completed", usage: { input_tokens: 50, output_tokens: 5 } }];
    expect(codexEventUsage(events.map((e) => JSON.stringify(e)).join("\n"))).toEqual({ tokens: 175 });
    expect(codexEventUsage(JSON.stringify({ type: "thread.started" }))).toBeNull();
  });

  it("puts the run's usage on its outcome, and never takes it from the worker's own line", async () => {
    const runsDir = tempDir();
    const run = path.join(runsDir, "wrk_1");
    mkdirSync(run, { recursive: true });
    writeFileSync(path.join(run, "meta.json"), JSON.stringify({ harness: "codex", startedAt: "2026-12-13T10:00:00Z" }));
    const outcome = { kind: "done", summary: "Built it", usage: { tokens: 1 } };
    writeFileSync(path.join(run, "out.log"), [
      { type: "turn.completed", usage: { input_tokens: 300, output_tokens: 40 } },
      { type: "item.completed", item: { type: "agent_message", text: JSON.stringify(outcome) } }
    ].map((e) => JSON.stringify(e)).join("\n"));
    writeFileSync(path.join(run, "exit"), "0\n");
    expect(await new CliWorkerLauncher({ runsDir }).poll({ id: "wrk_1" })).toMatchObject({ kind: "done", usage: { tokens: 340 } });

    writeFileSync(path.join(run, "out.log"), JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(outcome) } }));
    expect(await new CliWorkerLauncher({ runsDir }).poll({ id: "wrk_1" })).not.toHaveProperty("usage");
  });

  it("reads a Claude worker's usage from its session transcript", async () => {
    const runsDir = tempDir();
    const config = tempDir();
    const session = "11111111-2222-3333-4444-555555555555";
    mkdirSync(path.join(config, "projects", "-repo"), { recursive: true });
    writeFileSync(path.join(config, "projects", "-repo", `${session}.jsonl`), line("m1", "2026-12-13T10:05:00Z", { input_tokens: 7, output_tokens: 3 }));
    const run = path.join(runsDir, "wrk_1");
    mkdirSync(run, { recursive: true });
    writeFileSync(path.join(run, "meta.json"), JSON.stringify({ harness: "claude", sessionId: session, startedAt: "2026-12-13T10:00:00Z" }));
    writeFileSync(path.join(run, "out.log"), `${JSON.stringify({ kind: "done", summary: "ok" })}\n`);
    writeFileSync(path.join(run, "exit"), "0\n");
    const launcher = new CliWorkerLauncher({ runsDir, env: { ...process.env, CLAUDE_CONFIG_DIR: config } });
    expect(await launcher.poll({ id: "wrk_1" })).toMatchObject({ kind: "done", usage: { tokens: 10 } });
  });
});
