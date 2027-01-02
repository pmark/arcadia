/**
 * Plans stopped at the operator's own step (src/loop/operatorSteps.ts
 * stoppedAtYou) count with the open cards by the one rule
 * (apps/web/src/design/attention.ts): the host's weather, portfolio and
 * brief say the same number from the loop's own records.
 */
import "../src/a11y/dom.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLoopSource } from "./loopSource.ts";
import { inWorkOrder, needsYouCount, needsYouNow, portfolioSteps, stepsNeedingYou } from "../src/design/attention.ts";
import { NeedsYou } from "../src/views/Portfolio.tsx";
import { portfolioSummary } from "../src/voice/sentences.ts";
import { frontsOf, needsOf } from "../src/views/one.ts";
import { zenState } from "../src/views/zen.ts";
import { LoopApi } from "../../../src/loop/api.ts";
import { raiseCard } from "../../../src/loop/cards.ts";
import { operatorStepCode, stoppedAtYou } from "../../../src/loop/operatorSteps.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-stopped-"));
  temporary.push(dir);
  return dir;
};

function setup() {
  const state = tempDir();
  const now = new Date("2026-12-28T16:00:00Z");
  const api = new LoopApi(state, {}, () => now);
  api.registerProject({ slug: "shop", title: "Shop", repoPath: tempDir() });
  api.registerProject({ slug: "garden", title: "Garden", repoPath: tempDir() });
  return { api, now, state };
}

/** Build (done), then the operator's step, then two agent steps that wait on it. */
function stoppedPlan(api: LoopApi, slug = "shop", title = "Launch the shop") {
  const plan = api.addPlan(slug, { title, outcome: "The shop is live" });
  const build = api.addTask(slug, { planId: plan.id, title: "Build the shop", acceptance: ["It builds"] });
  const sign = api.addTask(slug, {
    planId: plan.id, title: "Sign the payment form", owner: "operator", dependsOn: [build.id],
    instructions: [{ text: "Open the form and sign it.", minutes: 4 }], acceptance: ["The form is signed"]
  });
  const ship = api.addTask(slug, { planId: plan.id, title: "Ship the shop", acceptance: ["It answers"] });
  api.addTask(slug, { planId: plan.id, title: "Tell the customers", acceptance: ["They know"] });
  api.setPlanStatus(slug, plan.id, "approved");
  api.store.updateProject(slug, (project) => {
    project.tasks.find(({ id }) => id === build.id)!.status = "done";
  }, new Date("2026-12-28T15:00:00Z"));
  return { plan, build, sign, ship };
}

describe("a plan stopped at the operator's own step", () => {
  it("is counted, named with what waits on it, and one tap away", () => {
    const { api } = setup();
    const { plan, sign } = stoppedPlan(api);
    expect(stoppedAtYou(api.getProject("shop"))).toEqual([{
      project: "shop", taskId: sign.id, code: operatorStepCode(sign.id), title: "Sign the payment form",
      plan: { id: plan.id, title: "Launch the shop" }, waiting: { count: 2, next: "Ship the shop" }, minutes: 4
    }]);
    expect(api.stoppedAtYou()).toHaveLength(1);
  });

  it("leaves out paused, held and back-burner plans, a paused project, later steps, and board steps with no plan", () => {
    const { api } = setup();
    // A later operator step behind an agent step that hasn't run: not its turn.
    const later = api.addPlan("garden", { title: "Plant", outcome: "Planted" });
    api.addTask("garden", { planId: later.id, title: "Dig", acceptance: ["Dug"] });
    api.addTask("garden", { planId: later.id, title: "Choose seeds", owner: "operator", instructions: ["Pick"], acceptance: ["Picked"] });
    api.setPlanStatus("garden", later.id, "approved");
    // A draft plan's operator step.
    const draft = api.addPlan("garden", { title: "Fence", outcome: "Fenced" });
    api.addTask("garden", { planId: draft.id, title: "Measure", owner: "operator", instructions: ["Measure"], acceptance: ["Measured"] });
    // A board step with no plan behind it.
    api.importBoard({ title: "Focus", projects: [{ slug: "garden", title: "Garden" }], steps: [{ code: "GARDEN-1", project: "garden", group: "Checks", kind: "you", title: "Water", instructions: ["Water"] }] });
    expect(api.stoppedAtYou()).toEqual([]);

    const { plan, sign } = stoppedPlan(api);
    expect(api.stoppedAtYou().map((s) => s.taskId)).toEqual([sign.id]);
    // Paused plan.
    api.pausePlan("shop", plan.id);
    expect(api.stoppedAtYou()).toEqual([]);
    api.setPlanStatus("shop", plan.id, "approved");
    // Held "for now".
    api.store.updateProject("shop", (p) => { p.tasks.find(({ id }) => id === sign.id)!.onHold = { at: "2026-12-28T15:30:00Z", choice: "Not now" }; }, new Date());
    expect(api.stoppedAtYou()).toEqual([]);
    api.store.updateProject("shop", (p) => { delete p.tasks.find(({ id }) => id === sign.id)!.onHold; }, new Date());
    // Back burner.
    api.parkPlan("shop", plan.id, { wake: { kind: "date", on: "2027-01-05T08:00:00Z" } });
    expect(api.stoppedAtYou()).toEqual([]);
    api.bringBackPlan("shop", plan.id);
    expect(api.stoppedAtYou()).toHaveLength(1);
    // Paused project.
    api.updateSettings("shop", { paused: true });
    expect(stoppedAtYou(api.getProject("shop"))).toEqual([]);
  });

  it("drops out when its Focus Board row is done or parked", () => {
    const { api } = setup();
    const { sign } = stoppedPlan(api);
    api.board();
    const row = api.board().steps.find((s) => s.planTask === sign.id)!;
    expect(stoppedAtYou(api.getProject("shop"), api.board().steps)).toHaveLength(1);
    expect(stoppedAtYou(api.getProject("shop"), [{ ...row, parked: { at: "x", wake: { kind: "date", on: "2027-01-05T08:00:00Z" } } as never }])).toEqual([]);
    expect(stoppedAtYou(api.getProject("shop"), [{ ...row, doneAt: "2026-12-28T15:59:00Z" }])).toEqual([]);
  });

  it("counts once beside an open card, and the host's weather, portfolio, brief, Zen and voice agree", async () => {
    const { api, state, now } = setup();
    const { sign } = stoppedPlan(api);
    stoppedPlan(api, "garden", "Plant the beds");
    // A question about the shop's operator step itself, and one about something else.
    const two = [{ id: "a", label: "Yes", consequence: "Goes on" }, { id: "b", label: "No", consequence: "Stops" }];
    api.store.updateCards((file) => raiseCard(file, { project: "shop", taskId: sign.id, kind: "needs-you", questionKey: "sign-which", title: "Which form?", body: "", options: two }, new Date("2026-12-28T15:10:00Z")));
    api.store.updateCards((file) => raiseCard(file, { project: "garden", taskId: null, kind: "needs-you", questionKey: "colour", title: "Pick a colour", body: "", options: two }, new Date("2026-12-28T15:20:00Z")));

    const source = createLoopSource(api, { conversationsDir: tempDir(), visitsFile: path.join(state, "visits.json"), now: () => now });
    const open = await source.cards({ open: true });
    const portfolio = await source.portfolio();
    // Two cards and one plan stopped at the operator with no card about it (garden's); shop's step is the card.
    expect(needsYouCount(open, portfolioSteps(portfolio))).toBe(3);
    expect(portfolio.projects.find((p) => p.slug === "garden")).toMatchObject({ health: "attention", yourSteps: [{ title: "Sign the payment form", plan: { title: "Plant the beds" } }] });
    expect(portfolio.projects.find((p) => p.slug === "shop")!.yourSteps).toEqual([]);
    // The health mark says how Arcadia is doing, and leaves the number to the badge beside it.
    expect((await source.weather()).line).not.toMatch(/for you|needs? you/);
    const brief = await source.brief!({ timeZone: "UTC" });
    // The count is the device's to say: what was put off is kept there.
    expect(brief.headline).toBe("Good afternoon.");
    expect(brief.needYou).toHaveLength(3);
    // It says the plan stopped at the operator and names what waits on it, whichever line carries it.
    expect(brief.spoken).toMatch(/“Plant the beds”(?: in Garden)? has stopped at (?:your step “Sign the payment form”|it); “Ship the shop” and 1 more step wait on it\./);
    expect(brief.spoken).not.toContain("Next up in Garden: Ship the shop");
    // The brief never ranks again: its first item is the first in the host's shared work order.
    const first = (await source.workPriority!())!.ranked[0];
    expect(brief.lines[1]).toMatch(new RegExp(`^First for you in ${first.project === "shop" ? "Shop" : "Garden"}: `));
    expect(brief.needYou[0].project).toBe(first.project);
    expect(zenState(portfolio, open).sentence).toBe("Three things need you.");
    // Portfolio's Needs you row: the same total, and the stopped plan one tap from its step.
    const row = renderToStaticMarkup(createElement(NeedsYou, { cards: open.filter(needsYouNow), steps: stepsNeedingYou(open, portfolioSteps(portfolio)), portfolio, focusId: null }));
    expect(row).toContain("Needs you: 3 things.");
    expect(row).toContain(portfolio.projects.find((p) => p.slug === "garden")!.yourSteps![0].code);
    const { fronts } = frontsOf(open, await source.workPriority!(), { on: false, waiting: 0 });
    expect(portfolioSummary(portfolio, needsOf(fronts, new Set(), true))).toMatch(/^3 things need you\. First, in /);
  });

  // Issue #3984: in record order the garden's plan comes first, but the shop's frees more, so the shared order leads with it.
  it("is named in the host's shared work order by the brief, the voice and Portfolio alike", async () => {
    const { api, state, now } = setup();
    const shop = stoppedPlan(api);
    const garden = stoppedPlan(api, "garden", "Plant the beds");
    api.addTask("shop", { planId: shop.plan.id, title: "Count the sales", acceptance: ["They are counted"] });
    const source = createLoopSource(api, { conversationsDir: tempDir(), visitsFile: path.join(state, "visits.json"), now: () => now });
    const portfolio = await source.portfolio();
    expect(portfolioSteps(portfolio).map((s) => s.project)).toEqual(["garden", "shop"]);
    const order = (await source.workPriority!())!.ranked;
    const steps = order.filter((item) => item.target.kind === "step");
    expect(steps.map((item) => item.project)).toEqual(["shop", "garden"]);
    const lead = operatorStepCode(shop.sign.id);
    const other = operatorStepCode(garden.sign.id);
    expect(steps[0].target.id).toBe(lead);

    const brief = await source.brief!({ timeZone: "UTC" });
    expect(brief.needYou.map((row) => row.id)).toEqual([lead, other]);
    expect(brief.lines[1]).toMatch(/^First for you in Shop: your step “Sign the payment form”\. “Launch the shop” has stopped at it/);
    expect(brief.spoken).toContain("“Plant the beds” in Garden has stopped at your step");
    const { fronts } = frontsOf([], await source.workPriority!(), { on: false, waiting: 0 });
    expect(portfolioSummary(portfolio, needsOf(fronts, new Set(), true))).toMatch(/^2 things need you\. First, in Shop: Sign the payment form\./);
    expect(zenState(portfolio, [], undefined, false, order).line).toMatch(/^Shop: /);
    const ordered = inWorkOrder(stepsNeedingYou([], portfolioSteps(portfolio)), order);
    const row = renderToStaticMarkup(createElement(NeedsYou, { cards: [], steps: ordered, portfolio, focusId: null }));
    expect(row.indexOf(lead)).toBeGreaterThan(-1);
    expect(row.indexOf(lead)).toBeLessThan(row.indexOf(other));
  });
});
