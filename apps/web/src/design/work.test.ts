import { describe, expect, it } from "vitest";
import type { LoopTask } from "../contract/operator.ts";
import { groupWork, quietWords, stuckFor, workState } from "./work.ts";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const attempt = (over: Partial<LoopTask["attempts"][number]> = {}) =>
  ({ id: "a1", persona: "ellis" as const, startedAt: ago(30), endedAt: null, outcome: null, summary: null, links: [], ...over });
const task = (over: Partial<LoopTask>): LoopTask =>
  ({ id: "t", planId: "p", title: "T", acceptance: [], persona: "ellis" as const, status: "ready" as const, dependsOn: [], order: 1, attempts: [], openCardId: null, ...over });

describe("work states", () => {
  it("calls a running worker stuck once it has been silent past stallMinutes", () => {
    const running = task({ status: "running", attempts: [attempt({ startedAt: ago(600) })] });
    expect(workState({ ...running, activeAt: ago(5) }, undefined, NOW)).toBe("working");
    expect(workState({ ...running, activeAt: ago(16) }, undefined, NOW)).toBe("stuck");
    expect(workState({ ...running, activeAt: ago(16) }, { stallMinutes: 30 }, NOW)).toBe("working");
    expect(stuckFor({ ...running, activeAt: ago(120) }, undefined, NOW)).toBe(120);
  });

  it("without a transcript, calls a run past maxRunMinutes stuck, and not before", () => {
    const run = (min: number) => task({ status: "running", attempts: [attempt({ startedAt: ago(min) })] });
    expect(workState(run(300), undefined, NOW)).toBe("working");
    expect(workState(run(400), undefined, NOW)).toBe("stuck");
    expect(workState(run(100), { maxRunMinutes: 60 }, NOW)).toBe("stuck");
  });

  it("tells needs-you from couldn't finish, waiting to merge from done, and keeps the rest", () => {
    expect(workState(task({ status: "needs-you", attempts: [attempt({ outcome: "needs-you" })] }), undefined, NOW)).toBe("needs-you");
    expect(workState(task({ status: "needs-you", attempts: [attempt({ outcome: "failed" })] }), undefined, NOW)).toBe("failed");
    expect(workState(task({ status: "done", pendingMerges: ["https://github.com/o/r/pull/1"] }), undefined, NOW)).toBe("review");
    expect(workState(task({ status: "done", pendingMerges: [] }), undefined, NOW)).toBe("done");
    expect(workState(task({ status: "skipped" }), undefined, NOW)).toBe("set-aside");
    expect(workState(task({}), undefined, NOW)).toBe("next");
  });

  it("groups in the order the operator acts, newest first, leaving withdrawn tasks out", () => {
    const groups = groupWork(
      [
        task({ id: "old-done", status: "done", attempts: [attempt({ endedAt: ago(500) })] }),
        task({ id: "new-done", status: "done", attempts: [attempt({ endedAt: ago(5) })] }),
        task({ id: "run", status: "running", attempts: [attempt()], activeAt: ago(1) }),
        task({ id: "ask", status: "needs-you", attempts: [attempt({ outcome: "needs-you" })] }),
        task({ id: "gone", status: "running", withdrawn: true, attempts: [attempt()] })
      ],
      undefined,
      NOW
    );
    expect(groups.map((g) => g.state)).toEqual(["needs-you", "working", "done"]);
    expect(groups[2].tasks.map((t) => t.id)).toEqual(["new-done", "old-done"]);
  });

  it("says how long in plain words", () => {
    expect(quietWords(20)).toBe("quiet for 20 min");
    expect(quietWords(180)).toBe("quiet for 3 h");
    expect(quietWords(60 * 72)).toBe("quiet for 3 days");
  });
});
