import { guidanceResourcesForTarget, inspectGuidanceDelivery } from "./agentGuidance.js";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { getProjectMetadata, listProjects } from "../db/repositories.js";
import { sharesRepository } from "../git/worktrees.js";
import {
  arcadiaRepoRoot,
  adoptContinuationProtocol,
  adoptGuidanceResource,
  CONTINUATION_PROTOCOL_FILE,
  readAdoptedConstitution,
  readAdoptedFile,
  updateAgentsMarkdown
} from "./contextSetup.js";


const ADOPTION_FILE = ".arcadia/arcadia-way/adoption.json";

export type WayFileDriftStatus = "match" | "differs" | "missing" | "unknown";

export interface WayDriftReport {
  projectId: string;
  projectName: string;
  repoPath: string | null;
  /** "unknown" whenever the repository path is unset or unreachable -- never assumed current. */
  status: "current" | "stale" | "unknown";
  files: {
    constitution: WayFileDriftStatus;
    agentsRegion: WayFileDriftStatus;
    continuationProtocol: WayFileDriftStatus;
    guidanceResources: WayFileDriftStatus;
    instructionBudget: WayFileDriftStatus;
  };
  upgradePolicy: string | null;
  /** Arcadia's own repository: the source every adopter copies, so it is current by definition. */
  arcadiaSource: boolean;
}

/** One project whose repository should carry the Way, from whichever registry knows it. */
export interface WayProjectRef {
  projectId: string;
  projectName: string;
  repoPath: string | null;
}

/** The one answer `arcadia way` prints and the Operator app shows. */
export interface WayStatus {
  projects: WayDriftReport[];
  totals: { projects: number; current: number; stale: number; unknown: number };
}

/**
 * Reports, per registered project, whether its adopted copies of
 * `CONSTITUTION.md`, the shared `AGENTS.md` region, and
 * `docs/agent-continuation-protocol.md` still match Arcadia's own canonical
 * text -- without writing anything anywhere.
 *
 * Drift detection reuses the same pure generator functions `setup-context`
 * writes with (`updateAgentsMarkdown`, `adoptContinuationProtocol`): a file is
 * current exactly when regenerating it from the canonical source reproduces
 * its own bytes. That keeps the read side and the write side from being two
 * separate statements of what "adopted" means.
 */
export function reportWayDrift(db: Database.Database): WayDriftReport[] {
  return reportWay(engineWayProjects(db));
}

/** The engine database's active Projects, as Way refs. */
export function engineWayProjects(db: Database.Database): WayProjectRef[] {
  return listProjects(db)
    .filter((project) => project.status === "active")
    .map((project) => ({
      projectId: project.id,
      projectName: project.name,
      repoPath: getProjectMetadata(db, project.id)?.repo_path?.trim() || null
    }));
}

/**
 * One list from several registries (the engine database and the Operator
 * app's loop), one entry per repository: the same folder registered twice is
 * one project, named by the first list that has it. A project with no folder
 * is kept as it is, so it still shows as unknown.
 */
export function mergeWayProjects(...lists: WayProjectRef[][]): WayProjectRef[] {
  const seen = new Set<string>();
  const out: WayProjectRef[] = [];
  for (const ref of lists.flat()) {
    if (ref.repoPath) {
      const key = canonicalPath(ref.repoPath);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(ref);
  }
  return out;
}

/** Every listed project's Way state, checked one way, in list order. */
export function reportWay(refs: WayProjectRef[]): WayDriftReport[] {
  const canonicalConstitution = readAdoptedConstitution();
  const canonicalProtocolSource = readAdoptedFile(CONTINUATION_PROTOCOL_FILE);
  const arcadiaRoot = safeRealpath(arcadiaRepoRoot());
  return refs.map((ref) => buildDriftReport(ref, canonicalConstitution, canonicalProtocolSource, arcadiaRoot));
}

/** The report and its counts, as both the CLI and the app give them. */
export function wayStatus(refs: WayProjectRef[]): WayStatus {
  const projects = reportWay(refs);
  return {
    projects,
    totals: {
      projects: projects.length,
      current: projects.filter((project) => project.status === "current").length,
      stale: projects.filter((project) => project.status === "stale").length,
      unknown: projects.filter((project) => project.status === "unknown").length
    }
  };
}

function buildDriftReport(
  ref: WayProjectRef,
  canonicalConstitution: string | null,
  canonicalProtocolSource: string | null,
  arcadiaRoot: string | null
): WayDriftReport {
  const { projectId, projectName, repoPath } = ref;
  if (!repoPath || !isReachableDirectory(repoPath)) {
    return {
      projectId,
      projectName,
      repoPath,
      status: "unknown",
      files: { constitution: "unknown", agentsRegion: "unknown", continuationProtocol: "unknown", guidanceResources: "unknown", instructionBudget: "unknown" },
      upgradePolicy: null,
      arcadiaSource: false
    };
  }

  // Arcadia's own checkout holds the source text. Its guidance files carry no
  // adopter markers, so comparing it with an adopted copy of itself always
  // "differs": it is the canonical copy, current by definition.
  if (arcadiaRoot && isArcadiaSource(repoPath, arcadiaRoot)) {
    return {
      projectId,
      projectName,
      repoPath,
      status: "current",
      files: { constitution: "match", agentsRegion: "match", continuationProtocol: "match", guidanceResources: "match", instructionBudget: "match" },
      upgradePolicy: readUpgradePolicy(repoPath),
      arcadiaSource: true
    };
  }

  const files = {
    constitution: compareConstitution(repoPath, canonicalConstitution),
    agentsRegion: compareAgentsRegion(repoPath),
    continuationProtocol: compareContinuationProtocol(repoPath, canonicalProtocolSource),
    guidanceResources: compareGuidanceResources(repoPath),
    instructionBudget: inspectGuidanceDelivery(repoPath).problems.length ? "differs" as const : "match" as const
  };
  const stale = Object.values(files).some((status) => status !== "match");

  return {
    projectId,
    projectName,
    repoPath,
    status: stale ? "stale" : "current",
    files,
    upgradePolicy: readUpgradePolicy(repoPath),
    arcadiaSource: false
  };
}

function compareConstitution(repoPath: string, canonical: string | null): WayFileDriftStatus {
  if (canonical === null) return "unknown";
  const target = readIfExists(path.join(repoPath, "CONSTITUTION.md"));
  if (target === null) return "missing";
  return target === canonical ? "match" : "differs";
}

function compareAgentsRegion(repoPath: string): WayFileDriftStatus {
  const target = readIfExists(path.join(repoPath, "AGENTS.md"));
  if (target === null) return "missing";
  return updateAgentsMarkdown(target) === target ? "match" : "differs";
}

function compareContinuationProtocol(repoPath: string, canonicalSource: string | null): WayFileDriftStatus {
  if (canonicalSource === null) return "unknown";
  const target = readIfExists(path.join(repoPath, CONTINUATION_PROTOCOL_FILE));
  if (target === null) return "missing";
  return adoptContinuationProtocol(canonicalSource, target, null) === target ? "match" : "differs";
}

function readUpgradePolicy(repoPath: string): string | null {
  const raw = readIfExists(path.join(repoPath, ADOPTION_FILE));
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as { upgrade_policy?: unknown };
    return typeof parsed.upgrade_policy === "string" ? parsed.upgrade_policy : null;
  } catch {
    return null;
  }
}

function isArcadiaSource(repoPath: string, arcadiaRoot: string): boolean {
  if (canonicalPath(repoPath) === arcadiaRoot) return true;
  try { return sharesRepository(repoPath, arcadiaRoot); } catch { return false; }
}

function canonicalPath(repoPath: string): string {
  return safeRealpath(repoPath) ?? path.resolve(repoPath);
}

function safeRealpath(target: string): string | null {
  try { return realpathSync(target); } catch { return null; }
}

function isReachableDirectory(repoPath: string): boolean {
  try {
    return existsSync(repoPath) && statSync(repoPath).isDirectory();
  } catch {
    return false;
  }
}

function readIfExists(filePath: string): string | null {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function compareGuidanceResources(repoPath: string): WayFileDriftStatus {
  try {
    let status: WayFileDriftStatus = "match";
    for (const resource of guidanceResourcesForTarget(repoPath, readAdoptedFile)) {
      const actual = readIfExists(path.join(repoPath, resource.path));
      if (actual === null) return "missing";
      if (adoptGuidanceResource(resource, actual) !== actual) status = "differs";
    }
    return status;
  } catch { return "unknown"; }
}
