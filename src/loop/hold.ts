/**
 * An answer that means "leave it for now". Found 2026-12-25: the operator
 * chose "Keep it open for now", and the loop took it like any other answer: it
 * started a worker with nothing to do, then a second one to clear the first
 * one's failure, then asked the operator again. A hold starts nothing. The
 * task waits, quietly, until the operator starts it.
 */
import type { DecisionCard, LoopTask } from "./types.js";

// Only a label that says nothing but "wait": one that also asks for work ("Wait for #12, then retry") is a normal answer.
const HOLD_LABEL = new RegExp([
  /^(?:keep|leave) (?:it|this|that) (?:(?:open|waiting)(?: for now)?|for now)\W*$/,
  /^(?:not (?:now|yet)|later|decide later|wait|hold off)(?: for now)?\W*$/,
  /^(?:keep (?:it|this|#\d+) (?:open|as a draft) and )?park (?:it|this)(?: \w+)?(?: for now)?\W*$/
].map((part) => part.source).join("|"), "i");

/** The words of the hold the operator chose on this card, or null when their answer asks for something. */
export function holdChoice(card: Pick<DecisionCard, "kind" | "options" | "answer">): string | null {
  if (card.answer?.by === "arcadia") return null;
  const option = card.options.find((item) => item.id === card.answer?.optionId);
  // A failed card's choices are Arcadia's own, so only one marked as a hold is one.
  if (card.kind !== "needs-you") return card.kind === "failed" && option?.hold ? option.label.trim() : null;
  return option && (option.hold || HOLD_LABEL.test(option.label.trim())) ? option.label.trim() : null;
}

/** The operator started or reset the task: whatever they left for now is theirs to move again. */
export function endHold(task: LoopTask, at: Date): void {
  delete task.onHold;
  task.holdEndedAt = at.toISOString();
}
