import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { LoopApi } from "../src/loop/api.js";
import { ASK_WAITER_GONE_MS } from "../src/loop/tick.js";
import { pathToFileURL } from "node:url";
import { alwaysScope, answerForOption, askOptions, describeAsk, permitFlags, permitServerPath, PERMIT_TOOL, readAsks, workerAutoMode } from "../src/loop/permit.js";
import { AUTO_MODE_MIN_CLAUDE, claudeVersionAtLeast, CliWorkerLauncher, DEFAULT_WORKER_DENY } from "../src/loop/workers.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "../src/loop/types.js";

const temporary: string[] = [];
const children: ChildProcessWithoutNullStreams[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill();
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "arcadia-asks-"));
  temporary.push(dir);
  return dir;
}

async function until<T>(check: () => T | null | undefined | false, ms = 5_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Talks newline-delimited JSON-RPC to the permit server, the way Claude Code does. */
function startServer(asks: string, server: string | null = permitServerPath()) {
  if (!server) throw new Error("permit server script not found");
  const child = spawn(process.execPath, [server], { env: { ...process.env, ARCADIA_PERMIT_DIR: asks, ARCADIA_PERMIT_POLL_MS: "20" } });
  children.push(child);
  const replies = new Map<number, unknown>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as { id: number };
    replies.set(message.id, message);
  });
  let next = 1;
  const call = (method: string, params?: unknown) => {
    const id = next++;
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return until(() => replies.get(id) as { result?: { content?: { text: string }[]; tools?: { name: string }[]; capabilities?: unknown }; error?: unknown } | undefined);
  };
  const decision = async (pending: ReturnType<typeof call>) => JSON.parse((await pending).result?.content?.[0]?.text ?? "{}") as { behavior: string; updatedInput?: unknown; message?: string };
  return { call, decision };
}

function questions(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith(".json") && !name.endsWith(".answer.json"));
}

describe("permit server", () => {
  it("speaks MCP and waits for the operator's answer", async () => {
    const asks = tempDir();
    const { call, decision } = startServer(asks);
    const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.result?.capabilities).toEqual({ tools: {} });
    const list = await call("tools/list");
    expect(list.result?.tools?.map((tool) => tool.name)).toEqual(["ask"]);
    expect(PERMIT_TOOL).toBe("mcp__arcadia__ask");

    // Allow once.
    const input = { command: "curl -s https://example.com", description: "Check the page" };
    const first = decision(call("tools/call", { name: "ask", arguments: { tool_name: "Bash", input, tool_use_id: "t1" } }));
    const [file] = await until(() => questions(asks).length === 1 && questions(asks));
    const id = file.replace(/\.json$/, "");
    expect(readAsks(asks)[0]).toMatchObject({ id, tool: "Bash", input, answer: null, cardId: null });
    writeFileSync(path.join(asks, `${id}.answer.json`), JSON.stringify(answerForOption("allow", null)));
    expect(await first).toEqual({ behavior: "allow", updatedInput: input });

    // Allow for this run: the same command's next call goes through without a new question.
    const second = decision(call("tools/call", { name: "ask", arguments: { tool_name: "Bash", input: { command: "wrangler deploy --dry-run" } } }));
    await until(() => questions(asks).length === 2);
    const pending = readAsks(asks).find((ask) => ask.answer === null);
    writeFileSync(path.join(asks, `${pending?.id}.answer.json`), JSON.stringify(answerForOption("always", null)));
    expect((await second).behavior).toBe("allow");
    const third = await decision(call("tools/call", { name: "ask", arguments: { tool_name: "Bash", input: { command: "wrangler deploy --dry-run" } } }));
    expect(third.behavior).toBe("allow");
    expect(questions(asks)).toHaveLength(2);

    // A compound command is never covered by "always".
    const fourth = decision(call("tools/call", { name: "ask", arguments: { tool_name: "Bash", input: { command: "wrangler deploy\ngh pr merge 1" } } }));
    await until(() => questions(asks).length === 3);
    const compound = readAsks(asks).find((ask) => ask.answer === null);
    writeFileSync(path.join(asks, `${compound?.id}.answer.json`), JSON.stringify(answerForOption("deny", "not piped into a shell")));
    expect(await fourth).toEqual({ behavior: "deny", message: "The operator said no: not piped into a shell" });
  });
});

describe("permit server, run from an awkward path", () => {
  it("starts from a folder with spaces and accents, through a link, and closes a cancelled question", async () => {
    const dir = path.join(tempDir(), "Mes projets é");
    mkdirSync(dir);
    copyFileSync(permitServerPath() ?? "", path.join(dir, "server.mjs"));
    symlinkSync(path.join(dir, "server.mjs"), path.join(dir, "linked.mjs"));
    const asks = tempDir();
    const { call } = startServer(asks, path.join(dir, "linked.mjs"));
    expect((await call("tools/list")).result?.tools?.map((tool) => tool.name)).toEqual(["ask"]);
    void call("tools/call", { name: "ask", arguments: { tool_name: "Bash", input: { command: "wrangler tail" } } });
    await until(() => questions(asks).length === 1);
    // The call above was request id 2.
    children.at(-1)?.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } })}\n`);
    const closed = await until(() => readAsks(asks)[0]?.answer);
    expect(closed).toMatchObject({ behavior: "deny", by: "arcadia" });
  });
});

describe("what Allow for this run covers", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["Bash", { command: "wrangler deploy --dry-run" }],
    ["Bash", { command: "jq .name package.json" }],
    ["Bash", { command: "gh issue view 3" }],
    ["Bash", { command: "gh api -X PUT repos/o/r/pulls/1/merge" }],
    ["Bash", { command: "bash -c 'gh pr merge 1'" }],
    ["Bash", { command: "env gh pr merge 1" }],
    ["Bash", { command: "curl a\ngh pr merge 1" }],
    ["Bash", { command: "/usr/bin/gh api x" }],
    ["Bash", { command: "FOO=1 wrangler deploy" }],
    ["Bash", { command: "wrangler deploy; gh pr merge" }],
    ["WebFetch", { url: "https://dash.cloudflare.com/a" }],
    ["WebFetch", { url: "http://example.com/" }],
    ["WebSearch", { query: "x" }],
    ["Write", { file_path: "/etc/hosts" }]
  ];

  it("is the same in the server and the loop, and covers a command only exactly", async () => {
    const server = (await import(pathToFileURL(permitServerPath() ?? "").href)) as { scopeOf: (tool: string, input: unknown) => string | null };
    for (const [tool, input] of cases) expect(alwaysScope(tool, input)).toBe(server.scopeOf(tool, input));
    // A command is covered only exactly: one yes never covers different arguments.
    expect(cases.map(([tool, input]) => alwaysScope(tool, input))).toEqual([
      "Bash=wrangler deploy --dry-run", "Bash=jq .name package.json", "Bash=gh issue view 3", "Bash=gh api -X PUT repos/o/r/pulls/1/merge",
      "Bash=bash -c 'gh pr merge 1'", "Bash=env gh pr merge 1", "Bash=curl a\ngh pr merge 1", "Bash=/usr/bin/gh api x", "Bash=FOO=1 wrangler deploy",
      "Bash=wrangler deploy; gh pr merge", "WebFetch:dash.cloudflare.com", null, "WebSearch", null
    ]);
  });
});

describe("permit flags", () => {
  it("writes the worker's MCP config and routes prompts to it", () => {
    const run = tempDir();
    const flags = permitFlags(run, {}, "/usr/bin/node");
    expect(flags).toEqual(["--mcp-config", path.join(run, "mcp.json"), "--permission-prompt-tool", "mcp__arcadia__ask"]);
    const config = JSON.parse(readFileSync(path.join(run, "mcp.json"), "utf8")) as { mcpServers: { arcadia: { command: string; args: string[]; env: Record<string, string> } } };
    expect(config.mcpServers.arcadia.command).toBe("/usr/bin/node");
    expect(config.mcpServers.arcadia.args[0]).toMatch(/loop-permit-server\.mjs$/);
    expect(config.mcpServers.arcadia.env.ARCADIA_PERMIT_DIR).toBe(path.join(run, "asks"));
    expect(existsSync(path.join(run, "asks"))).toBe(true);
    expect(permitFlags(tempDir(), { ARCADIA_WORKER_ASKS: "0" })).toEqual([]);
  });

  it("lets a card wait past Claude Code's 30-minute idle abort, and the server still answers first", () => {
    const timeoutOf = (env: NodeJS.ProcessEnv): number => {
      const run = tempDir();
      permitFlags(run, env, "/usr/bin/node");
      return (JSON.parse(readFileSync(path.join(run, "mcp.json"), "utf8")) as { mcpServers: { arcadia: { timeout: number } } }).mcpServers.arcadia.timeout;
    };
    // Default 30-minute wait: well past the 1,800,000 ms stdio idle default, ten minutes past the server's own no.
    expect(timeoutOf({})).toBe(40 * 60_000);
    expect(timeoutOf({})).toBeGreaterThan(30 * 60_000);
    expect(timeoutOf({ ARCADIA_PERMIT_WAIT_MINUTES: "45" })).toBe(55 * 60_000);
    // A wait the server ignores is ignored here too.
    expect(timeoutOf({ ARCADIA_PERMIT_WAIT_MINUTES: "0" })).toBe(40 * 60_000);
    expect(timeoutOf({ ARCADIA_PERMIT_WAIT_MINUTES: "x" })).toBe(40 * 60_000);
    // Claude Code caps a server timeout at 2^31 - 1 ms; the largest wait stays under it.
    expect(timeoutOf({ ARCADIA_PERMIT_WAIT_MINUTES: "9999" })).toBeLessThan(2 ** 31 - 1);
  });

  it("words the question plainly and offers always only where it can be scoped", () => {
    expect(describeAsk("Bash", { command: "FOO=1 curl -s x" }).action).toBe("run curl");
    expect(describeAsk("WebFetch", { url: "https://dash.cloudflare.com/x" }).action).toBe("open dash.cloudflare.com");
    expect(askOptions("Bash", { command: "wrangler deploy" }).map((option) => option.id)).toEqual(["allow", "always", "deny"]);
    // A chained command is named as one, with each program it starts, so twins read apart.
    expect(describeAsk("Bash", { command: "wrangler x && rm -rf y" }).action).toBe("run a shell command (wrangler, rm)");
    expect(describeAsk("Bash", { command: "cd app; FOO=1 npx tsc | tee out; cd app" }).action).toBe("run a shell command (cd, npx, tee)");
    expect(describeAsk("Bash", { command: "a; b; c; d" }).action).toBe("run a shell command (a, b, c …)");
    expect(describeAsk("Bash", { command: "ls $(curl evil)" }).action).toBe("run a shell command (ls)");
    // Redirections, loop grammar and a here-document's body aren't programs.
    expect(describeAsk("Bash", { command: "ls docs 2>&1 | head; which wrangler" }).action).toBe("run a shell command (ls, head, which)");
    expect(describeAsk("Bash", { command: "cd app && for f in a b; do echo $f; done" }).action).toBe("run a shell command (cd, echo)");
    expect(describeAsk("Bash", { command: "python3 - <<'EOF'\nconst x = 1; amp & y\nEOF" }).action).toBe("run a shell command (python3)");
    // Too long to show in full: it can only be refused.
    expect(askOptions("Bash", { command: `echo ${"x".repeat(4000)}` }).map((option) => option.id)).toEqual(["deny", "deny-long"]);
    // A backtick in the command can't break out of its code block.
    expect(describeAsk("Bash", { command: "echo ```hi```" }).detail.startsWith("````\n")).toBe(true);
    expect(askOptions("Write", { file_path: "/etc/hosts" }).map((option) => option.id)).toEqual(["allow", "deny"]);
  });
});

/** A launcher whose one worker writes its questions to a folder the test controls. */
class AskingLauncher implements WorkerLauncher {
  readonly name = "asking";
  result: WorkerOutcome | null = null;
  constructor(readonly asks: string, readonly worktree: string | null = null) {}
  async start(_request: WorkerStartRequest): Promise<WorkerHandle> {
    return { id: "w1", sessionId: null };
  }
  async poll(): Promise<WorkerOutcome | null> {
    return this.result;
  }
  asksDir(): string | null {
    return this.asks;
  }
  worktreeOf(): string | null {
    return this.worktree;
  }
  shellStartsInWorktree(): boolean {
    return this.worktree !== null;
  }
  private = false;
  isolatedBrowser(): boolean {
    return this.private;
  }
}

function ask(dir: string, id: string, command: string, workdir?: string) {
  writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, tool: "Bash", input: { command, workdir }, at: new Date().toISOString() }));
}

describe("the loop and a worker's questions", () => {
  it("raises a card, sends the answer back, and closes questions the worker left behind", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(state, {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const launcher = new AskingLauncher(asks);
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);

    ask(asks, "ask_a", "wrangler deploy");
    await api.pollWorkers(deps);
    const [card] = api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you");
    expect(card.title).toBe("Ellis wants to run wrangler");
    expect(card.body).toContain("```\nwrangler deploy\n```");
    // Going live is always asked: the card offers no run-wide yes.
    expect(card.options.map((option) => option.id)).toEqual(["allow", "deny"]);
    // The card carries the ask in everyday words; they change no option and preselect nothing.
    expect(card.plain).toMatchObject({ sentence: "The builder wants to put Private Practice Now's latest changes live.", tier: "always-ask", safe: { label: "Not yet", optionId: "deny" } });
    expect(card.recommended).toBeNull();
    expect(readAsks(asks)[0].cardId).toBe(card.id);

    // A second poll doesn't raise it again.
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you")).toHaveLength(1);

    api.answerCard(card.id, { optionId: "allow" });
    await api.pollWorkers(deps);
    expect(readAsks(asks)[0].answer).toMatchObject({ behavior: "allow", by: "operator" });
    expect(readAsks(asks)[0].answer).not.toHaveProperty("always", true);
    expect(api.getProject("ppn").tasks.find((item) => item.id === task.id)?.status).toBe("running");

    // The worker ends while a second question is still open: its card is closed, nothing allowed.
    ask(asks, "ask_b", "rm -rf build");
    await api.pollWorkers(deps);
    const second = api.listCards({ project: "ppn" }).find((item) => item.questionKey === "permit:w1:ask_b");
    expect(second?.answer).toBeNull();
    launcher.result = { kind: "done", summary: "Done", links: [] };
    await api.pollWorkers(deps);
    const closed = api.listCards({ project: "ppn" }).find((item) => item.questionKey === "permit:w1:ask_b");
    expect(closed?.answer).toMatchObject({ optionId: "deny", by: "arcadia" });
    expect(readAsks(asks).find((item) => item.id === "ask_b")?.answer).toMatchObject({ behavior: "deny", by: "arcadia" });
    // Permission answers never reach a later brief as standing permission.
    expect(card.questionKey.startsWith("permit:")).toBe(true);
  });

  it("turns down a request too long to show at once: its card could only have said no", async () => {
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const deps = { launcher: new AskingLauncher(asks), provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    const long = `cat >> notes.test.ts <<'EOF'\n${"git push origin main\n".repeat(200)}EOF`;
    for (const id of ["ask_a", "ask_b"]) {
      ask(asks, id, long);
      await api.pollWorkers(deps);
      const answer = readAsks(asks).find((item) => item.id === id)?.answer;
      expect(answer).toMatchObject({ behavior: "deny", by: "auto" });
      expect(answer?.message).toMatch(/too long to show in full.*file-editing tools/s);
    }
    expect(api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you")).toHaveLength(0);
  });

  it("keeps a waiting request, its card and its worker across an app restart, and an answer from before or after it still arrives", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    // The worker outlives the app: a restarted app polls it and may stop it, and this one counts every stop.
    class Worker extends AskingLauncher {
      stops = 0;
      async stop(): Promise<boolean> {
        this.stops += 1;
        return true;
      }
    }
    const app = () => {
      const api = new LoopApi(state, {});
      const launcher = new Worker(asks);
      return { api, launcher, deps: { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) } };
    };
    const before = app();
    before.api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = before.api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    await before.api.launchTask("ppn", task.id, before.deps);
    // The worker's own permit server waits for each answer: a process of the worker's, not of the app.
    const { call, decision } = startServer(asks);
    const deploy = { command: "wrangler deploy" };
    const first = decision(call("tools/call", { name: "ask", arguments: { tool_name: "Bash", input: deploy } }));
    await until(() => questions(asks).length === 1);
    await before.api.pollWorkers(before.deps);
    const [card] = before.api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you");
    expect(card.questionKey.startsWith("permit:w1:")).toBe(true);
    // The operator answers just before the restart: the answer is on the card, not yet with the worker.
    before.api.answerCard(card.id, { optionId: "allow" });
    expect(readAsks(asks)[0].answer).toBeNull();

    // The app restarts. While it is away the worker asks again; nothing answers either request.
    const tail = { command: "wrangler deploy --env staging" };
    const second = decision(call("tools/call", { name: "ask", arguments: { tool_name: "Bash", input: tail } }));
    await until(() => questions(asks).length === 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(readAsks(asks).map((item) => item.answer)).toEqual([null, null]);

    // The new app, from what is on disk: the same card, the answer from before the restart reaches the worker.
    const after = app();
    await after.api.pollWorkers(after.deps);
    expect(await first).toEqual({ behavior: "allow", updatedInput: deploy });
    expect(readAsks(asks)[0].answer).toMatchObject({ behavior: "allow", by: "operator" });
    const cards = after.api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you");
    expect(cards.filter((item) => item.questionKey === card.questionKey)).toHaveLength(1);
    // The request made while the app was away has its card, still open: the restart answered and allowed nothing.
    const later = cards.find((item) => item.id !== card.id);
    expect(later?.answer).toBeNull();
    expect(readAsks(asks)[1]).toMatchObject({ cardId: later?.id, answer: null });

    // The operator answers after the restart: that reaches the worker too.
    after.api.answerCard(later!.id, { optionId: "deny", note: "not today" });
    await after.api.pollWorkers(after.deps);
    expect(await second).toEqual({ behavior: "deny", message: "The operator said no: not today" });
    // No worker was ended and its task carries on.
    expect(after.launcher.stops + before.launcher.stops).toBe(0);
    expect(after.api.getProject("ppn").tasks.find((item) => item.id === task.id)?.status).toBe("running");
  });

  it.skipIf(process.platform === "win32")("starts each worker in a process group of its own, so the app's exit doesn't take it or the permit server it runs", async () => {
    const runs = tempDir();
    const launcher = new CliWorkerLauncher({ runsDir: runs, identity: null, worktree: false, command: ["sleep", "30"] });
    const { id } = await launcher.start({ project: { slug: "shop", repoPath: tempDir() } as never, plan: {} as never, task: { id: "task_1" } as never, attemptId: "att_1", brief: "Do it" });
    const pid = Number(await until(() => existsSync(path.join(runs, id, "pid")) && readFileSync(path.join(runs, id, "pid"), "utf8").trim()));
    try {
      const group = (of: number) => {
        const result = spawnSync("ps", ["-o", "pgid=", "-p", String(of)], { encoding: "utf8", timeout: 5_000 });
        if (result.error) throw new Error(`Couldn't read the process group for PID ${of}: ${result.error.message}`, { cause: result.error });
        const pgid = Number(result.stdout?.trim());
        if (result.status !== 0 || !Number.isInteger(pgid) || pgid <= 0) {
          throw new Error(`ps returned no process group for PID ${of} (${result.stderr?.trim() || result.signal || `exit ${result.status}`}).`);
        }
        return pgid;
      };
      const workerGroup = group(pid);
      expect(workerGroup).toBe(pid);
      expect(workerGroup).not.toBe(group(process.pid));
    } finally {
      expect(await launcher.stop({ id })).toBe(true);
    }
  });

  it("closes a card nobody waits for any more, and raises none for a question already abandoned", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(state, {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const launcher = new AskingLauncher(asks);
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    const stale = (id: string) => {
      const old = new Date(Date.now() - ASK_WAITER_GONE_MS - 60_000);
      utimesSync(path.join(asks, `${id}.json`), old, old);
    };

    ask(asks, "ask_a", "wrangler deploy");
    await api.pollWorkers(deps);
    const card = api.listCards({ project: "ppn" }).find((item) => item.questionKey === "permit:w1:ask_a");
    expect(card?.answer).toBeNull();
    // The asker stopped touching its question (its hook timed out) while the worker carried on.
    stale("ask_a");
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn" }).find((item) => item.id === card?.id)?.answer).toMatchObject({ optionId: "deny", by: "arcadia" });
    expect(readAsks(asks).find((item) => item.id === "ask_a")?.answer).toMatchObject({ behavior: "deny", by: "arcadia" });

    // Found already abandoned: no card at all.
    ask(asks, "ask_b", "wrangler deploy --env staging");
    stale("ask_b");
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn" }).some((item) => item.questionKey === "permit:w1:ask_b")).toBe(false);
    expect(readAsks(asks).find((item) => item.id === "ask_b")?.answer).toMatchObject({ behavior: "deny", by: "arcadia" });
    expect(api.getProject("ppn").tasks.find((item) => item.id === task.id)?.status).toBe("running");

    // A waiter that names its process is judged by it, not by the clock: a laptop that slept leaves an old time on a live waiter.
    const withPid = (id: string, command: string, pid: number) =>
      writeFileSync(path.join(asks, `${id}.json`), JSON.stringify({ id, tool: "Bash", input: { command }, at: new Date().toISOString(), pid }));
    withPid("ask_c", "wrangler deploy --env c", process.pid);
    stale("ask_c");
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn" }).find((item) => item.questionKey === "permit:w1:ask_c")?.answer).toBeNull();
    expect(readAsks(asks).find((item) => item.id === "ask_c")?.answer).toBeNull();
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    withPid("ask_d", "wrangler deploy --env d", Number(dead.stdout));
    // Its process is gone but its question was just touched (another process namespace looks the same): still waiting.
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "ask_d")?.answer).toBeNull();
    stale("ask_d");
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn" }).find((item) => item.questionKey === "permit:w1:ask_d")?.answer).toMatchObject({ optionId: "deny", by: "arcadia" });
    expect(readAsks(asks).find((item) => item.id === "ask_d")?.answer).toMatchObject({ behavior: "deny", by: "arcadia" });

    // Twins share one card: the one that gave up is told no, and the card stays open for the one still waiting.
    withPid("ask_e", "wrangler deploy --env e", process.pid);
    await api.pollWorkers(deps);
    withPid("ask_f", "wrangler deploy --env e", process.pid);
    await api.pollWorkers(deps);
    const shared = api.listCards({ project: "ppn" }).find((item) => item.questionKey === "permit:w1:ask_e");
    expect(readAsks(asks).find((item) => item.id === "ask_f")?.cardId).toBe(shared?.id);
    withPid("ask_e", "wrangler deploy --env e", Number(dead.stdout));
    stale("ask_e");
    await api.pollWorkers(deps);
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "ask_e")?.answer).toMatchObject({ behavior: "deny", by: "arcadia" });
    expect(readAsks(asks).find((item) => item.id === "ask_f")?.answer).toBeNull();
    expect(api.listCards({ project: "ppn" }).find((item) => item.id === shared?.id)?.answer).toBeNull();
  });

  it("asks once when a worker repeats a question that is still open", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(state, {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const launcher = new AskingLauncher(asks);
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    ask(asks, "ask_a", "npx wrangler deploy && echo ok");
    await api.pollWorkers(deps);
    ask(asks, "ask_b", "npx wrangler deploy && echo ok");
    ask(asks, "ask_c", "npx wrangler deploy");
    await api.pollWorkers(deps);
    const cards = api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you");
    // The twin shares the first card; a different command gets its own.
    expect(cards).toHaveLength(2);
    const first = cards.find((item) => item.questionKey === "permit:w1:ask_a");
    expect(readAsks(asks).find((item) => item.id === "ask_b")?.cardId).toBe(first?.id);
    api.answerCard(first!.id, { optionId: "allow" });
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "ask_a")?.answer).toMatchObject({ behavior: "allow" });
    expect(readAsks(asks).find((item) => item.id === "ask_b")?.answer).toMatchObject({ behavior: "allow" });
    expect(readAsks(asks).find((item) => item.id === "ask_c")?.answer).toBeNull();
    // Asked again after the answer: a fresh card, since the old one is closed.
    ask(asks, "ask_d", "npx wrangler deploy && echo ok");
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you")).toHaveLength(3);
  });

  it("auto mode answers a routine ask with no card, and asks for the rest", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(state, {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const worktree = tempDir();
    writeFileSync(path.join(worktree, "fixture.txt"), "old\n");
    const launcher = new AskingLauncher(asks, worktree);
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    ask(asks, "ask_a", "pnpm test");
    ask(asks, "ask_b", "npx wrangler deploy");
    ask(asks, "ask_c", "python3 - <<'EOF'\nprint(1)\nEOF");
    const sed = process.platform === "darwin" ? "sed -i '' -e" : "sed --in-place -e";
    ask(asks, "search", "rg --files -g '!vendor/**'");
    ask(asks, "edit", sed + " 's/old/new/g' fixture.txt");
    ask(asks, "folder", "pwd");
    ask(asks, "system_folder", "/bin/pwd");
    ask(asks, "mixed_range", "sed -n '1,/^---$/p' fixture.txt");
    writeFileSync(path.join(asks, "clock.json"), JSON.stringify({
      id: "clock", tool: "clockcurr_time", input: {}, at: new Date().toISOString()
    }));
    ask(asks, "loop", "for f in *.md; do cat $f; done");
    ask(asks, "side_effect", sed + " 's/old/new/w output.txt' fixture.txt");
    await api.pollWorkers(deps);
    for (const id of ["ask_a", "search", "edit", "folder", "system_folder", "mixed_range", "clock"]) {
      expect(readAsks(asks).find((item) => item.id === id)).toMatchObject({ answer: { behavior: "allow", by: "auto" }, cardId: null });
    }
    // What Arcadia can't read is turned down, with another way to do it, before the operator hears of it.
    for (const id of ["loop", "side_effect"]) {
      expect(readAsks(asks).find((item) => item.id === id)).toMatchObject({ answer: { behavior: "deny", by: "auto", message: expect.stringContaining("exactly the same request once more") }, cardId: null });
    }
    expect(api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you").map((card) => card.questionKey).sort()).toEqual(["permit:w1:ask_b", "permit:w1:ask_c"]);
    // The worker really needs them: the same requests again reach the operator, along with anything going live.
    // Worded differently, it is still the same request.
    writeFileSync(path.join(asks, "loop2.json"), JSON.stringify({ id: "loop2", tool: "Bash", input: { command: "for f in *.md; do cat $f; done", description: "Read the notes", timeout: 9000 }, at: new Date().toISOString() }));
    ask(asks, "side_effect2", sed + " 's/old/new/w output.txt' fixture.txt");
    await api.pollWorkers(deps);
    const cards = api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you");
    expect(cards.map((card) => card.questionKey).sort()).toEqual(["permit:w1:ask_b", "permit:w1:ask_c", "permit:w1:loop2", "permit:w1:side_effect2"]);
    // Each card says how risky it is and why auto mode left it to the operator.
    for (const card of cards) {
      expect(card.plain?.risk, card.questionKey).toMatch(/^(Medium|High|Unknown): /);
      expect(card.plain?.why, card.questionKey).toMatch(/auto mode/i);
    }

    // Off for this project: every ask is a card again.
    api.updateSettings("ppn", { autoMode: false });
    ask(asks, "ask_d", "pnpm test");
    ask(asks, "ask_e", "for f in *; do cat $f; done");
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "ask_d")?.answer).toBeNull();
    expect(readAsks(asks).find((item) => item.id === "ask_e")?.answer).toBeNull();
    expect(api.listCards({ project: "ppn" }).find((card) => card.questionKey === "permit:w1:ask_d")?.plain?.why).toBe("Auto mode is off for this project, so everything outside the builder's allow list asks you.");
  });

  it("auto mode reads the project's own GitHub runs and pull requests with no card, and asks for anything else", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    // The project's checkout says which repository is its own: its origin.
    const checkout = tempDir();
    mkdirSync(path.join(checkout, ".git"));
    writeFileSync(path.join(checkout, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/pmark/arcadia.git\n');
    const api = new LoopApi(state, {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: checkout, settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Watch the checks -- They pass");
    const launcher = new AskingLauncher(asks, tempDir());
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    ask(asks, "watch", "gh run watch 50140120308 --repo pmark/arcadia --exit-status --interval 60 --compact");
    ask(asks, "checks", "gh pr checks 3646 -R pmark/arcadia");
    // A Codex worker often runs these from another folder it made, outside its own copy.
    ask(asks, "watch_outside", "gh run watch 50140120308 --repo pmark/arcadia --exit-status --interval 60 --compact", "/private/tmp/arcadia-3647-att_0099abaa4d");
    writeFileSync(path.join(asks, "logs.json"), JSON.stringify({
      id: "logs", tool: "mcp__codex_apps__github__fetch_workflow_job_logs", input: { job_id: 154541861183, repo_full_name: "pmark/arcadia" }, at: new Date().toISOString()
    }));
    // Opening its own pull request with a description longer than a card shows in full is still routine (Mac, 2026-12-21).
    const longBody = "## What changed\n\n" + "A sentence for the reviewer. ".repeat(160);
    writeFileSync(path.join(asks, "open_pr.json"), JSON.stringify({
      id: "open_pr", tool: "mcp__codex_apps__github__create_pull_request", input: { repository_full_name: "pmark/arcadia", head: "loop/task_1-att_2", base: "main", title: "x", body: longBody }, at: new Date().toISOString()
    }));
    ask(asks, "other_repo", "gh run watch 50140120308 --repo someone/else --exit-status");
    ask(asks, "rerun", "gh run rerun 50140120308 --repo pmark/arcadia");
    await api.pollWorkers(deps);
    for (const id of ["watch", "checks", "watch_outside", "logs", "open_pr"]) {
      expect(readAsks(asks).find((item) => item.id === id)).toMatchObject({ answer: { behavior: "allow", by: "auto" }, cardId: null });
    }
    // Reading another repository is turned down with the reason, and is a card when the worker insists; a change is a card at once.
    expect(readAsks(asks).find((item) => item.id === "other_repo")).toMatchObject({ answer: { behavior: "deny", by: "auto", message: expect.stringContaining("another repository (someone/else)") }, cardId: null });
    ask(asks, "other_repo2", "gh run watch 50140120308 --repo someone/else --exit-status");
    await api.pollWorkers(deps);
    const cards = api.listCards({ project: "ppn" }).filter((item) => item.kind === "needs-you");
    expect(cards.map((card) => card.questionKey).sort()).toEqual(["permit:w1:other_repo2", "permit:w1:rerun"]);
    const why = (id: string) => cards.find((card) => card.questionKey === `permit:w1:${id}`)?.plain?.why;
    expect(why("other_repo2")).toBe("It reads another repository (someone/else). Auto mode only approves reading the project's own, pmark/arcadia.");
    expect(why("rerun")).toMatch(/changes something on GitHub/);
  });

  it("closes an open card, allowed, once its request reads as routine", async () => {
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(tempDir(), {}, () => new Date("2026-12-12T08:00:00Z"));
    // Auto mode off stands in for an older Arcadia that didn't know the request yet.
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { autoMode: false } });
    const { task } = api.addQuickTask("ppn", "Tidy the docs -- They read well");
    const deps = { launcher: new AskingLauncher(asks, tempDir()), provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    for (const [id, command] of [["look", "git status -sb"], ["twin", "git status -sb"], ["danger", "wrangler deploy"]]) ask(asks, id, command);
    await api.pollWorkers(deps);
    const open = () => api.listCards({ project: "ppn" }).filter((card) => card.kind === "needs-you" && card.answer === null).map((card) => card.questionKey);
    expect(open().sort()).toEqual(["permit:w1:danger", "permit:w1:look"]);

    api.updateSettings("ppn", { autoMode: true });
    await api.pollWorkers(deps);
    expect(open()).toEqual(["permit:w1:danger"]);
    for (const id of ["look", "twin"]) expect(readAsks(asks).find((item) => item.id === id)?.answer).toMatchObject({ behavior: "allow", by: "auto" });
    expect(api.listCards({ project: "ppn" }).find((card) => card.questionKey === "permit:w1:look")?.answer).toMatchObject({ by: "arcadia", optionId: "allow" });
    expect(readAsks(asks).find((item) => item.id === "danger")?.answer).toBeNull();
  });

  it("tells the worker no and closes the card when nobody answers for half an hour", async () => {
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    let now = new Date();
    const api = new LoopApi(tempDir(), {}, () => now);
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: {} });
    const { task } = api.addQuickTask("ppn", "Tidy the docs -- They read well");
    const deps = { launcher: new AskingLauncher(asks, tempDir()), provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    ask(asks, "live", "wrangler deploy");
    const answer = () => readAsks(asks).find((item) => item.id === "live")?.answer;
    const card = () => api.listCards({ project: "ppn" }).find((item) => item.questionKey === "permit:w1:live");
    now = new Date(Date.now() + 29 * 60_000);
    await api.pollWorkers(deps);
    await api.pollWorkers(deps);
    expect(answer()).toBeNull();
    expect(card()?.answer).toBeNull();

    now = new Date(Date.now() + 31 * 60_000);
    await api.pollWorkers(deps);
    expect(answer()).toMatchObject({ behavior: "deny", by: "timeout", message: expect.stringContaining("finish everything that doesn't need it") });
    expect(card()?.answer).toMatchObject({ by: "arcadia", optionId: "deny", expired: true, note: expect.stringContaining("Nobody answered in time") });
  });

  it("lets a worker check that Operator is up on the port this state's app was started on", async () => {
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const state = tempDir();
    writeFileSync(path.join(state, "serve.lock.json"), JSON.stringify({ pid: process.pid, port: 3055 }));
    const api = new LoopApi(state, {}, () => new Date());
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: {} });
    const { task } = api.addQuickTask("ppn", "Tidy the docs -- They read well");
    const deps = { launcher: new AskingLauncher(asks, tempDir()), provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    ask(asks, "up", "curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3055/");
    ask(asks, "other", "curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3056/");
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "up")).toMatchObject({ answer: { behavior: "allow", by: "auto" }, cardId: null });
    expect(readAsks(asks).find((item) => item.id === "other")?.answer?.behavior).not.toBe("allow");
  });

  it("lets a worker look up and save lessons under the name its Project's own record uses", async () => {
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const checkout = tempDir();
    writeFileSync(path.join(checkout, "PROJECT.md"), "---\narcadia: v1\ntype: project\nslug: private-practice-now\n---\n\n# Private Practice Now\n");
    const api = new LoopApi(tempDir(), {}, () => new Date());
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: checkout, settings: {} });
    const { task } = api.addQuickTask("ppn", "Tidy the docs -- They read well");
    const deps = { launcher: new AskingLauncher(asks, tempDir()), provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    ask(asks, "search", "arcadia learn search 'merge conflict' --scope project:private-practice-now");
    ask(asks, "save", "arcadia learn 'Set a writable registry path. All 66 tests passed with it.' --scope project:private-practice-now");
    ask(asks, "other", "arcadia learn search 'merge conflict' --scope project:household");
    await api.pollWorkers(deps);
    for (const id of ["search", "save"]) expect(readAsks(asks).find((item) => item.id === id)).toMatchObject({ answer: { behavior: "allow", by: "auto" }, cardId: null });
    expect(readAsks(asks).find((item) => item.id === "other")?.answer?.behavior).not.toBe("allow");
  });

  it.each(["allow", "deny", "decline"])("offers a standing rule after three matching answers and handles %s", async (decision) => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(state, {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10, autoMode: false } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const launcher = new AskingLauncher(asks, tempDir());
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    const offers = () => api.listCards().filter((item) => item.questionKey.startsWith("standing-offer:"));
    const behavior = decision === "deny" ? "deny" : "allow";
    const different = behavior === "allow" ? "deny" : "allow";
    const answer = async (id: string, optionId: string, command = `tail -n docs/${id}.md`) => {
      ask(asks, id, command);
      await api.pollWorkers(deps);
      const card = api.listCards().find((item) => item.questionKey === `permit:w1:${id}`)!;
      expect(card.options.map((option) => option.id)).not.toContain("standing");
      api.answerCard(card.id, { optionId });
      await api.pollWorkers(deps);
    };
    for (const [i, option] of [behavior, behavior, different, behavior, behavior].entries()) {
      await answer(`read${i}`, option);
      expect(offers()).toHaveLength(0);
    }
    await answer("other-kind", behavior, "head -n docs/read.md");
    await answer("third", behavior);
    expect(offers()).toHaveLength(1);
    expect(offers()[0].body).toContain(`can ${behavior} this kind of request`);
    expect(offers()[0].body).toContain("inside each worker's own copy");
    expect(offers()[0].body).toContain("tail -n docs/third.md");
    expect(api.standingAllows()).toEqual([]);
    ask(asks, "open", "tail -n docs/open.md");
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "open")?.answer).toBeNull();

    api.answerCard(offers()[0].id, { optionId: decision === "decline" ? "decline" : `accept-${behavior}` });
    if (decision === "decline") {
      for (const id of ["again1", "again2", "again3"]) await answer(id, behavior);
      expect(offers()).toHaveLength(1);
      expect(api.standingAllows()).toEqual([]);
      expect(readAsks(asks).find((item) => item.id === "open")?.answer).toBeNull();
      return;
    }
    expect(api.standingAllows()).toEqual([expect.objectContaining({ behavior })]);
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "open")?.answer).toMatchObject({ behavior, by: "auto" });
    ask(asks, "later", "tail -n src/x.ts");
    ask(asks, "outside", "tail -n /etc/passwd");
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "later")).toMatchObject({ answer: { behavior, by: "auto", message: expect.stringContaining("standing rule") }, cardId: null });
    expect(readAsks(asks).find((item) => item.id === "outside")?.answer).toBeNull();
    api.removeStandingAllow(api.standingAllows()[0].id);
    expect(api.standingAllows()).toEqual([]);
    await answer("after-removal", behavior);
    expect(offers()).toHaveLength(1);
  });

  it.each([
    ["deploying", "wrangler deploy"],
    ["publishing", "npm publish"],
    ["spending", "aws ec2 run-instances"],
    ["credentials", "cat ~/.ssh/id_rsa"],
    ["deleting", "rm docs/old.md"],
    ["messaging people", "gh pr comment 123 --body ready"],
    ["operator-reserved merges", "gh pr merge 123"]
  ])("never offers a standing rule for %s", async (_category, command) => {
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(tempDir(), {}, () => new Date());
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { autoMode: false } });
    const { task } = api.addQuickTask("ppn", "Check permissions -- Record the result");
    const deps = { launcher: new AskingLauncher(asks, tempDir()), provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    for (const id of ["first", "second", "third"]) {
      ask(asks, id, command);
      await api.pollWorkers(deps);
      const card = api.listCards().find((item) => item.questionKey === `permit:w1:${id}`)!;
      expect(card.standingCandidate).toBeUndefined();
      api.answerCard(card.id, { optionId: "allow" });
      await api.pollWorkers(deps);
    }
    expect(api.listCards().some((item) => item.questionKey.startsWith("standing-offer:"))).toBe(false);
    expect(api.standingAllows()).toEqual([]);
  });

  it("opens the builder's own page with no card, and offers to always allow looking at the test browser", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const worktree = tempDir();
    mkdirSync(path.join(worktree, "experiments/portlandtherapydirectory"), { recursive: true });
    const page = path.join(worktree, "experiments/portlandtherapydirectory/index.html");
    writeFileSync(page, "<h1>x</h1>");
    const api = new LoopApi(state, {}, () => new Date("2026-12-20T08:00:00Z"));
    api.registerProject({ slug: "lab", title: "Lab", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("lab", "Build the PortlandTherapyDirectory experiment -- It opens");
    const launcher = new AskingLauncher(asks, worktree);
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("lab", task.id, deps);
    const toolAsk = (id: string, tool: string, input: Record<string, unknown>) => writeFileSync(path.join(asks, `${id}.json`), JSON.stringify({ id, tool, input, at: new Date().toISOString() }));
    toolAsk("open", "mcp__chrome_devtools__new_page", { url: `file://${page}`, background: true, isolatedContext: "Lab Portland directory", timeout: 8000 });
    toolAsk("click", "mcp__chrome_devtools__click", { uid: "1_2" });
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "open")).toMatchObject({ answer: { behavior: "allow", by: "auto" }, cardId: null });
    for (const id of ["shot-a", "shot-b", "shot-c"]) {
      toolAsk(id, "mcp__chrome_devtools__take_screenshot", { fullPage: true });
      await api.pollWorkers(deps);
      const card = api.listCards({ project: "lab" }).find((item) => item.questionKey === `permit:w1:${id}`)!;
      expect(card.options.map((option) => option.id)).toEqual(["allow", "deny"]);
      api.answerCard(card.id, { optionId: "allow" });
      await api.pollWorkers(deps);
    }
    const offer = api.listCards().find((item) => item.questionKey.startsWith("standing-offer:"))!;
    expect(offer.body).toContain("Browser: take screenshot in its test browser");
    api.answerCard(offer.id, { optionId: "accept-allow" });
    toolAsk("shot2", "mcp__chrome_devtools__take_screenshot", { format: "png" });
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "shot2")).toMatchObject({ answer: { behavior: "allow", by: "auto", message: expect.stringContaining("standing rule") }, cardId: null });
    // Clicking is never looking: it is turned down once with another way, and never offered a standing rule.
    expect(readAsks(asks).find((item) => item.id === "click")?.answer).toMatchObject({ behavior: "deny", by: "auto" });
    // A worker with its own private browser looks with no card at all.
    launcher.private = true;
    toolAsk("snap", "mcp__chrome_devtools__take_snapshot", {});
    await api.pollWorkers(deps);
    expect(readAsks(asks).find((item) => item.id === "snap")).toMatchObject({ answer: { behavior: "allow", by: "auto" }, cardId: null });
  });

  it("auto mode is on unless the project or the host turns it off", () => {
    expect(workerAutoMode(undefined, {})).toBe(true);
    expect(workerAutoMode({ autoMode: true }, {})).toBe(true);
    expect(workerAutoMode({ autoMode: false }, {})).toBe(false);
    expect(workerAutoMode({}, { ARCADIA_WORKER_AUTO: "0" })).toBe(false);
    expect(claudeVersionAtLeast("2.1.302 (Claude Code)", AUTO_MODE_MIN_CLAUDE)).toBe(true);
    expect(claudeVersionAtLeast("2.1.228", AUTO_MODE_MIN_CLAUDE)).toBe(true);
    expect(claudeVersionAtLeast("2.1.99 (Claude Code)", AUTO_MODE_MIN_CLAUDE)).toBe(false);
    expect(claudeVersionAtLeast("1.9.999", AUTO_MODE_MIN_CLAUDE)).toBe(false);
    expect(claudeVersionAtLeast("unknown", AUTO_MODE_MIN_CLAUDE)).toBe(false);
    // In auto mode the worker runs Claude Code's own auto mode; the lists stay as they are.
    const launcher = new CliWorkerLauncher({ runsDir: tempDir() });
    const auto = launcher.commandFor({ allowTools: [] }, undefined, [], [], true);
    expect(auto[auto.indexOf("--permission-mode") + 1]).toBe("auto");
    expect(auto[auto.indexOf("--disallowedTools") + 1]).toBe(DEFAULT_WORKER_DENY.join(","));
    const manual = launcher.commandFor({ allowTools: [] });
    expect(manual[manual.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
  });

  it("closes a question's card when its task is reset under it", async () => {
    const state = tempDir();
    const asks = path.join(tempDir(), "asks");
    mkdirSync(asks);
    const api = new LoopApi(state, {}, () => new Date("2026-12-12T08:00:00Z"));
    api.registerProject({ slug: "ppn", title: "Private Practice Now", repoPath: tempDir(), settings: { maxStartsPerDay: 10 } });
    const { task } = api.addQuickTask("ppn", "Turn the logs back on -- Logs show in the dashboard");
    const launcher = new AskingLauncher(asks);
    const deps = { launcher, provider: "claude", spendCheck: () => ({ ok: true as const }) };
    await api.launchTask("ppn", task.id, deps);
    ask(asks, "ask_a", "npx wrangler deploy");
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn", open: true })).toHaveLength(1);
    await api.resetTask("ppn", task.id, "ready", { stop: async () => true });
    await api.pollWorkers(deps);
    expect(api.listCards({ project: "ppn", open: true })).toHaveLength(0);
    expect(api.listCards({ project: "ppn" })[0].answer).toMatchObject({ by: "arcadia" });
  });
});
