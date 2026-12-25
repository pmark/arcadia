import { describe, expect, it } from "vitest";
import { rankReadyWork, reconstructTurns } from "../src/loop/workPriority.js";
import type { WorkItem } from "../src/loop/workSnapshot.js";

const old = "2026-12-16T00:00:00.000Z";
const recent = "2026-12-19T00:00:00.000Z";

function item(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id, project: id[0], owner: "operator", title: id, cardId: id, evidence: [], freshness: "fresh",
    move: "answer", tasks: [], steps: [], answer: null, firstActionableAt: null, wait: null,
    request: null, consequences: [], heldTaskIds: null, recommendable: true, consequenceAt: null, effortMinutes: null,
    ...patch
  };
}

function* permutations<T>(items: T[]): Generator<T[]> {
  if (items.length === 0) yield [];
  for (const [index, first] of items.entries()) {
    for (const rest of permutations(items.filter((_, i) => i !== index))) yield [first, ...rest];
  }
}

describe("portfolio work order", () => {
  it("excludes ineligible moves and ranks verified impact before age in every input order", () => {
    const items = [
      item("cosmetic choice", { firstActionableAt: old, heldTaskIds: [], effortMinutes: 1 }),
      item("new release blocker", { firstActionableAt: recent, heldTaskIds: ["release"] }),
      item("old release blocker", { firstActionableAt: old, heldTaskIds: ["release"] }),
      item("waiting on a prerequisite", { recommendable: false, heldTaskIds: ["a", "b"] }),
      item("contradictory", { freshness: "contradictory", heldTaskIds: ["a", "b"] })
    ];
    const canonical = rankReadyWork(items, []);
    expect(canonical.ranked.map(({ id }) => id)).toEqual(["old release blocker", "new release blocker", "cosmetic choice"]);
    expect(canonical.ranked[1]).toMatchObject({ effortMinutes: null, explanation: "Unblocks 1 step, ready since 2026-12-19 UTC, effort is unknown." });
    for (const ordered of permutations(items)) expect(rankReadyWork(ordered, [])).toEqual(canonical);
  });

  it("uses known consequence times first, then age, effort and readiness", () => {
    const rank = rankReadyWork([
      item("later consequence", { consequenceAt: recent, firstActionableAt: old, effortMinutes: 1 }),
      item("earliest consequence", { consequenceAt: old }),
      item("short check", { firstActionableAt: old, effortMinutes: 1 }),
      item("long check", { firstActionableAt: old, effortMinutes: 25 }),
      item("unknown effort", { firstActionableAt: old }),
      item("unverified launch", { firstActionableAt: old, effortMinutes: 1, move: "check-launch" }),
      item("young quick check", { firstActionableAt: recent, effortMinutes: 1 })
    ], []);
    expect(rank.ranked.map(({ id }) => id)).toEqual([
      "earliest consequence", "later consequence", "short check", "unverified launch", "long check", "unknown effort", "young quick check"
    ]);
  });

  it("orders durable turns by confirmed time and receipt id, ignores replay echoes and rotates only ties", () => {
    const answers = [
      { id: "1", confirmedAt: old, project: "a" },
      { id: "2", confirmedAt: old, project: "b" },
      { id: "1", confirmedAt: recent, project: "a" }
    ];
    const items = [item("a2"), item("b1"), item("a1")];
    expect(reconstructTurns(answers.reverse()).map(({ project }) => project)).toEqual(["a", "b"]);
    expect(rankReadyWork(items, []).ranked.map(({ id }) => id)).toEqual(["a1", "a2", "b1"]);
    expect(rankReadyWork(items, [answers[2]]).ranked.map(({ id }) => id)).toEqual(["b1", "a1", "a2"]);
    expect(rankReadyWork(items, answers)).toMatchObject({ rotationAvailable: true, ranked: [{ id: "a1" }, { id: "a2" }, { id: "b1" }] });
    expect(rankReadyWork(items, answers, false).rotationAvailable).toBe(false);
  });
});
