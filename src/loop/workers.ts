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
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { agentIdentityEnvironment, resolveAgentIdentity } from "../codingAgents/agentIdentity.js";
import { billingUnsetArgs } from "../spend/spendGuard.js";
import { artifactsEnabled, WORKER_ARTIFACTS_DIR_ENV } from "./artifacts.js";
import { newId } from "./model.js";
import { notesDirOf, workerSettingsFlags } from "./notes.js";
import { asksDirOf, permitFlags, readAsks, workerAutoMode } from "./permit.js";
import { claudeConfigDir, findTranscript } from "./session.js";
import { processAlive } from "./store.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "./types.js";

/** A run folder with no pid file this long after it was made never started its process. */
const START_GRACE_MS = 60_000;

/** Finds the last line of output that parses as a worker outcome. */
export function parseWorkerOutcome(output: string): WorkerOutcome | null {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean).reverse();
  for (const line of lines) {
    if (!line.startsWith("{") || !line.endsWith("}")) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    const outcome = validateOutcome(value);
    if (outcome) return outcome;
  }
  return null;
}

function validateOutcome(value: unknown): WorkerOutcome | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const summary = typeof record.summary === "string" ? record.summary : "";
  const links = Array.isArray(record.links) ? record.links.filter((link): link is string => typeof link === "string") : [];
  // Checked when the card imports them (artifacts.ts): a bad picture never loses the outcome.
  const extra = Array.isArray(record.artifacts) && record.artifacts.length > 0 ? { artifacts: record.artifacts as unknown[] } : {};
  if (record.kind === "done") return { kind: "done", summary, links, ...extra };
  if (record.kind === "failed") return { kind: "failed", summary, links, retryable: record.retryable !== false, ...extra };
  if (record.kind === "needs-you") {
    if (typeof record.question !== "string" || typeof record.questionKey !== "string" || !Array.isArray(record.options)) return null;
    const options = record.options
      .filter((option): option is Record<string, unknown> => typeof option === "object" && option !== null)
      .map((option) => ({ id: String(option.id ?? ""), label: String(option.label ?? ""), consequence: String(option.consequence ?? "") }))
      .filter((option) => option.id !== "" && option.label !== "");
    if (options.length < 2) return null;
    const recommended = typeof record.recommended === "string" && options.some((option) => option.id === record.recommended) ? record.recommended : undefined;
    return { kind: "needs-you", summary, question: record.question, questionKey: record.questionKey, options, recommended, links, ...extra };
  }
  return null;
}

/**
 * What a default worker may do without asking. Anything else becomes a
 * question on a needs-you card (permit.ts), or, with ARCADIA_WORKER_ASKS=0, is
 * refused. It covers the job the
 * brief gives: edit files in its own worktree, run the project's checks,
 * commit, push its branch and open one pull request.
 */
export const DEFAULT_WORKER_ALLOW = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(git:*)",
  "Bash(gh pr create:*)",
  "Bash(gh pr view:*)",
  "Bash(gh pr list:*)",
  "Bash(gh pr checks:*)",
  "Bash(pnpm:*)",
  "Bash(npm:*)",
  "Bash(npx:*)",
  "Bash(node:*)",
  "Bash(ls:*)",
  "Bash(cat:*)",
  "Bash(head:*)",
  "Bash(tail:*)",
  "Bash(wc:*)",
  "Bash(rg:*)",
  "Bash(find:*)",
  "Bash(mkdir:*)"
];

/** Never allowed, whatever the allow list says: no merges, no history rewrites, no Git config changes. */
export const DEFAULT_WORKER_DENY = [
  "Bash(gh pr merge:*)",
  "Bash(git push --force:*)",
  "Bash(git push -f:*)",
  "Bash(git push --force-with-lease:*)",
  // The same flags later in the command (Claude Code versions with mid-pattern wildcards), and +refspec force pushes.
  "Bash(git push * --force*)",
  "Bash(git push * -f*)",
  "Bash(git push * +*)",
  // -f run together with -u, the usual pairing (a wider "-*f*" would also catch ordinary branch names).
  "Bash(git push -uf*)",
  "Bash(git push -fu*)",
  "Bash(git push * -uf*)",
  "Bash(git push * -fu*)",
  "Bash(git config:*)",
  "Bash(git reset --hard:*)"
];

/**
 * Always asked, whatever the allow list says (a task's own allowTools too):
 * commands that ship to production or publish, which can't be undone by a
 * revert. Claude Code checks ask rules before allow rules, so each one comes
 * to the operator as a card (permit.ts) and runs only on their Allow; with
 * nobody to ask it is refused. A guard rail on the usual spellings, not a
 * sandbox: `sh -c` or an absolute path to the program isn't matched.
 */
export const DEFAULT_WORKER_ASK = [
  "Bash(*wrangler deploy*)",
  "Bash(*wrangler@* deploy*)",
  "Bash(*wrangler pages publish*)",
  "Bash(*wrangler versions deploy*)",
  "Bash(*wrangler publish*)",
  "Bash(*wrangler rollback*)",
  "Bash(*wrangler secret put*)",
  "Bash(*wrangler pages deploy*)",
  "Bash(*vercel deploy*)",
  "Bash(*vercel --prod*)",
  "Bash(*netlify deploy*)",
  "Bash(*firebase deploy*)",
  "Bash(*fly deploy*)",
  "Bash(*npm * publish*)",
  "Bash(*npm publish*)",
  "Bash(*yarn * publish*)",
  "Bash(*yarn publish*)",
  "Bash(*cargo publish*)",
  "Bash(*bun publish*)",
  "Bash(*twine upload*)",
  "Bash(*docker push*)",
  "Bash(* run deploy*)",
  "Bash(*pnpm deploy*)",
  "Bash(*yarn deploy*)",
  "Bash(*eas submit*)",
  // Broad on purpose: lane names are the project's own, so any fastlane run may upload or submit.
  "Bash(*fastlane *)",
  "Bash(*xcrun altool*)",
  "Bash(*gh release create*)",
  "Bash(*gh release upload*)",
  "Bash(*git push*--tags*)",
  "Bash(*git push*--follow-tags*)"
];

/**
 * Claude Code in print mode with the allow and deny lists above (plus a
 * task's own extras). With auto true it runs in Claude Code's auto mode: a
 * classifier approves routine steps the lists don't name, deny rules still
 * refuse, and ask rules (DEFAULT_WORKER_ASK) still come to the operator.
 */
export function defaultWorkerCommand(extraAllow: readonly string[] = [], extraDeny: readonly string[] = [], auto = false): string[] {
  return [
    "claude",
    "-p",
    "--output-format",
    "text",
    "--permission-mode",
    auto ? "auto" : "acceptEdits",
    "--allowedTools",
    [...DEFAULT_WORKER_ALLOW, ...extraAllow].join(","),
    "--disallowedTools",
    [...DEFAULT_WORKER_DENY, ...extraDeny].join(",")
  ];
}

/** The first Claude Code version whose print mode takes --permission-mode auto. */
export const AUTO_MODE_MIN_CLAUDE = [2, 1, 228] as const;

/** True when `claude --version` output (e.g. "2.1.302 (Claude Code)") is at least min. */
export function claudeVersionAtLeast(output: string, min: readonly number[]): boolean {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!match) return false;
  const have = match.slice(1, 4).map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== min[i]) return have[i] > min[i];
  }
  return true;
}

/** A task's extra permissions, refusing anything that isn't a plain tool rule. */
export function cleanAllowTools(rules: readonly string[] | undefined): string[] {
  return (rules ?? []).map((rule) => rule.trim()).filter((rule) => /^[A-Za-z]+(\([^(),]{1,200}\))?$/.test(rule));
}

export interface CliLauncherOptions {
  runsDir: string;
  /**
   * The agent command; the brief arrives on stdin. Default:
   * defaultWorkerCommand(), Claude Code in print mode with a fixed allow list
   * plus the task's allowTools. A custom command gets no flags added.
   */
  command?: string[];
  /** Create a git worktree per worker (default true). */
  worktree?: boolean;
  env?: NodeJS.ProcessEnv;
  /**
   * The Git author and committer the worker commits as, set on its process
   * tree (docs/agent-guidance/git-identity.md), so its commits never carry the
   * operator's name. Default: the claude builder identity at the heavy tier.
   * null sets nothing.
   */
  identity?: { agent: string; tier: string } | null;
}

export class CliWorkerLauncher implements WorkerLauncher {
  readonly name = "cli";
  private readonly identityEnv: Record<string, string>;

  constructor(private readonly options: CliLauncherOptions) {
    const identity = options.identity === undefined ? { agent: "claude", tier: "heavy" } : options.identity;
    // Resolved up front: an unknown identity refuses the launcher instead of falling back to the operator's.
    this.identityEnv = identity ? agentIdentityEnvironment(resolveAgentIdentity(identity.agent, identity.tier)) : {};
  }

  /**
   * The command a task's worker runs. The default command is pinned to a
   * session id (fresh, or the one it resumes) so its transcript can be read
   * and resumed; a custom command gets no flags added.
   */
  commandFor(task: Pick<WorkerStartRequest["task"], "allowTools">, session?: { id: string; resume: boolean }, extra: readonly string[] = [], extraDeny: readonly string[] = [], auto = false): string[] {
    if (this.options.command) return this.options.command;
    const base = [...defaultWorkerCommand(cleanAllowTools(task.allowTools), extraDeny, auto), ...extra];
    if (!session) return base;
    return [...base, session.resume ? "--resume" : "--session-id", session.id];
  }

  private autoModeKnown: boolean | null = null;

  /** True when the worker's claude is new enough for --permission-mode auto in print mode (asked once per launcher). */
  claudeKnowsAutoMode(env: NodeJS.ProcessEnv): boolean {
    if (this.autoModeKnown === null) {
      const result = spawnSync("claude", ["--version"], { encoding: "utf8", env: { ...env }, timeout: 15_000 });
      this.autoModeKnown = result.status === 0 && claudeVersionAtLeast(result.stdout, AUTO_MODE_MIN_CLAUDE);
    }
    return this.autoModeKnown;
  }

  /** The folder a running worker takes the operator's notes from (notes.ts), or null when it can't take notes. */
  notesDir(handle: WorkerHandle): string | null {
    if (this.options.command || !/^[A-Za-z0-9_-]+$/.test(handle.id)) return null;
    const dir = notesDirOf(path.join(this.options.runsDir, handle.id));
    return existsSync(dir) ? dir : null;
  }

  /** The folder a worker's permission questions are written to (permit.ts), or null when it has none. */
  asksDir(handle: WorkerHandle): string | null {
    if (this.options.command || !/^[A-Za-z0-9_-]+$/.test(handle.id)) return null;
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
      const resumes: unknown = readMeta(path.join(this.options.runsDir, id))?.resumes;
      id = typeof resumes === "string" ? resumes : null;
    }
    return null;
  }

  canResume(resume: NonNullable<WorkerStartRequest["resume"]>): string | null {
    if (this.options.command) return "This host runs a custom worker command, which can't resume a session.";
    if (this.options.worktree !== false && !(resume.workerId && this.worktreeOf(resume.workerId))) return "The earlier worker's folder is gone, so its session can't be resumed.";
    return null;
  }

  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    const resume = request.resume;
    if (resume && this.options.command) throw new Error("This host runs a custom worker command, which can't resume a session.");
    // Resuming runs where the session ran: Claude Code keeps sessions per working folder.
    let resumeCwd: string | null = null;
    if (resume && this.options.worktree !== false) {
      resumeCwd = resume.workerId ? this.worktreeOf(resume.workerId) : null;
      if (!resumeCwd) throw new Error("The earlier worker's folder is gone, so its session can't be resumed.");
    }
    const sessionId = this.options.command ? null : (resume?.sessionId ?? randomUUID());
    const id = newId("wrk");
    const dir = path.join(this.options.runsDir, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "brief.md"), request.brief, "utf8");
    writeFileSync(
      path.join(dir, "meta.json"),
      JSON.stringify({ project: request.project.slug, task: request.task.id, attempt: request.attemptId, sessionId, ...(resume ? { resumes: resume.workerId } : {}) }, null, 2),
      "utf8"
    );

    let cwd = request.project.repoPath;
    if (resumeCwd) {
      cwd = resumeCwd;
    } else if (this.options.worktree !== false) {
      cwd = path.join(dir, "worktree");
      const branch = `loop/${request.task.id}-${request.attemptId}`;
      // A retry starts where the earlier attempt stopped, when it left commits, so its work isn't redone.
      const earlier = request.prior ? priorWork(request.project.repoPath, `loop/${request.task.id}-${request.prior.attemptId}`) : null;
      const result = spawnSync("git", ["-C", request.project.repoPath, "worktree", "add", "-b", branch, cwd, earlier?.branch ?? "HEAD"], { encoding: "utf8" });
      if (result.status !== 0) throw new Error(`git worktree add failed: ${(result.stderr || result.stdout).trim()}`);
      if (earlier) appendFileSync(path.join(dir, "brief.md"), `\n\n${continuationNote(earlier, request.prior?.links ?? [])}\n`, "utf8");
    }

    // The child runs with every billing variable removed, the same rule as every Arcadia launcher.
    const base = this.options.env ?? process.env;
    // Anything outside the allow list becomes a question on a card instead of a quiet refusal (permit.ts).
    const runMinutes = request.project.settings?.maxRunMinutes ?? 360;
    const deadline = new Date(Date.now() + Math.max(1, runMinutes - 5) * 60_000);
    let asks: string[] = [];
    try {
      asks = this.options.command ? [] : permitFlags(dir, base, process.execPath, deadline);
    } catch {
      // Couldn't set up asking: the worker still runs, and is refused quietly as before.
    }
    let alsoDeny: readonly string[] = [];
    if (!this.options.command) {
      try {
        // The operator's notes reach the worker while it runs (notes.ts), and deploys always ask (DEFAULT_WORKER_ASK).
        asks = [...asks, ...workerSettingsFlags(dir, DEFAULT_WORKER_ASK, base)];
      } catch {
        // Couldn't write the settings: the worker still runs, notes are refused, and the always-ask commands join the one deny list.
        alsoDeny = DEFAULT_WORKER_ASK;
      }
    }
    // Auto mode needs a Claude Code that knows it; an older one keeps today's acceptEdits rather than failing to start.
    const auto = !this.options.command && workerAutoMode(request.project.settings, base) && this.claudeKnowsAutoMode(base);
    const quoted = this.commandFor(request.task, sessionId ? { id: sessionId, resume: !!resume } : undefined, asks, alsoDeny, auto).map(shellQuote).join(" ");
    const script = `echo $$ > ${shellQuote(path.join(dir, "pid"))}; ${quoted} < ${shellQuote(path.join(dir, "brief.md"))} > ${shellQuote(path.join(dir, "out.log"))} 2>&1; echo $? > ${shellQuote(path.join(dir, "exit"))}`;
    // With pictures on, the worker gets a folder of its own to save them in (artifacts.ts).
    const pictures: Record<string, string> = {};
    if (artifactsEnabled(base)) {
      mkdirSync(path.join(dir, "artifacts"), { recursive: true });
      pictures[WORKER_ARTIFACTS_DIR_ENV] = path.join(dir, "artifacts");
    }
    const env = { ...base, ...this.identityEnv, ...pictures };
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
    // out.log moves only when a custom command writes as it goes; Claude Code's
    // transcript moves with every message and tool result, headless runs included.
    for (const name of ["meta.json", "pid", "out.log"]) consider(path.join(dir, name));
    // A question waiting on the operator is kept fresh by the permit server: waiting isn't going quiet.
    for (const ask of readAsks(asksDirOf(dir))) if (ask.answer === null) consider(path.join(asksDirOf(dir), `${ask.id}.json`));
    const sessionId = readMeta(dir)?.sessionId;
    const transcript = typeof sessionId === "string" ? findTranscript(sessionId, claudeConfigDir(this.options.env ?? process.env)) : null;
    consider(transcript);
    // A subagent the worker started writes its own transcript under <session id>/ beside the main one.
    if (transcript) {
      const sub = path.join(path.dirname(transcript), String(sessionId));
      for (const file of listFiles(sub, 3)) consider(file);
    }
    return latest > 0 ? new Date(latest) : null;
  }

  findByAttempt(attemptId: string): WorkerHandle | null {
    if (!existsSync(this.options.runsDir)) return null;
    for (const entry of readdirSync(this.options.runsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const meta = readMeta(path.join(this.options.runsDir, entry.name));
      if (meta?.attempt === attemptId) return { id: entry.name, sessionId: typeof meta.sessionId === "string" ? meta.sessionId : null };
    }
    return null;
  }

  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    const dir = path.join(this.options.runsDir, handle.id);
    if (!existsSync(dir)) return { kind: "failed", summary: `Worker ${handle.id} has no run folder.`, retryable: true };
    const exitFile = path.join(dir, "exit");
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
        return { kind: "failed", summary: `Worker ${handle.id} stopped without an exit code (killed or the host restarted).`, retryable: true };
      }
      return null;
    }
    const code = Number.parseInt(readFileSync(exitFile, "utf8").trim(), 10);
    const logFile = path.join(dir, "out.log");
    const output = existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
    const outcome = parseWorkerOutcome(output);
    if (outcome) return outcome.artifacts ? { ...outcome, artifactsDir: path.join(dir, "artifacts") } : outcome;
    const tail = output.trim().split("\n").slice(-3).join(" ").slice(0, 300);
    return { kind: "failed", summary: `Worker exited ${Number.isNaN(code) ? "without a code" : `with code ${code}`} and no outcome line. ${tail}`.trim(), retryable: true };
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

/** Files under dir, at most depth folders down; empty when it isn't there. */
function listFiles(dir: string, depth: number): string[] {
  if (depth < 0 || !existsSync(dir)) return [];
  const out: string[] = [];
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...listFiles(full, depth - 1));
      else if (entry.isFile()) out.push(full);
    }
  } catch {
    // Gone meanwhile.
  }
  return out;
}

function neverStarted(dir: string): boolean {
  try {
    return Date.now() - statSync(dir).mtimeMs > START_GRACE_MS;
  } catch {
    return true;
  }
}

function readMeta(dir: string): { attempt?: unknown; sessionId?: unknown; resumes?: unknown } | null {
  try {
    return JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8")) as { attempt?: unknown; sessionId?: unknown; resumes?: unknown };
  } catch {
    return null;
  }
}

/** An earlier attempt's branch, when it has commits the checkout's HEAD lacks. */
export function priorWork(repoPath: string, branch: string): { branch: string; commits: number } | null {
  const exists = spawnSync("git", ["-C", repoPath, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { encoding: "utf8" });
  if (exists.status !== 0) return null;
  const count = spawnSync("git", ["-C", repoPath, "rev-list", "--count", `HEAD..refs/heads/${branch}`], { encoding: "utf8" });
  const commits = Number.parseInt(count.stdout.trim(), 10);
  return count.status === 0 && commits > 0 ? { branch, commits } : null;
}

/** What a retry's brief says about the work an earlier attempt left. */
export function continuationNote(earlier: { branch: string; commits: number }, links: readonly string[]): string {
  const prs = links.filter((link) => /\/pull\/\d+/.test(link));
  return [
    "## Earlier work on this task",
    "",
    `An earlier attempt stopped before finishing. Its ${earlier.commits} commit${earlier.commits === 1 ? "" : "s"} on branch \`${earlier.branch}\` are already in your worktree: build on them, don't redo them.`,
    prs.length > 0
      ? `It opened ${prs.join(", ")}. Push your work to that pull request's branch (\`git push origin HEAD:<its branch>\`) instead of opening another.`
      : `Before opening a pull request, look for one an earlier attempt opened: \`gh pr list --state open --json headRefName,url --jq '.[] | select(.headRefName | startswith("${earlier.branch.replace(/-[^-/]+$/, "-")}"))'\`. If there is one, push to its branch (\`git push origin HEAD:<its branch>\`) instead of opening another.`
  ].join("\n");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
