---
arcadia: v1
type: decision
id: "0316"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-03-afc1ba8b
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-03 afc1ba8b
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic 40cd430c777a5122a21c3b107c969512c0de9e545c0fbd93c4e508c986ce68a9
options:
  - label: Authorize one worker Claude usage diagnostic 40cd430c777a5122a21c3b107c969512c0de9e545c0fbd93c4e508c986ce68a9
    consequence: "Authorizes only the worker grant with SHA-256 40cd430c777a5122a21c3b107c969512c0de9e545c0fbd93c4e508c986ce68a9: nonce afc1ba8b-951f-499a-90cb-da68b7035e33, expiring 2026-12-03T22:10:59.661Z, policy revision 219 epoch 114, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-8-standby-test-pins-20261129
updated: 2026-12-03
answer: Authorize one worker Claude usage diagnostic 40cd430c777a5122a21c3b107c969512c0de9e545c0fbd93c4e508c986ce68a9
decided: 2026-12-03
---

# Decision 0316: Authorize one START card worker Claude usage diagnostic 2026-12-03 afc1ba8b

## Options

- **Authorize one worker Claude usage diagnostic 40cd430c777a5122a21c3b107c969512c0de9e545c0fbd93c4e508c986ce68a9** (recommended): Authorizes only the worker grant with SHA-256 40cd430c777a5122a21c3b107c969512c0de9e545c0fbd93c4e508c986ce68a9: nonce afc1ba8b-951f-499a-90cb-da68b7035e33, expiring 2026-12-03T22:10:59.661Z, policy revision 219 epoch 114, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-8-standby-pins-20261203c run 20261203T220025Z-42323: the card's one Haiku renewal of 2026-12-03 succeeded, so the bound worker (release 558300862aa74320361ba44c608e80756101efdb, handler 502c3f569e490f9d7a6a584ff0016ef7eba294ea9627f6e9732a2aa385dc2912) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-03-afc1ba8b.
