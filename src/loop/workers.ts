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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { agentIdentityEnvironment, resolveAgentIdentity } from "../codingAgents/agentIdentity.js";
import { billingUnsetArgs } from "../spend/spendGuard.js";
import { artifactsEnabled, WORKER_ARTIFACTS_DIR_ENV } from "./artifacts.js";
import { newId } from "./model.js";
import type { WorkerHandle, WorkerLauncher, WorkerOutcome, WorkerStartRequest } from "./types.js";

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
 * What a default worker may do without asking. Print mode can't ask, so
 * anything outside this list is refused, not prompted. It covers the job the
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

/** Claude Code in print mode with the allow and deny lists above (plus a task's own extras). */
export function defaultWorkerCommand(extraAllow: readonly string[] = []): string[] {
  return [
    "claude",
    "-p",
    "--output-format",
    "text",
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    [...DEFAULT_WORKER_ALLOW, ...extraAllow].join(","),
    "--disallowedTools",
    DEFAULT_WORKER_DENY.join(",")
  ];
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
  commandFor(task: Pick<WorkerStartRequest["task"], "allowTools">, session?: { id: string; resume: boolean }): string[] {
    if (this.options.command) return this.options.command;
    const base = defaultWorkerCommand(cleanAllowTools(task.allowTools));
    if (!session) return base;
    return [...base, session.resume ? "--resume" : "--session-id", session.id];
  }

  /** The worktree a worker ran in, or null when it is gone or worktrees are off. */
  worktreeOf(workerId: string): string | null {
    const dir = path.join(this.options.runsDir, workerId, "worktree");
    return existsSync(dir) ? dir : null;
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
      const result = spawnSync("git", ["-C", request.project.repoPath, "worktree", "add", "-b", branch, cwd, "HEAD"], { encoding: "utf8" });
      if (result.status !== 0) throw new Error(`git worktree add failed: ${(result.stderr || result.stdout).trim()}`);
    }

    // The child runs with every billing variable removed, the same rule as every Arcadia launcher.
    const quoted = this.commandFor(request.task, sessionId ? { id: sessionId, resume: !!resume } : undefined).map(shellQuote).join(" ");
    const script = `echo $$ > ${shellQuote(path.join(dir, "pid"))}; ${quoted} < ${shellQuote(path.join(dir, "brief.md"))} > ${shellQuote(path.join(dir, "out.log"))} 2>&1; echo $? > ${shellQuote(path.join(dir, "exit"))}`;
    const base = this.options.env ?? process.env;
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
    child.unref();
    return { id, sessionId };
  }

  async stop(handle: WorkerHandle): Promise<boolean> {
    const pidFile = path.join(this.options.runsDir, handle.id, "pid");
    if (!existsSync(pidFile)) return !existsSync(path.join(this.options.runsDir, handle.id));
    if (existsSync(path.join(this.options.runsDir, handle.id, "exit"))) return true;
    return stopProcessGroup(Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10));
  }

  async poll(handle: WorkerHandle): Promise<WorkerOutcome | null> {
    const dir = path.join(this.options.runsDir, handle.id);
    if (!existsSync(dir)) return { kind: "failed", summary: `Worker ${handle.id} has no run folder.`, retryable: true };
    const exitFile = path.join(dir, "exit");
    if (!existsSync(exitFile)) {
      // No exit code yet: still running, unless its shell is gone (reboot, kill) without writing one.
      const pidFile = path.join(dir, "pid");
      if (existsSync(pidFile) && !isAlive(Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10))) {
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
 * True only once the group leader is gone.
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
  for (let waited = 0; waited < graceMs; waited += 100) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!signal("SIGKILL")) return false;
  await new Promise((resolve) => setTimeout(resolve, 100));
  return !isAlive(pid);
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
