/**
 * Worker launchers. A worker is a fresh coding-agent process, started in its
 * own git worktree, that reads its brief and ends by printing one JSON
 * outcome line (see personas.ts "How to finish").
 *
 * State lives on disk under runsDir/<workerId>/ so any later tick, in any
 * process, can poll it:
 *   brief.md     the brief
 *   out.log      stdout and stderr
 *   exit         the exit code, written when the process ends
 */
import { inlineWorkerOutcome, parseWorkerOutcome, repairedWorkerOutcome } from "./outcome.js";

export { parseWorkerOutcome, repairedWorkerOutcome } from "./outcome.js";import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { agentIdentityEnvironment, resolveAgentIdentity } from "../codingAgents/agentIdentity.js";
import { billingUnsetArgs } from "../spend/spendGuard.js";
import { lastBusy, readProcesses, type ReadProcesses } from "./busy.js";
import { artifactsEnabled, WORKER_ARTIFACTS_DIR_ENV } from "./artifacts.js";
import { repoFromRemote } from "./bug.js";
import { contributionOf } from "./contribution.js";
import { newId } from "./model.js";
import { claudeHarness, claudeWorkerCommand } from "./harness/claude.js";
import { BROWSER_FILE } from "./harness/codex.js";
import { harnessById } from "./harness/index.js";
import { usageResetAt } from "./harness/limits.js";
import { resolveChoice, type ResolvedChoice } from "./harness/models.js";
import { cleanAllowTools, DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY, SCHEDULED_WORKER_READS } from "./harness/policy.js";
import type { HarnessAdapter } from "./harness/types.js";
import type { AgentRouter } from "./agents.js";
import { readContextWatch, watchContext } from "./contextWatch.js";
import { CLAUDE_FIXED_SHELL_DIRECTORY, listNotes, notesDirOf, workerNotesEnabled } from "./notes.js";
import { launchFallback, type BriefFallback } from "./briefScope.js";
import { activePlugins, connectionsFor, type PluginHost, WORKER_RUN_ENV } from "./plugins.js";
import { asksDirOf, readAsks, workerAsksEnabled, workerAutoMode } from "./permit.js";
import { processAlive } from "./store.js";
import { freshBase } from "./syncMain.js";
import { launchStartup, permissionPins, type DispatchStamp } from "./startupTelemetry.js";
import { sampleAttempt } from "./startupSample.js";
import { HANDOFF_INSTRUCTIONS, permitEffects, saveWorkerHandoff, type WorkerHandoffInput } from "./workerHandoff.js";
import type { AttemptRanOn, AttemptUsage, WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "./types.js";

export { cleanAllowTools, DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY } from "./harness/policy.js";
export { AUTO_MODE_MIN_CLAUDE, claudeKnowsAutoMode, claudeVersionAtLeast, defaultWorkerCommand } from "./harness/claude.js";

/** A run folder with no pid file this long after it was made never started its process. */
const START_GRACE_MS = 60_000;
const HANDOFF_RECEIPT_MS = 120_000;
/** A git step under the tick lock that takes longer than this is stuck: fail it rather than hold every project. */
const GIT_TIMEOUT_MS = 120_000;
const execFileAsync = promisify(execFile);

export interface CliLauncherOptions {
  runsDir: string;
  /**
   * The coding-agent harness workers run on (src/loop/harness/). Default:
   * Claude Code. Its adapter builds the command and enforces the worker
   * policy; a run whose guard isn't in effect is refused.
   */
  harness?: HarnessAdapter;
  /** Picks the harness for each worker from the operator's setting (agents.ts); `harness` is then only the default. */
  agents?: AgentRouter;
  /**
   * A custom agent command instead of a harness; the brief arrives on stdin.
   * It gets no flags added and no guard, asks, notes or resume. The CLI only
   * passes one with ARCADIA_ALLOW_UNGUARDED_WORKER=1.
   */
  command?: string[];
  /** Create a git worktree per worker (default true). */
  worktree?: boolean;
  env?: NodeJS.ProcessEnv;
  /**
   * The Git author and committer the worker commits as, set on its process
   * tree (docs/agent-guidance/git-identity.md), so its commits never carry the
   * operator's name. Default: the harness's builder identity at the heavy
   * tier (Claude Code: Claudia Atlas; Codex: Cody Atlas). null sets nothing.
   */
  identity?: { agent: string; tier: string } | null;
  /** Where this host's plugins are kept: a worker gets the connections of the ones on for its project (plugins.ts). Absent, none. */
  plugins?: PluginHost;
  /** Reads the host's processes for the busy check (busy.ts). Default: ps. */
  readProcesses?: ReadProcesses;
}

export class CliWorkerLauncher implements WorkerLauncher {
  readonly name = "cli";
  readonly harness: HarnessAdapter;
  readonly agents?: AgentRouter;
  private readonly identityEnv: Record<string, string>;

  constructor(private readonly options: CliLauncherOptions) {
    this.harness = options.harness ?? claudeHarness;
    this.agents = options.agents;
    // Resolved up front: an unknown identity refuses the launcher instead of falling back to the operator's.
    this.identityEnv = this.identityFor(this.harness);
  }

  private identityFor(harness: HarnessAdapter): Record<string, string> {
    const identity = this.options.identity === undefined ? { agent: harness.identityAgent, tier: "heavy" } : this.options.identity;
    return identity ? agentIdentityEnvironment(resolveAgentIdentity(identity.agent, identity.tier)) : {};
  }

  agentOf(handle: WorkerHandle): string | null {
    const dir = path.join(this.options.runsDir, handle.id);
    return this.options.command || !/^[A-Za-z0-9_-]+$/.test(handle.id) || !existsSync(dir) ? null : this.harnessOf(dir).id;
  }

  /** The provider the spend guard checks for these workers. */
  get spendProvider(): string {
    return this.harness.spendProvider;
  }

  /**
   * The Claude Code command a task's worker runs, pinned to a session id
   * (fresh, or the one it resumes); a custom command gets no flags added.
   * Kept for callers and tests that read the Claude command directly.
   */
  commandFor(task: Pick<WorkerStartRequest["task"], "allowTools">, session?: { id: string; resume: boolean }, extra: readonly string[] = [], extraDeny: readonly string[] = [], auto = false): string[] {
    if (this.options.command) return this.options.command;
    return claudeWorkerCommand(cleanAllowTools(task.allowTools), session ?? null, extra, extraDeny, auto);
  }

  /** The folder a running worker takes the operator's notes from (notes.ts), or null when it can't take notes. */
  notesDir(handle: WorkerHandle): string | null {
    if (this.options.command || !/^[A-Za-z0-9_-]+$/.test(handle.id) || !this.harnessOf(path.join(this.options.runsDir, handle.id)).capabilities.notes) return null;
    const dir = notesDirOf(path.join(this.options.runsDir, handle.id));
    return existsSync(dir) ? dir : null;
  }

  /** The folder a worker's permission questions are written to (permit.ts), or null when it has none. */
  asksDir(handle: WorkerHandle): string | null {
    if (this.options.command || !/^[A-Za-z0-9_-]+$/.test(handle.id) || !this.harnessOf(path.join(this.options.runsDir, handle.id)).capabilities.asks) return null;
    const dir = asksDirOf(path.join(this.options.runsDir, handle.id));
    return existsSync(dir) ? dir : null;
  }

  /** The worktree a worker ran in, or null when it is gone or worktrees are off. */
  worktreeOf(workerId: string): string | null {
    // A resumed worker ran in the worktree of the worker it continued: follow meta.json's "resumes" back to it.
    let id: string | null = workerId;
    for (let hops = 0; id && hops < 20; hops += 1) {
      if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
      const dir = path.join(this.options.runsDir, id, "worktree");
      if (existsSync(dir)) return dir;
      const previous: unknown = readMeta(path.join(this.options.runsDir, id))?.resumes;
      id = typeof previous === "string" ? previous : null;
    }
    return null;
  }

  saveHandoff(input: WorkerHandoffInput): NonNullable<WorkerStartRequest["handoff"]> | null {
    if (this.options.worktree === false || !input.attempt.workerId) return null;
    const workerId = input.attempt.workerId;
    const cwd = this.worktreeOf(workerId);
    if (!cwd) throw new Error(`The working copy for ${workerId} is missing.`);
    const handle = { id: workerId };
    const dir = path.join(this.options.runsDir, workerId);
    const session = this.sessionOf(handle);
    const harness = this.harnessOf(dir);
    const transcript = session ? harness.transcriptOf?.(session, this.options.env ?? process.env) : null;
    let messages: string[] = [];
    if (transcript && harness.session) {
      try {
        messages = harness.session.entries(readFileSync(transcript, "utf8")).flatMap((entry) =>
          entry.kind === "text" && entry.at && Date.parse(entry.at) >= Date.parse(input.attempt.startedAt) ? [entry.text] : []);
      } catch {
        // The saved record names the missing supplement and starts with reconciliation.
      }
    }
    const operatorNotes = input.task.attempts.flatMap((attempt) => {
      if (!attempt.workerId || !/^[A-Za-z0-9_-]+$/.test(attempt.workerId)) return [];
      return listNotes(notesDirOf(path.join(this.options.runsDir, attempt.workerId))).map((note) => ({ ...note, attemptId: attempt.id }));
    }).sort((a, b) => a.id.localeCompare(b.id));
    const saved = saveWorkerHandoff(path.join(path.dirname(cwd), "handoff.json"), cwd, { ...input, operatorNotes }, messages, permitEffects(readAsks(asksDirOf(dir))));
    return { workerId, ...saved };
  }

  contextRequest(handle: WorkerHandle): { at: string; reason: string } | null {
    const dir = path.join(this.options.runsDir, handle.id);
    if (!readMeta(dir)?.contextScope) return null;
    const watch = readContextWatch(dir);
    if (!watch?.sent.save) return null;
    const at = watch.sent.save;
    const size = watch.size;
    const reason = size.kind === "measured" ? `Reached the context line (${size.line.toLocaleString("en-US")} tokens).` : "Reached the context line.";
    return { at, reason };
  }

  handoffOutcome(handle: WorkerHandle): Pick<WorkerOutcome, "usage" | "ranOn"> {
    const dir = path.join(this.options.runsDir, handle.id);
    const usage = this.measuredUsage(dir, handle);
    const ranOn = this.ranOn(handle);
    return { ...(usage ? { usage } : {}), ...(ranOn ? { ranOn } : {}) };
  }

  isolatedBrowser(workerId: string): boolean {
    if (!/^[A-Za-z0-9_-]+$/.test(workerId) || this.options.command) return false;
    try {
      return JSON.parse(readFileSync(path.join(this.options.runsDir, workerId, BROWSER_FILE), "utf8"))?.isolated === true;
    } catch {
      return false;
    }
  }

  shellStartsInWorktree(workerId: string): boolean {
    if (!/^[A-Za-z0-9_-]+$/.test(workerId) || this.options.command) return false;
    const dir = path.join(this.options.runsDir, workerId);
    if (this.harnessOf(dir).id !== "claude") return false;
    try {
      const settings = JSON.parse(readFileSync(path.join(dir, "settings.json"), "utf8"));
      return settings?.env?.[CLAUDE_FIXED_SHELL_DIRECTORY] === "1";
    } catch {
      return false;
    }
  }

  canResume(resume: NonNullable<WorkerStartRequest["resume"]>): string | null {
    if (this.options.command) return "This host runs a custom worker command, which can't resume a session.";
    const ranOn = harnessById(this.agentOf({ id: resume.workerId ?? "" }) ?? this.harness.id);
    if (!ranOn.capabilities.resume) return `${ranOn.label} workers can't resume a session.`;
    if (!this.agents && resume.workerId && /^[A-Za-z0-9_-]+$/.test(resume.workerId) && existsSync(path.join(this.options.runsDir, resume.workerId))) {
      // A session belongs to the harness that ran it.
      const earlier = this.harnessOf(path.join(this.options.runsDir, resume.workerId));
      if (earlier.id !== this.harness.id) return `That session ran on ${earlier.label}, and this host runs ${this.harness.label} workers.`;
    }
    if (this.options.worktree !== false && !(resume.workerId && this.worktreeOf(resume.workerId))) return "The earlier worker's folder is gone, so its session can't be resumed.";
    return null;
  }

  /** The session a worker's harness named for itself (Codex), once it has started; the pinned id otherwise. */
  sessionOf(handle: WorkerHandle): string | null {
    if (this.options.command || !/^[A-Za-z0-9_-]+$/.test(handle.id)) return null;
    const dir = path.join(this.options.runsDir, handle.id);
    const pinned = readMeta(dir)?.sessionId;
    if (typeof pinned === "string") return pinned;
    // Read with the harness that ran it, whichever this launcher starts now.
    return this.harnessOf(dir).sessionIdOf?.(dir) ?? null;
  }

  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    if (request.handoff?.context) {
      const adopted = this.findByAttempt(request.attemptId);
      if (adopted) return adopted;
    }
    const resume = request.resume;
    if (request.task.scheduleId && this.options.command) throw new Error("Scheduled work needs a worker harness with Arcadia's approval guard.");
    if (resume && this.options.command) throw new Error("This host runs a custom worker command, which can't resume a session.");
    const base = this.options.env ?? process.env;
    // A resumed session stays on the harness that ran it; a fresh worker runs on the one asked for.
    const agent = (resume && this.agents ? this.agentOf({ id: resume.workerId ?? "" }) : null) ?? request.agent;
    const harness = agent ? harnessById(agent) : this.harness;
    if (request.handoff?.context && !this.agents && harness.id !== this.harness.id) throw new Error("The host's configured worker changed.");
    if (!this.options.command) {
      if (harness.requiresOptIn && !this.agents?.optedIn(harness.id)) {
        throw new Error(`${harness.label} workers must be enabled in Settings → Coding agents and started through that setting.`);
      }
      const refusal = harness.preflight(base);
      if (refusal) throw new Error(refusal);
      if (resume) {
        const why = this.canResume(resume);
        if (why) throw new Error(why);
      }
    }
    // The model and effort: the task's own over the agent's default in Settings. One the agent doesn't offer is refused, not dropped.
    let choice: ResolvedChoice | undefined;
    if (!this.options.command) {
      const resolved = this.agents ? this.agents.choiceFor(harness.id, request.task.modelChoice) : resolveChoice(harness, request.task.modelChoice);
      if (!resolved.ok) throw new Error(resolved.reason);
      choice = resolved.choice;
    }
    // Resuming runs where the session ran: harnesses keep sessions per working folder.
    let resumeCwd: string | null = null;
    if (request.handoff) {
      resumeCwd = this.worktreeOf(request.handoff.workerId);
      if (!resumeCwd) throw new Error("The stopped worker's working copy is gone.");
      const pid = readPid(path.join(this.options.runsDir, request.handoff.workerId));
      if (pid !== null && (isAlive(pid) || groupAlive(pid))) throw new Error("The predecessor has not stopped.");
    } else if (resume && this.options.worktree !== false) {
      resumeCwd = resume.workerId ? this.worktreeOf(resume.workerId) : null;
      if (!resumeCwd) throw new Error("The earlier worker's folder is gone, so its session can't be resumed.");
    }
    // The launcher pins a fresh session id when the harness takes one; otherwise the harness names it (sessionOf).
    const sessionId = this.options.command ? null : (resume?.sessionId ?? (harness.pinsSessionId ? randomUUID() : null));
    const id = newId("wrk");
    const dir = path.join(this.options.runsDir, id);
    const pluginHost = this.options.plugins && { ...this.options.plugins, env: base };
    const plugins = pluginHost ? activePlugins(pluginHost, request.project.slug) : [];
    const from = request.task.plugin?.id;
    const allowTools = cleanAllowTools(from && !plugins.some((plugin) => plugin.id === from) ? [] : request.task.allowTools);
    const connections = pluginHost && !request.task.scheduleId ? connectionsFor(pluginHost, plugins) : [];
    const autoMode = workerAutoMode(request.project.settings, base);
    const attempt = request.task.attempts?.find((item) => item.id === request.attemptId);
    const contextScope = !this.options.command && this.options.worktree !== false && ["claude", "codex"].includes(harness.id) &&
      attempt?.launchedBy !== "help" && !sampleAttempt(attempt) && workerNotesEnabled(base)
      ? handoffScope(request, { harness: harness.id, choice, allowTools, connections, autoMode, asks: workerAsksEnabled(base), sandbox: base.ARCADIA_CODEX_SANDBOX }) : undefined;
    const receipt = request.handoff?.context ? {
      command: `echo ARCADIA_RECEIVED_${createHash("sha256").update(request.handoff.brief).update(randomUUID()).digest("hex")}`,
      file: path.join(dir, "handoff-received"), by: Math.min(Date.now() + HANDOFF_RECEIPT_MS, request.handoff.deadline ?? Infinity)
    } : undefined;
    if (receipt && receipt.by <= Date.now()) throw new Error("The task reached its original run deadline.");
    if (request.handoff?.context && (!contextScope || readMeta(path.join(this.options.runsDir, request.handoff.workerId))?.contextScope !== contextScope)) {
      throw new Error("The approved task, its worker settings or permissions changed since it started.");
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "brief.md"), request.brief, "utf8");
    writeFileSync(
      path.join(dir, "meta.json"),
      JSON.stringify({ project: request.project.slug, task: request.task.id, attempt: request.attemptId, sessionId, startedAt: new Date().toISOString(), contextScope, confirmBy: receipt?.by, ...(this.options.command ? {} : { harness: harness.id, asked: choice }), ...(request.handoff && resumeCwd ? { resumes: path.basename(path.dirname(resumeCwd)) } : resume ? { resumes: resume.workerId } : {}) }, null, 2),
      "utf8"
    );

    let cwd = request.project.repoPath;
    if (resumeCwd) {
      cwd = resumeCwd;
      if (request.handoff) {
        const fellBack = launchFallback(request, harness.id, !!this.options.command, cwd);
        if (fellBack) useFallback(dir, request, fellBack);
      }
    } else if (this.options.worktree !== false) {
      cwd = path.join(dir, "worktree");
      const branch = `loop/${request.task.id}-${request.attemptId}`;
      // A retry starts where the earlier attempt stopped, when it left commits, so its work isn't redone.
      // Everything else starts from the newest merged code, wherever this checkout happens to stand.
      const base = await freshBase(request.project.repoPath);
      const earlier = request.prior ? priorWork(request.project.repoPath, `loop/${request.task.id}-${request.prior.attemptId}`, base.commit) : null;
      const result = spawnSync("git", ["-C", request.project.repoPath, "worktree", "add", "--no-track", "-b", branch, cwd, earlier?.branch ?? base.commit], { encoding: "utf8", timeout: GIT_TIMEOUT_MS });
      if (result.status !== 0) throw new Error(`git worktree add failed: ${(result.stderr || result.stdout).trim()}`);
      // The task-scoped brief goes out only as it was written: checked at the revision this worker starts on, else the current brief.
      const fellBack = launchFallback(request, harness.id, !!this.options.command, cwd);
      if (fellBack) useFallback(dir, request, fellBack);
      if (earlier) appendFileSync(path.join(dir, "brief.md"), `\n\n${continuationNote(earlier, request.prior?.links ?? [], base)}\n`, "utf8");
    } else {
      const fellBack = launchFallback(request, harness.id, !!this.options.command, cwd);
      if (fellBack) useFallback(dir, request, fellBack);
    }

    if (request.handoff) {
      const file = path.join(dir, "brief.md");
      const confirm = receipt ? `Read the saved handoff below. Before using any other tool, confirm it by calling the shell with exactly this command: ${receipt.command}\n\n` : "";
      writeFileSync(file, `${confirm}${request.handoff.brief}\n\n${readFileSync(file, "utf8")}`, "utf8");
    }
    if (this.options.worktree !== false && !this.options.command) appendFileSync(path.join(dir, "brief.md"), `\n\n${HANDOFF_INSTRUCTIONS}\n`, "utf8");

    // With pictures on, the worker gets a folder of its own to save them in (artifacts.ts), made before the harness sandboxes it.
    const pictures: Record<string, string> = {};
    if (artifactsEnabled(base)) {
      mkdirSync(path.join(dir, "artifacts"), { recursive: true });
      pictures[WORKER_ARTIFACTS_DIR_ENV] = path.join(dir, "artifacts");
    }
    const runMinutes = request.project.settings?.maxRunMinutes ?? 360;
    const deadline = new Date(Math.min(Date.now() + Math.max(1, runMinutes - 5) * 60_000, request.handoff?.deadline ?? Infinity));
    let argv: string[];
    let launchPins = { autoMode: false, scheduled: !!request.task.scheduleId, allowTools: [] as string[], connections: 0 };
    if (this.options.command) {
      argv = this.options.command;
    } else {
      const launch = harness.launch({
        runDir: dir,
        cwd,
        allowTools,
        connections,
        scheduled: !!request.task.scheduleId,
        session: sessionId ? { id: sessionId, resume: !!resume } : null,
        autoMode,
        deadline,
        env: base,
        nodePath: process.execPath,
        choice,
        receipt
      });
      // Every harness runs under the worker policy, or not at all.
      if (!launch.guard) throw new Error(`${harness.label} couldn't set up Arcadia's worker guard on this host, so the worker wasn't started.`);
      argv = launch.argv;
      launchPins = { autoMode: workerAutoMode(request.project.settings, base), scheduled: !!request.task.scheduleId, allowTools: cleanAllowTools(request.task.allowTools), connections: pluginHost && !request.task.scheduleId ? connectionsFor(pluginHost, plugins).length : 0 };
    }
    // Startup telemetry (startupTelemetry.ts): sizes, times and pins only, never the brief's words.
    if (request.startup) recordStartup(dir, cwd, request.startup, launchPins);
    const quoted = argv.map(shellQuote).join(" ");
    const script = `echo $$ > ${shellQuote(path.join(dir, "pid"))}; ${quoted} < ${shellQuote(path.join(dir, "brief.md"))} > ${shellQuote(path.join(dir, "out.log"))} 2>&1; echo $? > ${shellQuote(path.join(dir, "exit"))}`;
    // The child runs with every billing variable removed, the same rule as every Arcadia launcher.
    const identityEnv = harness.id === this.harness.id ? this.identityEnv : this.identityFor(harness);
    const env = { ...base, ...identityEnv, ...pictures, [WORKER_RUN_ENV]: id };
    const child = spawn("env", [...billingUnsetArgs(env), "sh", "-c", script], {
      cwd,
      env,
      detached: true,
      stdio: "ignore"
    });
    // A spawn that fails reports it here, after start returns; with no pid file the next poll fails the attempt.
    child.on("error", () => {});
    child.unref();
    return { id, sessionId };
  }

  async stop(handle: WorkerHandle): Promise<boolean> {
    const dir = path.join(this.options.runsDir, handle.id);
    const pidFile = path.join(dir, "pid");
    // No pid: gone, or a start that never got as far as its process (nothing to stop once the grace is over).
    if (!existsSync(pidFile)) return !existsSync(dir) || neverStarted(dir);
    const pid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
    // The shell may have exited while the agent it ran lives on in its process group.
    if (existsSync(path.join(dir, "exit")) && !groupAlive(pid)) return true;
    return stopProcessGroup(pid);
  }

  lastActivity(handle: WorkerHandle): Date | null {
    const dir = path.join(this.options.runsDir, handle.id);
    if (!existsSync(dir)) return null;
    let latest = 0;
    const consider = (file: string | null) => {
      if (!file) return;
      try {
        latest = Math.max(latest, statSync(file).mtimeMs);
      } catch {
        // Not there (yet).
      }
    };
    // out.log moves when the harness writes as it goes (Codex's event log, a custom command);
    // a harness transcript moves with every message and tool result, headless runs included.
    for (const name of ["meta.json", "pid", "out.log"]) consider(path.join(dir, name));
    // A question waiting on the operator is kept fresh by whoever asks: waiting isn't going quiet.
    for (const ask of readAsks(asksDirOf(dir))) if (ask.answer === null) consider(path.join(asksDirOf(dir), `${ask.id}.json`));
    // A long build writes nothing until it ends, but its process tree uses CPU: busy isn't quiet.
    const pid = readPid(dir);
    if (pid !== null && !existsSync(path.join(dir, "exit"))) {
      try {
        latest = Math.max(latest, lastBusy(dir, pid, Date.now(), this.options.readProcesses ?? readProcesses)?.getTime() ?? 0);
      } catch {
        // No CPU reading: the files alone decide.
      }
    }
    if (this.options.command) return latest > 0 ? new Date(latest) : null;
    const sessionId = this.sessionOf(handle);
    const env = this.options.env ?? process.env;
    const ranOn = this.harnessOf(dir);
    const transcript = sessionId ? ranOn.transcriptOf?.(sessionId, env) ?? null : null;
    consider(transcript);
    if (transcript && sessionId) for (const file of ranOn.activityFiles?.(sessionId, transcript) ?? []) consider(file);
    return latest > 0 ? new Date(latest) : null;
  }

  findByAttempt(attemptId: string): WorkerHandle | null {
    if (!existsSync(this.options.runsDir)) return null;
    for (const entry of readdirSync(this.options.runsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const meta = readMeta(path.join(this.options.runsDir, entry.name));
      if (meta?.attempt === attemptId) return { id: entry.name, sessionId: typeof meta.sessionId === "string" ? meta.sessionId : this.sessionOf({ id: entry.name }) };
    }
    return null;
  }

  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    const dir = path.join(this.options.runsDir, handle.id);
    if (!existsSync(dir)) return { kind: "failed", summary: `Worker ${handle.id} has no run folder.`, retryable: true };
    const exitFile = path.join(dir, "exit");
    const unguarded = this.options.command ? null : this.harnessOf(dir).guardFailure?.(dir) ?? null;
    if (unguarded) {
      if (!(await this.stop(handle))) return null;
      return { kind: "failed", summary: unguarded, retryable: false };
    }
    const confirmBy = readMeta(dir)?.confirmBy;
    if (typeof confirmBy === "number" && !handoffReceived(dir, confirmBy)) {
      if (!existsSync(exitFile) && Date.now() <= confirmBy) return null;
      if (!(await this.stop(handle))) return null;
      return { kind: "failed", summary: "The replacement session did not confirm the saved work in time.", handoffUnconfirmed: true, ...this.handoffOutcome(handle) };
    }
    if (!existsSync(exitFile)) {
      // No exit code yet: still running, unless its shell is gone (reboot, kill) without writing one.
      const pidFile = path.join(dir, "pid");
      if (!existsSync(pidFile)) {
        if (neverStarted(dir)) return { kind: "failed", summary: `Worker ${handle.id} never started its process.`, retryable: true };
        return null;
      }
      const pid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
      if (!isAlive(pid)) {
        // Whatever it started may still be running in its process group: stop that before anything retries.
        if (groupAlive(pid) && !(await stopProcessGroup(pid))) return null;
        return { kind: "failed", summary: `Worker ${handle.id} stopped without an exit code (killed or the host restarted).`, retryable: true,
          ...(this.contextRequest(handle) ? { handoffStopped: true, ...this.handoffOutcome(handle) } : {}) };
      }
      this.watchSize(dir, handle);
      return null;
    }
    const pid = readPid(dir);
    if (pid !== null && groupAlive(pid) && !(await stopProcessGroup(pid))) return null;
    const code = Number.parseInt(readFileSync(exitFile, "utf8").trim(), 10);
    const logFile = path.join(dir, "out.log");
    const output = existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
    // Measured from the agent's own record, never from the worker's outcome line (which can't set it).
    const usage = this.measuredUsage(dir, handle);
    const ranOnRecord = this.ranOn(handle);
    const measured = { ...(usage ? { usage } : {}), ...(ranOnRecord ? { ranOn: ranOnRecord } : {}) };
    const answer = this.options.command ? output : this.harnessOf(dir).outcomeText(dir);
    let outcome = parseWorkerOutcome(answer);
    if (!outcome && code === 0) {
      outcome = inlineWorkerOutcome(answer) ?? repairedWorkerOutcome(answer);
      if (outcome?.kind === "done" && !outcome.links?.some((link) => /\/pull\/\d+\/?$/.test(link))) {
        const cwd = this.worktreeOf(handle.id);
        const delivery = cwd ? await recoverDeliveredWork(cwd, this.options.env ?? process.env) : null;
        if (delivery?.kind === "done") outcome.links = [...new Set([...(outcome.links ?? []), ...(delivery.links ?? [])])];
      }
    }
    if (outcome) return { ...outcome, ...(outcome.artifacts ? { artifactsDir: path.join(dir, "artifacts") } : {}), ...measured };
    if (this.contextRequest(handle)) return { kind: "failed", summary: "The worker stopped at the context line.", handoffStopped: true, ...measured };
    // Only with the picker: without it nothing would keep the next retry off the same spent agent.
    const ranOn = this.agents && !this.options.command ? this.harnessOf(dir) : null;
    const limit = ranOn?.usageLimitMessage?.(dir) ?? null;
    if (ranOn && limit) {
      return { kind: "failed", summary: `${ranOn.label} ran out of usage: ${limit.slice(0, 300)}`, retryable: true, usageLimited: { agent: ranOn.id, until: usageResetAt(limit, statSync(exitFile).mtime).toISOString() }, ...measured };
    }
    const tail = output.trim().split("\n").slice(-3).join(" ").slice(0, 300);
    if (code === 0) {
      const cwd = this.worktreeOf(handle.id);
      if (cwd) {
        const recovered = await recoverDeliveredWork(cwd, this.options.env ?? process.env);
        if (recovered.kind === "failed" && tail) recovered.summary += ` ${tail}`;
        return { ...recovered, ...measured };
      }
    }
    return { kind: "failed", summary: `Worker exited ${Number.isNaN(code) ? "without a code" : `with code ${code}`} and no outcome line. ${tail}`.trim(), retryable: true, ...measured };
  }

  /**
   * How full a running worker's session is, from its agent's own record, and the
   * one Arcadia note that tells it to save its place (contextWatch.ts). A look
   * that fails costs the poll nothing.
   */
  private watchSize(dir: string, handle: WorkerHandle): void {
    if (this.options.command) return;
    try {
      const harness = this.harnessOf(dir);
      const env = this.options.env ?? process.env;
      const meta = readMeta(dir);
      const sessionId = this.sessionOf(handle);
      const transcript = sessionId ? harness.transcriptOf?.(sessionId, env) ?? null : null;
      const startedAt = typeof meta?.startedAt === "string" ? new Date(meta.startedAt) : statSync(path.join(dir, "meta.json")).mtime;
      // A resumed session was maybe told already, in the run it continues.
      const earlier: ReturnType<typeof readContextWatch>[] = [];
      let previous: unknown = meta?.resumes;
      for (let hops = 0; typeof previous === "string" && /^[A-Za-z0-9_-]+$/.test(previous) && hops < 20; hops += 1) {
        const before = path.join(this.options.runsDir, previous);
        earlier.push(readContextWatch(before));
        previous = readMeta(before)?.resumes;
      }
      watchContext({ runDir: dir, agent: harness.id, sessionId, transcript, notesDir: this.notesDir(handle), startedAt, earlier, env, transfer: !!meta?.contextScope });
    } catch {
      // No reading this time; the next poll looks again.
    }
  }

  /** What a finished run used, by its harness's own record; null for a custom command or when nothing was measured. */
  private measuredUsage(dir: string, handle: WorkerHandle): AttemptUsage | null {
    if (this.options.command) return null;
    const ranOn = this.harnessOf(dir);
    if (!ranOn.usageOf) return null;
    try {
      const meta = readMeta(dir);
      // Older run folders have no startedAt: meta.json is written once, at launch.
      const started = typeof meta?.startedAt === "string" ? new Date(meta.startedAt) : statSync(path.join(dir, "meta.json")).mtime;
      return ranOn.usageOf(dir, this.sessionOf(handle), this.options.env ?? process.env, started);
    } catch {
      // An unreadable record leaves the attempt unmeasured; it never costs the outcome.
      return null;
    }
  }

  /**
   * The agent, model and effort a worker ran on: the agent's own record where it keeps one (Claude Code's transcript,
   * Codex's rollout), else what the launch asked for; null fields mean the agent's own default. Null for a custom command.
   */
  ranOn(handle: WorkerHandle): AttemptRanOn | null {
    if (this.options.command || !/^[A-Za-z0-9_-]+$/.test(handle.id)) return null;
    const dir = path.join(this.options.runsDir, handle.id);
    if (!existsSync(dir)) return null;
    const harness = this.harnessOf(dir);
    const asked = readMeta(dir)?.asked as { model?: unknown; effort?: unknown } | undefined;
    const text = (value: unknown) => (typeof value === "string" && value ? value : null);
    let seen: { model: string | null; effort: string | null } | null = null;
    try {
      seen = harness.ranOnOf?.(dir, this.sessionOf(handle), this.options.env ?? process.env) ?? null;
    } catch {
      // An unreadable record leaves what was asked.
    }
    return { agent: harness.id, model: seen?.model ?? text(asked?.model), effort: seen?.effort ?? text(asked?.effort), seen: !!seen?.model };
  }

  /** The harness a run folder's worker ran on (meta.json), so a host that switched harness still reads earlier runs right. */
  private harnessOf(dir: string): HarnessAdapter {
    const ranOn = readMeta(dir)?.harness;
    // meta.json without a harness is from before adapters, when every worker was Claude Code.
    if (typeof ranOn !== "string") return claudeHarness;
    if (ranOn === this.harness.id) return this.harness;
    try {
      return harnessById(ranOn);
    } catch {
      return this.harness;
    }
  }
}

/** Only a PR carrying this branch's current commit can stand in for its missing outcome. */
export async function recoverDeliveredWork(cwd: string, env: NodeJS.ProcessEnv): Promise<WorkerOutcome> {
  const failed = (reason: string): WorkerOutcome => ({
    kind: "failed", summary: `Worker exited with code 0 and no outcome line. ${reason}`, retryable: true
  });
  const git = (...args: string[]): Promise<string> => execFileAsync("git", args, { cwd, timeout: GIT_TIMEOUT_MS })
    .then(({ stdout }) => stdout.trim(), () => "");
  const [branch, commit, remote] = await Promise.all([
    git("symbolic-ref", "--quiet", "--short", "HEAD"),
    git("rev-parse", "--verify", "HEAD"),
    git("remote", "get-url", "origin")
  ]);
  const contribution = contributionOf(cwd);
  const repo = contribution?.upstream ?? repoFromRemote(remote);
  if (!branch || !commit) return failed("The worker's branch or commit could not be read.");
  if (!repo) return failed(`Branch ${branch} has no GitHub origin for pull request lookup.`);

  const head = `${branch} at ${commit.slice(0, 12)}`;
  try {
    const { stdout } = await execFileAsync("gh", [
      "pr", "list", "--repo", repo, "--head", branch, "--state", "all",
      "--json", "headRefOid,headRepositoryOwner,isCrossRepository,isDraft,state,title,url"
    ], { cwd, env, timeout: 30_000 });
    const prs = JSON.parse(stdout) as Array<{
      headRefOid: string; headRepositoryOwner?: { login?: string } | null; isCrossRepository: boolean; isDraft: boolean; state: string; title: string; url: string;
    }>;
    // Contributing from a fork, the pull request is cross-repository, and its head must be that fork's.
    const ours = (pr: (typeof prs)[number]) => contribution
      ? pr.isCrossRepository && pr.headRepositoryOwner?.login?.toLowerCase() === contribution.fork.split("/")[0].toLowerCase()
      : !pr.isCrossRepository;
    const matching = prs.filter((pr) => pr.headRefOid === commit && ours(pr) && !pr.isDraft &&
      (pr.state === "OPEN" || pr.state === "MERGED") && pr.url.startsWith(`https://github.com/${repo}/pull/`));
    if (matching.length === 1) {
      const pr = matching[0];
      return { kind: "done", summary: `${pr.title} (recovered from the pull request for ${head}).`, links: [pr.url] };
    }
    return failed(`No unique open or merged, non-draft pull request matches ${head}.`);
  } catch {
    return failed(`GitHub pull requests could not be verified for ${head}.`);
  }
}

/**
 * Stops a worker's process group: SIGTERM, a grace period, then SIGKILL.
 * True only once the group leader and every process of its group are gone.
 */
export async function stopProcessGroup(pid: number, graceMs = 5_000): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const signal = (name: NodeJS.Signals): boolean => {
    try {
      // The worker shell is spawned detached, so it leads its own process group.
      process.kill(-pid, name);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ESRCH";
    }
  };
  if (!signal("SIGTERM")) return false;
  const gone = () => !processAlive(pid) && !groupAlive(pid);
  for (let waited = 0; waited < graceMs; waited += 100) {
    if (gone()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!signal("SIGKILL")) return false;
  for (let waited = 0; waited < 1_000; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (gone()) return true;
  }
  return false;
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  return processAlive(pid);
}

/** True while any process of the group this worker shell led is alive. */
function groupAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readPid(dir: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(path.join(dir, "pid"), "utf8").trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function neverStarted(dir: string): boolean {
  try {
    return Date.now() - statSync(dir).mtimeMs > START_GRACE_MS;
  } catch {
    return true;
  }
}

/** Sends the current brief instead, and says so in the startup record. */
function useFallback(dir: string, request: WorkerStartRequest, reason: BriefFallback): void {
  writeFileSync(path.join(dir, "brief.md"), request.fallback!.brief, "utf8");
  if (request.startup) request.startup = { ...request.startup, briefVariant: "current", briefFallback: reason };
}

/** Adds the startup record to a run's meta.json; a failure to write it never stops the worker. */
function recordStartup(dir: string, cwd: string, stamp: DispatchStamp, pins: Parameters<typeof permissionPins>[0]): void {
  try {
    const file = path.join(dir, "meta.json");
    const meta = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const head = spawnSync("git", ["-C", cwd, "rev-parse", "HEAD"], { encoding: "utf8", timeout: GIT_TIMEOUT_MS });
    const briefBytes = statSync(path.join(dir, "brief.md")).size;
    meta.startup = launchStartup(stamp, briefBytes, new Date(), head.status === 0 ? head.stdout.trim() : null, permissionPins(pins));
    writeFileSync(file, JSON.stringify(meta, null, 2), "utf8");
  } catch {
    // Unmeasured, not unstarted.
  }
}

function handoffReceived(dir: string, deadline: number): boolean {
  try {
    const record = readFileSync(path.join(dir, "handoff-received"), "utf8");
    const time = Number(record);
    return record.endsWith("\n") && time > 0 && time <= deadline;
  } catch {
    return false;
  }
}

/** Lock the approved work and launch policy to what the predecessor actually received. */
function handoffScope({ project, plan, task }: WorkerStartRequest, policy: object): string {
  const scope = {
    project: [project.slug, project.repoPath, project.settings.instructions],
    approval: [plan.id, plan.status, plan.approvedAt, plan.title, plan.outcome, plan.operatorWords, plan.acceptance, plan.leavesOut, plan.acceptedGaps],
    work: [task.id, task.title, task.persona, task.acceptance, task.instructions, task.ask, task.askOriginal, task.plugin, task.scheduleId],
    limits: [project.settings.maxRunMinutes, project.settings.maxConcurrent, project.settings.maxStartsPerDay, project.settings.maxAttempts, project.settings.timeZone],
    toolRules: [task.scheduleId ? SCHEDULED_WORKER_READS : DEFAULT_WORKER_ALLOW, DEFAULT_WORKER_ASK, DEFAULT_WORKER_DENY],
    policy
  };
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex");
}

function readMeta(dir: string): { attempt?: unknown; sessionId?: unknown; resumes?: unknown; harness?: unknown; startedAt?: unknown; asked?: unknown; contextScope?: unknown; confirmBy?: unknown } | null {
  try {
    return JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8")) as { attempt?: unknown; sessionId?: unknown; resumes?: unknown; harness?: unknown; startedAt?: unknown };
  } catch {
    return null;
  }
}

/** An earlier attempt's branch, when it has commits the base lacks, and how far the base has moved on without it. */
export function priorWork(repoPath: string, branch: string, base = "HEAD"): { branch: string; commits: number; behind: number } | null {
  const git = (...args: string[]) => spawnSync("git", ["-C", repoPath, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS });
  if (git("rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).status !== 0) return null;
  const count = git("rev-list", "--left-right", "--count", `${base}...refs/heads/${branch}`);
  const [behind, commits] = (count.stdout ?? "").trim().split(/\s+/).map(Number);
  return count.status === 0 && commits > 0 ? { branch, commits, behind } : null;
}

/** What a retry's brief says about the work an earlier attempt left. */
export function continuationNote(earlier: { branch: string; commits: number; behind?: number }, links: readonly string[], base?: { commit: string; name: string }): string {
  const prs = links.filter((link) => /\/pull\/\d+/.test(link));
  return [
    "## Earlier work on this task",
    "",
    `An earlier attempt stopped before finishing. Its ${earlier.commits} commit${earlier.commits === 1 ? "" : "s"} on branch \`${earlier.branch}\` are already in your worktree: build on them, don't redo them.`,
    ...(base && earlier.behind
      ? [`That branch is ${earlier.behind} commit${earlier.behind === 1 ? "" : "s"} behind ${base.name}. Before anything else, bring it up to date: \`git merge --no-edit ${base.commit}\`, and resolve any conflict by keeping what both sides meant.`]
      : []),
    prs.length > 0
      ? `It opened ${prs.join(", ")}. Push your work to that pull request's branch (\`git push origin HEAD:<its branch>\`) instead of opening another.`
      : `Before opening a pull request, look for one an earlier attempt opened: \`gh pr list --state open --json headRefName,url --jq '.[] | select(.headRefName | startswith("${earlier.branch.replace(/-[^-/]+$/, "-")}"))'\`. If there is one, push to its branch (\`git push origin HEAD:<its branch>\`) instead of opening another.`
  ].join("\n");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
