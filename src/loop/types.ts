/**
 * The simplified production loop's data model.
 *
 * A thin loop that sits beside the frozen engine (src/production/tick.ts) and
 * shares none of its state. The hierarchy is the operator's v1 shape:
 *
 *   Project → Module → Proposal (explore, optionally promote) → Plan → Task
 *
 * Tasks carry acceptance criteria and a persona. Only approved Plans feed the
 * loop. Everything here is plain JSON so the web app can consume it directly.
 */
import type { AgentRouter } from "./agents.js";
import type { BoardCameBack } from "./backBurner.js";
import type { PingChoices } from "./pingKinds.js";
import type { PlanParked } from "./planBurner.js";
import type { PlainAsk } from "./plain.js";
import type { ReleaseWatch } from "./releases.js";
import type { CustomerPage } from "./customerPages.js";
import type { CountingChoice, UsageSource } from "./productUsage.js";
import type { Situation } from "./recovery.js";
import type { DispatchStamp } from "./startupTelemetry.js";

export const LOOP_SCHEMA = "arcadia-loop-v1" as const;

export const PERSONA_IDS = ["rowan", "ellis", "mira", "nadia", "iris", "sage", "quinn", "clara", "vida"] as const;
export type PersonaId = typeof PERSONA_IDS[number];

export type ProposalStatus = "exploring" | "promoted" | "dropped";
export type PlanStatus = "draft" | "approved" | "paused" | "done";
export type TaskStatus = "ready" | "running" | "needs-you" | "done" | "failed" | "skipped";

/**
 * A task's rough T-shirt size. The planner (Rowan) proposes it; the operator
 * may change it; the task's own worker never sets it. Points: velocity.ts SIZE_POINTS.
 */
export const TASK_SIZES = ["XS", "S", "M", "L", "XL"] as const;
export type TaskSize = typeof TASK_SIZES[number];

/** The size named by a string (any case, surrounding space ignored), or null when it names none. */
export function parseTaskSize(value: unknown): TaskSize | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  return (TASK_SIZES as readonly string[]).includes(upper) ? (upper as TaskSize) : null;
}

export interface LoopModule {
  id: string;
  title: string;
  /** Optional docs path inside the project repo, e.g. docs/modules/billing.md. */
  doc?: string;
}

export interface LoopProposal {
  id: string;
  moduleId: string | null;
  title: string;
  /** Free-form exploration notes. Not executable. */
  body: string;
  status: ProposalStatus;
  /** Set once promoted. */
  planId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoopPlan {
  id: string;
  moduleId: string | null;
  title: string;
  /** What "done" means for the whole plan. */
  outcome: string;
  /** The plan's own "Done when" checks, beside its tasks' criteria; absent on older plans. */
  acceptance?: string[];
  status: PlanStatus;
  /** The proposal this plan was promoted from, if any. */
  proposalId: string | null;
  /** Lower runs first among approved plans. */
  priority: number;
  /** Planned against actual, written when the plan closes; absent on open and older plans. */
  closeout?: PlanCloseout;
  /** Set when the plan was imported from a governed plan document (docs/plans/<slug>.md). */
  source?: { kind: "governed-plan"; path: string; slug: string } | { kind: "board" } | { kind: "pr-flow" } | { kind: "conversation" } | { kind: "coordinator" } | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * On the back burner, and how it comes back (planBurner.ts). Its status and
   * priority are kept as they were: it returns in the state it was parked in.
   */
  parked?: PlanParked | null;
  /** How many times it has been parked. */
  parkedTimes?: number;
  /** Why it came back by itself, and when its one ping went (returns.ts). */
  cameBack?: BoardCameBack | null;
  /**
   * The operator's own words, quoted with a chat's request to queue it
   * (savePlan.ts), and when they were saved: the record of why an agent's
   * save queued it. Absent on plans queued in the app or never queued so.
   */
  operatorWords?: { text: string; at: string } | null;
  /** What the operator asked for that this plan doesn't deliver, in the planner's words (notBuilt.ts). Shown before Start. */
  leavesOut?: string[];
  /** The `leavesOut` lines the operator had in front of them when they last pressed Start. Absent until they do. */
  acceptedGaps?: string[];
}

export interface TaskAttempt {
  /** Fresh session that inherited an earlier attempt's working copy. */
  continuedFrom?: string;
  /** The attempt stopped on a path that must preserve its working copy. */
  handoffRequired?: true;
  /** Outgoing context transfer, persisted before stopping or starting a replacement. */
  contextHandoff?: { reason: string; finished?: string[]; streak?: number };
  /** The transfer ended without a new session: what is safe and what isn't known, as the operator's one message says it. */
  handoffFailed?: StoppedHandoff;
  /** Incoming transfer. Both attempts in a transfer refer to the same stopped worker. */
  contextFrom?: string;
  /** How many failures this transfer has already spent. */
  contextFailures?: number;
  /** The scheduled check verified there was nothing to report. */
  quietSchedule?: true;
  /** This completed attempt verified every check on explicitly requested work. */
  verifiedPreparationAt?: string;
  /** A hand-launched shared-host release is driven by the loop, without a worker session. */
  hostDeploy?: {
    cardId: string;
    revision: string;
    workspace: string;
    phase: "waiting" | "executing" | "checking-app";
    checkingSince?: string;
    output: string[];
  };
  id: string;
  persona: PersonaId;
  /** The launcher's handle id, used to poll the worker. */
  workerId: string | null;
  startedAt: string;
  endedAt: string | null;
  outcome: WorkerOutcome["kind"] | null;
  summary: string | null;
  /** Links the worker produced: PRs, artifacts, logs. */
  links: string[];
  /**
   * Who started it. "operator": a hand launch (the Focus Board's Launch
   * button or `arcadia loop launch`). Absent: the loop.
   */
  launchedBy?: "loop" | "operator" | "help";
  /** The operator app's key for the one deliberate press that claimed this attempt; a repeat of that key recovers it. */
  requestKey?: string;
  /**
   * The coding agent's own session id (a Claude Code session UUID), so the
   * operator app can read the worker's transcript and resume it. Absent for
   * a custom worker command, which keeps no session Arcadia knows about.
   */
  sessionId?: string | null;
  /** The attempt whose session this one continued (the operator's Resume, or the restart after a stall). */
  resumedFrom?: string;
  /** Set on an attempt stopped because its worker went quiet for stallMinutes. */
  stalled?: boolean;
  /** Set on an attempt that ended because its coding agent ran out of usage; it never counts as a failure of the task. */
  usageLimited?: boolean;
  /** An explicit reset has already decided what to do about this failure. */
  resetByOperator?: boolean;
  /** The failure said another try wouldn't help (retryable: false). */
  final?: boolean;
  /** Arcadia's own fresh try at a stuck task (recovery.ts): what was wrong, and the attempt it follows. */
  recovery?: { situation: Situation; of: string };
  /** Arcadia closed this failure's card and starts the next worker itself; cleared once it does, or hands it back. */
  recovering?: boolean;
  /** Set on the one automatic restart after a stall; a second stall is Arcadia's to recover (recovery.ts). */
  afterStall?: boolean;
  /** The worker's own account of planned against actual (WorkReport); absent when it gave none. */
  report?: WorkReport;
  /** Why a failed attempt failed, in the worker's judgement (FailureCause); absent when it didn't say. */
  cause?: FailureCause;
  /** What the attempt's coding agent measured it used (AttemptUsage); absent when nothing was measured. */
  usage?: AttemptUsage;
  /** The agent, model and effort it really ran on (AttemptRanOn); absent on older attempts and custom commands. */
  ranOn?: AttemptRanOn;
}

/**
 * An attempt's measured usage, read from its coding agent's own record when
 * it ended (Claude Code's session transcript, Codex's event log). Never
 * estimated: an agent that keeps no such record leaves it absent.
 */
export interface AttemptUsage {
  /** Input (cached included) plus output tokens. */
  tokens: number;
}

/**
 * Where a failure lives, sorted before anything is fixed (after PAUL's
 * intent/spec/code check): fixing the wrong layer wastes attempts.
 * - "code": the step was right and the work doesn't meet it yet; a fresh attempt can fix it.
 * - "spec": the step's "Done when" is wrong or missing something; it must change before a retry helps.
 * - "intent": the step asks for the wrong thing; the plan needs rethinking.
 * - "blocked": something outside the work stops it (access, a missing tool, a broken service).
 * The cause guides the recommendation on the failure card.
 */
export const FAILURE_CAUSES = ["code", "spec", "intent", "blocked"] as const;
export type FailureCause = typeof FAILURE_CAUSES[number];

/** One "Done when" line and what the worker found when it checked it fresh. */
export interface CriterionCheck {
  criterion: string;
  met: "yes" | "partly" | "no";
  /** What it ran or read that shows it: a command and its result, a file, a link. */
  evidence: string;
}

/**
 * A worker's planned-against-actual close-out of one attempt (after PAUL's
 * UNIFY summary). Every part is optional: a worker that gives none still ends.
 */
export interface WorkReport {
  checks?: CriterionCheck[];
  /** Doubts about finished work: "done, but…" (PAUL's DONE_WITH_CONCERNS). */
  concerns?: string[];
  /** What it did differently from the step as written, and why. */
  deviations?: string[];
  /** Choices it made that later work should know. */
  decisions?: string[];
  /** Things it saw that are worth doing but out of this step's scope. Each becomes a proposal when the plan closes. */
  deferred?: string[];
  /** What the operator asked for that the work doesn't deliver, even when the step was written that way (notBuilt.ts). */
  notBuilt?: NotBuiltItem[];
  /** Project skills it created or updated in its change (skills.ts). */
  skills?: SkillChange[];
}

/** Part of what the operator asked for that isn't built (notBuilt.ts). */
export interface NotBuiltItem {
  /** The operator's words, or a record they approved, quoted. */
  asked: string;
  /** Where those words are: a file and line, a message, a Decision. */
  askedSource: string;
  built: string;
  missing: string;
  /** How much is built, when it can be counted: "12 of 48". */
  share?: string;
}

/** A project skill a worker wrote, in its own pull request (skills.ts). */
export interface SkillChange {
  name: string;
  action: "created" | "updated";
  /** What it learned, in a line. */
  summary: string;
}

/** One step of a finished plan, as the close-out shows it. */
export interface CloseoutStep {
  taskId: string;
  title: string;
  status: "done" | "skipped";
  /** The step's criteria with the worker's checks; a criterion it didn't check reads "unchecked". */
  checks: { criterion: string; met: CriterionCheck["met"] | "unchecked"; evidence: string }[];
  concerns: string[];
  deviations: string[];
  links: string[];
}

/**
 * The plan's planned-against-actual record, written once when it closes
 * (model.ts closePlan). Built from the workers' reports, with no model call.
 */
export interface PlanCloseout {
  closedAt: string;
  /** One line, e.g. "3 of 4 steps done, 1 skipped; 1 concern; 2 ideas saved for later." */
  headline: string;
  /** The plan's own "Done when" checks, met where a worker checked the same line. */
  checks: CloseoutStep["checks"];
  steps: CloseoutStep[];
  concerns: string[];
  decisions: string[];
  deferred: string[];
  /** What was asked for and isn't built (notBuilt.ts); absent when nothing is, and on older close-outs. */
  notBuilt?: string[];
  /** Project skills the plan's workers created or updated; absent on older close-outs. */
  skills?: SkillChange[];
  /** The exploring proposals opened for the deferred items. */
  proposalIds: string[];
}

/** Who does a plan step: an agent's worker (the default), or the operator by hand. */
export type TaskOwner = "agent" | "operator";

/**
 * One line of the operator's own instructions: on an operator plan step, and
 * on a "you" step of the Focus Board (board.ts BoardInstruction is this).
 */
export interface StepInstruction {
  text: string;
  /** Advice for this part. Show it only with its recorded reason. */
  recommendation?: string;
  reason?: string;
  /** Something to type or paste, shown with a Copy button. */
  command?: string;
  /** Where to do it: an https URL. */
  link?: string;
  /** Rough minutes of the operator's time. */
  minutes?: number;
  /** How to tell it worked. */
  check?: string;
  /** How to undo it. */
  undo?: string;
  /** What to have to hand before starting it, e.g. "USB cable". */
  materials?: string[];
  /** A message this part asks the operator to send, written for them. Arcadia never sends it. */
  message?: StepMessage;
}

/** A message ready for the operator to read, edit and send from their own app. */
export interface StepMessage {
  /** Who it is for, as the operator knows them. A name, never an address. */
  to: string;
  body: string;
}

export interface LoopTask {
  id: string;
  scheduleId?: string;
  planId: string;
  title: string;
  /** Observable acceptance criteria. A task with none is never started. */
  acceptance: string[];
  /**
   * "operator": the operator's own step. No worker ever starts for it; when its
   * turn comes it shows on the Focus Board as theirs, and only the operator
   * marks it done. Later steps in its plan wait for it. Absent means an agent's.
   */
  owner?: TaskOwner;
  /** This operator step was created with host wait observation available. */
  observeWait?: true;
  /** Host revision of the material request, independent of eligibility. */
  waitScopeRevision?: string;
  /** Host revision of this task's wait eligibility facts. Absent in older records. */
  waitRevision?: string;
  /** An operator step's instructions, in order. */
  instructions?: StepInstruction[];
  persona: PersonaId;
  status: TaskStatus;
  /** Task ids in the same plan that must be done first. */
  dependsOn: string[];
  /** Position inside its plan; lower runs first. */
  order: number;
  attempts: TaskAttempt[];
  /** The open decision card blocking this task, if any. */
  openCardId: string | null;
  /** Question keys this task's workers have asked; their stored answers go into its briefs. */
  askedKeys?: string[];
  /**
   * Pull requests the worker opened that have not merged yet. A done task with
   * pending merges does not unblock its dependents or close its plan.
   */
  pendingMerges?: string[];
  /**
   * Extra tool permissions this task's worker gets beyond the launcher's
   * default allow list, in Claude Code's --allowedTools syntax, e.g.
   * "Bash(xcodebuild:*)". Set by the operator (a Focus Board step), never by a worker.
   */
  allowTools?: string[];
  /** The Focus Board step this task was launched from, if any. */
  boardCode?: string | null;
  /** The task's own model and effort, from the operator's words; absent: the agent's default in Settings, else its own. */
  modelChoice?: ModelChoice;
  /** The operator's own words that asked for this task in the Project's conversation (src/loop/conversation.ts). */
  ask?: string;
  /** The operator's whole request before `ask` was clipped, kept in the state folder (briefScope.ts); absent on older tasks. */
  askOriginal?: { chars: number; sha: string };
  conversationIdea?: { messageId: string; context: string };
  /** The plugin start this came from, and the skill its worker follows (src/loop/plugins.ts). */
  plugin?: { id: string; skill: string | null };
  /** The governed Action id this task was imported from, if any. */
  sourceId?: string | null;
  /**
   * Set when a re-import found the task's Action left out or removed. A
   * withdrawn task never runs again; a worker already on it may finish.
   */
  withdrawn?: boolean;
  /** The operator chose to leave it for now (hold.ts): a ready task no loop start touches until they start it by hand. */
  onHold?: { at: string; choice: string };
  /** When the operator ended that wait, by starting or resetting the task: an older "leave it" no longer speaks for it. */
  holdEndedAt?: string;
  /** Why Arcadia set a stuck task aside without asking (recoverStuck.ts), in one line. */
  clearedBecause?: string;
  /** Rough T-shirt size for velocity; absent or null means unsized (counted apart, never guessed). */
  size?: TaskSize | null;
  /**
   * When the task's work landed: its last pending pull request merged, or it
   * finished done without one. Absent on older tasks and unfinished ones.
   */
  mergedAt?: string | null;
  /** Confirmed manual completion, written only when this operator task becomes done. */
  operatorCompletedAt?: string;
  /** Set when letting its board step go is what skipped it, at that moment: undoing the let go undoes this skip and no other. */
  letGoAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LoopProjectSettings {
  /** Max workers this project may have running at once. */
  maxConcurrent: number;
  /** Max worker starts per UTC day. */
  maxStartsPerDay: number;
  /** Base for the repeated-question cap (three times this many attempts). */
  maxAttempts: number;
  /**
   * A worker with no output (no transcript or log write) for this many
   * minutes is stopped. The first stall of an attempt restarts the task once,
   * continuing the same session when it can; a second goes to the operator.
   */
  stallMinutes: number;
  /** Backstop: a worker still running after this many minutes, output or not, is stopped and failed (retryable). */
  maxRunMinutes: number;
  /** A project-level pause, separate from the global kill switch. */
  paused: boolean;
  /** IANA time zone for the daily cap's day boundary. */
  timeZone: string;
  /**
   * The code review every pull request must pass before the coordinator
   * merges it: "auto" (unset; the coding agent's own code-review skill, else
   * Arcadia's arcadia-code-review), a skill name, or a repo-relative path to a
   * .md procedure. Swapping it changes which review runs, never whether one runs.
   */
  reviewSkill?: string;
  /**
   * Which of its own icons the Project shows in the Operator app: "auto"
   * (unset; the first found in its folder), "none" (the room's drawn mark),
   * or a repo-relative image file. Arcadia only reads the file.
   */
  icon?: string;
  /**
   * Auto mode (unset means on): routine worker requests are approved without
   * a card. Claude Code workers run with its own auto mode (a classifier
   * approves low-risk steps), and Arcadia approves asks its plain-language
   * table reads as routine. Deploys, publishing, deleting, keys and anything
   * unclear still come to the operator. false: every ask is a card, as before.
   */
  autoMode?: boolean;
  /**
   * Standing instructions: what every worker in this project is told, in the
   * operator's words (at most INSTRUCTIONS_MAX characters). Unset or empty: none.
   */
  instructions?: string;
  /**
   * Which phone and Discord pings this project's cards may send: "follow"
   * (unset; every channel the portfolio has on), "quiet" (none; cards still
   * wait in the app), or the named channels only (of PUSH_CHANNELS).
   */
  push?: RoomPush;
  /**
   * Where the project runs (docs/design/library/where-it-runs.md): the
   * operator's links to its live site or app, previews, dev servers and
   * tools, at most LINKS_MAX, each address once. Unset: none.
   */
  links?: PlaceLink[];
  /**
   * What the last Detect services run found (src/loop/detectServices.ts):
   * written by the loop when that worker finishes, never by updateSettings.
   */
  placesDetection?: PlacesDetection;
  /**
   * How this project's releases to customers are recognized (src/loop/releases.ts):
   * its App Store app, its public sites, or both. Unset or empty: not tracked,
   * which the release count shows as such, never as zero.
   */
  releases?: ReleaseWatch[];
  customerPages?: CustomerPage[];
  /**
   * Where this host keeps the reports that say whether people find, use and
   * buy the product (src/loop/productUsage.ts). Host-only paths; never copied
   * into a repository. Unset: shown as not connected, never as zero.
   */
  usage?: UsageSource[];
  /**
   * Whether this live product's visits are counted: counted, counted
   * elsewhere (where) or not counted (why). Unset: it needs a choice.
   */
  counting?: CountingChoice;
}

export const PLACE_KINDS = ["live", "preview", "dev", "tool"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
/** The stable environments Detect services fills in, in order. Branch previews are not one of them. */
export const PLACE_ENVS = ["development", "staging", "production"] as const;
export type PlaceEnv = (typeof PLACE_ENVS)[number];
export interface PlaceLink {
  kind: PlaceKind;
  /** The operator's name for it, like "Number Trek site". */
  name: string;
  /** An http(s) address. */
  url: string;
  /** The service it belongs to ("marketing", "api"), when known. */
  service?: string;
  /** Its stable environment, when known. */
  env?: PlaceEnv;
  /**
   * Set only on a link Detect services wrote. An operator's edit replaces the
   * link without it, so a later detection leaves that edit alone.
   */
  detected?: PlaceDetected;
  /** How to start a development service, from the repo (never run by saving it). */
  launch?: DevLaunch;
}
export interface PlaceDetected {
  at: string;
  /** The address answered when the worker checked it. */
  verified: boolean;
  /** Where in the repo it came from and how it was checked, in one line. */
  evidence: string;
}
export interface DevLaunch {
  /** A package script command, like "pnpm --filter marketing dev". No shell operators. */
  command: string;
  /** Folder to run it in, relative to the project's folder ("." for its root). */
  cwd: string;
  /** The port it serves on, when the repo says. */
  port: number | null;
}
/** One Detect services run, summarized for the room: each entry is "<service> · <Environment>". */
export interface PlacesDetection {
  at: string;
  taskId: string;
  /** Saved or updated now. */
  configured: string[];
  /** Already in the list as the operator wrote it; left as it was. */
  kept: string[];
  /** Saved, but the address didn't answer when checked. */
  unverified: string[];
  /** The repo configures no address for it. */
  missing: string[];
  /** The repo or the operator's list disagree; what was kept and what was not. */
  conflicts: string[];
  /** Branch and pull request previews seen and left out of the list. */
  previews: number;
  /** Entries the loop couldn't use, and why. */
  problems: string[];
}
export const LINKS_MAX = 30;
export const PLACE_NAME_MAX = 80;
export const PLACE_URL_MAX = 500;

export const INSTRUCTIONS_MAX = 2_000;
export const PUSH_CHANNELS = ["ntfy", "pushover", "discord"] as const;
export type PushChannel = (typeof PUSH_CHANNELS)[number];
export type RoomPush = "follow" | "quiet" | PushChannel[];

/**
 * The settings shared by every project (docs/design/settings/README.md §4.2),
 * as the portfolio's Settings view shows them. Never a key: each key is only
 * "set" or not, and lives in the environment or the secrets file (push.ts).
 */
export interface PortfolioSettings {
  /** Autopilot: config "enabled", the OFF file and this process's ARCADIA_LOOP=1. */
  autopilot: { enabled: boolean; killed: boolean; flag: boolean };
  /** New cards wait for one digest per window; 0 sends one per tick. */
  digestEveryMinutes: number;
  /** Pings that can wait are held from 10 PM to 7 AM. */
  quietNights: boolean;
  triage: boolean;
  /** Agents' Focus Board steps start without a press, except deploys (selfStart.ts). */
  startSteps: boolean;
  /** Which news pings the operator (pingKinds.ts). */
  pings: PingChoices;
  /** Where pings link to; null when unset. */
  appUrl: string | null;
  push: {
    ntfy: { enabled: boolean; server: string; topic: string | null; keySet: boolean };
    pushover: { enabled: boolean; keysSet: boolean };
    discord: { enabled: boolean; channel: string | null };
  };
  /** The private file push keys are read from, so a row can say where to add one. */
  secretsFile: string;
  /** Why the keys couldn't be read (a secrets file others can read), else null. */
  keysProblem: string | null;
  /** Which coding agents workers run on, and how tasks are split between them. */
  agents: AgentSettingsView;
  /** Each persona's shown name: the id stays fixed, only `name` is the operator's to change. */
  personaNames: PersonaNameRow[];
}

/** One "Agent names" row: a fixed persona id, its job, its shipped name and the name shown now. */
export interface PersonaNameRow {
  id: PersonaId;
  role: string;
  defaultName: string;
  name: string;
}

/** One portfolio Settings row's save: only the fields given change. Keys never travel here. */
export interface PortfolioSettingsPatch {
  digestEveryMinutes?: number;
  quietNights?: boolean;
  triage?: boolean;
  startSteps?: boolean;
  /** Only the kinds given change. */
  pings?: Partial<PingChoices>;
  appUrl?: string | null;
  ntfy?: { enabled?: boolean; server?: string; topic?: string };
  pushover?: { enabled?: boolean };
  discord?: { enabled?: boolean; channel?: string | null };
  agents?: AgentSettings;
  /** Display names by persona id; null or blank goes back to the shipped name. */
  personaNames?: Partial<Record<PersonaId, string | null>>;
}

/** "in-order": the first agent that can run takes the task. "take-turns": the one after whoever went last. */
export const AGENT_SPLITS = ["in-order", "take-turns"] as const;
export type AgentSplit = (typeof AGENT_SPLITS)[number];

/** Which coding agents workers run on (agents.ts): the ones that are on, first choice first. */
export interface AgentSettings {
  order: string[];
  split: AgentSplit;
  /**
   * Each agent's default model and effort (harness/models.ts): `tasks` for new
   * workers, `rowan` for the coordinator. Absent or empty: the agent's own default.
   */
  models?: Record<string, AgentModelDefaults>;
}

/** A model and effort, either a size word (light, standard, heavy) or the agent's own model name; unset fields mean the agent's default. */
export interface ModelChoice {
  model?: string;
  effort?: string;
}

/** One agent's defaults: for new tasks, and for Rowan. */
export interface AgentModelDefaults {
  tasks?: ModelChoice;
  rowan?: ModelChoice;
}

/** What an attempt really ran on: the agent, and the model and effort its own record shows (else what was asked; null: its default). */
export interface AttemptRanOn {
  agent: string;
  model: string | null;
  effort: string | null;
  /** True when the model was read from the agent's own record, not only what Arcadia asked for. */
  seen: boolean;
}

/** The setting with every agent Arcadia knows and its state on this host. */
export interface AgentSettingsView extends AgentSettings {
  available: {
    id: string;
    label: string;
    /** Why this host can't run it, else null. */
    problem: string | null;
    /** When its usage comes back, while it is set aside for being out; else null. */
    limitedUntil: string | null;
    /** The model names and effort levels it offers, for the Settings pickers; absent when it takes none. */
    models?: { offered: string[]; efforts: string[]; sizes: Record<"light" | "standard" | "heavy", string> };
  }[];
}

/** The longest digest window a row offers: a day. */
export const DIGEST_MAX_MINUTES = 1_440;

/** null when a push setting is usable; otherwise why not. */
export function roomPushProblem(value: unknown): string | null {
  if (value === "follow" || value === "quiet") return null;
  if (Array.isArray(value) && value.every((item) => (PUSH_CHANNELS as readonly unknown[]).includes(item)) && new Set(value).size === value.length) return null;
  return `push must be "follow", "quiet", or a list of channels from ${PUSH_CHANNELS.join(", ")}.`;
}

/** Whether a project's push choice lets a card ping through this channel (a backend name). */
export function pushAllows(choice: RoomPush | undefined, channel: string): boolean {
  if (choice === undefined || choice === "follow") return true;
  if (choice === "quiet") return false;
  return (choice as readonly string[]).includes(channel);
}

export const REVIEW_SKILL_AUTO = "auto";

/** The icon setting's values besides a file (LoopProjectSettings.icon). */
export const ICON_AUTO = "auto";
export const ICON_NONE = "none";

/** null when an icon setting is usable; otherwise why not. The app checks the file itself before saving. */
export function iconChoiceProblem(value: string): string | null {
  const v = value.trim().replace(/\\/g, "/");
  if (v === ICON_AUTO || v === ICON_NONE) return null;
  if (/\.(png|jpe?g|webp|gif|svg|ico)$/i.test(v) && !v.startsWith("/") && !/^[a-z]:/i.test(v) && !v.split("/").includes("..") && !v.includes("\0") && v.length <= 300) return null;
  return 'icon must be "auto", "none", or a repo-relative image file like public/icon.png.';
}

/** null when a reviewSkill setting is usable; otherwise why not. */
export function reviewSkillProblem(value: string): string | null {
  const v = value.trim();
  if (v === REVIEW_SKILL_AUTO) return null;
  if (/^[a-z0-9]+(?:[-:][a-z0-9]+)*$/.test(v) && v.length <= 64) return null;
  if (/\.md$/.test(v) && !v.startsWith("/") && !v.split(/[/\\]/).includes("..") && v.length <= 200) return null;
  return 'reviewSkill must be "auto", a skill name like code-review, or a repo-relative path to a .md procedure.';
}

export interface OutageInvestigation {
  /** Null while the loop cannot start the investigation. */
  startedAt: string | null;
  finding: string;
  next: string;
}

export interface LoopProject {
  schema: typeof LOOP_SCHEMA;
  slug: string;
  title: string;
  /** Absolute path of the project's repository on the host. */
  repoPath: string;
  /** Project memory index, relative to repoPath. */
  memoryIndex: string;
  settings: LoopProjectSettings;
  modules: LoopModule[];
  proposals: LoopProposal[];
  plans: LoopPlan[];
  tasks: LoopTask[];
  schedules?: import("./recurring.js").Schedule[];
  /** ISO dates (YYYY-MM-DD) → worker and investigation starts that day. */
  startsByDay: Record<string, number>;
  /** Completed read-only investigations, keyed by outage, saved with the daily start count. */
  outageInvestigations?: Record<string, OutageInvestigation>;
  createdAt: string;
  updatedAt: string;
}

/**
 * fix-it: a broken setup (docs/design/fix-it-cards/README.md). It has no
 * options. Arcadia closes it when its check passes; the operator may also
 * answer "fixed" (Arcadia checks again at once) or "check-wrong" (no card for
 * that cause until the check next passes).
 */
export type CardKind = "needs-you" | "done" | "failed" | "fix-it" | "product-outage";

/** The setup checks that raise fix-it cards, one open card each at most. */
export type FixItCheckId = "claude-signin" | "github-token" | "github-jobs" | "ntfy" | "tailnet";

/**
 * A fix-it card's one action. A copyable step when only the operator may do
 * it (a sign-in, opening the Mac to the tailnet); a Settings row when the fix
 * is a value Arcadia keeps; a link when the fix lives on another site.
 */
export type FixItAction =
  | { kind: "copy"; lead: string; text: string }
  | { kind: "settings"; label: string; row: "push"; field: "ntfy" }
  | { kind: "link"; label: string; url: string };

export interface FixIt {
  check: FixItCheckId;
  /** Which way it broke, when one check has several (the tailnet's signed-out, not-serving, https-off). */
  cause: string;
  /** What it blocks, as short chips. */
  blocks: string[];
  action: FixItAction;
  /** "Closes itself when …", in plain words. */
  closesWhen: string;
  /** The exact check behind it, for Details. */
  command: string;
  /** The check's last words (gh's, ntfy's), for Details. */
  output: string;
  firstSeenAt: string;
  checkedAt: string;
  /** On a card raised again soon after the operator said it was fixed: when they said so. */
  saidFixedAt?: string;
  /** On a card the operator called a wrong check: when the check next passed, which ends its silence. */
  passedAt?: string;
}

export interface CardOption {
  id: string;
  label: string;
  consequence: string;
  /** Choosing it means "nothing for now": the task waits, and no worker starts, until the operator starts it (hold.ts). */
  hold?: true;
}

/**
 * Evidence a card shows so the operator can see what it is about, not read
 * about it (DESIGN.md §5). Files are names inside the card's own artifact
 * folder (<stateDir>/artifacts/<cardId>/), never paths. Every picture carries
 * alt text: it is what a screen reader and the voice read-back say.
 */
export type CardArtifact =
  | { kind: "image"; file: string; alt: string; caption?: string }
  /** The same thing before and after a change. alt describes the change. */
  | { kind: "compare"; before: string; after: string; alt: string; caption?: string }
  /** Site or app icons, shown at their real sizes on light and dark and in a browser tab. */
  | { kind: "icons"; items: CardIcon[]; caption?: string }
  | { kind: "link"; url: string; title: string; caption?: string };

export interface CardIcon {
  /** What the icon is for, e.g. the site's name. Shown on the tab. */
  label: string;
  file: string;
  alt: string;
}

export interface DecisionCard {
  /** The host's weekly suggestion and its public follow-up. */
  trial?: import("./productAdvice.js").Trial;
  id: string;
  project: string;
  taskId: string | null;
  kind: CardKind;
  /**
   * A stable key for the question being asked. An answered key is never
   * asked again: the stored answer is reused.
   */
  questionKey: string;
  title: string;
  body: string;
  links: string[];
  /** What the card is about, shown above the options. Absent on older cards. */
  artifacts?: CardArtifact[];
  /** Empty for informational done/failed cards. */
  options: CardOption[];
  recommended: string | null;
  /**
   * The ask in everyday words (plain.ts): one sentence, four facts, a tier and
   * a safe pick. Words only: it changes no option and allows nothing. Absent on
   * older cards and on cards the table has no row for.
   */
  plain?: PlainAsk;
  /** A fix-it card's broken setup, its one action and its check. Only on kind "fix-it". */
  fixIt?: FixIt;
  /** The investigation shown on a product outage request. */
  outageInvestigation?: OutageInvestigation;
  /** First failed sample of a confirmed customer-facing outage. */
  outageSince?: string;
  /** Requests raised with host wait observation available. Older cards have no such proof. */
  observeWait?: true;
  /** Host revision of the material request, independent of eligibility. */
  waitScopeRevision?: string;
  /** When the worker began waiting on this permission card, before the next loop poll. */
  permissionRequestedAt?: string;
  /** Set only by the host for an eligible permission card or its standing-rule offer. */
  standingCandidate?: import("./standing.js").StandingShape;
  /** Order of operator answers under the cards lock, even when timestamps tie. */
  standingAnswerOrder?: number;
  createdAt: string;
  /** Batch this card was delivered in, if delivered. */
  batchId: string | null;
  answer: CardAnswer | null;
}

export interface CardAnswer {
  /** The worker's request expired before an operator answer could reach it. */
  expired?: true;
  optionId: string | null;
  note: string | null;
  answeredAt: string;
  /**
   * Who answered. Only "operator" answers unblock work. "arcadia" closes a
   * question nobody can act on any more (a worker's permission question after
   * the worker ended, say); it never allows anything.
   */
  by: "operator" | "arcadia";
  /**
   * Only on a "Start it?" answer that started nothing: why each named plan
   * couldn't be approved (src/loop/momentum.ts). The plans stay drafts.
   */
  refused?: string[];
  /** The host confirmed that this Start answer approved at least one plan. */
  startApplied?: true;
}

export interface CardBatch {
  id: string;
  createdAt: string;
  cardIds: string[];
  /** One short line suitable for a phone notification. */
  headline: string;
  focusAlert?: import("./focusFirewall.js").FocusAlert;
  offDutySince?: string;
}

/** What a worker reports back. */
export type WorkerOutcome = (
  | { kind: "done"; summary: string; links?: string[] }
  | { kind: "needs-you"; summary: string; question: string; questionKey: string; options: CardOption[]; recommended?: string; links?: string[] }
  | { kind: "failed"; summary: string; links?: string[]; retryable?: boolean; cause?: FailureCause; /** The coding agent ran out of usage, until then. */ usageLimited?: { agent: string; until: string } }
) & {
  /** Planned against actual, in the worker's words. */
  report?: WorkReport;
  /** Pictures for the card, by file name inside artifactsDir. Unchecked until the card imports them. */
  artifacts?: unknown[];
  /** Set by the launcher: the folder the worker saved its pictures in. */
  artifactsDir?: string;
  /** Detect services only: what the worker found, unchecked until the loop merges it (detectServices.ts). */
  services?: unknown[];
  /** Set by the launcher from the coding agent's own record: what the attempt used. Absent when unmeasured. */
  usage?: AttemptUsage;
  /** Set by the launcher: the agent, model and effort the worker ran on. */
  ranOn?: AttemptRanOn;
  /** Host evidence that the replacement exited without confirming receipt. */
  handoffUnconfirmed?: true;
  /** Host observed the predecessor end after it was asked to leave at the line. */
  handoffStopped?: true;
  /** The bounded transfer ended and needs one failure card, even for scheduled work. */
  handoffFailed?: StoppedHandoff;
};

/** Work that stopped because no fresh session could take it over. */
export interface StoppedHandoff {
  saved: string[];
  uncertain: string[];
}

export interface WorkerHandle {
  /** Opaque id the launcher uses to poll. */
  id: string;
  /** The agent's session id, when the launcher knows it. */
  sessionId?: string | null;
}

export interface WorkerStartRequest {
  /** The coding agent to run on (agents.ts); the launcher's own when absent. A resumed session stays where it ran. */
  agent?: string;
  project: LoopProject;
  plan: LoopPlan;
  task: LoopTask;
  attemptId: string;
  brief: string;
  /** A fresh session inheriting a stopped worker's verified working copy. */
  handoff?: { brief: string; workerId: string; finished?: string[]; stopped?: StoppedHandoff; context?: true; deadline?: number };
  /**
   * Continue an earlier attempt's session instead of starting a fresh one:
   * the brief is then the operator's message, and the worker runs in that
   * attempt's worktree. A launcher that can't resume refuses.
   */
  resume?: { sessionId: string; workerId: string | null };
  /**
   * The task's latest earlier attempt, for a fresh start: a launcher that
   * keeps worktrees starts from that attempt's branch when it left commits,
   * so a retry continues the work instead of redoing it.
   */
  prior?: { attemptId: string; workerId: string | null; links: string[] } | null;
  /** The dispatcher's startup stamp (startupTelemetry.ts), kept in the run's meta.json; absent from older callers. */
  startup?: DispatchStamp;
  /**
   * Set when `brief` is the task-scoped (lean) brief (briefScope.ts): the
   * current brief to send instead, and the repo paths the lean one points at.
   * The launcher sends the current brief when its harness isn't one the lean
   * brief supports or a reference is missing at the launched revision.
   */
  fallback?: { brief: string; references: string[] };
}

/**
 * Starts fresh workers and reports when they finish. The loop never assumes a
 * worker is alive: it polls, and a launcher that forgets a handle reports it
 * as failed.
 */
export interface WorkerLauncher {
  readonly name: string;
  /** Picks each worker's coding agent by the operator's setting; absent when the host fixed one (--harness, --worker). */
  readonly agents?: AgentRouter;
  /** The coding agent an earlier worker ran on, or null when unknown. */
  agentOf?(handle: WorkerHandle): string | null;
  start(request: WorkerStartRequest): Promise<WorkerHandle>;
  /** Save a stopped worker's state and prepare a fresh session in its existing working copy. */
  saveHandoff?(input: import("./workerHandoff.js").WorkerHandoffInput): NonNullable<WorkerStartRequest["handoff"]> | null;
  /** A durable request to leave at the context line, including its checkpoint grace period. */
  contextRequest?(handle: WorkerHandle): { at: string; reason: string } | null;
  /** End a worker without losing the host's token and model measurements. */
  handoffOutcome?(handle: WorkerHandle): Pick<WorkerOutcome, "usage" | "ranOn">;
  /** null while still running. */
  poll(handle: WorkerHandle): Promise<WorkerOutcome | null>;
  /**
   * Stops a worker. True once it is stopped or already gone. A launcher
   * without stop never has a worker failed by the run deadline.
   */
  stop?(handle: WorkerHandle): Promise<boolean>;
  /** Why this session can't be resumed here (its folder is gone, say), or null. Checked before anything changes. */
  canResume?(resume: NonNullable<WorkerStartRequest["resume"]>): string | null;
  /**
   * When the worker last visibly did something (wrote to its transcript or
   * log), or null when unknown. A launcher without it gets no stall check,
   * only the maxRunMinutes backstop.
   */
  lastActivity?(handle: WorkerHandle): Date | null;
  /**
   * The worker started for an attempt, found from the launcher's own records.
   * Lets a later tick adopt a worker whose handle was never saved (the host
   * stopped between starting it and recording it) instead of starting another.
   */
  findByAttempt?(attemptId: string): WorkerHandle | null;
  /**
   * The session id of a started worker whose harness names its own session
   * (Codex), once it is known; null until then. Saved on the attempt so the
   * session can be resumed.
   */
  sessionOf?(handle: WorkerHandle): string | null;
  /**
   * The folder this worker writes its permission questions to (permit.ts), or
   * null. A launcher without it has workers that can't ask.
   */
  asksDir?(handle: WorkerHandle): string | null;
  /** The worker's own copy (its worktree), or null: a write inside it isn't "outside its workspace" (plain.ts). */
  worktreeOf?(workerId: string): string | null;
  /** Relative Bash edits can be verified when each command starts in the worker's worktree. */
  shellStartsInWorktree?(workerId: string): boolean;
  /** The worker's test browser is its own fresh, private one (Codex workers, BROWSER_FILE): looking at it needs no card. */
  isolatedBrowser?(workerId: string): boolean;
  /**
   * The folder this running worker takes the operator's notes from (notes.ts),
   * or null. A launcher without it has workers that can't be written to while
   * they run.
   */
  notesDir?(handle: WorkerHandle): string | null;
}
