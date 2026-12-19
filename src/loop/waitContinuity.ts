import { randomUUID } from "node:crypto";
import type { BoardStep } from "./board.js";
import { isSettled, operatorStepsDue } from "./model.js";
import type { LoopPlan, LoopProject, LoopTask } from "./types.js";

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
  const revisions = new Map(previous?.tasks.map((task) => [task.id, task.waitRevision]));
  for (const task of project.tasks) {
    const revision = before.get(task.id) === after.get(task.id) ? revisions.get(task.id) : randomUUID();
    if (revision === undefined) delete task.waitRevision;
    else task.waitRevision = revision;
  }
}

function boardFacts(step: BoardStep): string {
  return JSON.stringify([step.planTask, step.taskId, Boolean(step.parked), Boolean(step.doneAt)]);
}

export function trackBoardWaitContinuity(previous: readonly BoardStep[], steps: BoardStep[]): void {
  const before = new Map(previous.map((step) => [JSON.stringify([step.project, step.code]), step]));
  for (const step of steps) {
    const prior = before.get(JSON.stringify([step.project, step.code]));
    const revision = prior && boardFacts(prior) === boardFacts(step) ? prior.waitRevision : randomUUID();
    if (revision === undefined) delete step.waitRevision;
    else step.waitRevision = revision;
  }
}

export function waitContinuity(tasks: readonly LoopTask[], steps: readonly BoardStep[]): string {
  return JSON.stringify([
    tasks.map((task) => [task.id, task.waitRevision ?? null]),
    steps.map((step) => [step.code, step.waitRevision ?? null])
  ]);
}
