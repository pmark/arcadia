import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runTidyCommand, runTidyUndoCommand, type TidyCommandOptions } from "../src/commands/tidy.js";
import { runTidyProjectsCommand } from "../src/commands/tidyProjects.js";
import { tidySyncFor } from "../src/commands/loop.js";
import { withDatabase } from "../src/db/connection.js";
import { upsertProject, upsertProjectMetadata } from "../src/db/repositories.js";
import { listTidyRuns, purgeTidyQuarantine } from "../src/git/quarantine.js";
import { readTidySync, requestTidy, tidyDue } from "../src/loop/tidySync.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const roots: string[] = [];
const temp = (name: string): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `arcadia-tidy-projects-${name}-`)));
  roots.push(dir);
  return dir;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  delete process.env.ARCADIA_WORKSPACE;
});
const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo(): string {
  const root = temp("repo");
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  writeFileSync(path.join(root, "README.md"), "# base\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return root;
}

function workspaceWith(...repos: string[]): string {
  const workspace = temp("workspace");
  initWorkspace(workspace);
  withDatabase(workspace, (db) => {
    repos.forEach((repoPath, i) => {
      const row = upsertProject(db, { name: `Project ${i + 1}`, mission: "Ship it.", status: "active" });
      upsertProjectMetadata(db, { projectId: row.id, aliases: [], repoPath, statusSummary: null, validationCommands: [] });
    });
  });
  process.env.ARCADIA_WORKSPACE = workspace;
  return workspace;
}

/** A worktree whose branch already landed on main by fast-forward, an hour-old shape tidy retires. */
function landedWorktree(root: string, name: string): string {
  const target = path.join(path.dirname(root), `${path.basename(root)}-${name}`);
  git(root, "worktree", "add", "-q", "-b", `claude/${name}`, target, "main");
  roots.push(target);
  writeFileSync(path.join(target, `${name}.txt`), "x\n");
  writeFileSync(path.join(target, ".env.local"), "ignored\n");
  writeFileSync(path.join(target, ".gitignore"), ".env.local\n");
  git(target, "add", ".gitignore", `${name}.txt`);
  git(target, "commit", "-q", "-m", name);
  git(root, "merge", "-q", "--ff-only", `claude/${name}`);
  return realpathSync(target);
}

const tidyNoNetwork = (options: TidyCommandOptions) => runTidyCommand({ ...options, noFetch: true, noGithub: true, liveProcessCwds: () => new Set() });

describe("tidyDue", () => {
  const at = "2026-12-18T00:00:00.000Z";
  it("is due with no record, a day after the last run, and an hour after a failure", () => {
    expect(tidyDue(undefined, new Date(at))).toBe(true);
    expect(tidyDue({ at, status: "ok" }, new Date("2026-12-18T23:00:00Z"))).toBe(false);
    expect(tidyDue({ at, status: "ok" }, new Date("2026-12-19T00:00:00Z"))).toBe(true);
    expect(tidyDue({ at, status: "error" }, new Date("2026-12-18T01:00:00Z"))).toBe(true);
  });

  it("comes sooner once new merges ask for it, but not within two hours of the last run", () => {
    const entry = { at, status: "ok" as const, requestedAt: "2026-12-18T00:30:00.000Z" };
    expect(tidyDue(entry, new Date("2026-12-18T01:30:00Z"))).toBe(false);
    expect(tidyDue(entry, new Date("2026-12-18T02:00:00Z"))).toBe(true);
    expect(tidyDue({ ...entry, requestedAt: "2026-12-17T23:00:00.000Z" }, new Date("2026-12-18T02:00:00Z"))).toBe(false);
  });
});

describe("the tidy ledger lock", () => {
  it("takes over a lock a crashed writer left, but never one another writer holds now", () => {
    const stateDir = temp("state");
    const a = repo();
    const lock = path.join(stateDir, "tidy-sync.json.lock");
    writeFileSync(lock, "99999999");
    expect(requestTidy(stateDir, a)).toBe(false);
    expect(readFileSync(lock, "utf8")).toBe("99999999");

    const old = new Date(Date.now() - 5 * 60_000);
    utimesSync(lock, old, old);
    expect(requestTidy(stateDir, a)).toBe(true);
    expect(existsSync(lock)).toBe(false);
    expect(existsSync(`${lock}.reclaim`)).toBe(false);
    expect(Object.values(readTidySync(stateDir).projects)[0]?.requestedAt).toBeTruthy();
  });

  it("never removes an old lock whose owner is still running, nor one another reclaimer holds", () => {
    const stateDir = temp("state");
    const a = repo();
    const lock = path.join(stateDir, "tidy-sync.json.lock");
    const old = new Date(Date.now() - 5 * 60_000);
    writeFileSync(lock, String(process.pid));
    utimesSync(lock, old, old);
    expect(requestTidy(stateDir, a)).toBe(false);
    expect(existsSync(lock)).toBe(true);

    writeFileSync(lock, "99999999");
    utimesSync(lock, old, old);
    writeFileSync(`${lock}.reclaim`, String(process.pid));
    utimesSync(`${lock}.reclaim`, old, old);
    expect(requestTidy(stateDir, a)).toBe(false);
    expect(existsSync(lock)).toBe(true);
    expect(existsSync(`${lock}.reclaim`)).toBe(true);
  });
});

describe("arcadia tidy projects", () => {
  it("previews every project's repository and changes nothing", () => {
    const a = repo();
    const b = repo();
    const tree = landedWorktree(a, "landed");
    workspaceWith(a, b);

    const data = runTidyProjectsCommand({ tidy: tidyNoNetwork }).data;
    expect(data.projects.map((p) => p.status).sort()).toEqual(["previewed", "previewed"]);
    expect(data.projects.find((p) => p.repoPath === a)?.detail).toMatch(/^1 could be retired/);
    expect(existsSync(tree)).toBe(true);
  });

  it("tidies due projects with --if-due --apply, records it, and skips them until tomorrow", () => {
    const a = repo();
    const tree = landedWorktree(a, "landed");
    const workspace = workspaceWith(a);
    const stateDir = path.join(workspace, "loop");

    const first = runTidyProjectsCommand({ tidy: tidyNoNetwork, apply: true, ifDue: true, now: new Date("2026-12-18T10:00:00Z") }).data;
    expect(first.projects[0]).toMatchObject({ status: "tidied", worktreesRetired: 1 });
    expect(existsSync(tree)).toBe(false);
    expect(readTidySync(stateDir).projects[a]).toMatchObject({ status: "ok", worktreesRetired: 1 });

    const again = runTidyProjectsCommand({ tidy: tidyNoNetwork, apply: true, ifDue: true, now: new Date("2026-12-18T15:00:00Z") }).data;
    expect(again.projects[0].status).toBe("not-due");

    requestTidy(stateDir, a, new Date("2026-12-18T14:00:00Z"));
    const asked = runTidyProjectsCommand({ tidy: tidyNoNetwork, apply: true, ifDue: true, now: new Date("2026-12-18T15:00:00Z") }).data;
    expect(asked.projects[0].status).toBe("tidied");
  });

  it("records a failing project and carries on with the rest", () => {
    const a = repo();
    const b = repo();
    const workspace = workspaceWith(a, b);
    const data = runTidyProjectsCommand({
      tidy: (options) => { if (options.repo === a) throw new Error("boom"); return tidyNoNetwork(options); },
      apply: true,
      ifDue: true,
      now: new Date("2026-12-18T10:00:00Z")
    }).data;
    expect(data.projects.find((p) => p.repoPath === a)?.status).toBe("error");
    expect(data.projects.find((p) => p.repoPath === b)?.status).toBe("tidied");
    expect(readTidySync(path.join(workspace, "loop")).projects[a]).toMatchObject({ status: "error", detail: "boom" });
  });

  it("hands --apply and --json to the subcommand even though the parent tidy command knows them too", () => {
    const workspace = workspaceWith(repo());
    const out = execFileSync(process.execPath, ["--import", "tsx", path.resolve("src/cli.ts"), "tidy", "projects", "--apply", "--json", "--workspace", workspace], {
      encoding: "utf8",
      env: { ...process.env, ARCADIA_WORKSPACE: workspace }
    });
    expect(JSON.parse(out).data.applied).toBe(true);
  }, 60_000);

  it("is switched off with ARCADIA_TIDY_DAILY=0 and only runs for the workspace's own loop state", () => {
    const workspace = workspaceWith(repo());
    expect(tidySyncFor(path.join(workspace, "loop"), { ARCADIA_WORKSPACE: workspace })).toBeDefined();
    expect(tidySyncFor(path.join(workspace, "loop"), { ARCADIA_WORKSPACE: workspace, ARCADIA_TIDY_DAILY: "0" })).toBeUndefined();
    expect(tidySyncFor(temp("elsewhere"), { ARCADIA_WORKSPACE: workspace })).toBeUndefined();
  });
});

describe("tidy purge", () => {
  it("frees a quarantined worktree's files only after the retention, and undo still re-creates it at its commit", () => {
    const a = repo();
    const tree = landedWorktree(a, "old");
    workspaceWith(a);
    const head = git(tree, "rev-parse", "HEAD");
    const applied = tidyNoNetwork({ repo: a, apply: true });
    expect(applied.data.worktrees.find((w) => w.path === tree)?.retired).toBe(true);
    const [run] = listTidyRuns(a);
    const quarantined = run.worktrees[0].quarantineDir;
    expect(existsSync(quarantined)).toBe(true);

    expect(purgeTidyQuarantine(a, { olderThanDays: 14 }).worktreesPurged).toEqual([]);
    expect(existsSync(quarantined)).toBe(true);

    const later = new Date(Date.now() + 15 * 24 * 60 * 60_000);
    expect(purgeTidyQuarantine(a, { olderThanDays: 14, now: later }).worktreesPurged).toEqual([tree]);
    expect(existsSync(quarantined)).toBe(false);
    expect(listTidyRuns(a)[0].worktrees[0].purgedAt).toBeTruthy();
    // Nothing more to free a second time.
    expect(purgeTidyQuarantine(a, { olderThanDays: 14, now: later }).worktreesPurged).toEqual([]);

    const undone = runTidyUndoCommand({ repo: a, run: run.run }).data;
    expect(undone.worktreesRestored).toEqual([tree]);
    expect(git(tree, "rev-parse", "HEAD")).toBe(head);
    expect(existsSync(path.join(tree, "old.txt"))).toBe(true);
  });

  it("re-creates a purged worktree detached at its commit when its branch is checked out elsewhere", () => {
    const a = repo();
    const tree = landedWorktree(a, "elsewhere");
    workspaceWith(a);
    const head = git(tree, "rev-parse", "HEAD");
    tidyNoNetwork({ repo: a, apply: true });
    const [run] = listTidyRuns(a);
    purgeTidyQuarantine(a, { olderThanDays: 1, now: new Date(Date.now() + 2 * 24 * 60 * 60_000) });
    // The branch comes back on undo; occupy it first with a fresh worktree of its own.
    git(a, "branch", "claude/elsewhere", head);
    const other = path.join(path.dirname(a), `${path.basename(a)}-other`);
    roots.push(other);
    git(a, "worktree", "add", "-q", other, "claude/elsewhere");

    const undone = runTidyUndoCommand({ repo: a, run: run.run }).data;
    expect(undone.worktreesRestored).toEqual([tree]);
    expect(git(tree, "rev-parse", "HEAD")).toBe(head);
  });

  it("puts back files a purge moved aside but stopped before recording, so undo still has them", () => {
    const a = repo();
    const tree = landedWorktree(a, "interrupted");
    workspaceWith(a);
    tidyNoNetwork({ repo: a, apply: true });
    const [run] = listTidyRuns(a);
    const quarantined = run.worktrees[0].quarantineDir;
    // The purge's first step, with the process gone before its manifest write.
    const purging = path.join(git(a, "rev-parse", "--path-format=absolute", "--git-common-dir"), "arcadia-tidy", "purging");
    mkdirSync(purging, { recursive: true });
    renameSync(quarantined, path.join(purging, `${run.run}-${path.basename(quarantined)}`));

    expect(purgeTidyQuarantine(a, { olderThanDays: 14 }).worktreesPurged).toEqual([]);
    expect(existsSync(quarantined)).toBe(true);
    expect(listTidyRuns(a)[0].worktrees[0].purgedAt).toBeUndefined();

    runTidyUndoCommand({ repo: a, run: run.run });
    expect(readFileSync(path.join(tree, ".env.local"), "utf8")).toBe("ignored\n");
  });

  it("never runs while another purge or undo holds the repository, and leaves that holder's lock alone", () => {
    const a = repo();
    landedWorktree(a, "busy");
    workspaceWith(a);
    tidyNoNetwork({ repo: a, apply: true });
    const [run] = listTidyRuns(a);
    const lock = path.join(git(a, "rev-parse", "--path-format=absolute", "--git-common-dir"), "arcadia-tidy", "quarantine.lock");
    writeFileSync(lock, String(process.ppid));
    const old = new Date(Date.now() - 5 * 60_000);
    utimesSync(lock, old, old);

    const purge = purgeTidyQuarantine(a, { olderThanDays: 1, now: new Date(Date.now() + 2 * 24 * 60 * 60_000) });
    expect(purge.worktreesPurged).toEqual([]);
    expect(purge.failed[0]?.error).toMatch(/Another purge or undo/);
    expect(() => runTidyUndoCommand({ repo: a, run: run.run })).toThrow(/purge or another undo/);
    expect(readFileSync(lock, "utf8")).toBe(String(process.ppid));
    expect(existsSync(run.worktrees[0].quarantineDir)).toBe(true);
  });

  it("never mistakes a quarantined worktree named like a leftover for one, and does not record a missing folder as purged", () => {
    const a = repo();
    const tree = landedWorktree(a, "x.purging");
    workspaceWith(a);
    tidyNoNetwork({ repo: a, apply: true });
    const [run] = listTidyRuns(a);
    const quarantined = run.worktrees[0].quarantineDir;
    expect(purgeTidyQuarantine(a, { olderThanDays: 14 }).worktreesPurged).toEqual([]);
    expect(existsSync(quarantined)).toBe(true);

    rmSync(quarantined, { recursive: true, force: true });
    const purge = purgeTidyQuarantine(a, { olderThanDays: 1, now: new Date(Date.now() + 2 * 24 * 60 * 60_000) });
    expect(purge.worktreesPurged).toEqual([]);
    expect(purge.failed.map((f) => f.path)).toEqual([tree]);
    expect(listTidyRuns(a)[0].worktrees[0].purgedAt).toBeUndefined();
  });
});
