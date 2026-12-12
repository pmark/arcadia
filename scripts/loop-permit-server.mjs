#!/usr/bin/env node
/**
 * The worker's permission prompt, as a tiny MCP server over stdio
 * (newline-delimited JSON-RPC). Claude Code in print mode calls its one tool,
 * `ask`, instead of showing a prompt it can't show (--permission-prompt-tool
 * mcp__arcadia__ask). The question is written to ARCADIA_PERMIT_DIR as
 * <id>.json; the loop raises a card and writes <id>.answer.json with the
 * operator's answer. No answer within ARCADIA_PERMIT_WAIT_MINUTES (default
 * 240) is a no. See src/loop/permit.ts for the file layout.
 *
 * No dependencies on purpose: it runs from the worker's worktree, which may be
 * any repository.
 */
import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const dir = process.env.ARCADIA_PERMIT_DIR;
const waitMinutes = Number.parseInt(process.env.ARCADIA_PERMIT_WAIT_MINUTES ?? "", 10) > 0 ? Number.parseInt(process.env.ARCADIA_PERMIT_WAIT_MINUTES, 10) : 240;
/** The run's own deadline (ISO), so a question never outlives the run backstop. */
const runDeadline = Date.parse(process.env.ARCADIA_PERMIT_DEADLINE ?? "");
const pollMs = Number.parseInt(process.env.ARCADIA_PERMIT_POLL_MS ?? "", 10) > 0 ? Number.parseInt(process.env.ARCADIA_PERMIT_POLL_MS, 10) : 2000;
/** "Allow for the rest of this run" answers, kept for this process (one worker run). */
const always = [];

const TOOL = {
  name: "ask",
  description: "Asks the operator, through Arcadia, whether the worker may make a tool call it is not already allowed to make.",
  inputSchema: {
    type: "object",
    properties: {
      tool_name: { type: "string" },
      input: { type: "object" },
      tool_use_id: { type: "string" }
    },
    required: ["tool_name", "input"]
  }
};

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

/**
 * Commands that run other commands, or reach GitHub and Git, are never
 * covered by "always": one yes to `gh issue view` must not cover `gh api ...merge`.
 */
export const NEVER_ALWAYS = new Set(["gh", "git", "bash", "sh", "zsh", "dash", "fish", "env", "xargs", "sudo", "doas", "su", "timeout", "nohup", "nice", "exec", "eval", "command", "builtin", "time", "watch", "node", "npx", "pnpm", "npm", "yarn", "bun", "deno", "python", "python3", "perl", "ruby", "php", "ssh", "scp", "rsync", "find", "awk", "make", "osascript", "open", "security", "launchctl", "curl", "wget", "tsx", "pip", "pip3", "uv", "uvx", "cargo", "go", "docker", "kubectl", "rm", "dd", "chmod", "chown", "kill", "pkill", "sed", "tar", "mv", "cp", "ln", "truncate", "install", "unzip", "tee", "git-lfs"]);
/** Shell syntax that chains, substitutes or redirects: such a command is never covered by "always". */
const SHELL_SYNTAX = /[;&|`$<>(){}\\\n\r*?!~'"]/;

/** What an "always" answer covers: a command's first two words, a web host, or web search; null when it can't be scoped safely. */
export function scopeOf(tool, input) {
  if (tool === "Bash") {
    const command = String(input?.command ?? "");
    if (SHELL_SYNTAX.test(command)) return null;
    const words = command.split(/[ \t]+/).filter(Boolean);
    if (words.length === 0 || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) return null;
    const first = words[0].split("/").pop();
    if (!first || NEVER_ALWAYS.has(first) || first !== words[0]) return null;
    return `Bash:${words.slice(0, 2).join(" ")}`;
  }
  if (tool === "WebFetch") {
    try {
      const url = new URL(String(input?.url ?? ""));
      return url.protocol === "https:" ? `WebFetch:${url.host}` : null;
    } catch {
      return null;
    }
  }
  if (tool === "WebSearch") return "WebSearch";
  return null;
}

function decision(behavior, input, message) {
  const body = behavior === "allow" ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message };
  return { content: [{ type: "text", text: JSON.stringify(body) }] };
}

function readAnswer(file) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && (value.behavior === "allow" || value.behavior === "deny") ? value : null;
  } catch {
    return null;
  }
}

/** Only the first answer counts: link() refuses to replace a file, so a late writer loses cleanly. */
function writeOnce(file, value) {
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value)}\n`, "utf8");
  try {
    linkSync(temp, file);
  } catch {
    // Someone answered first.
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Questions in flight, by JSON-RPC request id, so a cancelled call stops waiting and stops looking busy. */
const inFlight = new Map();

async function ask(args, requestId) {
  const tool = String(args?.tool_name ?? "");
  const input = args && typeof args.input === "object" && args.input !== null ? args.input : {};
  if (!dir) return decision("deny", input, "Arcadia couldn't ask the operator (no asks folder). Finish without this, or end with a needs-you outcome that explains what you need.");
  const scope = scopeOf(tool, input);
  if (scope && always.includes(scope)) return decision("allow", input);
  mkdirSync(dir, { recursive: true });
  const id = `ask_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
  const questionFile = path.join(dir, `${id}.json`);
  const answerFile = path.join(dir, `${id}.answer.json`);
  writeFileSync(questionFile, `${JSON.stringify({ id, tool, input, at: new Date().toISOString() })}\n`, "utf8");
  if (requestId !== undefined) inFlight.set(String(requestId), answerFile);
  const asked = Date.now();
  const deadline = Math.min(Date.now() + waitMinutes * 60_000, Number.isNaN(runDeadline) ? Infinity : runDeadline);
  let touched = Date.now();
  for (;;) {
    const answer = readAnswer(answerFile);
    if (answer) {
      if (answer.behavior === "allow") {
        if (answer.always === true && scope && !always.includes(scope)) always.push(scope);
        return decision("allow", input);
      }
      return decision("deny", input, answer.message || "The operator said no. Don't try this again; finish without it, or end with a needs-you outcome if the task can't be done without it.");
    }
    if (Date.now() > deadline) {
      writeOnce(answerFile, { behavior: "deny", by: "timeout", message: "No answer in time." });
      // The operator may have answered in the same moment: the first answer on disk is the one that counts.
      const final = readAnswer(answerFile);
      if (final && final.by !== "timeout") continue;
      return decision("deny", input, `The operator didn't answer within ${Math.max(1, Math.round((Date.now() - asked) / 60_000))} minutes. Finish without this, or end with a needs-you outcome that explains what you need.`);
    }
    // Waiting on the operator isn't going quiet: keep the question file fresh for the loop's stall check.
    if (Date.now() - touched > 60_000) {
      const now = new Date();
      try {
        utimesSync(questionFile, now, now);
      } catch {
        // Gone: the next read decides.
      }
      touched = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

async function handle(message) {
  const { id, method, params } = message;
  const isRequest = id !== undefined && id !== null;
  if (method === "initialize") {
    reply(id, {
      protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "arcadia-permit", version: "1.0.0" }
    });
    return;
  }
  if (method === "notifications/cancelled") {
    // Claude Code gave up on the call: close the question so the loop closes its card and the stall check sees the quiet.
    const answerFile = inFlight.get(String(params?.requestId));
    if (answerFile) writeOnce(answerFile, { behavior: "deny", by: "arcadia", message: "The worker stopped waiting." });
    return;
  }
  if (!isRequest) return; // other notifications (initialized) need no answer
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: [TOOL] });
  if (method === "tools/call") {
    if (params?.name !== TOOL.name) return fail(id, -32602, `Unknown tool ${String(params?.name)}.`);
    try {
      const result = await ask(params.arguments, id);
      inFlight.delete(String(id));
      return reply(id, result);
    } catch (error) {
      return reply(id, decision("deny", params?.arguments?.input ?? {}, `Arcadia couldn't ask the operator: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  return fail(id, -32601, `Method not found: ${String(method)}`);
}

/** True when run as a program (not imported by a test), whatever spaces, accents or links the path has. */
function runAsProgram() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

const isMain = runAsProgram();
if (isMain) {
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    void handle(message);
  });
  lines.on("close", () => process.exit(0));
}
