---
arcadia: v1
type: proposal
project: arcadia
question: Should Arcadia offer many chat "front doors" (Discord, Slack, Telegram, GitHub Projects) into one portfolio-level Relay, and which door comes first?
---

# Front doors: many ways in, one Relay

Status: proposal, 2026-12-13. Captured from an operator discussion so the idea isn't lost. It is not a plan
to build now: the current focus is releasing the Operator app to beta testers. It authorizes nothing.

## The idea

People like to manage work from wherever they already are: tagging a coordinator in Slack, answering a
ping in a chat app, dragging a card on a GitHub board. Arcadia could meet them there. Each app would be a
two-way **front door** to the same place: one portfolio-level [Relay](relay.md) that routes a message to the
right Project and thread, then answers in the same chat. Every door reaches the same steps and keeps the
same gates. The Operator app stays the home for anything visual.

Examples: "Website: is the deploy done?", "what needs me?", or tagging `@Rowan` in a Slack channel to start or
check a task.

## The doors

| Door | Today | Notes |
|---|---|---|
| **Discord** | Outbound only: digests and PR-flow pings. | The operator already runs it, so it is the natural first two-way door. Bots can show buttons and receive voice messages. |
| **Slack** | None. | Tag Rowan in a channel to manage tasks. Add it when a team user needs it. |
| **Telegram** | Built in PR #3522 behind `ARCADIA_TELEGRAM` (off by default): text and voice memos to one Project's Rowan, transcribed on the host, read back before sending. | It offers little over Discord. Its real edges are small: a bot takes minutes to set up with no server or app registration, and a private one-to-one chat is the default. That helps pilot testers more than the operator. |
| **GitHub Projects** | Experimental board sync ([github-board-guide.md](../github-board-guide.md)). | A board is a door too: moving a card is a message. Arcadia's own records still decide what runs. |

## Answerable decisions

The most useful thing a chat door adds over phone push (ntfy, Pushover) is answering in place. A decision
ping can carry its options as buttons, and one tap answers it. Push can only send the operator to the app.

## How it would fit

The Telegram work already sits behind a generic seam, `ChatAdapter` in `apps/web/server/messaging.ts`
(poll, send, download). Each new door is one adapter; routing, read-back and gates stay shared. Two gaps
before more doors: the seam knows one Project at a time (Relay routing across Projects is needed), and it
has no buttons yet (answerable decisions need a `send` with options and a way to receive the tap).

## Suggested order, when this is picked up

1. Make Discord two-way, with answerable decision buttons.
2. Add portfolio-level routing, so one chat reaches every Project.
3. Add Slack when a team user needs it.
4. Keep Telegram as the easy-setup option for pilot testers.

Revival trigger: the Operator app beta has shipped, or a tester asks to work from a chat app.
