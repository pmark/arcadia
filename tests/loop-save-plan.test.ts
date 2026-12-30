import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { planQueue } from "../src/loop/model.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-save-plan-"));
  temporary.push(dir);
  return dir;
}

const APP = "https://mac.tailnet.example";
/** 10:00 AM Pacific on 2026-12-16. */
const NOW = new Date("2026-12-16T18:00:00Z");
const WORDS = "Queue the export plan, put it first";

function setup(appUrl: string | null = APP) {
  const state = tempDir();
  const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => NOW);
  api.registerProject({ slug: "ppn", title: "PPN", repoPath: tempDir() });
  api.store.writeConfig({ ...api.store.readConfig(), appUrl });
  return { api };
}

function mixedPlan(title = "Export to PDF") {
  return {
    title,
    outcome: "Invoices download as PDF.",
    acceptance: ["A PDF opens for every invoice"],
    steps: [
      { title: "Build the PDF export", acceptance: ["PDF opens", "Totals match"], persona: "ellis" },
      { title: "Sign the printer terms", owner: "operator", instructions: ["Open the vendor's page and sign the terms"] },
      { title: "Check the PDFs look right", acceptance: ["Three invoices compared by eye"], persona: "quinn" }
    ]
  };
}

describe("arcadia loop save-plan: one write that saves and places a plan", () => {
  it("1. takes a plan as JSON and saves it as a draft, with agents' and the operator's steps both kept", () => {
    const { api } = setup();
    const saved = api.savePlan("ppn", { plan: mixedPlan(), place: { to: "draft" } });
    expect(saved.created).toBe(true);
    expect(saved.plan.status).toBe("draft");
    expect(saved.steps.agent.map((s) => s.title)).toEqual(["Build the PDF export", "Check the PDFs look right"]);
    expect(saved.steps.operator.map((s) => s.title)).toEqual(["Sign the printer terms"]);
    const tasks = api.getProject("ppn").tasks.filter((t) => t.planId === saved.plan.id);
    expect(tasks.find((t) => t.title === "Sign the printer terms")).toMatchObject({ owner: "operator", acceptance: ["Done: Sign the printer terms"] });
    // In order: the operator's step waits on the agent's before it, and the next agent's step on it.
    expect(tasks[2].dependsOn).toEqual([tasks[1].id]);
  });

  it("1. queues it, or puts it first, with the operator's words", () => {
    const { api } = setup();
    const other = api.savePlan("ppn", { plan: mixedPlan("Already queued"), place: { to: "queued" }, operatorWords: "queue it" });
    expect(other.plan.status).toBe("approved");
    const first = api.savePlan("ppn", { plan: mixedPlan(), place: { to: "first" }, operatorWords: WORDS });
    expect(first.plan.status).toBe("approved");
    expect(first.plan.operatorWords).toEqual({ text: WORDS, at: NOW.toISOString() });
    expect(planQueue(api.getProject("ppn")).map((p) => p.title)).toEqual(["Export to PDF", "Already queued"]);
    expect(first.reply[0]).toBe('Saved "Export to PDF" in PPN as queued, first in line.');
  });

  it("1. puts it on the back burner with its way back, coming back queued when the words were quoted", () => {
    const { api } = setup();
    const saved = api.savePlan("ppn", { plan: mixedPlan(), place: { to: "back-burner", wake: { kind: "date", on: "2026-12-20T09:30" }, comesBackAs: "queued" }, operatorWords: "Park it till Sunday morning, then queue it" });
    expect(saved.plan.parked?.wake).toEqual({ kind: "date", on: "2026-12-20T17:30:00.000Z" });
    expect(saved.plan.status).toBe("approved");
    expect(planQueue(api.getProject("ppn"))).toEqual([]);
    expect(saved.reply[0]).toBe('Saved "Export to PDF" in PPN on the back burner (queued).');
    expect(saved.reply).toContain("It comes back at Sun, Dec 20, 2026, 9:30 AM PST, as queued, and pings once when it does.");
  });

  it("2. a refusal anywhere saves nothing, and says what is missing", () => {
    const { api } = setup();
    const before = JSON.stringify(api.getProject("ppn"));
    const refusals: [unknown, unknown, RegExp][] = [
      [mixedPlan(), { to: "back-burner" }, /back burner needs its way back/],
      [mixedPlan(), { to: "back-burner", wake: { kind: "date", on: "2026-12-01" } }, /That time has passed/],
      [mixedPlan(), { to: "back-burner", wake: { kind: "room" } }, /already quiet/],
      [mixedPlan(), { to: "somewhere" }, /Say where it goes: draft, queued, first, back-burner/],
      [{ ...mixedPlan(), outcome: "" }, { to: "draft" }, /needs an outcome/],
      [{ ...mixedPlan(), acceptance: undefined }, { to: "draft" }, /"Done when" checks/],
      [{ ...mixedPlan(), steps: [{ title: "Build it", acceptance: [] }] }, { to: "queued" }, /needs at least one acceptance criterion/]
    ];
    for (const [plan, place, reason] of refusals) {
      expect(() => api.savePlan("ppn", { plan, place, operatorWords: WORDS })).toThrow(reason);
      expect(() => api.savePlan("ppn", { plan, place, operatorWords: WORDS })).toThrow(/^Nothing was saved\./);
    }
    expect(JSON.stringify(api.getProject("ppn"))).toBe(before);
  });

  it("reports missing details without refusing a save, guessing, or changing the completion test", () => {
    const { api } = setup();
    const step = { title: "Sign it", owner: "operator", acceptance: ["Signature recorded"] };
    const saved = api.savePlan("ppn", { plan: { ...mixedPlan(), steps: [step] }, place: "queued", operatorWords: WORDS });
    expect(saved.steps.operator[0].missing).toEqual(["what to do or decide", "recommendation", "reason", "minutes", "what it frees", "exact link"]);
    expect(saved.reply.join(" ")).toContain("“Sign it” is missing");
    expect(api.board().steps[0]).toMatchObject({ instructions: [{ text: "Sign it" }] });
    expect(api.board().steps[0].frees).toBeUndefined();
    expect(api.getProject("ppn").tasks[0]).toMatchObject({ acceptance: step.acceptance, status: "ready" });
    expect(api.listCards({ project: "ppn" })).toHaveLength(0);
  });

  it("never gives the time of one part as the time for both", () => {
    const { api } = setup();
    const step = { title: "Sign it", owner: "operator", instructions: [{ text: "Read", minutes: 2, recommendation: "Use PDF" }, "Sign"] };
    const saved = api.savePlan("ppn", { plan: { ...mixedPlan(), steps: [step] }, place: "queued", operatorWords: WORDS });
    expect(saved.steps.operator[0].missing).toEqual(["reason", "minutes", "what it frees", "exact link"]);
    expect(api.board().steps[0].minutes).toBeUndefined();
  });

  it("keeps recorded details when the opening instruction is missing", () => {
    const { api } = setup();
    const link = "https://example.org/print/order/2";
    const step = { title: "Review the order", owner: "operator", instructions: [{ link, minutes: 3 }] };
    const saved = api.savePlan("ppn", { plan: { ...mixedPlan(), steps: [step] }, place: "draft" });
    expect(saved.steps.operator[0].missing).toEqual(["what to do or decide", "recommendation", "reason", "what it frees"]);
    expect(api.getProject("ppn").tasks[0].instructions).toEqual([{ text: step.title, link, minutes: 3 }]);
  });

  it("3. queueing without the operator's own words saves a draft and says why", () => {
    const { api } = setup();
    for (const [title, words] of [["No words", undefined], ["Blank words", "   "]] as const) {
      const saved = api.savePlan("ppn", { plan: mixedPlan(title), place: { to: "first" }, operatorWords: words });
      expect(saved.plan.status).toBe("draft");
      expect(saved.plan.operatorWords).toBeUndefined();
      expect(saved.heldAsDraft).toMatch(/needs the operator's own words/);
      expect(saved.reply.at(-1)).toBe("Queueing needs the operator's own words, quoted with the request; it was saved as a draft.");
    }
  });

  it("4. saving a title that exists updates the draft, never a second plan", () => {
    const { api } = setup();
    const first = api.savePlan("ppn", { plan: mixedPlan(), place: { to: "back-burner", wake: { kind: "someday" } } });
    const changed = { ...mixedPlan("export to pdf"), outcome: "Invoices and receipts download as PDF.", steps: [{ title: "Build both exports", acceptance: ["Both open"] }] };
    const again = api.savePlan("ppn", { plan: changed, place: { to: "queued" }, operatorWords: "now queue the export plan" });
    expect(again.created).toBe(false);
    expect(again.plan.id).toBe(first.plan.id);
    expect(again.plan.parked).toBeUndefined();
    expect(again.plan.status).toBe("approved");
    const project = api.getProject("ppn");
    expect(project.plans).toHaveLength(1);
    expect(project.plans[0].outcome).toBe("Invoices and receipts download as PDF.");
    expect(project.tasks.map((t) => t.title)).toEqual(["Build both exports"]);
    expect(again.reply[0]).toMatch(/^Updated "Export to PDF"/);
  });

  it("4. saving a title that exists is refused when that plan is queued, done or has run", () => {
    const { api } = setup();
    api.savePlan("ppn", { plan: mixedPlan("Queued one"), place: { to: "queued" }, operatorWords: "queue it" });
    expect(() => api.savePlan("ppn", { plan: mixedPlan("Queued one"), place: { to: "draft" } })).toThrow(/already here \(queued\)/);
    const done = api.savePlan("ppn", { plan: mixedPlan("Done one"), place: { to: "draft" } });
    api.store.updateProject("ppn", (project) => {
      for (const task of project.tasks.filter((item) => item.planId === done.plan.id)) task.status = "done";
    });
    api.setPlanStatus("ppn", done.plan.id, "done");
    expect(() => api.savePlan("ppn", { plan: mixedPlan("Done one"), place: { to: "draft" } })).toThrow(/already here \(done\)/);
    const ran = api.savePlan("ppn", { plan: mixedPlan("Ran one"), place: { to: "draft" } });
    api.store.updateProject("ppn", (p) => void (p.tasks.find((t) => t.planId === ran.plan.id)!.status = "failed"));
    expect(() => api.savePlan("ppn", { plan: mixedPlan("Ran one"), place: { to: "draft" } })).toThrow(/already ran/);
    expect(api.getProject("ppn").plans).toHaveLength(3);
  });

  it("5. the reply gives the link, the steps by owner and the exact time in Pacific", () => {
    const { api } = setup();
    const saved = api.savePlan("ppn", { plan: mixedPlan(), place: { to: "draft" } });
    expect(saved.link).toBe(`${APP}/#/p/ppn/plan/${saved.plan.id}`);
    expect(saved.reply).toEqual([
      'Saved "Export to PDF" in PPN as a draft.',
      `Link: ${APP}/#/p/ppn/plan/${saved.plan.id}`,
      "Agents' steps (2):",
      "  1. Build the PDF export (ellis)",
      "  3. Check the PDFs look right (quinn)",
      "Your steps (1):",
      "  2. Sign the printer terms",
      "  “Sign the printer terms” is missing recommendation, reason, minutes, exact link.",
      "Saved at Wed, Dec 16, 2026, 10:00 AM PST."
    ]);
  });

  it("5. without an app address the reply still gives the plan's path in Operator", () => {
    const { api } = setup(null);
    const saved = api.savePlan("ppn", { plan: mixedPlan(), place: { to: "draft" } });
    expect(saved.link).toBeNull();
    expect(saved.reply[1]).toBe(`Link: #/p/ppn/plan/${saved.plan.id} (no app address is set, so this is the path in Operator)`);
  });
});
