import { describe, expect, it } from "vitest";
import { fixturePrs } from "../fixtures/prFlow.ts";
import { PR_FLOW_OFF, type FlowPr, type PrFlowView } from "../contract/prFlow.ts";
import { coverOf } from "./cover.ts";

const pr = (extra: Partial<FlowPr>): FlowPr => ({ ...fixturePrs()[0], stage: "checking", owner: "github", move: "wait", checks: "pending", forOperator: true, title: "Bigger photos", ...extra });
const flow = (...prs: FlowPr[]): PrFlowView => ({ ...PR_FLOW_OFF, on: true, canFix: true, prs });
const lights = (view: PrFlowView) => coverOf(view)!.lights.map(({ light }) => light);

describe("the glass over the merge button", () => {
  it("covers only what the operator will merge, and lifts when something is ready", () => {
    expect(coverOf(flow(pr({})))).toMatchObject({ now: "Testing it", title: "Bigger photos", more: 0, fix: null });
    expect(coverOf(flow(pr({ forOperator: undefined })))).toBeNull();
    expect(coverOf(flow(pr({}), pr({ number: 2, stage: "ready", owner: "operator", move: "merge" })))).toBeNull();
    // Ready, but Arcadia's to merge: that lifts nothing.
    expect(coverOf(flow(pr({}), pr({ number: 2, stage: "ready", owner: "arcadia", move: "merge" })))).not.toBeNull();
    expect(coverOf({ ...flow(pr({})), on: false })).toBeNull();
  });

  it("tells about the one nearest to ready, and counts the others", () => {
    expect(coverOf(flow(pr({ number: 3, stage: "needs-review", title: "Later" }), pr({})))).toMatchObject({ title: "Bigger photos", more: 1 });
  });

  it("says who has it at every stage, and never leaves a problem to nobody", () => {
    const at = (extra: Partial<FlowPr>) => coverOf(flow(pr(extra)))!;
    expect(at({ stage: "reviewing", owner: "sage" }).said).toBe("Someone is looking it over to catch mistakes.");
    expect(at({ stage: "needs-review", owner: "sage", move: "review" }).said).toBe("It still needs a second look to catch mistakes.");
    expect(at({ stage: "needs-review", owner: "sage", move: "review", review: { state: "failed", at: "", why: "" } as never })).toMatchObject({ now: "Second look failed", fix: { number: 212 } });
    expect(at({ stage: "needs-fix", owner: "ellis", fixing: true })).toMatchObject({ now: "Fixing it", fix: null });
    expect(at({ stage: "needs-fix", owner: "ellis", move: "fix" })).toMatchObject({ now: "Needs a fix", fix: { number: 212 } });
    expect(at({ stage: "needs-fix", owner: "author", why: "Its author must fix it." }).said).toBe("Its author must fix it.");
    expect(at({ checks: "failing", why: "GitHub isn't starting the checks." })).toMatchObject({ now: "Stuck", said: "GitHub isn't starting the checks." });
    expect(at({ draft: true, stage: "draft", owner: "author", title: "On hold: Bigger photos" }).now).toBe("On hold");
    expect(at({ draft: true, stage: "draft", owner: "author", title: "WIP: Bigger photos" }).now).not.toBe("On hold");
  });

  it("keeps the technical title and reason in details", () => {
    const title = "Update CI on branch loop/task_test";
    const why = "GitHub didn't start the check suite for commit 02bc746.";
    expect(coverOf(flow(pr({ title, why, checks: "failing" })))).toMatchObject({
      title: "A change in progress",
      said: "Something needs attention before this can go ahead.",
      exact: `${title}\n${why}`
    });
  });

  it("lights only what is on record", () => {
    expect(lights(flow(pr({ review: { state: "running", startedAt: "2026-12-27T00:00:00Z" } })))).toEqual(["now", "now", "wait"]);
    expect(lights(flow(pr({ checks: "passing", review: { state: "none" } })))).toEqual(["done", "wait", "wait"]);
    expect(lights(flow(pr({ checks: "failing", review: { state: "blocking", at: "", summary: "" } })))).toEqual(["bad", "bad", "wait"]);
  });
});
