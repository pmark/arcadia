import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { buildPersonaBrief } from "../src/loop/personas.js";
import { parseWorkerOutcome } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import { endingReport } from "../apps/web/server/taskReports.js";
import { taskStatusWords } from "../apps/web/src/components/TaskRow.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-closeout-"));
  temporary.push(dir);
  return dir;
};

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  results = new Map<string, WorkerOutcome | null>();
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    const id = `w${this.started.length}`;
    this.results.set(id, null);
    return { id };
  }
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    return this.results.get(handle.id) ?? null;
  }
  finish(index: number, outcome: WorkerOutcome): void {
    this.results.set(`w${index}`, outcome);
  }
}

function setup() {
  const now = new Date("2026-12-13T12:00:00Z");
  const api = new LoopApi(tempDir(), { ARCADIA_LOOP: "1" }, () => now);
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
  api.setEnabled(true);
  const launcher = new FakeLauncher();
  const tick = () => api.tick({ launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) });
  return { api, launcher, tick };
}

function plan(api: LoopApi, titles: string[]) {
  const made = api.addPlan("ppn", { title: "Billing v1", outcome: "Invoices go out", module: "Billing" });
  const tasks = titles.map((title) => api.addTask("ppn", { planId: made.id, title, acceptance: [`${title} works`, `${title} is tested`] }));
  api.setPlanStatus("ppn", made.id, "approved");
  return { plan: made, tasks };
}

describe("worker reports", () => {
  it("reads a report and a cause from the outcome line, dropping malformed parts but never the outcome", () => {
    const done = parseWorkerOutcome(JSON.stringify({
      kind: "done", summary: "ok",
      report: { checks: [{ criterion: "A works", met: "yes", evidence: "pnpm test: 12 passed" }, { criterion: "bad", met: "maybe" }], concerns: ["slow on big files", 4], deferred: [] }
    }));
    expect(done).toMatchObject({ kind: "done", report: { checks: [{ criterion: "A works", met: "yes", evidence: "pnpm test: 12 passed" }], concerns: ["slow on big files"] } });
    expect(done?.report).not.toHaveProperty("deferred");
    expect(parseWorkerOutcome(JSON.stringify({ kind: "done", summary: "ok", report: "nope" }))).toEqual({ kind: "done", summary: "ok", links: [] });
    expect(parseWorkerOutcome(JSON.stringify({ kind: "failed", summary: "x", cause: "spec" }))).toMatchObject({ kind: "failed", cause: "spec", retryable: true });
    expect(parseWorkerOutcome(JSON.stringify({ kind: "failed", summary: "x", cause: "cosmic rays" }))).not.toHaveProperty("cause");
  });

  it("asks workers to check fresh, report against each criterion and sort a failure", () => {
    const { api } = setup();
    const { plan: made, tasks } = plan(api, ["A"]);
    const project = api.getProject("ppn");
    const brief = buildPersonaBrief({ project, plan: { ...made, acceptance: ["Invoices send"] }, task: tasks[0], attemptId: "att_1", memoryIndex: null });
    expect(brief).toContain("re-run each check now");
    expect(brief).toContain("The whole plan is done when: Invoices send");
    expect(brief).toMatch(/"report":\{"checks"/);
    expect(brief).toMatch(/cause: code .* spec .* intent .* or blocked/);
  });
});

describe("done, with concerns", () => {
  it("puts doubts on the card title and body, and on the task row", async () => {
    const { api, launcher, tick } = setup();
    plan(api, ["A"]);
    await tick();
    launcher.finish(1, {
      kind: "done", summary: "Built it.",
      report: { checks: [{ criterion: "A works", met: "yes", evidence: "ran it" }, { criterion: "A is tested", met: "partly", evidence: "no test for refunds" }], concerns: ["Rounding may be off for yen"] }
    });
    await tick();
    const card = api.listCards({}).find((item) => item.kind === "done");
    expect(card?.title).toBe("Done, with concerns: A");
    expect(card?.body).toContain("Not fully met (partly): A is tested (no test for refunds)");
    expect(card?.body).toContain("Concern: Rounding may be off for yen");
    const task = api.getProject("ppn").tasks[0];
    expect(task.attempts[0]?.report?.concerns).toEqual(["Rounding may be off for yen"]);
    expect(taskStatusWords(task as never)).toBe("done, with concerns");
  });
});

describe("failure causes", () => {
  it("retries a code failure quietly, but sends a spec failure to the operator at once", async () => {
    const { api, launcher, tick } = setup();
    plan(api, ["A"]);
    await tick();
    launcher.finish(1, { kind: "failed", summary: "Tests fail.", retryable: true, cause: "code" });
    await tick();
    expect(api.getProject("ppn").tasks[0]?.status).not.toBe("needs-you");
    expect(api.listCards({ open: true })).toHaveLength(0);

    const other = setup();
    plan(other.api, ["B"]);
    await other.tick();
    other.launcher.finish(1, { kind: "failed", summary: "The criterion asks for a CSV but the plan says PDF.", retryable: true, cause: "spec" });
    await other.tick();
    const task = other.api.getProject("ppn").tasks[0];
    expect(task.status).toBe("needs-you");
    expect(task.attempts[0]?.cause).toBe("spec");
    const [card] = other.api.listCards({ open: true });
    expect(card?.title).toBe("Step needs changing: B");
    expect(card?.body).toMatch(/^The worker says this step's "Done when" is wrong/);
    expect(card?.recommended).toBe("retry");
  });

  it("recommends setting aside a step that asks for the wrong thing", async () => {
    const { api, launcher, tick } = setup();
    plan(api, ["A"]);
    await tick();
    launcher.finish(1, { kind: "failed", summary: "Nobody uses invoices.", cause: "intent" });
    await tick();
    const [card] = api.listCards({ open: true });
    expect(card).toMatchObject({ title: "Rethink: A", recommended: "skip" });
  });
});

describe("plan close-out", () => {
  it("writes planned against actual once when the last step settles, and saves deferred ideas as proposals", async () => {
    const { api, launcher, tick } = setup();
    const { plan: made } = plan(api, ["A", "B"]);
    await tick();
    launcher.finish(1, {
      kind: "done", summary: "A done.",
      report: { checks: [{ criterion: "1. A works", met: "yes", evidence: "ran it" }, { criterion: "A is tested", met: "yes", evidence: "3 tests" }], decisions: ["Store cents as integers"], deferred: ["Add a currency picker"] }
    });
    await tick();
    expect(api.getProject("ppn").plans[0]?.closeout).toBeUndefined();
    await tick();
    launcher.finish(2, { kind: "done", summary: "B done.", report: { checks: [{ criterion: "B works", met: "no", evidence: "the sandbox is down" }], deviations: ["Used the test gateway"] } });
    await tick();
    const project = api.getProject("ppn");
    const closed = project.plans.find((item) => item.id === made.id)!;
    expect(closed.status).toBe("done");
    const closeout = closed.closeout!;
    expect(closeout.headline).toBe("2 of 2 steps done; 1 concern; 1 idea saved for later.");
    expect(closeout.steps[0]?.checks).toEqual([
      { criterion: "A works", met: "yes", evidence: "ran it" },
      { criterion: "A is tested", met: "yes", evidence: "3 tests" }
    ]);
    // A criterion no worker checked is never drawn as met.
    expect(closeout.steps[1]?.checks[1]).toEqual({ criterion: "B is tested", met: "unchecked", evidence: "" });
    expect(closeout.concerns).toEqual(['B: "B works" not met']);
    expect(closeout.decisions).toEqual(["Store cents as integers"]);
    expect(closeout.steps[1]?.deviations).toEqual(["Used the test gateway"]);
    const idea = project.proposals.find((item) => item.id === closeout.proposalIds[0]);
    expect(idea).toMatchObject({ title: "Add a currency picker", status: "exploring", moduleId: closed.moduleId });

    // Rowan's report of the last ending carries the close-out.
    const task = project.tasks[1];
    const report = endingReport(task, task.attempts.at(-1) as never, [], [], project);
    expect(report.text).toContain("This closed the plan “Billing v1”: 2 of 2 steps done; 1 concern; 1 idea saved for later.");
    expect(report.text).toContain("Not fully met: “B works” (no)");
    expect(report.text).toContain("Did differently: Used the test gateway");
    expect(report.fallback).toContain("finished “B”, with concerns");
  });
});
