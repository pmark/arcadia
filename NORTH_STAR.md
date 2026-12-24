---
type: north_star
target: "Every week, finished work from my live products reaches customers, and my part is a few prepared minutes, even when it's hard to start."
project: arcadia
why: "Building more doesn't help while finished work waits. What counts is work that reaches customers, and that takes follow-through as well as code. So Arcadia prepares the operator's part completely, and helps when a prepared step still doesn't happen."
looks_like: "Each week shows which releases reached customers and from which product. Every step that needs the operator arrives ready: the words are written, the right page is open, and the time it takes is stated. If a prepared step still waits, Arcadia changes its approach instead of repeating the request. The whole portfolio stays under an hour a day, mostly by phone."
updated: 2026-12-23
gates:
  - id: steps-arrive-ready
    title: Every step that needs the operator arrives ready to do, and he finds nothing to fix in it
    status: open
  - id: merged-means-shipped
    title: Merged work reaches users from the app through an Allow card
    action: plan/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work#beta-merged-means-shipped
  - id: weekly-releases
    title: A release from a live product reaches customers every week (proposed test, four weeks in a row)
    status: open
  - id: ppn-site-through-arcadia
    title: A paid PPN site (payment recorded) is delivered through Arcadia in eight operator hours or fewer
    action: plan/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work#ppn-delivery-template
---

# Arcadia North Star

> Every week, finished work from my live products reaches customers, and my
> part is a few prepared minutes, even when it's hard to start.

"My" is the operator, who approved this wording on 2026-12-23.

This is **Arcadia's own** target. The workspace `NORTH_STAR.md` stays the
portfolio-wide target. Arcadia's Now and Path screens read only the workspace
file today; its Roadmap reads this one. `support-per-project-north-star` should
teach the rest to read it. It uses the same schema, so it becomes live without
an edit. It deliberately omits the `arcadia: v1` marker: `docs sync` does not
know the `north_star` type yet and would report this file as a schema error in
Arcadia's own repository. `support-per-project-north-star` should register the
type and restore the marker.

## Right now

The operator's order, 2026-12-21: launch Number Trek, then PPN. Arcadia's own
work gives way to both. In Arcadia, the first job is making the operator's
steps arrive ready to do.

**Waiting until finished work reaches customers reliably every week:** the
Operator app beta, makers outside the operator, and charging strangers. On
2026-12-17 the operator put off the beta planned for 2026-12-18 until the app is
radically better. Three gates moved here on 2026-12-23. Their Actions stay in the draft
[beta plan](docs/plans/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work.md):

- `beats-a-claude-project` (Action `beta-side-by-side`)
- `outside-makers-stay` (Action `martins-month`)
- `strangers-pay` (Action `strangers-pay-test`)

Anything that plan holds until one of these gates passes stays held. The plan
also makes the paid PPN site depend on the beta. That dependency is out of date
and needs an Agent Ask to remove.

## The bar for the operator's part

The operator, 2026-12-23: "the preparation quality and UX must be perfect."

A step is ready when the operator can finish it without looking anything up,
rewriting anything or wondering what happens next:

- Arcadia has already done every part that doesn't need him.
- The words are written, and the link opens the exact page.
- It states how long it takes and what happens afterwards.
- Everything in it was checked just before it reached him.

One wrong link, stale fact or missing detail means the step wasn't ready. That
is Arcadia's defect to fix, not the operator's delay.

**Preparation is necessary, but it isn't the whole answer.** A perfectly
prepared step can still be hard to start. When one waits, Arcadia tries another
way: a smaller first step, a rehearsal, a short conversation, or asking whether
the task still matters. [`docs/design/OPERATOR-VISION.md`](docs/design/OPERATOR-VISION.md)
says how, and when to leave him alone.

## Measures

- **Primary: releases that reach customers each week**, from the operator's
  live products. Merged code, an internal deploy or a submission still in
  review doesn't count until a customer can use it.
- **Limit: the operator's time.** The whole portfolio stays under an hour a
  day. A release that breaks the limit isn't a full success.
- **Check: portfolio revenue each month.** It shows whether the releases were
  worth finishing. It isn't the goal for any one week.
- **Diagnosis: where finished work waits**, on the operator, on Arcadia or on
  someone else, counted as `OPERATOR-VISION.md` describes.

The four-week test in the third gate is proposed. The operator has not approved
a number for it.

## The gates

A gate that names an Action takes its status, and its thresholds, from that
Action. `steps-arrive-ready` and `weekly-releases` name none yet, so their
status is declared here. Link each one once a Plan holds its Action.

## Why this target

- **Finished work was waiting.** More building doesn't fix that. Releasing
  does, and releasing often needs a few minutes that only the operator can give.
- **The money conclusion still holds.** The realistic income over the next 12
  months is the portfolio, with Arcadia as the free, open engine behind it. The
  evidence is in
  [`docs/strategy/studies/how-arcadia-makes-money.md`](docs/strategy/studies/how-arcadia-makes-money.md).
- **Running agents is not the edge.** The vendors bundle that. Helping one
  person follow through across a whole portfolio is what Arcadia adds.

## The larger vision this serves

The vision in [`docs/strategy/arcadia-vision.md`](docs/strategy/arcadia-vision.md)
still stands as direction: a project partner you simply talk to, that turns
ideas into something real and keeps improving it with you. UX stays the
differentiator ([`docs/design/UX-VISION.md`](docs/design/UX-VISION.md)), and what
the operator should feel is in [`docs/design/OPERATOR-VISION.md`](docs/design/OPERATOR-VISION.md).
Full access for blind users is no longer a goal (the operator, 2026-12-13).
What stays is a mostly hands-free voice mode, so the operator can keep a
development flow going away from the screen. Accessible output still earns
money where the buyer needs it (for example, accessible sites for PPN's clients).

## History

- **2026-11-18:** The one-click whole-Plan goal was retired as superseded.
- **2026-11-19:** The operator made "production runs for long unattended
  stretches" the target, with day and night lanes and four gates (merges
  without a person, one failure never ends the night, both lanes filled,
  overnight merges reverified at 8 AM). Those gates' Actions live in
  `plan/draft-an-inactive-plan-of-five-bounded-actions-that-keep-unattended-production`.
- **2026-12-02:** He logged the broader vision as current thinking.
- **2026-12-10:** He paused engine work indefinitely (`docs/strategy/current.md`).
- **2026-12-13:** He asked for the North Star to be updated from the
  monetization study. The unattended-stretches target was replaced by "The
  portfolio ships and earns every week on under an hour a day of the operator's
  time." The engine's records stay as they are, paused, not deleted.
- **2026-12-23:** He approved the current target. It counts releases that reach
  customers, makes his time a limit and revenue a check, and adds follow-through.
  The side-by-side, outside-maker and paying-stranger gates moved to "Waiting".
