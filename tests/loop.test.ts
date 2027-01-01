import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { parseQuickTask } from "../src/loop/model.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { parseWorkerOutcome } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-loop-"));
  temporary.push(dir);
  return dir;
}

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  results = new Map<string, WorkerOutcome | null>();
  failStart = false;
  stoppable = true;
  stopped: string[] = [];
  async stop(handle: WorkerHandle): Promise<boolean> {
    if (!this.stoppable) return false;
    this.stopped.push(handle.id);
    if (this.results.get(handle.id) === null) this.results.set(handle.id, { kind: "failed", summary: "stopped", retryable: true });
    return true;
  }
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    if (this.failStart) throw new Error("no agent");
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

// These cover the operator's card itself; what Arcadia does before raising it is tests/loop-recovery.test.ts.
const ON = { ARCADIA_LOOP: "1", ARCADIA_RECOVERY: "0" };
const clear = () => ({ ok: true as const });

function setup(env: NodeJS.ProcessEnv = ON) {
  const state = tempDir();
  const repo = tempDir();
  let now = new Date("2026-12-10T12:00:00Z");
  const api = new LoopApi(state, env, () => now);
  // Every kind of news pings here; which do by default is in loop-ping-kinds.test.ts.
  api.store.writeConfig({ ...api.store.readConfig(), pings: { questions: true, done: true } });
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: repo, settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  const launcher = new FakeLauncher();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: clear });
  const advance = (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); };
  return { api, launcher, tick, repo, state, advance };
}

function approvedPlanWithTasks(api: LoopApi, titles: string[]) {
  const plan = api.addPlan("ppn", { title: "Billing v1", outcome: "Invoices go out", module: "Billing" });
  const tasks = titles.map((title) => api.addTask("ppn", { planId: plan.id, title, acceptance: [`${title} works`] }));
  api.setPlanStatus("ppn", plan.id, "approved");
  return { plan, tasks };
}

describe("one-line tasks", () => {
  it("parses module, plan, criteria and persona", () => {
    expect(parseQuickTask("billing/Invoices: Add PDF export -- PDF opens; totals match @nadia")).toEqual({
      module: "billing", plan: "Invoices", title: "Add PDF export", acceptance: ["PDF opens", "totals match"], persona: "nadia"
    });
    expect(parseQuickTask("Fix the export button")).toEqual({ module: null, plan: null, title: "Fix the export button", acceptance: [], persona: null });
    expect(() => parseQuickTask("Do it @bob")).toThrow(/Unknown persona/);
  });

  it("files a bare task in the Inbox plan with a derived criterion, still needing approval", () => {
    const { api } = setup();
    const { task, plan, createdPlan } = api.addQuickTask("ppn", "Fix the export button");
    expect(createdPlan).toBe(true);
    expect(plan.title).toBe("Inbox");
    expect(plan.status).toBe("draft");
    expect(task.acceptance).toEqual(["Done as described: Fix the export button"]);
    expect(api.addQuickTask("ppn", "Another one").createdPlan).toBe(false);
  });
});

describe("proposals and plans", () => {
  it("promotes an exploring proposal into a draft plan under the same module", () => {
    const { api } = setup();
    const proposal = api.addProposal("ppn", { title: "Patient portal", body: "Let patients book online.\nMore later.", module: "Scheduling" });
    const plan = api.promoteProposal("ppn", proposal.id);
    expect(plan).toMatchObject({ title: "Patient portal", outcome: "Let patients book online.", moduleId: "scheduling", status: "draft", proposalId: proposal.id });
    expect(api.getProject("ppn").proposals[0]).toMatchObject({ status: "promoted", planId: plan.id });
    expect(() => api.promoteProposal("ppn", proposal.id)).toThrow(/only an exploring proposal/);
  });

  it("refuses to approve a plan with no tasks or a task without criteria", () => {
    const { api } = setup();
    const plan = api.addPlan("ppn", { title: "Empty", outcome: "x" });
    expect(() => api.setPlanStatus("ppn", plan.id, "approved")).toThrow(/no tasks/);
    api.addTask("ppn", { planId: plan.id, title: "Bare", acceptance: [] });
    expect(() => api.setPlanStatus("ppn", plan.id, "approved")).toThrow(/no acceptance criteria/);
  });
});

describe("rails", () => {
  it("does nothing at all unless both the env flag and config are on", async () => {
    const off = setup({});
    approvedPlanWithTasks(off.api, ["A"]);
    expect((await off.tick()).gate).toBe("disabled");
    expect(off.launcher.started).toHaveLength(0);

    const configOff = setup();
    configOff.api.setEnabled(false);
    approvedPlanWithTasks(configOff.api, ["A"]);
    expect((await configOff.tick()).gate).toBe("disabled");
    expect(configOff.launcher.started).toHaveLength(0);
  });

  it("OFF stops new starts but still records running workers' results", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["A", "B"]);
    await tick();
    api.turnOff("operator");
    launcher.finish(1, { kind: "done", summary: "ok" });
    const report = await tick();
    expect(report.gate).toBe("killed");
    expect(report.projects[0].polled).toEqual([{ taskId: expect.any(String), outcome: "done" }]);
    expect(launcher.started).toHaveLength(1);
    api.turnOn();
    await tick();
    expect(launcher.started).toHaveLength(2);
  });

  it("honours the per-project concurrency and daily caps, and pause", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["A", "B", "C"]);
    api.updateSettings("ppn", { maxConcurrent: 1, maxStartsPerDay: 2 });
    await tick();
    expect((await tick()).projects[0].skipped).toMatch(/1 of 1 workers running/);
    launcher.finish(1, { kind: "done", summary: "ok" });
    await tick();
    launcher.finish(2, { kind: "done", summary: "ok" });
    expect((await tick()).projects[0].skipped).toMatch(/daily cap/);
    api.updateSettings("ppn", { maxStartsPerDay: 10, paused: true });
    expect((await tick()).projects[0].skipped).toBe("project is paused");
  });

  it("keeps a per-project review skill, checked, defaulting to auto", () => {
    const { api } = setup();
    expect(api.getProject("ppn").settings.reviewSkill).toBeUndefined();
    expect(api.updateSettings("ppn", { reviewSkill: " code-review " }).reviewSkill).toBe("code-review");
    expect(api.updateSettings("ppn", { reviewSkill: "docs/review.md" }).reviewSkill).toBe("docs/review.md");
    expect(() => api.updateSettings("ppn", { reviewSkill: "../outside.md" })).toThrow(/reviewSkill must be/);
    expect(api.getProject("ppn").settings.reviewSkill).toBe("docs/review.md");
  });

  it("refuses to start when the spend guard refuses", async () => {
    const { api, launcher } = setup();
    approvedPlanWithTasks(api, ["A"]);
    const report = await api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: false, reason: "could spend money" }) });
    expect(report.projects[0].skipped).toBe("could spend money");
    expect(launcher.started).toHaveLength(0);
  });
});

describe("the loop", () => {
  it("runs tasks in order, respects dependencies, raises a done card per task and closes the plan", async () => {
    const { api, launcher, tick } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const first = api.addTask("ppn", { planId: plan.id, title: "First", acceptance: ["a"] });
    api.addTask("ppn", { planId: plan.id, title: "Second", acceptance: ["b"], persona: "quinn", dependsOn: [first.id] });
    api.updateSettings("ppn", { maxConcurrent: 2 });
    api.setPlanStatus("ppn", plan.id, "approved");

    await tick();
    expect(launcher.started.map((request) => request.task.title)).toEqual(["First"]);
    launcher.finish(1, { kind: "done", summary: "built", links: ["https://github.com/x/pull/1"] });
    const second = await tick();
    expect(second.batch?.headline).toBe("Arcadia: 1 done");
    expect(launcher.started[1].task.title).toBe("Second");
    expect(launcher.started[1].brief).toContain("You are Quinn, the Verifier");
    launcher.finish(2, { kind: "done", summary: "verified" });
    await tick();
    const project = api.getProject("ppn");
    expect(project.tasks.map((task) => task.status)).toEqual(["done", "done"]);
    expect(project.plans[0].status).toBe("done");
    expect(project.tasks[0].attempts[0]).toMatchObject({ outcome: "done", summary: "built", links: ["https://github.com/x/pull/1"], workerId: "w1" });
  });

  it("asks a needs-you question once, feeds the answer to the next worker, and never re-asks it", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["Pick a PDF library"]);
    await tick();
    const ask: WorkerOutcome = {
      kind: "needs-you", summary: "two good options", question: "Which PDF library?", questionKey: "pdf-library",
      options: [{ id: "a", label: "pdfkit", consequence: "smaller" }, { id: "b", label: "puppeteer", consequence: "prettier" }], recommended: "a"
    };
    launcher.finish(1, ask);
    const report = await tick();
    expect(report.batch?.headline).toBe("Arcadia: 1 needs you");
    const [card] = api.listCards({ open: true });
    expect(card).toMatchObject({ title: "Which PDF library?", recommended: "a" });
    expect(api.getProject("ppn").tasks[0]).toMatchObject({ status: "needs-you", openCardId: card.id });
    expect(api.status().projects[0].openCards).toBe(1);

    api.answerCard(card.id, { optionId: "b", note: "match the site" });
    expect(api.getProject("ppn").tasks[0].status).toBe("ready");
    await tick();
    expect(launcher.started[1].brief).toContain('Operator answered "Which PDF library?": puppeteer. Note: match the site');

    // The next worker asks the same question: the stored answer is reused, no new card.
    launcher.finish(2, ask);
    const again = await tick();
    expect(api.listCards({ open: true })).toHaveLength(0);
    expect(again.batch).toBeNull();
    expect(launcher.started).toHaveLength(3);
  });

  // 2026-12-18 status check. Exercise both live polling and records left by an older loop.
  describe.each([
    { slug: "number-trek", id: "task_86cff727de", summary: "Worker exited with code 1 and no outcome line.", cause: undefined },
    { slug: "arcadia", id: "task_827214a431", summary: "The sandbox blocked the command.", cause: "blocked" as const }
  ])("$slug $id", ({ slug, id, summary, cause }) => {
    it.each(["running", "ready", "failed", "needs-you"] as const)("raises one card from %s across ticks and restart", async (status) => {
      const { api, state, launcher, tick } = setup();
      api.registerProject({ slug, title: slug, repoPath: tempDir() });
      const { plan } = api.addQuickTask(slug, "Check the build");
      api.store.updateProject(slug, (project) => { project.tasks[0].id = id; });
      api.setPlanStatus(slug, plan.id, "approved");
      await tick();
      const task = () => api.getProject(slug).tasks[0];
      const attempt = task().attempts[0];
      if (status === "running") {
        launcher.finish(1, { kind: "failed", summary, cause, retryable: true });
      } else {
        api.store.updateProject(slug, (project) => {
          const target = project.tasks[0];
          target.status = status;
          Object.assign(target.attempts[0], { outcome: "failed", endedAt: attempt.startedAt, summary, cause });
        });
      }

      await tick();
      const [card] = api.listCards({ open: true });
      expect(card).toMatchObject({ project: slug, taskId: id, kind: "failed", questionKey: `task:${id}:failed:${attempt.id}` });
      expect(card.body).toContain(summary);
      expect(card.options.map((o) => o.label)).toEqual(expect.arrayContaining(["Try again", "Skip it"]));
      expect(task()).toMatchObject({ status: "needs-you", openCardId: card.id });
      await tick();
      const restarted = new LoopApi(state, ON);
      await restarted.tick({ launcher, provider: "claude", spendCheck: clear });
      expect(restarted.listCards()).toEqual([card]);
      expect(launcher.started).toHaveLength(1);
      restarted.answerCard(card.id, { optionId: "skip" });
      await tick();
      expect(task().status).toBe("skipped");
      expect(api.listCards()).toHaveLength(1);
    });
  });

  it("reuses the saved card if the loop restarts before the task write", async () => {
    const { api, state, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["Build"]);
    await tick();
    const running = api.getProject("ppn").tasks[0];
    launcher.finish(1, { kind: "failed", summary: "No outcome line." });
    await tick();
    const [card] = api.listCards({ open: true });
    api.store.updateProject("ppn", (project) => { project.tasks[0] = running; });
    const restarted = new LoopApi(state, ON);
    await restarted.pollWorkers({ launcher, provider: "claude", spendCheck: clear });
    expect(restarted.listCards()).toEqual([card]);
    expect(restarted.getProject("ppn").tasks[0]).toMatchObject({ status: "needs-you", openCardId: card.id });
  });

  it("respects a reset to ready before an old failure can be backfilled", async () => {
    const { api, launcher, tick } = setup();
    const { tasks: [task] } = approvedPlanWithTasks(api, ["Build"]);
    await tick();
    launcher.finish(1, { kind: "failed", summary: "Build failed." });
    await tick();
    api.store.updateCards((file) => { file.cards = []; });
    await api.resetTask("ppn", task.id, "ready");
    await tick();
    expect(launcher.started).toHaveLength(2);
    expect(api.listCards()).toHaveLength(0);
  });

  it("waits for Try again before retrying and lets Skip settle the plan on a later failure", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["Flaky"]);
    api.updateSettings("ppn", { maxAttempts: 2 });
    await tick();
    launcher.finish(1, { kind: "failed", summary: "tests red" });
    const report = await tick();
    expect(launcher.started).toHaveLength(1);
    expect(report.batch?.headline).toBe("Arcadia: 1 failed");
    const [card] = api.listCards({ open: true });
    expect(card.options.map((option) => option.id)).toEqual(["retry", "skip"]);

    api.answerCard(card.id, { optionId: "retry" });
    await tick();
    expect(launcher.started).toHaveLength(2);
    expect(launcher.started[1].brief).toContain("ended failed: tests red");
    launcher.finish(2, { kind: "failed", summary: "nope", retryable: false });
    await tick();
    const [second] = api.listCards({ open: true });
    expect(second.id).not.toBe(card.id);
    expect(second.recommended).toBe("skip");
    api.answerCard(second.id, { optionId: "skip" });
    const project = api.getProject("ppn");
    expect(project.tasks[0].status).toBe("skipped");
    expect(project.plans[0].status).toBe("done");
  });

  it("records a launcher that cannot start as a failed attempt, not a stuck task", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["A"]);
    launcher.failStart = true;
    const report = await tick();
    expect(report.projects[0].skipped).toBe("worker failed to start");
    const task = api.getProject("ppn").tasks[0];
    expect(task.status).toBe("needs-you");
    expect(api.listCards({ open: true })).toMatchObject([{ id: task.openCardId, kind: "failed" }]);
    expect(task.attempts[0]).toMatchObject({ outcome: "failed", summary: "The worker did not start: no agent" });
  });

  it("only picks tasks from approved plans, by plan priority", async () => {
    const { api, launcher, tick } = setup();
    api.addQuickTask("ppn", "Draft-only task");
    const low = api.addPlan("ppn", { title: "Low", outcome: "o", priority: 50 });
    api.addTask("ppn", { planId: low.id, title: "Low task", acceptance: ["x"] });
    api.setPlanStatus("ppn", low.id, "approved");
    const high = api.addPlan("ppn", { title: "High", outcome: "o", priority: 10 });
    api.addTask("ppn", { planId: high.id, title: "High task", acceptance: ["x"] });
    api.setPlanStatus("ppn", high.id, "approved");
    await tick();
    expect(launcher.started.map((request) => request.task.title)).toEqual(["High task"]);
  });
});

describe("briefs and memory", () => {
  it("includes the persona stance, criteria and the project's docs/INDEX.md", () => {
    const { api, repo } = setup();
    const created = api.ensureMemoryIndex("ppn");
    expect(created.created).toBe(true);
    writeFileSync(path.join(repo, "docs/INDEX.md"), "# PPN memory\n- billing.md: how invoices work\n");
    expect(api.ensureMemoryIndex("ppn").created).toBe(false);
    const { plan, tasks } = approvedPlanWithTasks(api, ["Export"]);
    const brief = buildPersonaBrief({ project: api.getProject("ppn"), plan, task: tasks[0], attemptId: "att_1" });
    expect(brief).toContain("You are Ellis, the Engineer");
    expect(brief).toContain("1. Export works");
    expect(brief).toContain("billing.md: how invoices work");
    expect(brief).toContain("Never merge or message anyone. Deploy or publish only when this task's criteria call for it");
  });

  it("tells read-only personas not to push", () => {
    const { api } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const task = api.addTask("ppn", { planId: plan.id, title: "Critique", acceptance: ["x"], persona: "nadia" });
    expect(buildPersonaBrief({ project: api.getProject("ppn"), plan, task, attemptId: "a", memoryIndex: null })).toContain("Do not change code or push.");
  });
});

describe("worker outcome parsing", () => {
  it("takes the last valid outcome line and ignores noise", () => {
    const output = 'thinking...\n{"kind":"done","summary":"old"}\n{not json}\n{"kind":"done","summary":"final","links":["u"]}\n';
    expect(parseWorkerOutcome(output)).toEqual({ kind: "done", summary: "final", links: ["u"] });
    expect(parseWorkerOutcome("no json here")).toBeNull();
    expect(parseWorkerOutcome('{"kind":"needs-you","summary":"s","question":"q","questionKey":"k","options":[{"id":"a","label":"A"}]}')).toBeNull();
  });
});

describe("store", () => {
  it("keeps state in plain JSON files a person can read", () => {
    const { api, state } = setup();
    api.addQuickTask("ppn", "Hello");
    const file = JSON.parse(readFileSync(path.join(state, "projects", "ppn.json"), "utf8"));
    expect(file.schema).toBe("arcadia-loop-v1");
    expect(file.tasks[0].title).toBe("Hello");
    mkdirSync(path.join(state, "projects"), { recursive: true });
    expect(() => api.registerProject({ slug: "Bad Slug", title: "x", repoPath: "/tmp" })).toThrow(/Invalid project slug/);
  });
});

describe("review fixes", () => {
  it("fails a worker that runs past maxRunMinutes, so the project is not blocked forever", async () => {
    const { api, launcher, tick, advance } = setup();
    approvedPlanWithTasks(api, ["Slow", "Next"]);
    api.updateSettings("ppn", { maxRunMinutes: 30 });
    await tick();
    for (const step of [10, 10, 11]) {
      advance(step);
      await tick();
    }
    const [slow] = api.getProject("ppn").tasks;
    expect(slow.attempts[0]).toMatchObject({ outcome: "failed", summary: "The worker ran past 30 minutes and was stopped." });
    expect(launcher.stopped).toEqual(["w1"]);
    expect(launcher.started).toHaveLength(2);
  });

  it("keeps a past-deadline worker running, and starts nothing beside it, when it cannot be stopped", async () => {
    const { api, launcher, tick, advance } = setup();
    approvedPlanWithTasks(api, ["Slow", "Next"]);
    api.updateSettings("ppn", { maxRunMinutes: 30 });
    launcher.stoppable = false;
    await tick();
    advance(10);
    await tick();
    advance(10);
    await tick();
    advance(11);
    const report = await tick();
    expect(report.projects[0].skipped).toMatch(/could not be stopped|workers running/);
    expect(report.projects[0].polled[0].outcome).toBe("running");
    expect(report.projects[0].skipped).toMatch(/1 of 1 workers running/);
    expect(api.getProject("ppn").tasks[0].status).toBe("running");
    expect(launcher.started).toHaveLength(1);
  });

  it("rejects a cap below 1", () => {
    const { api } = setup();
    expect(() => api.updateSettings("ppn", { maxRunMinutes: 0 })).toThrow(/at least 1/);
  });

  it("lets the operator reset a running task only once its worker is stopped", async () => {
    const { api, tick, launcher } = setup();
    const { tasks } = approvedPlanWithTasks(api, ["Stuck"]);
    await tick();
    await expect(api.resetTask("ppn", tasks[0].id, "ready")).rejects.toThrow(/could not be stopped/);
    launcher.stoppable = false;
    await expect(api.resetTask("ppn", tasks[0].id, "ready", launcher)).rejects.toThrow(/could not be stopped/);
    expect(api.getProject("ppn").tasks[0].status).toBe("running");
    launcher.stoppable = true;
    const reset = await api.resetTask("ppn", tasks[0].id, "skipped", launcher);
    expect(launcher.stopped).toEqual(["w1"]);
    expect(reset.status).toBe("skipped");
    expect(reset.attempts[0].summary).toBe("Cancelled by the operator.");
    expect(api.getProject("ppn").plans[0].status).toBe("done");
  });

  it("refuses a provider the spend guard does not cover", async () => {
    const { api, launcher } = setup();
    approvedPlanWithTasks(api, ["A"]);
    const report = await api.tick({ launcher, provider: "foo" });
    expect(report.projects[0].skipped).toMatch(/Unknown provider "foo"/);
    expect(launcher.started).toHaveLength(0);
  });

  const ask = (key: string): WorkerOutcome => ({
    kind: "needs-you", summary: "s", question: `Question ${key}?`, questionKey: key,
    options: [{ id: "a", label: "Alpha", consequence: "x" }, { id: "b", label: "Beta", consequence: "y" }]
  });

  it("gives another task's stored answer to a task that asks the same question", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["First", "Second"]);
    api.updateSettings("ppn", { maxConcurrent: 2 });
    await tick();
    launcher.finish(1, ask("colour"));
    await tick();
    api.answerCard(api.listCards({ open: true })[0].id, { optionId: "b" });
    launcher.finish(2, ask("colour"));
    await tick();
    await tick();
    const second = launcher.started.find((request, index) => index > 1 && request.task.title === "Second");
    expect(second?.brief).toContain('Operator answered "Question colour?": Beta.');
  });

  it("frees every task waiting on a shared open card when it is answered", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["First", "Second"]);
    api.updateSettings("ppn", { maxConcurrent: 2 });
    await tick();
    await tick();
    launcher.finish(1, ask("size"));
    launcher.finish(2, ask("size"));
    await tick();
    const open = api.listCards({ open: true });
    expect(open).toHaveLength(1);
    api.answerCard(open[0].id, { optionId: "a" });
    expect(api.getProject("ppn").tasks.map((task) => task.status)).toEqual(["ready", "ready"]);
  });

  it("raises a failed card, not a dead end, when a worker keeps asking an answered question", async () => {
    const { api, launcher, tick } = setup();
    approvedPlanWithTasks(api, ["Loop"]);
    api.updateSettings("ppn", { maxAttempts: 1 });
    await tick();
    launcher.finish(1, ask("same"));
    await tick();
    api.answerCard(api.listCards({ open: true })[0].id, { optionId: "a" });
    for (let index = 2; index <= 3; index += 1) {
      await tick();
      launcher.finish(index, ask("same"));
    }
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card.kind).toBe("failed");
    expect(card.recommended).toBe("skip");
    expect(api.getProject("ppn").tasks[0].status).toBe("needs-you");
  });

  it("runs one tick at a time", async () => {
    const { api, launcher, state } = setup();
    approvedPlanWithTasks(api, ["A"]);
    writeFileSync(path.join(state, "tick.lock"), "1 now\n");
    const report = await api.tick({ launcher, provider: "claude", spendCheck: clear });
    expect(report.reason).toBe("Another tick is still running.");
    expect(launcher.started).toHaveLength(0);
  });

  it("waits for the app's worker watch to let go of the lock, then starts the ready work", async () => {
    const { api, launcher, state } = setup();
    approvedPlanWithTasks(api, ["A"]);
    const lock = path.join(state, "tick.lock");
    writeFileSync(lock, "1 now\n");
    setTimeout(() => rmSync(lock), 400);
    const report = await api.tick({ launcher, provider: "claude", spendCheck: clear, tickLockWaitMs: 5_000 });
    expect(report.reason).toBeNull();
    expect(launcher.started).toHaveLength(1);
    expect(existsSync(lock)).toBe(false);
  });

  it("starts nothing when the timer was stopped while the tick waited", async () => {
    const { api, launcher, state } = setup();
    approvedPlanWithTasks(api, ["A"]);
    const lock = path.join(state, "tick.lock");
    writeFileSync(lock, "1 now\n");
    const stopped = new AbortController();
    setTimeout(() => { stopped.abort(); rmSync(lock); }, 400);
    await api.tick({ launcher, provider: "claude", spendCheck: clear, tickLockWaitMs: 5_000, tickSignal: stopped.signal });
    expect(launcher.started).toHaveLength(0);
    expect(existsSync(lock)).toBe(false);
  });

  it("lets go of the lock when the settings can't be read after the wait", async () => {
    const { api, launcher, state } = setup();
    approvedPlanWithTasks(api, ["A"]);
    const lock = path.join(state, "tick.lock");
    writeFileSync(lock, "1 now\n");
    setTimeout(() => { writeFileSync(path.join(state, "config.json"), "{"); rmSync(lock); }, 400);
    await expect(api.tick({ launcher, provider: "claude", spendCheck: clear, tickLockWaitMs: 5_000 })).rejects.toThrow();
    expect(launcher.started).toHaveLength(0);
    expect(existsSync(lock)).toBe(false);
  });

  it("starts nothing when the loop was turned off while the tick waited", async () => {
    const { api, launcher, state } = setup();
    approvedPlanWithTasks(api, ["A"]);
    const lock = path.join(state, "tick.lock");
    writeFileSync(lock, "1 now\n");
    setTimeout(() => { api.setEnabled(false); rmSync(lock); }, 400);
    const report = await api.tick({ launcher, provider: "claude", spendCheck: clear, tickLockWaitMs: 5_000 });
    expect(report.gate).toBe("disabled");
    expect(launcher.started).toHaveLength(0);
    expect(existsSync(lock)).toBe(false);
  });
});

describe("loop dry run", () => {
  it("reports picks, personas and cards without touching the real state or starting anything", async () => {
    const { dryRunLoop } = await import("../src/loop/dryRun.js");
    const state = tempDir();
    const repo = tempDir();
    const api = new LoopApi(state, {}, () => new Date("2026-12-10T12:00:00Z"));
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: repo });
    const first = api.addQuickTask("arcadia", "Core: Pin a helper -- test passes @ellis");
    api.addQuickTask("arcadia", "Core: Review it -- findings listed @nadia");
    api.setPlanStatus("arcadia", first.plan.id, "approved");
    const before = readFileSync(path.join(state, "projects", "arcadia.json"), "utf8");
    const filesBefore = readdirSync(state, { recursive: true }).map(String).sort();

    const report = await dryRunLoop({
      stateDir: state, ticks: 4, env: {}, now: new Date("2026-12-10T12:00:00Z"),
      spendCheck: () => ({ ok: false, reason: "spend unknown" })
    });

    expect(report.realGate.state).toBe("disabled");
    expect(report.realSpend.ok).toBe(false);
    expect(report.switchesAllowStarts).toBe(false);
    expect(report.starts.map((start) => start.persona)).toEqual(["ellis", "nadia"]);
    expect(report.starts[0]?.brief).toContain("Pin a helper");
    expect(report.cards.filter((card) => card.kind === "done")).toHaveLength(2);
    expect(readFileSync(path.join(state, "projects", "arcadia.json"), "utf8")).toBe(before);
    expect(api.store.readConfig().enabled).toBe(false);
    expect(readdirSync(state, { recursive: true }).map(String).sort()).toEqual(filesBefore);
  });

  it("keeps a really running worker running and starts nothing beside it", async () => {
    const { dryRunLoop } = await import("../src/loop/dryRun.js");
    const { state, api, tick, launcher } = setup();
    const added = api.addQuickTask("ppn", "Core: First -- passes");
    api.addQuickTask("ppn", "Core: Second -- passes");
    api.setPlanStatus("ppn", added.plan.id, "approved");
    await tick();
    expect(launcher.started).toHaveLength(1);

    const report = await dryRunLoop({ stateDir: state, ticks: 8, tickMinutes: 30, env: {}, now: new Date("2026-12-10T12:05:00Z"), spendCheck: clear });
    expect(report.inFlight.map((task) => task.task)).toEqual(["First"]);
    expect(report.starts).toHaveLength(0);
    expect(report.cards).toHaveLength(0);
    expect(report.ticks.at(-1)?.projects[0]?.polled[0]).toMatch(/: running$/);
  });

  it("copies a symlinked projects folder instead of writing through it", async () => {
    const { dryRunLoop } = await import("../src/loop/dryRun.js");
    const real = tempDir();
    const api = new LoopApi(real, {}, () => new Date("2026-12-10T12:00:00Z"));
    api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: tempDir() });
    const added = api.addQuickTask("arcadia", "Core: Pin -- passes");
    api.setPlanStatus("arcadia", added.plan.id, "approved");
    const linked = tempDir();
    symlinkSync(path.join(real, "projects"), path.join(linked, "projects"));
    const before = readFileSync(path.join(real, "projects", "arcadia.json"), "utf8");

    const report = await dryRunLoop({ stateDir: linked, ticks: 2, env: {}, spendCheck: clear });
    expect(report.starts).toHaveLength(1);
    expect(readFileSync(path.join(real, "projects", "arcadia.json"), "utf8")).toBe(before);
  });

  it("resolves a copied pending merge through the injected merge check, and keeps an open one blocking", async () => {
    const { dryRunLoop } = await import("../src/loop/dryRun.js");
    const state = tempDir();
    const api = new LoopApi(state, {}, () => new Date("2026-12-10T12:00:00Z"));
    api.registerProject({ slug: "ppn", title: "PPN", repoPath: tempDir() });
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const first = api.addTask("ppn", { planId: plan.id, title: "Build A", acceptance: ["a"] });
    api.addTask("ppn", { planId: plan.id, title: "Build B", acceptance: ["b"], dependsOn: [first.id] });
    api.setPlanStatus("ppn", plan.id, "approved");
    const pr = "https://github.com/acme/ppn/pull/7";
    api.store.updateProject("ppn", (project) => {
      const task = project.tasks.find((item) => item.id === first.id)!;
      task.status = "done";
      task.pendingMerges = [pr];
    });

    const open = await dryRunLoop({ stateDir: state, ticks: 1, env: {}, spendCheck: clear, mergeCheck: async () => "open" });
    expect(open.starts).toHaveLength(0);
    const merged = await dryRunLoop({ stateDir: state, ticks: 1, env: {}, spendCheck: clear, mergeCheck: async () => "merged" });
    expect(merged.starts.map((start) => start.task)).toEqual(["Build B"]);
    expect(api.getProject("ppn").tasks.find((item) => item.id === first.id)?.pendingMerges).toEqual([pr]);
  });

  it("refuses ticks or minutes that are not usable numbers", async () => {
    const { dryRunLoop } = await import("../src/loop/dryRun.js");
    await expect(dryRunLoop({ stateDir: tempDir(), ticks: Number.NaN, env: {}, spendCheck: clear })).rejects.toThrow(/ticks/);
    await expect(dryRunLoop({ stateDir: tempDir(), tickMinutes: -5, env: {}, spendCheck: clear })).rejects.toThrow(/tickMinutes/);
  });
});
