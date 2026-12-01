import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_MERGE_PROOFS_PER_TICK, releaseMergedReviewRepairs } from "../src/production/reviewRepair.js";
import { ensureReviewRepairTable } from "../src/sessions/reviewRepair.js";
import { ensureProductionTickTables } from "../src/production/tick.js";
import { MAX_CHERRY_PER_CALL, clearCherryCache, listPendingTerminalCandidates } from "../src/production/terminalCandidates.js";
import { canonicalPath } from "../src/sessions/index.js";

/** Issue #3264: the worker tick's two git loops make a bounded number of Git calls however many rows/receipts are stale. */
const roots: string[] = [];
const originalPath = process.env.PATH;
let gitLog = "";
afterEach(() => { process.env.PATH = originalPath; for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { gitLog = ""; clearCherryCache(); });

const ident = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const run = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...ident } }).trim();
const NOW = new Date("2026-12-01T00:00:00Z");

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), "bound-loops-"));
  roots.push(root);
  return root;
}

/** A `git` on PATH that logs each invocation's arguments, then runs the real one. */
function countGitCalls(): () => string[] {
  const shimDir = scratch();
  gitLog = path.join(shimDir, "calls.log");
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(shimDir, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${gitLog}'\nexec '${real}' "$@"\n`);
  chmodSync(path.join(shimDir, "git"), 0o755);
  process.env.PATH = `${shimDir}:${originalPath}`;
  return () => { try { return readFileSync(gitLog, "utf8").split("\n").filter(Boolean); } catch { return []; } };
}

function repo(branches: string[], merged: Set<string> = new Set()): string {
  const root = scratch();
  run(root, ["init", "-q", "-b", "main"]);
  const commit = (name: string) => { writeFileSync(path.join(root, name), name); run(root, ["add", "."]); run(root, ["commit", "-qm", name]); };
  commit("a");
  for (const branch of branches) {
    run(root, ["checkout", "-q", "-b", branch, "main"]);
    commit(`f-${branch.replace(/\//g, "_")}`);
    run(root, ["checkout", "-q", "main"]);
    if (merged.has(branch)) run(root, ["merge", "-q", "--no-ff", "-m", `m-${branch}`, branch]);
  }
  commit("moved"); // base advances so no candidate is trivially a fast-forward tip
  return root;
}

describe("releaseMergedReviewRepairs (#3263 loop)", () => {
  const mkdb = () => {
    const d = new BetterSqlite3(":memory:");
    ensureProductionTickTables(d);
    ensureReviewRepairTable(d);
    return d;
  };
  const addRow = (d: BetterSqlite3.Database, id: string, branch: string, url: string | null = `https://github.com/o/r/pull/${id.replace(/\D/g, "") || "1"}`) =>
    d.prepare(`INSERT INTO production_review_repairs (request_id, action_key, policy_epoch, round, failed_session_id, failed_branch, failed_head, start_revision,
      pull_request_url, role, verdict, summary, findings_json, failed_checks_json, outcome, created_at, updated_at)
      VALUES (?, 'p/a1', 1, 1, ?, ?, 'h', 'x', ?, 'code-review', 'fail', 's', '[]', '[]', 'gated', ?, ?)`)
      .run(id, `s-${id}`, branch, url, NOW.toISOString(), NOW.toISOString());
  const outcomes = (d: BetterSqlite3.Database) => (d.prepare("SELECT request_id, outcome FROM production_review_repairs ORDER BY request_id").all() as Array<{ request_id: string; outcome: string }>);
  const merged = () => ({ status: 0, stdout: JSON.stringify({ state: "MERGED" }), stderr: "" });

  it("empty table: no git call at all", () => {
    const calls = countGitCalls();
    const root = repo([]);
    const before = calls().length;
    expect(releaseMergedReviewRepairs(mkdb(), { repoRoot: root, baseBranch: "main", now: NOW, runCommand: merged as never })).toBe(0);
    expect(calls().length).toBe(before);
  });

  it("N=500 stale rows, none merged: ONE git call and no gh call (was 2 per row)", () => {
    const calls = countGitCalls();
    const names = Array.from({ length: 20 }, (_, i) => `claude/b${i}`);
    const root = repo(names);
    const d = mkdb();
    for (let i = 0; i < 500; i++) addRow(d, `r${i}`, i < 20 ? names[i] : `claude/gone${i}`);
    const before = calls().length;
    let gh = 0;
    expect(releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: NOW, runCommand: (() => { gh += 1; return merged(); }) as never })).toBe(0);
    expect(calls().length - before).toBe(1);
    expect(gh).toBe(0);
    expect(outcomes(d).every((row) => row.outcome === "gated")).toBe(true);
  });

  it("all merged: every row is released, a few gh proofs per tick, rotating until none are left", () => {
    countGitCalls();
    const names = Array.from({ length: 8 }, (_, i) => `claude/m${i}`);
    const root = repo(names, new Set(names));
    const d = mkdb();
    names.forEach((name, i) => addRow(d, `r${i}`, name));
    let gh = 0;
    const runCommand = (() => { gh += 1; return merged(); }) as never;
    let total = 0;
    for (let tick = 0; tick < 10 && total < names.length; tick++) {
      const before = gh;
      total += releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: NOW, runCommand });
      expect(gh - before).toBeLessThanOrEqual(MAX_MERGE_PROOFS_PER_TICK);
    }
    expect(total).toBe(8);
    expect(outcomes(d).every((row) => row.outcome === "released")).toBe(true);
  });

  it("a row whose PR never merges does not starve the others (budget rotates oldest-checked first)", () => {
    countGitCalls();
    const names = Array.from({ length: 6 }, (_, i) => `claude/s${i}`);
    const root = repo(names, new Set(names));
    const d = mkdb();
    names.forEach((name, i) => addRow(d, `r${i}`, name, `https://github.com/o/r/pull/${i}`));
    // The first MAX rows' PRs are OPEN forever; the later ones read MERGED.
    const runCommand = ((input: { args: string[] }) => {
      const n = Number(input.args[2].split("/").pop());
      return { status: 0, stdout: JSON.stringify({ state: n < MAX_MERGE_PROOFS_PER_TICK ? "OPEN" : "MERGED" }), stderr: "" };
    }) as never;
    let total = 0;
    for (let tick = 0; tick < 4; tick++) total += releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: NOW, runCommand });
    expect(total).toBe(6 - MAX_MERGE_PROOFS_PER_TICK);
    expect(outcomes(d).filter((row) => row.outcome === "released")).toHaveLength(6 - MAX_MERGE_PROOFS_PER_TICK);
  });

  it("a branch tip on the base whose PR is not MERGED stays gated; a deleted ref mid-loop is simply not on the base", () => {
    countGitCalls();
    const root = repo(["claude/open", "claude/deleted"], new Set(["claude/open", "claude/deleted"]));
    const d = mkdb();
    addRow(d, "r1", "claude/open");
    addRow(d, "r2", "claude/deleted");
    run(root, ["branch", "-D", "claude/deleted"]);
    const open = (() => ({ status: 0, stdout: JSON.stringify({ state: "OPEN" }), stderr: "" })) as never;
    expect(releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: NOW, runCommand: open })).toBe(0);
    expect(releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: NOW, runCommand: merged as never })).toBe(1);
    expect(outcomes(d)).toEqual([{ request_id: "r1", outcome: "released" }, { request_id: "r2", outcome: "gated" }]);
  });
});

describe("listPendingTerminalCandidates (cherry loop)", () => {
  function receipts(root: string, branches: string[]): BetterSqlite3.Database {
    const d = new BetterSqlite3(":memory:");
    d.exec(`CREATE TABLE agent_sessions (id TEXT PRIMARY KEY, project_slug TEXT, repository_path TEXT, plan_slug TEXT, action_id TEXT, branch TEXT,
      worktree_path TEXT, base_revision TEXT, status TEXT, provider TEXT, model TEXT);
      CREATE TABLE session_exit_receipts (id TEXT PRIMARY KEY, session_id TEXT, request_id TEXT, outcome TEXT, evidence_json TEXT, superseded_by_session_id TEXT, created_at TEXT);`);
    branches.forEach((branch, i) => {
      d.prepare("INSERT INTO agent_sessions (id, project_slug, repository_path, plan_slug, action_id, branch, worktree_path, base_revision, status) VALUES (?, 'proj', ?, 'plan', ?, ?, '/none', 'x', 'completed')")
        .run(`s${i}`, canonicalPath(root), `act${i}`, branch);
      d.prepare("INSERT INTO session_exit_receipts (id, session_id, request_id, outcome, superseded_by_session_id, created_at) VALUES (?, ?, ?, 'accepted_completion', NULL, ?)")
        .run(`e${i}`, `s${i}`, `worker-tick-reconcile-s${i}`, new Date(NOW.getTime() + i * 1000).toISOString());
    });
    return d;
  }

  it("N=172 pending receipts: git calls per listing are bounded by the cherry budget, not by N", () => {
    const calls = countGitCalls();
    const names = Array.from({ length: 30 }, (_, i) => `claude/c${i}`);
    const root = repo(names);
    const all = [...names, ...Array.from({ length: 142 }, (_, i) => `claude/gone${i}`)];
    const d = receipts(root, all);
    const before = calls().length;
    const listing = listPendingTerminalCandidates(d, root, "proj")!;
    const used = calls().slice(before);
    expect(listing.pending).toHaveLength(172); // a deferred or unproven candidate is still pending, never dropped
    const cherry = used.filter((line) => line.startsWith("cherry ")).length;
    expect(cherry).toBeLessThanOrEqual(MAX_CHERRY_PER_CALL);
    // 3 setup calls (heads, merged set, base sha) + resolveBaseBranch + <= MAX cherry proofs (each a handful of calls).
    expect(used.length).toBeLessThan(40);
  });

  it("converges: later listings settle the rest from the cache, then make no cherry call at all", () => {
    const calls = countGitCalls();
    const names = Array.from({ length: 12 }, (_, i) => `claude/c${i}`);
    const root = repo(names);
    const d = receipts(root, names);
    const cherries = () => calls().filter((line) => line.startsWith("cherry ")).length;
    for (let i = 0; i < 4; i++) listPendingTerminalCandidates(d, root, "proj");
    expect(cherries()).toBe(12);
    const before = cherries();
    expect(listPendingTerminalCandidates(d, root, "proj")!.pending).toHaveLength(12);
    expect(cherries()).toBe(before);
  });

  it("a merged branch is dropped by the set check with no cherry; an equivalent rewrite is dropped once proven", () => {
    const calls = countGitCalls();
    const root = repo(["claude/merged", "claude/dup", "claude/pending"], new Set(["claude/merged"]));
    run(root, ["cherry-pick", "claude/dup"]); // dup's patch is now on main under a different commit
    const d = receipts(root, ["claude/merged", "claude/dup", "claude/pending"]);
    const pending = listPendingTerminalCandidates(d, root, "proj")!.pending.map((s) => s.branch).sort();
    expect(pending).toEqual(["claude/pending"]);
    expect(calls().filter((line) => line.startsWith("cherry ")).length).toBeLessThanOrEqual(2);
  });

  it("base moved between ticks: the cache is keyed on the base tip, so the answer is recomputed", () => {
    const calls = countGitCalls();
    const root = repo(["claude/x"]);
    const d = receipts(root, ["claude/x"]);
    expect(listPendingTerminalCandidates(d, root, "proj")!.pending).toHaveLength(1);
    const cherries = () => calls().filter((line) => line.startsWith("cherry ")).length;
    expect(cherries()).toBe(1);
    listPendingTerminalCandidates(d, root, "proj");
    expect(cherries()).toBe(1); // cached while neither tip moved
    run(root, ["merge", "-q", "--no-ff", "-m", "land", "claude/x"]);
    expect(listPendingTerminalCandidates(d, root, "proj")).toMatchObject({ pending: [] });
  });

  it("empty table: no git call", () => {
    const calls = countGitCalls();
    const root = repo([]);
    const d = receipts(root, []);
    const before = calls().length;
    expect(listPendingTerminalCandidates(d, root, "proj")).toBeNull();
    expect(calls().length).toBe(before);
  });
});
