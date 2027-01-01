/**
 * Worker startup telemetry: how much context a worker was handed, how long it
 * took from dispatch to its first model request and its first useful action,
 * and what that first request cost (docs/design/worker-startup/README.md).
 *
 * The record keeps numbers, timestamps, ids and step kinds only. Brief text,
 * tool arguments and transcript content are read to classify and measure and
 * are never copied into it: `assertNoPromptContent` is the guard. Anything the
 * agent's own record doesn't show reads "unknown", never zero.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CODEX_ARCHIVE_LIMIT, readCompressedRolloutTail } from "./harness/compressedRollout.js";
import { harnessById } from "./harness/index.js";
import { codexRolloutModel } from "./harness/usage.js";
import { inlineWorkerOutcome, parseWorkerOutcome } from "./outcome.js";
import type { LoopProject, LoopTask } from "./types.js";

/** Who started the worker (tick.ts LaunchOrigin). */
export type LaunchOrigin = "loop" | "operator" | "help";

export const UNKNOWN = "unknown" as const;
export type Unknown = typeof UNKNOWN;
export type Maybe<T> = T | Unknown;

/** Stamped by the dispatcher before it selects the brief's context, passed to the launcher. */
export interface DispatchStamp {
  /** When dispatch began, before the brief's context was selected. */
  dispatchedAt: string;
  /** How long selecting and writing the brief took, in ms. */
  contextMs: number;
  /** When the task last became ready to run (queue wait ends at dispatchedAt), or null when not known. */
  queuedSince: string | null;
  launchedBy: LaunchOrigin;
  persona: string;
  /** A short digest of the operator's request words, so workers from one request group together; never the words. */
  request: string | null;
  /** Which brief the worker was given: the current one, or the task-scoped one (briefScope.ts). */
  briefVariant: "current" | "lean";
  /** Why a worker got the current brief when selection ran (briefScope.ts BriefFallback); absent on a resume or an older record. */
  briefFallback?: string;
}

/** What the launcher records in the run's meta.json under `startup`. */
export interface LaunchStartup extends DispatchStamp {
  version: 1;
  briefBytes: number;
  launchedAt: string;
  queueWaitMs: Maybe<number>;
  revision: Maybe<string>;
  permissions: PermissionPins;
}

/** The permissions a worker ran under, pinned so a comparison pair can prove they match. */
export interface PermissionPins {
  autoMode: boolean;
  scheduled: boolean;
  allowTools: number;
  connections: number;
  /** sha256 of the above plus the sorted allowTools, first 16 hex characters. */
  fingerprint: string;
}

export function permissionPins(input: { autoMode: boolean; scheduled: boolean; allowTools: string[]; connections: number }): PermissionPins {
  const allow = [...input.allowTools].sort();
  const fingerprint = digest(JSON.stringify({ autoMode: input.autoMode, scheduled: input.scheduled, allow, connections: input.connections }));
  return { autoMode: input.autoMode, scheduled: input.scheduled, allowTools: allow.length, connections: input.connections, fingerprint };
}

export const digest = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

const time = (value: string | null | undefined): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);

/**
 * When a task last became ready to run, from its own record: the latest of its
 * creation, the end of its last attempt, the end of a hold, and each thing it
 * waited on finishing. Null when none of those is recorded.
 */
export function queuedSince(project: Pick<LoopProject, "tasks">, task: LoopTask): string | null {
  const marks = [time(task.createdAt), time(task.holdEndedAt), time(task.attempts.at(-1)?.endedAt)];
  for (const id of task.dependsOn ?? []) {
    const dep = project.tasks.find((item) => item.id === id);
    if (!dep) continue;
    const doneAttempt = [...dep.attempts].reverse().find((attempt) => attempt.outcome === "done");
    marks.push(time(dep.mergedAt ?? dep.operatorCompletedAt ?? doneAttempt?.endedAt ?? null));
  }
  const latest = Math.max(...marks.filter(Number.isFinite));
  return Number.isFinite(latest) ? new Date(latest).toISOString() : null;
}

/** The dispatcher's stamp: call `begin` before selecting context, then `end` once the brief is written. */
export function beginDispatch(now: () => Date = () => new Date()): { end(project: Pick<LoopProject, "tasks"> | null, task: LoopTask, launchedBy: LaunchOrigin, brief?: { variant: "current" | "lean"; reason?: string }): DispatchStamp } {
  const started = now();
  return {
    end(project, task, launchedBy, brief) {
      return {
        dispatchedAt: started.toISOString(),
        contextMs: Math.max(0, now().getTime() - started.getTime()),
        queuedSince: project ? queuedSince(project, task) : null,
        launchedBy,
        persona: task.persona,
        request: task.ask?.trim() ? digest(task.ask.trim()) : null,
        briefVariant: brief?.variant ?? "current",
        ...(brief?.reason ? { briefFallback: brief.reason } : {})
      };
    }
  };
}

export function launchStartup(stamp: DispatchStamp, briefBytes: number, launchedAt: Date, revision: string | null, permissions: PermissionPins): LaunchStartup {
  const since = time(stamp.queuedSince);
  const dispatched = time(stamp.dispatchedAt);
  return {
    version: 1,
    ...stamp,
    briefBytes,
    launchedAt: launchedAt.toISOString(),
    queueWaitMs: Number.isFinite(since) && Number.isFinite(dispatched) ? Math.max(0, dispatched - since) : UNKNOWN,
    revision: revision && /^[0-9a-f]{7,64}$/.test(revision) ? revision : UNKNOWN,
    permissions
  };
}

// ---------------------------------------------------------------------------
// The first model request, from the agent's own record.

export interface FirstRequest {
  /** Every input token of the first request. */
  total: number;
  /** Input the provider read fresh (Claude: input plus cache writes; Codex: input less cached). */
  uncached: number;
  /** Input reread from the provider's cache. */
  cached: number;
  at: string;
}

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** Claude Code transcript: the earliest assistant message from `sinceMs` carries the first request's input usage. */
export function claudeFirstRequest(text: string, sinceMs: number): FirstRequest | null {
  let best: FirstRequest | null = null;
  for (const line of text.split("\n")) {
    if (!line.includes('"usage"')) continue;
    let entry: { type?: unknown; timestamp?: unknown; message?: { usage?: Record<string, unknown> } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const usage = entry.message?.usage;
    if (entry.type !== "assistant" || !usage || typeof usage !== "object" || typeof entry.timestamp !== "string") continue;
    const at = Date.parse(entry.timestamp);
    if (!Number.isFinite(at) || at < sinceMs || (best && at >= Date.parse(best.at))) continue;
    const uncached = count(usage.input_tokens) + count(usage.cache_creation_input_tokens);
    const cached = count(usage.cache_read_input_tokens);
    if (uncached + cached === 0) continue;
    best = { total: uncached + cached, uncached, cached, at: new Date(at).toISOString() };
  }
  return best;
}

/** Codex rollout: the first token_count event from `sinceMs` reports the first request in last_token_usage. */
export function codexFirstRequest(text: string, sinceMs: number): FirstRequest | null {
  for (const line of text.split("\n")) {
    if (!line.includes('"token_count"')) continue;
    let entry: { type?: unknown; timestamp?: unknown; payload?: { type?: unknown; info?: { last_token_usage?: Record<string, unknown> } | null } };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const usage = entry.payload?.info?.last_token_usage;
    if (entry.type !== "event_msg" || entry.payload?.type !== "token_count" || !usage || typeof entry.timestamp !== "string") continue;
    const at = Date.parse(entry.timestamp);
    if (!Number.isFinite(at) || at < sinceMs) continue;
    const total = count(usage.input_tokens);
    if (!total) continue;
    const cached = Math.min(count(usage.cached_input_tokens), total);
    return { total, uncached: total - cached, cached, at: new Date(at).toISOString() };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Steps, and the first useful action, defined in advance.

/**
 * What one tool step was, for startup purposes:
 * - context: reading the standing instructions every worker is pointed at (AGENTS.md, skills, notes, guidance, memory);
 * - orient: generic looking around that holds nothing about the task (git status, pwd, ls with no target);
 * - evidence: reading or running something about the task itself;
 * - edit: changing a file;  test: running tests, a type check or a lint;  delegate: starting another agent;
 * - other: bookkeeping (to-do lists, tool lookups, questions).
 */
export type StepKind = "context" | "orient" | "evidence" | "edit" | "test" | "delegate" | "other";

const GUIDANCE = [
  /(^|\/)(AGENTS|CLAUDE|CONSTITUTION|PROJECT|MEMORY)\.md$/,
  /(^|\/)docs\/(notes-to-self|INDEX|README|agents-context|managed-production-readiness|operating-model)\.md$/,
  /(^|\/)docs\/strategy\/current\.md$/,
  /(^|\/)docs\/design\/(OPERATOR|UX)-VISION\.md$/,
  /(^|\/)docs\/agent-guidance\//,
  /(^|\/)\.agents\/skills\//,
  /(^|\/)\.claude\/skills\//,
  /(^|\/)\.arcadia\//,
  /(^|\/)\.claude\/projects\/[^/]+\/memory\//
];
const isGuidance = (target: string): boolean => GUIDANCE.some((pattern) => pattern.test(target.trim().replace(/^["']|["']$/g, "")));

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit", "apply_patch"]);
const DELEGATE_TOOLS = new Set(["Agent", "Task"]);
const CONTEXT_TOOLS = new Set(["Skill"]);
const OTHER_TOOLS = new Set(["TodoWrite", "ToolSearch", "AskUserQuestion", "ScheduleWakeup", "ListAgents", "update_plan"]);
const READ_VERBS = /^(cat|sed|head|tail|less|rg|grep|wc|ls|find|jq|nl)$/;
const TEST = /\b(vitest|jest|pytest|tsc|typecheck|eslint|lint|go test|cargo test|npm test|pnpm (run )?test|pnpm exec (tsc|vitest)|swift test|xcodebuild test)\b/;
const ORIENT = /^((pwd|date|whoami|ls|git log)(\s+(-\S+|--\S+))*|(uname|hostname|command -v|which|git (status|branch|rev-parse|worktree list|remote)|arcadia (work monitor|identity resolve))(\s.*)?)$/;

/** One shell command's kind (a `&&`/`;`/`|` chain counts as its strongest part). */
function commandKind(command: string): StepKind {
  if (TEST.test(command)) return "test";
  // Quoted words are patterns and scripts (rg 'a|b', sed -n '1,/x/p'), never the files read.
  const unquoted = command.replace(/'[^']*'|"[^"]*"/g, " ");
  const parts = unquoted.split(/&&|\|\||;|\||\n/).map((part) => part.trim()).filter(Boolean).filter((part) => !/^cd\s/.test(part));
  if (!parts.length) return "orient";
  let sawContext = false;
  for (const part of parts) {
    if (ORIENT.test(part)) continue;
    const words = part.split(/\s+/);
    const targets = words.slice(1).filter((word) => !word.startsWith("-") && /[/.]/.test(word) && !/^\d/.test(word));
    if (READ_VERBS.test(words[0] ?? "") && targets.length && targets.every(isGuidance)) {
      sawContext = true;
      continue;
    }
    // head/tail/wc etc. at the end of a pipe read what came before them.
    if (READ_VERBS.test(words[0] ?? "") && !targets.length && parts.indexOf(part) > 0) continue;
    return "evidence";
  }
  return sawContext ? "context" : "orient";
}

export function classifyStep(tool: string, what: string): StepKind {
  if (EDIT_TOOLS.has(tool)) return "edit";
  if (DELEGATE_TOOLS.has(tool)) return "delegate";
  if (CONTEXT_TOOLS.has(tool)) return "context";
  if (OTHER_TOOLS.has(tool)) return "other";
  if (tool === "Bash" || tool === "exec_command" || tool === "shell") return commandKind(what);
  if (tool === "Read" || tool === "Glob") return isGuidance(what) ? "context" : "evidence";
  return "evidence";
}

export type CaseKind = "build" | "investigation" | "multi-agent" | "other";

/**
 * The first useful action, fixed before any comparison runs. Each case counts
 * task-specific evidence or a substantive result; reading the standing
 * instructions, orienting and bookkeeping never count.
 */
export const USEFUL_ACTION_RUBRIC: Record<Exclude<CaseKind, "other">, { who: string; counts: StepKind[]; definition: string }> = {
  build: {
    who: "an Ellis build",
    counts: ["evidence", "edit", "test"],
    definition: "the first step that reads or runs something about the task itself (source, tests, a log, a PR), edits a file or runs a check; else a done or needs-you outcome"
  },
  investigation: {
    who: "a Mira investigation",
    counts: ["evidence", "test"],
    definition: "the first step that gathers task-specific evidence (a log, a record, a reproduction, source under suspicion); else a done or needs-you outcome"
  },
  "multi-agent": {
    who: "a request several workers took on together",
    counts: ["evidence", "edit", "test", "delegate"],
    definition: "the earliest first useful action of any worker on the request, timed from the request's first dispatch; whole-request time runs to its last worker's end"
  }
};

export function caseKindOf(persona: string | null): CaseKind {
  if (persona === "ellis") return "build";
  if (persona === "mira") return "investigation";
  return "other";
}

export interface StepSummary {
  steps: number;
  contextRetrievals: number;
  firstUseful: { kind: StepKind | "result"; at: string } | null;
}

/** Reads a run's tool log (one JSON line per step) into counts and the first useful step for `kind`. */
export function summarizeSteps(toolLog: string, kind: CaseKind, sinceMs: number): StepSummary {
  const counts = kind === "other" ? USEFUL_ACTION_RUBRIC.build.counts : USEFUL_ACTION_RUBRIC[kind].counts;
  let steps = 0;
  let contextRetrievals = 0;
  let firstUseful: StepSummary["firstUseful"] = null;
  for (const line of toolLog.split("\n")) {
    if (!line.trim()) continue;
    let entry: { at?: unknown; tool?: unknown; what?: unknown };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const at = time(typeof entry.at === "string" ? entry.at : null);
    if (!Number.isFinite(at) || at < sinceMs || typeof entry.tool !== "string") continue;
    steps += 1;
    const step = classifyStep(entry.tool, typeof entry.what === "string" ? entry.what : "");
    if (step === "context") contextRetrievals += 1;
    if (!firstUseful && counts.includes(step)) firstUseful = { kind: step, at: new Date(at).toISOString() };
  }
  return { steps, contextRetrievals, firstUseful };
}

// ---------------------------------------------------------------------------
// One run's record, from its saved run folder.

export interface StartupRecord {
  worker: string;
  project: string | null;
  task: string | null;
  attempt: string | null;
  /** 0 for a task's first attempt in these folders, 1 for its first retry, and so on. */
  retry: number;
  kind: CaseKind;
  persona: string | null;
  request: string | null;
  briefVariant: string;
  pins: { revision: Maybe<string>; harness: string; model: Maybe<string>; effort: Maybe<string>; permissions: Maybe<string> };
  start: "fresh" | "resumed";
  /** warm: the first request reread some input from the provider's cache; cold: none. */
  cache: "cold" | "warm" | Unknown;
  /** "dispatch" on instrumented runs; "launch" on older folders, which only recorded the launch. */
  clock: "dispatch" | "launch";
  briefBytes: number;
  queueWaitMs: Maybe<number>;
  contextMs: Maybe<number>;
  /** Dispatch to the agent's launch (claim, worktree, fetch); unknown on older folders. */
  launchMs: Maybe<number>;
  firstRequest: Maybe<{ total: number; uncached: number; cached: number }>;
  msToFirstRequest: Maybe<number>;
  firstUseful: Maybe<{ kind: StepKind | "result"; ms: number }> | "none";
  steps: number;
  contextRetrievals: number;
  wholeAttemptMs: Maybe<number>;
  wholeTokens: Maybe<number>;
  outcome: "done" | "needs-you" | "failed" | "no-outcome" | "running";
}

interface RunMeta {
  project?: unknown;
  task?: unknown;
  attempt?: unknown;
  sessionId?: unknown;
  startedAt?: unknown;
  harness?: unknown;
  asked?: { model?: unknown; effort?: unknown } | null;
  resumes?: unknown;
  startup?: Partial<LaunchStartup>;
}

const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const read = (file: string | null, limit = 64 * 1024 * 1024): string => {
  if (!file || !existsSync(file)) return "";
  try {
    return statSync(file).size > limit ? "" : readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

function readCompressed(file: string): string {
  try {
    const { buffer, truncated } = readCompressedRolloutTail(file, CODEX_ARCHIVE_LIMIT);
    return truncated ? "" : buffer.toString("utf8");
  } catch {
    return "";
  }
}

/** The persona a brief names in its first line ("You are Ellis, …"), for folders that predate the stamp. */
export function personaOfBrief(brief: string): string | null {
  const match = /^You are (\w+)\b/.exec(brief.trimStart());
  return match ? match[1].toLowerCase() : null;
}

export interface RecordOptions {
  env?: NodeJS.ProcessEnv;
  /** The task's earlier attempts seen in these folders; the launcher's order. */
  retry?: number;
  /** The Project's checkout: an older folder's revision is read from its branch's creation in the reflog, while that survives. */
  repo?: string;
}

/** The commit a worker branch was created from, by the checkout's reflog, or null once the branch is gone. */
export function branchBase(repo: string, task: string, attempt: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(task) || !/^[A-Za-z0-9_-]+$/.test(attempt)) return null;
  const first = read(path.join(repo, ".git", "logs", "refs", "heads", "loop", `${task}-${attempt}`), 1024 * 1024).split("\n")[0] ?? "";
  const sha = first.split(" ")[1] ?? "";
  return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

/** A saved run folder's startup record, or null when the folder isn't a harness worker's run. */
export function startupRecord(runDir: string, options: RecordOptions = {}): StartupRecord | null {
  const env = options.env ?? process.env;
  let meta: RunMeta;
  try {
    meta = JSON.parse(readFileSync(path.join(runDir, "meta.json"), "utf8")) as RunMeta;
  } catch {
    return null;
  }
  const harnessId = str(meta.harness);
  if (!harnessId) return null;
  let harness;
  try {
    harness = harnessById(harnessId);
  } catch {
    return null;
  }
  const startup = meta.startup ?? null;
  const launched = time(str(startup?.launchedAt) ?? str(meta.startedAt));
  if (!Number.isFinite(launched)) return null;
  const dispatched = time(str(startup?.dispatchedAt));
  const clock = Number.isFinite(dispatched) ? "dispatch" : "launch";
  const from = clock === "dispatch" ? dispatched : launched;
  const brief = read(path.join(runDir, "brief.md"), 4 * 1024 * 1024);
  const persona = str(startup?.persona) ?? personaOfBrief(brief);
  const kind = caseKindOf(persona);

  const sessionId = str(meta.sessionId) ?? harness.sessionIdOf?.(runDir) ?? null;
  // Codex compresses older rollouts; the first request is at the start, so a cut-off copy doesn't count.
  const transcript = sessionId ? harness.transcriptOf?.(sessionId, env, true) ?? null : null;
  const transcriptText = transcript?.endsWith(".zst") ? readCompressed(transcript) : read(transcript);
  const first = harness.id === "claude" ? claudeFirstRequest(transcriptText, launched) : harness.id === "codex" ? codexFirstRequest(transcriptText, launched) : null;
  const ranOn = (() => {
    try {
      return harness.ranOnOf?.(runDir, sessionId, env) ?? (harness.id === "codex" && transcriptText ? codexRolloutModel(transcriptText) : null);
    } catch {
      return null;
    }
  })();
  const steps = summarizeSteps(read(path.join(runDir, "tool-log.jsonl")), kind, launched);

  const exitFile = path.join(runDir, "exit");
  const ended = existsSync(exitFile) ? statSync(exitFile).mtime.getTime() : Number.NaN;
  let outcome: StartupRecord["outcome"] = "running";
  if (Number.isFinite(ended)) {
    const parsed = (() => {
      try {
        const answer = harness.outcomeText(runDir);
        return parseWorkerOutcome(answer) ?? inlineWorkerOutcome(answer);
      } catch {
        return null;
      }
    })();
    outcome = parsed ? parsed.kind : "no-outcome";
  }
  let firstUseful: StartupRecord["firstUseful"] = steps.firstUseful ? { kind: steps.firstUseful.kind, ms: Math.max(0, time(steps.firstUseful.at) - from) } : "none";
  if (firstUseful === "none" && (outcome === "done" || outcome === "needs-you")) firstUseful = { kind: "result", ms: Math.max(0, ended - from) };
  if (firstUseful === "none" && outcome === "running") firstUseful = UNKNOWN;

  let wholeTokens: Maybe<number> = UNKNOWN;
  try {
    const usage = harness.usageOf?.(runDir, sessionId, env, new Date(launched)) ?? null;
    if (usage) wholeTokens = usage.tokens;
  } catch {
    wholeTokens = UNKNOWN;
  }
  const briefBytes = typeof startup?.briefBytes === "number" ? startup.briefBytes : Buffer.byteLength(brief, "utf8");
  const model = ranOn?.model ?? str(meta.asked?.model);
  const effort = ranOn?.effort ?? str(meta.asked?.effort);
  return {
    worker: path.basename(runDir),
    project: str(meta.project),
    task: str(meta.task),
    attempt: str(meta.attempt),
    retry: options.retry ?? 0,
    kind,
    persona,
    request: str(startup?.request),
    briefVariant: str(startup?.briefVariant) ?? "current",
    pins: {
      revision: (startup?.revision && startup.revision !== UNKNOWN ? startup.revision : null) ?? (options.repo && meta.task && meta.attempt ? branchBase(options.repo, String(meta.task), String(meta.attempt)) : null) ?? UNKNOWN,
      harness: harness.id,
      model: model ?? UNKNOWN,
      effort: effort ?? UNKNOWN,
      permissions: str(startup?.permissions?.fingerprint) ?? UNKNOWN
    },
    start: str(meta.resumes) ? "resumed" : "fresh",
    cache: first ? (first.cached > 0 ? "warm" : "cold") : UNKNOWN,
    clock,
    briefBytes,
    queueWaitMs: typeof startup?.queueWaitMs === "number" ? startup.queueWaitMs : UNKNOWN,
    contextMs: typeof startup?.contextMs === "number" ? startup.contextMs : UNKNOWN,
    launchMs: clock === "dispatch" ? Math.max(0, launched - dispatched) : UNKNOWN,
    firstRequest: first ? { total: first.total, uncached: first.uncached, cached: first.cached } : UNKNOWN,
    msToFirstRequest: first ? Math.max(0, time(first.at) - from) : UNKNOWN,
    firstUseful,
    steps: steps.steps,
    contextRetrievals: steps.contextRetrievals,
    wholeAttemptMs: Number.isFinite(ended) ? Math.max(0, ended - from) : UNKNOWN,
    wholeTokens,
    outcome
  };
}

/** Every harness run folder under `runsDir` started from `sinceMs`, oldest first, with each task's retries numbered. */
export function startupRecords(runsDir: string, options: { sinceMs?: number; env?: NodeJS.ProcessEnv; repo?: string } = {}): StartupRecord[] {
  let names: string[];
  try {
    names = readdirSync(runsDir).filter((name) => /^wrk_[A-Za-z0-9_-]+$/.test(name));
  } catch {
    return [];
  }
  const dated = names
    .map((name) => {
      try {
        const meta = JSON.parse(readFileSync(path.join(runsDir, name, "meta.json"), "utf8")) as RunMeta;
        return { name, at: time(str(meta.startedAt)), task: str(meta.task) };
      } catch {
        return null;
      }
    })
    .filter((item): item is { name: string; at: number; task: string | null } => !!item && Number.isFinite(item.at) && item.at >= (options.sinceMs ?? 0))
    .sort((a, b) => a.at - b.at);
  const seen = new Map<string, number>();
  const records: StartupRecord[] = [];
  for (const item of dated) {
    const retry = item.task ? seen.get(item.task) ?? 0 : 0;
    if (item.task) seen.set(item.task, retry + 1);
    const record = startupRecord(path.join(runsDir, item.name), { env: options.env, retry, repo: options.repo });
    if (record) records.push(record);
  }
  return records;
}

// ---------------------------------------------------------------------------
// Grouping, pairs and the baseline.

/** Workers that shared one request, as one multi-agent case: earliest first useful action, whole time to the last end. */
export function multiAgentCases(records: StartupRecord[]): StartupRecord[] {
  const byRequest = new Map<string, StartupRecord[]>();
  for (const record of records) {
    if (!record.request) continue;
    byRequest.set(record.request, [...(byRequest.get(record.request) ?? []), record]);
  }
  const cases: StartupRecord[] = [];
  for (const group of byRequest.values()) {
    if (new Set(group.map((record) => record.task)).size < 2) continue;
    const useful = group.map((record) => record.firstUseful).filter((value): value is { kind: StepKind | "result"; ms: number } => typeof value === "object");
    const wholes = group.map((record) => record.wholeAttemptMs);
    const tokens = group.map((record) => record.wholeTokens);
    const head = group[0];
    cases.push({
      ...head,
      worker: group.map((record) => record.worker).join("+"),
      kind: "multi-agent",
      firstUseful: useful.length ? useful.reduce((a, b) => (b.ms < a.ms ? b : a)) : group.some((record) => record.firstUseful === UNKNOWN) ? UNKNOWN : "none",
      steps: group.reduce((sum, record) => sum + record.steps, 0),
      contextRetrievals: group.reduce((sum, record) => sum + record.contextRetrievals, 0),
      wholeAttemptMs: wholes.every((value) => typeof value === "number") ? Math.max(...(wholes)) : UNKNOWN,
      wholeTokens: tokens.every((value) => typeof value === "number") ? (tokens).reduce((a, b) => a + b, 0) : UNKNOWN,
      retry: group.reduce((sum, record) => sum + record.retry, 0)
    });
  }
  return cases;
}

const PIN_KEYS = ["revision", "harness", "model", "effort", "permissions"] as const;

/**
 * Why two records can't stand as a comparison pair (current against lean
 * brief), or an empty list when they can: every pin must be known and equal,
 * and both must start the same way with the same cache state.
 */
export function pairMismatches(a: StartupRecord, b: StartupRecord): string[] {
  const out: string[] = [];
  for (const key of PIN_KEYS) {
    if (a.pins[key] === UNKNOWN || b.pins[key] === UNKNOWN) out.push(`${key} not recorded`);
    else if (a.pins[key] !== b.pins[key]) out.push(`${key} differs`);
  }
  if (a.kind !== b.kind) out.push("case kind differs");
  if (a.start !== b.start) out.push("fresh against resumed");
  if (a.cache === UNKNOWN || b.cache === UNKNOWN) out.push("cache state unknown");
  else if (a.cache !== b.cache) out.push("cold against warm");
  if (a.briefVariant === b.briefVariant) out.push("same brief on both sides");
  return out;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export interface BaselineRow {
  kind: CaseKind;
  harness: string;
  model: string;
  effort: string;
  briefVariant: string;
  start: "fresh" | "resumed";
  cache: string;
  runs: number;
  noUsefulAction: number;
  failedOrNoOutcome: number;
  retries: number;
  /** How many runs each median below drew on (the rest were unknown). */
  known: { firstRequest: number; firstUseful: number; wholeTokens: number };
  median: {
    briefBytes: number | null;
    firstRequestTotal: number | null;
    firstRequestUncached: number | null;
    firstRequestCached: number | null;
    msToFirstRequest: number | null;
    msToFirstUseful: number | null;
    contextRetrievals: number | null;
    wholeAttemptMs: number | null;
    wholeTokens: number | null;
  };
}

const nums = <T>(rows: T[], pick: (row: T) => unknown): number[] => rows.map(pick).filter((value): value is number => typeof value === "number");

/** The baseline: runs grouped by case, harness, model, effort, brief, fresh or resumed, and cold or warm, each reported separately. */
export function baselineRows(records: StartupRecord[]): BaselineRow[] {
  const groups = new Map<string, StartupRecord[]>();
  for (const record of records) {
    if (record.outcome === "running") continue;
    const key = [record.kind, record.pins.harness, record.pins.model, record.pins.effort, record.briefVariant, record.start, record.cache].join("|");
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return [...groups.values()].map((rows) => {
    const head = rows[0];
    const useful = rows.map((row) => row.firstUseful).filter((value): value is { kind: StepKind | "result"; ms: number } => typeof value === "object");
    return {
      kind: head.kind,
      harness: head.pins.harness,
      model: String(head.pins.model),
      effort: String(head.pins.effort),
      briefVariant: head.briefVariant,
      start: head.start,
      cache: head.cache,
      runs: rows.length,
      noUsefulAction: rows.filter((row) => row.firstUseful === "none").length,
      failedOrNoOutcome: rows.filter((row) => row.outcome === "failed" || row.outcome === "no-outcome").length,
      retries: rows.filter((row) => row.retry > 0).length,
      known: { firstRequest: nums(rows, (row) => (typeof row.firstRequest === "object" ? row.firstRequest.total : null)).length, firstUseful: useful.length, wholeTokens: nums(rows, (row) => row.wholeTokens).length },
      median: {
        briefBytes: median(rows.map((row) => row.briefBytes)),
        firstRequestTotal: median(nums(rows, (row) => (typeof row.firstRequest === "object" ? row.firstRequest.total : null))),
        firstRequestUncached: median(nums(rows, (row) => (typeof row.firstRequest === "object" ? row.firstRequest.uncached : null))),
        firstRequestCached: median(nums(rows, (row) => (typeof row.firstRequest === "object" ? row.firstRequest.cached : null))),
        msToFirstRequest: median(nums(rows, (row) => row.msToFirstRequest)),
        msToFirstUseful: median(useful.map((value) => value.ms)),
        contextRetrievals: median(rows.map((row) => row.contextRetrievals)),
        wholeAttemptMs: median(nums(rows, (row) => row.wholeAttemptMs)),
        wholeTokens: median(nums(rows, (row) => row.wholeTokens))
      }
    };
  }).sort((a, b) => a.kind.localeCompare(b.kind) || a.harness.localeCompare(b.harness) || b.runs - a.runs);
}

/**
 * Throws when a record carries anything but numbers, ids, pins and step kinds:
 * strings must be short identifiers, never brief, prompt or tool text.
 */
export function assertNoPromptContent(value: unknown, where = "record"): void {
  if (typeof value === "string") {
    if (value.length > 120 || /\s/.test(value)) throw new Error(`${where} holds free text, which startup telemetry never keeps.`);
    return;
  }
  if (Array.isArray(value)) value.forEach((item, index) => assertNoPromptContent(item, `${where}[${index}]`));
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) assertNoPromptContent(item, `${where}.${key}`);
}
