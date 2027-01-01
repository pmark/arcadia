import type { BriefVariant } from "./briefScope.js";
import type { CardsFile } from "./store.js";
import type { LoopPlan, LoopProject, LoopTask, TaskAttempt } from "./types.js";

export const STARTUP_SAMPLE_PLAN = "Worker startup benchmark samples";
export const STARTUP_SAMPLE_CARD = "card_310d8b0c0b";
const PREFIX = "startup-sample-";
const MAX_STARTS = 18;
const SLOT = /^(build|investigate|multi)-[1-3]-(current|lean)-([12])$/;

export function sampleAttempt(attempt: TaskAttempt | undefined): boolean {
  return attempt?.requestKey?.startsWith(PREFIX) === true;
}

export function sampleRequestKey(slot: string): string {
  return PREFIX + slot;
}

/** Called before choosing a brief and again when the normal launch claims its attempt. */
export function sampleVariant(project: LoopProject, plan: LoopPlan, task: LoopTask, readCards: () => CardsFile, requestKey?: string): BriefVariant | undefined {
  if (!requestKey?.startsWith(PREFIX)) {
    if ((project.slug === "arcadia" && plan.title === STARTUP_SAMPLE_PLAN) || task.attempts.some(sampleAttempt)) {
      throw new Error("Startup samples require an explicit benchmark slot and cannot be retried.");
    }
    return undefined;
  }

  const slot = SLOT.exec(requestKey.slice(PREFIX.length));
  if (!slot || (slot[1] !== "multi" && slot[3] !== "1")) {
    throw new Error("Use a startup sample slot such as build-1-current-1 or multi-2-lean-2.");
  }
  const approval = readCards().cards.find((card) => card.id === STARTUP_SAMPLE_CARD && card.project === project.slug && card.questionKey === "lean-brief-live-sampling");
  if (project.slug !== "arcadia" || approval?.answer?.by !== "operator" || approval.answer.optionId !== "a" || approval.answer.expired) {
    throw new Error("The startup benchmark requires operator approval on card_310d8b0c0b, option a.");
  }
  if (plan.title !== STARTUP_SAMPLE_PLAN || plan.status !== "paused" || task.boardCode || task.scheduleId || task.onHold || task.askOriginal || task.attempts.length || project.settings.maxAttempts < 1) {
    throw new Error("A startup sample must be a fresh isolated task in the paused benchmark plan, within its attempt cap.");
  }
  const persona = slot[1] === "investigate" || slot[3] === "2" ? "mira" : "ellis";
  if (task.persona !== persona) throw new Error(`This startup sample requires ${persona}.`);
  const starts = project.tasks.flatMap((item) => item.attempts.filter(sampleAttempt));
  if (starts.length >= MAX_STARTS) throw new Error("The startup benchmark cap of 18 starts is reached.");
  if (starts.some((attempt) => attempt.requestKey === requestKey)) {
    throw new Error("That startup benchmark slot already has a claimed attempt.");
  }
  return slot[2] === "lean" ? "lean" : "current";
}
