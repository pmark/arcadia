import { describe, expect, it } from "vitest";
import { applyChoice, explainChange, FACTORS, loadChoice, planCycle, plannedDay, recommend, saveChoice } from "./priorityReplay.ts";
import { recheckM3 } from "./timeReplay.ts";

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
};

describe("M4 priority rehearsal", () => {
  it("explains the recommendation with every factor and changes it when one assumption changes", () => {
    const rec = recommend();
    expect(rec.pick.project).toBe("Private Practice Now");
    expect(rec.decidedBy).toBe("customerHarm");
    expect(rec.reasons.map(({ factor }) => factor)).toEqual([...FACTORS]);
    expect(rec.fits).toEqual({ repair: true, beta: true });
    const changed = recommend("clinics-have-fallback");
    expect(changed.pick.project).toBe("MIDI Opener");
    expect(changed.decidedBy).toBe("costOfDelay");
    expect(explainChange("as-recorded", "clinics-have-fallback")).toBe(
      "The recommendation changes to MIDI Opener · Ship the beta milestone this week. Customer harm no longer separates them, so cost of delay decides. Private Practice Now · Approve the intake repair release stays committed and returns at the next planning block, before any new launch.");
    expect(explainChange("as-recorded", "as-recorded")).toMatch(/^The recommendation stays Private Practice Now/);
  });

  it("traces the attractive milestone to its Project vision and the portfolio goal it undermines", () => {
    const { other: beta } = recommend();
    expect(beta.projectVision.reading).toMatch(/serves this vision/);
    expect(beta.portfolioReading).toMatch(/undermines “repair harm before starting a new launch”/);
  });

  it("captures without changing the day, switches with the displaced commitment visible, and never moves the protected block", () => {
    const day = plannedDay();
    const protectedBlock = day.find(({ kind }) => kind === "protected")!;
    const captured = applyChoice(day, { kind: "capture", cycle: 1 });
    expect(captured.day).toEqual(day);
    expect(captured.backBurner).toEqual([{ project: "MIDI Opener", work: "Ship the beta milestone this week", returnsAt: "When the intake repair release ships" }]);
    const switched = applyChoice(day, { kind: "switch", cycle: 1 });
    expect(switched.day.find(({ kind }) => kind === "protected")).toEqual(protectedBlock);
    expect(switched.day.filter(({ changedByYou }) => changedByYou).map(({ work }) => work)).toEqual(["Ship the beta milestone this week", "Review the loop worker PRs"]);
    expect(switched.day.some(({ work }) => work === "Approve the intake repair release")).toBe(false);
    expect(switched.day[0].displaced).toBe("Private Practice Now · Approve the intake repair release · moved by your choice · returns at the next planning block, before any new launch");
    for (const assumption of ["as-recorded", "clinics-have-fallback"] as const) {
      expect(applyChoice(day, { kind: "switch", cycle: 1 }, assumption).day.find(({ kind }) => kind === "protected")).toEqual(protectedBlock);
    }
  });

  it("keeps a deliberate switch through restart and the next planning cycle until released", () => {
    const store = memory();
    saveChoice(store, { kind: "switch", cycle: 1 });
    const restored = loadChoice(store);
    expect(restored).toEqual({ kind: "switch", cycle: 1 });
    const next = planCycle(2, restored);
    expect(next.first.project).toBe("MIDI Opener");
    expect(next.note).toBe("Your switch from planning cycle 1 holds. Arcadia still recommends Private Practice Now first and won’t ask again; release your choice to change it.");
    expect(next.day[0].displaced).toMatch(/^Private Practice Now/);
    expect(planCycle(2, restored, "clinics-have-fallback").note).toMatch(/matches Arcadia’s recommendation/);
    saveChoice(store, null);
    expect(loadChoice(store)).toBeNull();
    expect(planCycle(2, null).first.project).toBe("Private Practice Now");
    store.setItem("arcadia.rehearsal.m4.choice", "{not json");
    expect(loadChoice(store)).toBeNull();
    store.setItem("arcadia.rehearsal.m4.choice", JSON.stringify({ kind: "launch", cycle: 1 }));
    expect(loadChoice(store)).toBeNull();
  });

  it("rechecks M3 from its replay", () => {
    expect(recheckM3()).toBe(true);
  });
});
