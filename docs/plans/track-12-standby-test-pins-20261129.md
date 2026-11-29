---
arcadia: v1
type: plan
slug: track-12-standby-test-pins-20261129
project: arcadia
status: draft
milestone: Track 12 standby test pins 20261129
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-11-29
actions:
  - id: pin-operator-source
    title: Pin which ingress sources the Ask report counts as the operator's own input, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin which ingress sources the Ask report counts as the operator's own input, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-operator-source
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-12-standby-test-pins-20261129
    why: "isOperatorSource (src/ask/report.ts:161-164) separates operator input from agent-written and reply-provenance sources in the Ask report (report.ts:265, 341); no test file names it, so which ingress sources count as the operator's is pinned only through whole reports."
    acceptance_criteria:
      - "tests/pin-operator-source.test.ts is a new test file that imports isOperatorSource from ../src/ask/report.js (lines 161-164) and asserts isOperatorSource returns true for \"discord.message\", \"discord.request\", \"ingress:mail\", \"cli.ask\" and \"ask\"."
      - The same test file asserts isOperatorSource returns false for "agent.ask", "codex.envelope", "operator.reply.review", "operator.reply.decision" and "operator.reply.work-question".
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-operator-source.test.ts, a new test file of at most 50 lines that imports only vitest and src/ask/report.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/ask/report.ts", "tests/pin-operator-source.test.ts"]
  - id: pin-takeover-recovery
    title: Pin the arcadia go preview and apply commands a peer-watch takeover relies on, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin the arcadia go preview and apply commands a peer-watch takeover relies on, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-takeover-recovery
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-12-standby-test-pins-20261129
    why: "takeoverRecovery (src/agentWatch/classify.ts:204-206) writes the preview and apply commands a peer-watch takeover relies on (classify.ts:627, 675); no test file names it, so their exact arcadia go wording per agent is pinned only inside larger classification results."
    acceptance_criteria:
      - "tests/pin-takeover-recovery.test.ts is a new test file that imports takeoverRecovery from ../src/agentWatch/classify.js (lines 204-206) and asserts takeoverRecovery(\"claude\") equals { preview: \"arcadia go --agent claude\", apply: \"arcadia go --agent claude --apply\" } and takeoverRecovery(\"codex\") equals { preview: \"arcadia go --agent codex\", apply: \"arcadia go --agent codex --apply\" }."
      - The same test file asserts takeoverRecovery("opencode").preview is "arcadia go --agent opencode" and its apply is that preview followed by " --apply".
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-takeover-recovery.test.ts, a new test file of at most 50 lines that imports only vitest and src/agentWatch/classify.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/agentWatch/classify.ts", "tests/pin-takeover-recovery.test.ts"]
questions: []
decisions: []
---

# Track 12 standby test pins 20261129

Created as an inactive draft from accepted Agent Ask rowan-g14-plan-track-12-standby-test-pins-20261129; creation changed no pointer. Current activation is recorded in frontmatter.
