/**
 * "I can't do this now" on the operator's own step (Zen launchpad plan, step
 * zen-handoffs). Pure, so the sheet, the tests and later the voice share one
 * answer.
 *
 * Deferring is putting the step on the back burner with an explicit way back.
 * It keeps the blocker (the part the operator couldn't do, and why), the parts
 * still to do and the parts already saved. It is never skipped, abandoned or
 * done: the step stays open, its ticks stay, and its plan step stays waiting.
 * "Someday" is not offered: a deferral always says when it returns.
 */
import type { Board, BoardStep, ParkWake, StepPatch } from "../contract/operator.ts";
import { MAX_PARK_WHY } from "../../../../src/loop/backBurner.ts";
import { STEP_FACTS, afterChoices, cantPark, dateChoices, roomWaits } from "../components/BackBurner.tsx";

/** One explicit way back. */
export interface ReturnChoice {
  key: string;
  label: string;
  wake: ParkWake;
}

/** Something safe to do instead: another of the operator's open steps, or leaving everything as it is. */
export type SafeAlternative = { kind: "step"; code: string; title: string; project: string } | { kind: "leave" };

export interface CantDoNow {
  /** The part that stops the operator, 1-based; null when the step has no parts left. */
  part: number | null;
  /** The words of that part (or the step's title). */
  blocker: string;
  /** Parts already saved, 1-based. */
  saved: number[];
  /** Parts still to do, 1-based, in order. */
  remaining: number[];
  alternative: SafeAlternative;
  returns: ReturnChoice[];
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/**
 * What "I can't do this now" offers for this step, or null when it can't be deferred (done, running, waiting on a card).
 * `ticks` are the ticks the sheet shows (views/ticks.ts), so the blocked part is the one on screen even while an
 * older board read is still arriving; the board's own ticks when absent.
 */
export function cantDoNow(step: BoardStep, board: Board, now: Date, ticks: readonly number[] = step.checked ?? []): CantDoNow | null {
  if (step.kind !== "you" || step.parked || cantPark(step)) return null;
  const lines = step.instructions ?? [];
  const ticked = new Set(ticks);
  const saved = lines.map((_, i) => i).filter((i) => ticked.has(i)).map((i) => i + 1);
  const remaining = lines.map((_, i) => i).filter((i) => !ticked.has(i)).map((i) => i + 1);
  const part = remaining[0] ?? null;
  const blocker = part !== null ? lines[part - 1].text : step.title;
  const other = board.steps.find((s) => s.code !== step.code && s.kind === "you" && !s.parked && !STEP_FACTS.done(s) && !STEP_FACTS.busy(s));
  const alternative: SafeAlternative = other ? { kind: "step", code: other.code, title: other.title, project: other.project } : { kind: "leave" };
  const tomorrow = dayStart(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const returns: ReturnChoice[] = [{ key: "tomorrow", label: "Tomorrow", wake: { kind: "date", on: tomorrow.toISOString() } }];
  for (const d of dateChoices(now)) {
    if (d.on.getTime() !== tomorrow.getTime()) returns.push({ key: `date:${d.on.toISOString()}`, label: d.label, wake: { kind: "date", on: d.on.toISOString() } });
  }
  for (const s of afterChoices(step, board).slice(0, 3)) returns.push({ key: `after:${s.code}`, label: `After ${s.title}`, wake: { kind: "after", step: s.code } });
  if (roomWaits(step, board, [])) {
    const title = board.projects.find((p) => p.slug === step.project)?.title ?? step.project;
    returns.push({ key: "room", label: `When ${title} is quiet`, wake: { kind: "room" } });
  }
  return { part, blocker, saved, remaining, alternative, returns };
}

/** The blocker as the back burner keeps it: which part, and why in the operator's words when given. */
export function blockerLine(plan: CantDoNow, reason?: string): string {
  const why = reason?.replace(/\s+/g, " ").trim();
  const head = plan.part !== null ? `Can't do part ${plan.part} now` : "Can't do this now";
  return `${head}: ${why || plan.blocker}`.slice(0, MAX_PARK_WHY);
}

/** The one write a deferral makes: a park with the chosen way back and the blocker. Nothing else changes. */
export function deferralPatch(plan: CantDoNow, choice: ReturnChoice, reason: string | undefined, expectedRevision: string | undefined): StepPatch {
  return { park: { wake: choice.wake, why: blockerLine(plan, reason) }, ...(expectedRevision ? { expectedRevision } : {}) };
}

/** The sentence that says what a deferral keeps. */
export function keepsSentence(plan: CantDoNow): string {
  const saved = plan.saved.length === 0 ? "Nothing is ticked yet" : `${plan.saved.length === 1 ? "Part" : "Parts"} ${plan.saved.join(", ")} ${plan.saved.length === 1 ? "stays" : "stay"} saved`;
  const left = plan.remaining.length === 0 ? "" : `; ${plan.remaining.length === 1 ? "part" : "parts"} ${plan.remaining.join(", ")} ${plan.remaining.length === 1 ? "waits" : "wait"} for you`;
  return `${saved}${left}. It isn't skipped or done: it comes back when you say.`;
}
