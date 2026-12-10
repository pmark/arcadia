import type { CommandSuccess } from "../cli/response.js";
import { createSuccess } from "../cli/response.js";
import { validationError } from "../cli/errors.js";
import { isParked } from "../parked/parked.js";
import {
  hostYieldFile,
  isExpired,
  macHost,
  newLease,
  parseLevel,
  parseTtlMinutes,
  readLease,
  removeLease,
  revert,
  selectTargets,
  sweep,
  writeLease,
  type HostYieldApplied,
  type HostYieldHost,
  type HostYieldLease,
  type HostYieldTarget
} from "../hostYield/hostYield.js";

export interface HostYieldDependencies {
  host?: HostYieldHost;
  file?: string;
  /** Read for ARCADIA_PARK; defaults to process.env. */
  env?: NodeJS.ProcessEnv;
}

export interface HostYieldStatusData {
  file: string;
  state: "none" | "active" | "expired_reverted";
  lease: HostYieldLease | null;
  minutesLeft: number | null;
  reverted: HostYieldApplied[];
  errors: string[];
}

export interface HostYieldPauseData {
  file: string;
  dryRun: boolean;
  lease: HostYieldLease;
  targets: HostYieldTarget[];
  newlyApplied: HostYieldApplied[];
  errors: string[];
}

export interface HostYieldResumeData {
  file: string;
  hadLease: boolean;
  lease: HostYieldLease | null;
  reverted: HostYieldApplied[];
  skipped: number;
  errors: string[];
}

function context(dependencies: HostYieldDependencies): { host: HostYieldHost; file: string } {
  return { host: dependencies.host ?? macHost(), file: dependencies.file ?? hostYieldFile() };
}

function minutesLeft(lease: HostYieldLease, now: Date): number {
  return Math.max(0, Math.ceil((Date.parse(lease.expiresAt) - now.getTime()) / 60_000));
}

/** Read the lease; an expired one is reverted and removed here, so any reader reaps it. */
export function runHostYieldStatusCommand(dependencies: HostYieldDependencies = {}): CommandSuccess<HostYieldStatusData> {
  const { host, file } = context(dependencies);
  const lease = readLease(file);
  const now = host.now();
  if (lease === null) {
    return createSuccess({ command: "host-yield.status", data: { file, state: "none", lease: null, minutesLeft: null, reverted: [], errors: [] } });
  }
  if (isExpired(lease, now)) {
    const result = revert(lease, host);
    if (result.errors.length === 0) removeLease(file);
    return createSuccess({ command: "host-yield.status", data: { file, state: "expired_reverted", lease, minutesLeft: 0, reverted: result.reverted, errors: result.errors } });
  }
  return createSuccess({ command: "host-yield.status", data: { file, state: "active", lease, minutesLeft: minutesLeft(lease, now), reverted: [], errors: [] } });
}

/** Parked (ARCADIA_PARK, src/parked/parked.ts): no new or longer lease; status, resume and the timer's revert still work. */
function refuseWhenParked(verb: "pause" | "renew", dependencies: HostYieldDependencies): void {
  let parked: boolean;
  try {
    parked = isParked("host-yield", dependencies.env ?? process.env);
  } catch (error) {
    throw validationError((error as Error).message);
  }
  if (parked) throw validationError(`host-yield is parked (ARCADIA_PARK), so \`arcadia host-yield ${verb}\` refuses. Status and resume still work, and the host timer still reverts any lease.`);
}

export function runHostYieldPauseCommand(
  options: { reason?: string; ttl?: string; level?: string; owner?: string; includeCli?: boolean; dryRun?: boolean },
  dependencies: HostYieldDependencies = {}
): CommandSuccess<HostYieldPauseData> {
  refuseWhenParked("pause", dependencies);
  const { host, file } = context(dependencies);
  const reason = options.reason?.trim();
  if (!reason) throw validationError("host-yield pause needs --reason \"<why>\", shown to the paused work");
  let ttlMinutes: number;
  let level;
  try {
    ttlMinutes = parseTtlMinutes(options.ttl);
    level = parseLevel(options.level);
  } catch (error) {
    throw validationError((error as Error).message);
  }
  const now = host.now();
  const existing = readLease(file);
  if (existing !== null && !isExpired(existing, now) && !options.dryRun) {
    throw validationError(`A host-yield lease is already active (${existing.id}, ${existing.level}, until ${existing.expiresAt}, reason: ${existing.reason}). Use \`arcadia host-yield renew\` or \`resume\` first.`);
  }
  if (existing !== null && isExpired(existing, now) && !options.dryRun) {
    const reaped = revert(existing, host);
    if (reaped.errors.length > 0) throw validationError(`Could not revert the expired lease ${existing.id}: ${reaped.errors.join("; ")}`);
    removeLease(file);
  }
  const lease = newLease({ reason, owner: options.owner?.trim() || "signal", level, ttlMinutes, now, includeCli: options.includeCli === true });
  const targets = selectTargets(host.listProcesses(), level, host.protectedRoots(), host.selfPid, { includeCli: options.includeCli === true });
  if (options.dryRun) {
    return createSuccess({ command: "host-yield.pause", data: { file, dryRun: true, lease, targets, newlyApplied: [], errors: [] } });
  }
  // The lease is written before any process is touched, so a crash mid-sweep still leaves a lease the timer reverts.
  writeLease(file, lease);
  const result = sweep(lease, host);
  const settled = { ...lease, applied: result.applied };
  writeLease(file, settled);
  return createSuccess({ command: "host-yield.pause", data: { file, dryRun: false, lease: settled, targets, newlyApplied: result.newlyApplied, errors: result.errors } });
}

export function runHostYieldRenewCommand(options: { ttl?: string; level?: string }, dependencies: HostYieldDependencies = {}): CommandSuccess<HostYieldStatusData> {
  refuseWhenParked("renew", dependencies);
  const { host, file } = context(dependencies);
  let ttlMinutes: number;
  try {
    if (options.level !== undefined) parseLevel(options.level);
    ttlMinutes = parseTtlMinutes(options.ttl);
  } catch (error) {
    throw validationError((error as Error).message);
  }
  const lease = readLease(file);
  const now = host.now();
  if (lease === null || isExpired(lease, now)) throw validationError("No active host-yield lease to renew. Start one with `arcadia host-yield pause`.");
  // A freeze lease found on disk is enforced as throttle; renewing it records that. Its applied entries stay so resume still continues them.
  const renewed = { ...lease, level: lease.level === "freeze" ? ("throttle" as const) : lease.level, expiresAt: new Date(now.getTime() + ttlMinutes * 60_000).toISOString() };
  writeLease(file, renewed);
  return createSuccess({ command: "host-yield.renew", data: { file, state: "active", lease: renewed, minutesLeft: ttlMinutes, reverted: [], errors: [] } });
}

export function runHostYieldResumeCommand(options: { force?: boolean }, dependencies: HostYieldDependencies = {}): CommandSuccess<HostYieldResumeData> {
  const { host, file } = context(dependencies);
  let lease: HostYieldLease | null;
  try {
    lease = readLease(file);
  } catch (error) {
    if (!options.force) throw validationError((error as Error).message);
    // An unreadable lease records nothing: revert the live Codex tree as if it had been throttled.
    lease = { ...newLease({ reason: "forced resume", owner: "operator", level: "freeze", ttlMinutes: 1, now: host.now(), includeCli: true }), applied: [] };
    // (level "freeze" here only widens the revert to SIGCONT every live Codex descendant; nothing is stopped.)
  }
  if (lease === null) {
    return createSuccess({ command: "host-yield.resume", data: { file, hadLease: false, lease: null, reverted: [], skipped: 0, errors: [] } });
  }
  const result = revert(lease, host);
  if (result.errors.length > 0 && !options.force) {
    throw validationError(`Resumed ${result.reverted.length} process(es) but ${result.errors.length} failed; the lease is kept so the host timer retries: ${result.errors.join("; ")}`);
  }
  removeLease(file);
  return createSuccess({ command: "host-yield.resume", data: { file, hadLease: true, lease, reverted: result.reverted, skipped: result.skipped.length, errors: result.errors } });
}

/**
 * The host timer's step (`production liveness-check`, once a minute, outside any
 * agent sandbox): re-sweep an active lease so new Codex commands are throttled
 * too, or revert an expired one. Returns null when there is no lease.
 */
export function runHostYieldTimerStep(dependencies: HostYieldDependencies = {}): { state: "active" | "expired_reverted"; leaseId: string; newlyApplied: number; reverted: number; errors: string[] } | null {
  const { host, file } = context(dependencies);
  const lease = readLease(file);
  if (lease === null) return null;
  if (isExpired(lease, host.now())) {
    const result = revert(lease, host);
    if (result.errors.length === 0) removeLease(file);
    return { state: "expired_reverted", leaseId: lease.id, newlyApplied: 0, reverted: result.reverted.length, errors: result.errors };
  }
  const result = sweep(lease, host);
  if (result.newlyApplied.length > 0) {
    // Re-read so a resume or renew that landed during the sweep is not overwritten.
    let current: HostYieldLease | null;
    try {
      current = readLease(file);
    } catch {
      current = null;
    }
    if (current?.id === lease.id) {
      writeLease(file, { ...current, applied: result.applied });
    } else {
      // The lease was resumed (or replaced) while this sweep ran: undo what this sweep just did,
      // because nothing else records it and nothing would ever revert it.
      const undone = revert({ ...lease, level: "yield", applied: result.newlyApplied }, host);
      return { state: "active", leaseId: lease.id, newlyApplied: 0, reverted: undone.reverted.length, errors: [...result.errors, ...undone.errors] };
    }
  }
  return { state: "active", leaseId: lease.id, newlyApplied: result.newlyApplied.length, reverted: 0, errors: result.errors };
}

function describe(lease: HostYieldLease): string {
  return `${lease.id}: ${lease.level}, reason "${lease.reason}", owner ${lease.owner}, until ${lease.expiresAt}`;
}

export function renderHostYieldStatus(response: CommandSuccess<HostYieldStatusData>): string[] {
  const { state, lease, minutesLeft: left, reverted, errors } = response.data;
  if (state === "none" || lease === null) return ["Host yield: none. Codex work runs normally."];
  if (state === "expired_reverted") {
    return [`Host yield ${lease.id} had expired; reverted ${reverted.length} process(es) and cleared it.`, ...errors.map((error) => `Error: ${error}`)];
  }
  return [`Host yield active, ${left} min left. ${describe(lease)}`, `${lease.applied.length} process(es) ${lease.level === "freeze" ? "stopped or throttled (freeze is not enforced; resume continues them)" : "throttled"}. Resume: arcadia host-yield resume`];
}

export function renderHostYieldPause(response: CommandSuccess<HostYieldPauseData>): string[] {
  const { dryRun, lease, targets, newlyApplied, errors } = response.data;
  const lines = targets.map((target) => `  background ${target.pid} ${target.args.slice(0, 120)}`);
  if (dryRun) return [`Dry run (${lease.level}): ${targets.length} process(es) would be acted on; nothing written or touched.`, ...lines];
  return [
    `Host yield set: ${describe(lease)}.`,
    `${newlyApplied.length} process(es) acted on now; the host timer re-sweeps every minute and reverts at expiry.`,
    ...lines,
    ...errors.map((error) => `Error: ${error}`),
    "Resume: arcadia host-yield resume"
  ];
}

export function renderHostYieldResume(response: CommandSuccess<HostYieldResumeData>): string[] {
  const { hadLease, lease, reverted, skipped, errors } = response.data;
  if (!hadLease || lease === null) return ["No host-yield lease; nothing to resume."];
  return [`Resumed ${lease.id}: ${reverted.length} process(es) reverted, ${skipped} already gone.`, ...errors.map((error) => `Error: ${error}`)];
}
