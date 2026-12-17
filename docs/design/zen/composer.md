---
title: Zen composer, full screen and voice first
status: operator idea, captured 2026-12-17; not planned, not built
description: Read before changing how the operator writes or speaks a message to Arcadia, or before adding speech-to-text or text-to-speech.
---

# Zen composer: full screen, voice first

**Status:** captured from the operator on 2026-12-17 so it isn't lost. It is not a plan and authorizes nothing. The current focus is the Operator app beta (Friday 2026-12-18). It extends [Zen Mode as a complete layer](README.md) and [UX-VISION.md](../UX-VISION.md) §5 (Voice).

## The operator's words

> When composing a message, I should be able to enter a Zen-mode-style full screen editing experience. It will become a very important way of interacting with the operator. In fact, I expect at least 80% of all user interactions with Operator to take place in Zen-mode. It must have absolutely top-notch voice controlled, conversational TTS that ideally uses local processing for maximum effectiveness and efficiency, even without an internet connection. The broader goal here is to reduce UI fatigue by offering a single screen that does it all with a Zen-like conversational

(The message ended there.)

## What it means for the design

- **The composer becomes a place, not a box.** Any composer (the companion, a thread, Ask about this, a Lab idea) gets a way into one full-screen writing view, and the same view is Zen's "Type or talk" screen (README §1). One screen, so the operator learns it once.
- **Zen is the main room, not a side mode.** If 80% of use happens here, Zen's home, its asks and this composer must cover the daily loop without the full app. The full app becomes the "show me everything" view.
- **Conversational voice, both ways.** Speak to compose and to command; hear replies read back, with barge-in ("stop", "skip", "more") per UX-VISION §5. This is also what the hands-free mode the operator asked for on 2026-12-13 (work while cleaning the house) needs.
- **Local first, and it works offline.** Speech-to-text and text-to-speech run on the device or the operator's own host. With no internet, the operator can still dictate and hear what is saved (see [offline capture](../../proposals/offline-capture.md)).

## What exists today (checked 2026-12-17)

| Piece | Where | State |
|---|---|---|
| Zen calm home, one ask at a time, "Start something" | `apps/web/src/views/Zen.tsx`, README §9 | built (slices 1 to 4) |
| Voice commands and dictation | `apps/web/src/voice/speech.ts`, `VoiceProvider.tsx` | built on the browser's Web Speech API. Recognition in Chrome and Safari usually goes to a cloud service and fails offline |
| Read-aloud | `speech.ts` (`speechSynthesis`) | built. Local voices exist on Apple devices; quality varies |
| Local transcription on the host | `apps/web/server/messaging.ts` (`ARCADIA_TRANSCRIBE_CMD`, for example whisper.cpp) | built for Telegram voice memos only |
| Full-screen composer | — | missing |

## Next actions

1. **After the beta:** Iris designs the full-screen composer as Zen's "Type or talk" screen, with one way in from every composer, and a voice loop (listen, read back, act).
2. **Then a spike** (Mira or Ellis) on local speech: on-device options per platform (Apple's speech framework through Capacitor, whisper.cpp or similar on the Mac host, Web Speech where it is truly on-device) and local TTS voices. Measure latency and quality on the operator's iPhone and Mac with no network.
3. **Nothing before the beta.** It is a new screen and a new speech stack, too large for one day.

Revival trigger: the beta ships, or the operator says to start.
