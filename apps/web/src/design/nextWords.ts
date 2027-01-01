/** The next step screen's words (views/NextStep.tsx), pure so tests share them. */
import type { HandOver, NextSteps } from "../../../../src/loop/nextStep.ts";
import { plainTitle } from "../views/one.ts";

const few = (n: number, one: string, many: string) => (n === 1 ? `one ${one}` : `${n} ${many}`);
const count = (n: number) => (n === 1 ? "one" : String(n));
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** What the operator chose to leave for now isn't counted as something to clear. */
const toHand = (next: NextSteps): number => next.hand.filter(({ held }) => !held).length;

/** How many steps could leave the operator's list, or wait for an agent, before they do anything themselves. */
export const canLeave = (next: NextSteps): number => toHand(next) + next.prepare.length + next.finished.length;

/** Whether there is anything to clear before the next step: work that can go, or an old group to ask about. */
export const canClear = (next: NextSteps): boolean => canLeave(next) + next.still.length > 0;

export function clearTitle(next: NextSteps): string {
  const leaving = canLeave(next);
  if (!canClear(next)) return "That's all cleared";
  if (leaving === 0) return "Some of this may not be yours any more";
  return leaving === 1 ? "One thing can leave your list first" : `${leaving} things can leave your list first`;
}

/** "8 an agent can do, 3 to get ready for you and one you already finished." */
export function clearWords(next: NextSteps): string {
  const parts = [
    toHand(next) && `${count(toHand(next))} an agent can do`,
    next.prepare.length && `${count(next.prepare.length)} to get ready for you`,
    next.finished.length && `${count(next.finished.length)} you already finished`,
    next.still.length && `${count(next.still.length)} old ${next.still.length === 1 ? "group" : "groups"} to check`
  ].filter((part): part is string => !!part);
  return parts.length ? capital(`${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}.`) : "";
}

/** An agent's work by what it gets the operator, not by its code. */
export function handTitle({ title, deploys }: Pick<HandOver, "title" | "deploys">): string {
  // A deploy written before its changes were recorded still says how many in its own title.
  deploys = Math.max(deploys, deploys && Number(/^Deploy (\d+) merged changes$/.exec(title)?.[1] ?? 0));
  if (deploys > 1) return `Put ${deploys} finished changes live`;
  return deploys === 1 ? `Put live: ${plainTitle(title.replace(/^Deploy:\s*/i, ""))}` : plainTitle(title);
}

/** What came of one press that started several: what started, and what didn't, never more than is known. */
export function startedWords({ started, refused, unknown, changed }: { started: number; refused: number; unknown: number; changed: number }): string {
  return [
    started && `${capital(few(started, "agent started", "agents started"))}.`,
    refused && `${capital(few(refused, "couldn't start yet", "couldn't start yet"))}. The reason is beside ${refused === 1 ? "it" : "each"}.`,
    unknown && `${capital(few(unknown, "start isn't confirmed yet", "starts aren't confirmed yet"))}.`,
    changed && `${capital(few(changed, "changed since you looked, so it waits", "changed since you looked, so they wait"))}. Look again and press once more.`
  ].filter(Boolean).join(" ");
}

export const minutesWords = (minutes: number): string => (minutes < 1 ? "Under a minute" : `About ${minutes} min`);
