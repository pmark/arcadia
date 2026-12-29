/**
 * Work that stopped or went quiet and isn't on a card of the operator's, with
 * who has it. The app shows trouble only with this beside it: either Arcadia
 * is on it, and says when, or nobody is, and then the operator is asked.
 *
 * Pure: no files, no clock. The choices are recovery.ts's own.
 */
import { isHostDeployTask, isOperatorTask } from "./model.js";
import { notYours } from "./notYours.js";
import { recoveryFor, recoveryOn, situationOf } from "./recovery.js";
import type { DecisionCard, LoopProject, LoopTask } from "./types.js";

export interface Trouble {
  taskId: string;
  title: string;
  /** `nobody`: nothing happens to it until the operator says so. */
  who: "arcadia" | "nobody";
  /** Arcadia's next try starts no sooner than this; absent when it may start at any pass. */
  nextAt?: string;
  /** A fresh worker could help, so "Try again" is worth offering. False when the step or something outside it has to change first. */
  canRetry: boolean;
}

/** Whether the operator can put a fresh worker on this stopped task, and that could help. */
export function canRetry(project: LoopProject, task: LoopTask, env: NodeJS.ProcessEnv = process.env): boolean {
  const attempt = task.attempts.at(-1);
  const plan = project.plans.find((item) => item.id === task.planId);
  if (!attempt || !plan || plan.parked || task.withdrawn || task.onHold || task.status !== "failed" || task.acceptance.length === 0) return false;
  if (isOperatorTask(task) || isHostDeployTask(project, task, env) || task.boardCode?.startsWith("DEPLOY-")) return false;
  return situationOf(task, attempt) !== null;
}

/** `cards`: this project's, answered ones too. `on`: the loop is on, so Arcadia's own tries do start. */
export function troublesOf(project: LoopProject, cards: readonly DecisionCard[], on: boolean, env: NodeJS.ProcessEnv = process.env): Trouble[] {
  const failures = new Map<string, DecisionCard>();
  for (const card of cards) {
    if (card.kind === "failed" && !failures.has(card.questionKey)) failures.set(card.questionKey, card);
  }
  return project.tasks.flatMap((task): Trouble[] => {
    // The operator chose to keep it for later, so nothing is wrong and nobody is asked again.
    if (task.withdrawn || task.onHold || task.status !== "failed") return [];
    const attempt = task.attempts.at(-1);
    const settled = notYours(attempt);
    // Set aside on purpose, or accepted as it is: nothing is wrong.
    if (settled === "accepted" || settled === "stood-down") return [];
    const base = { taskId: task.id, title: task.title };
    const card = failures.get(`task:${task.id}:failed:${attempt?.id ?? "none"}`) ?? null;
    // Its question is already in front of the operator.
    if (card && !card.answer) return [];
    const next = on && recoveryOn(env) && !project.settings.paused ? recoveryFor(project, task, card, env) : null;
    if (next) return [{ ...base, who: "arcadia", ...(next.notBefore.getTime() > 0 ? { nextAt: next.notBefore.toISOString() } : {}), canRetry: false }];
    return [{ ...base, who: "nobody", canRetry: canRetry(project, task, env) }];
  });
}
