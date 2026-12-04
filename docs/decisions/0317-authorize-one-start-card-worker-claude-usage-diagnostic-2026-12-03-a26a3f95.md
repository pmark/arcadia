---
arcadia: v1
type: decision
id: "0317"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-03-a26a3f95
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-03 a26a3f95
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic 239750bb31f82f569a8534da1a871b929ae8f5954031e8d60f11ea2198b0c44a
options:
  - label: Authorize one worker Claude usage diagnostic 239750bb31f82f569a8534da1a871b929ae8f5954031e8d60f11ea2198b0c44a
    consequence: "Authorizes only the worker grant with SHA-256 239750bb31f82f569a8534da1a871b929ae8f5954031e8d60f11ea2198b0c44a: nonce a26a3f95-b467-4c6e-8988-5f6426e02da5, expiring 2026-12-04T02:24:17.458Z, policy revision 221 epoch 115, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-8-standby-test-pins-20261129
updated: 2026-12-03
answer: Authorize one worker Claude usage diagnostic 239750bb31f82f569a8534da1a871b929ae8f5954031e8d60f11ea2198b0c44a
decided: 2026-12-03
---

# Decision 0317: Authorize one START card worker Claude usage diagnostic 2026-12-03 a26a3f95

## Options

- **Authorize one worker Claude usage diagnostic 239750bb31f82f569a8534da1a871b929ae8f5954031e8d60f11ea2198b0c44a** (recommended): Authorizes only the worker grant with SHA-256 239750bb31f82f569a8534da1a871b929ae8f5954031e8d60f11ea2198b0c44a: nonce a26a3f95-b467-4c6e-8988-5f6426e02da5, expiring 2026-12-04T02:24:17.458Z, policy revision 221 epoch 115, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-8-standby-pins-20261203d run 20261204T021340Z-82526: the card's one Haiku renewal of 2026-12-03 succeeded, so the bound worker (release 5d4cf482129969271f7f36c296c82ac7d889d801, handler 502c3f569e490f9d7a6a584ff0016ef7eba294ea9627f6e9732a2aa385dc2912) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-03-a26a3f95.
