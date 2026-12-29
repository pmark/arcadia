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
 *
 * The operator can also press Update (operator, 2026-12-13): it pulls, then
 * takes the same path, so a press never cuts off a review, a sweep or a
 * coordinator turn either. `view()` says how far behind the running app is.
 */
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import type { AppUpdateView } from "../src/contract/appUpdate.ts";

/** The exit code that asks the supervising `loop serve` to start the app again. */
export const RESTART_EXIT_CODE = 75;
/** Set by the supervisor on its child; without it the app never exits to restart. */
export const SUPERVISED_ENV = "ARCADIA_SERVE_SUPERVISED";

/** Changed paths that need the app restarted to take effect (docs alone don't). */
export function needsRestart(changed: string[]): boolean {
  return changed.some((f) => !/\.(md|mdx|txt)$/i.test(f) && /^(src|apps|packages|scripts)\//.test(f) || /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig[^/]*\.json)$/.test(f));
}

/** The same paths as git pathspecs, for counting the commits a restart would bring in. */
export const RESTART_PATHSPECS = [
  "src",
  "apps",
  "packages",
  "scripts",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ":(glob)tsconfig*.json",
  ":(exclude,glob)**/*.md",
  ":(exclude,glob)**/*.mdx",
  ":(exclude,glob)**/*.txt"
];

/** How often the view fetches origin on its own (the PR flow's sweep fetches too). */
const FETCH_EVERY_MS = 5 * 60_000;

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
  /** What `busy` is waiting on, in plain words, for the operator's view. */
  waitingOn?: () => string[];
  /** The commit this app was started on; without it there is no view and no press. */
  running?: string | null;
  /** Fast-forwards the checkout to the latest merged code before a press (syncDefaultBranch). */
  sync?: () => Promise<{ state: string; why?: string }>;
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
  /** Check the app's fast-forward and queue any restart. Never build under the pull's lock. */
  moved(repoPath: string, from: string, to: string): Promise<void>;
  /** The commit a restart is waiting to run, if any. */
  pending(): string | null;
  /** The operator's view: how far behind the running app is, and where a restart stands. */
  view(): Promise<AppUpdateView>;
  /** The operator's press: pull, then install, build and restart once nothing would be lost. */
  update(): Promise<AppUpdateView>;
  stop(): void;
}

export function createSelfRestart(opts: SelfRestartOptions): SelfRestart & {
  running: string | null;
  restart(revision: string, attemptId: string): string | null;
} {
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
  /** Set once the app has asked to stop. */
  let exiting = false;
  /** The last try's failure, shown until the next press or update. */
  let failure: string | null = null;
  /** The newest merged commit when that failure happened; newer merged code shows as an update again. */
  let failedAt: string | null = null;
  let release: { id: string; problem: string | null } | null = null;
  /** The operator pressed Update: the view says "preparing" from the press, before the pull is done. */
  let pressed = false;
  let fetchedAt = 0;
  const running = opts.running ?? null;
  const timer = setInterval(() => void attempt(), opts.everyMs ?? 30_000);
  timer.unref?.();

  async function attempt(): Promise<void> {
    if (!due || working || opts.busy()) return;
    working = true;
    const target = due;
    try {
      if (built === target) {
        opts.log(`App: restarting to run ${target.slice(0, 7)}.`);
        exiting = true;
        opts.exit();
        return;
      }
      opts.log(`App: installing and building ${target.slice(0, 7)} before restarting.`);
      const install = await exec("pnpm", ["install", "--frozen-lockfile"], opts.root, 10 * 60_000);
      const build = install.ok ? await exec("pnpm", ["--filter", "arcadia-web", "build"], opts.root, 10 * 60_000) : install;
      if (!install.ok || !build.ok) {
        // Keep serving the old code; the next update tries again. A newer update that arrived meanwhile stays due.
        if (due === target) due = null;
        const why = `${install.ok ? "the build" : "pnpm install"} failed: ${(build.out.split("\n").filter(Boolean).at(-1) ?? "no output").slice(0, 300)}`;
        failure = why[0].toUpperCase() + why.slice(1);
        if (release) release.problem = failure;
        failedAt = target;
        opts.log(`App: not restarting; ${why}`);
        return;
      }
      built = target;
      // A newer commit pulled during the build waits for its own install and build.
      if (due !== target) return;
      if (opts.busy()) return; // something started while building: wait for the next quiet moment, without building again
      opts.log(`App: restarting to run ${target.slice(0, 7)}.`);
      exiting = true;
      opts.exit();
    } finally {
      working = false;
    }
  }

  async function latest(): Promise<string | null> {
    for (const ref of ["@{upstream}", "refs/remotes/origin/HEAD", "HEAD"]) {
      const r = await exec("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], opts.root, 60_000);
      if (r.ok && r.out.trim()) return r.out.trim();
    }
    return null;
  }

  async function view(): Promise<AppUpdateView> {
    if (!running) return { on: false, running: null, latest: null, behind: 0, state: "current", waitingOn: [] };
    if (Date.now() - fetchedAt > FETCH_EVERY_MS && !working) {
      fetchedAt = Date.now();
      await exec("git", ["fetch", "--quiet", "origin"], opts.root, 60_000);
    }
    const head = await latest();
    const target = due ?? head;
    if (failure && !due && failedAt && head && head !== failedAt) failure = null; // newer code merged since: offer it afresh
    let behind = 0;
    if (target && target !== running) {
      const counted = await exec("git", ["rev-list", "--count", `${running}..${target}`, "--", ...RESTART_PATHSPECS], opts.root, 60_000);
      behind = counted.ok ? Number(counted.out.trim()) || 0 : 0;
      // A press on a docs-only move still restarts once asked; it reads as one change.
      if (due && behind === 0) behind = 1;
    }
    const waitingOn = opts.waitingOn?.() ?? [];
    const busy = opts.waitingOn ? waitingOn.length > 0 : opts.busy();
    const state: AppUpdateView["state"] = exiting
      ? "restarting"
      : working || pressed
        ? "preparing"
        : due
          ? busy
            ? "waiting"
            : "preparing"
          : failure
            ? "failed"
            : behind > 0
              ? "behind"
              : "current";
    return { on: true, running, latest: target, behind, state, waitingOn: state === "waiting" ? waitingOn : [], ...(state === "failed" && failure ? { error: failure } : {}) };
  }

  async function update(): Promise<AppUpdateView> {
    if (!running) return view();
    if (due || working || exiting || pressed) return view(); // already on its way
    pressed = true;
    failure = null;
    try {
      const synced = await (opts.sync?.() ?? Promise.resolve({ state: "skipped", why: "nothing pulls this checkout" }));
      if (synced.state === "deferred") {
        pressed = false;
        return { ...await view(), state: "waiting", waitingOn: ["the current checkout update or release"] };
      }
      const head = await exec("git", ["rev-parse", "HEAD"], opts.root, 60_000);
      const at = head.ok ? head.out.trim() : null;
      // A refused pull never restarts: the checkout may hold uncommitted or local work, not the merged code asked for.
      if (synced.state === "skipped" || !at || at === running) {
        const known = await latest();
        if (synced.state === "skipped" || (known && known !== running)) {
          failure = `Couldn't pull the latest code${synced.why ? `: ${synced.why}` : ""}.`;
          failedAt = known;
        }
        pressed = false;
        return await view();
      }
      due = at;
      opts.log(`App: the operator pressed Update; restarting onto ${at.slice(0, 7)} once nothing is running.`);
    } finally {
      pressed = false;
    }
    void attempt();
    // The view right after the press reads "preparing" while the install and build run.
    return view();
  }

  return {
    root: opts.root,
    running,
    restart(revision, attemptId) {
      // The loop already fast-forwarded to the approved revision. Never pull
      // again here, or a later merge could replace what the card showed.
      if (due && due !== revision) return "Another app revision is already queued for restart.";
      if (release?.id === attemptId) return release.problem;
      if (exiting) return null;
      // The next poll collects this attempt's result. Never hold the loop
      // lock through install/build, or silently retry a failed build.
      release = { id: attemptId, problem: null };
      if (due) return null;
      failure = null;
      due = revision;
      // A finishing build can still be working after clearing its own target.
      if (working || pressed || opts.busy()) return null; // The idle timer owns this registered attempt.
      void attempt().catch((error: unknown) => {
        if (release?.id === attemptId) release.problem = String(error);
        if (due === revision) due = null;
      });
      return null;
    },
    owns: (repoPath) => same(repoPath, opts.root),
    async moved(repoPath, from, to) {
      if (!same(repoPath, opts.root)) return;
      // Only a move of the checked-out commit changes what runs; a ref-only update of another branch doesn't.
      const head = await exec("git", ["rev-parse", "HEAD"], opts.root, 60_000);
      if (!head.ok || head.out.trim() !== to) return;
      const diff = await exec("git", ["diff", "--name-only", from, to], opts.root, 60_000);
      if (!diff.ok || !needsRestart(diff.out.split("\n").filter(Boolean))) return;
      due = to;
      failure = null;
      // The caller holds the checkout lock. Only the idle timer starts this build.
      opts.log(`App: ${to.slice(0, 7)} changes the app; restarting once nothing is running.`);
    },
    pending: () => due,
    view,
    update,
    stop: () => clearInterval(timer)
  };
}
