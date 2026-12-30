# Vision Board: recovering the vision and declaring visions

Commands and checkpoints for Plan "Arcadia Vision Board · Nothing is lost". Read before changing `src/ask/visionRecovery.ts`, `src/loop/visions.ts`, `src/loop/visionTrace.ts` or `src/loop/visionCheckpoint.ts`.

## Recover the vision and its 14 intentions: `arcadia agent-ask vision`

```bash
arcadia agent-ask vision            # Arcadia: operator-flow-vision-20261217 + iris-vision-board-20261217 + lesson_79e1652676ed3a54684b
arcadia agent-ask vision --json     # every intention F01–F14 with its exact recommendation, motivation, test and source ids
```

Reads the recorded Asks (settled or not, following supersession links) and the
vision lesson with all its versions; never a pending summary. Opens the
database read-only. Missing, unreadable, duplicate or other-Project evidence
exits non-zero with every problem and the partial recovery in the error
details. Raw capture text and lesson evidence are never read. Code:
`src/ask/visionRecovery.ts`. `--project`, `--flow-request`, `--flow-proposal`,
`--board-request`, `--board-proposal` and `--lesson` read other records.

## Declare a portfolio or Project vision: `arcadia loop vision`

```bash
arcadia loop vision show --portfolio                 # the portfolio vision and the shareable Project visions
arcadia loop vision show --project number-trek
arcadia loop vision declare --project number-trek --request-id trek-vision-1 --text "…" --shareable yes
arcadia loop vision revise --project number-trek --request-id trek-vision-2 --base 1 --text "…" [--corrects 1]
arcadia loop vision declare --portfolio --request-id portfolio-vision-1 --text "…" --cites number-trek
```

Anyone may read. Declaring and revising take the operator's own terminal (a
coding agent can't declare a vision for them) and, for a Project, the
operator's capture consent for it (`arcadia loop draft consent <slug> operator on`).
Every revision is kept with its author, source and base revision; a stale
revise, a reused request id or a citation of a Project vision not marked
shareable is refused and writes nothing. Nothing is seeded. Code:
`src/loop/visions.ts`.

## Trace intentions, aspirations and suggestions: `arcadia loop vision trace | synthesis | record` (M0.2)

```bash
arcadia loop vision trace [--json]      # each F01–F14: milestone, rationale, owner, Plan steps, next step or deferral, stages, wins, proof, problems
arcadia loop vision synthesis [--json]  # aspirations ← linked Projects, stand-alone Projects, and suggested themes/tensions/opportunities/uncertainty
arcadia loop vision record --agent claude --request-id rev-f01-1 --entry '{"kind":"review","intentions":["F01"]}'
arcadia loop vision record --request-id asp-flow-1 --entry '{"kind":"aspiration","aspiration":"protect-flow","text":"…"}'   # operator's terminal
```

One deterministic view, derived on every read from:
the recovered Asks (`agent-ask vision`, read-only), the Project's Plan steps,
the declared visions and one append-only ledger, `<loop state>/visions/trace.json`.
Code: `src/loop/visionTrace.ts`; tests: `tests/vision-trace.test.ts`.

- **Plan steps.** A step *delivers* an intention when its title names the ID
  (the M1–M5 steps do). IDs named only in its criteria are *references*, and a
  range like "F01–F14" names none. Only delivering steps plan, build or own an
  intention. The map M1 F01/F02/F05, M2 F07/F08/F12, M3 F06/F09/F13, M4
  F03/F04/F14, M5 F10/F11 is `MILESTONE_MAP`; drift is a problem.
- **Stages, separately:** captured (the Ask), planned (a delivering step),
  built (that step done and merged), reachable (recorded evidence), verified
  in use (an observation the operator confirmed; a PR or commit is refused as
  proof of use) and recognized (the operator's own entry). A regression keeps
  the dated wins and reopens the intention with its owner.
- **Done isn't proven.** Once an intention's steps are done, its next step is
  its first missing stage: built (landed), reachable, verified in use, then
  recognized. The owner is Rowan, or the operator when only their confirmation
  or recognition is missing. "No next step" means the operator recognized the
  benefit, or a step waits outside an approved Plan. Until then Rowan holds one
  `unproven` follow-up per milestone, briefed again when the open intentions or
  their missing stages change, and listed after every exception. A deferral or disposition
  replaces it.
- **"Did this help you?"** A milestone's own page in Vision asks this once
  something was seen in use and only the operator can say. It is optional: it
  opens no card, sends nothing, and leaving it alone records nothing. **Yes**
  confirms the observations shown and recognizes the benefit. **No** gives Rowan
  a `did-not-help` follow-up. **Skip** is recorded as no answer. After a no or a
  skip it asks again only when something new is seen in use, and shows the
  earlier answer beside it; the follow-up then waits on the new answer. The
  operator can change any standing answer there, and the latest one stands: a no
  withdraws an earlier yes, a skip replaces neither, and a win dated before a regression is kept. An
  answer about an outdated observation is refused. The app records it as the
  operator with the same trust as every other write in the Operator app: an
  allowed host, and for a browser the app's own origin. That is not a sign-in,
  so a program running on the host could send it too.
- **Problems, each with an owner (Rowan for gaps):** missing-link,
  milestone-mismatch, unknown-intention, stale-evidence (checked against an
  older source revision; it counts for nothing), invalid-trigger,
  deferral-due, regression-open.
- **Who records what.** Agents (`--agent`): evidence, deferrals (wake: date,
  after-step, after-intention), resume, reviews. The operator's terminal only:
  confirm, recognized, answer (also from Vision), disposition (merged/replaced/rejected/retired keep their
  links), aspiration, link (needs a shareable vision; keeps `slug@revision`),
  unlink, standalone, choice (adopt/edit/dismiss a suggestion). A request id
  replays; reused with other content it is refused.
- **Suggestions** are derived text with citations, kept apart from the
  operator's declarations and the observed links. A choice changes no vision,
  goal, permission, Plan or priority. A Project whose consent or sharing is
  withdrawn drops out of every view; its links and choices are counted as
  suppressed, never quoted.

## Recheck promises at existing checkpoints (M0.5)

Saving or revising a Plan, starting or resuming a worker, recording a milestone
review, and reviewing a pull request all run the trace against current local
records. Worker completion and its pull request's resolution also run the
check. Skipping a checkpoint leaves the next one able to reconstruct the open
exceptions. Vision renders the same follow-ups on demand.

`visions/follow-ups.json` records routing and briefing receipts. Each open
intention and cause has one assignment to its delivering task or Rowan. A
matching proof closes the assignment and a recurrence opens a new occurrence.
Arcadia worker and coordinator briefs include the recovered vision, lesson version,
both Ask references and all 14 intention names on every complete recovery.
Worker follow-ups show only the next steps assigned to that task. Rowan gets changed
exceptions in the Arcadia conversation. A successful turn acknowledges the
briefing and open work remains visible in Vision. Evidence text and private
Project details stay out of follow-up briefs. The morning brief includes
unreviewed divergences supported by currently shared links.

The trace and Operator show M1–M5 waiting on the first outstanding M0.6
criterion. The Vision Board Plan’s original M0.6 proof step must be done,
with no pending merges, complete recovery and a dated successful latest
attempt with evidence for every step criterion. Only then does the morning
brief give the proof date in UTC. A repair step cannot supply that proof.

Portfolio links are rechecked against the Project vision, the declared
aspiration and any explicit local milestone ID. A stale link stays visible for
review and drops out of current themes. Recording new evidence for the same
Project, aspiration and milestone supersedes the earlier link in the view.
The ledger keeps the earlier entry and operator choices. Sharing and consent
are checked on every read, including before the next checkpoint. These checks
run locally and add no worker launches, notifications or queue changes.

## Rehearse M1 · I can concentrate without worrying

**Protect this focus** is real on live projects. Start it from the Focus
Board (select a step) or from the calm screen's item in front when that item
is a step or task. The whole app then becomes one solid view on the opaque
canvas: no sky, header, board text, badge, merge button, companion, catch-up
or routine announcement is drawn in or around it, in light or dark and in
every Project's room. It shows the step, the outcome of its plan and one
line on why the rest can wait, before Check status is pressed, whether the
host or this browser keeps the focus. The line counts the other open steps
and their recorded returns and the open decisions, and names no Project or
item. When the host keeps the focus it ends with the host firewall's own
verdict: nothing records customer harm now or a cost of waiting before the
return; or so many decisions are dated before the return with no recorded
cost, so they are held; or only what is shown above can't wait (harm now or a cost before
the return). A browser-kept focus gives the earliest recorded deadline
instead. Ask for status to see the other open steps and their back-burner
wake, the open decisions and the host's work order (`consequenceAt`). Where
a record is missing, the view says so: "No plan outcome is recorded for this
step", "when it comes back isn't recorded", "whether any of it is due before
you're back is unknown". The Focus Board's own holding plan doesn't count as
a plan outcome.

**Check status** shows one row for each other Project, including Projects off
the Focus Board. Each row shows the current commitment, who has it, the last
verified change and when it happened, and the next checkpoint. It reads the
loop's existing work and board records. A recorded return comes first, and a
known queue position or dependency can explain the wait. The row says when a
Project is blocked, its evidence is stale, it has no steps, or a fact is
unknown. Open decisions remain below the Project rows, each with its recorded
cost of waiting, "Held · dated …, no cost of waiting recorded" for a
date-only decision, or "no deadline recorded". **Hide status** closes this list
while the focus stays protected.
**Planned return** sets the focus horizon. The live host keeps one focus in
the existing cards journal, shared across browsers and restarts. A verified
open decision interrupts only for recorded customer harm now, or for a
recorded cost of waiting (`waitingCost`, or the existing permission expiry)
whose `consequenceAt` lands strictly before the planned return. A confirmed
outage of a live product is customer harm now, though it has nothing to answer:
it pings once, outside quiet nights, and stays in view until the product
recovers. The view shows everything that can't wait. A date alone
never interrupts: the host keeps such a decision in the view's `held` list,
and the view and the return summary show it as held, with its date. The
alert and the corresponding phone or Discord digest name the decision, why
now, when and what waiting costs. Routine digests, back-burner returns and PR
escalations wait. Existing channel and Project delivery settings apply.
Passing the planned return leaves both the focus and its unanswered decisions
open.

**End focus** shows the held updates, any urgent decisions still open, and gaps in Arcadia's worker
watch as **Unknown coverage**. A restarted watcher can show a short gap.
A gap with no restart evidence is flagged after 20 minutes. Automated evidence includes a host
replay against the real loop and notifier code in
`tests/loop-work-snapshot.test.ts` (including a date-only decision held
beside a costly one that interrupts), the live-path app read in
`a11y/protectedFocus.test.tsx`, and a sample-data browser check
(`pnpm run test:browser protected-focus`) across four rooms, light and dark,
at phone and laptop sizes. The installed-host walkthrough on real Projects
still needs both devices after the update.

In the app’s sample projects, select `AR-1` and open **Rehearse a focus period**.
This sample-only replay stays a dialog. Use **Check status** to see the other three rehearsed commitments. Advance the
90-minute clock. A quiet result arrives at minute 15, a blocker can wait at
minute 30, and only the decision at minute 45 raises an alert. It expires at
minute 55. Coverage is missing from minute 60 to 75. At return, the tracks show
one onscreen replay alert, zero known urgent decisions whose alert was missed,
and unknown coverage in the gap. The rehearsal sends no notifications and
records no attention or acknowledgment.

The [M1 milestone](../apps/web/src/views/VisionLandmarks.tsx) reads benefit and
next proof from the shared evidence. The rehearsal links there and to M2. For
the next observation, use a physical phone after verified M0 proof and ask a
reader to identify the selected promise, the urgent decision and the missing
interval within five seconds. Keep that observation separate from the sample
events. The built-app layout check is `node apps/web/scripts/check-focus-period.mjs`
after `pnpm --filter arcadia-web build`.

## Rehearse M2 · I can walk away (F07 F08 F12)

In the app's sample projects, select `AR-1` and open **Rehearse walking away**.
The rehearsal starts only after it replays the M1 focus period above and gets
one alert and no missed urgent decisions. If that check fails, it shows "M2 waits
for M1 proof" and offers no steps. Advance through these steps:

1. **Say a passing idea** (16:40). Arcadia has capture consent, so the idea is
   kept word for word. It shows the destination (Arcadia's back burner beside
   the step) and the revival trigger ("When PR #12 merges"). Nothing is
   classified or launched.
2. **Say an idea for another project** (16:41). Private Practice Now has
   capture consent off, so the save is refused, the reason is shown, and none
   of the idea's text is kept.
3. **Close the session abruptly** (16:52). No handoff is written.
4. **Go off duty for the evening** (18:00–08:00). Only an agreed exception
   alerts. Here that is the customer-facing outage at 22:15. The other three
   events are held for the morning.
5. **Come back the next morning** (09:00). The step's working record supplies
   the hypothesis, the ruled-out paths, the evidence and the exact next action.
   Next come the intervening changes, with the one that touches this thread
   marked, and the M1 recheck on return.

**I'm back on the thread** or **I lost the thread** records the reader's return
time in the open dialog only. The view shows successful returns over attempts.
The comparable baseline is shown as unknown because no return without recovery
has been recorded. **Walk away again** adds an attempt. Code:
`apps/web/src/views/walkAwayReplay.ts` and `WalkAway.tsx`. Tests:
`walkAwayReplay.test.ts` and `apps/web/src/a11y/walkAway.test.tsx`. Built-app
check: `node apps/web/scripts/check-walk-away.mjs` after
`pnpm --filter arcadia-web build`.

### Live now in Operator (F08)

**Keep an idea** opens a single box from the rover world, Zen or Focus. Type a
sentence and save it, or choose **Say it** and speak once if the browser
supports recognition. During a protected focus it uses that step or task's project.
The calm view uses the project in view, then the last project visited, then
the app's usual project fallback. You stay on the same screen and nothing
starts.

Ideas use the project's existing draft journal and capture consent. The
verified operator first chooses whether to allow capture for that project.
The question records no words, and a refusal leaves them in the box. With
consent, the text is kept verbatim on that project's **Back burner**. Open
the shelf to bring it back, including after an app restart. Ideas stay parked
until you look at them.

Related ideas stay related. When an idea is saved, the host links it to the
earlier ideas on the same shelf that share at least two words of four or more
letters (at most three, no model: `relatedIdeaIds` in `src/loop/drafts.ts`).
It records those ids in the stored add, so the links are host records. Every
time the shelf opens, each idea shows **Related idea · …** for the others it
is linked to, in both directions. That holds after closing the box, a reload
and on another device. **Drop** takes one idea off the shelf (a `remove`).
The other ideas and their links stay, and no link shows to an idea that is
gone. Dropped ideas are listed under the shelf with **Bring back** (a
`restore`, operator only, same id), which returns the idea with its links. An
idea saved before links were recorded gets the same rule when the journal is
replayed. Tests: `a11y/relatedIdeas.test.tsx` (the app's path: the host
handler over the journal on disk, with a fresh host for a reload or another
device) and the related-idea cases in `tests/loop-drafts.test.ts`.

### Live now in Operator (F07)

An opened step, including a protected focus (F01), keeps a **working record**
as you go. It is derived on every read from records the host already keeps: the
step (title, plan outcome, "Done when", checked instructions, pull requests as
last read), its thread (`step:<CODE>`, its task's and its open card's
messages), the task's worker reports (summaries, checks, concerns, failed
attempts) and kept ideas whose ref is the step's task or pull request. It has
six parts: what it is for, evidence so far, paths ruled out, open question,
the exact next action and what is going on without you. Each line says
**Recorded** or **Arcadia's guess** and where it came from; a sentence in the
thread that says a path was ruled out is a guess ("said, not checked"). A part
with no line says it is unknown. The next action is, in order: your own kept
idea beside the step starting "Next:", an open decision to answer, the first
unchecked instruction, "nothing of yours yet" while a worker runs, and only
then a labelled guess from the pull request or a failed attempt; otherwise it
is unknown.

Ideas kept from an open step (with **Keep an idea** on the Focus Board or in
the step's sheet) carry its board code as their ref; from the protected view,
the step's task id, pull request or board code (the host checks it; the words stay verbatim), so a
"Next: …" said there becomes the record's next action.

The host remembers the last ordinary step you open in the existing Cards
journal. After a reload, **Resume** on the Focus Board takes you to that step
and its exact next action, including from a fresh browser.

What you last saw of a step is kept on the host too, in the same Cards journal
(`lastLooks`, `src/loop/lastLook.ts`): when you last had it on screen, the
kept ideas and pull request states you saw, and the next action it showed. It
holds nothing the host's other records already say; the working record is
still derived on every read. The app keeps that look whenever the record
changes, once a minute while on screen and when the page is hidden. There is
no save at exit. The look only moves forward: the host refuses a look older
than the one it has (a late page-hide write, a device whose clock runs
behind) and keeps a look stamped after its own clock at its own time, so two
devices open at once can't move it back.

Opening the same step after 15 minutes away, on any device, is a return. The
app compares with the later of the host's look and this device's own, so a
phone opened after the laptop compares with the laptop's later look and
doesn't repeat what the laptop already showed. It opens on **Pick up here**
with the exact next action, then **What changed since**: messages in the
project's conversation, worker attempts that ended, steps done or back from
the back burner, pull request changes, new decisions, new kept ideas and a
changed next action, oldest first, with those touching this step marked
**Touches this step**. A source that can't be read is named as unknown. The
chat stays closed. **Back on it** folds the return part away and keeps a new
look; **End focus** lets this device's snapshot go.

Each device also keeps its own snapshot of the last derived record, for when
the host can't be reached. If none of the records can be read, the step
opens on that snapshot and says when it was kept and how old it is ("as kept
on this device at Mon, 4:52 PM PST, 16 hours old"). The snapshot stays on the
device; the host keeps no copy of it.

An idea kept from the Zen or world box still carries no step. Tests:
`a11y/stopResume.test.tsx` (abrupt close and offline recovery),
`server/decisionBreak.test.tsx` (both live resume paths, a phone opened after
the laptop, and two devices open at once, through the installed app's handler
over host records) and `tests/loop-lastLook.test.ts` (the host's forward-only
rule and its keeping across restarts).

### Live now in Operator (F12)

Open **Off duty** in the header or in **More** on the rover world. After
marking today's goal met, the same control is on the resting screen. Use
**Off duty** right from a protected step to keep its working record. The
closing summary shows open loop Cards, what can continue and the limits of
watching from a Mac. Choose a return time and press **Go off duty** once.
The host keeps the window in the existing Cards journal across restarts and
devices. Ordinary loop digests, back-burner, merge and workspace-backup pings
wait until the return time. Cards and work records can still change.

Both exceptions start unchecked for each window. **Confirmed product outages**
can reach enabled channels outside quiet hours. **Broken Arcadia setup** can
also reach them overnight. Outside off-duty windows the existing 10 PM to
7 AM quiet-night policy applies as before. Exceptions need a running host,
an enabled watch and a notification channel that can accept the ping. When
the worker watch hasn't run for 20 minutes, or no channel is set up that a
project may use, the closing summary and the off-duty screen say exceptions
can't reach you right now, and why (`offDutyCoverage`).

When you return, Operator opens one catch-up with recorded completions,
current open loop requests, expired worker requests, exception attempts and
whether a channel accepted them, and worker-watch gaps. A channel receipt
doesn't verify that your phone displayed the ping. The watch can miss short
gaps and doesn't prove that every product check ran. **Return now** brings the
return time forward if plans change. **Back to work** clears
the catch-up across devices and opens **Pick up here** on the protected step
you left, with its exact next action. The replay tests cover an evening with no
exceptions and one with an agreed outage exception, including the quiet-night
boundary. See `tests/loop-off-duty.test.ts` and `apps/web/src/a11y/offDuty.test.tsx`.

The walk-away rehearsal still uses sample data. The live off-duty flow reads
the host's own projects. M2 still needs an observed return on real work that
the operator recognizes.

## Today's goal on the live Focus Board (F13)

The installed app uses the host's current work suggestion from the operator's
own projects. **Use suggested goal** saves it in one press. You can write
your own goal, add a stopping time in host time, or **Skip today**. The host
keeps today's choice in the same journal as protected focus. Midnight on the
host starts a fresh day.

**Mark goal met** records the operator's confirmation and opens a quiet
screen across the app. Open decisions and work stay in their own records.
Agent work carries on and the host holds the next requests until you choose
**See more work today** or the next day begins. Only a live product outage
still pings, outside quiet nights, and shows on the quiet screen. The stopping time is a
reminder. No day scores or comparisons are kept. The installed HTTP handler,
client and Focus view are covered with isolated host records in
`apps/web/server/dailyGoal.test.tsx`. Use on the operator's phone still needs
an observed check.

## Decisions at natural breaks in the live app (F06)

The installed app now gathers open decisions that can wait, from every one
of the operator's Projects, and offers them together at four natural
breaks:

- **End focus.** **Back from focus** lists them under "N decisions for this
  break", below the held updates.
- **Mark goal met.** The quiet screen says how many waited and keeps them
  folded. **Look at them now** opens them, and nothing is offered until
  then. Meeting the goal still ends the day's asks.
- **Back from off duty.** Decisions waiting at the return go into one app
  catch-up, even if the host's watch runs before you open it. Decisions
  already sent in a digest appear as still open. Urgent decisions and new
  decisions that arrive after the return keep their usual notification rules.
- **Back to a protected step.** After 15 minutes away, **Pick up here** keeps
  the step in front. Below it, one folded line says how many decisions
  waited, and **Look at them now** opens them. With none, nothing shows.
  **Back on it** puts the line away. A decision another break already offered
  isn't counted again. A shorter absence leaves the step in place without
  offering a batch. Returning to the step keeps the focus protected.

Each decision shows its Project, the recommendation and what happens with
it, why it is asked, its deadline and its cost of waiting. A missing record
says so: "No deadline recorded", "No cost of waiting recorded", or
"Unknown" when the work order couldn't be read. Each one is answered on its
own card, through the card's usual answer. **Put off two hours** and **Put
off until tomorrow at 9:00** move it to **Put off** with its return time
(and say so if its deadline comes first). It comes back at the first break
after that, marked **Back as you asked**. A decision left open answers
nothing. A later break lists it as "still open, asked before, not asked
again", as it does a decision already pinged (a focus alert, or a digest
before the focus). Answering one, putting off another and leaving a third open
changes only the first, and no other decision is approved.

Opening a break pings nobody. A decision it offers, or one that is put off,
counts as delivered, so no later digest asks it again on the phone or
Discord. Decisions with customer harm now are never batched. They follow
the protected-focus firewall above and are counted beside the break. No ping
is added. The record lives in the existing Cards journal
(`decisionBreak`), beside the focus, today's goal and the off-duty window.
The answers are the cards' own. Code: `src/loop/decisionBreak.ts`,
`apps/web/src/views/DecisionBreak.tsx`. Tests: `tests/loop-decision-break.test.ts`
replays a focus across two Projects through the real loop and notifier, with
one urgent ping and none after. `apps/web/server/decisionBreak.test.tsx` takes
the installed app's handler and HTTP client with isolated host records
through End focus, goal met, the off-duty return and the return to a
protected step. The return tests cover the 15-minute boundary and an earlier
digest, including when the watch runs before the app opens. Use on the
operator's installed app with their own records still needs an observed check.

## Fit the real day to the time there is (F09)

The live Focus Board now asks **How long do you have?** under today's goal.
Choose **5 minutes**, **15 minutes**, **1 hour** or type the minutes, and say
whether you're on **A phone** or at **The desk (Mac)**. A phone-width screen
starts on the phone. Operator offers one of your own open steps from your
projects on the host's board. Steps that are parked, done or waiting on a
worker or a card aren't offered. A step matching today's goal comes first.

A step fits only by its recorded minutes. When each remaining part has
minutes, those are added up; otherwise the step's own estimate is used. A step
whose remaining part has a command to type needs the Mac, so it isn't offered
on a phone. When no step is known to fit, a step with no recorded minutes is
offered as "Minutes unknown", never as fitting. Under it, Operator counts what
wasn't offered: longer, needs the Mac, or minutes unknown.

**Energy** is **Usual** or **Low**. Choosing **Low** with the same minutes and
device offers the lightest step that fits: the fewest minutes left, then the
fewest parts left. No step records the energy it takes, so Operator goes by
those. It names the step your usual energy would get, or says why the
recommendation stays.

**Shorten today and keep my goal**, or **Shorten today with a smaller goal**,
which replaces today's goal with the step that fits. Without a goal, the
button sets that step as today's goal. Every other open step of yours goes on
the existing back burner until the start of tomorrow in host time. Each one
says "Moved off today when the day was shortened to N minutes" and when it
comes back. A step that can't move, such as one a worker is on, stays with
its reason. Agent steps keep going. Nothing is let go or marked done, and the
steps return at midnight without anyone remembering them.

Shortening again, after your time or energy changed, chooses from the whole
day again, including what the last shortening moved. What isn't chosen keeps
its return time, and one undo still restores the day as it was at first.

**Undo shortening** brings back each step this shortening moved and puts the
goal back, from any device. A step changed after it was moved, such as being
brought back by hand, stays as it is, and the undo says so. A goal marked met
since then also stays. The record (`dayFit`) sits in the Cards journal
beside today's goal. The moves are ordinary back-burner parks on the Focus
Board. There is no new store.

Code: `src/loop/dayFit.ts`, `LoopApi.dayFit`/`changeDayFit`,
`apps/web/src/views/DayFit.tsx`. Tests: `tests/loop-day-fit.test.ts` covers
the fit, shortening, undo, a step a worker holds and the next-morning return
on the host's records. `apps/web/server/dayFit.test.tsx` takes the installed
app's handler and HTTP client. It covers five minutes on a phone with a
smaller goal, the moved steps with their return, undo from a second client
and unknown minutes.

Not built yet: the device is the operator's choice, preset from screen width.
It doesn't check what the phone can actually open. The fit reads the operator's
own steps only, not decisions waiting at a break (F06 offers those). Use on
the operator's phone with real projects still needs an observed check.

## Rehearse M3 · My time belongs to me (F06 F09 F13)

1. Run M2 on sample step `AR-1`. After **I’m back on the thread** and the
   replay checks pass, choose **Rehearse a shorter day**.
2. Accept the suggested result in one press, with no stop time or with a stop
   at 09:45 or 09:05.
   **Write my own goal** takes the result in your words and an optional stop
   time. **Skip today’s goal** starts the same sample day and offers no goal
   again in that run. Work to the next break.
   Two decisions appear together with their reasons, deadlines and choices.
   Keep the review slot and defer the puzzle scope. The deferral shows when
   it comes back. Returning to the goal leaves any unanswered decision open.
3. Choose **Mark goal met and stop**. One confirmation ends the asks. Check
   the work carried forward and its return conditions, including unanswered
   decisions. Ellis keeps working from the PR #12 record in the sample.
   **Continue for today** is your choice and opens the next rehearsal.
4. Choose **Rehearse another day** to try a different window or stop early.
   An early stop keeps an unfinished goal for the next focus block. Each run
   stands alone, with no scoring or comparison across days.

The sample uses the existing focus replay, passing-idea capture and working
record. The goal and decision answers live in the open rehearsal. The checks
use sample data. A walkthrough on real projects and operator recognition need
their own evidence in Vision. Run `pnpm run test:browser walk-away` to check
the built app at phone size.

## Why first on the live Focus Board (F03)

**Why first?** reads the host's verified work for your projects. It shows
recorded customer harm, approved Plan commitments, the cost of waiting, when
the work is expected to land, what it unlocks and whether only you can do it.
Missing facts say **Unknown**. A consequence date tells you when waiting has
a cost. An optional `impactAt` in a Focus Board import records when the work
is expected to reach its outcome.

Change **Time available for this block** to compare the recommendation
against the recorded effort. Work with recorded customer harm stays eligible
even when its estimate is longer than the time you have. Unknown effort stays
eligible. **Keep my choice first** puts your chosen step at the top of Focus
and the host remembers it between visits, devices and restarts. If the step
becomes unavailable, Focus says so and keeps the choice until you replace it
or press **Release my choice**.

The installed HTTP handler, client and Focus view are exercised together
against isolated host project records in `apps/web/server/dailyGoal.test.tsx`.
A walkthrough on the operator's live projects still needs evidence.

## Side work during a protected focus (F04)

The installed app's protected focus now has **Turn to something else**. Choose
one of your other open steps on the Focus Board, or **An idea, in my words**.
One line says what it would set aside: "Switching now sets aside “…” in …,
protected until …". Then choose what brings the one that waits back (**When
this focus ends**, **In two hours**, **Tomorrow at 9:00** or a time you choose)
and one of two choices. Nothing asks for a reason or judges one.

- **Keep it for later.** The protected step stays protected. An idea is kept
  word for word on its project's back burner, the existing draft journal used
  by **Keep an idea**, with the same capture consent. A step goes on the Focus
  Board's back burner with "Kept for later during the focus on “…”".
- **Switch now.** For a step, the protection moves to it and the firewall,
  planned return and held updates carry on. For an idea, the idea is kept and the
  protection ends with the usual **Back from focus** recap, so the displaced
  step needs a time to return. The displaced step goes on the back burner with
  "Set aside for “…” by your choice". Its working record goes with it: the host
  keeps the record the protected view last kept on this device, and the record
  is still derived from the host's own records. A step a worker or a card holds
  stays on the board and says so. A calm-screen task stays in its plan.

While the focus lasts, **Waiting with its return** lists what waits and when it
comes back, with the displaced step's kept next action. "When this focus ends"
brings a step back from the back burner at **End focus**, with no ping. A time
that passes during a protected focus waits for its end. **Back as you asked**
appears on **Back from focus** and on the Focus Board. **Pick it up** protects
the step again and restores its kept record, so after 15 minutes or more it
opens on **Pick up here** with what changed since. **Put it away** clears the
entry. An idea stays on its shelf. The record (`sideWork`) sits in the Cards
journal beside the focus. Parks are ordinary back-burner parks, and ideas are
ordinary draft items. There is no new store.

Code: `src/loop/sideWork.ts`, `LoopApi.sideWork`/`changeSideWork`,
`apps/web/src/views/SideWork.tsx`. Tests: `tests/loop-side-work.test.ts`
covers keeping an idea and a step, both kinds of switch, the returns and the
refusals on the host's records. `apps/web/server/sideWork.test.tsx` takes the
installed app's handler and HTTP client with isolated host records. It switches
to a step and back through **Pick it up**, keeps an idea until the focus ends,
and switches to an idea for a time.

Not built yet: turning aside is offered only inside a host-kept protected
focus, not from the Focus Board or the calm screen. A switch can't start work
that isn't a board step: an idea is kept, not started. Use on the operator's own
projects and phone still needs an observed check.

## Creative time on the live Focus Board (F14)

Open **Reserve creative time**, choose one of your projects and name what
you want to explore or press **Use suggestion** for a starting point you can
edit. Start now or choose a time, then set how many minutes to protect.
One reservation or protected focus is kept at a time. A future reservation
shows its start and return on the board and can be cancelled there. Regular
work remains available until it starts.

The host keeps the block in the same journal as **Protect this focus**. It
links to the revision of the declared Project vision, or the portfolio
vision if available. A block can be kept without a vision. The protected
view shows the linked declaration while it is available and uses the same
working record, **Keep an idea** capture and **End focus** recap as other
protected focus. As with a protected step, crossing the planned return
leaves the view open until **End focus**.

Only recorded customer harm now or a recorded cost that lands strictly
before the planned return can interrupt. A routine request with an urgent
title or a date alone waits. **Change reason** corrects the explanation for
this block, using the existing evidence and deadline to decide eligibility.
**Hold for this block** puts the interruption into the held list and leaves
its decision open.

`apps/web/server/sideWork.test.tsx` takes the installed app's handler,
HTTP client and Focus view through isolated host project records.
`tests/loop-work-snapshot.test.ts` exercises the same journal and notifier
at the reservation start and the cost deadline boundary. The operator's
installed app walkthrough on their own projects still needs evidence.

## Rehearse M4 · I am working on what matters (F03 F04 F14)

1. Finish M3 with a met goal, then choose **Continue for today**. M1, M2
   and M3 are rechecked first; if one fails, Rowan owns it and nothing else
   shows.
2. The recommendation for the next block is Private Practice Now · Approve the
   intake repair release. Every factor is explained for both pieces of work:
   customer harm, cost of delay, leverage, capacity (60 minutes, medium
   energy) and human-only judgment. Factors are compared in order, never added
   up, and the first that differs decides (here customer harm).
3. **Change one assumption:** clinics have a working phone fallback. The
   recommendation changes to MIDI Opener's beta and says why: customer harm no
   longer separates them, so cost of delay decides. The repair stays
   committed and its return is shown.
4. **Traced to both visions.** The operator's declared portfolio vision and
   each Project vision are quoted as declared. Arcadia's reading is labelled
   as a suggestion: the MIDI Opener beta serves its Project's vision (why it is
   attractive), and shipping it this week takes the review slot the repair
   needs, undermining "repair harm before starting a new launch".
5. **Side work.** Capture it (the day is unchanged and the beta waits on the
   back burner until the repair ships) or switch deliberately (the beta takes
   the slot, both moved blocks are marked *Changed by your choice*, and the
   displaced repair stays visible with its return). Your day marks every block
   **Planned** or **Protected · creative block**; the NumberTrek creative block
   never moves under any choice or assumption. No wording judges a motive.
6. **Restart and the next cycle.** The choice is kept in this browser
   (`arcadia.rehearsal.m4.choice`), so after a reload and the walk back in it
   reads "Kept from before the restart". **Plan the next cycle** rechecks
   earlier wins again and keeps your switch first while Arcadia's differing
   recommendation stays visible and isn't asked again. **Release my choice**
   clears it.

The rehearsal changes no Plan, priority, schedule or vision. Side work in the
real app is described under "Side work during a protected focus (F04)" above. Code:
`apps/web/src/views/priorityReplay.ts` and `WhatMatters.tsx`. Tests:
`priorityReplay.test.ts` and the M4 case in `apps/web/src/a11y/walkAway.test.tsx`.
`node apps/web/scripts/check-walk-away.mjs` (after the build) checks M2–M4,
including a reload. Real benefit on a real planning day and operator
recognition still need their own evidence in Vision.

## Live customer recoveries in Operator (F10)

From an outage card outside protected focus, open **Follow customer recovery**.
Project Vision shows that Project's recoveries. Portfolio Vision and **M5 → F10**
show the same timeline across Projects. Open **Recovery records** to see where the first
failed check was recorded, when repeat samples confirmed it, any linked tests
and release approval, the version observed on that channel during the outage,
and what customers could reach afterward. Each row names its record and time.
An observed release on the same channel establishes timing. The cause of the
outage or the effect of that particular release still needs evidence.

To connect work to an outage, include the reference shown under its timeline
in the title of a recovery task in the same Project. Use an acceptance
criterion starting with `Tests:` for regression evidence and `Customers:` for
any customer path that needs verification beyond what the public watch can
see. The task's attempt report supplies the result and evidence for that exact
criterion. Existing release permission cards attached to those tasks supply
the dated approval. Existing records without a link show the missing step.

A healthy recheck proves that the monitored page or listing recovered. An
explicit `Customers:` criterion also needs positive evidence from the affected
path at or after the recorded release, when there is one. A removed watch or
missing health record leaves recovery open with an investigation and owner.
An alert closed because the app had never been listed shows as a false alarm.
Tests, approval and release observations alone leave the recovery open. The
view reads the host's existing records and writes nothing.

## Money trade-offs in Operator, only when asked (F11)

Each Project's Vision has a **Money trade-offs** section, off until the
operator chooses **Turn on money trade-offs** for that Project. One press of
**Turn off money trade-offs** hides it again. Portfolio Vision and **M5 → F11**
list only the Projects turned on, each with its own off button.

When on, choose two pieces of the Project's work (its Plans or open tasks, read
from the Project record) and **Compare these two**. Each is shown on income at
risk, time to market, ongoing cost and future value. A figure appears only once
the operator types it, with its source, date and uncertainty, exactly as typed.
A missing figure reads **Unknown · no figure given**, never zero; a blank
figure is refused, and **Make unknown** removes one. Arcadia doesn't add the
figures up, rank the two or say a release caused income. An open customer
outage whose reference (F10) is in the work's task title is shown beside it
as a record, not as a money figure.

The figures are kept only on the host in `<loop state>/trade-offs.json` (mode
0600), outside every repository, and never go into a worker's brief. Off hides
them and the view doesn't send them; **Forget kept figures** deletes them. The
feature calls no network, opens no account, reads no payment data, spends
nothing and changes no Plan, task, card or order of work. Code:
`src/loop/tradeOffs.ts` (host store) and `src/loop/tradeOffShape.ts` (shared
checks), `apps/web/src/views/TradeOffs.tsx`. Test:
`apps/web/server/tradeOffs.test.tsx`, through the installed Operator host.
Use on the operator's own projects and phone still needs an observed check.

## Rehearse M5 · My work improves my circumstances (F10 F11)

1. In sample `AR-1`, complete M2 and a met M3 goal. Choose **Continue for today**,
   compare the clinic fallback assumption, return to **As recorded**, capture
   or switch to the beta, and choose **Plan the next cycle**.
   Open **Rehearse a recovery release**. M1–M4
   are rechecked. If a recheck fails, the milestone stays open with Rowan.
2. Read the three reproductions, the regression tests, and the sample release
   approval and release record in order. **Check the customer evidence** shows
   three green tests, two confirmed recoveries and one open issue. Find the
   Private Practice Now release lead and the next-day 09:00 support check.
3. Choose **Show sample trade-offs**. Compare the intake repair and MIDI
   Opener beta on existing income at risk, time to market, ongoing cost and
   future leverage. Each row gives its sample source and uncertainty. The
   financial impact is unknown. **Hide sample trade-offs** hides the comparison.
4. Read the portfolio outcome. The afternoon uses the same unit for each
   Project: unique customer recovery cases. One recap repeats `intake-retry`,
   which counts once. MIDI Opener’s recovery is visible alongside the open
   Private Practice Now issue. Arcadia and NumberTrek have unknown customer
   recovery. **M5 milestone proof** opens the shared Vision view.

All records are synthetic. The walkthrough uses no external accounts or live
releases. It leaves actual reachability, benefit and recognition to their own
evidence in Vision. Run `node apps/web/scripts/check-walk-away.mjs` after
`pnpm --filter arcadia-web build` to test the sample interaction in Chromium.
