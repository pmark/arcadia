import type Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { CommandSuccess } from "../cli/response.js";
import { validationError } from "../cli/errors.js";
import { createSuccess } from "../cli/response.js";
import { invocationRoot } from "../cli/invocation.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { openReadOnlyDatabase } from "../db/connection.js";
import { getProjectMetadata, listProjects } from "../db/repositories.js";
import { sharesRepository } from "../git/worktrees.js";
import { isolatedGitEnvironment } from "../git/isolatedGitEnvironment.js";
import { formatWorkingCopySafetyLines, scanProjectWorkingCopies } from "../workMonitoring/scanner.js";
import { defaultRunWindowDeps, formatRunWindowLines, mergeFreezeRefusal, observeRunWindow, readMergeOverride, recordMergeOverride, type MergeFreezeOverride, type MergeFreezeRefusal, type RunWindow, type RunWindowDeps } from "../workMonitoring/runWindow.js";
import type { WorkMonitorProject, WorkMonitorSnapshot } from "../workMonitoring/types.js";

export interface WorkMonitorCommandData {
  snapshot: WorkMonitorSnapshot;
  attentionLines: string[];
  /** Additive: whether merging to main now would disturb a live run or a waiting START card. A signal only. */
  runWindow: RunWindow;
}

export function listMonitoredProjects(
  db: Database.Database,
  options: { includeInactive?: boolean } = {}
): WorkMonitorProject[] {
  return listProjects(db)
    .filter((project) => options.includeInactive || project.status === "active")
    .map((project) => ({
      id: project.id,
      name: project.name,
      repositoryPath: getProjectMetadata(db, project.id)?.repo_path ?? null
    }));
}

/**
 * Keep only the Project that owns `repositoryPath`. A coding agent's protected
 * broker must not show it other Projects' worktrees, paths and changed files:
 * the zero-prompt rehearsal agent read a leaked Arcadia path and tripped its
 * `external_directory` sandbox rule (#470). No owner is an error, not an empty
 * scan, so a mistyped source cannot pass as "nothing to report".
 *
 * Ownership is repository identity, not path equality: a prepared worktree
 * shares its Project's Git common directory even though its path never equals
 * the registered main checkout, so the protected broker's own preflight works
 * from the worktree it was launched in (#478).
 */
export function scopeToRepository(projects: WorkMonitorProject[], repositoryPath: string): WorkMonitorProject[] {
  const owned = projects.filter((project) => project.repositoryPath && sharesRepository(repositoryPath, project.repositoryPath));
  if (owned.length === 0) {
    throw validationError("No active Project owns the repository this work monitor was scoped to.", { repositoryPath });
  }
  return owned;
}

export function runWorkMonitorCommand(options: {
  workspace: string;
  includePullRequests?: boolean;
  /** Restrict the scan to the Project that owns this repository. */
  repositoryPath?: string;
  /** Test seam for the run-window sources. */
  runWindowDeps?: RunWindowDeps;
}): CommandSuccess<WorkMonitorCommandData> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const db = openReadOnlyDatabase(workspacePath);
  try {
    const monitored = listMonitoredProjects(db);
    const snapshot = scanProjectWorkingCopies(options.repositoryPath ? scopeToRepository(monitored, options.repositoryPath) : monitored, {
      includePullRequests: options.includePullRequests !== false
    });
    return createSuccess({
      command: "work.monitor",
      workspace: workspacePath,
      data: {
        snapshot,
        attentionLines: formatWorkingCopySafetyLines(snapshot),
        runWindow: observeRunWindow(db, options.runWindowDeps ?? defaultRunWindowDeps(options.repositoryPath ?? invocationRoot()))
      }
    });
  } finally {
    db.close();
  }
}

export function renderWorkMonitorSuccess(response: CommandSuccess<WorkMonitorCommandData>): string[] {
  const { snapshot, attentionLines, runWindow } = response.data;
  const lines = [
    ...(runWindow ? formatRunWindowLines(runWindow) : []),
    "Working-copy safety",
    `Projects scanned: ${snapshot.totals.projects}`,
    `Working copies and unmerged branches: ${snapshot.totals.workingCopies}`,
    `UNSAVED: ${snapshot.totals.unsaved}`,
    `LOCAL ONLY: ${snapshot.totals.localOnly}`,
    `PUSHED: ${snapshot.totals.pushedWithoutPr}${snapshot.totals.pullRequestUnknown ? ` (${snapshot.totals.pullRequestUnknown} with PR state unknown)` : ""}`
  ];
  if (attentionLines.length === 0) {
    lines.push("No working-copy preservation exceptions found.");
  } else {
    lines.push("Requires attention:");
    lines.push(...attentionLines.map((line) => `- ${line}`));
  }
  const protectedWork = snapshot.repositories
    .flatMap((repository) => repository.workingCopies)
    .filter((copy) => copy.preservation === "in_pr" && copy.delivery !== "blocked")
    .slice(0, 8);
  if (protectedWork.length > 0) {
    lines.push("Protected active work:");
    lines.push(...protectedWork.map((copy) => {
      const identity = copy.branch ?? "detached HEAD";
      const areas = copy.changes.areas.length > 0 ? ` (${copy.changes.areas.join(", ")})` : "";
      return `- ${copy.projectName} / ${identity}: ${copy.summary}${areas}`;
    }));
  }
  return lines;
}

export interface WorkMergeCheckData {
  /** True only when mergeFreezeRefusal refused; the CLI exits non-zero exactly then. */
  refused: boolean;
  refusal: MergeFreezeRefusal | null;
  runWindow: RunWindow | null;
}

/** Read-only: observes the run window and applies the pure merge-freeze check. Writes nothing and grants no authority. */
export function runWorkMergeCheckCommand(options: {
  workspace: string;
  /** The PR about to merge: an unexpired operator override receipt naming it and a waiting card passes that card. */
  pr?: number;
  /** Cards that belong to the merge being run (a batch's own card); they never freeze it. */
  ownCardIds?: string[];
  /** Test seam for the run-window sources. */
  runWindowDeps?: RunWindowDeps;
  /** Test seam for the Arcadia source repository. */
  arcadiaRepositoryPath?: string;
  /** Explicit merge target repository, supplied by the launcher before it changes directory. */
  repositoryPath?: string;
}): CommandSuccess<WorkMergeCheckData> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  if (!options.runWindowDeps) {
    const commonDir = (directory: string): string => {
      try {
        return realpathSync(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: directory, env: isolatedGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 }).trim());
      } catch {
        throw validationError("Cannot determine the repository for the Arcadia merge-window check.", { directory });
      }
    };
    const caller = options.repositoryPath ?? process.cwd();
    const arcadia = options.arcadiaRepositoryPath ?? dirname(fileURLToPath(import.meta.url));
    if (commonDir(caller) !== commonDir(arcadia)) {
      return createSuccess({ command: "work.merge-check", workspace: workspacePath, data: { refused: false, refusal: null, runWindow: null } });
    }
    if (!sharesRepository(caller, arcadia)) throw validationError("The merge target is not a registered Arcadia worktree.", { directory: caller });
  }
  const db = openReadOnlyDatabase(workspacePath);
  try {
    const deps = options.runWindowDeps ?? defaultRunWindowDeps(options.repositoryPath ?? process.cwd());
    const runWindow = observeRunWindow(db, deps);
    const refusal = mergeFreezeRefusal(runWindow, {
      pr: options.pr,
      ownCardIds: options.ownCardIds,
      now: deps.now(),
      readOverride: (card, pr) => readMergeOverride(deps.libraryDir(), card, pr)
    });
    return createSuccess({ command: "work.merge-check", workspace: workspacePath, data: { refused: refusal !== null, refusal, runWindow } });
  } finally {
    db.close();
  }
}

/** Records the operator's explicit override of one merge freeze. Run only when the operator has said so; it merges nothing. */
export function runWorkMergeOverrideCommand(options: {
  workspace: string;
  card: string;
  pr: number;
  reason: string;
  evidence: string;
  authorizedBy: string;
  runWindowDeps?: RunWindowDeps;
}): CommandSuccess<{ override: MergeFreezeOverride }> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const deps = options.runWindowDeps ?? defaultRunWindowDeps(invocationRoot());
  const override = recordMergeOverride(deps.libraryDir(), options.card, options, deps.now());
  return createSuccess({ command: "work.merge-override", workspace: workspacePath, data: { override } });
}

export function renderWorkMergeOverrideSuccess(response: CommandSuccess<{ override: MergeFreezeOverride }>): string[] {
  const { override } = response.data;
  return [`Merge freeze override recorded for card ${override.card} and PR #${override.pr}, until ${override.expiresAt}. It lets that one PR merge; it blocks nothing else.`];
}

export function renderWorkMergeCheckSuccess(response: CommandSuccess<WorkMergeCheckData>): string[] {
  const { refusal, runWindow } = response.data;
  if (refusal) return [`MERGE REFUSED (${refusal.code}): ${refusal.message}`];
  if (!runWindow) return ["Arcadia’s run-window merge gate does not apply to this repository."];
  return ["No START card is waiting", ...runWindow.held.map((item) => `- ${item}.`)];
}
