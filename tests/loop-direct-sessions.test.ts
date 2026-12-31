/**
 * Sessions opened directly in coding agents (src/loop/directSessions.ts):
 * found in each agent's own store once the operator consents, reported by the
 * session itself, or linked by the operator; one record per session through
 * restarts and repeats; uncertain when it goes quiet; never authority.
 * Fixtures only: throwaway agent stores and Projects in a temp folder, with
 * every store path pointed there so the host's real sessions are never read.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { SESSION_QUIET_MINUTES, coverageGaps, projectForFolder, sessionState } from "../src/loop/directSessions.js";
import { registerLoopCommands } from "../src/commands/loop.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const T0 = new Date("2026-12-17T18:00:00Z");
const PRIVATE = "PRIVATE PROMPT: please fix the login bug";

function setUp(opts: { stores?: boolean } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-direct-sessions-"));
  temporary.push(root);
  const stateDir = path.join(root, "state");
  const repo = path.join(root, "arcadia");
  const other = path.join(root, "other");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  mkdirSync(path.join(other, ".git"), { recursive: true });
  // A worktree of the arcadia repository somewhere else, as git writes it.
  const gitdir = path.join(repo, ".git", "worktrees", "wt1");
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(path.join(gitdir, "commondir"), "../..\n");
  const worktree = path.join(root, "agent-worktrees", "wt1");
  mkdirSync(worktree, { recursive: true });
  writeFileSync(path.join(worktree, ".git"), `gitdir: ${gitdir}\n`);
  const env = {
    CLAUDE_CONFIG_DIR: path.join(root, "claude"),
    CODEX_HOME: path.join(root, "codex"),
    XDG_DATA_HOME: path.join(root, "xdg")
  };
  let now = T0;
  const clock = () => now;
  const make = () => new LoopApi(stateDir, env, clock);
  const api = make();
  api.registerProject({ slug: "arcadia", title: "Arcadia", repoPath: repo });
  api.registerProject({ slug: "other", title: "Other", repoPath: other });
  const plan = api.addPlan("arcadia", { title: "Activity", outcome: "See work" });
  const task = api.addTask("arcadia", { planId: plan.id, title: "Include direct sessions", acceptance: ["Shown"] });
  const files = { claude: "", codex: "", stateDir };
  if (opts.stores !== false) {
    // Claude Code: a top-level transcript in a project folder; the first line carries no cwd.
    const claudeDir = path.join(env.CLAUDE_CONFIG_DIR, "projects", "-x-wt1");
    mkdirSync(claudeDir, { recursive: true });
    files.claude = path.join(claudeDir, "c1.jsonl");
    writeFileSync(files.claude, [
      JSON.stringify({ type: "session-owner", sessionId: "c1" }),
      JSON.stringify({ type: "user", cwd: worktree, gitBranch: "feature/x", sessionId: "c1", timestamp: "2026-12-17T17:50:00Z", message: { content: PRIVATE } })
    ].join("\n"));
    // Its subagent transcripts are not sessions of their own.
    mkdirSync(path.join(claudeDir, "c1", "subagents"), { recursive: true });
    writeFileSync(path.join(claudeDir, "c1", "subagents", "a.jsonl"), JSON.stringify({ cwd: worktree }));
    // Runs a program started, not sessions a person opened: a headless SDK run and a spawned session.
    writeFileSync(path.join(claudeDir, "sdk.jsonl"), JSON.stringify({ cwd: worktree, entrypoint: "sdk-cli", timestamp: "2026-12-17T17:55:00Z" }));
    writeFileSync(path.join(claudeDir, "spawned.jsonl"), [
      JSON.stringify({ type: "derived-from", v: 1, sessionId: "spawned", sessions: [{ type: "claude_code_session", id: "c1", via: "subprocess" }] }),
      JSON.stringify({ cwd: worktree, entrypoint: "claude-desktop", timestamp: "2026-12-17T17:55:00Z" })
    ].join("\n"));
    // A loop worker's own session: already a task.
    writeFileSync(path.join(claudeDir, "worker.jsonl"), JSON.stringify({ cwd: path.join(stateDir, "runs", "wrk_1", "worktree"), timestamp: "2026-12-17T17:55:00Z" }));
    // Codex: a rollout whose first line is session metadata.
    const codexDir = path.join(env.CODEX_HOME, "sessions", "2026", "12", "17");
    mkdirSync(codexDir, { recursive: true });
    files.codex = path.join(codexDir, "rollout-2026-12-17T09-00-00-0a1b.jsonl");
    writeFileSync(files.codex, [
      JSON.stringify({ timestamp: "2026-12-17T17:00:00Z", type: "session_meta", payload: { session_id: "x1", id: "x1", cwd: other, git: { branch: "main" }, base_instructions: PRIVATE } }),
      JSON.stringify({ type: "response_item", payload: { content: PRIVATE } })
    ].join("\n"));
    for (const [name, source] of [["rollout-2026-12-17T09-10-00-exec.jsonl", "exec"], ["rollout-2026-12-17T09-20-00-sub.jsonl", { subagent: { other: "guardian" } }]] as const) {
      writeFileSync(path.join(codexDir, name), JSON.stringify({ type: "session_meta", payload: { session_id: name, cwd: other, source } }));
    }
    // OpenCode: its session table; titles stay unread, child sessions are subagents.
    mkdirSync(path.join(env.XDG_DATA_HOME, "opencode"), { recursive: true });
    const db = new Database(path.join(env.XDG_DATA_HOME, "opencode", "opencode.db"));
    db.exec("create table session (id text primary key, parent_id text, directory text not null, title text not null, time_created integer not null, time_updated integer not null, time_archived integer)");
    const add = db.prepare("insert into session values (?, ?, ?, ?, ?, ?, ?)");
    add.run("ses_1", null, path.join(root, "elsewhere"), PRIVATE, T0.getTime() - 600_000, T0.getTime() - 60_000, null);
    add.run("ses_child", "ses_1", path.join(root, "elsewhere"), PRIVATE, T0.getTime() - 600_000, T0.getTime() - 60_000, null);
    add.run("ses_old", null, repo, PRIVATE, T0.getTime() - 3 * 86_400_000, T0.getTime() - 3 * 86_400_000, null);
    db.close();
    const fresh = (T0.getTime() - 60_000) / 1000;
    for (const file of [files.claude, files.codex, path.join(claudeDir, "worker.jsonl"), path.join(claudeDir, "sdk.jsonl"), path.join(claudeDir, "spawned.jsonl")]) utimesSync(file, fresh, fresh);
  }
  return { root, env, stateDir, repo, other, worktree, api, make, task, plan, files, setNow: (d: Date) => (now = d) };
}

const projectFile = (stateDir: string, slug: string) => readFileSync(path.join(stateDir, "projects", `${slug}.json`), "utf8");

describe("consent", () => {
  it("finds nothing until the operator turns watching on, and says so", () => {
    const { api } = setUp();
    const view = api.directSessions.refresh();
    expect(view.sessions).toEqual([]);
    expect(view.coverage.map((c) => c.watch)).toEqual(["unset", "unset", "unset"]);
    expect(view.gaps).toContain("Claude Code sessions aren't watched yet: turn watching on to find them.");
  });

  it("registers each consented agent's sessions automatically, with Project, folder, branch and evidence time", () => {
    const { api, worktree, other, root } = setUp();
    for (const agent of ["claude", "codex", "opencode"]) api.directSessions.watch(agent, true);
    const view = api.directSessions.refresh();
    const byKey = Object.fromEntries(view.sessions.map((s) => [s.key, s]));
    expect(Object.keys(byKey).sort()).toEqual(["claude:c1", "codex:x1", "opencode:ses_1"]);
    expect(byKey["claude:c1"]).toMatchObject({ name: "Claude Code", registeredBy: "found", folder: worktree, branch: "feature/x", project: "arcadia", startedAt: "2026-12-17T17:50:00Z", lastEvidenceAt: "2026-12-17T17:59:00.000Z", lastEvidence: "Session file changed", state: "active" });
    expect(byKey["codex:x1"]).toMatchObject({ folder: other, branch: "main", project: "other", state: "active" });
    expect(byKey["opencode:ses_1"]).toMatchObject({ folder: path.join(root, "elsewhere"), project: null });
    expect(view.coverage.every((c) => c.watch === "on" && c.supported === true)).toBe(true);
    expect(view.gaps).toEqual([
      "1 session is outside any Project: link it to show where it belongs.",
      "2 sessions aren't linked to work.",
      "3 sessions haven't said what they're for; Arcadia never reads that from a transcript."
    ]);
  });

  it("never copies a transcript, a prompt or a session title", () => {
    const { api, stateDir } = setUp();
    for (const agent of ["claude", "codex", "opencode"]) api.directSessions.watch(agent, true);
    api.directSessions.refresh();
    expect(readFileSync(path.join(stateDir, "sessions.json"), "utf8")).not.toContain("PRIVATE");
  });

  it("off forgets that agent's sessions and refuses its reports; the operator's own link still counts", () => {
    const { api, stateDir } = setUp();
    api.directSessions.watch("claude", true);
    api.directSessions.watch("codex", true);
    api.directSessions.refresh();
    expect(api.directSessions.watch("claude", false).watch).toBe("off");
    const view = api.directSessions.refresh();
    expect(view.sessions.map((s) => s.key)).toEqual(["codex:x1"]);
    expect(readFileSync(path.join(stateDir, "sessions.json"), "utf8")).not.toContain("c1");
    expect(view.gaps[0]).toBe("Claude Code sessions aren't watched: you turned it off.");
    expect(() => api.directSessions.report({ agent: "claude", sessionId: "c1", purpose: "x" })).toThrow(/turned off session tracking for Claude Code/);
    expect(api.directSessions.link({ key: "claude:c9", project: "arcadia" })).toMatchObject({ registeredBy: "linked", linkedBy: "operator" });
  });

  it("an unknown agent is refused", () => {
    const { api } = setUp();
    expect(() => api.directSessions.watch("cursor", true)).toThrow(/Unknown coding agent/);
    expect(() => api.directSessions.report({ agent: "cursor", sessionId: "a" })).toThrow(/Unknown coding agent/);
  });
});

describe("a session's own report", () => {
  it("records purpose, role, linked work, phase and result as single redacted lines", () => {
    const { api, task, plan } = setUp();
    api.directSessions.watch("claude", true);
    api.directSessions.refresh();
    const s = api.directSessions.report({ agent: "claude", sessionId: "c1", project: "arcadia", taskId: task.id, purpose: "Build the\nsessions view", role: "implementer", phase: "testing", result: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 used" });
    expect(s).toMatchObject({ key: "claude:c1", registeredBy: "found", project: "arcadia", taskId: task.id, planId: plan.id, linkedBy: "session", purpose: "Build the sessions view", role: "implementer", phase: "testing", lastEvidence: "Reported: testing", lastEvidenceAt: T0.toISOString(), endedAt: null });
    expect(s.result).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(() => api.directSessions.report({ agent: "claude", sessionId: "c1", purpose: "x".repeat(201) })).toThrow(/at most 200/);
    expect(() => api.directSessions.report({ agent: "claude", sessionId: "c1", project: "arcadia", taskId: "task_nope" })).toThrow(/No task task_nope/);
  });

  it("a task without a Project names one in the session's own Project, else is refused", () => {
    const { api, worktree, task } = setUp({ stores: false });
    expect(api.directSessions.report({ agent: "codex", sessionId: "x9", folder: worktree, taskId: task.id })).toMatchObject({ project: "arcadia", taskId: task.id, linkedBy: "session" });
    expect(() => api.directSessions.report({ agent: "codex", sessionId: "x9", folder: "/nowhere", taskId: task.id })).toThrow(/name the Project with --project/);
  });

  it("without a session id, names the agent's latest session found in its folder", () => {
    const { api, worktree } = setUp();
    api.directSessions.watch("claude", true);
    expect(api.directSessions.report({ agent: "claude", folder: worktree, purpose: "Fix it" }).key).toBe("claude:c1");
    expect(() => api.directSessions.report({ agent: "claude", folder: "/nowhere", purpose: "Fix it" })).toThrow(/No Claude Code session was found in \/nowhere/);
  });

  it("a session no store reports (missing support) can still report itself", () => {
    const { api, worktree } = setUp({ stores: false });
    const s = api.directSessions.report({ agent: "opencode", sessionId: "ses_9", folder: worktree, purpose: "Review" });
    expect(s).toMatchObject({ registeredBy: "reported", project: "arcadia", purpose: "Review" });
  });
});

describe("disconnect, restart and duplicates", () => {
  it("a quiet session becomes uncertain, never done; new evidence makes it active again", () => {
    const { api, files, setNow } = setUp();
    api.directSessions.watch("claude", true);
    api.directSessions.refresh();
    setNow(new Date(T0.getTime() + (SESSION_QUIET_MINUTES + 5) * 60_000));
    const quiet = api.directSessions.refresh().sessions.find((s) => s.key === "claude:c1")!;
    expect(quiet).toMatchObject({ state: "uncertain", endedAt: null, result: null });
    const later = (T0.getTime() + 20 * 60_000) / 1000;
    utimesSync(files.claude, later, later);
    expect(api.directSessions.refresh().sessions.find((s) => s.key === "claude:c1")?.state).toBe("active");
  });

  it("ends only when the session says so, and a resumed session reopens", () => {
    const { api, files, setNow } = setUp();
    api.directSessions.watch("claude", true);
    api.directSessions.refresh();
    const ended = api.directSessions.report({ agent: "claude", sessionId: "c1", result: "PR opened", ended: true });
    expect(ended.endedAt).toBe(T0.toISOString());
    expect(api.directSessions.view().sessions[0]).toMatchObject({ state: "ended", result: "PR opened" });
    const finalReply = new Date(T0.getTime() + 5_000);
    utimesSync(files.claude, finalReply, finalReply);
    setNow(finalReply);
    expect(api.directSessions.refresh().sessions[0]).toMatchObject({ state: "ended", endedAt: ended.endedAt, result: "PR opened", lastEvidenceAt: ended.lastEvidenceAt });
    setNow(new Date(T0.getTime() + 30 * 60_000));
    const later = (T0.getTime() + 29 * 60_000) / 1000;
    utimesSync(files.claude, later, later);
    expect(api.directSessions.refresh().sessions.find((s) => s.key === "claude:c1")).toMatchObject({ state: "active", endedAt: null });
  });

  it("accepts a new explicit report immediately after an end", () => {
    const { api } = setUp();
    api.directSessions.report({ agent: "claude", sessionId: "c1", ended: true });
    api.directSessions.report({ agent: "claude", sessionId: "c1", phase: "resumed" });
    expect(api.directSessions.view().sessions[0]).toMatchObject({ state: "active", endedAt: null, phase: "resumed" });
  });

  it("keeps one record per session across repeated looks, reports, links and a restart", () => {
    const { api, make, task } = setUp();
    for (const agent of ["claude", "codex", "opencode"]) api.directSessions.watch(agent, true);
    api.directSessions.refresh();
    api.directSessions.refresh();
    api.directSessions.report({ agent: "claude", sessionId: "c1", purpose: "A" });
    api.directSessions.link({ key: "claude:c1", project: "arcadia", taskId: task.id });
    // The app or the host restarts: a new process reads the same file.
    const again = make().directSessions;
    const view = again.refresh();
    expect(view.sessions.map((s) => s.key).sort()).toEqual(["claude:c1", "codex:x1", "opencode:ses_1"]);
    expect(view.sessions.find((s) => s.key === "claude:c1")).toMatchObject({ purpose: "A", taskId: task.id, linkedBy: "operator" });
  });

  it("a polling read reuses a recent look, unless consent changed", () => {
    const { api, files } = setUp();
    api.directSessions.watch("claude", true);
    expect(api.directSessions.refresh({ maxAgeMs: 60_000 }).sessions).toHaveLength(1);
    rmSync(files.claude);
    expect(api.directSessions.refresh({ maxAgeMs: 60_000 }).sessions).toHaveLength(1);
    api.directSessions.watch("codex", true);
    expect(api.directSessions.refresh({ maxAgeMs: 60_000 }).sessions.map((s) => s.key).sort()).toEqual(["claude:c1", "codex:x1"]);
  });

  it("forgets records after seven days and shows only the last day", () => {
    const { api, setNow } = setUp();
    api.directSessions.watch("codex", true);
    api.directSessions.refresh();
    setNow(new Date(T0.getTime() + 2 * 86_400_000));
    expect(api.directSessions.refresh().sessions).toEqual([]);
    expect(api.directSessions.read().sessions).toHaveLength(1);
    setNow(new Date(T0.getTime() + 8 * 86_400_000));
    api.directSessions.refresh();
    expect(api.directSessions.read().sessions).toEqual([]);
  });

  it("an unreadable registry starts again instead of failing", () => {
    const { api, stateDir } = setUp();
    writeFileSync(path.join(stateDir, "sessions.json"), "{not json");
    expect(api.directSessions.view().sessions).toEqual([]);
  });
});

describe("missing support and coverage gaps", () => {
  it("reports unreadable Claude and Codex directories without losing other agents", () => {
    const { api, env } = setUp();
    const claude = path.join(env.CLAUDE_CONFIG_DIR, "projects");
    rmSync(claude, { recursive: true });
    writeFileSync(claude, "");
    writeFileSync(path.join(env.CODEX_HOME, "sessions", "2026", "12", "16"), "");
    for (const agent of ["claude", "codex", "opencode"]) api.directSessions.watch(agent, true);
    const view = api.directSessions.refresh();
    expect(view.coverage.map((c) => c.supported)).toEqual([false, false, true]);
    expect(view.sessions.map((s) => s.key)).toContain("opencode:ses_1");
  });

  it("names each watched agent whose sessions this host can't find, and offers report or link", () => {
    const { api } = setUp({ stores: false });
    for (const agent of ["claude", "codex", "opencode"]) api.directSessions.watch(agent, true);
    const view = api.directSessions.refresh();
    expect(view.coverage.map((c) => c.supported)).toEqual([false, false, false]);
    expect(view.gaps).toHaveLength(3);
    expect(view.gaps[2]).toMatch(/^OpenCode sessions can't be found on this host \(no OpenCode session database at .*\)\. A session can report itself, or you can link it\.$/);
  });

  it("an OpenCode database of another shape is a gap, not a failure", () => {
    const { api, env } = setUp({ stores: false });
    mkdirSync(path.join(env.XDG_DATA_HOME, "opencode"), { recursive: true });
    const db = new Database(path.join(env.XDG_DATA_HOME, "opencode", "opencode.db"));
    db.exec("create table other (id text)");
    db.close();
    api.directSessions.watch("opencode", true);
    expect(api.directSessions.refresh().coverage[2]).toMatchObject({ supported: false, reason: expect.stringMatching(/can't be read/) });
  });

  it("gap wording is deterministic", () => {
    expect(coverageGaps([], [])).toEqual([]);
  });
});

describe("explicit linking grants nothing", () => {
  it("links a session to a Project and task, checks they exist, and changes no task, plan or card", () => {
    const { api, stateDir, task, plan } = setUp();
    api.directSessions.watch("opencode", true);
    api.directSessions.refresh();
    const before = { arcadia: projectFile(stateDir, "arcadia"), cards: JSON.stringify(api.listCards()) };
    const s = api.directSessions.link({ key: "opencode:ses_1", project: "arcadia", taskId: task.id });
    api.directSessions.report({ agent: "opencode", sessionId: "ses_1", project: "arcadia", taskId: task.id, phase: "done", result: "Merged", ended: true });
    expect(s).toMatchObject({ project: "arcadia", taskId: task.id, planId: plan.id, linkedBy: "operator" });
    expect(projectFile(stateDir, "arcadia")).toBe(before.arcadia);
    expect(JSON.stringify(api.listCards())).toBe(before.cards);
    expect(api.store.requireProject("arcadia").tasks.find((t) => t.id === task.id)?.status).toBe("ready");
    // The session's own report can't move the operator's link.
    api.directSessions.report({ agent: "opencode", sessionId: "ses_1", project: "other", purpose: "Elsewhere" });
    expect(api.directSessions.view().sessions[0]).toMatchObject({ project: "arcadia", taskId: task.id, linkedBy: "operator", purpose: "Elsewhere" });
    // A later look keeps the operator's link over the folder match.
    expect(api.directSessions.refresh().sessions[0]).toMatchObject({ project: "arcadia", linkedBy: "operator" });
    expect(() => api.directSessions.link({ key: "opencode:ses_1", project: "nope" })).toThrow(/No Project "nope"/);
    expect(() => api.directSessions.link({ key: "bad", project: "arcadia" })).toThrow(/Not a session key/);
  });

  it("the registry reads no loop runtime that could launch or decide work", () => {
    const source = readFileSync(path.join(import.meta.dirname, "../src/loop/directSessions.ts"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual(["../sessions/validationEvidence.js", "./drafts.js", "./store.js", "./types.js", "better-sqlite3", "node:fs", "node:os", "node:path"]);
  });
});

describe("helpers", () => {
  it("leaves out what a program started: headless runs, spawned sessions and subagent threads", async () => {
    const { openedDirectly } = await import("../src/loop/directSessions.js");
    expect(openedDirectly("claude", JSON.stringify({ cwd: "/x", entrypoint: "cli" }))).toBe(true);
    expect(openedDirectly("claude", JSON.stringify({ type: "derived-from", sessions: [{ via: "launch" }] }))).toBe(true);
    expect(openedDirectly("claude", JSON.stringify({ entrypoint: "sdk-ts" }))).toBe(false);
    expect(openedDirectly("codex", JSON.stringify({ payload: { source: "vscode" } }))).toBe(true);
    expect(openedDirectly("codex", JSON.stringify({ payload: { source: { subagent: { thread_spawn: {} } } } }))).toBe(false);
  });

  it("maps a worktree to its repository's Project; the deepest Project wins", () => {
    const { worktree, repo } = setUp({ stores: false });
    const projects = [{ slug: "arcadia", repoPath: repo }, { slug: "docs", repoPath: path.join(repo, "docs") }];
    expect(projectForFolder(worktree, projects)).toBe("arcadia");
    expect(projectForFolder(path.join(repo, "docs", "x"), projects)).toBe("docs");
    expect(projectForFolder(`${repo}-other`, projects)).toBeNull();
    expect(projectForFolder(null, projects)).toBeNull();
  });

  it("state is active, uncertain or ended, from evidence alone", () => {
    const now = T0.getTime();
    expect(sessionState({ endedAt: null, lastEvidenceAt: new Date(now - 60_000).toISOString() }, now)).toBe("active");
    expect(sessionState({ endedAt: null, lastEvidenceAt: new Date(now - 16 * 60_000).toISOString() }, now)).toBe("uncertain");
    expect(sessionState({ endedAt: null, lastEvidenceAt: "garbage" }, now)).toBe("uncertain");
    expect(sessionState({ endedAt: T0.toISOString(), lastEvidenceAt: T0.toISOString() }, now)).toBe("ended");
  });
});

describe("the CLI", () => {
  async function cli(args: string[]): Promise<{ out: string; err: string; code: number }> {
    let out = "";
    let err = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
    const ewrite = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((err += String(chunk)), true));
    process.exitCode = 0;
    try {
      const program = new Command().exitOverride();
      registerLoopCommands(program);
      await program.parseAsync(["node", "arcadia", "loop", ...args]);
      return { out, err, code: Number(process.exitCode ?? 0) };
    } finally {
      write.mockRestore();
      ewrite.mockRestore();
      process.exitCode = 0;
    }
  }

  it.each([["tick"], ["launch", "A1"], ["run"]])("refuses an OpenCode CLI override before acting (%s)", async (...args) => {
    const dir = mkdtempSync(path.join(tmpdir(), "loop-opencode-cli-"));
    temporary.push(dir);
    await expect(cli([...args, "--state", dir, "--harness", "opencode"])).rejects.toThrow(/Turn on OpenCode in Settings/);
  });

  it("watch, report, link and list", async ({ onTestFinished }) => {
    // The CLI creates its own LoopApi, so match its discovery window to the fixture's timestamps.
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    onTestFinished(() => { vi.useRealTimers(); });
    const { env, stateDir, worktree, task } = setUp();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect((await cli(["sessions", "watch", "claude", "on", "--state", stateDir])).out).toBe("Claude Code sessions: watching on.\n");
    const reported = await cli(["sessions", "report", "claude", "--folder", worktree, "--purpose", "Ship it", "--role", "implementer", "--phase", "coding", "--state", stateDir]);
    expect(reported.out).toBe("Recorded claude:c1: arcadia. This grants no execution rights.\n");
    const linked = await cli(["sessions", "link", "claude:c1", "arcadia", "--task", task.id, "--state", stateDir]);
    expect(linked.out).toContain(`Linked claude:c1 to arcadia / ${task.id}. This grants no execution rights.`);
    const listed = JSON.parse((await cli(["sessions", "list", "--json", "--state", stateDir])).out) as { sessions: { key: string; purpose: string }[]; gaps: string[] };
    expect(listed.sessions).toEqual([expect.objectContaining({ key: "claude:c1", purpose: "Ship it" })]);
    expect(listed.gaps).toContain("Codex sessions aren't watched yet: turn watching on to find them.");
  });
});

describe("the Operator app's host", () => {
  it("serves the registry through the app's routes: looks on read, watch and link are the operator's acts", async () => {
    const { createLoopSource } = await import("../apps/web/server/loopSource.ts");
    const { ROUTES } = await import("../apps/web/src/contract/routes.ts");
    const { api, root, task } = setUp();
    const source = createLoopSource(api, { conversationsDir: path.join(root, "conversations") });
    const call = (name: "directSessions" | "watchSessions" | "linkSession", body?: unknown) => ROUTES[name].call(source, {}, new URLSearchParams(), body) as Promise<{ sessions: { key: string; taskId: string | null }[]; coverage: { watch: string }[] }>;
    expect((await call("directSessions")).sessions).toEqual([]);
    const watched = await call("watchSessions", { agent: "claude", on: true });
    expect(watched.coverage[0].watch).toBe("on");
    expect(watched.sessions.map((s) => s.key)).toEqual(["claude:c1"]);
    const linked = await call("linkSession", { key: "claude:c1", project: "arcadia", taskId: task.id });
    expect(linked.sessions[0].taskId).toBe(task.id);
    await expect(call("linkSession", { key: "claude:c1", project: "arcadia", taskId: "task_nope" })).rejects.toThrow(/No task task_nope/);
  });
});
