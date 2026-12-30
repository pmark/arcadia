/**
 * Claude Code's session files, read: where they are and what they say.
 * Claude Code writes each session to <config>/projects/<folder>/<id>.jsonl as
 * it goes, headless runs included, and a subagent's under <id>/ beside it.
 * Nothing here writes, and nothing here calls a model.
 */
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { sessionOutcome } from "../outcome.js";
import { CHECKLIST_LIMIT, EntryBuilder, itemText, textParts, type ChecklistItem, type SessionEntry } from "./transcript.js";

/** Claude Code's session ids are UUIDs; anything else is refused before touching the disk. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const transcriptPaths = new Map<string, string>();
/**
 * How long "no transcript here" is kept. Looking means a check in every folder, which has taken seconds on a Mac with thousands,
 * and another agent's session is never found: each look that finds nothing doubles the wait, up to the longest.
 */
const MISSING_TRANSCRIPT_MS = 15_000;
const MISSING_TRANSCRIPT_LONGEST_MS = 8 * 60_000;
const missingTranscripts = new Map<string, { at: number; keepMs: number }>();

/** findTranscript, remembered per session: where it was found while the file stays there, and briefly that it wasn't (rows read on every poll). */
export function cachedTranscript(sessionId: string, configDir: string): string | null {
  const key = `${configDir}\0${sessionId}`;
  const known = transcriptPaths.get(key);
  if (known && existsSync(known)) return known;
  const missed = missingTranscripts.get(key);
  // A clock set back counts as long ago, so it can't keep a transcript hidden.
  if (missed && Date.now() >= missed.at && Date.now() - missed.at < missed.keepMs) return null;
  const found = findTranscript(sessionId, configDir);
  if (found) {
    missingTranscripts.delete(key);
    if (transcriptPaths.size > 200) transcriptPaths.clear();
    transcriptPaths.set(key, found);
  } else {
    transcriptPaths.delete(key);
    if (missingTranscripts.size > 200) missingTranscripts.clear();
    missingTranscripts.set(key, { at: Date.now(), keepMs: missed ? Math.min(missed.keepMs * 2, MISSING_TRANSCRIPT_LONGEST_MS) : MISSING_TRANSCRIPT_MS });
  }
  return found;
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

/** Turns Claude Code transcript lines into session entries. Pure; tolerant of lines it doesn't know. */
export function parseTranscript(jsonl: string): SessionEntry[] {
  const out = new EntryBuilder(sessionOutcome);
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
          out.result(r.tool_use_id, textParts(r.content), r.is_error === true);
        }
      }
      const text = textParts(content);
      if (text !== null) out.person(text, at); // tool results and empty turns carry no text
    } else if (entry.type === "assistant" && Array.isArray(content)) {
      for (const part of content) {
        if (!part || typeof part !== "object") continue;
        const p = part as { type?: unknown; text?: unknown; name?: unknown; input?: unknown; id?: unknown };
        if (p.type === "text" && typeof p.text === "string") out.worker(p.text, at);
        else if (p.type === "tool_use" && typeof p.name === "string") out.tool(p.name, p.input, at, p.id);
      }
    }
  }
  return out.entries;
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
        const said = textParts(p.content) ?? "";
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
