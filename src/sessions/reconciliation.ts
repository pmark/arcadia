import { writeTransaction } from "../db/connection.js";
import { recordSessionProposals } from "./sessionProposals.js";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { validationError } from "../cli/errors.js";
import { discoverDocs } from "../docs/discover.js";
import { resolveDispatch, type DispatchResolution } from "../docs/dispatch.js";
import type { PlanDoc } from "../docs/types.js";
import { CLAUDE_CODE_SIGN_IN_REMEDY } from "../codingAgents/signIn.js";
import { sessionLogPath } from "./sessionRecording.js";
import { completionCapabilityForSessionReconciliation, type SourceCompletionCapability } from "../production/sessionCapability.js";
import { readProductionPolicySafely, releaseAdmission } from "../production/policy.js";
import { clearPreservationRefusal, fingerprintPreservationRefusal, MAX_IDENTICAL_PRESERVATION_REFUSALS, recordPreservationRefusal } from "./preservationRefusalBudget.js";
import { attemptAutoSettlePendingCompletion, AUTO_SETTLE_EVIDENCE_INCOMPLETE, AUTO_SETTLE_NO_DRAFT, AUTO_SETTLE_REVISION_CHANGED, AUTO_SETTLE_STALE_REVISION, AUTO_SETTLE_VALIDATION_REFUSED } from "../ask/autoSettleBeforeDispatch.js";
import type { AgentAskSettlementReceipt } from "../ask/settlement.js";
import { git } from "../git/worktrees.js";
import { healStaleCandidateIndexLock, indexLockHealReceipt } from "./candidateIndexLockHeal.js";
import { createId } from "../utils/id.js";
import { canonicalPath, getSession, hasWorktreeReservationTable, type AgentSession } from "./index.js";
import { effectiveDevelopmentAttempt, requirementIdentity, settleDevelopmentAttemptForExit } from "./roleLineage.js";
import { getSessionRepair } from "./reviewRepair.js";
import { createArtifactRecord, getArtifact, getProjectMetadata } from "../db/repositories.js";
import { decodeStringArray } from "../projects/setup.js";
import { claimedFileChangeRefusal } from "./claimedFileChanges.js";
import { hostRequiredChecks, namedTestFiles, validateCompletionCandidate, type CompletionValidationOptions, type CompletionValidationResult } from "./completionValidation.js";
import { candidateScopeRefusal, isGovernedRecordPath, settlementRecordPaths } from "./scopeCriteria.js";
import { completionExecutionPassed, completionSupplementDirectory, writeSupplementFile, type CompletionSupplementEnvelope, type CompletionSupplementBinding, type CompletionSupplementPin, readCompletionEvidence, type CompletionEvidenceBinding, type CompletionEvidenceReference, type CompletionEvidenceView } from "./completionValidationEvidence.js";
import { classifyPatchApplicability } from "../qa/patchApplicability.js";
import { getWorkspacePaths } from "../workspace/paths.js";
import { packetSha256 } from "../execution/planningAuthorization.js";
import { COMPLETION_SUPPLEMENT_ARTIFACT, verifyCompletionSupplementExecutor, completionSupplementOperator, readSupplementJson, registerCompletionSupplementArtifact, supplementDigest, type CompletionSupplementOperator } from "../operatorActions/operatorExecution.js";
import { completionSupplementLauncher, validateOperatorScriptContract } from "../operatorActions/libraryContract.js";
import { parseDoc } from "../docs/parse.js";

/** Databases opened by narrow fixtures may predate the attempt store. */
function hasRoleAttemptTable(db: Database.Database): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_role_attempts'").get() !== undefined;
}

/**
 * The six outcomes a Session's exit must resolve to. A zero exit code alone
 * never implies `accepted_completion` -- that outcome requires the Action to
 * actually be `done` in the checked-in Plan, which only a real completion
 * writer (an accepted `complete` Agent Ask settlement) produces.
 */
export type SessionExitOutcome =
  | "successful_exit"
  | "failed_execution"
  | "missing_evidence"
  | "needs_input"
  | "incomplete_resumable"
  | "accepted_completion";

export interface SessionExitReceipt {
  id: string;
  session_id: string;
  request_id: string;
  outcome: SessionExitOutcome;
  reason: string;
  run_id: string | null;
  artifact_id: string | null;
  decision_id: string | null;
  candidate_revision: string | null;
  evidence_json: string | null;
  next_action_json: string;
  lease_handoff: number;
  superseded_by_session_id: string | null;
  /** Mirrors the reconciled Session's `is_simulated`: 1 for a fixture-provider Session, so this receipt can never be cited as live proof. */
  is_simulated: number;
  created_at: string;
  updated_at: string;
}

export interface NextMoveSummary {
  kind: "next_action" | "operator_question" | "blocker" | "plan_complete" | "unknown";
  projectSlug: string | null;
  actionId: string | null;
  description: string;
  link: string | null;
  admitted: boolean;
}

/** Thin exit observation/receipt: the operational model this Action persists. */
export function ensureSessionExitReceiptsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_exit_receipts (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL UNIQUE REFERENCES agent_sessions(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL UNIQUE,
      outcome TEXT NOT NULL CHECK (outcome IN (
        'successful_exit', 'failed_execution', 'missing_evidence',
        'needs_input', 'incomplete_resumable', 'accepted_completion'
      )),
      reason TEXT NOT NULL,
      run_id TEXT,
      artifact_id TEXT,
      decision_id TEXT,
      candidate_revision TEXT,
      evidence_json TEXT,
      next_action_json TEXT NOT NULL,
      lease_handoff INTEGER NOT NULL DEFAULT 0,
      superseded_by_session_id TEXT,
      is_simulated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_session_exit_receipts_action
      ON session_exit_receipts(outcome, superseded_by_session_id);
  `);
  const columns = new Set(
    (db.prepare("PRAGMA table_info(session_exit_receipts)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("is_simulated")) {
    db.prepare(`ALTER TABLE session_exit_receipts ADD COLUMN is_simulated INTEGER NOT NULL DEFAULT 0`).run();
  }
}

function hasReceiptTable(db: Database.Database): boolean {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_exit_receipts'").get();
}

export function getSessionExitReceipt(db: Database.Database, sessionId: string): SessionExitReceipt | null {
  if (!hasReceiptTable(db)) return null;
  return (db.prepare("SELECT * FROM session_exit_receipts WHERE session_id = ?").get(sessionId) as SessionExitReceipt | undefined) ?? null;
}

/**
 * An unresolved `incomplete_resumable` receipt for a repository: the existing
 * repository lease (session status) held by that Session, kept alive for the
 * same Action's next Session per Decision 0051 rather than released to a
 * competing preparation. No new lease type -- this only reads the existing
 * `agent_sessions` row through the receipt's `session_id`.
 */
export function getResumableLeaseHandoff(
  db: Database.Database,
  repositoryPath: string
): { receipt: SessionExitReceipt; session: AgentSession } | null {
  if (!hasReceiptTable(db)) return null;
  const row = db.prepare(`
    SELECT r.* FROM session_exit_receipts r
    JOIN agent_sessions s ON s.id = r.session_id
    WHERE r.outcome = 'incomplete_resumable' AND r.lease_handoff = 1 AND r.superseded_by_session_id IS NULL
      AND s.repository_path = ?
    ORDER BY r.created_at DESC LIMIT 1
  `).get(canonicalPath(repositoryPath)) as SessionExitReceipt | undefined;
  if (!row) return null;
  const session = getSession(db, row.session_id);
  if (!session) return null;
  return { receipt: row, session };
}

/** Read the canonical handoff consumed by this Session, scoped to its exact candidate. */
export function getSessionContinuation(db: Database.Database, session: AgentSession): SessionExitReceipt | null {
  if (!hasReceiptTable(db)) return null;
  const rows = db.prepare(`
    SELECT * FROM session_exit_receipts
    WHERE superseded_by_session_id = ? AND outcome = 'incomplete_resumable' AND lease_handoff = 1
  `).all(session.id) as SessionExitReceipt[];
  if (rows.length > 1) throw validationError("The Session has ambiguous continuation receipts.", { sessionId: session.id });
  const receipt = rows[0];
  if (!receipt) return null;
  const previous = getSession(db, receipt.session_id);
  // Supersession also records replacement of a missing/invalid candidate.
  // That fresh worktree has no prior work to continue; preparation already
  // proved the old candidate unusable before allocating the replacement.
  if (previous && previous.worktree_path !== session.worktree_path) return null;
  if (!previous || previous.repository_path !== session.repository_path || previous.worktree_path !== session.worktree_path
    || previous.branch !== session.branch || previous.project_id !== session.project_id
    || previous.plan_slug !== session.plan_slug || previous.action_id !== session.action_id) {
    throw validationError("The Session continuation receipt does not match its candidate and Action.", { sessionId: session.id });
  }
  return receipt;
}

/** Marks a prior resumable handoff as taken over by the newly prepared Session. */
export function supersedeLeaseHandoff(db: Database.Database, receiptId: string, newSessionId: string): void {
  db.prepare("UPDATE session_exit_receipts SET superseded_by_session_id = ?, updated_at = ? WHERE id = ?")
    .run(newSessionId, new Date().toISOString(), receiptId);
}

/**
 * Undoes `supersedeLeaseHandoff`, fenced on the exact Session it was
 * superseded by: a launch that resumed a handoff and then itself failed
 * before ever reaching tmux (a withdrawn admission, a spawn failure) must not
 * leave the original candidate permanently invisible to
 * `getResumableLeaseHandoff` -- its worktree and real prior work are still
 * sitting there, unresumed, and a later tick needs to find it again. The
 * fence (`AND superseded_by_session_id = ?`) is a no-op if some other,
 * unrelated Session has since superseded it instead.
 */
export function restoreLeaseHandoffIfSupersededBy(db: Database.Database, receiptId: string, failedSessionId: string): void {
  db.prepare("UPDATE session_exit_receipts SET superseded_by_session_id = NULL, updated_at = ? WHERE id = ? AND superseded_by_session_id = ?")
    .run(new Date().toISOString(), receiptId, failedSessionId);
}

interface ExitEvidenceProbe {
  actionDoneInPlan: boolean;
  worktreeExists: boolean;
  candidateHasChanges: boolean;
  candidateRevision: string | null;
  runId: string | null;
  artifactId: string | null;
  decisionId: string | null;
}

function probeExitEvidence(session: AgentSession, repoRoot: string): ExitEvidenceProbe {
  let actionDoneInPlan = false;
  const discovered = discoverDocs(repoRoot);
  const plan = discovered.docs.find(
    (doc): doc is PlanDoc => doc.type === "plan" && doc.project === session.project_slug && doc.slug === session.plan_slug
  );
  const action = plan?.actions.find((candidate) => candidate.id === session.action_id);
  if (action?.status === "done") actionDoneInPlan = true;

  const worktreeExists = existsSync(session.worktree_path);
  let candidateHasChanges = false;
  let candidateRevision: string | null = null;
  if (worktreeExists) {
    try {
      candidateRevision = git(session.worktree_path, ["rev-parse", "HEAD"]).trim();
      const status = git(session.worktree_path, ["status", "--porcelain"]).trim();
      candidateHasChanges = candidateRevision !== session.base_revision || status.length > 0;
    } catch {
      candidateHasChanges = false;
    }
  }

  // Execution Runs and approvals are not bound to a managed Session producer.
  // A work item or reused packet alone cannot establish that this Session made
  // them. Historical records stay intact; do not present them as exit evidence.
  return {
    actionDoneInPlan,
    worktreeExists,
    candidateHasChanges,
    candidateRevision,
    runId: null,
    artifactId: null,
    decisionId: null
  };
}

/** Starts the exit reason of a Session that died on provider authentication; the worker log keys on it. */
export const PROVIDER_SIGN_IN_FAILURE_PREFIX = "Provider sign-in failure";

/**
 * An unambiguous provider authentication failure in the Session's own log:
 * for Claude Code stream-json, a `result` event with `is_error: true` whose
 * text matches the shared `auth_failure` catalog (`sessionSignals.ts`). Only
 * that event counts, so a transcript that merely discusses authentication
 * never does. Null when the log is absent, unreadable or shows no such event.
 */
/**
 * Sign-in wording only. Scope and permission failures (403 permission_error,
 * insufficient_scope) are authorization problems that `claude auth login` does
 * not fix, so they are deliberately absent. Local to this structured parse: the
 * live pane catalog stays unchanged.
 */
const CLAUDE_SIGN_IN_FAILURE = /failed to authenticate|oauth session expired|oauth token has expired|please run \/login|invalid api key|not logged in|\b401\b.*\b(?:unauthorized|authentication_error)\b|\bunexpected status 401\b|authentication_error/i;

/** Only the log's tail is read; the terminal `result` event is the last thing the provider writes. */
const SIGN_IN_LOG_TAIL_BYTES = 256 * 1024;

function readLogTail(file: string): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    const length = Math.min(size, SIGN_IN_LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export function detectProviderSignInFailure(session: AgentSession, workspace: string | undefined): string | null {
  if (!workspace || session.provider !== "claude-code-cli") return null;
  const text = readLogTail(sessionLogPath(workspace, session.id));
  if (text === null) return null;
  // The LAST result event decides: an earlier recovered 401 followed by a different failing result is not a sign-in exit (Issue #1249).
  let last: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("{") || !line.includes('"result"')) continue;
    try {
      const event = JSON.parse(line) as { type?: unknown; is_error?: unknown; result?: unknown };
      if (event.type === "result") last = event.is_error === true && typeof event.result === "string" && CLAUDE_SIGN_IN_FAILURE.test(event.result) ? event.result.trim() : null;
    } catch { /* not a JSON event line */ }
  }
  return last;
}

export function classifyExitOutcome(session: AgentSession, evidence: ExitEvidenceProbe, signInFailure: string | null = null): { outcome: SessionExitOutcome; reason: string } {
  if (evidence.actionDoneInPlan) {
    return { outcome: "accepted_completion", reason: "The Action is recorded done in the checked-in Plan." };
  }
  if (session.status === "needs_input") {
    return { outcome: "needs_input", reason: "The Session exited asking for operator or agent input." };
  }
  if (session.status === "failed") {
    return { outcome: "failed_execution", reason: "The Session was already marked failed." };
  }
  if (!evidence.worktreeExists) {
    return evidence.runId
      ? { outcome: "failed_execution", reason: "The Session's worktree is gone and no candidate can be resumed." }
      : { outcome: "missing_evidence", reason: "The Session's worktree is gone and no Session-bound Run evidence was recorded." };
  }
  if (evidence.candidateHasChanges) {
    return { outcome: "incomplete_resumable", reason: "The Session exited with an unfinished candidate that can be resumed." };
  }
  if (signInFailure && session.exit_status !== null && session.exit_status !== 0) {
    return {
      outcome: "failed_execution",
      reason: `${PROVIDER_SIGN_IN_FAILURE_PREFIX}: Claude Code reported "${signInFailure}" (exit status ${session.exit_status}) before doing any work. ${CLAUDE_CODE_SIGN_IN_REMEDY}`
    };
  }
  if (session.exit_status !== null && session.exit_status !== 0) {
    return { outcome: "failed_execution", reason: `The Session exited with a nonzero status (${session.exit_status}).` };
  }
  if (!evidence.runId) {
    return { outcome: "missing_evidence", reason: "A zero exit status alone is not evidence of completed work; no Session-bound Run evidence was recorded." };
  }
  return { outcome: "successful_exit", reason: "The Session exited cleanly with recorded Run evidence, awaiting acceptance." };
}


/**
 * The Action brief's completion protocol tells a Session to finish by settling
 * its own `complete` Agent Ask from inside its candidate worktree, which
 * commits the completion and pointer advance onto the candidate branch. The
 * base checkout's Plan cannot show that until the branch is integrated, so
 * without this the exit reads as `incomplete_resumable`, integration waits on
 * a completion that already happened, and the worker relaunches the finished
 * Action forever.
 *
 * Returns the settlement id only when all of this holds: the candidate is
 * clean, its own Plan records the Action done, and an accepted, applied
 * `complete` settlement for exactly this Project and Action exists whose
 * `candidate_revision` is an ancestor of (or equal to) the candidate's HEAD.
 * A hand-edited `status: done` has no settlement row, so it never passes.
 */
export function findCandidateSettledCompletion(
  db: Database.Database,
  session: AgentSession,
  candidateRevision: string | null
): { id: string; documentsCommit: string; evidenceRevision: string } | null {
  if (!existsSync(session.worktree_path) || !candidateRevision) return null;
  const worktree = session.worktree_path;
  try {
    if (git(worktree, ["status", "--porcelain"]).trim().length > 0) return null;
  } catch {
    return null;
  }
  const plan = discoverDocs(worktree).docs.find(
    (doc): doc is PlanDoc => doc.type === "plan" && doc.project === session.project_slug && doc.slug === session.plan_slug
  );
  if (plan?.actions.find((candidate) => candidate.id === session.action_id)?.status !== "done") return null;

  const hasTables = db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('agent_ask_settlements', 'agent_ask_proposals')").get() as { count: number };
  if (hasTables.count !== 2) return null;
  const rows = db.prepare(`SELECT s.id, s.receipt_json, p.proposal_json FROM agent_ask_settlements s
    JOIN agent_ask_proposals p ON p.id = s.proposal_id
    WHERE s.project_slug = ? AND s.disposition = 'accepted' AND p.intent_kind = 'complete'
    ORDER BY s.created_at DESC`).all(session.project_slug) as Array<{ id: string; receipt_json: string; proposal_json: string }>;
  const targets = new Set([`action/${session.action_id}`, `plan/${session.plan_slug}#${session.action_id}`]);
  for (const row of rows) {
    try {
      const receipt = JSON.parse(row.receipt_json) as AgentAskSettlementReceipt;
      const normalized = (JSON.parse(row.proposal_json) as { normalized?: { targetRef?: string | null; candidateRevision?: string | null } }).normalized;
      if (!receipt.applied || receipt.recovery?.documentsCommitted === false || !receipt.documentsCommit) continue;
      if (!normalized?.targetRef || !targets.has(normalized.targetRef) || !normalized.candidateRevision) continue;
      git(worktree, ["merge-base", "--is-ancestor", normalized.candidateRevision, candidateRevision]);
      // The settlement's own commit must be on this candidate: a settlement
      // recorded on another branch never vouches for this one.
      git(worktree, ["merge-base", "--is-ancestor", receipt.documentsCommit, candidateRevision]);
      // The evidence judged the work at `candidate_revision`. Anything the
      // candidate carries after it may only be the settlement's own managed
      // records -- never a change to the work that was accepted.
      const changedSince = git(worktree, ["diff", "--name-only", normalized.candidateRevision, candidateRevision])
        .split("\n").map((line) => line.trim()).filter(Boolean);
      if (changedSince.some((file) => !isSettlementRecordPath(file))) continue;
      return { id: row.id, documentsCommit: receipt.documentsCommit, evidenceRevision: normalized.candidateRevision };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Issue #1625: the governed records a genuine settlement commit wrote, which a
 * reviewer's "touches only <paths>" scope judgement must not count. Only the
 * files the settlement commit itself touched qualify, only when it sits on the
 * evidence revision (or on it plus governed records alone), and never a file
 * changed again after it. Anything unverifiable excuses nothing.
 */
export function settlementCommitRecordFiles(
  worktree: string,
  settlement: { documentsCommit: string; evidenceRevision: string },
  head: string
): string[] {
  const lines = (output: string) => output.split("\n").map((line) => line.trim()).filter(Boolean);
  try {
    const parent = git(worktree, ["rev-parse", `${settlement.documentsCommit}^`]).trim();
    const between = lines(git(worktree, ["diff", "--name-only", settlement.evidenceRevision, parent]));
    if (between.some((file) => !isSettlementRecordPath(file))) return [];
    // A record hand-edited between the evidence and the settlement stays judged, even though the settlement rewrote it.
    const after = new Set([...between, ...lines(git(worktree, ["diff", "--name-only", settlement.documentsCommit, head]))]);
    return settlementRecordPaths(lines(git(worktree, ["-c", "core.quotepath=false", "diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", settlement.documentsCommit])))
      .filter((file) => !after.has(file));
  } catch {
    return [];
  }
}

/** The records of this Session's accepted settlement on `head` for the reviewer, or none when no settlement verifies. */
export function settlementRecordFilesForReview(db: Database.Database, session: AgentSession, head: string): string[] {
  const settlement = findCandidateSettledCompletion(db, session, head);
  return settlement ? settlementCommitRecordFiles(session.worktree_path, settlement, head) : [];
}

/** Host Session identity, never candidate-authored completion prose. */
export function completionEvidenceBinding(session: AgentSession): CompletionEvidenceBinding {
  return { sessionId: session.id, packetSha256: session.packet_sha256, actionId: session.action_id, base: session.base_revision,
    repository: session.repository_path, worktree: session.worktree_path };
}

/** Read only: no validation, workspace migrations, retry, or settlement occurs here. */
export function completionEvidenceForReview(db: Database.Database, workspace: string, session: AgentSession, head: string): CompletionEvidenceView {
  let reference: CompletionEvidenceReference | undefined;
  try {
    const exit = getSessionExitReceipt(db, session.id);
    reference = exit?.evidence_json ? JSON.parse(exit.evidence_json).completionValidation : undefined;
    const tree = (revision: string) => git(session.worktree_path, ["rev-parse", "--verify", `${revision}^{tree}`]).trim();
    const trees = [tree(head)];
    const settlement = findCandidateSettledCompletion(db, session, head);
    if (settlement && settlement.documentsCommit === head) {
      const parent = git(session.worktree_path, ["rev-parse", `${head}^`]).trim();
      const files = git(session.worktree_path, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", head]).trim().split("\n").filter(Boolean);
      const patch = git(session.worktree_path, ["format-patch", "--stdout", "--no-signature", `${parent}..${head}`]);
      // A Plan-completing settlement is a verified shape only against its parent's Plan; read from the local object, unreadable leaves it refused.
      const parentDocuments: Record<string, string> = {};
      for (const file of files.filter((candidate) => candidate === "PROJECT.md" || /^docs\/plans\/[^/]+\.md$/.test(candidate))) {
        try { parentDocuments[file] = git(session.worktree_path, ["show", `${parent}:${file}`]); } catch { /* left out */ }
      }
      const classified = classifyPatchApplicability(patch, { declaredFiles: files, declaredCommits: [head], parentDocuments: { [head]: parentDocuments } });
      // Exactly one canonical settlement, changing only supported governed records.
      // An ancestor or a governance-shaped filename alone never extends the proof.
      if (classified.inert && classified.files.length > 0 && classified.files.every(file => file.class === "governed-record")) trees.push(tree(parent));
    }
    return readCompletionEvidence(workspace, reference, completionEvidenceBinding(session), trees);
  } catch { return { status: "unavailable", reason: "completion evidence or exact candidate/settlement binding could not be verified" }; }
}

/** The commit a settlement commit sits on (the Session's preserved candidate), or null when it cannot be read. */
export function settlementPreservedCommit(worktree: string, documentsCommit: string): string | null {
  try {
    return git(worktree, ["rev-parse", `${documentsCommit}^`]).trim() || null;
  } catch {
    return null;
  }
}

/** The preserved commit and settled head when `head` carries a verified settlement whose records the reviewer excuses; else undefined. */
export function settledCandidateForReview(db: Database.Database, session: AgentSession, head: string): { preservedCommit: string; head: string } | undefined {
  const settlement = findCandidateSettledCompletion(db, session, head);
  if (!settlement || settlementCommitRecordFiles(session.worktree_path, settlement, head).length === 0) return undefined;
  const preservedCommit = settlementPreservedCommit(session.worktree_path, settlement.documentsCommit);
  return preservedCommit ? { preservedCommit, head } : undefined;
}

/** A completed worker Session whose exact settled candidate still exists. */
export function findAcceptedTerminalCompletion(
  db: Database.Database,
  session: AgentSession
): { exitId: string; candidateHead: string; settlementId: string } | null {
  const current = getSession(db, session.id);
  if (!current || current.status !== "completed" || current.worktree_path !== session.worktree_path
    || current.branch !== session.branch || current.packet_sha256 !== session.packet_sha256) return null;
  const exit = db.prepare(`SELECT id, candidate_revision FROM session_exit_receipts
    WHERE session_id = ? AND request_id = ? AND outcome = 'accepted_completion'`)
    .get(session.id, `worker-tick-reconcile-${session.id}`) as { id: string; candidate_revision: string | null } | undefined;
  if (!exit?.candidate_revision) return null;
  let candidateHead: string;
  try {
    candidateHead = git(session.worktree_path, ["rev-parse", "HEAD"]).trim();
    git(session.worktree_path, ["merge-base", "--is-ancestor", exit.candidate_revision, candidateHead]);
    if (git(session.worktree_path, ["symbolic-ref", "--short", "HEAD"]).trim() !== session.branch) return null;
  } catch { return null; }
  const settlement = findCandidateSettledCompletion(db, session, candidateHead);
  if (!settlement || settlement.documentsCommit !== candidateHead) return null;
  return { exitId: exit.id, candidateHead, settlementId: settlement.id };
}

/**
 * Issue #1615: judge a completion the Session settled on its own candidate by the
 * same checks `settleCandidateDraftedCompletion` runs before a host settlement:
 * the base's scope criteria against the candidate's diff (the settlement's own
 * verified records excused) and the declared validation commands. Null when both
 * hold, otherwise the refusal reason. Unreadable criteria refuse, never pass.
 */
function selfSettledCompletionRefusal(
  db: Database.Database,
  session: AgentSession,
  settled: { documentsCommit: string; evidenceRevision: string },
  evidence: ExitEvidenceProbe,
  workspace: string | undefined,
  validationOptions?: CompletionValidationOptions
): string | null {
  const worktree = session.worktree_path;
  const head = evidence.candidateRevision ?? "HEAD";
  const plan = discoverDocs(worktree).docs.find(
    (doc): doc is PlanDoc => doc.type === "plan" && doc.project === session.project_slug && doc.slug === session.plan_slug
  );
  const baseCriteria = plan ? actionCriteriaAtBase(session, plan.relativePath) : null;
  if (baseCriteria === null) {
    return `Scope check refused the completion: the Action's acceptance criteria at the base ${session.base_revision.slice(0, 12)} could not be read.`;
  }
  const scopeRefusal = candidateScopeRefusal(worktree, session.base_revision, head, baseCriteria, settlementCommitRecordFiles(worktree, settled, head));
  if (scopeRefusal) return scopeRefusal;
  const validation = validateCompletionCandidate({
    repository: session.repository_path, worktree, base: session.base_revision, workspace,
    evidenceBinding: completionEvidenceBinding(session),
    commands: decodeStringArray(getProjectMetadata(db, session.project_id)?.validation_commands),
    acceptanceCriteria: baseCriteria
  }, validationOptions);
  return validation.status === "refused" ? validation.reason : null;
}

/** The Session's Action's acceptance criteria as its base revision declares them, or null when they cannot be read there. */
function actionCriteriaAtBase(session: AgentSession, planPath: string): string[] | null {
  try {
    const content = git(session.worktree_path, ["show", `${session.base_revision}:${planPath}`]);
    const doc = parseDoc(planPath, path.join(session.worktree_path, planPath), content).doc;
    if (doc?.type !== "plan") return null;
    return doc.actions.find((candidate) => candidate.id === session.action_id)?.acceptanceCriteria ?? null;
  } catch {
    return null;
  }
}

/** The managed records a `complete` settlement writes and commits. */
const isSettlementRecordPath = isGovernedRecordPath;

/**
 * A Session inside a provider sandbox (Codex `workspace-write`, Claude Code's
 * sandbox) can write only its worktree: it cannot commit (a linked worktree's
 * commits write the main repository's Git common directory) and cannot settle
 * (settlement writes the workspace database). The most it can do is draft its
 * `complete` Ask into `.arcadia/asks/` -- which `agent-ask draft` supports
 * with no workspace -- and exit. Host preservation then commits the candidate,
 * draft included.
 *
 * Settle that draft here, on the host, onto the candidate branch, through the
 * same deterministic settler dispatch already uses for a draft left in the
 * base checkout (`attemptAutoSettlePendingCompletion`): its evidence must
 * cover every criterion verbatim and `met`, its revision must still be in the
 * candidate's history, and settlement refuses a dirty candidate. Returns the
 * settlement id, or null to leave the exit classified as it was.
 */
function completionCapabilityRefusal(session: AgentSession, workspace: string | undefined, capability: ReconcileSessionExitInput["completionCapability"] | undefined, sourceCompletionRequired: boolean, allowDirectWorkspaceWrite = false): string | null {
  // Legacy callers have no source-only contract. A caller that does present
  // one must satisfy every host-derived binding; missing evidence is never a
  // downgrade for a persisted managed launch.
  if ((sourceCompletionRequired && !capability) || (capability && (!workspace || capability.sessionId !== session.id || capability.packetId !== session.packet_id
    || capability.packetSha256 !== session.packet_sha256 || capability.freshHostValidationAtSettlement !== "required"
    || capability.localAskTransport !== "ready"))) {
    return "Host-owned source completion capability is missing, mismatched, or not freshly ready; completion cannot be settled.";
  }
  if (capability?.directWorkspaceWrite === "required" && !allowDirectWorkspaceWrite) {
    return "The host completion contract requires direct workspace writes, but the source-only path records that capability unavailable.";
  }
  return null;
}

function settleCandidateDraftedCompletion(db: Database.Database, session: AgentSession, evidence: ExitEvidenceProbe, workspace: string | undefined, validationOptions?: CompletionValidationOptions, capability?: ReconcileSessionExitInput["completionCapability"], sourceCompletionRequired = false): DraftedCompletionSettlement | null {
  if (!evidence.worktreeExists) return null;
  const capabilityRefusal = completionCapabilityRefusal(session, workspace, capability, sourceCompletionRequired);
  if (capabilityRefusal) return { kind: "refused", reason: capabilityRefusal };
  const worktree = session.worktree_path;
  const plan = discoverDocs(worktree).docs.find(
    (doc): doc is PlanDoc => doc.type === "plan" && doc.project === session.project_slug && doc.slug === session.plan_slug
  );
  const action = plan?.actions.find((candidate) => candidate.id === session.action_id);
  if (!action || action.status === "done" || action.acceptanceCriteria.length === 0) return null;
  // Issue #1599: the Action's declared validation runs against the candidate
  // before its drafted completion settles -- at most once per reconciliation,
  // however many drafts are tried, since every draft judges the same tree.
  // Issue #1608: a scope criterion ("touches only <paths>") is judged first
  // against the candidate's own diff -- deterministic, and cheaper than the tests.
  // The criteria are the base's: a candidate that edits its own Plan copy
  // cannot drop or widen the scope it is judged against.
  const baseCriteria = actionCriteriaAtBase(session, plan!.relativePath);
  const scopeRefusal = baseCriteria === null
    ? `Scope check refused the completion: the Action's acceptance criteria at the base ${session.base_revision.slice(0, 12)} could not be read.`
    : candidateScopeRefusal(worktree, session.base_revision, evidence.candidateRevision ?? "HEAD", baseCriteria);
  let validation: CompletionValidationResult | null = null;
  // Issue #2261: a claim that a test or source file changed is measured from where this Session's own work
  // began: the base, or for a review repair the failed work it started from (the base diff already holds that).
  const repairStart = getSessionRepair(db, session.id)?.start_revision ?? null;
  const validateBeforeSettle = (draft: { evidence: ReadonlyArray<{ note: string | null }> }) => {
    if (scopeRefusal) return { ok: false as const, reason: scopeRefusal };
    const claimRefusal = claimedFileChangeRefusal(worktree, repairStart ?? session.base_revision, evidence.candidateRevision ?? "HEAD", draft.evidence,
      repairStart ? "the repair's start revision" : "the base revision");
    if (claimRefusal) return { ok: false as const, reason: claimRefusal };
    validation ??= validateCompletionCandidate({
      repository: session.repository_path, worktree, base: session.base_revision, workspace,
    evidenceBinding: completionEvidenceBinding(session),
      commands: decodeStringArray(getProjectMetadata(db, session.project_id)?.validation_commands),
      acceptanceCriteria: action.acceptanceCriteria
    }, validationOptions);
    return validation.status === "refused" ? { ok: false as const, reason: validation.reason } : { ok: true as const };
  };
  const actionKey = `${session.project_slug}/${session.action_id}`;
  // A reconciled Session has exited. A stale, unheld index.lock in its candidate would make the settlement's commit
  // fail and escalate; clear it once (host repair) before settling. Every non-provable case keeps the lock, as before.
  let otherLiveLease = true; // fail closed when the lease table cannot be read
  try {
    otherLiveLease = db.prepare("SELECT 1 FROM agent_sessions WHERE worktree_path = ? AND id != ? AND status IN ('prepared', 'running') LIMIT 1")
      .get(session.worktree_path, session.id) !== undefined;
  } catch { /* keep the lock */ }
  const lockHeal = healStaleCandidateIndexLock({ worktreePath: worktree, sessionExited: true, otherLiveLease });
  const result = attemptAutoSettlePendingCompletion(db, {
    repoRoot: worktree,
    projectSlug: session.project_slug,
    activePlanSlug: session.plan_slug,
    action: { id: action.id, acceptanceCriteria: action.acceptanceCriteria },
    // Host preservation has already committed exactly the tree the Session
    // left, draft included, so that commit is what its evidence describes.
    evidencedRevision: evidence.candidateRevision,
    // A review repair Session settles only a completion it drafted itself.
    excludeDraftsAt: repairStart,
    validateBeforeSettle
  });
  if (!result.settled) {
    // The Session drafted a completion that was refused: say why, so the
    // receipt (and the resumed Session's brief) names what to fix.
    if (result.reason === AUTO_SETTLE_NO_DRAFT) return null;
    const refusal = draftedCompletionRefusal(worktree, result.reason, result.askPath, result.detail);
    // Issue #1613: a validation that could not run here is not a candidate defect; relaunching
    // cannot fix it, so it is one operator hold with a named remedy, not a resumable handoff.
    const unavailable = result.reason === AUTO_SETTLE_VALIDATION_REFUSED ? validation as CompletionValidationResult | null : null;
    // A timeout may be load or one hung test: retry once (MAX_VALIDATION_TIMEOUTS) before it holds.
    const timeouts = unavailable?.status === "refused" && unavailable.timedOut
      ? recordPreservationRefusal(db, draftedCompletionTimeoutSubject(actionKey), fingerprintPreservationRefusal("validation-timeout", null), refusal, new Date()).attempts
      : 0;
    // Issue #2519: loopback-only EPERM failures hold with their own remedy. The classification comes from a report the
    // candidate can influence, so it is never a pass and never a reset-and-relaunch: the operator judges the completion from CI.
    if (unavailable?.status === "refused" && unavailable.loopbackDenied) {
      const message = `Pre-acceptance validation held the drafted completion: the named tests reported only loopback networking denials (Issue #2519), so the local run proved nothing about the candidate. ${result.detail ?? refusal}`;
      return { kind: "refused", reason: message, hold: {
        kind: COMPLETION_LOOPBACK_DENIED_ESCALATION, message,
        remedy: `Not a pass. The named tests reported only loopback EPERM denials, and that classification comes from a test report the candidate could influence. Judge the completion from the required CI checks on the pull request head before accepting it; the candidate is preserved at ${worktree} on ${session.branch}.`
      } };
    }
    if (unavailable?.status === "refused" && unavailable.hostFault && (!unavailable.timedOut || timeouts >= MAX_VALIDATION_TIMEOUTS)) {
      const message = `Pre-acceptance validation could not run on this host, so the drafted completion was neither accepted nor refused on its merits: ${result.detail ?? refusal}`;
      return { kind: "refused", reason: message, hold: {
        kind: COMPLETION_VALIDATION_UNAVAILABLE_ESCALATION, message,
        remedy: `This is a host fault, not a candidate defect. Fix the host condition the message names (a runner or dependencies missing in the checkout, an unsupported host, or a validation that needs a longer bound), then clear this hold with \`arcadia production reset-repair-budget\` for ${actionKey} so the Action relaunches; the candidate is preserved at ${worktree} on ${session.branch}.`
      } };
    }
    // The same refusal repeating across relaunches of one Action is a stuck loop, not progress. Its draft's
    // file name and the candidate revision are not new evidence: a relaunch that redrafts under a new request
    // id gets a new preserve commit every time, and once fingerprinting both let 26 relaunches of one
    // unchanged refusal through (2026-11-07). Only the refusal itself, at most this many times running, counts.
    const fingerprint = fingerprintPreservationRefusal(draftedCompletionRefusal(worktree, result.reason, undefined, result.detail), null);
    const { attempts } = recordPreservationRefusal(db, draftedCompletionRefusalSubject(actionKey), fingerprint, refusal, new Date());
    if (attempts >= MAX_IDENTICAL_PRESERVATION_REFUSALS) {
      const message = `${refusal} It was refused the same way ${attempts} times in a row, so it is not offered for automatic resumption.`;
      return { kind: "refused", reason: message, hold: {
        kind: COMPLETION_REFUSED_REPEATEDLY_ESCALATION, message,
        remedy: `Inspect the candidate at ${worktree} on ${session.branch}: repair what the refusal names (or the Action's criteria if they cannot be met), then clear this hold with \`arcadia production reset-repair-budget\` for ${actionKey}.`
      } };
    }
    return { kind: "refused", reason: refusal };
  }
  clearPreservationRefusal(db, draftedCompletionRefusalSubject(actionKey));
  clearPreservationRefusal(db, draftedCompletionTimeoutSubject(actionKey));
  const settlementId = result.receiptId ?? "unknown";
  // Issue #1518: a settlement can be recorded while its commit is not on the
  // candidate (its Git commit failed, leaving the settled documents in the
  // working tree). Accept only a candidate whose HEAD is this settlement's own
  // commit, proven the same way every later terminal guard proves it.
  let head: string | null;
  try { head = git(worktree, ["rev-parse", "HEAD"]).trim(); } catch { head = null; }
  const carried = head ? findCandidateSettledCompletion(db, session, head) : null;
  if (carried && carried.id === settlementId && carried.documentsCommit === head) {
    return { kind: "settled", settlementId, ...(lockHeal?.status === "cleared" ? { receiptNote: indexLockHealReceipt(lockHeal, settlementId) } : {}) };
  }
  const receipt = readSettlementReceipt(db, settlementId);
  const why = receipt?.recovery?.documentsCommitted === false
    ? `its documents were written but not committed (${receipt.recovery.reason})`
    : !receipt?.documentsCommit
      ? "it recorded no settlement commit"
      : `the candidate's HEAD ${head ?? "(unreadable)"} is not its settlement commit ${receipt.documentsCommit} on a clean tree`;
  return {
    kind: "not_in_candidate",
    settlementId,
    reason: `${COMPLETION_SETTLEMENT_NOT_IN_CANDIDATE_PREFIX}: the Session's drafted complete Ask was settled (settlement ${settlementId}), but ${why}, so the candidate does not carry its completion.`
  };
}

function readSettlementReceipt(db: Database.Database, id: string): AgentAskSettlementReceipt | null {
  try {
    const row = db.prepare("SELECT receipt_json FROM agent_ask_settlements WHERE id = ?").get(id) as { receipt_json: string } | undefined;
    return row ? JSON.parse(row.receipt_json) as AgentAskSettlementReceipt : null;
  } catch {
    return null;
  }
}

/**
 * The reason prefix of an exit whose drafted completion was settled but whose
 * candidate does not carry the settlement commit (Issue #1518). It is never
 * `accepted_completion`; the tick escalates it as
 * `completion_settlement_not_in_candidate`.
 */
export const COMPLETION_SETTLEMENT_NOT_IN_CANDIDATE_PREFIX = "Completion settlement not in candidate";

type DraftedCompletionSettlement =
  | { kind: "settled"; settlementId: string; /** Names the stale index lock the host cleared to unblock this settlement. */ receiptNote?: string }
  | { kind: "not_in_candidate"; settlementId: string; reason: string }
  | { kind: "refused"; reason: string; hold?: CompletionHold };

/** An operator hold on an Action whose drafted completion keeps being refused (Issue #1613); the tick escalates it by `kind`. */
export interface CompletionHold { kind: string; message: string; remedy: string }
export const COMPLETION_VALIDATION_UNAVAILABLE_ESCALATION = "completion_validation_unavailable";
export const COMPLETION_REFUSED_REPEATEDLY_ESCALATION = "completion_refused_repeatedly";
/** Issue #2519: loopback-only EPERM failures. A hold, never a pass; its remedy is judged from CI, not a budget reset. */
export const COMPLETION_LOOPBACK_DENIED_ESCALATION = "completion_loopback_denied";
/** The identical-refusal count's subject for an Action; cleared when its completion settles or an operator resets the budget. */
export const MAX_VALIDATION_TIMEOUTS = 2;
export const draftedCompletionTimeoutSubject = (actionKey: string) => `drafted-completion-timeout:${actionKey}`;
export const draftedCompletionRefusalSubject = (actionKey: string) => `drafted-completion:${actionKey}`;

/**
 * One sentence naming why the Session's own drafted complete Ask was not
 * settled. Fixed text only: it reaches the resumed Session's brief, so neither
 * a raw error message nor an agent-chosen file name is echoed beyond a plain
 * `.arcadia/asks/<safe name>.yaml` path.
 */
function draftedCompletionRefusal(worktree: string, code: string, askPath: string | undefined, detail?: string): string {
  const relative = askPath ? path.relative(worktree, askPath).split(path.sep).join("/") : "";
  const where = /^\.arcadia\/asks\/[A-Za-z0-9._-]{1,120}\.ya?ml$/.test(relative) ? ` (${relative})` : "";
  const why = code === AUTO_SETTLE_EVIDENCE_INCOMPLETE
    ? "its evidence does not verbatim-cover every declared acceptance criterion: each evidence `criterion` must be one declared criterion's exact text, every criterion needs an entry, and every entry must be `met`"
    : code === AUTO_SETTLE_STALE_REVISION
      ? "its candidate_revision is not an ancestor of the candidate's HEAD"
      : code === AUTO_SETTLE_REVISION_CHANGED
        ? "commits after its candidate_revision changed more than governance records, so its evidence no longer describes HEAD"
        : code === AUTO_SETTLE_VALIDATION_REFUSED && detail
          // Bounded and neutralized by the validation itself (completionValidation.ts).
          ? `the Action's declared validation did not pass on the candidate. ${detail.replace(/\.$/, "")}`
          : "its preview or settlement was refused; the worker log records the exact error";
  return `The Session's drafted complete Ask${where} was not settled: ${why}.`;
}

function terminalStatusFor(outcome: SessionExitOutcome): AgentSession["status"] {
  switch (outcome) {
    case "accepted_completion":
    case "successful_exit":
      return "completed";
    case "missing_evidence":
    case "failed_execution":
      return "failed";
    case "needs_input":
    case "incomplete_resumable":
      return "needs_input";
  }
}

function resolveNextMove(db: Database.Database, repoRoot: string, session: AgentSession, outcome: SessionExitOutcome): NextMoveSummary {
  const dispatch: DispatchResolution = resolveDispatch(repoRoot, session.project_slug);
  const policy = readProductionPolicySafely(db);
  const active = policy.status === "ok" && policy.policy.desiredState === "active";
  const admitted = outcome === "accepted_completion" && active;

  if (dispatch.operatorQuestion) {
    return {
      kind: "operator_question", projectSlug: session.project_slug, actionId: dispatch.context?.action.id ?? null,
      description: dispatch.operatorQuestion, link: `arcadia advance --project ${session.project_slug}`, admitted: false
    };
  }
  if (dispatch.blockers.length > 0) {
    return {
      kind: "blocker", projectSlug: session.project_slug, actionId: dispatch.context?.action.id ?? null,
      description: dispatch.blockers[0].message, link: `arcadia advance --project ${session.project_slug}`, admitted: false
    };
  }
  if (!dispatch.context) {
    return { kind: "unknown", projectSlug: session.project_slug, actionId: null, description: "No governed next Action resolved.", link: null, admitted: false };
  }
  if (dispatch.context.action.status === "done" && outcome !== "accepted_completion") {
    return {
      kind: "plan_complete", projectSlug: session.project_slug, actionId: dispatch.context.action.id,
      description: "The pointed Action is already done; the Plan or pointer needs to advance.",
      link: `arcadia advance --project ${session.project_slug}`, admitted: false
    };
  }
  return {
    kind: "next_action", projectSlug: session.project_slug, actionId: dispatch.context.action.id,
    description: dispatch.context.action.nextAction ?? dispatch.context.action.title,
    link: `arcadia advance --project ${session.project_slug}`, admitted
  };
}

export interface ReconcileSessionExitInput {
  db: Database.Database;
  sessionId: string;
  requestId: string;
  repoRoot: string;
  /**
   * Set when a caller has already decided this Session's candidate must not
   * be offered to a future `prepareSession` call for automatic resumption --
   * e.g. an identical-preservation-refusal budget was exhausted, so resuming
   * would only reproduce the same failure. The outcome this reconciliation
   * writes is unaffected (still `incomplete_resumable` when the evidence says
   * so: the candidate's work is genuinely incomplete); only `lease_handoff`
   * is forced to 0, and `getResumableLeaseHandoff` only ever returns a
   * receipt with `lease_handoff = 1`. Has no effect on an outcome other than
   * `incomplete_resumable`, which was never resumable to begin with.
   */
  suppressLeaseHandoff?: { reason: string };
  /** Test seam: the Session proposal root; production callers omit it. */
  proposalRoot?: string;
  /** The workspace, so the Session's provider log can be read to name a provider sign-in failure. */
  workspace?: string;
  /** Host-owned completion capability bound at launch; never supplied by the Session/model. */
  completionCapability?: SourceCompletionCapability;
  /** A trusted headless Codex/Claude launch requires its host capability even when its record is absent. */
  sourceCompletionRequired?: boolean;
  /** Bounds and dependency root for the pre-acceptance validation of a drafted completion (Issue #1599); defaults apply when omitted. */
  completionValidation?: CompletionValidationOptions;
  /** Extra receipt accounting, committed atomically with terminal state and the receipt.
   * Called once for a new receipt inside its SQLite transaction; never on replay. */
  onReceiptWrite?: (receipt: SessionExitReceipt) => void;
}

export interface ReconcileSessionExitResult {
  receipt: SessionExitReceipt;
  nextMove: NextMoveSummary;
  created: boolean;
}

/**
 * Reconcile one Session's exit into a durable receipt and the resulting
 * canonical next move. Idempotent by `sessionId`: a Session already
 * reconciled returns its existing receipt unchanged, whatever `requestId`
 * is passed, so retry/reconcile/reload never duplicates a transition.
 */
export function reconcileSessionExit(input: ReconcileSessionExitInput): ReconcileSessionExitResult {
  const { db } = input;
  ensureSessionExitReceiptsTable(db);
  const session = getSession(db, input.sessionId);
  if (!session) throw validationError("The Session to reconcile was not found.", { sessionId: input.sessionId });

  // Issue #1988: record the Session's proposal drafts (kept beside its worktree, outside the
  // candidate) before the worktree can be retired. Idempotent and best effort; it settles nothing.
  try { recordSessionProposals(db, session, input.proposalRoot); }
  catch (error) { process.stderr.write(`Session proposal recording failed for ${session.id}: ${error instanceof Error ? error.message : String(error)}\n`); }

  const existing = getSessionExitReceipt(db, session.id);
  if (existing) {
    const nextMove = resolveNextMove(db, path.resolve(input.repoRoot), session, existing.outcome);
    return { receipt: existing, nextMove, created: false };
  }

  const byRequest = db.prepare("SELECT * FROM session_exit_receipts WHERE request_id = ?").get(input.requestId) as
    | SessionExitReceipt | undefined;
  if (byRequest) {
    const nextMove = resolveNextMove(db, path.resolve(input.repoRoot), session, byRequest.outcome);
    return { receipt: byRequest, nextMove, created: false };
  }

  const repoRoot = path.resolve(input.repoRoot);
  const evidence = probeExitEvidence(session, repoRoot);
  const signInFailure = detectProviderSignInFailure(session, input.workspace);
  let { outcome, reason } = classifyExitOutcome(session, evidence, signInFailure);
  // A Plan already marked done is historic evidence for legacy Sessions only.
  // Persisted managed modes must still prove the fresh host contract before a
  // public reconciliation can turn that state into an accepted exit.
  if (outcome === "accepted_completion" && session.completion_capability_mode !== "legacy") {
    outcome = "incomplete_resumable";
    reason = "The Action is recorded done in the checked-in Plan, pending fresh host-owned completion capability verification.";
  }
  // Proven completion settles onto the Session's own candidate worktree,
  // so once it succeeds the fresh Plan and
  // Project documents live there -- not necessarily at whatever `--repo` this
  // reconciliation was called against -- until that candidate is pushed and
  // merged. Resolve the next move against the worktree in that one case; every
  // other outcome keeps reading `repoRoot` exactly as before.
  let nextMoveRepoRoot = repoRoot;
  let settlementNotInCandidate: { settlementId: string; reason: string; cause?: "self_settled_refused" } | null = null;
  let completionHold: CompletionHold | null = null;
  let completionEvidence: CompletionEvidenceReference | undefined;
  const validationOptions: CompletionValidationOptions = { ...input.completionValidation, onEvidence: reference => { completionEvidence = reference; input.completionValidation?.onEvidence?.(reference); } };
  if (outcome === "successful_exit" || outcome === "incomplete_resumable") {
    const settled = findCandidateSettledCompletion(db, session, evidence.candidateRevision);
    // Issue #1615: a completion the Session settled itself faces the same scope and named-test checks a host-settled draft does.
    // Persisted managed launch mode is authoritative at the one canonical
    // settlement boundary. A public CLI caller can omit, falsify, or spoof its
    // optional transport fields, but cannot downgrade source_only/direct_required.
    const durableCapability = input.workspace
      ? completionCapabilityForSessionReconciliation(input.workspace, session)
      : { completionCapability: undefined, sourceCompletionRequired: session.completion_capability_mode !== "legacy" };
    const sourceCompletionRequired = durableCapability.sourceCompletionRequired || Boolean(input.sourceCompletionRequired);
    const suppliedCapability = input.completionCapability;
    const canonicalCapability = durableCapability.completionCapability;
    const suppliedConflicts = Boolean(suppliedCapability && canonicalCapability && (
      suppliedCapability.sessionId !== canonicalCapability.sessionId
      || suppliedCapability.packetId !== canonicalCapability.packetId
      || suppliedCapability.packetSha256 !== canonicalCapability.packetSha256
      || suppliedCapability.probeContractDigest !== canonicalCapability.probeContractDigest
      || suppliedCapability.directWorkspaceWrite !== canonicalCapability.directWorkspaceWrite
      || suppliedCapability.localAskTransport !== canonicalCapability.localAskTransport
      || suppliedCapability.freshHostValidationAtSettlement !== canonicalCapability.freshHostValidationAtSettlement
    ));
    // Legacy callers retain their historical optional contract. For persisted
    // managed rows the fresh canonical evidence is required, and a supplied
    // mismatch only tightens the result into a refusal.
    const completionCapability = durableCapability.sourceCompletionRequired
      ? (suppliedConflicts ? undefined : canonicalCapability)
      : suppliedCapability;
    const settledRefusal = settled
      ? completionCapabilityRefusal(session, input.workspace, completionCapability, sourceCompletionRequired, true)
        ?? selfSettledCompletionRefusal(db, session, settled, evidence, input.workspace, validationOptions)
      : null;
    const drafted = settled ? null : settleCandidateDraftedCompletion(db, session, evidence, input.workspace, validationOptions, completionCapability, sourceCompletionRequired);
    const attempt = settledRefusal
      ? { completed: false, reason: settledRefusal }
      : settled
      ? { completed: true, reason: `The Session settled its own governed completion on its candidate (settlement ${settled.id}).` }
      : drafted?.kind === "settled"
        ? { completed: true, reason: `Settled the Session's drafted complete Ask on its candidate (settlement ${drafted.settlementId}).${drafted.receiptNote ? ` ${drafted.receiptNote}` : ""}` }
        : drafted?.kind === "not_in_candidate" || drafted?.kind === "refused"
          ? { completed: false, reason: drafted.reason }
          : { completed: false, reason: "Completion requires a canonical settlement or a drafted complete Ask with criterion-level evidence; a Run alone does not prove acceptance." };
    if (attempt.completed) {
      outcome = "accepted_completion";
      reason = attempt.reason;
      nextMoveRepoRoot = session.worktree_path;
    } else if (drafted?.kind === "not_in_candidate") {
      // Never accepted, and never offered for resumption: the proposal is
      // already settled, so a continuation could only refuse. The tick
      // escalates it by name.
      settlementNotInCandidate = { settlementId: drafted.settlementId, reason: drafted.reason };
      reason = drafted.reason;
    } else if (settled && settledRefusal) {
      // Issue #1615: the completion is already settled and the Plan says done, so
      // any repair would only break the settlement's evidence and a relaunch
      // could never be accepted. Escalate once; the operator decides.
      const refused = `The Session already settled its own completion (settlement ${settled.id}) but it fails the host's checks: ${settledRefusal} Not resumable; the operator decides.`;
      settlementNotInCandidate = { settlementId: settled.id, reason: refused, cause: "self_settled_refused" };
      reason = refused;
    } else {
      if (drafted?.kind === "refused" && drafted.hold) completionHold = drafted.hold;
      reason = `${reason} ${attempt.reason}`;
    }
  }
  // Arcadia itself ended this Session (time limit or a persistent blocking pane
  // signal; see `src/production/sessionLifetime.ts`): the receipt says why.
  if (session.stop_reason && outcome !== "accepted_completion") {
    reason = `Stopped by Arcadia: ${session.stop_reason} ${reason}`;
  }
  // The one definition of a sign-in-classified exit: the structured
  // `providerFailure` below, the tick's launch hold and the attempt's settlement
  // all key on it, so none re-derives it differently.
  const providerSignInExit = Boolean(signInFailure) && reason.startsWith(PROVIDER_SIGN_IN_FAILURE_PREFIX);
  const nextMove = resolveNextMove(db, nextMoveRepoRoot, session, outcome);
  const now = new Date().toISOString();
  const suppressHandoff = outcome === "incomplete_resumable" && !settlementNotInCandidate && !completionHold && input.suppressLeaseHandoff;
  const row: SessionExitReceipt = {
    id: createId("sessionExitReceipt"),
    session_id: session.id,
    request_id: input.requestId,
    outcome,
    reason: suppressHandoff ? `${reason} ${input.suppressLeaseHandoff!.reason}` : reason,
    run_id: evidence.runId,
    artifact_id: evidence.artifactId,
    decision_id: evidence.decisionId,
    candidate_revision: evidence.candidateRevision,
    evidence_json: JSON.stringify({
      ...evidence,
      ...(completionEvidence ? { completionValidation: completionEvidence } : {}),
      ...(session.stop_reason ? { stopReason: session.stop_reason } : {}),
      ...(settlementNotInCandidate ? { completionSettlementNotInCandidate: settlementNotInCandidate } : {}),
      ...(completionHold ? { completionHold } : {}),
      ...(providerSignInExit ? { providerFailure: { kind: "sign_in", provider: session.provider, message: signInFailure } } : {})
    }),
    next_action_json: JSON.stringify(nextMove),
    lease_handoff: outcome === "incomplete_resumable" && !suppressHandoff && !settlementNotInCandidate && !completionHold ? 1 : 0,
    superseded_by_session_id: null,
    is_simulated: session.is_simulated ? 1 : 0,
    created_at: now,
    updated_at: now
  };

  const terminal = terminalStatusFor(outcome);
  const write = db.transaction(() => {
    // Only a Session still holding its repository lease (prepared/running)
    // needs a terminal transition here; an already-terminal Session (e.g.
    // reconciled through the ordinary failed/completed paths) just gets its
    // thin receipt recorded.
    if (session.status === "prepared" || session.status === "running") {
      db.prepare("UPDATE agent_sessions SET status = ?, ended_at = COALESCE(ended_at, ?), updated_at = ? WHERE id = ?")
        .run(terminal, now, now, session.id);
      // Give the standing-policy admission slot back the moment this Session
      // reaches a terminal outcome, in the same transaction as the status
      // transition -- otherwise a committed admission with nothing left to run
      // stays "committed" until its host process is restarted, permanently
      // occupying a concurrency slot (Issue #610).
      if (session.admission_request_id) {
        releaseAdmission(db, session.admission_request_id, new Date(now));
      }
    }
    // A Session that ended without leaving anything to resume must give its
    // Action claim back too. Otherwise the claim outlives it for its full TTL,
    // every relaunch of the same Action is refused as "already claimed by a
    // live worktree", and two refusals exhaust the repair budget -- one
    // provider hiccup at start-up stops the Action. Only the claim columns
    // are cleared: the worktree reservation row still protects the (clean)
    // worktree from `tidy`, exactly as `releaseActionClaim` does.
    if ((outcome === "missing_evidence" || outcome === "failed_execution") && !evidence.candidateHasChanges && hasWorktreeReservationTable(db)) {
      db.prepare(`UPDATE agent_worktree_reservations
        SET project = NULL, action_id = NULL, claim_generation = NULL
        WHERE repository_path = ? AND worktree_path = ? AND project = ? AND action_id = ?`)
        .run(canonicalPath(session.repository_path), canonicalPath(session.worktree_path), session.project_slug, session.action_id);
    }
    db.prepare(`INSERT INTO session_exit_receipts
      (id, session_id, request_id, outcome, reason, run_id, artifact_id, decision_id, candidate_revision, evidence_json, next_action_json, lease_handoff, superseded_by_session_id, is_simulated, created_at, updated_at)
      VALUES (@id, @session_id, @request_id, @outcome, @reason, @run_id, @artifact_id, @decision_id, @candidate_revision, @evidence_json, @next_action_json, @lease_handoff, @superseded_by_session_id, @is_simulated, @created_at, @updated_at)`
    ).run(row);
    // The development attempt's terminal state commits with this receipt or
    // not at all, so a restart either replays both or neither; a resumable
    // exit leaves the attempt live for the next launch to resume, and so does
    // a provider sign-in failure, which did no work and spends no ordinal.
    if (hasRoleAttemptTable(db)) {
      settleDevelopmentAttemptForExit(db, { session, outcome, exitReceiptId: row.id, now: new Date(now), providerSignInFailure: providerSignInExit });
    }
    input.onReceiptWrite?.(row);
  });
  write();

  return { receipt: row, nextMove, created: true };
}

const supplementTitle = (session: AgentSession) => `Completion validation supplement: ${session.id}`;
/** Exact Session scope, never newest Artifact selection. A registered supplement is
 * a hold on legacy execution until its explicit ID/hash has been verified. */
export function completionSupplementArtifacts(db: Database.Database, session: AgentSession): string[] {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'artifacts'").get()) return [];
  return (db.prepare("SELECT id FROM artifacts WHERE artifact_type = ? AND title = ? AND project_id = ? AND work_item_id = ?")
    .all(COMPLETION_SUPPLEMENT_ARTIFACT, supplementTitle(session), session.project_id, session.work_item_id) as { id: string }[]).map(row => row.id);
}
export function completionSupplementState(db: Database.Database, workspace: string, session: AgentSession): {
  binding: CompletionSupplementBinding; snapshot: string; commands: string[]; criteria: string[]; namedTests: string[];
} {
  if (path.resolve(db.name) !== getWorkspacePaths(workspace).databaseFile) throw new Error("Supplement workspace does not own this database.");
  const plan = discoverDocs(session.repository_path).docs.find((doc): doc is PlanDoc => doc.type === "plan" && doc.project === session.project_slug && doc.slug === session.plan_slug);
  const action = plan?.actions.find(entry => entry.id === session.action_id);
  if (!plan || !action) throw new Error("Supplement Action input is unavailable.");
  const requirement = requirementIdentity({ projectSlug: session.project_slug, planSlug: session.plan_slug, action });
  const criteria = actionCriteriaAtBase(session, plan.relativePath);
  if (!criteria || !namedTestFiles(criteria).length) throw new Error("Supplement requires the original named-test criteria.");
  const metadataCommands = decodeStringArray(getProjectMetadata(db, session.project_id)?.validation_commands);
  const commands = [...new Set([...metadataCommands, ...hostRequiredChecks(criteria, session.worktree_path, session.base_revision)])];
  const row = db.prepare("SELECT receipt_json FROM candidate_preservation_receipts WHERE request_id = ?")
    .get(`worker-tick-preserve-${session.id}`) as { receipt_json: string } | undefined;
  if (!row) throw new Error("Supplement requires the original worker preservation receipt.");
  const preserved = JSON.parse(row.receipt_json) as { id?: string; commitSha?: string; actionId?: string; packetSha256?: string; validationEvidenceRef?: string; candidateFingerprint?: string };
  const exit = getSessionExitReceipt(db, session.id);
  if (!preserved.id || !preserved.commitSha || preserved.actionId !== session.action_id || preserved.packetSha256 !== session.packet_sha256 ||
      !preserved.validationEvidenceRef || !preserved.candidateFingerprint || exit?.outcome !== "accepted_completion" || exit.superseded_by_session_id ||
      !["completed", "failed", "needs_input"].includes(session.status) || packetSha256(path.resolve(workspace, session.packet_path)) !== session.packet_sha256) {
    throw new Error("Supplement requires unchanged terminal Session/packet/preservation/exit evidence.");
  }
  const head = git(session.worktree_path, ["rev-parse", "HEAD"]).trim();
  const branch = git(session.repository_path, ["rev-parse", `refs/heads/${session.branch}`]).trim();
  const status = git(session.worktree_path, ["status", "--porcelain", "--untracked-files=all"]);
  if (status.trim() || branch !== head) throw new Error("Supplement candidate must be clean and exactly at its branch head.");
  const developer = effectiveDevelopmentAttempt(db, requirement.requirementId, requirement.inputRevision);
  if (developer?.status !== "passed" || developer.target_head !== head) throw new Error("Supplement candidate differs from its passed development head.");
  git(session.worktree_path, ["merge-base", "--is-ancestor", preserved.commitSha, head]);
  const live = db.prepare("SELECT id FROM agent_sessions WHERE worktree_path = ? AND status IN ('prepared', 'running') LIMIT 1").get(session.worktree_path);
  if (live) throw new Error("A live Session still owns the supplement candidate.");
  const tree = git(session.worktree_path, ["rev-parse", `${head}^{tree}`]).trim();
  const binding: CompletionSupplementBinding = { ...completionEvidenceBinding(session), inputRevision: requirement.inputRevision,
    head, tree, preservationSha256: supplementDigest(JSON.parse(row.receipt_json)), commandsSha256: supplementDigest(commands) };
  return { binding, commands, criteria, namedTests: namedTestFiles(criteria), snapshot: supplementDigest({ binding, exit, preservation: row.receipt_json, criteria, status }) };
}
function assertSupplementContract(state: ReturnType<typeof completionSupplementState>, operator: CompletionSupplementOperator): void {
  const p = operator.contract;
  const b = state.binding;
  for (const key of ["sessionId", "packetSha256", "inputRevision", "head", "tree", "preservationSha256", "commandsSha256", "repository"] as const) {
    if (p[key] !== b[key]) throw new Error(`Supplement operator contract changed ${key}.`);
  }
}
export type VerifiedCompletionSupplement = { pin: CompletionSupplementPin; envelope: CompletionSupplementEnvelope; view: CompletionEvidenceView; fingerprint: string };
/** One resolver supplies both PR input and lineage. No validation, migration,
 * allocation, latest selection, or original-record update occurs here. */
export function resolveCompletionSupplement(db: Database.Database, session: AgentSession, pin: CompletionSupplementPin): VerifiedCompletionSupplement {
  const ids = completionSupplementArtifacts(db, session);
  if (ids.length !== 1 || ids[0] !== pin.artifactId || !/^[a-f0-9]{64}$/.test(pin.sha256)) throw new Error("Missing, foreign or ambiguous explicit supplement Artifact pin.");
  const artifact = getArtifact(db, pin.artifactId);
  if (!artifact || artifact.status !== "ready" || artifact.created_at !== artifact.updated_at || !artifact.path) throw new Error("Supplement Artifact is mutable or incomplete.");
  const state = completionSupplementState(db, pin.workspace, session);
  const raw = readSupplementJson(artifact.path, pin.workspace);
  if (raw.sha256 !== pin.sha256) throw new Error("Supplement Artifact hash mismatch.");
  const envelope = raw.value as CompletionSupplementEnvelope;
  if (Object.keys(envelope).sort().join(",") !== "after,before,binding,operator,requestId,schema,validation" || envelope.schema !== "arcadia-completion-validation-supplement-v1" || !envelope.operator ||
      supplementDigest(envelope.binding) !== supplementDigest(state.binding) || envelope.before !== state.snapshot || envelope.after !== state.snapshot) {
    throw new Error("Supplement schema or current clean candidate binding changed.");
  }
  const directory = completionSupplementDirectory(pin.workspace, session.id, envelope.requestId);
  if (artifact.path !== path.join(directory, "envelope.json")) throw new Error("Supplement is not in its canonical operation directory.");
  const registration = readSupplementJson(path.join(directory, "registration.json"), pin.workspace).value as Record<string, unknown>;
  if (registration.schema !== "arcadia-completion-supplement-registration-v1" || registration.artifactId !== artifact.id || registration.sha256 !== pin.sha256 || registration.requestId !== envelope.requestId) {
    throw new Error("Supplement registration is partial or not its canonical producer receipt.");
  }
  const op = envelope.operator;
  verifyCompletionSupplementExecutor(op.executor, session.repository_path);
  assertSupplementContract(state, op);
  const library = path.join(op.contract.repository, "artifacts/generated/operator-scripts");
  const runDirectory = path.join(library, "runs/operator", op.run.scriptId, op.run.runId);
  if (op.contract.phase !== "produce" || op.contract.requestId !== envelope.requestId || op.contract.workspace !== pin.workspace ||
      op.descriptor.ref !== path.join(runDirectory, "descriptor.json") || op.run.ref !== path.join(runDirectory, "run.json")) throw new Error("Supplement producer provenance is foreign.");
  const descriptor = readSupplementJson(op.descriptor.ref, library);
  if (descriptor.sha256 !== op.descriptor.sha256) throw new Error("Supplement producer descriptor was altered.");
  const typed = validateOperatorScriptContract(descriptor.value, op.run.scriptId, completionSupplementLauncher(op.run.scriptId));
  if (supplementDigest(typed.completionSupplement) !== supplementDigest(op.contract)) throw new Error("Supplement producer contract is not canonical.");
  const run = readSupplementJson(op.run.ref, library).value as Record<string, unknown>;
  if (run.schema !== "arcadia-operator-script-run-v1" || run.status !== "succeeded" || run.runId !== op.run.runId || run.scriptId !== op.run.scriptId ||
      run.pid !== op.run.pid || run.startedAt !== op.run.startedAt || run.exitCode !== 0 || typeof run.finishedAt !== "string") throw new Error("Supplement has no successful canonical operator run receipt.");
  const view = readCompletionEvidence(pin.workspace, envelope.validation, completionEvidenceBinding(session), [state.binding.tree]);
  if (!completionExecutionPassed(view, state.commands, state.namedTests)) throw new Error("Supplement does not prove actual successful terminal checks and named reports.");
  return { pin, envelope, view, fingerprint: supplementDigest({ artifactId: pin.artifactId, envelopeSha256: pin.sha256, validation: envelope.validation }) };
}
/** Called only by the fixed host launcher. An existing intent returns its exact
 * registration, or an uncertain-effect refusal; it never repeats validation. */
export function produceCompletionSupplement(db: Database.Database, operator: CompletionSupplementOperator): CompletionSupplementPin {
  const current = completionSupplementOperator(process.env.ARCADIA_OPERATOR_SCRIPT_DESCRIPTOR ?? "");
  if (supplementDigest(current) !== supplementDigest(operator)) throw new Error("Supplement producer requires its actual current operator run.");
  const p = operator.contract;
  if (p.phase !== "produce") throw new Error("This operator action is not a supplemental producer.");
  const session = getSession(db, p.sessionId);
  if (!session) throw new Error("Supplement Session is missing.");
  const state = completionSupplementState(db, p.workspace, session);
  assertSupplementContract(state, operator);
  const directory = completionSupplementDirectory(p.workspace, session.id, p.requestId);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const intent = path.join(directory, "intent.json");
  const identity = { schema: "arcadia-completion-supplement-intent-v1", contract: p };
  if (existsSync(intent)) {
    if (supplementDigest(readSupplementJson(intent, p.workspace).value) !== supplementDigest(identity)) throw new Error("Supplement request replay changed its contract.");
    const registration = readSupplementJson(path.join(directory, "registration.json"), p.workspace).value as { artifactId: string; sha256: string };
    const pin = { workspace: p.workspace, artifactId: registration.artifactId, sha256: registration.sha256 };
    resolveCompletionSupplement(db, session, pin);
    return pin;
  }
  if (completionSupplementArtifacts(db, session).length) throw new Error("A supplement already holds this Session; no second operation is authorized.");
  // A Session-wide exclusive claim prevents worker/card or different-request interleaving.
  // An incomplete claim is uncertain, never an allowance to execute again.
  writeSupplementFile(p.workspace, path.join(path.dirname(directory), "supplement-claim.json"), identity);
  writeSupplementFile(p.workspace, intent, identity);
  // Register an immutable, initially incomplete Artifact before execution. Its
  // metadata is never pass proof; missing terminal files remain a central hold.
  const input = { projectId: session.project_id, workItemId: session.work_item_id, title: supplementTitle(session),
    artifactType: COMPLETION_SUPPLEMENT_ARTIFACT, status: "ready" as const, path: path.join(directory, "envelope.json") };
  const artifact = writeTransaction(db, () => {
    const requirement = `${session.project_slug}/${session.plan_slug}/${session.action_id}`;
    if (db.prepare("SELECT 1 FROM session_role_attempts WHERE requirement_id = ? AND input_revision = ? AND status IN ('pending', 'running') LIMIT 1").get(requirement, state.binding.inputRevision)) {
      throw new Error("An active role attempt owns the candidate; no supplemental validation may overlap it.");
    }
    return registerCompletionSupplementArtifact(operator, input, () => createArtifactRecord(db, input));
  });
  let validation: CompletionEvidenceReference | undefined;
  const result = validateCompletionCandidate({ repository: session.repository_path, worktree: session.worktree_path, base: session.base_revision,
    workspace: p.workspace, evidenceBinding: completionEvidenceBinding(session), commands: decodeStringArray(getProjectMetadata(db, session.project_id)?.validation_commands), acceptanceCriteria: state.criteria },
    { onEvidence: reference => { validation = reference; } });
  writeSupplementFile(p.workspace, path.join(directory, "execution.json"), { schema: "arcadia-completion-supplement-execution-v1", result, validation: validation ?? null });
  if (result.status !== "passed" || !validation) throw new Error("Supplement validation did not pass with retained execution evidence; request remains consumed.");
  const after = completionSupplementState(db, p.workspace, getSession(db, session.id)!);
  if (after.snapshot !== state.snapshot) throw new Error("Supplement candidate changed during execution; request remains consumed.");
  const view = readCompletionEvidence(p.workspace, validation, completionEvidenceBinding(session), [state.binding.tree]);
  if (!completionExecutionPassed(view, state.commands, state.namedTests)) throw new Error("Supplement terminal evidence is incomplete.");
  const envelope: CompletionSupplementEnvelope = { schema: "arcadia-completion-validation-supplement-v1", requestId: p.requestId,
    binding: state.binding, operator, validation, before: state.snapshot, after: after.snapshot };
  const sealed = writeSupplementFile(p.workspace, path.join(directory, "envelope.json"), envelope);
  writeSupplementFile(p.workspace, path.join(directory, "registration.json"), { schema: "arcadia-completion-supplement-registration-v1", requestId: p.requestId, artifactId: artifact.id, sha256: sealed.sha256 });
  return { workspace: p.workspace, artifactId: artifact.id, sha256: sealed.sha256 };
}
