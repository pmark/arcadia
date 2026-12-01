---
name: arcadia-convergence-review
description: "Gauntlet (formal name Convergence Review): a multi-seat review loop that runs until fresh independent readers find nothing significant on the same revision, with a merge-verdict card for PRs the operator is asked to merge. Use when a mistake would be costly or hard to see, others will follow the work, and it can be checked against sources; when doubt exists about a merge verdict; or for a multi-lane build plan or new standing procedure. Grants no authority."
---

> **In force since 2026-11-30: Decision `0311`, answer A (routine Gauntlet uses and the PR merge-verdict rule).** The responsible agent decides when and which Gauntlet or fresh re-review runs, within existing approvals. Grants no authority.

# Gauntlet (Convergence Review)

The Gauntlet is Arcadia's routine review for work where a wrong step would be
costly or invisible. It runs visibly: every start, round and finish is announced.
This skill grants no authority. It does not approve, merge, admit, dispatch,
spend, deploy, use credentials, message the operator or start production. Those
stay with CONSTITUTION.md, Decisions, the active Plan and
`docs/agent-guidance/pull-requests.md`. Installing or reading this skill
grants no execution authority.

## 1. When to use it

Use a Gauntlet when all three hold: a mistake would be costly or hard to see;
other people or agents will act on the work; and it can be checked against
sources (files, commands, PRs, Decisions).

**Full Gauntlet**, any one of:

1. a campaign plan before execution starts, and after a major change of route;
2. a new kind of unattended run, or its rehearsal and install procedure;
3. a change that loosens a safety gate, widens agent authority, or touches credentials or spend;
4. a migration or other hard-to-reverse step;
5. a plan carrying committed dates or several operator choices;
6. PPN: a first client go-live, and privacy or intake-evidence changes.

**Light** (one challenger seat plus a final read): a multi-lane build plan; a new
standing procedure or skill.

**Skip**: single-Action work; routine test-only tracks; copy or visual iteration;
status reports; anything cheaper to try and undo.

Choose the mode by class, and say which mode and why in the start banner.
The responsible agent decides when and which Gauntlet to run, within existing approvals.

## 2. PR merge verdict doubt

Operator principle, 2026-11-30, verbatim: "As an Arcadia operator, when I'm
presented with a PR, I should be able to accurately assume that Arcadia has
properly vetted and classified it with a level of confidence that merging at the
current time is the right call, with rationale. If Arcadia has practical
questions or doubts, then the PR must undergo the appropriate review process,
including a Gauntlet if necessary."

Any one doubt trigger below blocks asking the operator to merge. It routes to a
fresh independent exact-head re-review, or to a Gauntlet, chosen by class:

| Doubt trigger | Notes |
| --- | --- |
| A review is stale after a changed criterion or a changed head | the verdict covers an old sha or criterion |
| The PR touches spend, authority or unattended launch | |
| A record-versus-answer conflict | a governed record and an answer disagree |
| Inert-live: code merges but behavior is inert or not yet reachable | say what is reachable |
| A merge inside a pin or run window | honor freeze and host-load windows |
| Two failed review rounds | |

**Routing rule by class:**

- A doubt that is a single checkable fact: a **fresh independent exact-head re-review**.
- A doubt about authority, safety, production or spend, or a doubt that survived one re-review: a **Full Gauntlet**.
- Never run a Gauntlet for something cheaper to try and undo.

## 3. Merge verdict card

Every PR the operator is asked to merge carries a card in its PR body or
handoff, with four fields:

- **class**: the routine class of the change (for example: docs or skill, engine, authority, production);
- **verdict**: `merge now`, `merge later with named condition`, or `do not merge`;
- **confidence**: `high`, `medium` or `low`, with the reason;
- **rationale**: a few lines, citing the exact head sha and the review marker.

A card with a doubt trigger present and no completed re-review or Gauntlet is
**invalid and must not be presented**. The card presents existing gates. It
never replaces the independent exact-head review, required checks, Decisions
0060/0080 or any merge gate. An agent never merges on the card.

## 4. Seats

Seat roles, briefs and read-only reviewer rules are in
`seat-briefs.md` (relative to this folder). Summary:

- **Author**: writes and repairs; verifies every finding before acting; never approves its own work.
- **Fresh reviewer**: read-only; new context each round; never authored any part of the document.
- **Apex judge** (conditional): one whole read, only when the document drives
  authority, safety, production or committed dates (operator Q1 A). Never
  authored or reviewed this run.
- **Coordinator**: owns custody, routes packets and runs the ledger; judges no content.

## 5. Stages (by hand today)

1. **Entry**: state the class, mode and reasons; write the budget.
2. **Draft**: mechanism first. Every step about how a system behaves cites `path:line`, or is tagged `UNVERIFIED:` (an open significant item until cited).
3. **Gate**: check cited paths exist, cited commands exist, cited PRs and Decisions exist, and identifiers agree across parts. Fix failures before a model reads.
4. **Review**: a fresh reviewer reads the packet and returns findings and a verdict (see `formats.md`).
5. **Respond**: the author accepts, rebuts with evidence, or partly accepts each finding and records the change.
6. **Status**: continue, split, divide or escalate, per the rules below.
7. **Whole read**: once no significant findings remain, a fresh reviewer reads every live part in full.
8. **Apex** (only if the document drives authority, safety, production or dates): one whole read.
9. **Close**: one operator picker for due choices only, recommendation first, each option with its consequence. Render the log from the ledger and capture lessons.

**Converged** means: every live part has a fresh reviewer verdict and an author
verdict with zero significant items on the same sha, and the last reviewer round
was a whole read of every live part. Open minor items are listed, not looped on.

**Split**: after round 1 when a reviewer says `split`, or when size far exceeds
the entry limits. **Divide**: a part whose significant count has not fallen for
two rounds, a point reopened twice, or round 4 still significant. Isolate that
corner; the author traces it in code before rewriting. **Escalate**: a significant
rebuttal the next reviewer does not accept, any `live_risk_now` finding (tell the
coordinator at once), or a cap reached with significant items open. Escalation
goes into the operator picker, never as prose.

## 6. Caps (estimates; tune from the metrics row)

- 4 rounds per part; 6 rounds per run.
- Reviewer round: about 200k tokens.
- Author context: about 300k tokens, then a capsule handoff (ledger, responses, current parts) to a fresh author.
- Whole run: about 1.0M tokens, excluding the apex.
- Apex: one read, about 250k tokens.
- About 60 minutes of wall time for review stages.

At a cap: stop, record open items in the ledger, and go to the close step.

**Pause windows**: before any production press, PAUSE the Gauntlet and honor
freeze and host-load windows. Do not review during a host-load window.

## 7. Banners (print them in the transcript)

Start:

```
🥊🥊🥊 GAUNTLET RUNNING 🥊🥊🥊 <subject> · <mode> · <budget>
```

Each round:

```
🔁 Round N · <part or subject> · significant: <count> · sha <short sha>
```

Finish, one of:

```
🏁 GAUNTLET CONVERGED · <subject> · rounds <n> · sha <short sha>
🛑 GAUNTLET ESCALATED · <subject> · open significant <count> · next: <operator picker item>
```

Helper session titles for a Gauntlet carry a gauntlet emoji (🥊), per
`docs/agent-guidance/helper-launch.md` title rules.

## 8. Ledger and formats

The round ledger is an append-only `ledger.jsonl` under the run folder, one event
per line. Its schema, finding, response, verdict and the significance definition are
in `formats.md`. The markdown log is rendered from the ledger, never typed.

## 9. Escalation, token record and control test

**Escalation.** Start each seat at the smallest sufficient tier. Move up ONE tier only on a named signal: reviewer disagreement, low adviser confidence, or a live-risk alert. Read the role brief with `arcadia role brief --role <id> --agent <codex|claude|opencode> --json`: its `escalationTier` is the ceiling, and its `launch.model` and `launch.effort` are the values to pass. Use the existing tiers only (light, standard, heavy); do not invent tier names. The apex seat runs only on a named signal or the E1 consequence test (the document drives authority, safety, production or committed dates), never by default. Record the named signal and the tier change in the ledger as an `escalation` event.

**Token record.** Record reported tokens per seat and per significant finding in the ledger (`tokens` events) and in the final metrics row. Reported is not billed. Schemas are in `formats.md`.

**Control test.** On the first few qualifying documents, run one heavy single review plus one apex whole read beside the full process, and record both. Falsification rule (numbers are estimates, to be tuned): if helpers and the process do not cut reported tokens per run by at least 30% against the normalized baseline, the efficiency claim fails; and if, in two of three documents, the full process catches no significant item the control misses, its extra cost is not justified for that class.

Nothing in this section grants merge, spend, press, messaging or credential authority. Helpers never message the operator.

## 10. Honest limits

The helper commands sketched in the source proposal (`arcadia converge ...`) do
**not** exist. Do not call them or treat them as available. Today the by-hand
method above is what applies: `mkdir`, `shasum -a 256`, `cp`, `diff -u`,
`rg`, `test -e`, `gh pr view`, and a hand-kept `ledger.jsonl`.

Provider notes (optional capabilities, not requirements):

- **Subagents**: where the runtime offers them, use them as seats. Where it does
  not, a fresh seat is a separate session the coordinator is already authorized to
  start, or the run stops at that operation boundary and says so. Never invent a
  substitute runner.
- Reviewers follow the read-only rules in `seat-briefs.md` in every runtime.
- Identity: resolve author and reviewer identity with `arcadia identity resolve`
  before any commit or posted comment (`docs/agent-guidance/git-identity.md`).

Read `docs/agent-guidance/convergence-review.md` for the short procedure page.
Grants no authority.
