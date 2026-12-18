---
arcadia: v1
type: proposal
project: arcadia
question: How should the Operator app keep every thought the operator types or says when the host or the network is out of reach?
---

# Offline capture: nothing is ever lost

Status: proposal, captured from the operator on 2026-12-17. It authorizes nothing. Slice 1 is built; the operator asked on 2026-12-18 to build the rest in order.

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
- Before slice 1, only the room's composer kept its text, in `sessionStorage` (this tab only), and it dropped the text the moment a send started. The companion, thread replies, Lab, Zen and task notes kept nothing.
- **Slice 1 built (2026-12-18):** `apps/web/src/client/keptWords.ts` keeps every composer's words in `localStorage` per key (room, companion, thread, Lab new experiment, Lab experiment, Zen "Start something", task notes). A send keeps its words apart until the host has them; if the page closes mid-send they come back in the field with a note that they may not have been sent. A failed send puts the words back with "Not sent". Pictures are not kept yet (slice 2).
- No service worker, no outbox.

## Next actions

1. Slice 1: built.
2. **Slice 2 built (2026-12-18), text only:** `client/outbox.ts` queues a coordinator message when the host can't be reached and `OutboxRunner` sends the queue in order when it can, one tab at a time; refused items stay with Send again / Remove (`components/Outbox.tsx`). Pictures don't queue yet (they are held on the host).
3. **Slice 3 built (2026-12-18):** `public/sw.js` keeps the app and the last reads, network first; offline they come back marked `x-arcadia-saved`, `client/network.ts` then counts the host as away and `components/OfflineBar.tsx` says so. Browsers run it only on https or localhost, so a phone reaching the Mac over plain http gets slices 1 and 2 only. `?offline=off` removes it from a device.
4. Next: pictures in the outbox (IndexedDB), then slice 4 with the Zen composer.

Revival trigger: the beta ships, or a tester reports lost text.
