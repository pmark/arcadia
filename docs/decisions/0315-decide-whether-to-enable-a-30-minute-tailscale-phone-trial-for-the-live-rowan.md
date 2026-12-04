---
arcadia: v1
type: decision
id: "0315"
slug: decide-whether-to-enable-a-30-minute-tailscale-phone-trial-for-the-live-rowan
project: arcadia
status: approved
question: Decide whether to enable a 30-minute Tailscale phone trial for the live Rowan and Signal tmux sessions
gap_type: missing-decision
gate_question: approval_boundary
recommendation: Approve one 30-minute live trial
options:
  - label: Approve one 30-minute live trial
    consequence: After exact-head review, green CI, and isolated HTTPS fixture checks, open those two unchanged sessions to the host owner's Tailscale account and pairing link. The operator can view and explicitly control one browser per session. Trial ends automatically after 30 minutes.
    recommended: true
  - label: Keep live phone access off
    consequence: Keep both coordinator sessions outside the phone surface. Retain the reviewed standalone candidate and disposable fixture evidence.
    recommended: false
confidence: high
plan: track-8-standby-test-pins-20261129
updated: 2026-12-03
answer: Approve one 30-minute live trial
decided: 2026-12-03
---

# Decision 0315: Decide whether to enable a 30-minute Tailscale phone trial for the live Rowan and Signal tmux sessions

## Options

- **Approve one 30-minute live trial** (recommended): After exact-head review, green CI, and isolated HTTPS fixture checks, open those two unchanged sessions to the host owner's Tailscale account and pairing link. The operator can view and explicitly control one browser per session. Trial ends automatically after 30 minutes.
- **Keep live phone access off**: Keep both coordinator sessions outside the phone surface. Retain the reviewed standalone candidate and disposable fixture evidence.

## Rationale

The operator asked to open and interact with actual running Arcadia sessions from a phone. Production output and keyboard actions are a production-access and private-publication boundary. Scope the bridge to the exact running Rowan g28 and Signal g13 instances: arcadia-coord-rowan-g28 (9694/1795377843/$120/1796281531) and arcadia-coord-signal-g13 (9694/1795377843/$121/1796311968). Refuse if either instance has changed, the owner identity cannot be verified, Tailscale cannot use a dedicated private HTTPS route, or independent review and CI are incomplete. The phone route requires the Tailscale account owning the Arcadia host plus the private per-launch pairing link. The browser starts in view mode, and Take control is exclusive per session and ends on release, disconnect or expiry. The bridge opens only the two pinned instances; input has the host permissions of a local tmux attachment. The trial pauses no current work, restarts no services, and closes the bridge and the dedicated proxy after 30 minutes. No standing access or execution authority is created.

Proposed by Agent Ask live-tmux-phone-trial-20261203.
