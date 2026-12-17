---
arcadia: v1
type: proposal
project: arcadia
question: How should the Operator app keep every thought the operator types or says when the host or the network is out of reach?
---

# Offline capture: nothing is ever lost

Status: proposal, captured from the operator on 2026-12-17. It authorizes nothing. Only the first slice below is small enough to consider before the beta (Friday 2026-12-18).

## The operator's words

> Operator needs 80/20 "Offline Mode" functionality so that thoughts can be captured. Nothing is ever lost!

## The 80/20

The 20% that gives 80%: **whatever the operator types or says is saved on the device first, and sent when the host can be reached.** Reading old conversations, plans and boards offline is nice but secondary.

| Slice | What | Size |
|---|---|---|
| 1. Keep unsent text | Every composer saves its text to the device (`localStorage`) as the operator types, per Project and thread, and clears it only after the host confirms the send. A failed send keeps the text with a "Not sent yet. Try again" line. | small |
| 2. Outbox | When the host can't be reached, a send goes to an on-device outbox (IndexedDB) with its pictures. The header shows "2 waiting to send". The outbox sends in order when the host returns, each once (the host dedupes by a client id). | medium |
| 3. App shell offline | A service worker caches the app shell, so the app opens with no network, shows the last views it saw as "saved, not live" (Zen README §2), and accepts new thoughts into the outbox. | medium |
| 4. Voice offline | Local dictation and read-back, from [the Zen composer](../design/zen/composer.md). | large |

Rules that keep it safe: queued items are messages and ideas only. Answers to asks, approvals, merges and anything else with a gate are never queued; offline they show "Needs a connection" and stay unanswered. A queued message is sent as what it is, a message, and grants nothing.

## What exists today (checked 2026-12-17)

- The shared Draft panel (`apps/web/src/client/drafts.ts`) is live from the host and reconnects, but it has no on-device copy.
- Composers (`components/Companion.tsx`, `components/AskBox.tsx`) keep typed text only in memory. A reload or a failed send can lose it.
- No service worker, no outbox.

## Next actions

1. **Before the beta, if the operator wants it:** slice 1 alone. It is the cheapest guard for "nothing is ever lost" and touches only the composers.
2. After the beta: slices 2 and 3 together, then 4 with the Zen composer.

Revival trigger: the beta ships, or a tester reports lost text.
