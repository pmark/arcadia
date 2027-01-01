import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { MOMENTUM_KEY } from "../src/loop/momentum.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-momentum-"));
  temporary.push(dir);
  return dir;
}

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    return { id: `w${this.started.length}` };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return null;
  }
}

function setup(env: NodeJS.ProcessEnv = { ARCADIA_LOOP: "1" }) {
  const api = new LoopApi(tempDir(), env, () => new Date("2026-12-14T03:00:00Z"));
  api.registerProject({ slug: "arc", title: "Arcadia", repoPath: tempDir(), settings: { maxConcurrent: 6, maxStartsPerDay: 80 } });
  api.setEnabled(true);
  const launcher = new FakeLauncher();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) });
  const draft = (title: string, module?: string) => {
    const plan = api.addPlan("arc", { title, outcome: "x", ...(module ? { module } : {}) });
    api.addTask("arc", { planId: plan.id, title: `${title} step`, acceptance: ["ok"] });
    return plan;
  };
  const momentumCards = () => api.listCards({ all: true }).filter((card) => card.questionKey.startsWith(MOMENTUM_KEY));
  return { api, launcher, tick, draft, momentumCards };
}

describe("done plans with stranded agent tasks", () => {
  it("refuses completion and names the ready and running agent tasks", () => {
    const { api, draft } = setup();
    const plan = draft("Unfinished");
    const ready = api.addTask("arc", { planId: plan.id, title: "Waiting to start", acceptance: ["ok"] });
    api.setPlanStatus("arc", plan.id, "approved");
    api.store.updateProject("arc", (project) => {
      project.tasks[0].status = "running";
    });
    const before = api.getProject("arc");
    expect(() => api.setPlanStatus("arc", plan.id, "done")).toThrow(/Unfinished step, Waiting to start/);
    expect(api.getProject("arc")).toEqual(before);
    api.store.updateProject("arc", (project) => {
      project.tasks[0].status = "done";
      project.tasks.find((task) => task.id === ready.id)!.status = "skipped";
    });
    expect(api.setPlanStatus("arc", plan.id, "done").status).toBe("done");
  });

  it("flags the December 18 done-plan case once and can reopen it from the card", async () => {
    const { api, draft, tick, launcher } = setup();
    api.updatePortfolioSettings({ pings: { questions: true } });
    draft("December 18 regression");
    const id = "plan_cfa9db4acd";
    // Recreate the reported legacy state without writing to the real project.
    api.store.updateProject("arc", (project) => {
      project.plans[0].id = id;
      project.plans[0].status = "done";
      project.tasks[0].planId = id;
    });
    const cards = () => api.listCards({ all: true }).filter((card) => card.questionKey === `stranded-plan:${id}`);

    const first = await tick();
    expect(cards()).toHaveLength(1);
    const [card] = cards();
    expect(card).toMatchObject({ kind: "needs-you", answer: null, body: "- December 18 regression step (ready)" });
    expect(first.batch?.cardIds).toContain(card.id);
    await tick();
    expect(cards().map((item) => item.id)).toEqual([card.id]);
    expect(launcher.started).toHaveLength(0);
    expect(api.getProject("arc").plans[0].status).toBe("done");
    api.answerCard(card.id, { optionId: "reopen" });
    expect(api.getProject("arc").plans[0].status).toBe("approved");
    await tick();
    expect(launcher.started.map((request) => request.plan.id)).toEqual([id]);
  });
});

describe("the momentum keeper", () => {
  it("asks once to start drafted plans when a Project runs dry, and the answer starts them in order", async () => {
    const { api, launcher, tick, draft, momentumCards } = setup();
    const a = draft("Voice first", "voice");
    const b = draft("Two screens", "screens");
    const report = await tick();
    expect(report.projects[0].skipped).toMatch(/asked you to start the drafted plans/);
    expect(launcher.started).toHaveLength(0);
    const [card] = momentumCards();
    expect(card).toMatchObject({ kind: "needs-you", recommended: "start-all", answer: null });
    expect(card.body).toContain("1. Voice first (1 step)");
    expect(card.body).toContain("2. Two screens (1 step)");
    // A second dry tick reuses the open card instead of asking again.
    await tick();
    expect(momentumCards()).toHaveLength(1);

    api.answerCard(card.id, { optionId: "start-all" });
    expect(api.getProject("arc").plans.map((plan) => plan.status)).toEqual(["approved", "approved"]);
    // One start per tick: the first plan's step, then the second's.
    await tick();
    await tick();
    expect(launcher.started.map((request) => request.plan.id)).toEqual([a.id, b.id]);
  });

  it("starts only the first plan when asked to", async () => {
    const { api, tick, draft, momentumCards } = setup();
    draft("First", "one");
    draft("Second", "two");
    await tick();
    api.answerCard(momentumCards()[0].id, { optionId: "start-first" });
    expect(api.getProject("arc").plans.map((plan) => [plan.title, plan.status])).toEqual([["First", "approved"], ["Second", "draft"]]);
  });

  it("remembers Not now for the same drafts, and asks again when the drafts change", async () => {
    const { api, tick, draft, momentumCards } = setup();
    draft("First");
    await tick();
    const [card] = momentumCards();
    expect(card.options.map((option) => option.id)).toEqual(["start-all", "later"]);
    api.answerCard(card.id, { optionId: "later" });
    await tick();
    expect(momentumCards()).toHaveLength(1);
    expect(api.getProject("arc").plans[0].status).toBe("draft");
    draft("Second");
    await tick();
    expect(momentumCards().filter((c) => c.answer === null)).toHaveLength(1);
  });

  it("closes its open card quietly once work resumes another way", async () => {
    const { api, tick, draft, momentumCards } = setup();
    const plan = draft("First");
    draft("Second");
    await tick();
    expect(momentumCards()[0].answer).toBeNull();
    api.setPlanStatus("arc", plan.id, "approved");
    await tick();
    const [old] = momentumCards();
    expect(old.answer).toMatchObject({ by: "arcadia", optionId: null });
    expect(api.getProject("arc").plans[1].status).toBe("draft");
  });

  it("asks again about the same drafts after a quiet close, when the Project runs dry again", async () => {
    const { api, tick, draft, momentumCards } = setup();
    draft("First");
    await tick();
    // Paused, the Project isn't dry: the open card closes quietly. Resumed, it is dry again with the same drafts.
    api.updateSettings("arc", { paused: true });
    await tick();
    expect(momentumCards()[0].answer).toMatchObject({ by: "arcadia" });
    api.updateSettings("arc", { paused: false });
    await tick();
    expect(momentumCards().filter((c) => c.answer === null)).toHaveLength(1);
  });

  it("asks nothing while work runs, when no draft is ready, or with ARCADIA_MOMENTUM=0", async () => {
    const off = setup({ ARCADIA_LOOP: "1", ARCADIA_MOMENTUM: "0" });
    off.draft("First");
    await off.tick();
    expect(off.momentumCards()).toHaveLength(0);

    // A draft with a step lacking criteria can't be approved, so it is never offered.
    const bare = setup();
    const plan = bare.draft("Half written");
    bare.api.addTask("arc", { planId: plan.id, title: "No criteria yet", acceptance: [] });
    await bare.tick();
    expect(bare.momentumCards()).toHaveLength(0);

    const empty = setup();
    empty.api.addPlan("arc", { title: "No steps yet", outcome: "x" });
    await empty.tick();
    expect(empty.momentumCards()).toHaveLength(0);
  });
});

describe("a plan's part of the project", () => {
  it("lets plans on different parts run side by side, and none clears it", async () => {
    const { api, launcher, tick, draft } = setup();
    const a = draft("Zen");
    const b = draft("Library");
    api.setPlanStatus("arc", a.id, "approved");
    api.setPlanStatus("arc", b.id, "approved");
    await tick();
    await tick();
    // No part: the second plan waits for the first.
    expect(launcher.started).toHaveLength(1);
    api.setPlanModule("arc", a.id, "zen");
    api.setPlanModule("arc", b.id, "library");
    await tick();
    expect(launcher.started.map((request) => request.plan.id)).toEqual([a.id, b.id]);
    expect(api.setPlanModule("arc", b.id, null).moduleId).toBeNull();
    expect(api.getProject("arc").modules.map((m) => m.id)).toEqual(["zen", "library"]);
  });
});
