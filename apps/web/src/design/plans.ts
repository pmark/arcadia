/**
 * The Plans view's one sorting rule: a plan is grouped by what it needs, not
 * by its type (docs/design notes: /plans-designs). Needs you first, then
 * running, then up next, then done. The plan card's state word and its one
 * button come from here too, so the list, the sheet and voice agree.
 */
import type { LoopPlan, LoopTask } from "../contract/operator.ts";

export type PlanGroup = "needs-you" | "running" | "up-next" | "done";

export type PlanState = "draft" | "up-next" | "running" | "needs-you" | "stuck" | "paused" | "done";

export const PLAN_GROUPS: readonly PlanGroup[] = ["needs-you", "running", "up-next", "done"];

export const GROUP_WORD: Record<PlanGroup, string> = {
  "needs-you": "Needs you",
  running: "Running",
  "up-next": "Up next",
  done: "Done"
};

export const STATE_WORD: Record<PlanState, string> = {
  draft: "Draft",
  "up-next": "Up next",
  running: "Running",
  "needs-you": "Needs you",
  stuck: "Stuck",
  paused: "Paused",
  done: "Done"
};

/** Sources whose plans the operator launches step by step: approving one would let ticks start its tasks (src/loop/api.ts). */
const HAND_LAUNCHED = new Set(["board", "pr-flow", "conversation"]);

export function isHandLaunched(plan: Pick<LoopPlan, "source">): boolean {
  return HAND_LAUNCHED.has(plan.source?.kind ?? "");
}

const live = (t: LoopTask) => !t.withdrawn;

/** The state a plan card shows. Tasks decide over the record's status once work has begun. */
export function planState(plan: LoopPlan, tasks: readonly LoopTask[]): PlanState {
  const mine = tasks.filter((t) => t.planId === plan.id && live(t));
  if (plan.status === "done") return "done";
  if (mine.some((t) => t.status === "needs-you")) return "needs-you";
  if (mine.some((t) => t.status === "failed")) return "stuck";
  if (mine.some((t) => t.status === "running")) return "running";
  if (mine.length > 0 && mine.every((t) => t.status === "done" || t.status === "skipped")) return "done";
  if (isHandLaunched(plan)) return "up-next";
  if (plan.status === "draft") return "draft";
  if (plan.status === "paused") return "paused";
  return "up-next";
}

export function planGroup(state: PlanState): PlanGroup {
  switch (state) {
    case "draft":
    case "needs-you":
    case "stuck":
      return "needs-you";
    case "running":
      return "running";
    case "done":
      return "done";
    default:
      return "up-next";
  }
}

/** Start on the card: drafts, up-next and paused plans with steps, which the operator may start by hand. */
export function canStart(plan: LoopPlan, state: PlanState, tasks: readonly LoopTask[]): boolean {
  if (isHandLaunched(plan) || !(state === "draft" || state === "up-next" || state === "paused")) return false;
  return tasks.some((t) => t.planId === plan.id && live(t));
}

export function startWord(state: PlanState): string {
  return state === "paused" ? "Resume" : "Start";
}

/** One line under the title: what kind of thing and where it stands. */
export function planLine(plan: LoopPlan, tasks: readonly LoopTask[], state: PlanState, nameOf: (persona: string) => string): string {
  const mine = tasks.filter((t) => t.planId === plan.id && live(t)).sort((a, b) => a.order - b.order);
  const steps = `${mine.length} ${mine.length === 1 ? "step" : "steps"}`;
  const at = mine.findIndex((t) => t.status === "running" || t.status === "needs-you" || t.status === "failed");
  switch (state) {
    case "draft":
      return `Draft plan · ${steps}`;
    case "running":
    case "needs-you":
    case "stuck":
      return at >= 0 ? `${nameOf(mine[at].persona)} · step ${at + 1} of ${mine.length}` : steps;
    case "paused":
      return `Paused · ${steps}`;
    case "done":
      return `Done · ${steps}`;
    default:
      return `Ready · ${steps}`;
  }
}

export interface GroupedPlan {
  plan: LoopPlan;
  state: PlanState;
}

/**
 * Plans by group, in a stable order inside each: priority, then newest.
 * Hand-launched plans with nothing left to do are left out: their work shows
 * where it was started (the conversation, the board).
 */
export function groupPlans(plans: readonly LoopPlan[], tasks: readonly LoopTask[]): Record<PlanGroup, GroupedPlan[]> {
  const out: Record<PlanGroup, GroupedPlan[]> = { "needs-you": [], running: [], "up-next": [], done: [] };
  const sorted = [...plans].sort((a, b) => a.priority - b.priority || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  for (const plan of sorted) {
    const mine = tasks.filter((t) => t.planId === plan.id && live(t));
    const state = planState(plan, tasks);
    if (isHandLaunched(plan)) {
      if (mine.length === 0) continue;
      if (state === "up-next" && !mine.some((t) => t.status === "ready")) continue;
    }
    out[planGroup(state)].push({ plan, state });
  }
  return out;
}
