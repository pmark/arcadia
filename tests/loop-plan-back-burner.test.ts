import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard } from "../src/loop/board.js";
import { nextReadyTask, planQueue } from "../src/loop/model.js";
import { operatorStepCode } from "../src/loop/operatorSteps.js";
import { parsePlanWakeArg, zonedInstant } from "../src/loop/planBurner.js";
import { loopReturnPinger } from "../src/loop/notify.js";
import { releaseReturnPings, type ReturnPing } from "../src/loop/returns.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-plan-burner-"));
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

const APP = "https://mac.tailnet.example";

/** 10:00 AM Pacific on 2026-12-16. */
const START = new Date("2026-12-16T18:00:00Z");

function setup(options: { pinger?: boolean } = {}) {
  const state = tempDir();
  const repo = tempDir();
  let now = START;
  const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => now);
  api.registerProject({ slug: "ppn", title: "PPN", repoPath: repo, settings: { maxStartsPerDay: 20, maxConcurrent: 3 } });
  api.setEnabled(true);
  api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 0, appUrl: APP });
  const launcher = new FakeLauncher();
  const pings: ReturnPing[] = [];
  const deps = {
    launcher,
    provider: "claude",
    spendCheck: () => ({ ok: true as const }),
    mergeCheck: async () => "merged" as const,
    ...(options.pinger === false ? {} : { returnPing: async (sent: ReturnPing[]) => void pings.push(...sent) })
  };
  return {
    api,
    launcher,
    pings,
    deps,
    tick: (more: Partial<typeof deps> = {}) => api.tick({ ...deps, ...more }),
    advance: (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000)),
    at: (iso: string) => (now = new Date(iso))
  };
}

/** A plan with one agent step, made in the given state. */
function plan(api: LoopApi, title: string, status: "draft" | "approved" | "paused" = "draft") {
  const made = api.addPlan("ppn", { title, outcome: `${title} is done` });
  const task = api.addTask("ppn", { planId: made.id, title: `${title}: build`, acceptance: ["It builds"] });
  if (status !== "draft") api.setPlanStatus("ppn", made.id, "approved");
  if (status === "paused") api.pausePlan("ppn", made.id);
  return { plan: api.store.requireProject("ppn").plans.find((p) => p.id === made.id)!, task };
}

const planOf = (api: LoopApi, id: string) => api.store.requireProject("ppn").plans.find((p) => p.id === id)!;

describe("parking a whole plan", () => {
  it("1. a draft, queued or paused plan parks with each of the four ways back, a date with a time of day included", () => {
    const { api } = setup();
    const draft = plan(api, "Draft", "draft");
    const queued = plan(api, "Queued", "approved");
    const paused = plan(api, "Paused", "paused");
    const other = plan(api, "Other", "approved");

    // A day and a time of day, read in the Project's zone (Pacific): 3:30 PM PST is 23:30 UTC.
    const a = api.parkPlan("ppn", draft.plan.id, { wake: { kind: "date", on: "2026-12-16T15:30" }, why: "  after   lunch " });
    expect(a.parked).toMatchObject({ by: "operator", wake: { kind: "date", on: "2026-12-16T23:30:00.000Z" }, why: "after lunch" });
    expect(a.status).toBe("draft");
    const b = api.parkPlan("ppn", queued.plan.id, { wake: { kind: "after", plan: other.plan.id } });
    expect(b.parked?.wake).toEqual({ kind: "after", plan: other.plan.id });
    expect(b.status).toBe("approved");
    const c = api.parkPlan("ppn", paused.plan.id, { wake: { kind: "room" } });
    expect(c.parked?.wake).toEqual({ kind: "room" });
    expect(c.status).toBe("paused");
    // Someday, from the command line's words; parking again changes the way back.
    const d = api.parkPlan("ppn", draft.plan.id, { wake: parsePlanWakeArg("someday") });
    expect(d.parked?.wake).toEqual({ kind: "someday" });
    expect(d.parkedTimes).toBe(2);
    // A full ISO time with its own offset is taken as written; the command line's date: form reads the same.
    expect(parsePlanWakeArg("date:2026-12-20T09:30")).toEqual({ kind: "date", on: "2026-12-20T09:30" });
    expect(parsePlanWakeArg("after:plan_abc")).toEqual({ kind: "after", plan: "plan_abc" });
  });

  it("1. refuses what it can't park, and ways back that would come back at once or never", async () => {
    const { api, tick } = setup();
    const one = plan(api, "One", "approved");
    const two = plan(api, "Two", "draft");
    expect(() => api.parkPlan("ppn", two.plan.id, { wake: { kind: "later" } })).toThrow(/Choose how it comes back/);
    expect(() => api.parkPlan("ppn", two.plan.id, { wake: { kind: "date", on: "next tuesday" } })).toThrow(/isn't a date/);
    expect(() => api.parkPlan("ppn", two.plan.id, { wake: { kind: "date", on: "2026-12-16T09:00" } })).toThrow(/has passed/);
    expect(() => api.parkPlan("ppn", two.plan.id, { wake: { kind: "after", plan: two.plan.id } })).toThrow(/can't wait on itself/);
    expect(() => api.parkPlan("ppn", two.plan.id, { wake: { kind: "after", plan: "plan_nope" } })).toThrow(/no plan plan_nope/);
    await tick(); // One's step starts.
    expect(() => api.parkPlan("ppn", one.plan.id, { wake: { kind: "someday" } })).toThrow(/has a step running/);
    api.parkPlan("ppn", two.plan.id, { wake: { kind: "after", plan: one.plan.id } });
    const three = plan(api, "Three", "draft");
    expect(() => api.parkPlan("ppn", three.plan.id, { wake: { kind: "after", plan: two.plan.id } })).toThrow(/on the back burner itself/);
    // A done plan has nothing to park.
    api.store.updateProject("ppn", (project) => {
      for (const task of project.tasks.filter((item) => item.planId === three.plan.id)) task.status = "done";
    });
    api.setPlanStatus("ppn", three.plan.id, "done");
    expect(() => api.parkPlan("ppn", three.plan.id, { wake: { kind: "someday" } })).toThrow(/is done/);
  });

  it("1. \"when there's room\" is refused when the project is already quiet", () => {
    const { api } = setup();
    const lone = plan(api, "Lone", "draft");
    expect(() => api.parkPlan("ppn", lone.plan.id, { wake: { kind: "room" } })).toThrow(/already quiet/);
  });
});

describe("a parked plan stays out of the way", () => {
  it("2. starts nothing, leaves the queue's order and Focus, and refuses Start, launch, move and status changes", async () => {
    const { api, tick, launcher, deps } = setup();
    plan(api, "First", "draft");
    const second = plan(api, "Second", "approved");
    const third = plan(api, "Third", "approved");
    plan(api, "Fourth", "draft");
    // Second opens with the operator's own step, which comes to Focus when its turn comes.
    const mine = api.addTask("ppn", { planId: second.plan.id, title: "Sign the form", acceptance: ["Signed"], owner: "operator", instructions: [{ text: "Sign it." }] });
    api.updateTask("ppn", mine.id, { order: -1 });
    api.syncOperatorSteps();
    expect(api.board().steps.some((s) => s.code === operatorStepCode(mine.id))).toBe(true);
    api.movePlan("ppn", second.plan.id, "top");
    const priorities = new Map(api.planQueue("ppn").map((p) => [p.id, p.priority]));

    api.parkPlan("ppn", second.plan.id, { wake: { kind: "date", on: "2026-12-17T08:00" } });
    api.parkPlan("ppn", third.plan.id, { wake: { kind: "someday" } });
    // Out of the queue; the others keep their order and priorities.
    expect(api.planQueue("ppn").map((p) => p.title)).toEqual(["First", "Fourth"]);
    expect(planQueue(api.store.requireProject("ppn")).every((p) => p.priority === priorities.get(p.id))).toBe(true);
    // Out of Focus: its operator step leaves the board view.
    expect(api.board().steps.some((s) => s.code === operatorStepCode(mine.id))).toBe(false);
    // Starts nothing, by any route.
    expect(nextReadyTask(api.store.requireProject("ppn"))).toBeNull();
    expect(() => api.setPlanStatus("ppn", second.plan.id, "paused")).toThrow(/back burner/);
    expect(() => api.movePlan("ppn", second.plan.id, "top")).toThrow(/back burner/);
    await expect(api.startPlan("ppn", second.plan.id, deps)).rejects.toThrow(/back burner/);
    await expect(api.launchTask("ppn", third.task.id, deps)).rejects.toThrow(/back burner/);
    for (let i = 0; i < 3; i += 1) await tick();
    // Third, approved with a ready step, would have started on the first tick.
    expect(launcher.started).toHaveLength(0);
    expect(api.board().steps.some((s) => s.code === operatorStepCode(mine.id))).toBe(false);
    expect(planOf(api, second.plan.id)).toMatchObject({ status: "approved", priority: priorities.get(second.plan.id) });
    expect(planOf(api, third.plan.id)).toMatchObject({ status: "approved", priority: priorities.get(third.plan.id) });
    // Back by hand: in the queue at its place again, and its step back on Focus.
    api.bringBackPlan("ppn", second.plan.id);
    expect(api.planQueue("ppn").map((p) => p.title)).toEqual(["Second", "First", "Fourth"]);
    expect(api.board().steps.some((s) => s.code === operatorStepCode(mine.id))).toBe(true);
  });

  it("2. comes back in the state it was parked in, and its place in the queue", async () => {
    const { api, tick, at } = setup();
    const draft = plan(api, "Draft", "draft");
    const paused = plan(api, "Paused", "paused");
    api.parkPlan("ppn", draft.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" } });
    api.parkPlan("ppn", paused.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" } });
    const before = api.store.requireProject("ppn").plans.map((p) => ({ id: p.id, status: p.status, priority: p.priority, approvedAt: p.approvedAt }));
    at("2026-12-16T19:00:01Z");
    await tick();
    const after = api.store.requireProject("ppn").plans.map((p) => ({ id: p.id, status: p.status, priority: p.priority, approvedAt: p.approvedAt }));
    expect(after).toEqual(before);
    expect(api.planQueue("ppn").map((p) => p.title)).toEqual(["Draft", "Paused"]);
    expect(planOf(api, draft.plan.id).parked).toBeUndefined();
    expect(planOf(api, draft.plan.id).cameBack).toMatchObject({ at: "2026-12-16T19:00:01.000Z", why: "Its time came." });
  });
});

describe("waking and the one ping", () => {
  it("3. a parked plan comes back by itself on its time, starts, and sends one ping with a link to it, never a second", async () => {
    const { api, tick, at, pings, launcher } = setup();
    const queued = plan(api, "Queued", "approved");
    api.parkPlan("ppn", queued.plan.id, { wake: { kind: "date", on: "2026-12-16T10:05" } });
    await tick();
    expect(launcher.started).toHaveLength(0);
    expect(pings).toHaveLength(0);
    at("2026-12-16T18:05:00Z");
    await tick();
    expect(planOf(api, queued.plan.id).parked).toBeUndefined();
    // Back in the queue, its step starts on the same tick.
    expect(launcher.started.map((r) => r.task.title)).toEqual(["Queued: build"]);
    expect(pings).toEqual([
      {
        project: "ppn",
        message: 'Back from the back burner in PPN: "Queued". Its time came. (10:05 AM PST)',
        link: `${APP}/#/p/ppn/plan/${queued.plan.id}`,
        kind: "attention",
        ref: { plan: queued.plan.id, claimedAt: "2026-12-16T18:05:00.000Z" }
      }
    ]);
    expect(planOf(api, queued.plan.id).cameBack?.pingedAt).toBe("2026-12-16T18:05:00.000Z");
    await tick();
    await tick();
    expect(pings).toHaveLength(1);
  });

  it("3. after another plan, and when the project goes quiet", async () => {
    const { api, tick, launcher, pings } = setup();
    const lead = plan(api, "Lead", "approved");
    const follower = plan(api, "Follower", "draft");
    const roomy = plan(api, "Roomy", "draft");
    api.parkPlan("ppn", follower.plan.id, { wake: { kind: "after", plan: lead.plan.id } });
    api.parkPlan("ppn", roomy.plan.id, { wake: { kind: "room" } });
    await tick(); // Lead's step starts; nothing comes back.
    expect(pings).toHaveLength(0);
    launcher.finish(1, { kind: "done", summary: "Built." });
    await tick(); // Lead's only step is done (merged): Lead is done, the project is quiet.
    expect(planOf(api, lead.plan.id).status).toBe("done");
    expect(pings.map((p) => p.message)).toEqual([
      'Back from the back burner in PPN: "Follower". "Lead" is done. (10:00 AM PST)',
      'Back from the back burner in PPN: "Roomy". Its project went quiet. (10:00 AM PST)'
    ]);
    expect(planOf(api, follower.plan.id).status).toBe("draft");
  });

  it("3. a Focus Board step that comes back pings once too, with a link to the step", async () => {
    const { api, tick, at, pings } = setup();
    api.importBoard({
      title: "Focus Board",
      projects: [{ slug: "ppn", title: "PPN", goal: "Ship it.", stand: [] }],
      steps: [{ code: "P-1", project: "ppn", group: "Later", kind: "you", title: "Pick icons", detail: "Choose." }]
    });
    api.markBoardStep("P-1", { park: { wake: { kind: "date", on: "2026-12-17T08:00:00.000Z" } } });
    at("2026-12-17T08:00:00Z");
    // A read of the board brings it back; the next tick pings for it.
    expect(api.board().steps.find((s) => s.code === "P-1")?.parked).toBeUndefined();
    await tick();
    await tick();
    expect(pings).toEqual([{ project: "ppn", message: 'Back from the back burner in PPN: "Pick icons". Its date came. (12:00 AM PST)', link: `${APP}/#/board/P-1`, kind: "attention", ref: { step: "P-1", claimedAt: "2026-12-17T08:00:00.000Z" } }]);
    expect(readBoard(api.store.stateDir)?.steps.find((s) => s.code === "P-1")?.cameBack?.pingedAt).toBe("2026-12-17T08:00:00.000Z");
  });

  it("3. with nowhere to ping, a return stays unpinged; a pinger within the day still sends it once, and a stale one never", async () => {
    const { api, tick, at, pings, deps } = setup({ pinger: false });
    const one = plan(api, "One", "draft");
    const two = plan(api, "Two", "draft");
    api.parkPlan("ppn", one.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" } });
    api.parkPlan("ppn", two.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" } });
    at("2026-12-16T19:00:00Z");
    await tick();
    expect(planOf(api, one.plan.id).cameBack?.pingedAt).toBeUndefined();
    const sent: ReturnPing[] = [];
    // A pinger that can't reach anything now: still not taken.
    await tick({ returnPing: async (p: ReturnPing[]) => void sent.push(...p), notifyOn: () => false } as never);
    expect(sent).toHaveLength(0);
    at("2026-12-16T20:00:00Z");
    await api.tick({ ...deps, returnPing: async (p: ReturnPing[]) => void sent.push(...p) });
    expect(sent.map((p) => p.link)).toEqual([`${APP}/#/p/ppn/plan/${one.plan.id}`, `${APP}/#/p/ppn/plan/${two.plan.id}`]);
    // A return older than a day is never pinged late.
    const three = plan(api, "Three", "draft");
    api.parkPlan("ppn", three.plan.id, { wake: { kind: "date", on: "2026-12-16T13:00" } });
    at("2026-12-16T21:00:00Z");
    await tick();
    at("2026-12-17T22:00:00Z");
    await api.tick({ ...deps, returnPing: async (p: ReturnPing[]) => void sent.push(...p) });
    expect(sent).toHaveLength(2);
    expect(pings).toHaveLength(0);
  });
});

describe("a ping that never reached the operator", () => {
  it("a send that throws leaves the return unpinged, and the next tick sends it once", async () => {
    const { api, tick, at, pings } = setup();
    const queued = plan(api, "Queued", "draft");
    api.parkPlan("ppn", queued.plan.id, { wake: { kind: "date", on: "2026-12-16T10:05" } });
    at("2026-12-16T18:05:00Z");
    let tries = 0;
    await tick({ returnPing: async () => { tries++; throw new Error("ntfy down"); } });
    expect(tries).toBe(1);
    expect(planOf(api, queued.plan.id).cameBack?.pingedAt).toBeUndefined();
    at("2026-12-16T18:10:00Z");
    await tick();
    await tick();
    expect(pings.map((p) => p.link)).toEqual([`${APP}/#/p/ppn/plan/${queued.plan.id}`]);
    expect(planOf(api, queued.plan.id).cameBack?.pingedAt).toBe("2026-12-16T18:10:00.000Z");
  });

  it("a ping handed back as unsent (its project's pings off) is kept and tried again; the sent one is not", async () => {
    const { api, tick, at, pings } = setup();
    const one = plan(api, "One", "draft");
    const two = plan(api, "Two", "draft");
    api.parkPlan("ppn", one.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" } });
    api.parkPlan("ppn", two.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" } });
    at("2026-12-16T19:00:00Z");
    const first: ReturnPing[] = [];
    await tick({ returnPing: async (p: ReturnPing[]) => { first.push(p[0]); return p.slice(1); } });
    expect(first.map((p) => p.ref)).toEqual([{ plan: one.plan.id, claimedAt: "2026-12-16T19:00:00.000Z" }]);
    expect(planOf(api, one.plan.id).cameBack?.pingedAt).toBe("2026-12-16T19:00:00.000Z");
    expect(planOf(api, two.plan.id).cameBack?.pingedAt).toBeUndefined();
    await tick();
    expect(pings.map((p) => p.link)).toEqual([`${APP}/#/p/ppn/plan/${two.plan.id}`]);
  });

  it("a Focus Board step's failed ping is retried too", async () => {
    const { api, tick, at, pings } = setup();
    api.importBoard({
      title: "Focus Board",
      projects: [{ slug: "ppn", title: "PPN", goal: "Ship it.", stand: [] }],
      steps: [{ code: "P-1", project: "ppn", group: "Later", kind: "you", title: "Pick icons", detail: "Choose." }]
    });
    api.markBoardStep("P-1", { park: { wake: { kind: "date", on: "2026-12-17T08:00:00.000Z" } } });
    at("2026-12-17T08:00:00Z");
    await tick({ returnPing: async () => { throw new Error("offline"); } });
    expect(readBoard(api.store.stateDir)?.steps.find((s) => s.code === "P-1")?.cameBack?.pingedAt).toBeUndefined();
    await tick();
    expect(pings.map((p) => p.link)).toEqual([`${APP}/#/board/P-1`]);
  });

  it("a release never clears a newer claim: a return parked and back again keeps its own", () => {
    const { api } = setup();
    const again = plan(api, "Again", "draft");
    api.parkPlan("ppn", again.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" } });
    api.store.updateProject("ppn", (project) => {
      project.plans.find((p) => p.id === again.plan.id)!.cameBack = { at: "2026-12-16T19:00:00.000Z", why: "Its time came.", pingedAt: "2026-12-16T19:30:00.000Z" };
    });
    releaseReturnPings(api.store, [{ project: "ppn", message: "m", link: null, kind: "attention", ref: { plan: again.plan.id, claimedAt: "2026-12-16T19:00:00.000Z" } }], new Date());
    expect(planOf(api, again.plan.id).cameBack?.pingedAt).toBe("2026-12-16T19:30:00.000Z");
  });
});

describe("the return pinger", () => {
  const ping = (project: string): ReturnPing => ({ project, message: `back in ${project}`, link: null, kind: "attention", ref: { plan: "plan_1", claimedAt: "2026-12-16T19:00:00.000Z" } });
  const config = (api: LoopApi) => ({ ...api.store.readConfig(), push: { ntfy: { enabled: true, server: "https://ntfy.sh", topic: "t1", token: null }, pushover: { enabled: false, user: null, token: null } } });

  it("hands back a ping whose project's pings are off, and one no backend took", async () => {
    const api = new LoopApi(tempDir(), {});
    const failing = (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    const send = loopReturnPinger(config(api), { stateDir: api.store.stateDir, workspace: null, fetchImpl: failing, roomPush: (slug) => (slug === "quiet" ? "quiet" : "follow") })!;
    expect((await send([ping("quiet"), ping("loud")])).map((p) => p.project)).toEqual(["quiet", "loud"]);
  });

  it("counts a ping sent as delivered", async () => {
    const api = new LoopApi(tempDir(), {});
    const calls: string[] = [];
    const ok = (async (url: string) => { calls.push(url); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    const send = loopReturnPinger(config(api), { stateDir: api.store.stateDir, workspace: null, fetchImpl: ok })!;
    expect(await send([ping("loud")])).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});

describe("a plan parked twice", () => {
  it("4. each return is its own, with one ping each", async () => {
    const { api, tick, at, pings } = setup();
    const twice = plan(api, "Twice", "paused");
    api.parkPlan("ppn", twice.plan.id, { wake: { kind: "date", on: "2026-12-16T10:30" } });
    at("2026-12-16T18:30:00Z");
    await tick();
    await tick();
    expect(pings).toHaveLength(1);
    expect(planOf(api, twice.plan.id)).toMatchObject({ status: "paused", parkedTimes: 1 });
    // Parked again: the old return is cleared, and the new one pings by itself.
    api.parkPlan("ppn", twice.plan.id, { wake: { kind: "date", on: "2026-12-16T11:00" }, why: "Not yet" });
    expect(planOf(api, twice.plan.id).cameBack).toBeUndefined();
    await tick();
    expect(pings).toHaveLength(1);
    at("2026-12-16T19:00:00Z");
    await tick();
    await tick();
    expect(pings.map((p) => p.message)).toEqual([
      'Back from the back burner in PPN: "Twice". Its time came. (10:30 AM PST)',
      'Back from the back burner in PPN: "Twice". Its time came. (11:00 AM PST)'
    ]);
    expect(planOf(api, twice.plan.id)).toMatchObject({ status: "paused", parkedTimes: 2 });
  });

  it("4. brought back by hand, it sends no ping; parked and woken again, it does", async () => {
    const { api, tick, at, pings } = setup();
    const p = plan(api, "Hand", "draft");
    api.parkPlan("ppn", p.plan.id, { wake: { kind: "someday" } });
    api.bringBackPlan("ppn", p.plan.id);
    await tick();
    expect(pings).toHaveLength(0);
    expect(() => api.bringBackPlan("ppn", p.plan.id)).toThrow(/isn't on the back burner/);
    api.parkPlan("ppn", p.plan.id, { wake: { kind: "date", on: "2026-12-16T10:10" } });
    at("2026-12-16T18:10:00Z");
    await tick();
    expect(pings).toHaveLength(1);
    expect(planOf(api, p.plan.id).parkedTimes).toBe(2);
  });
});

describe("reading a time in the operator's zone", () => {
  it("reads a day, a day and time, and a full ISO time; refuses the rest", () => {
    const zone = "America/Los_Angeles";
    expect(zonedInstant("2026-12-20", zone)?.toISOString()).toBe("2026-12-20T08:00:00.000Z");
    expect(zonedInstant("2026-12-20T09:30", zone)?.toISOString()).toBe("2026-12-20T17:30:00.000Z");
    // Summer time: 9:30 PDT is 16:30 UTC.
    expect(zonedInstant("2026-07-04T09:30", zone)?.toISOString()).toBe("2026-07-04T16:30:00.000Z");
    expect(zonedInstant("2026-12-20T09:30:00Z", zone)?.toISOString()).toBe("2026-12-20T09:30:00.000Z");
    expect(zonedInstant("2026-12-20T09:30-05:00", zone)?.toISOString()).toBe("2026-12-20T14:30:00.000Z");
    expect(zonedInstant("2026-02-30", zone)).toBeNull();
    expect(zonedInstant("Dec 20", zone)).toBeNull();
  });
});
