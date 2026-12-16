/**
 * The Arcadia Way state of every project, as one answer for both `arcadia way`
 * and the Operator app. Projects come from both registries: the engine
 * database (the CLI's original list) and the loop's project files (the app's
 * list, which New project adds to). The same folder in both is one project.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { openReadOnlyDatabase } from "../db/connection.js";
import { engineWayProjects, mergeWayProjects, wayStatus, type WayProjectRef, type WayStatus } from "../projects/wayDrift.js";
import { getWorkspacePaths } from "../workspace/paths.js";
import { readBoard } from "./board.js";
import { LoopStore } from "./store.js";
import { readWaySync, waySyncKey, wayUpdateProblem } from "./waySync.js";

/** Where the loop keeps its state for a workspace: ARCADIA_LOOP_STATE wins, as in `arcadia loop` (src/commands/loop.ts resolveLoopStateDir). */
export function loopStateDirFor(workspace: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.ARCADIA_LOOP_STATE ? path.resolve(env.ARCADIA_LOOP_STATE) : path.join(workspace, "loop");
}

/** The loop's registered projects, as Way refs (slug for id, title for name). */
export function loopWayProjects(stateDir: string, problems: string[] = []): WayProjectRef[] {
  const store = new LoopStore(stateDir);
  const goals = boardGoals(stateDir);
  const refs: WayProjectRef[] = [];
  for (const slug of store.listProjectSlugs()) {
    try {
      const project = store.readProject(slug);
      if (project) refs.push({ projectId: project.slug, projectName: project.title, repoPath: project.repoPath?.trim() || null, slug: project.slug, goal: goals.get(project.slug) ?? null, registry: "loop" });
    } catch (error) {
      problems.push(`The app's project file for "${slug}" couldn't be read: ${message(error)}`);
    }
  }
  return refs;
}

/** What each Project is for, as the Focus Board says it. A board that can't be read just means no goal is known. */
function boardGoals(stateDir: string): Map<string, string> {
  try {
    return new Map((readBoard(stateDir)?.projects ?? []).flatMap((entry) => (entry.goal?.trim() ? [[entry.slug, entry.goal.trim()] as const] : [])));
  } catch {
    return new Map();
  }
}

/** The engine database's active projects, or none when the workspace has no database yet. */
export function engineWayProjectsAt(workspace: string | null, problems: string[] = []): WayProjectRef[] {
  if (!workspace || !existsSync(getWorkspacePaths(workspace).databaseFile)) return [];
  let db: ReturnType<typeof openReadOnlyDatabase>;
  try {
    db = openReadOnlyDatabase(workspace);
  } catch (error) {
    // A database that can't be opened (locked, native addon missing) still leaves the loop's list to report.
    problems.push(`The engine's project list couldn't be read: ${message(error)}`);
    return [];
  }
  try {
    return engineWayProjects(db);
  } catch (error) {
    problems.push(`The engine's project list couldn't be read: ${message(error)}`);
    return [];
  } finally {
    db.close();
  }
}

/** Every project either registry knows, one per repository: the app's names first, since that is where the operator sees them. */
export function allWayProjects(input: { workspace: string | null; stateDir: string | null }, problems: string[] = []): WayProjectRef[] {
  const loop = input.stateDir ? loopWayProjects(input.stateDir, problems) : [];
  return mergeWayProjects(loop, engineWayProjectsAt(input.workspace, problems));
}

/** The one Way report: the CLI prints it, the app shows it. */
export function wayReport(input: { workspace: string | null; stateDir: string | null }): WayStatus {
  const problems: string[] = [];
  const refs = allWayProjects(input, problems);
  const status = wayStatus(refs, problems);
  const sync = input.stateDir ? readWaySync(input.stateDir) : null;
  for (const project of status.projects) {
    const last = sync && project.repoPath ? sync.projects[waySyncKey(project.repoPath)] : undefined;
    project.update = last ? { at: last.at, status: last.status, detail: last.detail, pullRequestUrl: last.pullRequestUrl } : null;
    // A project that is current has nothing wrong, whatever an older try said.
    project.updateProblem = project.status === "stale" ? wayUpdateProblem(project.projectName, last ?? null) : null;
  }
  return { ...status, automatic: { checkedAt: sync?.checkedAt ?? null, problem: sync?.problem ?? null } };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
