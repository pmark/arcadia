/**
 * One operator app per loop state (operator, 2026-12-18: "make it so this
 * can't ever happen or always resolves itself").
 *
 * The top process of `arcadia loop serve` (the supervisor under
 * ARCADIA_APP_SELF_RESTART=1, else the server itself) claims
 * `<state>/serve.lock.json` before it starts anything. A second start on the
 * same state finds a live holder and stops at once with its pid and port, so
 * two apps never answer the same board, whatever host or port each binds. A
 * holder that has died, or whose pid now belongs to some other program, is
 * stale: the next start takes the lock over without anyone clearing it.
 *
 * Under the supervisor there are always two `loop serve` processes, the
 * supervisor and the app it runs; the lock file names both.
 */
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { processAlive } from "./store.js";

export const SERVE_LOCK_FILE = "serve.lock.json";

/** How long a takeover waits for a racing start's rename to land before trusting its own. */
const TAKEOVER_SETTLE_MS = 250;

export interface ServeLockHolder {
  pid: number;
  port: number;
  startedAt: string;
  cwd: string;
  /** The app the supervisor runs right now, when supervised. */
  child?: number | null;
}

export type ServeLockClaim =
  | { ok: true; file: string; setChild: (pid: number | null) => void; release: () => void }
  | { ok: false; file: string; holder: ServeLockHolder };

export interface ServeLockDeps {
  pid?: number;
  now?: () => Date;
  /** True while `pid` is a running `arcadia loop serve` (not a reused pid). */
  isServe?: (pid: number) => boolean;
}

/** True while `pid` runs and its command line is an Arcadia `loop serve`. */
export function isLoopServe(pid: number): boolean {
  if (!processAlive(pid)) return false;
  try {
    const command = execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] });
    return /\bloop\s+serve\b/.test(command);
  } catch {
    // No ps (or it failed): a live pid is the best evidence there is.
    return processAlive(pid);
  }
}

function readHolder(file: string): ServeLockHolder | null {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<ServeLockHolder>;
    return Number.isInteger(parsed.pid) && (parsed.pid ?? 0) > 0 ? (parsed as ServeLockHolder) : null;
  } catch {
    return null;
  }
}

/** The port the Operator app runs on for this state, or null when it isn't running: another program may have its port by then. */
export function operatorPort(stateDir: string): number | null {
  const holder = readHolder(path.join(stateDir, SERVE_LOCK_FILE));
  const port = holder?.port;
  return Number.isInteger(port) && port! > 0 && port! <= 65_535 && processAlive(holder!.pid) ? port! : null;
}

function writeAtomic(file: string, holder: ServeLockHolder): void {
  const tmp = `${file}.${holder.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(holder, null, 2)}\n`);
  renameSync(tmp, file);
}

/**
 * Claims the state's serve lock for this process, or names the live holder.
 * The claim is released on `release()` and on process exit.
 */
export function claimServeLock(stateDir: string, port: number, deps: ServeLockDeps = {}): ServeLockClaim {
  const pid = deps.pid ?? process.pid;
  const isServe = deps.isServe ?? isLoopServe;
  const file = path.join(stateDir, SERVE_LOCK_FILE);
  mkdirSync(stateDir, { recursive: true });
  const holder: ServeLockHolder = { pid, port, startedAt: (deps.now?.() ?? new Date()).toISOString(), cwd: process.cwd(), child: null };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      // "wx": only one of two simultaneous starts creates the file.
      const fd = openSync(file, "wx");
      closeSync(fd);
      writeAtomic(file, holder);
      return granted(file, holder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const current = readHolder(file);
    if (current && current.pid === pid) return granted(file, holder);
    // A file still being written reads as nothing for a moment; look again before calling it stale.
    if (!current && attempt === 0) {
      sleepMs(200);
      continue;
    }
    if (current && isServe(current.pid)) return { ok: false, file, holder: current };
    // Stale: its process is gone or is now something else. Take it over by replacing the file in one
    // rename, never by deleting it: a delete could remove a claim another start made a moment ago.
    // Only replace the very stale holder just read; then let a racing start's rename land and look again.
    const again = readHolder(file);
    if (current && again && (again.pid !== current.pid || again.startedAt !== current.startedAt)) continue;
    writeAtomic(file, holder);
    sleepMs(TAKEOVER_SETTLE_MS);
    const after = readHolder(file);
    if (after?.pid === pid) return granted(file, holder);
    if (after && isServe(after.pid)) return { ok: false, file, holder: after };
  }
  const current = readHolder(file);
  return current ? { ok: false, file, holder: current } : granted(file, holder);
}

function granted(file: string, holder: ServeLockHolder): ServeLockClaim & { ok: true } {
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.off("exit", release);
    // Never remove a lock a later start has taken over.
    if (readHolder(file)?.pid === holder.pid) {
      try {
        unlinkSync(file);
      } catch {
        /* already gone */
      }
    }
  };
  process.on("exit", release);
  return {
    ok: true,
    file,
    setChild(child) {
      if (released || readHolder(file)?.pid !== holder.pid) return;
      holder.child = child;
      try {
        writeAtomic(file, holder);
      } catch {
        /* the pid in the file is what matters; the child is only shown */
      }
    },
    release
  };
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** What a refused second start says. */
export function describeServeHolder(holder: ServeLockHolder): string {
  const child = holder.child ? ` (app pid ${holder.child})` : "";
  return `The operator app is already running for this loop state: pid ${holder.pid}${child} on port ${holder.port}, since ${holder.startedAt}, from ${holder.cwd}. Not starting a second one. Stop that one first (Ctrl-C in its terminal, or kill ${holder.pid}); it restarts itself onto new code on its own.`;
}
