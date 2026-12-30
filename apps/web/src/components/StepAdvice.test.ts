/** Issue #3985: Rowan's estimate shows as Arcadia's, only for what the step still lacks, and says so plainly when there is none. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StepEstimateNote } from "./StepAdvice.tsx";
import { NO_MINUTES, NO_RECOMMENDATION } from "../../../../src/loop/stepEstimate.ts";

const at = "2026-12-30T18:00:00Z";
const html = (step: Parameters<typeof StepEstimateNote>[0]["step"]) => renderToStaticMarkup(createElement(StepEstimateNote, { step }));

describe("StepEstimateNote", () => {
  it("marks a proposed recommendation and time as Arcadia's estimate, with where they came from", () => {
    const out = html({ instructions: [{ text: "Choose Stripe (recommended) or PayPal" }], estimate: {
      at, by: "rowan", recommendation: { text: "Choose Stripe", from: "Choose Stripe (recommended) or PayPal" }, minutes: { value: 10, from: "about 10 minutes" }
    } });
    expect(out).toContain("Arcadia&#x27;s estimate: it recommends");
    expect(out).toContain("<strong>Choose Stripe</strong>");
    expect(out).toContain("From the step&#x27;s own words: “Choose Stripe (recommended) or PayPal”");
    expect(out).toContain("About 10 min, Arcadia&#x27;s estimate");
  });

  it("says plainly that there is none", () => {
    const out = html({ instructions: [{ text: "Read the terms." }], estimate: { at, by: "rowan", noRecommendation: NO_RECOMMENDATION, noMinutes: NO_MINUTES } });
    expect(out).toContain("Arcadia has no recommendation for this step");
    expect(out).toContain("Arcadia has no time for this step");
  });

  it("gives way to the operator's own words once recorded, and shows nothing on a done step", () => {
    const estimate = { at, by: "rowan" as const, recommendation: { text: "Stripe", from: "x" }, minutes: { value: 10, from: "y" } };
    expect(html({ minutes: 5, instructions: [{ text: "Choose", recommendation: "PayPal", reason: "Already set up" }], estimate })).toBe("");
    expect(html({ instructions: [{ text: "Choose" }], estimate, doneAt: at })).toBe("");
    expect(html({ instructions: [{ text: "Choose" }] })).toBe("");
  });
});
