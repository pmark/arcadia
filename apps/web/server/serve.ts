/**
 * Serves the operator app against the real loop: the built app, the operator
 * API over LoopApi, and (only when ARCADIA_COORDINATOR_CHAT is set) the live
 * coordinator. Started by `arcadia loop serve`, which refuses unless
 * ARCADIA_OPERATOR_APP=1. Loopback only unless allowedHosts names more.
 *
 * Starting it changes nothing in the loop: it answers the operator's own verbs
 * (each one LoopApi call), and never ticks. The Loop switch enables the loop
 * only when the operator presses it. With
 * `launch` (ARCADIA_BOARD_LAUNCH=1) the board's Launch button starts one
 * worker per press, and the process polls running workers to record results.
 * With `refresh` (ARCADIA_BOARD_REFRESH=1) it reads the board's pull requests
 * from GitHub at start, every few minutes and when the operator asks.
 * With `prFlow` (ARCADIA_PR_FLOW=1) it sweeps every open pull request on a
 * timer and serves the app's merge button (prFlow.ts).
 */
import { createLocalSpeech } from "./speech.ts";
import { hostEarsFromEnv } from "./hear.ts";
import { activationSetup, authenticatedActivation, createGovernedActivations } from "./governedActivation.ts";
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { LoopApi } from "../../../src/loop/api.ts";
import { createHostReads } from "./hostReads.ts";
import { createSessionReads } from "./sessionReads.ts";
import { createReadThread } from "./readThread.ts";
import { watchStalls } from "./stalls.ts";
import { ConversationStore, createLoopSource, type LoopApiLike } from "./loopSource.ts";
import { createAskCards, liveAskSettler, livePendingAskReader, type AskCardsOptions } from "./agentAsks.ts";
import { createVisionSource, recoverOperatorVision } from "./vision.ts";
import { createLab, labOn } from "./lab.ts";
import { createProjectSites } from "./publishing/projectSite.ts";
import { readBoard } from "../../../src/loop/board.ts";
import { createLabIdeas } from "./labIdeas.ts";
import { createAgentSdkIris, createAgentSdkSiteIris } from "./agentSdkRuntime.ts";
import { boardStepKnown } from "../../../src/loop/workInputs.ts";
import { ProjectDrafts } from "../../../src/loop/drafts.ts";
import { LoopStore } from "../../../src/loop/store.ts";
import { agentSettings, rowanChoice } from "../../../src/loop/agents.ts";
import { WAIT_SAMPLE_MS } from "../../../src/loop/waitClock.ts";
import { syncOutsideRelease } from "../../../src/loop/hostDeploy.ts";
import { createFilingTest } from "./filingTest.ts";
import { askRouterFromEnv, coordinatorFromEnv, filingModel, learnedFromEnv, operatorAppHandler, reviewGateFor, sessionFromEnv } from "./host.ts";
import { pairBaseFor } from "./session.ts";
import { selfProject } from "./learned.ts";
import type { PluginChange, PluginStartRequest, PluginView } from "../src/contract/plugins.ts";
import { createPictureStore } from "./pictures.ts";
import { createOutputLedger } from "./library.ts";
import { createTaskReporter } from "./taskReports.ts";
import { frontDoorFromEnv } from "./messaging.ts";
import { createPrFlow, type PrFlow, type PrFlowApiLike } from "./prFlow.ts";
import { workspaceAssetReader } from "./workspaceAssets.ts";
import { ghPullRequests, projectOfRepo, projectRepos } from "./coordinatorActions.ts";
import type { FlowPing, OpenPr, PrFile } from "../../../src/loop/prFlow.ts";
import type { FixPrReader } from "../../../src/loop/prCustody.ts";
import type { CardBatch, DecisionCard } from "../../../src/loop/types.ts";
import type { PingChoices } from "../../../src/loop/pingKinds.ts";
import type { ReturnPing } from "../../../src/loop/returns.ts";
import type { WayStatus } from "../../../src/projects/wayDrift.ts";
import { runGit, syncDefaultBranch, type SyncResult } from "../../../src/loop/syncMain.ts";
import { BAD_UPDATE_ENV, CHANNEL_ENV, createChannelUpdate } from "./channelUpdate.ts";
import { createSelfRestart, RESTART_EXIT_CODE, SUPERVISED_ENV } from "./selfRestart.ts";
import { threadsFile } from "./threads.ts";
import { visitsPath } from "./visits.ts";
import type { HealthCheck } from "../src/contract/health.ts";
import { createDevServices, devServicesFile } from "./devServices.ts";

/** ARCADIA_DEV_SERVICES=0 turns off starting development services from the app, whatever the host file says. */
export const DEV_SERVICES_OFF_ENV = "ARCADIA_DEV_SERVICES";
import type { ConversationTaskInput, LoopPlan, TaskNote } from "../src/contract/operator.ts";
import { coordinatorName } from "../../../src/loop/personas.ts";

export const OPERATOR_APP_ENV = "ARCADIA_OPERATOR_APP";
/** The New project flow is on unless this is "0". It writes only into the folder the operator picks, inside their home folder (or ARCADIA_PROJECTS_ROOT). */
export const NEW_PROJECT_ENV = "ARCADIA_NEW_PROJECT";
/** Turns on reading task sessions in the app; Resume also needs launching (ARCADIA_BOARD_LAUNCH=1). */
export const TASK_SESSIONS_ENV = "ARCADIA_TASK_SESSIONS";
/** "1": the operator's own steps carry prepared messages and their earlier wording (off until proven on a phone). */
export const PREPARED_STEPS_ENV = "ARCADIA_PREPARED_STEPS";

/** The slice of LoopApi that refreshing the board needs. */
export interface RefreshApiLike {
  refreshBoard(reader: RefreshDeps["reader"], app?: { contains(commit: string): Promise<boolean> }, store?: RefreshDeps["store"]): Promise<unknown>;
}

/** The slice of LoopApi that plugins need; optional as a whole, so an older loop still serves the rest. */
interface PluginApiLike {
  plugins(): PluginView[];
  changePlugin(change: PluginChange): PluginView[];
  pluginLines(slug: string): string[];
  startPlugin(request: PluginStartRequest, deps: LaunchDeps): Promise<{ task: { id: string; title: string } }>;
}

/** What `arcadia loop serve` hands over when ARCADIA_BOARD_REFRESH=1. */
export interface RefreshDeps {
  /** Reads one pull request (src/loop/github.ts githubPrReader). */
  reader: (url: string) => Promise<unknown>;
  /** What the App Store has live for the app in a checkout (src/loop/appStore.ts appStoreReader). */
  store?: (repoPath: string) => Promise<unknown>;
  /** Reads each tracked project's public App Store listing and sites into the release record (src/loop/releases.ts), on the same timer. */
  releases?: () => Promise<unknown>;
  everyMinutes: number;
}

/** The slice of LoopApi that launching and watching workers needs. */
export interface LaunchApiLike {
  launchBoardStep(code: string, deps: LaunchDeps, expectedRevision?: string, requestKey?: string): Promise<unknown>;
  pollWorkers(deps: LaunchDeps): Promise<unknown>;
  /** Starts one agents' step that needs no press (src/loop/selfStart.ts); optional, so an older loop still launches the rest. */
  startAgentSteps?(deps: LaunchDeps): Promise<string | null>;
  /** Optional, so an older loop still launches; without it Resume stays off. */
  resumeTask?(slug: string, taskId: string, message: string, deps: LaunchDeps, noteOnly?: boolean): Promise<unknown>;
  correctWorkerNote?(slug: string, taskId: string, attemptId: string, noteId: string, deps: LaunchDeps): string;
  /** Optional: without them, notes to a running worker are sent but not shown. */
  taskNotes?(slug: string, taskId: string, deps: LaunchDeps): TaskNote[];
  changeTaskNote?(slug: string, taskId: string, noteId: string, text: string | null, deps: LaunchDeps): TaskNote[];
  /** Optional, so an older loop still launches; without it the coordinator can't start conversation work. */
  startConversationTask?(slug: string, input: ConversationTaskInput, deps: LaunchDeps): Promise<{ task: { id: string } }>;
  /** Starts a ready conversation task again. */
  restartConversationTask?(slug: string, taskId: string, deps: LaunchDeps): Promise<{ task: { id: string } }>;
  /** Puts a fresh worker on work that stopped with nobody on it. */
  retryStopped?(slug: string, taskId: string, deps: LaunchDeps): Promise<unknown>;
  /** Approves a plan and launches its next ready step; deps null approves only. */
  startPlan?(slug: string, planId: string, deps: LaunchDeps | null): Promise<{ plan: LoopPlan; launch: { taskId: string } | null; note: string | null }>;
  /** Stops a conversation task's worker (under the launch lock) and sets the task aside. */
  stopConversationTask?(slug: string, taskId: string, deps: LaunchDeps): Promise<unknown>;
  /** Starts the project's Detect services worker; optional, so an older loop still launches the rest. */
  detectServices?(slug: string, deps: LaunchDeps): Promise<{ task: { id: string } }>;
}

/** What `arcadia loop serve` hands over when ARCADIA_BOARD_LAUNCH=1: the worker launcher and its provider. */
export interface LaunchDeps {
  deployApp?: ReturnType<typeof createSelfRestart> | null;
  launcher: unknown;
  provider: string;
  mergeCheck?: (url: string) => Promise<"merged" | "open" | "closed" | "unknown">;
  readFixPr?: FixPrReader;
  /** Digest notifier for the worker watch (phone push, Discord); absent sends nothing. */
  notify?: (batch: CardBatch, cards: DecisionCard[]) => Promise<boolean | void> | boolean | void;
  /** Whether a digest would go anywhere now; without it, cards stay unbatched for a later tick. */
  notifyOn?: () => boolean;
  /** Whether pings that can wait are held now (src/loop/quietNights.ts); absent means never. */
  quietNow?: (now: Date) => boolean;
  /** One ping per plan or board step back from the back burner (src/loop/returns.ts); absent pings nothing. */
  returnPing?: (pings: ReturnPing[]) => Promise<ReturnPing[] | void> | ReturnPing[] | void;
}

/** Turns on the PR flow: a sweep of every open pull request, the app's merge button, and (with a ping) escalating Discord pings. */
export const PR_FLOW_ENV = "ARCADIA_PR_FLOW";

/** What `arcadia loop serve` hands over when ARCADIA_PR_FLOW=1. */
export interface PrFlowDeps {
  /** Every open pull request of one repository (src/loop/github.ts githubOpenPrs). */
  list: (repo: string) => Promise<OpenPr[]>;
  /** Minutes between sweeps. */
  everyMinutes: number;
  /** Sends one escalation ping; absent means none. */
  ping?: (ping: FlowPing) => void | Promise<void>;
  /** Whether its pings are held now (src/loop/quietNights.ts); absent means never. */
  quietNow?: (now: Date) => boolean;
  /** Which news pings, as Settings has it now (src/loop/pingKinds.ts); absent means all of it. */
  pings?: () => PingChoices;
  appUrl?: string | null;
  /** Start Ellis on a pull request that can't merge without waiting for a press. */
  autoFix?: boolean;
  /** Fast-forward each registered checkout's default branch every sweep (on unless ARCADIA_PR_FLOW_PULL=0). */
  pull?: boolean;
  /** Brings every registered Project to the latest Arcadia Way by pull request (off with ARCADIA_WAY_SYNC=0). */
  waySync?: () => Promise<void>;
  /** Merge ready pull requests without the operator unless consequential (ARCADIA_PR_FLOW_AUTO_MERGE=1). */
  autoMerge?: boolean;
  /** The files a pull request changes (src/loop/github.ts githubPrFiles). */
  files?: (repo: string, number: number) => Promise<PrFile[]>;
  /** Every file on a branch now, path to content id (src/loop/github.ts githubBranchFiles). */
  branchFiles?: (repo: string, branch: string) => Promise<ReadonlyMap<string, string>>;
  /** Extra owner/name repositories to sweep beyond the registered Projects'. */
  extraRepos?: string[];
}

/** How often the app polls running workers while launching is on. */
export const WATCH_EVERY_MS = 30_000;
/** Pull request merges are checked on every Nth poll, to spare GitHub. */
export const MERGE_CHECK_EVERY = 10;

export interface ServeOptions {
  /** The loop's LoopApi, constructed by the caller on its state folder. */
  api: LoopApiLike;
  stateDir: string;
  port?: number;
  host?: string;
  /** Extra Host names the API answers to, e.g. the Mac's tailnet name. */
  allowedHosts?: string[];
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
  /**
   * Turns the Focus Board's Launch buttons on, and has this process watch
   * running workers (poll only; it never starts anything by itself).
   * The CLI passes it only when ARCADIA_BOARD_LAUNCH=1.
   */
  launch?: LaunchDeps;
  /** Poll interval while launching is on (tests shorten it). */
  watchEveryMs?: number;
  /** Refreshes the board's pull requests at start, on a timer and on demand. The CLI passes it only when ARCADIA_BOARD_REFRESH=1. */
  refresh?: RefreshDeps;
  productHealth?: { check: () => Promise<unknown>; everyMs: number };
  /** The PR flow. The CLI passes it only when ARCADIA_PR_FLOW=1. */
  prFlow?: PrFlowDeps;
  /**
   * Tidies every project's worktrees and branches when due (`arcadia tidy projects --if-due --apply`,
   * src/loop/tidySync.ts): daily, and sooner once new merges reach a checkout. Off with ARCADIA_TIDY_DAILY=0.
   */
  tidySync?: { run: () => Promise<void>; request: (repoPath: string) => void; stop?: () => void };
  /** Backs the workspace up when the daily backup is on and due (`arcadia backup workspace --if-due`). */
  workspaceBackup?: { run: () => Promise<void>; stop?: () => void; health: () => HealthCheck };
  /** The workspace asset store (<workspace>/assets), served read-only at /api/v1/assets/. */
  assetsDir?: string;
  /**
   * Shows recent pending Agent Asks as "needs you" cards, settled by Accept or Reject (agentAsks.ts).
   * true reads and settles the live workspace; the CLI passes it unless ARCADIA_OPERATOR_ASKS=0. Tests pass their own.
   */
  agentAsks?: boolean | AskCardsOptions;
}

export interface Served {
  server: Server;
  url: string;
  /** "off", or the runtime named by ARCADIA_COORDINATOR_CHAT. */
  coordinator: string;
  /** True when ARCADIA_OPERATOR_SESSION=1 turned on the shared phone-and-screen session. */
  session: boolean;
  /** The coordinator's operator verbs are on (ARCADIA_COORDINATOR_ACTIONS=1). */
  coordinatorActions: boolean;
  /** "off", "read" (sessions only) or "resume" (sessions and launching). */
  sessions: "off" | "read" | "resume";
  /** "off", or how the PR flow runs. */
  prFlow: string;
  built: boolean;
}

const SITE_LOOK_MS = 60_000;
const CHORE_FIRST_LOOK_MS = 5 * 60_000;
const CHORE_EVERY_MS = 60 * 60_000;
const WAY_FIRST_LOOK_MS = 60_000;
const WAY_EVERY_MS = 60 * 60_000;

/** The Projects whose Way updates aren't getting through, from the same report Settings shows. */
async function wayProblems(way: (() => WayStatus | Promise<WayStatus>) | undefined): Promise<{ slug: string | null; line: string }[]> {
  const status = await way?.();
  const held = status?.automatic?.problem;
  return [...(held ? [{ slug: null, line: `Arcadia Way updates are held for every project: ${held}` }] : []), ...(status?.projects ?? []).flatMap((p) => (p.updateProblem ? [{ slug: p.projectId, line: p.updateProblem }] : []))];
}

export function operatorAppEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[OPERATOR_APP_ENV] === "1";
}

export async function serveOperatorApp(opts: ServeOptions): Promise<Served> {
  const env = opts.env ?? process.env;
  if (!operatorAppEnabled(env)) throw new Error(`The operator app is off. Set ${OPERATOR_APP_ENV}=1 to serve it.`);
  const conversationsDir = join(opts.stateDir, "conversations");
  const launchApi = opts.launch ? (opts.api as unknown as Partial<LaunchApiLike>) : null;
  if (launchApi && (typeof launchApi.launchBoardStep !== "function" || typeof launchApi.pollWorkers !== "function")) {
    throw new Error("This loop can't launch board steps; update the Arcadia checkout.");
  }
  const launch = opts.launch && launchApi ? (code: string, expectedRevision?: string, requestKey?: string) =>
    launchApi.launchBoardStep!(code, { ...opts.launch!, deployApp: selfRestart ?? null }, expectedRevision, requestKey) : undefined;
  const sessions = env[TASK_SESSIONS_ENV] === "1";
  const resume =
    sessions && opts.launch && launchApi && typeof launchApi.resumeTask === "function"
      ? (slug: string, taskId: string, message: string, noteOnly?: boolean) => launchApi.resumeTask!(slug, taskId, message, opts.launch!, noteOnly)
      : undefined;
  const notes =
    resume && launchApi && typeof launchApi.taskNotes === "function" && typeof launchApi.changeTaskNote === "function"
      ? {
          list: (slug: string, taskId: string) => launchApi.taskNotes!(slug, taskId, opts.launch!),
          change: (slug: string, taskId: string, noteId: string, text: string | null) => launchApi.changeTaskNote!(slug, taskId, noteId, text, opts.launch!),
          correct: typeof launchApi.correctWorkerNote === "function"
            ? (slug: string, taskId: string, attemptId: string, noteId: string) => launchApi.correctWorkerNote!(slug, taskId, attemptId, noteId, opts.launch!)
            : undefined
        }
      : undefined;
  const start =
    opts.launch && launchApi && typeof launchApi.startConversationTask === "function"
      ? (slug: string, input: ConversationTaskInput) => launchApi.startConversationTask!(slug, input, opts.launch!)
      : undefined;
  const stop =
    opts.launch && launchApi && typeof launchApi.stopConversationTask === "function" ? (slug: string, taskId: string) => launchApi.stopConversationTask!(slug, taskId, opts.launch!) : undefined;
  const restart =
    opts.launch && launchApi && typeof launchApi.restartConversationTask === "function"
      ? (slug: string, taskId: string) => launchApi.restartConversationTask!(slug, taskId, opts.launch!)
      : undefined;
  const retry =
    opts.launch && launchApi && typeof launchApi.retryStopped === "function" ? (slug: string, taskId: string) => launchApi.retryStopped!(slug, taskId, opts.launch!) : undefined;
  const pluginApi = opts.api as unknown as Partial<PluginApiLike>;
  const startPlugin = opts.launch && typeof pluginApi.startPlugin === "function" ? pluginApi.startPlugin.bind(opts.api) : undefined;
  const plugins =
    typeof pluginApi.plugins === "function" && typeof pluginApi.changePlugin === "function"
      ? {
          list: () => pluginApi.plugins!(),
          change: (change: PluginChange) => pluginApi.changePlugin!(change),
          ...(startPlugin
            ? {
                start: async (request: PluginStartRequest) => {
                  const { task } = await startPlugin(request, opts.launch!);
                  return { project: request.project, taskId: task.id, title: task.title };
                }
              }
            : {})
        }
      : undefined;
  const pluginLines = typeof pluginApi.pluginLines === "function" ? (slug: string) => pluginApi.pluginLines!(slug) : undefined;
  const detect =
    opts.launch && launchApi && typeof launchApi.detectServices === "function" ? (slug: string) => launchApi.detectServices!(slug, opts.launch!) : undefined;
  // Start on a plan card is the operator's own press: with launching off it still approves.
  const planApi = opts.api as unknown as Partial<LaunchApiLike>;
  const startPlan = typeof planApi.startPlan === "function" ? (slug: string, planId: string) => planApi.startPlan!(slug, planId, opts.launch ?? null) : undefined;
  const refreshApi = opts.refresh ? (opts.api as unknown as Partial<RefreshApiLike>) : null;
  if (refreshApi && typeof refreshApi.refreshBoard !== "function") throw new Error("This loop can't refresh the board; update the Arcadia checkout.");
  const log = opts.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  // One refresh at a time: a press while the timer's is running shares it.
  let inFlight: Promise<unknown> | null = null;
  // The commit this app runs, once known (set below): a refresh closes deploy steps whose changes it already contains.
  let appRunning: { root: string; revision: string } | null = null;
  const runningApp = {
    contains: async (commit: string) => {
      const at = appRunning;
      if (!at || !/^[0-9a-f]{40}$/i.test(commit)) return false;
      return (await runGit(["merge-base", "--is-ancestor", commit, at.revision], at.root)).ok;
    }
  };
  const refresh =
    opts.refresh && refreshApi
      ? () => {
          inFlight ??= refreshApi.refreshBoard!(opts.refresh!.reader, runningApp, opts.refresh!.store).finally(() => {
            inFlight = null;
          });
          return inFlight;
        }
      : undefined;
  // Development services a tap may start: only those the operator's own host file configures (devServices.ts).
  const devServices =
    env[DEV_SERVICES_OFF_ENV] === "0"
      ? undefined
      : createDevServices({
          file: devServicesFile(env),
          repoOf: (slug) => {
            try {
              return opts.api.getProject(slug).repoPath;
            } catch {
              return null;
            }
          },
          logDir: join(opts.stateDir, "web", "dev-services")
        });
  // The workspace's pending Asks and the Arcadia Way report have held the app up for over a minute on a busy Mac, so they get a thread too.
  const wayApi = opts.api as unknown as Partial<Pick<LoopApi, "wayStatus" | "readContext">>;
  const wayInPlace = wayApi.wayStatus?.bind(opts.api);
  const context = wayApi.readContext?.call(opts.api);
  const hostReads = opts.agentAsks === true && context && wayInPlace
    ? createHostReads({ stateDir: context.stateDir, env: context.env, inPlace: { pendingAsks: livePendingAskReader, way: wayInPlace }, log })
    : null;
  const wayStatus = hostReads?.way ?? wayInPlace;
  const sessionReads = context ? createSessionReads({ stateDir: context.stateDir, env: context.env, log, reviewing: () => reviews?.reviewing?.() ?? [] }) : null;
  const askCards = opts.agentAsks ? createAskCards(opts.agentAsks === true ? { read: hostReads?.pendingAsks ?? livePendingAskReader, settle: liveAskSettler } : opts.agentAsks) : null;
  // The home screen's order, the board, the cards and the portfolio each take hundreds of milliseconds of reading on a long-lived loop,
  // and seconds on a busy Mac. They are read on a thread of their own, so nothing else the app serves waits for them.
  const thread = createReadThread({ api: opts.api, launch: !!launch, sessions, asks: () => askCards?.cards() ?? [], log });
  const reads = thread && { ...thread, cards: async (query: { project?: string; open?: boolean }) => [...await thread.cards(query), ...(askCards?.matching(query) ?? [])] };
  const source = createLoopSource(askCards ? askCards.api(opts.api) : opts.api, { conversationsDir, threadsFile: threadsFile(join(opts.stateDir, "operators")), launch, start, stop, restart, retry, detect, devServices, startPlan, sessions, resume, notes, refresh, refreshEveryMinutes: opts.refresh?.everyMinutes, newProjects: env[NEW_PROJECT_ENV] !== "0", preparedSteps: env[PREPARED_STEPS_ENV] === "1", visitsFile: visitsPath(join(opts.stateDir, "operators")), assetsDir: opts.assetsDir, reads: reads ?? undefined, way: hostReads?.way, allSessions: sessionReads?.read });
  askCards?.source(source);
  if (opts.api.visions && opts.api.visionLedger && opts.api.visionTrace && opts.api.recordVision) {
    Object.assign(source, createVisionSource({
      visions: opts.api.visions, visionLedger: opts.api.visionLedger,
      visionCheckpoints: opts.api.visionCheckpoints,
      visionTrace: opts.api.visionTrace.bind(opts.api), recordVision: opts.api.recordVision.bind(opts.api),
      productRecoveries: opts.api.productRecoveries?.bind(opts.api),
      tradeOffs: opts.api.tradeOffs?.bind(opts.api), changeTradeOffs: opts.api.changeTradeOffs?.bind(opts.api),
      getProject: opts.api.getProject.bind(opts.api)
    }, opts.api.visionCheckpoints ? undefined : recoverOperatorVision));
  }
  const conversationLog = new ConversationStore(conversationsDir);
  const webState = join(opts.stateDir, "web");
  // The same conditions as the router's own model (host.ts askRouterFromEnv): a host with no live coordinator has nothing to test.
  const filing = filingModel(env) ? createFilingTest({ stateDir: opts.stateDir, file: join(webState, "filing-test.json"), model: filingModel(env)! }) : undefined;
  if (filing) Object.assign(source, { filingTest: async () => filing.view(), startFilingTest: async () => filing.start() });
  // One review gate for the merge verb and the PR flow, so both see the same running reviews.
  const reviews = opts.prFlow || env.ARCADIA_COORDINATOR_ACTIONS === "1" ? reviewGateFor({ source, log: conversationLog, stateDir: webState, env }) : undefined;
  // Pictures pasted into the companion: held in memory, then kept in the workspace asset store when sent.
  const pictures = opts.assetsDir ? createPictureStore({ assetsDir: opts.assetsDir }) : undefined;
  // What Arcadia has learned: one store for Rowan's turns, its verbs and the Learned views.
  const learned = learnedFromEnv(webState, env);
  // The Library ledger: replies write it, the Library view reads it (workspace asset store, never git).
  const library = opts.assetsDir ? createOutputLedger(opts.assetsDir) : undefined;
  // Each Project's shared draft: one service for the app's views, the coordinator's draft verbs and the coding agents' CLI.
  const store = new LoopStore(opts.stateDir);
  const drafts = new ProjectDrafts(store, undefined, boardStepKnown(store.stateDir));
  // Plan approval cards on Focus; Rowan and the TLDR read the same list the card shows.
  const governedActivations = createGovernedActivations();
  // Each read checks every card file with git, so chat turns share one read for half a minute.
  let approvalsCache: { at: number; read: ReturnType<typeof governedActivations.list> } | null = null;
  const approvals = () => {
    if (!approvalsCache || Date.now() - approvalsCache.at > 30_000) approvalsCache = { at: Date.now(), read: governedActivations.list() };
    return { ...approvalsCache.read, setup: activationSetup(env.ARCADIA_OPERATOR_LOGIN) };
  };
  // Rowan runs on the coding agents the operator allows (Settings › Coding agents), the chosen one first; the next answers when
  // it is out of usage or signed out. Its model and effort on each come from Settings, read at every turn. An agent out of usage
  // is set aside in the same record workers read, until it comes back.
  const coordinator = coordinatorFromEnv({
    source, log: conversationLog, stateDir: webState, env, reviews, pictures, learned, outputs: library, drafts, approvals, pluginLines,
    rowanChoice: () => rowanChoice(store, "claude", env),
    codexChoice: () => rowanChoice(store, "codex", env),
    agentOrder: () => agentSettings(store, env).order,
    rest: {
      until: (id) => {
        const at = Date.parse(store.readAgentState().limits[id] ?? "");
        return Number.isFinite(at) ? new Date(at) : null;
      },
      set: (id, until) => store.updateAgentState((state) => { state.limits[id] = until.toISOString(); })
    }
  });
  const askRouter = askRouterFromEnv({ source, pictures, env });
  // Rowan reports each ending of work it started (only with its verbs on, and only where workers launch).
  const reporter = coordinator?.status().actions && opts.launch ? createTaskReporter({ source, chat: coordinator, file: join(webState, "task-reports.json"), log }) : undefined;
  const flowApi = opts.prFlow ? (opts.api as unknown as Partial<PrFlowApiLike>) : null;
  if (flowApi && (typeof flowApi.prFlowLedger !== "function" || typeof flowApi.launchPrFix !== "function" || typeof flowApi.prFixTried !== "function")) throw new Error("This loop has no PR flow; update the Arcadia checkout.");
  // Restart to run newly pulled code, only under the supervising `loop serve` (ARCADIA_APP_SELF_RESTART=1).
  // The operator's Update press works under the supervisor too, with or without the PR flow's pull.
  let closeForRestart: () => void = () => process.exit(RESTART_EXIT_CODE);
  let flowBusy = () => false;
  let pollingWorkers = false;
  const appRoot = fileURLToPath(new URL("../../../", import.meta.url));
  // Work that lives only in this process and would be cut off by a restart. Workers are separate processes
  // the next app adopts, and clocks (PR waits, escalation, stall checks) are kept on disk, so neither holds it.
  const waitingOn = (): string[] => {
    const out: string[] = [];
    const reviewing = reviews?.active?.() ?? 0;
    if (reviewing) out.push(reviewing === 1 ? "a review" : `${reviewing} reviews`);
    if (flowBusy()) out.push("the PR sweep");
    if (lab?.publishing()) out.push("your site publishing");
    if (sites?.active()) out.push("a project's site");
    // A poll can be executing approved host commands and recording their receipts.
    if (pollingWorkers) out.push("the worker poll");
    if (filing?.running()) out.push("the filing test");
    if ((coordinator?.turns?.() ?? 0) > 0) out.push(`${coordinatorName()}'s reply`);
    // A worker's open permission request holds nothing. Its question, its card and the operator's answer are files in the
    // shared state folder; the process that waits for the answer is the worker's own child (loop-permit-server.mjs, or the
    // guard hook), in the worker's own process group, which outlives the app. The next app's worker poll finds the same card
    // and carries the answer to the worker (tick.ts serviceAsks), so a restart answers nothing and ends no one.
    // An Accept or Reject on an Agent Ask is settling in a child process: let it finish and answer.
    const settling = askCards?.settling() ?? 0;
    if (settling) out.push(settling === 1 ? "an Agent Ask settling" : `${settling} Agent Asks settling`);
    return out;
  };
  const selfRestart =
    env[SUPERVISED_ENV] === "1"
      ? createSelfRestart({
          root: appRoot,
          busy: () => waitingOn().length > 0,
          waitingOn,
          running: await runGit(["rev-parse", "HEAD"], appRoot).then((r) => (r.ok && r.out ? r.out : null)),
          sync: async () => (await syncOutsideRelease(store, selfProject(env), () => syncDefaultBranch(appRoot))) ?? { state: "deferred" },
          exit: () => closeForRestart(),
          log
        })
      : undefined;
  // Keep the pull and its restart request together under the release lock.
  const pullProject = (repoPath: string, slug: string) => {
    if (slug !== selfProject(env) && !selfRestart?.owns(repoPath)) return syncDefaultBranch(repoPath);
    return syncOutsideRelease(store, selfProject(env), async () => {
      const result = await syncDefaultBranch(repoPath);
      if (result.state === "updated" && selfRestart) {
        try {
          await selfRestart.moved(repoPath, result.from, result.to);
        } catch (error) {
          // The pull succeeded. Keep its receipt and continue the portfolio sweep.
          log(`PR flow: ${slug} updated, but the restart check failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return result;
    });
  };
  // An installed app follows its release channel instead; arcadia-app.sh does the pull, build and start.
  const started = !selfRestart && env[CHANNEL_ENV] ? await runGit(["rev-parse", "HEAD"], appRoot) : null;
  const channelUpdate = started?.ok
    ? createChannelUpdate({ root: appRoot, channel: env[CHANNEL_ENV]!, waitingOn, running: started.out, badUpdateFile: env[BAD_UPDATE_ENV], exit: () => closeForRestart(), log })
    : undefined;
  // Only the supervised app that pulls, builds and restarts itself: the commit it started on is the code it built.
  const appRevision = selfRestart?.running ?? null;
  if (appRevision && /^[0-9a-f]{40}$/i.test(appRevision)) appRunning = { root: appRoot, revision: appRevision };
  const prFlow: PrFlow | undefined =
    opts.prFlow && flowApi && reviews
      ? createPrFlow({
          api: flowApi as PrFlowApiLike,
          list: opts.prFlow.list,
          repos: projectRepos(source, [...(opts.prFlow.extraRepos ?? []), ...(env.ARCADIA_COORDINATOR_REPOS ?? "").split(",")]),
          projectOf: projectOfRepo(source),
          reviews,
          pulls: ghPullRequests,
          launch: opts.launch,
          ping: opts.prFlow.ping,
          quietNow: opts.prFlow.quietNow,
          mergePings: opts.prFlow.pings,
          appUrl: opts.prFlow.appUrl,
          autoFix: opts.prFlow.autoFix,
          autoMerge: opts.prFlow.autoMerge,
          syncCheckouts: opts.prFlow.pull
            ? async () => {
                const out: { slug: string; result: SyncResult }[] = [];
                for (const p of (await source.portfolio()).projects) {
                  const repoPath = await source.project(p.slug).then((x) => x.repoPath, () => null);
                  if (!repoPath) continue;
                  const result = await pullProject(repoPath, p.slug);
                  if (result) out.push({ slug: p.slug, result });
                  // New merged work reached this checkout, so its worktrees may have just become retirable.
                  if (result?.state === "updated") {
                    try { opts.tidySync?.request(repoPath); } catch { /* the daily look still comes */ }
                  }
                }
                // The app's own checkout is kept current too when it restarts itself, registered or not.
                if (selfRestart && !(await Promise.all(out.map(async (o) => (await source.project(o.slug).catch(() => null))?.repoPath))).some((p) => p && selfRestart.owns(p))) {
                  const result = await pullProject(selfRestart.root, selfProject(env));
                  if (result) out.push({ slug: "arcadia-app", result });
                }
                return out;
              }
            : undefined,
          wayProblems: opts.prFlow.waySync ? () => wayProblems(wayStatus) : undefined,
          files: opts.prFlow.files,
          branchFiles: opts.prFlow.branchFiles,
          log: conversationLog,
          logFile: join(webState, "pr-flow-actions.jsonl"),
          onLog: log
        })
      : undefined;
  if (prFlow) flowBusy = () => prFlow.busy();
  const distDir = fileURLToPath(new URL("../dist/", import.meta.url));
  const session = sessionFromEnv(env, pairBaseFor(opts.allowedHosts, opts.port ?? 3031));
  // The Lab of quick experiments makes Projects, so it is off wherever making projects is (or ARCADIA_LAB=0).
  const lab = labOn(env) && env[NEW_PROJECT_ENV] !== "0" ? createLab({ source, stateDir: webState, loopStateDir: opts.stateDir, env, pictures: coordinator ? pictures : undefined, siteIris: coordinator && (env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase() === "agent-sdk" ? createAgentSdkSiteIris({ ...(env.ARCADIA_LAB_IRIS_MODEL ? { model: env.ARCADIA_LAB_IRIS_MODEL } : {}) }) : undefined }) : undefined;
  // Any Project's site: settings, Preview and Publish, the last only on the verified operator's press (publishing/projectSite.ts).
  const sites = env.ARCADIA_PROJECT_SITES === "0" ? undefined : createProjectSites({
    stateDir: opts.stateDir,
    webState,
    env,
    labDestination: lab ? () => lab.siteDestination() : undefined,
    project: (slug) => {
      const found = store.readProject(slug);
      return found ? { title: found.title, repoPath: found.repoPath ?? null, counting: found.settings.counting ?? null, usage: found.settings.usage } : null;
    },
    // The choice goes in the Project's own settings, the one list Releases → Counting and the daily report check read.
    // The loop's own settings check both (src/loop/api.ts); the app's settings type doesn't name them.
    setCounting: (slug, counting, usage) => void opts.api.updateSettings(slug, (usage ? { counting, usage } : { counting }) as unknown as Parameters<LoopApiLike["updateSettings"]>[1]),
    // A confirmed Publish refreshes the board at once, so the deploy step its change waits on can close.
    afterPublish: refresh ? async (slug) => {
      const deployed = ((await refresh()) as { deployed?: string[] } | undefined)?.deployed ?? [];
      const steps = readBoard(opts.stateDir)?.steps ?? [];
      return deployed.filter((code) => steps.some((step) => step.code === code && step.project === slug));
    } : undefined,
    // The newest version is built and waits for a look: one ping with its Site page. Held for the night, or kept in the app by the operator's choice, it says so and is asked again on a later look.
    onReady: async (site) => {
      if (opts.prFlow?.quietNow?.(new Date())) return false;
      if (!opts.prFlow?.ping) return;
      if (opts.prFlow.pings?.().questions === false) return false;
      const base = opts.prFlow.appUrl?.trim().replace(/\/+$/, "");
      await opts.prFlow.ping({ message: site.title, link: base ? `${base}/#/p/${encodeURIComponent(site.project)}/site` : null, kind: "attention", rung: 1 });
    },
    log
  });
  // The Lab's idea board and Your site reach Iris only with the Agent SDK coordinator (one no-tools turn; ARCADIA_LAB_IRIS_MODEL).
  const chat = (env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase();
  const labIdeas = lab
    ? createLabIdeas({ stateDir: webState, lab, source, pictures: coordinator ? pictures : undefined, iris: coordinator && chat === "agent-sdk" ? createAgentSdkIris({ ...(env.ARCADIA_LAB_IRIS_MODEL ? { model: env.ARCADIA_LAB_IRIS_MODEL } : {}) }) : undefined })
    : undefined;
  void labIdeas?.sweep().catch((error: unknown) => log(`The Lab idea board's start-up sweep failed: ${error instanceof Error ? error.message : String(error)}`));
  const server = createServer(operatorAppHandler({ governedActivations, authenticateActivation: (req) => authenticatedActivation(req, env.ARCADIA_OPERATOR_LOGIN), activationSetup: activationSetup(env.ARCADIA_OPERATOR_LOGIN), source, coordinator, session, distDir, allowedHosts: opts.allowedHosts, prFlow, assets: opts.assetsDir ? workspaceAssetReader(opts.assetsDir) : undefined, library, pictures: coordinator ? pictures : undefined, askRouter: coordinator ? askRouter : undefined, learned, plugins, selfSlug: selfProject(env), appUpdate: selfRestart ?? channelUpdate, lab, labIdeas, sites, drafts, speech: env.ARCADIA_APP_VOICE === "0" ? undefined : createLocalSpeech({ env }), ears: hostEarsFromEnv(env, log), backupHealth: opts.workspaceBackup?.health }));
  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 3031, host, () => resolve());
  });
  // Each merge to a project with a site gets its preview built by itself (ARCADIA_SITE_AUTO_PREVIEW=0 turns that off). Publishing stays a press.
  const stopSites = env.ARCADIA_SITE_AUTO_PREVIEW === "0" ? undefined : sites?.watch(SITE_LOOK_MS);
  server.once("close", () => stopSites?.());
  server.once("close", () => channelUpdate?.stop());
  server.once("close", () => thread?.stop());
  server.once("close", () => hostReads?.stop());
  server.once("close", () => sessionReads?.stop());
  server.once("close", watchStalls(log));
  closeForRestart = () => {
    server.close();
    // Open event streams keep close() waiting; the supervisor starts the new app either way.
    // Referenced on purpose: once the server is closed this may be the last handle, and an early exit would be code 0.
    process.exitCode = RESTART_EXIT_CODE;
    setTimeout(() => process.exit(RESTART_EXIT_CODE), 1500);
  };
  if (opts.api.observeRequestWaits) {
    const observe = async () => {
      try {
        if (thread) await thread.observeWaits();
        else opts.api.observeRequestWaits?.();
      } catch (error) {
        if (server.listening) log(`Observing request waits failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const timer = setInterval(() => void observe(), WAIT_SAMPLE_MS);
    timer.unref();
    server.once("close", () => clearInterval(timer));
    void observe();
  }
  if (opts.launch && launchApi) {
    // Watch workers and admit due schedules under the same controls as the timer (src/loop/tick.ts).
    const deps = opts.launch;
    let polls = 0;
    const timer = setInterval(() => {
      if (pollingWorkers) return;
      pollingWorkers = true;
      polls += 1;
      const withMerges = polls % MERGE_CHECK_EVERY === 1;
      void launchApi
        .pollWorkers!({ launcher: deps.launcher, provider: deps.provider, deployApp: selfRestart ?? null, mergeCheck: withMerges ? deps.mergeCheck : undefined, readFixPr: deps.readFixPr, notify: deps.notify, returnPing: deps.returnPing, notifyOn: deps.notifyOn, quietNow: deps.quietNow })
        .catch((error: unknown) => log(`Watching workers failed: ${error instanceof Error ? error.message : String(error)}`))
        .then(() => void reporter?.check()) // not awaited: a report turn never holds up watching the workers
        // After watching, which may have freed a place for another agent.
        .then(async () => {
          const code = server.listening ? await launchApi.startAgentSteps?.({ ...deps, deployApp: null }) : null;
          if (code) log(`Started ${code} by itself.`);
        })
        .catch((error: unknown) => log(`Starting an agent's step failed: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          pollingWorkers = false;
        });
    }, opts.watchEveryMs ?? WATCH_EVERY_MS);
    timer.unref();
    server.once("close", () => clearInterval(timer));
  }
  // The messaging front door: Rowan in a private Telegram chat, voice memos transcribed on the host (messaging.ts). Off by default.
  const front = frontDoorFromEnv({ env, source, coordinator, file: join(webState, "messaging.json"), log });
  if ("door" in front) {
    const polling = front.door.start();
    server.once("close", () => polling.stop());
    log("Telegram front door: on.");
  } else if (env.ARCADIA_TELEGRAM === "1") {
    log(`Telegram front door: off (${front.off}).`);
  }
  if (refresh) {
    const releases = opts.refresh!.releases;
    const quietly = () => {
      void refresh().catch((error: unknown) => log(`Refreshing the board failed: ${error instanceof Error ? error.message : String(error)}`));
      void releases?.().catch((error: unknown) => log(`Reading releases failed: ${error instanceof Error ? error.message : String(error)}`));
    };
    quietly();
    const timer = setInterval(quietly, Math.max(2, opts.refresh!.everyMinutes) * 60_000);
    timer.unref();
    server.once("close", () => clearInterval(timer));
  }
  if (opts.productHealth) {
    const { check, everyMs } = opts.productHealth;
    let checking = false;
    const sample = () => {
      if (checking) return;
      checking = true;
      void check().catch((error: unknown) => log(`Checking live products failed: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => { checking = false; });
    };
    sample();
    const timer = setInterval(sample, everyMs);
    timer.unref();
    server.once("close", () => clearInterval(timer));
  }
  if (prFlow) {
    const quietly = () => void prFlow.sweep().catch((error: unknown) => log(`The PR flow's sweep failed: ${error instanceof Error ? error.message : String(error)}`));
    quietly();
    const timer = setInterval(quietly, Math.max(2, opts.prFlow!.everyMinutes) * 60_000);
    timer.unref();
    server.once("close", () => clearInterval(timer));
  }
  if (prFlow && opts.prFlow!.waySync) {
    // Keep every Project on the latest Arcadia Way. A first look soon after start (an app that just updated
    // carries a newer Way), then hourly; src/loop/waySync.ts decides which Projects are due.
    let running = false;
    const look = () => {
      if (running) return;
      running = true;
      void opts.prFlow!.waySync!()
        .catch((error: unknown) => log(`Arcadia Way updates failed: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          running = false;
        });
    };
    const first = setTimeout(look, WAY_FIRST_LOOK_MS);
    const timer = setInterval(look, WAY_EVERY_MS);
    first.unref();
    timer.unref();
    server.once("close", () => {
      clearTimeout(first);
      clearInterval(timer);
    });
  }
  /** Run a chore in its own process: a first look a few minutes after start, then hourly, one at a time. The chore decides whether anything is due. */
  const hourly = (chore: { run: () => Promise<void>; stop?: () => void }, failed: string) => {
    let running = false;
    const look = () => {
      if (running) return;
      running = true;
      void chore.run()
        .catch((error: unknown) => log(`${failed}: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          running = false;
        });
    };
    const first = setTimeout(look, CHORE_FIRST_LOOK_MS);
    const timer = setInterval(look, CHORE_EVERY_MS);
    first.unref();
    timer.unref();
    server.once("close", () => {
      clearTimeout(first);
      clearInterval(timer);
      chore.stop?.();
    });
  };
  // Every project's worktrees and branches; src/loop/tidySync.ts decides which projects are due (daily, sooner after new merges).
  if (opts.tidySync) hourly(opts.tidySync, "Tidying projects failed");
  if (opts.workspaceBackup) hourly(opts.workspaceBackup, "Backing up the workspace failed");
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port ?? 3031;
  return {
    server,
    url: `http://${host}:${port}/`,
    coordinator: coordinator ? (env.ARCADIA_COORDINATOR_CHAT ?? "").trim().toLowerCase() : "off",
    session: !!session,
    coordinatorActions: !!coordinator?.status().actions,
    sessions: !sessions ? "off" : resume ? "resume" : "read",
    prFlow: !prFlow ? "off" : `every ${Math.max(2, opts.prFlow!.everyMinutes)} minutes${opts.prFlow!.ping ? ", pings on" : ""}${opts.prFlow!.autoFix && opts.launch ? ", fixes start on their own" : ""}${opts.prFlow!.autoMerge ? ", Arcadia merges all but consequential ones" : ""}${opts.prFlow!.pull ? ", keeps local default branches current" : ""}${opts.prFlow!.waySync ? ", sends Arcadia Way updates" : ""}`,
    built: existsSync(join(distDir, "index.html"))
  };
}
