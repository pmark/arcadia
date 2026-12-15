import { workState } from "./work.ts";
import type { ActiveTask, LoopTask, LoopSettings } from "../contract/operator.ts";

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
    items.push({
      id: task.id, title: task.title, persona: task.persona, state, pending,
      startedAt: running ? task.attempts.at(-1)?.startedAt : undefined,
      progress: running ? task.progress : undefined
    });
  }
  return items.sort((a, b) => Number(a.state === "review") - Number(b.state === "review"));
}
