/**
 * Maps every record state onto DESIGN.md §3's one status vocabulary. The UI
 * never invents a state: if a record's state is missing here, it reads as
 * `unknown`, which is never drawn as calm.
 */
import type { LoopProject, PlanStatus, ProposalStatus, Status, TaskStatus } from "../contract/operator.ts";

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
