import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { ASKED_KEY, MOMENTUM_KEY } from "../src/loop/momentum.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

/**
 * Zen Mode §5.3, the approval side: a plan the operator asked for comes back
 * as one "Start it?" ask at once. Asking changes nothing; Start approves it
 * through the momentum keeper's answer, and the loop's rails still decide
 * when its step runs.
 */
const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-zen-start-"));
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

function setup() {
  const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1" }, () => new Date("2026-12-14T03:00:00Z"));
  api.registerProject({ slug: "nt", title: "Number Trek", repoPath: tempDir(), settings: { maxConcurrent: 6, maxStartsPerDay: 80 } });
  api.setEnabled(true);
  const launcher = new FakeLauncher();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) });
  const draft = (title: string) =>
    api.draftPlan("nt", {
      title,
      outcome: "Players keep their place.",
      acceptance: ["A saved game reopens where it left off"],
      steps: [
        { title: "Save the player's level", acceptance: ["The level is saved"] },
        { title: "Load it on open", acceptance: ["The level loads"] }
      ]
    });
  const cards = () => api.listCards({ all: true });
  return { api, launcher, tick, draft, cards };
}

describe("Zen's Start it? card for a requested draft", () => {
  it("asks at once, in plain words, and asking starts nothing", async () => {
    const { api, launcher, tick, draft, cards } = setup();
    const plan = draft("Save your progress");
    const raised = api.askToStartPlan("nt", plan.id);
    expect(raised?.kind).toBe("raised");
    const [card] = cards();
    expect(card).toMatchObject({
      kind: "needs-you",
      questionKey: `${ASKED_KEY}${plan.id}`,
      title: 'Start "Save your progress"?',
      body: "2 steps. The first: Save the player's level.",
      recommended: "start-all",
      answer: null
    });
    expect(card.options.map((o) => [o.id, o.label])).toEqual([["start-all", "Start it"], ["later", "Not now"]]);
    // Asking again reuses the open card.
    expect(api.askToStartPlan("nt", plan.id)?.kind).toBe("reused-open");
    expect(cards()).toHaveLength(1);
    // Nothing runs until the answer.
    await tick();
    expect(launcher.started).toHaveLength(0);
    expect(api.getProject("nt").plans[0].status).toBe("draft");
  });

  it("Start approves the plan and its first step starts on the next tick", async () => {
    const { api, launcher, tick, draft, cards } = setup();
    const plan = draft("Save your progress");
    api.askToStartPlan("nt", plan.id);
    api.answerCard(cards()[0].id, { optionId: "start-all" });
    expect(api.getProject("nt").plans[0].status).toBe("approved");
    await tick();
    expect(launcher.started.map((r) => r.task.title)).toEqual(["Save the player's level"]);
  });

  it("a Start the host refuses keeps the plan a draft and says why on the answer", async () => {
    const { api, launcher, tick, draft, cards } = setup();
    const plan = draft("Save your progress");
    api.askToStartPlan("nt", plan.id);
    // A step loses its criteria after the card was raised, so approval refuses the plan.
    api.addTask("nt", { planId: plan.id, title: "No criteria yet", acceptance: [] });
    const answered = api.answerCard(cards()[0].id, { optionId: "start-all" });
    expect(api.getProject("nt").plans[0].status).toBe("draft");
    expect(answered.answer?.refused).toEqual([expect.stringMatching(/no acceptance criteria/)]);
    // The stored card says the same, so every surface reads the refusal.
    expect(cards()[0].answer?.refused).toEqual(answered.answer?.refused);
    await tick();
    expect(launcher.started).toHaveLength(0);
  });

  it("a Start that approves the plan records no refusal", () => {
    const { api, draft, cards } = setup();
    const plan = draft("Save your progress");
    api.askToStartPlan("nt", plan.id);
    expect(api.answerCard(cards()[0].id, { optionId: "start-all" }).answer?.refused).toBeUndefined();
  });

  it("Start under a paused project approves, and the rail still holds the step", async () => {
    const { api, launcher, tick, draft, cards } = setup();
    const plan = draft("Save your progress");
    api.askToStartPlan("nt", plan.id);
    api.updateSettings("nt", { paused: true });
    api.answerCard(cards()[0].id, { optionId: "start-all" });
    expect(api.getProject("nt").plans[0].status).toBe("approved");
    await tick();
    expect(launcher.started).toHaveLength(0);
  });

  it("Not now leaves the draft, and the dry-project card doesn't ask about it twice while its own card is open", async () => {
    const { api, tick, draft, cards } = setup();
    const plan = draft("Save your progress");
    api.askToStartPlan("nt", plan.id);
    // The project is dry with this draft waiting, but the draft has its own open card.
    await tick();
    expect(cards().filter((c) => c.questionKey.startsWith(MOMENTUM_KEY))).toHaveLength(0);
    api.answerCard(cards()[0].id, { optionId: "later" });
    expect(api.getProject("nt").plans[0].status).toBe("draft");
  });

  it("closes quietly once the plan is started another way", async () => {
    const { api, tick, draft, cards } = setup();
    const plan = draft("Save your progress");
    api.askToStartPlan("nt", plan.id);
    api.setPlanStatus("nt", plan.id, "approved");
    await tick();
    const [card] = cards().filter((c) => c.questionKey.startsWith(ASKED_KEY));
    expect(card.answer).toMatchObject({ by: "arcadia", optionId: null });
    expect(card.questionKey).toContain(":closed:");
  });

  it("asks nothing for a plan that isn't a startable draft", () => {
    const { api } = setup();
    const bare = api.addPlan("nt", { title: "No steps yet", outcome: "x" });
    expect(api.askToStartPlan("nt", bare.id)).toBeNull();
    const plan = api.addPlan("nt", { title: "Half written", outcome: "x" });
    api.addTask("nt", { planId: plan.id, title: "No criteria yet", acceptance: [] });
    expect(api.askToStartPlan("nt", plan.id)).toBeNull();
    expect(api.listCards({ all: true })).toHaveLength(0);
  });

  it("asks nothing when ARCADIA_MOMENTUM=0 turns the card off", () => {
    const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1", ARCADIA_MOMENTUM: "0" }, () => new Date("2026-12-14T03:00:00Z"));
    api.registerProject({ slug: "nt", title: "Number Trek", repoPath: tempDir() });
    const plan = api.draftPlan("nt", {
      title: "Keep my place",
      outcome: "Players keep their place.",
      acceptance: ["A saved game reopens where it left off"],
      steps: [{ title: "Save the player's level", acceptance: ["The level is saved"] }]
    });
    expect(api.askToStartPlan("nt", plan.id)).toBeNull();
    expect(api.listCards({ all: true })).toHaveLength(0);
  });
});
