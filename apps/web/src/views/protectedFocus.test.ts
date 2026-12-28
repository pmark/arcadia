import { describe, expect, it } from "vitest";
import type { Board, BoardStep, LoopProject } from "../contract/operator.ts";
import { parseProtectedFocus, type ProtectedFocus } from "../client/protectedFocus.ts";
import { otherCommitments, restFacts, restLine, servesOutcome } from "./protectedFocus.ts";

const focus: ProtectedFocus = { kind: "step", id: "A-1", project: "a", title: "Ship it", since: "2026-12-28T10:00:00.000Z" };
const step = (code: string, extra: Partial<BoardStep> = {}): BoardStep => ({ code, project: "a", group: "g", kind: "agent", title: code, detail: "", task: null, ...extra });
const board = (steps: BoardStep[]): Board => ({
  title: "", asOf: null, updatedAt: null, refreshedAt: null, refreshError: null, refresh: { on: false, reason: null, everyMinutes: null },
  projects: [{ slug: "a", title: "Alpha", goal: "", stand: [], registered: true }, { slug: "b", title: "Beta", goal: "", stand: [], registered: true }],
  steps, killed: false, launch: { on: false, reason: null }
});
const project = (plans: Partial<LoopProject["plans"][number]>[], tasks: Partial<LoopProject["tasks"][number]>[]) => ({ plans, tasks }) as unknown as LoopProject;

describe("the outcome a protected step serves", () => {
  it("names its plan's outcome", () => {
    const records = project([{ id: "p", title: "Launch", outcome: "Families can pay.", source: null }], [{ id: "t", planId: "p" }]);
    expect(servesOutcome(focus, step("A-1", { taskId: "t" }), records)).toEqual({ kind: "plan", plan: "Launch", outcome: "Families can pay." });
    expect(servesOutcome(focus, step("A-1"), project([{ id: "p", title: "Launch", outcome: "Families can pay." }], [{ id: "t", planId: "p", boardCode: "A-1" }])).kind).toBe("plan");
  });

  it("says plainly when no plan outcome is recorded, or the plans couldn't be read", () => {
    expect(servesOutcome(focus, step("A-1"), project([], []))).toEqual({ kind: "unknown", why: "No plan outcome is recorded for this step." });
    // The Focus Board's own holding plan is not an outcome the operator chose.
    const held = project([{ id: "board", title: "Focus Board", outcome: "Agent steps launched from the Focus Board.", source: { kind: "board" } }], [{ id: "t", planId: "board" }]);
    expect(servesOutcome(focus, step("A-1", { taskId: "t" }), held).kind).toBe("unknown");
    expect(servesOutcome(focus, step("A-1"), null).kind).toBe("unknown");
  });
});

describe("why the rest can wait", () => {
  const steps = [step("A-1"), step("A-2"), step("B-1", { project: "b", parked: { at: "2026-12-27T00:00:00Z", wake: { kind: "room" } } as BoardStep["parked"] }), step("B-2", { project: "b", doneAt: "2026-12-27T00:00:00Z" })];

  it("counts the other open steps, their recorded returns and the decisions, from the records", () => {
    expect(restLine(restFacts(focus, board(steps), [], []))).toBe("2 other open steps wait, 1 with a recorded return; no decision is open; nothing records a deadline, so none is known to land before you're back.");
  });

  it("names the earliest recorded cost of waiting", () => {
    const ranked = [{ target: { kind: "card", id: "c" }, title: "Pick an email", consequenceAt: "2026-12-29T18:00:00.000Z" }] as never;
    expect(restLine(restFacts(focus, board(steps), [{ id: "c" }] as never, ranked))).toMatch(/^2 other open steps wait, 1 with a recorded return; 1 decision is open; the earliest recorded cost of waiting is Pick an email, /);
  });

  it("says what isn't known instead of calling it calm", () => {
    expect(restLine(restFacts(focus, board([step("A-1"), step("A-2")]), null, null))).toBe("1 other open step waits, 0 with a recorded return; open decisions couldn't be read; whether any of it is due before you're back is unknown.");
    expect(restLine(restFacts(focus, null, [], null), false)).toBe("The other steps couldn't be read; no decision is open; whether any of it is due before you're back is unknown.");
  });

  it("lists every other project's work with who has it and when it comes back, or that it isn't known", () => {
    const rows = otherCommitments(focus, board(steps), []);
    expect(rows).toEqual([
      { slug: "a", title: "Alpha", steps: [{ code: "A-2", title: "A-2", who: "No one recorded", back: "when it comes back isn't recorded" }] },
      { slug: "b", title: "Beta", steps: [{ code: "B-1", title: "B-1", who: "No one recorded", back: "comes back when its project is quiet" }] }
    ]);
  });
});

describe("the stored focus", () => {
  it("reads back only a whole record", () => {
    expect(parseProtectedFocus(JSON.stringify(focus))).toEqual(focus);
    expect(parseProtectedFocus(null)).toBeNull();
    expect(parseProtectedFocus("{")).toBeNull();
    expect(parseProtectedFocus(JSON.stringify({ ...focus, kind: "card" }))).toBeNull();
  });
});
