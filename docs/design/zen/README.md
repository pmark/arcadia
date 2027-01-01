---
title: Zen Mode as a complete layer
status: slices 1 to 4 built 2026-12-13; slice 5 (the walkthrough) open
description: One plain sentence, one or two big choices. See what needs you, answer it, start a plan and hear how things are going, without leaving Zen.
---

# Zen Mode as a complete layer

**Status:** design for the operator's review, 2026-12-13. Slices 1 to 4 of §9 are built (the "Build the missing Zen flows" task): see "Built" under §9. Slice 5, the phone-width walkthrough, is still to do. §2 is the table as it stood before them. It grants no authority and changes no gate. Designed by Iris for the plan "Zen Mode as a child-simple layer", at quick depth: no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md), [UX-VISION.md](../UX-VISION.md) and the yes contract in [eyes-free-loop](../eyes-free-loop/README.md) §4, and it extends the Zen slices already merged (#3468, #3477, #3480, #3483).

**The plan's bar, word for word:** "In Zen Mode the operator can see what needs him, answer it and start a plan without leaving Zen." "Zen uses plain words only, with no ids or jargon." "Everything Zen does goes through the same rules and approvals as the full app."

## 1. The design in one sentence

**Every Zen screen is one plain sentence, at most two big buttons, and a quiet way back. Nothing else.**

```
┌─────────────────────────────────┐
│  ▲ One thing needs you.          │  ← the sentence (type.display)
│  Number Trek: the builder wants  │  ← one smaller line, or none
│  to add a sound library.         │
│                                  │
│  ┌──────────────────────────┐    │
│  │        Show me           │    │  ← big choice 1 (btn-primary btn-large)
│  └──────────────────────────┘    │
│  ┌──────────────────────────┐    │
│  │     Start something      │    │  ← big choice 2 (btn btn-large)
│  └──────────────────────────┘    │
│                                  │
│  ◉ ◉ ▲ ◌        ← project marks  │
│                     Full view ›  │  ← the quiet way out
└─────────────────────────────────┘
```

The four things the plan asks for are four short walks from this home, each made of the same three screen kinds:

| Screen kind | Holds | Max buttons |
|---|---|---|
| **Say** | one sentence, one smaller line | 2 big + Back |
| **Ask** | one question in everyday words, the four facts in small type | 2 big + "Other choices" (quiet) + Back |
| **Type or talk** | one question, one text field, a microphone | 1 big ("Next") + Back |

**Agents now** (operator, 2026-12-31: "a very accessible way to see a real time overview of active and recent sessions, and it should be available on the zen screen"). Under the home's panel, one more: how many agents are working, up to four of them, and the last three pieces of work that stopped or went quiet. It is the one list Zen's home has: live, in plain words, with nothing to manage. Each row opens that session; "All sessions" opens the rest. `components/AgentsNow.tsx`.

## 2. What exists today

| Piece | Where | State | Meets the bar? |
|---|---|---|---|
| Calm home: one sentence, one line, project marks, "Show me" | `views/Zen.tsx`, `views/zen.ts` | built (#3480) | **see needs: yes** |
| Asks one at a time, decisions before failures, "Two more after this." | `Zen.tsx` `ZenAsk` | built | **answer: partly**: reuses the full `DecisionCardView`, which shows the worker's exact command and every option |
| Everyday words for asks (sentence, four facts, tier, safe pick) | `src/loop/plain.ts` | built (#3468) | yes, the source of Zen's words |
| A ping for one ask says its plain sentence | `src/loop/notify.ts` | built | yes |
| "Start it?" card when a Project runs dry with drafts waiting | `src/loop/momentum.ts` | built (#3532, #3533) | **start a plan: partly**: only when nothing runs, and only for drafts that already exist |
| Start a new plan from Zen | — | **missing** | **no** |
| Hear status by voice in Zen | `voice/` exists; the voice dock is hidden on the calm home | **missing in Zen** | **no** |
| What finished since you last looked | — | **missing** (deferred from #3480) | **no** |
| Plain-words guard (no ids, slugs, jargon) | — | **missing**; `ZenAsk` falls back to `card.project`, a slug | **no** |

## 3. Choices made

### 3.1 How a plan starts from Zen

| Option | Child-simple? | Same rules? | Verdict |
|---|---|---|---|
| A. A "Plans" list in Zen with a Start button on each | no: a list, titles, step counts | yes | rejected: Zen has no lists |
| B. **"Start something": say what you want in one sentence; Arcadia drafts it; the draft comes back as an ask, "Start it?"** | yes: one sentence in, one yes/no out | yes: drafting starts nothing; Start is the existing `startPlan` behind an ask | **chosen** |
| C. "Start something" opens the full Plans view | no: leaves Zen | yes | rejected: the plan's bar says "without leaving Zen" |

Drafts that already exist reach Zen the same way: as an ask. The momentum card already does this when a Project runs dry. This design adds the same card for a draft the operator asked for from Zen, at once, not only when the Project runs dry (§7, slice 3). So in Zen **every plan starts by answering an ask**, and Zen needs no plan screen at all.

### 3.2 What an ask shows in Zen

The full app keeps a permission ask's exact command in view, above the options (#3477). That command is jargon by definition.

| Option | Verdict | Why |
|---|---|---|
| A. Keep the exact command in view in Zen too | rejected | breaks "plain words only" |
| B. **Move the exact command behind a quiet "Exact words" toggle in Zen; keep it in view in the full app** | **chosen** | The everyday sentence and the four facts carry the meaning; the safe pick is marked; the exact words stay one tap away for anyone who wants them |
| C. Drop the command in Zen | rejected | hides what will really run |

Guard for B: when `plain.ts` couldn't explain the ask ("…something technical I can't explain simply."), or the tier is `never-routine`, Zen's two big buttons are **the safe pick** and **"Look closer"**, which opens that one card in the full app (the "‹ Calm" chip brings the operator straight back). Zen never offers a one-tap Allow on something it couldn't explain.

### 3.3 Two big buttons, more options

| Card has | Big button 1 | Big button 2 | Quiet link |
|---|---|---|---|
| 2 options | the recommended (or safe) pick | the other | — |
| 3+ options | the recommended pick | the safe pick, or the next option if they're the same | "Other choices" lists the rest as big buttons, one screen |
| no options (a notice) | "Got it" | — | — |
| plain says it can't explain | the safe pick | "Look closer" | — |

The recommended pick is marked in words ("Arcadia suggests this"), never by being first alone.

### 3.4 Who does things, in Zen's words

| Option | Verdict |
|---|---|
| A. Persona names (Rowan, Ellis, Sage) | rejected for Zen: names the operator must learn |
| B. **Roles in everyday words: "Arcadia" for the system, "the builder", "the reviewer", "the planner" where it matters** | **chosen**; `plain.ts` already says "the builder" |

### 3.5 How status is heard

| Option | Verdict |
|---|---|
| A. Speak each change as it happens | rejected: unprompted speech is the interrupt level only (UX-VISION §3.7) |
| B. **A "Tell me" button on the home and the phrase "how's it going?"; Arcadia speaks the home's own sentence, then what finished** | **chosen**: the words heard are the words shown |
| C. A spoken digest on a timer | parked; revive if the operator asks for one after a week of Zen use |

## 4. The screens

### 4.1 Home: calm

```
┌─────────────────────────────────┐
│  All calm.                       │
│  Two projects moving.            │
│  Since this morning: Number Trek │  ← new: what finished (§5.4)
│  finished the level map.         │
│                                  │
│  [      Start something      ]   │  ← big
│  [         Tell me           ]   │  ← big, speaks the sentence
│                                  │
│  ◉ ◉ ◌                           │
│                     Full view ›  │
└─────────────────────────────────┘
```

### 4.2 Home: something needs you

```
┌─────────────────────────────────┐
│  ▲ Two things need you.          │
│  Number Trek: start the sound    │
│  plan?                           │
│                                  │
│  [          Show me          ]   │  ← primary, always first
│  [      Start something      ]   │
│  ◉ ▲ ◌                           │
│              Tell me · Full view │  ← quiet when "Show me" is present
└─────────────────────────────────┘
```

Never more than two big buttons: when something needs the operator, "Tell me" drops to a quiet link.

### 4.3 Ask

```
┌─────────────────────────────────┐
│  ‹ Back            One more after│
│  ◎ Number Trek                    │
│                                  │
│  The builder wants to add a      │  ← plain.sentence, type.title
│  sound library.                  │
│   Happens  adds one package      │  ← the four facts, type.small
│   Undo     easy                  │
│   Costs    nothing               │
│   Seen by  only you              │
│                                  │
│  [  Allow  · Arcadia suggests ]  │  ← big 1
│  [        Don't allow         ]  │  ← big 2
│  Exact words ▸                   │  ← quiet, closed in Zen
└─────────────────────────────────┘
```

After an answer: the sentence becomes the result, "Done. The builder will add it.", with the done glyph, for `motion.duration.arrival`; then the next ask, or the home ("All calm.") when it was the last. Undo stays offered on the result line, as in the full app.

### 4.4 Start something: what

```
┌─────────────────────────────────┐
│  ‹ Back                          │
│  What would you like done?       │
│  ┌──────────────────────────┐ 🎙 │
│  │ let players save their    │    │
│  │ progress                  │    │
│  └──────────────────────────┘    │
│  [            Next           ]   │
└─────────────────────────────────┘
```

### 4.5 Start something: where (only with two or more projects)

```
┌─────────────────────────────────┐
│  ‹ Back                          │
│  Which project is it for?        │
│  [ ◎ Number Trek ]  ← suggested  │  ← the last project you touched, or the
│  [ ◎ Garden Log  ]               │    one whose words match, first
│  Another project ▸               │  ← quiet: the rest, as big buttons
└─────────────────────────────────┘
```

### 4.6 Start something: read-back

```
┌─────────────────────────────────┐
│  ‹ Back                          │
│  Ask Arcadia to plan this for    │
│  Number Trek: “let players save  │
│  their progress”.                │
│  Nothing starts until you say so.│
│                                  │
│  [         Yes, plan it       ]  │
│  [            Cancel          ]  │
└─────────────────────────────────┘
```

### 4.7 Start something: sent

```
┌─────────────────────────────────┐
│  ◉ Sent.                         │
│  Arcadia is planning it. You'll  │
│  see it here when it's ready.    │
│  [          Back home         ]  │
└─────────────────────────────────┘
```

### 4.8 The draft comes back, as an ask

```
┌─────────────────────────────────┐
│  ‹ Back                          │
│  ◎ Number Trek                    │
│  Start “Save your progress”?     │
│  Three steps. The first: save    │
│  the player's level.             │
│   Happens  the builder starts    │
│   Undo     you can pause it      │
│   Costs    nothing extra         │
│   Seen by  only you              │
│  [ Start it · Arcadia suggests ] │
│  [          Not now           ]  │
│  Change it ▸                     │  ← quiet: back to 4.4 with the words filled in
└─────────────────────────────────┘
```

"Change it" sends the change as a message to the same Project, through the same read-back as 4.6.

## 5. The four walks

Each walk lists what the operator sees or hears, and the existing call underneath. Voice lines follow the eyes-free yes contract: anything that changes something is read back and waits for "yes".

### 5.1 See what needs you

1. Home says "Two things need you." and the first ask's sentence (built).
2. A tap on a project mark says that project's sentence in place (built).
3. By voice: "what needs me?" speaks the home's sentence and line. Reads only.

Underneath: `portfolio()`, `cards({ open: true })`. Nothing changes.

### 5.2 Answer it

1. "Show me" opens the first ask (4.3). Decisions come before failures (built).
2. One of two big buttons. The answer seals, the result line shows, the next ask follows.
3. By voice: "allow" / "the suggested one" → read-back "Allow: the builder adds a sound library. Say yes, or cancel." → "yes".

Underneath: `answerCard(cardId, { optionId })`, the same call and the same pending-and-undo strip as the full app. A permission ask answered here passes the same permit rules, because the card is the same card.

### 5.3 Start a plan

1. "Start something" → 4.4 → 4.5 (if needed) → 4.6 → "Yes, plan it".
2. The ask in 4.8 arrives on the home as "One thing needs you." with a ping in its plain sentence.
3. "Start it". The result line says what started, or the plain reason it didn't (from `PlanStart.note`, reworded: "Started. The builder is on the first step." / "It's ready, but Number Trek is paused, so nothing started yet.").
4. By voice: "start something: let players save their progress" → read-back as in 4.6 → "yes".

Underneath: step 1 is `say(slug, text)`, a message to the Project's planner, which drafts with the existing `draft_plan` (starts nothing). Step 2 is a needs-you card raised by the loop for that draft (slice 3). Step 3 answers it, and the loop approves and starts through the same path as the momentum card's "Start it". Rails (Off, pause, caps, spend) hold it exactly as they hold the full app's Start.

### 5.4 Hear status

1. "Tell me" (or "how's it going?") speaks the home: the sentence, the line, then what finished since the operator last looked: "Since this morning: Number Trek finished the level map." At most two finished things, then "and three more."
2. "Tell me about Number Trek" speaks that project's sentence (as the mark does), then its last finished thing.
3. Silence is never calm: if the asks or the portfolio can't be read, it says "I can't reach Arcadia right now." (built for the screen).

Underneath: reads only. "What finished" needs one small read field per project (slice 4): the last finished step's plain title and time. "Since you last looked" is kept per device, like the "Full view" choice.

## 6. Plain words, enforced

**Zen never shows:** ids (`task_…`, `att_…`, `card-…`), slugs, branch or PR names, file paths, commands (except behind "Exact words"), persona names, tick, rail, gate, worker, attempt, criteria, Action, Decision, Milestone.

**Fallbacks**, so a missing title never leaks a slug:

| Missing | Zen says |
|---|---|
| project title | "a project" |
| plain sentence on an ask | the card's title, run through the same guard; if it still fails, "Arcadia needs a decision. Look closer?" with Look closer and Not now |
| plan title in a result | "the plan" |

**The guard** is one pure function, `zenWords(text): string | null`, in `views/zen.ts`. Every string Zen shows or speaks passes through it; it returns null on a match against the forbidden list above, and the caller uses the fallback. A test feeds it every sentence that the fixtures and `plain.ts` produce and fails on any leak.

## 7. Same rules, same approvals

Zen is a view. It adds **no endpoint, no authority and no shortcut**.

| Zen action | Existing call | Gate it passes |
|---|---|---|
| See needs, hear status | `portfolio()`, `cards()` | read only |
| Answer an ask | `answerCard` | the card's own rules; permit tiers; the pending strip and undo |
| Ask for a plan | `say` | a message; drafting starts nothing |
| Start a plan | answer the draft's card | the loop's approval and Start path, with every rail |
| Look closer | the full app's card view | unchanged |

The one loop change (slice 3) raises a card; answering it is the approval, as the momentum card already is. Nothing in Zen starts work without the operator's answer.

## 8. Sight, sound and touch

- Every big button is `btn-large`, at least `size.target.min`, labelled with words, never an icon alone. The amber ▲ always comes with words ("needs you").
- Focus moves to each new sentence; a screen reader hears where it landed (built for asks; extended to every screen in §4).
- The voice dock shows on every Zen screen as a single Talk button in the panel, not the full dock. With the screen reader speaking, Arcadia's own voice is off (eyes-free §6).
- All text sits on a panel or a filled button, never on the sky (built rule).
- Under reduced motion, the result's arrival is a single static change.

## 9. What to build, in order

| # | Slice | Proves | Size |
|---|---|---|---|
| 1 | Zen ask: two big buttons, "Other choices", "Exact words" closed, "Look closer" for unexplained asks, the result line; the `zenWords` guard and its fixture test | answer; plain words | M |
| 2 | "Start something": screens 4.4 to 4.7 over `say`; project suggestion; voice phrase | start a plan (ask side) | M |
| 3 | Loop: a needs-you "Start it?" card for a draft made at the operator's request, sharing the momentum card's answer handling | start a plan (approval side) | S |
| 4 | Read field: last finished step per project; "Since you last looked" per device; "Tell me" and the voice phrases | hear status | S |
| 5 | Walkthrough at phone width, light and dark, VoiceOver on: the four walks without "Full view"; findings filed | the plan's bar | — |

**Built** (2026-12-13), where each slice lives:

- Slice 1: `apps/web/src/views/zen.ts` (`zenWords`, `zenAskView`, `zenResult`) and `ZenAsk` in `views/Zen.tsx`. An always-ask pick other than the safe one is read back ("Yes, …") before it goes, as the full app keeps such asks deliberate. Tests: `views/zenFlows.test.ts`, and `tests/zen-plain-words.test.ts` sweeps every sentence and fact `plain.ts` writes through the guard.
- Slice 2: `ZenStart` in `views/Zen.tsx` and `client/zenPlan.ts` (`askForPlan`: the coordinator turn when it is live, else a waiting message through `say`). The voice phrase "start something: …" reads back and waits for "yes" (`voice/grammar.ts`, `VoiceProvider.tsx`).
- Slice 3: `askedCard` in `src/loop/momentum.ts`, `LoopApi.askToStartPlan`, raised by the host's `draftPlan` (`apps/web/server/loopSource.ts`) for every draft. Tests: `tests/loop-zen-start.test.ts`.
- Slice 4: `ProjectSummary.lastDone` (`design/plans.ts` `lastFinished`), "Since you last looked" per device (`client/zen.ts` `lastLooked`), `finishedLine` and `tellMe`; "Tell me", "how's it going?" and "tell me about <project>".

## 10. Riskiest assumption, and its test

**Assumption:** the planner turns one plain sentence into a draft good enough to start, without the operator ever seeing steps or criteria. **Cheapest test:** before slice 2, send five real one-sentence goals to a Project's planner through `say` from the full app and count how many come back as drafts the momentum rules would offer (every step has criteria). Under four of five, slice 3's card says "Change it" first and Zen offers "Look closer" on the draft.

## 11. Open

- Whether "Start something" should also add a single task ("just fix the typo") instead of a plan. Today it always asks for a plan; the planner may make it one step.
- Whether the operator wants "Tell me" to include what's running now, not only what finished.
- How long "Since you last looked" waits before it resets on a device left open.
- The operator expects at least 80% of use to happen in Zen, through a full-screen, voice-first composer with local, offline speech (2026-12-17). Captured in [composer.md](composer.md); not planned yet.
