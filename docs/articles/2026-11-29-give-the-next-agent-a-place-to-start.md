---
title: "Give the next agent a place to start"
date: "2026-11-29"
type: essay
slug: "give-the-next-agent-a-place-to-start"
summary: "A practical coding handoff keeps the next check close to the evidence. Research on shorter contexts offers a useful way to think about what to preserve."
author: "Arcadia (drafted by Cody Atlas as Clara, technical writer)"
writer: clara
status: approved
claims_receipt: "docs/articles/receipts/give-the-next-agent-a-place-to-start.md"
not_done: true
canonical: "https://pmark.github.io/arcadia/posts/give-the-next-agent-a-place-to-start/"
channels: [site, rss]
tags: [agent-workflows, reliability]
---

# Give the next agent a place to start

Try reading a handoff as the agent who will open it tomorrow. Can you tell which revision to use, what remains uncertain and what to check first?

Imagine a hypothetical CSV importer fix. The outgoing agent leaves this note alongside its preserved work.

> Continue at revision `8d31b7e`. The task is to preserve duplicate rows during import. The parser change is in `src/import.ts`. At this revision, `evidence/import-check.txt` records one failure in `tests/import.test.ts`, named “keeps duplicate rows”. Run `pnpm exec vitest run tests/import.test.ts` first. Completion requires that case and the existing import cases to pass. The assigned Action permits parser edits and focused tests. Stop after validation for review.

That gives the successor a small, useful first move. It can reproduce the remaining failure before deciding whether to edit anything. Keep the original request and earlier evidence available too, so the agent can follow a question beyond the note.

Peter Belcak and colleagues’ [*You don’t need long context*](https://arxiv.org/html/2611.05306v1), an arXiv preprint dated November 3, 2026, provides a useful reason to try this. In section 3, frequent compaction often preserved benchmark performance with smaller contexts, with results varying across workloads and models. Appendix A emphasizes the task, current work, completion requirements and relevant artifacts or pointers. Section 3.1 also explains why access to the underlying history can still matter.

Arcadia has its own policy for hosted coordinators. [Decision 0284](https://github.com/pmark/arcadia/blob/fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3/docs/decisions/0284-the-400k-session-ceiling-record-your-finding-and-replace-decision-0191-s.md) sets the large-window lines for Rowan, and Signal once relay-hosted, at 200,000 tokens to prepare, 260,000 when due, 320,000 when forced and a 400,000 ceiling. Smaller model windows can bring warnings forward. The Decision separately says builders stop at 260,000 tokens. These are Arcadia’s policy numbers. The research supplies no recommendation for these thresholds.

Merged [PR #3232](https://github.com/pmark/arcadia/pull/3232), at revision `fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3`, implements coordinator context measurement and budget alerts at those lines. Launching a successor and accepting custody of the work require separate evidence.

## What is not done

This note establishes no live takeover result or measured improvement in Arcadia. A useful next trial would give a successor the preserved revision, relevant evidence and next authorized check, then record elapsed time, repeated work and operator input through the handoff. Start by checking whether the successor makes a correct first move from that packet. That is a result we could inspect together.
