---
title: Zen composer, full screen and voice first
status: first version built 2026-12-18
description: Read before changing how the operator writes or speaks a message to Arcadia, or before adding speech-to-text or text-to-speech.
---

# Zen composer: full screen, voice first

**Status:** captured from the operator on 2026-12-17; on 2026-12-18 the operator said to start building, and a first version is built (see "What is built" below). It extends [Zen Mode as a complete layer](README.md) and [UX-VISION.md](../UX-VISION.md) §5 (Voice).

## The operator's words

> When composing a message, I should be able to enter a Zen-mode-style full screen editing experience. It will become a very important way of interacting with the operator. In fact, I expect at least 80% of all user interactions with Operator to take place in Zen-mode. It must have absolutely top-notch voice controlled, conversational TTS that ideally uses local processing for maximum effectiveness and efficiency, even without an internet connection. The broader goal here is to reduce UI fatigue by offering a single screen that does it all with a Zen-like conversational

(The message ended there.)

## What it means for the design

- **The composer becomes a place, not a box.** Any composer (the companion, a thread, Ask about this, a Lab idea) gets a way into one full-screen writing view, and the same view is Zen's "Type or talk" screen (README §1). One screen, so the operator learns it once.
- **Zen is the main room, not a side mode.** If 80% of use happens here, Zen's home, its asks and this composer must cover the daily loop without the full app. The full app becomes the "show me everything" view.
- **Conversational voice, both ways.** Speak to compose and to command; hear replies read back, with barge-in ("stop", "skip", "more") per UX-VISION §5. This is also what the hands-free mode the operator asked for on 2026-12-13 (work while cleaning the house) needs.
- **Local first, and it works offline.** Speech-to-text and text-to-speech run on the device or the operator's own host. With no internet, the operator can still dictate and hear what is saved (see [offline capture](../../proposals/offline-capture.md)).

## What is built (2026-12-18)

| Piece | Where | State |
|---|---|---|
| Full-screen composer | `apps/web/src/components/ZenComposer.tsx` | built. "Write full screen" on every AskBox composer (room, companion, thread replies) opens it; it writes into the same kept draft, so nothing typed is lost |
| Voice dictation loop | `ZenComposer.tsx`, `voice/zenDictation.ts` | built. Talk keeps listening until "stop". Whole-phrase commands: "send", "read it back", "scratch that", "clear", "new line", "new paragraph", "stop", "close"; anything else is words |
| On-device recognition | `voice/speech.ts` (`localRecognition`, `installLocalRecognition`, `listenOnce({ local })`) | built where the browser offers it (Chrome's `processLocally`). The composer says "Listening on this device; works offline." when it is on, and offers "Use offline voice" to download the language pack. Elsewhere it falls back to the browser's normal (usually cloud) recognition |
| Spoken replies | `speech.ts` `speak()` prefers a local voice (`voice.localService`) | built. "Speak replies" (kept per browser) reads the reply aloud, then listening resumes |
| Zen calm home, one ask at a time, "Start something" | `apps/web/src/views/Zen.tsx`, README §9 | built earlier (slices 1 to 4) |
| Local transcription on the host | `apps/web/server/messaging.ts` (`ARCADIA_TRANSCRIBE_CMD`) | Telegram voice memos only |

Keys: Esc closes, Cmd or Ctrl+Enter sends.

## Next actions

1. **Try it on the operator's devices** (Mac Chrome, iPhone Safari) with the network off. Safari has no on-device Web Speech switch, so the iPhone will need the native speech framework through Capacitor.
2. **Host speech as the fallback:** route dictation to the host's `ARCADIA_TRANSCRIBE_CMD` (whisper.cpp) when the browser can't listen on the device.
3. **Barge-in while speaking** ("stop", "skip", "more") per UX-VISION §5, and a Zen "Start something" entry into the same screen.
