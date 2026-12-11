---
arcadia: v1
type: decision
id: "0322"
slug: authorize-one-start-card-worker-claude-usage-diagnostic-2026-12-09-85449ef7
project: arcadia
status: approved
question: Authorize one START card worker Claude usage diagnostic 2026-12-09 85449ef7
gap_type: missing-decision
gate_question: resists_reversal
recommendation: Authorize one worker Claude usage diagnostic 36c18425b496d39b8535c24b369de23299916aab369d07abeca1f9afbd213fe7
options:
  - label: Authorize one worker Claude usage diagnostic 36c18425b496d39b8535c24b369de23299916aab369d07abeca1f9afbd213fe7
    consequence: "Authorizes only the worker grant with SHA-256 36c18425b496d39b8535c24b369de23299916aab369d07abeca1f9afbd213fe7: nonce 85449ef7-c900-4402-bc5c-42975afcfb41, expiring 2026-12-09T22:23:22.106Z, policy revision 229 epoch 119, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry."
    recommended: true
  - label: Do not authorize the check
    consequence: "No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling)."
    recommended: false
confidence: high
plan: track-9-standby-test-pins-20261129
updated: 2026-12-09
answer: Authorize one worker Claude usage diagnostic 36c18425b496d39b8535c24b369de23299916aab369d07abeca1f9afbd213fe7
decided: 2026-12-09
---

# Decision 0322: Authorize one START card worker Claude usage diagnostic 2026-12-09 85449ef7

## Options

- **Authorize one worker Claude usage diagnostic 36c18425b496d39b8535c24b369de23299916aab369d07abeca1f9afbd213fe7** (recommended): Authorizes only the worker grant with SHA-256 36c18425b496d39b8535c24b369de23299916aab369d07abeca1f9afbd213fe7: nonce 85449ef7-c900-4402-bc5c-42975afcfb41, expiring 2026-12-09T22:23:22.106Z, policy revision 229 epoch 119, the fixed usage endpoint and a 30000 ms deadline; one check by the bound worker, no refresh, no retry.
- **Do not authorize the check**: No usage check runs; this press's sequence and card stay consumed, and a new card may run at once (Decision 0162: no calendar-day ceiling).

## Rationale

Mechanical record under Decisions 0141, 0143 and 0161 for START card start-run-track-10-standby-pins-20261209a run 20261209T221308Z-30283: the card's one Haiku renewal of 2026-12-09 succeeded, so the bound worker (release a5b9ca303773494fc71917593beac79d38c9078f, handler 36c0843c0dde8c670f161ba9565abbaf7e9ba3b180af1f591105485102791e53) may run exactly one usage check. No retry, no second nonce, no START by this record.

Proposed by Agent Ask start-run-signin-2026-12-09-85449ef7.
