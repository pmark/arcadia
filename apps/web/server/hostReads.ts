/**
 * Reads of the whole workspace, on a thread of their own: the pending Agent
 * Asks, from a database that can be over a gigabyte, and the Arcadia Way
 * report, which looks through every Project's folder. On a busy Mac either can
 * take from seconds to over a minute, so they share a thread apart from the
 * pages' (readThread.ts) and hold up neither those nor anything else.
 */
import type { Worker } from "node:worker_threads";
import type { AgentAskPendingItem } from "../../../src/commands/agentAsk.ts";
import type { WayStatus } from "../../../src/projects/wayDrift.ts";
import { shareNext } from "./readThread.ts";
import { createWorkerLine, spawnReader, ThreadLost } from "./workerLine.ts";

export type HostAsk = { kind: "asks" } | { kind: "way"; stateDir: string; env: NodeJS.ProcessEnv };
export type HostAnswer = { value: unknown } | { error: string };

export interface HostReads {
  pendingAsks: () => Promise<AgentAskPendingItem[]>;
  way: () => Promise<WayStatus>;
  stop: () => void;
}

/** A database read of 79 seconds has been seen on a very busy Mac (2026-12-30), and it did finish. */
const STUCK_MS = 5 * 60_000;

/** `inPlace` answers on the app's own thread, once this one has been lost too often to try again. */
export function createHostReads({ stateDir, env, inPlace, log, start = () => spawnReader("./hostWorker.ts") }: {
  stateDir: string; env: NodeJS.ProcessEnv; inPlace: { pendingAsks: () => AgentAskPendingItem[]; way: () => WayStatus }; log: (line: string) => void; start?: () => Worker;
}): HostReads {
  const line = createWorkerLine<HostAsk, HostAnswer>({ name: "workspace reading thread", start, stuckMs: STUCK_MS, log });
  let last: Promise<unknown> = Promise.resolve();
  const read = <T>(ask: HostAsk, here: () => T): (() => Promise<T>) => shareNext(() => {
    const turn = last.then(async () => {
      let got: HostAnswer;
      try {
        got = await line.ask(() => ask);
      } catch (error) {
        if (!(error instanceof ThreadLost) || line.stopped() || !line.gaveUp()) throw error;
        return here();
      }
      if ("error" in got) throw new Error(got.error);
      return got.value as T;
    });
    last = turn.catch(() => undefined);
    return turn;
  });
  return {
    pendingAsks: read({ kind: "asks" }, inPlace.pendingAsks),
    way: read({ kind: "way", stateDir, env: { ...env } }, inPlace.way),
    stop: line.stop
  };
}
