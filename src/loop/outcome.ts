/**
 * A worker's outcome line: the one JSON object it ends with (personas.ts
 * "How to finish"), found and checked. Kept apart from the launcher so the
 * harness session readers can use it without importing the launcher.
 */
import { parseFailureCause, parseWorkReport } from "./closeout.js";
import type { WorkerOutcome } from "./types.js";

/** Finds the last line of output that parses as a worker outcome. */
export function parseWorkerOutcome(output: string): WorkerOutcome | null {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean).reverse();
  for (const line of lines) {
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const outcome = validateOutcome(value);
    if (outcome) return outcome;
  }
  return null;
}

/** Recover a JSON object surrounded by prose or inline Markdown. */
export function inlineWorkerOutcome(output: string): WorkerOutcome | null {
  let depth = 0;
  let start = 0;
  let outcome: WorkerOutcome | null = null;
  for (const token of output.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}]/g)) {
    if (token[0] === "{") {
      if (depth === 0) start = token.index;
      depth += 1;
    } else if (token[0] === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        try {
          outcome = validateOutcome(JSON.parse(output.slice(start, token.index + 1))) ?? outcome;
        } catch {
          // Prose can contain braces too.
        }
      }
    }
  }
  return outcome;
}

/** Closing brackets a worker may drop from the end of its outcome before Arcadia stops guessing. */
const MAX_REPAIRED_CLOSERS = 3;

/**
 * Reads an outcome whose only fault is that its last closing brackets are
 * missing (a long report ended one "}" short, and a finished task was filed as
 * failed). Only brackets are added, and only at the very end: anything cut off
 * inside a word, a string or a list entry still fails to parse.
 */
export function repairedWorkerOutcome(output: string): WorkerOutcome | null {
  const text = output.trimEnd();
  const start = text.lastIndexOf('{"kind"');
  if (start < 0 || !/[}\]]$/.test(text)) return null;
  const open: string[] = [];
  for (const token of text.slice(start).matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}[\]]/g)) {
    if (token[0] === "{") open.push("}");
    else if (token[0] === "[") open.push("]");
    else if (token[0] === "}" || token[0] === "]") {
      if (open.pop() !== token[0]) return null;
    }
  }
  if (open.length === 0 || open.length > MAX_REPAIRED_CLOSERS) return null;
  try {
    return validateOutcome(JSON.parse(text.slice(start) + open.reverse().join("")));
  } catch {
    return null;
  }
}

function validateOutcome(value: unknown): WorkerOutcome | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const summary = typeof record.summary === "string" ? record.summary : "";
  const links = Array.isArray(record.links) ? record.links.filter((link): link is string => typeof link === "string") : [];
  // Checked when the card imports them (artifacts.ts): a bad picture never loses the outcome.
  const report = parseWorkReport(record.report);
  const extra = {
    ...(Array.isArray(record.artifacts) && record.artifacts.length > 0 ? { artifacts: record.artifacts as unknown[] } : {}),
    // Detect services' findings: checked entry by entry when they are merged, so one bad entry never loses the rest.
    ...(Array.isArray(record.services) ? { services: record.services as unknown[] } : {}),
    // A malformed report is dropped, never the outcome it came with.
    ...(report ? { report } : {})
  };
  if (record.kind === "done") return { kind: "done", summary, links, ...extra };
  if (record.kind === "failed") {
    const cause = parseFailureCause(record.cause);
    return { kind: "failed", summary, links, retryable: record.retryable !== false, ...(cause ? { cause } : {}), ...extra };
  }
  if (record.kind === "needs-you") {
    if (typeof record.question !== "string" || typeof record.questionKey !== "string" || !Array.isArray(record.options)) return null;
    const options = record.options
      .filter((option): option is Record<string, unknown> => typeof option === "object" && option !== null)
      .map((option) => ({ id: String(option.id ?? ""), label: String(option.label ?? ""), consequence: String(option.consequence ?? ""), ...(option.hold === true ? { hold: true as const } : {}) }))
      .filter((option) => option.id !== "" && option.label !== "");
    if (options.length < 2) return null;
    const recommended = typeof record.recommended === "string" && options.some((option) => option.id === record.recommended) ? record.recommended : undefined;
    return { kind: "needs-you", summary, question: record.question, questionKey: record.questionKey, options, recommended, links, ...extra };
  }
  return null;
}

/**
 * The outcome a worker's message carries, as the loop reads it when the run
 * ends: its last JSON outcome line, or one short of its last closing brackets
 * (repairedWorkerOutcome). For the session view, so a finished session shows
 * the outcome the loop accepted.
 */
export function sessionOutcome(text: string): WorkerOutcome | null {
  return parseWorkerOutcome(text) ?? repairedWorkerOutcome(text);
}
