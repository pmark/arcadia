/**
 * Reads a worker's session: the coding agent's own transcript, turned into a
 * few plain kinds of entry the operator app draws as a conversation.
 *
 * Claude Code writes each session to <config>/projects/<folder>/<id>.jsonl
 * as it goes, headless runs included. Nothing here writes, and nothing here
 * calls a model: it is a deterministic read of a local file.
 */
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { LoopTask, PersonaId, WorkerOutcome } from "./types.js";
import { parseWorkerOutcome } from "./workers.js";
import { toolLogOf } from "./notes.js";
import { redactSecrets, sanitizeOutput } from "../sessions/validationEvidence.js";

export type SessionEntry =
  /** The worker's first instructions (the persona brief). */
  | { kind: "brief"; text: string; at: string | null }
  /** The operator's words, delivered by a Resume. */
  | { kind: "said"; text: string; at: string | null }
  /** What the worker wrote. */
  | { kind: "text"; text: string; at: string | null }
  /** A run of tool calls, folded into one entry. */
  | { kind: "tools"; steps: SessionStep[]; at: string | null }
  /** The worker's closing outcome line. */
  | { kind: "outcome"; outcome: WorkerOutcome; at: string | null };

/** One tool call: what it touched and, once it came back, what it said (trimmed), and whether it failed. */
export interface SessionStep {
  tool: string;
  target: string | null;
  output?: string;
  failed?: true;
}

/** Tool output kept per step: the start and, mostly, the end, where results and errors land. */
export const OUTPUT_HEAD = 500;
export const OUTPUT_TAIL = 1500;

/** Keeps a long output's first and last parts, saying how much was left out between them. */
export function trimOutput(text: string): string {
  const body = text.replace(/\s+$/, "");
  if (body.length <= OUTPUT_HEAD + OUTPUT_TAIL) return body;
  const head = body.slice(0, OUTPUT_HEAD);
  const tail = body.slice(-OUTPUT_TAIL);
  // Line breaks inside the gap: the lines that were left out, whole or in part.
  const lines = (body.slice(OUTPUT_HEAD, -OUTPUT_TAIL).match(/\n/g)?.length ?? 0) + 1;
  return `${head}\n… ${lines} ${lines === 1 ? "line" : "lines"} left out …\n${tail}`;
}

/** True when a tool call's own input names an .env file (a path, a command, a pattern). */
export function readsEnvFile(input: unknown): boolean {
  if (!input || typeof input !== "object") return false;
  return Object.values(input as Record<string, unknown>).some((value) => typeof value === "string" && ENV_FILE.test(value));
}

/** A step that read an environment file: its output is never shown, only that it was hidden. */
const ENV_FILE = /(?:^|[\s/"'=])\.env(?:rc)?(?:\.[\w.-]+)?(?=$|[\s"';|&)])/;
export const HIDDEN_ENV_OUTPUT = "[Hidden: this read an environment file, which holds keys.]";

/**
 * What the operator app may show of a tool's output: terminal escapes and odd
 * characters removed, well-known key shapes masked, and nothing at all from a
 * step that read an .env file. Defence in depth, not a guarantee.
 */
export function shownOutput(input: unknown, raw: string): string {
  if (readsEnvFile(input)) return HIDDEN_ENV_OUTPUT;
  return trimOutput(redactSecrets(sanitizeOutput(raw)));
}

function resultText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts = content.flatMap((part) => (part && typeof part === "object" && (part as { type?: unknown }).type === "text" && typeof (part as { text?: unknown }).text === "string" ? [(part as { text: string }).text] : []));
  return parts.length ? parts.join("\n") : null;
}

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
  /** The worker's own to-do list, as it last stood (see parseChecklist); absent when it kept none. */
  checklist?: ChecklistItem[];
}

/** One line of a worker's own to-do list: done, the one it is on, or not started. */
export interface ChecklistItem {
  text: string;
  state: "done" | "doing" | "todo";
}

/** How far a running worker is through its own to-do list, for a one-line task row. */
export interface TaskProgress {
  done: number;
  total: number;
  /** The item it is on now, in its own words ("Running the tests"), or null. */
  now: string | null;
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
    if (start > 0) {
      const firstBreak = text.indexOf("\n");
      text = firstBreak < 0 ? "" : text.slice(firstBreak + 1);
    }
    return { text, truncated: start > 0 };
  } finally {
    closeSync(fd);
  }
}

const activityLogCache = new Map<string, { size: number; mtimeMs: number; stamps: string[]; truncated: boolean }>();

/** Replay only timestamps from the worker's existing PostToolUse log. */
export function recordedWorkerSteps(runDir: string): { stamps: string[]; truncated: boolean } {
  const file = toolLogOf(runDir);
  if (!existsSync(file)) return { stamps: [], truncated: false };
  const stat = statSync(file);
  const cached = activityLogCache.get(file);
  if (cached?.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached;
  const { text, truncated } = readTail(file, 128 * 1024);
  const stamps = new Set<string>();
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const row = JSON.parse(line) as { at?: unknown; tool?: unknown } | null;
      if (typeof row?.tool === "string" && row.tool && typeof row.at === "string" && Number.isFinite(Date.parse(row.at))) {
        stamps.add(new Date(row.at).toISOString());
      }
    } catch {
      // A partially written line can be picked up on the next read.
    }
  }
  if (activityLogCache.size >= 200) activityLogCache.delete(activityLogCache.keys().next().value!);
  const result = { size: stat.size, mtimeMs: stat.mtimeMs, stamps: [...stamps], truncated };
  activityLogCache.set(file, result);
  return result;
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
  // Tool calls by id, so each result lands on its own step.
  const byId = new Map<string, { step: SessionStep; input: unknown }>();
  const pushTool = (tool: string, input: unknown, at: string | null, id: unknown) => {
    const shown = toolTarget(input);
    const step: SessionStep = { tool, target: shown === null ? null : redactSecrets(shown) };
    if (typeof id === "string") byId.set(id, { step, input });
    const last = entries.at(-1);
    if (last?.kind === "tools") last.steps.push(step);
    else entries.push({ kind: "tools", steps: [step], at });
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
      if (Array.isArray(content)) {
        for (const part of content) {
          const r = part as { type?: unknown; tool_use_id?: unknown; content?: unknown; is_error?: unknown } | null;
          if (!r || r.type !== "tool_result" || typeof r.tool_use_id !== "string") continue;
          const call = byId.get(r.tool_use_id);
          const out = resultText(r.content);
          if (!call) continue;
          const step = call.step;
          if (out && out.trim()) step.output = shownOutput(call.input, out);
          if (r.is_error === true) step.failed = true;
        }
      }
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
        const p = part as { type?: unknown; text?: unknown; name?: unknown; input?: unknown; id?: unknown };
        if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
          const outcome = parseWorkerOutcome(p.text);
          const prose = outcome ? p.text.split("\n").filter((l) => !(l.trim().startsWith("{") && parseWorkerOutcome(l.trim()))).join("\n").trim() : p.text.trim();
          if (prose) entries.push({ kind: "text", text: clip(prose), at });
          if (outcome) entries.push({ kind: "outcome", outcome, at });
        } else if (p.type === "tool_use" && typeof p.name === "string") {
          pushTool(p.name, p.input, at, p.id);
        }
      }
    }
  }
  return entries;
}

const CHECKLIST_LIMIT = 30;
const ITEM_LIMIT = 160;

function itemText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const line = redactSecrets(value.replace(/\s+/g, " ").trim());
  if (!line) return null;
  return line.length > ITEM_LIMIT ? `${line.slice(0, ITEM_LIMIT - 1)}…` : line;
}

function itemState(value: unknown): ChecklistItem["state"] | "deleted" | null {
  if (value === "completed") return "done";
  if (value === "in_progress") return "doing";
  if (value === "pending") return "todo";
  if (value === "deleted") return "deleted";
  return null;
}

/**
 * The worker's own to-do list, as it last stood, from the transcript: Claude
 * Code's TodoWrite (each call replaces the whole list) or its TaskCreate /
 * TaskUpdate pair (one item at a time, numbered by TaskCreate's result).
 * Sub-agents' lists (sidechains) are not the worker's. Null when the worker
 * kept no list. Pure.
 */
export function parseChecklist(jsonl: string): ChecklistItem[] | null {
  // Each item keeps its plain subject and, while it is the one in progress, its -ing words ("Running the tests").
  type Entry = { id: string | null; subject: string; active: string | null; state: ChecklistItem["state"] };
  let list: Entry[] | null = null;
  // TaskCreate calls waiting for their result, which names the new item's number.
  const creating = new Map<string, Entry>();
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let entry: { type?: string; isSidechain?: boolean; message?: { content?: unknown } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain || !Array.isArray(entry.message?.content)) continue;
    for (const part of entry.message.content as unknown[]) {
      if (!part || typeof part !== "object") continue;
      const p = part as { type?: unknown; name?: unknown; input?: unknown; id?: unknown; tool_use_id?: unknown; content?: unknown; is_error?: unknown };
      if (entry.type === "assistant" && p.type === "tool_use" && p.input && typeof p.input === "object") {
        const input = p.input as Record<string, unknown>;
        if (p.name === "TodoWrite" && Array.isArray(input.todos)) {
          list = [];
          for (const todo of input.todos as unknown[]) {
            if (!todo || typeof todo !== "object") continue;
            const t = todo as Record<string, unknown>;
            const state = itemState(t.status);
            const subject = itemText(t.content);
            if (subject && state && state !== "deleted") list.push({ id: null, subject, active: itemText(t.activeForm), state });
          }
        } else if (p.name === "TaskCreate" && typeof p.id === "string") {
          const subject = itemText(input.subject);
          if (subject) creating.set(p.id, { id: null, subject, active: itemText(input.activeForm), state: "todo" });
        } else if (p.name === "TaskUpdate" && list) {
          const id = typeof input.taskId === "string" || typeof input.taskId === "number" ? String(input.taskId) : null;
          const found = id === null ? undefined : list.find((x) => x.id === id);
          if (!found) continue;
          const state = itemState(input.status);
          if (state === "deleted") {
            list = list.filter((x) => x !== found);
            continue;
          }
          if (state) found.state = state;
          const subject = itemText(input.subject);
          if (subject) found.subject = subject;
          const active = itemText(input.activeForm);
          if (active) found.active = active;
        }
      } else if (entry.type === "user" && p.type === "tool_result" && typeof p.tool_use_id === "string") {
        const made = creating.get(p.tool_use_id);
        if (!made) continue;
        creating.delete(p.tool_use_id);
        if (p.is_error === true) continue;
        const said = resultText(p.content) ?? "";
        const number = /^\s*Task #(\d+)\b/.exec(said)?.[1];
        list ??= [];
        // Without a number in the result, the next one after the highest seen, so it never takes a real item's.
        made.id = number ?? String(Math.max(0, ...list.map((x) => Number(x.id) || 0)) + 1);
        list.push(made);
      }
    }
  }
  if (!list || list.length === 0) return null;
  return list.slice(0, CHECKLIST_LIMIT).map((x) => ({ text: x.state === "doing" ? (x.active ?? x.subject) : x.subject, state: x.state }));
}

/** Counts a checklist for a task row. */
export function progressOf(items: ChecklistItem[]): TaskProgress {
  return {
    done: items.filter((i) => i.state === "done").length,
    total: items.length,
    now: items.find((i) => i.state === "doing")?.text ?? null
  };
}

const transcriptPaths = new Map<string, string>();
/** How long "no transcript here" is kept: looking means a check in every folder, and another agent's session is never found. */
const MISSING_TRANSCRIPT_MS = 15_000;
const missingTranscripts = new Map<string, number>();

/** findTranscript, remembered per session: where it was found while the file stays there, and briefly that it wasn't (rows read on every poll). */
export function cachedTranscript(sessionId: string, configDir: string): string | null {
  const key = `${configDir}\0${sessionId}`;
  const known = transcriptPaths.get(key);
  if (known && existsSync(known)) return known;
  const missedAt = missingTranscripts.get(key);
  // A clock set back counts as long ago, so it can't keep a transcript hidden.
  if (missedAt !== undefined && Date.now() >= missedAt && Date.now() - missedAt < MISSING_TRANSCRIPT_MS) return null;
  const found = findTranscript(sessionId, configDir);
  if (found) {
    missingTranscripts.delete(key);
    if (transcriptPaths.size > 200) transcriptPaths.clear();
    transcriptPaths.set(key, found);
  } else {
    transcriptPaths.delete(key);
    if (missingTranscripts.size > 200) missingTranscripts.clear();
    missingTranscripts.set(key, Date.now());
  }
  return found;
}

const progressCache = new Map<string, { size: number; mtimeMs: number; progress: TaskProgress | null }>();

/**
 * A running task's progress through its worker's own to-do list, for rows
 * drawn on every poll: read only when the transcript changed since last time.
 * Null when the task isn't running, has no session yet, or the worker keeps no list.
 */
export function taskProgress(task: LoopTask, opts: { configDir?: string } = {}): TaskProgress | null {
  if (task.status !== "running") return null;
  const attempt = task.attempts.at(-1);
  if (!attempt?.sessionId || attempt.endedAt !== null) return null;
  const file = cachedTranscript(attempt.sessionId, opts.configDir ?? claudeConfigDir());
  if (!file) return null;
  let stat;
  try {
    stat = statSync(file);
  } catch {
    return null;
  }
  const cached = progressCache.get(file);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.progress;
  const items = parseChecklist(readTail(file, TRANSCRIPT_READ_LIMIT).text);
  const progress = items ? progressOf(items) : null;
  if (progressCache.size > 200) progressCache.clear();
  progressCache.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, progress });
  return progress;
}

/** How much of a transcript's end is read for the last thing the worker wrote, and how much of it is kept. */
export const LAST_OUTPUT_READ_LIMIT = 256 * 1024;
export const LAST_OUTPUT_LIMIT = 280;
const lastOutputCache = new Map<string, { size: number; mtimeMs: number; text: string | null }>();

/** The worker's last written words, one line, trimmed and with secrets redacted; null when it wrote none. Pure. */
export function lastOutputOf(jsonl: string): string | null {
  const last = parseTranscript(jsonl).filter((e) => e.kind === "text").at(-1);
  if (!last || last.kind !== "text") return null;
  const line = redactSecrets(last.text).replace(/\s+/g, " ").trim();
  if (!line) return null;
  return line.length > LAST_OUTPUT_LIMIT ? `${line.slice(0, LAST_OUTPUT_LIMIT - 1)}…` : line;
}

/**
 * What a running task's worker last wrote (its own words, not tool output),
 * for Activity rows drawn on every poll: read only when the transcript
 * changed, and only its end. Null when not running, no session, or unknown.
 */
export function taskLastOutput(task: LoopTask, opts: { configDir?: string } = {}): string | null {
  if (task.status !== "running") return null;
  const attempt = task.attempts.at(-1);
  if (!attempt?.sessionId || attempt.endedAt !== null) return null;
  const file = cachedTranscript(attempt.sessionId, opts.configDir ?? claudeConfigDir());
  if (!file) return null;
  let stat;
  try {
    stat = statSync(file);
  } catch {
    return null;
  }
  const cached = lastOutputCache.get(file);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.text;
  const text = lastOutputOf(readTail(file, LAST_OUTPUT_READ_LIMIT).text);
  if (lastOutputCache.size > 200) lastOutputCache.clear();
  lastOutputCache.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, text });
  return text;
}

/**
 * When a running task's worker last wrote to its transcript, or null when
 * unknown (not running, no session yet, transcript not on this host). The app
 * calls a long silence "stuck", even when no loop tick is running to stop it.
 */
export function taskActiveAt(task: LoopTask, opts: { configDir?: string } = {}): string | null {
  if (task.status !== "running") return null;
  const attempt = task.attempts.at(-1);
  if (!attempt?.sessionId || attempt.endedAt !== null) return null;
  const file = cachedTranscript(attempt.sessionId, opts.configDir ?? claudeConfigDir());
  if (!file) return null;
  let latest = 0;
  // A subagent doing the work (a long build, say) writes its own transcript while the main one is silent.
  for (const each of [file, ...subagentFiles(attempt.sessionId, file)]) {
    try {
      latest = Math.max(latest, statSync(each).mtimeMs);
    } catch {
      // Gone meanwhile.
    }
  }
  return latest > 0 ? new Date(latest).toISOString() : null;
}

/** The transcripts of a Claude Code session's subagents, kept under <session id>/ beside its own transcript. */
export function subagentFiles(sessionId: string, transcript: string): string[] {
  return listFiles(path.join(path.dirname(transcript), sessionId), 3);
}

function listFiles(dir: string, depth: number): string[] {
  if (depth < 0 || !existsSync(dir)) return [];
  const out: string[] = [];
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...listFiles(full, depth - 1));
      else if (entry.isFile()) out.push(full);
    }
  } catch {
    // Gone meanwhile.
  }
  return out;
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
  let checklist: ChecklistItem[] | null = null;
  if (file) {
    const tail = readTail(file, TRANSCRIPT_READ_LIMIT);
    truncated = tail.truncated;
    entries = parseTranscript(tail.text);
    checklist = parseChecklist(tail.text);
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
    truncated,
    ...(checklist ? { checklist } : {})
  };
}
