import { readAsks } from "./permit.js";
import type { LoopStore } from "./store.js";
import { waiterGone } from "./tick.js";
import type { WorkerLauncher } from "./types.js";

/**
 * How many permission questions a running worker is still waiting on, across every Project. An answered question, one
 * whose worker has ended and one nobody waits for any more don't count, so none of them can hold up what this gates.
 */
export function liveAskCount(store: Pick<LoopStore, "listProjectSlugs" | "readProject">, launcher: Pick<WorkerLauncher, "asksDir">): number {
  let live = 0;
  for (const slug of store.listProjectSlugs()) {
    try {
      for (const task of store.readProject(slug)?.tasks ?? []) {
        if (task.status !== "running") continue;
        for (const attempt of task.attempts) {
          if (attempt.endedAt || !attempt.workerId) continue;
          const dir = launcher.asksDir?.({ id: attempt.workerId });
          if (dir) live += readAsks(dir).filter((ask) => ask.answer === null && !waiterGone(dir, ask)).length;
        }
      }
    } catch {
      // A Project whose records can't be read right now holds nothing up; the others still count.
    }
  }
  return live;
}
