import { lstatSync, rmSync, type Stats } from "node:fs";
import path from "node:path";
import { git } from "../git/worktrees.js";
import { fileIsHeldOpen, type FileHolders } from "./worktreeLiveness.js";
import { gitProcessesInWorktree } from "./preservationStages.js";

/** No legitimate Git operation holds an index lock anywhere near this long; an
 * older one was left by a killed process. Shared with preservation's own index
 * sync so both agree on what "stale" means. */
export const STALE_INDEX_LOCK_MS = 5 * 60 * 1000;

export interface CandidateIndexLockHealInput {
  worktreePath: string;
  /** The caller's proof that the Session has exited (reconciliation runs only after it). */
  sessionExited: boolean;
  /** Whether some other Session still holds a lease (prepared or running) on this very worktree. */
  otherLiveLease: boolean;
  now?: number;
  minAgeMs?: number;
  /** Test seams; production uses the host probes. */
  gitProbe?: (worktree: string) => ReturnType<typeof gitProcessesInWorktree>;
  fileProbe?: (file: string) => FileHolders;
}

export type CandidateIndexLockHeal =
  | { status: "absent" }
  /** A lock was present and left untouched; today's behaviour stands. */
  | { status: "kept"; lockPath: string; ageMs: number | null; reason: string }
  | { status: "cleared"; lockPath: string; ageMs: number };

/**
 * Clear a stale, unheld `index.lock` in a FINISHED Session's candidate worktree,
 * once. It is removed only when every proof holds: the Session exited and no
 * other lease is live on the worktree, the lock is a regular file older than the
 * bound, no Git process runs in the worktree and no process holds the lock open
 * (any probe that cannot tell keeps it), and its identity did not change while
 * the probes ran. Anything else keeps the lock and the existing escalation.
 */
export function healStaleCandidateIndexLock(input: CandidateIndexLockHealInput): CandidateIndexLockHeal {
  let lock: string;
  try {
    lock = path.resolve(input.worktreePath, git(input.worktreePath, ["rev-parse", "--git-path", "index.lock"]).trim());
  } catch {
    return { status: "absent" };
  }
  let stats: Stats;
  try {
    stats = lstatSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "absent" };
    return { status: "kept", lockPath: lock, ageMs: null, reason: `the lock could not be read: ${String(error)}` };
  }
  const ageMs = (input.now ?? Date.now()) - stats.mtimeMs;
  const keep = (reason: string): CandidateIndexLockHeal => ({ status: "kept", lockPath: lock, ageMs: Number.isFinite(ageMs) ? ageMs : null, reason });
  if (!input.sessionExited) return keep("the Session is not known to have exited");
  if (input.otherLiveLease) return keep("a live Session lease holds this worktree");
  if (!stats.isFile()) return keep("the lock path is not a regular file");
  if (!Number.isFinite(ageMs) || ageMs < (input.minAgeMs ?? STALE_INDEX_LOCK_MS)) return keep("the lock is younger than the staleness bound");
  const processes = (input.gitProbe ?? gitProcessesInWorktree)(input.worktreePath);
  if (processes.status === "live") return keep(`a Git process runs in the worktree (pids ${processes.pids.join(", ")})`);
  if (processes.status === "unknown") return keep(`the Git process probe could not tell: ${processes.error}`);
  const opened = (input.fileProbe ?? fileIsHeldOpen)(lock);
  if (opened.status === "held") return keep(`a process holds the lock open (pids ${opened.pids.join(", ")})`);
  if (opened.status === "unknown") return keep(`the file-holder probe could not tell: ${opened.error}`);
  let current: Stats;
  try {
    current = lstatSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "absent" };
    return keep(`the lock could not be re-read: ${String(error)}`);
  }
  if (current.dev !== stats.dev || current.ino !== stats.ino || current.mtimeMs !== stats.mtimeMs) return keep("the lock changed while it was probed");
  try {
    rmSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return keep(`the lock could not be removed: ${String(error)}`);
  }
  return { status: "cleared", lockPath: lock, ageMs };
}

/** The receipt sentence a settlement unblocked by a cleared lock carries. */
export function indexLockHealReceipt(heal: Extract<CandidateIndexLockHeal, { status: "cleared" }>, settlementId: string): string {
  return `Host repair: cleared a stale, unheld index lock (${heal.lockPath}, ${Math.round(heal.ageMs / 1000)}s old) once and retried, which unblocked settlement ${settlementId}.`;
}
