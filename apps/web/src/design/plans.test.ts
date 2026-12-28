import { describe, expect, it } from "vitest";
import type { LoopPlan, LoopTask, TaskStatus } from "../contract/operator.ts";
import { canStart, groupPlans, nextStep, planCounts, queueLine, planLine, planState, startBlock, startRefusal } from "./plans.ts";

const plan = (id: string, over: Partial<LoopPlan> = {}): LoopPlan => ({
  id,
  moduleId: null,
  title: id,
  outcome: "",
  status: "approved",
  proposalId: null,
  priority: 1,
  approvedAt: null,
  ...over
});
const task = (planId: string, order: number, status: TaskStatus, over: Partial<LoopTask> = {}): LoopTask => ({
  id: `${planId}-${order}`,
  planId,
  title: `step ${order}`,
  acceptance: ["ok"],
  persona: "ellis",
  status,
  dependsOn: [],
  order,
  attempts: [],
  openCardId: null,
  ...over
});

describe("plan states", () => {
  it("reads a draft, a running plan, a stuck one and a finished one", () => {
    expect(planState(plan("a", { status: "draft" }), [task("a", 1, "ready")])).toBe("draft");
    expect(planState(plan("a"), [task("a", 1, "done"), task("a", 2, "running")])).toBe("running");
    expect(planState(plan("a"), [task("a", 1, "failed"), task("a", 2, "running")])).toBe("stuck");
    expect(planState(plan("a"), [task("a", 1, "running"), task("a", 2, "needs-you")])).toBe("needs-you");
    expect(planState(plan("a"), [task("a", 1, "done"), task("a", 2, "skipped")])).toBe("done");
    expect(planState(plan("a", { status: "paused" }), [task("a", 1, "ready")])).toBe("paused");
  });

  it("keeps a paused plan paused, with Resume, even while a step runs", () => {
    const p = plan("a", { status: "paused" });
    const tasks = [task("a", 1, "running"), task("a", 2, "ready")];
    expect(planState(p, tasks)).toBe("paused");
    expect(canStart(p, "paused", tasks)).toBe(true);
    // A step waiting on the operator still wins the group, and Resume stays offered.
    const waiting = [task("a", 1, "needs-you"), task("a", 2, "ready")];
    expect(planState(p, waiting)).toBe("needs-you");
    expect(groupPlans([p], waiting)["needs-you"]).toHaveLength(1);
    expect(canStart(p, "needs-you", waiting)).toBe(true);
  });

  it("names the step the loop would start, by dependencies, not order alone", () => {
    const tasks = [task("a", 1, "ready", { dependsOn: ["a-3"] }), task("a", 2, "ready"), task("a", 3, "skipped")];
    expect(nextStep("a", tasks)?.id).toBe("a-1");
    const blocked = [task("a", 1, "ready", { dependsOn: ["a-2"] }), task("a", 2, "running")];
    expect(nextStep("a", blocked)).toBeNull();
    expect(startRefusal(plan("a", { source: { kind: "board" } }))).toMatch(/one step at a time/);
    expect(startRefusal(plan("a", { status: "done" }))).toMatch(/already done/);
  });

  it("ignores withdrawn steps", () => {
    expect(planState(plan("a"), [task("a", 1, "done"), task("a", 2, "failed", { withdrawn: true })])).toBe("done");
  });

  it("offers Start only on plans the operator may start by hand", () => {
    const steps = [task("a", 1, "ready")];
    expect(canStart(plan("a", { status: "draft" }), "draft", steps)).toBe(true);
    expect(canStart(plan("a"), "up-next", steps)).toBe(true);
    expect(canStart(plan("a"), "running", steps)).toBe(false);
    expect(canStart(plan("a", { status: "draft" }), "draft", [])).toBe(false);
    expect(canStart(plan("a", { status: "draft" }), "draft", [task("a", 1, "ready", { acceptance: [] })])).toBe(false);
    expect(planState(plan("a", { status: "paused" }), [task("a", 1, "done")])).toBe("done");
    expect(canStart(plan("a", { status: "paused" }), "done", [task("a", 1, "done")])).toBe(false);
    expect(canStart(plan("a"), "up-next", [task("a", 1, "ready"), task("a", 2, "ready", { acceptance: [] })])).toBe(true);
    expect(canStart(plan("a", { status: "paused", source: { kind: "conversation" } }), "up-next", steps)).toBe(false);
  });

  it("says where a running plan is, by its worker", () => {
    const tasks = [task("a", 1, "done"), task("a", 2, "running"), task("a", 3, "ready")];
    expect(planLine(plan("a"), tasks, "running", (p) => p.toUpperCase())).toBe("ELLIS · step 2 of 3");
    expect(planLine(plan("a", { status: "draft" }), tasks, "draft", String)).toBe("Draft plan · 3 steps");
  });
});

describe("grouping", () => {
  it("puts needs-you first and leaves out finished hand-launched plans", () => {
    const plans = [
      plan("draft", { status: "draft" }),
      plan("run"),
      plan("next"),
      plan("old", { status: "done" }),
      plan("talk", { status: "paused", source: { kind: "conversation" } }),
      plan("talk-live", { status: "paused", source: { kind: "conversation" } })
    ];
    const tasks = [task("draft", 1, "ready"), task("run", 1, "running"), task("next", 1, "ready"), task("old", 1, "done"), task("talk", 1, "done"), task("talk-live", 1, "running")];
    const g = groupPlans(plans, tasks);
    expect(g["needs-you"].map((x) => x.plan.id)).toEqual(["draft"]);
    expect(g.running.map((x) => x.plan.id)).toEqual(["run", "talk-live"]);
    expect(g["up-next"].map((x) => x.plan.id)).toEqual(["next"]);
    expect(g.done.map((x) => x.plan.id)).toEqual(["old", "talk"]);
  });
});

describe("Focus's plan lines", () => {
  it("counts drafts waiting for Start and plans running", () => {
    const plans = [plan("d", { status: "draft" }), plan("empty", { status: "draft" }), plan("r")];
    const tasks = [task("d", 1, "ready"), task("r", 1, "running")];
    expect(planCounts({ plans, tasks })).toEqual({ toStart: [{ id: "d", title: "d" }], running: 1, next: [], finished: { count: 0, latest: [] } });
  });

  it("names finished plans newest first, never one only skipped or one of the board's own", () => {
    const plans = [plan("first"), plan("second"), plan("none"), plan("b", { source: { kind: "board" } })];
    const tasks = [task("first", 1, "done"), task("second", 1, "done"), task("none", 1, "skipped"), task("b", 1, "done")].map((t, i) => ({ ...t, mergedAt: `2026-12-1${i}T00:00:00Z` }));
    const { finished } = planCounts({ plans, tasks });
    expect(finished.count).toBe(2);
    expect(finished.latest.map(({ id }) => id)).toEqual(["second", "first"]);
  });

  it("counts no goal as reached while a step is open or waits to merge", () => {
    const plans = [plan("open", { status: "done" }), plan("unmerged", { status: "done" })];
    const tasks = [task("open", 1, "done"), task("open", 2, "ready"), task("unmerged", 1, "done", { pendingMerges: ["pr-1"] })];
    expect(planCounts({ plans, tasks }).finished).toEqual({ count: 0, latest: [] });
  });

  it("lists the next started plans in queue order, paused ones marked", () => {
    const plans = [plan("b", { priority: 2 }), plan("a", { priority: 1 }), plan("p", { priority: 3, status: "paused" }), plan("run", { priority: 0 })];
    const tasks = [task("a", 1, "ready"), task("b", 1, "ready"), task("p", 1, "ready"), task("run", 1, "running")];
    expect(planCounts({ plans, tasks }).next).toEqual([
      { id: "a", title: "a", paused: false },
      { id: "b", title: "b", paused: false },
      { id: "p", title: "p", paused: true }
    ]);
  });

  it("lists paused plans after waiting ones and counts them apart", () => {
    const plans = [plan("p", { priority: 1, status: "paused" }), plan("a", { priority: 2 })];
    const tasks = [task("p", 1, "ready"), task("a", 1, "ready")];
    const next = planCounts({ plans, tasks }).next;
    expect(next.map((p) => p.id)).toEqual(["a", "p"]);
    expect(queueLine(next)).toBe("1 up next, 1 paused");
    expect(queueLine([{ paused: true }])).toBe("1 paused");
    expect(queueLine([{ paused: false }, { paused: false }])).toBe("2 up next");
  });

  it("doesn't count hand-launched work as a running plan", () => {
    const plans = [plan("talk", { source: { kind: "conversation" } })];
    expect(planCounts({ plans, tasks: [task("talk", 1, "running")] }).running).toBe(0);
  });
});

describe("finishing and starting", () => {
  it("is done only once every step's PRs have merged", () => {
    const paused = plan("p", { status: "paused" });
    expect(planState(paused, [task("p", 1, "done", { pendingMerges: ["pr-1"] })])).toBe("paused");
    expect(planState(paused, [task("p", 1, "done")])).toBe("done");
  });

  it("says why Start isn't offered", () => {
    const draft = plan("d", { status: "draft" });
    expect(startBlock(draft, "draft", [])).toMatch(/No steps yet/);
    expect(startBlock(draft, "draft", [task("d", 1, "ready"), task("d", 2, "ready", { acceptance: [] })])).toMatch(/Step 2 has no "done when"/);
    expect(startBlock(draft, "draft", [task("d", 1, "ready")])).toBeNull();
  });
});

describe("a plan on the back burner", () => {
  const parked = { at: "2026-12-16T18:00:00.000Z", by: "operator" as const, wake: { kind: "someday" as const } };

  it("leaves Focus's plan lines and the queue, offers no Start, and reads as Back burner", () => {
    const draft = plan("d", { status: "draft", parked });
    const queued = plan("q", { priority: 1, parked });
    const paused = plan("p", { status: "paused", priority: 2, parked });
    const other = plan("o", { priority: 3 });
    const tasks = [task("d", 1, "ready"), task("q", 1, "ready"), task("p", 1, "ready"), task("o", 1, "ready")];
    expect(planCounts({ plans: [draft, queued, paused, other], tasks })).toEqual({ toStart: [], running: 0, next: [{ id: "o", title: "o", paused: false }], finished: { count: 0, latest: [] } });
    for (const p of [draft, queued, paused]) {
      const state = planState(p, tasks);
      expect(state).toBe("parked");
      expect(canStart(p, state, tasks)).toBe(false);
      expect(startBlock(p, state, tasks)).toMatch(/back burner/);
      expect(planLine(p, tasks, state, (id) => id)).toBe("Back burner · 1 step");
    }
    // Back again: the state it was parked in.
    expect(planState({ ...paused, parked: null }, tasks)).toBe("paused");
    expect(planState({ ...draft, parked: null }, tasks)).toBe("draft");
  });
});
