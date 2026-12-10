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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { billingUnsetArgs } from "../spend/spendGuard.js";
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
  if (record.kind === "done") return { kind: "done", summary, links };
  if (record.kind === "failed") return { kind: "failed", summary, links, retryable: record.retryable !== false };
  if (record.kind === "needs-you") {
    if (typeof record.question !== "string" || typeof record.questionKey !== "string" || !Array.isArray(record.options)) return null;
    const options = record.options
      .filter((option): option is Record<string, unknown> => typeof option === "object" && option !== null)
      .map((option) => ({ id: String(option.id ?? ""), label: String(option.label ?? ""), consequence: String(option.consequence ?? "") }))
      .filter((option) => option.id !== "" && option.label !== "");
    if (options.length < 2) return null;
    const recommended = typeof record.recommended === "string" && options.some((option) => option.id === record.recommended) ? record.recommended : undefined;
    return { kind: "needs-you", summary, question: record.question, questionKey: record.questionKey, options, recommended, links };
  }
  return null;
}

export interface CliLauncherOptions {
  runsDir: string;
  /**
   * The agent command; the brief arrives on stdin. Default: Claude Code in
   * print mode. The host chooses permission flags; the loop adds none.
   */
  command?: string[];
  /** Create a git worktree per worker (default true). */
  worktree?: boolean;
  env?: NodeJS.ProcessEnv;
}

export class CliWorkerLauncher implements WorkerLauncher {
  readonly name = "cli";
  private readonly command: string[];

  constructor(private readonly options: CliLauncherOptions) {
    this.command = options.command ?? ["claude", "-p", "--output-format", "text"];
  }

  async start(request: WorkerStartRequest): Promise<WorkerHandle> {
    const id = newId("wrk");
    const dir = path.join(this.options.runsDir, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "brief.md"), request.brief, "utf8");
    writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ project: request.project.slug, task: request.task.id, attempt: request.attemptId }, null, 2), "utf8");

    let cwd = request.project.repoPath;
    if (this.options.worktree !== false) {
      cwd = path.join(dir, "worktree");
      const branch = `loop/${request.task.id}-${request.attemptId}`;
      const result = spawnSync("git", ["-C", request.project.repoPath, "worktree", "add", "-b", branch, cwd, "HEAD"], { encoding: "utf8" });
      if (result.status !== 0) throw new Error(`git worktree add failed: ${(result.stderr || result.stdout).trim()}`);
    }

    // The child runs with every billing variable removed, the same rule as every Arcadia launcher.
    const quoted = this.command.map(shellQuote).join(" ");
    const script = `echo $$ > ${shellQuote(path.join(dir, "pid"))}; ${quoted} < ${shellQuote(path.join(dir, "brief.md"))} > ${shellQuote(path.join(dir, "out.log"))} 2>&1; echo $? > ${shellQuote(path.join(dir, "exit"))}`;
    const child = spawn("env", [...billingUnsetArgs(this.options.env ?? process.env), "sh", "-c", script], {
      cwd,
      env: this.options.env ?? process.env,
      detached: true,
      stdio: "ignore"
    });
    child.unref();
    return { id };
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
    if (outcome) return outcome;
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
