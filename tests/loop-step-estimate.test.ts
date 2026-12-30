/**
 * Issue #3985: an operator step already waiting with no recommendation or no
 * time gets Rowan's estimate once, from the step's own words, marked as
 * Arcadia's; with nothing to base one on it says so. The step's own words are
 * never replaced, and no card, ping or permission request comes of it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { readBoard, writeBoard } from "../src/loop/board.js";
import { operatorStepCode } from "../src/loop/operatorSteps.js";
import { estimateStep, NO_MINUTES, NO_RECOMMENDATION, SOME_MINUTES } from "../src/loop/stepEstimate.js";

const NOW = new Date("2026-12-30T18:00:00Z");
const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-estimate-"));
  temporary.push(dir);
  return dir;
};

describe("Rowan's estimate from a step's own words", () => {
  it("proposes a recommendation and a time only where the step's words already name them, quoting where", () => {
    const estimate = estimateStep({
      title: "Pick the store category",
      detail: "Your step in the plan \"Ship\". Done when: Education (recommended) is chosen because the game teaches maths.",
      instructions: [{ text: "Open App Store Connect and choose a category, about 5 minutes." }]
    }, NOW);
    expect(estimate).toEqual({
      at: NOW.toISOString(), by: "rowan",
      recommendation: { text: "Education", reason: "the game teaches maths", from: "Done when: Education (recommended) is chosen because the game teaches maths." },
      minutes: { value: 5, from: "Open App Store Connect and choose a category, about 5 minutes." }
    });
    expect(estimateStep({ title: "Choose", instructions: [{ text: "Pick a font. Recommend: Inter because it reads well small" }] }, NOW).recommendation)
      .toEqual({ text: "Inter", reason: "it reads well small", from: "Recommend: Inter because it reads well small" });
    expect(estimateStep({ title: "Call the bank, a 15-minute call" }, NOW).minutes).toEqual({ value: 15, from: "Call the bank, a 15-minute call" });
  });

  it("says plainly when there is nothing to base one on, and invents nothing", () => {
    const none = estimateStep({ title: "Review the pricing page", detail: "Your step in the plan \"Shop\". Done when: It is reviewed", instructions: [{ text: "Read it and say what to change." }] }, NOW);
    expect(none).toEqual({ at: NOW.toISOString(), by: "rowan", noRecommendation: NO_RECOMMENDATION, noMinutes: NO_MINUTES });
    // Words that aren't an effort ("every 5 minutes", "wait 30 minutes") give no time.
    expect(estimateStep({ title: "Check the build every 5 minutes" }, NOW).minutes).toBeUndefined();
    expect(estimateStep({ title: "Look again in 30 minutes" }, NOW).minutes).toBeUndefined();
    expect(estimateStep({ title: "Pick a host. Not recommended: the cheapest" }, NOW).recommendation).toBeUndefined();
    // One part's time is not the whole step's.
    const parts = estimateStep({ title: "Sign up", instructions: [{ text: "Open the page, about 2 minutes" }, { text: "Fill it in" }] }, NOW);
    expect(parts.minutes).toBeUndefined();
    expect(parts.noMinutes).toBe(NO_MINUTES);
    expect(estimateStep({ title: "Sign up", instructions: [{ text: "Open the page", minutes: 2 }, { text: "Fill it in" }] }, NOW).noMinutes).toBe(SOME_MINUTES);
  });

  it("proposes nothing a step already has", () => {
    const has = estimateStep({ title: "Pick (recommended) about 9 minutes", minutes: 4, instructions: [{ text: "Pick", recommendation: "A", reason: "Tested" }] }, NOW);
    expect(has).toEqual({ at: NOW.toISOString(), by: "rowan" });
  });
});

describe("estimates on the Focus Board", () => {
  function waiting() {
    const api = new LoopApi(tempDir(), {}, () => NOW);
    api.registerProject({ slug: "shop", title: "Shop", repoPath: tempDir() });
    const plan = api.addPlan("shop", { title: "Launch the shop", outcome: "Live" });
    const build = api.addTask("shop", { planId: plan.id, title: "Build", acceptance: ["It builds"] });
    const pick = api.addTask("shop", {
      planId: plan.id, title: "Pick the payment provider", owner: "operator", dependsOn: [build.id],
      instructions: [{ text: "Choose Stripe (recommended) or PayPal, about 10 minutes." }], acceptance: ["A provider is chosen"]
    });
    const review = api.addTask("shop", {
      planId: plan.id, title: "Review the terms", owner: "operator", dependsOn: [pick.id],
      instructions: [{ text: "Read the terms." }], acceptance: ["They are read"]
    });
    api.addTask("shop", { planId: plan.id, title: "Ship", acceptance: ["It answers"], dependsOn: [review.id] });
    api.setPlanStatus("shop", plan.id, "approved");
    api.store.updateProject("shop", (project) => {
      project.tasks.find(({ id }) => id === build.id)!.status = "done";
    }, NOW);
    return { api, pick, review };
  }

  it("fills a step prepared before estimates existed, once, beside the operator's own words", () => {
    const { api, pick } = waiting();
    api.board();
    const code = operatorStepCode(pick.id);
    // As on the host: prepared by the first sync (#3977), no estimate yet.
    const old = readBoard(api.store.stateDir)!;
    const row = old.steps.find((step) => step.code === code)!;
    expect(row.preparedAt).toBeTruthy();
    delete row.estimate;
    writeBoard(api.store.stateDir, old);
    const words = structuredClone(row.instructions);
    const cards = api.listCards().length;

    expect(api.refreshIsDue()).toBe(true);
    expect(api.syncOperatorSteps().estimated).toEqual([code]);
    const step = api.board().steps.find((s) => s.code === code)!;
    expect(step.estimate).toMatchObject({
      by: "rowan",
      recommendation: { text: "Choose Stripe", from: "Choose Stripe (recommended) or PayPal, about 10 minutes." },
      minutes: { value: 10 }
    });
    // The operator's words stay exactly as they were: no recommendation or minutes written into them.
    expect(step.instructions).toEqual(words);
    expect(step.minutes).toBeUndefined();
    // Once per step, not on every refresh: nothing more to do, nothing written again.
    const at = step.estimate!.at;
    expect(api.syncOperatorSteps().estimated).toEqual([]);
    expect(api.refreshIsDue()).toBe(false);
    expect(api.board().steps.find((s) => s.code === code)!.estimate!.at).toBe(at);
    // No card, ping or permission request.
    expect(api.listCards().length).toBe(cards);
  });

  it("says so plainly on a later step with nothing to base one on, when its turn comes", () => {
    const { api, pick, review } = waiting();
    api.board();
    api.markOperatorStep("shop", pick.id, true);
    const step = api.board().steps.find((s) => s.code === operatorStepCode(review.id))!;
    expect(step.estimate).toEqual({ at: NOW.toISOString(), by: "rowan", noRecommendation: NO_RECOMMENDATION, noMinutes: NO_MINUTES });
    expect(step.instructions).toEqual([{ text: "Read the terms." }]);
  });
});
