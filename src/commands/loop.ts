/**
 * `arcadia loop …`: the simplified production loop's CLI. Thin: every verb
 * calls LoopApi. The loop does nothing unless ARCADIA_LOOP=1 and
 * `arcadia loop enable` have both been set; `arcadia loop off` stops starts.
 */
import path from "node:path";
import { execFile } from "node:child_process";
import { requestTidy } from "../loop/tidySync.js";
import { claimServeLock, describeServeHolder } from "../loop/serveLock.js";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { InvalidArgumentError, Option, type Command } from "commander";
import { LoopApi } from "../loop/api.js";
import { dryRunLoop, type SimulatedOutcome } from "../loop/dryRun.js";
import { isPersona, taskSize } from "../loop/model.js";
import { parsePlanWakeArg, planWakeWords } from "../loop/planBurner.js";
import { SESSION_AGENTS, type DirectSessionsView } from "../loop/directSessions.js";
import { weekOfUse, weekOfUseLines } from "../loop/weekOfUse.js";
import type { VisionScope, VisionView } from "../loop/visions.js";
import { ledgerSurface, type LedgerInput } from "../loop/visionTrace.js";
import { ARCADIA_VISION_SOURCES, recoverVision, type VisionRecovery } from "../ask/visionRecovery.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { withReadOnlyDatabase } from "../db/connection.js";
import { SIZE_POINTS, VELOCITY_TIME_ZONE, type PortfolioVelocity, type VelocityDelivery } from "../loop/velocity.js";
import { appStoreLookup, channelOf, publicSiteReader, siteWatch, type ReleaseWatch } from "../loop/releases.js";
import { PRODUCT_HEALTH_INTERVAL_MS } from "../loop/productHealth.js";
import { zonedInstant } from "../loop/planBurner.js";
import { hostFixItChecks } from "../loop/fixIt.js";
import { appStoreReader } from "../loop/appStore.js";
import { ghJson, githubBranchFiles, githubFixPr, githubMergeCheck, githubOpenPrs, githubPrFiles, githubPrReader } from "../loop/github.js";
import { digestBackends, loopDigestNotifier, loopReturnPinger, prFlowPinger } from "../loop/notify.js";
import { pingChoices, type PingChoices } from "../loop/pingKinds.js";
import { quietNow } from "../loop/quietNights.js";
import { anyPushOn, assertHttpUrl, assertNtfyTopic, DEFAULT_NTFY_SERVER, guardedBackends, newNtfyTopic, ntfySubscribeUrl, pushBackendsReporting, pushSecrets, saveSecrets, secretsFilePath, sendToAll, withPushSecrets } from "../loop/push.js";
import type { LoopConfig } from "../loop/store.js";
import type { FlowPing } from "../loop/prFlow.js";
import { OPERATOR_PING_CHANNEL_PATTERN } from "../ping/operatorPing.js";
import { runLoopTimer, summarizeTick, watchCode } from "../loop/timer.js";
import { notifyProductOutages, TIMER_LOCK_WAIT_MS, type TickDeps } from "../loop/tick.js";
import { AgentRouter } from "../loop/agents.js";
import { HARNESSES, resolveHarness, UNGUARDED_WORKER_ENV, WORKER_HARNESS_ENV } from "../loop/harness/index.js";
import { CliWorkerLauncher } from "../loop/workers.js";
import type { PluginView } from "../loop/pluginShape.js";
import type { PlanStatus } from "../loop/types.js";
import { getWorkspacePaths } from "../workspace/paths.js";
import { resolveWorkspace } from "../workspace/resolve.js";
import { backupHealth, backupStopped, readBackupState, readWorkspaceBackupConfig, recordFailure, writeBackupState, type BackupHealth } from "../backup/workspaceBackup.js";
import { assetsRoot } from "../assets/workspaceAssets.js";

export const LOOP_STATE_ENV = "ARCADIA_LOOP_STATE";
/** Lets the operator app's Launch buttons start workers. Off unless set to 1. */
export const BOARD_LAUNCH_ENV = "ARCADIA_BOARD_LAUNCH";
/** Lets the operator app refresh the Focus Board's pull requests from GitHub, on a timer and on demand. Off unless set to 1. */
export const BOARD_REFRESH_ENV = "ARCADIA_BOARD_REFRESH";
/** Minutes between the app's board refreshes (default 15, at least 2). */
export const BOARD_REFRESH_MINUTES_ENV = "ARCADIA_BOARD_REFRESH_MINUTES";

/** Has the operator app send the card digest (phone push, Discord) for workers it watches. Off unless set to 1 (needs launching on). */
export const APP_NOTIFY_ENV = "ARCADIA_APP_NOTIFY";

/** Turns on the PR flow in the operator app: a sweep of every open pull request, the merge button. Off unless set to 1. */
export const PR_FLOW_ENV = "ARCADIA_PR_FLOW";
/** Adds escalating Discord pings when pull requests wait on the operator. Off unless set to 1 (needs PR flow on). */
export const PR_FLOW_PINGS_ENV = "ARCADIA_PR_FLOW_PINGS";
/** Starts Ellis on a pull request that can't merge without waiting for a press. Off unless set to 1 (needs launching on). */
export const PR_FLOW_AUTO_FIX_ENV = "ARCADIA_PR_FLOW_AUTO_FIX";

/** The exit code the app (apps/web/server/selfRestart.ts RESTART_EXIT_CODE) and the loop timer use to ask for a restart. */
const APP_RESTART_EXIT_CODE = 75;

/** Set on the timer `loop run` supervises; without it the timer never exits to restart. */
const TIMER_SUPERVISED_ENV = "ARCADIA_LOOP_RUN_SUPERVISED";

/** Set on the supervised app: its supervisor's pid, so an app whose supervisor died never lingers. */
const SERVE_SUPERVISOR_PID_ENV = "ARCADIA_SERVE_SUPERVISOR_PID";

/** Exit code of a start refused because the app already runs for this loop state (EX_TEMPFAIL's neighbour, EX_CANTCREAT). */
const SERVE_ALREADY_RUNNING_EXIT_CODE = 73;

export interface SuperviseOptions {
  /**
   * Start the child again after it crashes or is killed, waiting longer after
   * each quick failure (2 s doubling to 60 s). Without it the supervisor exits
   * with the child's code, as the loop timer wants.
   */
  restartOnCrash?: boolean;
  /** Told each child's pid as it starts (null once it has exited). */
  onChild?: (pid: number | null) => void;
}

/** How long to wait before starting a crashed child again: quick failures back off, a long run starts fresh. */
export function crashBackoffMs(failures: number, ranMs: number): number {
  if (ranMs >= 10 * 60_000) return 2_000;
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, failures - 1));
}

/** Runs this same command as a child marked with `marker`, in the same environment, starting it again each time it asks to. */
async function superviseSelf(marker: string, what: string, options: SuperviseOptions = {}): Promise<never> {
  const { spawn } = await import("node:child_process");
  let current: { kill(signal: NodeJS.Signals): boolean } | null = null;
  let stopping = false;
  // Ctrl-C reaches the child too (same process group); the supervisor waits for it and exits with its code.
  process.on("SIGINT", () => { stopping = true; });
  // A SIGTERM or SIGHUP aimed at the supervisor alone is passed on, so the child never outlives it.
  for (const signal of ["SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      stopping = true;
      void current?.kill("SIGTERM");
    });
  }
  let failures = 0;
  for (;;) {
    const startedAt = Date.now();
    const code = await new Promise<number>((resolve) => {
      const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
        stdio: "inherit",
        env: { ...process.env, [marker]: "1", [SERVE_SUPERVISOR_PID_ENV]: String(process.pid) }
      });
      current = child;
      if (child.pid) options.onChild?.(child.pid);
      child.on("exit", (exitCode, signal) => resolve(exitCode ?? (signal ? 128 : 1)));
      child.on("error", () => resolve(1));
    });
    current = null;
    options.onChild?.(null);
    if (stopping) process.exit(code);
    if (code === APP_RESTART_EXIT_CODE) {
      failures = 0;
      process.stdout.write(`${new Date().toISOString()} Starting ${what} again on the newly pulled code.\n`);
      continue;
    }
    if (!options.restartOnCrash || code === 0 || code === SERVE_ALREADY_RUNNING_EXIT_CODE) process.exit(code);
    const ran = Date.now() - startedAt;
    failures = ran >= 10 * 60_000 ? 1 : failures + 1;
    const wait = crashBackoffMs(failures, ran);
    process.stdout.write(`${new Date().toISOString()} ${what} stopped unexpectedly (exit ${code}); starting it again in ${Math.round(wait / 1000)} s.\n`);
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (stopping) process.exit(code);
  }
}

/** The supervised app leaves as soon as its supervisor is gone, so no orphan keeps the port or the board. */
function exitWhenSupervisorGone(onGone: () => void, env: NodeJS.ProcessEnv = process.env): void {
  const supervisor = Number(env[SERVE_SUPERVISOR_PID_ENV]);
  if (!Number.isInteger(supervisor) || supervisor <= 0) return;
  const timer = setInterval(() => {
    if (process.ppid === supervisor) return;
    clearInterval(timer);
    process.stderr.write(`${new Date().toISOString()} The operator app's supervisor (pid ${supervisor}) is gone; stopping this app so it never runs orphaned.\n`);
    onGone();
  }, 5_000);
  timer.unref();
}
/** Arcadia merges ready pull requests itself, all but consequential ones (operator, 2026-12-11). */
export const PR_FLOW_AUTO_MERGE_ENV = "ARCADIA_PR_FLOW_AUTO_MERGE";

/** Minutes between PR flow sweeps (ARCADIA_PR_FLOW_MINUTES, default 10, at least 2). */
export function prFlowMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.ARCADIA_PR_FLOW_MINUTES);
  return Number.isFinite(raw) && raw > 0 ? Math.max(2, Math.round(raw)) : 10;
}

/**
 * The PR flow's ping sender, or undefined (pings off). Backends are resolved
 * at each ping, so `loop notify` takes effect without a restart. Push
 * backends switched on in config.json always get the pings. Discord gets them
 * too, as before (the bot's outbox in the resolved workspace), unless
 * ARCADIA_PR_FLOW_DISCORD=0 turns that off (the pilot installer sets it for
 * hosts with no Discord bot). With no push backend on, Discord always gets them.
 */
function prFlowPing(loopApi: LoopApi, env: NodeJS.ProcessEnv = process.env): ((ping: FlowPing) => Promise<void>) | undefined {
  if (env[PR_FLOW_PINGS_ENV] !== "1") return undefined;
  const discordOff = env.ARCADIA_PR_FLOW_DISCORD === "0";
  return async (ping) => {
    const config = loopApi.store.readConfig();
    const push = guardedBackends(pushBackendsReporting(config.push, (problem) => process.stderr.write(`PR flow pings: phone push left out: ${problem}\n`)), loopApi.store.stateDir);
    const prFlowChannel = (env.ARCADIA_PR_FLOW_CHANNEL ?? "").trim().toLowerCase();
    const wantsDiscord = !discordOff || !anyPushOn(config.push);
    const backends = [...push];
    if (wantsDiscord) {
      // A workspace that won't resolve costs only the Discord ping, never the phone push.
      const workspace = discordWorkspace(env);
      if (workspace) {
        const channel = prFlowChannel || config.discord.channel || null;
        backends.push({ name: "discord", send: (message) => Promise.resolve(prFlowPinger(workspace, channel)({ ...message, kind: "attention" })) });
      }
    }
    if (!backends.length) throw new Error("PR flow pings are on but nothing is set up to send them (no workspace for Discord, no phone push).");
    await sendToAll(backends, ping);
  };
}

export function boardRefreshMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env[BOARD_REFRESH_MINUTES_ENV]);
  return Number.isFinite(raw) && raw > 0 ? Math.max(2, Math.round(raw)) : 15;
}

/** What `loop notify` shows: never a token. */
function notifyView(config: LoopConfig) {
  return {
    discord: { enabled: config.discord.enabled, channel: config.discord.channel ?? null },
    ntfy: { enabled: config.push.ntfy.enabled, server: config.push.ntfy.server, topic: config.push.ntfy.topic, token: ntfyTokenSet(config) ? "(set)" : null },
    ntfySubscribe: config.push.ntfy.enabled ? ntfySubscribeUrl(config.push.ntfy) : null,
    pushover: { enabled: config.push.pushover.enabled },
    quietNights: config.quietNights !== false,
    appUrl: config.appUrl
  };
}

/** Whether an ntfy token is in the environment, the secrets file, or an older config.json. */
function ntfyTokenSet(config: LoopConfig): boolean {
  try {
    return Boolean(withPushSecrets(config.push, pushSecrets()).ntfy.token);
  } catch {
    return Boolean(config.push.ntfy.token);
  }
}

/** "on", or why Pushover can't send: keys missing, or a secrets file others can read. */
function pushoverKeysState(config: LoopConfig): string {
  try {
    const keys = withPushSecrets(config.push, pushSecrets()).pushover;
    return keys.user && keys.token ? "on" : `on, but its keys are missing from the environment and ${secretsFilePath()}`;
  } catch (error) {
    return `on, but ${(error as Error).message}`;
  }
}

/** <workspace>/assets for the app to serve, or undefined when no workspace resolves. */
function workspaceAssetsDir(): string | undefined {
  try {
    const workspace = resolveWorkspace({ env: process.env }).workspacePath;
    return workspace ? assetsRoot(workspace) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The worker launcher for a command: the harness asked for with --harness;
 * else each worker's coding agent by the operator's setting (agents.ts), which
 * starts out as ARCADIA_WORKER_HARNESS or Claude Code; or a custom --worker shell
 * command, which has none of Arcadia's worker guard and so runs only with
 * ARCADIA_ALLOW_UNGUARDED_WORKER=1.
 */
function workerLauncher(loopApi: LoopApi, options: { worker?: string; harness?: string; provider?: string } = {}): CliWorkerLauncher {
  const runsDir = path.join(loopApi.store.stateDir, "runs");
  if (options.worker) {
    if (process.env[UNGUARDED_WORKER_ENV] !== "1") {
      throw new Error(`--worker runs a custom command without Arcadia's worker guard (deploys and publishes always ask, no merges or force pushes). Use --harness ${DIRECT_HARNESSES} instead, or set ${UNGUARDED_WORKER_ENV}=1 to run it unguarded.`);
    }
    return new CliWorkerLauncher({ runsDir, command: ["sh", "-c", options.worker] });
  }
  // A harness or provider named on the command line is the whole answer; otherwise the setting decides, worker by worker.
  const agents = options.harness || options.provider ? undefined : new AgentRouter(loopApi.store);
  const harness = resolveHarness(options.harness);
  if (!agents && harness.requiresOptIn) throw new Error(settingsOnly(harness.label));
  return new CliWorkerLauncher({ runsDir, harness, agents, plugins: loopApi.pluginHost });
}

const DIRECT_HARNESSES = HARNESSES.filter((harness) => !harness.requiresOptIn).map((harness) => harness.id).join(" or ");
const HARNESS_HELP = `Override the app's Coding agents setting with ${DIRECT_HARNESSES} (default fallback: $${WORKER_HARNESS_ENV}, else claude)`;

function settingsOnly(label: string): string {
  return `Turn on ${label} in Settings → Coding agents and start workers through that setting.`;
}

function directHarnessId(value: string): string {
  const harness = HARNESSES.find(({ id }) => id === value.trim().toLowerCase());
  if (!harness) throw new InvalidArgumentError(`Unknown worker harness "${value}". Choose ${DIRECT_HARNESSES}.`);
  if (harness.requiresOptIn) throw new InvalidArgumentError(settingsOnly(harness.label));
  return harness.id;
}
const PROVIDER_HELP = "Provider the spend guard checks (default: the harness's own)";
const WORKER_HELP = `Custom worker shell command, run without Arcadia's worker guard (needs ${UNGUARDED_WORKER_ENV}=1); the brief arrives on stdin`;

export function resolveLoopStateDir(explicit: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  if (explicit) return path.resolve(explicit);
  if (env[LOOP_STATE_ENV]) return path.resolve(env[LOOP_STATE_ENV]);
  const workspace = resolveWorkspace({ env }).workspacePath;
  if (!workspace) throw new Error(`No workspace resolved: pass --state <dir> or set ${LOOP_STATE_ENV}.`);
  return path.join(workspace, "loop");
}

type Opts = { state?: string; json?: boolean };

/** The week of use starts when the route proof passed: given as a time, or read from the passing replay's report. */
function proofPassedAt(options: { proofPassed?: string; proof?: string }): Date {
  if (!!options.proofPassed === !!options.proof) throw new Error("Give one of --proof-passed <time> or --proof <replay.json>.");
  if (options.proofPassed) {
    const at = new Date(options.proofPassed);
    if (Number.isNaN(at.getTime())) throw new Error("--proof-passed must be a time, e.g. 2027-01-02T18:00:00Z.");
    return at;
  }
  let replay: { passes?: unknown; date?: unknown };
  try {
    replay = JSON.parse(readFileSync(options.proof!, "utf8")) as typeof replay;
  } catch {
    throw new Error("The route replay's report can't be read.");
  }
  if (replay.passes !== true) throw new Error("That route replay didn't pass, so the week hasn't started.");
  if (typeof replay.date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(replay.date)) throw new Error("The route replay's report has no date.");
  return new Date(`${replay.date}T00:00:00Z`);
}

function api(options: Opts): LoopApi {
  return new LoopApi(resolveLoopStateDir(options.state));
}

function print(options: Opts, value: unknown, text: () => string[]): void {
  const lines = options.json ? [JSON.stringify(value, null, 2)] : text();
  process.stdout.write(`${lines.join("\n")}\n`);
}

function run(action: () => void | Promise<void>): () => Promise<void> {
  return async () => {
    try {
      await action();
    } catch (error) {
      process.stderr.write(`${(error as Error).message}\n`);
      process.exitCode = 1;
    }
  };
}

export function registerLoopCommands(program: Command): void {
  const loop = program.command("loop").description("The simplified production loop (off by default; needs ARCADIA_LOOP=1 and `loop enable`)");
  const common = (command: Command) => command.option("--state <dir>", `Loop state folder (default: $${LOOP_STATE_ENV} or <workspace>/loop)`).option("--json", "Print JSON");

  common(loop.command("status").description("Show the switches and each project's queue")).action((options: Opts) => run(() => {
    const status = api(options).status();
    print(options, status, () => [
      `Loop: ${status.gate.state}${"reason" in status.gate ? ` (${status.gate.reason})` : ""}; ${status.openCards} card(s) waiting for you`,
      ...status.projects.map((p) => `  ${p.slug}: ${p.counts.ready} ready, ${p.counts.running} running, ${p.counts["needs-you"]} need you, ${p.counts.done} done` +
        `${p.next ? `; next "${p.next.title}" (${p.next.persona})` : ""}${p.blockedBy ? `; waiting: ${p.blockedBy}` : ""}`)
    ]);
  })());

  common(loop.command("import <slug> <planFile>").description("Import a governed plan (docs/plans/<slug>.md) as a draft loop plan, or refresh one").option("--module <module>"))
    .action((slug: string, planFile: string, options: Opts & { module?: string }) => run(() => {
      const report = api(options).importGovernedPlan(slug, planFile, { module: options.module });
      print(options, report, () => [
        `${report.created ? "Imported" : "Refreshed"} "${report.plan.title}" as plan ${report.plan.id} (${report.plan.status}): ${report.added.length} added, ${report.updated.length} updated.`,
        ...report.skipped.map((item) => `  left out ${item.id}: ${item.reason}`),
        ...(report.returnedToDraft ? ["The plan changed, so it went back to draft. Nothing new runs until you approve it again."] : []),
        ...(report.plan.status === "approved" ? [] : [`Approve it to queue it: arcadia loop plan ${slug} ${report.plan.id} approved`])
      ]);
    })());

  common(loop.command("register <slug> <repoPath>").description("Register a project for the loop").option("--title <title>"))
    .action((slug: string, repoPath: string, options: Opts & { title?: string }) => run(() => {
      const project = api(options).registerProject({ slug, title: options.title ?? slug, repoPath: path.resolve(repoPath) });
      print(options, project, () => [`Registered ${project.slug} at ${project.repoPath}. Memory index: ${project.memoryIndex}.`]);
    })());

  common(loop.command("review-skill <slug> [skill]").description('Show or set the code review every PR must pass before the coordinator merges it: "auto" (the agent\'s code-review skill, else arcadia-code-review), a skill name, or a repo-relative .md procedure'))
    .action((slug: string, skill: string | undefined, options: Opts) => run(() => {
      const loopApi = api(options);
      const settings = skill === undefined ? loopApi.getProject(slug).settings : loopApi.updateSettings(slug, { reviewSkill: skill });
      const value = settings.reviewSkill ?? "auto";
      print(options, { slug, reviewSkill: value }, () => [`${slug}: PRs pass the "${value}" review before the coordinator merges them.`]);
    })());

  registerReleaseCommands(loop, common);

  common(loop.command("add <slug> <line...>").description('Add a task in one line: "[module/][plan:] Title -- criterion; criterion @persona"'))
    .action((slug: string, words: string[], options: Opts) => run(() => {
      const result = api(options).addQuickTask(slug, words.join(" "));
      print(options, result, () => [
        `Added "${result.task.title}" to plan "${result.plan.title}" (${result.plan.status}) for ${result.task.persona}.`,
        ...(result.plan.status === "approved" ? [] : [`Approve the plan to queue it: arcadia loop plan ${slug} ${result.plan.id} approved`])
      ]);
    })());

  common(loop.command("propose <slug> <title>").description("Capture an idea as a proposal").option("--body <text>").option("--module <module>"))
    .action((slug: string, title: string, options: Opts & { body?: string; module?: string }) => run(() => {
      const proposal = api(options).addProposal(slug, { title, body: options.body, module: options.module });
      print(options, proposal, () => [`Proposal ${proposal.id}: ${proposal.title}`]);
    })());

  common(loop.command("promote <slug> <proposalId>").description("Promote a proposal to a draft plan").option("--outcome <text>"))
    .action((slug: string, proposalId: string, options: Opts & { outcome?: string }) => run(() => {
      const plan = api(options).promoteProposal(slug, proposalId, { outcome: options.outcome });
      print(options, plan, () => [`Draft plan ${plan.id}: ${plan.title}`]);
    })());

  registerDraftCommands(loop, common);
  registerVisionCommands(loop, common);

  common(loop.command("plan <slug> <planId> <status>").description("Set a plan's status: draft, approved, paused or done"))
    .action((slug: string, planId: string, status: string, options: Opts) => run(() => {
      if (!["draft", "approved", "paused", "done"].includes(status)) throw new Error(`Unknown plan status ${status}.`);
      const plan = api(options).setPlanStatus(slug, planId, status as PlanStatus);
      print(options, plan, () => [`Plan ${plan.id} is ${plan.status}.`]);
    })());

  common(loop.command("module <slug> <planId> <module>").description("Set the part of the project a plan works on (none to clear); plans on different parts run side by side"))
    .action((slug: string, planId: string, module: string, options: Opts) => run(() => {
      const plan = api(options).setPlanModule(slug, planId, module === "none" ? null : module);
      print(options, plan, () => [`Plan ${plan.id} works on ${plan.moduleId ?? "no single part (it waits for other running plans)"}.`]);
    })());

  common(loop.command("park <slug> <planId> <wake>").description("Put a draft, queued or paused plan on the back burner until it comes back by itself: date:<2026-12-20 | 2026-12-20T09:30 (the project's zone) | ISO time>, after:<planId>, room or someday. It starts nothing and leaves the queue and Focus until then; its return pings once")
    .option("--why <text>", "One line on why"))
    .action((slug: string, planId: string, wake: string, options: Opts & { why?: string }) => run(() => {
      const loopApi = api(options);
      const plan = loopApi.parkPlan(slug, planId, { wake: parsePlanWakeArg(wake), why: options.why });
      const project = loopApi.store.requireProject(slug);
      print(options, plan, () => [`"${plan.title}" is on the back burner (${plan.status}); it comes back ${plan.parked!.wake.kind === "date" ? "at " : ""}${planWakeWords(project, plan.parked!)}.`]);
    })());

  common(loop.command("save-plan <slug> <plan>").description("Save a plan from any chat and place it, in one write: plan is JSON (inline, a file, or - for stdin) {title, outcome, acceptance, steps: [{title, acceptance, owner?: agent|operator, instructions? (operator), persona?, size?}], inOrder?, module?, leavesOut?: [what they asked for that this plan doesn't deliver]}. A title that exists updates that draft or is refused. Queueing needs --words; without them it is saved as a draft")
    .addOption(new Option("--to <where>", "Where it goes").choices(["draft", "queued", "first", "back-burner"]).makeOptionMandatory())
    .option("--wake <wake>", "The back burner's way back: date:<2026-12-20 | 2026-12-20T09:30 (the project's zone) | ISO time>, after:<planId>, room or someday")
    .addOption(new Option("--comes-back-as <status>", "What a back-burner plan comes back as (queued needs --words)").choices(["draft", "queued"]))
    .option("--why <text>", "One line on why it's on the back burner")
    .option("--words <quote>", "The operator's own words asking for it, quoted as said; needed to queue it"))
    .action((slug: string, planArg: string, options: Opts & { to: string; wake?: string; comesBackAs?: string; why?: string; words?: string }) => run(() => {
      const text = planArg === "-" ? readFileSync(0, "utf8") : planArg.trim().startsWith("{") ? planArg : readFileSync(path.resolve(planArg), "utf8");
      let plan: unknown;
      try {
        plan = JSON.parse(text);
      } catch (error) {
        throw new Error(`Nothing was saved. The plan isn't valid JSON: ${(error as Error).message}`, { cause: error });
      }
      const place = { to: options.to, ...(options.wake !== undefined ? { wake: parsePlanWakeArg(options.wake) } : {}), ...(options.comesBackAs ? { comesBackAs: options.comesBackAs } : {}), ...(options.why ? { why: options.why } : {}) };
      const saved = api(options).savePlan(slug, { plan, place, operatorWords: options.words ?? null });
      print(options, saved, () => saved.reply);
    })());

  common(loop.command("unpark <slug> <planId>").description("Bring a plan back from the back burner now, in the state it was parked in"))
    .action((slug: string, planId: string, options: Opts) => run(() => {
      const plan = api(options).bringBackPlan(slug, planId);
      print(options, plan, () => [`"${plan.title}" is back (${plan.status}).`]);
    })());

  common(loop.command("task <slug> <planId> <title>").description("Add a task with criteria to a plan")
    .requiredOption("--accept <criterion...>", "Acceptance criteria").option("--persona <persona>").option("--after <taskId...>")
    .option("--size <size>", "T-shirt size: XS, S, M, L or XL")
    .option("--operator", "Your own step: no worker starts for it; it shows on the Focus Board when its turn comes")
    .option("--do <instruction...>", "Your step's instructions, in order (with --operator)")
    .option("--instructions <json>", "Your step's instructions as JSON: [{text, command?, link?, minutes?, check?, undo?}] (with --operator)"))
    .action((slug: string, planId: string, title: string, options: Opts & { accept: string[]; persona?: string; after?: string[]; size?: string; operator?: boolean; do?: string[]; instructions?: string }) => run(() => {
      if (options.persona && !isPersona(options.persona)) throw new Error(`Unknown persona ${options.persona}.`);
      if (!options.operator && (options.do || options.instructions)) throw new Error("--do and --instructions are for your own steps; add --operator.");
      const instructions = options.instructions ? (JSON.parse(options.instructions) as unknown) : options.do;
      const task = api(options).addTask(slug, { planId, title, acceptance: options.accept, persona: options.persona as never, dependsOn: options.after, size: taskSize(options.size), ...(options.operator ? { owner: "operator" as const, instructions } : {}) });
      print(options, task, () => [`Task ${task.id}: ${task.title}${task.size ? ` (${task.size})` : ""}${task.owner === "operator" ? " (your step)" : ""}`]);
    })());

  common(loop.command("step-done <slug> <taskId>").description("Mark your own plan step done (or not done with --undo); the agents' steps after it then start"))
    .option("--undo", "Take it back to not done")
    .action((slug: string, taskId: string, options: Opts & { undo?: boolean }) => run(() => {
      const task = api(options).markOperatorStep(slug, taskId, !options.undo);
      print(options, task, () => [`Your step "${task.title}" is ${task.status === "done" ? "done" : "not done"}.`]);
    })());

  common(loop.command("request <slug> <taskId>").description("Print the operator's whole request for a task, before its brief's clip; a worker reads only its own project's"))
    .action((slug: string, taskId: string, options: Opts) => run(() => {
      const text = api(options).originalRequest(slug, taskId, process.env);
      print(options, { project: slug, task: taskId, request: text }, () => [text]);
    })());

  common(loop.command("size <slug> <taskId> <size>").description("Set a task's T-shirt size (XS 1, S 2, M 3, L 5, XL 8 points), or none to clear it"))
    .action((slug: string, taskId: string, size: string, options: Opts) => run(() => {
      const task = api(options).setTaskSize(slug, taskId, size);
      print(options, task, () => [`Task ${task.id} is ${task.size ? `${task.size} (${SIZE_POINTS[task.size]} points)` : "unsized"}.`]);
    })());

  common(loop.command("velocity [slug]").description("Planned and merged points per day for the last 7 days (Pacific), this week against last; one Project, or the portfolio")
    .option("--time-zone <zone>", "IANA time zone for day boundaries", VELOCITY_TIME_ZONE))
    .action((slug: string | undefined, options: Opts & { timeZone: string }) => run(() => {
      const view = slug ? api(options).projectVelocity(slug, { timeZone: options.timeZone }) : api(options).portfolioVelocity({ timeZone: options.timeZone });
      const signed = (n: number) => (n > 0 ? `up ${n}` : n < 0 ? `down ${-n}` : "level");
      print(options, view, () => [
        `${view.title}: merged ${view.thisWeek.merged} points in the last 7 days (${signed(view.change.merged)} from ${view.lastWeek.merged}); planned ${view.thisWeek.planned} (${signed(view.change.planned)} from ${view.lastWeek.planned}).`,
        ...view.days.map((day) => `  ${day.day}${day.day === view.today ? " (today)" : ""}: planned ${day.planned}, merged ${day.merged}`),
        ...(view.unsizedTasks.length > 0 ? [`${view.unsizedTasks.length} unsized task(s) not counted: ${view.unsizedTasks.map((task) => `${task.project}/${task.taskId}`).join(", ")}`] : []),
        ...deliveryLines(view.delivery),
        ...("projects" in view ? (view as PortfolioVelocity).projects.map((p) => `  ${p.project}: merged ${p.thisWeek.merged} (${signed(p.change.merged)}), planned ${p.thisWeek.planned}, unsized ${p.thisWeek.unsized}`) : [])
      ]);
    })());

  /** Velocity's delivery block in words; an unavailable measurement says so instead of printing a zero. */
  function deliveryLines(d: VelocityDelivery): string[] {
    const hours = (ms: number) => `${(ms / 3_600_000).toFixed(1)} h`;
    const queue = (n: number, unit: string) => (n > 0 ? `grew ${n} ${unit}` : n < 0 ? `shrank ${-n} ${unit}` : `held steady in ${unit}`);
    return [
      `Delivery, last 7 days: ${d.completed.length} completed; queue ${queue(d.queueChange.tasks, "tasks")}, ${queue(d.queueChange.points, "points")}.`,
      `  Request to completion: ${d.leadMs ? `median ${hours(d.leadMs.median)}, longest ${hours(d.leadMs.longest)}` : "unavailable (nothing completed)"}.`,
      `  Wait: ${d.wait ? `agents working ${hours(d.wait.agentMs)}, waiting on the operator ${hours(d.wait.operatorMs)}, queued or merging ${hours(d.wait.otherMs)}` : "unavailable (nothing completed)"}.`,
      `  Retries ${d.retries}, failures ${d.failures}.`,
      `  Usage per completion: ${d.usage.tokensPerCompletion === null ? `unavailable (${d.usage.of === 0 ? "no agent completions" : `0 of ${d.usage.of} measured`})` : `${d.usage.tokensPerCompletion} tokens (${d.usage.measured} of ${d.usage.of} measured)`}.`,
      ...d.completed.map((c) => `  ${c.project}/${c.taskId} ${c.title}: ${c.points === null ? "unsized" : `${c.points} points`}, ${hours(c.leadMs)} from request, ${c.attempts} attempt(s), ${c.tokens === null ? "usage unmeasured" : `${c.tokens} tokens`}`)
    ];
  }

  common(loop.command("week-of-use").description("Once, seven days after the route proof passed: the week's real use of the one conversation, counted from Arcadia's records (read-only; asks nothing, sends nothing)")
    .option("--proof-passed <time>", "When the route proof passed (ISO time)")
    .option("--proof <file>", "The passing route replay's JSON (apps/web/server/routeReplay.ts --json); the week starts at the start of its date, UTC"))
    .action((options: Opts & { proofPassed?: string; proof?: string }) => run(() => {
      const report = weekOfUse({ stateDir: resolveLoopStateDir(options.state), proofPassedAt: proofPassedAt(options) });
      print(options, report, () => weekOfUseLines(report));
    })());

  const sessions = loop.command("sessions").description("Sessions opened directly in Claude Code, Codex or OpenCode: a record for Activity that grants no execution rights");
  const sessionLines = (view: DirectSessionsView) => [
    ...view.sessions.map((s) => `  ${s.key} (${s.name}, ${s.state}): ${s.project ?? "outside any Project"}${s.taskId ? ` / ${s.taskId}` : ""}; ${s.purpose ?? "purpose unknown"}; last evidence ${s.lastEvidenceAt} (${s.lastEvidence})${s.result ? `; result: ${s.result}` : ""}`),
    ...(view.sessions.length ? [] : ["  No session in the last 24 hours."]),
    ...view.coverage.map((c) => `  ${c.name}: watching ${c.watch}${c.supported === false ? `; not supported here: ${c.reason}` : ""}`),
    ...view.gaps.map((gap) => `  Gap: ${gap}`)
  ];
  common(sessions.command("list").description("Look for watched agents' sessions and list the last day's, with coverage gaps"))
    .action((options: Opts) => run(() => {
      const view = api(options).directSessions.refresh();
      print(options, view, () => [`Sessions in coding agents, as of ${view.asOf}:`, ...sessionLines(view)]);
    })());
  common(sessions.command("watch <agent> <onOff>").description(`Your consent for Arcadia to find one agent's sessions (${SESSION_AGENTS.join(", ")}): on or off; off forgets its sessions`))
    .action((agent: string, onOff: string, options: Opts) => run(() => {
      if (onOff !== "on" && onOff !== "off") throw new Error("Say on or off.");
      const coverage = api(options).directSessions.watch(agent, onOff === "on");
      print(options, coverage, () => [`${coverage.name} sessions: watching ${coverage.watch}.`]);
    })());
  common(sessions.command("report <agent>").description("A session reports itself: purpose, role, Project, work, phase or result (single lines; never a transcript)")
    .option("--session <id>", "The session's id (default: this agent's latest session found in this folder)")
    .option("--folder <dir>", "The session's working folder", process.cwd())
    .option("--project <slug>").option("--task <taskId>").option("--plan <planId>")
    .option("--purpose <text>").option("--role <text>").option("--phase <text>").option("--result <text>")
    .option("--ended", "The session has ended"))
    .action((agent: string, options: Opts & { session?: string; folder?: string; project?: string; task?: string; plan?: string; purpose?: string; role?: string; phase?: string; result?: string; ended?: boolean }) => run(() => {
      const session = api(options).directSessions.report({ agent, sessionId: options.session, folder: options.folder, project: options.project, taskId: options.task, planId: options.plan, purpose: options.purpose, role: options.role, phase: options.phase, result: options.result, ended: options.ended });
      print(options, session, () => [`Recorded ${session.key}: ${session.project ?? "outside any Project"}${session.taskId ? ` / ${session.taskId}` : ""}${session.endedAt ? " (ended)" : ""}. This grants no execution rights.`]);
    })());
  common(sessions.command("link <key> <slug>").description("Link a session (<agent>:<session id>) to a Project and, optionally, a task or plan")
    .option("--task <taskId>").option("--plan <planId>"))
    .action((key: string, slug: string, options: Opts & { task?: string; plan?: string }) => run(() => {
      const session = api(options).directSessions.link({ key, project: slug, taskId: options.task, planId: options.plan });
      print(options, session, () => [`Linked ${session.key} to ${session.project}${session.taskId ? ` / ${session.taskId}` : ""}. This grants no execution rights.`]);
    })());

  common(loop.command("cards").description("List decision cards").option("--all", "Include answered and informational cards").option("--project <slug>"))
    .action((options: Opts & { all?: boolean; project?: string }) => run(() => {
      const cards = api(options).listCards({ open: !options.all, project: options.project, limit: 50 });
      print(options, cards, () => cards.length === 0 ? ["No cards waiting."] : cards.flatMap((card) => [
        `${card.id} [${card.kind}] ${card.project}: ${card.title}`,
        ...card.options.map((option) => `    ${option.id}${option.id === card.recommended ? " (recommended)" : ""}: ${option.label} - ${option.consequence}`)
      ]));
    })());

  const allows = loop.command("allows").description('The "Always allow requests like this" rules: requests of these shapes reach no card, in any project');
  common(allows.command("list", { isDefault: true }).description("List the rules")).action((options: Opts) => run(() => {
    const rules = api(options).standingAllows();
    print(options, rules, () => rules.length === 0 ? ["No standing rules."] : rules.map((rule) => `${rule.id}  ${rule.label}  (saved ${rule.createdAt.slice(0, 16)}${rule.from.project ? ` from ${rule.from.project}` : ""})`));
  })());
  common(allows.command("remove <id>").description("Remove a rule; its requests ask again")).action((id: string, options: Opts) => run(() => {
    if (!api(options).removeStandingAllow(id)) throw new Error(`No standing rule ${id}. See "arcadia loop allows".`);
    print(options, { removed: id }, () => [`Removed ${id}. Requests like it ask again.`]);
  })());

  const plugin = loop.command("plugin").description("Plugins: rules, skills, starts and connections kept outside Arcadia itself (docs/plugins.md)");
  const pluginLine = (item: PluginView) => `${item.id}  ${item.state}${item.state === "on" ? ` for ${item.projects?.join(", ") ?? "every project"}` : ""}  ${item.problem ?? item.summary}`;
  common(plugin.command("list", { isDefault: true }).description("List the plugins on this host")).action((options: Opts) => run(() => {
    const plugins = api(options).plugins();
    print(options, plugins, () => plugins.length === 0 ? ["No plugins."] : plugins.map(pluginLine));
  })());
  common(plugin.command("add <folder>").description("Copy a plugin folder in; it stays off until you turn it on")).action((folder: string, options: Opts) => run(() => {
    const from = folder.startsWith("~") ? folder : path.resolve(folder);
    const before = new Map(api(options).plugins().map((item) => [item.id, item.fingerprint]));
    const plugins = api(options).changePlugin({ op: "add", folder: from });
    print(options, plugins, () => ["Added, and off until you turn it on.", ...plugins.filter((item) => item.source === "added" && before.get(item.id) !== item.fingerprint).map(pluginLine)]);
  })());
  common(plugin.command("on <id>").description("Show what a plugin adds, then turn it on with the --confirm code it gives").option("--project <slug...>", "only for these projects").option("--confirm <code>", "the code shown with what it adds")).action((id: string, options: Opts & { project?: string[]; confirm?: string }) => run(() => {
    const loopApi = api(options);
    const found = loopApi.plugins().find((item) => item.id === id);
    if (!found) throw new Error(`There is no plugin named ${id}. See "arcadia loop plugin list".`);
    if (found.problem) throw new Error(`${id} can't be turned on: ${found.problem}`);
    // The code names exactly the files that were shown, so what is turned on is what was read.
    const code = found.fingerprint.slice(0, 12);
    if (options.confirm !== undefined) {
      if (options.confirm !== code) throw new Error(`${found.title} isn't what that code was given for. Run it without --confirm and read what it adds now.`);
      const plugins = loopApi.changePlugin({ op: "on", id, fingerprint: found.fingerprint, projects: options.project ?? null });
      print(options, plugins, () => [`${found.title} is on for ${options.project?.join(", ") ?? "every project"}.`]);
      return;
    }
    print(options, { plugin: found, confirm: code }, () => [
      `${found.title} is ${found.state}. Turned on, it adds:`,
      ...(found.rules ? ["  Rules, for every worker there and the coordinator:", ...found.rules.split("\n").map((line) => `    ${line}`)] : []),
      ...found.skills.map((skill) => `  Skill: ${skill.name}. ${skill.description} Read it: ${skill.file}`),
      ...found.starts.flatMap((start) => [
        `  Start: ${start.label}, by ${start.persona}${start.skill ? ` with ${start.skill}` : ""}${start.allowTools.length ? " (searches and reads the web without asking)" : ""}. Its task is "${start.title}", done when:`,
        ...start.acceptance.map((item) => `    - ${item}`)
      ]),
      ...found.connections.map((item) => `  Connection: ${item.name} (${[item.runs, ...item.settings].join("; ")}). ${item.kind === "program" ? "It runs on this computer as you. " : ""}${item.allow.length ? `Without asking: ${item.allow.join(", ")}.` : "Every use asks you."}${item.missing.length ? ` Not set here, so not used until it is: ${item.missing.join(", ")}.` : ""}`),
      ...(found.others.length ? [`  Other files: ${found.others.join(", ")}`] : []),
      `To turn it on: arcadia loop plugin on ${id}${options.project ? ` --project ${options.project.join(" ")}` : ""}${options.state ? ` --state '${options.state}'` : ""} --confirm ${code}`
    ]);
  })());
  common(plugin.command("off <id>").description("Turn a plugin off; its files stay")).action((id: string, options: Opts) => run(() => {
    print(options, api(options).changePlugin({ op: "off", id }), () => [`${id} is off.`]);
  })());
  common(plugin.command("remove <id>").description("Take an added plugin out; its folder is kept under plugins/.removed")).action((id: string, options: Opts) => run(() => {
    print(options, api(options).changePlugin({ op: "remove", id }), () => [`Removed ${id}.`]);
  })());

  common(loop.command("answer <cardId> [optionId]").description("Answer a decision card").option("--note <text>"))
    .action((cardId: string, optionId: string | undefined, options: Opts & { note?: string }) => run(() => {
      const card = api(options).answerCard(cardId, { optionId: optionId ?? null, note: options.note });
      print(options, card, () => [`Answered ${card.id}.`]);
    })());

  common(loop.command("attach <cardId> <spec>").description("Show pictures on a card: spec is a JSON file { \"artifacts\": [...] } whose files sit beside it (see src/loop/artifacts.ts)"))
    .action((cardId: string, spec: string, options: Opts) => run(() => {
      const file = path.resolve(spec);
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { artifacts?: unknown };
      if (!Array.isArray(parsed.artifacts)) throw new Error(`${spec} needs an "artifacts" list.`);
      const result = api(options).attachArtifacts(cardId, parsed.artifacts, path.dirname(file));
      print(options, result, () => [
        `${result.artifacts.length} added to ${cardId}; it now shows ${result.card.artifacts?.length ?? 0}.`,
        ...result.problems.map((problem) => `  left out: ${problem}`)
      ]);
      if (result.artifacts.length === 0) process.exitCode = 1;
    })());

  common(loop.command("reset <slug> <taskId> <to>").description("Move a stuck, running or failed task back to ready, or skip it (to: ready or skipped)"))
    .action((slug: string, taskId: string, to: string, options: Opts) => run(async () => {
      if (to !== "ready" && to !== "skipped") throw new Error("to must be ready or skipped.");
      const loopApi = api(options);
      const task = await loopApi.resetTask(slug, taskId, to, new CliWorkerLauncher({ runsDir: path.join(loopApi.store.stateDir, "runs") }));
      print(options, task, () => [`Task ${task.id} is ${task.status}.`]);
    })());

  common(loop.command("finished <slug> <taskId> <proof>").description("Mark an agent task done because its work landed another way; the proof (a link, a commit, a check) stays on the task"))
    .action((slug: string, taskId: string, proof: string, options: Opts) => run(() => {
      const task = api(options).finishElsewhere(slug, taskId, proof);
      print(options, task, () => [`Task ${task.id} is done. Kept on it: ${task.attempts.at(-1)?.summary}`]);
    })());

  common(loop.command("enable").description("Set config enabled (still needs ARCADIA_LOOP=1)")).action((options: Opts) => run(() => {
    print(options, api(options).setEnabled(true).gate, () => ["Loop config enabled."]);
  })());
  common(loop.command("disable").description("Set config disabled")).action((options: Opts) => run(() => {
    print(options, api(options).setEnabled(false).gate, () => ["Loop config disabled."]);
  })());
  common(loop.command("off [reason...]").description("Kill switch: start nothing new")).action((reason: string[] | undefined, options: Opts) => run(() => {
    print(options, api(options).turnOff(reason?.join(" ") || "operator").gate, () => ["Loop is OFF. Running workers finish; nothing new starts."]);
  })());
  common(loop.command("on").description("Clear the kill switch")).action((options: Opts) => run(() => {
    print(options, api(options).turnOn().gate, () => ["Kill switch cleared."]);
  })());

  common(loop.command("dry-run").description("Show what the next ticks would do, on a scratch copy of the state; starts no worker and never writes the state")
    .option("--ticks <n>", "Ticks to simulate", "8")
    .option("--every <minutes>", "Simulated minutes between ticks", "30")
    .option("--outcome <kind>", "What each simulated worker reports: done, failed or needs-you", "done")
    .option("--provider <provider>", "Provider for the real spend-guard reading", "claude")
    .option("--model <model>")
    .option("--briefs", "Print each persona brief in full"))
    .action((options: Opts & { ticks: string; every: string; outcome: string; provider: string; model?: string; briefs?: boolean }) => run(async () => {
      if (!["done", "failed", "needs-you"].includes(options.outcome)) throw new Error("--outcome must be done, failed or needs-you.");
      const report = await dryRunLoop({
        stateDir: resolveLoopStateDir(options.state),
        ticks: Number(options.ticks),
        tickMinutes: Number(options.every),
        outcome: options.outcome as SimulatedOutcome,
        provider: options.provider,
        model: options.model,
        mergeCheck: githubMergeCheck
      });
      print(options, report, () => [
        `DRY RUN: no worker was started and the state folder was not written.`,
        `Real switches: ${report.realGate.state}${"reason" in report.realGate ? ` (${report.realGate.reason})` : ""}; spend guard ${report.realSpend.ok ? "clear" : `refuses (${report.realSpend.reason})`}.`,
        `The switches and spend guard ${report.switchesAllowStarts ? "allow" : "block"} real starts now.`,
        ...report.inFlight.map((task) => `  Really running (kept running here): ${task.project} / ${task.task} (${task.persona})`),
        `Simulating ${report.simulated.ticks} tick(s) every ${report.simulated.tickMinutes} min with workers reporting "${report.simulated.outcome}":`,
        ...report.ticks.flatMap((tick) => [
          `  Tick ${tick.tick} (${tick.at})${tick.batchHeadline ? `: notify "${tick.batchHeadline}"` : ""}`,
          ...tick.projects.map((p) => `    ${p.project}: ${p.polled.length ? `polled ${p.polled.join(", ")}; ` : ""}${p.started ? `start ${p.started}` : `start nothing (${p.skipped ?? "no reason"})`}`)
        ]),
        `Starts (${report.starts.length}):`,
        ...report.starts.flatMap((start) => [
          `  ${start.tick}. ${start.project} / ${start.plan} / ${start.task} -> ${start.persona}`,
          ...(options.briefs ? start.brief.split("\n").map((line) => `      ${line}`) : [])
        ]),
        `Cards (${report.cards.length}):`,
        ...report.cards.map((card) => `  [${card.kind}] ${card.project}: ${card.title}`)
      ]);
    })());

  common(loop.command("tick").description("Run one pass: record finished workers, start the next ready tasks, batch cards")
    .option("--harness <id>", HARNESS_HELP, directHarnessId)
    .option("--provider <provider>", PROVIDER_HELP)
    .option("--worker <shell>", WORKER_HELP))
    .action((options: Opts & WorkerOpts) => run(async () => {
      const loopApi = api(options);
      const deps = tickDeps(loopApi, options);
      const report = await loopApi.tick({ ...deps, tickLockWaitMs: TIMER_LOCK_WAIT_MS });
      let step: string | null = null;
      let trouble: string | null = null;
      try {
        step = await loopApi.startAgentSteps(deps);
      } catch (error) {
        // The tick is done and reported either way.
        trouble = (error as Error).message;
        if (options.json) process.stderr.write(`Starting an agent's step failed: ${trouble}\n`);
      }
      print(options, report, () => [
        `Tick: ${report.gate}${report.reason ? ` (${report.reason})` : ""}`,
        ...report.projects.map((p) => `  ${p.project}: polled ${p.polled.length}; ${p.started ? `started ${p.started.taskId} as ${p.started.persona}` : `started nothing (${p.skipped ?? "no reason"})`}`),
        ...(step ? [`Started ${step} from the Focus Board.`] : []),
        ...(trouble ? [`Starting an agent's step failed: ${trouble}`] : []),
        ...(report.batch ? [report.batch.headline] : [])
      ]);
    })());

  const board = loop.command("board").description("The Focus Board: every project's next steps, launched by hand");
  common(board.command("show", { isDefault: true }).description("List the board's steps and their status")).action((options: Opts) => run(() => {
    const view = api(options).board();
    print(options, view, () => view.steps.length === 0 ? ["The board is empty. Import one: arcadia loop board import <board.json>"] : [
      `${view.title}${view.killed ? " (the loop's OFF switch is set: nothing launches)" : ""}`,
      ...view.projects.flatMap((project) => [
        `${project.title}${project.registered ? "" : " (not registered with the loop)"}`,
        ...view.steps.filter((step) => step.project === project.slug).map((step) =>
          `  ${step.code.padEnd(7)} ${step.kind.padEnd(9)} ${step.doneAt ? "done" : step.task ? step.task.status : step.kind === "you" ? "yours" : "not started"}  ${step.title}`)
      ])
    ]);
  })());
  common(board.command("import <file>").description("Load a board JSON file, keeping launches and ticks for steps whose codes survive"))
    .action((file: string, options: Opts) => run(() => {
      const report = api(options).importBoard(JSON.parse(readFileSync(path.resolve(file), "utf8")));
      print(options, report, () => [`Board loaded: ${report.added.length} added, ${report.updated.length} kept, ${report.removed.length} removed.`]);
    })());
  common(board.command("refresh").description("Read every step's pull requests from GitHub (read-only) and mark steps whose pull requests merged as done"))
    .action((options: Opts) => run(async () => {
      const report = await api(options).refreshBoard(githubPrReader, undefined, appStoreReader);
      print(options, report, () => [
        `Read ${report.checked} pull ${report.checked === 1 ? "request" : "requests"}.${report.merged.length > 0 ? ` Done because they merged: ${report.merged.join(", ")}.` : ""}`,
        ...report.unreadable.map((item) => `  couldn't read ${item.url}: ${item.error}`)
      ]);
    })());
  common(board.command("done <code>").description("Mark a step done").option("--undo", "Mark it not done"))
    .action((code: string, options: Opts & { undo?: boolean }) => run(() => {
      const step = api(options).markBoardStep(code, { done: !options.undo });
      print(options, step, () => [`${step.code} is ${step.doneAt ? "done" : "not done"}.`]);
    })());

  common(loop.command("launch <code>").description("Launch one Focus Board agent step now (no loop flag needed; the OFF switch, caps and spend guard still hold)")
    .option("--harness <id>", HARNESS_HELP, directHarnessId)
    .option("--provider <provider>", PROVIDER_HELP)
    .option("--worker <shell>", WORKER_HELP))
    .action((code: string, options: Opts & WorkerOpts) => run(async () => {
      const loopApi = api(options);
      const launcher = workerLauncher(loopApi, options);
      const result = await loopApi.launchBoardStep(code, { launcher, provider: options.provider ?? launcher.spendProvider });
      print(options, result, () => [
        `Launched ${result.step.code} as ${result.launch.persona} (task ${result.launch.taskId}).`,
        "Its result is recorded by the next `arcadia loop tick` or by the operator app while it runs with ARCADIA_BOARD_LAUNCH=1."
      ]);
    })());

  common(loop.command("startup-sample <taskId> <slot>").description("Launch one guarded worker startup benchmark sample")
    .requiredOption("--harness <id>", "Pin claude or codex for this sample", directHarnessId)
    .requiredOption("--model <id>", "Pin the worker model")
    .requiredOption("--effort <level>", "Pin the worker effort")
    .requiredOption("--request <text>", "Quote the same short synthetic request for every worker in a pair"))
    .action((taskId: string, slot: string, options: Opts & { harness: string; model: string; effort: string; request: string }) => run(async () => {
      const loopApi = api(options);
      const harness = resolveHarness(options.harness);
      const result = await loopApi.launchStartupSample(taskId, slot, harness, options, { launcher: workerLauncher(loopApi, { harness: harness.id }) });
      print(options, result, () => [`Claimed startup sample ${slot} as attempt ${result.attemptId}.`]);
    })());

  common(loop.command("run").description("Run a tick every few minutes until stopped. Does nothing while the loop is off; safe to leave running")
    .option("--every <minutes>", "Minutes between ticks", "10")
    .option("--harness <id>", HARNESS_HELP, directHarnessId)
    .option("--provider <provider>", PROVIDER_HELP)
    .option("--worker <shell>", WORKER_HELP))
    .action((options: Opts & WorkerOpts & { every: string }) => run(async () => {
      const every = Number(options.every);
      if (!Number.isFinite(every) || every < 1 || every > 1440) throw new Error("--every must be a number of minutes from 1 to 1440.");
      // This process only supervises; the timer runs as its child and is started again when newer code is pulled.
      if (process.env[TIMER_SUPERVISED_ENV] !== "1") {
        await superviseSelf(TIMER_SUPERVISED_ENV, "the loop timer");
        return;
      }
      // Workers the timer starts must not inherit the mark.
      delete process.env[TIMER_SUPERVISED_ENV];
      const loopApi = api(options);
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      process.stdout.write(`Loop timer: a tick every ${every} minutes. ${summarizeTick({ gate: loopApi.status().gate.state, reason: null, projects: [], batch: null })}\n`);
      // Each tick re-reads config, so `loop discord`, `loop enable` and `loop off` take effect without a restart.
      await runLoopTimer({
        intervalMinutes: every,
        tick: async () => {
          const deps = { ...tickDeps(loopApi, options), tickSignal: controller.signal };
          const report = await loopApi.tick({ ...deps, tickLockWaitMs: TIMER_LOCK_WAIT_MS });
          if (controller.signal.aborted) return report;
          try {
            // An agent's Focus Board step that needs no press (src/loop/selfStart.ts), after the plans had their turn.
            const step = await loopApi.startAgentSteps(deps);
            if (step) process.stdout.write(`Started ${step} from the Focus Board.\n`);
          } catch (error) {
            process.stdout.write(`Starting an agent's step failed: ${(error as Error).message}\n`);
          }
          return report;
        },
        log: (line) => process.stdout.write(`${line}\n`),
        signal: controller.signal,
        newCode: await watchCode(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")),
        onNewCode: () => { process.exitCode = APP_RESTART_EXIT_CODE; }
      });
    })());

  common(loop.command("discord <onOrOff>").description("Send each digest as one short Discord ping with one link (off by default)")
    .option("--channel <alias>", "A channel alias from the bot's DISCORD_PING_CHANNELS")
    .option("--app-url <url>", "Base URL of the operator web app, for the digest's link"))
    .action((onOrOff: string, options: Opts & { channel?: string; appUrl?: string }) => run(() => {
      if (onOrOff !== "on" && onOrOff !== "off") throw new Error("Say on or off.");
      if (options.appUrl !== undefined && (!/^https?:\/\/\S+$/.test(options.appUrl) || /[?#]/.test(options.appUrl))) throw new Error("--app-url must be a plain http(s) URL with no query or fragment.");
      if (options.channel !== undefined) options.channel = options.channel.toLowerCase();
      if (options.channel !== undefined && !OPERATOR_PING_CHANNEL_PATTERN.test(options.channel)) throw new Error("--channel must be a channel alias (letters, digits, - or _) or a channel id.");
      const loopApi = api(options);
      const config = loopApi.store.readConfig();
      const next = {
        ...config,
        appUrl: options.appUrl ?? config.appUrl,
        discord: { enabled: onOrOff === "on", channel: options.channel ?? config.discord.channel ?? null }
      };
      loopApi.store.writeConfig(next);
      print(options, { ...next, push: notifyView(next) }, () => [`Discord digest is ${onOrOff}${next.discord.channel ? ` (channel ${next.discord.channel})` : ""}.${next.appUrl ? ` Links open ${next.appUrl}.` : " Set --app-url so links open the app."}`]);
    })());

  const notify = loop.command("notify").description("Phone push for the loop's pings: ntfy or Pushover, beside or instead of Discord (all off by default)");
  common(notify.command("status", { isDefault: true }).description("Show which notification backends are on")).action((options: Opts) => run(() => {
    const config = api(options).store.readConfig();
    const view = notifyView(config);
    print(options, view, () => [
      `Discord digest: ${config.discord.enabled ? `on${config.discord.channel ? ` (channel ${config.discord.channel})` : ""}` : "off"}`,
      `ntfy: ${config.push.ntfy.enabled ? `on, topic ${config.push.ntfy.topic} on ${config.push.ntfy.server}` : "off"}${view.ntfySubscribe ? `\n  Subscribe on the phone: ${view.ntfySubscribe}` : ""}`,
      `Pushover: ${config.push.pushover.enabled ? pushoverKeysState(config) : "off"}`,
      `Quiet nights: ${view.quietNights ? "on, pings that can wait are held from 10 PM to 7 AM" : "off"}`,
      `Links open: ${config.appUrl ?? "(no app URL; set one with --app-url)"}`
    ]);
  })());
  common(notify.command("ntfy <onOrOff>").description("Send pings to the ntfy app (https://ntfy.sh). On picks a private random topic unless you name one")
    .option("--topic <topic>", "Topic to publish to (default: keep the current one, or pick a random one)")
    .option("--new-topic", "Pick a fresh random topic (the phone must subscribe again)")
    .option("--server <url>", `ntfy server (default ${DEFAULT_NTFY_SERVER})`)
    .option("--app-url <url>", "Base URL of the operator web app, for the ping's link")
    .addOption(new Option("--token <token>").hideHelp()))
    .action((onOrOff: string, options: Opts & { topic?: string; newTopic?: boolean; server?: string; appUrl?: string; token?: string }) => run(() => {
      if (onOrOff !== "on" && onOrOff !== "off") throw new Error("Say on or off.");
      if (options.token !== undefined) throw new Error(`Keys no longer go on the command line. Put ARCADIA_NTFY_TOKEN in ${secretsFilePath()} (chmod 600), then run this again.`);
      const loopApi = api(options);
      const config = loopApi.store.readConfig();
      const current = config.push.ntfy;
      const topic = options.topic !== undefined ? assertNtfyTopic(options.topic) : options.newTopic || !current.topic ? (onOrOff === "on" ? newNtfyTopic() : current.topic) : current.topic;
      const next = {
        ...config,
        appUrl: options.appUrl !== undefined ? assertHttpUrl(options.appUrl, "--app-url") : config.appUrl,
        push: {
          ...config.push,
          ntfy: {
            enabled: onOrOff === "on",
            topic,
            server: options.server !== undefined ? assertHttpUrl(options.server, "--server") : current.server,
            // Keys live in the environment, never in config.json (operator, 2026-12-13).
            token: null
          }
        }
      };
      const envToken = onOrOff === "on" ? process.env.ARCADIA_NTFY_TOKEN?.trim() : undefined;
      const moved = envToken || current.token;
      if (moved) saveSecrets(secretsFilePath(), { ARCADIA_NTFY_TOKEN: moved });
      loopApi.store.writeConfig(next);
      const view = notifyView(next);
      print(options, { ntfy: { ...next.push.ntfy, token: ntfyTokenSet(next) ? "(set)" : null }, subscribe: view.ntfySubscribe }, () => onOrOff === "on"
        ? [`ntfy is on. Topic: ${topic}`, `On the phone: install the ntfy app, tap +, and subscribe to that topic${next.push.ntfy.server === DEFAULT_NTFY_SERVER ? "" : ` on ${next.push.ntfy.server}`} (or open ${view.ntfySubscribe}).`,
          "Keep the topic private: anyone who knows it can read these pings. Try it: arcadia loop notify test"]
        : ["ntfy is off."]);
    })());
  common(notify.command("pushover <onOrOff>").description("Send pings to the Pushover app (https://pushover.net)")
    .option("--app-url <url>", "Base URL of the operator web app, for the ping's link")
    .addOption(new Option("--user <key>").hideHelp())
    .addOption(new Option("--token <token>").hideHelp()))
    .action((onOrOff: string, options: Opts & { appUrl?: string; user?: string; token?: string }) => run(() => {
      if (onOrOff !== "on" && onOrOff !== "off") throw new Error("Say on or off.");
      const loopApi = api(options);
      const config = loopApi.store.readConfig();
      const file = secretsFilePath();
      // Keys live in the environment or the owner-only secrets file, never in config.json (operator, 2026-12-13).
      // Keys given in this command's environment, or left in an older config.json, move to the secrets file.
      if (options.user !== undefined || options.token !== undefined) throw new Error(`Keys no longer go on the command line. Put ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN in ${file} (chmod 600), then run this again.`);
      // Only turning it on takes keys from this command's environment; an older config.json's keys always move.
      const on = onOrOff === "on";
      const user = (on ? process.env.ARCADIA_PUSHOVER_USER?.trim() : undefined) || config.push.pushover.user;
      const token = (on ? process.env.ARCADIA_PUSHOVER_TOKEN?.trim() : undefined) || config.push.pushover.token;
      saveSecrets(file, { ...(user ? { ARCADIA_PUSHOVER_USER: user } : {}), ...(token ? { ARCADIA_PUSHOVER_TOKEN: token } : {}) });
      const keys = withPushSecrets(config.push, pushSecrets()).pushover;
      if (onOrOff === "on" && (!keys.user || !keys.token)) {
        throw new Error(`Pushover needs ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN in ${file} (owner-only, chmod 600) or in the environment. Make the app token at https://pushover.net/apps/build.`);
      }
      const pushover = { enabled: onOrOff === "on", user: null, token: null };
      const next = { ...config, appUrl: options.appUrl !== undefined ? assertHttpUrl(options.appUrl, "--app-url") : config.appUrl, push: { ...config.push, pushover } };
      loopApi.store.writeConfig(next);
      print(options, { pushover: { enabled: pushover.enabled }, keys: file }, () => [`Pushover is ${onOrOff}. Keys are read from the environment or ${file}.${pushover.enabled ? " Try it: arcadia loop notify test" : ""}`]);
    })());
  common(notify.command("nights <onOrOff>").description("Quiet nights: hold pings that can wait from 10 PM to 7 AM (on by default)"))
    .action((onOrOff: string, options: Opts) => run(() => {
      if (onOrOff !== "on" && onOrOff !== "off") throw new Error("Say on or off.");
      const quietNights = onOrOff === "on";
      api(options).updatePortfolioSettings({ quietNights });
      print(options, { quietNights }, () => [quietNights ? "Quiet nights are on: pings that can wait are held from 10 PM to 7 AM. A broken setup still pings." : "Quiet nights are off: pings come at any hour."]);
    })());
  common(notify.command("test").description("Send one test ping through every backend that is on").option("--message <text>", "What to send", "Arcadia: test ping. Notifications work."))
    .action((options: Opts & { message: string }) => run(async () => {
      const loopApi = api(options);
      const config = loopApi.store.readConfig();
      const workspace = config.discord.enabled ? discordWorkspace(process.env) : null;
      const backends = digestBackends(config, { stateDir: loopApi.store.stateDir, workspace });
      if (!backends.length) throw new Error("No notification backend is on. Turn one on: arcadia loop notify ntfy on");
      const base = config.appUrl?.replace(/\/+$/, "");
      // The time keeps a second test inside the duplicate window from being dropped.
      const stamp = new Date().toTimeString().slice(0, 8);
      const sent = await sendToAll(backends, { message: `${options.message} (${stamp})`, link: base ? `${base}/#/` : null, kind: "attention" });
      print(options, { sent }, () => [`Sent through ${sent.join(", ")}.`]);
    })());

  common(loop.command("serve").description("Serve the operator web app on the loop (off unless ARCADIA_OPERATOR_APP=1; the coordinator chat also needs ARCADIA_COORDINATOR_CHAT, the phone-and-screen session ARCADIA_OPERATOR_SESSION=1)")
    .option("--port <port>", "Port", "3031")
    .option("--allow-host <name...>", "Extra Host names to answer, e.g. this Mac's tailnet name (loopback only by default)"))
    .action((options: Opts & { port: string; allowHost?: string[] }) => run(async () => {
      if (process.env.ARCADIA_OPERATOR_APP !== "1") throw new Error("The operator app is off. Set ARCADIA_OPERATOR_APP=1 to serve it.");
      // ARCADIA_APP_SELF_RESTART=1: this process only supervises; the app runs as its child and is started again
      // whenever it exits asking to run newly pulled code (operator, 2026-12-11: "Restart itself when idle").
      const port = Number(options.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid --port ${options.port}`);
      const supervised = process.env.ARCADIA_SERVE_SUPERVISED === "1";
      // One app per loop state: the top process claims it, so a second start stops at once instead of
      // serving the same board twice (operator, 2026-12-18). A dead holder's lock is taken over.
      const lock = supervised ? null : claimServeLock(resolveLoopStateDir(options.state), port);
      if (lock && !lock.ok) {
        // The login service retries quietly while an app started by hand still runs (scripts/pilot/arcadia-app.sh).
        if (process.env.ARCADIA_SERVE_QUIET_BUSY !== "1") process.stderr.write(`${describeServeHolder(lock.holder)}\n`);
        process.exit(SERVE_ALREADY_RUNNING_EXIT_CODE);
      }
      if (process.env.ARCADIA_APP_SELF_RESTART === "1" && !supervised) {
        process.title = "arcadia loop serve (supervisor)";
        process.stdout.write(`${new Date().toISOString()} Supervising the operator app from pid ${process.pid}; it runs as a child process, so two \`loop serve\` processes is expected.\n`);
        await superviseSelf("ARCADIA_SERVE_SUPERVISED", "the operator app", { restartOnCrash: true, onChild: (pid) => lock && lock.ok && lock.setChild(pid) });
        return;
      }
      const loopApi = api(options);
      const web = await import(pathToFileURL(operatorAppServeModule()).href) as OperatorAppModule;
      const launching = process.env[BOARD_LAUNCH_ENV] === "1";
      // The app's workers follow the Coding agents setting (default ARCADIA_WORKER_HARNESS, else Claude Code); an unknown harness refuses to serve.
      const appLauncher = launching ? workerLauncher(loopApi) : null;
      const refreshing = process.env[BOARD_REFRESH_ENV] === "1";
      const served = await web.serveOperatorApp({
        api: loopApi,
        stateDir: loopApi.store.stateDir,
        port,
        allowedHosts: options.allowHost,
        assetsDir: workspaceAssetsDir(),
        // Recent pending Agent Asks show in Operator as cards (apps/web/server/agentAsks.ts); off with ARCADIA_OPERATOR_ASKS=0.
        agentAsks: process.env.ARCADIA_OPERATOR_ASKS !== "0",
        launch: launching
          ? { launcher: appLauncher!, provider: appLauncher!.spendProvider, mergeCheck: githubMergeCheck, readFixPr: githubFixPr, notify: process.env[APP_NOTIFY_ENV] === "1" ? digestNotifier(loopApi) : undefined,
              returnPing: process.env[APP_NOTIFY_ENV] === "1" ? returnPinger(loopApi) : undefined,
              notifyOn: () => digestDeliverable(loopApi),
              quietNow: (now) => quietNow(loopApi.store.readConfig(), now) }
          : undefined,
        refresh: refreshing ? { reader: githubPrReader, store: appStoreReader, releases: () => loopApi.checkReleases(), everyMinutes: boardRefreshMinutes() } : undefined,
        productHealth: {
          everyMs: PRODUCT_HEALTH_INTERVAL_MS,
          check: async () => {
            await loopApi.checkProductHealth();
            if (process.env[APP_NOTIFY_ENV] === "1") await notifyProductOutages({
              store: loopApi.store, notify: digestNotifier(loopApi), notifyOn: () => digestDeliverable(loopApi),
              quietNow: (now) => quietNow(loopApi.store.readConfig(), now)
            }, new Date());
            await loopApi.checkProductAdvice();
          }
        },
        prFlow: process.env[PR_FLOW_ENV] === "1"
          ? {
              list: githubOpenPrs,
              everyMinutes: prFlowMinutes(),
              ping: prFlowPing(loopApi),
              quietNow: (now) => quietNow(loopApi.store.readConfig(), now),
              pings: () => pingChoices(loopApi.store.readConfig()),
              appUrl: loopApi.store.readConfig().appUrl,
              autoFix: process.env[PR_FLOW_AUTO_FIX_ENV] === "1",
              autoMerge: process.env[PR_FLOW_AUTO_MERGE_ENV] === "1",
              // Keep each checkout's default branch at the latest merged code (operator, 2026-12-11); fast-forward only.
              pull: process.env.ARCADIA_PR_FLOW_PULL !== "0",
              waySync: waySyncFor(loopApi.store.stateDir),
              files: githubPrFiles,
              branchFiles: githubBranchFiles,
              extraRepos: (process.env.ARCADIA_PR_FLOW_REPOS ?? "").split(",")
            }
          : undefined,
        tidySync: tidySyncFor(loopApi.store.stateDir),
        workspaceBackup: workspaceBackupFor(loopApi)
      });
      process.stdout.write([
        `Operator app on ${served.url} (coordinator chat: ${served.coordinator}${served.coordinatorActions ? ", with operator verbs" : ""}; Focus Board launching: ${launching ? "on" : `off, set ${BOARD_LAUNCH_ENV}=1 to turn it on`}; task sessions: ${served.sessions ?? "off"}${served.sessions === "off" || !served.sessions ? ", set ARCADIA_TASK_SESSIONS=1 to turn them on" : ""}; shared session: ${served.session ? "on" : "off"}; board refresh: ${refreshing ? `every ${boardRefreshMinutes()} minutes` : `off, set ${BOARD_REFRESH_ENV}=1 to turn it on`}; PR flow: ${served.prFlow && served.prFlow !== "off" ? served.prFlow : `off, set ${PR_FLOW_ENV}=1 to turn it on`})`,
        ...(served.built ? [] : ["The app isn't built yet: run `pnpm --filter arcadia-web build`, then reload."]),
        launching
          ? "Ctrl-C stops it. Launch buttons start workers now; the app watches running workers every 30 seconds. It never ticks the loop, and enables it only when you press the app's Loop switch."
          : "Ctrl-C stops it. It never ticks the loop, and enables it only when you press the app's Loop switch."
      ].join("\n") + "\n");
      await new Promise<void>((resolve) => {
        // Open event streams (coordinator turns, the shared session) would hold close() forever.
        const stop = () => {
          served.server.close(() => resolve());
          served.server.closeAllConnections?.();
        };
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
        exitWhenSupervisorGone(() => {
          stop();
          // Something still open must not keep an orphan alive.
          setTimeout(() => process.exit(0), 3_000).unref();
        });
      });
    })());
}

/**
 * Arcadia keeping every project on its latest Way, as `arcadia way propagate
 * --if-due` in a process of its own: it fetches and pushes, which would hold
 * up the app. Only for the workspace's own loop state, so an app started on a
 * throwaway state never opens pull requests in real projects.
 */
export function waySyncFor(stateDir: string, env: NodeJS.ProcessEnv = process.env): (() => Promise<void>) | undefined {
  if (env.ARCADIA_WAY_SYNC === "0") return undefined;
  let workspace: string | null = null;
  try { workspace = resolveWorkspace({ env }).workspacePath ?? null; } catch { /* no workspace: nothing to keep current */ }
  if (!workspace || path.resolve(stateDir) !== path.join(path.resolve(workspace), "loop")) return undefined;
  const home = workspace;
  return () => new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [...process.execArgv, process.argv[1], "way", "propagate", "--if-due", "--agent", "claude", "--tier", "standard", "--workspace", home],
      { encoding: "utf8", timeout: 20 * 60_000, env: { ...env, GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 8 * 1024 * 1024 },
      (error, _stdout, stderr) => (error ? reject(new Error(stderr.trim().split("\n").at(-1) || error.message)) : resolve())
    );
  });
}

/**
 * Arcadia tidying every project daily, as `arcadia tidy projects --if-due
 * --apply` in a process of its own: a large repository takes minutes of git
 * work, which would hold up the app. Only for the workspace's own loop state,
 * like the Way updates above. Off with ARCADIA_TIDY_DAILY=0.
 */
export function tidySyncFor(stateDir: string, env: NodeJS.ProcessEnv = process.env): { run: () => Promise<void>; request: (repoPath: string) => void; stop: () => void } | undefined {
  if (env.ARCADIA_TIDY_DAILY === "0") return undefined;
  let workspace: string | null = null;
  try { workspace = resolveWorkspace({ env }).workspacePath ?? null; } catch { /* no workspace: nothing to tidy against */ }
  if (!workspace || path.resolve(stateDir) !== path.join(path.resolve(workspace), "loop")) return undefined;
  const home = workspace;
  let child: ReturnType<typeof execFile> | null = null;
  // The child stop() ended on purpose; a later run's child is never mistaken for it.
  let stopped: ReturnType<typeof execFile> | null = null;
  return {
    // Keyed by the checkout's top folder, found without holding up the app; a request lost here only
    // means the daily look comes.
    request: (repoPath) => {
      execFile("git", ["rev-parse", "--show-toplevel"], { cwd: repoPath, encoding: "utf8", timeout: 10_000 }, (error, stdout) => {
        try { requestTidy(stateDir, (!error && stdout.trim()) || repoPath); } catch { /* the daily look still comes */ }
      });
    },
    // The app stopping takes its tidy with it; quarantine and its journal make a cut-off run safe to redo.
    stop: () => {
      stopped = child;
      child?.kill("SIGTERM");
      child = null;
    },
    run: () => new Promise((resolve, reject) => {
      const mine: ReturnType<typeof execFile> = execFile(
        process.execPath,
        [...process.execArgv, process.argv[1], "tidy", "projects", "--if-due", "--apply", "--workspace", home, "--parent-pid", String(process.pid), "--max-minutes", "80"],
        { encoding: "utf8", timeout: 90 * 60_000, env: { ...env, GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 8 * 1024 * 1024 },
        (error, _stdout, stderr) => {
          if (child === mine) child = null;
          // Ended by our own SIGTERM (the app restarting or closing): not a failure. The project it was on is
          // still due, so the next start's look finishes it. Any other end of a stopped child is still reported.
          if (error && stopped === mine && (error as { signal?: unknown }).signal === "SIGTERM") resolve();
          else if (error) reject(new Error(tidyFailure(error, stderr)));
          else resolve();
        }
      );
      child = mine;
    })
  };
}

/**
 * The daily backup of the workspace itself, as `arcadia backup workspace
 * --if-due` in a process of its own (it reads gigabytes). It does nothing until
 * the operator turns it on with `arcadia backup daily on`. When there has been
 * no good copy for two days the operator is pinged, at most once a day and
 * never in quiet hours: a backup that stopped must not stay quiet.
 */
export function workspaceBackupFor(loopApi: LoopApi, env: NodeJS.ProcessEnv = process.env, ping = prFlowPing(loopApi, env)): { run: () => Promise<void>; stop: () => void; health: () => BackupHealth } | undefined {
  let workspace: string | null = null;
  try { workspace = resolveWorkspace({ env }).workspacePath ?? null; } catch { /* no workspace: nothing to back up */ }
  if (!workspace || path.resolve(loopApi.store.stateDir) !== path.join(path.resolve(workspace), "loop")) return undefined;
  const home = workspace;
  const { configFile } = getWorkspacePaths(home);
  let child: ReturnType<typeof execFile> | null = null;
  let stopped = false;
  const tell = async (): Promise<void> => {
    const now = new Date();
    const config = loopApi.store.readConfig();
    const problem = backupStopped(home, readWorkspaceBackupConfig(configFile), now);
    const { alertedAt } = readBackupState(home);
    if (!problem || !ping || !pingChoices(config).setup || quietNow(config, now) || (alertedAt && now.getTime() - Date.parse(alertedAt) < 24 * 60 * 60_000)) return;
    if (loopApi.holdFocusNotices([{ id: "workspace-backup", title: problem, project: "Arcadia" }])) return;
    await ping({ message: problem, link: config.appUrl ?? null, kind: "attention", rung: 1 });
    writeBackupState(home, { ...readBackupState(home), alertedAt: now.toISOString() });
  };
  return {
    health: () => backupHealth(home, configFile, new Date()),
    stop: () => {
      stopped = true;
      child?.kill("SIGTERM");
    },
    run: async () => {
      if (!readWorkspaceBackupConfig(configFile).daily) return;
      const failure = await new Promise<Error | null>((resolve) => {
        child = execFile(
          process.execPath,
          [...process.execArgv, process.argv[1], "backup", "workspace", "--if-due", "--workspace", home],
          { encoding: "utf8", timeout: 3 * 60 * 60_000, env, maxBuffer: 8 * 1024 * 1024 },
          // Stopped with the app: not a failure. It is still due, so the next start's look makes the copy.
          (error, _stdout, stderr) => { child = null; resolve(error && !stopped ? new Error(tidyFailure(error, stderr)) : null); }
        );
      });
      // A child that was killed or timed out couldn't say so itself.
      if (failure && !readBackupState(home).error) recordFailure(home, failure.message);
      if (!stopped) await tell().catch((error: unknown) => process.stderr.write(`The ping about workspace backups wasn't sent: ${error instanceof Error ? error.message : String(error)}\n`));
      if (failure) throw failure;
    }
  };
}

/** The tidy child's last words, or how it ended when it said nothing (a signal, a time limit, an exit code). */
export function tidyFailure(error: Error & { code?: unknown; signal?: unknown; killed?: boolean }, stderr: string): string {
  const said = stderr.trim().split("\n").at(-1);
  if (said) return said;
  if (error.killed && error.signal) return `it was stopped (${String(error.signal)}) after its time limit`;
  if (error.signal) return `it was stopped by ${String(error.signal)}`;
  if (typeof error.code === "number") return `it exited with code ${error.code} and printed no error`;
  return error.message;
}

/** What every tick needs: a fresh worker launcher, the merge check, and the digest notifier when any backend is on. */
type WorkerOpts = { harness?: string; provider?: string; worker?: string };

function tickDeps(loopApi: LoopApi, options: WorkerOpts): Omit<TickDeps, "store" | "env" | "now"> {
  const launcher = workerLauncher(loopApi, options);
  return {
    launcher,
    provider: options.provider ?? launcher.spendProvider,
    mergeCheck: githubMergeCheck,
    readFixPr: githubFixPr,
    notify: digestNotifier(loopApi),
    // A return from the back burner is marked pinged only when a ping can go somewhere.
    notifyOn: () => digestDeliverable(loopApi),
    quietNow: (now) => quietNow(loopApi.store.readConfig(), now),
    returnPing: returnPinger(loopApi),
    fixItChecks: hostFixItChecks(() => loopApi.store.readConfig(), loopApi.store.stateDir)
  };
}

/**
 * Discord, ntfy and Pushover, as switched on in config.json, read again at
 * each digest so `loop notify` takes effect without a restart. A misconfigured
 * backend is reported; the tick or watch still stands.
 */
function digestNotifier(loopApi: LoopApi): NonNullable<TickDeps["notify"]> {
  return async (batch, cards) => {
    const config = loopApi.store.readConfig();
    const workspace = config.discord.enabled ? discordWorkspace(process.env) : null;
    const notify = loopDigestNotifier(config, {
      stateDir: loopApi.store.stateDir,
      workspace,
      log: (line) => process.stderr.write(`${line}\n`),
      roomPush: (slug) => loopApi.store.readProject(slug)?.settings.push
    });
    return notify ? notify(batch, cards) : false;
  };
}

/** The back burner's return pings, through the digest's backends as config.json has them now. */
function returnPinger(loopApi: LoopApi): NonNullable<TickDeps["returnPing"]> {
  return async (pings) => {
    const config = loopApi.store.readConfig();
    const workspace = config.discord.enabled ? discordWorkspace(process.env) : null;
    const send = loopReturnPinger(config, {
      stateDir: loopApi.store.stateDir,
      workspace,
      log: (line) => process.stderr.write(`${line}\n`),
      roomPush: (slug) => loopApi.store.readProject(slug)?.settings.push
    });
    // Nothing switched on now: every ping is kept for a later try.
    return send ? send(pings) : pings;
  };
}

/** Whether a digest would reach any backend now; cards stay unbatched otherwise. */
function digestDeliverable(loopApi: LoopApi): boolean {
  const config = loopApi.store.readConfig();
  const workspace = config.discord.enabled ? discordWorkspace(process.env, true) : null;
  return digestBackends(config, { stateDir: loopApi.store.stateDir, workspace, report: () => undefined }).length > 0;
}

/** The workspace whose outbox Discord pings go to, or null (said once on stderr unless quiet). */
function discordWorkspace(env: NodeJS.ProcessEnv, quiet = false): string | null {
  try {
    const workspace = resolveWorkspace({ env }).workspacePath;
    if (!workspace) throw new Error("no workspace path");
    return workspace;
  } catch (error) {
    if (!quiet) process.stderr.write(`Discord is on but no workspace resolved (${(error as Error).message}), so no Discord ping is sent.\n`);
    return null;
  }
}

/** The slice of apps/web/server/serve.ts this command uses; kept structural so the root build doesn't compile apps/web. */
interface OperatorAppModule {
  serveOperatorApp(opts: {
    api: LoopApi;
    stateDir: string;
    port: number;
    allowedHosts?: string[];
    agentAsks?: boolean;
    launch?: { launcher: CliWorkerLauncher; provider: string; mergeCheck?: typeof githubMergeCheck; readFixPr?: TickDeps["readFixPr"]; notify?: TickDeps["notify"]; returnPing?: TickDeps["returnPing"]; notifyOn?: () => boolean; quietNow?: (now: Date) => boolean };
    refresh?: { reader: typeof githubPrReader; store?: typeof appStoreReader; releases?: () => Promise<unknown>; everyMinutes: number };
    productHealth?: { check: () => Promise<unknown>; everyMs: number };
    prFlow?: { list: typeof githubOpenPrs; everyMinutes: number; ping?: (ping: FlowPing) => void | Promise<void>; quietNow?: (now: Date) => boolean; pings?: () => PingChoices; appUrl?: string | null; autoFix?: boolean; autoMerge?: boolean; pull?: boolean; waySync?: () => Promise<void>; files?: typeof githubPrFiles; branchFiles?: typeof githubBranchFiles; extraRepos?: string[] };
    tidySync?: { run: () => Promise<void>; request: (repoPath: string) => void; stop?: () => void };
    workspaceBackup?: { run: () => Promise<void>; stop?: () => void; health: () => BackupHealth };
    /** <workspace>/assets, served read-only at /api/v1/assets/; an older app ignores it. */
    assetsDir?: string;
  }): Promise<{
    server: { close(cb: () => void): void; closeAllConnections?(): void };
    url: string;
    coordinator: string;
    /** The coordinator's operator verbs are on; absent from an older app. */
    coordinatorActions?: boolean;
    /** "off", "read" or "resume"; absent from an older app. */
    sessions?: "off" | "read" | "resume";
    session?: boolean;
    /** "off" or how the PR flow runs; absent from an older app. */
    prFlow?: string;
    built: boolean;
  }>;
}

/** apps/web is TypeScript run through tsx (as `pnpm arcadia` does), from src/ or from dist/src/. */
function operatorAppServeModule(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const up of ["../..", "../../.."]) {
    const file = path.resolve(here, up, "apps/web/server/serve.ts");
    if (existsSync(file)) return file;
  }
  throw new Error("apps/web/server/serve.ts not found next to this checkout");
}

/**
 * `arcadia loop draft …`: a Project's shared draft (src/loop/drafts.ts), the
 * same one the Operator app shows. A coding agent runs these in the Project's
 * checkout or worktree; the folder names the Project. Nothing here approves
 * or starts work.
 */
const CLI_DRAFT_SURFACES: readonly string[] = ["claude", "codex", "opencode"];

function registerDraftCommands(loop: Command, common: (command: Command) => Command): void {
  const draft = loop.command("draft").description("A Project's shared draft Design and draft Plan, for the Operator app and coding agents (never approves or starts anything)");
  const where = (command: Command) => common(command)
    .option("--project <slug>", "The Project (default: the one whose repository or worktree holds --cwd)")
    .option("--cwd <dir>", "Folder that names the Project (default: this folder)");
  type Where = Opts & { project?: string; cwd?: string };
  const resolve = (options: Where) => api(options).drafts.resolve({ project: options.project ?? null, cwd: options.project && !options.cwd ? null : options.cwd ?? process.cwd() });

  where(draft.command("show", { isDefault: true }).description("Show the current Design, its draft Plan and, with --since, every change after that revision")
    .option("--since <revision>", "Also list the changes after this revision (to catch up after missed updates)"))
    .action((options: Where & { since?: string }) => run(() => {
      const { slug } = resolve(options);
      const view = api(options).drafts.context(slug, options.since === undefined ? null : Number(options.since));
      print(options, view, () => [
        `${slug} draft, revision ${view.revision}${view.design.title ? `: ${view.design.title}` : ""}`,
        `Capture: Operator ${view.consent.operator ?? "not asked"}, coding agents ${view.consent.agents ?? "not asked"}`,
        ...view.design.items.map((item) => `  ${item.id} ${item.kind}: ${item.text}${item.ref ? ` [${item.ref}${item.refRevision ? `@${item.refRevision}` : ""}]` : ""} (${item.by.surface})${item.conflicts ? ` ⚠ ${item.conflicts.length} conflicting value(s)` : ""}`),
        ...(view.plan ? [`Draft Plan ${view.plan.id}: ${view.plan.steps.length} step(s); still a draft, nothing starts from here`] : []),
        ...(view.changes ? [`${view.changes.length} change(s) since revision ${options.since}`] : [])
      ]);
    })());

  where(draft.command("submit").description("Change the draft: ops is a JSON list of {op:add,kind,text,ref?,refRevision?}, {op:edit,id,…}, {op:remove,id} or {op:title,text}")
    .requiredOption("--request-id <id>", "Retry-safe id: the same id and content replays; new content needs a new id")
    .requiredOption("--base <revision>", "The draft revision you last read")
    .requiredOption("--by <surface>", "claude, codex or opencode (the operator writes through the Operator app)")
    .option("--name <label>", "A short label for who changed it")
    .option("--ops <json>", "The ops, as JSON")
    .option("--ops-file <file>", "Read the ops from a JSON file")
    .option("--private", "A private turn: checked, never stored"))
    .action((options: Where & { requestId: string; base: string; by: string; name?: string; ops?: string; opsFile?: string; private?: boolean }) => run(() => {
      // The CLI is the coding agents' surface: writing as the operator (and so
      // under the operator's consent) happens only in the Operator app.
      if (!CLI_DRAFT_SURFACES.includes(options.by)) throw new Error(`--by must be one of ${CLI_DRAFT_SURFACES.join(", ")}; the operator changes the draft in the Operator app.`);
      if ((options.ops === undefined) === (options.opsFile === undefined)) throw new Error("Give the ops with --ops or --ops-file (one of them).");
      const ops = JSON.parse(options.ops ?? readFileSync(path.resolve(options.opsFile as string), "utf8")) as unknown;
      const { slug } = resolve(options);
      const receipt = api(options).drafts.submit(slug, {
        requestId: options.requestId,
        baseRevision: Number(options.base),
        by: { surface: options.by as never, ...(options.name ? { name: options.name } : {}) },
        ops: ops as never,
        private: options.private === true
      });
      print(options, receipt, () => [
        `${receipt.outcome}${receipt.replayed ? " (replayed)" : ""}: ${slug} draft ${receipt.revision === null ? `unchanged at revision ${receipt.headRevision}` : `revision ${receipt.revision}`}`,
        ...receipt.itemIds.filter((id): id is string => id !== null).map((id) => `  ${id}`),
        ...receipt.conflicts.map((c) => `  kept "${c.kept}", preserved "${c.preserved}" (${c.itemId ?? "title"} ${c.field})`),
        ...receipt.nonActions
      ]);
    })());

  common(draft.command("consent <slug> <scope> <state>").description("The operator turns draft capture on or off for a Project: scope operator (the Operator app) or agents (coding agents); off keeps nothing new. Turning it on takes the operator's own terminal or the Operator app"))
    .action((slug: string, scope: string, state: string, options: Opts) => run(() => {
      // Anyone may turn capture off. Turning it on is the operator's choice, so a
      // coding agent (no interactive terminal) can't consent for itself.
      if (state === "on" && !(process.stdin.isTTY && process.stdout.isTTY)) {
        throw new Error("Turning draft capture on takes the operator's own terminal or the Operator app (POST /api/v1/drafts/consent); a coding agent can't consent for itself.");
      }
      const view = api(options).drafts.setConsent(slug, scope as never, state as never, "cli");
      print(options, view.consent, () => [`${slug}: capture from the Operator app ${view.consent.operator ?? "not asked"}, from coding agents ${view.consent.agents ?? "not asked"}.`]);
    })());
}

/**
 * `arcadia loop vision …`: the operator's declared portfolio vision and one
 * per Project (src/loop/visions.ts). Anyone may read. Declaring or revising
 * takes the operator's own terminal: a coding agent can't declare a vision
 * for them. Nothing here approves, starts or reprioritizes work.
 */
function registerVisionCommands(loop: Command, common: (command: Command) => Command): void {
  const vision = loop.command("vision").description("The operator's own portfolio vision and per-Project visions (read by anyone; written only from the operator's terminal)");
  type Scoped = Opts & { project?: string; portfolio?: boolean };
  const scoped = (command: Command) => common(command)
    .option("--project <slug>", "A Project's vision")
    .option("--portfolio", "The portfolio vision");
  const scopeOf = (options: Scoped): VisionScope => {
    if (Boolean(options.project) === Boolean(options.portfolio)) throw new Error("Name one scope: --project <slug> or --portfolio.");
    return options.portfolio ? { kind: "portfolio" } : { kind: "project", slug: options.project as string };
  };
  const operatorOnly = () => {
    if (!(process.stdin.isTTY && process.stdout.isTTY)) throw new Error("Declaring or revising a vision takes the operator's own terminal; a coding agent can't declare one for them.");
  };
  const textOf = (options: { text?: string; textFile?: string }) => options.textFile !== undefined ? readFileSync(path.resolve(options.textFile), "utf8") : options.text;
  const lines = (view: VisionView): string[] => [
    `${view.scope.kind === "portfolio" ? "Portfolio" : view.scope.slug} vision: ${view.declared ? `revision ${view.revision}` : "not declared"}${view.consent !== undefined ? ` (capture ${view.consent ?? "not asked"})` : ""}`,
    ...(view.current ? [`  ${view.current.text}`, `  by ${view.current.by.surface}${view.current.by.name ? ` (${view.current.by.name})` : ""} via ${view.current.source} at ${view.current.at}${view.current.shareable ? ", shareable" : ""}`] : []),
    ...(view.revisions.length > 1 ? [`  ${view.revisions.length - 1} earlier revision(s) kept`] : [])
  ];

  scoped(vision.command("show", { isDefault: true }).description("Show a vision and its revisions; with --portfolio also the shareable Project visions"))
    .action((options: Scoped) => run(() => {
      if (!options.project && !options.portfolio) options.portfolio = true;
      const scope = scopeOf(options);
      const loopApi = api(options);
      if (scope.kind === "portfolio") {
        const view = loopApi.visions.portfolio();
        print(options, view, () => [...lines(view), ...view.contributions.map((c) => `  ${c.project} (shared, revision ${c.revision}): ${c.text}`)]);
      } else {
        const view = loopApi.visions.view(scope);
        print(options, view, () => lines(view));
      }
    })());

  const writer = (name: string, description: string) => scoped(vision.command(name).description(description))
    .requiredOption("--request-id <id>", "Retry-safe id: the same id and content replays; new content needs a new id")
    .option("--text <words>", "The vision, in the operator's own words")
    .option("--text-file <file>", "Read the words from a file")
    .option("--name <label>", "A short label for who wrote it")
    .option("--shareable <yesNo>", "Project only: yes lets the portfolio show it; no keeps it in the Project")
    .option("--cites <slugs>", "Portfolio only: comma-separated Projects whose shareable visions this draws on");
  type WriteOptions = Scoped & { requestId: string; text?: string; textFile?: string; name?: string; shareable?: string; cites?: string };
  const visionWrite = (options: WriteOptions) => ({
    requestId: options.requestId,
    by: { surface: "operator" as const, ...(options.name ? { name: options.name } : {}) },
    source: "cli",
    ...(options.shareable === undefined ? {} : { shareable: options.shareable === "yes" ? true : options.shareable === "no" ? false : (() => { throw new Error("--shareable is yes or no."); })() }),
    ...(options.cites === undefined ? {} : { cites: options.cites.split(",").map((s) => s.trim()).filter(Boolean) })
  });

  // ---- The vision trace (src/loop/visionTrace.ts): derived views and the append-only ledger. ----
  type TraceOptions = Opts & { workspace?: string; project?: string };
  const recovered = (options: TraceOptions): VisionRecovery => {
    const { workspacePath } = resolveReadyWorkspace(options.workspace);
    const d = ARCADIA_VISION_SOURCES;
    // The recorded Arcadia sources; another Project's are read with `agent-ask vision --project …` first.
    return withReadOnlyDatabase(workspacePath, (db) => recoverVision(db, { project: options.project ?? d.project, flow: d.flow, board: d.board, lessonId: d.lessonId }));
  };
  const traceCommand = (name: string, description: string) => common(vision.command(name).description(description))
    .option("--workspace <path>", "Workspace whose recorded Asks are read (read-only)")
    .option("--project <slug>", "Project whose intentions are traced", ARCADIA_VISION_SOURCES.project);

  traceCommand("trace", "Each intention F01–F14: milestone, rationale, owner, Plan steps, next step or deferral, stages, wins and proof; read-only")
    .action((options: TraceOptions) => run(() => {
      const view = api(options).visionTrace(recovered(options));
      print(options, view, () => [
        ...view.m0.waiting.map((id) => `${id} waiting on M0 · ${view.m0.unmet}`),
        ...view.intentions.map((it) => `${it.id} ${it.milestone} ${it.stage} · owner ${it.owner} · next ${it.next.kind === "step" ? `${it.next.task} (${it.next.persona})` : it.next.kind === "deferred" ? `deferred until ${it.next.wake.kind}${it.next.due ? " (due)" : ""}: ${it.next.reason}` : it.next.kind === "disposed" ? `${it.next.disposition}${it.next.into ? ` into ${it.next.into}` : ""}` : it.next.kind === "proof" ? `${it.next.stage} not shown yet (${it.next.owner})${it.next.answer ? ` · operator: ${it.next.answer}` : ""}` : it.next.kind}${it.regression ? " · REGRESSION open" : ""}`),
        ...view.problems.map((p) => `! ${p.code} ${p.ref} → ${p.owner}: ${p.message}`),
        `${view.intentions.length} intentions, ${view.problems.length} problem(s); read-only, creates no work.`
      ]);
    })());

  common(vision.command("synthesis").description("Portfolio aspirations, the Projects linked to them, and the suggested synthesis with citations; read-only"))
    .action((options: Opts) => run(() => {
      const loopApi = api(options);
      const trace = loopApi.portfolioTrace();
      const synthesis = loopApi.visionSynthesis();
      print(options, { trace, synthesis }, () => [
        ...trace.aspirations.map((a) => `${a.id}: ${a.text}${a.noContribution ? " (no contribution yet)" : ` ← ${a.contributions.map((c) => `${c.project} ${c.milestone} ${c.stance} [${c.sourceRevision}]`).join("; ")}`}`),
        ...trace.projects.filter((p) => p.standalone).map((p) => `${p.project} stands alone: ${p.standalone!.reason}`),
        ...synthesis.suggested.map((s) => `${s.id} ${s.kind} [${s.status}] ${s.text}${s.choice?.text ? ` → operator: ${s.choice.text}` : ""}`),
        ...(trace.suppressed || synthesis.suppressed ? [`${synthesis.suppressed} revoked contribution(s) suppressed.`] : []),
        "Suggestions change nothing until the operator adopts, edits or dismisses one."
      ]);
    })());

  traceCommand("record", "Record one ledger entry (evidence, deferral, review; operator-only: aspiration, link, choice and the rest)")
    .requiredOption("--request-id <id>", "Retry-safe id: the same id and content replays")
    .requiredOption("--entry <json>", "The entry as JSON, e.g. '{\"kind\":\"evidence\",\"intention\":\"F01\",\"stage\":\"reachable\",\"ref\":\"https://…\"}'")
    .option("--agent <surface>", "Record as this coding agent (claude, codex or opencode) instead of the operator")
    .option("--name <label>", "A short label for who recorded it")
    .action((options: TraceOptions & { requestId: string; entry: string; agent?: string; name?: string }) => run(() => {
      const input = JSON.parse(options.entry) as LedgerInput & { sourceRevision?: string };
      // --agent names only a coding agent; the operator surface comes from the terminal check alone.
      const surface = ledgerSurface(options.agent);
      if (surface === "operator") operatorOnly();
      if ((input.kind === "evidence" || input.kind === "recognized") && !input.sourceRevision) {
        // Evidence is checked against the source as it reads now.
        input.sourceRevision = recovered(options).sources.flow.readFrom?.fingerprint ?? "";
      }
      const receipt = api(options).recordVision(input, { requestId: options.requestId, by: { surface, ...(options.name ? { name: options.name } : {}) } });
      print(options, receipt, () => [`${receipt.entry} recorded${receipt.replayed ? " (replayed)" : ""}; no vision, Plan, task, priority or permission changed.`]);
    })());

  writer("declare", "Declare a vision for the first time")
    .action((options: WriteOptions) => run(() => {
      operatorOnly();
      const text = textOf(options);
      if (text === undefined) throw new Error("Give the words with --text or --text-file.");
      const receipt = api(options).visions.declare(scopeOf(options), { ...visionWrite(options), text });
      print(options, receipt, () => [`${receipt.outcome}${receipt.replayed ? " (replayed)" : ""}: revision ${receipt.headRevision}`, ...receipt.nonActions]);
    })());

  writer("revise", "Revise or correct a vision; earlier revisions are kept")
    .requiredOption("--base <revision>", "The revision you read")
    .option("--corrects <revision>", "Mark this as a correction of that revision")
    .action((options: WriteOptions & { base: string; corrects?: string }) => run(() => {
      operatorOnly();
      const text = textOf(options);
      const receipt = api(options).visions.revise(scopeOf(options), {
        ...visionWrite(options), ...(text === undefined ? {} : { text }), baseRevision: Number(options.base),
        ...(options.corrects === undefined ? {} : { corrects: Number(options.corrects) })
      });
      print(options, receipt, () => [`${receipt.outcome}${receipt.replayed ? " (replayed)" : ""}: revision ${receipt.headRevision}`, ...receipt.nonActions]);
    })());
}

/**
 * Releases that reached customers (src/loop/releases.ts): what each project
 * watches, a read of those public places, and the week's count by product.
 * Nothing here deploys, signs in or writes in a project's repository.
 */
function registerReleaseCommands(loop: Command, common: (command: Command) => Command): void {
  const releases = loop.command("releases").description("Releases that reached customers: recorded from the App Store's public lookup and sites' public addresses");
  const when = (iso: string | null) => iso ? new Intl.DateTimeFormat("en-US", { timeZone: VELOCITY_TIME_ZONE, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "unknown";
  common(releases.command("show", { isDefault: true }).description("Which releases reached customers, by product (default: the last seven days); reads the record only")
    .option("--since <date>", "Start of the window: a day or day and time (read in Pacific time), or an ISO time with its offset"))
    .action((options: Opts & { since?: string }) => run(() => {
      // A bare day is the start of that day where the window is shown, never midnight UTC.
      const since = options.since === undefined ? undefined : zonedInstant(options.since, VELOCITY_TIME_ZONE) ?? undefined;
      if (options.since !== undefined && !since) throw new Error(`--since ${options.since} isn't a date.`);
      const summary = api(options).releases({ since });
      const tracked = summary.projects.filter((project) => project.tracked);
      const unread = (places: { last: { ok: boolean } | null }[]) => places.filter((place) => !place.last?.ok).length;
      print(options, summary, () => [
        tracked.length === 0
          ? "No project says how its releases are recognized yet, so nothing is counted. Set one: arcadia loop releases watch <slug> --app <bundle id> | --site <https address> [--pattern <regex>]"
          : `${summary.count} ${summary.count === 1 ? "release" : "releases"} reached customers from ${when(summary.since)} to ${when(summary.until)} (Pacific).`,
        ...summary.projects.flatMap((project) => !project.tracked ? [`  ${project.title}: not tracked`] : [
          `  ${project.title}: ${project.releases.length}${unread(project.places) ? ` so far (${unread(project.places)} of ${project.places.length} ${project.places.length === 1 ? "place" : "places"} not read, so this may be missing some)` : ""}`,
          ...project.releases.map((entry) => `    ${entry.version} (${entry.channel}), usable ${when(entry.firstUsableAt)}${entry.changes ? `: ${entry.changes.split("\n")[0].slice(0, 100)}` : ""}`),
          ...project.places.filter((place) => !place.last || !place.last.ok).map((place) => `    ${place.channel}: ${place.last ? `couldn't be read at ${when(place.last.at)}: ${place.last.note}` : "not read yet"}`)
        ])
      ]);
    })());
  common(releases.command("weeks").description("This week's releases by product and the four weeks before, and finished work that hasn't reached customers yet, with who it waits on"))
    .action((options: Opts) => run(() => {
      const view = api(options).releaseWeeks();
      const day = (iso: string | null) => iso ? new Intl.DateTimeFormat("en-US", { timeZone: view.timeZone, month: "short", day: "numeric" }).format(new Date(iso)) : "an unknown time";
      const whom = { operator: "you", arcadia: "Arcadia", outside: "someone outside" } as const;
      print(options, view, () => [
        ...view.weeks.flatMap((week, i) => [
          `${i === 0 ? "This week" : `${i} ${i === 1 ? "week" : "weeks"} before`} (${week.from} to ${week.to}): ${week.count} ${week.count === 1 ? "release" : "releases"} reached customers.`,
          ...week.products.flatMap((product) => [
            ...product.releases.map((release) => `  ${product.title} ${release.version}, ${day(release.firstUsableAt)}${release.addedLater ? " (added later)" : ""}: ${release.link}`),
            ...(product.unknown.length > 0 ? [`  ${product.title}: ${product.unknown.length} more ${product.unknown.length === 1 ? "deploy" : "deploys"} can't be judged, so not counted (unknown).`] : [])
          ])
        ]),
        ...(view.notTracked.length > 0 ? [`Not tracked: ${view.notTracked.map((project) => project.title).join(", ")}.`] : []),
        ...view.unread.map((project) => `${project.title} may be missing some: ${project.channels.join(", ")} wasn't read last time.`),
        view.waiting.length === 0 ? "No finished work is waiting to reach customers." : "Finished, not yet with customers:",
        ...view.waiting.map((item) => `  ${item.product}: ${item.title}. Waits on ${whom[item.waitsOn]} since ${day(item.since)}. ${item.why}`)
      ]);
    })());
  common(releases.command("health").description("Show recorded live-product problems")
    .option("--check", "Sample the public release watches before showing the record"))
    .action((options: Opts & { check?: boolean }) => run(async () => {
      const loopApi = api(options);
      const record = options.check ? await loopApi.checkProductHealth() : loopApi.productHealth();
      print(options, record, () => record.problems.length
        ? record.problems.map((problem) => `${problem.project} ${problem.channel}: ${problem.reason} First seen ${problem.firstSeenAt}, confirmed ${problem.confirmedAt}, ${problem.endedAt ? `ended ${problem.endedAt}${problem.endedReason === "watch-removed" ? " (watch removed)" : problem.endedReason === "never-live" ? " (never seen on the App Store)" : ""}` : "ongoing"}.`)
        : ["No confirmed live-product problems recorded."]);
    })());
  common(releases.command("pages <slug>").description("Show or set a product's public customer pages on this host")
    .option("--set <json>", "Replace the list with JSON (use [] to remove all pages)"))
    .action((slug: string, options: Opts & { set?: string }) => run(async () => {
      const loopApi = api(options);
      const settings = options.set === undefined ? loopApi.getProject(slug).settings
        : loopApi.updateSettings(slug, { customerPages: JSON.parse(options.set) });
      const pages = settings.customerPages ?? [];
      print(options, { slug, pages }, () => pages.length ? pages.map((page) => `${page.label} — ${page.url}${page.text ? ` · Text: ${page.text}` : ""}${page.link ? ` · Link: ${page.link}` : ""}`)
        : [`${slug} has no customer pages configured.`]);
    })());
  common(releases.command("usage <slug>").description("Show whether people find, use and buy a product, from this host's reports; or set where those reports are")
    .option("--set <json>", "Replace the product's report sources with JSON (use [] to remove them all)"))
    .action((slug: string, options: Opts & { set?: string }) => run(async () => {
      const loopApi = api(options);
      if (options.set !== undefined) loopApi.updateSettings(slug, { usage: JSON.parse(options.set) });
      const usage = loopApi.productUsage(slug);
      const said = (metric: (typeof usage.lines)[number]["metric"]) => metric.state === "measured"
        ? `${metric.weeks.map((week) => `${week.start}..${week.end} ${week.estimate ? "about " : ""}${week.value ?? "unknown"}${week.count !== undefined ? ` (${week.count})` : ""}`).join(", ")} · ${metric.source}, ${metric.asOf}${metric.stale ? ` · ${metric.stale}` : ""}`
        : metric.state === "unavailable" ? `Unavailable: ${metric.why} (${metric.source}${metric.asOf ? `, ${metric.asOf}` : ""})`
        : `Not connected: ${metric.why}${metric.setup ? ` · To connect (${metric.setup.minutes} min): ${metric.setup.page}, ${metric.setup.access}; key goes in ${metric.setup.keyPlace}${metric.setup.command ? `; then run: ${metric.setup.command}` : ""}` : ""}`;
      const events = usage.events;
      const eventLines = !events ? [] : events.state === "measured"
        ? [`Events ${events.start}..${events.end}: ${events.events.length ? events.events.map((event) => `${event.name} ${event.value ?? "unknown"}`).join(", ") : "none in the report"} · ${events.source}, ${events.asOf}${events.stale ? ` · ${events.stale}` : ""}`]
        : [`Events: ${events.state === "unavailable" ? "Unavailable" : "Not connected"}: ${events.why}`];
      print(options, usage, () => usage.live
        ? [...(usage.counting ? [`Counting: ${usage.counting.label}. ${usage.counting.words}`] : []), ...usage.lines.map((line) => `${line.label}: ${said(line.metric)}`), ...eventLines,
          ...(usage.fullReport ? [`Full daily report${usage.fullReport.day ? ` for ${usage.fullReport.day}` : ""}: in Operator, Customers → Open the full daily report`] : [])]
        : [`${slug} has no live product on this host.`]);
    })());
  common(releases.command("counting [slug]").description("Show whether each live product's visits are counted, checked against the daily report; or set one product's choice")
    .option("--set <json>", 'The product\'s one choice: {"choice":"counted"}, {"choice":"counted-elsewhere","where":"…"} or {"choice":"not-counted","reason":"…"}'))
    .action((slug: string | undefined, options: Opts & { set?: string }) => run(async () => {
      const loopApi = api(options);
      if (options.set !== undefined) {
        if (!slug) throw new Error("Name the product to set its counting choice.");
        loopApi.updateSettings(slug, { counting: JSON.parse(options.set) });
      }
      const { products } = loopApi.siteCounting();
      const shown = slug ? products.filter((product) => product.slug === slug) : products;
      print(options, { products: shown }, () => shown.length ? shown.map((product) => `${product.title}: ${product.counting.label}. ${product.counting.words}`)
        : [slug ? `${slug} has no live product on this host.` : "No live products on this host."]);
    })());
  common(releases.command("check").description("Read each tracked project's App Store listing and public sites once, and record new releases"))
    .action((options: Opts) => run(async () => {
      const report = await api(options).checkReleases();
      print(options, report, () => [
        `Read ${report.results.length} ${report.results.length === 1 ? "place" : "places"}.`,
        ...report.results.map((result) => `  ${result.project} ${result.channel}: ${result.outcome}${result.version ? ` ${result.version}` : ""}${result.note ? ` (${result.note})` : ""}`),
        ...(report.notTracked.length > 0 ? [`Not tracked: ${report.notTracked.join(", ")}.`] : [])
      ]);
    })());
  common(releases.command("import <slug>").description("Add past releases from public evidence, read only: each watched app's App Store version history, and with --deploys a watched site's production deploy checks on GitHub. Each line is marked as added later; running it again adds nothing")
    .option("--since <date>", "Start of the window: a day (Pacific) or an ISO time (default: four weeks ago)")
    .option("--deploys <owner/name>", "The GitHub repository whose production deploy checks show the site's releases")
    .option("--site <url>", "With --deploys: the watched site those deploys serve")
    .option("--branch <name...>", "With --deploys: the branches production deployed from (default main)")
    .option("--check <name>", "With --deploys: the deploy check run's exact name", "Cloudflare Pages")
    .option("--paths <list>", "With --deploys: comma-separated paths whose change is what a visitor gets, like site/,public/")
    .option("--dry-run", "Say what it would add, and write nothing"))
    .action((slug: string, options: Opts & { since?: string; deploys?: string; site?: string; branch?: string[]; check: string; paths?: string; dryRun?: boolean }) => run(async () => {
      const since = options.since === undefined ? new Date(Date.now() - 28 * 86_400_000) : zonedInstant(options.since, VELOCITY_TIME_ZONE);
      if (!since) throw new Error(`--since ${options.since} isn't a date.`);
      if ((options.site !== undefined || options.paths !== undefined || options.branch !== undefined) && options.deploys === undefined) throw new Error("--site, --branch and --paths go with --deploys.");
      if (options.deploys !== undefined && (options.site === undefined || options.paths === undefined)) throw new Error("--deploys needs --site (the watched site) and --paths (what a visitor gets).");
      const deploys = options.deploys === undefined ? undefined : {
        repo: options.deploys, site: options.site!, check: options.check, branches: options.branch ?? ["main"],
        paths: options.paths!.split(",").map((part) => part.trim()).filter(Boolean)
      };
      const report = await api(options).importPastReleases(slug, { since, deploys, dryRun: options.dryRun }, { app: appStoreLookup, page: publicSiteReader, github: ghJson });
      const added = report.lines.filter((line) => line.outcome === "added");
      const count = (kind: string) => added.filter((line) => line.kind === kind).length;
      print(options, report, () => [
        `${report.dryRun ? "Would add" : "Added"} ${added.length} of ${report.lines.length} past ${report.lines.length === 1 ? "line" : "lines"} found from ${when(report.since)} to ${when(report.until)} (Pacific): ${count("release")} counted as releases, ${count("unchanged")} deploys that changed nothing a visitor gets, ${count("unknown")} unknown.`,
        ...report.lines.map((line) => `  ${line.outcome === "already" ? "already recorded" : line.kind} ${line.channel} ${line.version.length === 40 ? line.version.slice(0, 7) : line.version}, live ${when(line.at)}: ${line.saw}`)
      ]);
    })());
  common(releases.command("watch <slug>").description("Show or set how a project's releases are recognized")
    .option("--app <bundleId>", "Its App Store app, by public bundle id")
    .option("--country <cc>", "The App Store country to read (default us)")
    .option("--site <url>", "A public https address of its website")
    .option("--pattern <regex>", "With --site: a regular expression whose first (group) is the version the page serves (a new site with none: the page itself is compared, leaving out what changes on every visit)")
    .option("--no-pattern", "With --site: drop the site's version pattern and compare the page itself")
    .option("--clear", "Stop tracking this project's releases"))
    .action((slug: string, options: Opts & { app?: string; country?: string; site?: string; pattern?: string | false; clear?: boolean }) => run(() => {
      const loopApi = api(options);
      let watches = loopApi.getProject(slug).settings.releases ?? [];
      if (options.clear) watches = [];
      if (options.pattern !== undefined && options.site === undefined) throw new Error("--pattern goes with --site.");
      if (options.country !== undefined && options.app === undefined) throw new Error("--country goes with --app.");
      // A place already watched is replaced (a new country or pattern), never listed twice.
      const put = (watch: ReleaseWatch) => { watches = [...watches.filter((had) => channelOf(had) !== channelOf(watch)), watch]; };
      if (options.app !== undefined) put({ kind: "app-store", bundleId: options.app, ...(options.country ? { country: options.country } : {}) });
      if (options.site !== undefined) {
        put(siteWatch(watches, options.site, options.pattern));
      }
      const changed = options.clear || options.app !== undefined || options.site !== undefined;
      const settings = changed ? loopApi.updateSettings(slug, { releases: watches }) : loopApi.getProject(slug).settings;
      const now = settings.releases ?? [];
      print(options, { slug, releases: now }, () => now.length === 0 ? [`${slug}: not tracked.`] : [
        `${slug} releases are recognized from:`,
        ...now.map((watch) => watch.kind === "app-store" ? `  the App Store app ${watch.bundleId} (${watch.country ?? "us"})` : (watch.version !== undefined ? `  ${watch.url}, version found by /${watch.version}/` : `  ${watch.url}, by what the page serves (tokens and times left out)`))
      ]);
    })());
}
