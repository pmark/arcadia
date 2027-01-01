---
title: Calm by design, the digest and the morning brief
status: design for the operator's review, 2026-12-14
description: Amber only when the operator is needed now; a plain "Nothing needs you." state; a "Since <time>" digest line on return; a morning brief on the phone, read aloud when voice is on. Every time in the operator's time zone.
---

# Calm by design, the digest and the morning brief

**Status:** design for the operator's review, 2026-12-14. Nothing new here is built yet; §2 lists what already is. It grants no authority and changes no gate. Designed by Iris for the plan "Calm by design, with a since-you-were-away digest", at quick depth: no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md) (§3 status vocabulary, §6.5 attention), [UX-VISION.md](../UX-VISION.md), the yes contract in [eyes-free-loop](../eyes-free-loop/README.md) §4 and Zen's plain-words guard in [zen](../zen/README.md) §6. Sketch: [prototypes/calm.html](../prototypes/calm.html). Screenshots (360 px phone and 1280 px laptop, light and dark) are in the workspace asset store, not git: `asset:arcadia/design/calm/laptop-calm-{light,dark}.png`, `phone-needs-*`, `phone-brief-*`, `phone-variants-*`.

**The plan's bar, word for word:** "When nothing needs the operator, Focus says so plainly and shows no amber." "Amber appears only for items that need the operator now." "On return, Focus shows 'Since <time>: N merged, N stuck, N need you', expandable to one row each." "A morning brief is available on the phone and read aloud when voice is on." This task adds: "Times are shown in the operator's time zone."

## 1. The design in one sentence

**One rule decides amber, one number counts it everywhere, and when that number is zero Focus says "Nothing needs you." with a green check, a quiet line about what is moving and, after time away, one line saying what changed.**

```
 needs you now ──▶ amber ▲  (the only source of amber)
 stuck         ──▶ crimson ✕ / violet ■   (counted, never amber)
 merged        ──▶ green ●                (counted, never amber)
 everything else ─▶ blue, grey, or nothing
```

## 2. What exists today, and where amber leaks

Audit of `apps/web` and `src/loop` at `aece6238f`. A leak is amber on something that does not need the operator now. Slice 1 is built: the full, test-kept list of every amber use, with what each became, is [amber-audit.md](amber-audit.md).

| # | Where | What it does today | Leak? | Fix (§3.1) |
|---|---|---|---|---|
| L1 | `Focus.tsx` `PlansWaiting` | Draft plans get the amber ▲ and the section glyph turns amber | **yes**: a draft waits for a Start, but nothing is stuck and nothing asks | `waiting` (grey ring with a gap). Amber only when the loop raises the "Start it?" card (Zen §3.1) |
| L2 | `Plans.tsx` `STATUS.draft`, `DESIGN_STATUS.choosing` | Draft plans and designs "choosing" are amber | **yes** | `waiting`; a design choice that truly needs the operator arrives as a card |
| L3 | `NewProject.tsx` | A setup line that couldn't run is amber | **yes**: it is a failure | `failed` |
| L4 | `WaitingCards` heading | Amber ▲ even when every row is an unanswerable notice | edge | Heading counts only cards with options (§3.1) |
| L5 | `App.tsx` Focus badge, `waiting` | Counts open `needs-you` and `failed` cards | partly: a given-up failure card *does* ask (Retry / Set aside), a notice doesn't | Count by the one predicate (§3.1) |
| L6 | `loopSource.ts` weather | `attention` when a `needs-you` card is open, but misses a given-up failure card | **no** leak, but a miss | Use the same predicate, so the sky and the badge always agree |
| L7 | Stage, nothing to act on | "Nothing open to act on: every step is done or running." | not amber, but not plain | §4 |
| — | `projectHealth` / `boardStepStatus` | `attention` only from a task at `needs-you` (which always has an open card) | no | keep |

Also built and reused: `Zen.tsx` calm home ("All calm."), `zen.ts`, `plain.ts` (plain sentences), `notify.ts` + `push.ts` (ntfy, Pushover, Discord pings with dedup), the voice `readBack` setting and `speak()`, and `task.mergedAt` (velocity's merge time). Nothing records when the operator last looked, and no surface uses a set time zone: `Focus.tsx` `clock()` uses the browser's zone and `velocity.ts` hard-codes `America/Los_Angeles`.

## 3. Choices made

### 3.1 What makes amber: one predicate

| Option | Verdict | Why |
|---|---|---|
| A. Amber for anything the operator could act on (drafts, yours, to merge, failures) | rejected | That is most of the board; amber stops meaning anything, which is today's leak |
| B. Amber only for open `needs-you` cards | rejected | A worker that gave up raises a failure card with Retry / Set aside; nothing moves until the operator answers, so it needs him now |
| C. **Amber for an open card that has options and no answer** | **chosen** | It is exactly "only the operator can move this, now". It covers questions, permissions, given-up failures and the "Start it?" card, and nothing else |

```ts
// apps/web/src/design/attention.ts: the one source; a project's health on the host uses the same rule.
export const needsYouNow = (c: DecisionCard) => c.answer === null && c.options.length > 0;
// In the browser, a card whose answer is held in the undo strip is left out too (rule 4).
```

**Rules that follow:**

1. `status.attention` is produced only by `needsYouNow`, directly (the card) or through its object (the step, project or plan that holds the card). A literal `status="attention"` anywhere else fails a lint test (§9, slice 1).
2. **One number.** Two surfaces never show two counts. Since 2027-01-01 the header's badge, the Portfolio, Everything, the spoken summary, the spoken brief and the voice menu count as the home screen does (`needCount` in `apps/web/src/views/one.ts`): requests with one cause once, finished changes and waiting sites too, and not what was put off. What was put off is kept on the device, so the host never says a number: its brief opens with the greeting alone. The weather glyph says how Arcadia itself is doing and never counts, because the badge beside it does. The Focus Board keeps its own count of steps and cards, and shows no badge beside it.
3. **The row shows what the object is; amber shows that it's yours.** A given-up failure is a crimson ✕ row inside the amber "Needs you" group. A question is an amber ▲ row.
4. An answer held in its undo window (`pending`) stops counting at once; Undo brings it back.
5. Amber is never a fill or a panel background. It is the ▲ glyph, the badge, and the Card's 4-pixel edge. One arrival pulse, then still (DESIGN.md §3).
6. **Never zero in amber.** At zero there is no badge, no ▲, no amber edge anywhere on the page.

**Stuck** (crimson or violet, never amber) means *stopped, and not the operator's yet*: a failed task the loop will retry, a step blocked by a failed or waiting dependency, a pull request whose checks failed, a plan held by a rail (paused, spend cap, OFF switch) with work queued. If Arcadia gives up, it raises a card, and the item moves from stuck to need you; it is never counted in both.

### 3.2 What Focus says when nothing needs you

| Option | Verdict | Why |
|---|---|---|
| A. An empty stage | rejected | Silence is not a statement; the operator can't tell calm from broken |
| B. "All calm." (Zen today) | rejected for Focus | "Calm" can mean "nothing is running", which is a different fact |
| C. **"Nothing needs you." plus one line on what is moving** | **chosen** | It says the one thing the operator wants to know, in his words, and the line carries the rest. Zen adopts the same sentence, so the two layers never disagree |

The glyph is the green `done` circle, standing for *your queue is clear*. The stage panel stays `surface.featured` (violet tint), never amber.

### 3.3 When "since" starts, and where it is kept

| Option | Verdict | Why |
|---|---|---|
| A. Per device (Zen §5.4) | rejected | Phone and big screen are one session (UX-VISION §5); a look on the phone must count on the laptop |
| B. Since the last ping | rejected | Pings are rare by design; it would show days |
| C. **On the host, per operator: the marks move only when the operator presses "Got it" on a recap, on any device** (revised by the Zen launchpad plan, step zen-handoffs; it first moved while a device showed Focus, Zen or the brief) | **chosen** | One answer everywhere; the brief and the digest share it, and looking never moves it |

- **Seen:** only a deliberate act moves `lastSeenAt`. Revised by the Zen launchpad plan (step zen-handoffs): a page being open, visible, focused, paired, woken, hovered, scrolled or left on a timer records nothing, and opening the brief records nothing. The 10-second and 5-minute seen timers are gone.
- **Got it:** acknowledges the recap that was shown, through the time the host composed it (`Digest.at`). A row that arrived after that stays unread on every device. "Got it" resolves no request: only a confirmed answer or completion does.
- **What Got it records:** `lastSeenAt`, `digestSince` and `ackedThrough` all become the shown recap's `Digest.at` (never later than now, never earlier than an earlier Got it). An older client that sends no snapshot acknowledges through now.
- **The recap after Got it** starts at `ackedThrough` and lists only rows that arrived after it. With none, the line folds away. As soon as something newer arrives, the line comes back with just that row, at once, on every device. There is no 30-minute wait.
- **A host where nothing was ever acknowledged** (no marks at all) shows a read-only first recap over the last 12 hours. Reading it writes no mark.
- **Older stored marks** (a `lastSeenAt` written by the old passive look, with no `ackedThrough`) keep their old reading: 30 or more minutes after `lastSeenAt` the recap starts there, and under 30 minutes it follows the frozen `digestSince`, or shows no line when there is none. The first Got it replaces them.

This supersedes Zen §5.4's "kept per device". Zen's "what finished" line keeps its own cutoff on each device (`arcadia.zen.seen`). Only an explicit Got it moves it, through the same snapshot; rendering and reading aloud do not. With no cutoff, it starts at the beginning of today.

### 3.4 What the three numbers count

| Word | Counts | Window | Glyph |
|---|---|---|---|
| **merged** | tasks whose `mergedAt` falls after `digestSince` (work done without a PR counts when it lands, as velocity does) | since | green `done` ● |
| **stuck** | items stuck now (§3.1) | now; rows that became stuck after `digestSince` are marked "new" | crimson ✕ (failed) or violet ■ (blocked), per row |
| **need you** | `needsYouNow` cards now: the same number as the badge | now; rows raised after `digestSince` are marked "new" | amber ▲ **only when N > 0**; at 0, a hollow muted ring |

"Merged" is what happened; "stuck" and "need you" are where things stand, so the line never says "0 need you" while the badge says 2.

### 3.5 The operator's time zone

| Option | Verdict | Why |
|---|---|---|
| A. The browser's zone (today's `clock()`) | rejected | The ping, the brief and the spoken digest are written on the host, which has no browser; the phone and laptop could disagree |
| B. Hard-coded Pacific (today's velocity) | rejected | Wrong for any other operator, and for this one when travelling |
| C. **One host setting, `operator.timeZone` (IANA), default the host's own zone, shown and changeable in Settings** | **chosen** | One source for every surface, written or spoken |

**Formatting rules** (one helper, `operatorTime(iso, tz, now)`, shared by the web app, the brief and the ping):

| Age of the time, in the operator's zone | Shown | Spoken |
|---|---|---|
| under 1 minute | just now | just now |
| under 60 minutes, for "updated" stamps only | 13 min ago | thirteen minutes ago |
| today | 7:02 AM | seven oh two this morning |
| yesterday | yesterday 6:40 PM | yesterday at six forty in the evening |
| within 6 days | Mon 6:40 PM | Monday at six forty in the evening |
| older | Dec 3 | December third |

- "Since <time>" always uses a clock time, never "3 hours ago": the operator remembers when he left, not how long.
- "Today", "yesterday" and the brief's morning are computed in `operator.timeZone`, never UTC.
- When the device's own zone differs from `operator.timeZone`, every shown time gets the zone's short name ("7:02 AM PST"), so a traveller is never misled. Spoken times never add it.
- `<time datetime>` always carries the UTC instant, and its `title` the full date, so nothing is lost.
- Velocity's `VELOCITY_TIME_ZONE` reads the setting (slice 4).

### 3.6 The morning brief

> 2027-01-01: the screen now opens on project names alone, and this brief's lines are one fold in it. The first view and its words are in [`docs/design/next-step/README.md`](../next-step/README.md#todays-brief).

| Option | Verdict | Why |
|---|---|---|
| A. A model-written summary | rejected | Deterministic first; the numbers must match the badge exactly |
| B. The digest pushed at a time | rejected alone | It says what changed, not what today holds |
| C. **A composed brief: the need-you headline, the digest line, up to two highlights, and what is next; one function feeds the ping, the screen and the voice** | **chosen** | One set of words wherever it is read or heard; the voice says exactly what the screen shows (Zen §3.5) |

- **When:** daily at `brief.at`, default **7:30 AM in `operator.timeZone`**, changeable, with an Off switch. Its "since" is the recap's start: the last Got it's snapshot (`ackedThrough`). With no marks, or with older stored marks whose under-30-minutes reading gives no start, it covers the last 12 hours (the overnight fallback). Opening, reading or hearing the brief writes no mark and resolves no request.
- **Where:** a phone ping through the configured push backends (ntfy, Pushover; no new channel and no new messaging authority: it is the loop's existing ping, one more kind), and the **Brief** view at `#/brief`, reachable from the ping, from the digest line ("Today's brief") and by voice. With no push set up, the brief waits in the app and Settings says how to get it on the phone.
- **Not pinged** when the operator pressed Got it in the 30 minutes before `brief.at`. A page left open is no longer taken as looking. Not built yet; the brief is always in the app.
- **Read aloud when voice is on:** with the `readBack` setting on, opening the brief speaks it once. With VoiceOver on, Arcadia's voice stays off and the brief is the live region's text, as eyes-free §6 sets. "Brief me" or "morning brief" speaks it at any time. Reading changes nothing, so it never waits for "yes"; it ends with "Say show me to answer the first." when something needs him.
- **Limits:** at most 5 lines and 70 words, about 25 seconds spoken. Every string passes `zenWords` (no ids, slugs, paths or persona names).

## 4. The screens

### 4.1 Focus: nothing needs you, just back

```
┌───────────────────────────────────────────────────────────────┐
│ ◐ Autopilot on                                    as of 9:41 AM│ ← header (unchanged)
├───────────────────────────────────────────────────────────────┤
│ Since 7:02 AM:  ● 4 merged   ✕ 1 stuck   ○ 0 need you      ›  │ ← digest line (§4.3)
├───────────────────────────────────────────────────────────────┤
│                                                               │
│   ●  Nothing needs you.                                       │ ← type.title, green done
│      3 working on 2 projects. Next up: Number Trek's sound.   │ ← one line, type.small
│                                                               │
│                                          Today's brief ›      │ ← quiet, mornings only
├───────────────────────────────────────────────────────────────┤
│ ◎ Number Trek   ●●●◐○○   4/6    2 ⟳                        ›  │ ← quiet counts: no amber
│ ◎ Garden Log    ●●✕○     2/4                               ›  │
└───────────────────────────────────────────────────────────────┘
```

No amber anywhere: no badge on the Focus tab, the weather glyph shows `working`, the project rows' counts are quiet. Drafts waiting for a Start sit under Plans with a grey ring.

### 4.2 The calm stage's variants

The headline is always one of these. Only the first is calm; "unknown" is never drawn as calm (DESIGN.md §3).

| State | Glyph | Headline | Line |
|---|---|---|---|
| clear, moving | ● done | Nothing needs you. | 3 working on 2 projects. Next up: Number Trek's sound. |
| clear, idle | ● done | Nothing needs you. | Nothing is running. Autopilot is off. *(button: Turn on)* |
| clear, stuck | ● done | Nothing needs you. | 1 stuck: Garden Log's export, retrying at 10:15 AM. |
| can't read the cards | ◇ unknown | Can't tell what needs you. | The host isn't answering. Last read 9:12 AM. |
| read is stale (older than twice the refresh interval) | ◇ unknown | Can't tell what needs you. | Last read 8:40 AM. *(button: Refresh)* |

### 4.3 The digest line, folded and open

Folded: one line, a disclosure button. Its accessible name is the whole sentence: "Since 7:02 AM: 4 merged, 1 stuck, 0 need you. Show each."

```
 Since 7:02 AM:  ● 4 merged   ✕ 1 stuck   ▲ 2 need you                ⌄
 ─────────────────────────────────────────────────────────────────────
 ▲  ◎ Number Trek   Add a sound library?                   8:15 AM  new ›
 ✕  ◎ Garden Log    Export: checks failed, Retry or Set aside? 7:50 AM new ›
 ✕  ◎ Garden Log    CSV import: retrying                   9:20 AM  new ›
 ●  ◎ Number Trek   Level map                              8:58 AM     ›
 ●  ◎ Number Trek   Score screen                           8:31 AM     ›
 ●  ◎ Garden Log    Plant list                             7:40 AM     ›
 ●  ◎ Garden Log    Watering reminders                     7:12 AM     ›
                                                        [ Got it ]
```

- **Order:** need you, then stuck, then merged; newest first in each.
- **One row each,** as the plan says: glyph, project mark, plain title (through `zenWords`), time in the operator's zone, "new" when it arrived after `digestSince`, and a chevron. A row opens its object on the stage (the card, the step, or the merged step with its pull request), as index rows already do.
- **More than 12 rows:** the first 12, then "Show 9 more". Nothing is cut silently.
- **All zero:** "Since 7:02 AM: no changes." with no glyphs and nothing to open.
- **Where:** always the first line under the header, on every Focus state, so it is learned once. On a phone it wraps to two lines: the time, then the three counts.

### 4.4 Focus: something needs you

The amber appears in exactly four places, all the same number:

```
 [ Focus ▲2 ]  Projects                         weather ▲            ← badge + sky
 Since 7:02 AM:  ● 4 merged   ✕ 1 stuck   ▲ 2 need you          ›    ← the count
┃▲ Number Trek: the builder wants to add a sound library.           ← the Card, amber edge
┃  [ Allow · suggested ]  [ Don't allow ]
```

### 4.5 The morning brief: the phone ping

```
┌──────────────────────────────────────┐
│ ARCADIA                       7:30 AM │
│ Good morning. 2 things need you.     │ ← title: the need-you headline
│ Since 10:48 PM yesterday: 6 merged,  │
│ 1 stuck. Next: Number Trek's sound.  │ ← body: digest line + next
└──────────────────────────────────────┘
```

With nothing needing him the title is "Good morning. Nothing needs you." The tap opens `#/brief`.

### 4.6 The morning brief: the Brief view (phone first)

```
┌─────────────────────────────────┐
│ ‹ Focus              Mon Dec 14 │
│                                 │
│ ▲ Good morning.                 │ ← type.display
│   2 things need you.            │
│                                 │
│ Since 10:48 PM yesterday        │
│ ● 6 merged  ✕ 1 stuck  ▲ 2 you  │ ← the digest counts
│                                 │
│ Number Trek finished the level  │ ← up to two highlights
│ map and the score screen.       │
│ Garden Log's export is stuck:   │
│ the checks failed twice.        │
│                                 │
│ Today: Number Trek's sound plan │ ← what's next
│ is next.                        │
│                                 │
│ [         Show me          ]    │ ← big; only when something needs him
│ [ ▶ Hear it ]   Each change ›   │ ← Hear it focused first when voice is on
└─────────────────────────────────┘
```

"Each change" opens the digest's rows (§4.3). "Show me" puts the first need-you card on the stage. When nothing needs him the headline is "● Good morning. Nothing needs you." and "Show me" is absent.

### 4.7 The morning brief, heard

```
 ◀─ "Good morning. Two things need you.
     Since ten forty-eight last night: six merged, one stuck.
     Number Trek finished the level map and the score screen.
     Garden Log's export is stuck: the checks failed twice.
     Today, Number Trek's sound plan is next.
     Say show me to answer the first."
```

Numbers are words, times are spoken in the operator's zone, and the text is the screen's, sentence for sentence.

## 5. The walks

| # | Walk | The operator sees or hears | Underneath |
|---|---|---|---|
| 1 | Nothing needs him | No badge, no ▲. "Nothing needs you." and what is moving | `cards({open})` filtered by `needsYouNow`; board counts. Reads only |
| 2 | Back after two hours | "Since 7:02 AM: 4 merged, 1 stuck, 0 need you"; one tap opens the rows; "Got it" folds it away | `digest()` (a read; its `at` is the snapshot); "Got it" calls `seen({ ack: true, through: at })`, which stamps `lastSeenAt`, `digestSince` and `ackedThrough`. Looking writes nothing. Nothing about work changes |
| 3 | A card arrives | One amber pulse on the badge and the weather; the Card's amber edge; the digest's ▲ count | existing card raise and ping |
| 4 | 7:30 AM | Ping on the phone; tap; with voice on, "Hear it" plays the brief | `brief()` (new read); the existing push backends with a `brief` kind and the existing 30-minute dedup |
| 5 | Voice | "brief me", "what changed?" speak the brief or the digest line; "show me" opens the first card; "got it" folds the digest | voice grammar: three read-only phrases and one acknowledgement (no yes needed: it changes no work) |

## 6. API

Two reads and one small write, all on the host, all deterministic. The write happens only on Got it:

| Call | Returns | Notes |
|---|---|---|
| `digest()` | `{ since, merged: Row[], stuck: Row[], needYou: Row[], at }` | Reads only. `since` is where the recap starts (see §3.3), or null when there is nothing unread since the last Got it. `at` is when the host composed it |
| `brief(date?)` | `{ at, headline, lines[], spoken[], needYou, since, timeZone }` | Reads only. Today's brief, composed on demand; `since` follows §3.6. The ping sends the same object |
| `seen({ ack?, through? })` | `{ lastSeenAt, digestSince, ackedThrough? }` | Called only on Got it, never on a timer or a look. `ack` with `through` (the shown `Digest.at`) acknowledges that recap and nothing newer. A `through` that isn't a time is refused |

`Row = { kind: "card" \| "step" \| "task", id, project, title, status, at, new }`. Settings gain `operator.timeZone` and `brief: { on, at }`. No new authority: the brief ping is one more message on a channel the operator already configured, under the same dedup and quiet rules.

## 7. Sight, sound and touch

- Every count is a glyph **and** a number **and** a word ("4 merged"), so the line reads in greyscale (DESIGN.md §1.5).
- The digest toggle and each row are at least `size.target.min` high; "Got it" is a real button.
- Screen readers hear the folded line as one sentence, and each open row as "Needs you: Add a sound library, Number Trek, 8:15 AM, new."
- On return, the digest line is announced once through the polite live region; arrival never steals focus.
- Under reduced motion the amber pulse is a single static change.

## 8. Riskiest assumption, and its test

**Assumption:** a phone opened from the 7:30 ping can speak the brief. iOS Safari won't start speech without a gesture in the page, and a notification tap may not count. **Cheapest test:** before slice 5, add the Brief view with "Hear it" and open it from an ntfy ping on an iPhone in the installed web app; record whether speech starts on load, on the first tap, or not at all. **Design already holds either way:** "Hear it" is the first focused button, so one tap plays it; the native app (stage 4) can start it on open.

## 9. What to build, in order

| # | Slice | Proves | Size |
|---|---|---|---|
| 1 | `needsYouNow` in one module; badge, weather, Zen and Focus read it; fix leaks L1 to L6; a test that renders the fixtures with zero needs-you cards (drafts, failures, blocked, yours, to merge present) and finds no `data-status="attention"`, plus a lint test that `status="attention"` appears only through the predicate | amber only when needed | S |
| 2 | The calm stage (§4.1, §4.2) in Focus; Zen's sentence becomes "Nothing needs you." | the calm state | S |
| 3 | `operator.timeZone` setting and `operatorTime()`; Focus, digest and velocity use it; zone short name when the device differs | times in the operator's zone | S |
| 4 | `seen`, `lastSeenAt`, `digestSince`; `digest()`; the digest line and its rows (§4.3); "Got it". **Built** (2026-12-14): `apps/web/src/design/digest.ts` (counts and words), `apps/web/server/visits.ts` (`<state>/operators/operator-visits.json`), the line in `Focus.tsx`, said once per return on arrival with voice on. Times use the device's zone until slice 3 | the digest | M |
| 5 | `brief()`; the Brief view; the 7:30 ping; "Hear it", "brief me" and "what changed?" **Built in part** (2026-12-14): `apps/web/src/design/brief.ts` composes it on demand (so it is ready every morning), `GET /brief`, the Brief view at `#/brief` (linked from Focus as "Today's brief"), read once on opening with voice on, "Hear it" at any time, and "brief me" / "morning brief" by voice. Its since is the digest's, else the last 12 hours. Not yet: the 7:30 ping and the `brief: { on, at }` setting | the morning brief | M |
| 6 | Walkthrough on a phone and a laptop, light and dark, VoiceOver on: the five walks; findings filed | the plan's bar | — |

## 10. Open

- Whether weekends get a brief. Default: every day; the operator can switch days off.
- Whether "stuck" should also count a pull request waiting to merge for more than a day. Today it doesn't: waiting to merge is `waiting`, not stuck.
- Whether the brief should name who did the work ("the builder"). Today it doesn't; Zen §3.4's roles are available if he wants them.
