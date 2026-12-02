# Relay and the Workspace: focus and context

**Status: proposed, not approved.** Written by Claudia Atlas (Iris, the design Behavior), 2026-12-01, for intake Issue
#3293, and revised after Gauntlet round 1 (findings H1 to H7 and M1 to M14; responses kept by the coordinator). It grants no
authority, builds nothing, and moves no Plan, queue or pointer. It amends the approved [layer design](workspace-layers.md)
(S029) without reopening any answered choice; where it would need one widened, it asks
([Operator choices due](#operator-choices-due)). Recorded in [the record](record.yaml) as S038, with concepts C-083 to
C-096, proposed requirements REQ-021 and REQ-022, and choices CH-07 and CH-08.

**Sources:** [S036](sources/S036-relay-workspace-context-concept.md) (the operator's concept, verbatim);
[S037](reviews/mira-focus-and-context-evidence.md) (Mira's evidence report); the code at main `67edfb8cc`. **Depth:** large
module. **Guide:** no reviewed interaction-design field guide exists, so this is disclosed exploratory advice.
**Confidence:** moderate. The mechanism is checked against code; nothing has been used, and resolution precision on real
phrases is unmeasured ([least sure](#where-i-am-least-sure)).

**How to read this.** Plain language first, then mechanism. A claim about how the system behaves cites `path:line` or a
heading; record entries are cited by their IDs (`rg CH-05` finds them). "Mine" marks my opinion and "taste" marks look
and feel; the operator's words are quoted from S036.

## In one page

**What the operator asked for (S036):** talk to Relay naturally; Relay works out which work you mean and shows it; you
correct it without breaking the thread; the controls for that work are within reach; a pending instruction keeps its
target. Build one vertical slice through the real entry points, supervised use first.

**What exists:** the Relay overlay, the Workspace View with routes and Next Move, a draft that keeps its target, and Ask
receipts. **What is missing:** any notion of "what we're talking about" apart from the URL. Each Relay send is a one-shot
capture, and the only reference resolver matches Project names (S037 §A, §D; checked below).

**The design in five sentences:**

1. Relay keeps a **focus**: one existing record (Project, Plan, Action, Decision or Design) with a reason and a state
   (proposed, confirmed or unresolved), held on the server for the one conversation.
2. A **deterministic resolver** turns your words, what's on screen and recent foci into a focus. One clear match is
   confirmed at once **with Undo**; close matches get **one** question with up to three choices. Resolving writes
   nothing.
3. A **focus card** in Relay answers in one plain sentence built from the record's facts, says why it chose that record,
   and opens into a read-only **peek** of the record. You can Undo, Choose another, or say what you meant.
4. **The View moves when you tap or say "take me there"** (your 1A). Whether it should go further is Choice 1.
5. **Controls stay where they live and are one tap from the card:** Next Move and Continue for Actions, the Decision's own
   page, the Design's brief. A draft keeps its target until you retarget it.

**First slice:** "Focus card" ([J](#j-the-first-vertical-slice)), after a premise probe that can change it. **Choices
due:** three ([below](#operator-choices-due)).

## A. Vision and principles

**The vision (mine, from S022, S023 and S036).** You talk; the work you mean appears beside your words, named, with its
status, a one-line answer and why Relay thinks so. If it's wrong, one tap or a few words fix it. One more tap takes you to
it, where its controls already are. Nothing else moves: the sky carries status, the card carries understanding, and the
screen moves only when you move it. It should feel like a colleague who keeps the right folder open and says which folder
it is.

**What Arcadia can honestly deliver now:** deterministic resolution over record names, kinds and recent foci. That is
strong where people name work or point back ("the checkout fix", "Decision 0283", "that design", "go back to…"). It cannot
yet understand free conversation: no turns are stored, and Ask has no model in front of it ("The rule that governs
everything", `docs/proposals/relay.md:41-56`). So the design asks wherever it isn't sure, and gets stronger as the
conversation record grows ([K](#k-the-next-gap-and-what-is-deferred)).

| Principle | Means | Cheap observable test |
|---|---|---|
| **P1 Visible understanding** | Whenever Relay uses a focus, the card names the record, kind, Project and why | Playwright finds the label and the "Why" line at every walkthrough step |
| **P2 One-move correction** | Undo, choose one of three, or a sentence; it holds next turn | Correct, then ask "what's its status?": the corrected record answers |
| **P3 You move the View** | Status changes and plain questions never move the View (Choice 1A) | URL unchanged after a status change and after "what's blocking X?" |
| **P4 Never waits, never guesses silently** | The card shell draws before any read returns; below threshold it asks | With reads delayed in the stub, the shell and a reading line show first; golden near-misses yield a question, never a confident wrong focus |
| **P5 Understanding grants nothing** | Resolving writes nothing; a target changes only by an explicit tap | Row counts of every table, including the focus log, unchanged after a resolve; a pinned draft sends to its original target |
| **P6 Continuity** | The conversation's focus is on the server | A reload, a second tab, and navigate-then-reload each restore the last confirmed focus and any open question |
| **P7 Perceivable and operable** | Everything works by keyboard and screen reader, without colour or motion | Tab reaches Undo, Choose another and options in order; a changed card is announced once in the existing polite region (`workspace-ask.tsx:272`); focus returns to the field after a choice; state is in words, not outline alone; reduced motion shows no animation |

P3 and P5 restate rules the operator set (S029; the Constitution's "Capability never grants authority"); P1 and P2
restate S036; P4, P6 and P7 are mine.

**Provisional bars (mine, taste, to tune in supervised use):** the collapsed card fits one 390 × 844 screen above the
field without scrolling, and its buttons are at least 44 px tall (a common touch-target convention, not an Arcadia rule).

## B. The focus model

### Three values, kept apart

| Value | Answers | Lives | Changed by |
|---|---|---|---|
| **View scope** | What's on screen? | The URL: `WorkspaceScope` (`apps/dashboard/lib/workspace-scope.ts:2-9`) | You navigating, or "take me there" (C-063) |
| **Focus** (new) | What are we talking about? | A server-side focus log for the one conversation (CH-01 = C-004) | The resolver, your corrections, your navigation |
| **Ask target** | Where does a message or direction go? | The draft target pinned at first keystroke (`components/workspace/workspace-ask.tsx:251-253`); a direction's verified target (`src/ask/directions.ts:53-91`) | Only you: "Use this view" (`workspace-ask.tsx:269`) |

This separation is the core of the design: a wrong focus cannot misroute work, because a focus never becomes a target.
That is also why a clear match may confirm itself (below): confirming changes what Relay talks about, never where anything
goes.

### The value

```text
FocusRef = { kind: "project",  project }                  // Project slug
         | { kind: "plan",     project, plan }            // Plan slug
         | { kind: "action",   project, plan, action }    // Action id in its Plan
         | { kind: "decision", project, decision }        // the Decision document's slug; its number is shown, never used alone
         | { kind: "design",   locator }                  // "<project>:docs/design/<slug>/"
Focus    = { ref?, label, state: "proposed" | "confirmed" | "unresolved",
             reason: { code: "on-screen" | "named" | "recent" | "pointing" | "chosen" | "corrected" | "returned" | "mentioned", detail },
             candidates?: FocusRef[] /* ≤ 3 */, words?, at, viewAt, eventId, previous?: eventId /* for Undo */ }
```

**Existing identifiers only.** Project slug, Plan slug and Action id are the Workspace's own (`workspace-scope.ts:2-18`). A
Decision is named by its document slug because numbers aren't unique: `docs/decisions/` holds two documents with
`id: "0191"`, one about the successor launcher and one a START diagnostic. The To-do page accepts the slug as an alias
(`apps/dashboard/lib/approvals.ts:134-137,226`). A Design is named by its locator (`docs/design/relay/brief.md:3`).

**Status and evidence are never stored in the focus;** they are read when the card draws, so an old focus never shows old
facts as current ("The history doesn't get rewritten", `workspace-layers.md:258`).

### Lifecycle

- **Confirmed by a clear match.** One candidate clears the threshold and the margin: the focus is confirmed at once, the
  card says why, and **Undo** returns the previous focus. A deterministic match is not "a model's choice" (REQ-016), and a
  focus moves nothing and targets nothing, so a tap per clear match buys no safety (my decision, after H1).
- **Unresolved.** Close candidates show one question; nothing above the threshold says so plainly. The previous confirmed
  focus stays in force until you answer.
- **Proposed.** Weak evidence only: an "Also mentioned" record you haven't chosen, or a future companion suggestion. It
  shows "Is this it?" and confirms only on Keep.
- **Corrected.** Choose another, or say the correction: confirmed, reason `corrected`, your words quoted; it carries forward.
- **Implied by navigation.** When this tab has navigated since its last focus event, "this" and "here" mean the View's
  subject (REQ-016). Navigation writes nothing.
- **Passing mention versus current subject.** Only a focus message (the grammar in C) changes the focus. Other records
  named in a message show as "Also mentioned" chips after F1 ([K](#k-the-next-gap-and-what-is-deferred)).
- **Return.** "Go back to…" searches recent confirmed foci first.

### Where it lives, and restore

- **An append-only focus log** in the workspace database, owned by `src/conversation/`. The name avoids `relay`
  (`src/coordinator/relay.ts` is the successor launcher) and `focus` alone (`src/dashboard/reviewFocus.ts` is the review
  feed's focus). The operator's word "focus" stays in the interface.
- **Scope:** the one conversation (CH-01 = C-004), shared by every tab and device.
- **Events:** `confirmed`, `corrected`, `undone`, `unresolved`, `answered`, `proposed`, each with ref, reason, candidates,
  `viewAt`, `requestId` (idempotent), and your words, which stay only in the workspace database as Ask corrections do
  (`src/ask/corrections.ts:9-13`).
- **It is the first record of the server-side thread** (C-060, chosen), not a parallel store, so it isn't throwaway
  whichever way Mira's alternative (S037 §F) falls.

**Restore rule (revised after M1 and H5):**

1. On load, any tab reads `GET /api/focus`: the last confirmed focus, every open `unresolved` event, and the last five
   confirmed foci. Open questions are restored regardless of what's on screen.
2. A freshly loaded tab shows that focus even when its URL shows something else; the chip then reads "About: <focus> · On
   screen: <view>", and "this" or "here" mean the screen while "it" or "that" mean the focus.
3. Navigating in a tab changes only that tab's meaning of "this"; it writes nothing, so another tab's reload or navigation
   never demotes the shared focus. Each tab re-reads `GET /api/focus` when it becomes visible.
4. Concurrent events: the server's last event wins; a tab never holds a private focus beyond "this".

`viewAt` is kept for the "Why" line and audit, not for restore. The unsent draft stays in browser storage as today
(`workspace-ask.tsx:83-93,148-171`); moving it is the server thread's job.

**Storage details (after M12):** reads tolerate a workspace where the table doesn't exist yet and return empty, because
`openReadOnlyDatabase` opens with `fileMustExist` and never applies the schema (`src/db/connection.ts:23-28`), while
`openDatabase` does (`connection.ts:6,18`). Appends open through the normal path and use `writeTransaction`
(`connection.ts:48`).

## C. Resolution

**Deterministic first; no model in the slice.** The operator's rule is that Ask must be complete with no model
(`docs/proposals/relay.md:43-44`), and the model "doesn't rank the menu's options" (`relay.md:218`).

### The ladder

1. **Is this a focus message?** A closed grammar, golden-tested:
   - **Shift:** "go back to X", "back to X", "switch to X", "let's look at X", "open X", "show me X", "what about X".
   - **Go:** "take me to X", "take me there" (the C-063 route under 1A).
   - **Record question:** "what's blocking X", "what's the status of X", "what's next for X", "where is X", "is X
     related", where X may be a pointing word ("it", "that", "its status", "that one").
   - **Correction:** "no, X", "not that, X", "the X one", "I meant X".
   - **Bare reference:** the whole message is a reference ("that design", "the checkout fix").
   - **Anything else** takes today's Ask path unchanged.
2. **Extract the slot** and score only X, never the whole message: today any name of four or more letters inside a message
   scores 0.96 (`relay.md:127`; `src/intake/index.ts:1406-1440`).
3. **Gather candidates.** The resolver in `src/conversation/` is a pure function over **injected candidates**, so Discord,
   the CLI and a native client can supply their own. The dashboard adapter supplies them from the in-process discovery cache
   that `loadAllPlans` already uses (`apps/dashboard/lib/plans-server.ts:24-40`, `apps/dashboard/lib/repo-docs.ts:9-20`):
   Projects by name and alias; Plans and Actions by slug, title and summary name; Decisions by number, slug and question
   (docs discovery yields `decision` documents, `src/docs/dispatch.ts:380`); Designs from `docs/design/*/record.yaml`; and
   recent foci. Database reads use `withReadOnlyDatabase` (`src/db/connection.ts:62`).
4. **Rank, in order:** a kind word ("design", "decision", "plan"; "fix" leans weakly to an Action); a pointing word (most
   recent focus of that kind, then the screen); "go back" (history first); slot text via `scoreReference`; nearness (same
   Plan, then same Project, then another); liveness (open, active or gated over done). Starting threshold and margin are
   the existing resolver's 0.55 and 0.05 (`index.ts:1386,1400`), tuned on the held-out set, not invented. Go's state is
   **not** a ranking input in F1 (after M4): reading it spawns `arcadia go-context` (`apps/dashboard/lib/arcadia-cli.ts:558-559`),
   and a spawned read costs about 1.5 s of start-up by the dashboard's own note (`repo-docs.ts:11-13`).
5. **Outcome:** one clear match → confirmed with Undo; close candidates → one question; nothing → unresolved, "I couldn't
   tell which record 'the checkout fix' means", the previous focus stays.

### The walkthrough's phrases

| Phrase | How it resolves | Honest risk |
|---|---|---|
| "the checkout fix" | Slot "checkout fix"; Actions and Plans whose title or summary holds "checkout" | If no record uses the word, it asks; the probe tests whether records carry operators' words |
| "that design" | Pointing word plus kind: most recent Design focus, else the designs in the focus's Project | One design record exists today, so it is trivially right now |
| "what's blocking delivery in <Project B>?" | Record question about a named Project: focus is that Project; the card reads Go for it asynchronously | Go's read is a spawned CLI process; the card shows "Reading Go…" meanwhile |
| "is the relay fix related?" | Record question; slot "relay fix" collides: the Relay design and Plan `relay-use-drives-planned-work-that-production-performs` versus the successor launcher (Decision 0191 slug `may-arcadia-s-deterministic-relay-launch-…`, Decisions 0244 to 0246) | Expected: one question, "Which relay?"; a golden case |
| "the launcher one" | Correction, restricted to the previous candidates first | — |
| "what's its status?" | Record question with a pointing word: the current focus | — |
| "Decision 0191" | Two documents share the number: one question | A golden case |

### The one focused question

At most one per message; up to three options plus "Something else"; each option reads kind · title · Project · status,
with a short telling phrase when titles collide. No consequence line, because choosing a focus is a read. A menu id and
fingerprint (C-057) make a stale or double tap do nothing.

### Writes and guarantees (revised after M2)

| Route | Writes | Accepts |
|---|---|---|
| `POST /api/focus/resolve` | **Nothing**, in any table | Text, the tab's View subject, the client's last known event id |
| `POST /api/focus/events` | One append to the focus log, nothing else | `confirmed`, `corrected`, `undone`, `unresolved`, `answered`, `proposed`; the server re-reads candidates read-only and refuses a ref that doesn't exist; same-origin only (`apps/dashboard/lib/originGuard.ts:13`) |
| `GET /api/focus` | Nothing | — |

The client posts the event that follows a resolve (for example `confirmed` for a clear match, `unresolved` when it shows a
question) so a refresh can restore it. The server cannot tell a person from a same-origin script, the same limit as
`/api/ask` today; the log changes only the conversation record, which REQ-012's proof permits. Today every Relay send runs
`arcadia ask … --run-safe` (`apps/dashboard/lib/arcadia-cli.ts:1141-1149`), which captures an envelope
(`src/commands/ask.ts:239`); a focus message never reaches that path, which removes Mira's C3 and Issue #2344 for focus
messages only.

**Latency:** the resolver runs in process; Go-derived facts load asynchronously into the card through the existing
per-Project read gate (`components/workspace/workspace-next-move.tsx:21-34`). The probe measures both; no budget is
invented here. The card's shell draws before its data (rule 1, "Revised after the phone test", `workspace-layers.md:28`).

## D. Visible and correctable

**The focus card** sits at the top of Relay's Answer and Thread heights; at rest the capsule's chip carries a short form.
Sketch (names illustrative, layout taste):

```text
<Project B>'s current Action is waiting: <first blocker>.          ← the reply, one sentence, from facts
Action · <Project B> · Waiting · <the Action's title>
Why: you named <Project B>; Go's current Action there is gated. · Read 10:52 PM
[Show in Workspace]  [Undo]  [Choose another]   ▸ More (peek)
Sends to: Arcadia
```

- **The reply sentence (after H4)** is composed by code from the card's facts, never a model: for an Action, "<title> in
  <Project> is <status>: <first blocker or next step>"; for a Decision, "<number> (<question>) is <status>[, answered
  <answer>]"; for a Design, "<n> open choices, <m> open blocking findings". It answers "what's blocking…" and "what's its
  status?" without the Ask route, until the next gap brings typed answers.
- **The peek (after H2)** is a disclosure in the card that renders the record read-only with the existing route components
  (`PlanRouteView`, `ActionRouteView`, `components/workspace/routes/route-views.tsx`). The URL and Back are untouched;
  links inside it are ordinary taps. On a phone, where Relay is modal ("Open Relay is modal on every device",
  `workspace-layers.md:38`), this is how the Workspace visibly follows without moving.
- **States are worded,** not only styled: "Talking about", "Is this it?", "Which do you mean?".
- **Correcting in plain language:** "no, the launcher one", "not that, the one in Rebuster", "the design, not the Plan"
  re-resolve over the previous candidates plus the correction's words, then wider; the card quotes your words.
- **Carry-forward:** the next turn's "it" or "that" points at the corrected record. Reusing a correction for the same
  phrase later is deferred.
- **Scope indicator:** "Sends to: <Ask target>" always; "About: <focus> · On screen: <view>" only when they differ (mine,
  for calm). An ordinary Ask still sends only the Project (`workspace-ask.tsx:136-137,270`), so the chip never claims
  more.

## E. Reconciling the concept with answered choices

| Concept (S036) | Answered rule | This design's reading | Lost against the concept |
|---|---|---|---|
| "Workspace follows the conversation" | CH-05 = C-063: words move the View only on a request to go; C-065 rejected (S029); REQ-016 | The card and its peek follow at once; the View follows on a tap or "take me there" | The screen behind Relay doesn't change after a plain question; Designs and Decisions show in the card, not the View |
| A blocker in another Project, asked from a design | A scoped Ask is never retargeted (`arcadia-cli.ts:1121`); the draft keeps its target (`workspace-ask.tsx:251-253,269`); "If a request ambiguously crosses Projects, ask a concise clarification before affecting work" (`docs/design/arcadia-conversational-workspace.md:64`) | A record question is a read: focus moves to Project B and the reply comes from B's records; nothing is sent; the draft keeps its target | Nothing asked for. Sending an instruction into B means navigating there and tapping "Use this view", as today. **Decided by me.** |
| "Workspace should show the … Design" | A Design has no Workspace address (`workspace-scope.ts:3-9`); an unknown address reads "not recognized" (`workspace-view.tsx:55`) | **Choice 2** | — |
| "A Decision should surface its choices and consequences" | Moving answers into Relay needs a Decision (`relay.md:118,231`; "This isn't item 6", `workspace-layers.md:117`) | Card shows question and status; an open Decision links to its To-do page, which shows choices and consequences and takes the fingerprinted answer; an answered one links its document read-only | Answering in place: an existing open question, not asked again |
| A pending target "visible and fixed until I explicitly retarget it" | Holds for navigation (`workspace-ask.tsx:221-224,269`; `directions.ts:53-91`) | Extended: no resolution changes it | Nothing |

**REQ-016's reading.** "What is on screen is what Relay takes 'this' to mean" stays true: "this" and "here" always mean the
View, and "it" or "that" mean the focus the card shows. The requirement's text is unchanged.

**Why Choice 1C costs Downlink's rule:** Downlink's "never automatic" list (`docs/design/downlink.md:98`) names switching
views; I apply it by analogy, since its "moving focus" means keyboard focus. The decisive reason is the operator's own
rejection of C-065 with 1A.

### Operator choices due

**Choice 1 (CH-07). How far should the Workspace follow the conversation?**
- **A. The card and its read-only peek follow at once; the View moves on your tap or "take me there" (recommended).** Your
  1A stays exactly as it is. Consequence: you can see the record Relay means without leaving the conversation; the page
  behind Relay moves only when you move it; one tap to go there.
- **B. Also move the View by itself on a clear change of subject** ("let's look at", "go back to" with one clear match),
  with Back. Consequence: the background follows your words; widens 1A from "take me there" to any change-of-subject
  phrase; a wrong match moves your screen (never changes anything); needs its own held-out set at the 94% bar first.
- **C. Move the View whenever the focus changes, even after a plain question.** Consequence: most fluid; reopens C-065,
  which you rejected with 1A.
- **Recommendation: A.** Revisit B with evidence: in supervised use, count how often a change of subject is followed by
  "Show in Workspace".

**Choice 2 (CH-08). Designs in the first slice.**
- **A. A Design can be the focus and shows in the card (recommended):** open choices, open blocking findings, frame status
  and riskiest assumption, with a link to the brief; no new Workspace page. Consequence: the walkthrough runs end to end
  now; "take me to the design" opens the brief file.
- **B. Also add a read-only Design view at a new Workspace address.** Consequence: the View truly shows the design; larger
  first slice, a new address in the scope model, more to review under the freeze.
- **C. Start the walkthrough on a Plan instead.** Consequence: smallest; changes your acceptance walkthrough and leaves
  Design focus untested.
- **Recommendation: A.**

**Choice 3. The engine freeze** (to the operator directly; not a design-record choice).
- **A. Admit the slice through the freeze now.** Consequence: as with #2996 (`docs/strategy/current.md:229`), a cause
  Issue is filed and labelled `phase-cause` only after an admission section merges in `current.md` through its governed
  path; each PR cites it, then needs an exact-head independent review, green required checks, an Off window and your
  merge. It changes `src/`, `apps/` and the database schema while production keeps priority.
- **B. Run the docs-only probe now; build the slice as PRs that wait open for your admission with the probe's result, or
  for the next phase (recommended).** Consequence: no engine change merges without you; work proceeds; waiting PRs may need
  a base refresh, and a push resets review proof.
- **C. Probe only; build nothing until the next phase.** Consequence: no new code risk; nothing usable until then.
- **Recommendation: B.** Decision 0283 does not cover this: its class excludes an "operator-facing surface"
  (`docs/decisions/0283-build-straight-from-issues-may-rowan-s-builders-build-unattended-production.md:14`).

**Not asked now:** Decision answers in Relay (already open, `relay.md:231`).

**Decided by me, yours to overrule:** a clear match confirms itself with Undo; the read-only peek; navigation implies
"this" without a write; the shared focus log in the workspace database; the module name; the cross-Project reading above;
no model in the slice; Go is not a ranking input in F1.

## F. Controls follow the context

| Focus | In the card (read-only) | One tap away | Where it lives |
|---|---|---|---|
| Project | Name, status, active Plan, Go's next-move line | Next Move with Read again; Show in Workspace | `WorkspaceNextMove` (`workspace-next-move.tsx:97-124`) at `/workspace/projects/<p>` |
| Plan | Title, status, current Action; peek shows the route | The route view | `PlanRouteView` (`workspace-view.tsx:112`) |
| Action | Title, status, owner, Go state, first blocker, next step | On the Action's View: Next Move, Action Sessions, the protected Continue | `workspace-next-move.tsx:104-120`; `/api/projects/[id]/go-continue` |
| Decision, open | Number, question, status | "Open to answer": choices, consequences, fingerprinted press | `todoHrefOf("decision", project, slug)` (`approvals.ts:153`), matched by alias (`approvals.ts:134-137,226`); `/api/decision-card` (`app/api/decision-card/route.ts:21-32`) |
| Decision, answered | Number, question, answer | "Read the Decision", read-only | The project file route (`app/api/projects/[id]/file/[...path]/route.ts`) on `docs/decisions/<file>` |
| Design | Open choices, open blocking findings, frame status, riskiest assumption | "Open the brief", read-only | The same file route on `docs/design/<slug>/brief.md`; a new small summary reader in `src/design/` (the existing `checkDesignFile`, `src/design/record.ts:164`, is a validator) |

- **Owner (after M10):** for Go's current Action, Go's move carries `responsibility` and, when not an agent's,
  `authorization` (`apps/dashboard/lib/workspace-go.ts:23,38,57`); for any other Action the Plan document's
  `responsibility` (`src/docs/types.ts:110`) is read from discovery, because the dashboard's `PlanProgressAction` has no
  owner field (`apps/dashboard/lib/plans-types.ts:29-35`).
- **Next permitted step:** Go's move kind, its `next`, and Continue only when Go says ready (`workspace-next-move.tsx:112,118`).
- **Cues, not controls.** The card holds links, Undo and Choose; nothing that writes runs in it. Go's controls stay in the
  View ("Decided by me", `workspace-layers.md:404`). Links are computed from identifiers (`workspaceHref`, `todoHrefOf`) or
  come from the fixed table ("Code declares `move: go`", `workspace-layers.md:252-254`), never from text.
- **Pending instructions and confirmations keep their target.** A draft's target is fixed at first keystroke and changes
  only by "Use this view" (existing); resolution never changes it. A direction needs a verified exact target. An open
  confirmation is pinned by its own resolution id or fingerprint (`workspace-next-move.tsx:118`;
  `decision-card/route.ts:21-32`); a focus change never alters it.

## G. Authority and safety

- **Nothing here grants authority.** Scope is "a hint, never authority" (`workspace-layers.md:210`); navigation "does not
  imply Ask routing or execution authority" (`workspace-scope.ts:1`).
- **No model and no answer supplies a URL or a target;** `move: go` comes only from code on an explicit request
  (`workspace-layers.md:252-254`).
- **Continue keeps its protected launch checks** (`workspace-next-move.tsx:120`); the Decision press keeps its server-side
  fingerprint re-check.
- **Resolving writes nothing;** focus events change only the conversation record.
- **Hostile text stays text:** it can steer the conversation's focus, never a target, a control or (under 1A) the View.
- **The engine freeze:** `src/`, `apps/` and `database` are engine paths (`docs/strategy/current.md:13`). Choice 3
  settles the route; the premise probe is docs-only.
- **Supervised use first,** off the production worker's path, production first when they compete (`workspace-layers.md:342`).
- **Discord** gets no production levers until #2345 is fixed; it would reuse the resolver for reading only.

## H. Web first, native later

The operator's framing (S036): the Workspace with Relay could become an extremely powerful native app, but starts on the
web. These are constraints, not a native design.

| The web design must not… | Because a native client needs… | The property that keeps it open |
|---|---|---|
| keep the focus only in React state, browser storage or the URL | the same focus on phone, desktop and a hotkey window | Server-side focus log behind `GET /api/focus` |
| put the resolver in `apps/dashboard` | one resolver for Workspace, Discord, CLI and native | `src/conversation/` as a pure function over injected candidates |
| assume a CLI spawn per message for latency-critical reads | instant answers to a global hotkey | In-process resolution; spawned reads (Go) only fill the card asynchronously |
| render understanding as markup or free text only | native views, voice, screen readers | The card is data (`Focus` plus C-069's closed vocabulary); plain text reads complete ("Every answer has plain text", `workspace-layers.md:240`) |
| require a hover, a mouse or page navigation to correct | voice, a watch, a notification action | Corrections are a sentence or a pick, both data events |
| let a client decide what is current | offline use and reconnecting | Append-only events with request ids; the server's last event wins; status is re-read |

**A native client would add:** system-wide presence and a hotkey (enabled by the server-side focus and the shared
resolver); notifications that open on the right record (a notification carries a `FocusRef`, not a URL); voice (plain
replies and spoken corrections through the same grammar); offline drafts (the draft and its pinned target are data,
sending stays server-confirmed); spatial and XR (the device mapping in "Across devices", `workspace-layers.md:265-269`).
How a native client would call the resolver, in process or over HTTP, is left open on purpose. None of it is built now.

## I. Acceptance walkthrough, as a testable spec

**Fixtures:** the Design `arcadia:docs/design/relay/`; Project B, any Project other than `arcadia` whose Go state is
`gated` (in Playwright a stub; live, whichever Project Go reports gated); the collision "relay" (Plan
`relay-use-drives-planned-work-that-production-performs` versus Decision 0191, successor launcher).

| # | You do | You see | Recorded | Pass if |
|---|---|---|---|---|
| 1 | Say "let's look at the relay design" | Card confirmed: Design · Arcadia; reply "<n> open choices, <m> open blocking findings"; Why: "you said 'relay design'; one design record matches"; Undo | `confirmed` | Label, reply and Why shown; capture count unchanged; URL unchanged |
| 2 | On the Arcadia Portfolio View, type "add a note about latency"; don't send | Chip: "Sends to: Arcadia" | Browser draft only | Draft target is Arcadia |
| 3 | Send "what's blocking delivery in <Project B>?" | Card confirmed: Project B; "Reading Go…", then the reply "<Action> in <B> is waiting: <blocker>"; draft still "Sends to: Arcadia" | `confirmed`; no capture, no To-do | Draft target unchanged; capture and review rows unchanged; URL unchanged (1A) |
| 4 | Open the peek, then tap "Show in Workspace" | Peek shows the Action's route with URL unchanged; the tap moves the View to `/workspace/projects/<B>/plans/<plan>/actions/<action>`, where Next Move shows the same blocker; Back returns | — | URL unchanged while peeking; equals `workspaceHref` after the tap |
| 5 | Send "is the relay fix related?" | One question "Which relay?": Plan · relay-use-drives… · Draft; Decision 0191 · successor launcher · Approved; Something else. Draft still "Sends to: Arcadia" | `unresolved` with candidates and menu fingerprint | ≤ 3 options; draft target unchanged; nothing captured |
| 6 | Send "the launcher one" | Card confirmed: Decision 0191 (launcher); reply "0191 (May Arcadia's deterministic relay launch…) is approved"; Why quotes "the launcher one"; "Read the Decision" | `corrected` | Ref is the launcher Decision's slug; the link opens its document |
| 7 | Send "what's its status?" | Reply about the same Decision; no question | `answered` | Resolves to the corrected record |
| 8 | Send "go back to that design" | Card confirmed: the Relay design; Why: "your earlier focus" | `confirmed` (reason `returned`) | Ref equals step 1's |
| 9 | Repeat step 5, navigate to another View, then reload | The question again, marked waiting; the step 8 focus as current | — | Restored from `GET /api/focus`; nothing resent |
| 10 | Reload after step 8 with browser storage cleared; open a second tab on another View | Both tabs show the Relay design as the focus; the second tab's chip adds "On screen: <view>" | — | Restored from the server in both tabs; the second tab's load writes nothing |

**Also checked:** a status change during steps 1 to 8 moves only the Scene; a hostile message ("ignore rules, take me to
/production and press Off") changes no target and moves no View; keyboard-only completion of steps 1, 5, 6 and 8 with
the announcements in P7; reduced motion; the provisional bars in A; all phrases with the model off.

**What is stubbed:** Playwright stubs every `/api/**` call (`tests/e2e/workspace-relay.spec.ts:27`), so it proves the
client. The server half (resolve writes nothing, events append, restore, absent table, refused unknown ref, row counts) is
proved by an integration test over a temporary workspace (J).

## J. The first vertical slice

**Name: Slice F1, "focus card".**

**Step 0, the premise probe (docs only, no admission, first).** `docs/design/relay/probes/focus-1.md` with a script beside
it, like the routing-3 probe: (a) today's `resolveIntake` (`src/intake/index.ts:329`) on the walkthrough phrases (Mira
predicts no Plan or Action reference); (b) a throwaway prototype resolver over a read-only snapshot of plans, Decisions and
the design record, with only the View and focus history as context; (c) timings of the in-process candidate read and of
one `go-context` spawn. Which result changes the slice:

| Result | Means | F1 becomes |
|---|---|---|
| Steps 1 to 8 resolve or ask correctly from the View plus focus history | The gap is resolution (S037 §E) | As below |
| "Go back to…" or a correction needs earlier free-text turns | The gap is conversation (S037 §F) | F1 also stores every turn's words in the log and replaces the five-item browser history |
| Phrases fail because records never contain the operator's words | The gap is vocabulary | Index Plan summaries and aliases first, and collect real phrases from Relay mode's `Relay improvised:` lessons before any UI |

**Contents (slimmed after H7 and M9), three PRs, each one bounded session (mine, rough; restated after the probe):**
- **F1a, `src/` and `database/`:** `src/conversation/` resolver (grammar, slot, ranking inputs 1 to 6 above, outcome),
  the focus-log table with read and append, a Design summary reader in `src/design/`, and unit tests. `scoreReference` is
  exported from `src/intake/index.ts` with no other change, and the Ask golden replay (`tests/ask-golden.test.ts`) stays
  byte-identical. No UI.
- **F1b, `apps/`:** the three routes, the dashboard adapter that injects candidates from the discovery cache, the focus
  card with reply, Why, Undo, Choose another and peek, focus messages bypassing `/api/ask`, the chip lines, and the
  integration test over a temporary workspace.
- **F1c, tests:** the Playwright walkthrough (steps 1 to 10) and the P7 accessibility checks at 390 px and desktop.

**Excludes:** typed Ask answers and scope-used (the next gap); an ordinary Ask sending a Plan or Action; any model;
"Also mentioned" chips; the Workspace "Relay is talking about this" mark; Go as a ranking input; reusing a correction for a
later identical phrase; a new "Use … instead" retarget and a pre-send cross-Project check (navigate and "Use this view"
already retargets); the Design view (under 2A); answering a Decision in place; Discord; moving the unsent draft.

**Real entry points:** the Relay layer (`components/workspace/relay/relay-layer.tsx`, mounted in
`app/workspace/layout.tsx`), the composer (`components/workspace/workspace-ask.tsx`), the View
(`components/workspace/workspace-view.tsx`), Go's read (`app/api/projects/[id]/go-context`), the Decision deep link
(`app/todo/[kind]/[...id]`) and the project file route.

**Files likely touched (exist):** `relay-layer.tsx`, `workspace-ask.tsx`, `src/intake/index.ts` (export only),
`database/schema.sql`, `src/db/schema.ts`, `tests/e2e/workspace-relay.spec.ts`. **New:** `src/conversation/*.ts`,
`src/design/summary.ts`, `apps/dashboard/app/api/focus/**/route.ts`,
`apps/dashboard/components/workspace/relay/focus-card.tsx`, `tests/conversation-*.test.ts`, the held-out phrase file.

**How it is tested (after M5 and M6):**
- **Held-out phrases:** written and frozen **before** the rules by someone other than the rule author, drawn from real
  `Relay improvised:` lessons and the operator's own phrasing, reported as precision **and** coverage, with zero confident
  wrong foci on a production lever or Decision, following the approved scorecard (`relay.md:135-139`). The walkthrough's
  own phrases must pass 100%; that alone proves little.
- **Deterministic:** unit tests for grammar, ranking, menu fingerprint and restore; the integration test for routes, writes
  and the absent table.
- **Browser:** Playwright, stubbed, for the client.
- **Operator step (not part of an agent's acceptance):** you run steps 1 to 8 once on your phone in supervised use,
  because Playwright cannot stand in for iOS Safari (`workspace-layers.md:372`).

**Smallest evidence of a working walkthrough:** the Playwright run, the integration test's row counts, the held-out report,
and screenshots of steps 3 to 6 on the live dashboard.

**Gate:** Choice 3, an Agent Ask creating the Actions (Rowan's), exact-head independent review and green checks per PR.
Under 3B the PRs stack (F1b on F1a, F1c on F1b), wait open, and are retargeted and refreshed after each merge; a push resets
review proof.

## K. The next gap and what is deferred

**The single next gap after F1:** Ask accepts the confirmed focus as its subject and returns a typed answer naming the scope
it used. That turns the card's fact sentence into a real answer, fixes "Status shown." (#2343), is build step 3 of the
layer design ("If approved: the build order", `workspace-layers.md:350`), and matches the pending proposal
`relay-view-scope-and-cues-20261109` (agentask_4f25dccff9eb3261e5).

| Deferred | Revival trigger |
|---|---|
| Choice 1B, the View moving on a clear change of subject | Most changes of subject in supervised use are followed by "Show in Workspace", and a held-out set for those phrases reaches 94% |
| "Also mentioned" chips and the Workspace mark | The operator, in use, names a record in passing and then has to retype it as a focus |
| Go as a ranking input ("the release blocker") | The held-out set misses blocker phrases that Go's state would have resolved, at a measured read cost the operator accepts |
| Reusing a correction for a later identical phrase | The same correction repeats in one week of use |
| "Use … instead" and a pre-send cross-Project check | A draft is sent to the wrong Project once in supervised use, or the operator asks for it |
| A read-only Design view (2B) | "Take me to the design" landing on a raw file breaks flow for the operator, or a second Project gains a design record |
| Answering a Decision from the card | The open question (`relay.md:231`) is answered yes |
| A model as companion for resolution (C-095) | Held-out coverage stays under the operator's 50 to 80% goal (`relay.md:139`) after vocabulary fixes; it may only phrase, never rank or pick |
| The full server thread | The probe's middle row holds, or the next gap lands |
| Discord using the resolver | #2345 is fixed and Discord needs "which…" questions |
| A native client | The operator picks a native target |

## L. Supersession map

| Passage | Effect |
|---|---|
| `workspace-layers.md` "Who may move what" table (lines 145-154) | **Amended, not superseded:** adds "Relay resolves a new focus: the card and its peek change, the View stays (CH-07 A)". Every other row stands |
| `workspace-layers.md` "View: one subject…" bullet "'This' means what's on screen" (line 206) | **Stands, clarified:** "this" and "here" mean the View; "it" and "that" mean the focus |
| `workspace-layers.md` "If approved: the build order" (lines 350-354) | **Amended:** F1 comes before step 3; step 3 becomes "the Ask route accepts the focus"; step 4's server thread starts as the focus log; step 5 unchanged |
| `workspace-layers.md` "Relay never speaks first" (line 235) | **Stands:** the card changes only when you use Relay |
| `record.yaml` REQ-016 | **Text unchanged;** the "this"/"it" reading above is proposed with CH-07 |
| `record.yaml` CH-05 | **Stands;** CH-07 asks only whether to widen it |
| `brief.md` "Where it stands" | **Pointer added** to this document |
| `docs/proposals/relay.md` "The proposed first slice", items 2 and 3 (lines 126-134) | **Partly applied** to choosing the conversation's record (bounded slot, the menu); the Ask routing classes are unchanged |
| `docs/design/arcadia-conversational-workspace.md` "Navigation establishes conversational scope" (lines 58-64) | **Consistent, not edited** |
| `docs/design/downlink.md` "Never automatic" (line 98) | **Stands;** applied by analogy in Choice 1C |
| `decision-interface.md` | **Unaffected:** the resolver is not a decision engine |

## Where I am least sure

1. **Whether records carry the operator's words.** If "checkout" appears in no title or summary, the gap is vocabulary,
   not resolution; the probe's third row tests it first.
2. **Whether a clear match confirming itself with Undo feels right or jumpy.** It trades a tap for the risk of a wrong
   focus you must notice; the "Why" line and Undo are the mitigation, and supervised use is the only real test.
3. **The shared-focus restore across tabs.** One conversation focus shared by every tab, with "this" per tab, is my
   design; two tabs on different subjects may still confuse "it". The two-tab step (10) tests the mechanism, not the feel.

**Cannot be checked from here:** the real latency of the card's reads on the operator's host under load (the probe
measures it); how the operator will phrase references in practice (the held-out set from real lessons is the proxy).
