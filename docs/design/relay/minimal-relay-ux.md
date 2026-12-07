# Relay Stack: a minimal Relay UX for every operator action

**Status:** proposal, exploratory. It grants no authority, changes no gate and answers no Decision. Author: Iris (Arcadia Design, `planner`), identity Claudia Atlas. Date 2026-12-07. Depth: Quick, with no brief record. Arcadia has no reviewed interaction-design field guide, so this is disclosed exploratory advice. Look-and-feel choices are marked *taste*. The requirement it answers is [operator-actions.md](operator-actions.md). Throwaway prototype: [`prototypes/relay-stack.html`](../prototypes/relay-stack.html).

## 2. The idea

**Relay Stack** gives the operator one screen with two moves: **answer what's waiting** and **say what you want**. Everything Arcadia runs is a **Thread**: an agent session from any runtime, a production run, a PR, a CI job or a grant. Anything that needs the operator becomes a **Card**, and every Card from every Thread lands in one short **Stack** at the top. Each Card shows where a tap will land, such as "your Decision letter", "START card" or "GitHub merge". It also shows whether the tap was really the operator's.

A **Sky** strip says how things are without being asked. One **Composer** at the thumb takes words. When it's empty, its button reads **Continue**. Exact revisions open in a **Pin**.

That's five primitives. The Conversation is not an agent session. It's the server-side record that sessions take turns serving, so a hand-off never interrupts the operator.

## 3. The primitives

1. **Sky.** A thin status strip, plus the full-bleed sky on wide screens. It shows weather, production state in words, the operator's presence chip and a search entry. It never opens anything by itself.
2. **Thread.** Anything with a timeline and a state. Its kind is agent, run, PR, CI or grant. Agent Threads can be talked to. The others can only be watched, and each carries a supervisor link, a custody marker and a stop condition.
3. **Card.** The only thing that asks the operator for anything. Each Card has one question, lettered options with consequences, a recommendation with confidence, and a visible **route line**. It is checked against live state at the tap and closes itself when it sees the result happen anywhere.
4. **Composer.** One text field, everywhere. It has a target chip ("→ Relay", "→ Iris", "↩ Card 0322") and a Continue/Send button. Typing `/` or pressing ⌘K turns it into the command palette, which searches every Thread, Card, PR, Decision and Run, and launches things.
5. **Pin.** An exact revision of an artifact: a PR head SHA, a design-doc commit or a prototype build. It opens in a pane. A Card that approves something binds to its Pin and goes stale when the Pin moves.

"Waiting on you", the Thread list, notifications and history are views of these five. They are not new primitives.

## 4. Layout

**Phone (designed first):**

```
┌───────────────────────────────┐
│ ☁ Needs you · Prod on, building│ ← Sky strip (Scene). Tap = reasons
│ 📱 Phone · ⌕                  │ ← presence chip, search
├───────────────────────────────┤
│ WAITING ON YOU · 5   Select   │ ← the Stack (View "Now")
│ ┌─ 4 Decisions ─ answer all ─┐│ ← grouped Cards
│ │ 0322 Armed answers  A B C ★B││
│ │ 0323 Continue lives A★ B    ││
│ │ …                    Send 4 ││
│ └────────────────────────────┘│
│ ▸ Merge #3377 · reviewed, green│
│ ▸ START · Track 9 pins        │
│ ▸ ⚠ go-broker refused · r-1183│
│ ↓ 1 needs a desk (hidden)     │
│ THREADS · 6 live              │
│ ⭐ Signal 12   watching        │
│  🚦 Rowan 8   ▸ Action 4 · 2m  │
│   ↳ Mira     working · 6m     │
│ ⚙ Run r-1182  2/3 ✓ · stops 09:12│
├───────────────────────────────┤
│ [→ Relay] Type…    [Continue] │ ← Composer (Overlay), thumb height
└───────────────────────────────┘
```

**Desktop (≥1024 px):**

```
┌ Sky strip: weather · production words · presence · ⌘K ──────────────────────┐
│ THREADS (tree)    │ NOW: Waiting on you         │ PANE: Relay thread        │
│ ⭐ Signal 12      │ (or the selected Thread's   │   or a Pin (artifact at   │
│  🚦 Rowan 8 ★cust │  timeline with its Cards    │   exact revision)         │
│   ↳ Iris  ✓       │  inline)                    │                           │
│   ↳ Ellis (Codex) │                             │                           │
│ ⚙ Run r-1182      │ [→ Relay] Type…  [Continue] │                           │
│ ⑂ PR #3379 ◷      │                             │                           │
└───────────────────┴─────────────────────────────┴───────────────────────────┘
   sky visible in margins and gutters
```

**How it sits on the approved layers (1A, 2A):**

- **Scene = Sky.** Unchanged in meaning. Weather and the pill keep every rule they have now. Presence is a private chip and never changes the weather.
- **View = Now (the Stack), a Thread, or a Pin.** The URL stays the scope (`/now`, `/t/<id>`, `/c/<cardId>`, `/pin/<rev>`). Cards are View content posted by Threads, so Relay still never speaks first. A new Card never reorders the Stack under the operator's thumb. It shows a "1 new ↑" pill instead, which follows the rule that only the operator's own moves move the View.
- **Overlay = Composer plus the Relay thread.** It is always available. Words may move the View only when the operator asks to go somewhere (1A).

**Departures from the approved design, each a proposal:**

- **D1. Continue moves into the Composer's empty state.** The approved design keeps it "in the View". I moved it because `arcadia go` was typed 108 times and one thumb-height control beats hunting for it. It is still the same protected Continue, aimed at the current Action, and the route line under the button names that Action. (Choice 4.)
- **D2. Cards are answered in place.** Approved 2A and revised rule 3 keep Decision answers on their own pages until a Decision says otherwise. Until then, the Card's answer chips open the existing pinned-press page, which takes two taps. (Choice 1.)
- **D3. One Composer for talking to Relay and to a Session.** The approved design keeps a separate field for talking to a Session. Here the field is shared, but the target chip is mandatory, shows the Session's own colour and glyph, and must be tapped to change. That meets the approved "must name that Session" rule with one field instead of two.
- **D4. Desktop keeps Relay docked, not modal.** This follows the approved original ("wide screen makes room"), not the revised and still unapproved "modal on every device". Phones stay modal.

## 5. Card anatomy

```
┌──────────────────────────────────────────────┐
│ 🚦 Rowan 8 · Decision 0322 · checked 8 s ago │ header: source Thread, kind, freshness
│ How should "when green" answers fire?        │ one plain sentence
│ (A) Re-ask me when it holds — one more tap   │ lettered options,
│ (B) Fire by itself, pinned, voids on change ★│  one-line consequence each
│ (C) Merges only, via GitHub auto-merge       │
│ (…) Other                                    │ always last
│ ★ B · 70% · Why ▾        If it waits: none   │ recommendation, cost of waiting
│ Lands as: Decision answer, your letter       │ ROUTE LINE (gap 1)
│ Consult Mira ~40k tok · Gauntlet 3×3 ~300k · Not now │ footer, cost shown first
└──────────────────────────────────────────────┘
```

**Parts:** header, question, options (up to four, plus Other), recommendation with confidence and "Why", what waiting costs, route line, footer. A Card bound to a Pin adds a line such as "Approves head `a1b2c3d`".

**States.** Each state has a left-edge colour and a word, so colour is never the only signal.

| State | What the operator sees | What a tap does |
|---|---|---|
| **Fresh** | Normal. "checked 8 s ago" | Rechecks live state, then lands through the route |
| **Stale** | Dimmed, with "Changed since you looked: head moved to `9f3e…`" and one button, "Show me the new one" | Answers are disabled. Only refresh works |
| **Armed** | Clock badge: "B armed: when #3379 checks pass · voids if head moves · ends 24 h" and "Disarm" | Under Choice 2A it pings and re-presents the Card. Under 2B it fires through the route |
| **Answered** | Collapsed under a **seal**: "✦ You · B · phone · 21:04 · recorded as Decision 0322" and, where the route allows, "Undo" | Opens the record |
| **Superseded** | Struck header: "Replaced by Card 0322-r2 (after your Other)" | Opens the replacement |
| **Closed by observation** | "Merged on GitHub by you, 20:41 · seen 20:42" with an open-eye seal | Opens the PR |
| **Not now** | Moves out of the Stack to Later, with "comes back when Run r-1182 finishes" | Restores it |

**Gap 1: whose tap.** Answer chips appear only in the operator's signed-in Workspace session. Agents can post Cards but can never press them. A real press always gets the solid ✦ seal, naming the device, the time and the governed record it became. When an agent repeats the operator's words in a Thread, it appears as a hollow-outlined quote labelled "Relayed words, not an approval", and it has no seal. Any Thread can read the record behind a seal. That reading only counts as approval across sessions once Decision 0229 / REQ-020 says so. Until then a seal is approval only where its route already is: Decision pinned press, START card, Agent Ask accept, GitHub merge.

**Batch answering.** Cards of one kind group themselves into a block such as "4 Decisions". Each row shows its letter chips with the recommendation outlined but **not pre-selected**. The operator taps one letter per row and then "Send 4". The record shows the operator's own letters, like "1A 2A 3A 4A". Typing "1A 2A 3A 4A" in the Composer opens the same block already filled in, and Send must still be tapped. "Merge all" opens a list of merge Cards, each with its review verdict and head. Each merge still lands through its own route.

**Consult and Gauntlet.** Both buttons show the cost before the tap, for example "Mira · Opus high · ~40k tokens · weekly plan · ~4 min". A Gauntlet shows seats × rounds, a token ceiling and "plan" or "spend". Spend needs an `arcadia spend check` receipt, which the sheet shows. A tap opens a confirm sheet, and a second tap starts the advisor Thread. Its verdict folds back into the Card as an "Advice" strip with confidence and a link to the Thread. A Gauntlet is one Thread group with its seats nested inside it.

**Other.** Tapping Other points the Composer at the Card ("↩ Card 0322"). The operator types. The owning agent rebuilds the Card, and the old one shows Superseded. "Answer plus a correction" works the same way: after a letter is tapped, an "Add a note" field appears for five seconds. The note goes to the Thread as plain words and is never part of the answer.

**Special Cards** use the same anatomy:

- **Failure:** Retry · Hacker · Ask Mira · File Issue. It never shows a file path, only "Evidence ▸", which opens a Pin.
- **Host step:** "Needs desk". It is hidden on the phone and shows the validated `/runs` script, "Copy", and "I ran it". "I ran it" makes the Card run its own check, then close or say what's still wrong.
- **Grant:** standing and renewable. It shows scope, end date, "Renew" through its governed route, and "End now".

## 6. Threads and Runs

- **The list.** Each row shows: kind glyph (🤖 agent, ⚙ run, ⑂ PR, ✓ CI, 🔑 grant), name and session title, role · model · effort · runtime badge (Claude, Codex, OpenCode, tmux), custody marker ★, state word (working, waiting on you, idle, stalled, interrupted, ended), and the last line.
- **Stop conditions.** A stop condition shows as "stops when rehearsal can start · or 09:12", with a Stop control.
- **Nesting and supervision.** It's a tree by "supervised by": Signal ▸ Rowan ▸ helpers. Runs, PRs and CI hang under the Thread that owns them. On the phone the tree is indented one level, and deeper levels collapse to "+2".
- **Custody.** The ★ sits on whoever holds Plan or Action custody. A transfer is a line in both Threads, such as "★ custody: Rowan 7 → Rowan 8 · 13:58 · handoff ▸".
- **Other runtimes.** Codex, OpenCode and tmux sessions appear with their badge. Where Arcadia can only observe them, they are read-only, and "Message" is disabled with the reason shown.
- **Search.** The palette searches names, titles, runtimes, PR numbers, Decision numbers and transcript text across every runtime, including ended and archived Threads. Results show the state and "last seen".
- **Umbrella hand-off (gap 2).** The Conversation is the server-side Relay record, which is approved build step 4. The coordinator is a *seat* in it. When Rowan 7 runs low on context, it writes its handoff, and Rowan 8 takes the seat. The operator sees one custody line, and nothing else changes.
- **Operator-steered Threads (gap 10).** Picking a Thread and choosing "Talk" points the Composer at it. That Thread may answer the operator inside itself, never by ping. (Choice 3.)
- **Lifecycle.** Launch (palette → role by name → model, effort and identity resolved by `arcadia role brief` and shown, with goal, stop condition and cost) · Rename · Archive · Recover ("Interrupted: app quit 14:10" → "Resume with a successor", which uses the handoff).

## 7. Presence and notifications

- **Presence.** The chip shows one of: 🖥 At desk · 📱 Phone · 🚶 Away until … · 🌙 Asleep until …. It is set by tapping the chip or by words ("I'm going to bed"), confirmed with one line. The device is detected, and only a chosen state overrides it.
- **What presence changes.** On the phone, host-step Cards are hidden behind "1 needs a desk" (gap 9). Away pings only Cards that stop production or the critical path. Asleep pings nothing unless the operator ticked "wake me for START". Presence is private and never changes the weather.
- **Notifications.** A ping always links to `/c/<cardId>`, which opens the Card, rechecks it and offers its answer, never a list page. Each ping writes a delivery line on its Card, such as "Discord 21:04 ✓ delivered" or "⚠ not confirmed · retried 21:06". A ping that isn't confirmed twice shows a Sky reason.
- **Per-Thread ping policy.** A bell on each Thread offers "ping me when a Card is ready" or "ping me when it ends".

## 8. Walkthroughs

**1. "1A 2A 3A 4A"**
1. The Stack shows a group: "4 Decisions · answer together".
2. The operator taps A on 0322, then A on 0323, 0324 and 0325. Each row shows the chosen letter, with the ★ outline visible beside it.
3. They tap "Send 4". Each answer lands through its own pinned press, and four ✦ seals appear: "You · A · phone · 09:02 · Decision 0322", and so on.
4. Alternatively, they type `1A 2A 3A 4A` in the Composer. The same block opens with the letters filled in, and Send is still their tap.

**2. "A: yes, when green"**
1. The Card shows "Merge #3379 · checks running (2/5)".
2. The operator taps "When green ▾". The sheet reads: "Merge #3379 when all required checks pass at head `7c1d…`. Voids if the head moves. Ends in 24 h."
3. They tap "Arm". The Card shows the Armed badge.
4. Checks pass. Under 2A, a ping says "#3379 green, tap to merge" and opens the Card. Under 2B or C, GitHub's own auto-merge does it, and the Card closes by observation.

**3. "Does this still apply? If so, then A, send it"**
1. The operator taps A on an old Card.
2. The tap rechecks. The head has moved, so the Card turns Stale: "Changed since you looked: 2 new commits."
3. They tap "Show me the new one". Card r2 opens, and they tap A. Nothing was sent against the old state.

**4. "Ask Mira for a second opinion"**
1. Footer: "Consult Mira · Opus high · ~40k tok · plan · ~4 min".
2. Tap. A confirm sheet repeats the cost. "Start".
3. The Mira Thread appears nested under Rowan 8.
4. About four minutes later, an Advice strip lands on the Card: "Mira: B, 75%, risk is X ▸".
5. The operator answers B and gets the seal.
6. A Gauntlet works the same way. The sheet says "3 seats × up to 3 rounds · ≤300k tok". The strip says "Converged round 2: no blocking finding".

**5. "now I can't find that session!"**
1. The operator taps ⌕ on the Sky and types "signal 4".
2. The results show "⭐ Signal 4 · tmux · ended 02:13 · read-only".
3. Tap it to open its timeline. "Resume with a successor" is offered because it was interrupted.

**6. "I'm going to bed."**
1. The operator types it in the Composer.
2. Relay replies: "Asleep until 07:00? Pings only for production stops." The buttons are "Yes" and "Change".
3. Yes. The chip reads 🌙 until 07:00.
4. The desk Card hides, and quiet Cards wait for the morning.

**7. A pasted "REFUSED: go-broker status is not ready"**
1. The operator never needs to paste it. The Failure Card is already in the Stack: "Run r-1183 refused: go-broker not ready".
2. The buttons are Retry · Hacker · Ask Mira · File Issue, with "Evidence ▸" opening a Pin.
3. They tap Hacker. A cost line shows, then they confirm.
4. A Hacker Thread starts. The Card shows "Hacker working ▸" until it reports.

**8. "I merged 2089"**
1. The operator merges #3381 on GitHub.
2. Within one read, the merge Card closes by observation: "Merged on GitHub by you, 20:41." There's nothing to report back.
3. The Rowan Thread shows the same line. A "Pressed" START on `/actions` closes its Card the same way.

## 9. Coverage

**The 12 groups**

| Group | Handled by |
|---|---|
| 1. Continue and direct: continue | Composer empty state, **Continue** (D1) |
| 1. Run until a goal | Thread stop condition, set from words, with countdown and Stop |
| 1. Reprioritize or correct scope | Composer message to Relay or a Thread |
| 1. Defer | Card "Not now" with a revival trigger, moved to Later |
| 1. Signal into work | Long-press any line, Issue or Failure → "Make it work" → an Agent Ask preview Card to accept |
| 2. Pick one / answer several | Card letter chips, batch group, `1A 2A` parse |
| 2. Condition / still valid / plus correction / reject all | Armed state; recheck at tap and Stale; "Add a note"; Other with Superseded |
| 2. Governed Decision | Route line "Decision answer, your letter" plus the ✦ seal |
| 3. Advice: current agent, named advisor, Gauntlet, risk | Composer question; Consult; Gauntlet Thread group; recommendation, confidence and "Why" on every Card |
| 4. START / merge / one-time / accept-undo | START Card → `/actions`; merge Card → GitHub or Signal under 0060/0080; single-use Grant Card; seal with "Undo" where the route allows |
| 4. Standing permission | Grant Card in Later: renewable, with "End now" |
| 4. Presses made elsewhere | Closed by observation |
| 5. Launch, hand off, find, rename/end/recover, model/effort, message | Palette Launch; custody seat; search; Thread menu; settings shown at launch; Composer target chip |
| 6. Ask about state / where to look | Sky words, Thread pulse lines, run Threads with Logs and CI |
| 7. Presence, ping, missed ping | Presence chip; Thread bell; delivery lines and deep links to `/c/<id>` |
| 8. Standing orders, lessons, strategy, frustration | Capture chip on any non-answer message: This once · Lesson · Issue · Standing order (prepares a Decision Ask) · Gap signal. Defaults are deterministic; one tap changes it |
| 9. Review PR, approve revision, iterate design | Review Thread whose verdict lands on a Card; Pin binding; Pin pane with "Send back with words" |
| 10. Brainstorm | Operator-steered Thread (Choice 3) |
| 11. Host steps | Host-step Card with "Needs desk", a `/runs` script and a self-check |
| 12. Recover | Failure Card |

**The 11 gaps**

| Gap | Handled by |
|---|---|
| 1 Whose tap | Answer chips only for the operator, the ✦ seal, hollow "Relayed words" quotes. Crossing sessions waits on Decision 0229 |
| 2 Mortal umbrella | Conversation is a record and the coordinator is a seat; custody line |
| 3 Not everything is an agent | Thread kinds run, PR, CI and grant |
| 4 More than one level | Supervised-by tree |
| 5 Other runtimes | Runtime badge, read-only where observed, searchable |
| 6 Conditional and batch | Armed state, batch group |
| 7 Stale Cards | Recheck at tap, Stale state, Pin binding |
| 8 Presses elsewhere | Closed by observation |
| 9 Presence and device | Presence chip; desk Cards hidden on phone |
| 10 Operator-steered Threads | "Talk" target (Choice 3) |
| 11 Cost before consulting | Cost on the button and again on the confirm sheet |

**What Workspace and Relay must own**

| Item | Handled by |
|---|---|
| One Continue | Composer empty state |
| Cards with consequences, recommendation, Consult, Gauntlet, Other, batch, conditional | Card anatomy |
| Press in place, recorded as governed | Route line plus seal; in-place answers need Choice 1A, otherwise two taps |
| Thread list with role, model, custody, state; launch, search, rename, archive | Thread list and palette |
| Run and PR objects | Thread kinds |
| Waiting on you | The Stack, using the command center's section 4 rules unchanged |
| Presence and confirmed delivery | Chip and delivery lines |
| Capture classifier | Capture chip |
| Artifact pane pinning exact revisions | Pin |
| Failure Cards | Failure Card |

**Deliberately left out:** XR, voice, file attachments in the Composer, and Relay speaking first. Each stays parked with its revival trigger in workspace-layers.md.

## 10. Choices for the operator

**1. May Cards answer in place?**
- **A (recommended):** Yes. A letter tap uses the same pinned press the Decision page uses, after the Card shows each option's full pinned text. This saves a tap on every answer, and it needs the Decision that rule 3 and 2A ask for.
- **B:** No. Cards link to the existing pages, two taps each. Nothing changes in governance.

**2. How do armed answers fire?**
- **A:** Re-ask. When the condition holds, the operator gets a ping and taps again. No new authority, but one more tap each time.
- **B (recommended, taste-weighted):** Fire by itself. The condition comes from a closed list (checks pass, a named run ends, a time). The answer is pinned to the Card's fingerprint and voids if anything else changes. It needs a Decision creating this kind of answer.
- **C:** Merges only, through GitHub's own auto-merge. It's narrow, safe and already exists, but it covers merges and nothing else.

**3. May a Thread the operator opened answer the operator?**
- **A (recommended):** Yes, inside that Thread only. It never pings and never delegates. This needs a Decision changing "helpers never message the operator".
- **B:** No. Everything goes through Rowan, so brainstorming with Iris stays relayed.

**4. Where does Continue live?**
- **A (recommended):** In the Composer's empty state (D1). One control at the thumb on every screen.
- **B:** In the View, as approved. It stays where it is, but it's harder to reach on a phone.

## 11. Riskiest assumption and the cheapest probe

**Assumption:** at any moment, the Stack holds few enough ready Cards (seven or fewer after grouping) to read on one phone screen. If it usually holds twenty, the Stack turns into a dashboard and the design fails.

**Probe:** apply the command center's section 4 qualification to about 20 saved or replayed `arcadia todo --json` and next-steps snapshots from the last 14 days. Count the Cards after grouping same-kind Cards. If the median is above 7, the design needs stronger grouping or a "top 3" cut before anyone builds it. This takes zero model cost and well under an hour.

## 12. Prototype spec for Ellis

**File:** `docs/design/prototypes/relay-stack.html`. It is one self-contained file with inline CSS and JS, no network, no fonts fetched and no frameworks. The header comment and a top banner both say: "Throwaway prototype. Sample data. Calls nothing. Grants nothing."

**State.** Use one JS object, `S = {presence, view, target, cards[], threads[], pins[], log[]}`. Render with one `render()` function. Each Card element carries `data-card-id` and `data-state`.

**Fake data.** Times are Pacific, on the evening of 2026-12-07. Decision numbers 0322–0325 are placeholders, not real Decisions.

- **Sky:** status "Needs you"; production "Production on, building · Run r-1182"; presence "Phone" on narrow screens, "At desk" on wide.
- **Threads:**
  - ⭐ Signal 12 · supervisor · Claude Opus high · watching
  - 🚦 Rowan 8 · coordinator · Claude Opus high · ★custody "relay loop · Action 4" · supervised by Signal 12 · custody line "Rowan 7 → Rowan 8 · 13:58"
  - ↳ Iris · minimal Relay UX · planner · Opus high · done · Pin `minimal-relay-ux.md@e41a9c2`
  - ↳ Ellis · prototype · implementer · **Codex** standard · working
  - ↳ Mira · go-broker refusal · **OpenCode** · working
  - ↳ Nadia · review #3377 · critic · Sonnet · done "pass"
  - ⭐ Signal 4 · **tmux** · ended 02:13 · read-only · interrupted
  - ⚙ Run r-1182 "Track 9 standby test pins" 2/3 ✓ · stops 09:12
  - ⚙ Run r-1183 refused
  - ⑂ PR #3377 green, reviewed, head `a1b2c3d`
  - ⑂ PR #3379 checks 2/5, head `7c1d8e0`
  - ⑂ PR #3381 merged
  - 🔑 START standing grant (Decision 0241) · active · renews 2026-12-14
- **Cards:**
  - D0322, D0323, D0324 and D0325, using the Section 10 questions and options (0325: "Field Notes cadence: A weekly, B per milestone"), grouped.
  - Merge #3377 (fresh)
  - Merge #3379 (armable)
  - START "Track 9 standby pins · 3 Actions serial" (route line "START card on /actions")
  - Agent Ask "Accept ellis-batch-2"
  - Failure r-1183 "go-broker status is not ready"
  - Host step "Install arcadia-go-broker-opencode" (needs desk)
  - D0319, pre-set to Superseded
  - Merge #3381, pre-set to Closed by observation, "Merged on GitHub by you, 20:41"
- **Relay log:** three exchanges, plus one hollow quote in Rowan 8: "Relayed words, not an approval: operator said 'yes' in chat".

**Screens and states to show:** Now (the Stack); Thread detail (agent, run and PR variants); Card in each of its 7 states; batch group; Armed sheet; Consult sheet; Gauntlet sheet; palette with results; presence sheet; Pin pane; Later list; capture chip; delivery line; custody line.

**Clickable interactions.** Each must visibly change the screen.

1. Composer: empty shows **Continue**, and tapping it appends "Continue → Action 4 (simulated)". Typing switches the button to **Send**.
2. Typing `1A 2A 3A 4A` and Send opens the batch group with those letters selected. Send stays untapped.
3. Batch: letter chips toggle, "Send 4" turns each row into a ✦ seal, and the group collapses.
4. A single Card letter shows "Add a note" for 5 s, then the seal. The route line text appears inside the seal.
5. Merge #3377 "Merge on GitHub": a fake toast "would open GitHub", then a "Simulate merge observed" link sets the Card to Closed by observation.
6. Merge #3379 "When green ▾" → sheet → "Arm" gives Armed. "Simulate checks pass" leads to a ping banner and back to Fresh with "green, tap to merge". "Simulate head moved" sets Stale.
7. Any Fresh Card has "Simulate change". The next letter tap sets Stale, and "Show me the new one" creates r2 and marks the old Card Superseded.
8. Other → the Composer chip reads "↩ Card 0322". Send makes a superseded Card plus an r2.
9. Consult and Gauntlet → cost sheet → Start adds a nested Thread. After 3 s, an Advice strip appears on the Card.
10. Not now → revival picker (3 options) → Card moves to Later. Restore works.
11. Failure buttons: each adds a Thread or Issue line. "Evidence ▸" opens the Pin pane.
12. Host step: hidden when presence is Phone ("1 needs a desk"). It shows at desk, with "Copy" and "I ran it", which leads to "checking…" and then closed.
13. Presence chip → sheet with 4 states. Typing "I'm going to bed" leads to the Relay confirm and then 🌙.
14. ⌕ or ⌘K or `/` opens the palette. "signal 4" finds the tmux Thread. "Launch" opens a sheet with role, model and effort shown read-only, a goal and a stop condition.
15. Thread rows open the detail view. The tree collapses and expands. "Talk" sets the Composer chip to that Thread's colour. tmux shows Talk disabled with its reason.
16. "Simulate hand-off" on Rowan 8 adds a custody line "Rowan 8 → Rowan 9". The Stack is unchanged.
17. Long-press, or right-click on desktop, on a Thread line → "Make it work" adds an Agent Ask preview Card.
18. Typing "always do X from now on" adds a capture chip "Standing order ▾" with 5 options.
19. "Simulate new Card" shows a "1 new ↑" pill. The Stack does not reorder until the pill is tapped.
20. The Sky pill tap expands its reasons, each linking to its Card.

**Breakpoints:**
- Under 768 px: one column (phone sketch). Sheets rise from the bottom, and the Composer is fixed at the bottom.
- 768 to 1023 px: Threads behind a left drawer.
- 1024 px and up: three columns, 280 px · flexible · 380 px. The Pin and Relay share the right pane as tabs.

*Taste:* dark night sky gradient, Card surfaces 92% opaque, one accent per Thread, ✦ seal in gold.

**Acceptance checklist for Rowan, in a browser at 390 px and at 1280 px:**

- [ ] The network tab shows zero requests after load, and the banner text is present.
- [ ] Every Card shows a route line, and all 7 states are reachable.
- [ ] No Card answer chip is pre-selected, and the batch needs one letter per row plus Send.
- [ ] The seal shows "You", the device and the record. The relayed quote is hollow and says "not an approval".
- [ ] Consult and Gauntlet show their cost before their confirm sheet, and again on it.
- [ ] At 390 px, the host step is hidden and the count line is shown. At 1280 px it is visible.
- [ ] The palette finds "signal 4" (tmux) and "#3379".
- [ ] A hand-off leaves the Stack identical.
- [ ] A new Card never reorders the Stack until the pill is tapped.
- [ ] Interactions 1 to 20 each produce their described visible change.
- [ ] Keyboard: `/` focuses the Composer, Escape closes sheets, Tab reaches every control.
- [ ] Text stays readable at 4.5:1 or better by eye on every surface.

---

*Iris's notes.* Read: arcadia-design and arcadia-role SKILL.md; operator-actions.md (in full); brief.md "Where it stands"; workspace-layers.md (in full, including the revised section); decision-interface.md; operator-command-center.md section 4; relay-driven-operations.md sections 1–3; the header of transcript-verified-operator-approvals.md and the purpose of operator-presence.md. Confidence: moderate. Every requirement row maps to a primitive, and the departures are named, but nobody has used it on a phone, and the Stack-length assumption is not yet probed. Not verified: real Stack sizes, whether GitHub auto-merge is enabled on the repo, how Codex, OpenCode and tmux sessions can be observed today, the Decision numbers 0322–0325 (placeholders). No independent critic has reviewed this design.
