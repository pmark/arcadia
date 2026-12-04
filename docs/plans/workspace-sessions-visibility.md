---
arcadia: v1
type: plan
slug: workspace-sessions-visibility
project: arcadia
status: draft
milestone: Workspace Sessions visibility
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-12-04
actions:
  - id: implement-workspace-session-inventory
    title: Implement the read-only Workspace Session inventory (implementer, standard tier, M, freeze admission before merge).
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Implement the read-only Workspace Session inventory (implementer, standard tier, M, freeze admission before merge).
    expected_artifact: Evidence satisfying Agent Ask implement-workspace-session-inventory
    clarification: clarified
    confidence: high
    source: Agent Ask workspace-sessions-visibility-20261204
    why: "Workspace needs durable Session identities and separate liveness evidence before it can link to exact work."
    acceptance_criteria:
      - REQ-001. A deterministic fixture containing a managed builder recorded in Arcadia and observed in the runtime, a managed headless builder, registered Rowan and Signal generations, and an unrelated standalone native Session returns one row per in-scope Session. It includes the headless builder and excludes the standalone Session. Rows carry durable identity, observed status, observation time, and role and Project or Action when recorded.
      - REQ-002. A source failure fixture preserves the last verified status and time when known and reports the current observation as Unknown while any healthy source still returns rows. A reused tmux name or a successor generation cannot resolve a prior durable ID to the replacement runtime. Verify both cases in focused inventory tests.
      - Verify in a disposable workspace that querying inventory performs zero writes to Session records, coordinator custody, and the execution queue.
    depends_on: []
    decisions: []
    references: ["PROJECT.md", "docs/strategy/current.md", "docs/decisions/0254-record-the-operator-s-answer-on-where-signal-sits-relative-to-rowan-s-team.md", "https://github.com/pmark/arcadia/issues/3316", "https://github.com/pmark/arcadia/pull/3318", "src/dashboard/sessionObservation.ts", "src/dashboard/snapshot.ts", "src/sessions/index.ts", "src/coordinator/generations.ts"]
  - id: implement-workspace-session-crew-view
    title: Implement the Workspace Sessions view and Crew membership display (implementer, standard tier, M, freeze admission before merge).
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Implement the Workspace Sessions view and Crew membership display (implementer, standard tier, M, freeze admission before merge).
    expected_artifact: Evidence satisfying Agent Ask implement-workspace-session-crew-view
    clarification: clarified
    confidence: high
    source: Agent Ask workspace-sessions-visibility-20261204
    why: "The operator needs a stable view of the workstream and the current source of custody, even when two coordinator processes overlap."
    acceptance_criteria:
      - REQ-003. A phone-sized browser fixture shows Sessions from native Workspace navigation, with role, work, last verified state and an exact detail link on each row. Explicitly related Sessions appear in a stable Crew group. Standalone or unverified-membership Sessions remain visible without an inferred membership. A fixture with two groups in one Project keeps them distinct.
      - REQ-004. While both Rowan generations are observable, the current Lead follows accepted custody. Reload immediately before and after acceptance and verify that the Crew and builder stay in place, the predecessor remains distinguishable, and Signal is shown as the independent supervisor and operator contact. The selected Session URL still resolves its original record after reload, including when another attempt on the Action has started.
      - Verify that the existing Workspace Action-to-Session and Mission Control Session detail links still resolve managed records. Update START_HERE.md with the shipped Workspace path and its coverage.
    depends_on: [implement-workspace-session-inventory]
    decisions: []
    references: ["PROJECT.md", "docs/strategy/current.md", "docs/decisions/0254-record-the-operator-s-answer-on-where-signal-sits-relative-to-rowan-s-team.md", "https://github.com/pmark/arcadia/issues/3316", "https://github.com/pmark/arcadia/pull/3318", "apps/dashboard/app/workspace/layout.tsx", "apps/dashboard/components/workspace/workspace-action-session.tsx", "apps/dashboard/components/session-detail.tsx", "apps/dashboard/lib/session-link.ts", "src/coordinator/generations.ts"]
  - id: implement-workspace-session-attention-links
    title: Implement exact attention links and prove the phone walkthrough (implementer, standard tier, M, freeze admission before merge).
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Implement exact attention links and prove the phone walkthrough (implementer, standard tier, M, freeze admission before merge).
    expected_artifact: Evidence satisfying Agent Ask implement-workspace-session-attention-links
    clarification: clarified
    confidence: high
    source: Agent Ask workspace-sessions-visibility-20261204
    why: "The Sessions page should tell the operator what needs a response and take them straight to it."
    acceptance_criteria:
      - REQ-005. With a confirmed request for input tied to an exact Session or Decision, a stalled Session without a confirmed request, and a source with unavailable attention data, a focused UI test shows the confirmed request above routine activity. The confirmed request opens the exact Session or Decision; the stalled and unknown conditions remain distinguishable from a confirmed request.
      - REQ-006. Record a passing phone-sized walkthrough against disposable or recorded data with a Rowan handoff, one builder, Signal, an existing PR link, and a pending Decision. Capture the Crew before and after custody acceptance and verify that the PR, pending Decision, and selected Session remain reachable after reload, with no fallback to a successor or a different attempt.
      - Verify that the inventory and view expose no terminal input, session creation, or messaging action. Report independent review and required checks on the candidate head. Live host access and publication require their existing approvals.
    depends_on: [implement-workspace-session-crew-view]
    decisions: []
    references: ["PROJECT.md", "docs/strategy/current.md", "docs/decisions/0254-record-the-operator-s-answer-on-where-signal-sits-relative-to-rowan-s-team.md", "https://github.com/pmark/arcadia/issues/3316", "https://github.com/pmark/arcadia/pull/3318", "apps/dashboard/lib/workspace-feed.ts", "src/timeline/schema.ts", "src/production/sessionSignals.ts", "apps/dashboard/components/session-detail.tsx", "START_HERE.md"]
questions: []
decisions: []
---

# Workspace Sessions visibility

Created as an inactive draft from accepted Agent Ask workspace-sessions-visibility-20261204; creation changed no pointer. Current activation is recorded in frontmatter.
