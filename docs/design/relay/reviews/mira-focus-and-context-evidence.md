# Mira: Relay + Workspace context concept, what exists and the smallest gap

Read-only investigation for Rowan g26. Repo `coord-rowan-g26` at main `67edfb8cc`, 2026-12-01. Concept file sha256 `6e4a6d72…4ceb09` (verified). Grants no authority. Labels: FACT (cited), INFERENCE, UNKNOWN.

## (A) What exists (done or merged)

- FACT. **The Relay overlay is merged** (#2101, 2026-11-05; honesty fix #2121, 2026-11-10; last code change `87c30a4db`). `apps/dashboard/components/workspace/relay/relay-layer.tsx:57-213` has three heights (rest/answer/thread), opens as a modal over every Workspace view, uses `/` to focus and Escape to step down, and opens on `?receipt=` links. Mounted once in `apps/dashboard/app/workspace/layout.tsx` (Ask provider → Go provider → RelayLayer).
- FACT. **Relay is a one-shot Ask composer with receipts, not a conversation.** `workspace-ask.tsx`:
  - `Target = {projectId, plan, action, label, context}` (`:12`).
  - The View publishes its subject via `WorkspaceAskTarget` (`:181-193`). The draft target is pinned on first keystroke (`:251-253`).
  - The chip reads "To Project X" or "To your whole portfolio" (`:243`).
  - The draft, its target, the last exchange and 5 history items persist in **localStorage** (`:17, :83-93, :148-171`).
  - Receipts are read through `/api/ask/show` → `arcadia ask show` (`app/api/ask/show/route.ts`).
- FACT. **Ordinary Ask sends only the Project.** `workspace-ask.tsx:137` sends `projectId` only, and the UI says so: "Selecting a Plan or Action doesn't change where an ordinary Ask goes" (`:270`). Plan and Action travel only as an explicit **direction** (`:262`, `/api/ask` → `captureOperatorDirection` → `arcadia ask --direction-target`). The target is verified as exactly one Project, Plan and Action, or the direction is refused (`src/ask/directions.ts:53-91`).
- FACT. **A scoped Ask is never retargeted.** `apps/dashboard/lib/arcadia-cli.ts:1121` has the comment "never let aliases or classifier fallback retarget a scoped Ask". Every send spawns `arcadia ask … --source-ingress dashboard.ask --run-safe` (`:1140-1150`), which is a durable capture (a write).
- FACT. **The scope model** is URL-only: `{project?, plan?, action?}` (`apps/dashboard/lib/workspace-scope.ts:2-17`). The file says "Navigation selects records only. It does not imply Ask routing or execution authority." Any other path shape returns null, which shows "This workspace address is not recognized" (`workspace-view.tsx:55`). **Designs and Decisions have no Workspace address.**
- FACT. **The Workspace View** (`workspace-view.tsx:30-134`) has breadcrumbs, a kind/status line, Plan route and Action record views (#2107 "routes as the context layer"), and a Refresh. It publishes the Ask target at `:130`.
- FACT. **Next Move** (`workspace-next-move.tsx:26-124`) reads Go per Project through `/api/projects/:id/go-context`:
  - states: ready / gated (question and blockers) / not-agent (authorization) / none;
  - "where": it tells you when Go's current Action is elsewhere;
  - a protected Continue (`WorkspaceContinue`, #1851) and Action Sessions (#1893).
- FACT. **Decision controls exist outside Workspace.** `/api/decision-card` (`route.ts:21-32`) pins fingerprints and re-checks them server-side before `decision approve`. It is used by `/todo` and `/actions`.
- FACT. **The only reference resolver matches Project names and aliases** and returns an `ambiguous` flag (`src/intake/index.ts:1341-1405`; scoring `:1407-1440`). Corrections replay only for exact identical text and only re-type or Project-reroute an Ask (`src/ask/corrections.ts:9-25`; the heard line is in `src/ask/heard.ts`).
- FACT. **Supervised use today:**
  - Relay mode, the `arcadia-relay` skill (#2009): a labelled simulation in a coding agent that logs `Relay improvised:` lessons (#2156);
  - the Workspace web app on the dashboard.
  - `src/coordinator/relay.ts` (Decision 0191) is a different thing called "relay": the successor-coordinator launcher.

## (B) Planned, proposed, deferred

- FACT. **No governed Action exists for this concept.** The active Plan is `track-8-standby-test-pins-20261129` (`PROJECT.md:10-12`). Issue #3293 (opened 2026-12-02 UTC) is the signal, and says "Design only: the first slice is not built." Proposal receipt: `agentask_509a31173d1c4cfb83` (pending).
- FACT. **The Relay proposal** is `docs/proposals/relay.md`. The operator answered **1A 2A 3A 4A 5B** on 2026-11-03 (`:220-227`): approve the first slice as ordered. That slice:
  - typed answers;
  - read-only lookup routes;
  - a "Did you mean" menu of up to 3 options plus "Something else";
  - a held-out scorecard at ≥94% precision.

  Still open (`:226`): retiring display pages, and moving Decision answers into Relay. **That approval is in the design record (S022), not in a `docs/decisions` file.** No Decision governs answers in Relay (rg over `docs/decisions` finds none).
- FACT. **The layer design is `docs/design/relay/workspace-layers.md`.** The operator answered **1A, 2A** on 2026-11-04:
  - CH-05 chose C-063: "words may move the view **when asked**; every other view is a cue to tap" (`record.yaml:3299-3311`, `:2952-2960`, fit `missing`).
  - CH-06 chose Workspace only.

  Build order (`:335-351`):
  1. scene (done);
  2. overlay (done);
  3. typed answers, **"the Ask route starts accepting the View's subject and returning the scope it used"**;
  4. server thread;
  5. words that move the View.

  The revised order adds "6. One question at a time, once a Decision allows answers in Relay" (`:71-78`). The revised items C-077 to C-082 stay `leaning` (memory `relay_start_here.md`, unverified beyond the doc).
- FACT. **Pending Agent Asks, all proposals with no Plan** (`arcadia agent-ask pending`, workspace martianrover):
  - `relay-first-slice-plan-20261109` (`agentask_6f12f21d62b26a3210`)
  - `relay-view-scope-and-cues-20261109` (`agentask_4f25dccff9eb3261e5`): "Ask accepts the View's full subject… returns the scope it used… 'take me to the Plan' moves the View (1A)… cues". **This is closest to behaviours 2 and 3.**
  - `relay-server-thread-20261109` (`agentask_d288f9b6a8123e28c9`): "Revive: after typed answers land"
  - `relay-latency-budgets-and-compact-reads-20261109`
  - `relay-design-ready-gate-20261109`: 69 `design check --ready` problems, R1 hold
  - `relay-field-notes-trajectory-20261109`: "one … conversation with visible, immediately responsive scope"
  - `continuous-arcadia-conversation-superagent-proposal-20261102`
  - `plan-scoped-natural-language-ask-2026-10-10`
  - `request-clara-relay-role-single-contact-20261114`

  Out of 664 pending Asks in all.
- FACT. **Draft Plans:**
  - `relay-use-drives-planned-work-that-production-performs` (status draft; 2 open Actions, both signal triage, not UX).
  - `deliver-one-authorized-action-through-a-persistent-go-conversation` (draft). Its Action `implement-project-go-conversation` has these acceptance criteria:
    - "Switching Projects never exposes or submits a message against the previous Project";
    - "Unsupported or ambiguous input displays its interpretation limit and one relevant clarification".
  - `draft-an-inactive-plan-of-four-bounded-actions-that-make-the-arcadia-workspace` (Plan G picker, 4 open Actions).
  - `operator-to-do-list-with-ask-only-input`: `ask-golden-set-and-vanish-report` open.
- FACT. **Open Issues:**
  - #2343 "Status shown." with no status: still true, `src/commands/ask.ts:790`.
  - #2344: plain questions become low-confidence captures that create To-do review items.
  - #2346: the Artifact native modal blocks the Relay overlay.
  - #2347: a route reads "Open" while the Journey says stopped.
  - #2993 / #3038: Plan picker.
  - #1798: Downlink proposal.
- FACT. **Open PRs:**
  - #2996, the read-only Plan picker across every Project, admitted through the freeze 2026-11-30 (answer 1B) and awaiting his merge;
  - #3039 and #2997, still frozen.
- FACT. **Explicitly deferred or not authorized.** The 2026-11-30 backlog answer, "Relay UI gaps: B: Authorize #2013 only (guidance gaps)… **Not authorized: #2346 and #2347**" (`docs/strategy/current.md:224, :229`).

## (C) Conflicts and contradictions

1. **Who sets context: the View or the conversation?** FACT.
   - Concept: "Workspace follows the conversation… When Relay resolves a new focus, Workspace should show the relevant… record."
   - Existing:
     - REQ-016 "The view defines context" (`brief.md:67`);
     - "context loads because you navigate to it" (`arcadia-conversational-workspace.md:60`);
     - CH-05 = C-063: the View moves only on an explicit go-request, and otherwise a cue.
     - C-065, "Relay moves it whenever an answer has a view", was **rejected** because "the screen changes after a plain question, which breaks Downlink's rule" (`workspace-layers.md:375-381`).

   INFERENCE: these reconcile only if "Workspace shows the focus" means a focus card or cue inside Relay, and the View moves on a tap or an explicit request. Otherwise it reopens an answered operator choice.
2. **No retargeting vs. cross-Project resolution.** FACT.
   - Code pins the draft to the View's Project and forbids classifier retargeting of a scoped Ask (`arcadia-cli.ts:1121`; `workspace-ask.tsx:251-253, :269`).
   - The draft Go-conversation Action forbids submitting against the previous Project.
   - The concept wants "ask about a delivery blocker in another Project" from a design view.

   INFERENCE: these are compatible only if a resolved cross-Project focus is a *proposal* that the operator confirms before anything is sent there. That matches the concept's own "pending instruction stays attached to its original target".
3. **Arbitrary text vs. state change.** FACT.
   - REQ-012: "arbitrary text starts a conversation… changes no state by itself."
   - Today every Relay send is a durable capture, and a plain question can create a To-do item (#2344).
   - The concept's natural talk plus "ask one focused question" would multiply review items unless resolution is read-only.
4. **Model placement.** FACT. "Ask must be complete with no model… the local model is a companion" (`proposals/relay.md:41-56`; AGENTS.md "deterministic… then local AI"). The concept makes "automatic context extraction the priority", including subject-change and passing-mention detection. INFERENCE: that recall likely needs a model, so the design must run deterministic first, with the model as companion and never the authority for a target.
5. **Engine freeze vs. "build one vertical slice".** FACT. `apps/` and `src/` are frozen engine paths, and merge only as a named failed-night cause or by admission (`strategy/current.md:13`, `current.json` phase `freeze-and-prove`). Relay UI bugs #2346 and #2347 were **not authorized** 2026-11-30. #3293 says design only.
6. **Decision answers in Relay.** FACT. The concept says "a Decision should surface its choices and consequences" and "reuse existing controls". Answering in Relay or Workspace still needs a Decision (`proposals/relay.md:226`; `workspace-layers.md:112`; memory `feedback_unified_single_ui_flow_state.md`: links only "for this iteration"). INFERENCE: surfacing choices with a link to `/todo` is compatible. Answering in place is not, yet.
7. **"Design" is not a Workspace record kind.** FACT. The walkthrough starts "on a design", but the scope model has no design kind (`workspace-scope.ts`). Designs are identified by locator (`arcadia:docs/design/relay/`, `brief.md:3`), read only by `arcadia design check` (`src/cli.ts:2204`), and live in each Project's repo, not the database. One record exists in this repo.
8. **Name collision.** FACT. "relay" also names the coordinator-successor launcher (`src/coordinator/relay.ts`, Decisions 0191, 0244-0246, open PRs #3239 and #3248). INFERENCE: this is a live test case for behaviour 1 ("the relay fix" is ambiguous).

## (D) Trace table

| # | Behaviour | Status | Evidence |
|---|---|---|---|
| 1 | Resolve references from conversation + records; subject change vs mention; one focused question | **Missing** (Project-name matching only) | FACT. `src/intake/index.ts:1341-1405` matches Project names and aliases only, with an `ambiguous` flag. There is no Plan/Action/Decision/Design title matcher and no conversation memory (single-turn Ask; corrections exact-text, `corrections.ts`). The clarifying path creates a review item (#2344, `ask.ts:1130-1150` per Issue). "Did you mean" is approved but unbuilt (`proposals/relay.md:127-132`). |
| 2 | Visible, correctable focus: record + status + evidence + why; keep / choose / correct; correction carries forward | **Partial** (view side only) | FACT. The View shows kind, status and route evidence for Project/Plan/Action (`workspace-view.tsx:80-119`), and the chip names the target (`workspace-ask.tsx:243`). There is no focus value separate from the URL, no "why this record", no candidate chooser, and no plain-language correction of a target (only a type/Project reroute, `heard.ts`, `corrections.ts:22`). |
| 3 | Navigation gives Relay context, with a visible scope indicator | **Partial** | FACT. `WorkspaceAskTarget` publishes {project, plan, action} (`workspace-view.tsx:130`), but an ordinary Ask sends only `projectId` (`workspace-ask.tsx:137, :270`). No server-reported scope used (`relay-view-scope-and-cues` pending). |
| 4 | Controls follow context: Design / Action / Decision | **Partial** | FACT. **Action: exists.** Next Move gives ready/gated/not-agent, blockers, next and Continue (`workspace-next-move.tsx:97-123`); ActionRecord gives status and dependsOn. **Decision:** fingerprinted cards exist only on `/todo` and `/actions` (`decision-card/route.ts`). **Design:** no surface. |
| 5 | Pending instruction or confirmation keeps its original target until explicitly retargeted | **Exists for navigation; missing for resolution** | FACT. The draft pins its target (`:251-253`); "Your unsent draft keeps its original target. Use this view" (`:269`); a draft typed on an unverified view is orphan-guarded (`:172-176, :229`); direction mode clears when the target changes (`:221-224`); the exchange stores its target; directions are verified (`directions.ts`). No resolver exists to test it against. |
| 6 | Refresh restores the last confirmed focus and shows unresolved context | **Partial** | FACT. The URL restores the View. localStorage restores the draft, target, last exchange and 5 history items, and receipt links re-read without resending (`:148-171`). There is no "confirmed focus" concept, and the store is browser-only (thread on server: Missing, `workspace-layers.md:299`). |
| 7 | Acceptance walkthrough | **Missing** | INFERENCE from rows 1-4 and (C7). Step 1 fails because no design view exists. Step 2 fails because there is no cross-Project resolution and a scoped Ask can't retarget. Step 3 fails because there is no candidate choice. |

## (E) Smallest gap and the cheapest confirming observation

**The gap.** INFERENCE, from the evidence above. There is no **read-only resolve-and-confirm step** between the Relay composer and the View. Concretely:

- a typed **focus** value, `{kind, id, reason, state: proposed | confirmed | unresolved}`, distinct from both the URL scope and the Ask target;
- a deterministic, read-only resolver that ranks Project/Plan/Action records across the portfolio, and Decisions/Designs by their existing identifiers, against the text, the current View and the last confirmed focus;
- one chooser in Relay: keep, pick one of ≤3 candidates, or "something else".

The rest already exists and can be reused:

- the View, routes and Next Move;
- the pinned-draft rule;
- `workspaceHref` for moving the View on a tap (honours CH-05 = 1A);
- `/api/plans` data and the intake scorer;
- receipts;
- localStorage for persistence until the server thread exists.

The first slice can cover Project/Plan/Action, which are addressable today. A Decision focus can cue its existing `/todo` page. **A Design focus is a second, separate gap** (C7): it needs either a read-only design view keyed by its locator or a cue, which is Iris's call.

**Why this one first.** INFERENCE. It fixes 1, 2 and 7 together, makes 5 meaningful, and needs no typed answers. The "answer" to "what's blocking delivery in Project B" can be the View moved, on confirmation, to B's current Action, where Next Move already shows the blocker. It needs no model and writes nothing.

**Cheapest observations.**

1. In a disposable test or REPL with the database opened read-only (#2344's method), call `resolveIntake` (src/intake) on the walkthrough phrases: "the checkout fix", "that design", "go back to the release blocker", "the relay fix".
   - Prediction: `capture_thought`, low confidence, and no Plan/Action reference.
2. `GET /api/plans` on the live dashboard, counting Action titles that would match.
   - This shows whether the material exists.
3. Open `/workspace/designs/x`.
   - Predicted from code: "This workspace address is not recognized."

## (F) Strongest alternative explanation

INFERENCE. **The binding gap is conversation, not resolution.** The approved build order puts typed answers (#2343) and the server thread (`relay-server-thread`) before "words that move the View". Without a stored turn history and context packet, "go back to the release blocker" or "that design" has nothing to refer back to. The browser keeps 5 Ask ids, not turns. On that view, a resolver built first would be throwaway.

How to tell them apart: replay the walkthrough with only (a) the last confirmed focus plus the current View as context, and (b) a list of earlier confirmed foci.

- If "go back to…" and the correction step resolve from that alone, the focus value is enough and the thread can follow.
- If they need earlier free-text turns, typed answers plus the server thread come first.

A second alternative, also an INFERENCE: **governance, not code.**

- Every relevant proposal has sat unsettled since 2026-11-09.
- The engine is frozen.
- Relay UI bugs were explicitly not authorized.

So no slice can merge without an admission or the next phase, whatever the technical gap is.

## (G) Constraints the design must respect

- **Authority** (FACT):
  - scope is "a hint, never authority" (`workspace-layers.md:205`);
  - navigation "does not imply Ask routing or execution authority" (`workspace-scope.ts:1`);
  - a direction needs an explicit, verified target;
  - Continue keeps the protected launch checks;
  - Decision answers in Relay need a Decision;
  - production levers stay on `/todo`, `/review`, `/actions`, `/production`, `/now` and `/mission-control`;
  - Discord gets no production levers until its allowlist stops failing open (#2345).
- **Model placement** (FACT): deterministic Ask first, with the model as companion; `move: go` only from code on an explicit request, never from a model; control targets come from a fixed table, and no answer may supply a URL (`workspace-layers.md:244-252`).
- **Operator choices already made** (FACT): CH-05 = 1A, CH-06 = Workspace only, Relay doesn't speak first, Go controls stay in the View.
- **Freeze** (FACT): `apps/` and `src/` changes need an admission or the next phase. Supervised use comes first, and production stays the priority.
- **Web first, native later.** These things keep later surfaces open (FACT, `workspace-layers.md:266-268`):
  - typed answers;
  - a server-side thread;
  - scope as a value;
  - a closed cue vocabulary.

  Under the stack memo, a native client with no server of its own is the stated trigger to revisit the Next.js plus CLI-subprocess bridge (memory `arcadia_admin_stack_decision.md`). INFERENCE: a web design should therefore not:
  - (a) keep focus only in React state or localStorage;
  - (b) put the resolver in `apps/dashboard` instead of `src/`, which Discord, CLI and native can share;
  - (c) encode focus only as a URL path;
  - (d) depend on a per-message CLI spawn for latency-critical reads (`relay-latency-budgets` pending).
- **Identifiers** (FACT): Project id or slug, Plan slug, Action id (the `workspaceActionId` key strip), Decision id (`docs/decisions/NNNN`, review_items), Design locator `arcadia:<path>`, and Ask request id or receipt. Reuse them. Don't mint new ones.

## (H) Unknowns

- UNKNOWN. Whether the live Workspace build matches main. Not checked, by rule: no services.
- UNKNOWN. Whether the operator has tried the overlay (#2101) or routes (#2107) on a phone since 2026-11-05.
- UNKNOWN. Whether `resolveIntake` really returns nothing for the walkthrough phrases. Predicted, not run.
- UNKNOWN. Which Projects have design records, and whether a design view belongs in Workspace or as a cue.
- UNKNOWN. Whether "Workspace follows the conversation" means moving the View automatically, which would be the rejected C-065. Only the operator can say.
- UNKNOWN. The status of the S022 and S029 answers as governed records. They live in the design record only.
- Access walls: none hit. `gh` needed the sandbox lifted (keychain TLS) for read-only calls. `arcadia agent-ask pending` ran read-only.
