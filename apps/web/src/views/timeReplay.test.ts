import { describe, expect, it } from "vitest";
import { advanceDay, answerDecision, breakDecisions, decisionSummary, startDay, stopDay, suggestedResult } from "./timeReplay.ts";

describe("sample day decisions and stops", () => {
  it("accepts each explicit answer only once and only at the break", () => {
    const [slot, scope] = breakDecisions;
    const focus = startDay("shortened");
    expect(answerDecision(focus, slot.id, 0)).toBe(focus);
    const atBreak = advanceDay(focus);
    expect(atBreak.answers).toEqual({});
    const resolved = answerDecision(atBreak, slot.id, 0);
    const deferred = answerDecision(resolved, scope.id, "defer");
    for (const answer of [0, 1, "defer"] as const) {
      expect(answerDecision(deferred, slot.id, answer)).toBe(deferred);
      expect(answerDecision(deferred, scope.id, answer)).toBe(deferred);
    }
    expect(deferred.answers).toEqual({ [slot.id]: 0, [scope.id]: "defer" });
    const afterBreak = advanceDay(atBreak);
    expect(answerDecision(afterBreak, scope.id, 0)).toBe(afterBreak);
    expect(stopDay(afterBreak, true).answers).toEqual({});
    expect(decisionSummary(scope, undefined)).toMatch(/^Unanswered\. Returns /);
    expect(decisionSummary(scope, "defer")).toMatch(/^Deferred\. Returns /);
  });

  it.each(["shortened", "phone"] as const)("stops the %s replay and carries forward the original decisions", (window) => {
    const [slot] = breakDecisions;
    const focus = startDay(window);
    const atBreak = advanceDay(focus);
    expect(focus.goal).toEqual({ result: suggestedResult, stopAt: window === "shortened" ? "09:45" : "09:05" });
    expect(stopDay(atBreak, true).metGoal).toBe(false);
    const checked = advanceDay(answerDecision(atBreak, slot.id, 1));
    const stopped = stopDay(checked, true);
    expect(stopped).toMatchObject({ phase: "stopped", answers: { [slot.id]: 1 }, metGoal: true });
    expect(advanceDay(stopped)).toBe(stopped);
    expect(stopDay(stopped, false)).toBe(stopped);
    expect(answerDecision(stopped, slot.id, 0)).toBe(stopped);
    expect(stopDay(checked, false).metGoal).toBe(false);
  });

  it("keeps the operator’s own result and honors a stop before the usual break", () => {
    const goal = { result: "Send the revised wording", stopAt: "09:04" };
    const day = startDay("shortened", goal);
    expect(day.naturalBreak).toBe(3);
    expect(day.goal).toEqual(goal);
    const oneMinute = startDay("shortened", { ...goal, stopAt: "09:01" });
    expect(advanceDay(oneMinute)).toMatchObject({ phase: "check", answers: {} });
  });

  it("runs the normal break without a goal and cannot mark it met", () => {
    const focus = startDay("shortened", null);
    const atBreak = advanceDay(focus);
    expect(atBreak).toMatchObject({ phase: "break", goal: null });
    const checked = advanceDay(answerDecision(atBreak, "review-slot", 0));
    expect(stopDay(checked, true)).toMatchObject({ phase: "stopped", goal: null, metGoal: false, answers: { "review-slot": 0 } });
  });
});
