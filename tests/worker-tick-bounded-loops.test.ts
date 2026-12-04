import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PatchProofResult } from "../src/git/worktrees.js";
import { MAX_MERGE_PROOFS_PER_TICK, MERGE_PROOF_NEGATIVE_TTL_MS, MERGE_PROOF_TIMEOUT_MS, releaseMergedReviewRepairs } from "../src/production/reviewRepair.js";
import { ensureReviewRepairTable } from "../src/sessions/reviewRepair.js";
import { ensureProductionTickTables } from "../src/production/tick.js";
import { listPendingTerminalCandidates, pendingTerminalCandidateFor, resetTerminalProofsForTests } from "../src/production/terminalCandidates.js";
import { canonicalPath } from "../src/sessions/index.js";

/** Issue #3264: the worker tick's two loops make a bounded number of calls however many rows/receipts are stale, and never prove on the tick. */
const roots: string[] = [];
const originalPath = process.env.PATH;
let gitLog = "";
afterEach(() => { process.env.PATH = originalPath; resetTerminalProofsForTests(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { gitLog = ""; });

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
const advance = (root: string, name: string) => { writeFileSync(path.join(root, name), name); run(root, ["add", "."]); run(root, ["commit", "-qm", name]); };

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
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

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

  it("T9: all merged: one gh proof per tick (5 s bound), every row released across ticks", () => {
    countGitCalls();
    const names = Array.from({ length: 8 }, (_, i) => `claude/m${i}`);
    const root = repo(names, new Set(names));
    const d = mkdb();
    names.forEach((name, i) => addRow(d, `r${i}`, name));
    const timeouts: number[] = [];
    let gh = 0;
    const runCommand = ((input: { timeoutMs: number }) => { gh += 1; timeouts.push(input.timeoutMs); return merged(); }) as never;
    let total = 0;
    for (let tick = 0; tick < 10 && total < names.length; tick++) {
      const before = gh;
      total += releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: at(tick), runCommand });
      expect(gh - before).toBeLessThanOrEqual(MAX_MERGE_PROOFS_PER_TICK);
    }
    expect(total).toBe(8);
    expect(new Set(timeouts)).toEqual(new Set([MERGE_PROOF_TIMEOUT_MS]));
    expect(outcomes(d).every((row) => row.outcome === "released")).toBe(true);
  });

  it("B2: the worker opens a FRESH database handle every tick; the TTL and the rotation still hold across handles", () => {
    countGitCalls();
    const names = Array.from({ length: 4 }, (_, i) => `claude/h${i}`);
    const root = repo(names, new Set(names));
    const file = path.join(scratch(), "workspace.sqlite");
    const seed = new BetterSqlite3(file);
    ensureProductionTickTables(seed);
    ensureReviewRepairTable(seed);
    names.forEach((name, i) => addRow(seed, `r${i}`, name, `https://github.com/o/r/pull/${i}`));
    seed.close();
    const asked: number[] = [];
    const runCommand = ((input: { args: string[] }) => {
      const n = Number(input.args[2].split("/").pop());
      asked.push(n);
      return { status: 0, stdout: JSON.stringify({ state: n < 2 ? "OPEN" : "MERGED" }), stderr: "" };
    }) as never;
    const tick = (now: Date) => {
      const handle = new BetterSqlite3(file); // a new handle per call, closed after, exactly as tickBody does
      try { return releaseMergedReviewRepairs(handle, { repoRoot: root, baseBranch: "main", now, runCommand }); } finally { handle.close(); }
    };
    let total = 0;
    for (let minute = 0; minute < 4; minute++) total += tick(at(minute));
    expect(asked).toEqual([0, 1, 2, 3]); // the OPEN rows did not starve the later ones
    expect(total).toBe(2);
    asked.length = 0;
    tick(at(5));
    expect(asked).toEqual([]); // inside the TTL, no call, although the handle is new
    tick(new Date(NOW.getTime() + 3 * 60_000 + MERGE_PROOF_NEGATIVE_TTL_MS + 1));
    expect(asked).toHaveLength(1);
  });

  it("T9: a PR that never merges is asked once per TTL, does not starve the rest, and is asked again after the TTL", () => {
    countGitCalls();
    const names = Array.from({ length: 4 }, (_, i) => `claude/s${i}`);
    const root = repo(names, new Set(names));
    const d = mkdb();
    names.forEach((name, i) => addRow(d, `r${i}`, name, `https://github.com/o/r/pull/${i}`));
    const asked: number[] = [];
    // PR 0 and 1 stay OPEN forever; 2 and 3 read MERGED.
    const runCommand = ((input: { args: string[] }) => {
      const n = Number(input.args[2].split("/").pop());
      asked.push(n);
      return { status: 0, stdout: JSON.stringify({ state: n < 2 ? "OPEN" : "MERGED" }), stderr: "" };
    }) as never;
    let total = 0;
    for (let tick = 0; tick < 4; tick++) total += releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: at(tick), runCommand });
    expect(total).toBe(2); // the later rows were reached despite two OPEN rows ahead of them
    expect(asked).toEqual([0, 1, 2, 3]);
    asked.length = 0;
    releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: at(5), runCommand });
    expect(asked).toEqual([]); // inside the negative TTL: no call
    releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: new Date(NOW.getTime() + 3 * 60_000 + MERGE_PROOF_NEGATIVE_TTL_MS + 1), runCommand });
    expect(asked).toHaveLength(1); // after the TTL it is asked again, one per tick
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
    expect(releaseMergedReviewRepairs(d, { repoRoot: root, baseBranch: "main", now: at(11), runCommand: merged as never })).toBe(1);
    expect(outcomes(d)).toEqual([{ request_id: "r1", outcome: "released" }, { request_id: "r2", outcome: "gated" }]);
  });
});

describe("listPendingTerminalCandidates (landing proofs off the tick)", () => {
  /** A proof runner whose every call stays open until the test resolves it. */
  function fakeProofs() {
    const calls: Array<{ base: string; tip: string; resolve: (result: PatchProofResult) => void }> = [];
    const runner = (_cwd: string, base: string, tip: string) => new Promise<PatchProofResult>((resolve) => { calls.push({ base, tip, resolve }); });
    return { calls, runner };
  }
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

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
  const list = (d: BetterSqlite3.Database, root: string) => {
    const result = listPendingTerminalCandidates(d, root, "proj")!;
    return { pending: result.pending.map((s) => s.branch), unproven: result.unproven.map((s) => s.branch) };
  };

  it("T8: 50 receipts with proofs that never finish: at most 3 synchronous git calls, 0 synchronous proofs, one proof in flight", () => {
    const calls = countGitCalls();
    const names = Array.from({ length: 50 }, (_, i) => `claude/c${i}`);
    const root = repo(names);
    const d = receipts(root, names);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    const before = calls().length;
    const result = list(d, root);
    const used = calls().slice(before).filter((line) => !/^(symbolic-ref|show-ref)/.test(line)); // resolveBaseBranch's own lookup
    expect(used.length).toBeLessThanOrEqual(3);
    expect(used.some((line) => /^(cherry|merge-base|diff|read-tree|apply)/.test(line))).toBe(false);
    expect(result.pending).toEqual([]);
    expect(result.unproven).toHaveLength(50); // held, never pending and never landed
    expect(proofs.calls).toHaveLength(1); // one job in flight per repository
    expect(list(d, root).unproven).toHaveLength(50);
    expect(proofs.calls).toHaveLength(1);
  });

  it("T4/T5: a resolved positive is landed; after a base advance it stays landed with no new unproven and is re-proved in the background", async () => {
    const root = repo(["claude/x"]);
    const d = receipts(root, ["claude/x"]);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    expect(list(d, root)).toEqual({ pending: [], unproven: ["claude/x"] });
    proofs.calls[0].resolve("equivalent");
    await settle();
    expect(list(d, root)).toEqual({ pending: [], unproven: [] });
    expect(pendingTerminalCandidateFor(d, root, "proj", "act0")).toEqual({ kind: "none" });
    advance(root, "later");
    expect(list(d, root)).toEqual({ pending: [], unproven: [] }); // kept: the new base descends from the proof base
    expect(proofs.calls).toHaveLength(2); // only the background revalidation was queued
    proofs.calls[1].resolve("equivalent");
    await settle();
    expect(list(d, root)).toEqual({ pending: [], unproven: [] });
    expect(proofs.calls).toHaveLength(2);
  });

  it("T3/T4: an unproven candidate makes pendingTerminalCandidateFor answer unknown (the scheduler holds), and a proof of not-landed makes it pending", async () => {
    const root = repo(["claude/y"]);
    const d = receipts(root, ["claude/y"]);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    expect(pendingTerminalCandidateFor(d, root, "proj", "act0")).toMatchObject({ kind: "unknown", reason: expect.stringContaining("claude/y") });
    proofs.calls[0].resolve("not_equivalent");
    await settle();
    expect(pendingTerminalCandidateFor(d, root, "proj", "act0")).toMatchObject({ kind: "pending" });
  });

  it("T5: a negative is valid only for its exact base: after a base advance the candidate is held again, not pending", async () => {
    const root = repo(["claude/n"]);
    const d = receipts(root, ["claude/n"]);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    list(d, root);
    proofs.calls[0].resolve("not_equivalent");
    await settle();
    expect(list(d, root)).toEqual({ pending: ["claude/n"], unproven: [] });
    advance(root, "squash-of-n-lands-here");
    expect(list(d, root)).toEqual({ pending: [], unproven: ["claude/n"] });
    expect(proofs.calls).toHaveLength(2);
  });

  it("T6: a rewound base drops the positive", async () => {
    const root = repo(["claude/r"]);
    const d = receipts(root, ["claude/r"]);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    list(d, root);
    proofs.calls[0].resolve("equivalent");
    await settle();
    expect(list(d, root).unproven).toEqual([]);
    run(root, ["reset", "-q", "--hard", "HEAD~1"]); // the proof base is no longer an ancestor of the base
    expect(list(d, root)).toEqual({ pending: [], unproven: ["claude/r"] });
  });

  it("T7: a revert on the base flips a positive to pending once the background re-proof fails", async () => {
    const root = repo(["claude/v"]);
    const d = receipts(root, ["claude/v"]);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    list(d, root);
    proofs.calls[0].resolve("equivalent");
    await settle();
    advance(root, "revert-of-v");
    expect(list(d, root)).toEqual({ pending: [], unproven: [] }); // landed while the re-proof runs
    proofs.calls[1].resolve("not_equivalent");
    await settle();
    expect(list(d, root)).toEqual({ pending: ["claude/v"], unproven: [] });
  });

  it("a timed-out proof is UNKNOWN: still held, retried only after the backoff (injectable clock)", async () => {
    const root = repo(["claude/t"]);
    const d = receipts(root, ["claude/t"]);
    const proofs = fakeProofs();
    let now = 1_000_000;
    resetTerminalProofsForTests({ run: proofs.runner, now: () => now });
    list(d, root);
    proofs.calls[0].resolve("unknown");
    await settle();
    expect(list(d, root)).toEqual({ pending: [], unproven: ["claude/t"] });
    expect(proofs.calls).toHaveLength(1); // backing off
    now += 61_000;
    expect(list(d, root).unproven).toEqual(["claude/t"]);
    expect(proofs.calls).toHaveLength(2);
  });

  it("a merged branch is landed by the set check with no proof; a branch with no local branch is pending; empty table is null", () => {
    const calls = countGitCalls();
    const root = repo(["claude/merged"], new Set(["claude/merged"]));
    const d = receipts(root, ["claude/merged", "claude/gone"]);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    expect(list(d, root)).toEqual({ pending: ["claude/gone"], unproven: [] });
    expect(proofs.calls).toHaveLength(0);
    const empty = receipts(root, []);
    const before = calls().length;
    expect(listPendingTerminalCandidates(empty, root, "proj")).toBeNull();
    expect(calls().length).toBe(before);
  });

  it("the real async proof agrees with the synchronous one on an equivalent and a pending branch", async () => {
    const root = repo(["claude/dup", "claude/pending"]);
    run(root, ["cherry-pick", "claude/dup"]); // dup's patch is now on main under a different commit
    const d = receipts(root, ["claude/dup", "claude/pending"]);
    resetTerminalProofsForTests(); // the shipped runner: the real asynchronous chain
    list(d, root);
    for (let i = 0; i < 100 && list(d, root).unproven.length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(list(d, root)).toEqual({ pending: ["claude/pending"], unproven: [] });
  });

  it("N3: a proof that holds a candidate runs before a queued background revalidation", async () => {
    const root = repo(["claude/u", "claude/p"]); // p is the newer exit, so it is listed (and queued) first
    const d = receipts(root, ["claude/u", "claude/p"]);
    const proofs = fakeProofs();
    resetTerminalProofsForTests({ run: proofs.runner });
    list(d, root); // p is in flight, u queued behind it
    proofs.calls[0].resolve("equivalent");
    await settle(); // p is positive; u is now in flight
    expect(proofs.calls).toHaveLength(2);
    advance(root, "base-moves-again");
    list(d, root); // queues revalidate(p) first, then u at the new base, behind the in-flight u
    const uTip = run(root, ["rev-parse", "claude/u"]);
    const baseNow = run(root, ["rev-parse", "main"]);
    proofs.calls[1].resolve("not_equivalent");
    await settle();
    expect(proofs.calls).toHaveLength(3);
    expect(proofs.calls[2]).toMatchObject({ tip: uTip, base: baseNow }); // u at the new base, not the revalidation of p
  });

  it("a runner that answers at once (a fixture's synchronous proof) settles inside the listing", () => {
    const root = repo(["claude/s"]);
    const d = receipts(root, ["claude/s"]);
    resetTerminalProofsForTests({ run: () => "not_equivalent" });
    expect(list(d, root)).toEqual({ pending: ["claude/s"], unproven: [] });
    resetTerminalProofsForTests({ run: () => "equivalent" });
    expect(list(d, root)).toEqual({ pending: [], unproven: [] });
  });
});
