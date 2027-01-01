import { triageLevels } from "../../../src/loop/triage.ts";
import { rankReadyWork } from "../../../src/loop/workPriority.ts";
import { withWorkStatus, type HostWorkPriority } from "../../../src/loop/workStatus.ts";
import type { LoopApiLike } from "./loopSource.ts";

/**
 * The shared order Zen, Project and Focus read (GET /work-priority). Reads only. It reads and compares every record
 * twice (readWorkSnapshot), without a pause, so the app runs it on a thread of its own (readThread.ts).
 */
export function calculatePriority(api: LoopApiLike, launch: boolean): HostWorkPriority | null {
  const snapshot = api.workSnapshot?.();
  if (!snapshot) return null;
  const { projects, historyReadable } = snapshot;
  const items = projects.flatMap((project) => project.items).filter((item) => launch || item.move !== "check-launch");
  const sorted = api.triagePass?.(snapshot, launch) ?? null;
  const priority = rankReadyWork(items, projects.flatMap((project) => project.served), historyReadable, sorted ? triageLevels(sorted) : undefined);
  const shared = withWorkStatus(priority, snapshot);
  return { ...shared, ...nextOf(api, shared.ranked), ...(api.focusChoice && api.setFocusChoice ? { focusChoice: api.focusChoice() } : {}) };
}

/** The next step screen's sorting of the same order. It is extra: when it can't be read, the order still goes out without it. */
function nextOf(api: LoopApiLike, ranked: HostWorkPriority["ranked"]): Pick<HostWorkPriority, "next"> {
  try {
    return api.nextSteps ? { next: api.nextSteps(ranked) } : {};
  } catch (error) {
    console.error("The next step couldn't be worked out.", error);
    return {};
  }
}
