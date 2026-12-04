---
arcadia: v1
type: plan
slug: track-11-standby-test-pins-20261129
project: arcadia
status: draft
milestone: Track 11 standby test pins 20261129
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-11-29
actions:
  - id: pin-operator-alerts
    title: Pin the pending-operator-items block that next and go append to their output, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin the pending-operator-items block that next and go append to their output, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-operator-alerts
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-11-standby-test-pins-20261129
    why: "renderOperatorAlerts (src/docs/operatorGate.ts:196-208) prints the pending-operator-items block that next and go append (commands/next.ts:337, 427); no test file names it, so its heading, consequence suffix, default cap of five and remainder line are pinned only through those commands."
    acceptance_criteria:
      - "tests/pin-operator-alerts.test.ts is a new test file that imports renderOperatorAlerts from ../src/docs/operatorGate.js (lines 196-208) and asserts renderOperatorAlerts returns [] for [] and [\"Pending operator items (not blocking):\", \"  - T1 \\u2014 C1\", \"  - T2\"] for two items titled T1 with consequence C1 and T2 with consequence null (the em dash is written as a \\u2014 escape; the items are cast, since only title and consequence are read)."
      - The same test file asserts renderOperatorAlerts called with cap 2 on items T1, T2, T1 ends with "  ...and 1 more.", and called with the default cap on seven items (T1 with C1 and T2 alternating, T1 first and last) ends with ["  - T1 \u2014 C1", "  ...and 2 more."].
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-operator-alerts.test.ts, a new test file of at most 50 lines that imports only vitest and src/docs/operatorGate.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/docs/operatorGate.ts", "tests/pin-operator-alerts.test.ts"]
  - id: pin-review-repair-parse
    title: Pin how stored review-repair findings and checks are parsed and rendered into the repair brief, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin how stored review-repair findings and checks are parsed and rendered into the repair brief, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-review-repair-parse
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-11-standby-test-pins-20261129
    why: "parseRepairFindings, parseRepairChecks and renderRepairFindings (src/sessions/reviewRepair.ts:206-241) read stored findings into the repair brief (reviewRepair.ts:281, production/reviewRepair.ts:424); no test file names them, so the bad-JSON fallback and numbered line are pinned by whole briefs."
    acceptance_criteria:
      - "tests/pin-review-repair-parse.test.ts is a new test file that imports parseRepairFindings, parseRepairChecks and renderRepairFindings from ../src/sessions/reviewRepair.js (lines 206-241) and asserts parseRepairChecks({ failed_checks_json: '[{\"name\":\"ci\",\"status\":\"failed\",\"evidence\":\"e\"}]' }) returns [{ name: \"ci\", status: \"failed\", evidence: \"e\" }], parseRepairFindings returns [] for { findings_json: \"not json\" } and for { findings_json: '{\"a\":1}' }, and parseRepairChecks returns [] for { failed_checks_json: \"nope\" }."
      - "The same test file asserts renderRepairFindings for one finding { severity: \"high\", title: \"Bad  thing\", evidence: \"ev\\n  1\", recommendation: \"fix\" } and one check { name: \"lint\", status: \"failed\", evidence: \"boom\" } returns [\"  1. [high] Bad thing \\u2014 evidence: ev 1 \\u2014 recommendation: fix\", \"Failed or unestablished review checks:\", \"  - lint: failed \\u2014 boom\"]; for no findings and no checks it returns [\"  (the reviewer recorded no finding; see the failed checks and the report)\"], and with role \"required-checks\" [\"  (the failed CI logs name no failing test; see the failed checks)\"]."
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-review-repair-parse.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/reviewRepair.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/sessions/reviewRepair.ts", "tests/pin-review-repair-parse.test.ts"]
questions: []
decisions: []
---

# Track 11 standby test pins 20261129

Created as an inactive draft from accepted Agent Ask rowan-g14-plan-track-11-standby-test-pins-20261129; creation changed no pointer. Current activation is recorded in frontmatter.
