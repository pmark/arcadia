import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-start-plan-"));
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
  const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-12T22:00:00Z"));
  api.registerProject({ slug: "arc", title: "Arcadia", repoPath: tempDir() });
  const plan = api.addPlan("arc", { title: "Triage the Issues", outcome: "Know which Issues matter." });
  const sort = api.addTask("arc", { planId: plan.id, title: "Sort the Issues", acceptance: ["Every Issue is in one bucket"], persona: "rowan" });
  const act = api.addTask("arc", { planId: plan.id, title: "Do the first 3", acceptance: ["3 PRs merged"], persona: "ellis", dependsOn: [sort.id] });
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
  return { api, plan, sort, act, launcher, deps };
}

describe("Start on a plan card", () => {
  it("approves a draft and launches its first ready step now, by the operator's hand", async () => {
    const { api, plan, sort, launcher, deps } = setup();
    expect(plan.status).toBe("draft");
    const started = await api.startPlan("arc", plan.id, deps);
    expect(started.plan.status).toBe("approved");
    expect(started.launch?.taskId).toBe(sort.id);
    expect(started.note).toBeNull();
    expect(launcher.started).toHaveLength(1);
    const task = api.getProject("arc").tasks.find((t) => t.id === sort.id)!;
    expect(task.status).toBe("running");
    expect(task.attempts[0].launchedBy).toBe("operator");
    // Pressed again while that step runs: nothing new starts, and it says why.
    const again = await api.startPlan("arc", plan.id, deps);
    expect(again).toMatchObject({ launch: null, note: expect.stringMatching(/already running/) });
    expect(launcher.started).toHaveLength(1);
  });

  it("keeps the plan approved when a rail holds the step, and says which", async () => {
    const { api, plan, launcher, deps } = setup();
    api.turnOff("bed");
    const off = await api.startPlan("arc", plan.id, deps);
    expect(off).toMatchObject({ plan: { status: "approved" }, launch: null, note: expect.stringMatching(/OFF switch/) });
    api.turnOn();
    api.updateSettings("arc", { paused: true });
    expect((await api.startPlan("arc", plan.id, deps)).note).toMatch(/paused/);
    expect(launcher.started).toHaveLength(0);
  });

  it("only approves on a host without launching", async () => {
    const { api, plan } = setup();
    const r = await api.startPlan("arc", plan.id, null);
    expect(r).toMatchObject({ plan: { status: "approved" }, launch: null, note: expect.stringMatching(/Launching is off/) });
  });

  it("refuses done plans, hand-launched ones and plans that can't be approved", async () => {
    const { api, plan, deps } = setup();
    api.store.updateProject("arc", (project) => {
      for (const task of project.tasks.filter((item) => item.planId === plan.id)) task.status = "done";
    });
    api.setPlanStatus("arc", plan.id, "done");
    await expect(api.startPlan("arc", plan.id, deps)).rejects.toThrow(/already done/);
    const empty = api.addPlan("arc", { title: "Nothing yet", outcome: "x" });
    await expect(api.startPlan("arc", empty.id, deps)).rejects.toThrow(/no tasks/);
    const talk = await api.startConversationTask("arc", { title: "Fix the email", acceptance: ["fixed"], persona: "ellis", ask: "Fix the email please." }, deps);
    await expect(api.startPlan("arc", talk.task.planId, deps)).rejects.toThrow(/one step at a time/);
  });
});

describe("a drafted plan", () => {
  it("keeps its Done when, chains its steps and refuses a twin", () => {
    const { api } = setup();
    const plan = api.draftPlan("arc", {
      title: "Plans view",
      outcome: "Plans are seen and started without asking.",
      acceptance: ["A draft shows Start"],
      steps: [
        { title: "Build the view", acceptance: ["Renders"], persona: "ellis" },
        { title: "Check it on a phone", acceptance: ["44px targets"], persona: "quinn" }
      ]
    });
    expect(plan).toMatchObject({ status: "draft", acceptance: ["A draft shows Start"], source: { kind: "coordinator" } });
    const tasks = api.getProject("arc").tasks.filter((t) => t.planId === plan.id);
    expect(tasks[1].dependsOn).toEqual([tasks[0].id]);
    expect(() => api.draftPlan("arc", { title: "plans view", outcome: "x", acceptance: ["y"], steps: [{ title: "z", acceptance: ["w"] }] })).toThrow(/already here/);
    expect(() => api.draftPlan("arc", { title: "Other", outcome: "x", acceptance: ["y"], steps: [{ title: "z", acceptance: [" "] }] })).toThrow(/acceptance criterion/);
    expect(() => api.draftPlan("arc", { title: "Other", outcome: "x", acceptance: [], steps: [{ title: "z", acceptance: ["w"] }] })).toThrow(/Done when/);
    expect(() => api.draftPlan("arc", { title: "Other", outcome: "x", acceptance: Array.from({ length: 7 }, (_, i) => `c${i}`), steps: [{ title: "z", acceptance: ["w"] }] })).toThrow(/at most 6/);
    expect(() => api.draftPlan("arc", { title: "Other", outcome: "x".repeat(501), acceptance: ["y"], steps: [{ title: "z", acceptance: ["w"] }] })).toThrow(/longer than 500/);
    expect(() => api.draftPlan("arc", { title: "Other", outcome: "x", acceptance: ["y"], steps: [{ title: "z", acceptance: Array.from({ length: 9 }, () => "w") }] })).toThrow(/more than 8/);
  });

  it("fills in a promoted idea's empty draft instead of refusing it as a twin", () => {
    const { api } = setup();
    const idea = api.addProposal("arc", { title: "Dark mode" });
    const promoted = api.promoteProposal("arc", idea.id);
    const filled = api.draftPlan("arc", { title: "Dark mode", outcome: "Night use.", acceptance: ["Dark theme ships"], steps: [{ title: "Add tokens", acceptance: ["Contrast passes"] }] });
    expect(filled.id).toBe(promoted.id);
    expect(filled.acceptance).toEqual(["Dark theme ships"]);
    expect(api.getProject("arc").tasks.filter((t) => t.planId === promoted.id)).toHaveLength(1);
    // Once it has steps, a second draft of the same title is a twin again.
    expect(() => api.draftPlan("arc", { title: "Dark mode", outcome: "x", acceptance: ["y"], steps: [{ title: "z", acceptance: ["w"] }] })).toThrow(/already here/);
  });

  it("refuses a malformed draft in words, not with a TypeError", () => {
    const { api } = setup();
    const bad = (input: unknown) => () => api.draftPlan("arc", input as Parameters<typeof api.draftPlan>[1]);
    expect(bad({ title: "T", outcome: "o", acceptance: "y", steps: [] })).toThrow(/list of lines/);
    expect(bad({ title: "T", outcome: "o", acceptance: ["y"], steps: [{ title: "z" }] })).toThrow(/title and a list of criteria/);
    expect(bad({ title: 3, outcome: "o", acceptance: ["y"], steps: [] })).toThrow(/as text/);
  });

  it("holds a second plan on the same part of the project until the first one's step finishes", async () => {
    const { api, plan, launcher, deps } = setup();
    api.updateSettings("arc", { maxConcurrent: 6, maxStartsPerDay: 80 });
    const make = (title: string, module: string | null) => {
      const p = api.addPlan("arc", { title, outcome: "x", module });
      api.addTask("arc", { planId: p.id, title: `${title} step`, acceptance: ["ok"], persona: "ellis" });
      return p;
    };
    const other = make("Polish Focus", null);
    expect((await api.startPlan("arc", plan.id, deps)).launch).not.toBeNull();
    // No module: it may touch anything, so it waits, approved, and says why.
    const held = await api.startPlan("arc", other.id, deps);
    expect(held).toMatchObject({ plan: { status: "approved" }, launch: null, note: expect.stringMatching(/nothing started yet: "Triage the Issues"/) });
    // The project's line says which plan waits, not "Nothing is ready to start".
    expect(api.listProjects()[0].blockedBy).toMatch(/waits for “Triage the Issues”, which works the same part of the project as “Polish Focus”/);
    expect(launcher.started).toHaveLength(1);
    // Autopilot's pick skips it too, while the first plan runs.
    const { nextReadyTask } = await import("../src/loop/model.js");
    expect(nextReadyTask(api.getProject("arc"))).toBeNull();
  });

  it("lets plans on different modules run side by side", async () => {
    const { api, launcher, deps } = setup();
    api.updateSettings("arc", { maxConcurrent: 6, maxStartsPerDay: 80 });
    const make = (title: string, module: string) => {
      const p = api.addPlan("arc", { title, outcome: "x", module });
      api.addTask("arc", { planId: p.id, title: `${title} step`, acceptance: ["ok"], persona: "ellis" });
      return p;
    };
    const billing = make("Invoices", "Billing");
    const sms = make("Reminders", "SMS");
    const billing2 = make("Refunds", "Billing");
    expect((await api.startPlan("arc", billing.id, deps)).launch).not.toBeNull();
    expect((await api.startPlan("arc", sms.id, deps)).launch).not.toBeNull();
    expect((await api.startPlan("arc", billing2.id, deps)).note).toMatch(/nothing started yet: "Invoices"/);
    expect(launcher.started).toHaveLength(2);
  });
});
