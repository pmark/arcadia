/**
 * Zen Mode's words (Zen design §4.1, §4.2): one sentence for the whole
 * portfolio, a smaller line under it, and the asks in the order Zen shows
 * them. Pure, so the same words are tested, shown and spoken.
 */
import type { DecisionCard, Portfolio, ProjectSummary } from "../contract/operator.ts";
import { STATUS_WORD } from "../design/status.ts";

const NUMBER = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function count(n: number): string {
  return n < NUMBER.length ? NUMBER[n] : String(n);
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What an ask says in everyday words: its plain sentence when it has one, else its own title. */
export function askWords(card: DecisionCard): string {
  const words = card.plain?.request ? card.plain.sentence : card.title;
  return words.replace(/[.?!]*$/, ".");
}

/** The asks Zen puts in front of the operator, in order: things to decide, then things that went wrong. */
export function zenAsks(open: readonly DecisionCard[]): DecisionCard[] {
  const asking = open.filter((card) => card.answer === null && (card.kind === "needs-you" || card.kind === "failed"));
  return [...asking.filter((card) => card.kind === "needs-you"), ...asking.filter((card) => card.kind === "failed")];
}

export interface ZenState {
  /** The page heading: "All calm." or "One thing needs you." */
  sentence: string;
  /** The smaller line under it. Never a count of zero. */
  line: string;
  asks: DecisionCard[];
}

export function zenState(portfolio: Portfolio, open: readonly DecisionCard[]): ZenState {
  const asks = zenAsks(open);
  const moving = portfolio.projects.filter((project) => !project.paused && project.health === "working").length;
  const movingLine = moving > 0 ? `${cap(count(moving))} ${moving === 1 ? "project" : "projects"} moving.` : "";
  if (asks.length === 0) {
    const line = portfolio.projects.length === 0 ? "No projects yet." : [movingLine, "Nothing needs you."].filter(Boolean).join(" ");
    return { sentence: "All calm.", line, asks };
  }
  const sentence = `${cap(count(asks.length))} ${asks.length === 1 ? "thing needs" : "things need"} you.`;
  const where = portfolio.projects.find((project) => project.slug === asks[0].project)?.title;
  const line = `${where ? `${where}: ` : ""}${askWords(asks[0])}`;
  return { sentence, line, asks };
}

/** A project's mark, named for a screen reader: "Number Trek, working: building the new level map". */
export function markName(project: ProjectSummary, asking: boolean): string {
  const state = asking ? "needs you" : project.paused ? "paused" : STATUS_WORD[project.health].toLowerCase();
  const summary = project.summary.trim().replace(/[.]+$/, "");
  return `${project.title}, ${state}${summary ? `: ${summary}` : ""}`;
}

/** "2 more after this", or nothing on the last one. */
export function moreAfter(left: number): string {
  return left > 0 ? `${cap(count(left))} more after this.` : "";
}
