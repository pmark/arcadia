---
arcadia: v1
type: decision
id: "0314"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-02-fc480863
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-02 fc480863
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic 3f01c000405af3973fe32cccaeebf0d6db9fb6369042cfc252b52e5d337f8d64
options:
  - label: Authorize one worker Claude usage diagnostic 3f01c000405af3973fe32cccaeebf0d6db9fb6369042cfc252b52e5d337f8d64
    consequence: "Authorizes only the worker grant with SHA-256 3f01c000405af3973fe32cccaeebf0d6db9fb6369042cfc252b52e5d337f8d64: nonce fc480863-15af-4b5b-aa53-898670455771, expiring 2026-12-03T06:28:55.930Z, policy revision 217 epoch 113, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-8-standby-test-pins-20261129
updated: 2026-12-02
answer: Authorize one worker Claude usage diagnostic 3f01c000405af3973fe32cccaeebf0d6db9fb6369042cfc252b52e5d337f8d64
decided: 2026-12-02
---

# Decision 0314: Authorize one START card worker Claude usage diagnostic 2026-12-02 fc480863

## Options

- **Authorize one worker Claude usage diagnostic 3f01c000405af3973fe32cccaeebf0d6db9fb6369042cfc252b52e5d337f8d64** (recommended): Authorizes only the worker grant with SHA-256 3f01c000405af3973fe32cccaeebf0d6db9fb6369042cfc252b52e5d337f8d64: nonce fc480863-15af-4b5b-aa53-898670455771, expiring 2026-12-03T06:28:55.930Z, policy revision 217 epoch 113, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-8-standby-pins-20261202a run 20261203T061751Z-33799: the card's one Haiku renewal of 2026-12-02 succeeded, so the bound worker (release 464f0efb9b5a5dc36926bb5c684d25c43035e977, handler 502c3f569e490f9d7a6a584ff0016ef7eba294ea9627f6e9732a2aa385dc2912) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-02-fc480863.
