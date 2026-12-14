---
arcadia: v1
type: plan
slug: release-the-operator-app-beta-and-aim-arcadia-at-shipped-work
project: arcadia
status: draft
milestone: "Operator app beta in testers' hands by Friday 2026-12-18; after that, Arcadia's improvements serve the North Star: the portfolio ships and earns every week on under an hour a day of the operator's time."
token_impact: medium
token_budget: One bounded implementation pass and scoped review per agent Action. Additional attempts need a named failure. Phase 2 Actions are captured, not started, until the beta has shipped.
recommended_model: standard
recommended_reasoning_effort: high
updated: 2026-12-13
actions:
  - id: beta-side-by-side
    title: "Beta gate: Arcadia matches a Claude Project on three real tasks (study E1)."
    status: open
    responsibility: operator
    effort: session
    next_action: Run PPN-2, PPN-1 and one new project both in a Claude Project and in the Operator app, timing each.
    expected_artifact: A short results table in docs/strategy/studies/how-arcadia-makes-money.md's log
    clarification: clarified
    confidence: medium
    source: Study how-arcadia-makes-money (Mira, 2026-12-13) and the beta 1 plan of 2026-12-12
    acceptance_criteria:
      - All three tasks reach a merged PR through the Operator app with zero terminal commands.
      - The study's log records operator minutes per task in each tool, and the app's total is <= the Claude Project's total, with review findings no worse.
      - The log records at least 1 of the 3 tasks completed entirely from the phone.
      - The log records each miss; 2 or more misses mean beta-release stays open, and 1 miss is fixed and the task reruns once.
    depends_on: []
    decisions: []
    references: [docs/strategy/studies/how-arcadia-makes-money.md]
  - id: beta-merged-means-shipped
    title: "Beta gate: a merged change reaches users from the app through an Allow card."
    status: open
    responsibility: agent
    effort: session
    next_action: Prove the deploy step end to end on PPN's Cloudflare Worker from the Operator app, and fix whatever stops it.
    expected_artifact: A step receipt showing the Allow card, the deploy command and the live version
    clarification: clarified
    confidence: medium
    source: Study how-arcadia-makes-money (Mira, 2026-12-13)
    acceptance_criteria:
      - One PPN deploy happens from the app after the operator presses Allow, with zero terminal commands.
      - The step records a receipt with the deployed version and the merged commit it was built from.
      - The live service returns that merged change (a check named in the receipt), so users receive it.
    depends_on: []
    decisions: []
    references: [src/loop/deployStep.ts]
  - id: beta-installs-alone
    title: "Beta gate: a tester gets from the install line to a first merged PR in 30 minutes without help."
    status: open
    responsibility: agent
    effort: session
    next_action: Walk the beta install line on a clean macOS user account, time it, and fix every step that needs outside help.
    expected_artifact: A timed walkthrough with each fix linked, and updated docs/pilot/GETTING_STARTED.md
    clarification: clarified
    confidence: medium
    source: Study how-arcadia-makes-money (Mira, 2026-12-13)
    acceptance_criteria:
      - The timed walkthrough records <= 30 minutes from the install line to a first merged PR in a tester's own repo, starting from a clean macOS account.
      - The walkthrough records zero messages to the operator and zero terminal commands beyond the install line.
      - The walkthrough records the commit it tested, and that commit equals the one beta-release promotes; a different commit is walked through again before the invite.
    depends_on: []
    decisions: []
    references: [docs/pilot/GETTING_STARTED.md, scripts/pilot/promote-beta.sh]
  - id: beta-release
    title: Promote the beta branch and invite the testers by Friday 2026-12-18.
    status: open
    responsibility: operator
    effort: session
    next_action: Promote beta with scripts/pilot/promote-beta.sh once the three beta gates pass, then send Martin the install line.
    expected_artifact: The beta branch at a green main commit, and the invite sent
    clarification: clarified
    confidence: high
    source: Operator, 2026-12-13 3:47 PM Pacific ("exclusive focus ... releasing the Operator app to beta testers by next Friday")
    acceptance_criteria:
      - The beta branch points at a commit whose required checks are green.
      - The invite to at least 1 tester (Martin) is sent by 2026-12-18 and records the beta commit it points at.
    depends_on: [beta-side-by-side, beta-merged-means-shipped, beta-installs-alone]
    decisions: []
    references: []
  - id: count-operator-minutes
    title: "After the beta: count the operator's minutes per shipped change."
    status: open
    responsibility: agent
    effort: session
    next_action: Log each operator touch (launch, card answer, message) and active time per task and project, and add a weekly local report.
    expected_artifact: A weekly report in the Operator app's state folder
    clarification: clarified
    confidence: medium
    source: Study how-arcadia-makes-money (Mira, 2026-12-13)
    acceptance_criteria:
      - The weekly report shows minutes per merged change and per shipped change, for each operator.
      - The report is within 20% of a hand-timed sample.
    depends_on: [beta-release]
    decisions: []
    references: []
  - id: martins-month
    title: "After the beta: judge Martin's first month (study E3)."
    status: open
    responsibility: operator
    effort: session
    next_action: Four weeks after Martin installs, read his activity and ask him the three questions in study E3.
    expected_artifact: E3's result in the study's log
    clarification: clarified
    confidence: medium
    source: Study how-arcadia-makes-money (Mira, 2026-12-13)
    acceptance_criteria:
      - The study's log records Martin active >= 3 days a week in >= 3 of 4 weeks, with >= 8 merged PRs across >= 2 projects.
      - He says he'd be very disappointed to lose it and names, unprompted, what he'd pay for.
    depends_on: [beta-release]
    decisions: []
    references: [docs/strategy/studies/how-arcadia-makes-money.md]
  - id: ppn-delivery-template
    title: "After the beta: deliver a paid PPN site as Arcadia steps."
    status: open
    responsibility: agent
    effort: session
    next_action: "Write a PPN site-delivery template: order, interview (operator), copy and build (agents), accessibility check, deploy, handover, care-plan reminder."
    expected_artifact: The template in the PPN repository, plus hours logged for the first site run through it
    clarification: clarified
    confidence: medium
    source: Study how-arcadia-makes-money (Mira, 2026-12-13)
    acceptance_criteria:
      - The next paid site runs end to end from the template, and the log records its payment (client work without a sale may rehearse the template but never passes this Action).
      - The hours log shows <= 8 operator hours for that first paid site.
      - The hours log tracks the third paid site separately, with a target of <= 6 hours; that target is recorded as a follow-up and does not block this Action.
      - The axe accessibility check finds zero serious violations.
    depends_on: [beta-release]
    decisions: []
    references: []
  - id: earnings-on-the-board
    title: "After the beta: show each live product's earnings and health on the Focus Board."
    status: open
    responsibility: agent
    effort: session
    next_action: Read App Store Connect, Paddle, Cloudflare and UptimeRobot and show the last 7 days for each live product.
    expected_artifact: A Focus Board row per live product
    clarification: clarified
    confidence: medium
    source: Study how-arcadia-makes-money (Mira, 2026-12-13)
    acceptance_criteria:
      - Each live product shows 7 days of revenue, rating and uptime from free sources, with no hosted Arcadia service.
      - A threshold breach adds exactly one Focus step.
    depends_on: [beta-release]
    decisions: []
    references: []
  - id: hands-free-voice-mode
    title: "After the beta: a mostly hands-free voice mode that keeps the operator in flow away from the screen."
    status: open
    responsibility: agent
    effort: session
    next_action: "Design the smallest hands-free loop: hear what needs you, answer a card, tell a worker, launch the next step and hear its result, all by voice with no screen."
    expected_artifact: A short design in docs/design/ and one walkthrough recorded with the screen off
    clarification: clarified
    confidence: medium
    source: "Operator, 2026-12-13 4:00 PM Pacific (\"a mostly hands free voice operation mode that would allow me to, for example, clean my house while maintaining a development flow state\")"
    acceptance_criteria:
      - A recorded walkthrough with the screen off completes 1 task from launch to merged PR using voice only, with zero taps.
      - Every needs-you card in that walkthrough is read aloud and answered by voice, and the walkthrough records each answer.
    depends_on: [beta-release]
    decisions: []
    references: [docs/design/UX-VISION.md]
  - id: strangers-pay-test
    title: "After the beta: test whether strangers pay for one named outcome (study E6)."
    status: open
    responsibility: operator
    effort: session
    next_action: Decide whether to publish one page with a real payment link for one named outcome and post it in three communities.
    expected_artifact: E6's result in the study's log
    clarification: clarified
    confidence: low
    source: Study how-arcadia-makes-money (Mira, 2026-12-13)
    acceptance_criteria:
      - The study's log records >= 300 unique visitors and >= 3 distinct non-friend payers between 2027-01-04 and 2027-02-01.
    depends_on: [beta-side-by-side, beta-release]
    decisions: []
    references: [docs/strategy/studies/how-arcadia-makes-money.md]
---

# Release the Operator app beta, then aim Arcadia at shipped work

**Draft.** This plan grants nothing and starts nothing until the operator
approves it.

## Why

On 2026-12-13 the operator asked Mira for the most realistic conclusions about
how Arcadia makes money, then asked to update the North Star and plan the next
improvements toward it. The same afternoon he set the exclusive focus: release
the Operator app to beta testers by Friday 2026-12-18. The conclusions live in
[`docs/strategy/studies/how-arcadia-makes-money.md`](../strategy/studies/how-arcadia-makes-money.md),
and the new target is in [`NORTH_STAR.md`](../../NORTH_STAR.md).

## Phase 1: the beta (through Friday 2026-12-18)

Only these four Actions run this week. Each beta gate is also the first
evidence for a North Star gate:

1. `beta-side-by-side`: Arcadia matches a Claude Project (North Star gate
   `beats-a-claude-project`).
2. `beta-merged-means-shipped`: one deploy from the app through an Allow card
   (gate `merged-means-shipped`).
3. `beta-installs-alone`: a tester installs and merges a first PR in 30
   minutes without help.
4. `beta-release`: promote `beta` and send the invite. The operator does this.

## Phase 2: after the beta (captured, not started)

These wait until the beta has shipped. Agent order: `count-operator-minutes`,
`hands-free-voice-mode`, `ppn-delivery-template`, `earnings-on-the-board`. The
operator's `martins-month` and `strangers-pay-test` checks run on their own
calendar windows and never wait for the agent Actions: Martin's month starts
when he installs, and the stranger test starts 2027-01-04 if the beta has
shipped and E1 passed. The study's decision point is 2027-02-08.

## Stop or park (proposals, not yet decided)

Mira recommended the following. Each one waits for the operator's word:

- Retire the night engine, and take its START, Signal and custody rules out of
  the agent bootstrap and CI.
- Freeze the old dashboard, and use Discord for pings only.
- Build nothing that vendors already ship: phone remote and push plumbing,
  scheduling and watch services, or chat front doors. Voice is the exception:
  the operator wants a mostly hands-free voice mode (`hands-free-voice-mode`),
  so build that on top of the vendors' speech features rather than from
  scratch.
- The operator dropped full access for blind users as a goal on 2026-12-13.
  Keep the hands-free (eyes-closed) and sound-off tests for the five core moves
  only.
- Add no new UI surfaces before the beta.
- Build no pricing, billing or sync until North Star gates
  `outside-makers-stay` and `strangers-pay` pass.
- Do no Lab polish until one experiment reaches a real user.
- Cap Arcadia's work on itself at 30% of agent runs.
