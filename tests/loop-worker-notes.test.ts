import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { ConversationStore, createLoopSource } from "../apps/web/server/loopSource.ts";
import { threadsFile } from "../apps/web/server/threads.ts";
import { moveRouted } from "../apps/web/src/client/route.ts";
import { editNote, listNotes, notesFlags, notesHookPath, waitingNotes, withdrawNote, workerSettingsFlags, writeNote } from "../src/loop/notes.js";
import { DEFAULT_WORKER_ASK } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-notes-"));
  temporary.push(dir);
  return dir;
}

/** Runs the hook the way Claude Code does: the event as JSON on stdin, the notes folder as its argument. */
function runHook(dir: string, event: string): unknown {
  const result = spawnSync(process.execPath, [notesHookPath() ?? "", dir], { input: JSON.stringify({ hook_event_name: event, session_id: "s1" }), encoding: "utf8" });
  expect(result.status).toBe(0);
  return result.stdout.trim() ? JSON.parse(result.stdout) : null;
}

describe("notes hook", () => {
  it("hands each note over once, after a step or before the worker stops", () => {
    const dir = path.join(tempDir(), "notes");
    mkdirSync(dir);
    expect(runHook(dir, "PostToolUse")).toBeNull();

    writeNote(dir, "Use pnpm, not npm.", new Date("2026-12-12T08:00:00Z"));
    const after = runHook(dir, "PostToolUse") as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(after.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    expect(after.hookSpecificOutput.additionalContext).toContain("The operator sent you a note while you work:\n\nUse pnpm, not npm.");
    expect(waitingNotes(dir)).toEqual([]);
    expect(runHook(dir, "PostToolUse")).toBeNull();

    writeNote(dir, "Stop after the tests pass.", new Date("2026-12-12T08:01:00Z"));
    writeNote(dir, "And open the PR as a draft.", new Date("2026-12-12T08:02:00Z"));
    const stop = runHook(dir, "Stop") as { decision: string; reason: string };
    expect(stop.decision).toBe("block");
    expect(stop.reason).toContain("- Stop after the tests pass.\n- And open the PR as a draft.");
    expect(runHook(dir, "Stop")).toBeNull();
    expect(readdirSync(dir).filter((name) => name.endsWith(".delivered"))).toHaveLength(3);
  });

  it("logs every step to the run's tool log, never a file's new contents", () => {
    const run = tempDir();
    const log = path.join(run, "tool-log.jsonl");
    const step = (input: Record<string, unknown>) => spawnSync(process.execPath, [notesHookPath() ?? "", "-", log], { input: JSON.stringify({ hook_event_name: "PostToolUse", permission_mode: "auto", ...input }), encoding: "utf8" });
    expect(step({ tool_name: "Bash", tool_input: { command: "pnpm test" } }).status).toBe(0);
    expect(step({ tool_name: "Write", tool_input: { file_path: "/w/a.ts", content: "SECRET BODY" } }).status).toBe(0);
    // A Stop event writes nothing to the log.
    spawnSync(process.execPath, [notesHookPath() ?? "", "-", log], { input: JSON.stringify({ hook_event_name: "Stop" }), encoding: "utf8" });
    const lines = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { tool: string; mode: string; what: string });
    expect(lines.map((line) => [line.tool, line.mode, line.what])).toEqual([["Bash", "auto", "pnpm test"], ["Write", "auto", "/w/a.ts"]]);
    expect(readFileSync(log, "utf8")).not.toContain("SECRET BODY");
  });

  it("is importable without running, and refuses empty or long notes", async () => {
    const hook = (await import(pathToFileURL(notesHookPath() ?? "").href)) as { hookOutput: (event: string, notes: string[]) => unknown };
    expect(hook.hookOutput("PostToolUse", [])).toBeNull();
    const dir = path.join(tempDir(), "notes");
    mkdirSync(dir);
    expect(() => writeNote(dir, "  ")).toThrow(/Say something/);
    expect(() => writeNote(dir, "x".repeat(4001))).toThrow(/under 4000/);
    expect(() => writeNote(path.join(dir, "missing"), "hi")).toThrow(/can't take notes/);
  });

  it("configures both hooks in the worker's settings", () => {
    const run = tempDir();
    expect(notesFlags(run, {}, "/usr/bin/node")).toEqual(["--settings", path.join(run, "settings.json")]);
    const settings = JSON.parse(readFileSync(path.join(run, "settings.json"), "utf8")) as { hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]> };
    expect(Object.keys(settings.hooks)).toEqual(["PostToolUse", "Stop"]);
    expect(settings.hooks.PostToolUse[0].matcher).toBe("*");
    expect(settings.hooks.Stop[0].hooks[0].command).toMatch(/^'\/usr\/bin\/node' '.+loop-notes-hook\.mjs' '.+\/notes' '.+\/tool-log\.jsonl'$/);
    expect(existsSync(path.join(run, "notes"))).toBe(true);
    // Notes off: no notes folder and no Stop hook, but every step still reaches the tool log.
    const quiet = tempDir();
    expect(notesFlags(quiet, { ARCADIA_WORKER_NOTES: "0" }, "/usr/bin/node")).toEqual(["--settings", path.join(quiet, "settings.json")]);
    const logOnly = JSON.parse(readFileSync(path.join(quiet, "settings.json"), "utf8")) as { hooks: Record<string, { hooks: { command: string }[] }[]> };
    expect(Object.keys(logOnly.hooks)).toEqual(["PostToolUse"]);
    expect(logOnly.hooks.PostToolUse[0].hooks[0].command).toMatch(/' '-' '.+\/tool-log\.jsonl'$/);
    expect(existsSync(path.join(quiet, "notes"))).toBe(false);
  });

  it("keeps the shell directory fixed and deploys on the ask list, with or without notes", () => {
    const run = tempDir();
    expect(workerSettingsFlags(run, DEFAULT_WORKER_ASK, {}, "/usr/bin/node")).toEqual(["--settings", path.join(run, "settings.json")]);
    const settings = JSON.parse(readFileSync(path.join(run, "settings.json"), "utf8")) as { env: Record<string, string>; permissions: { ask: string[] }; hooks: Record<string, unknown> };
    expect(settings.env).toEqual({ CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1" });
    expect(settings.permissions.ask).toContain("Bash(*wrangler deploy*)");
    expect(Object.keys(settings.hooks)).toEqual(["PostToolUse", "Stop"]);

    const quiet = tempDir();
    workerSettingsFlags(quiet, DEFAULT_WORKER_ASK, { ARCADIA_WORKER_NOTES: "0" });
    const only = JSON.parse(readFileSync(path.join(quiet, "settings.json"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(only)).toEqual(["env", "permissions", "hooks"]);
    expect(only.env).toEqual(settings.env);
    expect(only.permissions).toEqual(settings.permissions);
    expect(Object.keys(only.hooks as Record<string, unknown>)).toEqual(["PostToolUse"]);
  });
});

class NotingLauncher implements WorkerLauncher {
  readonly name = "noting";
  started = 0;
  constructor(readonly notes: string | null) {}
  async start(_request: WorkerStartRequest): Promise<WorkerHandle> {
    this.started += 1;
    return { id: `w${this.started}`, sessionId: "0f9e6c1a-3b2d-4c5e-8f70-112233445566" };
  }
  outcome: WorkerOutcome | null = null;
  async poll(): Promise<WorkerOutcome | null> {
    return this.outcome;
  }
  notesDir(): string | null {
    return this.notes;
  }
}

describe("telling a running worker", () => {
  function setup(notes: string | null) {
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const launcher = new NotingLauncher(notes);
    return { api, task, launcher, deps: { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) } };
  }

  it("leaves a note instead of starting a second worker", async () => {
    const dir = path.join(tempDir(), "notes");
    mkdirSync(dir);
    const { api, task, launcher, deps } = setup(dir);
    const launched = await api.launchTask("ppn", task.id, deps);
    const result = await api.resumeTask("ppn", task.id, "Use the observability block from the docs.", deps);
    expect(result.attemptId).toBe(launched.attemptId);
    expect(launcher.started).toBe(1);
    expect(waitingNotes(dir)).toHaveLength(1);
    expect(readFileSync(path.join(dir, waitingNotes(dir)[0]), "utf8")).toBe("Use the observability block from the docs.\n");
  });

  it.each([false, true])("Move corrects the original worker once (already read: %s)", async (read) => {
    const dir = path.join(tempDir(), "notes");
    mkdirSync(dir);
    const { api, task, launcher, deps } = setup(dir);
    await api.launchTask("ppn", task.id, deps);
    const host = tempDir();
    const conversationsDir = path.join(host, "conversations");
    const source = createLoopSource(api, {
      conversationsDir,
      threadsFile: threadsFile(path.join(host, "operators")),
      sessions: true,
      resume: (slug, id, text, noteOnly) => api.resumeTask(slug, id, text, deps, noteOnly),
      notes: {
        list: (slug, id) => api.taskNotes(slug, id, deps),
        change: (slug, id, noteId, text) => api.changeTaskNote(slug, id, noteId, text, deps),
        correct: (slug, id, attemptId, noteId) => api.correctWorkerNote(slug, id, attemptId, noteId, deps)
      }
    });
    const text = "Make that simpler.";
    const log = new ConversationStore(conversationsDir);
    const about = { kind: "task", id: task.id } as const;
    const said = { id: "ask", project: "ppn", at: "2026-12-12T08:01:00Z", from: { kind: "operator" as const }, parts: [{ kind: "text" as const, text }], about };
    log.append(said);
    const { workerNote } = await source.resumeTask("ppn", task.id, text, true);
    expect(workerNote).toBeDefined();
    log.append({ ...said, id: "receipt", at: "2026-12-12T08:01:01Z", from: { kind: "system" }, workerInstruction: { messageId: said.id, taskId: task.id, ...workerNote! } });
    log.append({ ...said, id: "reply", at: "2026-12-12T08:01:02Z", from: { kind: "persona", persona: "rowan" } });
    if (read) expect(runHook(dir, "PostToolUse")).not.toBeNull();
    const messages = await source.conversation("ppn");
    const target = await source.addThread!("ppn", { title: "Billing" });
    const moved = await moveRouted(source, "ppn", messages, messages.find((m) => m.id === said.id)!, target.key);
    expect(moved.workerCorrection).toBe(read ? "Queued a correction for the original worker." : "Withdrew the instruction before the worker read it.");
    expect(launcher.started).toBe(1);
    const filed = await source.conversation("ppn", { about: target.key });
    expect(filed.map((m) => m.id)).toEqual(["ask", "reply"]);
    await moveRouted(source, "ppn", messages, messages.find((m) => m.id === said.id)!, target.key);
    if (read) {
      expect(waitingNotes(dir)).toHaveLength(1);
      expect(JSON.stringify(runHook(dir, "PostToolUse"))).toContain(`disregard this earlier instruction`);
      expect(runHook(dir, "PostToolUse")).toBeNull();
    } else expect(runHook(dir, "PostToolUse")).toBeNull();
  });

  it("tells the operator when a note arrived after the worker finished", async () => {
    const dir = path.join(tempDir(), "notes");
    mkdirSync(dir);
    const { api, task, launcher, deps } = setup(dir);
    await api.launchTask("ppn", task.id, deps);
    await api.resumeTask("ppn", task.id, "Also check the preview deploy.", deps);
    launcher.outcome = { kind: "done", summary: "Turned the logs back on." };
    await api.pollWorkers(deps);
    const attempt = api.getProject("ppn").tasks.find((item) => item.id === task.id)?.attempts.at(-1);
    expect(attempt?.summary).toMatch(/^Turned the logs back on\. .+ finished before it read your note \("Also check the preview deploy\."\)/);
    expect(waitingNotes(dir)).toEqual([]);
    expect(readdirSync(dir).filter((name) => name.endsWith(".missed"))).toHaveLength(1);
  });

  it("says plainly when the worker can't take notes", async () => {
    const { api, task, deps } = setup(null);
    await api.launchTask("ppn", task.id, deps);
    await expect(api.resumeTask("ppn", task.id, "hello", deps)).rejects.toThrow(/can't take notes while it runs/);
  });

  it("lists, edits and withdraws a queued note until the worker takes it", async () => {
    const dir = path.join(tempDir(), "notes");
    mkdirSync(dir);
    const { api, task, deps } = setup(dir);
    await api.launchTask("ppn", task.id, deps);
    await api.resumeTask("ppn", task.id, "Use pnpm.", deps);
    await api.resumeTask("ppn", task.id, "Skip the preview.", deps);
    // The test clock stands still, so both notes carry the same time: find them by their words.
    const notes = api.taskNotes("ppn", task.id, deps);
    const first = notes.find((n) => n.text === "Use pnpm.")!;
    const second = notes.find((n) => n.text === "Skip the preview.")!;
    expect([first.state, second.state, first.at]).toEqual(["queued", "queued", "2026-12-12T08:00:00.000Z"]);

    const edited = api.changeTaskNote("ppn", task.id, first.id, "Use pnpm, not npm.", deps);
    expect(edited.map((n) => n.text).sort()).toEqual(["Skip the preview.", "Use pnpm, not npm."]);
    expect(api.changeTaskNote("ppn", task.id, second.id, null, deps).map((n) => n.id)).toEqual([first.id]);

    runHook(dir, "PostToolUse");
    expect(api.taskNotes("ppn", task.id, deps)).toEqual([{ ...first, text: "Use pnpm, not npm.", state: "delivered" }]);
    expect(() => api.changeTaskNote("ppn", task.id, first.id, "too late", deps)).toThrow(/already has this note/);
    expect(() => api.changeTaskNote("ppn", task.id, "../x", null, deps)).toThrow(/No such note/);
  });
});

describe("notes folder", () => {
  it("never lets the hook and an edit both have one note", () => {
    const dir = path.join(tempDir(), "notes");
    mkdirSync(dir);
    writeNote(dir, "One", new Date("2026-12-12T08:00:00Z"));
    const [note] = listNotes(dir);
    withdrawNote(dir, note.id);
    expect(listNotes(dir)).toEqual([]);
    expect(runHook(dir, "PostToolUse")).toBeNull();
    expect(() => editNote(dir, note.id, "Two")).toThrow(/already has this note/);
  });
});
