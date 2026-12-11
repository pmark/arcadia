/**
 * The loop timer: runs a tick, waits, repeats. It holds no state of its own;
 * every rail is in the tick (the env flag, config enabled, the OFF switch,
 * the caps and the spend guard), so a timer running while the loop is off
 * does nothing. Overlapping timers are safe, because the tick lock lets one
 * tick run at a time.
 */
import type { TickReport } from "./tick.js";

export interface TimerOptions {
  intervalMinutes: number;
  tick: () => Promise<TickReport>;
  log: (line: string) => void;
  /** Resolves after ms, or early when the timer is stopped. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  /** Stop after this many ticks (tests and one-shot runs). */
  maxTicks?: number;
  now?: () => Date;
}

export function summarizeTick(report: TickReport): string {
  if (report.gate !== "on" && report.projects.length === 0) return `off (${report.reason ?? report.gate})`;
  const parts = report.projects.map((project) => `${project.project}: ${project.started ? `started ${project.started.persona}` : project.skipped ?? "idle"}`);
  if (report.batch) parts.push(`digest "${report.batch.headline}"`);
  return `${report.gate}${report.reason ? ` (${report.reason})` : ""}; ${parts.join("; ") || "no projects"}`;
}

const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    resolve();
  }, { once: true });
});

export async function runLoopTimer(options: TimerOptions): Promise<number> {
  if (!Number.isFinite(options.intervalMinutes) || options.intervalMinutes < 1 || options.intervalMinutes > 1440) throw new Error("The interval must be between 1 and 1440 minutes.");
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => new Date());
  let ticks = 0;
  while (!options.signal.aborted) {
    try {
      options.log(`${now().toISOString()} ${summarizeTick(await options.tick())}`);
    } catch (error) {
      // One bad tick never stops the timer.
      options.log(`${now().toISOString()} tick failed: ${(error as Error).message}`);
    }
    ticks += 1;
    if (options.maxTicks !== undefined && ticks >= options.maxTicks) break;
    await sleep(options.intervalMinutes * 60_000, options.signal);
  }
  return ticks;
}
