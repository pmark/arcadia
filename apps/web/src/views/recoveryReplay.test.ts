import { describe, expect, it } from "vitest";
import { customerChecks, intakeRefs, observations, portfolioRecovery, portfolioRefs, testResults } from "./recoveryReplay.ts";

describe("sample recovery evidence", () => {
  it("matches all passing tests to intake cases and leaves the unconfirmed case assigned", () => {
    expect(testResults.filter(({ passed }) => passed).map(({ id }) => id)).toEqual(intakeRefs);
    const checks = customerChecks(observations, intakeRefs);
    expect(checks.filter(({ status }) => status === "confirmed")).toHaveLength(2);
    expect(checks.filter(({ status }) => status === "open")).toMatchObject([
      { id: "intake-slow", owner: "Private Practice Now release lead", followUp: expect.stringContaining("tomorrow’s 09:00 support check") },
    ]);
  });

  it("deduplicates by case and omits private, missing and incomparable records without hiding any open harm", () => {
    const records = new Map(observations);
    records.set("private-case", { project: "NumberTrek", permitted: false, kind: "customer-check", status: "confirmed", source: "private" });
    const portfolio = portfolioRecovery(records, [...portfolioRefs, "private-case", "missing-case", "midi-open"]);
    expect(portfolio.map(({ project, checks }) => [project, checks.map(({ id, status }) => [id, status])])).toEqual([
      ["Private Practice Now", [["intake-retry", "confirmed"], ["intake-refresh", "confirmed"], ["intake-slow", "open"]]],
      ["MIDI Opener", [["midi-open", "confirmed"]]],
      ["Arcadia", []],
      ["NumberTrek", []],
    ]);
  });
});
