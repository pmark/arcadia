---
arcadia: v1
type: decision
id: "0323"
slug: approve-the-production-activation-of-the-shared-analytics-setup-for
project: arcadia
status: approved
question: Approve the production activation of the shared analytics setup for martianrover.com and www.martianrover.com on the martianrover-com Cloudflare Worker after the integration passes independent review.
gap_type: missing-decision
gate_question: approval_boundary
recommendation: Approve the MartianRover analytics rollout
options:
  - label: Approve the MartianRover analytics rollout
    consequence: Configure Web Analytics for the two production hosts, enable App Store click counts in the reviewed build, deploy and verify the first report. Scope is the MartianRover site and its analytics only.
    recommended: true
  - label: Defer live analytics
    consequence: Keep the integration in source and leave the production Cloudflare configuration and report runner as they are.
    recommended: false
confidence: high
plan: track-10-standby-test-pins-20261129
updated: 2026-12-16
answer: Approve the MartianRover analytics rollout
decided: 2026-12-16
---

# Decision 0323: Approve the production activation of the shared analytics setup for martianrover.com and www.martianrover.com on the martianrover-com Cloudflare Worker after the integration passes independent review.

## Options

- **Approve the MartianRover analytics rollout** (recommended): Configure Web Analytics for the two production hosts, enable App Store click counts in the reviewed build, deploy and verify the first report. Scope is the MartianRover site and its analytics only.
- **Defer live analytics**: Keep the integration in source and leave the production Cloudflare configuration and report runner as they are.

## Rationale

Activation needs Cloudflare production configuration, access and deployment. The approval would cover selecting the site’s manual Web Analytics snippet setting, using the existing authorized Cloudflare access to retrieve the public beacon token and site tag, deploying the reviewed MartianRover analytics build, and verifying page views, anonymous events and a completed-UTC-day report using an available read-only analytics token.

Proposed by Agent Ask martianrover-cloudflare-analytics-rollout-20261216.
