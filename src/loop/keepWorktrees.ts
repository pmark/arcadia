/**
 * Worker folders `arcadia tidy` must leave alone. A stopped task's session can
 * only be picked up in the folder it ran in, and that folder often looks
 * finished to git: no commits yet, or a pull request already merged for an
 * earlier part. Tidy retired three of those overnight, and "resume" then had
 * nothing to resume. Read from the loop's records each time, so a folder is
 * protected exactly as long as its task is open.
 */
import { existsSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { LoopStore } from "./store.js";
import type { LoopTask } from "./types.js";

/** Worker ids whose folder the task's next worker or a resume may still need: the last one, and any it continued. */
function neededWorkers(task: LoopTask): string[] {
  const settled = task.withdrawn || task.status === "skipped" || (task.status === "done" && (task.pendingMerges ?? []).length === 0);
  if (settled) return [];
  const out: string[] = [];
  let attempt = [...task.attempts].reverse().find((item) => item.workerId);
  for (let hops = 0; attempt && hops <= task.attempts.length; hops += 1) {
    if (attempt.workerId) out.push(attempt.workerId);
    const from: string | undefined = attempt.resumedFrom ?? attempt.continuedFrom;
    attempt = from ? task.attempts.find((item) => item.id === from) : undefined;
  }
  return out;
}

const real = (file: string) => (existsSync(file) ? realpathSync(file) : path.resolve(file));

/** Each worker folder an open task still needs, by its real path, with the reason in words. */
export function neededWorktrees(stateDir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(stateDir)) return out;
  const store = new LoopStore(stateDir);
  for (const slug of store.listProjectSlugs()) {
    let tasks: LoopTask[];
    try {
      tasks = store.requireProject(slug).tasks;
    } catch {
      // Whose folders these are can't be told, so none is tidied until the record reads again.
      const runs = path.join(stateDir, "runs");
      for (const worker of existsSync(runs) ? readdirSync(runs) : []) out.set(real(path.join(runs, worker, "worktree")), `The loop's record of "${slug}" can't be read.`);
      continue;
    }
    for (const task of tasks) {
      for (const worker of neededWorkers(task)) out.set(real(path.join(stateDir, "runs", worker, "worktree")), `Its task is still open in the loop: "${task.title}" (${task.status}).`);
    }
  }
  return out;
}
