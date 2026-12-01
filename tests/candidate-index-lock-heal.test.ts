import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { healStaleCandidateIndexLock, indexLockHealReceipt, STALE_INDEX_LOCK_MS } from "../src/sessions/candidateIndexLockHeal.js";
import { ESCALATION_REMEDIES } from "../src/production/blockerRemedies.js";
import { git, tryGit } from "../src/git/worktrees.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const NOW = Date.now();
const none = () => ({ status: "none" as const });

function repoWithLock(ageMs: number, shape: "file" | "dir" | "symlink" = "file"): { repo: string; lock: string } {
  const repo = mkdtempSync(path.join(tmpdir(), "arcadia-lock-heal-"));
  roots.push(repo);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  const lock = path.join(repo, ".git", "index.lock");
  if (shape === "file") writeFileSync(lock, "");
  else if (shape === "dir") mkdirSync(lock);
  else symlinkSync("/nonexistent-target", lock);
  if (shape === "file") utimesSync(lock, new Date(NOW - ageMs), new Date(NOW - ageMs));
  return { repo, lock };
}

const base = { sessionExited: true, otherLiveLease: false, now: NOW, gitProbe: none, fileProbe: none };

describe("healStaleCandidateIndexLock", () => {
  it("clears a 0-byte lock older than the bound once, with no live Session, lease or holder", () => {
    const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000);
    const heal = healStaleCandidateIndexLock({ ...base, worktreePath: repo });
    expect(heal).toMatchObject({ status: "cleared", lockPath: lock });
    expect(existsSync(lock)).toBe(false);
    // Exactly once: a second pass finds nothing to clear.
    expect(healStaleCandidateIndexLock({ ...base, worktreePath: repo })).toEqual({ status: "absent" });
  });

  it("names the lock path, its age and the settlement it unblocked in the receipt", () => {
    const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000);
    const heal = healStaleCandidateIndexLock({ ...base, worktreePath: repo });
    if (heal.status !== "cleared") throw new Error("expected a cleared lock");
    const receipt = indexLockHealReceipt(heal, "settle-abc");
    expect(receipt).toContain(lock);
    expect(receipt).toContain("360s old");
    expect(receipt).toContain("settle-abc");
  });

  it("never removes a lock younger than the bound", () => {
    const { repo, lock } = repoWithLock(30_000);
    expect(healStaleCandidateIndexLock({ ...base, worktreePath: repo })).toMatchObject({ status: "kept" });
    expect(existsSync(lock)).toBe(true);
  });

  it("never removes a lock while the Session is not known to have exited", () => {
    const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000);
    expect(healStaleCandidateIndexLock({ ...base, sessionExited: false, worktreePath: repo })).toMatchObject({ status: "kept" });
    expect(existsSync(lock)).toBe(true);
  });

  it("never removes a lock while another live Session lease holds the worktree", () => {
    const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000);
    expect(healStaleCandidateIndexLock({ ...base, otherLiveLease: true, worktreePath: repo })).toMatchObject({ status: "kept", reason: expect.stringContaining("lease") });
    expect(existsSync(lock)).toBe(true);
  });

  it("never removes a lock a live Git process or an open file handle holds, or whose holder cannot be determined", () => {
    const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000);
    const cases = [
      { gitProbe: () => ({ status: "live" as const, pids: [42] }) },
      { gitProbe: () => ({ status: "unknown" as const, error: "lsof failed" }) },
      { fileProbe: () => ({ status: "held" as const, pids: [43] }) },
      { fileProbe: () => ({ status: "unknown" as const, error: "probe failed" }) }
    ];
    for (const probes of cases) {
      expect(healStaleCandidateIndexLock({ ...base, ...probes, worktreePath: repo })).toMatchObject({ status: "kept" });
      expect(existsSync(lock)).toBe(true);
    }
  });

  it("never removes a lock that is not a regular file", () => {
    for (const shape of ["dir", "symlink"] as const) {
      const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000, shape);
      expect(healStaleCandidateIndexLock({ ...base, worktreePath: repo, minAgeMs: 0 })).toMatchObject({ status: "kept" });
      expect(lstatSync(lock)).toBeTruthy();
    }
  });

  it("keeps a lock replaced while the holder probes ran", () => {
    const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000);
    const replaceWhileProbing = () => { rmSync(lock); writeFileSync(lock, "live"); return { status: "none" as const }; };
    expect(healStaleCandidateIndexLock({ ...base, fileProbe: replaceWhileProbing, worktreePath: repo })).toMatchObject({ status: "kept", reason: expect.stringContaining("changed") });
    expect(readFileSync(lock, "utf8")).toBe("live");
  });

  it("is absent when no lock exists", () => {
    const { repo, lock } = repoWithLock(STALE_INDEX_LOCK_MS + 60_000);
    rmSync(lock);
    expect(healStaleCandidateIndexLock({ ...base, worktreePath: repo })).toEqual({ status: "absent" });
  });
});

describe("index lock remedy text", () => {
  it("names the host repair instead of the operator's call", () => {
    expect(JSON.stringify(ESCALATION_REMEDIES.completion_settlement_not_in_candidate)).toContain("host's, not the operator's call");
  });
});

describe("read-only git status never takes the optional index lock", () => {
  it("runs git status with GIT_OPTIONAL_LOCKS=0 in the spawned environment, and leaves other calls alone", () => {
    const repo = mkdtempSync(path.join(tmpdir(), "arcadia-optlocks-"));
    roots.push(repo);
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    const shimDir = mkdtempSync(path.join(tmpdir(), "arcadia-gitshim-"));
    roots.push(shimDir);
    const log = path.join(shimDir, "env.log");
    const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    writeFileSync(path.join(shimDir, "git"), `#!/bin/sh\necho "$1:\${GIT_OPTIONAL_LOCKS:-unset}" >> "${log}"\nexec "${real}" "$@"\n`);
    chmodSync(path.join(shimDir, "git"), 0o755);
    const saved = process.env.PATH;
    process.env.PATH = `${shimDir}${path.delimiter}${saved}`;
    try {
      git(repo, ["status", "--porcelain"]);
      tryGit(repo, ["status", "--porcelain", "--untracked-files=all"]);
      git(repo, ["rev-parse", "--git-dir"]);
    } finally {
      process.env.PATH = saved;
    }
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toEqual(["status:0", "status:0", expect.stringMatching(/^rev-parse:(?!0$)/)]);
  });
});
