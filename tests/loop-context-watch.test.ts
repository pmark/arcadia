import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sizeWords } from "../apps/web/src/design/sessions.ts";
import { BUDGET_TOKEN_LINES } from "../src/coordinators/budget.js";
import {
  ARCADIA_NOTE_FILE, SAVE_PLACE_ENV, SIZE_PENDING_MINUTES, contextNoteText, decideContextNote, readContextWatch, readSessionSize, savePlaceLine,
  savePlaceSetting, watchContext
} from "../src/loop/contextWatch.js";
import { claudeHarness } from "../src/loop/harness/claude.js";
import { codexHarness } from "../src/loop/harness/codex.js";
import { listNotes, notesHookPath, waitingNotes, writeNote } from "../src/loop/notes.js";
import { CliWorkerLauncher } from "../src/loop/workers.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-context-"));
  temporary.push(dir);
  return dir;
}

/** The Claude Code transcript fields budget.ts reads (verified on real files there), one main-chain turn. */
function claudeTurn(session: string, total: number, model = "claude-opus-5-5", at = "2027-01-01T10:00:00Z"): string {
  return JSON.stringify({ type: "assistant", sessionId: session, isSidechain: false, timestamp: at, message: { id: `m-${total}`, model, usage: { input_tokens: 10, cache_creation_input_tokens: 990, cache_read_input_tokens: total - 1000, output_tokens: 50 } } });
}

/** The Codex rollout fields budget.ts reads. */
function codexCount(input: number, window = 272_000, at = "2027-01-01T10:00:00Z"): string {
  return JSON.stringify({ type: "event_msg", timestamp: at, payload: { type: "token_count", info: { last_token_usage: { input_tokens: input }, model_context_window: window } } });
}

const codexMeta = (id: string) => JSON.stringify({ type: "session_meta", payload: { id } });

function runHook(dir: string, event: string): { hookSpecificOutput?: { additionalContext: string }; decision?: string; reason?: string } | null {
  const result = spawnSync(process.execPath, [notesHookPath() ?? "", dir], { input: JSON.stringify({ hook_event_name: event }), encoding: "utf8" });
  expect(result.status).toBe(0);
  return result.stdout.trim() ? JSON.parse(result.stdout) : null;
}

describe("reading a session's size from the agent's own file (criterion 1)", () => {
  it("reads Claude Code and Codex sizes with budget.ts's readers, no model", () => {
    const claude = readSessionSize("claude", [claudeTurn("s1", 120_000), claudeTurn("s1", 210_000)].join("\n"), {});
    expect(claude).toMatchObject({ kind: "measured", tokens: 210_000, window: 1_000_000, line: 200_000 });
    const codex = readSessionSize("codex", [codexMeta("t1"), codexCount(140_000)].join("\n"), {});
    expect(codex).toMatchObject({ kind: "measured", tokens: 140_000, window: 272_000, line: 136_000 });
  });

  it("calls OpenCode, an unregistered window or an unreadable format unknown, never a guess", () => {
    expect(readSessionSize("opencode", "{}", {})).toMatchObject({ kind: "unknown", reason: expect.stringContaining("OpenCode") });
    expect(readSessionSize("claude", claudeTurn("s1", 90_000, "claude-new-model"), {})).toEqual({ kind: "unknown", reason: "no registered context window for model claude-new-model" });
    // A changed format: lines Arcadia can't find usage in. Pending at first, unknown after SIZE_PENDING_MINUTES (watchContext).
    expect(readSessionSize("claude", JSON.stringify({ type: "assistant_v2", tokens: 5 }), {}).kind).toBe("pending");
    expect(readSessionSize("codex", null, {}).kind).toBe("pending");
  });
});

describe("the save line (criterion 3)", () => {
  it("starts at Arcadia's prepare line, lower for smaller windows, in one setting", () => {
    expect(savePlaceSetting({})).toBe(BUDGET_TOKEN_LINES.prepare);
    expect(savePlaceLine(1_000_000, {})).toBe(200_000);
    expect(savePlaceLine(272_000, {})).toBe(136_000);
    expect(savePlaceLine(1_000_000, { [SAVE_PLACE_ENV]: "150000" })).toBe(150_000);
    expect(savePlaceLine(200_000, { [SAVE_PLACE_ENV]: "150000" })).toBe(100_000);
    expect(savePlaceSetting({ [SAVE_PLACE_ENV]: "lots" })).toBe(200_000);
  });

  it("leaves each agent's own compaction on", () => {
    const run = tempDir();
    mkdirSync(path.join(run, "notes"));
    const claudeArgv = claudeHarness.launch({ runDir: run, cwd: run, allowTools: [], session: { id: randomUUID(), resume: false }, autoMode: false, deadline: new Date(Date.now() + 3_600_000), env: {}, nodePath: process.execPath }).argv.join(" ");
    const settings = readFileSync(path.join(run, "settings.json"), "utf8");
    for (const text of [claudeArgv, settings]) expect(text).not.toMatch(/compact/i);
  });
});

describe("the note (criterion 2 and 4)", () => {
  it("decides once: save past the line, after each step when the size is unknown", () => {
    const measured = (tokens: number) => ({ kind: "measured" as const, tokens, window: 1_000_000, line: 200_000, at: null });
    expect(decideContextNote(measured(150_000), {}, 30)).toBeNull();
    expect(decideContextNote(measured(200_000), {}, 30)).toBe("save");
    expect(decideContextNote(measured(260_000), { save: "t" }, 30)).toBeNull();
    expect(decideContextNote({ kind: "unknown", reason: "x" }, {}, 0)).toBe("every-step");
    expect(decideContextNote({ kind: "unknown", reason: "x" }, { "every-step": "t" }, 0)).toBeNull();
    expect(decideContextNote({ kind: "pending", reason: "x" }, {}, SIZE_PENDING_MINUTES - 1)).toBeNull();
    // Told to save after each step, a session later measured past the line still gets the one save note.
    expect(decideContextNote(measured(210_000), { "every-step": "t" }, 30)).toBe("save");
  });

  it("says it is from Arcadia, never from the operator", () => {
    const save = contextNoteText("save", { kind: "measured", tokens: 210_000, window: 1_000_000, line: 200_000, at: null });
    expect(save).toMatch(/^From Arcadia, sent automatically\. This is not from the operator\./);
    expect(save).toContain("210,000 of its 1,000,000-token window");
    expect(save).toContain("ARCADIA_HANDOFF");
    const step = contextNoteText("every-step", { kind: "unknown", reason: "OpenCode doesn't record how full its session is in a file Arcadia reads" });
    expect(step).toMatch(/^From Arcadia/);
    expect(step).toContain("after each finished step");
  });

  it("reaches the agent once, labelled as Arcadia's, and never as an operator note", () => {
    const run = tempDir();
    const notes = path.join(run, "notes");
    mkdirSync(notes);
    const config = tempDir();
    const session = randomUUID();
    const transcript = path.join(config, `${session}.jsonl`);
    writeFileSync(transcript, `${claudeTurn(session, 120_000)}\n`);
    const started = new Date("2027-01-01T10:00:00Z");
    const look = (minutes: number) => watchContext({ runDir: run, agent: "claude", sessionId: session, transcript, notesDir: notes, startedAt: started, now: new Date(started.getTime() + minutes * 60_000), env: {} });

    expect(look(1)?.sent).toBeNull();
    expect(readdirSync(notes)).toEqual([]);
    writeFileSync(transcript, `${claudeTurn(session, 120_000)}\n${claudeTurn(session, 205_000)}\n`);
    expect(look(3)?.sent).toBe("save");
    writeFileSync(transcript, `${claudeTurn(session, 120_000)}\n${claudeTurn(session, 205_000)}\n${claudeTurn(session, 240_000)}\n`);
    expect(look(5)?.sent).toBeNull();
    expect(readContextWatch(run)?.size).toMatchObject({ kind: "measured", tokens: 240_000 });
    const files = readdirSync(notes);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(ARCADIA_NOTE_FILE);
    // Not in the operator's list of notes, nor counted as waiting for the operator.
    expect(listNotes(notes)).toEqual([]);
    expect(waitingNotes(notes)).toEqual([]);

    writeNote(notes, "Use pnpm.", new Date("2027-01-01T10:06:00Z"));
    const stop = runHook(notes, "Stop");
    // A finishing worker is kept going only by the operator's note; Arcadia's waits for a working step.
    expect(stop?.reason).toContain("Use pnpm.");
    expect(stop?.reason).not.toContain("Arcadia sent you");
    const after = runHook(notes, "PostToolUse")?.hookSpecificOutput?.additionalContext ?? "";
    expect(after).toContain("Arcadia sent you this automatically while you work. It is not from the operator:");
    expect(after).toContain("From Arcadia, sent automatically.");
    expect(after).not.toContain("The operator sent you");
    expect(runHook(notes, "PostToolUse")).toBeNull();
  });

  it("tells a session whose size can't be read to save after each step, once, and says so on the Sessions screen", () => {
    const run = tempDir();
    const notes = path.join(run, "notes");
    mkdirSync(notes);
    const started = new Date("2027-01-01T10:00:00Z");
    const first = watchContext({ runDir: run, agent: "opencode", sessionId: "ses_abc", transcript: null, notesDir: notes, startedAt: started, now: new Date(started.getTime() + 60_000), env: {} });
    expect(first?.sent).toBe("every-step");
    const again = watchContext({ runDir: run, agent: "opencode", sessionId: "ses_abc", transcript: null, notesDir: notes, startedAt: started, now: new Date(started.getTime() + 10 * 60_000), env: {} });
    expect(again?.sent).toBeNull();
    expect(readdirSync(notes)).toHaveLength(1);
    const size = readContextWatch(run)!.size;
    expect(size.kind).toBe("unknown");
    expect(sizeWords({ state: "unknown", reason: (size as { reason: string }).reason })).toBe("Its session size is unknown: OpenCode doesn't record how full its session is in a file Arcadia reads. It saves its place after each finished step instead.");
  });

  it("turns a changed format unknown after the grace, and doesn't tell a resumed session twice", () => {
    const run = tempDir();
    const notes = path.join(run, "notes");
    mkdirSync(notes);
    const file = path.join(tempDir(), "rollout.jsonl");
    writeFileSync(file, `${codexMeta("t1")}\n${JSON.stringify({ type: "event_msg", payload: { type: "token_count_v9", total: 5 } })}\n`);
    const started = new Date("2027-01-01T10:00:00Z");
    const at = (minutes: number) => new Date(started.getTime() + minutes * 60_000);
    expect(watchContext({ runDir: run, agent: "codex", sessionId: "t1", transcript: file, notesDir: notes, startedAt: started, now: at(2), env: {} })?.sent).toBeNull();
    expect(readContextWatch(run)?.size.kind).toBe("pending");
    const late = watchContext({ runDir: run, agent: "codex", sessionId: "t1", transcript: file, notesDir: notes, startedAt: started, now: at(SIZE_PENDING_MINUTES + 1), env: {} });
    expect(late?.sent).toBe("every-step");
    expect(readContextWatch(run)?.size).toMatchObject({ kind: "unknown", reason: expect.stringContaining("after 10 minutes") });

    // The same session resumed in a new run folder: the earlier run already told it.
    const resumed = tempDir();
    mkdirSync(path.join(resumed, "notes"));
    const next = watchContext({ runDir: resumed, agent: "codex", sessionId: "t1", transcript: file, notesDir: path.join(resumed, "notes"), startedAt: at(30), now: at(60), env: {}, earlier: [readContextWatch(run)] });
    expect(next?.sent).toBeNull();
    expect(readdirSync(path.join(resumed, "notes"))).toEqual([]);
  });
});

describe("the launcher's poll watches a running worker", () => {
  it("reads a running Claude Code worker's transcript and leaves the one note", async () => {
    const runs = tempDir();
    const config = tempDir();
    const session = randomUUID();
    mkdirSync(path.join(config, "projects", "-w"), { recursive: true });
    writeFileSync(path.join(config, "projects", "-w", `${session}.jsonl`), `${claudeTurn(session, 230_000)}\n`);
    const dir = path.join(runs, "wrk_1");
    mkdirSync(path.join(dir, "notes"), { recursive: true });
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ attempt: "att_1", sessionId: session, harness: "claude", startedAt: new Date(Date.now() - 20 * 60_000).toISOString() }));
    // This test's own process stands in for the worker: alive, no exit file.
    writeFileSync(path.join(dir, "pid"), String(process.pid));
    const launcher = new CliWorkerLauncher({ runsDir: runs, identity: null, worktree: false, env: { CLAUDE_CONFIG_DIR: config } });
    expect(await launcher.poll({ id: "wrk_1" })).toBeNull();
    expect(readContextWatch(dir)?.size).toMatchObject({ kind: "measured", tokens: 230_000, window: 1_000_000, line: 200_000 });
    expect(readdirSync(path.join(dir, "notes")).filter((name) => ARCADIA_NOTE_FILE.test(name))).toHaveLength(1);
    expect(await launcher.poll({ id: "wrk_1" })).toBeNull();
    expect(readdirSync(path.join(dir, "notes"))).toHaveLength(1);
    expect(existsSync(path.join(dir, "exit"))).toBe(false);
  });

  it("finds a Codex worker's rollout the same way", () => {
    expect(codexHarness.capabilities.notes).toBe(true);
    expect(readSessionSize("codex", [codexMeta("t1"), codexCount(150_000)].join("\n"), {})).toMatchObject({ kind: "measured", tokens: 150_000 });
  });
});

describe("Sessions screen words", () => {
  it("says how full a session is and where it saves its place", () => {
    expect(sizeWords({ state: "measured", tokens: 98_000, window: 272_000, line: 136_000 })).toBe("Its session holds 98K of 272K tokens (36%). Arcadia tells it to save its place at 136K.");
    expect(sizeWords({ state: "measured", tokens: 210_000, window: 1_000_000, line: 200_000 })).toBe("Its session holds 210K of 1.0M tokens (21%). Arcadia has told it to save its place.");
  });
});
