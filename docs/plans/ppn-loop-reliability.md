---
arcadia: v1
type: plan
slug: ppn-loop-reliability
project: arcadia
status: draft
milestone: Recover reliably from small-task failures in the PPN loop
token_impact: large
token_budget: One bounded worker attempt and one initial review per implementation Action. Run Git, clock, process and policy fixtures deterministically. Return recurring failures with their receipts before authorizing another attempt.
updated: 2026-12-21
actions:
  - id: restart-failed-task
    title: Restart an escalated task from its plan or chat
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Route the task Restart control and the coordinator verb through one guarded retry path.
    expected_artifact: Pull request with failed-task restart and regression proof.
    acceptance_criteria:
      - The plan task and coordinator can restart an escalated failed agent task with no saved session. The regression confirms that one new attempt starts, the escalation proposal stays recorded, and dependents still wait for completion.
      - The regression rejects a duplicate start, a withdrawn or operator task, an unanswered permission or Decision card, and any start stopped by a hand-launch rail or an unfinished same-plan dependency.
      - A blocked failure card describes both the available retry and the post-escalation Restart path. An ineligible Restart shows the actual refusal.
    depends_on: []
    decisions: []
    references: [src/loop/api.ts, src/loop/conversation.ts, src/loop/tick.ts, src/loop/closeout.ts, apps/web/server/coordinatorActions.ts, apps/web/server/loopSource.ts, apps/web/src/views/Sheets.tsx, tests/loop-conversation.test.ts]
  - id: protect-resumable-worktree
    title: Protect resumable worktrees from tidy
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Lock each managed worker worktree at creation and reconcile Arcadia-owned locks against retained attempts.
    expected_artifact: Pull request with worktree lifecycle and tidy apply coverage.
    acceptance_criteria:
      - The tidy preview and apply regression returns protected for aged, clean worktrees of failed or needs-you attempts with a resumable session, including an existing unlocked registration with an unambiguous saved attempt.
      - Completion or explicit Skip releases the Arcadia-owned lock once no live or resumable attempt needs that registration. Recovery after restart preserves a live lock and leaves manually placed locks intact.
    depends_on: [restart-failed-task]
    decisions: []
    references: [src/loop/workers.ts, src/loop/tick.ts, src/loop/api.ts, src/commands/tidy.ts, tests/tidy-command.test.ts]
  - id: launch-from-fresh-base
    title: Launch dependent work from a verified fresh base
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Resolve and fetch the default branch and pin its OID before preparing a fresh worker worktree.
    expected_artifact: Pull request with local-origin launch fixtures and Codex Git-dir coverage.
    acceptance_criteria:
      - A launch with stale local main and a newly merged prerequisite starts at the fetched tip containing the prerequisite. The test checks the worker and main checkout OIDs separately.
      - A fetch failure, missing merge ancestry, or incompatible retry base produces a named refusal before a worker starts. Earlier attempt commits remain available in their original refs.
      - The Codex conformance check covers the worktree Git directory in the launch sandbox configuration. A disposable installed-provider check records whether creating a Git lock there succeeds before enabling a live canary.
    depends_on: [protect-resumable-worktree]
    decisions: []
    references: [src/loop/workers.ts, src/loop/tick.ts, src/loop/syncMain.ts, src/loop/harness/codex.ts, tests/loop-harness-conformance.test.ts]
  - id: reconcile-fetch-conflicts
    title: Keep and reconcile Git fetch failures
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Share a repository-scoped fetch interlock between worker base preparation and loop sync.
    expected_artifact: Pull request with concurrent-fetch and lock diagnostics fixtures.
    acceptance_criteria:
      - The concurrent-fetch fixture shows that a changed-ref error succeeds only when the local remote-tracking OID equals a freshly observed remote tip. A different OID still fails.
      - The stale-lock fixture shows that relevant stderr retains the lock path, that the same unresolved lock generates one diagnostic record, and that Arcadia leaves the lock in place.
    depends_on: [launch-from-fresh-base]
    decisions: []
    references: [src/loop/syncMain.ts, src/loop/workers.ts, src/loop/hostDeploy.ts, tests/loop-sync-main.test.ts]
  - id: record-attempt-candidate
    title: Recover earlier work from the recorded candidate
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Record the verified worktree, branch and commit belonging to an attempt and use that evidence for resume and retry.
    expected_artifact: Pull request with alternate-worktree and old-attempt fixtures.
    acceptance_criteria:
      - A failed attempt with a registered alternate candidate and a noncanonical branch records the candidate OID. Resume uses the saved session directory and a fresh retry discovers the recorded commits and any prior PR.
      - Missing metadata falls back to the canonical worktree and branch for older attempts. Unregistered, unrelated or ambiguous candidates produce a refusal with the preserved local evidence.
      - Tidy protects the recorded registered candidate while the attempt can be resumed. Poll replay records the same evidence without changing a branch or pushing a new ref.
    depends_on: [reconcile-fetch-conflicts]
    decisions: []
    references: [src/loop/workers.ts, src/loop/types.ts, src/loop/tick.ts, src/commands/tidy.ts, tests/loop-hardening.test.ts]
  - id: bound-silent-validation
    title: Bound a silent validation command
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Add a command-scoped deadline to registered validation commands and record which command exceeded it.
    expected_artifact: Pull request with a fake-clock command watchdog regression.
    acceptance_criteria:
      - A silent registered validation that exceeds its configured no-output deadline reports the redacted command, its process tree and elapsed time. A busy sibling does not reset that deadline.
      - The watchdog stops only the command subtree it owns. An approval wait stays under its existing deadline, and a progressing validation passes without interruption.
    depends_on: [record-attempt-candidate]
    decisions: []
    references: [src/loop/workers.ts, src/loop/busy.ts, src/loop/tick.ts, src/loop/harness/codex.ts, tests/loop-hardening.test.ts]
  - id: use-managed-toolchain
    title: Resolve the Project toolchain in the worker shell
    status: open
    responsibility: agent
    role: implementer
    size: S
    effort: short
    clarification: clarified
    confidence: medium
    next_action: Exercise the Codex login shell with a fixture Project toolchain before changing its launch environment.
    expected_artifact: Pull request with a login-shell and owned-worktree policy regression.
    acceptance_criteria:
      - A worker's registered validation entry point resolves the Project-pinned interpreter even when the login shell supplies an older system version. A missing required interpreter yields a named preflight refusal.
      - A routine read in an attempt's registered candidate gets the same policy result as a read in its canonical worktree. Reads in an unrelated checkout and access to protected paths retain their existing restrictions.
    depends_on: [bound-silent-validation]
    decisions: []
    references: [src/loop/workers.ts, src/loop/harness/codex.ts, src/loop/plain.ts, tests/loop-harness-conformance.test.ts, tests/loop-plain.test.ts]
  - id: retain-pending-approval
    title: Keep a Codex permission wait through turn completion
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Reconcile the Codex final outcome with unresolved guard requests before closing the attempt.
    expected_artifact: Pull request with a parallel-tool and final-outcome replay fixture.
    acceptance_criteria:
      - A fake Codex run issues a guarded command, completes an unrelated parallel call and attempts to finish. While the ask is live, the attempt cannot settle as done and the guarded command has no effect.
      - Allow, Deny, expiry and genuine worker death each produce a distinct receipt. A cancelled waiter produces a resumable blocker and requires a newly bound approval before any replayed command can run.
    depends_on: [use-managed-toolchain]
    decisions: []
    references: [src/loop/harness/codex.ts, src/loop/permit.ts, src/loop/workers.ts, src/loop/tick.ts, tests/loop-worker-asks.test.ts, tests/loop-harness-conformance.test.ts]
  - id: validate-persona-fit
    title: Catch a read-only persona assigned to delivery
    status: open
    responsibility: agent
    role: implementer
    size: S
    effort: short
    clarification: clarified
    confidence: high
    next_action: Validate affirmative deliverables against persona capabilities before task creation or draft save.
    expected_artifact: Pull request with shared conversation and plan-save policy tests.
    acceptance_criteria:
      - Both conversation start and draft save reject Mira with an affirmative fix, push or open-PR deliverable and identify Ellis as the alternative. The rejected request creates neither a task nor a plan.
      - A diagnosis that refers to an existing PR or prohibits code changes still saves with Mira. The mutation decision uses the required deliverable rather than the mere presence of Git terms.
    depends_on: [retain-pending-approval]
    decisions: []
    references: [src/loop/personas.ts, src/loop/conversation.ts, src/loop/savePlan.ts, apps/web/server/coordinatorActions.ts, tests/loop-conversation.test.ts, tests/loop-save-plan.test.ts]
  - id: keep-coordinator-capabilities-stable
    title: Keep Coordinator capabilities stable between turns
    status: open
    responsibility: agent
    role: implementer
    size: S
    effort: short
    clarification: clarified
    confidence: medium
    next_action: Keep stable names for existing Coordinator verbs and return a typed capability refusal if a host adapter is absent.
    expected_artifact: Pull request with two-turn host-capability coverage.
    acceptance_criteria:
      - A two-turn fixture changes the optional host adapters on the same conversation. The affected verbs keep their names and report unavailability accurately.
      - A stale capability snapshot never grants authority. A re-enabled adapter still requires the current quote, permission and launch gates.
    depends_on: [validate-persona-fit]
    decisions: []
    references: [apps/web/server/coordinatorActions.ts, apps/web/server/coordinatorActions.test.ts]
  - id: defer-update-during-approval
    title: Hold app replacement while a worker permission ask can be answered
    status: open
    responsibility: agent
    role: implementer
    size: S
    effort: short
    clarification: clarified
    confidence: high
    next_action: Extend app restart readiness with the existing live permission-wait state.
    expected_artifact: Pull request with app restart readiness tests.
    acceptance_criteria:
      - Update status reports an active Coordinator reply and a live worker permission wait as distinct blockers. An app update remains pending for either blocker and restarts once after both clear.
      - Expired and abandoned asks do not delay restart. The same busy check holds around exit so a new ask during build also delays replacement.
    depends_on: [keep-coordinator-capabilities-stable]
    decisions: []
    references: [apps/web/server/serve.ts, apps/web/server/selfRestart.ts, apps/web/server/selfRestart.test.ts, apps/web/server/serve.test.ts, src/loop/permit.ts]
  - id: cap-host-workers
    title: Bound concurrent worker load across Projects
    status: open
    responsibility: agent
    role: implementer
    size: M
    effort: session
    clarification: clarified
    confidence: high
    next_action: Add a host-wide limit to worker admission and capture load at validation timeout.
    expected_artifact: Pull request with a shared-host launch-race fixture.
    acceptance_criteria:
      - With a host cap of two in the fixture, two Projects can occupy both slots. A third launch racing across Projects leaves the task ready with an explicit capacity reason, and admission resumes when one slot frees.
      - Manual starts, automatic starts and retries count against the same host cap and still enforce per-Project caps. A validation timeout records host worker count and load sample with the attempt.
    depends_on: [defer-update-during-approval]
    decisions: []
    references: [src/loop/rails.ts, src/loop/tick.ts, src/loop/api.ts, src/loop/types.ts, tests/loop-hardening.test.ts]
  - id: verify-installed-loop
    title: 'Operator step: verify the installed fixes on the first three failure paths'
    status: open
    responsibility: operator
    role: qa
    size: S
    effort: short
    clarification: clarified
    confidence: high
    next_action: Verify the installed Operator revision and the recorded recovery canary before marking the step done.
    expected_artifact: Running revision and disposable canary results recorded with the Plan.
    acceptance_criteria:
      - The canary receipt records the app's running revision containing the merged fix PRs, one restart after escalation, a protected tidy candidate and a dependent worker that includes its prerequisite commit.
    instructions:
      - text: 'Open Operator. If an app update is available, press Update and wait for the app to reconnect. On a phone, find Update in More. Finish answering any open permission card or wait for the active reply before checking again.'
        check: 'The app reconnects and the Update control clears. If Update is unavailable and the canary receipt still shows an older installed revision, leave this step open and record the unavailable host update path in the Plan review.'
      - text: 'Open this Plan on the Focus Board. Review the disposable canary receipt attached by Rowan. Confirm it records the installed revision, the escalated task and its single restarted attempt, tidy protecting its worktree, and the prerequisite commit in the dependent attempt.'
        check: 'The revision matches the installed one and all three checks pass. Press Mark done on this operator step only after verifying the receipt.'
    depends_on: [cap-host-workers]
    decisions: []
    references: [apps/web/src/components/UpdateButton.tsx, apps/web/server/selfRestart.test.ts, tests/loop-operator-steps.test.ts]
questions: []
decisions: []
---

# Recover reliably from small-task failures in the PPN loop

The restart path, tidy protection and fresh base come first. A retry has to be
reachable, preserve its work and see the prerequisite that just merged. The
later Actions improve diagnosis and recovery, then prevent avoidable failures.
Each Action waits for the preceding Action's evidence. For code Actions that
means the fix PR has merged. The operator reviews and approves this draft in the
normal Plan flow before any of this work is queued.

## Diagnosis audit

Source: the 2026-12-21 workspace report
`reports/2026-12-21-loop-ppn-failure-diagnosis.md`, written against
`15a0c550a`. The following are source findings at `21b67d1d0`. The PPN
timestamps, host load and provider-specific reproductions are historical evidence
from the report. The planned regressions cover the current Arcadia paths.

| Cause | What the current source shows | Action |
| --- | --- | --- |
| 1. Restart after escalation | `answerCard` in `src/loop/api.ts` clears the card and sets `failed`. The existing app restart route reaches `restartConversationTask`, and `restartRefusal` limits it to ready conversation tasks. `resumeTask` can handle some failed plan tasks with a saved session and working directory. The gap is a fresh Retry after escalation for ordinary plan tasks. | 1 |
| 2. Tidy and resume | `workers.ts` creates an unlocked worktree. `tidy.ts` respects Git registration locks but does not resolve loop attempt custody. `worktreeOf` walks the resume chain and checks the canonical folder only. The report's alternate candidate requires explicit attribution before use. | 2, 5 |
| 3. Stale worker base | `workers.ts` starts a fresh branch at local HEAD, or at the prior branch on retry. `harness/codex.ts` now includes the linked worktree Git directory following #3753. The missing writable-root configuration no longer holds. That change provides configuration evidence, with installed-provider lock behavior still to verify separately. | 3 |
| 4. Git sync failures | `syncDefaultBranch` in `syncMain.ts` truncates fetch and fast-forward stderr. It neither reconciles a concurrent ref move against origin nor shares a general interlock with the other fetch callers. | 4 |
| 5. Silent commands and toolchain | `tick.ts` checks attempt quiet time and total runtime; `workers.ts` and `busy.ts` count process-tree activity. There is no registered-validation command deadline here. #3751 broadened routine reads, so the report's specific read denials need fresh fixtures and may already pass. The pinned interpreter, PTY and listening failures require provider-specific reproduction. | 6, 7 |
| 6. Codex permission waits | The Codex guard waits for its individual tool call. Its existing Stop hook serves notes. `serviceAsks` in `tick.ts` closes unanswered asks when the worker ends. #3751 handles stale waiters and #3759 recovers certain delivered PRs; neither binds a live ask to Codex turn settlement. | 8 |
| 7. Persona fit | `prepareConversationTask` checks the persona ID and `savePlan` validates steps. `personas.ts` gives non-mutating personas a read-only brief. The entry points have no shared check for contradictory deliverables. | 9 |
| 8. Local-only work | `priorWork` checks a synthesized branch and counts commits against local HEAD. The delivered-PR recovery path in `workers.ts` helps work that reached GitHub. It does not recover local commits on a different branch from attempt evidence. | 5 |
| 9. Coordinator continuity | `coordinatorActions.ts` has optional host adapters and conditional verbs. `serve.ts` already waits for active Coordinator turns and worker polls before restarting. Claims that it routinely restarts through active turns no longer follow from source. Durable pending permission asks are absent from that readiness check. `rails.ts` already retries the one-off unknown spend probe, so that subcause needs no new fix. | 10, 11 |
| 10. Host load | `rails.ts` counts running tasks in one Project. The launch interlock serializes competing claims but imposes no aggregate running-worker cap. The reported six workers are historical; a multi-Project fixture proves the missing bound. | 12 |

## Changes and regression proof

The following paths are planned implementation targets. Run the named Vitest
cases when each fix is built. The canary uses a disposable repository and
local origin with a recorded merged prerequisite. Rowan records the app's
`running` revision from its update status with the canary output and attaches
that receipt to the operator step before the operator marks it done. The
host's existing Update control handles an installed revision that is behind.

| Order and owner | Change targets | Regression to add or extend |
| --- | --- | --- |
| 1 · Ellis · M | `src/loop/api.ts`, `src/loop/conversation.ts`, `src/loop/tick.ts`, `src/loop/closeout.ts`, `apps/web/server/coordinatorActions.ts`, `apps/web/server/loopSource.ts`, `apps/web/src/views/Sheets.tsx` | `tests/loop-conversation.test.ts`: escalate, restart via existing route and refuse invalid retries. `apps/web/server/coordinatorActions.test.ts`: restart an escalated plan task. |
| 2 · Ellis · M | `src/loop/workers.ts`, `src/loop/api.ts`, `src/loop/tick.ts`, `src/commands/tidy.ts` | `tests/tidy-command.test.ts`: aged failed/needs-you candidates in preview and apply, followed by terminal unlock. |
| 3 · Ellis · M | `src/loop/workers.ts`, `src/loop/tick.ts`, `src/loop/syncMain.ts` | `tests/loop-fresh-base.test.ts` (new): local origin advances, missing ancestry refuses, retry refs survive. Extend `tests/loop-harness-conformance.test.ts` if the linked Git-dir argument lacks coverage. |
| 4 · Ellis · M | `src/loop/syncMain.ts`, `src/loop/workers.ts`, `src/loop/hostDeploy.ts` | `tests/loop-sync-main.test.ts` (new): converged and divergent fetch races, stale lock with preserved diagnostic. |
| 5 · Ellis · M | `src/loop/types.ts`, `src/loop/workers.ts`, `src/loop/tick.ts`, `src/commands/tidy.ts` | `tests/loop-hardening.test.ts`: alternate branch/candidate survives failure, resume and retry, with backward-compatible metadata and unrelated candidate refusal. |
| 6 · Ellis · M | `src/loop/workers.ts`, `src/loop/busy.ts`, `src/loop/tick.ts`, `src/loop/harness/codex.ts` | `tests/loop-hardening.test.ts`: silent validation expires despite sibling CPU, while progress and permission waits retain separate clocks. |
| 7 · Ellis · S | `src/loop/workers.ts`, `src/loop/harness/codex.ts`, `src/loop/plain.ts` | `tests/loop-harness-conformance.test.ts`: login-shell toolchain precedence. `tests/loop-plain.test.ts`: attempt-owned candidate read with protected-path negatives. |
| 8 · Ellis · M | `src/loop/harness/codex.ts`, `src/loop/permit.ts`, `src/loop/workers.ts`, `src/loop/tick.ts` | `tests/loop-worker-asks.test.ts` and `tests/loop-harness-conformance.test.ts`: pending ask plus final outcome, approval and cancellation without implied Allow. |
| 9 · Ellis · S | `src/loop/personas.ts`, `src/loop/conversation.ts`, `src/loop/savePlan.ts`, `apps/web/server/coordinatorActions.ts` | `tests/loop-conversation.test.ts` and `tests/loop-save-plan.test.ts`: reject read-only delivery and accept an investigation referring to an existing PR. |
| 10 · Ellis · S | `apps/web/server/coordinatorActions.ts` | `apps/web/server/coordinatorActions.test.ts`: same thread with optional adapter toggled, with authorization rechecked. |
| 11 · Ellis · S | `apps/web/server/serve.ts`, `apps/web/server/selfRestart.ts`, `src/loop/permit.ts` | `apps/web/server/serve.test.ts` and `apps/web/server/selfRestart.test.ts`: busy reason, race during build, and eventual single restart. |
| 12 · Ellis · M | `src/loop/rails.ts`, `src/loop/tick.ts`, `src/loop/api.ts`, `src/loop/types.ts` | `tests/loop-hardening.test.ts`: cross-Project claim race, all launch paths, and timeout load evidence. |
| 13 · Operator, with Quinn verification · S | The Plan's live operator-step receipt and the installed app revision evidence | `tests/loop-operator-steps.test.ts`: imported operator step, finish barrier and operator-only completion. Use the installed canary receipt for live proof. |

## Deliberate omissions

- Keep work-in-progress refs local for this Plan. Automatically publishing
  failed patches to `refs/arcadia/wip/` needs an explicit Decision on access,
  retention and what may leave the host. Revisit when same-host recovery still
  loses verified commits or cross-host recovery becomes a requirement.
- A host-run full pre-PR step is undecided. Keep existing checks, reproduce the
  PTY/listening boundary with the registered toolchain, and seek a Decision
  only if ordinary validation still cannot run in the worker. That Decision
  would need to pin the command, candidate and executor before any host run.
- Keep approval requests individually bound. Revisit a combined presentation
  after the final-outcome replay proves one live request survives a turn and
  repeated independent asks still crowd the Board.
- Scope fetch serialization to worker launch and loop sync callers. Leave
  general fetch callers and manual Git alone. Extend the interlock only if
  receipts still identify Arcadia-owned races. Surface a stale lock with its
  path and preserve it for diagnosis. If locks recur, plan a remote recovery
  Action with proof of ownership, age and absence of a holder before any removal.
- Use the host worker cap before considering a separate validation queue.
  Revisit if recorded validation load still correlates with timeouts under cap.
- The linked Git-dir configuration, active Coordinator-turn wait and transient
  spend retry already exist. Preserve their coverage and investigate only a
  fresh failure that reproduces against the installed revision.
