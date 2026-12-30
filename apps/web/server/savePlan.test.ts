/**
 * Rowan's draft_plan, end to end on the real loop: the coordinator verb
 * reaches LoopApi.savePlan (the operation behind `arcadia loop save-plan`)
 * through createLoopSource, so a chat's plan is saved and placed exactly as
 * the command does it: agents' and the operator's steps in one plan, placed
 * as a draft, queued, first or on the back burner, read back in Pacific.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LoopApi } from "../../../src/loop/api.ts";
import { createLoopSource } from "./loopSource.ts";
import { createCoordinatorActions, type CoordinatorAction } from "./coordinatorActions.ts";
import type { ConversationMessage } from "../src/contract/operator.ts";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "arcadia-web-save-plan-"));
  temporary.push(dir);
  return dir;
};

/** 10:00 AM Pacific on 2026-12-16. */
const NOW = new Date("2026-12-16T18:00:00Z");

function setup(words: string) {
  const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1" }, () => NOW);
  api.registerProject({ slug: "ppn", title: "PPN", repoPath: tempDir() });
  api.store.writeConfig({ ...api.store.readConfig(), appUrl: "https://mac.tailnet.example" });
  const source = createLoopSource(api, { conversationsDir: tempDir() });
  const calls: string[] = [];
  const spied = new Proxy(source, {
    get: (target, key, receiver) => {
      const value = Reflect.get(target, key, receiver);
      if (key === "savePlan" || key === "draftPlan") calls.push(String(key));
      return value;
    }
  });
  const notes: ConversationMessage[] = [];
  const factory = createCoordinatorActions({
    source: spied,
    log: { append: (m) => void notes.push(m) },
    logFile: join(tempDir(), "coordinator-actions.jsonl"),
    settleMs: 0,
    now: () => NOW
  } as Parameters<typeof createCoordinatorActions>[0]);
  const draft = factory({ slug: "ppn", operatorWords: words }).find((v) => v.name === "draft_plan") as CoordinatorAction;
  return { api, draft, calls, notes };
}

const PLAN = {
  title: "Export to PDF",
  outcome: "Invoices download as PDF.",
  done_when: "A PDF opens for every invoice",
  steps: "ellis | Build the PDF export | PDF opens; Totals match\noperator | Sign the printer terms | Open the vendor's page; Sign the terms\nquinn | Check the PDFs look right | Three invoices compared by eye"
};

describe("Rowan's draft_plan uses loop save-plan", () => {
  it("saves agents' and the operator's steps in one plan, as a draft by default, and reads it back in Pacific", async () => {
    const { api, draft, calls, notes } = setup("Plan the PDF export");
    const out = await draft.run(PLAN);
    expect(calls).toContain("savePlan");
    expect(calls).not.toContain("draftPlan");
    expect(out).toMatch(/^Saved “Export to PDF” \(plan .+\) with 3 steps\./);
    expect(out).toContain("Link: https://mac.tailnet.example/");
    expect(out).toContain("Saved at Wed, Dec 16, 2026, 10:00 AM PST.");
    const project = api.getProject("ppn");
    const plan = project.plans.find((p) => p.title === "Export to PDF")!;
    expect(plan).toMatchObject({ status: "draft", source: { kind: "coordinator" } });
    const tasks = project.tasks.filter((t) => t.planId === plan.id).sort((a, b) => a.order - b.order);
    expect(tasks.map((t) => [t.title, t.owner ?? "agent"])).toEqual([
      ["Build the PDF export", "agent"],
      ["Sign the printer terms", "operator"],
      ["Check the PDFs look right", "agent"]
    ]);
    expect(tasks[1].instructions?.map((i) => i.text)).toEqual(["Open the vendor's page", "Sign the terms"]);
    expect(tasks[2].dependsOn).toEqual([tasks[1].id]);
    // A draft still asks "Start it?", as before.
    expect(api.listCards({ project: "ppn" }).some((c) => c.questionKey === `momentum:asked:${plan.id}`)).toBe(true);
    expect(notes.at(-1)?.parts).toContainEqual({ kind: "ref", ref: { kind: "plan", id: plan.id } });
  });

  it("puts it first with the operator's own words, and keeps them on the plan", async () => {
    const { api, draft } = setup("Save this plan and put it first");
    api.draftPlan("ppn", { title: "Older", outcome: "x", acceptance: ["y"], steps: [{ title: "z", acceptance: ["w"] }] });
    api.setPlanStatus("ppn", api.getProject("ppn").plans[0].id, "approved");
    const out = await draft.run({ ...PLAN, place: "first", quote: "put it first" });
    expect(out).toContain("as queued, first in line");
    const plan = api.getProject("ppn").plans.find((p) => p.title === "Export to PDF")!;
    expect(plan).toMatchObject({ status: "approved", operatorWords: { text: "put it first" } });
    expect(plan.priority).toBeLessThan(api.getProject("ppn").plans.find((p) => p.title === "Older")!.priority);
  });

  it("saves as a draft, and says why, when the quote isn't the operator's", async () => {
    const { api, draft } = setup("Save this plan");
    const out = await draft.run({ ...PLAN, place: "queued", quote: "queue it now" });
    expect(out).toContain("it was saved as a draft");
    expect(out).toMatch(/The quote wasn't used/);
    expect(api.getProject("ppn").plans.find((p) => p.title === "Export to PDF")!.status).toBe("draft");
  });

  it("puts it on the back burner until a date and time, read back exactly in Pacific", async () => {
    const { api, draft } = setup("Park it until the 20th at 9:30");
    const out = await draft.run({ ...PLAN, place: "back-burner", wake: "2026-12-20T09:30", why: "After the holidays" });
    expect(out).toContain("on the back burner (a draft)");
    expect(out).toContain("It comes back at Sun, Dec 20, 2026, 9:30 AM PST, as a draft, and pings once when it does.");
    const plan = api.getProject("ppn").plans.find((p) => p.title === "Export to PDF")!;
    expect(plan.parked).toMatchObject({ wake: { kind: "date" }, why: "After the holidays" });
  });

  it("prepares the operator's future part from the chat before it reaches Focus", async () => {
    const { api, draft } = setup("Save this plan");
    const out = await draft.run({ ...PLAN, steps: PLAN.steps.replace("Open the vendor's page; Sign the terms", "Choose a format | recommend: PDF | why: The printer accepts it; layouts stay intact | minutes: 4 | link: https://print.example/form/2;print;; Sign | minutes: 1") });
    expect(out).not.toContain("is missing");
    expect(api.getProject("ppn").tasks.find((task) => task.owner === "operator")?.instructions).toEqual([
      { text: "Choose a format", recommendation: "PDF", reason: "The printer accepts it; layouts stay intact", minutes: 4, link: "https://print.example/form/2;print" },
      { text: "Sign", minutes: 1 }
    ]);
    expect(api.board().steps).toHaveLength(0);
  });

  it("reads missing details back when a title is all the chat has", async () => {
    const { draft } = setup("Save this plan");
    expect(await draft.run({ ...PLAN, steps: "operator | Sign the terms" })).toContain("“Sign the terms” is missing what to do or decide");
  });

  it("refuses in words and saves nothing when placement is invalid", async () => {
    const { api, draft } = setup("Save this plan");
    expect(await draft.run({ ...PLAN, place: "back-burner" })).toMatch(/^Not done\./);
    expect(await draft.run({ ...PLAN, place: "later" })).toMatch(/^Not done\./);
    expect(await draft.run({ ...PLAN, place: "back-burner", wake: "2020-01-01" })).toMatch(/^Not done\./);
    expect(api.getProject("ppn").plans).toHaveLength(0);
  });
});
