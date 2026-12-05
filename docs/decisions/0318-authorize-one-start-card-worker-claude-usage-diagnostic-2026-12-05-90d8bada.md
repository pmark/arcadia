---
arcadia: v1
type: decision
id: "0318"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-05-90d8bada
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-05 90d8bada
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic 41fcbdac9f6bdee110d3c42a10970f81d54cb9f98288a4a6817b5049b619f899
options:
  - label: Authorize one worker Claude usage diagnostic 41fcbdac9f6bdee110d3c42a10970f81d54cb9f98288a4a6817b5049b619f899
    consequence: "Authorizes only the worker grant with SHA-256 41fcbdac9f6bdee110d3c42a10970f81d54cb9f98288a4a6817b5049b619f899: nonce 90d8bada-c1d3-4ee4-b237-768d75eafce8, expiring 2026-12-05T17:57:27.311Z, policy revision 223 epoch 116, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-8-standby-test-pins-20261129
updated: 2026-12-05
answer: Authorize one worker Claude usage diagnostic 41fcbdac9f6bdee110d3c42a10970f81d54cb9f98288a4a6817b5049b619f899
decided: 2026-12-05
---

# Decision 0318: Authorize one START card worker Claude usage diagnostic 2026-12-05 90d8bada

## Options

- **Authorize one worker Claude usage diagnostic 41fcbdac9f6bdee110d3c42a10970f81d54cb9f98288a4a6817b5049b619f899** (recommended): Authorizes only the worker grant with SHA-256 41fcbdac9f6bdee110d3c42a10970f81d54cb9f98288a4a6817b5049b619f899: nonce 90d8bada-c1d3-4ee4-b237-768d75eafce8, expiring 2026-12-05T17:57:27.311Z, policy revision 223 epoch 116, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-8-standby-pins-20261204a run 20261205T174921Z-88681: the card's one Haiku renewal of 2026-12-05 succeeded, so the bound worker (release c094d0704cf21c59f8ac7ad89810dc1b03e76c4a, handler 502c3f569e490f9d7a6a584ff0016ef7eba294ea9627f6e9732a2aa385dc2912) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-05-90d8bada.
