---
arcadia: v1
type: plan
slug: track-8-standby-test-pins-20261129
project: arcadia
status: active
milestone: Track 8 standby test pins 20261129
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-12-02
actions:
  - id: pin-timeline-instant-window
    title: Pin how the timeline normalizes a time to a UTC instant and tests an instant against a window, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin how the timeline normalizes a time to a UTC instant and tests an instant against a window, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-timeline-instant-window
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "normalizeTime (src/timeline/schema.ts:191-196) gives timeline events and idle-front wake times (production/idleFront.ts:407) one UTC form and inWindow (schema.ts:211-214) selects a window's events; no test file names either, so null handling and inclusive edges are pinned only indirectly."
    acceptance_criteria:
      - "tests/pin-timeline-instant-window.test.ts is a new test file that imports normalizeTime and inWindow from ../src/timeline/schema.js (lines 191-196 and 211-214) and asserts normalizeTime returns \"2026-11-26T17:36:45.000Z\" for the string \"2026-11-26T09:36:45-08:00\" and for new Date(Date.UTC(2026, 10, 26, 17, 36, 45)), \"2026-11-26T00:00:00.000Z\" for \"2026-11-26\", and null for \"\", null, undefined and \"not a date\"."
      - "The same test file asserts inWindow, for the window since new Date(\"2026-11-26T00:00:00Z\") and until new Date(\"2026-11-27T00:00:00Z\"), returns true for \"2026-11-26T00:00:00.000Z\" and \"2026-11-27T00:00:00.000Z\" (both edges are inside) and false for \"2026-11-27T00:00:00.001Z\", \"2026-11-25T23:59:59.999Z\" and \"garbage\"."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-instant-window.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/schema.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/timeline/schema.ts", "tests/pin-timeline-instant-window.test.ts"]
  - id: pin-timeline-key-and-sha
    title: Pin how the timeline splits an Action key into project and action and shortens a commit id, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin how the timeline splits an Action key into project and action and shortens a commit id, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-timeline-key-and-sha
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "projectFromKey (src/timeline/collectors/context.ts:190-194) and shortSha (context.ts:196-198) split an Action key and shorten a commit id for the timeline collectors (collectors/production.ts:80, 153); no test file names either, so their missing-part and ten-character rules are pinned indirectly."
    acceptance_criteria:
      - "tests/pin-timeline-key-and-sha.test.ts is a new test file that imports projectFromKey and shortSha from ../src/timeline/collectors/context.js (lines 190-194 and 196-198) and asserts projectFromKey returns { project: \"arcadia\", action: \"pin-x\" } for \"arcadia/pin-x\", { project: \"arcadia\" } for \"arcadia\", { project: \"a\", action: \"b\" } for \"a/b/c\", and {} for \"\", null and undefined."
      - The same test file asserts shortSha returns "0123456789" for "0123456789abcdef", "abc" for "abc", and "" for "", null and undefined.
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-key-and-sha.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/collectors/context.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/timeline/collectors/context.ts", "tests/pin-timeline-key-and-sha.test.ts"]
  - id: pin-timeline-claim-builders
    title: Pin the actor claims the timeline builds for the operator, the managed worker and a provider id, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin the actor claims the timeline builds for the operator, the managed worker and a provider id, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-timeline-claim-builders
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "operatorActor, hostWorkerActor (src/timeline/identity.ts:242-248) and actorFromProvider (identity.ts:210-215) build the actor claims the timeline collectors attach to rows (collectors/events.ts:2, production.ts:32); no test file names them, so their tools and confidence are pinned only indirectly."
    acceptance_criteria:
      - "tests/pin-timeline-claim-builders.test.ts is a new test file that imports operatorActor, hostWorkerActor and actorFromProvider from ../src/timeline/identity.js (lines 210-215 and 242-248) and asserts operatorActor(\"typed it\") equals { actor: { tool: \"operator\", name: null, tier: null, role: null, account: null, confidence: \"medium\" }, provenance: \"typed it\" }, operatorActor(\"typed it\", \"pmark\").actor.account is \"pmark\", and hostWorkerActor(\"tick\") equals { actor: { tool: \"host-worker\", name: null, tier: null, role: null, account: null, confidence: \"high\" }, provenance: \"tick\" }."
      - The same test file asserts actorFromProvider("codex-cli")?.actor.tool is "codex", actorFromProvider("claude-code-cli")?.actor.tool is "claude-code", actorFromProvider("opencode-cli")?.provenance is "tool from provider opencode-cli", and actorFromProvider("gemini") and actorFromProvider(null) are null.
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-claim-builders.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/identity.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-timeline-key-and-sha]
    decisions: []
    references: ["src/timeline/identity.ts", "tests/pin-timeline-claim-builders.test.ts"]
  - id: pin-short-branch-same-path
    title: Pin how a worktree branch name is shortened and how two repository paths are compared, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin how a worktree branch name is shortened and how two repository paths are compared, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-short-branch-same-path
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "shortBranch (src/git/worktrees.ts:50-52) strips refs/heads/ from a branch and samePath (worktrees.ts:399-401) compares two repository paths (sessions/manualPreservation.ts:74); no test file names either, so the prefix, null and path-resolution rules are pinned only indirectly."
    acceptance_criteria:
      - tests/pin-short-branch-same-path.test.ts is a new test file that imports shortBranch and samePath from ../src/git/worktrees.js (lines 50-52 and 399-401) and asserts shortBranch returns "claude/x" for "refs/heads/claude/x", "main" for "main", "refs/remotes/origin/main" for "refs/remotes/origin/main" (only a leading refs/heads/ is stripped), and null for null.
      - The same test file asserts samePath returns true for "/a/b/../c" and "/a/c", and false for "/a/b" and "/a/c".
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-short-branch-same-path.test.ts, a new test file of at most 50 lines that imports only vitest and src/git/worktrees.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-timeline-key-and-sha]
    decisions: []
    references: ["src/git/worktrees.ts", "tests/pin-short-branch-same-path.test.ts"]
  - id: pin-not-found-errors
    title: Pin the code, message, exit code and details of the five most-used not-found errors, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin the code, message, exit code and details of the five most-used not-found errors, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-not-found-errors
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "workspaceNotFound, projectNotFound, milestoneNotFound, workItemNotFound and artifactNotFound (src/cli/errors.ts:78-102) are thrown by commands (commands/work.ts:193, milestone.ts:67); no test file names them, so each code, message, exit code and detail key is pinned only by CLI runs."
    acceptance_criteria:
      - "tests/pin-not-found-errors.test.ts is a new test file that imports workspaceNotFound, projectNotFound, milestoneNotFound, workItemNotFound and artifactNotFound from ../src/cli/errors.js (lines 78-80 and 88-102) and asserts each returned error's code, message, exitCode and details: workspaceNotFound(\"/w\") gives \"WORKSPACE_NOT_FOUND\", \"Workspace not found.\", 3 and { workspace: \"/w\" }; projectNotFound(\"p1\") gives \"PROJECT_NOT_FOUND\", \"Project not found.\", 3 and { projectId: \"p1\" }; milestoneNotFound(\"m1\") gives \"MILESTONE_NOT_FOUND\", \"Milestone not found.\", 3 and { milestoneId: \"m1\" }."
      - "The same test file asserts workItemNotFound(\"w1\") gives \"WORK_ITEM_NOT_FOUND\", \"Action not found.\", 3 and { workItemId: \"w1\" }, and artifactNotFound(\"a1\") gives \"ARTIFACT_NOT_FOUND\", \"Artifact not found.\", 3 and { artifactId: \"a1\" }."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-not-found-errors.test.ts, a new test file of at most 50 lines that imports only vitest and src/cli/errors.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-short-branch-same-path]
    decisions: []
    references: ["src/cli/errors.ts", "tests/pin-not-found-errors.test.ts"]
  - id: pin-ask-evidence-placeholder
    title: Pin which Agent Ask intents require a managed document transition and how an evidence placeholder is detected, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin which Agent Ask intents require a managed document transition and how an evidence placeholder is detected, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-ask-evidence-placeholder
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "requiresManagedDocumentTransition (src/ask/agentAsk.ts:336) tells Ask preview which intents change a managed document (ask/preview.ts:113) and evidenceHasPlaceholder (agentAsk.ts:424-426) stops a complete Ask carrying the REPLACE marker (autoSettleBeforeDispatch.ts:125); no test file names either."
    acceptance_criteria:
      - tests/pin-ask-evidence-placeholder.test.ts is a new test file that imports requiresManagedDocumentTransition and evidenceHasPlaceholder from ../src/ask/agentAsk.js (lines 336 and 424-426) and asserts requiresManagedDocumentTransition returns true for each of "outcome", "milestone", "plan", "decision", "action", "log", "project_update", "complete" and "split", and false for "proposal", "artifact" and "auto".
      - "The same test file asserts evidenceHasPlaceholder returns true for [{ note: \"ok\" }, { note: \"x <\" + \"REPLACE: fill>\" }] and false for [], for [{ note: null }] and for [{ note: \"REPLACE:\" }]."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-ask-evidence-placeholder.test.ts, a new test file of at most 50 lines that imports only vitest and src/ask/agentAsk.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-short-branch-same-path]
    decisions: []
    references: ["src/ask/agentAsk.ts", "tests/pin-ask-evidence-placeholder.test.ts"]
  - id: pin-design-record-guards
    title: Pin which paths and documents the design record loader refuses before reading, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin which paths and documents the design record loader refuses before reading, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-design-record-guards
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "lexicalRefusal (src/design/record.ts:109-116) refuses a NUL byte, absolute path or .. escape before the design loader reads (record.ts:123, 426) and isSelfReferential (record.ts:93-95) flags a self-referential document (record.ts:178); no test file names either, so both are pinned only indirectly."
    acceptance_criteria:
      - "tests/pin-design-record-guards.test.ts is a new test file that imports lexicalRefusal and isSelfReferential from ../src/design/record.js (lines 109-116 and 93-95) and asserts lexicalRefusal returns \"contains a NUL byte\" for \"a\\0b\" (written with the \\0 escape), \"is an absolute path\" for \"/etc/passwd\" and for \"C:\\\\x\" (a Windows drive path), and \"escapes its directory with ..\" for \"../x\" and for \"a/../../x\"."
      - "The same test file asserts lexicalRefusal returns null for \"a/b.md\", \"dir/../x\" and \".\", and that isSelfReferential returns true for an object whose property points back at itself and false for { x: shared, y: shared } (one object shared twice, not an ancestor) and for { a: { b: [1, 2] } }."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-record-guards.test.ts, a new test file of at most 50 lines that imports only vitest and src/design/record.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-ask-evidence-placeholder]
    decisions: []
    references: ["src/design/record.ts", "tests/pin-design-record-guards.test.ts"]
  - id: pin-duplicate-worker-remedy
    title: Pin the remedy text for two launchd agents serving one workspace, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin the remedy text for two launchd agents serving one workspace, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-duplicate-worker-remedy
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "duplicateWorkerRemedy (src/runtime/launchAgents.ts:131-143) writes the remedy the launch-agent audit shows when two launchd agents serve one workspace (launchAgents.ts:232); no test file names it, so its two wordings and the not-failover note are pinned only indirectly."
    acceptance_criteria:
      - "tests/pin-duplicate-worker-remedy.test.ts is a new test file that imports duplicateWorkerRemedy from ../src/runtime/launchAgents.js (lines 131-143) and asserts duplicateWorkerRemedy(\"com.arcadia.worker\", [\"com.x.a\", \"com.x.b\"]) returns exactly \"This is the Arcadia-installed worker, but com.x.a, com.x.b also serves the same workspace. Keep this one and remove com.x.a: launchctl bootout gui/$(id -u)/com.x.a, then delete its plist.\" followed by the note \" A cleanly-exited duplicate is not failover: launchd leaves it stopped, so reload it with launchctl kickstart -k gui/$(id -u)/<label> once the surviving worker is gone.\" (the same note ends every remedy), and that for com.arcadia.worker with [] it contains \"Keep this one and remove <other-label>: launchctl bootout gui/$(id -u)/<other-label>\"."
      - "The same test file asserts duplicateWorkerRemedy(\"com.other.thing\", [\"com.arcadia.worker\"]) returns exactly \"No Arcadia installer owns this label, and com.arcadia.worker already serves the same workspace. Remove this one: launchctl bootout gui/$(id -u)/com.other.thing, then delete its plist. Reinstalling would only add a third agent.\" followed by the same note."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-duplicate-worker-remedy.test.ts, a new test file of at most 50 lines that imports only vitest and src/runtime/launchAgents.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-ask-evidence-placeholder]
    decisions: []
    references: ["src/runtime/launchAgents.ts", "tests/pin-duplicate-worker-remedy.test.ts"]
  - id: pin-model-rule-describe
    title: Pin the one-line log text for a model-rule choice, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin the one-line log text for a model-rule choice, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-model-rule-describe
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "describeModelRuleChoice (src/sessions/modelRule.ts:222-227) writes the one log line the managed tick prints for each model choice (sessions/launch.ts:468); no test file names it, so its followed-rule wording, departed wording and default-effort fallback are pinned only through that log."
    acceptance_criteria:
      - tests/pin-model-rule-describe.test.ts is a new test file that imports describeModelRuleChoice from ../src/sessions/modelRule.js (lines 222-227) and asserts describeModelRuleChoice returns "Decision 0290 A chose m1 at medium (it is test work)." for a choice whose used model is m1, used effort medium, reason "it is test work" and departure null, and "Decision 0290 A chose m1 at default (r)." for used effort null, reason "r" and departure null.
      - "The same test file asserts it returns \"Decision 0290 A selected m-opus at high (it is source work) and departed: no enabled binding offers it\" for a choice that selected model m-opus at effort high, has reason \"it is source work\" and departure \"no enabled binding offers it\"."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-model-rule-describe.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/modelRule.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-duplicate-worker-remedy]
    decisions: []
    references: ["src/sessions/modelRule.ts", "tests/pin-model-rule-describe.test.ts"]
  - id: pin-codex-validation-required-message
    title: Pin the refusal text for a Codex build packet whose Project declares no validation command, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin the refusal text for a Codex build packet whose Project declares no validation command, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-codex-validation-required-message
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "codexValidationCommandsRequiredMessage (src/projects/setup.ts:15-20) is the refusal text of build-packet preparation (codex/packets.ts:104) and launch preview; no test file names it, so its wording and the project id in its remedy command are pinned only through those refusals."
    acceptance_criteria:
      - "tests/pin-codex-validation-required-message.test.ts is a new test file that imports codexValidationCommandsRequiredMessage from ../src/projects/setup.js (lines 15-20) and asserts codexValidationCommandsRequiredMessage(\"arcadia\") returns exactly \"Codex cannot prepare a build packet for this project until it declares at least one validation command. Run: arcadia project metadata arcadia --validation-command <command>\"."
      - "The same test file asserts the message for \"proj_42\" ends with \"Run: arcadia project metadata proj_42 --validation-command <command>\" and contains \"proj_42\" exactly once."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-codex-validation-required-message.test.ts, a new test file of at most 50 lines that imports only vitest and src/projects/setup.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-duplicate-worker-remedy]
    decisions: []
    references: ["src/projects/setup.ts", "tests/pin-codex-validation-required-message.test.ts"]
  - id: pin-experiment-guard-operations
    title: Pin which host operations the experiment-workspace guard names as guarded, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin which host operations the experiment-workspace guard names as guarded, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-experiment-guard-operations
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "isGuardedOperation (src/workspace/experimentGuard.ts:605-607) tells the experiment-workspace command whether an operation is refused there (commands/workspaceExperiment.ts:149); no test file names it, so which host operations count as guarded is pinned only through that command."
    acceptance_criteria:
      - tests/pin-experiment-guard-operations.test.ts is a new test file that imports isGuardedOperation from ../src/workspace/experimentGuard.js (lines 605-607) and asserts isGuardedOperation returns true for "services.restart", "services.stop" and "discord-bot.start".
      - The same test file asserts isGuardedOperation returns false for "services.status", "not-an-operation" and "".
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-experiment-guard-operations.test.ts, a new test file of at most 50 lines that imports only vitest and src/workspace/experimentGuard.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-codex-validation-required-message]
    decisions: []
    references: ["src/workspace/experimentGuard.ts", "tests/pin-experiment-guard-operations.test.ts"]
  - id: pin-digest-report-empty
    title: Pin when a digest report counts as empty and how an unavailable Needs-you section is built, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin when a digest report counts as empty and how an unavailable Needs-you section is built, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-digest-report-empty
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2
    why: "reportIsEmpty (src/digests/report.ts:375-377) decides whether the digest composer skips the model (digests/composer.ts:359) and needsYouUnavailable (report.ts:268-270) builds the empty Needs-you section; no test file names either, so both rules are pinned only indirectly."
    acceptance_criteria:
      - "tests/pin-digest-report-empty.test.ts is a new test file that imports reportIsEmpty and needsYouUnavailable from ../src/digests/report.js (lines 375-377 and 268-270) and asserts reportIsEmpty returns true for a report with totals.events 0, needsYou.items [] and risks [], and false when exactly one of them differs: totals.events 1, needsYou.items [1], or risks [{ text: \"r\" }] (the report objects are cast, since only those three fields are read)."
      - "The same test file asserts needsYouUnavailable(\"  disk \\n  full \") equals { items: [], unavailable: \"disk full\", listLink: null } and needsYouUnavailable(\"   \").unavailable is \"unknown error\"."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-digest-report-empty.test.ts, a new test file of at most 50 lines that imports only vitest and src/digests/report.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: [pin-codex-validation-required-message]
    decisions: []
    references: ["src/digests/report.ts", "tests/pin-digest-report-empty.test.ts"]
questions: []
decisions: []
current_action: pin-timeline-instant-window
recommended_model: heavy
recommended_reasoning_effort: high
---

# Track 8 standby test pins 20261129

Created as an inactive draft from accepted Agent Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2; creation changed no pointer. Current activation is recorded in frontmatter.
