// The thread side of sessionReads.ts. It keeps one reader, which remembers what it has counted.
import { parentPort } from "node:worker_threads";
import { SessionsReader } from "../../../src/loop/sessionsView.ts";
import type { SessionAnswer, SessionAsk } from "./sessionReads.ts";

let reader: SessionsReader | null = null;

function answer(ask: SessionAsk): SessionAnswer {
  try {
    reader ??= new SessionsReader({ stateDir: ask.stateDir, env: ask.env });
    return { value: reader.read(ask.hours, ask.reviewing) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// The app sends one at a time and waits for its answer.
parentPort!.on("message", (ask: SessionAsk) => parentPort!.postMessage(answer(ask)));
