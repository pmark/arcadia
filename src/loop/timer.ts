/**
 * The loop timer: runs a tick, waits, repeats. It holds no state of its own;
 * every rail is in the tick (the env flag, config enabled, the OFF switch,
 * the caps and the spend guard), so a timer running while the loop is off
 * does nothing. Overlapping timers are safe, because the tick lock lets one
 * tick run at a time.
 *
 * The process keeps the code it started on, so a fix merged later did nothing
 * until somebody restarted it. `newCode` ends the timer, between ticks only,
 * when its checkout has moved on; `loop run` then starts it again.
 */
import { execFile } from "node:child_process";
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
  /** Asked after each wait: the newer commit to run, or null. A commit ends the timer before its next tick. */
  newCode?: () => Promise<string | null>;
  /** Told which commit ended the timer. */
  onNewCode?: (commit: string) => void;
}

type Git = (args: string[]) => Promise<string | null>;

/** What the timer runs; a move that touches none of it (docs, the web app) needs no restart. */
const TIMER_CODE = ["src", "packages", "package.json", "pnpm-lock.yaml", ":(exclude,glob)**/*.md"];

/** Answers whether `root` has moved to code newer than the commit it is on now. Never yes when git can't say. */
export async function watchCode(root: string, git: Git = gitIn(root)): Promise<() => Promise<string | null>> {
  const started = await git(["rev-parse", "HEAD"]);
  return async () => {
    if (!started) return null;
    const head = await git(["rev-parse", "HEAD"]);
    if (!head || head === started) return null;
    const changed = await git(["diff", "--name-only", started, head, "--", ...TIMER_CODE]);
    return changed ? head : null;
  };
}

/** A git answer, trimmed, or null when git failed. */
function gitIn(root: string): Git {
  return (args) => new Promise((resolve) => execFile("git", args, { cwd: root, encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout.trim())));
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
    if (options.signal.aborted) break;
    const commit = (await options.newCode?.().catch(() => null)) ?? null;
    if (commit) {
      options.log(`${now().toISOString()} starting again to run ${commit.slice(0, 7)}`);
      options.onNewCode?.(commit);
      break;
    }
  }
  return ticks;
}
