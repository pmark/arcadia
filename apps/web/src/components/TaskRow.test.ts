import { describe, expect, it } from "vitest";
import type { LoopTask, Persona } from "../contract/operator.ts";
import { taskSentence, taskStatusWords } from "./TaskRow.tsx";

const people = [{ id: "ellis", name: "Ellis" }] as Persona[];
const NOW = Date.parse("2026-12-11T18:00:00Z");
const attempt = (over: Partial<LoopTask["attempts"][number]> = {}) =>
  ({ id: "a1", persona: "ellis" as const, startedAt: "2026-12-11T17:36:00Z", endedAt: null, outcome: null, summary: null, links: [], ...over });
const task = (over: Partial<LoopTask>): LoopTask =>
  ({ id: "t1", planId: "p", title: "Fix the email", acceptance: ["It names the practice"], persona: "ellis" as const, status: "ready" as const, dependsOn: [], order: 1, attempts: [], openCardId: null, ...over });

describe("task rows in words", () => {
  it("says who and what, and the list keeps the whole status", () => {
    expect(taskSentence(task({ status: "running", attempts: [attempt()] }), people, NOW)).toBe("Ellis is working, 24 min");
    expect(taskStatusWords(task({ status: "running", attempts: [attempt()] }), NOW)).toBe("working, 24 min");
    expect(taskSentence(task({}), people, NOW)).toBe("Not started yet");
    expect(taskStatusWords(task({}), NOW)).toBe("not started yet");
    expect(taskSentence(task({ status: "skipped" }), people)).toBe("Set aside");
    expect(taskSentence(task({ attempts: [attempt({ outcome: "failed", endedAt: "x" })] }), people)).toBe("Ready to start again");
  });

  it("says how far along a running worker is from its own list, when it keeps one", () => {
    const running = task({ status: "running", attempts: [attempt()], progress: { done: 2, total: 4, now: "Running the tests" } });
    expect(taskSentence(running, people, NOW)).toBe("Ellis is working: 2 of 4 done, running the tests");
    expect(taskStatusWords({ ...running, progress: { done: 1, total: 3, now: "PR 12 review" } }, NOW)).toBe("working: 1 of 3 done, PR 12 review");
    expect(taskStatusWords({ ...running, progress: { done: 3, total: 3, now: null } }, NOW)).toBe("working: 3 of 3 done");
    // An empty list says nothing more than the time.
    expect(taskStatusWords({ ...running, progress: { done: 0, total: 0, now: null } }, NOW)).toBe("working, 24 min");
  });

  it("tells a failure from a pull request waiting on the operator", () => {
    const pr = "https://github.com/acme/ppn/pull/12";
    expect(taskSentence(task({ status: "needs-you", attempts: [attempt({ outcome: "needs-you", links: [pr] })] }), people)).toMatch(/^Ellis finished; .*12.* is yours to decide$/);
    expect(taskSentence(task({ status: "needs-you", attempts: [attempt({ outcome: "failed", summary: "tests fail", links: [pr] })] }), people)).toBe("Ellis couldn't finish: tests fail");
    expect(taskSentence(task({ status: "needs-you", attempts: [attempt({ outcome: "needs-you" })] }), people)).toBe("Ellis needs you");
  });
});
