/**
 * Measured usage: what a worker's coding agent says it used, read from the
 * agent's own record when the attempt ends (Velocity's usage per completion,
 * docs/design/velocity/README.md). Deterministic parsing, no estimate: a
 * record with no usage in it reads as null, never as zero.
 */
import { existsSync, readFileSync } from "node:fs";
import type { AttemptUsage } from "../types.js";

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** Measured tokens apart: read for the first time (cache writes included), reread from cache, and written. */
export interface TokenSplit {
  input: number;
  cached: number;
  output: number;
}

const total = (split: TokenSplit | null): AttemptUsage | null => (split ? { tokens: split.input + split.cached + split.output } : null);

function sum(parts: Iterable<TokenSplit>): TokenSplit {
  const out = { input: 0, cached: 0, output: 0 };
  for (const part of parts) {
    out.input += part.input;
    out.cached += part.cached;
    out.output += part.output;
  }
  return out;
}

/**
 * Claude Code transcript lines (JSONL): each assistant message carries its
 * API usage. One message is written once per content block with the same id,
 * so the last line of each id counts. Only messages from `sinceMs` to
 * `untilMs` count, so a resumed session's other attempts are not counted again.
 */
export function claudeTranscriptSplit(texts: string[], sinceMs: number, untilMs = Infinity): TokenSplit | null {
  const byMessage = new Map<string, TokenSplit>();
  const anonymous: TokenSplit[] = [];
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
      if (!Number.isFinite(at) || at < sinceMs || at > untilMs) continue;
      const split = { input: num(usage.input_tokens) + num(usage.cache_creation_input_tokens), cached: num(usage.cache_read_input_tokens), output: num(usage.output_tokens) };
      if (typeof entry.message?.id === "string") byMessage.set(entry.message.id, split);
      else anonymous.push(split);
    }
  }
  return byMessage.size + anonymous.length ? sum([...byMessage.values(), ...anonymous]) : null;
}

export const claudeTranscriptUsage = (texts: string[], sinceMs: number): AttemptUsage | null => total(claudeTranscriptSplit(texts, sinceMs));

/**
 * Codex `exec --json` event log: each finished turn reports its usage
 * (input_tokens already includes cached input). The log belongs to one run.
 */
export function codexEventSplit(text: string): TokenSplit | null {
  const turns: TokenSplit[] = [];
  for (const line of text.split("\n")) {
    if (!line.includes("turn.completed")) continue;
    let event: { type?: unknown; usage?: Record<string, unknown> };
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type !== "turn.completed" || !event.usage || typeof event.usage !== "object") continue;
    const cached = Math.min(num(event.usage.cached_input_tokens), num(event.usage.input_tokens));
    turns.push({ input: num(event.usage.input_tokens) - cached, cached, output: num(event.usage.output_tokens) });
  }
  return turns.length ? sum(turns) : null;
}

/**
 * A Codex conversation's rollout: each token_count event carries the running
 * total so far, so what a stretch of time used is the sum of the steps in it.
 */
export function codexRolloutSplit(text: string, sinceMs: number, untilMs = Infinity): TokenSplit | null {
  const steps: TokenSplit[] = [];
  let before = { input: 0, cached: 0, output: 0 };
  for (const line of text.split("\n")) {
    if (!line.includes('"token_count"')) continue;
    let entry: { type?: unknown; timestamp?: unknown; payload?: { type?: unknown; info?: { total_token_usage?: Record<string, unknown> } | null } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const usage = entry.payload?.info?.total_token_usage;
    if (entry.type !== "event_msg" || entry.payload?.type !== "token_count" || !usage) continue;
    const cached = Math.min(num(usage.cached_input_tokens), num(usage.input_tokens));
    const total = { input: num(usage.input_tokens) - cached, cached, output: num(usage.output_tokens) };
    // A total that went down began again.
    const from = total.input + total.cached >= before.input + before.cached && total.output >= before.output ? before : { input: 0, cached: 0, output: 0 };
    before = total;
    const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
    if (!Number.isFinite(at) || at < sinceMs || at > untilMs) continue;
    steps.push({ input: Math.max(0, total.input - from.input), cached: Math.max(0, total.cached - from.cached), output: total.output - from.output });
  }
  return steps.length ? sum(steps) : null;
}

export const codexEventUsage = (text: string): AttemptUsage | null => total(codexEventSplit(text));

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
