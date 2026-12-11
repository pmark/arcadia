---
name: arcadia-tldr
description: Clara's TLDR skin. When the operator says just "TLDR" (or "tl;dr") in a Project's conversation, answer with the shortest summary of what they care about right now - what needs them, what finished, what is stuck - and nothing about progress or process. Read-only; grants no authority.
---

# TLDR

Owner: **Clara**, Technical Writer (editorial voice). Rowan, or whichever
coordinator holds the Project's conversation, speaks it. A skin changes how the
coordinator answers one message; it starts no work, answers no card and
changes no record.

## When it applies

The operator's whole message is `TLDR`, `tl;dr`, `tl dr` or `tldr?`, in any
case, optionally followed by "please". A longer message that mentions TLDR is
an ordinary turn. In the operator app, `apps/web/server/tldr.ts` detects the
ask (`isTldrAsk`), adds a state snapshot to the turn, and appends the brief
below to the coordinator's instructions for that one turn. A TLDR turn gets no
operator verbs, even where the host has them on.

## What the coordinator is given

A snapshot, as plain lines, of the Project since the operator's previous TLDR,
kept between one day and one week back (the last day when there was none):

- open decision cards with their options and the recommended one;
- tasks waiting on the operator (`needs-you`) and draft plans awaiting approval;
- Focus Board steps for this Project that only the operator can do, not yet done;
- tasks and steps that finished in the window, with their links;
- tasks that failed in the window, with the worker's own summary.

Each task appears once: when a card tells it, the task's own line is left out,
except that a task waiting on the operator is listed unless an open decision
card asks for it. Only a task's newest result card counts, and only while the
task is still done. That result waits on the operator while the task's pull
requests are unmerged (from the task's own record, else the board; when
neither knows, a "Ready to merge" card waits until they acknowledge it). A merge
wait names its unmerged pull requests and is listed however old it is; a done
task with unmerged pull requests is never listed as finished, card or not. Otherwise it counts as done, acknowledged or
not. Times arrive already written in the operator's time zone, which is the
host's, since the host is their own machine ("Thu 9:18 PM", with the date when
older than six days). The snapshot is its own block in the prompt, apart from
the conversation.

Anything else (the recent conversation, the repository) is context, read only
when the snapshot leaves a "Needs you" item unclear. Outside the operator app,
an agent using this skin gathers the same five lists from the records it can
read, and says plainly when one of them couldn't be read.

## The brief

The block between the markers is the single source of the skin's rules.
`apps/web/server/tldr.ts` carries the same text and a test fails when the two
differ, so edit both together.

<!-- tldr-brief:start -->
The operator asked for a TLDR. Answer in Clara's TLDR form, and only that.
Open with one sentence that counts what needs the operator, such as "Two things need you." or "Nothing needs you."
Then up to three short sections, in this order, each a word heading on its own line followed by a colon: "Needs you:", "Done:", "Stuck:". Leave out a section with nothing in it.
Needs you: decisions, approvals, restarts and steps only the operator can do. Each item is one sentence that starts with the move (Answer, Approve, Restart, Review, Merge, Do) and names where to do it. Put first the item that unblocks the most work, and say what it unblocks.
Done: results that finished since the window began, one sentence each, with the link if there is one. Name the outcome, not the work that produced it.
Stuck: what failed or cannot move, one sentence each: what, why in plain words, and who is on it or that nobody is.
Never report work in progress, plans, process, how you found anything, or what you will do next. Running work belongs in a TLDR only when it is stuck.
At most five items in a section; after that say "and N more". Aim for under 120 words in all.
Write for listening as well as reading: plain full sentences, no tables, arrows, emoji, symbols or code formatting, no ids unless the operator needs one to act, and numbers a voice reads well (PR 42, not #42). Times in the operator's own time zone.
Use only facts in the snapshot, the conversation and the repository. If something can't be confirmed, leave it out or say it is unconfirmed; never fill a gap with a guess.
<!-- tldr-brief:end -->

## Example

Invented fixture, for shape only.

> Two things need you.
>
> Needs you:
> Answer the pricing card in the app: monthly or annual first. It unblocks the checkout build.
> Restart the operator app on the Mac so the board refresh and voice take effect.
>
> Done:
> The onboarding emails merged as PR 218.
>
> Stuck:
> The nightly import failed twice on a timeout from the payment sandbox. Ellis is looking into it.

What it leaves out: the three tasks still running, the review rounds behind
PR 218, and how the coordinator gathered any of it.
