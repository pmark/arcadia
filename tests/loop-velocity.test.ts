import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { SIZE_POINTS, VELOCITY_DAYS, sizePoints } from "../src/loop/velocity.js";
import { TASK_SIZES, type TaskSize, type WorkerHandle, type WorkerLauncher, type WorkerOutcome, type WorkerStartRequest } from "../src/loop/types.js";
import { parseStepSizes } from "../apps/web/server/coordinatorActions.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-velocity-"));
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
}

/** A loop whose clock the test moves. Default: Sunday 13 Dec 2026, noon Pacific. */
function setup() {
  const clock = { now: new Date("2026-12-13T20:00:00Z") };
  const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1" }, () => clock.now);
  for (const slug of ["ppn", "arcadia"]) api.registerProject({ slug, title: slug.toUpperCase(), repoPath: tempDir(), settings: { maxStartsPerDay: 50, maxConcurrent: 5 } });
  api.setEnabled(true);
  return { api, clock, at: (iso: string) => (clock.now = new Date(iso)) };
}

/** An approved plan with one task per size (null: unsized), planned at the clock's current time. */
function planned(api: LoopApi, slug: string, title: string, sizes: (TaskSize | null)[]) {
  const plan = api.addPlan(slug, { title, outcome: "Something ships" });
  const tasks = sizes.map((size, i) => api.addTask(slug, { planId: plan.id, title: `${title} ${i + 1}`, acceptance: ["It works"], size }));
  api.setPlanStatus(slug, plan.id, "approved");
  return { plan, tasks };
}

/** Marks a task done with its work merged at `iso` (what the tick records). */
function merged(api: LoopApi, slug: string, taskId: string, iso: string) {
  api.store.updateProject(slug, (project) => {
    const task = project.tasks.find((item) => item.id === taskId)!;
    task.status = "done";
    task.pendingMerges = [];
    task.mergedAt = iso;
  });
}

describe("T-shirt sizes", () => {
  it("has one points table: XS 1, S 2, M 3, L 5, XL 8, and unsized adds nothing", () => {
    expect(TASK_SIZES).toEqual(["XS", "S", "M", "L", "XL"]);
    expect(SIZE_POINTS).toEqual({ XS: 1, S: 2, M: 3, L: 5, XL: 8 });
    expect(Object.isFrozen(SIZE_POINTS)).toBe(true);
    expect(sizePoints("L")).toBe(5);
    expect(sizePoints(null)).toBeNull();
    expect(sizePoints(undefined)).toBeNull();
  });

  it("puts the planner's size on a task and a drafted plan's steps, and leaves unsized ones without one", () => {
    const { api } = setup();
    const plan = api.addPlan("ppn", { title: "Billing", outcome: "Invoices go out" });
    expect(api.addTask("ppn", { planId: plan.id, title: "Export", acceptance: ["CSV downloads"], size: "M" }).size).toBe("M");
    expect(api.addTask("ppn", { planId: plan.id, title: "Typo", acceptance: ["Fixed"] })).not.toHaveProperty("size");
    expect(() => api.addTask("ppn", { planId: plan.id, title: "Huge", acceptance: ["Done"], size: "XXL" as TaskSize })).toThrow(/one of XS, S, M, L, XL/);

    const draft = api.draftPlan("ppn", {
      title: "Velocity", outcome: "See how fast work lands", acceptance: ["A chart shows"],
      steps: [{ title: "Sizes", acceptance: ["Tasks have sizes"], size: "S" }, { title: "Numbers", acceptance: ["API returns"], size: "L" }, { title: "Docs", acceptance: ["Written"] }]
    });
    const steps = api.getProject("ppn").tasks.filter((task) => task.planId === draft.id);
    expect(steps.map((task) => task.size ?? null)).toEqual(["S", "L", null]);
    expect(() => api.draftPlan("ppn", { title: "Bad", outcome: "x", acceptance: ["y"], steps: [{ title: "A", acceptance: ["b"], size: "huge" as TaskSize }] })).toThrow(/Step 1's size must be one of/);
  });

  it("lets the operator change or clear a size in any status, running included", () => {
    const { api } = setup();
    const { tasks } = planned(api, "ppn", "Billing", ["S"]);
    api.store.updateProject("ppn", (project) => (project.tasks[0].status = "running"));
    expect(api.setTaskSize("ppn", tasks[0].id, "xl").size).toBe("XL");
    expect(api.setTaskSize("ppn", tasks[0].id, "none")).not.toHaveProperty("size");
    expect(api.setTaskSize("ppn", tasks[0].id, null)).not.toHaveProperty("size");
    expect(() => api.setTaskSize("ppn", tasks[0].id, "medium")).toThrow(/one of XS, S, M, L, XL, or none/);
  });

  it("reads a governed plan step's size, and a re-import keeps the operator's change", () => {
    const { api } = setup();
    const repo = api.getProject("ppn").repoPath;
    const file = path.join(repo, "plan.md");
    const doc = (size: string) =>
      `---\ntype: plan\nslug: velocity\nmilestone: Velocity\nstatus: active\nactions:\n  - id: a1\n    title: Sizes\n    size: ${size}\n    acceptance_criteria: [Tasks have sizes]\n  - id: a2\n    title: Numbers\n    size: huge\n    acceptance_criteria: [API returns]\n---\n`;
    writeFileSync(file, doc("m"));
    api.importGovernedPlan("ppn", file);
    const [sizes, numbers] = api.getProject("ppn").tasks;
    expect(sizes.size).toBe("M");
    // A size the document gets wrong leaves the step unsized; the step itself still imports.
    expect(numbers).not.toHaveProperty("size");

    api.setTaskSize("ppn", sizes.id, "L");
    writeFileSync(file, doc("S"));
    api.importGovernedPlan("ppn", file);
    expect(api.getProject("ppn").tasks[0].size).toBe("L");
  });

  it("parses the coordinator's draft_plan sizes, one per step", () => {
    expect(parseStepSizes(undefined, 2)).toEqual([null, null]);
    expect(parseStepSizes("  ", 1)).toEqual([null]);
    expect(parseStepSizes("s, M,xl", 3)).toEqual(["S", "M", "XL"]);
    expect(parseStepSizes("S - L", 3)).toEqual(["S", null, "L"]);
    expect(() => parseStepSizes("S, M", 3)).toThrow(/2 sizes for 3 steps/);
    expect(() => parseStepSizes("S, big", 2)).toThrow(/Step 2's size "big"/);
  });
});

describe("velocity", () => {
  it("returns 7 days of planned and merged points, ending today, per Project and for the portfolio", () => {
    const { api, at } = setup();
    at("2026-12-10T18:00:00Z"); // Thu 10 Dec, Pacific
    const ppn = planned(api, "ppn", "Billing", ["M", "L"]); // 8 planned on the 10th
    at("2026-12-12T18:00:00Z");
    planned(api, "arcadia", "Docs", ["XS", "XL"]); // 9 planned on the 12th
    merged(api, "ppn", ppn.tasks[0].id, "2026-12-12T19:00:00Z"); // 3 merged on the 12th
    at("2026-12-13T20:00:00Z");

    const view = api.projectVelocity("ppn");
    expect(view.today).toBe("2026-12-13");
    expect(view.timeZone).toBe("America/Los_Angeles");
    expect(view.days).toHaveLength(VELOCITY_DAYS);
    expect(view.days.map((day) => day.day)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(view.days.find((day) => day.day === "2026-12-10")).toMatchObject({ planned: 8, plannedTasks: 2, merged: 0 });
    expect(view.days.find((day) => day.day === "2026-12-12")).toMatchObject({ planned: 0, merged: 3, mergedTasks: 1 });
    expect(view.thisWeek).toMatchObject({ planned: 8, merged: 3, unsized: 0 });

    const portfolio = api.portfolioVelocity();
    expect(portfolio.project).toBeNull();
    expect(portfolio.days).toHaveLength(VELOCITY_DAYS);
    expect(portfolio.days.find((day) => day.day === "2026-12-12")).toMatchObject({ planned: 9, merged: 3 });
    expect(portfolio.thisWeek).toMatchObject({ planned: 17, merged: 3 });
    // Busiest first: merged points this week.
    expect(portfolio.projects.map((p) => [p.project, p.thisWeek.merged, p.thisWeek.planned])).toEqual([["ppn", 3, 8], ["arcadia", 0, 9]]);
  });

  it("splits days at Pacific midnight, not UTC", () => {
    const { api, at } = setup();
    // 07:30 UTC on the 13th is 23:30 on the 12th in Pacific (PST, UTC-8); 08:30 UTC is 00:30 on the 13th.
    at("2026-12-13T07:30:00Z");
    const late = planned(api, "ppn", "Late", ["S"]);
    at("2026-12-13T08:30:00Z");
    planned(api, "ppn", "Early", ["L"]);
    merged(api, "ppn", late.tasks[0].id, "2026-12-13T07:59:59Z");
    at("2026-12-14T07:59:00Z"); // still Sunday the 13th in Pacific; Monday the 14th in UTC

    const view = api.projectVelocity("ppn");
    expect(view.today).toBe("2026-12-13");
    expect(view.days.at(-1)).toMatchObject({ day: "2026-12-13", planned: 5, merged: 0 });
    expect(view.days.at(-2)).toMatchObject({ day: "2026-12-12", planned: 2, merged: 2 });

    // The same data read in UTC puts both on the 13th: the zone decides the day.
    const utc = api.projectVelocity("ppn", { timeZone: "UTC" });
    expect(utc.today).toBe("2026-12-14");
    expect(utc.days.find((day) => day.day === "2026-12-13")).toMatchObject({ planned: 7, merged: 2 });
  });

  it("keeps 7 calendar days across a daylight-saving change", () => {
    const { api, at } = setup();
    at("2026-03-08T09:30:00Z"); // 01:30 PST, half an hour before clocks go forward on 8 March
    planned(api, "ppn", "Before", ["S"]);
    at("2026-03-08T10:30:00Z"); // 03:30 PDT, the same Pacific day
    planned(api, "ppn", "After", ["M"]);
    at("2026-03-10T06:30:00Z"); // 23:30 PDT on 9 March
    const view = api.projectVelocity("ppn");
    expect(view.days.map((day) => day.day)).toEqual(["2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09"]);
    expect(view.days.find((day) => day.day === "2026-03-08")?.planned).toBe(5);
  });

  it("counts unsized work apart: no points, a task count and the list to size", () => {
    const { api, at } = setup();
    at("2026-12-11T18:00:00Z");
    const { tasks } = planned(api, "ppn", "Mixed", ["M", null, null]);
    merged(api, "ppn", tasks[1].id, "2026-12-12T18:00:00Z");
    at("2026-12-13T20:00:00Z");

    const view = api.projectVelocity("ppn");
    expect(view.days.find((day) => day.day === "2026-12-11")).toMatchObject({ planned: 3, plannedTasks: 3, unsizedPlanned: 2 });
    expect(view.days.find((day) => day.day === "2026-12-12")).toMatchObject({ merged: 0, mergedTasks: 1, unsizedMerged: 1 });
    expect(view.thisWeek).toMatchObject({ planned: 3, merged: 0, plannedTasks: 3, mergedTasks: 1, unsized: 2 });
    expect(view.unsizedTasks.map((task) => task.taskId)).toEqual([tasks[1].id, tasks[2].id]);
    expect(view.sized).toBe(true);

    // Nothing sized: the view says so, so a screen can count tasks instead of showing 0 points.
    const only = api.projectVelocity("arcadia");
    expect(only.sized).toBe(false);
    at("2026-12-13T21:00:00Z");
    planned(api, "arcadia", "Bare", [null]);
    const bare = api.projectVelocity("arcadia");
    expect(bare).toMatchObject({ sized: false, thisWeek: { planned: 0, plannedTasks: 1, unsized: 1 } });
    expect(api.portfolioVelocity().thisWeek.unsized).toBe(3);

    // Sizing one from the list moves it into the points.
    api.setTaskSize("ppn", tasks[2].id, "XL");
    expect(api.projectVelocity("ppn").thisWeek).toMatchObject({ planned: 11, unsized: 1 });
  });

  it("compares this week (last 7 days, today included) with the 7 days before", () => {
    const { api, at } = setup();
    at("2026-11-29T18:00:00Z"); // the day before last week began (30 Nov): not counted
    planned(api, "ppn", "Old", ["XL"]);
    at("2026-12-06T18:00:00Z"); // last week's final day
    const last = planned(api, "ppn", "Last", ["L", "S"]); // 7 planned last week
    merged(api, "ppn", last.tasks[0].id, "2026-12-06T20:00:00Z"); // 5 merged last week
    at("2026-12-07T09:00:00Z"); // 01:00 on Mon 7 Dec Pacific: this week's first day
    const now = planned(api, "ppn", "Now", ["S"]); // 2 planned this week
    merged(api, "ppn", last.tasks[1].id, "2026-12-13T19:00:00Z"); // 2 merged this week
    merged(api, "ppn", now.tasks[0].id, "2026-12-13T19:30:00Z"); // 2 more
    at("2026-12-13T20:00:00Z");

    const view = api.projectVelocity("ppn");
    expect(view.lastWeek).toMatchObject({ planned: 7, merged: 5 });
    expect(view.thisWeek).toMatchObject({ planned: 2, merged: 4 });
    expect(view.change).toEqual({ planned: -5, merged: -1 });
    expect(view.days[0]).toMatchObject({ day: "2026-12-07", planned: 2 });

    const portfolio = api.portfolioVelocity();
    expect(portfolio.lastWeek).toMatchObject({ planned: 7, merged: 5 });
    expect(portfolio.change).toEqual({ planned: -5, merged: -1 });
  });

  it("plans nothing before approval, counts on approval day, and skips withdrawn and unmerged work", () => {
    const { api, at } = setup();
    at("2026-12-08T18:00:00Z");
    const plan = api.addPlan("ppn", { title: "Draft", outcome: "x" });
    const a = api.addTask("ppn", { planId: plan.id, title: "A", acceptance: ["ok"], size: "M" });
    const b = api.addTask("ppn", { planId: plan.id, title: "B", acceptance: ["ok"], size: "S" });
    expect(api.projectVelocity("ppn").thisWeek.planned).toBe(0);
    at("2026-12-11T18:00:00Z");
    api.setPlanStatus("ppn", plan.id, "approved");
    api.store.updateProject("ppn", (project) => {
      const task = project.tasks.find((item) => item.id === b.id)!;
      task.withdrawn = true;
      const open = project.tasks.find((item) => item.id === a.id)!;
      open.status = "done";
      open.pendingMerges = ["https://github.com/o/r/pull/9"];
      open.mergedAt = null;
    });
    at("2026-12-13T20:00:00Z");
    const view = api.projectVelocity("ppn");
    expect(view.days.find((day) => day.day === "2026-12-11")).toMatchObject({ planned: 3, plannedTasks: 1 });
    expect(view.days.find((day) => day.day === "2026-12-08")?.planned).toBe(0);
    expect(view.thisWeek.merged).toBe(0);
  });

  it("records when work merged: at once without a pull request, else when the last one merges", async () => {
    const { api, at } = setup();
    at("2026-12-12T18:00:00Z");
    planned(api, "ppn", "Work", ["S", "M"]);
    const launcher = new FakeLauncher();
    const states = new Map<string, "open" | "merged">([["https://github.com/o/r/pull/1", "open"]]);
    const deps = { launcher, provider: "claude" as const, spendCheck: () => ({ ok: true as const }), mergeCheck: async (url: string) => states.get(url) ?? "unknown" };
    await api.tick(deps);
    launcher.results.set("w1", { kind: "done", summary: "no PR needed" });
    at("2026-12-12T19:00:00Z");
    await api.tick(deps);
    expect(api.getProject("ppn").tasks[0]).toMatchObject({ status: "done", mergedAt: "2026-12-12T19:00:00.000Z" });
    await api.tick(deps);
    expect(launcher.started).toHaveLength(2);
    launcher.results.set("w2", { kind: "done", summary: "opened a PR", links: ["https://github.com/o/r/pull/1"] });
    await api.tick(deps);
    let project = api.getProject("ppn");
    expect(project.tasks[1]).toMatchObject({ status: "done", mergedAt: null, pendingMerges: ["https://github.com/o/r/pull/1"] });

    states.set("https://github.com/o/r/pull/1", "merged");
    at("2026-12-13T18:00:00Z");
    await api.tick(deps);
    project = api.getProject("ppn");
    expect(project.tasks[1]).toMatchObject({ pendingMerges: [], mergedAt: "2026-12-13T18:00:00.000Z" });

    const view = api.projectVelocity("ppn");
    expect(view.days.at(-2)).toMatchObject({ day: "2026-12-12", planned: 5, merged: 2 });
    expect(view.days.at(-1)).toMatchObject({ day: "2026-12-13", merged: 3 });
  });
});
