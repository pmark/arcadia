/**
 * A message Arcadia wrote for the operator to send themselves (plan
 * "operator steps arrive ready", step prepared-step). Pure, so the sheet and
 * the tests share the days, the words and the writes.
 *
 * Arcadia never sends the message and never assumes it went: a share sheet
 * that closed proves nothing, so only the operator's own "I sent it" starts
 * the wait. Waiting for a reply is a park with a day to check back, and it
 * is not a postponement (src/loop/backBurner.ts).
 */
import type { BoardStep, StepMessage, StepPatch } from "../contract/operator.ts";

export interface CheckBack {
  key: string;
  label: string;
  on: Date;
}

/** The days Arcadia can check back, each at the start of the operator's day. */
export function checkBackDays(now: Date): CheckBack[] {
  const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  const name = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return [
    { key: "tomorrow", label: "Tomorrow", on: day(1) },
    { key: "few", label: name(day(3)), on: day(3) },
    { key: "week", label: name(day(7)), on: day(7) }
  ];
}

/** Which day is chosen until the operator picks another: three days, long enough to answer and soon enough to notice. */
export const DEFAULT_CHECK_BACK = 1;

/** "Monday, December 28". */
export function dayWords(on: string | Date): string {
  return new Date(on).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

/** The operator says part `index`'s message went: its tick, and the wait for a reply, in one write. */
export function sentPatch(index: number, on: Date): StepPatch {
  return { tick: { index, checked: true }, park: { wake: { kind: "date", on: on.toISOString() }, sentPart: index } };
}

/** It didn't go after all: the step comes back with that part open. */
export function notSentPatch(index: number): StepPatch {
  return { tick: { index, checked: false }, park: null };
}

/** The closing sentence: who it waits for, until when, and that nothing more is needed on this step. */
export function waitingWords(who: string, on: string): string {
  return `Waiting for ${who}. Nothing more is needed from you on this until ${dayWords(on)}, when Arcadia brings it back.`;
}

/** The part whose message was sent and whose reply is still the next thing, or null: where "wait longer" makes sense. */
export function awaitedPart(step: Pick<BoardStep, "instructions" | "cameBack" | "doneAt" | "parked">, ticks: readonly number[]): number | null {
  // Only a wait that ended: a part ticked by hand, then put off, was never a wait for a reply.
  const part = step.cameBack?.waitingOn?.part;
  if (step.doneAt || step.parked || part === undefined || !step.instructions?.[part]?.message || !ticks.includes(part)) return null;
  // Once a later part is ticked, the reply came.
  return ticks.some((tick) => tick > part) ? null : part;
}

export function messageDraftKey(code: string, index: number): string {
  return `step-message:${code}:${index}`;
}

/** The old, revision-specific storage key. Keep reading it for drafts saved by earlier builds. */
export function editsKey(code: string, index: number, message: StepMessage): string {
  let hash = 5381;
  for (const char of `${message.to}\n${message.body}`) hash = (Math.imul(hash, 33) ^ char.codePointAt(0)!) >>> 0;
  return `${messageDraftKey(code, index)}:${message.body.length}:${hash.toString(36)}`;
}
