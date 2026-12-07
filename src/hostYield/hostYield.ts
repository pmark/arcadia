/**
 * Host yield: a timed lease that asks the operator's other coding-agent work on
 * this Mac (the Codex desktop app, by default) to give the host to an Arcadia
 * production run, and gives it back (Issue: "Let Signal pause and resume Codex
 * sessions").
 *
 * One lease file is the only state. Three levers read it:
 *   - yield: cooperative. Adopting repositories run `host-yield-gate.mjs` before
 *     their heavy scripts; it waits while a lease is active. No process is touched.
 *   - throttle: every process running under a Codex app process gets macOS
 *     background priority (`taskpolicy -b -p`); resume removes it (`-B`).
 *   - freeze: NOT AVAILABLE until a Decision records it. `pause` and `renew`
 *     refuse it, and enforcement (the sweep) treats a freeze lease found on disk
 *     as throttle: this code never sends SIGSTOP. SIGCONT stays in `revert`, so a
 *     process stopped by anything earlier can still be continued.
 *
 * The Codex agent processes and the app itself (everything inside Codex.app)
 * are never touched, so their network streams keep flowing. Arcadia's own
 * launchd agents (`com.arcadia.*`), tmux sessions named `arcadia-*` and the
 * caller's own ancestry are excluded by pinned pid, whole subtree.
 *
 * Every lease expires (default 90 min, max 4 h). The once-a-minute host timer
 * (`production liveness-check`) re-sweeps an active lease and reverts an expired
 * one, outside any agent sandbox, so a dead Signal never leaves Codex paused
 * past the lease. Resume reverts by live tree, not only the recorded pids,
 * because children of a throttled process inherit its background priority.
 *
 * Grants no production, press or merge authority.
 */
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const HOST_YIELD_SCHEMA = "arcadia-host-yield-v1";
/** Levels a lease may carry on disk. `freeze` is readable (an old or hand-written lease) but never enforced as a stop. */
export const HOST_YIELD_LEVELS = ["yield", "throttle", "freeze"] as const;
export type HostYieldLevel = (typeof HOST_YIELD_LEVELS)[number];
/** Levels `pause` and `renew` accept. */
export const HOST_YIELD_SELECTABLE_LEVELS = ["yield", "throttle"] as const;
export const HOST_YIELD_FREEZE_REFUSAL = "--level freeze is not available until a Decision records it; use throttle (the default) or yield";
export const HOST_YIELD_DEFAULT_TTL_MINUTES = 90;
export const HOST_YIELD_MAX_TTL_MINUTES = 240;

/** A process this lease changed, keyed by pid and start time so a recycled pid is never touched. */
export interface HostYieldApplied {
  pid: number;
  startedAt: string;
  /** `stop` appears only in a lease an earlier version wrote; it is continued on revert and never produced now. */
  action: "background" | "stop";
  command: string;
}

export interface HostYieldLease {
  schema: typeof HOST_YIELD_SCHEMA;
  id: string;
  reason: string;
  owner: string;
  level: HostYieldLevel;
  /** Also act under `codex` CLI processes outside the app (never under a protected Arcadia root). */
  includeCli?: boolean;
  setAt: string;
  expiresAt: string;
  applied: HostYieldApplied[];
}

export interface HostProcess {
  pid: number;
  ppid: number;
  /** `ps -o lstart` text: stable for the life of the process. */
  startedAt: string;
  args: string;
}

/** Everything that reaches the host, injectable for tests. */
export interface HostYieldHost {
  now(): Date;
  listProcesses(): HostProcess[];
  /** pids whose whole subtree is never touched (Arcadia launchd agents, `arcadia-*` tmux panes). */
  protectedRoots(): number[];
  selfPid: number;
  background(pid: number, on: boolean): void;
  /** Revert only: SIGCONT. Enforcement never sends SIGSTOP. */
  signal(pid: number, signal: "SIGCONT"): void;
}

export function hostYieldFile(env: NodeJS.ProcessEnv = process.env): string {
  return env["ARCADIA_HOST_YIELD_FILE"] || path.join(os.homedir(), ".arcadia", "host-yield.json");
}

export function readLease(file: string): HostYieldLease | null {
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`host-yield lease ${file} is unreadable: ${(error as Error).message}. Remove it with \`arcadia host-yield resume --force\`.`, { cause: error });
  }
  const lease = raw as Partial<HostYieldLease>;
  if (lease.schema !== HOST_YIELD_SCHEMA || typeof lease.expiresAt !== "string" || !HOST_YIELD_LEVELS.includes(lease.level as HostYieldLevel)) {
    throw new Error(`host-yield lease ${file} is not a ${HOST_YIELD_SCHEMA} lease. Remove it with \`arcadia host-yield resume --force\`.`);
  }
  return { ...(lease as HostYieldLease), applied: Array.isArray(lease.applied) ? lease.applied : [] };
}

export function writeLease(file: string, lease: HostYieldLease): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, `${JSON.stringify(lease, null, 2)}\n`, { mode: 0o644 });
  renameSync(temp, file);
}

export function removeLease(file: string): void {
  rmSync(file, { force: true });
}

export function isExpired(lease: HostYieldLease, now: Date): boolean {
  const expiry = Date.parse(lease.expiresAt);
  return !Number.isFinite(expiry) || expiry <= now.getTime();
}

export function parseTtlMinutes(value: string | undefined): number {
  if (value === undefined) return HOST_YIELD_DEFAULT_TTL_MINUTES;
  const match = /^(\d+)(m|h)?$/.exec(value.trim());
  if (!match) throw new Error(`--ttl must look like 90m or 2h, not "${value}"`);
  const minutes = Number(match[1]) * (match[2] === "h" ? 60 : 1);
  if (minutes < 1 || minutes > HOST_YIELD_MAX_TTL_MINUTES) throw new Error(`--ttl must be between 1 minute and ${HOST_YIELD_MAX_TTL_MINUTES / 60} h`);
  return minutes;
}

export function parseLevel(value: string | undefined): HostYieldLevel {
  const level = value ?? "throttle";
  if (level === "freeze") throw new Error(HOST_YIELD_FREEZE_REFUSAL);
  if (!HOST_YIELD_SELECTABLE_LEVELS.includes(level as (typeof HOST_YIELD_SELECTABLE_LEVELS)[number])) throw new Error(`--level must be one of ${HOST_YIELD_SELECTABLE_LEVELS.join(", ")}`);
  return level as HostYieldLevel;
}

/** A process that belongs to the Codex desktop app itself: never touched, but its descendants are targets. */
export function isCodexAppProcess(args: string): boolean {
  return args.includes("/Codex.app/Contents/");
}

/** A `codex` CLI process (interactive or exec) outside the app. Opt-in only: Arcadia's own workers run `codex exec`. */
export function isCodexCliProcess(args: string): boolean {
  const first = args.trim().split(/\s+/)[0] ?? "";
  const second = args.trim().split(/\s+/)[1] ?? "";
  return path.basename(first) === "codex" || (path.basename(first) === "node" && path.basename(second) === "codex");
}

export interface HostYieldTarget extends HostProcess {
  /** Always background priority: nothing in this module selects a process to stop. */
  action: "background";
}

/**
 * The processes a lease acts on: strict descendants of a Codex app process that
 * are not themselves inside Codex.app, minus every protected subtree and the
 * caller's own ancestry. A `freeze` level is enforced as `throttle`: no target is ever stopped.
 */
export function selectTargets(processes: HostProcess[], level: HostYieldLevel, protectedRoots: number[], selfPid: number, options: { includeCli?: boolean } = {}): HostYieldTarget[] {
  if (level === "yield") return [];
  const byPid = new Map(processes.map((entry) => [entry.pid, entry]));
  const children = new Map<number, HostProcess[]>();
  for (const entry of processes) {
    if (entry.pid === entry.ppid) continue;
    const list = children.get(entry.ppid) ?? [];
    list.push(entry);
    children.set(entry.ppid, list);
  }
  const excluded = new Set<number>();
  const excludeSubtree = (pid: number): void => {
    const stack = [pid];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (excluded.has(next)) continue;
      excluded.add(next);
      for (const child of children.get(next) ?? []) stack.push(child.pid);
    }
  };
  for (const root of protectedRoots) excludeSubtree(root);
  // The caller's own ancestry: never stop the shell that is running this command.
  for (let pid: number | undefined = selfPid, guard = 0; pid !== undefined && pid > 1 && guard < 256; guard += 1) {
    excluded.add(pid);
    pid = byPid.get(pid)?.ppid;
  }
  const targets: HostYieldTarget[] = [];
  const seen = new Set<number>();
  const visit = (pid: number): void => {
    for (const child of children.get(pid) ?? []) {
      if (seen.has(child.pid) || excluded.has(child.pid)) continue;
      seen.add(child.pid);
      if (!isCodexAppProcess(child.args)) {
        targets.push({ ...child, action: "background" });
      }
      visit(child.pid);
    }
  };
  for (const entry of processes) {
    if (excluded.has(entry.pid)) continue;
    if (isCodexAppProcess(entry.args) || (options.includeCli === true && isCodexCliProcess(entry.args))) visit(entry.pid);
  }
  return targets.sort((a, b) => a.pid - b.pid);
}

export interface SweepResult {
  applied: HostYieldApplied[];
  newlyApplied: HostYieldApplied[];
  errors: string[];
}

/** Apply the lease's lever to every current target not already applied. Idempotent. */
export function sweep(lease: HostYieldLease, host: HostYieldHost): SweepResult {
  const processes = host.listProcesses();
  if (processes.length === 0) return { applied: lease.applied, newlyApplied: [], errors: ["the process table read empty; nothing applied"] };
  const targets = selectTargets(processes, lease.level, host.protectedRoots(), host.selfPid, { includeCli: lease.includeCli === true });
  const key = (entry: { pid: number; startedAt: string }): string => `${entry.pid}@${entry.startedAt}`;
  const done = new Map(lease.applied.map((entry) => [key(entry), entry]));
  const newlyApplied: HostYieldApplied[] = [];
  const errors: string[] = [];
  for (const target of targets) {
    if (done.has(key(target))) continue;
    try {
      host.background(target.pid, true);
      const applied = { pid: target.pid, startedAt: target.startedAt, action: target.action, command: target.args.slice(0, 200) };
      done.set(key(target), applied);
      newlyApplied.push(applied);
    } catch (error) {
      // A process that exited between ps and the call is not an error worth reporting.
      if (!/No such process|ESRCH/i.test(String((error as Error).message))) errors.push(`pid ${target.pid}: ${(error as Error).message}`);
    }
  }
  return { applied: [...done.values()], newlyApplied, errors };
}

export interface RevertResult {
  reverted: HostYieldApplied[];
  skipped: Array<HostYieldApplied & { why: string }>;
  errors: string[];
}

/**
 * Undo a lease: SIGCONT every recorded stop and remove background priority from
 * every recorded process, plus every live Codex descendant (children of a
 * throttled process inherit its priority). Only a pid whose start time still
 * matches is touched.
 */
export function revert(lease: HostYieldLease, host: HostYieldHost): RevertResult {
  const processes = host.listProcesses();
  // An empty table means ps could not be read, not that every process exited: refuse rather than clear the lease.
  if (processes.length === 0) return { reverted: [], skipped: [], errors: ["the process table read empty; nothing reverted"] };
  const live = new Map(processes.map((entry) => [entry.pid, entry]));
  const reverted: HostYieldApplied[] = [];
  const skipped: RevertResult["skipped"] = [];
  const errors: string[] = [];
  const handled = new Set<string>();
  const undo = (entry: HostYieldApplied): void => {
    const key = `${entry.pid}@${entry.startedAt}`;
    if (handled.has(key)) return;
    handled.add(key);
    const current = live.get(entry.pid);
    if (!current) { skipped.push({ ...entry, why: "exited" }); return; }
    if (current.startedAt !== entry.startedAt) { skipped.push({ ...entry, why: "pid reused by another process" }); return; }
    try {
      if (entry.action === "stop") host.signal(entry.pid, "SIGCONT");
      else host.background(entry.pid, false);
      reverted.push(entry);
    } catch (error) {
      if (!/No such process|ESRCH/i.test(String((error as Error).message))) errors.push(`pid ${entry.pid}: ${(error as Error).message}`);
    }
  };
  // Continue stopped processes first, so nothing waits on a stopped parent while the rest is reverted.
  for (const entry of [...lease.applied].sort((a, b) => (a.action === b.action ? 0 : a.action === "stop" ? -1 : 1))) undo(entry);
  if (lease.level !== "yield") {
    // A freeze lease may have stopped a process whose record was lost (an overwritten or unreadable lease):
    // continue every live target as well. SIGCONT is harmless on a running process.
    const action = lease.level === "freeze" ? "stop" : "background";
    for (const target of selectTargets(processes, "throttle", host.protectedRoots(), host.selfPid, { includeCli: lease.includeCli === true })) {
      undo({ pid: target.pid, startedAt: target.startedAt, action, command: target.args.slice(0, 200) });
      if (action === "stop") {
        try {
          host.background(target.pid, false);
        } catch (error) {
          if (!/No such process|ESRCH/i.test(String((error as Error).message))) errors.push(`pid ${target.pid}: ${(error as Error).message}`);
        }
      }
    }
  }
  return { reverted, skipped, errors };
}

export function newLease(options: { reason: string; owner: string; level: HostYieldLevel; ttlMinutes: number; now: Date; includeCli?: boolean }): HostYieldLease {
  const stamp = options.now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return {
    schema: HOST_YIELD_SCHEMA,
    id: `hy-${stamp}-${randomBytes(2).toString("hex")}`,
    reason: options.reason,
    owner: options.owner,
    level: options.level,
    ...(options.includeCli === true ? { includeCli: true } : {}),
    setAt: options.now.toISOString(),
    expiresAt: new Date(options.now.getTime() + options.ttlMinutes * 60_000).toISOString(),
    applied: []
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The real macOS host
// ---------------------------------------------------------------------------------------------------------------

/** Parse `ps -axww -o pid=,ppid=,lstart=,args=`; lstart is always five fields ("Mon Dec  7 05:32:56 2026"). */
export function parsePs(output: string): HostProcess[] {
  const processes: HostProcess[] = [];
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    processes.push({ pid: Number(match[1]), ppid: Number(match[2]), startedAt: match[3].replace(/\s+/g, " "), args: match[4] });
  }
  return processes;
}

/** `launchctl list` rows "PID\tStatus\tLabel": the running pid of every `com.arcadia.*` agent. */
export function parseLaunchctlList(output: string): number[] {
  return output.split("\n").flatMap((line) => {
    const [pid, , label] = line.trim().split(/\s+/);
    return label?.startsWith("com.arcadia.") && /^\d+$/.test(pid ?? "") ? [Number(pid)] : [];
  });
}

/** `tmux list-panes -a -F '#{session_name} #{pane_pid}'`: the pane pid of every `arcadia-*` session. */
export function parseTmuxPanes(output: string): number[] {
  return output.split("\n").flatMap((line) => {
    const [session, pid] = line.trim().split(/\s+/);
    return session?.startsWith("arcadia-") && /^\d+$/.test(pid ?? "") ? [Number(pid)] : [];
  });
}

function run(command: string, args: string[]): string {
  // LC_ALL=C keeps `ps -o lstart` in the English format parsePs reads.
  return execFileSync(command, args, { encoding: "utf8", timeout: 15_000, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "C" } });
}

export function macHost(): HostYieldHost {
  return {
    now: () => new Date(),
    selfPid: process.pid,
    listProcesses: () => parsePs(run("ps", ["-axww", "-o", "pid=,ppid=,lstart=,args="])),
    protectedRoots: () => {
      // Both lists fail closed: an unreadable list would mean an unprotected Arcadia process.
      const agents = parseLaunchctlList(run("launchctl", ["list"]));
      let panes: number[] = [];
      try {
        panes = parseTmuxPanes(run("tmux", ["list-panes", "-a", "-F", "#{session_name} #{pane_pid}"]));
      } catch (error) {
        // No tmux installed or no tmux server running means no arcadia-* panes to protect; any other failure refuses.
        const detail = `${String((error as { stderr?: string }).stderr ?? "")} ${(error as Error).message} ${String((error as { code?: string }).code ?? "")}`;
        if (!/no server running|error connecting|No such file|ENOENT/i.test(detail)) throw error;
      }
      return [...agents, ...panes];
    },
    background: (pid, on) => { run("taskpolicy", [on ? "-b" : "-B", "-p", String(pid)]); },
    signal: (pid, signal) => { process.kill(pid, signal); }
  };
}
