import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { validationError } from "../cli/errors.js";
import { createSuccess, type CommandSuccess } from "../cli/response.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { observeProviderCapacity, CAPACITY_ADMISSION_LIMITS } from "../codingAgents/capacity.js";
import { readClaudeStatusLineTelemetry } from "../codingAgents/availability.js";
import type { ProviderSignInStatus } from "../codingAgents/signIn.js";
import { CLAIM_LAUNCHING_FRESH_MS, COORDINATOR_ENV, currentCustodian, newestLaunching } from "../coordinator/generations.js";
import { coordinatorPaths } from "../coordinator/paths.js";
import { registeredPrimaryCheckout } from "../coordinator/predecessorStop.js";
import { RELAY_ROLES, renewCoordinator, systemRelayDeps, type RelayDeps, type RenewResult } from "../coordinator/relay.js";
import { findSessionTranscript } from "../coordinator/sessionIdentity.js";
import { defaultCapsuleSources } from "../coordinator/sources.js";
import { withDatabase, withReadOnlyDatabase } from "../db/connection.js";
import { loadPhase3Registries, validatePhase3Registries } from "../intent/registries.js";
import { OPERATOR_PING_MESSAGE_MAX } from "../ping/operatorPing.js";
import type { LaunchSpendResult } from "../spend/spendGuard.js";
import { loadWorkspaceConfig, unmeteredProviderSelector } from "../workspace/config.js";
import { getWorkspacePaths } from "../workspace/paths.js";
import { capacityProviderId, relayStartPressInterlock } from "./coordinator.js";
import {
  BUDGET_TOKEN_LINES,
  COORDINATOR_BUDGET_SCHEMA,
  budgetEpisodeKey,
  budgetLine,
  budgetPingMessage,
  coordinatorRoleOfTitle,
  decidePage,
  emptyBudgetState,
  handoffDue,
  levelOf,
  markPaged,
  nextStepFor,
  readClaudeTranscript,
  readCodexRollout,
  sessionKey,
  THRESHOLD_LEVELS,
  type BudgetLevel,
  type ClaudeWindowHint,
  type CoordinatorAgent,
  type CoordinatorBudgetMarker,
  type CoordinatorBudgetState,
  type CoordinatorRole,
  type PageLevel,
  type PagedRecord,
  type SessionBudgetState,
  type SessionRead
} from "../coordinators/budget.js";
import { runPingSendCommand } from "./ping.js";
import { SPEND_CHECK_INTERVAL_MINUTES, dashboardLink, type LivenessPingInput } from "./productionLiveness.js";

/**
 * The coordinator budget's command half (`src/coordinators/budget.ts` holds the
 * rules). `runCoordinatorBudgetCheck` runs inside `arcadia production
 * liveness-check`, after the worker check and the momentum alarm, on that
 * command's existing launchd timer: no new agent, no session, no model call.
 * It reads the host's own transcript files read-only and writes only its own
 * state file, one marker per coordinator past a threshold and, on a new
 * threshold, one outbox row through `arcadia ping`. It never starts, stops or
 * messages a session. `arcadia coordinator budget` is the read-only view a
 * coordinator runs on its own turn.
 */

const BUDGET_DIR = "coordinator-budget";
const STATE_FILE = "state.json";
const PING_AGENT = "Coordinator budget";
/** A transcript untouched this long is not a live coordinator: a waiting coordinator still wakes within 55 minutes. */
export const COORDINATOR_LIVE_MINUTES = 120;
/** A registered custodian whose transcript is untouched this long while it holds custody pages once (#3077): the live window's own bound. */
export const CUSTODIAN_SILENT_MINUTES = COORDINATOR_LIVE_MINUTES;
/** State for a session not seen for a week is dropped. */
const STATE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** The title is re-appended on every turn, so the tail finds it; a megabyte covers a large tool result. */
const TITLE_TAIL_BYTES = 1024 * 1024;

export interface BudgetSources {
  /** `~/.claude/projects`; null skips Claude. */
  claudeProjectsDir: string | null;
  /** `~/.codex` (or CODEX_HOME); null skips Codex. */
  codexHome: string | null;
  /** The status-line capture Arcadia already reads for provider usage; null skips it. */
  claudeStatusLinePath: string | null;
}

/**
 * The host's own paths. A test process never reads a developer's real
 * sessions unless it names a directory, as `availability.ts` does for its
 * telemetry cache.
 */
export function defaultBudgetSources(env: NodeJS.ProcessEnv = process.env): BudgetSources {
  const isolated = Boolean(env["VITEST"]);
  const home = os.homedir();
  return {
    claudeProjectsDir: env["ARCADIA_CLAUDE_PROJECTS_DIR"] ?? (isolated ? null : path.join(home, ".claude", "projects")),
    codexHome: env["ARCADIA_CODEX_HOME"] ?? (isolated ? null : env["CODEX_HOME"] ?? path.join(home, ".codex")),
    claudeStatusLinePath: env["ARCADIA_CLAUDE_USAGE_PATH"] ?? (isolated ? null : path.join(home, ".arcadia", "telemetry", "claude-code.json"))
  };
}

export interface CustodyScope {
  project: string;
  role: string;
  generation: number;
}

/** The current custodian of one Project and role, from the generations registry. */
export interface RegisteredCustodian extends CustodyScope {
  provider: string;
  sessionId: string | null;
  transcriptPath: string | null;
}

export interface DiscoveredSession {
  read: SessionRead & { sessionId: string };
  role: CoordinatorRole | null;
  transcript: string;
  fileAgeMinutes: number;
  /** Set when this session holds custody in the registry. */
  custody?: CustodyScope;
  /** A custodian silent past its bound: its transcript's last write, which starts this silence (review N1). */
  silentSince?: string;
}

export interface Discovery {
  sessions: DiscoveredSession[];
  /** Unreadable sources, by path; a missing provider directory is not a problem. */
  problems: string[];
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function readTail(file: string, bytes: number): string {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    const content = buffer.toString("utf8");
    // A cut first line is partial; drop it.
    return start > 0 ? content.slice(content.indexOf("\n") + 1) : content;
  } finally {
    closeSync(fd);
  }
}

function lastClaudeTitle(tail: string): string | null {
  const lines = tail.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.includes("\"custom-title\"")) continue;
    try {
      const entry = JSON.parse(line) as { type?: unknown; customTitle?: unknown };
      if (entry.type === "custom-title" && typeof entry.customTitle === "string") return entry.customTitle;
    } catch { /* a torn line; keep looking */ }
  }
  return null;
}

function readStatusLineHint(file: string | null): ClaudeWindowHint | null {
  if (!file) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { session_id?: unknown; context_window?: { context_window_size?: unknown } };
    const size = raw.context_window?.context_window_size;
    return {
      sessionId: typeof raw.session_id === "string" ? raw.session_id : null,
      windowSize: typeof size === "number" && Number.isFinite(size) && size > 0 ? size : null
    };
  } catch {
    return null;
  }
}

interface DiscoverOptions {
  now: Date;
  liveMinutes?: number;
  /** Registered custodians, measured whatever their title and however long they have been silent (#3077). */
  custodians?: readonly RegisteredCustodian[];
  /** Also measure this session id when it is not coordinator-titled (the read-only command's `--session`). */
  alsoSession?: string | null;
}

function discoverClaude(sources: BudgetSources, options: DiscoverOptions, problems: string[]): DiscoveredSession[] {
  const root = sources.claudeProjectsDir;
  if (!root) return [];
  const liveMs = (options.liveMinutes ?? COORDINATOR_LIVE_MINUTES) * 60_000;
  let directories: string[];
  try {
    directories = readdirSync(root);
  } catch (error) {
    if (!isMissing(error)) problems.push(`Claude transcripts at ${root} could not be listed: ${errorText(error)}`);
    return [];
  }
  const hint = readStatusLineHint(sources.claudeStatusLinePath);
  const found: DiscoveredSession[] = [];
  for (const directory of directories) {
    const folder = path.join(root, directory);
    let names: string[];
    try {
      names = readdirSync(folder).filter((name) => name.endsWith(".jsonl"));
    } catch {
      continue; // a file, or a folder going away
    }
    for (const name of names) {
      const file = path.join(folder, name);
      const fileSessionId = name.slice(0, -".jsonl".length);
      const wanted = options.alsoSession === fileSessionId;
      try {
        const age = options.now.getTime() - statSync(file).mtimeMs;
        if (age > liveMs && !wanted) continue;
        const title = lastClaudeTitle(readTail(file, TITLE_TAIL_BYTES));
        const role = coordinatorRoleOfTitle(title);
        if (!role && !wanted) continue;
        let read: SessionRead;
        try {
          read = readClaudeTranscript(readFileSync(file, "utf8"), { statusLine: hint });
        } catch (error) {
          // A titled coordinator whose transcript cannot be read is unmeasured, not skipped (review R1-3).
          read = unreadableRead("claude", fileSessionId, title, error);
          problems.push(`Claude transcript ${file} could not be read: ${errorText(error)}`);
        }
        found.push({ read: { ...read, title: read.title ?? title, sessionId: read.sessionId ?? fileSessionId }, role, transcript: file, fileAgeMinutes: fileAgeMinutes(file, options.now) });
      } catch (error) {
        if (!isMissing(error)) problems.push(`Claude transcript ${file} could not be read: ${errorText(error)}`);
      }
    }
  }
  return found;
}

function unreadableRead(agent: CoordinatorAgent, sessionId: string, title: string | null, error: unknown): SessionRead {
  return {
    agent,
    sessionId,
    title,
    model: null,
    occupancy: { kind: "unmeasured", reason: `its session file could not be read (${errorText(error)})` },
    episodeStart: null,
    turns: 0,
    noUsageYet: false
  };
}

function fileAgeMinutes(file: string, now: Date): number {
  try {
    const stats = statSync(file);
    const born = Number.isFinite(stats.birthtimeMs) && stats.birthtimeMs > 0 ? stats.birthtimeMs : stats.mtimeMs;
    return Math.max(0, (now.getTime() - born) / 60_000);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function codexTitles(codexHome: string, problems: string[]): Map<string, string> {
  const titles = new Map<string, string>();
  const index = path.join(codexHome, "session_index.jsonl");
  let content: string;
  try {
    content = readFileSync(index, "utf8");
  } catch (error) {
    if (!isMissing(error)) problems.push(`Codex session index ${index} could not be read: ${errorText(error)}`);
    return titles;
  }
  for (const line of content.split("\n")) {
    if (line === "") continue;
    try {
      const entry = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
      if (typeof entry.id === "string" && typeof entry.thread_name === "string") titles.set(entry.id, entry.thread_name);
    } catch { /* a torn line */ }
  }
  return titles;
}

function listRollouts(directory: string, depth: number, out: string[]): void {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory() && depth > 0) listRollouts(full, depth - 1, out);
    else if (entry.isFile() && entry.name.startsWith("rollout-") && entry.name.endsWith(".jsonl")) out.push(full);
  }
}

function discoverCodex(sources: BudgetSources, options: DiscoverOptions, problems: string[]): DiscoveredSession[] {
  const home = sources.codexHome;
  if (!home) return [];
  const titles = codexTitles(home, problems);
  const liveMs = (options.liveMinutes ?? COORDINATOR_LIVE_MINUTES) * 60_000;
  const wantedIds = new Set([...titles].filter(([, title]) => coordinatorRoleOfTitle(title)).map(([id]) => id));
  if (options.alsoSession) wantedIds.add(options.alsoSession);
  if (wantedIds.size === 0) return [];
  const files: string[] = [];
  listRollouts(path.join(home, "sessions"), 3, files);
  const found: DiscoveredSession[] = [];
  for (const file of files) {
    const id = [...wantedIds].find((candidate) => file.endsWith(`-${candidate}.jsonl`));
    if (!id) continue;
    try {
      const age = options.now.getTime() - statSync(file).mtimeMs;
      if (age > liveMs && id !== options.alsoSession) continue;
      const title = titles.get(id) ?? null;
      let read: SessionRead;
      try {
        read = readCodexRollout(readFileSync(file, "utf8"), title);
      } catch (error) {
        read = unreadableRead("codex", id, title, error);
        problems.push(`Codex rollout ${file} could not be read: ${errorText(error)}`);
      }
      found.push({ read: { ...read, sessionId: read.sessionId ?? id }, role: coordinatorRoleOfTitle(title), transcript: file, fileAgeMinutes: fileAgeMinutes(file, options.now) });
    } catch (error) {
      if (!isMissing(error)) problems.push(`Codex rollout ${file} could not be read: ${errorText(error)}`);
    }
  }
  return found;
}

/**
 * Each Project's current custodian, read-only. The registry is the custody
 * record, so a custodian is measured with no 🚦 title and past the live window
 * (11-22: an untitled, dead Rowan g2 held custody for 3 h 13 min unseen).
 */
export function readRegisteredCustodians(workspacePath: string): { custodians: RegisteredCustodian[]; problems: string[] } {
  try {
    const custodians = withReadOnlyDatabase(workspacePath, (db) => {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'coordinator_generations'").get()) return [];
      const scopes = db.prepare("SELECT DISTINCT project, role FROM coordinator_generations WHERE status = 'custodian' ORDER BY project, role").all() as Array<{ project: string; role: string }>;
      return scopes.flatMap(({ project, role }) => {
        const custodian = currentCustodian(db, project, role);
        return custodian
          ? [{ project, role, generation: custodian.generation, provider: custodian.provider, sessionId: custodian.nativeSessionId, transcriptPath: custodian.transcriptPath }]
          : [];
      });
    });
    return { custodians, problems: [] };
  } catch (error) {
    return { custodians: [], problems: [`The coordinator custody registry could not be read: ${errorText(error)}`] };
  }
}

function discoverCustodians(sources: BudgetSources, options: DiscoverOptions, found: DiscoveredSession[]): void {
  for (const custodian of options.custodians ?? []) {
    const agent: CoordinatorAgent = custodian.provider === "codex" ? "codex" : "claude";
    // A null source skips its provider, custodians included, so a test never reads a real session.
    const home = agent === "codex" ? sources.codexHome : sources.claudeProjectsDir;
    if (!home) continue;
    const custody: CustodyScope = { project: custodian.project, role: custodian.role, generation: custodian.generation };
    const role: CoordinatorRole = custodian.role === "signal" ? "signal" : "rowan";
    const listed = custodian.sessionId ? found.find((session) => session.read.agent === agent && session.read.sessionId === custodian.sessionId) : undefined;
    if (listed) {
      listed.custody = custody;
      listed.role ??= role;
      continue;
    }
    const name = `${custodian.role} g${custodian.generation} custodian (${custodian.project})`;
    let file = custodian.transcriptPath;
    let read: SessionRead | null = null;
    let failure: unknown = null;
    let lastWriteMs: number | null = null;
    try {
      if (custodian.provider !== "claude" && custodian.provider !== "codex") throw new Error(`its provider ${custodian.provider} has no transcript reader here`);
      file ??= agent === "claude" && custodian.sessionId ? findSessionTranscript(home, custodian.sessionId) : null;
      if (!file) throw new Error("the registry records no transcript path and none was found for its session id");
      lastWriteMs = statSync(file).mtimeMs;
      const content = readFileSync(file, "utf8");
      read = agent === "codex" ? readCodexRollout(content, null) : readClaudeTranscript(content, { statusLine: readStatusLineHint(sources.claudeStatusLinePath) });
    } catch (error) {
      failure = error;
    }
    const sessionId = custodian.sessionId ?? (file ? path.basename(file, ".jsonl") : `${custodian.project}-${custodian.role}-g${custodian.generation}`);
    // An unresolvable custodian is reported unmeasured on its own row and paged once; it is never a run failure, so the
    // timer keeps exiting 0 and --json keeps its data (review N2).
    read ??= unreadableRead(agent, sessionId, null, failure);
    // Silence while holding custody is treated as due, once per silence, on the unmeasured page; a context limit stays forced.
    let silentSince: string | undefined;
    const silentMinutes = lastWriteMs === null ? 0 : (options.now.getTime() - lastWriteMs) / 60_000;
    if (read.occupancy.kind !== "limit" && read.occupancy.kind !== "unmeasured" && silentMinutes > CUSTODIAN_SILENT_MINUTES) {
      read = { ...read, occupancy: { kind: "unmeasured", reason: `it has written nothing for ${Math.floor(silentMinutes)} min (bound ${CUSTODIAN_SILENT_MINUTES} min) while it holds ${custodian.role} custody for ${custodian.project}` } };
      silentSince = new Date(lastWriteMs as number).toISOString();
    }
    found.push({
      read: { ...read, title: read.title ?? name, sessionId: read.sessionId ?? sessionId },
      role,
      transcript: file ?? "",
      fileAgeMinutes: file ? fileAgeMinutes(file, options.now) : Number.POSITIVE_INFINITY,
      custody,
      ...(silentSince ? { silentSince } : {})
    });
  }
}

/** Every live coordinator on this host, by title, and every registered custodian, measured from its own file. Read-only. */
export function discoverCoordinators(sources: BudgetSources, options: DiscoverOptions): Discovery {
  const problems: string[] = [];
  const found = [...discoverClaude(sources, options, problems), ...discoverCodex(sources, options, problems)];
  discoverCustodians(sources, options, found);
  const sessions = found
    .sort((a, b) => sessionKey(a.read.agent, a.read.sessionId).localeCompare(sessionKey(b.read.agent, b.read.sessionId)));
  return { sessions, problems };
}

function budgetDir(workspacePath: string): string {
  return path.join(workspacePath, ".arcadia", BUDGET_DIR);
}

export function markerPath(workspacePath: string, agent: CoordinatorAgent, sessionId: string): string {
  return path.join(budgetDir(workspacePath), `${agent}-${sessionId.replace(/[^A-Za-z0-9._-]/g, "_")}.json`);
}

function writeAtomic(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  try { renameSync(temporary, file); } finally { try { unlinkSync(temporary); } catch { /* renamed */ } }
}

function validPaged(value: unknown): value is Partial<Record<PageLevel, PagedRecord>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).every(([level, entry]) =>
    ([...THRESHOLD_LEVELS, "unmeasured"] as readonly string[]).includes(level)
    && Boolean(entry) && typeof (entry as PagedRecord).pingId === "string" && (entry as PagedRecord).pingId !== ""
    && typeof (entry as PagedRecord).at === "string");
}

/** A state that cannot be read starts over: the outbox's episode key still stops a repeated page. */
function readState(workspacePath: string): { state: CoordinatorBudgetState; problem: string | null } {
  const file = path.join(budgetDir(workspacePath), STATE_FILE);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    return { state: emptyBudgetState(), problem: isMissing(error) ? null : errorText(error) };
  }
  try {
    const value = JSON.parse(raw) as Partial<CoordinatorBudgetState>;
    if (value.schema !== COORDINATOR_BUDGET_SCHEMA) throw new Error("unknown schema");
    if (!value.sessions || typeof value.sessions !== "object") throw new Error("malformed sessions");
    for (const session of Object.values(value.sessions)) {
      if (!session || typeof session.sessionId !== "string" || !validPaged(session.paged)) throw new Error("malformed session entry");
    }
    return { state: { schema: COORDINATOR_BUDGET_SCHEMA, sessions: value.sessions }, problem: null };
  } catch (error) {
    return { state: emptyBudgetState(), problem: errorText(error) };
  }
}

export interface CoordinatorBudgetRow {
  agent: CoordinatorAgent;
  sessionId: string;
  title: string | null;
  role: CoordinatorRole | null;
  /** The custody this session holds in the registry, if any. */
  custodian: CustodyScope | null;
  model: string | null;
  level: BudgetLevel;
  handoffDue: boolean;
  percent: number | null;
  tokens: number | null;
  window: number | null;
  unmeasuredReason: string | null;
  transcript: string;
  marker: string | null;
  /** This run's page, when one was queued. */
  page: PageLevel | null;
  pingId: string | null;
  message: string | null;
  pings: Partial<Record<PageLevel, PagedRecord>>;
}

export interface CoordinatorBudgetCheckData {
  coordinators: CoordinatorBudgetRow[];
  problems: string[];
}

export interface CoordinatorBudgetDependencies {
  now?: () => number;
  sources?: BudgetSources;
  queuePing?: (input: LivenessPingInput) => { id: string; deduplicated?: boolean };
  /** The forced-line launch step's seams (runCoordinatorForcedLaunchStep); a test that sets none never runs that step. */
  forcedLaunch?: ForcedLaunchDependencies;
}

export interface CoordinatorBudgetCheckOptions {
  workspace?: string;
  dashboardUrl?: string;
}

function rowOf(found: DiscoveredSession, marker: string | null, pings: Partial<Record<PageLevel, PagedRecord>>): CoordinatorBudgetRow {
  const { read } = found;
  const level = levelOf(read.occupancy);
  return {
    agent: read.agent,
    sessionId: read.sessionId,
    title: read.title,
    role: found.role,
    custodian: found.custody ?? null,
    model: read.model,
    level,
    handoffDue: handoffDue(level),
    percent: read.occupancy.kind === "measured" ? Math.round(read.occupancy.percent * 10) / 10 : null,
    tokens: read.occupancy.kind === "measured" ? read.occupancy.tokens : null,
    window: read.occupancy.kind === "measured" ? read.occupancy.window : null,
    unmeasuredReason: read.occupancy.kind === "measured" ? null : read.occupancy.reason,
    transcript: found.transcript,
    marker,
    page: null,
    pingId: null,
    message: null,
    pings
  };
}

/** The registry is read only when a provider source is set, so a test process with null sources opens nothing. */
function registryOf(workspacePath: string, sources: BudgetSources): { custodians: RegisteredCustodian[]; problems: string[] } {
  return sources.claudeProjectsDir || sources.codexHome ? readRegisteredCustodians(workspacePath) : { custodians: [], problems: [] };
}

/**
 * An unmeasured page sent before a silent custodian's last write belongs to an
 * earlier silence: the custodian wrote again since, so this silence pages again (review N1).
 */
function rearmSilence(previous: SessionBudgetState | undefined, silentSince: string | undefined): SessionBudgetState | undefined {
  const sent = previous?.paged.unmeasured;
  if (!previous || !silentSince || !sent || Date.parse(sent.at) >= Date.parse(silentSince)) return previous;
  const paged = { ...previous.paged };
  delete paged.unmeasured;
  return { ...previous, paged };
}

function queueThroughPing(input: LivenessPingInput): { id: string; deduplicated?: boolean } {
  const { ping, deduplicated } = runPingSendCommand(input).data;
  return { id: ping.id, deduplicated };
}

/**
 * One timer run: measure every live coordinator, page each new threshold
 * once, and keep each coordinator's marker current. A ping that fails leaves
 * that session's paged set as it was, so the next run retries it, while the
 * other sessions still move on; failures are thrown last, so launchd's log and
 * the exit code carry them.
 */
export function runCoordinatorBudgetCheck(
  options: CoordinatorBudgetCheckOptions,
  dependencies: CoordinatorBudgetDependencies = {}
): CommandSuccess<CoordinatorBudgetCheckData> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const now = new Date((dependencies.now ?? Date.now)());
  const sources = dependencies.sources ?? defaultBudgetSources();
  const { state, problem: stateProblem } = readState(workspacePath);
  const registry = registryOf(workspacePath, sources);
  const discovery = discoverCoordinators(sources, { now, custodians: registry.custodians });
  discovery.problems.unshift(...registry.problems);
  const queue = dependencies.queuePing ?? queueThroughPing;
  const failures: string[] = [];
  const next: CoordinatorBudgetState = { schema: COORDINATOR_BUDGET_SCHEMA, sessions: {} };
  const rows: CoordinatorBudgetRow[] = [];

  for (const found of discovery.sessions) {
    if (!found.role) continue;
    const { read } = found;
    const key = sessionKey(read.agent, read.sessionId);
    const previous = rearmSilence(state.sessions[key], found.silentSince);
    const decision = decidePage(previous, read, { fileAgeMinutes: found.fileAgeMinutes, now });
    let paged = decision.paged;
    let page: PageLevel | null = null;
    let pingId: string | null = null;
    let message: string | null = null;
    if (decision.page) {
      const outgoing = budgetPingMessage(read, decision.page);
      try {
        const queued = queue({
          workspace: workspacePath,
          message: outgoing,
          kind: "attention",
          link: dashboardLink(options.dashboardUrl, "/production"),
          agent: PING_AGENT,
          episodeKey: budgetEpisodeKey(read.agent, read.sessionId, decision.page),
          // A silence is its own episode in the outbox too, so a later silence is not taken for this one.
          episodeAfter: found.silentSince ?? read.episodeStart,
          now
        });
        pingId = queued.id;
        paged = markPaged(paged, decision.page, { pingId, at: now.toISOString() });
        // The outbox already holds this episode's page (a lost state file): record it, never report it as queued again (R1-1).
        if (!queued.deduplicated) {
          page = decision.page;
          message = outgoing;
        }
      } catch (error) {
        failures.push(`The ${decision.page} page for ${key} was not queued and will be retried on the next run: ${errorText(error)}`);
        paged = previous && previous.episodeStart === read.episodeStart ? previous.paged : {};
      }
    }
    const level = levelOf(read.occupancy);
    const marker = markerPath(workspacePath, read.agent, read.sessionId);
    const row = rowOf(found, level === "ok" ? null : marker, paged);
    try {
      if (level === "ok") {
        if (existsSync(marker)) unlinkSync(marker);
      } else {
        const body: CoordinatorBudgetMarker = {
          schema: COORDINATOR_BUDGET_SCHEMA,
          agent: read.agent,
          session_id: read.sessionId,
          title: read.title,
          role: found.role,
          level,
          handoff_due: handoffDue(level),
          percent: row.percent,
          tokens: row.tokens,
          window: row.window,
          unmeasured_reason: row.unmeasuredReason,
          measured_at: now.toISOString(),
          transcript: found.transcript,
          next_step: nextStepFor(level, row.window),
          pings: paged
        };
        writeAtomic(marker, body);
      }
    } catch (error) {
      failures.push(`The budget marker for ${key} could not be written: ${errorText(error)}`);
    }
    next.sessions[key] = { agent: read.agent, sessionId: read.sessionId, title: read.title, episodeStart: read.episodeStart, paged, lastSeen: now.toISOString() };
    rows.push({ ...row, page, pingId, message });
  }

  // Keep a week of sessions not seen this run, so a coordinator that pauses past the live window never pages a threshold twice.
  for (const [key, session] of Object.entries(state.sessions)) {
    if (next.sessions[key]) continue;
    if (now.getTime() - Date.parse(session.lastSeen) < STATE_RETENTION_MS) {
      next.sessions[key] = session;
      continue;
    }
    // A session dropped from state takes its marker with it (review R1-6).
    try { unlinkSync(markerPath(workspacePath, session.agent, session.sessionId)); } catch { /* none, or already gone */ }
  }
  const stateFile = path.join(budgetDir(workspacePath), STATE_FILE);
  if (stateProblem !== null || JSON.stringify(stripSeen(next)) !== JSON.stringify(stripSeen(state))) {
    try { writeAtomic(stateFile, next); } catch (error) { failures.push(`The coordinator budget state could not be written: ${errorText(error)}`); }
  }
  if (stateProblem !== null) failures.push(`The coordinator budget state file was unreadable and has been replaced: ${stateProblem}`);
  failures.push(...discovery.problems);
  if (failures.length > 0) {
    const queued = rows.filter((row) => row.message).map((row) => `queued ping ${row.pingId}: ${row.message}`);
    throw validationError([...failures, ...queued].join(" "));
  }
  return createSuccess({ command: "production.coordinator-budget", workspace: workspacePath, data: { coordinators: rows, problems: discovery.problems } });
}

/** `lastSeen` moves every run; the file is rewritten only when something else changed, or hourly so retention works. */
function stripSeen(state: CoordinatorBudgetState): unknown {
  return Object.fromEntries(Object.entries(state.sessions).map(([key, session]) => [key, { ...session, lastSeen: session.lastSeen.slice(0, 13) }]));
}

export function renderCoordinatorBudgetCheckLines(data: CoordinatorBudgetCheckData, stamp = new Date().toISOString()): string[] {
  return data.coordinators.filter((row) => row.message).map((row) => `${stamp} queued ping ${row.pingId}: ${row.message}`);
}

/*
 * Decision 0284 A's forced line on the host timer (Plan D Action
 * `start-the-successor-at-the-forced-line`, admitted through the freeze by
 * #3233). The budget check above only pages at the forced line; this step,
 * on the same `production liveness-check` run, starts the successor of a
 * Claude Rowan or relay-hosted Signal custodian once it reaches the forced
 * line, by calling the relay's own `renewCoordinator` exactly once per
 * custodian generation. The relay's gates run unchanged inside that call
 * (Decision 0191's Decision gate and 30-day expiry, 6 renewals a day, 2
 * attempts, the START-press hold, the folder-trust check, the spend and
 * capacity gates); after Decision 0191 expires the call refuses and this step
 * pages, it never errors.
 *
 * It calls the relay directly, so the CLI's custody guard
 * (`assertCoordinatorCustody`, which stops a non-custodian typing `renew`) is
 * not on this path. In its place: only a custodian read from the generations
 * table is a target, the custodian is re-read before the call, and nothing is
 * launched when the process carries an agent session's environment (a manual
 * `liveness-check` from inside a coordinator or builder session).
 *
 * The step makes no sign-in probe, credential read or usage refresh, and never
 * writes the status-line capture: the relay's spend gate reads the liveness
 * timer's own last spend verdict from its state file (a risk or unknown
 * verdict refuses, as in the CLI), and the capacity gate reads only the Claude
 * capture (no other provider's live usage read). The relay never stops the
 * predecessor; it keeps custody until its successor accepts. Every refused,
 * failed or raising launch pages the operator once per generation, and a
 * custodian at or past the 400k ceiling without a successor pages once more,
 * distinctly. The one launch per generation is claimed by an exclusive-create
 * record beside the generation's other files, written before the call, so a
 * second run (or a concurrent manual run) never calls again.
 */

export const FORCED_LAUNCH_SCHEMA = "arcadia-coordinator-forced-launch-v1" as const;
const FORCED_LAUNCH_AGENT = "Coordinator forced launch";
/**
 * A claim whose outcome was never written (the run died inside the launch) pages once after this long. It exceeds
 * the relay's worst case: two attempts of the 2-minute delivery window and 1-minute observation window, plus the
 * 1-minute pause between them.
 */
export const FORCED_LAUNCH_OUTCOME_LOST_MS = CLAIM_LAUNCHING_FRESH_MS;
/** The liveness timer re-checks spend every 15 minutes; a recorded verdict older than two intervals is unknown. */
export const FORCED_LAUNCH_SPEND_MAX_AGE_MS = 2 * SPEND_CHECK_INTERVAL_MINUTES * 60_000;
/** The liveness timer's own state file (`src/commands/productionLiveness.ts`), read here and never written. */
const LIVENESS_STATE_FILE = "production-liveness.json";
/**
 * Environment names an agent session sets on the commands it runs (Claude Code, Codex, OpenCode, a relay-launched
 * coordinator). Any of them, non-empty, means this run is not the host timer, so nothing is launched.
 */
export const AGENT_SESSION_MARKERS: readonly string[] = [
  "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "CODEX_SANDBOX", "CODEX_THREAD_ID", "CODEX_SESSION_ID",
  "OPENCODE_SESSION_ID", COORDINATOR_ENV.role, COORDINATOR_ENV.token
];

/** The liveness timer's spend verdict with the time its current reading began (the risk episode's start, the first unknown reading, or the last check). */
export type TimerSpendVerdict = LaunchSpendResult & { since: string | null };

export type ForcedLaunchOutcome = "launched" | "refused" | "failed" | "error";

export interface ForcedLaunchRecord {
  schema: typeof FORCED_LAUNCH_SCHEMA;
  project: string;
  role: string;
  generation: number;
  claimedAt: string;
  /** Input tokens when the launch was claimed; null for a context limit with no count. */
  tokens: number | null;
  window: number | null;
  level: BudgetLevel;
  /** The status-line capture's age, read before the call. */
  capturePath: string | null;
  captureAgeMs: number | null;
  repoRoot: string | null;
  outcome: ForcedLaunchOutcome | null;
  reason: string | null;
  detail: string | null;
  successor: number | null;
  /** The relay's own ping texts, kept as evidence: this step pages once in their place. */
  relayPings: string[];
  /** The spend verdict the relay's spend gate read; null until the call. */
  spend?: { verdict: string; codes: string[]; since: string | null } | null;
  page: PagedRecord | null;
  pageError: string | null;
  ceiling: PagedRecord | null;
}

export type ForcedLaunchAction = "launched" | "paged" | "ceiling_paged" | "not_host_timer" | "launch_pending";

export interface ForcedLaunchEntry {
  project: string;
  role: string;
  generation: number;
  tokens: number | null;
  action: ForcedLaunchAction;
  outcome: ForcedLaunchOutcome | null;
  reason: string | null;
  detail: string;
  record: string | null;
  pingId: string | null;
  message: string | null;
}

export interface ForcedLaunchData {
  entries: ForcedLaunchEntry[];
  /** Problems this run could not settle (a record or page that failed); the timer reports them and later runs retry. */
  failures: string[];
}

export interface ForcedLaunchDependencies {
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  sources?: BudgetSources;
  queuePing?: (input: LivenessPingInput) => { id: string; deduplicated?: boolean };
  /** Test seam: the relay launch itself. Default: `renewCoordinator` (src/coordinator/relay.ts), called directly. */
  renew?: (db: Database.Database, workspace: string, input: Parameters<typeof renewCoordinator>[2], deps: RelayDeps) => RenewResult;
  /** Test seam: the relay's host effects (tmux, worktree, transcript, clock, Decision read). The relay's pings are always collected by this step. */
  relayHost?: Partial<Omit<RelayDeps, "ping">>;
  /** Test seam: the Project's primary checkout. Default: its registered, verified primary checkout. */
  repoRoot?: (db: Database.Database, project: string) => string | null;
  /** Test seam: the capacity gate. Default: `forcedLaunchCapacityGate`. */
  capacity?: (workspacePath: string, now: Date) => RelayDeps["capacity"];
  /** Test seam: the spend verdict the relay's spend gate reads. Default: the liveness timer's own (`timerSpendVerdict`). */
  spend?: (workspacePath: string, now: Date) => TimerSpendVerdict;
}

/**
 * The relay's capacity gate for the timer: the same admission rule `coordinator renew` uses (relayCapacityGate),
 * over this provider's profiles only, so no other provider's live usage is read. For Claude it reads the
 * status-line capture and writes nothing to it.
 */
export function forcedLaunchCapacityGate(workspacePath: string, now: Date): RelayDeps["capacity"] {
  return (provider) => {
    const providerId = capacityProviderId(provider);
    if (providerId === null) return { admitted: false, reason: `No capacity reading for ${provider}.` };
    const registries = loadPhase3Registries(workspacePath);
    validatePhase3Registries(registries);
    const unmeteredProvider = unmeteredProviderSelector(loadWorkspaceConfig(getWorkspacePaths(workspacePath).configFile).codingAgent);
    const profiles = registries.codingAgents.profiles.filter((profile) => profile.provider === providerId);
    const decision = observeProviderCapacity(profiles, { now, unmeteredProvider }).providers.find((entry) => entry.providerId === providerId);
    return decision ? { admitted: decision.admitted, reason: decision.reason } : { admitted: false, reason: `No capacity reading for ${provider}.` };
  };
}

/**
 * The liveness timer's last spend verdict, from its state file, with no probe of its own: an open risk episode is
 * risk; an unknown reading, an unreadable file or a verdict older than FORCED_LAUNCH_SPEND_MAX_AGE_MS is unknown.
 * The timer checks every provider, so another provider's risk also refuses (fail closed).
 */
export function timerSpendVerdict(workspacePath: string, now: Date): TimerSpendVerdict {
  const unknown = (why: string, since: string | null): TimerSpendVerdict => ({ provider: null, verdict: "unknown", codes: [], unknown: [why], since });
  let state: { spend?: unknown; spendUnknownSince?: unknown; spendCheckedAt?: unknown };
  try {
    state = JSON.parse(readFileSync(path.join(workspacePath, ".arcadia", LIVENESS_STATE_FILE), "utf8")) as typeof state;
  } catch {
    return unknown("liveness_timer_spend:state_unreadable", null);
  }
  const checkedAt = typeof state.spendCheckedAt === "string" ? state.spendCheckedAt : null;
  if (state.spend && typeof state.spend === "object") {
    const { codes, alertedAt } = state.spend as { codes?: unknown; alertedAt?: unknown };
    return {
      provider: null, verdict: "risk", codes: Array.isArray(codes) ? codes.filter((code): code is string => typeof code === "string") : [], unknown: [],
      since: typeof alertedAt === "string" ? alertedAt : null
    };
  }
  if (typeof state.spendUnknownSince === "string") return unknown("liveness_timer_spend:unknown", state.spendUnknownSince);
  const checked = checkedAt === null ? Number.NaN : Date.parse(checkedAt);
  if (!Number.isFinite(checked) || now.getTime() - checked > FORCED_LAUNCH_SPEND_MAX_AGE_MS || checked - now.getTime() > 60_000) {
    return unknown("liveness_timer_spend:not_checked_recently", checkedAt);
  }
  return { provider: null, verdict: "clear", codes: [], unknown: [], since: checkedAt };
}

/** The spend refusal in the page's own words: the verdict covers every provider, and when its reading began. */
function spendDetail(spend: NonNullable<ForcedLaunchRecord["spend"]>): string {
  const reading = `${spend.verdict}${spend.codes.length > 0 ? ` (${spend.codes.join(", ")})` : ""}`;
  const since = spend.since === null ? "with no recorded start" : spend.verdict === "risk" ? `in an episode open since ${spend.since}` : `since ${spend.since}`;
  return `Spend: the liveness timer's check covers all providers; it reads ${reading} ${since}. `;
}

export function forcedLaunchEpisodeKey(project: string, role: string, generation: number, kind: "outcome" | "ceiling"): string {
  return `[${kind === "ceiling" ? "forced-launch-ceiling" : "forced-launch"} ${project}/${role}/g${generation}]`;
}

export function forcedLaunchRecordPath(workspacePath: string, project: string, role: string, generation: number): string {
  return path.join(coordinatorPaths(workspacePath, project, role).root, `forced-launch-g${generation}.json`);
}

function readForcedLaunchRecord(file: string): { record: ForcedLaunchRecord | null; problem: string | null } {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    return { record: null, problem: isMissing(error) ? null : errorText(error) };
  }
  try {
    const value = JSON.parse(raw) as ForcedLaunchRecord;
    if (value.schema !== FORCED_LAUNCH_SCHEMA || typeof value.claimedAt !== "string") throw new Error("unknown schema");
    return { record: value, problem: null };
  } catch (error) {
    return { record: null, problem: errorText(error) };
  }
}

/** The one launch of a generation: an exclusive create, so a second run, or a concurrent manual run, loses. */
export function claimForcedLaunch(file: string, record: ForcedLaunchRecord): boolean {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

function captureAge(file: string | null, now: Date): { path: string | null; ageMs: number | null } {
  if (!file) return { path: null, ageMs: null };
  try {
    const capturedAt = readClaudeStatusLineTelemetry(now, file)?.capturedAt ?? null;
    const at = capturedAt === null ? Number.NaN : Date.parse(capturedAt);
    return { path: file, ageMs: Number.isFinite(at) ? Math.max(0, now.getTime() - at) : null };
  } catch {
    return { path: file, ageMs: null };
  }
}

function fitForcedLaunchPing(head: string, detail: string, tail: string): string {
  const room = OPERATOR_PING_MESSAGE_MAX - head.length - tail.length;
  const body = room <= 0 ? "" : detail.length <= room ? detail : `${detail.slice(0, Math.max(0, room - 1))}…`;
  return `${head}${body}${tail}`.slice(0, OPERATOR_PING_MESSAGE_MAX);
}

function reachedText(record: ForcedLaunchRecord, level: "forced" | "ceiling"): string {
  if (record.tokens === null) return "at its context limit";
  const line = record.window === null ? BUDGET_TOKEN_LINES[level] : budgetLine(level, record.window);
  return `at ${record.tokens.toLocaleString("en-US")} input tokens (${level === "ceiling" ? "ceiling" : "forced line"} ${line.toLocaleString("en-US")})`;
}

function outcomeText(record: ForcedLaunchRecord): string {
  if (record.outcome === "refused") return `relay refused, reason ${record.reason}`;
  if (record.outcome === "failed") return "launch failed, reason failed";
  return `launch raised an error, reason ${record.reason ?? "error"}`;
}

/**
 * The page for a refused, failed or raising launch; the ceiling variant once the custodian is at or past the ceiling.
 * The head (who, tokens, reason) and the tail (the by-hand command, the episode key) always fit; the relay's detail
 * is cut to the room left.
 */
function forcedLaunchPingMessage(record: ForcedLaunchRecord, kind: "outcome" | "ceiling"): string {
  const name = `${record.role} g${record.generation} (${record.project})`;
  const renew = `arcadia coordinator renew --project ${record.project} --role ${record.role} --repo ${record.repoRoot ?? "<primary checkout>"}`;
  const key = forcedLaunchEpisodeKey(record.project, record.role, record.generation, kind);
  // The relay's spend text says "this provider"; the verdict is the timer's all-provider one, so it is said here instead.
  // The spend verdict, like a stale capture below, is said in the head so the cut never removes it.
  const spendText = record.reason === "spend" && record.spend && record.spend.verdict !== "clear" ? spendDetail(record.spend) : "";
  const detail = spendText !== "" ? "" : record.detail ?? "";
  // A capacity refusal on a stale capture names its age and file in the head, so the cut never removes them.
  const stale = record.reason === "capacity" && record.capturePath !== null
    && (record.captureAgeMs === null || record.captureAgeMs > CAPACITY_ADMISSION_LIMITS.observationFreshnessMs);
  const evidence = stale
    ? `Status-line capture ${record.capturePath} is ${record.captureAgeMs === null ? "unreadable or missing" : `${Math.floor(record.captureAgeMs / 60_000)} min old`} (limit ${CAPACITY_ADMISSION_LIMITS.observationFreshnessMs / 60_000} min); nothing refreshed it. `
    : spendText;
  const head = kind === "ceiling"
    ? `🚨🚨🚨 CEILING: ${name} ${reachedText(record, "ceiling")}; ${outcomeText(record)}: the predecessor still holds custody, no successor is running. ${evidence}`
    : `👆👆👆 FORCED LAUNCH ${record.outcome === "refused" ? "REFUSED" : record.outcome === "failed" ? "FAILED" : "ERROR"}: ${name} ${reachedText(record, "forced")}; ${outcomeText(record)}. Predecessor keeps custody, not stopped. ${evidence}`;
  return fitForcedLaunchPing(head, detail.replace(/\s+/g, " ").trim(), ` By hand: ${renew} ${key}`);
}

function hostTimerMarker(env: NodeJS.ProcessEnv): string | null {
  return AGENT_SESSION_MARKERS.find((name) => (env[name] ?? "").trim() !== "") ?? null;
}

function timerRelayDeps(db: Database.Database, workspacePath: string, scope: CustodyScope, repoRoot: string | null, relayPings: string[], deps: ForcedLaunchDependencies, now: Date, timerSpend: TimerSpendVerdict): RelayDeps {
  const { since: _since, ...spend } = timerSpend;
  // No sign-in probe on the timer: the spend verdict above is the gate's input, refused unless clear.
  const signIn = (): ProviderSignInStatus => ({
    signedIn: true,
    remedy: "The host timer makes no sign-in probe; a signed-out host fails the launch's delivery check and pages.",
    ...(spend.verdict === "clear" ? {} : { spend })
  });
  const ping = (message: string) => { relayPings.push(message); };
  const base = systemRelayDeps({
    sources: () => defaultCapsuleSources({ db, repoRoot: repoRoot ?? workspacePath, project: scope.project, paths: coordinatorPaths(workspacePath, scope.project, scope.role), now: new Date() }),
    ping,
    signIn,
    capacity: (deps.capacity ?? forcedLaunchCapacityGate)(workspacePath, now),
    startPressInProgress: relayStartPressInterlock
  });
  // The relay's own pings are always collected: this step pages once in their place.
  return { ...base, ...deps.relayHost, ping };
}

function entryOf(record: ForcedLaunchRecord, file: string | null, action: ForcedLaunchAction, detail: string, ping: { pingId: string | null; message: string | null } = { pingId: null, message: null }): ForcedLaunchEntry {
  return { project: record.project, role: record.role, generation: record.generation, tokens: record.tokens, action, outcome: record.outcome, reason: record.reason, detail, record: file, ...ping };
}

/**
 * One timer run of the forced-line launch. Each registered Claude custodian of a coordinator role (rowan, signal)
 * is measured from its own transcript; at or past the forced line, with no launch still in progress, it gets one
 * relay launch per generation. Anything that fails is collected, never thrown, so the other timer steps still run.
 */
export function runCoordinatorForcedLaunchStep(options: { workspace?: string; dashboardUrl?: string }, deps: ForcedLaunchDependencies = {}): ForcedLaunchData {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const now = new Date((deps.now ?? Date.now)());
  const sources = deps.sources ?? defaultBudgetSources();
  const data: ForcedLaunchData = { entries: [], failures: [] };
  // A null Claude source measures no custodian, so a test process never reads a real session or launches anything.
  if (!sources.claudeProjectsDir) return data;
  const registry = readRegisteredCustodians(workspacePath);
  data.failures.push(...registry.problems);
  const targets = registry.custodians.filter((custodian) => RELAY_ROLES.has(custodian.role) && custodian.provider === "claude");
  if (targets.length === 0) return data;
  const found: DiscoveredSession[] = [];
  discoverCustodians(sources, { now, custodians: targets }, found);
  const queue = deps.queuePing ?? queueThroughPing;
  const send = (record: ForcedLaunchRecord, kind: "outcome" | "ceiling"): { pingId: string; message: string } => {
    const message = forcedLaunchPingMessage(record, kind);
    const queued = queue({
      workspace: workspacePath, message, kind: "attention", link: dashboardLink(options.dashboardUrl, "/production"),
      agent: FORCED_LAUNCH_AGENT, episodeKey: forcedLaunchEpisodeKey(record.project, record.role, record.generation, kind), episodeAfter: null, now
    });
    return { pingId: queued.id, message };
  };
  for (const session of found) {
    const scope = session.custody;
    if (!scope) continue;
    try {
      const entry = forcedLaunchFor(workspacePath, scope, session, now, sources, deps, send, data.failures);
      if (entry) data.entries.push(entry);
    } catch (error) {
      data.failures.push(`Forced launch for ${scope.role} generation ${scope.generation} (${scope.project}): ${errorText(error)}`);
    }
  }
  return data;
}

function forcedLaunchFor(
  workspacePath: string,
  scope: CustodyScope,
  session: DiscoveredSession,
  now: Date,
  sources: BudgetSources,
  deps: ForcedLaunchDependencies,
  send: (record: ForcedLaunchRecord, kind: "outcome" | "ceiling") => { pingId: string; message: string },
  failures: string[]
): ForcedLaunchEntry | null {
  const occupancy = session.read.occupancy;
  const level = levelOf(occupancy);
  const tokens = occupancy.kind === "measured" ? occupancy.tokens : null;
  const window = occupancy.kind === "measured" ? occupancy.window : null;
  const file = forcedLaunchRecordPath(workspacePath, scope.project, scope.role, scope.generation);
  const label = `${scope.role} generation ${scope.generation} (${scope.project})`;
  const existing = readForcedLaunchRecord(file);
  if (existing.problem !== null) {
    // Fail closed: an unreadable record may be this generation's launch, so nothing is called again.
    failures.push(`The forced-launch record ${file} for ${label} is unreadable, so no launch is tried: ${existing.problem}`);
    return null;
  }

  // Pages a record that needs one: its outcome page (retried until queued), then one ceiling page.
  const page = (record: ForcedLaunchRecord): ForcedLaunchEntry | null => {
    const atCeiling = level === "ceiling" || record.level === "ceiling";
    const kind: "outcome" | "ceiling" | null = record.page === null ? (atCeiling ? "ceiling" : "outcome") : atCeiling && record.ceiling === null ? "ceiling" : null;
    if (kind === null) return null;
    try {
      const sent = send(record, kind);
      const paged = { pingId: sent.pingId, at: now.toISOString() };
      const next: ForcedLaunchRecord = { ...record, pageError: null, page: record.page ?? paged, ceiling: kind === "ceiling" ? paged : record.ceiling };
      try { writeAtomic(file, next); } catch (error) { failures.push(`The forced-launch record ${file} could not be updated after its page: ${errorText(error)}`); }
      return entryOf(next, file, kind === "ceiling" ? "ceiling_paged" : "paged", record.detail ?? "", sent);
    } catch (error) {
      failures.push(`The forced-launch page for ${label} was not queued and will be retried on the next run: ${errorText(error)}`);
      try { writeAtomic(file, { ...record, pageError: errorText(error) }); } catch { /* the failure above is reported */ }
      return entryOf(record, file, "paged", `page not queued: ${errorText(error)}`);
    }
  };

  if (existing.record !== null) {
    const record = existing.record;
    if (record.outcome === "launched") return null;
    if (record.outcome === null) {
      if (now.getTime() - Date.parse(record.claimedAt) < FORCED_LAUNCH_OUTCOME_LOST_MS) return null;
      // The run that claimed it ended without writing an outcome: say so once, never launch again.
      const lost: ForcedLaunchRecord = { ...record, outcome: "error", reason: "outcome_unrecorded", detail: `The launch claimed at ${record.claimedAt} recorded no outcome (the timer run ended inside it); check \`arcadia coordinator relay-sessions\` before renewing by hand.` };
      writeAtomic(file, lost);
      return page(lost);
    }
    // A later page names the custodian's current reading, not the one at the claim.
    return page(level === "ceiling" ? { ...record, level: "ceiling", tokens, window } : record);
  }

  if (level !== "forced" && level !== "ceiling") return null;
  const pending = (detail: string, action: ForcedLaunchAction): ForcedLaunchEntry => ({ project: scope.project, role: scope.role, generation: scope.generation, tokens, action, outcome: null, reason: null, detail, record: null, pingId: null, message: null });
  const marker = hostTimerMarker(deps.env ?? process.env);
  if (marker !== null) return pending(`not the host timer (${marker} is set): nothing was launched; the host liveness timer starts the successor`, "not_host_timer");
  // The custodian again, from the generations table, just before the call.
  const fresh = withReadOnlyDatabase(workspacePath, (db) => ({ custodian: currentCustodian(db, scope.project, scope.role), launching: newestLaunching(db, scope.project, scope.role) }));
  if (!fresh.custodian || fresh.custodian.generation !== scope.generation || fresh.custodian.provider !== "claude") return null;
  if (fresh.launching && now.getTime() - Date.parse(fresh.launching.createdAt) < CLAIM_LAUNCHING_FRESH_MS) {
    return pending(`generation ${fresh.launching.generation} is still launching (since ${fresh.launching.createdAt}); one successor at a time`, "launch_pending");
  }
  // Read before the call: a capacity refusal on a stale capture is paged with its age and file.
  const capture = captureAge(sources.claudeStatusLinePath, now);
  const claim: ForcedLaunchRecord = {
    schema: FORCED_LAUNCH_SCHEMA, project: scope.project, role: scope.role, generation: scope.generation, claimedAt: now.toISOString(),
    tokens, window, level, capturePath: capture.path, captureAgeMs: capture.ageMs, repoRoot: null,
    outcome: null, reason: null, detail: null, successor: null, relayPings: [], page: null, pageError: null, ceiling: null
  };
  if (!claimForcedLaunch(file, claim)) return null;

  const relayPings: string[] = [];
  let record: ForcedLaunchRecord;
  try {
    record = withDatabase(workspacePath, (db): ForcedLaunchRecord => {
      const repoRoot = (deps.repoRoot ?? registeredPrimaryCheckout)(db, scope.project);
      const timerSpend = (deps.spend ?? timerSpendVerdict)(workspacePath, now);
      const relay = timerRelayDeps(db, workspacePath, scope, repoRoot, relayPings, deps, now, timerSpend);
      const result = (deps.renew ?? renewCoordinator)(db, workspacePath, { project: scope.project, role: scope.role, repoRoot, effort: "e3_deep" }, relay);
      const base = { ...claim, repoRoot, relayPings, spend: { verdict: timerSpend.verdict, codes: timerSpend.codes, since: timerSpend.since } };
      if (result.outcome === "launched") return { ...base, outcome: "launched", reason: null, detail: `generation ${result.generation} launched in tmux ${result.tmuxName} after ${result.attempts} attempt(s); the predecessor keeps custody until it accepts`, successor: result.generation };
      if (result.outcome === "refused") return { ...base, outcome: "refused", reason: result.reason, detail: result.detail };
      return { ...base, outcome: "failed", reason: "failed", detail: result.failures.join("; ") };
    });
  } catch (error) {
    record = { ...claim, relayPings, outcome: "error", reason: "error", detail: errorText(error) };
  }
  try { writeAtomic(file, record); } catch (error) { failures.push(`The forced-launch record ${file} for ${label} could not be written: ${errorText(error)}`); }
  if (record.outcome === "launched") return entryOf(record, file, "launched", record.detail ?? "");
  return page(record);
}

/** One line per launch, page or skipped manual run; quiet otherwise (launchd keeps this output once a minute). */
export function renderForcedLaunchLines(data: ForcedLaunchData, stamp = new Date().toISOString()): string[] {
  return data.entries
    .filter((entry) => entry.action !== "launch_pending")
    .map((entry) => `${stamp} forced launch ${entry.role} generation ${entry.generation} (${entry.project}): ${entry.action}${entry.reason ? ` (${entry.reason})` : ""}. ${entry.pingId ? `queued ping ${entry.pingId}: ${entry.message}` : entry.detail}`);
}

export interface CoordinatorBudgetViewOptions {
  workspace?: string;
  session?: string;
}

export interface CoordinatorBudgetViewData {
  /** The session asking: `--session`, else the host's own session id from the environment. */
  self: string | null;
  selfRow: CoordinatorBudgetRow | null;
  coordinators: CoordinatorBudgetRow[];
  problems: string[];
}

function readMarker(file: string): CoordinatorBudgetMarker | null {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as CoordinatorBudgetMarker;
    return value.schema === COORDINATOR_BUDGET_SCHEMA ? value : null;
  } catch {
    return null;
  }
}

/**
 * `arcadia coordinator budget`: measure every live coordinator now and show
 * the pages already sent, from the timer's markers. Read-only: it writes no
 * file, row or ping. A coordinator runs it at each wake; `--session` defaults
 * to the host's own session id (CLAUDE_CODE_SESSION_ID or CODEX_THREAD_ID).
 */
export function runCoordinatorBudgetCommand(
  options: CoordinatorBudgetViewOptions,
  dependencies: { now?: () => number; sources?: BudgetSources; env?: NodeJS.ProcessEnv } = {}
): CommandSuccess<CoordinatorBudgetViewData> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const env = dependencies.env ?? process.env;
  const now = new Date((dependencies.now ?? Date.now)());
  const self = options.session?.trim() || env["CLAUDE_CODE_SESSION_ID"]?.trim() || env["CODEX_THREAD_ID"]?.trim() || null;
  if (self !== null && !/^[A-Za-z0-9._-]{1,128}$/.test(self)) throw validationError("--session must be a session id.", { session: self });
  // The view reads no workspace state (tests/activity-no-record-commands.test.ts), so it does not open the custody
  // registry: the timer's markers carry a custodian's pages, and `--session` still measures any session by id.
  const discovery = discoverCoordinators(dependencies.sources ?? defaultBudgetSources(env), { now, alsoSession: self });
  const rows = discovery.sessions.map((found) => {
    const marker = markerPath(workspacePath, found.read.agent, found.read.sessionId);
    const written = readMarker(marker);
    // The timer measures a registered custodian whatever its title (#3077) and records its role in the marker. A session
    // with no coordinator title is still that coordinator then: without this, a custodian the relay sees reads "no live
    // coordinator" here (#3383).
    return rowOf({ ...found, role: found.role ?? written?.role ?? null }, written ? marker : null, written?.pings ?? {});
  });
  const selfRow = self ? rows.find((row) => row.sessionId === self) ?? null : null;
  return createSuccess({
    command: "coordinator.budget",
    workspace: workspacePath,
    data: { self, selfRow, coordinators: rows.filter((row) => row.role !== null), problems: discovery.problems }
  });
}

function describe(row: CoordinatorBudgetRow): string {
  const name = row.title ?? `${row.agent} session`;
  const reading = row.percent !== null && row.tokens !== null && row.window !== null
    ? `${row.tokens.toLocaleString("en-US")} tokens of context (${Math.floor(row.percent)}% of ${row.window.toLocaleString("en-US")})`
    : `${row.level === "forced" ? "context limit" : "context unmeasured"} (${row.unmeasuredReason ?? "unknown"})`;
  const pinged = Object.keys(row.pings);
  return `${name} [${row.agent} ${row.sessionId}]: ${reading} · ${row.level}${pinged.length > 0 ? ` · paged: ${pinged.join(", ")}` : ""}`;
}

export function renderCoordinatorBudgetSuccess(response: CommandSuccess<CoordinatorBudgetViewData>): string[] {
  const { self, selfRow, coordinators, problems } = response.data;
  const lines: string[] = [];
  if (selfRow) {
    const banner = selfRow.level === "ok" ? "Budget OK" : selfRow.level === "prepare" ? "👆 HANDOFF PREPARE" : selfRow.level === "forced" || selfRow.level === "ceiling" ? "👆👆👆 HANDOFF OVERDUE" : "👆👆 HANDOFF DUE";
    lines.push(`${banner} for this session: ${describe(selfRow)}. ${nextStepFor(selfRow.level, selfRow.window)}`);
  } else if (self) {
    lines.push(`This session (${self}) has no transcript this command can read, so its budget is unmeasured.`);
  }
  // This read-only view opens no custody registry, so it cannot say that no custodian is registered: only that none was found by title or timer marker.
  if (coordinators.length === 0) lines.push(`No live coordinator was found by a ⭐ or 🚦 title written to within ${COORDINATOR_LIVE_MINUTES} min or by the host timer's marker. This view does not read the custody registry, so a registered custodian with another title is not ruled out: the host timer still measures and pages it.`);
  for (const row of coordinators) lines.push(`- ${describe(row)}`);
  for (const problem of problems) lines.push(`Problem: ${problem}`);
  return lines;
}
