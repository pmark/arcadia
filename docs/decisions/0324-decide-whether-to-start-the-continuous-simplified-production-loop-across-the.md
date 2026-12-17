---
arcadia: v1
type: decision
id: "0324"
slug: decide-whether-to-start-the-continuous-simplified-production-loop-across-the
project: arcadia
status: approved
question: Decide whether to start the continuous simplified production loop across the shared portfolio.
gap_type: missing-decision
gate_question: approval_boundary
recommendation: Start the shared loop
options:
  - label: Start the shared loop
    consequence: Run the timer continuously for all registered projects, using configured coding agents and existing authentication, spend guards, and notification settings. Ready approved steps may start without another press.
    recommended: true
  - label: Keep the loop stopped
    consequence: No automatic launches occur. Plans remain queued and can be handled manually under existing permissions.
    recommended: false
confidence: high
plan: track-10-standby-test-pins-20261129
updated: 2026-12-16
answer: Start the shared loop
decided: 2026-12-16
---

# Decision 0324: Decide whether to start the continuous simplified production loop across the shared portfolio.

## Options

- **Start the shared loop** (recommended): Run the timer continuously for all registered projects, using configured coding agents and existing authentication, spend guards, and notification settings. Ready approved steps may start without another press.
- **Keep the loop stopped**: No automatic launches occur. Plans remain queued and can be handled manually under existing permissions.

## Rationale

Autopilot is enabled in saved configuration, but no loop timer was found. Starting it can launch ready agent steps across registered projects, check existing authentication, open pull requests, and send configured notifications. Existing spend and safety guards must remain in force. No paid fallback, merge exception, deployment, or guard bypass is requested.

Proposed by Agent Ask decide-run-simplified-loop-20261217.
