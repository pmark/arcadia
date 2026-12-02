# Relay and the Workspace: focus and context

**Status: proposed, not approved.** Written by Claudia Atlas (Iris, the design Behavior), 2026-12-01, for intake Issue
#3293; revised after Gauntlet rounds 1 and 2. It grants no authority, builds nothing and moves no Plan, queue or pointer.
It amends the approved [layer design](workspace-layers.md) (S029) and applies the approved Relay first slice
([proposal](../../proposals/relay.md), S022) without reopening any answered choice. Recorded in [the record](record.yaml)
as S038: concepts C-083 to C-096, proposed REQ-021 and REQ-022, choices CH-07 and CH-08.

**Sources:** [S036](sources/S036-relay-workspace-context-concept.md) (the operator's concept, verbatim);
[S037](reviews/mira-focus-and-context-evidence.md) (Mira's evidence); code at main `67edfb8cc`. **Depth:** large module.
**Guide:** none reviewed for interaction design, so this is disclosed exploratory advice. **Confidence:** moderate: the
mechanism is traced through the code and the walkthrough's scores are computed (section I), but nothing has been used.

**How to read this.** Plain language first, then mechanism. Behaviour claims cite `path:line` or a heading; record entries
are cited by ID. "Mine" marks my opinion, "taste" marks look and feel; the operator's words are quoted from S036.

## In one page

**Asked for (S036):** talk to Relay naturally; it works out which work you mean and shows it; you correct it without
breaking the thread; the right controls are within reach; a pending instruction keeps its target. One vertical slice
through the real entry points, supervised use first.

**Exists:** the Relay overlay, the Workspace View with routes and Next Move, a draft pinned to its target, Ask receipts.
**Missing:** any notion of "what we're talking about" beyond the URL; every Relay send is a one-shot capture; the only
reference resolver matches Project names (S037 §A, §D).

**The design in five sentences:**

1. Relay keeps a **focus**: one existing record (Project, Plan, Action, Decision or Design) with a reason and a state,
   carried in **Ask's own context packet**, so it lives on the server with the conversation.
2. **Ask goes first**, as you approved: reference resolution is a set of read-only Ask routes with bounded-slot matching;
   one clear match is confirmed **with Undo**, close matches get the approved **"Did you mean" menu**, and a phrase that
   names no record falls through to Ask unchanged.
3. A **focus card** answers in one plain sentence built from the record's facts, says why, and opens a read-only **peek**
   (including a Design brief or a Decision's text) without leaving Relay.
4. **The View moves when you tap** (your 1A); whether it should go further is Choice 1.
5. **Controls stay where they live**, one tap from the card. An instruction with an unclear or cross-Project reference
   waits on one question and keeps its original target.

**First slice:** "Focus card" ([J](#j-the-first-vertical-slice)), after a premise probe. **Choices due:** three.

## A. Vision and principles

**The vision (mine, from S022, S023, S036).** You talk; the work you mean appears beside your words, named, with its status,
a one-line answer and why Relay thinks so. If it's wrong, one tap or a few words fix it; one more tap takes you there.
Nothing else moves: the sky carries status, the card carries understanding, the screen moves only when you move it.

**Honestly deliverable now:** deterministic resolution over record names, kinds and recent foci, strong where people name
work or point back, and a question wherever it isn't sure. Ask has no model in front of it ("The rule that governs
everything", `docs/proposals/relay.md:41-56`), so free conversation is not understood yet.

| Principle | Means | Cheap observable test |
|---|---|---|
| **P1 Visible understanding** | Whenever Relay uses a focus, the card names the record, kind, Project and why | Playwright finds the label and "Why" line at every walkthrough step |
| **P2 One-move correction** | Undo, pick one of three, or a sentence; it holds next turn | Steps 4 and 5 of section I |
| **P3 You move the View** | Status changes, questions and "take me to" (until build step 5) never move the View | URL unchanged at steps 1, 2, 3 and 6 |
| **P4 Never guesses silently** | The shell draws before data; ties, partial matches, stale tabs and conflicting referents ask | Golden near-misses and steps 3, 8 yield a question, never a wrong confirmation |
| **P5 Understanding grants nothing** | A focus message writes only Ask's own capture; no target changes without a tap | Integration test: one new envelope, no other row, unchanged `sqlite_master`; the instruction's target in its receipt |
| **P6 Continuity** | Focus is server-side | Reload, navigate-then-reload and a second tab restore it (steps 8 and 9) |
| **P7 Perceivable and operable** | Keyboard and screen reader, no colour or motion dependence | Tab order through Undo, Choose another and options; a persistent polite live region announces each card once; no refocus of the field on touch; worded states; reduced motion |

P3 and P5 restate operator rules (S029; the Constitution's "Capability never grants authority"); P1 and P2 restate S036;
P4, P6 and P7 are mine. **Provisional bars (taste):** the collapsed card fits 390 × 844 above the field with the keyboard
both down and up, and buttons are at least 44 px tall.

## B. The focus model

| Value | Answers | Lives | Changed by |
|---|---|---|---|
| **View scope** | What's on screen? | The URL, `WorkspaceScope` (`apps/dashboard/lib/workspace-scope.ts:2-9`) | You navigating |
| **Focus** (new) | What are we talking about? | The focus packet in each Ask's capture envelope | Ask's resolution, your taps and corrections |
| **Ask target** | Where a message goes | The draft target pinned at first keystroke (`components/workspace/workspace-ask.tsx:251-253`); a direction's verified target (`src/ask/directions.ts:53-91`) | Only you: "Use this view" (`workspace-ask.tsx:269`) |

A focus never becomes a target, so a wrong focus cannot misroute work. That is why one clear match may confirm itself.

```text
FocusRef = { kind: "project", project } | { kind: "plan", project, plan } | { kind: "action", project, plan, action }
         | { kind: "decision", project, decision /* document slug; the number is shown, never used alone */ }
         | { kind: "design", locator /* "<project>:docs/design/<slug>/" */ }
Focus    = { ref?, label, state: "proposed" | "confirmed" | "unresolved",
             reason: { code: "named" | "pointing" | "chosen" | "corrected" | "returned" | "cue", detail },
             candidates?: FocusRef[] /* ≤ 3 */, menu?: { id, fingerprint }, words, askId, at }
```

**Existing identifiers only.** Project slug, Plan slug and Action id are the Workspace's own (`workspace-scope.ts:2-18`). A
Decision is named by slug because two documents carry `id: "0191"`; the To-do page accepts the slug as an alias
(`apps/dashboard/lib/approvals.ts:134-137,226`). A Design is named by its locator (`docs/design/relay/brief.md:3`). Status
and evidence are read when the card draws, never stored ("The history doesn't get rewritten", `workspace-layers.md:258`).

**Lifecycle:**
- **Confirmed** by one clear match (with Undo), a menu choice, a correction, a cue tap ("Open the blocked Action"), or a
  return ("go back to…").
- **Unresolved** while a menu is open. It **closes** when you choose, correct, or send another focus message (it is then
  marked superseded and kept only in history).
- **Proposed** only for weak evidence (a future companion suggestion); it confirms on Keep.
- **Undo** names the Ask it reverses and is refused if a newer focus exists ("Focus changed on another device").
- **Undone and superseded foci are excluded** from "go back" and pointing-word ranking. Undo and correction rates are
  logged per week; above 20% (mine, a starting bar) auto-confirmation reverts to a Keep tap until reviewed.

**Where it lives (revised after M2-8).** No new table. Each Ask's envelope already stores optional fields in
`envelope_json` only, outside its fingerprint (`src/ask/captureEnvelope.ts:48-56`, `actor` and `project`); the focus packet
follows that precedent. This is the approved "small context packet" ("The rule that governs everything", item 3,
`relay.md:53-54`) and the first record of the server-side thread (C-060). The one conversation (CH-01 = C-004) is the
sequence of these envelopes.

**Restore.** `GET /api/ask/focus` reads the newest envelopes with a focus packet through `withReadOnlyDatabase`
(`src/db/connection.ts:62`) and returns the current focus, an open menu if it is the latest focus act, and the last five
confirmed foci. Every tab restores from it on load and on becoming visible. The unsent draft stays in browser storage as
today (`workspace-ask.tsx:83-93`).

**Referents (revised after H2-6, H2-7).** A pointing word ("this", "it", "that", "here") means the focus; while a peek is
open, the peeked record is the focus. Ask asks once, "Do you mean <focus> or <on screen>?", instead of guessing when
either (a) the tab navigated on its own since the focus was set and its View differs, or (b) the tab's last known focus is
older than the server's (each Ask carries it), in which case the reply also refreshes the card.

## C. Resolution: Ask goes first

**The operator approved this order:** "Ask goes first and may ask you to clarify" (`relay.md:60`), and read-only
`IntakeAction` kinds for Plan and Action details with "no second router" (`relay.md:126-129`). So resolution is built
**inside Ask**, not in front of it.

1. **Every Relay message goes to `/api/ask` as today** (`apps/dashboard/lib/arcadia-cli.ts:1116-1150`), now with the
   tab's View subject and last known focus id (part of build step 3, "The Ask route starts accepting the View's subject",
   `workspace-layers.md:350-351`).
2. **`resolveIntake` (`src/intake/index.ts:329`) tries the reference forms first**, as new read-only `IntakeAction` kinds
   beside `show_project` (`index.ts:96-99`) with the existing `status` heard type. They are enabled for the
   `dashboard.ask` ingress only in F1.
   - **Shift:** "go back to X", "back to X", "switch to X", "let's look at X", "open X", "show me X", "what about X".
   - **Record question:** "what's blocking X", "what's the status of X", "what's its status", "what's it waiting on", "is
     it blocked", "where is X".
   - **Relation:** "is X related (to it)?": the focus stays; X is resolved as a mention and shown; the reply says plainly
     that Relay can't judge relatedness yet.
   - **Correction** (only while a menu is open): "no, X", "the X one", "the one about X", "I meant X".
   - **Reference in an instruction:** "the <words> (decision|design|plan|action|fix)" or "Decision NNNN", or a pointing
     word, anywhere in a message Ask would otherwise route.
   - **Go:** "take me to X" answers with the Show-in-Workspace cue and moves nothing in F1; moving by words stays build
     step 5 with its own precision gate (`workspace-layers.md:354-355`).
3. **Fall-through (after M2-3):** if the slot resolves to no record at all, the message continues down Ask's existing
   ladder unchanged, so "switch to the cheaper model for reviews" is still captured as today. A golden near-miss for each
   existing Ask phrasing guards this.
4. **Slot scoring (revised after M2-1).** Today's `scoreReference` divides token overlap by the *candidate's* length
   (`index.ts:1406-1440`), so long slugs never pass 0.55 and any 4-letter name inside the text scores 0.96 (computed in
   section I). The focus routes score **coverage of the slot's content tokens**:
   - drop stop words ("the", "that", "one", "about", …) and kind words ("design", "decision", "plan", "action"; "fix" and
     "bug" rank Actions first without filtering);
   - two tokens match when equal, or when they share a prefix of five or more letters and neither runs more than two
     letters past it ("launch"/"launches", "expiry"/"expires"; not "check"/"checkout");
   - a numeric token equal to a Decision's number outranks a mention of that number in a title;
   - **a kind word filters candidates** to that kind (except "fix" and "bug").
5. **Outcome:** exactly one candidate covering every content token → confirmed with Undo; two or more → the menu (top three
   by kind hint, nearness to the focus's Plan then Project, liveness, then slug); only partial coverage → the menu, never a
   confirmation; none → fall through (or, for a correction or pointing word, "I couldn't tell which record you mean").
6. **Candidates** come from the Project documents Ask can already read (`discoverDocs` over each Project's repository, as
   directions do, `src/ask/directions.ts:76`), Design records, and recent foci. Go's state is **not** a ranking input in F1:
   Go is read by a spawned `arcadia go-context` (`arcadia-cli.ts:558-559`), about 1.5 s by the dashboard's own note
   (`apps/dashboard/lib/repo-docs.ts:11-13`); the card loads it afterwards.

**The menu** is the approved one (item 3, `relay.md:130-134`; C-057): up to three options plus "Something else", a menu id
and fingerprint so a stale or double tap does nothing; a tap is posted through `/api/ask` naming the menu and runs the
chosen route **once for that same Ask**. When the tap would let an instruction proceed, each option carries its
consequence ("note goes to <target>").

**Writes.** A focus message is an ordinary Ask with effect `read`: it writes its capture envelope (with the focus packet),
as every Ask does, and **no review item, To-do, Plan, Action or Decision**. This removes Mira's C3 and Issue #2344 for
reference messages. REQ-012's proof allows the conversation record to change (`record.yaml` REQ-012). New code reads only
through `withReadOnlyDatabase`; the integration test compares `sqlite_master` and every table's row count.

## D. Visible and correctable

Sketch (names illustrative, layout taste):

```text
<Project B>'s current Action is waiting: <first blocker>.        ← reply, composed by code from facts
Project · <Project B> · Active
Why: you named <Project B>. · Read 10:52 PM
[Open the blocked Action]  [Show in Workspace]  [Undo]  [Choose another]   ▸ More (peek)
Sends to: Arcadia
```

- **Reply sentence** (no model): Action "<title> in <Project> is <status>: <first blocker or next step>"; Project
  "<Project>'s current Action is <Go state>: <…>"; Decision "<number> (<question>) is <status>[, answered <answer>]";
  Design "<n> open choices, <m> open blocking findings".
- **Derived sub-records (after H2-4).** A Project focus shows Go's current Action as its own cue, "Open the blocked
  Action", to `workspaceHref` of Go's move (the precedent in `components/workspace/workspace-next-move.tsx:79-86`).
  "Show in Workspace" opens the focus itself. "It" means the focus until you tap the sub-record, which then becomes the
  focus (reason `cue`).
- **Peek (C-096).** "More" renders the record read-only inside Relay: route components for Plans and Actions
  (`components/workspace/routes/route-views.tsx:82,102`), and **the text of a Design brief or a Decision document**,
  fetched from the project file route and shown as text, never as markup ("Text is shown as text",
  `workspace-layers.md:256`). The URL and Back are untouched. Relay never sends you to the raw file route, which serves
  `text/plain` outside the Workspace (`apps/dashboard/app/api/projects/[id]/file/[...path]/route.ts:66-68`).
- **Correcting:** "no, the launcher one", "the one about expiry", "I meant the Plan" re-resolve over the menu's candidates
  first, then wider; the card quotes your words.
- **Scope indicator:** "Sends to: <target>" always; "About: <focus> · On screen: <view>" only when they differ.
- **Thread entries (after H2-9):** focus exchanges are Ask exchanges, so they appear in today's history; across devices
  the card restores from the server while the full thread waits for the server thread.

## E. Reconciling with answered choices

| Concept (S036) | Answered rule | This design's reading | Lost |
|---|---|---|---|
| "Workspace follows the conversation" | CH-05 = C-063 (S029), C-065 rejected; REQ-016 | The card and peek follow at once; the View on a tap | The page behind Relay doesn't move after a question |
| Resolve references "using the conversation and current Arcadia records" | "Ask goes first", "no second router" (`relay.md:60,128`) | Resolution is read-only Ask routes; no-record phrases fall through | Nothing; latency is Ask's (J, probe) |
| A blocker in another Project | Scoped Ask never retargeted (`arcadia-cli.ts:1121`); "If a request ambiguously crosses Projects, ask a concise clarification before affecting work" (`docs/design/arcadia-conversational-workspace.md:65`) | A question about Project B is a read; an instruction whose reference or "it" points at another Project waits on one question and keeps its target | One tap |
| "Workspace should show the … Design" | Designs have no address (`workspace-scope.ts:3-9`; `workspace-view.tsx:55`) | **Choice 2** | — |
| A Decision's "choices and consequences" | Answers in Relay need a Decision (`relay.md:118,231`) | Peek shows the Decision's text; an open one links to its To-do page to answer | Answering in place (open question, not re-asked) |
| Pending target "fixed until I explicitly retarget it" | `workspace-ask.tsx:221-224,269`; `directions.ts:53-91` | Extended: a menu-pending instruction keeps its target | Nothing |

**REQ-016** ("What is on screen is what Relay takes 'this' to mean"): with Relay modal, the card and peek are on screen;
when they and the View disagree, Relay asks. Its text is unchanged.

**Choice 1C and Downlink:** Downlink's "never automatic" list includes switching views (`docs/design/downlink.md:98`),
applied here by analogy; the decisive reason is the operator's rejection of C-065.

### Operator choices due

**Choice 1 (CH-07). How far should the Workspace follow the conversation?**
- **A. The card and its read-only peek follow at once; the View moves on your tap (recommended).** Your 1A is unchanged.
  Consequence: you see the record Relay means without leaving the conversation; the page behind moves only when you move
  it; "take me there" moves it once build step 5 passes its own precision gate.
- **B. Also move the View by itself on a clear change of subject,** with Back. Consequence: fewer taps; widens 1A to any
  change-of-subject phrase; a wrong match moves your screen (never changes anything); needs its own held-out set at 94%.
- **C. Move the View whenever the focus changes.** Consequence: most fluid; reopens C-065, which you rejected with 1A.

**Choice 2 (CH-08). Designs in the first slice.**
- **A. A Design can be the focus; its brief shows as text in Relay's peek (recommended).** Consequence: the walkthrough
  runs end to end now; you read the design inside Relay, as plain text without formatting, not on a Workspace page.
- **B. Also add a read-only Design view at a new Workspace address.** Consequence: the design gets a proper page and Back;
  a larger slice, a new scope address, more under the freeze.
- **C. Start the walkthrough on a Plan instead.** Consequence: smallest; changes your walkthrough, Design untested.

**Choice 3. The engine freeze.**
- **B. Run the docs-only probe now; F1a and F1b wait open for your admission with its result, or the next phase
  (recommended).** Consequence: no engine change merges without you; waiting PRs need base refreshes and re-review.
- **A. Admit F1a and F1b now.** Consequence: as for #2996 (`docs/strategy/current.md:229`): an admission section merges
  through its governed path, then a cause Issue is labelled `phase-cause` and cited, then each PR needs exact-head review,
  green checks, an Off window and your merge. It changes Ask itself (`src/intake`, `src/commands/ask.ts`) and the
  dashboard (`apps/`), with **no database schema change**. On 2026-11-30 you authorized only #2013 among Relay UI gaps and
  left #2346 and #2347 unauthorized (`current.md:224,230`); this would be a separate admission.
- **C. Probe only.** Consequence: no new code risk; nothing usable until the next phase.

F1c (tests) and the held-out phrases touch no engine path (`src/production/runtimeCurrency.ts:8`) and need no admission,
though F1c follows F1b. Decision 0283 doesn't cover this work: its class excludes an "operator-facing surface"
(`docs/decisions/0283-build-straight-from-issues-may-rowan-s-builders-build-unattended-production.md:14`).

**Not asked now:** Decision answers in Relay (open, `relay.md:231`). **Decided by me, yours to overrule:**
auto-confirm with Undo and its 20% revert bar; the peek; ask-once referents; the focus packet in Ask's envelope; reference
forms enabled for the dashboard ingress only; no model; Go not a ranking input in F1.

## F. Controls follow the context

| Focus | In the card | One tap away | Where it lives |
|---|---|---|---|
| Project | Name, status, Go's next-move line, Go's current Action as a sub-record | Open the blocked Action; Show in Workspace; Next Move | `WorkspaceNextMove` (`workspace-next-move.tsx:97-124`) |
| Plan | Title, status, current Action; peek shows the route | The route view | `PlanRouteView` (`workspace-view.tsx:112`) |
| Action | Title, status, owner, Go state, first blocker, next step | Next Move, Action Sessions, the protected Continue in its View | `workspace-next-move.tsx:104-120`; `/api/projects/[id]/go-continue` |
| Decision, open | Number, question, status; peek shows its text | Open to answer: choices, consequences, fingerprinted press | `todoHrefOf("decision", project, slug)` (`approvals.ts:153`), alias-matched; `/api/decision-card` (`route.ts:21-32`) |
| Decision, answered | Number, question, answer; peek shows its text | — | Document read |
| Design | Open choices, blocking findings, frame status, riskiest assumption; peek shows the brief | — | Document read and a new `src/design/summary.ts` (the existing `checkDesignFile`, `src/design/record.ts:164`, validates) |

- **Owner:** Go's move carries `responsibility` and `authorization` (`apps/dashboard/lib/workspace-go.ts:23,38,57`); other
  Actions read `responsibility` from the Plan document (`src/docs/types.ts:110`), because the dashboard's
  `PlanProgressAction` has none (`apps/dashboard/lib/plans-types.ts:29-35`).
- **Link classes:** View cues by `workspaceHref`; To-do by `todoHrefOf`; control pages from the fixed table
  (`workspace-layers.md:252-255`); **document reads**, a new read-only class keyed by the Project's database id (the file
  route resolves the repository by id, `route.ts:35`), fetched into the peek and never navigated to. None comes from text.
- **Pending instructions and confirmations keep their target:** the draft's target is fixed at first keystroke; a
  menu-pending instruction keeps the target it was sent with; an open Continue or Decision press stays pinned by its own
  resolution id or fingerprint (`workspace-next-move.tsx:118`).

## G. Authority and safety

- Nothing here grants authority; scope is "a hint, never authority" (`workspace-layers.md:210`).
- No answer supplies a URL or target; `move: go` stays code-only behind build step 5 (`workspace-layers.md:252-254`).
- Continue keeps its protected launch checks (`workspace-next-move.tsx:120`); Decision presses keep their re-check.
- A reference message writes only Ask's own capture; hostile text can steer the focus, never a target, control or View.
- Freeze: Choice 3. Supervised use first, off the production worker's path (`workspace-layers.md:342`). Reference forms
  stay off Discord until #2345 is fixed.

## H. Web first, native later

| The web design must not… | Because a native client needs… | Property that keeps it open |
|---|---|---|
| keep focus in React state, storage or the URL | the same focus on every device | Focus packet in Ask's server records |
| put resolution in `apps/dashboard` | one resolver for Workspace, Discord, CLI, native | Read-only `IntakeAction` kinds in `src/intake` |
| make a CLI spawn the only way to resolve | instant answers to a hotkey | The resolver is a pure function in `src/`; F1 reaches it through today's `arcadia ask` spawn, and an in-process caller can skip it (latency measured by the probe) |
| render understanding as markup or prose only | native views, voice, screen readers | The card is data (C-069's closed vocabulary); plain text reads complete (`workspace-layers.md:240`) |
| require hover or navigation to correct | voice, watch, notification actions | Corrections are a sentence or a menu tap |
| let a client decide what's current | offline and reconnect | Envelopes are idempotent by request id; the newest server focus wins; stale tabs ask |

A native client would add system-wide presence and a hotkey, notifications that carry a `FocusRef`, voice, offline drafts,
and spatial rendering ("Across devices", `workspace-layers.md:265-269`). None is built now.

## I. Acceptance walkthrough, computed

**Fixture:** a snapshot of this repository's documents (315 Decisions, 98 Plans, 858 Actions, 1 Design), plus a stub
Project B whose Go state is `gated` and whose name is at least four letters. Scores below were computed read-only from
the documents by `docs/design/relay/probes/focus-0-score.py` with section C's rules; its output is
`probes/focus-0-score-output.txt` beside it.

| # | You do | Resolution (computed) | You see | Pass if |
|---|---|---|---|---|
| 1 | On `/workspace/projects/arcadia`, send "let's look at the relay design" | Shift; kind `design`; content {relay}; 1 full match → confirmed | Card: Design · Arcadia; reply "<n> open choices…"; Why "you said 'relay design'; one design matches"; Undo | Label, reply, Why; one new envelope, no other row; URL unchanged |
| 2 | Send "what's blocking delivery in <Project B>?" | Record question; Project name → existing resolver, ≥ 0.96 → confirmed Project B | Card: Project B; "Reading Go…", then reply naming Go's gated Action and blocker; cue "Open the blocked Action" | URL unchanged; no review item |
| 3 | Tap "Open the blocked Action"; then type and send "add a note to the relay launch decision" | Cue confirms the Action (View moves by your tap). Instruction with reference; kind `decision`; content {relay, launch}; **3 full matches**: 0246, 0191 (`may-arcadia-s-deterministic-relay-launch…`), 0244; next best 0.5 → menu, instruction held | URL = the Action's `workspaceHref`; then "Which Decision?": three options, each "note goes to <Project B>", plus Something else | Exactly those three; the `/api/ask` payload's `projectId` is Project B; no work routed |
| 4 | Send "the one about expiry" | Correction over the 3; content {expiry}; only 0246 matches ("expires") → chosen | Card: Decision 0246 · Approved; then "Note goes to <Project B> about Decision 0246. [Send] [Cancel]" | Ref is 0246's slug; target still B; nothing routed until Send |
| 5 | Tap Send; then send "what's its status?" | The held Ask routes once with target B. Pointing form → focus 0246 | Receipt for the note (target B); reply "0246 (…) is approved" | Receipt names Project B; no question asked at the second message |
| 6 | Send "go back to that design" | Return; kind `design`; pointing → most recent design focus (step 1) | Card: the Relay design; Why "your earlier focus" | Ref equals step 1's; URL unchanged |
| 7 | Open the peek | — | The brief's text inside Relay | URL unchanged; no navigation to the file route |
| 8 | Repeat step 3's message, navigate to `/workspace/projects/arcadia`, reload | The open menu is the latest focus act | The menu again, marked waiting; the instruction still "goes to <Project B>" | Restored from `GET /api/ask/focus`; nothing resent; target B |
| 9 | Answer step 8's menu, reload with storage cleared, open a second tab; Undo in the first tab, then Undo in the stale second tab | — | Both tabs show the same focus; the second Undo is refused, "Focus changed on another device" | Server restore in both; refused stale Undo |

**The operator's own phrases, computed the same way (they go into the held-out set, not this walkthrough):**

| Phrase | Today's `scoreReference` | Section C's rules |
|---|---|---|
| "the relay fix" | Relay design 0.96, the only candidate ≥ 0.55: a silent guess | 27 full matches (Actions first) → menu |
| "Decision 0191" | 0246, 0284 and one Action at 0.90, the two real 0191s below | 2 exact-number matches → menu of the two 0191s |
| "the relay launch decision" | Relay design 0.96 (wrong kind) | 3 Decisions → menu (step 3) |
| "the checkout fix" | — | 9 Actions about git checkouts → menu; "checkout" means git here |
| "the release blocker" | — | Partial matches only → menu, never a confirmation; with history, "go back to…" searches recent foci first |
| "that design" | — | Pointing plus kind: the most recent Design focus; none → "I couldn't tell…" |

**Also checked:** a status change moves only the Scene; a hostile message changes no target or View; keyboard-only steps 1,
3, 4 and 6 with P7's announcements; reduced motion; the provisional bars; all phrases with no model.

**Stubbed versus real:** Playwright stubs `/api/**` (`tests/e2e/workspace-relay.spec.ts:27`) and proves the client. An
integration test over a temporary workspace proves the server: resolution, the menu, held instructions, restore, Undo
refusal, row counts and `sqlite_master`.

## J. The first vertical slice

**Name: Slice F1, "focus card".**

**Step 0, premise probe (docs only, first).** `docs/design/relay/probes/focus-1.md`, extending the scoring script above:
(a) today's `resolveIntake` on every phrase in section I, including "go back to the release blocker"; (b) section C's rules
with only the View and focus history as context; (c) timings of one `arcadia ask` spawn with document discovery across
all Projects, and one `go-context` spawn, three times each, with host load.

| Result | Means | F1 becomes |
|---|---|---|
| Section I resolves as computed, within a latency you accept | Resolution is the gap (S037 §E) | As below |
| "Go back…" or corrections need earlier free-text turns | Conversation is the gap (S037 §F) | F1 also stores every turn's words in the focus packet |
| Real phrases miss because records lack the operator's words | Vocabulary is the gap | Index Plan summaries and aliases first, from real `Relay improvised:` lessons |
| The Ask spawn plus discovery is too slow | Transport is the gap | Candidates limited to the focus's and named Projects; in-process Ask moves up |

**Contents:**
- **F1a (`src/`):** read-only `IntakeAction` reference kinds and the slot scorer in `src/intake/index.ts`; candidate
  gathering, the menu, held instructions and the focus packet in `src/commands/ask.ts` and
  `src/ask/captureEnvelope.ts`; `src/ask/focusRestore.ts`; `src/design/summary.ts`; unit tests. `tests/ask-golden.test.ts`
  must pass unchanged except for the new reference cases.
- **F1b (`apps/`):** `/api/ask` accepts the View subject, last known focus and menu taps; `GET /api/ask/focus`; the focus
  card with reply, Why, cues, Undo, Choose another and peek; a persistent polite live region; the chip lines; the
  integration test.
- **F1c (`tests/e2e/`):** the walkthrough and P7 checks at 390 px and desktop.

**Excludes:** typed Ask answers and "scope used" (next gap); an ordinary Ask sending a Plan or Action; any model; moving the
View by words (build step 5); "Also mentioned" chips; the Workspace mark; Go as a ranking input; the Design view (under 2A);
answering a Decision in place; Discord.

**Entry points:** the Relay layer (`components/workspace/relay/relay-layer.tsx`), the composer (`workspace-ask.tsx`), `/api/ask`
and `arcadia ask`, Go's read, the To-do deep link and the project file route.

**Testing:** a held-out phrase set written and frozen first by a non-author from real `Relay improvised:` lessons,
reported as precision and coverage with zero confident wrong foci on a Decision (the approved scorecard,
`relay.md:135-139`); the walkthrough's own phrases must pass 100%. Unit and integration tests are deterministic;
Playwright is stubbed; **the operator** runs steps 1 to 6 once on a phone (`workspace-layers.md:372`), outside any
agent's acceptance.

**Evidence of a working walkthrough:** Playwright and integration runs, the held-out report, and screenshots of steps 2 to
5 on the live dashboard. **Gate:** Choice 3, Agent Asks for the Actions, exact-head review and green checks per PR; under
3B, F1b stacks on F1a and F1c on F1b, each refreshed after the one below merges. **Size (mine, rough):** three PRs of one
bounded session each, restated after the probe.

## K. The next gap and what is deferred

**Next gap after F1:** Ask returns a typed answer naming the scope it used, completing build step 3
(`workspace-layers.md:350-351`), fixing "Status shown." (#2343, `src/commands/ask.ts:790`), and matching the pending
proposal `relay-view-scope-and-cues-20261109`.

| Deferred | Revival trigger |
|---|---|
| Choice 1B | Most changes of subject in use are followed by a "Show in Workspace" tap, and a held-out set reaches 94% |
| Words moving the View (build step 5) | Its own golden and near-miss gate passes |
| "Also mentioned" chips; the Workspace mark | The operator names a record in passing, then retypes it as a focus |
| Go as a ranking input | Held-out blocker phrases miss that Go's state would resolve, at an accepted read cost |
| A read-only Design view (2B) | Reading the brief in the peek breaks flow for the operator, or a second Project gains a design record |
| Answering a Decision in Relay | `relay.md:231` is answered yes |
| A model companion (C-095) | Held-out coverage stays under the 50 to 80% goal (`relay.md:139`) after vocabulary fixes |
| In-process Ask | The probe's last row, or measured latency over a budget the operator sets |
| The full server thread | The probe's second row, or the next gap lands |
| Discord reference forms | #2345 is fixed |

## L. Supersession map

| Passage | Effect |
|---|---|
| `workspace-layers.md` "Who may move what" table (lines 145-154) | **Amended:** adds "Relay resolves a new focus: the card and peek change; the View stays (CH-07 A)" |
| `workspace-layers.md` "'This' means what's on screen" (line 206) | **Stands:** the card and peek are on screen; a conflict with the View asks |
| `workspace-layers.md` "If approved: the build order" (lines 350-356) | **Amended:** F1 takes step 3's first half (the View's subject) and step 4's first record (the focus packet); step 5 unchanged |
| `workspace-layers.md` "Relay never speaks first" (line 235) | **Stands** |
| `docs/proposals/relay.md` "The proposed first slice", items 2 and 3 (lines 126-134) | **Applied** to record references: read-only `IntakeAction` kinds, bounded slots (with coverage scoring), the menu; Ask's other routing classes unchanged |
| `record.yaml` REQ-016, CH-05 | **Stand;** CH-07 asks only whether to widen CH-05 |
| `brief.md` "Where it stands" | **Pointer added** |
| `docs/design/arcadia-conversational-workspace.md` "Navigation establishes conversational scope" (lines 59-65) | **Applied:** cross-Project references ask before affecting work |
| `docs/design/downlink.md` "Never automatic" (line 98) | **Stands;** applied by analogy in Choice 1C |
| `decision-interface.md` | **Unaffected** |

## Where I am least sure

1. **Latency of resolution through `arcadia ask`.** Each message already spawns the CLI; adding document discovery across
   every Project may be slow. The probe measures it before anything is built.
2. **Whether coverage scoring generalizes.** It passes the walkthrough by computation, but "the relay fix" yields 27 ties:
   real phrases may often be too short to resolve, and the held-out set is the only honest measure.
3. **Ask-once referents and auto-confirm in practice.** They trade taps for safety; the undo and question rates in supervised
   use will show whether the balance is calm.

**Cannot be checked from here:** host latency under load (the probe measures it) and the operator's real phrasing (the
held-out set is the proxy).
