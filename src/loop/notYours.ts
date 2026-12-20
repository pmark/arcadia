/**
 * A failed task that isn't the operator's to unblock. Found on the Focus
 * Board, 2026-12-20: workers that the coding agent's sandbox stopped (a Git
 * index.lock it couldn't create, a read-only workspace database), a fix the
 * coordinator stood down on purpose and a proof the operator had already
 * accepted all showed as "failed" beside the operator's real steps. Each is
 * Arcadia's own business: the board shows it quietly, in plain words, and
 * never counts it as waiting on the operator.
 */
import type { TaskAttempt } from "./types.js";

/** Why a failure isn't the operator's: Arcadia's sandbox stopped it, it was stood down, or he already accepted it. */
export type NotYours = "sandbox" | "stood-down" | "accepted";

const SANDBOX = /\bsandbox\b|operation not permitted|(?:filesystem|file system) denied|read-only (?:file ?system|database)|readonly database|attempt to write a readonly|index\.lock|\bEPERM\b|\bEROFS\b/i;
const STOOD_DOWN = /\bstood down\b|\bstand(?:ing)? down\b/i;
const ACCEPTED = /\boperator accepted\b|\baccepted (?:the |a )?partial proof\b/i;

/** Whether the last attempt's failure is one the operator can't act on, and why. Reads only the attempt's own words. */
export function notYours(attempt: Pick<TaskAttempt, "outcome" | "summary"> | null | undefined): NotYours | null {
  if (attempt?.outcome !== "failed") return null;
  const summary = attempt.summary ?? "";
  if (ACCEPTED.test(summary)) return "accepted";
  if (STOOD_DOWN.test(summary)) return "stood-down";
  if (SANDBOX.test(summary)) return "sandbox";
  return null;
}

/** The board's one line for such a failure. */
export function notYoursLine(why: NotYours): string {
  if (why === "sandbox") return "Arcadia's sandbox stopped this worker. That's Arcadia's to fix, not yours.";
  if (why === "stood-down") return "Set aside: it was stood down on purpose. Nothing for you to do.";
  return "Set aside: you already accepted it as it is. Nothing for you to do.";
}
