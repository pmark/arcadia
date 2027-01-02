/**
 * The operator app's seam to Arcadia.
 *
 * The app reads and writes only through `OperatorSource`. Today a fixture
 * source backs it; the host process will back it with the simplified loop
 * (`src/loop/api.ts`, LoopApi) plus a conversation store. The loop shapes
 * below mirror `src/loop/types.ts` field for field, so the host adapter is a
 * thin pass-through: when the loop renames a field, rename it here too.
 *
 * Rules for this file: plain JSON shapes only (no Date, Map, class or Node
 * type), so the same values cross HTTP unchanged. Nothing here grants
 * authority: an answered card is a record of the operator's choice, and the
 * loop decides what it permits.
 */
import type { PingChoices } from "../../../../src/loop/pingKinds.ts";
import type { LearnedMark } from "./learned.ts";
import type { Output } from "./outputs.ts";
import type { FoundLink, PlaceLink, PlacesDetection } from "./places.ts";
import type { DevLauncherInfo, DevServiceState } from "./devServices.ts";
import type { MessageRoute, ThreadCorrection, ThreadInput, ThreadListOptions, ThreadPage, ThreadSummary } from "./threads.ts";
import type { MessageMoveInput, MessageMoved } from "./messageMove.ts";

/* ---------- Loop shapes (mirror src/loop/types.ts) ---------- */

export type PersonaId = "rowan" | "ellis" | "mira" | "nadia" | "iris" | "sage" | "quinn" | "clara" | "vida";
/** Every persona id, in the roster's order (mirror src/loop/types.ts PERSONA_IDS). */
export const PERSONA_IDS: readonly PersonaId[] = ["rowan", "ellis", "mira", "nadia", "iris", "sage", "quinn", "clara", "vida"];

export interface LoopSettings {
  maxConcurrent: number;
  maxStartsPerDay: number;
  maxAttempts: number;
  paused: boolean;
  /** The review every PR passes before the coordinator merges it; unset means "auto". */
  reviewSkill?: string;
  /** Which of its own icons the Project shows (ICON_AUTO, unset: the first found; ICON_NONE: the room mark; else a repo-relative image file). */
  icon?: string;
  /**
   * Auto mode; unset means on. Routine worker steps (look, test, build inside
   * its own copy) are approved with no card; going live, deleting, keys and
   * anything unclear still ask. false: every ask is a card.
   */
  autoMode?: boolean;
  /** A running worker silent this long is stalled (src/loop/types.ts); absent from older hosts. */
  stallMinutes?: number;
  /** A run longer than this is overdue, whatever it writes (src/loop/types.ts); absent from older hosts. */
  maxRunMinutes?: number;
  /** IANA zone the daily cap's day starts in (src/loop/types.ts). */
  timeZone?: string;
  /** Standing instructions every worker in the project is told; unset or empty is none. */
  instructions?: string;
  /** Which channels the project's cards ping through; unset follows the portfolio. */
  push?: RoomPush;
  /** The operator's links to where the project runs (contract/places.ts); unset is none. */
  links?: PlaceLink[];
  /** What the last Detect services run found (contract/places.ts); written by the loop, never by a Settings save. */
  placesDetection?: PlacesDetection;
}

/** Mirrors src/loop/types.ts PUSH_CHANNELS. */
export const PUSH_CHANNELS = ["ntfy", "pushover", "discord"] as const;
export type PushChannel = (typeof PUSH_CHANNELS)[number];
export type RoomPush = "follow" | "quiet" | PushChannel[];
/** Mirrors src/loop/types.ts INSTRUCTIONS_MAX. */
export const INSTRUCTIONS_MAX = 2_000;

/** What a project's Settings view may change in one save (LoopApi.updateSettings). */
export const SETTINGS_KEYS = ["maxConcurrent", "maxStartsPerDay", "maxAttempts", "stallMinutes", "maxRunMinutes", "paused", "autoMode", "timeZone", "reviewSkill", "instructions", "push", "links", "icon"] as const;
export type SettingsPatch = Partial<Pick<LoopSettings, (typeof SETTINGS_KEYS)[number]>>;

/** A room's look, changed from its Settings (LoopApi.setTheme): one accent and one emoji mark (empty: the name's first letter). */
export interface ThemeInput {
  /** #rrggbb */
  accent: string;
  /** One emoji, "" for the name's first letter, or DRAWN_MARK for the room's own drawn mark. */
  mark: string;
}

/** The mark that keeps (or puts back) the room's own drawn .svg mark (docs/design/themes/README.md). */
export const DRAWN_MARK = "drawn";

/** The Project's icon setting (LoopSettings.icon): the first icon found in its folder. Mirrors src/loop/types.ts. */
export const ICON_AUTO = "auto";
/** The Project's icon setting: no icon, the room's own mark. */
export const ICON_NONE = "none";

/** A Project's own icons, as its Settings offers them (apps/web/server/projectIcon.ts). */
export interface ProjectIcons {
  /** The setting: ICON_AUTO, ICON_NONE or a repo-relative file. */
  choice: string;
  /** The icon the rooms show now, or null for the room mark. */
  current: { path: string; url: string } | null;
  /** Icon files found in the usual places, best first, each with a preview address. */
  found: { path: string; url: string }[];
}

/** The project's folder or memory index, changed from its Settings (LoopApi.moveProject). */
export interface ProjectMove {
  repoPath?: string;
  memoryIndex?: string;
}

/**
 * The settings every project shares, as the portfolio's Settings view shows
 * them (docs/design/settings/README.md §4.2; mirrors src/loop/types.ts
 * PortfolioSettings without Autopilot, which keeps its own switch). Keys are
 * never sent: each is only set or not.
 */
export interface PortfolioSettings {
  /** New cards wait for one digest per window; 0 sends one per tick. */
  digestEveryMinutes: number;
  /** Pings that can wait are held from 10 PM to 7 AM. Absent from an older host. */
  quietNights?: boolean;
  triage?: boolean;
  /** Agents' steps start without a press, except deploys (src/loop/selfStart.ts). */
  startSteps?: boolean;
  /** Which news pings the operator (src/loop/pingKinds.ts). Absent from an older host. */
  pings?: PingChoices;
  /** Where pings link to; null when unset. */
  appUrl: string | null;
  push: {
    ntfy: { enabled: boolean; server: string; topic: string | null; keySet: boolean };
    pushover: { enabled: boolean; keysSet: boolean };
    discord: { enabled: boolean; channel: string | null };
  };
  /** The private file push keys are read from. */
  secretsFile: string;
  /** Why the keys couldn't be read, else null. */
  keysProblem: string | null;
  /** The coding agents workers run on. Absent from an older host. */
  agents?: AgentSettingsView;
  /** Each persona's shown name (Settings › Agent names); the id never changes. Absent from an older host. */
  personaNames?: PersonaNameRow[];
}

/** One "Agent names" row (mirror src/loop/types.ts PersonaNameRow). */
export interface PersonaNameRow {
  id: PersonaId;
  role: string;
  defaultName: string;
  name: string;
}

/** Longest display name (mirror src/loop/personas.ts PERSONA_NAME_MAX). */
export const PERSONA_NAME_MAX = 24;

/** One file group's Way state (mirror src/projects/wayDrift.ts WayFileDriftStatus). */
export type WayFileState = "match" | "differs" | "missing" | "unknown";

/** One project's Arcadia Way state (mirror src/projects/wayDrift.ts WayDriftReport). */
export interface WayProject {
  projectId: string;
  projectName: string;
  repoPath: string | null;
  status: "current" | "stale" | "unknown";
  files: { constitution: WayFileState; agentsRegion: WayFileState; continuationProtocol: WayFileState; guidanceResources: WayFileState; instructionBudget: WayFileState; projectFiles: WayFileState };
  upgradePolicy: string | null;
  arcadiaSource: boolean;
  /** The last time Arcadia brought it up to date, or tried to. Absent from an older host. */
  update?: { at: string; status: string; detail: string; pullRequestUrl: string | null } | null;
  /** Why a stale project isn't getting updates, or null. */
  updateProblem?: string | null;
}

/** The Arcadia Way report: exactly what `arcadia way` prints (src/loop/way.ts wayReport). */
export interface WayStatus {
  projects: WayProject[];
  totals: { projects: number; current: number; stale: number; unknown: number };
  /** Registries or project files that couldn't be read: the list may be incomplete. */
  problems: string[];
  /** Arcadia keeping projects up to date by itself: when it last looked, and why it was held. Absent from an older host. */
  automatic?: { checkedAt: string | null; problem: string | null };
}

/** The same labels `arcadia way` prints (src/commands/way.ts FILE_LABELS). */
export const WAY_FILE_LABELS: Record<keyof WayProject["files"], string> = {
  constitution: "CONSTITUTION.md",
  agentsRegion: "AGENTS.md region",
  guidanceResources: "Indexed agent guidance",
  instructionBudget: "Instruction delivery budget",
  continuationProtocol: "docs/agent-continuation-protocol.md",
  projectFiles: "The project's own files (PROJECT.md, .arcadia/, docs/notes-to-self.md)"
};

/** What drifted, as `arcadia way` words it: "AGENTS.md region (differs), …". */
export function wayDrifted(project: WayProject): string[] {
  // The report's own key order, as the CLI walks it.
  return (Object.keys(project.files) as (keyof WayProject["files"])[])
    .filter((key) => project.files[key] !== "match")
    .map((key) => `${WAY_FILE_LABELS[key]} (${project.files[key]})`);
}

/** Mirrors src/loop/types.ts AGENT_SPLITS. */
export const AGENT_SPLITS = ["in-order", "take-turns"] as const;
export type AgentSplit = (typeof AGENT_SPLITS)[number];

/** Which coding agents workers run on: the ones that are on, first choice first (mirror src/loop/types.ts). */
export interface AgentSettings {
  order: string[];
  split: AgentSplit;
  /** Each agent's default model and effort, for new tasks and for Rowan; absent: its own default. null clears them. */
  models?: Record<string, AgentModelDefaults> | null;
}

/** A model (light, standard, heavy, or the agent's own model name) and an effort; unset fields: the agent's default (mirror src/loop/types.ts). */
export interface ModelChoice {
  model?: string;
  effort?: string;
}

export interface AgentModelDefaults {
  tasks?: ModelChoice;
  rowan?: ModelChoice;
}

export interface AgentSettingsView extends AgentSettings {
  available: {
    id: string;
    label: string;
    problem: string | null;
    limitedUntil: string | null;
    /** What it offers, for the model and effort pickers; absent when it takes no choice. */
    models?: { offered: string[]; efforts: string[]; sizes: Record<"light" | "standard" | "heavy", string> };
  }[];
}

/** One portfolio Settings row's save (LoopApi.updatePortfolioSettings). Keys never travel here. */
export interface PortfolioSettingsPatch {
  digestEveryMinutes?: number;
  quietNights?: boolean;
  triage?: boolean;
  /** Agents' steps start without a press, except deploys (src/loop/selfStart.ts). */
  startSteps?: boolean;
  /** Only the kinds given change. */
  pings?: Partial<PingChoices>;
  appUrl?: string | null;
  ntfy?: { enabled?: boolean; server?: string; topic?: string };
  pushover?: { enabled?: boolean };
  discord?: { enabled?: boolean; channel?: string | null };
  agents?: AgentSettings;
  /** Display names by persona id, saved on their own; null goes back to the shipped name. */
  personaNames?: Partial<Record<PersonaId, string | null>>;
}

/** Mirrors src/loop/types.ts DIGEST_MAX_MINUTES. */
export const DIGEST_MAX_MINUTES = 1_440;

export interface LoopModule {
  id: string;
  title: string;
  /** Repo-relative path of the module's doc, if any. */
  doc?: string;
}

export type ProposalStatus = "exploring" | "promoted" | "dropped";

export interface LoopProposal {
  id: string;
  /** null: not filed under a module yet. */
  moduleId: string | null;
  title: string;
  body: string;
  status: ProposalStatus;
  planId: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type PlanStatus = "draft" | "approved" | "paused" | "done";

export interface LoopPlan {
  id: string;
  moduleId: string | null;
  title: string;
  outcome: string;
  /** The plan's own "Done when" checks (src/loop/types.ts); absent on older plans. */
  acceptance?: string[];
  status: PlanStatus;
  proposalId: string | null;
  priority: number;
  approvedAt: string | null;
  /** Where the plan came from; "conversation" holds the work the operator asked for in the Project's conversation. */
  source?: { kind: "governed-plan"; path: string; slug: string } | { kind: "board" } | { kind: "pr-flow" } | { kind: "conversation" } | { kind: "coordinator" } | null;
  /** What was asked for that this plan doesn't deliver (src/loop/notBuilt.ts). */
  leavesOut?: string[];
  /** Planned against actual, written when the plan closes (src/loop/closeout.ts); absent on open and older plans. */
  closeout?: PlanCloseout;
  createdAt?: string;
  updatedAt?: string;
  /** On the back burner (src/loop/planBurner.ts): out of the queue and Focus, starting nothing, until it comes back. */
  parked?: PlanParked | null;
  parkedTimes?: number;
  cameBack?: BoardCameBack | null;
}

export type { PlanParked, PlanWake } from "../../../../src/loop/planBurner.ts";
import type { PlanParked } from "../../../../src/loop/planBurner.ts";

/** Where a failure lives (copies src/loop/types.ts). */
export type FailureCause = "code" | "spec" | "intent" | "blocked";

/** One "Done when" line and what the worker found when it checked it (copies src/loop/types.ts). */
export interface CriterionCheck {
  criterion: string;
  met: "yes" | "partly" | "no";
  evidence: string;
}

/** A worker's planned-against-actual account of one attempt (copies src/loop/types.ts). */
export interface WorkReport {
  checks?: CriterionCheck[];
  concerns?: string[];
  deviations?: string[];
  decisions?: string[];
  deferred?: string[];
  /** Project skills it created or updated in its pull request. */
  skills?: SkillChange[];
}

/** A project skill a worker wrote (copies src/loop/types.ts). */
export interface SkillChange {
  name: string;
  action: "created" | "updated";
  summary: string;
}

/** A worker's doubts about finished work: concerns, or a criterion it checked and didn't fully meet (src/loop/closeout.ts hasConcerns). */
export function hasDoubts(report: WorkReport | undefined): boolean {
  return (report?.concerns?.length ?? 0) > 0 || (report?.checks ?? []).some((check) => check.met !== "yes");
}

export type CloseoutCheck = { criterion: string; met: CriterionCheck["met"] | "unchecked"; evidence: string };

/** A finished plan's planned-against-actual record (copies src/loop/types.ts). */
export interface PlanCloseout {
  closedAt: string;
  headline: string;
  checks: CloseoutCheck[];
  steps: { taskId: string; title: string; status: "done" | "skipped"; checks: CloseoutCheck[]; concerns: string[]; deviations: string[]; links: string[] }[];
  concerns: string[];
  decisions: string[];
  deferred: string[];
  /** What was asked for and isn't built (src/loop/notBuilt.ts). */
  notBuilt?: string[];
  skills?: SkillChange[];
  proposalIds: string[];
}

export type PlanMove = "up" | "down" | "top";
export const PLAN_MOVES: readonly PlanMove[] = ["up", "down", "top"];

/** The loop's caps on a draft plan (src/loop/model.ts PLAN_LIMITS, MAX_PLAN_STEPS); a test keeps the two equal. */
export const PLAN_DRAFT_LIMITS = { title: 200, outcome: 500, line: 300, checks: 6, criteria: 8, steps: 12 } as const;

/** A whole draft plan, as the coordinator writes it (LoopApi.draftPlan). */
export interface PlanDraft {
  title: string;
  outcome: string;
  acceptance: string[];
  /** size: the coordinator's proposed T-shirt size (XS, S, M, L, XL); the operator may change it. */
  steps: { title: string; acceptance: string[]; persona?: PersonaId | null; size?: "XS" | "S" | "M" | "L" | "XL" | null }[];
  inOrder?: boolean;
}

/** Where a saved plan goes (src/loop/savePlan.ts PLACEMENTS). */
export type PlanPlacement = "draft" | "queued" | "first" | "back-burner";

/**
 * A plan saved from a chat and placed in one write (LoopApi.savePlan, the
 * operation behind `arcadia loop save-plan`). Steps may be the operator's own
 * (owner "operator", with instructions instead of criteria). Queueing needs
 * the operator's own words; without them the plan is saved as a draft.
 */
export interface PlanSave {
  plan: {
    title: string;
    outcome: string;
    acceptance: string[];
    steps: { title: string; acceptance?: string[]; persona?: PersonaId | null; size?: "XS" | "S" | "M" | "L" | "XL" | null; owner?: "agent" | "operator"; instructions?: (string | BoardInstruction)[] }[];
    inOrder?: boolean;
  };
  /** wake: the back burner's way back ({kind: "date", on} | {kind: "after", plan} | {kind: "room"} | {kind: "someday"}). */
  place: { to: PlanPlacement; wake?: unknown; comesBackAs?: "draft" | "queued"; why?: string };
  operatorWords?: string | null;
}

/** What a save did: the plan, its link in the operator app and the reply to read back (times in Pacific). */
export interface PlanSaved {
  plan: LoopPlan;
  created: boolean;
  /** Why it stayed a draft instead of queued; null when it went where asked. */
  heldAsDraft: string | null;
  link: string | null;
  reply: string[];
}

/**
 * The operator's revision of a draft plan (LoopApi.revisePlan): its new "Done
 * when" and its steps in their new order, each named by id with its title and
 * criteria. A step left out is withdrawn.
 */
export interface PlanRevision {
  acceptance: string[];
  steps: { id: string; title: string; acceptance: string[] }[];
}

/** Where a design stands: Iris exploring, choices waiting for the operator, chosen, built. */
export type DesignState = "exploring" | "choosing" | "chosen" | "built";

/** One design: a folder under the Project's docs/design/ (server/designs.ts). */
export interface DesignEntry {
  slug: string;
  /** Repo-relative path of its doc, opened as a doc sheet. */
  path: string;
  title: string;
  state: DesignState;
  /** One line of what it is. */
  summary: string;
  /** Its first picture, in the workspace asset store; null when it has none. */
  image: { project: string; key: string } | null;
  /** The plan built from it, when its front matter names one. */
  planId: string | null;
  updatedAt: string | null;
}

/** What the plan card's Start did. */
export interface PlanStart {
  plan: LoopPlan;
  /** The step that started now, or null with a note saying why none did. */
  taskId: string | null;
  note: string | null;
}

export type TaskStatus = "ready" | "running" | "needs-you" | "done" | "failed" | "skipped";

export interface TaskAttempt {
  quietSchedule?: true;
  id: string;
  persona: PersonaId;
  workerId?: string | null;
  startedAt: string;
  endedAt: string | null;
  outcome: "done" | "needs-you" | "failed" | null;
  summary: string | null;
  /** URLs the worker produced: PRs, artifacts, logs. */
  links: string[];
  launchedBy?: "loop" | "operator" | "help";
  /** The operator app's key for the press that claimed this attempt (src/loop/types.ts). */
  requestKey?: string;
  /** A shared-host release the loop drives without a worker session (src/loop/types.ts). */
  hostDeploy?: { phase: "waiting" | "executing" | "checking-app" };
  /** The worker's own session id, when the launcher kept one (src/loop/types.ts). */
  sessionId?: string | null;
  /** The attempt whose session this one continued (the operator's Resume). */
  resumedFrom?: string;
  /** The worker's planned-against-actual account; absent when it gave none. */
  report?: WorkReport;
  /** Where a failed attempt's problem lives, in the worker's judgement. */
  cause?: FailureCause;
  /** The stopped attempt this one took over from, when a full session was replaced (src/loop/types.ts). */
  contextFrom?: string;
  /** No fresh session could take the work over: what is safe and what isn't known. */
  handoffFailed?: { saved: string[]; uncertain: string[] };
}

/** One entry of a worker's session (copies src/loop/session.ts). */
/** One tool call in a session: what it touched, and what it said back (trimmed), when it did. */
export interface SessionStep {
  tool: string;
  target: string | null;
  output?: string;
  failed?: true;
}

export type SessionEntry =
  | { kind: "brief"; text: string; at: string | null }
  | { kind: "said"; text: string; at: string | null }
  | { kind: "text"; text: string; at: string | null }
  | { kind: "tools"; steps: SessionStep[]; at: string | null }
  | { kind: "outcome"; outcome: { kind: "done" | "needs-you" | "failed"; summary: string; links?: string[] }; at: string | null };

/**
 * The operator's words to a running worker (src/loop/notes.ts): queued until
 * the worker reads them after its next step, then delivered; missed when the
 * worker ended first. Only a queued note can be edited or deleted.
 */
export interface TaskNote {
  id: string;
  text: string;
  /** When it was sent. */
  at: string;
  state: "queued" | "delivered" | "missed";
}

/** A task's worker session, read from the agent's own transcript. */
export interface TaskSession {
  project: string;
  taskId: string;
  persona: PersonaId;
  attemptId: string;
  sessionId: string;
  running: boolean;
  /** False when the transcript can't be found on this host. */
  found: boolean;
  entries: SessionEntry[];
  truncated: boolean;
  /** Why Resume is refused right now, or null when it would start. */
  resumeRefusal: string | null;
  /** Notes the operator sent while the worker ran. Absent on a host that can't list them. */
  notes?: TaskNote[];
  /** The worker's own to-do list as it last stood (src/loop/session.ts); absent when it kept none. */
  checklist?: ChecklistItem[];
}

/** One line of a worker's own to-do list (copies src/loop/session.ts). */
export interface ChecklistItem {
  text: string;
  state: "done" | "doing" | "todo";
}

/** How far a running worker is through its own to-do list (copies src/loop/session.ts). */
export interface TaskProgress {
  done: number;
  total: number;
  /** The item it is on now, in its own words, or null. */
  now: string | null;
}

export interface LoopTask {
  id: string;
  scheduleId?: string;
  planId: string;
  title: string;
  acceptance: string[];
  /** "operator": the operator's own step (src/loop/types.ts); no worker starts for it. Absent is an agent's. */
  owner?: "agent" | "operator";
  /** An operator step's instructions. */
  instructions?: BoardInstruction[];
  persona: PersonaId;
  status: TaskStatus;
  dependsOn: string[];
  order: number;
  attempts: TaskAttempt[];
  openCardId: string | null;
  /** The operator's own words that asked for it, when it came from the Project conversation. */
  ask?: string;
  conversationIdea?: { messageId: string; context: string };
  /** Where the loop made it from ("places:detect" is Detect services; src/loop/types.ts). */
  sourceId?: string | null;
  /** The Focus Board step it came from (src/loop/types.ts); a DEPLOY- step is launched by the operator, never by the loop. */
  boardCode?: string | null;
  /** The operator chose to leave it for now (src/loop/hold.ts): no worker starts until they start it. */
  onHold?: { at: string; choice: string };
  /** Taken out of its plan (src/loop/types.ts): it never runs again. */
  withdrawn?: boolean;
  /** Rough T-shirt size for velocity (src/loop/velocity.ts); absent or null is unsized. */
  size?: "XS" | "S" | "M" | "L" | "XL" | null;
  /** When its work merged, or it finished without a pull request (src/loop/types.ts); absent otherwise. */
  mergedAt?: string | null;
  /** PR URLs opened and not merged yet (src/loop/types.ts); absent on older records. */
  pendingMerges?: string[];
  /** A running worker's progress through its own to-do list; added by the host on read, absent when it keeps none. */
  progress?: TaskProgress;
  /** When a running worker last wrote to its transcript; added by the host on read, absent when unknown. */
  activeAt?: string;
  /** What a running worker last wrote, one line; added by the host on read, absent when unknown. */
  lastOutput?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface LoopProject {
  slug: string;
  title: string;
  repoPath: string;
  /** Repo-relative path of the docs index, normally docs/INDEX.md. */
  memoryIndex: string;
  settings: LoopSettings;
  /** Links Arcadia found itself (its GitHub repo, the Lab's share address); never stored. Absent from older hosts. */
  found?: FoundLink[];
  /** Development services this host can start from a tap (contract/devServices.ts); absent or empty: none. */
  launchers?: DevLauncherInfo[];
  modules: LoopModule[];
  proposals: LoopProposal[];
  plans: LoopPlan[];
  tasks: LoopTask[];
}

/** fix-it: a broken setup; no options. Arcadia closes it when its check passes; the operator may answer "fixed" (checked again at once) or "check-wrong" (mirror src/loop/types.ts). */
export type CardKind = "needs-you" | "done" | "failed" | "fix-it" | "product-outage";

export type FixItCheckId = "claude-signin" | "github-token" | "github-jobs" | "ntfy" | "tailnet";

/** A fix-it card's one action (mirror src/loop/types.ts FixItAction). */
export type FixItAction =
  | { kind: "copy"; lead: string; text: string }
  | { kind: "settings"; label: string; row: "push"; field: "ntfy" }
  | { kind: "link"; label: string; url: string };

/** What broke, what it blocks, its one action and its check (mirror src/loop/types.ts FixIt). */
export interface FixIt {
  check: FixItCheckId;
  cause: string;
  blocks: string[];
  action: FixItAction;
  closesWhen: string;
  command: string;
  output: string;
  firstSeenAt: string;
  checkedAt: string;
  /** On a card raised again soon after the operator said it was fixed: when they said so. */
  saidFixedAt?: string;
  /** On a card the operator called a wrong check: when the check next passed. */
  passedAt?: string;
}

export interface CardOption {
  id: string;
  label: string;
  consequence: string;
}

export interface CardAnswer {
  /** null when an informational card is acknowledged without an option. */
  optionId: string | null;
  note: string | null;
  answeredAt: string;
  /** "arcadia" closes a question nobody can act on any more (a worker's question after it ended); it allows nothing. */
  by: "operator" | "arcadia";
  /** Only on a "Start it?" answer the host couldn't carry out: why each plan stayed a draft (mirror src/loop/types.ts). */
  refused?: string[];
}

/**
 * Evidence a card shows, so the operator sees what it is about (mirror
 * src/loop/types.ts CardArtifact). Files are names the card owns; get a
 * picture's address with OperatorSource.artifactUrl.
 */
export type CardArtifact =
  | { kind: "image"; file: string; alt: string; caption?: string }
  | { kind: "compare"; before: string; after: string; alt: string; caption?: string }
  | { kind: "icons"; items: CardIcon[]; caption?: string }
  | { kind: "link"; url: string; title: string; caption?: string };

export interface CardIcon {
  label: string;
  file: string;
  alt: string;
}

export interface DecisionCard {
  /** The host's material request revision, used when submitting a reviewed choice. */
  selectionRevision?: string;
  wait?: {
    id: string;
    startedAt: string | null;
    elapsedMs: number | null;
    eligibleMs: number | null;
    assistanceTimingReady: boolean;
  };
  /** Help over time while this request waits (REQ-06). Read-only. */
  help?: HelpProjection;
  id: string;
  project: string;
  taskId: string | null;
  kind: CardKind;
  questionKey: string;
  title: string;
  body: string;
  /** URLs; the UI names them (see src/design/links.ts). */
  links: string[];
  /** What the card is about, shown above the options. Absent on older cards. */
  artifacts?: CardArtifact[];
  /** Empty for informational done/failed cards. */
  options: CardOption[];
  recommended: string | null;
  /** The ask in everyday words (mirror src/loop/plain.ts). Absent on older cards: show the card's own words. */
  plain?: PlainAsk;
  /** Only on a fix-it card. */
  fixIt?: FixIt;
  createdAt: string;
  batchId: string | null;
  answer: CardAnswer | null;
}

/** routine and check may be pre-allowed one day; always-ask and never-routine never are. */
export type PlainTier = "routine" | "check" | "always-ask" | "never-routine";

/** An ask in everyday words: one sentence, the four facts, a tier and the safe pick (mirror src/loop/plain.ts PlainAsk). */
export interface PlainAsk {
  sentence: string;
  happens: string;
  undo: string;
  cost: string;
  seenBy: string;
  tier: PlainTier;
  /** The safe pick's words, and the option it means when the card has one. */
  safe: { label: string; optionId: string | null };
  /** The worker's exact request, carried apart from the card's prose and shown whole above the options. */
  request?: string;
  /** How much could go wrong, in a word and a reason ("Low: …"). On worker asks. */
  risk?: string;
  /** Why this reached the operator instead of auto mode. On worker asks. */
  why?: string;
}

export interface CardBatch {
  id: string;
  createdAt: string;
  cardIds: string[];
  headline: string;
}

/* ---------- The Focus Board (mirror src/loop/board.ts) ---------- */

/** agent: a worker can do it. agent-mac: it needs the Mac's own tools. you: only the operator can. */
export type BoardStepKind = "agent" | "agent-mac" | "you";

/** One line of a "you" step's instructions. */
export interface BoardInstruction {
  text: string;
  recommendation?: string;
  reason?: string;
  /** Something to type or paste, shown with a Copy button. */
  command?: string;
  /** https URL of where to do it. */
  link?: string;
  /** Rough minutes of the operator's time. */
  minutes?: number;
  /** How to tell it worked. */
  check?: string;
  /** How to undo it. */
  undo?: string;
  /** What to have to hand before starting it. */
  materials?: string[];
  /** A message this part asks the operator to send, written for them. Arcadia never sends it. */
  message?: StepMessage;
}

export type { StepMessage } from "../../../../src/loop/types.ts";
import type { StepMessage } from "../../../../src/loop/types.ts";

/** A pull request as the board's last refresh read it. */
export interface BoardPrState {
  url: string;
  repo: string;
  number: number;
  title: string | null;
  state: "open" | "draft" | "merged" | "closed" | "unknown";
  checks: "passing" | "failing" | "pending" | "none" | "unknown";
  mergeable: "clean" | "conflicts" | "unknown";
  mergedAt: string | null;
  error?: string;
}

export interface BoardTaskState {
  id: string;
  status: TaskStatus;
  persona: PersonaId;
  /** PR URLs opened and not merged yet. */
  pendingMerges: string[];
  openCardId: string | null;
  attempts: number;
  last: TaskAttempt | null;
  /** A failure that isn't the operator's to unblock (src/loop/notYours.ts): Arcadia is trying it again, its sandbox stopped it, it was stood down, or he accepted it. */
  notYours?: "sandbox" | "stood-down" | "accepted" | "recovering" | null;
}

export interface BoardStep {
  /** First named step still held up by this one, from the live plan. */
  frees?: string;
  selectionRevision?: string;
  code: string;
  project: string;
  group: string;
  kind: BoardStepKind;
  title: string;
  detail: string;
  minutes?: number;
  acceptance?: string[];
  persona?: PersonaId;
  allowTools?: string[];
  /** Agent steps: the operator step in the same project this one prepares, as its own separately launched step. */
  prepares?: string;
  instructions?: BoardInstruction[];
  taskId?: string | null;
  /** A plan's operator step the loop put here when its turn came: that plan step's task id. */
  planTask?: string | null;
  /** Rowan's one look at a missing recommendation or time, marked as Arcadia's estimate (src/loop/stepEstimate.ts). Absent from older hosts. */
  estimate?: import("../../../../src/loop/stepEstimate.ts").StepEstimate;
  /** Verified elapsed and eligible time for a cardless Operator plan step. */
  wait?: Pick<import("../../../../src/loop/waitClock.ts").WaitTiming, "elapsedMs" | "eligibleMs">;
  /** Help over time while this step waits (REQ-06): completed work, proposals and what is still the operator's. Read-only. */
  help?: HelpProjection;
  /** The operator added it themselves (src/loop/ownStep.ts). */
  own?: true;
  doneAt?: string | null;
  checked?: number[];
  /** When the host last changed `checked` (absent from older hosts). */
  checkedAt?: string;
  /** Pull request URLs this step is about. */
  prs?: string[];
  /** Who marked it done: the operator, a refresh that saw its pull requests merge, or the operator letting it go. */
  doneBy?: "operator" | "merged" | "deployed" | "let-go" | null;
  keepOpen?: boolean;
  /** What the last refresh read about the step's pull requests (its own and its task's). */
  live?: { prs: BoardPrState[]; readAt: string } | null;
  /** On the back burner, and how it comes back (docs/design/back-burner/README.md). */
  parked?: BoardParked | null;
  /** How many times it has been parked. */
  parkedTimes?: number;
  /** When and why it last came back by itself. */
  cameBack?: BoardCameBack | null;
  /** Let go: it sits in Done as "let go". */
  letGo?: { at: string; why?: string } | null;
  /** Earlier wordings, newest last, kept when the coordinator rewrote the step. */
  revisions?: { at: string; by: string; why: string; title: string; detail: string; instructions?: BoardInstruction[] }[];
  /** The launched task, read live from the loop; null until launched. */
  task: BoardTaskState | null;
  /** On a launch's answer only: the attempt this very press claimed, or recovered by its key. Never the newest attempt by inference. */
  launchReceipt?: LaunchReceipt;
}

/** The host's receipt for one press: the task and attempt it claimed, and whether a repeat recovered it. */
export interface LaunchReceipt {
  taskId: string;
  attemptId: string;
  recovered: boolean;
}

/** The back burner's shapes are the loop's own (pure, shared): src/loop/backBurner.ts. */
export type { BoardCameBack, BoardParked, ParkWake } from "../../../../src/loop/backBurner.ts";
export type { AgentCoverage, DirectSessionView, DirectSessionsView, SessionAgent, SessionLink, SessionState } from "../../../../src/loop/directSessions.ts";
export type { SessionGlance, SessionsNow } from "../../../../src/loop/sessionsNow.ts";
export type { HandoffWhy, SessionHandoff, SessionKind, SessionRow, SessionRowState, SessionsHours, SessionsView, StuckWork } from "../../../../src/loop/sessionsView.ts";
import type { SessionsNow } from "../../../../src/loop/sessionsNow.ts";
import type { SessionsHours, SessionsView } from "../../../../src/loop/sessionsView.ts";
import type { DirectSessionsView, SessionAgent, SessionLink } from "../../../../src/loop/directSessions.ts";
import type { BoardCameBack, BoardParked, ParkWake } from "../../../../src/loop/backBurner.ts";

/**
 * What markStep changes on a step. `park` puts it on the back burner with how
 * it comes back (null brings it back); `letGo` moves it to Done as "let go".
 */
export interface StepPatch {
  expectedRevision?: string;
  done?: boolean;
  /** The whole list of ticked parts (older callers). Prefer `tick`: it can't undo another device's ticks. */
  checked?: number[];
  /** One part ticked or unticked, applied to the host's latest ticks. */
  tick?: { index: number; checked: boolean };
  /**
   * `group` parks the step's open group mates too, all or none. `sentPart` says the operator sent
   * that part's message: the step waits for the reply until its date, which isn't putting it off.
   */
  park?: { wake: ParkWake; why?: string; group?: boolean; sentPart?: number } | null;
  letGo?: { why?: string };
  /** Puts the step's previous wording back, on its own. */
  restoreWording?: boolean;
}

/** New words for a board step (OperatorSource.reviseStep); fields left out stay as they are. */
export interface StepRevisionInput {
  title?: string;
  detail?: string;
  instructions?: BoardInstruction[];
  /** Why, in one sentence, kept with the earlier version. */
  why: string;
}

export interface BoardProject {
  slug: string;
  title: string;
  goal: string;
  /** One sentence when the outside world already has what the goal asks for (src/loop/appStore.ts). */
  goalMet?: string;
  stand: string[];
  /** owner/name on GitHub. */
  repo?: string;
  /** Registered with the loop, so its agent steps can launch. */
  registered: boolean;
}

/** The answer to setUpProject. */
export type ProjectSetUp =
  | { state: "registered"; slug: string; title: string; path: string; shown: string; already: boolean }
  | { state: "choose"; slug: string; title: string; repo: string | null; candidates: { path: string; shown: string }[]; reason: string };

export interface Board {
  title: string;
  /** When the board's words (each project's "where it stands") were last read from the repos. */
  asOf: string | null;
  updatedAt: string | null;
  /** When the steps' pull requests were last read from GitHub. */
  refreshedAt: string | null;
  /** Why the last refresh couldn't read GitHub at all, if it couldn't. */
  refreshError: string | null;
  unavailable?: string;
  /** Whether this host refreshes the board (ARCADIA_BOARD_REFRESH=1), how often, and why not. */
  refresh: { on: boolean; reason: string | null; everyMinutes: number | null };
  projects: BoardProject[];
  steps: BoardStep[];
  /** The loop's OFF switch is set: nothing launches. */
  killed: boolean;
  /** Whether this host lets Launch start workers (ARCADIA_BOARD_LAUNCH=1), and why not. */
  launch: { on: boolean; reason: string | null };
  /** Steps arrive prepared (ARCADIA_PREPARED_STEPS=1): messages to share and wording to put back. Off or absent: neither shows. */
  preparedSteps?: boolean;
  /** Groups of the operator's steps set aside, off `steps` and kept, each with its one line (src/loop/setAside.ts). Absent when none, and from older hosts. */
  asides?: AsideGroup[];
  /** Groups Arcadia suspects are out of date: one question each, nothing removed until answered. Absent when none. */
  asideAsks?: AsideAsk[];
}

export type { AsideAsk, AsideGroup, AsideReason, AsideScope } from "../../../../src/loop/setAside.ts";
import type { AsideAsk, AsideGroup, AsideReason, AsideScope } from "../../../../src/loop/setAside.ts";

/** What setAsideSteps, bringBackSteps and answerAsideAsk did: the group and its one line. */
export interface AsideReceipt {
  key: string;
  codes: string[];
  line: string;
}

/* ---------- App-owned shapes (not in the loop) ---------- */

/**
 * A brand layer for a portfolio or Project. DESIGN.md §4: only the accent,
 * tint, mark and name are themeable. accent-ink / accent-text are derived.
 */
export interface Brand {
  name: string;
  /** sRGB hex, #rrggbb. */
  accent: string;
  /** Alpha 0..0.08 for the panel cast; the hue is the accent's. Omit for none. */
  tintAlpha?: number;
  /** A single emoji or an inline SVG path (24x24 viewBox, one colour). */
  mark: { kind: "emoji"; value: string } | { kind: "path"; d: string };
  /** The room's sky (docs/design/themes/README.md), a name from design/rooms.ts; omit for the Mars sol. */
  sky?: string;
}

export interface Portfolio {
  id: string;
  title: string;
  brand: Brand | null;
  projects: ProjectSummary[];
}

/**
 * Velocity (mirror src/loop/velocity.ts; docs/design/velocity/README.md):
 * planned and merged T-shirt points per day for the last 7 days in the
 * operator's time zone, this week against the 7 days before.
 */
export interface VelocityDay {
  /** YYYY-MM-DD in the view's time zone. */
  day: string;
  planned: number;
  merged: number;
  plannedTasks: number;
  mergedTasks: number;
  unsizedPlanned: number;
  unsizedMerged: number;
}

export interface VelocityWeek {
  planned: number;
  merged: number;
  plannedTasks: number;
  mergedTasks: number;
  unsized: number;
}

export interface VelocityView {
  /** The Project's slug, or null for the portfolio. */
  project: string | null;
  title: string;
  timeZone: string;
  today: string;
  /** The last 7 days, oldest first, ending today. */
  days: VelocityDay[];
  thisWeek: VelocityWeek;
  lastWeek: VelocityWeek;
  change: { planned: number; merged: number };
  /** False when nothing planned or merged this week has a size: the view counts tasks instead. */
  sized: boolean;
  unsizedTasks: { project: string; taskId: string; title: string }[];
  /** How this week's work got done. Absent from an older loop: the view says delivery is unavailable. */
  delivery?: VelocityDelivery;
}

/** One task whose work landed this week (mirror src/loop/velocity.ts CompletedWork). */
export interface CompletedWork {
  project: string;
  taskId: string;
  title: string;
  /** Null when unsized. */
  points: number | null;
  requestedAt: string;
  completedAt: string;
  leadMs: number;
  agentMs: number;
  operatorMs: number;
  otherMs: number;
  attempts: number;
  /** Null when not every attempt's usage was measured. */
  tokens: number | null;
}

/**
 * Delivery (mirror src/loop/velocity.ts VelocityDelivery): completions, queue
 * change, request-to-completion time, agent against operator wait, retries,
 * failures and measured usage. Nulls are unavailable, never zero; no targets.
 */
export interface VelocityDelivery {
  completed: CompletedWork[];
  queueChange: { tasks: number; points: number };
  leadMs: { median: number; longest: number } | null;
  wait: { agentMs: number; operatorMs: number; otherMs: number } | null;
  retries: number;
  failures: number;
  usage: { measured: number; of: number; tokensPerCompletion: number | null };
}

export interface PortfolioVelocity extends VelocityView {
  /** One view per Project, busiest first. */
  projects: VelocityView[];
}

/**
 * Releases that reached customers (mirror src/loop/releases.ts ReleaseWeeks)
 * and finished work that hasn't yet (mirror src/loop/finishedWaiting.ts).
 * One record on the host, read as it is: the room display or a future theme
 * reads this same shape. Facts only: no streak, score, target or reminder.
 */
export interface ReleaseLine {
  version: string;
  /** "app-store:<bundle id>" or "site:<address>". */
  channel: string;
  /** Where a customer finds it. */
  link: string;
  firstUsableAt: string;
  changes: string | null;
  health?: { at: string; failures: { label: string; reason: string }[] };
  /** Added later from public evidence, not read at the time. */
  addedLater?: true;
}

export interface ReleaseWeek {
  /** YYYY-MM-DD in the view's time zone, both included. */
  from: string;
  to: string;
  count: number;
  /** Every tracked product, with that week's releases (an empty list is a fact). */
  products: { slug: string; title: string; releases: ReleaseLine[]; unknown?: ReleaseLine[] }[];
}

export type WaitsOn = "operator" | "arcadia" | "outside";

export interface FinishedWaiting {
  project: string;
  product: string;
  title: string;
  waitsOn: WaitsOn;
  why: string;
  /** When it was finished (merged or sent), or null when nothing says. */
  since: string | null;
  /** The Focus Board step that carries it. */
  step: string;
  link: string | null;
}

export interface ReleasesView {
  timeZone: string;
  /** This week first (the last seven days, today included), then the four before. */
  weeks: ReleaseWeek[];
  /** Products that say nothing about their releases: not counted, never zero. */
  notTracked: { slug: string; title: string }[];
  /** Tracked products a place of which wasn't read last time, so a week may be missing some. */
  unread: { slug: string; title: string; channels: string[] }[];
  /** Finished, not yet with customers, oldest first. */
  waiting: FinishedWaiting[];
  customerPages?: { slug: string; title: string; pages: {
    label: string; url: string; text?: string; link?: string; last: { at: string; problem: string | null } | null;
  }[] }[];
}

/**
 * Whether people find, use and buy a live product (mirror
 * src/loop/productUsage.ts). Read from reports the host keeps; unknown is
 * never zero: a line is measured, not connected or unavailable, in words.
 */
export interface UsageSetup { page: string; access: string; keyPlace: string; minutes: number; command?: string }
export interface UsageWeek {
  start: string; end: string; value: number | null; count?: number;
  /** The provider worked it out from a sample, so it can be far off. */
  estimate?: true;
}
export type UsageMetric =
  | { state: "measured"; source: string; asOf: string; weeks: UsageWeek[]; stale: string | null; note: string | null }
  | { state: "not-connected"; why: string; setup?: UsageSetup; sourceIndex?: number }
  | { state: "unavailable"; source: string; asOf: string | null; why: string; sourceIndex?: number };
export type UsageKey = "visitors" | "installs" | "enquiries" | "sales" | "ratings";
/** Whether a live product's visits are counted; "counted" is checked against the daily report. */
export interface CountingView {
  choice: "counted" | "counted-elsewhere" | "not-counted" | "needs-choice";
  /** The choice and its check, short: "Counted, checked", "Not counted", "Needs a choice". */
  label: string;
  /** What it rests on: where, why, or what the report shows. */
  words: string;
  check: "confirmed" | "absent" | "no-visits" | "unknown" | null;
  source: string | null;
  asOf: string | null;
}
/** A site's own named events over the report's last seven days (names and counts only). */
export type UsageEvents =
  | { state: "measured"; source: string; asOf: string; start: string; end: string; events: { name: string; value: number | null }[]; stale: string | null }
  | { state: "not-connected" | "unavailable"; why: string; sourceIndex?: number };
export interface ProductUsageView {
  slug: string; title: string; live: boolean; lines: { key: UsageKey; label: string; metric: UsageMetric }[];
  changes?: string[];
  /** Absent from an older loop. */
  counting?: CountingView;
  events?: UsageEvents | null;
  /** The latest full daily report the host keeps (opened at usageReportPath); null when there is none. */
  fullReport?: { day: string | null } | null;
}
/** Counting for live products and sites a Project explicitly counts (src/loop/productUsage.ts siteCounting). */
export interface SiteCountingView { products: { slug: string; title: string; counting: CountingView; warnings?: string[] }[] }
/** The API path of a Project's latest full daily report (served sandboxed, never scripted). */
export const USAGE_REPORT_PATH = /^\/projects\/([a-z0-9][a-z0-9-]{0,63})\/usage\/report$/;
export const usageReportPath = (slug: string) => `${OPERATOR_API_PREFIX}/projects/${encodeURIComponent(slug)}/usage/report`;

/**
 * The New project flow (mirror src/loop/newProject.ts). Folders are browsed
 * only inside the host's projects root (its user's home folder by default).
 */
export interface FolderGit {
  repo: boolean;
  /** origin as owner/name when it is on GitHub. */
  github: string | null;
  /** origin's URL when it is somewhere else. */
  remote: string | null;
}

export interface FolderFacts {
  path: string;
  /** The path with the home folder written as ~. */
  shown: string;
  name: string;
  git: FolderGit;
  /** The Project already made from this folder, if any. */
  project: { slug: string; title: string } | null;
  theme: { accent: string; mark: string | null; name: string | null } | null;
  hasIndex: boolean;
  suggestion: { title: string; slug: string };
}

export interface FolderEntry {
  name: string;
  path: string;
  git: boolean;
  project: string | null;
}

export interface FolderListing {
  root: string;
  rootShown: string;
  folder: FolderFacts;
  parent: string | null;
  folders: FolderEntry[];
  truncated: boolean;
}

export interface NewProjectRequest {
  /** The folder to use, or with makeFolder the folder to make it in. */
  path: string;
  makeFolder?: string | null;
  title: string;
  slug: string;
  accent: string;
  /** One emoji, or empty. */
  mark: string;
  goal: string;
  startGit: boolean;
  /** owner/name to add as origin when the folder has none. */
  github?: string | null;
}

export interface NewProjectReport {
  slug: string;
  title: string;
  path: string;
  /** What was done, one plain sentence each. */
  did: string[];
}

/** A small projection for Focus, without transcripts, prompts or attempt history. */
export interface ActiveTask {
  id: string;
  title: string;
  persona: PersonaId;
  state: "working" | "stuck" | "review";
  startedAt?: string;
  pending: string[];
  progress?: TaskProgress;
  /** When the worker last did something (a host fact); absent when unknown. */
  activeAt?: string;
  /** The coding agent it runs on ("Claude Code", "Codex"); absent or null when unknown. */
  agent?: string | null;
  /** The model and effort it really runs on, in words ("gpt-6-luna, high effort"); absent or null when unknown. */
  ranOn?: string | null;
  /** The worker's session can be opened in the app (its attempt kept a session id). */
  session?: boolean;
  /** The worker's last written words, one line (a host fact); absent when unknown. */
  lastOutput?: string;
  /** Who started it: the loop, or the operator's own launch. */
  launchedBy?: "loop" | "operator" | "help";
  attemptId?: string;
}

export interface ActivityQuery {
  project?: string;
  agent?: string;
  hours: 1 | 24 | 168;
}

export interface ActivityEvent {
  id: string;
  at: string;
  project: string;
  title: string;
  taskId: string | null;
  cardId?: string;
  agent: string | null;
  kind: "started" | "progress" | "asked" | "answered" | "closed" | "failed" | "finished" | "waiting";
}

export interface ActivityHistory {
  asOf: string;
  events: ActivityEvent[];
  agents: string[];
  truncated: boolean;
}

/** Stopped work that isn't on a card of the operator's (copies src/loop/trouble.ts). */
export interface Trouble {
  taskId: string;
  title: string;
  /** `nobody`: nothing happens to it until the operator says so. */
  who: "arcadia" | "nobody";
  /** Arcadia's next try starts no sooner than this; absent when it may start at any pass. */
  nextAt?: string;
  /** A fresh worker could help, so "Try again" is worth offering. */
  canRetry: boolean;
}

/** A task whose latest attempt ended recently, for Activity's "Recent" list. Same projection rules as ActiveTask. */
export interface RecentTask {
  id: string;
  /** The plan it belongs to. Absent from older hosts. */
  planId?: string;
  title: string;
  persona: PersonaId;
  outcome: "done" | "needs-you" | "failed";
  startedAt: string;
  endedAt: string;
  /** The worker's own closing summary, its last output; null when it gave none. */
  summary: string | null;
  /** Pull requests and other links the attempt produced. */
  links: string[];
  session: boolean;
  agent?: string | null;
  /** The model and effort it really ran on, in words; absent or null when unknown. */
  ranOn?: string | null;
  launchedBy?: "loop" | "operator" | "help";
}

/** How much code a Project holds: the number of files in each of its separate parts, biggest first (server/projectSize.ts). */
export interface ProjectSize {
  parts: number[];
}

/** Derived, cheap to list. The app never computes status from raw records. */
export interface ProjectSummary {
  /** Null while it hasn't been measured, or can't be. Absent from older hosts. */
  size?: ProjectSize | null;
  activeTasks?: ActiveTask[];
  /** Tasks whose latest attempt ended in the last day, newest first (design/activeTasks.ts recentTasks). Absent from older hosts. */
  recentTasks?: RecentTask[];
  /** Work that stopped and isn't on a card, with who has it (src/loop/trouble.ts). Absent from older hosts. */
  troubles?: Trouble[];
  /** How often each stopped task has failed (design/activeTasks.ts triesOf). Absent from older hosts. */
  tries?: Record<string, number>;
  slug: string;
  title: string;
  brand: Brand | null;
  /** The address of the Project's own app icon (apps/web/server/projectIcon.ts), or null for the room mark. Absent from older hosts. */
  icon?: string | null;
  /** The one-sentence summary DESIGN.md §5 allows a screen. */
  summary: string;
  /** A wait must stay readable in full, including on compact tiles. */
  summaryIsWait?: boolean;
  unavailable?: string;
  health: Status;
  openCards: number;
  counts: Record<TaskStatus, number>;
  paused: boolean;
  lastActivityAt: string | null;
  /** Plans waiting for the operator's Start, and how many are running (Focus's plan lines). Absent from older hosts. */
  /**
   * Focus's plan lines: drafts waiting for Start, how many run, and the next
   * few in the queue (started plans with nothing running, in Autopilot's order).
   */
  plans?: { toStart: { id: string; title: string }[]; running: number; next?: { id: string; title: string; paused: boolean }[]; /** Plans finished, newest first: each a goal reached. At most five are named. */ finished?: { count: number; latest: { id: string; title: string; at: string }[] } };
  /** The last finished step's title and when it finished (design/plans.ts lastFinished), for Zen's "what finished". Absent from older hosts. */
  lastDone?: { title: string; at: string } | null;
  milestoneEvidence?: import("../../../../src/loop/visionTrace.ts").MilestoneEvidence;
  /** Plans here stopped at the operator's own step (src/loop/operatorSteps.ts stoppedAtYou); counted with open cards by design/attention.ts. Absent from older hosts. */
  yourSteps?: YourStep[];
}

/** A plan step of the operator's whose turn has come, and what waits on it (copies src/loop/operatorSteps.ts). */
export type YourStep = import("../../../../src/loop/operatorSteps.ts").StoppedAtYou;

/** DESIGN.md §3 status vocabulary. The UI maps every record state onto one. */
export type Status = "done" | "working" | "waiting" | "attention" | "blocked" | "failed" | "idle" | "unknown";

/** One conversation per Project, with its coordinator (Signal, later Relay). */
export type Speaker = { kind: "operator" } | { kind: "persona"; persona: PersonaId } | { kind: "system" };

/** Facts from a task record when the host finished the turn. */
export interface ReplyAssignment {
  id: string;
  title: string;
  persona: PersonaId;
  status: Status;
}

export type MessagePart =
  | { kind: "text"; text: string }
  /** A Card shown inline at the point it was raised. */
  | { kind: "card"; cardId: string }
  /** A reference to a record the operator can open. */
  | { kind: "ref"; ref: RecordRef }
  | { kind: "link"; url: string }
  /** What the operator was looking at when they asked ("Ask about this"); see contract/ask.ts. */
  | { kind: "about"; about: About }
  /** A host-issued offer to start work from the saved operator message. */
  | { kind: "start-idea"; messageId: string }
  /** A picture the operator pasted or uploaded, kept in the workspace asset store (asset:<project>/<key>), never in git. */
  | { kind: "picture"; project: string; key: string; type: string; alt: string }
  /** Learnings this message saved, proposed or was shaped by (contract/learned.ts); the room shows them as ✦ and ↺ marks. */
  | { kind: "learned"; marks: LearnedMark[] }
  /** What this message delivered: PRs, pictures, designs, reports (contract/outputs.ts). The room draws them under the message. */
  | { kind: "outputs"; items: Output[] }
  /**
   * Work one turn handed out, in order, with the host's facts at reply time.
   * Older replies carry only the IDs. A missing entry in assignments means
   * the host could not confirm that task's details.
   */
  | { kind: "started"; tasks: string[]; assignments?: ReplyAssignment[] };

/**
 * The item a message is about. The browser names it; the server reads the
 * rest (title, steps) from the board, card or task, so the coordinator never
 * relies on words the page sent.
 */
export type About =
  /** A Focus Board step; `at` is the instruction in focus (0-based), when the step has instructions. */
  | { kind: "step"; code: string; at?: number }
  | { kind: "card"; id: string }
  | { kind: "task"; id: string }
  /** A subject of the operator's own (a room thread they started), or General; see contract/threads.ts. */
  | { kind: "topic"; id: string };

export type RecordRef =
  | { kind: "module"; id: string }
  | { kind: "proposal"; id: string }
  | { kind: "plan"; id: string }
  | { kind: "task"; id: string }
  | { kind: "doc"; path: string };

export interface ConversationMessage {
  id: string;
  project: string;
  at: string;
  from: Speaker;
  parts: MessagePart[];
  /** The thread it belongs to (contract/threads.ts threadKey). Older messages have none; their thread is inferred when drawn. */
  about?: About;
  /** The thread it is drawn in (its key and title), filled by GET conversation for every message, older ones too. */
  thread?: { key: string; title: string };
  /** How the room filed an operator's message sent with no thread named (server/threadRoute.ts); absent when the operator named it. */
  route?: MessageRoute;
  /** On a moved operator message, the original location and exact messages transferred with it. */
  projectMove?: Pick<MessageMoved, "from" | "ids"> & { /** It had already been moved before this, so an Undo keeps what it came with. */ onward?: true };
  /** Receipt on a coordinator action note, tying a worker instruction to its originating message. */
  workerInstruction?: { messageId: string; taskId: string; attemptId: string; noteId: string };
}

export interface Persona {
  id: PersonaId;
  /** The name shown and spoken: the operator's choice in Settings, else the shipped one. */
  name: string;
  /** The shipped name (Rowan for rowan), so text written before a rename reads with the new one. Absent from an older host. */
  defaultName?: string;
  /** Registered role: lead, planner, plan-critic, implementer, code-reviewer, qa, researcher. */
  role: string;
  /** Plain-language job, e.g. "Investigator". */
  title: string;
  /** What the operator should expect from them, one sentence. */
  purpose: string;
}

export interface DocEntry {
  /** Repo-relative path. */
  path: string;
  title: string;
  /** From the index line, one sentence. */
  description: string;
  /** Grouping from the index's headings. */
  section: string;
  updatedAt: string | null;
  /** A draft report kept in the workspace (src/assets/reportRevisions.ts); its path is report:<name>. Absent for a repository doc. */
  report?: DocReport;
}

/**
 * A draft report's state, from the workspace store's own evidence: pending
 * (a delivery not verified yet), available (bytes match their hash) or
 * missing (the store lost them). Only available opens.
 */
export interface DocReport {
  state: "pending" | "available" | "missing";
  /** The latest available revision, or null when none has been. */
  revision: { number: number; sha256: string } | null;
  revisions: number;
  /** Why the state is what it is, in one plain line. */
  reason: string;
}

export interface DocsIndex {
  project: string;
  indexPath: string;
  entries: DocEntry[];
}

export interface DocBody {
  path: string;
  title: string;
  markdown: string;
  /** For a draft report: the revision these exact bytes are, verified against their hash. */
  revision?: { number: number; sha256: string; superseded: boolean };
}

/** System weather for the sky and status line (DESIGN.md §5, "Health overall"). */
export interface SystemWeather {
  health: Status;
  /** One plain sentence. */
  line: string;
  reasons: string[];
  at: string;
}

/**
 * The loop's own On/Off (`arcadia loop enable/disable`), as the app shows it.
 * On means the loop's ticks may start ready tasks; Focus Board launches are
 * the operator's presses and don't depend on it (the OFF switch does stop them).
 */
export interface LoopSwitch {
  on: boolean;
  /** config.json "enabled". */
  enabled: boolean;
  /** The OFF switch is set: nothing starts, hand launches included. */
  killed: boolean;
  /** The app's own process has ARCADIA_LOOP=1. Says nothing about separate tick runners. */
  flag: boolean;
  /** One plain sentence on what the state means right now. */
  line: string;
}

/** The sentence for a switch state. One place, for the loop adapter and the fixtures. */
export function loopSwitchLine(s: Omit<LoopSwitch, "line" | "on">): string {
  if (s.enabled && !s.killed) {
    return s.flag
      ? "On. Arcadia starts the next steps of approved plans by itself, within the caps."
      : "On. This app doesn't start work by itself, though (ARCADIA_LOOP isn't set for it); next steps start on their own only where `ARCADIA_LOOP=1 arcadia loop run` is running. Start still works.";
  }
  return s.killed
    ? "Off. The OFF switch is also set, so Start and Focus Board launches are stopped too. Turning Autopilot on clears it."
    : "Off. Nothing new starts by itself; press Start on a plan, or launch from the Focus Board.";
}

/**
 * The since-you-were-away digest (docs/design/calm/README.md §3.3-3.4, §6):
 * what merged since the operator's last visit, and what is stuck and what
 * needs them now. `since` is null when they haven't been away 30 minutes,
 * or folded it away with "Got it".
 */
export interface Digest {
  since: string | null;
  /** When the host composed it: what its "Got it" acknowledges through. Absent from older hosts. */
  at?: string;
  merged: DigestRow[];
  stuck: DigestRow[];
  needYou: DigestRow[];
}

/** One digest row: a card (needs you) or a task (stuck, merged). */
export interface DigestRow {
  /** "step": a plan stopped at the operator's own step; its id is the Focus Board code (brief only). */
  kind: "card" | "task" | "step";
  id: string;
  project: string;
  title: string;
  status: Status;
  /** When it merged, got stuck or was raised; null when the record doesn't say. */
  at: string | null;
  /** It happened after `since`. */
  new: boolean;
}

/**
 * The morning brief (docs/design/calm/README.md §3.6, src/design/brief.ts):
 * what needs the operator and what happened since they last looked (or
 * overnight). `spoken` is the headline and lines as one text, so the voice
 * says exactly what the screen shows.
 */
export interface Brief {
  /** When it was composed. */
  at: string;
  since: string;
  headline: string;
  lines: string[];
  spoken: string;
  /** Other scheduled results from this window, behind the short readout. */
  moreScheduled?: string[];
  needYou: DigestRow[];
  merged: DigestRow[];
  stuck: DigestRow[];
}

/** When the operator last looked at Focus, kept on the host so the phone and the laptop share it. */
export interface VisitMarks {
  lastSeenAt: string | null;
  /** The frozen start of this return's digest; null when there is none or it was folded away. */
  digestSince: string | null;
  /** The last "Got it" acknowledged the recap composed at this time; rows at or before it are read. */
  ackedThrough?: string | null;
}

/** The personas that take work from the conversation. */
export const TASK_WORKERS: readonly PersonaId[] = ["ellis", "mira", "iris", "nadia", "clara", "quinn"];

/* ---------- The source ---------- */

export interface ProposalDraft {
  moduleId: string | null;
  title: string;
  body: string;
}

/** One piece of work asked for in the conversation (mirror src/loop/conversation.ts). */
export interface ConversationTaskInput {
  title: string;
  acceptance: string[];
  persona?: PersonaId | null;
  /** The operator's own words that asked for it. */
  ask: string;
  conversationIdea?: NonNullable<LoopTask["conversationIdea"]>;
  /** The model and effort those words ask for ("with a smaller model"); absent, the host reads them from `ask`. */
  modelChoice?: ModelChoice | null;
}

/** A question the coordinator puts to the operator (the raise_card verb): two to four options; `recommended` is an index. */
export interface CoordinatorCardInput {
  question: string;
  body: string;
  options: { label: string; consequence: string }[];
  recommended?: number | null;
  links?: string[];
}

/** What raising a card did: a new card, the same question's open card, or the answer it already has. */
export interface RaisedCard {
  status: "raised" | "reused-open" | "already-answered";
  card: DecisionCard;
}

export interface CardAnswerInput {
  /** null acknowledges an informational card that has no options. */
  optionId: string | null;
  note?: string;
  expectedRevision?: string;
}

export type { RankedWork } from "../../../../src/loop/workPriority.ts";
export type { FocusAlert, FocusInterruptionChange, FocusRequest, FocusSubject, FocusTarget, FocusView, FocusRecap } from "../../../../src/loop/focusFirewall.ts";
export type { TriageItem, TriageView } from "../../../../src/loop/triage.ts";
export type { HostWorkPriority as WorkPriority, ProjectWorkStatus, WorkCause, WorkNext } from "../../../../src/loop/workStatus.ts";
export type { HelpProjection } from "../../../../src/loop/helpOverTime.ts";
import type { HelpProjection } from "../../../../src/loop/helpOverTime.ts";

/**
 * Everything the app can read or ask for. Each verb maps to one LoopApi call
 * or to the conversation store; the host adapter must not add authority.
 */
export type { ScheduledWork, ScheduleChange } from "../../../../src/loop/recurring.ts";
import type { ScheduledWork, ScheduleChange } from "../../../../src/loop/recurring.ts";

export interface OperatorSource {
  scheduledWork?(): Promise<ScheduledWork[]>;
  changeSchedule?(slug: string, id: string, change: ScheduleChange): Promise<void>;
  stopSchedule?(slug: string, id: string): Promise<void>;
  /** Host-only. The conversation supplies the operator's actual turn, never a model-produced schedule. */
  captureSchedule?(slug: string, requestId: string, words: string, clarification?: string): string | null;
  protectedFocus?(): Promise<import("../../../../src/loop/focusFirewall.ts").FocusView | null>;
  changeFocusInterruption?(change: import("../../../../src/loop/focusFirewall.ts").FocusInterruptionChange): Promise<import("../../../../src/loop/focusFirewall.ts").FocusView | null>;
  resumeStep?(): Promise<{ code: string; title: string; /** Absent from an older host. */ project?: string } | null>;
  rememberStep?(code: string, project: string): Promise<{ code: string }>;
  /** What the operator last saw of a step or focus, on any device (src/loop/lastLook.ts). */
  lastLook?(focus: Pick<import("../../../../src/loop/focusFirewall.ts").FocusSubject, "kind" | "id" | "project">): Promise<import("../../../../src/loop/lastLook.ts").LastLook | null>;
  /** Keep a look; the host keeps only a later one and returns the look that stands. */
  keepLook?(look: import("../../../../src/loop/lastLook.ts").LastLook): Promise<import("../../../../src/loop/lastLook.ts").LastLook>;
  dailyGoal?(): Promise<import("../../../../src/loop/dailyGoal.ts").DailyGoal | null>;
  decisionBreak?(): Promise<import("../../../../src/loop/decisionBreak.ts").DecisionBreakView | null>;
  changeDecisionBreak?(change: import("../../../../src/loop/decisionBreak.ts").DecisionBreakChange): Promise<import("../../../../src/loop/decisionBreak.ts").DecisionBreakView>;
  offDuty?(): Promise<import("../../../../src/loop/offDuty.ts").OffDutyView | null>;
  changeOffDuty?(change: import("../../../../src/loop/offDuty.ts").OffDutyChange): Promise<import("../../../../src/loop/offDuty.ts").OffDutyView>;
  changeDailyGoal?(change: import("../../../../src/loop/dailyGoal.ts").DailyGoalChange): Promise<import("../../../../src/loop/dailyGoal.ts").DailyGoal>;
  /** The one step of the operator's that fits the minutes, device and energy they have, and today's shortening (src/loop/dayFit.ts). */
  dayFit?(asked?: import("../../../../src/loop/dayFit.ts").FitAsk): Promise<import("../../../../src/loop/dayFit.ts").DayFitView | null>;
  changeDayFit?(change: import("../../../../src/loop/dayFit.ts").DayFitChange): Promise<import("../../../../src/loop/dayFit.ts").DayFitView>;
  /** Side work kept for later, commitments a switch set aside, and what came back as asked (src/loop/sideWork.ts). */
  sideWork?(): Promise<import("../../../../src/loop/sideWork.ts").SideWorkView | null>;
  changeSideWork?(change: import("../../../../src/loop/sideWork.ts").SideWorkChange): Promise<import("../../../../src/loop/sideWork.ts").SideWorkView & { recap?: import("../../../../src/loop/focusFirewall.ts").FocusRecap }>;
  beginFocus?(input: import("../../../../src/loop/focusFirewall.ts").FocusRequest): Promise<import("../../../../src/loop/focusFirewall.ts").FocusView>;
  endFocus?(since: string, id?: string): Promise<import("../../../../src/loop/focusFirewall.ts").FocusRecap>;
  workPriority?(): Promise<import("../../../../src/loop/workStatus.ts").HostWorkPriority | null>;
  setFocusChoice?(id: string | null): Promise<import("../../../../src/loop/focusCommitment.ts").FocusChoice | null>;
  /** Project sites with a newer version to look at and publish (./projectSite.ts). Absent on a source with no sites. */
  sitesWaiting?(): Promise<import("./projectSite.ts").SiteWaiting[]>;
  /** Every open thing with its verdict, and what Arcadia handled by itself since `since` (the last day when absent; src/loop/triage.ts). Null while triage is off. */
  triage?(since?: string): Promise<import("../../../../src/loop/triage.ts").TriageView | null>;
  /** Host-only coordinator context. These functions have no HTTP route. */
  prepareVisionBrief?(slug: string): { lines: string[]; occurrences: number[] } | null;
  acknowledgeVisionBrief?(occurrences: number[]): void;
  visionReleaseReview?(): void;
  vision?(project?: string): Promise<import("./vision.ts").VisionBoard>;
  milestoneRecap?(project: string, since: string): string[];
  /** REQ-11: the one durable presentation claim for a win. The host adds `context` from pairing and presence; a browser never sends it. */
  claimMoment?(input: import("./moments.ts").MomentClaimRequest, context?: import("./moments.ts").MomentClaimContext): Promise<import("./moments.ts").MomentClaimAnswer>;
  /** F11: the operator's own money trade-off switch and figures for one Project. Kept on the host only. */
  changeTradeOffs?(project: string, change: import("../../../../src/loop/tradeOffShape.ts").TradeOffChange): Promise<import("../../../../src/loop/tradeOffShape.ts").TradeOffView>;
  saveVision?(project: string | undefined, input: import("./vision.ts").SaveVision): Promise<import("../../../../src/loop/visions.ts").VisionReceipt>;
  /** Records the operator's own answer; the host names the author, never the request. */
  answerMilestone?(input: import("./vision.ts").AnswerMilestone): Promise<import("../../../../src/loop/visionTrace.ts").LedgerReceipt>;
  reviewSuggestion?(input: import("./vision.ts").ReviewSuggestion): Promise<import("../../../../src/loop/visionTrace.ts").LedgerReceipt>;
  weather(): Promise<SystemWeather>;
  portfolio(): Promise<Portfolio>;
  activity?(query: ActivityQuery): Promise<ActivityHistory>;
  /** Every agent session of the last day or week, from Arcadia's own records (src/loop/sessionsView.ts). Reads only. Absent on older hosts. */
  allSessions?(hours: SessionsHours): Promise<SessionsView>;
  /** The same record at a glance, for a screen that asks every few seconds: who is at work and what stopped last. Absent on older hosts. */
  sessionsNow?(): Promise<SessionsNow>;
  /** Sessions opened directly in coding agents, looked for now in each agent the operator lets Arcadia watch (src/loop/directSessions.ts). A record only: it grants no execution rights. Absent on older hosts. */
  directSessions?(): Promise<DirectSessionsView>;
  /** The operator's consent for Arcadia to find one coding agent's sessions; off forgets them. */
  watchSessions?(agent: SessionAgent, on: boolean): Promise<DirectSessionsView>;
  /** The operator links a session to a Project and, optionally, a task. Grants the session nothing. */
  linkSession?(input: SessionLink): Promise<DirectSessionsView>;
  project(slug: string): Promise<LoopProject & { brand: Brand | null; icon?: string | null }>;
  /** The Project's own icons found in its folder, for its Settings. Absent on older hosts. */
  projectIcons?(slug: string): Promise<ProjectIcons>;
  personas(): Promise<Persona[]>;

  /** With `about` (a thread key, e.g. task:t1), only that thread's messages. */
  conversation(slug: string, opts?: { before?: string; limit?: number; about?: string }): Promise<ConversationMessage[]>;
  /** The room's threads: needs-you first, then by last activity, one page at a time. Absent on hosts without threads. */
  threads?(slug: string, opts?: ThreadListOptions): Promise<ThreadPage>;
  /** The operator saw a thread (up to a message, by default its newest); with clear, it also leaves the list until something new. Shared by every client. */
  markThreadSeen?(slug: string, key: string, input?: { upTo?: string; clear?: boolean }): Promise<ThreadSummary>;
  /** Takes the seen mark (and a clear) back: the thread is unread again. */
  unmarkThreadSeen?(slug: string, key: string): Promise<ThreadSummary>;
  /** Starts a topic thread, or moves a message into a thread. */
  addThread?(slug: string, input: ThreadInput): Promise<ThreadSummary>;
  /** Moves the operator's message and its reply to another Project's conversation, leaving no copy (contract/messageMove.ts). */
  moveMessage?(slug: string, messageId: string, input: MessageMoveInput): Promise<MessageMoved>;
  /** The operator's newest moves, oldest first (at most `limit`, default 10): what the room's router learns from. */
  threadCorrections?(slug: string, limit?: number): Promise<ThreadCorrection[]>;
  /** Operator speaks in the Project's one conversation. Returns the stored message. */
  say(slug: string, text: string): Promise<ConversationMessage>;

  cards(opts?: { project?: string; open?: boolean }): Promise<DecisionCard[]>;
  answerCard(cardId: string, input: CardAnswerInput): Promise<DecisionCard>;
  /** The coordinator's own question, as a needs-you card with no task behind it. Asking changes nothing; only the answer does. */
  raiseCard(slug: string, input: CoordinatorCardInput): Promise<RaisedCard>;

  addTask(slug: string, oneLine: string): Promise<LoopTask>;
  addProposal(slug: string, draft: ProposalDraft): Promise<LoopProposal>;
  promoteProposal(slug: string, proposalId: string): Promise<LoopPlan>;
  approvePlan(slug: string, planId: string): Promise<LoopPlan>;
  /**
   * The plan card's Start: approves the plan and launches its next ready step
   * now. The plan stays approved when a rail (OFF, pause, caps, spend) or a
   * host without launching keeps the step from starting; the note says why.
   */
  startPlan(slug: string, planId: string): Promise<PlanStart>;
  /**
   * The plan queue: moves a plan one place up or down, or to the top. Autopilot
   * takes the next step from the first started plan that has one. Returns the
   * queue (plans not done and not hand-launched) in its new order. With
   * `past`, up lands just before that plan and down just after it: a view
   * showing part of the queue moves a plan past the neighbour it shows.
   */
  movePlan(slug: string, planId: string, to: PlanMove, past?: string | null): Promise<LoopPlan[]>;
  /** Pauses a started plan: no next step starts until Start (Resume). A running step finishes. */
  pausePlan(slug: string, planId: string): Promise<LoopPlan>;
  /** The coordinator's draft_plan: a draft plan with its steps. Starts nothing. Absent where the loop can't draft plans. */
  draftPlan?(slug: string, draft: PlanDraft): Promise<LoopPlan>;
  /** Saves a plan and places it in one write (LoopApi.savePlan, `arcadia loop save-plan`): the coordinator's draft_plan. Server-side only (no HTTP route). Absent where the loop can't. */
  savePlan?(slug: string, save: PlanSave): Promise<PlanSaved>;
  /** Revises a draft plan in place: its Done when, and its steps' words, order and withdrawals. Starts nothing. Absent where the loop can't. */
  revisePlan?(slug: string, planId: string, revision: PlanRevision): Promise<LoopPlan>;
  setPaused(slug: string, paused: boolean): Promise<LoopSettings>;
  /** The operator's standing allow rules, every project's. Absent on hosts whose loop can't keep them. */
  standingAllows?(): Promise<StandingAllow[]>;
  /** Removes one rule; its requests ask again. */
  removeStandingAllow?(id: string): Promise<{ removed: string }>;
  /** Turns the project's auto mode on or off (LoopSettings.autoMode). */
  setAutoMode(slug: string, on: boolean): Promise<LoopSettings>;
  /** Renames a project for people (title on the loop record and the Focus Board). Its slug and folder stay. */
  renameProject(slug: string, title: string): Promise<{ slug: string; title: string }>;
  /**
   * The Settings view's save for one row: changes only the keys given, through
   * the loop's own checks. Absent on hosts whose loop can't.
   */
  updateSettings?(slug: string, patch: SettingsPatch): Promise<LoopSettings>;
  /** Points the project at another folder or memory index. Refused while one of its workers runs. Absent on hosts whose loop can't. */
  moveProject?(slug: string, input: ProjectMove): Promise<{ repoPath: string; memoryIndex: string }>;
  /** Writes the room's look to its folder's docs/design/theme.json; returns the Brand every room view now reads. Absent on hosts whose loop can't. */
  setTheme?(slug: string, input: ThemeInput): Promise<Brand | null>;

  /** The settings every project shares (the portfolio's Settings view). Absent on hosts whose loop can't. */
  portfolioSettings?(): Promise<PortfolioSettings>;
  /** One portfolio Settings row's save, through the loop's own checks. Absent on hosts whose loop can't. */
  updatePortfolioSettings?(patch: PortfolioSettingsPatch): Promise<PortfolioSettings>;

  /** How well messages would be filed by themselves: the last test, and one press to run it. Absent on hosts that can't. */
  filingTest?(): Promise<import("./filingTest.ts").FilingTest>;
  startFilingTest?(): Promise<import("./filingTest.ts").FilingTest>;

  /** Every project's Arcadia Way state, the same report `arcadia way` prints. Absent on hosts whose loop can't. */
  way?(): Promise<WayStatus>;

  /** The loop's own On/Off. */
  loopSwitch(): Promise<LoopSwitch>;
  /** Turns the loop's own ticks on or off. Never sets ARCADIA_LOOP or runs a tick. */
  setLoop(on: boolean): Promise<LoopSwitch>;

  docs(slug: string): Promise<DocsIndex>;
  /** The Project's designs (docs/design/<slug>/), newest first. */
  designs(slug: string): Promise<DesignEntry[]>;
  /** A Project's velocity (read-only, no model call). Absent on hosts whose loop has none. */
  velocity?(slug: string): Promise<VelocityView>;
  /** The whole portfolio's velocity, and each Project's. Absent on hosts whose loop has none. */
  portfolioVelocity?(): Promise<PortfolioVelocity>;
  /** This week's releases by product, the four weeks before, and finished work still waiting (read-only). Absent on hosts whose loop has none. */
  releases?(): Promise<ReleasesView>;
  /** Whether people find, use and buy a Project's live product (read-only, files only). Absent on hosts whose loop has none. */
  usage?(slug: string): Promise<ProductUsageView>;
  /** Each live product and whether its visits are counted (read-only). Absent on hosts whose loop has none. */
  siteCounting?(): Promise<SiteCountingView>;
  /** A Project's latest full daily report as HTML bytes, or null. Served outside the route table (handler.ts, USAGE_REPORT_PATH). */
  readUsageReport?(slug: string): Promise<Uint8Array | null>;
  doc(slug: string, path: string): Promise<DocBody>;

  /** The Focus Board, joined with the live tasks. */
  board(): Promise<Board>;
  /**
   * Starts one agent step's worker now. The loop's rails still decide; a refusal comes back as an error with its reason.
   * `requestKey` names one deliberate press: a repeat of it gets back the attempt the host already has, never a second start.
   */
  launchStep(code: string, expectedRevision?: string, requestKey?: string): Promise<BoardStep>;
  /** Reads every step's pull requests from GitHub now. Refused as unavailable when the host has refreshing off. */
  refreshBoard(): Promise<Board>;
  /**
   * Gives a board project its coordinator: registers it with the loop on its
   * local checkout. With no folder, the only checkout of its repo on this
   * computer; when there is none or several, nothing changes and the answer
   * lists what was found so the operator can pick.
   */
  setUpProject(slug: string, folder?: string | null): Promise<ProjectSetUp>;
  /** Ticks a "you" step's instructions, or marks any step done or not done. */
  markStep(code: string, patch: StepPatch): Promise<BoardStep>;
  /** Puts one thing the operator wrote themselves on their list. The same `id` again adds nothing. Absent from older hosts. */
  addOwnStep?(input: import("../../../../src/loop/ownStep.ts").OwnStepInput): Promise<BoardStep>;
  /**
   * Sets aside the operator's waiting steps of a plan, launch or project together: kept, never done
   * or deleted, and nothing after them starts. Absent from older hosts.
   */
  setAsideSteps?(input: { project: string; scope: AsideScope; reason: AsideReason; why?: string }): Promise<AsideReceipt>;
  /** Brings a set-aside group back onto the list in one tap. */
  bringBackSteps?(key: string): Promise<AsideReceipt>;
  /** Answers Arcadia's one question about a group it suspects is out of date. */
  answerAsideAsk?(key: string, answer: "set-aside" | "keep"): Promise<AsideReceipt>;
  /**
   * Server side only, for the coordinator: rewrites a board step's words
   * (title, detail, instructions), keeping the earlier version on the step so
   * it can be put back. Never changes its status, ticks or task.
   */
  reviseStep?(code: string, revision: StepRevisionInput): Promise<BoardStep>;

  /** A folder on the host and the folders in it, for the New project flow. Absent where projects can't be made. */
  folders?(path?: string): Promise<FolderListing>;
  /**
   * Makes a Project from a folder: optionally the folder and git, then its
   * theme, registration, memory index (docs/INDEX.md), a place on the Focus
   * Board and the first note in its room. Starts no work.
   */
  createProject?(input: NewProjectRequest): Promise<NewProjectReport>;

  /** A task's worker session (the latest, or the named attempt's). Refused as unavailable when the host has sessions off. */
  taskSession(slug: string, taskId: string, attemptId?: string): Promise<TaskSession>;
  /**
   * Starts work the operator asked for in the Project's conversation: one task
   * in its paused "From the conversation" plan, launched now. The loop's rails
   * still decide; a refusal comes back as an error with its reason. Refused as
   * unavailable when the host has launching off.
   */
  startTask(slug: string, input: ConversationTaskInput): Promise<LoopTask>;
  /**
   * Stops a conversation task (running or queued) and sets it aside. Tasks from
   * other plans, and tasks waiting on a card, are refused. Unavailable when the host has launching off.
   */
  stopTask(slug: string, taskId: string): Promise<LoopTask>;
  /** Starts a ready conversation task again (after its card was answered). Same rails as startTask. */
  restartTask(slug: string, taskId: string): Promise<LoopTask>;
  /** Puts a fresh worker on work that stopped with nobody on it (ProjectSummary.troubles). Same rails as startTask. Absent on hosts whose loop can't. */
  retryTask?(slug: string, taskId: string): Promise<LoopTask>;
  /**
   * Detect services in Where it runs: starts the project's Detect services
   * worker now, under the same rails as startTask. Its findings merge into the
   * project's links when it finishes. Absent on hosts whose loop can't.
   */
  detectServices?(slug: string): Promise<LoopTask>;
  /**
   * The operator's tap on a development service (contract/devServices.ts):
   * starts the launcher the host's own file configures for it, and what it
   * depends on, or reuses it when it already runs. Answers within a moment,
   * `starting` or done; follow with devServiceStatus. A POST only, so a link
   * prefetch can't start one. Absent on hosts that can't start services.
   */
  openDevService?(slug: string, service: string): Promise<DevServiceState>;
  /** Where a development service's start stands. Never starts anything. */
  devServiceStatus?(slug: string, service: string): Promise<DevServiceState>;
  /**
   * The operator's words to a task's worker. A running worker takes them as a
   * note after its next step (where the host supports it); a stopped one
   * continues its latest session with them, as a new attempt, under the loop's rails.
   */
  resumeTask(slug: string, taskId: string, message: string, noteOnly?: boolean): Promise<LoopTask & { workerNote?: { attemptId: string; noteId: string } }>;
  /** Edits (text) or deletes (null) a note the running worker hasn't read yet. */
  changeTaskNote(slug: string, taskId: string, noteId: string, text: string | null): Promise<TaskNote[]>;
  /** The since-you-were-away digest (src/design/digest.ts). Optional, so an older host still serves the rest. */
  digest?(): Promise<Digest>;
  /**
   * The morning brief (src/design/brief.ts), composed on demand. Optional, so an older host still serves the rest.
   * `timeZone` is the operator's device's IANA zone, so the greeting and clock times are theirs, not the host's.
   */
  brief?(opts?: { timeZone?: string }): Promise<Brief>;
  /**
   * A deliberate look. `ack` is "Got it": it acknowledges the shown recap through `through`
   * (its Digest.at), never what arrived later. Nothing in the app calls this passively.
   */
  seen?(input?: { ack?: boolean; through?: string }): Promise<VisitMarks>;
  /** Where the browser loads one of a card's pictures. Synchronous: it is only an address. */
  artifactUrl(cardId: string, file: string): string;
  /** Server side only: the bytes behind artifactUrl, or null when the card doesn't name that file. */
  readArtifact?(cardId: string, file: string): Promise<{ bytes: Uint8Array; type: string } | null>;
  /** Server side only: the Project's icon bytes (its chosen or found icon, or `path` for a Settings preview), or null. */
  readProjectIcon?(slug: string, path?: string | null): Promise<{ bytes: Uint8Array; type: string } | null>;
}

/** Every picture file an artifact names (mirror src/loop/artifacts.ts). */
export function artifactFiles(artifact: CardArtifact): string[] {
  switch (artifact.kind) {
    case "image":
      return [artifact.file];
    case "compare":
      return [artifact.before, artifact.after];
    case "icons":
      return artifact.items.map((item) => item.file);
    case "link":
      return [];
  }
}

/** The API path of a card's picture. One place, for the server route and the browser. */
export const ARTIFACT_PATH = /^\/cards\/([^/]+)\/artifacts\/([^/]+)$/;
export function artifactPath(cardId: string, file: string): string {
  return `${OPERATOR_API_PREFIX}/cards/${encodeURIComponent(cardId)}/artifacts/${encodeURIComponent(file)}`;
}

/** The loop's rule (src/loop/api.ts isOpen): unanswered requests and unresolved alerts. */
export function isOpenCard(card: Pick<DecisionCard, "answer" | "options"> & { kind?: CardKind }): boolean {
  return card.answer === null && (card.options.length > 0 || card.kind === "fix-it" || card.kind === "product-outage");
}

/** Card ids for pending Agent Asks start with this (apps/web/server/agentAsks.ts), so they never collide with a loop card. */
export const ASK_CARD_PREFIX = "agentask:";

/** A pending Agent Ask shown as a card: the operator's Accept or Reject, never a loop record the shared work order ranks. */
export const isAskCard = (card: Pick<DecisionCard, "id">): boolean => card.id.startsWith(ASK_CARD_PREFIX);

/** HTTP routes the host serves for an OperatorSource. One table, used by both sides. */
export const OPERATOR_API_PREFIX = "/api/v1" as const;

/** An "Always allow requests like this" rule, as Settings lists it (src/loop/standing.ts). */
export interface StandingAllow {
  id: string;
  /** What it allows, in the words the card showed. */
  label: string;
  createdAt: string;
  /** The project whose card saved it; the rule covers every project. */
  project: string | null;
}

export class OperatorError extends Error {
  constructor(
    readonly code: "not_found" | "invalid" | "conflict" | "unavailable",
    message: string,
    /** False when no host answer was read (an unreadable or proxy reply): what happened is unknown. */
    readonly hostAnswered: boolean = true,
    /**
     * A launch that is no plain refusal: "claimed" (its attempt is on record, then its worker failed or its
     * start is unknown; `receipt` names it) or "busy" (the launch lock was held, perhaps by this same press).
     */
    readonly launch?: { outcome: "claimed" | "busy"; receipt?: LaunchReceipt }
  ) {
    super(message);
    this.name = "OperatorError";
  }
}
