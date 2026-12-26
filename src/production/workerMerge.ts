import type Database from "better-sqlite3";
import { classifyAuthorityPaths, type AuthorityBoundary } from "../decisions/batchMerge.js";
import { decisionIdClashRefusal, systemDecisionGit } from "../decisions/decisionIds.js";
import { computeBlastRadius } from "../stewardship/prBlastRadius.js";
import { syncBaseOrThrow } from "../git/pointerReconcile.js";
import { git, isAncestor, tryGit } from "../git/worktrees.js";
import { classifyPullRequestChecks, runHostCommand, type PullRequestCheckRun, type QaPrReviewDependencies } from "../qa/prReview.js";
import { isSettlementArchiveOf } from "../qa/patchApplicability.js";
import { SETTLEMENT_RECORD_PATH } from "./candidateChangeGate.js";
import type { VerdictGate } from "../sessions/roleLineage.js";
import { workerMergeFreeze } from "../workMonitoring/runWindow.js";
import { evaluateStandingMerge, renderStandingMergeReceipt, type CandidateHistory, type StandingEvaluation, type StandingMergeDeps } from "./standingMerge.js";

/**
 * The worker's automated review-and-merge (Decision 0097, Action
 * worker-review-and-merge): land a candidate on the governed base only by
 * merging its pull request on GitHub, pinned to the exact head an independent
 * review passed, and only when
 *
 * 1. the recorded independent code review and QA (the verdict gate) bind
 *    exactly the candidate head and neither has a blocking finding;
 * 2. GitHub reports that same head, the PR open and not a draft, every gating
 *    check on it green and the merge state CLEAN (branch protection's required
 *    checks satisfied); and
 * 3. the blast-radius assessment does not mark it authority-adjacent.
 *
 * Every unknown is a refusal with a named code (fail closed). The merge itself
 * is `gh pr merge <url> --merge --match-head-commit <head>`, so GitHub refuses
 * it too if the head moved after the last read; nothing here fast-forwards a
 * local branch into the base or pushes the base. Only after GitHub reports the
 * PR MERGED at that head does the local checkout move onto the remote base,
 * the same `--ff-only` sync the tick already runs every tick for an in-scope
 * Project (`detectBaseBranchAdvance`), so the next Action admits from the
 * merged main.
 *
 * Standing in-run merges (Action worker-applies-standing-merge-conditions):
 * an authority-adjacent PR is merged only while an operator Decision answered
 * on main authorizes in-run merges for the run's START card AND conditions
 * C1-C5 hold on its exact head (standingMerge.ts); the receipt comment is
 * posted before the merge call, and any failed or unreadable condition parks
 * the PR exactly as before. With no such Decision nothing changes.
 *
 * Authority: this runs only when the Active production scope's Decision 0058
 * integration grant carries the opt-in `mergeThroughPullRequest: true`
 * (`production activate --integration-grant-merge-pull-request`, default
 * off, shown in `production status`). It creates no new authority of its own
 * and never merges an authority-adjacent PR: that PR is recorded with its
 * reason for the operator's batch-merge card instead.
 */

export type WorkerMergeRefusalCode =
  | "review_missing"
  | "review_stale_head"
  | "pull_request_missing"
  | "pull_request_unreadable"
  | "pull_request_not_open"
  | "head_moved"
  | "wrong_base"
  | "checks_unknown"
  | "checks_pending"
  | "check_failed"
  | "merge_state_not_clean"
  | "blast_radius_unknown"
  | "authority_adjacent"
  | "merge_freeze"
  | "decision_id_duplicate"
  | "merge_failed"
  | "merge_unverified"
  | "base_not_synced";

export const WORKER_MERGE_REFUSAL_CODES: readonly WorkerMergeRefusalCode[] = [
  "review_missing",
  "review_stale_head",
  "pull_request_missing",
  "pull_request_unreadable",
  "pull_request_not_open",
  "head_moved",
  "wrong_base",
  "checks_unknown",
  "checks_pending",
  "check_failed",
  "merge_state_not_clean",
  "blast_radius_unknown",
  "authority_adjacent",
  "merge_freeze",
  "decision_id_duplicate",
  "merge_failed",
  "merge_unverified",
  "base_not_synced"
];

/** What `gh pr view --json state,isDraft,headRefName,headRefOid,baseRefName,mergeStateStatus,statusCheckRollup` reports. */
export interface WorkerMergePullRequestView {
  state: string;
  isDraft: boolean;
  headRefName: string;
  headRefOid: string;
  baseRefName?: string;
  mergeStateStatus: string | null;
  statusCheckRollup: PullRequestCheckRun[];
}

/** The blast-radius assessment of one exact candidate head, as the worker merge reads it. */
export interface WorkerMergeBlastRadius {
  authorityAdjacent: boolean;
  /** Why it is authority-adjacent (empty when it is not). */
  reasons: string[];
  /** The shared batch-merge path classifier's boundaries for the agent's own changes. */
  boundaries: AuthorityBoundary[];
  touchedPaths: string[];
  linesChanged: number;
}

export interface WorkerMergeFacts {
  /** The settled candidate head the worker means to land. */
  expectedHead: string;
  /** The governed base branch the PR must target; anything else (a stacked or retargeted base) refuses. */
  baseBranch: string;
  /** The independent verdict gate; null when none was consulted (refused as missing). */
  review: VerdictGate | null;
  /** The PR's URL from the worker preservation receipt; null when the candidate has no PR. */
  pullRequestUrl: string | null;
  /** A fresh read of the PR; null when it could not be read. */
  pullRequest: WorkerMergePullRequestView | null;
  /** Why the read failed, when it did. */
  pullRequestReadError?: string | null;
  /** The blast-radius assessment of `expectedHead`; null when it could not be computed. */
  blastRadius: WorkerMergeBlastRadius | null;
}

export type WorkerMergeEvaluation =
  | { ok: true; head: string; pullRequestUrl: string }
  | { ok: false; code: WorkerMergeRefusalCode; reason: string };

const short = (sha: string) => sha.slice(0, 12);
const SHA_RE = /^[0-9a-f]{40,64}$/;

/**
 * The pure merge gate: every fact the worker needs, in a fixed order, each
 * unknown a named refusal. Never reads anything itself.
 */
export function evaluateWorkerMerge(facts: WorkerMergeFacts): WorkerMergeEvaluation {
  const head = facts.expectedHead;
  const refuse = (code: WorkerMergeRefusalCode, reason: string): WorkerMergeEvaluation => ({ ok: false, code, reason });
  if (!facts.review) return refuse("review_missing", `No independent review was recorded for ${short(head)}; the worker merges only an exact-head reviewed candidate.`);
  if (!facts.review.satisfied) {
    return refuse("review_missing", `No passing independent review of ${short(head)} is recorded: ${facts.review.reason}`);
  }
  if (facts.review.binding.targetHead !== head) {
    return refuse("review_stale_head", `The recorded independent review binds ${short(facts.review.binding.targetHead)}, not the candidate head ${short(head)}.`);
  }
  if (!facts.pullRequestUrl) return refuse("pull_request_missing", "The candidate has no host-created pull request, so it cannot be merged through one.");
  const pr = facts.pullRequest;
  if (!pr) {
    return refuse("pull_request_unreadable", `PR ${facts.pullRequestUrl} could not be read${facts.pullRequestReadError ? `: ${facts.pullRequestReadError}` : ""}.`);
  }
  if (typeof pr.state !== "string" || pr.state.toUpperCase() !== "OPEN" || pr.isDraft !== false) {
    return refuse("pull_request_not_open", `PR ${facts.pullRequestUrl} is ${String(pr.state)}${pr.isDraft ? " (draft)" : ""}, not an open ready PR.`);
  }
  if (typeof pr.headRefOid !== "string" || !SHA_RE.test(pr.headRefOid)) {
    return refuse("pull_request_unreadable", `PR ${facts.pullRequestUrl} reported no readable head commit.`);
  }
  if (typeof pr.baseRefName !== "string" || pr.baseRefName !== facts.baseBranch) {
    return refuse("wrong_base", `PR ${facts.pullRequestUrl} targets ${String(pr.baseRefName ?? "an unreported base")}, not the governed base ${facts.baseBranch}; the worker merges only into the governed base.`);
  }
  if (pr.headRefOid !== head) {
    return refuse("head_moved", `PR ${facts.pullRequestUrl} head ${short(pr.headRefOid)} is not the reviewed candidate head ${short(head)}; a moved head is never merged.`);
  }
  if (!facts.blastRadius) return refuse("blast_radius_unknown", `The blast radius of ${short(head)} could not be assessed; an unassessed candidate is never merged by the worker.`);
  if (facts.blastRadius.authorityAdjacent) {
    return refuse("authority_adjacent", `The blast-radius assessment marks ${short(head)} authority-adjacent: ${facts.blastRadius.reasons.join(" ")}`);
  }
  if (!Array.isArray(pr.statusCheckRollup)) return refuse("checks_unknown", `PR ${facts.pullRequestUrl} reported no readable checks.`);
  const checks = classifyPullRequestChecks(pr.statusCheckRollup);
  if (checks.state === "none") return refuse("checks_unknown", `No required check state is known on ${short(head)}: ${checks.blockers.join(" ")}`);
  if (checks.unknown.length > 0) return refuse("checks_unknown", `Check state on ${short(head)} is unreadable: ${checks.blockers.join(" ")}`);
  if (checks.state === "failed") return refuse("check_failed", `A check on ${short(head)} did not pass: ${checks.blockers.join(" ")}`);
  if (checks.state === "pending") return refuse("checks_pending", `Checks on ${short(head)} have not all finished: ${checks.blockers.join(" ")}`);
  const mergeState = typeof pr.mergeStateStatus === "string" ? pr.mergeStateStatus.toUpperCase() : "UNKNOWN";
  if (mergeState !== "CLEAN") {
    return refuse("merge_state_not_clean", `PR ${facts.pullRequestUrl} merge state is ${mergeState}, not CLEAN; required checks or branch protection are not satisfied.`);
  }
  return { ok: true, head, pullRequestUrl: facts.pullRequestUrl };
}

/**
 * The ONLY paths the agent's own commits may change for the worker to merge
 * unattended (an allowlist: anything else is authority-adjacent). Matched on
 * the LOWERCASED path, because the host's file system may be case-insensitive
 * (`docs/Decisions/x.md` is `docs/decisions/x.md` there).
 * - Source only when unclassified (Decision 0214 A): a `src/**` path that
 *   `classifyAuthorityPaths` leaves unclassified (see `isUnclassifiedSourcePath`),
 *   because a gate-enforcing module is classified; no `apps/**` (dashboard server components can run
 *   commands), no scripts, config or manifests.
 * - `tests/**`, minus the shared helpers and harness fakes that gate proofs;
 * - `docs/**` Markdown, minus Decisions, agent guidance, Plans, scout state,
 *   the shared agent context and the production readiness report;
 * - a top-level Markdown file that is not a governance document.
 * No path segment may start with a dot, and no governance file name may
 * appear anywhere. The batch-merge classifier and the stewardship
 * assessment still apply on top, and renames count both paths.
 */
const WORKER_MERGE_SAFE_PATHS: readonly RegExp[] = [
  /^tests\/(?!helpers\/|fast-rehearsal\/helpers\/|setup|e2e\/global-setup|e2e\/fixtures\/|fixtures\/)[^\0]+$/,
  /^docs\/(?!decisions\/|agent-guidance\/|plans\/|scout\/|agents-context\.md$|managed-production-readiness\.md$)[^\0]+\.md$/,
  /^[a-z0-9_-]+\.md$/
];
const GOVERNANCE_FILE_NAMES = new Set([
  "agents.md", "claude.md", "project.md", "constitution.md", "north_star.md", "operator_context.md", "mission_log.md", "codeowners"
]);
/**
 * Documents agents load as working procedure, lowercased: every procedure
 * target `docs/agent-guidance/index.json` lists outside `docs/agent-guidance/`
 * (a test asserts that every index target is refused), the verified hot
 * cache, and the operator's entry documents.
 */
export const WORKER_MERGE_EXCLUDED_DOCUMENTS: ReadonlySet<string> = new Set([
  "docs/notes-to-self.md",
  "docs/working-copy-safety.md",
  "docs/planning-process.md",
  "docs/managed-documents.md",
  "docs/relay-driven-operations.md",
  "docs/assets.md",
  "docs/project-backups.md",
  "docs/avrea.md",
  "start_here.md",
  "install_with_a_coding_agent.md"
]);

/** Whether one agent-changed path is on the worker-merge allowlist (case-insensitively, fail closed). */
export function isWorkerMergeSafePath(path: string): boolean {
  const lower = path.normalize("NFKC").toLowerCase();
  if (/[^\x20-\x7e]/.test(lower) || lower.includes("\\")) return false;
  const segments = lower.split("/");
  if (segments.some((segment) => segment === "" || segment.startsWith(".") || segment !== segment.trim())) return false;
  if (GOVERNANCE_FILE_NAMES.has(segments[segments.length - 1])) return false;
  if (WORKER_MERGE_EXCLUDED_DOCUMENTS.has(lower)) return false;
  if (WORKER_MERGE_SAFE_PATHS.some((pattern) => pattern.test(lower))) return true;
  return isUnclassifiedSourcePath(path, lower);
}

/**
 * Decision 0214 A: a `src/**` path is worker-merge-safe only when the
 * batch-merge classifier names no authority boundary for it, as written and
 * lowercased (a case-insensitive file system must not slip past a
 * case-sensitive prefix). The classifier is the only guard for source, so a
 * classified path stays authority-adjacent; `apps/**`, scripts, config and
 * manifests stay off the allowlist.
 */
function isUnclassifiedSourcePath(path: string, lower: string): boolean {
  if (!lower.startsWith("src/")) return false;
  return classifyAuthorityPaths([path]).length === 0 && classifyAuthorityPaths([lower]).length === 0;
}

/** Every path a diff touches, renames and copies as BOTH their old and new path (`--no-renames`), so a move out of a governed path counts. */
function diffPaths(repoRoot: string, args: string[]): string[] {
  return git(repoRoot, ["-c", "core.quotepath=false", "diff", "--no-renames", "--name-only", ...args])
    .split("\n").map((line) => line.trim()).filter(Boolean);
}


/**
 * The candidate's own completion drafts that its settlement commit consumed:
 * a top-level `.arcadia/asks/agent-ask-<id>.yaml` the candidate added after the base
 * (a sandboxed agent's draft, committed by host preservation) that the
 * settlement commit renames to `.arcadia/asks/archive/<file>.yaml` under the
 * same name, so it is gone at the head. It never reaches the base: only its
 * archived copy does, which is a settlement record. A draft already on the
 * base, one archived under another name or one left in place is not consumed.
 */
export function consumedCompletionDrafts(repoRoot: string, baseRevision: string, parent: string, head: string): Set<string> {
  const consumed = new Set<string>();
  const renames = git(repoRoot, ["-c", "core.quotepath=false", "diff", "--find-renames", "--name-status", "--diff-filter=R", parent, head])
    .split("\n").map((line) => line.split("\t")).filter((fields) => fields.length === 3);
  // Settlement re-serializes a JSON draft compactly when it archives it with
  // the revision it bound, so a pretty-printed draft shares too little text
  // for rename detection and shows as a deletion plus a new archive (live
  // repair PR #1554). It counts as the same move only when the archive is the
  // same Ask apart from `candidate_revision` (the patch check's own rule).
  const changes = git(repoRoot, ["-c", "core.quotepath=false", "diff", "--no-renames", "--name-status", parent, head])
    .split("\n").map((line) => line.split("\t")).filter((fields) => fields.length === 2);
  const added = new Set(changes.filter(([status]) => status === "A").map(([, file]) => file));
  for (const [status, from] of changes) {
    if (status !== "D" || !/^\.arcadia\/asks\/agent-ask-[^/]+\.ya?ml$/.test(from)) continue;
    const to = `.arcadia/asks/archive/${from.slice(".arcadia/asks/".length)}`;
    if (!added.has(to)) continue;
    const draft = tryGit(repoRoot, ["show", `${parent}:${from}`]);
    const archive = tryGit(repoRoot, ["show", `${head}:${to}`]);
    if (draft !== null && archive !== null && isSettlementArchiveOf(draft, archive)) renames.push(["R", from, to]);
  }
  // Absent at the base tip AND where the candidate branched from it: a draft the
  // candidate inherited (and main removed later) is not the candidate's own.
  const mergeBase = git(repoRoot, ["merge-base", baseRevision, parent]).trim();
  for (const [, from, to] of renames) {
    if (!/^\.arcadia\/asks\/agent-ask-[^/]+\.ya?ml$/.test(from) || to !== `.arcadia/asks/archive/${from.slice(".arcadia/asks/".length)}`) continue;
    if ([baseRevision, mergeBase].some((revision) => tryGit(repoRoot, ["cat-file", "-e", `${revision}:${from}`]) !== null)) continue;
    if (tryGit(repoRoot, ["cat-file", "-e", `${head}:${from}`]) !== null) continue;
    consumed.add(from);
  }
  return consumed;
}

/**
 * The blast-radius assessment of one candidate head: the stewardship
 * assessment (`arcadia pr assess-blast-radius`: controller safety and
 * authority paths, diff size, missing evidence) over the whole candidate,
 * plus the batch-merge card's authority-path classifier over the agent's own
 * commits. When `settlementCommit` is the head (the governed completion
 * settlement the terminal guards verified), that one commit may touch only
 * the Project and Plan records it settles; every earlier commit is classified
 * in full. Any Git failure returns null (unknown, which refuses).
 */
export function assessWorkerMergeBlastRadius(
  repoRoot: string,
  baseRevision: string,
  head: string,
  settlementCommit: string | null
): WorkerMergeBlastRadius | null {
  try {
    const stewardship = computeBlastRadius(repoRoot, baseRevision, head);
    const settled = settlementCommit !== null && settlementCommit === head;
    const parent = settled ? git(repoRoot, ["rev-parse", `${head}^`]).trim() : head;
    // A draft-only Session's own completion draft, archived by its settlement,
    // is neither the agent's change nor outside the settlement records.
    const consumed = settled ? consumedCompletionDrafts(repoRoot, baseRevision, parent, head) : new Set<string>();
    const agentPaths = settled && isAncestor(repoRoot, parent, baseRevision)
      ? []
      : diffPaths(repoRoot, [`${baseRevision}...${parent}`]).filter((path) => !consumed.has(path));
    const settlementPaths = settled ? diffPaths(repoRoot, [parent, head]).filter((path) => !consumed.has(path)) : [];
    const boundaries = agentPaths.length > 0 ? classifyAuthorityPaths(agentPaths) : [];
    const outsideRecords = settlementPaths.filter((path) => !SETTLEMENT_RECORD_PATH.test(path));
    const notAllowlisted = agentPaths.filter((path) => !isWorkerMergeSafePath(path));
    const reasons = [...stewardship.reasons];
    if (notAllowlisted.length > 0) reasons.push(`The agent's own commits change paths outside the worker-merge allowlist: ${notAllowlisted.join(", ")}.`);
    if (boundaries.length > 0) reasons.push(`The agent's own commits touch authority boundaries: ${boundaries.join(", ")}.`);
    if (outsideRecords.length > 0) reasons.push(`The completion settlement commit changes paths outside the Project and Plan records: ${outsideRecords.join(", ")}.`);
    if (settled && agentPaths.length === 0) reasons.push("The candidate carries no change of its own beyond its completion settlement.");
    return {
      authorityAdjacent: reasons.length > 0,
      reasons,
      boundaries,
      touchedPaths: stewardship.touchedPaths,
      linesChanged: stewardship.linesChanged
    };
  } catch {
    return null;
  }
}

/* ------------------------------ durable record ------------------------------ */

export interface WorkerMergeRecord {
  request_id: string;
  session_id: string;
  action_key: string;
  pull_request_url: string | null;
  head: string;
  outcome: "merged" | "refused";
  code: WorkerMergeRefusalCode | null;
  reason: string;
  boundaries_json: string;
  updated_at: string;
}

export function ensureWorkerMergeTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS production_worker_merges (
      request_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      action_key TEXT NOT NULL,
      pull_request_url TEXT,
      head TEXT NOT NULL,
      outcome TEXT NOT NULL,
      code TEXT,
      reason TEXT NOT NULL,
      boundaries_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
  `);
}

function recordWorkerMerge(db: Database.Database, row: Omit<WorkerMergeRecord, "request_id">): void {
  ensureWorkerMergeTable(db);
  const requestId = `worker-merge-${row.session_id}-${row.head}`;
  const existing = db.prepare("SELECT outcome, code, reason, pull_request_url, boundaries_json FROM production_worker_merges WHERE request_id = ?").get(requestId) as
    Pick<WorkerMergeRecord, "outcome" | "code" | "reason" | "pull_request_url" | "boundaries_json"> | undefined;
  // An identical outcome repeated on a later tick writes nothing.
  if (existing && existing.outcome === row.outcome && existing.code === row.code && existing.reason === row.reason
    && existing.pull_request_url === row.pull_request_url && existing.boundaries_json === row.boundaries_json) return;
  db.prepare(`INSERT INTO production_worker_merges (request_id, session_id, action_key, pull_request_url, head, outcome, code, reason, boundaries_json, updated_at)
    VALUES (@request_id, @session_id, @action_key, @pull_request_url, @head, @outcome, @code, @reason, @boundaries_json, @updated_at)
    ON CONFLICT(request_id) DO UPDATE SET pull_request_url = @pull_request_url, outcome = @outcome, code = @code, reason = @reason,
      boundaries_json = @boundaries_json, updated_at = @updated_at`)
    .run({ ...row, request_id: requestId });
}

/**
 * A merge GitHub completed whose local base sync was refused (`base_not_synced`)
 * is not final: a later tick's sync moves the base. Once the local base contains
 * the merged head, rewrite that Session-and-head row (the same row a replay of
 * the merge would upsert) to `merged`. Returns the rows it updated.
 */
export function markCaughtUpWorkerMerges(db: Database.Database, input: { repoRoot: string; baseBranch: string; now: Date }): WorkerMergeRecord[] {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'production_worker_merges'").get();
  if (!exists) return [];
  const pending = db.prepare("SELECT * FROM production_worker_merges WHERE outcome = 'refused' AND code = 'base_not_synced' ORDER BY updated_at DESC LIMIT 50").all() as WorkerMergeRecord[];
  const updated: WorkerMergeRecord[] = [];
  for (const row of pending) {
    if (tryGit(input.repoRoot, ["merge-base", "--is-ancestor", row.head, `refs/heads/${input.baseBranch}`]) === null) continue;
    const reason = `Merged ${row.pull_request_url ?? "the pull request"} at ${short(row.head)} through GitHub; the local ${input.baseBranch} caught up on a later sync; first refused: ${row.reason.length > 300 ? `${row.reason.slice(0, 300)}...` : row.reason}`;
    const at = input.now.toISOString();
    db.prepare("UPDATE production_worker_merges SET outcome = 'merged', code = NULL, reason = ?, updated_at = ? WHERE request_id = ?").run(reason, at, row.request_id);
    updated.push({ ...row, outcome: "merged", code: null, reason, updated_at: at });
  }
  return updated;
}

/** Read-only: every recorded worker merge outcome, newest first. A database without the table has none. */
export function listWorkerMerges(db: Database.Database, limit = 20): WorkerMergeRecord[] {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'production_worker_merges'").get();
  if (!exists) return [];
  return db.prepare("SELECT * FROM production_worker_merges ORDER BY updated_at DESC, rowid DESC LIMIT ?").all(limit) as WorkerMergeRecord[];
}

/** One PR the worker refused as authority-adjacent: it waits for the operator's batch-merge card. */
export interface OperatorMergeQueueEntry {
  actionKey: string;
  pullRequestUrl: string;
  pullRequestNumber: number | null;
  headSha: string;
  /** When the worker recorded the refusal. */
  updatedAt: string;
  /** The card row's "why": the worker's named refusal and the assessment's reasons. */
  why: string;
  boundaries: AuthorityBoundary[];
}

/**
 * The authority-adjacent PRs the worker refused to merge, latest head per
 * Action, for the batch-merge card (`buildBatchMergeCard`'s `why` and its
 * acknowledged boundaries) and `production status`. Read-only.
 */
export function operatorMergeQueue(db: Database.Database): OperatorMergeQueueEntry[] {
  const latest = new Map<string, WorkerMergeRecord>();
  for (const row of listWorkerMerges(db, 200)) if (!latest.has(row.action_key)) latest.set(row.action_key, row);
  const entries: OperatorMergeQueueEntry[] = [];
  for (const row of latest.values()) {
    if (row.outcome !== "refused" || row.code !== "authority_adjacent" || !row.pull_request_url) continue;
    let boundaries: AuthorityBoundary[];
    try { boundaries = JSON.parse(row.boundaries_json) as AuthorityBoundary[]; } catch { boundaries = ["unclassifiable_path"]; }
    const number = /\/pull\/(\d+)$/.exec(row.pull_request_url)?.[1];
    entries.push({
      actionKey: row.action_key,
      pullRequestUrl: row.pull_request_url,
      pullRequestNumber: number ? Number(number) : null,
      headSha: row.head,
      updatedAt: row.updated_at,
      why: `The worker did not merge ${row.action_key} (authority_adjacent): ${row.reason}`,
      boundaries
    });
  }
  return entries;
}

/**
 * Fill the batch-merge card's per-PR facts from the worker's queue: a PR the
 * worker refused as authority-adjacent at exactly this head carries that reason
 * as its `why`. Any other PR is returned unchanged.
 */
export function withWorkerMergeReasons<T extends { number: number; headSha: string; why: string }>(prs: readonly T[], queue: readonly OperatorMergeQueueEntry[]): T[] {
  return prs.map((pr) => {
    const entry = queue.find((candidate) => candidate.pullRequestNumber === pr.number && candidate.headSha === pr.headSha);
    return entry ? { ...pr, why: pr.why ? `${pr.why} ${entry.why}` : entry.why } : pr;
  });
}

/* ------------------------------- the merge step ------------------------------- */

export type RunCommand = NonNullable<QaPrReviewDependencies["runCommand"]>;

export interface WorkerMergeDeps {
  /** `gh` runner; defaults to the host runner `arcadia qa pr` uses. */
  runCommand?: RunCommand;
  /** Moves the local base onto the remote base after GitHub merged; defaults to `git fetch` + `merge --ff-only origin/<base>`. */
  syncBase?: (input: { repoRoot: string; baseBranch: string }) => void;
  /** Merge freeze gate, checked right before the merge call: a non-null answer refuses the merge. Defaults to the waiting-START-card check. */
  mergeFreeze?: () => { message: string } | null;
  /** Duplicate Decision id check against current origin base, run immediately before the merge call: a non-null answer refuses it. */
  decisionIdClash?: (input: { repoRoot: string; baseBranch: string; head: string }) => string | null;
  /** Injected inputs for the standing in-run merge conditions; the defaults read the card library, Git and the Decisions on main. */
  standing?: StandingMergeDeps & { releaseSha?: () => string | null };
}

export interface WorkerMergeInput {
  db: Database.Database;
  repoRoot: string;
  baseBranch: string;
  sessionId: string;
  actionKey: string;
  head: string;
  settlementCommit: string | null;
  pullRequestUrl: string | null;
  review: VerdictGate | null;
  now: Date;
  /** Re-checked right before the merge call; a non-null answer withholds it. */
  authorityChanged?: () => string | null;
}

export type WorkerMergeOutcome =
  | { kind: "merged"; head: string; pullRequestUrl: string; replayed: boolean }
  | { kind: "refused"; code: WorkerMergeRefusalCode; reason: string; operatorMergeCommand: string | null }
  | { kind: "withheld"; reason: string };

const VIEW_FIELDS = "state,isDraft,headRefName,headRefOid,baseRefName,mergeStateStatus,statusCheckRollup";

function readPullRequest(runCommand: RunCommand, repoRoot: string, url: string): { view: WorkerMergePullRequestView | null; error: string | null } {
  const viewed = runCommand({ command: "gh", args: ["pr", "view", url, "--json", VIEW_FIELDS], cwd: repoRoot, timeoutMs: 30_000 });
  if (viewed.status !== 0) return { view: null, error: viewed.error ?? (viewed.stderr.trim() || `exit ${String(viewed.status)}`) };
  try {
    return { view: JSON.parse(viewed.stdout) as WorkerMergePullRequestView, error: null };
  } catch (error) {
    return { view: null, error: `unusable JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function defaultSyncBase({ repoRoot, baseBranch }: { repoRoot: string; baseBranch: string }): void {
  // Fast-forward, or reconcile when the only local-only commits are the
  // worker's own never-pushed pointer commits; any other divergence throws.
  syncBaseOrThrow({ repoRoot, baseBranch });
}

/** Every path the candidate touches, from the stewardship assessment and the diff itself; null when Git cannot say. */
function standingChangedPaths(repoRoot: string, baseBranch: string, head: string, blastRadius: WorkerMergeBlastRadius): string[] | null {
  try {
    return [...new Set([...blastRadius.touchedPaths, ...diffPaths(repoRoot, [`${baseBranch}...${head}`])])];
  } catch {
    return null;
  }
}

/** The candidate's own commits, so C4 can tell Arcadia's settlement commits from the agent's work; null when Git cannot say (C4 then exempts nothing). */
export function standingCandidateHistory(repoRoot: string, baseBranch: string, head: string): CandidateHistory | null {
  try {
    const mergeBase = git(repoRoot, ["merge-base", baseBranch, head]).trim();
    if (!/^[0-9a-f]{40}$/.test(mergeBase)) return null;
    return {
      mergeBase,
      commitsTouching: (file) => {
        try {
          return git(repoRoot, ["--literal-pathspecs", "-c", "core.quotepath=false", "log", "--no-renames", "--format=%H", `${mergeBase}..${head}`, "--", file]).split("\n").map((line) => line.trim()).filter(Boolean);
        } catch { return null; }
      },
      message: (sha) => {
        try { return git(repoRoot, ["log", "-1", "--format=%B", sha]); } catch { return null; }
      }
    };
  } catch {
    return null;
  }
}

/** The release sha this code runs from (a go-broker release directory), or null. */
function defaultReleaseSha(): string | null {
  return /\/releases\/([0-9a-f]{40})\//.exec(import.meta.url)?.[1] ?? null;
}

/** The exact operator command for a refused worker merge. */
export function workerOperatorMergeCommand(url: string | null, head: string): string | null {
  return url ? `gh pr merge ${url} --merge --match-head-commit ${head}` : null;
}

/**
 * Merge one candidate's PR on GitHub at its exact reviewed head, or refuse with
 * a named reason. Records every outcome durably (one row per Session and head).
 */
export function mergeCandidatePullRequest(input: WorkerMergeInput, deps: WorkerMergeDeps = {}): WorkerMergeOutcome {
  const runCommand = deps.runCommand ?? runHostCommand;
  const syncBase = deps.syncBase ?? defaultSyncBase;
  const { db, repoRoot, baseBranch, head } = input;
  const url = input.pullRequestUrl;
  const operatorCommand = workerOperatorMergeCommand(url, head);
  const base = { session_id: input.sessionId, action_key: input.actionKey, pull_request_url: url, head, updated_at: input.now.toISOString() };
  const refused = (code: WorkerMergeRefusalCode, reason: string, boundaries: AuthorityBoundary[] = []): WorkerMergeOutcome => {
    recordWorkerMerge(db, { ...base, outcome: "refused", code, reason, boundaries_json: JSON.stringify(boundaries) });
    return { kind: "refused", code, reason: `Worker merge refused (${code}): ${reason}`, operatorMergeCommand: code === "base_not_synced" ? null : operatorCommand };
  };
  const synced = (replayed: boolean): WorkerMergeOutcome => {
    try {
      syncBase({ repoRoot, baseBranch });
    } catch (error) {
      return refused("base_not_synced", `GitHub merged ${url} at ${short(head)}, but the local ${baseBranch} could not be moved onto the remote: ${error instanceof Error ? error.message : String(error)} The next tick's base-branch sync retries.`);
    }
    if (tryGit(repoRoot, ["merge-base", "--is-ancestor", head, `refs/heads/${baseBranch}`]) === null) {
      return refused("base_not_synced", `GitHub merged ${url} at ${short(head)}, but the local ${baseBranch} does not contain it yet; the next tick's base-branch sync retries.`);
    }
    recordWorkerMerge(db, { ...base, outcome: "merged", code: null, reason: `Merged ${url} at ${short(head)} through GitHub.`, boundaries_json: "[]" });
    return { kind: "merged", head, pullRequestUrl: url!, replayed };
  };

  const read = url ? readPullRequest(runCommand, repoRoot, url) : { view: null, error: null };
  // A PR GitHub already merged at exactly this head (an earlier tick merged it
  // and stopped before the local sync) only needs the sync.
  if (read.view && typeof read.view.state === "string" && read.view.state.toUpperCase() === "MERGED") {
    if (read.view.baseRefName !== baseBranch) {
      return refused("wrong_base", `PR ${url} was merged into ${String(read.view.baseRefName ?? "an unreported base")}, not the governed base ${baseBranch}.`);
    }
    if (read.view.headRefOid === head) return synced(true);
    return refused("head_moved", `PR ${url} was merged at ${short(String(read.view.headRefOid))}, not the reviewed head ${short(head)}.`);
  }
  const blastRadius = assessWorkerMergeBlastRadius(repoRoot, baseBranch, head, input.settlementCommit);
  const gateFacts: WorkerMergeFacts = {
    expectedHead: head,
    baseBranch,
    review: input.review,
    pullRequestUrl: url,
    pullRequest: read.view,
    pullRequestReadError: read.error,
    blastRadius
  };
  let evaluation = evaluateWorkerMerge(gateFacts);
  let standing: Extract<StandingEvaluation, { ok: true }> | null = null;
  if (!evaluation.ok && evaluation.code === "authority_adjacent" && blastRadius && url) {
    const verdict = evaluateStandingMerge({
      db, repoRoot, baseBranch, head, actionKey: input.actionKey, pullRequestUrl: url, runCommand,
      changedPaths: standingChangedPaths(repoRoot, baseBranch, head, blastRadius),
      history: standingCandidateHistory(repoRoot, baseBranch, head)
    }, deps.standing);
    if (verdict.ok) {
      // Only the authority-adjacent refusal is lifted: every other fact (checks, CLEAN, base, head) is judged again.
      const lifted = evaluateWorkerMerge({ ...gateFacts, blastRadius: { ...blastRadius, authorityAdjacent: false, reasons: [] } });
      if (!lifted.ok) return refused(lifted.code, lifted.reason);
      evaluation = lifted;
      standing = verdict;
    } else if (verdict.condition !== "authorization" && verdict.condition !== "C5") {
      // With no authorizing Decision or Active card the refusal is exactly as before; otherwise it names the parked condition.
      return refused("authority_adjacent", `${evaluation.reason} Standing merge parked at ${verdict.condition}: ${verdict.reason}`, blastRadius.boundaries);
    }
  }
  if (!evaluation.ok) return refused(evaluation.code, evaluation.reason, evaluation.code === "authority_adjacent" ? blastRadius?.boundaries ?? [] : []);

  // The duplicate check fetches and can be slow, so it runs first: the authority and freeze guards are the last reads before the merge call.
  const clash = (deps.decisionIdClash ?? ((i) => decisionIdClashRefusal(systemDecisionGit(i.repoRoot), i.head, i.baseBranch)))({ repoRoot, baseBranch, head });
  if (clash) return refused("decision_id_duplicate", clash);
  const fenced = input.authorityChanged?.() ?? null;
  if (fenced) return { kind: "withheld", reason: `Withheld the worker merge of ${url}: ${fenced}.` };
  const freeze = (deps.mergeFreeze ?? (() => workerMergeFreeze(db, repoRoot)))();
  if (freeze) return refused("merge_freeze", freeze.message);
  if (standing && read.view) {
    const checks = read.view.statusCheckRollup.map((check) => `${String(check.name ?? check.context ?? "check")}: ${String(check.conclusion ?? check.status ?? "unknown")}`);
    const receipt = renderStandingMergeReceipt({
      cardId: standing.cardId, decisionId: standing.decisionId, head, reviewMarkerUrl: standing.reviewMarkerUrl, checkConclusions: checks,
      mergeState: String(read.view.mergeStateStatus), classes: standing.classes, releaseSha: (deps.standing?.releaseSha ?? defaultReleaseSha)() ?? "unknown"
    });
    const posted = runCommand({ command: "gh", args: ["pr", "comment", evaluation.pullRequestUrl, "--body", receipt], cwd: repoRoot, timeoutMs: 30_000 });
    if (posted.status !== 0) {
      return refused("authority_adjacent", `Standing merge parked: the receipt comment could not be posted before the merge (${posted.error ?? (posted.stderr.trim() || `exit ${String(posted.status)}`)}).`, blastRadius?.boundaries ?? []);
    }
  }
  const merged = runCommand({ command: "gh", args: ["pr", "merge", evaluation.pullRequestUrl, "--merge", "--match-head-commit", head], cwd: repoRoot, timeoutMs: 120_000 });
  if (merged.status !== 0) {
    const detail = merged.error ?? (merged.stderr.trim() || `exit ${String(merged.status)}`);
    return refused("merge_failed", `gh pr merge ${evaluation.pullRequestUrl} --match-head-commit ${short(head)} failed: ${detail}`);
  }
  const after = readPullRequest(runCommand, repoRoot, evaluation.pullRequestUrl);
  if (!after.view || String(after.view.state).toUpperCase() !== "MERGED" || after.view.headRefOid !== head) {
    return refused("merge_unverified", `GitHub did not report ${evaluation.pullRequestUrl} MERGED at ${short(head)} after the merge call${after.error ? ` (${after.error})` : ""}.`);
  }
  return synced(false);
}
