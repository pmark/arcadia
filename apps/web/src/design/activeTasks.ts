import { workState } from "./work.ts";
import type { ActiveTask, LoopTask, LoopSettings, RecentTask } from "../contract/operator.ts";

/** A finished worker can still have work awaiting merge. A resumed worker can have an older merge time. */
export function activeTasks(tasks: LoopTask[], settings?: LoopSettings): ActiveTask[] {
  const items: ActiveTask[] = [];
  for (const task of tasks) {
    if (task.withdrawn) continue;
    const state = workState(task, settings);
    if (state !== "working" && state !== "stuck" && state !== "review") continue;
    const running = state !== "review";
    const pending = task.mergedAt ? [] : (task.pendingMerges ?? []);
    if (!running && !pending.length) continue;
    const attempt = task.attempts.at(-1);
    items.push({
      id: task.id, title: task.title, persona: task.persona, state, pending,
      startedAt: running ? attempt?.startedAt : undefined,
      progress: running ? task.progress : undefined,
      activeAt: running ? task.activeAt : undefined,
      lastOutput: running ? task.lastOutput : undefined,
      session: attempt ? !!attempt.sessionId : undefined,
      launchedBy: attempt?.launchedBy,
      attemptId: attempt?.id
    });
  }
  return items.sort((a, b) => Number(a.state === "review") - Number(b.state === "review"));
}

/** How far back Activity's "Recent" looks, and how many rows a Project gives it. */
export const RECENT_HOURS = 24;
export const RECENT_PER_PROJECT = 5;

/**
 * Tasks whose latest attempt ended in the last RECENT_HOURS, newest first, at
 * most RECENT_PER_PROJECT: what moved. Running tasks are Active work, not here.
 */
export function recentTasks(tasks: LoopTask[], now = Date.now()): RecentTask[] {
  const since = now - RECENT_HOURS * 3_600_000;
  const items: RecentTask[] = [];
  for (const task of tasks) {
    if (task.withdrawn || task.status === "running") continue;
    const attempt = task.attempts.at(-1);
    if (!attempt?.endedAt || !attempt.outcome) continue;
    const ended = Date.parse(attempt.endedAt);
    if (!Number.isFinite(ended) || ended < since || ended > now + 60_000) continue;
    items.push({
      id: task.id,
      planId: task.planId,
      title: task.title,
      persona: task.persona,
      outcome: attempt.outcome,
      startedAt: attempt.startedAt,
      endedAt: attempt.endedAt,
      summary: attempt.summary,
      links: attempt.links,
      session: !!attempt.sessionId,
      launchedBy: attempt.launchedBy
    });
  }
  return items.sort((a, b) => b.endedAt.localeCompare(a.endedAt)).slice(0, RECENT_PER_PROJECT);
}

/** How often each stopped task (failed, or waiting on the operator) has failed. Asking a question is no failure, and neither is running out of the agent's usage or a deployment that runs on the host. */
export function triesOf(tasks: LoopTask[]): Record<string, number> {
  const stopped = tasks.filter((task) => !task.withdrawn && (task.status === "failed" || task.status === "needs-you"));
  return Object.fromEntries(stopped.map((task) => [task.id, task.attempts.filter((attempt) => attempt.outcome === "failed" && !(attempt as { usageLimited?: unknown }).usageLimited && !(attempt as { hostDeploy?: unknown }).hostDeploy).length]));
}

/**
 * The one "working" number (issue 3990): workers running now, by Active
 * work's rule (a stalled one is stuck, not working). Focus's header and calm
 * line, Active work and the menu all say this, never a count of board steps,
 * which misses work started from a plan or a conversation. An older host
 * without active tasks gives its running count. A paused project's running
 * worker still counts: pausing stops new starts, not a worker already on its
 * task, and Active work lists that worker as working, so the menu and Focus
 * say the same number as the panel the operator can open.
 */
export function workingNow(projects: readonly { activeTasks?: readonly Pick<ActiveTask, "state">[]; counts: { running?: number } }[]): { working: number; projects: number } {
  const each = projects.map((p) => (p.activeTasks ? p.activeTasks.filter((t) => t.state === "working").length : (p.counts.running ?? 0)));
  return { working: each.reduce((sum, n) => sum + n, 0), projects: each.filter(Boolean).length };
}
