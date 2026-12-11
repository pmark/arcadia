import { describe, expect, it } from "vitest";
import type { BoardPrState } from "../contract/operator.ts";
import { boardStepStatus } from "./status.ts";
import { openPrsStatus, prLine, prStatus, stepPrSentence } from "./prs.ts";

const pr = (number: number, extra: Partial<BoardPrState> = {}): BoardPrState => ({
  url: `https://github.com/example/site/pull/${number}`,
  repo: "example/site",
  number,
  title: null,
  state: "open",
  checks: "passing",
  mergeable: "clean",
  mergedAt: null,
  ...extra
});

describe("a step's pull requests in words and status", () => {
  it("maps each state to the one vocabulary", () => {
    expect(prStatus(pr(1))).toEqual({ status: "waiting", word: "To merge" });
    expect(prStatus(pr(1, { checks: "failing" })).status).toBe("failed");
    expect(prStatus(pr(1, { mergeable: "conflicts" })).status).toBe("blocked");
    expect(prStatus(pr(1, { checks: "pending" })).status).toBe("working");
    expect(prStatus(pr(1, { state: "merged" })).status).toBe("done");
    expect(prStatus(pr(1, { state: "unknown" })).status).toBe("unknown");
  });

  it("shows the worst open one, and nothing once all have landed", () => {
    expect(openPrsStatus([pr(1), pr(2, { checks: "failing" }), pr(3, { state: "merged" })])?.word).toBe("Checks failing");
    expect(openPrsStatus([pr(1, { state: "merged" }), pr(2, { state: "closed" })])).toBeNull();
  });

  it("says it plainly", () => {
    expect(prLine(pr(995, { mergeable: "conflicts" }))).toBe("#995 is open: checks pass, has conflicts");
    expect(prLine(pr(1009, { state: "draft", checks: "none", mergeable: "unknown" }))).toBe("#1009 is a draft");
    expect(stepPrSentence({ live: { readAt: "", prs: [pr(12, { state: "merged" }), pr(13, { checks: "pending" })] } })).toBe(
      "#12 merged; #13 is open: checks running, merges cleanly."
    );
    expect(stepPrSentence({ live: null })).toBeNull();
  });

  it("drives an agent step's status unless its worker is busy", () => {
    const live = { readAt: "", prs: [pr(4, { checks: "failing" })] };
    expect(boardStepStatus({ kind: "agent", doneAt: null, task: null, live }).word).toBe("Checks failing");
    expect(boardStepStatus({ kind: "agent", doneAt: "2026-12-11T00:00:00Z", task: null, live }).word).toBe("Done");
    const running = { id: "t", status: "running" as const, persona: "ellis" as const, pendingMerges: [], openCardId: null, attempts: 1, last: null };
    expect(boardStepStatus({ kind: "agent", doneAt: null, task: running, live }).word).toBe("Working");
  });
});
