# Arcadia's UX vision

**Status:** proposal for the operator's review, 2026-12-10. It grants no authority and changes no gate. It sets direction for the operator app (`apps/web`, later iOS through Capacitor) and for the API the app talks to. [DESIGN.md](../../DESIGN.md) stays the strict contract for how things look; this file says what the experience is for and what every surface must let the operator do. Where the two disagree on look, DESIGN.md wins. Where they disagree on what the operator can do, this file wins and DESIGN.md is updated.

**Where it comes from.** The operator's words of 2026-12-10: "Arcadia's main differentiator is UX. Full stop." The operator wants to drive the core loop by voice, wants Arcadia's accessibility for blind people to be best-in-class ("if a blind person can wield the full power of Arcadia, then any other user should be able to sit back and calmly manage their portfolio of projects mostly through voice commands"), wants Arcadia to champion accessibility for deaf people too, and wants a phone used together with a larger screen, each device’s strengths and accessibility features working at once. The multi-device chapter (§7) grows from the stage-and-remote framing the project coordinator gave the operator the same day.

**Revised 2026-12-13 (the operator, 4:00 PM Pacific):** "let's back away from the full a11y for blind users vision, but I still want to have a mostly hands free voice operation mode that would allow me to, for example, clean my house while maintaining a development flow state." So the eyes-closed test below is no longer a commitment for blind operators. It now stands for **hands-free mode**: a sighted operator, away from every screen, keeps a development flow going by voice alone. The sound-off and child tests are unchanged. Sections that name blind operators read as that hands-free operator until they are rewritten. See [the money study](../strategy/studies/how-arcadia-makes-money.md).

**Read first:** [What the Operator app should feel like](OPERATOR-VISION.md), the operator's vision of 2026-12-21. Where the two differ on what the experience is for, that file wins.

## 1. The bet

Most agent tools compete on what the agents can do. Arcadia competes on how it feels to be the person in charge of them. The target user is a solo entrepreneur calmly sustaining a portfolio: many apps, sites and channels, each with plans and agents working on them. The product is the calm.

Accessibility is how we hold ourselves to that. A blind operator cannot skim a busy dashboard, so a design that works for them has already removed the skimming. A deaf operator cannot be woken by a chime, so a design that works for them has already decided what deserves a glance. Designing for the edges first is the cheapest way to make the middle calm, and it is a claim few competitors can make honestly. That is the differentiator: **the full power of Arcadia, by voice, by touch, by sight or by none of the three.**

Two tests keep it honest:

- **The eyes-closed test.** A blind operator, using a screen reader or voice alone, can do everything a sighted operator can, in comparable time.
- **The sound-off test.** A deaf operator, with every speaker muted, misses nothing that a hearing operator would notice.

And one test keeps it simple: **the child test.** A ten-year-old, shown the app once, can answer "what needs me?" and answer it.

## 2. Who we design for

| Person | Setting | What they need most |
|---|---|---|
| The operator on the couch | iPad or laptop on the coffee table, iPhone in hand | To glance at the big screen, speak or tap on the phone, and never reach for a keyboard |
| A blind operator | VoiceOver on iPhone, a screen reader and keyboard on a Mac | A spoken summary that leads with what needs them, and every verb reachable without sight |
| A deaf or hard-of-hearing operator | Any device, sound off | Captions for everything spoken, a visual and haptic twin for every sound, and plain written language |
| The operator on the move | iPhone only, one hand, maybe AirPods | One question at a time, answerable by voice or a tap, with a haptic that says it landed |
| The operator at a desk | One or more large monitors | The whole portfolio at once, with the phone as a quiet remote and notifier |

These are one person at different moments as often as they are different people. The design treats them as modes of one operator, not as separate products.

## 3. Principles

These extend [DESIGN.md §6](../../DESIGN.md#6-interaction-principles). They are written without screens so they hold on a phone, a desk, a speaker or in XR.

1. **One model, many renderings.** Arcadia's state is a set of objects (portfolio, Project, module, proposal, Plan, task, persona, Card) with identities, places and states. A screen, a spoken summary, a caption, a haptic and a braille line are all renderings of the same objects. No modality has facts the others lack. If a fact can only be seen, the model is incomplete.
2. **Every verb in every modality.** Each thing the operator can do (answer a Card, approve a Plan, add a task, pause a Project, ask the coordinator) has a visual control, a spoken form, a keyboard path and a screen-reader action. A verb that exists in one modality only is a bug.
3. **Never sound alone.** The mirror of DESIGN.md's "never colour alone". Every sound has a visual and a haptic twin. Every spoken word has a caption or a transcript line.
4. **Never sight alone.** Every glyph, route, tint and motion has a spoken equivalent that carries the same meaning, not a description of its pixels ("Billing plan, stop 3 of 5, waiting on you", not "amber triangle").
5. **Lead with what needs you.** Every summary, in every modality, opens with the open Cards, then what changed, then everything else. A spoken catch-up is never longer than the operator asks for.
6. **Shared focus.** There is one current object, shared by every device and modality. "This", "that card", "approve it" and the screen reader's cursor all point at it. Moving focus anywhere moves it everywhere.
7. **Calm attention.** DESIGN.md's three attention levels apply to every sense. *Ambient* is the sky, or silence and stillness. *Notice* is a badge, a single soft earcon with its visual twin, or one light tap. *Interrupt* is reserved for Stop and urgent banners, and is the only level allowed to speak unprompted or vibrate strongly.
8. **The Card is the only question.** Voice does not create a second way to decide. A spoken decision is an answer to an open Card, read back and sealed like a tap, with the modality and device in its seal.
9. **Reversible by voice, irreversible by intent.** A reversible verb spoken aloud happens at once and offers undo in every modality. An irreversible one needs the operator to name the option ("approve the billing plan"), not just "yes", and is read back before it is sealed.
10. **Child-simple words.** One plain sentence per screen, per spoken summary and per Card question. The agent-facing record is always one request away, never in the way.

## 4. The core loop in every modality

The operator's loop is five moves. Each row is one move; each column is how a mode of the operator does it. Every cell must exist before a stage that claims that modality is done.

| Move | Visual (big screen or phone) | Voice and screen reader | Sound off (deaf or muted) | Touch and haptics (phone) |
|---|---|---|---|---|
| **Catch up** | The sky's weather, the portfolio's routes, a count badge on Cards | "What's new?" gives a spoken summary: open Cards first, then changes since last time, then "that's all"; headings and landmarks let a screen reader jump the same way | The same summary as text, with captions on any spoken reply and a visual arrival for each change | A glance card on the lock screen; one tap per new Card |
| **Decide** | The Card at the top: one question, up to four options, consequences, a marked recommendation | The Card is read as question, then options by number with their consequences, then the recommendation; "option two", "approve the billing plan" or the screen reader's actions answer it; the seal is read back | The Card is fully written; the seal and any spoken read-back appear as text | Swipe or tap an option; a distinct success tap when sealed, a different one when refused |
| **Direct** | Add a task, propose, promote, approve a Plan, pause, from the place you are in | "Add a task to PPN billing: PDF export", "Pause Rebuster", "Ask Rowan why the build failed"; each is read back with what it did | Every spoken command appears in the transcript with its result | Composer and quick actions on the phone, with a confirm tap |
| **Watch** | Routes fill as tasks move; working glyphs turn; the sky breathes | "How's PPN?" or "Where is the billing plan?" gives a route in words: "stop 3 of 5, Ellis is building the PDF export, started 20 minutes ago" | Live progress as text and glyphs; nothing that matters is only an animation | Silent by default; one notice tap when a watched object changes state |
| **Review** | A done Card links the PR, artifact or doc; the doc opens in a reading view | "Read me the summary", "Open the PR on the big screen"; documents read with real headings | Documents are already text; any audio or video artifact needs captions before it is shown as done | "Send to the big screen" puts the review on the stage |

## 5. Voice

Voice is a first-class way to operate Arcadia, not a dictation box.

- **A small grammar over the existing verbs.** Commands map one-to-one onto the operator verbs the app already has (`say`, `answerCard`, `addTask`, `addProposal`, `promoteProposal`, `approvePlan`, `setPaused`, plus navigation and reading). Anything that is not a command goes to the Project's coordinator as conversation, so the operator never has to know which is which.
- **Deixis through shared focus.** "This", "that", "it" and "the next one" resolve against the shared focus (§3.6), so the operator can look at the big screen and speak to the phone.
- **Read back, then act.** Every command is echoed in one short sentence of what it will do or did. Irreversible verbs follow §3.9.
- **Push to talk by default.** A held button, a keyboard shortcut or a hardware control starts listening. An always-listening wake word is opt-in, per device, and shows a visible listening indicator whenever the mic is open.
- **On-device first.** Speech recognition and synthesis run on the device where the platform offers it. Audio is not stored; the transcript of what was understood is, in the Project's conversation, like any typed message.
- **Barge-in and pace.** The operator can interrupt speech at any time ("stop", "skip", "next"). Speech rate follows the system setting, and summaries come in short chunks with "more" to continue.
- **Earcons, not chatter.** A small set of sounds (heard, done, needs you, refused) each paired with a visual and haptic twin per §3.3. Arcadia speaks unprompted only at the interrupt level.

## 6. Accessibility, past the floor

[DESIGN.md §7](../../DESIGN.md#7-accessibility-floor) is the floor: WCAG 2.2 AA contrast, 44-pixel targets, visible focus, names on every glyph, reduced motion and transparency. Best-in-class means going past it.

### Blind and low-vision operators

- **Structure first.** Every view has landmarks, real headings and a logical reading order, so a screen reader's rotor or headings list is a usable map of the place. The Scene (sky and weather) is one concise status line to assistive technology, not decoration to skip.
- **Routes in words.** A route reads as "Billing plan: stop 3 of 5, PDF export, Ellis working. Next: invoice emails." Containment reads as a breadcrumb. Status reads as its word, never its colour or shape.
- **Live changes, rationed.** Changes are announced through polite live regions at the notice level only, coalesced so that ten task updates become one sentence. Interrupts use an assertive announcement, and nothing else does.
- **Custom actions.** Each object exposes its verbs as screen-reader actions (VoiceOver's actions rotor, and the equivalent on the web), so the operator never has to find a small button.
- **Keyboard complete.** Every verb works from the keyboard, with visible shortcuts and no traps. The known gaps flagged in review of the first app PR (radio-group arrow keys, tab semantics, the sheet's focus trap, segmented-control target size) are fixed first.
- **Optional sound for shape.** A route or a portfolio may offer a short sonification (rising tones for done stops) as an extra, never as the only carrier of a fact.
- **Zoom and text size.** Layouts survive 200% zoom and the largest system text sizes without losing a verb.

### Deaf and hard-of-hearing operators

- **No fact in sound only.** Every earcon has a visual and haptic twin; every spoken reply has a caption and a transcript line; voice input always shows what was heard before it acts.
- **Captions on artifacts.** An audio or video artifact (a demo video, a YouTube upload for a channel Arcadia maintains) is not shown as done until it has captions, and Arcadia offers to write them.
- **Visual alerts.** Interrupts can flash the frame and pulse the phone, honouring the platform's own flash and vibration settings.
- **Plain written language.** Short sentences, common words, one idea each. This serves deaf operators whose first language is a signed language, and it serves everyone else.
- **Sign language as research.** Signed input and signed output are open questions (§11), not promises.

### Everyone

The operator's own platform settings (screen reader, text size, reduced motion, reduced transparency, captions, mono audio, haptics) are read and honoured on each device separately. Arcadia never asks for a setting the platform already has.

## 7. Many devices, one session

The operator sits back with a laptop, iPad or a desk of monitors showing the workspace, and an iPhone in hand. They look at the big screen, speaks to it or to the phone, and taps on the phone. It is all one session, and every device sees every change at once.

- **One shared session, many surfaces.** There is a single live event stream for the portfolio. Every device subscribes to it and sends commands into it. An action anywhere shows up everywhere.
- **The big screen is the stage.** It shows the workspace: the portfolio, a Project's room, a Plan's route, a document. The operator mostly looks at it and rarely touches it.
- **The phone is the remote.** It is the mic, the touch controls, the haptics and the notifications. "Approve that" or a swipe on the phone, and the stage reacts.
- **Voice from any mic.** A spoken command is one more event, whichever device heard it. If two devices hear the same utterance, it is acted on once.
- **Shared focus.** All devices agree on what "this" is. Focusing a Card on the stage makes it the phone's current Card; swiping to the next Card on the phone moves the stage. A VoiceOver user on the phone hears the focused object as the stage changes.
- **Each device keeps its own accessibility.** The phone may run VoiceOver while the stage stays visual for someone else in the room, or the stage may show captions while the phone stays silent. Settings belong to the device; the session is shared.
- **Roles, not pairing rituals.** A device is *stage*, *remote* or *solo* (both at once, the default for a single device). Joining a session is one step on a device already signed in to the host, and the stage shows which devices are connected.
- **Graceful alone.** Every role works by itself. Losing the phone leaves a complete app on the stage, and vice versa.
- **Glanceable phone, deep stage.** The phone shows the current object and the next question; the stage shows context. "Send to the big screen" and "bring it to my phone" move an object between them.

## 8. What this asks of the API

The current app reads through `OperatorSource` routes (`apps/web/src/contract/routes.ts`), refreshes by polling, and streams server-sent events only for one coordinator turn at a time (`apps/web/src/contract/coordinator.ts`). The vision needs more, and these are its constraints on that contract. None of them changes what the loop permits; they change how its results reach the operator.

1. **One ordered event stream per portfolio.** A resumable stream (server-sent events are enough on a local host) with a sequence number per event, so a device that wakes or reconnects catches up exactly, and polling becomes a fallback.
2. **Commands are typed verbs with client ids.** Every write carries a client-generated id, so a retry or a second mic hearing the same words cannot act twice. Each command answers with the events it caused.
3. **Every event carries its own plain sentence.** The host writes one short, plain summary per event and per object (the spoken and caption form), so a phone reading aloud, a stage captioning and a screen reader all say the same thing. Views may shorten it; they don't invent it.
4. **Accessible names live in the data.** Object titles, status words, route positions ("stop 3 of 5") and Card consequences are fields, not strings composed in a component.
5. **Focus is an event.** Shared focus is an ephemeral event on the same stream (who moved it, from which device, to which object). It is never stored as a record and never grants anything.
6. **Seals record the modality.** An answered Card's seal says who, where, when, and how: "by voice on iPhone", "by tap on iPad". Voice and remote answers are records exactly like taps; authority stays with the loop and the operator's gates.
7. **Device identity without new credentials.** A device joins through the host the operator already runs (today `127.0.0.1`, later a paired phone on the local network or through the iOS app). Remote reach from outside the host is a separate decision with its own security review.
8. **Latency budget.** A command's echo appears on the device that sent it within `motion.duration.instant`, and on the other devices fast enough to feel shared (a target, not yet measured, of under 300 ms on the local network).

## 9. Staged path

Each stage is its own Plan and PRs under the usual gates. A stage is done only when its acceptance criteria are proven, including by testers who use the modality every day.

| Stage | What | Done when |
|---|---|---|
| 0. Audit | Audit `apps/web` against this file and DESIGN.md §7 with VoiceOver, a desktop screen reader and keyboard only; list gaps as tasks | A written audit lists every verb that is missing in a modality, with a task for each |
| 1. Web app, eyes closed | Landmarks, headings, custom actions, live regions, keyboard paths and plain summaries for every view and verb; the review gaps from the first app PR fixed | The operator completes all five moves of §4 on one Project hands-free, by voice with no screen (revised 2026-12-13; a screen-reader user is no longer required); an automated accessibility check runs in CI with no serious failures; every verb has a keyboard path |
| 2. One stream | The portfolio event stream, client ids on commands, plain sentences on events, shared focus as an event | Two browser windows on the same host stay in step within the latency budget; a reconnecting window catches up without a reload; a duplicated command acts once |
| 3. Voice on the web | Push-to-talk, the command grammar, read-back, earcons with visual twins, captions for every spoken output | The operator answers a Card, adds a task and pauses a Project by voice alone; the sound-off test passes for the same session |
| 4. Phone as remote | The app as an installable web app on the phone, then wrapped with Capacitor for iOS, adding haptics, native speech and VoiceOver actions | The operator drives a full catch-up and decision from the couch with the phone while the stage follows; VoiceOver on the phone and a visual stage work at the same time |
| 5. Further | Watch and widget glances, spatial and XR renderings (DESIGN.md §6 mapping), sign-language research | Each by its own proposal |

## 10. How we'll know it's best-in-class

- At least one deaf tester uses Arcadia on a real Project before stage 4 is called done (revised 2026-12-13: a blind tester is no longer required; the hands-free walkthrough in stage 1 stands in for the eyes-closed test), and their findings are fixed or answered before the next stage starts.
- Time to answer the top Card by voice is within 1.5 times the time by tap.
- No released view fails the eyes-closed or sound-off test for any verb in §4.
- Every new verb lands with its spoken form, keyboard path and screen-reader action in the same PR, or it doesn't land.
- The spoken catch-up for a quiet day is under 15 seconds.

## 11. Open

- The wake word: whether to offer one at all, and on which devices.
- How the stage and remote find each other on the local network without the operator typing anything, and how that changes when the host is not on the same network.
- Braille displays: what a concise braille rendering of a route and a Card looks like.
- Signed input and signed output, and whether any useful version is possible soon.
- Whether the coordinator's voice is one voice for Arcadia or each persona speaks in its own.
- Recruiting the blind and deaf testers, and how they are thanked.
