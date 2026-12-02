---
arcadia: v1
type: decision
id: "0312"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-01-3008e164
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-01 3008e164
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic 283cd2f8fe34792acd2873adfa0ac6bf5842f06f86d8e755fe0b725ba2acc404
options:
  - label: Authorize one worker Claude usage diagnostic 283cd2f8fe34792acd2873adfa0ac6bf5842f06f86d8e755fe0b725ba2acc404
    consequence: "Authorizes only the worker grant with SHA-256 283cd2f8fe34792acd2873adfa0ac6bf5842f06f86d8e755fe0b725ba2acc404: nonce 3008e164-6bd9-42e5-bb47-f1d72613b347, expiring 2026-12-02T03:35:12.990Z, policy revision 213 epoch 111, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: milestone-9-display-fixes-20261128
updated: 2026-12-01
answer: Authorize one worker Claude usage diagnostic 283cd2f8fe34792acd2873adfa0ac6bf5842f06f86d8e755fe0b725ba2acc404
decided: 2026-12-01
---

# Decision 0312: Authorize one START card worker Claude usage diagnostic 2026-12-01 3008e164

## Options

- **Authorize one worker Claude usage diagnostic 283cd2f8fe34792acd2873adfa0ac6bf5842f06f86d8e755fe0b725ba2acc404** (recommended): Authorizes only the worker grant with SHA-256 283cd2f8fe34792acd2873adfa0ac6bf5842f06f86d8e755fe0b725ba2acc404: nonce 3008e164-6bd9-42e5-bb47-f1d72613b347, expiring 2026-12-02T03:35:12.990Z, policy revision 213 epoch 111, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-8-standby-pins-20261201a run 20261202T032730Z-4967: the card's one Haiku renewal of 2026-12-01 succeeded, so the bound worker (release ea7f488a9b78f68b986e03225ed370c3a06bd1b3, handler 502c3f569e490f9d7a6a584ff0016ef7eba294ea9627f6e9732a2aa385dc2912) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-01-3008e164.
