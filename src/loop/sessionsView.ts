/**
 * Every agent session Arcadia knows of in the last week, from its own records:
 * workers, code reviews, each Project's conversation, and the sessions the
 * operator lets it watch (directSessions.ts). Behind the Sessions screen.
 *
 * It reads thousands of files on a long-lived host, so the app runs it on a
 * thread of its own (apps/web/server/sessionReads.ts). From the agents' own
 * logs it takes token counts and times, never words. It writes the
 * counts of sessions that have ended, so a restart need not count them again,
 * and what a look for watched sessions finds (sessions.json).
 * What was never recorded stays absent; nothing is guessed or drawn as zero.
 */
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { readContextWatch } from "./contextWatch.js";
import { DirectSessions, SESSION_AGENTS, defaultFindPaths } from "./directSessions.js";
import { claudeConfigDir, subagentFiles } from "./harness/claudeTranscript.js";
import { CODEX_ARCHIVE_LIMIT, readCompressedRolloutTail } from "./harness/compressedRollout.js";
import { claudeTranscriptSplit, codexEventSplit, codexRolloutSplit, readText, type TokenSplit } from "./harness/usage.js";
import { allowsRequest } from "./permit.js";
import { readLedger, type FlowLedger } from "./prFlow.js";
import type { Situation } from "./recovery.js";
import { readReleaseRecord } from "./releases.js";
import { claudeFirstRequest, codexFirstRequest } from "./startupTelemetry.js";
import { readConversationHandoffs, type ConversationHandoff, type ConversationHandoffWhy } from "./sessionHandoffs.js";
import { LoopStore, writeJsonAtomic } from "./store.js";
import type { DecisionCard, LoopPlan, LoopProject, LoopTask, TaskAttempt } from "./types.js";

export type SessionsHours = 24 | 168;
export type SessionKind = "worker" | "review" | "conversation" | "direct";
/** "settled": it stopped short, and the task has since been finished or set aside. "waiting": it stopped at a question for the operator. "open": nobody ended it, and nothing shows it working. */
export type SessionRowState = "working" | "waiting" | "failed" | "changes" | "settled" | "open" | "done";
export type HandoffWhy = ConversationHandoffWhy | Situation | "usage" | "resumed" | "answered" | "retry";

export interface SessionRow {
  id: string;
  kind: SessionKind;
  project: string;
  title: string;
  persona?: string;
  /** The coding agent's name; absent when the record doesn't say. */
  agent?: string;
  startedAt: string;
  /** For an open session, when it last did something; null while it works. */
  endedAt: string | null;
  state: SessionRowState;
  taskId?: string;
  /** "owner/repo#12". */
  pr?: string;
  /** What this session shares with others: one pull request or one plan. */
  work?: { key: string; title: string };
  verdict?: "pass" | "blocking" | "failed";
  summary?: string;
  tokens?: TokenSplit;
  /**
   * A working worker's size, from its agent's own record (contextWatch.ts):
   * how full its window is and where it is told to save its place, or that the
   * size can't be read and why. Absent before the first look.
   */
  size?: { state: "measured"; tokens: number; window: number; line: number } | { state: "full"; reason: string } | { state: "unknown"; reason: string };
  /** The session this one took over from. */
  from?: string;
}

/** Work with no agent on it that nothing will pick up without a push. */
export interface StuckWork {
  key: string;
  project: string;
  title: string;
  since: string;
  why: string;
  taskId?: string;
  pr?: string;
}

export interface SessionHandoff {
  key: string;
  at: string;
  project: string;
  title: string;
  why: HandoffWhy;
  from: string;
  /** null when no new session started. */
  to: string | null;
  /** Each side's coding agent, when known. */
  agents: [string | null, string | null];
  /** False when the same session carried on. */
  fresh: boolean;
  taskId?: string;
  /**
   * "worked": the new session took the work over (at the context line, it confirmed the saved record).
   * "failed": Arcadia stopped the handoff, or the new session never confirmed and nothing tried again.
   * "pending": the new session hasn't confirmed yet.
   */
  outcome: "worked" | "failed" | "pending";
  /** A try that didn't take came before this one (a context handoff gets one retry). */
  retried: boolean;
  /**
   * Tokens, when the agents' own logs show them. `save`: what the old session used from Arcadia's
   * note to save its place until it ended; only a context handoff of a worker has a save step.
   * `restart`: every input token of the new session's first request (its brief and any saved record).
   */
  tokens?: { save?: number; restart?: number };
  /** True only where the old session was asked to save its place first. */
  saveStep: boolean;
}

/** A review under way; only the app that runs it knows. */
export interface RunningReview { repo: string; number: number; headSha: string; startedAt: string }

export interface SessionsView {
  asOf: string;
  hours: SessionsHours;
  projects: { slug: string; title: string }[];
  /** Projects whose releases are recognized; for the rest the number is unknown, not zero. */
  tracked: string[];
  /** Newest first. */
  sessions: SessionRow[];
  stuck: StuckWork[];
  handoffs: SessionHandoff[];
  releases: { project: string; product: string; at: string; link: string | null }[];
  /** Pull requests whose last review passed and that the pull request sweep has since found closed. */
  finishedPrs: { pr: string; project: string; title: string; at: string }[];
  finishedTasks: { project: string; taskId: string; title: string; at: string }[];
  /** Permission questions workers asked, and who closed each. */
  permits: { project: string; at: string; by: "operator" | "arcadia" | null; allowed: boolean; what: string | null }[];
  /** Sessions whose tokens are still to be counted. */
  counting: number;
  /** Plain sentences: what this can't see. */
  gaps: string[];
}

const HOUR = 3_600_000;
const WEEK = 168 * HOUR;
/** A run read again long after it stopped was given that later time as its end; its log knows better. */
const REREAD_MS = HOUR;
/** Work that waits less than this is only between two steps. */
const STUCK_AFTER_MS = HOUR / 2;
/** A conversation whose log was written this lately is being answered. */
const ANSWERING_MS = 90_000;
/** Enough of a log's end to hold its last time; if it doesn't, the whole log is read. */
const TAIL_BYTES = 262_144;
const stampsIn = (text: string): string[] => [...text.matchAll(/"timestamp":"(\d{4}-\d\d-\d\dT[\d:.]+Z)"/g)].map((m) => m[1]);

function tailOf(file: string, size: number): string {
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(Math.min(size, TAIL_BYTES));
    return bytes.toString("utf8", 0, readSync(fd, bytes, 0, bytes.length, size - bytes.length));
  } finally {
    closeSync(fd);
  }
}

/** Counting stops here and goes on at the next read, so the first read of a busy week still answers. */
const COUNT_BUDGET_MS = 3_000;
const RUNNING_COUNT_MS = 60_000;
const INDEX_MS = 60_000;
/** An agent may finish writing its log a little after it ended. */
const LATE_MS = 60_000;

/** Where a worker's own log is. */
interface WorkerLog { run: string | null; session: string | null; until: number }
/**
 * Where a handoff's tokens are read: the old session's save (from Arcadia's note to its end) and the
 * new session's first request. `ended`: both sides are over, so the numbers can't change.
 */
interface HandoffLogs { save?: { agent: string; session: string; since: number; until: number }; restart?: { session: string; since: number }; ended: boolean }
interface Receipt { repo: string; number: number; headSha: string; verdict: "pass" | "blocking" | "failed"; findings?: unknown[]; sessionId: string | null; startedAt: string; endedAt: string; reason?: string }

const prKey = (url: string): string | null => {
  const m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url);
  return m ? `${m[1]}#${m[2]}` : null;
};
const prWords = (key: string) => `Pull request #${key.split("#")[1]}`;
const clip = (text: string | null | undefined, max = 220): string | undefined => {
  const t = text?.trim();
  return !t ? undefined : t.length <= max ? t : `${t.slice(0, max).replace(/\s\S*$/, "")}…`;
};
const AGENT_NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };

export interface SessionsReaderOptions {
  stateDir: string;
  /** Where the app keeps its own records; `<stateDir>/web` unless given. */
  webDir?: string;
  env?: NodeJS.ProcessEnv;
  clock?: () => Date;
  budgetMs?: number;
  /** Writes nothing: no token cache, no new look for watched sessions (a report's read, weekOfUse.ts). */
  readOnly?: boolean;
}

export class SessionsReader {
  private readonly stateDir: string;
  private readonly webDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly clock: () => Date;
  private readonly budgetMs: number;
  private readonly readOnly: boolean;
  private readonly store: LoopStore;
  private readonly direct: DirectSessions;
  private known: LoopProject[] = [];
  /** An ended session's tokens; null when its log has none. */
  private counted: Map<string, TokenSplit | null>;
  private readonly running = new Map<string, { at: number; tokens: TokenSplit | null }>();
  private readonly runFacts = new Map<string, { harness: string | null; stopped: number | null }>();
  /** A handoff's tokens once they can no longer change. */
  private readonly handoffCounts = new Map<string, { save?: number; restart?: number }>();
  private readonly times = new Map<string, { size: number; first: string | null; last: string | null }>();
  private index: { at: number; files: Map<string, string> } | null = null;

  constructor(opts: SessionsReaderOptions) {
    this.stateDir = opts.stateDir;
    this.webDir = opts.webDir ?? path.join(opts.stateDir, "web");
    this.env = opts.env ?? process.env;
    this.clock = opts.clock ?? (() => new Date());
    this.budgetMs = opts.budgetMs ?? COUNT_BUDGET_MS;
    this.readOnly = opts.readOnly ?? false;
    this.store = new LoopStore(opts.stateDir);
    this.direct = new DirectSessions(this.store, () => this.known, this.clock, defaultFindPaths(this.env));
    this.counted = this.readCounted();
  }

  read(hours: SessionsHours, reviewing: RunningReview[] = []): SessionsView {
    const now = this.clock().getTime();
    const weekAgo = now - WEEK;
    const from = now - hours * HOUR;
    const gaps: string[] = [];
    const projects: LoopProject[] = [];
    for (const slug of this.store.listProjectSlugs()) {
      try {
        const project = this.store.readProject(slug);
        if (project) projects.push(project);
      } catch {
        gaps.push(`The record of ${slug} can't be read, so its sessions are missing.`);
      }
    }
    const cards = this.store.readCards().cards;
    const flow = readLedger(this.stateDir);
    const receipts = this.receipts(weekAgo);
    const names = prNames(projects, flow);
    const rows: SessionRow[] = [];
    const handoffs: SessionHandoff[] = [];
    const measure = new Map<string, HandoffLogs>();
    const stuck: StuckWork[] = [];
    const logs = new Map<string, WorkerLog>();

    for (const project of projects) {
      const plans = new Map(project.plans.map((plan) => [plan.id, plan]));
      for (const task of project.tasks) {
        for (const [i, a] of task.attempts.entries()) {
          // A session picked up again within a minute: what follows is the next attempt's.
          const next = task.attempts.slice(i + 1).find((b) => a.sessionId && b.sessionId === a.sessionId);
          logs.set(`worker:${a.id}`, { run: a.workerId, session: a.sessionId ?? null, until: next ? Date.parse(next.startedAt) - 1_001 : Infinity });
        }
        this.taskRows({ project, plan: plans.get(task.planId) ?? null, task, cards, names, weekAgo, now }, rows, handoffs, stuck, measure);
      }
    }
    for (const r of receipts) rows.push(reviewRow(r, names));
    for (const r of reviewing) {
      const pr = `${r.repo}#${r.number}`;
      if (receipts.some((done) => done.repo === r.repo && done.number === r.number && done.headSha === r.headSha && done.endedAt >= r.startedAt)) continue;
      rows.push({ id: `review:${pr}@${r.headSha}`, kind: "review", project: names.project(pr), title: names.title(pr), persona: "sage", startedAt: r.startedAt, endedAt: null, state: "working", pr, work: { key: `pr:${pr}`, title: names.title(pr) } });
    }
    const passed = readConversationHandoffs(this.webDir).filter((h) => Date.parse(h.at) >= weekAgo);
    const conversations = this.conversations(projects, passed, from);
    rows.push(...conversations.rows);
    if (conversations.untimed) gaps.push(`${conversations.untimed} ${conversations.untimed === 1 ? "conversation has" : "conversations have"} no log here, so ${conversations.untimed === 1 ? "it is" : "they are"} not listed.`);
    for (const h of passed) {
      const project = projects.find((p) => p.slug === h.project);
      if (!project) continue;
      const to = rows.find((row) => row.id === `conversation:${h.to.session}`);
      if (to) to.from = `conversation:${h.from.session}`;
      // Noted only once the new session has answered, so each one worked. A conversation saves nothing first: the new session reads the topic's record.
      const key = `conversation:${h.to.session}:${h.at}`;
      handoffs.push({ key, at: h.at, project: h.project, title: `Conversation in ${project.title}`, why: h.why, from: `conversation:${h.from.session}`, to: `conversation:${h.to.session}`, agents: [h.from.agent, h.to.agent], fresh: true, outcome: "worked", retried: false, saveStep: false });
      measure.set(key, { restart: { session: h.to.session, since: 0 }, ended: true });
    }
    const known = new Set([...[...logs.values()].flatMap((log) => log.session ?? []), ...rows.map((row) => row.id.slice(row.id.indexOf(":") + 1))]);
    this.known = projects;
    // Looks again only for agents the operator lets Arcadia watch, as Activity does.
    const watched = this.direct.read().watch;
    if (!this.readOnly && SESSION_AGENTS.some((agent) => watched[agent] === "on")) {
      try {
        this.direct.refresh({ maxAgeMs: 15_000 });
      } catch {
        gaps.push("Watched sessions couldn't be looked for just now, so newer ones may be missing.");
      }
    }
    const direct = this.direct.view(this.direct.lastSupport, hours);
    for (const s of direct.sessions) {
      if (known.has(s.sessionId)) continue;
      const project = projects.find((p) => p.slug === s.project);
      rows.push({
        id: `direct:${s.sessionId}`, kind: "direct", project: project?.slug ?? "", title: s.purpose ?? (project ? `Opened by hand in ${project.title}` : "Opened by hand"), agent: s.name,
        startedAt: s.startedAt ?? s.lastEvidenceAt, endedAt: s.state === "active" ? null : s.endedAt ?? s.lastEvidenceAt,
        state: s.state === "active" ? "working" : s.state === "ended" ? "done" : "open", ...(s.taskId ? { taskId: s.taskId } : {}), ...(clip(s.result) ? { summary: clip(s.result) } : {})
      });
    }
    gaps.push(...direct.gaps);

    const busy = new Set(rows.filter((row) => row.state === "working" && row.pr).map((row) => row.pr));
    for (const [key, entry] of Object.entries(flow.prs)) {
      if (entry.stage !== "needs-fix" || busy.has(key) || now - Date.parse(entry.since) < STUCK_AFTER_MS || stuck.some((s) => s.pr === key)) continue;
      stuck.push({ key: `pr:${key}`, project: names.project(key), title: names.title(key), since: entry.since, why: "It needs a fix before it can merge, and no agent is on it.", pr: key });
    }

    const shown = rows.filter((row) => row.state === "working" || row.state === "waiting" || Date.parse(row.endedAt ?? row.startedAt) >= from)
      .sort((a, b) => Date.parse(b.endedAt ?? "9999-01-01") - Date.parse(a.endedAt ?? "9999-01-01") || b.startedAt.localeCompare(a.startedAt));
    const inTime = handoffs.filter((h) => Date.parse(h.at) >= from);
    const counting = this.count(shown, rows, logs, from, now) + this.handoffTokens(inTime, measure);
    const last = new Map<string, Receipt>();
    for (const r of receipts) last.set(`${r.repo}#${r.number}`, r);
    return {
      asOf: new Date(now).toISOString(),
      hours,
      projects: projects.map(({ slug, title }) => ({ slug, title })),
      tracked: projects.filter((p) => p.settings.releases).map((p) => p.slug),
      sessions: shown,
      stuck: stuck.sort((a, b) => b.since.localeCompare(a.since)),
      handoffs: inTime.sort((a, b) => b.at.localeCompare(a.at)),
      releases: readReleaseRecord(this.stateDir)
        .flatMap((r) => (r.kind === "release" && r.firstUsableAt && Date.parse(r.firstUsableAt) >= from ? [{ project: r.project, product: r.product, at: r.firstUsableAt, link: r.link ?? null }] : []))
        .sort((a, b) => b.at.localeCompare(a.at)),
      finishedPrs: [...last].filter(([key, r]) => r.verdict === "pass" && !flow.prs[key] && !!flow.sweptAt && flow.sweptAt > r.endedAt && names.project(key) !== "" && Date.parse(r.endedAt) >= from)
        .map(([key, r]) => ({ pr: key, project: names.project(key), title: names.title(key), at: r.endedAt })).sort((a, b) => b.at.localeCompare(a.at)),
      finishedTasks: projects.flatMap((p) => p.tasks.flatMap((t) => (t.status === "done" && t.mergedAt && Date.parse(t.mergedAt) >= from && !fixedPr(t) ? [{ project: p.slug, taskId: t.id, title: t.title, at: t.mergedAt }] : [])))
        .sort((a, b) => b.at.localeCompare(a.at)),
      permits: cards.filter((c) => c.questionKey.startsWith("permit:") && Date.parse(c.createdAt) >= from).map((c) => ({
        project: c.project, at: c.createdAt, by: c.answer?.by ?? null, allowed: !!c.answer && allowsRequest(c.answer.optionId),
        what: /wants to (?:use|run) (?:a shell command \()?([\w.-]+)/.exec(c.title)?.[1] ?? null
      })),
      counting,
      gaps
    };
  }

  private taskRows(ctx: { project: LoopProject; plan: LoopPlan | null; task: LoopTask; cards: DecisionCard[]; names: PrNames; weekAgo: number; now: number }, rows: SessionRow[], handoffs: SessionHandoff[], stuck: StuckWork[], measure: Map<string, HandoffLogs>): void {
    const { project, plan, task, names, weekAgo, now } = ctx;
    const attempts = task.attempts;
    const newest = attempts.at(-1);
    if (!newest || (newest.endedAt && Date.parse(newest.endedAt) < weekAgo && (task.status === "done" || task.status === "skipped"))) return;
    const open = task.status !== "done" && task.status !== "skipped" && !task.withdrawn;
    const fixed = fixedPr(task);
    const askedOperator = ctx.cards.some((c) => c.project === project.slug && c.taskId === task.id && !c.answer && (c.options.length > 0 || c.kind === "fix-it"));
    for (const [i, a] of attempts.entries()) {
      const facts = this.run(a);
      const stopped = this.endOf(a, facts, attempts.slice(i + 1).some((b) => !!a.sessionId && b.sessionId === a.sessionId));
      const isLast = i === attempts.length - 1;
      const state: SessionRowState = !stopped ? "working"
        : a.outcome === "done" ? "done"
        : !open || attempts.slice(i + 1).some((b) => b.outcome === "done") ? "settled"
        : isLast && askedOperator ? "waiting"
        : "failed";
      const id = `worker:${a.id}`;
      const earlier = attempts.slice(0, i);
      const before = earlier.find((b) => b.id === a.contextFrom) ?? earlier.filter((b) => b.workerId !== null).at(-1);
      const pr = fixed ?? a.links.map(prKey).find((key) => key !== null) ?? undefined;
      // A ready task isn't stuck: the loop starts it in its turn.
      if (isLast && (task.status === "failed" || task.status === "needs-you") && !task.withdrawn && state === "failed" && !task.onHold && !a.recovering && now - Date.parse(stopped!) >= STUCK_AFTER_MS) {
        stuck.push({ key: id, project: project.slug, title: task.title, since: stopped!, why: clip(a.summary, 160) ?? "It stopped and left no word on why.", taskId: task.id, ...(pr ? { pr } : {}) });
      }
      // No worker ran: a release the loop drove itself, a start that never happened, or work finished another way.
      if (a.workerId === null || (stopped && Date.parse(stopped) < weekAgo)) continue;
      const shared = pr ? { key: `pr:${pr}`, title: names.title(pr) } : plan && plan.source?.kind !== "board" && plan.source?.kind !== "pr-flow" ? { key: `plan:${project.slug}/${plan.id}`, title: plan.title } : null;
      const agent = AGENT_NAMES[facts.harness ?? ""] ?? facts.harness ?? undefined;
      const summary = clip(a.summary);
      const size = !stopped ? this.sizeOf(a.workerId) : null;
      rows.push({
        id, kind: "worker", project: project.slug, title: task.title, persona: a.persona, startedAt: a.startedAt, endedAt: stopped, state, taskId: task.id, ...(size ? { size } : {}),
        ...(agent ? { agent } : {}), ...(pr ? { pr } : {}), ...(shared ? { work: shared } : {}), ...(summary ? { summary } : {}), ...(before ? { from: `worker:${before.id}` } : {})
      });
      // A context handoff is shown once, with all its tries, below.
      if (!before || before.outcome === "done" || a.contextFrom) continue;
      const beforeAgent = this.run(before).harness;
      // The new session started, so the work passed to it; there was no save step to spend tokens on.
      handoffs.push({
        key: id, at: a.startedAt, project: project.slug, title: task.title, why: handoffWhy(before, a, attempts[i - 1] === before), from: `worker:${before.id}`, to: id,
        agents: [AGENT_NAMES[beforeAgent ?? ""] ?? beforeAgent, agent ?? null], fresh: !a.resumedFrom, taskId: task.id, outcome: "worked", retried: false, saveStep: false
      });
      measure.set(id, { ...(a.sessionId ? { restart: { session: a.sessionId, since: Date.parse(a.startedAt) - 1_000 } } : {}), ended: !!stopped });
    }
    for (const source of attempts) this.contextHandoff(ctx, source, handoffs, measure);
  }

  /**
   * One handoff at the context line (tick.ts continueAtContextLine): the session told to save its place and
   * stop, and the fresh session or sessions started on its saved record. It worked once one confirmed the
   * record; it failed once Arcadia stopped it, or the work moved on without a confirmed session.
   */
  private contextHandoff(ctx: { project: LoopProject; task: LoopTask; weekAgo: number }, source: TaskAttempt, handoffs: SessionHandoff[], measure: Map<string, HandoffLogs>): void {
    const { project, task, weekAgo } = ctx;
    const attempts = task.attempts;
    const tries = attempts.filter((b) => b.contextFrom === source.id);
    // Still saving its place, or it finished before it had to hand over.
    if (!source.contextHandoff || !source.endedAt || source.workerId === null || (tries.length === 0 && source.outcome === "done")) return;
    const last = tries.at(-1);
    const at = last?.startedAt ?? source.endedAt;
    if (Date.parse(at) < weekAgo) return;
    const confirmed = tries.find((b) => b.workerId !== null && handoffReceived(path.join(this.stateDir, "runs", b.workerId)));
    const to = confirmed ?? [...tries].reverse().find((b) => b.workerId !== null);
    const end = last ?? source;
    const moved = attempts.at(-1) !== end || task.status !== "running";
    const outcome = confirmed ? "worked" : end.endedAt && (end.final || moved) ? "failed" : "pending";
    const agentOf = (a: TaskAttempt | undefined) => (a ? this.run(a).harness : null);
    const [fromAgent, toAgent] = [agentOf(source), agentOf(to)];
    const key = `context:${source.id}`;
    handoffs.push({
      key, at, project: project.slug, title: task.title, why: "context", from: `worker:${source.id}`, to: to ? `worker:${to.id}` : null,
      agents: [fromAgent ? AGENT_NAMES[fromAgent] ?? fromAgent : null, toAgent ? AGENT_NAMES[toAgent] ?? toAgent : null], fresh: true, taskId: task.id,
      outcome, retried: tries.length > 1 || ((last ?? source).contextFailures ?? 0) >= 1, saveStep: true
    });
    const told = readContextWatch(path.join(this.stateDir, "runs", source.workerId))?.sent.save;
    measure.set(key, {
      ...(told && source.sessionId && fromAgent ? { save: { agent: fromAgent, session: source.sessionId, since: Date.parse(told), until: Date.parse(source.endedAt) + LATE_MS } } : {}),
      ...(to?.sessionId ? { restart: { session: to.sessionId, since: Date.parse(to.startedAt) - 1_000 } } : {}),
      ended: outcome !== "pending" && (!to || !!to.endedAt)
    });
  }

  /** Fills in each handoff's tokens within the budget; the number left for the next read. */
  private handoffTokens(handoffs: SessionHandoff[], measure: Map<string, HandoffLogs>): number {
    const deadline = Date.now() + this.budgetMs;
    let left = 0;
    for (const h of handoffs) {
      const logs = measure.get(h.key);
      if (!logs || (!logs.save && !logs.restart)) continue;
      const cacheKey = `${h.key}|${h.to}`;
      let tokens = this.handoffCounts.get(cacheKey);
      if (!tokens) {
        if (Date.now() > deadline) {
          left += 1;
          continue;
        }
        tokens = {};
        if (logs.save) {
          const file = this.transcript(logs.save.session);
          const split = !file ? null : logs.save.agent === "codex" ? codexRolloutSplit(logText(file), logs.save.since, logs.save.until)
            : claudeTranscriptSplit([file, ...subagentFiles(logs.save.session, file).filter((f) => f.endsWith(".jsonl"))].map(readText), logs.save.since, logs.save.until);
          if (split) tokens.save = split.input + split.cached + split.output;
        }
        if (logs.restart) {
          const file = this.transcript(logs.restart.session);
          const text = file ? logText(file) : "";
          const first = claudeFirstRequest(text, logs.restart.since) ?? codexFirstRequest(text, logs.restart.since);
          if (first) tokens.restart = first.total;
        }
        // A first request, once written, never changes; a save can only be summed once its session ended.
        if (logs.ended || (tokens.restart !== undefined && !logs.save)) this.handoffCounts.set(cacheKey, tokens);
      }
      if (tokens.save !== undefined || tokens.restart !== undefined) h.tokens = tokens;
    }
    return left;
  }

  /**
   * When an attempt really ended. One read again long after it stopped was given that later time; its logs know
   * better. Claude Code writes its run log only with its last answer, so its transcript counts too, and with
   * neither the recorded end stands. A transcript a later attempt went on writing says nothing about this one.
   */
  private endOf(a: TaskAttempt, facts: { harness: string | null; stopped: number | null }, resumedLater: boolean): string | null {
    if (!a.endedAt) return null;
    const end = Date.parse(a.endedAt);
    if (facts.stopped !== null && end - facts.stopped <= REREAD_MS) return a.endedAt;
    let last = facts.stopped ?? 0;
    const transcript = a.sessionId && !resumedLater ? this.transcript(a.sessionId) : null;
    if (transcript) {
      try {
        last = Math.max(last, statSync(transcript).mtimeMs);
      } catch {
        // Gone meanwhile.
      }
    }
    return last > Date.parse(a.startedAt) && end - last > REREAD_MS ? new Date(last).toISOString() : a.endedAt;
  }

  /** The agent a run used and when its log stopped; an ended run's never change. */
  private run(a: TaskAttempt): { harness: string | null; stopped: number | null } {
    const id = a.workerId;
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return { harness: a.ranOn?.agent ?? null, stopped: null };
    const known = this.runFacts.get(id);
    if (known) return known;
    const dir = path.join(this.stateDir, "runs", id);
    let harness = a.ranOn?.agent ?? null;
    let stopped: number | null = null;
    try {
      // A run folder with no agent named is from when every worker was Claude Code (workers.ts harnessOf).
      if (!harness) harness = (JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8")) as { harness?: string }).harness ?? "claude";
    } catch {
      // Gone: the agent stays unknown.
    }
    try {
      const log = statSync(path.join(dir, "out.log"));
      // An empty log was only ever opened: it says nothing about the end.
      if (log.size > 0) stopped = log.mtimeMs;
    } catch {
      // No log: the recorded end stands.
    }
    const facts = { harness, stopped };
    if (a.endedAt) this.runFacts.set(id, facts);
    return facts;
  }

  private receipts(since: number): Receipt[] {
    return readText(path.join(this.webDir, "reviews.jsonl")).split("\n").flatMap((line) => {
      try {
        const r = JSON.parse(line) as Receipt;
        return typeof r?.repo === "string" && r.endedAt && Date.parse(r.endedAt) >= since ? [r] : [];
      } catch {
        return [];
      }
    }).sort((a, b) => a.endedAt.localeCompare(b.endedAt));
  }

  /** The sessions that hold or held a Project's conversation, by the app's own records, timed by their logs. */
  private conversations(projects: LoopProject[], passed: ConversationHandoff[], from: number): { rows: SessionRow[]; untimed: number } {
    const found = new Map<string, { project: string; agent: string; now: boolean }>();
    for (const [file, agent] of [["coordinator-sessions.json", "claude"], ["coordinator-sessions.agent-sdk.json", "claude"], ["coordinator-sessions.codex.json", "codex"]] as const) {
      let held: Record<string, unknown>;
      try {
        held = JSON.parse(readFileSync(path.join(this.webDir, file), "utf8")) as Record<string, unknown>;
      } catch {
        continue;
      }
      // Keyed <slug>|<thread> since each topic has its own session; older files are keyed by the Project alone.
      for (const [key, value] of Object.entries(held)) {
        const session = typeof value === "string" ? value : (value as { session?: unknown } | null)?.session;
        const project = key.includes("|") ? key.slice(0, key.indexOf("|")) : key;
        if (typeof session === "string") found.set(session, { project, agent: AGENT_NAMES[agent], now: true });
      }
    }
    for (const h of passed) for (const side of [h.from, h.to]) if (!found.has(side.session)) found.set(side.session, { project: h.project, agent: side.agent, now: false });
    const rows: SessionRow[] = [];
    let untimed = 0;
    for (const [session, { project: slug, agent, now }] of found) {
      const project = projects.find((p) => p.slug === slug);
      if (!project) continue;
      const times = this.logTimes(session);
      if (!times?.first || !times.last) untimed += 1;
      else if (Date.parse(times.last) >= from) {
        const answering = now && this.clock().getTime() - Date.parse(times.last) < ANSWERING_MS;
        rows.push({ id: `conversation:${session}`, kind: "conversation", project: slug, title: `Conversation in ${project.title}`, agent, startedAt: times.first, endedAt: answering ? null : times.last, state: answering ? "working" : now ? "open" : "done" });
      }
    }
    return { rows, untimed };
  }

  private logTimes(session: string): { first: string | null; last: string | null } | null {
    const file = this.transcript(session);
    if (!file) return null;
    try {
      const size = statSync(file).size;
      const known = this.times.get(file);
      if (known?.size === size) return known;
      // A log only grows: once its start is known, its last time is near its end, and a long one isn't read whole every few seconds.
      const grown = known?.first && size > known.size && file.endsWith(".jsonl") ? stampsIn(tailOf(file, size)).at(-1) : undefined;
      const stamps = grown ? [known!.first!, grown] : stampsIn(logText(file));
      const times = { size, first: stamps[0] ?? null, last: stamps.at(-1) ?? null };
      this.times.set(file, times);
      return times;
    } catch {
      return null;
    }
  }

  /** Where an agent keeps a session's log. One listing serves every session: a look per session means a check in thousands of folders each time. */
  private transcript(session: string): string | null {
    const now = this.clock().getTime();
    if (!this.index || Math.abs(now - this.index.at) > INDEX_MS) {
      const files = new Map<string, string>();
      for (const folder of folders(path.join(claudeConfigDir(this.env), "projects"))) {
        for (const name of names(folder)) if (name.endsWith(".jsonl")) files.set(name.slice(0, -6), path.join(folder, name));
      }
      // <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl, later compressed; the last 60 days that have any.
      const codex = defaultFindPaths(this.env).codexSessions;
      const days = folders(codex).flatMap((y) => folders(y)).flatMap((m) => folders(m)).sort().slice(-60);
      for (const day of days) {
        for (const name of names(day)) {
          const id = /^rollout-.+-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/i.exec(name)?.[1];
          if (id) files.set(id, path.join(day, name));
        }
      }
      this.index = { at: now, files };
    }
    return this.index.files.get(session) ?? null;
  }

  /** Fills in tokens, newest first, within the budget; the number of sessions left for the next read. */
  private count(shown: SessionRow[], all: SessionRow[], logs: Map<string, WorkerLog>, from: number, now: number): number {
    const deadline = Date.now() + this.budgetMs;
    let left = 0;
    let added = false;
    for (const row of shown) {
      const live = row.endedAt === null || row.kind === "conversation" || row.kind === "direct";
      // A conversation runs for days, so only what it used in the chosen time counts.
      const key = live ? `${row.id}|${row.kind === "worker" ? "" : from > now - WEEK ? "day" : "week"}` : `${row.id}|${row.endedAt}`;
      const known = live ? this.running.get(key) : undefined;
      let tokens = live ? (known && now - known.at < RUNNING_COUNT_MS ? known.tokens : undefined) : this.counted.get(key);
      if (tokens === undefined) {
        if (Date.now() > deadline) {
          if (!known) {
            left += 1;
            continue;
          }
          tokens = known.tokens;
        } else {
          tokens = this.tokensOf(row, logs.get(row.id) ?? null, live && row.kind !== "worker" ? from : Date.parse(row.startedAt) - 1_000, live ? Infinity : Math.min(Date.parse(row.endedAt!) + LATE_MS, logs.get(row.id)?.until ?? Infinity));
          if (live) this.running.set(key, { at: now, tokens });
          // A log that isn't there yet may still come; one that ended an hour ago won't.
          else if (tokens || now - Date.parse(row.endedAt!) > HOUR) {
            this.counted.set(key, tokens);
            added = true;
          }
        }
      }
      if (tokens) row.tokens = tokens;
    }
    if (added && !this.readOnly) this.saveCounted(new Set(all.map((row) => `${row.id}|${row.endedAt}`)));
    return left;
  }

  /** The last look at a running worker's size, written by the launcher's poll; null before the first. */
  private sizeOf(workerId: string): SessionRow["size"] | null {
    if (!/^[A-Za-z0-9_-]+$/.test(workerId)) return null;
    const size = readContextWatch(path.join(this.stateDir, "runs", workerId))?.size;
    if (!size || size.kind === "pending") return null;
    if (size.kind === "measured") return { state: "measured", tokens: size.tokens, window: size.window, line: size.line };
    return { state: size.kind, reason: size.reason };
  }

  private tokensOf(row: SessionRow, worker: WorkerLog | null, since: number, until: number): TokenSplit | null {
    if (row.kind === "worker" && row.agent === AGENT_NAMES.codex) return worker?.run && /^[A-Za-z0-9_-]+$/.test(worker.run) ? codexEventSplit(readText(path.join(this.stateDir, "runs", worker.run, "out.log"))) : null;
    const session = row.kind === "worker" ? worker?.session : row.id.slice(row.id.indexOf(":") + 1);
    const file = session ? this.transcript(session) : null;
    if (!file || !session) return null;
    if (row.agent === AGENT_NAMES.codex) return codexRolloutSplit(logText(file), since, until);
    return claudeTranscriptSplit([file, ...subagentFiles(session, file).filter((f) => f.endsWith(".jsonl"))].map(readText), since, until);
  }

  private get countedFile(): string {
    return path.join(this.webDir, "session-tokens.json");
  }

  private readCounted(): Map<string, TokenSplit | null> {
    try {
      const file = JSON.parse(readFileSync(this.countedFile, "utf8")) as { v?: unknown; tokens?: Record<string, [number, number, number] | null> };
      if (file.v !== 1) return new Map();
      return new Map(Object.entries(file.tokens ?? {}).map(([key, t]) => [key, t && { input: t[0], cached: t[1], output: t[2] }]));
    } catch {
      return new Map();
    }
  }

  private saveCounted(current: Set<string>): void {
    for (const key of this.counted.keys()) if (!current.has(key)) this.counted.delete(key);
    try {
      writeJsonAtomic(this.countedFile, { v: 1, tokens: Object.fromEntries([...this.counted].map(([key, t]) => [key, t && [t.input, t.cached, t.output]])) });
    } catch {
      // Not saved: the next start counts them again.
    }
  }
}

function names(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

function folders(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? [path.join(folder, entry.name)] : []));
  } catch {
    return [];
  }
}

/** A log's text, a compressed one's too; "" when it can't be read. */
function logText(file: string): string {
  if (!file.endsWith(".zst")) return readText(file);
  try {
    return readCompressedRolloutTail(file, CODEX_ARCHIVE_LIMIT).buffer.toString("utf8");
  } catch {
    return "";
  }
}

/** The fresh session confirmed the saved record in time (scripts/loop-handoff-receipt.mjs writes the time it did). */
function handoffReceived(runDir: string): boolean {
  try {
    const record = readFileSync(path.join(runDir, "handoff-received"), "utf8");
    const time = Number(record);
    const by = (JSON.parse(readFileSync(path.join(runDir, "meta.json"), "utf8")) as { confirmBy?: unknown }).confirmBy;
    return record.endsWith("\n") && time > 0 && (typeof by !== "number" || time <= by);
  } catch {
    return false;
  }
}

/** The pull request a fix task was started for (prFlow.ts), if it is one. */
const fixedPr = (task: LoopTask): string | undefined => /^pr-flow:(.+?)@/.exec(task.sourceId ?? "")?.[1];

/** `next`: nothing was tried between the two, so the reason recorded for `after` is about `before`. */
function handoffWhy(before: TaskAttempt, after: TaskAttempt, next: boolean): HandoffWhy {
  if (after.contextFrom === before.id) return "context";
  if (after.recovery && next) return after.recovery.situation;
  if (before.usageLimited) return "usage";
  if (after.afterStall || before.stalled) return "stalled";
  if (before.outcome === "needs-you") return "answered";
  return after.resumedFrom ? "resumed" : "retry";
}

interface PrNames { title: (key: string) => string; project: (key: string) => string }

function prNames(projects: LoopProject[], flow: FlowLedger): PrNames {
  const titles = new Map<string, string>();
  const repos = new Map<string, string>();
  for (const project of projects) {
    for (const task of project.tasks) {
      const fixed = fixedPr(task);
      if (fixed) {
        repos.set(fixed.split("#")[0], project.slug);
        const named = /^Fix PR #\d+: (.+)/.exec(task.title)?.[1];
        if (named) titles.set(fixed, named);
        continue;
      }
      for (const key of task.attempts.flatMap((a) => a.links).map(prKey)) {
        if (!key) continue;
        if (!titles.has(key)) titles.set(key, task.title);
        if (!repos.has(key.split("#")[0])) repos.set(key.split("#")[0], project.slug);
      }
    }
  }
  for (const l of flow.landed ?? []) {
    titles.set(`${l.repo}#${l.number}`, l.title);
    if (l.project) repos.set(l.repo, l.project);
  }
  const bySlug = new Set(projects.map((p) => p.slug));
  return {
    title: (key) => titles.get(key) ?? prWords(key),
    project: (key) => {
      const repo = key.split("#")[0];
      const name = repo.split("/")[1] ?? "";
      return repos.get(repo) ?? (bySlug.has(name) ? name : "");
    }
  };
}

function reviewRow(r: Receipt, names: PrNames): SessionRow {
  const pr = `${r.repo}#${r.number}`;
  const found = r.findings?.length ?? 0;
  const summary = r.verdict === "failed" ? clip(r.reason) : found ? `${found} ${found === 1 ? "finding" : "findings"}` : undefined;
  return {
    id: `review:${r.sessionId ?? `${pr}@${r.headSha}@${r.startedAt}`}`, kind: "review", project: names.project(pr), title: names.title(pr), persona: "sage", ...(r.sessionId ? { agent: AGENT_NAMES.claude } : {}),
    startedAt: r.startedAt, endedAt: r.endedAt, state: r.verdict === "pass" ? "done" : r.verdict === "blocking" ? "changes" : "settled", verdict: r.verdict, pr, work: { key: `pr:${pr}`, title: names.title(pr) }, ...(summary ? { summary } : {})
  };
}
