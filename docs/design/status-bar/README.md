---
title: The status bar, docked to the Operator header
status: design for the operator's review, 2026-12-19
description: One horizontal bar with three parts (status, mood, notifications) that docks under the Operator header or undocks into the page. Quiet when nothing needs the operator; amber only for a card that needs them now; Heads down holds every new notice until a natural break.
---

# The status bar, docked to the Operator header

**Status:** design for the operator's review, 2026-12-19. Nothing here is built. It grants no authority and changes no gate. Iris designed it at quick depth, so no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md) (§3 status vocabulary, §5 show don't tell, §6.5 attention, §7 accessibility), [UX-VISION.md](../UX-VISION.md) (§3 principles, §5 voice), [calm](../calm/README.md) (one amber predicate, one number), [Zen](../zen/README.md) (plain words, `zenWords`), [operator presence](../operator-presence.md) (the mood signal) and the [eyes-free loop](../eyes-free-loop/README.md) (§3.3 earcons, §6 VoiceOver).

The sketch is [prototypes/status-bar.html](../prototypes/status-bar.html). Screenshots are attached to this task's outcome and kept out of git: `desk-needs`, `desk-calm`, `desk-heads`, `tablet-needs`, `phone-needs`, `phone-heads` and `phone-mood`, each in `-light` and `-dark`.

**The operator's words:** "Iris, design a horizontal status/mood/notification bar which can dock to the Operator UI's main header."

**Added while the work was under way:** "Regarding the docking status bar, ask Mira to see how it could be an example of an Arcadia plugin/extension (and thereby settle the modular architecture decisions)." Mira is answering the extension question separately. This design keeps the bar's parts and their data separable (§10) and settles no architecture.

## 1. The design in one sentence

**One quiet line under the header. It says how Arcadia is doing, how you are and what needs you, in that order. It turns amber only when a card needs you now. In Heads down it holds every new notice until you come back.**

```
┌ header ────────────────────────────────────────────────────────────────────────────────┐
│ ‹  ◉ arcadia   [Focus ²] Activity  Projects                    🧪 Lab  📱  ◐ Auto     │
├ status bar (docked) ───────────────────────────────────────────────────────────────────┤
│ ◌ 3 working on 2 projects ›  │  🙂 Content · ☾ Heads down  │  ▲ 2 need you · Number Trek: add a sound library?  [Show me]  ⇲ │
└────────────────────────────────────────────────────────────────────────────────────────┘
   STATUS: Arcadia's health        MOOD: your own condition       NOTIFICATIONS: what needs you        dock
```

| Part | Answers | Reads | Its glyphs |
|---|---|---|---|
| **Status** | "How is Arcadia doing?" | `weather()` (`SystemWeather`: health, line, reasons), the loop switch | the eight status glyphs, health only |
| **Mood** | "How am I, and may I be interrupted?" | presence on this device (condition and right now), Heads down from the host | an emoji or a word, and the moon ☾ for Heads down. **Never a status glyph or a status colour** |
| **Notifications** | "Does anything need me, and what's new?" | `cards({open:true})` through `needsYouNow`, the digest's merged count | ▲ `attention` only when N > 0 and not held; ● `done` for merged; ○ `waiting` for held |

## 2. What exists today, read before drawing

I read these at `86c57d7b1` before drawing anything.

| Piece | Where | What it does | What the bar does with it |
|---|---|---|---|
| Header (`.chrome`) | `apps/web/src/App.tsx` `Shell`, `Places`, `ChromeTools` | Sticky, one row, `surface.panel` with `blur.chrome`, a `line.subtle` bottom edge and a 2 px brand edge when branded. Places on the left: Back, the home mark, the Focus/Activity/Projects tabs with the amber `needsYouCount` badge. Tools on the right: update, Weather, Lab, pairing, scheme. On a phone (≤ 700 px) the tools fold into **More**, and Weather moves inside it | The bar sits directly under it and shares its surface when docked. On a desk, the header's **Weather** glyph moves into the bar's Status part, so health is drawn once. The Focus badge stays: it is navigation, and it reads the same number |
| Weather line | `Weather()` in `App.tsx`; `SystemWeather` in `contract/operator.ts`; DESIGN.md §5 "Health overall"; the status pill in [operator-presence.md](../operator-presence.md) | One glyph, with the sentence and reasons only in `title` (hover). No document named "weather line" exists; this is the line the brief means | Status shows the sentence in words, with the reasons behind a tap, never behind hover alone |
| Calm | [calm/README.md](../calm/README.md) §3.1 | One predicate, `needsYouNow`, is the only source of amber. Every surface reads one number. Zero is never drawn in amber | Notifications reads the same predicate and number. It adds a **held** reading for Heads down (§3.4) |
| Focus | `views/Focus.tsx`: the quiet `focus-header` line (loop switch, brief link, as-of), Arrival, the stage, the digest line | Focus owns what needs the operator now and the "Since" digest | The bar points into Focus ("Show me" opens the card on the stage). It never answers a card itself: only a Card asks (DESIGN.md §6.4) |
| Zen | [zen/README.md](../zen/README.md), `views/Zen.tsx` | The calm home draws nothing over itself until Full view. Plain words go through `zenWords` | **The bar is hidden on Zen's calm home**, like the corner. It returns with Full view. Every string it shows or speaks passes `zenWords` |
| Mood | [operator-presence.md](../operator-presence.md) | Overall condition (calm, content, focused, stoked, tired, stressed, low, playful), an optional right-now state that fades after 5 minutes, Quiet and Expressive styles, display-only, `authority: none`. Showing it to agents, syncing it or posting it each needs a Decision. Built only in the old dashboard; the web app has none | The Mood part is that signal, in its Quiet style, kept on this device. Heads down sits beside it but is a separate thing (§3.3) |
| Announcer, earcons | `client/announcer.tsx`, `useCardAnnouncements`; eyes-free §3.3 and §7 | Each new card is announced once through the one polite live region, with a needs-you earcon | The bar adds **no** announcement of its own for cards. In Heads down it holds these (§8.2) |
| Room Quiet | `RoomPush = "follow" \| "quiet" \| channels` in `src/loop/types.ts`; Settings `push` row | Quiet for a room means no pings, and cards still wait in the app | Heads down is the same rule for the whole portfolio, with an end time |

## 3. Choices made

### 3.1 What docking means

| Option | Verdict | Why |
|---|---|---|
| A. A drag handle that tears the bar off and lets it float anywhere | rejected | It depends on a pointer, can cover content, and its position must be remembered and rescued at every width |
| B. A floating pill at the bottom of the screen | rejected | The bottom-right corner already holds the merge dock, the companion and Catch me up. A pill at the bottom would crowd them on a phone |
| C. **Two places, toggled by one button. Docked: sticky under the header, the same surface as the header, always in view. Undocked: its own panel at the top of the page, with a sky gap above it, scrolling away with the page** | **chosen** | It works the same by tap, key and voice. It never covers content. The DOM order never changes (§8.1). "Undock" really means "let it scroll away", which is the one reason to move it |

- **The dock button** is the bar's last control: ⇲ "Undock" when docked, ⇱ "Dock" when undocked, 44 px. On a phone its glyph alone shows, and its name is spoken.
- **Remembered per device** (`arcadia.bar.docked` in local storage), like Zen's Full view: it is about the screen, not about Arcadia.
- **Defaults:** docked on a desk and a tablet; **undocked on a phone**, where a second sticky row would cost 6% of the screen on every scroll.
- **Moving between them** slides 8 px and fades over `motion.duration.settle`. Under reduced motion it is a cross-fade.
- **Docked surface:** the header and the bar share one `surface.panel` with `blur.chrome`. A `line.subtle` hairline separates them, and the header's bottom edge (and its brand edge, when there is one) moves under the bar, so the pair reads as one piece of chrome. **Undocked:** the bar is a normal `.panel` at `radius.card`, flat on the sky as View panels are, with no blur.

### 3.2 What sits in each part, and the order

| Option | Verdict | Why |
|---|---|---|
| A. Notifications first, then status, then mood | rejected | Amber at the far left pulls the eye on every page, even when the operator is mid-task elsewhere |
| B. **Status, mood, notifications, left to right; on a phone, the same order** | **chosen** | It reads like a sentence: how Arcadia is doing, how you are, what needs you. Notifications sit at the right edge, where the eye ends a line and the right thumb rests on a phone, and amber stays out of the left edge that every glance starts from. Spoken order is different and puts what needs you first (UX-VISION §3.5; §8.3) |
| C. Three separate floating chips | rejected | Three things to learn and place; the brief asks for one bar |

### 3.3 Mood and Heads down are separate things

| Option | Verdict | Why |
|---|---|---|
| A. Heads down is the mood "focused" | rejected | Mood is display-only with `authority: none`, and operator-presence.md says syncing it to the host needs a Decision. Heads down must change what the host pings, so it can't be mood |
| B. **Heads down is a timed, portfolio-wide Quiet setting (no pings, no notices, cards still wait), shown in the Mood part because it is about you** | **chosen** | It reuses a rule that already exists (room Quiet), it lives on the host so the phone and the desk agree, and it shares nothing about how the operator feels |
| C. Heads down only on this device | rejected | The phone would still ping while the desk is heads down |

**Name.** "Focus time" collides with the Focus tab. "Do not disturb" is the phone's own system switch, which Arcadia can't control. **"Heads down"** is plain, everyday and free.

### 3.4 What a new card does during Heads down

| Option | Verdict | Why |
|---|---|---|
| A. Arrives as usual: amber, pulse, earcon, ping | rejected | It is exactly the interruption the vision forbids (F05 interruption firewall) |
| B. Hidden completely until the end | rejected | DESIGN.md §6.3: every status on screen is real. A count that lies breaks trust, and the operator can't choose to look |
| C. **Held: counted, still and grey. "○ 2 held" in `status.waiting`, with no pulse, no earcon, no announcement and no ping. At the end of Heads down they arrive together, once (F06 batch at natural breaks)** | **chosen** | Honest and silent. Amber is the operator's "needs you now", and during Heads down the operator has said not now |

- **One number, with two readings.** The Focus badge, the bar's Notifications part and Zen still read `cards.filter(needsYouNow).length`. During Heads down every surface draws that number as held: grey ring, no amber. Calm's rule 2 (two surfaces never show two counts) holds.
- **Cards that were amber before Heads down started** go held too. Pressing Heads down says "not now" to all of them, and the operator can see the number.
- **What still breaks through:** only the interrupt level (DESIGN.md §6.5): Stop and urgent banners in `elevation.alert`. They never come through the bar. Nothing at the interrupt level is pinged today besides Stop, so this design adds no new kind.
- **The end:** at the chosen time, or "I'm back", Heads down ends. The bar changes once: "▲ 2 need you" arrives with a single arrival pulse, and one polite announcement says "Heads down is over. 2 need you, 3 merged." The host sends one ping, "Heads down is over: 2 need you", through the existing push and only when N > 0.
- **Who ends it, and where the numbers come from.** The host ends Heads down, never a screen. Whether it ends by the timer or by "I'm back", the host makes the same single transition, freezes the batch (how many need you and how many merged during it) into a `lastEnded` record, and sends the one ping from that record. Every screen reads that record, so a phone that was asleep at the end and the desk agree on the numbers, and each screen announces the end once (§9.1).

### 3.5 What stays quiet when nothing needs the operator

| Part | Calm, nothing needs you | Drawn in |
|---|---|---|
| Status | The glyph for health and one short line ("3 working on 2 projects"). With nothing running: "◌ Nothing running" in idle grey. With Autopilot off, the line says so ("Autopilot off") because that is a fact the operator set | `ink.secondary`, `type.small` |
| Mood | The operator's last mood, or a hollow person outline and "Mood" on a desk (just the outline on a phone). No dot, no colour | `ink.muted` |
| Notifications | On a desk and a tablet, "Nothing needs you" in `ink.muted` with **no glyph**. A merged count since the last Got it, "● 3 merged", when there is one. On a phone this part is empty and takes no room | `ink.muted`; the ● is `status.done` |
| Whole bar | No amber anywhere, no motion except the working ring's slow turn (stopped under reduced motion), no badge, no sound | |

## 4. Each part, exactly

### 4.1 Status

```
 ◌ 3 working on 2 projects ›        (working)
 ● All clear ›                       (done: production on, nothing moving or waiting)
 ✕ Garden Log's build failed ›       (failed)
 ■ 1 blocked: waiting on checks ›    (blocked)
 ◇ Can't reach Arcadia · 9:12 AM ›   (unknown, stale or offline: never drawn as calm)
```

- **Glyph and line from `SystemWeather`.** `health` picks the glyph (DESIGN.md §3). `line` is the words, through `zenWords`. The weather never makes amber by itself: `attention` from weather is drawn here as the plain line ("Something needs you") with the glyph left to Notifications, so amber appears in **one** place in the bar.
- **Tap (or Enter) opens the reasons:** a small sheet listing `reasons`, one row each, with "Read at 9:41 AM". Hover shows the same as a tooltip on a desk; nothing is hover-only.
- **Autopilot off** is added to the line ("Autopilot off · 3 waiting") so the operator never mistakes a paused loop for calm.
- **Unknown:** when `weather()` fails or is older than twice its refresh interval, the line reads "Can't reach Arcadia" plus the time of the last good read, with the hollow diamond. Silence is never calm.

### 4.2 Mood

```
 🙂 Content                    ☾ Heads down        (desk: mood chip, Heads down button)
 🙂 Content · thinking 💭       ☾ Until 11:30 AM · I'm back      (Heads down on)
```

- **Mood chip:** the condition's emoji and word, plus the right-now state if one is set (it fades back after 5 minutes, as operator-presence.md says). Tapping opens the mood sheet (§5.7): the eight conditions, the right-now states, the operator's own emoji, and Clear.
- **Display-only, kept on this device,** `authority: none`. It is never sent to the host, an agent, Discord or the other device. Syncing it needs the operator's Decision first (operator-presence.md); the sheet says "Only on this screen" in `type.small`.
- **Never a status colour.** Mood has no dot in green, amber or violet. Feelings are not states of work, and "stressed" must never look like `failed`.
- **Heads down button:** ☾ "Heads down". Tapping opens a short choice: **25 min, 50 min, 90 min, Until I'm back**. The pick happens at once (it is reversible) and the toast offers Undo for `motion.duration.arrival`. While on, the button becomes ☾ "Until 11:30 AM" with **I'm back** beside it. The time is in `operator.timeZone`, per calm §3.5.
- **Expressive style** (the moonlet) is out of scope here. The bar draws the Quiet style only; the chip has room for the moonlet later.

### 4.3 Notifications

```
 ▲ 1 needs you · Number Trek: add a sound library?        [Show me]
 ▲ 3 need you · Number Trek: add a sound library? +2      [Show me]
 ○ 2 held until 11:30 AM                                   (Heads down)
 ● 3 merged since 7:02 AM ›                                (quiet news, nothing needs you)
   Nothing needs you                                       (calm, desk and tablet)
```

- **Needs you:** amber ▲, the count, then the first card's plain sentence (from `plain.ts`, through `zenWords`; with no plain sentence, its title through the same guard, then Zen's fallback). Order is Focus's order: decisions before failures, oldest first.
- **Show me** is the one button, a plain `.btn`, not the filled primary: the ▲ already marks it, and a filled button in the chrome on every page would pull the eye harder than the Card it points to. It opens Focus with that card on the stage (`#/?card=…`, as index rows already do). The bar never shows options and never answers: only a Card asks.
- **Quiet news:** when nothing needs you, the merged count since the last Got it, from the same digest as Focus's "Since" line. Tapping opens that digest, open. It is not amber, never pulses and is never announced.
- **Arrival:** a new needs-you card gives the ▲ one arrival pulse, then it stays still. The existing announcer has already said it once; the bar adds no second announcement.
- **Held** (Heads down): grey ○ `waiting`, the number, "held until <time>". No first sentence, so a glance doesn't pull the operator into it. Tapping says "Show anyway", which opens Focus without ending Heads down.
- **Never zero in amber, and never two numbers.** It reads the same count as the Focus badge.

## 5. Every width, both schemes

The breakpoints are the app's own: phone ≤ 700 px (`PHONE_QUERY`), tablet 701 to 1100 px, desk above that. The bar is one row of `size.target.min` (44 px) at every width. It never wraps to two rows: parts shorten instead, in this order: the notification's sentence goes first, then the status line shortens to its count, then the mood word goes and only its emoji is left.

### 5.1 Desk (1280 px), docked, two need you

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ ◉ arcadia   [Focus ²]  Activity  Projects                               🧪 Lab   📱 Pair  ◐  │
│ ◌ 3 working on 2 projects ›  🙂 Content  ☾ Heads down   ▲ 2 need you · Number Trek: add a sound library? +1  [Show me] ⇲ │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
  (sky gap)
  ┌ Focus ───────────────────────────────────────────────┐
```

The parts sit in three zones: Status at the left, Mood in the middle, Notifications at the right. Thin `line.subtle` dividers sit between the zones, and the dock button is at the far end. The bar's content lines up with `.main`'s 1440 px column.

### 5.2 Desk, calm

```
│ ● All clear ›           🙂 Content  ☾ Heads down          ● 3 merged since 7:02 AM ›   Nothing needs you  ⇲ │
```

### 5.3 Desk, Heads down, undocked

```
┌ header ───────────────────────────────────────────────────────────────┐
│ ◉ arcadia   [Focus ○2]  Activity  Projects                ...          │   ← badge drawn held: grey ring, no amber
└───────────────────────────────────────────────────────────────────────┘
  (sky gap)
  ╭ status bar (undocked, scrolls with the page) ─────────────────────────╮
  │ ◌ 3 working ›   🙂 Content  ☾ Until 11:30 AM [I'm back]   ○ 2 held ⇱ │
  ╰───────────────────────────────────────────────────────────────────────╯
```

### 5.4 Tablet (820 px), docked, two need you

```
│ ◌ 3 working ›   🙂 Content  ☾   ▲ 2 need you  [Show me]  ⇲ │
```

The status line shortens to its count, and the Heads down button shows only ☾ (its name is still "Heads down"). The card's sentence moves into Show me's accessible name.

### 5.5 Phone (360 px), undocked by default, two need you

```
┌──────────────────────────────────┐
│ ◉ arcadia  [Focus ²] Activity ⋯  │  header (unchanged)
└──────────────────────────────────┘
 ╭────────────────────────────────╮
 │ ◌ 3 working  🙂      ▲ 2 [Show me] ⇱ │  one row; Show me is ≥ 44 px
 ╰────────────────────────────────╯
```

On a phone, Heads down lives at the top of the mood sheet (§5.7), so the row keeps room for Show me. Weather stays in More as well, because the bar can scroll away when undocked.

### 5.6 Phone, Heads down

```
 ╭────────────────────────────────╮
 │ ◌ 3  ☾ 11:30 [I'm back]     ○ 2 ⇱ │
 ╰────────────────────────────────╯
```

While Heads down is on, its time and I'm back take the mood emoji's place, and the status line shortens to its count. The time stays a button: tapping "☾ 11:30" opens the mood sheet, whose Heads down box then reads "Heads down until 11:30 AM" with [+25 min], [Change end time] and [I'm back], and the mood choices below it. So the operator can extend Heads down, change its end or set a mood without ending it and releasing the batch.

### 5.7 Phone, the mood sheet

A bottom sheet in the Overlay layer at `radius.sheet`, with focus moved to its first control:

```
 ┌──────────────────────────────────┐
 │ How are you?                     │
 │ ┌ Heads down ──────────────────┐ │
 │ │ [25 min] [50 min] [90 min]   │ │
 │ │ [Until I'm back]             │ │
 │ │ Holds pings and notices.     │ │
 │ └──────────────────────────────┘ │
 │ Overall                          │
 │ 😌 Calm  🙂 Content  🎯 Focused   │
 │ 🤩 Stoked  🥱 Tired  😣 Stressed  │
 │ 😔 Low   😜 Playful               │
 │ Right now (fades in 5 min)       │
 │ 💭 Thinking  ⌨️ Typing  …  ＋ Own  │
 │ Only on this screen.     [Clear] │
 └──────────────────────────────────┘
```

On a desk and a tablet, the same content opens as a popover under the chip, and Heads down keeps its own button.

### 5.8 Light, dark and transparency

- **Tokens only** (DESIGN.md §1). Light and dark come from the token files; the bar adds no colour. Every pairing it uses is already in the AA-checked list: `ink.*` on `surface.panel` and `surface.raised`, and `status.*` as glyphs.
- **Docked over the sky:** the bar uses the header's own `surface.panel` with `blur.chrome`, so contrast is proven the same way as the header (worst-case sky).
- **Undocked:** a plain View `.panel`, with no blur and no shadow.
- **Reduced transparency:** both states use `surface.raised` with no blur.
- **Greyscale:** every part is a glyph, a number and a word. Held ○ and needs-you ▲ are different shapes, not only different colours.

### 5.9 Reduced motion

| Motion | Normal | Reduced |
|---|---|---|
| Dock and undock | 8 px slide and fade, `settle` | cross-fade |
| ▲ arrival | one pulse over `arrival`, then still | a single static change |
| `working` ring | slow rotation | still arc |
| Heads-down end | ▲ arrives with one pulse | static change |
| Right-now mood fading back | fades over `quick` | instant swap |

## 6. The states, in one table

| State | Status | Mood | Notifications | Amber? |
|---|---|---|---|---|
| Calm, moving | ◌ 3 working | last mood | "Nothing needs you" (desk); empty (phone) | no |
| Calm, with news | ● All clear | last mood | ● 3 merged since 7:02 AM | no |
| Needs you | ◌ 3 working | last mood | ▲ 2 need you · sentence · Show me | **yes, ▲ only** |
| Heads down | ◌ 3 working | ☾ Until 11:30 AM · I'm back | ○ 2 held | no |
| Heads down just ended | unchanged | last mood | ▲ 2 need you, one pulse | yes |
| Can't read | ◇ Can't reach Arcadia · 9:12 AM | last mood | ◇ "Can't tell" in `ink.muted` | no |
| Zen calm home | the bar is hidden; it returns with Full view | | | |

## 7. The flow-state rule, checked

The vision says: "To keep the operator in a flow state by reducing context switching and interruptions during focus periods."

| Rule | How the bar keeps it |
|---|---|
| No new interruptions during focus | In Heads down: no pulse, no earcon, no announcement, no ping and no amber. New cards are held and counted in grey. Only Stop and urgent banners at the interrupt level come through, and never through the bar |
| Amber only where the operator is needed | One source (`needsYouNow`), drawn in one place in the bar (the ▲ in Notifications). Weather's `attention` stays words. Mood never uses status colours. Zero is never drawn |
| Batch at natural breaks (F06) | The end of Heads down is the break: one change, one announcement, one ping |
| One thing (F01) | Only the first card's sentence shows, then "+N". There is one button, Show me |
| No context switch to look | Every fact is on the bar; reasons and the digest open in place. Show me is the only way out, and it goes to the one place that answers |
| The bar never adds a question | It points to the Card. Only a Card asks |

## 8. Screen reader, keyboard and voice

### 8.1 Structure

- The bar is a `<section role="region" aria-label="Status bar">` **placed in the DOM right after the header**, in both states. Docking changes only `position: sticky` and the surface, never the reading order, so a screen reader and Tab meet it in the same place whether it is docked or not.
- Inside, it is a `role="toolbar"` with roving `tabindex`: **one Tab stop** enters the bar, and Left/Right move between its controls (status, mood, Heads down or I'm back, Show me, dock). Home and End jump to the ends. Tab leaves for the page.
- Each control's accessible name is the whole fact:

| Control | Accessible name |
|---|---|
| Status | "Arcadia: 3 working on 2 projects. Show reasons." |
| Status, unknown | "Can't reach Arcadia. Last read 9:12 AM. Show reasons." |
| Mood chip | "Your mood, only on this screen: content. Change." / "Set your mood." |
| Heads down | "Heads down. Holds pings and notices." |
| While on, the time | "Heads down until 11:30 AM. Change or extend." |
| While on, I'm back | "Heads down until 11:30 AM. I'm back." |
| Show me | "2 need you. First: Number Trek, add a sound library? Show me." |
| Held | "2 held until 11:30 AM. Show anyway." |
| Quiet news | "3 merged since 7:02 AM. Show each." |
| Dock | "Undock the status bar" / "Dock the status bar" |

### 8.2 What is announced, and what is not

All announcements go through the one polite live region (`client/announcer.tsx`). The bar itself is **not** a live region.

| Event | Announced? |
|---|---|
| A new card that needs you | Already announced once by `useCardAnnouncements`. **The bar adds nothing** |
| The same, during Heads down | **Not announced.** It is held and joins the end-of-Heads-down batch |
| Status line changes (working → all clear) | Not announced: it is ambient |
| Weather turns failed or blocked | Not announced by the bar. A failure that needs the operator arrives as a card |
| The operator's own mood change | Confirmed once: "Mood set: tired. Only on this screen." |
| Heads down starts | "Heads down until 11:30 AM. Pings and notices held. Say or press I'm back to undo." The I'm back control is in the bar at once, so undo never depends on a toast's timing |
| Heads down ends (by the timer or I'm back) | "Heads down is over. 2 need you, 3 merged." Once per screen, from the host's `lastEnded` record (§9.1) |
| Dock or undock | "Status bar docked." / "Status bar undocked; it scrolls with the page." |
| Merged count grows | Not announced |

Focus never moves on its own. An arrival never steals focus.

### 8.3 Keyboard

- **Alt+B** (Option+B on a Mac, matched by `e.code` like Alt+V for voice; ignored when AltGr is held or focus is in a text field, so it never eats a typed character or a browser menu key) moves focus to the bar's first control from anywhere, and the screen reader says "Status bar, toolbar".
- Enter or Space acts; Escape closes the reasons sheet, mood sheet or Heads down choice and returns focus to the control that opened it.
- The app has no skip links today. The bar needs none: it is the first region after the header, a landmark the rotor lists, and Alt+B reaches it.
- The focus ring is `line.focus` at 2 px with a 2 px offset, and it is never clipped by the docked bar's edges (the bar keeps 4 px of inner padding, as `.places` does on a phone).

### 8.4 Voice

Push-to-talk, using the grammar in `voice/grammar.ts`. Each command is read back. All of them are reversible, so they act at once and offer undo (UX-VISION §3.9).

| Say | Does | Read back |
|---|---|---|
| "How's it going" / "what needs me" (existing) | Speaks the bar's facts in **spoken order**: what needs you first, then status, then Heads down if on. Mood is never spoken unless asked | "2 need you. First, Number Trek wants to add a sound library. Arcadia: 3 working on 2 projects." |
| "Heads down", "heads down for 50 minutes", "heads down until 11" | Starts Heads down. A clock time means its next occurrence in the device's own zone, so DST is the device's; the client sends the exact instant. A time already past, or more than 12 hours away, is not guessed: "That time has passed. For how long?" | "Heads down until 11:30. I'll hold pings and notices. Say I'm back to end it." |
| "I'm back", "end heads down" | Ends it and gives the batch | "Welcome back. 2 need you, 3 merged." |
| "What's held" | Speaks the held count and the first sentence, without ending Heads down | "2 held. First, Number Trek wants to add a sound library." |
| "I'm feeling tired", "set my mood to tired", "clear my mood" | Sets mood on this device | "Mood set: tired. Only on this screen." |
| "Show me" (existing) | Opens the first card on Focus | the card is read, as today |
| "Dock the bar", "undock the bar" | Moves it | "Status bar docked." |
| "Why" / "status reasons" | Speaks the reasons | the `reasons`, one per sentence |

- **Unprompted speech: never.** The bar never speaks on its own, not even when Heads down ends. The end is an announcement in the live region and a ping, and Arcadia's voice stays silent unless the operator asks (eyes-free §3.3).
- **VoiceOver:** the toolbar offers custom actions: "Show me", "Heads down", "I'm back", "Dock" or "Undock". These go through the same read-back as speech. With VoiceOver on, Arcadia's voice is off and the read-backs go to the live region (eyes-free §6).
- **Sound off:** each earcon still has its visual twin. During Heads down there is no earcon to twin, because nothing arrives.

## 9. API

The web app needs one new read and two writes, all on the host. No new channel, authority or endpoint kind.

```ts
// contract/operator.ts
export interface HeadsDownOn { id: string; since: string; until: string | null; /* ISO; null = until I'm back */ }
export interface HeadsDownEnd {
  id: string;               // the same id as the HeadsDownOn it ends
  since: string; endedAt: string;
  endedBy: "timer" | "back";
  needYou: number;          // needsYouNow(open cards) at endedAt
  merged: number;           // tasks with since <= mergedAt < endedAt
}
export interface HeadsDown { current: HeadsDownOn | null; lastEnded: HeadsDownEnd | null; heldCount: number; }
headsDown(): Promise<HeadsDown>;                                                 // GET    /heads-down
setHeadsDown(o: { minutes: number } | { until: string } | { indefinite: true }): Promise<HeadsDown>; // POST   /heads-down
endHeadsDown(): Promise<HeadsDown>;                                              // DELETE /heads-down
```

- **Start and extend.** POST with Heads down off starts one with a new `id`. POST while it is on changes only `until` (extend, change the end, or make it indefinite) and keeps `id` and `since`, so nothing is released.
- **Holding.** `notify.ts`: while `current` is set, no pings. `heldCount` is `needsYouNow(open cards)` while on, 0 when off. `needsYouNow` is unchanged; a new `held(cards, headsDown)` view decides how to draw it, so the one number stays one number.
- Mood stays in local storage, `arcadia.presence`, in operator-presence.md's shape. No API.

### 9.1 The end, exactly once

- **One transition, on the host.** `endHeadsDown(id, endedBy)` moves `current` to `lastEnded` only if `current.id` still equals `id` (compare and set in the same write). The loop tick calls it with `"timer"` when `until <= now`; DELETE calls it with `"back"`. Whichever comes first wins; the other finds `current` gone and does nothing, and DELETE then simply returns the record that won. A screen never ends Heads down by its own clock: past `until`, it keeps drawing "held" until the host's next read shows `lastEnded`, at most one tick later.
- **The batch is frozen at the end.** In that same write the host counts `needYou` with `needsYouNow` over the open cards, and `merged` over the tasks whose `mergedAt` (the field the digest's merged count already reads) falls in `[since, endedAt)`. The numbers never change afterwards, so the ping, the announcement and "Welcome back" all say the same thing on every device.
- **One ping.** The transition queues the ping "Heads down is over: N need you" only when `needYou > 0`, through the existing outbox with the dedup key `heads-down-end:<id>`. A retried tick or a crash after queueing cannot send a second one.
- **One announcement per screen.** A screen announces `lastEnded` once, then stores its `id` in local storage (`arcadia.headsDown.announced`); tabs on one device share it, so they announce once together. The screen that pressed I'm back announces from the DELETE response. A screen announces a `lastEnded` only if it read this Heads down as `current` while open, or `endedAt` is under 15 minutes old; a screen first opened later shows the bar as it is, with no announcement and no arrival pulse.
- The host keeps only the latest `lastEnded`; the next start replaces it.

## 10. Seams, so the bar could ship as an extension

Mira is answering whether and how. This design only keeps the seams clean so that either answer works.

- **A bar is a host of ordered segments.** It owns docking, width rules (what shortens first), the toolbar keyboard, the reduced-motion rules and the announcement policy, including the Heads down hold.
- **A segment is three separable pieces:**
  1. a **read**: its data source (`weather()`; local presence plus `headsDown()`; `cards()` plus the digest);
  2. a **pure summary**: `summarize(data, ctx) → { glyph: Status | null, short, long, spoken, accessibleName, attention: boolean, action? }`. `ctx` carries the width class and Heads down;
  3. a **renderer**: it draws the summary with the bar's shared pieces (`StatusGlyph`, the chip, the button) and tokens only.
- **Rules a segment can't break** (the host enforces them, so a third-party segment couldn't either):
  - only a segment whose `attention` comes from `needsYouNow` may draw amber;
  - announcements go through the host, which holds them in Heads down;
  - every string passes `zenWords`;
  - a segment can't ask a question; its action can only navigate.
- With those seams, the three parts are three first-party segments. A fourth (say, the off-duty line from F12, or a Project's own build light) is a new segment, not a new bar.

## 11. Build brief for Ellis

Design only: no app code changed here. Build in this order. Each slice ships on its own and is reversible.

| # | Slice | Size | Done when |
|---|---|---|---|
| 1 | **Bar shell:** `components/StatusBar.tsx` after the header in `Shell`; the region and toolbar with roving tabindex; docked/undocked with per-device memory and the defaults in §3.1; the width rules in §5; reduced motion and transparency; hidden on Zen's calm home | **M** | Keyboard walk passes (Tab, arrows, Home/End, Alt+B, Escape); 360/820/1280 screenshots in light and dark match the sketch; DOM order is the same in both states |
| 2 | **Status segment** from `weather()` and the loop switch, with reasons sheet and unknown/stale; remove the desk `Weather` from `ChromeTools` | **S** | Health is drawn once on a desk; the line passes `zenWords`; the reasons open by tap and key |
| 3 | **Notifications segment:** the `needsYouNow` count, first sentence, Show me, quiet merged count from the digest | **S** | The bar and the Focus badge show the same number in every fixture; no amber at zero (the literals test extended) |
| 4 | **Mood segment and sheet,** on this device only, operator-presence.md's shape and fade | **M** | Never sent to the host (a network test); no status colour used (lint); sheet keyboard and Escape |
| 5 | **Heads down:** the host endpoints and `notify.ts` hold (§9); the held reading on the badge, the bar and Zen; the announcer and earcon hold; the single end transition and frozen `lastEnded` batch (§9.1) | **L** | During Heads down, a new card makes no ping, no earcon, no announcement and no amber on any surface. Tests end it by the timer, by I'm back, and by both racing: each gives exactly one `lastEnded`, one ping (none when `needYou` is 0) and one announcement per screen, with `needYou` and `merged` from the frozen batch; extending keeps the `id` and releases nothing |
| 6 | **Voice and VoiceOver:** the grammar lines in §8.4, custom actions | **S** | `voice.test.ts` covers each phrase; read-backs match §8.4 |
| 7 | **Segment seams** (§10) kept as plain modules, `design/bar/*.ts` pure summaries with tests | **S** | Each summary is pure and tested without React |

Overall: **L**. Slices 1 to 3 (about **M** together) give the bar without any host change. Slice 5 is the only one touching the host.

## 12. Riskiest assumption, and its test

**Assumption:** a second chrome row on a desk is welcome, not more clutter. **Cheapest test:** build slices 1 to 3 with the bar docked by default on desks, and record dock and undock presses per device for a week. If the operator undocks within a day on the desk, make undocked the desk default too. The design holds either way.

**Second risk:** a held card that expires (a permission with a time limit) is missed during Heads down. **Test:** count held cards answered after their deadline over the first week of slice 5. If any are, a card with a deadline inside the Heads down window becomes the one kind that comes through at its deadline, still as a notice, not an interrupt.

## 13. Open

- Off duty (F12) and "Enough for today" (F13) fit as a fourth segment or as a longer Heads down; they are not designed here.
- The Expressive mood style (the moonlet) in the bar.
- Whether mood should ever sync across devices: that needs the operator's Decision (operator-presence.md).
- Whether the bar becomes an extension, and how: Mira's answer.
