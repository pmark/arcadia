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
  - id: page-when-a-successor-is-unaccepted-or-waits-on-a-dialog
    title: The liveness timer pages the operator once per cause per generation when a launched coordinator generation has not verified or accepted within 10 minutes, or when a registered coordinator's tmux pane holds an unanswered permission dialog, naming the pane and the exact prompt, and never answers it.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: The liveness timer pages the operator once per cause per generation when a launched coordinator generation has not verified or accepted within 10 minutes, or when a registered coordinator's tmux pane holds an unanswered permission dialog, naming the pane and the exact prompt, and never answers it.
    expected_artifact: Evidence satisfying Agent Ask page-when-a-successor-is-unaccepted-or-waits-on-a-dialog
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g16-plan-d-watchdog-criterion-6-amend-20261130
    why: "On 2026-11-29 Signal g3 sat frozen about 2 h at an outside-read dialog and no page fired, because the pane catalog does not recognise that dialog and nothing compares a launch time to an acceptance deadline."
    acceptance_criteria:
      - A fixture test of the timer step with a generation launched at T and not accepted shows no page at T+9m59s, exactly one attention ping at T+10m naming project, role, generation, tmux session name, minutes waited and which step is missing (verify not run, or accept refused because the predecessor has not stood down), and no second ping for that cause on any later run in the same generation; the deadline is one named constant and is tested at both boundaries.
      - A fixture test shows that an accepted generation never pages for acceptance, that a generation whose launch failed or was superseded pages nothing, and that a different cause in the same generation (dialog after a not-verified page) pages once more, at most three pages per generation.
      - A catalog test shows scanPane classifies the exact text of Claude Code's outside-read dialog ("Allow this read outside the working directories?" with its four options, "Yes, and keep allowing any reads outside the working directories", "No, and block reads outside the working directories from now on", "No, and ask again next time", "Yes, but ask again next time") as permission_prompt, that the existing "Do you want to proceed" and "yes, and don't ask again" cases still classify as before, and that the same words scrolled above the 40-line tail do not.
      - A fixture test shows a dialog present on two consecutive timer runs at least 60 seconds apart pages once, naming the tmux session, role, generation and the dialog's title line, the file-path line and the option lines (at most 12 lines of 400 characters), and that a dialog seen on one run only, or answered before the next run, pages nothing; the same dialog on the next runs does not page again.
      - A test shows an unreadable pane (hasSession true but capturePane null, or tmux unknown) after the deadline pages once saying the pane could not be read, never silently, and that a missing tmux session for a generation still within its deadline pages nothing.
      - "A test with a spy tmux adapter shows the step calls only hasSession and capturePane: no send-keys, no kill, no launch, no renew, no usage refresh, no sign-in or credential read, and no file write other than the ping outbox and one per-generation sighting file `dialog-sighting-g<N>.json` beside `launch-proof-g<N>.json` under coordinators/<project>/<role>/ (the operator allowed this one file on 2026-11-30; it holds only a short fingerprint hash and a first-seen time, never pane text; it is written to a temp file and renamed, mode 0600 in a 0700 directory; it is removed when the dialog is gone, the session is absent, or the generation is no longer watched, including a corrupt one; an unreadable or corrupt file counts as a first sighting so a page can only come late, never early; a failed write goes to the timer's failures list and never blocks the not-accepted page; no database table is added); a thrown error in the step is added to the timer's failures list and does not stop the other timer steps."
      - "A test shows PANE_SIGNAL_CATALOG is shared with the production session lifetime: an interactive (non-headless) production Session, stalled past the deadline, whose pane tail shows the outside-read dialog is classified permission_prompt by enforceSessionLifetime exactly as the existing prompts are (src/production/sessionLifetime.ts:84-88), and a headless Session showing the same text is not stopped for it."
      - "A fixture test shows the not-accepted page at 10 minutes fires before renewCoordinator's existing failure of a never-accepted launch at CLAIM_LAUNCHING_FRESH_MS = 15 minutes (src/coordinator/generations.ts:32; src/coordinator/relay.ts:258-262), that the page is sent at most once per cause per generation across that failure, and that nothing else about the 15-minute failure changes. The 10-minute deadline is the default (the operator did not change it when asked, 2026-11-29); the Action's description says it would page once on a healthy handoff of about 10 minutes."
      - The existing relay, liveness, session-signal and coordinator-budget tests pass in the required CI jobs on the pull request head.
    depends_on: []
    decisions: []
    references: ["src/production/sessionSignals.ts", "src/coordinator/relay.ts", "src/commands/productionMomentum.ts", "src/sessions/index.ts", "src/production/sessionLifetime.ts", "src/coordinator/generations.ts"]
  - id: keep-a-successors-first-reads-inside-the-allowed-directories
    title: The relay launch prompt names the coordinator's handoffs directory under the workspace, and the launch creates it, so a successor's first reads need no read-outside-the-working-directories dialog.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: The relay launch prompt names the coordinator's handoffs directory under the workspace, and the launch creates it, so a successor's first reads need no read-outside-the-working-directories dialog.
    expected_artifact: Evidence satisfying Agent Ask keep-a-successors-first-reads-inside-the-allowed-directories
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g16-plan-d-handoffs-path-action-20261129
    why: "Handoff notes kept in Claude Desktop's side-session-notes folder lie outside permissions.additionalDirectories, so a successor's first read can stop at an unanswerable dialog."
    acceptance_criteria:
      - A test of renderResumePrompt shows the prompt names a handoffs directory path of the form <workspace>/coordinators/<project>/<role>/handoffs, that the path lies under the workspace root and not under a Claude Desktop or home-library folder, and that the rest of the prompt text is unchanged.
      - A relay test shows a launched generation leaves that directory existing and empty-safe (created if absent, never emptied if present), that the path sits beside the generation's snapshots directory, and that the launch proof's briefSha still equals deliveredSha.
      - "#3236 already carries the guidance subsection, so docs/agent-guidance/coordinator-handoff-design.md is unchanged by this Action, src/coordinator/paths.ts is unchanged (the handoffs path is built in src/coordinator/relay.ts from the existing coordinatorPaths root), and the existing relay and handoff tests pass in the required CI jobs on the pull request head."
    depends_on: []
    decisions: []
    references: ["src/coordinator/relay.ts", "src/coordinator/paths.ts"]
  - id: lengthen-the-relay-launch-expiry-to-90-days
    title: The relay launch standing order of Decision 0191 stays in force 90 days after its decided date instead of 30, as Decision 0246 answer A renews it.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: The relay launch standing order of Decision 0191 stays in force 90 days after its decided date instead of 30, as Decision 0246 answer A renews it.
    expected_artifact: Evidence satisfying Agent Ask lengthen-the-relay-launch-expiry-to-90-days
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g16-plan-d-relay-expiry-90-action-20261130
    why: "Decision 0246 A renews Decision 0191 for 90 days, the relay reads only 0191's decided date against RELAY_LIMITS.expiryDays, and at 30 days every relay launch refuses after 2026-12-07."
    acceptance_criteria:
      - A test of readRelayDecision shows Decision 0191 decided on D is in force at exactly D plus 90 days, refused one millisecond later with the reason text 'expired after 90 days.', and still refused for an unapproved status, an answer other than A, an unreadable decided date and an id or slug mismatch, with the same reason texts as today.
      - A test shows a Decision 0191 decided 2026-11-07 is in force on 2026-12-08 (it was refused after 2026-12-07 with the 30-day limit) and on 2027-02-05, and refused on 2027-02-06; the test comment states that the count runs from the decided date, not from a renewal date.
      - A test pins the other RELAY_LIMITS values unchanged (attemptsPerRenewal 2, renewalsPerDay 6, deliveryWindowMs 120000, observationWindowMs 60000, retryPauseMs 60000) and the diff changes only expiryDays in src/coordinator/relay.ts.
      - The stale line 'it expires after 30 days.' in docs/agent-guidance/coordinator-handoff-design.md says 90 days counted from Decision 0191's decided date (2026-11-07, so 2027-02-05), with any guidance pin refreshed in the same PR, and no other doc changes.
      - The existing relay and coordinator tests pass in the required CI jobs on the pull request head, and the PR body states the date arithmetic (2027-02-05, 60 days after 2026-12-07) for the reviewer to check.
    depends_on: []
    decisions: []
    references: ["src/coordinator/relay.ts", "docs/decisions/0246-decision-0191-relay-launches-of-successor-coordinator-sessions-expires-2026-12.md", "docs/agent-guidance/coordinator-handoff-design.md"]
questions: []
decisions: []
---

# Coordinator and refusals recover without the operator 20261126

Created as an inactive draft from accepted Agent Ask ellis-plan-coordinator-and-refusals-recover-20261126b; creation changed no pointer. Current activation is recorded in frontmatter.
