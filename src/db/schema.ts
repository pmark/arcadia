import { ensureSessionHandoffRetirementTable } from "../sessions/handoffRetirement.js";
import { ensureTerminalClaimRecoveryTable } from "../sessions/terminalClaimRecovery.js";
import { ensureRecurringScheduleTables } from "../recurring/store.js";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import { applyCapabilityMigrations } from "../capabilities/migrations.js";
import { ensureOperatorPingTable } from "../ping/operatorPing.js";
import { ensureProductionPolicyTables } from "../production/policy.js";
import { ensureProductionLaunchBlockersTable } from "../production/tick.js";
import { ensureRedAlertTables } from "../production/redAlerts.js";
import { ensureActionJourneyLogTable } from "../production/journeyLog.js";
import { ensureManualPreservationTable } from "../sessions/manualPreservation.js";
import { ensureCandidatePreservationTable } from "../sessions/candidatePreservation.js";
import { ensureSessionExitReceiptsTable } from "../sessions/reconciliation.js";
import { ensureSchedulingTables } from "../scheduling/store.js";
import { ensureNativeMailTables } from "../nativeMail/store.js";
import { ensureOperatorQuestionTable } from "../operatorQuestions/store.js";
import { ensureCoordinatorGenerationsTable } from "../coordinator/generations.js";

export function getSchemaPath(): string {
  const fromCwd = path.resolve("database", "schema.sql");
  if (existsSync(fromCwd)) {
    return fromCwd;
  }

  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const fromModule = path.resolve(moduleDir, "..", "..", "database", "schema.sql");
  if (existsSync(fromModule)) {
    return fromModule;
  }

  throw new Error("Could not find database/schema.sql");
}

export function readInitialSchema(): string {
  return readFileSync(getSchemaPath(), "utf8");
}

export function applyInitialSchema(db: Database.Database): void {
  db.exec(readInitialSchema());
  applyMigrations(db);
}

export function applyMigrations(db: Database.Database): void {
  ensureCapabilityCoreTables(db);
  ensureProjectSlugColumn(db);
  ensureProjectGoalColumn(db);
  ensureProjectProposalMetadataColumns(db);
  ensureReviewItemsTable(db);
  ensureReviewItemSlugs(db);
  ensureReviewFeedbackTable(db);
  ensureBackBurnerItemsTable(db);
  ensureBackBurnerSurfaceColumns(db);
  ensureDefectSignalTables(db);
  ensureLessonTables(db);
  ensureAskRequestStewardshipColumn(db);
  ensureAskCaptureEnvelopeTables(db);
  ensureAgentAskProposalTable(db);
  ensureAgentAskSettlementTable(db);
  ensureOperatorPingTable(db);
  ensureActionQueueOrderTables(db);
  ensureRequiresReviewCompatibility(db);
  // After the requires_review rebuild, which recreates ask_requests and drops its indexes.
  ensureAskTraceColumns(db);
  ensureAskRoutingColumns(db);
  ensureAskSupersessionsTable(db);
  ensureOperatorAgnosticSchema(db);
  // After the legacy rebuilds above, which recreate ask_requests from its original columns.
  ensureAskClassificationColumns(db);
  ensureAskCorrectionsTable(db);
  ensureReviewApprovalClaimsTable(db);
  ensureExecutionRunWorkerColumns(db);
  ensureDecisionGatedPlanningColumns(db);
  ensureAskFeedbackTable(db);
  ensureIntelligenceJobsTable(db);
  ensureIntelligenceJobOperationIdColumn(db);
  ensureIntelligenceJobLeaseTokenColumn(db);
  ensureIntelligenceJobArtifactsTable(db);
  ensureIntelligenceJobArtifactAudioColumns(db);
  ensureOrientationTables(db);
  ensureEffortColumns(db);
  ensureClarificationColumns(db);
  ensureParentWorkItemColumn(db);
  ensureDocRefColumns(db);
  ensureWorkItemDependencyTable(db);
  ensureExecutionRequirementColumn(db);
  ensureAcceptanceCriteriaColumn(db);
  ensureSplitIntoColumn(db);
  ensureWorkItemWhyColumn(db);
  ensureWorkItemArchiveColumns(db);
  ensureExecutionProfileProvenanceColumns(db);
  ensureDailyCapacityTable(db);
  ensureActivityTables(db);
  ensureDispatchEventsTable(db);
  ensureNarrativeDigestsTable(db);
  ensureNarrativeDigestScopeColumns(db);
  ensureProofTargetChecksTable(db);
  ensureAgentSessionsTable(db);
  ensureSessionEnrollmentTables(db);
  ensureAgentSessionStallColumns(db);
  ensureAgentSessionAdmissionColumn(db);
  ensureAgentSessionLaunchRevisionColumn(db);
  ensureAgentSessionLifetimeColumns(db);
  ensureAgentSessionSimulatedColumn(db);
  ensureAgentSessionCompletionCapabilityMode(db);
  ensureAgentSessionModelRuleColumn(db);
  ensureAgentWorktreeReservationsTable(db);
  ensureManualPreservationTable(db);
  ensureCandidatePreservationTable(db);
  ensureSessionExitReceiptsTable(db);
  ensureTerminalClaimRecoveryTable(db);
  ensureSessionHandoffRetirementTable(db);
  ensureAgentResponsibilityValue(db);
  ensureDeferredWorkItemStatus(db);
  ensureDecisionDeferralReceiptsTable(db);
  ensureProductionPolicyTables(db);
  ensureProductionLaunchBlockersTable(db);
  ensureSchedulingTables(db);
  ensureRecurringScheduleTables(db);
  ensureProductionOperatorEscalationsTable(db);
  ensureActionJourneyLogTable(db);
  ensureRedAlertTables(db);
  ensureNativeMailTables(db);
  ensureOperatorQuestionTable(db);
  ensureCoordinatorGenerationsTable(db);
  applyCapabilityMigrations(db);
}

const SESSION_ENROLLMENTS_TABLE = `
    CREATE TABLE IF NOT EXISTS session_enrollments (
      request_id TEXT PRIMARY KEY,
      request_fingerprint TEXT NOT NULL,
      project_slug TEXT NOT NULL,
      plan_slug TEXT NOT NULL,
      action_id TEXT NOT NULL,
      caller_id TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('prepare', 'managed-launch', 'native-adopt')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
      receipt_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      lease_expires_at TEXT NOT NULL,
      effect_claim_id TEXT,
      effect_claim_generation TEXT,
      effect_worktree TEXT,
      failure_json TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_session_enrollments_single_pending_action
      ON session_enrollments(project_slug, plan_slug, action_id)
      WHERE status = 'pending';
`;

/** Durable, replay-safe host enrollment and the fixed five-role attempt lineage. */
function ensureSessionEnrollmentTables(db: Database.Database): void {
  // A candidate build of this store had no `failed` status, no lease and no
  // effect marker. SQLite cannot widen a CHECK in place, so rebuild that table
  // once, copying every row (a missing lease reads as expired) before the
  // current definition is ensured.
  const existing = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'session_enrollments'")
    .get() as { sql: string } | undefined;
  if (existing && (!existing.sql.includes("'failed'") || !existing.sql.includes("effect_claim_id"))) {
    const columns = new Set((db.prepare("PRAGMA table_info(session_enrollments)").all() as Array<{ name: string }>).map((column) => column.name));
    const lease = columns.has("lease_expires_at") ? "lease_expires_at" : "'1970-01-01T00:00:00.000Z'";
    db.transaction(() => {
      db.exec(`DROP INDEX IF EXISTS idx_session_enrollments_single_pending_action;
        ALTER TABLE session_enrollments RENAME TO session_enrollments_candidate;`);
      db.exec(SESSION_ENROLLMENTS_TABLE);
      db.exec(`INSERT INTO session_enrollments (request_id, request_fingerprint, project_slug, plan_slug, action_id, caller_id, mode,
          status, receipt_json, created_at, updated_at, lease_expires_at)
        SELECT request_id, request_fingerprint, project_slug, plan_slug, action_id, caller_id, mode,
          status, receipt_json, created_at, updated_at, ${lease} FROM session_enrollments_candidate;
        DROP TABLE session_enrollments_candidate;`);
    })();
  }
  db.exec(SESSION_ENROLLMENTS_TABLE);
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_role_attempts (
      id TEXT PRIMARY KEY,
      requirement_id TEXT NOT NULL,
      input_revision TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('planner', 'critique', 'development', 'code-review', 'qa')),
      ordinal INTEGER NOT NULL CHECK (ordinal > 0),
      request_id TEXT NOT NULL UNIQUE,
      actor_id TEXT NOT NULL,
      mutation_owner INTEGER NOT NULL CHECK (mutation_owner IN (0, 1)),
      status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'passed', 'failed')),
      target_head TEXT,
      criteria_fingerprint TEXT,
      evidence_fingerprint TEXT,
      terminal_receipt_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(requirement_id, input_revision, role, ordinal)
    );
  `);
  // The candidate build scoped its owner fence per input revision, which let
  // one requirement hold several live developers under different revisions.
  // The fence now covers the whole requirement. Never drop or rewrite such
  // rows to make the index fit: stop with the exact conflicting attempts.
  const hasRequirementOwnerIndex = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_session_role_attempts_one_requirement_owner'").get();
  if (!hasRequirementOwnerIndex) {
    const conflicts = db.prepare(`SELECT requirement_id, group_concat(request_id) AS request_ids FROM session_role_attempts
      WHERE mutation_owner = 1 AND status IN ('pending', 'running') GROUP BY requirement_id HAVING count(*) > 1`).all() as Array<{ requirement_id: string; request_ids: string }>;
    if (conflicts.length > 0) {
      throw new Error(`Migration stopped: ${conflicts.length} requirement(s) hold more than one live mutation-owning development attempt `
        + `(${conflicts.map((row) => `${row.requirement_id}: ${row.request_ids}`).join("; ")}). `
        + "Record a terminal outcome for all but one of each requirement's attempts through recordSessionRoleAttemptTerminal, then reopen the workspace.");
    }
  }
  db.exec(`
    DROP INDEX IF EXISTS idx_session_role_attempts_one_mutation_owner;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_session_role_attempts_one_requirement_owner
      ON session_role_attempts(requirement_id)
      WHERE mutation_owner = 1 AND status IN ('pending', 'running');
  `);
}

/**
 * The WorkClassification/responsibility value "codex" was renamed to "agent".
 * `work_items.work_classification` carries a CHECK constraint naming the
 * allowed values, so a plain UPDATE on a database still holding the old
 * constraint would reject "agent" rows. Rebuild the table from the current
 * schema first — same approach as `ensureOperatorAgnosticSchema` above.
 */
function ensureAgentResponsibilityValue(db: Database.Database): void {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'work_items'")
    .get() as { sql: string } | undefined;
  if (!row?.sql || row.sql.includes("'agent'")) {
    return;
  }

  rebuildTableWithCurrentSchema(db, "work_items", [
    { column: "work_classification", from: "codex", to: "agent" }
  ]);
}

/**
 * `deferred` was added to WORK_ITEM_STATUSES so an answered Decision can park
 * an Action (Decision 0057 / Issue #310). `work_items.status` carries a CHECK
 * naming the allowed values, so a database created before that gains the value
 * would reject a deferred Action during the next `docs sync`. Rebuild the table
 * from the current schema first — the same approach as
 * `ensureAgentResponsibilityValue` above.
 */
function ensureDeferredWorkItemStatus(db: Database.Database): void {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'work_items'")
    .get() as { sql: string } | undefined;
  if (!row?.sql || row.sql.includes("'deferred'")) {
    return;
  }

  rebuildTableWithCurrentSchema(db, "work_items", []);
}

/**
 * One durable receipt per applied Decision deferral: the Decision, the Action's
 * status change, and the pointer move recorded together. A retry keyed on the
 * same request id returns the recorded result instead of applying twice.
 */
function ensureDecisionDeferralReceiptsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS decision_deferral_receipts (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      decision_id TEXT NOT NULL,
      decision_path TEXT NOT NULL,
      action_key TEXT NOT NULL,
      plan_path TEXT NOT NULL,
      applied INTEGER NOT NULL,
      receipt_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_decision_deferral_receipts_decision
      ON decision_deferral_receipts(decision_id, created_at DESC);
  `);
}

function ensureActionQueueOrderTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS action_queue_state (
      id TEXT PRIMARY KEY CHECK (id = 'portfolio'), revision INTEGER NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT OR IGNORE INTO action_queue_state (id, revision, updated_at) VALUES ('portfolio', 0, '1970-01-01T00:00:00.000Z');
    CREATE TABLE IF NOT EXISTS action_queue_positions (
      action_key TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS action_queue_receipts (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, revision_before INTEGER NOT NULL,
      revision_after INTEGER NOT NULL, before_json TEXT NOT NULL, after_json TEXT NOT NULL,
      operation_json TEXT NOT NULL, receipt_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS action_queue_pointer_receipts (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, action_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL, queue_revision INTEGER NOT NULL, repo_root TEXT NOT NULL,
      head_before TEXT NOT NULL, receipt_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
  `);
}

function ensureAgentAskProposalTable(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_ask_proposals (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, capture_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL, format TEXT NOT NULL CHECK (format IN ('strict', 'natural')),
    intent_kind TEXT NOT NULL, project_ref TEXT NOT NULL, proposal_json TEXT NOT NULL,
    created_at TEXT NOT NULL, FOREIGN KEY (capture_id) REFERENCES ask_capture_envelopes(id) ON DELETE CASCADE
  );`);
}

function ensureAgentAskSettlementTable(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_ask_settlements (
    id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL UNIQUE, request_id TEXT NOT NULL UNIQUE,
    operation_json TEXT NOT NULL, fingerprint TEXT NOT NULL,
    disposition TEXT NOT NULL CHECK (disposition IN ('accepted', 'rejected')),
    project_slug TEXT NOT NULL, effects_json TEXT NOT NULL,
    queue_action_key TEXT, queue_position INTEGER, next_action_key TEXT,
    notification_status TEXT NOT NULL CHECK (notification_status IN ('pending', 'sent')) DEFAULT 'pending',
    discord_message_id TEXT, notified_at TEXT, receipt_json TEXT NOT NULL, created_at TEXT NOT NULL,
    FOREIGN KEY (proposal_id) REFERENCES agent_ask_proposals(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_agent_ask_settlements_notification
    ON agent_ask_settlements(notification_status, created_at);`);
}

/**
 * Links an Ask's outcome back to its capture so `arcadia ask-trail` can answer
 * "what happened to this Ask?" (#591). Rows written before these columns existed
 * are backfilled once, when a column is first added.
 */
function ensureAskTraceColumns(db: Database.Database): void {
  const askColumns = new Set(
    (db.prepare("PRAGMA table_info(ask_requests)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  const backBurnerColumns = new Set(
    (db.prepare("PRAGMA table_info(back_burner_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  const workItemColumns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  const planColumns = new Set(
    (db.prepare("PRAGMA table_info(execution_plans)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  const reviewColumns = new Set(
    (db.prepare("PRAGMA table_info(review_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  let added = false;
  if (!askColumns.has("capture_id")) {
    db.prepare("ALTER TABLE ask_requests ADD COLUMN capture_id TEXT REFERENCES ask_capture_envelopes(id) ON DELETE SET NULL").run();
    added = true;
  }
  if (!backBurnerColumns.has("ask_request_id")) {
    db.prepare("ALTER TABLE back_burner_items ADD COLUMN ask_request_id TEXT REFERENCES ask_requests(id) ON DELETE SET NULL").run();
    added = true;
  }
  for (const [table, columns] of [["work_items", workItemColumns], ["execution_plans", planColumns], ["review_items", reviewColumns], ["back_burner_items", backBurnerColumns]] as const) {
    if (!columns.has("capture_id")) {
      db.prepare(`ALTER TABLE ${table} ADD COLUMN capture_id TEXT REFERENCES ask_capture_envelopes(id) ON DELETE SET NULL`).run();
      added = true;
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ask_requests_capture_id ON ask_requests(capture_id);
    CREATE INDEX IF NOT EXISTS idx_back_burner_items_ask_request_id ON back_burner_items(ask_request_id);
    CREATE INDEX IF NOT EXISTS idx_work_items_capture_id ON work_items(capture_id);
    CREATE INDEX IF NOT EXISTS idx_execution_plans_capture_id ON execution_plans(capture_id);
    CREATE INDEX IF NOT EXISTS idx_review_items_capture_id ON review_items(capture_id);
    CREATE INDEX IF NOT EXISTS idx_back_burner_items_capture_id ON back_burner_items(capture_id);
  `);
  if (added) backfillAskTraceLinks(db);
}

/**
 * Pairs unlinked Asks with their capture, and unlinked Back Burner items with
 * their Ask, by identical text recorded within five seconds. A row that could
 * pair with more than one partner is left unlinked rather than guessed.
 */
export function backfillAskTraceLinks(db: Database.Database): void {
  db.exec(`
    WITH candidates AS (
      SELECT ask.id AS ask_id, capture.id AS capture_id
      FROM ask_requests ask
      JOIN ask_capture_envelopes capture
        ON capture.original_text = ask.raw_request
       AND abs(julianday(capture.captured_at) - julianday(ask.created_at)) * 86400 < 5
      WHERE ask.capture_id IS NULL
    ),
    unique_pairs AS (
      SELECT ask_id, capture_id FROM candidates
      WHERE ask_id IN (SELECT ask_id FROM candidates GROUP BY ask_id HAVING count(*) = 1)
        AND capture_id IN (SELECT capture_id FROM candidates GROUP BY capture_id HAVING count(*) = 1)
    )
    UPDATE ask_requests
    SET capture_id = (SELECT capture_id FROM unique_pairs WHERE unique_pairs.ask_id = ask_requests.id)
    WHERE id IN (SELECT ask_id FROM unique_pairs);

    WITH candidates AS (
      SELECT item.id AS item_id, ask.id AS ask_id
      FROM back_burner_items item
      JOIN ask_requests ask
        ON ask.output_kind = 'back_burner'
       AND ask.raw_request = item.original_input
       AND abs(julianday(ask.created_at) - julianday(item.created_at)) * 86400 < 5
      WHERE item.ask_request_id IS NULL
    ),
    unique_pairs AS (
      SELECT item_id, ask_id FROM candidates
      WHERE item_id IN (SELECT item_id FROM candidates GROUP BY item_id HAVING count(*) = 1)
        AND ask_id IN (SELECT ask_id FROM candidates GROUP BY ask_id HAVING count(*) = 1)
    )
    UPDATE back_burner_items
    SET ask_request_id = (SELECT ask_id FROM unique_pairs WHERE unique_pairs.item_id = back_burner_items.id)
    WHERE id IN (SELECT item_id FROM unique_pairs);
  `);
}

function ensureAskCaptureEnvelopeTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ask_capture_envelopes (
      id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
      original_text TEXT NOT NULL, ingress_source TEXT NOT NULL, captured_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('captured', 'processing', 'partial', 'completed', 'failed')),
      envelope_json TEXT NOT NULL,
      processing_owner TEXT,
      related_review_id TEXT,
      routing_identity TEXT
    );
    CREATE TABLE IF NOT EXISTS ask_capture_attachments (
      id TEXT PRIMARY KEY, capture_id TEXT NOT NULL, original_filename TEXT NOT NULL,
      media_type TEXT NOT NULL, byte_size INTEGER NOT NULL, sha256 TEXT NOT NULL,
      storage_reference TEXT NOT NULL, proposed_role TEXT NOT NULL, derivation_status TEXT NOT NULL,
      FOREIGN KEY (capture_id) REFERENCES ask_capture_envelopes(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ask_capture_attachments_capture ON ask_capture_attachments(capture_id);
  `);
  const columns = new Set((db.prepare("PRAGMA table_info(ask_capture_envelopes)").all() as Array<{ name: string }>).map((column) => column.name));
  if (!columns.has("processing_owner")) {
    db.prepare("ALTER TABLE ask_capture_envelopes ADD COLUMN processing_owner TEXT").run();
    // A legacy processing row has no fence token, so it may belong to an older
    // live attempt. Preserve it for inspection rather than assuming it is dead.
    db.prepare("UPDATE ask_capture_envelopes SET status = 'partial' WHERE status = 'processing'").run();
  }
  if (!columns.has("related_review_id")) {
    db.prepare("ALTER TABLE ask_capture_envelopes ADD COLUMN related_review_id TEXT").run();
  }
  if (!columns.has("routing_identity")) {
    db.prepare("ALTER TABLE ask_capture_envelopes ADD COLUMN routing_identity TEXT").run();
  }
}

/** Thin operational linkage for one bounded coding-agent dispatch. */
function ensureAgentSessionsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      project_slug TEXT NOT NULL,
      repository_path TEXT NOT NULL,
      plan_path TEXT NOT NULL,
      plan_slug TEXT NOT NULL,
      action_id TEXT NOT NULL,
      work_item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      packet_id TEXT NOT NULL REFERENCES codex_invocations(id) ON DELETE RESTRICT,
      packet_path TEXT NOT NULL,
      packet_sha256 TEXT NOT NULL,
      authorizing_decisions_json TEXT NOT NULL,
      execution_profile_json TEXT,
      provider_profile TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      effort TEXT,
      provider_mapping_id TEXT,
      provider_binding_id TEXT,
      base_revision TEXT NOT NULL,
      branch TEXT NOT NULL,
      worktree_path TEXT NOT NULL,
      provider_session_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      terminal_transport TEXT NOT NULL CHECK (terminal_transport IN ('tmux')),
      tmux_session_name TEXT NOT NULL UNIQUE,
      host TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('prepared', 'running', 'completed', 'failed', 'needs_input')),
      prepared_at TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      exit_status INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completion_capability_mode TEXT NOT NULL DEFAULT 'legacy' CHECK (completion_capability_mode IN ('legacy', 'source_only', 'direct_required'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_sessions_provider_session
      ON agent_sessions(provider, provider_session_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_sessions_repository_lease
      ON agent_sessions(repository_path)
      WHERE status IN ('prepared', 'running');
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_project ON agent_sessions(project_id, prepared_at DESC);
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_status ON agent_sessions(status, prepared_at DESC);
  `);
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("host")) {
    db.prepare("ALTER TABLE agent_sessions ADD COLUMN host TEXT NOT NULL DEFAULT ''").run();
  }
}

/**
 * Progress bookkeeping for a *live* Session, distinct from `status`. `status`
 * still answers only "does this repository's lease exist" (`prepared`/
 * `running` hold it); these columns answer "is the live Session actually
 * moving" without ever touching that lease. `last_pane_signature` and
 * `last_run_signature` are tracked separately -- never merged into one hash --
 * so that a tick where tmux pane capture is unavailable or fails carries no
 * pane signal at all that tick, rather than a false "the pane went blank"
 * change; `last_activity_at` is when either last changed; `stall_flagged_at`
 * is set once neither has changed for the stall deadline, and cleared the
 * moment either shows new activity. See `src/production/stallDetection.ts`.
 */
function ensureAgentSessionStallColumns(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  for (const name of ["last_activity_at", "last_pane_signature", "last_run_signature", "stall_flagged_at"]) {
    if (!columns.has(name)) {
      db.prepare(`ALTER TABLE agent_sessions ADD COLUMN ${name} TEXT`).run();
    }
  }
}

/**
 * The forward link a Session's committed production admission is recorded
 * under (see `launchGuardedHostSession` in `src/sessions/launch.ts`), so that
 * `reconcileSessionExit` can release that exact admission through the
 * existing `releaseAdmission` writer once the Session reaches a terminal
 * outcome, and `countLiveAdmissions` can stop counting it even if release was
 * ever skipped. Nullable: a Session launched without a standing-policy
 * admission, or one prepared before this column existed, simply has none.
 */
function ensureAgentSessionAdmissionColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("admission_request_id")) {
    db.prepare(`ALTER TABLE agent_sessions ADD COLUMN admission_request_id TEXT`).run();
  }
}

/**
 * The worktree HEAD `launchPreparedSession` must observe immediately before
 * spawning this exact Session, independent of `base_revision` (the
 * candidate's true lineage starting point, which a resumed stale claim --
 * Issue #695 -- inherits unchanged from its predecessor rather than the
 * worktree's current HEAD). For an ordinary fresh worktree the two are
 * identical, so a NULL value (a row from before this column existed, or a
 * fresh non-resumed launch that never set it) falls back to `base_revision`
 * wherever this is read. Persisted rather than kept only in the launch
 * call's own local state, so a retry that finds this Session still sitting
 * in `prepared` status (the process died between `prepareSession` committing
 * and `launchPreparedSession` ever running) can still supply the right
 * expectation the second time (CodeRabbit, PR #696).
 */
function ensureAgentSessionLaunchRevisionColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("launch_revision")) {
    db.prepare(`ALTER TABLE agent_sessions ADD COLUMN launch_revision TEXT`).run();
  }
}

/**
 * Bounded session lifetime. `time_limit_ms` is the per-launch wall-clock limit
 * override (NULL means the policy value or the default applies). `stop_reason`
 * is written, before the tmux session is killed, when Arcadia itself ends a
 * Session (time limit or a persistent blocking pane signal); the exit
 * reconciliation copies it onto the Session exit receipt. See
 * `src/production/sessionLifetime.ts`.
 */
function ensureAgentSessionLifetimeColumns(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("time_limit_ms")) db.prepare(`ALTER TABLE agent_sessions ADD COLUMN time_limit_ms INTEGER`).run();
  if (!columns.has("stop_reason")) db.prepare(`ALTER TABLE agent_sessions ADD COLUMN stop_reason TEXT`).run();
}

/**
 * New launches bind their completion posture before provider startup. Legacy
 * rows remain explicitly legacy: do not reinterpret already-live Sessions
 * from mutable files or provider names.
 */
function ensureAgentSessionCompletionCapabilityMode(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("completion_capability_mode")) {
    db.prepare("ALTER TABLE agent_sessions ADD COLUMN completion_capability_mode TEXT NOT NULL DEFAULT 'legacy' CHECK (completion_capability_mode IN ('legacy', 'source_only', 'direct_required'))").run();
  }
}

/**
 * The Decision 0290 A model and effort choice a production launch recorded
 * (src/sessions/modelRule.ts): the rule, its reason, the model and effort it
 * selected, the ones actually used and any departure. NULL for a Session
 * launched without the rule, including every row from before this column.
 */
function ensureAgentSessionModelRuleColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("model_rule_json")) {
    db.prepare("ALTER TABLE agent_sessions ADD COLUMN model_rule_json TEXT").run();
  }
}

/**
 * Set only for a Session launched under the deterministic fixture coding-agent
 * provider (`fixture-cli`) -- never for codex-cli, claude-code-cli, or
 * opencode-cli. Every surface that renders or cites a Session's receipt or
 * completion checks this first, so a zero-token rehearsal Session can never be
 * mistaken for live unattended-agent proof.
 */
function ensureAgentSessionSimulatedColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(agent_sessions)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("is_simulated")) {
    db.prepare(`ALTER TABLE agent_sessions ADD COLUMN is_simulated INTEGER NOT NULL DEFAULT 0`).run();
  }
}

/**
 * One row per prepared agent worktree, carrying *two* independent uniqueness
 * guarantees that answer two different questions and never substitute for each
 * other.
 *
 * `worktree_path UNIQUE` is the original: one worktree, one reservation, so
 * cleanup and ownership stay unambiguous. It stops the same path being
 * reserved twice; it says nothing about which Action that path is working.
 *
 * `idx_agent_worktree_reservations_action` is the Action claim added after the
 * 2026-09-22 collision (PR #487/#496), where two *different* worktree paths
 * were independently dispatched to the *same* Action about two minutes apart
 * and the worktree-path constraint -- correctly, for what it guarantees --
 * had nothing to say. It is partial on `action_id IS NOT NULL` so a
 * reservation made without a claim (or one written before these columns
 * existed) neither participates in it nor collides inside it, and so that the
 * constraint is a genuine second index rather than a widening of the first:
 * satisfying one cannot be achieved by breaking the other.
 *
 * Expiry deliberately does not appear in the index. A SQLite index cannot
 * express "active as of now", so expiry is filtered in the conflict *query*
 * (`getActiveActionClaim`), exactly as `getActiveWorktreeReservation` already
 * does, and the index stands behind that query as the race-proof backstop.
 */
function ensureAgentWorktreeReservationsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_worktree_reservations (
      id TEXT PRIMARY KEY,
      repository_path TEXT NOT NULL,
      worktree_path TEXT NOT NULL UNIQUE,
      branch TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_worktree_reservations_repository
      ON agent_worktree_reservations(repository_path, expires_at);
  `);
  const existing = new Set(
    (db.prepare("PRAGMA table_info(agent_worktree_reservations)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  for (const [name, type] of [["project", "TEXT"], ["action_id", "TEXT"], ["claim_generation", "TEXT"]] as const) {
    if (!existing.has(name)) {
      db.prepare(`ALTER TABLE agent_worktree_reservations ADD COLUMN ${name} ${type}`).run();
    }
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_worktree_reservations_action
      ON agent_worktree_reservations(repository_path, project, action_id)
      WHERE action_id IS NOT NULL;
  `);
}

/**
 * Additive Project-proposal fields used by the idea-to-staging golden path.
 * They live with repository metadata because the Project row remains Arcadia's
 * semantic record while these values describe how its repository is built and
 * where its Candidate is deployed.
 */
function ensureProjectProposalMetadataColumns(db: Database.Database): void {
  const existing = new Set(
    (db.prepare("PRAGMA table_info(project_metadata)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  const additions = [
    ["repository_url", "TEXT"],
    ["project_template", "TEXT"],
    ["generator_skill", "TEXT"],
    ["deployment_target", "TEXT"],
    ["build_agent", "TEXT"],
    ["staging_url", "TEXT"]
  ] as const;
  for (const [name, type] of additions) {
    if (!existing.has(name)) {
      db.prepare(`ALTER TABLE project_metadata ADD COLUMN ${name} ${type}`).run();
    }
  }
}

/**
 * One derived narrative per exact scope/window pair.
 *
 * The window boundaries stay explicit ISO instants rather than a cadence name:
 * scheduling picks calendar-aligned completed periods (see
 * `src/digests/schedule.ts`), but the composer still stores what it actually
 * narrated rather than a label that has to be re-interpreted later.
 *
 * `scope_key` is the deduplication identity — the Project id for a Project
 * digest, the literal `portfolio` for the collective roll-up. It exists
 * because `project_id` is NULL for the roll-up and SQLite treats NULLs in a
 * UNIQUE index as distinct, which would let one portfolio digest per window
 * quietly become many.
 */
function ensureNarrativeDigestsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS narrative_digests (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL DEFAULT 'project' CHECK (scope IN ('project', 'portfolio')),
      scope_key TEXT NOT NULL,
      project_id TEXT,
      artifact_id TEXT NOT NULL,
      period TEXT NOT NULL CHECK (period IN ('day', 'week', 'month')),
      window_start TEXT NOT NULL,
      window_end TEXT NOT NULL,
      intelligence_job_id TEXT,
      facts_json TEXT NOT NULL,
      posted_message_id TEXT,
      posted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (scope_key, period, window_start, window_end),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (artifact_id) REFERENCES artifacts(id) ON DELETE CASCADE,
      FOREIGN KEY (intelligence_job_id) REFERENCES intelligence_jobs(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_narrative_digests_project_window
      ON narrative_digests(project_id, window_start, window_end);
  `);
}

/**
 * Bring a pre-scheduling narrative_digests table (Project-only, NOT NULL
 * project_id, no delivery record) up to the scheduled shape.
 *
 * SQLite cannot drop a NOT NULL constraint or add a UNIQUE key in place, so
 * this is a table rebuild rather than a column add. Existing rows are all
 * Project digests by construction — nothing else could compose one before this
 * migration — so they carry `scope = 'project'` and `scope_key = project_id`.
 */
function ensureNarrativeDigestScopeColumns(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(narrative_digests)").all() as Array<{ name: string }>).map(
      (column) => column.name
    )
  );
  if (columns.has("scope")) return;

  const foreignKeysEnabled = (db.pragma("foreign_keys", { simple: true }) as number) === 1;
  if (foreignKeysEnabled) db.pragma("foreign_keys = OFF");
  try {
    // The index has to go before the rename: SQLite carries indexes across a
    // table rename under their existing names, so leaving it would make the
    // CREATE INDEX IF NOT EXISTS below a no-op and then drop the index along
    // with the legacy table.
    db.exec(`
      DROP INDEX IF EXISTS idx_narrative_digests_project_window;
      ALTER TABLE narrative_digests RENAME TO narrative_digests_legacy;
    `);
    ensureNarrativeDigestsTable(db);
    db.exec(`
      INSERT INTO narrative_digests (
        id, scope, scope_key, project_id, artifact_id, period, window_start, window_end,
        intelligence_job_id, facts_json, posted_message_id, posted_at, created_at, updated_at
      )
      SELECT id, 'project', project_id, project_id, artifact_id, period, window_start, window_end,
        intelligence_job_id, facts_json, NULL, NULL, created_at, updated_at
      FROM narrative_digests_legacy;

      DROP TABLE narrative_digests_legacy;
    `);
  } finally {
    if (foreignKeysEnabled) db.pragma("foreign_keys = ON");
  }
}

/**
 * One row per health check Arcadia actually ran against a configured proof
 * target (Stable or Candidate). `target_id` matches a checked-in id from
 * the workspace's `config/qa-targets.json` rather than a foreign key, because the target
 * catalog is managed documentation, not workspace state; only the observed
 * result of checking it is workspace state.
 */
function ensureProofTargetChecksTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS proof_target_checks (
      id TEXT PRIMARY KEY,
      target_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      url TEXT NOT NULL,
      health_state TEXT NOT NULL CHECK (health_state IN ('healthy', 'unhealthy')),
      http_status INTEGER,
      latency_ms INTEGER,
      error_message TEXT,
      checked_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_proof_target_checks_target_checked
      ON proof_target_checks(target_id, checked_at DESC);
    CREATE INDEX IF NOT EXISTS idx_proof_target_checks_project
      ON proof_target_checks(project_id);
  `);
}

function ensureExecutionRequirementColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("execution_requirement_json")) {
    db.prepare("ALTER TABLE work_items ADD COLUMN execution_requirement_json TEXT").run();
  }
}

/**
 * Carry a managed plan's declared acceptance criteria into the Action.
 *
 * Without this the criteria stop at the document boundary: the parser requires
 * them on the current action, and the coding agent that has to satisfy them
 * never sees them.
 */
function ensureAcceptanceCriteriaColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("acceptance_criteria_json")) {
    db.prepare("ALTER TABLE work_items ADD COLUMN acceptance_criteria_json TEXT").run();
  }
}

/**
 * Carry a managed plan's `split_into` onto the Action, so a reader that only
 * has DB access (`resolveConcurrencyGate` in src/production/policy.ts) can
 * still see that a done, narrowed Action's remainder is not.
 */
function ensureSplitIntoColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("split_into_json")) {
    db.prepare("ALTER TABLE work_items ADD COLUMN split_into_json TEXT").run();
  }
  // Declared route of a plan Action (`execution: build | plan-run`); NULL keeps keyword routing.
  if (!columns.has("execution_route")) {
    db.prepare("ALTER TABLE work_items ADD COLUMN execution_route TEXT").run();
  }
}

/**
 * Carry a managed plan Action's optional `why` (one sentence on why it matters)
 * onto the work item, so the Path, Now and dashboard surfaces can state a
 * step's reason without re-reading plan documents. Nullable and additive: every
 * existing row reads as "no declared reason" until `docs sync` mirrors one.
 */
function ensureWorkItemWhyColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("why")) {
    db.prepare("ALTER TABLE work_items ADD COLUMN why TEXT").run();
  }
}

/**
 * Archival for Actions that should stop occupying attention without claiming
 * they were finished.
 *
 * Marking a duplicate `done` asserts work happened, and deleting the row
 * destroys the only evidence that something created it — neither is honest for
 * an inbox full of the same request restated eight ways. Archiving is the third
 * answer: the Action stays on the record, stops appearing on every working
 * surface, and can be brought back.
 *
 * Additive and nullable, so no status constraint moves and every existing row
 * reads as unarchived without a backfill.
 *
 * These columns are ALSO declared in `database/schema.sql`, and both copies are
 * load-bearing. `rebuildTableWithCurrentSchema` recreates work_items from the
 * canonical DDL while copying the column list it reads live off the table, so a
 * column present here but absent there makes every rebuild fail on a column the
 * new table does not have. Add work_items columns in both places or neither.
 */
function ensureWorkItemArchiveColumns(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("archived_at")) {
    db.prepare("ALTER TABLE work_items ADD COLUMN archived_at TEXT").run();
  }
  if (!columns.has("archive_reason")) {
    db.prepare("ALTER TABLE work_items ADD COLUMN archive_reason TEXT").run();
  }
}

function ensureExecutionProfileProvenanceColumns(db: Database.Database): void {
  const invocationColumns = new Set(
    (db.prepare("PRAGMA table_info(codex_invocations)").all() as Array<{ name: string }>).map(
      (column) => column.name
    )
  );
  for (const [name, ddl] of [
    ["execution_profile_json", "ALTER TABLE codex_invocations ADD COLUMN execution_profile_json TEXT"],
    ["provider_mapping_id", "ALTER TABLE codex_invocations ADD COLUMN provider_mapping_id TEXT"],
    ["provider_binding_id", "ALTER TABLE codex_invocations ADD COLUMN provider_binding_id TEXT"]
  ] as const) {
    if (!invocationColumns.has(name)) db.prepare(ddl).run();
  }

  const runColumns = new Set(
    (db.prepare("PRAGMA table_info(execution_runs)").all() as Array<{ name: string }>).map(
      (column) => column.name
    )
  );
  for (const [name, ddl] of [
    ["execution_profile_json", "ALTER TABLE execution_runs ADD COLUMN execution_profile_json TEXT"],
    ["provider_mapping_id", "ALTER TABLE execution_runs ADD COLUMN provider_mapping_id TEXT"],
    ["provider_binding_id", "ALTER TABLE execution_runs ADD COLUMN provider_binding_id TEXT"]
  ] as const) {
    if (!runColumns.has(name)) db.prepare(ddl).run();
  }
}

function ensureCapabilityCoreTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS capability_migrations (
      module_id TEXT NOT NULL,
      migration_id TEXT NOT NULL,
      version TEXT NOT NULL,
      applied_at TEXT NOT NULL,
      PRIMARY KEY (module_id, migration_id)
    );

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      source_module TEXT,
      project_id TEXT,
      work_item_id TEXT,
      artifact_id TEXT,
      review_item_id TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
      FOREIGN KEY (work_item_id) REFERENCES work_items(id) ON DELETE SET NULL,
      FOREIGN KEY (artifact_id) REFERENCES artifacts(id) ON DELETE SET NULL,
      FOREIGN KEY (review_item_id) REFERENCES review_items(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at);
    CREATE INDEX IF NOT EXISTS idx_events_project_id ON events(project_id);
    CREATE INDEX IF NOT EXISTS idx_events_source_module ON events(source_module);
  `);
}

function ensureProjectSlugColumn(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(projects)").all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === "slug")) {
    return;
  }

  db.prepare("ALTER TABLE projects ADD COLUMN slug TEXT").run();
  const projects = db.prepare("SELECT id, name FROM projects").all() as Array<{ id: string; name: string }>;
  const update = db.prepare("UPDATE projects SET slug = ? WHERE id = ?");
  for (const project of projects) {
    update.run(slugifyForMigration(project.name), project.id);
  }
}

function ensureProjectGoalColumn(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(projects)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "goal")) {
    db.prepare("ALTER TABLE projects ADD COLUMN goal TEXT").run();
  }
}

function ensureReviewItemsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS review_items (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE,
      ask_request_id TEXT,
      work_item_id TEXT,
      plan_id TEXT,
      project_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('open', 'approved', 'rejected', 'deferred')),
      decision_needed TEXT NOT NULL,
      recommendation TEXT,
      source_input TEXT NOT NULL,
      proposed_action TEXT NOT NULL,
      resolved_intent TEXT NOT NULL,
      confidence_label TEXT NOT NULL,
      confidence REAL NOT NULL,
      missing_fields TEXT NOT NULL DEFAULT '[]',
      context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      decided_at TEXT,
      decision_note TEXT,
      resulting_ask_request_id TEXT,
      FOREIGN KEY (ask_request_id) REFERENCES ask_requests(id) ON DELETE SET NULL,
      FOREIGN KEY (work_item_id) REFERENCES work_items(id) ON DELETE SET NULL,
      FOREIGN KEY (plan_id) REFERENCES execution_plans(id) ON DELETE SET NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
      FOREIGN KEY (resulting_ask_request_id) REFERENCES ask_requests(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_items_status ON review_items(status);
    CREATE INDEX IF NOT EXISTS idx_review_items_project_id ON review_items(project_id);
    CREATE INDEX IF NOT EXISTS idx_review_items_ask_request_id ON review_items(ask_request_id);
  `);
}

function ensureReviewItemSlugs(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(review_items)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "slug")) {
    db.prepare("ALTER TABLE review_items ADD COLUMN slug TEXT").run();
  }

  const rows = db
    .prepare("SELECT rowid, id, slug FROM review_items ORDER BY rowid ASC")
    .all() as Array<{ rowid: number; id: string; slug: string | null }>;
  const used = new Set(rows.map((row) => row.slug).filter((slug): slug is string => Boolean(slug)));
  const update = db.prepare("UPDATE review_items SET slug = ? WHERE id = ?");
  let nextNumber = nextReviewSlugNumber(used);

  for (const row of rows) {
    if (row.slug) {
      continue;
    }
    while (used.has(`R${nextNumber}`)) {
      nextNumber += 1;
    }
    const slug = `R${nextNumber}`;
    used.add(slug);
    update.run(slug, row.id);
  }

  db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_review_items_slug ON review_items(slug)").run();
}

function ensureReviewFeedbackTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS review_feedback (
      id TEXT PRIMARY KEY,
      review_id TEXT NOT NULL,
      review_slug TEXT NOT NULL,
      source_input TEXT,
      proposed_interpretation TEXT,
      feedback_type TEXT NOT NULL,
      raw_reply TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (review_id) REFERENCES review_items(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_review_feedback_review_id ON review_feedback(review_id);
  `);
}

function ensureAskFeedbackTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ask_feedback (
      id TEXT PRIMARY KEY,
      ask_request_id TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('up', 'down')),
      note TEXT,
      source_ingress TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ask_request_id) REFERENCES ask_requests(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ask_feedback_ask_request_id ON ask_feedback(ask_request_id);
    CREATE INDEX IF NOT EXISTS idx_ask_feedback_created_at ON ask_feedback(created_at);
  `);
}

function ensureIntelligenceJobsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS intelligence_jobs (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      operation_id TEXT NOT NULL,
      client_app TEXT NOT NULL,
      project_id TEXT,
      mission_id TEXT,
      request_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (
        status IN ('queued', 'running', 'completed', 'failed', 'blocked')
      ),
      selected_route TEXT,
      result_json TEXT,
      validation_json TEXT,
      usage_json TEXT,
      error_code TEXT,
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT,
      lease_token TEXT,
      lease_expires_at TEXT,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_intelligence_jobs_status ON intelligence_jobs(status);
    CREATE INDEX IF NOT EXISTS idx_intelligence_jobs_created_at ON intelligence_jobs(created_at);
  `);
}

/** Adds per-attempt fencing to databases created before parallel execution. */
function ensureIntelligenceJobLeaseTokenColumn(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(intelligence_jobs)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "lease_token")) {
    db.prepare("ALTER TABLE intelligence_jobs ADD COLUMN lease_token TEXT").run();
  }
}

/**
 * Renames the original `capability` column to `operation_id`. It always
 * stored the companion app's own request identifier (see
 * IntelligenceRequest.operationId), never an Arcadia routing capability —
 * the column name predates that distinction and was ambiguous against the
 * newer `capability` routing field carried inside `request_json`.
 */
function ensureIntelligenceJobOperationIdColumn(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(intelligence_jobs)").all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === "operation_id")) {
    return;
  }
  if (columns.some((column) => column.name === "capability")) {
    db.prepare("ALTER TABLE intelligence_jobs RENAME COLUMN capability TO operation_id").run();
  }
}

function ensureIntelligenceJobArtifactsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS intelligence_job_artifacts (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES intelligence_jobs(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      relative_path TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_intelligence_job_artifacts_job_id ON intelligence_job_artifacts(job_id);
  `);
}

/**
 * Adds nullable audio-specific columns to `intelligence_job_artifacts` for
 * `kind = 'audio'` artifacts (text-to-speech). Image artifacts leave them null,
 * just as audio artifacts leave `width`/`height` null. Additive and idempotent
 * (guarded by PRAGMA table_info), matching ensureIntelligenceJobOperationIdColumn.
 */
function ensureIntelligenceJobArtifactAudioColumns(db: Database.Database): void {
  const columns = db
    .prepare("PRAGMA table_info(intelligence_job_artifacts)")
    .all() as Array<{ name: string }>;
  const existing = new Set(columns.map((column) => column.name));
  const additions: Array<{ name: string; ddl: string }> = [
    { name: "format", ddl: "ALTER TABLE intelligence_job_artifacts ADD COLUMN format TEXT" },
    { name: "duration_seconds", ddl: "ALTER TABLE intelligence_job_artifacts ADD COLUMN duration_seconds REAL" },
    { name: "sample_rate_hz", ddl: "ALTER TABLE intelligence_job_artifacts ADD COLUMN sample_rate_hz INTEGER" },
    { name: "channels", ddl: "ALTER TABLE intelligence_job_artifacts ADD COLUMN channels INTEGER" },
  ];
  for (const addition of additions) {
    if (!existing.has(addition.name)) {
      db.prepare(addition.ddl).run();
    }
  }
}

/**
 * The Daily Orientation Packet's Context Ledger. Holds a small, curated set of
 * orientation facts (not tasks — see docs/plans/daily-orientation-packet).
 * `orientation_packets` is the once-per-local-day idempotency guard plus a
 * history of what was actually composed/sent.
 */
function ensureOrientationTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS orientation_entries (
      id TEXT PRIMARY KEY,
      entry_type TEXT NOT NULL CHECK (
        entry_type IN ('active_concern', 'standing_responsibility', 'time_bound', 'parked_idea')
      ),
      title TEXT NOT NULL,
      detail TEXT,
      area TEXT,
      project_id TEXT,
      priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'critical')),
      horizon TEXT NOT NULL CHECK (horizon IN ('now', 'soon', 'later', 'someday')),
      due_at TEXT,
      effort TEXT CHECK (effort IS NULL OR effort IN ('quick', 'short', 'session', 'project')),
      status TEXT NOT NULL CHECK (status IN ('active', 'confirmed', 'completed', 'dropped')),
      last_confirmed_at TEXT NOT NULL,
      asserted_at TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_orientation_entries_status ON orientation_entries(status);
    CREATE INDEX IF NOT EXISTS idx_orientation_entries_type ON orientation_entries(entry_type);
    CREATE INDEX IF NOT EXISTS idx_orientation_entries_due ON orientation_entries(due_at);

    CREATE TABLE IF NOT EXISTS orientation_packets (
      id TEXT PRIMARY KEY,
      local_date TEXT NOT NULL UNIQUE,
      body TEXT NOT NULL,
      entry_snapshot_json TEXT NOT NULL,
      discord_message_id TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

/**
 * Optional coarse effort sizing (quick|short|session|project) on the two
 * things the operator actually spends time on: Context Ledger entries and
 * Actions. Purely additive — every existing row keeps NULL and behaves
 * exactly as it did before. Fresh databases get the column (and its CHECK)
 * from the CREATE TABLE above / database/schema.sql; this backfills the
 * column onto databases created before effort existed.
 */
function ensureEffortColumns(db: Database.Database): void {
  const orientationColumns = new Set(
    (db.prepare("PRAGMA table_info(orientation_entries)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!orientationColumns.has("effort")) {
    db.prepare(
      "ALTER TABLE orientation_entries ADD COLUMN effort TEXT CHECK (effort IS NULL OR effort IN ('quick', 'short', 'session', 'project'))"
    ).run();
  }

  const workItemColumns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!workItemColumns.has("effort")) {
    db.prepare(
      "ALTER TABLE work_items ADD COLUMN effort TEXT CHECK (effort IS NULL OR effort IN ('quick', 'short', 'session', 'project'))"
    ).run();
  }
}

/**
 * The structured result of GTD's "clarify" step on an Action.
 *
 * `next_action` is NOT NULL, so a captured Action always holds *some* string —
 * usually the "Clarify the desired outcome…" placeholder. Rather than fight
 * that constraint (or keep mangling the text with `[GAP …]` prefixes, as the
 * dogfood pass had to), `clarification_status` becomes the source of truth for
 * whether an Action has a real next action. The remaining four columns hold the
 * rubric's output: which kind of gap blocks it, the single question whose answer
 * unblocks it, what justified the verdict, and how far to trust it.
 *
 * All five are nullable and purely additive: every pre-existing row keeps NULL
 * and behaves exactly as it did. NULL `clarification_status` means "never
 * evaluated", which is deliberately distinct from `unclarified` ("evaluated or
 * captured, and known to lack a concrete next action").
 * See docs/plans/clarification-pass.md.
 */
function ensureClarificationColumns(db: Database.Database): void {
  const existing = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );

  const additions = [
    {
      name: "clarification_status",
      ddl:
        "ALTER TABLE work_items ADD COLUMN clarification_status TEXT CHECK (clarification_status IS NULL OR " +
        "clarification_status IN ('unclarified', 'clarified', 'question_open'))"
    },
    {
      name: "gap_type",
      ddl:
        "ALTER TABLE work_items ADD COLUMN gap_type TEXT CHECK (gap_type IS NULL OR gap_type IN " +
        "('missing-decision', 'missing-external-input', 'missing-definition', 'missing-success-criteria'))"
    },
    { name: "open_question", ddl: "ALTER TABLE work_items ADD COLUMN open_question TEXT" },
    { name: "clarification_source", ddl: "ALTER TABLE work_items ADD COLUMN clarification_source TEXT" },
    {
      name: "confidence",
      ddl:
        "ALTER TABLE work_items ADD COLUMN confidence TEXT CHECK (confidence IS NULL OR " +
        "confidence IN ('high', 'medium', 'low'))"
    }
  ];

  for (const addition of additions) {
    if (!existing.has(addition.name)) {
      db.prepare(addition.ddl).run();
    }
  }
}

/**
 * Parent/child links between Actions, so a `missing-definition` decomposition
 * has somewhere real to live instead of living in prose.
 *
 * `ON DELETE SET NULL` rather than `CASCADE` on purpose: deleting a parent must
 * not silently destroy the children, which are independently captured work with
 * their own history. An orphaned child simply becomes a top-level Action again.
 *
 * SQLite permits a REFERENCES clause on ADD COLUMN only when the column
 * defaults to NULL, which is exactly what this is — purely additive, every
 * existing row keeps NULL and stays top-level.
 * See docs/plans/clarification-pass.md.
 */
function ensureParentWorkItemColumn(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(work_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );

  if (!columns.has("parent_work_item_id")) {
    db.prepare(
      "ALTER TABLE work_items ADD COLUMN parent_work_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL"
    ).run();
  }

  db.exec("CREATE INDEX IF NOT EXISTS idx_work_items_parent ON work_items(parent_work_item_id)");
}

/**
 * A stable external key tying a row back to the document that declared it.
 *
 * `docs sync` re-runs constantly, and matching an ingested row by title would
 * duplicate every entity the moment somebody rewords a heading — which is
 * exactly what a chatbot rewriting a plan does. The doc_ref is derived from
 * identifiers the protocol promises never change (`plan/<slug>#<action-id>`,
 * `decision/<slug>`, `plan/<slug>` for a milestone,
 * `log/<slug>#<date>--<title-slug>` for a mission Log entry), so a reworded plan
 * title updates a row instead of forking it.
 *
 * NULL means "not from a document" — every row Arcadia created itself through
 * `capture`, `work add-subtask`, the clarify loop, or `log add`. Ingestion only
 * ever touches rows carrying a doc_ref, so hand-captured work can never be
 * clobbered by a document that happens to describe something similar.
 *
 * The indexes are deliberately non-unique: a malformed pair of documents
 * claiming the same ref is a validation error reported per-file, not a write
 * that explodes mid-transaction.
 * See docs/plans/portfolio-docs-protocol.md.
 */
function ensureDocRefColumns(db: Database.Database): void {
  const targets = ["work_items", "milestones", "review_items", "mission_logs"];

  for (const table of targets) {
    const columns = new Set(
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name)
    );

    if (!columns.has("doc_ref")) {
      db.prepare(`ALTER TABLE ${table} ADD COLUMN doc_ref TEXT`).run();
    }

    db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_doc_ref ON ${table}(doc_ref)`);
  }
}

/**
 * The `depends_on` ordering a plan document declares, as edges rather than a
 * column, because an Action may depend on several others.
 *
 * The composite primary key is what makes ingestion idempotent: `docs sync`
 * re-runs constantly, and an edge is fully identified by its two endpoints, so
 * re-inserting one is a no-op instead of a duplicate. Both foreign keys cascade
 * because an edge to a deleted Action orders nothing.
 *
 * Only rows carrying a `doc_ref` are managed by ingestion, matching the rest of
 * the protocol: a dependency Arcadia recorded some other way is never removed
 * because a document failed to mention it.
 * See docs/plans/portfolio-docs-protocol.md.
 */
function ensureWorkItemDependencyTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS work_item_dependencies (
      work_item_id TEXT NOT NULL,
      depends_on_work_item_id TEXT NOT NULL,
      doc_ref TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (work_item_id, depends_on_work_item_id),
      FOREIGN KEY (work_item_id) REFERENCES work_items(id) ON DELETE CASCADE,
      FOREIGN KEY (depends_on_work_item_id) REFERENCES work_items(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_work_item_dependencies_depends_on
      ON work_item_dependencies(depends_on_work_item_id);
    CREATE INDEX IF NOT EXISTS idx_work_item_dependencies_doc_ref
      ON work_item_dependencies(doc_ref);
  `);
}

/**
 * One row per local day holding the operator's own one-line answer to "how
 * much time does today actually hold". Not a calendar and not a scheduler —
 * `note` is what they read back, and the two nullable numbers are the only
 * inputs the deterministic packet composer budgets against. NULL means
 * "unknown" (degrade to pre-capacity behavior), which is why neither number
 * carries a DEFAULT 0.
 */
function ensureDailyCapacityTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS orientation_daily_capacity (
      local_date TEXT PRIMARY KEY,
      note TEXT NOT NULL,
      session_blocks INTEGER,
      fragment_minutes INTEGER,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

/**
 * How the operator's time actually went, from two independent sources.
 *
 * `activity_events` is observed for free — one row per command, from any
 * surface. It is the only record that costs nothing to keep, so it is the
 * backbone of "when was I engaged". Deliberately carries no foreign keys: a
 * completed entry must not erase the history of having worked on it.
 *
 * `time_entries` is what the operator described in passing. Everything about
 * it is optional or approximate on purpose — started_at may be null, minutes
 * are rough — because a tracker that demands precision is a tracker that
 * stops being used by Wednesday.
 */
function ensureActivityTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_events (
      id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      local_date TEXT NOT NULL,
      surface TEXT NOT NULL,
      command TEXT NOT NULL,
      focus TEXT,
      entry_id TEXT,
      project_id TEXT,
      outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'error')),
      duration_ms INTEGER,
      error_code TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_activity_events_local_date ON activity_events(local_date);
    CREATE INDEX IF NOT EXISTS idx_activity_events_occurred_at ON activity_events(occurred_at);

    CREATE TABLE IF NOT EXISTS time_entries (
      id TEXT PRIMARY KEY,
      local_date TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      minutes INTEGER NOT NULL,
      description TEXT NOT NULL,
      focus TEXT,
      entry_id TEXT,
      project_id TEXT,
      area TEXT,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_time_entries_local_date ON time_entries(local_date);
  `);
  // A failed command's error code, so contention (SQLITE_BUSY, queue-revision
  // conflicts, dirty checkouts, stale preview fingerprints) can be counted
  // apart instead of reading as one undifferentiated "error".
  const activityColumns = new Set(
    (db.prepare("PRAGMA table_info(activity_events)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!activityColumns.has("error_code")) {
    db.prepare("ALTER TABLE activity_events ADD COLUMN error_code TEXT").run();
  }
}

/**
 * One row per time Arcadia resolved whether work could be dispatched from the
 * managed documents.
 *
 * The control documents are only worth their overhead if refusals are rare and
 * for good reasons, and that is not answerable from anecdote — it needs the
 * refusals counted and attributed to a field. Carries no foreign keys, on the
 * same reasoning as `activity_events`: finishing an Action must not erase the
 * record of how often dispatching it was blocked.
 */
function ensureDispatchEventsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dispatch_events (
      id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      local_date TEXT NOT NULL,
      command TEXT NOT NULL,
      project_id TEXT,
      project_slug TEXT,
      plan_slug TEXT,
      action_id TEXT,
      dispatchable INTEGER NOT NULL CHECK (dispatchable IN (0, 1)),
      blocker_count INTEGER NOT NULL,
      -- Distinct blocker fields, as a JSON string array; the tally reads this.
      blocker_fields TEXT NOT NULL,
      operator_question INTEGER NOT NULL CHECK (operator_question IN (0, 1))
    );
    CREATE INDEX IF NOT EXISTS idx_dispatch_events_occurred_at ON dispatch_events(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_dispatch_events_local_date ON dispatch_events(local_date);
  `);
}

function ensureBackBurnerItemsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS back_burner_items (
      id TEXT PRIMARY KEY,
      original_input TEXT NOT NULL,
      ingress_source TEXT NOT NULL,
      classification TEXT NOT NULL CHECK (
        classification IN (
          'ExecutionRequest',
          'ReviewResponse',
          'ClarificationResponse',
          'ArcadiaFeedback',
          'BugReport',
          'Idea',
          'Question',
          'IncubatingThought'
        )
      ),
      confidence REAL NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('incubating', 'opportunistic', 'promoted', 'archived')),
      suggested_next_step TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      promoted_at TEXT,
      promoted_work_item_id TEXT,
      FOREIGN KEY (promoted_work_item_id) REFERENCES work_items(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_back_burner_items_status ON back_burner_items(status);
    CREATE INDEX IF NOT EXISTS idx_back_burner_items_created_at ON back_burner_items(created_at);
  `);
}

/** Additive metadata for deterministic, read-time Back Burner resurfacing. */
function ensureBackBurnerSurfaceColumns(db: Database.Database): void {
  const existing = new Set(
    (db.prepare("PRAGMA table_info(back_burner_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  const additions = [
    { name: "surface_kind", ddl: "ALTER TABLE back_burner_items ADD COLUMN surface_kind TEXT CHECK (surface_kind IS NULL OR surface_kind IN ('manual', 'date', 'dependency', 'predicate'))" },
    { name: "surface_date", ddl: "ALTER TABLE back_burner_items ADD COLUMN surface_date TEXT" },
    { name: "surface_dependency_work_item_id", ddl: "ALTER TABLE back_burner_items ADD COLUMN surface_dependency_work_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL" },
    { name: "surface_dependency_status", ddl: "ALTER TABLE back_burner_items ADD COLUMN surface_dependency_status TEXT CHECK (surface_dependency_status IS NULL OR surface_dependency_status IN ('open', 'in_progress', 'done', 'blocked'))" },
    { name: "surface_predicate", ddl: "ALTER TABLE back_burner_items ADD COLUMN surface_predicate TEXT" },
    { name: "project_id", ddl: "ALTER TABLE back_burner_items ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL" },
    { name: "source_ref", ddl: "ALTER TABLE back_burner_items ADD COLUMN source_ref TEXT" },
    { name: "facet_tags_json", ddl: "ALTER TABLE back_burner_items ADD COLUMN facet_tags_json TEXT" }
  ];
  for (const addition of additions) {
    if (!existing.has(addition.name)) db.prepare(addition.ddl).run();
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_back_burner_items_project ON back_burner_items(project_id);
    CREATE INDEX IF NOT EXISTS idx_back_burner_items_surface_kind ON back_burner_items(surface_kind);
  `);
}

/**
 * Defect signals are the durable record `arcadia defect` writes: a Back Burner
 * item (the intake record every surface already lists) plus the deterministic
 * metadata triage needs. Kept beside the Back Burner tables rather than adding
 * defect-only columns to `back_burner_items`, so the general-purpose intake
 * table keeps one shape and defect state has one authoritative home.
 *
 * `fingerprint` is unique: the intake is idempotent, so an exact retry resolves
 * to the same row and merges its evidence instead of minting a second record.
 */
function ensureDefectSignalTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS defect_signals (
      id TEXT PRIMARY KEY,
      back_burner_item_id TEXT NOT NULL UNIQUE REFERENCES back_burner_items(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      source TEXT NOT NULL,
      fingerprint TEXT NOT NULL UNIQUE,
      repository_revision TEXT,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_defect_signals_project ON defect_signals(project_id);
  `);
}

/**
 * `arcadia learn` is deliberately a small, append-oriented store.  The Back
 * Burner row keeps the existing intake surface; these tables retain the exact
 * lesson text, versions, observations, and replay receipts after the hot Notes
 * cache no longer has room for it.
 */
function ensureLessonTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY,
      scope_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      back_burner_item_id TEXT UNIQUE REFERENCES back_burner_items(id) ON DELETE SET NULL,
      source_back_burner_item_id TEXT,
      current_version_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(scope_key, fingerprint)
    );
    CREATE TABLE IF NOT EXISTS lesson_versions (
      id TEXT PRIMARY KEY,
      lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE RESTRICT,
      version INTEGER NOT NULL,
      text TEXT NOT NULL,
      text_hash TEXT NOT NULL,
      keywords_json TEXT NOT NULL,
      provenance_kind TEXT NOT NULL CHECK (provenance_kind IN ('operator_statement', 'observation', 'inference', 'imported')),
      confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
      freshness TEXT NOT NULL CHECK (freshness IN ('current', 'stale', 'retracted', 'superseded')),
      repository_revision TEXT,
      source_ref TEXT,
      supersedes_version_id TEXT REFERENCES lesson_versions(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      UNIQUE(lesson_id, version)
    );
    CREATE TABLE IF NOT EXISTS lesson_evidence (
      id TEXT PRIMARY KEY,
      lesson_version_id TEXT NOT NULL REFERENCES lesson_versions(id) ON DELETE RESTRICT,
      evidence TEXT NOT NULL,
      evidence_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(lesson_version_id, evidence_hash)
    );
    CREATE TABLE IF NOT EXISTS lesson_observations (
      id TEXT PRIMARY KEY,
      lesson_version_id TEXT NOT NULL REFERENCES lesson_versions(id) ON DELETE RESTRICT,
      repository_revision TEXT,
      source_ref TEXT,
      observed_at TEXT NOT NULL,
      UNIQUE(lesson_version_id, repository_revision, source_ref)
    );
    CREATE TABLE IF NOT EXISTS lesson_receipts (
      id TEXT PRIMARY KEY,
      lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE RESTRICT,
      request_fingerprint TEXT NOT NULL UNIQUE,
      operation TEXT NOT NULL CHECK (operation IN ('capture', 'correct', 'import', 'restore', 'cache-maintain')),
      receipt_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lessons_scope ON lessons(scope_key, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_lesson_versions_lesson ON lesson_versions(lesson_id, version DESC);
    CREATE INDEX IF NOT EXISTS idx_lesson_versions_freshness ON lesson_versions(freshness);
  `);
  const columns = new Set((db.prepare("PRAGMA table_info(lessons)").all() as Array<{ name: string }>).map((column) => column.name));
  if (!columns.has("source_back_burner_item_id")) db.prepare("ALTER TABLE lessons ADD COLUMN source_back_burner_item_id TEXT").run();
  db.prepare("UPDATE lessons SET source_back_burner_item_id = back_burner_item_id WHERE source_back_burner_item_id IS NULL AND back_burner_item_id IS NOT NULL").run();
  // Lessons are exact scoped evidence. Their historical Back Burner projections
  // predate scope-safe Learn intake, so bind known Projects then redact every
  // projection; a Project deletion can otherwise expose raw text again.
  db.prepare(`UPDATE back_burner_items
    SET project_id = (SELECT p.id FROM projects p WHERE p.slug = substr(l.scope_key, 9))
    FROM lessons l
    WHERE back_burner_items.id = l.back_burner_item_id
      AND l.scope_key GLOB 'project:*'
      AND EXISTS (SELECT 1 FROM projects p WHERE p.slug = substr(l.scope_key, 9) AND p.id IS NOT back_burner_items.project_id)`).run();
  db.prepare(`UPDATE back_burner_items
    SET original_input = '[Scoped Learn lesson retained in the scoped lesson store.]',
        reason = 'Historical Learn projection redacted; search the scoped lesson store.',
        suggested_next_step = 'Search or correct the scoped lesson before acting.'
    WHERE id IN (SELECT back_burner_item_id FROM lessons WHERE scope_key GLOB 'project:*' AND back_burner_item_id IS NOT NULL)
      AND original_input <> '[Scoped Learn lesson retained in the scoped lesson store.]'`).run();
}

/**
 * Unlike the other managed-production tick tables (which are only ever read
 * back through the same writable connection that created them), this one is
 * also read through `arcadia production status`'s read-only connection --
 * which never runs migrations. For a workspace whose database is created
 * after this table shipped, `applyInitialSchema` running on every writable
 * open (starting with `initWorkspace` itself) guarantees it already exists by
 * the time any read-only open is possible. For a workspace whose database
 * predates it, the table may still be briefly absent until that workspace's
 * next writable open; `listOperatorEscalations` in `production/tick.ts`
 * treats "no such table" the same as a successful, empty query for exactly
 * that reason -- an unmigrated database and a migrated-but-empty one mean the
 * same thing to a reader (no escalation has been recorded).
 */
function ensureProductionOperatorEscalationsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS production_operator_escalations (
      action_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      remedy TEXT,
      first_detected_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
  `);
}

/**
 * The deterministic `recurrence` and `planning` intake flags an Ask carried, and
 * why an acknowledgement or duplicate created no question (`suppressed_reason`),
 * so a report can count each without parsing prose. Additive; old rows read 0 / NULL.
 */
function ensureAskRoutingColumns(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(ask_requests)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("recurrence_flag")) {
    db.prepare("ALTER TABLE ask_requests ADD COLUMN recurrence_flag INTEGER NOT NULL DEFAULT 0").run();
  }
  if (!columns.has("planning_flag")) {
    db.prepare("ALTER TABLE ask_requests ADD COLUMN planning_flag INTEGER NOT NULL DEFAULT 0").run();
  }
  if (!columns.has("suppressed_reason")) {
    db.prepare("ALTER TABLE ask_requests ADD COLUMN suppressed_reason TEXT").run();
  }
}

/**
 * `arcadia ask correct` links the Ask it replaces to the Ask that replaced it. Additive; deliberately no foreign keys
 * or cascades, so no deletion elsewhere can remove the record of a correction, and the legacy `ask_requests` rebuild
 * is never blocked by it.
 */
function ensureAskSupersessionsTable(db: Database.Database): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS ask_supersessions (
  id TEXT PRIMARY KEY,
  old_ask_request_id TEXT NOT NULL,
  new_ask_request_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  project_id TEXT,
  old_kind TEXT NOT NULL,
  old_record_id TEXT,
  new_kind TEXT NOT NULL,
  new_record_id TEXT,
  old_disposition TEXT NOT NULL,
  source TEXT NOT NULL,
  actor TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ask_supersessions_old ON ask_supersessions(old_ask_request_id);
CREATE INDEX IF NOT EXISTS idx_ask_supersessions_new ON ask_supersessions(new_ask_request_id);
  `);
}

/**
 * `confidence` is the label the deterministic rules gave an Ask when it was routed; `corrected_type` is what the
 * operator later said it was. Both nullable and additive: old rows read NULL, and nothing reads them to route.
 */
function ensureAskClassificationColumns(db: Database.Database): void {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(ask_requests)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columns.has("confidence")) {
    db.prepare("ALTER TABLE ask_requests ADD COLUMN confidence TEXT").run();
  }
  if (!columns.has("corrected_type")) {
    db.prepare("ALTER TABLE ask_requests ADD COLUMN corrected_type TEXT").run();
  }
}

/**
 * The claim an approval of a Decision holds while it turns the Decision into an Action (`review approve`). The Action
 * and its claim commit together, so a concurrent approval or a retry finds the claim instead of creating a second
 * Action. A lease bounds a crashed attempt. Additive, no foreign keys: the row is bookkeeping, never a record.
 */
function ensureReviewApprovalClaimsTable(db: Database.Database): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS review_approval_claims (
  review_item_id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  work_item_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  lease_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
  `);
}

/**
 * One row per operator correction of an Ask (`arcadia ask correct`, or an answer to an Ask question). The normalized
 * Ask text lives here, in the workspace database only, so an exact repeat of that text can be routed the same way
 * without a model. Additive, and deliberately no foreign keys or cascades: deleting or rebuilding an Ask never
 * removes what the operator taught Arcadia.
 */
function ensureAskCorrectionsTable(db: Database.Database): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS ask_corrections (
  id TEXT PRIMARY KEY,
  ask_request_id TEXT NOT NULL,
  normalized_text TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  predicted_type TEXT NOT NULL,
  corrected_type TEXT NOT NULL,
  corrected_project TEXT,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ask_corrections_hash ON ask_corrections(text_hash);
CREATE INDEX IF NOT EXISTS idx_ask_corrections_ask ON ask_corrections(ask_request_id);
  `);
}

function ensureAskRequestStewardshipColumn(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(ask_requests)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "stewardship_json")) {
    db.prepare("ALTER TABLE ask_requests ADD COLUMN stewardship_json TEXT").run();
  }
}

function ensureRequiresReviewCompatibility(db: Database.Database): void {
  repairLegacyRequiresReviewReferences(db);

  const tables = [
    "work_items",
    "execution_plans",
    "execution_plan_steps",
    "execution_runs",
    "execution_run_steps",
    "ask_requests"
  ];

  for (const table of tables) {
    const row = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) as { sql: string } | undefined;
    if (!row?.sql || row.sql.includes("'requires_review'")) {
      continue;
    }

    rebuildTableWithCurrentSchema(db, table);
  }

  repairLegacyRequiresReviewReferences(db);
}

function ensureOperatorAgnosticSchema(db: Database.Database): void {
  // Retire operator-named enum values and identifiers from earlier schemas so the
  // public data model carries no personal name. `needs_mark` collapses into the
  // equivalent `requires_review` value (they already rendered identically), the
  // `mark` executor becomes `operator`, and the `needs_mark` step column becomes
  // `needs_operator`. Existing rows are rewritten to valid values before the
  // CHECK constraints are tightened by rebuilding from the current schema.
  const valueUpdates: Array<{ table: string; column: string; from: string; to: string }> = [
    { table: "work_items", column: "queue", from: "needs_mark", to: "requires_review" },
    { table: "work_items", column: "work_classification", from: "needs_mark", to: "requires_review" },
    { table: "execution_plans", column: "status", from: "needs_mark", to: "requires_review" },
    { table: "execution_plan_steps", column: "status", from: "needs_mark", to: "requires_review" },
    { table: "execution_runs", column: "status", from: "needs_mark", to: "requires_review" },
    { table: "execution_run_steps", column: "status", from: "needs_mark", to: "requires_review" },
    { table: "ask_requests", column: "status", from: "needs_mark", to: "requires_review" },
    { table: "skill_definitions", column: "executor_type", from: "mark", to: "operator" },
    { table: "execution_plan_steps", column: "executor_type", from: "mark", to: "operator" }
  ];

  if (
    migrationColumnExists(db, "execution_plan_steps", "needs_mark") &&
    !migrationColumnExists(db, "execution_plan_steps", "needs_operator")
  ) {
    db.prepare("ALTER TABLE execution_plan_steps RENAME COLUMN needs_mark TO needs_operator").run();
  }

  // Rebuild tables whose stored CREATE TABLE still references a retired
  // identifier before touching row values: the current schema's CHECK
  // constraints reject the new values, and the old schema's CHECK
  // constraints reject the new values just as much as the old ones once
  // they're gone, so the value remap has to happen as part of the same
  // copy that swaps in the new table definition.
  const constrainedTables = [
    "work_items",
    "execution_plans",
    "execution_plan_steps",
    "execution_runs",
    "execution_run_steps",
    "ask_requests",
    "skill_definitions"
  ];
  const rebuiltTables = new Set<string>();
  for (const table of constrainedTables) {
    const row = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) as { sql: string } | undefined;
    if (!row?.sql) {
      continue;
    }
    if (row.sql.includes("'needs_mark'") || row.sql.includes("'mark'")) {
      const remaps = valueUpdates.filter((update) => update.table === table);
      rebuildTableWithCurrentSchema(db, table, remaps);
      rebuiltTables.add(table);
    }
  }

  for (const update of valueUpdates) {
    if (rebuiltTables.has(update.table)) {
      continue;
    }
    if (!migrationColumnExists(db, update.table, update.column)) {
      continue;
    }
    db.prepare(
      `UPDATE ${quoteIdentifier(update.table)} SET ${quoteIdentifier(update.column)} = ? WHERE ${quoteIdentifier(update.column)} = ?`
    ).run(update.to, update.from);
  }
}

function migrationColumnExists(db: Database.Database, table: string, column: string): boolean {
  const tableRow = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  if (!tableRow) {
    return false;
  }
  const columns = db.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all() as Array<{ name: string }>;
  return columns.some((entry) => entry.name === column);
}

function ensureExecutionRunWorkerColumns(db: Database.Database): void {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'execution_runs'")
    .get() as { sql: string } | undefined;

  if (row?.sql && !row.sql.includes("'pending_execution'")) {
    rebuildTableWithCurrentSchema(db, "execution_runs");
  }

  const columns = db.prepare("PRAGMA table_info(execution_runs)").all() as Array<{ name: string }>;
  const columnNames = new Set(columns.map((c) => c.name));

  if (!columnNames.has("pid")) {
    db.prepare("ALTER TABLE execution_runs ADD COLUMN pid INTEGER").run();
  }
  if (!columnNames.has("review_item_id")) {
    db.prepare("ALTER TABLE execution_runs ADD COLUMN review_item_id TEXT REFERENCES review_items(id) ON DELETE SET NULL").run();
  }
  if (!columnNames.has("executor_name")) {
    db.prepare("ALTER TABLE execution_runs ADD COLUMN executor_name TEXT").run();
  }
}

function ensureDecisionGatedPlanningColumns(db: Database.Database): void {
  const reviewColumns = new Set(
    (db.prepare("PRAGMA table_info(review_items)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!reviewColumns.has("artifact_id")) {
    db.prepare("ALTER TABLE review_items ADD COLUMN artifact_id TEXT REFERENCES artifacts(id) ON DELETE SET NULL").run();
  }
  if (!reviewColumns.has("codex_invocation_id")) {
    db.prepare("ALTER TABLE review_items ADD COLUMN codex_invocation_id TEXT REFERENCES codex_invocations(id) ON DELETE SET NULL").run();
  }

  const runColumns = new Set(
    (db.prepare("PRAGMA table_info(execution_runs)").all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!runColumns.has("retry_of_run_id")) {
    db.prepare("ALTER TABLE execution_runs ADD COLUMN retry_of_run_id TEXT REFERENCES execution_runs(id) ON DELETE SET NULL").run();
  }

  const duplicateRunDecisions = db.prepare(
    `SELECT review_item_id
     FROM execution_runs
     WHERE review_item_id IS NOT NULL
     GROUP BY review_item_id
     HAVING COUNT(*) > 1`
  ).all() as Array<{ review_item_id: string }>;
  for (const duplicate of duplicateRunDecisions) {
    const runs = db.prepare(
      `SELECT id FROM execution_runs
       WHERE review_item_id = ?
       ORDER BY created_at ASC, rowid ASC`
    ).all(duplicate.review_item_id) as Array<{ id: string }>;
    for (const run of runs.slice(1)) {
      db.prepare("UPDATE execution_runs SET review_item_id = NULL WHERE id = ?").run(run.id);
    }
    process.stderr.write(`Arcadia migration: preserved earliest Run link for Decision ${duplicate.review_item_id}.\n`);
  }

  const duplicateArtifactLinks = db.prepare(
    `SELECT run_id, artifact_id
     FROM run_artifacts
     GROUP BY run_id, artifact_id
     HAVING COUNT(*) > 1`
  ).all() as Array<{ run_id: string; artifact_id: string }>;
  for (const duplicate of duplicateArtifactLinks) {
    const links = db.prepare(
      `SELECT rowid FROM run_artifacts
       WHERE run_id = ? AND artifact_id = ?
       ORDER BY created_at ASC, rowid ASC`
    ).all(duplicate.run_id, duplicate.artifact_id) as Array<{ rowid: number }>;
    for (const link of links.slice(1)) {
      db.prepare("DELETE FROM run_artifacts WHERE rowid = ?").run(link.rowid);
    }
    process.stderr.write(`Arcadia migration: removed duplicate Artifact link for Run ${duplicate.run_id}.\n`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_review_items_artifact_id ON review_items(artifact_id);
    CREATE INDEX IF NOT EXISTS idx_review_items_codex_invocation_id ON review_items(codex_invocation_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_execution_runs_review_item_id_unique
      ON execution_runs(review_item_id) WHERE review_item_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_execution_runs_retry_of_run_id ON execution_runs(retry_of_run_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_run_artifacts_run_artifact_unique
      ON run_artifacts(run_id, artifact_id);
  `);
}

function repairLegacyRequiresReviewReferences(db: Database.Database): void {
  const rows = db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql LIKE '%__legacy_requires_review%'"
    )
    .all() as Array<{ name: string; sql: string }>;

  for (const row of rows) {
    rebuildTableWithCurrentSchema(db, row.name);
  }
}

function rebuildTableWithCurrentSchema(
  db: Database.Database,
  table: string,
  valueRemaps: Array<{ column: string; from: string; to: string }> = []
): void {
  const schema = readInitialSchema();
  const tempTable = `${table}__requires_review_rebuild`;
  const createStatement = createStatementForTableName(extractCreateTableStatement(schema, table), table, tempTable);
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  const columnNames = columns.map((column) => column.name);
  const quotedColumns = columnNames.map((column) => `"${column}"`).join(", ");
  const selectColumns = columnNames
    .map((column) => {
      const remap = valueRemaps.find((entry) => entry.column === column);
      if (!remap) {
        return `"${column}"`;
      }
      return `CASE WHEN "${column}" = '${remap.from}' THEN '${remap.to}' ELSE "${column}" END AS "${column}"`;
    })
    .join(", ");

  db.exec("PRAGMA foreign_keys = OFF");
  try {
    db.transaction(() => {
      db.prepare(`DROP TABLE IF EXISTS ${quoteIdentifier(tempTable)}`).run();
      db.exec(createStatement);
      db.prepare(`INSERT INTO ${quoteIdentifier(tempTable)} (${quotedColumns}) SELECT ${selectColumns} FROM ${quoteIdentifier(table)}`).run();
      db.prepare(`DROP TABLE ${quoteIdentifier(table)}`).run();
      db.prepare(`ALTER TABLE ${quoteIdentifier(tempTable)} RENAME TO ${quoteIdentifier(table)}`).run();
    })();
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

function extractCreateTableStatement(schema: string, table: string): string {
  const pattern = new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\n\\);`);
  const match = schema.match(pattern);
  if (!match) {
    throw new Error(`Could not find CREATE TABLE statement for ${table}`);
  }

  return match[0];
}

function createStatementForTableName(statement: string, table: string, replacement: string): string {
  return statement.replace(
    new RegExp(`CREATE TABLE IF NOT EXISTS ${escapeRegExp(table)}\\b`),
    `CREATE TABLE ${quoteIdentifier(replacement)}`
  );
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function nextReviewSlugNumber(slugs: Set<string>): number {
  let highest = 0;
  for (const slug of slugs) {
    const match = /^R(\d+)$/i.exec(slug);
    if (match?.[1]) {
      highest = Math.max(highest, Number(match[1]));
    }
  }
  return highest + 1;
}

function slugifyForMigration(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return slug || "project";
}
