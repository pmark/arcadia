/**
 * The live OperatorSource: the simplified loop (src/loop, LoopApi) plus a
 * conversation store and each Project's docs/ index, for the host process to
 * pass to createOperatorHandler.
 *
 * LoopApi is taken structurally (`LoopApiLike`) so this file does not import
 * src/loop and builds before #3399 merges. The adapter adds no authority:
 * every write is one LoopApi call, and anything the loop refuses is refused.
 */
import type { OwnStepInput } from "../../../src/loop/ownStep.ts";
import { sessionsNow } from "../../../src/loop/sessionsNow.ts";
import { activeTasks, recentTasks, triesOf } from "../src/design/activeTasks.ts";
import { cardSelectionRevision } from "../../../src/loop/cards.ts";
import { troublesOf } from "../../../src/loop/trouble.ts";
import type { ScheduleChange, ScheduledWork } from "../../../src/loop/recurring.ts";
import { calculatePriority } from "./priority.ts";
import { liveCountingWarnings } from "./liveSiteCounting.ts";
import type { FetchOptions } from "./publicFetch.ts";
import type { HostWorkPriority } from "../../../src/loop/workStatus.ts";
import { activityHistory } from "../src/design/activityHistory.ts";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { projectSizes } from "./projectSize.ts";
import { findProjectIcon, ICON_MAX_BYTES, iconCandidates, iconPathProblem, projectIconUrl, readProjectIcon } from "./projectIcon.ts";
import {
  ICON_AUTO,
  ICON_NONE,
  OperatorError,
  artifactPath,
  type ProjectIcons,
  type Board,
  type TaskAttempt,
  type BoardStep,
  type Brand,
  type CardAnswerInput,
  type ConversationMessage,
  type ConversationTaskInput,
  type CoordinatorCardInput,
  type DecisionCard,
  type FolderListing,
  type NewProjectReport,
  type NewProjectRequest,
  type DocBody,
  type DocEntry,
  type LoopPlan,
  type PlanDraft,
  type PlanSave,
  type PlanSaved,
  type PlanRevision,
  type PlanMove,
  type LoopProject,
  type LoopProposal,
  type LoopSettings,
  type LoopSwitch,
  type PortfolioSettings,
  type WayStatus,
  type PortfolioSettingsPatch,
  loopSwitchLine,
  type LoopTask,
  type OperatorSource,
  type Persona,
  type PersonaId,
  type Portfolio,
  type ProjectSetUp,
  type ProjectSummary,
  type RaisedCard,
  type Status,
  type SystemWeather,
  type TaskNote,
  type TaskProgress,
  type TaskSession,
  type TaskStatus,
  type PortfolioVelocity,
  type ReleasesView,
  type ProductUsageView,
  type SiteCountingView,
  type VelocityView,
  type StepRevisionInput,
  type StepPatch,
  type DirectSessionsView,
  type SessionsHours,
  type SessionsView,
  type SessionAgent,
  type SessionLink,
  type YourStep,
  type AsideReceipt,
  type AsideReason,
  type AsideScope
} from "../src/contract/operator.ts";
import { projectHealth } from "../src/design/status.ts";
import { needsYouNow, stepsNeedingYou } from "../src/design/attention.ts";
import { digestFor, digestStart, markSeen } from "../src/design/digest.ts";
import { briefSince, composeBrief, type BriefFirst } from "../src/design/brief.ts";
import { VisitStore } from "./visits.ts";
import { lastFinished, planCounts, startRefusal } from "../src/design/plans.ts";
import { listDesigns } from "./designs.ts";
import { safePath } from "./safePath.ts";
import { REPORT_DOC_PREFIX, ReportError, listReports, openReport, safeReportName } from "../../../src/assets/reportRevisions.ts";
import { withCards } from "../src/contract/conversation.ts";
import { checkThreadKey, foldMarks, noMarks, threadVerbs, withThreads } from "../src/contract/threads.ts";
import { ThreadStore } from "./threads.ts";
import { messageMover } from "../src/contract/messageMove.ts";
import { foundLinks } from "./places.ts";
import type { DevServices } from "./devServices.ts";
import { newProjectNote } from "../src/contract/newProject.ts";

export { safePath };

export { withCards };

/** The slice of src/loop/api.ts LoopApi this adapter uses. */
/** Picture types the app serves (src/loop/artifacts.ts ARTIFACT_TYPES), and their size cap. */
const ARTIFACT_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "image/x-icon"]);
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;

export interface LoopApiLike {
  resumeStep?: import("../../../src/loop/api.ts").LoopApi["resumeStep"];
  rememberStep?: import("../../../src/loop/api.ts").LoopApi["rememberStep"];
  lastLook?: import("../../../src/loop/api.ts").LoopApi["lastLook"];
  keepLook?: import("../../../src/loop/api.ts").LoopApi["keepLook"];
  offDuty?: import("../../../src/loop/api.ts").LoopApi["offDuty"];
  changeOffDuty?: import("../../../src/loop/api.ts").LoopApi["changeOffDuty"];
  decisionBreak?: import("../../../src/loop/api.ts").LoopApi["decisionBreak"];
  changeDecisionBreak?: import("../../../src/loop/api.ts").LoopApi["changeDecisionBreak"];
  sideWork?: import("../../../src/loop/api.ts").LoopApi["sideWork"];
  changeSideWork?: import("../../../src/loop/api.ts").LoopApi["changeSideWork"];
  dayFit?: import("../../../src/loop/api.ts").LoopApi["dayFit"];
  changeDayFit?: import("../../../src/loop/api.ts").LoopApi["changeDayFit"];
  dailyGoal?(): NonNullable<Awaited<ReturnType<NonNullable<OperatorSource["dailyGoal"]>>>>;
  focusChoice?(): Awaited<ReturnType<NonNullable<OperatorSource["setFocusChoice"]>>>;
  setFocusChoice?(choice: Awaited<ReturnType<NonNullable<OperatorSource["setFocusChoice"]>>>): Awaited<ReturnType<NonNullable<OperatorSource["setFocusChoice"]>>>;
  changeDailyGoal?(change: Parameters<NonNullable<OperatorSource["changeDailyGoal"]>>[0]): Awaited<ReturnType<NonNullable<OperatorSource["changeDailyGoal"]>>>;
  protectedFocus?(): Awaited<ReturnType<NonNullable<OperatorSource["protectedFocus"]>>>;
  changeFocusInterruption?: import("../../../src/loop/api.ts").LoopApi["changeFocusInterruption"];
  beginFocus?(input: Parameters<NonNullable<OperatorSource["beginFocus"]>>[0]): Awaited<ReturnType<NonNullable<OperatorSource["beginFocus"]>>>;
  endFocus?(since: string, id?: string): Awaited<ReturnType<NonNullable<OperatorSource["endFocus"]>>>;
  visions?: import("../../../src/loop/api.ts").LoopApi["visions"];
  visionCheckpoints?: import("../../../src/loop/api.ts").LoopApi["visionCheckpoints"];
  visionLedger?: import("../../../src/loop/api.ts").LoopApi["visionLedger"];
  visionTrace?: import("../../../src/loop/api.ts").LoopApi["visionTrace"];
  productRecoveries?: import("../../../src/loop/api.ts").LoopApi["productRecoveries"];
  tradeOffs?: import("../../../src/loop/api.ts").LoopApi["tradeOffs"];
  changeTradeOffs?: import("../../../src/loop/api.ts").LoopApi["changeTradeOffs"];
  recordVision?: import("../../../src/loop/api.ts").LoopApi["recordVision"];
  status(): { gate: { state: "on" } | { state: "disabled" | "killed"; reason: string }; openCards: number };
  listProjects(): { slug: string; title: string; counts: Record<TaskStatus, number>; openCards: number; blockedBy: string | null; unavailable?: string }[];
  readableProjects?(): ReturnType<LoopApiLike["listProjects"]>;
  /** Plans stopped at the operator's own step (src/loop/operatorSteps.ts). Absent on older loops: none. */
  stoppedAtYou?(): YourStep[];
  getProject(slug: string): LoopProject;
  readableProject?(slug: string): LoopProject;
  personas(): { id: PersonaId; name: string; role: string; stance: string; defaultName?: string }[];
  listCards(query?: { project?: string; open?: boolean; limit?: number }): DecisionCard[];
  cardsWithWaitTiming?(query?: { project?: string; open?: boolean; limit?: number }): DecisionCard[];
  observeRequestWaits?(): void;
  answerCard(cardId: string, input: { optionId?: string | null; note?: string | null; expectedRevision?: string }): DecisionCard;
  /** Brings back what is due before the order is read. */
  refreshDue?(): void;
  workSnapshot?(): ReturnType<typeof import("../../../src/loop/workSnapshot.ts").readWorkSnapshot>;
  /** The triage pass (LoopApi.triage); null while its switch is off. Optional, so an older loop still serves the rest. */
  triage?(snapshot?: ReturnType<typeof import("../../../src/loop/workSnapshot.ts").readWorkSnapshot>, launch?: boolean, since?: string | null): import("../../../src/loop/triage.ts").TriageView | null;
  triagePass?(snapshot?: ReturnType<typeof import("../../../src/loop/workSnapshot.ts").readWorkSnapshot>, launch?: boolean): import("../../../src/loop/triage.ts").Triage | null;
  /** The next best step and what can leave the list first (LoopApi.nextSteps). Optional, so an older loop still serves the rest. */
  nextSteps?(ranked: readonly import("../../../src/loop/workPriority.ts").RankedWork[]): import("../../../src/loop/nextStep.ts").NextSteps;
  /** The host's setup checks, run now (LoopApi.recheckSetup). Optional, so an older loop still serves the rest. */
  recheckSetup?(): Promise<unknown>;
  /** The coordinator's own question (LoopApi.raiseCoordinatorCard). Optional, so an older loop still serves the rest. */
  raiseCoordinatorCard?(slug: string, input: CoordinatorCardInput): { kind: RaisedCard["status"]; card: DecisionCard };
  addQuickTask(slug: string, line: string): { task: LoopTask };
  addProposal(slug: string, input: { title: string; body?: string; module?: string | null }): LoopProposal;
  promoteProposal(slug: string, proposalId: string): LoopPlan;
  setPlanStatus(slug: string, planId: string, status: "approved"): LoopPlan;
  /** The plan queue (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  movePlan?(slug: string, planId: string, to: PlanMove, past?: string | null): LoopPlan[];
  pausePlan?(slug: string, planId: string): LoopPlan;
  /** A whole draft plan (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  draftPlan?(slug: string, input: PlanDraft): LoopPlan;
  /** A plan saved and placed in one write (src/loop/savePlan.ts, `arcadia loop save-plan`). Optional, so an older loop still serves the rest. */
  savePlan?(slug: string, input: PlanSave): PlanSaved;
  /** The "Start it?" card for a draft the operator asked for (src/loop/momentum.ts askedCard). Optional, so an older loop still serves the rest. */
  askToStartPlan?(slug: string, planId: string): unknown;
  /** A draft plan revised in place (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  revisePlan?(slug: string, planId: string, input: PlanRevision): LoopPlan;
  updateSettings(slug: string, settings: Partial<LoopSettings>): LoopSettings;
  renameProject(slug: string, title: string): { slug: string; title: string };
  /** A project's folder or memory index (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  moveProject?(slug: string, input: { repoPath?: string; memoryIndex?: string }): { repoPath: string; memoryIndex: string };
  /** A project's look in its folder's docs/design/theme.json (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  setTheme?(slug: string, input: { accent: string; mark: string }): { accent: string; mark: string };
  /** The Focus Board (src/loop/board.ts). Optional, so an older loop still serves the rest. */
  board?(): Omit<Board, "launch" | "refresh" | "refreshedAt" | "refreshError"> & { refreshedAt?: string | null; refreshError?: string | null };
  boardSteps?(): Omit<BoardStep, never>[];
  markBoardStep?(code: string, patch: StepPatch): unknown;
  addOwnStep?(input: OwnStepInput): { code: string };
  /** Setting aside a group of the operator's steps (src/loop/setAside.ts). Optional, so an older loop still serves the rest. */
  setAsideSteps?(input: { project: string; scope: AsideScope; reason: AsideReason; why?: string }): AsideReceipt;
  bringBackSteps?(key: string): AsideReceipt;
  answerAsideAsk?(key: string, answer: "set-aside" | "keep"): AsideReceipt;
  /** Board projects' set-up (src/loop/setUpBoard.ts). Optional, so an older loop still serves the rest. */
  setUpBoardProject?(slug: string, folder?: string | null): ProjectSetUp;
  autoSetUpBoard?(): unknown;
  reviseBoardStep?(code: string, input: StepRevisionInput & { by: string }): unknown;
  /** A card picture's file (src/loop/artifacts.ts). Optional, so an older loop still serves the rest. */
  cardArtifactFile?(cardId: string, name: string): { path: string; type: string } | null;
  /** The operator's standing allow rules (src/loop/standing.ts). Optional, so an older loop still serves the rest. */
  standingAllows?(): { id: string; label: string; createdAt: string; from?: { project?: string | null } }[];
  removeStandingAllow?(id: string): boolean;
  /** The settings every project shares (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  portfolioSettings?(): PortfolioSettings & { autopilot?: unknown };
  scheduledWork?(): ScheduledWork[];
  changeSchedule?(slug: string, id: string, change: ScheduleChange): void;
  stopSchedule?(slug: string, id: string): void;
  captureSchedule?(slug: string, requestId: string, words: string, clarification?: string): string | null;
  updatePortfolioSettings?(patch: PortfolioSettingsPatch): PortfolioSettings & { autopilot?: unknown };
  /** The Arcadia Way report `arcadia way` prints (src/loop/way.ts). Optional, so an older loop still serves the rest. */
  wayStatus?(): WayStatus;
  /** The loop's On/Off (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  switches?(): { enabled: boolean; killed: boolean; flag: boolean };
  setLoopOn?(on: boolean): { enabled: boolean; killed: boolean; flag: boolean };
  /** The New project flow (src/loop/newProject.ts). Optional, so an older loop still serves the rest. */
  browseFolders?(folder?: string | null): Promise<FolderListing>;
  createProjectFromFolder?(request: NewProjectRequest): Promise<NewProjectReport>;
  /** A task's worker session (src/loop/session.ts). Optional, so an older loop still serves the rest. */
  taskSession?(slug: string, taskId: string, opts?: { attemptId?: string }): TaskSession;
  /** A running task's progress through its worker's own to-do list (src/loop/session.ts). Optional, so an older loop still serves the rest. */
  taskProgress?(task: LoopTask): TaskProgress | null;
  /** When a running task's worker last wrote to its transcript (src/loop/session.ts). Optional, so an older loop still serves the rest. */
  taskActiveAt?(task: LoopTask): string | null;
  /** What a running task's worker last wrote, one line (src/loop/session.ts). Optional, so an older loop still serves the rest. */
  taskLastOutput?(task: LoopTask): string | null;
  /** The coding agent a task's latest attempt ran on (src/loop/api.ts). Optional, so an older loop still serves the rest. */
  taskAgent?(task: LoopTask, attempt?: TaskAttempt): string | null;
  taskRanOn?(task: LoopTask, attempt?: TaskAttempt): string | null;
  taskProgressHistory?(attempt: TaskAttempt): { stamps: string[]; truncated: boolean };
  /** Velocity (src/loop/velocity.ts). Optional, so an older loop still serves the rest. */
  projectVelocity?(slug: string): VelocityView;
  portfolioVelocity?(): PortfolioVelocity;
  /** Releases that reached customers, by week, and finished work still waiting (src/loop/releases.ts, finishedWaiting.ts). Optional, so an older loop still serves the rest. */
  releaseWeeks?(): ReleasesView;
  /** Whether people find, use and buy a Project's product (src/loop/productUsage.ts). Optional, so an older loop still serves the rest. */
  productUsage?(slug: string): ProductUsageView;
  /** Each live product's counting (src/loop/productUsage.ts siteCounting). Optional, so an older loop still serves the rest. */
  siteCounting?(): { products: (SiteCountingView["products"][number] & { pages?: string[] })[] };
  /** A Project's latest full daily report as bytes, or null. Optional, so an older loop still serves the rest. */
  usageReport?(slug: string): Uint8Array | null;
  /** Sessions opened directly in coding agents (src/loop/directSessions.ts). Optional, so an older loop still serves the rest. A record only: no verb here starts or changes work. */
  directSessions?: {
    refresh(opts?: { maxAgeMs?: number }): DirectSessionsView;
    watch(agent: string, on: boolean): unknown;
    link(input: SessionLink): unknown;
  };
}

/** Approves a plan and launches its next ready step (LoopApi.startPlan with the host's launcher, or none). */
export type PlanStarter = (slug: string, planId: string) => Promise<{ plan: LoopPlan; launch: { taskId: string } | null; note: string | null }>;

/** Continues a task's session with the operator's message (LoopApi.resumeTask with the host's launcher). */
export type SessionResumer = (slug: string, taskId: string, message: string, noteOnly?: boolean) => Promise<unknown>;

/** The operator's notes to a running worker (LoopApi.taskNotes / changeTaskNote with the host's launcher). */
export interface SessionNotes {
  list(slug: string, taskId: string): TaskNote[];
  change(slug: string, taskId: string, noteId: string, text: string | null): TaskNote[];
  correct?(slug: string, taskId: string, attemptId: string, noteId: string): string;
}

/**
 * Starts one board step's worker (LoopApi.launchBoardStep with the host's
 * launcher). Present only when the host turned launching on.
 */
export type BoardLauncher = (code: string, expectedRevision?: string, requestKey?: string) => Promise<unknown>;

/** Starts work asked for in the conversation (LoopApi.startConversationTask with the host's launcher). Present only when launching is on. */
export type ConversationStarter = (slug: string, input: ConversationTaskInput) => Promise<{ task: { id: string } }>;
/** Starts a ready conversation task again (LoopApi.restartConversationTask with the host's launcher). */
export type ConversationRestarter = (slug: string, taskId: string) => Promise<{ task: { id: string } }>;
/** Puts a fresh worker on work that stopped with nobody on it (LoopApi.retryStopped with the host's launcher). */
export type TaskRetrier = (slug: string, taskId: string) => Promise<unknown>;
/** Stops a conversation task's worker and sets it aside (LoopApi.stopConversationTask with the host's launcher). */
export type TaskStopper = (slug: string, taskId: string) => Promise<unknown>;
/** Starts the project's Detect services worker (LoopApi.detectServices with the host's launcher). */
export type ServicesDetector = (slug: string) => Promise<{ task: { id: string } }>;

export interface LoopSourceOptions {
  /** Where project conversations are kept: <dir>/<slug>.jsonl. */
  conversationsDir: string;
  /** The operator's thread marks (server/threads.ts threadsFile). Absent: the room has no thread routes. */
  threadsFile?: string;
  portfolio?: { id: string; title: string; brand: Brand | null };
  /** Override per-Project brand; default reads <repo>/docs/design/theme.json. */
  brandFor?: (project: LoopProject) => Brand | null;
  /** Override how a Project's code is measured; default the files git tracks in its folder (projectSize.ts). */
  sizeOf?: (repoPath: string) => import("../src/contract/operator.ts").ProjectSize | null;
  /** Override where a Project's own icon is looked for; default its folder (projectIcon.ts). */
  iconRoot?: (project: LoopProject) => string;
  now?: () => Date;
  /** How the Counting list reads public pages, with a stand-in for tests. */
  countingNetwork?: FetchOptions;
  /** Absent (the default): Launch is refused with the reason below. */
  launch?: BoardLauncher;
  /** Present only when launching is on: the coordinator's start_task and the Stop button. */
  start?: ConversationStarter;
  stop?: TaskStopper;
  restart?: ConversationRestarter;
  /** Present only when launching is on, on a loop that has it: "Try again" on stopped work. */
  retry?: TaskRetrier;
  /** Present only when launching is on, on a loop that has it: Detect services in Where it runs. */
  detect?: ServicesDetector;
  /** Development services the host's own file lets a tap start (devServices.ts). Absent: no Start on any link. */
  devServices?: DevServices;
  /** The plan card's Start. Absent (an older loop): Start only approves. */
  startPlan?: PlanStarter;
  /** What the board says when launch is absent. */
  launchOffReason?: string;
  /** Serve task sessions (ARCADIA_TASK_SESSIONS=1). Absent or false: they are refused as unavailable. */
  sessions?: boolean;
  /** Present only when sessions and launching are both on. */
  resume?: SessionResumer;
  /** Present with resume, on a loop that can list notes: queued notes show in the session and can be edited or deleted. */
  notes?: SessionNotes;
  /** The heaviest reads, made off the event loop (readThread.ts). Absent: made in place. */
  reads?: {
    priority: () => Promise<HostWorkPriority | null>;
    board: () => Promise<ReturnType<NonNullable<LoopApiLike["board"]>>>;
    cards: (query: { project?: string; open?: boolean }) => Promise<DecisionCard[]>;
    triage: NonNullable<OperatorSource["triage"]>;
    taskSession?: OperatorSource["taskSession"];
    /** Null when the thread can't answer: the read is then made in place. */
    weather?: () => Promise<SystemWeather | null>;
    portfolio?: () => Promise<Portfolio | null>;
  };
  /** The Arcadia Way report, made off the event loop (hostReads.ts). Absent: made in place. */
  way?: () => Promise<WayStatus>;
  /** Every agent session of the last day or week, read off the event loop (sessionReads.ts). Absent: the screen says this host doesn't. */
  allSessions?: (hours: SessionsHours) => Promise<SessionsView>;
  /** Reads the board's pull requests now (LoopApi.refreshBoard with the host's reader). Present only when refreshing is on. */
  refresh?: () => Promise<unknown>;
  refreshEveryMinutes?: number;
  /** Serve the New project flow (on unless the host sets ARCADIA_NEW_PROJECT=0). */
  newProjects?: boolean;
  /** Steps arrive prepared (ARCADIA_PREPARED_STEPS=1): messages to share and wording to put back show on the operator's own steps. */
  preparedSteps?: boolean;
  /** Where the operator's last visit is kept (server/visits.ts). Absent: in memory, lost on restart. */
  visitsFile?: string;
  /** The workspace asset store (<workspace>/assets). Present: Docs lists and opens the Project's draft reports kept there. */
  assetsDir?: string;
}

export const NEW_PROJECT_OFF_REASON = "Making projects is off on this host. Restart the app without ARCADIA_NEW_PROJECT=0 to turn it on.";


export const REFRESH_OFF_REASON = "Refreshing is off on this host. Restart the app with ARCADIA_BOARD_REFRESH=1 to turn it on.";

export const SESSIONS_OFF_REASON = "Task sessions are off on this host. Restart the app with ARCADIA_TASK_SESSIONS=1 to turn them on.";
export const RESUME_OFF_REASON = "Resume needs launching too. Restart the app with ARCADIA_BOARD_LAUNCH=1 to turn it on.";

export const LAUNCH_OFF_REASON = "Launching is off on this host. Restart the app with ARCADIA_BOARD_LAUNCH=1 to turn it on.";

/** Registered role per persona (docs/arcadia-semantics.md), for insignia frames. */
const REGISTERED_ROLE: Record<PersonaId, string> = {
  rowan: "lead",
  ellis: "implementer",
  mira: "researcher",
  nadia: "plan-critic",
  iris: "planner",
  sage: "code-reviewer",
  quinn: "qa",
  clara: "implementer",
  vida: "researcher"
};

export function createLoopSource(api: LoopApiLike, opts: LoopSourceOptions): OperatorSource {
  const now = opts.now ?? (() => new Date());
  const conversations = new ConversationStore(opts.conversationsDir);
  const threads = opts.threadsFile ? new ThreadStore(opts.threadsFile) : null;
  const visits = new VisitStore(opts.visitsFile);
  const brandFor = opts.brandFor ?? ((p: LoopProject) => readTheme(p.repoPath));
  const iconRoot = opts.iconRoot ?? ((p: LoopProject) => p.repoPath);
  // The Project's own app icon, by address; a fault in its folder is no icon, never a broken room.
  const iconFor = (p: LoopProject): string | null => {
    try {
      const file = findProjectIcon(iconRoot(p), p.settings.icon);
      return file ? projectIconUrl(p.slug, file) : null;
    } catch {
      return null;
    }
  };

  const sizeAt = opts.sizeOf ?? projectSizes();
  // Kept by Project too: one whose record can't be read right now has not shrunk.
  const checkouts = new Map<string, string>();
  const sizeOf = (slug: string, repoPath?: string) => {
    if (repoPath) checkouts.set(slug, repoPath);
    const at = checkouts.get(slug);
    return at ? sizeAt(at) : null;
  };

  const project = (slug: string): LoopProject => guard(() => api.getProject(slug));
  // Releases refreshes while open. Reuse recent public reads, including concurrent requests.
  let countingReads: { key: string; until: number; warnings: Promise<string[][]> } | undefined;
  // Cards already carry successes, reminders and the pause question. The
  // earlier failures need a report, but no card, push or coordinator turn.
  const messagesFor = (p: LoopProject, cards: DecisionCard[]) => {
    const messages = conversations.read(p.slug);
    const asked = new Set(cards.filter((c) => c.questionKey.startsWith("schedule:")).map((c) => c.taskId));
    for (const task of p.tasks) {
      const run = task.attempts.at(-1);
      if (!task.scheduleId || task.status !== "skipped" || run?.outcome !== "failed" || !run.endedAt || asked.has(task.id)) continue;
      messages.push({
        id: `schedule-${run.id}`, project: p.slug, at: run.endedAt, from: { kind: "persona", persona: "rowan" },
        about: { kind: "task", id: task.id }, parts: [{ kind: "text", text: `“${task.title}” failed. ${run.summary ?? ""}` }]
      });
    }
    return withCards(messages, cards, p.slug);
  };
  // Plans stopped at the operator's own step; a loop that can't say adds none, and a read that fails hides nothing else.
  const stops = (): YourStep[] => {
    try {
      return api.stoppedAtYou?.() ?? [];
    } catch {
      return [];
    }
  };
  // A running worker's own to-do list, counted, so a row can say "2 of 4". A read that fails leaves the row as it was.
  // Also when it last wrote anything, so a long silence reads as stuck.
  const withProgress = (task: LoopTask): LoopTask => {
    // Transcripts are read only where task sessions are on (ARCADIA_TASK_SESSIONS=1).
    if (task.status !== "running" || !opts.sessions) return task;
    let out = task;
    try {
      const progress = api.taskProgress?.(task) ?? null;
      if (progress) out = { ...out, progress };
    } catch {
      /* the row stays as it was */
    }
    try {
      const activeAt = api.taskActiveAt?.(task) ?? null;
      if (activeAt) out = { ...out, activeAt };
    } catch {
      /* the row stays as it was */
    }
    try {
      const lastOutput = api.taskLastOutput?.(task) ?? null;
      if (lastOutput) out = { ...out, lastOutput };
    } catch {
      /* the row stays as it was */
    }
    return out;
  };
  // Which coding agent a row's worker ran on, for Activity; unknown stays null, never a guess.
  const agentOfTask = (task: LoopTask, attempt?: TaskAttempt): string | null => {
    try {
      return api.taskAgent?.(task, attempt) ?? null;
    } catch {
      return null;
    }
  };
  const agentOf = (tasks: LoopTask[], id: string): string | null => {
    const task = tasks.find((t) => t.id === id);
    return task ? agentOfTask(task) : null;
  };
  // The model and effort it really ran on, in words; unknown stays null.
  const ranOnOf = (tasks: LoopTask[], id: string): string | null => {
    const task = tasks.find((t) => t.id === id);
    try {
      return task ? api.taskRanOn?.(task) ?? null : null;
    } catch {
      return null;
    }
  };
  // Draft reports (src/assets/reportRevisions.ts): read from the workspace store only, never a checkout.
  const workspaceOfAssets = opts.assetsDir ? dirname(resolve(opts.assetsDir)) : null;
  const reportEntries = (slug: string): DocEntry[] => {
    if (!workspaceOfAssets) return [];
    return listReports(workspaceOfAssets, slug).map((r) => ({
      path: `${REPORT_DOC_PREFIX}${r.name}`,
      title: r.title,
      description: r.reason,
      section: "Draft reports",
      updatedAt: r.latest?.deliveredAt ?? null,
      report: {
        // The store alone can't see a checkout, so it never says local or stale.
        state: r.state === "pending" ? "pending" : r.state === "missing" ? "missing" : "available",
        revision: r.latest ? { number: r.latest.number, sha256: r.latest.sha256 } : null,
        revisions: r.revisions,
        reason: r.reason
      }
    }));
  };
  const reportDoc = (slug: string, path: string): DocBody => {
    if (!workspaceOfAssets) throw new OperatorError("unavailable", "Draft reports are off on this host: it has no workspace asset store.");
    const name = safeReportName(path.slice(REPORT_DOC_PREFIX.length));
    if (!name) throw new OperatorError("not_found", `No doc ${path}`);
    try {
      const opened = openReport(workspaceOfAssets, slug, name);
      const title = /^#\s+(.+)$/m.exec(opened.markdown)?.[1]?.trim() ?? name;
      return { path, title, markdown: opened.markdown, revision: { number: opened.revision.number, sha256: opened.revision.sha256, superseded: opened.superseded } };
    } catch (error) {
      if (error instanceof ReportError) throw new OperatorError(error.code === "not_found" ? "not_found" : "conflict", error.message);
      throw error;
    }
  };
  const launchState = { on: !!opts.launch, reason: opts.launch ? null : (opts.launchOffReason ?? LAUNCH_OFF_REASON) };
  const refreshState = { on: !!opts.refresh, reason: opts.refresh ? null : REFRESH_OFF_REASON, everyMinutes: opts.refresh ? (opts.refreshEveryMinutes ?? null) : null };
  // Board projects with no coordinator yet are set up on their own when their only checkout is found (setUpBoard.ts),
  // at most every ten minutes, so the board never asks the operator to register a project by hand.
  let autoSetUpAt = 0;
  const autoSetUp = () => {
    if (!api.autoSetUpBoard || Date.now() - autoSetUpAt < 10 * 60_000) return;
    autoSetUpAt = Date.now();
    try {
      api.autoSetUpBoard();
    } catch {
      // Setting up is a help, never a reason the board can't be read.
    }
  };
  const readBoard = (): Board => {
    autoSetUp();
    return shownBoard(api.board ? guard(() => api.board!()) : null);
  };
  const currentBoard = async (): Promise<Board> => {
    if (!opts.reads) return readBoard();
    autoSetUp();
    return shownBoard(await guardAsync(opts.reads.board));
  };
  const shownBoard = (read: ReturnType<NonNullable<LoopApiLike["board"]>> | null): Board => {
    const view = read ?? { title: "Focus Board", asOf: null, updatedAt: null, refreshedAt: null, refreshError: null, projects: [], steps: [], killed: false };
    // An older loop's view has no refresh times.
    return { refreshedAt: null, refreshError: null, ...view, launch: launchState, refresh: refreshState, ...(opts.preparedSteps ? { preparedSteps: true } : {}) };
  };
  /** A Project's board steps, for naming its step threads; none when the board can't be read (a step's thread is then titled by its code). */
  const projectSteps = (slug: string): BoardStep[] => {
    try {
      // Without their waits and help: a thread's name needs neither.
      return (api.boardSteps?.() ?? readBoard().steps).filter((s) => s.project === slug);
    } catch {
      return [];
    }
  };
  const stepOf = (code: string): BoardStep => {
    const step = readBoard().steps.find((s) => s.code.toUpperCase() === code.toUpperCase());
    if (!step) throw new OperatorError("not_found", `No step ${code} on the Focus Board.`);
    return step;
  };

  const newProjects = opts.newProjects !== false;
  const folders = async (at?: string): Promise<FolderListing> => {
    if (!newProjects) throw new OperatorError("unavailable", NEW_PROJECT_OFF_REASON);
    if (!api.browseFolders) throw new OperatorError("unavailable", "This loop can't make projects; update the Arcadia checkout.");
    return await guardAsync(() => api.browseFolders!(at ?? null));
  };
  const createProject = async (input: NewProjectRequest): Promise<NewProjectReport> => {
    if (!newProjects) throw new OperatorError("unavailable", NEW_PROJECT_OFF_REASON);
    if (!api.createProjectFromFolder) throw new OperatorError("unavailable", "This loop can't make projects; update the Arcadia checkout.");
    const report = await guardAsync(() => api.createProjectFromFolder!(input));
    try {
      // A press that finished a project made part way before doesn't greet it twice.
      if (conversations.read(report.slug).length === 0) conversations.append({
        id: `new-${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        project: report.slug,
        at: now().toISOString(),
        from: { kind: "system" },
        parts: [{ kind: "text", text: newProjectNote(report.title, input.goal) }]
      });
    } catch {
      // The project is made; a note that couldn't be written changes nothing about that.
    }
    return report;
  };

  const readPriority = () => {
    // The first look on the day a step comes back already offers it.
    try {
      api.refreshDue?.();
    } catch {
      // Another write holds the board. The next read brings the step back.
    }
    return calculatePriority(api, !!opts.launch);
  };
  const workPriority = opts.reads?.priority ?? (() => Promise.resolve().then(readPriority));

  const readWeather = (): Promise<SystemWeather> =>
      Promise.resolve().then(() => {
        const status = api.status();
        // How Arcadia itself is doing. What needs the operator has its own number (views/one.ts needCount), which this never
        // repeats; a failure that already asks them is theirs to answer, not an alarm as well.
        const asked = new Set(api.listCards({ open: true }).filter((c) => c.kind === "failed" && c.taskId && needsYouNow(c)).map((c) => `${c.project}\u0000${c.taskId}`));
        const failed = api.listProjects().reduce((n, p) => n + (p.counts.failed && api.getProject(p.slug).tasks.filter((t) => t.status === "failed" && !asked.has(`${p.slug}\u0000${t.id}`)).length), 0);
        const gate = status.gate;
        const health: Status = failed ? "failed" : gate.state === "on" ? "working" : "idle";
        const line = gate.state === "killed"
            ? "Autopilot is off and the OFF switch is set."
            : gate.state === "disabled"
              ? "Autopilot is off."
              : health === "failed" ? `${failed} ${failed === 1 ? "task" : "tasks"} failed.` : "Arcadia is running.";
        return { health, line, reasons: [gate.state === "on" ? "Autopilot on" : gate.reason, `${failed} failed tasks`], at: now().toISOString() };
      });

  const readPortfolio = (): Promise<Portfolio> =>
      Promise.resolve().then((): Portfolio => {
        const needsYou = new Set<string>();
        const failedCards = new Map<string, DecisionCard[]>();
        const allCards = api.listCards();
        const stopped = stepsNeedingYou(allCards, stops());
        for (const step of stopped) needsYou.add(step.project);
        for (const card of allCards) {
          if (needsYouNow(card)) needsYou.add(card.project);
          if (card.kind !== "failed") continue;
          const group = failedCards.get(card.project);
          if (group) group.push(card);
          else failedCards.set(card.project, [card]);
        }
        // The shared switch, not this process's own flag: the timer's process may be the one that tries again.
        const switches = api.switches?.();
        const loopOn = !!switches?.enabled && !switches.killed;
        const projects: ProjectSummary[] = (api.readableProjects?.() ?? api.listProjects()).map((s) => {
          if (s.unavailable) return {
            slug: s.slug, title: s.title, brand: null, icon: null, summary: s.unavailable, unavailable: s.unavailable,
            health: "unknown", openCards: s.openCards, counts: s.counts, paused: false, lastActivityAt: null,
            size: sizeOf(s.slug),
            milestoneEvidence: { status: "unknown" }
          };
          const p = project(s.slug);
          const active = p.plans.filter((pl) => pl.status === "approved").sort((a, b) => a.priority - b.priority)[0];
          const wait = !p.settings.paused && active && s.counts.ready > 0 ? s.blockedBy : null;
          const visible = p.tasks.filter((t) => !t.attempts.at(-1)?.quietSchedule);
          const times = visible.map((t) => t.updatedAt ?? "").filter(Boolean).sort();
          const read = visible.map(withProgress);
          return {
            slug: s.slug,
            title: s.title,
            brand: brandFor(p),
            icon: iconFor(p),
            size: sizeOf(s.slug, p.repoPath),
            summary: p.settings.paused ? "Paused." : (wait ?? active?.outcome ?? s.blockedBy ?? "Nothing planned."),
            summaryIsWait: !!wait,
            health: needsYou.has(s.slug) ? "attention" : projectHealth(p),
            openCards: s.openCards,
            counts: s.counts,
            paused: p.settings.paused,
            lastActivityAt: times.at(-1) ?? null,
            activeTasks: activeTasks(read, p.settings).map((t) => ({ ...t, agent: agentOf(visible, t.id), ranOn: ranOnOf(visible, t.id) })),
            recentTasks: recentTasks(visible, now().getTime()).map((t) => ({ ...t, agent: agentOf(visible, t.id), ranOn: ranOnOf(visible, t.id) })),
            tries: triesOf(visible),
            troubles: troublesOf(p as Parameters<typeof troublesOf>[0], failedCards.get(p.slug) ?? [], loopOn),
            plans: planCounts(p),
            lastDone: lastFinished(visible),
            milestoneEvidence: api.visionCheckpoints?.milestoneEvidence(s.slug) ?? { status: "unknown" },
            yourSteps: stopped.filter((step) => step.project === s.slug)
          };
        });
        return { ...(opts.portfolio ?? { id: "portfolio", title: "Portfolio", brand: null }), projects };
      });

  return {
    weather: async () => await opts.reads?.weather?.() ?? await readWeather(),

    portfolio: async () => await opts.reads?.portfolio?.() ?? await readPortfolio(),

    activity: (query) => Promise.resolve().then(() => {
      const projects = api.listProjects().filter((p) => !query.project || p.slug === query.project).map((p) => project(p.slug));
      const progress = opts.sessions && api.taskProgressHistory ? (attempt: TaskAttempt) => {
        try {
          return api.taskProgressHistory?.(attempt) ?? null;
        } catch {
          // A run log can be cleaned up while its attempt remains recorded.
          return null;
        }
      } : undefined;
      const visible = projects.map((p) => ({ ...p, tasks: p.tasks.filter((t) => !t.attempts.at(-1)?.quietSchedule) }));
      return activityHistory(visible, api.listCards({ project: query.project }), query, now(), agentOfTask, progress);
    }),

    project: (slug) =>
      Promise.resolve().then(() => {
        const p = api.readableProject ? guard(() => api.readableProject!(slug)) : project(slug);
        const launchers = opts.devServices?.list(slug) ?? [];
        return { ...p, tasks: p.tasks.map(withProgress), brand: brandFor(p), icon: iconFor(p), found: foundLinks(p.repoPath, p.title), ...(launchers.length ? { launchers } : {}) };
      }),

    personas: () =>
      Promise.resolve(
        api.personas().map(
          (p): Persona => ({ id: p.id, name: p.name, ...(p.defaultName ? { defaultName: p.defaultName } : {}), role: REGISTERED_ROLE[p.id] ?? "implementer", title: p.role, purpose: firstSentence(p.stance) })
        )
      ),

    folders,
    createProject,
    ...(threads ? threadVerbs({
      read: (slug) =>
        Promise.resolve().then(() => {
          const p = project(slug);
          const cards = api.listCards({ project: slug });
          return { messages: messagesFor(p, cards), tasks: p.tasks, cards, steps: projectSteps(slug) };
        }),
      events: () => threads.read(),
      append: (event) => threads.append(event),
      now: () => now().toISOString(),
      correctWorker: (slug, { taskId, attemptId, noteId }) => opts.notes?.correct?.(slug, taskId, attemptId, noteId) ?? "This host couldn’t correct the original worker instruction."
    }) : {}),
    ...(threads ? {
      moveMessage: messageMover({
        read: (slug) =>
          Promise.resolve().then(() => {
            const p = project(slug);
            const cards = api.listCards({ project: slug });
            return { messages: messagesFor(p, cards), tasks: p.tasks, cards, steps: projectSteps(slug) };
          }),
        title: (slug) => Promise.resolve().then(() => project(slug).title),
        events: () => threads.read(),
        append: (event) => threads.append(event),
        now: () => now().toISOString(),
        transfer: (from, to, moved) => conversations.transfer(from, to, moved)
      })
    } : {}),

    conversation: (slug, o) =>
      Promise.resolve().then(() => {
        const p = project(slug);
        const cards = api.listCards({ project: slug });
        const marks = threads ? foldMarks(threads.read(), slug) : noMarks();
        // Every message carries its thread, placed over the whole conversation before it is narrowed.
        let list = withThreads(messagesFor(p, cards), { tasks: p.tasks, cards, steps: projectSteps(slug), marks });
        if (o?.about) {
          const key = checkThreadKey(o.about);
          list = list.filter((m) => m.thread?.key === key);
        }
        if (o?.before) {
          const i = list.findIndex((m) => m.id === o.before);
          if (i >= 0) list = list.slice(0, i);
        }
        return o?.limit ? list.slice(-o.limit) : list;
      }),

    say: (slug, text) =>
      Promise.resolve().then(() => {
        project(slug);
        const message: ConversationMessage = {
          id: `msg-${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          project: slug,
          at: now().toISOString(),
          from: { kind: "operator" },
          parts: [{ kind: "text", text }]
        };
        conversations.append(message);
        return message;
      }),

    ...(api.offDuty && api.changeOffDuty ? {
      offDuty: () => Promise.resolve().then(() => guard(() => api.offDuty!())),
      changeOffDuty: (change: Parameters<NonNullable<OperatorSource["changeOffDuty"]>>[0]) =>
        Promise.resolve().then(() => guard(() => api.changeOffDuty!(change)))
    } : {}),
    ...(api.resumeStep && api.rememberStep ? {
      resumeStep: () => Promise.resolve().then(() => guard(() => api.resumeStep!())),
      rememberStep: (code: string, project: string) => Promise.resolve().then(() => guard(() => api.rememberStep!(code, project)))
    } : {}),
    ...(api.lastLook && api.keepLook ? {
      lastLook: (focus: Parameters<NonNullable<OperatorSource["lastLook"]>>[0]) => Promise.resolve().then(() => guard(() => api.lastLook!(focus))),
      keepLook: (look: Parameters<NonNullable<OperatorSource["keepLook"]>>[0]) => Promise.resolve().then(() => guard(() => api.keepLook!(look)))
    } : {}),
    ...(api.decisionBreak && api.changeDecisionBreak ? {
      decisionBreak: () => Promise.resolve().then(() => guard(() => api.decisionBreak!())),
      changeDecisionBreak: (change: Parameters<NonNullable<OperatorSource["changeDecisionBreak"]>>[0]) =>
        Promise.resolve().then(() => guard(() => api.changeDecisionBreak!(change)))
    } : {}),
    ...(api.sideWork && api.changeSideWork ? {
      sideWork: () => Promise.resolve().then(() => guard(() => api.sideWork!())),
      changeSideWork: (change: Parameters<NonNullable<OperatorSource["changeSideWork"]>>[0]) =>
        Promise.resolve().then(() => guard(() => api.changeSideWork!(change)))
    } : {}),
    ...(api.dayFit && api.changeDayFit ? {
      dayFit: (asked?: Parameters<NonNullable<OperatorSource["dayFit"]>>[0]) => Promise.resolve().then(() => guard(() => api.dayFit!(asked))),
      changeDayFit: (change: Parameters<NonNullable<OperatorSource["changeDayFit"]>>[0]) =>
        Promise.resolve().then(() => guard(() => api.changeDayFit!(change)))
    } : {}),
    ...(api.dailyGoal && api.changeDailyGoal ? {
      dailyGoal: () => Promise.resolve().then(() => guard(() => api.dailyGoal!())),
      changeDailyGoal: (change: Parameters<NonNullable<OperatorSource["changeDailyGoal"]>>[0]) =>
        Promise.resolve().then(() => guard(() => api.changeDailyGoal!(change)))
    } : {}),
    ...(api.protectedFocus && api.beginFocus && api.endFocus ? {
      protectedFocus: () => Promise.resolve().then(() => guard(() => api.protectedFocus!())),
      beginFocus: (input: Parameters<NonNullable<OperatorSource["beginFocus"]>>[0]) => Promise.resolve().then(() => guard(() => api.beginFocus!(input))),
      endFocus: (since: string, id?: string) => Promise.resolve().then(() => guard(() => api.endFocus!(since, id)))
    } : {}),
    ...(api.changeFocusInterruption ? {
      changeFocusInterruption: (change: Parameters<NonNullable<OperatorSource["changeFocusInterruption"]>>[0]) =>
        Promise.resolve().then(() => guard(() => api.changeFocusInterruption!(change))),
    } : {}),
    workPriority,
    ...(api.scheduledWork ? { scheduledWork: async () => guard(() => api.scheduledWork!()) } : {}),
    ...(api.changeSchedule ? { changeSchedule: async (slug: string, id: string, change: ScheduleChange) => guard(() => api.changeSchedule!(slug, id, change)) } : {}),
    ...(api.stopSchedule ? { stopSchedule: async (slug: string, id: string) => guard(() => api.stopSchedule!(slug, id)) } : {}),
    ...(api.captureSchedule ? { captureSchedule: (slug: string, id: string, words: string, clarification?: string) => api.captureSchedule!(slug, id, words, clarification) } : {}),
    ...(api.focusChoice && api.setFocusChoice ? {
      setFocusChoice: (id: string | null) => Promise.resolve().then(async () => {
        if (id === null) return guard(() => api.setFocusChoice!(null));
        const entry = (await workPriority())?.ranked.find((work) => work.id === id);
        if (!entry) throw new OperatorError("conflict", "This work is no longer available in Focus. Check again.");
        return guard(() => api.setFocusChoice!({ id: entry.id, title: entry.title }));
      })
    } : {}),

    triage: opts.reads?.triage ?? ((since) => Promise.resolve().then(() => api.triage?.(undefined, !!opts.launch, since) ?? null)),

    cards: (o) => Promise.resolve().then(async () => {
      const query = { project: o?.project, open: o?.open === true ? true : undefined };
      const cards = opts.reads ? await opts.reads.cards(query) : api.cardsWithWaitTiming?.(query) ?? api.listCards(query);
      return cards.filter((card) => o?.open !== false || !!card.answer).map((card) => ({ ...card, selectionRevision: cardSelectionRevision(card) }));
    }),

    answerCard: (cardId, input: CardAnswerInput) =>
      Promise.resolve().then(() => {
        const card = api.listCards().find((c) => c.id === cardId);
        if (!card) throw new OperatorError("not_found", `No card ${cardId}`);
        if (card.answer) throw new OperatorError("conflict", "Card already answered");
        if (input.expectedRevision !== undefined && input.expectedRevision !== cardSelectionRevision(card)) {
          throw new OperatorError("conflict", "This request changed. You can't submit until you review it again.");
        }
        if (card.kind === "fix-it") {
          // Its two answers: "It's fixed" (checked again at once) and "This check is wrong" (quiet until it next passes).
          if (input.optionId !== "fixed" && input.optionId !== "check-wrong") throw new OperatorError("invalid", "A fix-it card takes fixed or check-wrong");
          const answered = guard(() => api.answerCard(cardId, { ...input, note: input.note ?? null }));
          if (input.optionId !== "fixed" || !api.recheckSetup) return answered;
          return api.recheckSetup().then(
            () => answered,
            () => answered
          );
        }
        const optionId = card.options.length ? input.optionId : null;
        if (card.options.length && !card.options.some((o) => o.id === optionId)) throw new OperatorError("invalid", "Unknown option");
        return guard(() => api.answerCard(cardId, { ...input, optionId, note: input.note ?? null }));
      }),

    raiseCard: (slug, input) =>
      Promise.resolve().then((): RaisedCard => {
        if (!api.raiseCoordinatorCard) throw new OperatorError("unavailable", "This loop can't raise the coordinator's cards; update the Arcadia checkout.");
        project(slug);
        const raised = guard(() => api.raiseCoordinatorCard!(slug, input));
        return { status: raised.kind, card: raised.card };
      }),

    addTask: (slug, oneLine) => Promise.resolve().then(() => guard(() => api.addQuickTask(slug, oneLine).task)),

    addProposal: (slug, draft) =>
      Promise.resolve().then(() => guard(() => api.addProposal(slug, { title: draft.title, body: draft.body, module: draft.moduleId }))),

    promoteProposal: (slug, id) => Promise.resolve().then(() => guard(() => api.promoteProposal(slug, id))),

    approvePlan: (slug, id) => Promise.resolve().then(() => guard(() => api.setPlanStatus(slug, id, "approved"))),
    movePlan: (slug, id, to, past) =>
      Promise.resolve().then(() => {
        if (!api.movePlan) throw new OperatorError("unavailable", "This loop can't reorder plans yet; update the Arcadia checkout.");
        const move = api.movePlan.bind(api);
        return guard(() => move(slug, id, to, past ?? null));
      }),
    pausePlan: (slug, id) =>
      Promise.resolve().then(() => {
        if (!api.pausePlan) throw new OperatorError("unavailable", "This loop can't pause plans yet; update the Arcadia checkout.");
        const pause = api.pausePlan.bind(api);
        return guard(() => pause(slug, id));
      }),

    draftPlan: (slug, draft) =>
      Promise.resolve().then(() => {
        if (!api.draftPlan) throw new OperatorError("unavailable", "This loop can't draft plans yet; update the Arcadia checkout.");
        project(slug);
        // Drafting refuses only bad input, except a twin of an open plan, which is a conflict.
        // Plain guard() would read words such as "only" in a step title as a conflict.
        let plan: LoopPlan;
        try {
          plan = api.draftPlan(slug, draft);
        } catch (error) {
          if (error instanceof OperatorError) throw error;
          const message = error instanceof Error ? error.message : String(error);
          if (/is already here/.test(message)) throw new OperatorError("conflict", message);
          // A store failure (a locked or unwritable file) isn't the draft's fault: say the loop couldn't take it.
          const code = (error as { code?: unknown } | null)?.code;
          if (typeof code === "string" && STORE_ERRORS.has(code)) throw new OperatorError("unavailable", `The plan couldn't be saved (${code}); try again in a moment.`);
          throw new OperatorError(/^No registered /.test(message) ? "not_found" : "invalid", message);
        }
        // Every draft comes back to the operator as one "Start it?" ask (Zen Mode §3.1): asking changes nothing.
        // The plan is drafted either way; a card that couldn't be raised leaves Start in Plans.
        try {
          api.askToStartPlan?.(slug, plan.id);
        } catch {
          /* the draft stands */
        }
        return plan;
      }),

    savePlan: (slug, save) =>
      Promise.resolve().then(() => {
        if (!api.savePlan) throw new OperatorError("unavailable", "This loop can't save plans yet; update the Arcadia checkout.");
        project(slug);
        let saved: PlanSaved;
        try {
          saved = api.savePlan(slug, save);
        } catch (error) {
          if (error instanceof OperatorError) throw error;
          const message = error instanceof Error ? error.message : String(error);
          const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
          if (typeof code === "string" && STORE_ERRORS.has(code)) throw new OperatorError("unavailable", `The plan couldn't be saved (${code}); try again in a moment.`);
          if (/is already here/.test(message)) throw new OperatorError("conflict", message);
          throw new OperatorError(/No registered /.test(message) ? "not_found" : "invalid", message);
        }
        // A draft left in the queue (not parked) comes back as one "Start it?" ask, as draftPlan's does. Asking changes nothing.
        if (saved.plan.status === "draft" && !saved.plan.parked) {
          try {
            api.askToStartPlan?.(slug, saved.plan.id);
          } catch {
            /* the plan stands */
          }
        }
        return saved;
      }),

    revisePlan: (slug, id, revision) =>
      Promise.resolve().then(() => {
        if (!api.revisePlan) throw new OperatorError("unavailable", "This loop can't revise plans yet; update the Arcadia checkout.");
        const revise = api.revisePlan.bind(api);
        if (!project(slug).plans.some((pl) => pl.id === id)) throw new OperatorError("not_found", `No plan ${id}`);
        return guard(() => revise(slug, id, revision));
      }),

    startPlan: async (slug, id) => {
      const p = project(slug);
      const target = p.plans.find((pl) => pl.id === id);
      if (!target) throw new OperatorError("not_found", `No plan ${id}`);
      if (!opts.startPlan) {
        // An older loop can't approve and launch under one lock; refuse rather than approve as a side effect.
        const refused = startRefusal(target);
        throw new OperatorError(refused ? "conflict" : "unavailable", refused ?? "This loop can't start a plan yet; update the Arcadia checkout.");
      }
      try {
        const started = await opts.startPlan(slug, id);
        return { plan: started.plan, taskId: started.launch?.taskId ?? null, note: started.note };
      } catch (error) {
        if (error instanceof OperatorError) throw error;
        // The loop's refusals (done, a hand-launched plan, a task without criteria) are the operator's to read, word for word.
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
    },

    setPaused: (slug, paused) => Promise.resolve().then(() => guard(() => api.updateSettings(slug, { paused }))),
    setAutoMode: (slug, on) => Promise.resolve().then(() => guard(() => api.updateSettings(slug, { autoMode: on }))),
    renameProject: (slug, title) =>
      Promise.resolve().then(() =>
        guard(() => {
          const { slug: renamed, title: name } = api.renameProject(slug, title);
          return { slug: renamed, title: name };
        })
      ),
    // The Settings view: every row writes through the loop's own verbs and checks.
    updateSettings: (slug, patch) =>
      Promise.resolve().then(() => {
        // A chosen icon file must be an icon inside the Project's own folder before it is kept.
        const icon = patch.icon?.trim().replace(/\\/g, "/");
        if (icon && icon !== ICON_AUTO && icon !== ICON_NONE) {
          const problem = iconPathProblem(icon);
          if (problem) throw new OperatorError("invalid", problem);
          if (!findProjectIcon(iconRoot(project(slug)), icon))
            throw new OperatorError("invalid", `${icon} isn't an image inside the project's folder (at most ${ICON_MAX_BYTES / 1024} KB).`);
        }
        return guard(() => api.updateSettings(slug, icon ? { ...patch, icon } : patch));
      }),
    projectIcons: (slug) =>
      Promise.resolve().then((): ProjectIcons => {
        const p = project(slug);
        const root = iconRoot(p);
        const choice = p.settings.icon?.trim() || ICON_AUTO;
        const current = findProjectIcon(root, choice);
        return {
          choice,
          current: current ? { path: current.path, url: projectIconUrl(p.slug, current) } : null,
          found: iconCandidates(root, { fresh: true }).map((f) => ({ path: f.path, url: projectIconUrl(p.slug, f, true) }))
        };
      }),
    readProjectIcon: async (slug, path) => {
      let p: LoopProject;
      try {
        p = api.getProject(slug);
      } catch {
        return null;
      }
      return readProjectIcon(iconRoot(p), p.settings.icon, path ?? null);
    },
    moveProject: (slug, input) =>
      guardAsync(async () => {
        if (!api.moveProject) throw new OperatorError("unavailable", "This loop can't move a project's folder yet; update the Arcadia checkout.");
        const { repoPath, memoryIndex } = api.moveProject(slug, input);
        return { repoPath, memoryIndex };
      }),
    setTheme: (slug, input) =>
      guardAsync(async () => {
        if (!api.setTheme) throw new OperatorError("unavailable", "This loop can't change a project's look yet; update the Arcadia checkout.");
        api.setTheme(slug, input);
        // Read back as every room reads it, so the answer is what the rooms will show.
        return brandFor(api.getProject(slug));
      }),
    standingAllows: () =>
      Promise.resolve().then(() => {
        if (!api.standingAllows) throw new OperatorError("unavailable", "This host's loop can't keep standing allow rules yet; update the Arcadia checkout.");
        return guard(() => api.standingAllows!()).map(({ id, label, createdAt, from }) => ({ id, label, createdAt, project: from?.project ?? null }));
      }),
    removeStandingAllow: (id) =>
      Promise.resolve().then(() => {
        if (!api.removeStandingAllow) throw new OperatorError("unavailable", "This host's loop can't keep standing allow rules yet; update the Arcadia checkout.");
        if (!guard(() => api.removeStandingAllow!(id))) throw new OperatorError("not_found", "That rule is already gone.");
        return { removed: id };
      }),
    // The portfolio's Settings: Autopilot keeps its own switch, so its copy here is left out.
    portfolioSettings: () =>
      Promise.resolve().then(() => {
        if (!api.portfolioSettings) throw new OperatorError("unavailable", PORTFOLIO_OLD);
        return portfolioView(guard(() => api.portfolioSettings!()));
      }),
    updatePortfolioSettings: (patch) =>
      Promise.resolve().then(() => {
        if (!api.updatePortfolioSettings) throw new OperatorError("unavailable", PORTFOLIO_OLD);
        return portfolioView(guard(() => api.updatePortfolioSettings!(patch)));
      }),
    way: () =>
      Promise.resolve().then(() => {
        if (!api.wayStatus) throw new OperatorError("unavailable", "This host's loop can't check the Arcadia Way yet; update the Arcadia checkout.");
        return opts.way ? guardAsync(opts.way) : guard(() => api.wayStatus!());
      }),
    loopSwitch: () =>
      Promise.resolve().then(() => {
        if (!api.switches) throw new OperatorError("unavailable", OLD_LOOP);
        return switchView(api.switches());
      }),
    setLoop: (on) =>
      Promise.resolve().then(() => {
        if (!api.setLoopOn) throw new OperatorError("unavailable", OLD_LOOP);
        return switchView(guard(() => api.setLoopOn!(on)));
      }),

    board: () => Promise.resolve().then(currentBoard),

    launchStep: async (code, expectedRevision, requestKey) => {
      if (!opts.launch) throw new OperatorError("unavailable", launchState.reason ?? LAUNCH_OFF_REASON);
      stepOf(code);
      let launched: { step?: Omit<BoardStep, "task">; launch?: { taskId: string; attemptId: string }; recovered?: true } | undefined;
      try {
        launched = (await (requestKey !== undefined ? opts.launch(code, expectedRevision, requestKey) : expectedRevision === undefined ? opts.launch(code) : opts.launch(code, expectedRevision))) as typeof launched;
      } catch (error) {
        if (error instanceof OperatorError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        const named = error as { name?: string; claimed?: { taskId: string; attemptId: string } };
        // Claimed, then the worker didn't start: the attempt is on record, so it is no plain refusal.
        if (named.name === "LaunchClaimedError" && named.claimed) {
          throw new OperatorError("conflict", message, true, { outcome: "claimed", receipt: { taskId: named.claimed.taskId, attemptId: named.claimed.attemptId, recovered: false } });
        }
        // The launch lock was held: nothing was read for this request, and an earlier copy of it may still be running.
        if (named.name === "LaunchBusyError") throw new OperatorError("conflict", message, true, { outcome: "busy" });
        // The loop's refusals (a rail, a busy step) are the operator's to read, word for word.
        throw new OperatorError("conflict", message);
      }
      const launchReceipt = launched?.launch ? { taskId: launched.launch.taskId, attemptId: launched.launch.attemptId, recovered: launched.recovered === true } : undefined;
      const withReceipt = (step: BoardStep): BoardStep => (launchReceipt ? { ...step, launchReceipt } : step);
      // The launch joins its Project's conversation, so each Project's story lives in one place.
      const view = (() => {
        try {
          return stepOf(code);
        } catch {
          return null;
        }
      })();
      const step = view ?? launched?.step;
      const taskId = view?.task?.id ?? launched?.step?.taskId ?? null;
      // A recovered press (the host already had it) was noted when it first started.
      if (step && !launched?.recovered) {
        try {
          conversations.append({
            id: `board-${now().getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            project: step.project,
            at: now().toISOString(),
            from: { kind: "system" },
            parts: [{ kind: "text", text: `Launched from the Focus Board: ${step.code}, ${step.title}` }, ...(taskId ? [{ kind: "ref" as const, ref: { kind: "task" as const, id: taskId } }] : [])]
          });
        } catch {
          // The worker started; a note that couldn't be written changes nothing about that.
        }
      }
      try {
        return withReceipt(stepOf(code));
      } catch {
        // The worker started, but the board changed meanwhile (an import dropped the step): still a success.
        if (launched?.step) return withReceipt({ ...launched.step, task: null });
        throw new OperatorError("not_found", `${code} started, but it's no longer on the board.`);
      }
    },

    refreshBoard: async () => {
      if (!opts.refresh) throw new OperatorError("unavailable", REFRESH_OFF_REASON);
      try {
        await opts.refresh();
      } catch (error) {
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
      return await currentBoard();
    },

    setUpProject: (slug, folder) =>
      Promise.resolve().then(() => {
        if (!api.setUpBoardProject) throw new OperatorError("unavailable", "This loop can't set up projects; update the Arcadia checkout.");
        return guard(() => api.setUpBoardProject!(slug, folder));
      }),

    markStep: (code, patch) =>
      Promise.resolve().then(() => {
        if (!api.markBoardStep) throw new OperatorError("unavailable", "This loop has no Focus Board.");
        guard(() => api.markBoardStep!(code, patch));
        return stepOf(code);
      }),

    addOwnStep: (input) =>
      Promise.resolve().then(() => {
        if (!api.addOwnStep) throw new OperatorError("unavailable", "This loop can't add a step; update the Arcadia checkout.");
        return stepOf(guard(() => api.addOwnStep!(input)).code);
      }),

    setAsideSteps: (input) =>
      Promise.resolve().then(() => {
        if (!api.setAsideSteps) throw new OperatorError("unavailable", "This loop can't set steps aside; update the Arcadia checkout.");
        return guard(() => api.setAsideSteps!(input));
      }),
    bringBackSteps: (key) =>
      Promise.resolve().then(() => {
        if (!api.bringBackSteps) throw new OperatorError("unavailable", "This loop can't bring set-aside steps back; update the Arcadia checkout.");
        return guard(() => api.bringBackSteps!(key));
      }),
    answerAsideAsk: (key, answer) =>
      Promise.resolve().then(() => {
        if (!api.answerAsideAsk) throw new OperatorError("unavailable", "This loop can't answer that question; update the Arcadia checkout.");
        return guard(() => api.answerAsideAsk!(key, answer));
      }),

    reviseStep: (code, revision) =>
      Promise.resolve().then(() => {
        if (!api.reviseBoardStep) throw new OperatorError("unavailable", "This loop can't rewrite board steps.");
        guard(() => api.reviseBoardStep!(code, { ...revision, by: "rowan" }));
        return stepOf(code);
      }),

    artifactUrl: (cardId, file) => artifactPath(cardId, file),
    readArtifact: async (cardId, file) => {
      const found = api.cardArtifactFile?.(cardId, file) ?? null;
      if (!found || !ARTIFACT_TYPES.has(found.type)) return null;
      // The loop checked it is a plain file in the card's folder; read it with a cap all the same.
      const bytes = await readFile(found.path);
      return bytes.length > MAX_ARTIFACT_BYTES ? null : { bytes, type: found.type };
    },

    taskSession: (slug, taskId, attemptId) =>
      Promise.resolve().then(async (): Promise<TaskSession> => {
        if (!opts.sessions || !api.taskSession) throw new OperatorError("unavailable", SESSIONS_OFF_REASON);
        const readOnThread = opts.reads?.taskSession;
        const read = readOnThread
          ? await guardAsync(() => readOnThread(slug, taskId, attemptId))
          : guard(() => api.taskSession!(slug, taskId, { attemptId }));
        // A note list that can't be read leaves the session as it was, without notes.
        let notes: TaskNote[] | undefined;
        try {
          notes = opts.notes?.list(slug, taskId);
        } catch {
          notes = undefined;
        }
        const session = notes ? { ...read, notes } : read;
        // Resume starts a worker, so it also needs the host's launcher.
        return opts.resume || session.resumeRefusal ? session : { ...session, resumeRefusal: RESUME_OFF_REASON };
      }),

    startTask: async (slug, input) => {
      if (!opts.start) throw new OperatorError("unavailable", launchState.reason ?? LAUNCH_OFF_REASON);
      project(slug);
      let started: { task: { id: string } };
      try {
        started = await opts.start(slug, input);
      } catch (error) {
        if (error instanceof OperatorError) throw error;
        // The loop's refusals (a rail, a cap, a bad criterion) are the operator's to read, word for word.
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
      const task = project(slug).tasks.find((t) => t.id === started.task.id);
      if (!task) throw new OperatorError("not_found", "The task started, but it's no longer in the project.");
      return task;
    },

    stopTask: async (slug, taskId) => {
      if (!opts.stop) throw new OperatorError("unavailable", launchState.reason ?? LAUNCH_OFF_REASON);
      const task = project(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      try {
        // The loop refuses tasks from other plans, tasks waiting on a card, and a worker still starting.
        await opts.stop(slug, taskId);
      } catch (error) {
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
      return project(slug).tasks.find((t) => t.id === taskId) ?? task;
    },

    restartTask: async (slug, taskId) => {
      if (!opts.restart) throw new OperatorError("unavailable", launchState.reason ?? LAUNCH_OFF_REASON);
      if (!project(slug).tasks.some((t) => t.id === taskId)) throw new OperatorError("not_found", `No task ${taskId}`);
      try {
        await opts.restart(slug, taskId);
      } catch (error) {
        if (error instanceof OperatorError) throw error;
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
      const task = project(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", "The task started, but it's no longer in the project.");
      return task;
    },

    retryTask: async (slug, taskId) => {
      if (!opts.retry) throw new OperatorError("unavailable", launchState.reason ?? LAUNCH_OFF_REASON);
      const task = project(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      try {
        await opts.retry(slug, taskId);
      } catch (error) {
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
      return project(slug).tasks.find((t) => t.id === taskId) ?? task;
    },

    ...(opts.devServices
      ? {
          openDevService: async (slug: string, service: string) => {
            project(slug);
            return opts.devServices!.open(slug, service);
          },
          devServiceStatus: async (slug: string, service: string) => {
            project(slug);
            return opts.devServices!.status(slug, service);
          }
        }
      : {}),

    detectServices: async (slug) => {
      if (!opts.detect) throw new OperatorError("unavailable", launchState.reason ?? LAUNCH_OFF_REASON);
      project(slug);
      let started: { task: { id: string } };
      try {
        started = await opts.detect(slug);
      } catch (error) {
        if (error instanceof OperatorError) throw error;
        // A rail, a cap or a detection already running: the operator reads the loop's words.
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
      const task = project(slug).tasks.find((t) => t.id === started.task.id);
      if (!task) throw new OperatorError("not_found", "Detect services started, but its task is no longer in the project.");
      return task;
    },

    resumeTask: async (slug, taskId, message, noteOnly) => {
      if (!opts.sessions || !api.taskSession) throw new OperatorError("unavailable", SESSIONS_OFF_REASON);
      if (!opts.resume) throw new OperatorError("unavailable", RESUME_OFF_REASON);
      const task = project(slug).tasks.find((t) => t.id === taskId);
      if (!task) throw new OperatorError("not_found", `No task ${taskId}`);
      let receipt: unknown;
      try {
        receipt = await opts.resume(slug, taskId, message, noteOnly);
      } catch (error) {
        // The loop's refusals (a rail, an open card, a running worker) are the operator's to read, word for word.
        throw new OperatorError("conflict", error instanceof Error ? error.message : String(error));
      }
      const current = project(slug).tasks.find((t) => t.id === taskId) ?? task;
      const result = receipt as { attemptId?: unknown; noteId?: unknown } | undefined;
      return typeof result?.attemptId === "string" && typeof result.noteId === "string"
        ? { ...current, workerNote: { attemptId: result.attemptId, noteId: result.noteId } }
        : current;
    },

    changeTaskNote: (slug, taskId, noteId, text) =>
      Promise.resolve().then(() => {
        if (!opts.notes) throw new OperatorError("unavailable", RESUME_OFF_REASON);
        if (!project(slug).tasks.some((t) => t.id === taskId)) throw new OperatorError("not_found", `No task ${taskId}`);
        try {
          return opts.notes.change(slug, taskId, noteId, text);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message === "No such note.") throw new OperatorError("not_found", message);
          // Already read by the worker, or the worker stopped: the operator's to read, word for word.
          if (/already has this note|isn't running|doesn't take notes/.test(message)) throw new OperatorError("conflict", message);
          throw new OperatorError("invalid", message);
        }
      }),

    docs: (slug) =>
      Promise.resolve().then(() => {
        const p = project(slug);
        const file = safePath(p.repoPath, p.memoryIndex);
        const markdown = file && existsSync(file) ? readFileSync(file, "utf8") : "";
        return { project: slug, indexPath: p.memoryIndex, entries: [...parseIndex(markdown, p.memoryIndex), ...reportEntries(slug)] };
      }),

    designs: (slug) => Promise.resolve().then(() => listDesigns(project(slug).repoPath, slug)),

    // The since-you-were-away digest: read-only over the loop's tasks and open cards, from the kept visit marks.
    digest: () =>
      Promise.resolve().then(() => {
        const marks = visits.read();
        const at = now();
        if (digestStart(marks, at) === null) return digestFor(marks, [], [], at);
        const projects = guard(() => api.listProjects()).map((p) => project(p.slug));
        return digestFor(marks, projects, guard(() => api.listCards({ open: true })), at);
      }),
    // The morning brief: read-only, composed on demand, so it is ready whenever the operator opens it.
    // The greeting and clock times are in the operator's zone (sent by their device); the host's when absent.
    brief: async (opts) => {
      // The first thing in the host's one shared work order (never a second ranking), calculated where the home screen's is.
      let order: BriefFirst[] | null = null;
      let first: BriefFirst | null = null;
      try {
        const priority = await workPriority();
        order = priority?.ranked ?? null;
        // The same first step as the to-do list and "My next best step".
        first = priority?.next?.order[0] ?? order?.[0] ?? null;
      } catch {
        // Without the order, the brief leads with the first open card, as before.
      }
      const at = now();
      const projects = guard(() => api.listProjects()).map((p) => project(p.slug));
      // What stopped at the operator goes beside it.
      const brief = composeBrief(projects, guard(() => api.listCards({ open: true })), briefSince(visits.read(), at), at, opts?.timeZone, { steps: stops(), first, order });
      const judgments = api.visionCheckpoints?.judgmentLines(brief.since) ?? [];
      if (judgments.length === 0) return brief;
      return { ...brief, lines: [...brief.lines, ...judgments], spoken: [brief.spoken, ...judgments].join(" ") };
    },
    seen: (input) => Promise.resolve().then(() => visits.write(markSeen(visits.read(), now(), input?.ack === true, input?.through))),

    milestoneRecap: (slug, since) => api.visionCheckpoints?.milestoneRecap(slug, since) ?? [],
    claimMoment: async (input, context) => api.visionCheckpoints?.claimMoment(input, context ?? { preferred: false, preferredPresent: false })
      ?? { status: "recap-only", win: input.win, reason: "unavailable" },

    ...(opts?.allSessions ? {
      allSessions: (hours: SessionsHours) => guardAsync(() => opts.allSessions!(hours)),
      sessionsNow: () => guardAsync(async () => sessionsNow(await opts.allSessions!(24)))
    } : {}),

    // Sessions in coding agents: each read looks again, so Activity stays current; consent and links are the operator's acts.
    ...(api.directSessions
      ? {
          directSessions: () => Promise.resolve().then(() => guard(() => api.directSessions!.refresh({ maxAgeMs: 15_000 }))),
          watchSessions: (agent: SessionAgent, on: boolean) => Promise.resolve().then(() => guard(() => {
            api.directSessions!.watch(agent, on);
            return api.directSessions!.refresh();
          })),
          linkSession: (input: SessionLink) => Promise.resolve().then(() => guard(() => {
            api.directSessions!.link(input);
            return api.directSessions!.refresh();
          }))
        }
      : {}),

    // Read-only counts from the loop's own files. A loop without them leaves both absent; the route says why.
    ...(api.projectVelocity && api.portfolioVelocity
      ? {
          velocity: (slug: string) => Promise.resolve().then(() => guard(() => api.projectVelocity!(slug))),
          portfolioVelocity: () => Promise.resolve().then(() => guard(() => api.portfolioVelocity!()))
        }
      : {}),

    ...(api.releaseWeeks ? { releases: () => Promise.resolve().then(() => guard(() => api.releaseWeeks!())) } : {}),
    ...(api.productUsage ? { usage: (slug: string) => Promise.resolve().then(() => guard(() => api.productUsage!(slug))) } : {}),
    ...(api.siteCounting ? {
      siteCounting: async () => {
        const { products } = guard(() => api.siteCounting!());
        const pages = products.map((product) => product.pages ?? []);
        const key = JSON.stringify(pages);
        if (countingReads?.key !== key || countingReads.until <= Date.now()) {
          countingReads = { key, until: Date.now() + 60_000, warnings: Promise.all(pages.map((addresses) => liveCountingWarnings(addresses, opts.countingNetwork))) };
        }
        const warnings = await countingReads.warnings;
        return {
          products: products.map(({ pages: _pages, ...product }, i) => warnings[i].length ? { ...product, warnings: warnings[i] } : product)
        };
      }
    } : {}),
    ...(api.usageReport ? { readUsageReport: (slug: string) => Promise.resolve().then(() => guard(() => api.usageReport!(slug))) } : {}),

    doc: (slug, path) =>
      Promise.resolve().then(() => {
        const p = project(slug);
        if (path.startsWith(REPORT_DOC_PREFIX)) return reportDoc(slug, path);
        const file = safePath(p.repoPath, path);
        if (!file || !existsSync(file)) throw new OperatorError("not_found", `No doc ${path}`);
        const markdown = readFileSync(file, "utf8");
        const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? path.split("/").at(-1) ?? path;
        return { path, title, markdown };
      })
  };
}

/** Maps LoopApi's plain Errors onto the API's codes. */
const OLD_LOOP = "This loop has no On/Off switch for the app; update the Arcadia checkout.";

const PORTFOLIO_OLD = "This loop can't show or change shared settings yet; update the Arcadia checkout.";

function portfolioView(settings: PortfolioSettings & { autopilot?: unknown }): PortfolioSettings {
  const { digestEveryMinutes, quietNights, triage, startSteps, pings, appUrl, push, secretsFile, keysProblem, agents, personaNames } = settings;
  return {
    digestEveryMinutes, ...(quietNights === undefined ? {} : { quietNights }), ...(triage === undefined ? {} : { triage }), ...(startSteps === undefined ? {} : { startSteps }), ...(pings ? { pings } : {}),
    appUrl, push, secretsFile, keysProblem, ...(agents ? { agents } : {}), ...(personaNames ? { personaNames } : {})
  };
}

function switchView(s: { enabled: boolean; killed: boolean; flag: boolean }): LoopSwitch {
  const state = { enabled: s.enabled, killed: s.killed, flag: s.flag };
  return { ...state, on: s.enabled && !s.killed, line: loopSwitchLine(state) };
}

/** File-system failures a retry can clear: the store was busy, full or not writable for now. */
const STORE_ERRORS: ReadonlySet<string> = new Set(["EBUSY", "EAGAIN", "EACCES", "EPERM", "ENOSPC", "EROFS", "EMFILE", "ENFILE", "EIO", "EEXIST"]);

function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof OperatorError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/^No (registered |)\S*/.test(message) || /not found/i.test(message)) throw new OperatorError("not_found", message);
    if (/^(Project|Focus) (is )?unavailable because /.test(message)) throw new OperatorError("unavailable", message);
    if (/already|running|only|cannot|can't|^The queue changed since you looked\b/i.test(message)) throw new OperatorError("conflict", message);
    throw new OperatorError("invalid", message);
  }
}

/** One character as a person sees it (a family emoji or a flag counts as one), and not a letter. */
function isOneEmoji(text: string): boolean {
  return [...text].length <= 12 && [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length === 1;
}

/** guard for async loop calls; an error carrying a code (NewProjectError) keeps it. */
async function guardAsync<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (!(error instanceof OperatorError) && (code === "invalid" || code === "conflict" || code === "not_found")) throw new OperatorError(code, (error as Error).message);
    return guard(() => {
      throw error;
    });
  }
}

function firstSentence(text: string): string {
  return /^[^.!?]+[.!?]/.exec(text)?.[0] ?? text;
}

function endsTorn(file: string): boolean {
  if (!existsSync(file)) return false;
  const fd = openSync(file, "r");
  try {
    const { size } = fstatSync(fd);
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    closeSync(fd);
  }
}

/** Append-only JSON lines, one file per Project. The coordinator appends here too. */
export class ConversationStore {
  constructor(private readonly dir: string) {}

  private file(slug: string): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new OperatorError("invalid", `Invalid project slug ${slug}`);
    return join(this.dir, `${slug}.jsonl`);
  }

  read(slug: string): ConversationMessage[] {
    const file = this.file(slug);
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as ConversationMessage];
        } catch {
          return []; // a torn last line from a crash is skipped, not fatal
        }
      });
  }

  /**
   * Moves messages to another Project's file: written there first (skipping
   * any already there, so a retry after a crash finishes the move), then the
   * source file is replaced whole without them. A crash between the two
   * leaves a copy to finish, never a loss. Everything in one process runs
   * synchronously, so no append lands between the read and the rename.
   */
  transfer(from: string, to: string, moved: ConversationMessage[]): void {
    const source = this.file(from);
    this.file(to);
    const ids = new Set(moved.map((m) => m.id));
    const there = new Set(this.read(to).map((m) => m.id));
    for (const m of moved) if (!there.has(m.id)) this.append({ ...m, project: to });
    if (!existsSync(source)) return;
    const kept = readFileSync(source, "utf8").split("\n").filter((line) => {
      if (!line) return false;
      try {
        return !ids.has((JSON.parse(line) as ConversationMessage).id);
      } catch {
        return true; // a torn line is left as it was
      }
    });
    const tmp = `${source}.move-${process.pid}.tmp`;
    writeFileSync(tmp, kept.length ? `${kept.join("\n")}\n` : "", "utf8");
    renameSync(tmp, source);
  }

  append(message: ConversationMessage): void {
    mkdirSync(this.dir, { recursive: true });
    const file = this.file(message.project);
    // A crash can leave a torn last line with no newline; start a fresh line so
    // this message is not glued onto it (and lost when the torn line is skipped).
    const lead = endsTorn(file) ? "\n" : "";
    appendFileSync(file, lead + JSON.stringify(message) + "\n", "utf8");
  }
}

/**
 * Parses a docs index: `## Section` headings group lines of the form
 * `- [Title](path): description`. Paths are made repo-relative to the index.
 */
export function parseIndex(markdown: string, indexPath: string): DocEntry[] {
  const base = indexPath.split("/").slice(0, -1).join("/");
  const entries: DocEntry[] = [];
  let section = "Notes";
  for (const line of markdown.split("\n")) {
    const heading = /^#{2,3}\s+(.+?)\s*$/.exec(line);
    if (heading) {
      section = heading[1]!;
      continue;
    }
    const item = /^\s*[-*]\s+\[([^\]]+)\]\(([^)\s]+)\)\s*(?:[:—–-]\s*(.*))?$/.exec(line);
    if (!item) continue;
    const href = item[2].split("#")[0] ?? ""; // a section link opens its document
    if (!href) continue;
    if (/^[a-z]+:/i.test(href)) continue;
    const path = href.startsWith("/") ? href.slice(1) : normalizeRel(base ? `${base}/${href}` : href);
    entries.push({ path, title: item[1], description: (item[3] ?? "").trim(), section, updatedAt: null });
  }
  return entries;
}

function normalizeRel(p: string): string {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}


/**
 * A theme's mark file (docs/design/themes/README.md): a 24x24 SVG holding one
 * path, read only from inside the theme's own folder. Anything else is refused.
 */
function readMarkPath(dir: string, rel: string): string | null {
  const file = resolve(dir, rel);
  if (!file.startsWith(dir + sep) || !existsSync(file)) return null;
  const svg = readFileSync(file, "utf8");
  if (svg.length > 8_000 || !/viewBox="0 0 24 24"/.test(svg)) return null;
  const paths = [...svg.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)];
  if (paths.length !== 1 || !/^[MLHVACZmlhvacz0-9.\s,-]+$/.test(paths[0][1])) return null;
  return paths[0][1];
}

/** Reads a Project's DTCG theme (docs/design/theme.json), DESIGN.md §4. */
export function readTheme(repoPath: string): Brand | null {
  const file = join(repoPath, "docs", "design", "theme.json");
  if (!existsSync(file)) return null;
  try {
    const theme = JSON.parse(readFileSync(file, "utf8")) as {
      $extensions?: { "com.arcadia.brand"?: { mark?: string; name?: string; sky?: string } };
      color?: { brand?: { accent?: { $value?: { hex?: string } }; tint?: { $value?: { alpha?: number } } } };
    };
    const accent = theme.color?.brand?.accent?.$value?.hex;
    if (!accent || !/^#[0-9a-f]{6}$/i.test(accent)) return null;
    const ext = theme.$extensions?.["com.arcadia.brand"];
    const mark = ext?.mark ?? "";
    const path = mark.endsWith(".svg") ? readMarkPath(join(repoPath, "docs", "design"), mark) : null;
    return {
      name: ext?.name ?? "",
      accent,
      tintAlpha: theme.color?.brand?.tint?.$value?.alpha,
      // A one-path SVG beside the theme is inlined; a short non-path string is an emoji; else the name's initial.
      mark: path
        ? { kind: "path", d: path }
        : mark && !mark.includes(".") && isOneEmoji(mark)
          ? { kind: "emoji", value: mark }
          : { kind: "emoji", value: (ext?.name ?? "?").slice(0, 1) },
      ...(ext?.sky && /^[a-z][a-z-]{0,31}$/.test(ext.sky) ? { sky: ext.sky } : {})
    };
  } catch {
    return null;
  }
}
