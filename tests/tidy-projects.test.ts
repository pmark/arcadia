import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runTidyCommand, runTidyUndoCommand, type TidyCommandOptions } from "../src/commands/tidy.js";
import { runTidyProjectsCommand } from "../src/commands/tidyProjects.js";
import { tidyFailure, tidySyncFor } from "../src/commands/loop.js";
import { withDatabase } from "../src/db/connection.js";
import { upsertProject, upsertProjectMetadata } from "../src/db/repositories.js";
import { listTidyRuns, purgeTidyQuarantine, reviewTidyArchive, slimTidyQuarantine } from "../src/git/quarantine.js";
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

  it("says how a silent tidy child ended instead of only its command line", () => {
    const failed = (fields: object) => Object.assign(new Error("Command failed: node cli.ts tidy projects"), fields);
    expect(tidyFailure(failed({ code: 1 }), "warning\nFetch failed: offline\n")).toBe("Fetch failed: offline");
    expect(tidyFailure(failed({ killed: true, signal: "SIGTERM" }), "")).toBe("it was stopped (SIGTERM) after its time limit");
    expect(tidyFailure(failed({ signal: "SIGKILL" }), "")).toBe("it was stopped by SIGKILL");
    expect(tidyFailure(failed({ code: 3 }), "")).toBe("it exited with code 3 and printed no error");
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

describe("what the archive is worth", () => {
  it("deletes only the dependencies of a quarantined worktree, and undo still brings its code back", () => {
    const a = repo();
    // A folder the project commits under a cache's name is code: it must survive slimming.
    mkdirSync(path.join(a, "site", ".next"), { recursive: true });
    writeFileSync(path.join(a, "site", ".next", "routes.json"), "{}\n");
    git(a, "add", "site");
    git(a, "commit", "-q", "-m", "commit a folder named like a cache");
    const tree = landedWorktree(a, "deps");
    // Ignored, as every project ignores its dependencies.
    writeFileSync(path.join(git(a, "rev-parse", "--path-format=absolute", "--git-common-dir"), "info", "exclude"), "node_modules\n.next\n.pnpm-store\n");
    mkdirSync(path.join(tree, "node_modules", "left-pad"), { recursive: true });
    writeFileSync(path.join(tree, "node_modules", "left-pad", "index.js"), "x\n");
    mkdirSync(path.join(tree, "apps", "web", "node_modules"), { recursive: true });
    mkdirSync(path.join(tree, "apps", "web", ".next"), { recursive: true });
    mkdirSync(path.join(tree, ".pnpm-store", "v11"), { recursive: true });
    const outside = temp("outside");
    writeFileSync(path.join(outside, "keep.txt"), "keep\n");
    mkdirSync(path.join(tree, "linked"), { recursive: true });
    symlinkSync(outside, path.join(tree, "linked", "node_modules"));
    workspaceWith(a);
    tidyNoNetwork({ repo: a, apply: true });
    const [run] = listTidyRuns(a);
    const quarantined = path.join(run.worktrees[0].quarantineDir, "worktree");

    expect(slimTidyQuarantine(a).worktreesSlimmed).toEqual([tree]);
    expect(existsSync(path.join(quarantined, "node_modules"))).toBe(false);
    expect(existsSync(path.join(quarantined, "apps", "web", "node_modules"))).toBe(false);
    expect(existsSync(path.join(quarantined, "apps", "web", ".next"))).toBe(false);
    expect(existsSync(path.join(quarantined, ".pnpm-store"))).toBe(false);
    expect(existsSync(path.join(quarantined, "linked", "node_modules"))).toBe(false);
    // A link is removed as a link: what it pointed at is untouched.
    expect(readFileSync(path.join(outside, "keep.txt"), "utf8")).toBe("keep\n");
    expect(existsSync(path.join(quarantined, "deps.txt"))).toBe(true);
    expect(readFileSync(path.join(quarantined, "site", ".next", "routes.json"), "utf8")).toBe("{}\n");
    expect(listTidyRuns(a)[0].worktrees[0].slimmedAt).toBeTruthy();
    expect(slimTidyQuarantine(a).worktreesSlimmed).toEqual([]);

    runTidyUndoCommand({ repo: a, run: run.run });
    expect(readFileSync(path.join(tree, "deps.txt"), "utf8")).toBe("x\n");
    expect(readFileSync(path.join(tree, ".env.local"), "utf8")).toBe("ignored\n");
  });

  it("lets go of archived branches main already has, and lists the ones holding work", () => {
    const a = repo();
    git(a, "checkout", "-q", "-b", "claude/landed");
    writeFileSync(path.join(a, "landed.txt"), "landed\n");
    git(a, "add", "landed.txt");
    git(a, "commit", "-q", "-m", "landed work");
    git(a, "checkout", "-q", "main");
    git(a, "merge", "-q", "--ff-only", "claude/landed");
    git(a, "checkout", "-q", "-b", "rowan/idea");
    writeFileSync(path.join(a, "idea.txt"), "idea\n");
    git(a, "add", "idea.txt");
    git(a, "commit", "-q", "-m", "An idea nobody merged");
    git(a, "checkout", "-q", "main");
    const ideaTip = git(a, "rev-parse", "rowan/idea");
    workspaceWith(a);
    const later = new Date(Date.now() + 31 * 24 * 60 * 60_000);
    tidyNoNetwork({ repo: a, apply: true, now: later });
    const [run] = listTidyRuns(a);
    expect(run.branches.map((b) => b.branch).sort()).toEqual(["claude/landed", "rowan/idea"]);

    // Within the retention nothing is let go: undo must still be whole.
    const early = reviewTidyArchive(a, { baseRef: "main", mayDrop: true, olderThanDays: 14, now: new Date() });
    expect(early.dropped).toEqual([]);
    expect(early.holdingWork.map((w) => [w.branch, w.subject])).toEqual([["rowan/idea", "An idea nobody merged"]]);

    // A base that couldn't be fetched may be stale: it lists, it never lets go.
    const unfetched = reviewTidyArchive(a, { baseRef: "main", mayDrop: false, olderThanDays: 14, now: later });
    expect(unfetched.dropped).toEqual([]);
    expect(unfetched.holdingWork.map((w) => w.branch)).toEqual(["rowan/idea"]);

    const review = reviewTidyArchive(a, { baseRef: "main", mayDrop: true, olderThanDays: 14, now: later });
    expect(review.dropped.map((d) => d.name)).toEqual(["claude/landed"]);
    expect(review.holdingWork.map((w) => w.branch)).toEqual(["rowan/idea"]);
    expect(git(a, "for-each-ref", "--format=%(refname)", "refs/arcadia/tidy")).not.toMatch(/claude\/landed/);
    expect(listTidyRuns(a)[0].branches.map((b) => b.branch)).toEqual(["rowan/idea"]);
    const commonDir = git(a, "rev-parse", "--path-format=absolute", "--git-common-dir");
    expect(readFileSync(path.join(commonDir, "arcadia-tidy", "dropped.jsonl"), "utf8")).toMatch(/claude\/landed/);

    runTidyUndoCommand({ repo: a, run: run.run });
    expect(git(a, "rev-parse", "rowan/idea")).toBe(ideaTip);
  });

  it("treats a branch whose change main already holds in another commit as worth nothing", () => {
    const a = repo();
    git(a, "checkout", "-q", "-b", "codex/redone");
    writeFileSync(path.join(a, "same.txt"), "same\n");
    git(a, "add", "same.txt");
    git(a, "commit", "-q", "-m", "first try");
    git(a, "checkout", "-q", "main");
    writeFileSync(path.join(a, "same.txt"), "same\n");
    writeFileSync(path.join(a, "other.txt"), "other\n");
    git(a, "add", "-A");
    git(a, "commit", "-q", "-m", "landed differently, with more");
    workspaceWith(a);
    const later = new Date(Date.now() + 31 * 24 * 60 * 60_000);
    tidyNoNetwork({ repo: a, apply: true, now: later });
    expect(listTidyRuns(a)[0].branches.map((b) => b.branch)).toEqual(["codex/redone"]);

    const review = reviewTidyArchive(a, { baseRef: "main", mayDrop: true, olderThanDays: 14, now: later });
    expect(review.dropped.map((d) => d.name)).toEqual(["codex/redone"]);
    // Nothing left to restore: the run itself is gone.
    expect(listTidyRuns(a)).toEqual([]);
  });

  it("lets go of a branch squash-merged long ago even after main changed the same lines again", () => {
    const a = repo();
    writeFileSync(path.join(a, "page.txt"), "title\nold body\n");
    git(a, "add", "page.txt");
    git(a, "commit", "-q", "-m", "a page");
    git(a, "checkout", "-q", "-b", "claude/reworded");
    writeFileSync(path.join(a, "page.txt"), "title\nnew body\n");
    git(a, "commit", "-q", "-am", "reword");
    git(a, "checkout", "-q", "main");
    // The squash merge, then a later edit on top: merging the branch now conflicts, and its change no
    // longer reverses off main, yet everything it did landed.
    writeFileSync(path.join(a, "page.txt"), "title\nnew body\n");
    git(a, "commit", "-q", "-am", "reword (#12)");
    writeFileSync(path.join(a, "page.txt"), "title\nnewer body\n");
    git(a, "commit", "-q", "-am", "reword again");
    workspaceWith(a);
    const later = new Date(Date.now() + 31 * 24 * 60 * 60_000);
    tidyNoNetwork({ repo: a, apply: true, now: later });
    expect(listTidyRuns(a)[0].branches.map((b) => b.branch)).toEqual(["claude/reworded"]);

    const review = reviewTidyArchive(a, { baseRef: "main", mayDrop: true, olderThanDays: 14, now: later });
    expect(review.holdingWork).toEqual([]);
    expect(review.dropped.map((d) => d.name)).toEqual(["claude/reworded"]);
  });

  it("keeps a branch whose change main took only with different whitespace", () => {
    const a = repo();
    writeFileSync(path.join(a, "code.py"), "if False:\n    pass\n");
    git(a, "add", "code.py");
    git(a, "commit", "-q", "-m", "code");
    git(a, "checkout", "-q", "-b", "claude/indented");
    writeFileSync(path.join(a, "code.py"), "if False:\n    pass\n    print(\"branch-only\")\n");
    git(a, "commit", "-q", "-am", "indented print");
    git(a, "checkout", "-q", "main");
    // Same words, different indentation: a whitespace-blind patch-id would call this landed.
    writeFileSync(path.join(a, "code.py"), "if False:\n    pass\nprint(\"branch-only\")\n");
    git(a, "commit", "-q", "-am", "unindented print");
    workspaceWith(a);
    const later = new Date(Date.now() + 31 * 24 * 60 * 60_000);
    tidyNoNetwork({ repo: a, apply: true, now: later });
    expect(listTidyRuns(a)[0].branches.map((b) => b.branch)).toEqual(["claude/indented"]);

    const review = reviewTidyArchive(a, { baseRef: "main", mayDrop: true, olderThanDays: 14, now: later });
    expect(review.dropped).toEqual([]);
    expect(review.holdingWork.map((w) => w.branch)).toEqual(["claude/indented"]);
  });

  it("starts nothing once the Operator app that launched it is gone", () => {
    const a = repo();
    const tree = landedWorktree(a, "orphan");
    workspaceWith(a);
    const data = runTidyProjectsCommand({ tidy: tidyNoNetwork, apply: true, parentPid: process.ppid + 1_000_000 }).data;
    expect(data.projects.map((p) => p.status)).toEqual(["skipped"]);
    expect(data.projects[0].detail).toMatch(/Operator app that started it is gone/);
    expect(existsSync(tree)).toBe(true);
  });
});
