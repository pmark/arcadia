import { isSettled, isOperatorTask } from "./model.js";
import { planWakeWords } from "./planBurner.js";
import type { BoardStep } from "./board.js";
import type { LoopProject, LoopTask } from "./types.js";

export interface FocusCommitment {
  title: string;
  owner: string | null;
  checkpoint: string | null;
  blocked: boolean;
}

/** A standing operator choice, separate from a timed protected focus period. */
export type FocusChoice = { id: string; title: string };

export interface FocusProjectStatus {
  state: "verified" | "stale";
  hasSteps: boolean;
  commitment: FocusCommitment | null;
  lastChange: { description: string; at: string } | null;
}

/** A read-only summary of this project's work while another project is in focus. */
export function focusProjectStatus(input: {
  project: LoopProject | null;
  steps: readonly BoardStep[];
  nextTask: string | null;
  startsOff: string | null;
  capacity: string | null;
  killed: boolean;
  stale: boolean;
  taskFor: (step: BoardStep) => LoopTask | undefined;
}): FocusProjectStatus {
  const { project, steps, nextTask, startsOff, capacity, killed, stale, taskFor } = input;
  const tasks = (project?.tasks ?? []).filter((task) => !task.withdrawn && task.status !== "skipped");
  if (stale) return { state: "stale", hasSteps: false, commitment: null, lastChange: null };

  let lastChange: FocusProjectStatus["lastChange"] = null;
  function changed(description: string, at: string | undefined | null) {
    if (at && Number.isFinite(Date.parse(at)) && (!lastChange || Date.parse(at) > Date.parse(lastChange.at))) {
      lastChange = { description, at };
    }
  }
  for (const task of tasks) changed(`Step record for “${task.title}” updated`, task.updatedAt);
  for (const step of steps) {
    changed(`“${step.title}” revised`, step.revisions?.at(-1)?.at);
    changed(`“${step.title}” checklist changed`, step.checkedAt);
    changed(`“${step.title}” marked done`, step.doneAt);
    changed(`“${step.title}” parked`, step.parked?.at);
    changed(`“${step.title}” came back`, step.cameBack?.at);
  }

  const open = tasks.filter((task) => !isSettled(task));
  const ordered = (project?.plans ?? []).filter((plan) => plan.status === "approved")
    .sort((a, b) => a.priority - b.priority || (a.approvedAt ?? "").localeCompare(b.approvedAt ?? ""));
  const board = steps.filter((step) => !step.doneAt && !isSettled(taskFor(step)));
  const planned = open.find((entry) => entry.status === "running") ??
    open.find((entry) => entry.status === "failed" || entry.status === "needs-you" || entry.pendingMerges?.length) ??
    open.find((entry) => entry.id === nextTask) ??
    ordered.flatMap((plan) => open.filter((entry) => entry.planId === plan.id).sort((a, b) => a.order - b.order))[0];
  const step = planned ? board.find((entry) => taskFor(entry)?.id === planned.id) : board.find((entry) => !entry.parked) ?? board[0];
  const task = planned ?? (step ? taskFor(step) : undefined);
  const commitment = task || step ? describe({ project, task, step, nextTask, startsOff, capacity, killed }) : null;
  return { state: "verified", hasSteps: steps.length > 0 || (project?.tasks.length ?? 0) > 0, commitment, lastChange };
}

function describe({ project, task, step, nextTask, startsOff, capacity, killed }: {
  project: LoopProject | null;
  task: LoopTask | undefined;
  step: BoardStep | undefined;
  nextTask: string | null;
  startsOff: string | null;
  capacity: string | null;
  killed: boolean;
}): FocusCommitment {
  const plan = project?.plans.find(({ id }) => id === task?.planId);
  const owner = task?.openCardId || (task && isOperatorTask(task)) || step?.kind === "you" ? "operator"
    : task?.status === "running" ? task.attempts.at(-1)?.persona ?? task.persona : task?.persona ?? step?.persona ?? null;
  const result = (checkpoint: string | null, blocked = false) => ({ title: step?.title ?? task!.title, owner, checkpoint, blocked });
  if (task?.status === "needs-you" || task?.openCardId) return result("Waiting for your decision", true);
  if (task?.status === "running") return result("When the worker reports back");
  if (step?.parked) {
    const wake = step.parked.wake;
    if (wake.kind === "after") return result(`Comes back after ${wake.step} is done`);
    if (wake.kind === "room") return result("Comes back when its project is quiet");
    if (wake.kind === "date") return result(datedCheckpoint(wake.on, () => `Comes back on ${new Date(wake.on).toLocaleDateString("en-US", { dateStyle: "long", timeZone: project?.settings.timeZone })}`));
    return result("Parked until you bring it back");
  }
  const parked = plan?.parked;
  if (project && parked) {
    const words = () => `Parked ${planWakeWords(project, parked)}`;
    return result(parked.wake.kind === "date" ? datedCheckpoint(parked.wake.on, words) : words());
  }
  if (task?.status === "failed") return result("Waiting for review of the failed step", true);
  if (task?.pendingMerges?.length) return result("Waiting for its pull requests to merge", true);
  const dependencies = task?.dependsOn.flatMap((id) => {
    const dependency = project?.tasks.find((entry) => entry.id === id);
    return dependency && !isSettled(dependency) && dependency.status !== "skipped" ? [`“${dependency.title}”`] : [];
  });
  if (dependencies?.length) return result(`Waiting for ${dependencies.join(" and ")}`, true);
  if (task?.onHold) return result("On hold until you start it by hand");
  if (step?.kind === "you" || (task && isOperatorTask(task))) return result("Waiting for you to do this step");
  if (project?.settings.paused) return result("Waiting for the project to resume", true);
  if (killed) return result("Waiting for the loop to be switched back on", true);
  if (task && task.id === nextTask) {
    if (startsOff) return result(`Automatic starts are off. ${startsOff}`, true);
    if (capacity) return result(`Waiting for capacity. ${capacity}`, true);
    return result("Next in this project's start queue");
  }
  return result(step ? "Waiting for a hand launch" : null);
}

function datedCheckpoint(at: string, words: () => string): string | null {
  if (!Number.isFinite(Date.parse(at))) return null;
  try {
    return words();
  } catch (error) {
    // An old record can contain a time zone Intl no longer recognizes.
    if (error instanceof RangeError) return null;
    throw error;
  }
}
