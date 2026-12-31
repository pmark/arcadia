/**
 * Sessions opened directly in coding agents (Claude Code, Codex, OpenCode),
 * outside the loop's own workers, so Activity can show who is working
 * wherever the work started.
 *
 * What it is, and what it is not:
 * - A record, never authority. Registering, reporting or linking a session
 *   writes only <stateDir>/sessions.json. Nothing here starts, stops, claims or
 *   changes a task, a plan or a card, and nothing reads this file to decide
 *   what may run: registration grants no execution rights.
 * - Consent first. Arcadia looks for an agent's sessions only after the
 *   operator turned watching on for that agent. Turning it off forgets that
 *   agent's sessions and refuses its reports until it is turned on again. The
 *   operator's own explicit link is always accepted: it is their act.
 * - No transcripts. Finding a session reads only metadata: the session's id,
 *   its working folder, its Git branch, when it started and when its file last
 *   changed. Purpose, role, phase and result come only from the session's own
 *   report (`arcadia loop sessions report`) or the operator's link, and are
 *   single lines, redacted of key shapes.
 * - Deterministic. No model, no guessing: a session with no fresh evidence is
 *   "uncertain", never "done"; what isn't known is reported as unknown.
 *
 * Where each agent keeps its sessions (read only):
 * - Claude Code: <CLAUDE_CONFIG_DIR | ~/.claude>/projects/<folder>/<id>.jsonl
 * - Codex: <CODEX_HOME | ~/.codex>/sessions/YYYY/MM/DD/rollout-*.jsonl
 * - OpenCode: <XDG_DATA_HOME | ~/.local/share>/opencode/opencode.db (table session)
 * An agent whose store is missing or unreadable is a coverage gap: its sessions
 * can still be reported or linked by hand.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { redactSecrets } from "../sessions/validationEvidence.js";
import { mainCheckoutOf } from "./drafts.js";
import { withFileLock, writeJsonAtomic, type LoopStore } from "./store.js";
import type { LoopProject } from "./types.js";

export const SESSIONS_SCHEMA = "arcadia-direct-sessions-v1" as const;

export const SESSION_AGENTS = ["claude", "codex", "opencode"] as const;
export type SessionAgent = (typeof SESSION_AGENTS)[number];
export const SESSION_AGENT_NAMES: Record<SessionAgent, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };

/** A session with no evidence for longer than this is uncertain: it may have closed, or be waiting at its prompt. */
export const SESSION_QUIET_MINUTES = 15;
/** Sessions with evidence in this window are shown and looked for. */
export const SESSION_WINDOW_HOURS = 24;
/** Records older than this are forgotten. */
export const SESSION_KEEP_DAYS = 7;
/** How much of a session file's start is read for its metadata. */
const HEAD_BYTES = 128 * 1024;
const TEXT_MAX = { purpose: 200, role: 60, phase: 60, result: 300 } as const;

export type WatchConsent = "on" | "off";

export interface DirectSession {
  /** `<agent>:<session id>`: one record per session, however often it is found or reported. */
  key: string;
  agent: SessionAgent;
  sessionId: string;
  /** How Arcadia first learned of it. */
  registeredBy: "found" | "reported" | "linked";
  folder: string | null;
  branch: string | null;
  /** The Project, from the folder or from a report or link. */
  project: string | null;
  taskId: string | null;
  planId: string | null;
  /** Who tied it to its Project and work; null while it is only matched by folder. */
  linkedBy: "operator" | "session" | null;
  purpose: string | null;
  role: string | null;
  phase: string | null;
  result: string | null;
  startedAt: string | null;
  lastEvidenceAt: string;
  /** What the last evidence was, in plain words. */
  lastEvidence: string;
  endedAt: string | null;
}

export type SessionState = "active" | "uncertain" | "ended";

export interface SessionsFile {
  schema: typeof SESSIONS_SCHEMA;
  watch: Partial<Record<SessionAgent, WatchConsent>>;
  sessions: DirectSession[];
}

/** One session found in an agent's own store: metadata only. */
export interface FoundSession {
  agent: SessionAgent;
  sessionId: string;
  folder: string;
  branch: string | null;
  startedAt: string | null;
  lastEvidenceAt: string;
}

export type FindResult = { supported: true; found: FoundSession[] } | { supported: false; reason: string; found: [] };

export interface FindPaths {
  claudeProjects: string;
  codexSessions: string;
  opencodeDb: string;
}

export function defaultFindPaths(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): FindPaths {
  return {
    claudeProjects: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "projects"),
    codexSessions: path.join(env.CODEX_HOME || path.join(home, ".codex"), "sessions"),
    opencodeDb: path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "opencode", "opencode.db")
  };
}

export interface AgentCoverage {
  agent: SessionAgent;
  name: string;
  /** "unset" until the operator chooses. */
  watch: WatchConsent | "unset";
  /** Whether this host keeps the agent's sessions where Arcadia can find them; null while not watched (not looked). */
  supported: boolean | null;
  reason: string | null;
}

export interface DirectSessionView extends DirectSession {
  name: string;
  state: SessionState;
}

export interface DirectSessionsView {
  asOf: string;
  sessions: DirectSessionView[];
  coverage: AgentCoverage[];
  /** Plain sentences: what Arcadia can't see, and how to close each gap. */
  gaps: string[];
}

export interface SessionReport {
  agent: string;
  /** Optional: without it, the agent's latest found session in `folder` is the one. */
  sessionId?: string | null;
  folder?: string | null;
  project?: string | null;
  taskId?: string | null;
  planId?: string | null;
  purpose?: string | null;
  role?: string | null;
  phase?: string | null;
  result?: string | null;
  ended?: boolean;
}

export interface SessionLink {
  key: string;
  project: string;
  taskId?: string | null;
  planId?: string | null;
}

export function isSessionAgent(value: unknown): value is SessionAgent {
  return typeof value === "string" && (SESSION_AGENTS as readonly string[]).includes(value);
}

export function sessionKey(agent: SessionAgent, sessionId: string): string {
  return `${agent}:${sessionId}`;
}

/** Active while fresh, uncertain once quiet, ended only when the session said so. */
export function sessionState(session: Pick<DirectSession, "endedAt" | "lastEvidenceAt">, now: number): SessionState {
  if (session.endedAt) return "ended";
  const at = Date.parse(session.lastEvidenceAt);
  return Number.isFinite(at) && now - at <= SESSION_QUIET_MINUTES * 60_000 ? "active" : "uncertain";
}

// ---- Finding sessions in each agent's own store (metadata only) ----

function readHead(file: string, bytes = HEAD_BYTES): string {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const n = readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** The first JSON string value of `"name":"…"` in text, unescaped. */
function field(text: string, name: string): string | null {
  const match = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)"`).exec(text);
  if (!match) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return null;
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * Whether a person opened this session, from the agent's own markers. Claude
 * Code marks headless SDK runs (entrypoint sdk-*) and sessions another program
 * spawned (derived-from … via subprocess); Codex marks headless runs (source
 * exec) and threads a session spawned (source {subagent: …}). Those are tools'
 * runs, not sessions opened directly, and are left out.
 */
export function openedDirectly(agent: "claude" | "codex", head: string): boolean {
  if (agent === "claude") return !field(head, "entrypoint")?.startsWith("sdk-") && !/"type":"derived-from"[^\n]*"via":"subprocess"/.test(head);
  return !/"source":(?:\{|"exec")/.test(head);
}

function findClaude(dir: string, since: number): FindResult {
  if (!existsSync(dir)) return { supported: false, reason: `no Claude Code sessions folder at ${dir}`, found: [] };
  const found: FoundSession[] = [];
  for (const folder of readdirSync(dir, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const base = path.join(dir, folder.name);
    let names: string[];
    try {
      names = readdirSync(base).filter((name) => name.endsWith(".jsonl"));
    } catch {
      continue;
    }
    for (const name of names) {
      const file = path.join(base, name);
      try {
        const stat = statSync(file);
        if (!stat.isFile() || stat.mtimeMs < since) continue;
        const head = readHead(file);
        const cwd = field(head, "cwd");
        if (!cwd || !openedDirectly("claude", head)) continue;
        found.push({ agent: "claude", sessionId: name.slice(0, -".jsonl".length), folder: cwd, branch: field(head, "gitBranch"), startedAt: field(head, "timestamp"), lastEvidenceAt: iso(stat.mtimeMs) });
      } catch {
        // Removed or unreadable meanwhile: not found this time.
      }
    }
  }
  return { supported: true, found };
}

function findCodex(dir: string, since: number): FindResult {
  if (!existsSync(dir)) return { supported: false, reason: `no Codex sessions folder at ${dir}`, found: [] };
  // Day folders are YYYY/MM/DD; one day of slack covers time zones.
  const from = new Date(since - 86_400_000).toISOString().slice(0, 10).replaceAll("-", "/");
  const list = (at: string) => readdirSync(at).filter((name) => /^\d+$/.test(name)).sort();
  const found: FoundSession[] = [];
  for (const year of list(dir)) {
    for (const month of list(path.join(dir, year))) {
      for (const day of list(path.join(dir, year, month))) {
        if (`${year}/${month}/${day}` < from) continue;
        const base = path.join(dir, year, month, day);
        for (const name of readdirSync(base).filter((n) => n.endsWith(".jsonl"))) {
          const file = path.join(base, name);
          try {
            const stat = statSync(file);
            if (stat.mtimeMs < since) continue;
            const head = readHead(file);
            const cwd = field(head, "cwd");
            const id = field(head, "session_id") ?? field(head, "id") ?? /([0-9a-f-]{36})\.jsonl$/.exec(name)?.[1] ?? null;
            if (!cwd || !id || !openedDirectly("codex", head)) continue;
            found.push({ agent: "codex", sessionId: id, folder: cwd, branch: field(head, "branch"), startedAt: field(head, "timestamp"), lastEvidenceAt: iso(stat.mtimeMs) });
          } catch {
            // Removed or unreadable meanwhile.
          }
        }
      }
    }
  }
  return { supported: true, found };
}

function findOpenCode(file: string, since: number): FindResult {
  if (!existsSync(file)) return { supported: false, reason: `no OpenCode session database at ${file}`, found: [] };
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    // Only these columns: never titles, messages or parts. Child sessions are a session's own subagents.
    const rows = db.prepare("select id, directory, time_created, time_updated from session where parent_id is null and time_archived is null and time_updated >= ?").all(since) as { id: string; directory: string; time_created: number; time_updated: number }[];
    return { supported: true, found: rows.map((row) => ({ agent: "opencode" as const, sessionId: row.id, folder: row.directory, branch: null, startedAt: iso(row.time_created), lastEvidenceAt: iso(row.time_updated) })) };
  } catch (error) {
    return { supported: false, reason: `OpenCode's session database can't be read (${(error as Error).message})`, found: [] };
  } finally {
    db?.close();
  }
}

export function findSessions(agent: SessionAgent, paths: FindPaths, since: number): FindResult {
  if (agent === "opencode") return findOpenCode(paths.opencodeDb, since);
  try {
    return agent === "claude" ? findClaude(paths.claudeProjects, since) : findCodex(paths.codexSessions, since);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).syscall !== "scandir") throw error;
    return { supported: false, reason: "a sessions folder could not be read", found: [] };
  }
}

// ---- Projects ----

function real(folder: string): string | null {
  try {
    return realpathSync(folder);
  } catch {
    return null;
  }
}

/** One spelling per place: the deepest existing ancestor's real path, plus what lies below it (macOS /var is /private/var). */
function canon(folder: string): string {
  const rest: string[] = [];
  for (let dir = path.resolve(folder); ; dir = path.dirname(dir)) {
    const found = real(dir);
    if (found) return path.join(found, ...rest);
    if (path.dirname(dir) === dir) return path.resolve(folder);
    rest.unshift(path.basename(dir));
  }
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

/** The Project whose folder holds this one (directly, or as a worktree of its repository); the deepest wins. */
export function projectForFolder(folder: string | null, projects: Pick<LoopProject, "slug" | "repoPath">[]): string | null {
  if (!folder) return null;
  const candidates = [canon(folder), mainCheckoutOf(folder)].filter((x): x is string => !!x);
  let best: { slug: string; depth: number } | null = null;
  for (const p of projects) {
    const repo = canon(p.repoPath);
    if (candidates.some((c) => inside(c, repo)) && (!best || repo.length > best.depth)) best = { slug: p.slug, depth: repo.length };
  }
  return best?.slug ?? null;
}

// ---- The registry ----

function line(value: string | null | undefined, max: number, what: string): string | null {
  if (value == null) return null;
  const text = redactSecrets(value.replace(/\s+/g, " ").trim());
  if (!text) return null;
  if (text.length > max) throw new Error(`${what} is at most ${max} characters.`);
  return text;
}

function emptyFile(): SessionsFile {
  return { schema: SESSIONS_SCHEMA, watch: {}, sessions: [] };
}

export class DirectSessions {
  constructor(
    private readonly store: LoopStore,
    private readonly projects: () => Pick<LoopProject, "slug" | "repoPath" | "plans" | "tasks">[],
    private readonly clock: () => Date = () => new Date(),
    private readonly paths: FindPaths = defaultFindPaths()
  ) {}

  private get file(): string {
    return path.join(this.store.stateDir, "sessions.json");
  }

  read(): SessionsFile {
    if (!existsSync(this.file)) return emptyFile();
    try {
      const stored = JSON.parse(readFileSync(this.file, "utf8")) as Partial<SessionsFile>;
      return { schema: SESSIONS_SCHEMA, watch: { ...(stored.watch ?? {}) }, sessions: Array.isArray(stored.sessions) ? stored.sessions : [] };
    } catch {
      // Unreadable: start again; sessions are found anew, and reports and links can be repeated.
      return emptyFile();
    }
  }

  private update<T>(change: (file: SessionsFile) => T): T {
    return withFileLock(this.file, () => {
      const file = this.read();
      const out = change(file);
      writeJsonAtomic(this.file, file, 0o600);
      return out;
    });
  }

  /** The operator's consent for one agent. Off forgets every session of that agent. */
  watch(agent: string, on: boolean): AgentCoverage {
    if (!isSessionAgent(agent)) throw new Error(`Unknown coding agent "${agent}": use ${SESSION_AGENTS.join(", ")}.`);
    this.update((file) => {
      file.watch[agent] = on ? "on" : "off";
      if (!on) file.sessions = file.sessions.filter((s) => s.agent !== agent);
    });
    return this.view().coverage.find((c) => c.agent === agent)!;
  }

  private lastLook: { at: number; watch: string } | null = null;

  /**
   * Looks for watched agents' sessions, records what changed and returns the
   * view. Safe to repeat: one record per session. With maxAgeMs, a look this
   * recent (and with the same consent) is reused instead, so a polling app
   * doesn't walk the agents' folders on every read.
   */
  refresh(opts: { maxAgeMs?: number } = {}): DirectSessionsView {
    const now = this.clock().getTime();
    const consent = JSON.stringify(this.read().watch);
    if (opts.maxAgeMs && this.lastLook && this.lastLook.watch === consent && Date.now() - this.lastLook.at < opts.maxAgeMs) return this.view(this.lastSupport);
    this.lastLook = { at: Date.now(), watch: consent };
    const since = now - SESSION_WINDOW_HOURS * 3_600_000;
    const projects = this.projects();
    const support = new Map<SessionAgent, FindResult>();
    const watch = this.read().watch;
    for (const agent of SESSION_AGENTS) if (watch[agent] === "on") support.set(agent, findSessions(agent, this.paths, since));
    const own = canon(this.store.stateDir);
    this.update((file) => {
      const byKey = new Map(file.sessions.map((s) => [s.key, s]));
      for (const [agent, result] of support) {
        // Consent may have changed while looking.
        if (file.watch[agent] !== "on") continue;
        for (const f of result.found) {
          // The loop's own workers are tasks already, shown with their task.
          if (inside(canon(f.folder), own)) continue;
          mergeFound(byKey, f, projects);
        }
      }
      const keep = now - SESSION_KEEP_DAYS * 86_400_000;
      file.sessions = [...byKey.values()].filter((s) => Date.parse(s.lastEvidenceAt) >= keep);
    });
    this.lastSupport = support;
    return this.view(support);
  }

  /** What the last look found each agent able to show. */
  lastSupport = new Map<SessionAgent, FindResult>();

  /** A session's own report of what it is doing. Refused when the operator turned its agent off. */
  report(input: SessionReport): DirectSession {
    const { agent } = input;
    if (!isSessionAgent(agent)) throw new Error(`Unknown coding agent "${agent}": use ${SESSION_AGENTS.join(", ")}.`);
    if (this.read().watch[agent] === "off") throw new Error(`Nothing was recorded: the operator turned off session tracking for ${SESSION_AGENT_NAMES[agent]}.`);
    const fields = {
      purpose: line(input.purpose, TEXT_MAX.purpose, "purpose"),
      role: line(input.role, TEXT_MAX.role, "role"),
      phase: line(input.phase, TEXT_MAX.phase, "phase"),
      result: line(input.result, TEXT_MAX.result, "result")
    };
    const folder = input.folder ? path.resolve(input.folder) : null;
    let sessionId = input.sessionId?.trim() || null;
    if (!sessionId) {
      if (!folder) throw new Error("Pass --session <id>, or report from the session's own folder.");
      if (this.read().watch[agent] === "on") this.refresh();
      const latest = this.read().sessions
        .filter((s) => s.agent === agent && s.folder && canon(s.folder) === canon(folder))
        .sort((a, b) => b.lastEvidenceAt.localeCompare(a.lastEvidenceAt))[0];
      if (!latest) throw new Error(`No ${SESSION_AGENT_NAMES[agent]} session was found in ${folder}; pass --session <id>.`);
      sessionId = latest.sessionId;
    }
    if (sessionId.length > 200) throw new Error("session is at most 200 characters.");
    const projects = this.projects();
    // A task or plan without a Project names one in the session's own Project.
    const slug = input.project ?? (input.taskId || input.planId ? projectForFolder(folder, projects) : null);
    if (!slug && (input.taskId || input.planId)) throw new Error("Nothing was recorded: name the Project with --project, as this folder is in none.");
    const work = slug ? this.checkWork(slug, input.taskId ?? null, input.planId ?? null) : null;
    const at = this.clock().toISOString();
    return this.update((file) => {
      const key = sessionKey(agent, sessionId);
      let s = file.sessions.find((x) => x.key === key);
      if (!s) {
        s = blank(agent, sessionId, "reported", at);
        file.sessions.push(s);
      }
      if (folder) s.folder = folder;
      // The operator's own link stands over what a session says about itself.
      if (s.linkedBy === "operator") {
        // Kept as linked.
      } else if (work) Object.assign(s, work, { linkedBy: "session" });
      else if (!s.linkedBy) s.project = projectForFolder(s.folder, projects);
      for (const [name, value] of Object.entries(fields) as [keyof typeof fields, string | null][]) if (value !== null) s[name] = value;
      s.lastEvidenceAt = at;
      s.lastEvidence = fields.phase ? `Reported: ${fields.phase}` : "Reported";
      s.endedAt = input.ended ? at : null;
      return { ...s };
    });
  }

  /** The operator ties a session to a Project and, optionally, its work. Grants the session nothing. */
  link(input: SessionLink): DirectSession {
    const [agent, ...rest] = input.key.split(":");
    const sessionId = rest.join(":");
    if (!isSessionAgent(agent) || !sessionId || sessionId.length > 200) throw new Error(`Not a session key: "${input.key}". Use <agent>:<session id>.`);
    const work = this.checkWork(input.project, input.taskId ?? null, input.planId ?? null);
    const at = this.clock().toISOString();
    return this.update((file) => {
      let s = file.sessions.find((x) => x.key === input.key);
      if (!s) {
        s = blank(agent, sessionId, "linked", at);
        s.lastEvidence = "Linked by you";
        file.sessions.push(s);
      }
      Object.assign(s, work, { linkedBy: "operator" });
      return { ...s };
    });
  }

  private checkWork(slug: string, taskId: string | null, planId: string | null): Pick<DirectSession, "project" | "taskId" | "planId"> {
    const project = this.projects().find((p) => p.slug === slug);
    if (!project) throw new Error(`No Project "${slug}".`);
    const task = taskId ? project.tasks.find((t) => t.id === taskId) : null;
    if (taskId && !task) throw new Error(`No task ${taskId} in ${slug}.`);
    if (planId && !project.plans.some((p) => p.id === planId)) throw new Error(`No plan ${planId} in ${slug}.`);
    return { project: slug, taskId, planId: planId ?? task?.planId ?? null };
  }

  /** What is recorded, shown for the last day (or as many hours as asked, within the days kept), with the coverage gaps. Reads only; looks for nothing. */
  view(support: Map<SessionAgent, FindResult> = new Map(), hours = SESSION_WINDOW_HOURS): DirectSessionsView {
    const now = this.clock().getTime();
    const file = this.read();
    const shown = file.sessions
      .filter((s) => now - Date.parse(s.lastEvidenceAt) <= hours * 3_600_000)
      .map((s): DirectSessionView => ({ ...s, name: SESSION_AGENT_NAMES[s.agent], state: sessionState(s, now) }))
      .sort((a, b) => b.lastEvidenceAt.localeCompare(a.lastEvidenceAt));
    const coverage = SESSION_AGENTS.map((agent): AgentCoverage => {
      const result = support.get(agent);
      return {
        agent,
        name: SESSION_AGENT_NAMES[agent],
        watch: file.watch[agent] ?? "unset",
        supported: result ? result.supported : null,
        reason: result && !result.supported ? result.reason : null
      };
    });
    return { asOf: new Date(now).toISOString(), sessions: shown, coverage, gaps: coverageGaps(coverage, shown) };
  }
}

function blank(agent: SessionAgent, sessionId: string, registeredBy: DirectSession["registeredBy"], at: string): DirectSession {
  return {
    key: sessionKey(agent, sessionId), agent, sessionId, registeredBy, folder: null, branch: null, project: null, taskId: null, planId: null, linkedBy: null,
    purpose: null, role: null, phase: null, result: null, startedAt: null, lastEvidenceAt: at, lastEvidence: "Reported", endedAt: null
  };
}

function mergeFound(byKey: Map<string, DirectSession>, f: FoundSession, projects: Pick<LoopProject, "slug" | "repoPath">[]): void {
  const key = sessionKey(f.agent, f.sessionId);
  const s = byKey.get(key) ?? blank(f.agent, f.sessionId, "found", f.lastEvidenceAt);
  if (!byKey.has(key)) {
    s.lastEvidence = "Session file changed";
    byKey.set(key, s);
  }
  s.folder = f.folder;
  s.branch = f.branch ?? s.branch;
  s.startedAt = s.startedAt && f.startedAt ? (s.startedAt < f.startedAt ? s.startedAt : f.startedAt) : (s.startedAt ?? f.startedAt);
  if (!s.linkedBy) s.project = projectForFolder(f.folder, projects);
  if (f.lastEvidenceAt > s.lastEvidenceAt) {
    // Agents flush the final reply after reporting --ended. Only a later
    // write beyond the quiet period implies a resume. Reports act immediately.
    if (s.endedAt && Date.parse(f.lastEvidenceAt) - Date.parse(s.endedAt) <= SESSION_QUIET_MINUTES * 60_000) return;
    s.lastEvidenceAt = f.lastEvidenceAt;
    s.lastEvidence = "Session file changed";
    s.endedAt = null;
  }
}

export function coverageGaps(coverage: AgentCoverage[], sessions: DirectSession[]): string[] {
  const gaps: string[] = [];
  for (const c of coverage) {
    if (c.watch === "unset") gaps.push(`${c.name} sessions aren't watched yet: turn watching on to find them.`);
    else if (c.watch === "off") gaps.push(`${c.name} sessions aren't watched: you turned it off.`);
    else if (c.supported === false) gaps.push(`${c.name} sessions can't be found on this host (${c.reason}). A session can report itself, or you can link it.`);
  }
  const live = sessions.filter((s) => !s.endedAt);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const outside = live.filter((s) => !s.project).length;
  if (outside) gaps.push(`${plural(outside, "session is", "sessions are")} outside any Project: link ${outside === 1 ? "it" : "them"} to show where ${outside === 1 ? "it belongs" : "they belong"}.`);
  const unlinked = live.filter((s) => s.project && !s.taskId && !s.planId).length;
  if (unlinked) gaps.push(`${plural(unlinked, "session isn't", "sessions aren't")} linked to work.`);
  const silent = live.filter((s) => !s.purpose).length;
  if (silent) gaps.push(`${plural(silent, "session hasn't said what it's", "sessions haven't said what they're")} for; Arcadia never reads that from a transcript.`);
  return gaps;
}
