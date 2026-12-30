/**
 * A thread the app keeps for reading, and what happens when it is lost: the
 * next question starts a new one, and after three lost in a row it gives up
 * until the app restarts. One question at a time; the caller keeps the turns.
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

/** After this many threads lost in a row the app reads in place, as it did before it had a thread. */
const MAX_LOST = 3;

/** The thread went away, which says nothing about what it was reading. */
export class ThreadLost extends Error {}

export interface WorkerLine<Ask, Answer> {
  /** Rejects with ThreadLost when there is no thread to answer. */
  ask: (question: () => Ask) => Promise<Answer>;
  /** Too many were lost: every question is refused from now on. */
  gaveUp: () => boolean;
  stopped: () => boolean;
  stop: () => void;
}

/** Runs a TypeScript module beside this file on a thread of its own. */
export function spawnReader(module: string): Worker {
  // tsx is registered inside the thread first, as the usage poller's thread does (src/commands/worker.ts):
  // `--import` in a thread's execArgv doesn't install the loader there.
  const loader = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm/api")).href;
  const entry = new URL(module, import.meta.url).href;
  const thread = new Worker(`import(${JSON.stringify(loader)}).then((api) => { api.register(); return import(${JSON.stringify(entry)}); });`, { eval: true, execArgv: [] });
  // The app may close while the thread is idle.
  thread.unref();
  return thread;
}

/** Started at once, so it loads the same version of the code as the app and the first question doesn't wait for it. */
export function createWorkerLine<Ask, Answer>({ name, start, stuckMs, log }: { name: string; start: () => Worker; stuckMs: number; log: (line: string) => void }): WorkerLine<Ask, Answer> {
  let stopped = false;
  let lost = 0;
  let thread: Worker | null = null;
  let waiting: { resolve: (answer: Answer) => void; reject: (error: Error) => void } | null = null;

  const ready = (): Worker => {
    if (thread) return thread;
    const started = start();
    const gone = (why: string) => {
      if (thread !== started) return;
      // The next question starts a new one.
      thread = null;
      lost += 1;
      if (!stopped) log(`The app's ${name} stopped (${why}).${lost >= MAX_LOST ? " It stopped too often, so the app reads in place until it restarts." : ""}`);
      waiting?.reject(new ThreadLost(why));
      waiting = null;
    };
    started.on("message", (answer: Answer) => {
      lost = 0;
      waiting?.resolve(answer);
      waiting = null;
    });
    started.on("error", (error) => gone(error.message));
    started.on("exit", (code) => gone(`exited, code ${code}`));
    return thread = started;
  };

  try {
    ready();
  } catch (error) {
    log(`The app's ${name} didn't start: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    ask: async (question) => {
      if (stopped || lost >= MAX_LOST) throw new ThreadLost(stopped ? "the app is closing" : "stopped too often");
      let to: Worker;
      try {
        to = ready();
      } catch (error) {
        lost += 1;
        throw new ThreadLost(error instanceof Error ? error.message : String(error));
      }
      const asked = question();
      let stuck: ReturnType<typeof setTimeout> | undefined;
      try {
        return await new Promise<Answer>((resolve, reject) => {
          waiting = { resolve, reject };
          to.postMessage(asked);
          stuck = setTimeout(() => void to.terminate(), stuckMs);
          stuck.unref();
        });
      } finally {
        clearTimeout(stuck);
      }
    },
    gaveUp: () => lost >= MAX_LOST,
    stopped: () => stopped,
    stop: () => {
      stopped = true;
      void thread?.terminate();
    }
  };
}
