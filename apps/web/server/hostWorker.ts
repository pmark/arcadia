// The thread side of hostReads.ts. It only reads.
import { parentPort } from "node:worker_threads";
import { LoopApi } from "../../../src/loop/api.ts";
import { livePendingAskReader } from "./agentAsks.ts";
import type { HostAnswer, HostAsk } from "./hostReads.ts";

function answer(ask: HostAsk): HostAnswer {
  try {
    return { value: ask.kind === "asks" ? livePendingAskReader() : new LoopApi(ask.stateDir, ask.env).wayStatus() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// The app sends one at a time and waits for its answer.
parentPort!.on("message", (ask: HostAsk) => parentPort!.postMessage(answer(ask)));
