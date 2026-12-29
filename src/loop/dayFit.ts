/**
 * Fit the real day to the time there is (F09). The operator says how long
 * they have and on what (a phone, or the desk with the Mac), and gets one of
 * their own open steps that fits, from its recorded minutes and whether its
 * remaining parts need the Mac. A step with no recorded minutes is never
 * claimed to fit: it is offered only as "minutes unknown".
 *
 * Shortening the day keeps today's goal or swaps it for a smaller one (the
 * step that fits), and moves every other open step of the operator's to the
 * existing back burner, coming back at the start of tomorrow. Steps that
 * can't move (a worker is on it, a card waits on the operator) stay, with the
 * reason. Undo brings back exactly the steps this shortening moved, if they
 * haven't changed since, and puts the goal back.
 *
 * No store of its own: the record sits in the Cards journal beside today's
 * goal (dailyGoal.ts), and every move is an ordinary park on the Focus Board.
 */
import type { BoardCameBack } from "./backBurner.js";
import type { BoardStep } from "./board.js";
import type { DailyGoal } from "./dailyGoal.js";

export type FitDevice = "phone" | "desk";
export const FIT_DEVICES: readonly FitDevice[] = ["phone", "desk"];
/** The longest day the operator can ask to fit. */
export const MAX_FIT_MINUTES = 16 * 60;

export interface FitStep {
  code: string;
  project: string;
  title: string;
  /** Minutes still to do, as recorded; null when unknown. */
  minutes: number | null;
  /** A remaining part has a command to type or paste on the Mac. */
  needsDesk: boolean;
}

export interface DayFitRecord {
  day: string;
  at: string;
  minutes: number;
  device: FitDevice;
  /** The step chosen for today, when one was offered. */
  step: string | null;
  /** Each step this shortening put on the back burner, with the park time it set (undo checks it). */
  moved: { code: string; project: string; title: string; returnsAt: string; parkedAt: string; cameBack?: BoardCameBack }[];
  /** Open steps of the operator's that stayed, and why. */
  stayed: { code: string; project: string; title: string; why: string }[];
  /** Today's goal before the first shortening, restored by undo; absent when it wasn't changed. */
  goalBefore?: DailyGoal;
  /** Today's goal as the shortening left it. */
  goalAfter?: DailyGoal;
}

export interface DayFitView {
  day: string;
  /** What the operator asked to fit; null when nothing was asked. */
  asked: { minutes: number; device: FitDevice } | null;
  /** The one step offered, or null. `known` is false when its minutes are unknown. */
  step: (FitStep & { known: boolean }) | null;
  /** Why the rest weren't offered, by count. */
  others: { tooLong: number; needsDesk: number; unknownMinutes: number };
  goal: DailyGoal;
  /** A smaller goal to offer instead of today's: the step that fits, when it differs. */
  smallerGoal: string | null;
  /** Today's shortening, while it stands. */
  shortened: DayFitRecord | null;
  /** Set by an undo: what came back, what was left as it is and why, and whether the goal was put back. */
  undone?: {
    restored: string[];
    left: { code: string; why: string }[];
    goalRestored: boolean;
  };
}

export type DayFitChange =
  | { day: string; shorten: { minutes: number; device: FitDevice; goal: "keep" | "smaller" } }
  | { day: string; undo: true };

/** Minutes still to do: the remaining parts' minutes when each has one, else the step's own estimate, else unknown. */
export function stepMinutes(step: Pick<BoardStep, "minutes" | "instructions" | "checked">): number | null {
  const ticked = new Set(step.checked ?? []);
  const left = (step.instructions ?? []).filter((_, index) => !ticked.has(index));
  if (left.length > 0 && left.every((line) => typeof line.minutes === "number" && line.minutes > 0)) {
    return left.reduce((sum, line) => sum + line.minutes!, 0);
  }
  return typeof step.minutes === "number" && step.minutes > 0 ? step.minutes : null;
}

/** A remaining part has a command to type or paste, which a phone can't do for the Mac. */
export function stepNeedsDesk(step: Pick<BoardStep, "instructions" | "checked">): boolean {
  const ticked = new Set(step.checked ?? []);
  return (step.instructions ?? []).some((line, index) => !ticked.has(index) && !!line.command);
}

export function fitStepOf(step: BoardStep): FitStep {
  return { code: step.code, project: step.project, title: step.title, minutes: stepMinutes(step), needsDesk: stepNeedsDesk(step) };
}

/**
 * The one step that fits `minutes` on `device`, from the operator's open
 * steps in board order. A step matching today's goal comes first. Known
 * minutes are required to fit; failing that, the first step the device can
 * do with unknown minutes is offered as unknown.
 */
export function fitDay(candidates: readonly FitStep[], minutes: number, device: FitDevice, goalTitle: string | null): Pick<DayFitView, "step" | "others"> {
  const ordered = [...candidates].sort((a, b) => Number(b.title === goalTitle) - Number(a.title === goalTitle));
  const doable = ordered.filter((step) => device === "desk" || !step.needsDesk);
  const known = doable.find((step) => step.minutes !== null && step.minutes <= minutes);
  const unknown = known ? undefined : doable.find((step) => step.minutes === null);
  const chosen = known ?? unknown;
  const rest = candidates.filter((step) => step !== chosen);
  return {
    step: chosen ? { ...chosen, known: !!known } : null,
    others: {
      tooLong: rest.filter((step) => (device === "desk" || !step.needsDesk) && step.minutes !== null && step.minutes > minutes).length,
      needsDesk: device === "phone" ? rest.filter((step) => step.needsDesk).length : 0,
      unknownMinutes: rest.filter((step) => (device === "desk" || !step.needsDesk) && step.minutes === null).length,
    },
  };
}

/** The start of the host's next day, when moved steps come back. */
export function tomorrowStart(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}

export function validFitRequest(minutes: unknown, device: unknown): { minutes: number; device: FitDevice } | null {
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_FIT_MINUTES) return null;
  if (device !== "phone" && device !== "desk") return null;
  return { minutes, device };
}

/** The park reason every moved step carries. */
export function movedWhy(minutes: number): string {
  return `Moved off today when the day was shortened to ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
