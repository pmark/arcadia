---
arcadia: v1
type: plan
slug: coordinator-and-refusals-recover-without-the-operator-20261126
project: arcadia
status: draft
milestone: Coordinator and refusals recover without the operator 20261126
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-11-30
actions:
  - id: page-when-the-custodian-dies-or-is-unresolvable
    title: The coordinator budget check pages once when the registered custodian dies, stops writing or hits its context limit, and reports an unresolvable custodian on its own row without failing the run.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: The coordinator budget check pages once when the registered custodian dies, stops writing or hits its context limit, and reports an unresolvable custodian on its own row without failing the run.
    expected_artifact: Evidence satisfying Agent Ask page-when-the-custodian-dies-or-is-unresolvable
    clarification: clarified
    confidence: high
    source: Agent Ask ellis-plan-coordinator-and-refusals-recover-20261126b
    why: "On 2026-11-22 a dead Rowan stalled the night for 3 h 13 min with no page (#3077); PR #3080 builds this and passed review, but its N2 finding makes every liveness run exit non-zero for an unresolvable custodian."
    acceptance_criteria:
      - A test shows a registered custodian with no title prefix that is silent past the stated bound is paged once, and a context-limit tail pages at the forced level once and deduplicates on the next tick.
      - A test shows a custodian with no transcript path and no session id, or with a non-claude provider, is reported unmeasured on its own row once while the run exits 0 and --json still prints its success data (review N2).
      - A test shows a custodian that writes again after a silence page and later goes silent is paged a second time (review N1).
      - The ping texts, levels and channels stay unchanged, and no renewal, replacement or message to any session is added.
    depends_on: []
    decisions: []
    references: ["src/commands/coordinatorBudget.ts", "src/coordinators/budget.ts", "src/coordinator/generations.ts", "src/production/sessionSignals.ts"]
  - id: set-handoff-lines-in-absolute-tokens
    title: "Coordinator handoff levels use Decision 0284 A's absolute input-token lines: prepare at 200k, due at 260k, forced at 320k and a ceiling at 400k."
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: "Coordinator handoff levels use Decision 0284 A's absolute input-token lines: prepare at 200k, due at 260k, forced at 320k and a ceiling at 400k."
    expected_artifact: Evidence satisfying Agent Ask set-handoff-lines-in-absolute-tokens
    clarification: clarified
    confidence: high
    source: Agent Ask ellis-plan-coordinator-and-refusals-recover-20261126b
    why: "src/coordinators/budget.ts:32 still uses percentages (prepare 50, due 60, forced 75), so a Rowan can pass the 400k ceiling of Decision 0284 before it is told to hand off (playbook B6b)."
    acceptance_criteria:
      - A test shows, for a session with a 1M-token window, no level at 199999 input tokens and the levels prepare at 200000, due at 260000, forced at 320000 and ceiling at 400000.
      - The ping text names the absolute line crossed and the session's token count, and a test asserts it.
      - No other threshold, ping channel or handoff behaviour changes, and the existing coordinator budget tests pass in the required CI jobs on the pull request head.
    depends_on: [page-when-the-custodian-dies-or-is-unresolvable]
    decisions: []
    references: ["src/coordinators/budget.ts", "src/commands/coordinatorBudget.ts", "docs/decisions/0284-the-400k-session-ceiling-record-your-finding-and-replace-decision-0191-s.md"]
  - id: offer-one-tap-retry-after-a-fixed-refusal
    title: After a press under an open grant is refused having consumed nothing, and a pull request citing that refusal's Issue merges with green checks, one 'retry this grant' card is offered whose press re-arms the same grant.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: After a press under an open grant is refused having consumed nothing, and a pull request citing that refusal's Issue merges with green checks, one 'retry this grant' card is offered whose press re-arms the same grant.
    expected_artifact: Evidence satisfying Agent Ask offer-one-tap-retry-after-a-fixed-refusal
    clarification: clarified
    confidence: high
    source: Agent Ask ellis-plan-coordinator-and-refusals-recover-20261126b
    why: "Decision 0289 D approved this on 2026-11-24 and Milestone 5 tests it, but no Action exists; today each fixed refusal costs a new card, a rehearsal, a pre-mortem and a press."
    acceptance_criteria:
      - A fixture test shows a refused press with no allowance or Session consumed, plus a merged pull request with green checks citing its Issue, produces exactly one retry card naming the grant, the refusal and the fix pull request, and one ping.
      - Tests show no retry card when the refusal consumed anything, when no fix has merged, when the grant has ended, or when a second refusal on the same cause followed a fix (Decisions 0181 and 0187 stand).
      - Pressing the card re-runs the full replay and preflight before re-arming, and a test shows a failed preflight leaves the grant unchanged.
      - Nothing retries without the press, and the automatic retry of Decision 0289 option A is not built here.
    depends_on: []
    decisions: []
    references: ["src/production/successorPress.ts", "src/operatorActions/startRunDayGrant.ts", "src/ping/signalPingPolicy.ts", "docs/decisions/0289-may-a-refused-successor-or-per-card-press-that-consumed-nothing-retry-under-the.md"]
  - id: start-the-successor-at-the-forced-line
    title: The liveness timer starts the successor of a Rowan or relay-hosted Signal once it passes the forced line of 320000 input tokens, calling renewCoordinator once per generation, and pages on every refused or failed launch.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: The liveness timer starts the successor of a Rowan or relay-hosted Signal once it passes the forced line of 320000 input tokens, calling renewCoordinator once per generation, and pages on every refused or failed launch.
    expected_artifact: Evidence satisfying Agent Ask start-the-successor-at-the-forced-line
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g16-plan-d-forced-launch-action-20261129
    why: "Decision 0284 A's forced line (320000) only pages today: nothing on the timer calls renewCoordinator, so a coordinator past the line has only a page standing between it and the 400000 ceiling."
    acceptance_criteria:
      - A fixture test of the liveness timer's coordinator step shows a Claude custodian of role rowan with 320000 input tokens and no unaccepted launching generation produces exactly one renewCoordinator call carrying the primary repository path, the same role and the same project; the same custodian at 319999 produces none; and a second timer run in the same generation produces no second call.
      - A fixture test shows the same for a relay-hosted signal custodian, and shows no call for a codex custodian, for any other role, and for a custodian between 260000 and 319999 (it is paged as due and nothing is launched).
      - A test for each refusal reason in RelayRefusal (decision_pending, decision_not_in_force, role_not_allowed, no_custodian, provider_unsupported, renewal_limit, sign_in, spend, capacity, launch_in_progress, repository_unresolved, start_in_progress, folder_untrusted) and for the failed outcome shows exactly one attention ping per generation naming the role, the generation, the reason and the input token count, and shows the step never returns without that ping or without a recorded launch.
      - A test shows that a capacity refusal caused by a status-line capture older than 15 minutes pages with the capture's age and file path, that the timer step reads the capture age before calling renewCoordinator, and that no call to a usage refresh, sign-in probe or credential read is made and the capture file is not written by this step.
      - A test shows the timer step calls renewCoordinator (src/coordinator/relay.ts) directly, only for a registered custodian read from the generations table, and only on the host timer; that src/coordinator/generations.ts and assertCoordinatorCustody are unchanged; and that the CLI's renew command still refuses a Signal session, a Rowan that is not the custodian and an undeclared caller with the same refusal text as today.
      - A test shows the relay never stops or kills the predecessor at the forced line, that the predecessor keeps custody until accept, and that a launch refused or failed with the custodian at 400000 or more sends one distinct ceiling page per generation that says the predecessor still holds custody; after Decision 0191's 30-day expiry (about 2026-12-07) the step falls back to pages, never errors.
      - "The relay gates are unchanged and re-tested through the timer path: the Decision 0191 gate with its 30-day expiry, 6 renewals per day, 2 attempts per renewal, the START-press-in-progress hold and the folder-trust check, and the existing relay and coordinator budget tests pass in the required CI jobs on the pull request head."
    depends_on: [set-handoff-lines-in-absolute-tokens]
    decisions: []
    references: ["src/coordinator/relay.ts", "src/commands/productionMomentum.ts", "src/commands/coordinatorBudget.ts", "src/coordinators/budget.ts", "docs/decisions/0191-may-arcadia-s-deterministic-relay-launch-successor-coordinator-sessions-signal.md", "docs/decisions/0284-the-400k-session-ceiling-record-your-finding-and-replace-decision-0191-s.md"]
questions: []
decisions: []
---

# Coordinator and refusals recover without the operator 20261126

Created as an inactive draft from accepted Agent Ask ellis-plan-coordinator-and-refusals-recover-20261126b; creation changed no pointer. Current activation is recorded in frontmatter.
