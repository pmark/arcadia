/**
 * Runs the route replay (routeReplay.ts) on the operator's own press, from
 * Settings › Message filing. The replay runs in a child process, so nothing
 * the app serves waits for it, and it checks for extra cost before it sends
 * anything. Only its totals are kept. A score never turns automatic filing on.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { FilingShares, FilingTest } from "../src/contract/filingTest.ts";
import { OperatorError } from "../src/contract/operator.ts";
import { NOT_RUN } from "./routeReplay.ts";

export const FILING_TEST_LIMIT = 100;
const LONGEST_MS = 45 * 60_000;

/** The replay's totals, or the reason it stopped. */
export type ReplayRun = { out: string } | { problem: string };
type Kept = Omit<FilingTest, "limit" | "model">;

export function runReplay(stateDir: string, model: string, last: number): Promise<ReplayRun> {
  return new Promise((resolve) => {
    const script = fileURLToPath(new URL("./routeReplay.ts", import.meta.url));
    const loader = createRequire(import.meta.url).resolve("tsx");
    execFile(process.execPath, ["--import", loader, script, stateDir, "--model", model, "--last", String(last)], { timeout: LONGEST_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve({ out: stdout });
      const refused = stderr.split("\n").find((line) => line.startsWith(NOT_RUN));
      resolve({ problem: refused ? `Nothing was sent. ${refused.slice(NOT_RUN.length).trim()}` : error.killed || error.code === 143 ? "It took too long, so Arcadia stopped it." : "It stopped before it finished. Arcadia kept no score." });
    });
  });
}

export function createFilingTest(opts: { stateDir: string; file: string; model: string; run?: typeof runReplay; now?: () => Date }) {
  const now = opts.now ?? (() => new Date());
  const run = opts.run ?? runReplay;
  let running = false;
  // The last end this app saw, so a result that couldn't be saved is still shown.
  let ended: Kept | null = null;

  const read = (): Kept => {
    if (!running && ended) return ended;
    if (!existsSync(opts.file)) return { state: "never" };
    try {
      const kept = JSON.parse(readFileSync(opts.file, "utf8")) as Kept;
      // The app closed while it ran, so its child's answer went nowhere.
      return kept.state === "running" && !running ? { state: "failed", startedAt: kept.startedAt, problem: "Arcadia restarted before it finished. Arcadia kept no score." } : kept;
    } catch {
      return { state: "never" };
    }
  };
  const write = (kept: Kept) => {
    mkdirSync(dirname(opts.file), { recursive: true });
    writeFileSync(`${opts.file}.tmp`, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${opts.file}.tmp`, opts.file);
  };
  const view = (): FilingTest => ({ ...read(), limit: FILING_TEST_LIMIT, model: opts.model });

  return {
    view,
    running: () => running,
    /** Starts one test. A second press while it runs is refused, so nothing is sent twice. */
    start(): FilingTest {
      if (running) throw new OperatorError("conflict", "The filing test is already running.");
      const startedAt = now().toISOString();
      write({ state: "running", startedAt });
      running = true;
      void Promise.resolve()
        .then(() => run(opts.stateDir, opts.model, FILING_TEST_LIMIT))
        .then((result) => ("problem" in result ? { state: "failed" as const, problem: result.problem } : scores(result.out)))
        .catch(() => ({ state: "failed" as const, problem: "It stopped before it finished. Arcadia kept no score." }))
        .then((end) => write((ended = { ...end, startedAt, finishedAt: now().toISOString() })))
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
      return view();
    }
  };
}

function scores(out: string): Kept {
  const raw = JSON.parse(out) as { window: number; passes: boolean; projects: FilingShares & { modelFailures: number }; threads: FilingShares & { modelFailures: number; manuallyMoved: number } };
  const shares = ({ right, wrongButSure, asked }: FilingShares): FilingShares => ({ right, wrongButSure, asked });
  return {
    state: "done", messages: raw.window, projects: shares(raw.projects), threads: shares(raw.threads),
    threadsConfirmed: raw.threads.manuallyMoved, unanswered: raw.projects.modelFailures + raw.threads.modelFailures, passes: raw.passes
  };
}
