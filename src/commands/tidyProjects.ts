/**
 * `arcadia tidy projects`: tidy every project Arcadia knows, one repository at
 * a time, the way `arcadia tidy` tidies one. The Operator app runs it with
 * `--if-due --apply` on a timer, so worktrees and branches whose work landed
 * stop piling up without anyone remembering to run tidy (operator,
 * 2026-12-18: "must be run periodically (daily) or triggered when
 * appropriate, for each project").
 *
 * Every safety rule is `arcadia tidy`'s own: this only chooses which
 * repositories to run it in, then frees the disk old quarantine still holds.
 */
import { existsSync, realpathSync } from "node:fs";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { validationError } from "../cli/errors.js";
import type { CommandSuccess } from "../cli/response.js";
import { createSuccess } from "../cli/response.js";
import { purgeTidyQuarantine, reviewTidyArchive, slimTidyQuarantine } from "../git/quarantine.js";
import { tryGit } from "../git/worktrees.js";
import { allWayProjects, loopStateDirFor } from "../loop/way.js";
import { readTidySync, recordTidyCheck, recordTidyRun, tidyDue, withTidySyncLock, type TidyProjectRun } from "../loop/tidySync.js";
import { waySyncKey } from "../loop/waySync.js";
import { runTidyCommand, type TidyCommandData, type TidyCommandOptions } from "./tidy.js";

/** How long a retired worktree's files stay in quarantine before their disk is given back. */
export const DEFAULT_QUARANTINE_DAYS = 14;

export interface TidyProjectsOptions {
  workspace?: string;
  apply?: boolean;
  /** Only projects due by the daily schedule (or asked for sooner); records what happened. */
  ifDue?: boolean;
  /** One project, by id, slug or name. */
  project?: string;
  /** Days a quarantined worktree keeps its files before `--apply` deletes them. */
  quarantineDays?: number;
  now?: Date;
  /**
   * Stop starting new work once this process's parent is no longer this PID (the Operator app that
   * launched it restarted or quit), so a tidy never runs on unwatched.
   */
  parentPid?: number;
  /** Stop starting new work after this many minutes; what was already quarantined stays recoverable. */
  maxMinutes?: number;
  /** Test seam: the per-repository tidy. */
  tidy?: (options: TidyCommandOptions) => CommandSuccess<TidyCommandData>;
}

export interface TidyProjectResult {
  projectName: string;
  repoPath: string | null;
  status: "tidied" | "previewed" | "not-due" | "skipped" | "error";
  detail: string;
  worktreesRetired: number;
  branchesRetired: number;
  worktreesPurged: number;
  /** Quarantined worktrees whose node_modules and framework caches were deleted on this run. */
  worktreesSlimmed: number;
  /** Archived branches and pinned commits let go because main already has their content. */
  archiveDropped: number;
  /** Archived branches still holding work main does not have, with what they are. */
  archiveHoldingWork: Array<{ branch: string; subject: string }>;
  /** Worktrees tidy reports but will not touch: unmerged, dirty, protected or unreachable. */
  worktreesKept: number;
  attention: number;
  githubVerified: boolean;
  seconds: number;
}

export interface TidyProjectsData {
  applied: boolean;
  /** Set when another unattended run held the lock, so nothing ran. */
  held: string | null;
  projects: TidyProjectResult[];
  problems: string[];
}

export function runTidyProjectsCommand(options: TidyProjectsOptions = {}): CommandSuccess<TidyProjectsData> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const stateDir = loopStateDirFor(workspacePath);
  const now = options.now ?? new Date();
  if (options.ifDue && options.project) throw validationError("--if-due works over every project; leave out --project.");
  const work = (): TidyProjectsData => tidyAll({ ...options, workspace: workspacePath }, stateDir, now);
  const data = options.ifDue
    ? withTidySyncLock(stateDir, now, work) ?? { applied: options.apply === true, held: "Another run is already tidying projects.", projects: [], problems: [] }
    : work();
  return createSuccess({ command: "tidy.projects", workspace: workspacePath, data });
}

function tidyAll(options: TidyProjectsOptions & { workspace: string }, stateDir: string, now: Date): TidyProjectsData {
  const problems: string[] = [];
  const refs = allWayProjects({ workspace: options.workspace, stateDir }, problems);
  const wanted = options.project?.trim().toLowerCase();
  const known = readTidySync(stateDir).projects;
  const tidy = options.tidy ?? runTidyCommand;
  const quarantineDays = options.quarantineDays ?? DEFAULT_QUARANTINE_DAYS;
  const seen = new Set<string>();
  const projects: TidyProjectResult[] = [];
  const startedAt = Date.now();
  const stopReason = (): string | null => {
    if (options.parentPid !== undefined && process.ppid !== options.parentPid) return "the Operator app that started it is gone";
    if (options.maxMinutes !== undefined && Date.now() - startedAt > options.maxMinutes * 60_000) return `it ran past ${options.maxMinutes} minutes`;
    return null;
  };
  for (const ref of refs) {
    if (wanted && ![ref.projectId, ref.projectName, ref.slug ?? "", ...(ref.aliases ?? [])].some((name) => name.toLowerCase() === wanted)) continue;
    const empty = { projectName: ref.projectName, repoPath: ref.repoPath, worktreesRetired: 0, branchesRetired: 0, worktreesPurged: 0, worktreesSlimmed: 0, archiveDropped: 0, archiveHoldingWork: [], worktreesKept: 0, attention: 0, githubVerified: false, seconds: 0 };
    const stopped = stopReason();
    if (stopped) {
      projects.push({ ...empty, status: "skipped", detail: `Not started: the run stopped because ${stopped}.` });
      continue;
    }
    let top: string | null;
    try {
      top = ref.repoPath && existsSync(ref.repoPath) ? repositoryTop(ref.repoPath) : null;
    } catch (error) {
      // A checkout git can't answer for in time is this project's problem, not the rest's.
      projects.push({ ...empty, status: "error", detail: `Its checkout couldn't be read: ${error instanceof Error ? error.message : String(error)}` });
      continue;
    }
    if (!top) {
      projects.push({ ...empty, status: "skipped", detail: ref.repoPath ? "Its folder isn't a Git checkout on this computer." : "It has no folder." });
      continue;
    }
    // Two registrations of one checkout are tidied once.
    if (seen.has(top)) continue;
    seen.add(top);
    if (options.ifDue && !tidyDue(known[waySyncKey(top)], now)) {
      projects.push({ ...empty, repoPath: top, status: "not-due", detail: "Tidied within the last day." });
      continue;
    }
    const started = Date.now();
    let result: TidyProjectResult;
    let purgeFailed = false;
    // Set only when a stop actually left work undone, so a run that finished just as the clock ran out is ok.
    let cutShort = false;
    const stopNow = (): boolean => {
      if (stopReason() === null) return false;
      cutShort = true;
      return true;
    };
    try {
      const report = tidy({ repo: top, workspace: options.workspace, apply: options.apply, now, shouldStop: stopNow }).data;
      // Each phase looks again before it starts, so an unwatched run stops between them too.
      const purge = options.apply && !stopNow() ? purgeTidyQuarantine(top, { olderThanDays: quarantineDays, now, shouldStop: stopNow }) : null;
      const slim = options.apply && !stopNow() ? slimTidyQuarantine(top, { now, shouldStop: stopNow }) : null;
      // A preview lists the archived work too; only an applied run lets anything go.
      const archive = !stopNow()
        ? reviewTidyArchive(top, { baseRef: report.comparisonRef, mayDrop: options.apply === true && report.fetched, olderThanDays: quarantineDays, now, shouldStop: stopNow })
        : null;
      purgeFailed = (purge?.failed.length ?? 0) + (slim?.failed.length ?? 0) + (archive?.failed.length ?? 0) > 0;
      const kept = report.worktrees.filter((entry) => !entry.retired && entry.verdict !== "protected" && entry.verdict !== "merged" && entry.verdict !== "missing" && entry.verdict !== "detached").length;
      const worktreesRetired = report.worktrees.filter((entry) => entry.retired).length;
      const branchesRetired = report.branches.filter((entry) => entry.retired).length;
      const retirable = report.worktrees.filter((entry) => ["merged", "missing", "detached"].includes(entry.verdict)).length
        + report.branches.filter((entry) => entry.verdict === "merged" || entry.verdict === "stale").length;
      const notes = [
        options.apply ? `Retired ${worktreesRetired} worktree${worktreesRetired === 1 ? "" : "s"} and ${branchesRetired} branch${branchesRetired === 1 ? "" : "es"}` : `${retirable} could be retired`,
        purge && purge.worktreesPurged.length ? `freed the files of ${purge.worktreesPurged.length} quarantined more than ${quarantineDays} days ago` : null,
        purge && purge.failed.length ? `${purge.failed.length} quarantined worktree${purge.failed.length === 1 ? "" : "s"} couldn't be freed` : null,
        slim && slim.worktreesSlimmed.length ? `deleted the dependencies of ${slim.worktreesSlimmed.length} newly quarantined` : null,
        slim && slim.failed.length ? `${slim.failed.length} quarantined worktree${slim.failed.length === 1 ? "" : "s"} couldn't be slimmed (${slim.failed[0].error})` : null,
        archive && archive.failed.length ? `the archive review hit ${archive.failed.length} problem${archive.failed.length === 1 ? "" : "s"} (${archive.failed[0].error})` : null,
        options.apply && !report.fetched ? "main couldn't be fetched, so nothing archived was let go this time" : null,
        archive && archive.dropped.length ? `let go of ${archive.dropped.length} archived item${archive.dropped.length === 1 ? "" : "s"} main already has` : null,
        archive && archive.holdingWork.length ? `${archive.holdingWork.length} archived branch${archive.holdingWork.length === 1 ? " holds" : "es hold"} work main doesn't have` : null,
        report.githubVerificationAvailable ? null : "GitHub couldn't be asked which pull requests merged, so squash merges older than the offline check stay",
        report.fetchNote ? `fetch failed: ${report.fetchNote}` : null
      ].filter(Boolean);
      result = {
        ...empty,
        repoPath: top,
        status: options.apply ? "tidied" : "previewed",
        detail: `${notes.join("; ")}.`,
        worktreesRetired,
        branchesRetired,
        worktreesPurged: purge?.worktreesPurged.length ?? 0,
        worktreesSlimmed: slim?.worktreesSlimmed.length ?? 0,
        archiveDropped: archive?.dropped.length ?? 0,
        archiveHoldingWork: archive?.holdingWork.map((entry) => ({ branch: entry.branch, subject: entry.subject })) ?? [],
        worktreesKept: kept,
        attention: report.needsAttention.length,
        githubVerified: report.githubVerificationAvailable,
        seconds: Math.round((Date.now() - started) / 1000)
      };
    } catch (error) {
      result = { ...empty, repoPath: top, status: "error", detail: error instanceof Error ? error.message : String(error), seconds: Math.round((Date.now() - started) / 1000) };
    }
    projects.push(result);
    if (options.apply && (result.status === "tidied" || result.status === "error")) {
      const run: TidyProjectRun = {
        at: now.toISOString(),
        // A purge that couldn't finish, or a run stopped partway, is tried again in an hour, like any failed run.
        status: result.status === "error" || purgeFailed || cutShort ? "error" : "ok",
        detail: result.detail,
        worktreesRetired: result.worktreesRetired,
        branchesRetired: result.branchesRetired,
        worktreesPurged: result.worktreesPurged,
        attention: result.attention
      };
      try {
        recordTidyRun(stateDir, top, run);
      } catch (error) {
        // The work is done either way; an unrecorded run only means the next look tidies it again.
        problems.push(`${top}: its run could not be recorded (${error instanceof Error ? error.message : String(error)}).`);
      }
    }
  }
  if (options.ifDue && options.apply) recordTidyCheck(stateDir, now);
  return { applied: options.apply === true, held: null, projects, problems };
}

/** The top folder of the checkout holding `folder`, real path, or null when it is not in one. */
function repositoryTop(folder: string): string | null {
  const top = tryGit(folder, ["rev-parse", "--show-toplevel"]);
  if (!top) return null;
  try {
    return realpathSync(top);
  } catch {
    return null;
  }
}

export function renderTidyProjectsSuccess(response: CommandSuccess<TidyProjectsData>): string[] {
  const { applied, held, projects, problems } = response.data;
  const lines = [`Arcadia Tidy — every project${applied ? "" : " (preview; nothing changed)"}`];
  if (held) return [...lines, held];
  for (const project of projects) {
    lines.push(`${project.projectName}: ${project.status}${project.seconds ? ` in ${project.seconds}s` : ""}. ${project.detail}`);
    if (project.worktreesKept) lines.push(`    ${project.worktreesKept} worktree${project.worktreesKept === 1 ? "" : "s"} kept (unmerged or uncommitted work); see \`arcadia tidy --repo ${project.repoPath}\`.`);
    if (project.archiveHoldingWork.length) {
      lines.push(`    Archived work main doesn't have (${project.archiveHoldingWork.length}); keep what matters, \`arcadia tidy undo <run>\` brings a branch back:`);
      for (const entry of project.archiveHoldingWork.slice(0, 20)) lines.push(`      · ${entry.branch} — ${entry.subject}`);
      if (project.archiveHoldingWork.length > 20) lines.push(`      … and ${project.archiveHoldingWork.length - 20} more`);
    }
  }
  for (const problem of problems) lines.push(`Problem: ${problem}`);
  return lines;
}
