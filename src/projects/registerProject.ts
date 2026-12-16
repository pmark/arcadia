import { realpathSync } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

import { writeTransaction } from "../db/connection.js";
import { getProjectMetadata, listProjects, upsertProject, upsertProjectMetadata } from "../db/repositories.js";

export interface WorkspaceProjectInput {
  slug: string;
  name: string;
  repoPath: string;
  goal?: string | null;
}

export type WorkspaceRegistration =
  | { status: "present"; slug: string }
  | { status: "missing" }
  | { status: "added"; slug: string }
  | { status: "conflict"; reason: string };

/**
 * Put a Project the Operator app knows into the workspace database too, so
 * commands that look a Project up there (`agent-ask`, `docs sync`, `next`)
 * find it. The row carries no Milestone and no Action: those come from the
 * Project's own documents, and registering must never queue work.
 *
 * A folder already registered, under any name or status, is left as it is. A
 * name or short name another Project holds is reported, never merged.
 */
export function ensureWorkspaceProject(
  db: Database.Database,
  input: WorkspaceProjectInput,
  options: { dryRun?: boolean } = {}
): WorkspaceRegistration {
  const look = (): WorkspaceRegistration => {
    const here = canonical(input.repoPath);
    const projects = listProjects(db);
    const same = projects.find((project) => {
      const recorded = getProjectMetadata(db, project.id)?.repo_path?.trim();
      return !!recorded && canonical(recorded) === here;
    });
    if (same) return { status: "present", slug: same.slug };
    const taken = projects.find((project) => project.slug.toLowerCase() === input.slug.toLowerCase() || project.name.toLowerCase() === input.name.trim().toLowerCase());
    if (taken) return { status: "conflict", reason: `the workspace already has a project called ${taken.name} (${taken.slug}) on another folder` };
    return { status: "missing" };
  };
  if (options.dryRun) return look();
  return writeTransaction(db, () => {
    const found = look();
    if (found.status !== "missing") return found;
    const goal = input.goal?.trim() || null;
    const project = upsertProject(db, { name: input.name, slug: input.slug, mission: goal ?? input.name, goal: goal ?? undefined, status: "active" });
    upsertProjectMetadata(db, { projectId: project.id, aliases: [], repoPath: input.repoPath, statusSummary: null, validationCommands: [] });
    return { status: "added", slug: project.slug };
  });
}

function canonical(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}
