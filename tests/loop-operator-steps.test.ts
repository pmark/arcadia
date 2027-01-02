import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { boardFile, readBoard, writeBoard } from "../src/loop/board.js";
import { nextReadyTask, operatorStepsDue } from "../src/loop/model.js";
import { operatorStepCode } from "../src/loop/operatorSteps.js";
import { summarizeTick } from "../src/loop/timer.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-opsteps-"));
  temporary.push(dir);
  return dir;
}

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
  async stop(): Promise<boolean> {
    return true;
  }
  finish(index: number, outcome: WorkerOutcome): void {
    this.results.set(`w${index}`, outcome);
  }
}

function setup(slug = "ppn") {
  const state = tempDir();
  const repo = tempDir();
  let now = new Date("2026-12-16T18:00:00Z");
  const advance = (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000));
  const api = new LoopApi(state, { ARCADIA_LOOP: "1" }, () => now);
  api.registerProject({ slug, title: slug === "ppn" ? "PPN" : "Arcadia", repoPath: repo, settings: { maxStartsPerDay: 10, maxConcurrent: 3 } });
  api.setEnabled(true);
  api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 0 });
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }), mergeCheck: async () => "merged" as const };
  const tick = () => api.tick(deps);
  return { api, launcher, deps, tick, repo, advance };
}

/** Build, then the operator's DNS step, then a deploy that needs the DNS. */
function mixedPlan(api: LoopApi) {
  const plan = api.addPlan("ppn", { title: "Launch the site", outcome: "The site is live" });
  const build = api.addTask("ppn", { planId: plan.id, title: "Build the site", acceptance: ["It builds"] });
  const dns = api.addTask("ppn", {
    planId: plan.id,
    title: "Point the domain at the host",
    acceptance: ["The domain resolves to the host"],
    owner: "operator",
    dependsOn: [build.id],
    instructions: [
      { text: "Open the registrar's DNS page.", link: "https://registrar.example.com/dns", minutes: 2 },
      { text: "Add the CNAME record.", command: "www CNAME host.example.net", minutes: 3, check: "dig www.example.com shows host.example.net", undo: "Delete the CNAME record." }
    ]
  });
  // A later agent step with no dependency on the operator's step: it still waits, because it comes after.
  const deploy = api.addTask("ppn", { planId: plan.id, title: "Deploy and smoke-test", acceptance: ["The site answers"] });
  return { plan, build, dns, deploy };
}

describe("operator steps in a plan", () => {
  it.each(["{", '{"schema":"future"}'])("reports committed changes even when Focus is unreadable (%s)", async (raw) => {
    const { api } = setup();
    const plan = api.addPlan("ppn", { title: "Print", outcome: "Order confirmed" });
    const task = api.addTask("ppn", { planId: plan.id, title: "Confirm", owner: "operator", instructions: ["Check order"], acceptance: ["Confirmed"] });
    writeFileSync(boardFile(api.store.stateDir), raw);
    expect(await api.startPlan("ppn", plan.id, null)).toMatchObject({ plan: { status: "approved" }, note: expect.stringContaining("Focus is unavailable") });
    expect(api.markOperatorStep("ppn", task.id, true).status).toBe("done");
    expect(() => api.markOperatorStep("ppn", task.id, false)).toThrow(/Focus is unavailable/);
    expect(api.getProject("ppn").tasks[0].status).toBe("done");
  });

  it("prepares old waiting rows once, keeps ticks and rewrites, and reads the next name live", () => {
    const { api, advance } = setup();
    const { plan, build, dns, deploy } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    api.store.updateProject("ppn", (project) => {
      project.tasks.find((task) => task.id === build.id)!.status = "done";
    }, advance(1));
    const code = operatorStepCode(dns.id);
    expect(api.board().steps[0].frees).toBe(deploy.title);
    const old = readBoard(api.store.stateDir)!;
    const step = old.steps[0];
    delete step.preparedAt;
    delete step.minutes;
    step.checked = [0];
    step.instructions = [{ text: "Check first", minutes: 1 }, { text: "Choose | recommend: A | why: Already verified | minutes: 2 | link: https://example.org/choose" }];
    writeBoard(api.store.stateDir, old);
    const before = api.getProject("ppn").tasks;
    expect(api.refreshIsDue()).toBe(true);
    api.refreshDue();
    const row = api.board().steps[0];
    expect(row).toMatchObject({ checked: [0], minutes: 3, instructions: [{ text: "Check first" }, { text: "Choose", recommendation: "A", reason: "Already verified", link: "https://example.org/choose" }] });
    expect(row.doneAt).toBeFalsy();
    expect(api.getProject("ppn").tasks).toEqual(before);
    advance(1);
    expect(api.refreshIsDue()).toBe(false);
    expect(api.syncOperatorSteps().prepared).toEqual([]);
    api.reviseBoardStep(code, { title: "My correction", instructions: [{ text: "Open my page", minutes: 6 }], why: "New page", by: "operator" });
    const edited = readBoard(api.store.stateDir)!;
    delete edited.steps[0].preparedAt;
    writeBoard(api.store.stateDir, edited);
    api.store.updateProject("ppn", (project) => {
      project.tasks.find((task) => task.id === deploy.id)!.withdrawn = true;
    }, advance(1));
    const kept = api.board().steps[0];
    expect(kept).toMatchObject({ title: "My correction", instructions: [{ text: "Open my page", minutes: 6 }], minutes: 6, revisions: edited.steps[0].revisions });
    expect(kept.frees).toBeUndefined();
    expect(api.refreshIsDue()).toBe(false);
  });

  it("2026-12-18: status, tick log and Operator put M0.6's six waiting tasks ahead of a final phone step", async () => {
    const { api, launcher, tick } = setup("arcadia");
    const old = api.addPlan("arcadia", { title: "Phone setup", outcome: "Phone ready" });
    api.addTask("arcadia", { planId: old.id, title: "Check the phone", owner: "operator", instructions: ["Open the app"], acceptance: ["It opens"] });
    api.setPlanStatus("arcadia", old.id, "approved");

    const plan = api.addPlan("arcadia", { title: "Arcadia Vision Board · Nothing is lost", outcome: "Vision in every brief" });
    const add = (title: string, ...dependsOn: string[]) => api.addTask("arcadia", { planId: plan.id, title, dependsOn, acceptance: ["Verified"] });
    let previous = add("M0.6 · Prove the vision");
    for (let i = 1; i <= 6; i++) previous = add(`Follow-up ${i}`, previous.id);
    api.setPlanStatus("arcadia", plan.id, "approved");
    await tick();
    launcher.finish(1, {
      kind: "needs-you", summary: "Waiting", question: "Use this vision?", questionKey: "vision",
      options: [{ id: "yes", label: "Yes", consequence: "Use it" }, { id: "no", label: "No", consequence: "Revise it" }], recommended: "yes"
    });
    const report = await tick();
    const reason = '6 tasks wait for “M0.6 · Prove the vision”, which needs you.';
    expect(api.status().projects[0].blockedBy).toBe(reason);
    expect(summarizeTick(report)).toContain(`arcadia: ${reason}`);
    const { createLoopSource } = await import("../apps/web/server/loopSource.ts");
    const portfolio = await createLoopSource(api, { conversationsDir: tempDir() }).portfolio();
    expect(portfolio.projects[0]).toMatchObject({ summary: reason, summaryIsWait: true });
    expect(operatorStepsDue(api.getProject("arcadia"))[0].task.title).toBe("Check the phone");
  });

  it("counts a shared descendant once per blocker and includes implicit waits for operator steps", () => {
    const { api } = setup();
    const { plan, build } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    const other = api.addPlan("ppn", { title: "Site", outcome: "Site ready" });
    const add = (title: string, ...dependsOn: string[]) => api.addTask("ppn", { planId: other.id, title, dependsOn, acceptance: ["Verified"] });
    const failed = add("Build");
    const question = add("Pick a colour");
    const left = add("Header", failed.id, question.id);
    const right = add("Footer", failed.id);
    add("Page", left.id, right.id);
    api.setPlanStatus("ppn", other.id, "approved");
    const project = api.getProject("ppn");
    project.tasks.find((t) => t.id === build.id)!.status = "done";
    project.tasks.find((t) => t.id === failed.id)!.status = "failed";
    project.tasks.find((t) => t.id === question.id)!.status = "needs-you";
    api.store.writeProject(project);
    expect(api.listProjects()[0].blockedBy).toBe(
      '3 tasks wait for “Build”, which failed. 2 tasks wait for “Pick a colour”, which needs you. 1 task waits for your step “Point the domain at the host”.'
    );
  });

  it("1. a step can belong to the operator, each instruction with an optional command or link, minutes, a check and an undo", () => {
    const { api } = setup();
    const { dns } = mixedPlan(api);
    expect(dns.owner).toBe("operator");
    expect(dns.instructions).toEqual([
      { text: "Open the registrar's DNS page.", link: "https://registrar.example.com/dns", minutes: 2 },
      { text: "Add the CNAME record.", command: "www CNAME host.example.net", minutes: 3, check: "dig www.example.com shows host.example.net", undo: "Delete the CNAME record." }
    ]);
    const plan = api.getProject("ppn").plans[0];
    expect(() => api.addTask("ppn", { planId: plan.id, title: "Bare", acceptance: ["x"], owner: "operator" })).toThrow(/at least one instruction/);
    expect(() => api.addTask("ppn", { planId: plan.id, title: "Insecure", acceptance: ["x"], owner: "operator", instructions: [{ text: "Go", link: "http://plain.example.com" }] })).toThrow(/https/);
    expect(() => api.addTask("ppn", { planId: plan.id, title: "Odd", acceptance: ["x"], owner: "operator", instructions: [{ text: "Go", minutes: -1 }] })).toThrow(/minutes/);
    expect(() => api.addTask("ppn", { planId: plan.id, title: "Agent", acceptance: ["x"], instructions: ["Go"] })).toThrow(/operator's own steps/);
    // An agent step carries no owner at all, so saved projects read the same.
    expect(api.getProject("ppn").tasks.find((task) => task.title === "Build the site")?.owner).toBeUndefined();
  });

  it("2. no worker starts for it; it shows on Focus as theirs when its turn comes; only the operator marks it done", async () => {
    const { api, launcher, deps, tick } = setup();
    const { plan, build, dns } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    // Not its turn while the build is still to do: nothing on the board yet.
    expect(api.board().steps.some((step) => step.planTask === dns.id)).toBe(false);

    await tick();
    expect(launcher.started.map((start) => start.task.id)).toEqual([build.id]);
    launcher.finish(1, { kind: "done", summary: "Built." });
    await tick();
    // Its turn came: no worker for it, a "you" step on the Focus Board instead.
    await tick();
    expect(launcher.started).toHaveLength(1);
    const step = api.board().steps.find((item) => item.planTask === dns.id);
    expect(step).toMatchObject({ code: operatorStepCode(dns.id), kind: "you", project: "ppn", title: "Point the domain at the host", minutes: 5, task: null });
    expect(step?.instructions?.[1]).toMatchObject({ check: "dig www.example.com shows host.example.net", undo: "Delete the CNAME record." });
    // One step on the board however often it is read or ticked.
    await tick();
    expect(api.board().steps.filter((item) => item.planTask === dns.id)).toHaveLength(1);
    expect(api.status().projects[0].blockedBy).toMatch(/your step “Point the domain at the host”/);

    // Every way to start a worker refuses it.
    await expect(api.launchTask("ppn", dns.id, deps)).rejects.toThrow(/your own step/);
    await expect(api.launchBoardStep(step!.code, deps)).rejects.toThrow(/yours to do/);
    expect(launcher.started).toHaveLength(1);
    expect(api.getProject("ppn").tasks.find((task) => task.id === dns.id)?.status).toBe("ready");

    // Only the operator's mark makes it done; an agent's step can't be marked that way.
    expect(() => api.markOperatorStep("ppn", build.id, true)).toThrow(/agent's step/);
    api.markBoardStep(step!.code, { done: true });
    expect(api.getProject("ppn").tasks.find((task) => task.id === dns.id)?.status).toBe("done");
    expect(api.board().steps.find((item) => item.planTask === dns.id)?.doneBy).toBe("operator");
  });

  it("3. agent steps after an operator step wait for it, then start once it is marked done", async () => {
    const { api, launcher, tick } = setup();
    const { plan, dns, deploy } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "done", summary: "Built." });
    await tick();
    // Three workers may run at once and the deploy names no dependency, yet it waits for the operator's step.
    await tick();
    await tick();
    expect(launcher.started).toHaveLength(1);
    expect(nextReadyTask(api.getProject("ppn"))).toBeNull();
    expect(operatorStepsDue(api.getProject("ppn")).map((due) => due.task.id)).toEqual([dns.id]);

    api.markOperatorStep("ppn", dns.id, true);
    expect(api.board().steps.find((item) => item.planTask === dns.id)?.doneAt).toBeTruthy();
    await tick();
    expect(launcher.started.map((start) => start.task.id)).toEqual([launcher.started[0].task.id, deploy.id]);
    launcher.finish(2, { kind: "done", summary: "Deployed." });
    await tick();
    expect(api.getProject("ppn").plans[0].status).toBe("done");
  });

  it("lets the operator take their step back before later work starts, and let it go so the plan moves on", async () => {
    const { api, launcher, tick } = setup();
    const { plan, dns, deploy } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "done", summary: "Built." });
    await tick();
    const code = operatorStepCode(dns.id);
    api.board();
    api.markBoardStep(code, { done: true });
    api.markBoardStep(code, { done: false });
    expect(api.getProject("ppn").tasks.find((task) => task.id === dns.id)?.status).toBe("ready");
    expect(api.board().steps.find((item) => item.code === code)?.doneAt).toBeNull();
    api.markBoardStep(code, { letGo: { why: "The domain is already pointed." } });
    expect(api.getProject("ppn").tasks.find((task) => task.id === dns.id)?.status).toBe("skipped");
    await tick();
    expect(launcher.started.at(-1)?.task.id).toBe(deploy.id);
  });

  it("Issue 3719: a plan step marked done twice keeps its first finish time on the board and the plan; reopen and finish again records a new one", async () => {
    const { api, launcher, tick, advance } = setup();
    const { plan, dns } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "done", summary: "Built." });
    await tick();
    const code = operatorStepCode(dns.id);
    api.board();
    const boardStep = () => api.board().steps.find((item) => item.code === code);
    const task = () => api.getProject("ppn").tasks.find((item) => item.id === dns.id);

    const firstAt = advance(1).toISOString();
    api.markBoardStep(code, { done: true });
    expect(boardStep()).toMatchObject({ doneAt: firstAt, doneBy: "operator" });
    expect(task()).toMatchObject({ status: "done", operatorCompletedAt: firstAt });

    // The same request replayed later: neither the board nor the plan step moves.
    advance(1);
    api.markBoardStep(code, { done: true });
    expect(boardStep()).toMatchObject({ doneAt: firstAt, doneBy: "operator" });
    expect(task()).toMatchObject({ status: "done", operatorCompletedAt: firstAt });

    // Reopened on purpose, then finished again: a fresh finish time on both.
    advance(1);
    api.markBoardStep(code, { done: false });
    expect(boardStep()?.doneAt).toBeNull();
    expect(task()?.status).toBe("ready");
    const secondAt = advance(1).toISOString();
    api.markBoardStep(code, { done: true });
    expect(secondAt).not.toBe(firstAt);
    expect(boardStep()).toMatchObject({ doneAt: secondAt, doneBy: "operator" });
    expect(task()).toMatchObject({ status: "done", operatorCompletedAt: secondAt });
  });

  it("undoes a let go before later work starts, and refuses once it has", async () => {
    const { api, launcher, tick } = setup();
    const { plan, dns, deploy } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "done", summary: "Built." });
    await tick();
    const code = operatorStepCode(dns.id);
    const status = () => api.getProject("ppn").tasks.find((task) => task.id === dns.id)?.status;
    api.markBoardStep(code, { letGo: { why: "Not doing it." } });
    expect(status()).toBe("skipped");
    // Something else about the plan step changed in between: the undo still finds its own skip.
    api.store.updateProject("ppn", (project) => {
      project.tasks.find((task) => task.id === dns.id)!.updatedAt = "2026-12-16T18:01:00.000Z";
    });
    api.markBoardStep(code, { done: false });
    expect(status()).toBe("ready");
    const step = api.board().steps.find((item) => item.code === code);
    expect(step?.doneAt ?? null).toBeNull();
    expect(step?.letGo).toBeUndefined();
    api.markBoardStep(code, { letGo: {} });
    await tick();
    expect(launcher.started.at(-1)?.task.id).toBe(deploy.id);
    expect(() => api.markBoardStep(code, { done: false })).toThrow(/has already started/);
    expect(api.board().steps.find((item) => item.code === code)?.letGo).toBeDefined();
  });

  it("undoing the mark that finished a plan opens the plan again, let go or done", async () => {
    for (const mark of [{ letGo: {} }, { done: true }]) {
      const { api, tick } = setup();
      const only = api.addPlan("ppn", { title: "One step", outcome: "The domain works" });
      const { id } = api.addTask("ppn", { planId: only.id, title: "Point the domain", acceptance: ["It resolves"], owner: "operator", instructions: [{ text: "Point it." }] });
      api.setPlanStatus("ppn", only.id, "approved");
      await tick();
      const status = () => api.getProject("ppn").plans.find((item) => item.id === only.id)?.status;
      api.markBoardStep(operatorStepCode(id), mark);
      expect(status()).toBe("done");
      api.markBoardStep(operatorStepCode(id), { done: false });
      expect(status()).toBe("approved");
      expect(api.getProject("ppn").tasks.find((task) => task.id === id)?.status).toBe("ready");
    }
  });

  it("undo never touches a skip made elsewhere, nor reopens a plan that something else finished", async () => {
    const { api, tick, advance } = setup();
    const plan = api.addPlan("ppn", { title: "Two steps", outcome: "Both settled" });
    const step = (title: string) => api.addTask("ppn", { planId: plan.id, title, acceptance: ["Done"], owner: "operator", instructions: [{ text: title }] });
    const [first, second] = [step("Point the domain"), step("Tell Kim")];
    const task = (id: string) => api.getProject("ppn").tasks.find((item) => item.id === id)!;
    const planStatus = () => api.getProject("ppn").plans.find((item) => item.id === plan.id)!.status;
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    // Skipped in its plan first; letting the board step go adds nothing there, so neither does undoing it.
    await api.resetTask("ppn", first.id, "skipped");
    advance(1);
    api.markBoardStep(operatorStepCode(first.id), { letGo: {} });
    api.markBoardStep(operatorStepCode(first.id), { done: false });
    expect(task(first.id).status).toBe("skipped");
    // The second step is let go, and the plan is finished by that; later its record moves on without it.
    await tick();
    api.markBoardStep(operatorStepCode(second.id), { letGo: {} });
    expect(planStatus()).toBe("done");
    advance(1);
    api.store.updateProject("ppn", (project) => {
      project.plans.find((item) => item.id === plan.id)!.updatedAt = "2026-12-16T18:05:00.000Z";
    });
    expect(() => api.markBoardStep(operatorStepCode(second.id), { done: false })).toThrow(/is done; its steps can't be reopened/);
    expect(planStatus()).toBe("done");
    expect(task(second.id).status).toBe("skipped");
  });

  it("keeps the loop's operator steps through a board import", async () => {
    const { api, launcher, tick } = setup();
    const { plan, dns } = mixedPlan(api);
    api.setPlanStatus("ppn", plan.id, "approved");
    await tick();
    launcher.finish(1, { kind: "done", summary: "Built." });
    await tick();
    const code = operatorStepCode(dns.id);
    api.markBoardStep(code, { checked: [0] });
    const report = api.importBoard({ title: "Focus Board", projects: [{ slug: "ppn", title: "PPN" }], steps: [] });
    expect(report.removed).toEqual([]);
    expect(api.board().steps.find((item) => item.code === code)).toMatchObject({ planTask: dns.id, checked: [0] });
  });
});

describe("governed plan import keeps operator Actions", () => {
  const PLAN = `---
arcadia: v1
type: plan
slug: launch
status: draft
milestone: "The site is live"
actions:
  - id: build
    title: Build the site.
    status: open
    responsibility: agent
    acceptance_criteria: [It builds]
    depends_on: []
  - id: dns
    title: Point the domain at the host.
    status: open
    responsibility: operator
    next_action: Add the CNAME record at the registrar.
    acceptance_criteria: [The domain resolves to the host]
    depends_on: [build]
  - id: pay
    title: Pay for the plan.
    status: open
    responsibility: operator
    instructions:
      - text: Open billing.
        link: https://host.example.net/billing
        minutes: 2
        check: The plan shows Pro.
        undo: Downgrade within 14 days for a refund.
    acceptance_criteria: [Billing shows Pro]
    depends_on: []
  - id: deploy
    title: Deploy the site.
    status: open
    responsibility: agent
    acceptance_criteria: [The site answers]
    depends_on: [dns, pay]
---
`;

  it("4. brings operator Actions in as operator steps, so nothing after them is left out", async () => {
    const { api, repo, launcher, tick } = setup();
    const file = path.join(repo, "launch.md");
    writeFileSync(file, PLAN);
    const report = api.importGovernedPlan("ppn", file);
    expect(report.skipped).toEqual([]);
    expect(report.added).toEqual(["build", "dns", "pay", "deploy"]);
    const byId = Object.fromEntries(api.getProject("ppn").tasks.map((task) => [task.sourceId, task]));
    expect(byId.dns).toMatchObject({ owner: "operator", status: "ready", dependsOn: [byId.build.id], instructions: [{ text: "Add the CNAME record at the registrar.", check: "The domain resolves to the host" }] });
    expect(byId.pay).toMatchObject({ owner: "operator", instructions: [{ text: "Open billing.", link: "https://host.example.net/billing", minutes: 2, check: "The plan shows Pro.", undo: "Downgrade within 14 days for a refund." }] });
    expect(byId.deploy).toMatchObject({ status: "ready", dependsOn: [byId.dns.id, byId.pay.id] });
    expect(byId.deploy.owner).toBeUndefined();

    // Re-importing changes nothing; handing an Action back to agents makes it an agent's step again.
    expect(api.importGovernedPlan("ppn", file)).toMatchObject({ added: [], updated: [] });
    api.setPlanStatus("ppn", report.plan.id, "approved");
    await tick();
    expect(launcher.started.map((start) => start.task.sourceId)).toEqual(["build"]);
    writeFileSync(file, PLAN.replace("title: Pay for the plan.\n    status: open\n    responsibility: operator", "title: Pay for the plan.\n    status: open\n    responsibility: agent"));
    const again = api.importGovernedPlan("ppn", file);
    expect(again.updated).toEqual(["pay"]);
    expect(again.returnedToDraft).toBe(true);
    expect(api.getProject("ppn").tasks.find((task) => task.sourceId === "pay")?.owner).toBeUndefined();
  });

  it("names the Action whose instructions are wrong", () => {
    const { api, repo } = setup();
    const file = path.join(repo, "launch.md");
    writeFileSync(file, PLAN.replace("link: https://host.example.net/billing", "link: http://host.example.net/billing"));
    expect(() => api.importGovernedPlan("ppn", file)).toThrow(/Action pay: .*https/);
  });
});
