/**
 * A project tile's task bar and the words beside it. The bar is one segment
 * per task state (striped for waiting, solid for the rest); these helpers
 * give every segment its count and state name from the project's own
 * counts, so the tile says in words what the bar draws in colour and
 * pattern, and nothing needs a hover or a memorised key.
 */
import type { ProjectSummary, Status, TaskStatus } from "../contract/operator.ts";
import { STATUS_WORD, taskStatus } from "./status.ts";

/** The bar's left-to-right order: what most needs a look first. */
export const TASK_ORDER: readonly TaskStatus[] = ["needs-you", "failed", "running", "ready", "done", "skipped"];

/** A task state's name on a tile and in its spoken name. */
export const TASK_WORD: Record<TaskStatus, string> = {
  "needs-you": "needs you",
  failed: "failed",
  running: "working",
  ready: "waiting",
  done: "done",
  skipped: "set aside"
};

/** What each segment means, for the "What the bars mean" key. */
export const TASK_MEANING: Record<TaskStatus, string> = {
  "needs-you": "A card is waiting for your answer.",
  failed: "A worker stopped. Open the project to retry it or set it aside.",
  running: "A worker is on it now.",
  ready: "Ready to start, waiting its turn. Its segment is striped.",
  done: "Finished.",
  skipped: "Set aside. It won't run."
};

export interface BarPart {
  /** The record's state, or a state this app doesn't know yet. */
  state: string;
  /** How the segment is drawn (DESIGN.md §3). An unknown state is never drawn as calm. */
  look: Status;
  count: number;
  word: string;
}

/** The non-zero states, in bar order; a state the app doesn't know comes last, named as it is. */
export function barParts(counts: Partial<Record<string, number>>): BarPart[] {
  const known = TASK_ORDER.filter((k) => (counts[k] ?? 0) > 0).map((k) => ({ state: k, look: taskStatus(k), count: counts[k]!, word: TASK_WORD[k] }));
  const other = Object.keys(counts)
    .filter((k) => !(TASK_ORDER as readonly string[]).includes(k) && (counts[k] ?? 0) > 0)
    .map((k) => ({ state: k, look: "unknown" as const, count: counts[k]!, word: `${k.replace(/[-_]+/g, " ")} (unknown state)` }));
  return [...known, ...other];
}

/** "3 working, 2 waiting, 5 done", or that there are none. */
export function barSentence(parts: BarPart[]): string {
  return parts.length ? parts.map((p) => `${p.count} ${p.word}`).join(", ") : "No tasks yet";
}

const cardsWord = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

/**
 * The tile's one status line: its state, and how many cards need the
 * operator, in words, so the tile needs no badge of its own. The global
 * count stays on Focus's tab badge and the Needs you row.
 */
export function tileStatusWord(project: Pick<ProjectSummary, "health" | "paused" | "openCards">): string {
  const base = project.paused ? "Paused" : (STATUS_WORD[project.health] ?? STATUS_WORD.unknown);
  const n = project.openCards;
  if (n <= 0) return base;
  if (base === STATUS_WORD.attention) return `${base} · ${cardsWord(n)}`;
  return `${base} · ${cardsWord(n)} ${n === 1 ? "needs" : "need"} you`;
}

/** The tile's whole spoken name: title, status line, tasks, summary. */
export function tileLabel(project: Pick<ProjectSummary, "title" | "health" | "paused" | "openCards" | "counts" | "summary" | "unavailable">): string {
  const status = tileStatusWord(project).replace(" · ", ", ");
  if (project.unavailable) return `${project.title}: ${status}. ${project.unavailable}`;
  const tasks = barSentence(barParts(project.counts));
  return `${project.title}: ${status}. Tasks: ${tasks}.${project.summary ? ` ${project.summary}` : ""}`;
}
