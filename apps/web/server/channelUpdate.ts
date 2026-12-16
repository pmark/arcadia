/**
 * An installed app (install.sh) picking up the version promoted to its release
 * channel while it runs, not only at the next login. It looks every hour; once
 * a newer version is there and nothing would be lost, it exits with
 * RESTART_EXIT_CODE. scripts/pilot/arcadia-app.sh then pulls, installs and
 * builds it, goes back to the version that worked if that fails, and starts
 * the app again. This file never changes the checkout.
 *
 * On only when arcadia-app.sh says so (ARCADIA_APP_CHANNEL): nothing else
 * would start the app again.
 */
import { readFileSync, statSync } from "node:fs";
import type { AppUpdateView } from "../src/contract/appUpdate.ts";
import { runGit, type GitRunner } from "../../../src/loop/syncMain.ts";
import type { SelfRestart } from "./selfRestart.ts";

/** The branch arcadia-app.sh updates from; set by it, and only while its updates are on. */
export const CHANNEL_ENV = "ARCADIA_APP_CHANNEL";
/** The file where arcadia-app.sh keeps the version that failed to build, so it isn't tried again. */
export const BAD_UPDATE_ENV = "ARCADIA_APP_BAD_UPDATE";

const LOOK_EVERY_MS = 60 * 60_000;
/** A little past the launcher's own day, so the app never asks for a version the launcher still refuses. */
const BAD_UPDATE_MS = 24 * 60 * 60_000 + 5 * 60_000;
const IDLE_CHECK_MS = 30_000;

export interface ChannelUpdateOptions {
  root: string;
  channel: string;
  /** What a restart would cut off, in plain words; empty when nothing. */
  waitingOn: () => string[];
  /** The commit this app was started on. */
  running: string;
  badUpdateFile?: string;
  exit: () => void;
  log: (line: string) => void;
  git?: GitRunner;
  lookEveryMs?: number;
  idleCheckMs?: number;
}

export function createChannelUpdate(opts: ChannelUpdateOptions): Pick<SelfRestart, "view" | "update"> & { look(): Promise<void>; stop(): void } {
  const git = opts.git ?? runGit;
  /** The promoted version a restart will bring in, and how many changes that is. */
  let due: { sha: string; behind: number } | null = null;
  let problem: string | null = null;
  let exiting = false;
  let looking: Promise<void> | null = null;

  async function lookOnce(): Promise<void> {
    const ref = `refs/remotes/origin/${opts.channel}`;
    const held = (why: string | null) => {
      due = null;
      if (why && why !== problem) opts.log(`App: not updating; ${why}`);
      problem = why;
    };
    // The same conditions arcadia-app.sh updates under: restarting for an update it would refuse would repeat for ever.
    const branch = await git(["symbolic-ref", "--quiet", "--short", "HEAD"], opts.root);
    if (branch.out !== opts.channel) return held(`Arcadia's checkout is on ${branch.out || "no branch"}, not ${opts.channel}.`);
    const dirty = await git(["status", "--porcelain", "--untracked-files=no"], opts.root);
    if (!dirty.ok || dirty.out) return held("Arcadia's checkout has local changes.");
    const fetched = await git(["fetch", "--quiet", "origin", `+refs/heads/${opts.channel}:${ref}`], opts.root);
    // Offline is ordinary on a laptop: keep what is known and look again next time.
    if (!fetched.ok) return;
    const latest = await git(["rev-parse", "--verify", "--quiet", ref], opts.root);
    const head = await git(["rev-parse", "HEAD"], opts.root);
    if (!latest.ok || !head.ok || latest.out === opts.running) return held(null);
    if (!(await git(["merge-base", "--is-ancestor", head.out, latest.out], opts.root)).ok) return held(`Arcadia's checkout has commits that aren't on ${opts.channel}.`);
    if (badUpdate() === latest.out) return held(`The newest version (${latest.out.slice(0, 7)}) didn't build here; waiting for the next one.`);
    const count = await git(["rev-list", "--count", `${opts.running}..${latest.out}`], opts.root);
    if (due?.sha !== latest.out) opts.log(`App: ${latest.out.slice(0, 7)} is out on ${opts.channel}; restarting onto it once nothing is running.`);
    due = { sha: latest.out, behind: Math.max(1, Number(count.out) || 1) };
    problem = null;
  }

  const badUpdate = (): string | null => {
    try {
      // A day old counts as none, as in arcadia-app.sh: the failure may have been the network.
      if (!opts.badUpdateFile || Date.now() - statSync(opts.badUpdateFile).mtimeMs >= BAD_UPDATE_MS) return null;
      return readFileSync(opts.badUpdateFile, "utf8").trim();
    } catch {
      return null;
    }
  };

  const look = (): Promise<void> => (looking ??= lookOnce().catch((error: unknown) => opts.log(`App: looking for an update failed: ${error instanceof Error ? error.message : String(error)}`)).finally(() => (looking = null)));

  function attempt(): void {
    if (!due || exiting || opts.waitingOn().length) return;
    exiting = true;
    opts.log(`App: restarting to install ${due.sha.slice(0, 7)}.`);
    opts.exit();
  }

  const timers = [setInterval(() => void look(), opts.lookEveryMs ?? LOOK_EVERY_MS), setInterval(attempt, opts.idleCheckMs ?? IDLE_CHECK_MS)];
  for (const timer of timers) timer.unref();
  void look();

  const view = async (): Promise<AppUpdateView> => {
    const waitingOn = due ? opts.waitingOn() : [];
    return {
      on: true,
      running: opts.running,
      latest: due?.sha ?? opts.running,
      behind: due?.behind ?? 0,
      state: exiting ? "restarting" : due ? (waitingOn.length ? "waiting" : "behind") : problem ? "failed" : "current",
      waitingOn,
      ...(problem ? { error: problem } : {})
    };
  };

  return {
    look,
    view,
    async update() {
      await look();
      const shown = await view();
      attempt();
      return exiting ? { ...shown, state: "restarting" } : shown;
    },
    stop: () => timers.forEach(clearInterval)
  };
}
