/**
 * One different way through a step the operator has put off twice (plan
 * "operator steps arrive ready", step another-way). Pure, so the sheet and
 * the tests share what is offered and the words it sends.
 *
 * Putting a step off again changes nothing about it, so beside Later the
 * sheet offers one other way: never two, never a scolding, and nothing is
 * sent or notified until the operator presses it.
 */
import type { BoardStep, StepPatch } from "../contract/operator.ts";

/** Put off this often, a step offers another way. */
export const ANOTHER_WAY_AFTER = 2;
/** Put off this often, the question becomes whether it is still needed. */
export const STILL_NEEDED_AFTER = 3;

/** write: the coordinator writes the words. talk: it helps find an easier way. needed: is this still wanted? */
export type AnotherWay = "write" | "talk" | "needed";

/** A part that starts by asking the operator to write to somebody other than Arcadia itself. */
const WRITES_TO_SOMEONE = /^(?:then,?\s+)?(?:ask|e-?mail|text|message|write to|reply to|contact|tell|send)\s+(?!(?:the coordinator|rowan|arcadia|it|them)\b)/i;

/**
 * The one other way to offer, or null: only on the operator's own open step,
 * put off at least twice. `canAsk` says whether its Project has a coordinator
 * to ask; without one, only "is it still needed?" is left.
 */
export function anotherWay(step: Pick<BoardStep, "kind" | "doneAt" | "parked" | "parkedTimes" | "instructions"> & Partial<Pick<BoardStep, "cameBack" | "revisions">>, ticks: readonly number[], canAsk: boolean): AnotherWay | null {
  const times = step.parkedTimes ?? 0;
  if (step.kind !== "you" || step.doneAt || step.parked || times < ANOTHER_WAY_AFTER) return null;
  // Reworded since it last came back (its message just written, say): that is the other way, so nothing more is offered yet.
  const reworded = step.revisions?.at(-1)?.at;
  if (reworded && step.cameBack && Date.parse(reworded) > Date.parse(step.cameBack.at)) return null;
  if (!canAsk) return "needed";
  const part = (step.instructions ?? []).find((_, i) => !ticks.includes(i));
  // Brought back by hand, there is no "came back" to compare with: a message written for this part gets its look first.
  if (reworded && !step.cameBack && part?.message) return null;
  if (part && !part.message && WRITES_TO_SOMEONE.test(part.text)) return "write";
  return times >= STILL_NEEDED_AFTER ? "needed" : "talk";
}

/** What the operator's press says to the coordinator; the step itself goes along with it. */
export const ASK_WORDS: Record<Exclude<AnotherWay, "needed">, string> = {
  write: "Please write the message for this part, so all I have to do is read it and send it.",
  talk: "This step keeps coming back. Help me find an easier way to get it done, or a smaller first part."
};

/** "Not doing it", in one tap: let go, with that as its reason. */
export const NOT_DOING: StepPatch = { letGo: { why: "Not doing it." } };
