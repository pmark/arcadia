# Voice menu: hear your options, say your choice

**Status:** design for a Lab experiment, 2026-12-18. Designed by Iris at quick
depth (no design record is kept; this file is the design). It grants no
authority and changes no gate. It builds on, and does not replace,
[the eyes-free loop](../eyes-free-loop/README.md), whose yes contract (§4) it
follows word for word.

**The operator's words (2026-12-18, Arcadia Relay project):**

> "I never use the Read Aloud buttons, and I definitely prefer to receive
> Arcadia's output as audio."

> "I want us to think about the UX for a blind user and create a Lab
> experiment where simple menus are dynamically composed and present my
> options, ready to receive my decision or choices, and listening for my input
> to be received via voice. I want this in Operator."

**Scope note.** On 2026-12-13 the operator narrowed the blind-user product goal
to a hands-free mode. This is an **experiment** in the Lab, not that product
goal coming back: it tries one shape (a spoken menu) with a blind listener as
the design target, because what works eyes-closed also works hands-busy.

## 1. The design in one sentence

**One press opens a spoken menu of what is waiting on you, numbered; you say a
number (or a word from the item); each choice opens the next small menu, until
a change is read back and waits for your yes; then Arcadia says what happened
and offers the menu again.**

```
 [press Listen]          ♪ (opening earcon)
 ◀─ "Three things need you. 1, Lab: where should the app open.
     2, PPN: check the nightly cleanup ran, your step, on your screen.
     3, MIDI Opener: ten-minute test on your phone, your step.
     Say a number."                                 🎤 listening
 "one"
 ◀─ "Lab. Where should the app open? 1, Focus: it opens on your board.
     2, Portfolio: it opens on every project. Safe pick: 1.
     Say a number, or back."                        🎤 listening
 "one"
 ◀─ "Focus, for Where should the app open. It opens on your board.
     Say yes, or cancel."                           🎤 listening
 "yes"
 ◀─ ♪done "Answered: Focus. Two things need you. 1, PPN: …"
```

(Revised after critique round 1: the first example was a merge that sends
email, answered by a plain yes; §4.6 now keeps such cards on the screen.)

## 2. Who it is for, and the bar

| Listener | How they hear | How they answer | What they never need |
|---|---|---|---|
| **Blind, VoiceOver on** (the design target) | Arcadia's own voice, with VoiceOver kept quiet over the menu (one voice at a time) | their voice; VoiceOver users can also swipe to the numbered buttons and double tap | to find a button by sight, or a Read Aloud button |
| **Hands-free** (the operator cleaning the house) | Arcadia's own voice | their voice | to look at the screen |
| **Sighted, phone in hand** | voice plus the same menu drawn as large numbered buttons | voice or tap | nothing new to learn |

**The eyes-closed bar (the experiment passes when the operator does this):**
with eyes closed and the phone face down after one press, the operator hears
what is waiting, answers one decision card, ticks one of their own Focus Board
steps, and hears "Nothing else needs you", with no look at the screen and no
second press.

## 3. What exists, and what this adds (audit of `apps/web`)

| Piece | Where | State | Used here |
|---|---|---|---|
| Plain sentences for a card, its options, the recommended one, plain words | `src/voice/sentences.ts` (`cardSentence`, `confirmSentence`) | exists | yes, as the card menu's words |
| Spoken grammar: numbers, "option one", "the recommended one", yes/cancel/repeat/help | `src/voice/grammar.ts` (`numberWord`, `optionWord`, `resolveOption`, `parse`) | exists | yes; the menu adds only "more", "back", "skip" |
| Read-back then yes, 30 s expiry, re-check at yes | `../eyes-free-loop/README.md` §4; `VoiceProvider.tsx` | exists for cards (partly: re-check at yes is to build) | the menu follows §4 and re-reads the item before acting |
| Arcadia's own voice in the browser | `POST /api/v1/speech` (`server/speech.ts`, PR 3675) | exists | yes, every sentence; the device voice if it answers 503 |
| Listening in the browser | `src/voice/speech.ts` (`SpeechRecognition`) | exists in Chrome and desktop Safari; **not on iPhone** (Zen's note) | yes where present |
| Listening on iPhone | host transcription: `ARCADIA_TRANSCRIBE_CMD` (whisper.cpp) in `server/messaging.ts` | exists for Telegram voice memos only | **missing** for the app: this adds `POST /api/v1/hear` (audio in, words out), the riskiest piece (§7) |
| What needs the operator | `cards({ open: true })` + `needsYouNow`; Focus Board steps with `kind: "you"` not done | exists | yes, as the top menu |
| Answer a card / tick a step | `answerCard`, `markStep` | exists | yes; no new verbs |
| Earcons | `speech.ts` `earcon()` | exists | yes |
| A Lab page that can read your cards | Lab pages run sandboxed (origin `null`, `server/lab.ts`) and cannot call the operator API | **conflicts** | the experiment is an app page linked from the Lab (§5.5) |

## 4. Choices made (routine; recorded why)

### 4.1 The menu is composed, not authored

Each menu is built at the moment it is spoken from live records, never from a
script:

| Menu | Items, in order | Each item is |
|---|---|---|
| **Top** ("What needs you") | open decision cards (oldest first, the most-unblocking first when known), then the operator's own Focus Board steps not done | "N, <Project>: <the card's plain sentence or title>" |
| **Card** | its options in order, then "the recommended one" | "N, <label>: <consequence>" (`cardSentence`) |
| **Step** | "1, Done: I've done it", "2, Not yet", plus "read the steps" | the step's own words |
| **Info card** (no options) | "1, Seen" | clears it, after yes |

At most **five items** are spoken; the rest is "and 4 more; say more". A menu
with one item still says its number, so "one" always works. Numbers are the
primary answer because they survive misrecognition best; a distinctive word
from the item ("ship it", "invoice") also matches through `resolveOption` and
the project matcher.

### 4.2 The mic opens only after a question

The mic opens by itself for **8 seconds** after a menu or a read-back ends,
with a rising earcon (the eyes-free loop §3.1 answer window), and never after
a result alone. One press starts the session; after that no press is needed
until the menu is empty or the operator says "stop". Silence twice in a row
ends the session with "Stopped. Press Listen to start again." No wake word, no
always-on mic.

### 4.3 Every change waits for yes

Answering a card, ticking a step and clearing an info card are changes, so
each is read back ("Ship it, for Ship the invoice emails. Ellis merges … Say
yes, or cancel.") and acts only on a whole-utterance yes within 30 s. At yes
the item is read again; if it changed elsewhere, nothing acts and Arcadia says
what it found. Reading, "more", "back", "repeat" and "help" change nothing.

### 4.4 One voice at a time

Arcadia's voice speaks; the visible menu has `aria-live="off"` while a session
runs, and each spoken sentence is also put in one polite caption line for a
deaf or muted listener. A VoiceOver user who stops the session gets the menu as
a plain list of buttons, in reading order, with the same numbers.

### 4.5 Where it lives

`#/lab/voice-menu` would open the sandboxed experiment page, which cannot read
cards. So the experiment is an app view at `#/voice-menu`, listed on the Lab
page as "Voice menu (in the app)", and reachable from the "Catch me up" corner
as a long-press later if the experiment graduates. Nothing else in the app
changes.

### 4.6 What voice may change (added after critique round 1)

A spoken yes from a phone lying face down can come from a television or another
person in the room, and a card's answer is the operator's Decision record. So
voice answers only what is safe to answer that way (`voice/menu.ts`
`cardVoice`, `stepVoice`):

| Item | By voice |
| --- | --- |
| Card with plain words, tier `routine` or `check` | Read back, then **yes** (yes, yeah, yep, yup, confirm, do it, go ahead, answer it; never ok or sure) |
| Card without plain words | Read back, then the operator says **the option's own label** ("say Hold it") |
| Card with tier `always-ask` or `never-routine`, fix-it cards, cards with no options | Listed as "on your screen", no voice action |
| Your Focus Board step with no command or link | Done, read back with "only if you really did it" and, for a plan step, "its plan's next steps can then start"; then **yes** |
| Your step with a command to paste or a link | Listed as "on your screen" |

Before any change the session re-reads the card or step; one answered
elsewhere is refused in words ("Nothing changed").

### 4.7 Listening details (added after critique round 1)

- Each page is numbered from one, so a listener says one to five; numbers are
  whole utterances. Control words (back, more, repeat, help, stop, cancel) are
  checked first; anything with a negation ("don't hold it") never matches an
  item; a word must match exactly one item on the page.
- The mic opens 400 ms after the listening earcon, records until about 0.9 s
  of quiet after speech (8 s at most), and sends nothing when no speech
  started. Whisper's silence phrases ("you", "thank you") count as nothing.
  Words that are mostly Arcadia's own last sentence are dropped as echo.
- Recordings go to `/hear` as base64 inside JSON, so they pass the same
  cross-site guard as every other write.
- The caption line is not a live region while Arcadia speaks, so a VoiceOver
  user does not hear two voices.

## 5. Interaction script (the words)

| Moment | Arcadia says | Listens? |
|---|---|---|
| Start, items waiting | "N things need you. 1, … Say a number, or say more." | yes, 8 s |
| Start, nothing waiting | "Nothing needs you right now." ♪done | no; session ends |
| Heard a number or word | the chosen item's menu | yes |
| Heard nothing | "I didn't hear anything. Say a number, or stop." | yes, once more |
| Heard no match | ♪refused "I didn't catch that. The choices are 1, …, 2, …" | yes |
| "more" | the next five | yes |
| "back" | the menu one level up | yes |
| "repeat" / "help" | the same menu / "Say a number to choose. Say back, more, repeat or stop." | yes |
| A change chosen | the read-back, "Say yes, or cancel." | yes, and 30 s expiry |
| "yes" | ♪done "<result>. <N> things left." then the top menu again | yes |
| "cancel" / "no" | "Cancelled. Nothing changed." then the menu again | yes |
| "stop" | "Stopped." | no |
| The host can't hear (iPhone, no transcriber) | "I can't listen on this device yet. Tap a number instead." | no; buttons stay |

## 6. Accessibility notes

- The single **Listen** button is first in reading order, labelled with its
  words, at least 44 pt, and announces its state ("Listening", "Speaking").
- Numbered buttons mirror the spoken menu exactly (same words, same numbers),
  so voice and screen can never disagree.
- Reduced motion: no animation but the listening ring, which becomes a static
  outline.
- Times in the operator's zone; no ids, symbols or emoji spoken.

## 7. Riskiest assumption, and its cheapest probe

**Assumption:** on iPhone Safari the page can record a few seconds of audio
after a spoken menu (no new tap), send it to the Mac and get the words back
fast enough (under about 3 s for a short answer).

**Why it is risky:** iOS lets a page record only after a user gesture, and the
microphone permission and audio session may not survive an 8 s gap or the
page's own playback.

**Host half, probed 2026-12-18:** Arcadia's own voice said "Number one. Yes."
(2 s of audio); `whisper-cli` with the `ggml-base` model on the Mac returned
"Number one, yes." three times in a row, in 3.5 s cold and 0.8 s and 0.6 s
warm. The Mac is fast enough; the phone half is unproven.

**Probe (before building the rest):** one press starts `getUserMedia` and keeps
the stream open for the whole session; after the first menu finishes playing,
record 3 s with `MediaRecorder`, POST it to `/api/v1/hear`, and time it. Pass:
the words "one" and "yes" come back right in 3 of 3 tries, each under 3 s, on
the operator's iPhone. Fail: the experiment keeps voice output on iPhone and
answers by tap there, and listens by voice only where the browser recognises
speech itself; this is recorded, not hidden.

## 8. Build slices

1. **Hear endpoint** (`server/hear.ts`): audio in, words out, through
   `ARCADIA_TRANSCRIBE_CMD` (the same transcriber as the Telegram adapter);
   503 when it isn't set. Tested with a fake transcriber.
2. **Menu composer** (`src/voice/menu.ts`, pure): cards + board → menus and
   their spoken sentences; a choice resolver over numbers and words. Unit
   tested.
3. **Session** (`views/VoiceMenu.tsx`): one Listen press, speak via
   `/speech`, listen via the browser or `/hear`, the yes contract, buttons
   mirroring the menu.
4. **Lab link**: "Voice menu (in the app)" on the Lab page.
5. **Eyes-closed test** (§2) on the operator's iPhone, after the app restarts.

## 9. Eyes-closed test script (for the operator)

0. Phone only: open the app over **HTTPS** (a tailnet `https://` address).
   Over plain `http://` a phone browser refuses the microphone, so the menu
   only speaks and asks you to tap. The Mac needs `ARCADIA_TRANSCRIBE_CMD` set
   (whisper.cpp) for listening on iPhone.
1. Have at least one open card and one of your own Focus Board steps that
   you really have done (one with nothing to paste or open).
2. Open the app on your phone, go to **Lab → Voice menu**, press **Listen**,
   put the phone face down and close your eyes.
3. Listen to the menu; say **one**; listen to the card's options; say a
   number; when asked, say **yes**.
4. Pick your board step; say **one** (Done); say **yes**. For a card read
   back with "say <its label>", say that label instead of yes.
5. Expected: you hear "Nothing else needs you", and the card and step show as
   done in the app. Anything you had to look at to finish is a failure of the
   experiment; say what it was.

## 10. Critique round 1 (independent plan critic) and what changed

Ten findings, two blocking. Outcomes:

| # | Finding | Outcome |
| --- | --- | --- |
| 1 | A plain yes could answer merge/send cards | Fixed: §4.6, label confirmation, narrowed yes, example replaced |
| 2 | Phone listening needs a secure origin; probe missed lock, earpiece, multi-turn | Partly: HTTPS added to §9 step 0; the phone probe stays open and is the eyes-closed test itself |
| 3 | Voice Done claims work and starts plan steps | Fixed: §4.6 screen-only steps, "only if you really did it", names what starts |
| 4 | Fix-it and screen-bound cards | Fixed: listed "on your screen", no Seen answer for them |
| 5 | Second yes-contract beside VoiceProvider | Open, accepted for the experiment: the menu holds its own pending change and the mic only while its session runs; extracting one shared contract waits for the experiment to earn a place in the app |
| 6 | Two voices; echo; earcon overlap | Fixed: caption not live while speaking, 400 ms delay, echo filter |
| 7 | Fixed-length recording; silence never detected | Fixed: device level meter ends on quiet; silence phrases dropped; one more try then stop |
| 8 | Grammar claim wrong (bare numbers, six, skip, back, negation) | Fixed: own resolver in `voice/menu.ts`, per-page one to five, reserved words first, negation refused, unique match |
| 9 | Recommended vs safe pick | Fixed: one word per card (safe pick when the card has plain words) |
| 10 | `/speech` only in the open Catch me up PR; build before probe | Stated: this work stacks on that PR; the build ran ahead of the phone probe by choice, since the eyes-closed test is the probe |
