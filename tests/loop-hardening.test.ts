import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { LoopStore, withFileLock } from "../src/loop/store.js";
import { STALL_RESUME_NOTE } from "../src/loop/tick.js";
import { CliWorkerLauncher, continuationNote, priorWork } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-hardening-"));
  temporary.push(dir);
  return dir;
}

/** A launcher whose workers report activity only when told to. */
class QuietLauncher implements WorkerLauncher {
  readonly name = "quiet";
  started: WorkerStartRequest[] = [];
  results = new Map<string, WorkerOutcome | null>();
  activity = new Map<string, Date>();
  stopped: string[] = [];
  byAttempt = new Map<string, WorkerHandle>();
  resumable = true;
  constructor(private readonly clock: () => Date) {}
  canResume(): string | null {
    return this.resumable ? null : "folder gone";
  }
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started.push(request);
    const id = `w${this.started.length}`;
    this.results.set(id, null);
    this.activity.set(id, this.clock());
    return { id, sessionId: request.resume?.sessionId ?? `0f9e6c1a-3b2d-4c5e-8f70-11223344556${this.started.length}` };
  }
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    return this.results.get(handle.id) ?? null;
  }
  async stop(handle: WorkerHandle): Promise<boolean> {
    this.stopped.push(handle.id);
    if (this.results.get(handle.id) === null) this.results.set(handle.id, { kind: "failed", summary: "stopped", retryable: true });
    return true;
  }
  lastActivity(handle: WorkerHandle): Date | null {
    return this.activity.get(handle.id) ?? null;
  }
  findByAttempt(attemptId: string): WorkerHandle | null {
    return this.byAttempt.get(attemptId) ?? null;
  }
}

const clear = () => ({ ok: true as const });

function setup() {
  const state = tempDir();
  let now = new Date("2026-12-11T12:00:00Z");
  const clock = () => now;
  const api = new LoopApi(state, {}, clock);
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
  const { task } = api.addQuickTask("ppn", "Build the intake page -- Page loads");
  const launcher = new QuietLauncher(clock);
  const deps = { launcher, provider: "claude", spendCheck: clear };
  const advance = (minutes: number) => {
    now = new Date(now.getTime() + minutes * 60_000);
  };
  // The operator app polls every 30 seconds; this walks the clock forward the same way.
  const watch = async (minutes: number) => {
    for (let i = 0; i < minutes; i += 1) {
      advance(1);
      await api.pollWorkers(deps);
    }
  };
  // The app has been watching before the launch.
  const launch = async () => {
    await api.pollWorkers(deps);
    return api.launchTask("ppn", task.id, deps);
  };
  return { api, launcher, deps, taskId: task.id, advance, watch, state, clock, launch };
}

describe("stalled workers", () => {
  it("stops a worker quiet for 15 minutes and restarts it once, continuing its session", async () => {
    const { api, launcher, taskId, watch, launch } = setup();
    await launch();
    await watch(15);
    expect(launcher.stopped).toEqual([]);
    await watch(1);
    expect(launcher.stopped).toEqual(["w1"]);
    expect(launcher.started).toHaveLength(2);
    const restart = launcher.started[1];
    expect(restart.resume).toEqual({ sessionId: "0f9e6c1a-3b2d-4c5e-8f70-112233445561", workerId: "w1" });
    expect(restart.brief).toContain(STALL_RESUME_NOTE);
    const task = api.getProject("ppn").tasks.find((item) => item.id === taskId)!;
    expect(task.status).toBe("running");
    expect(task.attempts).toHaveLength(2);
    expect(task.attempts[0]).toMatchObject({ outcome: "failed", stalled: true, workerId: "w1" });
    expect(task.attempts[1]).toMatchObject({ afterStall: true, launchedBy: "operator", workerId: "w2", resumedFrom: task.attempts[0].id });
    expect(api.listCards({ open: true })).toHaveLength(0);
  });

  it("raises a card when the restarted worker goes quiet too", async () => {
    const { api, launcher, taskId, watch, launch } = setup();
    await launch();
    await watch(16);
    await watch(16);
    expect(launcher.started).toHaveLength(2);
    expect(launcher.stopped).toEqual(["w1", "w2"]);
    const task = api.getProject("ppn").tasks.find((item) => item.id === taskId)!;
    expect(task.status).toBe("needs-you");
    expect(task.attempts[1]).toMatchObject({ outcome: "failed", stalled: true });
    const [card] = api.listCards({ open: true });
    expect(card.kind).toBe("failed");
    expect(card.body).toMatch(/already been restarted once/);
  });

  it("keeps a worker that is still writing, however long it runs short of the backstop", async () => {
    const { api, launcher, deps, taskId, watch, clock } = setup();
    await api.launchTask("ppn", taskId, deps);
    for (let i = 0; i < 6; i += 1) {
      await watch(10);
      launcher.activity.set("w1", clock());
    }
    expect(launcher.stopped).toEqual([]);
    expect(api.getProject("ppn").settings).toMatchObject({ stallMinutes: 15, maxRunMinutes: 360 });
  });

  it("doesn't count a host sleep as quiet time", async () => {
    const { api, launcher, deps, watch, advance, launch } = setup();
    await launch();
    await watch(5);
    advance(3 * 60);
    await api.pollWorkers(deps);
    expect(launcher.stopped).toEqual([]);
    await watch(14);
    expect(launcher.stopped).toEqual([]);
    await watch(2);
    expect(launcher.stopped).toEqual(["w1"]);
  });

  it("restarts with a fresh worker from the stalled branch when the session can't resume", async () => {
    const { launcher, watch, launch } = setup();
    launcher.resumable = false;
    await launch();
    await watch(16);
    const restart = launcher.started[1];
    expect(restart.resume).toBeUndefined();
    expect(restart.prior).toMatchObject({ workerId: "w1" });
    expect(restart.brief).toMatch(/quiet/);
  });

  it("starts a later fresh retry from the branch the resumed attempts worked on", async () => {
    const { api, launcher, deps, taskId, watch, launch } = setup();
    await launch();
    await watch(16);
    await watch(16);
    const [card] = api.listCards({ open: true });
    api.answerCard(card.id, { optionId: "retry" });
    await api.launchTask("ppn", taskId, deps);
    const first = api.getProject("ppn").tasks[0].attempts[0];
    expect(launcher.started[2].prior).toMatchObject({ attemptId: first.id, workerId: "w2" });
  });

  it("raises a card for a loop-started task whose restart the rails refuse", async () => {
    const state = tempDir();
    let now = new Date("2026-12-11T12:00:00Z");
    const api = new LoopApi(state, { ARCADIA_LOOP: "1", ARCADIA_RECOVERY: "0" }, () => now);
    api.registerProject({ slug: "ppn", title: "PPN", repoPath: tempDir(), settings: { maxStartsPerDay: 1 } });
    api.setEnabled(true);
    const plan = api.addPlan("ppn", { title: "P", outcome: "o" });
    api.addTask("ppn", { planId: plan.id, title: "T", acceptance: ["works"] });
    api.setPlanStatus("ppn", plan.id, "approved");
    const launcher = new QuietLauncher(() => now);
    const deps = { launcher, provider: "claude", spendCheck: clear };
    await api.pollWorkers(deps);
    await api.tick(deps);
    for (let i = 0; i < 16; i += 1) {
      now = new Date(now.getTime() + 60_000);
      await api.pollWorkers(deps);
    }
    expect(launcher.started).toHaveLength(1);
    expect(api.getProject("ppn").tasks[0].status).toBe("needs-you");
    expect(api.listCards({ open: true })[0].body).toMatch(/daily cap/);
  });

  it("raises the card instead of restarting when the OFF switch is set", async () => {
    const { api, launcher, watch, launch } = setup();
    await launch();
    api.turnOff("bed");
    await watch(16);
    expect(launcher.started).toHaveLength(1);
    const [card] = api.listCards({ open: true });
    expect(card.body).toMatch(/could not be restarted: the loop's OFF switch is set/);
  });

  it("reads an old saved two-hour deadline as the new backstop", () => {
    const state = tempDir();
    const store = new LoopStore(state);
    mkdirSync(path.join(state, "projects"), { recursive: true });
    const api = new LoopApi(state, {});
    api.registerProject({ slug: "old", title: "Old", repoPath: tempDir() });
    const file = path.join(state, "projects", "old.json");
    const saved = JSON.parse(readFileSync(file, "utf8"));
    delete saved.settings.stallMinutes;
    saved.settings.maxRunMinutes = 120;
    writeFileSync(file, JSON.stringify(saved));
    expect(store.requireProject("old").settings).toMatchObject({ stallMinutes: 15, maxRunMinutes: 360 });
    saved.settings.maxRunMinutes = 90;
    writeFileSync(file, JSON.stringify(saved));
    expect(store.requireProject("old").settings.maxRunMinutes).toBe(90);
  });
});

describe("safe to repeat", () => {
  it("adopts a worker whose handle was never saved instead of failing or doubling it", async () => {
    const { api, launcher, deps, taskId, state } = setup();
    const store = new LoopStore(state);
    await api.launchTask("ppn", taskId, deps);
    const attemptId = api.getProject("ppn").tasks[0].attempts[0].id;
    // As if the host stopped right after starting the worker: no handle on the attempt.
    store.updateProject("ppn", (project) => {
      project.tasks[0].attempts[0].workerId = null;
    });
    launcher.byAttempt.set(attemptId, { id: "w1", sessionId: "s" });
    await api.pollWorkers(deps);
    expect(api.getProject("ppn").tasks[0]).toMatchObject({ status: "running", attempts: [{ workerId: "w1" }] });
    launcher.results.set("w1", { kind: "done", summary: "Built", links: [] });
    await api.pollWorkers(deps);
    expect(api.getProject("ppn").tasks[0].status).toBe("done");
    expect(launcher.started).toHaveLength(1);
  });

  it("refuses to start a task while an earlier worker on it is still running", async () => {
    const { api, launcher, deps, taskId, state } = setup();
    const store = new LoopStore(state);
    await api.launchTask("ppn", taskId, deps);
    // A stale record says ready, but w1 is alive.
    store.updateProject("ppn", (project) => {
      project.tasks[0].status = "ready";
      project.tasks[0].attempts[0].endedAt = "2026-12-11T12:00:00Z";
    });
    await expect(api.launchTask("ppn", taskId, deps)).rejects.toThrow(/still running/);
    expect(launcher.started).toHaveLength(1);
  });

  it("never loses a write when two writers change the same file", () => {
    const state = tempDir();
    const store = new LoopStore(state);
    const file = path.join(state, "cards.json");
    let inner = 0;
    withFileLock(file, () => {
      // Re-entrant in one process.
      withFileLock(file, () => {
        inner += 1;
      });
    });
    expect(inner).toBe(1);
    // A lock left by a crashed writer is broken after 30 seconds.
    writeFileSync(`${file}.lock`, "");
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${file}.lock`, old, old);
    store.updateCards((cards) => cards.batches.push({ id: "b", createdAt: "x", cardIds: [], headline: "h" }));
    expect(store.readCards().batches).toHaveLength(1);
  });

  it("breaks a tick lock whose process is gone, and keeps one whose process lives", () => {
    const state = tempDir();
    const store = new LoopStore(state);
    writeFileSync(path.join(state, "tick.lock"), "999999999 2026-12-11T00:00:00Z x\n");
    const release = store.acquireTickLock();
    expect(release).not.toBeNull();
    expect(store.acquireTickLock()).toBeNull();
    release!();
  });
});

describe("worker launcher", () => {
  function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x" } });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  }

  async function finishedRun(branch: string, output: string, delivery: "matching" | "stale" | "none", prNumber = 3656, code = 0) {
    const loop = setup();
    await loop.launch();
    const runsDir = tempDir();
    const run = path.join(runsDir, "w1");
    const cwd = path.join(run, "worktree");
    mkdirSync(cwd, { recursive: true });
    git(cwd, "init", "-q", "-b", "main");
    git(cwd, "commit", "-q", "--allow-empty", "-m", "base");
    const base = git(cwd, "rev-parse", "HEAD");
    git(cwd, "checkout", "-qb", branch);
    if (delivery !== "none") git(cwd, "commit", "-q", "--allow-empty", "-m", "deliver the change");
    git(cwd, "remote", "add", "origin", "https://github.com/pmark/arcadia.git");
    const link = `https://github.com/pmark/arcadia/pull/${prNumber}`;
    const prs = delivery === "none" ? [] : [{
      headRefOid: delivery === "stale" ? base : git(cwd, "rev-parse", "HEAD"),
      isCrossRepository: false, isDraft: false, state: "MERGED", title: `Recovered PR ${prNumber}`, url: link
    }];
    const bin = tempDir();
    // Bind the GitHub reply to the same branch and repository as the real lookup.
    writeFileSync(path.join(bin, "gh"), [
      "#!/bin/sh",
      '[ "$1 $2 $3 $4 $5 $6 $7 $8" = "pr list --repo pmark/arcadia --head $EXPECTED_BRANCH --state all" ] || exit 1',
      'printf "%s" "$PR_RESPONSE"'
    ].join("\n"), { mode: 0o755 });
    writeFileSync(path.join(run, "exit"), String(code));
    writeFileSync(path.join(run, "out.log"), output);
    const launcher = new CliWorkerLauncher({
      runsDir, identity: null, command: ["true"],
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, EXPECTED_BRANCH: branch, PR_RESPONSE: JSON.stringify(prs) }
    });
    await loop.api.pollWorkers({ ...loop.deps, launcher });
    const task = loop.api.getProject("ppn").tasks[0];
    return { task, card: loop.api.store.readCards().cards.at(-1), link };
  }

  it.each([
    ["Vision Board M0.2", "loop/task_c9de1d9b4c-att_6bcf79e315", 3656],
    ["read-only GitHub checks", "loop/task_6c23bf7483-att_3c06d14729", 3649]
  ])("records the December 17–18 %s delivery without an outcome line", async (_title, branch, number) => {
    const { task, card, link } = await finishedRun(branch, "The pull request is ready.", "matching", number);
    expect(task).toMatchObject({ status: "done", pendingMerges: [link], attempts: [{ outcome: "done", links: [link] }] });
    expect(card).toMatchObject({ kind: "done", links: [link] });
  });

  it("uses inline outcome JSON and preserves its PR link", async () => {
    const url = "https://github.com/pmark/arcadia/pull/3649";
    const inline = JSON.stringify({ kind: "done", summary: 'Checked {read-only} calls: "passing".', links: [url] });
    const { task, card } = await finishedRun("loop/inline", `Result: \`${inline}\` — finished.`, "none");
    expect(task).toMatchObject({ status: "done", pendingMerges: [url] });
    expect(card).toMatchObject({ kind: "done", links: [url], body: expect.stringContaining("Checked {read-only} calls") });
  });

  it("recovers the PR link when the inline outcome leaves it out", async () => {
    const { task, card, link } = await finishedRun("loop/inline-delivery", 'Result: {"kind":"done","summary":"Checks passed."}', "matching");
    expect(task).toMatchObject({ status: "done", pendingMerges: [link] });
    expect(card).toMatchObject({ links: [link], body: expect.stringContaining("Checks passed.") });
  });

  it.each(["none", "stale"] as const)("records failure and its reason when PR evidence is %s", async (delivery) => {
    const { task, card } = await finishedRun("loop/incomplete", "Stopping here.", delivery);
    expect(task.attempts[0]).toMatchObject({ outcome: "failed", summary: expect.stringContaining("No unique open or merged") });
    expect(card?.kind).not.toBe("done");
  });

  it("does not infer delivery from a matching PR after a nonzero exit", async () => {
    const { task } = await finishedRun("loop/nonzero", "Stopped.", "matching", 3656, 1);
    expect(task.attempts[0]).toMatchObject({ outcome: "failed", summary: expect.stringContaining("exited with code 1") });
  });

  it("starts a retry from the earlier attempt's branch when it left commits, and says so in the brief", async () => {
    const repo = tempDir();
    git(repo, "init", "-q", "-b", "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "base");
    const runs = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: runs, identity: null, command: ["sh", "-c", "git log --format=%s -1"] });
    const project = { slug: "ppn", repoPath: repo } as WorkerStartRequest["project"];
    const task = { id: "tsk_1" } as WorkerStartRequest["task"];
    const plan = {} as WorkerStartRequest["plan"];

    const first = await launcher.start({ project, plan, task, attemptId: "att_1", brief: "Do it" });
    expect(priorWork(repo, "loop/tsk_1-att_1")).toBeNull();
    git(path.join(runs, first.id, "worktree"), "commit", "-q", "--allow-empty", "-m", "half done");
    expect(priorWork(repo, "loop/tsk_1-att_1")).toEqual({ branch: "loop/tsk_1-att_1", commits: 1, behind: 0 });

    const second = await launcher.start({ project, plan, task, attemptId: "att_2", brief: "Do it", prior: { attemptId: "att_1", workerId: first.id, links: ["https://github.com/o/r/pull/7"] } });
    expect(git(path.join(runs, second.id, "worktree"), "log", "--format=%s", "-1")).toBe("half done");
    const brief = readFileSync(path.join(runs, second.id, "brief.md"), "utf8");
    expect(brief).toContain("Do it");
    expect(brief).toContain("https://github.com/o/r/pull/7");
    expect(continuationNote({ branch: "loop/tsk_1-att_9", commits: 2 }, [])).toContain(`startswith("loop/tsk_1-")`);
    expect(launcher.findByAttempt("att_2")).toMatchObject({ id: second.id });
    expect(launcher.lastActivity({ id: second.id })).toBeInstanceOf(Date);
  });

  it("finds a resumed worker's worktree through the worker it continued", () => {
    const runs = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: runs, identity: null });
    mkdirSync(path.join(runs, "wrk_a", "worktree"), { recursive: true });
    mkdirSync(path.join(runs, "wrk_b"));
    writeFileSync(path.join(runs, "wrk_b", "meta.json"), JSON.stringify({ resumes: "wrk_a" }));
    mkdirSync(path.join(runs, "wrk_c"));
    writeFileSync(path.join(runs, "wrk_c", "meta.json"), JSON.stringify({ resumes: "wrk_b" }));
    expect(launcher.worktreeOf("wrk_c")).toBe(path.join(runs, "wrk_a", "worktree"));
    expect(launcher.canResume({ sessionId: "s", workerId: "wrk_c" })).toBeNull();
    expect(launcher.worktreeOf("wrk_none")).toBeNull();
  });

  it("fails a run that never got as far as its process, and can stop it", async () => {
    const runs = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: runs, identity: null, worktree: false, command: ["true"] });
    const dir = path.join(runs, "wrk_dead");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "meta.json"), "{}");
    expect(await launcher.poll({ id: "wrk_dead" })).toBeNull();
    const old = new Date(Date.now() - 120_000);
    utimesSync(dir, old, old);
    expect(await launcher.poll({ id: "wrk_dead" })).toMatchObject({ kind: "failed", summary: expect.stringMatching(/never started/) });
    expect(await launcher.stop({ id: "wrk_dead" })).toBe(true);
  });
});
