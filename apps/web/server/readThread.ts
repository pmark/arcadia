/**
 * The app's heaviest reads, on a thread of their own so the app keeps
 * answering everything else meanwhile: the home screen's order (priority.ts),
 * the Focus Board, the cards, triage and the wait observation, which read and
 * compare every record twice (src/loop/workSnapshot.ts readWorkSnapshot), and
 * the portfolio and its weather, which every page reads and which also look at
 * each running worker's files.
 *
 * The thread never writes the board. When a parked step's time or a plan
 * step's turn has come, it says so, the app writes the board as it always did,
 * and the thread reads again. What it does write keeps its own record and is
 * safe beside other writers: the wait history, and, as these reads always did,
 * a running worker's CPU sample (src/loop/busy.ts) and the milestone events
 * (src/loop/visionCheckpoint.ts, under a file lock).
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import type { LoopApi, ReadContext } from "../../../src/loop/api.ts";
import type { TriageView } from "../../../src/loop/triage.ts";
import type { WaitMemory } from "../../../src/loop/waitClock.ts";
import type { HostWorkPriority } from "../../../src/loop/workStatus.ts";
import { OperatorError, type DecisionCard, type Portfolio, type SystemWeather } from "../src/contract/operator.ts";
import { calculatePriority } from "./priority.ts";

type CardQuery = NonNullable<Parameters<LoopApi["cardsWithWaitTiming"]>[0]>;
export type Read =
  | { kind: "priority"; launch: boolean }
  | { kind: "board" }
  | { kind: "cards"; query: CardQuery }
  | { kind: "triage"; launch: boolean; since: string | null }
  | { kind: "waits" }
  | SourceRead;
/** Reads the app's own source makes (loopSource.ts), so the thread keeps one of its own (readWorker.ts). */
export type SourceRead = { kind: "portfolio" | "weather"; sessions: boolean };
export const isSourceRead = (read: Read): read is SourceRead => read.kind === "portfolio" || read.kind === "weather";
/** `asks`: the Agent Ask cards as the app shows them now, for the reads that count them. */
export type ReadAsk = { context: ReadContext; read: Read; refreshed: boolean; asks: DecisionCard[] };
export type ReadAnswer = { refreshDue: true } | { value: unknown } | { error: string; code?: OperatorError["code"] };

/** One read, the same on the thread and in place. The board must already be up to date. */
export function answerRead(api: LoopApi, read: Exclude<Read, SourceRead>): unknown {
  switch (read.kind) {
    case "priority": return calculatePriority(api, read.launch);
    case "board": return api.boardAsStored();
    case "cards": return api.cardsWithWaitTiming(read.query);
    case "triage": return api.triage(undefined, read.launch, read.since);
    case "waits":
      api.observeRequestWaits();
      return api.readContext().waits;
  }
}

export interface ReadThread {
  priority: () => Promise<HostWorkPriority | null>;
  board: () => Promise<ReturnType<LoopApi["board"]>>;
  cards: (query: CardQuery) => Promise<ReturnType<LoopApi["cardsWithWaitTiming"]>>;
  triage: (since?: string | null) => Promise<TriageView | null>;
  observeWaits: () => Promise<void>;
  /** Null when the thread is gone: the app's source then reads it in place. */
  portfolio: () => Promise<Portfolio | null>;
  weather: () => Promise<SystemWeather | null>;
  stop: () => void;
}

/** Far longer than any read takes, even on a very busy Mac: past it the thread is stuck, and a new one takes over. */
const STUCK_MS = 60_000;
/** After this many threads lost in a row the app reads in place, as it did before it had a thread. */
const MAX_LOST = 3;

/** The thread went away, which says nothing about the records. */
class ThreadLost extends Error {}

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
  const entry = new URL("./readWorker.ts", import.meta.url).href;
  const thread = new Worker(`import(${JSON.stringify(loader)}).then((api) => { api.register(); return import(${JSON.stringify(entry)}); });`, { eval: true, execArgv: [] });
  // The app may close while the thread is idle.
  thread.unref();
  return thread;
}

/** Null on a loop that can't be read from another thread: everything is then read in place. */
export function createReadThread({ api: given, launch, sessions = false, asks = () => [], log, start = spawn }: {
  api: object; launch: boolean; sessions?: boolean; asks?: () => DecisionCard[]; log: (line: string) => void; start?: () => Worker;
}): ReadThread | null {
  const api = given as LoopApi;
  if (!api.readContext || !api.adoptWaits || !api.boardAsStored || !api.refreshIsDue) return null;
  let stopped = false;
  let lost = 0;
  let thread: Worker | null = null;
  let waiting: { resolve: (answer: ReadAnswer) => void; reject: (error: Error) => void } | null = null;

  const ready = (): Worker => {
    if (thread) return thread;
    const started = start();
    const gone = (why: string) => {
      if (thread !== started) return;
      // The next read starts a new one.
      thread = null;
      lost += 1;
      if (!stopped) log(`The app's reading thread stopped (${why}).${lost >= MAX_LOST ? " It stopped too often, so the app reads in place until it restarts." : ""}`);
      waiting?.reject(new ThreadLost(why));
      waiting = null;
    };
    started.on("message", (answer: ReadAnswer) => {
      lost = 0;
      waiting?.resolve(answer);
      waiting = null;
    });
    started.on("error", (error) => gone(error.message));
    started.on("exit", (code) => gone(`exited, code ${code}`));
    return thread = started;
  };

  const ask = async (read: Read, refreshed: boolean): Promise<ReadAnswer> => {
    if (lost >= MAX_LOST) throw new ThreadLost("stopped too often");
    let to: Worker;
    try {
      to = ready();
    } catch (error) {
      lost += 1;
      throw new ThreadLost(error instanceof Error ? error.message : String(error));
    }
    const ask: ReadAsk = { context: api.readContext(), read, refreshed, asks: isSourceRead(read) ? asks() : [] };
    let stuck: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<ReadAnswer>((resolve, reject) => {
        waiting = { resolve, reject };
        to.postMessage(ask);
        stuck = setTimeout(() => void to.terminate(), STUCK_MS);
        stuck.unref();
      });
    } finally {
      clearTimeout(stuck);
    }
  };

  const refresh = () => {
    // The first look on the day a step comes back already offers it.
    try {
      api.refreshDue();
    } catch {
      // Another write holds the board. The next read brings the step back.
    }
  };

  const answer = async (read: Read): Promise<unknown> => {
    if (stopped) throw new Error("The app is closing.");
    let got: ReadAnswer;
    try {
      got = await ask(read, false);
      if ("refreshDue" in got) {
        refresh();
        got = await ask(read, true);
      }
    } catch (error) {
      if (!(error instanceof ThreadLost) || stopped) throw error;
      // A thread lost while it wrote the wait history may have left its lock, which would hold up the app here.
      // The next observation, half a minute later, carries on.
      if (read.kind === "waits" && lost < MAX_LOST) throw error;
      if (isSourceRead(read)) return null;
      // Slower for everyone else, but the operator still gets an answer.
      if (read.kind === "priority" || read.kind === "board") refresh();
      return answerRead(api, read);
    }
    if ("error" in got) throw got.code ? new OperatorError(got.code, got.error) : new Error(got.error);
    return "value" in got ? got.value : null;
  };

  // One read on the thread at a time, each given the clock and the wait memory as they are when its turn comes.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = (read: Read): Promise<unknown> => {
    const turn = last.then(async () => {
      if (read.kind !== "waits") return answer(read);
      // Taken over before the next turn starts: a board read right behind must not pair the new history with the old memory.
      try {
        api.adoptWaits(await answer(read) as WaitMemory);
      } catch (error) {
        api.adoptWaits(null);
        throw error;
      }
    });
    last = turn.catch(() => undefined);
    return turn;
  };

  // The same read asked by several clients at once is shared. An entry lives only while someone waits for it.
  const lines = new Map<string, { share: () => Promise<unknown>; open: number }>();
  const shared = async <T>(read: Read): Promise<T> => {
    const key = JSON.stringify(read);
    let line = lines.get(key);
    if (!line) lines.set(key, line = { share: shareNext(() => inTurn(read)), open: 0 });
    line.open += 1;
    try {
      return await line.share() as T;
    } finally {
      line.open -= 1;
      if (line.open === 0) lines.delete(key);
    }
  };

  // Started with the app, so it loads the same version of the code and the first look doesn't wait for it.
  try {
    ready();
  } catch (error) {
    log(`The app's reading thread didn't start: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    priority: () => shared({ kind: "priority", launch }),
    board: () => shared({ kind: "board" }),
    cards: (query) => shared({ kind: "cards", query }),
    triage: (since) => shared({ kind: "triage", launch, since: since ?? null }),
    observeWaits: () => shared({ kind: "waits" }),
    portfolio: () => shared({ kind: "portfolio", sessions }),
    weather: () => shared({ kind: "weather", sessions }),
    stop: () => {
      stopped = true;
      void thread?.terminate();
    }
  };
}
