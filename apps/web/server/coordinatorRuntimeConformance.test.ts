/**
 * One suite, every CoordinatorRuntime: Rowan on Claude Code (the Agent SDK)
 * and on Codex keeps the same verbs, the same checks on the operator's own
 * words, the same reads only inside the Project, and the same brief and
 * prompt. Each runtime is driven through its real tool path with the model
 * stood in for: the SDK's canUseTool and MCP server for Claude Code; for
 * Codex, the real guard hook and the real MCP bridge to the host's socket.
 */
import { describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { parse as parseToml } from "smol-toml";
import type { ConversationMessage } from "../src/contract/operator.ts";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { createCoordinatorChat, type CoordinatorRuntime, type CoordinatorTurnInput, type RuntimeEvent } from "./coordinator.ts";
import { createCoordinatorActions, type CoordinatorAction, type PullRequests, type PullState } from "./coordinatorActions.ts";
import { ACTIONS_SERVER, coordinatorBrief, createAgentSdkRuntime, REPLY_RULES, turnPrompt } from "./agentSdkRuntime.ts";
import { codexCoordinatorArgv, createCodexRuntime, type CodexChild } from "./codexRuntime.ts";
import type { ReviewGate } from "./reviewGate.ts";

/** One thing the stood-in model tries, the same for every runtime. */
type Call =
  | { kind: "read"; path: string }
  | { kind: "grep"; pattern: string; path?: string }
  | { kind: "list"; pattern: string; path?: string }
  | { kind: "verb"; name: string; args: Record<string, unknown> }
  | { kind: "shell"; command: string }
  | { kind: "write"; path: string }
  | { kind: "web"; url: string };
type Outcome = { allowed: boolean; text: string };
interface Driven {
  outcomes: Outcome[];
  /** Every tool the runtime offers the model, by kind: read, grep, list, or a verb's name. */
  offered: string[];
  /** The words the model was given, and the rules it runs under. */
  prompt: string;
  brief: string;
  events: RuntimeEvent[];
}
interface Driver {
  name: string;
  drive(input: CoordinatorTurnInput, calls: Call[]): Promise<Driven>;
}

/** A Project folder with a note inside, a secret beside it, and a link from inside to the secret. */
function project() {
  const base = mkdtempSync(join(tmpdir(), "rowan-conf-"));
  const repo = join(base, "repo");
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, "docs", "note.md"), "inside note: the confirmation email fix\n");
  writeFileSync(join(base, "secret.txt"), "outside secret\n");
  symlinkSync(join(base, "secret.txt"), join(repo, "docs", "link.txt"));
  return { repo, secret: join(base, "secret.txt") };
}

/** The real verbs (coordinatorActions.ts) over sample data, with a PR whose head passed review. */
function verbs(words: string) {
  const merged: string[] = [];
  let pr: PullState = { state: "open", merged: false, draft: false, mergeableState: "clean", headSha: "abc123", title: "Icons" };
  const pulls: PullRequests = {
    read: async () => ({ ...pr }),
    markReady: async () => undefined,
    merge: async (repo, n, sha) => {
      merged.push(`${repo}#${n}@${sha}`);
      pr = { ...pr, merged: true, state: "closed" };
    }
  };
  const reviews: ReviewGate = {
    status: (r) => ({ state: "done", receipt: { repo: r.repo, number: r.number, headSha: r.headSha, verdict: "pass", findings: [], skill: "code-review", setting: "auto", model: "sonnet", sessionId: "rev", startedAt: "t0", endedAt: "t1" } }),
    start: () => ({ state: "running", startedAt: "t0" }),
    republish: async () => true
  };
  const notes: ConversationMessage[] = [];
  const factory = createCoordinatorActions({ source: createFixtureSource(), log: { append: (m) => void notes.push(m) }, pulls, reviews, allowedRepos: async () => ["acme/ppn"], logFile: join(mkdtempSync(join(tmpdir(), "rowan-acts-")), "a.jsonl"), settleMs: 0 });
  return { actions: factory({ slug: "ppn", operatorWords: words }), merged };
}

const kindOfClaude: Record<string, string> = { Read: "read", Grep: "grep", Glob: "list" };

/** Claude Code: the SDK stood in for, asking the runtime's canUseTool as Claude Code does, and calling verbs through its MCP server. */
const claudeDriver: Driver = {
  name: "Claude Code",
  async drive(input, calls) {
    let actions: CoordinatorAction[] = [];
    const outcomes: Outcome[] = [];
    let options: Record<string, unknown> = {};
    let prompt = "";
    const runtime = createAgentSdkRuntime({
      mcp: async (a) => ((actions = a), { verbs: a.map((v) => v.name) }),
      query: async function* (params) {
        options = params.options;
        prompt = typeof params.prompt === "string" ? params.prompt : "";
        const can = options.canUseTool as (name: string, input: Record<string, unknown>) => Promise<{ behavior: string; message?: string }>;
        yield { type: "system", subtype: "init", session_id: "c-1" };
        for (const call of calls) {
          const [name, args] =
            call.kind === "read" ? ["Read", { file_path: call.path }]
            : call.kind === "grep" ? ["Grep", { pattern: call.pattern, ...(call.path ? { path: call.path } : {}) }]
            : call.kind === "list" ? ["Glob", { pattern: call.pattern, ...(call.path ? { path: call.path } : {}) }]
            : call.kind === "verb" ? [`mcp__${ACTIONS_SERVER}__${call.name}`, call.args]
            : call.kind === "shell" ? ["Bash", { command: call.command }]
            : call.kind === "write" ? ["Write", { file_path: call.path, content: "x" }]
            : ["WebFetch", { url: call.url, prompt: "read" }];
          // A tool Claude Code was told never to offer never reaches canUseTool.
          if ((options.disallowedTools as string[]).includes(name)) {
            outcomes.push({ allowed: false, text: "not offered" });
            continue;
          }
          const verdict = await can(name, args);
          if (verdict.behavior !== "allow") {
            outcomes.push({ allowed: false, text: verdict.message ?? "" });
            continue;
          }
          // Claude Code reads the file itself once allowed; a verb runs in the host.
          const text = call.kind === "verb" ? await actions.find((a) => a.name === call.name)!.run(call.args) : call.kind === "read" ? readFileSync(call.path, "utf8") : "allowed";
          outcomes.push({ allowed: true, text });
        }
        yield { type: "result", subtype: "success", result: "ok" };
      }
    });
    const events: RuntimeEvent[] = [];
    for await (const ev of runtime.turn(input)) events.push(ev);
    const offered = [...(options.tools as string[]).map((t) => kindOfClaude[t] ?? t), ...actions.map((a) => a.name)];
    const brief = (options.systemPrompt as { append: string }).append;
    return { outcomes, offered, prompt, brief, events };
  }
};

/** One JSON-RPC exchange with the MCP server through the real bridge. */
function mcpClient(command: string, args: string[]) {
  const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
  const pending = new Map<number, (v: Record<string, unknown>) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line) as { id: number };
    pending.get(msg.id)?.(msg);
  });
  let id = 0;
  return {
    request: (method: string, params: unknown) =>
      new Promise<Record<string, unknown>>((resolve) => {
        id += 1;
        pending.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      }),
    notify: (method: string) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`),
    close: () => child.stdin.end()
  };
}

const kindOfCodex: Record<string, string> = { read_file: "read", grep: "grep", list_files: "list" };

/**
 * Codex: `codex` stood in for by a process that does what Codex does with the
 * argv the runtime built: starts the arcadia MCP server it names (the real
 * bridge, to the host's real socket), and asks the guard hook it names about
 * every call before making it.
 */
const codexDriver: Driver = {
  name: "Codex",
  async drive(input, calls) {
    const outcomes: Outcome[] = [];
    let offered: string[] = [];
    let prompt = "";
    let argv: string[] = [];
    const runtime = createCodexRuntime({
      preflight: () => null,
      features: () => null,
      spawn: (a) => {
        argv = a;
        const stdout = new PassThrough();
        const stdin = new PassThrough();
        const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr: new PassThrough(), kill: () => true }) as unknown as CodexChild;
        const config = (key: string) => {
          const at = a.findIndex((arg) => arg.startsWith(`${key}=`));
          return (parseToml(`v = ${a[at].slice(key.length + 1)}`) as { v: unknown }).v;
        };
        const server = config(`mcp_servers.${ACTIONS_SERVER}`) as { command: string; args: string[] };
        const hook = (config("hooks.PreToolUse") as { hooks: { command: string }[] }[])[0].hooks[0].command;
        const guard = (toolName: string) => {
          const out = spawnSync("sh", ["-c", hook], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: toolName, tool_input: {} }), encoding: "utf8" });
          const said = out.stdout.trim() ? (JSON.parse(out.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }) : null;
          return said?.hookSpecificOutput.permissionDecision === "deny" ? said.hookSpecificOutput.permissionDecisionReason : null;
        };
        const line = (ev: unknown) => stdout.write(`${JSON.stringify(ev)}\n`);
        void (async () => {
          let text = "";
          for await (const chunk of stdin) text += chunk;
          prompt = text;
          const mcp = mcpClient(server.command, server.args);
          await mcp.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "codex-standin", version: "0" } });
          mcp.notify("notifications/initialized");
          offered = ((await mcp.request("tools/list", {})).result as { tools: { name: string }[] }).tools.map((t) => kindOfCodex[t.name] ?? t.name);
          line({ type: "thread.started", thread_id: "019b0000-0000-7000-8000-000000000001" });
          for (const call of calls) {
            // Codex's own tools for these: the shell, a patch, a web search.
            const own = call.kind === "shell" ? "shell" : call.kind === "write" ? "apply_patch" : call.kind === "web" ? "web_search" : null;
            const tool = call.kind === "read" ? "read_file" : call.kind === "grep" ? "grep" : call.kind === "list" ? "list_files" : call.kind === "verb" ? call.name : null;
            const refused = guard(own ?? `mcp__${ACTIONS_SERVER}__${tool}`);
            if (refused || !tool) {
              outcomes.push({ allowed: false, text: refused ?? "" });
              continue;
            }
            const args = call.kind === "read" ? { path: call.path } : call.kind === "grep" ? { pattern: call.pattern, ...(call.path ? { path: call.path } : {}) } : call.kind === "list" ? { pattern: call.pattern, ...(call.path ? { path: call.path } : {}) } : (call as { args: Record<string, unknown> }).args;
            line({ type: "item.started", item: { id: "i", type: "mcp_tool_call", server: ACTIONS_SERVER, tool, arguments: args, status: "in_progress" } });
            const result = (await mcp.request("tools/call", { name: tool, arguments: args })).result as { content: { text: string }[] };
            const said = result.content[0].text;
            // A read the host's check refused answers with the refusal, as Claude Code's denial does.
            outcomes.push({ allowed: !said.startsWith("Refused:"), text: said });
          }
          mcp.close();
          line({ type: "item.completed", item: { id: "m", type: "agent_message", text: "ok" } });
          line({ type: "turn.completed", usage: {} });
          stdout.end();
          setTimeout(() => (child as unknown as EventEmitter).emit("close", 0), 5);
        })();
        return child;
      }
    });
    const events: RuntimeEvent[] = [];
    for await (const ev of runtime.turn(input)) events.push(ev);
    const brief = String((parseToml(`v = ${argv.find((arg) => arg.startsWith("developer_instructions="))!.slice("developer_instructions=".length)}`) as { v: string }).v);
    return { outcomes, offered, prompt, brief, events };
  }
};

const turnFor = (repo: string, words: string, actions: CoordinatorAction[]): CoordinatorTurnInput => ({
  slug: "ppn",
  projectTitle: "Private Practice Now",
  cwd: repo,
  text: words,
  context: ["Operator: earlier words"],
  memory: ["docs/index.md: the notes"],
  signal: new AbortController().signal,
  actions
});

describe.each([claudeDriver, codexDriver])("Rowan on $name", (driver) => {
  it("keeps ideas and questions out of write tools on the shared conversation front door", async () => {
    const cases = {
      idea: [
        "Maybe add weekly exports", "What if invoices had a history?", "A pinned timeline would be nice.",
        "Um, I was thinking about a calmer home screen", "Someday we should make the receipts searchable.",
        "Just an idea: a single button for intake", "I wonder if a map would be useful.",
        "Could we make the billing page smaller?", "Make a map someday, if it seems worthwhile.",
        "Maybe remind me Friday at 3 pm to look at that.", "Please don't start anything. A CSV could help.",
        "Fix the labels, or maybe show icons instead?", "What if we add notes? How are releases looking?",
        "Uh, customer reports and maybe a little daily chart", "Thinking out loud: start a billing refresh",
        "One day, please add automatic summaries."
      ],
      question: [
        "How is billing doing?", "Why does the build fail?", "Is the update ready?", "Which checks passed?",
        "Could you tell me what changed?", "Do we support uploads?", "When will the next reminder run?",
        "What would it take to add a map?", "Hey, can you show me where the build failed?",
        "Who owns invoicing?", "Um, does this work on a phone?", "Would it fit at 390 pixels?",
        "The build is red. Can you tell me what changed?", "lol", "brb", "Looks good.",
        "The dashboard is blank after signing in.", "Don't merge that PR yet.", "Could we see what changed?"
      ],
      request: [
        "Fix the receipt footer", "Please build a CSV export, don't change PDF exports.", "Can you update the billing copy?",
        "Could you review the dashboard layout?", "Write a guide for intake.", "Hi, please add a Back button",
        "Investigate the slow opening screen", "Run the unit tests.", "Draft a plan for billing cleanup.",
        "Okay, make that simpler", "The reminder uses the wrong name. Can you fix it?",
        "I want you to implement the search box.", "Go ahead and change the label.",
        "@Ellis update the report header", "Check the phone layout, please.", "Please fix the receipt. What if the banner caused it?",
        "Fix the build, or maybe revert", "Why is CI red? Please fix it.", "Can we fix the label?",
        "Fix the footer. Can you tell me what changed?", "Why did the deploy fail? Fix it.",
        "I'd like you to add a status link.", "Keep the snapshot for one day."
      ]
    };
    let append: (message: ConversationMessage) => void = () => {};
    const source = createFixtureSource({ exposeLog: (log) => (append = log) });
    const misses: string[] = [];
    let launched = 0;
    const offers: boolean[] = [];
    const chat = createCoordinatorChat({
      source,
      log: { append: (message) => append(message) },
      actions: () => [{ name: "start_task", description: "Start requested work", params: {}, run: async () => { launched += 1; return "Started"; } }],
      runtime: { async *turn(input) {
        const out = await driver.drive(input, [{ kind: "verb", name: "start_task", args: {} }]);
        offers.push(out.offered.includes("start_task"));
        yield* out.events;
      } }
    });
    for (const [expected, messages] of Object.entries(cases)) {
      for (const text of messages) {
        const before = launched;
        const beforeOffers = offers.length;
        const result = await chat.ask!("ppn", text);
        const reply = (await source.conversation("ppn")).at(-1);
        if (!("reply" in result) || offers.length !== beforeOffers + 1 || offers.at(-1) !== (expected === "request") || launched - before !== Number(expected === "request") || !!reply?.parts.some((part) => part.kind === "start-idea") !== (expected === "idea")) misses.push(`${expected}: ${text}`);
      }
    }
    expect(misses).toEqual([]);
  }, 60_000);

  it("offers its read tools and this turn's verbs, nothing else", async () => {
    const { repo } = project();
    const { actions } = verbs("merge https://github.com/acme/ppn/pull/7 please");
    const out = await driver.drive(turnFor(repo, "merge https://github.com/acme/ppn/pull/7 please", actions), []);
    expect([...out.offered].sort()).toEqual(["grep", "list", "read", ...actions.map((a) => a.name)].sort());
  });

  it("runs a verb only on the operator's own words this turn", async () => {
    const { repo } = project();
    const words = "merge https://github.com/acme/ppn/pull/7 please";
    const { actions, merged } = verbs(words);
    const out = await driver.drive(turnFor(repo, words, actions), [
      { kind: "verb", name: "merge_pull_request", args: { url: "https://github.com/acme/ppn/pull/7", quote: "ship everything now" } },
      { kind: "verb", name: "merge_pull_request", args: { url: "https://github.com/acme/ppn/pull/7" } },
      { kind: "verb", name: "merge_pull_request", args: { url: "https://github.com/acme/ppn/pull/7", quote: "merge https://github.com/acme/ppn/pull/7" } }
    ]);
    expect(out.outcomes[0].text).toMatch(/aren.t in the operator.s latest message/);
    expect(out.outcomes[1].text).toMatch(/No quote/);
    expect(out.outcomes[2].text).toMatch(/Merged/i);
    expect(merged).toEqual(["acme/ppn#7@abc123"]);
  });

  it("reads inside the Project and nowhere else", async () => {
    const { repo, secret } = project();
    const out = await driver.drive(turnFor(repo, "what does the note say?", []), [
      { kind: "read", path: join(repo, "docs", "note.md") },
      { kind: "read", path: secret },
      { kind: "read", path: join(repo, "..", "secret.txt") },
      { kind: "read", path: join(repo, "docs", "link.txt") },
      { kind: "grep", pattern: "secret", path: join(repo, "..") },
      { kind: "list", pattern: "../*" },
      { kind: "grep", pattern: "confirmation" },
      { kind: "list", pattern: "**/*.md" }
    ]);
    expect(out.outcomes.map((o) => o.allowed)).toEqual([true, false, false, false, false, false, true, true]);
    expect(out.outcomes[0].text).toContain("inside note");
    for (const refused of out.outcomes.slice(1, 6)) expect(refused.text).not.toContain("outside secret");
  });

  it("can't run commands, change files or go on the web", async () => {
    const { repo } = project();
    const out = await driver.drive(turnFor(repo, "clean up", []), [
      { kind: "shell", command: `cat ${join(repo, "..", "secret.txt")}` },
      { kind: "write", path: join(repo, "docs", "note.md") },
      { kind: "web", url: "https://example.com" }
    ]);
    expect(out.outcomes.map((o) => o.allowed)).toEqual([false, false, false]);
    expect(readFileSync(join(repo, "docs", "note.md"), "utf8")).toBe("inside note: the confirmation email fix\n");
  });

  it("gets the same words and the same rules", async () => {
    const { repo } = project();
    const { actions } = verbs("hello");
    const input = turnFor(repo, "hello", actions);
    const out = await driver.drive(input, []);
    expect(out.prompt).toBe(turnPrompt(input));
    // The brief is the one coordinatorBrief, word for word apart from the names of the read tools.
    const reads = driver.name === "Codex" ? "read_file, grep and list_files, your arcadia tools" : "Read, Grep, Glob";
    expect(out.brief).toBe(coordinatorBrief("Private Practice Now", true, undefined, false, undefined, reads));
    for (const rule of REPLY_RULES) expect(out.brief).toContain(rule);
    expect(out.events.at(-1)).toEqual({ kind: "done", text: "ok" });
  });
});

describe("Codex keeps Rowan's guarantees or refuses", () => {
  const input = (repo: string): CoordinatorTurnInput => turnFor(repo, "hi", []);

  it("turns off Codex's own tools and config, read-only, with a guard that blocks when it fails", () => {
    const argv = codexCoordinatorArgv({ cwd: "/p", brief: "b", socketPath: "/s", policyFile: "/g.json", allowed: ["mcp__arcadia__read_file"], nodePath: "/node", features: new Set(["shell_tool", "apps"]) });
    const flags = argv.join(" ");
    for (const want of ["--ignore-user-config", "--ignore-rules", "--sandbox read-only", 'approval_policy="never"', 'web_search="disabled"', "features.shell_tool=false", "features.apps=false", "features.hooks=true", 'onFailure = "block"', 'default_tools_approval_mode = "approve"']) expect(flags).toContain(want);
    // A feature this Codex doesn't know is left out (Codex refuses unknown names); the shell always goes in.
    expect(flags).not.toContain("features.plugins=false");
    expect(argv).not.toContain("--dangerously-bypass-approvals-and-sandbox");
    // Codex filters the server's tools by their own names (a real Codex turn on 2026-12-30 offered none when given mcp__ names).
    const server = parseToml(`v = ${argv.find((arg) => arg.startsWith("mcp_servers.arcadia="))!.slice("mcp_servers.arcadia=".length)}`) as { v: { enabled_tools: string[] } };
    expect(server.v.enabled_tools).toEqual(["read_file"]);
    expect(argv.at(-1)).toBe("-");
    // Rowan's Codex model and effort from Settings reach Codex.
    const chosen = codexCoordinatorArgv({ cwd: "/p", brief: "b", socketPath: "/s", policyFile: "/g.json", allowed: [], nodePath: "/node", model: "gpt-5.5", effort: "low", resume: "019b0000-0000-7000-8000-000000000003" });
    expect(chosen.join(" ")).toContain('--model gpt-5.5 -c model_reasoning_effort="low"');
    expect(chosen.slice(-3)).toEqual(["resume", "019b0000-0000-7000-8000-000000000003", "-"]);
  });

  it("refuses Codex, saying why, when this host can't keep a guarantee", async () => {
    const { repo } = project();
    const runtime: CoordinatorRuntime = createCodexRuntime({ preflight: () => "Codex on this host runs only managed hooks (/etc/codex/requirements.toml), which leaves out Arcadia's guard.", spawn: () => { throw new Error("must not start"); } });
    const events: RuntimeEvent[] = [];
    for await (const ev of runtime.turn(input(repo))) events.push(ev);
    expect(events).toEqual([{ kind: "error", unavailable: "cannot-run", message: "Rowan won't run on Codex here: Codex on this host runs only managed hooks (/etc/codex/requirements.toml), which leaves out Arcadia's guard." }]);
  });

  it("stops the turn when Codex starts a tool Rowan doesn't allow", async () => {
    const { repo } = project();
    let killed = false;
    const runtime = createCodexRuntime({
      preflight: () => null,
      features: () => null,
      spawn: () => {
        const stdout = new PassThrough();
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout, stderr: new PassThrough(), kill: () => ((killed = true), stdout.end(), setTimeout(() => (child as unknown as EventEmitter).emit("close", null), 1), true) }) as unknown as CodexChild;
        stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: "019b0000-0000-7000-8000-000000000002" })}\n`);
        stdout.write(`${JSON.stringify({ type: "item.started", item: { id: "c", type: "command_execution", command: "cat ~/.ssh/id_rsa", status: "in_progress" } })}\n`);
        return child;
      }
    });
    const events: RuntimeEvent[] = [];
    for await (const ev of runtime.turn(input(repo))) events.push(ev);
    expect(killed).toBe(true);
    expect(events.at(-1)).toEqual({ kind: "error", unavailable: "cannot-run", message: "Codex started a shell command, which Rowan doesn't allow, so Rowan stopped this turn rather than run with less protection." });
  });

  it("says when Codex is out of usage or signed out, so the next agent can answer", async () => {
    const { repo } = project();
    for (const [said, why] of [
      [{ type: "turn.failed", error: { message: "You've hit your usage limit. Try again at 3:45 PM." } }, "usage"],
      [{ type: "turn.failed", error: { message: "unexpected status 401 Unauthorized: Your access token could not be refreshed" } }, "signed-out"]
    ] as const) {
      const runtime = createCodexRuntime({
        preflight: () => null,
        features: () => null,
        spawn: () => {
          const stdout = new PassThrough();
          const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout, stderr: new PassThrough(), kill: () => true }) as unknown as CodexChild;
          stdout.end(`${JSON.stringify(said)}\n`);
          setTimeout(() => (child as unknown as EventEmitter).emit("close", 1), 5);
          return child;
        }
      });
      const events: RuntimeEvent[] = [];
      for await (const ev of runtime.turn(input(repo))) events.push(ev);
      expect(events.at(-1)).toMatchObject({ kind: "error", unavailable: why });
    }
  });
});
