/**
 * The app restarting itself to run newly merged code (operator, 2026-12-11:
 * "Restart itself when idle").
 *
 * When the PR flow fast-forwards the app's own checkout and the move touches
 * code (not only docs), the app waits until nothing is in flight (no review
 * running, no sweep), installs and builds the new code, then exits with
 * RESTART_EXIT_CODE. `arcadia loop serve` with ARCADIA_APP_SELF_RESTART=1
 * runs the app as a child and starts it again on that code, with the same
 * command and environment. A failed install or build keeps the old app
 * running and says why; the next update tries again.
 */
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";

/** The exit code that asks the supervising `loop serve` to start the app again. */
export const RESTART_EXIT_CODE = 75;
/** Set by the supervisor on its child; without it the app never exits to restart. */
export const SUPERVISED_ENV = "ARCADIA_SERVE_SUPERVISED";

/** Changed paths that need the app restarted to take effect (docs alone don't). */
export function needsRestart(changed: string[]): boolean {
  return changed.some((f) => !/\.(md|mdx|txt)$/i.test(f) && /^(src|apps|packages|scripts)\//.test(f) || /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig[^/]*\.json)$/.test(f));
}

type Run = (cmd: string, args: string[], cwd: string, timeoutMs: number) => Promise<{ ok: boolean; out: string }>;

const run: Run = (cmd, args, cwd, timeoutMs) =>
  new Promise((resolve) =>
    execFile(cmd, args, { cwd, encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: `${stdout ?? ""}${stderr ?? ""}`.trim() })
    )
  );

export interface SelfRestartOptions {
  /** The app's own checkout (repository root). */
  root: string;
  /** True while something would be lost by exiting now (a review running, a sweep in flight). */
  busy: () => boolean;
  /** Closes the server and exits with RESTART_EXIT_CODE; tests replace it. */
  exit: () => void;
  log: (line: string) => void;
  /** How often to check for idle once a restart is due. */
  everyMs?: number;
  run?: Run;
}

export interface SelfRestart {
  /** The app's own checkout. */
  root: string;
  /** This path is the app's own checkout. */
  owns(repoPath: string): boolean;
  /** Told about each fast-forward of a checkout; acts only on the app's own. */
  moved(repoPath: string, from: string, to: string): Promise<void>;
  /** The commit a restart is waiting to run, if any. */
  pending(): string | null;
  stop(): void;
}

export function createSelfRestart(opts: SelfRestartOptions): SelfRestart {
  const exec = opts.run ?? run;
  const same = (a: string, b: string) => {
    try {
      return realpathSync(a) === realpathSync(b);
    } catch {
      return a === b;
    }
  };
  let due: string | null = null;
  let working = false;
  /** The commit already installed and built, so a busy app waits without building again. */
  let built: string | null = null;
  const timer = setInterval(() => void attempt(), opts.everyMs ?? 30_000);
  timer.unref?.();

  async function attempt(): Promise<void> {
    if (!due || working || opts.busy()) return;
    working = true;
    const target = due;
    try {
      if (built === target) {
        opts.log(`App: restarting to run ${target.slice(0, 7)}.`);
        opts.exit();
        return;
      }
      opts.log(`App: installing and building ${target.slice(0, 7)} before restarting.`);
      const install = await exec("pnpm", ["install", "--frozen-lockfile"], opts.root, 10 * 60_000);
      const build = install.ok ? await exec("pnpm", ["--filter", "arcadia-web", "build"], opts.root, 10 * 60_000) : install;
      if (!install.ok || !build.ok) {
        // Keep serving the old code; the next update tries again. A newer update that arrived meanwhile stays due.
        if (due === target) due = null;
        opts.log(`App: not restarting; ${install.ok ? "the build" : "pnpm install"} failed: ${(build.out.split("\n").filter(Boolean).at(-1) ?? "no output").slice(0, 300)}`);
        return;
      }
      built = target;
      // A newer commit pulled during the build waits for its own install and build.
      if (due !== target) return;
      if (opts.busy()) return; // something started while building: wait for the next quiet moment, without building again
      opts.log(`App: restarting to run ${target.slice(0, 7)}.`);
      opts.exit();
    } finally {
      working = false;
    }
  }

  return {
    root: opts.root,
    owns: (repoPath) => same(repoPath, opts.root),
    async moved(repoPath, from, to) {
      if (!same(repoPath, opts.root)) return;
      // Only a move of the checked-out commit changes what runs; a ref-only update of another branch doesn't.
      const head = await exec("git", ["rev-parse", "HEAD"], opts.root, 60_000);
      if (!head.ok || head.out.trim() !== to) return;
      const diff = await exec("git", ["diff", "--name-only", from, to], opts.root, 60_000);
      if (!diff.ok || !needsRestart(diff.out.split("\n").filter(Boolean))) return;
      due = to;
      opts.log(`App: ${to.slice(0, 7)} changes the app; restarting once nothing is running.`);
      await attempt();
    },
    pending: () => due,
    stop: () => clearInterval(timer)
  };
}
