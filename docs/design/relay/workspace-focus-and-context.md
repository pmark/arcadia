# Relay and the Workspace: focus and context

**Status: proposed, not approved.** Written by Claudia Atlas (Iris, the design Behavior), 2026-12-01, for intake Issue
#3293; revised after Gauntlet rounds 1 to 3. It grants no authority, builds nothing and moves no Plan, queue or pointer.
It amends the approved [layer design](workspace-layers.md) (S029) and applies the approved Relay first slice
([proposal](../../proposals/relay.md), S022) without reopening an answered choice; where it would change one, it asks
([Operator choices due](#operator-choices-due)). Recorded in [the record](record.yaml) as S038: concepts C-083 to C-096,
proposed REQ-021 and REQ-022, choices CH-07 and CH-08.

**Sources:** [S036](sources/S036-relay-workspace-context-concept.md) (the operator's concept, verbatim);
[S037](reviews/mira-focus-and-context-evidence.md) (Mira's evidence); code at main `67edfb8cc`. **Depth:** large module.
**Guide:** none reviewed for interaction design: disclosed exploratory advice. **Confidence:** moderate: mechanism traced
through code, walkthrough scores computed where marked, nothing used yet.

**Reading notes.** Plain language first, then mechanism. Behaviour claims cite `path:line` or a heading; record entries
are cited by ID. "Mine" marks my opinion, "taste" marks look and feel.

## In one page

**Asked for (S036):** talk to Relay naturally; it works out which work you mean and shows it; you correct it without
breaking the thread; the right controls are within reach; a pending instruction keeps its target. One vertical slice,
supervised use first.

**Exists:** the Relay overlay, the Workspace View with routes and Next Move, a draft pinned to its target, Ask receipts.
**Missing:** any notion of "what we're talking about" beyond the URL; the only reference resolver matches Project names
(S037 §A, §D).

**The design in five sentences:**

1. Relay keeps a **focus**: one existing record with a reason and a state, recorded on the server with the conversation.
2. **Ask goes first**, as approved: reference forms are read-only routes inside Ask; one record covering every word of the
   reference is confirmed **with Undo**; several get the approved **"Did you mean" menu**; anything less falls through to
   Ask unchanged.
3. A **focus card** answers in one sentence from the record's facts, says why, and opens a read-only **peek** that renders
   Plans, Actions, Decisions and Design briefs without leaving Relay.
4. **The View moves when you tap** (your 1A).
5. **An instruction with an unclear or cross-Project reference is held, visibly, with its original target** until you
   choose, retarget or discard it.

**First slice:** "Focus card" ([J](#j-the-first-vertical-slice)). **Five choices are due**, two of them on how F1 fits
your approved order and Ask's contract.

## A. Vision and principles

**The vision (mine, from S022, S023, S036).** You talk; the work you mean appears beside your words with its status, a
one-line answer and why. One tap or a few words correct it; one tap takes you there. Nothing else moves: the sky carries
status, the card carries understanding, the screen moves only when you move it.

**Honestly deliverable now:** deterministic resolution over record names, kinds and recent foci, and a question or a
plain fall-through wherever it isn't sure. Ask has no model in front of it (`docs/proposals/relay.md:41-56`).

| Principle | Means | Cheap observable test |
|---|---|---|
| **P1 Visible understanding** | The card names the record, kind, Project and why | Label and "Why" line at every walkthrough step |
| **P2 Correction by sentence, any time** | "No, the relay plan" corrects the latest focus, menu or not | Step 2 of section I |
| **P3 You move the View** | Status changes, questions and "take me to" (until build step 5) never move it | URL unchanged at steps 1, 2, 3, 7 and 8 |
| **P4 Never guesses silently** | Ties and stale tabs ask; partial matches fall through | Golden near-misses; steps 4 and 10 |
| **P5 Understanding grants nothing** | A reference message changes only the conversation record; no target changes without a tap | Integration test row counts per Choice 5; held target in step 5 |
| **P6 Continuity** | Focus and held instructions are server-side | Steps 9 and 10 |
| **P7 Perceivable and operable** | Keyboard, screen reader, no colour or motion dependence | Tab order; a persistent polite live region announces each completed reply once (not "Reading…"); no refocus on touch; worded states; reduced motion |
| **P8 Fast enough (provisional, mine)** | A tap is acknowledged at once; resolution feels conversational | Shell within 100 ms; resolution p50 ≤ 1 s and p95 ≤ 2.5 s on the operator's host, set as targets, not measurements; the probe judges row 1 against row 4 of its table by them |

**Provisional bars (taste):** the collapsed card fits 390 × 844 above the field, keyboard up or down; buttons ≥ 44 px.

## B. The focus model

| Value | Answers | Lives | Changed by |
|---|---|---|---|
| **View scope** | What's on screen? | The URL, `WorkspaceScope` (`apps/dashboard/lib/workspace-scope.ts:2-9`) | You navigating |
| **Focus** (new) | What are we talking about? | A focus packet on the message's Ask capture envelope (Choice 5) | Resolution, your taps and corrections, your navigation |
| **Ask target** | Where a message goes | The draft target pinned at first keystroke (`components/workspace/workspace-ask.tsx:251-253`); a direction's verified target (`src/ask/directions.ts:53-91`) | Only you |

A focus never becomes a target, so a wrong focus cannot misroute work; that is why one full match may confirm itself.

```text
FocusRef = { kind: "project", project } | { kind: "plan", project, plan } | { kind: "action", project, plan, action }
         | { kind: "decision", project, decision /* document slug; the number is shown, never used alone */ }
         | { kind: "design", locator /* "<project>:docs/design/<slug>/" */ }
Focus    = { ref?, label, state: "proposed" | "confirmed" | "unresolved",
             reason: { code: "named" | "pointing" | "on-screen" | "chosen" | "corrected" | "returned" | "cue", detail },
             candidates?: FocusRef[] /* ≤ 3 */, menu?: { id, fingerprint }, held?: { askId, target }, words, askId, at }
```

**Existing identifiers only.** Project slug, Plan slug and Action id are the Workspace's own (`workspace-scope.ts:2-18`).
A Decision is named by slug because two documents carry `id: "0191"`; the To-do page accepts the slug as an alias
(`apps/dashboard/lib/approvals.ts:134-137,226`). A Design is named by its locator (`docs/design/relay/brief.md:3`). Status
and evidence are read when the card draws ("The history doesn't get rewritten", `workspace-layers.md:258`).

**Lifecycle:**
- **Confirmed** by one full match (with **Undo focus**), a menu choice, a correction, a cue tap, a return, or the screen
  (below).
- **Unresolved** while a menu is open. A menu closes on a choice, a correction or a later reference message (then marked
  superseded). **A held instruction never closes that way:** it stays visible as "Waiting: <instruction> → <target>
  [Choose] [Retarget] [Discard]" until you act; Discard returns its text to the composer.
- **Proposed** only for weak evidence (a future companion suggestion); it confirms on Keep.
- **Undo focus** reverts only the focus, never a held or sent instruction; it names the event it reverses and is refused
  if a newer focus exists.
- **Undone and superseded foci are excluded** from "go back" and pointing-word ranking.
- **Revert bar (mine):** each week, Undo focus plus sentence corrections divided by auto-confirmations, once there are at
  least 20 auto-confirmations; above 20%, auto-confirmation becomes a Keep tap. Rowan reports the rate in the weekly
  summary and the operator decides whether to keep it.

**Referents.** A pointing word ("this", "it", "that", "here") means the latest of: the focus, or what this tab navigated
to since. Navigating is your most recent act, so after you move the View, "this" means what's on screen and the focus
follows it (reason `on-screen`), as S036 asks ("Navigating in Workspace should give Relay context it can use") and REQ-016
says. While a peek is open, the peeked record is the focus. Each Ask carries the tab's last known focus; **if the
server's focus is newer (another device), Relay refreshes the card and asks once before resolving a pointing word.**

**Restore.** `GET /api/ask/focus` reads, through `withReadOnlyDatabase` (`src/db/connection.ts:62`), the newest 50 envelopes
of the `dashboard.ask` ingress by insertion order (the table has no `captured_at` index, `src/db/schema.ts:420-427`), and
returns the current focus, an open menu if it is the latest focus act, every held instruction, and the last five confirmed
foci. Tabs restore on load and on becoming visible. The unsent draft stays in browser storage as today
(`workspace-ask.tsx:83-93`).

## C. Resolution: Ask goes first

The approved rules: "Ask goes first and may ask you to clarify" (`relay.md:60`), read-only `IntakeAction` kinds for Plan
and Action details with "no second router" (`relay.md:126-129`). Resolution is built inside Ask; this design does not
amend those rules.

1. **Every Relay message goes to `/api/ask`** (`apps/dashboard/lib/arcadia-cli.ts:1116-1150`), with the tab's View subject
   and last known focus (the second half of build step 3, `workspace-layers.md:350-351`).
2. **Reference forms run first** in `resolveIntake` (`src/intake/index.ts:329`), as read-only kinds beside `show_project`
   (`index.ts:96-99`), for the `dashboard.ask` ingress only:
   - **Shift:** "go back to X", "switch to X", "let's look at X", "open X", "show me X", "what about X".
   - **Record question:** "what's blocking X", "what's the status of X", "what's its status", "what's it waiting on", "is
     it blocked", "where is X", "what's blocking this".
   - **Relation:** "is X related (to it)?": the focus stays; X is shown as a mention; the reply says Relay can't judge
     relatedness yet.
   - **Correction, any time:** "no, X", "the X one", "the one about X", "I meant X": applies to the latest focus act,
     confirmed or menu (P2).
   - **Bare reference:** a determiner plus a kind word ("that design", "the checkout fix"), or "Decision NNNN".
   - **Reference in an instruction:** the same bare-reference shapes, or a pointing word, inside a message Ask would route.
   - **Go:** "take me to X" answers with the Show-in-Workspace cue and moves nothing until build step 5 passes its own
     gate (`workspace-layers.md:354-355`).
3. **Slot scoring.** Today's `scoreReference` divides overlap by the candidate's length (`index.ts:1406-1438`), so long
   slugs never reach 0.55 and a 4-letter name inside the text scores 0.96 (section I). The reference routes score
   **coverage of the slot's content tokens**: stop words and kind words dropped ("fix" and "bug" rank Actions first
   without filtering); tokens match when equal or when they share a prefix of at least five letters and neither runs more
   than two letters past it; a numeric token equal to a Decision's number outranks a mention of it; a kind word filters
   candidates.
4. **Projects (after M3-3).** Project names and aliases are candidates. A bounded "in <Project>" or "<Project>'s" phrase
   resolves the Project when every token of its name is covered, and restricts the rest of the slot to that Project. A
   record question whose remaining words are only Project-level nouns ("delivery", "work", "progress", "things") focuses
   the Project itself.
5. **Outcome.** Exactly one record with full coverage → confirmed with Undo focus. Two or more full matches → the menu
   (top three by kind hint, nearness to the focus's Plan then Project, liveness, then slug). **Partial coverage or none →
   fall through** to Ask's existing ladder unchanged; for a correction or a pointing word, "I couldn't tell which record you
   mean". **Pointing word plus kind word** ("that design") → the most recent confirmed focus of that kind.
6. **Candidates** come from each Project's documents via `discoverDocs`, as directions do (`src/ask/directions.ts:76`),
   Design records, Projects, and recent foci. Go's state is not a ranking input in F1: it is read by a spawned
   `arcadia go-context` (`arcadia-cli.ts:558-559`), about 1.5 s by the dashboard's note (`apps/dashboard/lib/repo-docs.ts:11-13`);
   the card loads it afterwards.

**The menu** is the approved one (`relay.md:130-134`; C-057): up to three options plus "Something else", a menu id and
fingerprint so a stale or double tap does nothing. Peeking an option keeps the menu open.

**Held instructions (after M3-4 and H3-3).** An instruction with an ambiguous reference, or whose reference or pointing word
lands in another Project than its target, is **held: no `create_work`, no `--run-safe` run, nothing routed**. Today the
dashboard sends every Ask with `--run-safe` (`arcadia-cli.ts:1141-1147`), and `parseCreateWork` would turn "add a note to
the relay launch decision" into work in the target Project (`src/intake/index.ts:976-1009`). Once the reference is clear,
the hold shows "[Send to <target>] [Send to <referent's Project> instead] [Discard]". Only Send releases it, as an ordinary
Ask with today's behaviour and the chosen record recorded on the envelope; carrying that record into the work item waits for
the next gap. Whether a held message is an ordinary Ask is Choice 5.

**Writes.** The focus is recorded after resolution, so it cannot ride in the envelope at capture time
(`src/ask/captureEnvelope.ts:139-160`); like a direction, it is an update to that envelope (`src/ask/directions.ts:93-94`).
Whether the message also gets an `ask_requests` row is **Choice 5**. Either way: no review item, To-do, Plan, Action or
Decision, which removes Mira's C3 and Issue #2344 for reference messages.

## D. Visible and correctable

```text
<Project B>'s current Action is waiting: <first blocker>.        ← reply, composed by code from facts
Project · <Project B> · Active        Why: you named <Project B>. · Read 10:52 PM
[Open the blocked Action]  [Show in Workspace]  [Undo focus]  [Choose another]   ▸ More (peek)
Sends to: Arcadia
```

- **Reply** (no model): Action "<title> in <Project> is <status>: <first blocker or next step>"; Project "<Project>'s
  current Action is <Go state>: <…>"; Decision "<number> (<question>) is <status>[, answered <answer>]"; Design "<n> open
  choices, <m> open blocking findings".
- **Cues.** A Project focus shows Go's current Action as "Open the blocked Action", to `workspaceHref` of Go's move (the
  precedent in `components/workspace/workspace-next-move.tsx:79-86`). "Show in Workspace" opens the focus itself. A cue tap
  navigates, makes its target the focus (reason `cue`), and puts Relay down to Resting so the View is visible.
- **Peek (after H3-4).** "More" renders the record read-only inside Relay: route components for Plans and Actions
  (`components/workspace/routes/route-views.tsx:82,102`); Decision documents and Design briefs through the existing
  `MarkdownBody` (`apps/dashboard/components/markdown-body.tsx:4-7`, raw HTML skipped), as the Decision page already does
  (`components/decision-answer.tsx:297`), with links rendered as plain text so nothing navigates. Text is fetched from the
  project file route by Project id (`app/api/projects/[id]/file/[...path]/route.ts:35`); Relay never navigates to that
  route, which serves `text/plain` (`route.ts:66-68`).
- **Scope line:** "Sends to: <target>" always; "About: <focus>" only when it differs.
- **Thread:** reference messages are Ask exchanges in today's history; a cross-device thread waits for the server thread.

## E. Reconciling with answered choices

| Concept (S036) | Answered rule | This design's reading | Lost |
|---|---|---|---|
| "Workspace follows the conversation" | CH-05 = C-063, C-065 rejected (S029); REQ-016 | Card and peek follow at once; the View on a tap | The page behind doesn't move after a question |
| Resolve references "using the conversation and current Arcadia records" | Ask first, no second router (`relay.md:60,129`) | Reference forms inside Ask; partial matches fall through | — |
| Build "one vertical slice" now | "approve the first slice as ordered" (S022; `relay.md:224-227,235`), item 1 typed answers first; the order is yours to swap (`workspace-layers.md:343-344`) | **Choice 4** | — |
| A blocker in another Project | Scoped Ask never retargeted (`arcadia-cli.ts:1121`); "ask a concise clarification before affecting work" (`docs/design/arcadia-conversational-workspace.md:65`) | A question is a read; an instruction pointing elsewhere is held with an explicit retarget | One tap |
| "Workspace should show the … Design" | Designs have no address (`workspace-scope.ts:3-9`; `workspace-view.tsx:55`) | **Choice 2** | — |
| A Decision's "choices and consequences" | Answers in Relay need a Decision (`relay.md:118,231`) | Peek renders the Decision; an open one links to its To-do page to answer | Answering in place (open question) |

**Choice 1C and Downlink:** Downlink's "never automatic" list includes switching views (`docs/design/downlink.md:98`),
applied by analogy; the decisive reason is the operator's rejection of C-065.

### Operator choices due

**Choice 1 (CH-07). How far should the Workspace follow the conversation?**
- **A. Card and read-only peek follow at once; the View moves on your tap (recommended).** You see the record without
  leaving the conversation; the page moves only when you move it; words move it only after build step 5's gate.
- **B. Also move the View by itself on a clear change of subject.** Fewer taps; widens 1A; a wrong match moves your screen;
  needs its own held-out set at 94%.
- **C. Move the View whenever the focus changes.** Most fluid; reopens C-065, which you rejected with 1A.

**Choice 2 (CH-08). Designs in the first slice.**
- **A. A Design can be the focus; its brief renders, formatted, in Relay's peek (recommended).** The walkthrough runs end
  to end now; you read the design inside Relay rather than on a Workspace page with its own address.
- **B. Also add a read-only Design view at a new address.** A proper page and Back; larger slice; more under the freeze.
- **C. Start the walkthrough on a Plan.** Smallest; changes your walkthrough; Design untested.

**Choice 3. The engine freeze.**
- **B. Run the docs-only probe now; the engine PRs wait open for your admission with its result, or the next phase
  (recommended).** Nothing in the engine merges without you; waiting PRs need refreshes and re-review.
- **A. Admit them now.** As for #2996 (`docs/strategy/current.md:229`): an admission section, a `phase-cause` Issue cited
  by each PR, exact-head review, green checks, an Off window and your merge; it changes Ask (`src/intake`,
  `src/commands/ask.ts`) and the dashboard, no schema. On 2026-11-30 you authorized only #2013 among Relay UI gaps
  (`current.md:224,230`); this is a separate admission.
- **C. Probe only.** No new code risk; nothing usable until the next phase.

**Choice 4. F1 and your approved order** (you approved the first slice "as ordered", typed answers first).
- **C. Fold item 1 into F1 (recommended):** F1a starts with the typed-answer contract for status and the new reference
  routes, so the card's reply is a typed answer and "Status shown." (#2343) is fixed. Your order holds; F1 grows by one PR.
- **A. Keep the order as approved:** typed answers ship first as their own slice, then F1. Least rework; the focus card
  arrives one slice later.
- **B. Reorder: F1 first, typed answers next.** The focus card sooner; its reply format is built twice.

**Choice 5. What a reference message is to Ask** (the "Ask goes first" rule, `relay.md:60,129`, stands either way).
- **A. The directions pattern (recommended):** a reference message captures its envelope and records the focus by updating
  it, as directions do (`directions.ts:93-94`), with no `ask_requests` row; a held instruction is captured but not
  processed until Send, then processed as an ordinary Ask. P5 holds as "one envelope, no other row"; F1a stays smaller;
  the Ask report must count "captured, held" separately from vanished.
- **B. An ordinary Ask with a read route:** each reference message also writes an `ask_requests` row; P5 and REQ-022 are
  amended to say so. It appears in Ask reports and replay like any Ask, but a held instruction needs a new "awaiting
  choice" request state and a resume path, which makes F1a larger.

**Not asked now:** Decision answers in Relay (open, `relay.md:231`). **Decided by me, yours to overrule:** auto-confirm
with Undo focus and the revert bar; the peek via `MarkdownBody`; "most recent act" referents; reference forms for the
dashboard ingress only; partial matches fall through; no model; Go not a ranking input in F1.

## F. Controls follow the context

| Focus | In the card | One tap away | Where it lives |
|---|---|---|---|
| Project | Name, status, Go's next-move line, Go's current Action | Open the blocked Action; Show in Workspace | `WorkspaceNextMove` (`workspace-next-move.tsx:97-124`) |
| Plan | Title, status, current Action; peek shows the route | The route view | `PlanRouteView` (`workspace-view.tsx:112`) |
| Action | Title, status, owner, Go state, first blocker, next step | Next Move, Action Sessions, the protected Continue | `workspace-next-move.tsx:104-120`; `/api/projects/[id]/go-continue` |
| Decision, open | Number, question, status; peek renders it | Open to answer, the fingerprinted press | `todoHrefOf("decision", project, slug)` (`approvals.ts:153`), alias-matched; `/api/decision-card` (`route.ts:21-32`) |
| Decision, answered | Number, question, answer; peek renders it | — | Document read |
| Design | Open choices, blocking findings, frame status, riskiest assumption; peek renders the brief | — | Document read; a new `src/design/summary.ts` (`checkDesignFile`, `src/design/record.ts:164`, only validates) |

- **Owner:** Go's move carries `responsibility` and `authorization` (`apps/dashboard/lib/workspace-go.ts:23,38,57`); other
  Actions read it from the Plan document (`src/docs/types.ts:110`), since `PlanProgressAction` has none
  (`apps/dashboard/lib/plans-types.ts:29-35`).
- **Link classes:** View cues by `workspaceHref`; To-do by `todoHrefOf`; control pages from the fixed table
  (`workspace-layers.md:252-255`); document reads keyed by Project id, rendered in the peek only. None comes from text.
- **Targets stay fixed:** the draft's from first keystroke; a held instruction's until you Send, Retarget or Discard; an
  open Continue or Decision press by its own resolution id or fingerprint (`workspace-next-move.tsx:118`).

## G. Authority and safety

- Nothing here grants authority; scope is "a hint, never authority" (`workspace-layers.md:210`).
- No answer supplies a URL or target; `move: go` stays code-only behind build step 5 (`workspace-layers.md:252-254`).
- Continue keeps its protected launch checks (`workspace-next-move.tsx:120`).
- A reference message changes only the conversation record (Choice 5); a held instruction routes nothing until Send.
- Hostile text can steer the focus, never a target, control or View.
- Freeze: Choices 3 and 4. Supervised use first, off the production worker's path (`workspace-layers.md:342`). Reference
  forms stay off Discord until #2345 is fixed.

## H. Web first, native later

| The web design must not… | Because a native client needs… | Property that keeps it open |
|---|---|---|
| keep focus in React state, storage or the URL | the same focus on every device | Focus and held instructions in Ask's server records |
| put resolution in `apps/dashboard` | one resolver for Workspace, Discord, CLI, native | Reference kinds in `src/intake` |
| make a CLI spawn the only way to resolve | instant answers to a hotkey (P8) | The resolver is a pure function in `src/`; F1 reaches it through today's `arcadia ask` spawn |
| render understanding as markup or prose only | native views, voice, screen readers | The card is data (C-069's closed vocabulary); plain text reads complete (`workspace-layers.md:240`) |
| require hover or navigation to correct | voice, watch, notification actions | Corrections are a sentence or a menu tap |
| let a client decide what's current | offline and reconnect | Envelopes are idempotent by request id; the newest server focus wins; stale tabs ask |

A native client would add system-wide presence and a hotkey, notifications carrying a `FocusRef`, voice, offline drafts
and spatial rendering ("Across devices", `workspace-layers.md:265-269`). None is built now.

## I. Acceptance walkthrough

**Fixture:** this repository's documents (315 Decisions, 98 Plans, 858 Actions, 1 Design) plus a fixture Design
`fixture:docs/design/launch-checklist/` (so the design steps can fail) and a stub Project B whose Go state is `gated`.
**Computed** rows were scored read-only by `docs/design/relay/probes/focus-0-score.py`; its output is
`probes/focus-0-score-output.txt` beside it. **Specified** rows follow section C's rules but need focus history or the
stub, which the script doesn't model. No step creates work.

| # | You do | Resolution | Basis | Pass if |
|---|---|---|---|---|
| 1 | On `/workspace/projects/arcadia`, send "let's look at the relay design" | Shift; kind `design`; {relay}; 1 full match → confirmed | Computed | Label, reply, Why; URL unchanged |
| 2 | Send "no, the relay plan" | Correction of a confirmed focus; kind `plan`; {relay}; 1 full match (`relay-use-drives-planned-work-that-production-performs`) → confirmed | Computed | Focus is that Plan; no review item; counted toward the revert bar |
| 3 | Send "what's blocking delivery in <Project B>?" | Record question; "in <B>" covers B's name; remaining word "delivery" is Project-level → Project B | Specified (stub) | Card: Project B, then Go's reply and "Open the blocked Action"; URL unchanged |
| 4 | Tap "Open the blocked Action"; send "add a note to the relay launch decision" | Cue confirms the Action. Instruction reference; kind `decision`; {relay, launch}; 3 full matches (0246, 0191 `may-arcadia-s-deterministic-relay-launch…`, 0244) → menu; instruction **held** | Computed (menu) | URL = Action's `workspaceHref`; three options; held "→ <Project B>"; nothing routed |
| 5 | Send "the one about expiry" | Correction over the three; only 0246 covers {expiry} | Computed | Focus 0246; held instruction shows "[Send to <B>] [Send to Arcadia instead] [Discard]"; still nothing routed |
| 6 | Send "what's its status?" | Pointing record question → focus 0246 | Specified | Reply "0246 (…) is approved"; the held instruction is still visible |
| 7 | Navigate by breadcrumb to `/workspace/projects/arcadia`; send "what's blocking this?" | Navigation is the latest act → "this" = Project arcadia | Specified | Focus Arcadia, reason `on-screen` |
| 8 | Send "go back to that design"; open the peek | Pointing plus kind → most recent Design focus (step 1) | Specified | Ref equals step 1's; brief rendered in Relay; URL unchanged |
| 9 | Reload with storage cleared | — | Specified | Focus, the held instruction and its options restored from `GET /api/ask/focus`; nothing resent |
| 10 | Open a second tab; Undo focus in the first; then Undo focus in the stale second | — | Specified | Second Undo refused, "Focus changed on another device"; held instruction unaffected |

**Near-misses that must fall through (computed slot scores; the form gate decides):** "switch to the cheaper model for
reviews" (partial only → falls through), "what needs me" and "production status" (match no reference form), "the review
queue" (determiner without a kind word). The script scores any slot, so it reports a match for "what needs me"; the form
gate is what stops it, and F1a's golden set must prove that.

**The operator's own phrases (held-out set, computed):** "the relay fix": today's scorer picks the Relay design at 0.96;
section C finds 27 full matches → menu. "Decision 0191": today 0246, 0284 and an Action tie at 0.90; section C → menu of the
two 0191s. "the checkout fix": 9 Actions about git checkouts → menu. "the release blocker": partial only → falls through;
"go back to…" searches recent foci first.

**Also checked:** a status change moves only the Scene; a hostile message changes no target or View; keyboard-only steps
1, 4, 5 and 8 with P7; reduced motion; the bars; no model. **Stubbed versus real:** Playwright stubs `/api/**`
(`tests/e2e/workspace-relay.spec.ts:27`); an integration test over a temporary workspace proves the server side.

## J. The first vertical slice

**Name: Slice F1, "focus card".**

**Step 0, premise probe (docs only, first, no live writes).** `docs/design/relay/probes/focus-1.md`: (a) today's
`resolveIntake` on section I's phrases plus "go back to the release blocker", in process, with a **disposable copy** of the
workspace database opened read-only; (b) section C's rules with a focus history; (c) timings, three times each with host
load: one `arcadia ask show <existing id>` spawn against the disposable copy (the transport floor) and in-process
`discoverDocs` per Project repository (read-only file reads). Judged against P8:

| Result | Means | F1 becomes |
|---|---|---|
| Section I resolves as specified, within P8 | Resolution is the gap | As below |
| Corrections or "go back" need earlier free-text turns | Conversation is the gap | F1 also stores each turn's words |
| Real phrases miss because records lack the operator's words | Vocabulary is the gap | Index Plan summaries and aliases first |
| Spawn plus discovery exceeds P8 | Transport is the gap | Candidates limited to the focus's and named Projects; in-process Ask moves up |

**Contents (under Choice 4 C):**
- **F1a (`src/`):** the typed-answer contract for status and reference routes; reference kinds and slot scoring in
  `src/intake/index.ts`; candidates, menu, held instructions and the focus update in `src/commands/ask.ts` and
  `src/ask/captureEnvelope.ts` (per Choice 5); `src/ask/focusRestore.ts`; `src/design/summary.ts`; unit tests;
  `tests/ask-golden.test.ts` passes with only new cases added.
- **F1b (`apps/`):** `/api/ask` accepts the View subject, last known focus and menu or hold actions;
  `GET /api/ask/focus`; the focus card, peek, held-instruction strip and live region; an integration test.
- **F1c (`tests/e2e/`):** section I and P7 at 390 px and desktop.

**Excludes:** "scope used" (next gap); any model; moving the View by words; "Also mentioned" chips; Go as a ranking input;
the Design view (under 2A); answering a Decision in place; Discord.

**Testing:** a held-out phrase set written and frozen first by a non-author from real `Relay improvised:` lessons, scored
for precision and coverage (`relay.md:135-139`); the walkthrough's phrases pass 100%. **The operator** runs steps 1 to 8
once on a phone (`workspace-layers.md:372`), outside any agent's acceptance.

**Gate:** Choices 3 to 5, Agent Asks for the Actions, exact-head review and green checks per PR; under 3B the PRs stack and
are refreshed as each merges. **Size (mine, rough):** three or four PRs of one session each, restated after the probe.

## K. The next gap and what is deferred

**Next gap after F1:** Ask returns the scope it used and carries the chosen record into the work it creates, completing
build step 3 and matching the pending proposal `relay-view-scope-and-cues-20261109`.

| Deferred | Revival trigger |
|---|---|
| Choice 1B | Most changes of subject are followed by a "Show in Workspace" tap, and a held-out set reaches 94% |
| Words moving the View (build step 5) | Its golden and near-miss gate passes |
| "Also mentioned" chips; the Workspace mark | The operator names a record in passing, then retypes it as a focus |
| Go as a ranking input | Held-out blocker phrases miss that Go's state would resolve, at an accepted cost |
| A read-only Design view (2B) | Reading briefs in the peek breaks flow, or a second Project gains a design record |
| Answering a Decision in Relay | `relay.md:231` is answered yes |
| A model companion (C-095) | Held-out coverage stays under the 50 to 80% goal (`relay.md:139`) after vocabulary fixes |
| In-process Ask | The probe's last row |
| The full server thread | The probe's second row, or the next gap lands |
| Discord reference forms | #2345 is fixed |

## L. Supersession map

| Passage | Effect |
|---|---|
| `workspace-layers.md` "Who may move what" table (lines 145-154) | **Amended:** adds "Relay resolves a new focus: the card and peek change; the View stays (CH-07 A)" |
| `workspace-layers.md` "'This' means what's on screen" (line 206) | **Stands:** after you navigate, "this" is the screen |
| `workspace-layers.md` "If approved: the build order", step 3 (lines 350-351) | **Applied in part:** F1 takes step 3's second half (the Ask route accepts the View's subject); its first half, typed answers, is placed by Choice 4 |
| `workspace-layers.md` steps 4 and 5 (lines 352-356) | Step 4's first record is the focus update; step 5 unchanged |
| `docs/proposals/relay.md` "The proposed first slice", items 1 to 3 (lines 123-134) | **Applied** to record references; order per Choice 4; Ask's other routing classes unchanged |
| `record.yaml` REQ-016, CH-05 | **Stand;** CH-07 asks only whether to widen CH-05 |
| `brief.md` "Where it stands" | **Not edited:** it is a pinned guidance source reference (`docs/agent-guidance/source-references.json:19`); the pointers are in `workspace-layers.md`, `docs/proposals/relay.md` and the record |
| `docs/design/arcadia-conversational-workspace.md` "Navigation establishes conversational scope" (lines 59-65) | **Applied:** navigation sets "this"; cross-Project instructions ask first |
| `docs/design/downlink.md` "Never automatic" (line 98) | **Stands;** applied by analogy in Choice 1C |

## Where I am least sure

1. **Latency** of resolution through `arcadia ask` plus discovery across Projects, against P8 (the probe measures it).
2. **Whether full-coverage scoring is too strict or too loose** on real phrases: short references tie widely ("the relay
   fix": 27), and the held-out set is the only honest measure.
3. **The held-instruction lifecycle** under Choice 5 A or B, and whether "most recent act" referents feel natural.

**Cannot be checked from here:** host latency under load and the operator's real phrasing.
