import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { FixAlreadyOver, type FixPrState } from "../src/loop/prCustody.js";
import { fixSourceId, type FlowPr } from "../src/loop/prFlow.js";
import type { WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(number: number, headRef: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-pr-custody-"));
  dirs.push(dir);
  let now = new Date("2026-12-27T19:00:00Z");
  const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const api = new LoopApi(dir, {}, () => now);
  api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: dir, settings: { maxConcurrent: 5, maxStartsPerDay: 10 } });
  const flow: FlowPr = {
    repo: "pmark/arcadia", number, url: `https://github.com/pmark/arcadia/pull/${number}`, title: "December 27 replay",
    author: "atlas", draft: false, headSha: "abc1234", headRef, headRepo: "pmark/arcadia", baseRef: "main",
    createdAt: before(300), updatedAt: before(45), checks: "failing", mergeableState: "clean",
    stage: "needs-fix", owner: "ellis", move: "fix", why: "A check is failing.", review: { state: "none" },
    since: before(40), waitingMinutes: 40
  };
  const state: FixPrState = { state: "open", head: flow.headSha, headRef, pushedAt: before(45), checks: "failing", mergeableState: "clean" };
  const launcher = {
    name: "fake",
    start: vi.fn(async (_request: WorkerStartRequest) => ({ id: "fix-worker", sessionId: "fix-session" })),
    poll: vi.fn<() => Promise<WorkerOutcome | null>>(async () => null),
    stop: vi.fn(async () => true),
    lastActivity: vi.fn<() => Date | null>(() => null),
    worktreeOf: vi.fn<() => string | null>(() => null)
  };
  const deps = { launcher, provider: "fake", spendCheck: () => ({ ok: true as const }), readFixPr: vi.fn(async () => ({ ...state })) };
  return {
    dir, api, flow, state, launcher, deps, before,
    advance: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000); },
    tasks: () => api.getProject("arcadia").tasks,
    launch: (by: "loop" | "operator" = "loop") => api.launchPrFix("arcadia", flow, deps, by)
  };
}

it("#3851 waits for a fixer on the previous head, then waits out the new head's quiet period", async () => {
  const h = fixture(3851, "loop/site-release-no-version");
  const first = await h.launch();
  h.flow.headSha = h.state.head = "def5678";
  expect(h.api.prFixing("arcadia", h.flow)).toBe(true);
  await expect(h.launch()).rejects.toThrow("worker already on PR #3851");
  expect(h.tasks()).toHaveLength(1);
  expect(h.tasks()[0].sourceId).toBe(fixSourceId({ ...h.flow, headSha: "abc1234" }));
  h.api.store.updateProject("arcadia", (project) => { project.tasks.find((task) => task.id === first.taskId)!.status = "done"; });
  h.state.pushedAt = h.before(0);
  h.advance(29);
  await expect(h.launch()).rejects.toThrow("30 quiet minutes");
  h.advance(1);
  await expect(h.launch()).resolves.toHaveProperty("taskId");
  expect(h.launcher.start).toHaveBeenCalledTimes(2);
});

it("resumes the same fixer immediately after its push, while still excluding other workers", async () => {
  const h = fixture(3869, "loop/pr-fix");
  const { taskId, attemptId } = await h.launch();
  h.launcher.poll.mockResolvedValueOnce({ kind: "done", summary: "Pushed the first fix", links: [h.flow.url] });
  h.state.head = "def5678";
  h.state.pushedAt = h.before(0);
  await h.api.pollWorkers(h.deps);

  const author = h.api.addQuickTask("arcadia", "Author is still working -- Finish the change").task;
  h.state.headRef = `loop/${author.id}-attempt`;
  h.api.store.updateProject("arcadia", (project) => { project.tasks.find((task) => task.id === author.id)!.status = "running"; });
  const resume = () => h.api.resumeTask("arcadia", taskId, "Fix the remaining failure", h.deps);
  await expect(resume()).rejects.toThrow("worker already on PR #3869");
  expect(h.launcher.start).toHaveBeenCalledTimes(1);

  h.state.headRef = h.flow.headRef;
  h.state.checks = "passing";
  await expect(resume()).rejects.toBeInstanceOf(FixAlreadyOver);
  h.state.checks = "failing";
  await expect(resume()).resolves.toHaveProperty("taskId", taskId);
  expect(h.launcher.start.mock.calls[1][0].resume).toEqual({ sessionId: "fix-session", workerId: "fix-worker" });
  expect(h.tasks().find((task) => task.id === taskId)?.attempts[1].resumedFrom).toBe(attemptId);
});

it("restarts a stalled fixer immediately after its push, after stopping the old worker", async () => {
  const h = fixture(3869, "loop/pr-fix");
  await h.api.pollWorkers(h.deps);
  const { taskId } = await h.launch();
  h.launcher.lastActivity.mockReturnValue(new Date(h.before(0)));
  h.advance(10);
  await h.api.pollWorkers(h.deps);
  h.advance(10);
  h.state.head = "def5678";
  h.state.pushedAt = h.before(0);
  await h.api.pollWorkers(h.deps);

  expect(h.launcher.stop).toHaveBeenCalledExactlyOnceWith({ id: "fix-worker" });
  expect(h.launcher.start).toHaveBeenCalledTimes(2);
  expect(h.launcher.stop.mock.invocationCallOrder[0]).toBeLessThan(h.launcher.start.mock.invocationCallOrder[1]);
  expect(h.launcher.start.mock.calls[1][0]).toMatchObject({ task: { id: taskId }, prior: { workerId: "fix-worker" } });
  expect(h.tasks()[0].attempts[0]).toMatchObject({ outcome: "failed", stalled: true });
  expect(h.tasks()[0].status).toBe("running");
});

it("#3856 waits for the original worker, then lets only one of a sweep and a manual press start", async () => {
  const h = fixture(3856, "loop/task_fe40123268-att_885cbca012");
  const plan = h.api.addPlan("arcadia", { title: "Author", outcome: "Release history" });
  const author = h.api.addTask("arcadia", { planId: plan.id, title: "Author", acceptance: ["Ship history"], persona: "ellis" });
  h.state.headRef = h.flow.headRef = `loop/${author.id}-att_885cbca012`;
  h.api.store.updateProject("arcadia", (project) => { project.tasks[0].status = "running"; });
  await expect(h.launch()).rejects.toThrow("worker already on PR #3856");
  expect(h.launcher.start).not.toHaveBeenCalled();
  h.api.store.updateProject("arcadia", (project) => { project.tasks[0].status = "done"; });
  const both = await Promise.allSettled([h.launch(), h.launch("operator")]);
  expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(h.launcher.start).toHaveBeenCalledTimes(1);
  expect(h.tasks()).toHaveLength(2);
});

it.each(["merged", "closed", "green"] as const)("#3858 stops an in-flight fix when it is %s and names retained work once", async (over) => {
  const h = fixture(3858, "claude/project-thread-b3hpwt");
  const worktree = path.join(h.dir, "worker");
  mkdirSync(worktree);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: worktree, encoding: "utf8" }).trim();
  git("init", "-q");
  const commit = (name: string) => git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", name, "--allow-empty");
  commit("Remote head");
  h.flow.headSha = h.state.head = git("rev-parse", "HEAD");
  const { taskId } = await h.launch();
  h.launcher.worktreeOf.mockReturnValue(worktree);
  commit("Local fix");
  const local = git("rev-parse", "--short", "HEAD");
  writeFileSync(path.join(worktree, "unfinished.ts"), "still here");
  if (over === "green") h.state.checks = "passing";
  else h.state.state = over;
  await h.api.pollWorkers(h.deps);
  await h.api.pollWorkers(h.deps);
  expect(h.launcher.stop).toHaveBeenCalledExactlyOnceWith({ id: "fix-worker" });
  const task = h.tasks().find((item) => item.id === taskId)!;
  expect(task.status).toBe("done");
  expect(task.attempts[0].summary).toBe(`PR #3858 is already ${over}. The fixer stopped. Local work kept in "${worktree}": ?? unfinished.ts, commit ${local}.`);
  expect(h.api.listCards().filter((card) => card.taskId === taskId).map((card) => card.kind)).toEqual(["done"]);
});

it("does not start from a stale failing sweep after CI went green", async () => {
  const h = fixture(3858, "claude/project-thread-b3hpwt");
  h.state.checks = "passing";
  await expect(h.launch()).rejects.toBeInstanceOf(FixAlreadyOver);
  expect(h.tasks()).toHaveLength(0);
  expect(h.launcher.start).not.toHaveBeenCalled();
});

it("settles an obsolete fix after it exits when the launcher cannot stop it", async () => {
  const h = fixture(3869, "loop/pr-fix");
  const { taskId } = await h.launch();
  const deps = { ...h.deps, launcher: { ...h.launcher, stop: undefined } };
  h.state.state = "closed";
  await h.api.pollWorkers(deps);
  expect(h.tasks()[0].status).toBe("running");
  expect(h.api.listCards().filter((card) => card.taskId === taskId)).toEqual([]);

  h.launcher.poll.mockResolvedValueOnce({ kind: "failed", summary: "Worker exited", retryable: true });
  await h.api.pollWorkers(deps);
  await h.api.pollWorkers(deps);
  expect(h.tasks()[0]).toMatchObject({ status: "done", attempts: [{ summary: "PR #3869 is already closed. The fixer stopped." }] });
  expect(h.api.listCards().filter((card) => card.taskId === taskId).map((card) => card.kind)).toEqual(["done"]);
  expect(h.launcher.start).toHaveBeenCalledTimes(1);
});
