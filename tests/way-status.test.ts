import { setupArcadiaProjectContext } from "../src/projects/contextSetup.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mergeWayProjects, reportWay, reportWayDrift } from "../src/projects/wayDrift.js";
import { arcadiaRepoRoot } from "../src/projects/contextSetup.js";
import { LoopApi } from "../src/loop/api.js";
import { wayReport } from "../src/loop/way.js";
import { renderWayStatusSuccess, runWayPropagateCommand, runWayStatusCommand } from "../src/commands/way.js";
import { withDatabase } from "../src/db/connection.js";
import { upsertProject, upsertProjectMetadata } from "../src/db/repositories.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const workspace = mkdtempSync(path.join(tmpdir(), "arcadia-way-status-workspace-"));
  roots.push(workspace);
  initWorkspace(workspace);
  return workspace;
}

function tempRepo(): string {
  const repo = mkdtempSync(path.join(tmpdir(), "arcadia-way-status-repo-"));
  roots.push(repo);
  return repo;
}

/** Writes a repository whose adopted files exactly match Arcadia's own canonical text. */
function writeCurrentAdoption(repo: string): void {
  setupArcadiaProjectContext({ repoPath: repo, identity: { slug: "fixture", name: "Fixture" } });
}

function writeAdoptionPolicy(repo: string, upgradePolicy: string): void {
  const adoptionPath = path.join(repo, ".arcadia/arcadia-way/adoption.json");
  mkdirSync(path.dirname(adoptionPath), { recursive: true });
  writeFileSync(adoptionPath, JSON.stringify({ upgrade_policy: upgradePolicy }), "utf8");
}

describe("reportWayDrift", () => {
  it("reports a project with no configured repository path as unknown, never current", () => {
    const workspace = tempWorkspace();
    withDatabase(workspace, (db) => {
      upsertProject(db, { name: "No Repo", mission: "Ship it.", status: "active" });
    });

    const [report] = withDatabase(workspace, (db) => reportWayDrift(db));

    expect(report.status).toBe("unknown");
    expect(report.repoPath).toBeNull();
    expect(report.files).toEqual({ constitution: "unknown", agentsRegion: "unknown", continuationProtocol: "unknown", guidanceResources: "unknown", instructionBudget: "unknown", projectFiles: "unknown" });
    expect(report.upgradePolicy).toBeNull();
  });

  it("excludes non-active Projects from the report", () => {
    const workspace = tempWorkspace();
    withDatabase(workspace, (db) => {
      upsertProject(db, { name: "Running", mission: "Ship it.", status: "active" });
      upsertProject(db, { name: "Paused", mission: "Not now.", status: "paused" });
    });

    const reports = withDatabase(workspace, (db) => reportWayDrift(db));

    expect(reports.map((report) => report.projectName)).toEqual(["Running"]);
  });

  it("reports a project whose repository path does not exist as unknown", () => {
    const workspace = tempWorkspace();
    withDatabase(workspace, (db) => {
      const project = upsertProject(db, { name: "Ghost", mission: "Ship it.", status: "active" });
      upsertProjectMetadata(db, {
        projectId: project.id,
        aliases: [],
        repoPath: path.join(tmpdir(), "arcadia-way-status-does-not-exist"),
        statusSummary: null,
        validationCommands: []
      });
    });

    const [report] = withDatabase(workspace, (db) => reportWayDrift(db));

    expect(report.status).toBe("unknown");
  });

  it("reports current when the adopted files match Arcadia's canonical text byte for byte", () => {
    const workspace = tempWorkspace();
    const repo = tempRepo();
    writeCurrentAdoption(repo);
    writeAdoptionPolicy(repo, "explicit-only");

    withDatabase(workspace, (db) => {
      const project = upsertProject(db, { name: "Current Adopter", mission: "Ship it.", status: "active" });
      upsertProjectMetadata(db, {
        projectId: project.id,
        aliases: [],
        repoPath: repo,
        statusSummary: null,
        validationCommands: []
      });
    });

    const [report] = withDatabase(workspace, (db) => reportWayDrift(db));

    expect(report.status).toBe("current");
    expect(report.files).toEqual({ constitution: "match", agentsRegion: "match", continuationProtocol: "match", guidanceResources: "match", instructionBudget: "match", projectFiles: "match" });
    expect(report.upgradePolicy).toBe("explicit-only");
  });

  it("reports an adopted repository without its own files as stale, naming them", () => {
    const repo = tempRepo();
    writeCurrentAdoption(repo);
    rmSync(path.join(repo, "PROJECT.md"));
    const [report] = reportWay([{ projectId: "p", projectName: "P", repoPath: repo }]);
    expect(report.status).toBe("stale");
    expect(report.files).toEqual({ constitution: "match", agentsRegion: "match", continuationProtocol: "match", guidanceResources: "match", instructionBudget: "match", projectFiles: "missing" });
  });

  it("names a project as its workspace entry does, and withholds PROJECT.md when the name is taken", () => {
    const workspace = tempWorkspace();
    const [paused, taken] = [tempRepo(), tempRepo()];
    for (const repo of [paused, taken]) {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
      execFileSync("git", ["-c", "user.name=F", "-c", "user.email=f@example.test", "commit", "--allow-empty", "-qm", "f"], { cwd: repo });
    }
    withDatabase(workspace, (db) => {
      const row = upsertProject(db, { name: "Long Name", mission: "Ship it.", status: "paused" });
      upsertProjectMetadata(db, { projectId: row.id, aliases: [], repoPath: paused, statusSummary: null, validationCommands: [] });
      upsertProject(db, { name: "Garden", mission: "Grow.", status: "paused" });
    });
    const loop = new LoopApi(path.join(workspace, "loop"), { ARCADIA_WORKSPACE: workspace });
    loop.registerProject({ slug: "short", title: "Short", repoPath: paused });
    loop.registerProject({ slug: "garden", title: "Garden", repoPath: taken });
    const { summary, workspaceEntries } = runWayPropagateCommand({ workspace, dryRun: true }).data;
    expect(workspaceEntries).toEqual([{ projectName: "Garden", detail: expect.stringMatching(/Not added to the workspace/) }]);
    const files = (name: string) => summary.results.find((result) => result.projectName === name)!.filesChanged;
    expect(files("Short")).toContain("PROJECT.md");
    expect(files("Garden")).not.toContain("PROJECT.md");
    expect(files("Garden")).toContain("docs/notes-to-self.md");
  });

  it("names which managed region differs when the adopted Constitution has drifted", () => {
    const workspace = tempWorkspace();
    const repo = tempRepo();
    writeCurrentAdoption(repo);
    writeFileSync(path.join(repo, "CONSTITUTION.md"), "# An older, edited Constitution\n", "utf8");

    withDatabase(workspace, (db) => {
      const project = upsertProject(db, { name: "Stale Adopter", mission: "Ship it.", status: "active" });
      upsertProjectMetadata(db, {
        projectId: project.id,
        aliases: [],
        repoPath: repo,
        statusSummary: null,
        validationCommands: []
      });
    });

    const [report] = withDatabase(workspace, (db) => reportWayDrift(db));

    expect(report.status).toBe("stale");
    expect(report.files.constitution).toBe("differs");
    expect(report.files.agentsRegion).toBe("match");
    expect(report.files.continuationProtocol).toBe("match");
  });

  it("reports missing managed files rather than treating an unadopted repository as current", () => {
    const workspace = tempWorkspace();
    const repo = tempRepo();

    withDatabase(workspace, (db) => {
      const project = upsertProject(db, { name: "Never Adopted", mission: "Ship it.", status: "active" });
      upsertProjectMetadata(db, {
        projectId: project.id,
        aliases: [],
        repoPath: repo,
        statusSummary: null,
        validationCommands: []
      });
    });

    const [report] = withDatabase(workspace, (db) => reportWayDrift(db));

    expect(report.status).toBe("stale");
    expect(report.files).toEqual({ constitution: "missing", agentsRegion: "missing", continuationProtocol: "missing", guidanceResources: "missing", instructionBudget: "differs", projectFiles: "missing" });
    expect(report.upgradePolicy).toBeNull();
  });

  it("writes nothing to any repository it inspects", () => {
    const workspace = tempWorkspace();
    const repo = tempRepo();
    writeCurrentAdoption(repo);
    writeAdoptionPolicy(repo, "explicit-only");
    const before = snapshot(repo);

    withDatabase(workspace, (db) => {
      const project = upsertProject(db, { name: "Untouched", mission: "Ship it.", status: "active" });
      upsertProjectMetadata(db, {
        projectId: project.id,
        aliases: [],
        repoPath: repo,
        statusSummary: null,
        validationCommands: []
      });
    });

    withDatabase(workspace, (db) => reportWayDrift(db));

    expect(snapshot(repo)).toEqual(before);
  });
});

/** File paths and contents under `repo`, so a write shows up as a diff. */
function snapshot(repo: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else {
        entries[path.relative(repo, full)] = readFileSync(full, "utf8");
      }
    }
  };
  visit(repo);
  return entries;
}

describe("one Way report for the CLI and the Operator app", () => {
  function loopProject(stateDir: string, slug: string, title: string, repoPath: string): void {
    const api = new LoopApi(stateDir, {});
    api.registerProject({ slug, title, repoPath });
  }

  it("lists the app's projects and the engine's, one per repository, and counts them the same way", () => {
    const workspace = tempWorkspace();
    const shared = tempRepo();
    writeCurrentAdoption(shared);
    const engineOnly = tempRepo();
    const appOnly = tempRepo();
    withDatabase(workspace, (db) => {
      for (const [name, repoPath] of [["Shared Engine Name", shared], ["Engine Only", engineOnly]] as const) {
        const project = upsertProject(db, { name, mission: "Ship it.", status: "active" });
        upsertProjectMetadata(db, { projectId: project.id, aliases: [], repoPath, statusSummary: null, validationCommands: [] });
      }
    });
    const stateDir = path.join(workspace, "loop");
    loopProject(stateDir, "shared", "Shared", shared);
    loopProject(stateDir, "app-only", "App Only", appOnly);

    const report = wayReport({ workspace, stateDir });

    expect(report.projects.map((p) => [p.projectName, p.status])).toEqual([
      ["App Only", "stale"],
      ["Shared", "current"],
      ["Engine Only", "stale"]
    ]);
    expect(report.totals).toEqual({ projects: 3, current: 1, stale: 2, unknown: 0 });
    // The CLI prints exactly this report.
    const cli = runWayStatusCommand({ workspace });
    expect(cli.data).toEqual(report);
    expect(renderWayStatusSuccess(cli)[0]).toBe("Arcadia Way — 3 projects (1 current, 2 stale, 0 unknown)");
  });

  it("calls Arcadia's own repository current: it is the source the others copy", () => {
    const [report] = reportWay([{ projectId: "arcadia", projectName: "Arcadia", repoPath: arcadiaRepoRoot() }]);
    expect(report).toMatchObject({ status: "current", arcadiaSource: true });
  });

  it("does not call a folder inside Arcadia the source", () => {
    const [report] = reportWay([{ projectId: "web", projectName: "Web", repoPath: path.join(arcadiaRepoRoot(), "apps", "web") }]);
    expect(report.arcadiaSource).toBe(false);
  });

  it("keeps the other registry's id, name and engine slug on a shared repository", () => {
    const merged = mergeWayProjects(
      [{ projectId: "ppn", projectName: "PPN", repoPath: "/tmp", slug: "ppn", registry: "loop" }],
      [{ projectId: "prj_1", projectName: "Private Practice Now", repoPath: "/tmp/", slug: "private-practice-now", registry: "engine" }]
    );
    expect(merged).toEqual([expect.objectContaining({ projectId: "ppn", projectName: "PPN", slug: "private-practice-now", aliases: ["prj_1", "Private Practice Now"] })]);
  });

  it("keeps the first of two engine Projects on one folder as it is", () => {
    const merged = mergeWayProjects([
      { projectId: "a", projectName: "A", repoPath: "/tmp", slug: "a", registry: "engine" },
      { projectId: "b", projectName: "B", repoPath: "/tmp", slug: "b", registry: "engine" }
    ]);
    expect(merged).toEqual([{ projectId: "a", projectName: "A", repoPath: "/tmp", slug: "a", registry: "engine" }]);
  });
});
