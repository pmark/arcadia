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
    api.setPlanStatus("arc", plan.id, "done");
    await expect(api.startPlan("arc", plan.id, deps)).rejects.toThrow(/already done/);
    const empty = api.addPlan("arc", { title: "Nothing yet", outcome: "x" });
    await expect(api.startPlan("arc", empty.id, deps)).rejects.toThrow(/no tasks/);
    const talk = await api.startConversationTask("arc", { title: "Fix the email", acceptance: ["fixed"], persona: "ellis", ask: "Fix the email please." }, deps);
    await expect(api.startPlan("arc", talk.task.planId, deps)).rejects.toThrow(/one step at a time/);
  });
});
