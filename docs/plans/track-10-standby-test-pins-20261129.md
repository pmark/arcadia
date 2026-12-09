---
arcadia: v1
type: plan
slug: track-10-standby-test-pins-20261129
project: arcadia
status: active
milestone: Track 10 standby test pins 20261129
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-12-09
actions:
  - id: pin-opencode-go-model-id
    title: Pin which OpenCode model ids are accepted as the unpaid opencode-go route, with a new test file.
    status: done
    responsibility: agent
    execution: build
    effort: session
    next_action: Completed via Agent Ask auto-settle-arcadia-pin-opencode-go-model-id-4c9cd445062d; no further action.
    expected_artifact: Evidence satisfying Agent Ask pin-opencode-go-model-id
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-10-standby-test-pins-20261129
    why: "isOpenCodeGoModelId (src/codingAgents/providerAdapters.ts:539-543) keeps an OpenCode binding on the opencode-go route and off paid ones (providerAdapters.ts:555); no test file names it, so its exact prefix, whitespace and path-traversal refusals are pinned only through binding validation."
    acceptance_criteria:
      - tests/pin-opencode-go-model-id.test.ts is a new test file that imports isOpenCodeGoModelId from ../src/codingAgents/providerAdapters.js (lines 539-543) and asserts isOpenCodeGoModelId returns true for "opencode-go/glm-5" and "opencode-go/a/b", and false for "opencode/glm-5", "huggingface/x", "OpenCode-Go/x", "opencode-go" and "glm-5".
      - The same test file asserts isOpenCodeGoModelId returns false for "opencode-go/" (nothing after the prefix), "opencode-go/a b" (whitespace), "opencode-go/../x" and "opencode-go/a/../b" (path traversal).
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-opencode-go-model-id.test.ts, a new test file of at most 50 lines that imports only vitest and src/codingAgents/providerAdapters.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/codingAgents/providerAdapters.ts", "tests/pin-opencode-go-model-id.test.ts"]
  - id: pin-bootstrap-plan-slug
    title: Pin how a new Project's bootstrap Plan slug is built from the Project slug, with a new test file.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Pin how a new Project's bootstrap Plan slug is built from the Project slug, with a new test file.
    expected_artifact: Evidence satisfying Agent Ask pin-bootstrap-plan-slug
    clarification: clarified
    confidence: high
    source: Agent Ask rowan-g14-plan-track-10-standby-test-pins-20261129
    why: "bootstrapPlanSlug (src/projects/controlDocuments.ts:122-124) names the first Plan every new Project gets (controlDocuments.ts:64); no test file names it, so that the slug is the Project slug plus -bootstrap, with no normalizing, is pinned only through project setup."
    acceptance_criteria:
      - tests/pin-bootstrap-plan-slug.test.ts is a new test file that imports bootstrapPlanSlug from ../src/projects/controlDocuments.js (lines 122-124) and asserts bootstrapPlanSlug returns "arcadia-bootstrap" for "arcadia" and "my-project-bootstrap" for "my-project".
      - The same test file asserts bootstrapPlanSlug returns "-bootstrap" for "" and "Mixed Case-bootstrap" for "Mixed Case" (the slug is not normalized).
      - No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/.
      - Apart from the settlement records Arcadia writes, the change touches only tests/pin-bootstrap-plan-slug.test.ts, a new test file of at most 50 lines that imports only vitest and src/projects/controlDocuments.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.
    depends_on: []
    decisions: []
    references: ["src/projects/controlDocuments.ts", "tests/pin-bootstrap-plan-slug.test.ts"]
questions: []
decisions: []
current_action: pin-bootstrap-plan-slug
recommended_model: heavy
recommended_reasoning_effort: high
---

# Track 10 standby test pins 20261129

Created as an inactive draft from accepted Agent Ask rowan-g14-plan-track-10-standby-test-pins-20261129; creation changed no pointer. Current activation is recorded in frontmatter.
