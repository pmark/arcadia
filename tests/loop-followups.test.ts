import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { buildPersonaBrief, inferPersona } from "../src/loop/personas.js";
import { localDay } from "../src/loop/rails.js";
import { pullRequestLinks, type MergeState } from "../src/loop/tick.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-loop2-"));
  temporary.push(dir);
  return dir;
}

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
  async stop(): Promise<boolean> {
    return true;
  }
  finish(index: number, outcome: WorkerOutcome): void {
    this.results.set(`w${index}`, outcome);
  }
}

function setup(start = "2026-12-10T12:00:00Z") {
  const state = tempDir();
  const repo = tempDir();
  // The project's own repository, as its checkout's origin names it.
  mkdirSync(path.join(repo, ".git"));
  writeFileSync(path.join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/ppn.git\n');
  let now = new Date(start);
  const api = new LoopApi(state, { ARCADIA_LOOP: "1", ARCADIA_RECOVERY: "0" }, () => now);
  api.registerProject({ slug: "ppn", title: "PPN", repoPath: repo, settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 0, pings: { questions: true, done: true } });
  const launcher = new FakeLauncher();
  const merges = new Map<string, MergeState>();
  // A PR's head branch, when a test names one: asked about another branch, the check reads "unknown", as GitHub's does.
  const heads = new Map<string, string>();
  const mergeCheck = async (url: string, options?: { headPrefix?: string }): Promise<MergeState> =>
    options?.headPrefix !== undefined && !(heads.get(url) ?? "").startsWith(options.headPrefix) ? "unknown" : merges.get(url) ?? "open";
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true }), mergeCheck });
  const advance = (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); };
  return { api, launcher, tick, advance, merges, heads, repo, state };
}

describe("persona routing", () => {
  it("routes a task to the persona its work calls for when none is named", () => {
    expect(inferPersona("Investigate why invoices duplicate")).toBe("mira");
    expect(inferPersona("Critique the billing plan")).toBe("nadia");
    expect(inferPersona("Review the PR for the export change")).toBe("sage");
    expect(inferPersona("Verify the checkout flow on iPhone")).toBe("quinn");
    expect(inferPersona("Design the onboarding layout")).toBe("iris");
    expect(inferPersona("Write the README for setup")).toBe("clara");
    expect(inferPersona("Break this down into tasks")).toBe("rowan");
    expect(inferPersona("Add CSV export to invoices")).toBe("ellis");
    expect(inferPersona("Invoices", ["Root cause is named with evidence"])).toBe("mira");
  });

  it("uses the inferred persona for one-line tasks without @persona, and the named one when given", () => {
    const { api } = setup();
    expect(api.addQuickTask("ppn", "Design the pricing page").task.persona).toBe("iris");
    expect(api.addQuickTask("ppn", "Design the pricing page @ellis").task.persona).toBe("ellis");
  });
});

describe("done means merged", () => {
  it("holds dependents until the worker's pull request merges", async () => {
    const { api, launcher, tick, merges } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const first = api.addTask("ppn", { planId: plan.id, title: "Build A", acceptance: ["a"] });
    api.addTask("ppn", { planId: plan.id, title: "Build B", acceptance: ["b"], dependsOn: [first.id] });
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    const pr = "https://github.com/acme/ppn/pull/7";
    launcher.finish(1, { kind: "done", summary: "opened", links: [pr, "https://example.com/log"] });
    const report = await tick();
    expect(api.listCards()[0].title).toBe("Ready to merge: Build A");
    expect(report.batch?.headline).toBe("Arcadia: 1 done");
    expect(api.getProject("ppn").tasks[0].pendingMerges).toEqual([pr]);
    expect(launcher.started).toHaveLength(1);

    merges.set(pr, "merged");
    await tick();
    expect(api.getProject("ppn").tasks[0].pendingMerges).toEqual([]);
    expect(launcher.started.map((request) => request.task.title)).toEqual(["Build A", "Build B"]);
  });

  it("puts a task closed without merging back in front of the operator", async () => {
    const { api, launcher, tick, merges } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    api.addTask("ppn", { planId: plan.id, title: "Build A", acceptance: ["a"] });
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    const pr = "https://github.com/acme/ppn/pull/8";
    launcher.finish(1, { kind: "done", summary: "opened", links: [pr] });
    await tick();
    merges.set(pr, "closed");
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card.title).toBe("Closed without merging: Build A");
    expect(api.getProject("ppn").tasks[0].status).toBe("needs-you");
    expect(api.getProject("ppn").plans[0].status).toBe("approved");
    api.answerCard(card.id, { optionId: "retry" });
    expect(api.getProject("ppn").tasks[0].status).toBe("ready");
  });

  it("files a failed task's card once the pull request it was stuck on merges", async () => {
    const { api, launcher, tick, merges, heads } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const first = api.addTask("ppn", { planId: plan.id, title: "Build A", acceptance: ["a"] });
    api.addTask("ppn", { planId: plan.id, title: "Build B", acceptance: ["b"], dependsOn: [first.id] });
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    const pr = "https://github.com/acme/ppn/pull/9";
    heads.set(pr, `loop/${first.id}-att_1`);
    launcher.finish(1, { kind: "failed", cause: "blocked", summary: "Opened draft PR #9; phone check refused.", links: [pr] });
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card.kind).toBe("failed");
    expect(api.getProject("ppn").tasks[0].status).toBe("needs-you");

    // Still open: nothing changes.
    await tick();
    expect(api.listCards({ open: true }).map((item) => item.id)).toEqual([card.id]);

    merges.set(pr, "merged");
    await tick();
    expect(api.listCards({ open: true })).toEqual([]);
    const filed = api.listCards().find((item) => item.id === card.id)!;
    expect(filed.answer?.by).toBe("arcadia");
    expect(filed.answer?.note).toContain("merged");
    const task = api.getProject("ppn").tasks[0];
    expect(task.status).toBe("done");
    expect(task.openCardId).toBeNull();
    expect(task.mergedAt).not.toBeNull();
    await tick();
    expect(launcher.started.map((request) => request.task.title)).toEqual(["Build A", "Build B"]);
  });

  it("never closes a card for a pull request the task didn't open, on another repository, or for a failure that wasn't blocked", async () => {
    const { api, launcher, tick, merges, heads } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    for (const title of ["Cites", "Elsewhere", "Code"]) api.addTask("ppn", { planId: plan.id, title, acceptance: ["a"] });
    api.updateSettings("ppn", { maxConcurrent: 3 });
    api.setPlanStatus("ppn", plan.id, "approved");
    for (let i = 0; i < 3; i += 1) await tick();
    const [cites, elsewhere, code] = api.getProject("ppn").tasks;
    const cited = "https://github.com/acme/ppn/pull/1";
    heads.set(cited, "loop/task_someone_else-att_1");
    const other = "https://github.com/other/repo/pull/2";
    heads.set(other, `loop/${elsewhere.id}-att_1`);
    const own = "https://github.com/acme/ppn/pull/3";
    heads.set(own, `loop/${code.id}-att_1`);
    for (const url of [cited, other, own]) merges.set(url, "merged");
    launcher.finish(1, { kind: "failed", cause: "blocked", summary: "stuck; see the earlier PR", links: [cited] });
    launcher.finish(2, { kind: "failed", cause: "blocked", summary: "stuck", links: [other] });
    launcher.finish(3, { kind: "failed", cause: "code", summary: "tests fail", links: [own] });
    await tick();
    await tick();
    expect(api.listCards({ open: true })).toHaveLength(3);
    expect(api.getProject("ppn").tasks.filter((task) => [cites.id, elsewhere.id, code.id].includes(task.id)).map((task) => task.status)).toEqual(["needs-you", "needs-you", "needs-you"]);
  });

  it("keeps the operator's answer when he answers while GitHub is being asked", async () => {
    const state = tempDir();
    const repo = tempDir();
    mkdirSync(path.join(repo, ".git"));
    writeFileSync(path.join(repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/ppn.git\n');
    const api = new LoopApi(state, { ARCADIA_LOOP: "1", ARCADIA_RECOVERY: "0" }, () => new Date("2026-12-10T12:00:00Z"));
    api.registerProject({ slug: "ppn", title: "PPN", repoPath: repo, settings: { maxStartsPerDay: 10 } });
    api.setEnabled(true);
    api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 0, pings: { questions: true, done: true } });
    const launcher = new FakeLauncher();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const task = api.addTask("ppn", { planId: plan.id, title: "Build A", acceptance: ["a"] });
    api.setPlanStatus("ppn", plan.id, "approved");
    const pr = "https://github.com/acme/ppn/pull/11";
    let answerDuringCheck = false;
    const mergeCheck = async (): Promise<MergeState> => {
      if (answerDuringCheck) {
        const [card] = api.listCards({ open: true });
        api.answerCard(card.id, { optionId: "skip" });
      }
      return "merged";
    };
    const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true }), mergeCheck });
    await tick();
    launcher.finish(1, { kind: "failed", cause: "blocked", summary: "stuck", links: [pr] });
    // The tick that records the failure checks its PR at once; the operator skips it in that moment.
    answerDuringCheck = true;
    await tick();
    const card = api.listCards().find((item) => item.taskId === task.id)!;
    expect(card.answer?.by).toBe("operator");
    expect(card.answer?.optionId).toBe("skip");
    expect(api.getProject("ppn").tasks[0].mergedAt ?? null).toBeNull();
  });

  it("leaves a failed card alone when its pull request closed unmerged or it linked none", async () => {
    const { api, launcher, tick, merges } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    api.addTask("ppn", { planId: plan.id, title: "Build A", acceptance: ["a"] });
    api.addTask("ppn", { planId: plan.id, title: "Build B", acceptance: ["b"] });
    api.updateSettings("ppn", { maxConcurrent: 2 });
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    await tick();
    const pr = "https://github.com/acme/ppn/pull/10";
    launcher.finish(1, { kind: "failed", cause: "blocked", summary: "stuck", links: [pr] });
    launcher.finish(2, { kind: "failed", cause: "code", summary: "tests fail", links: ["https://example.com/log"] });
    await tick();
    merges.set(pr, "closed");
    await tick();
    expect(api.listCards({ open: true })).toHaveLength(2);
    expect(api.getProject("ppn").tasks.map((task) => task.status)).toEqual(["needs-you", "needs-you"]);
  });

  it("recognises only GitHub pull request URLs", () => {
    expect(pullRequestLinks(["https://github.com/a/b/pull/1/", "https://github.com/a/b/issues/2", "https://github.com/a/b/pull/1"])).toEqual(["https://github.com/a/b/pull/1"]);
  });
});

describe("digest", () => {
  it("collects cards into one digest per window", async () => {
    const { api, launcher, tick, advance } = setup();
    api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 60 });
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    for (const title of ["One", "Two", "Three"]) api.addTask("ppn", { planId: plan.id, title, acceptance: ["x"] });
    api.updateSettings("ppn", { maxConcurrent: 3 });
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "done", summary: "ok" });
    expect((await tick()).batch?.headline).toBe("Arcadia: 1 done");
    launcher.finish(2, { kind: "done", summary: "ok" });
    expect((await tick()).batch).toBeNull();
    launcher.finish(3, { kind: "failed", summary: "no", retryable: false });
    advance(10);
    expect((await tick()).batch).toBeNull();
    advance(55);
    expect((await tick()).batch?.headline).toBe("Arcadia: 1 failed, 1 done");
  });

  it("sends a new question at once, without waiting for the window", async () => {
    const { api, tick, advance } = setup();
    api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 60 });
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    api.addTask("ppn", { planId: plan.id, title: "One", acceptance: ["x"] });
    api.setPlanStatus("ppn", plan.id, "approved");
    api.raiseCoordinatorCard("ppn", { question: "First?", body: "", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] });
    expect((await tick()).batch?.headline).toBe("Arcadia: 1 needs you");
    advance(5);
    api.raiseCoordinatorCard("ppn", { question: "Second?", body: "", options: [{ label: "A", consequence: "a" }, { label: "B", consequence: "b" }] });
    expect((await tick()).batch?.headline).toBe("Arcadia: 1 needs you");
    advance(5);
    expect((await tick()).batch).toBeNull();
  });
});

describe("daily cap in the operator's time zone", () => {
  it("counts days from Los Angeles midnight, not UTC", () => {
    // 06:30 UTC on the 10th is still the 9th in Los Angeles.
    expect(localDay(new Date("2026-12-10T06:30:00Z"))).toBe("2026-12-09");
    expect(localDay(new Date("2026-12-10T08:30:00Z"))).toBe("2026-12-10");
    expect(localDay(new Date("2026-12-10T06:30:00Z"), "UTC")).toBe("2026-12-10");
  });

  it("keeps the cap across UTC midnight and resets it at local midnight", async () => {
    const { api, launcher, tick, advance } = setup("2026-12-09T23:30:00Z");
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    for (const title of ["One", "Two"]) api.addTask("ppn", { planId: plan.id, title, acceptance: ["x"] });
    api.updateSettings("ppn", { maxStartsPerDay: 1 });
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "done", summary: "ok" });
    advance(60); // 00:30 UTC on the 10th, 4:30 PM on the 9th in Los Angeles
    expect((await tick()).projects[0].skipped).toMatch(/daily cap/);
    advance(8 * 60); // 08:30 UTC, 12:30 AM on the 10th in Los Angeles
    await tick();
    expect(launcher.started).toHaveLength(2);
  });
});

describe("loop worker brief", () => {
  it("tells the worker to skip session governance but keep the repo's other rules", () => {
    const { api } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const task = api.addTask("ppn", { planId: plan.id, title: "Add export", acceptance: ["x"] });
    const brief = buildPersonaBrief({ project: api.getProject("ppn"), plan, task, attemptId: "a", memoryIndex: null });
    expect(brief).toContain("## You are a loop worker");
    expect(brief).toContain("file or settle Agent Asks");
    expect(brief).toContain("commit identity");
    expect(brief).toContain("tasks that depend on yours wait until it merges");
  });
});

describe("governed plan import", () => {
  const PLAN = `---
arcadia: v1
type: plan
slug: billing-v1
status: draft
milestone: "Invoices go out on time"
actions:
  - id: schema
    title: Add the invoice schema.
    status: done
    responsibility: agent
    acceptance_criteria: [Schema exists]
    depends_on: []
  - id: export
    title: Add CSV export for invoices.
    status: open
    responsibility: agent
    acceptance_criteria:
      - CSV downloads
      - Totals match the ledger
    depends_on: [schema]
  - id: review-export
    title: Review the export change.
    status: open
    responsibility: agent
    role: code-reviewer
    acceptance_criteria: [Findings returned]
    depends_on: [export]
  - id: approve-pricing
    title: Approve pricing.
    status: open
    responsibility: operator
    acceptance_criteria: [Pricing approved]
    depends_on: []
  - id: launch
    title: Launch billing.
    status: open
    responsibility: agent
    acceptance_criteria: [Billing is live]
    depends_on: [approve-pricing]
---

# Billing v1
`;

  it("imports agent Actions as a draft plan with criteria, personas and dependencies", () => {
    const { api, repo } = setup();
    mkdirSync(path.join(repo, "docs/plans"), { recursive: true });
    writeFileSync(path.join(repo, "docs/plans/billing-v1.md"), PLAN);
    const report = api.importGovernedPlan("ppn", "docs/plans/billing-v1.md", { module: "Billing" });
    expect(report.created).toBe(true);
    expect(report.plan).toMatchObject({ title: "Invoices go out on time", status: "draft", moduleId: "billing", source: { kind: "governed-plan", slug: "billing-v1", path: "docs/plans/billing-v1.md" } });
    // The operator's Action comes in as their step, so the agent step after it is kept too.
    expect(report.skipped).toEqual([]);
    const tasks = api.getProject("ppn").tasks;
    const byId = Object.fromEntries(tasks.map((task) => [task.sourceId, task]));
    expect(byId.schema.status).toBe("done");
    expect(byId.export).toMatchObject({ status: "ready", persona: "ellis", acceptance: ["CSV downloads", "Totals match the ledger"], dependsOn: [byId.schema.id] });
    expect(byId["review-export"]).toMatchObject({ persona: "sage", dependsOn: [byId.export.id] });
    expect(byId["approve-pricing"]).toMatchObject({ owner: "operator", status: "ready", instructions: [{ text: "Approve pricing.", check: "Pricing approved" }] });
    expect(byId.launch).toMatchObject({ status: "ready", dependsOn: [byId["approve-pricing"].id] });
  });

  it("refreshes on re-import without duplicating or touching started work", () => {
    const { api, repo } = setup();
    mkdirSync(path.join(repo, "docs/plans"), { recursive: true });
    const file = path.join(repo, "docs/plans/billing-v1.md");
    writeFileSync(file, PLAN);
    api.importGovernedPlan("ppn", file);
    writeFileSync(file, PLAN.replace("Add CSV export for invoices.", "Add CSV and PDF export for invoices."));
    const again = api.importGovernedPlan("ppn", file);
    expect(again.created).toBe(false);
    expect(again.updated).toEqual(["export"]);
    expect(api.getProject("ppn").plans).toHaveLength(1);
    expect(api.getProject("ppn").tasks.filter((task) => task.sourceId === "export")[0].title).toBe("Add CSV and PDF export for invoices.");
  });


  it("sends a changed approved plan back to draft, so an import never queues unapproved work", () => {
    const { api, repo } = setup();
    const file = path.join(repo, "billing-v1.md");
    writeFileSync(file, PLAN);
    const first = api.importGovernedPlan("ppn", file);
    api.setPlanStatus("ppn", first.plan.id, "approved");
    expect(api.importGovernedPlan("ppn", file).returnedToDraft).toBe(false);
    expect(api.getProject("ppn").plans[0].status).toBe("approved");
    writeFileSync(file, PLAN.replace("  - id: approve-pricing", "  - id: extra\n    title: Add an extra step.\n    status: open\n    responsibility: agent\n    acceptance_criteria: [Extra done]\n    depends_on: []\n  - id: approve-pricing"));
    const again = api.importGovernedPlan("ppn", file);
    expect(again.added).toEqual(["extra"]);
    expect(again.returnedToDraft).toBe(true);
    expect(api.getProject("ppn").plans[0].status).toBe("draft");
  });

  it("makes a task whose Action became operator-owned the operator's step, and keeps an operator skip", async () => {
    const { api, repo } = setup();
    const file = path.join(repo, "billing-v1.md");
    writeFileSync(file, PLAN);
    api.importGovernedPlan("ppn", file);
    const reviewTask = api.getProject("ppn").tasks.find((task) => task.sourceId === "review-export");
    await api.resetTask("ppn", reviewTask?.id ?? "", "skipped");
    const edited = PLAN
      .replace("title: Add CSV export for invoices.\n    status: open\n    responsibility: agent", "title: Add CSV export for invoices.\n    status: open\n    responsibility: operator");
    writeFileSync(file, edited);
    const report = api.importGovernedPlan("ppn", file);
    const byId = Object.fromEntries(api.getProject("ppn").tasks.map((task) => [task.sourceId, task]));
    expect(byId.export).toMatchObject({ status: "ready", owner: "operator" });
    expect(byId["review-export"].status).toBe("skipped");
    expect(report.updated).toContain("export");
    expect(report.skipped).toEqual([]);
  });


  it("withdraws a running task whose Action was removed, so no retry re-queues it", async () => {
    const { api, repo, launcher, tick } = setup();
    const file = path.join(repo, "billing-v1.md");
    writeFileSync(file, PLAN);
    const first = api.importGovernedPlan("ppn", file);
    api.setPlanStatus("ppn", first.plan.id, "approved");
    await tick();
    expect(launcher.started[0].task.sourceId).toBe("export");
    const start = PLAN.indexOf("  - id: export");
    const end = PLAN.indexOf("  - id: review-export");
    writeFileSync(file, PLAN.slice(0, start) + PLAN.slice(end));
    const again = api.importGovernedPlan("ppn", file);
    expect(again.returnedToDraft).toBe(true);
    launcher.finish(1, { kind: "failed", summary: "flaky", retryable: true });
    await tick();
    const task = api.getProject("ppn").tasks.find((item) => item.sourceId === "export");
    expect(task).toMatchObject({ withdrawn: true, status: "skipped" });
    expect(launcher.started).toHaveLength(1);
  });

  it("keeps a finished task finished when the document defers it", () => {
    const { api, repo } = setup();
    const file = path.join(repo, "billing-v1.md");
    writeFileSync(file, PLAN);
    api.importGovernedPlan("ppn", file);
    writeFileSync(file, PLAN.replace("title: Add the invoice schema.\n    status: done", "title: Add the invoice schema.\n    status: deferred"));
    api.importGovernedPlan("ppn", file);
    expect(api.getProject("ppn").tasks.find((item) => item.sourceId === "schema")?.status).toBe("done");
  });

  it("refuses a complete plan", () => {
    const { api, repo } = setup();
    const file = path.join(repo, "done.md");
    writeFileSync(file, PLAN.replace("status: draft", "status: complete"));
    expect(() => api.importGovernedPlan("ppn", file)).toThrow(/is complete/);
  });
});

describe("skipping", () => {
  it("lets dependents of a skipped task go ahead and the plan finish", async () => {
    const { api, launcher, tick } = setup();
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    const first = api.addTask("ppn", { planId: plan.id, title: "Build A", acceptance: ["a"] });
    api.addTask("ppn", { planId: plan.id, title: "Build B", acceptance: ["b"], dependsOn: [first.id] });
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "failed", summary: "no", retryable: false });
    await tick();
    api.answerCard(api.listCards({ open: true })[0].id, { optionId: "skip" });
    await tick();
    expect(launcher.started.map((request) => request.task.title)).toEqual(["Build A", "Build B"]);
    launcher.finish(2, { kind: "done", summary: "ok" });
    await tick();
    expect(api.getProject("ppn").plans[0].status).toBe("done");
  });

  it("ignores pull request links with dot segments", () => {
    expect(pullRequestLinks(["https://github.com/../x/pull/1", "https://github.com/a/../pull/2"])).toEqual([]);
  });
});
