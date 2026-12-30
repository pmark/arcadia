/**
 * What the Project's coordinator knows before the operator says a word: the
 * Project's docs index (its memory, normally docs/INDEX.md) and where its work
 * stands. A fresh coordinator session gets both; a resumed one gets the index
 * again only when it changed. Read-only: building it changes nothing.
 *
 * Design: docs/design/project-coordinator/README.md, "Knows the Project".
 */
import { createHash } from "node:crypto";
import type { DecisionCard, DocsIndex, LoopProject } from "../src/contract/operator.ts";
import { preferenceLines } from "./preferences.ts";

/** At most this many index entries go into the brief; the rest are counted. */
const MAX_ENTRIES = 60;
const MAX_PLANS = 10;
const MAX_ITEMS = 8;

/** The docs index as plain lines, grouped by its own sections. */
export function indexLines(project: Pick<LoopProject, "memoryIndex">, docs: DocsIndex | null): string[] {
  const path = docs?.indexPath ?? project.memoryIndex;
  const entries = docs?.entries ?? [];
  if (entries.length === 0) return [`This Project has no docs index at ${path} yet, so you know only what you read in its repository.`];
  const lines = [`The Project's memory is its docs index, ${path}, with ${entries.length} ${entries.length === 1 ? "note" : "notes"}. Read a note before you answer about it.`];
  let section: string | null = null;
  for (const e of entries.slice(0, MAX_ENTRIES)) {
    if (e.section !== section) {
      section = e.section;
      if (section) lines.push(`${section}:`);
    }
    lines.push(`- ${e.title} (${e.path})${e.description ? `: ${e.description}` : ""}`);
  }
  if (entries.length > MAX_ENTRIES) lines.push(`and ${entries.length - MAX_ENTRIES} more in ${path}.`);
  return lines;
}

/** Where the Project's work stands: plans under way, running tasks, open cards. */
export function stateLines(project: LoopProject, cards: DecisionCard[]): string[] {
  const lines: string[] = [];
  const plans = project.plans.filter((p) => p.status === "approved" || p.status === "paused").sort((a, b) => a.priority - b.priority);
  for (const plan of plans.slice(0, MAX_PLANS)) {
    const tasks = project.tasks.filter((t) => t.planId === plan.id && t.status !== "skipped");
    const done = tasks.filter((t) => t.status === "done").length;
    lines.push(`- Plan "${plan.title}" (${plan.status}): ${done} of ${tasks.length} tasks done.`);
  }
  if (plans.length > MAX_PLANS) lines.push(`and ${plans.length - MAX_PLANS} more plans.`);
  const running = project.tasks.filter((t) => t.status === "running");
  for (const t of running.slice(0, MAX_ITEMS)) lines.push(`- Running: "${t.title}" (${t.persona}).`);
  const open = cards.filter((c) => c.project === project.slug && !c.answer && c.options.length > 0);
  for (const c of open.slice(0, MAX_ITEMS)) lines.push(`- Waiting on the operator: card "${c.title}".`);
  if (lines.length === 0) return ["No plan is under way, nothing is running and no card is open."];
  return ["Where the work stands:", ...lines];
}

/** A stable fingerprint of the index lines, to tell a resumed session when its memory changed. */
export function memoryHash(lines: string[]): string {
  return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 16);
}

/**
 * The memory block for one turn: everything for a fresh session, only a
 * changed index for a resumed one, nothing when the resumed session is current.
 */
export function memoryForTurn(input: {
  project: LoopProject;
  docs: DocsIndex | null;
  cards: DecisionCard[];
  resumed: boolean;
  /** The hash the session last saw, when resumed. */
  seenHash?: string;
  /** The operator's saved preferences (preferences.ts), which every session keeps to. */
  preferences?: string[];
  /** The Learned block (learned.ts learnedLines), which replaces the preferences when the host keeps learnings. */
  learned?: string[];
  /** The plugins on for this Project (src/loop/plugins.ts pluginLines). */
  plugins?: string[];
}): { lines: string[]; hash: string } {
  const index = [...(input.learned ?? preferenceLines(input.preferences ?? [])), ...indexLines(input.project, input.docs), ...(input.plugins ?? [])];
  const hash = memoryHash(index);
  if (!input.resumed) return { lines: [...index, "", ...stateLines(input.project, input.cards)], hash };
  if (input.seenHash === hash) return { lines: [], hash };
  return { lines: ["Your notes changed since your session began. They now read:", ...index], hash };
}
