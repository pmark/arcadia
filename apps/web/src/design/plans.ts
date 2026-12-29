/**
 * The Plans view's one sorting rule: a plan is grouped by what it needs, not
 * by its type (Iris's plans-designs design). Needs you first, then running,
 * then up next, then done. The plan card's state word, its one button and the
 * step Start launches come from here too, so the list, the sheet, the voice
 * caption (voice/sentences.ts planWord) and the loop agree.
 */
import { notYours } from "../../../../src/loop/notYours.ts";
import type { LoopPlan, LoopTask } from "../contract/operator.ts";
import { coordinatorName } from "../contract/personaNames.ts";

export type PlanGroup = "needs-you" | "running" | "up-next" | "done";

export type PlanState = "draft" | "up-next" | "running" | "needs-you" | "stuck" | "paused" | "parked" | "done";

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
  parked: "Back burner",
  done: "Done"
};

/** Sources whose plans the operator launches step by step: approving one would let ticks start its tasks (src/loop/api.ts). */
const HAND_LAUNCHED = new Set(["board", "pr-flow", "conversation"]);

export function isHandLaunched(plan: Pick<LoopPlan, "source">): boolean {
  return HAND_LAUNCHED.has(plan.source?.kind ?? "");
}

/**
 * The plan queue in Autopilot's order (src/loop/model.ts planQueue): plans not
 * done, not hand-launched and not on the back burner, by priority, then
 * approval time, then creation.
 */
export function planQueue(plans: readonly LoopPlan[]): LoopPlan[] {
  return inQueueOrder(plans).filter((plan) => plan.status !== "done" && !plan.parked && !isHandLaunched(plan));
}

/** Plans sorted the way the queue reads (priority, approval, creation), whatever their state. */
function inQueueOrder(plans: readonly LoopPlan[]): LoopPlan[] {
  const made = new Map(plans.map((plan, i) => [plan, i]));
  return [...plans].sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.approvedAt ?? "").localeCompare(b.approvedAt ?? "") ||
      (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
      (made.get(a) ?? 0) - (made.get(b) ?? 0)
  );
}

/** Why Start is refused for this plan, in the loop's words (src/loop/api.ts startPlanRefusal), or null. */
export function startRefusal(plan: Pick<LoopPlan, "title" | "status" | "source">): string | null {
  if (plan.status === "done") return `"${plan.title}" is already done.`;
  if (isHandLaunched(plan)) return `"${plan.title}" holds work you start one step at a time; start its steps from where they live.`;
  return null;
}

/**
 * The step Start launches: the loop's rule (src/loop/model.ts nextReadyTaskIn).
 * Ready, with criteria, not withdrawn, every dependency done or skipped.
 */
export function nextStep(planId: string, tasks: readonly LoopTask[]): LoopTask | null {
  const mine = tasks.filter((t) => t.planId === planId).sort((a, b) => a.order - b.order);
  const settled = (t: LoopTask | undefined) => t !== undefined && ((t.status === "done" && (t.pendingMerges ?? []).length === 0) || t.status === "skipped");
  return (
    mine.find(
      (t) => t.status === "ready" && t.acceptance.length > 0 && !t.withdrawn && t.dependsOn.every((d) => settled(mine.find((o) => o.id === d)))
    ) ?? null
  );
}

const live = (t: LoopTask) => !t.withdrawn;

/** The state a plan card shows. Tasks decide over the record's status once work has begun. */
export function planState(plan: LoopPlan, tasks: readonly LoopTask[]): PlanState {
  const mine = tasks.filter((t) => t.planId === plan.id && live(t));
  if (plan.status === "done") return "done";
  if (mine.some((t) => t.status === "needs-you")) return "needs-you";
  // A failure Arcadia's sandbox caused, or one stood down or accepted, doesn't make the plan stuck on the operator (notYours.ts).
  if (mine.some((t) => t.status === "failed" && !notYours(t.attempts.at(-1)))) return "stuck";
  // Every step finished and merged: done, even if the plan was paused on the way.
  // A step whose PRs still wait to merge isn't settled yet (src/loop/model.ts).
  if (mine.length > 0 && mine.every((t) => (t.status === "done" && (t.pendingMerges ?? []).length === 0) || t.status === "skipped")) return "done";
  // On the back burner: nothing of it starts until it comes back (src/loop/planBurner.ts).
  if (plan.parked) return "parked";
  // Otherwise a paused plan says so, even while a step runs: the loop starts no next step until Resume.
  if (plan.status === "paused" && !isHandLaunched(plan)) return "paused";
  if (mine.some((t) => t.status === "running")) return "running";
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
  // A paused plan always offers Resume, even when a step needs the operator.
  const paused = plan.status === "paused";
  // A parked plan is brought back first (src/loop/api.ts startPlanRefusal).
  if (plan.parked) return false;
  if (state === "done" || isHandLaunched(plan) || !(paused || state === "draft" || state === "up-next")) return false;
  const mine = tasks.filter((t) => t.planId === plan.id);
  if (!mine.some(live)) return false;
  // Approving needs criteria on every step (src/loop/model.ts setPlanStatus); an approved plan isn't approved again.
  return plan.status === "approved" || mine.every((t) => t.acceptance.length > 0);
}

/**
 * Why a plan that could otherwise start shows no Start, in plain words; null
 * when Start shows or the state explains itself (done, running, hand-launched).
 */
export function startBlock(plan: LoopPlan, state: PlanState, tasks: readonly LoopTask[]): string | null {
  if (canStart(plan, state, tasks)) return null;
  if (plan.parked && state === "parked") return "On the back burner. It comes back by itself, and you'll get a ping when it does.";
  if (state === "done" || isHandLaunched(plan) || !(plan.status === "paused" || state === "draft" || state === "up-next")) return null;
  const mine = tasks.filter((t) => t.planId === plan.id && live(t)).sort((a, b) => a.order - b.order);
  if (mine.length === 0) return `No steps yet. Ask ${coordinatorName()} to add steps to this plan.`;
  const bare = mine.findIndex((t) => t.acceptance.length === 0);
  if (bare >= 0) return `Step ${bare + 1} has no "done when" yet. Ask ${coordinatorName()} to add one, then Start.`;
  return null;
}

export function startWord(plan: Pick<LoopPlan, "status">): string {
  return plan.status === "paused" ? "Resume" : "Start";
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
      return at >= 0 ? `Paused · step ${at + 1} of ${mine.length}` : `Paused · ${steps}`;
    case "parked":
      return `Back burner · ${steps}`;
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
 * Plans by group, in the queue's order inside each (priority, approval, creation).
 * Hand-launched plans with nothing left to do are left out: their work shows
 * where it was started (the conversation, the board).
 */
export function groupPlans(plans: readonly LoopPlan[], tasks: readonly LoopTask[]): Record<PlanGroup, GroupedPlan[]> {
  const out: Record<PlanGroup, GroupedPlan[]> = { "needs-you": [], running: [], "up-next": [], done: [] };
  // Each group reads in the queue's order, so Up next is the order Autopilot takes.
  const sorted = inQueueOrder(plans);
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

/** Focus's plan lines for one project: drafts waiting for the operator's Start, how many run now, and the next in the queue. */
export function planCounts(project: { plans: readonly LoopPlan[]; tasks: readonly LoopTask[] }): {
  toStart: { id: string; title: string }[];
  running: number;
  next: { id: string; title: string; paused: boolean }[];
  finished: { count: number; latest: { id: string; title: string; at: string }[] };
} {
  const groups = groupPlans(project.plans, project.tasks);
  const toStart = groups["needs-you"]
    .filter(({ plan, state }) => state === "draft" && canStart(plan, state, project.tasks))
    .map(({ plan }) => ({ id: plan.id, title: plan.title }));
  // Started plans waiting their turn, in the order Autopilot takes them; at most 3 a project.
  const queued = planQueue(project.plans)
    .filter((plan) => {
      const state = planState(plan, project.tasks);
      return state === "up-next" || state === "paused";
    })
    .filter((plan) => plan.status === "approved" || plan.status === "paused")
    .map((plan) => ({ id: plan.id, title: plan.title, paused: plan.status === "paused" }));
  // Waiting plans first; paused ones follow so Focus can count them apart. At most 3 a project.
  const next = [...queued.filter((p) => !p.paused), ...queued.filter((p) => p.paused)].slice(0, 3);
  // A finished plan is a goal that was reached, once every step is done and merged. One whose steps were all skipped reached nothing.
  const reached = groups.done.flatMap(({ plan }) => {
    const steps = isHandLaunched(plan) ? [] : project.tasks.filter((t) => t.planId === plan.id && live(t) && t.status !== "skipped");
    const mine = steps.every((t) => t.status === "done" && !t.pendingMerges?.length) ? steps : [];
    const at = mine.map((t) => t.mergedAt ?? t.attempts.at(-1)?.endedAt ?? t.updatedAt).filter(Boolean).sort().at(-1);
    return at ? [{ id: plan.id, title: plan.title, at }] : [];
  }).sort((a, b) => b.at.localeCompare(a.at));
  // Hand-launched work (board, conversation, PR flow) isn't a plan the operator made: not counted as one.
  return { toStart, running: groups.running.filter(({ plan }) => !isHandLaunched(plan)).length, next, finished: { count: reached.length, latest: reached.slice(0, 5) } };
}

/** "2 up next", "2 up next, 1 paused" or "1 paused": paused plans aren't counted as waiting their turn. */
export function queueLine(plans: readonly { paused: boolean }[]): string {
  const paused = plans.filter((p) => p.paused).length;
  const ready = plans.length - paused;
  return [ready > 0 ? `${ready} up next` : "", paused > 0 ? `${paused} paused` : ""].filter(Boolean).join(", ");
}

/**
 * The project's last finished step (Zen Mode §5.4, "what finished"): its
 * title and when it finished, or null when nothing has. Finished means done;
 * the time is when its work merged, else its last attempt's end, else its
 * last update.
 */
export function lastFinished(tasks: readonly LoopTask[]): { title: string; at: string } | null {
  let best: { title: string; at: string } | null = null;
  for (const task of tasks) {
    if (task.status !== "done" || task.withdrawn) continue;
    const at = task.mergedAt ?? task.attempts.map((a) => a.endedAt ?? "").filter(Boolean).sort().at(-1) ?? task.updatedAt ?? "";
    if (at && (!best || at > best.at)) best = { title: task.title, at };
  }
  return best;
}
