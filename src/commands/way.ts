import { existsSync } from "node:fs";
import type { CommandSuccess } from "../cli/response.js";
import { createSuccess } from "../cli/response.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { withDatabase } from "../db/connection.js";
import type { WayDriftReport, WayStatus } from "../projects/wayDrift.js";
import { allWayProjects, loopStateDirFor, wayReport } from "../loop/way.js";
import { runWayPropagation, type WayPropagationSummary } from "../projects/wayPropagate.js";
import { agentIdentityEnvironment, resolveAgentIdentity } from "../codingAgents/agentIdentity.js";
import { validationError } from "../cli/errors.js";
import { ensureWorkspaceProject } from "../projects/registerProject.js";

export type WayStatusCommandData = WayStatus;

/** The same report the Operator app shows (src/loop/way.ts): the engine's projects and the app's, one per repository. */
export function runWayStatusCommand(options: { workspace: string }): CommandSuccess<WayStatusCommandData> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  return createSuccess({
    command: "way",
    workspace: workspacePath,
    data: wayReport({ workspace: workspacePath, stateDir: loopStateDirFor(workspacePath) })
  });
}

const FILE_LABELS: Record<keyof WayDriftReport["files"], string> = {
  constitution: "CONSTITUTION.md",
  agentsRegion: "AGENTS.md region",
  guidanceResources: "Indexed agent guidance",
  instructionBudget: "Instruction delivery budget",
  continuationProtocol: "docs/agent-continuation-protocol.md",
  projectFiles: "The project's own files (PROJECT.md, .arcadia/, docs/notes-to-self.md)"
};

export function renderWayStatusSuccess(response: CommandSuccess<WayStatusCommandData>): string[] {
  const { projects, totals, problems } = response.data;
  const warnings = problems.map((problem) => `Incomplete: ${problem}`);

  if (projects.length === 0) {
    return [...warnings, "No projects yet."];
  }

  const lines: string[] = [
    ...warnings,
    `Arcadia Way — ${totals.projects} project${totals.projects === 1 ? "" : "s"}` +
      ` (${totals.current} current, ${totals.stale} stale, ${totals.unknown} unknown)`,
    ""
  ];

  for (const project of projects) {
    lines.push(`${project.projectName}  [${project.status}${project.arcadiaSource ? ", the source" : ""}]`);

    if (!project.repoPath) {
      lines.push("  Repository path is not configured.");
      continue;
    }
    if (project.status === "unknown") {
      lines.push(`  Repository path unreachable: ${project.repoPath}`);
      continue;
    }

    lines.push(`  Repo: ${project.repoPath}`);
    if (project.arcadiaSource) {
      lines.push("  Arcadia's own repository: every other project copies its Way from here.");
      continue;
    }
    if (project.status === "stale") {
      const drifted = (Object.keys(project.files) as Array<keyof WayDriftReport["files"]>)
        .filter((key) => project.files[key] !== "match")
        .map((key) => `${FILE_LABELS[key]} (${project.files[key]})`);
      lines.push(`  Drifted: ${drifted.join(", ")}`);
    }
    lines.push(`  Upgrade policy: ${project.upgradePolicy ?? "none declared"}`);
  }

  return lines;
}

export interface WayPropagateCommandData {
  summary: WayPropagationSummary;
  /** Projects only the Operator app knew, and what happened (or, on a dry run, would happen) to their workspace entry. */
  workspaceEntries: { projectName: string; detail: string }[];
}

export function runWayPropagateCommand(options: {
  workspace: string;
  project?: string;
  dryRun?: boolean;
  learningOnly?: boolean;
  agent?: string;
  tier?: string;
}): CommandSuccess<WayPropagateCommandData> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  if (!options.dryRun && (!options.agent || !options.tier)) {
    throw validationError("Way propagation apply requires --agent and --tier so commits never inherit the operator identity.");
  }
  const gitEnv = options.dryRun ? undefined : agentIdentityEnvironment(resolveAgentIdentity(options.agent!, options.tier!, "builder"));
  // The same projects `arcadia way` lists, so every stale one it shows can be brought current.
  const projects = allWayProjects({ workspace: workspacePath, stateDir: loopStateDirFor(workspacePath) });
  const wanted = options.project?.trim().toLowerCase();
  const { summary, workspaceEntries } = withDatabase(workspacePath, (db) => {
    const entries: WayPropagateCommandData["workspaceEntries"] = [];
    for (const ref of options.learningOnly ? [] : projects) {
      if (ref.registry !== "loop" || !ref.slug || !ref.repoPath || !existsSync(ref.repoPath)) continue;
      if (wanted && ![ref.projectId, ref.projectName, ...(ref.aliases ?? [])].some((name) => name.toLowerCase() === wanted)) continue;
      const result = ensureWorkspaceProject(db, { slug: ref.slug, name: ref.projectName, repoPath: ref.repoPath, goal: ref.goal }, { dryRun: options.dryRun });
      // PROJECT.md must name the row that holds this folder, and never a name another Project holds.
      if (result.status === "added" || result.status === "present") ref.slug = result.slug;
      if (result.status === "conflict") ref.nameTaken = true;
      if (result.status === "added") entries.push({ projectName: ref.projectName, detail: `Added to the workspace as ${result.slug}.` });
      if (result.status === "missing") entries.push({ projectName: ref.projectName, detail: `Would be added to the workspace as ${ref.slug}.` });
      if (result.status === "conflict") entries.push({ projectName: ref.projectName, detail: `Not added to the workspace: ${result.reason}.` });
    }
    return {
      summary: runWayPropagation({ db, projects, projectIdentifier: options.project, dryRun: options.dryRun, learningOnly: options.learningOnly, gitEnv }),
      workspaceEntries: entries
    };
  });

  return createSuccess({
    command: "way.propagate",
    workspace: workspacePath,
    data: { summary, workspaceEntries }
  });
}

export function renderWayPropagateSuccess(response: CommandSuccess<WayPropagateCommandData>): string[] {
  const { summary, workspaceEntries } = response.data;
  const lines: string[] = [
    `Arcadia Way propagation${summary.dryRun ? " (dry run)" : ""} — ${summary.results.length} project${summary.results.length === 1 ? "" : "s"}`,
    "",
    ...workspaceEntries.map((entry) => `${entry.projectName}: ${entry.detail}`),
    ...(workspaceEntries.length ? [""] : [])
  ];

  for (const result of summary.results) {
    lines.push(`${result.projectName}  [${result.status}]`);
    lines.push(`  ${result.detail}`);
    if (result.pullRequestUrl) lines.push(`  Pull request: ${result.pullRequestUrl}`);
    if (result.candidatePath) lines.push(`  Candidate: ${result.candidatePath} (${result.candidateBranch ?? "detached"} @ ${result.candidateHead ?? "unresolved"})`);
    if (result.filesChanged.length > 0) lines.push(`  Files: ${result.filesChanged.join(", ")}`);
    if (result.unmanageable.length > 0) lines.push(`  Unmanageable: ${result.unmanageable.join(", ")}`);
  }

  return lines;
}
