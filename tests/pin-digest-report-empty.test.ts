import { describe, expect, it } from "vitest";
import { needsYouUnavailable, reportIsEmpty } from "../src/digests/report.js";

type Report = Parameters<typeof reportIsEmpty>[0];

// reportIsEmpty reads only these three fields, so the rest of the report is cast away.
function report(events: number, items: unknown[], risks: unknown[]): Report {
  return { totals: { events }, needsYou: { items }, risks } as unknown as Report;
}

describe("reportIsEmpty", () => {
  it("is true with no events, no Needs-you items and no risks", () => {
    expect(reportIsEmpty(report(0, [], []))).toBe(true);
  });

  it("is false when exactly one of events, Needs-you items or risks is present", () => {
    expect(reportIsEmpty(report(1, [], []))).toBe(false);
    expect(reportIsEmpty(report(0, [1], []))).toBe(false);
    expect(reportIsEmpty(report(0, [], [{ text: "r" }]))).toBe(false);
  });
});

describe("needsYouUnavailable", () => {
  it("collapses whitespace in the reason and leaves no items or list link", () => {
    expect(needsYouUnavailable("  disk \n  full ")).toEqual({ items: [], unavailable: "disk full", listLink: null });
  });

  it("falls back to unknown error for a blank reason", () => {
    expect(needsYouUnavailable("   ").unavailable).toBe("unknown error");
  });
});
