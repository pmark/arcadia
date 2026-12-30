/**
 * Codex's session files, read: $CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl,
 * which `codex exec` writes as it goes and `codex exec resume` appends to.
 * Each line is { timestamp, type, payload }; the conversation is in the
 * `response_item` lines (Responses API items): messages, function and custom
 * tool calls, and their outputs. `event_msg` lines repeat the same things for
 * live clients and are not read, nor is the model's encrypted reasoning.
 *
 * Codex in code mode runs one `exec` tool whose input is a short script
 * calling `tools.exec_command(...)`, `tools.update_plan(...)` and so on; a
 * long one answers "Script running with cell ID N" and its output comes back
 * through later `wait` calls on that cell, which land on the same step here.
 *
 * Checked against the rollouts Codex 0.17x wrote on this host in 2026-08 and
 * 2026-12. Pure: nothing here touches the disk or calls a model.
 */
import path from "node:path";
import { sessionOutcome } from "../outcome.js";
import { CHECKLIST_LIMIT, EntryBuilder, itemText, textParts, type ChecklistItem, type SessionEntry } from "./transcript.js";

type Line = { timestamp?: unknown; type?: unknown; payload?: Record<string, unknown> };

function* responseItems(jsonl: string): Generator<{ at: string | null; item: Record<string, unknown> }> {
  for (const line of jsonl.split("\n")) {
    if (!line.includes('"response_item"')) continue;
    let entry: Line;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type !== "response_item" || !entry.payload || typeof entry.payload !== "object") continue;
    yield { at: typeof entry.timestamp === "string" ? entry.timestamp : null, item: entry.payload };
  }
}

/**
 * Context Codex adds as user turns (AGENTS.md, environment, permissions, plugins): not the brief, not
 * the operator. Each is AGENTS.md's header or one tagged block, <environment_context>…</environment_context>.
 */
function injected(text: string): boolean {
  const body = text.trim();
  return /^# AGENTS\.md instructions\b/.test(body) || /^<([A-Za-z_][\w-]*)[\s>][\s\S]*<\/\1>$/.test(body);
}
const TEXT_TYPES = ["input_text", "output_text", "text"] as const;

function json(text: unknown): unknown {
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** A JS string literal's value: "double" (JSON escapes), 'single' or `template`. */
function literal(raw: string): string {
  if (raw.startsWith('"')) {
    const value = json(raw);
    return typeof value === "string" ? value : raw.slice(1, -1);
  }
  return raw.slice(1, -1).replace(/\\(.)/g, "$1");
}

const STRING = String.raw`("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60[^\x60]*\x60)`;
const KEY = (name: string) => new RegExp(String.raw`["']?\b${name}\b["']?\s*:\s*${STRING}`);

/** What a code-mode script calls (tools.exec_command, tools.apply_patch ...), in order, once each. */
function scriptTools(script: string): string[] {
  return [...new Set([...script.matchAll(/\btools\.([A-Za-z_][\w]*)\s*\(/g)].map((m) => m[1]))];
}

/** The file a patch touches first (`*** Update File: src/x.ts`), by name. */
function patchFile(patch: string): string | null {
  const file = /\*\*\* (?:Update|Add|Delete) File: ([^\n]+)/.exec(patch)?.[1]?.trim();
  return file ? path.basename(file) : null;
}

function oneLine(value: string): string {
  const line = value.trim().split("\n")[0];
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** A plain target for a code-mode script: its first command, else the file its patch touches. */
function scriptTarget(script: string): string | null {
  const cmd = KEY("cmd").exec(script) ?? KEY("command").exec(script);
  if (cmd) {
    const value = literal(cmd[1]);
    if (value.trim()) return oneLine(value);
  }
  const file = patchFile(script) ?? (KEY("path").exec(script) ? path.basename(literal(KEY("path").exec(script)![1])) : null);
  return file || null;
}

/** Code mode's header on a script's output: "Script completed|running with cell ID N", its wall time, "Output:". */
const SCRIPT_HEADER = /^Script (completed|failed|running with cell ID (\w+))[^\n]*\n(?:Wall time[^\n]*\n)?(?:Output:\n?)?/;

/**
 * A tool output, read: its text without code mode's header and with each
 * command's JSON wrapper ({ output, exit_code }) unwrapped; whether a command
 * in it failed (a non-zero exit code); and the cell a still-running script
 * will report through later wait calls.
 */
function readOutput(output: unknown): { text: string | null; failed: boolean; cell: string | null } {
  const parts = typeof output === "string" ? [output] : Array.isArray(output) ? output.flatMap((part) => {
    const text = textParts([part], TEXT_TYPES);
    return text === null ? [] : [text];
  }) : [];
  let failed = false;
  let cell: string | null = null;
  const texts: string[] = [];
  for (const raw of parts) {
    let part = raw;
    const header = SCRIPT_HEADER.exec(part);
    if (header) {
      if (header[1] === "failed") failed = true;
      cell = header[2] ?? cell;
      part = part.slice(header[0].length);
    }
    const parsed = json(part) as { output?: unknown; exit_code?: unknown; metadata?: { exit_code?: unknown } } | null;
    if (parsed && typeof parsed === "object" && typeof parsed.output === "string") {
      const code = parsed.exit_code ?? parsed.metadata?.exit_code;
      if (typeof code === "number" && code !== 0) {
        failed = true;
        part = `${parsed.output.replace(/\s+$/, "")}\n(exit code ${code})`;
      } else part = parsed.output;
    } else if (/exit_code\\?"?\s*:\s*-?[1-9]\d*/.test(part) || /Process exited with code -?[1-9]\d*/.test(part)) failed = true;
    if (part.trim()) texts.push(part);
  }
  return { text: texts.length ? texts.join("\n") : null, failed, cell };
}

/** Turns a Codex rollout into session entries. Pure; tolerant of lines it doesn't know. */
export function parseCodexTranscript(jsonl: string): SessionEntry[] {
  const out = new EntryBuilder(sessionOutcome);
  // A long-running code-mode script's later output arrives through wait calls on its cell.
  const cells = new Map<string, string>();
  const waits = new Map<string, string>();
  for (const { at, item } of responseItems(jsonl)) {
    const kind = item.type;
    if (kind === "message") {
      if (item.role === "user") {
        // One user message can carry Codex's context parts and the person's words side by side.
        const parts = Array.isArray(item.content) ? item.content.map((part) => textParts([part], TEXT_TYPES)) : [textParts(item.content, TEXT_TYPES)];
        const words = parts.filter((part): part is string => part !== null && !injected(part));
        if (words.length) out.person(words.join("\n"), at);
      } else if (item.role === "assistant") {
        const text = textParts(item.content, TEXT_TYPES);
        if (text !== null) out.worker(text, at);
      }
    } else if (kind === "function_call" && typeof item.name === "string") {
      const args = json(item.arguments);
      if (item.name === "wait") {
        const cell = (args as { cell_id?: unknown } | null)?.cell_id;
        if (typeof item.call_id === "string" && (typeof cell === "string" || typeof cell === "number")) waits.set(item.call_id, String(cell));
        continue;
      }
      out.tool(item.name, args && typeof args === "object" ? args : { arguments: item.arguments }, at, item.call_id);
    } else if (kind === "custom_tool_call" && typeof item.name === "string") {
      const input = typeof item.input === "string" ? item.input : "";
      if (item.name === "exec") {
        const called = scriptTools(input);
        out.tool(called.length ? called.join(", ") : "exec", input, at, item.call_id, scriptTarget(input));
      } else out.tool(item.name, input, at, item.call_id, item.name === "apply_patch" ? patchFile(input) : scriptTarget(input));
    } else if ((kind === "function_call_output" || kind === "custom_tool_call_output") && typeof item.call_id === "string") {
      const { text, failed, cell } = readOutput(item.output);
      const waitedOn = waits.get(item.call_id);
      if (waitedOn !== undefined) {
        const owner = cells.get(waitedOn);
        const call = owner ? out.stepOf(owner) : null;
        if (call) out.resultFor(call.step, call.input, text, failed);
        continue;
      }
      if (cell) cells.set(cell, item.call_id);
      out.result(item.call_id, text, failed);
    }
  }
  return out.entries;
}

function planState(value: unknown): ChecklistItem["state"] | null {
  if (value === "completed") return "done";
  if (value === "in_progress") return "doing";
  if (value === "pending") return "todo";
  return null;
}

/** The plan a code-mode script's last tools.update_plan(...) call sets, read from its object literal; null when none. */
function scriptPlan(script: string): { step: string; status: unknown }[] | null {
  const at = script.lastIndexOf("tools.update_plan(");
  if (at === -1) return null;
  let body = script.slice(at);
  const end = /\]\s*\}\s*\)/.exec(body);
  if (end) body = body.slice(0, end.index + end[0].length);
  const items: { step: string; status: unknown }[] = [];
  for (const object of body.matchAll(/\{[^{}]*\}/g)) {
    const step = KEY("step").exec(object[0]);
    const status = KEY("status").exec(object[0]);
    if (step && status) items.push({ step: literal(step[1]), status: literal(status[1]) });
  }
  return items;
}

/**
 * The worker's own plan as it last stood: Codex's update_plan, called
 * directly (a function call with { plan: [{ step, status }] }) or from a
 * code-mode script. Each call replaces the whole plan. Null when the worker
 * kept none: most Codex workers keep none, and then the row says only how
 * long it has run. Pure.
 */
export function parseCodexChecklist(jsonl: string): ChecklistItem[] | null {
  let plan: { step: unknown; status: unknown }[] | null = null;
  for (const { item } of responseItems(jsonl)) {
    if (item.type === "function_call" && item.name === "update_plan") {
      const args = json(item.arguments) as { plan?: unknown } | null;
      if (Array.isArray(args?.plan)) plan = args.plan.filter((x): x is { step: unknown; status: unknown } => !!x && typeof x === "object");
    } else if (item.type === "custom_tool_call" && item.name === "exec" && typeof item.input === "string") {
      plan = scriptPlan(item.input) ?? plan;
    }
  }
  const list = (plan ?? []).flatMap((x) => {
    const text = itemText(x.step);
    const state = planState(x.status);
    return text && state ? [{ text, state }] : [];
  });
  return list.length ? list.slice(0, CHECKLIST_LIMIT) : null;
}
