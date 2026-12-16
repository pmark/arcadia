import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runWayPropagateCommand } from "../src/commands/way.js";
import { waySyncFor } from "../src/commands/loop.js";
import { withDatabase } from "../src/db/connection.js";
import { upsertProject, upsertProjectMetadata } from "../src/db/repositories.js";
import { operatorMergeReason } from "../src/loop/prFlow.js";
import { wayReport } from "../src/loop/way.js";
import { readWaySync, unmergedWay, wayFingerprint, waySyncKey, wayUpdateDue, withWaySyncLock } from "../src/loop/waySync.js";
import { setupArcadiaProjectContext } from "../src/projects/contextSetup.js";
import type { CommandRunner } from "../src/projects/wayPropagate.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const roots: string[] = [];
const temp = (name: string): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `arcadia-way-sync-${name}-`)));
  roots.push(dir);
  return dir;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** A project with a real local "origin", and `gh` faked over the branches actually pushed there. */
function project(stale = true) {
  const remote = temp("origin");
  git(remote, "init", "--bare", "-b", "main");
  const repo = temp("repo");
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  git(repo, "remote", "add", "origin", remote);
  setupArcadiaProjectContext({ repoPath: repo, identity: { slug: "acme", name: "Acme" } });
  if (stale) writeFileSync(path.join(repo, "CONSTITUTION.md"), "old rules\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-m", "initial");
  git(repo, "push", "-u", "origin", "main");

  const workspace = temp("workspace");
  initWorkspace(workspace);
  withDatabase(workspace, (db) => {
    const row = upsertProject(db, { name: "Acme", mission: "Ship it.", status: "active" });
    upsertProjectMetadata(db, { projectId: row.id, aliases: [], repoPath: repo, statusSummary: null, validationCommands: [] });
  });

  const created: string[] = [];
  let listFails = false;
  const runCommand: CommandRunner = (cwd, command, args) => {
    if (command === "git" && args[0] === "remote") return { ok: true, stdout: "https://github.com/example/acme.git\n", stderr: "" };
    if (command === "gh") {
      if (args[1] === "list") {
        if (listFails) return { ok: false, stdout: "", stderr: "offline" };
        return { ok: true, stdout: JSON.stringify(created.map((headRefName, i) => ({ number: i + 1, url: `https://github.com/example/acme/pull/${i + 1}`, headRefName, isCrossRepository: false }))), stderr: "" };
      }
      if (args[1] === "create") {
        created.push(args[args.indexOf("--head") + 1]);
        return { ok: true, stdout: `https://github.com/example/acme/pull/${created.length}\n`, stderr: "" };
      }
      throw new Error(`unexpected gh ${args.join(" ")}`);
    }
    const result = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" } });
    return { ok: result.status === 0, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
  const run = (at: string, unmerged: string | null = null) =>
    runWayPropagateCommand({ workspace, ifDue: true, agent: "claude", tier: "standard", now: new Date(at), runCommand, unmerged: () => unmerged }).data;
  return { remote, repo, workspace, stateDir: path.join(workspace, "loop"), created, run, failList: (on: boolean) => { listFails = on; } };
}

describe("arcadia way propagate --if-due", () => {
  it("opens one update, leaves nothing on disk, and waits a day before looking at it again", () => {
    const p = project();
    const first = p.run("2026-12-16T10:00:00Z").summary.results[0];
    expect(first).toMatchObject({ status: "opened", pullRequestUrl: "https://github.com/example/acme/pull/1", candidatePath: null });
    expect(git(p.repo, "worktree", "list").split("\n")).toHaveLength(1);
    expect(git(p.repo, "branch", "--list", "arcadia-way/*")).toBe("");
    expect(git(p.remote, "show", `${p.created[0]}:CONSTITUTION.md`)).not.toBe("old rules");
    expect(p.run("2026-12-16T11:00:00Z").summary.results).toEqual([]);
    // Still open and already the latest: no second pull request, no push.
    const tip = git(p.remote, "rev-parse", p.created[0]);
    expect(p.run("2026-12-17T10:00:00Z").summary.results[0]).toMatchObject({ status: "open", pullRequestUrl: "https://github.com/example/acme/pull/1" });
    expect(p.created).toHaveLength(1);
    expect(git(p.remote, "rev-parse", p.created[0])).toBe(tip);
    expect(git(p.repo, "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("brings an update that is still open up to the latest Way, keeping what a person added to it", () => {
    const p = project();
    p.run("2026-12-16T10:00:00Z");
    const clone = temp("clone");
    git(clone, "clone", "-b", p.created[0], p.remote, ".");
    git(clone, "config", "user.email", "person@example.com");
    git(clone, "config", "user.name", "Person");
    writeFileSync(path.join(clone, "note.txt"), "mine\n");
    writeFileSync(path.join(clone, "CONSTITUTION.md"), "an older Way\n");
    git(clone, "add", "-A");
    git(clone, "commit", "-m", "person");
    git(clone, "push");
    // The base moves too.
    writeFileSync(path.join(p.repo, "app.txt"), "app\n");
    git(p.repo, "add", "-A");
    git(p.repo, "commit", "-m", "work");
    git(p.repo, "push");
    expect(p.run("2026-12-17T11:00:00Z").summary.results[0]).toMatchObject({ status: "updated", filesChanged: ["CONSTITUTION.md"] });
    expect(p.created).toHaveLength(1);
    expect(git(p.remote, "show", `${p.created[0]}:note.txt`)).toBe("mine");
    expect(git(p.remote, "show", `${p.created[0]}:app.txt`)).toBe("app");
    expect(git(p.remote, "show", `${p.created[0]}:CONSTITUTION.md`)).not.toBe("an older Way");
  });

  it("reports an update that isn't getting through, retries it hourly, and clears it once it works", () => {
    const p = project();
    p.failList(true);
    expect(p.run("2026-12-16T10:00:00Z").summary.results[0].status).toBe("error");
    const report = wayReport({ workspace: p.workspace, stateDir: p.stateDir });
    expect(report.projects[0].updateProblem).toMatch(/Acme isn't getting Arcadia Way updates: Couldn't check for an update already open/);
    expect(report.automatic).toEqual({ checkedAt: "2026-12-16T10:00:00.000Z", problem: null });
    p.failList(false);
    expect(p.run("2026-12-16T10:30:00Z").summary.results).toEqual([]);
    expect(p.run("2026-12-16T11:00:00Z").summary.results[0].status).toBe("opened");
    const after = wayReport({ workspace: p.workspace, stateDir: p.stateDir }).projects[0];
    expect(after).toMatchObject({ status: "stale", updateProblem: null, update: { pullRequestUrl: "https://github.com/example/acme/pull/1" } });
  });

  it("sends nothing from an Arcadia checkout with unmerged rules, and says so", () => {
    const p = project();
    const held = p.run("2026-12-16T10:00:00Z", "not merged");
    expect(held).toMatchObject({ held: "not merged" });
    expect(p.created).toEqual([]);
    expect(wayReport({ workspace: p.workspace, stateDir: p.stateDir }).automatic?.problem).toBe("not merged");
  });

  it("leaves a current project alone", () => {
    const p = project(false);
    expect(p.run("2026-12-16T10:00:00Z").summary.results[0].status).toBe("current");
    expect(p.created).toEqual([]);
    expect(existsSync(path.join(p.stateDir, "way-sync.lock"))).toBe(false);
    expect(readWaySync(p.stateDir).projects[waySyncKey(p.repo)].fingerprint).toBe(wayFingerprint());
  });

  it("runs over every project for real or not at all", () => {
    const p = project();
    expect(() => runWayPropagateCommand({ workspace: p.workspace, ifDue: true, dryRun: true, agent: "claude", tier: "standard" })).toThrow(/--if-due/);
  });
});

describe("when a project is due", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  const entry = (status: "current" | "opened" | "open" | "error", hoursAgo: number, fingerprint = "a") => ({ at: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString(), status, fingerprint, detail: "", pullRequestUrl: null });
  it.each([
    ["never looked at", undefined, true],
    ["current, same Way, an hour ago", entry("current", 1), false],
    ["current, newer Way", entry("current", 1, "old"), true],
    ["update opened an hour ago, newer Way", entry("opened", 1, "old"), false],
    ["update opened a day ago", entry("open", 24), true],
    ["failed half an hour ago", entry("error", 0.5), false],
    ["failed an hour ago", entry("error", 1), true]
  ])("%s", (_name, last, due) => {
    expect(wayUpdateDue(last, "a", now)).toBe(due);
  });
});

describe("the guards around sending rules out", () => {
  it("counts only a clean checkout of merged commits as sendable", () => {
    const remote = temp("arcadia-origin");
    git(remote, "init", "--bare", "-b", "main");
    const arcadia = temp("arcadia");
    git(arcadia, "init", "-b", "main");
    git(arcadia, "config", "user.email", "test@example.com");
    git(arcadia, "config", "user.name", "Test");
    git(arcadia, "remote", "add", "origin", remote);
    writeFileSync(path.join(arcadia, "AGENTS.md"), "one\n");
    git(arcadia, "add", "-A");
    git(arcadia, "commit", "-m", "one");
    expect(unmergedWay(arcadia)).toMatch(/aren't merged/);
    git(arcadia, "push", "-u", "origin", "main");
    expect(unmergedWay(arcadia)).toBeNull();
    writeFileSync(path.join(arcadia, "AGENTS.md"), "two\n");
    expect(unmergedWay(arcadia)).toMatch(/uncommitted/);
    git(arcadia, "commit", "-am", "two");
    expect(unmergedWay(arcadia)).toMatch(/aren't merged/);
  });

  it("never runs two at once, and gets past a lock a killed run left", () => {
    const state = temp("state");
    expect(withWaySyncLock(state, new Date(), () => withWaySyncLock(state, new Date(), () => "inner") ?? "held")).toBe("held");
    writeFileSync(path.join(state, "way-sync.lock"), "1");
    expect(withWaySyncLock(state, new Date(), () => "ran")).toBeNull();
    expect(withWaySyncLock(state, new Date(Date.now() + 3_600_000), () => "ran")).toBe("ran");
  });

  it("is off for an app on a throwaway loop state, and with ARCADIA_WAY_SYNC=0", () => {
    const workspace = temp("ws");
    initWorkspace(workspace);
    const env = { ...process.env, ARCADIA_WORKSPACE: workspace };
    expect(waySyncFor(path.join(workspace, "loop"), env)).toBeTypeOf("function");
    expect(waySyncFor(path.join(temp("other"), "loop"), env)).toBeUndefined();
    expect(waySyncFor(path.join(workspace, "loop"), { ...env, ARCADIA_WAY_SYNC: "0" })).toBeUndefined();
  });

  it("leaves every Way update to a person's merge", () => {
    const files = [{ filename: "docs/agent-guidance/signal.md", additions: 1, deletions: 1 }];
    expect(operatorMergeReason(files, [], "arcadia-way/propagate-1")).toMatch(/rules agents work by/);
    expect(operatorMergeReason(files, ["arcadia:auto-merge"], "arcadia-way/propagate-1")).not.toBeNull();
    expect(operatorMergeReason(files, [], "feature")).toBeNull();
  });
});
