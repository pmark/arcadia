import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard } from "../src/loop/board.js";
import { operatorStepCode } from "../src/loop/operatorSteps.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-aside-"));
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
  async stop(): Promise<boolean> {
    return true;
  }
}

function setup() {
  const state = tempDir();
  const repo = tempDir();
  let now = new Date("2026-12-30T18:00:00Z");
  const clock = () => now;
  const advance = (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000));
  const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, clock);
  api.registerProject({ slug: "ppn", title: "PPN", repoPath: repo, settings: { maxStartsPerDay: 10, maxConcurrent: 3 } });
  api.setEnabled(true);
  api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 0 });
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }), mergeCheck: async () => "merged" as const };
  // A restart: a new host process over the same records.
  const restart = () => new LoopApi(state, { ARCADIA_LOOP: "1" }, clock);
  return { api, state, launcher, deps, advance, restart };
}

/** The operator's step first, then an agent step that waits for it. */
function launchPlan(api: LoopApi) {
  const plan = api.addPlan("ppn", { title: "App Store launch", outcome: "The app is on sale" });
  const yours = api.addTask("ppn", { planId: plan.id, title: "Sign the paid apps agreement", owner: "operator", instructions: ["Open App Store Connect and sign it."], acceptance: ["Signed"] });
  const after = api.addTask("ppn", { planId: plan.id, title: "Submit the build", acceptance: ["Submitted"], dependsOn: [yours.id] });
  api.setPlanStatus("ppn", plan.id, "approved");
  return { plan, yours, after, code: operatorStepCode(yours.id) };
}

describe("steps that no longer apply leave the list", () => {
  it("a plan replaced: its waiting step leaves together with one line, is kept and starts nothing, through a restart, and one tap brings it back", async () => {
    const { api, launcher, deps, restart } = setup();
    const { plan, yours, after, code } = launchPlan(api);
    expect(api.board().steps.map((step) => step.code)).toEqual([code]);
    expect(api.stoppedAtYou()).toHaveLength(1);

    const receipt = api.setAsideSteps({ project: "ppn", scope: { kind: "plan", plan: plan.id }, reason: "plan-replaced" });
    expect(receipt.codes).toEqual([code]);
    expect(receipt.line).toBe("Your step “Sign the paid apps agreement” in the plan “App Store launch” left your list because its plan was replaced.");

    const view = api.board();
    expect(view.steps).toEqual([]);
    expect(view.asides).toEqual([expect.objectContaining({ key: `ppn:plan:${plan.id}`, codes: [code], line: receipt.line })]);
    expect(api.stoppedAtYou()).toEqual([]);
    // Kept: still on the board file, not done, not let go; its plan step still the operator's and waiting.
    const row = readBoard(api.store.stateDir)!.steps.find((step) => step.code === code)!;
    expect(row).toMatchObject({ parked: { by: "operator", wake: { kind: "someday" }, aside: { reason: "plan-replaced" } } });
    expect([row.doneAt ?? null, row.doneBy ?? null, row.letGo ?? null, row.parkedTimes ?? 0]).toEqual([null, null, null, 0]);
    const tasks = () => api.getProject("ppn").tasks;
    expect(tasks().find((task) => task.id === yours.id)!.status).toBe("ready");
    expect(tasks().find((task) => task.id === after.id)!.status).toBe("ready");
    // No agent step starts because a step left the list.
    await api.tick(deps);
    expect(launcher.started).toEqual([]);

    // A restart: the same records, read fresh. Still set aside, still nothing started, nothing re-added.
    const again = restart();
    expect(again.syncOperatorSteps().added).toEqual([]);
    expect(again.board().steps).toEqual([]);
    expect(again.board().asides?.map((group) => group.line)).toEqual([receipt.line]);
    expect(again.stoppedAtYou()).toEqual([]);
    await again.tick(deps);
    expect(launcher.started).toEqual([]);

    const back = again.bringBackSteps(`ppn:plan:${plan.id}`);
    expect(back).toMatchObject({ codes: [code], line: "Your step is back on your list." });
    expect(again.board().steps.map((step) => step.code)).toEqual([code]);
    expect(again.board().asides).toBeUndefined();
    expect(again.stoppedAtYou()).toMatchObject([{ code, plan: { id: plan.id } }]);
    expect(readBoard(again.store.stateDir)!.steps[0].parked).toBeUndefined();
    // The plan can be named by one of its steps, as the app knows it.
    expect(again.setAsideSteps({ project: "ppn", scope: { kind: "plan", plan: yours.id }, reason: "plan-set-aside" }).line).toContain("because its plan is set aside");
  });

  it("a launch handled elsewhere: all its waiting steps leave together, the rest of the project stays", () => {
    const { api, restart } = setup();
    api.importBoard({
      title: "Focus Board",
      projects: [{ slug: "ppn", title: "PPN", goal: "Launch", stand: [] }],
      steps: [
        { code: "PPN-1", project: "ppn", group: "Store launch", kind: "you", title: "Add screenshots", detail: "", instructions: ["Upload them"] },
        { code: "PPN-2", project: "ppn", group: "Store launch", kind: "you", title: "Write the listing", detail: "", instructions: ["Write it"] },
        { code: "PPN-3", project: "ppn", group: "Site", kind: "you", title: "Check the site", detail: "", instructions: ["Open it"] },
        { code: "PPN-4", project: "ppn", group: "Store launch", kind: "you", title: "Already done", detail: "", instructions: ["Done"] }
      ]
    });
    api.markBoardStep("PPN-4", { done: true });
    const receipt = api.setAsideSteps({ project: "ppn", scope: { kind: "launch", group: "Store launch" }, reason: "handled-elsewhere", why: "The launch thread has it." });
    expect(receipt.codes).toEqual(["PPN-1", "PPN-2"]);
    expect(receipt.line).toBe("Your 2 steps “Add screenshots” and “Write the listing” in the launch “Store launch” left your list because it's handled elsewhere. “The launch thread has it.”");
    const after = restart().board();
    expect(after.steps.map((step) => step.code)).toEqual(["PPN-3", "PPN-4"]);
    // Done stays done; nothing set aside is marked done.
    expect(after.steps.find((step) => step.code === "PPN-4")!.doneBy).toBe("operator");
    const stored = readBoard(api.store.stateDir)!.steps;
    expect(stored.filter((step) => step.parked?.aside).map((step) => [step.code, step.doneAt ?? null])).toEqual([["PPN-1", null], ["PPN-2", null]]);
    // A board import keeps them aside: the operator's word, not the board file's.
    api.importBoard({ title: "Focus Board", projects: [{ slug: "ppn", title: "PPN", goal: "Launch", stand: [] }], steps: stored.map(({ parked: _p, ...step }) => step) });
    expect(api.board().asides?.[0].codes).toEqual(["PPN-1", "PPN-2"]);
    // One tap: both come back.
    expect(api.bringBackSteps("ppn:launch:Store launch").line).toBe("Your 2 steps are back on your list.");
    expect(api.board().steps.map((step) => step.code)).toEqual(["PPN-1", "PPN-2", "PPN-3", "PPN-4"]);
    expect(() => api.bringBackSteps("ppn:launch:Store launch")).toThrow(/aren't set aside/);
  });

  it("a plan set aside on the Plans page: its step leaves with it, with the same one line, and Bring back brings the plan back", async () => {
    const { api, launcher, deps, restart } = setup();
    const { plan, code } = launchPlan(api);
    api.board();
    api.parkPlan("ppn", plan.id, { wake: { kind: "someday" } });
    const view = restart().board();
    expect(view.steps).toEqual([]);
    expect(view.asides).toEqual([expect.objectContaining({
      key: `ppn:parked-plan:${plan.id}`, codes: [code], planParked: { plan: plan.id },
      line: "Your step “Sign the paid apps agreement” in the plan “App Store launch” left your list because its plan is set aside."
    })]);
    await api.tick(deps);
    expect(launcher.started).toEqual([]);
    expect(api.bringBackSteps(`ppn:parked-plan:${plan.id}`).line).toBe("The plan “App Store launch” is back, and your step is back on your list.");
    expect(api.getProject("ppn").plans[0].parked ?? null).toBeNull();
    expect(api.board().steps.map((step) => step.code)).toEqual([code]);
  });

  it("a whole project handled elsewhere", () => {
    const { api } = setup();
    const { code } = launchPlan(api);
    api.board();
    expect(api.setAsideSteps({ project: "ppn", scope: { kind: "project" }, reason: "handled-elsewhere" }).line)
      .toBe("Your step “Sign the paid apps agreement” in PPN left your list because it's handled elsewhere.");
    expect(api.board().asides?.[0]).toMatchObject({ key: "ppn:project", codes: [code] });
    expect(() => api.setAsideSteps({ project: "ppn", scope: { kind: "project" }, reason: "handled-elsewhere" })).toThrow(/Nothing of yours is waiting/);
  });
});

describe("when Arcadia only suspects steps are out of date", () => {
  it("asks once for the whole group, with a recommendation, removes nothing until answered, and Keep is remembered through a restart", () => {
    const { api, restart } = setup();
    const { code } = launchPlan(api);
    api.board();
    api.updateSettings("ppn", { paused: true });
    const view = api.board();
    // Nothing removed: the step is still on the list.
    expect(view.steps.map((step) => step.code)).toEqual([code]);
    expect(view.asideAsks).toEqual([expect.objectContaining({
      key: "ppn:project", codes: [code], recommend: "set-aside",
      question: "PPN is paused. Is your step “Sign the paid apps agreement” still yours to do?",
      recommendation: expect.stringContaining("Arcadia recommends setting it aside")
    })]);
    // Asked once: reading again asks the same one question, not a second.
    expect(api.board().asideAsks).toHaveLength(1);
    expect(api.answerAsideAsk("ppn:project", "keep").line).toContain("won't ask about these again");
    expect(api.board().asideAsks).toBeUndefined();
    expect(api.board().steps.map((step) => step.code)).toEqual([code]);
    expect(restart().board().asideAsks).toBeUndefined();
    expect(() => api.answerAsideAsk("ppn:project", "set-aside")).toThrow(/already answered/);
  });

  it("answering Set aside sets the group aside, with its line", () => {
    const { api } = setup();
    const { plan, code } = launchPlan(api);
    api.board();
    api.pausePlan("ppn", plan.id);
    const [ask] = api.board().asideAsks ?? [];
    expect(ask).toMatchObject({ key: `ppn:plan:${plan.id}`, codes: [code], because: "The plan “App Store launch” is paused." });
    const receipt = api.answerAsideAsk(ask.key, "set-aside");
    expect(receipt.line).toContain("left your list because its plan is set aside");
    expect(api.board().steps).toEqual([]);
    expect(api.board().asides?.[0].codes).toEqual([code]);
    expect(api.board().asideAsks).toBeUndefined();
  });

  it("age alone is not a reason", () => {
    const { api, advance } = setup();
    launchPlan(api);
    api.board();
    advance(365 * 24 * 60);
    expect(api.board().asideAsks).toBeUndefined();
    expect(api.board().steps).toHaveLength(1);
  });
});
