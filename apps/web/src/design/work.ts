/**
 * One list of a Project's work with honest states (the Claude Projects gap
 * list, gap 1): what needs the operator, what is stuck, what waits on review
 * or merge, what is being worked on, what is next, and what is done. A task's
 * own status says only ready / running / needs-you / done; "stuck" and "in
 * review" are read here from facts the host adds (activeAt, pendingMerges),
 * so a worker silent for two days never reads as "working".
 */
import type { LoopSettings, LoopTask, Status } from "../contract/operator.ts";

export type WorkState = "needs-you" | "failed" | "stuck" | "review" | "working" | "next" | "done" | "set-aside";

/** The order the list is read in: what the operator must act on first. */
export const WORK_ORDER: readonly WorkState[] = ["needs-you", "failed", "stuck", "review", "working", "next", "done", "set-aside"];

/** Group headings, said and shown. */
export const WORK_HEADING: Record<WorkState, string> = {
  "needs-you": "Needs you",
  failed: "Couldn't finish",
  stuck: "Stuck",
  review: "Waiting to merge",
  working: "Working",
  next: "Up next",
  done: "Done",
  "set-aside": "Set aside"
};

/** Each state on DESIGN.md §3's one vocabulary. Amber (attention) stays for needs-you alone. */
export const WORK_STATUS: Record<WorkState, Status> = {
  "needs-you": "attention",
  failed: "failed",
  stuck: "blocked",
  review: "waiting",
  working: "working",
  next: "waiting",
  done: "done",
  "set-aside": "idle"
};

/** The loop's own defaults (src/loop/store.ts) when an older host doesn't send them. */
export const DEFAULT_STALL_MINUTES = 15;
export const DEFAULT_MAX_RUN_MINUTES = 360;

const minutesSince = (iso: string | null | undefined, now: number): number | null => (iso ? Math.max(0, (now - Date.parse(iso)) / 60_000) : null);

/**
 * How long a running task has been silent past the point it counts as stuck,
 * in minutes, or null when it isn't stuck. Silent means no transcript write for
 * stallMinutes; without a transcript, a run past maxRunMinutes is stuck too.
 */
export function stuckFor(task: Pick<LoopTask, "status" | "attempts" | "activeAt">, settings: Pick<LoopSettings, "stallMinutes" | "maxRunMinutes"> | undefined, now = Date.now()): number | null {
  if (task.status !== "running") return null;
  const stall = settings?.stallMinutes && settings.stallMinutes > 0 ? settings.stallMinutes : DEFAULT_STALL_MINUTES;
  const max = settings?.maxRunMinutes && settings.maxRunMinutes > 0 ? settings.maxRunMinutes : DEFAULT_MAX_RUN_MINUTES;
  const quiet = minutesSince(task.activeAt, now);
  if (quiet !== null) return quiet > stall ? quiet : null;
  const ran = minutesSince(task.attempts.at(-1)?.startedAt, now);
  return ran !== null && ran > max ? ran : null;
}

export function workState(task: LoopTask, settings?: Pick<LoopSettings, "stallMinutes" | "maxRunMinutes">, now = Date.now()): WorkState {
  switch (task.status) {
    case "needs-you":
      return task.attempts.at(-1)?.outcome === "failed" ? "failed" : "needs-you";
    case "running":
      return stuckFor(task, settings, now) !== null ? "stuck" : "working";
    case "done":
      return task.pendingMerges?.length ? "review" : "done";
    case "skipped":
      return "set-aside";
    default:
      return "next";
  }
}

export interface WorkGroup {
  state: WorkState;
  tasks: LoopTask[];
}

/** Last touched first: the latest attempt's end or start, else when the task was made. */
const touched = (t: LoopTask): string => {
  const last = t.attempts.at(-1);
  return last?.endedAt ?? last?.startedAt ?? t.updatedAt ?? t.createdAt ?? "";
};

/** The tasks in groups, in WORK_ORDER, newest first inside each; empty groups left out. */
export function groupWork(tasks: LoopTask[], settings?: Pick<LoopSettings, "stallMinutes" | "maxRunMinutes">, now = Date.now()): WorkGroup[] {
  const by = new Map<WorkState, LoopTask[]>();
  for (const t of tasks) {
    if (t.withdrawn) continue;
    const s = workState(t, settings, now);
    by.set(s, [...(by.get(s) ?? []), t]);
  }
  return WORK_ORDER.filter((s) => by.has(s)).map((state) => ({ state, tasks: by.get(state)!.sort((a, b) => touched(b).localeCompare(touched(a))) }));
}

/** "quiet for 3 h", the words a stuck row carries. */
export function quietWords(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `quiet for ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `quiet for ${h} h`;
  return `quiet for ${Math.floor(h / 24)} days`;
}
