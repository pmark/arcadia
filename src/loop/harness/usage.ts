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
