---
arcadia: v1
type: decision
id: "0321"
slug: record-a-decision-on-the-bounded-authority-pr-3366-arcadia-host-yield-gives
project: arcadia
status: approved
question: "Record a Decision on the bounded authority PR #3366 (arcadia host-yield) gives Signal to lower the background priority of Codex-app processes, and its limits."
gap_type: missing-decision
gate_question: approval_boundary
recommendation: E
options:
  - label: E
    consequence: "Record throttle-only power as merged: leases at most 4 h, freeze (SIGSTOP) stays refused, Signal uses it only on the operator's word per occasion naming the window, no automatic pause and no standing daily cap until a measurement shows throttling moves load1 or beat gaps. Revival triggers: that measurement, or the first lease that comes back after resume (review round-2 finding A). PPN commands still wait and fail during a lease, so each use costs PPN."
    recommended: true
  - label: A
    consequence: Record the power as merged with Signal free to use throttle-only leases before a press, plus a procedure-only cap of 8 h of lease per day. Gives Signal standing discretion; the cap is not enforced in code; PPN commands could fail for up to a third of a day.
    recommended: false
  - label: C
    consequence: "No standing Decision: Signal pauses only when the operator says so each time. The merged code stays with 'Changes agent authority: YES' unrecorded."
    recommended: false
  - label: D
    consequence: "Revert #3366: nothing can pause Codex work; PPN load stays unmanaged; lowers the odds of a quiet-host press."
    recommended: false
confidence: high
plan: track-9-standby-test-pins-20261129
updated: 2026-12-07
answer: E
decided: 2026-12-07
---

# Decision 0321: Record a Decision on the bounded authority PR #3366 (arcadia host-yield) gives Signal to lower the background priority of Codex-app processes, and its limits.

## Options

- **E** (recommended): Record throttle-only power as merged: leases at most 4 h, freeze (SIGSTOP) stays refused, Signal uses it only on the operator's word per occasion naming the window, no automatic pause and no standing daily cap until a measurement shows throttling moves load1 or beat gaps. Revival triggers: that measurement, or the first lease that comes back after resume (review round-2 finding A). PPN commands still wait and fail during a lease, so each use costs PPN.
- **A**: Record the power as merged with Signal free to use throttle-only leases before a press, plus a procedure-only cap of 8 h of lease per day. Gives Signal standing discretion; the cap is not enforced in code; PPN commands could fail for up to a third of a day.
- **C**: No standing Decision: Signal pauses only when the operator says so each time. The merged code stays with 'Changes agent authority: YES' unrecorded.
- **D**: Revert #3366: nothing can pause Codex work; PPN load stays unmanaged; lowers the odds of a quiet-host press.

## Rationale

Operator chose option E in Signal g17 chat on 2026-12-07 ("N70 B, N71 E, N72 go"). PR #3366 changed agent authority with no Decision behind it. Mira (independent critic): the 8 h/day cap is unenforced in code (src/hostYield/hostYield.ts:43-44), PPN test, typecheck, build, validate and pre-pr fail after a 5 minute wait while a lease is active (private-practice-now #972), and the throttle effect on load1 is unmeasured.

Proposed by Agent Ask decision-host-yield-throttle-authority-2026-12-07.
