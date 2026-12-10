/**
 * `arcadia loop …`: the simplified production loop's CLI. Thin: every verb
 * calls LoopApi. The loop does nothing unless ARCADIA_LOOP=1 and
 * `arcadia loop enable` have both been set; `arcadia loop off` stops starts.
 */
import path from "node:path";
import type { Command } from "commander";
import { LoopApi } from "../loop/api.js";
import { isPersona } from "../loop/model.js";
import { githubMergeCheck } from "../loop/github.js";
import { discordDigestNotifier } from "../loop/notify.js";
import { OPERATOR_PING_CHANNEL_PATTERN } from "../ping/operatorPing.js";
import { runLoopTimer, summarizeTick } from "../loop/timer.js";
import type { TickDeps } from "../loop/tick.js";
import { CliWorkerLauncher } from "../loop/workers.js";
import type { PlanStatus } from "../loop/types.js";
import { resolveWorkspace } from "../workspace/resolve.js";

export const LOOP_STATE_ENV = "ARCADIA_LOOP_STATE";

export function resolveLoopStateDir(explicit: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  if (explicit) return path.resolve(explicit);
  if (env[LOOP_STATE_ENV]) return path.resolve(env[LOOP_STATE_ENV]);
  const workspace = resolveWorkspace({ env }).workspacePath;
  if (!workspace) throw new Error(`No workspace resolved: pass --state <dir> or set ${LOOP_STATE_ENV}.`);
  return path.join(workspace, "loop");
}

type Opts = { state?: string; json?: boolean };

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

  common(loop.command("plan <slug> <planId> <status>").description("Set a plan's status: draft, approved, paused or done"))
    .action((slug: string, planId: string, status: string, options: Opts) => run(() => {
      if (!["draft", "approved", "paused", "done"].includes(status)) throw new Error(`Unknown plan status ${status}.`);
      const plan = api(options).setPlanStatus(slug, planId, status as PlanStatus);
      print(options, plan, () => [`Plan ${plan.id} is ${plan.status}.`]);
    })());

  common(loop.command("task <slug> <planId> <title>").description("Add a task with criteria to a plan")
    .requiredOption("--accept <criterion...>", "Acceptance criteria").option("--persona <persona>").option("--after <taskId...>"))
    .action((slug: string, planId: string, title: string, options: Opts & { accept: string[]; persona?: string; after?: string[] }) => run(() => {
      if (options.persona && !isPersona(options.persona)) throw new Error(`Unknown persona ${options.persona}.`);
      const task = api(options).addTask(slug, { planId, title, acceptance: options.accept, persona: options.persona as never, dependsOn: options.after });
      print(options, task, () => [`Task ${task.id}: ${task.title}`]);
    })());

  common(loop.command("cards").description("List decision cards").option("--all", "Include answered and informational cards").option("--project <slug>"))
    .action((options: Opts & { all?: boolean; project?: string }) => run(() => {
      const cards = api(options).listCards({ open: !options.all, project: options.project, limit: 50 });
      print(options, cards, () => cards.length === 0 ? ["No cards waiting."] : cards.flatMap((card) => [
        `${card.id} [${card.kind}] ${card.project}: ${card.title}`,
        ...card.options.map((option) => `    ${option.id}${option.id === card.recommended ? " (recommended)" : ""}: ${option.label} - ${option.consequence}`)
      ]));
    })());

  common(loop.command("answer <cardId> [optionId]").description("Answer a decision card").option("--note <text>"))
    .action((cardId: string, optionId: string | undefined, options: Opts & { note?: string }) => run(() => {
      const card = api(options).answerCard(cardId, { optionId: optionId ?? null, note: options.note });
      print(options, card, () => [`Answered ${card.id}.`]);
    })());

  common(loop.command("reset <slug> <taskId> <to>").description("Move a stuck, running or failed task back to ready, or skip it (to: ready or skipped)"))
    .action((slug: string, taskId: string, to: string, options: Opts) => run(async () => {
      if (to !== "ready" && to !== "skipped") throw new Error("to must be ready or skipped.");
      const loopApi = api(options);
      const task = await loopApi.resetTask(slug, taskId, to, new CliWorkerLauncher({ runsDir: path.join(loopApi.store.stateDir, "runs") }));
      print(options, task, () => [`Task ${task.id} is ${task.status}.`]);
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

  common(loop.command("tick").description("Run one pass: record finished workers, start the next ready tasks, batch cards")
    .option("--provider <provider>", "claude, codex or opencode: the provider the worker command spends against, checked by the spend guard", "claude")
    .option("--worker <shell>", "Worker shell command; the brief arrives on stdin (default: claude -p)"))
    .action((options: Opts & { provider: string; worker?: string }) => run(async () => {
      const loopApi = api(options);
      const report = await loopApi.tick(tickDeps(loopApi, options));
      print(options, report, () => [
        `Tick: ${report.gate}${report.reason ? ` (${report.reason})` : ""}`,
        ...report.projects.map((p) => `  ${p.project}: polled ${p.polled.length}; ${p.started ? `started ${p.started.taskId} as ${p.started.persona}` : `started nothing (${p.skipped ?? "no reason"})`}`),
        ...(report.batch ? [report.batch.headline] : [])
      ]);
    })());

  common(loop.command("serve").description("Run a tick every few minutes until stopped. Does nothing while the loop is off; safe to leave running")
    .option("--every <minutes>", "Minutes between ticks", "10")
    .option("--provider <provider>", "claude, codex or opencode: the provider the worker command spends against", "claude")
    .option("--worker <shell>", "Worker shell command; the brief arrives on stdin (default: claude -p)"))
    .action((options: Opts & { every: string; provider: string; worker?: string }) => run(async () => {
      const every = Number(options.every);
      if (!Number.isFinite(every) || every < 1 || every > 1440) throw new Error("--every must be a number of minutes from 1 to 1440.");
      const loopApi = api(options);
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      process.stdout.write(`Loop timer: a tick every ${options.every} minutes. ${summarizeTick({ gate: loopApi.status().gate.state, reason: null, projects: [], batch: null })}\n`);
      // Each tick re-reads config, so `loop discord`, `loop enable` and `loop off` take effect without a restart.
      await runLoopTimer({
        intervalMinutes: every,
        tick: () => loopApi.tick(tickDeps(loopApi, options)),
        log: (line) => process.stdout.write(`${line}\n`),
        signal: controller.signal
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
      print(options, next, () => [`Discord digest is ${onOrOff}${next.discord.channel ? ` (channel ${next.discord.channel})` : ""}.${next.appUrl ? ` Links open ${next.appUrl}.` : " Set --app-url so links open the app."}`]);
    })());
}

/** What every tick needs: a fresh worker launcher, the merge check, and the Discord digest when it is on. */
function tickDeps(loopApi: LoopApi, options: { provider: string; worker?: string }): Omit<TickDeps, "store" | "env" | "now"> {
  const command = options.worker ? ["sh", "-c", options.worker] : undefined;
  const launcher = new CliWorkerLauncher({ runsDir: path.join(loopApi.store.stateDir, "runs"), command });
  const config = loopApi.store.readConfig();
  let notify: TickDeps["notify"];
  if (config.discord.enabled) {
    try {
      const workspace = resolveWorkspace({}).workspacePath;
      if (!workspace) throw new Error("no workspace path");
      notify = discordDigestNotifier(workspace, config.discord, config.appUrl);
    } catch (error) {
      // Workers and merge checks still run; only the ping is skipped.
      process.stderr.write(`Discord digest is on but no workspace resolved (${(error as Error).message}), so this tick sends no ping.\n`);
    }
  }
  return { launcher, provider: options.provider, mergeCheck: githubMergeCheck, notify };
}
