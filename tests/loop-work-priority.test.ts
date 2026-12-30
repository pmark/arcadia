import { describe, expect, it } from "vitest";
import { effortLine, rankReadyWork, reconstructTurns, requestExplanation, waitsOnWords } from "../src/loop/workPriority.js";
import type { WorkItem } from "../src/loop/workSnapshot.js";
import { focusAdvice } from "../apps/web/src/design/focusAdvice.ts";
import { focusDiffers } from "../apps/web/src/views/DayFit.tsx";

const old = "2026-12-16T00:00:00.000Z";
const recent = "2026-12-19T00:00:00.000Z";

function item(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id, project: id[0], owner: "operator", title: id, cardId: id, evidence: [], freshness: "fresh",
    move: "answer", tasks: [], steps: [], answer: null, firstActionableAt: null, wait: null,
    request: null, consequences: [], heldTaskIds: null, recommendable: true, consequenceAt: null, effortMinutes: null,
    effort: null, changes: null, waitsOn: patch.heldTaskIds === undefined ? null : patch.heldTaskIds && [...patch.heldTaskIds].sort(),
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
  it.each([
    { first: {}, next: { heldTaskIds: ["a", "b"] }, triage: true, fact: "Triage levels", values: ["2", "3"] },
    { first: { heldTaskIds: ["a", "b"] }, next: { heldTaskIds: ["a"] }, fact: "Counts of dependent work", values: ["2", "1"] },
    { first: { consequenceAt: old }, next: { consequenceAt: recent }, fact: "Consequence dates", values: ["2026-12-16 00:00:00 UTC", "2026-12-19 00:00:00 UTC"] },
    { first: { firstActionableAt: old }, next: { firstActionableAt: recent }, fact: "Ready-since times", values: ["2026-12-16 00:00:00 UTC", "2026-12-19 00:00:00 UTC"] },
    { first: { effortMinutes: 60 }, next: { effortMinutes: 61 }, fact: "Effort estimates", values: ["60 minutes", "61 minutes"] },
    { first: { heldTaskIds: ["a"] }, next: {}, fact: "Counts of dependent work", values: ["1", "no record"] },
  ])("Focus names the runner-up and both values when $fact decide the host order", ({ first, next, triage, fact, values }) => {
    const levels = triage ? new Map([["Z first", 2], ["A second", 3]] as const) : undefined;
    const { ranked } = rankReadyWork([item("A second", next), item("Z first", first)], [], true, levels);
    expect(ranked.map(({ title }) => title)).toEqual(["Z first", "A second"]);
    expect(focusAdvice(ranked, null).reason).toBe(`${fact} put “Z first” ahead (${values[0]}), with “A second” next (${values[1]}).`);
  });

  it("says what two tied steps share and which rule settled it", () => {
    const levels = new Map([["b1", 2], ["a1", 2]] as const);
    const turns = [{ id: "1", confirmedAt: old, project: "b" }, { id: "2", confirmedAt: recent, project: "a" }];
    const reason = (items: WorkItem[], ...rest: [typeof turns, boolean, typeof levels?]) => focusAdvice(rankReadyWork(items, ...rest).ranked, null).reason;
    expect(reason([item("a1"), item("b1")], turns, true, levels)).toBe(
      "“a1” is next. Both have the same facts on record: triage level 2. Projects take turns, and “b1” belongs to the one that waited longer (last turn 2026-12-16 00:00:00 UTC, against last turn 2026-12-19 00:00:00 UTC).");
    expect(reason([item("a1", { move: "check-launch" }), item("a2")], turns, true)).toBe(
      "“a1” is next. Neither has a recorded fact that sets it apart. “a2” can start now, and the other's launch must be checked first.");
    for (const [items, readable] of [[[item("a1"), item("a2")], true], [[item("a1"), item("b1")], false]] as const) {
      expect(reason([...items], turns, readable)).toContain("Nothing on record decides between them");
    }
  });

  it("says why Focus and the offer for the time there is differ, and nothing when they agree", () => {
    const [focus] = rankReadyWork([item("Review the pilot")], []).ranked;
    expect(focusDiffers(focus, "N6", 60)).toBe("Focus has “Review the pilot” first. How long that takes isn't recorded, so it can't be offered as fitting.");
    expect(focusDiffers({ ...focus, effortMinutes: 90 }, "N6", 60)).toContain("That takes about 90 minutes.");
    expect(focusDiffers({ ...focus, effortMinutes: 20 }, "N6", 60)).toContain("Focus goes by importance");
    expect(focusDiffers({ ...focus, target: { kind: "step", id: "N6" } }, "N6", 60)).toBeNull();
    expect(focusDiffers(undefined, "N6", 60)).toBeNull();
  });

  it("keeps live harm first at low energy and explains both records", () => {
    const { ranked } = rankReadyWork([item("Quick review", { effortMinutes: 1 }), item("Site outage", { outage: "Customers see an error." })], []);
    const advice = focusAdvice(ranked, 5, "low");
    expect(advice.pick?.title).toBe("Site outage");
    expect(advice.reason).toBe("Live outage records put “Site outage” ahead (Customers see an error.), with “Quick review” next (no record).");
    expect(advice.energyReason).toContain("holds at low or usual energy");
  });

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
    expect(canonical.ranked[1]).toMatchObject({ effortMinutes: null, explanation: "“release” waits on it, ready since 2026-12-19 UTC." });
    // Nothing named waits on it, so nothing is said about what waits, never "nothing waits".
    expect(canonical.ranked[2].explanation).toBe("Ready since 2026-12-16 UTC.");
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

  it("says what waits by name, what a pull request changes, and minutes only with their source", () => {
    expect(waitsOnWords([])).toBeNull();
    expect(waitsOnWords(["Ship it"])).toBe("“Ship it” waits on it");
    expect(waitsOnWords(["A", "B"])).toBe("“A” and “B” wait on it");
    expect(waitsOnWords(["A", "B", "C"])).toBe("“A”, “B” and “C” wait on it");
    expect(waitsOnWords(["A", "B", "C", "D", "E"])).toBe("“A”, “B”, “C” and 2 more wait on it");
    expect(waitsOnWords(null)).toBeNull();
    expect(effortLine(null)).toBeNull();
    expect(effortLine({ minutes: 5, from: "instructions" })).toBe("about 5 min, by its instructions");
    expect(effortLine({ minutes: 0, from: "yes-no" })).toBe("under a minute");
    const review = rankReadyWork([item("review", {
      heldTaskIds: ["deploy"], waitsOn: ["Deploy the site"], changes: "Adds a Save button to the intake form.",
      effort: { minutes: 10, from: "instructions" }, effortMinutes: 10
    })], []).ranked[0];
    expect(review).toMatchObject({ waitsOn: ["Deploy the site"], changes: "Adds a Save button to the intake form.", effort: { minutes: 10, from: "instructions" } });
    expect(review.explanation).toBe("“Deploy the site” waits on it, the pull request: Adds a Save button to the intake form, about 10 min, by its instructions.");
    // Plans whose records disagree say so, never "unknown"; with nothing on effort, effort isn't mentioned.
    const disputed = requestExplanation({ waitsOn: null, changes: null, effort: null, consequenceAt: null, actionableAt: null });
    expect(disputed).toBe("Its plan's records disagree, so what waits on it isn't counted.");
    // With nothing on record at all, the line is left out.
    expect(requestExplanation({ waitsOn: [], changes: null, effort: null, consequenceAt: null, actionableAt: null })).toBe("");
    for (const line of [disputed, review.explanation]) expect(line).not.toMatch(/unknown/i);
  });
});
