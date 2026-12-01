# Gauntlet (Convergence Review)

> **In force since 2026-11-30: Decision `0311`, answer A (routine Gauntlet uses and the PR merge-verdict rule).** The responsible agent decides when and which Gauntlet or fresh re-review runs, within existing approvals. Grants no authority.

The Gauntlet is the formal Convergence Review: a multi-seat review that runs until
fresh independent readers find nothing significant on the same revision. The full
procedure, formats and seat briefs live in the portable skill:

- `.agents/skills/arcadia-convergence-review/SKILL.md` (Claude Code: `.claude/skills/arcadia-convergence-review`)
- `.agents/skills/arcadia-convergence-review/formats.md`
- `.agents/skills/arcadia-convergence-review/seat-briefs.md`

## Short procedure

1. Check the entry rule: a costly or hard-to-see mistake, others will follow the work, and it can be checked against sources. Choose full, light, or skip by the class lists in the skill.
2. For a PR merge verdict doubt, the doubt triggers in the skill (section 2) block asking the operator to merge. Route a single checkable fact to a fresh exact-head re-review; route an authority, safety, production or spend doubt, or one that survived a re-review, to a full Gauntlet.
3. Every PR the operator is asked to merge carries a merge verdict card. A card with an open doubt trigger is invalid.
4. Print the start, round and finish banners from the skill (section 7).
5. Keep the ledger append-only. Caps and pause windows are in the skill (section 6).
6. The `arcadia converge` helpers do not exist. Use the by-hand method in the skill.

## Escalation and control test

Start each seat at the smallest sufficient tier; move up one tier only on a named signal (reviewer disagreement, low adviser confidence, live-risk alert). The apex runs only on a named signal or the E1 test. Record reported tokens per seat and per significant finding (reported is not billed). Run a control (one heavy single review plus one apex read) on the first qualifying documents. Falsification and estimate notes: skill section 9.

## Boundaries

Grants no authority. A Gauntlet does not approve, merge, admit, dispatch, spend,
deploy, use credentials, message the operator or start production. The apex read
runs only when the document drives authority, safety, production or committed
dates. Merges, Decisions and all approval gates are unchanged.
