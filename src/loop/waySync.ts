/**
 * Keeping every project on the latest Arcadia Way without anyone running a
 * command. The Operator app runs `arcadia way propagate --if-due` on a timer;
 * this file decides which projects are due, and remembers what happened to
 * each, so the Way report can say when an update failed or waits for a merge.
 *
 * Nothing here merges: an update is always a pull request (Decision 0024).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CONTINUATION_PROTOCOL_FILE, readAdoptedConstitution, readAdoptedFile, updateAgentsMarkdown } from "../projects/contextSetup.js";
import { GUIDANCE_FINGERPRINTS, GUIDANCE_INDEX } from "../projects/agentGuidance.js";
import type { WayPropagationResult, WayPropagationStatus } from "../projects/wayPropagate.js";

/** The last time a project was brought, or tried to be brought, up to date. */
export interface WayUpdate {
  at: string;
  status: WayPropagationStatus;
  detail: string;
  pullRequestUrl: string | null;
}

export interface WaySyncLedger {
  /** When Arcadia last looked by itself, whether or not any project was due. */
  checkedAt: string | null;
  /** Why the last look changed nothing at all, or null. */
  problem: string | null;
  /** By the project's real folder. */
  projects: Record<string, WayUpdate & { fingerprint: string }>;
}

const HOUR = 60 * 60_000;
/** A project's open update is refreshed at most this often: each refresh needs a fresh review. */
const REFRESH_EVERY_MS = 24 * HOUR;
const RETRY_EVERY_MS = HOUR;
const LOCK_STALE_MS = 30 * 60_000;

const ledgerFile = (stateDir: string) => path.join(stateDir, "way-sync.json");

export function readWaySync(stateDir: string): WaySyncLedger {
  try {
    const raw = JSON.parse(readFileSync(ledgerFile(stateDir), "utf8")) as Partial<WaySyncLedger>;
    return { checkedAt: raw.checkedAt ?? null, problem: raw.problem ?? null, projects: raw.projects ?? {} };
  } catch {
    // Missing or torn: every project is simply due again, and an open update is found on GitHub, not here.
    return { checkedAt: null, problem: null, projects: {} };
  }
}

function writeWaySync(stateDir: string, ledger: WaySyncLedger): void {
  mkdirSync(stateDir, { recursive: true });
  const temp = `${ledgerFile(stateDir)}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
  renameSync(temp, ledgerFile(stateDir));
}

export const waySyncKey = (repoPath: string): string => {
  try { return realpathSync(repoPath); } catch { return path.resolve(repoPath); }
};

/** Changes whenever the Way this Arcadia carries does. */
export function wayFingerprint(): string {
  const hash = createHash("sha256");
  for (const text of [readAdoptedConstitution(), updateAgentsMarkdown(null), readAdoptedFile(CONTINUATION_PROTOCOL_FILE), readAdoptedFile(GUIDANCE_INDEX), readAdoptedFile(GUIDANCE_FINGERPRINTS)]) {
    hash.update(text ?? "").update("\0");
  }
  return hash.digest("hex");
}

/** Whether a project should be looked at now. */
export function wayUpdateDue(entry: WaySyncLedger["projects"][string] | undefined, fingerprint: string, now: Date): boolean {
  if (!entry) return true;
  const age = now.getTime() - Date.parse(entry.at);
  if (!Number.isFinite(age) || age < 0) return true;
  if (entry.status === "error") return age >= RETRY_EVERY_MS;
  // A new Way goes out at once, except on top of an update opened less than a day ago.
  if (entry.fingerprint !== fingerprint && !["opened", "updated", "open"].includes(entry.status)) return true;
  return age >= REFRESH_EVERY_MS;
}

/** Records results without a run by hand hiding when Arcadia last looked by itself. */
export function recordWaySync(stateDir: string, results: WayPropagationResult[], input: { fingerprint: string; now: Date; unattended: boolean; problem?: string | null }): void {
  const ledger = readWaySync(stateDir);
  const at = input.now.toISOString();
  for (const result of results) {
    if (!result.repoPath || result.status === "dry-run" || result.status === "self") continue;
    ledger.projects[waySyncKey(result.repoPath)] = { at, fingerprint: input.fingerprint, status: result.status, detail: result.detail, pullRequestUrl: result.pullRequestUrl };
  }
  if (input.unattended) {
    ledger.checkedAt = at;
    ledger.problem = input.problem ?? null;
  }
  writeWaySync(stateDir, ledger);
}

/**
 * Why Arcadia's own checkout may not send its Way out by itself, or null. Only
 * merged text goes out unattended: a checkout on a working branch, or with
 * edits to the shared rules, would hand every project rules nobody merged.
 */
export function unmergedWay(arcadiaRoot: string): string | null {
  const git = (args: string[]): string | null => {
    try { return execFileSync("git", args, { cwd: arcadiaRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; }
  };
  const merged = ["origin/main", "origin/beta"].some((ref) => git(["merge-base", "--is-ancestor", "HEAD", `refs/remotes/${ref}`]) !== null);
  if (!merged) return "Arcadia's own checkout has commits that aren't merged, so it won't send its rules to other projects.";
  const edited = git(["status", "--porcelain", "--untracked-files=no", "--", "CONSTITUTION.md", "AGENTS.md", "docs", "src"]);
  if (edited === null || edited) return "Arcadia's own checkout has uncommitted edits, so it won't send its rules to other projects.";
  return null;
}

/** Runs `work` unless another unattended run holds the lock; a lock left by a killed run expires. */
export function withWaySyncLock<T>(stateDir: string, now: Date, work: () => T): T | null {
  const lock = path.join(stateDir, "way-sync.lock");
  mkdirSync(stateDir, { recursive: true });
  if (existsSync(lock) && now.getTime() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { force: true });
  try { writeFileSync(lock, String(process.pid), { flag: "wx" }); } catch { return null; }
  try { return work(); } finally { rmSync(lock, { force: true }); }
}

/** One line for an update that isn't reaching its project, or null when nothing is wrong. */
export function wayUpdateProblem(name: string, update: Pick<WayUpdate, "status" | "detail"> | null): string | null {
  if (!update) return null;
  if (update.status === "error") return `${name} isn't getting Arcadia Way updates: ${update.detail}`;
  if (update.status === "no-github-remote" || update.status === "unreachable-repo") return `${name} can't get Arcadia Way updates: ${update.detail}`;
  return null;
}
