/**
 * The home screen's order (priority.ts), worked out on a thread of its own so
 * the app keeps answering everything else meanwhile.
 *
 * The thread only reads. When a parked step's time or a plan step's turn has
 * come, it says so, the app writes the board as it always did, and the thread
 * calculates again.
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import type { HostWorkPriority } from "../../../src/loop/workStatus.ts";
import type { LoopApiLike } from "./loopSource.ts";

export type PriorityAsk = { stateDir: string; env: NodeJS.ProcessEnv; now: Date; launch: boolean; refreshed: boolean };
export type PriorityAnswer = { refreshDue: true } | { priority: HostWorkPriority | null } | { error: string };

export interface PriorityThread {
  read: () => Promise<HostWorkPriority | null>;
  stop: () => void;
}

/**
 * One calculation at a time. A request that arrives while one runs shares the next with every other such request:
 * the running one may have read the records before a change that this request must see, such as the operator's own answer.
 */
export function shareNext<T>(run: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  let next: Promise<T> | null = null;
  const start = (): Promise<T> => {
    running = run().finally(() => { running = null; });
    return running;
  };
  return () => {
    // Checked first: between one ending and the next starting, nothing runs, and a third must not start beside it.
    if (next) return next;
    if (!running) return start();
    const again = () => {
      next = null;
      return start();
    };
    return next = running.then(again, again);
  };
}

function spawn(): Worker {
  // tsx is registered inside the thread first, as the usage poller's thread does (src/commands/worker.ts):
  // `--import` in a thread's execArgv doesn't install the loader there.
  const loader = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm/api")).href;
  const entry = new URL("./priorityWorker.ts", import.meta.url).href;
  const thread = new Worker(`import(${JSON.stringify(loader)}).then((api) => { api.register(); return import(${JSON.stringify(entry)}); });`, { eval: true, execArgv: [] });
  // The app may close while the thread is idle.
  thread.unref();
  return thread;
}

/** Null on a loop that can't be read from another thread: the order is then calculated in place. */
export function createPriorityThread({ api, launch, log }: { api: LoopApiLike; launch: boolean; log: (line: string) => void }): PriorityThread | null {
  if (!api.readContext || !api.refreshIsDue || !api.refreshDue) return null;
  let stopped = false;
  let thread: Worker | null = null;
  let waiting: { resolve: (answer: PriorityAnswer) => void; reject: (error: Error) => void } | null = null;
  const ready = (): Worker => {
    if (thread) return thread;
    const started = spawn();
    const lost = (error: Error) => {
      if (thread !== started) return;
      // The next read starts a new one.
      thread = null;
      if (!stopped) log(`The thread that orders the home screen stopped: ${error.message}`);
      waiting?.reject(error);
      waiting = null;
    };
    started.on("message", (answer: PriorityAnswer) => {
      waiting?.resolve(answer);
      waiting = null;
    });
    started.on("error", lost);
    started.on("exit", (code) => lost(new Error(`it exited (code ${code})`)));
    return thread = started;
  };
  const ask = (refreshed: boolean) => new Promise<PriorityAnswer>((resolve, reject) => {
    if (stopped) throw new Error("The app is closing.");
    const to = ready();
    waiting = { resolve, reject };
    to.postMessage({ ...api.readContext!(), launch, refreshed } satisfies PriorityAsk);
  });
  const calculate = async (): Promise<HostWorkPriority | null> => {
    let answer = await ask(false);
    if ("refreshDue" in answer) {
      // The first look on the day a step comes back already offers it.
      try {
        api.refreshDue!();
      } catch {
        // Another write holds the board. The next read brings the step back.
      }
      answer = await ask(true);
    }
    if ("priority" in answer) return answer.priority;
    throw new Error("error" in answer ? answer.error : "The order couldn't be calculated.");
  };
  // Started with the app, so it loads the same version of the code and the first look doesn't wait for it.
  try {
    ready();
  } catch (error) {
    log(`The thread that orders the home screen didn't start: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    read: shareNext(calculate),
    stop: () => {
      stopped = true;
      void thread?.terminate();
    }
  };
}
