import { describe, expect, it } from "vitest";
import type { LoopPlan, LoopTask } from "../contract/operator.ts";
import { canRevise, changed, changeStep, editOf, editProblem, moveStep, revisionOf } from "./revise.ts";

const plan = { id: "p", title: "P", outcome: "o", status: "draft", acceptance: ["Works", "Fast"], moduleId: null, proposalId: null, priority: 1, approvedAt: null } as unknown as LoopPlan;
const task = (id: string, order: number, extra: Partial<LoopTask> = {}) =>
  ({ id, planId: "p", title: id.toUpperCase(), acceptance: [`${id}1`], persona: "ellis", status: "ready", dependsOn: [], order, attempts: [], openCardId: null, ...extra }) as LoopTask;
const tasks = [task("b", 2), task("a", 1), task("gone", 3, { withdrawn: true }), task("c", 4)];

describe("the Revise editor", () => {
  it("starts from the live steps in order and sends nothing changed until something is", () => {
    const edit = editOf(plan, tasks);
    expect(edit.acceptance).toBe("Works\nFast");
    expect(edit.steps.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(changed(edit, plan, tasks)).toBe(false);
    expect(editProblem(edit)).toBeNull();
  });

  it("edits, moves and withdraws, and Save sends the kept steps in their new order", () => {
    let edit = editOf(plan, tasks);
    edit = moveStep(edit, "c", "up");
    edit = moveStep(edit, "a", "up"); // the top stays put
    edit = changeStep(edit, "b", { withdrawn: true });
    edit = changeStep(edit, "c", { title: " C new ", criteria: "c1\n\n c2 " });
    edit = { ...edit, acceptance: "Works\n\n" };
    expect(revisionOf(edit)).toEqual({ acceptance: ["Works"], steps: [{ id: "a", title: "A", acceptance: ["a1"] }, { id: "c", title: "C new", acceptance: ["c1", "c2"] }] });
    expect(changed(edit, plan, tasks)).toBe(true);
    // Put back before Save undoes a withdrawal.
    expect(revisionOf(changeStep(edit, "b", { withdrawn: false })).steps.map((s) => s.id)).toEqual(["a", "c", "b"]);
  });

  it("says what the loop would refuse before Save", () => {
    const edit = editOf(plan, tasks);
    expect(editProblem({ ...edit, acceptance: " " })).toMatch(/Done when/);
    expect(editProblem(changeStep(edit, "a", { title: "" }))).toMatch(/Step 1 needs a title/);
    expect(editProblem(changeStep(edit, "b", { criteria: "\n" }))).toMatch(/Step 2 needs at least one criterion/);
    expect(editProblem({ ...edit, steps: edit.steps.map((s) => ({ ...s, withdrawn: true })) })).toMatch(/at least one step/);
  });

  it("is offered only on a draft not owned by a governed document", () => {
    expect(canRevise(plan)).toBe(true);
    expect(canRevise({ ...plan, status: "approved" })).toBe(false);
    expect(canRevise({ ...plan, source: { kind: "governed-plan", path: "docs/plans/x.md", slug: "x" } })).toBe(false);
  });
});
