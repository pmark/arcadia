# The eyes-free loop: hear, answer, start, add, by voice

**Status:** design, 2026-12-13; partly built since. §2 lists what is built. It grants no authority and changes no gate. Designed by Iris for the plan "Voice-first, screen-reader-first operator app" (module `operator-app`), at quick depth: no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md) and [UX-VISION.md](../UX-VISION.md) §3–§6. Where this file is stricter than UX-VISION §3.9, the plan's rule wins (§4).

**The plan's bar, word for word:** "The operator runs a full day's loop with VoiceOver on and eyes closed: hears what needs him, answers cards, starts a plan and adds tasks, with no agent touch." And: "Every spoken command that changes anything is read back and waits for a spoken yes." Out of scope: wake words, always-on listening, any new authority for the coordinator.

**Who it is for.** On 2026-12-13 the operator narrowed UX-VISION from blind operators to a *hands-free mode*: "a mostly hands free voice operation mode that would allow me to, for example, clean my house while maintaining a development flow state." The plan still names VoiceOver. So this design serves two listeners with one grammar:

| Listener | Hands | Eyes | Who speaks the words |
|---|---|---|---|
| **Hands-free** (the house-cleaning operator) | busy | elsewhere | Arcadia's own voice (speech synthesis) |
| **VoiceOver** (eyes closed, phone in hand) | free for gestures | closed | VoiceOver, through the live region; Arcadia's voice is off so nothing is said twice |

## 1. The design in one sentence

**Every spoken change is a two-beat exchange — Arcadia reads back exactly what it will do, then waits for "yes" — and every flow is built from four sentences: what needs you, the question, the read-back and the result.**

```
 you ─▶ "add a task to PPN: PDF export"
        ◀─ READ-BACK  "Add a task to PPN: PDF export. It goes in the Inbox,
                       which still needs your approval. Say yes, or cancel."
 you ─▶ "yes"
        ◀─ RESULT     ♪done  "Added to PPN: PDF export."
```

Reading, summaries, navigation, "repeat", "help" and "stop" change nothing, so they never wait for yes. Everything else does, with no exceptions (§4).

## 2. What exists today (audit of `apps/web/src/voice/`)

| Piece | File | State | Meets the bar? |
|---|---|---|---|
| Grammar over the operator verbs | `grammar.ts` | built: "what needs me", "answer A" (or option 1), "start the <name> plan" / "start plan" (the room's only draft), "add a task to <project>: …" from anywhere | partly: "new plan for", "read the draft" and "option N because" are still to build |
| Plain sentences (portfolio, card, route, project, thread) | `sentences.ts` | built | yes, reused as is |
| Read-back + yes for answer, add task, start plan, tell, reply, "not a command, send it?" | `VoiceProvider.tsx` (`propose`, `pending`, `confirm`) | built; "no" or "cancel" says "Cancelled. Nothing changed." | yes |
| Pause, resume, seen, move message, new thread, undo | `VoiceProvider.tsx` | built, **act at once** with undo | **no**: they change things without a yes |
| Pending "yes" | `VoiceProvider.tsx` | built; **silence cancels**: a talk turn that hears no words, or 30 s (`YES_WINDOW`) after the read-back ends; not yet re-checked at yes | partly: re-check at yes (§4.5) is to build |
| Talk trigger | Alt+V, the dock's Talk button | built, push-to-talk | **no** for hands-free: needs a hand on a key or the screen |
| Push-to-talk message to the coordinator | the Talk button in every composer (`AskBox.tsx`, `holdToTalk.ts`) | built: hold to speak, let go to send; a tap, key press or VoiceOver double tap latches and the next press sends. The words are said back ("Sending to Rowan: …") as they go; like the Send button, it doesn't wait for yes. With voice on and read-aloud on, the reply is spoken (`talk.tsx`) | yes for talking to the coordinator; a message asks, it changes no record by itself |
| Who speaks | the `readBack` setting; VoiceDock's polite live region speaks only when `readBack` is off | built | yes in mechanism; mislabelled for this use (§6) |
| Earcons | `speech.ts` `earcon()` (heard, done, refused, notice) | built | yes; vibration is absent on iPhone Safari |
| Start a plan | `grammar.ts` `start-plan`, `sentences.ts` `planStartSentence`/`planStartResult` | built: read back with the step that starts and who works it; `startPlan` on yes | yes |
| Read a draft plan, ask for a new plan | — | **missing** | **no** |
| Automated accessibility check in the app's tests | — | **missing** (no axe in `apps/web`) | **no** (plan line 3) |

## 3. Choices made

### 3.1 How talking starts without hands (no wake word, no always-on mic)

| Option | Hands-free? | Within scope? | Verdict |
|---|---|---|---|
| A. Push-to-talk only (today) | no: a hand on Alt+V or the screen | yes | kept as one trigger, not enough |
| B. Wake word | yes | **no**, out of scope | rejected |
| C. **One press on any trigger, plus a short answer window after Arcadia asks** | mostly: one press of a headset button starts a turn; "yes" needs no press | yes: the mic opens only after a press or after Arcadia asked a question, and the indicator shows it | **chosen** |

The **talk triggers**, in the order each platform supports them:

| Trigger | Platform | Status |
|---|---|---|
| AirPods or headset button (play/pause) | iOS app (stage 4, native audio session) | the target for a full hands-free day |
| VoiceOver Magic Tap (two-finger double tap) | iOS app | the VoiceOver user's one gesture to talk |
| Media-key handler while the page holds a silent audio session | web (Safari, Chrome) | **unproven**, the riskiest assumption (§9) |
| The Talk button, labelled "Talk" | web and app | built; its place first in reading order is to check in slice 5 |
| Alt+V | keyboard | built |

The **answer window**: when Arcadia ends a sentence that asks for an answer ("Say yes, or cancel"; "Which project?"), the mic opens by itself for **8 seconds**, after a rising "listening" earcon and with the listening indicator lit. It closes at the first utterance, on silence, or on "stop". It never opens after a summary or a result, so the mic is never open without either the operator's press or Arcadia's question just before it. A setting turns it off; it is on in hands-free mode.

### 3.2 Who confirms what

| Option | Verdict | Why |
|---|---|---|
| A. **Read-back + spoken yes for every change** | **chosen** | It is the plan's rule. Eyes elsewhere cannot see an undo offer, so acting first and offering undo fails the hands-free listener. |
| B. Reversible acts at once with undo (UX-VISION §3.9 today) | rejected for voice | Breaks the plan's rule for pause, seen and moving a message. Undo stays after the result, and undo is itself a change, so it is read back too. |
| C. Name the option instead of "yes" for irreversible acts | folded into A | The read-back always names the option and the object ("Option 2, Ship it"), so "yes" confirms named words. Asking for the name again doubles the talking for no new safety. |

UX-VISION §3.9 should be updated to say: by voice, every change is read back and waits for yes; undo is offered after.

### 3.3 How Arcadia tells you something needs you

| Option | Verdict |
|---|---|
| A. Speak each new card as it arrives | rejected: speaking unprompted is reserved for the interrupt level (UX-VISION §3.7), and a card read mid-sentence while you're vacuuming is lost anyway |
| B. **A "needs you" earcon (+ a tap on the phone where the platform allows), then silence until you ask** | **chosen**: one sound, one press, "what needs me?" |
| C. A periodic spoken digest | parked; revive if the day-long test shows cards waiting more than 30 minutes after their earcon |

## 4. The yes contract (applies to every flow)

1. **Read-back first.** A changing command never acts. It creates one *pending* action with an id and speaks one read-back: verb, object, the operator's own words in quotes as heard, where it lands, what it costs or starts, then "Say yes, or cancel."
2. **One pending at a time.** A new changing command replaces it, and its read-back starts "Instead: …". Any non-changing command ("repeat", "read the card") keeps it.
3. **"Yes" is a whole utterance.** Only `yes, yeah, yep, confirm, do it, go ahead, send it, answer it` on their own. "OK" and "sure" are dropped from the yes list in hands-free mode, because they are what people say to someone else in the room.
4. **It expires.** A pending action lasts 30 seconds after its read-back ends. A later "yes" gets: "That expired, nothing changed. Say it again." with the refused earcon.
5. **Checked again at yes.** Before acting, the object is re-read. If it changed (the card was answered on another device, the plan started, the project paused), nothing acts and Arcadia says what it found: "That card was already answered on your iPad: Ship it. Nothing changed."
6. **The result is spoken, with its earcon.** ♪done and one sentence of what happened, ending with what is next ("Two cards left."), or ♪refused and the plain reason.
7. **Undo is a change.** "Undo" reads back what it will reverse and waits for yes.
8. **Same for typed commands.** The command line takes the same path, so the record is the same either way.
9. **The seal says how.** An answer by voice records "by voice on <device>" (today it is the note "Answered by voice"; UX-VISION §8.6 asks for a field).

## 5. The four flows

Each flow is a script. **RB** is the read-back. **YES** is the confirmation it waits for. **R** is the result. ♪ marks an earcon; each has a visual twin in the caption strip (§7).

### Flow 1 — Hear what needs you

```
 ♪needs-you  (a new card arrived; nothing spoken)
 [press]  "what needs me?"
 ◀─ "Two things need you. First, in PPN: ship the invoice emails.
     Four projects: one needs you, two working, one paused.
     Say read the card to hear it."
 "read the card"
 ◀─ "PPN. Ship the invoice emails? Option 1, Ship it: Ellis merges the PR
     and emails go out on Monday. Option 2, Hold: nothing ships; Ellis waits.
     Recommended: option 1."        (the answer window opens: 8 s)
```

- **Read-back and confirmation: none needed.** Nothing changes. This flow only reads (`portfolioSummary`, `cardSentence`, both built).
- The first card heard becomes the **focused card**, so "option one", "next card" and "this" refer to it on every device.
- Also: "how is PPN?" (built) gives the Project's route in words. "Seen" on a card with no options clears it, so it is a change: **RB** "Clear: Weekly report is ready. Say yes, or cancel." **YES** "yes". **R** "♪done Cleared. Nothing else needs you."

### Flow 2 — Answer a card

```
 "option one"            (or "the recommended one", or "ship it")
 ◀─ RB  "Option 1, Ship it. Ellis merges the PR and emails go out on
         Monday. Say yes to answer, or cancel."      (window: 8 s)
 "yes"
 ◀─ R   ♪done "Answered: Ship it. One card left. Say next card to hear it."
```

- **Read-back:** the option's number, label and consequence (`confirmSentence`, built).
- **Confirmation:** a spoken yes within 30 s; re-checked against the card at yes (§4.5).
- No match: ♪refused "I couldn't match that. The options are 1, Ship it; 2, Hold."
- A card with **plain words** (`card.plain`) reads its sentence, the facts and the safe pick first; the read-back is the same.
- **Notes by voice:** "option two, because the copy isn't final" → **RB** "Option 2, Hold, with your note: because the copy isn't final. …" The words after "because" become the answer's note. (New in the grammar.)

### Flow 3 — Start a plan

Two ways in. Both end with the same verb, `startPlan`, which approves the plan and launches its next ready step, unless a rail (OFF, pause, caps, spend) holds it.

**3a. Start a plan that already exists** (a draft Rowan wrote, or an approved one waiting):

```
 "start the billing plan"           (or "start it" with a plan focused)
 ◀─ RB  "Start Billing in PPN. This approves it and starts its first step,
         PDF export, now. Ellis will work on it. 4 steps. Say yes, or cancel."
 "yes"
 ◀─ R   ♪done "Started Billing. Ellis is on PDF export."
   or   ♪refused "Billing is approved, but PPN is paused, so nothing
         started. Say resume PPN to let it start."   (from PlanStart.note)
```

- **Read-back:** plan title, Project, "approves it" (only if it is a draft), the step that will start and who works it, the step count.
- **Confirmation:** spoken yes; re-checked at yes (§4.5): if the plan started meanwhile, "Billing is already running. Nothing changed."
- Names resolve like Projects (title, prefix, initials) within the current Project, then across the portfolio; two equal matches ask "Which one: Billing in PPN, or Billing in Rebuster?"

**3b. Ask for a new plan by voice.** Dictating a plan's outcome, criteria and steps into fields is the wrong shape for ears. The operator says the goal; Rowan drafts it through the existing `draft_plan` (which starts nothing); the operator hears the draft and starts it with 3a.

```
 "new plan for PPN: let patients pay invoices online"
 ◀─ RB  "Ask Rowan in PPN to draft a plan: “let patients pay invoices
         online”. A draft starts nothing. Say yes, or cancel."
 "yes"
 ◀─ R   ♪done "Sent. Rowan is drafting it; you'll hear the needs-you
         sound when it's ready."
   … later …  ♪needs-you
 "read the draft"
 ◀─ "Draft plan in PPN: Online payments. Outcome: patients pay an invoice
     from its email. 3 steps: 1, Payment link on invoices, Ellis.
     2, Stripe checkout page, Ellis. 3, Mark paid on webhook, Ellis.
     Say start the plan, or tell Rowan what to change."
```

- **Read-back:** the operator's goal in quotes as heard and the Project; the promise that a draft starts nothing.
- **Confirmation:** spoken yes. This sends a message, which is a change (the same pending kind as "tell Rowan", built).
- Changes go by conversation: "tell Rowan make step 2 come first" (built, with its own read-back).
- Needs: Rowan's draft arriving as a needs-you signal for the operator (a card or a thread mark). If the loop doesn't raise one for a fresh draft, the build adds one; it grants nothing because the draft still needs the operator's Start.

### Flow 4 — Add a task

```
 "add a task to PPN: PDF export for invoices"
 ◀─ RB  "Add a task to PPN: “PDF export for invoices”. It goes in the
         Inbox, which still needs your approval before work starts.
         Say yes, or cancel."
 "yes"
 ◀─ R   ♪done "Added to PPN: PDF export for invoices."
```

- **Read-back:** the Project, the task's words in quotes as heard, where it lands (the Inbox, or a named plan), and whether work will start.
- **Confirmation:** spoken yes.
- **Name the Project or the plan in the command.** "Add a task to PPN: …", "add a task to the billing plan: …", or "add a task: …" in an open Project (built). Today only the last works.
- **Protect the quick-task format.** `addQuickTask` reads `plan: title -- criteria @persona`, so a dictated colon would silently create a draft plan. The voice path strips `:`, `--` and `@` from the dictated words and builds the line itself; when the operator names a plan that doesn't exist, the read-back says so: "There's no Billing plan in PPN; this creates a draft plan called Billing. Say yes, or cancel."
- Misheard words: "cancel", then say it again. Spelling and editing by voice are out of scope for the first build.

### The other changing commands (same contract)

| Command | Read-back | Today |
|---|---|---|
| "pause PPN" / "resume PPN" | "Pause PPN. Running tasks finish; nothing new starts. Say yes, or cancel." | acts at once → **gets RB + yes** |
| "tell Rowan …", "reply …", an unknown phrase | built | already RB + yes |
| "move it to Billing", "new thread" | "Move your last message to the Billing thread. Say yes, or cancel." | acts at once → **gets RB + yes** |
| "undo" | "Undo: resume PPN. Say yes, or cancel." | acts at once → **gets RB + yes** |

## 6. VoiceOver with eyes closed

- **One voice at a time.** The `readBack` setting is renamed **"Who speaks: Arcadia / my screen reader"**. With *my screen reader*, Arcadia's synthesis is off and every sentence goes to the polite live region (VoiceDock already does this), so VoiceOver says it once, in the operator's own voice and rate. Read-backs and results are never shortened for the live region.
- **Don't hear yourself.** Listening starts only after speech (Arcadia's or VoiceOver's announcement) ends, then the listening earcon. VoiceOver's own speech must not be heard as a command; the answer window waits for the announcement to finish (a fixed 1.5 s after a live-region update on the web, where the end of VoiceOver speech can't be observed).
- **Every voice verb is also a VoiceOver action.** The focused card offers "Option 1, Ship it", "Option 2, Hold" and "Seen" as custom actions; a plan offers "Start"; the Project offers "Add task". These go through the same pending read-back, so a VoiceOver flick and a spoken command confirm the same way.
- **Magic Tap talks** in the iOS app; on the web the Talk button moves first in reading order (slice 5).

## 7. Sound off: every earcon has a twin

| Earcon | Means | Visual twin | Haptic (where the platform allows) |
|---|---|---|---|
| ♪needs-you (today `notice`) | a new card | `attention` glyph + count on the Talk button; caption "A card needs you" | one light tap |
| ♪listening (new) | the mic is open | the listening ring on the Talk button; caption "Listening…" | none |
| ♪heard | words understood | caption of the heard words, in quotes | none |
| ♪done | a change happened | caption of the result | success tap |
| ♪refused | nothing changed | caption of the reason | double tap |

A pending read-back already shows in the caption strip as a "Waiting for your yes" group (`VoiceDock.tsx`), so a sighted operator nearby can confirm by tap; the tap goes through the same pending id.

## 8. What to build, in order

| # | Slice | Proves | Size |
|---|---|---|---|
| 1 | The yes contract in `VoiceProvider.tsx`: expiry, re-check at yes, "Instead:", the narrowed yes list, and RB + yes for pause, resume, seen, move, new thread and undo | plan line 2 | M |
| 2 | Grammar: "start (the) <plan> plan" / "start it", "read the draft", "new plan for <project>: <goal>", "add a task to <project or plan>: …", "option N because …" | flows 3 and 4 | M |
| 3 | `startPlan` and the draft read-back in `sentences.ts` (`planStartSentence`, `draftSentence`), using `PlanStart.note` for rails | flow 3 | S |
| 4 | The answer window and the listening earcon; the "Who speaks" setting renamed | hands-free | S |
| 5 | Custom VoiceOver actions on the focused card, plan and Project | §6 | M |
| 6 | An automated accessibility check (axe through Vitest and jsdom, or Playwright) over Portfolio, Room, Focus and the voice dock, failing on serious issues | plan line 3 | M |
| 7 | Probe, then iOS: headset button and Magic Tap as talk triggers | the full day hands-free | L |
| 8 | The day-long walkthrough: VoiceOver on, eyes closed, the four flows, no agent touch, findings filed | plan line 1 | — |

Each spoken sentence is a pure function in `sentences.ts`, so slices 1–3 are tested in `voice.test.ts` without a browser: every changing command yields a pending, never a write, until "yes".

## 9. The riskiest assumption, and its probe

**Assumption:** a talk trigger exists that needs no hands on the screen. On the web it may not: iPhone Safari may not deliver headset-button presses to a page, and the page stops when the screen locks.

**Cheapest probe (not run; no device here):** on an iPhone, open the app as an installed web app, start a silent audio loop, register `navigator.mediaSession.setActionHandler("play"/"pause")`, press the AirPods stem with the screen on and then locked, and see whether the handler fires and whether `webkitSpeechRecognition` starts from it. **If it fails,** a full hands-free day needs the iOS app (slice 7) and the web path is "phone propped up, screen on, tap Talk"; say so to the operator before slice 8.

Second risk: in a noisy room the answer window hears "yes" from a TV or a person. The narrowed yes list, the 30-second expiry and re-checking at yes bound the damage to the one read-back just spoken. Test it during slice 8 with a radio on.

## 10. Open

- Whether the 8-second answer window and 30-second expiry are right: measure during the day-long walkthrough.
- Dictation editing ("change 'invoices' to 'receipts'") instead of cancel-and-repeat.
- Whether a quiet periodic digest (§3.3 C) is wanted after a real day of use.
