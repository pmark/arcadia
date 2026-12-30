import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { claudeHarness } from "../src/loop/harness/claude.js";
import { HIDDEN_ENV_OUTPUT, LAST_OUTPUT_LIMIT, lastOutputOf, operatorWords, OUTPUT_HEAD, OUTPUT_TAIL, progressOf, taskActiveAt, toolTarget, trimOutput, type SessionEntry } from "../src/loop/session.js";
import { cachedTranscript, findTranscript, parseChecklist, parseTranscript } from "../src/loop/harness/claudeTranscript.js";
import { resumeBrief } from "../src/loop/tick.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-session-"));
  temporary.push(dir);
  return dir;
}

const SESSION = "0f9e6c1a-3b2d-4c5e-8f70-112233445566";

class FakeLauncher implements WorkerLauncher {
  readonly name = "fake";
  started: WorkerStartRequest[] = [];
  results = new Map<string, WorkerOutcome | null>();
  failStart: string | null = null;
  refuseResume: string | null = null;
  canResume(): string | null {
    return this.refuseResume;
  }
  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    if (this.failStart) throw new Error(this.failStart);
    this.started.push(request);
    const id = `w${this.started.length}`;
    this.results.set(id, null);
    return { id, sessionId: request.resume?.sessionId ?? SESSION };
  }
  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    return this.results.get(handle.id) ?? null;
  }
  finish(index: number, outcome: WorkerOutcome): void {
    this.results.set(`w${index}`, outcome);
  }
}

const clear = () => ({ ok: true as const });

function setup() {
  const state = tempDir();
  const api = new LoopApi(state, {}, () => new Date("2026-12-11T12:00:00Z"));
  api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir() });
  const { task } = api.addQuickTask("ppn", "Build the intake page -- Page loads");
  const launcher = new FakeLauncher();
  const deps = { launcher, provider: "claude", spendCheck: clear };
  return { api, launcher, deps, taskId: task.id, state };
}

function line(value: unknown): string {
  return JSON.stringify(value);
}

const TRANSCRIPT = [
  line({ type: "summary", summary: "x" }),
  line({ type: "user", timestamp: "t0", message: { role: "user", content: "You are Ellis. Build the intake page." } }),
  line({ type: "assistant", timestamp: "t1", message: { content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "I'll split the form into steps." }] } }),
  line({ type: "assistant", timestamp: "t2", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/w/src/IntakePage.tsx" } }] } }),
  line({ type: "user", timestamp: "t2", message: { content: [{ type: "tool_result", content: "file body" }] } }),
  line({ type: "assistant", timestamp: "t3", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "pnpm test", description: "Run the tests" } }] } }),
  line({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "subagent chatter" }] } }),
  "not json",
  line({ type: "assistant", timestamp: "t4", message: { content: [{ type: "text", text: 'Opened the PR.\n{"kind":"done","summary":"Page built","links":["https://github.com/o/r/pull/1"]}' }] } }),
  line({ type: "user", timestamp: "t5", message: { content: resumeBrief("Save on every step.", "att_x") } }),
  line({ type: "assistant", timestamp: "t6", message: { content: [{ type: "text", text: "Saving on each step now." }] } })
].join("\n");

describe("session transcript", () => {
  it("turns a Claude Code transcript into brief, words, folded tools, outcome and the operator's own words", () => {
    const entries = parseTranscript(TRANSCRIPT);
    expect(entries.map((e) => e.kind)).toEqual(["brief", "text", "tools", "text", "outcome", "said", "text"]);
    expect(entries[2]).toEqual({ kind: "tools", at: "t2", steps: [{ tool: "Read", target: "IntakePage.tsx" }, { tool: "Bash", target: "Run the tests" }] });
    expect(entries[3]).toMatchObject({ kind: "text", text: "Opened the PR." });
    expect(entries[4]).toMatchObject({ kind: "outcome", outcome: { kind: "done", summary: "Page built" } });
    expect(entries[5]).toEqual({ kind: "said", text: "Save on every step.", at: "t5" });
  });

  it("puts each tool call's output on its own step, trimmed, and marks failures", () => {
    const long = Array.from({ length: 400 }, (_, i) => `line ${i}`).join("\n");
    const entries = parseTranscript([
      line({ type: "user", timestamp: "t0", message: { content: "brief" } }),
      line({ type: "assistant", timestamp: "t1", message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: { command: "pnpm test" } }, { type: "tool_use", id: "b", name: "Bash", input: { command: "pnpm build" } }] } }),
      line({ type: "user", timestamp: "t2", message: { content: [{ type: "tool_result", tool_use_id: "b", is_error: true, content: [{ type: "text", text: "Build failed\n" }] }, { type: "tool_result", tool_use_id: "a", content: long }] } })
    ].join("\n"));
    const [a, b] = (entries[1] as Extract<SessionEntry, { kind: "tools" }>).steps;
    expect(b).toEqual({ tool: "Bash", target: "pnpm build", output: "Build failed", failed: true });
    expect(a.output).toMatch(/^line 0\n/);
    expect(a.output).toMatch(/lines left out/);
    expect(a.output).toMatch(/line 399$/);
    expect(a.output!.length).toBeLessThan(OUTPUT_HEAD + OUTPUT_TAIL + 40);
    expect(trimOutput("short\n\n")).toBe("short");
  });

  it("never shows an .env file's output, and masks key shapes and terminal codes elsewhere", () => {
    const entries = parseTranscript([
      line({ type: "user", timestamp: "t0", message: { content: "brief" } }),
      line({ type: "assistant", timestamp: "t1", message: { content: [
        { type: "tool_use", id: "a", name: "Bash", input: { command: "cat .env.local", description: "Show settings" } },
        { type: "tool_use", id: "b", name: "Read", input: { file_path: "/w/app/.env" } },
        { type: "tool_use", id: "c", name: "Bash", input: { command: "env | grep TOKEN" } },
        { type: "tool_use", id: "d", name: "Grep", input: { pattern: "process.env.PORT" } }
      ] } }),
      line({ type: "user", timestamp: "t2", message: { content: [
        { type: "tool_result", tool_use_id: "a", content: "STRIPE_KEY=sk_live_abc" },
        { type: "tool_result", tool_use_id: "b", content: "DATABASE_URL=postgres://u:p@h/db" },
        { type: "tool_result", tool_use_id: "c", content: "\u001b[32mGITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123\u001b[0m" },
        { type: "tool_result", tool_use_id: "d", content: "server.ts: const port = process.env.PORT" }
      ] } })
    ].join("\n"));
    const [a, b, c, d] = (entries[1] as Extract<SessionEntry, { kind: "tools" }>).steps;
    expect([a.output, b.output]).toEqual([HIDDEN_ENV_OUTPUT, HIDDEN_ENV_OUTPUT]);
    expect(c.output).toMatch(/^GITHUB_TOKEN=\[redacted/);
    expect(c.output).not.toContain("ghp_");
    expect(c.output).not.toContain("\u001b");
    expect(d.output).toBe("server.ts: const port = process.env.PORT");
  });

  it("reads only the operator's words back out of a resume prompt", () => {
    expect(operatorWords(resumeBrief("  Use FormStep.\nThanks  ", "att_1"))).toBe("Use FormStep.\nThanks");
    expect(operatorWords("anything else")).toBeNull();
    expect(toolTarget({ command: "a very long command ".repeat(10) })).toHaveLength(80);
    expect(toolTarget(null)).toBeNull();
  });

  it("finds a transcript by session id and refuses anything that isn't a UUID", () => {
    const config = tempDir();
    mkdirSync(path.join(config, "projects", "-w-run"), { recursive: true });
    writeFileSync(path.join(config, "projects", "-w-run", `${SESSION}.jsonl`), TRANSCRIPT);
    expect(findTranscript(SESSION, config)).toContain(`${SESSION}.jsonl`);
    expect(findTranscript("../../etc/passwd", config)).toBeNull();
    expect(findTranscript("0f9e6c1a-3b2d-4c5e-8f70-000000000000", config)).toBeNull();
  });
});

describe("the worker's own checklist", () => {
  const todo = (todos: unknown[]) => line({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${Math.random()}`, name: "TodoWrite", input: { todos } }] } });

  it("reads TodoWrite's latest list, saying the item in progress in its own -ing words", () => {
    const list = parseChecklist([
      line({ type: "user", message: { content: "brief" } }),
      todo([{ content: "Find it", status: "pending", activeForm: "Finding it" }]),
      todo([
        { content: "Find it", status: "completed", activeForm: "Finding it" },
        { content: "Run the tests", status: "in_progress", activeForm: "Running the tests" },
        { content: "Open the PR", status: "pending", activeForm: "Opening the PR" }
      ]),
      line({ type: "assistant", isSidechain: true, message: { content: [{ type: "tool_use", name: "TodoWrite", input: { todos: [{ content: "subagent", status: "pending" }] } }] } })
    ].join("\n"));
    expect(list).toEqual([
      { text: "Find it", state: "done" },
      { text: "Running the tests", state: "doing" },
      { text: "Open the PR", state: "todo" }
    ]);
    expect(progressOf(list!)).toEqual({ done: 1, total: 3, now: "Running the tests" });
  });

  it("follows TaskCreate and TaskUpdate by the number each create's result names, and drops deleted ones", () => {
    const list = parseChecklist([
      line({ type: "assistant", message: { content: [
        { type: "tool_use", id: "c1", name: "TaskCreate", input: { subject: "Read the code", description: "x" } },
        { type: "tool_use", id: "c2", name: "TaskCreate", input: { subject: "Fix the email", description: "x" } },
        { type: "tool_use", id: "c3", name: "TaskCreate", input: { subject: "Spare", description: "x" } }
      ] } }),
      line({ type: "user", message: { content: [
        { type: "tool_result", tool_use_id: "c1", content: "Task #1 created successfully: Read the code" },
        { type: "tool_result", tool_use_id: "c2", content: [{ type: "text", text: "Task #2 created successfully: Fix the email" }] },
        { type: "tool_result", tool_use_id: "c3", content: "Task #3 created successfully: Spare" }
      ] } }),
      line({ type: "assistant", message: { content: [
        { type: "tool_use", id: "u1", name: "TaskUpdate", input: { taskId: "1", status: "completed" } },
        { type: "tool_use", id: "u2", name: "TaskUpdate", input: { taskId: "2", status: "in_progress", activeForm: "Fixing the email" } },
        { type: "tool_use", id: "u3", name: "TaskUpdate", input: { taskId: "3", status: "deleted" } },
        { type: "tool_use", id: "u4", name: "TaskUpdate", input: { taskId: "9", status: "completed" } }
      ] } })
    ].join("\n"));
    expect(list).toEqual([
      { text: "Read the code", state: "done" },
      { text: "Fixing the email", state: "doing" }
    ]);
  });

  it("says an item's subject again once it is done, and numbers an unnumbered create past the highest seen", () => {
    const list = parseChecklist([
      line({ type: "assistant", message: { content: [
        { type: "tool_use", id: "c1", name: "TaskCreate", input: { subject: "One" } },
        { type: "tool_use", id: "c2", name: "TaskCreate", input: { subject: "Two" } }
      ] } }),
      line({ type: "user", message: { content: [
        { type: "tool_result", tool_use_id: "c1", content: "Task #1 created" },
        { type: "tool_result", tool_use_id: "c2", content: "Task #2 created" }
      ] } }),
      line({ type: "assistant", message: { content: [
        { type: "tool_use", id: "u1", name: "TaskUpdate", input: { taskId: "1", status: "deleted" } },
        { type: "tool_use", id: "c3", name: "TaskCreate", input: { subject: "Three" } }
      ] } }),
      line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "c3", content: "created" }] } }),
      line({ type: "assistant", message: { content: [
        { type: "tool_use", id: "u2", name: "TaskUpdate", input: { taskId: "2", status: "in_progress", activeForm: "Doing two" } },
        { type: "tool_use", id: "u3", name: "TaskUpdate", input: { taskId: "2", status: "completed" } },
        { type: "tool_use", id: "u4", name: "TaskUpdate", input: { taskId: "3", status: "in_progress" } }
      ] } })
    ].join("\n"));
    expect(list).toEqual([
      { text: "Two", state: "done" },
      { text: "Three", state: "doing" }
    ]);
  });

  it("is null without a list, skips a failed create, and masks key shapes in item text", () => {
    expect(parseChecklist(TRANSCRIPT)).toBeNull();
    const list = parseChecklist([
      line({ type: "assistant", message: { content: [{ type: "tool_use", id: "c1", name: "TaskCreate", input: { subject: "Nope" } }] } }),
      line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "c1", is_error: true, content: "error" }] } }),
      todo([{ content: "Use ghp_abcdefghijklmnopqrstuvwxyz0123 to push", status: "pending" }])
    ].join("\n"));
    expect(list).toHaveLength(1);
    expect(list![0].text).not.toContain("ghp_");
  });

  it("counts a running task's progress from its transcript, and nothing once it ended", async () => {
    const { api, deps, taskId } = setup();
    await api.launchTask("ppn", taskId, deps);
    const config = tempDir();
    mkdirSync(path.join(config, "projects", "x"), { recursive: true });
    const file = path.join(config, "projects", "x", `${SESSION}.jsonl`);
    writeFileSync(file, [TRANSCRIPT, todo([{ content: "A", status: "completed" }, { content: "B", status: "in_progress", activeForm: "Doing B" }])].join("\n"));
    const task = api.getProject("ppn").tasks.find((t) => t.id === taskId)!;
    expect(api.taskProgress(task, { env: { CLAUDE_CONFIG_DIR: config } })).toEqual({ done: 1, total: 2, now: "Doing B" });
    expect(api.taskSession("ppn", taskId, { env: { CLAUDE_CONFIG_DIR: config } }).checklist).toHaveLength(2);
    expect(api.taskProgress({ ...task, status: "done" }, { env: { CLAUDE_CONFIG_DIR: config } })).toBeNull();
    expect(api.taskProgress(task, { env: { CLAUDE_CONFIG_DIR: tempDir() } })).toBeNull();
    // When it last wrote, for the Work list's "stuck": the transcript's own time, and nothing once it ended.
    expect(Date.parse(api.taskActiveAt(task, { env: { CLAUDE_CONFIG_DIR: config } })!)).toBeGreaterThan(Date.now() - 60_000);
    expect(api.taskActiveAt({ ...task, status: "done" }, { env: { CLAUDE_CONFIG_DIR: config } })).toBeNull();
    expect(api.taskActiveAt(task, { env: { CLAUDE_CONFIG_DIR: tempDir() } })).toBeNull();
    // Another agent's session is never here: the folders aren't searched again on every read, but a late transcript is found soon.
    const late = tempDir();
    expect(taskActiveAt(task, { env: { CLAUDE_CONFIG_DIR: late } })).toBeNull();
    cpSync(config, late, { recursive: true });
    expect(taskActiveAt(task, { env: { CLAUDE_CONFIG_DIR: late } })).toBeNull();
    const env = { CLAUDE_CONFIG_DIR: late };
    expect(claudeHarness.transcriptOf?.(SESSION, env)).toBeNull();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 16_000);
    expect(claudeHarness.transcriptOf?.(SESSION, env)).toBe(path.join(late, "projects", "x", `${SESSION}.jsonl`));
    expect(taskActiveAt(task, { env: { CLAUDE_CONFIG_DIR: late } })).not.toBeNull();
    vi.restoreAllMocks();
  });

  it("looks less and less often for a transcript that never turns up, and still finds one that comes late", () => {
    const config = tempDir();
    const file = path.join(config, "projects", "-work-tree", `${SESSION}.jsonl`);
    mkdirSync(path.dirname(file), { recursive: true });
    let at = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => at);
    try {
      expect(cachedTranscript(SESSION, config)).toBeNull();
      at += 15_000;
      expect(cachedTranscript(SESSION, config)).toBeNull();
      writeFileSync(file, "{}\n");
      at += 29_000;
      expect(cachedTranscript(SESSION, config)).toBeNull();
      at += 1_000;
      expect(cachedTranscript(SESSION, config)).toBe(file);
    } finally {
      clock.mockRestore();
    }
  });

  it("reads a running worker's last written words for Activity, one redacted line, and nothing once it ended", async () => {
    expect(lastOutputOf(TRANSCRIPT)).toBe("Saving on each step now.");
    expect(lastOutputOf(line({ type: "assistant", message: { content: [{ type: "text", text: "Pushed\nwith ghp_abcdefghijklmnopqrstuvwxyz0123 now" }] } }))).not.toContain("ghp_");
    expect(lastOutputOf(line({ type: "assistant", message: { content: [{ type: "text", text: "x".repeat(LAST_OUTPUT_LIMIT * 2) }] } }))).toHaveLength(LAST_OUTPUT_LIMIT);
    expect(lastOutputOf(line({ type: "summary", summary: "x" }))).toBeNull();
    const { api, deps, taskId } = setup();
    await api.launchTask("ppn", taskId, deps);
    const config = tempDir();
    mkdirSync(path.join(config, "projects", "x"), { recursive: true });
    writeFileSync(path.join(config, "projects", "x", `${SESSION}.jsonl`), TRANSCRIPT);
    const task = api.getProject("ppn").tasks.find((t) => t.id === taskId)!;
    expect(api.taskLastOutput(task, { env: { CLAUDE_CONFIG_DIR: config } })).toBe("Saving on each step now.");
    expect(api.taskLastOutput({ ...task, status: "done" }, { env: { CLAUDE_CONFIG_DIR: config } })).toBeNull();
    expect(api.taskLastOutput(task, { env: { CLAUDE_CONFIG_DIR: tempDir() } })).toBeNull();
  });

  it("names the coding agent a task's latest attempt ran on, and unknown when its run folder is gone", async () => {
    const { api, deps, taskId, state } = setup();
    expect(api.taskAgent(api.getProject("ppn").tasks.find((t) => t.id === taskId)!)).toBeNull();
    await api.launchTask("ppn", taskId, deps);
    const task = api.getProject("ppn").tasks.find((t) => t.id === taskId)!;
    const workerId = task.attempts.at(-1)!.workerId!;
    expect(api.taskAgent(task)).toBeNull();
    const run = path.join(state, "runs", workerId);
    mkdirSync(run, { recursive: true });
    writeFileSync(path.join(run, "meta.json"), JSON.stringify({ harness: "codex" }));
    expect(api.taskAgent(task)).toBe("Codex");
    // A run from before adapters was always Claude Code.
    writeFileSync(path.join(run, "meta.json"), JSON.stringify({}));
    expect(api.taskAgent(task)).toBe("Claude Code");
  });
});

describe("task session and Resume", () => {
  it("keeps the worker's session id and reads its session", async () => {
    const { api, deps, taskId } = setup();
    await api.launchTask("ppn", taskId, deps);
    const config = tempDir();
    mkdirSync(path.join(config, "projects", "x"), { recursive: true });
    writeFileSync(path.join(config, "projects", "x", `${SESSION}.jsonl`), TRANSCRIPT);
    const session = api.taskSession("ppn", taskId, { env: { CLAUDE_CONFIG_DIR: config } });
    expect(session).toMatchObject({ sessionId: SESSION, running: true, found: true, resumeRefusal: expect.stringMatching(/running/) });
    expect(session.entries.length).toBeGreaterThan(3);
    expect(api.taskSession("ppn", taskId, { env: { CLAUDE_CONFIG_DIR: tempDir() } }).found).toBe(false);
  });

  it("resumes a finished session as a new operator attempt in the same session", async () => {
    const { api, deps, launcher, taskId } = setup();
    await api.launchTask("ppn", taskId, deps);
    await expect(api.resumeTask("ppn", taskId, "More", deps)).rejects.toThrow(/running/);
    launcher.finish(1, { kind: "done", summary: "Built", links: [] });
    await api.pollWorkers(deps);
    await expect(api.resumeTask("ppn", taskId, "   ", deps)).rejects.toThrow(/Say something/);

    const result = await api.resumeTask("ppn", taskId, "Save on every step.", deps);
    const request = launcher.started[1];
    expect(request.resume).toEqual({ sessionId: SESSION, workerId: "w1" });
    expect(request.brief).toContain("Save on every step.");
    const task = api.getProject("ppn").tasks.find((t) => t.id === taskId)!;
    const [first, second] = task.attempts;
    expect(task.status).toBe("running");
    expect(second).toMatchObject({ id: result.attemptId, workerId: "w2", sessionId: SESSION, resumedFrom: first.id, launchedBy: "operator" });

    launcher.finish(2, { kind: "done", summary: "Saved on each step", links: [] });
    await api.pollWorkers(deps);
    expect(api.getProject("ppn").tasks.find((t) => t.id === taskId)!.status).toBe("done");
  });

  it("seals an open failure card as Try again, and leaves an open question to its card", async () => {
    const { api, deps, launcher, taskId } = setup();
    await api.launchTask("ppn", taskId, deps);
    launcher.finish(1, { kind: "failed", summary: "Tests failed", retryable: true });
    await api.pollWorkers(deps);
    const failed = api.listCards({ open: true })[0];
    expect(failed.kind).toBe("failed");
    await api.resumeTask("ppn", taskId, "The fixture moved; use the new one.", deps);
    const sealed = api.listCards({}).find((c) => c.id === failed.id)!;
    expect(sealed.answer).toMatchObject({ optionId: "retry", note: expect.stringContaining("fixture moved") });
    expect(api.listCards({ open: true })).toHaveLength(0);

    launcher.finish(2, { kind: "needs-you", summary: "Two ways", question: "Which?", questionKey: "which", options: [{ id: "a", label: "A", consequence: "a" }, { id: "b", label: "B", consequence: "b" }] });
    await api.pollWorkers(deps);
    await expect(api.resumeTask("ppn", taskId, "Do A", deps)).rejects.toThrow(/waiting on a card/);
  });

  it("refuses a task that never ran, and records a resume that can't start as a failure", async () => {
    const { api, deps, launcher, taskId } = setup();
    await expect(api.resumeTask("ppn", taskId, "Go", deps)).rejects.toThrow(/launch it instead/);
    await api.launchTask("ppn", taskId, deps);
    launcher.finish(1, { kind: "done", summary: "Built", links: [] });
    await api.pollWorkers(deps);
    launcher.failStart = "folder gone";
    await expect(api.resumeTask("ppn", taskId, "Again", deps)).rejects.toThrow(/did not resume: folder gone/);
    const task = api.getProject("ppn").tasks.find((t) => t.id === taskId)!;
    expect(task.status).toBe("needs-you");
    expect(api.listCards({ open: true })[0].kind).toBe("failed");
  });
});

describe("Resume keeps the plan and its PRs straight", () => {
  it("reopens a finished plan, keeps the earlier PR pending, and refuses early when the session can't resume", async () => {
    const { api, deps, launcher, taskId } = setup();
    await api.launchTask("ppn", taskId, deps);
    launcher.finish(1, { kind: "done", summary: "Built", links: ["https://github.com/o/r/pull/12"] });
    await api.pollWorkers(deps);
    const planId = api.getProject("ppn").tasks.find((t) => t.id === taskId)!.planId;

    launcher.refuseResume = "The earlier worker's folder is gone, so its session can't be resumed.";
    await expect(api.resumeTask("ppn", taskId, "Fix the review comments", deps)).rejects.toThrow(/folder is gone/);
    const untouched = api.getProject("ppn").tasks.find((t) => t.id === taskId)!;
    expect(untouched.attempts).toHaveLength(1);
    expect(untouched.status).toBe("done");

    launcher.refuseResume = null;
    await api.resumeTask("ppn", taskId, "Fix the review comments", deps);
    expect(api.getProject("ppn").plans.find((p) => p.id === planId)!.status).not.toBe("done");
    launcher.finish(2, { kind: "done", summary: "Pushed the fixes", links: [] });
    await api.pollWorkers(deps);
    expect(api.getProject("ppn").tasks.find((t) => t.id === taskId)!.pendingMerges).toEqual(["https://github.com/o/r/pull/12"]);
  });
});

describe("CLI launcher sessions", () => {
  it("pins a fresh session id, and resumes only where the session ran", async () => {
    const runs = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: runs, command: undefined, worktree: false, identity: null, env: { PATH: "" } });
    const task = { allowTools: [] };
    expect(launcher.commandFor(task, { id: SESSION, resume: false }).slice(-2)).toEqual(["--session-id", SESSION]);
    expect(launcher.commandFor(task, { id: SESSION, resume: true }).slice(-2)).toEqual(["--resume", SESSION]);
    const custom = new CliWorkerLauncher({ runsDir: runs, command: ["sh", "-c", "true"], identity: null });
    expect(custom.commandFor(task, { id: SESSION, resume: false })).toEqual(["sh", "-c", "true"]);
    const request = { project: { slug: "p", repoPath: runs }, plan: {}, task: { id: "t", allowTools: [] }, attemptId: "a", brief: "b" } as unknown as WorkerStartRequest;
    await expect(custom.start({ ...request, resume: { sessionId: SESSION, workerId: "w" } })).rejects.toThrow(/custom worker command/);
    const withTrees = new CliWorkerLauncher({ runsDir: runs, identity: null });
    await expect(withTrees.start({ ...request, resume: { sessionId: SESSION, workerId: "gone" } })).rejects.toThrow(/folder is gone/);
  });
});
