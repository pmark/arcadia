import { triageLevels } from "../../../src/loop/triage.ts";
import { rankReadyWork } from "../../../src/loop/workPriority.ts";
import { withWorkStatus, type HostWorkPriority } from "../../../src/loop/workStatus.ts";
import type { LoopApiLike } from "./loopSource.ts";

/**
 * The shared order Zen, Project and Focus read (GET /work-priority). Reads only. It reads and compares every record
 * twice (readWorkSnapshot), without a pause, so the app runs it on a thread of its own (priorityThread.ts).
 */
export function calculatePriority(api: LoopApiLike, launch: boolean): HostWorkPriority | null {
  const snapshot = api.workSnapshot?.();
  if (!snapshot) return null;
  const { projects, historyReadable } = snapshot;
  const items = projects.flatMap((project) => project.items).filter((item) => launch || item.move !== "check-launch");
  const sorted = api.triagePass?.(snapshot, launch) ?? null;
  const priority = rankReadyWork(items, projects.flatMap((project) => project.served), historyReadable, sorted ? triageLevels(sorted) : undefined);
  return { ...withWorkStatus(priority, snapshot), ...(api.focusChoice && api.setFocusChoice ? { focusChoice: api.focusChoice() } : {}) };
}
