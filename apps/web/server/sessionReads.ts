/**
 * The Sessions screen's reads, on a thread of their own: thousands of run
 * folders and agent logs, which can take seconds, and longer on a busy Mac.
 * Nothing else the app serves waits for them, and with the thread lost for
 * good the screen says so rather than read them in the app's own thread.
 */
import type { Worker } from "node:worker_threads";
import type { RunningReview, SessionsHours, SessionsView } from "../../../src/loop/sessionsView.ts";
import { shareNext } from "./readThread.ts";
import { createWorkerLine, spawnReader } from "./workerLine.ts";

export interface SessionAsk { stateDir: string; env: NodeJS.ProcessEnv; hours: SessionsHours; reviewing: RunningReview[] }
export type SessionAnswer = { value: SessionsView } | { error: string };

export interface SessionReads {
  read: (hours: SessionsHours) => Promise<SessionsView>;
  stop: () => void;
}

const STUCK_MS = 5 * 60_000;
/** Open pages ask every few seconds; one reading serves them all for this long. Zen shows the day live (client/sessionsNow.ts), and reading it again took 67 ms on the operator's Mac. */
const FRESH_MS = { 24: 4_000, 168: 15_000 };
/** An unchanged view still moves its period on this often. */
const SAME_MS = 10 * 60_000;

export function createSessionReads({ stateDir, env, log, reviewing = () => [], start = () => spawnReader("./sessionWorker.ts") }: { stateDir: string; /** The app alone knows which reviews run. */ reviewing?: () => RunningReview[]; env: NodeJS.ProcessEnv; log: (line: string) => void; start?: () => Worker }): SessionReads {
  const line = createWorkerLine<SessionAsk, SessionAnswer>({ name: "sessions reading thread", start, stuckMs: STUCK_MS, log });
  let last: Promise<unknown> = Promise.resolve();
  const reader = (hours: SessionsHours) => {
    let kept: { at: number; body: string; view: SessionsView } | null = null;
    const next = shareNext(() => {
      const turn = last.then(async () => {
        const got = await line.ask(() => ({ stateDir, env: { ...env }, hours, reviewing: reviewing() }));
        if ("error" in got) throw new Error(got.error);
        // Nothing new: the same view goes out again, so a page that has it is sent, and redraws, nothing.
        const body = JSON.stringify({ ...got.value, asOf: null });
        kept = { at: Date.now(), body, view: kept?.body === body && Date.parse(got.value.asOf) - Date.parse(kept.view.asOf) < SAME_MS ? kept.view : got.value };
        return kept.view;
      });
      last = turn.catch(() => undefined);
      return turn;
    });
    // While tokens are still being counted each read goes on with it.
    return () => (kept && !kept.view.counting && Date.now() - kept.at < FRESH_MS[hours] ? Promise.resolve(kept.view) : next());
  };
  const readers = { 24: reader(24), 168: reader(168) };
  return { read: (hours) => readers[hours](), stop: line.stop };
}
