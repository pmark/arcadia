# Back burner: park steps without losing them

**Status:** design for the operator's review, 2026-12-14 (Iris). Grants no authority and starts no build. Sketch: [`docs/design/prototypes/back-burner.html`](../prototypes/back-burner.html).

## 1. The ask

> "There are too many items on the Arcadia focus board. I should be able to put items on the back burner, but ask Iris to design a clever way to tag items so that the back burner doesn't become a black hole or disorganized quagmire of crap." (operator, 2026-12-14)

Two failure modes to design against:

- **Black hole:** things go in and never come out. Nothing reminds anyone, so parked work quietly dies, or worse, quietly blocks something.
- **Quagmire:** free-form tags multiply ("later", "Later", "after launch", "post-launch", "v2") until the shelf is its own mess to manage.

The evidence that the operator already wants this: real board groups are named "Native apps (after the web takes money)" and "Before the first paying client (not a launch blocker)". Those are wake conditions written into a heading by hand. The board just can't act on them.

## 2. The idea in one line

**Every parked step says how it comes back, and Arcadia brings it back.** The tag is not a topic. It is the return trigger. The shelf is then sorted by *when each thing returns*, so it reads as a timeline, not a pile.

Topic tags are left out on purpose. A step already has its Project (brand mark) and its group heading, and both are kept when it is parked. A third, free-form axis is how a quagmire starts.

## 3. Four wake tags (a closed set)

| Tag | Glyph | Comes back when | Shown on the row |
|---|---|---|---|
| **On a date** | calendar | That day starts, in the operator's zone | `Thu`, `Sat 19`, `Jan 5` |
| **After something else** | arrow into a bar | Another step is done, a pull request merges, or a named milestone ships ("beta") | `after NT-8`, `after beta` |
| **When there's room** | open tray | The Project goes quiet: no step running or waiting on the operator, and at most 2 open steps | `when quiet` |
| **Someday** | cloud | Never on its own. Instead it is stirred (§5) after 30 days | age: `9d`, `34d` |

Rules:

1. **No tag, no park.** The park sheet asks one question, "When should it come back?", and the button stays off until it is answered. One tap answers it: each tag offers two or three chips drawn from what's real (the next Monday, the beta date, the step this one most likely waits on).
2. **A why is optional and one line.** It's typed or spoken, and it's shown when the step comes back and in the stir.
3. **A whole group parks as one row.** "Native apps · 4 steps · after NT-8". It wakes as a group.
4. **An "after" always names its trigger.** If the trigger is a step and that step is deleted or let go, the parked step comes back at once, with "Came back: NT-8 was removed". An "after" can never wait on nothing.
5. **Ink, not status.** A parked step is not a state of the work, so the wake glyphs are drawn in `ink.secondary`, never in a status colour. Amber stays reserved for needs-you (DESIGN.md §3).

## 4. Where it lives on the board

- **Folded:** one row at the foot of the Focus Board: stove-ring glyph, "Back burner", the soonest wake ("2 this week") and the count. The row is not drawn when the shelf is empty (never draw zero).
- **Open:** four short sections in tag order (dates, after, room, someday), each sorted by soonest return. Rows are one line: Project mark, code, title, wake chip. Titles are in `ink.secondary` to say "not now" without hiding them.
- **On the desk:** the shelf opens in the second column beside the board, so parking and the board are both in view.
- **What parking does:** a parked step leaves its Project's row, the stage pick, the `n` order, the counts (including the Project's done/total) and the route. Launch refuses it. Its group heading shows one quiet line ("4 steps parked after NT-8"), so the Project's story stays whole.
- **Coming back:** the step returns to its old place with a small **Back** mark (accent text, not a status) for a day. The digest gets one line, "1 back from the back burner". If it comes back as the board's pick, the stage says why in one line: "Came back because checkout merged."

## 5. Keeping it from rotting

| Guard | What it does |
|---|---|
| Required wake tag | Nothing enters without a way out (§3.1). |
| Auto-wake | Dates and "after" triggers are checked on every board refresh, so returns need no one to remember. |
| Visible age | Someday rows show their age. At 30 days a row dims and gets a dashed "stir" chip. |
| **The weekly stir** | Once a week, if anything is due, *one* card: "4 on the back burner need a look." Options: *Go through them*, *Keep all another month*, *Let all 4 go*. Going through puts them on the stage one at a time, each with **Bring back**, **Keep…** (pick a new tag), **Let go**. Due means: Someday for 30+ days, a date that passed while the item was snoozed, or an "after" whose trigger can no longer happen (the step was deleted). |
| Bounce count | A step parked a third time says so ("parked 3 times") and the stir suggests letting it go. |
| Let go is not delete | A let-go step moves to Done as "let go", with its reason, and can be brought back from there. |
| Arcadia suggests parking | When the board is crowded (a Project with more than 8 open steps), Rowan proposes, on one card, which untouched steps to park and with which tag ("these 6 haven't moved in 10 days, park until after beta?"). This answers "too many items" without the operator sorting by hand. |

## 6. Words and voice

- Button: **Back burner** (glyph only on a row, with the name "Put on the back burner").
- Sheet title: "When should it come back?" Confirm: "Park until beta ships". Undo for 5 seconds.
- Voice: "park NT-5 until after beta", "park this for a week", "what's on the back burner?", "bring back TC-5".

## 7. Data (for the build)

On `BoardStep`: `parked?: { at; by: "operator" | "arcadia"; wake: { kind: "date"; on: string } | { kind: "after"; step?: string; pr?: string; milestone?: string } | { kind: "room" } | { kind: "someday" }; why?: string; times: number }`, plus `cameBackAt?` and `letGo?: { at; why? }`. The loop's `applyRefresh` wakes due steps. `boardPick`, `focusOrder` and the launch check skip parked steps. A board import keeps `parked`, like `revisions`. Milestones such as "beta" start as a small named list on the board file (name and date) and can be read from Plans later.

## 8. Beta slice (by Fri 2026-12-18) vs later

**Beta (one PR, about M):**

1. `parked` on the step; `parkStep` / `unparkStep` / `parkGroup` in the loop API and the app's source. Any shelf row opens the step with **Bring back**, and a plain **Let go** (to Done as "let go", undoable).
2. The park sheet with the four tags. Chips: the next Monday, in a month, pick a date; after a step of the same Project (beta's only "after" target; a beta date such as "after beta" is a date chip); when the Project is quiet; someday.
3. Parked steps leave the stage, `n`, the counts, the routes and Launch.
4. The shelf row and the open shelf, phone and desk, light and dark.
5. Auto-wake on refresh for dates, steps (done, deleted or let go) and "quiet", with the **Back** mark and the digest line.
6. Someday age and the 30-day dim.

**Later:** the weekly stir card and one-at-a-time stir, bounce count, Arcadia suggesting parks, milestones ("after beta") beyond a step or date, pull-request triggers, voice verbs, swipe-to-park on the phone.

The beta slice already stops the black hole for three of the four tags (each returns by itself). Someday is the one tag that can rot before the stir ships. Its age is shown so it rots in plain sight, not in silence.

## 9. Open questions for the operator

1. Allow **Someday** at all in beta, or hold it back until the stir ships? (Recommendation: allow it, with age shown.)
2. Is "quiet" right as *no step running or waiting on you, and at most 2 open*?
3. Should Rowan be able to park steps on its own, or only propose? (Recommendation: only propose, on a card.)

## 10. Evidence and confidence

- Guide: DESIGN.md (2026-12-10, reviewed) for tokens, glyph rules and amber. The minimal UI rules (one-line rows, glyph + count, nothing drawn at zero) are from the operator's 2026-12-12 brief. Conformance is claimed against both.
- Taste, marked as taste: the stove-ring mark, the "stir" verb, the second-column shelf on the desk.
- Confidence: high that a required return trigger prevents the black hole (it is the same rule this design practice applies to its own parked items: "every park has a revival condition"). Medium on the stir cadence (weekly), which should be tuned after two weeks of real use.
- Cheap test: after a week of beta use, count parked steps whose wake fired and were acted on, against those re-parked or let go. If more than a third were re-parked, the chips are guessing wrong.
