/**
 * Measured usage: what a worker's coding agent says it used, read from the
 * agent's own record when the attempt ends (Velocity's usage per completion,
 * docs/design/velocity/README.md). Deterministic parsing, no estimate: a
 * record with no usage in it reads as null, never as zero.
 */
import { existsSync, readFileSync } from "node:fs";
import type { AttemptUsage } from "../types.js";

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/**
 * Claude Code transcript lines (JSONL): each assistant message carries its
 * API usage. One message is written once per content block with the same id,
 * so the last line of each id counts. Only messages at or after `sinceMs`
 * count, so a resumed session's earlier attempts are not counted again.
 */
export function claudeTranscriptUsage(texts: string[], sinceMs: number): AttemptUsage | null {
  const byMessage = new Map<string, number>();
  let anonymous = 0;
  let seen = false;
  for (const text of texts) {
    for (const line of text.split("\n")) {
      if (!line.includes('"usage"')) continue;
      let entry: { type?: unknown; timestamp?: unknown; message?: { id?: unknown; usage?: Record<string, unknown> } };
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const usage = entry.message?.usage;
      if (entry.type !== "assistant" || !usage || typeof usage !== "object") continue;
      const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
      if (!Number.isFinite(at) || at < sinceMs) continue;
      const tokens = num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens) + num(usage.output_tokens);
      seen = true;
      if (typeof entry.message?.id === "string") byMessage.set(entry.message.id, tokens);
      else anonymous += tokens;
    }
  }
  if (!seen) return null;
  return { tokens: anonymous + [...byMessage.values()].reduce((a, b) => a + b, 0) };
}

/**
 * Codex `exec --json` event log: each finished turn reports its usage
 * (input_tokens already includes cached input). The log belongs to one run.
 */
export function codexEventUsage(text: string): AttemptUsage | null {
  let tokens = 0;
  let seen = false;
  for (const line of text.split("\n")) {
    if (!line.includes("turn.completed")) continue;
    let event: { type?: unknown; usage?: Record<string, unknown> };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type !== "turn.completed" || !event.usage || typeof event.usage !== "object") continue;
    seen = true;
    tokens += num(event.usage.input_tokens) + num(event.usage.output_tokens);
  }
  return seen ? { tokens } : null;
}

/** A file's text, or "" when it can't be read. */
export function readText(file: string | null): string {
  if (!file || !existsSync(file)) return "";
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** The model a Claude Code session's last reply came from (its transcript's assistant messages), or null. */
export function claudeTranscriptModel(text: string): string | null {
  let model: string | null = null;
  for (const line of text.split("\n")) {
    if (!line.includes('"assistant"') || !line.includes('"model"')) continue;
    try {
      const entry = JSON.parse(line) as { type?: string; message?: { model?: unknown } };
      const seen = entry.message?.model;
      // "<synthetic>" marks a message Claude Code wrote itself (an error, a limit), not a model's.
      if (entry.type === "assistant" && typeof seen === "string" && seen && !seen.startsWith("<")) model = seen;
    } catch {
      // Not an entry line.
    }
  }
  return model;
}

/** The model and effort of a Codex session's last turn (its rollout's turn_context), or null when none is recorded. */
export function codexRolloutModel(text: string): { model: string | null; effort: string | null } | null {
  let found: { model: string | null; effort: string | null } | null = null;
  for (const line of text.split("\n")) {
    if (!line.includes("turn_context")) continue;
    try {
      const entry = JSON.parse(line) as { type?: string; payload?: { model?: unknown; effort?: unknown } };
      if (entry.type !== "turn_context") continue;
      const model = typeof entry.payload?.model === "string" && entry.payload.model ? entry.payload.model : null;
      const effort = typeof entry.payload?.effort === "string" && entry.payload.effort ? entry.payload.effort : null;
      if (model || effort) found = { model, effort };
    } catch {
      // Not an entry line.
    }
  }
  return found;
}
