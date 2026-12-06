import { sessionProbeNoncePath } from "../src/sessions/sessionProbeCommand.js";
import { execFileSync } from "node:child_process";
import { runReviewRequiredCommand } from "../src/commands/review.js";
import { runWorkPlanCommand } from "../src/commands/work.js";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectIdentityBlock } from "./helpers/identityBlock.js";
import type Database from "better-sqlite3";
import defaultAdapters from "../config/defaults/provider-adapters.json" with { type: "json" };
import type { CapacityAdmissionDecision, ProviderCapacityObservation } from "../src/codingAgents/capacity.js";
import type { ProviderAdapterRegistry } from "../src/codingAgents/providerAdapters.js";
import { renderProductionStatusSuccess, runProductionStatusCommand } from "../src/commands/production.js";
import { withDatabase, withReadOnlyDatabase } from "../src/db/connection.js";
import { operatorHeldEscalation } from "../src/production/terminalCandidates.js";
import {
  createCodexInvocation,
  createReviewItem,
  getProjectBySlug,
  getWorkItemByDocRef,
  upsertProject,
  upsertProjectMetadata,
  updateReviewItemStatus
} from "../src/db/repositories.js";
import { buildAgentQueue } from "../src/dispatch/queue.js";
import * as discoverModule from "../src/docs/discover.js";
import { syncProjectDocs } from "../src/docs/sync.js";
import { packetSha256 } from "../src/execution/planningAuthorization.js";
import type { CodingAgentProfile } from "../src/intent/registries.js";
import {
  activateProduction,
  deactivateProduction,
  fingerprintProductionScope,
  MECHANICAL_TRANSITIONS,
  normalizeProductionScope,
  PRODUCTION_CONTROL_DEADLINES,
  readDayGrantEvidence,
  SIGN_IN_ESCALATION_EXITS,
  SIGN_IN_ESCALATION_MS,
  SIGN_IN_FAILURE_HOLD_MS,
  type ProductionScope
} from "../src/production/policy.js";
import { isFailedBatch } from "../src/operatorActions/startRunDayGrant.js";
import {
  ensureProductionTickTables,
  runManagedProductionTick,
  resetProductionRepairBudget,
  listRecentBaseBranchAdvances,
  listLaunchBlockers,
  recordSpendLaunchBlocker,
  listOperatorEscalations,
  countScopeEscalations,
  listProductionAttemptTokens,
  BASE_BRANCH_OBSERVATION_FAILURE_RETRY_MS
} from "../src/production/tick.js";
import { listPendingAgentAskNotifications, listUnsettledAgentAskProposals } from "../src/ask/settlement.js";
import {
  ADMISSION_REFUSAL_MIN_MS,
  ADMISSION_REFUSAL_MIN_TICKS,
  listOpenRedAlerts,
  observeAdmission,
  observeReconcileFailure,
  observeReconcileSuccess,
  safelyRaiseRedAlerts
} from "../src/production/redAlerts.js";
import BetterSqlite3 from "better-sqlite3";
import { sessionLogPath } from "../src/sessions/sessionRecording.js";
import { recordClearProbeEvidence } from "./helpers/sessionProbeEvidence.js";
import { resolveSessionTimeLimitMs } from "../src/production/sessionLifetime.js";
import { getRepositoryLease, reserveAgentWorktree, systemTmux, type TmuxAdapter } from "../src/sessions/index.js";
import { getSessionExitReceipt } from "../src/sessions/reconciliation.js";
import { renderSessionRetireHandoffSuccess, runSessionRetireHandoffCommand } from "../src/commands/handoffRetirement.js";
import { applyHandoffRetirement, previewHandoffRetirement } from "../src/sessions/handoffRetirement.js";
import { checkStaleBase, criteriaNamedFiles } from "../src/sessions/staleBaseHandoff.js";
import { evaluateDraftOnlyCandidate } from "../src/sessions/draftOnlyCandidate.js";
import { getSchedulingProject } from "../src/scheduling/store.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";
import { workItemInputRevision } from "../src/sessions/packetInputRevision.js";
import { PRESERVATION_RECHECK_CAP_MS } from "../src/sessions/transportHeartbeat.js";
import { preservationTransportReady, processPreservationRequests, refreshPreservationHeartbeat } from "../src/sessions/preservationTransport.js";
import { probeWorkerCapability } from "../src/production/sessionCapability.js";
import { resolvePacketLifecycle } from "../src/sessions/packetLifecycle.js";
import { useSyncTerminalProofs } from "./helpers/syncTerminalProofs.js";

// The landing proof runs in the background in production (#3264); a single-threaded fixture answers it at once.
useSyncTerminalProofs();

const roots: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const profiles: CodingAgentProfile[] = [profile("claude_build", "claude-code-cli")];
const adapters = defaultAdapters as ProviderAdapterRegistry;

class FakeTmux implements TmuxAdapter {
  isAvailable = true;
  failLaunch = false;
  live = new Set<string>();
  launches: Array<{ name: string; cwd: string; command: string; args: string[] }> = [];
  /** Fixture-controlled pane content per Session; capturePane returns "" for any name not present here. */
  paneOutput = new Map<string, string>();
  /** When true, capturePane returns null (a failed/unavailable capture) for every Session. */
  failCapture = false;
  available() {
    return this.isAvailable;
  }
  hasSession(name: string) {
    return this.live.has(name);
  }
  launch(input: { name: string; cwd: string; command: string; args: string[] }) {
    if (this.failLaunch) throw new Error("synthetic spawn failure");
    this.launches.push(input);
    this.live.add(input.name);
  }
  capturePane(name: string) {
    if (this.failCapture) return null;
    return this.paneOutput.get(name) ?? "";
  }
  /** Sessions ended through `killSession` (the bounded-lifetime guard), in order. */
  killed: string[] = [];
  /** When true, killSession is a no-op that leaves the Session alive (a failed kill). */
  failKill = false;
  killSession(name: string) {
    this.killed.push(name);
    if (!this.failKill) this.live.delete(name);
  }
}

const productionScope: ProductionScope = normalizeProductionScope({
  intent: "Prove the continuous worker tick.",
  projects: ["test-project"],
  plans: ["test-project/copy-proof"],
  actions: ["test-project/define-contract", "test-project/second-action"],
  providers: ["claude-code-cli"],
  maxConcurrentSessions: 10,
  mechanicalTransitions: ["acceptance", "pointer"]
});

function activatePolicy(fixture: ReturnType<typeof preparedFixture>, requestId = "policy-grant-1") {
  return withDatabase(fixture.workspace, (db) =>
    activateProduction(db, {
      requestId,
      scope: productionScope,
      scopeFingerprint: fingerprintProductionScope(productionScope),
      grantedBy: "operator"
    })
  );
}

function provenCapacity(): CapacityAdmissionDecision {
  return {
    providerId: "claude-code-cli",
    admitted: true,
    code: null,
    reason: "claude-code-cli reported included allowance.",
    unattendedProof: true,
    retryAfter: null,
    refreshRequired: false,
    receipt: {
      version: 1,
      providerId: "claude-code-cli",
      providerLabel: "claude-code-cli",
      profiles: [],
      accountScope: "test",
      source: "codex_app_server",
      evidence: "simulated",
      unattended: true,
      observedAt: "2026-08-30T12:00:00.000Z",
      observedAgeMs: 0,
      expiresAt: null,
      confidence: "observed",
      freshness: "fresh",
      usagePolicy: "included",
      usagePolicyReason: "test fixture",
      windows: [{ label: "5h", usedPercentage: 10, remainingPercentage: 90, resetsAt: null }],
      nextResetAt: null,
      unsupported: [],
      availability: "available",
      telemetry: "test fixture"
    }
  };
}

function fixtureCapacityObservation(): ProviderCapacityObservation {
  return { generatedAt: "2026-08-30T12:34:56.000Z", providers: [provenCapacity()] };
}

describe("runManagedProductionTick", () => {
  it("does nothing when managed production is Inactive", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );

    expect(result.policyActive).toBe(false);
    expect(result.projects[0]?.launch).toBeNull();
    expect(tmux.launches).toHaveLength(0);
  });

  it("re-stamps the transport heartbeat between per-Project steps so a long blocking tick cannot starve it", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    const heartbeat = vi.fn();

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, heartbeat, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );

    expect(result.projects).toHaveLength(1);
    expect(heartbeat.mock.calls.length).toBeGreaterThanOrEqual(result.projects.length * 3);
    expect(tmux.launches).toHaveLength(0);
  });

  it("admits and launches the next eligible Action under the standing policy with no operator click", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    expect(result.policyActive).toBe(true);
    const project = result.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(project.launch?.outcome).toBe("launched");
    expect(project.launch?.actionKey).toBe("test-project/define-contract");
    expect(tmux.launches).toHaveLength(1);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))).not.toBeNull();
  });

  describe("Action-level scope selection (Issue #1512)", () => {
    function activateActions(fixture: ReturnType<typeof preparedFixture>, actions: string[]) {
      const scope = normalizeProductionScope({ ...productionScope, actions });
      withDatabase(fixture.workspace, (db) => activateProduction(db, {
        requestId: `policy-grant-${actions.join("-").replaceAll("/", "_")}`,
        scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator"
      }));
    }
    function tickOnce(fixture: ReturnType<typeof preparedFixture>, tmux: FakeTmux, log = vi.fn()) {
      const result = withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: fixture.now, log,
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
      }));
      return { launch: result.projects.find((entry) => entry.projectSlug === "test-project")?.launch, log };
    }
    const invocationsFor = (fixture: ReturnType<typeof preparedFixture>, actionId: string) =>
      withReadOnlyDatabase(fixture.workspace, (db) => (db.prepare(
        "SELECT COUNT(*) AS n FROM codex_invocations WHERE work_item_id = ?"
      ).get(getWorkItemByDocRef(db, `plan/copy-proof#${actionId}`)!.id) as { n: number }).n);

    it("launches the first in-scope queued Action and never prepares or escalates an out-of-scope queue head", () => {
      // Queue [define-contract (ready, no packet: planning_required), second-action (ready, packet approved)];
      // the scope names only second-action.
      const fixture = preparedFixture({ secondAction: true, skipPacket: true });
      const tmux = new FakeTmux();
      activateActions(fixture, ["test-project/second-action"]);

      const { launch, log } = tickOnce(fixture, tmux);

      expect(launch).toMatchObject({ outcome: "launched", actionKey: "test-project/second-action" });
      expect(tmux.launches).toHaveLength(1);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/Scheduler pointed test-project at second-action \(was define-contract\)/));
      expect(readFileSync(path.join(fixture.repo, "PROJECT.md"), "utf8")).toContain("current_action: second-action");
      expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/define-contract.*(planning|Escalated)|Automatically/));
      expect(invocationsFor(fixture, "define-contract")).toBe(0);
      expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
    });

    // Pointer moves past a held Action: the probe holds define-contract with `kind` (and, for a local cause, 3/3 Action-local
    // repair attempts), moves the scope to second-action, and reads the hold row back before and after the tick.
    const pointerPastHeldProbe = (kind: string, localCause = false) => {
      const fixture = preparedFixture({ secondAction: true, skipPacket: true });
      const tmux = new FakeTmux();
      activateActions(fixture, ["test-project/define-contract", "test-project/second-action"]);
      withDatabase(fixture.workspace, (db) => {
        ensureProductionTickTables(db);
        db.prepare(
          `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
             VALUES ('test-project/define-contract', ?, 'held', 'operator resets it', ?, ?)`
        ).run(kind, fixture.now.toISOString(), fixture.now.toISOString());
        if (localCause) db.prepare(
          `INSERT INTO production_repair_attempts (action_key, attempts, last_error, last_attempt_at, updated_at, local_attempts)
             VALUES ('test-project/define-contract', 3, 'e', ?, ?, 3)`
        ).run(fixture.now.toISOString(), fixture.now.toISOString());
      });
      const holdRow = () => withReadOnlyDatabase(fixture.workspace, (db) => db.prepare(
        "SELECT kind FROM production_operator_escalations WHERE action_key = 'test-project/define-contract'").get());
      const before = holdRow();
      const { launch } = tickOnce(fixture, tmux);
      return { launch, before, after: holdRow(), tmuxLaunches: tmux.launches.length };
    };

    // Precondition and control: the probe's setup works. The independent Action launches, and a review-repair hold (kept by the
    // prune by design) survives the pointer move. Without this passing test, the failing-first tests below could pass on a broken setup.
    it("precondition: the probe records the hold and 3/3 Action-local attempts, launches the independent Action, and a review-repair hold survives", () => {
      const probe = pointerPastHeldProbe("review_repair_gated", true);
      expect(probe.before).toEqual({ kind: "review_repair_gated" });
      expect(probe.launch).toMatchObject({ outcome: "launched", actionKey: "test-project/second-action" });
      expect(probe.tmuxLaunches).toBe(1);
      expect(probe.after).toEqual({ kind: "review_repair_gated" });
    });

    // Decision 0223 D1 (Issue #2545): pruneStaleOperatorEscalations keeps the Action-local held classes on a non-current Action, so the
    // no-relaunch guard (Issue #1613) survives the pointer moving on without an operator reset.
    it("keeps an Action-local hold on the Action the pointer moved past (Decision 0223 D1: held, not pruned)", () => {
      const probe = pointerPastHeldProbe("completion_loopback_denied");
      expect(probe.launch).toMatchObject({ outcome: "launched", actionKey: "test-project/second-action" });
      expect(probe.after).toEqual({ kind: "completion_loopback_denied" });
    });

    // The Action-local repair budget, with its 3/3 local counters, is held too (Issue #2545).
    it("keeps an Action-local repair_budget_exhausted hold, with its 3/3 local counters, on the Action the pointer moved past", () => {
      const probe = pointerPastHeldProbe("repair_budget_exhausted", true);
      expect(probe.launch).toMatchObject({ outcome: "launched", actionKey: "test-project/second-action" });
      expect(probe.after).toEqual({ kind: "repair_budget_exhausted" });
    });

    // Issue #2545 negative control: a repair_budget_exhausted row with no Action-local attempts recorded has a global (or unknown)
    // cause, which fails safe to a run-wide stop, so it is not an Action-local hold and the pointer moving on still prunes it.
    it("prunes a global-cause repair_budget_exhausted row on the Action the pointer moved past (not a held class)", () => {
      // The run-wide stop still applies: nothing launches. Only the stale row for the moved-past Action goes.
      const probe = pointerPastHeldProbe("repair_budget_exhausted", false);
      expect(probe.tmuxLaunches).toBe(0);
      expect(probe.after).toBeUndefined();
    });

    it("skips an out-of-scope pointer it cannot re-point: no launch, no packet, no escalation", () => {
      const fixture = preparedFixture({ skipPacket: true });
      const tmux = new FakeTmux();
      // A stale escalation for the out-of-scope Action is pruned, not kept.
      withDatabase(fixture.workspace, (db) => db.prepare(
        `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
           VALUES ('test-project/define-contract', 'build_packet_approval_pending', 'stale', 'remedy', ?, ?)`
      ).run(fixture.now.toISOString(), fixture.now.toISOString()));
      // So is one left over for another, no longer current Action (ordinary staleness rule).
      withDatabase(fixture.workspace, (db) => db.prepare(
        `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
           VALUES ('test-project/old-action', 'repair_budget_exhausted', 'stale', 'remedy', ?, ?)`
      ).run(fixture.now.toISOString(), fixture.now.toISOString()));
      activateActions(fixture, ["test-project/not-in-this-plan"]);

      const { launch, log } = tickOnce(fixture, tmux);

      expect(launch).toMatchObject({ attempted: false, outcome: "skipped", actionKey: null });
      expect(launch?.reason).toContain("outside the Active production scope");
      expect(tmux.launches).toHaveLength(0);
      expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/Scheduler pointed|Automatically|Escalated/));
      expect(invocationsFor(fixture, "define-contract")).toBe(0);
      expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
      expect(readFileSync(path.join(fixture.repo, "PROJECT.md"), "utf8")).toContain("current_action: define-contract");
    });

    it("pings once per policy revision when every in-scope Action is done and the pointer is out of scope", () => {
      const fixture = preparedFixture({ secondAction: true, skipPacket: true });
      const tmux = new FakeTmux();
      const planPath = path.join(fixture.repo, "docs", "plans", "copy-proof.md");
      const plan = readFileSync(planPath, "utf8");
      const marker = "  - id: second-action";
      const at = plan.indexOf(marker);
      writeFileSync(planPath, plan.slice(0, at) + plan.slice(at).replace("status: open", "status: done"));
      activateActions(fixture, ["test-project/second-action"]);
      const pings = () => withReadOnlyDatabase(fixture.workspace, (db) =>
        db.prepare("SELECT message, kind FROM operator_pings WHERE message LIKE 'Production scope complete%'").all()) as Array<{ message: string; kind: string }>;

      const { launch } = tickOnce(fixture, tmux);
      tickOnce(fixture, tmux);

      expect(launch).toMatchObject({ outcome: "skipped", actionKey: null });
      expect(pings()).toHaveLength(1);
      expect(pings()[0].kind).toBe("attention");
      expect(pings()[0].message).toContain("1 merged");
    });

    it("announces scope complete once when the Plan's last in-scope Action merged and the Plan has no current_action (Issue #2273)", () => {
      const fixture = preparedFixture({ secondAction: true, skipPacket: true });
      const tmux = new FakeTmux();
      // The finished-Plan shape: every Action done, the Plan complete, no pointer in PROJECT.md or the Plan.
      const planPath = path.join(fixture.repo, "docs", "plans", "copy-proof.md");
      writeFileSync(planPath, readFileSync(planPath, "utf8").replaceAll("status: open", "status: done")
        .replace("status: active", "status: complete").replace("current_action: define-contract\n", ""));
      const projectPath = path.join(fixture.repo, "PROJECT.md");
      writeFileSync(projectPath, readFileSync(projectPath, "utf8").replace("current_action: define-contract\n", ""));
      activateActions(fixture, ["test-project/define-contract", "test-project/second-action"]);
      const events = () => withReadOnlyDatabase(fixture.workspace, (db) =>
        db.prepare("SELECT payload_json FROM events WHERE event_type = 'managed_production.scope_complete'").all()) as Array<{ payload_json: string }>;
      const pings = () => withReadOnlyDatabase(fixture.workspace, (db) =>
        db.prepare("SELECT message, kind FROM operator_pings WHERE message LIKE 'Production scope complete%'").all()) as Array<{ message: string; kind: string }>;

      tickOnce(fixture, tmux);
      tickOnce(fixture, tmux);

      expect(tmux.launches).toHaveLength(0);
      expect(events()).toHaveLength(1);
      expect(JSON.parse(events()[0].payload_json)).toMatchObject({ projectSlug: "test-project", merged: 2, escalated: 0 });
      expect(pings()).toHaveLength(1);
      expect(pings()[0].message).toContain("2 merged");
      // The day-grant evidence reads that event as the batch's scope-complete record (a clean batch, not a failed one).
      const evidence = withReadOnlyDatabase(fixture.workspace, (db) => readDayGrantEvidence(db, "1970-01-01T00:00:00.000Z"));
      const scoped = evidence.activations.at(-1)!;
      expect(scoped.scopeComplete).toEqual({ merged: 2, escalated: 0 });
      expect(isFailedBatch({ admitted: 1, scopeComplete: scoped.scopeComplete })).toBe(false);
    });

    // Issues #2941 and #2891, Decision 0282 A: an escalation resolved in the run (its Action merged, the row not yet pruned) or
    // recorded while production was Off must not make an honest run read as a failed batch. Day-grant evidence reads it back.
    it.each(["required_checks_failed", "awaiting_independent_verdicts", "repair_budget_exhausted"])(
      "does not count a %s escalation on a done in-scope Action as a failed batch (Issues #2941, #2891)",
      (kind) => {
        const fixture = preparedFixture({ secondAction: true, skipPacket: true });
        const tmux = new FakeTmux();
        const planPath = path.join(fixture.repo, "docs", "plans", "copy-proof.md");
        writeFileSync(planPath, readFileSync(planPath, "utf8").replaceAll("status: open", "status: done")
          .replace("status: active", "status: complete").replace("current_action: define-contract\n", ""));
        const projectPath = path.join(fixture.repo, "PROJECT.md");
        writeFileSync(projectPath, readFileSync(projectPath, "utf8").replace("current_action: define-contract\n", ""));
        activateActions(fixture, ["test-project/define-contract", "test-project/second-action"]);
        // The run raised an escalation on an Action that then merged: the row is still there when the tick announces scope complete.
        withDatabase(fixture.workspace, (db) => db.prepare(
          `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
             VALUES ('test-project/define-contract', ?, 'raised and resolved in the run', 'remedy', ?, ?)`
        ).run(kind, fixture.now.toISOString(), fixture.now.toISOString()));

        tickOnce(fixture, tmux);

        const payloads = withReadOnlyDatabase(fixture.workspace, (db) =>
          db.prepare("SELECT payload_json FROM events WHERE event_type = 'managed_production.scope_complete'").all()) as Array<{ payload_json: string }>;
        expect(payloads).toHaveLength(1);
        expect(JSON.parse(payloads[0].payload_json)).toMatchObject({ projectSlug: "test-project", merged: 2, escalated: 0, escalatedResolved: 1 });
        const evidence = withReadOnlyDatabase(fixture.workspace, (db) => readDayGrantEvidence(db, "1970-01-01T00:00:00.000Z"));
        const scoped = evidence.activations.at(-1)!;
        expect(scoped.scopeComplete).toEqual({ merged: 2, escalated: 0 });
        expect(isFailedBatch({ admitted: 1, scopeComplete: scoped.scopeComplete })).toBe(false);
      }
    );

    it("counts only unresolved in-scope escalations: done Actions and out-of-scope rows are not failures (Issues #2941, #2891)", () => {
      const scope = ["p/a", "p/b", "p/c"];
      const done = new Set(["p/a", "p/b"]);
      // Resolved in-run (a, b done) is evidence only; the unresolved in-scope row (c, not done) still fails the batch.
      expect(countScopeEscalations(["p/a", "p/b", "p/c", "other/x"], scope, done)).toEqual({ escalated: 1, escalatedResolved: 2 });
      expect(countScopeEscalations(["p/a"], scope, done)).toEqual({ escalated: 0, escalatedResolved: 1 });
      expect(countScopeEscalations([], scope, done)).toEqual({ escalated: 0, escalatedResolved: 0 });
      // The failed-batch test reads the count the event carries: unresolved fails, resolved-only is clean.
      expect(isFailedBatch({ admitted: 1, scopeComplete: { merged: 3, ...countScopeEscalations(["p/c"], scope, done) } })).toBe(true);
      expect(isFailedBatch({ admitted: 1, scopeComplete: { merged: 3, ...countScopeEscalations(["p/a", "p/b"], scope, done) } })).toBe(false);
    });

    it("announces nothing for a finished Plan while an in-scope Action is still open (Issue #2273)", () => {
      const fixture = preparedFixture({ secondAction: true, skipPacket: true });
      const tmux = new FakeTmux();
      const planPath = path.join(fixture.repo, "docs", "plans", "copy-proof.md");
      writeFileSync(planPath, readFileSync(planPath, "utf8").replace("current_action: define-contract\n", ""));
      const projectPath = path.join(fixture.repo, "PROJECT.md");
      writeFileSync(projectPath, readFileSync(projectPath, "utf8").replace("current_action: define-contract\n", ""));
      activateActions(fixture, ["test-project/define-contract", "test-project/second-action"]);

      tickOnce(fixture, tmux);

      expect(withReadOnlyDatabase(fixture.workspace, (db) =>
        db.prepare("SELECT COUNT(*) AS n FROM events WHERE event_type = 'managed_production.scope_complete'").get())).toEqual({ n: 0 });
    });

    it.each(["repair_budget_exhausted", "operator_gate_pending", "environment_wall"])(
      "keeps an operator-actionable %s escalation for an out-of-scope pointer Action",
      (kind) => {
        const fixture = preparedFixture({ skipPacket: true });
        const tmux = new FakeTmux();
        withDatabase(fixture.workspace, (db) => {
          ensureProductionTickTables(db);
          db.prepare(
            `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
               VALUES ('test-project/define-contract', ?, 'needs the operator', 'remedy', ?, ?)`
          ).run(kind, fixture.now.toISOString(), fixture.now.toISOString());
        });
        activateActions(fixture, ["test-project/not-in-this-plan"]);

        const { launch } = tickOnce(fixture, tmux);

        expect(launch).toMatchObject({ outcome: "skipped", actionKey: null });
        expect(tmux.launches).toHaveLength(0);
        expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db)))
          .toEqual([expect.objectContaining({ actionKey: "test-project/define-contract", kind })]);
      }
    );
  });

  it("stops unchanged resumed Sessions at the existing repair budget, preserving their candidate", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
    }));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    writeFileSync(path.join(first.worktree_path, "partial.txt"), "first step only\n");
    git(first.worktree_path, ["add", "partial.txt"]);
    git(first.worktree_path, ["commit", "-m", "Partial first Session"]);
    const revision = git(first.worktree_path, ["rev-parse", "HEAD"]).trim();
    tmux.live.delete(first.tmux_session_name);
    tick();
    for (let attempt = 0; attempt < PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction; attempt++) {
      expect(tick().projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
      const resumed = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
      expect(resumed.worktree_path).toBe(first.worktree_path);
      tmux.live.delete(resumed.tmux_session_name);
      tick();
    }
    const result = tick();
    expect(result.projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("repair_budget_exhausted");
    expect(tmux.launches).toHaveLength(1 + PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction);
    expect(git(first.worktree_path, ["rev-parse", "HEAD"]).trim()).toBe(revision);
    expect(readFileSync(path.join(first.worktree_path, "partial.txt"), "utf8")).toBe("first step only\n");
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db)))
      .toEqual(expect.arrayContaining([expect.objectContaining({kind: "repair_budget_exhausted"})]));
    // Further ticks neither spend another Session nor lose the retained candidate.
    tick();
    expect(tmux.launches).toHaveLength(1 + PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction);
  });

  it("rolls terminal reconciliation back if retry accounting fails, then records the exit exactly once", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
    }));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    writeFileSync(path.join(first.worktree_path, "partial.txt"), "first step\n");
    git(first.worktree_path, ["add", "partial.txt"]);
    git(first.worktree_path, ["commit", "-m", "Partial progress"]);
    tmux.live.delete(first.tmux_session_name); tick(); tick();
    const resumed = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    tmux.live.delete(resumed.tmux_session_name);
    withDatabase(fixture.workspace, (db) => db.exec(`CREATE TRIGGER fail_retry_accounting
      BEFORE INSERT ON production_repair_attempts BEGIN SELECT RAISE(ABORT, 'simulated accounting failure'); END`));
    tick();
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))?.id).toBe(resumed.id);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getSessionExitReceipt(db, resumed.id))).toBeNull();
    withDatabase(fixture.workspace, (db) => db.exec("DROP TRIGGER fail_retry_accounting"));
    tick();
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getSessionExitReceipt(db, resumed.id))?.outcome).toBe("incomplete_resumable");
    tick();
    expect(withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT attempts FROM production_repair_attempts WHERE action_key = ?")
        .get("test-project/define-contract"))).toEqual({attempts: 1});
  });

  it("refuses before launch, spending nothing, when the Session capability preflight names a wall (A12)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: () => [{ wallClass: "workspace_write", evidence: "attempt to write a readonly database", remedy: "Grant workspace write." }]
    }));
    const first = tick().projects.find((p) => p.projectSlug === "test-project")?.launch;
    expect(first?.outcome).toBe("refused");
    expect(first?.reason).toContain("no tokens were spent");
    tick();
    expect(tmux.launches).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))).toBeNull();
    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations.filter((e) => e.kind === "environment_wall")).toHaveLength(1);
    expect(escalations[0]?.remedy).toContain("Grant workspace write.");
    expect(withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT COUNT(*) AS n FROM production_repair_attempts").get())).toEqual({ n: 0 });
  });

  // Live 2026-11-02: one stale preservation reading (33s, limit 15s) escalated
  // straight to the operator and held the run at concurrency 1.
  it.each([
    ["the tick's own preflight", (sandbox?: string | null) => sandbox === undefined],
    ["the launch-side preflight", (sandbox?: string | null) => sandbox !== undefined]
  ])("retries one transient stale preservation reading from %s on the next tick instead of escalating", (_label, staleIn) => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let stale = true;
    const transientWall = [{ wallClass: "preservation" as const, transient: true, evidence: "The preservation route heartbeat is stale (33s old, limit 15s)", remedy: "Restart the worker." }];
    const tick = (offsetMs: number) => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: (_workspace: string, sandbox?: string | null) => stale && staleIn(sandbox) ? transientWall : []
    }));
    expect(tick(0).projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(tmux.launches).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
    expect(withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT COUNT(*) AS n FROM production_repair_attempts").get())).toEqual({ n: 0 });
    // The next tick reads a fresh heartbeat and launches.
    stale = false;
    expect(tick(30_000).projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(tmux.launches).toHaveLength(1);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
  });

  it.each([
    ["the tick's own preflight", (sandbox?: string | null) => sandbox === undefined],
    ["the launch-side preflight", (sandbox?: string | null) => sandbox !== undefined]
  ])("escalates a stale preservation reading from %s once it persists past the recheck window", (_label, staleIn) => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const transientWall = [{ wallClass: "preservation" as const, transient: true, evidence: "The preservation route heartbeat is stale (40s old, limit 15s)", remedy: "Restart the worker." }];
    const tick = (offsetMs: number) => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: (_workspace: string, sandbox?: string | null) => staleIn(sandbox) ? transientWall : []
    }));
    tick(0);
    tick(30_000);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
    tick(PRESERVATION_RECHECK_CAP_MS);
    expect(tmux.launches).toHaveLength(0);
    const rows = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "environment_wall", remedy: expect.stringContaining("Restart the worker.") });
  });

  // The live incident: an incomplete-resumable candidate's resume launch walled
  // on preservation and escalated; once the probe passes, the same tick loop
  // resumes it with no repair budget spent and both rows cleared.
  it("resumes an incomplete-resumable candidate once the probe passes, clearing the wall escalation and refusal without spending repair budget", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let walled = false;
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: (_workspace: string, sandbox?: string | null) => walled && sandbox !== undefined
        ? [{ wallClass: "preservation" as const, evidence: "The preservation route heartbeat is stale (33s old, limit 15s)", remedy: "Restart the worker." }]
        : []
    }));
    const attempts = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT attempts FROM production_repair_attempts WHERE action_key = ?").get("test-project/define-contract") ?? null);
    const refusals = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT COUNT(*) AS n FROM production_launch_refusal_log WHERE action_key = ?").get("test-project/define-contract"));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    writeFileSync(path.join(first.worktree_path, "partial.txt"), "first step\n");
    git(first.worktree_path, ["add", "partial.txt"]);
    git(first.worktree_path, ["commit", "-m", "Partial progress"]);
    walled = true;
    tmux.live.delete(first.tmux_session_name);
    tick(); tick();
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getSessionExitReceipt(db, first.id))?.outcome).toBe("incomplete_resumable");
    expect(tmux.launches).toHaveLength(1);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db)).map((row) => row.kind)).toEqual(["environment_wall"]);
    expect(refusals()).toEqual({ n: 1 });
    const spent = attempts();
    walled = false;
    tick();
    expect(tmux.launches).toHaveLength(2);
    const resumed = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(resumed.id).not.toBe(first.id);
    expect(readFileSync(path.join(resumed.worktree_path, "partial.txt"), "utf8")).toBe("first step\n");
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
    expect(refusals()).toEqual({ n: 0 });
    expect(attempts()).toEqual(spent);
  });

  // The real composition: a long tick step leaves the worker's heartbeat 33s
  // old; the worker refreshes right before its own probe and launches, while
  // the same aged heartbeat with no refresh (a wedged worker) reads stale.
  it("refreshes the worker's own heartbeat before its own probe, so a long tick step never walls it", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const heartbeatFile = path.join(fixture.workspace, ".arcadia", "preservation.heartbeat");
    withDatabase(fixture.workspace, (db) => processPreservationRequests(db, fixture.workspace));
    const age = (ms: number) => writeFileSync(heartbeatFile, JSON.stringify({ ...JSON.parse(readFileSync(heartbeatFile, "utf8")), at: Date.now() - ms, goRequestsAt: Date.now() - ms }));
    const events: string[] = [];
    const tick = (heartbeat?: () => void) => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: fixture.now,
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: (workspace: string, sandbox?: string | null) => { events.push("probe"); return probeWorkerCapability(workspace, sandbox ?? null); },
      heartbeat
    }));
    // A long step left the heartbeat 33s old; with no refresh it is a transient wall.
    age(33_000);
    expect(tick().projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(tmux.launches).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
    // The worker's tick: its own refresh runs immediately before every probe.
    age(33_000);
    events.length = 0;
    expect(tick(() => { events.push("heartbeat"); refreshPreservationHeartbeat(fixture.workspace); }).projects
      .find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    const probes = events.flatMap((event, index) => event === "probe" ? [index] : []);
    expect(probes.length).toBeGreaterThanOrEqual(2);
    for (const index of probes) expect(events[index - 1]).toBe("heartbeat");
    // External readers get no such refresh: a wedged worker reads stale.
    age(33_000);
    expect(preservationTransportReady(fixture.workspace)).toBe(false);
  });

  it("still escalates a durable (non-transient) preservation wall on its first reading", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: fixture.now,
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: () => [{ wallClass: "preservation" as const, evidence: "no readable heartbeat (worker not running)", remedy: "Restart the worker." }]
    }));
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db)).map((row) => row.kind)).toEqual(["environment_wall"]);
  });

  it("names a launch-side capability wall as one environment_wall blocker, not a silent per-tick refusal (A12)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      // The tick's own preflight passes no profile sandbox; only the launch does.
      workerCapability: (_workspace: string, sandbox?: string | null) => sandbox === undefined ? []
        : [{ wallClass: "workspace_write" as const, evidence: "read-only sandbox", remedy: "Use a workspace-write profile." }]
    }));
    expect(tick().projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    tick();
    expect(tmux.launches).toHaveLength(0);
    const rows = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "environment_wall", remedy: expect.stringContaining("Use a workspace-write profile.") });
  });

  it("retains a legacy no-diff token-ceiling stop without inventing attribution for diagnostic prose (A12)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
    }));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    mkdirSync(path.dirname(sessionLogPath(fixture.workspace, first.id)), { recursive: true });
    writeFileSync(sessionLogPath(fixture.workspace, first.id), [
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 11_100_000, output_tokens: 4000 } }),
      "arcadia: SQLITE_WORKSPACE_WRITE_DENIED: attempt to write a readonly database",
      "go test ./... -> operation not permitted (sandbox refused 81 of 84 tests)",
      "preservation launcher produced no receipt"
    ].join("\n"));
    tmux.live.delete(first.tmux_session_name);
    for (let i = 0; i < 4; i++) tick();
    expect(tmux.launches).toHaveLength(1);
    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations).toHaveLength(1);
    expect(escalations[0]).toMatchObject({ kind: "budget_exhausted" });
    expect(escalations[0]?.message).not.toContain("workspace_write");
    expect(escalations[0]?.message).toContain("11100000 input tokens (11100000 uncached + 0 cached)");
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listProductionAttemptTokens(db, "test-project/define-contract")))
      .toEqual([expect.objectContaining({ sessionId: first.id, inputTokens: 11_100_000, cachedInputTokens: 0, outputTokens: 4000 })]);
    const rendered = renderProductionStatusSuccess({
      ok: true, command: "production.status", workspace: fixture.workspace,
      data: {
        read: { status: "unreadable", reason: "fixture" } as never,
        display: { state: "off", label: "Off", observedAt: fixture.now.toISOString() },
        liveAdmissions: 0, admissions: [], baseBranchAdvances: [], launchBlockers: [], operatorEscalations: [],
        attemptTokens: withReadOnlyDatabase(fixture.workspace, (db) => listProductionAttemptTokens(db)),
        offConsequence: "Off.", controlDeadlines: PRODUCTION_CONTROL_DEADLINES
      },
      artifacts: [], warnings: []
    }).join("\n");
    expect(rendered).toContain("test-project/define-contract");
    expect(rendered).toContain("11100000 uncached input, 0 cached input, 4000 output");
    expect(withReadOnlyDatabase(fixture.workspace, (db) =>
      (db.prepare("SELECT attempts FROM production_repair_attempts WHERE action_key = ?").get("test-project/define-contract") as { attempts: number }).attempts))
      .toBeGreaterThanOrEqual(PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction);
  });

  it("retains attributed capability evidence atomically with the exit, without replaying or clearing its stop", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, db => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000), capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
    }));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, db => getRepositoryLease(db, fixture.repo))!;
    const file = sessionLogPath(fixture.workspace, first.id);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ type: "item.completed", item: { type: "command_execution", command: "arcadia agent-ask preview", exit_code: 1, status: "failed", aggregated_output: "Error [SQLITE_WORKSPACE_WRITE_DENIED]: attempt to write a readonly database, open '/fixture/workspace/database/arcadia.sqlite3'" } }));
    tmux.live.delete(first.tmux_session_name);
    tick();
    const read = () => withReadOnlyDatabase(fixture.workspace, db => getSessionExitReceipt(db, first.id));
    const original = read()!;
    expect(JSON.parse(original.evidence_json!).sessionCapability).toMatchObject({ version: 1, provenance: "failed_tool_operation", status: "wall", walls: [{ wallClass: "workspace_write", operation: "arcadia agent-ask preview", deniedPath: "/fixture/workspace/database/arcadia.sqlite3" }] });
    const stop = withReadOnlyDatabase(fixture.workspace, db => listOperatorEscalations(db)).find(row => row.kind === "environment_wall");
    expect(stop).toBeDefined();
    tick(); tick();
    expect(tmux.launches).toHaveLength(1);
    expect(read()!.evidence_json).toBe(original.evidence_json);
  });

  it.each(["malformed probe", "generic test error", "quoted denial", "denial-prefix fixture error"])("retains an unknown exit without exhausting allowances for %s", kind => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, db => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000), capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
    }));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, db => getRepositoryLease(db, fixture.repo))!;
    const file = sessionLogPath(fixture.workspace, first.id);
    mkdirSync(path.dirname(file), { recursive: true });
    const nonce = "fixture-nonce";
    writeFileSync(sessionProbeNoncePath(fixture.workspace, first.id), nonce);
    writeFileSync(file, kind === "malformed probe"
      ? JSON.stringify({ probe: "session-capability/v1", nonce, ok: true, checks: [null] })
      : JSON.stringify({ type: "item.completed", item: { type: "command_execution", command: "pnpm test", exit_code: 1, aggregated_output: kind === "denial-prefix fixture error" ? "Error: permission denied in fixture assertion" : kind === "generic test error" ? "Error: sandbox fixture assertion failed" : 'Error: expected output "validation operation not permitted"' } }));
    tmux.live.delete(first.tmux_session_name);
    tick();
    const receipt = withReadOnlyDatabase(fixture.workspace, db => getSessionExitReceipt(db, first.id));
    expect(receipt).not.toBeNull();
    expect(JSON.parse(receipt!.evidence_json!).sessionCapability).toMatchObject({ version: 1, status: "unknown", walls: [] });
    expect(withReadOnlyDatabase(fixture.workspace, db => listOperatorEscalations(db)).some(row => row.kind === "environment_wall")).toBe(false);
    const attempts = withReadOnlyDatabase(fixture.workspace, db => db.prepare("SELECT attempts FROM production_repair_attempts WHERE action_key = ?").get("test-project/define-contract") as { attempts: number } | undefined);
    expect(attempts?.attempts ?? 0).toBeLessThan(PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction);
  });

  it("clears the no-progress retry count when a resumed candidate actually advances", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
    }));
    const exit = (progress?: string) => {
      const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
      if (progress) {
        writeFileSync(path.join(session.worktree_path, "partial.txt"), progress);
        git(session.worktree_path, ["add", "partial.txt"]);
        git(session.worktree_path, ["commit", "-m", "Partial progress"]);
      }
      tmux.live.delete(session.tmux_session_name);
      tick();
    };
    const attempts = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      (db.prepare("SELECT attempts FROM production_repair_attempts WHERE action_key = ?")
        .get("test-project/define-contract") as {attempts: number} | undefined)?.attempts ?? 0);
    tick(); exit("first step\n");
    tick(); exit(); expect(attempts()).toBe(1);
    tick(); exit("first step\nsecond step\n"); expect(attempts()).toBe(0);
    tick(); exit(); expect(attempts()).toBe(1);
    expect(tick().projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
  });

  it("settles a drafted complete Ask for the pointer instead of launching a Session, when its evidence already covers the Action", () => {
    const fixture = preparedFixture({ secondAction: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    // A previous session did the work and drafted its completion, but ended
    // (or was interrupted) before running the final settle -- exactly the gap
    // this Action closes. The draft's candidate_revision is the commit that
    // produced the artifact; the draft itself lands in a later commit, so by
    // the time the tick runs, HEAD has moved past it only by a governance
    // record, not by anything the evidence validated (Issue #639).
    mkdirSync(path.join(fixture.repo, "docs"), { recursive: true });
    writeFileSync(path.join(fixture.repo, "docs", "contract.md"), "# Contract\n\nDefined by define-contract.\n");
    git(fixture.repo, ["add", "."]);
    git(fixture.repo, ["commit", "-m", "Produce the contract"]);
    const initialHead = git(fixture.repo, ["rev-parse", "HEAD"]).trim();
    mkdirSync(path.join(fixture.repo, ".arcadia", "asks"), { recursive: true });
    writeFileSync(path.join(fixture.repo, ".arcadia", "asks", "agent-ask-complete-define-contract.yaml"), [
      "agent_ask: v1", "request_id: complete-define-contract", "project: test-project", "intent: complete",
      "target_ref: action/define-contract", "desired_result: Accept the completion evidence for define-contract",
      "rationale: The contract file was produced and every criterion is met.",
      `candidate_revision: ${initialHead}`,
      "evidence:", '  - criterion: "The contract exists."', "    status: met", "    note: docs/contract.md was produced.",
      "requested_authority: apply_if_approved", ""
    ].join("\n"));
    git(fixture.repo, ["add", "."]);
    git(fixture.repo, ["commit", "-m", "Draft the contract's completion"]);

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    const project = result.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(project.launch?.outcome).toBe("auto_settled");
    expect(project.launch?.actionKey).toBe("test-project/define-contract");
    // No coding-agent process was spawned, and no repository lease was taken
    // for one -- the whole point of settling instead of dispatching.
    expect(tmux.launches).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))).toBeNull();
    expect(execFileSync("git", ["show", "HEAD:PROJECT.md"], { cwd: fixture.repo, encoding: "utf8" })).toContain("current_action: second-action");
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: fixture.repo, encoding: "utf8" })).toBe("");
  });

  it("logs a refused launch with its code so an operator tailing worker.log can see why nothing starts", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    const wrongScope = normalizeProductionScope({ ...productionScope, providers: ["opencode"] });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-wrong-provider",
        scope: wrongScope,
        scopeFingerprint: fingerprintProductionScope(wrongScope),
        grantedBy: "operator"
      })
    );
    const log = vi.fn();

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        log,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    expect(result.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(tmux.launches).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/Launch refused for test-project\/define-contract \[provider_not_permitted\]: provider not permitted:/)
    );

    // A transient conflict (capacity/Off/stale-preview/lease) is an expected
    // wait state: no durable escalation is ever recorded for it, tick after
    // tick, exactly as before this capability existed. But an *identical*
    // refusal line is not re-logged on every tick (Issue #559): the durable
    // row in `production_launch_refusal_log`, not a fresh log line each tick,
    // is the fact worth keeping -- otherwise a broken repository logs the
    // same sentence once per ~2s producer tick forever.
    const secondTickLog = vi.fn();
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 60_000),
        log: secondTickLog,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(secondTickLog).not.toHaveBeenCalledWith(expect.stringMatching(/Launch refused/));
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);

    // Once the policy is fixed to permit the packet's bound provider again,
    // the launch succeeds and the refusal-dedup row is cleared -- so a later
    // regression of the same kind is reported fresh, not silently swallowed
    // forever by a stale row.
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-fixed-provider",
        scope: productionScope,
        scopeFingerprint: fingerprintProductionScope(productionScope),
        grantedBy: "operator"
      })
    );
    const thirdTickLog = vi.fn();
    const thirdResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 120_000),
        log: thirdTickLog,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(thirdResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(thirdTickLog).not.toHaveBeenCalledWith(expect.stringMatching(/Launch refused/));
  });

  it("automatically requests a Decision-gated planning run instead of silently stalling on planning_required (Issue #584), then names the approval wait once after the dwell (A3)", () => {
    const fixture = preparedFixture({ skipPacket: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    // Seed a pre-existing escalation, as if an earlier tick (before this fix,
    // or an earlier attempt) had already surfaced this exact stall to the
    // operator. Proving it clears -- not merely that a fresh one is never
    // created -- is what "clears... through the tick's normal resolution
    // path" actually requires.
    withDatabase(fixture.workspace, (db) =>
      db
        .prepare(
          `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
             VALUES ('test-project/define-contract', 'planning_required', 'stall', 'remedy', ?, ?)`
        )
        .run(fixture.now.toISOString(), fixture.now.toISOString())
    );
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(1);

    const ticks = [0, 60_000, 120_000].map((offsetMs) => {
      const log = vi.fn();
      const result = withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles,
          adapters,
          tmux,
          now: new Date(fixture.now.getTime() + offsetMs),
          log,
          capacityObservation: fixtureCapacityObservation(),
          agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
      return { result, log };
    });

    for (const { result } of ticks) {
      expect(result.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    }
    expect(tmux.launches).toHaveLength(0);

    // The stall is resolved automatically the very first tick that discovers
    // it -- no human or agent had to notice and run `arcadia work plan` by
    // hand. The resulting approval wait is not escalated while it is young,
    // then exactly once after the dwell (A3: the Review item alone hid it).
    expect(ticks[0].log).toHaveBeenCalledWith(
      expect.stringMatching(/Automatically requested a Decision-gated planning run for test-project\/define-contract/)
    );
    expect(ticks[0].log).not.toHaveBeenCalledWith(expect.stringMatching(/Escalated/));
    expect(ticks[1].log).not.toHaveBeenCalledWith(expect.stringMatching(/Escalated/));
    expect(ticks[2].log).toHaveBeenCalledWith(expect.stringMatching(/Escalated test-project\/define-contract .*planning_run_approval_pending/));
    // Only the first tick does the work; once the Decision exists, later
    // ticks find `planning_approval_pending` and never re-invoke `work plan`.
    expect(ticks[1].log).not.toHaveBeenCalledWith(expect.stringMatching(/Automatically/));
    expect(ticks[2].log).not.toHaveBeenCalledWith(expect.stringMatching(/Automatically/));

    // The seeded planning_required row was replaced, in the one-row-per-Action
    // table, by the named approval wait: exactly one blocker, one ping.
    const named = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(named).toHaveLength(1);
    expect(named[0]).toMatchObject({ actionKey: "test-project/define-contract", kind: "planning_run_approval_pending" });
    expect(named[0].message).toMatch(/planning-run approval for test-project\/define-contract/);
    expect(named[0].remedy).toMatch(/Press "Approve planning run" on \/todo \(review_item:test-project\/review_/);
    const pings = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT kind, todo_key FROM operator_pings").all()
    ) as Array<{ kind: string; todo_key: string }>;
    expect(pings).toHaveLength(1);
    expect(pings[0]).toMatchObject({ kind: "attention" });
    expect(pings[0].todo_key).toMatch(/^review_item:test-project\/review_/);

    // The approval gate itself is preserved, not bypassed: exactly one open
    // CodexPlanningRunApproval Decision exists, unapproved, for this Action.
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    const decisions = withReadOnlyDatabase(fixture.workspace, (db) =>
      db
        .prepare("SELECT resolved_intent, status FROM review_items WHERE work_item_id = ? ORDER BY created_at ASC")
        .all(workItem.id)
    ) as Array<{ resolved_intent: string; status: string }>;
    expect(decisions).toEqual([{ resolved_intent: "CodexPlanningRunApproval", status: "open" }]);
  });

  it.each([
    ["CodexPlanningArtifactAcceptance", "planning_artifact_acceptance_pending", "Accept plan"],
    ["CodexPlanningRetryApproval", "planning_run_approval_pending", "Approve planning retry"]
  ])("names a %s wait once with its button and one ping (A3)", (intent, kind, button) => {
    const fixture = preparedFixture({ skipPacket: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const tick = (offsetMs: number) =>
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs), log: vi.fn(),
          capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
    tick(0);
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    const at = new Date(fixture.now.getTime() + 1_000).toISOString();
    withDatabase(fixture.workspace, (db) => {
      db.prepare("UPDATE review_items SET status = 'approved' WHERE work_item_id = ?").run(workItem.id);
      db.prepare(`INSERT INTO review_items (id, work_item_id, status, decision_needed, recommendation, source_input, proposed_action, resolved_intent,
          confidence_label, confidence, missing_fields, context_json, created_at, updated_at)
        SELECT 'review_gate_wait', work_item_id, 'open', 'Gate wait', NULL, source_input, proposed_action, ?,
          confidence_label, confidence, missing_fields, context_json, ?, ? FROM review_items WHERE work_item_id = ? LIMIT 1`)
        .run(intent, at, at, workItem.id);
    });
    tick(70_000);
    tick(140_000);
    tick(150_000);
    const rows = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind });
    expect(rows[0].message).toContain("review item review_gate_wait");
    expect(rows[0].remedy).toContain(`Press "${button}" on /todo`);
    const pings = withReadOnlyDatabase(fixture.workspace, (db) => db.prepare("SELECT todo_key FROM operator_pings").all()) as Array<{ todo_key: string }>;
    expect(pings).toHaveLength(1);
    expect(pings[0].todo_key).toBe("review_item:test-project/review_gate_wait");
  });

  it("never names a gate that is only an agent-review-flagged deferred item, which /todo hides (A3)", () => {
    const fixture = preparedFixture({ skipPacket: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const tick = (offsetMs: number) =>
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs), log: vi.fn(),
          capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
    tick(0);
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    withDatabase(fixture.workspace, (db) => {
      db.prepare("UPDATE review_items SET status = 'deferred', context_json = ? WHERE work_item_id = ?")
        .run(JSON.stringify({ agentReview: { status: "flagged" } }), workItem.id);
    });
    tick(70_000);
    tick(140_000);
    tick(150_000);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => db.prepare("SELECT 1 FROM operator_pings").all())).toHaveLength(0);
  });

  it("keeps the tick's gate button labels equal to the dashboard's one-click controls (A3 drift guard)", async () => {
    const { PLANNING_REVIEW_CONTROLS } = await import("../apps/dashboard/lib/approvals.js");
    const { STALLED_PLANNING_GATES } = await import("../src/production/tick.js");
    for (const [intent, gate] of Object.entries(STALLED_PLANNING_GATES)) {
      expect(PLANNING_REVIEW_CONTROLS[intent]?.approveLabel, intent).toBe(gate.button);
    }
  });

  it("names the artifact-validation wait after the run approval, one ping per gate (A3)", () => {
    const fixture = preparedFixture({ skipPacket: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const tick = (offsetMs: number) => {
      const log = vi.fn();
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs), log,
          capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
      return log;
    };
    const escalations = () => withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    const pings = () => withReadOnlyDatabase(fixture.workspace, (db) => db.prepare("SELECT message FROM operator_pings").all()) as Array<{ message: string }>;

    tick(0); // prepares the planning-run approval
    expect(escalations()).toHaveLength(0); // young wait: not escalated yet
    expect(pings()).toHaveLength(0);
    tick(70_000); // the approval wait's own episode starts here
    expect(escalations()).toHaveLength(0);
    tick(140_000);
    expect(escalations().map((row) => row.kind)).toEqual(["planning_run_approval_pending"]);
    expect(pings()).toHaveLength(1);

    // The run was approved and produced its artifact: a validation item is open.
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    const at = new Date(fixture.now.getTime() + 90_000).toISOString();
    withDatabase(fixture.workspace, (db) => {
      db.prepare("UPDATE review_items SET status = 'approved' WHERE work_item_id = ?").run(workItem.id);
      db.prepare(`INSERT INTO review_items (id, work_item_id, status, decision_needed, recommendation, source_input, proposed_action, resolved_intent,
          confidence_label, confidence, missing_fields, context_json, created_at, updated_at)
        SELECT 'review_validation_wait', work_item_id, 'open', 'Validate the planning artifact', NULL, source_input, proposed_action,
          'codex_planning_artifact_validation', confidence_label, confidence, missing_fields, context_json, ?, ? FROM review_items WHERE work_item_id = ? LIMIT 1`)
        .run(at, at, workItem.id);
    });
    tick(150_000);
    tick(220_000);
    const second = escalations();
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ kind: "planning_artifact_validation_pending" });
    expect(second[0].message).toContain("review item review_validation_wait: planning-artifact validation for test-project/define-contract");
    expect(second[0].remedy).toContain('Press "Retry planning" on /todo');
    // Same gate on later ticks: still one row, no second ping for it.
    tick(250_000);
    tick(280_000);
    expect(escalations()).toHaveLength(1);
    expect(pings()).toHaveLength(2);

    // Answered: the row clears on the first tick after the gate is gone.
    withDatabase(fixture.workspace, (db) => db.prepare("UPDATE review_items SET status = 'approved' WHERE id = 'review_validation_wait'").run());
    tick(310_000);
    expect(escalations().map((row) => row.kind)).not.toContain("planning_artifact_validation_pending");
  });

  it("prunes an escalation left over from an Action that is no longer current", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    // Simulate a stale row: some earlier Action was escalated and then
    // stopped being current by a route this tick never observes directly
    // (e.g. marked done through a `complete` Agent Ask rather than through
    // this tick's own launch success). Nothing in the fixture ever makes
    // "test-project/stale-old-action" current, so the only way this row can
    // disappear is the pruning this test exists to prove.
    withDatabase(fixture.workspace, (db) =>
      db
        .prepare(
          `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
             VALUES ('test-project/stale-old-action', 'planning_required', 'stale', 'stale remedy', ?, ?)`
        )
        .run(fixture.now.toISOString(), fixture.now.toISOString())
    );

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(result.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");

    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations).toHaveLength(0);
  });

  it("keeps an escalation during a temporary wait transition for the same Action", () => {
    const fixture = preparedFixture({ skipPacket: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    // Seed a pre-existing escalation directly rather than by running a tick:
    // `planning_required` now resolves itself automatically (see the test
    // above), so this scenario -- an escalation that already exists, from
    // before this fix or from a resolution attempt that genuinely could not
    // help -- must be constructed rather than produced as a side effect. The
    // behavior under test is pruning during a transient wait, independent of
    // how the row got there.
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    withDatabase(fixture.workspace, (db) =>
      db
        .prepare(
          `INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at)
             VALUES ('test-project/define-contract', 'planning_required', 'stall', 'remedy', ?, ?)`
        )
        .run(fixture.now.toISOString(), fixture.now.toISOString())
    );

    // A competing managed Run now holds the repository -- `resolveProjectTransition`
    // resolves `dispatch` (and therefore the selected Action) before it ever
    // checks for this, so "wait" is a transient state for the *same* Action,
    // not a pointer change, and must not be read as one.
    recordCompetingManagedRun(fixture.workspace, workItem.id);

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 60_000),
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(result.projects.find((entry) => entry.projectSlug === "test-project")?.launch).toMatchObject({
      attempted: false,
      outcome: "skipped"
    });

    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations).toHaveLength(1);
    expect(escalations[0]).toMatchObject({ actionKey: "test-project/define-contract", kind: "planning_required" });
  });

  it("replaces a build packet prepared for an earlier Action input through the same automatic preparation", () => {
    const codexProfiles: CodingAgentProfile[] = [profile("codex_build", "codex-cli")];
    const codexCapacity: ProviderCapacityObservation = {
      generatedAt: "2026-08-30T12:34:56.000Z",
      providers: [{ ...provenCapacity(), providerId: "codex-cli", receipt: { ...provenCapacity().receipt, providerId: "codex-cli", providerLabel: "codex-cli" } }]
    };
    const fixture = preparedFixture({ buildAction: true, staleInputRevision: true });
    const tmux = new FakeTmux();
    const codexScope = normalizeProductionScope({ ...productionScope, providers: ["codex-cli"] });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-codex-stale",
        scope: codexScope,
        scopeFingerprint: fingerprintProductionScope(codexScope),
        grantedBy: "operator"
      })
    );
    const log = vi.fn();

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles: codexProfiles,
        adapters,
        tmux,
        now: fixture.now,
        log,
        capacityObservation: codexCapacity,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    expect(result.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(tmux.launches).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Automatically prepared a build packet for test-project\/define-contract/));
    const packets = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT id, status FROM codex_invocations WHERE purpose = 'build' ORDER BY created_at").all() as Array<{ id: string; status: string }>);
    // The stale packet stays as history; a fresh one now carries the Action.
    expect(packets).toHaveLength(2);
    expect(packets[0]).toEqual({ id: "production_tick_fixture_define-contract", status: "packet_created" });
    expect(packets[1].id).not.toBe(packets[0].id);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);
  });

  it("does not loop on a superseded build packet: later ticks wait on the replacement's own approval", () => {
    const codexProfiles: CodingAgentProfile[] = [profile("codex_build", "codex-cli")];
    const codexCapacity: ProviderCapacityObservation = {
      generatedAt: "2026-08-30T12:34:56.000Z",
      providers: [{ ...provenCapacity(), providerId: "codex-cli", receipt: { ...provenCapacity().receipt, providerId: "codex-cli", providerLabel: "codex-cli" } }]
    };
    const fixture = preparedFixture({ buildAction: true, staleInputRevision: true });
    const tmux = new FakeTmux();
    const codexScope = normalizeProductionScope({ ...productionScope, providers: ["codex-cli"] });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-codex-stale-loop",
        scope: codexScope,
        scopeFingerprint: fingerprintProductionScope(codexScope),
        grantedBy: "operator"
      })
    );
    const log = vi.fn();
    const tick = (minutes: number) => withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles: codexProfiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + minutes * 60_000),
        log,
        capacityObservation: codexCapacity,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    for (const minutes of [0, 1, 2, 3]) tick(minutes);

    expect(tmux.launches).toHaveLength(0);
    const preparations = log.mock.calls.filter(([message]) => /Automatically prepared a build packet/.test(String(message)));
    expect(preparations).toHaveLength(1);
    const packets = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT id FROM codex_invocations WHERE purpose = 'build' ORDER BY created_at").all() as Array<{ id: string }>);
    expect(packets).toHaveLength(2);
    const approvals = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT status FROM review_items WHERE codex_invocation_id = ? AND resolved_intent = 'CodexBuildPacketApproval'").all(packets[1].id) as Array<{ status: string }>);
    expect(approvals).toEqual([{ status: "open" }]);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db)).map((entry) => entry.kind)).not.toContain("stale_packet");
    expect(withReadOnlyDatabase(fixture.workspace, (db) =>
      resolvePacketLifecycle(db, getWorkItemByDocRef(db, "plan/copy-proof#define-contract")!, { workspace: fixture.workspace })))
      .toMatchObject({ kind: "build_packet_ready", invocationId: packets[1].id });
  });

  it("automatically prepares a build packet deterministically when the Action needs no Decision-gated planning run, and reaches launch within a bounded number of ticks", () => {
    // `runWorkPlanCommand` selects the workspace's own registry default build
    // profile (`codex_build`/codex-cli) when the Action carries no execution
    // requirement, which is a different provider than this file's shared
    // `profiles`/`adapters` fixture (claude-code-cli) -- so this test proves
    // capacity for the provider the automatic preparation actually binds to.
    const codexProfiles: CodingAgentProfile[] = [profile("codex_build", "codex-cli")];
    const codexCapacity: ProviderCapacityObservation = {
      generatedAt: "2026-08-30T12:34:56.000Z",
      providers: [{ ...provenCapacity(), providerId: "codex-cli", receipt: { ...provenCapacity().receipt, providerId: "codex-cli", providerLabel: "codex-cli" } }]
    };
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    const codexScope = normalizeProductionScope({ ...productionScope, providers: ["codex-cli"] });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-codex",
        scope: codexScope,
        scopeFingerprint: fingerprintProductionScope(codexScope),
        grantedBy: "operator"
      })
    );
    const log = vi.fn();

    const firstResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles: codexProfiles,
        adapters,
        tmux,
        now: fixture.now,
        log,
        capacityObservation: codexCapacity,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    expect(firstResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(tmux.launches).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/Automatically prepared a build packet for test-project\/define-contract/)
    );
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);

    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;

    // No new prompt scheme was invented: the prepared packet's prompt text
    // comes from packets.ts's own `renderPrompt` template, the same one every
    // other packet in this codebase uses.
    const invocation = withReadOnlyDatabase(fixture.workspace, (db) =>
      db
        .prepare(
          "SELECT id, prompt_path FROM codex_invocations WHERE work_item_id = ? AND purpose = 'build' ORDER BY created_at DESC LIMIT 1"
        )
        .get(workItem.id)
    ) as { id: string; prompt_path: string };
    const promptText = readFileSync(path.join(fixture.workspace, invocation.prompt_path), "utf8");
    expect(promptText).toMatch(/^# Arcadia .* Build Packet/);
    expectIdentityBlock(promptText, "codex", "standard");

    const pendingApprovalId = withReadOnlyDatabase(fixture.workspace, (db) =>
      (db
        .prepare(
          "SELECT id FROM review_items WHERE work_item_id = ? AND resolved_intent = 'CodexBuildPacketApproval' AND status = 'open' ORDER BY created_at DESC LIMIT 1"
        )
        .get(workItem.id) as { id: string }).id
    );

    // Until it is approved, the tick must say so where the operator watches
    // (`production status`), naming the exact approval -- not refuse silently
    // as a "stale" packet visible only in the worker log.
    const waitingResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles: codexProfiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 30_000),
        capacityObservation: codexCapacity,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(waitingResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(tmux.launches).toHaveLength(0);
    const waiting = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ actionKey: "test-project/define-contract", kind: "build_packet_approval_pending" });
    expect(waiting[0].remedy).toContain(`arcadia review approve ${pendingApprovalId} --no-execute`);

    // The build packet still needs its own, pre-existing, unrelated approval
    // gate (`CodexBuildPacketApproval`) -- this fix never bypasses it. Approve
    // it exactly as Review already does today, standing in for the operator.
    withDatabase(fixture.workspace, (db) => {
      updateReviewItemStatus(db, pendingApprovalId, { status: "approved", decisionNote: "Fixture approval." });
    });

    const secondResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles: codexProfiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 60_000),
        capacityObservation: codexCapacity,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(secondResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(tmux.launches).toHaveLength(1);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);
  });

  it("approves a pending build packet itself, then launches, only when the standing policy names packet_approval (Decision 0072)", () => {
    const codexProfiles: CodingAgentProfile[] = [profile("codex_build", "codex-cli")];
    const codexCapacity: ProviderCapacityObservation = {
      generatedAt: "2026-08-30T12:34:56.000Z",
      providers: [{ ...provenCapacity(), providerId: "codex-cli", receipt: { ...provenCapacity().receipt, providerId: "codex-cli", providerLabel: "codex-cli" } }]
    };
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    const delegatingScope = normalizeProductionScope({
      ...productionScope,
      providers: ["codex-cli"],
      mechanicalTransitions: ["validation", "acceptance", "pointer", "packet_approval"],
      packetApprovalExpiresAt: "2099-01-01T00:00:00.000Z"
    });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-packet-approval",
        scope: delegatingScope,
        scopeFingerprint: fingerprintProductionScope(delegatingScope),
        grantedBy: "operator"
      })
    );
    const log = vi.fn();
    const tick = (offsetMs: number) =>
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles: codexProfiles,
          adapters,
          tmux,
          now: new Date(fixture.now.getTime() + offsetMs),
          log,
          capacityObservation: codexCapacity,
          agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );

    tick(0); // prepares the packet; its approval is still open
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    const approvalRow = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare(
        "SELECT id, status, decision_note FROM review_items WHERE work_item_id = ? AND resolved_intent = 'CodexBuildPacketApproval' ORDER BY created_at DESC LIMIT 1"
      ).get(workItem.id) as { id: string; status: string; decision_note: string | null }
    );
    expect(approvalRow().status).toBe("open");
    // Issue #1659: `arcadia review` (the Discord bot's feed) marks it as one the policy approves next tick.
    const soon = new Date(); // review items are stamped with the wall clock
    const feed = (now: Date) => runReviewRequiredCommand({ workspace: fixture.workspace, now }).data.items.find((item) => item.id === approvalRow().id);
    expect(feed(soon)).toMatchObject({ delegatedApproval: true });
    // A Decision the tick has not approved within the window is announced normally.
    expect(feed(new Date(soon.getTime() + 10 * 60_000))?.delegatedApproval).toBeUndefined();
    // Production Off: nothing will approve it, so it is announced.
    withDatabase(fixture.workspace, (db) => deactivateProduction(db, { requestId: "policy-off-1659", now: soon }));
    expect(feed(soon)?.delegatedApproval).toBeUndefined();
    // An Action outside the delegation's scope is announced too.
    const elsewhere = normalizeProductionScope({ ...delegatingScope, actions: ["test-project/not-this-one"] });
    withDatabase(fixture.workspace, (db) => activateProduction(db, {
      requestId: "policy-grant-elsewhere", scope: elsewhere, scopeFingerprint: fingerprintProductionScope(elsewhere), grantedBy: "operator"
    }));
    expect(feed(soon)?.delegatedApproval).toBeUndefined();
    withDatabase(fixture.workspace, (db) => deactivateProduction(db, { requestId: "policy-off-1659-b", now: soon }));
    withDatabase(fixture.workspace, (db) => activateProduction(db, {
      requestId: "policy-grant-packet-approval-again", scope: delegatingScope, scopeFingerprint: fingerprintProductionScope(delegatingScope), grantedBy: "operator"
    }));

    const approving = tick(30_000);
    expect(approving.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.reason).toMatch(/packet_approval delegation/);
    expect(approvalRow().status).toBe("approved");
    expect(approvalRow().decision_note).toMatch(/standing production policy \(revision \d+, epoch \d+\)/);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);
    expect(tmux.launches).toHaveLength(0);

    const launching = tick(60_000);
    expect(launching.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(tmux.launches).toHaveLength(1);
  });

  it("never approves a packet whose Plan is outside the grant, even when the Action key and packet_approval are in scope", () => {
    const codexProfiles: CodingAgentProfile[] = [profile("codex_build", "codex-cli")];
    const codexCapacity: ProviderCapacityObservation = {
      generatedAt: "2026-08-30T12:34:56.000Z",
      providers: [{ ...provenCapacity(), providerId: "codex-cli", receipt: { ...provenCapacity().receipt, providerId: "codex-cli", providerLabel: "codex-cli" } }]
    };
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    const outOfPlanScope = normalizeProductionScope({
      ...productionScope,
      plans: ["test-project/some-other-plan"],
      providers: ["codex-cli"],
      mechanicalTransitions: ["validation", "acceptance", "pointer", "packet_approval"],
      packetApprovalExpiresAt: "2099-01-01T00:00:00.000Z"
    });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-out-of-plan",
        scope: outOfPlanScope,
        scopeFingerprint: fingerprintProductionScope(outOfPlanScope),
        grantedBy: "operator"
      })
    );
    for (const offsetMs of [0, 30_000, 60_000]) {
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles: codexProfiles,
          adapters,
          tmux,
          now: new Date(fixture.now.getTime() + offsetMs),
          log: vi.fn(),
          capacityObservation: codexCapacity,
          agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
    }
    const approvals = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT status FROM review_items WHERE resolved_intent = 'CodexBuildPacketApproval'").all() as Array<{ status: string }>
    );
    // Issue #1512: an Action whose Plan is outside the grant is out of scope, so
    // the tick no longer even prepares its packet; nothing can be approved.
    expect(approvals).toEqual([]);
    expect(approvals.every((row) => row.status !== "approved")).toBe(true);
    expect(tmux.launches).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
  });

  it("never approves a packet once the packet_approval delegation has expired (Decision 0072)", () => {
    const codexProfiles: CodingAgentProfile[] = [profile("codex_build", "codex-cli")];
    const codexCapacity: ProviderCapacityObservation = {
      generatedAt: "2026-08-30T12:34:56.000Z",
      providers: [{ ...provenCapacity(), providerId: "codex-cli", receipt: { ...provenCapacity().receipt, providerId: "codex-cli", providerLabel: "codex-cli" } }]
    };
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    const expiringScope = normalizeProductionScope({
      ...productionScope,
      providers: ["codex-cli"],
      mechanicalTransitions: ["validation", "acceptance", "pointer", "packet_approval"],
      // Lapses before the second tick, which is the first one that could approve.
      packetApprovalExpiresAt: new Date(fixture.now.getTime() + 10_000).toISOString()
    });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-expiring-packet-approval",
        scope: expiringScope,
        scopeFingerprint: fingerprintProductionScope(expiringScope),
        grantedBy: "operator"
      })
    );
    for (const offsetMs of [0, 30_000, 60_000]) {
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles: codexProfiles,
          adapters,
          tmux,
          now: new Date(fixture.now.getTime() + offsetMs),
          log: vi.fn(),
          capacityObservation: codexCapacity,
          agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
    }
    const approvals = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT status FROM review_items WHERE resolved_intent = 'CodexBuildPacketApproval'").all() as Array<{ status: string }>
    );
    expect(approvals.length).toBeGreaterThan(0);
    expect(approvals.every((row) => row.status !== "approved")).toBe(true);
    expect(tmux.launches).toHaveLength(0);
    // An expired delegation approves nothing, so the operator must still be told.
    expect(runReviewRequiredCommand({ workspace: fixture.workspace }).data.items.filter((item) => item.resolvedIntent === "CodexBuildPacketApproval")).not.toHaveLength(0);
    expect(runReviewRequiredCommand({ workspace: fixture.workspace }).data.items.every((item) => !item.delegatedApproval)).toBe(true);
  });

  it("refuses packet_approval without an expiry, and an expiry without packet_approval", () => {
    expect(() => normalizeProductionScope({ ...productionScope, mechanicalTransitions: ["packet_approval"] })).toThrow(/needs a strict RFC 3339 UTC expiry/);
    expect(() =>
      normalizeProductionScope({ ...productionScope, mechanicalTransitions: ["packet_approval"], packetApprovalExpiresAt: "2026-02-30T00:00:00Z" })
    ).toThrow(/needs a strict RFC 3339 UTC expiry/);
    expect(() =>
      normalizeProductionScope({ ...productionScope, mechanicalTransitions: ["validation"], packetApprovalExpiresAt: "2099-01-01T00:00:00.000Z" })
    ).toThrow(/needs the packet_approval transition/);
  });

  it("never implies packet_approval: the default grant omits it, and naming it is the only way in", () => {
    expect(MECHANICAL_TRANSITIONS).not.toContain("packet_approval");
    const named = normalizeProductionScope({
      ...productionScope,
      mechanicalTransitions: ["packet_approval"],
      packetApprovalExpiresAt: "2099-01-01T00:00:00.000Z"
    });
    expect(named.mechanicalTransitions).toEqual(["packet_approval"]);
    expect(() => normalizeProductionScope({ ...productionScope, mechanicalTransitions: ["approve_everything" as never] })).toThrow(/Unknown mechanical transition/);
  });

  it("escalates to the operator instead of launching, once, when the Project declares no validation commands", () => {
    // A Project with no validation commands can never have its Session
    // preserved or auto-completed (see preservationValidation.ts and
    // packets.ts), so this refusal is never self-resolving -- unlike
    // `planning_required`, this tick must not keep attempting the same
    // refused launch on every subsequent tick either.
    const fixture = preparedFixture({ noValidationCommands: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const log = vi.fn();

    const firstResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        log,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(firstResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(tmux.launches).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Escalated test-project\/define-contract to the operator \(no_validation_commands\)/));

    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations).toHaveLength(1);
    expect(escalations[0]).toMatchObject({ actionKey: "test-project/define-contract", kind: "no_validation_commands" });
    expect(escalations[0].remedy).toMatch(/arcadia project metadata .* --validation-command/);

    // A second tick, with the escalation already recorded and the Project
    // still declaring no validation commands, skips the launch attempt
    // entirely (a single cheap metadata re-read) rather than repeating the
    // full preview only to rediscover the identical refusal.
    const secondResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 60_000),
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(secondResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch).toMatchObject({
      attempted: false,
      outcome: "skipped"
    });
    expect(tmux.launches).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(1);

    // Once the operator declares a validation command, the very next tick
    // resolves and launches -- proving the re-read is live, not cached.
    withDatabase(fixture.workspace, (db) => {
      const project = getProjectBySlug(db, "test-project")!;
      upsertProjectMetadata(db, {
        projectId: project.id,
        repoPath: fixture.repo,
        validationCommands: ["node -e \"process.exit(0)\""]
      });
    });
    const thirdResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 120_000),
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(thirdResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(tmux.launches).toHaveLength(1);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);
  });

  it.each(["completion_validation_unavailable", "completion_loopback_denied", "completion_refused_repeatedly"])("does not relaunch an Action held by %s until the operator resets it (Issue #1613)", (kind) => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const tick = (offsetMs: number) => withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs),
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    withDatabase(fixture.workspace, (db) => {
      db.prepare("INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at) VALUES (?, ?, 'held', 'fix it', ?, ?)")
        .run("test-project/define-contract", kind, fixture.now.toISOString(), fixture.now.toISOString());
    });
    const held = tick(0).projects.find((entry) => entry.projectSlug === "test-project")?.launch;
    expect(held).toMatchObject({ attempted: false, outcome: "skipped" });
    expect(tmux.launches).toHaveLength(0);

    withDatabase(fixture.workspace, (db) => resetProductionRepairBudget(db, "test-project/define-contract"));
    expect(tick(60_000).projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(tmux.launches).toHaveLength(1);
  });

  it.each(["self_settled_completion_refused", "completion_settlement_not_in_candidate"])("holds launch quietly, keeps its %s escalation and burns no repair attempts while the settled candidate's claim is live (Issue #1670)", (kind) => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const actionKey = "test-project/define-contract";
    const tick = (offsetMs: number) => withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs),
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const candidate = mkdtempSync(path.join(tmpdir(), "arcadia-refused-candidate-"));
    try {
      withDatabase(fixture.workspace, (db) => {
        db.prepare("INSERT INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at) VALUES (?, ?, 'refused candidate', 'land or discard it', ?, ?)")
          .run(actionKey, kind, fixture.now.toISOString(), fixture.now.toISOString());
        reserveAgentWorktree(db, { repositoryPath: fixture.repo, worktreePath: candidate, branch: "agent/refused-candidate", now: fixture.now, project: "test-project", actionId: "define-contract" });
      });
      // Past the repair budget's worth of ticks: each used to be a failed launch against the live claim.
      for (let index = 0; index < 5; index += 1) {
        const launch = tick(index * 60_000).projects.find((entry) => entry.projectSlug === "test-project")?.launch;
        expect(launch).toMatchObject({ attempted: false, outcome: "skipped", actionKey });
        expect(launch?.reason).toContain(kind);
      }
      expect(tmux.launches).toHaveLength(0);
      withDatabase(fixture.workspace, (db) => {
        expect(db.prepare("SELECT COUNT(*) AS count FROM production_repair_attempts WHERE action_key = ? AND attempts > 0").get(actionKey)).toEqual({ count: 0 });
        expect(listOperatorEscalations(db)).toEqual([expect.objectContaining({ actionKey, kind })]);
      });

      // Retiring the candidate's worktree drops the claim and lifts the hold.
      rmSync(candidate, { recursive: true, force: true });
      expect(tick(10 * 60_000).projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    } finally {
      rmSync(candidate, { recursive: true, force: true });
    }
  });

  it("escalates a depends_on id that stays unresolved for more than one worker tick, instead of waiting silently", () => {
    // "plan/no-such-plan#no-such-action" names no Plan anywhere in this
    // fixture, so it can never resolve on its own the way an ordinary
    // unfinished dependency would once the other work finishes.
    const fixture = preparedFixture({ dependsOnUnresolved: true, skipPacket: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const log = vi.fn();

    const firstResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        log,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(firstResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch).toMatchObject({
      attempted: false,
      outcome: "skipped"
    });
    // The first tick to see this unresolved id only records the sighting -- a
    // reference that is wrong for one tick and fixed before the next must
    // never reach the operator.
    expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/Escalated/));
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(0);

    const secondResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 60_000),
        log,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(secondResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch).toMatchObject({
      attempted: false,
      outcome: "skipped"
    });
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/Escalated test-project\/define-contract to the operator \(dependency_unresolved\)/)
    );

    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations).toHaveLength(1);
    expect(escalations[0]).toMatchObject({ actionKey: "test-project/define-contract", kind: "dependency_unresolved" });
    expect(escalations[0].message).toContain("plan/no-such-plan#no-such-action");
    expect(escalations[0].remedy).toContain("plan/no-such-plan#no-such-action");

    // A third tick with the escalation already recorded keeps reporting it,
    // rather than an escalation that only ever fires once.
    const thirdResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 120_000),
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(thirdResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch).toMatchObject({
      attempted: false,
      outcome: "skipped"
    });
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toHaveLength(1);
  });

  it("never binds an automatically prepared build packet to a provider the standing policy does not permit", () => {
    // The workspace's own registry default build profile is `codex_build`
    // (codex-cli) -- see config/defaults/coding-agent-profiles.json -- but
    // this file's shared `profiles`/`productionScope` fixture permits only
    // claude-code-cli. Before requesting a policy-permitted profile up front,
    // automatic preparation would bind the immutable packet to codex-cli
    // anyway, report `build_packet_ready`, and clear the escalation -- and
    // every later tick would then refuse with `provider_not_permitted`
    // forever, invisibly, because that refusal carries no packetLifecycleKind
    // and the packet can never rebind itself (CodeRabbit finding, PR #586).
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const log = vi.fn();

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        log,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    expect(result.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/Automatically prepared a build packet for test-project\/define-contract/)
    );

    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    const invocation = withReadOnlyDatabase(fixture.workspace, (db) =>
      db
        .prepare(
          "SELECT agent_profile FROM codex_invocations WHERE work_item_id = ? AND purpose = 'build' ORDER BY created_at DESC LIMIT 1"
        )
        .get(workItem.id)
    ) as { agent_profile: string };
    expect(invocation.agent_profile).toBe("claude_build");

    // A second tick, with the resulting CodexBuildPacketApproval approved,
    // reaches launch on the permitted provider -- proving the packet was
    // never stuck bound to codex-cli in the first place.
    withDatabase(fixture.workspace, (db) => {
      const approval = db
        .prepare(
          "SELECT id FROM review_items WHERE work_item_id = ? AND resolved_intent = 'CodexBuildPacketApproval' AND status = 'open' ORDER BY created_at DESC LIMIT 1"
        )
        .get(workItem.id) as { id: string };
      updateReviewItemStatus(db, approval.id, { status: "approved", decisionNote: "Fixture approval." });
    });
    const secondResult = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 60_000),
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(secondResult.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(tmux.launches).toHaveLength(1);
  });

  // Issue #2217, 2026-11-07: an Off committed while a tick was already running
  // let the planner prepare the next Action's packet with no policy naming the
  // permitted providers, so it bound the registry default (codex_build) and
  // every later Active tick refused it forever.
  it("never pre-plans a build packet once production went Off mid-tick, and plans it under the next Active policy instead (Issue #2217)", () => {
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const log = vi.fn();
    let turnedOff = false;

    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        log,
        // The Off lands after the tick read the policy as Active.
        heartbeat: () => {
          if (turnedOff) return;
          turnedOff = true;
          deactivateProduction(db, { requestId: "off-mid-tick-2217", now: fixture.now });
        },
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    expect(turnedOff).toBe(true);
    expect(tmux.launches).toHaveLength(0);
    expect(result.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("refused");
    const buildPackets = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT agent_profile FROM codex_invocations WHERE purpose = 'build' ORDER BY created_at").all() as Array<{ agent_profile: string }>);
    expect(buildPackets()).toEqual([]);
    expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/Automatically prepared a build packet/));
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Production is Off; not preparing a build packet for test-project\/define-contract/));
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);

    // The next START: the Active tick prepares it on the permitted provider.
    activatePolicy(fixture, "policy-grant-after-off-2217");
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 60_000),
        log,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(buildPackets()).toEqual([{ agent_profile: "claude_build" }]);
  });

  it("replaces a build packet bound to a non-permitted provider instead of escalating its approval, and rejects the old approval (Issue #2217)", () => {
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    // Prepared while Off, bound to the registry default provider.
    runWorkPlanCommand({ workspace: fixture.workspace, workId: workItem.id, agentProfile: "codex_build" });
    const stale = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT r.id AS decisionId, c.id AS invocationId FROM review_items r JOIN codex_invocations c ON c.id = r.codex_invocation_id WHERE r.resolved_intent = 'CodexBuildPacketApproval' AND c.agent_profile = 'codex_build'").get()) as
      { decisionId: string; invocationId: string };
    expect(stale).toBeDefined();
    activatePolicy(fixture);
    const log = vi.fn();
    const tick = (minutes: number) => withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + minutes * 60_000),
        log,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    tick(0);

    expect(tmux.launches).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Replaced the build packet for test-project\/define-contract.*bound to claude_build/));
    const packets = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT id, agent_profile FROM codex_invocations WHERE purpose = 'build' ORDER BY created_at").all() as Array<{ id: string; agent_profile: string }>);
    expect(packets.map((entry) => entry.agent_profile)).toEqual(["codex_build", "claude_build"]);
    const statusOf = (decisionId: string) => withReadOnlyDatabase(fixture.workspace, (db) =>
      (db.prepare("SELECT status FROM review_items WHERE id = ?").get(decisionId) as { status: string }).status);
    // The wrong-provider packet is never approved: its Decision is rejected as superseded.
    expect(statusOf(stale.decisionId)).toBe("rejected");
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db)).map((entry) => entry.kind)).not.toContain("build_packet_approval_pending");
    expect(withReadOnlyDatabase(fixture.workspace, (db) =>
      resolvePacketLifecycle(db, getWorkItemByDocRef(db, "plan/copy-proof#define-contract")!, { workspace: fixture.workspace })))
      .toMatchObject({ kind: "build_packet_ready", invocationId: packets[1].id });

    // Later ticks wait on the replacement's own approval, never re-plan it,
    // and never refuse on the provider again.
    tick(1);
    tick(2);
    expect(log.mock.calls.filter(([message]) => /Replaced the build packet/.test(String(message)))).toHaveLength(1);
    const refusalsAfterReplacement = log.mock.calls.map(([message]) => String(message))
      .filter((message) => message.includes("Launch refused") && message.includes("provider not permitted"));
    expect(refusalsAfterReplacement).toHaveLength(1);

    // Approving the replacement launches it on the permitted provider.
    withDatabase(fixture.workspace, (db) => {
      const approval = db.prepare("SELECT id FROM review_items WHERE codex_invocation_id = ? AND resolved_intent = 'CodexBuildPacketApproval' AND status = 'open'")
        .get(packets[1].id) as { id: string };
      updateReviewItemStatus(db, approval.id, { status: "approved", decisionNote: "Fixture approval." });
    });
    expect(tick(3).projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(tmux.launches).toHaveLength(1);
  });

  it("escalates a wrong-provider packet as the provider mismatch, never as an approval tap, when nothing permitted can replace it (Issue #2217)", () => {
    const fixture = preparedFixture({ skipPacket: true, buildAction: true });
    const tmux = new FakeTmux();
    const workItem = withReadOnlyDatabase(fixture.workspace, (db) => getWorkItemByDocRef(db, "plan/copy-proof#define-contract"))!;
    runWorkPlanCommand({ workspace: fixture.workspace, workId: workItem.id, agentProfile: "codex_build" });
    // The policy permits a provider no available profile serves.
    const opencodeScope = normalizeProductionScope({ ...productionScope, providers: ["opencode"] });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, { requestId: "policy-grant-opencode-2217", scope: opencodeScope, scopeFingerprint: fingerprintProductionScope(opencodeScope), grantedBy: "operator" }));

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: fixture.now,
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    expect(tmux.launches).toHaveLength(0);
    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations.map((entry) => entry.kind)).toEqual(["provider_not_permitted"]);
    expect(escalations[0].remedy).toMatch(/provider not permitted: "codex-cli"/);
    const decisions = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT status FROM review_items WHERE resolved_intent = 'CodexBuildPacketApproval'").all() as Array<{ status: string }>);
    expect(decisions).toEqual([{ status: "open" }]);
  });

  it("reports no escalations, rather than throwing, against a database created before this table existed", () => {
    const fixture = preparedFixture();
    withDatabase(fixture.workspace, (db) => db.exec("DROP TABLE production_operator_escalations"));

    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations).toEqual([]);
  });

  it("refuses a signed-out provider before any lease or admission, and never counts it against the repair budget", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const providerSignIn = () => ({ signedIn: false, remedy: "Run \"claude auth login\" on this worker." });

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles,
          adapters,
          tmux,
          now: new Date(fixture.now.getTime() + attempt * 60_000),
          capacityObservation: fixtureCapacityObservation(),
          agentWorktreeRoot: fixture.agentWorktreeRoot,
          providerSignIn
        })
      );
      const project = result.projects.find((entry) => entry.projectSlug === "test-project")!;
      // Exceeding maxRepairAttemptsPerAction (2) across these iterations would
      // flip this to "repair_budget_exhausted" if the refusal were wrongly
      // counted as a repair-worthy failure; it stays "refused" every time.
      expect(project.launch?.outcome).toBe("refused");
      expect(project.launch?.reason).toContain("is not signed in for this worker");
    }
    expect(tmux.launches).toHaveLength(0);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))).toBeNull();
  });

  it("records a spend refusal as a launch blocker without a repair attempt or a ping, and only for spend codes (review-repair catch)", () => {
    const fixture = preparedFixture();
    const at = fixture.now;
    withDatabase(fixture.workspace, (db) => {
      ensureProductionTickTables(db);
      expect(recordSpendLaunchBlocker(db, { projectSlug: "test-project", code: "capacity_refused", reason: "x", actionKey: "test-project/a", at })).toBe(false);
      expect(recordSpendLaunchBlocker(db, { projectSlug: "test-project", code: null, reason: "x", actionKey: null, at })).toBe(false);
      expect(listLaunchBlockers(db)).toEqual([]);
      expect(recordSpendLaunchBlocker(db, { projectSlug: "test-project", code: "spend_risk", reason: "risk (api_key_helper)", actionKey: "test-project/a", at })).toBe(true);
      expect(listLaunchBlockers(db)[0]).toMatchObject({ projectSlug: "test-project", code: "spend_risk" });
      expect(recordSpendLaunchBlocker(db, { projectSlug: "test-project", code: "spend_unknown", reason: "unknown", actionKey: "test-project/a", at })).toBe(true);
      expect(listLaunchBlockers(db)[0]).toMatchObject({ code: "spend_unknown" });
      expect(db.prepare("SELECT COUNT(*) AS n FROM operator_pings").get()).toEqual({ n: 0 });
    });
  });

  it("names a stale Claude reading whose read-only refresh was rejected (Decision 0130): durable blocker, one deduped sign-in ping", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const stale: CapacityAdmissionDecision = {
      ...provenCapacity(),
      admitted: false,
      code: "capacity_stale",
      reason: "claude-code-cli capacity was last observed an hour ago, past the 15-minute freshness limit for unattended admission.",
      unattendedProof: false,
      refreshRequired: true
    };
    const tickAt = (offsetMs: number) => withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs),
        capacityObservation: { generatedAt: fixture.now.toISOString(), providers: [stale] },
        claudeUsageRefreshState: () => "unauthorized",
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );

    for (const offset of [0, 60_000, 120_000]) {
      const project = tickAt(offset).projects.find((entry) => entry.projectSlug === "test-project")!;
      expect(project.launch?.outcome).toBe("refused");
    }

    expect(tmux.launches).toHaveLength(0);
    const blockers = withReadOnlyDatabase(fixture.workspace, (db) => listLaunchBlockers(db));
    expect(blockers[0]).toMatchObject({ projectSlug: "test-project", code: "capacity_refused" });
    expect(blockers[0]?.reason).toContain("asks the Claude CLI to refresh its own sign-in");
    const pings = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT message FROM operator_pings").all() as { message: string }[]
    );
    expect(pings).toHaveLength(1);
    expect(pings[0]?.message).toContain("sign in to Claude Code again");
  });

  it("surfaces a signed-out provider's refusal in arcadia production status as the Project launch blocker, and clears it once sign-in is restored", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const signedOut = () => ({ signedIn: false, remedy: "Run \"claude auth login\" on this worker." });

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: fixture.now,
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
        providerSignIn: signedOut
      })
    );

    const blockers = withReadOnlyDatabase(fixture.workspace, (db) => listLaunchBlockers(db));
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toMatchObject({ projectSlug: "test-project", code: "provider_not_signed_in" });
    expect(blockers[0]?.reason).toContain("is not signed in for this worker");

    const rendered = renderProductionStatusSuccess({
      ok: true,
      command: "production.status",
      workspace: fixture.workspace,
      data: {
        read: { status: "unreadable", reason: "fixture" } as never,
        display: { state: "off", label: "Off", observedAt: fixture.now.toISOString() },
        liveAdmissions: 0,
        admissions: [],
        baseBranchAdvances: [],
        launchBlockers: blockers,
        operatorEscalations: [],
        offConsequence: "Off.",
        controlDeadlines: PRODUCTION_CONTROL_DEADLINES
      },
      artifacts: [],
      warnings: []
    }).join("\n");
    expect(rendered).toContain("Launch blocked (1):");
    expect(rendered).toContain("test-project [provider_not_signed_in]");
    expect(rendered).toContain("is not signed in for this worker");

    // The provider is signed in again on the next tick: the launch succeeds
    // and the durable blocker clears rather than lingering with a stale reason.
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000),
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listLaunchBlockers(db))).toHaveLength(0);
    expect(tmux.launches).toHaveLength(1);
  });

  it("pings the operator once, naming the provider and remedy, for a repeated sign-in refusal without touching the workspace config", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const configPath = path.join(fixture.workspace, "config");
    const listConfig = () => (existsSync(configPath) ? readdirSync(configPath).sort().join(",") : "");
    const configBefore = listConfig();
    const expired = () => ({ signedIn: false, remedy: "The stored Claude Code login has no refresh token. Run \"claude auth login\" on this worker." });
    for (const offset of [0, 60_000, 120_000]) {
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offset),
          capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
          providerSignIn: expired
        })
      );
    }
    const pings = withReadOnlyDatabase(fixture.workspace, (db) => db.prepare("SELECT message, kind FROM operator_pings").all() as Array<{ message: string; kind: string }>);
    expect(pings).toHaveLength(1);
    expect(pings[0]?.kind).toBe("attention");
    expect(pings[0]?.message).toContain("is not signed in for this worker");
    expect(pings[0]?.message).toContain("claude auth login");
    expect(tmux.launches).toHaveLength(0);
    expect(listConfig()).toBe(configBefore);
  });

  it("clears a sign-in blocker the moment sign-in is confirmed, even when the launch then fails for an unrelated reason", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const signedOut = () => ({ signedIn: false, remedy: "Run \"claude auth login\" on this worker." });

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: fixture.now,
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
        providerSignIn: signedOut
      })
    );
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listLaunchBlockers(db))).toHaveLength(1);

    // Sign-in is now confirmed, but the spawn itself fails for an unrelated
    // reason (a real, repair-worthy defect). The stale sign-in blocker must
    // not linger and keep telling the operator to sign in.
    tmux.failLaunch = true;
    const signedIn = () => ({ signedIn: true, remedy: "unused" });
    const result = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000),
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
        providerSignIn: signedIn
      })
    );

    const project = result.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(project.launch?.outcome).toBe("failed");
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listLaunchBlockers(db))).toHaveLength(0);
  });

  it("does not schedule or commit a pointer outside the active production scope", () => {
    const fixture = preparedFixture({ secondAction: true });
    const projectPath = path.join(fixture.repo, "PROJECT.md");
    writeFileSync(projectPath, readFileSync(projectPath, "utf8").replace("current_action: define-contract", "current_action: second-action"));
    git(fixture.repo, ["add", "PROJECT.md"]);
    git(fixture.repo, ["commit", "-m", "fixture pointer needs alignment"]);
    const before = git(fixture.repo, ["rev-parse", "HEAD"]).trim();
    const narrowed = normalizeProductionScope({ ...productionScope, projects: ["another-project"] });
    withDatabase(fixture.workspace, (db) => activateProduction(db, {
      requestId: "out-of-scope-scheduling", scope: narrowed,
      scopeFingerprint: fingerprintProductionScope(narrowed), grantedBy: "operator"
    }));
    const result = withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux: new FakeTmux(), now: fixture.now,
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
    }));
    expect(result.scheduling?.projects).toEqual([]);
    expect(readFileSync(projectPath, "utf8")).toContain("current_action: second-action");
    expect(git(fixture.repo, ["rev-parse", "HEAD"]).trim()).toBe(before);
  });

  it("never previews or refuses a launch for a Project outside the active policy scope, while still reconciling its live Session", () => {
    const fixture = preparedFixture({ secondAction: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const first = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: fixture.now,
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(first.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;

    // Re-grant production scoped to a different Project, so test-project is now
    // outside the standing policy while its Session is still live.
    const narrowed = normalizeProductionScope({ ...productionScope, projects: ["another-project"] });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, {
        requestId: "policy-grant-narrowed",
        scope: narrowed,
        scopeFingerprint: fingerprintProductionScope(narrowed),
        grantedBy: "operator"
      })
    );

    // The candidate makes real, evidenced progress and its tmux dies without
    // ever calling `session reconcile` itself: reconciliation is a safety path
    // and must still notice an out-of-scope Project's dead Session.
    completeActionInWorktree(session.worktree_path, "define-contract");
    recordPassingRun(fixture.workspace, session.work_item_id);
    tmux.live.delete(session.tmux_session_name);

    // Advance the governed base branch independently of the Session worktree,
    // so a tick that still observed out-of-scope Projects would report it.
    writeFileSync(path.join(fixture.repo, "EXTERNAL.md"), "merged externally\n");
    git(fixture.repo, ["add", "EXTERNAL.md"]);
    git(fixture.repo, ["commit", "-m", "external merge"]);

    const log = vi.fn();
    const second = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000),
        log, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const project = second.projects.find((entry) => entry.projectSlug === "test-project")!;
    // Reconciliation still ran: the dead Session is reconciled out of scope.
    // Without scope authority no mechanical completion settles, so the
    // evidenced candidate is classified resumable rather than accepted.
    expect(project.reconciled).toHaveLength(1);
    expect(project.reconciled[0]?.outcome).toBe("incomplete_resumable");
    // Base-branch observation was skipped entirely for the out-of-scope Project.
    expect(project.baseBranchAdvance).toBeNull();
    // But no launch was attempted and no misleading refusal was logged.
    expect(project.launch).toMatchObject({ attempted: false, outcome: "skipped" });
    expect(project.launch?.reason).toMatch(/outside the standing production policy scope/);
    expect(tmux.launches).toHaveLength(1);
    expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/Launch refused/));
  });

  it("skips a repository that already holds a lease rather than launching a second Session", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(tmux.launches).toHaveLength(1);

    const second = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const project = second.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(project.launch?.outcome).toBe("skipped");
    expect(tmux.launches).toHaveLength(1);
  });

  it("reconciles a dead Session into an accepted completion, and once its PR is merged the next tick launches the next eligible Action with no new click", () => {
    const fixture = preparedFixture({ secondAction: true });
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    const first = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const firstLaunch = first.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(firstLaunch.launch?.outcome).toBe("launched");
    const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;

    // The candidate records criterion-level evidence in a complete Ask, plus
    // an audit Run, and the tmux Session exits (dies)
    // without ever calling `session reconcile` itself -- the exact situation
    // this Action's continuation loop must notice on its own.
    recordClearProbeEvidence(fixture.workspace, session);
    completeActionInWorktree(session.worktree_path, "define-contract");
    mkdirSync(path.join(session.worktree_path, ".arcadia", "asks"), { recursive: true });
    writeFileSync(path.join(session.worktree_path, ".arcadia", "asks", "agent-ask-complete-define-contract.yaml"), JSON.stringify({
      agent_ask: "v1", request_id: "complete-define-contract", project: "test-project", intent: "complete",
      target_ref: "action/define-contract", desired_result: "Record the contract's proven completion.",
      candidate_revision: git(session.worktree_path, ["rev-parse", "HEAD"]).trim(),
      evidence: [{ criterion: "The contract exists.", status: "met", note: "docs/contract.md was produced." }],
      requested_authority: "apply_if_approved"
    }) + "\n");
    git(session.worktree_path, ["add", ".arcadia/asks"]);
    git(session.worktree_path, ["commit", "-m", "draft criterion-level completion evidence"]);
    recordPassingRun(fixture.workspace, session.work_item_id);
    tmux.live.delete(session.tmux_session_name);

    const second = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const secondResult = second.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(secondResult.reconciled).toHaveLength(1);
    // Automatic mechanical completion settled onto the candidate's own
    // worktree/branch; the checked-in base repository has not merged that PR
    // yet, so this tick's own launch attempt still only sees the old pointer.
    expect(secondResult.reconciled[0]?.outcome).toBe("accepted_completion");
    expect(secondResult.launch?.outcome).toBe("skipped");

    // The operator (or bound CI) merges the candidate's PR -- an approval
    // boundary this worker never crosses itself.
    git(fixture.repo, ["fetch", session.worktree_path, session.branch]);
    git(fixture.repo, ["merge", "--ff-only", "FETCH_HEAD"]);

    const third = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 120_000), capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const thirdResult = third.projects.find((entry) => entry.projectSlug === "test-project")!;
    // No new human session, chat, or Launch click: the very next tick after
    // the merge landed launches the next eligible Action on its own.
    expect(thirdResult.baseBranchAdvance?.changed).toBe(true);
    expect(thirdResult.launch?.outcome).toBe("launched");
    expect(thirdResult.launch?.actionKey).toBe("test-project/second-action");
    expect(tmux.launches).toHaveLength(2);
  });

  it("never silently reverts a manual reset: no fast-forward while production is Off, and a logged one under an in-scope Active policy (Issue #608)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    const log = vi.fn();
    const origin = path.join(fixture.root, "origin.git");
    git(fixture.root, ["clone", "-q", "--bare", fixture.repo, origin]);
    git(fixture.repo, ["remote", "add", "origin", origin]);
    writeFileSync(path.join(fixture.repo, "REMOTE.md"), "on the remote\n");
    git(fixture.repo, ["add", "REMOTE.md"]);
    git(fixture.repo, ["commit", "-qm", "remote tip"]);
    git(fixture.repo, ["push", "-q", "origin", "main"]);
    const remoteTip = git(fixture.repo, ["rev-parse", "HEAD"]).trim();
    // The operator's deliberate manual reset of a DB-active Project.
    git(fixture.repo, ["reset", "-q", "--hard", "HEAD~1"]);
    const resetTo = git(fixture.repo, ["rev-parse", "HEAD"]).trim();

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, log, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(git(fixture.repo, ["rev-parse", "HEAD"]).trim()).toBe(resetTo);

    activatePolicy(fixture);
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), log, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(git(fixture.repo, ["rev-parse", "HEAD"]).trim()).toBe(remoteTip);
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("Fast-forwarded test-project's checkout") && line.includes(`${resetTo} -> ${remoteTip}`))).toBe(true);
  });

  it("escalates once, with the exact remedy, when the in-scope checkout cannot fast-forward onto its remote", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    const log = vi.fn();
    const origin = path.join(fixture.root, "origin.git");
    git(fixture.root, ["clone", "-q", "--bare", fixture.repo, origin]);
    git(fixture.repo, ["remote", "add", "origin", origin]);
    writeFileSync(path.join(fixture.repo, "REMOTE.md"), "on the remote\n");
    git(fixture.repo, ["add", "REMOTE.md"]);
    git(fixture.repo, ["commit", "-qm", "remote tip"]);
    git(fixture.repo, ["push", "-q", "origin", "main"]);
    git(fixture.repo, ["reset", "-q", "--hard", "HEAD~1"]);
    // An untracked file the remote tip would overwrite: the fast-forward refuses on every tick.
    writeFileSync(path.join(fixture.repo, "REMOTE.md"), "local scratch\n");
    activatePolicy(fixture);

    for (const offset of [0, 60_000, 120_000]) {
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offset), log, agentWorktreeRoot: fixture.agentWorktreeRoot })
      );
    }

    const escalations = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalations).toEqual([expect.objectContaining({ kind: "base_not_synced", message: expect.stringContaining("REMOTE.md"), remedy: expect.stringContaining(fixture.repo) })]);
    const pings = withReadOnlyDatabase(fixture.workspace, (db) => db.prepare("SELECT message, kind FROM operator_pings").all()) as Array<{ message: string; kind: string }>;
    expect(pings.filter((ping) => ping.message.includes("fast-forward"))).toHaveLength(1);

    // Clearing the cause clears the escalation on the next observation.
    rmSync(path.join(fixture.repo, "REMOTE.md"));
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 180_000), log, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db))).toEqual([]);
  });

  it("detects a base branch advance independent of its own completion signal and records one event with no Mission Log write or commit", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();

    const before = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(before.projects[0]?.baseBranchAdvance?.changed).toBe(false);

    // Simulate a PR merging onto main by a means entirely outside this
    // worker's own admission/completion pipeline.
    writeFileSync(path.join(fixture.repo, "EXTERNAL.md"), "merged externally\n");
    git(fixture.repo, ["add", "EXTERNAL.md"]);
    git(fixture.repo, ["commit", "-m", "external merge"]);
    const newSha = git(fixture.repo, ["rev-parse", "HEAD"]).trim();
    const headBefore = newSha;
    const commitsBefore = git(fixture.repo, ["rev-list", "--count", "HEAD"]).trim();

    const after = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const advance = after.projects[0]?.baseBranchAdvance;
    expect(advance?.changed).toBe(true);
    expect(advance?.newSha).toBe(newSha);

    // The event row is the durable record.
    const events = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT event_type, payload_json FROM events WHERE event_type = 'managed_production.base_branch_advanced'").all()
    ) as Array<{ event_type: string; payload_json: string }>;
    expect(events).toHaveLength(1);
    const payload = JSON.parse(events[0].payload_json);
    expect(payload.newSha).toBe(newSha);
    expect(payload.projectSlug).toBe("test-project");

    // The dedup row stays authoritative too.
    const observation = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT observed_sha FROM production_base_branch_observations WHERE project_slug = 'test-project'").get()
    ) as { observed_sha: string } | undefined;
    expect(observation?.observed_sha).toBe(newSha);

    // No Mission Log section and no commit: the advance is machine telemetry,
    // not a human narrative entry, and the tick writes nothing to Git.
    expect(existsSync(path.join(fixture.repo, "MISSION_LOG.md"))).toBe(false);
    expect(git(fixture.repo, ["rev-parse", "HEAD"]).trim()).toBe(headBefore);
    expect(git(fixture.repo, ["rev-list", "--count", "HEAD"]).trim()).toBe(commitsBefore);

    // A second tick over the unchanged base is a no-op: re-reading its own
    // history as an advance (the self-trigger loop the Mission Log commit used
    // to cause) can no longer happen, and no second event is recorded.
    const stillNoOp = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 120_000), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(stillNoOp.projects[0]?.baseBranchAdvance?.changed).toBe(false);

    const eventsAfter = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT event_type FROM events WHERE event_type = 'managed_production.base_branch_advanced'").all()
    ) as Array<{ event_type: string }>;
    expect(eventsAfter).toHaveLength(1);
    expect(existsSync(path.join(fixture.repo, "MISSION_LOG.md"))).toBe(false);
  });

  it("surfaces an Agent Ask merged onto the base branch as a pending approval, and reports a broken one once per version", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    const lines: string[] = [];
    const tick = (offsetMs: number) => withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs), agentWorktreeRoot: fixture.agentWorktreeRoot,
        log: (message) => lines.push(message)
      })
    );
    const pendingIds = () => withReadOnlyDatabase(fixture.workspace, (db) => listUnsettledAgentAskProposals(db).map((row) => row.requestId));
    const asksDir = path.join(fixture.repo, ".arcadia", "asks");

    tick(0);
    expect(pendingIds()).toEqual([]);

    // A cloud session's Asks reach main through a merged pull request; no
    // agent-ask command ever runs on this machine. The complete Ask is left
    // for the worker's own evidence-based settlement, not surfaced.
    mkdirSync(asksDir, { recursive: true });
    writeFileSync(
      path.join(asksDir, "agent-ask-merged-from-cloud.yaml"),
      `${JSON.stringify({ agent_ask: "v1", request_id: "merged-from-cloud", project: "test-project", intent: "log", desired_result: "Record that a cloud session shipped something." })}\n`
    );
    writeFileSync(
      path.join(asksDir, "agent-ask-complete-elsewhere.yaml"),
      `${JSON.stringify({
        agent_ask: "v1", request_id: "complete-elsewhere", project: "test-project", intent: "complete", target_ref: "action/define-contract",
        desired_result: "Complete it.", candidate_revision: "0123456", evidence: [{ criterion: "completion", status: "met", note: "Completed elsewhere." }]
      })}\n`
    );
    writeFileSync(path.join(asksDir, "agent-ask-broken.yaml"), "agent_ask: v1\nintent: log\n");
    git(fixture.repo, ["add", ".arcadia"]);
    git(fixture.repo, ["commit", "-m", "merge cloud asks"]);
    // An Ask that only sits in the working tree was never merged, so it is
    // never surfaced, however valid it is.
    writeFileSync(
      path.join(asksDir, "agent-ask-never-merged.yaml"),
      `${JSON.stringify({ agent_ask: "v1", request_id: "never-merged", project: "test-project", intent: "log", desired_result: "Only on disk." })}\n`
    );

    // With production Off, nothing surfaces on its own.
    const off = tick(30_000);
    expect(off.projects[0]?.askSurfacing ?? null).toBeNull();
    expect(pendingIds()).toEqual([]);

    activatePolicy(fixture);
    const surfaced = tick(60_000);
    expect(surfaced.projects[0]?.askSurfacing?.discovered).toEqual(["merged-from-cloud"]);
    expect(surfaced.projects[0]?.askSurfacing?.failed.map((failure) => path.basename(failure.path))).toEqual(["agent-ask-broken.yaml"]);
    expect(pendingIds()).toEqual(["merged-from-cloud"]);
    expect(lines.filter((line) => line.includes("Surfaced merged Agent Ask merged-from-cloud"))).toHaveLength(1);
    const brokenReports = () => lines.filter((line) => line.includes("agent-ask-broken.yaml") && line.includes("could not be surfaced"));
    expect(brokenReports()).toHaveLength(1);

    // The next tick changes nothing: the Ask is already pending and the broken
    // file's version was already reported.
    const again = tick(120_000);
    expect(again.projects[0]?.askSurfacing?.discovered).toEqual([]);
    expect(pendingIds()).toEqual(["merged-from-cloud"]);
    expect(brokenReports()).toHaveLength(1);

    // Editing the broken file is a new version, reported once more.
    writeFileSync(path.join(asksDir, "agent-ask-broken.yaml"), "agent_ask: v1\nintent: log\nproject: test-project\n");
    git(fixture.repo, ["add", ".arcadia/asks/agent-ask-broken.yaml"]);
    git(fixture.repo, ["commit", "-m", "edit broken ask"]);
    tick(180_000);
    expect(brokenReports()).toHaveLength(2);
    expect(pendingIds()).toEqual(["merged-from-cloud"]);
  });

  it("reports a base advance's previous and new SHA through the read-only production surface", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const previousSha = git(fixture.repo, ["rev-parse", "HEAD"]).trim();
    writeFileSync(path.join(fixture.repo, "EXTERNAL.md"), "merged externally\n");
    git(fixture.repo, ["add", "EXTERNAL.md"]);
    git(fixture.repo, ["commit", "-m", "external merge"]);
    const newSha = git(fixture.repo, ["rev-parse", "HEAD"]).trim();

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );

    const records = withReadOnlyDatabase(fixture.workspace, (db) => listRecentBaseBranchAdvances(db));
    expect(records).toHaveLength(1);
    expect(records[0]?.projectSlug).toBe("test-project");
    expect(records[0]?.previousSha).toBe(previousSha);
    expect(records[0]?.newSha).toBe(newSha);

    const rendered = renderProductionStatusSuccess({
      ok: true,
      command: "production.status",
      workspace: fixture.workspace,
      data: {
        read: { status: "unreadable", reason: "fixture" } as never,
        display: { state: "off", label: "Off", observedAt: fixture.now.toISOString() },
        liveAdmissions: 0,
        admissions: [],
        baseBranchAdvances: records,
        launchBlockers: [],
        operatorEscalations: [],
        offConsequence: "Off.",
        controlDeadlines: PRODUCTION_CONTROL_DEADLINES
      },
      artifacts: [],
      warnings: []
    }).join("\n");
    expect(rendered).toContain(previousSha.slice(0, 12));
    expect(rendered).toContain(newSha.slice(0, 12));
  });

  it("logs a repeatedly failing base-branch observation once, not every tick, and retries only after the backoff or an input change", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    const log = vi.fn();
    const failureLines = () =>
      log.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("Base branch observation failed for test-project"));

    // Break `resolveBaseBranch` deterministically: rename the local branch
    // away from main/master with no origin/HEAD configured, so every future
    // `detectBaseBranchAdvance` call for this Project throws the same error
    // until the repository's git state changes.
    git(fixture.repo, ["branch", "-m", "renamed-away"]);

    const first = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, log, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(first.projects[0]?.baseBranchAdvance).toBeNull();
    expect(failureLines()).toHaveLength(1);
    expect(failureLines()[0]).toContain("could not determine the local base branch");

    const failureRow = () =>
      withReadOnlyDatabase(fixture.workspace, (db) =>
        db
          .prepare("SELECT repository_path, message, first_failed_at, last_attempted_at FROM production_base_branch_observation_failures WHERE project_slug = 'test-project'")
          .get()
      ) as { repository_path: string; message: string; first_failed_at: string; last_attempted_at: string } | undefined;
    const recordedAfterFirst = failureRow();
    expect(recordedAfterFirst?.message).toContain("could not determine the local base branch");

    // Two more ticks over the same unresolved failure, well inside the
    // backoff window, must not re-log it -- before this fix, the named line
    // repeated on every ~2s producer tick (observed as "Base branch
    // observation failed for living-songbook" roughly every ~70-85s).
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), log, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 120_000), log, agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(failureLines()).toHaveLength(1);
    // Not re-attempted either: the failure record's own timestamp is untouched.
    expect(failureRow()?.last_attempted_at).toBe(recordedAfterFirst?.last_attempted_at);

    // Once the backoff interval elapses, the tick retries (spends a fresh git
    // spawn) even though nothing about the repository changed -- but an
    // identical outcome is still not re-logged.
    const afterBackoff = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + BASE_BRANCH_OBSERVATION_FAILURE_RETRY_MS + 1_000),
        log,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(afterBackoff.projects[0]?.baseBranchAdvance).toBeNull();
    expect(failureLines()).toHaveLength(1);
    expect(failureRow()?.last_attempted_at).not.toBe(recordedAfterFirst?.last_attempted_at);

    // Fixing the repository's git state and letting the next backoff-gated
    // attempt run (comfortably past the previous attempt's own backoff
    // window) recovers, and the failure record clears rather than lingering
    // as a stale row.
    git(fixture.repo, ["branch", "-m", "main"]);
    const recovered = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 2 * BASE_BRANCH_OBSERVATION_FAILURE_RETRY_MS + 5_000),
        log,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(recovered.projects[0]?.baseBranchAdvance?.changed).toBe(false);
    expect(failureRow()).toBeUndefined();
  });

  it("does not re-walk and re-parse the repository tree once per open Action: discoverDocs call count is independent of the Plan's Action count", () => {
    const countDiscoverDocsCalls = (secondAction: boolean) => {
      const fixture = preparedFixture({ secondAction });
      const tmux = new FakeTmux();
      activatePolicy(fixture);
      const spy = vi.spyOn(discoverModule, "discoverDocs");
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles,
          adapters,
          tmux,
          now: fixture.now,
          capacityObservation: fixtureCapacityObservation(),
          agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
      const calls = spy.mock.calls.length;
      spy.mockRestore();
      return calls;
    };

    // Before this fix, `buildProjectSchedule` re-discovered (walked and
    // YAML-parsed) the whole repository tree once per still-open Action via
    // `resolveActionReadiness`, so the call count scaled with the Plan's
    // Action count. It must now be a small constant per Project per tick.
    const withOneAction = countDiscoverDocsCalls(false);
    const withTwoActions = countDiscoverDocsCalls(true);
    expect(withOneAction).toBeGreaterThan(0);
    expect(withTwoActions).toBe(withOneAction);
  });

  it("buildAgentQueue reads the repository tree a fixed number of times per Project, not once per Action", () => {
    const fixture = preparedFixture({ secondAction: true });
    // Make second-action depend on the still-open define-contract, so
    // inspectProject's second (dependency-blocked) loop -- the one this fix
    // also touched -- is exercised, not only the ready-Action loop.
    const planPath = path.join(fixture.repo, "docs", "plans", "copy-proof.md");
    const plan = readFileSync(planPath, "utf8").replace(
      '      - The second thing exists.\n    decisions: ["0001"]',
      '      - The second thing exists.\n    decisions: ["0001"]\n    depends_on: ["define-contract"]'
    );
    writeFileSync(planPath, plan);

    const spy = vi.spyOn(discoverModule, "discoverDocs");
    const queue = withDatabase(fixture.workspace, (db) => buildAgentQueue(db, { now: fixture.now }));
    const calls = spy.mock.calls.length;
    spy.mockRestore();

    expect(queue.ready.map((entry) => entry.actionId)).toEqual(["define-contract"]);
    expect(queue.attention.some((entry) => entry.actionId === "second-action")).toBe(true);
    // Fixed per-Project cost (resolveDispatch, the operator gate's open-Decision
    // read, resolveReadySet, and inspectProject's own read), not one re-walk
    // per ready or blocked Action -- before this fix it grew with each.
    expect(calls).toBe(4);
  });

  it("stops retrying an Action after its repair budget is exhausted, then resumes once the budget is reset", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    tmux.failLaunch = true;
    activatePolicy(fixture);

    for (let attempt = 0; attempt < PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction; attempt++) {
      const result = withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles,
          adapters,
          tmux,
          now: new Date(fixture.now.getTime() + attempt * 1000),
          capacityObservation: fixtureCapacityObservation(),
          agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
      const project = result.projects.find((entry) => entry.projectSlug === "test-project")!;
      expect(project.launch?.outcome).toBe("failed");
    }
    expect(tmux.launches).toHaveLength(0);

    // Issue #703 / CodeRabbit PR #708: the escalation must exist the instant
    // the final failed attempt pushes `attempts` to the limit -- not only on
    // a later tick's pre-launch check -- so an Action that becomes
    // ineligible for another launch attempt before that check runs (Off, a
    // paused Project, a competing lease) still leaves the exhausted budget
    // visible to `arcadia production status`.
    const escalationsAfterLastFailure = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    const escalationAfterLastFailure = escalationsAfterLastFailure.find((entry) => entry.actionKey === "test-project/define-contract");
    expect(escalationAfterLastFailure?.kind).toBe("repair_budget_exhausted");
    expect(escalationAfterLastFailure?.remedy).toContain("arcadia production reset-repair-budget test-project/define-contract");
    // Decision 0223: a tmux launch failure spends the budget on a shared cause, so this exhaustion is a global stop, never held.
    withReadOnlyDatabase(fixture.workspace, (db) => {
      expect(db.prepare("SELECT attempts, local_attempts FROM production_repair_attempts WHERE action_key = 'test-project/define-contract'").get()).toMatchObject({ local_attempts: 0 });
      expect(operatorHeldEscalation(db, "test-project/define-contract")).toBeNull();
    });

    const exhausted = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 10_000),
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const exhaustedProject = exhausted.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(exhaustedProject.launch?.outcome).toBe("repair_budget_exhausted");

    const escalationsBeforeReset = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    const escalation = escalationsBeforeReset.find((entry) => entry.actionKey === "test-project/define-contract");
    expect(escalation?.kind).toBe("repair_budget_exhausted");
    expect(escalation?.remedy).toContain("arcadia production reset-repair-budget test-project/define-contract");

    tmux.failLaunch = false;
    withDatabase(fixture.workspace, (db) => resetProductionRepairBudget(db, "test-project/define-contract"));

    // Resetting the budget also clears the escalation immediately, rather
    // than waiting for the next tick's launch to succeed.
    const escalationsAfterReset = withReadOnlyDatabase(fixture.workspace, (db) => listOperatorEscalations(db));
    expect(escalationsAfterReset.find((entry) => entry.actionKey === "test-project/define-contract")).toBeUndefined();

    const recovered = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + 20_000),
        capacityObservation: fixtureCapacityObservation(),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const recoveredProject = recovered.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(recoveredProject.launch?.outcome).toBe("launched");
  });

  it("flags a live Session stalled once its tmux pane and Run state stop changing, without releasing its lease or relaunching", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    const launchTick = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(launchTick.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    tmux.paneOutput.set(session.tmux_session_name, "$ claude is thinking...\n");

    // First observation of a live Session only establishes a baseline -- it
    // must never flag on sight, or every live Session in the portfolio would
    // flag the moment this capability ships.
    const baselineTick = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    expect(baselineTick.projects[0]?.reconciled).toHaveLength(0);
    const afterBaseline = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(afterBaseline.stall_flagged_at).toBeNull();
    expect(afterBaseline.last_activity_at).not.toBeNull();

    // The pane text and Run state never change again. Once the stall deadline
    // has elapsed since the baseline, the Session is flagged -- but its lease
    // (still `status = 'running'`) is untouched, so no relaunch is attempted.
    const stallTick = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux,
        now: new Date(fixture.now.getTime() + 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const stallResult = stallTick.projects.find((entry) => entry.projectSlug === "test-project")!;
    expect(stallResult.reconciled).toHaveLength(0);
    expect(stallResult.launch?.outcome).toBe("skipped");
    expect(stallResult.launch?.reason).toContain(session.id);

    const flagged = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(flagged.stall_flagged_at).not.toBeNull();
    expect(flagged.status).toBe("running");
    expect(tmux.launches).toHaveLength(1);

    const events = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT payload_json FROM events WHERE event_type = 'managed_production.session_stalled'").all()
    ) as Array<{ payload_json: string }>;
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0].payload_json).sessionId).toBe(session.id);

    // A later tick over the same unchanged state does not re-flag or re-record.
    const stillStalledTick = withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux,
        now: new Date(fixture.now.getTime() + 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 120_000),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    expect(stillStalledTick.projects.find((entry) => entry.projectSlug === "test-project")?.launch?.outcome).toBe("skipped");
    const eventsAfter = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT payload_json FROM events WHERE event_type = 'managed_production.session_stalled'").all()
    ) as Array<{ payload_json: string }>;
    expect(eventsAfter).toHaveLength(1);

    // The Session's tmux resumes producing new output: the flag clears, and
    // `sessionView` stops surfacing it as needs-attention.
    tmux.paneOutput.set(session.tmux_session_name, "$ claude wrote a file\n");
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux,
        now: new Date(fixture.now.getTime() + 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 180_000),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const recovered = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(recovered.stall_flagged_at).toBeNull();
  });

  it("never flags a live Session doing real long-running work, even past the stall deadline", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;

    // Every tick sees fresh pane output -- a slow but genuinely working agent,
    // e.g. mid-build or mid-test-suite -- spanning well past the deadline.
    const ticks = 5;
    const stepMs = Math.floor((PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs * 2) / ticks);
    for (let i = 1; i <= ticks; i++) {
      tmux.paneOutput.set(session.tmux_session_name, `$ still working, step ${i}\n`);
      withDatabase(fixture.workspace, (db) =>
        runManagedProductionTick(db, fixture.workspace, {
          profiles, adapters, tmux, now: new Date(fixture.now.getTime() + i * stepMs), agentWorktreeRoot: fixture.agentWorktreeRoot
        })
      );
    }

    const stillWorking = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(stillWorking.stall_flagged_at).toBeNull();
    const events = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT 1 FROM events WHERE event_type = 'managed_production.session_stalled'").all()
    );
    expect(events).toHaveLength(0);
  });

  it("a failed or unavailable pane capture never falsely clears a stall flag or masks a real one", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    tmux.paneOutput.set(session.tmux_session_name, "$ steady state\n");

    // Baseline, then flag stalled with a successful (unchanging) capture.
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux,
        now: new Date(fixture.now.getTime() + 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const flagged = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(flagged.stall_flagged_at).not.toBeNull();

    // Capture starts failing (transiently unavailable) while the Run state
    // still hasn't changed either. A failed capture must not look like a
    // change -- it must neither clear the existing flag nor be needed to
    // sustain it.
    tmux.failCapture = true;
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux,
        now: new Date(fixture.now.getTime() + 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 60_000),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const stillFlagged = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(stillFlagged.stall_flagged_at).not.toBeNull();

    const events = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT 1 FROM events WHERE event_type = 'managed_production.session_stalled'").all()
    );
    // Still exactly one -- capture failure did not cause a second flag/event.
    expect(events).toHaveLength(1);
  });

  it("a first-ever successful pane capture after earlier failures only establishes a baseline, never counted as progress", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    tmux.failCapture = true;

    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: fixture.now, capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );
    const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;

    // Establishes the overall baseline (last_activity_at) with a failed capture.
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, { profiles, adapters, tmux, now: new Date(fixture.now.getTime() + 60_000), agentWorktreeRoot: fixture.agentWorktreeRoot })
    );

    // Crosses the deadline entirely on failed captures (Run state never
    // changes either), so the Session is flagged on run/receipt grounds alone.
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux,
        now: new Date(fixture.now.getTime() + 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const flagged = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(flagged.stall_flagged_at).not.toBeNull();
    expect(flagged.last_pane_signature).toBeNull();

    // Capture starts succeeding for the very first time. This is our first
    // ever look at the pane, not evidence anything changed -- it must not
    // clear the flag or reset the deadline clock.
    tmux.failCapture = false;
    tmux.paneOutput.set(session.tmux_session_name, "$ whatever was already on screen\n");
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux,
        now: new Date(fixture.now.getTime() + 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 60_000),
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
    const stillFlagged = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    expect(stillFlagged.stall_flagged_at).not.toBeNull();
    expect(stillFlagged.last_pane_signature).not.toBeNull();
  });
});

describe("bounded session lifetime", () => {
  function activateScope(fixture: ReturnType<typeof preparedFixture>, extra: Partial<ProductionScope> = {}) {
    const scope = normalizeProductionScope({ ...productionScope, ...extra });
    withDatabase(fixture.workspace, (db) =>
      activateProduction(db, { requestId: "policy-grant-lifetime", scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator" })
    );
  }
  function tickAtMs(fixture: ReturnType<typeof preparedFixture>, tmux: FakeTmux, offsetMs: number, capacity = false) {
    return withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs),
        capacityObservation: capacity ? fixtureCapacityObservation() : undefined,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
  }
  function launched(fixture: ReturnType<typeof preparedFixture>, tmux: FakeTmux) {
    tickAtMs(fixture, tmux, 0, true);
    return withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
  }
  const lease = (fixture: ReturnType<typeof preparedFixture>) => withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo));
  const receiptOf = (fixture: ReturnType<typeof preparedFixture>, id: string) => withReadOnlyDatabase(fixture.workspace, (db) => getSessionExitReceipt(db, id));
  const MIN = 60_000;

  it("ends a still-progressing Session at the policy time limit, writes a receipt with the reason, releases the lease and keeps the worktree", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activateScope(fixture, { sessionTimeLimitMs: 30 * MIN });
    const session = launched(fixture, tmux);

    // Fresh output every tick: progressing, within its limit -- never killed.
    tmux.paneOutput.set(session.tmux_session_name, "$ step 1\n");
    tickAtMs(fixture, tmux, 10 * MIN);
    tmux.paneOutput.set(session.tmux_session_name, "$ step 2\n");
    tickAtMs(fixture, tmux, 29 * MIN);
    expect(tmux.killed).toEqual([]);
    expect(lease(fixture)?.id).toBe(session.id);

    tmux.paneOutput.set(session.tmux_session_name, "$ step 3\n");
    tickAtMs(fixture, tmux, 31 * MIN);

    // The stop tick only ends tmux; preserve and reconcile wait for the next
    // tick so the killed process tree can finish writing.
    expect(tmux.killed).toEqual([session.tmux_session_name]);
    expect(lease(fixture)?.id).toBe(session.id);
    expect(receiptOf(fixture, session.id)).toBeNull();
    tickAtMs(fixture, tmux, 32 * MIN);
    expect(lease(fixture)).toBeNull();
    const receipt = receiptOf(fixture, session.id)!;
    expect(receipt.reason).toContain("Stopped by Arcadia");
    expect(receipt.reason).toContain("time limit of 30 minutes");
    expect(JSON.parse(receipt.evidence_json!).stopReason).toContain("time limit");
    // Only tmux was ended: the worktree and its branch are still there.
    expect(existsSync(session.worktree_path)).toBe(true);
    expect(execFileSync("git", ["rev-parse", "--verify", session.branch], { cwd: fixture.repo, encoding: "utf8" }).trim()).not.toBe("");
    const events = withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT payload_json FROM events WHERE event_type = 'managed_production.session_stopped'").all()
    ) as Array<{ payload_json: string }>;
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0].payload_json).kind).toBe("time_limit");
  });

  it("a per-launch time_limit_ms overrides the policy and the default", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activateScope(fixture, { sessionTimeLimitMs: 90 * MIN });
    const session = launched(fixture, tmux);
    withDatabase(fixture.workspace, (db) => db.prepare("UPDATE agent_sessions SET time_limit_ms = ? WHERE id = ?").run(5 * MIN, session.id));

    tmux.paneOutput.set(session.tmux_session_name, "$ step 1\n");
    tickAtMs(fixture, tmux, 6 * MIN);
    expect(tmux.killed).toEqual([session.tmux_session_name]);
    tickAtMs(fixture, tmux, 7 * MIN);
    expect(receiptOf(fixture, session.id)!.reason).toContain("time limit of 5 minutes");
  });

  it.each([
    ["permission_prompt", "Do you want to proceed?\n 1. Yes\n 2. No\n"],
    ["auth_failure", "API Error: 401 authentication_error. Please run /login\n"],
    ["provider_limit", "Claude usage limit reached. Your limit will reset at 5pm.\n"]
  ])("ends a Session whose pane shows a %s that persisted past the stall deadline, and not before", (paneClass, pane) => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const session = launched(fixture, tmux);
    tmux.paneOutput.set(session.tmux_session_name, pane);

    tickAtMs(fixture, tmux, MIN); // baseline
    tickAtMs(fixture, tmux, 10 * MIN); // blocked, but inside the stall deadline
    expect(tmux.killed).toEqual([]);
    expect(lease(fixture)?.id).toBe(session.id);

    const stopAt = MIN + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1;
    tickAtMs(fixture, tmux, stopAt);
    expect(tmux.killed).toEqual([session.tmux_session_name]);
    tickAtMs(fixture, tmux, stopAt + MIN);
    expect(lease(fixture)).toBeNull();
    const receipt = receiptOf(fixture, session.id)!;
    expect(receipt.reason).toContain("Stopped by Arcadia");
    expect(receipt.reason).toContain(paneClass.replace("_", " "));
    expect(existsSync(session.worktree_path)).toBe(true);
  });

  it("ignores a permission prompt in a headless Session's tool output, but still stops it for an auth failure", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const session = launched(fixture, tmux);
    // A headless Session has a recorded log; its pane is tool output.
    mkdirSync(path.dirname(sessionLogPath(fixture.workspace, session.id)), { recursive: true });
    writeFileSync(sessionLogPath(fixture.workspace, session.id), "");
    tmux.paneOutput.set(session.tmux_session_name, "tool_result: if (confirm) { ask('Do you want to proceed?') }\n");
    tickAtMs(fixture, tmux, MIN);
    const late = MIN + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1;
    tickAtMs(fixture, tmux, late);
    expect(tmux.killed).toEqual([]);
    expect(lease(fixture)?.id).toBe(session.id);

    // An auth failure is still blocking for a headless Session.
    tmux.paneOutput.set(session.tmux_session_name, "API Error: 401 authentication_error. Please run /login\n");
    tickAtMs(fixture, tmux, late + MIN);
    tickAtMs(fixture, tmux, late + MIN + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1);
    expect(tmux.killed).toEqual([session.tmux_session_name]);
  });

  it("scans only the last few pane lines: a blocking message buried under later output does not stop a silent Session", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const session = launched(fixture, tmux);
    const buried = "Claude usage limit reached.\n" + Array.from({ length: 12 }, (_, i) => `$ later line ${i}`).join("\n") + "\n";
    tmux.paneOutput.set(session.tmux_session_name, buried);
    tickAtMs(fixture, tmux, MIN);
    tickAtMs(fixture, tmux, MIN + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1);
    expect(tmux.killed).toEqual([]);
  });

  it("treats a kill that did not take as no stop: no event, no stop reason, lease held, retried next tick", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activateScope(fixture, { sessionTimeLimitMs: 30 * MIN });
    const session = launched(fixture, tmux);
    tmux.failKill = true;

    tickAtMs(fixture, tmux, 31 * MIN);
    expect(tmux.killed).toEqual([session.tmux_session_name]);
    expect(lease(fixture)?.stop_reason).toBeNull();
    expect(receiptOf(fixture, session.id)).toBeNull();
    const stoppedEvents = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT 1 FROM events WHERE event_type = 'managed_production.session_stopped'").all());
    expect(stoppedEvents()).toHaveLength(0);

    // The next tick retries; now the kill takes and the stop is recorded.
    tmux.failKill = false;
    tickAtMs(fixture, tmux, 32 * MIN);
    expect(tmux.killed).toHaveLength(2);
    expect(stoppedEvents()).toHaveLength(1);
    expect(lease(fixture)?.stop_reason).toContain("time limit");
    tickAtMs(fixture, tmux, 33 * MIN);
    expect(lease(fixture)).toBeNull();
    expect(receiptOf(fixture, session.id)!.reason).toContain("Stopped by Arcadia");
  });

  it("never ends a progressing Session whose pane tail still carries an old blocking message", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const session = launched(fixture, tmux);
    const stale = "Claude usage limit reached. Your limit will reset at 5pm.\nDo you want to proceed?\n";
    for (let i = 1; i <= 6; i++) {
      tmux.paneOutput.set(session.tmux_session_name, `${stale}$ still working, step ${i}\n`);
      tickAtMs(fixture, tmux, i * 10 * MIN);
    }
    expect(tmux.killed).toEqual([]);
    expect(lease(fixture)?.id).toBe(session.id);
    expect(receiptOf(fixture, session.id)).toBeNull();
  });

  it("leaves a stalled Session with no blocking signal alone until its time limit", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const session = launched(fixture, tmux);
    tmux.paneOutput.set(session.tmux_session_name, "$ claude is thinking...\n");
    tickAtMs(fixture, tmux, MIN);
    tickAtMs(fixture, tmux, MIN + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1);
    expect(lease(fixture)?.stall_flagged_at).not.toBeNull();
    expect(tmux.killed).toEqual([]);

    tickAtMs(fixture, tmux, PRODUCTION_CONTROL_DEADLINES.defaultSessionTimeLimitMs + MIN);
    expect(tmux.killed).toEqual([session.tmux_session_name]);
    tickAtMs(fixture, tmux, PRODUCTION_CONTROL_DEADLINES.defaultSessionTimeLimitMs + 2 * MIN);
    expect(lease(fixture)).toBeNull();
    expect(receiptOf(fixture, session.id)!.reason).toContain("time limit of 120 minutes");
  });

  it("falls back to the default limit when no policy is readable", () => {
    const db = new BetterSqlite3(":memory:");
    expect(resolveSessionTimeLimitMs(db, { time_limit_ms: null })).toBe(PRODUCTION_CONTROL_DEADLINES.defaultSessionTimeLimitMs);
    expect(resolveSessionTimeLimitMs(db, { time_limit_ms: 7 * MIN })).toBe(7 * MIN);
    db.close();
  });
});

describe("a Session that dies on a provider sign-in failure (Issue #1155)", () => {
  const MIN = 60_000;
  const tickAt = (fixture: ReturnType<typeof preparedFixture>, tmux: FakeTmux, offsetMs: number, log?: (line: string) => void) =>
    withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles, adapters, tmux, now: new Date(fixture.now.getTime() + offsetMs),
        capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
        ...(log ? { log } : {})
      })
    );
  const projectOf = (result: ReturnType<typeof tickAt>) => result.projects.find((entry) => entry.projectSlug === "test-project")!;
  const scheduling = (fixture: ReturnType<typeof preparedFixture>) =>
    withReadOnlyDatabase(fixture.workspace, (db) => getSchedulingProject(db, "test-project"));
  const blockers = (fixture: ReturnType<typeof preparedFixture>) => withReadOnlyDatabase(fixture.workspace, (db) => listLaunchBlockers(db));
  const repairAttempts = (fixture: ReturnType<typeof preparedFixture>) =>
    withReadOnlyDatabase(fixture.workspace, (db) => db.prepare("SELECT action_key, attempts FROM production_repair_attempts").all());
  const lease = (fixture: ReturnType<typeof preparedFixture>) => withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo));

  /** The tick launches the Session; it then exits nonzero with `resultText` as its terminal result event. */
  function launchThenExit(fixture: ReturnType<typeof preparedFixture>, tmux: FakeTmux, resultText: string | null, offsetMs = 0) {
    tickAt(fixture, tmux, offsetMs);
    const session = lease(fixture)!;
    withDatabase(fixture.workspace, (db) => db.prepare("UPDATE agent_sessions SET exit_status = 1 WHERE id = ?").run(session.id));
    if (resultText !== null) {
      mkdirSync(path.dirname(sessionLogPath(fixture.workspace, session.id)), { recursive: true });
      writeFileSync(sessionLogPath(fixture.workspace, session.id), [
        JSON.stringify({ type: "system", subtype: "init" }),
        JSON.stringify({ type: "result", subtype: "success", is_error: true, result: resultText }),
        "arcadia: provider exited with status 1"
      ].join("\n") + "\n");
    }
    tmux.live.delete(session.tmux_session_name);
    return session;
  }
  const SIGNED_OUT = "Failed to authenticate: OAuth session expired and could not be refreshed";

  it("spends no failed-Run budget, does not pause the Project and surfaces a durable sign-in blocker with the remedy", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const session = launchThenExit(fixture, tmux, SIGNED_OUT);
    const log = vi.fn();

    const result = tickAt(fixture, tmux, MIN, log);

    expect(projectOf(result).reconciled).toEqual([{ sessionId: session.id, outcome: "failed_execution" }]);
    expect(scheduling(fixture)).toMatchObject({ failedRuns: 0, pausedReason: null, pausedDecisionId: null });
    const recorded = blockers(fixture);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      projectSlug: "test-project", code: "provider_sign_in_failed",
      actionKey: "test-project/define-contract", observedAt: new Date(fixture.now.getTime() + MIN).toISOString()
    });
    expect(recorded[0].reason).toContain(session.id);
    expect(recorded[0].reason).toContain("claude-code-cli");
    expect(recorded[0].reason).toContain("claude auth login");
    expect(recorded[0].reason).toContain("claude setup-token");
    expect(recorded[0].reason).toContain(new Date(fixture.now.getTime() + MIN + SIGN_IN_FAILURE_HOLD_MS).toISOString());
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Provider sign-in failure for test-project.*not counted against the failed-Run budget/));

    // The same projection `arcadia production status` renders.
    const rendered = renderProductionStatusSuccess({
      ok: true, command: "production.status", workspace: fixture.workspace,
      data: {
        read: { status: "unreadable", reason: "fixture" } as never,
        display: { state: "off", label: "Off", observedAt: fixture.now.toISOString() },
        liveAdmissions: 0, admissions: [], baseBranchAdvances: [], launchBlockers: recorded, operatorEscalations: [],
        offConsequence: "Off.", controlDeadlines: PRODUCTION_CONTROL_DEADLINES
      },
      artifacts: [], warnings: []
    }).join("\n");
    expect(rendered).toContain("test-project [provider_sign_in_failed]");
    expect(rendered).toContain("claude auth login");
  });

  it("launches nothing, reserves no Session and counts no repair attempt inside the hold, then launches again after it", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    launchThenExit(fixture, tmux, SIGNED_OUT);
    tickAt(fixture, tmux, MIN); // reconciles the exit and records the blocker
    const recorded = blockers(fixture)[0];
    expect(tmux.launches).toHaveLength(1);

    for (const offset of [2 * MIN, 5 * MIN, MIN + SIGN_IN_FAILURE_HOLD_MS - 1_000]) {
      const held = projectOf(tickAt(fixture, tmux, offset));
      expect(held.launch).toMatchObject({ attempted: false, outcome: "skipped", actionKey: "test-project/define-contract" });
      expect(held.launch?.reason).toContain(new Date(fixture.now.getTime() + MIN + SIGN_IN_FAILURE_HOLD_MS).toISOString());
      expect(tmux.launches).toHaveLength(1);
      expect(lease(fixture)).toBeNull();
      expect(repairAttempts(fixture)).toEqual([]);
      expect(scheduling(fixture)).toMatchObject({ failedRuns: 0, pausedReason: null });
      // The hold row is neither cleared nor refreshed by a held tick.
      expect(blockers(fixture)).toEqual([recorded]);
    }

    const after = projectOf(tickAt(fixture, tmux, MIN + SIGN_IN_FAILURE_HOLD_MS));
    expect(after.launch).toMatchObject({ attempted: true, outcome: "launched" });
    expect(tmux.launches).toHaveLength(2);
    expect(blockers(fixture)).toEqual([]);
  });

  it("renews the hold when the relaunched Session dies on the same dead login, still without spending the budget", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    launchThenExit(fixture, tmux, SIGNED_OUT);
    tickAt(fixture, tmux, MIN);
    const relaunchAt = MIN + SIGN_IN_FAILURE_HOLD_MS;
    const second = launchThenExit(fixture, tmux, SIGNED_OUT, relaunchAt);
    expect(tmux.launches).toHaveLength(2);

    tickAt(fixture, tmux, relaunchAt + MIN);
    expect(blockers(fixture)[0]).toMatchObject({
      code: "provider_sign_in_failed", observedAt: new Date(fixture.now.getTime() + relaunchAt + MIN).toISOString()
    });
    expect(blockers(fixture)[0].reason).toContain(second.id);
    expect(scheduling(fixture)).toMatchObject({ failedRuns: 0, pausedReason: null });
    const held = projectOf(tickAt(fixture, tmux, relaunchAt + 2 * MIN));
    expect(held.launch).toMatchObject({ attempted: false, outcome: "skipped" });
    expect(tmux.launches).toHaveLength(2);
  });

  it("consumes no development attempt: three sign-in deaths spaced by the hold never exhaust the lineage, and the fourth and fifth launches run (Issue #1243)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const developmentAttempts = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT ordinal, status, request_id FROM session_role_attempts WHERE role = 'development' ORDER BY ordinal").all() as Array<{ ordinal: number; status: string; request_id: string }>);
    const HOLD = SIGN_IN_FAILURE_HOLD_MS;

    // Dies at t=1m, t=17m and t=33m: each exit is reconciled one minute after its launch.
    const first = launchThenExit(fixture, tmux, SIGNED_OUT);
    tickAt(fixture, tmux, MIN);
    const lineage = developmentAttempts();
    expect(lineage).toEqual([{ ordinal: 1, status: "running", request_id: expect.any(String) }]);
    const dead = [first.id];
    for (const launchAt of [MIN + HOLD, 2 * MIN + 2 * HOLD]) {
      const relaunched = launchThenExit(fixture, tmux, SIGNED_OUT, launchAt);
      dead.push(relaunched.id);
      tickAt(fixture, tmux, launchAt + MIN);
      // The same live attempt, its ordinal unconsumed, after every sign-in death.
      expect(developmentAttempts()).toEqual(lineage);
      expect(blockers(fixture)[0]).toMatchObject({ code: "provider_sign_in_failed" });
    }
    expect(new Set(dead).size).toBe(3);
    expect(scheduling(fixture)).toMatchObject({ failedRuns: 0, pausedReason: null });

    // t=48m: the fourth launch is not refused attempt_limit_exhausted; it resumes the same attempt.
    const fourthAt = 3 * MIN + 3 * HOLD;
    const fourth = projectOf(tickAt(fixture, tmux, fourthAt));
    expect(fourth.launch).toMatchObject({ attempted: true, outcome: "launched" });
    expect(tmux.launches).toHaveLength(4);
    expect(developmentAttempts()).toEqual(lineage);
    expect(blockers(fixture)).toEqual([]);
    expect(repairAttempts(fixture)).toEqual([]);

    // That one dies on the same dead login too; t=63m launches a fifth, still the one attempt.
    const fourthSession = lease(fixture)!;
    withDatabase(fixture.workspace, (db) => db.prepare("UPDATE agent_sessions SET exit_status = 1 WHERE id = ?").run(fourthSession.id));
    mkdirSync(path.dirname(sessionLogPath(fixture.workspace, fourthSession.id)), { recursive: true });
    writeFileSync(sessionLogPath(fixture.workspace, fourthSession.id), JSON.stringify({ type: "result", is_error: true, result: SIGNED_OUT }) + "\n");
    tmux.live.delete(fourthSession.tmux_session_name);
    tickAt(fixture, tmux, fourthAt + MIN);
    expect(developmentAttempts()).toEqual(lineage);
    const fifth = projectOf(tickAt(fixture, tmux, fourthAt + MIN + HOLD));
    expect(fifth.launch).toMatchObject({ attempted: true, outcome: "launched" });
    expect(tmux.launches).toHaveLength(5);
    expect(developmentAttempts()).toEqual(lineage);
  });

  it("escalates exactly once after SIGN_IN_ESCALATION_EXITS consecutive sign-in exits, spending no attempt, and clears when a Session next exits for another reason (Issue #1249)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const log = vi.fn();
    const escalations = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT action_key, kind, message, remedy FROM production_operator_escalations WHERE kind = 'provider_sign_in_dead'").all() as Array<{ action_key: string; kind: string; message: string; remedy: string }>);
    const HOLD = SIGN_IN_FAILURE_HOLD_MS;
    const exitAt = (n: number) => n * (MIN + HOLD);
    for (let n = 0; n < SIGN_IN_ESCALATION_EXITS; n += 1) {
      expect(escalations()).toHaveLength(0);
      launchThenExit(fixture, tmux, SIGNED_OUT, exitAt(n));
      tickAt(fixture, tmux, exitAt(n) + MIN, log);
    }
    const rows = escalations();
    expect(rows).toHaveLength(1);
    expect(rows[0].action_key).toBe("test-project/define-contract");
    expect(rows[0].message).toContain("claude-code-cli");
    expect(rows[0].remedy).toContain("claude auth login");
    expect(log.mock.calls.filter(([line]) => String(line).includes("provider_sign_in_dead"))).toHaveLength(1);
    const signInPings = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      (db.prepare("SELECT count(*) AS n FROM operator_pings WHERE message LIKE '%dead claude-code-cli login%'").get() as { n: number }).n);
    expect(signInPings()).toBe(1);
    // No attempt, failed-Run budget or pause is spent; the hold still applies.
    expect(repairAttempts(fixture)).toEqual([]);
    expect(scheduling(fixture)).toMatchObject({ failedRuns: 0, pausedReason: null });
    expect(blockers(fixture)[0]).toMatchObject({ code: "provider_sign_in_failed" });
    // A further sign-in exit refreshes the same row; it does not open or log a second.
    launchThenExit(fixture, tmux, SIGNED_OUT, exitAt(SIGN_IN_ESCALATION_EXITS));
    tickAt(fixture, tmux, exitAt(SIGN_IN_ESCALATION_EXITS) + MIN, log);
    expect(escalations()).toHaveLength(1);
    expect(log.mock.calls.filter(([line]) => String(line).includes("provider_sign_in_dead"))).toHaveLength(1);
    expect(signInPings()).toBe(1);

    // The next Session exits for another reason: the login works, so the escalation clears.
    const next = exitAt(SIGN_IN_ESCALATION_EXITS + 1);
    launchThenExit(fixture, tmux, "Prompt is too long", next);
    tickAt(fixture, tmux, next + MIN, log);
    expect(escalations()).toHaveLength(0);
  });

  it("never overwrites another kind's escalation on the Action: an operator gate survives repeated sign-in exits and no sign-in ping is queued (Issue #1249)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const HOLD = SIGN_IN_FAILURE_HOLD_MS;
    // A launching tick clears a gate row nothing is holding, so seed it just before each reconciling (held) tick.
    const seedGate = () => withDatabase(fixture.workspace, (db) =>
      db.prepare("INSERT OR REPLACE INTO production_operator_escalations (action_key, kind, message, remedy, first_detected_at, last_seen_at) VALUES (?, 'review_repair_gated', 'gate', 'press', ?, ?)")
        .run("test-project/define-contract", fixture.now.toISOString(), fixture.now.toISOString()));
    for (let n = 0; n <= SIGN_IN_ESCALATION_EXITS; n += 1) {
      launchThenExit(fixture, tmux, SIGNED_OUT, n * (MIN + HOLD));
      seedGate();
      tickAt(fixture, tmux, n * (MIN + HOLD) + MIN);
      // A held kind would block the next launch; drop it between exits so only the reconcile sees it.
      if (n < SIGN_IN_ESCALATION_EXITS) withDatabase(fixture.workspace, (db) => db.prepare("DELETE FROM production_operator_escalations WHERE kind = 'review_repair_gated'").run());
    }
    const rows =withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT kind, message FROM production_operator_escalations WHERE action_key = 'test-project/define-contract'").all() as Array<{ kind: string; message: string }>);
    expect(rows).toEqual([{ kind: "review_repair_gated", message: "gate" }]);
    const pings = withReadOnlyDatabase(fixture.workspace, (db) =>
      (db.prepare("SELECT count(*) AS n FROM operator_pings WHERE message LIKE '%login for%'").get() as { n: number }).n);
    expect(pings).toBe(0);
  });

  it("escalates after the time bound even below the exit count, and never on a single sign-in exit (Issue #1249)", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    const escalated = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT 1 FROM production_operator_escalations WHERE kind = 'provider_sign_in_dead'").all().length);
    launchThenExit(fixture, tmux, SIGNED_OUT);
    tickAt(fixture, tmux, MIN);
    expect(escalated()).toBe(0);
    const later = SIGN_IN_ESCALATION_MS + 2 * MIN;
    launchThenExit(fixture, tmux, SIGNED_OUT, later);
    tickAt(fixture, tmux, later + MIN);
    expect(escalated()).toBe(1);
  });

  it("still counts any other failed_execution against the failed-Run budget and records no sign-in blocker", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    // A nonzero exit whose log shows no authentication failure.
    const session = launchThenExit(fixture, tmux, "Prompt is too long");

    const result = tickAt(fixture, tmux, MIN);

    expect(projectOf(result).reconciled).toEqual([{ sessionId: session.id, outcome: "failed_execution" }]);
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getSessionExitReceipt(db, session.id))!.reason).not.toContain("sign-in");
    expect(scheduling(fixture).failedRuns).toBe(1);
    expect(blockers(fixture)).toEqual([]);
    // Unlike a sign-in death, it did consume its development attempt.
    expect(withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT ordinal, status FROM session_role_attempts WHERE role = 'development'").all())).toEqual([{ ordinal: 1, status: "failed" }]);
  });
});

function recordPassingRun(workspace: string, workItemId: string): void {
  withDatabase(workspace, (db) => {
    const runId = "run-" + Math.random().toString(36).slice(2);
    db.prepare(
      `INSERT INTO execution_runs (id, work_item_id, plan_id, status, executor_name, pid, summary, created_at, updated_at)
       VALUES (?, ?, NULL, 'completed', 'claude', NULL, 'Fixture passing run.', ?, ?)`
    ).run(runId, workItemId, "2026-08-30T12:00:00.000Z", "2026-08-30T12:00:00.000Z");
  });
}

function recordCompetingManagedRun(workspace: string, workItemId: string): void {
  withDatabase(workspace, (db) => {
    const runId = "run-" + Math.random().toString(36).slice(2);
    db.prepare(
      `INSERT INTO execution_runs (id, work_item_id, plan_id, status, executor_name, pid, summary, created_at, updated_at)
       VALUES (?, ?, NULL, 'pending_execution', 'claude', NULL, 'Fixture competing run.', ?, ?)`
    ).run(runId, workItemId, "2026-08-30T12:00:00.000Z", "2026-08-30T12:00:00.000Z");
  });
}

// Issue #2490: the governed retirement of an unpreserved incomplete_resumable
// handoff. The tick resumed the same stale worktree forever; after the retire
// it must dispatch the Action fresh and leave the old candidate untouched.
describe("session retire-handoff (Issue #2490)", () => {
  function stalledHandoff() {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let walled = false;
    let tickNumber = 0;
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000),
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: (_workspace: string, sandbox?: string | null) => walled && sandbox !== undefined
        ? [{ wallClass: "preservation" as const, evidence: "The preservation route heartbeat is stale (33s old, limit 15s)", remedy: "Restart the worker." }]
        : []
    }));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    writeFileSync(path.join(first.worktree_path, "partial.txt"), "first step\n");
    git(first.worktree_path, ["add", "partial.txt"]);
    git(first.worktree_path, ["commit", "-m", "Partial progress"]);
    walled = true; // keep the tick from resuming the handoff before the operator retires it
    tmux.live.delete(first.tmux_session_name);
    tick(); tick();
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getSessionExitReceipt(db, first.id))?.outcome).toBe("incomplete_resumable");
    const off = (requestId = "policy-off-1") => withDatabase(fixture.workspace, (db) => deactivateProduction(db, { requestId, now: new Date(fixture.now.getTime() + 500_000) }));
    const input = (requestId = "retire-1", reason = "capture refuses the 71.9 MiB tree; unpreservable") =>
      ({ sessionId: first.id, requestId, reason, tmux, now: new Date(fixture.now.getTime() + 600_000) });
    const preview = (requestId?: string, reason?: string) => withReadOnlyDatabase(fixture.workspace, (db) => previewHandoffRetirement({ db, ...input(requestId, reason) }));
    const apply = (fingerprint: string, requestId?: string, reason?: string) =>
      withDatabase(fixture.workspace, (db) => applyHandoffRetirement({ db, ...input(requestId, reason), fingerprint }));
    const refusal = (run: () => unknown): string | undefined => {
      try { run(); } catch (error) { return (error as { details?: { code?: string } }).details?.code ?? String(error); }
      return undefined;
    };
    const mutate = (sql: string, ...args: unknown[]) => withDatabase(fixture.workspace, (db) => db.prepare(sql).run(...args));
    const resume = () => { walled = false; };
    return { fixture, tmux, tick, first, off, preview, apply, refusal, mutate, resume };
  }

  it("refuses while Production is Active and names no mutation", () => {
    const f = stalledHandoff();
    const preview = f.preview();
    expect(preview.ready).toBe(false);
    expect(preview.refusals.map((r) => r.code)).toEqual(["production_active"]);
    expect(f.refusal(() => f.apply(preview.fingerprint!))).toBe("production_active");
    expect(withReadOnlyDatabase(f.fixture.workspace, (db) => getSessionExitReceipt(db, f.first.id))?.superseded_by_session_id).toBeNull();
  });

  it("refuses an unknown Session, a non-handoff exit, a preserved candidate and a live Session for the Action", () => {
    const f = stalledHandoff();
    f.off();
    expect(f.preview().ready).toBe(true);
    const unknown = withReadOnlyDatabase(f.fixture.workspace, (db) => previewHandoffRetirement({ db, sessionId: "session_nope", requestId: "r", reason: "x", tmux: f.tmux }));
    expect(unknown.refusals.map((r) => r.code)).toEqual(["session_unknown"]);

    f.mutate("UPDATE agent_sessions SET status = 'running' WHERE id = ?", f.first.id);
    expect(f.preview().refusals.map((r) => r.code)).toEqual(["session_live"]);
    f.mutate("UPDATE agent_sessions SET status = 'completed' WHERE id = ?", f.first.id);
    f.tmux.live.add(f.first.tmux_session_name);
    expect(f.preview().refusals.map((r) => r.code)).toEqual(["session_live"]);
    f.tmux.live.delete(f.first.tmux_session_name);

    f.mutate(`INSERT INTO candidate_preservation_receipts (id, request_id, repository_path, candidate_worktree_path, branch, base_branch, base_revision,
      action_id, packet_sha256, policy_epoch, policy_revision, candidate_fingerprint, commit_sha, preservation_state, receipt_json, created_at)
      VALUES ('cpr_1', ?, 'r', 'w', 'b', 'main', 'x', 'a', 'p', 1, 1, 'f', 'c', 'LOCAL ONLY', '{}', 't')`, `worker-tick-preserve-${f.first.id}`);
    expect(f.preview().refusals.map((r) => r.code)).toEqual(["preserved_candidate"]);
    f.mutate("DELETE FROM candidate_preservation_receipts");

    f.mutate("UPDATE session_exit_receipts SET outcome = 'successful_exit', lease_handoff = 0 WHERE session_id = ?", f.first.id);
    expect(f.preview().refusals.map((r) => r.code)).toEqual(["not_incomplete_resumable"]);
    expect(f.refusal(() => f.apply("0".repeat(64)))).toBe("not_incomplete_resumable");
  });

  it("refuses a stale fingerprint and an empty reason, and a second request id for a retired Session", () => {
    const f = stalledHandoff();
    f.off();
    const preview = f.preview();
    expect(f.refusal(() => f.apply("f".repeat(64)))).toBe("stale_preview");
    expect(f.refusal(() => f.preview("retire-1", "  "))).toMatch(/non-empty/);
    f.apply(preview.fingerprint!);
    expect(f.preview("retire-2").refusals.map((r) => r.code)).toEqual(["already_superseded"]);
    expect(f.refusal(() => f.apply(preview.fingerprint!, "retire-2"))).toBe("already_superseded");
  });

  it("is an idempotent replay for the same request and state, and refuses a request id reused elsewhere", () => {
    const f = stalledHandoff();
    f.off();
    const preview = f.preview();
    const applied = f.apply(preview.fingerprint!);
    expect(applied.created).toBe(true);
    const again = f.apply(preview.fingerprint!);
    expect(again).toMatchObject({ created: false, retirement: { id: applied.retirement.id } });
    const replayPreview = f.preview();
    expect(replayPreview).toMatchObject({ ready: false, fingerprint: preview.fingerprint, retirement: { id: applied.retirement.id } });
    expect(withReadOnlyDatabase(f.fixture.workspace, (db) => db.prepare("SELECT COUNT(*) AS n FROM session_handoff_retirements").get())).toEqual({ n: 1 });
    expect(f.refusal(() => withDatabase(f.fixture.workspace, (db) => applyHandoffRetirement({
      db, sessionId: "session_other", requestId: "retire-1", reason: "x", tmux: f.tmux, fingerprint: preview.fingerprint!
    })))).toBe("request_reused");
    expect(() => withDatabase(f.fixture.workspace, (db) => db.prepare("DELETE FROM session_handoff_retirements").run())).toThrow(/append-only/);
  });

  it("runs through the CLI command: preview prints a fingerprint, --apply needs it, and the output names the untouched worktree", () => {
    const f = stalledHandoff();
    f.off();
    const base = { workspace: f.fixture.workspace, session: f.first.id, requestId: "retire-cli", reason: "unpreservable", tmux: f.tmux };
    const shown = runSessionRetireHandoffCommand(base);
    expect(shown.data).toMatchObject({ mode: "preview", ready: true });
    expect(renderSessionRetireHandoffSuccess(shown).join("\n")).toContain("Retirement fingerprint:");
    expect(() => runSessionRetireHandoffCommand({ ...base, apply: true })).toThrow(/--preview/);
    const fingerprint = (shown.data as { fingerprint: string }).fingerprint;
    const applied = runSessionRetireHandoffCommand({ ...base, apply: true, preview: fingerprint });
    expect(renderSessionRetireHandoffSuccess(applied).join("\n")).toContain(`left on disk, untouched, for manual salvage): ${f.first.worktree_path}`);
    expect(runSessionRetireHandoffCommand({ ...base, apply: true, preview: fingerprint }).data).toMatchObject({ mode: "apply", created: false });
  });

  it("stops the resume and dispatches the Action fresh: new worktree from the current base, new completion request id, old candidate untouched", () => {
    const f = stalledHandoff();
    const oldHead = git(f.first.worktree_path, ["rev-parse", "HEAD"]).trim();
    const oldStatus = git(f.first.worktree_path, ["status", "--porcelain"]);
    const completionIds = () => [...new Set(f.tmux.launches.flatMap((l) => JSON.stringify(l).match(/complete-define-contract-[0-9a-f]{12}/g) ?? []))];
    f.off();
    const preview = f.preview();
    expect(preview.ready).toBe(true);
    const { retirement } = f.apply(preview.fingerprint!);
    expect(retirement).toMatchObject({ session_id: f.first.id, action_id: "define-contract", base_revision: f.first.base_revision });
    expect(withReadOnlyDatabase(f.fixture.workspace, (db) => getSessionExitReceipt(db, f.first.id))?.superseded_by_session_id).toBe("retired:retire-1");
    // The base moves on, as main did after #2489.
    writeFileSync(path.join(f.fixture.repo, "base-advance.txt"), "main moved\n");
    git(f.fixture.repo, ["add", "."]);
    git(f.fixture.repo, ["commit", "-m", "advance base"]);
    const currentBase = git(f.fixture.repo, ["rev-parse", "HEAD"]).trim();
    expect(f.tmux.launches).toHaveLength(1);
    f.resume();
    activatePolicy(f.fixture, "policy-grant-2");
    const result = f.tick();
    expect(result.projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    expect(f.tmux.launches).toHaveLength(2);
    const fresh = withReadOnlyDatabase(f.fixture.workspace, (db) => getRepositoryLease(db, f.fixture.repo))!;
    expect(fresh.id).not.toBe(f.first.id);
    expect(fresh.worktree_path).not.toBe(f.first.worktree_path);
    expect(fresh.base_revision).toBe(currentBase);
    expect(existsSync(path.join(fresh.worktree_path, "partial.txt"))).toBe(false);
    expect(withReadOnlyDatabase(f.fixture.workspace, (db) => db.prepare("SELECT 1 FROM session_exit_receipts WHERE superseded_by_session_id = ?").get(fresh.id))).toBeUndefined();
    expect(completionIds()).toHaveLength(2);
    // The retired candidate is exactly as the worker left it.
    expect(git(f.first.worktree_path, ["rev-parse", "HEAD"]).trim()).toBe(oldHead);
    expect(git(f.first.worktree_path, ["status", "--porcelain"])).toBe(oldStatus);
    expect(readFileSync(path.join(f.first.worktree_path, "partial.txt"), "utf8")).toBe("first step\n");
  });
});

// Issue #3015: a resumed incomplete_resumable candidate keeps its original
// base, so a fix merged to main after the first attempt never reaches the
// resume (live: #3014 fixed the test every timeline Action required). When
// main gained a commit touching a file the Action's criteria name, the tick
// retires that handoff (receipted, claim released, worktree and branch kept)
// and dispatches the Action fresh from current main. Unknown means resume.
describe("a resumable handoff whose base misses a fix to its own named files (Issue #3015)", () => {
  const NAMED_CRITERIA = [
    "`pnpm exec vitest run tests/contract.test.ts` passes.",
    "The change touches only docs/contract.md and tests/contract.test.ts."
  ];
  function staleHandoff(options: { criteria?: string[]; secondAction?: boolean } = {}) {
    const fixture = preparedFixture({ criteria: options.criteria, secondAction: options.secondAction });
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    let walled = false;
    let tickNumber = 0;
    const lines: string[] = [];
    const tick = () => withDatabase(fixture.workspace, (db) => runManagedProductionTick(db, fixture.workspace, {
      profiles, adapters, tmux, now: new Date(fixture.now.getTime() + tickNumber++ * 1000), log: (line: string) => { lines.push(line); },
      capacityObservation: fixtureCapacityObservation(), agentWorktreeRoot: fixture.agentWorktreeRoot,
      workerCapability: (_workspace: string, sandbox?: string | null) => walled && sandbox !== undefined
        ? [{ wallClass: "preservation" as const, evidence: "The preservation route heartbeat is stale (33s old, limit 15s)", remedy: "Restart the worker." }]
        : []
    }));
    tick();
    const first = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    writeFileSync(path.join(first.worktree_path, "partial.txt"), "first step\n");
    git(first.worktree_path, ["add", "partial.txt"]);
    git(first.worktree_path, ["commit", "-m", "Partial progress"]);
    walled = true; // hold the resume until main has moved
    tmux.live.delete(first.tmux_session_name);
    tick(); tick();
    expect(withReadOnlyDatabase(fixture.workspace, (db) => getSessionExitReceipt(db, first.id))?.outcome).toBe("incomplete_resumable");
    const mainCommit = (file: string, message: string) => {
      mkdirSync(path.dirname(path.join(fixture.repo, file)), { recursive: true });
      writeFileSync(path.join(fixture.repo, file), `${message}\n`);
      git(fixture.repo, ["add", "."]);
      git(fixture.repo, ["commit", "-m", message]);
      return git(fixture.repo, ["rev-parse", "HEAD"]).trim();
    };
    const lease = () => withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo));
    const retirements = () => withReadOnlyDatabase(fixture.workspace, (db) =>
      db.prepare("SELECT * FROM session_handoff_retirements").all()) as Array<Record<string, string | null>>;
    const wall = (on: boolean) => { walled = on; };
    return { fixture, tmux, tick, first, mainCommit, lease, retirements, lines, wall };
  }

  it("(a) retires the handoff with a receipt and dispatches fresh from current main when main fixed a criteria-named file", () => {
    const f = staleHandoff({ criteria: NAMED_CRITERIA });
    const oldHead = git(f.first.worktree_path, ["rev-parse", "HEAD"]).trim();
    const oldStatus = git(f.first.worktree_path, ["status", "--porcelain"]);
    const fix = f.mainCommit("tests/contract.test.ts", "fix the named test (as #3014)");
    f.wall(false);
    const result = f.tick();
    expect(result.projects.find((p) => p.projectSlug === "test-project")?.launch?.outcome).toBe("launched");
    const fresh = f.lease()!;
    expect(fresh.id).not.toBe(f.first.id);
    expect(fresh.action_id).toBe("define-contract");
    expect(fresh.worktree_path).not.toBe(f.first.worktree_path);
    expect(fresh.branch).not.toBe(f.first.branch);
    expect(fresh.base_revision).toBe(fix);
    expect(existsSync(path.join(fresh.worktree_path, "partial.txt"))).toBe(false);
    const [retirement] = f.retirements();
    expect(f.retirements()).toHaveLength(1);
    expect(retirement).toMatchObject({ session_id: f.first.id, action_id: "define-contract", base_revision: f.first.base_revision, worktree_path: f.first.worktree_path });
    expect(retirement.reason).toContain(fix.slice(0, 12));
    expect(retirement.reason).toContain("tests/contract.test.ts");
    expect(withReadOnlyDatabase(f.fixture.workspace, (db) => getSessionExitReceipt(db, f.first.id))?.superseded_by_session_id).toBe(retirement.sentinel);
    expect(f.lines.some((line) => line.includes("Retired") && line.includes(f.first.id) && line.includes("tests/contract.test.ts"))).toBe(true);
    // Never deleted: the old worktree, its work and its branch are exactly as the worker left them.
    expect(git(f.first.worktree_path, ["rev-parse", "HEAD"]).trim()).toBe(oldHead);
    expect(git(f.first.worktree_path, ["status", "--porcelain"])).toBe(oldStatus);
    expect(git(f.fixture.repo, ["rev-parse", "--verify", `refs/heads/${f.first.branch}`]).trim()).toBe(oldHead);
  });

  it("(b) resumes as today when main gained only commits that touch no criteria-named file", () => {
    const f = staleHandoff({ criteria: NAMED_CRITERIA });
    f.mainCommit("unrelated/notes.md", "an unrelated fix");
    f.wall(false);
    f.tick();
    const resumed = f.lease()!;
    expect(resumed.id).not.toBe(f.first.id);
    expect(resumed.worktree_path).toBe(f.first.worktree_path);
    expect(resumed.base_revision).toBe(f.first.base_revision);
    expect(f.retirements()).toHaveLength(0);
  });

  it("(c) resumes and logs when the mapping is unknown: criteria that name no file, or a base that cannot be read", () => {
    const unnamed = staleHandoff();
    unnamed.mainCommit("tests/contract.test.ts", "a fix the criteria never name");
    unnamed.wall(false);
    unnamed.tick();
    expect(unnamed.lease()!.worktree_path).toBe(unnamed.first.worktree_path);
    expect(unnamed.retirements()).toHaveLength(0);
    expect(unnamed.lines.some((line) => line.includes(unnamed.first.id) && /unknown/i.test(line) && /resum/i.test(line))).toBe(true);

    const unreadable = staleHandoff({ criteria: NAMED_CRITERIA });
    unreadable.mainCommit("tests/contract.test.ts", "fix the named test");
    withDatabase(unreadable.fixture.workspace, (db) =>
      db.prepare("UPDATE agent_sessions SET base_revision = ? WHERE id = ?").run("0123456789abcdef0123456789abcdef01234567", unreadable.first.id));
    unreadable.wall(false);
    unreadable.tick();
    // It took the resume path (the unreadable base the fixture forced then fails that resume downstream, as it would today):
    // no fresh worktree was prepared, nothing was retired, and the handoff is still there to resume.
    const worktrees = withReadOnlyDatabase(unreadable.fixture.workspace, (db) =>
      db.prepare("SELECT DISTINCT worktree_path FROM agent_sessions").all()) as Array<{ worktree_path: string }>;
    expect(worktrees.map((row) => row.worktree_path)).toEqual([unreadable.first.worktree_path]);
    expect(withReadOnlyDatabase(unreadable.fixture.workspace, (db) => getSessionExitReceipt(db, unreadable.first.id))?.superseded_by_session_id).toBeNull();
    expect(unreadable.retirements()).toHaveLength(0);
    expect(unreadable.lines.some((line) => line.includes(unreadable.first.id) && /unknown/i.test(line) && /resum/i.test(line))).toBe(true);
  });

  it("names criteria files without governed records, and a fix the candidate already carries is not stale", () => {
    expect(criteriaNamedFiles([...NAMED_CRITERIA, "PROJECT.md and docs/plans/copy-proof.md record it.", "The change touches only src/sessions/ and tests/x.test.ts."]))
      .toEqual(["tests/contract.test.ts", "docs/contract.md", "tests/x.test.ts", "src/sessions/"]);
    // Review round 1, N1: a negated mention, a `path:line` reference and an append-only doc name no file this check
    // compares; the same path named positively elsewhere still counts.
    expect(criteriaNamedFiles(["Do not change src/production/tick.ts; extend src/timeline/collectors/x.ts."])).toEqual(["src/timeline/collectors/x.ts"]);
    expect(criteriaNamedFiles(["The change must not edit src/a.ts or src/b.ts.", "Leave src/c.ts unchanged.", "Never modify tests/old.test.ts."])).toEqual([]);
    expect(criteriaNamedFiles(["Without changing src/a.ts, add src/d.ts."])).toEqual(["src/d.ts"]);
    expect(criteriaNamedFiles(["Follow the pattern at src/sessions/launch.ts:540 in src/new/thing.ts."])).toEqual(["src/new/thing.ts"]);
    expect(criteriaNamedFiles(["The change touches only src/x.ts, docs/notes-to-self.md and docs/COMMANDS.md.", "Record it in docs/notes-to-self.md."]))
      .toEqual(["src/x.ts"]);
    expect(criteriaNamedFiles(["Do not change src/a.ts.", "`pnpm exec vitest run tests/a.test.ts` passes after src/a.ts is fixed."]))
      .toEqual(["tests/a.test.ts", "src/a.ts"]);
    const repo = mkdtempSync(path.join(tmpdir(), "arcadia-stale-base-"));
    roots.push(repo);
    git(repo, ["init", "-q", "-b", "main"]);
    const commit = (file: string, message: string) => {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), `${message}\n`);
      git(repo, ["add", "."]);
      git(repo, ["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "-m", message]);
      return git(repo, ["rev-parse", "HEAD"]).trim();
    };
    const base = commit("README.md", "base");
    const fix = commit("src/sessions/index.ts", "fix");
    const check = (candidateHead: string) => checkStaleBase({ repoRoot: repo, baseRevision: base, candidateHead, mainRevision: fix, criteria: ["The change touches only src/sessions/."] });
    expect(check(base)).toMatchObject({ kind: "stale", commits: [{ sha: fix, files: ["src/sessions/index.ts"] }] });
    expect(check(fix)).toEqual({ kind: "current" });
  });

  // What (d) proves is narrow (review round 1, N4): the retired handoff itself no longer holds the next Action.
  // second-action launches here only because the fresh Session made no commits, so its clean handoff, an ancestor
  // of main, is dropped. A fresh Session that made progress and exited incomplete still holds the next Action with
  // `foreign_resumable_candidate`, exactly as before this change.
  it("(d) the retired stale handoff does not hold the next Action once the fresh Session that replaced it ends with no commits", () => {
    const f = staleHandoff({ criteria: NAMED_CRITERIA, secondAction: true });
    f.mainCommit("tests/contract.test.ts", "fix the named test");
    f.wall(false);
    f.tick();
    const second = f.lease()!;
    expect(second.action_id).toBe("define-contract");
    // That Session ends; then define-contract is settled elsewhere and the pointer moves on.
    f.wall(true);
    f.tmux.live.delete(second.tmux_session_name);
    f.tick(); f.tick();
    const planPath = path.join(f.fixture.repo, "docs", "plans", "copy-proof.md");
    const plan = readFileSync(planPath, "utf8").split("  - id: ")
      .map((entry) => entry.startsWith("define-contract\n") ? entry.replace("status: open", "status: done") : entry).join("  - id: ");
    writeFileSync(planPath, plan.replace("current_action: define-contract", "current_action: second-action"));
    const projectPath = path.join(f.fixture.repo, "PROJECT.md");
    writeFileSync(projectPath, readFileSync(projectPath, "utf8").replace("current_action: define-contract", "current_action: second-action"));
    git(f.fixture.repo, ["add", "-A"]);
    git(f.fixture.repo, ["commit", "-m", "settle define-contract elsewhere"]);
    f.wall(false);
    f.tick(); f.tick();
    expect(f.lines.filter((line) => line.includes("foreign_resumable_candidate"))).toEqual([]);
    expect(f.lease()?.action_id).toBe("second-action");
  });

  // Review round 1, N2: a preserved candidate is retired too (its commit is pushed, so nothing is lost), but its
  // commit and open PR must be named in the receipt so the next reader finds the abandoned candidate.
  it("(f) names a preserved candidate's commit and pull request in the retirement reason", () => {
    const f = staleHandoff({ criteria: NAMED_CRITERIA });
    const commit = "c0ffee" + "0".repeat(34);
    withDatabase(f.fixture.workspace, (db) => db.prepare(`INSERT INTO candidate_preservation_receipts (id, request_id, repository_path,
      candidate_worktree_path, branch, base_branch, base_revision, action_id, packet_sha256, policy_epoch, policy_revision, candidate_fingerprint,
      commit_sha, preservation_state, pull_request_number, pull_request_url, receipt_json, created_at)
      VALUES ('cpr_1', ?, 'r', 'w', 'b', 'main', 'x', 'define-contract', 'p', 1, 1, 'f', ?, 'IN PR', 42, 'https://github.com/o/r/pull/42', '{}', 't')`)
      .run(`worker-tick-preserve-${f.first.id}`, commit));
    f.mainCommit("tests/contract.test.ts", "fix the named test");
    f.wall(false);
    f.tick();
    const [retirement] = f.retirements();
    expect(retirement.session_id).toBe(f.first.id);
    expect(retirement.reason).toContain("https://github.com/o/r/pull/42");
    expect(retirement.reason).toContain(commit.slice(0, 12));
    expect(f.lease()!.worktree_path).not.toBe(f.first.worktree_path);
  });

  // Review round 1, B1/N5: the ordinary multi-Session shape is A resumed as B in one worktree. Retiring B
  // left A superseded by B's real id, so #2492's retired-worktree check still counted the dirty worktree as
  // held and every later non-resume launch of the Action hit the orphan refusal, whose remedy only the
  // operator can apply. Here the fresh launch after the retirement fails, and the next one must still launch.
  it("(e) a retired resume chain (A resumed as B, B dirty) blocks neither a retried fresh launch nor the orphan check", () => {
    const f = staleHandoff({ criteria: NAMED_CRITERIA });
    f.mainCommit("unrelated/notes.md", "an unrelated change; the handoff still resumes");
    f.wall(false);
    f.tick();
    const second = f.lease()!;
    expect(second.id).not.toBe(f.first.id);
    expect(second.worktree_path).toBe(f.first.worktree_path);
    // B ends with uncommitted work while main gains a fix to a file the criteria name. The next tick
    // reconciles B as incomplete_resumable, retires it as stale, and its fresh launch then fails after the
    // retirement committed and before a Session row exists.
    writeFileSync(path.join(second.worktree_path, "unsaved.txt"), "uncommitted work\n");
    f.tmux.live.delete(second.tmux_session_name);
    const fix = f.mainCommit("tests/contract.test.ts", "fix the named test (as #3014)");
    f.tick(); // reconciles B; admission waits a tick
    expect(withReadOnlyDatabase(f.fixture.workspace, (db) => getSessionExitReceipt(db, second.id))?.outcome).toBe("incomplete_resumable");
    chmodSync(f.fixture.agentWorktreeRoot, 0o555);
    try {
      expect(f.tick().projects[0].launch?.outcome).toBe("failed");
    } finally {
      chmodSync(f.fixture.agentWorktreeRoot, 0o755);
    }
    expect(f.retirements().map((row) => row.session_id)).toEqual([second.id]);
    expect(withReadOnlyDatabase(f.fixture.workspace, (db) => db.prepare("SELECT COUNT(*) AS n FROM agent_sessions").get()) as { n: number })
      .toEqual({ n: 2 });
    expect(f.tick().projects[0].launch?.outcome).toBe("launched");
    const fresh = f.lease()!;
    expect(fresh.action_id).toBe("define-contract");
    expect(fresh.worktree_path).not.toBe(f.first.worktree_path);
    expect(fresh.base_revision).toBe(fix);
    expect(f.lines.filter((line) => line.includes("already holds uncommitted changes"))).toEqual([]);
    // The retired chain's worktree keeps its uncommitted work, and the orphan check (Go's too) no longer counts it.
    expect(git(second.worktree_path, ["status", "--porcelain"])).toContain("unsaved.txt");
    const lookup = { repositoryPath: f.fixture.repo, projectSlug: "test-project", actionId: "define-contract", agent: second.branch.split("/")[0], baseBranch: "main", now: f.fixture.now };
    expect(withDatabase(f.fixture.workspace, (db) => evaluateDraftOnlyCandidate(db, lookup))).toEqual({ kind: "none" });
  });
});

describe("red alerts from the worker tick", () => {
  function tickAt(fixture: ReturnType<typeof preparedFixture>, tmux: FakeTmux, offsetMs: number, capacity = false) {
    return withDatabase(fixture.workspace, (db) =>
      runManagedProductionTick(db, fixture.workspace, {
        profiles,
        adapters,
        tmux,
        now: new Date(fixture.now.getTime() + offsetMs),
        capacityObservation: capacity ? fixtureCapacityObservation() : undefined,
        agentWorktreeRoot: fixture.agentWorktreeRoot
      })
    );
  }
  const openAlerts = (fixture: ReturnType<typeof preparedFixture>) => withReadOnlyDatabase(fixture.workspace, (db) => listOpenRedAlerts(db));
  const redNotices = (db: Database.Database) => listPendingAgentAskNotifications(db).filter((entry) => entry.requestId?.startsWith("red-alert-"));
  const pendingNotices = (fixture: ReturnType<typeof preparedFixture>) => withDatabase(fixture.workspace, (db) => redNotices(db));

  it("retains real tmux stderr in bounded red-alert evidence and production status JSON without publishing the launch payload", () => {
    const fixture = preparedFixture();
    const bin = path.join(fixture.root, "bin");
    mkdirSync(bin);
    const cause = "known tmux stderr: cannot create server socket";
    const secret = "sk-ant-" + "s".repeat(40);
    const stderr = `${cause}\nCLAUDE_CODE_OAUTH_TOKEN=${secret}\n${"diagnostic noise ".repeat(1000)}`;
    const diagnostic = path.join(fixture.root, "tmux-stderr.txt");
    writeFileSync(diagnostic, stderr);
    const executable = path.join(bin, "tmux");
    writeFileSync(executable, `#!/bin/sh\ncat '${diagnostic}' >&2\nexit 1\n`);
    chmodSync(executable, 0o755);
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH ?? ""}`);
    const tmux = new FakeTmux();
    // Exercise the actual adapter subprocess and wrapper; only presence checks are fake.
    tmux.launch = input => systemTmux.launch({ ...input, hostHome: path.join(fixture.root, "home") });
    activatePolicy(fixture);
    for (let attempt = 0; attempt < PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction; attempt++) {
      const tick = tickAt(fixture, tmux, attempt * 1000, true);
      expect(tick.projects[0].launch?.outcome).toBe("failed");
    }

    const [alert] = openAlerts(fixture);
    const evidence = readFileSync(alert.evidencePath, "utf8");
    const status = runProductionStatusCommand({ workspace: fixture.workspace });
    const json = JSON.stringify(status);
    for (const surface of [evidence, json]) {
      expect(surface).toContain(cause);
      expect(surface).toContain("[redacted]");
      expect(surface).not.toContain(secret);
      expect(surface).not.toContain("immutable build packet");
      expect(surface).not.toContain("Command failed: tmux");
    }
    expect(alert.detail.length).toBeLessThanOrEqual(2400);
    expect(status.data.redAlerts[0].detail).toBe(alert.detail);
    expect(status.data.operatorEscalations[0].message).toContain(cause);
    const lastError = withReadOnlyDatabase(fixture.workspace, db =>
      (db.prepare("SELECT last_error FROM production_repair_attempts").get() as { last_error: string }).last_error);
    expect(lastError.length).toBeLessThanOrEqual(2048);
  });

  it("raises one repair_budget_repeat alert, updates it on repeat, posts once, and clears when the budget is reset", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    tmux.failLaunch = true;
    activatePolicy(fixture);
    for (let attempt = 0; attempt < PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction; attempt++) {
      tickAt(fixture, tmux, attempt * 1000, true);
    }
    const [alert, ...rest] = openAlerts(fixture);
    expect(rest).toHaveLength(0);
    expect(alert.trigger).toBe("repair_budget_repeat");
    expect(alert.actionKey).toBe("test-project/define-contract");
    expect(alert.projectSlug).toBe("test-project");
    expect(alert.detail).toContain("tmux could not start");
    expect(existsSync(alert.evidencePath)).toBe(true);
    expect(readFileSync(alert.evidencePath, "utf8")).toContain("repair_budget_repeat");

    tickAt(fixture, tmux, 10_000, true);
    const [repeated, ...others] = openAlerts(fixture);
    expect(others).toHaveLength(0);
    expect(repeated.id).toBe(alert.id);
    expect(repeated.firstSeenAt).toBe(alert.firstSeenAt);
    // Once per episode: later ticks do not grow the seen-count of the open alert.
    expect(repeated.occurrences).toBe(alert.occurrences);

    const notices = pendingNotices(fixture);
    expect(notices).toHaveLength(1);
    expect(notices[0].requestId).toBe(alert.requestId);
    expect(notices[0].desiredResult).toContain("test-project/define-contract");
    expect(notices[0].desiredResult).toContain("repair_budget_repeat");
    expect(notices[0].desiredResult).toContain(alert.evidencePath);

    tmux.failLaunch = false;
    withDatabase(fixture.workspace, (db) => resetProductionRepairBudget(db, "test-project/define-contract"));
    tickAt(fixture, tmux, 20_000, true);
    expect(openAlerts(fixture)).toHaveLength(0);
    expect(pendingNotices(fixture)).toHaveLength(1);
  });

  it("raises one session_stalled alert past the stall window, updates it on repeat, and clears on recovery", () => {
    const fixture = preparedFixture();
    const tmux = new FakeTmux();
    activatePolicy(fixture);
    tickAt(fixture, tmux, 0, true);
    const session = withReadOnlyDatabase(fixture.workspace, (db) => getRepositoryLease(db, fixture.repo))!;
    tmux.paneOutput.set(session.tmux_session_name, "$ claude is thinking...\n");
    tickAt(fixture, tmux, 60_000);
    expect(openAlerts(fixture)).toHaveLength(0);

    const stalledAt = 60_000 + PRODUCTION_CONTROL_DEADLINES.stalledSessionDeadlineMs + 1;
    tickAt(fixture, tmux, stalledAt);
    const [alert, ...rest] = openAlerts(fixture);
    expect(rest).toHaveLength(0);
    expect(alert.trigger).toBe("session_stalled");
    expect(alert.sessionId).toBe(session.id);
    expect(alert.actionKey).toBe(`test-project/${session.action_id}`);
    expect(alert.detail).toContain("stalled");

    tickAt(fixture, tmux, stalledAt + 120_000);
    const [repeated, ...others] = openAlerts(fixture);
    expect(others).toHaveLength(0);
    expect(repeated.id).toBe(alert.id);
    expect(repeated.occurrences).toBe(alert.occurrences + 1);
    expect(pendingNotices(fixture)).toHaveLength(1);

    tmux.paneOutput.set(session.tmux_session_name, "$ claude wrote a file\n");
    tickAt(fixture, tmux, stalledAt + 180_000);
    expect(openAlerts(fixture)).toHaveLength(0);
  });

  describe("scope drift (A6, #1284)", () => {
    const successorPlan = `---
arcadia: v1
type: plan
slug: plan-b
project: test-project
status: active
milestone: Prove the continuous worker tick
current_action: b1
token_impact: medium
token_budget: One bounded Session; all checks are deterministic.
recommended_model: sonnet
recommended_reasoning_effort: high
updated: 2026-08-30
actions:
  - id: b1
    title: Define the successor contract
    status: open
    responsibility: agent
    effort: session
    clarification: clarified
    next_action: Define the bounded successor contract.
    expected_artifact: docs/b1.md
    acceptance_criteria:
      - The successor contract exists.
    decisions: ["0001"]
---

# Plan B
`;
    function finishScopedPlan(fixture: ReturnType<typeof preparedFixture>) {
      const planPath = path.join(fixture.repo, "docs", "plans", "copy-proof.md");
      writeFileSync(planPath, readFileSync(planPath, "utf8")
        .replace("status: active", "status: complete").replace("current_action: define-contract", "current_action: null")
        .replace("    status: open", "    status: done"));
      writeFileSync(path.join(fixture.repo, "docs", "plans", "plan-b.md"), successorPlan);
      git(fixture.repo, ["add", "."]);
      git(fixture.repo, ["commit", "-qm", "finish scoped plan"]);
    }
    const activeScopeFor = (plans: string[]) => normalizeProductionScope({
      intent: "Prove scope drift.", projects: ["test-project"], plans, actions: [], providers: ["claude-code-cli"],
      maxConcurrentSessions: 1, mechanicalTransitions: ["acceptance", "pointer"]
    });
    function activate(fixture: ReturnType<typeof preparedFixture>, plans: string[]) {
      const scope = activeScopeFor(plans);
      withDatabase(fixture.workspace, (db) => activateProduction(db, {
        requestId: `scope-${plans.join("-")}`, scope, scopeFingerprint: fingerprintProductionScope(scope), grantedBy: "operator"
      }));
    }
    const pointer = (fixture: ReturnType<typeof preparedFixture>) =>
      /active_plan: (\S+)/.exec(readFileSync(path.join(fixture.repo, "PROJECT.md"), "utf8"))![1];

    it("holds the successor Plan while the scope covers the finished Plan: no activation, one alert, no failure", () => {
      const fixture = preparedFixture();
      finishScopedPlan(fixture);
      activate(fixture, ["test-project/copy-proof"]);
      const tmux = new FakeTmux();
      const first = tickAt(fixture, tmux, 0, true);
      const second = tickAt(fixture, tmux, 5_000, true);
      expect(pointer(fixture)).toBe("copy-proof");
      expect(first.projects[0].launch).toMatchObject({ attempted: false, outcome: "skipped" });
      expect(second.projects[0].launch).toMatchObject({ attempted: false, outcome: "skipped" });
      const alerts = openAlerts(fixture).filter((alert) => alert.trigger === "scope_successor_held");
      expect(alerts).toHaveLength(1);
      expect(alerts[0].occurrences).toBe(2);
      expect(alerts[0].detail).toMatch(/Turn production Off/);
    });

    it("still activates the successor when the Active scope covers a different Plan", () => {
      const fixture = preparedFixture();
      finishScopedPlan(fixture);
      activate(fixture, ["test-project/some-other-plan"]);
      tickAt(fixture, new FakeTmux(), 0, true);
      expect(pointer(fixture)).toBe("plan-b");
      expect(openAlerts(fixture).filter((alert) => alert.trigger === "scope_successor_held")).toHaveLength(0);
    });

    it("raises scope_pointer_mismatch through the tick when the pointer leaves the scope, and clears when it returns", () => {
      const fixture = preparedFixture();
      activate(fixture, ["test-project/copy-proof"]);
      writeFileSync(path.join(fixture.repo, "docs", "plans", "plan-b.md"), successorPlan);
      const projectPath = path.join(fixture.repo, "PROJECT.md");
      const original = readFileSync(projectPath, "utf8");
      writeFileSync(projectPath, original.replace("active_plan: copy-proof", "active_plan: plan-b").replace("current_action: define-contract", "current_action: b1"));
      git(fixture.repo, ["add", "."]);
      git(fixture.repo, ["commit", "-qm", "re-point to plan-b"]);
      const tmux = new FakeTmux();
      tickAt(fixture, tmux, 0, true);
      const raised = openAlerts(fixture).filter((alert) => alert.trigger === "scope_pointer_mismatch");
      expect(raised).toHaveLength(1);
      expect(raised[0].detail).toMatch(/test-project\/plan-b.*Turn production Off/s);
      writeFileSync(projectPath, original);
      git(fixture.repo, ["add", "."]);
      git(fixture.repo, ["commit", "-qm", "restore pointer"]);
      tickAt(fixture, tmux, 5_000, true);
      expect(openAlerts(fixture).filter((alert) => alert.trigger === "scope_pointer_mismatch")).toHaveLength(0);
    });
  });

  it("raises one reconcile_failed alert per Session, updates it on repeat, and clears once a reconcile succeeds", () => {
    const fixture = preparedFixture();
    const now = new Date(fixture.now.getTime());
    const session = { id: "session-1", action_id: "define-contract" };
    withDatabase(fixture.workspace, (db) => {
      const ctx = { db, workspace: fixture.workspace, projectSlug: "test-project", now };
      observeReconcileFailure(ctx, { session, error: new Error("boom") });
      observeReconcileFailure({ ...ctx, now: new Date(now.getTime() + 2000) }, { session, error: new Error("boom") });
      observeReconcileFailure(ctx, { session: null, error: new Error("no lease") });
      const alerts = listOpenRedAlerts(db);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].trigger).toBe("reconcile_failed");
      expect(alerts[0].sessionId).toBe("session-1");
      expect(alerts[0].occurrences).toBe(2);
      expect(alerts[0].detail).toContain("boom");
      expect(redNotices(db)).toHaveLength(1);
      observeReconcileSuccess(ctx);
      expect(listOpenRedAlerts(db)).toHaveLength(0);
    });
  });

  it("raises one admission_refused_consecutive alert only past the minimum ticks and duration, and clears when admission succeeds", () => {
    const fixture = preparedFixture();
    const refused = { attempted: true, outcome: "refused" as const, reason: "capacity wait", actionKey: "test-project/define-contract" };
    withDatabase(fixture.workspace, (db) => {
      const at = (ms: number) => ({ db, workspace: fixture.workspace, projectSlug: "test-project", now: new Date(fixture.now.getTime() + ms) });
      // Many ticks but too brief: no alert.
      for (let tick = 0; tick < ADMISSION_REFUSAL_MIN_TICKS + 2; tick++) observeAdmission(at(tick * 2000), refused);
      expect(listOpenRedAlerts(db)).toHaveLength(0);
      // A neutral skipped tick neither breaks nor advances the streak.
      observeAdmission(at(5000), { attempted: false, outcome: "skipped", reason: "lease", actionKey: null });
      // Long enough now: exactly one alert, then a repeat updates it.
      observeAdmission(at(ADMISSION_REFUSAL_MIN_MS), refused);
      observeAdmission(at(ADMISSION_REFUSAL_MIN_MS + 2000), refused);
      const alerts = listOpenRedAlerts(db);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].trigger).toBe("admission_refused_consecutive");
      expect(alerts[0].actionKey).toBe("test-project/define-contract");
      expect(alerts[0].occurrences).toBe(2);
      expect(redNotices(db)).toHaveLength(1);
      observeAdmission(at(ADMISSION_REFUSAL_MIN_MS + 4000), { attempted: true, outcome: "launched", reason: "ok", actionKey: "test-project/define-contract" });
      expect(listOpenRedAlerts(db)).toHaveLength(0);
      // A recurrence is a new episode and posts again.
      for (let tick = 0; tick < ADMISSION_REFUSAL_MIN_TICKS; tick++) observeAdmission(at(ADMISSION_REFUSAL_MIN_MS * 3 + tick), refused);
      observeAdmission(at(ADMISSION_REFUSAL_MIN_MS * 4), refused);
      expect(listOpenRedAlerts(db)).toHaveLength(1);
      expect(redNotices(db)).toHaveLength(2);
    });
  });

  it("logs and swallows an alerting failure instead of failing the tick", () => {
    const logs: string[] = [];
    expect(() => safelyRaiseRedAlerts((message) => logs.push(message), "test", () => { throw new Error("db locked"); })).not.toThrow();
    expect(logs[0]).toContain("db locked");
  });

  it("lists open red alerts before every other section of production status", () => {
    const fixture = preparedFixture();
    activatePolicy(fixture);
    const tmux = new FakeTmux();
    tmux.failLaunch = true;
    for (let attempt = 0; attempt < PRODUCTION_CONTROL_DEADLINES.maxRepairAttemptsPerAction; attempt++) tickAt(fixture, tmux, attempt * 1000, true);
    const lines = withReadOnlyDatabase(fixture.workspace, (db) =>
      renderProductionStatusSuccess({
        command: "production.status",
        workspace: fixture.workspace,
        data: {
          read: { status: "ok", policy: { desiredState: "off", revision: 1, epoch: 1, scope: null } },
          display: { state: "off", label: "Off", observedAt: "now" },
          liveAdmissions: 0,
          admissions: [],
          baseBranchAdvances: [],
          launchBlockers: [],
          operatorEscalations: [],
          redAlerts: listOpenRedAlerts(db),
          offConsequence: "n/a",
          controlDeadlines: PRODUCTION_CONTROL_DEADLINES,
          concurrencyGate: null
        },
        warnings: []
      } as never)
    );
    expect(lines[0]).toBe("RED ALERTS (1)");
    expect(lines.indexOf("Managed production")).toBeGreaterThan(0);
  });
});

/**
 * Leaves the Action's own status untouched: `attemptAutomaticCompletion`
 * itself is what marks an Action done, by settling a `complete` Agent Ask
 * onto this exact candidate. This only produces the real, evidenced artifact
 * the Action promised, distinguishable from the base revision.
 */
function completeActionInWorktree(worktreePath: string, actionId: string): void {
  writeFileSync(path.join(worktreePath, "docs", "contract.md"), `# Contract\n\nDefined by ${actionId}.\n`);
  git(worktreePath, ["add", "."]);
  git(worktreePath, ["commit", "-m", `complete ${actionId}`]);
}

function preparedFixture(
  options: {
    secondAction?: boolean;
    skipPacket?: boolean;
    buildAction?: boolean;
    noValidationCommands?: boolean;
    dependsOnUnresolved?: boolean;
    /** Record a packet input revision that no longer matches the Action. */
    staleInputRevision?: boolean;
    /** define-contract's acceptance criteria (default: one that names no file). */
    criteria?: string[];
  } = {}
) {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-production-tick-"));
  roots.push(root);
  const repo = path.join(root, "repo");
  const workspace = path.join(root, "workspace");
  mkdirSync(path.join(repo, "docs", "plans"), { recursive: true });
  mkdirSync(path.join(repo, "docs", "decisions"), { recursive: true });
  writeFileSync(path.join(repo, "PROJECT.md"), projectDocument);
  writeFileSync(
    path.join(repo, "docs", "plans", "copy-proof.md"),
    planDocument(options.secondAction ?? false, options.buildAction ?? false, options.dependsOnUnresolved ?? false, options.criteria)
  );
  writeFileSync(path.join(repo, "docs", "decisions", "0001-authorize.md"), decisionDocument);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "arcadia@example.test"]);
  git(repo, ["config", "user.name", "Arcadia Test"]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-m", "initial"]);
  initWorkspace(workspace);
  const provider = "claude-code-cli";
  const model = "sonnet";
  const profileName = "claude_build";

  function preparePacket(db: Database.Database, actionId: string, projectId: string) {
    const packetId = `production_tick_fixture_${actionId}`;
    const workItem = getWorkItemByDocRef(db, `plan/copy-proof#${actionId}`)!;
    const promptPath = `prompts/codex/${packetId}/prompt.md`;
    const baseRevision = git(repo, ["rev-parse", "HEAD"]).trim();
    mkdirSync(path.join(workspace, path.dirname(promptPath)), { recursive: true });
    writeFileSync(path.join(workspace, promptPath), "immutable build packet\n");
    writeFileSync(
      path.join(workspace, path.dirname(promptPath), "metadata.json"),
      JSON.stringify({
        invocationId: packetId,
        workItemId: workItem.id,
        actionInputRevision: options.staleInputRevision ? "0".repeat(64) : workItemInputRevision(workItem),
        promptPath,
        baseRevision,
        providerSelection: { provider, model, mappingId: "fixture-map", bindingId: "fixture-binding" }
      })
    );
    createCodexInvocation(db, {
      id: packetId,
      purpose: "build",
      agentProfile: profileName,
      workspaceScope: repo,
      command: "claude",
      promptPath,
      jsonlOutputPath: `prompts/codex/${packetId}/output.jsonl`,
      finalMessagePath: `prompts/codex/${packetId}/final.md`,
      status: "packet_created",
      workItemId: workItem.id,
      executionProfileJson: JSON.stringify({ schema: "arcadia.execution/v1", profile: "routine_implementation" }),
      providerMappingId: "fixture-map",
      providerBindingId: "fixture-binding"
    });
    createReviewItem(db, {
      workItemId: workItem.id,
      projectId,
      codexInvocationId: packetId,
      decisionNeeded: "Approve the promoted build packet.",
      sourceInput: "fixture",
      proposedAction: "Launch the fixture Session.",
      resolvedIntent: "CodexPlanningArtifactAcceptance",
      confidenceLabel: "high",
      confidence: 1,
      missingFields: [],
      context: {
        planningPromotion: {
          actionId,
          actionDocRef: `plan/copy-proof#${actionId}`,
          repoPath: repo,
          buildProfile: profileName,
          buildInvocationId: packetId,
          buildPacketPath: promptPath,
          buildPacketSha256: packetSha256(path.join(workspace, promptPath))
        }
      }
    });
    const approvalId = db
      .prepare("SELECT id FROM review_items WHERE codex_invocation_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(packetId) as { id: string };
    updateReviewItemStatus(db, approvalId.id, { status: "approved", decisionNote: "Fixture authority approved." });
  }

  withDatabase(workspace, (db) => {
    const project = upsertProject(db, { name: "Test Project", mission: "Prove the continuous worker tick.", goal: "Prove the continuous worker tick.", status: "active" });
    upsertProjectMetadata(db, {
      projectId: project.id,
      repoPath: repo,
      validationCommands: options.noValidationCommands ? [] : ["node -e \"process.exit(0)\""]
    });
    const sync = syncProjectDocs(db, project, { apply: true });
    if (sync.errors.length || sync.rejected.length) throw new Error("fixture docs did not sync");
    if (!options.skipPacket) preparePacket(db, "define-contract", project.id);
    if (options.secondAction) preparePacket(db, "second-action", project.id);
  });
  return {
    root,
    repo,
    workspace,
    now: new Date("2026-08-30T12:34:56.000Z"),
    agentWorktreeRoot: path.join(root, "agent-worktrees")
  };
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function profile(name: string, provider: string): CodingAgentProfile {
  return {
    name,
    provider,
    package: "@anthropic-ai/claude-code",
    command: "claude",
    purpose: "build",
    sandbox: "workspace-write",
    args: []
  };
}

const projectDocument = `---
arcadia: v1
type: project
slug: test-project
name: Test Project
status: active
goal: Prove the continuous worker tick.
active_plan: copy-proof
current_action: define-contract
updated: 2026-08-30
---

# Test Project
`;

function planDocument(secondAction: boolean, buildAction = false, dependsOnUnresolved = false, criteria?: string[]): string {
  const second = secondAction
    ? `
  - id: second-action
    title: Second action
    status: open
    responsibility: agent
    effort: session
    clarification: clarified
    next_action: Do the second thing.
    expected_artifact: docs/second.md
    acceptance_criteria:
      - The second thing exists.
    decisions: ["0001"]`
    : "";
  // `planStepsForWorkItem` routes an "agent" Action to a `codex_build` step
  // (deterministic, no Decision-gated planning run) only when its title/next
  // action names an implementation verb; everything else -- including the
  // default wording below -- routes to `codex_planning` (Decision-gated).
  const title = buildAction ? "Implement the contract" : "Define the contract";
  const nextAction = buildAction ? "Implement the bounded contract." : "Define the bounded contract.";
  // A reference that can never resolve -- no Plan named "no-such-plan" exists
  // anywhere in this fixture -- so `dependency_unresolved` never self-clears
  // the way an ordinary unfinished dependency does.
  const dependsOn = dependsOnUnresolved ? `\n    depends_on: ["plan/no-such-plan#no-such-action"]` : "";
  return `---
arcadia: v1
type: plan
slug: copy-proof
project: test-project
status: active
milestone: Prove the continuous worker tick
current_action: define-contract
token_impact: medium
token_budget: One bounded Session; all checks are deterministic.
recommended_model: sonnet
recommended_reasoning_effort: high
updated: 2026-08-30
actions:
  - id: define-contract
    title: ${title}
    status: open
    responsibility: agent
    effort: session
    clarification: clarified
    next_action: ${nextAction}
    expected_artifact: docs/contract.md
    acceptance_criteria:
${criteria ? criteria.map((criterion) => `      - ${JSON.stringify(criterion)}`).join("\n") : "      - The contract exists."}
    decisions: ["0001"]${dependsOn}${second}
---

# Copy proof
`;
}

const decisionDocument = `---
arcadia: v1
type: decision
id: "0001"
slug: authorize
project: test-project
status: approved
question: Authorize this fixture?
answer: Yes.
decided: 2026-08-30
updated: 2026-08-30
---

# Decision
`;
