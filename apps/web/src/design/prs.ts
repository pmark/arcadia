/**
 * A Focus Board step's pull requests, as its last refresh read them, in the
 * one status vocabulary (DESIGN.md §3) and in plain words.
 */
import type { BoardPrState, BoardStep, Status } from "../contract/operator.ts";

/** One pull request's status and its short word. */
export function prStatus(pr: BoardPrState): { status: Status; word: string } {
  switch (pr.state) {
    case "merged":
      return { status: "done", word: "Merged" };
    case "closed":
      return { status: "idle", word: "Closed" };
    case "draft":
      return pr.checks === "failing" ? { status: "failed", word: "Checks failing" } : { status: "waiting", word: "Draft" };
    case "open":
      if (pr.checks === "failing") return { status: "failed", word: "Checks failing" };
      if (pr.mergeable === "conflicts") return { status: "blocked", word: "Conflicts" };
      if (pr.checks === "pending") return { status: "working", word: "Checks running" };
      return { status: "waiting", word: "To merge" };
    default:
      return { status: "unknown", word: "Couldn't read" };
  }
}

const WORST: Status[] = ["failed", "blocked", "unknown", "working", "waiting"];

/** The status of a step's pull requests that are still open, worst first; null when none are. */
export function openPrsStatus(prs: BoardPrState[]): { status: Status; word: string } | null {
  const open = prs.filter((pr) => pr.state !== "merged" && pr.state !== "closed").map(prStatus);
  if (open.length === 0) return null;
  for (const status of WORST) {
    const found = open.find((item) => item.status === status);
    if (found) return found;
  }
  return open[0];
}

/** "#1009 merged", "#995 open: checks passing, has conflicts". */
export function prLine(pr: BoardPrState): string {
  const name = `#${pr.number}`;
  switch (pr.state) {
    case "merged":
      return `${name} merged`;
    case "closed":
      return `${name} closed without merging`;
    case "unknown":
      return `${name} couldn't be read${pr.error ? ` (${pr.error})` : ""}`;
    default: {
      const parts = [
        pr.checks === "passing" ? "checks pass" : pr.checks === "failing" ? "checks failing" : pr.checks === "pending" ? "checks running" : null,
        pr.mergeable === "conflicts" ? "has conflicts" : pr.mergeable === "clean" ? "merges cleanly" : null
      ].filter(Boolean);
      return `${name} ${pr.state === "draft" ? "is a draft" : "is open"}${parts.length > 0 ? `: ${parts.join(", ")}` : ""}`;
    }
  }
}

/** One sentence about a step's pull requests, or null when it has none read yet. */
export function stepPrSentence(step: Pick<BoardStep, "live">): string | null {
  const prs = step.live?.prs ?? [];
  if (prs.length === 0) return null;
  const line = prs.map(prLine).join("; ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
}
