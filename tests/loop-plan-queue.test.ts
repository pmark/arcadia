import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { nextReadyTask, setPlanStatus } from "../src/loop/model.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-plan-queue-"));
  temporary.push(dir);
  return dir;
}

function setup() {
  const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-13T01:00:00Z"));
  api.registerProject({ slug: "arc", title: "Arcadia", repoPath: tempDir() });
  const make = (title: string) => {
    const plan = api.addPlan("arc", { title, outcome: "x" });
    api.addTask("arc", { planId: plan.id, title: `${title} step`, acceptance: ["ok"] });
    api.setPlanStatus("arc", plan.id, "approved");
    return plan;
  };
  return { api, a: make("A"), b: make("B"), c: make("C") };
}

const titles = (plans: { title: string }[]) => plans.map((p) => p.title);

describe("the plan queue", () => {
  it("moves a plan up, down and to the top, and Autopilot follows the new order", () => {
    const { api, c, a } = setup();
    expect(titles(api.planQueue("arc"))).toEqual(["A", "B", "C"]);
    expect(titles(api.movePlan("arc", c.id, "up"))).toEqual(["A", "C", "B"]);
    expect(titles(api.movePlan("arc", c.id, "top"))).toEqual(["C", "A", "B"]);
    expect(titles(api.movePlan("arc", a.id, "down"))).toEqual(["C", "B", "A"]);
    // The ends are safe: moving the last one down keeps it last.
    expect(titles(api.movePlan("arc", a.id, "down"))).toEqual(["C", "B", "A"]);
    expect(api.getProject("arc").plans.map((p) => [p.title, p.priority])).toEqual([["A", 3], ["B", 2], ["C", 1]]);
    expect(nextReadyTask(api.getProject("arc"))?.plan.title).toBe("C");
  });

  it("moves past a named neighbour, as a view showing part of the queue does", () => {
    const { api, a, c } = setup();
    expect(titles(api.movePlan("arc", c.id, "up", a.id))).toEqual(["C", "A", "B"]);
    expect(() => api.movePlan("arc", c.id, "down", "nope")).toThrow(/isn't in the queue/);
    // A stale view naming a neighbour on the wrong side is refused, not obeyed.
    expect(() => api.movePlan("arc", c.id, "up", api.planQueue("arc")[2].id)).toThrow(/queue changed/);
    expect(titles(api.movePlan("arc", c.id, "down", api.planQueue("arc")[2].id))).toEqual(["A", "B", "C"]);
  });

  it("pauses a started plan so Autopilot skips it, and refuses what can't pause", () => {
    const { api, a } = setup();
    expect(api.pausePlan("arc", a.id).status).toBe("paused");
    expect(nextReadyTask(api.getProject("arc"))?.plan.title).toBe("B");
    expect(() => api.pausePlan("arc", a.id)).toThrow(/only a started plan/);
    // A paused plan keeps its place in the queue.
    expect(titles(api.planQueue("arc"))).toEqual(["A", "B", "C"]);
    // Resuming keeps the first approval time, so the plan keeps its tie-break among equal priorities.
    const first = api.getProject("arc").plans.find((p) => p.id === a.id)!.approvedAt;
    expect(first).toBeTruthy();
    expect(setPlanStatus(api.getProject("arc"), a.id, "approved", new Date("2026-12-14T00:00:00Z")).approvedAt).toBe(first);
  });

  it("leaves done and hand-launched plans out", () => {
    const { api, b } = setup();
    api.store.updateProject("arc", (project) => {
      for (const task of project.tasks.filter((item) => item.planId === b.id)) task.status = "done";
    });
    api.setPlanStatus("arc", b.id, "done");
    expect(titles(api.planQueue("arc"))).toEqual(["A", "C"]);
    expect(() => api.movePlan("arc", b.id, "up")).toThrow(/done/);
  });
});
