/**
 * Reads a worker's session: the coding agent's own transcript, turned into a
 * few plain kinds of entry the operator app draws as a conversation.
 *
 * Claude Code writes each session to <config>/projects/<folder>/<id>.jsonl
 * as it goes, headless runs included. Nothing here writes, and nothing here
 * calls a model: it is a deterministic read of a local file.
 */
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { LoopTask, PersonaId, WorkerOutcome } from "./types.js";
import { parseWorkerOutcome } from "./workers.js";

export type SessionEntry =
  /** The worker's first instructions (the persona brief). */
  | { kind: "brief"; text: string; at: string | null }
  /** The operator's words, delivered by a Resume. */
  | { kind: "said"; text: string; at: string | null }
  /** What the worker wrote. */
  | { kind: "text"; text: string; at: string | null }
  /** A run of tool calls, folded into one entry. */
  | { kind: "tools"; steps: { tool: string; target: string | null }[]; at: string | null }
  /** The worker's closing outcome line. */
  | { kind: "outcome"; outcome: WorkerOutcome; at: string | null };

export interface TaskSession {
  project: string;
  taskId: string;
  persona: PersonaId;
  /** The attempt the session belongs to (the latest attempt that carries it). */
  attemptId: string;
  sessionId: string;
  /** True while that session's latest attempt is still running. */
  running: boolean;
  /** False when the transcript file can't be found (moved, cleaned up, another machine). */
  found: boolean;
  entries: SessionEntry[];
  /** True when the file was too big and only its tail was read. */
  truncated: boolean;
}

/** Claude Code's session ids are UUIDs; anything else is refused before touching the disk. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Read at most this much of a transcript, from its end. */
export const TRANSCRIPT_READ_LIMIT = 8 * 1024 * 1024;
/** At most this many entries reach the app; older ones are dropped first. */
export const SESSION_ENTRY_LIMIT = 400;
const TEXT_LIMIT = 8000;

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR?.trim() || path.join(homedir(), ".claude");
}

/** Finds <config>/projects/<any folder>/<sessionId>.jsonl, or null. */
export function findTranscript(sessionId: string, configDir: string): string | null {
  if (!SESSION_ID.test(sessionId)) return null;
  const root = path.join(configDir, "projects");
  if (!existsSync(root)) return null;
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const file = path.join(root, folder.name, `${sessionId}.jsonl`);
    if (existsSync(file)) return file;
  }
  return null;
}

/** Reads a file's last `limit` bytes, dropping a partial first line. */
function readTail(file: string, limit: number): { text: string; truncated: boolean } {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - limit);
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    let text = buffer.toString("utf8");
    if (start > 0) text = text.slice(text.indexOf("\n") + 1);
    return { text, truncated: start > 0 };
  } finally {
    closeSync(fd);
  }
}

const RESUME_LEAD = "The operator read this session and says:";
const RESUME_TAIL = "\n\nCarry on from where you left off.";

/** The operator's own words from a resume prompt (tick.ts resumeBrief), or null if it isn't one. */
export function operatorWords(prompt: string): string | null {
  const text = prompt.trim();
  if (!text.startsWith(RESUME_LEAD)) return null;
  const end = text.indexOf(RESUME_TAIL);
  return text.slice(RESUME_LEAD.length, end === -1 ? undefined : end).trim();
}

function clip(text: string): string {
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text;
}

/** A short, plain target for a tool call: a file name, a command, a pattern. */
export function toolTarget(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const pick = (key: string) => (typeof record[key] === "string" && (record[key]).trim() ? (record[key]).trim() : null);
  const file = pick("file_path") ?? pick("notebook_path") ?? pick("path");
  if (file) return path.basename(file);
  const value = pick("description") ?? pick("command") ?? pick("pattern") ?? pick("url") ?? pick("query") ?? pick("prompt");
  if (!value) return null;
  const line = value.split("\n")[0];
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

function textOf(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts = content.filter((part): part is { type: string; text: string } => !!part && typeof part === "object" && (part as { type?: unknown }).type === "text" && typeof (part as { text?: unknown }).text === "string");
  return parts.length ? parts.map((part) => part.text).join("\n") : null;
}

/** Turns transcript lines into session entries. Pure; tolerant of lines it doesn't know. */
export function parseTranscript(jsonl: string): SessionEntry[] {
  const entries: SessionEntry[] = [];
  let sawBrief = false;
  const pushTool = (tool: string, target: string | null, at: string | null) => {
    const last = entries.at(-1);
    if (last?.kind === "tools") last.steps.push({ tool, target });
    else entries.push({ kind: "tools", steps: [{ tool, target }], at });
  };
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let entry: { type?: string; isSidechain?: boolean; isMeta?: boolean; timestamp?: unknown; message?: { content?: unknown } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain || entry.isMeta) continue;
    const at = typeof entry.timestamp === "string" ? entry.timestamp : null;
    const content = entry.message?.content;
    if (entry.type === "user") {
      const text = textOf(content);
      if (text === null || !text.trim()) continue; // tool results and empty turns
      if (!sawBrief) {
        sawBrief = true;
        entries.push({ kind: "brief", text: clip(text.trim()), at });
        continue;
      }
      const words = operatorWords(text);
      entries.push({ kind: "said", text: clip(words ?? text.trim()), at });
    } else if (entry.type === "assistant" && Array.isArray(content)) {
      for (const part of content) {
        if (!part || typeof part !== "object") continue;
        const p = part as { type?: unknown; text?: unknown; name?: unknown; input?: unknown };
        if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
          const outcome = parseWorkerOutcome(p.text);
          const prose = outcome ? p.text.split("\n").filter((l) => !(l.trim().startsWith("{") && parseWorkerOutcome(l.trim()))).join("\n").trim() : p.text.trim();
          if (prose) entries.push({ kind: "text", text: clip(prose), at });
          if (outcome) entries.push({ kind: "outcome", outcome, at });
        } else if (p.type === "tool_use" && typeof p.name === "string") {
          pushTool(p.name, toolTarget(p.input), at);
        }
      }
    }
  }
  return entries;
}

/** The latest attempt of a task that carries a session (or the named one). */
export function sessionAttempt(task: LoopTask, attemptId?: string): LoopTask["attempts"][number] | null {
  if (attemptId) return task.attempts.find((attempt) => attempt.id === attemptId && attempt.sessionId) ?? null;
  for (let i = task.attempts.length - 1; i >= 0; i -= 1) if (task.attempts[i].sessionId) return task.attempts[i];
  return null;
}

/** Reads a task's session. Throws with a plain reason when the task has none. */
export function readTaskSession(project: string, task: LoopTask, opts: { attemptId?: string; configDir?: string } = {}): TaskSession {
  const attempt = sessionAttempt(task, opts.attemptId);
  if (!attempt || !attempt.sessionId) throw new Error(`"${task.title}" has no saved session yet.`);
  const sessionId = attempt.sessionId;
  // Attempts that resumed this session share it; the latest of them says whether it is running.
  const latest = [...task.attempts].reverse().find((item) => item.sessionId === sessionId) ?? attempt;
  const file = findTranscript(sessionId, opts.configDir ?? claudeConfigDir());
  let entries: SessionEntry[] = [];
  let truncated = false;
  if (file) {
    const tail = readTail(file, TRANSCRIPT_READ_LIMIT);
    truncated = tail.truncated;
    entries = parseTranscript(tail.text);
    if (entries.length > SESSION_ENTRY_LIMIT) {
      entries = entries.slice(-SESSION_ENTRY_LIMIT);
      truncated = true;
    }
  }
  return {
    project,
    taskId: task.id,
    persona: task.persona,
    attemptId: latest.id,
    sessionId,
    running: task.status === "running" && latest.endedAt === null && task.attempts.at(-1)?.id === latest.id,
    found: file !== null,
    entries,
    truncated
  };
}
