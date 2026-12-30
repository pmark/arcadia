/**
 * What every harness's session reader shares: the plain kinds of entry the
 * operator app draws as a conversation, the worker's own checklist, and the
 * cleaning every tool output goes through before it is shown (secrets
 * masked, .env reads hidden, long outputs trimmed). Each adapter turns its
 * agent's own transcript into these (claudeTranscript.ts, codexTranscript.ts);
 * src/loop/session.ts reads them without knowing which agent wrote them.
 * Pure: nothing here touches the disk or calls a model.
 */
import path from "node:path";
import type { WorkerOutcome } from "../types.js";
import { redactSecrets, sanitizeOutput } from "../../sessions/validationEvidence.js";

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

/** One line of a worker's own to-do list: done, the one it is on, or not started. */
export interface ChecklistItem {
  text: string;
  state: "done" | "doing" | "todo";
}

/** A harness's reader of its own transcript text (the file transcriptOf finds). Pure; tolerant of lines it doesn't know. */
export interface SessionReader {
  /** The conversation: brief, the operator's words, the worker's words, folded tool runs, the outcome. */
  entries(text: string): SessionEntry[];
  /** The worker's own to-do list as it last stood, or null when it kept none. */
  checklist(text: string): ChecklistItem[] | null;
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
  if (typeof input === "string") return ENV_FILE.test(input);
  if (!input || typeof input !== "object") return false;
  return Object.values(input as Record<string, unknown>).some((value) => typeof value === "string" && ENV_FILE.test(value));
}

/** A step that read an environment file: its output is never shown, only that it was hidden. */
const ENV_FILE = /(?:^|[\s/"'=])\.env(?:rc)?(?:\.[\w.-]+)?(?=$|[\s"';|&)\\])/;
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

/** The text parts of a message or tool result: a string, or an array of { type: text|input_text|output_text, text }. */
export function textParts(content: unknown, types: readonly string[] = ["text"]): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts = content.flatMap((part) => (part && typeof part === "object" && types.includes(String((part as { type?: unknown }).type)) && typeof (part as { text?: unknown }).text === "string" ? [(part as { text: string }).text] : []));
  return parts.length ? parts.join("\n") : null;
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

const TEXT_LIMIT = 8000;

export function clip(text: string): string {
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text;
}

/** A short, plain target for a tool call: a file name, a command, a pattern. */
export function toolTarget(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const pick = (key: string) => (typeof record[key] === "string" && (record[key]).trim() ? (record[key]).trim() : null);
  const file = pick("file_path") ?? pick("notebook_path") ?? pick("path");
  if (file) return path.basename(file);
  const value = pick("description") ?? pick("command") ?? pick("cmd") ?? pick("pattern") ?? pick("url") ?? pick("query") ?? pick("prompt");
  if (!value) return null;
  const line = value.split("\n")[0];
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/**
 * Collects entries the way every reader does: a worker's words become text
 * and outcome entries, tool calls fold into one run until the worker writes
 * again, and each result lands on its own call's step, cleaned for showing.
 */
export class EntryBuilder {
  readonly entries: SessionEntry[] = [];
  private sawBrief = false;
  private readonly calls = new Map<string, { step: SessionStep; input: unknown }>();

  constructor(private readonly parseOutcome: (text: string) => WorkerOutcome | null) {}

  /** The first person turn is the brief; later ones are the operator's words (a Resume). */
  person(text: string, at: string | null): void {
    if (!text.trim()) return;
    if (!this.sawBrief) {
      this.sawBrief = true;
      this.entries.push({ kind: "brief", text: clip(text.trim()), at });
      return;
    }
    this.entries.push({ kind: "said", text: clip(operatorWords(text) ?? text.trim()), at });
  }

  /** The worker's own words; its outcome line becomes an outcome entry. */
  worker(text: string, at: string | null): void {
    if (!text.trim()) return;
    const outcome = this.parseOutcome(text);
    const prose = outcome ? text.split("\n").filter((l) => !(l.trim().startsWith("{") && this.parseOutcome(l.trim()))).join("\n").trim() : text.trim();
    if (prose) this.entries.push({ kind: "text", text: clip(prose), at });
    if (outcome) this.entries.push({ kind: "outcome", outcome, at });
  }

  /** A tool call. `target` overrides the one read from the input; `input` is what the .env check reads. */
  tool(tool: string, input: unknown, at: string | null, id: unknown, target?: string | null): void {
    const shown = target === undefined ? toolTarget(input) : target;
    const step: SessionStep = { tool, target: shown === null ? null : redactSecrets(shown) };
    if (typeof id === "string") this.calls.set(id, { step, input });
    const last = this.entries.at(-1);
    if (last?.kind === "tools") last.steps.push(step);
    else this.entries.push({ kind: "tools", steps: [step], at });
  }

  /** A call's result, by the call's id; unknown ids are ignored. Output already on the step is kept, the new one appended. */
  result(id: string, raw: string | null, failed: boolean): void {
    const call = this.calls.get(id);
    if (!call) return;
    this.resultFor(call.step, call.input, raw, failed);
  }

  /** The step a call made, so a later result (a Codex wait) can land on it. */
  stepOf(id: string): { step: SessionStep; input: unknown } | null {
    return this.calls.get(id) ?? null;
  }

  resultFor(step: SessionStep, input: unknown, raw: string | null, failed: boolean): void {
    if (raw && raw.trim()) {
      const shown = shownOutput(input, raw);
      step.output = step.output && step.output !== HIDDEN_ENV_OUTPUT ? trimOutput(`${step.output}\n${shown}`) : shown;
    }
    if (failed) step.failed = true;
  }
}

export const CHECKLIST_LIMIT = 30;
const ITEM_LIMIT = 160;

/** One checklist line: one line of plain words, secrets masked, trimmed; null when empty. */
export function itemText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const line = redactSecrets(value.replace(/\s+/g, " ").trim());
  if (!line) return null;
  return line.length > ITEM_LIMIT ? `${line.slice(0, ITEM_LIMIT - 1)}…` : line;
}
