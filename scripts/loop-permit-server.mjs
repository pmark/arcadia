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
import { existsSync, mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

const dir = process.env.ARCADIA_PERMIT_DIR;
const waitMinutes = Number.parseInt(process.env.ARCADIA_PERMIT_WAIT_MINUTES ?? "", 10) > 0 ? Number.parseInt(process.env.ARCADIA_PERMIT_WAIT_MINUTES, 10) : 240;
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

/** What an "always" answer covers: a Bash command's first word, a web host, or the whole tool for a web search. */
export function scopeOf(tool, input) {
  if (tool === "Bash") {
    const words = String(input?.command ?? "").split(/\s+/).filter(Boolean);
    const word = words.find((item) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(item)) ?? "";
    // A compound command is never covered by an earlier "always": each part could be anything.
    if (!word || /[;&|`$<>(){}]/.test(String(input?.command ?? ""))) return null;
    return `Bash:${word}`;
  }
  if (tool === "WebFetch") {
    try {
      return `WebFetch:${new URL(String(input?.url ?? "")).host}`;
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

function writeOnce(file, value) {
  if (existsSync(file)) return;
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value)}\n`, "utf8");
  renameSync(temp, file);
}

async function ask(args) {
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
  const deadline = Date.now() + waitMinutes * 60_000;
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
      return decision("deny", input, `The operator didn't answer within ${waitMinutes} minutes. Finish without this, or end with a needs-you outcome that explains what you need.`);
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
  if (!isRequest) return; // notifications (initialized, cancelled) need no answer
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: [TOOL] });
  if (method === "tools/call") {
    if (params?.name !== TOOL.name) return fail(id, -32602, `Unknown tool ${String(params?.name)}.`);
    try {
      return reply(id, await ask(params.arguments));
    } catch (error) {
      return reply(id, decision("deny", params?.arguments?.input ?? {}, `Arcadia couldn't ask the operator: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  return fail(id, -32601, `Method not found: ${String(method)}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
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
