import { execFileSync } from "node:child_process";
import { githubFixPr } from "./github.js";
import { fixTarget } from "./recovery.js";
import type { FlowPr } from "./prFlow.js";
import type { TickDeps } from "./tick.js";
import type { LoopTask } from "./types.js";

export interface FixPrState {
  state: "open" | "merged" | "closed" | "draft";
  head: string;
  headRef: string;
  /** Null means GitHub reports no branch activity in the last day. */
  pushedAt?: string | null;
  checks: FlowPr["checks"];
  mergeableState: string;
}

export type FixPrReader = (target: { repo: string; number: number }, options?: { activity: boolean }) => Promise<FixPrState | null>;
const QUIET_MS = 30 * 60_000;

export class FixAlreadyOver extends Error {
  constructor(number: number, readonly head: string, readonly reason: string) {
    super(`PR #${number} is already ${reason}. Nothing to fix.`);
  }
}

export function fixReason(task: LoopTask): string | undefined {
  const prefix = "Fix why it can't merge: ";
  return task.acceptance.find((line) => line.startsWith(prefix))?.slice(prefix.length);
}

export function fixOver(pr: FixPrState, reason: string | undefined): string | null {
  if (pr.state === "merged" || pr.state === "closed") return pr.state;
  // Green CI alone does not resolve a conflict or a blocking review.
  if (pr.state !== "open" || pr.mergeableState !== "clean") return null;
  if (reason === "A check is failing." && pr.checks === "passing") return "green";
  if ((reason === "It has merge conflicts with its base branch." || reason === "It is behind its base branch and must be updated.") &&
      (pr.checks === "passing" || pr.checks === "none")) return "green";
  return null;
}

export async function fixLaunchWait(
  deps: Pick<TickDeps, "store" | "readFixPr">,
  target: { repo: string; number: number; head: string; url: string },
  now: Date,
  reason?: string,
  { exceptTask, continuing = false }: { exceptTask?: string; continuing?: boolean } = {}
): Promise<Error | null> {
  const label = `PR #${target.number}`;
  const live = await (deps.readFixPr ?? githubFixPr)(target, { activity: !continuing });
  if (!live) return new Error(`Waiting to read ${label} from GitHub.`);
  const over = fixOver(live, reason);
  if (over) return new FixAlreadyOver(target.number, live.head, over);
  if (live.state !== "open" || (!continuing && live.head !== target.head)) return new Error(`${label} changed. Waiting for the next sweep.`);
  const owns = deps.store.listProjectSlugs().some((slug) => deps.store.readProject(slug)?.tasks.some((task) => {
    if (task.id === exceptTask || task.status !== "running") return false;
    const fix = fixTarget(task);
    return (fix?.repo.toLowerCase() === target.repo.toLowerCase() && fix.number === target.number) ||
      live.headRef.startsWith(`loop/${task.id}-`) || live.headRef === `loop/${task.id}` ||
      task.attempts.some((attempt) => attempt.links.some((link) => link.replace(/\/$/, "").toLowerCase() === target.url.toLowerCase()));
  }));
  if (owns) return new Error(`Waiting for the worker already on ${label}.`);
  // A continuing fixer may have advanced the branch itself. The quiet period
  // protects new claims, while the live ownership check still protects both paths.
  if (continuing) return null;
  const activity = Date.parse(live.pushedAt ?? "");
  if (live.pushedAt !== null && (!Number.isFinite(activity) || now.getTime() - activity < QUIET_MS)) {
    return new Error(`Waiting for 30 quiet minutes on ${label}.`);
  }
  return null;
}

/** Read the stopped worktree without altering it or fetching into it. */
export function retainedFixWork(worktree: string | null, remoteHead: string, startingHead: string): string {
  if (!worktree) return "";
  const git = (...args: string[]) => execFileSync("git", ["--no-optional-locks", ...args], { cwd: worktree, encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  const location = JSON.stringify(worktree);
  const commitsAfter = (head: string) => {
    if (!/^[a-f0-9]{7,64}$/i.test(head)) throw new Error("Invalid head");
    return git("log", "--format=%h", `${head}..HEAD`).split("\n").filter(Boolean);
  };
  try {
    const paths = git("status", "--short", "--untracked-files=all").split("\n").filter(Boolean);
    try {
      const named = [...paths, ...commitsAfter(remoteHead).map((sha) => `commit ${sha}`)].join(", ");
      return named ? ` Local work kept in ${location}: ${named}.` : "";
    } catch {
      // The branch may have moved to a commit the worker never fetched.
      let commits: string[] = [];
      try { commits = commitsAfter(startingHead); } catch { /* The worker may not have fetched its starting head yet. */ }
      const files = paths.length ? ` Local files: ${paths.join(", ")}.` : "";
      const local = commits.length ? ` Local commits since the starting head: ${commits.join(", ")}.` : "";
      return ` Check ${location} for unpushed commits.${files}${local}`;
    }
  } catch {
    return ` Check ${location} for unpushed work.`;
  }
}
