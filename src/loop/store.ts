/**
 * File-backed store for the simplified loop. One JSON file per project plus
 * one cards file, under a state directory the host owns. Writes are atomic
 * (write to a temp file, then rename) so a crash never leaves half a file.
 *
 * Layout:
 *   <stateDir>/projects/<slug>.json
 *   <stateDir>/cards.json
 *   <stateDir>/OFF            (kill switch; present = loop does nothing)
 *   <stateDir>/config.json    ({ "enabled": boolean })
 *   <stateDir>/agents.json    (which coding agents are out of usage, and who went last; see AgentState)
 *   <stateDir>/watch.json     (when workers were last watched; see observeWatch)
 *
 * Every read-change-write of a project file or the cards file holds that
 * file's own lock (<file>.lock), so two processes (the timer's tick and the
 * operator app, say) never lose each other's writes.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { threadId } from "node:worker_threads";
import type { PingChoices } from "./pingKinds.js";
import { LOOP_SCHEMA, type AgentSettings, type CardBatch, type DecisionCard, type LoopProject, type LoopProjectSettings, type PersonaId } from "./types.js";
import { normalizePushConfig, type LoopPushConfig } from "./push.js";
import { blockedOptions } from "./closeout.js";
import type { FocusRecap, FocusRecord } from "./focusFirewall.js";
import { cardWaitScopes, trackCardWaitScopes, trackTaskWaitContinuity } from "./waitContinuity.js";

export const DEFAULT_SETTINGS: LoopProjectSettings = {
  maxConcurrent: 1,
  maxStartsPerDay: 6,
  maxAttempts: 2,
  stallMinutes: 15,
  maxRunMinutes: 360,
  timeZone: "America/Los_Angeles",
  paused: false
};

/** A longer gap between two watches of the workers is a sleep (or nobody watching), not a quiet worker. */
export const WATCH_GAP_MINUTES = 20;
export const WATCH_PROCESS_STARTED_AT = Date.now() - process.uptime() * 1000;

/** True while a process with this id exists on this host. */
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface CardsFile {
  schema: typeof LOOP_SCHEMA;
  cards: DecisionCard[];
  batches: CardBatch[];
  focus?: FocusRecord;
  resumeStep?: { code: string; project: string };
  /** What the operator last saw of each step or focus (lastLook.ts). */
  lastLooks?: import("./lastLook.js").LastLooks;
  focusChoice?: import("./focusCommitment.js").FocusChoice;
  dailyGoal?: import("./dailyGoal.js").DailyGoal;
  dayFit?: import("./dayFit.js").DayFitRecord;
  offDuty?: import("./offDuty.js").OffDutyRecord;
  lastFocusRecap?: { since: string; id?: string; recap: FocusRecap };
  decisionBreak?: import("./decisionBreak.js").DecisionBreakRecord;
  /** Side work kept for later and commitments a switch set aside (sideWork.ts). */
  sideWork?: import("./sideWork.js").SideWorkRecord;
}

export interface LoopDiscordConfig {
  /** Off by default. When on, each digest becomes one short Discord ping with one link. */
  enabled: boolean;
  /** A channel alias from the bot's DISCORD_PING_CHANNELS, or null for its default channel. */
  channel?: string | null;
}

export interface LoopConfig {
  /** Second switch beside the env flag. Both must be on for a tick to act. */
  enabled: boolean;
  /** New cards wait for one digest per window; 0 sends one per tick. */
  digestEveryMinutes: number;
  /** Hold pings that can wait from 10 PM to 7 AM (quietNights.ts). Absent means on. */
  quietNights?: boolean;
  /** Prioritize open work with triage. Absent means on. */
  triage?: boolean;
  /** Start agents' Focus Board steps without a press, except deploys (selfStart.ts). Absent means on. */
  startSteps?: boolean;
  /** Which news pings the operator (pingKinds.ts). A kind that is absent has its default. */
  pings?: Partial<PingChoices>;
  discord: LoopDiscordConfig;
  /** Phone push (ntfy, Pushover), beside or instead of Discord. All off by default. */
  push: LoopPushConfig;
  /** Base URL of the operator web app, used for digest links, e.g. http://arcadia.local:5173 */
  appUrl: string | null;
  /** Which coding agents workers run on (agents.ts); null until the operator saves it. */
  agents: AgentSettings | null;
  /** The operator's display name per persona id (personas.ts personaName); absent means the shipped names. */
  personaNames?: Partial<Record<PersonaId, string>>;
}

/** What the agent picker remembers between ticks. Read and written under the tick lock, except a Settings save's clear. */
export interface AgentState {
  /** Agent id -> when its usage comes back. */
  limits: Record<string, string>;
  lastStarted: string | null;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function assertSlug(slug: string): string {
  if (!SLUG.test(slug)) throw new Error(`Invalid project slug "${slug}": use lowercase letters, digits and dashes.`);
  return slug;
}

/** The run deadline every project had before the stall check; read as "unset" so the new backstop applies. */
const OLD_DEFAULT_RUN_MINUTES = 120;

/** A lock older than this is from a process that died mid-write: writes take milliseconds. */
const FILE_LOCK_STALE_MS = 30_000;
const FILE_LOCK_WAIT_MS = 10_000;
const heldLocks = new Set<string>();

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Runs fn holding <file>.lock, an exclusive lock file shared by every process
 * on this host. Re-entrant within a process. Waits up to 10 seconds, then
 * throws; a lock left by a crashed writer is broken after 30 seconds.
 */
export function withFileLock<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  if (heldLocks.has(lock)) return fn();
  mkdirSync(path.dirname(file), { recursive: true });
  const deadline = Date.now() + FILE_LOCK_WAIT_MS;
  const token = `${process.pid} ${Date.now()} ${Math.random().toString(36).slice(2)}`;
  for (;;) {
    try {
      const fd = openSync(lock, "wx");
      writeFileSync(fd, token);
      closeSync(fd);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(lock).mtimeMs > FILE_LOCK_STALE_MS) rmSync(lock, { force: true });
      } catch {
        // Released meanwhile.
      }
      if (Date.now() > deadline) throw new Error(`${path.basename(file)} is locked by another process; try again in a moment.`, { cause: error });
      sleepSync(25);
    }
  }
  heldLocks.add(lock);
  try {
    return fn();
  } finally {
    heldLocks.delete(lock);
    // Only our own: a holder that took too long may have had its lock broken and taken.
    try {
      if (readFileSync(lock, "utf8") === token) rmSync(lock, { force: true });
    } catch {
      // Already gone.
    }
  }
}

export function writeJsonAtomic(file: string, value: unknown, mode?: number): void {
  mkdirSync(path.dirname(file), { recursive: true });
  // The app and its reading thread share a process id.
  const temp = `${file}.${process.pid}-${threadId}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode });
  renameSync(temp, file);
}

function readJson<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

/** A full replacement can proceed without a decodable predecessor or its timing evidence. */
export function readPriorJsonForReplacement<T>(file: string): T | null {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export class LoopStore {
  constructor(readonly stateDir: string) {}

  private projectFile(slug: string): string {
    return path.join(this.stateDir, "projects", `${assertSlug(slug)}.json`);
  }

  private get cardsFile(): string {
    return path.join(this.stateDir, "cards.json");
  }

  private get killSwitchFile(): string {
    return path.join(this.stateDir, "OFF");
  }

  private get configFile(): string {
    return path.join(this.stateDir, "config.json");
  }

  listProjectSlugs(): string[] {
    const dir = path.join(this.stateDir, "projects");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .filter((slug) => SLUG.test(slug))
      .sort();
  }

  readProject(slug: string): LoopProject | null {
    const project = readJson<LoopProject>(this.projectFile(slug));
    if (project === null) return null;
    if (project.schema !== LOOP_SCHEMA) throw new Error(`Project file for "${slug}" has unknown schema "${String(project.schema)}".`);
    const stored: Partial<LoopProjectSettings> = { ...project.settings };
    // Saved before the stall check existed: the old two-hour deadline was only ever the default.
    if (stored.stallMinutes === undefined && stored.maxRunMinutes === OLD_DEFAULT_RUN_MINUTES) delete stored.maxRunMinutes;
    project.settings = { ...DEFAULT_SETTINGS, ...stored };
    return project;
  }

  requireProject(slug: string): LoopProject {
    const project = this.readProject(slug);
    if (project === null) throw new Error(`No registered loop project "${slug}".`);
    return project;
  }

  writeProject(project: LoopProject): void {
    const file = this.projectFile(project.slug);
    withFileLock(file, () => {
      const prior = readPriorJsonForReplacement<LoopProject>(file);
      const hasPriorEvidence = prior?.schema === LOOP_SCHEMA && prior.slug === project.slug &&
        Array.isArray(prior.plans) && prior.plans.every((plan) => plan && typeof plan.id === "string" && typeof plan.status === "string") &&
        Array.isArray(prior.tasks) && prior.tasks.every((task) =>
          task && typeof task.id === "string" && typeof task.planId === "string" && typeof task.status === "string" &&
          Number.isFinite(task.order) && Array.isArray(task.dependsOn) && Array.isArray(task.acceptance) &&
          (task.pendingMerges == null || Array.isArray(task.pendingMerges)) &&
          (task.waitRevision === undefined || typeof task.waitRevision === "string"));
      trackTaskWaitContinuity(hasPriorEvidence ? prior : null, project);
      writeJsonAtomic(file, project);
    });
  }

  /** Read, change and write one project. The mutator may return a value. */
  updateProject<T>(slug: string, mutate: (project: LoopProject) => T, now: Date = new Date()): T {
    return withFileLock(this.projectFile(slug), () => {
      const project = this.requireProject(slug);
      const result = mutate(project);
      project.updatedAt = now.toISOString();
      this.writeProject(project);
      return result;
    });
  }

  readCards(): CardsFile {
    const file = readJson<CardsFile>(this.cardsFile) ?? { schema: LOOP_SCHEMA, cards: [], batches: [] };
    // Older open cards predate the escalation choice. Upgrade on read so even a
    // queued answer from an old client can't silently retry a blocked task.
    for (const card of file.cards) {
      if (card.answer || card.kind !== "failed" || !card.title.startsWith("Blocked: ") || !card.questionKey.startsWith(`task:${card.taskId}:failed:`)) continue;
      const retry = card.options.find((option) => option.id === "retry");
      if (!retry) continue;
      card.options = blockedOptions(retry.consequence);
      card.recommended = "escalate";
    }
    return file;
  }

  updateCards<T>(mutate: (file: CardsFile) => T): T {
    return withFileLock(this.cardsFile, () => {
      const file = this.readCards();
      const before = cardWaitScopes(file.cards);
      const result = mutate(file);
      trackCardWaitScopes(before, file.cards);
      writeJsonAtomic(this.cardsFile, file);
      return result;
    });
  }

  /**
   * Notes that workers are being watched now, and returns the moment from
   * which a quiet worker may be counted as stalled. A gap of more than
   * watchGapMinutes since the last watch means the host slept (or nothing was
   * watching), and a sleeping host suspends its workers too, so the quiet
   * clock restarts at this watch instead of counting the sleep.
   */
  observeWatch(now: Date = new Date(), watchGapMinutes = WATCH_GAP_MINUTES, processStartedAt = WATCH_PROCESS_STARTED_AT): Date {
    const file = path.join(this.stateDir, "watch.json");
    let stored: { lastWatchAt?: string; watchingSince?: string } = {};
    try {
      stored = readJson<typeof stored>(file) ?? {};
    } catch {
      stored = {};
    }
    const last = Date.parse(stored.lastWatchAt ?? "");
    const since = Date.parse(stored.watchingSince ?? "");
    const gap = now.getTime() - last;
    const watchingSince = Number.isNaN(last) || Number.isNaN(since) || gap > watchGapMinutes * 60_000 || gap < 0 ? now : new Date(since);
    writeJsonAtomic(file, { lastWatchAt: now.toISOString(), watchingSince: watchingSince.toISOString() });
    const at = now.toISOString();
    const cards = this.readCards();
    if (cards.focus || (cards.offDuty && at < cards.offDuty.returnAt)) this.updateCards(({ focus, offDuty }) => {
      for (const period of [focus, offDuty && at < offDuty.returnAt ? offDuty : undefined]) {
        if (!period) continue;
        const from = period.lastWatch ?? period.since;
        if (at <= from) continue;
        const previous = period.lastWatch ? Date.parse(period.lastWatch) : last;
        const restarted = previous < processStartedAt && processStartedAt <= now.getTime();
        if (!Number.isFinite(previous) || restarted || now.getTime() - Date.parse(from) > watchGapMinutes * 60_000) period.gaps.push({ from, to: at });
        period.lastWatch = at;
      }
    });
    return watchingSince;
  }

  /** When workers were last watched (observeWatch), or null when that was never recorded or can't be read. */
  lastWatchAt(): string | null {
    try {
      const at = readJson<{ lastWatchAt?: unknown }>(path.join(this.stateDir, "watch.json"))?.lastWatchAt;
      return typeof at === "string" && Number.isFinite(Date.parse(at)) ? at : null;
    } catch {
      return null;
    }
  }

  readConfig(): LoopConfig {
    const stored = readJson<Partial<LoopConfig>>(this.configFile) ?? {};
    return {
      enabled: false, digestEveryMinutes: 60, appUrl: null, agents: null, ...stored,
      discord: { enabled: false, channel: null, ...(stored.discord ?? {}) },
      push: normalizePushConfig(stored.push)
    };
  }

  writeConfig(config: LoopConfig): void {
    // Owner-only: it can hold a push token.
    writeJsonAtomic(this.configFile, config, 0o600);
  }

  /** Reads, changes and writes the config under its lock, so two saves never lose one another's change. */
  updateConfig(change: (config: LoopConfig) => LoopConfig): LoopConfig {
    return withFileLock(this.configFile, () => {
      const next = change(this.readConfig());
      this.writeConfig(next);
      return next;
    });
  }

  readAgentState(): AgentState {
    let stored: Partial<AgentState> | null = null;
    try {
      stored = readJson<Partial<AgentState>>(path.join(this.stateDir, "agents.json"));
    } catch {
      // Unreadable: nothing is known to be out of usage, and the next worker finds out.
    }
    return { limits: { ...(stored?.limits ?? {}) }, lastStarted: stored?.lastStarted ?? null };
  }

  updateAgentState(change: (state: AgentState) => void): void {
    // Ticks and the app write it from different processes.
    const file = path.join(this.stateDir, "agents.json");
    withFileLock(file, () => {
      const state = this.readAgentState();
      change(state);
      writeJsonAtomic(file, state);
    });
  }

  isKilled(): boolean {
    return existsSync(this.killSwitchFile);
  }

  /** Turn the loop Off. Takes effect at the next tick; running workers are left to finish. */
  kill(reason: string, now: Date = new Date()): void {
    mkdirSync(this.stateDir, { recursive: true });
    writeFileSync(this.killSwitchFile, `${now.toISOString()} ${reason}\n`, "utf8");
  }

  /**
   * One tick at a time. Returns a release function, or null when another tick
   * holds the lock. A lock whose process is gone is broken at once. A lock
   * whose process is still alive is kept for staleMinutes (60) of wall-clock time,
   * so a tick that was mid-way when the host slept isn't joined by a second
   * one the moment it wakes.
   */
  acquireTickLock(now: Date = new Date(), staleMinutes = 60): (() => void) | null {
    return this.acquireLock("tick.lock", now, staleMinutes);
  }

  /** Serialize updates to the app checkout without blocking worker polls. */
  acquireCheckoutLock(): (() => void) | null {
    return this.acquireLock("checkout.lock", new Date(), 60);
  }

  private acquireLock(name: string, now: Date, staleMinutes: number): (() => void) | null {
    mkdirSync(this.stateDir, { recursive: true });
    const file = path.join(this.stateDir, name);
    if (existsSync(file)) {
      try {
        const age = Date.now() - statSync(file).mtimeMs;
        const holder = Number.parseInt(readFileSync(file, "utf8").split(" ")[0] ?? "", 10);
        // An empty lock is one being written right now, unless it has been empty for a while.
        const abandoned = Number.isInteger(holder) && holder > 0 ? !processAlive(holder) : age > 60_000;
        if (abandoned || age > staleMinutes * 60_000) rmSync(file, { force: true });
      } catch {
        // Released meanwhile.
      }
    }
    let fd: number;
    try {
      fd = openSync(file, "wx");
    } catch {
      return null;
    }
    const token = `${process.pid} ${now.toISOString()} ${Math.random().toString(36).slice(2)}\n`;
    writeFileSync(fd, token);
    closeSync(fd);
    // Release only our own lock: a later tick may have broken it as stale and taken it.
    return () => {
      if (existsSync(file) && readFileSync(file, "utf8") === token) rmSync(file, { force: true });
    };
  }

  unkill(): void {
    rmSync(this.killSwitchFile, { force: true });
  }
}
