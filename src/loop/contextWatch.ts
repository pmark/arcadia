/**
 * How full a running worker's session is, and the one note that tells it to
 * save its place before it fills up.
 *
 * The size comes from the files the coding agents already write, read with
 * the coordinator budget's readers (src/coordinators/budget.ts): Claude
 * Code's transcript and Codex's rollout. No model is called and the agent is
 * never asked to guess. A session whose size can't be read (OpenCode, whose
 * record carries no context size; a changed file format; a model whose window
 * isn't registered) is "unknown", and the agent is told to save its place
 * after each finished step instead.
 *
 * The note goes through the worker's notes folder (notes.ts) under an Arcadia
 * file name, so the hook presents it as Arcadia's, never the operator's
 * (scripts/loop-notes-hook.mjs). Each kind is sent at most once per session:
 * `<run folder>/context-watch.json` records it, and a resumed session reads
 * the record of the run it continues. The agent's own compaction is left on:
 * this note comes first, compaction stays the safety net.
 */
import { existsSync, linkSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BUDGET_TOKEN_LINES, BUDGET_WINDOW_PERCENT_CAPS, readClaudeTranscript, readCodexRollout, type SessionRead } from "../coordinators/budget.js";
import { writeJsonAtomic } from "./store.js";

/**
 * The one setting: the token count at which a worker is told to save its
 * place. It starts at Arcadia's existing prepare line (Decision 0284 A,
 * 200,000 tokens), which leaves a 1,000,000-token window most of its room for
 * a long step. A smaller window lowers it by the same 50% cap the budget uses,
 * so a 272,000-token Codex window is told at 136,000.
 */
export const SAVE_PLACE_ENV = "ARCADIA_SAVE_PLACE_TOKENS";

export function savePlaceSetting(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[SAVE_PLACE_ENV];
  const value = raw && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return Number.isSafeInteger(value) && value > 0 ? value : BUDGET_TOKEN_LINES.prepare;
}

/** The save line for a session with this window: the setting, lowered for a window too small to leave room after it. */
export function savePlaceLine(window: number, env: NodeJS.ProcessEnv = process.env): number {
  return Math.min(savePlaceSetting(env), Math.floor((window * BUDGET_WINDOW_PERCENT_CAPS.prepare) / 100));
}

/** A session that has written no usage yet isn't called unknown until it has had this long. */
export const SIZE_PENDING_MINUTES = 10;
/** Transcripts grow to tens of megabytes; one reading a minute is plenty. */
export const WATCH_EVERY_MS = 60_000;

export type SessionSize =
  | { kind: "measured"; tokens: number; window: number; line: number; at: string | null }
  /** Its last reply says the context no longer fits. */
  | { kind: "full"; reason: string; line: number | null }
  | { kind: "unknown"; reason: string }
  /** Nothing to read yet; not yet unknown. */
  | { kind: "pending"; reason: string };

const AGENT_LABEL: Record<string, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };

/** The size of a session from its agent's own record. `content` is the transcript or rollout text, null when there is none yet. */
export function readSessionSize(agent: string, content: string | null, env: NodeJS.ProcessEnv = process.env): SessionSize {
  const label = AGENT_LABEL[agent] ?? agent;
  if (agent !== "claude" && agent !== "codex") return { kind: "unknown", reason: `${label} doesn't record how full its session is in a file Arcadia reads` };
  if (content === null) return { kind: "pending", reason: `no ${label} session file yet` };
  let read: SessionRead;
  try {
    read = agent === "claude" ? readClaudeTranscript(content) : readCodexRollout(content);
  } catch (error) {
    return { kind: "unknown", reason: `the ${label} session file can't be read (${error instanceof Error ? error.message : String(error)})` };
  }
  const occupancy = read.occupancy;
  if (occupancy.kind === "limit") return { kind: "full", reason: occupancy.reason, line: null };
  if (occupancy.kind === "measured") return { kind: "measured", tokens: occupancy.tokens, window: occupancy.window, line: savePlaceLine(occupancy.window, env), at: occupancy.at };
  // No usage written yet is only pending: a new session, or a changed format, which turns unknown after SIZE_PENDING_MINUTES.
  // Usage that can't be turned into a size (no registered window, a window below the usage) is unknown at once.
  if (read.noUsageYet) return { kind: "pending", reason: `no ${label} usage Arcadia can read in its session file (${occupancy.reason})` };
  return { kind: "unknown", reason: occupancy.reason };
}

export type ContextNoteKind = "save" | "every-step";

export interface ContextWatchRecord {
  version: 1;
  sessionId: string | null;
  checkedAt: string;
  size: SessionSize;
  /** When each note was written for this session; each at most once. */
  sent: Partial<Record<ContextNoteKind, string>>;
  /** The transcript's mtime at the last reading, so an unchanged file isn't read again. */
  mtimeMs?: number;
}

/** Which note, if any, this reading calls for. Pure. */
export function decideContextNote(size: SessionSize, sent: Partial<Record<ContextNoteKind, string>>, minutesRunning: number): ContextNoteKind | null {
  if (size.kind === "measured") return size.tokens >= size.line && !sent.save ? "save" : null;
  if (size.kind === "full") return sent.save ? null : "save";
  // Once told to save now, a later unknown reading needs no second note.
  if (sent.save || sent["every-step"]) return null;
  if (size.kind === "unknown") return "every-step";
  return minutesRunning >= SIZE_PENDING_MINUTES ? "every-step" : null;
}

const FROM = "From Arcadia, sent automatically. This is not from the operator.";
const TOKENS = (value: number) => value.toLocaleString("en-US");

/** The note's words. It always says it is Arcadia's, and asks for nothing beyond the recovery note the brief already defines. */
export function contextNoteText(kind: ContextNoteKind, size: SessionSize, transfer = false): string {
  if (kind === "save") {
    const where = size.kind === "measured"
      ? `Your session holds ${TOKENS(size.tokens)} of its ${TOKENS(size.window)}-token window, past its save line of ${TOKENS(size.line)} tokens.`
      : `Your session says its context no longer fits (${size.kind === "full" ? size.reason : "full"}).`;
    return [
      FROM,
      where,
      "Save your place now, before your next long step: write an up-to-date ARCADIA_HANDOFF line (finished, unproven, next, effects) as your brief describes.",
      transfer ? "Keep the same wording for previously finished steps. Add a finished step only when you have evidence it is done. Then stop with the handoff line as your final reply so a fresh session can continue. Do not begin another operation."
        : "Then carry on with your task. If this session is compacted or replaced, that line is how the work continues without being done twice. You will get this note once."
    ].join("\n");
  }
  const reason = size.kind === "unknown" || size.kind === "pending" ? size.reason : "its record has no size";
  return [
    FROM,
    `Arcadia can't read how full your session is: ${reason}.`,
    "So save your place after each finished step instead: each time a step is done, write an up-to-date ARCADIA_HANDOFF line (finished, unproven, next, effects) as your brief describes.",
    "Then carry on with your task. You will get this note once. It changes nothing else: finish as your brief says."
  ].join("\n");
}

/** Arcadia's notes share the operator's folder but not its names: <time>-arcadia-<kind>.md (the hook labels them as Arcadia's). */
export const ARCADIA_NOTE_FILE = /^\d{15}-arcadia-[a-z-]+\.md$/;

export function writeArcadiaNote(notesDir: string, kind: ContextNoteKind, text: string, now: Date = new Date()): string {
  if (!existsSync(notesDir)) throw new Error("This worker can't take notes while it runs.");
  const name = `${now.getTime().toString().padStart(15, "0")}-arcadia-${kind}.md`;
  const temp = path.join(notesDir, `.${name}.tmp`);
  writeFileSync(temp, `${text.trim()}\n`, "utf8");
  // Whole or not at all, as the operator's notes.
  linkSync(temp, path.join(notesDir, name));
  rmSync(temp, { force: true });
  return name;
}

export const CONTEXT_WATCH_FILE = "context-watch.json";

export function readContextWatch(runDir: string): ContextWatchRecord | null {
  try {
    const value = JSON.parse(readFileSync(path.join(runDir, CONTEXT_WATCH_FILE), "utf8")) as ContextWatchRecord;
    return value && value.version === 1 && value.size && typeof value.size.kind === "string" && value.sent && typeof value.sent === "object" ? value : null;
  } catch {
    return null;
  }
}

export interface WatchInput {
  runDir: string;
  agent: string;
  sessionId: string | null;
  /** The session's transcript or rollout, null when none is found. */
  transcript: string | null;
  /** The worker's notes folder, null when it can't take notes (the size is still recorded). */
  notesDir: string | null;
  startedAt: Date;
  /** Records of the runs this one resumes, newest first: a note sent to the same session there isn't sent again. */
  earlier?: (ContextWatchRecord | null)[];
  now?: Date;
  transfer?: boolean;
  env?: NodeJS.ProcessEnv;
  read?: (file: string) => string;
}

/**
 * One look at a running worker: reads its size, records it, and writes the
 * note it calls for, once. Returns the record, or null when it was looked at
 * less than a minute ago and nothing was read.
 */
export function watchContext(input: WatchInput): { record: ContextWatchRecord; sent: ContextNoteKind | null } | null {
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;
  const previous = readContextWatch(input.runDir);
  const same = previous && previous.sessionId === input.sessionId ? previous : null;
  let mtimeMs: number | undefined;
  if (input.transcript) {
    try {
      mtimeMs = statSync(input.transcript).mtimeMs;
    } catch {
      mtimeMs = undefined;
    }
  }
  const minutes = (now.getTime() - input.startedAt.getTime()) / 60_000;
  const pendingDue = same?.size.kind === "pending" && minutes >= SIZE_PENDING_MINUTES;
  if (same && !pendingDue && (now.getTime() - Date.parse(same.checkedAt) < WATCH_EVERY_MS || (mtimeMs !== undefined && same.mtimeMs === mtimeMs))) return null;

  let content: string | null = null;
  if (input.transcript && mtimeMs !== undefined) {
    try {
      content = (input.read ?? ((file) => readFileSync(file, "utf8")))(input.transcript);
    } catch {
      content = null;
    }
  }
  const raw = readSessionSize(input.agent, content, env);
  // Still nothing to read well after the start: a changed format, or a record that never comes. Unknown from here on.
  const size: SessionSize = raw.kind === "pending" && minutes >= SIZE_PENDING_MINUTES ? { kind: "unknown", reason: `after ${SIZE_PENDING_MINUTES} minutes there is still ${raw.reason}` } : raw;
  const sent: Partial<Record<ContextNoteKind, string>> = { ...(same?.sent ?? {}) };
  for (const record of input.earlier ?? []) {
    if (record && record.sessionId && record.sessionId === input.sessionId) for (const [kind, at] of Object.entries(record.sent)) sent[kind as ContextNoteKind] ??= at;
  }
  // The note may have reached the session before the host could save context-watch.json.
  if (input.transfer && input.notesDir && !sent.save) {
    const note = readdirSync(input.notesDir).find((name) => /^\d{15}-arcadia-save\.md(?:\.delivered)?$/.test(name));
    if (note) sent.save = new Date(Number(note.slice(0, 15))).toISOString();
  }
  let sentNow: ContextNoteKind | null = null;
  const kind = decideContextNote(size, sent, minutes);
  if (kind && input.notesDir) {
    try {
      writeArcadiaNote(input.notesDir, kind, contextNoteText(kind, size, input.transfer), now);
      sent[kind] = now.toISOString();
      sentNow = kind;
    } catch {
      // A worker that can't take the note still has its size recorded; the next look tries again.
    }
  }
  const record: ContextWatchRecord = { version: 1, sessionId: input.sessionId, checkedAt: now.toISOString(), size, sent, ...(mtimeMs !== undefined ? { mtimeMs } : {}) };
  writeJsonAtomic(path.join(input.runDir, CONTEXT_WATCH_FILE), record);
  return { record, sent: sentNow };
}
