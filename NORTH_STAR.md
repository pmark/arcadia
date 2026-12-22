---
type: north_star
target: The portfolio ships and earns every week on under an hour a day of the operator's time
project: arcadia
why: "Money and calm are what the operator wants. Unattended hours measured the engine, not the result: the engine is paused, headless runs may be metered, and the model vendors now bundle remote control, push, scheduling and voice. No vendor optimizes one maker's shipped, paid outcomes across a portfolio. Operator minutes per shipped change break ties."
looks_like: "The Focus Board shows each week's releases and client deliveries across PPN, MIDI Opener and Number Trek, each tied to a customer or revenue number. The operator steers in under an hour a day, mostly by phone. Martin and two other makers do the same without his help, and some of them pay."
updated: 2026-12-13
gates:
  - id: beats-a-claude-project
    title: Arcadia matches or beats a Claude Project on the operator's real work
    action: plan/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work#beta-side-by-side
  - id: merged-means-shipped
    title: Merged work reaches users from the app through an Allow card
    action: plan/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work#beta-merged-means-shipped
  - id: ppn-site-through-arcadia
    title: A paid PPN site (payment recorded) is delivered through Arcadia in eight operator hours or fewer
    action: plan/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work#ppn-delivery-template
  - id: outside-makers-stay
    title: Martin keeps using it for a month (two strangers follow once the beta opens wider)
    action: plan/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work#martins-month
  - id: strangers-pay
    title: At least three distinct non-friend payers pay for one named outcome before any paid tier is built
    action: plan/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work#strangers-pay-test
---

# Arcadia North Star

This is **Arcadia's own** target. The workspace `NORTH_STAR.md` stays the
portfolio-wide target. Arcadia reads only the workspace file today, so this
file is for people and agents until `support-per-project-north-star` teaches
the loader to read it. It uses the same schema, so it becomes live without an
edit. It deliberately omits the `arcadia: v1` marker: `docs sync` does not know
the `north_star` type yet and would report this file as a schema error in
Arcadia's own repository. `support-per-project-north-star` should register the
type and restore the marker.

## Right now

The operator, 2026-12-13, 3:47 PM Pacific: "our exclusive focus should be on
releasing the Operator app to beta testers by next Friday." The first two
gates are also the beta's gates. Everything else in the plan waits until the
beta ships on Friday 2026-12-18. The plan is
[`docs/plans/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work.md`](docs/plans/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work.md).

## Why this target, and why now

The operator asked how Arcadia makes money, and then asked Mira (Investigator)
for the most realistic conclusions. Those conclusions, the evidence and the
experiments that could change them are in the ongoing study
[`docs/strategy/studies/how-arcadia-makes-money.md`](docs/strategy/studies/how-arcadia-makes-money.md).
In short:

- Running coding agents is now free (T3 Code, Orca) or bundled by the vendors
  (Claude Code's remote control, scheduled tasks, channels and voice; Codex in
  the ChatGPT app). Arcadia shouldn't compete there.
- The realistic money over the next 12 months is the portfolio (PPN first),
  with Arcadia as the engine behind it. Arcadia stays free and open.
- Arcadia's best kernel is a single step list shared by agents and the
  operator. So far it is proven only for him.

So the target measures shipped, paid outcomes and the operator's time, not
unattended hours.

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

## Measures

- operator minutes per shipped change
- releases and deliveries per week
- portfolio revenue per month
- weekly active outside makers
- paying strangers

## The gates

Each gate takes its status from the Action it names, so this list never needs
maintaining by hand. Each gate's thresholds are that Action's acceptance
criteria.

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
  monetization study. The unattended-stretches target was replaced by the one
  above. The engine's records stay as they are, paused, not deleted.
