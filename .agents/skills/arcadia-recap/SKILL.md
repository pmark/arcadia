---
name: arcadia-recap
description: Clara's recap. Write a detailed, plain-language account of what just happened, set against what has been happening over the past week or since the operator was last active, so they can catch up by reading or listening. Use when the operator asks "what happened", "catch me up", "recap", "weekly summary", "what's been going on", or wants a longer account than a TLDR. Read-only; grants no authority.
---

# Recap

Owner: **Clara**, Technical Writer (editorial voice). The coordinator holding
the operator's conversation speaks it. A recap is the long sibling of
`arcadia-tldr`: a TLDR says only what needs the operator now; a recap tells
the story, with the current moment as its last chapter.

First proven 2026-12-18: the week of Dec 13 to 18, written in a Claude Project
from its threads and memory, then narrated with `arcadia-narrate`.

## Window

From the operator's last activity, or the past seven days, whichever is
longer, up to now. Say the window in the first sentence in the operator's
time zone ("Sunday December 13 through tonight"). If "just now" matters (a
result that landed minutes ago), it closes the recap.

## Gather (read-only)

Use what the host can read, and say plainly when a source couldn't be read.

1. **Work that moved:** threads, tasks, sessions or Actions active in the
   window, with their pull requests and whether each merged, is open or
   waits on the operator. In Arcadia: the loop state (plans, tasks, cards,
   Focus Board, merged PRs, `gh pr list --state merged --search "merged:>=DATE"`).
   In a Claude Project: list the project's threads since the window began.
2. **Decisions and direction:** Decisions, operator answers and project
   memory notes dated in the window, especially goal or priority shifts.
3. **What waits:** open decision cards, merges waiting on the operator,
   blocked plans, and what is being worked on right now that is stuck.
4. **The repository** (`docs/`, `DESIGN.md`, strategy) only to confirm or
   explain something above.

## Write

Group by meaning, not by source, in this order, leaving out empty groups:

1. Opening: the window and the size of it ("Around 50 PRs merged, almost all
   through Arcadia's own review-then-merge flow").
2. **How the goal shifted**, with the day each shift happened.
3. **How it looks and feels**: app and UX changes the operator will notice.
4. **New capabilities**: things that can be done now that couldn't before.
5. **Plumbing fixes**: reliability, deploy and noise fixes, said by effect.
6. **Still open**: first what waits on the operator (with the move: merge,
   answer, start, tick), then the top problem being worked on, then ideas
   that are docs only.

Rules: plain full sentences a voice reads well; outcomes, not process; name
features in the operator's words, not code names; approximate counts are fine
and say so; no file paths, ids, hashes or tables; times in the operator's
zone. Use only facts from the sources; leave out or mark as unconfirmed
anything you can't check. Aim for 350 to 600 words: long enough to catch up,
short enough to listen to in under four minutes.

## Hand it over

Post the text where the operator reads. If they want to hear it, or are on
their phone, follow `arcadia-narrate` to make an audio file of the same text.

## Boundaries

A recap starts no work, answers no card and changes no record. It is
evidence for the operator, not a Decision; a gap it reveals goes to an
Agent Ask or Issue through the usual route.
