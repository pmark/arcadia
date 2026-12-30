// The thread side of priorityThread.ts. It only reads: a board change that came due is reported back, and the app makes it.
import { parentPort } from "node:worker_threads";
import { LoopApi } from "../../../src/loop/api.ts";
import type { PriorityAsk, PriorityAnswer } from "./priorityThread.ts";
import { calculatePriority } from "./priority.ts";

parentPort!.on("message", ({ stateDir, env, now, launch, refreshed }: PriorityAsk) => {
  const answer = (value: PriorityAnswer) => parentPort!.postMessage(value);
  try {
    const api = new LoopApi(stateDir, env, () => now);
    answer(!refreshed && api.refreshIsDue() ? { refreshDue: true } : { priority: calculatePriority(api, launch) });
  } catch (error) {
    // Rebuilt as a plain Error: some system errors can't be copied between threads.
    answer({ error: error instanceof Error ? error.message : String(error) });
  }
});
