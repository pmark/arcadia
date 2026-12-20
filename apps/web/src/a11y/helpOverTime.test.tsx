/**
 * "While this waits" (Zen launchpad plan, step zen-help-over-time, REQ-06):
 * work actually completed, proposals and the operator's remaining steps are
 * three separate lists, and nothing shows before a stage is reached.
 */
import "./dom.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HelpOverTime } from "../components/HelpOverTime.tsx";
import type { HelpProjection } from "../contract/operator.ts";

const ok = { ok: true, detail: "" };
const base: HelpProjection = {
  project: "midi", itemId: "task:midi:t1", requestId: '["midi","task:midi:t1","r1"]', title: "Listen to one MIDI note",
  target: { kind: "step", code: "MIDI-1" }, eligibleMs: 48 * 3_600_000, stage: "alternative", suppressed: null,
  checks: { scope: ok, dependencies: ok, impact: ok, allowance: ok, authorization: { ok: false, detail: "Proposal only" } },
  completed: [], attempts: [],
  proposals: [{ stage: "alternative", kind: "independent-route", text: 'Another route: "Check the manual" can go ahead while this waits.', retains: [], taskId: "t2", revision: "p1" }],
  humanSteps: ["Play one note and listen"],
  gathered: { instructions: [{ text: "Play one note and listen", check: "You hear the note" }, { text: "Open the synth", command: "open -a Synth", materials: ["Headphones"] }], links: ["https://example.com/manual", "javascript:alert(1)"], checks: ["You hear the note"] },
  candidate: null, candidateNote: null, routeNote: null, blockerTaskIds: ["t1"], heldTaskIds: ["t4"], mode: "proposal-only"
};

function sections(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const part = (label: string) => doc.querySelector(`[aria-label="${label}"]`)?.textContent ?? null;
  return { doc, done: part("Done for you"), proposals: part("Proposals"), yours: part("Still yours") };
}

describe("While this waits", () => {
  it("keeps completed work, proposals and the operator's steps apart", () => {
    const { doc, done, proposals, yours } = sections(renderToStaticMarkup(<HelpOverTime help={base} />));
    expect(doc.body.textContent).toContain("Proposals only: nothing starts by itself.");
    expect(done).toContain("Nothing yet.");
    expect(proposals).toContain("Check the manual");
    expect(proposals).not.toContain("Play one note");
    expect(yours).toContain("Play one note and listen");
    expect(yours).not.toContain("Check the manual");
  });

  it("links only web addresses from gathered records", () => {
    const { doc } = sections(renderToStaticMarkup(<HelpOverTime help={base} />));
    const hrefs = [...doc.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["https://example.com/manual"]);
    expect(doc.body.textContent).toContain("alert(1)");
  });

  it("shows finished work separately and says when a result is unknown", () => {
    const help: HelpProjection = {
      ...base,
      attempts: [
        { key: "k1", stage: "smaller-test", taskId: "t3", attemptId: "a1", state: "done", summary: "Prepared a one-note clip" },
        { key: "k2", stage: "alternative", taskId: "t2", attemptId: null, state: "unknown", summary: null }
      ]
    };
    help.completed = [help.attempts[0]];
    const { done, proposals } = sections(renderToStaticMarkup(<HelpOverTime help={help} />));
    expect(done).toContain("Prepared a one-note clip");
    expect(done).toContain("Result unknown, so nothing more starts for this step.");
    expect(proposals).not.toContain("Prepared a one-note clip");
  });

  it("gathers each instruction's command and materials", () => {
    const { doc } = sections(renderToStaticMarkup(<HelpOverTime help={base} />));
    const gathered = doc.querySelector("details")!.textContent;
    expect(gathered).toContain("Have to hand: Headphones");
    expect(doc.querySelector("details code")?.textContent).toBe("open -a Synth");
  });

  it("says plainly when no route or split is verified", () => {
    const note = 'No verified alternative route or split: "Use the result" uses this step\'s result, so it waits for it.';
    const { proposals } = sections(renderToStaticMarkup(<HelpOverTime help={{ ...base, proposals: [], routeNote: note }} />));
    expect(proposals).toContain(note);
    expect(proposals).not.toContain("can go ahead");
  });

  it("shows nothing below two hours or for a suppressed request", () => {
    expect(renderToStaticMarkup(<HelpOverTime help={{ ...base, stage: null, proposals: [], gathered: null }} />)).toBe("");
    expect(renderToStaticMarkup(<HelpOverTime help={{ ...base, stage: null, suppressed: { cause: "cosmetic", reason: "" } }} />)).toBe("");
    expect(renderToStaticMarkup(<HelpOverTime help={undefined} />)).toBe("");
  });
});
