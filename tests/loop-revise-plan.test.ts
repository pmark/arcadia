import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { nextReadyTaskIn } from "../src/loop/model.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-revise-plan-"));
  temporary.push(dir);
  return dir;
}

function setup(inOrder = true) {
  const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-14T01:00:00Z"));
  api.registerProject({ slug: "arc", title: "Arcadia", repoPath: tempDir() });
  const plan = api.draftPlan("arc", {
    title: "Export",
    outcome: "CSV export works",
    acceptance: ["CSV downloads", "Totals match"],
    inOrder,
    steps: [
      { title: "A", acceptance: ["a1"] },
      { title: "B", acceptance: ["b1"] },
      { title: "C", acceptance: ["c1", "c2"] }
    ]
  });
  const steps = () => api.getProject("arc").tasks.filter((t) => t.planId === plan.id);
  const live = () => steps().filter((t) => !t.withdrawn).sort((a, b) => a.order - b.order);
  const ids = Object.fromEntries(steps().map((t) => [t.title, t.id])) as Record<"A" | "B" | "C", string>;
  return { api, plan, steps, live, ids };
}

describe("revising a draft plan in place", () => {
  it("edits steps and Done when, reorders and withdraws, keeping the same plan and step ids", () => {
    const { api, plan, steps, live, ids } = setup();
    const revised = api.revisePlan("arc", plan.id, {
      acceptance: ["CSV downloads in Safari", "  ", "Totals match to the cent"],
      steps: [
        { id: ids.C, title: "C first", acceptance: ["c1"] },
        { id: ids.A, title: "A", acceptance: ["a1", "a2 new"] }
      ]
    });
    expect(revised.id).toBe(plan.id);
    expect(revised.status).toBe("draft");
    expect(api.getProject("arc").plans).toHaveLength(1);
    expect(revised.acceptance).toEqual(["CSV downloads in Safari", "Totals match to the cent"]);
    expect(live().map((t) => [t.title, t.acceptance, t.order])).toEqual([
      ["C first", ["c1"], 1],
      ["A", ["a1", "a2 new"], 2]
    ]);
    // An in-order plan stays in order, in the new order.
    expect(live().map((t) => t.dependsOn)).toEqual([[], [ids.C]]);
    // The step left out is withdrawn: it never runs and holds nothing up.
    const b = steps().find((t) => t.id === ids.B)!;
    expect(b.withdrawn).toBe(true);
    expect(b.status).toBe("skipped");
    api.setPlanStatus("arc", plan.id, "approved");
    expect(nextReadyTaskIn(api.getProject("arc"), plan.id)?.id).toBe(ids.C);
  });

  it("keeps a parallel plan's waits, and refuses an order that puts a step before what it waits on", () => {
    const { api, plan, ids, live } = setup(false);
    api.updateTask("arc", ids.C, { dependsOn: [ids.A] });
    const steps = (order: ("A" | "B" | "C")[]) => order.map((k) => ({ id: ids[k], title: k, acceptance: [`${k.toLowerCase()}1`] }));
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: steps(["C", "A", "B"]) })).toThrow(/waits on "A"; put it after/);
    api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: steps(["B", "A", "C"]) });
    expect(live().map((t) => [t.title, t.dependsOn])).toEqual([["B", []], ["A", []], ["C", [ids.A]]]);
    // Withdrawing what a step waits on lets it go.
    api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: steps(["C", "B"]) });
    expect(live().map((t) => [t.title, t.dependsOn])).toEqual([["C", []], ["B", []]]);
  });

  it("refuses what isn't a draft's to change, and changes nothing when it refuses", () => {
    const { api, plan, ids, steps } = setup();
    const before = JSON.stringify(api.getProject("arc"));
    const ok = { id: ids.A, title: "A", acceptance: ["a1"] };
    expect(() => api.revisePlan("arc", plan.id, { acceptance: [" "], steps: [ok] })).toThrow(/at least one "Done when"/);
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [] })).toThrow(/at least one step/);
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [ok, { id: ids.B, title: "B", acceptance: [""] }] })).toThrow(/needs at least one acceptance criterion/);
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [ok, { ...ok, title: "again" }] })).toThrow(/listed twice/);
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [{ id: "task_nope", title: "X", acceptance: ["x"] }] })).toThrow(/isn't in "Export"/);
    expect(JSON.stringify(api.getProject("arc"))).toBe(before);
    // A withdrawn step can't be named again: it is gone from the draft.
    api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [ok] });
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [ok, { id: ids.B, title: "B", acceptance: ["b1"] }] })).toThrow(/isn't in "Export"/);
    // A started plan is not a draft.
    api.setPlanStatus("arc", plan.id, "approved");
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [ok] })).toThrow(/only a draft plan's steps can be revised/);
    expect(steps().filter((t) => !t.withdrawn)).toHaveLength(1);
  });

  it("refuses to change or withdraw a step whose worker is on it", () => {
    const { api, plan, ids } = setup();
    // A step launched by hand from a draft can be running.
    api.store.updateProject("arc", (p) => {
      p.tasks.find((t) => t.id === ids.B)!.status = "running";
    });
    const all = (bTitle: string) => [
      { id: ids.A, title: "A", acceptance: ["a1"] },
      { id: ids.B, title: bTitle, acceptance: ["b1"] },
      { id: ids.C, title: "C", acceptance: ["c1", "c2"] }
    ];
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: all("B renamed") })).toThrow(/is running; change it after/);
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [all("B")[0]] })).toThrow(/can't be withdrawn while its worker is on it/);
    // Its neighbours' words and the Done when still change.
    expect(api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: all("B") }).acceptance).toEqual(["ok"]);
  });

  it("leaves a plan imported from a governed document to that document", () => {
    const { api, plan, ids } = setup();
    api.store.updateProject("arc", (p) => {
      p.plans.find((x) => x.id === plan.id)!.source = { kind: "governed-plan", path: "docs/plans/export.md", slug: "export" };
    });
    expect(() => api.revisePlan("arc", plan.id, { acceptance: ["ok"], steps: [{ id: ids.A, title: "A", acceptance: ["a1"] }] })).toThrow(/comes from docs\/plans\/export.md/);
  });
});
