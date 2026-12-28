import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { parseBoard } from "../src/loop/board.js";
import { CliWorkerLauncher, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY, cleanAllowTools } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-board-"));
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
  finish(index: number, outcome: WorkerOutcome): void {
    this.results.set(`w${index}`, outcome);
  }
}

const BOARD = {
  title: "Focus Board",
  asOf: "2026-12-10T21:30:00Z",
  projects: [
    { slug: "ppn", title: "Private Practice Now", goal: "Announce the site.", stand: ["Live."] },
    { slug: "midi", title: "MIDI Opener", goal: "Ship 5.8.", stand: [] }
  ],
  steps: [
    { code: "PPN-1", project: "ppn", group: "Announce", kind: "agent", title: "Update the announcement draft", detail: "Bring it up to today's offer.", acceptance: ["Draft names the offer", "A PR is open"], persona: "clara" },
    {
      code: "PPN-2",
      project: "ppn",
      group: "Announce",
      kind: "you",
      title: "Check the retention log",
      detail: "Two minutes.",
      minutes: 2,
      instructions: ["Open the dashboard.", { text: "Look for this line:", command: "retention: deleted" }, { text: "Sign in", link: "https://dash.example.com" }]
    },
    { code: "MO-1", project: "midi", group: "Ship", kind: "agent-mac", title: "Archive the build", detail: "Build and archive.", allowTools: ["Bash(xcodebuild:*)", "Bash(rm -rf /)", "not a rule ("] }
  ]
};

const clear = () => ({ ok: true as const });

function setup(env: NodeJS.ProcessEnv = {}) {
  const state = tempDir();
  let now = new Date("2026-12-10T12:00:00Z");
  const api = new LoopApi(state, env, () => now);
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir() });
  api.importBoard(BOARD);
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: clear };
  return { api, launcher, deps, state, advance: (minutes: number) => (now = new Date(now.getTime() + minutes * 60_000)) };
}

describe("Focus Board file", () => {
  it("refuses boards that would confuse the launcher", () => {
    const step = BOARD.steps[0];
    expect(() => parseBoard({ ...BOARD, steps: [step, step] })).toThrow(/listed twice/);
    expect(() => parseBoard({ ...BOARD, steps: [{ ...step, project: "nope" }] })).toThrow(/doesn't list/);
    expect(() => parseBoard({ ...BOARD, steps: [{ ...step, kind: "robot" }] })).toThrow(/kind/);
    expect(() => parseBoard({ ...BOARD, steps: [{ ...step, persona: "hal" }] })).toThrow(/crew/);
    expect(() => parseBoard({ ...BOARD, steps: [{ ...BOARD.steps[1], instructions: [{ text: "x", link: "http://plain.example.com" }] }] })).toThrow(/https/);
  });

  it("keeps launches, ticks and done marks across a re-import", () => {
    const { api, deps } = setup();
    api.markBoardStep("PPN-2", { checked: [0, 2, 9] });
    return api.launchBoardStep("PPN-1", deps).then(() => {
      const before = api.board().steps.find((s) => s.code === "PPN-1")!;
      const report = api.importBoard({ ...BOARD, steps: [{ ...BOARD.steps[0], title: "Reworded" }, BOARD.steps[1]] });
      expect(report).toEqual({ added: [], updated: ["PPN-1", "PPN-2"], removed: ["MO-1"] });
      const view = api.board();
      expect(view.steps.find((s) => s.code === "PPN-1")).toMatchObject({ title: "Reworded", taskId: before.taskId });
      expect(view.steps.find((s) => s.code === "PPN-2")?.checked).toEqual([0, 2]);
    });
  });

  it("refuses a board that isn't one, instead of wiping the stored board", () => {
    const { api } = setup();
    expect(() => api.importBoard([])).toThrow(/JSON object/);
    expect(() => api.importBoard({ projects: {}, steps: [] })).toThrow(/projects must be a list/);
    expect(api.board().steps).toHaveLength(3);
    expect(api.importBoard({ projects: [], steps: [] }).removed).toHaveLength(3);
  });

  it("normalises instructions and drops unsafe permission rules", () => {
    const board = parseBoard(BOARD);
    expect(board.steps[1].instructions).toEqual([
      { text: "Open the dashboard." },
      { text: "Look for this line:", command: "retention: deleted" },
      { text: "Sign in", link: "https://dash.example.com" }
    ]);
    expect(board.steps[2].allowTools).toEqual(["Bash(xcodebuild:*)", "Bash(rm -rf /)"]);
    expect(cleanAllowTools(["Bash(a,b)", "Read", "x y"])).toEqual(["Read"]);
  });
});

describe("launching a board step", () => {
  it("starts one worker now, with the loop's flag and config both off", async () => {
    const { api, launcher, deps } = setup({});
    expect(api.status().gate.state).toBe("disabled");
    const { launch } = await api.launchBoardStep("ppn-1", deps);
    expect(launcher.started).toHaveLength(1);
    expect(launch.persona).toBe("clara");
    const project = api.getProject("ppn");
    const plan = project.plans.find((p) => p.source?.kind === "board")!;
    expect(plan).toMatchObject({ title: "Focus Board", status: "paused", outcome: "Announce the site." });
    const task = project.tasks.find((t) => t.id === launch.taskId)!;
    expect(task).toMatchObject({ title: "PPN-1: Update the announcement draft", status: "running", boardCode: "PPN-1", acceptance: ["Draft names the offer", "A PR is open"] });
    expect(task.attempts[0].launchedBy).toBe("operator");
    expect(launcher.started[0].brief).toContain("Draft names the offer");
    expect(api.board().steps[0].task).toMatchObject({ status: "running", persona: "clara" });
  });

  it("refuses with a reason the operator can act on", async () => {
    const { api, deps } = setup();
    await expect(api.launchBoardStep("PPN-2", deps)).rejects.toThrow(/yours to do/);
    await expect(api.launchBoardStep("MO-1", deps)).rejects.toThrow(/MIDI Opener isn.t set up yet\. .*pick its folder\. Use "Set up" on its step\./);
    await expect(api.launchBoardStep("NOPE-1", deps)).rejects.toThrow(/No step/);
    await expect(api.launchBoardStep("PPN-1", { ...deps, spendCheck: () => ({ ok: false as const, reason: "Spend guard: risk." }) })).rejects.toThrow(/risk/);

    api.turnOff("bed");
    await expect(api.launchBoardStep("PPN-1", deps)).rejects.toThrow(/OFF switch/);
    api.turnOn();
    api.updateSettings("ppn", { paused: true });
    await expect(api.launchBoardStep("PPN-1", deps)).rejects.toThrow(/paused/);
    api.updateSettings("ppn", { paused: false });

    await api.launchBoardStep("PPN-1", deps);
    await expect(api.launchBoardStep("PPN-1", deps)).rejects.toThrow(/already running/);
  });

  it("gives the worker the step's extra permissions", async () => {
    const { api, deps, launcher } = setup();
    api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: tempDir() });
    await api.launchBoardStep("MO-1", deps);
    const task = launcher.started[0].task;
    expect(task.allowTools).toEqual(["Bash(xcodebuild:*)", "Bash(rm -rf /)"]);
    const command = new CliWorkerLauncher({ runsDir: tempDir() }).commandFor(task);
    const allow = command[command.indexOf("--allowedTools") + 1];
    expect(allow).toContain("Bash(git:*)");
    expect(allow).toContain("Bash(xcodebuild:*)");
    expect(command[command.indexOf("--disallowedTools") + 1]).toBe(DEFAULT_WORKER_DENY.join(","));
    expect(command).toContain("acceptEdits");
  });

  it("keeps one deny list when the always-ask commands must be denied outright", () => {
    const command = new CliWorkerLauncher({ runsDir: tempDir() }).commandFor({ allowTools: [] }, undefined, [], DEFAULT_WORKER_ASK);
    expect(command.filter((part) => part === "--disallowedTools")).toHaveLength(1);
    expect(command[command.indexOf("--disallowedTools") + 1]).toBe([...DEFAULT_WORKER_DENY, ...DEFAULT_WORKER_ASK].join(","));
  });

  it("relaunches with the step as it reads now, keeping the task and its attempts", async () => {
    const { api, deps, launcher } = setup();
    api.registerProject({ slug: "midi", title: "MIDI Opener", repoPath: tempDir() });
    await api.launchBoardStep("MO-1", deps);
    launcher.finish(1, { kind: "failed", summary: "xcrun was refused", retryable: true });
    await api.pollWorkers(deps);
    api.answerCard(api.listCards({ open: true })[0].id, { optionId: "retry" });
    api.importBoard({ ...BOARD, steps: BOARD.steps.map((s) => (s.code === "MO-1" ? { ...s, allowTools: ["Bash(xcrun:*)"], acceptance: ["Verify the archive validates"], persona: undefined } : s)) });
    await api.launchBoardStep("MO-1", deps);
    expect(launcher.started[1].task.id).toBe(launcher.started[0].task.id);
    // With no persona named, the crew member is inferred again from the step as it reads now.
    expect(launcher.started[1].task).toMatchObject({ allowTools: ["Bash(xcrun:*)"], acceptance: ["Verify the archive validates"], persona: "quinn" });
    expect(api.getProject("midi").tasks[0].attempts).toHaveLength(2);
  });

  it("starts one worker when two presses race", async () => {
    const { api, deps, launcher } = setup();
    const results = await Promise.allSettled([api.launchBoardStep("PPN-1", deps), api.launchBoardStep("PPN-1", deps)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(launcher.started).toHaveLength(1);
    expect(api.getProject("ppn").tasks).toHaveLength(1);
  });

  it("puts a hand launch's first failure in front of the operator, and Try again plus Launch runs it again", async () => {
    const { api, deps, launcher } = setup();
    await api.launchBoardStep("PPN-1", deps);
    launcher.finish(1, { kind: "failed", summary: "gh pr create was refused", retryable: true });
    await api.pollWorkers(deps);
    const step = api.board().steps[0];
    expect(step.task?.status).toBe("needs-you");
    const card = api.listCards({ open: true })[0];
    expect(card).toMatchObject({ kind: "failed", body: "gh pr create was refused", recommended: "retry" });
    await expect(api.launchBoardStep("PPN-1", deps)).rejects.toThrow(/waiting on your answer/);
    api.answerCard(card.id, { optionId: "retry" });
    await api.launchBoardStep("PPN-1", deps);
    expect(launcher.started).toHaveLength(2);
    expect(launcher.started[1].brief).toContain("gh pr create was refused");
  });

  it("is watched while the loop is off, and the loop's own ticks never start board tasks", async () => {
    const { api, deps, launcher } = setup({ ARCADIA_LOOP: "1" });
    api.setEnabled(true);
    await api.launchBoardStep("PPN-1", deps);
    launcher.finish(1, { kind: "done", summary: "PR opened", links: ["https://github.com/acme/ppn/pull/7"] });
    api.setEnabled(false);
    await api.pollWorkers(deps);
    expect(api.board().steps[0].task).toMatchObject({ status: "done", pendingMerges: ["https://github.com/acme/ppn/pull/7"] });
    // A board task put back to ready is not picked up by a tick: its plan stays paused.
    await api.resetTask("ppn", api.board().steps[0].task!.id, "ready");
    api.setEnabled(true);
    const report = await api.tick(deps);
    expect(report.projects[0].started).toBeNull();
    expect(launcher.started).toHaveLength(1);
  });

  it("ticks instructions and marks steps done by hand", () => {
    const { api } = setup();
    expect(api.markBoardStep("PPN-2", { checked: [1, 1, 0] }).checked).toEqual([0, 1]);
    expect(() => api.markBoardStep("PPN-1", { checked: [0] })).toThrow(/agent's step/);
    expect(api.markBoardStep("PPN-1", { done: true }).doneAt).toBe("2026-12-10T12:00:00.000Z");
    expect(api.markBoardStep("PPN-1", { done: false }).doneAt).toBeNull();
  });

  it("Issue 3719: marking a finished step done again keeps its first finish time; reopening and finishing records a new one", () => {
    const { api, advance } = setup();
    const first = api.markBoardStep("PPN-2", { done: true });
    expect(first).toMatchObject({ doneAt: "2026-12-10T12:00:00.000Z", doneBy: "operator", operatorCompletedAt: "2026-12-10T12:00:00.000Z" });
    // A replayed or double-tapped Mark done, a minute later, changes nothing.
    advance(1);
    const before = JSON.stringify(api.board().steps.find((step) => step.code === "PPN-2"));
    api.markBoardStep("PPN-2", { done: true });
    expect(JSON.stringify(api.board().steps.find((step) => step.code === "PPN-2"))).toBe(before);
    // A deliberate reopen, then a new finish, records the new time.
    advance(1);
    expect(api.markBoardStep("PPN-2", { done: false })).toMatchObject({ doneAt: null, doneBy: null });
    advance(1);
    expect(api.markBoardStep("PPN-2", { done: true })).toMatchObject({ doneAt: "2026-12-10T12:03:00.000Z", doneBy: "operator", operatorCompletedAt: "2026-12-10T12:03:00.000Z" });
  });

  it("renames a project on its record and its board entry, and a re-import keeps the new name", () => {
    const { api, state } = setup();
    expect(api.renameProject("ppn", "  PPN   Platform ")).toEqual({ slug: "ppn", title: "PPN Platform", before: "Private Practice Now" });
    expect(new LoopApi(state, {}, () => new Date()).getProject("ppn").title).toBe("PPN Platform");
    expect(api.board().projects.find((p) => p.slug === "ppn")!.title).toBe("PPN Platform");
    api.importBoard(BOARD);
    expect(api.board().projects.find((p) => p.slug === "ppn")!.title).toBe("PPN Platform");
    expect(api.board().projects.find((p) => p.slug === "midi")!.title).toBe("MIDI Opener");
    expect(() => api.renameProject("ppn", "   ")).toThrow(/letter or digit/);
    expect(() => api.renameProject("ppn", "x".repeat(81))).toThrow(/80 characters/);
    expect(() => api.renameProject("nope", "Name")).toThrow();
    expect(api.getProject("ppn").title).toBe("PPN Platform");
  });

  it("rewrites a step's words for the coordinator, keeping the earlier wording", () => {
    const { api } = setup();
    api.markBoardStep("PPN-2", { checked: [0] });
    const before = api.board().steps.find((s) => s.code === "PPN-2")!;
    const step = api.reviseBoardStep("ppn-2", { why: "The logs aren't switched on yet.", instructions: [{ text: "Wait for the fix" }, { text: "Then look", command: "retention" }], by: "rowan" });
    expect(step.instructions).toEqual([{ text: "Wait for the fix" }, { text: "Then look", command: "retention" }]);
    expect(step.checked).toEqual([]);
    expect(step.revisions).toEqual([{ at: "2026-12-10T12:00:00.000Z", by: "rowan", why: "The logs aren't switched on yet.", title: before.title, detail: before.detail, instructions: before.instructions }]);
    expect(api.board().steps.find((s) => s.code === "PPN-2")!.revisions).toHaveLength(1);
    expect(() => api.reviseBoardStep("PPN-1", { why: "x", instructions: [{ text: "a" }], by: "rowan" })).toThrow(/agent's step/);
    expect(() => api.reviseBoardStep("PPN-2", { why: " ", title: "x", by: "rowan" })).toThrow(/why/);
    expect(() => api.reviseBoardStep("PPN-2", { why: "x", by: "rowan" })).toThrow(/Nothing to change/);
    expect(() => api.reviseBoardStep("PPN-2", { why: "x", instructions: [{ text: "a", link: "http://x" }], by: "rowan" })).toThrow(/https/);
    // A later import of the operator's board file keeps the history.
    api.importBoard(BOARD);
    expect(api.board().steps.find((s) => s.code === "PPN-2")!.revisions).toHaveLength(1);
  });
});

describe("the CLI worker launcher", () => {
  it("commits as the agent: author and committer are set on the worker's process", async () => {
    const runsDir = tempDir();
    const repo = tempDir();
    const launcher = new CliWorkerLauncher({
      runsDir,
      worktree: false,
      env: { PATH: process.env.PATH, GIT_COMMITTER_NAME: "The Operator" },
      command: ["sh", "-c", "printf '{\"kind\":\"done\",\"summary\":\"%s / %s\"}\\n' \"$GIT_AUTHOR_NAME\" \"$GIT_COMMITTER_NAME\""]
    });
    const api = new LoopApi(tempDir(), {});
    api.registerProject({ slug: "demo", title: "Demo", repoPath: repo });
    const task = api.addQuickTask("demo", "Say hello -- it says hello").task;
    const handle = await launcher.start({ project: api.getProject("demo"), plan: api.getProject("demo").plans[0], task, attemptId: "att_1", brief: "hi" });
    let outcome: WorkerOutcome | null = null;
    for (let i = 0; i < 50 && !outcome; i += 1) {
      outcome = await launcher.poll(handle);
      if (!outcome) await new Promise((r) => setTimeout(r, 100));
    }
    expect(outcome).toMatchObject({ kind: "done", summary: "Claudia Atlas / Claudia Atlas" });
  });

  it("refuses an identity the roster doesn't define instead of falling back to the operator's", () => {
    expect(() => new CliWorkerLauncher({ runsDir: tempDir(), identity: { agent: "robot", tier: "heavy" } })).toThrow(/No agent Git identity/);
  });
});
