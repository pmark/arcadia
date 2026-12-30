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
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { claudeHarness, codexHarness, HARNESSES, harnessById, resolveHarness, type HarnessAdapter } from "../src/loop/harness/index.js";
import { BROWSER_FILE, CODEX_MIN_VERSION, codexVersionAtLeast, guardHookPath, inlineToml, isolatedBrowserOverrides, managedHooksOnly } from "../src/loop/harness/codex.js";
import { DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY, SCHEDULED_WORKER_READS } from "../src/loop/harness/policy.js";
import { notesDirOf } from "../src/loop/notes.js";
import { asksDirOf, PERMIT_TOOL } from "../src/loop/permit.js";
import { LoopApi } from "../src/loop/api.js";
import { CliWorkerLauncher, parseWorkerOutcome } from "../src/loop/workers.js";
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

const EFFECTIVE: Record<string, (argv: string[], runDir: string) => Effective> = { claude: claudeEffective, codex: codexEffective };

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
  } else {
    throw new Error(`No finished-run fixture for ${harness.id}: add one with the adapter.`);
  }
}

function context(runDir: string, cwd: string, env: NodeJS.ProcessEnv = {}, session: { id: string; resume: boolean } | null = null) {
  return { runDir, cwd, allowTools: ["Bash(make:*)"], session, autoMode: false, deadline: new Date(Date.now() + 60 * 60_000), env, nodePath: process.execPath };
}

const SESSION = "0b6a3c1e-1d2f-4a5b-9c8d-7e6f5a4b3c2d";

describe.each(HARNESSES.map((harness) => [harness.id, harness] as const))("harness %s", (id, harness) => {
  const effective = EFFECTIVE[id];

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
    const launch = harness.launch(context(runDir, gitRepo(), {}, { id: SESSION, resume: true }));
    expect(harness.capabilities.resume).toBe(true);
    const at = launch.argv.indexOf(SESSION);
    expect(at).toBeGreaterThan(0);
    expect(["--resume", "resume"]).toContain(launch.argv[at - 1]);
  });

  it("names its session, pinned up front or read back from the run", () => {
    const runDir = tempDir();
    if (harness.pinsSessionId) {
      const launch = harness.launch(context(runDir, gitRepo(), {}, { id: SESSION, resume: false }));
      expect(launch.argv).toContain(SESSION);
    } else {
      expect(harness.sessionIdOf?.(runDir) ?? null).toBeNull();
      writeFinishedRun(harness, runDir, "{}", SESSION);
      expect(harness.sessionIdOf?.(runDir)).toBe(SESSION);
    }
  });

  it("yields the worker's outcome line", () => {
    const runDir = tempDir();
    const line = JSON.stringify({ kind: "done", summary: "Fixed it", links: ["https://github.com/o/r/pull/1"] });
    writeFinishedRun(harness, runDir, line, SESSION);
    expect(parseWorkerOutcome(harness.outcomeText(runDir))).toEqual({ kind: "done", summary: "Fixed it", links: ["https://github.com/o/r/pull/1"] });
  });

  it("commits as its own agent, never the operator", () => {
    const launcher = new CliWorkerLauncher({ runsDir: tempDir(), harness });
    expect(launcher.spendProvider).toBe(harness.spendProvider);
    expect(harness.identityAgent).toBe(id);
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
    expect(outcome).toEqual({ kind: "done", summary: "Codex did it", links: [] });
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
    expect(judge(policy, "apply_patch", { input: "*** Begin Patch" })).toBe("allow");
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
