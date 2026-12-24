import path from "node:path";
import { asksDirOf, readAsks } from "./permit.js";
import type { LoopStore } from "./store.js";
import { waiterGone } from "./tick.js";

/**
 * How many permission questions a running worker is still waiting on, across every Project. An answered question, one
 * whose worker has ended and one nobody waits for any more don't count, so none of them can hold up what this gates.
 * It reads the shared runs folder, so workers started by `loop run` count as well as the app's own.
 */
export function liveAskCount(store: Pick<LoopStore, "stateDir" | "listProjectSlugs" | "readProject">): number {
  let live = 0;
  for (const slug of store.listProjectSlugs()) {
    try {
      for (const task of store.readProject(slug)?.tasks ?? []) {
        if (task.status !== "running") continue;
        for (const attempt of task.attempts) {
          if (attempt.endedAt || !attempt.workerId || !/^[A-Za-z0-9_-]+$/.test(attempt.workerId)) continue;
          const dir = asksDirOf(path.join(store.stateDir, "runs", attempt.workerId));
          live += readAsks(dir).filter((ask) => ask.answer === null && !waiterGone(dir, ask)).length;
        }
      }
    } catch {
      // A Project whose records can't be read right now holds nothing up; the others still count.
    }
  }
  return live;
}
