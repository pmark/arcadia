/**
 * The loop's typed API. The web app and the CLI both call this; neither
 * touches the store directly. Every method returns plain JSON-safe data.
 */
import { readStanding, removeStanding, type StandingRule } from "./standing.js";
import { recordStandingAnswer } from "./standingOffers.js";
import { cardItemId, readWorkSnapshot, requestWaitId, withWaitTiming } from "./workSnapshot.js";
import { changeFocusInterruption, finishFocus, focusOrder, holdFocusNotices, readFocus, startFocus } from "./focusPeriod.js";
import { changeDecisionBreak, decisionBreakView, type DecisionBreakChange } from "./decisionBreak.js";
import { changeDailyGoal, dailyGoal, type DailyGoal, type DailyGoalChange } from "./dailyGoal.js";
import { fitDay, fitStepOf, movedWhy, tomorrowStart, type DayFitChange, type DayFitRecord, type DayFitView, type FitAsk } from "./dayFit.js";
import { digestBackends } from "./notify.js";
import { acceptLeftOut } from "./notBuilt.js";
import { changeOffDuty, offDutyCoverage, offDutyView, type OffDutyChange, type OffDutyCoverage, type OffDutyView } from "./offDuty.js";
import { changeSchedule, reconcileScheduleQuestions, saveSchedule, scheduledWork, stopSchedule, type ScheduleChange, type ScheduledWork } from "./recurring.js";
import { addEntry, checkRecord, checkReturn, checkTarget, parkWhy, removeEntries, sideWorkView, type SideEntry, type SideWork, type SideWorkChange, type SideWorkView } from "./sideWork.js";
import { randomUUID } from "node:crypto";
import type { FocusInterruptionChange, FocusRecap, FocusRequest, FocusSubject } from "./focusFirewall.js";
import { boardStepKnown, FOCUS_UNAVAILABLE, PROJECT_UNAVAILABLE, readWorkBoard, readWorkProject, updateWorkBoard, workBoardWouldChange } from "./workInputs.js";
import { WaitClock, type WaitMemory, type WaitTiming } from "./waitClock.js";
import { claimedAttempt, coversExactly, helpClaimKey, HelpClaims, helpRequestKey, independentRefusal, isPreparingStage, projectHelp, scopeRevisionOf, type HelpAuthority, type HelpClaim, type HelpProjection, type PreparingStage } from "./helpOverTime.js";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { answerCard as answerCardInFile, answersForTask, fileOldReports, raiseCard as raiseCardInFile, type RaiseResult } from "./cards.js";
import { reopenStrandedPlan } from "./strandedPlan.js";
import { artifactFileFor, artifactFiles, importArtifacts, MAX_CARD_ARTIFACTS, type ImportedArtifacts } from "./artifacts.js";
import {
  addPlan,
  addProposal,
  addQuickTask,
  addTask,
  createProject,
  draftPlan,
  nextReadyTask,
  heldReason,
  planInTheWay,
  nextReadyTaskIn,
  promoteProposal,
  requirePlan,
  requireTask,
  resolveModule,
  setPlanStatus,
  movePlan,
  pausePlan,
  planQueue,
  samePlanBarrier,
  settlePlanIfComplete,
  taskSize,
  isOperatorTask,
  newId,
  isSelfProject,
  operatorStepsDue,
  operatorWaitReason,
  type NewProjectInput,
  type PlanDraftInput,
  type PlanRevisionInput,
  revisePlan,
  type NewTaskInput
} from "./model.js";
import { hostFixItChecks, syncFixIts, type FixItSync, type Runner } from "./fixIt.js";
import { applyMomentumAnswer, askedCard, isMomentumCard, MOMENTUM_ENV } from "./momentum.js";
import { importGovernedPlan, type ImportReport } from "./governed.js";
import { VELOCITY_TIME_ZONE, portfolioVelocity, projectVelocity, type PortfolioVelocity, type VelocityOptions, type VelocityView } from "./velocity.js";
import type { NoteView } from "./notes.js";
import { readOriginalAsk, requesterProject, saveOriginalAsk } from "./briefScope.js";
import { prepareConversationTask, restartRefusal, stopRefusal, type ConversationTaskInput } from "./conversation.js";
import { detectRefusal, isDetectTask, prepareDetectTask } from "./detectServices.js";
import { draftAuthor, hasFixTask, isFixing, prepareFixTask, prGapHolds, readLedger, writeLedger, type DraftAuthor, type FlowLedger, type FlowPr } from "./prFlow.js";
import { fixLaunchWait } from "./prCustody.js";
import {
  BOARD_SCHEMA,
  applyRefresh,
  boardView,
  findStep,
  mergeBoard,
  parseBoard,
  prepareStepTask,
  prsLanded,
  readBoard,
  readPrs,
  restoreWording,
  reviseStep,
  stepBusyReason,
  stepSelectionRevision,
  trackedPrs,
  writeBoard,
  type BoardFile,
  type BoardImportReport,
  type BoardInstruction,
  type BoardRefreshReport,
  type BoardStep,
  type BoardView,
  type PrReader,
  type RunningApp,
  boardFile
} from "./board.js";
import { ownStep, type OwnStepInput } from "./ownStep.js";
import { activePlugins, addPlugin, listPlugins, pluginLines, pluginTask, removePlugin, turnOffPlugin, turnOnPlugin, type PluginHost } from "./plugins.js";
import type { PluginChange, PluginStartRequest, PluginView } from "./pluginShape.js";
import { keepMessages, nextCheckedAt } from "./instructions.js";
import { closeCard } from "./recoverStuck.js";
import { closeLiveReleases, storeProjects, type StoreReader, type StoreRelease } from "./appStore.js";
import { appStoreHistory, productionDeploys, recordPastLines, repoProblem, type DeploySource, type GithubGet, type ImportReport as PastReleaseImport, type PastLine } from "./releaseImport.js";
import { appStoreLookup, channelOf, checkReleases, publicSiteReader, readReleaseRecord, recordReleaseHealth, releaseSummary, releaseWatchesProblem, releaseWeeks, type AppLookup, type ReleaseCheckReport, type ReleaseProject, type ReleaseReaders, type ReleaseSummary, type ReleaseWatch, type ReleaseWeeks, type SiteReader } from "./releases.js";
import { checkProductHealth, customerPageViews, readProductHealth, releaseHealthFailures } from "./productHealth.js";
import { customerPagesProblem } from "./customerPages.js";
import { countingProblem, fullReportFile, productUsage, siteCounting, usageSourcesProblem, type ProductUsage } from "./productUsage.js";
import { checkAdvice, checkOffer, queueTrial, trialUpdates } from "./productAdvice.js";
import { checkProductRenewals, publicRenewalReader } from "./productRenewal.js";
import { productRecoveries } from "./productRecovery.js";
import { changeTradeOffs, tradeOffViews, type TradeOffChange } from "./tradeOffs.js";
import { finishedWaiting, type FinishedWaiting } from "./finishedWaiting.js";
import { closeLiveDeploys, foldDeploySteps, isDeployStep, shipsWithApp, stepDeploys } from "./deployStep.js";
import { commitIn, readSitePublishes, readSiteSettings, siteShips } from "./sitePublish.js";
import { applyOperatorSteps, stoppedAtYou, syncOperatorSteps, type StoppedAtYou } from "./operatorSteps.js";
import { asideAsks, asideGroups, asideKey, asideLabel, asideMembers, asideStepsOf, bringBackAside, resolveAsideScope, setAside, type AsideReason, type AsideScope } from "./setAside.js";
import { bringBackPlan, parkPlan } from "./planBurner.js";
import { planLink } from "./returns.js";
import { savePlan, savePlanReply, type SavePlanInput, type SavePlanResult } from "./savePlan.js";
import { bringBack, letGo, park, planPark, planWaiting, wakeParked, type ParkWaiting, type ParkWake } from "./backBurner.js";
import { PING_KINDS, pingChoices } from "./pingKinds.js";
import { checkPersonaNames, DEFAULT_INDEX, namedPersonas, setPersonaNameSource, type Persona } from "./personas.js";
import { LOOP_FLAG_ENV, loopGate, projectCap, type GateState } from "./rails.js";
import { mayStartIn, notePass, passedLately, pressReason, selfStartOn, startedByItself } from "./selfStart.js";
import { LoopStore, withFileLock, type CardsFile, type LoopConfig } from "./store.js";
import { checkLook, keepLook as keepLookIn, readLook, type LastLook } from "./lastLook.js";
import { ProjectDrafts } from "./drafts.js";
import { DeclaredVisions } from "./visions.js";
import { portfolioTrace, suggestSynthesis, traceIntentions, VisionLedger, type IntentionTraceView, type LedgerInput, type LedgerReceipt, type PortfolioTraceView, type SynthesisView } from "./visionTrace.js";
import { VisionCheckpoints } from "./visionCheckpoint.js";
import { ARCADIA_VISION_SOURCES, recoverVision, type VisionRecovery } from "../ask/visionRecovery.js";
import type { VisionAuthor } from "./visions.js";
import { DirectSessions, defaultFindPaths } from "./directSessions.js";
import { CliWorkerLauncher } from "./workers.js";
import { readTaskSession, recordedWorkerSteps, taskActiveAt, taskLastOutput, taskProgress, type SessionSource, type TaskProgress, type TaskSession } from "./session.js";
import { harnessById, type HarnessAdapter } from "./harness/index.js";
import { agentSettingsView, checkAgentSettings } from "./agents.js";
import { choiceWords, resolveChoice } from "./harness/models.js";
import { sampleRequestKey, sampleVariant } from "./startupSample.js";
import { endHold, holdChoice } from "./hold.js";
import { recoveryFor, recoveryOn } from "./recovery.js";
import { before, nextSteps, stillYours, type NextSteps } from "./nextStep.js";
import type { RankedWork } from "./workPriority.js";
import { HANDLED_SHOWN, handledSince, operatorSince, readTriageRecord, triage, triageFacts, triageOn, type Triage, type TriageView } from "./triage.js";
import { troublesOf } from "./trouble.js";
import { changeTaskNote, correctWorkerNote, handLaunchHeld, noteToWorker, LaunchBusyError, LaunchClaimedError, type CommitHold, launchRefusal, launchTask, launchTaskLocked, pollWorkers, resumeRefusal, resumeTask, runTick, taskNotes, withLaunchLock, type LaunchResult, type ProjectTickReport, type TickDeps, type TickReport } from "./tick.js";
import type {
  CardBatch,
  DecisionCard,
  LoopModule,
  LoopPlan,
  LoopProject,
  LoopProjectSettings,
  LoopProposal,
  LoopTask,
  PlanStatus,
  TaskAttempt,
  TaskStatus,
  WorkerLauncher
} from "./types.js";
import { DIGEST_MAX_MINUTES, iconChoiceProblem, INSTRUCTIONS_MAX, pushAllows, reviewSkillProblem, roomPushProblem, type PortfolioSettings, type PortfolioSettingsPatch } from "./types.js";
import { assertHttpUrl, assertNtfyTopic, newNtfyTopic, pushSecrets, secretsFilePath, withPushSecrets } from "./push.js";
import { createProjectFromFolder, listFolders, projectsRoot, resolveFolder, writeProjectLook, type FolderListing, type NewProjectReport, type NewProjectRequest, type ProjectLook } from "./newProject.js";
import { setUpBoardProject, type SetUpResult } from "./setUpBoard.js";
import { checkPlaceLinks } from "./places.js";
import { loopStateDirFor, wayReport } from "./way.js";
import type { WayStatus } from "../projects/wayDrift.js";
import { ensureWorkspaceProject, type WorkspaceRegistration } from "../projects/registerProject.js";
import { withDatabase, withReadOnlyDatabase } from "../db/connection.js";
import { getWorkspacePaths } from "../workspace/paths.js";
import { resolveWorkspace } from "../workspace/resolve.js";
import { ArcadiaLocal, defaultLocalPaths, realLocalDeps, type LocalAction, type LocalChange, type LocalDeps, type LocalStatus } from "./local.js";

export interface ProjectSummary {
  slug: string;
  title: string;
  counts: Record<TaskStatus, number>;
  approvedPlans: number;
  openProposals: number;
  openCards: number;
  next: { planId: string; taskId: string; title: string; persona: string } | null;
  /** Why the loop would not start work here right now, or null if it would. */
  blockedBy: string | null;
  unavailable?: string;
}

export interface LoopStatus {
  gate: GateState;
  projects: ProjectSummary[];
  openCards: number;
}

export interface LoopSwitches {
  /** config.json "enabled" (`arcadia loop enable`). */
  enabled: boolean;
  /** The OFF switch file is set (`arcadia loop off`). */
  killed: boolean;
  /** ARCADIA_LOOP=1 in this process's environment. */
  flag: boolean;
}

export interface CardQuery {
  project?: string;
  /** true: unanswered cards with options, and open fix-it cards. */
  open?: boolean;
  limit?: number;
}

const EMPTY_COUNTS: Record<TaskStatus, number> = { ready: 0, running: 0, "needs-you": 0, done: 0, failed: 0, skipped: 0 };

/** A question from the coordinator: two to four options, by position; `recommended` is an index. */
export interface CoordinatorCardInput {
  question: string;
  body: string;
  options: { label: string; consequence: string }[];
  recommended?: number | null;
  links?: string[];
}

/** A Discord channel alias or id, as `arcadia loop discord --channel` takes it (src/ping/operatorPing.ts OPERATOR_PING_CHANNEL_PATTERN). */
const DISCORD_CHANNEL = /^[a-z0-9][a-z0-9_-]{0,31}$|^\d{17,20}$/;

/** A conversation task's start: the launch, or the reason its worker didn't start (the task then waits on its card). */
export interface ConversationLaunch {
  task: LoopTask;
  launch: LaunchResult | null;
  failure: string | null;
}

/** A custom or test loop state must never implicitly read the live workspace. */
function recoverCheckpointVision(stateDir: string, env: NodeJS.ProcessEnv): VisionRecovery | undefined {
  try {
    const { workspacePath } = resolveWorkspace({ env });
    if (!workspacePath || path.resolve(stateDir) !== path.join(workspacePath, "loop")) return undefined;
    return withReadOnlyDatabase(workspacePath, (db) => recoverVision(db));
  } catch {
    return undefined;
  }
}

/** What a reviewed board step says and may do; a change to any of it before the claim refuses the launch. */
function boardStepScope(step: BoardStep): string {
  return JSON.stringify([step.code, step.project, step.kind, step.title, step.detail, step.acceptance, step.persona, step.allowTools, step.parked ?? null, Boolean(step.doneAt), step.taskId ?? null]);
}

/** What one help pass did for a request's highest stage (LoopApi.advanceHelp). */
export interface HelpAdvance {
  key: string;
  project: string;
  requestId: string;
  stage: PreparingStage;
  action: "dispatched" | "recorded" | "blocked" | "proposal" | "deferred";
  attemptId: string | null;
  reason: string | null;
}

/** A deliberate press's key from the operator app (LoopApi.launchBoardStep). */
const REQUEST_KEY = /^[A-Za-z0-9_-]{8,64}$/;

/** Whether a part stands ticked once this change is made. */
function ticksPart(step: BoardStep, patch: { checked?: number[]; tick?: { index: number; checked: boolean } }, part: number): boolean {
  return patch.tick?.index === part ? patch.tick.checked : (patch.checked ?? step.checked ?? []).includes(part);
}

/** The goal whose step comes first: the one from before the shortening swapped in a smaller one, while that swap stands. */
function firstGoalTitle(goal: DailyGoal, shortened: DayFitRecord | null): string | null {
  const first = shortened?.goalBefore && isDeepStrictEqual(goal, shortened.goalAfter) ? shortened.goalBefore : goal;
  return "title" in first ? first.title : null;
}

/** Takes back one move of today's shortening, leaving the step as it was before it. Mutates the step. */
function takeBack(step: BoardStep, moved: DayFitRecord["moved"][number]): void {
  bringBack(step);
  step.parkedTimes = Math.max(0, (step.parkedTimes ?? 1) - 1);
  if (step.parkedTimes === 0) delete step.parkedTimes;
  if (moved.cameBack) step.cameBack = moved.cameBack;
}

/** A board step's task, when it was launched, from projects already read: reading a big project again for every step is most of what a page waits for. */
const taskIn = (projects: ReadonlyMap<string, LoopProject>) => (step: BoardStep): LoopTask | undefined =>
  step.taskId ? projects.get(step.project)?.tasks.find((task) => task.id === step.taskId) : undefined;

export interface ReadContext { stateDir: string; env: NodeJS.ProcessEnv; now: Date; waits: WaitMemory }

export class LoopApi {
  readonly store: LoopStore;
  private readonly waits: WaitClock;
  /** Help over time's durable claims (helpOverTime.ts), one per project, request, scope revision and stage. */
  readonly helpClaims: HelpClaims;
  /** How Arcadia Local runs programs; tests swap in fakes so the real proxy is never touched. */
  localDeps: LocalDeps = realLocalDeps;

  constructor(stateDir: string, private readonly env: NodeJS.ProcessEnv = process.env, private readonly clock: () => Date = () => new Date(), recoverVision = () => recoverCheckpointVision(stateDir, env)) {
    this.store = new LoopStore(stateDir);
    // Every name this process shows or writes follows this host's Settings (personas.ts personaName).
    setPersonaNameSource(() => this.store.readConfig().personaNames ?? {});
    this.waits = new WaitClock(stateDir);
    this.helpClaims = new HelpClaims(stateDir);
    this.drafts = new ProjectDrafts(this.store, clock, boardStepKnown(this.store.stateDir));
    this.visions = new DeclaredVisions(this.store, (slug) => this.drafts.context(slug).consent.operator, clock);
    this.visionLedger = new VisionLedger(this.store.stateDir, () => this.visions.portfolio(), (slug) => this.store.readProject(slug) !== null, clock);
    this.visionCheckpoints = new VisionCheckpoints(this.store, this.visions, this.visionLedger, ARCADIA_VISION_SOURCES.project, recoverVision, clock);
    this.directSessions = new DirectSessions(this.store, () => this.store.listProjectSlugs().flatMap((slug) => this.store.readProject(slug) ?? []), clock, defaultFindPaths(env));
  }

  /** Sessions opened directly in coding agents (directSessions.ts): a record for Activity, never authority. */
  readonly directSessions: DirectSessions;

  /** Each Project's draft Design and draft Plan, shared by Operator and coding agents (drafts.ts). Never approves or starts anything. */
  readonly drafts: ProjectDrafts;

  /** The operator's declared portfolio vision and one per Project (visions.ts). Operator-written; grants nothing. */
  readonly visions: DeclaredVisions;

  /** Evidence, deferrals, aspirations, links and operator choices for the vision trace (visionTrace.ts). Append-only; grants nothing. */
  readonly visionLedger: VisionLedger;
  readonly visionCheckpoints: VisionCheckpoints;

  /** Each intention F01–F14 traced through its Project's Plan steps and the ledger. Derived on every read. */
  visionTrace(recovery: VisionRecovery): IntentionTraceView {
    return traceIntentions(recovery, this.store.readProject(recovery.project), this.visionLedger.entries(), this.clock());
  }

  /** Projects linked to the portfolio's aspirations; only authorized contributions appear. */
  portfolioTrace(): PortfolioTraceView {
    return portfolioTrace(this.visions.portfolio(), this.store.listProjectSlugs().filter((slug) => this.store.readProject(slug) !== null), this.visionLedger.entries(), this.visionCheckpoints.hasLocalMilestone);
  }

  /** The suggested portfolio synthesis beside the operator's declarations and the observed links. */
  visionSynthesis(): SynthesisView {
    return suggestSynthesis(this.visions.portfolio(), this.portfolioTrace(), this.visionLedger.entries());
  }

  /** Records one ledger entry; operator-only kinds refuse other authors. */
  recordVision(input: LedgerInput, meta: { requestId: string; by: VisionAuthor }): LedgerReceipt {
    const receipt = this.visionLedger.record(input, meta, () => this.visionSynthesis());
    if (input.kind === "review") this.visionCheckpoints.observe("milestone-review");
    return receipt;
  }

  // ---- Arcadia Local: the LiteLLM proxy (Issue #2376). The Operator app calls these; nobody edits its YAML. ----

  private local(): ArcadiaLocal {
    return new ArcadiaLocal(defaultLocalPaths(this.env), this.localDeps);
  }

  localStatus(): LocalStatus {
    return this.local().status();
  }

  /** 0 means no paid spend: paid models are parked and max_budget is never written as 0. */
  localSetBudget(usd: number, duration?: string): LocalChange {
    return this.local().setBudget(usd, duration);
  }

  localControl(action: LocalAction): { action: LocalAction; did: string[]; loaded: boolean } {
    return this.local().control(action);
  }

  /** Stores a provider key in the keychain (never in YAML) and points the config at it. */
  localSetKey(key: string): LocalChange {
    return this.local().setKey(key);
  }

  // ---- reading ----

  protectedFocus() {
    return readFocus(this.store, this.env, this.clock(), (focus) => {
      if (focus.kind !== "creative" || !focus.vision) return;
      const scope = focus.vision.scope === "portfolio" ? { kind: "portfolio" as const } : { kind: "project" as const, slug: focus.project };
      try {
        const view = this.visions.view(scope);
        if (scope.kind === "project" && view.consent !== "on") return;
        return view.revisions.find(({ revision }) => revision === focus.vision?.revision)?.text;
      } catch {
        // The optional vision must not take the block or its firewall off screen.
        return;
      }
    });
  }

  resumeStep() {
    const saved = this.store.readCards().resumeStep;
    if (!saved) return null;
    const step = this.resumableStep(saved.code, saved.project);
    return step ? { code: step.code, title: step.title, project: saved.project } : null;
  }

  rememberStep(code: string, project: string) {
    if (!this.resumableStep(code, project)) throw new Error("This step is no longer available to resume.");
    return this.store.updateCards((file) => {
      file.resumeStep = { code, project };
      return { code };
    });
  }

  /** What the operator last saw of this step or focus, on any device (lastLook.ts). */
  lastLook(focus: Pick<FocusSubject, "kind" | "id" | "project">): LastLook | null {
    return readLook(this.store.readCards().lastLooks, focus);
  }

  /** Keep a look if it is later than the one kept; returns the look that stands. */
  keepLook(look: unknown): LastLook {
    const checked = checkLook(look);
    return this.store.updateCards((file) => keepLookIn((file.lastLooks ??= {}), checked, this.clock()));
  }

  private resumableStep(code: string, project: string) {
    return this.board().steps.find((step) => step.code === code && step.project === project && !step.parked && !this.boardStepDone(step));
  }

  dailyGoal() {
    return dailyGoal(this.store.readCards(), this.clock());
  }

  focusChoice(): import("./focusCommitment.js").FocusChoice | null {
    return this.store.readCards().focusChoice ?? null;
  }

  setFocusChoice(choice: import("./focusCommitment.js").FocusChoice | null) {
    return this.store.updateCards((file) => {
      if (choice) file.focusChoice = choice;
      else delete file.focusChoice;
      return choice;
    });
  }

  offDuty(): OffDutyView {
    return { ...offDutyView(this.store.readCards(), this.clock()), coverage: this.offDutyCoverage() };
  }

  changeOffDuty(change: OffDutyChange): OffDutyView {
    return { ...changeOffDuty(this.store, change, this.clock()), coverage: this.offDutyCoverage() };
  }

  /** Read again each time: whether the worker watch is running and a channel could take an exception now. */
  private offDutyCoverage(): OffDutyCoverage {
    let config: LoopConfig;
    try {
      config = this.store.readConfig();
    } catch {
      // Unreadable settings can't stop the operator leaving; the view says the channels can't be checked.
      return offDutyCoverage(this.store.lastWatchAt(), null, this.clock());
    }
    let workspace: string | null = null;
    if (config.discord.enabled) {
      try {
        workspace = resolveWorkspace({ env: this.env }).workspacePath ?? null;
      } catch {
        // No workspace: Discord has no outbox, so it can't take a ping.
      }
    }
    const backends = digestBackends(config, { stateDir: this.store.stateDir, workspace, report: () => undefined });
    const choices = this.store.listProjectSlugs().map((slug) => {
      try {
        return this.store.readProject(slug)?.settings.push;
      } catch {
        // A damaged project file says nothing about its pings.
        return undefined;
      }
    });
    // With no project yet, a ping about the setup itself still follows the portfolio's channels.
    const channel = backends.some((backend) => !choices.length || choices.some((choice) => pushAllows(choice, backend.name)));
    return offDutyCoverage(this.store.lastWatchAt(), channel, this.clock());
  }

  /** Decisions that can wait, offered together at a natural break (decisionBreak.ts). */
  decisionBreak() {
    return decisionBreakView(this.store.readCards(), this.breakOrder(), this.clock());
  }

  changeDecisionBreak(change: DecisionBreakChange) {
    return changeDecisionBreak(this.store, change, this.breakOrder(), this.clock());
  }

  private breakOrder() {
    try {
      return focusOrder(this.store, this.env, this.clock());
    } catch {
      // An unreadable order hides no decision: each says its deadline is unknown.
      return null;
    }
  }

  changeDailyGoal(change: DailyGoalChange) {
    return changeDailyGoal(this.store, change, this.clock());
  }

  /** The one step of the operator's that fits the time, device and energy they have, and today's shortening (dayFit.ts). */
  dayFit(asked?: FitAsk): DayFitView {
    const { projects, damaged } = this.focusProjects();
    this.bringBoardUpToDate(projects, damaged);
    const steps = (readWorkBoard(this.store.stateDir).board?.steps ?? []).filter((step) => !damaged.has(step.project));
    const now = this.clock();
    const file = this.store.readCards();
    const goal = dailyGoal(file, now);
    const goalTitle = "title" in goal ? goal.title : null;
    const shortened = file.dayFit?.day === goal.day ? file.dayFit : null;
    const fit = asked
      ? fitDay(steps.filter((step) => this.fitsToday(step, shortened)).map(fitStepOf), asked.minutes, asked.device, firstGoalTitle(goal, shortened), asked.energy)
      : { step: null, usualStep: null, others: { tooLong: 0, needsDesk: 0, unknownMinutes: 0 } };
    return {
      day: goal.day, asked: asked ?? null, ...fit, goal,
      smallerGoal: fit.step && fit.step.title !== goalTitle ? fit.step.title : null,
      shortened,
    };
  }

  /**
   * Shortens today, or undoes today's shortening. Every other open step of the operator's moves to the back burner
   * until the start of tomorrow, with the reason; one that can't move stays and says why. Shortening again first takes
   * back what the last one moved, so the new time or energy chooses from the whole day. Undo brings back only
   * steps still parked by this shortening, and the goal only while it is as the shortening left it.
   */
  changeDayFit(change: DayFitChange): DayFitView {
    const now = this.clock();
    const at = now.toISOString();
    const before = dailyGoal(this.store.readCards(), now);
    if (change.day !== before.day) throw new Error("The day changed. Refresh Focus to see today.");
    const { projects, damaged } = this.focusProjects();
    this.bringBoardUpToDate(projects, damaged);
    const busy = (step: BoardStep) => this.boardStepBusy(step);
    if ("undo" in change) {
      const record = this.store.readCards().dayFit;
      if (record?.day !== before.day) throw new Error("Today hasn't been shortened, so there's nothing to undo.");
      const restored: string[] = [];
      const left: { code: string; why: string }[] = [];
      updateWorkBoard(this.store.stateDir, now, () => damaged, (board) => {
        for (const moved of record.moved) {
          const step = board.steps.find((entry) => entry.code === moved.code && entry.project === moved.project);
          if (!step) left.push({ code: moved.code, why: "It is no longer on the Focus Board." });
          else if (step.parked?.at !== moved.parkedAt) left.push({ code: moved.code, why: "It changed after it was moved, so it stays as it is now." });
          else {
            takeBack(step, moved);
            restored.push(step.code);
          }
        }
        return { changed: restored.length > 0, result: null };
      });
      let goalRestored = false;
      this.store.updateCards((file) => {
        if (record.goalBefore && isDeepStrictEqual(dailyGoal(file, now), record.goalAfter)) {
          file.dailyGoal = record.goalBefore;
          goalRestored = true;
        }
        if (file.dayFit?.at === record.at) delete file.dayFit;
      });
      return { ...this.dayFit(), undone: { restored, left, goalRestored } };
    }
    const { minutes, device, energy, goal: goalChoice } = change.shorten;
    const wake = { kind: "date" as const, on: tomorrowStart(now).toISOString() };
    const last = this.store.readCards().dayFit;
    const prior = last?.day === before.day ? last : null;
    const goalTitle = firstGoalTitle(before, prior);
    const outcome = updateWorkBoard(this.store.stateDir, now, () => damaged, (board) => {
      const kept: DayFitRecord["moved"] = [];
      let tookBack = false;
      for (const entry of prior?.moved ?? []) {
        const step = board.steps.find((candidate) => candidate.code === entry.code && candidate.project === entry.project);
        // A step changed since it was moved is the operator's own again, so this shortening no longer claims it.
        if (step && step.parked?.at !== entry.parkedAt) continue;
        // One that can't be read now (its project's file is damaged) keeps its entry, so undo can still find it.
        if (!step || this.boardStepDone(step) || busy(step)) kept.push(entry);
        else {
          takeBack(step, entry);
          tookBack = true;
        }
      }
      const open = board.steps.filter((step) => step.kind === "you" && !step.parked && !this.boardStepDone(step));
      const fit = fitDay(open.filter((step) => !busy(step)).map(fitStepOf), minutes, device, goalTitle, energy);
      const moved: DayFitRecord["moved"] = [];
      const stayed: DayFitRecord["stayed"] = [];
      for (const step of open) {
        if (step.code === fit.step?.code) continue;
        const said = { code: step.code, project: step.project, title: step.title };
        const status = this.boardTaskOf(step)?.status;
        if (busy(step)) {
          stayed.push({ ...said, why: status === "running" ? "A worker is on it now." : "It waits on your answer to its card." });
          continue;
        }
        const plan = planPark(step, wake, false, board.steps, { done: (s) => this.boardStepDone(s), busy }, this.boardTaskOf(step), now);
        if ("refusal" in plan) {
          stayed.push({ ...said, why: plan.refusal });
          continue;
        }
        const cameBack = step.cameBack ?? undefined;
        park(step, wake, movedWhy(minutes), "operator", at);
        moved.push({ ...said, returnsAt: wake.on, parkedAt: at, ...(cameBack ? { cameBack } : {}) });
      }
      return { changed: tookBack || moved.length > 0, result: { fit, moved: [...kept, ...moved], stayed } };
    });
    this.store.updateCards((file) => {
      const current = dailyGoal(file, now);
      const prior = file.dayFit?.day === current.day ? file.dayFit : undefined;
      const smaller = goalChoice === "smaller" && outcome.fit.step && outcome.fit.step.title !== ("title" in current ? current.title : null)
        ? outcome.fit.step.title : null;
      let after: DailyGoal = current;
      if (smaller && current.state === "set") after = { ...current, title: smaller };
      else if (smaller && current.state === "unset") after = { day: current.day, state: "set", title: smaller, stopTime: null };
      if (after !== current) file.dailyGoal = after;
      const goalBefore = prior?.goalBefore ?? (after !== current ? current : undefined);
      file.dayFit = {
        day: current.day, at, minutes, device, ...(energy === "low" ? { energy } : {}), step: outcome.fit.step?.code ?? null,
        moved: outcome.moved,
        stayed: outcome.stayed,
        ...(goalBefore ? { goalBefore, goalAfter: after } : {}),
      };
    });
    return this.dayFit({ minutes, device, ...(energy ? { energy } : {}) });
  }

  /** An open step of the operator's that is free to do now: not done, or busy with a worker or a card, and not parked, except by today's shortening. */
  private fitsToday(step: BoardStep, shortened: DayFitRecord | null): boolean {
    const free = !step.parked || !!shortened?.moved.some((moved) => moved.code === step.code && moved.project === step.project && moved.parkedAt === step.parked?.at);
    return step.kind === "you" && free && !this.boardStepDone(step) && !this.boardStepBusy(step);
  }

  private boardStepBusy(step: BoardStep): boolean {
    const status = this.boardTaskOf(step)?.status;
    return status === "running" || status === "needs-you";
  }

  beginFocus(input: FocusRequest) {
    const now = this.clock();
    if (input.kind === "creative") {
      const title = input.title.trim();
      if (!title || title.length > 200) throw new Error("Name what you want to explore in 200 characters or fewer.");
      const starts = input.startsAt === undefined ? now : new Date(input.startsAt);
      if (!Number.isFinite(starts.getTime()) || starts < now) throw new Error("Choose a future start or start now.");
      const projectVision = this.visions.view({ kind: "project", slug: input.project });
      let vision: Extract<FocusSubject, { kind: "creative" }>["vision"];
      if (projectVision.consent === "on" && projectVision.current) {
        vision = { scope: "project", revision: projectVision.revision };
      } else {
        const portfolio = this.visions.view({ kind: "portfolio" });
        if (portfolio.current) vision = { scope: "portfolio", revision: portfolio.revision };
      }
      return startFocus(this.store, {
        kind: "creative", id: randomUUID(), project: input.project, title, minutes: input.minutes, ...(vision ? { vision } : {})
      }, now, undefined, starts);
    }
    const entry = input.kind === "step"
      ? this.board().steps.find((step) => step.code === input.id && step.project === input.project)
      : this.getProject(input.project).tasks.find((task) => task.id === input.id && !task.withdrawn);
    if (!entry) throw new Error("The selected step could not be found.");
    return startFocus(this.store, { ...input, title: entry.title }, now, (file) => {
      this.releaseSideParks(this.takeSideEntries(file, input), now);
    });
  }

  changeFocusInterruption(change: FocusInterruptionChange) {
    changeFocusInterruption(this.store, this.env, this.clock(), change);
    return this.protectedFocus();
  }

  endFocus(since: string, id?: string) {
    const recap = finishFocus(this.store, since, this.env, this.clock(), undefined, id);
    this.returnSideSteps(since);
    return recap;
  }

  /** Side work kept for later, commitments a switch set aside, and what came back as asked (sideWork.ts). */
  sideWork(): SideWorkView {
    return sideWorkView(this.store.readCards(), this.clock());
  }

  /**
   * Turns to side work during a protected focus (F04). Keep: the side work waits with its return (an idea is kept
   * word for word on its project's back burner, a step goes on the Focus Board's back burner). Switch: the
   * protection moves to the side step, or ends with the usual recap for an idea, and the displaced work goes on the
   * back burner when it can, with its working record and its return. Dismiss puts away one entry.
   */
  changeSideWork(change: SideWorkChange): SideWorkView & { recap?: FocusRecap } {
    const now = this.clock();
    const at = now.toISOString();
    if ("dismiss" in change) {
      this.store.updateCards((file) => {
        this.releaseSideParks(removeEntries(file, (entry) => entry.id !== change.dismiss), now);
      });
      return this.sideWork();
    }
    const switching = "switch" in change;
    const input = switching ? change.switch : change.keep;
    const returns = checkReturn(input.returns, now);
    const target = checkTarget(input.target);
    const record = switching ? checkRecord(change.switch.record) : undefined;
    const { since, kind, id, project } = input.focus;
    const apply = (file: CardsFile) => {
      // Keep the focus fixed through the draft and board writes. A step switch keeps the same start time.
      const focus = file.focus;
      if (!focus || focus.kind === "creative" || focus.since !== since || focus.kind !== kind || focus.id !== id || focus.project !== project) {
        throw new Error("This focus already ended or changed on another device.");
      }
      let side: SideWork;
      if (target.kind === "step") {
        const step = this.board().steps.find((entry) => entry.code === target.code && entry.project === target.project);
        if (!step) throw new Error("That step could not be found.");
        if (focus.kind === "step" && focus.id === step.code && focus.project === step.project) throw new Error("That is already the protected step.");
        if (this.boardStepDone(step)) throw new Error(`${step.code} is already done.`);
        side = { kind: "step", id: step.code, project: step.project, title: step.title };
      } else {
        if (switching && returns.kind === "focus-ends") {
          throw new Error(`Switching to an idea ends this focus, so choose a time for “${focus.title}” to come back.`);
        }
        const receipt = this.drafts.submit(target.project, {
          requestId: `side-${randomUUID()}`, baseRevision: 0, by: { surface: "operator" },
          ops: [{ op: "add", kind: "idea", text: target.text }],
        });
        const ideaId = receipt.itemIds[0];
        if (!ideaId) throw new Error("The idea could not be kept.");
        side = { kind: "idea", id: ideaId, project: target.project, title: target.text };
      }
      const displaced: SideWork = { kind: focus.kind, id: focus.id, project: focus.project, title: focus.title };
      const entry: SideEntry = {
        id: `side_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
        role: switching ? "displaced" : "kept",
        work: switching ? displaced : side,
        beside: switching ? side.title : displaced.title,
        at, since, returns,
        ...(record ? { record } : {}),
      };
      const picked = switching && side.kind === "step" ? this.takeSideEntries(file, side) : [];
      if (entry.work.kind === "step") this.parkSideStep(entry, now, picked);
      else {
        this.releaseSideParks(picked, now);
        if (entry.work.kind === "task") entry.stayed = "It stays in its plan; this record brings it back.";
      }
      addEntry(file, entry, now);
      if (switching && side.kind === "step") Object.assign(focus, side);
    };
    if (switching && target.kind === "idea") {
      const recap = finishFocus(this.store, since, this.env, now, apply);
      this.returnSideSteps(since);
      return { ...this.sideWork(), recap };
    }
    this.store.updateCards(apply);
    return this.sideWork();
  }

  /** Puts a set-aside step on the Focus Board's back burner, or says why it stays. Mutates the entry. */
  private parkSideStep(entry: SideEntry, now: Date, picked: SideEntry[]): void {
    const at = now.toISOString();
    const { projects, damaged } = this.focusProjects();
    this.bringBoardUpToDate(projects, damaged);
    const busy = (step: BoardStep) => this.boardStepBusy(step);
    const wake: ParkWake = entry.returns.kind === "at" ? { kind: "date", on: entry.returns.at } : { kind: "someday" };
    const outcome = updateWorkBoard(this.store.stateDir, now, () => damaged, (board) => {
      const changed = this.releaseSideParksOnBoard(board, picked);
      const step = board.steps.find((candidate) => candidate.code === entry.work.id && candidate.project === entry.work.project);
      if (!step) return { changed, result: "It is no longer on the Focus Board." };
      if (step.parked) return { changed, result: "It was already on the back burner, so it keeps its own way back." };
      const status = this.boardTaskOf(step)?.status;
      if (busy(step)) return { changed, result: status === "running" ? "A worker is on it now, so it stays on the board." : "It waits on your answer to its card, so it stays on the board." };
      const plan = planPark(step, wake, false, board.steps, { done: (s) => this.boardStepDone(s), busy }, this.boardTaskOf(step), now);
      if ("refusal" in plan) return { changed, result: plan.refusal };
      park(step, wake, parkWhy(entry), "operator", at);
      return { changed: true, result: null };
    });
    if (outcome) entry.stayed = outcome;
    else entry.parkedAt = at;
  }

  /** At the end of a focus, steps set aside until then come back from the back burner, quietly: the operator is here. */
  private returnSideSteps(since: string): void {
    const now = this.clock();
    const at = now.toISOString();
    const due = (this.store.readCards().sideWork?.entries ?? [])
      .filter((entry) => entry.since === since && entry.returns.kind === "focus-ends" && entry.work.kind === "step" && entry.parkedAt);
    if (!due.length) return;
    try {
      updateWorkBoard(this.store.stateDir, now, () => new Set<string>(), (board) => {
        let changed = false;
        for (const entry of due) {
          const step = board.steps.find((candidate) => candidate.code === entry.work.id && candidate.project === entry.work.project);
          // A step changed by hand since it was set aside is the operator's own again.
          if (!step || step.parked?.at !== entry.parkedAt) continue;
          bringBack(step);
          step.cameBack = { at, why: "Back as you asked: the focus ended.", pingedAt: at };
          changed = true;
        }
        return { changed, result: undefined };
      });
    } catch {
      // An unreadable board stays as it is; the entry still says it came back.
    }
  }

  private takeSideEntries(file: CardsFile, target: Pick<SideWork, "kind" | "id" | "project">): SideEntry[] {
    const same = (entry: SideEntry) => entry.work.kind === target.kind && entry.work.id === target.id && entry.work.project === target.project;
    return removeEntries(file, (entry) => !same(entry));
  }

  private releaseSideParks(entries: SideEntry[], now: Date): void {
    if (!entries.some((entry) => entry.parkedAt)) return;
    updateWorkBoard(this.store.stateDir, now, () => new Set<string>(), (board) => ({
      changed: this.releaseSideParksOnBoard(board, entries), result: undefined,
    }));
  }

  private releaseSideParksOnBoard(board: BoardFile, entries: SideEntry[]): boolean {
    let changed = false;
    for (const { work, parkedAt } of entries) {
      if (!parkedAt || work.kind !== "step") continue;
      const step = board.steps.find((candidate) => candidate.code === work.id && candidate.project === work.project);
      if (step?.parked?.at !== parkedAt) continue;
      bringBack(step);
      changed = true;
    }
    return changed;
  }

  holdFocusNotices(notices: FocusRecap["held"]) {
    return holdFocusNotices(this.store, notices, this.clock());
  }

  workSnapshot(scope?: readonly string[]): ReturnType<typeof readWorkSnapshot> {
    const now = this.clock();
    return withWaitTiming(readWorkSnapshot(this.store, this.env, now, scope), this.waits, now);
  }

  /**
   * The triage pass over a snapshot (triage.ts), with what Arcadia handled by
   * itself since `since` (the operator's last visit; the last day when absent,
   * unreadable or in the future). Null while triage is off. Reads only.
   */
  triage(snapshot?: ReturnType<typeof readWorkSnapshot>, launch = true, since?: string | null): TriageView | null {
    const result = this.triagePass(snapshot, launch);
    if (!result) return null;
    const now = this.clock().getTime();
    const asked = since ? Date.parse(since) : NaN;
    const from = Number.isFinite(asked) && asked <= now ? asked : now - 24 * 3_600_000;
    since = new Date(from).toISOString();
    try {
      const open = new Set(result.items.map((item) => item.key));
      const entries = handledSince(readTriageRecord(this.store.stateDir), since).filter((entry) => !open.has(entry.key));
      return { ...result, handled: { since, count: entries.length, entries: entries.slice(0, HANDLED_SHOWN) } };
    } catch {
      return { ...result, handled: null };
    }
  }

  /** The pass alone, without the record: what the shared order needs. Null while triage is off. */
  triagePass(snapshot?: ReturnType<typeof readWorkSnapshot>, launch = true): Triage | null {
    if (!triageOn(this.store)) return null;
    const work = snapshot ?? this.workSnapshot();
    return triage(work, { ...triageFacts(work), launch });
  }

  /** Since when each open item has been the operator's to act on, by its id, from the triage record. Empty when it can't be read: then no age is claimed. */
  private waitingSince(): Map<string, string> {
    try {
      return new Map(readTriageRecord(this.store.stateDir).entries.flatMap((entry) => {
        const at = operatorSince(entry);
        return at ? [[entry.key, at] as const] : [];
      }));
    } catch {
      return new Map();
    }
  }

  /** The next best step, and what can leave the list before it (nextStep.ts), from the shared order already read. Reads only. */
  nextSteps(ranked: readonly RankedWork[]): NextSteps {
    const { projects, damaged } = this.focusProjects();
    const answers = readWorkBoard(this.store.stateDir).board?.asideAnswers ?? [];
    const steps = this.boardOf(projects, damaged, false).steps.filter((step) => !damaged.has(step.project));
    const codes = (is: (step: BoardStep) => boolean) => new Set(steps.filter(is).map(({ code }) => code));
    const now = this.clock();
    // Only what some process will really start: without one, each keeps its press.
    const starting = new Set(passedLately(this.store.stateDir, now) ? this.selfStarting().map(({ code }) => code) : []);
    const taskOf = taskIn(projects);
    return nextSteps({ ranked, steps, done: codes((step) => this.boardStepDone(step, taskOf)), held: codes((step) => !!taskOf(step)?.onHold),
      starts: starting,
      started: codes((step) => step.kind !== "you" && startedByItself(taskOf(step), now)),
      moving: new Set([...projects.values()].filter(({ tasks }) => tasks.some(({ status }) => status === "running")).map(({ slug }) => slug)),
      projects: [...projects.values()], since: this.waitingSince(), answers, choice: this.focusChoice()?.id, now });
  }

  observeRequestWaits(): void {
    const now = this.clock();
    try {
      withWaitTiming(readWorkSnapshot(this.store, this.env, now), this.waits, now, true);
    } catch (error) {
      this.waits.invalidate();
      throw error;
    }
  }

  /**
   * Help over time (helpOverTime.ts, REQ-06) for every waiting operator request: read-only.
   * It starts nothing, calls no model, sends nothing and asks for no permission.
   */
  helpOverTime(scope?: readonly string[], authorities: readonly HelpAuthority[] = []): HelpProjection[] {
    return this.helpAt(this.clock(), scope, authorities);
  }

  /** helpOverTime at one given time, optionally over a snapshot the caller already read at that time. */
  private helpAt(now: Date, scope?: readonly string[], authorities: readonly HelpAuthority[] = [], read?: ReturnType<typeof readWorkSnapshot>): HelpProjection[] {
    const snapshot = read ?? withWaitTiming(readWorkSnapshot(this.store, this.env, now, scope), this.waits, now);
    let claims: HelpClaim[] = [];
    let claimsReadable = true;
    try {
      claims = this.helpClaims.read();
    } catch {
      claimsReadable = false;
    }
    const { board, unknown } = readWorkBoard(this.store.stateDir);
    let cards: DecisionCard[] = [];
    try {
      cards = this.store.readCards().cards;
    } catch {
      cards = [];
    }
    const killed = this.store.isKilled();
    return snapshot.projects.flatMap((entry) => {
      let project: LoopProject | null = null;
      try {
        project = readWorkProject(this.store, entry.slug);
      } catch {
        project = null;
      }
      const steps = unknown ? [] : board?.steps.filter((step) => step.project === entry.slug) ?? [];
      return entry.items.flatMap((item) => {
        let help: HelpProjection | null;
        try {
          help = projectHelp({ item, project, board: steps, cards: cards.filter((card) => card.project === entry.slug), now, killed, claims, authorities, env: this.env });
        } catch {
          // A damaged nested record offers no help; the snapshot already shows the item as needing a refresh.
          help = null;
        }
        if (!help) return [];
        // An unreadable claims ledger hides earlier results: treat them as unknown, which blocks further work.
        return claimsReadable ? [help] : [{ ...help, stage: null, proposals: [], gathered: null, candidate: null, candidateNote: null, mode: "proposal-only" as const,
          suppressed: { cause: "unverified" as const, reason: "The record of earlier help is unreadable, so no stage runs." } }];
      });
    });
  }

  /**
   * Prepares work for the highest stage each waiting request has reached, only where a separately verified
   * authority covers it exactly (helpOverTime.ts HelpAuthority). With none, nothing is read twice and nothing
   * starts: the stages stay proposals. A durable claim keyed by project, request, scope revision and stage is
   * written before the existing launch operation runs; a key is attempted at most once, and a claim whose result
   * is unknown blocks every further attempt for its request. Lower stages a host missed while away never run.
   */
  async advanceHelp(deps: Omit<TickDeps, "store" | "env" | "now">, authorities: readonly HelpAuthority[]): Promise<HelpAdvance[]> {
    if (authorities.length === 0) return [];
    const full: TickDeps = { ...deps, store: this.store, env: this.env, now: this.clock };
    return withLaunchLock(full, async () => {
      const results: HelpAdvance[] = [];
      for (const help of this.helpOverTime(undefined, authorities)) {
        const result = await this.advanceOne(full, help, authorities);
        if (result) results.push(result);
      }
      return results;
    });
  }

  private async advanceOne(deps: TickDeps, help: HelpProjection, authorities: readonly HelpAuthority[]): Promise<HelpAdvance | null> {
    const stage = help.stage;
    const preparing = isPreparingStage(stage) ? stage : null;
    let project: LoopProject | null;
    let claims: HelpClaim[];
    try {
      project = readWorkProject(this.store, help.project);
      if (!project) throw new Error("The project is missing.");
      // Recover each earlier dispatch of this request by its key before anything else: help's own receipt, or unknown.
      for (const claim of this.helpClaims.read().filter((row) => row.project === help.project && row.requestId === help.requestId && row.result === "pending")) {
        const attempt = claimedAttempt(project, claim);
        this.helpClaims.settle(claim.key, attempt ? { result: "started", attemptId: attempt.id } : { result: "unknown", reason: "The dispatch has no receipt and no attempt help claimed carries its key." });
      }
      claims = this.helpClaims.read().filter((row) => row.project === help.project && row.requestId === help.requestId);
    } catch (error) {
      // Unreadable evidence fails closed for this request only: nothing dispatches, pending claims stay as they are.
      if (!preparing || help.suppressed) return null;
      return { key: helpClaimKey(help.project, help.requestId, preparing), project: help.project, requestId: help.requestId, stage: preparing,
        action: "blocked", attemptId: null, reason: `Its records can't be read, so nothing starts: ${(error as Error).message}` };
    }
    // No preparing stage, or a suppressed request: nothing to report and nothing starts.
    if (!preparing || help.suppressed) return null;
    const key = helpClaimKey(help.project, help.requestId, preparing);
    const base = { key, project: help.project, requestId: help.requestId, stage: preparing };
    const recorded = claims.find((row) => row.key === key);
    // A deferred claim saved no attempt: the same key is reconsidered below with every check fresh. Anything else is final.
    if (recorded && recorded.result !== "deferred") return { ...base, action: "recorded", attemptId: claimedAttempt(project, recorded)?.id ?? recorded.attemptId, reason: recorded.reason ?? null };
    const unknownResult = claims.find((row) => row.result === "unknown" || row.result === "pending" || (row.result === "started" && !claimedAttempt(project, row)));
    if (unknownResult) return { ...base, action: "blocked", attemptId: null, reason: "An earlier help attempt's result is unknown, so nothing more starts for this request." };
    const proposal = help.proposals[0];
    const now = this.clock();
    const authority = help.mode === "authorized" ? authorities.find((grant) => coversExactly(grant, project, help.project, help.requestId, preparing, proposal, now) &&
      independentRefusal(project, project.tasks.find((task) => task.id === grant.taskId), project.tasks.filter((task) => help.blockerTaskIds.includes(task.id)), new Set(help.heldTaskIds), this.env) === null) : undefined;
    const failed = Object.values(help.checks).find((check, index) => index < 4 && !check.ok);
    const gate = loopGate(this.store, this.env);
    const refusal = !authority ? help.checks.authorization.detail : failed ? failed.detail : gate.state !== "on" ? `Automatic starts are off: ${gate.reason}` : null;
    if (refusal || !authority) return { ...base, action: "proposal", attemptId: null, reason: refusal };
    const requestKey = helpRequestKey(key);
    // A reconsidered key keeps its original task: one durable claim per key, never re-targeted.
    if (recorded && recorded.taskId !== authority.taskId) return { ...base, action: "proposal", attemptId: null, reason: "The authority names another task than this key's claim." };
    try {
      if (recorded) {
        if (!this.helpClaims.reclaim(key, now.toISOString())) return { ...base, action: "recorded", attemptId: null, reason: null };
      } else {
        const claimed = this.helpClaims.claim({
          key, project: help.project, requestId: help.requestId, scopeRevision: scopeRevisionOf(help.requestId), stage: preparing,
          taskId: authority.taskId, requestKey, claimedAt: now.toISOString(), attemptId: null, result: "pending"
        });
        if (!claimed.created) return { ...base, action: "recorded", attemptId: claimed.row.attemptId, reason: null };
      }
    } catch (error) {
      return { ...base, action: "blocked", attemptId: null, reason: `The help claims record can't be written, so nothing starts: ${(error as Error).message}` };
    }
    // At the attempt's claim, after every await, at one time `at`: the same request, stage and inputs, the target
    // still able to go ahead (plan approved and not parked, no conflicting module, dependencies done), capacity,
    // the grant's allowance and the gate, or nothing starts.
    const recheck = (fresh: LoopProject, at: Date) => {
      const live = this.helpAt(at, [help.project], [authority]).find((entry) => entry.itemId === help.itemId);
      if (!live || live.requestId !== help.requestId) throw new Error("The request changed before the start, so nothing started.");
      if (live.suppressed) throw new Error(`${live.suppressed.reason} Nothing started.`);
      if (live.stage !== preparing) throw new Error("The help stage changed before the start, so nothing started.");
      const changed = Object.values(live.checks).find((check, index) => index < 4 && !check.ok);
      if (changed) throw new Error(`${changed.detail} Nothing started.`);
      const target = independentRefusal(fresh, fresh.tasks.find((task) => task.id === authority.taskId), fresh.tasks.filter((task) => live.blockerTaskIds.includes(task.id)), new Set(live.heldTaskIds), this.env);
      if (target) throw new Error(`${target} Nothing started.`);
      const cap = projectCap(fresh, at);
      if (!cap.ok) throw new Error(`No remaining capacity: ${cap.reason}. Nothing started.`);
      if (live.mode !== "authorized" || !coversExactly(authority, fresh, help.project, help.requestId, preparing, live.proposals[0], at)) {
        throw new Error("The authority no longer covers this exact task, inputs and allowance, so nothing started.");
      }
      const liveGate = loopGate(this.store, this.env);
      if (liveGate.state !== "on") throw new Error(`Automatic starts are off: ${liveGate.reason} Nothing started.`);
      const earlier = this.helpClaims.read().find((other) => other.key !== key && other.project === help.project && other.requestId === help.requestId &&
        (other.result === "pending" || other.result === "unknown" || (other.result === "started" && !claimedAttempt(fresh, other))));
      if (earlier) throw new Error("An earlier help attempt's result is unknown, so nothing more starts for this request.");
    };
    // The cards journal and the board are held from the final check to the attempt's commit: an answer, a mark or a
    // park can't land in between. (The project file is already held by the claim's own update.)
    const hold: CommitHold = (fn) => withFileLock(path.join(this.store.stateDir, "cards.json"), () => withFileLock(boardFile(this.store.stateDir), fn));
    let attemptId: string;
    let reason: string | null = null;
    try {
      attemptId = (await launchTaskLocked(deps, help.project, authority.taskId, "help", requestKey, recheck, hold)).attemptId;
    } catch (error) {
      if (!(error instanceof LaunchClaimedError)) {
        // Proof, not the message, decides: only a readable project with no attempt carrying this key shows that
        // nothing was saved, and then the same key may be reconsidered on a later verified pass. Without that proof the
        // result is unknown, which blocks every further attempt for the request.
        let saved: boolean | null;
        try {
          const after = readWorkProject(this.store, help.project);
          saved = after ? after.tasks.some((task) => task.attempts.some((attempt) => attempt.requestKey === requestKey)) : null;
        } catch {
          saved = null;
        }
        const message = (error as Error).message;
        if (saved === false) {
          this.helpClaims.settle(key, { result: "deferred", reason: message });
          return { ...base, action: "deferred", attemptId: null, reason: message };
        }
        this.helpClaims.settle(key, { result: "unknown", reason: message });
        return { ...base, action: "blocked", attemptId: null, reason: message };
      }
      attemptId = error.claimed.attemptId;
      reason = error.message;
    }
    // The receipt. If the host stops before this, the claim stays pending and the next pass recovers the attempt by its key.
    this.helpClaims.settle(key, { result: "started", attemptId, ...(reason ? { reason } : {}) });
    return { ...base, action: "dispatched", attemptId, reason };
  }

  cardsWithWaitTiming(query: CardQuery = {}): (DecisionCard & { wait?: WaitTiming; help?: HelpProjection })[] {
    const cards = this.listCards(query);
    if (cards.length === 0) return cards;
    const snapshot = this.workSnapshot(cards.map((card) => card.project));
    const timings = new Map(snapshot.projects.flatMap((project) => project.items.flatMap((item) =>
      item.wait ? [[item.wait.id, item.wait] as const] : []
    )));
    const help = new Map(this.helpAt(new Date(snapshot.observedAt), undefined, [], snapshot).flatMap((entry) =>
      entry.target?.kind === "card" ? [[entry.target.id, entry] as const] : []));
    return cards.map((card) => {
      const wait = timings.get(requestWaitId(card, cardItemId(card)));
      const shown = wait ? { ...card, wait } : card;
      const entry = help.get(card.id);
      return entry ? { ...shown, help: entry } : shown;
    });
  }

  status(): LoopStatus {
    const cards = this.store.readCards().cards;
    const projects = this.store.listProjectSlugs().map((slug) => this.summarize(this.store.requireProject(slug), cards));
    return { gate: loopGate(this.store, this.env), projects, openCards: cards.filter(isOpen).length };
  }

  listProjects(): ProjectSummary[] {
    return this.status().projects;
  }

  /** The app can show verified projects even while one source cannot be read. */
  readableProjects(): ProjectSummary[] {
    const cards = this.store.readCards().cards;
    const { board, damagedProjects } = readWorkBoard(this.store.stateDir);
    return this.store.listProjectSlugs().map((slug) => {
      let title = board?.projects.find((project) => project.slug === slug)?.title ?? slug;
      try {
        const project = readWorkProject(this.store, slug);
        if (project) {
          title = project.title;
          if (!damagedProjects.has(slug)) return this.summarize(project, cards);
        }
      } catch {
        // Registration and saved cards are independent of the damaged project file.
      }
      return {
        slug, title, counts: { ...EMPTY_COUNTS }, approvedPlans: 0, openProposals: 0,
        openCards: cards.filter((card) => card.project === slug && isOpen(card)).length,
        next: null, blockedBy: PROJECT_UNAVAILABLE, unavailable: PROJECT_UNAVAILABLE
      };
    });
  }

  getProject(slug: string): LoopProject {
    return this.store.requireProject(slug);
  }

  /**
   * The operator's whole request for a task, before the brief's 4,000-character
   * clip (briefScope.ts). The operator reads any; a worker (ARCADIA_LOOP_WORKER)
   * reads only its own project's, and another project's is refused before anything is read.
   */
  originalRequest(slug: string, taskId: string, env: NodeJS.ProcessEnv = this.env): string {
    const requester = requesterProject(this.store.stateDir, env);
    if (requester !== null && requester !== slug) return readOriginalAsk(this.store.stateDir, { slug, tasks: [] }, taskId, requester);
    return readOriginalAsk(this.store.stateDir, this.store.requireProject(slug), taskId, requester);
  }

  readableProject(slug: string): LoopProject {
    let project: LoopProject | null;
    try {
      project = readWorkProject(this.store, slug);
    } catch {
      throw new Error(PROJECT_UNAVAILABLE);
    }
    if (!project) throw new Error(`No registered loop project "${slug}".`);
    return project;
  }

  /** Each persona with the name the operator chose in Settings (or the shipped one); ids never change. */
  personas(): (Persona & { defaultName: string })[] {
    return namedPersonas(this.store.readConfig().personaNames ?? {});
  }

  // ---- plugins (plugins.ts): turned on, off, added and removed only by the operator ----

  get pluginHost(): PluginHost {
    return { stateDir: this.store.stateDir, env: this.env };
  }

  plugins(): PluginView[] {
    return listPlugins(this.pluginHost);
  }

  /** What the coordinator is told about the plugins on for one Project. */
  pluginLines(slug: string): string[] {
    return pluginLines(activePlugins(this.pluginHost, slug));
  }

  changePlugin(change: PluginChange): PluginView[] {
    if (change.op === "add") addPlugin(this.pluginHost, change.folder);
    else if (change.op === "off") turnOffPlugin(this.pluginHost, change.id);
    else if (change.op === "remove") removePlugin(this.pluginHost, change.id);
    else {
      for (const slug of change.projects ?? []) this.store.requireProject(slug);
      turnOnPlugin(this.pluginHost, change.id, change.fingerprint, change.projects, this.clock());
    }
    return this.plugins();
  }

  /** One press on a plugin's start: a conversation task, with the same rails and refusals. */
  async startPlugin(request: PluginStartRequest, deps: Omit<TickDeps, "store" | "env" | "now">): Promise<ConversationLaunch> {
    return this.startConversationTask(request.project, pluginTask(this.pluginHost, request.project, request.id, request.start, request.input), deps);
  }

  /** The operator's "Always allow requests like this" rules (src/loop/standing.ts). */
  standingAllows(): StandingRule[] {
    return readStanding(this.store.stateDir);
  }

  /** Removes one; false when there was none with that id. */
  removeStandingAllow(id: string): boolean {
    return removeStanding(this.store.stateDir, id);
  }

  listCards(query: CardQuery = {}): DecisionCard[] {
    let cards = this.store.readCards().cards;
    if (query.project) cards = cards.filter((card) => card.project === query.project);
    if (query.open) cards = cards.filter(isOpen);
    cards = [...cards].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return query.limit ? cards.slice(0, query.limit) : cards;
  }

  listBatches(limit = 20): CardBatch[] {
    return this.store.readCards().batches.slice(-limit).reverse();
  }

  // ---- projects ----

  registerProject(input: NewProjectInput): LoopProject {
    if (this.store.readProject(input.slug)) throw new Error(`Project ${input.slug} is already registered.`);
    const project = createProject(input, this.clock());
    this.store.writeProject(project);
    return project;
  }

  updateSettings(slug: string, settings: Partial<LoopProjectSettings>): LoopProjectSettings {
    for (const key of ["maxConcurrent", "maxStartsPerDay", "maxAttempts", "stallMinutes", "maxRunMinutes"] as const) {
      const value = settings[key];
      if (value !== undefined && (!Number.isInteger(value) || value < 1)) throw new Error(`${key} must be a whole number of at least 1.`);
    }
    if (settings.reviewSkill !== undefined) {
      const problem = reviewSkillProblem(settings.reviewSkill);
      if (problem) throw new Error(problem);
      settings = { ...settings, reviewSkill: settings.reviewSkill.trim() };
    }
    if (settings.icon !== undefined) {
      const problem = typeof settings.icon === "string" ? iconChoiceProblem(settings.icon) : "icon must be text.";
      if (problem) throw new Error(problem);
      settings = { ...settings, icon: settings.icon.trim().replace(/\\/g, "/") };
    }
    if (settings.timeZone !== undefined) {
      let ok = typeof settings.timeZone === "string" && settings.timeZone.trim().length > 0;
      try {
        if (ok) new Intl.DateTimeFormat("en-US", { timeZone: settings.timeZone.trim() });
      } catch {
        ok = false;
      }
      if (!ok) throw new Error("timeZone must be an IANA time zone, like America/Los_Angeles.");
      settings = { ...settings, timeZone: settings.timeZone.trim() };
    }
    if (settings.instructions !== undefined) {
      if (typeof settings.instructions !== "string") throw new Error("instructions must be text.");
      const text = settings.instructions.replace(/\r\n?/g, "\n").trim();
      if (text.length > INSTRUCTIONS_MAX) throw new Error(`Standing instructions are at most ${INSTRUCTIONS_MAX.toLocaleString("en-US")} characters (these are ${text.length.toLocaleString("en-US")}).`);
      settings = { ...settings, instructions: text };
    }
    if (settings.push !== undefined) {
      const problem = roomPushProblem(settings.push);
      if (problem) throw new Error(problem);
    }
    if (settings.links !== undefined) settings = { ...settings, links: checkPlaceLinks(settings.links) };
    if (settings.releases !== undefined) {
      const problem = releaseWatchesProblem(settings.releases);
      if (problem) throw new Error(problem);
    }
    if (settings.customerPages !== undefined) {
      const problem = customerPagesProblem(settings.customerPages);
      if (problem) throw new Error(problem);
    }
    if (settings.usage !== undefined) {
      const problem = usageSourcesProblem(settings.usage);
      if (problem) throw new Error(problem);
    }
    if (settings.counting !== undefined) {
      const problem = countingProblem(settings.counting);
      if (problem) throw new Error(problem);
    }
    return this.mutate(slug, (project) => {
      project.settings = { ...project.settings, ...settings };
      return project.settings;
    });
  }

  /**
   * Reads each tracked project's App Store listing and public sites once and
   * appends what is new to the host's release record (releases.ts). Reads only:
   * no repository, deploy, sign-in or key is touched.
   */
  async checkReleases(readers: ReleaseReaders = { app: appStoreLookup, site: publicSiteReader }): Promise<ReleaseCheckReport> {
    const { stateDir } = this.store;
    return checkReleases(stateDir, this.releaseProjects(), readers, this.clock(), async (project, release) => {
      const at = this.clock().toISOString();
      const failures = await releaseHealthFailures(project, release.channel, readers);
      recordReleaseHealth(stateDir, release, { at, failures });
    });
  }

  async checkProductHealth(readers: ReleaseReaders = { app: appStoreLookup, site: publicSiteReader, renewal: publicRenewalReader }) {
    const projects = this.releaseProjects();
    const now = this.clock();
    const health = await checkProductHealth(this.store, projects, readers, now, this.env);
    if (readers.renewal) await checkProductRenewals(this.store, projects, readers.renewal, now);
    return health;
  }

  productHealth() {
    return readProductHealth(this.store.stateDir);
  }

  /**
   * Whether people find, use and buy one Project's live product, from the
   * reports this host already keeps (productUsage.ts) and the public ratings
   * the health check saved. Reads files only.
   */
  productUsage(slug: string): ProductUsage {
    const project = this.store.requireProject(slug);
    const { releases, customerPages, usage, counting } = project.settings;
    const result = productUsage([{ slug, title: project.title, releases, customerPages, usage, counting }], readProductHealth(this.store.stateDir).ratings ?? {}, this.clock())[0];
    const changes = trialUpdates(this.store, slug);
    return changes.length ? { ...result, changes } : result;
  }

  /** Each live product and whether its visits are counted, checked against the daily report. Reads files only. */
  siteCounting() {
    const sites = readSiteSettings(this.store.stateDir);
    const projects = this.store.listProjectSlugs().flatMap((slug) => {
      const project = this.store.readProject(slug);
      if (!project) return [];
      const { releases, customerPages, usage, counting } = project.settings;
      return [{ slug, title: project.title, releases, customerPages, usage, counting, siteAddress: sites[slug]?.address }];
    });
    return { products: siteCounting(projects, this.clock()) };
  }

  /** The latest full daily report a Project's daily source keeps beside its data (latest.html), as bytes; null when there is none. */
  usageReport(slug: string): Uint8Array | null {
    const project = this.store.requireProject(slug);
    for (const source of project.settings.usage ?? []) {
      const file = fullReportFile(source);
      if (!file) continue;
      try {
        const bytes = readFileSync(file);
        // A daily report is tens of kilobytes; anything far bigger isn't one.
        return bytes.length <= 5 * 1024 * 1024 ? bytes : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  checkProductAdvice() {
    return checkAdvice(this.store, (slug) => this.productUsage(slug), this.clock());
  }

  productRecoveries(project?: string) {
    return productRecoveries(this.store, project);
  }

  /** Money trade-offs the operator turned on, per Project, from figures they typed (tradeOffs.ts). */
  tradeOffs(project?: string) {
    return tradeOffViews(this.store, project);
  }

  changeTradeOffs(project: string, change: TradeOffChange) {
    return changeTradeOffs(this.store, project, change, this.clock());
  }

  /**
   * Adds a project's past releases from public evidence (releaseImport.ts):
   * each watched app's App Store version history, and with `deploys`, a
   * watched site's production deploy checks on GitHub. Reads only; each line
   * is marked as added later, and a version the record already has is never
   * added again. `dryRun`: says what it would add and writes nothing.
   */
  async importPastReleases(slug: string, options: { since: Date; until?: Date; deploys?: DeploySource & { site: string }; dryRun?: boolean },
    readers: { app: AppLookup; page: SiteReader; github: GithubGet }): Promise<PastReleaseImport> {
    const project = this.getProject(slug);
    const watches = project.settings.releases ?? [];
    const until = options.until ?? this.clock();
    if (!(options.since.getTime() < until.getTime())) throw new Error("--since must be before now.");
    const window = { since: options.since, until };
    const deploys = options.deploys;
    if (deploys) {
      const problem = repoProblem(deploys.repo);
      if (problem) throw new Error(problem);
      if (!watches.some((watch) => watch.kind === "site" && channelOf(watch) === `site:${deploys.site}`)) throw new Error(`${slug} doesn't watch ${deploys.site}. Watch it first: arcadia loop releases watch ${slug} --site ${deploys.site}`);
      if (deploys.branches.length === 0 || deploys.paths.length === 0 || !deploys.check.trim()) throw new Error("A site's deploys need the branches it deployed from, its deploy check's name and the paths a visitor gets.");
    }
    const apps = watches.filter((watch): watch is Extract<ReleaseWatch, { kind: "app-store" }> => watch.kind === "app-store");
    if (apps.length === 0 && !deploys) throw new Error(`${slug} watches no App Store app, so there is nothing to import without --deploys.`);
    const lines: PastLine[] = [];
    for (const app of apps) lines.push(...await appStoreHistory(app, window, readers.app, readers.page));
    if (deploys) lines.push(...await productionDeploys(deploys, deploys.site, window, readers.github));
    return {
      project: slug, since: window.since.toISOString(), until: until.toISOString(), dryRun: options.dryRun === true,
      lines: recordPastLines(this.store.stateDir, { slug, title: project.title }, lines, this.clock(), options.dryRun === true)
    };
  }

  /** Releases that reached customers in a window (default: the last seven days), by product, from the record alone. */
  releases(window: { since?: Date; until?: Date } = {}): ReleaseSummary {
    const until = window.until ?? this.clock();
    return releaseSummary(this.store.stateDir, this.releaseProjects(), window.since ?? new Date(until.getTime() - 7 * 86_400_000), until);
  }

  /**
   * The Operator's releases view: this week's releases by product and the four
   * weeks before (releases.ts releaseWeeks), and the finished work that hasn't
   * reached customers yet with who it waits on (finishedWaiting.ts). Reads the
   * record, the board and the projects only.
   */
  releaseWeeks(timeZone = VELOCITY_TIME_ZONE): ReleaseWeeks & { waiting: FinishedWaiting[]; customerPages: ReturnType<typeof customerPageViews> } {
    const projects = this.releaseProjects();
    const weeks = releaseWeeks(this.store.stateDir, projects, this.clock(), timeZone);
    const { board } = readWorkBoard(this.store.stateDir);
    const { projects: loaded } = this.focusProjects();
    const appWatched = new Set(projects.filter((project) => project.releases?.some((watch) => watch.kind === "app-store")).map((project) => project.slug));
    return { ...weeks, customerPages: customerPageViews(this.store.stateDir, projects),
      waiting: finishedWaiting({ board, projects: loaded, record: readReleaseRecord(this.store.stateDir), appWatched }) };
  }

  private releaseProjects(): ReleaseProject[] {
    return this.store.listProjectSlugs().flatMap((slug) => {
      try {
        const project = this.store.readProject(slug);
        return project ? [{ slug, title: project.title, releases: project.settings.releases, customerPages: project.settings.customerPages }] : [];
      } catch {
        // One unreadable project file mustn't stop the others being read.
        return [];
      }
    });
  }

  /**
   * Renames a Project for people: its title on the loop record and on its
   * Focus Board entry. The slug, folder, history and settings stay as they are.
   */
  renameProject(slug: string, title: string): { slug: string; title: string; before: string } {
    const name = projectTitle(title);
    let before = "";
    const project = this.mutate(slug, (fresh) => {
      before = fresh.title;
      fresh.title = name;
      return fresh;
    });
    const board = readBoard(this.store.stateDir);
    const entry = board?.projects.find((item) => item.slug === slug);
    if (board && entry) {
      const at = this.clock().toISOString();
      entry.title = name;
      entry.renamedAt = at;
      board.updatedAt = at;
      writeBoard(this.store.stateDir, board);
    }
    return { slug: project.slug, title: project.title, before };
  }

  /**
   * Points a Project at another folder on the host, or another memory index
   * inside it. The folder passes New project's checks (a real folder inside
   * the projects root) and must be no other Project's; the index is
   * a repo-relative .md path. Refused while one of its workers runs, because a
   * running worker has the old folder checked out. The slug, history and
   * settings stay. Moves no files.
   */
  moveProject(slug: string, input: { repoPath?: string; memoryIndex?: string }): { repoPath: string; memoryIndex: string; before: { repoPath: string; memoryIndex: string } } {
    let repoPath: string | undefined;
    if (input.repoPath !== undefined) {
      const raw = String(input.repoPath).trim();
      if (!raw) throw new Error("Give the folder to move to.");
      // The same checks as New project: a real folder inside the projects root (ARCADIA_PROJECTS_ROOT, else home).
      repoPath = resolveFolder(raw, projectsRoot(this.env));
      for (const other of this.store.listProjectSlugs()) {
        if (other === slug) continue;
        const project = this.store.readProject(other);
        if (!project) continue;
        let where = path.resolve(project.repoPath);
        try {
          where = realpathSync(where);
        } catch {
          /* a moved folder still counts at its old path */
        }
        if (where === repoPath) throw new Error(`${raw} is already the folder of project ${other}.`);
      }
    }
    let memoryIndex: string | undefined;
    if (input.memoryIndex !== undefined) {
      const rel = String(input.memoryIndex).trim().replace(/\\/g, "/");
      if (!/\.md$/.test(rel) || rel.startsWith("/") || rel.split("/").includes("..") || rel.length > 200) throw new Error("The memory index must be a .md file inside the folder, like docs/INDEX.md.");
      memoryIndex = rel;
    }
    if (repoPath === undefined && memoryIndex === undefined) throw new Error("Nothing to change: give a folder or a memory index.");
    return this.mutate(slug, (project) => {
      const running = project.tasks.filter((task) => task.status === "running");
      if (repoPath !== undefined && repoPath !== project.repoPath && running.length > 0)
        throw new Error(`The folder can't move while a worker runs (${running.map((task) => task.title).join("; ")}). Stop it or let it finish first.`);
      const before = { repoPath: project.repoPath, memoryIndex: project.memoryIndex };
      if (repoPath !== undefined) project.repoPath = repoPath;
      if (memoryIndex !== undefined) project.memoryIndex = memoryIndex;
      return { repoPath: project.repoPath, memoryIndex: project.memoryIndex, before };
    });
  }

  /**
   * Sets a Project's look (DESIGN.md §4): its accent colour and mark, written
   * to its folder's docs/design/theme.json, the theme's one home, which every
   * room view reads. The Settings view's Look row saves through this.
   */
  setTheme(slug: string, look: ProjectLook): { accent: string; mark: string; before: ProjectLook | null } {
    const project = this.store.requireProject(slug);
    const { before, after } = writeProjectLook(project.repoPath, look, project.title);
    return { ...after, before };
  }

  /** Creates the project's memory index (docs/INDEX.md) if it does not exist. Returns its path. */
  ensureMemoryIndex(slug: string): { path: string; created: boolean } {
    const project = this.store.requireProject(slug);
    const file = path.join(project.repoPath, project.memoryIndex);
    if (existsSync(file)) return { path: file, created: false };
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, DEFAULT_INDEX(project.title), "utf8");
    return { path: file, created: true };
  }

  // ---- hierarchy ----

  addModule(slug: string, title: string): LoopModule {
    return this.mutate(slug, (project) => {
      if (project.modules.some((module) => module.title.toLowerCase() === title.trim().toLowerCase())) throw new Error(`Module "${title}" already exists.`);
      const module = resolveModule(project, title, true);
      if (!module) throw new Error("A module needs a title.");
      return module;
    });
  }

  addProposal(slug: string, input: { title: string; body?: string; module?: string | null }): LoopProposal {
    return this.mutate(slug, (project) => addProposal(project, input, this.clock()));
  }

  dropProposal(slug: string, proposalId: string): LoopProposal {
    return this.mutate(slug, (project) => {
      const proposal = project.proposals.find((item) => item.id === proposalId);
      if (!proposal) throw new Error(`No proposal ${proposalId}.`);
      proposal.status = "dropped";
      proposal.updatedAt = this.clock().toISOString();
      return proposal;
    });
  }

  promoteProposal(slug: string, proposalId: string, input: { outcome?: string } = {}): LoopPlan {
    return this.mutate(slug, (project) => promoteProposal(project, proposalId, input, this.clock()));
  }

  addPlan(slug: string, input: { title: string; outcome: string; module?: string | null; priority?: number }): LoopPlan {
    return this.mutate(slug, (project) => addPlan(project, input, this.clock()));
  }

  /** A whole draft plan with its steps (the coordinator's draft_plan). Nothing starts until the operator presses Start. */
  draftPlan(slug: string, input: PlanDraftInput): LoopPlan {
    const plan = this.mutate(slug, (project) => draftPlan(project, input, this.clock()));
    this.visionCheckpoints.observe("planning");
    return plan;
  }

  /**
   * The operator revises a draft plan in place (model.ts revisePlan): its
   * "Done when", and its steps' words, order and withdrawals. Starts nothing.
   */
  revisePlan(slug: string, planId: string, input: PlanRevisionInput): LoopPlan {
    const plan = this.mutate(slug, (project) => revisePlan(project, planId, input, this.clock()));
    this.visionCheckpoints.observe("planning");
    return plan;
  }

  /**
   * Sets which part of the project a plan works on (creating the module if
   * new), or none. Plans on different parts run side by side; a plan with no
   * part waits for every other running plan (model.ts planInTheWay).
   */
  setPlanModule(slug: string, planId: string, module: string | null): LoopPlan {
    return this.mutate(slug, (project) => {
      const plan = requirePlan(project, planId);
      if (plan.status === "done") throw new Error(`"${plan.title}" is done; its part no longer matters.`);
      plan.moduleId = resolveModule(project, module, true)?.id ?? null;
      plan.updatedAt = this.clock().toISOString();
      return plan;
    });
  }

  /** Approving is the operator's act: only approved plans feed the loop. */
  setPlanStatus(slug: string, planId: string, status: PlanStatus): LoopPlan {
    const plan = this.mutate(slug, (project) => setPlanStatus(project, planId, status, this.clock()));
    this.visionCheckpoints.observe("planning");
    return plan;
  }

  /** The plan queue in Autopilot's order (see model.ts planQueue). */
  planQueue(slug: string): LoopPlan[] {
    return planQueue(this.store.requireProject(slug));
  }

  /** The operator reorders the queue: Autopilot takes the next step from the first approved plan that has one. */
  movePlan(slug: string, planId: string, to: "up" | "down" | "top", past: string | null = null): LoopPlan[] {
    return this.mutate(slug, (project) => movePlan(project, planId, to, this.clock(), past));
  }

  /**
   * Puts a draft, queued or paused plan on the back burner with one of the
   * Focus Board's four ways back (planBurner.ts): {kind:"date", on} (a day, a
   * day and time of day in the Project's zone, or a full ISO time),
   * {kind:"after", plan}, {kind:"room"} or {kind:"someday"}. Its status and
   * place are kept; it leaves the queue and Focus and starts nothing until
   * it comes back, which pings once (returns.ts).
   */
  parkPlan(slug: string, planId: string, input: { wake: unknown; why?: string; by?: "operator" | "arcadia" }): LoopPlan {
    return this.mutate(slug, (project) => parkPlan(project, requirePlan(project, planId), input.wake, input.why, input.by ?? "operator", this.clock()));
  }

  /**
   * Saves a plan from any chat and places it, in one write (savePlan.ts):
   * draft, queued, first in the queue, or the back burner with its way back.
   * Queueing needs the operator's own words quoted; without them it stays a
   * draft. A refusal saves nothing. Returns the result, its link in the
   * operator app and the reply to read back.
   */
  savePlan(slug: string, input: SavePlanInput): SavePlanResult & { link: string | null; reply: string[] } {
    let result: SavePlanResult;
    try {
      result = this.mutate(slug, (project) => savePlan(project, input, this.clock()));
    } catch (error) {
      throw new Error(`Nothing was saved. ${(error as Error).message}`, { cause: error });
    }
    const project = this.store.requireProject(slug);
    const link = planLink(this.store.readConfig().appUrl, slug, result.plan.id);
    this.visionCheckpoints.observe("planning");
    return { ...result, link, reply: savePlanReply(project, result, link) };
  }

  /** Brings a parked plan back by hand, in the state it was parked in. No ping: it's the operator's own act. */
  bringBackPlan(slug: string, planId: string): LoopPlan {
    return this.mutate(slug, (project) => bringBackPlan(requirePlan(project, planId), this.clock()));
  }

  /** The operator pauses a started plan; Start resumes it. */
  pausePlan(slug: string, planId: string): LoopPlan {
    return this.mutate(slug, (project) => pausePlan(project, planId, this.clock()));
  }

  /**
   * Imports a governed plan document (docs/plans/<slug>.md) as a loop draft,
   * or refreshes one imported before. A relative path is read from the
   * project's repository. Approval stays the operator's act.
   */
  importGovernedPlan(slug: string, file: string, options: { module?: string | null } = {}): ImportReport {
    const project = this.store.requireProject(slug);
    const absolute = path.isAbsolute(file) ? file : path.join(project.repoPath, file);
    const report = this.mutate(slug, (fresh) => importGovernedPlan(fresh, absolute, options, this.clock()));
    this.visionCheckpoints.observe("planning");
    return report;
  }

  addTask(slug: string, input: NewTaskInput): LoopTask {
    return this.mutate(slug, (project) => addTask(project, input, this.clock()));
  }

  /** The one-line way to add a task. See parseQuickTask for the format. */
  addQuickTask(slug: string, line: string): { task: LoopTask; plan: LoopPlan; createdPlan: boolean } {
    return this.mutate(slug, (project) => addQuickTask(project, line, this.clock()));
  }

  updateTask(slug: string, taskId: string, patch: Partial<Pick<LoopTask, "title" | "acceptance" | "persona" | "dependsOn" | "order">>): LoopTask {
    return this.mutate(slug, (project) => {
      const task = requireTask(project, taskId);
      if (task.status === "running") throw new Error(`Task ${taskId} is running; change it after the worker finishes.`);
      Object.assign(task, patch);
      task.updatedAt = this.clock().toISOString();
      return task;
    });
  }

  /**
   * Sets or clears (null, "none") a task's T-shirt size: the operator's
   * change to what the planner proposed. Allowed in any status, running
   * included: a size changes only the velocity count, never the work.
   */
  setTaskSize(slug: string, taskId: string, size: unknown): LoopTask {
    const value = taskSize(size);
    return this.mutate(slug, (project) => {
      const task = requireTask(project, taskId);
      if (value) task.size = value;
      else delete task.size;
      task.updatedAt = this.clock().toISOString();
      return task;
    });
  }

  // ---- velocity (read-only; docs/design/velocity/README.md) ----

  /** Per-day planned and merged points for the last 7 days, this week against last, for one Project. */
  projectVelocity(slug: string, options: VelocityOptions = {}): VelocityView {
    return projectVelocity(this.store.requireProject(slug), this.clock(), { cards: this.store.readCards().cards, ...options });
  }

  /** The same for the whole portfolio: every Project's view, and their sum. */
  portfolioVelocity(options: VelocityOptions = {}): PortfolioVelocity {
    const projects = this.store.listProjectSlugs().map((slug) => this.store.requireProject(slug));
    return portfolioVelocity(projects, this.clock(), { cards: this.store.readCards().cards, ...options });
  }

  /**
   * The operator's way out for a task. A running task's worker is stopped
   * first through the launcher; if it cannot be stopped the reset is refused,
   * so a re-queued task never runs beside its old worker. The attempt closes
   * as cancelled and the task goes back to ready or is set aside.
   */
  async resetTask(slug: string, taskId: string, to: "ready" | "skipped", launcher?: Pick<WorkerLauncher, "stop">): Promise<LoopTask> {
    const current = requireTask(this.store.requireProject(slug), taskId);
    if (current.status === "running" && current.attempts.at(-1)?.hostDeploy) {
      throw new Error("A host deployment is running. Decline its open card or wait for its receipt before resetting.");
    }
    const workerId = current.attempts.at(-1)?.workerId ?? null;
    if (current.status === "running" && workerId !== null) {
      const stopped = launcher?.stop ? await launcher.stop({ id: workerId }) : false;
      if (!stopped) throw new Error(`Task ${taskId} has a running worker that could not be stopped; stop worker ${workerId} by hand, then reset again.`);
    }
    const at = this.clock();
    return this.mutate(slug, (project) => {
      const task = requireTask(project, taskId);
      const attempt = task.attempts.at(-1);
      if (task.status === "running" && attempt && attempt.endedAt === null) {
        attempt.endedAt = at.toISOString();
        attempt.outcome = "failed";
        attempt.summary = "Cancelled by the operator.";
      }
      if (attempt?.outcome === "failed") attempt.resetByOperator = true;
      task.status = to;
      task.openCardId = null;
      delete task.letGoAt;
      endHold(task, at);
      task.updatedAt = at.toISOString();
      if (to === "skipped") settlePlanIfComplete(project, task.planId, at);
      return task;
    });
  }

  /**
   * Records an agent task whose work landed another way (another thread, a
   * hand-made pull request) as done, with what proves it, so its followers
   * start. Nothing here checks the proof: it is kept as said, on the task.
   */
  finishElsewhere(slug: string, taskId: string, proof: string): LoopTask {
    const said = proof.trim();
    if (said.length < 10 || said.length > 1000) throw new Error("Say how it was finished and what shows it (a link, a commit, a check), in 10 to 1,000 characters.");
    const refuse = (task: LoopTask) => {
      if (isOperatorTask(task)) throw new Error(`"${task.title}" is the operator's step; mark it with \`loop step-done\`.`);
      if (task.withdrawn) throw new Error(`"${task.title}" was taken out of its plan.`);
      if (task.status === "running") throw new Error(`"${task.title}" has a worker on it now. Stop it first: loop reset ${slug} ${task.id} ready.`);
      if (task.status === "done") throw new Error(`"${task.title}" is already done.`);
      return task;
    };
    const at = this.clock().toISOString();
    let cardId: string | null = null;
    const finished = this.mutate(slug, (project) => {
      const task = refuse(requireTask(project, taskId));
      cardId = task.openCardId;
      task.attempts.push({ id: newId("att"), persona: task.persona, workerId: null, startedAt: at, endedAt: at, outcome: "done", summary: `Finished another way: ${said}`, links: said.match(/https:\/\/[^\s<>()"']+[^\s<>()"'.,;]/g) ?? [], launchedBy: "operator" });
      task.status = "done";
      task.openCardId = null;
      task.pendingMerges = [];
      task.mergedAt = at;
      task.updatedAt = at;
      // Two tasks can wait on one question: it stays open for the other.
      if (project.tasks.some((other) => other.openCardId === cardId)) cardId = null;
      settlePlanIfComplete(project, task.planId, new Date(at));
      return task;
    });
    if (cardId) closeCard(this.store, cardId, "Its task was finished another way.", new Date(at));
    return finished;
  }

  // ---- cards ----

  /**
   * Runs the host's setup checks now, as a tick would, and applies them to the
   * fix-it cards: what the operator's "It's fixed" calls, so a card that still
   * fails comes back at once with their word on it instead of a tick later.
   */
  async recheckSetup(run?: Runner): Promise<FixItSync> {
    const checkedFrom = this.clock();
    const results = await hostFixItChecks(() => this.store.readConfig(), this.store.stateDir, run)();
    const home = this.store.listProjectSlugs()[0];
    if (!home) return { raised: [], updated: [], closed: [], silenced: [] };
    const at = this.clock();
    return this.store.updateCards((file) => syncFixIts(file, home, results, at, checkedFrom));
  }

  /**
   * Records the operator's answer and moves the task on. A needs-you answer
   * puts the task back in the queue with the answer in its next brief; a
   * failed card can also be skipped or escalated without re-queuing.
   */
  answerCard(cardId: string, input: { optionId?: string | null; note?: string | null; expectedRevision?: string }): DecisionCard {
    const at = this.clock();
    let card = this.store.updateCards((file) => {
      const answered = answerCardInFile(file, cardId, input, at);
      if (answered.answer?.optionId === "yes") checkOffer(this.store, answered);
      if (answered.standingCandidate) recordStandingAnswer(file, answered, this.store.stateDir, triageOn(this.store), at);
      return answered;
    });
    queueTrial(this.store, card, at);
    reopenStrandedPlan(this.store, card, at);
    if (card.questionKey.startsWith("schedule:")) reconcileScheduleQuestions(this.store, this.store.requireProject(card.project), at);
    // The momentum keeper's card: the operator's answer approves the drafted plans it named.
    if (isMomentumCard(card)) {
      const answered = card;
      const applied = this.mutate(answered.project, (project) => applyMomentumAnswer(project, answered, at));
      // A Start the host refused is kept on the answer, so no surface says "Started" for a plan that stays a draft.
      if (applied.refused.length > 0 || applied.approved.length > 0) {
        card = this.store.updateCards((file) => {
          const stored = file.cards.find((item) => item.id === answered.id);
          if (!stored?.answer) return answered;
          if (applied.refused.length > 0) stored.answer.refused = applied.refused.map((item) => item.reason);
          if (applied.approved.length > 0) stored.answer.startApplied = true;
          return stored;
        });
      }
    }
    if (card.taskId && card.kind !== "done") {
      this.mutate(card.project, (project) => {
        // Every task waiting on this card moves on, including tasks that asked the same question.
        for (const task of project.tasks.filter((item) => item.openCardId === card.id)) {
          task.openCardId = null;
          const choice = card.kind === "failed" ? card.answer?.optionId : null;
          if (task.withdrawn || choice === "skip") task.status = "skipped";
          else if (choice === "escalate") {
            task.status = "failed";
            // A fresh worker takes the blocker itself when recovery may (recovery.ts); a proposal would only wait beside it.
            if (recoveryOn(this.env) && this.store.readConfig().enabled && recoveryFor(project, task, card, this.env)) {
              task.updatedAt = at.toISOString();
              continue;
            }
            const plan = requirePlan(project, task.planId);
            const answers = answersForTask(this.store.readCards(), card.project, task.id, task.askedKeys);
            addProposal(project, {
              module: plan.moduleId,
              title: `Unblock: ${task.title}`,
              body: [`${plan.title} (${task.id})`, card.body, ...card.links, ...answers, card.answer?.note].filter(Boolean).join("\n")
            }, at);
          } else {
            task.status = "ready";
            const choice = holdChoice(card);
            if (choice) task.onHold = { at: at.toISOString(), choice };
          }
          task.updatedAt = at.toISOString();
          if (task.status === "skipped") settlePlanIfComplete(project, task.planId, at);
        }
      });
    }
    return card;
  }

  /**
   * Asks the operator "Start it?" for one draft they asked for (Zen Mode
   * §5.3). Asking changes nothing; answering Start approves the plan through
   * the momentum keeper's answer. Null when the plan isn't a startable draft,
   * or when ARCADIA_MOMENTUM=0 has turned the card off.
   */
  askToStartPlan(slug: string, planId: string): RaiseResult | null {
    if (this.env[MOMENTUM_ENV] === "0") return null;
    const input = askedCard(this.store.requireProject(slug), planId);
    if (!input) return null;
    const at = this.clock();
    return this.store.updateCards((file) => {
      const raised = raiseCardInFile(file, input, at);
      // The plan may have been saved again since the card was raised: its words, and what it leaves out, are the plan's now.
      if (raised.kind === "reused-open") Object.assign(raised.card, { title: input.title, body: input.body });
      return raised;
    });
  }

  /**
   * A question the Project's coordinator puts to the operator: a needs-you
   * card with no task behind it. Asking changes nothing; only the operator's
   * answer does. The same question (by its words) is never asked twice: an
   * open card is reused and an answered one comes back with its answer.
   */
  raiseCoordinatorCard(slug: string, input: CoordinatorCardInput): RaiseResult {
    this.store.requireProject(slug);
    const question = input.question.trim().replace(/\s+/g, " ");
    if (!question) throw new Error("A card needs a question.");
    if (question.length > 200) throw new Error("Keep the question under 200 characters.");
    const body = input.body.trim();
    if (body.length > 1000) throw new Error("Keep the card's text under 1000 characters.");
    const options = input.options.map((option) => ({ label: option.label.trim().replace(/\s+/g, " "), consequence: option.consequence.trim() }));
    if (options.length < 2 || options.length > 4) throw new Error("A card needs two to four options.");
    if (options.some((option) => !option.label || option.label.length > 40 || option.consequence.length > 200)) throw new Error("Each option needs a label (40 characters or fewer) and a consequence (200 or fewer).");
    if (new Set(options.map((option) => option.label.toLowerCase())).size !== options.length) throw new Error("Each option needs its own label.");
    const ids = options.map((_, index) => `o${index + 1}`);
    const recommended = input.recommended == null ? null : ids[input.recommended];
    if (input.recommended != null && !recommended) throw new Error("The recommended option must be one of the options.");
    const key = question.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
    return this.store.updateCards((file) =>
      raiseCardInFile(
        file,
        {
          project: slug,
          taskId: null,
          kind: "needs-you",
          questionKey: `coordinator:${key}`,
          title: question,
          body,
          links: input.links ?? [],
          options: options.map((option, index) => ({ id: ids[index], ...option })),
          recommended
        },
        this.clock()
      )
    );
  }

  /**
   * Adds pictures to a card by hand. Files are bare names inside sourceDir;
   * each is checked and copied into the card's own folder. Bad entries are
   * left out and named in problems.
   */
  attachArtifacts(cardId: string, raw: readonly unknown[], sourceDir: string): ImportedArtifacts & { card: DecisionCard } {
    const existing = this.store.readCards().cards.find((card) => card.id === cardId);
    if (!existing) throw new Error(`No card ${cardId}.`);
    const room = MAX_CARD_ARTIFACTS - (existing.artifacts?.length ?? 0);
    if (room <= 0) throw new Error(`Card ${cardId} already shows ${MAX_CARD_ARTIFACTS} pictures.`);
    // A name the card already uses is refused, so an attach never changes a picture already shown.
    const taken = (existing.artifacts ?? []).flatMap(artifactFiles);
    const imported = importArtifacts(this.store.stateDir, cardId, raw, sourceDir, room, taken);
    const card = this.store.updateCards((file) => {
      const target = file.cards.find((item) => item.id === cardId)!;
      // Re-checked under the write: two attaches at once still stop at the cap.
      const fits = imported.artifacts.slice(0, Math.max(0, MAX_CARD_ARTIFACTS - (target.artifacts?.length ?? 0)));
      if (fits.length < imported.artifacts.length) imported.problems.push("no room for more pictures on this card");
      imported.artifacts = fits;
      if (fits.length > 0) target.artifacts = [...(target.artifacts ?? []), ...fits];
      return target;
    });
    return { ...imported, card };
  }

  /** The file behind one of a card's pictures, or null if the card doesn't name it. */
  cardArtifactFile(cardId: string, name: string): { path: string; type: string } | null {
    const card = this.store.readCards().cards.find((item) => item.id === cardId);
    return card ? artifactFileFor(this.store.stateDir, card, name) : null;
  }

  // ---- switches ----

  /**
   * The operator's view of the loop's switches: config "enabled", the OFF
   * file, and whether this process sees ARCADIA_LOOP=1. Reading changes nothing.
   */
  switches(): LoopSwitches {
    return { enabled: this.store.readConfig().enabled, killed: this.store.isKilled(), flag: this.env[LOOP_FLAG_ENV] === "1" };
  }

  /**
   * The operator's On/Off for the loop's own ticks. On sets config enabled
   * and clears the OFF switch; Off sets config disabled and leaves the OFF
   * switch alone, so hand launches from the Focus Board keep working.
   * Neither sets ARCADIA_LOOP or runs a tick.
   */
  setLoopOn(on: boolean): LoopSwitches {
    // Config only: a full status read could fail on an unrelated project file after the write.
    this.store.writeConfig({ ...this.store.readConfig(), enabled: on });
    if (on && this.store.isKilled()) this.store.unkill();
    return this.switches();
  }

  // ---- the portfolio's settings ----

  /**
   * The settings every project shares (the portfolio's Settings view,
   * docs/design/settings/README.md §4.2): Autopilot, the digest window, the
   * app address and the push channels. Keys are reported only as set or not.
   */
  portfolioSettings(): PortfolioSettings {
    const config = this.store.readConfig();
    let keysProblem: string | null = null;
    let keys = config.push;
    try {
      keys = withPushSecrets(config.push, pushSecrets(this.env));
    } catch (error) {
      keysProblem = (error as Error).message;
    }
    return {
      autopilot: this.switches(),
      digestEveryMinutes: config.digestEveryMinutes,
      quietNights: config.quietNights !== false,
      triage: config.triage !== false,
      startSteps: config.startSteps !== false,
      pings: pingChoices(config),
      appUrl: config.appUrl,
      push: {
        ntfy: { enabled: config.push.ntfy.enabled, server: config.push.ntfy.server, topic: config.push.ntfy.topic, keySet: Boolean(keys.ntfy.token) },
        pushover: { enabled: config.push.pushover.enabled, keysSet: Boolean(keys.pushover.user && keys.pushover.token) },
        discord: { enabled: config.discord.enabled, channel: config.discord.channel ?? null }
      },
      secretsFile: secretsFilePath(this.env),
      keysProblem,
      agents: agentSettingsView(this.store, this.env, this.clock()),
      personaNames: namedPersonas(config.personaNames ?? {}).map((p) => ({ id: p.id, role: p.role, defaultName: p.defaultName, name: p.name }))
    };
  }

  /**
   * One portfolio Settings row's save, with the same checks as `arcadia loop
   * discord` and `loop notify`: a plain http(s) app address and ntfy server,
   * an ntfy topic of letters, digits, - or _ (a private random one when ntfy
   * turns on with none), a Discord channel alias, and Pushover only on when
   * its keys are already in the environment or the secrets file. Keys never
   * pass through here. Autopilot keeps its own switch (setLoopOn).
   */
  updatePortfolioSettings(patch: PortfolioSettingsPatch): PortfolioSettings {
    const config = this.store.readConfig();
    const next = { ...config, discord: { ...config.discord }, push: { ntfy: { ...config.push.ntfy }, pushover: { ...config.push.pushover } } };
    if (patch.digestEveryMinutes !== undefined) {
      const minutes = patch.digestEveryMinutes;
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > DIGEST_MAX_MINUTES) throw new Error(`The digest window is a whole number of minutes from 0 to ${DIGEST_MAX_MINUTES.toLocaleString("en-US")}.`);
      next.digestEveryMinutes = minutes;
    }
    if (patch.quietNights !== undefined) next.quietNights = patch.quietNights === true;
    if (patch.triage !== undefined) {
      if (typeof patch.triage !== "boolean") throw new Error("Triage must be on or off.");
      next.triage = patch.triage;
    }
    if (patch.startSteps !== undefined) {
      if (typeof patch.startSteps !== "boolean") throw new Error("Starting agents' steps must be on or off.");
      next.startSteps = patch.startSteps;
    }
    if (patch.pings !== undefined) {
      for (const [kind, on] of Object.entries(patch.pings)) {
        if (!(PING_KINDS as readonly string[]).includes(kind) || typeof on !== "boolean") throw new Error("Each kind of ping must be on or off.");
      }
      next.pings = { ...config.pings, ...patch.pings };
    }
    if (patch.appUrl !== undefined) next.appUrl = patch.appUrl === null || !String(patch.appUrl).trim() ? null : assertHttpUrl(String(patch.appUrl).trim(), "The app address");
    if (patch.ntfy) {
      if (patch.ntfy.server !== undefined) next.push.ntfy.server = assertHttpUrl(String(patch.ntfy.server).trim(), "The ntfy server");
      if (patch.ntfy.topic !== undefined) next.push.ntfy.topic = assertNtfyTopic(String(patch.ntfy.topic).trim());
      if (patch.ntfy.enabled !== undefined) next.push.ntfy.enabled = patch.ntfy.enabled === true;
      if (next.push.ntfy.enabled && !next.push.ntfy.topic) next.push.ntfy.topic = newNtfyTopic();
    }
    if (patch.pushover?.enabled !== undefined) {
      if (patch.pushover.enabled === true) {
        const keys = withPushSecrets(config.push, pushSecrets(this.env)).pushover;
        if (!keys.user || !keys.token) throw new Error(`Pushover needs ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN in ${secretsFilePath(this.env)} (owner-only, chmod 600) or in the environment.`);
      }
      next.push.pushover.enabled = patch.pushover.enabled === true;
    }
    if (patch.discord) {
      if (patch.discord.channel !== undefined) {
        const channel = patch.discord.channel === null ? "" : String(patch.discord.channel).trim().toLowerCase();
        if (channel && !DISCORD_CHANNEL.test(channel)) throw new Error("The Discord channel is an alias (letters, digits, - or _) or a channel id.");
        next.discord.channel = channel || null;
      }
      if (patch.discord.enabled !== undefined) next.discord.enabled = patch.discord.enabled === true;
    }
    // A save that names no model defaults keeps the saved ones; models: null clears them.
    if (patch.agents) next.agents = checkAgentSettings({ ...patch.agents, models: "models" in patch.agents ? patch.agents.models ?? undefined : next.agents?.models });
    // Saving the agents is a fresh start: one set aside for being out of usage is tried again.
    // Cleared first, so a save that fails part way never keeps a new order with old limits.
    if (patch.agents) this.store.updateAgentState((state) => { state.limits = {}; });
    if (patch.personaNames) {
      // Names alone: under the config's lock, checked against the names saved now, touching nothing else.
      const names = patch.personaNames;
      const rest = Object.keys(patch).filter((key) => key !== "personaNames" && (patch as Record<string, unknown>)[key] !== undefined);
      if (rest.length) throw new Error("Save agent names on their own.");
      this.store.updateConfig((current) => {
        const chosen = checkPersonaNames(names, current.personaNames ?? {});
        const next: typeof current = { ...current, personaNames: chosen };
        if (!Object.keys(chosen).length) delete next.personaNames;
        return next;
      });
      return this.portfolioSettings();
    }
    this.store.writeConfig(next);
    return this.portfolioSettings();
  }

  /**
   * The Arcadia Way state of every project: the same report `arcadia way`
   * prints (src/loop/way.ts), over this loop's projects and the engine's.
   */
  wayStatus(): WayStatus {
    return wayReport({ workspace: this.workspacePath(), stateDir: this.store.stateDir });
  }

  private workspacePath(): string | null {
    try {
      return resolveWorkspace({ env: this.env }).workspacePath ?? null;
    } catch {
      return null;
    }
  }

  /** Puts a new Project in the workspace database, when this host has one (src/projects/registerProject.ts). */
  addWorkspaceProject(entry: { slug: string; title: string; repoPath: string; goal: string }): WorkspaceRegistration | null {
    const workspace = this.workspacePath();
    // Only for the workspace's own loop: a test or experiment on a throwaway state must never add to the real workspace.
    if (!workspace || path.resolve(this.store.stateDir) !== path.resolve(loopStateDirFor(workspace, this.env))) return null;
    if (!existsSync(getWorkspacePaths(workspace).databaseFile)) return null;
    return withDatabase(workspace, (db) => ensureWorkspaceProject(db, { slug: entry.slug, name: entry.title, repoPath: entry.repoPath, goal: entry.goal }));
  }

  /** The OFF switch. Running workers finish; nothing new starts. */
  turnOff(reason: string): LoopStatus {
    this.store.kill(reason, this.clock());
    return this.status();
  }

  turnOn(): LoopStatus {
    this.store.unkill();
    return this.status();
  }

  setEnabled(enabled: boolean): LoopStatus {
    this.store.writeConfig({ ...this.store.readConfig(), enabled });
    return this.status();
  }

  tick(deps: Omit<TickDeps, "store" | "env" | "now">): Promise<TickReport> {
    return runTick(this.workerDeps(deps));
  }

  captureSchedule(slug: string, requestId: string, words: string, clarification?: string): string | null {
    return saveSchedule(this.store, slug, requestId, words, this.clock(), clarification);
  }

  scheduledWork(): ScheduledWork[] {
    return this.store.listProjectSlugs().flatMap((slug) => {
      try {
        return scheduledWork(this.store.requireProject(slug));
      } catch {
        return []; // One unreadable Project doesn't hide the others' schedules.
      }
    });
  }

  stopSchedule(slug: string, id: string): void {
    stopSchedule(this.store, slug, id, this.clock());
  }

  changeSchedule(slug: string, id: string, change: ScheduleChange): void {
    changeSchedule(this.store, slug, id, change, this.clock());
  }

  /** Polls running workers and settles merges with either switch state; admits due schedules only with the loop on. */
  pollWorkers(deps: Omit<TickDeps, "store" | "env" | "now">): Promise<ProjectTickReport[] | null> {
    return pollWorkers(this.workerDeps(deps));
  }

  /**
   * The operator's hand launch of one ready task. Needs no loop flag (the
   * press is the operator's act) but every other rail holds: OFF switch,
   * pause, caps and spend guard.
   */
  launchTask(slug: string, taskId: string, deps: Omit<TickDeps, "store" | "env" | "now">): Promise<LaunchResult> {
    return launchTask(this.workerDeps(deps), slug, taskId);
  }

  /** One benchmark task, through the same locked hand launch as an ordinary worker. */
  launchStartupSample(taskId: string, slot: string, harness: HarnessAdapter, input: { model: string; effort: string; request: string }, deps: Pick<TickDeps, "launcher" | "spendCheck">): Promise<LaunchResult> {
    if (this.env.ARCADIA_LOOP_WORKER) throw new Error("Only the host can launch startup samples.");
    if (harness.id !== "claude" && harness.id !== "codex") throw new Error("Startup samples require Claude Code or Codex.");
    if (!input.request.trim() || input.request.trim().length > 1200) throw new Error("Use a synthetic startup sample request of 1 to 1,200 characters.");
    const full = this.workerDeps({ ...deps, provider: harness.spendProvider });
    return withLaunchLock(full, () => {
      const project = this.store.requireProject("arcadia");
      const task = requireTask(project, taskId);
      const plan = requirePlan(project, task.planId);
      const requestKey = sampleRequestKey(slot);
      sampleVariant(project, plan, task, () => this.store.readCards(), requestKey);
      const resolved = resolveChoice(harness, input);
      if (!resolved.ok) throw new Error(resolved.reason);
      const { model, effort } = resolved.choice;
      if (!input.model.trim() || !model || !effort) throw new Error("Pin both model and effort for a startup sample.");
      const startupSample = { taskId, requestKey, choice: { model, effort }, request: input.request.trim() };
      return launchTaskLocked({ ...full, model, startupSample }, project.slug, taskId, "operator", requestKey);
    });
  }

  // ---- task sessions ----

  /**
   * The harness an attempt's worker ran on, read from its run folder; null
   * when unknown (a custom worker command, no worker yet, the folder gone),
   * and the session reader then falls back to Claude Code's, as before adapters.
   */
  private attemptHarness(attempt: TaskAttempt | undefined): HarnessAdapter | null {
    const workerId = attempt?.workerId;
    if (!workerId || !/^[A-Za-z0-9_-]+$/.test(workerId)) return null;
    try {
      const launcher = new CliWorkerLauncher({ runsDir: path.join(this.store.stateDir, "runs"), identity: null, env: this.env });
      const id = launcher.agentOf({ id: workerId });
      return id ? harnessById(id) : null;
    } catch {
      return null;
    }
  }

  /** Where a running task's session is read from: its latest attempt's harness, unless the caller names one. */
  private sessionSource(task: LoopTask, source: SessionSource): SessionSource {
    return { env: this.env, ...source, harness: source.harness ?? this.attemptHarness(task.attempts.at(-1)) ?? undefined };
  }

  /** A task's worker session, read from the agent's own transcript by its harness's reader. Read-only. */
  taskSession(slug: string, taskId: string, opts: SessionSource & { attemptId?: string } = {}): TaskSession & { resumeRefusal: string | null } {
    const task = requireTask(this.store.requireProject(slug), taskId);
    return { ...readTaskSession(slug, task, { env: this.env, ...opts, harnessOf: (attempt) => opts.harness ?? this.attemptHarness(attempt) }), resumeRefusal: resumeRefusal(task) };
  }

  /** How far a running task's worker is through its own to-do list (null when it keeps none). Read-only. */
  taskProgress(task: LoopTask, opts: SessionSource = {}): TaskProgress | null {
    return taskProgress(task, this.sessionSource(task, opts));
  }

  /** What a running task's worker last wrote, one trimmed line, or null when unknown. Read-only. */
  taskLastOutput(task: LoopTask, opts: SessionSource = {}): string | null {
    return taskLastOutput(task, this.sessionSource(task, opts));
  }

  /**
   * The coding agent the task's latest attempt ran on ("Claude Code",
   * "Codex"), read from its run folder; null when unknown (a custom worker
   * command, no attempt yet, or the run folder is gone). Read-only.
   */
  taskAgent(task: LoopTask, attempt = task.attempts.at(-1)): string | null {
    return this.attemptHarness(attempt)?.label ?? null;
  }

  /**
   * The model and effort the task's attempt really ran on, in words ("gpt-6-luna, high effort"): from the
   * finished attempt's record, or read live from a running worker's; null when unknown. Read-only.
   */
  taskRanOn(task: LoopTask, attempt = task.attempts.at(-1)): string | null {
    let ranOn = attempt?.ranOn ?? null;
    if (!ranOn && attempt?.workerId && /^[A-Za-z0-9_-]+$/.test(attempt.workerId)) {
      try {
        ranOn = new CliWorkerLauncher({ runsDir: path.join(this.store.stateDir, "runs"), identity: null, env: this.env }).ranOn({ id: attempt.workerId });
      } catch {
        ranOn = null;
      }
    }
    return ranOn ? choiceWords(ranOn) : null;
  }

  taskProgressHistory(attempt: TaskAttempt): ReturnType<typeof recordedWorkerSteps> {
    if (!attempt.workerId || !/^[A-Za-z0-9_-]+$/.test(attempt.workerId)) return { stamps: [], truncated: false };
    return recordedWorkerSteps(path.join(this.store.stateDir, "runs", attempt.workerId));
  }

  /**
   * When a running task's worker last did something, or null when unknown:
   * the same activity the stall check reads (transcripts, subagents, log, a
   * waiting question, a busy build), so the app never calls stuck a worker the
   * loop counts as working. Read-only, apart from the busy check's CPU sample.
   */
  taskActiveAt(task: LoopTask, opts: SessionSource = {}): string | null {
    let latest = Date.parse(taskActiveAt(task, this.sessionSource(task, opts)) ?? "");
    const attempt = task.attempts.at(-1);
    if (task.status === "running" && attempt?.workerId && attempt.endedAt === null && /^[A-Za-z0-9_-]+$/.test(attempt.workerId)) {
      try {
        const launcher = new CliWorkerLauncher({ runsDir: path.join(this.store.stateDir, "runs"), identity: null, env: this.env });
        const seen = launcher.lastActivity({ id: attempt.workerId })?.getTime() ?? Number.NaN;
        if (!Number.isNaN(seen) && (Number.isNaN(latest) || seen > latest)) latest = seen;
      } catch {
        // The run folder can't be read here: the transcript alone decides.
      }
    }
    return Number.isNaN(latest) ? null : new Date(latest).toISOString();
  }

  /**
   * The operator's Resume: continues the task's latest session with their
   * message, as a new attempt. Every hand-launch rail holds.
   */
  async resumeTask(slug: string, taskId: string, message: string, deps: Omit<TickDeps, "store" | "env" | "now">, noteOnly = false): Promise<LaunchResult> {
    const worker = this.workerDeps(deps);
    return noteOnly ? noteToWorker(worker, slug, taskId, message) : resumeTask(worker, slug, taskId, message);
  }

  correctWorkerNote(slug: string, taskId: string, attemptId: string, noteId: string, deps: Pick<TickDeps, "launcher">): string {
    return correctWorkerNote({ ...deps, store: this.store }, slug, taskId, attemptId, noteId);
  }

  /** The operator's notes to the task's session: queued, delivered or missed (notes.ts). Read-only. */
  taskNotes(slug: string, taskId: string, deps: Pick<TickDeps, "launcher">): NoteView[] {
    return taskNotes({ ...deps, store: this.store }, slug, taskId);
  }

  /** Edits (text) or withdraws (null) a note the running worker hasn't read yet. */
  changeTaskNote(slug: string, taskId: string, noteId: string, text: string | null, deps: Pick<TickDeps, "launcher">): NoteView[] {
    return changeTaskNote({ ...deps, store: this.store }, slug, taskId, noteId, text);
  }

  // ---- the Focus Board ----

  private focusProjects() {
    const projects = new Map<string, LoopProject>();
    const damaged = new Set<string>();
    for (const slug of this.store.listProjectSlugs()) {
      try {
        const project = readWorkProject(this.store, slug);
        if (project) projects.set(slug, project);
        else damaged.add(slug);
      } catch {
        damaged.add(slug);
      }
    }
    return { projects, damaged };
  }

  /** Brings back parked steps whose time came and puts plan steps whose turn came on the board, as every read of the board does. */
  refreshDue(): void {
    const { projects, damaged } = this.focusProjects();
    this.bringBoardUpToDate(projects, damaged);
  }

  /** Whether refreshDue() would write the board now. Reads only and takes no lock, so another thread may ask. */
  refreshIsDue(): boolean {
    const { projects, damaged } = this.focusProjects();
    const now = this.clock();
    return workBoardWouldChange(this.store.stateDir, now, damaged, this.dueChanges(projects, now));
  }

  /** What another thread needs to read the same records as this one, at the same moment (apps/web/server/readThread.ts). */
  readContext(): ReadContext {
    return { stateDir: this.store.stateDir, env: { ...this.env }, now: this.clock(), waits: this.waits.memory() };
  }

  /** What the last wait observation saw, when another thread made it. Null forgets it, as a failed observation does. */
  adoptWaits(waits: WaitMemory): void {
    this.waits.adopt(waits);
  }

  private bringBoardUpToDate(projects: ReadonlyMap<string, LoopProject>, damaged: ReadonlySet<string>): void {
    // A board that can't be read is left exactly as it is.
    if (readWorkBoard(this.store.stateDir).unknown) return;
    const now = this.clock();
    updateWorkBoard(this.store.stateDir, now, () => damaged, this.dueChanges(projects, now));
  }

  private dueChanges(projects: ReadonlyMap<string, LoopProject>, now: Date): Parameters<typeof workBoardWouldChange>[3] {
    return (board, excluded, reserved) => {
      const parked = board.steps.filter((step) => step.parked).length;
      this.wakeVerifiedBoard(board, reserved);
      const woke = board.steps.filter((step) => step.parked).length !== parked;
      const sync = applyOperatorSteps(board, [...projects.values()].filter((project) => !excluded.has(project.slug)), now, reserved);
      return { changed: woke || sync.added.length > 0 || sync.closed.length > 0 || sync.prepared.length > 0 || sync.estimated.length > 0, result: undefined };
    };
  }

  board(): BoardView {
    const { projects, damaged } = this.focusProjects();
    this.bringBoardUpToDate(projects, damaged);
    return this.boardOf(projects, damaged, true);
  }

  /** The board as it is stored, brought up to date by nobody: for another thread, which only reads (refreshIsDue). */
  boardAsStored(): BoardView {
    const { projects, damaged } = this.focusProjects();
    return this.boardOf(projects, damaged, true);
  }

  /** The board's steps without their waits and help, which cost a full read of every record. */
  boardSteps(): BoardView["steps"] {
    const { projects, damaged } = this.focusProjects();
    this.bringBoardUpToDate(projects, damaged);
    return this.boardOf(projects, damaged, false).steps;
  }

  private boardOf(projects: ReadonlyMap<string, LoopProject>, damaged: ReadonlySet<string>, waits: boolean): BoardView {
    const read = readWorkBoard(this.store.stateDir);
    const view = boardView(read.board, (slug) => projects.get(slug) ?? null, this.store.isKilled());
    for (const step of view.steps) step.selectionRevision = stepSelectionRevision(step, projects.get(step.project) ?? null, view.killed);
    if (read.unknown) view.unavailable = FOCUS_UNAVAILABLE;
    for (const project of view.projects) if (damaged.has(project.slug)) project.registered = true;
    const steps = view.steps.filter((step) => step.kind === "you" && step.planTask && !step.doneAt);
    // Project the same live successor as the brief. A renamed or withdrawn
    // task must never linger in a prepared instruction.
    for (const slug of new Set(steps.map((step) => step.project))) {
      const project = projects.get(slug);
      if (!project || damaged.has(slug)) continue;
      const rows = steps.filter((step) => step.project === slug);
      for (const stop of stoppedAtYou(project, rows)) {
        const row = rows.find((step) => step.planTask === stop.taskId);
        if (row && stop.waiting.next) row.frees = stop.waiting.next;
      }
    }
    if (!waits || steps.length === 0) return view;
    const snapshot = this.workSnapshot(steps.map((step) => step.project));
    const items = new Map(snapshot.projects.flatMap((project) => project.items.map((item) => [item.id, item] as const)));
    for (const step of steps) {
      const item = items.get(`task:${step.project}:${step.planTask}`);
      const timing = item?.freshness === "fresh" && item.steps.some(({ code }) => code === step.code) ? item.wait : null;
      step.wait = { elapsedMs: timing?.elapsedMs ?? null, eligibleMs: timing?.eligibleMs ?? null };
    }
    // Help over time for each open operator step: a read-only projection, shown beside the step.
    const help = new Map(this.helpAt(new Date(snapshot.observedAt), undefined, [], snapshot).flatMap((entry) =>
      entry.target?.kind === "step" ? [[`${entry.project}:${entry.target.code}`, entry] as const] : []));
    for (const step of steps) {
      const entry = help.get(`${step.project}:${step.code}`);
      if (entry) step.help = entry;
    }
    return view;
  }

  /** Puts each plan operator step whose turn came on the board (operatorSteps.ts). Starts nothing. */
  /**
   * Every plan stopped at the operator's own step, across projects (operatorSteps.ts
   * stoppedAtYou). Read-only: a project or board that can't be read adds nothing.
   */
  stoppedAtYou(): StoppedAtYou[] {
    const { projects } = this.focusProjects();
    const board = readWorkBoard(this.store.stateDir).board?.steps ?? [];
    return [...projects.values()].flatMap((project) => stoppedAtYou(project, board));
  }

  syncOperatorSteps(projects = this.store.listProjectSlugs().map((slug) => this.store.requireProject(slug))) {
    return syncOperatorSteps(this.store.stateDir, projects, this.clock());
  }

  /**
   * The operator marks their own plan step done, or takes it back to not done.
   * The only way an operator step becomes done: no worker, tick or import does it.
   * Done lets the agent steps after it start.
   */
  markOperatorStep(slug: string, taskId: string, done: boolean): LoopTask {
    // Undo also has to reopen its board row. Refuse before changing the task
    // if the existing row cannot be checked.
    if (!done && readWorkBoard(this.store.stateDir).unknown) throw new Error(FOCUS_UNAVAILABLE);
    const task = this.setOperatorTask(slug, taskId, done);
    // The board follows: a done step shows done there too.
    const sync = this.syncOperatorSteps();
    if (!done && !sync.unavailable) this.reopenOperatorBoardStep(taskId);
    return task;
  }

  /** The plan step behind a board step the operator marked, when it is still in its plan; else null. */
  private operatorTaskOf(step: BoardStep): LoopTask | null {
    if (!step.planTask) return null;
    const task = this.store.readProject(step.project)?.tasks.find((item) => item.id === step.planTask);
    return task && isOperatorTask(task) && !task.withdrawn ? task : null;
  }

  /** `letGoAt`: when the board step was let go. Taking it back undoes the skip that made in its plan; a skip made elsewhere stays. */
  private setOperatorTask(slug: string, taskId: string, done: boolean, letGoAt?: string): LoopTask {
    const at = this.clock();
    return this.mutate(slug, (project) => {
      const task = requireTask(project, taskId);
      if (!isOperatorTask(task)) throw new Error(`"${task.title}" is an agent's step; it finishes when its worker does.`);
      const plan = requirePlan(project, task.planId);
      if (done) {
        if (task.withdrawn) throw new Error(`"${task.title}" was taken out of its plan.`);
        if (task.status === "done") return task;
        if (task.status !== "ready") throw new Error(`"${task.title}" is ${task.status}; only a step still to do can be marked done.`);
        task.status = "done";
        task.updatedAt = at.toISOString();
        task.operatorCompletedAt = at.toISOString();
        settlePlanIfComplete(project, task.planId, at);
      } else {
        if (task.status !== "done" && !(letGoAt !== undefined && task.status === "skipped" && task.letGoAt === letGoAt)) return task;
        // A plan this very mark finished opens again with it; one that finished any other way stays done.
        if (plan.status === "done" && plan.updatedAt === (task.letGoAt ?? task.operatorCompletedAt)) plan.status = "approved";
        if (plan.status === "done") throw new Error(`"${plan.title}" is done; its steps can't be reopened.`);
        const later = project.tasks.find((other) => other.planId === task.planId && other.order > task.order && (other.status === "running" || other.status === "needs-you" || other.status === "done"));
        if (later) throw new Error(`"${later.title}", after this step, has already started; it can't be taken back now.`);
        task.status = "ready";
        task.updatedAt = at.toISOString();
        delete task.operatorCompletedAt;
        delete task.letGoAt;
      }
      return task;
    });
  }

  /** The board step of a plan operator step taken back to not done, reopened. */
  private reopenOperatorBoardStep(taskId: string): void {
    const board = readBoard(this.store.stateDir);
    const step = board?.steps.find((item) => item.planTask === taskId);
    if (!board || !step || !step.doneAt) return;
    step.doneAt = null;
    step.doneBy = null;
    board.updatedAt = this.clock().toISOString();
    writeBoard(this.store.stateDir, board);
  }

  /** A board step's task, when it was launched. */
  private boardTaskOf(step: BoardStep): LoopTask | undefined {
    return step.taskId ? this.store.readProject(step.project)?.tasks.find((task) => task.id === step.taskId) : undefined;
  }

  /** Whether a board step counts as done for the back burner: marked done, or its task finished with nothing left to merge. */
  private boardStepDone(step: BoardStep, taskOf = (step: BoardStep) => this.boardTaskOf(step)): boolean {
    if (step.doneAt) return true;
    const task = taskOf(step);
    return task?.status === "done" && (task.pendingMerges ?? []).length === 0;
  }

  /**
   * Brings back parked steps whose time came (src/loop/backBurner.ts). Runs on
   * every read of the board and every refresh, so a date or a finished step
   * needs nobody to remember it. Writes only when something came back.
   */
  wakeBoard(
    board: BoardFile | null = readBoard(this.store.stateDir), write = true,
    canWake?: (step: BoardStep) => boolean, taskOf = (step: BoardStep) => this.boardTaskOf(step)
  ): string[] {
    if (!board || !board.steps.some((step) => step.parked)) return [];
    const parkedBefore = board.steps.filter((step) => step.parked).length;
    const woke = wakeParked(board.steps, this.clock(), (step) => this.boardStepDone(step, taskOf), (step) => {
      const status = taskOf(step)?.status;
      return status === "running" || status === "needs-you";
    }, canWake);
    // A parked step that got done also leaves the shelf, without a "came back".
    const changed = board.steps.filter((step) => step.parked).length !== parkedBefore;
    if (changed && write) {
      board.updatedAt = this.clock().toISOString();
      writeBoard(this.store.stateDir, board);
    }
    return woke;
  }

  private wakeVerifiedBoard(
    board: BoardFile, reserved: { codes: ReadonlySet<string>; unknownCode: boolean },
    taskOf?: (step: BoardStep) => LoopTask | undefined
  ): string[] {
    return this.wakeBoard(board, false, (step) => {
      const wake = step.parked?.wake;
      if (wake?.kind !== "after") return true;
      const code = wake.step.toUpperCase();
      return !reserved.codes.has(code) &&
        (!reserved.unknownCode || board.steps.some((target) => target.code.toUpperCase() === code));
    }, taskOf);
  }

  /** Replaces the board's text from a board object (see board.ts parseBoard), keeping launches and progress. */
  importBoard(input: unknown): BoardImportReport {
    const { board, report } = mergeBoard(readBoard(this.store.stateDir), parseBoard(input, this.clock()));
    writeBoard(this.store.stateDir, board);
    // A project the import brings in gets its coordinator now, when its checkout is the only one found.
    this.autoSetUpBoard();
    return report;
  }

  /**
   * Puts a Project on the Focus Board with no steps, making the board if
   * there is none yet. A Project already on it is left as it is.
   */
  addBoardProject(entry: { slug: string; title: string; repo?: string; goal: string }): { added: boolean } {
    const now = this.clock().toISOString();
    const board = readBoard(this.store.stateDir) ?? { schema: BOARD_SCHEMA, title: "Focus Board", asOf: null, projects: [], steps: [], updatedAt: now };
    if (board.projects.some((project) => project.slug === entry.slug)) return { added: false };
    // A repo the board can't hold is left off rather than keeping the Project off the board.
    if (entry.repo && entry.repo.length > 200) entry = { ...entry, repo: undefined };
    // Checked the way an import checks it, so a hand-made entry can't break the board.
    parseBoard({ projects: [{ slug: entry.slug, title: entry.title, goal: entry.goal, ...(entry.repo ? { repo: entry.repo } : {}) }], steps: [] });
    board.projects.push({ slug: entry.slug, title: entry.title, ...(entry.repo ? { repo: entry.repo } : {}), goal: entry.goal, stand: [] });
    board.updatedAt = now;
    writeBoard(this.store.stateDir, board);
    return { added: true };
  }

  /**
   * Gives a board project its coordinator: registers it on its checkout
   * (setUpBoard.ts), the given folder or the only one found. Writes nothing
   * inside the checkout.
   */
  setUpBoardProject(slug: string, folder?: string | null): SetUpResult {
    const entry = readBoard(this.store.stateDir)?.projects.find((item) => item.slug === slug);
    if (!entry) throw new Error(`${slug} isn't on the Focus Board.`);
    return setUpBoardProject(entry, this, { folder, env: this.env });
  }

  /** Sets up every unregistered board project whose checkout is the only one found. The rest are left for the operator's "Set up". */
  autoSetUpBoard(): SetUpResult[] {
    const { board, unknown, damagedProjects } = readWorkBoard(this.store.stateDir);
    const out: SetUpResult[] = [];
    if (unknown) return out;
    // Folder ownership needs registrations, independent of plan and task summaries.
    const registrations = {
      listProjects: () => this.store.listProjectSlugs().map((slug) => ({ slug })),
      getProject: (slug: string) => this.store.requireProject(slug),
      registerProject: (input: NewProjectInput) => this.registerProject(input)
    };
    for (const entry of board?.projects ?? []) {
      try {
        if (damagedProjects.has(entry.slug) || this.store.readProject(entry.slug) || !entry.repo) continue;
        out.push(setUpBoardProject(entry, registrations, { env: this.env, cached: true }));
      } catch {
        // One project that can't be set up never keeps the others from it.
      }
    }
    return out;
  }

  // ---- new projects (newProject.ts) ----

  /** A folder on the host and the folders inside it, for the app's New project flow. Read-only. */
  browseFolders(folder?: string | null): Promise<FolderListing> {
    return listFolders(folder, this, this.env);
  }

  /** Makes a Project from a folder: theme, registration, memory index and a place on the Focus Board. */
  createProjectFromFolder(request: NewProjectRequest): Promise<NewProjectReport> {
    return createProjectFromFolder(request, this, this.env);
  }

  /** The operator ticks instructions off, or marks a step done (or not done). */
  markBoardStep(code: string, patch: { done?: boolean; checked?: number[]; tick?: { index: number; checked: boolean }; park?: { wake: ParkWake; why?: string; group?: boolean; sentPart?: number } | null; letGo?: { why?: string }; restoreWording?: boolean; expectedRevision?: string }): BoardStep {
    const { projects, damaged } = this.focusProjects();
    const now = this.clock();
    return updateWorkBoard(this.store.stateDir, now, () => damaged, (board, excluded, reserved) => {
      if (reserved.codes.has(code.trim().toUpperCase()) ||
        (reserved.unknownCode && !board.steps.some((step) => step.code.toUpperCase() === code.trim().toUpperCase()))) {
        throw new Error(PROJECT_UNAVAILABLE);
      }
      const step = this.applyBoardMark(board, code, patch);
      // An operator mark can bring the plan's next step onto the board.
      if (step.planTask) applyOperatorSteps(board, [...projects.values()].filter((project) => !excluded.has(project.slug))
        .map((project) => project.slug === step.project ? this.store.requireProject(project.slug) : project), now, reserved);
      return { changed: true, result: step };
    });
  }

  /** Puts one thing the operator wrote themselves on their list (ownStep.ts). The same press again returns the step it made. */
  addOwnStep(input: OwnStepInput): BoardStep {
    const step = ownStep(input);
    const { damaged } = this.focusProjects();
    return updateWorkBoard(this.store.stateDir, this.clock(), () => damaged, (board, excluded) => {
      const made = board.steps.find(({ code }) => code === step.code);
      if (made) return { changed: false, result: made };
      if (excluded.has(step.project)) throw new Error(PROJECT_UNAVAILABLE);
      if (!board.projects.some(({ slug }) => slug === step.project)) throw new Error("That project isn't on the Focus Board.");
      board.steps.push(step);
      return { changed: true, result: step };
    });
  }

  /**
   * Sets aside the operator's waiting steps of a plan, launch or project
   * together (setAside.ts): kept on the board, never done or deleted, their
   * plan steps untouched, so nothing after them starts. Returns the one line.
   */
  setAsideSteps(input: { project: string; scope: AsideScope; reason: AsideReason; why?: string }): { key: string; codes: string[]; line: string } {
    const { projects, damaged } = this.focusProjects();
    const project = projects.get(input.project);
    if (!project) throw new Error(damaged.has(input.project) ? PROJECT_UNAVAILABLE : `There's no project ${input.project}.`);
    const now = this.clock();
    const scope = resolveAsideScope(project, input.scope);
    return updateWorkBoard(this.store.stateDir, now, () => damaged, (board) => {
      const label = asideLabel(project, scope);
      const members = asideMembers(board.steps, project, scope);
      if (!members.length) throw new Error(`Nothing of yours is waiting in ${scope.kind === "project" ? project.title : `“${label}”`}.`);
      const key = asideKey(project.slug, scope);
      setAside(members, { key, kind: scope.kind, label, reason: input.reason }, input.why, now.toISOString());
      const group = asideGroups(board.steps).find((entry) => entry.key === key)!;
      return { changed: true, result: { key, codes: group.codes, line: group.line } };
    });
  }

  /** Brings a set-aside group back onto the operator's list, as it was. */
  bringBackSteps(key: string): { key: string; codes: string[]; line: string } {
    const parkedPlan = this.board().asides?.find((group) => group.key === key && group.planParked);
    if (parkedPlan?.planParked) {
      // Its steps left with their plan: bringing them back is bringing the plan back, as the Plans page does.
      this.bringBackPlan(parkedPlan.project, parkedPlan.planParked.plan);
      return { key, codes: parkedPlan.codes, line: `The plan “${parkedPlan.label}” is back, and ${parkedPlan.codes.length === 1 ? "your step is" : `your ${parkedPlan.codes.length} steps are`} back on your list.` };
    }
    const { damaged } = this.focusProjects();
    return updateWorkBoard(this.store.stateDir, this.clock(), () => damaged, (board) => {
      const group = asideGroups(board.steps).find((entry) => entry.key === key);
      if (!group) throw new Error("Those steps aren't set aside any more.");
      bringBackAside(board.steps, key);
      const n = group.codes.length;
      return { changed: true, result: { key, codes: group.codes, line: `${n === 1 ? "Your step is" : `Your ${n} steps are`} back on your list.` } };
    });
  }

  /**
   * Answers Arcadia's one question about a group it suspects is out of date.
   * "set-aside" sets the group aside as recommended; "keep" leaves it on the
   * list. Either way it isn't asked again about the same steps.
   */
  answerAsideAsk(key: string, answer: "set-aside" | "keep"): { key: string; codes: string[]; line: string } {
    const { projects, damaged } = this.focusProjects();
    const now = this.clock();
    return updateWorkBoard(this.store.stateDir, now, () => damaged, (board) => {
      const known = [...projects.values()];
      const answers = board.asideAnswers ?? [];
      // Arcadia's own suspicion, or the "Still yours?" question on the next step screen (nextStep.ts): one answer each.
      const ask = asideAsks(board.steps, known, answers).find((entry) => entry.key === key) ??
        stillYours(board.steps, known, this.waitingSince(), answers, now).find((entry) => entry.key === key);
      if (!ask) throw new Error("That question is already answered, or no longer applies.");
      const at = now.toISOString();
      board.asideAnswers = [...(board.asideAnswers ?? []).filter((entry) => entry.key !== key), { key, codes: ask.codes, answer, at }].slice(-200);
      if (answer === "keep") return { changed: true, result: { key, codes: ask.codes, line: "Kept on your list. Arcadia won't ask about these again." } };
      const project = projects.get(ask.project)!;
      const members = asideMembers(board.steps, project, ask.scope).filter((step) => ask.codes.includes(step.code));
      setAside(members, { key, kind: ask.scope.kind, label: ask.label, reason: ask.reason }, undefined, at);
      const group = asideGroups(asideStepsOf(board.steps, key))[0];
      return { changed: true, result: { key, codes: group?.codes ?? [], line: group?.line ?? "" } };
    });
  }

  private applyBoardMark(board: BoardFile, code: string, patch: Parameters<LoopApi["markBoardStep"]>[1]): BoardStep {
    const step = findStep(board, code);
    this.assertStepSelection(step, patch.expectedRevision);
    const at = this.clock().toISOString();
    // Every check comes first: a refused mark changes neither the board nor the plan (#3730).
    const moves = [patch.park !== undefined, patch.letGo !== undefined, patch.done !== undefined].filter(Boolean).length;
    if (moves > 1) throw new Error("Park, let go and done are separate changes; send one at a time.");
    if (patch.restoreWording) {
      if (moves > 0 || patch.checked !== undefined || patch.tick !== undefined) throw new Error("Put the earlier wording back on its own, not with another change.");
      return restoreWording(step, "operator", this.clock());
    }
    if (patch.checked !== undefined && patch.tick !== undefined) throw new Error("Send either the whole list of ticks or one part's tick, not both.");
    const count = step.instructions?.length ?? 0;
    if ((patch.checked !== undefined || patch.tick !== undefined) && step.kind !== "you") throw new Error(`${step.code} is an agent's step; it has no instructions to tick.`);
    if (patch.checked !== undefined && !Array.isArray(patch.checked)) throw new Error("checked must be a list of part numbers.");
    if (patch.tick !== undefined) {
      const { index, checked } = patch.tick;
      if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error(`${step.code} has no part ${Number.isInteger(index) ? index + 1 : index}.`);
      if (typeof checked !== "boolean") throw new Error("tick.checked must be true or false.");
    }
    const busy = (s: BoardStep) => {
      const status = this.boardTaskOf(s)?.status;
      return status === "running" || status === "needs-you";
    };
    let parking: BoardStep[] = [];
    let waitingOn: ParkWaiting | undefined;
    if (patch.park) {
      if (patch.park.sentPart !== undefined) {
        const waiting = planWaiting(step, patch.park.sentPart, patch.park.wake, patch.park.group === true, ticksPart(step, patch, patch.park.sentPart));
        if ("refusal" in waiting) throw new Error(waiting.refusal);
        waitingOn = waiting.waitingOn;
      }
      const plan = planPark(step, patch.park.wake, patch.park.group === true, board.steps, { done: (s) => this.boardStepDone(s), busy }, this.boardTaskOf(step), this.clock());
      if ("refusal" in plan) throw new Error(plan.refusal);
      parking = plan.steps;
    }
    if (patch.letGo) {
      if (this.boardStepDone(step)) throw new Error(`${step.code} is already done; there's nothing to let go.`);
      const status = this.boardTaskOf(step)?.status;
      if (status === "running" || status === "needs-you") throw new Error(`${step.code} is ${status === "running" ? "running" : "waiting on your answer"}; it can't be let go now.`);
    }

    // A plan's operator step: the operator's mark moves the plan step first, so its own refusal leaves the board as it was.
    const planTask = this.operatorTaskOf(step);
    if (planTask && patch.done !== undefined) this.setOperatorTask(step.project, planTask.id, patch.done, step.letGo?.at);
    if (planTask && patch.letGo && planTask.status === "ready") {
      // Letting it go sets it aside in its plan, so the agent steps after it move on without it.
      this.mutate(step.project, (project) => {
        const task = requireTask(project, planTask.id);
        task.status = "skipped";
        task.letGoAt = at;
        task.updatedAt = at;
        settlePlanIfComplete(project, task.planId, new Date(at));
      });
    }
    // One write for the whole group: every step passed before any is parked.
    for (const s of parking) park(s, patch.park!.wake, patch.park!.why, "operator", at, waitingOn);
    if (patch.park === null) bringBack(step);
    if (patch.letGo) letGo(step, patch.letGo.why, at);
    if (patch.checked !== undefined) {
      step.checked = [...new Set(patch.checked)].filter((index) => Number.isInteger(index) && index >= 0 && index < count).sort((a, b) => a - b);
      step.checkedAt = nextCheckedAt(step, this.clock());
    }
    if (patch.tick !== undefined) {
      // One part's tick, applied to the host's latest row: a device that hasn't seen another's ticks can't undo them.
      const ticks = new Set(step.checked ?? []);
      if (patch.tick.checked) ticks.add(patch.tick.index);
      else ticks.delete(patch.tick.index);
      step.checked = [...ticks].sort((a, b) => a - b);
      step.checkedAt = nextCheckedAt(step, this.clock());
    }
    if (patch.done === true) {
      if (!planTask && !step.taskId && !step.doneAt) step.operatorCompletedAt = at;
      if (!step.doneAt) {
        step.doneAt = at;
        step.doneBy = "operator";
      }
      delete step.keepOpen;
      // Done by hand after being let go: it's done now, not let go.
      delete step.letGo;
    } else if (patch.done === false) {
      // Taken back by hand: a refresh won't mark it done again from the same merged pull requests.
      // That holds for a let-go step too, when its pull requests had already landed.
      const landed = !!step.live?.prs.length && prsLanded(step.live.prs);
      // A deploy the refresh saw live would be closed again the same way.
      if (step.doneBy === "merged" || step.doneBy === "deployed" || (step.doneBy === "let-go" && landed)) step.keepOpen = true;
      step.doneAt = null;
      step.doneBy = null;
      delete step.operatorCompletedAt;
      delete step.completedProject;
      delete step.letGo;
    }
    return step;
  }

  private assertStepSelection(step: BoardStep, expectedRevision: string | undefined): void {
    if (expectedRevision === undefined) return;
    let project: LoopProject | null;
    try {
      project = readWorkProject(this.store, step.project);
    } catch {
      throw new Error(PROJECT_UNAVAILABLE);
    }
    const revision = stepSelectionRevision(step, project, this.store.isKilled());
    if (expectedRevision !== revision) throw new Error("This step changed. You can't submit until you review it again.");
  }

  /** Rewrites a step's words, keeping the earlier wording on the step (board.ts reviseStep). */
  reviseBoardStep(code: string, input: { title?: string; detail?: string; instructions?: BoardInstruction[]; why: string; by: string }): BoardStep {
    const board = readBoard(this.store.stateDir);
    const step = findStep(board, code);
    const now = this.clock();
    reviseStep(step, input.instructions ? { ...input, instructions: keepMessages(step.instructions ?? [], input.instructions) } : input, now);
    board!.updatedAt = now.toISOString();
    writeBoard(this.store.stateDir, board!);
    return step;
  }

  /**
   * Reads every step's pull requests from GitHub (read-only) and writes what
   * it found onto the board, with the time it read them. A step whose pull
   * requests all merged is marked done, and a deploy step whose deploy already
   * happened closes (deployStep.ts closeLiveDeploys), as does a release the
   * App Store already has (appStore.ts). Report cards unread for a
   * week are filed. Never starts or changes any work.
   */
  async refreshBoard(reader: PrReader, app?: RunningApp, store?: StoreReader): Promise<BoardRefreshReport> {
    const first = readWorkBoard(this.store.stateDir);
    if (first.unknown) throw new Error(FOCUS_UNAVAILABLE);
    if (!first.board) throw new Error("There's no Focus Board yet. Load one with: pnpm arcadia loop board import <board.json>");
    let facts = this.focusProjects();
    const taskOf = (step: BoardStep) => step.taskId
      ? facts.projects.get(step.project)?.tasks.find((task) => task.id === step.taskId)
      : undefined;
    const steps = first.board.steps.filter((step) => !facts.damaged.has(step.project) && !first.damagedProjects.has(step.project));
    const urlsOf = (rows: BoardStep[]) => rows.flatMap((step) => trackedPrs(step, taskOf(step)));
    // An open deploy step of the app's own project: its changes' pull requests say whether the running app has them.
    const isSelf = (slug: string) => isSelfProject({ slug }, this.env);
    const deployUrls = app ? steps.filter((step) => isDeployStep(step) && !step.doneAt && !step.keepOpen && isSelf(step.project))
      .flatMap((step) => stepDeploys(step).filter((change) => shipsWithApp(change.ship, this.env)).flatMap((change) => change.prs)) : [];
    // An open deploy step of a Project whose site was published from Operator: its site changes' pull requests say whether that version has them.
    const published = readSitePublishes(this.store.stateDir);
    const siteChanges = steps.filter((step) => isDeployStep(step) && !step.doneAt && !step.keepOpen && published[step.project] && facts.projects.get(step.project)?.repoPath)
      .flatMap((step) => stepDeploys(step).filter((change) => siteShips(change.ship, published[step.project].address)).map((change) => ({ slug: step.project, change })));
    const siteUrls = siteChanges.flatMap(({ change }) => change.prs);
    const read = await readPrs([...urlsOf(steps), ...deployUrls, ...siteUrls], reader);
    const running = new Set<string>();
    for (const commit of new Set(deployUrls.flatMap((url) => { const pr = read.get(url); return pr?.mergeCommit ? [pr.mergeCommit] : []; }))) {
      if (app && await app.contains(commit).catch(() => false)) running.add(commit);
    }
    const sites = new Map<string, { address: string; contains: Set<string> }>();
    for (const { slug, change } of siteChanges) {
      const site = sites.get(slug) ?? { address: published[slug].address, contains: new Set<string>() };
      sites.set(slug, site);
      const repoPath = facts.projects.get(slug)!.repoPath;
      for (const url of change.prs) {
        const commit = read.get(url)?.mergeCommit;
        if (commit && !site.contains.has(commit) && await commitIn(repoPath, commit, published[slug].sha)) site.contains.add(commit);
      }
    }
    const now = this.clock();
    const releases = new Map<string, { repoPath: string; live: StoreRelease | null }>();
    await Promise.all((store ? storeProjects(first.board) : []).map(async (slug) => {
      const repoPath = facts.projects.get(slug)?.repoPath;
      // A store that can't be read says nothing: the steps wait for the next refresh.
      const live = repoPath ? await store!(repoPath).catch(() => undefined) : undefined;
      if (repoPath && live !== undefined) releases.set(slug, { repoPath, live: live && { ...live, readAt: now.toISOString() } });
    }));
    // Old report cards nobody read are filed, so they stop piling up as unanswered (written only when one is due).
    if (fileOldReports(structuredClone(this.store.readCards()), now) > 0) this.store.updateCards((file) => fileOldReports(file, now));
    // Recheck the board and its registered projects under the lock after GitHub returns.
    return updateWorkBoard(this.store.stateDir, now, () => {
      facts = this.focusProjects();
      return facts.damaged;
    }, (board, _excluded, reserved, exists) => {
      if (!exists) throw new Error("The Focus Board was removed while it was being refreshed.");
      const urls = new Set(urlsOf(board.steps));
      const current = new Map([...read].filter(([url]) => urls.has(url)));
      const report = applyRefresh(board, current, taskOf, now);
      const live = closeLiveDeploys(board, { taskOf, isSelf, prs: read, running, sites, env: this.env }, now);
      // A project moved to another folder meanwhile may be another app.
      const stores = new Map([...releases].filter(([slug, found]) => facts.projects.get(slug)?.repoPath === found.repoPath).map(([slug, found]) => [slug, found.live]));
      report.deployed = [...live.closed, ...closeLiveReleases(board, stores, taskOf, now)];
      report.trimmed = live.trimmed;
      foldDeploySteps(board);
      this.wakeVerifiedBoard(board, reserved, taskOf);
      return { changed: true, result: report };
    });
  }

  /**
   * Launches an agent step: on first launch it becomes a task in the
   * project's paused "Focus Board" plan, then that one task starts now.
   */
  launchBoardStep(code: string, deps: Omit<TickDeps, "store" | "env" | "now">, expectedRevision?: string, requestKey?: string): Promise<{ step: BoardStep; launch: LaunchResult; recovered?: true }> {
    return this.startBoardStep(code, this.workerDeps(deps), "operator", expectedRevision, requestKey);
  }

  /**
   * Whether agents' steps start without a press: the switch is on, and the loop's shared switches are.
   * Only a process with the loop's own flag starts one (startAgentSteps), often the timer and not the app.
   */
  private startsSteps(): boolean {
    return selfStartOn(this.store) && this.store.readConfig().enabled && !this.store.isKilled();
  }

  /** The agents' steps that may start by themselves now, in the board's order. */
  private selfStarting(): BoardStep[] {
    if (!this.startsSteps()) return [];
    const { projects, damaged } = this.focusProjects();
    // The whole board, not the view: a step set aside or only ticked isn't finished, so it still holds the ones after it.
    const { board, unknown } = readWorkBoard(this.store.stateDir);
    if (!board || unknown) return [];
    const steps = board.steps.filter((step) => !damaged.has(step.project));
    const taskOf = taskIn(projects);
    const isOpen = (step: BoardStep) => !step.doneAt && !step.letGo && !this.boardStepDone(step, taskOf);
    return steps.filter((step) => step.kind !== "you" && isOpen(step) && mayStartIn(projects.get(step.project)) && pressReason(step, taskOf(step)) === null && !before(step, steps, isOpen, () => false));
  }

  /**
   * Starts at most one agent's step by itself (selfStart.ts), as the loop's own
   * start. Every rail of a hand launch holds, and whether it may start is read
   * again under the launch lock. A step that can't start now waits for the next
   * pass. Returns the code it started, or null.
   */
  async startAgentSteps(deps: Omit<TickDeps, "store" | "env" | "now">): Promise<string | null> {
    if (loopGate(this.store, this.env).state !== "on") return null;
    const full = this.workerDeps(deps);
    notePass(this.store.stateDir, this.clock());
    for (const { code, project: slug } of this.selfStarting()) {
      if (full.tickSignal?.aborted) return null;
      const project = this.store.readProject(slug);
      // Full, limited or out of spend: nothing to lock for.
      if (!project || launchRefusal(full, project, this.clock())) continue;
      try {
        await this.startBoardStep(code, full, "loop");
        return code;
      } catch (error) {
        if (error instanceof LaunchBusyError) return null;
        // Claimed, then its worker didn't start: it is on record as failed, and recovery.ts has it.
        if (error instanceof LaunchClaimedError) throw error;
        // Refused before anything started: another step may still go.
      }
    }
    return null;
  }

  private async startBoardStep(code: string, full: TickDeps, by: "operator" | "loop", expectedRevision?: string, requestKey?: string): Promise<{ step: BoardStep; launch: LaunchResult; recovered?: true }> {
    if (requestKey !== undefined && !REQUEST_KEY.test(requestKey)) throw new Error("A launch's request key is 8 to 64 letters, digits, dashes or underscores.");
    // "help_" keys belong to help over time's own claims (helpOverTime.ts helpRequestKey), never to a press.
    if (requestKey?.startsWith("help_")) throw new Error("A launch's request key can't start with help_, which help over time keeps for its own attempts.");
    // One hold of the tick lock covers the read, the checks, the task, the link and the start.
    return withLaunchLock(full, async () => {
      const board = readBoard(this.store.stateDir);
      const step = findStep(board, code);
      // A repeat of a press the host already has (late, duplicate or asked again) gets that attempt back, whatever it became: never a second start.
      const recovered = requestKey ? this.attemptForRequest(step, requestKey) : null;
      if (recovered) return { step, launch: recovered, recovered: true as const };
      this.assertStepSelection(step, expectedRevision);
      if (by === "loop" && full.tickSignal?.aborted) throw new Error("The timer was stopped.");
      if (by === "loop" && !this.selfStarting().some((other) => other.code === step.code)) throw new Error(`${step.code} waits for a press now.`);
      if (step.kind === "you") throw new Error(`${step.code} is yours to do; only agent steps launch.`);
      if (step.parked) throw new Error(`${step.code} is on the back burner. Bring it back first to launch it.`);
      let project = this.store.readProject(step.project);
      if (!project) {
        // Not set up yet: find its checkout and set it up now, so the press still starts the step.
        const set = this.setUpBoardProject(step.project);
        if (set.state !== "registered") throw new Error(`${set.title} isn't set up yet. ${set.reason} Use "Set up" on its step.`);
        project = this.store.requireProject(step.project);
      }
      if (step.doneAt) throw new Error(`${step.code} is marked done. Mark it not done first to run it again.`);
      // Refuse before creating anything, so a refused press leaves the board as it was.
      const linked = step.taskId ? project.tasks.find((task) => task.id === step.taskId) : undefined;
      const refusal = stepBusyReason(project, step) ?? (linked ? samePlanBarrier(project, linked) : null) ?? launchRefusal(full, project, this.clock());
      if (refusal) throw new Error(refusal);
      const goal = board!.projects.find((item) => item.slug === step.project)?.goal ?? "";
      const taskId = this.mutate(step.project, (fresh) => {
        const id = prepareStepTask(fresh, step, goal, this.clock());
        // Staged: a new task its plan's order still holds (an earlier operator step) is refused before this write, so nothing is kept.
        const barrier = samePlanBarrier(fresh, requireTask(fresh, id));
        if (barrier) throw new Error(barrier);
        return id;
      });
      if (step.taskId !== taskId) {
        // Link the step before starting, so a crash in between still shows the task on the board.
        board!.updatedAt = this.clock().toISOString();
        step.taskId = taskId;
        writeBoard(this.store.stateDir, board!);
      }
      // At the claim, after any await: the step's words and permissions are still the ones reviewed.
      const reviewed = boardStepScope(step);
      const recheck = (fresh: LoopProject, at: Date) => {
        if (boardStepScope(findStep(readBoard(this.store.stateDir), code)) !== reviewed) throw new Error("This step changed. You can't submit until you review it again.");
        if (by !== "loop") return;
        if (full.tickSignal?.aborted) throw new Error("The timer was stopped.");
        // The rails a press rechecks here, and the whole rule again: a pause, a reopened step or the switch may have come meanwhile.
        handLaunchHeld(fresh, taskId, at);
        if (!this.selfStarting().some((other) => other.code === code)) throw new Error(`${code} waits for a press now.`);
      };
      // The board is held from that check to the claim, so no mark or park lands in between.
      const hold: CommitHold | undefined = by === "loop" ? (fn) => withFileLock(boardFile(this.store.stateDir), fn) : undefined;
      const launch = await launchTaskLocked(full, step.project, taskId, by, requestKey, recheck, hold);
      return { step, launch };
    });
  }

  /** The attempt a deliberate press with this key claimed on the step's linked task, if the host has it. */
  private attemptForRequest(step: BoardStep, requestKey: string): LaunchResult | null {
    if (!step.taskId) return null;
    const task = this.store.readProject(step.project)?.tasks.find((item) => item.id === step.taskId);
    // Only an attempt a deliberate press claimed: help over time's attempt is never a press's receipt.
    const attempt = task?.attempts.find((item) => item.requestKey === requestKey && item.launchedBy === "operator");
    return task && attempt ? { taskId: task.id, attemptId: attempt.id, persona: attempt.persona } : null;
  }


  // ---- PR flow ----

  /** The PR flow's ledger (when each pull request entered its stage). */
  prFlowLedger(): FlowLedger {
    return readLedger(this.store.stateDir);
  }

  savePrFlowLedger(ledger: FlowLedger): void {
    writeLedger(this.store.stateDir, ledger);
  }

  /** True when this head already has a fix task in this project, in any state. */
  prFixTried(slug: string, pr: { repo: string; number: number; headSha: string }): boolean {
    return hasFixTask(this.store.readProject(slug), pr);
  }

  /** Why this pull request waits for the operator's merge because of what it leaves out. */
  prGapHolds(slug: string, pr: { url: string; headRef: string }, listed?: readonly string[]): string[] {
    return prGapHolds(this.store.readProject(slug), pr, listed);
  }

  /** Whether the worker that opened a draft is still on it. */
  prDraftAuthor(slug: string, pr: { headRef: string }): DraftAuthor {
    return draftAuthor(this.store.readProject(slug), pr.headRef, this.clock());
  }

  /** True when a fix worker is on this pull request in this project. */
  prFixing(slug: string, pr: { repo: string; number: number; headSha: string }): boolean {
    return isFixing(this.store.readProject(slug), pr);
  }

  /**
   * Starts Ellis on one pull request that can't merge: a task in the project's
   * paused "PR flow" plan, launched now. `by` is "operator" for a press and
   * "loop" for the sweep's own start. Every hand-launch rail holds (OFF
   * switch, pause, caps, spend guard); a refusal throws with its reason.
   */
  async launchPrFix(slug: string, pr: FlowPr, deps: Omit<TickDeps, "store" | "env" | "now">, by: "loop" | "operator" = "operator"): Promise<LaunchResult> {
    const full = this.workerDeps(deps);
    return withLaunchLock(full, async () => {
      const project = this.store.requireProject(slug);
      const refusal = launchRefusal(full, project, this.clock());
      if (refusal) throw new Error(refusal);
      const wait = await fixLaunchWait(full, { ...pr, head: pr.headSha }, this.clock(), pr.why);
      if (wait) throw wait;
      const taskId = this.mutate(slug, (fresh) => prepareFixTask(fresh, pr, this.clock()));
      // This launch already read GitHub and checked custody under the same lock.
      return launchTaskLocked({ ...full, readFixPr: undefined }, slug, taskId, by);
    });
  }

  // ---- the Project conversation ----

  /**
   * Work the operator asked for in a Project's conversation: one task in the
   * paused "From the conversation" plan, started at once as the operator's
   * own launch. Every hand-launch rail holds (OFF switch, pause, caps, spend
   * guard); a refusal leaves nothing behind. A worker that fails to start
   * leaves the task waiting on its failed card: the result says so in
   * `failure` and `launch` is null.
   */
  async startConversationTask(slug: string, input: ConversationTaskInput, deps: Omit<TickDeps, "store" | "env" | "now">): Promise<ConversationLaunch> {
    const full = this.workerDeps(deps);
    return withLaunchLock(full, async () => {
      const project = this.store.requireProject(slug);
      const idea = input.conversationIdea;
      const existing = idea && project.tasks.find((task) => task.conversationIdea?.messageId === idea.messageId);
      if (existing) return { task: existing, launch: null, failure: null };
      const refusal = launchRefusal(full, project, this.clock());
      if (refusal) throw new Error(refusal);
      const taskId = this.mutate(slug, (fresh) => {
        const id = prepareConversationTask(fresh, input, this.clock());
        // The whole request, kept before the brief's clip, readable on demand by this project's workers only (briefScope.ts).
        const task = fresh.tasks.find((item) => item.id === id)!;
        task.askOriginal = saveOriginalAsk(this.store.stateDir, slug, id, input.ask.trim());
        return id;
      });
      return this.launchConversation(full, slug, taskId, true);
    });
  }

  /**
   * The operator's Detect services press in Where it runs: the project's one
   * Detect services task (detectServices.ts), made ready and launched now as
   * the operator's own launch. Same rails as any hand launch; refused while
   * one is running or waiting on its card. When the worker finishes, its
   * findings merge into the project's links (tick.ts applyOutcome).
   */
  async detectServices(slug: string, deps: Omit<TickDeps, "store" | "env" | "now">): Promise<ConversationLaunch> {
    const full = this.workerDeps(deps);
    return withLaunchLock(full, async () => {
      const project = this.store.requireProject(slug);
      // Refuse before changing anything, so a refused press leaves the project as it was.
      const refusal = detectRefusal(project) ?? launchRefusal(full, project, this.clock());
      if (refusal) throw new Error(refusal);
      const fresh = !project.tasks.some((task) => isDetectTask(task));
      const taskId = this.mutate(slug, (item) => prepareDetectTask(item, this.clock()));
      return this.launchConversation(full, slug, taskId, fresh);
    });
  }

  /**
   * Starts a conversation task again once it is ready: after its card was
   * answered or its first worker failed to start. Same rails as a first start.
   */
  async restartConversationTask(slug: string, taskId: string, deps: Omit<TickDeps, "store" | "env" | "now">): Promise<ConversationLaunch> {
    const full = this.workerDeps(deps);
    return withLaunchLock(full, async () => {
      const project = this.store.requireProject(slug);
      const refusal = restartRefusal(project, requireTask(project, taskId)) ?? launchRefusal(full, project, this.clock());
      if (refusal) throw new Error(refusal);
      return this.launchConversation(full, slug, taskId, false);
    });
  }

  /**
   * The operator's "Try again" on work that stopped with nobody on it
   * (trouble.ts): one fresh worker, inside every rail a hand launch holds. A
   * refusal leaves the task as it was, so it is never lost between the two.
   */
  async retryStopped(slug: string, taskId: string, deps: Omit<TickDeps, "store" | "env" | "now">): Promise<LaunchResult> {
    const full = this.workerDeps(deps);
    return withLaunchLock(full, async () => {
      const project = this.store.requireProject(slug);
      const task = requireTask(project, taskId);
      const cards = this.store.readCards().cards.filter((card) => card.project === slug);
      const trouble = troublesOf(project, cards, this.store.readConfig().enabled && !this.store.isKilled(), this.env).find((item) => item.taskId === taskId);
      if (!trouble) throw new Error(`"${task.title}" changed meanwhile, so nothing was started.`);
      if (trouble.who === "arcadia") throw new Error(`Arcadia is already trying "${task.title}" again.`);
      if (!trouble.canRetry) throw new Error(`Another try wouldn't help "${task.title}": something has to change first.`);
      const refusal = launchRefusal(full, project, this.clock()) ?? samePlanBarrier(project, task);
      if (refusal) throw new Error(refusal);
      return launchTaskLocked(full, slug, taskId, "operator", undefined, undefined, undefined, task);
    });
  }

  /**
   * Stops a conversation task's worker and sets the task aside. Only tasks
   * from the conversation, running or queued; held under the launch lock so a
   * stop never lands while its worker is still starting.
   */
  async stopConversationTask(slug: string, taskId: string, deps: Omit<TickDeps, "store" | "env" | "now">): Promise<LoopTask> {
    const full = this.workerDeps(deps);
    return withLaunchLock(full, async () => {
      const project = this.store.requireProject(slug);
      const refusal = stopRefusal(project, requireTask(project, taskId));
      if (refusal) throw new Error(refusal);
      return this.resetTask(slug, taskId, "skipped", deps.launcher);
    });
  }

  /**
   * The operator's Start on a plan card: approves the plan (a draft or a
   * paused one) and launches its next ready task now, by hand, under the
   * same lock and rails as any hand launch. A rail that refuses the launch
   * (OFF switch, pause, caps, spend) leaves the plan approved and says why,
   * so the loop or a later press picks it up. Plans the operator launches
   * step by step (board, PR flow, conversation) are refused: approving one
   * would let ticks start its tasks.
   */
  async startPlan(slug: string, planId: string, deps: Omit<TickDeps, "store" | "env" | "now"> | null): Promise<PlanStart> {
    const run = async (): Promise<PlanStart> => {
      const before = requirePlan(this.store.requireProject(slug), planId);
      const refusal = startPlanRefusal(before);
      if (refusal) throw new Error(refusal);
      if (before.status !== "approved") this.setPlanStatus(slug, planId, "approved");
      const plan = this.mutate(slug, (project) => {
        const started = requirePlan(project, planId);
        acceptLeftOut(started);
        return started;
      });
      const project = this.store.requireProject(slug);
      const next = nextReadyTaskIn(project, planId);
      if (!next) {
        // An operator step first in line goes on the Focus Board now, not at the next tick.
        const sync = this.syncOperatorSteps();
        return { plan, launch: null, note: sync.unavailable ? `Approved. ${FOCUS_UNAVAILABLE}` : nothingToStart(project, planId) };
      }
      if (!deps) return { plan, launch: null, note: "Approved. Launching is off on this host, so the loop starts its steps when it is on." };
      const full = this.workerDeps(deps);
      const inTheWay = planInTheWay(project, plan);
      if (inTheWay) return { plan, launch: null, note: heldNote(project, inTheWay) };
      const railRefusal = launchRefusal(full, project, this.clock());
      if (railRefusal) return { plan, launch: null, note: `Approved, but nothing started: ${railRefusal}` };
      try {
        const launch = await launchTaskLocked(full, slug, next.id, "operator");
        return { plan: requirePlan(this.store.requireProject(slug), planId), launch, note: null };
      } catch (error) {
        return { plan: requirePlan(this.store.requireProject(slug), planId), launch: null, note: `Approved, but "${next.title}" did not start: ${error instanceof Error ? error.message : String(error)}` };
      }
    };
    return deps ? withLaunchLock({ ...deps, store: this.store, now: this.clock }, run) : run();
  }

  private workerDeps(deps: Omit<TickDeps, "store" | "env" | "now">): TickDeps {
    return { ...deps, store: this.store, env: this.env, now: this.clock, visionCheckpoints: this.visionCheckpoints };
  }

  private async launchConversation(full: TickDeps, slug: string, taskId: string, fresh: boolean): Promise<ConversationLaunch> {
    try {
      const launch = await launchTaskLocked(full, slug, taskId, "operator");
      return { task: requireTask(this.store.requireProject(slug), taskId), launch, failure: null };
    } catch (error) {
      const task = requireTask(this.store.requireProject(slug), taskId);
      // The launch failed and raised its card: the task is real and waits on the operator.
      if (task.status === "needs-you") return { task, launch: null, failure: error instanceof Error ? error.message : String(error) };
      // Refused before anything started: a new task leaves nothing behind for a later press to pick up by surprise.
      if (fresh && task.status === "ready") this.mutate(slug, (project) => (requireTask(project, taskId).status = "skipped"));
      throw error;
    }
  }

  // ---- internals ----

  private mutate<T>(slug: string, change: (project: LoopProject) => T): T {
    return this.store.updateProject(slug, change, this.clock());
  }

  private summarize(project: LoopProject, cards: DecisionCard[]): ProjectSummary {
    const counts = { ...EMPTY_COUNTS };
    for (const task of project.tasks) counts[task.status] += 1;
    const next = nextReadyTask(project, this.env);
    const cap = projectCap(project, this.clock());
    return {
      slug: project.slug,
      title: project.title,
      counts,
      approvedPlans: project.plans.filter((plan) => plan.status === "approved").length,
      openProposals: project.proposals.filter((proposal) => proposal.status === "exploring").length,
      openCards: cards.filter((card) => card.project === project.slug && isOpen(card)).length,
      next: next ? { planId: next.plan.id, taskId: next.task.id, title: next.task.title, persona: next.task.persona } : null,
      blockedBy: cap.ok ? (next ? null : heldReason(project, this.env) ?? operatorWaitReason(project) ?? "no ready task in an approved plan") : cap.reason
    };
  }
}

export interface PlanStart {
  plan: LoopPlan;
  /** The step that started now, or null with a note saying why none did. */
  launch: LaunchResult | null;
  note: string | null;
}

/** Plans whose source launches them step by step stay paused for good. */
export const HAND_LAUNCHED_SOURCES: ReadonlySet<string> = new Set(["board", "pr-flow", "conversation"]);

export function startPlanRefusal(plan: LoopPlan): string | null {
  if (plan.status === "done") return `"${plan.title}" is already done.`;
  if (HAND_LAUNCHED_SOURCES.has(plan.source?.kind ?? "")) return `"${plan.title}" holds work you start one step at a time; start its steps from where they live.`;
  if (plan.parked) return `"${plan.title}" is on the back burner. Bring it back first to start it.`;
  return null;
}

/** Why an approved plan with a ready step didn't start: another plan works the same part of the project. */
function heldNote(project: LoopProject, inTheWay: LoopPlan): string {
  return `Approved, but nothing started yet: "${inTheWay.title}" is working on the same part of ${project.title}, and two plans there at once would edit the same files. When its step finishes, Autopilot (if on) or another Start press begins this one.`;
}

function nothingToStart(project: LoopProject, planId: string): string {
  const tasks = project.tasks.filter((task) => task.planId === planId);
  if (tasks.some((task) => task.status === "running")) return "A step is already running. The next one starts when it ends.";
  if (tasks.some((task) => task.status === "needs-you")) return "A step is waiting on you. Answer its card and the plan goes on.";
  if (tasks.some((task) => task.status === "failed")) return "A step failed. Open it to start it again or skip it.";
  const yours = operatorStepsDue(project).find((due) => due.plan.id === planId);
  if (yours) return `Your step "${yours.task.title}" is next. It's on the Focus Board; the agents' steps after it start once you mark it done.`;
  return "No step is ready to start yet.";
}

function isOpen(card: DecisionCard): boolean {
  // A fix-it card asks nothing but waits on the operator until its check passes.
  return card.answer === null && (card.options.length > 0 || card.kind === "fix-it" || card.kind === "product-outage");
}

/** A Project's new name: one line, 1 to 80 characters. */
export function projectTitle(title: unknown): string {
  if (typeof title !== "string") throw new Error("A project's name must be text.");
  const name = title.replace(/\s+/g, " ").trim();
  if (!/[\p{L}\p{N}]/u.test(name)) throw new Error("A project's name needs at least one letter or digit.");
  if ([...name].length > 80) throw new Error("A project's name must be 80 characters or fewer.");
  return name;
}
