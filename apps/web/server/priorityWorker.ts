// The thread side of priorityThread.ts. It only reads: a board change that came due is reported back, and the app makes it.
import { parentPort } from "node:worker_threads";
import { LoopApi } from "../../../src/loop/api.ts";
import type { PriorityAsk, PriorityAnswer } from "./priorityThread.ts";
import { calculatePriority } from "./priority.ts";

/** Records that can't be read are never due: the calculation then reports them as unread, as it does in place. */
function refreshIsDue(api: LoopApi): boolean {
  try {
    return api.refreshIsDue();
  } catch {
    return false;
  }
}

parentPort!.on("message", ({ stateDir, env, now, launch, refreshed }: PriorityAsk) => {
  const answer = (value: PriorityAnswer) => parentPort!.postMessage(value);
  try {
    // Made for this one read, so it holds no wait history of its own (WaitClock); nothing in the order uses that.
    const api = new LoopApi(stateDir, env, () => now);
    answer(!refreshed && refreshIsDue(api) ? { refreshDue: true } : { priority: calculatePriority(api, launch) });
  } catch (error) {
    // Rebuilt as a plain Error: some system errors can't be copied between threads.
    answer({ error: error instanceof Error ? error.message : String(error) });
  }
});
