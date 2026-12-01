---
title: "A multi-reviewer review that runs until nothing significant is found: the Gauntlet and its model tiers"
date: "2026-11-30"
type: essay
slug: "gauntlet-multi-reviewer-review-until-nothing-significant"
summary: "How Arcadia's Gauntlet (formal name Convergence Review) works, when an agent should run it and skip it, how its cost is capped, and how it uses cheaper and stronger model tiers. Its cost-effectiveness is unproven."
author: "Arcadia (drafted by Claudia Mason as Clara, technical writer)"
writer: clara
status: draft
claims_receipt: "docs/articles/receipts/gauntlet-multi-reviewer-review-until-nothing-significant.md"
not_done: true
canonical: "https://pmark.github.io/arcadia/posts/gauntlet-multi-reviewer-review-until-nothing-significant/"
channels: [site, rss]
tags: [agent-workflows, review, cost]
---

# A multi-reviewer review that runs until nothing significant is found: the Gauntlet and its model tiers

The Gauntlet is a review procedure for AI-agent work. An author writes a document or plan, fresh reviewers read it one round at a time, and the loop ends when new reviewers find nothing significant on the same revision. Arcadia's formal name for it is Convergence Review. Its skill and guidance were merged on 2026-11-30, and the operator's Decision 0311 was answered "A" that day. The skill files still carry a banner saying they are not in force until that Decision is answered and the change is merged. Both conditions look met, but the banner has not been removed. That is my reading, not a stated fact.

Its value is not proven. The skill contains a test that can fail it: a control run, and a rule saying the efficiency claim fails if the process does not cut reported tokens per run by at least 30% against a baseline. The skill calls its own numbers estimates, and its token figures are reported counts, not billed ones. No results from that test are in the sources I read. Treat everything below as a description of a design, not a measured outcome.

## When to run it, and when not

The skill's entry rule has three parts. A mistake would be costly or hard to see, other people or agents will act on the work, and the work can be checked against sources such as files, commands and pull requests.

A full Gauntlet applies to six listed classes. They include a campaign plan before execution starts, a change that loosens a safety gate or widens agent authority, and a hard-to-reverse migration. A lighter form, with one challenger seat and a final read, covers a multi-lane build plan or a new standing procedure. The skill says to skip single-task work, routine test-only tracks, copy or visual iteration, status reports and anything cheaper to try and undo.

The skill also ties the Gauntlet to merging. When Arcadia has a doubt about a pull request, such as a review that covers an old revision, it must not ask the operator to merge. A single checkable fact goes to one fresh re-review of the exact current revision. A doubt about authority, safety, production or spend, or one that survived a re-review, goes to a full Gauntlet.

## How it works

Four seats take part. The author writes and repairs, and never approves its own work. A fresh reviewer is read-only, starts with new context each round and has not written any part of the document. A coordinator keeps the record and judges no content. An "apex" judge is conditional, described below.

Before any model reads the draft, a mechanical gate checks that cited files, commands, pull requests and Decisions exist. Then reviewers return findings. A finding is significant if acting on it as written would change a recommendation, the order of work or a dependency, an authority or safety claim, a committed date by two or more days, or a fact or mechanism that would change an action. Everything else is minor and is listed, not looped on.

The review is converged when every part has a fresh reviewer verdict and an author verdict with zero significant items on the same revision, and the last round was a whole read. Each round is logged in an append-only file. The helper commands the original proposal sketched do not exist, so today the method is run by hand.

## Keeping cost down, and the tiers

Arcadia registers three model tiers, light, standard and heavy. Its agent identities call them Swift, Mason and Atlas. For the Claude agent they map to Haiku, Sonnet and Opus. The Gauntlet's rule is to start each seat at the smallest sufficient tier and move up one tier only on a named signal: reviewer disagreement, low adviser confidence or a live-risk alert. The move is recorded in the log.

Arcadia's consultation guidance refers to a heaviest tier for the Gauntlet apex seat, "once that tier exists". It does not exist in the code, and no model is bound to it. The skill names an "apex" seat, one whole read by a judge who neither wrote nor reviewed anything in that run. It runs only when the document drives authority, safety, production or committed dates, or on a named signal, never by default. The skill says to use existing tiers only, so I infer that today such a read can use at most heavy. The skill does not say that outright.

The other cost controls are caps, all labelled estimates. They include four rounds per part, six per run, about 200,000 tokens per reviewer round, about 1.0 million per run excluding the apex, about 250,000 for the apex read and about 60 minutes. At a cap the run stops, records open items and goes to the closing step.

## A hypothetical walk-through

This example is invented. A pull request would loosen a safety gate, which is a full-Gauntlet class and an apex-eligible one. The coordinator prints the start banner naming the mode and reason. A mechanical check finds one cited file path wrong, and the author fixes it before any model reads. Round 1: reviewer A, on the light tier, reports three significant findings. Reviewer B disagrees with one of them. That disagreement is a named signal, so the coordinator moves that seat up one tier to standard and logs it. The author verifies each finding against the code, accepts two and rebuts one with evidence. Round 2 finds one significant item. Round 3 finds none, and a fresh reviewer then reads every part in full and also finds none. Because the change loosens a safety gate, an apex judge reads once. The run ends as converged, with the open minor items listed.

## Why not always run it

A full run is capped near a million reported tokens, and the Decision itself says it costs more tokens and slows doubtful pull requests. The Gauntlet also grants no authority. It does not merge, spend or deploy, and it does not replace the independent review and checks that already gate a merge. The skill says never to run one for something cheaper to try and undo.

## What is not done

No control run results exist in the sources I read, so the 30% test is unanswered. The caps are untuned. The helper commands do not exist. The heavier tier the guidance mentions is not built.

One suggestion: when the first control run is recorded, publish the reported tokens and the number of significant items each approach found, so a reader can see whether the Gauntlet earned its cost.
