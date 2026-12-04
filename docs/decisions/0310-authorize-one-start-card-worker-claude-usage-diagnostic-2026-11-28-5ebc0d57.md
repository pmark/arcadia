---
arcadia: v1
type: decision
id: "0310"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-11-28-5ebc0d57
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-11-28 5ebc0d57
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic 6f1ee18a5b925cd64863a07515ac0dc898b1734820629447da92e0915b7f3eb1
options:
  - label: Authorize one worker Claude usage diagnostic 6f1ee18a5b925cd64863a07515ac0dc898b1734820629447da92e0915b7f3eb1
    consequence: "Authorizes only the worker grant with SHA-256 6f1ee18a5b925cd64863a07515ac0dc898b1734820629447da92e0915b7f3eb1: nonce 5ebc0d57-1344-4729-a8dd-10e702c311e7, expiring 2026-11-29T04:47:18.516Z, policy revision 211 epoch 110, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-7-standby-test-pins-20261127
updated: 2026-11-28
answer: Authorize one worker Claude usage diagnostic 6f1ee18a5b925cd64863a07515ac0dc898b1734820629447da92e0915b7f3eb1
decided: 2026-11-28
---

# Decision 0310: Authorize one START card worker Claude usage diagnostic 2026-11-28 5ebc0d57

## Options

- **Authorize one worker Claude usage diagnostic 6f1ee18a5b925cd64863a07515ac0dc898b1734820629447da92e0915b7f3eb1** (recommended): Authorizes only the worker grant with SHA-256 6f1ee18a5b925cd64863a07515ac0dc898b1734820629447da92e0915b7f3eb1: nonce 5ebc0d57-1344-4729-a8dd-10e702c311e7, expiring 2026-11-29T04:47:18.516Z, policy revision 211 epoch 110, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-milestone-9-display-fixes-20261128a run 20261129T043739Z-49580: the card's one Haiku renewal of 2026-11-28 succeeded, so the bound worker (release 20924488660c23c752086db84dff823b88e6de3f, handler 576b7925e416752143f37e0038e7d4881120f4dd3a9ad7a668f7fd1588adf5e5) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-11-28-5ebc0d57.
