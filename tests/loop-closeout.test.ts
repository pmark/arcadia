import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { settlePlanIfComplete } from "../src/loop/model.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { parseWorkerOutcome } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import { endingReport } from "../apps/web/server/taskReports.js";
import { taskStatusWords } from "../apps/web/src/components/TaskRow.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-closeout-"));
  temporary.push(dir);
  return dir;
};

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  results = new Map<string, WorkerOutcome | null>();
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    const id = `w${this.started.length}`;
    this.results.set(id, null);
    return { id };
  }
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    return this.results.get(handle.id) ?? null;
  }
  finish(index: number, outcome: WorkerOutcome): void {
    this.results.set(`w${index}`, outcome);
  }
}

function setup() {
  const now = new Date("2026-12-13T12:00:00Z");
  const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1", ARCADIA_RECOVERY: "0" }, () => now);
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  const launcher = new FakeLauncher();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) });
  return { api, launcher, tick };
}

function plan(api: LoopApi, titles: string[]) {
  const made = api.addPlan("ppn", { title: "Billing v1", outcome: "Invoices go out", module: "Billing" });
  const tasks = titles.map((title) => api.addTask("ppn", { planId: made.id, title, acceptance: [`${title} works`, `${title} is tested`] }));
  api.setPlanStatus("ppn", made.id, "approved");
  return { plan: made, tasks };
}

describe("worker reports", () => {
  it("reads a report and a cause from the outcome line, dropping malformed parts but never the outcome", () => {
    const done = parseWorkerOutcome(JSON.stringify({
      kind: "done", summary: "ok",
      report: { checks: [{ criterion: "A works", met: "yes", evidence: "pnpm test: 12 passed" }, { criterion: "bad", met: "maybe" }], concerns: ["slow on big files", 4], deferred: [] }
    }));
    expect(done).toMatchObject({ kind: "done", report: { checks: [{ criterion: "A works", met: "yes", evidence: "pnpm test: 12 passed" }], concerns: ["slow on big files"] } });
    expect(done?.report).not.toHaveProperty("deferred");
    expect(parseWorkerOutcome(JSON.stringify({ kind: "done", summary: "ok", report: "nope" }))).toEqual({ kind: "done", summary: "ok", links: [] });
    expect(parseWorkerOutcome(JSON.stringify({ kind: "failed", summary: "x", cause: "spec" }))).toMatchObject({ kind: "failed", cause: "spec", retryable: true });
    expect(parseWorkerOutcome(JSON.stringify({ kind: "failed", summary: "x", cause: "cosmic rays" }))).not.toHaveProperty("cause");
  });

  it("asks workers to check fresh, report against each criterion and sort a failure", () => {
    const { api } = setup();
    const { plan: made, tasks } = plan(api, ["A"]);
    const project = api.getProject("ppn");
    const brief = buildPersonaBrief({ project, plan: { ...made, acceptance: ["Invoices send"] }, task: tasks[0], attemptId: "att_1", memoryIndex: null });
    expect(brief).toContain("re-run each check now");
    expect(brief).toContain("The whole plan is done when: Invoices send");
    expect(brief).toMatch(/"report":\{"checks"/);
    expect(brief).toMatch(/cause: code .* spec .* intent .* or blocked/);
    expect(brief).toContain("check that line too");
  });
});

describe("done, with concerns", () => {
  it("puts doubts on the card title and body, and on the task row", async () => {
    const { api, launcher, tick } = setup();
    plan(api, ["A"]);
    await tick();
    launcher.finish(1, {
      kind: "done", summary: "Built it.",
      report: { checks: [{ criterion: "A works", met: "yes", evidence: "ran it" }, { criterion: "A is tested", met: "partly", evidence: "no test for refunds" }], concerns: ["Rounding may be off for yen"] }
    });
    await tick();
    const card = api.listCards({}).find((item) => item.kind === "done");
    expect(card?.title).toBe("Done, with concerns: A");
    expect(card?.body).toContain("Not fully met (partly): A is tested (no test for refunds)");
    expect(card?.body).toContain("Concern: Rounding may be off for yen");
    const task = api.getProject("ppn").tasks[0];
    expect(task.attempts[0]?.report?.concerns).toEqual(["Rounding may be off for yen"]);
    expect(taskStatusWords(task as never)).toBe("done, with concerns");
  });
});

describe("failure causes", () => {
  it("escalates a blocked check with the earlier proof decision and holds the task across ticks", async () => {
    const { api, launcher, tick } = setup();
    const { tasks: [task], plan: made } = plan(api, ["Prove it from a real chat"]);
    api.addTask("ppn", { planId: made.id, title: "Use the proof", acceptance: ["Proof verified"], dependsOn: [task.id] });
    await tick();
    launcher.finish(1, {
      kind: "needs-you", summary: "Only some replies are available.", question: "Accept partial proof?", questionKey: "proof",
      options: [{ id: "yes", label: "Accept partial proof", consequence: "Keep checking." }, { id: "no", label: "No", consequence: "Wait." }]
    });
    await tick();
    api.answerCard(api.listCards({ open: true })[0].id, { optionId: "yes" });
    await tick();
    const summary = "Both workspace read paths stalled. Restore access to verify the save replies.";
    launcher.finish(2, { kind: "failed", cause: "blocked", retryable: true, summary, links: ["https://example.org/evidence"] });
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card.title).toBe("Blocked: Prove it from a real chat");
    expect(card.body).toContain(summary);
    expect(card.options.map((o) => o.id)).toEqual(["escalate", "unblocked", "skip"]);
    expect(card.options.map((o) => o.label)).toContain("Try again");
    expect(card.recommended).toBe("escalate");
    expect(() => api.answerCard(card.id, { optionId: "retry" })).toThrow(/not on card/);
    api.answerCard(card.id, { optionId: "escalate", note: "Check the mount." });
    await tick();
    await tick();
    const project = api.getProject("ppn");
    expect(launcher.started).toHaveLength(2);
    expect(project.tasks[0]).toMatchObject({ id: task.id, status: "failed", openCardId: null });
    expect(project.plans[0].status).toBe("approved");
    expect(api.listCards({ open: true })).toHaveLength(0);
    expect(project.proposals).toHaveLength(1);
    const [proposal] = project.proposals;
    expect(proposal).toMatchObject({ moduleId: made.moduleId, status: "exploring" });
    for (const line of [task.id, summary, "Accept partial proof", "Check the mount.", "https://example.org/evidence"]) expect(proposal.body).toContain(line);
    await api.resetTask("ppn", task.id, "ready");
    await tick();
    expect(launcher.started).toHaveLength(3);
    expect(launcher.started[2].brief).toContain("Accept partial proof");
  });

  it("upgrades an open blocked card and only requeues once the operator confirms the fix", async () => {
    const { api, launcher, tick } = setup();
    plan(api, ["Read the workspace"]);
    await tick();
    launcher.finish(1, { kind: "failed", cause: "blocked", summary: "Access denied." });
    await tick();
    api.store.updateCards(({ cards }) => {
      const card = cards[0];
      card.options = [{ id: "retry", label: "Try again", consequence: "The task goes back in the queue for a fresh worker." }, card.options.at(-1)!];
      card.recommended = null;
    });
    const [card] = api.listCards({ open: true });
    expect(card.options.map((o) => o.id)).toEqual(["escalate", "unblocked", "skip"]);
    expect(() => api.answerCard(card.id, { optionId: "retry" })).toThrow(/not on card/);
    api.answerCard(card.id, { optionId: "unblocked" });
    await tick();
    expect(launcher.started).toHaveLength(2);
    launcher.finish(2, { kind: "failed", cause: "blocked", summary: "Access still denied." });
    await tick();
    const [again] = api.listCards({ open: true });
    expect(again.recommended).toBe("escalate");
    api.answerCard(again.id, { optionId: "skip" });
    expect(api.getProject("ppn").tasks[0].status).toBe("skipped");
  });

  it("asks on the first code or spec failure and only recommends a retry for code", async () => {
    const { api, launcher, tick } = setup();
    plan(api, ["A"]);
    await tick();
    launcher.finish(1, { kind: "failed", summary: "Tests fail.", retryable: true, cause: "code" });
    await tick();
    expect(api.getProject("ppn").tasks[0]?.status).toBe("needs-you");
    expect(api.listCards({ open: true })).toMatchObject([{ kind: "failed", recommended: "retry" }]);

    const other = setup();
    plan(other.api, ["B"]);
    await other.tick();
    other.launcher.finish(1, { kind: "failed", summary: "The criterion asks for a CSV but the plan says PDF.", retryable: true, cause: "spec" });
    await other.tick();
    const task = other.api.getProject("ppn").tasks[0];
    expect(task.status).toBe("needs-you");
    expect(task.attempts[0]?.cause).toBe("spec");
    const [card] = other.api.listCards({ open: true });
    expect(card?.title).toBe("Step needs changing: B");
    expect(card?.body).toMatch(/^The worker says this step's "Done when" is wrong/);
    expect(card?.recommended).toBeNull();
  });

  it("recommends setting aside a step that asks for the wrong thing", async () => {
    const { api, launcher, tick } = setup();
    plan(api, ["A"]);
    await tick();
    launcher.finish(1, { kind: "failed", summary: "Nobody uses invoices.", cause: "intent" });
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card).toMatchObject({ title: "Rethink: A", recommended: "skip" });
  });
});

describe("plan close-out", () => {
  it("keeps a reworded check that wasn't met as a concern", () => {
    const { api } = setup();
    const { plan: made, tasks } = plan(api, ["A"]);
    const project = api.getProject("ppn");
    const p = project.plans.find((item) => item.id === made.id)!;
    const t = project.tasks.find((item) => item.id === tasks[0].id)!;
    t.status = "done";
    t.attempts = [{ id: "a1", persona: "ellis", workerId: "w", startedAt: "x", endedAt: "y", outcome: "done", summary: "ok", links: [], report: { checks: [{ criterion: "A has tests", met: "partly", evidence: "one" }] } }];
    settlePlanIfComplete(project, p.id, new Date("2026-12-13T13:00:00Z"));
    expect(p.closeout?.concerns).toEqual(['A: "A has tests" partly met']);
    expect(p.closeout?.headline).toBe("1 of 1 step done; 1 concern.");
  });

  it("lists a doubt once even when the worker repeats it as a concern", () => {
    const { api } = setup();
    const { plan: made, tasks } = plan(api, ["A"]);
    const project = api.getProject("ppn");
    const p = project.plans.find((item) => item.id === made.id)!;
    const t = project.tasks.find((item) => item.id === tasks[0].id)!;
    t.status = "done";
    t.attempts = [{ id: "a1", persona: "ellis", workerId: "w", startedAt: "x", endedAt: "y", outcome: "done", summary: "ok", links: [], report: { checks: [{ criterion: "Email sends", met: "partly", evidence: "slow" }], concerns: ['"Email sends" partly met.'] } }];
    settlePlanIfComplete(project, p.id, new Date("2026-12-13T13:00:00Z"));
    expect(p.closeout?.steps[0].concerns).toHaveLength(1);
  });

  it("keeps the worst result when several steps check the same plan line", () => {
    const { api } = setup();
    const { plan: made, tasks } = plan(api, ["A", "B"]);
    const project = api.getProject("ppn");
    const p = project.plans.find((item) => item.id === made.id)!;
    p.acceptance = ["Clients can book"];
    for (const [i, met] of (["yes", "no"] as const).entries()) {
      const t = project.tasks.find((item) => item.id === tasks[i].id)!;
      t.status = "done";
      t.attempts = [{ id: `a${i}`, persona: "ellis", workerId: "w", startedAt: "x", endedAt: "y", outcome: "done", summary: "ok", links: [], report: { checks: [{ criterion: "Clients can book", met, evidence: `step ${i}` }] } }];
    }
    settlePlanIfComplete(project, p.id, new Date("2026-12-13T13:00:00Z"));
    expect(p.closeout?.checks).toEqual([{ criterion: "Clients can book", met: "no", evidence: "step 1" }]);
    // The unmet plan line shows once, on the plan's checks, not again as a step concern.
    expect(p.closeout?.concerns).toEqual([]);
  });

  it("rebuilds the close-out when a plan closes again, without saving an idea twice", () => {
    const { api } = setup();
    const { plan: made, tasks } = plan(api, ["A"]);
    const project = api.getProject("ppn");
    const p = project.plans.find((item) => item.id === made.id)!;
    const t = project.tasks.find((item) => item.id === tasks[0].id)!;
    t.status = "done";
    t.attempts = [{ id: "a1", persona: "ellis", workerId: "w", startedAt: "x", endedAt: "y", outcome: "done", summary: "ok", links: [], report: { deferred: ["Idea one"] } }];
    expect(settlePlanIfComplete(project, p.id, new Date("2026-12-13T13:00:00Z"))).toBe(true);
    expect(p.closeout?.headline).toBe("1 of 1 step done; no concerns; 1 idea saved for later.");
    // Resumed: the plan runs again, and the new attempt has a concern and a second idea.
    p.status = "approved";
    t.attempts.push({ id: "a2", persona: "ellis", workerId: "w2", startedAt: "x", endedAt: "z", outcome: "done", summary: "ok", links: [], report: { concerns: ["Slow"], deferred: ["idea one.", "Idea two"] } });
    expect(settlePlanIfComplete(project, p.id, new Date("2026-12-13T14:00:00Z"))).toBe(true);
    expect(p.closeout).toMatchObject({ closedAt: "2026-12-13T14:00:00.000Z", concerns: ["A: Slow"], deferred: ["Idea one", "Idea two"] });
    expect(p.closeout?.headline).toBe("1 of 1 step done; 1 concern; 2 ideas saved for later.");
    expect(p.closeout?.proposalIds).toHaveLength(2);
    expect(project.proposals.filter((item) => item.title.startsWith("Idea"))).toHaveLength(2);
  });

  it("writes planned against actual once when the last step settles, and saves deferred ideas as proposals", async () => {
    const { api, launcher, tick } = setup();
    const { plan: made } = plan(api, ["A", "B"]);
    await tick();
    launcher.finish(1, {
      kind: "done", summary: "A done.",
      report: { checks: [{ criterion: "1. A works", met: "yes", evidence: "ran it" }, { criterion: "A is tested", met: "yes", evidence: "3 tests" }], decisions: ["Store cents as integers"], deferred: ["Add a currency picker"] }
    });
    await tick();
    expect(api.getProject("ppn").plans[0]?.closeout).toBeUndefined();
    await tick();
    launcher.finish(2, { kind: "done", summary: "B done.", report: { checks: [{ criterion: "B works", met: "no", evidence: "the sandbox is down" }], deviations: ["Used the test gateway"] } });
    await tick();
    const project = api.getProject("ppn");
    const closed = project.plans.find((item) => item.id === made.id)!;
    expect(closed.status).toBe("done");
    const closeout = closed.closeout!;
    expect(closeout.headline).toBe("2 of 2 steps done; 1 concern; 1 idea saved for later.");
    expect(closeout.steps[0]?.checks).toEqual([
      { criterion: "A works", met: "yes", evidence: "ran it" },
      { criterion: "A is tested", met: "yes", evidence: "3 tests" }
    ]);
    // A criterion no worker checked is never drawn as met.
    expect(closeout.steps[1]?.checks[1]).toEqual({ criterion: "B is tested", met: "unchecked", evidence: "" });
    expect(closeout.concerns).toEqual(['B: "B works" not met']);
    expect(closeout.decisions).toEqual(["Store cents as integers"]);
    expect(closeout.steps[1]?.deviations).toEqual(["Used the test gateway"]);
    const idea = project.proposals.find((item) => item.id === closeout.proposalIds[0]);
    expect(idea).toMatchObject({ title: "Add a currency picker", status: "exploring", moduleId: closed.moduleId });

    // Rowan's report of the ending names what wasn't met and what it did differently.
    const task = project.tasks[1];
    const report = endingReport(task, task.attempts.at(-1) as never, [], []);
    expect(report.text).toContain("Not fully met: “B works” (no)");
    expect(report.text).toContain("Did differently: Used the test gateway");
    expect(report.fallback).toContain("finished “B”, with concerns");
  });
});
