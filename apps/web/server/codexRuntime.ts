/**
 * The coordinator runtime on Codex (`codex exec --json`), the second
 * implementation of CoordinatorRuntime beside the Claude Agent SDK's.
 *
 * Rowan keeps the same guarantees here, kept another way, because Codex reads
 * with shell commands Arcadia can't hold inside a folder:
 *
 *   - Codex gets no tools of its own. The shell, web search, apps, plugins,
 *     images, browser, computer use and sub-agents are turned off, the
 *     operator's own Codex config (its MCP servers and hooks) isn't loaded,
 *     and the sandbox is read-only with approvals off.
 *   - Its only tools are on one MCP server, "arcadia", served by this host
 *     over a private socket for the length of the turn: the read tools
 *     (coordinatorReads.ts, behind the same canReadInside check Claude Code's
 *     reads use) and the turn's operator verbs, the same CoordinatorAction
 *     objects, each checking the operator's words itself.
 *   - A PreToolUse hook (codexGuardHook.mjs) refuses every call that isn't one
 *     of those, and blocks when it fails.
 *   - If Codex starts anything else anyway (a shell command, a file change, a
 *     web search, another server's tool), the turn is stopped and Rowan says
 *     it won't run on Codex, rather than run with less protection.
 *
 * Preflight refuses Codex when a guarantee can't be kept on this host: Codex
 * missing or too old for blocking hooks, no --ignore-user-config, or a
 * managed policy that runs only managed hooks.
 */
import { spawn as spawnChild, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { CoordinatorRuntime, CoordinatorTurnInput, RuntimeEvent } from "./coordinator.ts";
import type { CoordinatorAction } from "./coordinatorActions.ts";
import { ACTIONS_SERVER, turnBrief, turnPrompt } from "./agentSdkRuntime.ts";
import { coordinatorReads, READ_TOOLS } from "./coordinatorReads.ts";
import { unavailableOf } from "./coordinatorAgents.ts";
import { codexHarness, inlineToml } from "../../../src/loop/harness/codex.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const BRIDGE_SCRIPT = join(HERE, "codexMcpBridge.mjs");
export const GUARD_SCRIPT = join(HERE, "codexGuardHook.mjs");

/** Codex's own tools, all off for Rowan (`-c features.<name>=false`). Codex refuses a name it doesn't know, so only the ones it lists are passed. */
export const CODEX_FEATURES_OFF = ["shell_tool", "unified_exec", "apps", "plugins", "browser_use", "browser_use_external", "in_app_browser", "computer_use", "image_generation", "multi_agent", "multi_agent_v2", "goals", "memories", "code_mode", "code_mode_only", "view_image_tool"];
/** Items in `codex exec --json` output that mean Codex used a tool Rowan doesn't allow. */
const FORBIDDEN_ITEMS: Record<string, string> = { command_execution: "a shell command", file_change: "a file change", web_search: "a web search" };

/** How a read tool and a verb are named in the room's tool events: the same names Claude Code's turns use. */
export function toolEventName(tool: string): string {
  return (READ_TOOLS as Record<string, string>)[tool] ?? `mcp__${ACTIONS_SERVER}__${tool}`;
}

/** The child process as the runtime uses it; tests stand in for it. */
export interface CodexChild {
  stdin: Writable | null;
  stdout: Readable | null;
  stderr: Readable | null;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: "close", fn: (code: number | null) => void): unknown;
  on(event: "error", fn: (error: Error) => void): unknown;
}
export type CodexSpawn = (argv: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => CodexChild;

export interface CodexRuntimeOptions {
  /** Rowan's model and effort on Codex from Settings (rowanChoice(store, "codex")), read every turn. */
  choice?: () => { model: string | null; effort: string | null };
  env?: NodeJS.ProcessEnv;
  /** Why Codex can't keep Rowan's guarantees here, or null; default checks this host (codexCoordinatorProblem). */
  preflight?: (env: NodeJS.ProcessEnv) => string | null;
  /** The feature names this Codex knows; default asks it (codexFeatureNames). */
  features?: (env: NodeJS.ProcessEnv) => Set<string> | null;
  /** For tests: stands in for starting `codex`. */
  spawn?: CodexSpawn;
  /** The node that runs the bridge and the guard hook. */
  nodePath?: string;
}

const problems = new Map<string, string | null>();
const featureLists = new Map<string, Set<string> | null>();

/** The feature names this Codex knows (`codex features list`), or null when it won't say. Remembered per PATH. */
export function codexFeatureNames(env: NodeJS.ProcessEnv): Set<string> | null {
  const key = env.PATH ?? "";
  if (featureLists.has(key)) return featureLists.get(key)!;
  const out = spawnSync("codex", ["features", "list"], { encoding: "utf8", env, timeout: 15_000 });
  const names = out.status === 0 ? new Set(out.stdout.split("\n").map((line) => /^([a-z0-9_]+)\s+\S/.exec(line)?.[1]).filter((name): name is string => !!name)) : null;
  if (names?.size) featureLists.set(key, names);
  return names?.size ? names : null;
}

/** Why Rowan can't run on Codex on this host with every guarantee, or null. A pass is remembered per PATH. */
export function codexCoordinatorProblem(env: NodeJS.ProcessEnv): string | null {
  const key = env.PATH ?? "";
  if (problems.has(key)) return problems.get(key)!;
  // Installed, new enough that a failed hook blocks, and no managed policy that drops Arcadia's hook.
  const harness = codexHarness.preflight(env);
  let problem: string | null = harness ? harness.replace(/worker guard/g, "guard").replace(/Codex workers can't run here/, "Rowan can't run on Codex here") : null;
  if (!problem && !codexFeatureNames(env)?.has("shell_tool")) problem = "This Codex can't say whether its shell can be turned off (no shell_tool feature), so Rowan's reads couldn't be held inside the Project. Update Codex, then try again.";
  if (!problem) {
    const help = spawnSync("codex", ["exec", "--help"], { encoding: "utf8", env, timeout: 15_000 });
    if (!`${help.stdout}${help.stderr}`.includes("--ignore-user-config")) problem = "This Codex can't leave out the operator's own Codex config (no --ignore-user-config), so its MCP servers and hooks would reach Rowan. Update Codex, then try again.";
  }
  if (problem === null) problems.set(key, null);
  return problem;
}

/** The argv for one Rowan turn on Codex. Every guarantee in the header is in here; tests read it. */
export function codexCoordinatorArgv(p: { cwd: string; brief: string; socketPath: string; policyFile: string; allowed: string[]; nodePath: string; features?: Set<string> | null; model?: string | null; effort?: string | null; resume?: string; images?: string[] }): string[] {
  const q = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
  const hook = [{ matcher: "*", hooks: [{ type: "command", command: [q(p.nodePath), q(GUARD_SCRIPT), q(p.policyFile)].join(" "), timeout: 30, onFailure: "block" }] }];
  // enabled_tools takes the server's own tool names; the guard's allow list takes Codex's mcp__arcadia__ names.
  const server = { command: p.nodePath, args: [BRIDGE_SCRIPT, p.socketPath], enabled_tools: p.allowed.map((name) => name.replace(`mcp__${ACTIONS_SERVER}__`, "")), default_tools_approval_mode: "approve", required: true, startup_timeout_sec: 20, tool_timeout_sec: 600 };
  return [
    "codex",
    "exec",
    "--json",
    "--ignore-user-config",
    "--ignore-rules",
    "--sandbox",
    "read-only",
    "--cd",
    p.cwd,
    "-c",
    'approval_policy="never"',
    "-c",
    'web_search="disabled"',
    // shell_tool always: preflight refuses a Codex that doesn't know it.
    ...CODEX_FEATURES_OFF.filter((name) => name === "shell_tool" || !p.features || p.features.has(name)).flatMap((name) => ["-c", `features.${name}=false`]),
    "-c",
    "features.hooks=true",
    "-c",
    `hooks.PreToolUse=${inlineToml(hook)}`,
    "-c",
    `mcp_servers.${ACTIONS_SERVER}=${inlineToml(server)}`,
    "-c",
    `developer_instructions=${inlineToml(p.brief)}`,
    ...(p.model ? ["--model", p.model] : []),
    ...(p.effort ? ["-c", `model_reasoning_effort=${inlineToml(p.effort)}`] : []),
    ...(p.images ?? []).map((file) => `--image=${file}`),
    "--dangerously-bypass-hook-trust",
    ...(p.resume ? ["resume", p.resume] : []),
    "-"
  ];
}

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { name?: unknown; arguments?: unknown; protocolVersion?: unknown };
}

/** The JSON schema of a verb's plain params, as MCP's tools/list gives it. */
function inputSchema(action: CoordinatorAction): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, spec] of Object.entries(action.params)) {
    properties[key] = spec.type === "boolean" ? { type: "boolean", description: spec.description } : { type: "string", maxLength: 4000, description: spec.description };
    if (!spec.optional) required.push(key);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

/**
 * One MCP request answered from this turn's tools, or null for a notification.
 * Only the listed tools exist; arguments are passed through as given, and a
 * verb's own checks (the operator's words) decide.
 */
export async function answerRpc(tools: CoordinatorAction[], msg: RpcMessage, onCall?: (name: string) => void): Promise<Record<string, unknown> | null> {
  if (msg.id === undefined || msg.id === null) return null;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      return reply({ protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: ACTIONS_SERVER, version: "1.0.0" } });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool) })) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === msg.params?.name);
      if (!tool) return reply({ content: [{ type: "text", text: `There is no tool ${String(msg.params?.name)} here.` }], isError: true });
      const args = msg.params?.arguments && typeof msg.params.arguments === "object" ? (msg.params.arguments as Record<string, unknown>) : {};
      onCall?.(tool.name);
      try {
        return reply({ content: [{ type: "text", text: await tool.run(args) }] });
      } catch (error) {
        return reply({ content: [{ type: "text", text: `It failed: ${error instanceof Error ? error.message : String(error)}` }], isError: true });
      }
    }
    default:
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Unknown method ${String(msg.method)}` } };
  }
}

/** Serves this turn's tools as MCP (newline-delimited JSON-RPC) on a private socket; the bridge connects Codex to it. */
export async function serveTools(tools: CoordinatorAction[], socketPath: string, onCall?: (name: string) => void): Promise<{ close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    const lines = createInterface({ input: socket });
    lines.on("line", (line) => {
      if (!line.trim()) return;
      let msg: RpcMessage;
      try {
        msg = JSON.parse(line) as RpcMessage;
      } catch {
        socket.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
        return;
      }
      void answerRpc(tools, msg, onCall).then((out) => {
        if (out && !socket.destroyed) socket.write(`${JSON.stringify(out)}\n`);
      });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => resolve());
  });
  return {
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      })
  };
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

const defaultSpawn: CodexSpawn = (argv, opts) => spawnChild(argv[0], argv.slice(1), { cwd: opts.cwd, env: opts.env, stdio: ["pipe", "pipe", "pipe"] });

export function createCodexRuntime(opts: CodexRuntimeOptions = {}): CoordinatorRuntime {
  return {
    async *turn(input: CoordinatorTurnInput): AsyncGenerator<RuntimeEvent> {
      const env = opts.env ?? process.env;
      const problem = (opts.preflight ?? codexCoordinatorProblem)(env);
      if (problem) {
        yield { kind: "error", message: `Rowan won't run on Codex here: ${problem}`, unavailable: "cannot-run" };
        return;
      }
      let picked: { model: string | null; effort: string | null } = { model: null, effort: null };
      try {
        picked = opts.choice?.() ?? picked;
      } catch {
        // An unreadable setting leaves Codex on its own model and effort.
      }
      // A short folder name: a Unix socket's path has to stay under about a hundred bytes.
      const dir = mkdtempSync(join(tmpdir(), "rowan-codex-"));
      const tools = [...coordinatorReads(input.cwd), ...(input.actions ?? [])];
      const allowed = tools.map((tool) => `mcp__${ACTIONS_SERVER}__${tool.name}`);
      const policyFile = join(dir, "guard.json");
      writeFileSync(policyFile, `${JSON.stringify({ allow: allowed, seenFile: join(dir, "guard-seen") })}\n`, "utf8");
      const images = (input.pictures ?? []).map((picture, i) => {
        const file = join(dir, `picture-${i + 1}.${EXT[picture.type] ?? "png"}`);
        writeFileSync(file, Buffer.from(picture.data, "base64"));
        return file;
      });
      const socketPath = join(dir, "s");
      let served: { close(): Promise<void> } | null = null;
      let child: CodexChild | null = null;
      const onAbort = () => child?.kill("SIGTERM");
      input.signal.addEventListener("abort", onAbort, { once: true });
      try {
        try {
          served = await serveTools(tools, socketPath);
        } catch (error) {
          yield { kind: "error", message: `Rowan's tools couldn't be served to Codex: ${error instanceof Error ? error.message : String(error)}` };
          return;
        }
        const argv = codexCoordinatorArgv({ cwd: input.cwd, brief: turnBrief(input, "read_file, grep and list_files, your arcadia tools"), socketPath, policyFile, allowed, nodePath: opts.nodePath ?? process.execPath, features: (opts.features ?? codexFeatureNames)(env), model: picked.model, effort: picked.effort, resume: input.resume, images });
        try {
          child = (opts.spawn ?? defaultSpawn)(argv, { cwd: input.cwd, env });
        } catch (error) {
          yield { kind: "error", message: `Codex didn't start: ${error instanceof Error ? error.message : String(error)}`, unavailable: "cannot-run" };
          return;
        }
        const started = child;
        const closed = new Promise<number | null>((resolve) => {
          started.on("close", (code) => resolve(code));
          started.on("error", () => resolve(-1));
        });
        let stderr = "";
        started.stderr?.on("data", (chunk: Buffer) => (stderr = `${stderr}${chunk.toString("utf8")}`.slice(-4000)));
        started.stdin?.on("error", () => undefined);
        started.stdin?.end(turnPrompt(input));
        let text = "";
        let finished = false;
        let failure: string | null = null;
        let lastError: string | null = null;
        let violation: string | null = null;
        if (started.stdout) {
          for await (const line of createInterface({ input: started.stdout })) {
            if (input.signal.aborted) break;
            if (!line.startsWith("{")) continue;
            let ev: { type?: string; thread_id?: unknown; message?: unknown; error?: { message?: unknown }; item?: { type?: string; text?: unknown; server?: unknown; tool?: unknown; status?: unknown } };
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            const item = ev.item;
            if (ev.type === "thread.started" && typeof ev.thread_id === "string") yield { kind: "session", id: ev.thread_id };
            else if ((ev.type === "item.started" || ev.type === "item.completed") && item) {
              const forbidden = FORBIDDEN_ITEMS[item.type ?? ""] ?? (item.type === "mcp_tool_call" && item.server !== ACTIONS_SERVER ? `another MCP server's tool (${String(item.server)})` : null);
              if (forbidden && item.status !== "declined") {
                violation = `Codex started ${forbidden}, which Rowan doesn't allow, so Rowan stopped this turn rather than run with less protection.`;
                started.kill("SIGTERM");
                break;
              }
              if (ev.type === "item.started" && item.type === "mcp_tool_call" && typeof item.tool === "string") yield { kind: "tool", name: toolEventName(item.tool) };
              if (ev.type === "item.completed" && item.type === "agent_message" && typeof item.text === "string" && item.text) {
                const piece = text ? `\n\n${item.text}` : item.text;
                text += piece;
                yield { kind: "delta", text: piece };
              }
            } else if (ev.type === "turn.completed") finished = true;
            else if (ev.type === "turn.failed") failure = typeof ev.error?.message === "string" ? ev.error.message : "the turn failed";
            // A passing error (a reconnect) counts only if the turn never completes.
            else if (ev.type === "error" && typeof ev.message === "string") lastError = ev.message;
          }
        }
        const code = await closed;
        if (input.signal.aborted) return;
        if (violation) {
          yield { kind: "error", message: violation, unavailable: "cannot-run" };
          return;
        }
        if (!finished || failure) {
          const message = failure ?? lastError ?? (stderr.trim().split("\n").filter((l) => !/^WARNING:/.test(l)).slice(-3).join(" ").trim() || `codex exited with code ${code}`);
          const why = unavailableOf(`${message}\n${stderr}`);
          yield { kind: "error", message, ...(why ? { unavailable: why } : {}) };
          return;
        }
        yield { kind: "done", text };
      } finally {
        input.signal.removeEventListener("abort", onAbort);
        await served?.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  };
}
