import { guidanceResourcesForTarget, inspectGuidanceDelivery } from "./agentGuidance.js";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type Database from "better-sqlite3";
import { getProjectMetadata, listProjects } from "../db/repositories.js";
import { sharesRepository } from "../git/worktrees.js";
import { missingProjectFiles } from "./projectFiles.js";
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
    /** PROJECT.md, .arcadia/ and Notes To Self: the Project's own, so only ever there or missing. */
    projectFiles: WayFileDriftStatus;
  };
  upgradePolicy: string | null;
  /** Arcadia's own repository: the source every adopter copies, so it is current by definition. */
  arcadiaSource: boolean;
  /** What happened the last time Arcadia brought it up to date, or tried to; null when it never has. */
  update?: { at: string; status: string; detail: string; pullRequestUrl: string | null } | null;
  /** Why a stale project isn't getting updates, or null. */
  updateProblem?: string | null;
}

/** One project whose repository should carry the Way, from whichever registry knows it. */
export interface WayProjectRef {
  projectId: string;
  projectName: string;
  repoPath: string | null;
  /** The slug adoption writes into the continuation protocol. An engine Project's slug wins over the loop's. */
  slug?: string | null;
  /** What it is for, in the operator's words; a PROJECT.md started for it says this. */
  goal?: string | null;
  /** Another Project holds its name or short name, so no PROJECT.md may be started claiming it. */
  nameTaken?: boolean;
  /** Which registry listed it. */
  registry?: "loop" | "engine";
  /** Other ids and names the same repository goes by in the other registry, so `--project <either>` finds it. */
  aliases?: string[];
}

/** The one answer `arcadia way` prints and the Operator app shows. */
export interface WayStatus {
  projects: WayDriftReport[];
  totals: { projects: number; current: number; stale: number; unknown: number };
  /** Registries or project files that couldn't be read: the list may be incomplete. */
  problems: string[];
  /** Arcadia keeping projects up to date by itself: when it last looked, and why it sent nothing, if it was held. */
  automatic?: { checkedAt: string | null; problem: string | null };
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
      repoPath: getProjectMetadata(db, project.id)?.repo_path?.trim() || null,
      slug: project.slug ?? null,
      goal: project.goal ?? project.mission,
      registry: "engine" as const
    }));
}

/**
 * One list from several registries (the engine database and the Operator
 * app's loop), one entry per repository: the same folder registered twice is
 * one project, named by the first list that has it. A project with no folder
 * is kept as it is, so it still shows as unknown.
 */
export function mergeWayProjects(...lists: WayProjectRef[][]): WayProjectRef[] {
  const seen = new Map<string, WayProjectRef>();
  const out: WayProjectRef[] = [];
  for (const ref of lists.flat()) {
    if (ref.repoPath) {
      const key = canonicalPath(ref.repoPath);
      const first = seen.get(key);
      if (first) {
        // Across registries only: keep the engine's id and name findable, and its slug over the loop's.
        // Two Projects of one registry on one folder stay as the first one is.
        if (first.registry === "loop" && ref.registry === "engine") {
          first.aliases = [...new Set([...(first.aliases ?? []), ...(ref.aliases ?? []), ref.projectId, ref.projectName])];
          if (ref.slug) first.slug = ref.slug;
          first.goal = first.goal || ref.goal;
        }
        continue;
      }
      const copy = { ...ref };
      seen.set(key, copy);
      out.push(copy);
      continue;
    }
    out.push({ ...ref });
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
export function wayStatus(refs: WayProjectRef[], problems: string[] = []): WayStatus {
  const projects = reportWay(refs);
  return {
    projects,
    totals: {
      projects: projects.length,
      current: projects.filter((project) => project.status === "current").length,
      stale: projects.filter((project) => project.status === "stale").length,
      unknown: projects.filter((project) => project.status === "unknown").length
    },
    problems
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
      files: { constitution: "unknown", agentsRegion: "unknown", continuationProtocol: "unknown", guidanceResources: "unknown", instructionBudget: "unknown", projectFiles: "unknown" },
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
      files: { constitution: "match", agentsRegion: "match", continuationProtocol: "match", guidanceResources: "match", instructionBudget: "match", projectFiles: "match" },
      upgradePolicy: readUpgradePolicy(repoPath),
      arcadiaSource: true
    };
  }

  const files = {
    constitution: compareConstitution(repoPath, canonicalConstitution),
    agentsRegion: compareAgentsRegion(repoPath),
    continuationProtocol: compareContinuationProtocol(repoPath, canonicalProtocolSource),
    guidanceResources: compareGuidanceResources(repoPath),
    instructionBudget: inspectGuidanceDelivery(repoPath).problems.length ? "differs" as const : "match" as const,
    projectFiles: missingProjectFiles(repoPath).length ? "missing" as const : "match" as const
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

/** Arcadia's own checkout, or a worktree of it, at its top: a folder inside it is not the source. */
export function isArcadiaSource(repoPath: string, arcadiaRoot: string): boolean {
  const here = canonicalPath(repoPath);
  if (here === arcadiaRoot) return true;
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: repoPath, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (canonicalPath(top) !== here) return false;
    return sharesRepository(repoPath, arcadiaRoot);
  } catch {
    return false;
  }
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
