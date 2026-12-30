// The thread side of readThread.ts. It leaves the board alone: a change that came due is reported back, and the app makes it.
import { parentPort } from "node:worker_threads";
import { LoopApi } from "../../../src/loop/api.ts";
import { answerRead, type ReadAnswer, type ReadAsk } from "./readThread.ts";

/** Records that can't be read are never due: the read then reports them as unread, as it does in place. */
function refreshIsDue(api: LoopApi): boolean {
  try {
    return api.refreshIsDue();
  } catch {
    return false;
  }
}

parentPort!.on("message", ({ context, read, refreshed }: ReadAsk) => {
  const answer = (value: ReadAnswer) => parentPort!.postMessage(value);
  try {
    const api = new LoopApi(context.stateDir, context.env, () => context.now);
    api.adoptWaits(context.waits);
    const onBoard = read.kind === "priority" || read.kind === "board";
    answer(onBoard && !refreshed && refreshIsDue(api) ? { refreshDue: true } : { value: answerRead(api, read) });
  } catch (error) {
    // Rebuilt from its message: some system errors can't be copied between threads.
    answer({ error: error instanceof Error ? error.message : String(error) });
  }
});
