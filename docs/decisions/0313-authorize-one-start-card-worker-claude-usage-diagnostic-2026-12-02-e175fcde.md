---
arcadia: v1
type: decision
id: "0313"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-02-e175fcde
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-02 e175fcde
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic b8ba988e8e2c0c65c777534dba836cf01b70f3ae4ca20d798f0296efb37d6b01
options:
  - label: Authorize one worker Claude usage diagnostic b8ba988e8e2c0c65c777534dba836cf01b70f3ae4ca20d798f0296efb37d6b01
    consequence: "Authorizes only the worker grant with SHA-256 b8ba988e8e2c0c65c777534dba836cf01b70f3ae4ca20d798f0296efb37d6b01: nonce e175fcde-b720-44f8-abd1-050b10fdcce9, expiring 2026-12-02T16:22:10.850Z, policy revision 215 epoch 112, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-8-standby-test-pins-20261129
updated: 2026-12-02
answer: Authorize one worker Claude usage diagnostic b8ba988e8e2c0c65c777534dba836cf01b70f3ae4ca20d798f0296efb37d6b01
decided: 2026-12-02
---

# Decision 0313: Authorize one START card worker Claude usage diagnostic 2026-12-02 e175fcde

## Options

- **Authorize one worker Claude usage diagnostic b8ba988e8e2c0c65c777534dba836cf01b70f3ae4ca20d798f0296efb37d6b01** (recommended): Authorizes only the worker grant with SHA-256 b8ba988e8e2c0c65c777534dba836cf01b70f3ae4ca20d798f0296efb37d6b01: nonce e175fcde-b720-44f8-abd1-050b10fdcce9, expiring 2026-12-02T16:22:10.850Z, policy revision 215 epoch 112, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-8-standby-pins-20261201b run 20261202T161201Z-66498: the card's one Haiku renewal of 2026-12-02 succeeded, so the bound worker (release 67edfb8cc48760edf3c1a6aca670146103cda419, handler 502c3f569e490f9d7a6a584ff0016ef7eba294ea9627f6e9732a2aa385dc2912) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-02-e175fcde.
