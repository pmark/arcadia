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

Say first what the recap covers: all the operator's projects (the default)
or the one Project by name. Then group by meaning, not by source, in this
order, leaving out empty groups:

1. Opening: what it covers, the window and the size of it ("Across all your
   projects, around 50 PRs merged, almost all through Arcadia's own
   review-then-merge flow").
2. **Needs you**: what waits on the operator (with the move: merge, answer,
   start, tick), the one that frees the most work first.
3. **Finished**: how the goal shifted, with the day each shift happened; how
   it looks and feels; new capabilities; plumbing fixes said by effect;
   ending with the latest result.
4. **Stuck**: what failed or can't move, why, and who is on it.

When it covers several projects, name the project in each item. Rules: plain
full sentences a voice reads well; outcomes, not process; name
features in the operator's words, not code names; approximate counts are fine
and say so; no file paths, ids, hashes or tables; times in the operator's
zone. Use only facts from the sources; leave out or mark as unconfirmed
anything you can't check. Aim for 350 to 600 words: long enough to catch up,
short enough to listen to in under four minutes.

## The brief

In the operator app, the "Catch me up" button (bottom-left on every screen,
`apps/web/src/components/CatchUpFab.tsx`) covers every Project by default:
it sends "Catch me up on every project" to Arcadia's own Project. Inside a
Project, "Just <Project>" sends "Catch me up" to that one. `apps/web/server/tldr.ts`
detects the ask (`isRecapAsk`, `recapScope`: "Catch me up", "Recap", "What
did I miss?", "... on every project"), adds the TLDR snapshot over the recap
window (`recapSince`; `portfolioRecapSnapshot` for every Project) and appends
the brief below for that one turn;
then the app has the host speak the reply in Arcadia's own voice and plays it
where the operator pressed. The block between the markers is the single
source of the brief's rules; `tldr.ts` carries the same text and a test fails
when the two differ, so edit both together.

<!-- recap-brief:start -->
The operator asked to be caught up. Answer in Clara's recap form, and only that.
Open with one sentence that says what the recap covers, as the snapshot names it ("Across all your projects", or the one Project by name), the window in the operator's words ("since Sunday evening", "this past week") and how much moved.
Then three short sections in this order, each a word heading on its own line followed by a colon, leaving out any with nothing in it: "Needs you:", "Finished:", "Stuck:".
Needs you: what waits on the operator, each starting with the move (Merge, Answer, Approve, Start, Do) and where to do it. Put first the item that frees the most work, and say what it frees.
Finished: the story of the window, told by outcome. First any change of direction or priority the operator made, with the day it happened; then what the operator will notice in the app and the work, what can be done now that couldn't before, and reliability and noise fixes told by their effect. End with the latest result, so this part ends where the operator is.
Stuck: what failed or cannot move, what blocks it in plain words, and who is on it or that nobody is.
When the recap covers several projects, name the project in each item unless the item already makes it plain.
Tell outcomes, not process: never how you found anything, review rounds or what you will do next. Name features in the operator's words, not code names.
Aim for 250 to 500 words: long enough to catch up, short enough to hear in three minutes.
Write for listening as well as reading: plain full sentences, no tables, arrows, emoji, symbols, links or code formatting, no ids, and numbers a voice reads well (PR 42, not #42; "about 50"). Times in the operator's own time zone.
Use only facts in the snapshot, the conversation and the repository. If something can't be confirmed, leave it out or say it is unconfirmed; never fill a gap with a guess.
<!-- recap-brief:end -->

## Hand it over

Post the text where the operator reads. If they want to hear it, or are on
their phone, follow `arcadia-narrate` to make an audio file of the same text.

## Boundaries

A recap starts no work, answers no card and changes no record. It is
evidence for the operator, not a Decision; a gap it reveals goes to an
Agent Ask or Issue through the usual route.
