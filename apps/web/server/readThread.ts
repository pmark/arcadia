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
import type { Worker } from "node:worker_threads";
import type { LoopApi, ReadContext } from "../../../src/loop/api.ts";
import type { TriageView } from "../../../src/loop/triage.ts";
import type { WaitMemory } from "../../../src/loop/waitClock.ts";
import type { HostWorkPriority } from "../../../src/loop/workStatus.ts";
import { OperatorError, type DecisionCard, type Portfolio, type SystemWeather } from "../src/contract/operator.ts";
import { calculatePriority } from "./priority.ts";
import { createWorkerLine, spawnReader, ThreadLost } from "./workerLine.ts";

type CardQuery = NonNullable<Parameters<LoopApi["cardsWithWaitTiming"]>[0]>;
export type Read =
  | { kind: "priority"; launch: boolean }
  | { kind: "board" }
  | { kind: "cards"; query: CardQuery }
  | { kind: "triage"; launch: boolean; since: string | null }
  | { kind: "waits" }
  | { kind: "taskSession"; slug: string; taskId: string; attemptId?: string }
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
    case "taskSession": return api.taskSession(read.slug, read.taskId, { attemptId: read.attemptId });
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
  taskSession: (slug: string, taskId: string, attemptId?: string) => Promise<ReturnType<LoopApi["taskSession"]>>;
  /** Null when the thread is gone: the app's source then reads it in place. */
  portfolio: () => Promise<Portfolio | null>;
  weather: () => Promise<SystemWeather | null>;
  stop: () => void;
}

/** Far longer than any read takes, even on a very busy Mac: past it the thread is stuck, and a new one takes over. */
const STUCK_MS = 60_000;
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

/** Null on a loop that can't be read from another thread: everything is then read in place. */
export function createReadThread({ api: given, launch, sessions = false, asks = () => [], log, start = () => spawnReader("./readWorker.ts") }: {
  api: object; launch: boolean; sessions?: boolean; asks?: () => DecisionCard[]; log: (line: string) => void; start?: () => Worker;
}): ReadThread | null {
  const api = given as LoopApi;
  if (!api.readContext || !api.adoptWaits || !api.boardAsStored || !api.refreshIsDue) return null;
  const line = createWorkerLine<ReadAsk, ReadAnswer>({ name: "reading thread", start, stuckMs: STUCK_MS, log });
  const ask = (read: Read, refreshed: boolean): Promise<ReadAnswer> =>
    line.ask(() => ({ context: api.readContext(), read, refreshed, asks: isSourceRead(read) ? asks() : [] }));

  const refresh = () => {
    // The first look on the day a step comes back already offers it.
    try {
      api.refreshDue();
    } catch {
      // Another write holds the board. The next read brings the step back.
    }
  };

  const answer = async (read: Read): Promise<unknown> => {
    if (line.stopped()) throw new Error("The app is closing.");
    let got: ReadAnswer;
    try {
      got = await ask(read, false);
      if ("refreshDue" in got) {
        refresh();
        got = await ask(read, true);
      }
    } catch (error) {
      if (!(error instanceof ThreadLost) || line.stopped()) throw error;
      // A thread lost while it wrote the wait history may have left its lock, which would hold up the app here.
      // The next observation, half a minute later, carries on.
      if (read.kind === "waits" && !line.gaveUp()) throw error;
      if (read.kind === "taskSession") throw new OperatorError("unavailable", "The conversation reader stopped. Try opening the conversation again.");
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
    let queue = lines.get(key);
    if (!queue) lines.set(key, queue = { share: shareNext(() => inTurn(read)), open: 0 });
    queue.open += 1;
    try {
      return await queue.share() as T;
    } finally {
      queue.open -= 1;
      if (queue.open === 0) lines.delete(key);
    }
  };

  return {
    priority: () => shared({ kind: "priority", launch }),
    board: () => shared({ kind: "board" }),
    cards: (query) => shared({ kind: "cards", query }),
    triage: (since) => shared({ kind: "triage", launch, since: since ?? null }),
    observeWaits: () => shared({ kind: "waits" }),
    taskSession: (slug, taskId, attemptId) => shared({ kind: "taskSession", slug, taskId, attemptId }),
    portfolio: () => shared({ kind: "portfolio", sessions }),
    weather: () => shared({ kind: "weather", sessions }),
    stop: line.stop
  };
}
