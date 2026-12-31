/**
 * The harness conformance suite: every adapter in the registry must enforce
 * the worker policy, wire asks and notes, resume a session, name its session
 * and yield the outcome line. A new harness adds an adapter, a registry entry
 * and one `effective` reader below (how to read back what it will enforce).
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { claudeHarness, codexHarness, HARNESSES, harnessById, resolveHarness, type HarnessAdapter } from "../src/loop/harness/index.js";
import { BROWSER_FILE, CODEX_MIN_VERSION, codexVersionAtLeast, guardHookPath, inlineToml, isolatedBrowserOverrides, managedHooksOnly } from "../src/loop/harness/codex.js";
import { opencodeHarness, OPENCODE_MIN_VERSION } from "../src/loop/harness/opencode.js";
import { resolveChoice } from "../src/loop/harness/models.js";
import { AgentRouter, agentSettings } from "../src/loop/agents.js";
import { DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY, SCHEDULED_WORKER_READS } from "../src/loop/harness/policy.js";
import { notesDirOf } from "../src/loop/notes.js";
import { asksDirOf, PERMIT_TOOL } from "../src/loop/permit.js";
import { LoopApi } from "../src/loop/api.js";
import { CliWorkerLauncher, parseWorkerOutcome } from "../src/loop/workers.js";
import { HIDDEN_ENV_OUTPUT, LAST_OUTPUT_READ_LIMIT, lastOutputOf, progressOf, taskLastOutput, type SessionEntry } from "../src/loop/session.js";
import type { LoopPlan, LoopProject, LoopTask } from "../src/loop/types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-harness-"));
  temporary.push(dir);
  return dir;
}

function gitRepo(): string {
  const dir = tempDir();
  spawnSync("git", ["init", "-q", "-b", "main", dir]);
  spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]);
  return dir;
}

/** What a launched worker will enforce, read back from the run in the harness's own terms. */
interface Effective {
  allow: string[];
  deny: string[];
  ask: string[];
  asksDir: string | null;
  notesDir: string | null;
}

function claudeEffective(argv: string[], runDir: string): Effective {
  const flag = (name: string) => {
    const at = argv.indexOf(name);
    return at === -1 ? null : argv[at + 1];
  };
  const settingsFile = flag("--settings");
  const settings = settingsFile ? JSON.parse(readFileSync(settingsFile, "utf8")) : {};
  const mcpFile = flag("--mcp-config");
  const mcp = mcpFile ? JSON.parse(readFileSync(mcpFile, "utf8")) : null;
  const notesCommand: string | undefined = settings.hooks?.PostToolUse?.[0]?.hooks?.[0]?.command;
  return {
    allow: (flag("--allowedTools") ?? "").split(",").filter(Boolean),
    deny: (flag("--disallowedTools") ?? "").split(",").filter(Boolean),
    ask: settings.permissions?.ask ?? [],
    asksDir: flag("--permission-prompt-tool") === PERMIT_TOOL ? mcp?.mcpServers?.arcadia?.env?.ARCADIA_PERMIT_DIR ?? null : null,
    notesDir: notesCommand && settings.hooks?.Stop ? notesDirOf(runDir) : null
  };
}

function codexEffective(argv: string[], runDir: string): Effective {
  const config = argv.filter((_, i) => argv[i - 1] === "-c");
  const pre = config.find((item) => item.startsWith("hooks.PreToolUse="));
  const post = config.find((item) => item.startsWith("hooks.PostToolUse="));
  const stop = config.find((item) => item.startsWith("hooks.Stop="));
  const guardFile = path.join(runDir, "guard.json");
  const guard = pre && pre.includes(guardFile) && pre.includes('onFailure = "block"') && existsSync(guardFile) ? JSON.parse(readFileSync(guardFile, "utf8")) : null;
  return {
    allow: guard?.allow ?? [],
    deny: guard?.deny ?? [],
    ask: guard?.ask ?? [],
    asksDir: guard?.asksDir ?? null,
    notesDir: post && stop && post.includes(notesDirOf(runDir)) ? notesDirOf(runDir) : null
  };
}

const openCodeConfig = (argv: string[]) => JSON.parse(argv.find((arg) => arg.startsWith("OPENCODE_CONFIG_CONTENT="))!.slice("OPENCODE_CONFIG_CONTENT=".length));

function opencodeEffective(argv: string[], runDir: string): Effective {
  const config = openCodeConfig(argv);
  const plugin = readFileSync(fileURLToPath(config.plugin[0]), "utf8");
  const policy = JSON.parse(readFileSync(path.join(runDir, "guard.json"), "utf8"));
  return {
    allow: policy.allow, deny: policy.deny, ask: policy.ask, asksDir: policy.asksDir,
    notesDir: plugin.includes(JSON.stringify(notesDirOf(runDir))) ? notesDirOf(runDir) : null
  };
}

const EFFECTIVE: Record<string, (argv: string[], runDir: string) => Effective> = { claude: claudeEffective, codex: codexEffective, opencode: opencodeEffective };

/** A finished run's output, as each harness writes it. */
function writeFinishedRun(harness: HarnessAdapter, runDir: string, outcomeLine: string, sessionId: string): void {
  if (harness.id === "claude") {
    writeFileSync(path.join(runDir, "out.log"), `Working...\nDone.\n${outcomeLine}\n`);
  } else if (harness.id === "codex") {
    writeFileSync(path.join(runDir, "out.log"), [
      JSON.stringify({ type: "thread.started", thread_id: sessionId }),
      JSON.stringify({ type: "item.completed", item: { id: "1", type: "agent_message", text: `All done.\n${outcomeLine}` } })
    ].join("\n"));
    writeFileSync(path.join(runDir, "last-message.txt"), `All done.\n${outcomeLine}\n`);
  } else if (harness.id === "opencode") {
    writeFileSync(path.join(runDir, "out.log"), JSON.stringify({ type: "text", sessionID: sessionId, part: { text: `All done.\n${outcomeLine}` } }));
  } else {
    throw new Error(`No finished-run fixture for ${harness.id}: add one with the adapter.`);
  }
}

function context(runDir: string, cwd: string, env: NodeJS.ProcessEnv = {}, session: { id: string; resume: boolean } | null = null) {
  return { runDir, cwd, allowTools: ["Bash(make:*)"], session, autoMode: false, deadline: new Date(Date.now() + 60 * 60_000), env: { XDG_DATA_HOME: path.join(runDir, "data"), ...env }, nodePath: process.execPath };
}

const SESSION = "0b6a3c1e-1d2f-4a5b-9c8d-7e6f5a4b3c2d";
const OPEN_SESSION = "ses_arcadiaExample1";

describe.each(HARNESSES.map((harness) => [harness.id, harness] as const))("harness %s", (id, harness) => {
  const effective = EFFECTIVE[id];
  const sessionId = id === "opencode" ? OPEN_SESSION : SESSION;

  it("has a conformance reader and a guard", () => {
    expect(effective, `add an Effective reader for ${id}`).toBeTypeOf("function");
    expect(harness.capabilities.guard).toBe(true);
    expect(harnessById(id)).toBe(harness);
    expect(harness.spendProvider).toMatch(/^(claude|codex|opencode)$/);
  });

  it("enforces the whole worker policy: deny rules, always-ask deploys, the allow list and the task's extras", () => {
    const runDir = tempDir();
    const launch = harness.launch(context(runDir, gitRepo()));
    expect(launch.guard).toBe(true);
    const seen = effective(launch.argv, runDir);
    for (const rule of DEFAULT_WORKER_DENY) expect(seen.deny).toContain(rule);
    for (const rule of DEFAULT_WORKER_ASK) expect([...seen.ask, ...seen.deny]).toContain(rule);
    for (const rule of DEFAULT_WORKER_ALLOW) expect(seen.allow).toContain(rule);
    expect(seen.allow).toContain("Bash(make:*)");
  });

  it("wires mid-run asks to the run's asks folder, and drops them when asking is off", () => {
    const runDir = tempDir();
    const on = harness.launch(context(runDir, gitRepo()));
    expect(on.asks).toBe(true);
    expect(effective(on.argv, runDir).asksDir).toBe(asksDirOf(runDir));
    expect(existsSync(asksDirOf(runDir))).toBe(true);

    const quiet = tempDir();
    const off = harness.launch(context(quiet, gitRepo(), { ARCADIA_WORKER_ASKS: "0" }));
    expect(off.asks).toBe(false);
    expect(off.guard).toBe(true);
    expect(effective(off.argv, quiet).asksDir).toBeNull();
    // The deploy guard holds with nobody to ask.
    for (const rule of DEFAULT_WORKER_ASK) expect([...effective(off.argv, quiet).ask, ...effective(off.argv, quiet).deny]).toContain(rule);
  });

  it("gives scheduled runs only the read allow list, even with task extras and auto mode", () => {
    const runDir = tempDir();
    const launch = harness.launch({ ...context(runDir, gitRepo()), scheduled: true, autoMode: true });
    expect(launch.guard).toBe(true);
    expect(launch.asks).toBe(true);
    const seen = effective(launch.argv, runDir);
    expect(seen.allow).toEqual(SCHEDULED_WORKER_READS);
    expect(seen.allow).not.toContain("WebFetch");
    for (const rule of DEFAULT_WORKER_ASK) expect([...seen.ask, ...seen.deny]).toContain(rule);
    expect(launch.argv).not.toContain("auto");
  });

  it("wires the operator's notes, and drops them when notes are off", () => {
    const runDir = tempDir();
    const on = harness.launch(context(runDir, gitRepo()));
    expect(on.notes).toBe(true);
    expect(effective(on.argv, runDir).notesDir).toBe(notesDirOf(runDir));
    expect(existsSync(notesDirOf(runDir))).toBe(true);

    const quiet = tempDir();
    const off = harness.launch(context(quiet, gitRepo(), { ARCADIA_WORKER_NOTES: "0" }));
    expect(off.notes).toBe(false);
    expect(effective(off.argv, quiet).notesDir).toBeNull();
  });

  it("resumes a session by id", () => {
    const runDir = tempDir();
    const launch = harness.launch(context(runDir, gitRepo(), {}, { id: sessionId, resume: true }));
    expect(harness.capabilities.resume).toBe(true);
    const at = launch.argv.indexOf(sessionId);
    expect(at).toBeGreaterThan(0);
    expect(["--resume", "resume", "--session"]).toContain(launch.argv[at - 1]);
  });

  it("names its session, pinned up front or read back from the run", () => {
    const runDir = tempDir();
    if (harness.pinsSessionId) {
      const launch = harness.launch(context(runDir, gitRepo(), {}, { id: SESSION, resume: false }));
      expect(launch.argv).toContain(SESSION);
    } else {
      expect(harness.sessionIdOf?.(runDir) ?? null).toBeNull();
      writeFinishedRun(harness, runDir, "{}", sessionId);
      expect(harness.sessionIdOf?.(runDir)).toBe(sessionId);
    }
  });

  it("yields the worker's outcome line", () => {
    const runDir = tempDir();
    const line = JSON.stringify({ kind: "done", summary: "Fixed it", links: ["https://github.com/o/r/pull/1"] });
    writeFinishedRun(harness, runDir, line, sessionId);
    expect(parseWorkerOutcome(harness.outcomeText(runDir))).toEqual({ kind: "done", summary: "Fixed it", links: ["https://github.com/o/r/pull/1"] });
  });

  it("commits as its own agent, never the operator", () => {
    const launcher = new CliWorkerLauncher({ runsDir: tempDir(), harness });
    expect(launcher.spendProvider).toBe(harness.spendProvider);
    expect(harness.identityAgent).toBe(id);
  });
});

/**
 * Session fixtures prove the same entry kinds, storage lookup and output
 * cleaning for every harness. Clean real sessions with clean-session-fixture.mjs.
 */
const FIXTURES_DIR = path.join(__dirname, "fixtures", "harness-sessions");
const fixture = (name: string) => readFileSync(path.join(FIXTURES_DIR, name), "utf8");

interface SessionFixture {
  file: string;
  /** Entry kinds the recorded session must yield. */
  kinds: SessionEntry["kind"][];
  /** The worker's checklist as it last stood, or null when it kept none. */
  checklist: { done: number; total: number } | null;
}

const SESSION_FIXTURES: Record<string, SessionFixture[]> = {
  // A Quinn worker run, 2026-12-29. Claude Code workers on this host keep no TodoWrite/TaskCreate list.
  claude: [{ file: "claude-worker.jsonl", kinds: ["brief", "text", "tools", "outcome"], checklist: null }],
  codex: [
    // A Quinn worker run in code mode, 2026-12-29: no plan kept, an outcome line one "}" short (the loop repairs it).
    { file: "codex-worker.jsonl", kinds: ["brief", "text", "tools", "outcome"], checklist: null },
    // An interactive Codex session, 2026-08-03, that kept a plan through tools.update_plan in code mode.
    { file: "codex-plan.jsonl", kinds: ["brief", "said", "text", "tools"], checklist: { done: 5, total: 5 } }
  ],
  // Synthetic plugin transcript; the native CLI smoke is separate.
  opencode: [{ file: "opencode-worker.jsonl", kinds: ["brief", "said", "text", "tools", "outcome"], checklist: { done: 1, total: 2 } }]
};

/** Puts a session's transcript where the harness keeps it, returning the env that points there. */
const PLACE: Record<string, (sessionId: string, text: string) => NodeJS.ProcessEnv> = {
  claude(sessionId, text) {
    const config = tempDir();
    mkdirSync(path.join(config, "projects", "-w"), { recursive: true });
    writeFileSync(path.join(config, "projects", "-w", `${sessionId}.jsonl`), text);
    return { CLAUDE_CONFIG_DIR: config };
  },
  codex(sessionId, text) {
    const home = tempDir();
    const day = path.join(home, "sessions", "2026", "12", "29");
    mkdirSync(day, { recursive: true });
    writeFileSync(path.join(day, `rollout-2026-12-29T00-00-00-${sessionId}.jsonl`), text);
    return { CODEX_HOME: home };
  },
  opencode(sessionId, text) {
    const home = tempDir();
    const transcripts = path.join(home, "opencode", "arcadia-worker-sessions");
    mkdirSync(transcripts, { recursive: true });
    writeFileSync(path.join(transcripts, `${sessionId}.jsonl`), text);
    return { XDG_DATA_HOME: home };
  }
};

const FAKE_KEY = "ghp_abcdefghijklmnopqrstuvwxyz0123";
/** Two tool calls in the harness's own shape: one printing a key, one reading an .env file. */
const SEED: Record<string, () => string> = {
  claude: () => [
    { type: "assistant", timestamp: "2026-12-29T00:00:01Z", message: { content: [{ type: "tool_use", id: "s1", name: "Bash", input: { command: "gh auth token" } }, { type: "tool_use", id: "s2", name: "Read", input: { file_path: "/w/.env" } }] } },
    { type: "user", timestamp: "2026-12-29T00:00:02Z", message: { content: [{ type: "tool_result", tool_use_id: "s1", content: `token ${FAKE_KEY}` }, { type: "tool_result", tool_use_id: "s2", content: "API_KEY=plainvalue" }] } }
  ].map((line) => JSON.stringify(line)).join("\n"),
  codex: () => [
    { type: "custom_tool_call", name: "exec", input: 'const r = await tools.exec_command({cmd:"gh auth token"});text(r.output)', call_id: "s1" },
    { type: "custom_tool_call_output", call_id: "s1", output: [{ type: "input_text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" }, { type: "input_text", text: JSON.stringify({ exit_code: 0, output: `token ${FAKE_KEY}` }) }] },
    { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "cat .env" }), call_id: "s2" },
    { type: "function_call_output", call_id: "s2", output: "API_KEY=plainvalue" }
  ].map((payload) => JSON.stringify({ timestamp: "2026-12-29T00:00:01Z", type: "response_item", payload })).join("\n"),
  opencode: () => [
    { id: "s1", tool: "bash", state: { status: "completed", input: { command: "gh auth token", description: "Read token" }, output: `token ${FAKE_KEY}` } },
    { id: "s2", tool: "read", state: { status: "completed", input: { filePath: "/w/.env" }, output: "API_KEY=plainvalue" } }
  ].map((part) => JSON.stringify({ type: "tool_use", part })).join("\n")
};

describe.each(HARNESSES.map((harness) => [harness.id, harness] as const))("harness %s reads its sessions", (id, harness) => {
  const fixtures = SESSION_FIXTURES[id] ?? [];
  const reader = harness.session!;

  it("has a session reader, fixtures, a place for its files and a secrets seed", () => {
    expect(harness.capabilities.transcript).toBe(true);
    expect(harness.session, `add a session reader for ${id}`).toBeDefined();
    expect(typeof harness.transcriptOf).toBe("function");
    expect(fixtures.length, `provide a session fixture for ${id}`).toBeGreaterThan(0);
    expect(PLACE[id]).toBeTypeOf("function");
    expect(SEED[id]).toBeTypeOf("function");
  });

  it.each(fixtures.map((item) => [item.file, item] as const))("reads %s as words, folded tool runs, checklist and outcome", (_file, item) => {
    const text = fixture(item.file);
    const entries = reader.entries(text);
    for (const kind of item.kinds) expect(entries.map((e) => e.kind), kind).toContain(kind);
    // Folded: tool runs never sit next to each other, and each step names its tool.
    entries.forEach((entry, index) => {
      if (entry.kind === "tools") expect(entries[index - 1]?.kind).not.toBe("tools");
    });
    const steps = entries.flatMap((e) => (e.kind === "tools" ? e.steps : []));
    expect(steps.every((step) => typeof step.tool === "string" && step.tool.length > 0)).toBe(true);
    expect(steps.some((step) => (step.output ?? "").length > 0)).toBe(true);
    // The brief is the persona's words, never the agent's own injected context.
    const brief = entries.find((e) => e.kind === "brief");
    expect(brief?.kind === "brief" && /^# AGENTS\.md|^<[a-z_]+>/.test(brief.text)).toBe(false);
    // No raw outcome JSON is left in the worker's words once it is an outcome entry.
    for (const entry of entries) if (entry.kind === "text") expect(entry.text.trim().startsWith('{"kind"')).toBe(false);
    if (item.kinds.includes("outcome")) expect(entries.at(-1)?.kind).toBe("outcome");
    const list = reader.checklist(text);
    expect(list ? progressOf(list) : null).toEqual(item.checklist === null ? null : expect.objectContaining(item.checklist));
    // "Last wrote": the worker's last words, one line.
    const words = entries.filter((e) => e.kind === "text").at(-1);
    expect(lastOutputOf(text, reader)).toBe(words?.kind === "text" ? words.text.replace(/\s+/g, " ").trim().slice(0, 279) + (words.text.replace(/\s+/g, " ").trim().length > 280 ? "…" : "") : null);
  });

  it("masks keys in tool output and hides an .env read, as for every agent", () => {
    const entries = reader.entries(`${fixture(fixtures[0].file)}\n${SEED[id]()}`);
    const steps = entries.flatMap((e) => (e.kind === "tools" ? e.steps : []));
    const printed = steps.find((step) => step.target === "gh auth token");
    expect(printed?.output).toBeDefined();
    expect(printed!.output).not.toContain(FAKE_KEY);
    const env = steps.find((step) => step.target === "cat .env" || step.target === ".env");
    expect(env?.output).toBe(HIDDEN_ENV_OUTPUT);
    expect(JSON.stringify(entries)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(entries)).not.toContain("plainvalue");
  });

  it("shows a running task's conversation, checklist, last words and activity through the app's API, by the harness its run folder names", async () => {
    for (const item of fixtures) {
      const state = tempDir();
      const sessionId = id === "opencode" ? OPEN_SESSION : "0d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6";
      // Every agent's folder is a throwaway one, so nothing here reads the host's own sessions.
      const env = { CLAUDE_CONFIG_DIR: tempDir(), CODEX_HOME: tempDir(), ...PLACE[id](sessionId, fixture(item.file)) };
      const api = new LoopApi(state, env);
      api.registerProject({ slug: "app", title: "App", repoPath: tempDir() });
      const { task } = api.addQuickTask("app", "Build it -- It works");
      const workerId = `wrk_${id}`;
      mkdirSync(path.join(state, "runs", workerId), { recursive: true });
      writeFileSync(path.join(state, "runs", workerId, "meta.json"), JSON.stringify({ harness: id, sessionId: harness.pinsSessionId ? sessionId : null }));
      const launcher = { name: "fake", start: async () => ({ id: workerId, sessionId }), poll: async () => null };
      await api.launchTask("app", task.id, { launcher, provider: harness.spendProvider, spendCheck: () => ({ ok: true as const }) });
      const running = api.getProject("app").tasks.find((t) => t.id === task.id)!;
      expect(running.status).toBe("running");
      expect(api.taskAgent(running)).toBe(harness.label);

      const session = api.taskSession("app", task.id);
      expect(session.found).toBe(true);
      expect(session.entries.map((e) => e.kind)).toEqual(harness.session!.entries(fixture(item.file)).map((e) => e.kind));
      const progress = api.taskProgress(running);
      expect(progress).toEqual(item.checklist === null ? null : expect.objectContaining(item.checklist));
      // Without a checklist the app has only the run's start time to show: nothing invented.
      if (item.checklist === null) expect(session.checklist).toBeUndefined();
      expect(api.taskLastOutput(running)).toBe(lastOutputOf(fixture(item.file), harness.session));
      // The stuck sign reads the same transcript.
      expect(Date.parse(api.taskActiveAt(running)!)).toBeGreaterThan(Date.now() - 60_000);
      // Read by another agent's reader, the file isn't found: nothing false is shown.
      const other = HARNESSES.find((h) => h.id !== id)!;
      expect(api.taskProgress(running, { harness: other })).toBeNull();
    }
  });
});

describe("OpenCode adapter", () => {
  it("refuses missing, old, preview and unverified major versions", () => {
    const bin = tempDir();
    const env = { PATH: bin };
    expect(opencodeHarness.preflight(env)).toMatch(/isn't installed/);
    const executable = path.join(bin, "opencode");
    for (const [version, supported] of [["1.19.2", false], [OPENCODE_MIN_VERSION, true], ["1.21.0", true], ["1.21.0-beta.1", false], ["2.0.0", false]] as const) {
      writeFileSync(executable, `#!/bin/sh\nprintf '%s\\n' '${version}'\n`, { mode: 0o755 });
      expect(opencodeHarness.preflight(env) === null, version).toBe(supported);
    }
  });

  it("refuses managed settings or well-known auth before loading any plugins", () => {
    const cwd = gitRepo();
    const managed = tempDir();
    writeFileSync(path.join(managed, "opencode.jsonc"), "{}");
    const env = { OPENCODE_TEST_MANAGED_CONFIG_DIR: managed };
    expect(opencodeHarness.preflight(env)).toMatch(/managed configuration/);
    expect(() => opencodeHarness.launch(context(tempDir(), cwd, env))).toThrow(/managed configuration/);
    const auth = JSON.stringify({ "https://example.invalid": { type: "wellknown", key: "FIXTURE_KEY", token: "fixture" } });
    expect(() => opencodeHarness.launch(context(tempDir(), cwd, { OPENCODE_AUTH_CONTENT: auth }))).toThrow(/well-known auth/);
    const clean = opencodeHarness.launch(context(tempDir(), cwd));
    expect(clean.argv).toContainEqual(expect.stringMatching(/^OPENCODE_DB=.*\/arcadia-worker-sessions\/sessions\.db$/));
  });

  it("starts closed and loads the shared guard before enabling its provider and tools", async () => {
    const runDir = tempDir();
    const cwd = gitRepo();
    const launch = opencodeHarness.launch(context(runDir, cwd));
    const config = openCodeConfig(launch.argv);
    expect(config.permission).toEqual({ "*": "deny" });
    expect(config.enabled_providers).not.toContain("opencode-go");
    expect(launch.argv).toContain("OPENCODE_DISABLE_PROJECT_CONFIG=true");
    writeFinishedRun(opencodeHarness, runDir, "{}", OPEN_SESSION);
    expect(opencodeHarness.guardFailure?.(runDir)).toMatch(/did not load/);
    const policyFile = path.join(runDir, "guard.json");
    const policy = JSON.parse(readFileSync(policyFile, "utf8"));
    writeFileSync(policyFile, JSON.stringify({ ...policy, pollMs: 10 }));
    const { default: loadPlugin } = await import(config.plugin[0]);
    const hooks = await loadPlugin();
    await hooks.config(config);
    expect(config.enabled_providers).toEqual(["opencode-go"]);
    expect(config.permission).toMatchObject({ "*": "deny", bash: "allow", external_directory: "deny" });
    expect(opencodeHarness.guardFailure?.(runDir)).toBeNull();
    const bash = (command: string) => hooks["tool.execute.before"]({ tool: "bash" }, { args: { command } });
    await expect(bash("git status")).resolves.toBeUndefined();
    await expect(bash("gh pr merge 12")).rejects.toThrow(/never allow/);
    await expect(hooks["tool.execute.before"]({ tool: "write" }, { args: { filePath: path.join(cwd, "plugins-on.json") } })).rejects.toThrow(/never allow/);
    await expect(hooks["tool.execute.before"]({ tool: "task" }, { args: {} })).rejects.toThrow(/disabled/);
    const asked = bash("pnpm deploy");
    const directory = asksDirOf(runDir);
    await expect.poll(() => readdirSync(directory).length).toBe(1);
    const [question] = readdirSync(directory);
    writeFileSync(path.join(directory, question.replace(/\.json$/, ".answer.json")), JSON.stringify({ behavior: "allow", by: "operator" }));
    await expect(asked).resolves.toBeUndefined();
    const quietDir = tempDir();
    const quiet = opencodeHarness.launch(context(quietDir, cwd, { ARCADIA_WORKER_ASKS: "0" }));
    const { default: loadQuietPlugin } = await import(openCodeConfig(quiet.argv).plugin[0]);
    const quietHooks = await loadQuietPlugin();
    await expect(quietHooks["tool.execute.before"]({ tool: "bash" }, { args: { command: "pnpm deploy" } })).rejects.toThrow(/can't ask/);

    const note = path.join(notesDirOf(runDir), "202612300000001-deadbeef.md");
    writeFileSync(note, "Check the fixtures first.");
    const after = { output: "A test finished." };
    await hooks["tool.execute.after"]({ tool: "bash", args: { command: "pnpm test" } }, after);
    expect(after.output).toContain("Check the fixtures first.");
    expect(existsSync(`${note}.delivered`)).toBe(true);
  });

  it("keeps OpenCode off until saved in Settings and checks the same pinned model it launches", () => {
    const env = { ARCADIA_WORKER_HARNESS: "opencode" };
    const api = new LoopApi(tempDir(), env);
    const router = new AgentRouter(api.store, { env, preflight: () => null, readUsage: () => null });
    const at = new Date();
    const spend = (provider: string, model?: string) => {
      expect(provider).toBe("opencode");
      expect(model).toBe("opencode-go/deepseek-v4.1-flash");
      return { ok: true as const };
    };
    expect(agentSettings(api.store, env).order).toEqual(["claude"]);
    expect(router.choose(spend, at, "opencode")).toMatchObject({ ok: false, reason: expect.stringContaining("Settings") });
    expect(() => api.updatePortfolioSettings({ agents: { order: ["opencode"], split: "in-order" } })).toThrow(/so Rowan can answer/);
    const saved = api.updatePortfolioSettings({ agents: { order: ["opencode", "claude"], split: "in-order" } });
    expect(saved.agents.order).toEqual(["opencode", "claude"]);
    expect(router.choose(spend, at)).toEqual({ ok: true, agent: "opencode" });
    const choice = resolveChoice(opencodeHarness, undefined);
    expect(choice.ok).toBe(true);
    if (!choice.ok) return;
    const launch = opencodeHarness.launch({ ...context(tempDir(), gitRepo()), choice: choice.choice });
    expect(launch.argv[launch.argv.indexOf("--model") + 1]).toBe(choice.choice.model);
    expect(resolveChoice(opencodeHarness, { model: "opencode/paid" }).ok).toBe(false);
  });
});

describe("Codex session reading", () => {
  it("finds what the worker last wrote behind long tool output, as on the host's own rollouts", () => {
    const sessionId = "0d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d7";
    const filler = Array.from({ length: 40 }, (_, i) => [
      { type: "custom_tool_call", name: "exec", input: "text(await tools.exec_command({cmd:'pnpm test'}))", call_id: `f${i}` },
      { type: "custom_tool_call_output", call_id: `f${i}`, output: "x".repeat(10_000) }
    ]).flat();
    const lines = [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "The first tests passed." }] }, ...filler]
      .map((payload) => JSON.stringify({ timestamp: "2026-12-29T00:00:00Z", type: "response_item", payload })).join("\n");
    expect(lines.length).toBeGreaterThan(LAST_OUTPUT_READ_LIMIT);
    const env = { CODEX_HOME: tempDir(), CLAUDE_CONFIG_DIR: tempDir(), ...PLACE.codex(sessionId, `${fixture("codex-worker.jsonl").split("\n").slice(0, 2).join("\n")}\n${lines}`) };
    const task = { status: "running", attempts: [{ id: "a", sessionId, endedAt: null }] } as unknown as LoopTask;
    expect(taskLastOutput(task, { harness: codexHarness, env })).toBe("The first tests passed.");
  });

  it("shows the plan as it stood mid-run: the step in progress, and what is left", () => {
    const lines = fixture("codex-plan.jsonl").split("\n");
    // Up to the first update_plan only.
    const first = lines.findIndex((line) => line.includes("tools.update_plan("));
    const progress = progressOf(codexHarness.session!.checklist(lines.slice(0, first + 1).join("\n"))!);
    expect(progress).toEqual({ done: 0, total: 5, now: "Inventory ownership, diffs, and validation requirements for every at-risk working copy" });
  });

  it("reads a direct update_plan call, a failed command, and a long script's output arriving through wait", () => {
    const items = [
      { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n<cwd>/w</cwd>\n</environment_context>" }, { type: "input_text", text: "You are Ellis. Fix it." }] },
      { type: "function_call", name: "update_plan", arguments: JSON.stringify({ plan: [{ step: "Read", status: "completed" }, { step: "Fix", status: "in_progress" }, { step: "Test", status: "pending" }] }), call_id: "p1" },
      { type: "custom_tool_call", name: "exec", input: "const r = await tools.exec_command({cmd:'pnpm test'});text(r)", call_id: "c1" },
      { type: "custom_tool_call_output", call_id: "c1", output: "Script running with cell ID 7\nWall time 1.0 seconds\nOutput:\n" },
      { type: "function_call", name: "wait", arguments: JSON.stringify({ cell_id: "7" }), call_id: "w1" },
      { type: "function_call_output", call_id: "w1", output: [{ type: "input_text", text: "Script completed\nWall time 9 seconds\nOutput:\n" }, { type: "input_text", text: JSON.stringify({ exit_code: 1, output: "1 test failed" }) }] },
      { type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** End Patch", call_id: "c2" }
    ].map((payload) => JSON.stringify({ timestamp: "2026-12-29T00:00:00Z", type: "response_item", payload })).join("\n");
    const entries = codexHarness.session!.entries(items);
    expect(entries[0]).toEqual({ kind: "brief", text: "You are Ellis. Fix it.", at: "2026-12-29T00:00:00Z" });
    const steps = entries.flatMap((e) => (e.kind === "tools" ? e.steps : []));
    expect(steps.map((s) => [s.tool, s.target])).toEqual([["update_plan", null], ["exec_command", "pnpm test"], ["apply_patch", "a.ts"]]);
    expect(steps[1]).toMatchObject({ failed: true, output: expect.stringContaining("1 test failed") });
    expect(steps[1].output).not.toContain("Wall time");
    expect(progressOf(codexHarness.session!.checklist(items)!)).toEqual({ done: 1, total: 3, now: "Fix" });
  });
});

describe("Claude Code adapter", () => {
  it("keeps today's command exactly", () => {
    const runDir = tempDir();
    const launch = claudeHarness.launch(context(runDir, gitRepo(), {}, { id: SESSION, resume: false }));
    expect(launch.argv.slice(0, 6)).toEqual(["claude", "-p", "--output-format", "text", "--permission-mode", "acceptEdits"]);
    expect(launch.argv.slice(-2)).toEqual(["--session-id", SESSION]);
    expect(launch.argv).toContain("--permission-prompt-tool");
    expect(launch.argv).toContain("--settings");
  });

  it("keeps scheduled Claude runs out of acceptEdits and isolates ambient settings and MCP servers", () => {
    const { argv } = claudeHarness.launch({ ...context(tempDir(), gitRepo()), scheduled: true });
    expect(argv[argv.indexOf("--permission-mode") + 1]).toBe("default");
    const sources = argv.indexOf("--setting-sources");
    expect(sources).toBeGreaterThan(0);
    expect(argv[sources + 1]).toBe("");
    expect(argv).toContain("--strict-mcp-config");
  });
});

describe("Codex adapter", () => {
  it("runs codex exec headless with the brief on stdin, sandboxed, hooks trusted for this run only", () => {
    const runDir = tempDir();
    const repo = gitRepo();
    const { argv } = codexHarness.launch(context(runDir, repo));
    expect(argv.slice(0, 3)).toEqual(["codex", "exec", "--json"]);
    expect(argv.at(-1)).toBe("-");
    expect(argv).toContain("--dangerously-bypass-hook-trust");
    expect(argv[argv.indexOf("--sandbox") + 1]).toBe("workspace-write");
    expect(argv).toContain("sandbox_workspace_write.network_access=true");
    // A worktree commits into the main repository's .git: the sandbox must let it.
    expect(argv[argv.indexOf("--add-dir") + 1]).toBe(path.join(spawnSync("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).stdout.trim()));
    expect(argv).not.toContain("--dangerously-bypass-approvals-and-sandbox");
  });

  it("lets a worker in a worktree write its own Git folder, where index.lock lives", () => {
    const repo = gitRepo();
    const tree = path.join(tempDir(), "worktree");
    expect(spawnSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", tree], { encoding: "utf8" }).status).toBe(0);
    const { argv } = codexHarness.launch(context(tempDir(), tree));
    const dirs = argv.flatMap((arg, index) => (arg === "--add-dir" ? [argv[index + 1]] : []));
    const own = spawnSync("git", ["-C", tree, "rev-parse", "--absolute-git-dir"], { encoding: "utf8" }).stdout.trim();
    expect(own).toContain(path.join(".git", "worktrees"));
    expect(dirs).toContain(own);
  });

  it("puts resume after the options, and runs unsandboxed only when asked", () => {
    const { argv } = codexHarness.launch(context(tempDir(), gitRepo(), { ARCADIA_CODEX_SANDBOX: "off" }, { id: SESSION, resume: true }));
    expect(argv.slice(-3)).toEqual(["resume", SESSION, "-"]);
    expect(argv).toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(argv).not.toContain("--sandbox");
  });

  it("gives the worker its own private, headless test browser, never the operator's Chrome", () => {
    const home = tempDir();
    // The operator's entry on 2026-12-20, plus one that would attach to a running Chrome.
    writeFileSync(path.join(home, "config.toml"), '[mcp_servers.chrome-devtools]\ncommand = "npx"\nargs = ["-y", "chrome-devtools-mcp@latest"]\n\n[mcp_servers.devtools2]\ncommand = "npx"\nargs = ["chrome-devtools-mcp", "--browserUrl", "http://127.0.0.1:9222", "--autoConnect", "--userDataDir=/Users/me/chrome"]\n');
    const runDir = tempDir();
    const { argv } = codexHarness.launch(context(runDir, gitRepo(), { CODEX_HOME: home }));
    expect(argv).toContain('mcp_servers.chrome-devtools.args=["-y", "chrome-devtools-mcp@latest", "--isolated", "--headless"]');
    expect(argv).toContain('mcp_servers.devtools2.args=["chrome-devtools-mcp", "--isolated", "--headless"]');
    expect(JSON.parse(readFileSync(path.join(runDir, BROWSER_FILE), "utf8"))).toEqual({ isolated: true, servers: ["chrome-devtools", "devtools2"] });
    // A server Arcadia can't rewrite (a remote URL) means the browser isn't known to be private.
    expect(isolatedBrowserOverrides([{ mcp_servers: { "chrome-devtools": { url: "http://127.0.0.1:3000/mcp" } } }]).isolated).toBe(false);
    expect(isolatedBrowserOverrides([{ mcp_servers: { github: { command: "gh-mcp" } } }])).toEqual({ args: [], isolated: false, servers: [] });
  });

  it("writes hooks as inline TOML", () => {
    expect(inlineToml([{ matcher: "*", hooks: [{ type: "command", command: "'node' 'a \"b\"'", timeout: 10, onFailure: "block" }] }]))
      .toBe('[{ matcher = "*", hooks = [{ type = "command", command = "\'node\' \'a \\"b\\"\'", timeout = 10, onFailure = "block" }] }]');
  });

  it("refuses a host without codex, or with one too old for session hooks", () => {
    expect(codexHarness.preflight({ PATH: tempDir() })).toMatch(/isn't installed/);
    const bin = tempDir();
    writeFileSync(path.join(bin, "codex"), "#!/bin/sh\necho 'Usage: codex exec [OPTIONS]'\n");
    chmodSync(path.join(bin, "codex"), 0o755);
    expect(codexHarness.preflight({ PATH: `${bin}:/usr/bin:/bin` })).toMatch(/too old/);
    // Session hooks but no failure policy yet (before 0.173.0): refused too.
    const older = tempDir();
    writeFileSync(path.join(older, "codex"), "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'codex-cli 0.153.4'; else echo '--dangerously-bypass-hook-trust'; fi\n");
    chmodSync(path.join(older, "codex"), 0o755);
    expect(codexHarness.preflight({ PATH: `${older}:/usr/bin:/bin` })).toMatch(/needs 0\.173\.0/);
    expect(codexVersionAtLeast("codex-cli 0.173.0", CODEX_MIN_VERSION)).toBe(true);
    expect(codexVersionAtLeast("codex-cli 0.172.9", CODEX_MIN_VERSION)).toBe(false);
  });

  it("turns hooks on and lets the worker write its pictures inside the sandbox", () => {
    const runDir = tempDir();
    const { argv } = codexHarness.launch(context(runDir, gitRepo(), { ARCADIA_CARD_ARTIFACTS: "1" }));
    expect(argv).toContain("features.hooks=true");
    expect(argv).toContain(path.join(runDir, "artifacts"));
    expect(codexHarness.launch(context(tempDir(), gitRepo())).argv.filter((arg) => arg.endsWith("/artifacts"))).toEqual([]);
  });

  it("reports a tool call its guard never saw", () => {
    const runDir = tempDir();
    writeFileSync(path.join(runDir, "out.log"), [
      JSON.stringify({ type: "thread.started", thread_id: SESSION }),
      JSON.stringify({ type: "item.started", item: { id: "1", type: "command_execution", command: "ls" } })
    ].join("\n"));
    // A call that has only started may not have reached its PreToolUse hook yet.
    expect(codexHarness.guardFailure?.(runDir)).toBeNull();
    writeFileSync(path.join(runDir, "out.log"), [
      JSON.stringify({ type: "thread.started", thread_id: SESSION }),
      JSON.stringify({ type: "item.completed", item: { id: "1", type: "command_execution", command: "ls" } })
    ].join("\n"));
    expect(codexHarness.guardFailure?.(runDir)).toMatch(/without Arcadia's worker guard/);
    writeFileSync(path.join(runDir, "guard-seen"), "now\n");
    expect(codexHarness.guardFailure?.(runDir)).toBeNull();
  });

  it("refuses a host whose Codex runs only managed hooks", () => {
    const home = tempDir();
    writeFileSync(path.join(home, "requirements.toml"), "allow_managed_hooks_only = true\n");
    expect(codexHarness.preflight({ PATH: "", CODEX_HOME: home })).toMatch(/only managed hooks/);
  });

  it.each([
    ['"allow_managed_hooks_only" = true\n'],
    ["[hooks]\nallow_managed_hooks_only = true\n"],
    ["hooks.'allow_managed_hooks_only' = true\n"],
    ["allow_managed_hooks_only = = broken\n"],
  ])("reads managed-hooks-only in any TOML spelling: %j", (toml) => {
    const home = tempDir();
    writeFileSync(path.join(home, "requirements.toml"), toml);
    expect(managedHooksOnly({ CODEX_HOME: home })).toBe(path.join(home, "requirements.toml"));
  });

  it("reads managed-hooks-only from macOS managed preferences", () => {
    const home = tempDir();
    const encoded = (toml: string) => () => Buffer.from(toml).toString("base64");
    expect(managedHooksOnly({ CODEX_HOME: home }, encoded("allow_managed_hooks_only = true\n"))).toMatch(/managed preferences/);
    expect(managedHooksOnly({ CODEX_HOME: home }, encoded("allow_managed_hooks_only = false\n"))).toBeNull();
    expect(managedHooksOnly({ CODEX_HOME: home }, () => null)).toBeNull();
    expect(managedHooksOnly({ CODEX_HOME: home }, encoded("other = [\n"))).toMatch(/managed preferences/);
    expect(managedHooksOnly({ CODEX_HOME: home }, () => "%%%not base64%%%")).toMatch(/managed preferences/);
  });

  it("lets a host through when managed-hooks-only is false", () => {
    const home = tempDir();
    writeFileSync(path.join(home, "requirements.toml"), "allow_managed_hooks_only = false\n");
    expect(managedHooksOnly({ CODEX_HOME: home })).toBeNull();
  });
});

describe("the launcher", () => {
  const project = (repoPath: string) => ({ slug: "demo", repoPath, settings: { maxRunMinutes: 30 } }) as unknown as LoopProject;
  const task = { id: "task_1", allowTools: [] } as unknown as LoopTask;
  const plan = {} as LoopPlan;

  it("refuses to start a harness whose guard isn't in effect", async () => {
    const unguarded: HarnessAdapter = { ...claudeHarness, id: "claude", launch: (ctx) => ({ ...claudeHarness.launch(ctx), guard: false }) };
    const launcher = new CliWorkerLauncher({ runsDir: tempDir(), harness: unguarded, worktree: false, identity: null });
    await expect(launcher.start({ project: project(gitRepo()), plan, task, attemptId: "att_1", brief: "hi" })).rejects.toThrow(/worker guard/);
  });

  it("refuses to start a harness the host can't run", async () => {
    const missing: HarnessAdapter = { ...codexHarness, preflight: () => "Codex isn't installed on this host (no codex on PATH)." };
    const launcher = new CliWorkerLauncher({ runsDir: tempDir(), harness: missing, worktree: false, identity: null });
    await expect(launcher.start({ project: project(gitRepo()), plan, task, attemptId: "att_1", brief: "hi" })).rejects.toThrow(/isn't installed/);
  });

  it("refuses to spawn OpenCode without Settings opt-in or a configured guard", async () => {
    const runsDir = tempDir();
    const api = new LoopApi(tempDir(), { PATH: tempDir() });
    const agents = new AgentRouter(api.store);
    const unguarded: HarnessAdapter = {
      ...opencodeHarness,
      preflight: () => null,
      launch: () => ({ argv: ["opencode", "run"], guard: false, asks: false, notes: false })
    };
    const launcher = new CliWorkerLauncher({ runsDir, agents, harness: unguarded, worktree: false, identity: null });
    const request = { project: project(gitRepo()), plan, task, attemptId: "att_1", brief: "hi" };
    await expect(launcher.start(request)).rejects.toThrow(/enabled in Settings/);
    expect(readdirSync(runsDir)).toEqual([]);
    api.updatePortfolioSettings({ agents: { order: ["opencode", "claude"], split: "in-order" } });
    await expect(launcher.start(request)).rejects.toThrow(/couldn't set up Arcadia's worker guard/);
    const [run] = readdirSync(runsDir);
    expect(existsSync(path.join(runsDir, run, "pid"))).toBe(false);
  });

  it("authors Codex commits as Cody, and won't resume a session another harness ran", () => {
    const runs = tempDir();
    mkdirSync(path.join(runs, "wrk_old"), { recursive: true });
    writeFileSync(path.join(runs, "wrk_old", "meta.json"), JSON.stringify({ attempt: "att_0", sessionId: SESSION }));
    const codex = new CliWorkerLauncher({ runsDir: runs, harness: codexHarness, worktree: false });
    expect(codex.canResume({ sessionId: SESSION, workerId: "wrk_old" })).toMatch(/ran on Claude Code/);
    const claude = new CliWorkerLauncher({ runsDir: runs, worktree: false });
    expect(claude.canResume({ sessionId: SESSION, workerId: "wrk_old" })).toBeNull();
  });

  it("won't take the outcome of a Codex worker that ran a tool call its guard never saw, even one that finished before a poll", async () => {
    const bin = tempDir();
    writeFileSync(path.join(bin, "codex"), `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.173.0"; exit 0; fi
if [ "$2" = "--help" ]; then echo "--dangerously-bypass-hook-trust"; exit 0; fi
last=""
while [ $# -gt 0 ]; do if [ "$1" = "--output-last-message" ]; then last="$2"; fi; shift; done
cat > /dev/null
echo '{"type":"thread.started","thread_id":"${SESSION}"}'
echo '{"type":"item.completed","item":{"id":"1","type":"command_execution","command":"git push"}}'
printf '{"kind":"done","summary":"pushed","links":[]}\\n' > "$last"
`);
    chmodSync(path.join(bin, "codex"), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CODEX_HOME: tempDir() };
    const launcher = new CliWorkerLauncher({ runsDir: tempDir(), harness: codexHarness, worktree: false, env, identity: null });
    const handle = await launcher.start({ project: project(gitRepo()), plan, task, attemptId: "att_x", brief: "go" });
    const end = Date.now() + 10_000;
    while (!existsSync(path.join((launcher as unknown as { options: { runsDir: string } }).options.runsDir, handle.id, "exit")) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50));
    const outcome = await launcher.poll(handle);
    expect(outcome).toMatchObject({ kind: "failed", retryable: false });
    expect((outcome as { summary: string }).summary).toMatch(/without Arcadia's worker guard/);
  });

  it("runs a Codex worker end to end: session id read back, outcome from its last message", async () => {
    const bin = tempDir();
    // A stand-in codex: answers --help like a current build, and for a run prints thread.started and writes its last message.
    writeFileSync(path.join(bin, "codex"), `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.173.0"; exit 0; fi
if [ "$2" = "--help" ]; then echo "--dangerously-bypass-hook-trust"; exit 0; fi
last=""
while [ $# -gt 0 ]; do if [ "$1" = "--output-last-message" ]; then last="$2"; fi; shift; done
cat > /dev/null
echo '{"type":"thread.started","thread_id":"${SESSION}"}'
printf 'Done.\\n{"kind":"done","summary":"Codex did it","links":[]}\\n' > "$last"
`);
    chmodSync(path.join(bin, "codex"), 0o755);
    const runs = tempDir();
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CODEX_HOME: tempDir() };
    const launcher = new CliWorkerLauncher({ runsDir: runs, harness: codexHarness, worktree: false, env, identity: null });
    const handle = await launcher.start({ project: project(gitRepo()), plan, task, attemptId: "att_9", brief: "do it" });
    expect(handle.sessionId).toBeNull();
    const end = Date.now() + 10_000;
    let outcome = await launcher.poll(handle);
    while (!outcome && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      outcome = await launcher.poll(handle);
    }
    expect(outcome).toEqual({ kind: "done", summary: "Codex did it", links: [], ranOn: { agent: "codex", model: null, effort: null, seen: false } });
    expect(launcher.sessionOf(handle)).toBe(SESSION);
    expect(launcher.findByAttempt("att_9")).toEqual({ id: handle.id, sessionId: SESSION });
    expect(JSON.parse(readFileSync(path.join(runs, handle.id, "meta.json"), "utf8")).harness).toBe("codex");
  });
});

describe("choosing a harness", () => {
  it("takes the flag, then ARCADIA_WORKER_HARNESS, else Claude Code, and refuses unknown names", () => {
    expect(resolveHarness(undefined, {})).toBe(claudeHarness);
    expect(resolveHarness(undefined, { ARCADIA_WORKER_HARNESS: "codex" })).toBe(codexHarness);
    expect(resolveHarness("claude", { ARCADIA_WORKER_HARNESS: "codex" })).toBe(claudeHarness);
    expect(() => resolveHarness("robot", {})).toThrow(/Unknown worker harness "robot".*claude, codex/);
  });
});

describe("guard hook", () => {
  const load = async () => await import(pathToFileURL(guardHookPath()!).href) as {
    judge: (policy: object, tool: string, input: object) => string;
    splitCommand: (line: string) => string[];
    guard: (policy: object, input: object) => Promise<object | null>;
  };
  const policy = { allow: [...DEFAULT_WORKER_ALLOW], deny: [...DEFAULT_WORKER_DENY], ask: [...DEFAULT_WORKER_ASK] };

  it("judges commands the way Claude Code's rules would", async () => {
    const { judge } = await load();
    const bash = (command: string) => judge(policy, "Bash", { command });
    expect(bash("git status")).toBe("allow");
    expect(bash("pnpm test 2>&1 | tail -20")).toBe("allow");
    expect(bash("CI=1 pnpm test && git add -A && git commit -m 'x; y'")).toBe("allow");
    expect(bash("gh pr create --fill")).toBe("allow");
    expect(bash("git push --force origin main")).toBe("deny");
    expect(bash("git add . && gh pr merge 12 --squash")).toBe("deny");
    expect(bash("git config user.email me@example.com")).toBe("deny");
    expect(bash("npx wrangler deploy")).toBe("ask");
    expect(bash("cd app && npm publish")).toBe("ask");
    expect(bash("git push --tags")).toBe("ask");
    expect(bash("curl https://example.com")).toBe("ask");
    expect(bash("rm -rf build")).toBe("ask");
    // Commands hidden in substitutions, quotes or subshells can't slip past deny or ask, and are never allowed on their own.
    expect(bash("git status $(git push --force origin HEAD)")).toBe("deny");
    expect(bash("git log `gh pr merge 3 --squash`")).toBe("deny");
    expect(bash("git diff <(npx wrangler deploy)")).toBe("ask");
    expect(bash("git status \"$(fly deploy)\"")).toBe("ask");
    expect(bash("git status $(ls)")).toBe("ask");
    expect(bash("git log $'--x'")).toBe("ask");
    expect(bash("(git status)")).toBe("ask");
    expect(bash("eval git status")).toBe("ask");
    expect(bash("git status && . ./env.sh")).toBe("ask");
    expect(bash("find . -name '*.ts'")).toBe("allow");
    // Extra spaces and tabs don't slip past a rule.
    expect(bash("git  push --force origin HEAD")).toBe("deny");
    expect(bash("git push\t-f origin HEAD")).toBe("deny");
    expect(bash("npx wrangler\t\tdeploy")).toBe("ask");
    expect(bash("git   status")).toBe("allow");
    // Git's global options can't step around a git rule.
    expect(bash("git -C . push --force origin HEAD")).toBe("deny");
    expect(bash("git -c core.pager=cat -C /tmp/x config user.name x")).toBe("deny");
    expect(bash("git --no-pager log -1")).toBe("allow");
    expect(bash("git -c alias.p=push p -f")).toBe("ask");
    // A backslash-newline is joined the way the shell joins it.
    expect(bash("git push origin \\\n--force")).toBe("deny");
    expect(bash("git push \\\r\n-f origin HEAD")).toBe("deny");
    expect(bash("git status \\\n--short")).toBe("allow");
    expect(bash("git commit -m 'source of truth; exec summary'")).toBe("allow");
    expect(bash("git commit -m 'fix (scope): parens in a message'")).toBe("allow");
    expect(judge(policy, "apply_patch", { input: "*** Begin Patch\n*** Update File: a.ts\n@@\n-a\n+b\n*** End Patch" })).toBe("allow");
    expect(judge(policy, "update_plan", {})).toBe("allow");
    expect(judge(policy, "mcp__github__merge_pull_request", {})).toBe("ask");
    expect(judge({ ...policy, allow: [...policy.allow, "Bash(make:*)"] }, "Bash", { command: "make build" })).toBe("allow");
  });

  it("lets Arcadia's own read-only views run, and still asks for its write verbs", async () => {
    const { judge } = await load();
    const bash = (command: string) => judge(policy, "Bash", { command });
    expect(bash("arcadia project list --json")).toBe("allow");
    expect(bash("arcadia loop vision trace")).toBe("allow");
    expect(bash("arcadia agent-ask vision --json")).toBe("allow");
    expect(bash("arcadia loop status --json")).toBe("allow");
    expect(bash("arcadia plans")).toBe("allow");
    expect(bash("arcadia loop board")).toBe("allow");
    expect(bash("arcadia loop board show")).toBe("allow");
    expect(bash("arcadia loop board done S1")).toBe("ask");
    expect(bash("arcadia loop board import board.json")).toBe("ask");
    expect(bash("arcadia loop board refresh")).toBe("ask");
    expect(bash("arcadia loop add arcadia 'Do a thing -- done'")).toBe("ask");
    expect(bash("arcadia loop answer card_1 allow")).toBe("ask");
    expect(bash("arcadia loop plan arcadia plan_1 approved")).toBe("ask");
    expect(bash("arcadia agent-ask preview --file ask.yaml")).toBe("ask");
    expect(bash("arcadia loop vision trace && arcadia loop on")).toBe("ask");
  });

  it("splits shell lines on separators but not inside quotes or redirections", async () => {
    const { splitCommand } = await load();
    expect(splitCommand("a && b || c; d | e\nf & g")).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
    expect(splitCommand("echo 'a && b' \"c; d\" 2>&1")).toEqual(["echo 'a && b' \"c; d\" 2>&1"]);
    expect(splitCommand("FOO=1 BAR='x y' pnpm test")).toEqual(["pnpm test"]);
  });

  it("asks the operator through the asks folder and honors the answer", async () => {
    const { guard } = await load();
    const asksDir = tempDir();
    const running = guard({ ...policy, asksDir, pollMs: 20, alwaysFile: path.join(asksDir, "..", `always-${Date.now()}.json`) }, { tool_name: "Bash", tool_input: { command: "npx wrangler deploy" } });
    let question: string | undefined;
    for (let i = 0; i < 100 && !question; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      question = (await import("node:fs")).readdirSync(asksDir).find((name) => name.endsWith(".json") && !name.endsWith(".answer.json"));
    }
    expect(question).toBeDefined();
    writeFileSync(path.join(asksDir, question!.replace(/\.json$/, ".answer.json")), JSON.stringify({ behavior: "deny", by: "operator", message: "Not today." }));
    expect(await running).toEqual({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Not today." } });
  });

  it("refuses what it can't ask about, and lets allowed calls through silently", async () => {
    const { guard } = await load();
    expect(await guard(policy, { tool_name: "Bash", tool_input: { command: "git status" } })).toBeNull();
    expect((await guard({ ...policy, asksDir: tempDir() }, {}) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision).toBe("deny");
    const refused = await guard(policy, { tool_name: "Bash", tool_input: { command: "fly deploy" } }) as { hookSpecificOutput: { permissionDecision: string } };
    expect(refused.hookSpecificOutput.permissionDecision).toBe("deny");
  });

  it("runs as a hook: reads stdin, prints a refusal, and refuses everything when its rules are missing", async () => {
    const script = guardHookPath()!;
    const policyFile = path.join(tempDir(), "guard.json");
    writeFileSync(policyFile, JSON.stringify(policy));
    const run = (file: string, input: object) => new Promise<string>((resolve) => {
      const child = spawn(process.execPath, [script, file]);
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.on("close", () => resolve(out.trim()));
      child.stdin.end(JSON.stringify(input));
    });
    expect(JSON.parse(await run(policyFile, { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git push -f" } })).hookSpecificOutput.permissionDecision).toBe("deny");
    expect(await run(policyFile, { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git status" } })).toBe("");
    expect(JSON.parse(await run(path.join(tempDir(), "missing.json"), { tool_name: "Bash", tool_input: { command: "git status" } })).hookSpecificOutput.permissionDecision).toBe("deny");
  });

  it("keeps the actual directory and argument boundaries on a Codex permit request", async () => {
    const { guard } = await load();
    const asksDir = tempDir();
    const cwd = tempDir();
    const pending = guard({ ...policy, asksDir, pollMs: 5 }, {
      cwd,
      tool_name: "Bash",
      tool_input: { command: ["sed", "-i", "", "-e", "s|old|new|g", "two words.txt"] }
    });
    const [questionFile] = readdirSync(asksDir);
    const question = JSON.parse(readFileSync(path.join(asksDir, questionFile), "utf8"));
    expect(question.input).toMatchObject({ command: "sed -i '' -e 's|old|new|g' 'two words.txt'", workdir: cwd });
    writeFileSync(path.join(asksDir, question.id + ".answer.json"), JSON.stringify({ behavior: "allow" }));
    expect(await pending).toBeNull();
  });
});

describe("a Codex worker in auto mode", () => {
  it("runs a task through --harness codex with the guard on: allowed calls run, a routine ask is answered by auto mode with no card, a merge is refused", async () => {
    const bin = tempDir();
    // A stand-in codex that does what Codex does with session hooks: before each shell call it runs the
    // PreToolUse hook command it was given with -c, feeding it the call on stdin, and skips the call on a deny.
    const stub = path.join(bin, "codex.mjs");
    writeFileSync(stub, `import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("codex-cli 0.173.0"); process.exit(0); }
if (args[1] === "--help") { console.log("--dangerously-bypass-hook-trust"); process.exit(0); }
readFileSync(0);
const last = args[args.indexOf("--output-last-message") + 1];
const pre = args.find((arg, i) => args[i - 1] === "-c" && arg.startsWith("hooks.PreToolUse="));
const hook = JSON.parse(/command = ("(?:[^"\\\\]|\\\\.)*")/.exec(pre)[1]);
console.log(JSON.stringify({ type: "thread.started", thread_id: "${SESSION}" }));
const ran = [];
const refused = [];
for (const command of ["git status", "yarn test", "gh pr merge 1 --squash"]) {
  const out = spawnSync("sh", ["-c", hook], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } }), encoding: "utf8" });
  (out.stdout.includes('"permissionDecision":"deny"') ? refused : ran).push(command);
  console.log(JSON.stringify({ type: "item.completed", item: { id: command, type: "command_execution", command } }));
}
writeFileSync(last, JSON.stringify({ kind: "done", summary: "ran " + ran.join(", ") + "; refused " + refused.join(", "), links: [] }) + "\\n");
`);
    writeFileSync(path.join(bin, "codex"), `#!/bin/sh\nexec "${process.execPath}" "${stub}" "$@"\n`);
    chmodSync(path.join(bin, "codex"), 0o755);
    const runs = tempDir();
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, CODEX_HOME: tempDir(), ARCADIA_WORKER_AUTO: "1" };
    // What `arcadia loop tick|run|launch --harness codex` builds.
    const launcher = new CliWorkerLauncher({ runsDir: runs, harness: harnessById("codex"), worktree: false, env, identity: null });
    const api = new LoopApi(tempDir(), {});
    api.registerProject({ slug: "app", title: "App", repoPath: gitRepo(), settings: { maxStartsPerDay: 10 } });
    expect(api.store.readProject("app")?.settings.autoMode).not.toBe(false);
    const { task } = api.addQuickTask("app", "Run the tests -- The tests pass");
    const deps = { launcher, provider: "codex", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("app", task.id, deps);

    const end = Date.now() + 30_000;
    let current = api.store.readProject("app")?.tasks.find((item) => item.id === task.id);
    while (current?.status === "running" && Date.now() < end) {
      await api.pollWorkers(deps);
      await new Promise((resolve) => setTimeout(resolve, 100));
      current = api.store.readProject("app")?.tasks.find((item) => item.id === task.id);
    }
    const attempt = current?.attempts.at(-1);
    expect(current?.status).toBe("done");
    expect(attempt?.summary).toBe("ran git status, yarn test; refused gh pr merge 1 --squash");
    const runDir = path.join(runs, attempt!.workerId!);
    // The guard ran on every call, and Codex was given it as a blocking hook.
    expect(existsSync(path.join(runDir, "guard-seen"))).toBe(true);
    expect(JSON.parse(readFileSync(path.join(runDir, "guard.json"), "utf8")).asksDir).toBe(asksDirOf(runDir));
    // Only yarn test (off the allow list, read as routine) was asked about, and auto mode said yes without a card.
    const asks = readdirSync(asksDirOf(runDir)).filter((name) => name.endsWith(".answer.json"));
    expect(asks).toHaveLength(1);
    const answer = JSON.parse(readFileSync(path.join(asksDirOf(runDir), asks[0]), "utf8"));
    expect(answer).toMatchObject({ behavior: "allow", by: "auto" });
    expect(api.listCards({ project: "app" }).filter((card) => card.questionKey?.startsWith("permit:"))).toEqual([]);
  }, 40_000);

  it("records a shell call sent as an argv array as one command line, so auto mode can read it", async () => {
    const guardModule = await import(pathToFileURL(guardHookPath()!).href) as { guard: (policy: object, input: object) => Promise<object | null> };
    const asksDir = tempDir();
    const policy = { allow: [...DEFAULT_WORKER_ALLOW], deny: [...DEFAULT_WORKER_DENY], ask: [...DEFAULT_WORKER_ASK], asksDir, pollMs: 20 };
    const running = guardModule.guard(policy, { tool_name: "Bash", tool_input: { command: ["yarn", "test"] } });
    let question: string | undefined;
    for (let i = 0; i < 100 && !question; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      question = readdirSync(asksDir).find((name) => name.endsWith(".json") && !name.endsWith(".answer.json"));
    }
    expect(JSON.parse(readFileSync(path.join(asksDir, question!), "utf8")).input.command).toBe("yarn test");
    writeFileSync(path.join(asksDir, question!.replace(/\.json$/, ".answer.json")), JSON.stringify({ behavior: "allow", by: "auto" }));
    expect(await running).toBeNull();
  });
});
