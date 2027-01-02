/**
 * A harness adapter: everything about one coding-agent harness (Claude Code,
 * Codex, ...) that the worker launcher needs, and nothing else. The launcher
 * (src/loop/workers.ts) keeps the harness-neutral work: run folder, worktree,
 * brief, pid and exit files, stopping, retries, pictures, the billing scrub.
 * See docs/design/harness-adapters.md.
 */
import type { PluginConnection } from "../plugins.js";
import type { AttemptUsage } from "../types.js";
import type { HarnessModels, ResolvedChoice } from "./models.js";
import type { SessionReader } from "./transcript.js";

/** What a harness can do for a worker. `guard` is required: the launcher refuses a run whose guard isn't in effect. */
export interface HarnessCapabilities {
  /** The worker policy (policy.ts): deny rules refused, deploy/publish rules always asked. */
  guard: true;
  /** Calls outside the allow list become operator questions (Allow cards) mid-run. */
  asks: boolean;
  /** The operator's notes reach the worker while it runs. */
  notes: boolean;
  /** An ended or stalled session can be continued. */
  resume: boolean;
  /** The harness keeps a transcript the stall check can watch. */
  transcript: boolean;
}

export interface HarnessLaunchContext {
  /** The worker's run folder (brief.md, out.log, asks/, notes/ ...). */
  runDir: string;
  /** Where the worker runs: its worktree, or the project checkout. */
  cwd: string;
  /** The task's own extra allow rules, already cleaned. */
  allowTools: string[];
  /** Services and programs the project's plugins connect its workers to (plugins.ts). Only the tools they name skip asking. */
  connections?: readonly PluginConnection[];
  scheduled?: boolean;
  /** The session to start (a fresh id the launcher picked) or resume; null when the harness names its own. */
  session: { id: string; resume: boolean } | null;
  /** The project wants auto mode: routine steps approved without a card (permit.ts workerAutoMode). */
  autoMode: boolean;
  /** When the run's backstop ends it; questions never outlive it. */
  deadline: Date;
  env: NodeJS.ProcessEnv;
  /** The node binary that runs Arcadia's hook and server scripts. */
  nodePath: string;
  /** The model and effort to run on, already checked against `models` (null fields: the agent's own default). */
  choice?: ResolvedChoice;
  /** A replacement must confirm the saved work before the guard can allow tools. */
  receipt?: { file: string; command: string; by: number };
}

export interface HarnessLaunch {
  /** The full command; the brief arrives on stdin, stdout and stderr go to out.log. */
  argv: string[];
  /** False when the guard couldn't be set up: the launcher refuses to start. */
  guard: boolean;
  /** Whether asking and notes are wired for this run (they degrade quietly, like today). */
  asks: boolean;
  notes: boolean;
}

export interface HarnessAdapter {
  readonly id: string;
  readonly label: string;
  /** The provider the spend guard checks for this harness (rails.ts). */
  readonly spendProvider: string;
  /** The agentIdentity platform its commits are authored as. */
  readonly identityAgent: string;
  readonly capabilities: HarnessCapabilities;
  /**
   * True when the launcher picks the session id up front (Claude Code takes
   * --session-id); false when the harness names its own and the adapter reads
   * it back with sessionIdOf.
   */
  readonly pinsSessionId: boolean;
  /** The operator must explicitly enable this harness in Coding agents. */
  readonly requiresOptIn?: true;
  /** The model passed to the spend guard and launcher when this harness needs an explicit default. */
  readonly defaultModel?: string;
  /** The models and efforts it offers (models.ts); absent: it takes no choice and runs on its own default. */
  readonly models?: HarnessModels;
  /** The model and effort the session really ran on, from the agent's own record (null fields: not recorded), or null. */
  ranOnOf?(runDir: string, sessionId: string | null, env: NodeJS.ProcessEnv): { model: string | null; effort: string | null } | null;
  /** Why this host can't run the harness (missing, too old), or null. */
  preflight(env: NodeJS.ProcessEnv): string | null;
  /** Writes whatever the run needs into runDir and returns its command. */
  launch(context: HarnessLaunchContext): HarnessLaunch;
  /**
   * Why a running worker is going without its guard (the harness didn't run
   * the guard hook), or null. The launcher stops such a worker at once.
   */
  guardFailure?(runDir: string): string | null;
  /** The session id the harness chose, read from the run folder, or null (not yet, or pinned). */
  sessionIdOf?(runDir: string): string | null;
  /** The agent's "out of usage" message a finished run without an outcome line ended on, or null. */
  usageLimitMessage?(runDir: string): string | null;
  /** The text the worker's outcome line is in. */
  outcomeText(runDir: string): string;
  /** The session's transcript file, for the stall check and the session reader, or null. */
  transcriptOf?(sessionId: string, env: NodeJS.ProcessEnv, includeCompressed?: boolean): string | null;
  /**
   * Reads that transcript as the operator app's conversation and checklist
   * (src/loop/session.ts), the same kinds of entry whichever agent wrote it.
   * Required with capabilities.transcript.
   */
  readonly session?: SessionReader;
  /** More files that move while the session works (a subagent's transcripts), for the stall check. */
  activityFiles?(sessionId: string, transcript: string): string[];
  /**
   * What the run used, from the agent's own record (counting only from `since`,
   * when the run began), or null when the record holds no usage (usage.ts).
   */
  usageOf?(runDir: string, sessionId: string | null, env: NodeJS.ProcessEnv, since: Date): AttemptUsage | null;
}
