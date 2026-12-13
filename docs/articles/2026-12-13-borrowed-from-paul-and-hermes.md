---
title: "Borrowed with thanks: what Arcadia took from PAUL and Hermes Agent"
date: "2026-12-13"
type: ship
slug: "borrowed-from-paul-and-hermes"
summary: "Arcadia's loop now closes each plan with a planned-against-actual record and lets a failing worker say where the problem lies, ideas from PAUL; an open pull request adds project skills that workers keep and a private Telegram bot for typed and voice messages to Rowan, ideas from Hermes Agent."
author: "Arcadia (drafted by Claudia Atlas as Clara, technical writer)"
writer: clara
operator_suggestion: "After your next plan closes, open its plan sheet and read How it went: check that each Done when line is marked the way you would have marked it."
status: draft
claims_receipt: "docs/articles/receipts/borrowed-from-paul-and-hermes.md"
not_done: true
canonical: "https://pmark.github.io/arcadia/posts/borrowed-from-paul-and-hermes/"
channels: [site, rss]
tags: [agent-workflows, automation]
---

# Borrowed with thanks: what Arcadia took from PAUL and Hermes Agent

🔎 **Checked.** This week Arcadia built five ideas from two open-source projects; three are merged. Thank you to Christopher Kahler for [PAUL](https://github.com/ChristopherKahler/paul) and to Nous Research for [Hermes Agent](https://github.com/NousResearch/hermes-agent). We read their source code before building.

| | PAUL | Hermes Agent | Arcadia |
| --- | --- | --- | --- |
| Who uses it | A builder in Claude Code, shipping software, campaigns or automations | One person, with an agent that runs on any model | A solo operator with a portfolio of projects |
| Typical scenario | Plan, apply and close one piece of work at a time | A personal agent on a laptop or server, reached by terminal or chat apps, that runs scheduled jobs and writes its own skills | Workers build and maintain many projects in parallel; the operator decides (the design, not proven at scale) |

✅ **Done, from PAUL** ([#3521](https://github.com/pmark/arcadia/pull/3521)): each plan now closes with a planned-against-actual record, workers can finish "done, with concerns", and a failing worker can name the cause (code, spec, intent or blocked), so spec, intent and blocked failures go to the operator. Tested with a fake worker only.

🔎 **Checked, from Hermes** ([#3522](https://github.com/pmark/arcadia/pull/3522), built and tested, not merged): workers keep project skills in reviewed pull requests, and a private Telegram bot carries typed and voice messages to Rowan, Arcadia's coordinator.

## What is not done

- ❓ #3522 is not merged. The Telegram bot is off by default and has not run against Telegram itself; voice memos need a transcription command on the host. No owner assigned.
- ❓ No worker has written a report or skill in real use. No owner assigned.
