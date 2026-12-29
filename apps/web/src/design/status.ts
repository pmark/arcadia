/**
 * Maps every record state onto DESIGN.md §3's one status vocabulary. The UI
 * never invents a state: if a record's state is missing here, it reads as
 * `unknown`, which is never drawn as calm.
 */
import { openPrsStatus } from "./prs.ts";
import type { BoardStep, LoopProject, PlanStatus, ProposalStatus, Status, TaskStatus } from "../contract/operator.ts";

export const STATUSES: readonly Status[] = ["attention", "failed", "blocked", "working", "waiting", "idle", "done", "unknown"];

/** Words for the accessible name and type.label, never the only signal. */
export const STATUS_WORD: Record<Status, string> = {
  done: "Done",
  working: "Working",
  waiting: "Waiting",
  attention: "Needs you",
  blocked: "Blocked",
  failed: "Failed",
  idle: "Idle",
  unknown: "Unknown"
};

export function taskStatus(s: TaskStatus): Status {
  switch (s) {
    case "ready":
      return "waiting";
    case "running":
      return "working";
    case "needs-you":
      return "attention";
    case "done":
      return "done";
    case "failed":
      return "failed";
    case "skipped":
      return "idle";
    default:
      return "unknown";
  }
}

export function planStatus(s: PlanStatus, tasks: { status: TaskStatus }[]): Status {
  if (s === "done") return "done";
  if (s === "paused") return "idle";
  if (s === "draft") return "waiting";
  return rollUp(tasks.map((t) => taskStatus(t.status)));
}

export function proposalStatus(s: ProposalStatus): Status {
  return s === "promoted" ? "done" : s === "dropped" ? "idle" : "waiting";
}

/** Precedence: what the operator most needs to see wins. */
export function rollUp(statuses: Status[]): Status {
  if (statuses.length === 0) return "idle";
  for (const s of ["attention", "failed", "blocked", "working"] as const) if (statuses.includes(s)) return s;
  if (statuses.every((s) => s === "done")) return "done";
  if (statuses.includes("unknown")) return "unknown";
  if (statuses.includes("waiting")) return "waiting";
  return statuses.includes("done") ? "waiting" : "idle";
}

export function projectHealth(project: Pick<LoopProject, "tasks" | "settings">): Status {
  if (project.settings.paused) return "idle";
  return rollUp(project.tasks.map((t) => taskStatus(t.status)));
}

/** Task is blocked when it is ready but a dependency is not done. */
export function isBlocked(task: { status: TaskStatus; dependsOn: string[] }, byId: Map<string, { status: TaskStatus }>): boolean {
  return task.status === "ready" && task.dependsOn.some((id) => byId.get(id)?.status !== "done");
}

/**
 * A Focus Board step's status and its word. Only an open Card makes
 * `attention` (a launched task waiting on its card); a step that is simply
 * the operator's to do is `waiting`, worded "Yours".
 */
export function boardStepStatus(step: Pick<BoardStep, "kind" | "doneAt" | "checked" | "task"> & Partial<Pick<BoardStep, "live">>): { status: Status; word: string } {
  if (step.doneAt) return { status: "done", word: "Done" };
  if (step.kind === "you") return (step.checked?.length ?? 0) > 0 ? { status: "working", word: "Under way" } : { status: "waiting", word: "Yours" };
  const task = step.task;
  // A worker at it, waiting on a card or failed says more than its pull requests; otherwise their state is the news.
  // A done task with nothing left to merge already saw its pull request merge, sooner than the next refresh.
  const settled = task?.status === "running" || task?.status === "needs-you" || task?.status === "failed" || (task?.status === "done" && task.pendingMerges.length === 0);
  const prs = settled ? null : openPrsStatus(step.live?.prs ?? []);
  if (prs) return prs;
  if (!task) return { status: "idle", word: "Not started" };
  switch (task.status) {
    case "ready":
      return { status: "waiting", word: "Ready" };
    case "running":
      return { status: "working", word: "Working" };
    case "needs-you":
      return { status: "attention", word: "Needs you" };
    case "done":
      return task.pendingMerges.length > 0 ? { status: "waiting", word: "To merge" } : { status: "done", word: "Done" };
    case "failed":
      // Arcadia's sandbox stopped it, or it was stood down or accepted: nothing for the operator, so not red (src/loop/notYours.ts).
      if (task.notYours) return { status: "idle", word: task.notYours === "recovering" ? "Trying again" : task.notYours === "sandbox" ? "Arcadia's to fix" : "Set aside" };
      return { status: "failed", word: "Failed" };
    case "skipped":
      return { status: "idle", word: "Set aside" };
    default:
      return { status: "unknown", word: "Unknown" };
  }
}

/** Steps that are finished, by hand or by a merged task. */
export function isStepDone(step: Pick<BoardStep, "kind" | "doneAt" | "checked" | "task"> & Partial<Pick<BoardStep, "live">>): boolean {
  return boardStepStatus(step).status === "done";
}

/** A step whose task failed in a way the operator can act on: not one Arcadia's sandbox stopped, stood down or he accepted. */
export function failedForYou(step: { task?: { status: string; notYours?: string | null } | null }): boolean {
  return step.task?.status === "failed" && !step.task.notYours;
}
