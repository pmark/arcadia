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

/** Why a failure isn't the operator's: Arcadia is trying it again, its sandbox stopped it, it was stood down, or he already accepted it. */
export type NotYours = "sandbox" | "stood-down" | "accepted" | "recovering";

// Only the coding agent's own sandbox refusing a write: the word "sandbox" beside a refusal, or Git's lock file it couldn't create.
const SANDBOX = /\bsandbox\b[^.\n]{0,80}\b(?:read-only|denied|refused|blocked)\b|\b(?:read-only|denied|refused|blocked)\b[^.\n]{0,80}\bsandbox\b|\bcould not create\b[^.\n]{0,80}\bindex\.lock\b/i;
// A deliberate stand-down, said as one: "stood down on Rowan's order", "stood down by the coordinator".
const STOOD_DOWN = /\bstood down (?:on|by|at) /i;
// The operator's own acceptance of a partial result.
const ACCEPTED = /\bthe operator accepted (?:the |a )?partial (?:proof|result)\b/i;

/**
 * Whether the last attempt's failure is one the operator can't act on, and
 * why. Only a failure filed as "blocked" counts, and only in the narrow words
 * these failures use: anything else, a permission he must grant included,
 * stays his. A failure still asking on an open card is "needs-you", not
 * "failed", so it never gets here.
 */
export function notYours(attempt: Pick<TaskAttempt, "outcome" | "summary" | "cause" | "recovering"> | null | undefined): NotYours | null {
  if (attempt?.recovering) return "recovering";
  if (attempt?.outcome !== "failed" || attempt.cause !== "blocked") return null;
  const summary = attempt.summary ?? "";
  if (ACCEPTED.test(summary)) return "accepted";
  if (STOOD_DOWN.test(summary)) return "stood-down";
  if (SANDBOX.test(summary)) return "sandbox";
  return null;
}

/** The board's one line for such a failure. */
export function notYoursLine(why: NotYours): string {
  if (why === "recovering") return "Arcadia is trying this again by itself. Nothing for you to do.";
  if (why === "sandbox") return "Arcadia's sandbox stopped this worker. That's Arcadia's to fix, not yours.";
  if (why === "stood-down") return "Set aside: it was stood down on purpose. Nothing for you to do.";
  return "Set aside: you already accepted it as it is. Nothing for you to do.";
}
