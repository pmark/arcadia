/**
 * Keeping every project's worktrees and branches tidy without anyone running
 * a command. The Operator app runs `arcadia tidy projects --if-due --apply` on
 * a timer; this file decides which projects are due and remembers what
 * happened to each, so a failing tidy is said rather than silent.
 *
 * A project is due once a day, sooner when something asked for it (new merged
 * work reached its checkout, so worktrees may have just become retirable), and
 * an hour after a failed run.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { waySyncKey } from "./waySync.js";

export interface TidyProjectRun {
  at: string;
  status: "ok" | "error";
  detail: string;
  worktreesRetired: number;
  branchesRetired: number;
  worktreesPurged: number;
  /** Items tidy reported but would not touch (unmerged, dirty, protected work). */
  attention: number;
}

export interface TidySyncLedger {
  /** When Arcadia last looked by itself, whether or not any project was due. */
  checkedAt: string | null;
  /** By the project's real folder. */
  projects: Record<string, Partial<TidyProjectRun> & { requestedAt?: string }>;
}

const HOUR = 60 * 60_000;
export const TIDY_EVERY_MS = 24 * HOUR;
/** A request (new merges landed) brings a run forward, but no closer than this to the last one: a run can take minutes. */
export const TIDY_REQUEST_GAP_MS = 2 * HOUR;
const RETRY_EVERY_MS = HOUR;
const LOCK_STALE_MS = 2 * HOUR;

const ledgerFile = (stateDir: string) => path.join(stateDir, "tidy-sync.json");

export function readTidySync(stateDir: string): TidySyncLedger {
  try {
    const raw = JSON.parse(readFileSync(ledgerFile(stateDir), "utf8")) as Partial<TidySyncLedger>;
    return { checkedAt: raw.checkedAt ?? null, projects: raw.projects ?? {} };
  } catch {
    // Missing or torn: every project is simply due again.
    return { checkedAt: null, projects: {} };
  }
}

function writeTidySync(stateDir: string, ledger: TidySyncLedger): void {
  mkdirSync(stateDir, { recursive: true });
  const temp = `${ledgerFile(stateDir)}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
  renameSync(temp, ledgerFile(stateDir));
}

/** Whether a project should be tidied now. */
export function tidyDue(entry: TidySyncLedger["projects"][string] | undefined, now: Date): boolean {
  if (!entry?.at) return true;
  const age = now.getTime() - Date.parse(entry.at);
  if (!Number.isFinite(age) || age < 0) return true;
  if (entry.status === "error") return age >= RETRY_EVERY_MS;
  if (entry.requestedAt && Date.parse(entry.requestedAt) > Date.parse(entry.at) && age >= TIDY_REQUEST_GAP_MS) return true;
  return age >= TIDY_EVERY_MS;
}

/**
 * Every change to the ledger is a read-modify-write under this short lock:
 * the app records requests while the tidy process records runs, and neither
 * may write back a stale copy over the other's entry.
 */
function updateLedger(stateDir: string, change: (ledger: TidySyncLedger) => void, waitMs = 5_000): boolean {
  mkdirSync(stateDir, { recursive: true });
  const lock = path.join(stateDir, "tidy-sync.json.lock");
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" });
      break;
    } catch {
      if (reclaimStaleLock(lock)) continue;
      if (Date.now() >= deadline) {
        if (waitMs === 0) return false;
        throw new Error("The tidy ledger stayed locked by another writer.");
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    const ledger = readTidySync(stateDir);
    change(ledger);
    writeTidySync(stateDir, ledger);
  } finally {
    rmSync(lock, { force: true });
  }
  return true;
}

/**
 * A writer killed mid-update leaves its lock; a ledger write takes milliseconds, so a minute-old one is
 * stale. Only one process at a time may judge and remove it, under a second lock taken the same way, and
 * it removes the lock only if it is still the same stale file it looked at. While the stale lock exists
 * nobody else can take the ledger lock, so the one it removes can never be a fresh one.
 */
function reclaimStaleLock(lock: string): boolean {
  const reclaim = `${lock}.reclaim`;
  try {
    writeFileSync(reclaim, String(process.pid), { flag: "wx" });
  } catch {
    // Another process is reclaiming; a reclaim lock left by a crash is itself stale after a minute.
    try {
      if (Date.now() - statSync(reclaim).mtimeMs > 60_000) rmSync(reclaim, { force: true });
    } catch { /* gone already */ }
    return false;
  }
  try {
    if (Date.now() - statSync(lock).mtimeMs <= 60_000) return false;
    rmSync(lock, { force: true });
    return true;
  } catch {
    return true; // released meanwhile: try again
  } finally {
    rmSync(reclaim, { force: true });
  }
}

/**
 * Asks for a project's next look to tidy it, e.g. because merged work just reached its checkout. Never
 * waits: the Operator app calls it, and a request lost to a busy ledger only means the daily look comes.
 */
export function requestTidy(stateDir: string, repoPath: string, now: Date = new Date()): boolean {
  const key = waySyncKey(repositoryTopOf(repoPath));
  return updateLedger(stateDir, (ledger) => {
    ledger.projects[key] = { ...ledger.projects[key], requestedAt: now.toISOString() };
  }, 0);
}

/** The checkout's top folder, so a project registered at a subfolder is keyed as `tidy projects` keys it. */
function repositoryTopOf(folder: string): string {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim() || folder;
  } catch {
    return folder;
  }
}

/** Records one project's run, keeping any request made while it ran. */
export function recordTidyRun(stateDir: string, repoPath: string, run: TidyProjectRun): void {
  const key = waySyncKey(repoPath);
  updateLedger(stateDir, (ledger) => {
    const requestedAt = ledger.projects[key]?.requestedAt;
    ledger.projects[key] = { ...run, ...(requestedAt ? { requestedAt } : {}) };
  });
}

export function recordTidyCheck(stateDir: string, now: Date): void {
  updateLedger(stateDir, (ledger) => {
    ledger.checkedAt = now.toISOString();
  });
}

/** Runs `work` unless another unattended tidy holds the lock; a lock left by a killed run expires. */
export function withTidySyncLock<T>(stateDir: string, now: Date, work: () => T): T | null {
  const lock = path.join(stateDir, "tidy-sync.lock");
  mkdirSync(stateDir, { recursive: true });
  if (existsSync(lock) && now.getTime() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { force: true });
  try { writeFileSync(lock, String(process.pid), { flag: "wx" }); } catch { return null; }
  try { return work(); } finally { rmSync(lock, { force: true }); }
}
