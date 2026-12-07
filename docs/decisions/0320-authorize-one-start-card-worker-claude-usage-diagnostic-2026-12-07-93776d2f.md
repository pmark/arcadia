---
arcadia: v1
type: decision
id: "0320"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-07-93776d2f
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-07 93776d2f
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic de853e623772f59cc858ed91d15bbcaccda34c5c7635a983b64986ba530ec439
options:
  - label: Authorize one worker Claude usage diagnostic de853e623772f59cc858ed91d15bbcaccda34c5c7635a983b64986ba530ec439
    consequence: "Authorizes only the worker grant with SHA-256 de853e623772f59cc858ed91d15bbcaccda34c5c7635a983b64986ba530ec439: nonce 93776d2f-3f21-4614-b297-2d912c140aaa, expiring 2026-12-07T16:25:06.551Z, policy revision 227 epoch 118, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-8-standby-test-pins-20261129
updated: 2026-12-07
answer: Authorize one worker Claude usage diagnostic de853e623772f59cc858ed91d15bbcaccda34c5c7635a983b64986ba530ec439
decided: 2026-12-07
---

# Decision 0320: Authorize one START card worker Claude usage diagnostic 2026-12-07 93776d2f

## Options

- **Authorize one worker Claude usage diagnostic de853e623772f59cc858ed91d15bbcaccda34c5c7635a983b64986ba530ec439** (recommended): Authorizes only the worker grant with SHA-256 de853e623772f59cc858ed91d15bbcaccda34c5c7635a983b64986ba530ec439: nonce 93776d2f-3f21-4614-b297-2d912c140aaa, expiring 2026-12-07T16:25:06.551Z, policy revision 227 epoch 118, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-9-standby-pins-20261207a run 20261207T161454Z-51964: the card's one Haiku renewal of 2026-12-07 succeeded, so the bound worker (release baa92bacf1210c4ff412ea15a815a84ad0eb9fa7, handler 36c0843c0dde8c670f161ba9565abbaf7e9ba3b180af1f591105485102791e53) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-07-93776d2f.
