import { randomUUID } from "node:crypto";
import type { BoardStep } from "./board.js";
import { isSettled, operatorStepsDue } from "./model.js";
import type { DecisionCard, LoopPlan, LoopProject, LoopTask } from "./types.js";

export function cardTaskReady(task: LoopTask, plan: LoopPlan | undefined, tasks: ReadonlyMap<string, LoopTask>): boolean {
  return plan?.status === "approved" && !plan.parked && !task.withdrawn &&
    task.status !== "skipped" && task.status !== "done" && task.dependsOn.every((id) => {
      const dep = tasks.get(id);
      return dep?.planId === task.planId && (isSettled(dep) || dep.status === "skipped");
    });
}

export function operatorWaitScope(task: LoopTask): unknown[] {
  return [task.planId, task.title, task.acceptance, task.dependsOn, task.instructions];
}

export function cardWaitScope(card: DecisionCard): unknown[] {
  return [card.id, card.taskId, card.kind, card.title, card.body,
    card.options.map(({ id, label, consequence }) => [id, label, consequence])];
}

function setScopeRevision(item: { waitScopeRevision?: string }, prior: string | undefined, changed: boolean): void {
  if (changed) item.waitScopeRevision = randomUUID();
  else if (prior === undefined) delete item.waitScopeRevision;
  else item.waitScopeRevision = prior;
}

/** Capture material values before an in-place Cards mutation under its file lock. */
export function cardWaitScopes(cards: readonly DecisionCard[]) {
  return new Map(cards.flatMap((card) => {
    if (!Array.isArray(card.options) || card.options.some((option) => !option)) return [];
    return [[card.id, {
      facts: JSON.stringify([card.project, card.questionKey, cardWaitScope(card), card.plain?.request,
        card.fixIt?.check, card.fixIt?.cause, card.fixIt?.action, card.fixIt?.closesWhen]),
      revision: card.waitScopeRevision
    }] as const];
  }));
}

export function trackCardWaitScopes(before: ReturnType<typeof cardWaitScopes>, cards: DecisionCard[]): void {
  const after = cardWaitScopes(cards);
  for (const card of cards) {
    const facts = after.get(card.id);
    if (!facts) continue;
    if (card.kind !== "fix-it" && card.options.length === 0) continue;
    const prior = before.get(card.id);
    const changed = prior?.facts !== facts.facts;
    setScopeRevision(card, prior?.revision, changed);
    if (changed) card.observeWait = true;
  }
}

function projectFacts(project: LoopProject | null): Map<string, string> {
  if (!project) return new Map();
  const tasks = new Map(project.tasks.map((task) => [task.id, task]));
  const plans = new Map(project.plans.map((plan) => [plan.id, plan]));
  const due = new Set(operatorStepsDue(project).map(({ task }) => task.id));
  return new Map(project.tasks.map((task) => [task.id, JSON.stringify([
    due.has(task.id), cardTaskReady(task, plans.get(task.planId), tasks),
    task.openCardId, task.boardCode, task.status === "needs-you",
    task.owner === "operator" ? operatorWaitScope(task) : null
  ])]));
}

/** Stamp actual source transitions in the same write as the changed facts. */
export function trackTaskWaitContinuity(previous: LoopProject | null, project: LoopProject): void {
  const before = projectFacts(previous);
  const after = projectFacts(project);
  const priorTasks = new Map(previous?.tasks.map((task) => [task.id, task]));
  for (const task of project.tasks) {
    const prior = priorTasks.get(task.id);
    const revision = before.get(task.id) === after.get(task.id) ? prior?.waitRevision : randomUUID();
    if (revision === undefined) delete task.waitRevision;
    else task.waitRevision = revision;
    if (previous && task.owner === "operator") {
      const changed = prior?.owner !== "operator" || JSON.stringify(operatorWaitScope(prior)) !== JSON.stringify(operatorWaitScope(task));
      setScopeRevision(task, prior?.waitScopeRevision, changed);
      if (changed) task.observeWait = true;
    }
  }
}

function boardFacts(step: BoardStep): string {
  return JSON.stringify([step.planTask, step.taskId, Boolean(step.parked), Boolean(step.doneAt)]);
}

function boardScope(step: BoardStep): string {
  return JSON.stringify([step.planTask, step.kind, step.title, step.detail, step.instructions]);
}

export function trackBoardWaitContinuity(previous: readonly BoardStep[], steps: BoardStep[]): void {
  const before = new Map(previous.map((step) => [JSON.stringify([step.project, step.code]), step]));
  for (const step of steps) {
    const prior = before.get(JSON.stringify([step.project, step.code]));
    const revision = prior && boardFacts(prior) === boardFacts(step) ? prior.waitRevision : randomUUID();
    if (revision === undefined) delete step.waitRevision;
    else step.waitRevision = revision;
    if (prior && step.planTask && step.kind === "you") {
      setScopeRevision(step, prior.waitScopeRevision, boardScope(prior) !== boardScope(step));
    }
  }
}

export function waitContinuity(tasks: readonly LoopTask[], steps: readonly BoardStep[]): string {
  return JSON.stringify([
    tasks.map((task) => [task.id, task.waitRevision ?? null]),
    steps.map((step) => [step.code, step.waitRevision ?? null])
  ]);
}
