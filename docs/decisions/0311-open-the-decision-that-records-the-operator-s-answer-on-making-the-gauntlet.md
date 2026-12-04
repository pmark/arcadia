---
arcadia: v1
type: decision
id: "0311"
slug: open-the-decision-that-records-the-operator-s-answer-on-making-the-gauntlet
project: arcadia
status: approved
question: "Open the Decision that records the operator's answer on making the Gauntlet (Convergence Review) routine process and requiring a vetted merge verdict card on every PR put to him for merge, with doubts routed to a fresh independent re-review or a Gauntlet. His words map to option A (both). The Decision opens unanswered: an agent cannot answer it. Not in force until the Decision is answered and he merges the skill and guidance PR; this Ask grants no authority."
gap_type: missing-decision
gate_question: approval_boundary
recommendation: "A. Both: routine Gauntlet uses and the PR merge-verdict rule"
options:
  - label: "A. Both: routine Gauntlet uses and the PR merge-verdict rule"
    consequence: Once you merge the skill PR, agents choose and run a Gauntlet or fresh re-review themselves for the listed classes with no ask each time, and every PR put to you carries a card (class, verdict, confidence, rationale); a PR with a doubt is re-reviewed first and never reaches you unvetted. Costs more tokens (a full Gauntlet is capped near 1.0M reported tokens per run, an estimate) and slows doubtful PRs. You still make every merge; no spend, press, messaging or credential authority is added.
    recommended: true
  - label: B. PR merge-verdict rule only
    consequence: Every PR put to you carries the card and doubts go to a fresh re-review or a Gauntlet, but agents do not start Gauntlets for plans, unattended-run kinds or gate changes on their own. Cheaper; plans and gate changes keep waiting for your ask.
    recommended: false
  - label: C. Routine Gauntlet uses only
    consequence: Agents run Gauntlets for the listed classes on their own; PRs still reach you without a standard card, so you judge the merge from review markers as today.
    recommended: false
  - label: D. Neither yet
    consequence: "Status quo: a Gauntlet runs only when you ask; PRs reach you as today; the skill PR stays unmerged and nothing changes for agents."
    recommended: false
confidence: high
plan: milestone-9-display-fixes-20261128
updated: 2026-11-30
answer: "A. Both: routine Gauntlet uses and the PR merge-verdict rule"
decided: 2026-11-30
---

# Decision 0311: Open the Decision that records the operator's answer on making the Gauntlet (Convergence Review) routine process and requiring a vetted merge verdict card on every PR put to him for merge, with doubts routed to a fresh independent re-review or a Gauntlet. His words map to option A (both). The Decision opens unanswered: an agent cannot answer it. Not in force until the Decision is answered and he merges the skill and guidance PR; this Ask grants no authority.

## Options

- **A. Both: routine Gauntlet uses and the PR merge-verdict rule** (recommended): Once you merge the skill PR, agents choose and run a Gauntlet or fresh re-review themselves for the listed classes with no ask each time, and every PR put to you carries a card (class, verdict, confidence, rationale); a PR with a doubt is re-reviewed first and never reaches you unvetted. Costs more tokens (a full Gauntlet is capped near 1.0M reported tokens per run, an estimate) and slows doubtful PRs. You still make every merge; no spend, press, messaging or credential authority is added.
- **B. PR merge-verdict rule only**: Every PR put to you carries the card and doubts go to a fresh re-review or a Gauntlet, but agents do not start Gauntlets for plans, unattended-run kinds or gate changes on their own. Cheaper; plans and gate changes keep waiting for your ask.
- **C. Routine Gauntlet uses only**: Agents run Gauntlets for the listed classes on their own; PRs still reach you without a standard card, so you judge the merge from review markers as today.
- **D. Neither yet**: Status quo: a Gauntlet runs only when you ask; PRs reach you as today; the skill PR stays unmerged and nothing changes for agents.

## Rationale

Two verified operator turns, both in Signal g3's chat (transcript aee20816-8c56-425d-931a-4076ad05de63). (1) 2026-11-30T17:52:43Z, uuid b65daf84-69c5-4478-98e9-e402a71fd77b, verbatim: "As an Arcadia operator, when I'm presented with a PR, I should be able to accurately assume that Arcadia has properly vetted and classified it with a level of confidence that merging at the current time is the right call, with rationale. If Arcadia has practical questions or doubts, then the PR must undergo the appropriate review process, including a Gauntlet if necessary." (2) 2026-11-30T19:34:28Z, uuid 35845d00-6037-48ad-b8a4-365a7a3d219e, verbatim: "Why isn't Gauntlet in force yet? Do you mean for this new PR merge handling or in general? It should be in force for both." Earlier, 2026-11-29T16:03:33Z, uuid b43c79bd-b27b-424d-9a32-00751b745bd2 (Signal 21 transcript f9f4b2e7-c7c1-43fe-9335-bebc4d66be2d), he asked to adopt the Gauntlet routine uses (pending proposal agentask_acb96de5aae284d662). (3) 2026-11-30T21:39:14Z, uuid 931fa88b-ea9f-44e7-9342-88be960fb0b3 (Signal g3 menu answer, his own turn), to "may I record your 11-29 words ('Adopt those Gauntlet uses...') and your 11-30 words ('It should be in force for both') as answer A, meaning Gauntlet is routine AND every PR put to you carries a vetted merge verdict?": "Yes, record it as A (Recommended)". His words map to A. They are not consent for spend, a production press, messaging or credential authority, and he still makes every merge. Supersedes the unsettled preview rowan-g17-gauntlet-routine-and-pr-merge-verdict-20261130 (agentask_b4e8c44c34dc13b24c). Recording the answer (arcadia decision approve) is not done by an agent on this Ask; he names who records it after the Decision PR merges. Adopting widens agent authority: agents start multi-helper reviews on their own, which today wait for his ask. It grants no merge, spend, deployment, credential, messaging or production-press authority, and Decisions 0060/0080 and the exact-head independent review stay the merge gate. Doubt triggers (any one blocks asking him to merge until a fresh independent re-review or a Gauntlet completes): a review stale after a changed criterion or head; a touch of spend, authority or unattended launch; a record-versus-answer conflict; inert-live code; a merge inside a pin or run window; two failed review rounds. Gauntlet caps are estimates (4 rounds per part, 1.0M tokens per run excluding the apex). Builder PR and skill: one portable SKILL.md under .agents/skills with the .claude/skills link, plus an indexed guidance entry.

Proposed by Agent Ask rowan-g17-gauntlet-routine-and-pr-merge-verdict-20261130-v2.
