---
arcadia: v1
type: plan
slug: track-9-standby-test-pins-20261129
project: arcadia
status: active
milestone: Track 9 standby test pins 20261129
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-12-07
actions:
  - id: pin-sanitize-output
    title: Pin how Session output is stripped of terminal escapes and control characters, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin how Session output is stripped of terminal escapes and control characters, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-sanitize-output
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-9-standby-test-pins-20261129
    why: "sanitizeOutput (src/sessions/validationEvidence.ts:312-320) strips terminal escapes and control characters from Session output before it becomes completion evidence (sessions/completionValidationEvidence.ts:30); no test file names it, so each stripping rule is pinned only indirectly."
    acceptance_criteria:
      - tests/pin-sanitize-output.test.ts is a new test file that imports sanitizeOutput from ../src/sessions/validationEvidence.js (lines 312-320) and asserts sanitizeOutput returns "aredb" for "a\u001b[31mred\u001b[0mb" and "after" for "\u001b]0;title\u0007after", with the escape characters written as \u escapes in the test source, never as raw characters.
      - The same test file asserts sanitizeOutput returns "x\ny\nz" for "x\r\ny\rz", leaves "t\tn\nq" unchanged, and returns "a?b?c" for "a\u0007b\u0000c" and for "a\u200bb\u202ec" (written as \u escapes).
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-sanitize-output.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/validationEvidence.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/sessions/validationEvidence.ts", "tests/pin-sanitize-output.test.ts"]
  - id: pin-plausible-agents
    title: Pin which coding agents a model id could belong to, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin which coding agents a model id could belong to, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-plausible-agents
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-9-standby-test-pins-20261129
    why: "plausibleAgents (src/codingAgents/modelTiers.ts:89-91) names which coding agents a model id could belong to when a plan's recommended model is read (modelTiers.ts:180); no test file names it, so the three id shapes and the trim are pinned only through that read."
    acceptance_criteria:
      - tests/pin-plausible-agents.test.ts is a new test file that imports plausibleAgents from ../src/codingAgents/modelTiers.js (lines 89-91) and asserts plausibleAgents returns ["codex"] for "gpt-5" and for "  gpt-5.1 " (surrounding spaces are trimmed), ["claude"] for "claude-opus-4-7" and ["opencode"] for "vendor/model-1".
      - The same test file asserts plausibleAgents returns [] for "nonsense" and for "".
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-plausible-agents.test.ts, a new test file of at most 50 lines that imports only vitest and src/codingAgents/modelTiers.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/codingAgents/modelTiers.ts", "tests/pin-plausible-agents.test.ts"]
questions: []
decisions: []
current_action: pin-sanitize-output
recommended_model: heavy
recommended_reasoning_effort: high
---

# Track 9 standby test pins 20261129

Created as an inactive draft from accepted Agent Ask rowan-g14-plan-track-9-standby-test-pins-20261129; creation changed no pointer. Current activation is recorded in frontmatter.
