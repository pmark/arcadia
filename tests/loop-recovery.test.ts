import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTidyCommand } from "../src/commands/tidy.js";
import { AgentRouter } from "../src/loop/agents.js";
import { LoopApi } from "../src/loop/api.js";
import { neededWorktrees } from "../src/loop/keepWorktrees.js";
import { checkGitHubJobs, syncFixIts } from "../src/loop/fixIt.js";
import { checksRefused } from "../src/loop/github.js";
import { draftAuthor, fixSourceId, readLedger, writeLedger } from "../src/loop/prFlow.js";
import { freshBase, runGit, type GitRunner } from "../src/loop/syncMain.js";
import type { MergeState } from "../src/loop/tick.js";
import { troublesOf } from "../src/loop/trouble.js";
import type { LoopTask, WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";
import { CliWorkerLauncher, repairedWorkerOutcome } from "../src/loop/workers.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.ARCADIA_WORKSPACE;
  delete process.env.ARCADIA_INVOKED_FROM;
});
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "arcadia-recovery-")));
  temporary.push(dir);
  return dir;
}

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  agents?: AgentRouter;
  started: WorkerStartRequest[] = [];
  results = new Map<string, WorkerOutcome | null>();
  failStarts = 0;
  agentOf(handle: WorkerHandle): string | null {
    return this.started[Number(handle.id.slice(1)) - 1]?.agent ?? null;
  }
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    if (this.failStarts > 0) {
      this.failStarts -= 1;
      throw new Error("git worktree add failed: could not lock config file");
    }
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

function setup(env: NodeJS.ProcessEnv = {}) {
  const state = tempDir();
  let now = new Date("2026-12-24T12:00:00Z");
  const api = new LoopApi(state, { ARCADIA_LOOP: "1", ...env }, () => now);
  api.registerProject({ slug: "shop", title: "Shop", repoPath: tempDir(), settings: { maxStartsPerDay: 20, maxAttempts: 3 } });
  api.setEnabled(true);
  api.store.writeConfig({ ...api.store.readConfig(), digestEveryMinutes: 0 });
  const launcher = new FakeLauncher();
  const pulls = new Map<string, MergeState>();
  const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }), mergeCheck: async (url: string) => pulls.get(url) ?? ("open" as const) };
  const tick = () => api.tick(deps);
  const wait = (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); };
  const add = (title: string, extra: Partial<Parameters<LoopApi["addTask"]>[1]> = {}): LoopTask => {
    const plan = api.addPlan("shop", { title: `Plan for ${title}`, outcome: "o" });
    const task = api.addTask("shop", { planId: plan.id, title, acceptance: ["it works"], persona: "ellis", ...extra });
    api.setPlanStatus("shop", plan.id, "approved");
    return task;
  };
  const task = (id: string) => api.getProject("shop").tasks.find((item) => item.id === id)!;
  const open = () => api.listCards({ open: true }).filter((card) => card.options.length > 0);
  return { api, state, launcher, deps, pulls, tick, wait, add, task, open };
}

const blocked = (summary: string): WorkerOutcome => ({ kind: "failed", cause: "blocked", summary });
const SANDBOX = "The sandbox denied creating index.lock, so nothing was committed.";

describe("a failure Arcadia can clear", () => {
  it("goes to a fresh worker, with what happened and how to go about it, before the operator hears of it", async () => {
    const h = setup();
    const { id } = h.add("Fix the header");
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    const report = await h.tick();
    expect(report.batch).toBeNull();
    expect(h.open()).toEqual([]);
    expect(h.launcher.started).toHaveLength(2);
    expect(h.launcher.started[1].brief).toContain("You are clearing a stuck task");
    expect(h.launcher.started[1].brief).toContain(SANDBOX);
    expect(h.task(id).attempts[1].recovery).toEqual({ situation: "blocked", of: h.task(id).attempts[0].id });

    // The one try it earns also fails: now, and only now, it is the operator's.
    h.launcher.finish(2, blocked(SANDBOX));
    const second = await h.tick();
    expect(second.batch?.headline).toBe("Arcadia: 1 failed");
    expect(h.open()).toHaveLength(1);
    expect(h.task(id).status).toBe("needs-you");
    for (let i = 0; i < 3; i += 1) await h.tick();
    expect(h.launcher.started).toHaveLength(2);
  });

  it("moves to another coding agent than the one that got stuck", async () => {
    const h = setup();
    h.api.store.writeConfig({ ...h.api.store.readConfig(), agents: { order: ["claude", "codex"], split: "in-order" } });
    h.launcher.agents = new AgentRouter(h.api.store, { preflight: () => null, readUsage: () => null });
    h.add("Fix the header");
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    await h.tick();
    expect(h.launcher.started.map((item) => item.agent)).toEqual(["claude", "codex"]);
  });

  it("keeps the task's model on recovery when the other agent cannot run it", async () => {
    const h = setup();
    h.api.store.writeConfig({ ...h.api.store.readConfig(), agents: { order: ["claude", "codex"], split: "in-order" } });
    h.launcher.agents = new AgentRouter(h.api.store, { preflight: () => null, readUsage: () => null });
    const { id } = h.add("Fix the header");
    h.api.store.updateProject("shop", (project) => {
      project.tasks.find((task) => task.id === id)!.modelChoice = { model: "gpt-6-luna" };
    }, new Date("2026-12-24T12:00:00Z"));
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    await h.tick();
    expect(h.launcher.started.map((item) => item.agent)).toEqual(["codex", "codex"]);
    expect(h.task(id).attempts[1].recovery?.situation).toBe("blocked");
  });

  it("starts a worker that never started again after growing waits, three times", async () => {
    const h = setup();
    const { id } = h.add("Fix the header");
    h.launcher.failStarts = 4;
    expect((await h.tick()).batch).toBeNull();
    await h.tick();
    expect(h.task(id).attempts).toHaveLength(1);
    for (const minutes of [5, 30, 120]) {
      expect(h.open()).toEqual([]);
      h.wait(minutes);
      await h.tick();
    }
    expect(h.task(id).attempts).toHaveLength(4);
    expect(h.open()).toHaveLength(1);
  });

  it("gives work its own try even after starts failed", async () => {
    const h = setup();
    h.add("Fix the header");
    h.launcher.failStarts = 1;
    await h.tick();
    h.wait(5);
    await h.tick();
    h.launcher.finish(1, { kind: "failed", cause: "code", summary: "2 tests fail." });
    await h.tick();
    expect(h.launcher.started).toHaveLength(2);
    expect(h.open()).toEqual([]);
  });

  it("hands work a report-only role can't do to one that can", async () => {
    const h = setup();
    const { id } = h.add("Refresh the snapshots", { persona: "quinn" });
    await h.tick();
    h.launcher.finish(1, { kind: "failed", cause: "intent", summary: "My role may not push, and the criteria ask for a pull request." });
    await h.tick();
    expect(h.launcher.started[1].task.persona).toBe("ellis");
    expect(h.launcher.started[1].brief).toContain("open one pull request");
    expect(h.task(id).persona).toBe("ellis");
  });

  it("puts a worker on a blocker the operator escalates, instead of filing a proposal", async () => {
    const h = setup();
    const { id } = h.add("Read the build log");
    await h.tick();
    h.launcher.finish(1, blocked("The spending limit was reached."));
    await h.tick();
    const [card] = h.open();
    expect(card.options[0].consequence).toContain("works on the blocker itself");
    h.api.answerCard(card.id, { optionId: "escalate", note: "The log is in the build folder." });
    await h.tick();
    expect(h.launcher.started).toHaveLength(2);
    expect(h.launcher.started[1].brief).toContain("> The log is in the build folder.");
    expect(h.task(id).status).toBe("running");
    expect(h.api.getProject("shop").proposals).toEqual([]);
  });

  it.each([
    ["has no acceptance criteria", { acceptance: [] }],
    ["belongs to the operator", { owner: "operator" }]
  ] satisfies [string, Partial<LoopTask>][])("files an Unblock proposal when the task %s", async (_reason, change) => {
    const h = setup();
    const { id } = h.add("Read the build log");
    await h.tick();
    h.launcher.finish(1, blocked("The spending limit was reached."));
    await h.tick();
    const [card] = h.open();
    h.api.store.updateProject("shop", (project) => { Object.assign(project.tasks[0], change); });

    h.api.answerCard(card.id, { optionId: "escalate", note: "The log is in the build folder." });
    await h.tick();

    expect(h.task(id)).toMatchObject({ status: "failed", openCardId: null });
    expect(h.open()).toEqual([]);
    expect(h.launcher.started).toHaveLength(1);
    expect(h.api.getProject("shop").proposals).toEqual([expect.objectContaining({
      title: "Unblock: Read the build log",
      body: expect.stringContaining("The log is in the build folder.")
    })]);
  });

  it("carries out Try again on work from a paused hand-started plan", async () => {
    const h = setup();
    const { id } = h.add("Add patterns");
    h.api.store.updateProject("shop", (project) => {
      project.plans[0].source = { kind: "conversation" };
      project.plans[0].status = "paused";
    });
    await h.api.launchTask("shop", id, h.deps);
    h.launcher.finish(1, { kind: "failed", cause: "spec", summary: "The criteria name no cards." });
    await h.tick();
    h.api.answerCard(h.open()[0].id, { optionId: "retry" });
    await h.tick();
    expect(h.launcher.started).toHaveLength(2);
  });
});

describe("what stays the operator's", () => {
  it.each([
    ["money", blocked("GitHub refused every job: recent account payments have failed or your spending limit needs to be increased.")],
    ["a sign-in", blocked("The store console needs a sign-in with two-factor.")],
    ["a missing key", blocked("The API key is missing on this host.")],
    ["a wrong step", { kind: "failed", cause: "spec", summary: "The criterion asks for a CSV but the plan says PDF." }],
    ["a failure no try can help", { kind: "failed", cause: "code", retryable: false, summary: "The guard didn't load." }]
  ] satisfies [string, WorkerOutcome][])("asks at once about %s", async (_what, outcome) => {
    const h = setup();
    h.add("Ship it");
    await h.tick();
    h.launcher.finish(1, outcome);
    await h.tick();
    expect(h.open()).toHaveLength(1);
    expect(h.launcher.started).toHaveLength(1);
  });

  it("never starts a deploy step or an operator's own step", async () => {
    const h = setup();
    const { id } = h.add("Ship it");
    h.api.store.updateProject("shop", (project) => { project.tasks[0].boardCode = "DEPLOY-1"; });
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    await h.tick();
    expect(h.task(id).status).toBe("needs-you");
    expect(h.launcher.started).toHaveLength(1);
  });

  it("stops at the task's attempt ceiling however often it is escalated", async () => {
    const h = setup();
    h.api.updateSettings("shop", { maxAttempts: 1 });
    h.add("Ship it");
    await h.tick();
    for (let i = 1; i <= 6; i += 1) {
      if (h.launcher.started.length < i) break;
      h.launcher.finish(i, blocked(SANDBOX));
      await h.tick();
      for (const card of h.open()) h.api.answerCard(card.id, { optionId: "escalate" });
      await h.tick();
    }
    expect(h.launcher.started).toHaveLength(3);
    // Past the ceiling no worker follows, so the blocker is kept as a proposal instead of vanishing.
    expect(h.api.getProject("shop").proposals.map((item) => item.title)).toEqual(["Unblock: Ship it"]);
  });

  it("leaves a stuck task alone in a process without ARCADIA_LOOP, and asks again if a stop left its card closed", async () => {
    const h = setup();
    const { id } = h.add("Ship it");
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    const watcher = new LoopApi(h.state, {}, () => new Date("2026-12-24T12:05:00Z"));
    await watcher.pollWorkers(h.deps);
    expect(h.launcher.started).toHaveLength(1);
    const cardId = h.task(id).openCardId;
    // The card was closed for a new try, then the process stopped before the task moved on.
    h.api.store.updateCards((file) => { file.cards.find((card) => card.id === cardId)!.answer = { optionId: null, note: null, answeredAt: "2026-12-24T12:05:00Z", by: "arcadia" }; });
    await h.tick();
    expect(h.task(id).status).toBe("running");
    expect(h.launcher.started).toHaveLength(2);
  });

  it("does nothing by itself with ARCADIA_RECOVERY=0", async () => {
    const h = setup({ ARCADIA_RECOVERY: "0" });
    h.add("Fix the header");
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    await h.tick();
    expect(h.open()).toHaveLength(1);
    expect(h.launcher.started).toHaveLength(1);
  });
});

describe("the rails", () => {
  it("gives the card back when the loop is turned off, or the project paused, before the next try starts", async () => {
    for (const stop of [(api: LoopApi) => api.turnOff("bed"), (api: LoopApi) => api.updateSettings("shop", { paused: true })]) {
      const h = setup();
      const { id } = h.add("Fix the header");
      h.launcher.failStarts = 1;
      await h.tick();
      expect(h.task(id).attempts[0].recovering).toBe(true);
      expect(h.open()).toEqual([]);
      stop(h.api);
      h.wait(10);
      await h.tick();
      expect(h.open()).toHaveLength(1);
      expect(h.task(id)).toMatchObject({ status: "needs-you", openCardId: h.open()[0].id });
      expect(h.launcher.started).toEqual([]);
    }
  });

  it("waits for a free slot rather than going past the project's caps", async () => {
    const h = setup();
    h.api.updateSettings("shop", { maxStartsPerDay: 1 });
    const { id } = h.add("Fix the header");
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    await h.tick();
    expect(h.launcher.started).toHaveLength(1);
    expect(h.task(id).status).toBe("failed");
    h.wait(24 * 60);
    await h.tick();
    expect(h.launcher.started).toHaveLength(2);
  });

  const twoStuckFixes = () => {
    const h = setup();
    h.api.updateSettings("shop", { maxConcurrent: 2 });
    const ids = [7, 8].map((number) => {
      const made = h.add(`Fix PR #${number}: Header`);
      h.api.store.updateProject("shop", (project) => {
        project.plans.find((plan) => plan.id === made.planId)!.source = { kind: "pr-flow" };
        const task = project.tasks.find((item) => item.id === made.id)!;
        task.sourceId = fixSourceId({ repo: "acme/shop", number, headSha: "a1b2c3d" });
        task.status = "failed";
        task.attempts.push({ id: `att_${number}`, persona: "ellis", workerId: `gone-${number}`, startedAt: "2026-12-24T09:00:00Z", endedAt: `2026-12-24T1${number - 7}:00:00Z`, outcome: "failed", cause: "blocked", summary: SANDBOX, links: [], recovering: true });
      });
      h.launcher.results.set(`gone-${number}`, blocked(SANDBOX));
      return made.id;
    });
    const read: number[] = [];
    const heads = new Map([[7, "d4e5f6a"], [8, "a1b2c3d"]]);
    const during = new Map<number, () => void>();
    const readFixPr = async ({ number }: { number: number }) => {
      read.push(number);
      during.get(number)?.();
      return { state: "open" as const, head: heads.get(number)!, headRef: `fix/${number}`, pushedAt: null, checks: "failing" as const, mergeableState: "blocked" };
    };
    return { ...h, ids, read, heads, during, tick: () => h.api.tick({ ...h.deps, readFixPr }) };
  };

  it("passes the turn on when the first stuck fix can't start because its pull request moved on", async () => {
    const h = twoStuckFixes();
    const report = await h.tick();
    expect(h.launcher.started).toHaveLength(1);
    expect(h.task(h.ids[0])).toMatchObject({ status: "failed", attempts: [{ recovering: true }] });
    expect(h.task(h.ids[1]).status).toBe("running");
    expect(report.projects[0].skipped).toBeNull();
  });

  it("reads a waiting fix's pull request again only after ten minutes", async () => {
    const h = twoStuckFixes();
    h.heads.set(8, "d4e5f6a");
    await h.tick();
    await h.tick();
    expect(h.read).toEqual([7, 8]);
    h.heads.set(8, "a1b2c3d");
    h.wait(10);
    await h.tick();
    expect(h.launcher.started).toHaveLength(1);
  });

  it.each([
    ["the loop is turned off", 7, (h: ReturnType<typeof setup>) => h.api.setEnabled(false)],
    ["the loop is turned off", 8, (h: ReturnType<typeof setup>) => h.api.setEnabled(false)],
    ["the project is paused", 7, (h: ReturnType<typeof setup>) => h.api.updateSettings("shop", { paused: true })],
    ["the project is paused", 8, (h: ReturnType<typeof setup>) => h.api.updateSettings("shop", { paused: true })]
  ] as const)("starts nothing when %s while pull request #%i is being read", async (_what, number, stop) => {
    const h = twoStuckFixes();
    h.during.set(number, () => stop(h));
    await h.tick();
    expect(h.launcher.started).toEqual([]);
  });

  it("uses one turn for one claimed start, even when that start fails", async () => {
    const h = setup();
    const ids = ["Fix the header", "Fix the footer"].map((title, index) => {
      const made = h.add(title);
      h.api.store.updateProject("shop", (project) => {
        const task = project.tasks.find((item) => item.id === made.id)!;
        task.status = "failed";
        task.attempts.push({ id: `att_${index}`, persona: "ellis", workerId: `gone-${index}`, startedAt: "2026-12-24T09:00:00Z", endedAt: `2026-12-24T1${index}:00:00Z`, outcome: "failed", cause: "blocked", summary: SANDBOX, links: [], recovering: true });
      });
      h.launcher.results.set(`gone-${index}`, blocked(SANDBOX));
      return made.id;
    });
    h.launcher.failStarts = 1;
    await h.tick();
    expect(h.launcher.started).toEqual([]);
    expect(h.task(ids[0]).attempts).toHaveLength(2);
    expect(h.task(ids[1]).attempts).toHaveLength(1);
  });

  it("works from the app's watch only while the loop is on", async () => {
    const h = setup();
    h.add("Fix the header");
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    h.api.setEnabled(false);
    await h.api.pollWorkers(h.deps);
    expect(h.open()).toHaveLength(1);
    expect(h.launcher.started).toHaveLength(1);
    h.api.setEnabled(true);
    await h.api.pollWorkers(h.deps);
    expect(h.open()).toEqual([]);
    expect(h.launcher.started).toHaveLength(2);
  });
});

describe("stuck work that no longer matters", () => {
  const PR = "https://github.com/acme/shop/pull/7";
  const fix = (h: ReturnType<typeof setup>, sha: string) => {
    const made = h.add("Fix PR #7: Header", { sourceId: fixSourceId({ repo: "acme/shop", number: 7, headSha: sha }) });
    h.api.store.updateProject("shop", (project) => {
      project.plans.find((plan) => plan.id === made.planId)!.source = { kind: "pr-flow" };
      project.tasks.find((item) => item.id === made.id)!.sourceId = fixSourceId({ repo: "acme/shop", number: 7, headSha: sha });
    });
    return made.id;
  };

  it.each(["merged", "closed"] as const)("sets a fix aside once its pull request is %s, its question included", async (state) => {
    const h = setup();
    const id = fix(h, "a1b2c3d");
    await h.tick();
    h.launcher.finish(1, {
      kind: "needs-you", summary: "CI can't start.", question: "Will you fix billing?", questionKey: "billing",
      options: [{ id: "a", label: "Yes", consequence: "x" }, { id: "b", label: "No", consequence: "y" }]
    });
    h.pulls.set(PR, "open");
    await h.tick();
    expect(h.open()).toHaveLength(1);
    h.pulls.set(PR, state);
    h.wait(11);
    await h.tick();
    expect(h.open()).toEqual([]);
    expect(h.task(id)).toMatchObject({ status: "skipped", clearedBecause: expect.stringContaining(`already ${state}`) });
  });

  it("sets aside an older fix when a newer one took over, and one that was stood down or accepted", async () => {
    const h = setup();
    const id = fix(h, "a1b2c3d");
    await h.tick();
    h.launcher.finish(1, blocked("The spending limit was reached."));
    await h.tick();
    h.wait(1);
    fix(h, "d4e5f6a");
    await h.tick();
    expect(h.task(id)).toMatchObject({ status: "skipped", clearedBecause: "A newer fix took over pull request #7." });

    const accepted = h.add("Prove it");
    h.api.store.updateProject("shop", (project) => {
      const task = project.tasks.find((item) => item.id === accepted.id)!;
      task.status = "failed";
      task.attempts.push({ id: "att_x", persona: "quinn", workerId: "gone", startedAt: "2026-12-20T00:00:00Z", endedAt: "2026-12-20T01:00:00Z", outcome: "failed", cause: "blocked", summary: "The operator accepted partial proof for now.", links: [] });
      project.proposals.push({ id: "prop_1", moduleId: null, title: "Unblock: Prove it", body: `Plan (${accepted.id})\nmore`, status: "exploring", planId: null, createdAt: "x", updatedAt: "x" });
    });
    await h.tick();
    expect(h.task(accepted.id).status).toBe("skipped");
    expect(h.api.getProject("shop").proposals[0].status).toBe("dropped");
  });
});

describe("a finished worker whose last words couldn't be read", () => {
  const done = JSON.stringify({ kind: "done", summary: "All checks pass.", links: [], report: { checks: [{ criterion: "it works", met: "yes", evidence: "ran it" }], concerns: ["a } in text"] } });

  it("supplies only missing closing brackets at the very end", () => {
    expect(repairedWorkerOutcome(`All good.\n${done.slice(0, -1)}`)).toMatchObject({ kind: "done", summary: "All checks pass." });
    expect(repairedWorkerOutcome(done.slice(0, -2))).toMatchObject({ kind: "done" });
    // Whole, cut inside a string or an entry, or closed in the wrong order: not this fault.
    expect(repairedWorkerOutcome(done)).toBeNull();
    expect(repairedWorkerOutcome(done.slice(0, done.indexOf("ran it") + 3))).toBeNull();
    expect(repairedWorkerOutcome('{"kind":"done","summary":"x","report":{"checks":[}}')).toBeNull();
  });

  it("takes the result, and starts nothing, when it reads on a second look", async () => {
    const h = setup();
    const { id } = h.add("Verify the page");
    await h.tick();
    h.launcher.finish(1, { kind: "failed", summary: "Worker exited with code 0 and no outcome line. No pull request matches." });
    h.api.setEnabled(false);
    await h.api.pollWorkers(h.deps);
    expect(h.open()).toHaveLength(1);
    h.launcher.finish(1, { kind: "done", summary: "All checks pass." });
    h.api.setEnabled(true);
    await h.tick();
    expect(h.task(id)).toMatchObject({ status: "done", openCardId: null });
    expect(h.task(id).attempts).toHaveLength(1);
    expect(h.open()).toEqual([]);
  });
});

describe("where a fresh worker starts", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } }).trim();
  const clone = () => {
    const root = tempDir();
    const origin = path.join(root, "origin");
    const work = path.join(root, "work");
    git(root, "init", "-q", "-b", "main", origin);
    git(origin, "commit", "-q", "--allow-empty", "-m", "one");
    git(root, "clone", "-q", origin, work);
    return { root, origin, work, land: (message: string) => { git(origin, "commit", "-q", "--allow-empty", "-m", message); return git(origin, "rev-parse", "HEAD"); } };
  };

  it("is the newest merged code, even when the checkout is behind or on another branch", async () => {
    const { root, work, land } = clone();
    git(work, "checkout", "-q", "-b", "old-idea");
    const tip = land("two");
    const launcher = new CliWorkerLauncher({ runsDir: path.join(root, "runs"), identity: null, command: ["true"] });
    const start = (attemptId: string, prior?: string) => launcher.start({ project: { slug: "shop", repoPath: work } as never, plan: {} as never, task: { id: "task_1" } as never, attemptId, brief: "Do it", ...(prior ? { prior: { attemptId: prior, workerId: "w", links: [] } } : {}) });
    const first = path.join(root, "runs", (await start("att_1")).id);
    expect(git(path.join(first, "worktree"), "rev-parse", "HEAD")).toBe(tip);

    // Its half-finished work carries over, and the next worker is told what it missed.
    git(path.join(first, "worktree"), "commit", "-q", "--allow-empty", "-m", "half done");
    const later = land("three");
    const second = path.join(root, "runs", (await start("att_2", "att_1")).id);
    expect(git(path.join(second, "worktree"), "log", "-1", "--format=%s")).toBe("half done");
    expect(readFileSync(path.join(second, "brief.md"), "utf8")).toContain(`git merge --no-edit ${later}`);
  });

  it("keeps local commits that aren't pushed yet, and names the trouble when origin can't be read", async () => {
    const { work, origin } = clone();
    git(work, "commit", "-q", "--allow-empty", "-m", "local");
    expect(await freshBase(work)).toEqual({ commit: git(work, "rev-parse", "HEAD"), name: "main" });
    rmSync(origin, { recursive: true });
    await expect(freshBase(work)).rejects.toThrow(/couldn't get the latest merged code/);
  });

  it("takes another process's fetch as its own when both raced for the same ref", async () => {
    const { work, land } = clone();
    const tip = land("two");
    const raced: GitRunner = async (args, cwd) => {
      if (args[0] !== "fetch") return runGit(args, cwd);
      await runGit(args, cwd);
      return { ok: false, out: "", err: "error: cannot lock ref 'refs/remotes/origin/main': is at x but expected y" };
    };
    expect(await freshBase(work, raced)).toEqual({ commit: tip, name: "origin/main" });
  });
});

describe("tidy and a stopped worker's folder", () => {
  it("keeps it while the task is open and retires it once the task is settled", () => {
    const root = tempDir();
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const workspace = path.join(tempDir(), "ws");
    initWorkspace(workspace);
    process.env.ARCADIA_WORKSPACE = workspace;
    const state = path.join(workspace, "loop");
    const api = new LoopApi(state, {});
    api.registerProject({ slug: "shop", title: "Shop", repoPath: root });
    const plan = api.addPlan("shop", { title: "P", outcome: "o" });
    const task = api.addTask("shop", { planId: plan.id, title: "Fix the header", acceptance: ["a"] });
    const folder = path.join(state, "runs", "wrk_1", "worktree");
    mkdirSync(path.dirname(folder), { recursive: true });
    git("worktree", "add", "-q", "--detach", folder);
    const set = (status: LoopTask["status"]) => api.store.updateProject("shop", (project) => {
      const target = project.tasks.find((item) => item.id === task.id)!;
      target.status = status;
      target.attempts = [
        { id: "a1", persona: "ellis", workerId: "wrk_1", startedAt: "x", endedAt: "y", outcome: "failed", summary: "", links: [] },
        { id: "a2", persona: "ellis", workerId: "wrk_2", startedAt: "x", endedAt: "y", outcome: "failed", summary: "", links: [], resumedFrom: "a1" }
      ];
    });
    const tidy = () => runTidyCommand({ repo: root, apply: true, noFetch: true, noGithub: true, liveProcessCwds: () => new Set(), now: new Date(Date.now() + 30 * 86_400_000) });

    set("needs-you");
    expect(neededWorktrees(state).size).toBe(2);
    tidy();
    expect(existsSync(folder)).toBe(true);
    set("done");
    tidy();
    expect(existsSync(folder)).toBe(false);
    // A record that can't be read keeps every folder, and tidy still runs.
    writeFileSync(path.join(state, "projects", "shop.json"), "{");
    expect([...neededWorktrees(state).keys()]).toEqual([folder]);
  });
});

describe("checks GitHub refuses to start", () => {
  const REFUSED = "The job was not started because recent account payments have failed or your spending limit needs to be increased.";
  const reader = (runs: { id: number; conclusion: string; output: { annotations_count: number } }[], notes: Record<number, string>) => async (file: string) =>
    file.includes("/annotations") ? [{ message: notes[Number(file.split("/").at(-2))] }] : { check_runs: runs };
  const job = (id: number, annotations = 1) => ({ id, conclusion: "failure", output: { annotations_count: annotations } });

  it("is told apart from checks that ran and failed", async () => {
    expect(await checksRefused("acme/shop", "a1b2c3d", reader([job(1), job(2)], { 1: REFUSED, 2: REFUSED }))).toBe(true);
    expect(await checksRefused("acme/shop", "a1b2c3d", reader([job(1), job(2)], { 1: REFUSED, 2: "Process completed with exit code 1." }))).toBe(false);
    expect(await checksRefused("acme/shop", "a1b2c3d", reader([job(1), job(2, 0)], { 1: REFUSED }))).toBe(false);
    expect(await checksRefused("acme/shop", "a1b2c3d", reader([], {}))).toBe(false);
  });

  it("raises one card for every pull request it holds, which closes itself", () => {
    const state = tempDir();
    expect(checkGitHubJobs(state).ok).toBeNull();
    const file = { cards: [], batches: [] } as unknown as Parameters<typeof syncFixIts>[0];
    writeLedger(state, { ...readLedger(state), sweptAt: "2026-12-24T12:00:00Z", checksRefused: ["acme/shop", "acme/site"] });
    syncFixIts(file, "shop", [checkGitHubJobs(state)]);
    syncFixIts(file, "shop", [checkGitHubJobs(state)]);
    expect(file.cards).toHaveLength(1);
    expect(file.cards[0]).toMatchObject({ title: "GitHub has stopped running your checks", fixIt: { action: { kind: "link" } } });
    writeLedger(state, { ...readLedger(state), checksRefused: undefined });
    syncFixIts(file, "shop", [checkGitHubJobs(state)]);
    expect(file.cards[0].answer?.by).toBe("arcadia");
  });
});

it("calls a draft left behind only a while after its own worker finished", async () => {
  const h = setup();
  const { id } = h.add("Fix the header");
  await h.tick();
  const at = (minutes: number) => draftAuthor(h.api.getProject("shop"), `loop/${id}-att_1`, new Date(Date.parse("2026-12-24T12:00:00Z") + minutes * 60_000));
  expect(at(600)).toBe("working");
  h.launcher.finish(1, { kind: "done", summary: "ok", links: ["https://github.com/acme/shop/pull/3"] });
  await h.tick();
  expect([at(60), at(121)]).toEqual(["working", "finished"]);
  expect(draftAuthor(h.api.getProject("shop"), "claude/header", new Date())).toBeNull();
});

describe("a task the operator chose to leave for now", () => {
  const ask: WorkerOutcome = {
    kind: "needs-you", summary: "It needs a day of real use.", question: "What next?", questionKey: "proof",
    options: [{ id: "a", label: "I used it; check again", consequence: "A worker checks." }, { id: "b", label: "Keep it open for now", consequence: "The step stays open." }]
  };
  async function asked() {
    const h = setup();
    const first = h.add("Verify the day");
    const plan = first.planId;
    const next = h.api.addTask("shop", { planId: plan, title: "Tell people", acceptance: ["told"], persona: "ellis", dependsOn: [first.id] });
    await h.tick();
    h.launcher.finish(1, ask);
    await h.tick();
    return { h, id: first.id, next: next.id };
  }

  it("starts no worker, asks nothing more and holds its followers, until the operator starts it", async () => {
    const { h, id, next } = await asked();
    h.api.answerCard(h.open()[0].id, { optionId: "b" });
    for (let i = 0; i < 3; i += 1) { h.wait(60); await h.tick(); }
    expect(h.launcher.started).toHaveLength(1);
    expect(h.open()).toEqual([]);
    expect(h.task(id)).toMatchObject({ status: "ready", onHold: { choice: "Keep it open for now" } });
    expect(h.task(next).status).toBe("ready");

    await h.api.launchTask("shop", id, h.deps);
    expect(h.launcher.started).toHaveLength(2);
    expect(h.task(id).onHold).toBeUndefined();
    // Asked again, the stored choice holds it again instead of starting a third worker.
    h.launcher.finish(2, ask);
    await h.tick();
    await h.tick();
    expect(h.launcher.started).toHaveLength(2);
    expect(h.task(id).onHold?.choice).toBe("Keep it open for now");
  });

  it("still waits when the same question comes back past the attempt cap", async () => {
    const { h, id } = await asked();
    h.api.answerCard(h.open()[0].id, { optionId: "b" });
    for (let run = 2; run <= 12; run += 1) {
      await h.api.launchTask("shop", id, h.deps);
      h.launcher.finish(run, ask);
      await h.tick();
    }
    expect(h.open()).toEqual([]);
    expect(h.task(id)).toMatchObject({ status: "ready", onHold: { choice: "Keep it open for now" } });
  });

  it("goes back in the queue when the operator resets it, and on any other answer", async () => {
    const { h, id } = await asked();
    h.api.answerCard(h.open()[0].id, { optionId: "b" });
    await h.api.resetTask("shop", id, "ready");
    await h.tick();
    expect(h.launcher.started).toHaveLength(2);
    // What stops that worker is news: the earlier choice doesn't close its card.
    h.launcher.finish(2, blocked("The operator must sign in first."));
    await h.tick();
    await h.tick();
    expect(h.open()).toHaveLength(1);
    expect(h.task(id).onHold).toBeUndefined();

    const other = await asked();
    other.h.api.answerCard(other.h.open()[0].id, { optionId: "a" });
    await other.h.tick();
    expect(other.h.launcher.started).toHaveLength(2);
  });

  it("closes the card of a worker that ran against that choice, but not of one the operator started", async () => {
    const run = async (launchedBy?: "operator") => {
      const { h, id } = await asked();
      h.api.answerCard(h.open()[0].id, { optionId: "b" });
      h.wait(1);
      await h.api.launchTask("shop", id, h.deps);
      if (!launchedBy) h.api.store.updateProject("shop", (project) => {
        // As the loop left it before holds existed: its own start, with nothing recorded about a wait.
        const task = project.tasks.find((item) => item.id === id)!;
        delete task.attempts.at(-1)!.launchedBy;
        delete task.holdEndedAt;
      });
      h.launcher.finish(2, blocked("Still waiting on the operator, as they asked."));
      await h.tick();
      await h.tick();
      return { h, id };
    };
    const old = await run();
    expect(old.h.open()).toEqual([]);
    expect(old.h.task(old.id)).toMatchObject({ status: "ready", openCardId: null, onHold: { choice: "Keep it open for now" } });
    expect(old.h.launcher.started).toHaveLength(2);

    // A task that shared the question carries no card of its own: its answer is found by the question.
    const shared = await run();
    shared.h.api.store.updateCards((file) => { for (const card of file.cards) if (card.kind === "needs-you") card.taskId = "another"; });
    shared.h.api.store.updateProject("shop", (project) => {
      const task = project.tasks.find((item) => item.id === shared.id)!;
      delete task.onHold;
      task.status = "failed";
    });
    await shared.h.tick();
    expect(shared.h.task(shared.id).onHold?.choice).toBe("Keep it open for now");

    const theirs = await run("operator");
    expect(theirs.h.open()).toHaveLength(1);
    expect(theirs.h.launcher.started).toHaveLength(2);
  });
});

describe("stopped work and who has it", () => {
  const troubles = (h: ReturnType<typeof setup>, on = true) => troublesOf(h.api.getProject("shop"), h.api.listCards({ project: "shop" }), on, { ARCADIA_LOOP: "1" });

  it("is Arcadia's while a try is due, with its time, and the operator's card after that", async () => {
    const h = setup();
    const { id } = h.add("Fix the header");
    h.launcher.failStarts = 9;
    await h.tick();
    expect(troubles(h)).toEqual([{ taskId: id, title: "Fix the header", who: "arcadia", nextAt: "2026-12-24T12:05:00.000Z", canRetry: false }]);
    // With the loop off nobody starts it.
    expect(troubles(h, false)[0].who).toBe("nobody");
    await expect(h.api.retryStopped("shop", id, h.deps)).rejects.toThrow(/already trying/);
    for (const minutes of [5, 30, 120]) {
      h.wait(minutes);
      await h.tick();
    }
    expect(h.open()).toHaveLength(1);
    expect(troubles(h)).toEqual([]);
  });

  it("is nobody's once its question was closed without a next try, and Try again puts one worker on it", async () => {
    const h = setup();
    const { id } = h.add("Fix the header");
    await h.tick();
    h.launcher.finish(1, blocked(SANDBOX));
    await h.tick();
    h.launcher.finish(2, blocked(SANDBOX));
    await h.tick();
    // An old record: failed, its card closed, and nothing taking it further.
    h.api.store.updateCards((file) => file.cards.forEach((card) => { card.answer ??= { optionId: null, note: "", answeredAt: "2026-12-24T12:00:00Z", by: "arcadia" }; }));
    h.api.store.updateProject("shop", (project) => { Object.assign(project.tasks[0], { status: "failed", openCardId: null }); }, new Date());
    expect(troubles(h)).toEqual([{ taskId: id, title: "Fix the header", who: "nobody", canRetry: true }]);
    // Kept for later on purpose: not trouble, and nothing here starts it.
    h.api.store.updateProject("shop", (project) => { project.tasks[0].onHold = { at: "2026-12-24T12:00:00Z", choice: "Keep it open for now" }; }, new Date());
    expect(troubles(h)).toEqual([]);
    await expect(h.api.retryStopped("shop", id, h.deps)).rejects.toThrow(/changed meanwhile/);
    h.api.store.updateProject("shop", (project) => { delete project.tasks[0].onHold; }, new Date());
    // A rail that refuses leaves it exactly where it was, still asked about.
    await expect(h.api.retryStopped("shop", id, { ...h.deps, spendCheck: () => ({ ok: false as const, reason: "Spend guard: risk." }) })).rejects.toThrow(/risk/);
    expect([h.task(id).status, troubles(h)[0].who]).toEqual(["failed", "nobody"]);
    const before = h.task(id);
    const starts = h.api.getProject("shop").startsByDay;
    const cards = h.api.listCards();
    h.wait(2);
    h.launcher.results.set("w2", null);
    await expect(h.api.retryStopped("shop", id, h.deps)).rejects.toThrow(/earlier worker.*still running/);
    expect(h.task(id)).toEqual(before);
    h.launcher.finish(2, blocked(SANDBOX));
    h.launcher.failStarts = 1;
    await expect(h.api.retryStopped("shop", id, h.deps)).rejects.toThrow(/worker did not start/);
    expect(h.task(id)).toEqual(before);
    expect(h.api.getProject("shop").startsByDay).toEqual(starts);
    expect(h.api.listCards()).toEqual(cards);
    expect(troubles(h)[0]).toMatchObject({ who: "nobody", canRetry: true });
    await h.api.retryStopped("shop", id, h.deps);
    expect([h.task(id).status, h.launcher.started.length, troubles(h)]).toEqual(["running", 3, []]);
    await expect(h.api.retryStopped("shop", id, h.deps)).rejects.toThrow(/changed meanwhile/);
  });

  it("offers no try that can't help, and says nothing of what was set aside on purpose", async () => {
    const h = setup();
    const { id } = h.add("Fix the header");
    await h.tick();
    h.launcher.finish(1, { kind: "failed", cause: "spec", summary: "The step names a page that doesn't exist." });
    await h.tick();
    h.api.store.updateCards((file) => file.cards.forEach((card) => { card.answer = { optionId: null, note: "", answeredAt: "2026-12-24T12:00:00Z", by: "arcadia" }; }));
    h.api.store.updateProject("shop", (project) => { Object.assign(project.tasks[0], { status: "failed", openCardId: null }); }, new Date());
    expect(troubles(h)).toMatchObject([{ who: "nobody", canRetry: false }]);
    await expect(h.api.retryStopped("shop", id, h.deps)).rejects.toThrow(/something has to change first/);
    h.api.store.updateProject("shop", (project) => { Object.assign(project.tasks[0].attempts[0], { cause: "blocked", summary: "Stood down by the coordinator." }); }, new Date());
    expect(troubles(h)).toEqual([]);
  });
});

describe("watching a project with a long history", () => {
  // The operator app runs this watch beside its pages, so its reads hold every page up.
  it("reads the project no more often for more finished tasks, and lets a waiting request through first", async () => {
    const h = setup();
    const read = vi.spyOn(h.api.store, "readProject");
    const watch = async () => {
      read.mockClear();
      let readsBefore = -1;
      setImmediate(() => { readsBefore = read.mock.calls.length; });
      await h.api.pollWorkers(h.deps);
      expect(readsBefore).toBe(0);
      return read.mock.calls.length;
    };
    const { id } = h.add("Finished long ago");
    h.api.store.updateProject("shop", (project) => { project.tasks[0].status = "done"; });
    const few = await watch();
    h.api.store.updateProject("shop", (project) => {
      for (let i = 0; i < 40; i += 1) project.tasks.push({ ...h.task(id), id: `task_old_${i}` });
    });
    expect(await watch()).toBe(few);
  });
});
