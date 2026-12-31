/**
 * Reads a worker's session: the coding agent's own transcript, turned into a
 * few plain kinds of entry the operator app draws as a conversation, the
 * worker's own checklist, and what it last wrote.
 *
 * Which file holds the session and how to read it is the harness adapter's
 * (src/loop/harness: transcriptOf and its session reader), so a Codex task
 * reads as the same kinds of entry as a Claude Code task. Nothing here
 * writes, and nothing here calls a model: it is a deterministic read of a
 * local file.
 */
import { closeSync, existsSync, fstatSync, openSync, readSync, statSync } from "node:fs";
import type { LoopTask, PersonaId } from "./types.js";
import { toolLogOf } from "./notes.js";
import { claudeHarness } from "./harness/claude.js";
import type { HarnessAdapter } from "./harness/types.js";
import type { ChecklistItem, SessionEntry, SessionReader } from "./harness/transcript.js";
import { redactSecrets } from "../sessions/validationEvidence.js";
import { readCompressedRolloutTail } from "./harness/compressedRollout.js";

export type { ChecklistItem, SessionEntry, SessionStep } from "./harness/transcript.js";
export { HIDDEN_ENV_OUTPUT, OUTPUT_HEAD, OUTPUT_TAIL, operatorWords, readsEnvFile, shownOutput, toolTarget, trimOutput } from "./harness/transcript.js";

/**
 * Where a session is read from: the harness its worker ran on (Claude Code
 * when unknown, as every session was before adapters) and the environment
 * that says where that harness keeps its files (CLAUDE_CONFIG_DIR, CODEX_HOME).
 */
export interface SessionSource {
  harness?: HarnessAdapter;
  env?: NodeJS.ProcessEnv;
}

/** The transcript file and its reader for a session, or null when the harness keeps none Arcadia can read. */
function sessionFile(sessionId: string, source: SessionSource, includeCompressed = false): { file: string; reader: SessionReader } | null {
  const harness = source.harness ?? claudeHarness;
  const reader = harness.session;
  if (!reader || !harness.transcriptOf) return null;
  const file = harness.transcriptOf(sessionId, source.env ?? process.env, includeCompressed);
  return file ? { file, reader } : null;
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
  /** The worker's own to-do list, as it last stood (the harness's session reader); absent when it kept none. */
  checklist?: ChecklistItem[];
}

/** How far a running worker is through its own to-do list, for a one-line task row. */
export interface TaskProgress {
  done: number;
  total: number;
  /** The item it is on now, in its own words ("Running the tests"), or null. */
  now: string | null;
}

/** Read at most this much of a transcript, from its end. */
export const TRANSCRIPT_READ_LIMIT = 8 * 1024 * 1024;
/** At most this many entries reach the app; older ones are dropped first. */
export const SESSION_ENTRY_LIMIT = 400;

/** Reads a file's last `limit` bytes, dropping a partial first line. */
function readTail(file: string, limit: number): { text: string; truncated: boolean } {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - limit);
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    return tailText(buffer, start > 0);
  } finally {
    closeSync(fd);
  }
}

function tailText(buffer: Buffer, truncated: boolean): { text: string; truncated: boolean } {
  const text = buffer.toString("utf8");
  if (!truncated) return { text, truncated };
  const firstBreak = text.indexOf("\n");
  return { text: firstBreak < 0 ? "" : text.slice(firstBreak + 1), truncated };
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

/** Counts a checklist for a task row. */
export function progressOf(items: ChecklistItem[]): TaskProgress {
  return {
    done: items.filter((i) => i.state === "done").length,
    total: items.length,
    now: items.find((i) => i.state === "doing")?.text ?? null
  };
}

const transcriptPaths = new Map<string, string>();

/** The session's file, remembered per harness and session while it stays where it was found (rows read on every poll). */
function cachedSession(sessionId: string, source: SessionSource): { file: string; reader: SessionReader } | null {
  const harness = source.harness ?? claudeHarness;
  if (!harness.session) return null;
  const env = source.env ?? process.env;
  const key = `${harness.id}\0${env.CLAUDE_CONFIG_DIR ?? ""}\0${env.CODEX_HOME ?? ""}\0${env.XDG_DATA_HOME ?? env.HOME ?? ""}\0${sessionId}`;
  const known = transcriptPaths.get(key);
  if (known && existsSync(known)) return { file: known, reader: harness.session };
  const found = sessionFile(sessionId, source);
  if (found) {
    if (transcriptPaths.size > 200) transcriptPaths.clear();
    transcriptPaths.set(key, found.file);
  } else transcriptPaths.delete(key);
  return found;
}

/** The running attempt's session id, or null when the task isn't running or has none yet. */
function runningSession(task: LoopTask): string | null {
  if (task.status !== "running") return null;
  const attempt = task.attempts.at(-1);
  return attempt?.sessionId && attempt.endedAt === null ? attempt.sessionId : null;
}

const progressCache = new Map<string, { size: number; mtimeMs: number; progress: TaskProgress | null }>();

/**
 * A running task's progress through its worker's own to-do list, for rows
 * drawn on every poll: read only when the transcript changed since last time.
 * Null when the task isn't running, has no session yet, or the worker keeps
 * no list (the row then says only how long it has run).
 */
export function taskProgress(task: LoopTask, source: SessionSource = {}): TaskProgress | null {
  const sessionId = runningSession(task);
  const found = sessionId ? cachedSession(sessionId, source) : null;
  if (!found) return null;
  let stat;
  try {
    stat = statSync(found.file);
  } catch {
    return null;
  }
  const cached = progressCache.get(found.file);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.progress;
  const items = found.reader.checklist(readTail(found.file, TRANSCRIPT_READ_LIMIT).text);
  const progress = items ? progressOf(items) : null;
  if (progressCache.size > 200) progressCache.clear();
  progressCache.set(found.file, { size: stat.size, mtimeMs: stat.mtimeMs, progress });
  return progress;
}

/** How much of a transcript's end is read first for the last thing the worker wrote (more, up to TRANSCRIPT_READ_LIMIT, when that holds none), and how much of it is kept. */
export const LAST_OUTPUT_READ_LIMIT = 256 * 1024;
export const LAST_OUTPUT_LIMIT = 280;
const lastOutputCache = new Map<string, { size: number; mtimeMs: number; text: string | null }>();

/** The worker's last written words, one line, trimmed and with secrets redacted; null when it wrote none. Pure. */
export function lastOutputOf(text: string, reader: SessionReader = claudeHarness.session!): string | null {
  const last = reader.entries(text).filter((e) => e.kind === "text").at(-1);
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
export function taskLastOutput(task: LoopTask, source: SessionSource = {}): string | null {
  const sessionId = runningSession(task);
  const found = sessionId ? cachedSession(sessionId, source) : null;
  if (!found) return null;
  let stat;
  try {
    stat = statSync(found.file);
  } catch {
    return null;
  }
  const cached = lastOutputCache.get(found.file);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.text;
  // A Codex worker writes few messages among long tool records: read further back until its last words turn up.
  let text: string | null;
  for (let limit = LAST_OUTPUT_READ_LIMIT; ; limit *= 4) {
    text = lastOutputOf(readTail(found.file, limit).text, found.reader);
    if (text !== null || limit >= stat.size || limit >= TRANSCRIPT_READ_LIMIT) break;
  }
  if (lastOutputCache.size > 200) lastOutputCache.clear();
  lastOutputCache.set(found.file, { size: stat.size, mtimeMs: stat.mtimeMs, text });
  return text;
}

/**
 * When a running task's worker last wrote to its transcript (or a file the
 * harness says moves with it, like a subagent's), or null when unknown (not
 * running, no session yet, transcript not on this host). The app calls a
 * long silence "stuck", even when no loop tick is running to stop it.
 */
export function taskActiveAt(task: LoopTask, source: SessionSource = {}): string | null {
  const sessionId = runningSession(task);
  const harness = source.harness ?? claudeHarness;
  const file = sessionId ? harness.transcriptOf?.(sessionId, source.env ?? process.env) ?? null : null;
  if (!file || !sessionId) return null;
  let latest = 0;
  // A subagent doing the work (a long build, say) writes its own transcript while the main one is silent.
  for (const each of [file, ...(harness.activityFiles?.(sessionId, file) ?? [])]) {
    try {
      latest = Math.max(latest, statSync(each).mtimeMs);
    } catch {
      // Gone meanwhile.
    }
  }
  return latest > 0 ? new Date(latest).toISOString() : null;
}

/** The latest attempt of a task that carries a session (or the named one). */
export function sessionAttempt(task: LoopTask, attemptId?: string): LoopTask["attempts"][number] | null {
  if (attemptId) return task.attempts.find((attempt) => attempt.id === attemptId && attempt.sessionId) ?? null;
  for (let i = task.attempts.length - 1; i >= 0; i -= 1) if (task.attempts[i].sessionId) return task.attempts[i];
  return null;
}

/**
 * Reads a task's session with the reader of the harness it ran on. Throws
 * with a plain reason when the task has none. `harnessOf` names the harness
 * of the attempt that carries the session (default: source.harness).
 */
export function readTaskSession(project: string, task: LoopTask, opts: SessionSource & { attemptId?: string; harnessOf?: (attempt: LoopTask["attempts"][number]) => HarnessAdapter | null } = {}): TaskSession {
  const attempt = sessionAttempt(task, opts.attemptId);
  if (!attempt || !attempt.sessionId) throw new Error(`"${task.title}" has no saved session yet.`);
  const sessionId = attempt.sessionId;
  // Attempts that resumed this session share it; the latest of them says whether it is running.
  const latest = [...task.attempts].reverse().find((item) => item.sessionId === sessionId) ?? attempt;
  const found = sessionFile(sessionId, { harness: opts.harnessOf?.(attempt) ?? opts.harness, env: opts.env }, true);
  let entries: SessionEntry[] = [];
  let truncated = false;
  let checklist: ChecklistItem[] | null = null;
  if (found) {
    let tail;
    if (found.file.endsWith(".jsonl.zst")) {
      const rollout = readCompressedRolloutTail(found.file, TRANSCRIPT_READ_LIMIT);
      tail = tailText(rollout.buffer, rollout.truncated);
    } else {
      tail = readTail(found.file, TRANSCRIPT_READ_LIMIT);
    }
    truncated = tail.truncated;
    entries = found.reader.entries(tail.text);
    checklist = found.reader.checklist(tail.text);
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
    found: found !== null,
    entries,
    truncated,
    ...(checklist ? { checklist } : {})
  };
}
