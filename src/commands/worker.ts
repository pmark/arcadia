import { captureDiagnosticWorkerBinding, liveWorkerClaudeUsageRequest, processWorkerClaudeUsageRequest, type DiagnosticWorkerBinding, type DiagnosticPolicy, type DiagnosticDependencies } from "../production/workerClaudeUsageDiagnostic.js";
import { Worker, isMainThread, workerData } from "node:worker_threads";
import { withReadOnlyDatabase } from "../db/connection.js";
import { getProjectMetadata, listProjects } from "../db/repositories.js";
import { countLiveAdmissions, readProductionPolicySafely } from "../production/policy.js";
import { finalizeWorkerFailure } from "../execution/runFinalization.js";
import { tickRecurringSchedules } from "../recurring/scheduler.js";
import { refuseInExperimentWorkspace } from "../workspace/experimentGuard.js";
import { appendFileSync, lstatSync, realpathSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { validateGoBrokerWorkerCode, validateGoBrokerWorkerDefaults } from "./goBrokerInstall.js";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { requireResolvedWorkspace } from "../workspace/resolve.js";
import { validationError } from "../cli/errors.js";
import { miseLeadingPath, miseNodeArgv, resolveMiseExecutable } from "../runtime/mise.js";
import { openDatabase } from "../db/connection.js";
import {
  claimNextPendingRun,
  getCodexInvocation,
  getExecutionPlan,
  getExecutionRun,
  getReviewItem,
  listOrphanedRuns,
  updateExecutionRunStatus,
  updateExecutionRunStep,
} from "../db/repositories.js";
import { executeClaimedReviewRun } from "../execution/claimedReviewRun.js";
import { executePlan } from "../execution/runner.js";
import { isPlanningApprovalDecision } from "../execution/planningAuthorization.js";
import { loadPhase3Registries, validatePhase3Registries } from "../intent/registries.js";
import { CAPACITY_ADMISSION_LIMITS } from "../codingAgents/capacity.js";
import { refreshClaudeCapacityBeforeAdmission } from "../production/capacityPreAdmission.js";
import { runManagedProductionTick } from "../production/tick.js";
import { probeWorkerCapability } from "../production/sessionCapability.js";
import { startRedAlertDiagnosisInBackground } from "../production/redAlertDiagnosis.js";

import { TRANSPORT_FRESHNESS_MS, processPreservationRequests, refreshPreservationHeartbeat, transportHeartbeatDiagnostic, transportPublishedSince } from "../sessions/preservationTransport.js";
import { PRESERVATION_HEARTBEAT_REFRESH_MS } from "../sessions/transportHeartbeat.js";
import { MANAGED_SESSION_TMUX_PREFIX, tmuxQueryEnv } from "../sessions/index.js";
import { auditArcadiaLaunchAgents, canonicalWorkspaceIdentity, type LaunchAgentAudit } from "../runtime/launchAgents.js";
import { startHeartbeatBeacon as defaultStartHeartbeatBeacon, type HeartbeatBeacon } from "./workerHeartbeatBeaconExecutor.js";

const POLL_INTERVAL_MS = 2_000;
// Captured at module load, not inferred from mutable source HEAD at request time.
const diagnosticWorkerBinding = captureDiagnosticWorkerBinding(import.meta.url);
export async function pollWorkerClaudeUsageDiagnostics(workspace: string, owns: () => boolean = () => false, fixture?: {
  binding: DiagnosticWorkerBinding; repositories: string[]; policy: () => DiagnosticPolicy; dependencies: DiagnosticDependencies;
}, options: {
  /** The owning worker's boot binding; the poller thread receives it from the main thread. */
  bootBinding?: DiagnosticWorkerBinding | null;
  /** Runs a live request inside the worker's tick envelope (see `withTickEnvelope`). */
  exclusive?: (run: () => Promise<void>) => Promise<void>;
  /**
   * Beside the tick (the poller thread): write no beat for a worker that has
   * lost its ownership fence, or whose main event loop has stamped no progress
   * for `mainLoopStaleMs`, so a wedged tick still reads stale to START before
   * anything is claimed, as it did when the poll ran inside the tick.
   */
  beside?: { mainLoopAt: () => number; mainLoopStaleMs: number };
} = {}): Promise<void> {
  if (process.env.CODEX_SANDBOX) return;
  const bootBinding = options.bootBinding !== undefined ? options.bootBinding : diagnosticWorkerBinding;
  let mainLoopAt: number | undefined;
  if (options.beside) {
    if (!owns()) return;
    mainLoopAt = options.beside.mainLoopAt();
    if (!(Date.now() - mainLoopAt <= options.beside.mainLoopStaleMs)) return;
  }
  mkdirSync(path.join(workspace, ".arcadia"), {recursive: true});
  replaceWorkerHeartbeat(path.join(workspace, ".arcadia/worker-claude-usage-heartbeat.json"), {
    at: Date.now(), binding: bootBinding, ...(mainLoopAt !== undefined ? { mainLoopAt } : {})
  }, 0o600);
  const binding = fixture?.binding ?? bootBinding;
  if (!binding || !owns()) return;
  const repositories = fixture?.repositories ?? withReadOnlyDatabase(workspace, db => listProjects(db)
    .filter(project => project.status === "active")
    .map(project => getProjectMetadata(db, project.id)?.repo_path).filter((repo): repo is string => Boolean(repo)));
  const policy = fixture?.policy ?? (() => withReadOnlyDatabase(workspace, db => {
    const read = readProductionPolicySafely(db);
    if (read.status !== "ok") return {state: "unknown" as const, revision: -1, epoch: -1, liveAdmissions: -1, ownsWorker: owns()};
    return {state: read.policy.desiredState, revision: read.policy.revision, epoch: read.policy.epoch,
      liveAdmissions: countLiveAdmissions(db, read.policy.epoch, new Date().toISOString()), ownsWorker: owns()};
  }));
  let failed = false;
  const processAll = async (targets: string[]) => {
    for (const repository of targets) {
      try { await processWorkerClaudeUsageRequest(workspace, repository, binding, policy, fixture?.dependencies); }
      catch { failed = true; }
    }
  };
  // Beside the tick, a request is only ever answered inside the tick envelope,
  // so no tick body claims or runs work while the check reads the sign-in
  // (Decisions 0141 and 0143: zero active Runs and Sessions during the check).
  // Only a live request (a valid nonce with no receipt yet) is processed;
  // anything else would only return null or the existing receipt, and an
  // answered request stays in the checkout until the next press archives it,
  // so taking the envelope for it would tie every beat back to the tick. A
  // request that turns live after this read waits for the next poll rather
  // than running outside the envelope.
  if (!options.exclusive) await processAll(repositories);
  else {
    const live = repositories.filter(repository => liveWorkerClaudeUsageRequest(workspace, repository));
    if (live.length) await options.exclusive(() => processAll(live));
  }
  if (failed) throw new Error("diagnostic_poll_unavailable");
}

/**
 * The diagnostic poll's own loop (Issue #3122): one poll at a time, the next
 * scheduled only after the previous settles, at a fixed interval. It used to
 * run as the tick's first step, so the usage heartbeat it writes aged by a
 * whole tick (21-30 s observed at load1 ~5) and START's sign-in lead wait
 * refused a healthy worker after the card was consumed. A failure streak logs
 * once, then once every REPEATED_FAILURE_LOG_INTERVAL polls, never its text.
 */
export function runUsagePollLoop(options: {
  poll: () => Promise<void>;
  logfile: string;
  intervalMs?: number;
  schedule?: (callback: () => void, delayMs: number) => void;
}): { stop: () => void } {
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
  const schedule = options.schedule ?? ((callback: () => void, delayMs: number) => { setTimeout(callback, delayMs); });
  let stopped = false;
  let consecutiveFailures = 0;
  const run = () => {
    if (stopped) return;
    let polled: Promise<void>;
    try { polled = options.poll(); } catch (error) { polled = Promise.reject(error instanceof Error ? error : new Error(String(error))); }
    polled.then(() => { consecutiveFailures = 0; }, () => {
      consecutiveFailures += 1;
      if (consecutiveFailures === 1 || consecutiveFailures % REPEATED_FAILURE_LOG_INTERVAL === 0) {
        log(options.logfile, "Worker Claude diagnostic polling unavailable.");
      }
    }).finally(() => { if (!stopped) schedule(run, intervalMs); });
  };
  run();
  return { stop: () => { stopped = true; } };
}

/**
 * One cell shared by the tick (main thread) and the poller thread: 0 free,
 * TICK_HOLDS while a tick body runs, DIAGNOSTIC_HOLDS while a request is
 * answered. Only a live request takes it, so routine beats never wait.
 */
// ES2024 `Atomics.waitAsync` (Node >= 16); the project's TypeScript lib predates it.
const waitAsync = (array: Int32Array, index: number, value: number) => (Atomics as unknown as {
  waitAsync(array: Int32Array, index: number, value: number): { async: false; value: string } | { async: true; value: Promise<string> };
}).waitAsync(array, index, value);
const ENVELOPE_FREE = 0;
const TICK_HOLDS = 1;
const DIAGNOSTIC_HOLDS = 2;
export async function withTickEnvelope<T>(cell: Int32Array, holder: typeof TICK_HOLDS | typeof DIAGNOSTIC_HOLDS, run: () => Promise<T> | T): Promise<T> {
  for (;;) {
    if (Atomics.compareExchange(cell, 0, ENVELOPE_FREE, holder) === ENVELOPE_FREE) break;
    const current = Atomics.load(cell, 0);
    if (current === ENVELOPE_FREE) continue;
    const waited = waitAsync(cell, 0, current);
    if (waited.async) await waited.value;
  }
  try { return await run(); }
  finally { releaseTickEnvelope(cell, holder); }
}
function releaseTickEnvelope(cell: Int32Array, holder: number): void {
  if (Atomics.compareExchange(cell, 0, holder, ENVELOPE_FREE) === holder) Atomics.notify(cell, 0);
}

const USAGE_POLLER_THREAD = "arcadia-worker-usage-poller-v1";
const USAGE_POLLER_RESTART_BACKOFF_MS = 500;
const USAGE_POLLER_RESTART_LIMIT = 5;
/**
 * How long the main event loop may go without stamping progress before the
 * poller withholds the usage beat. Above the tick body's measured stretches
 * between progress points (~10 s at load1 ~5), so a busy tick keeps its beat;
 * a wedged one stops it and START refuses before it claims anything.
 */
export const MAIN_LOOP_STALE_MS = 20_000;
/** Shared buffer layout: the envelope cell, then the main loop's last progress (epoch ms). */
const ENVELOPE_BYTES = 16;
const envelopeCell = (buffer: SharedArrayBuffer) => new Int32Array(buffer, 0, 1);
const mainLoopCell = (buffer: SharedArrayBuffer) => new BigInt64Array(buffer, 8, 1);
interface UsagePollerThreadData {
  kind: typeof USAGE_POLLER_THREAD;
  workspace: string;
  identity: WorkerIdentity;
  logfile: string;
  intervalMs: number;
  binding: DiagnosticWorkerBinding | null;
  envelope: SharedArrayBuffer;
  mainLoopStaleMs: number;
}
export interface WorkerUsagePoller {
  /** Runs one tick body inside the envelope a live diagnostic request shares. */
  envelope: <T>(run: () => Promise<T> | T) => Promise<T>;
  /** Stamp main-event-loop progress, which the poller requires before each beat. */
  markLoopProgress: () => void;
  stop: () => void;
}

/**
 * Start the diagnostic poller on its own thread, so the usage heartbeat and
 * request answers keep moving while a synchronous tick step blocks the main
 * event loop (the tick body measured ~10 s between progress points at load1
 * ~5). The thread is the poller itself, not a proxy: a beat means requests are
 * being read. Restarted with a bounded backoff like the heartbeat beacon.
 */
export function startWorkerUsagePoller(workspacePath: string, identity: WorkerIdentity, logfile: string, options: {
  intervalMs?: number; env?: NodeJS.ProcessEnv; binding?: DiagnosticWorkerBinding | null; mainLoopStaleMs?: number;
} = {}): WorkerUsagePoller {
  const envelope = new SharedArrayBuffer(ENVELOPE_BYTES);
  const cell = envelopeCell(envelope);
  const progress = mainLoopCell(envelope);
  const markLoopProgress = () => { Atomics.store(progress, 0, BigInt(Date.now())); };
  markLoopProgress();
  const data: UsagePollerThreadData = {
    kind: USAGE_POLLER_THREAD, workspace: workspacePath, identity, logfile,
    intervalMs: options.intervalMs ?? POLL_INTERVAL_MS,
    binding: options.binding !== undefined ? options.binding : diagnosticWorkerBinding, envelope,
    mainLoopStaleMs: options.mainLoopStaleMs ?? MAIN_LOOP_STALE_MS
  };
  const typescript = import.meta.url.endsWith(".ts");
  let stopped = false;
  let restarts = 0;
  let thread: Worker | null = null;
  const retry = (reason: string) => {
    if (stopped) return;
    restarts += 1;
    if (restarts > USAGE_POLLER_RESTART_LIMIT) {
      log(logfile, `ERROR: Worker Claude diagnostic poller failed ${restarts - 1} times in a row (${reason}); giving up. START refuses on a stale usage heartbeat until the worker restarts.`);
      return;
    }
    log(logfile, `Worker Claude diagnostic poller ${reason}; restarting it in ${USAGE_POLLER_RESTART_BACKOFF_MS}ms (attempt ${restarts}/${USAGE_POLLER_RESTART_LIMIT}).`);
    setTimeout(spawn, USAGE_POLLER_RESTART_BACKOFF_MS);
  };
  const spawn = () => {
    if (stopped) return;
    let started: Worker;
    try {
      // A source (tsx) run registers tsx inside the thread first: `--import`
      // in a Worker's execArgv does not install the loader for that thread.
      const threadOptions = { workerData: data, execArgv: [], ...(options.env ? { env: options.env } : {}) };
      started = typescript
        ? new Worker(`import(${JSON.stringify(import.meta.resolve("tsx/esm/api"))}).then((api) => { api.register(); return import(${JSON.stringify(import.meta.url)}); });`, { ...threadOptions, eval: true })
        : new Worker(new URL(import.meta.url), threadOptions);
    } catch (error) {
      retry(`failed to start: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    thread = started;
    const healthy = setTimeout(() => { restarts = 0; }, BEACON_HEALTH_RESET_MS);
    healthy.unref?.();
    started.on("error", (error) => log(logfile, `Worker Claude diagnostic poller error: ${error.message}`));
    started.on("exit", (code) => {
      clearTimeout(healthy);
      // A thread that died holding the envelope must not block the tick.
      releaseTickEnvelope(cell, DIAGNOSTIC_HOLDS);
      retry(`exited (code ${code})`);
    });
  };
  spawn();
  return {
    envelope: (run) => withTickEnvelope(cell, TICK_HOLDS, run),
    markLoopProgress,
    stop: () => {
      stopped = true;
      void thread?.terminate();
    }
  };
}

function runUsagePollerThread(data: UsagePollerThreadData): void {
  const cell = envelopeCell(data.envelope);
  const progress = mainLoopCell(data.envelope);
  runUsagePollLoop({
    logfile: data.logfile,
    intervalMs: data.intervalMs,
    poll: () => pollWorkerClaudeUsageDiagnostics(data.workspace, () => ownsWorker(data.workspace, data.identity), undefined, {
      bootBinding: data.binding,
      exclusive: (run) => withTickEnvelope(cell, DIAGNOSTIC_HOLDS, run),
      beside: { mainLoopAt: () => Number(Atomics.load(progress, 0)), mainLoopStaleMs: data.mainLoopStaleMs }
    })
  });
}

/**
 * How long the worker's own heartbeat may go unrefreshed before the process
 * that wrote it is presumed hung rather than merely busy.
 *
 * This is deliberately the identical number the preservation transport uses to
 * refuse (see `TRANSPORT_FRESHNESS_MS`, exported rather than copied): both
 * answer "has the worker stopped refreshing?", and two constants would let
 * `arcadia worker status` report a process healthy while
 * `arcadia-preserve-broker-*` refuses it on the same evidence.
 */
const WORKER_HEARTBEAT_FRESHNESS_MS = TRANSPORT_FRESHNESS_MS;

/**
 * How long a hung worker is given to honour SIGTERM before it is killed, and
 * how long the kernel is given to reap it afterwards. SIGTERM first is not
 * politeness: a worker that is merely slow gets to finish its tick and clean
 * up its own pidfile.
 */
const WORKER_TERMINATE_GRACE_MS = 5_000;
const WORKER_KILL_GRACE_MS = 2_000;
const WORKER_EXIT_POLL_MS = 100;

/**
 * A ceiling on a single tick iteration -- measured since the iteration's last
 * reported progress point (see `markTickStarted`) -- independent of the
 * heartbeat beacon.
 *
 * The beacon (see `workerHeartbeatBeaconExecutor.ts`) proves the worker
 * process is alive and its event loop has not exited; a separate OS process
 * cannot prove the *event loop itself* is still making progress. Without this
 * ceiling, a worker truly wedged forever inside one synchronous step -- not
 * merely busy, but never going to return -- would keep the beacon refreshing
 * its heartbeat and would never be recovered by `start` or escalated by
 * `stop`, which is the false negative CodeRabbit flagged on this PR.
 *
 * Set well above any legitimate step observed so far (Issue #617's worst was
 * 292s) so a slow-but-finite step is never caught by it, while still bounding
 * how long a truly hung tick can hold the workspace.
 */
export const MAX_TICK_DURATION_MS = 30 * 60_000;

/**
 * A transient tick failure should be loud; a persistent one must not become an
 * unbounded log. The first failure of a streak logs in full, then one summary
 * line every this many failures (~60s at the 2s interval), and a recovery line
 * when a tick finally succeeds. `worker.log` is never rotated, so without this
 * a permanently unopenable workspace grew it by roughly 43k lines/day.
 */
const REPEATED_FAILURE_LOG_INTERVAL = 30;

/**
 * Bounds how hard `runWorkerStartCommand` chases a beacon that keeps dying:
 * a delay before each restart so a beacon that fails immediately cannot fork
 * a fresh child in a tight loop, and a limit after which it gives up and logs
 * a persistent failure instead of forking forever.
 */
const BEACON_RESTART_BACKOFF_MS = 500;
const BEACON_RESTART_LIMIT = 5;
/** A replacement beacon that stays up this long counts as recovered, so the
 * restart count resets — otherwise old, unrelated failures from earlier in a
 * long-running worker's life would eventually exhaust the limit and disable
 * the beacon permanently even though each replacement was actually healthy. */
const BEACON_HEALTH_RESET_MS = 5 * 60_000;

export interface WorkerOptions {
  workspace: string;
  /**
   * Decision 0161: reinstall this existing `com.arcadia.local.<key>.worker` launch agent (the label
   * scripts/restart-services-impl.sh writes) as a protected compiled worker and restart it. Honoured only when this
   * command itself runs from a registered compiled release.
   */
  replaceLabel?: string;
}

/**
 * The install command normally talks to launchd and waits for the host worker.
 * Keeping those two effects injectable lets the refusal and readiness contract
 * be covered without depending on a live macOS service.
 */
export interface WorkerInstallDependencies extends ProcessAncestryDependencies {
  execFileSync?: typeof execFileSync;
  waitForRoutes?: typeof waitForWorkerRoutes;
  auditLaunchAgents?: typeof auditArcadiaLaunchAgents;
  now?: () => number;
  /** Fixture seam for the compiled-release check; the CLI never sets it. */
  resolveProtectedLaunch?: () => ProtectedWorkerLaunch | undefined;
  /** Fixture seam for the bounded wait between launchd polls. */
  sleepMs?: (ms: number) => void;
  /** Fixture seam: the workspace a `worker start` without --workspace resolves to. */
  ambientWorkspace?: () => string;
}

/**
 * Overridable so a deterministic test can prove the Session-descendant
 * refusal below without a real tmux server: fabricate a process tree and a
 * pane roster instead of shelling out to `ps`/`tmux`.
 */
export interface ProcessAncestryDependencies {
  /** Every process the host can see, as {pid, ppid} pairs. */
  listProcesses?: () => Array<{ pid: number; ppid: number }>;
  /** Every live tmux pane's leader PID and the name of the session that owns
   * it, across the whole tmux server. Empty exactly when no tmux server is
   * running at all -- the honest answer for the operator's own terminal and
   * for launchd, neither of which runs under tmux, and for a host where tmux
   * is not pinned as a project tool at all. Any other failure (an
   * unresolvable executable when tmux *is* expected to exist, a corrupted or
   * permission-denied socket) throws instead of returning empty, so the
   * caller fails closed rather than reading a broken query as "safe". */
  listTmuxPanes?: () => Array<{ pid: number; sessionName: string }>;
}

function defaultListProcesses(): Array<{ pid: number; ppid: number }> {
  try {
    const output = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
    return output
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const [pid, ppid] = line.split(/\s+/).map(Number);
        return { pid, ppid };
      })
      .filter((entry) => Number.isInteger(entry.pid) && Number.isInteger(entry.ppid));
  } catch {
    return [];
  }
}

/**
 * The two stable messages tmux prints when there is simply no server to talk
 * to -- the only failure that genuinely proves no managed Session can be
 * live. The wording differs by platform: macOS says "no server running on
 * <socket>"; Linux (this repo's CI runner) says "error connecting to
 * <socket> (No such file or directory)" for the identical condition (no
 * socket file at all). Any other message -- a permissions error, a
 * corrupted socket, anything else -- is left unmatched so it propagates.
 */
const NO_TMUX_SERVER_PATTERNS = [/no server running on/, /error connecting to .* \(no such file or directory\)/i];

export function isNoTmuxServerError(error: unknown): boolean {
  const stderr = (error as { stderr?: unknown } | null | undefined)?.stderr;
  return typeof stderr === "string" && NO_TMUX_SERVER_PATTERNS.some((pattern) => pattern.test(stderr));
}

function defaultListTmuxPanes(): Array<{ pid: number; sessionName: string }> {
  // `tmuxQueryEnv` strips `TMUX`/`TMUX_TMPDIR`, which pick which tmux server
  // socket a call talks to. This is the same helper `systemTmux` uses to
  // *launch* a managed Session, so launch and this lookup can never land on
  // different sockets -- inheriting the caller's own environment here would
  // let a Session redirect the query at a nonexistent socket (or, absent a
  // shared helper, let launch and lookup silently disagree on which real
  // socket to use).
  let output: string;
  try {
    output = execFileSync("tmux", ["list-panes", "-a", "-F", "#{pane_pid} #{session_name}"], { encoding: "utf8", env: tmuxQueryEnv() });
  } catch (error) {
    if (isNoTmuxServerError(error)) {
      // The expected, benign case: no tmux server at all, e.g. the operator's
      // own plain terminal. Every managed Session launches through tmux, so
      // no server genuinely means no Session can be live.
      return [];
    }
    // Any other failure -- a missing tmux executable, a corrupted or
    // unreadable socket, a permissions error -- is not proof that no managed
    // Session is live. Propagate it so the caller fails closed instead of
    // silently reading a broken query as "safe" (CWE-427).
    throw error;
  }
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const spaceIndex = line.indexOf(" ");
      return { pid: Number(line.slice(0, spaceIndex)), sessionName: line.slice(spaceIndex + 1) };
    })
    .filter((entry) => Number.isInteger(entry.pid));
}

/**
 * The name of the managed-Session tmux session `pid` is running inside, or
 * null when it is not.
 *
 * This walks the host's real process tree instead of trusting an environment
 * variable or the current working directory -- both of which a Session
 * process can clear or change without ever leaving tmux, exactly the forgery
 * this check exists to resist (Issue #611). A managed Session always launches
 * through `tmux new-session`, so its pane leader PID is a genuine ancestor of
 * every process the Session ever spawns, no matter what that process does to
 * its own environment or directory.
 *
 * Known limitation: this is an ancestry check, not a credential. A process
 * that deliberately detaches from its pane (double-forking or re-parenting
 * itself to init before invoking a worker command) can still escape it. That
 * is a materially harder, deliberate evasion than the incidental env-clearing
 * or `cd`ing Issue #611 is about, and closing it would need an operator-only
 * credential rather than a process-tree fact -- a larger change than this
 * Action's scope. Treat this guard as resisting incidental misuse, not a
 * fully adversarial one.
 */
export function findEnclosingManagedSessionTmuxName(
  pid: number = process.pid,
  dependencies: ProcessAncestryDependencies = {}
): string | null {
  const panes = (dependencies.listTmuxPanes ?? defaultListTmuxPanes)();
  const managedPanePids = new Map(
    panes
      .filter((pane) => pane.sessionName.startsWith(MANAGED_SESSION_TMUX_PREFIX))
      .map((pane) => [pane.pid, pane.sessionName] as const)
  );
  if (managedPanePids.size === 0) return null;

  const ppidByPid = new Map((dependencies.listProcesses ?? defaultListProcesses)().map((entry) => [entry.pid, entry.ppid]));
  let current = pid;
  for (let hops = 0; hops < 200; hops += 1) {
    const matched = managedPanePids.get(current);
    if (matched) return matched;
    const parent = ppidByPid.get(current);
    if (parent === undefined || parent === current || parent <= 1) return null;
    current = parent;
  }
  return null;
}

/**
 * Refuse a worker lifecycle mutation when the calling process descends from a
 * managed coding-agent Session, so a dispatched Session can never stop,
 * start, or reinstall the shared host worker it is itself running under. The
 * operator's own terminal and the launchd agent are never a tmux descendant
 * of an Arcadia-managed Session, so this is a no-op for both.
 */
function refuseIfManagedSession(operation: string, dependencies: ProcessAncestryDependencies): void {
  const listTmuxPanes = dependencies.listTmuxPanes ?? defaultListTmuxPanes;
  let panes: Array<{ pid: number; sessionName: string }>;
  try {
    panes = listTmuxPanes();
  } catch (error) {
    // The pane query failed for a reason other than "no tmux server exists"
    // (see `defaultListTmuxPanes`) -- unverifiable, so fail closed rather than
    // proceed as if no managed Session could be live.
    throw validationError(
      `Refusing to ${operation} the shared host worker: this process's Session ancestry could not be verified because the tmux pane query failed unexpectedly (${error instanceof Error ? error.message : String(error)}).`,
      { remedy: "Run this from the operator's own terminal, or let launchd manage the worker, where the tmux pane query is normally reliable." }
    );
  }
  const hasManagedPane = panes.some((pane) => pane.sessionName.startsWith(MANAGED_SESSION_TMUX_PREFIX));
  if (!hasManagedPane) return;

  const listProcesses = dependencies.listProcesses ?? defaultListProcesses;
  const processes = listProcesses();
  if (processes.length === 0) {
    // A managed Session's pane is live, but the host process table came back
    // empty -- `ps` failed, is missing, or is being shadowed. A real host
    // always sees at least itself, so this is never the honest "not inside a
    // Session" answer; refuse rather than let an unreadable process table
    // silently stand in for "safe".
    throw validationError(
      `Refusing to ${operation} the shared host worker: a managed coding-agent Session's tmux pane is live and this process's ancestry could not be verified because the host process table could not be read.`,
      { remedy: "Run this from the operator's own terminal, or let launchd manage the worker, where the host process table is normally readable." }
    );
  }

  const sessionName = findEnclosingManagedSessionTmuxName(process.pid, { listTmuxPanes: () => panes, listProcesses: () => processes });
  if (sessionName === null) return;
  throw validationError(
    `Refusing to ${operation} the shared host worker: this process is running inside managed coding-agent Session tmux session "${sessionName}".`,
    {
      tmuxSessionName: sessionName,
      remedy: "Run this from the operator's own terminal, or let launchd manage the worker. A dispatched Session must not control the lifecycle of the worker it runs under."
    }
  );
}

function arcadiaDir(workspacePath: string): string {
  return path.join(workspacePath, ".arcadia");
}

function pidfilePath(workspacePath: string): string {
  return path.join(arcadiaDir(workspacePath), "worker.pid");
}

function logPath(workspacePath: string): string {
  return path.join(arcadiaDir(workspacePath), "worker.log");
}

/**
 * A separate file from `worker.pid`, and deliberately never written by the
 * beacon: the beacon proves the process and its event loop have not exited,
 * this proves the event loop is still cycling. See `MAX_TICK_DURATION_MS`.
 */
function tickMarkerPath(workspacePath: string): string {
  return path.join(arcadiaDir(workspacePath), "worker.tick-started");
}

export interface WorkerIdentity {
  pid: number;
  owner: string;
}

interface WorkerRecord extends WorkerIdentity {
  at: number;
}

export function readWorkerRecord(workspacePath: string): WorkerRecord | null {
  try {
    const raw = readFileSync(pidfilePath(workspacePath), "utf8").trim();
    const value = JSON.parse(raw) as { pid?: unknown; owner?: unknown; at?: unknown };
    return typeof value.pid === "number" && value.pid > 0 &&
      typeof value.owner === "string" && value.owner.length > 0 &&
      typeof value.at === "number"
      ? { pid: value.pid, owner: value.owner, at: value.at }
      : null;
  } catch {
    return null;
  }
}

function readWorkerIdentity(workspacePath: string): WorkerIdentity | null {
  const record = readWorkerRecord(workspacePath);
  return record ? { pid: record.pid, owner: record.owner } : null;
}

function writeWorkerHeartbeat(workspacePath: string, identity: WorkerIdentity, at = Date.now()): void {
  // Identity and freshness must be one record. Writing separate pid and
  // heartbeat files let a concurrent start observe a new owner with an old
  // heartbeat and replace a live worker.
  replaceWorkerHeartbeat(pidfilePath(workspacePath), { ...identity, at });
}

function replaceWorkerHeartbeat(target: string, record: object, mode?: number): void {
  // A reader that overlaps a refresh must still see a complete record.
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(record), { encoding: "utf8", mode });
    renameSync(temporary, target);
  } finally {
    try { unlinkSync(temporary); } catch {}
  }
}

/**
 * True only when the record is old enough to *prove* its owner stopped
 * refreshing it.
 *
 * The test is "definitely older than the window", not "not fresh", because
 * `arcadia worker start` acts on it destructively. A record stamped in the
 * future is a clock skew, not evidence of a hang, and terminating a healthy
 * worker over one would be worse than waiting for the clock to catch up.
 */
function isStaleWorkerHeartbeat(record: WorkerRecord | null, now = Date.now()): boolean {
  return record !== null && now - record.at >= WORKER_HEARTBEAT_FRESHNESS_MS;
}

/** Stamped synchronously at the very start of a tick iteration -- before any
 * blocking work -- re-stamped at each progress point the iteration reports
 * (the tick's heartbeat, called between steps and right before a bounded
 * reviewer run), and removed once that iteration ends. The ceiling therefore
 * bounds the time since the event loop last proved progress, not the whole
 * iteration. */
function markTickStarted(workspacePath: string, identity: WorkerIdentity, at = Date.now()): void {
  try { writeFileSync(tickMarkerPath(workspacePath), JSON.stringify({ ...identity, at }), "utf8"); } catch {}
}

function clearTickMarker(workspacePath: string): void {
  try { unlinkSync(tickMarkerPath(workspacePath)); } catch {}
}

/** Only a marker written by the record's own owner counts -- a marker left by
 * a since-replaced worker must not indict its successor. */
export function readTickStartedAt(workspacePath: string, owner: WorkerIdentity): number | null {
  try {
    const raw = readFileSync(tickMarkerPath(workspacePath), "utf8");
    const value = JSON.parse(raw) as { pid?: unknown; owner?: unknown; at?: unknown };
    return value.pid === owner.pid && value.owner === owner.owner && typeof value.at === "number" ? value.at : null;
  } catch {
    return null;
  }
}

/**
 * True only when a tick this worker itself started has been running longer
 * than `MAX_TICK_DURATION_MS` -- evidence the event loop stopped progressing
 * that the beacon's out-of-process heartbeat cannot provide (it can only
 * prove the process and its event loop have not exited).
 */
function isTickOverlong(workspacePath: string, record: WorkerRecord, now = Date.now()): boolean {
  const startedAt = readTickStartedAt(workspacePath, record);
  return startedAt !== null && now - startedAt >= MAX_TICK_DURATION_MS;
}

/**
 * What the workspace pidfile means right now.
 *
 * `running` is a live PID with a heartbeat inside the freshness window;
 * `unhealthy` is a live PID that stopped refreshing it — hung, not absent;
 * `stopped` is no PID at all, or one that is gone. `status` reports this and
 * `start` branches on it, so the two can never disagree about one pidfile.
 */
export type WorkerHealth = "running" | "unhealthy" | "stopped";

export function classifyWorkerHealth(
  record: WorkerRecord | null,
  legacyPid: number | null,
  isAlive: (pid: number) => boolean,
  now = Date.now()
): { health: WorkerHealth; pid: number | null } {
  const pid = record?.pid ?? legacyPid;
  if (pid === null) return { health: "stopped", pid: null };
  if (!isAlive(pid)) return { health: "stopped", pid };
  return { health: record !== null && !isStaleWorkerHeartbeat(record, now) ? "running" : "unhealthy", pid };
}

function ownsWorker(workspacePath: string, identity: WorkerIdentity): boolean {
  const current = readWorkerIdentity(workspacePath);
  return current?.pid === identity.pid && current.owner === identity.owner;
}

function log(logfile: string, message: string): void {
  const line = `${new Date().toISOString()} ${message}\n`;
  try { appendFileSync(logfile, line, "utf8"); } catch {}
  process.stdout.write(line);
}

/**
 * Pre-ownership workers wrote only a decimal PID. A live record is not safe to
 * adopt: it has no owner token to fence, so a new process must leave it alone
 * until launchd stops it during an explicit restart.
 */
function readLegacyPid(workspacePath: string): number | null {
  try {
    const raw = readFileSync(pidfilePath(workspacePath), "utf8").trim();
    return /^[1-9]\d*$/.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

/**
 * A failed signal probe is not evidence that a process is gone. In particular,
 * an unattended coding-agent sandbox can receive EPERM while the host worker
 * is alive. Only ESRCH permits replacing or deleting a recorded owner.
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** Written when this worker loses the pidfile race to a process under another label; cleared by the next successful start. */
export function lockLostSignalPath(workspacePath: string): string {
  return path.join(arcadiaDir(workspacePath), "worker-lock-lost.json");
}

export interface WorkerLockLostSignal {
  at: string;
  /** This worker's own launchd label (XPC_SERVICE_NAME), or null when run by hand. */
  loserLabel: string | null;
  loserPid: number;
  holderPid: number;
  /** The launchd job that owns the holder, or null when the holder is not a launchd job. */
  holderLabel: string | null;
}

/** The launchd label owning `pid`, from `launchctl list` (PID, status, label columns); null when it has none. Read-only. */
export function launchdLabelForPid(pid: number, exec: typeof execFileSync = execFileSync): string | null {
  try {
    const out = String(exec("launchctl", ["list"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }));
    for (const line of out.split("\n")) {
      const [first, , label] = line.trim().split(/\s+/);
      if (first === String(pid) && label) return label;
    }
  } catch {}
  return null;
}

export interface LostWorkerLockDependencies {
  /** This worker's own launchd label; default is the XPC_SERVICE_NAME launchd sets in a job's environment. */
  ownLabel?: () => string | null;
  holderLabel?: (pid: number) => string | null;
}

/**
 * Issue #2179: a worker that finds a live holder of the pidfile exits 0 (a non-zero exit would be a launchd crash loop,
 * #303), so the exit status says nothing. When the holder runs under a different launchd label, or none, the loss must
 * not be silent: an ERROR line in worker.log naming the competing label, the operator's remedy, and a signal file that
 * `worker status` reports until a worker next starts. Returns the signal, or null when the holder is this same job (a
 * benign restart overlap). Never boots out, kills or restarts anything.
 */
export function reportLostWorkerLock(workspacePath: string, logfile: string, holderPid: number, dependencies: LostWorkerLockDependencies = {}): WorkerLockLostSignal | null {
  const ownLabel = (dependencies.ownLabel ?? (() => { const name = process.env["XPC_SERVICE_NAME"]?.trim(); return name && /^com\./.test(name) ? name : null; }))();
  const holderLabel = (dependencies.holderLabel ?? launchdLabelForPid)(holderPid);
  if (ownLabel && holderLabel === ownLabel) return null;
  const signal: WorkerLockLostSignal = { at: new Date().toISOString(), loserLabel: ownLabel, loserPid: process.pid, holderPid, holderLabel };
  try { writeFileSync(lockLostSignalPath(workspacePath), `${JSON.stringify(signal)}\n`, "utf8"); } catch {}
  const who = holderLabel ? `launchd job ${holderLabel}` : "a process that is not a launchd job";
  const remedy = holderLabel
    ? ` Operator remedy, not run here: ${launchdBootoutCommand(holderLabel)}, then move its plist out of ~/Library/LaunchAgents, then launchctl kickstart -k gui/$(id -u)/${ownLabel ?? "<managed worker label>"}.`
    : " Stop that process, then restart this worker.";
  log(logfile, `ERROR: ${ownLabel ?? "this worker"} (PID ${process.pid}) lost the worker lock to PID ${holderPid}, ${who}, and is NOT running. START cards refuse until the managed worker holds the lock.${remedy}`);
  return signal;
}

export function readLockLostSignal(workspacePath: string): WorkerLockLostSignal | null {
  try { return JSON.parse(readFileSync(lockLostSignalPath(workspacePath), "utf8")) as WorkerLockLostSignal; } catch { return null; }
}

export interface WorkerTickOptions {
  workspacePath: string;
  pid: number;
  logfile: string;
  identity?: WorkerIdentity;
  /** Overridable so a deterministic test can force a database-open failure. */
  openDb?: (workspacePath: string) => ReturnType<typeof openDatabase>;
  /** Overridable so a deterministic test can drive the loop without timers. */
  schedule?: (callback: () => void, delayMs: number) => void;
  /** Prevent a worker replaced after a blocked tick from resuming shared work. */
  ownsWorker?: () => boolean;
  /** Called exactly when a worker loses its workspace ownership fence. */
  onOwnershipLost?: () => void;
  /**
   * Asynchronous step that runs before each synchronous tick body (Decision
   * 0130: the read-only Claude usage refresh before admission). It must never
   * throw into the tick; a rejection is logged and the tick still runs, so a
   * failed refresh leaves the stale snapshot for admission to refuse.
   */
  preAdmission?: () => Promise<void>;
  /**
   * Runs each tick body inside the envelope the diagnostic poller thread takes
   * while it answers a request (Issue #3122). The poll itself no longer runs
   * in the tick: see `startWorkerUsagePoller`.
   */
  envelope?: (run: () => void) => Promise<void>;
  /** Stamps main-event-loop progress for the poller thread (see `MAIN_LOOP_STALE_MS`). */
  loopProgress?: () => void;
}

/**
 * The worker's tick loop.
 *
 * Opening the workspace database is part of the tick, not a precondition for
 * it. It used to run outside the error boundary — `const db = openDatabase(...)`
 * sat before the `try` — so a transient `SQLITE_BUSY` from shared-writer
 * contention escaped the loop as an uncaught exception and killed the worker
 * without writing anything to `worker.log` (GitHub issue #305). Every
 * synchronous step a tick takes now shares one boundary: a throw is logged as
 * `Worker tick error:` and the next tick is always scheduled.
 *
 * The boundary is deliberately synchronous. A rejected promise or a throw
 * inside some other callback is outside it, and the tick path contains neither:
 * every step it calls is synchronous. Should one ever be added, it needs its
 * own boundary rather than an assumption that this one covers it.
 */
export function createWorkerTick(options: WorkerTickOptions): () => void {
  const openDb = options.openDb ?? openDatabase;
  const schedule = options.schedule
    ?? ((callback: () => void, delayMs: number) => { setTimeout(callback, delayMs); });
  const owns = options.ownsWorker ?? (() => true);
  const onOwnershipLost = options.onOwnershipLost ?? (() => {});
  const loopProgress = () => { try { options.loopProgress?.(); } catch {} };

  // Consecutive synchronous failures, so a persistent one is summarized rather
  // than written once per 2s tick.
  let consecutiveFailures = 0;
  const identity = options.identity ?? { pid: options.pid, owner: "test" };

  let tick: () => void;
  const tickBody = () => {
    if (!owns()) {
      onOwnershipLost();
      return;
    }
    markTickStarted(options.workspacePath, identity);
    loopProgress();
    try {
      try { writeWorkerHeartbeat(options.workspacePath, identity); } catch {}
      const db = openDb(options.workspacePath);
      try {
        runWorkerIteration(db, options.workspacePath, options.pid, options.logfile, () => {
          // The iteration is synchronous and can block the event loop for
          // minutes, so the 5s timer above cannot fire while it runs. Without
          // this the worker's own record would age past the freshness window
          // during a perfectly healthy tick, and `start` would replace a worker
          // that is merely busy. Reaching this callback is itself proof the
          // iteration is progressing, so the tick-ceiling marker is re-stamped
          // too: a bounded step (such as a reviewer run) after it gets the
          // full ceiling.
          try { writeWorkerHeartbeat(options.workspacePath, identity); } catch {}
          markTickStarted(options.workspacePath, identity);
          loopProgress();
        });
      } finally {
        db.close();
      }
      if (consecutiveFailures > 0) {
        log(options.logfile, `Worker tick recovered after ${consecutiveFailures} consecutive failure${consecutiveFailures === 1 ? "" : "s"}.`);
        consecutiveFailures = 0;
      }
    } catch (error) {
      consecutiveFailures += 1;
      if (consecutiveFailures === 1 || consecutiveFailures % REPEATED_FAILURE_LOG_INTERVAL === 0) {
        const message = error instanceof Error ? error.message : String(error);
        const suffix = consecutiveFailures === 1 ? "" : ` (repeated ${consecutiveFailures} times)`;
        log(options.logfile, `Worker tick error: ${message}${suffix}`);
      }
    } finally {
      clearTickMarker(options.workspacePath);
      loopProgress();
      if (owns()) schedule(tick, POLL_INTERVAL_MS);
      else onOwnershipLost();
    }
  };

  const preAdmission = async () => {
    if (owns()) await options.preAdmission?.();
  };
  const envelope = options.envelope;
  const runBody = envelope
    ? () => envelope(tickBody).catch((error: unknown) => {
      log(options.logfile, `Worker tick envelope error: ${error instanceof Error ? error.message : String(error)}`);
    })
    : tickBody;
  if (!options.preAdmission && !envelope) { tick = tickBody; return tick; }
  tick = () => {
    if (!owns()) {
      onOwnershipLost();
      return;
    }
    // Stamp the tick as started so the bounded refresh counts toward the ceiling.
    try { markTickStarted(options.workspacePath, identity); } catch {}
    loopProgress();
    preAdmission()
      .catch((error: unknown) => {
        log(options.logfile, `Pre-admission refresh error: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(runBody);
  };
  return tick;
}

export interface WorkerStartDecision {
  action: "start" | "already-running" | "recover";
  pid: number | null;
}

/**
 * Whether this process may own the workspace, a live worker already does, or a
 * live worker has stopped refreshing its heartbeat and must be replaced.
 *
 * The already-running path is benign, not a failure: it is exactly what a
 * second launch agent for one workspace hits on every run. Reporting it as an
 * error is what made a `KeepAlive` agent respawn forever and write the refusal
 * into `.arcadia/worker.log` (GitHub issue #303). Keeping the decision separate
 * from the exit code lets a test prove the benign path without spawning one.
 *
 * `recover` is the case that used to be folded into `already-running`: a
 * process that is alive but whose heartbeat is older than the freshness
 * window. It is not busy — a busy worker still refreshes on its 5s timer and
 * between tick steps — it is hung, and nothing else in an unattended system
 * would ever replace it (GitHub issue #485). The caller still has to prove the
 * PID is really ours before signalling it; see `isWorkspaceWorkerCommand`.
 */
export function decideWorkerStart(
  existing: WorkerRecord | null,
  isAlive: (pid: number) => boolean,
  now = Date.now()
): WorkerStartDecision {
  if (!existing || !isAlive(existing.pid)) {
    return { action: "start", pid: null };
  }
  if (isStaleWorkerHeartbeat(existing, now)) {
    return { action: "recover", pid: existing.pid };
  }
  return { action: "already-running", pid: existing.pid };
}

/**
 * The full command line of a live PID, or null when it cannot be read.
 *
 * `ps` is used rather than `/proc` because the worker's host is macOS, and
 * because a failed probe must be distinguishable from a mismatched one: both
 * refuse, but only the second is evidence.
 */
export function processCommandLine(pid: number): string | null {
  try {
    const output = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).trim();
    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
}

/**
 * Whether a live PID is this workspace's own Arcadia worker rather than a
 * stranger the kernel recycled the PID onto.
 *
 * A pidfile can outlive its owner: a worker killed with SIGKILL never runs its
 * cleanup, so its record survives and the OS is free to hand that PID to
 * anything. Signalling on the record's PID alone would then kill an unrelated
 * process. So the invocation must be an Arcadia CLI `worker start`, bound to
 * *this* workspace by one of the only two claims a command line can support:
 *
 * - it names `--workspace`, which must match exactly; or
 * - it names none, making it a default-workspace invocation, and this workspace
 *   must be the one such an invocation resolves to here.
 *
 * The second case is not a loophole. A worker for a *different* workspace never
 * writes this workspace's pidfile, so a record found here can only have been
 * written by a worker that resolved to this workspace — while refusing the case
 * outright (Issue #492) left every worker started without the flag, including
 * the live one on the operator's host, unrecoverable. `defaultWorkspacePath` is
 * null when the host cannot resolve one, which refuses rather than assumes.
 */
export function isWorkspaceWorkerCommand(
  commandLine: string,
  workspacePath: string,
  defaultWorkspacePath: string | null
): boolean {
  const arcadiaCliInvocation = /cli\.(?:ts|js|mjs)\b/.test(commandLine) || /(?:^|\s)arcadia(?:\s|$)/.test(commandLine);
  const arcadiaWorkerStart = arcadiaCliInvocation &&
    /(?:^|\s)worker(?:\s|$)/.test(commandLine) &&
    /(?:^|\s)start(?:\s|$)/.test(commandLine);
  if (!arcadiaWorkerStart) return false;
  const named = namedWorkspace(commandLine);
  if (named !== null) return named === workspacePath;
  return defaultWorkspacePath !== null && workspacePath === defaultWorkspacePath;
}

/**
 * The workspace a workspace-less invocation resolves to here, or null when this
 * host cannot resolve one. Never throws: an unresolvable default is a refusal
 * on the recovery path, not a crash on it.
 */
function resolvedDefaultWorkspacePath(): string | null {
  try {
    return requireResolvedWorkspace({});
  } catch {
    return null;
  }
}

/** The `--workspace` value an invocation names, quoted or not, or null. */
function namedWorkspace(commandLine: string): string | null {
  const match = /--workspace(?:=|\s+)(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(commandLine);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}

/**
 * Overridable so a deterministic test can recover a fixture process instead of
 * a real one, and shorten the signal graces. The same shape as
 * `WorkerInstallDependencies`: production always uses the defaults.
 */
export interface WorkerRecoveryDependencies extends ProcessAncestryDependencies {
  identify?: (pid: number) => string | null;
  signal?: (pid: number, signal: NodeJS.Signals) => void;
  sleep?: (ms: number) => void;
  terminateGraceMs?: number;
  killGraceMs?: number;
  now?: () => number;
  /** The workspace a workspace-less invocation resolves to here; see
   * `isWorkspaceWorkerCommand`. Overridable so a test can exercise the shape
   * the operator's own launch agent uses (Issue #492). */
  defaultWorkspace?: () => string | null;
  /** Overridable so a deterministic test can supply a fake beacon instead of
   * forking a real OS process (Issue #617); see `startHeartbeatBeacon`. */
  startHeartbeatBeacon?: (workspacePath: string, identity: WorkerIdentity) => HeartbeatBeacon;
  /** Overridable so a deterministic test need not start the poller thread; see `startWorkerUsagePoller`. */
  startUsagePoller?: (workspacePath: string, identity: WorkerIdentity, logfile: string) => WorkerUsagePoller;
}

function defaultSleep(ms: number): void {
  // Synchronous on purpose: recovery runs on the cold path of `worker start`,
  // before the tick loop exists, and must not require an event loop turn.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * The one place a termination path signals a PID, so every caller treats a
 * vanishing target the same way.
 *
 * The worker can exit between the liveness probe and the signal — the `ps`
 * identity check alone takes a process spawn — and `process.kill` then throws
 * `ESRCH`. For a termination path that is success, not failure: the process is
 * gone, which is what the caller wanted. Every other errno (`EPERM` above all)
 * is real and must surface rather than be mistaken for a completed kill.
 */
function defaultSignal(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/**
 * True for a PID that still exists but is already dead — a zombie its parent
 * has not reaped. `kill(pid, 0)` succeeds for those, so a plain liveness probe
 * cannot tell them from a running process and a caller that waited through
 * SIGKILL would wrongly conclude the worker survived it.
 *
 * This is reachable for real: `waitForProcessExit` sleeps without turning the
 * event loop, so a worker killed as this process's own child is not reaped
 * until the command returns. A launchd-managed worker is reaped by launchd and
 * never needs this, but a wrapper script that supervises `worker start` does.
 * Only `state` starting with `Z` counts, so no live process is ever mistaken
 * for a dead one.
 */
function isZombieProcess(pid: number): boolean {
  try {
    return execFileSync("ps", ["-o", "state=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z");
  } catch {
    return false;
  }
}

function waitForProcessExit(pid: number, timeoutMs: number, sleep: (ms: number) => void): boolean {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!isProcessAlive(pid)) return true;
    if (Date.now() >= deadline) return isZombieProcess(pid);
    sleep(WORKER_EXIT_POLL_MS);
  }
}

export interface WorkerTermination {
  /** Which signal actually ended the process. */
  signal: "SIGTERM" | "SIGKILL";
  /** How stale the record was when recovery began, in milliseconds. */
  staleMs: number;
}

/**
 * Refuse unless the live PID a stale or held record names is provably this
 * workspace's own Arcadia worker.
 *
 * This runs before *any* signal, SIGTERM included: a pidfile outlives a worker
 * killed with SIGKILL, the kernel may reuse that PID, and signalling on the
 * record's PID alone would then reach a stranger. `terminateStaleWorker` and
 * `runWorkerStopCommand` both call it, so neither can signal an unverified PID.
 */
function assertWorkspaceWorker(
  workspacePath: string,
  record: WorkerRecord,
  dependencies: WorkerRecoveryDependencies
): void {
  const pid = record.pid;
  const commandLine = (dependencies.identify ?? processCommandLine)(pid);
  if (commandLine !== null && isWorkspaceWorkerCommand(commandLine, workspacePath, (dependencies.defaultWorkspace ?? resolvedDefaultWorkspacePath)())) return;
  const pidfile = pidfilePath(workspacePath);
  throw validationError(
    `Refusing to signal PID ${pid}: the pidfile at ${pidfile} names a process whose command line is not this workspace's Arcadia worker${commandLine === null ? " (its command line could not be read)" : ""}.`,
    {
      pid,
      pidfile,
      commandLine,
      remedy: `Confirm by hand whether PID ${pid} is still the Arcadia worker for ${workspacePath}. If it is not, delete ${pidfile} and run arcadia worker start again.`
    }
  );
}

/**
 * The last resort for a worker that ignored SIGTERM, its grace, and SIGKILL.
 *
 * Shared by `start` and `stop` so there is exactly one place that concludes a
 * process cannot be ended, and exactly one remedy printed when it happens.
 */
function forceKillWorker(
  workspacePath: string,
  record: WorkerRecord,
  staleMs: number,
  dependencies: WorkerRecoveryDependencies
): void {
  const pid = record.pid;
  const sleep = dependencies.sleep ?? defaultSleep;
  const signal = dependencies.signal ?? defaultSignal;
  signal(pid, "SIGKILL");
  if (waitForProcessExit(pid, dependencies.killGraceMs ?? WORKER_KILL_GRACE_MS, sleep)) return;
  throw validationError(
    `Worker PID ${pid} survived SIGTERM and SIGKILL after its heartbeat went stale.`,
    {
      pid,
      pidfile: pidfilePath(workspacePath),
      staleMs,
      remedy: `Inspect PID ${pid} directly (a process stuck in an uninterruptible kernel wait cannot be killed). Once it is gone, run arcadia worker start again.`
    }
  );
}

/**
 * End a process that a stale pidfile names, escalating SIGTERM to SIGKILL.
 *
 * Refuses before signalling anything unless the PID is provably this
 * workspace's worker, and refuses again if the process survives SIGKILL, so a
 * caller either gets a terminated process or an actionable error — never a
 * silent no-op of the kind Issue #485 left the operator to clean up by hand.
 */
export function terminateStaleWorker(
  workspacePath: string,
  record: WorkerRecord,
  dependencies: WorkerRecoveryDependencies = {}
): WorkerTermination {
  const pid = record.pid;
  const sleep = dependencies.sleep ?? defaultSleep;
  const signal = dependencies.signal ?? defaultSignal;
  const staleMs = Math.max(0, (dependencies.now ?? Date.now)() - record.at);
  assertWorkspaceWorker(workspacePath, record, dependencies);

  signal(pid, "SIGTERM");
  if (waitForProcessExit(pid, dependencies.terminateGraceMs ?? WORKER_TERMINATE_GRACE_MS, sleep)) {
    return { signal: "SIGTERM", staleMs };
  }

  forceKillWorker(workspacePath, record, staleMs, dependencies);
  return { signal: "SIGKILL", staleMs };
}

/**
 * The record a `start` that just terminated a hung worker must be replaced
 * with, or the pidfile would point at a dead PID (AC: no orphaned pidfile).
 */
function clearRecordForPid(workspacePath: string, pid: number): void {
  if (readWorkerRecord(workspacePath)?.pid === pid) {
    try { unlinkSync(pidfilePath(workspacePath)); } catch {}
  }
}

export function runWorkerStartCommand(options: WorkerOptions, dependencies: WorkerRecoveryDependencies = {}): never {
  refuseIfManagedSession("start", dependencies);
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const dir = arcadiaDir(workspacePath);
  mkdirSync(dir, { recursive: true });
  const logfile = logPath(workspacePath);

  const existing = readWorkerRecord(workspacePath);
  const legacyPid = existing ? null : readLegacyPid(workspacePath);
  if (legacyPid && isProcessAlive(legacyPid)) {
    // Do not replace a process from before ownership records existed. There is
    // no token with which to prove that it is ours or safely fence it; the
    // service restart that stopped it is the migration boundary.
    process.stdout.write(`Legacy worker still running (PID ${legacyPid}); leaving it in place until restart.\n`);
    reportLostWorkerLock(workspacePath, logfile, legacyPid);
    process.exit(0);
  }
  const startNow = (dependencies.now ?? Date.now)();
  let decision = decideWorkerStart(existing, isProcessAlive, startNow);
  if (decision.action === "already-running" && existing && isTickOverlong(workspacePath, existing, startNow)) {
    // The beacon has kept the heartbeat fresh, but the tick it is fresh
    // *for* has been running far longer than any legitimate step observed —
    // the event loop itself has stopped progressing, not merely blocked in
    // one long step.
    decision = { action: "recover", pid: existing.pid };
  }
  if (decision.action === "already-running") {
    // Exit 0, not 1: a non-zero status is what launchd reads as a crash. Paired
    // with KeepAlive SuccessfulExit false below, a clean exit leaves the agent
    // stopped instead of respawning it against a supervisor that already won.
    process.stdout.write(`Worker already running (PID ${decision.pid}); leaving it in place.\n`);
    if (decision.pid) reportLostWorkerLock(workspacePath, logfile, decision.pid);
    process.exit(0);
  }
  if (decision.action === "recover" && existing) {
    // A hung worker never exits, so launchd's KeepAlive never fires and no
    // respawn would ever reach this line on its own. Replacing it here is what
    // makes the failure self-healing rather than a human's `kill -9`.
    const termination = terminateStaleWorker(workspacePath, existing, dependencies);
    const reason = isStaleWorkerHeartbeat(existing, startNow)
      ? `heartbeat was ${Math.round(termination.staleMs / 1000)}s old (limit ${WORKER_HEARTBEAT_FRESHNESS_MS / 1000}s)`
      : `its tick has been running longer than ${MAX_TICK_DURATION_MS / 60_000}min despite a fresh heartbeat -- the event loop itself stopped progressing`;
    log(logfile, `Recovered hung worker: PID ${existing.pid} ${reason} and ended with ${termination.signal}.`);
  }

  const identity = { pid: process.pid, owner: randomUUID() };
  try {
    writeWorkerHeartbeat(workspacePath, identity);
    try { unlinkSync(lockLostSignalPath(workspacePath)); } catch {}
  } catch (error) {
    // The owner was just terminated, so a record that still names its PID would
    // be an orphaned pidfile pointing at a dead process — the next start would
    // read it as a hung worker and try to signal a recycled PID.
    if (existing) clearRecordForPid(workspacePath, existing.pid);
    throw error;
  }
  // A genuinely separate process, not the timer below: this is what keeps the
  // worker's own liveness record fresh while a synchronous tick step blocks
  // the event loop for longer than the freshness window (Issue #617). A dead
  // beacon silently reopens that same false-positive-kill window, so it is
  // supervised and restarted rather than left to fail quietly.
  const startBeacon = dependencies.startHeartbeatBeacon ?? defaultStartHeartbeatBeacon;
  let beacon: HeartbeatBeacon;
  let beaconRestarts = 0;
  let ownershipLost = false;
  // Issue #3122: the diagnostic poll runs on its own thread beside the tick,
  // so the usage heartbeat keeps moving while a tick step blocks this loop.
  const usagePoller = (dependencies.startUsagePoller ?? startWorkerUsagePoller)(workspacePath, identity, logfile);
  const superviseBeacon = (candidate: HeartbeatBeacon) => {
    beacon = candidate;
    const healthTimer = setTimeout(() => {
      beaconRestarts = 0;
    }, BEACON_HEALTH_RESET_MS);
    beacon.onUnexpectedExit((detail) => {
      clearTimeout(healthTimer);
      if (ownershipLost) return;
      beaconRestarts += 1;
      if (beaconRestarts > BEACON_RESTART_LIMIT) {
        log(
          logfile,
          `Heartbeat beacon failed ${beaconRestarts - 1} times in a row; giving up on restarting it. The worker's own liveness record will only be refreshed between tick steps, so a long tick step may again look hung.`
        );
        return;
      }
      log(
        logfile,
        `Heartbeat beacon exited unexpectedly (code ${detail.code}, signal ${detail.signal}${detail.error ? `, error: ${detail.error.message}` : ""}); restarting it in ${BEACON_RESTART_BACKOFF_MS}ms (attempt ${beaconRestarts}/${BEACON_RESTART_LIMIT}).`
      );
      // A delay, not an immediate retry: a beacon that fails at startup itself
      // must not fork a fresh child in a tight loop.
      setTimeout(() => {
        if (!ownershipLost) superviseBeacon(startBeacon(workspacePath, identity));
      }, BEACON_RESTART_BACKOFF_MS);
    });
  };
  superviseBeacon(startBeacon(workspacePath, identity));
  const stopWhenOwnershipChanges = () => {
    if (ownershipLost) return;
    ownershipLost = true;
    clearInterval(heartbeatTimer);
    beacon.stop();
    usagePoller.stop();
    log(logfile, "Worker lost its ownership fence; stopping without touching the replacement worker.");
    process.exit(0);
  };
  const heartbeatTimer = setInterval(() => {
    if (!ownsWorker(workspacePath, identity)) {
      stopWhenOwnershipChanges();
      return;
    }
    try { writeWorkerHeartbeat(workspacePath, identity); } catch {}
    // The preservation transport projection is only published on a tick. A tick
    // can block the event loop for minutes, so this loop — and the per-Project
    // re-stamps inside the tick, including the one right before the worker's
    // own pre-launch probe — keep its freshness window from lapsing. This timer
    // shares the tick's event loop deliberately: a wedged worker must read stale.
    try { refreshPreservationHeartbeat(workspacePath); } catch {}
    // This loop turning is main-event-loop progress for the poller thread.
    usagePoller.markLoopProgress();
  }, PRESERVATION_HEARTBEAT_REFRESH_MS);
  log(logfile, `Worker started (PID: ${process.pid}, workspace: ${workspacePath})`);

  const cleanup = () => {
    log(logfile, "Worker stopping.");
    clearInterval(heartbeatTimer);
    beacon.stop();
    usagePoller.stop();
    if (ownsWorker(workspacePath, identity)) {
      try { unlinkSync(pidfilePath(workspacePath)); } catch {}
    }
    process.exit(0);
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  const tick = createWorkerTick({
    workspacePath,
    pid: process.pid,
    logfile,
    identity,
    ownsWorker: () => ownsWorker(workspacePath, identity),
    onOwnershipLost: stopWhenOwnershipChanges,
    envelope: (run) => usagePoller.envelope(run),
    loopProgress: () => usagePoller.markLoopProgress(),
    preAdmission: () => refreshClaudeUsageBeforeAdmission(workspacePath)
  });

  setTimeout(tick, 0);
  process.stdin.resume();

  return undefined as never;
}

/** Open the workspace briefly, run the read-only Claude refresh, close it. */
async function refreshClaudeUsageBeforeAdmission(workspacePath: string): Promise<void> {
  const registries = loadPhase3Registries(workspacePath);
  const db = openDatabase(workspacePath);
  try {
    await refreshClaudeCapacityBeforeAdmission(
      { db, workspacePath, profiles: registries.codingAgents.profiles },
      CAPACITY_ADMISSION_LIMITS.refreshDeadlineMs
    );
  } finally {
    db.close();
  }
}

export { reduceExecutionOutcome } from "../execution/runFinalization.js";
const recurringIntakeFailures = new Map<string, { message: string; count: number }>();
function logRecurringIntakeFailure(workspacePath: string, logfile: string, message: string): void {
  const previous = recurringIntakeFailures.get(workspacePath);
  const count = previous?.message === message ? previous.count + 1 : 1;
  recurringIntakeFailures.set(workspacePath, { message, count });
  if (count === 1 || count % REPEATED_FAILURE_LOG_INTERVAL === 0) {
    log(logfile, `[recurring-schedule] ${message}${count > 1 ? ` (repeated ${count} times)` : ""}`);
  }
}

export function runWorkerIteration(
  db: ReturnType<typeof openDatabase>,
  workspacePath: string,
  pid = process.pid,
  logfile = logPath(workspacePath),
  /**
   * Re-stamp the worker's own heartbeat. A managed-production tick is
   * synchronous and can block the event loop for minutes, so the timer that
   * normally refreshes this record cannot fire while it runs. Optional because
   * callers that drive one iteration by hand have no worker identity to stamp.
   */
  progress?: () => void
): ReturnType<typeof getExecutionRun> {
  // A protected preservation job must finish before this worker admits more
  // work. Its fixed child process keeps heartbeats responsive; pausing this
  // iteration preserves the old serialization with production admission and
  // prevents a new Session from invalidating the handoff's reservation.
  if (!process.env.CODEX_SANDBOX && processPreservationRequests(db, workspacePath)) return null;
  try {
    const receipts = tickRecurringSchedules(db);
    const uncaptured = receipts.filter((receipt) => receipt.status === "failed" && !receipt.occurrence);
    for (const receipt of receipts) {
      if (receipt.status !== "waiting" && receipt.occurrence) log(logfile, `Recurring schedule ${receipt.id}: ${receipt.status} ${receipt.occurrence}${receipt.error ? ` (${receipt.error})` : ""}`);
    }
    if (uncaptured.length) {
      logRecurringIntakeFailure(workspacePath, logfile, uncaptured.map((receipt) => `${receipt.id}: ${receipt.error}`).join("; "));
    } else recurringIntakeFailures.delete(workspacePath);
  } catch (error) {
    // Optional intake must not prevent recovery or the existing governed worker paths.
    logRecurringIntakeFailure(workspacePath, logfile, `Tick error: ${error instanceof Error ? error.message : String(error)}`);
  }
  recoverOrphanedRuns(db, logfile);
  runManagedProductionIteration(db, workspacePath, logfile, progress);
  const run = claimNextPendingRun(db, pid);
  if (!run?.review_item_id) {
    return run;
  }
  const decision = getReviewItem(db, run.review_item_id);
  if (!decision) {
    finalizeWorkerFailure(db, workspacePath, run.id, "Approving Decision is missing.");
    return getExecutionRun(db, run.id);
  }

  log(logfile, `Executing run ${run.id} (Decision: ${decision.slug ?? decision.id}, executor: ${run.executor_name ?? "codex"})`);
  if (isPlanningApprovalDecision(decision)) {
    try {
      const plan = run.plan_id ? getExecutionPlan(db, run.plan_id) : null;
      const invocation = decision.codex_invocation_id ? getCodexInvocation(db, decision.codex_invocation_id) : null;
      if (!plan || !invocation) {
        throw new Error("Planning Run is missing its plan or packet invocation.");
      }
      const planningStep = plan.steps.find((step) => step.executor_type === "codex_planning");
      if (planningStep) {
        updateExecutionRunStep(db, run.id, planningStep.id, { status: "running" });
      }
      const registries = loadPhase3Registries(workspacePath);
      validatePhase3Registries(registries);
      executePlan(db, workspacePath, plan, {
        allowCodexPlanning: true,
        agentProfile: invocation.agent_profile,
        codingAgentProfiles: registries.codingAgents.profiles,
        runId: run.id,
        decisionId: decision.id,
        invocationId: invocation.id
      });
      const finalized = getExecutionRun(db, run.id);
      log(logfile, `Planning Run ${run.id} finished as ${finalized?.status ?? "unknown"}.`);
      return finalized;
    } catch (error) {
      finalizeWorkerFailure(db, workspacePath, run.id, error instanceof Error ? error.message : String(error));
      return getExecutionRun(db, run.id);
    }
  }

  return executeClaimedReviewRun(db, workspacePath, run, decision, { log: (message) => log(logfile, message) });
}

/**
 * The continuous half of managed production: reconcile dead Sessions, notice
 * independent base-branch advances, and admit/launch the next eligible Action
 * for every active Project, on every tick this worker already runs. Never
 * throws -- an unconfigured provider-adapters registry or an unreadable
 * production policy just means there is nothing to admit this tick, not a
 * reason to stop babysitting the legacy `execution_runs` path below it.
 */
export function runManagedProductionIteration(
  db: ReturnType<typeof openDatabase>,
  workspacePath: string,
  logfile: string,
  progress?: () => void
): void {
  try {
    const registries = loadPhase3Registries(workspacePath);
    if (!registries.providerAdapters) {
      return;
    }
    // `repair_budget_exhausted` is recorded as an operator escalation and
    // logged once per episode by the tick itself (`recordOperatorEscalation`
    // in `production/tick.ts`), exactly like every other non-self-resolving
    // refusal -- this call no longer needs its result to log the same line
    // again on every tick (Issue #703's noise, the pattern
    // `recordLaunchRefusalIfNew` already exists to prevent for other
    // refusals).
    runManagedProductionTick(db, workspacePath, {
      profiles: registries.codingAgents.profiles,
      adapters: registries.providerAdapters,
      workerCapability: probeWorkerCapability,
      heartbeat: () => {
        // The worker's own record is stamped here for the same reason the
        // preservation projection is: a tick that re-stamped only the
        // projection would leave a healthy worker's heartbeat stale, which is
        // exactly the evidence `status` and `start` read as a hang.
        progress?.();
        refreshPreservationHeartbeat(workspacePath);
      },
      log: (message) => log(logfile, `[managed-production] ${message}`)
    });
    // Off unless the workspace sets redAlertDiagnosis.enabled; then one
    // bounded, non-blocking diagnosis per open red alert.
    startRedAlertDiagnosisInBackground(workspacePath, (message) => log(logfile, `[red-alert-diagnosis] ${message}`));
  } catch (error) {
    log(logfile, `[managed-production] Tick error: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function runWorkerStatusCommand(options: WorkerOptions): void {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const record = readWorkerRecord(workspacePath);
  const classified = classifyWorkerHealth(
    record,
    record ? null : readLegacyPid(workspacePath),
    isProcessAlive
  );
  const { pid } = classified;
  const overlong = classified.health === "running" && record ? isTickOverlong(workspacePath, record) : false;
  const health = overlong ? "unhealthy" : classified.health;
  const lost = readLockLostSignal(workspacePath);
  if (lost && isProcessAlive(lost.holderPid)) {
    process.stdout.write(`Worker lock lost at ${lost.at}: ${lost.loserLabel ?? "a worker"} yielded to PID ${lost.holderPid} (${lost.holderLabel ? `launchd job ${lost.holderLabel}` : "not a launchd job"}). Retire the competing worker; see worker.log.\n`);
  }

  if (health === "running") {
    process.stdout.write(`Worker: running (PID ${pid})\n`);
    return;
  }
  if (health === "unhealthy") {
    const heartbeat = !record
      ? "it has no ownership record"
      : overlong
        ? `its current tick has run longer than ${MAX_TICK_DURATION_MS / 60_000}min despite a fresh heartbeat`
        : `its heartbeat is ${Math.max(0, Math.round((Date.now() - record.at) / 1000))}s old against a ${WORKER_HEARTBEAT_FRESHNESS_MS / 1000}s limit`;
    process.stdout.write(`Worker: unhealthy (PID ${pid} is alive but ${heartbeat}; arcadia worker start will replace it)\n`);
    return;
  }
  if (pid === null) {
    process.stdout.write("Worker: not running (no pidfile)\n");
    return;
  }
  process.stdout.write(`Worker: stopped (stale pidfile for PID ${pid})\n`);
}

/**
 * Stop the worker, escalating to SIGKILL for a process that proves it is hung.
 *
 * SIGTERM alone is what Issue #485 left the operator with: the hung daemon
 * ignored it, `stop` reported success anyway, and only a hand-typed `kill -9`
 * recovered the workspace. Escalation is bounded and conditional — a worker
 * whose heartbeat is still fresh may simply be mid-tick, so it keeps the
 * ordinary SIGTERM and is reported as not yet exited rather than killed.
 */
export function runWorkerStopCommand(options: WorkerOptions, dependencies: WorkerRecoveryDependencies = {}): void {
  refuseIfManagedSession("stop", dependencies);
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const record = readWorkerRecord(workspacePath);
  const pid = record?.pid ?? readLegacyPid(workspacePath);

  if (!pid) {
    process.stdout.write("Worker is not running.\n");
    return;
  }

  if (!record || !isProcessAlive(pid)) {
    try { unlinkSync(pidfilePath(workspacePath)); } catch {}
    process.stdout.write(`Worker PID ${pid} is not alive or has no ownership record. Removed its pidfile without signalling that PID.\n`);
    return;
  }

  const sleep = dependencies.sleep ?? defaultSleep;
  const signal = dependencies.signal ?? defaultSignal;
  // Verify before the first signal, not only before the escalation: a recycled
  // PID must not receive a SIGTERM either.
  assertWorkspaceWorker(workspacePath, record, dependencies);
  signal(pid, "SIGTERM");
  if (waitForProcessExit(pid, dependencies.terminateGraceMs ?? WORKER_TERMINATE_GRACE_MS, sleep)) {
    process.stdout.write(`Sent SIGTERM to worker (PID ${pid}); it exited.\n`);
    return;
  }

  // Re-read rather than trusting the record that triggered the SIGTERM: the
  // grace period is five seconds, and a worker that was merely slow can refresh
  // its heartbeat, or hand the workspace to a successor, inside it. Escalating
  // on the pre-SIGTERM record would SIGKILL a worker that has since proved it
  // is alive.
  const now = (dependencies.now ?? Date.now)();
  const current = readWorkerRecord(workspacePath);
  if (!current || current.pid !== record.pid || current.owner !== record.owner) {
    process.stdout.write(`Sent SIGTERM to worker (PID ${pid}); it no longer owns the workspace pidfile, so it is stopping or was already replaced. Not escalating.\n`);
    return;
  }
  if (!isStaleWorkerHeartbeat(current, now) && !isTickOverlong(workspacePath, current, now)) {
    process.stdout.write(`Sent SIGTERM to worker (PID ${pid}); it has not exited yet but refreshed its heartbeat during the grace period, so it is probably mid-tick. Run arcadia worker status before escalating.\n`);
    return;
  }

  // A worker killed with SIGKILL never runs its own cleanup, so nothing else
  // will clear this record and it would outlive its owner.
  forceKillWorker(workspacePath, current, Math.max(0, now - current.at), dependencies);
  clearRecordForPid(workspacePath, pid);
  process.stdout.write(`Hung worker (PID ${pid}) ignored SIGTERM and was ended with SIGKILL; run arcadia worker start to bring it back.\n`);
}

export interface WorkerPlistInput {
  workspacePath: string;
  repositoryRoot: string;
  miseBin: string;
  logPath: string;
  home: string;
  protectedRelease?: ProtectedWorkerLaunch;
  /** The launchd label; defaults to WORKER_PLIST_LABEL. A protected replacement keeps the live agent's own label. */
  label?: string;
}

export interface ProtectedWorkerLaunch {
  directory: string;
  runtimeExecutable: string;
  cliPath: string;
  sourceRepository: string;
}

/** Internal fixture arguments never originate in CLI/request input. */
export function resolveProtectedWorkerLaunch(
  workerUrl: string = import.meta.url,
  bootBinding: DiagnosticWorkerBinding | null = diagnosticWorkerBinding,
  home: string = homedir()
): ProtectedWorkerLaunch | undefined {
  const worker = fileURLToPath(workerUrl);
  if (worker.endsWith(".ts")) return undefined;
  const directory = path.resolve(path.dirname(worker), "../../..");
  const fresh = captureDiagnosticWorkerBinding(workerUrl, {
    home,
    moduleUrl: new URL("../production/workerClaudeUsageDiagnostic.js", workerUrl).href
  });
  if (!fresh || !bootBinding || fresh.release !== bootBinding.release
    || fresh.handlerHash !== bootBinding.handlerHash || fresh.repository !== bootBinding.repository) {
    throw validationError("Compiled worker installation requires unchanged registered boot code and manifest.");
  }
  validateGoBrokerWorkerDefaults(directory);
  validateGoBrokerWorkerCode(directory);
  const cliPath = path.join(directory, "dist/src/cli.js");
  if (!lstatSync(cliPath).isFile() || realpathSync(cliPath) !== cliPath) {
    throw validationError("The protected worker CLI is not release-local.");
  }
  return { directory, runtimeExecutable: process.execPath, cliPath, sourceRepository: fresh.repository };
}

function workerCustodyPresent(workspace: string): boolean {
  try { lstatSync(pidfilePath(workspace)); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** The command that unloads one launchd job. Printed for the operator, never run by the install path (Issue #2183). */
export function launchdBootoutCommand(label: string): string {
  return `launchctl bootout gui/${process.getuid?.() ?? 0}/${label}`;
}

/**
 * What the operator runs to retire a stray worker agent for good: unload the job, then move its plist aside so it
 * cannot return at login (bootout alone leaves the plist on disk). Text only; nothing here executes.
 */
function retireWorkerAgentRemedy(agents: Pick<LaunchAgentAudit, "label" | "plistPath">[]): string {
  return agents.map((agent) => `${launchdBootoutCommand(agent.label)}; mv ${agent.plistPath} ${agent.plistPath}.retired`).join("\n  ");
}

/** The warning for idle stray worker agents a protected replacement leaves in place (empty when there are none). */
export function describeIdleWorkerAgents(agents: Pick<LaunchAgentAudit, "label" | "plistPath">[]): string {
  if (agents.length === 0) return "";
  return `Warning: idle worker agent(s) left in place: ${agents.map((agent) => agent.label).join(", ")}. They can start again at login or on a kickstart and take the worker lock from the managed worker. Operator remedy, not run here:\n  ${retireWorkerAgentRemedy(agents)}\n`;
}

/** Refuse custody uncertainty before writing a plist or contacting launchd. */
export function assertWorkerInstallCustody(workspace: string, agents: LaunchAgentAudit[], custodyPresent: boolean): void {
  const target = canonicalWorkspaceIdentity(workspace);
  const competing = agents.filter((agent) => agent.label === WORKER_PLIST_LABEL
    || ((agent.role === "worker" || agent.label.endsWith(".worker"))
      && (!agent.workspace || canonicalWorkspaceIdentity(agent.workspace) === target)));
  if (custodyPresent || competing.length > 0 || agents.some(agent => agent.verdict === "unreadable")) {
    const named = competing.length > 0
      ? ` Worker agent(s) present: ${competing.map((agent) => agent.label).join(", ")}. To retire them, the operator runs (nothing was changed here):\n  ${retireWorkerAgentRemedy(competing)}\nthen installs again.`
      : "";
    throw validationError(`Existing or ambiguous worker custody requires a separate approved lifecycle operation before installation.${named}`);
  }
}

export const WORKER_PLIST_LABEL = "com.arcadia.worker";

/**
 * Source workers use mise; registered compiled workers use their manifest runtime.
 *
 * Separate from the install command so a test can assert what gets written
 * without installing anything. This previously baked `process.execPath` and the
 * installer's own `PATH` into the plist, which meant the worker ran forever
 * under whichever Node happened to be active the day someone typed
 * `arcadia worker install`.
 *
 * `KeepAlive` is a dictionary with `SuccessfulExit: false`, not a bare `true`:
 * launchd restarts the job only when it exits non-zero. A bare `true` respawns
 * on a clean exit too, so a second agent on a workspace whose pidfile is
 * already held looped forever writing the refusal into `worker.log`
 * (GitHub issue #303).
 */
export function buildWorkerPlist(input: WorkerPlistInput): string {
  const { workspacePath, repositoryRoot, miseBin, logPath: logFile } = input;
  // tsx's own entrypoint, not node_modules/.bin/tsx: the bin shim re-execs
  // whatever `node` its shebang finds, which is exactly the resolution this
  // plist exists to take out of the picture.
  const tsxBin = path.join(repositoryRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const cliPath = path.join(repositoryRoot, "src", "cli.ts");
  const plistLabel = input.label ?? WORKER_PLIST_LABEL;
  const launchRoot = input.protectedRelease?.directory ?? repositoryRoot;
  const argv = input.protectedRelease
    ? [input.protectedRelease.runtimeExecutable, input.protectedRelease.cliPath]
    : [...miseNodeArgv(miseBin, repositoryRoot), tsxBin, cliPath];

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${plistLabel}</string>
  <key>ProgramArguments</key>
  <array>
${[...argv, "worker", "start", "--workspace", workspacePath]
  .map((argument) => `    <string>${xmlEscape(argument)}</string>`)
  .join("\n")}
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(launchRoot)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(logFile)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xmlEscape(miseLeadingPath(miseBin, input.home))}</string>
    <key>HOME</key>
    <string>${xmlEscape(input.home)}</string>
    <key>NODE_PATH</key>
    <string>${xmlEscape(path.join(launchRoot, "node_modules"))}</string>
  </dict>
</dict>
</plist>`;
}

const WORKER_READINESS_TIMEOUT_MS = 30_000;

export function waitForWorkerRoutes(workspacePath: string, timeoutMs: number, notBefore: number): boolean {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (transportPublishedSince(workspacePath, notBefore)) return true;
    if (Date.now() >= deadline) return false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
}

export function runWorkerInstallCommand(options: WorkerOptions, dependencies: WorkerInstallDependencies = {}): void {
  if (options.replaceLabel !== undefined) { runProtectedWorkerReplacement(options, options.replaceLabel, dependencies); return; }
  refuseIfManagedSession("install", dependencies);
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  refuseInExperimentWorkspace("launchd.plist-write", workspacePath);
  const protectedRelease = resolveProtectedWorkerLaunch();
  const repositoryRoot = protectedRelease?.sourceRepository ?? path.resolve(import.meta.dirname, "../..");
  const home = process.env["HOME"] ?? "/tmp";
  assertWorkerInstallCustody(workspacePath, (dependencies.auditLaunchAgents ?? auditArcadiaLaunchAgents)(home).agents,
    workerCustodyPresent(workspacePath));
  const plistPath = path.join(home, "Library", "LaunchAgents", `${WORKER_PLIST_LABEL}.plist`);
  const plist = buildWorkerPlist({
    workspacePath,
    repositoryRoot,
    protectedRelease,
    miseBin: resolveMiseExecutable(),
    logPath: logPath(workspacePath),
    home
  });

  const agentsDir = path.dirname(plistPath);
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(plistPath, plist, "utf8");

  const notBefore = (dependencies.now ?? Date.now)();
  try {
    (dependencies.execFileSync ?? execFileSync)("launchctl", ["load", plistPath], { stdio: "pipe" });
  } catch (error) {
    throw validationError(`launchctl load failed for ${plistPath}: ${error instanceof Error ? error.message : String(error)}. The worker was not started.`);
  }
  // `launchctl load` can exit 0 while the job never runs, so success is the
  // worker's own fresh preservation and go heartbeats, not the load call.
  if (!(dependencies.waitForRoutes ?? waitForWorkerRoutes)(workspacePath, WORKER_READINESS_TIMEOUT_MS, notBefore)) {
    throw validationError(`Worker was loaded via launchd but did not publish fresh heartbeats. ${transportHeartbeatDiagnostic(workspacePath, "go")}`);
  }
  process.stdout.write(`Worker installed and started via launchd; preservation and go heartbeats are fresh.\nPlist: ${plistPath}\n`);

}

/** The bounded wait for launchd to drop the old job after bootout: 120 polls of 250 ms (30 s). */
const REPLACEMENT_BOOTOUT_POLLS = 120;
const REPLACEMENT_BOOTOUT_POLL_MS = 250;

function launchctlErrorText(error: unknown): string {
  const stderr = (error as { stderr?: unknown })?.stderr;
  return `${error instanceof Error ? error.message : String(error)} ${stderr ? String(stderr) : ""}`.trim().slice(0, 500);
}
/** launchctl's "the job is not loaded" answers (list: 113 Could not find service; bootout: 3 No such process). */
export function launchdNotLoaded(error: unknown): boolean {
  return /Could not find (specified )?service|No such process|not loaded/i.test(launchctlErrorText(error));
}

/** The label family scripts/restart-services-impl.sh writes for a checkout's worker. */
export const REPLACEABLE_WORKER_LABEL = /^com\.arcadia\.local\.[A-Za-z0-9._-]+\.worker$/;

/**
 * Decision 0161: the only custody a protected replacement may take over is the named live worker agent's own. Every
 * other agent must be readable, and no other worker agent serving this workspace may be running (an installed but idle
 * one, such as a stale com.arcadia.worker, cannot start on its own and is reported, not touched).
 */
export function assertWorkerReplacementCustody(workspace: string, label: string, agents: LaunchAgentAudit[], running: (label: string) => boolean, ambientWorkspace: string | null): string[] {
  if (!REPLACEABLE_WORKER_LABEL.test(label)) throw validationError(`--replace-label must be a com.arcadia.local.<key>.worker label, not ${label}.`);
  const target = canonicalWorkspaceIdentity(workspace);
  // A competing agent with no --workspace may serve this workspace, so it counts against custody.
  const serves = (agent: LaunchAgentAudit) => !agent.workspace || canonicalWorkspaceIdentity(agent.workspace) === target;
  // The replaced agent itself must provably serve this workspace: its own --workspace, or (with none) the ambient
  // default workspace a `worker start` without --workspace resolves to.
  const effective = (agent: LaunchAgentAudit) => agent.workspace ?? ambientWorkspace;
  const own = agents.filter((agent) => agent.label === label);
  const ownWorkspace = own.length === 1 ? effective(own[0]) : null;
  if (own.length !== 1 || own[0].verdict === "unreadable" || own[0].role !== "worker" || !ownWorkspace || canonicalWorkspaceIdentity(ownWorkspace) !== target) {
    throw validationError(`The launch agent ${label} is not one readable worker agent for this workspace; nothing was replaced.`);
  }
  const idle: string[] = [];
  for (const agent of agents) {
    if (agent.label === label) continue;
    if (agent.verdict === "unreadable") throw validationError(`The launch agent ${agent.label} is unreadable; worker custody is ambiguous and nothing was replaced.`);
    if ((agent.role === "worker" || agent.label.endsWith(".worker")) && serves(agent)) {
      if (running(agent.label)) throw validationError(`Another worker agent ${agent.label} is running for this workspace; worker custody is ambiguous and nothing was replaced. It holds the worker lock, so the managed worker cannot start. Operator remedy, not run here:\n  ${retireWorkerAgentRemedy([agent])}`);
      idle.push(agent.label);
    }
  }
  return idle;
}

/**
 * `arcadia worker install --replace-label <label>`, run from the registered compiled release by a START card: rewrite
 * that live agent as the protected plist (release runtime and CLI) and restart it through launchd, so the restarted
 * worker binds its diagnostic identity to this release. Fails closed: the worker may then be down or still source-run.
 */
function runProtectedWorkerReplacement(options: WorkerOptions, label: string, dependencies: WorkerInstallDependencies): void {
  refuseIfManagedSession("install", dependencies);
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  refuseInExperimentWorkspace("launchd.plist-write", workspacePath);
  const protectedRelease = (dependencies.resolveProtectedLaunch ?? resolveProtectedWorkerLaunch)();
  if (!protectedRelease) throw validationError("A replacement install writes only a protected worker: run worker install --replace-label from the registered compiled release.");
  const exec = dependencies.execFileSync ?? execFileSync;
  const home = process.env["HOME"] ?? "/tmp";
  // Only "not loaded" means not running; any other launchctl failure leaves custody unknown and refuses.
  const running = (job: string) => {
    try { return /"PID" = \d+;/.test(String(exec("launchctl", ["list", job], { encoding: "utf8", stdio: "pipe" }))); }
    catch (error) {
      if (launchdNotLoaded(error)) return false;
      throw validationError(`launchctl list ${job} failed (${launchctlErrorText(error)}); worker custody is unknown and nothing was replaced.`);
    }
  };
  let ambient: string | null;
  try { ambient = (dependencies.ambientWorkspace ?? (() => resolveReadyWorkspace(undefined).workspacePath))(); } catch { ambient = null; }
  const audited = (dependencies.auditLaunchAgents ?? auditArcadiaLaunchAgents)(home).agents;
  const idle = assertWorkerReplacementCustody(workspacePath, label, audited, running, ambient);
  const plistPath = path.join(home, "Library", "LaunchAgents", `${label}.plist`);
  const plist = buildWorkerPlist({ workspacePath, repositoryRoot: protectedRelease.sourceRepository, protectedRelease, miseBin: resolveMiseExecutable(), logPath: logPath(workspacePath), home, label });
  writeFileSync(`${plistPath}.tmp`, plist, "utf8");
  renameSync(`${plistPath}.tmp`, plistPath);
  const domain = `gui/${process.getuid?.() ?? 0}`;
  const notBefore = (dependencies.now ?? Date.now)();
  // bootout stops the running worker (it releases its pidfile on SIGTERM); bootstrap loads the protected plist only once
  // launchd reports the old job gone, so the new worker never races the old one for the pidfile.
  try { exec("launchctl", ["bootout", `${domain}/${label}`], { stdio: "pipe" }); }
  catch (error) {
    if (!launchdNotLoaded(error)) throw validationError(`launchctl bootout of ${label} failed (${launchctlErrorText(error)}); the protected plist is written but was not loaded. The old worker may still be running.`);
  }
  const sleep = dependencies.sleepMs ?? ((ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms));
  let gone = false;
  for (let attempt = 0; attempt < REPLACEMENT_BOOTOUT_POLLS; attempt += 1) {
    try { exec("launchctl", ["print", `${domain}/${label}`], { stdio: "pipe" }); }
    catch (error) {
      if (launchdNotLoaded(error)) { gone = true; break; }
      throw validationError(`launchctl print of ${label} failed (${launchctlErrorText(error)}); the protected plist is written but was not loaded.`);
    }
    sleep(REPLACEMENT_BOOTOUT_POLL_MS);
  }
  if (!gone) throw validationError(`launchd still reports ${label} after bootout (${(REPLACEMENT_BOOTOUT_POLLS * REPLACEMENT_BOOTOUT_POLL_MS) / 1000}s); the protected plist is written but was not loaded. The old worker may still be running or stopping.`);
  try { exec("launchctl", ["bootstrap", domain, plistPath], { stdio: "pipe" }); }
  catch (error) {
    throw validationError(`launchctl bootstrap failed for ${plistPath}: ${error instanceof Error ? error.message : String(error)}. The worker may be down.`);
  }
  if (!(dependencies.waitForRoutes ?? waitForWorkerRoutes)(workspacePath, WORKER_READINESS_TIMEOUT_MS, notBefore)) {
    throw validationError(`The protected worker ${label} was loaded but did not publish fresh heartbeats. ${transportHeartbeatDiagnostic(workspacePath, "go")}`);
  }
  process.stdout.write(`Protected worker installed under ${label} from release ${protectedRelease.directory} and restarted; preservation and go heartbeats are fresh.\nPlist: ${plistPath}\n${describeIdleWorkerAgents(audited.filter((agent) => idle.includes(agent.label)))}`);
}

export function runWorkerUninstallCommand(_options: WorkerOptions): void {
  const plistLabel = "com.arcadia.worker";
  const plistPath = path.join(
    process.env["HOME"] ?? "/tmp",
    "Library",
    "LaunchAgents",
    `${plistLabel}.plist`
  );

  try {
    execFileSync("launchctl", ["unload", plistPath]);
    process.stdout.write("Worker unloaded from launchd.\n");
  } catch {
    process.stdout.write("launchctl unload failed (may not have been loaded).\n");
  }

  try {
    unlinkSync(plistPath);
    process.stdout.write(`Plist removed: ${plistPath}\n`);
  } catch {
    process.stdout.write(`Plist not found at ${plistPath}\n`);
  }
}

export function recoverOrphanedRuns(db: ReturnType<typeof openDatabase>, logfile: string): void {
  const orphans = listOrphanedRuns(db);
  const workspace = path.dirname(path.dirname(logfile));
  for (const { id, pid } of orphans) {
    if (!isProcessAlive(pid)) {
      const run = getExecutionRun(db, id);
      const decision = run?.review_item_id ? getReviewItem(db, run.review_item_id) : null;
      const invocation = decision?.codex_invocation_id ? getCodexInvocation(db, decision.codex_invocation_id) : null;
      if (decision && isPlanningApprovalDecision(decision) && invocation?.status === "running") {
        finalizeWorkerFailure(db, workspace, id, "orphaned_execution_state: provider state is uncertain; request an immutable retry.");
        log(logfile, `Failed orphaned planning Run ${id}; invocation was already running.`);
        continue;
      }
      updateExecutionRunStatus(db, id, "pending_execution", { pid: null });
      log(logfile, `Recovered orphaned run ${id} (PID ${pid} is gone)`);
    }
  }
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

// Entry point when this module is loaded as the diagnostic poller thread
// (`startWorkerUsagePoller`). Runs after every declaration above.
if (!isMainThread && (workerData as { kind?: unknown } | null)?.kind === USAGE_POLLER_THREAD) {
  runUsagePollerThread(workerData as UsagePollerThreadData);
}
