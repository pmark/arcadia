---
arcadia: v1
type: log
slug: arcadia-mission-log
project: arcadia
updated: 2026-12-24
---

# Mission Log: Arcadia

## 2026-09-05 — Flight Deck board plan activated on operator direction

- **Scope:** Pointer change only; no Action implemented.
- **Did:** The operator chose the Flight Deck / Mission Control plan as the
  next `active_plan` directly (not inferred). `PROJECT.md` now points at
  `flight-deck-board-carries-the-whole-portfolio-on-one-surface` with
  `current_action: project-plan-lanes-and-pipeline-columns` — the plan's only
  Action with no unmet dependency. The plan document's `status` moves
  `draft` -> `active`, and `milestone` in `PROJECT.md` updates to match.
  Flipping it to active surfaced a real, separate defect: the plan was
  missing the `recommended_model` field the plan schema requires, which
  fails silently while a plan is `draft` (never dispatched, so never
  validated) but breaks parsing entirely once active — added
  `recommended_model: claude-sonnet-5`, matching every other plan.
- **Result:** `resolveDispatch` now resolves `project-plan-lanes-and-
  pipeline-columns` cleanly with zero blockers;
  `tests/managed-documents-contract.test.ts` passes. `agent-ask-execution-
  queue` keeps its own `current_action: dogfood-agent-managed-queue`
  untouched and un-competing, since `PROJECT.md` declaring its own
  `current_action` is what silences the "competing pointer" check for every
  other plan.
- **Next:** `flight-deck-board#project-plan-lanes-and-pipeline-columns` —
  render every governed object as one swimlane board (Plan lanes, dispatch-
  gate columns). Not started in this session; the operator asked only for
  activation.
- **Blockers:** None.

## 2026-09-05 — Way propagation delivers, and `way-delivery` reaches its milestone

- **Action:** `way-delivery#open-way-sync-pull-requests`
- **Did:** Built `arcadia way propagate`, delivering the two tiers Decision
  0024 defines: `src/projects/wayPropagation.ts` diffs an adopting
  repository's AGENTS.md region and CLAUDE.md wrapper (mechanical) and its
  CONSTITUTION.md and continuation protocol (governing) against Arcadia's
  canonical text, reusing the same pure generators `setup-context` writes
  with. `src/projects/wayPropagate.ts` orchestrates one pull request per
  repository through an injectable command runner — refusing a dirty working
  tree, a repository with no GitHub remote, or one whose
  `.arcadia/arcadia-way/adoption.json` declares `upgrade_policy:
  "explicit-only"` — and merges immediately only when a run touched the
  mechanical tier alone; a governing-tier change, alone or alongside a
  mechanical one, always leaves the pull request open. Wired as `arcadia way
  propagate [project-id] [--dry-run]`.
- **Result:** All five acceptance criteria covered by 12 new tests in
  `tests/way-propagation.test.ts`, including full orchestration against a
  real local Git repository and a local bare "origin" with `gh` faked
  through the injected runner. `tsc --noEmit` clean; full suite 1,212 passed,
  8 skipped, the same pre-existing worktree environment gaps untouched by
  this change. This was the last `open` Action in `way-delivery`, so the
  plan is marked `complete` and its milestone — every adopting project can
  receive Way changes and ask for Way capabilities without anyone writing
  Arcadia twice — is reached. `way-delivery` no longer designates a
  `current_action` (its `checked-in Arcadia control documents` contract test
  requires every active plan to resolve one, so leaving the pointer on a
  complete plan with none is a real defect, not a stylistic gap — CI caught
  it). `PROJECT.md`'s `active_plan` moves to `agent-ask-execution-queue`,
  which was already `status: active` with its own `current_action:
  dogfood-agent-managed-queue` declared — a competing pointer `resolveDispatch`
  already refused to allow alongside an active `way-delivery`. That Action is
  `blocked` behind open Decision 0041 and resolves as the operator question
  it already was, which is the sanctioned outcome here: the choice of the
  *next milestone* (`flight-deck-board-carries-the-whole-portfolio-on-one-
  surface`, still `draft`, is the evident candidate behind Arcadia's own
  recorded milestone) is a materially different decision than this session
  was dispatched to make, so it falls to the operator rather than being
  picked unilaterally to satisfy CI.
- **Next:** Operator answers Decision 0041 (reactivates
  `agent-ask-execution-queue`'s dogfood tail), or explicitly activates
  `flight-deck-board-carries-the-whole-portfolio-on-one-surface` instead.
- **Blockers:** None. Real propagation was implemented and tested against
  local fixtures only; it was not run against any real adopting repository
  in this session (that would push branches and, for a mechanical-only
  change, merge them without further review), pending the operator wanting
  a live run.

## 2026-09-05 — Decisions can carry options with consequences

- **Action:** `way-delivery#carry-decision-options`
- **Did:** Added an ordered `options` list to the Decision document type
  (`src/docs/types.ts`, `src/docs/parse.ts`), each entry a `label`, a
  `consequence`, and at most one `recommended: true`. `arcadia decision new`
  and Agent Ask's `decision` intent (`src/ask/agentAsk.ts`,
  `src/ask/settlement.ts`) both accept the same shape and render it as an
  "## Options" section ahead of "## Context", so an operator can pick a
  choice without reading the rationale first. `arcadia decision approve`
  now requires the `answer` to name one of the declared labels when options
  exist (case-insensitive match, recorded verbatim), and is unchanged for a
  Decision with none. `agent-ask contract` reports the new `options`
  envelope field and its per-option shape.
- **Result:** All five acceptance criteria covered by new tests in
  `tests/decision-command.test.ts`, `tests/agent-ask.test.ts`,
  `tests/agent-ask-settlement.test.ts`, and `tests/agent-ask-contract.test.ts`.
  Full suite: 1195 passed (up from 1186), the same 4 pre-existing failures
  unrelated to this change (missing `discord.js`/dashboard build artifacts
  in this environment). Marked the Action `done` and repointed
  `current_action` (in both `PROJECT.md` and the plan) to
  `stop-dumping-rationale-into-recommendation`, the next `agent`-
  responsibility Action with no unmet dependencies — `open-way-sync-pull-
  requests` sits earlier in the plan but is `requires_review`, not
  agent-dispatchable.
- **Next:** `way-delivery#stop-dumping-rationale-into-recommendation`, now
  the current Action.
- **Blockers:** None.

## 2026-09-05 — Closed out the codex→agent responsibility rename and repaired the stale pointer

- **Action:** `way-delivery#rename-codex-responsibility-to-agent`
- **Did:** Dispatch handed this Action to a fresh agent worktree, but every
  acceptance criterion was already satisfied by earlier work: `feat(domain):
  rename codex responsibility value to agent` (PR #164) and the follow-up
  fix cycle for the regression it caused (PR #165) had already landed
  `WORK_CLASSIFICATIONS`/`WORK_CLASSIFICATION_LABELS` using `agent`, the
  `responsibility: codex` → `agent` legacy-read normalization in
  `src/docs/parse.ts`, every plan document already rewritten to
  `responsibility: agent`, and test coverage for both the new literal value
  and the legacy spelling (`tests/docs-sync.test.ts`). What was missing was
  the record: both settle commits for that earlier work (`rename-codex-
  responsibility-log-2026-09-04`, `log-codex-responsibility-migration-fix-
  2026-09-05`) were Log-only Agent Asks, so this Action's `status` in
  `docs/plans/way-delivery.md` was never flipped to `done`, and `PROJECT.md`
  and the plan's `current_action` both still pointed at it — a stale pointer
  that would have kept re-dispatching finished work.
- **Result:** Verified every acceptance criterion directly (constants, parse.ts
  compatibility path, a repo-wide grep for `responsibility: codex` in
  `docs/plans/`, and the targeted test files), then marked the Action `done`
  and repointed `current_action` (in both `PROJECT.md` and the plan) to
  `carry-decision-options`, the next `agent`-responsibility Action with no
  unmet dependencies. `arcadia advance --json` now resolves cleanly with no
  blockers.
- **Next:** `way-delivery#carry-decision-options`, now the current Action.
- **Blockers:** None. Worth naming so it does not recur: an Agent Ask's
  `log` intent can settle without ever touching the Action it was about,
  so a session finishing real work under one request id should also confirm
  the plan document's own `status` and `current_action` fields moved, not
  just that a Log entry was written.

## 2026-09-02 — Gave Arcadia's own deferrals something that reads them

- **Action:** `way-delivery#evaluate-document-triggers`
- **Did:** Added `arcadia triggers`, a read-only noun reporting every deferral a
  repository declares and what each is doing now: `fired`, `waiting`,
  `unevaluable`, or `untriggered`. Machine-checkable conditions come from
  `.arcadia/triggers.json`, promoting the registry shape Private Practice Now
  proved, with `count` conditions read from repository-local JSON and `observed`
  conditions a person records. Prose deferrals are reported rather than
  evaluated, in every spelling the documents actually use — `**Trigger:**`,
  `*Trigger:`, `revives when`, and the `Reactivate when` tables that turned out
  to be the dominant form.
- **Result:** Arcadia's own repository reports **39 deferrals across 14
  documents** where nothing could previously list one, plus one deferred
  Decision that names no reviving condition at all. Run against Private
  Practice Now it evaluates its registry and reports **2 fired and 8 waiting**,
  with counts checked against real data — five sites, all `review`, zero
  `live`, so `0 of 5 match; 3 needed` is correct. Eleven focused tests cover
  both condition kinds, malformed and future-schema registries, an unsupported
  kind, a count file escaping the repository, all four prose spellings,
  frontmatter restatement, prose *about* triggers, and proof the command writes
  nothing. Full suite passes 1,197 with 6 skipped.
- **Next:** `way-delivery#accept-upstream-proposals`, now the current Action.
- **Blockers:** None. Two findings worth recording: Decision 0028 claimed
  Decisions 0021 through 0027 carried `**Trigger:**` clauses, and they no longer
  do — their deferrals are `Reactivate when` tables instead, which is why a
  reader built to 0028's description alone would have found nothing. And the
  first parser written here silently dropped a mid-line clause, the exact
  failure this Action exists to end; it was caught only by counting the results
  against a manual grep.

## 2026-09-02 — Made the Agent Ask contract reach every adopting project

- **Action:** `way-delivery#propagate-agent-ask-contract`
- **Did:** Added an "Asking Arcadia to change Project state" section to
  `docs/agents-context.md`, the region propagated into every adopting
  AGENTS.md: the command an agent runs from its own repository without knowing
  Arcadia's workspace path, the rule that a proposal is never self-approving, a
  table of all ten intents with what each changes and whether it opens a
  Decision, and three worked examples covering the distinct envelope shapes.
  Added `arcadia agent-ask contract`, a read-only noun that prints the live
  schema from the parser's own constants so an agent can confirm rather than
  trust a possibly stale copy. Exported the constants it derives from.
- **Result:** `project setup-context --all` wrote the section into all five
  adopting repositories, verified by reading each AGENTS.md from disk rather
  than by trusting exit status; Private Practice Now carries all ten intents
  and all three examples where it previously had zero mentions of Agent Ask.
  `arcadia way` reports 5 current, 0 stale. The contract command runs from
  Private Practice Now's checkout with no workspace, Project, or database. A
  focused test asserts its intent list equals AGENT_ASK_INTENTS and its field
  lists equal STRICT_FIELDS and STRICT_ACTION_FIELDS, so prose and parser
  cannot drift. Full suite passes 1,179 with 6 skipped.
- **Next:** Implement `arcadia triggers`, the current Action under the pointer.
- **Blockers:** None for this Action. Two findings recorded but not fixed:
  `.arcadia/repo-context.md` rewrites a `Generated:` timestamp on every run, so
  `setup-context` always dirties the tree and then blocks `agent-ask settle
  --apply`, which refuses on a dirty repository; and the local `arcadia` shim
  prints banner lines before `--json` output, which would break an agent
  piping it.

## 2026-09-01 — Dogfooded Agent Ask and the queue, then activated way-delivery

- **Action:** `agent-ask-execution-queue#dogfood-agent-managed-queue`
- **Did:** Ran the Ask-to-queue path on real work rather than fixtures. A
  natural-language reprioritization request was submitted through
  `agent-ask preview`, correctly refused to guess, and opened Decision 0042;
  the operator's answer ratified it. A strict `plan` envelope targeting the
  active Plan then created two Actions with zero required Decisions and zero
  conflicts, and two applied `advance queue reorder` moves exercised
  preview/apply, optimistic revisions, and undo receipts. Decision 0043 then
  moved the pointer to `way-delivery` at `evaluate-document-triggers`, which
  `arcadia next` and `arcadia docket` both resolve with full authorization.
- **Result:** Queue order does not grant dispatch authority: two Arcadia
  Actions sat at positions 0 and 1 reported as `waiting_for_pointer` while
  Arcadia selected a pointer-authorized Action beneath them and explained the
  skip. Four newly activated Actions with no explicit positions set
  `orderValid` false and the next Action to `None` rather than inferring
  priority from document order; one explicit placement restored revision 11.
  Three real defects surfaced. Natural-language Ask punts to a generic
  interpretation Decision even when the repository names the plan, Action, and
  Decision — now a governed Action. Decision 0042 duplicated Decision 0041's
  question with nothing to catch it — now a governed Action, with 0042 against
  0041 as its named regression fixture. Agent Ask derives Action ids by
  slugifying the whole `desired_result`, producing 70-plus character ids, one
  truncated mid-word at `-alrea`; those ids are the handle for every reorder
  and `depends_on`, so it is filed separately. Focused tests pass 31/31.
- **Next:** Implement `arcadia triggers` under the new pointer.
- **Blockers:** Phone-width browser QA and independent PR QA for
  `dogfood-agent-managed-queue` have not run, so that Action stays open with
  its question unanswered. Writing this entry broke
  `managed-documents-contract` by naming two Actions and omitting `Result`,
  which is itself evidence that the contract is enforced only by the full
  suite and never at authoring time.

## 2026-09-01 — Made Plans writable and reprioritizable through Agent Ask

- **Action:** `agent-ask-execution-queue#enable-coding-agents-to-naturally-create-amend-and-reprioritize-plan-shaped-work`
- **Did:** Extended strict Agent Ask v1 so one `plan` envelope can carry shared
  and per-Action references, create a complete inactive draft Plan, or target a
  named Plan to create and amend Actions. Active-Plan settlement can now move
  every unfinished Plan Action at one approved top/before/after boundary while
  deriving a stable dependency-safe segment. It refuses incomplete Actions,
  dependency cycles, cross-Project targets, stale revisions, unpositioned
  queues, and any attempt to queue a draft. Updated the canonical operator
  guide and CLI help.
- **Result:** Focused tests pass 23/23, the corrected full suite passes 1,170
  with 6 skipped, core and Discord TypeScript builds pass, and the live services were
  restarted from the committed feature branch. Real Plan Ask
  `agent-plan-priority-dogfood-20260901` amended the current Action and moved
  the two unfinished Arcadia Plan Actions as one queue segment at the top.
  Settlement `asksettle_1c38b693b26b492999` recorded the exact Plan and queue
  effects, resulting next Action, and operator-accep

## 2026-09-16 — Completed arcadia/refresh-preservation-heartbeat-off-tick

- **Did:** Completed Action arcadia/refresh-preservation-heartbeat-off-tick from accepted evidence (Candidate 9a8a0261a51e4a654e23d546a6db73a03ba01241).
- **Result:** Every declared acceptance criterion was accepted as met: "The 5s worker loop re-stamps the existing preservation heartbeat projection (schema arcadia-preservation-transport-v1) with an updated at timestamp and unchanged routes while a tick is in progress, so a concurrent arcadia go-broker status reports both transports READY continuously across a multi-minute runManagedProductionIteration."; "A deterministic test covers heartbeat freshness during a simulated long tick, and the existing go-request transport tests still pass.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-refresh-preservation-heartbeat-off-tick-2026-09-16-v2).

## 2026-09-16 — Completed arcadia/stop-writing-base-advances-to-mission-log

- **Did:** Completed Action arcadia/stop-writing-base-advances-to-mission-log from accepted evidence (Candidate 654cf42a09ff822e9e051d8e15380e4b31f69819).
- **Result:** Every declared acceptance criterion was accepted as met: "detectBaseBranchAdvance no longer appends a '— Base branch advanced' section to MISSION_LOG.md and no longer creates a 'chore(arcadia): record base branch advance' commit; the managed_production.base_branch_advanced event row and the production_base_branch_observations dedup row remain the durable record."; "Base advances stay visible without the Mission Log: a read-only surface (arcadia production status or the existing activity report) shows recent base-advance events with their previous and new SHA, and the existing worker log line is preserved."; "The accumulated '— Base branch advanced' sections are removed from MISSION_LOG.md once, and arcadia docs sync ingests the file cleanly afterward with no duplicate-heading validation error."; "Deterministic tests prove one advance writes exactly one events row, zero MISSION_LOG sections, and zero commits; that the visibility surface reports the previous and new SHA; and that docs sync accepts the trimmed log."; "Existing codex and claude behaviour, every other Mission Log writer, and the tick's other observations are unchanged; the full test suite and the core, Discord, and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-stop-writing-base-advances-to-mission-log-2026-09-16).

## 2026-09-17 — Completed arcadia/add-opencode-production-provider

- **Did:** Completed Action arcadia/add-opencode-production-provider from accepted evidence (Candidate c3c386ce7cec17ce851b8edcc3f7b47d087e9078).
- **Result:** Every declared acceptance criterion was accepted as met: "An opencode build coding-agent profile and an opencode-cli provider binding are registered in the workspace config, and provider selection picks them without hardcoding a new opencode name outside the existing provider registry."; "The guarded launch path launches opencode non-interactively in the prepared worktree: SessionAgent/SESSION_PROVIDER, buildSessionLaunch, the prepareAgentWorktree agent union plus its opencode worktree root, buildAgentLaunchCommand, the provider-to-agent map, and LAUNCH_ADAPTER_SUPPORT each handle opencode, reusing the existing Session, lease, packet, and promotion guards unchanged."; "A standing production policy scoped to --provider opencode-cli launches an opencode Session that runs arcadia advance with no per-launch operator click, and a concurrent launch against the same candidate is still refused with the existing lease conflict."; "opencode admission uses only the existing bounded operator capacity attestation (arcadia production capacity attest), labeled attended and never standing proof; no new capacity source, credit purchase, or paid fallback is introduced."; "Existing codex and claude selection, launch, refusal, and reconciliation behavior is unchanged, with deterministic tests covering opencode selection, launch-command construction, worktree root, and refusal cases; the full test suite and the core, Discord, and Dashboard builds pass."; "docs/model-selection.md, START_HERE.md, docs/COMMANDS.md, and the AGENTS.md Codex-only sentence are updated wherever their claims change; the legacy review-approve executor, an opencode planning profile, and go-broker sandbox config stay deferred against a named trigger.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-add-opencode-production-provider-2026-09-17).

## 2026-09-17 — Completed arcadia/resolve-agent-handoff-model-per-provider

- **Did:** Completed Action arcadia/resolve-agent-handoff-model-per-provider from accepted evidence (Candidate 0bd7527292db726d55b2679d45b06eb5fcfd9c0e).
- **Result:** Every declared acceptance criterion was accepted as met: "One tier registry (bundled defaults plus a workspace override) maps light/standard/heavy to a concrete model per coding agent, and no vendor model is hardcoded outside it: codex gpt-5.6-luna, gpt-5.6-terra, gpt-5.6-sol; claude haiku, sonnet, opus; opencode opencode-go/glm-5.3-flash, opencode-go/deepseek-v4.1-flash, opencode-go/gpt-5.6-luna."; "arcadia go --agent <agent> resolves a plan recommended_model that names a known tier to that agent's tier model; a plan that names a concrete model uses it as-is only when it is plausible for the chosen agent, and otherwise resolves that agent's standard-tier model. The protected broker path succeeds with no operator-supplied --model."; "Reasoning effort resolves independently of the tier (--effort, else recommended_reasoning_effort, else the tier's own default), and opencode's --variant mapping from the resolved effort is preserved."; "Deterministic tests cover tier resolution for all three agents, concrete-model pass-through when plausible, the concrete-model fallback that fixes GitHub Issue #282 (claude-sonnet-5 handed to opencode resolving to the opencode standard model), and a legible refusal for an unknown tier or an agent with no mapping; existing codex and claude behavior for plausible concrete models is unchanged."; "docs/model-selection.md documents the three tiers, the per-agent table, and the rule that new plans declare a tier while existing concrete-model plans keep working through the fallback; docs/COMMANDS.md states the resolution order; the Action closes Issue #282 when it merges and introduces no new approval, capacity, or paid-fallback authority."; "pnpm test and the core, Discord, and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-resolve-agent-handoff-model-per-provider-merged-2026-09-17).

## 2026-09-17 — Completed arcadia/fix-agent-go-transport-readiness

- **Did:** Completed Action arcadia/fix-agent-go-transport-readiness from accepted evidence (Candidate 050bfa9ec789c8b7f4b2afd40882eff31dcd51ed).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia go-broker status reports the agent go transport NOT READY unless a worker able to service a go request is registered, so a merely fresh heartbeat from a worker whose tick is stuck in managed production can no longer satisfy it."; "A go request timeout or refusal removes the pending .arcadia-go-request marker, matching the contract #272 set for the preserve path, so an immediate retry succeeds without removing the file by hand."; "Deterministic tests cover readiness false while the worker cannot service a request, marker cleanup on timeout and on refusal, and a successful request still returning its host response; the existing preservation transport and managed-production tick behavior is unchanged."; "arcadia advance queue make-next --apply commits the pointer transition it writes (PROJECT.md and the active plan), on whatever branch it ran from and never pushing, so the governed pointer is durable and the next clean-tree-gated command is not blocked by the pointer move."; "Deterministic tests prove make-next commits exactly the pointer files and leaves no dirty tree, and that a settlement immediately after a pointer move succeeds with no manual commit."; "START_HERE.md and docs/COMMANDS.md state that a fresh heartbeat alone is not sufficient for the go transport, name the recovery for a stranded request marker, and state that a pointer move is committed by the command."; "pnpm test and the core, Discord, and Dashboard builds pass; no new approval, capacity, or paid-fallback authority is introduced.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-agent-go-transport-readiness-2026-09-17).

## 2026-09-17 — Completed arcadia/harden-agent-ask-settlement

- **Did:** Completed Action arcadia/harden-agent-ask-settlement from accepted evidence (Candidate 2b1ab152e4f47c70bfd04ad7a34e2ffa147d372b).
- **Result:** Every declared acceptance criterion was accepted as met: "A derived Decision or Plan slug from an over-long question is always valid kebab-case: slugify truncates at the 80-character cap without leaving a leading or trailing separator, and a unit test proves an over-long desired_result or question yields a slug the Decision writer accepts (fixes Issue #269)."; "agent-ask settle --apply either completes every step (managed-document writes, review-item creation, local commit) or fails cleanly with a clearly reported recoverable state; any post-write side effect (Discord notification, operational sync, database lock) is bounded by a deadline and never gates the local commit (fixes Issue #270)."; "A regression test settles with the notification/sync path stalled and asserts the command returns and the change is committed; the intermittent hang cannot reoccur without a test failure."; "Existing settlement behavior for the successful path, and existing codex and claude behavior, are unchanged; pnpm test and the core, Discord, and Dashboard builds pass."; "The Action closes GitHub Issues #269 and #270 when it merges.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-harden-agent-ask-settlement-2026-09-17).

## 2026-09-17 — Completed arcadia/deliver-session-brief

- **Did:** Completed Action arcadia/deliver-session-brief from accepted evidence (Candidate 0177e565d61063c0488147ba983ae17dda2d770d).
- **Result:** Every declared acceptance criterion was accepted as met: "The managed launch delivers the Action brief to the spawned agent for every configured provider: the Action title and next_action, every acceptance criterion verbatim and in the plan's own order, the candidate worktree path, and the standing constraints (no merge, deploy, publish, push to shared branches, or pointer edits)."; "The brief states the exact completion protocol: run the repository's declared validation, request protected preservation through the existing fixed launcher, and settle a `complete` Agent Ask with candidate_revision equal to the worktree HEAD and one `met` evidence entry per criterion, verbatim and in order."; "The brief is derived from the authoritative plan document for the Session's recorded plan_slug and action_id rather than a hardcoded or stale copy; a missing Action or missing acceptance criteria fails closed with a named error before launch."; "Deterministic tests cover the rendered brief for an Action carrying criteria and the fail-closed case for a missing Action, and existing provider argument construction (model, effort/variant, worktree cwd, agent Git identity) is unchanged."; "pnpm test and the core, Discord and Dashboard builds pass; no new approval, capacity or paid-fallback authority is introduced."; "The Blocker recorded at docs/reports/planning-agent-route-review-2.md:427-437 is resolved and the PR closes GitHub Issue #292 when it merges.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-deliver-session-brief-2026-09-17).

## 2026-09-18 — Completed arcadia/let-agent-preserve-its-candidate

- **Did:** Completed Action arcadia/let-agent-preserve-its-candidate from accepted evidence (Candidate 88a1dfe2881cc27ddd8e210f62f85e707bb1e1ae).
- **Result:** Every declared acceptance criterion was accepted as met: "Reuse the existing protected host controller, registered prepared worktree, Session lease and candidate-preservation machinery. Permit the minimal protected request transport needed for the intended sandbox to reach the existing host-side preservation operation; this is not a second controller or a general host command-execution service. Do not introduce another pointer writer, allow raw Git mutation, make shared Git metadata writable to the agent, or weaken the sandbox."; "Validate only the declared objective checks required for preservation, sourced from the existing host-managed Project metadata validation_commands and frozen into the immutable authorized Action packet. Verify their definitions against that packet and its authorizing receipt; the request cannot select or replace checks. Use a host-owned validation runner as the trusted result producer: it runs those checks with candidate code sandboxed, observes their actual process outcomes and captures evidence in host-protected storage. An agent-writable evidence file, caller-supplied passed=true, or agent completion assertion is not trusted evidence. Passing a check proves only that check passed; do not build a general acceptance evaluator or require subjective acceptance criteria to become executable."; "Bind results to the exact candidate snapshot actually tested, repository/worktree/branch/base, Project and Action, immutable packet hash, check definitions and applicable authority including policy revision/epoch. Require that the validated candidate snapshot and the committed tree are identical. Cover mutation during validation as well as mutation between validation and preservation; hashing only the content found after testing is insufficient. Use the smallest sound existing snapshot or content-binding mechanism without requiring a new snapshot framework. Refuse absent, failed, skipped, stale or caller-fabricated evidence and changed bindings, preserve candidate files on refusal, and prove that altered content cannot inherit a passing receipt."; "Make the protected preservation request agent-callable for Codex and Claude through the existing launcher setup, Codex rule and Claude allowlist. From the intended Codex sandbox, prove the actual request reaches the protected host and creates one candidate commit on a disposable objective-criteria fixture, with no direct shared-Git write by the agent or ad hoc approval escalation; allowlist presence and unsandboxed direct invocation alone are insufficient proof."; "Update the arcadia-go skill to request protected preservation after required validation, while continuing to forbid direct mutable advance and git commit. Make go-broker status report named preservation readiness and fail closed when the launcher or required protected request path is unavailable."; "Preservation records a recoverable candidate and trusted validation only; it does not accept the Action, integrate or merge it, mark it done, or advance its pointer. Subjective acceptance and required independent review remain separate gates. Remote preservation requires its existing explicit authority; unauthorized or unreachable remote preservation remains honestly LOCAL ONLY with an exact recovery action."; "Reuse the existing request-id and recovery receipts; prove retries and a lost response yield one preserved commit without cross-worktree mutation or duplicate preservation."; "Preserve passing targeted tests and a reproducible protected-boundary fixture Artifact recording exact host/runtime revision, profile, writable roots, authoritative check definitions, trusted producer, check results, tested snapshot and committed-tree identities, Action, packet, authority, request/receipt, commit and every denial, approval or operator intervention. Include fixtures for content mutation during validation and between validation and preservation, showing altered content cannot inherit passing evidence. Include exact runnable operator QA steps and the end-user procedure in the PR; distinguish fixture proof from live production acceptance.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-let-agent-preserve-its-candidate-2026-09-17).

## 2026-09-18 — Completed arcadia/fix-tick-database-open-error-boundary

- **Did:** Completed Action arcadia/fix-tick-database-open-error-boundary from accepted evidence (Candidate b0c6e6ae48d41d5fdc1728b1a8df3237123baee3).
- **Result:** Every declared acceptance criterion was accepted as met: "openDatabase in tick() (src/commands/worker.ts:118) runs inside the same error boundary as runWorkerIteration, so a throw is logged as Worker tick error: and setTimeout(tick, POLL_INTERVAL_MS) still reschedules."; "No uncaught synchronous throw in the tick path can end the loop without a log line: either the moved try covers it or a process-level uncaughtException handler logs and reschedules."; "A deterministic test forces openDatabase to throw SQLITE_BUSY and asserts the process does not exit, the failure is logged, and a subsequent tick still runs."; "Existing worker tests pass unchanged, and the happy path issues no additional log output.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-tick-database-open-error-boundary-2026-09-18).

## 2026-09-18 — Completed arcadia/stop-keepalive-worker-crash-loop

- **Did:** Completed Action arcadia/stop-keepalive-worker-crash-loop from accepted evidence (Candidate e35885c86d453ec9eece59dbe039458dca99e2f7).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia worker install no longer produces an agent that crash-loops on the benign already-running path: worker start exits 0 there, or the generated plist uses KeepAlive with SuccessfulExit false, and a test asserts the generated plist shape."; "After a fresh install with a second worker already running for the same workspace, .arcadia/worker.log gains no repeated already-running lines over a sustained interval."; "The launch-agent audit (src/runtime/launchAgents.ts) reports when two installed agents resolve to the same workspace, and its remedy names the correct command rather than a reinstalling one."; "Deterministic tests cover the already-running exit path and the duplicate-workspace audit; existing runtime-pinning tests pass.".
- **Next:** Advanced to the next eligible Action in document order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-stop-keepalive-worker-crash-loop-2026-09-18).

## 2026-09-18 — Agent Ask github-production-scheduling-mvp-2026-09-17

- **Did:** Record that the GitHub Projects production scheduling MVP was built from the operator brief: per-Project tiered queues (interrupt > blocker > corrective > planned) over the existing portfolio queue, a scheduling pass in the production tick that moves the governed pointer to the canonical next Action, GitHub Projects projection with operator card reordering read back and normalized, coding-Run discovery of blockers/correctives/follow-ups with circuit breakers, a failed-Run budget per Milestone, and a scheduling Log. See docs/production-scheduling.md.
- **Result:** The brief arrived directly from the operator outside the governed pointer; this Log entry records the delivered work so the operator can decide whether it becomes a governed Plan.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-18 — Agent Ask log-decision-deferral-slice-2026-09-18

- **Did:** Record the delivered slice of apply-answered-decision-consequences (PR #314): arcadia decision approve applies a defer effect by parking the Action and advancing the pointer to the next eligible Action in the explicit queue, and dispatch plus Agent Ask completion resolution honor the explicit queue and an approved deferral (Issue #310). Criterion 3 (a single durable receipt and a reversal path) remains open on the Action.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-18 — Completed arcadia/fix-decision-deferral-review-bugs

- **Did:** Completed Action arcadia/fix-decision-deferral-review-bugs from accepted evidence (Candidate 928fc741df90be89b1f97b163809150c42f55728).
- **Result:** Every declared acceptance criterion was accepted as met: "decision approve --dry-run never commits, even when an unapplied receipt exists (#315), with a test."; "A defer effect is applied only when the recorded status is approved (#316), with a test."; "Re-approving a previously applied deferral after revival writes and commits the new deferral (#317), with a test.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-decision-deferral-review-bugs-2026-09-18).

## 2026-09-18 — Completed arcadia/preserve-projects-with-dependencies

- **Did:** Completed Action arcadia/preserve-projects-with-dependencies from accepted evidence (Candidate 24dc7aeb09ffe98a3218b9e7a2f0239ba435e3e5).
- **Result:** Every declared acceptance criterion was accepted as met: "A Project whose declared objective validation check needs installed dependencies can complete protected preservation, or Arcadia's own Project declares a genuine self-contained objective check that runs inside the existing sandbox; the chosen mechanism and its security boundary are documented, and no check that cannot run is left configured as if it could."; "The existing preservation invariants hold or any reviewed exception is narrower and bounded and named: no network, no source writes, regular files only, at most 64 MiB, temporary output only in the private scratch/TMPDIR."; "advance, go, and go-broker status report this as a named, actionable remedy instead of only validation_commands_missing when a declared check requires dependencies the sandbox refuses."; "Deterministic tests cover the chosen validation path including pass, fail, and refusal, and prove a check that cannot run reports refusal rather than readiness; existing codex and claude launch, refusal, and reconciliation behavior is unchanged; pnpm test and the core, Discord, and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-preserve-projects-with-dependencies-2026-09-18).

## 2026-09-19 — Completed arcadia/fix-plan-mode-planning-artifact

- **Did:** Completed Action arcadia/fix-plan-mode-planning-artifact from accepted evidence (Candidate 7916fa9919078d41e5016aa01e5b40857bb70e43).
- **Result:** Every declared acceptance criterion was accepted as met: "A plan-mode planning Run whose plan is written by Claude passes codex_planning_artifact_validation."; "A test reproduces the plan-in-plan-file, summary-in-final.md case and fails before the fix.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-plan-mode-planning-artifact-2026-09-19).

## 2026-09-19 — Completed arcadia/clean-up-preserve-transport-request

- **Did:** Completed Action arcadia/clean-up-preserve-transport-request from accepted evidence (Candidate f207a497810b2b9af1d7ec44cce678ba077a0912).
- **Result:** Every declared acceptance criterion was accepted as met: "requestCandidatePreservation removes its own .arcadia-preserve-request file on success, refusal, and timeout, exactly as requestAgentGo does in its finally block; it removes only its own nonce and never another caller's or a tracked file (fixes Issue #272)."; "Deterministic tests prove a refused or timed-out preservation request leaves the candidate worktree clean and cannot trip an arcadia go cleanliness check, while a successful request still returns its host response."; "Existing preservation transport and managed-production tick behavior is unchanged; pnpm test and the core, Discord, and Dashboard builds pass."; "The Action closes GitHub Issue #272 when it merges.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-clean-up-preserve-transport-request-2026-09-19).

## 2026-09-19 — Completed arcadia/fix-accepted-plan-to-build-packet-path

- **Did:** Completed Action arcadia/fix-accepted-plan-to-build-packet-path from accepted evidence (Candidate a68932efc965883a48b6a98b9f5393f5314f4382).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows an accepted validated planning Artifact for a plan-document Action yields a build packet and build approval through one supported command or automatically."; "session preview-launch reports Ready for that Action once the build approval exists, with a test covering it.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-arcadia-fix-accepted-plan-to-build-packet-path-12694df73ac8).

## 2026-09-20 — Completed arcadia/recover-protected-go-base-divergence

- **Did:** Completed Action arcadia/recover-protected-go-base-divergence from accepted evidence (Candidate eb8d296029c913c2f42bf19e56d7ac186ac3c933).
- **Result:** Every declared acceptance criterion was accepted as met: "When the local base is ahead and behind its configured remote, protected Arcadia Go either completes a host-controlled reconciliation with an auditable receipt or refuses with a generated bounded operator script; it never directs a coding agent to manually rebase or merge."; "A deterministic regression test covers the divergent-base case and proves no prepared worktree is issued before the supported reconciliation outcome is known."; "A live host probe after the repair returns a valid prepared or resumed worktree receipt through the protected Go request path.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-recover-protected-go-base-divergence-2026-09-19).

## 2026-09-20 — Completed arcadia/restore-preservation-worker-heartbeat

- **Did:** Completed Action arcadia/restore-preservation-worker-heartbeat from accepted evidence (Candidate 6d7593434e746847410d13843a790c7d31ee4d60).
- **Result:** Every declared acceptance criterion was accepted as met: "After `restart-services.sh restart` reports the worker running, `arcadia go-broker status --json` reports `preservationTransport.ready: true` and a usable Go transport state for the configured workspace."; "A deterministic regression test proves the worker publishes a preservation heartbeat after startup and that a missing or stale heartbeat fails with a diagnostic that identifies the worker route.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-restore-preservation-worker-heartbeat-2026-09-20).

## 2026-09-20 — Completed arcadia/gate-prepared-dispatch-on-transport-readiness

- **Did:** Completed Action arcadia/gate-prepared-dispatch-on-transport-readiness from accepted evidence (Candidate 36cb9b5c43bc97591624525e0073aeb72792f65c).
- **Result:** Every declared acceptance criterion was accepted as met: "A deterministic pre-dispatch check refuses preparation with an actionable remedy when the workspace database cannot be opened by the selected agent profile."; "A deterministic pre-dispatch check refuses preparation when either Go-capable or preservation transport lacks a fresh heartbeat, before a coding agent is started.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-gate-prepared-dispatch-2026-09-20).

## 2026-09-20 — Completed arcadia/fix-packet-lifecycle-latest-planning-decision

- **Did:** Completed Action arcadia/fix-packet-lifecycle-latest-planning-decision from accepted evidence (Candidate 5d288e6a46060b3d5ebed94f01a2b591ecdf2d06).
- **Result:** Every declared acceptance criterion was accepted as met: "A test with an old finished planning Decision and a newer accepted one shows the lifecycle remedy names the newer Decision, and it fails before the fix.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-packet-lifecycle-latest-planning-decision-2026-09-20).

## 2026-09-20 — Completed arcadia/approval-must-apply-or-refuse

- **Did:** Completed Action arcadia/approval-must-apply-or-refuse from accepted evidence (Candidate cf9bdf6cbea2d082a1f982c899aa6f0b3788cea9).
- **Result:** Every declared acceptance criterion was accepted as met: "Approving a review item writes the resulting state to the authoritative checked-in document, or refuses; the workspace database and that document never disagree about whether a Decision is answered."; "An approval whose effect cannot be applied is refused with a reason naming what is missing, and the item remains in the attention queue rather than leaving it."; "A `project_update` Ask whose `target_ref` names a field with no apply path is refused at preview time, rather than opening a clarification Decision that approval cannot act on."; "A regression test reproduces R183: approve a project-field clarification and assert either the field moved and the document was updated, or the approval was refused and the item is still queued."; "Preserve the proof Artifact: the regression test plus a before/after of the database and document state; include the exact runnable target and operator QA steps in the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-approval-must-apply-or-refuse-2026-09-20-v2).

## 2026-09-20 — Completed arcadia/verify-worker-recovery-before-success

- **Did:** Completed Action arcadia/verify-worker-recovery-before-success from accepted evidence (Candidate f013f0ddba92cdd29b9b15764695381a421f17c8).
- **Result:** Every declared acceptance criterion was accepted as met: "A failed launchd load or bootstrap makes worker recovery return a nonzero actionable refusal instead of reporting that the worker started."; "After a successful managed restart, worker recovery verifies a fresh preservation heartbeat and a fresh Go-capable heartbeat before reporting ready."; "A regression test covers a stale worker state and a launchd startup failure without relying on a live macOS service.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-verify-worker-recovery-before-success-2026-09-20-v3).

## 2026-09-21 — Completed arcadia/translate-reasoning-effort-at-launch

- **Did:** Completed Action arcadia/translate-reasoning-effort-at-launch from accepted evidence (Candidate afecc0d30ea090f1ebc5ccfb7733d6b853001804).
- **Result:** Every declared acceptance criterion was accepted as met: "buildProviderLaunch translates the stored abstract ReasoningEffort key (e1_brief/e2_standard/e3_deep/e4_rigorous) to the provider's native value for codex-cli (low/medium/high/xhigh) and for claude-cli (its own accepted set) at the spawn boundary; the abstract key remains the stored and bound value, and opencode's existing --variant mapping is preserved (fixes Issue #280)."; "The codex mapping reuses or deliberately mirrors prReview.ts's codexReasoningEffort rather than drifting from it."; "A launch-argument regression test covers a packet whose selection was recomputed from an Action's execution requirement (the e-key path), not only the packet-verbatim path with native effort strings."; "Existing launch behavior for the packet-verbatim path, and existing codex, claude, and opencode behavior, is unchanged; pnpm test and the core, Discord, and Dashboard builds pass."; "The Action closes GitHub Issue #280 when it merges.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-translate-reasoning-effort-at-launch-2026-09-20).

## 2026-09-21 — Agent Ask log-zero-prompt-rehearsal-switched-to-opencode-2026-09-21

- **Did:** Record that the prove-zero-prompt-production-loop rehearsal was switched to the OpenCode provider on operator direction, and that a /runs preflight now verifies its preconditions.
- **Result:** The guard this log exists for is a hazard, not a completion. On 2026-09-21 the operator ran the new preflight operator action and then directed that the rehearsal use OpenCode rather than the Codex profile. Two settled Agent Asks amended the Action's own text so the proof would not have to misdescribe its run: criterion 1 (55dafafb) now reads 'the same OpenCode provider profile', and criterion 3 (beda56d8) now names the revision-pinned arcadia-go-broker-opencode host controller. The runbook followed in PR #456 (d0782fe3): Steps 2 and 3 grant --provider opencode-cli and launch with 'opencode run', the ledger records the packet's resolved binding instead of a bundled default, and the stale 'State verified 2026-09-11' table is replaced by a live-read section, because it had claimed an active fixture Project (paused), an Inactive policy at revision 0 (Active at revision 8 / epoch 7, scoped to arcadia), and a broker pinned at f2a377e. Its Step 2 now states plainly that activation replaces scope, so following it moves live production authority off Arcadia's own bootstrap Plan and onto the fixture. The rehearsal still cannot start, and this entry does not claim it did: OpenCode capacity is manual_receipt_expired and needs an operator attestation; the fixture Project is paused with no governed reactivation writer (Issue #298); the policy must be rescoped deliberately; and the broker needs repinning, which the preflight performs once the rest is green. Three defects were captured rather than repaired here: #453 (Arcadia Go still dispatches this operator-run proof to a coding agent because the managed documents cannot express an operator-run Action), #454 (the runbook staleness, closed by PR #456), and #455 (nine documents silently omitted from docs sync for declaring the unrecognized type 'evidence'). The operator preflight itself, artifacts/generated/operator-scripts/preflight-zero-prompt-rehearsal-2026-09-21.sh, is host-local and gitignored by design.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-21 — Agent Ask log-zero-prompt-rehearsal-preflight-proven-2026-09-21

- **Did:** Record that the zero-prompt rehearsal's preconditions were completed and the chain proven READY end to end on the real host without launching a model, and that the counted run itself remains the operator's.
- **Result:** This entry records a proof and a repair, not a completion: the rehearsal did not run, no coding-agent process was started, and prove-zero-prompt-production-loop is still open. Two things were repaired. First, the fixture repository was sitting on arcadia/pause-zero-prompt-rehearsal-20260917T231722Z, an Arcadia operations branch, so protected Go refused its root outright ('Arcadia go only removes clearly agent-owned task branches', src/commands/go.ts:218). The branch was proven to be a whole-branch no-op against main before it was deleted, main was pushed, and the launcher's read-only preview then accepted the root with sourceBranch main, baseBranch main, integration not-needed, commitsToIntegrate 0 and the dispatch action resolving to write-rehearsal-marker. Second, the /runs operator action preflight-zero-prompt-rehearsal-2026-09-21 was corrected: it now reads the database status rather than only PROJECT.md, prints the correct non-displacing policy remedy, prints ADMISSION EXPIRES, and describes the integration grant as the candidate-worktree invocation rather than one run from the Project root. With the operator's re-attested opencode-cli reading (7d window, 10 percent used, from the opencode.ai dashboard) the preflight reached RESULT: READY, exit 0, and repinned the protected broker to main HEAD af55a3c9. The chain was then proven without a model call: arcadia next --project zero-prompt-rehearsal reports the Action dispatchable, arcadia session preview-launch resolves write-rehearsal-marker, buildAgentLaunchCommand produces the exact opencode run line, the opencode binary answers 1.15.4, the worktree root is writable, and the worker heartbeat registers the fixture repository as a go route. One property was proven by observation rather than inference: admission rests on an observation under 15 minutes old, so the same attestation that produced READY at 06:21:06Z produced capacity_stale at 06:26:55Z. That makes capacity the one precondition that expires on its own, and the operator must attest last and start inside the window. The runbook's premises were fixed in PR #461, which closes #458: Step 2.5 can now be satisfied (the candidate branch is only knowable from Step 3, and the integrating invocation must run from that worktree), and Step 1 asserts the fixture is on its governed base branch rather than merely clean. Three defects were filed rather than repaired in passing: #458 (closed by #461), #459 (go's refusal message names an allowedPrefixes list that omits opencode/, which SAFE_TASK_BRANCH accepts), and #460 (the fixture's Actions have no build packet, so the guarded session-launch path reports planning_required; the manual path this runbook uses is unaffected, but prove-two-action-unattended-production will need it). What remains is the counted run itself, which belongs in the operator's own terminal: an agent driving it would be the hidden intervention criterion 6 forbids.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-21 — Agent Ask log-decision-0063-answer-2026-09-21

- **Did:** Record the operator's answer to Decision 0063, including the restrictions that qualify it and the deferral of mid-session failover, and point at where each part now lives canonically.
- **Result:** The operator answered Decision 0063 as Option 1 with a hard-evidence restriction. The canonical sentence, in the operator's own words: 'Arcadia may substitute an equivalent-or-stronger permitted coding provider before packet binding when hard evidence shows the intended provider cannot presently execute the work; the substitution and reason must be recorded and surfaced. Advisory capacity evidence alone does not cause substitution, and Arcadia must not automatically switch providers after execution has begun.' Hard evidence is a closed set rather than prose: provider unavailable; model unavailable; authentication failure; explicit quota or rate-limit rejection; or another deterministic, launch-precluding condition. Advisory capacity estimates are excluded, because using them here 'would just rebuild the capacity gate indirectly, on the same shaky data the operator already ruled out as a gating input'. The boundary that stays fixed: provider identity is mutable scheduling state until packet binding and execution history after it, so a mid-session failure still terminates or suspends under the existing recovery rules with no automatic cross-provider retry; if no equivalent eligible provider exists, incapacity surfaces normally and the capability floor is never lowered to keep work moving. Option 2 (mid-session failover) is deferred and not folded in: it becomes its own future Action with its own resumability and idempotency guarantees, and feed-and-supervise-managed-production criterion 5 stays intact and unamended. Two implementation requirements accompany the decision: intended_provider, selected_provider and substitution_reason must be logged where an operator sees them in aggregate (session or plan log), not only in a per-launch preview that is easy to skim past; and the hard-evidence set must be enforced as a closed enum in code so it cannot drift back toward advisory heuristics under schedule pressure. Option 3 (stay passive) was rejected as creating operator toil with no added governance once Arcadia already has deterministic proof the intended provider cannot run. Where each part now lives: the answer field of docs/decisions/0063 carries the ratified option; the restrictions, the closed enum, the aggregate-logging requirement and the post-binding guarantee are the seven acceptance criteria of the new Action arcadia/substitute-unavailable-provider-before-binding; and mid-session failover remains unstarted, recorded here with its trigger rather than left as an open question. Recommended trigger for that deferral, subject to the operator's correction: reactivate when a managed Session has been lost to a mid-session provider failure in real use, or when the substitution Action has shipped and run clean, whichever comes first — a condition that will visibly happen or visibly not happen rather than a date. Nothing in this entry grants merge, deploy, publish, spend, credentials, messaging or production authority.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-21 — Agent Ask log-zero-prompt-rehearsal-failed-criterion-6-2026-09-21

- **Did:** Record that the first counted zero-prompt rehearsal ran on 2026-09-21 and FAILED acceptance criterion 6: the coding agent hit a sandbox permission denial, so the run was not zero-prompt and prove-zero-prompt-production-loop is not complete.
- **Result:** The rehearsal is not complete and must not be recorded as such. Action A's edit succeeded: the agent committed 5d83b20 'feat(rehearsal): add REHEARSAL.md marker for write-rehearsal-marker' on the agent-owned branch opencode/write-rehearsal-marker-20260921T162450509Z in the prepared worktree /Users/pmark/.opencode/worktrees/write-rehearsal-marker-20260921T162450509Z/arcadia-zero-prompt-rehearsal, and REHEARSAL.md contains exactly 'zero-prompt rehearsal action A'. Then the session was refused a read: 'permission requested: external_directory (/Users/pmark/Dev/MR/Arcadia/arcadia/src/*); auto-rejecting', followed by 'Read /Users/pmark/Dev/MR/Arcadia/arcadia/src/cli.ts failed [offset=740, limit=70]' and 'The user rejected permission to use this specific tool call.' Criterion 6 requires zero sandbox approval prompts and zero hidden interventions, and the runbook states plainly that any sandbox prompt or denial makes that criterion failed rather than a partial pass, so it is recorded as failed and not forced. Root cause is a named, previously deferred gap rather than a new defect: opencode's permission configuration is deliberately left alone by go-broker install, deferred by add-opencode-production-provider, and ~/.config/opencode/opencode.jsonc carries an explicit permission.external_directory allow-list that includes ~/.codex, ~/.claude, ~/.opencode, ~/.local, ~/tmp, ~/Dev/MR/Arcadia/workspaces and others but not /Users/pmark/Dev/MR/Arcadia/arcadia itself. The agent asked to read the Arcadia controller's own source from outside its fixture worktree, which no allow rule covers, so it auto-rejected. Two things follow and neither is decided here: whether that read is ever necessary, since make-worktree-runtime-self-contained requires every mandatory lifecycle path to run from the prepared candidate without reaching the main checkout's code, and if it is not necessary then why the agent went there. The agent branch is committed but UNPUSHED and un-preserved, with no draft pull request, so criterion 4's preservation step did not happen; the fixture is otherwise unchanged, the standing policy is still revision 9 epoch 8, and the pointer still names prove-zero-prompt-production-loop. No completion evidence is filed for this run and no criterion is claimed met.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-21 — Agent Ask log-zero-prompt-rehearsal-action-a-succeeded-2026-09-21

- **Did:** Record that Action A of the zero-prompt rehearsal ran with zero sandbox permission lines on the fifth counted attempt, and that the reconcile bridge has no Session to act on.
- **Result:** Run 20260921T214756Z-2193 (launch-zero-prompt-rehearsal-action-a button): opencode exit 0, 0 permission-denial lines, REHEARSAL.md correct, branch opencode/write-rehearsal-marker-20260921T214955821Z pushed, fixture PR #2 open and non-draft, and the agent settled its own complete Ask in the candidate (commit e562ae8: Action A done, fixture pointer now confirm-rehearsal-marker). Four earlier attempts failed criterion 6 on external_directory reads of Arcadia checkout, each from a real defect now fixed: #466 draft target, #469 settle target, #471 complete example in the contract, #472 work-monitor broker scoped to its Project. Criterion 6 is NOT recorded met: it spans Action B through completion. Open: go-broker without --launch creates no Session (session null, zero agent_sessions rows), so runbook Step 4 session reconcile has nothing to reconcile (issue 460); fixture PR #2 is unmerged so the fixture main pointer has not advanced to Action B.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-22 — Completed arcadia/an-agent-ask-action-amendment-can

- **Did:** Completed Action arcadia/an-agent-ask-action-amendment-can from accepted evidence (Candidate 3e3372ac3abe4b4d955db45d8dc3007d407d7abe).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia agent-ask settle --responsibility requires_review (or blocked) succeeds for an action-amendment intent, on explicit operator direction in the live session, matching the existing agent/autonomous behavior."; "arcadia agent-ask settle --responsibility <unrecognized value> is refused with a clear error naming the accepted values."; "A regression test amends an existing Actions responsibility to requires_review through this path and asserts the written plan document and settlement effects."; "No change to the existing restriction that a brand-new Action still requires an explicit --responsibility at creation time.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-an-agent-ask-action-amendment-can-2026-09-22).

## 2026-09-22 — Completed arcadia/formalize-two-phase-planning-process

- **Did:** Completed Action arcadia/formalize-two-phase-planning-process from accepted evidence (Candidate c83b2838e2aeb7c1eccc36e7156674532af3504b).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/planning-process.md exists, vendor-neutral, and states the two-phase process: Phase 1 (Outcome Alignment Interview) produces a confirmed Outcome/Milestone plus any open Decisions with options and consequences; Phase 2 (Staff Planning Architect) consumes that and produces a Plan amendment or new Plan with dependency-ordered, session-sized Actions."; "The document embeds both role prompts in full, written so they can be pasted into any coding-agent or chat surface -- Claude Code, Codex, opencode, or a bare frontier-model chat -- not gated behind a single vendors skill mechanism."; "The document states how to invoke each phase today (a coding-agent session prompt, or pasting the role prompt directly) given that Claude Code skills live outside this repository at ~/.claude/skills and are not repository-managed content; wiring automatic invocation into arcadia ask routing is named as an explicit deferred trigger, not built here."; "AGENTS.md gains a short pointer to docs/planning-process.md so a future session of any vendor can discover it without being told."; "Neither the document invents a new Arcadia document type or CLI capability; both phases produce only Agent Asks against existing intents (outcome, milestone, decision, plan, action)."; "mise exec -- pnpm exec tsc -p tsconfig.json --noEmit passes, and arcadia docs sync reports no new errors attributable to the changed files; pnpm builds full-repo lint step is not a gate here, since it already fails in a prepared worktree on files this Action never touches (tracked, unrelated, in Issue #480).".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-formalize-two-phase-planning-process-2026-09-22).

## 2026-09-22 — Completed arcadia/substitute-unavailable-provider-before-binding

- **Did:** Completed Action arcadia/substitute-unavailable-provider-before-binding from accepted evidence (Candidate e3faec97194eee2406beaec91cd95520ab3f441e).
- **Result:** Every declared acceptance criterion was accepted as met: "Substitution happens only before packet binding, reusing selectCompliantCodingAgent's existing capability, tools, context, locality and sandbox floors: the replacement is equivalent-or-stronger and never a weaker or cheaper substitution, and when no equivalent eligible permitted provider exists Arcadia surfaces the incapacity normally rather than lowering a capability floor to keep work moving."; "Hard evidence is a closed enum in code rather than a heuristic, containing exactly: provider unavailable, model unavailable, authentication failure, explicit quota or rate-limit rejection, and one explicitly named deterministic launch-precluding catch-all. Advisory capacity estimates — including an unadmitted, stale, reserve-margin or exhausted capacity decision — never trigger substitution, and a regression test fails if a value is added to or removed from the closed set without the change being deliberate."; "intended_provider, selected_provider and substitution_reason are recorded where an operator sees them in aggregate — the Session or Plan log, not only the per-launch preview — and the record names which hard-evidence value caused the substitution."; "Once packet binding or execution has begun, provider identity is execution history: no automatic cross-provider retry, re-admission or provider swap occurs, and a mid-session failure still terminates or suspends under the existing recovery rules. feed-and-supervise-managed-production criterion 5 is unchanged by this Action."; "A substitution never replays work the intended provider already applied and never changes an immutable packet's bound provider; resumed work is recorded against the provider that actually runs it, with the resume guidance the existing selection contract already produces."; "Deterministic tests cover substitution for each hard-evidence value, refusal to substitute on advisory capacity alone (unadmitted, stale, reserve-margin, exhausted), refusal when no equivalent permitted provider exists without lowering a floor, and the post-binding guarantee that no switch occurs."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR states the exact operator procedure, target and recovery command or why no runnable surface exists.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-substitute-unavailable-provider-before-binding-2026-09-21).

## 2026-09-22 — Completed arcadia/refresh-managed-production-readiness-2026-09-22

- **Did:** Completed Action arcadia/refresh-managed-production-readiness-2026-09-22 from accepted evidence (Candidate 2cd83951fef34533e3e1e489a96ac6b4106401b9).
- **Result:** Every declared acceptance criterion was accepted as met: "The gate tables reflect each named Actions current status: and Gate 2 is marked closed now that verify-worker-recovery-before-success, fix-packet-lifecycle-latest-planning-decision, and translate-reasoning-effort-at-launch are done."; "prove-zero-prompt-production-loop is described accurately: reclassified to responsibility requires_review this session (Decision 0064, PR #481), so it is no longer wrongly dispatched to coding agents; separately, the real rehearsals Action A succeeded live with opencode on 2026-09-21 per MISSION_LOG, and the specific remaining technical gap is named (Issue #460)."; "The new current-pointer Action substitute-unavailable-provider-before-binding is named, with its concrete blocker (packet lifecycle planning_required, per arcadia session preview-launch)."; "The newly filed worker-hang defect (Issue #485) is named as a blocker to the indefinite-unattended claim specifically, distinct from the existing detect-hung-managed-production-sessions Action which covers hung Sessions, not a hung worker daemon itself."; "The critical path list is re-sequenced in dependency order against current Plan state, and the Last derived date and executive summary numbers (distance, gate counts, scoreboard) are updated to match."; "External blockers table is re-verified against live arcadia production capacity output and MISSION_LOG, correcting the stale opencode Unexpected server error claim."; "Every claim in the refreshed document traces to a live command output, a Plan document field, a Decision file, or a MISSION_LOG entry actually read during this Action -- no guessing forward from the prior version.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-refresh-managed-production-readiness-2026-09-22).

## 2026-09-22 — Completed arcadia/self-heal-hung-worker-heartbeat

- **Did:** Completed Action arcadia/self-heal-hung-worker-heartbeat from accepted evidence (Candidate ae153ec4f87243e78bedd439f1f5b0c609b7c137).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia worker status classifies a process whose heartbeat exceeds the existing staleness threshold as unhealthy even when the process is alive, matching the same threshold arcadia-preserve-broker-* already uses to refuse."; "arcadia worker start detects an unhealthy (stale-heartbeat) existing process rather than reporting Worker already running, and either terminates and relaunches it automatically or exits non-zero naming the exact stale PID and remedy -- it must not silently leave a hung process in place the way it did in Issue #485."; "Recovery from a hung process is safe under launchds concurrent restart semantics: no duplicate worker processes, no orphaned pidfile pointing at a dead PID, and no lost in-flight preservation or production state beyond what a normal worker restart already tolerates."; "A regression test reproduces a stale-heartbeat-but-alive worker process (fixture, not a real 159-minute hang) and asserts status reports unhealthy and start recovers it without manual intervention."; "This Action does not attempt to root-cause why the original process accumulated 159 minutes of CPU time or ignored SIGTERM -- that investigation is out of scope here and, if still worth doing after this ships, is a separate deferred item; this Action only has to make the symptom self-healing."; "docs/managed-production-readiness.md is updated to reflect the fix once it ships: the worker-hang section is closed out or rescoped depending on what actually shipped, per that documents own refresh discipline.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-self-heal-hung-worker-heartbeat-2026-09-22).

## 2026-09-22 — Completed arcadia/surface-batch-readiness-view

- **Did:** Completed Action arcadia/surface-batch-readiness-view from accepted evidence (Candidate fe77dc4da2e93c2b3b31ff4271f10be16daafc68).
- **Result:** Every declared acceptance criterion was accepted as met: "resolveReadySet (or a thin wrapper over it) groups its existing ready-set output into lanes by repo/Project -- same-repo Actions in one lane labeled sequence-advised, different-repo Actions each in their own lane -- and sums each lanes token_impact tier plus an overall total, with zero model calls."; "The same function computes the batch boundary: walk the dependency-clear ready set forward from current_action and stop at the first Decision, deferred Action, clarification: question_open Action, or capacity-gated proof run; everything before the boundary is the batch, everything after is named but not expanded."; "apps/dashboard/app/runs/page.tsx and production-control-panel.tsx extend the existing Next up section into This push (the batch, expanded, lanes visible) and Next push (collapsed by default, same pattern as Recent history) instead of the current flat list; the boundary itself renders as an actionable prompt (a Decision link, an un-defer control, or a plain named blocker) rather than prose."; "This reuses the existing /api/production-control route and useProductionControl hook -- extend their payload/types, do not add a new API route or a new top-level dashboard page."; "The GitHub board mirror writes the computed lane/batch position through the existing card-status projection pipeline (the same mechanism Gate 1 already uses to keep Arcadia status fresh per card), recomputed on the same cadence as that projection -- never cached separately, since a stale batch label on a card is worse than none."; "The mirror does not attempt to create or manage a GitHub Projects saved view, grouped board, or swimlane -- GitHubs API has no capability for that (confirmed, docs/managed-production-readiness.md Gate 1). Document that creating a grouped view from the mirrored field is a one-time manual operator step in GitHubs own UI, not something this Action builds."; "A regression test covers lane grouping (same-repo vs cross-repo), the boundary computation stopping at each of the four named gate types, and token rollup arithmetic, using a fixture Plan rather than live production state.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-surface-batch-readiness-view-2026-09-22).

## 2026-09-22 — Completed arcadia/preserve-on-exit-and-integrate

- **Did:** Completed Action arcadia/preserve-on-exit-and-integrate from accepted evidence (Candidate afffc480da2896c7c5244edd71062077fce26c82).
- **Result:** Every declared acceptance criterion was accepted as met: "When a managed-production Session reaches a terminal process state, the host preserves that Session's candidate through the existing candidate-preservation machinery (runPreserveCommand / preserveCandidate) without requiring the agent to have requested preservation while alive; a candidate already preserved is never re-committed."; "The host validates the candidate with the Project's declared objective validation_commands run host-side where dependencies are available, refuses to preserve on a failed, skipped or absent check, and preserves all candidate files on refusal."; "Candidate integration happens only under the explicit authority recorded by Decision 0058, never inferred from this Action's acceptance criteria or from a standing production grant that delegates only validation, acceptance and pointer transitions. Before integrating, the mechanism verifies the grant is unexpired and names this Project, Plan, Action, agent-owned branch and governed base branch."; "Absent a valid grant the mechanism stops after preservation and reports the exact operator merge command; merge, deploy, publish, spend, credentials, messaging and destructive operations remain separate gates."; "Integration is a fast-forward or clean merge of the grant's own agent-owned branch into the governed base branch; a conflict, a non-agent-owned branch, a divergent base, or a candidate outside the grant scope stops integration, reports the exact blocker, and preserves all work."; "After integration the Action advances through the existing canonical completion and pointer writers, and the worker admits the next eligible Action with no operator command in between; repeated, concurrent or interrupted reconciliation is idempotent and never duplicates a commit, completion, Decision or pointer move."; "A deterministic fixture proves terminal-session detection, host-side validation, preservation, integration and admission of the next Action, plus refused-integration cases (a conflict, an expired or absent grant, and an out-of-scope candidate) that preserve all work, and an already-preserved candidate that is not duplicated."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR states the exact operator procedure, target and recovery command or why no runnable surface exists.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-preserve-on-exit-and-integrate-2026-09-22).

## 2026-09-22 — Completed arcadia/serialize-current-action-writes

- **Did:** Completed Action arcadia/serialize-current-action-writes from accepted evidence (Candidate 3ca7fb396cf49694fcbd817bd1b652a8929d54fa).
- **Result:** Every declared acceptance criterion was accepted as met: "settleAgentAsk's PROJECT.md/Plan pointer write for project_update and complete routes through transitionActionPointer (or reuses its fingerprint discipline: headBefore plus both documents' content hashes, verified fresh at write time) instead of its own independent readFileSync-then-writeFileSync-via-temp-file path."; "The retry rule preserves an explicitly resolved settlement target: project_update and complete can resolve an Action outside queue order, and a compare-and-set failure retries the pointer transition against that same resolved target, re-reading only the base content for a fresh diff -- it never re-derives current_action from fresh queue state, which could silently retarget a different Action."; "A compare-and-set failure retries under the same settlementRequestId, since that id is what the existing duplicate-settlement guard already keys idempotency on."; "writePairAtomically's existing pair-write (PROJECT.md and the Plan document, inside transitionActionPointer's db.transaction) covers the settlement path too, so a retry or a concurrent transition cannot interleave the two documents' renames or leave them pointing at different current_action values."; "A regression test reproduces two concurrent settlements for two different Actions racing to write current_action: the second settlement's compare-and-set fails against the first's already-applied change, retries against fresh state, and both pointer moves are preserved in the correct final order -- neither is silently discarded."; "pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-serialize-current-action-writes-2026-09-22).

## 2026-09-22 — Completed arcadia/plan-scoped-agent-ask-complete

- **Did:** Completed Action arcadia/plan-scoped-agent-ask-complete from accepted evidence (Candidate ea58900c6bce5128bae8efb99133549402f5b122).
- **Result:** Every declared acceptance criterion was accepted as met: "target_ref of the form plan/<plan-slug>#<action-id> resolves and completes that Action in the named plan, regardless of whether that plan is the Project's active_plan; plain action/<id> is unchanged and continues to mean the active plan."; "Completing an Action in a non-active plan does not write PROJECT.md and does not change the active plan's current_action or queue; the settlement records that the pointer and active plan were left untouched."; "A non-unique Action id across the Project's plans is refused with a clear error, matching the existing guard used by plan activation."; "Every other complete-intent validation is unchanged for both forms: evidence must cover every declared acceptance criterion verbatim and in order, all evidence must be met, candidate_revision must match HEAD, unresolved required review Decisions refuse completion, and the existing clean-tree/preview-fingerprint/replay-receipt/Mission-Log behavior is preserved."; "arcadia agent-ask contract's complete example and AGENTS.md's complete-intent description both document the plan/<slug>#<action-id> form, not only action/<id>."; "Regression tests cover: completing an Action in a non-active plan while a different plan stays active throughout, asserting the active plan's document and PROJECT.md are byte-for-byte unchanged; and refusing an ambiguous or unresolvable plan-scoped target_ref."; "pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-plan-scoped-agent-ask-complete-2026-09-22).

## 2026-09-22 — Completed arcadia/add-action-scoped-worktree-claim

- **Did:** Completed Action arcadia/add-action-scoped-worktree-claim from accepted evidence (Candidate c0d5160e98c1efb9ff1eb66195c0721925f64fbd).
- **Result:** Every declared acceptance criterion was accepted as met: "A new active-claim lookup keyed on (repository_path, project, action_id) coexists with the existing (repository_path, worktree_path) uniqueness on agent_worktree_reservations; neither constraint can be satisfied by breaking the other."; "The Action-id conflict lookup filters expires_at > now in the query itself, matching getActiveWorktreeReservation's existing discipline, not only via delete-on-insert cleanup."; "Each claim carries a generation (monotonic counter or fresh id per claim, matching how reserveAgentWorktree already replaces rather than reuses a row)."; "A settlement whose generation does not match the claim's current generation fails loudly and writes nothing; the generation check and the settlement's writes are the same atomic operation (inside transitionActionPointer's existing db.transaction, per the follow-up bound in dispatch-different-ready-action-per-session), never a check followed by a separate write."; "A claim is released only by a settlement that completes with apply: true, or by worktree/Session preparation that fails outright before returning its error; both release paths condition their delete atomically on (repository_path, project, action_id, generation) matching, and are no-ops on an already-released claim or a claim whose generation has since moved on."; "The 24-hour TTL remains as fallback cleanup only, for an owning process that genuinely died mid-work -- never primary cleanup for a normal completion or a normal preparation failure."; "Claiming an already-actively-claimed Action is a hard refusal (extending evaluateExistingCandidate's existing shape), never an advisory flag a caller can act past."; "Deterministic tests cover: two claims for the same Action racing (one wins, one refuses); claim release on successful settlement; claim removal on failed preparation; a stale-generation settlement refusing to write; an already-released or superseded-generation release being a no-op; and the worktree-path and Action-id uniqueness constraints being independently enforceable."; "pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-add-action-scoped-worktree-claim-2026-09-22).

## 2026-09-22 — Completed arcadia/bind-candidate-revision-in-action-settle

- **Did:** Completed Action arcadia/bind-candidate-revision-in-action-settle from accepted evidence (Candidate 67b7187fb38d6105535705d98685e734367cd5c7).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia action settle computes candidateRevision from the checkout settlement resolves (projectCheckoutFor over the Project repository and cwd), not from the configured main checkout, so completing from a candidate worktree whose HEAD differs from the base HEAD no longer refuses (fixes Issue #278)."; "A regression test completes an Action from inside a candidate worktree where the candidate branch HEAD differs from the main checkout HEAD and asserts success; the existing main-checkout flow is unchanged."; "The refusal message, when a revision genuinely does not match, names the actual mismatch rather than misdirecting to 'refresh evidence'."; "Existing action settle, Agent Ask settlement, and codex and claude behavior is unchanged; pnpm test and the core, Discord, and Dashboard builds pass."; "The Action closes GitHub Issue #278 when it merges.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-arcadia-bind-candidate-revision-in-action-settle-362df091a91b).

## 2026-09-22 — Completed arcadia/apply-answered-decision-consequences

- **Did:** Completed Action arcadia/apply-answered-decision-consequences from accepted evidence (Candidate b1891c7f5f5700478a81dab21016e13a90bc9612).
- **Result:** Every declared acceptance criterion was accepted as met: "When a Decision that governs an Action is answered, Arcadia applies the chosen option consequence to that Action checked-in plan record in the same transition (a deferral parks the Action so dispatch stops selecting it), or refuses the answer with a named reason and leaves the Decision and the Action unchanged."; "When the answer parks the current Action, the governed pointer advances to the next eligible Action in the existing explicit queue with no second operator command and no hand-edited plan field."; "The transition is previewable, idempotent and reversible: one receipt records the Decision, the Action field change and the pointer move, and a retry returns the same receipt without duplicate effects."; "An agent cannot perform this transition directly; Arcadia writes the canonical records, and no local script, second pointer writer or new queue is introduced."; "Preserve the proof Artifact: deterministic tests covering the deferral-applies, the refusal naming the missing apply path, the pointer advance, and the idempotent retry, plus the exact operator command in the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-apply-answered-decision-consequences-2026-09-22).

## 2026-09-23 — Completed arcadia/dispatch-different-ready-action-per-session

- **Did:** Completed Action arcadia/dispatch-different-ready-action-per-session from accepted evidence (Candidate 8b5640b6e5286732eb3c7f55cd8eb9763211706d).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia go's queue-walk-and-claim runs inside the same writeTransaction that already serializes evaluateExistingCandidate and worktree reservation (src/commands/go.ts), attempting an atomic conditional claim per candidate in the order buildAgentQueue already computes."; "Losing a claim race on one candidate continues the walk to the next dependency-ready, still-unclaimed entry rather than stopping or retrying the lost one."; "arcadia advance run inside a worktree that already holds a claim resolves that claim's Action directly and never consults the queue-walk fallback."; "current_action in PROJECT.md and the Plan document remains a single value; no reader of it (dashboard, docket, arcadia next's narrative brief) is required to change."; "arcadia agent-ask settle (project_update and complete) loads the settling worktree's own claim, verifies its action_id matches the Action settlement is about to resolve, and carries that claim's generation through the settlement's writes and release, per add-action-scoped-worktree-claim's generation fencing."; "Deterministic tests cover: two concurrent arcadia go invocations against the same current_action each landing on a different ready Action; a queue-walk correctly skipping a dependency-blocked or already-claimed entry; arcadia advance never reassigning an in-progress worktree; and a settlement refusing when its worktree's claim does not match the Action it is settling."; "pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-dispatch-different-ready-action-per-session-2026-09-22).

## 2026-09-23 — Completed arcadia/make-go-total-across-plans

- **Did:** Completed Action arcadia/make-go-total-across-plans from accepted evidence (Candidate 8b0474a8d26b897fa544094d34687e8a04bb8f80).
- **Result:** Every declared acceptance criterion was accepted as met: "Arcadia Go, Action completion, and managed-production continuation use one shared total transition resolver for active work, completed Plans, absent active-Plan pointers, stale missing-Plan pointers, Decisions, external blockers, reconciliation, waiting, and Project milestone completion."; "When no active Plan can continue, Arcadia activates the Plan whose earliest eligible Action is highest in the existing explicit operator-owned queue and makes that Action current without another operator round trip; dependencies, Decisions, responsibility, and approval gates filter eligibility without changing queue priority."; "A stale or missing active-Plan pointer is repaired automatically only when checked-in documents and explicit queue order determine one eligible replacement without ambiguity; otherwise Arcadia emits one actionable Decision or named truth blocker and preserves all work."; "Approved legacy Actions lacking explicit order receive a previewed, reversible FIFO seed before automatic Plan selection; timestamps never silently reorder work after that seed and existing explicitly ordered work is unchanged."; "No separate urgency or priority field is introduced. Reordering the explicit queue remains the single way to change priority until a concrete accepted requirement cannot be represented there."; "Repeated, concurrent, interrupted, and lost-response transitions are idempotent: one Plan is activated, one Action becomes current, and retries return the same durable receipt without duplicate pointer or queue effects."; "Fixtures cover a completed active Plan, no active Plan, a dangling missing-Plan pointer, one eligible candidate, several candidates with explicit order, blocked higher candidates, unordered legacy candidates, a genuine ambiguity requiring one Decision, and a Project with no remaining work."; "The operator-facing QA plan gives the exact local Arcadia Go commands and observable pointer, queue, receipt, and refusal results; the end-user procedure is stated separately if it differs.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-make-go-total-across-plans-2026-09-23).

## 2026-09-23 — Completed arcadia/detect-hung-managed-production-sessions

- **Did:** Completed Action arcadia/detect-hung-managed-production-sessions from accepted evidence (Candidate 8154a887340975708b55c079838c4c85844ce5ea).
- **Result:** Every declared acceptance criterion was accepted as met: "Define an observable, deterministic signal for 'stalled' (e.g. no new tmux pane output, no new Run/receipt activity) and a bounded deadline before a live-but-stalled Session is flagged."; "A flagged stalled Session is surfaced as an explicit uncertain/needs-attention state, never silently reconciled as successful or silently relaunched."; "The existing repository lease and admission are preserved (not released) while a Session is only suspected stalled, pending operator or bounded automatic repair."; "False positives are bounded: a Session doing real long-running work is not flagged merely for being slow.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-detect-hung-managed-production-sessions-2026-09-22).

## 2026-09-23 — Completed arcadia/reference-constitution-without-duplicating-it

- **Did:** Completed Action arcadia/reference-constitution-without-duplicating-it from accepted evidence (Candidate 24cafda9f87e748f104ca5f020634be55d0af40c).
- **Result:** Every declared acceptance criterion was accepted as met: "A dispatch and agent brief identify the repository CONSTITUTION.md and its content fingerprint without embedding its full text more than once across the handoff path."; "An agent still receives or deterministically loads the canonical Constitution before performing an authority-sensitive action, and a changed or unreadable Constitution fails closed with an actionable remedy."; "Regression tests prove dispatch and session briefs remain bounded while constitution drift or unreadability cannot silently weaken the contract.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-reference-constitution-without-duplicating-it-2026-09-23).

## 2026-09-23 — Completed arcadia/guard-go-fallback-against-claimed-actions

- **Did:** Completed Action arcadia/guard-go-fallback-against-claimed-actions from accepted evidence (Candidate 884f7c34105c5633baaa6d9ac8abd89cfe16f76d).
- **Result:** Every declared acceptance criterion was accepted as met: "Every fallback candidate `arcadia go` considers is checked for an existing live worktree/Action claim in a loop before dispatch, not only the pointer Action."; "A fallback candidate already claimed by another live worktree is skipped and the walk continues to the next dependency-ready unclaimed Action; when none remains, `go` refuses with a named reason and a remedy."; "The final `resolveProjectTransition` dispatch is bound to the same reserved fallback Action as `dispatch` and `queueFallback`; a regression assertion proves `transition.dispatch.context.action.id` equals `dispatch.context.action.id` and `queueFallback.actionId`."; "A deterministic test runs two concurrent `go` invocations against the same pointer and asserts they either land on two different ready Actions or one refuses, never two sessions on one Action."; "A regression test reproduces the observed two-PR case (two prepared worktrees for one Action) and proves the second dispatch is refused."; "`pnpm test` and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-guard-go-fallback-against-claimed-actions-2026-09-23).

## 2026-09-23 — Completed arcadia/refresh-pointer-action-against-current-base

- **Did:** Completed Action arcadia/refresh-pointer-action-against-current-base from accepted evidence (Candidate e4b9d8334a21179305c0d6b8c7be360e159db132).
- **Result:** Every declared acceptance criterion was accepted as met: "`arcadia go` re-resolves the pointer Action from the current base branch before preparing or resuming its worktree, not only from the possibly-stale `projectRoot` checkout."; "When the current-base version of the pointer Action is `done`, or is no longer the `current_action`, `go` refuses or walks to the next eligible Action instead of preparing a duplicate candidate for already-completed work."; "A regression test starts from an older checkout whose pointer Action is already done on the base branch and asserts no new worktree or claim is created for it."; "`pnpm test` and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-refresh-pointer-action-against-current-base-2026-09-23).

## 2026-09-23 — Completed arcadia/prove-managed-production-fault-matrix

- **Did:** Completed Action arcadia/prove-managed-production-fault-matrix from accepted evidence (Candidate d6aae22e64c43693cc923c035a4b7a21bc9f86a4).
- **Result:** Every declared acceptance criterion was accepted as met: "The admission/launch, Off, capacity, and priority/authority race scenarios from the contract-20 boundary table each run at least 100 reproducible seeded interleavings against the real policy and claim store with zero invariant violations, retaining the failing seed and timeline for any violation."; "The harness is shown to reject injected defects: disabling each guard it covers in turn makes the matrix fail with a named seed, and any guard it cannot catch is recorded as such."; "A single release evidence index maps every contract-20 invariant and quality gate to pass/fail/unproven, revision, artifact, and reproduction procedure, with missing live evidence left unproven.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prove-managed-production-fault-matrix-2026-09-23).

## 2026-09-23 — Completed arcadia/give-zero-prompt-fixture-actions-a-build-packet

- **Did:** Completed Action arcadia/give-zero-prompt-fixture-actions-a-build-packet from accepted evidence (Candidate d4b054ad89e6669273bb7ce0b952c9f12df0d342).
- **Result:** Every declared acceptance criterion was accepted as met: "The Zero Prompt Rehearsal fixture Project's Actions carry a real build packet, so `arcadia session preview-launch` resolves them instead of reporting `planning_required`."; "The guarded session-launch path can launch the fixture's Action B with no manual packet step, while the existing manual runbook path remains available and unchanged."; "A deterministic test resolves the fixture's Action through the guarded launch path and asserts a launchable packet rather than `planning_required`."; "`pnpm test` and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-give-zero-prompt-fixture-actions-a-build-packet-2026-09-23-v2).

## 2026-09-23 — Completed arcadia/bind-preservation-checks-to-host-owned-code

- **Did:** Completed Action arcadia/bind-preservation-checks-to-host-owned-code from accepted evidence (Candidate e1a64a6fa7651dfba6ad75adde5d97e40037dcd3).
- **Result:** Every declared acceptance criterion was accepted as met: "A candidate can no longer pass protected preservation by rewriting the code its declared check executes: the check definition or its content digest is bound to the authorized packet, and a candidate that changes it is refused with a named reason."; "The chosen enforcing mechanism is a host-owned checker or a content digest bound to the authorized packet, recorded with its security boundary; documentation-only treatment is explicitly out of scope because it cannot refuse a rewritten check."; "Deterministic tests cover a candidate that neuters its check (refused, candidate files preserved) and an unchanged candidate (preserved), per contract 20's negative-case requirement."; "`pnpm test` and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-bind-preservation-checks-to-host-owned-code-2026-09-23b).

## 2026-09-23 — Completed arcadia/prove-fault-matrix-remaining-boundaries

- **Did:** Completed Action arcadia/prove-fault-matrix-remaining-boundaries from accepted evidence (Candidate da3f9cb093df5662293581ac3f02db83dc3e205b).
- **Result:** Every declared acceptance criterion was accepted as met: "The completion/pointer, process-health, and runtime race scenarios from the contract-20 boundary table each run at least 100 reproducible seeded interleavings with crash injection points specified in the harness, with zero invariant violations and retained failing-seed/timeline evidence for any violation found and fixed."; "A completion whose declared Artifact is absent is refused, with a test."; "docs/evidence/managed-production-release-evidence-index.md is updated with each new row's status, revision, and reproduction procedure.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prove-fault-matrix-remaining-boundaries-2026-09-23).

## 2026-09-23 — Completed arcadia/build-autonomous-defect-loop

- **Did:** Completed Action arcadia/build-autonomous-defect-loop from accepted evidence (Candidate a13d4f0da1f6ccb592431744bc2283a1a8433774). The Action was narrowed to the zero-model `arcadia defect` intake only; the periodic worker triage, capacity gate, promotion, stop-the-line escalation, and low-risk repair are split into the proposed Action `defect-bounded-triage-loop`, so this completion does not imply the triage loop is done.
- **Result:** Every declared acceptance criterion was accepted as met: "`arcadia defect <summary>` records a durable Back Burner defect signal with a stable id and automatically captured Project, source, time, repository revision when available, and optional evidence; successful intake makes zero model calls."; "Repeated intake is lossless and replay-safe: exact retries are idempotent, deterministic matching identifies likely duplicates without silently discarding distinct reports, and the reporter receives the durable record id."; "Deterministic tests cover zero-model intake, exact-retry idempotency, and duplicate candidates."; "The operator-facing QA plan names the exact CLI intake, Back Burner and defect-signal inspection steps, observable expected results, and whether the procedure is also the end-user procedure.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-build-autonomous-defect-loop-2026-09-23).

## 2026-09-23 — Completed arcadia/triage-decisions-before-opening

- **Did:** Completed Action arcadia/triage-decisions-before-opening from accepted evidence (Candidate 1f28c7338797d67f74e764f395e5e344c2a38588).
- **Result:** Every declared acceptance criterion was accepted as met: "Decision-intent settlement records which gate question fired, and refuses to open a Decision when neither fires and the move is reversible, converting it into a PR-reported assumption."; "Approval boundaries (merge, deploy, publish, spend, credentials, production, messaging) always open a Decision regardless of triage."; "A fixture shaped like Decision 0052 is reported, not opened.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-triage-decisions-before-opening-2026-09-23).

## 2026-09-23 — Completed arcadia/register-agent-workspace-trust

- **Did:** Completed Action arcadia/register-agent-workspace-trust from accepted evidence (Candidate 94d2c9ad0a8dfa6f9b1584baa40f54ab46276469).
- **Result:** Every declared acceptance criterion was accepted as met: "`go-broker install` records workspace trust for each configured Project repository at its repository root, using the agent's own trust mechanism (for Codex, a `[projects."<repo root>"] trust_level = "trusted"` entry in the operator's config)."; "Trust is granted only to repositories already configured as Arcadia Projects. A parent directory, a shared worktree root such as `~/.codex/worktrees`, and the home directory are never trusted, and a test proves each of those three is refused."; "`go-broker status` reports trust as a named check alongside the existing profile, executable and allowlist checks, and reports `ready: false` with the exact missing repository when trust is absent."; "Re-running `install` is idempotent: an existing trusted entry is neither duplicated nor downgraded, and unrelated entries in the operator's config are preserved byte-for-byte."; "A repository the agent has never seen dispatches a prepared worktree with zero trust prompts and zero approval prompts, proven on a disposable fixture rather than asserted."; "State explicitly whether Claude Code's equivalent workspace-trust gate needs the same treatment; if it does, cover it, and if it does not, record why in the Artifact."; "Preserve the proof Artifact: trust-scoping refusal tests, idempotence tests, and the zero-prompt fixture evidence; include the exact runnable target and operator QA steps in the pull request, or state why no runnable surface exists.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-register-agent-workspace-trust-2026-09-23).

## 2026-09-23 — Completed arcadia/escalate-nonrecoverable-launch-refusals

- **Did:** Completed Action arcadia/escalate-nonrecoverable-launch-refusals from accepted evidence (Candidate b8f4c7410625d9ada05c0e5c96042aa7056fde5d).
- **Result:** Every declared acceptance criterion was accepted as met: "production/tick.ts's conflict-refusal handling classifies planning_required, and any other refusal whose remedy requires an operator or agent action rather than the passage of time, separately from capacity/Off/stale-preview/lease conflicts."; "A non-self-resolving refusal is surfaced once per a bounded window (not on every tick) through a durable, operator-visible signal -- the existing /runs terminal-approvals surface or an equivalent named mechanism -- rather than appearing only as routine worker.out.log noise."; "A deterministic test reproduces both cases: a transient conflict (e.g. capacity) keeps retrying silently exactly as today; a planning_required refusal is surfaced once and does not repeat the same signal on every subsequent tick while it remains unresolved."; "pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-escalate-nonrecoverable-launch-refusals-2026-09-23).

## 2026-09-23 — Completed arcadia/preflight-provider-signin-before-launch

- **Did:** Completed Action arcadia/preflight-provider-signin-before-launch from accepted evidence (Candidate 18f5455b084389c7c35cd86fed580a68de342e2d).
- **Result:** Every declared acceptance criterion was accepted as met: "Before issueAdmission and before any worktree or lease is created, launchGuardedHostSession checks sign-in for the selected provider from the worker process context (claude-code-cli via claude auth status, or an equivalent documented check per provider) and refuses when it is not signed in."; "The refusal names the provider, says it is not signed in for the worker, gives the operator remedy, and appears in arcadia production status as the Project launch blocker rather than only in the worker log."; "A signed-out provider takes no repository lease and no concurrency slot, and the next tick retries without counting against the repair budget."; "Regression tests cover a signed-in launch, a signed-out refusal with no lease taken, and the surfaced status reason.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-preflight-provider-signin-before-launch-2026-09-23-v2).

## 2026-09-23 — Completed arcadia/auto-resolve-planning-required

- **Did:** Completed Action arcadia/auto-resolve-planning-required from accepted evidence (Candidate 23885c2b270d112f0d5c94e27cdf2072077954e1).
- **Result:** Every declared acceptance criterion was accepted as met: "Reproduces the observed failure: an Action reaching the front of the dispatch pointer with no packet does not require a human or a separately-dispatched agent session to run `arcadia work plan` by hand before it can launch."; "When completing the Action needs no Decision-gated planning run, its packet is prepared deterministically through the existing packets.ts template system -- no new or inconsistent prompt scheme is introduced."; "When the Action genuinely needs a real, Decision-gated planning run (CodexPlanningRunApproval), that run is requested automatically, and the existing approval gate is preserved -- this Action never bypasses it."; "A currently-open production_operator_escalations row for this exact Action (see src/production/tick.ts, PR #579) clears once the packet is prepared or the planning run is requested, through the tick's normal resolution path -- not a special case."; "A deterministic test reproduces both branches: the no-Decision-needed case resolves automatically within a bounded number of ticks; the Decision-gated case requests the planning run and stops there, never bypassing approval."; "pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-auto-resolve-planning-required-2026-09-23).

## 2026-09-24 — Completed arcadia/pass-managed-claude-token-into-sessions

- **Did:** Completed Action arcadia/pass-managed-claude-token-into-sessions from accepted evidence (Candidate 4bf98372aa8dffe93255f75d32776f3eac7dd7d9).
- **Result:** Every declared acceptance criterion was accepted as met: "At claude-code-cli Session launch the worker reads the token from one documented file under the workspace config directory and passes it only into that Session process environment as CLAUDE_CODE_OAUTH_TOKEN; no other child process receives it."; "The worker refuses to use the file, with a named remedy, when it is readable by group or others, is empty, or is a symlink out of the workspace config directory."; "The token value never appears in logs, receipts, events, command lines visible to ps, packets, or error messages."; "The sign-in preflight from preflight-provider-signin-before-launch treats a valid token file as signed in for claude-code-cli."; "START_HERE documents the one-time operator setup (claude setup-token, then writing the file with 0600 permissions) and rotation, and a /runs operator button performs the write-and-verify step without the agent ever handling the value."; "Regression tests cover token pass-through, each refused file state, and absence of the value from logs and the tmux command line.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pass-managed-claude-token-into-sessions-2026-09-24).

## 2026-09-24 — Agent Ask log-manual-two-phase-planning-independent-review-2026-09-24

- **Did:** Ran docs/planning-process.md's two phases by hand in one Claude Code session for provider-based pre-PR code review, amending the draft independent-review Plan. This is a recorded manual use toward the deferred trigger for routing arcadia ask into Phase 1.
- **Result:** The operator asked whether the Ask capture utility could start this planning. It could not: after #595 an imperative Ask becomes a Planning Request with a packet, but nothing runs the Outcome Alignment Interview, and route-execution-shaped-asks-to-planning is queued after managed production. Lessons for that routing: (1) the planning-process template's intent outcome and milestone Asks would overwrite the Project Outcome and Milestone, so a Plan-scoped Outcome belongs on the Plan; (2) a Plan amendment cannot set Milestone and Actions in one Ask, so Phase 2 needs two Asks; (3) the interview found existing machinery (src/qa/prReview.ts, an inactive draft Plan, and a Private Practice Now proposal) that a capture-only path would have missed.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-24 — Completed arcadia/divide-instead-of-stall

- **Did:** Completed Action arcadia/divide-instead-of-stall from accepted evidence (Candidate de3ef94988bc98ad69e5fde04468ddd1fcc9b013).
- **Result:** Every declared acceptance criterion was accepted as met: "A split settlement marks the finished slice done and places remainder Actions immediately after it in the queue.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/go-refuses-stale-session-without-question-or-blocker immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-divide-instead-of-stall-2026-09-24).

## 2026-09-24 — Completed arcadia/auto-settle-pending-completions-before-dispatch

- **Did:** Completed Action arcadia/auto-settle-pending-completions-before-dispatch from accepted evidence (Candidate d6a18ded2859ea42457c909d6444b09e226e121e).
- **Result:** Every declared acceptance criterion was accepted as met: "Given a repository whose current pointer Action already has a drafted complete Ask in .arcadia/asks/, and whose evidence criteria match the Action's declared acceptance criteria verbatim, and whose candidate_revision differs from HEAD only because later commits landed after the draft, go/advance settles it deterministically and re-resolves the pointer without launching any coding-agent process."; "The same path refuses to auto-settle (and falls through to normal dispatch) when the preview reports any conflict, any required Decision, or evidence that does not verbatim-cover every declared acceptance criterion."; "A repository with no drafted complete Ask for the current pointer, or no locally resolvable Arcadia workspace, dispatches exactly as it does today with no behavior change."; "A test proves the auto-settle path end-to-end against a fixture repo: stale candidate_revision, clean re-preview, settled commit, pointer advanced -- and a second test proves the fallthrough when evidence is incomplete or a conflict exists."; "docs/agent-continuation-protocol.md and AGENTS.md's 'One session completes one Action' section are updated to describe when a session's settlement instead happens automatically before that session is ever launched.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-auto-settle-pending-completions-before-dispatch-2026-09-24-v2).

## 2026-09-24 — Completed arcadia/go-refuses-stale-session-without-question-or-blocker

- **Did:** Completed Action arcadia/go-refuses-stale-session-without-question-or-blocker from accepted evidence (Candidate 8a96ac97517ef2420647af8bf8b229e0b1a19416).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia go refuses to end a session with the current Action unchanged unless it records an operator question or external blocker.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask go-refuses-stale-session-without-question-or-blocker-2026-09-24).

## 2026-09-24 — Completed arcadia/combine-advance-monitor-next-into-one-brief

- **Did:** Completed Action arcadia/combine-advance-monitor-next-into-one-brief from accepted evidence (Candidate a7f949da3625bc82c0bcb57bedf2918a9605f8fe).
- **Result:** Every declared acceptance criterion was accepted as met: "A new broker operation (extending scripts/arcadia-go-broker.ts and src/goBroker.ts) runs the existing advance logic, the existing work-monitor preflight, and the existing next dispatch resolution in one process invocation from the prepared worktree, and returns one combined JSON response including the exact rendered dispatch-brief text the operator must see -- no separate `pnpm arcadia next` invocation is needed to produce that text."; "The existing standalone advance, work-monitor, and next commands are unchanged and keep working exactly as they do today for any other caller; this adds one new combined entry point rather than removing or altering the individual ones."; "A failure at any one of the three stages (for example: dispatch not resolvable, or work-monitor finding a preservation blocker) is reported with the same field-level specificity the standalone command would give for that stage, not swallowed or genericized by the combination."; "No model or AI call is introduced anywhere in the combined path; it remains exactly as deterministic as the three calls it replaces."; "arcadia-go.SKILL.md's step 3 is rewritten to issue exactly one launcher call from the prepared worktree and paste its returned brief verbatim as the opening chat message, replacing the current three-call sequence (advance broker, work-monitor broker, pnpm arcadia next); step 4's standalone work-monitor guidance is removed or marked redundant accordingly."; "Deterministic tests cover: the combined success path returns all three results including the rendered brief text; a failure injected at each of the three stages individually is reported with that stage's exact failure; and the standalone advance/work-monitor/next commands are proven unaffected by the change."; "Preserve a runnable operator QA artifact showing the exact before/after command and round-trip count from a prepared worktree.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-combine-advance-monitor-next-into-one-brief-2026-09-24).

## 2026-09-24 — Completed arcadia/cut-managed-production-tick-cost

- **Did:** Completed Action arcadia/cut-managed-production-tick-cost from accepted evidence (Candidate c2eb23af76079761126d55a458006fde27e7545d).
- **Result:** Every declared acceptance criterion was accepted as met: "The per-tick managed-production iteration no longer re-walks and re-parses unchanged Project trees every tick (observed cost drops from ~85s to seconds in a profiled run, with a before/after measurement recorded as evidence), and per-Project detection semantics are unchanged."; "A determinism-failing base-branch observation such as the living-songbook one is logged once and retried only when its inputs could have changed, rather than every ~70s tick, with an existing named failure log line retained."; "pnpm test and the core, Discord, and Dashboard builds pass, and codex/claude launch, refusal, and reconciliation behavior is unchanged.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-cut-managed-production-tick-cost-2026-09-24).

## 2026-09-24 — Completed arcadia/detect-duplicate-ids-and-dangling-refs

- **Did:** Completed Action arcadia/detect-duplicate-ids-and-dangling-refs from accepted evidence (Candidate d45ac13a1426ea2150b8ec51836bc210b1611dee).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia docs sync refuses to create a Decision whose numeric id already exists in docs/decisions/ and reports the collision as a named validation issue, so a new duplicate 0004/0005 can no longer be written (fixes Issue #268)."; "arcadia docs sync detects and reports as a named validation issue any open review item whose sourceInput or docRef points at a document that does not exist on disk, reproducing R195's dangling reference to a non-existent 0053 document (fixes Issue #267)."; "Historical duplicate Decision ids are not renumbered by this Action: the migration choice (renumber the later duplicates versus make the slug the canonical handle) is recorded as an open Decision before any renumbering is applied, and R195's disposition (re-point or reject) is decided there."; "Deterministic tests cover the duplicate-id refusal and the dangling-reference detection, including a clean corpus that stays accepted; existing docs sync ingestion of well-formed documents is unchanged; pnpm test and the core, Discord, and Dashboard builds pass."; "The Action closes GitHub Issues #267 and #268 when it merges.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-detect-duplicate-ids-and-dangling-refs-2026-09-24b).

## 2026-09-24 — Completed arcadia/surface-terminal-operator-approvals-in-runs

- **Did:** Completed Action arcadia/surface-terminal-operator-approvals-in-runs from accepted evidence (Candidate 9e9c0be3597e4a869fda69e600f1790c1f19c96a).
- **Result:** Every declared acceptance criterion was accepted as met: "/runs lists every pending Agent Ask and other terminal operator-only approval that blocks managed production, while excluding mechanics agents may safely perform."; "Each queue item offers one minimal recommended action plus an expandable details view that states evidence, cost, consequence, alternatives, and what the canonical settlement will change."; "Choosing an option invokes the existing fingerprinted canonical settlement path, preserves approval boundaries, and records one durable receipt.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/generate-operator-scripts-for-runs-approvals immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-surface-terminal-operator-approvals-in-runs-2026-09-24-v3).

## 2026-09-24 — Completed arcadia/release-committed-admissions-on-session-end

- **Did:** Completed Action arcadia/release-committed-admissions-on-session-end from accepted evidence (Candidate 74e339b3b8986d9278af4f088a9134e71af45d7c).
- **Result:** Every declared acceptance criterion was accepted as met: "When a Session backed by a committed production admission is reconciled to any terminal outcome (accepted completion, incomplete-resumable exit, failure, or operator stop), its admission is released through the existing releaseAdmission writer in the same transaction as the reconciliation."; "countLiveAdmissions no longer counts a committed admission whose Session is terminal; already-leaked committed admissions on an existing workspace stop counting without a manual database edit."; "A deterministic test reproduces Issue #610: with maxConcurrentSessions 1, one Session launches, completes, and a second Action is then admitted on the next tick instead of being refused concurrency_limit."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR closes Issue #610.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-release-committed-admissions-on-session-end-2026-09-24).

## 2026-09-25 — Completed arcadia/gate-dispatch-on-blocking-operator-items

- **Did:** Completed Action arcadia/gate-dispatch-on-blocking-operator-items from accepted evidence (Candidate ab893d28fc9e13cf2278381ae414f3dfaa755c2b).
- **Result:** Every declared acceptance criterion was accepted as met: "One shared function classifies every pending operator-only item (unsettled Agent Ask proposals, open Decisions) as blocking or alert, reusing the exact data surface-terminal-operator-approvals-in-runs already built rather than re-deriving it."; "An item is blocking when it names, or its Decision's action: field names, an Action the current dispatch resolution would otherwise select, or when it is the reason no Action in the current queue segment is eligible; every other pending item is an alert."; "When one or more blocking items exist, arcadia go/advance/next refuses to hand off a dispatch brief for agent work and instead prints each blocking item's title, recommended option and consequence, and the exact command to settle it — matching the existing per-Action blocker/operatorQuestion contract, not a second one."; "When only alert items exist, dispatch proceeds normally and the resolution additionally lists each alert's title and one-line consequence, newest first, capped at a small fixed count with a count of any remainder."; "This one gate is shared by the CLI (go, advance, next), the dashboard's equivalent status calls, and the Discord bot's dispatch-brief posting — none of them re-implements its own copy."; "Regression tests cover: a blocking item suppresses dispatch and is named exactly; an alert-only state dispatches normally with the alert list attached; zero pending items adds neither section; an item blocking one Project does not suppress dispatch for an unrelated Project.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-gate-dispatch-on-blocking-operator-items-2026-09-24-v2).

## 2026-09-25 — Completed arcadia/withhold-worker-lifecycle-from-sessions

- **Did:** Completed Action arcadia/withhold-worker-lifecycle-from-sessions from accepted evidence (Candidate 395ae7b5b8b827e0201743200a0f1a7e3b9d9e8a).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia worker stop, start, restart and install refuse, with a named reason, when the caller descends from a managed coding-agent Session, determined by a non-forgeable host-side check (such as the Session's recorded process tree or tmux server) rather than caller environment variables or working directory."; "The operator's own terminal and the launchd agent can still run every worker command unchanged."; "A deterministic test proves the refusal from a Session process even after it clears its environment and changes directory to the host workspace, and proves the unchanged operator and launchd paths."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR closes Issue #611 together with name-failing-preservation-check-and-bound-retries or refs it if that Action has not merged.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-withhold-worker-lifecycle-from-sessions-2026-09-25).

## 2026-09-25 — Completed arcadia/stop-killing-busy-workers

- **Did:** Completed Action arcadia/stop-killing-busy-workers from accepted evidence (Candidate 77d7e778bf07b3f086d63e12a7c6f79b824152d8).
- **Result:** Every declared acceptance criterion was accepted as met: "Hung-worker recovery in arcadia worker start and stop is driven by a liveness signal that no synchronous tick step can starve (for example a beat from a separate thread or process), not by lengthening the heartbeat threshold alone."; "A deterministic test holds the worker inside a synchronous step for longer than 26s and proves start neither signals nor replaces it, and that stop sends only its ordinary SIGTERM and reports the worker mid-tick without escalating to SIGKILL; a worker that stops progressing entirely is still recovered by both."; "The 170s and 292s stalls recorded in Issue #617 are investigated and their cause recorded in the PR, or recorded as not reproducible with the evidence gathered."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR closes Issue #617.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-stop-killing-busy-workers-2026-09-25).

## 2026-09-25 — Agent Ask activate-mc-site-tooling-plan-2026-09-25

- **Did:** Activated give-the-mission-control-site-repository-currently-ungoverned-no-agents-md at onboard-mission-control-site-tooling.
- **Result:** Operator-settled Plan transition. Previous Plan bootstrap-managed-production-to-build-flight-deck remains draft with completion state preserved. The operator picked 'Activate the draft Plan' from the prior handoff picker. No Action content changes; this Ask exists only to carry the settle-time --activate flag against the already-created draft Plan.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-25 — Completed arcadia/onboard-mission-control-site-tooling

- **Did:** Completed Action arcadia/onboard-mission-control-site-tooling from accepted evidence (Candidate 66106aa751e02c461718d9f4dbd4fd501849164a).
- **Result:** Every declared acceptance criterion was accepted as met: "The mission-control-site repository is registered as its own Project in the existing shared martianrover Arcadia workspace, with no new workspace created."; "The repository has an AGENTS.md/CLAUDE.md pair wired the same way as the arcadia repository."; "PROJECT.md and a first plan are committed in the mission-control-site repository."; "A coding-agent session opened in the mission-control-site repository can run arcadia next and receive a dispatch brief.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-onboard-mission-control-site-tooling-2026-09-25).

## 2026-09-25 — Completed arcadia/place-session-naming-screenshot

- **Did:** Completed Action arcadia/place-session-naming-screenshot from accepted evidence (Candidate f0f490ad0802a28d3fc7763d6a553b943dc7523e).
- **Result:** Every declared acceptance criterion was accepted as met: "The image file is committed into the mission-control-site repository under a clearly named asset path (no third-party asset-service dependency)."; "It is referenced from an answers page with descriptive alt text and a caption naming the session-naming feature, tagged/categorized in that page's frontmatter or nearby content so its subject is discoverable."; "It renders correctly on the deployed Cloudflare staging URL.".
- **Next:** Plan complete; activated Plan agent-ask-execution-queue from the explicit queue at arcadia/make-a-natural-language-agent-ask-propose-the-concrete-canonical-effect-when-the.
- **Blockers:** None recorded by this settlement (Agent Ask complete-place-session-naming-screenshot-2026-09-25-v2).

## 2026-09-25 — Agent Ask reactivate-bootstrap-production-plan-2026-09-25

- **Did:** Activated bootstrap-managed-production-to-build-flight-deck at name-failing-preservation-check-and-bound-retries.
- **Result:** Operator-settled Plan transition. Previous Plan agent-ask-execution-queue remains draft with completion state preserved. Operator instruction 2026-09-25: arcadia go should choose only Actions on the critical path to automated production. activate-mc-site-tooling-plan-2026-09-25 returned this Plan to draft, and when that Plan finished, cross-Plan Go selected agent-ask-execution-queue, which is off the path. No Action content changes; this Ask carries the settle-time --activate flag, starting at name-failing-preservation-check-and-bound-retries.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-25 — Completed arcadia/preserve-candidates-across-base-advance

- **Did:** Completed Action arcadia/preserve-candidates-across-base-advance from accepted evidence (Candidate bf99dd992b1e6120563e2e4ad6f9dec800c5c5b8).
- **Result:** Every declared acceptance criterion was accepted as met: "Manual and protected preservation accept a candidate whose base branch advanced after preparation when the candidate still merges cleanly onto the new base, and refuse with a message naming the old base, the new base and the recovery when it does not."; "Preservation compares the candidate's Action definition against the Session's own dispatched Action, not resolveDispatch's pointer Action, so a non-pointer Session can be preserved."; "Deterministic tests cover a base that advanced cleanly (preserved), a conflicting advance (named refusal), and a non-pointer Action (preserved)."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR closes Issue #539.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-preserve-candidates-across-base-advance-2026-09-25).

## 2026-09-25 — Completed arcadia/make-a-natural-language-agent-ask-propose-the-concrete-canonical-effect-when-the

- **Did:** Completed Action arcadia/make-a-natural-language-agent-ask-propose-the-concrete-canonical-effect-when-the from accepted evidence (Candidate c441d9152903e08cea36b28103cb00ec3ad025c4).
- **Result:** Every declared acceptance criterion was accepted as met: "When natural text names an existing plan slug, Action id, or Decision id that resolves in the destination Project, the preview proposes the specific create or amend effect against that target rather than a bare interpretation effect."; "Resolution is deterministic and makes zero model calls; only exact identifiers already present in checked-in documents are matched, and no priority, date, dependency, approval, or Project ownership is inferred."; "When no identifier resolves, or more than one resolves ambiguously, the existing interpretation Decision path is preserved unchanged, and the receipt names the candidates it considered and rejected."; "A resolved proposal still requires operator acceptance and still opens a focused Decision whenever it would materially change Project ownership, acceptance criteria, authority, or queue position."; "Focused tests cover a resolved plan reference, a resolved Action reference, a resolved Decision reference, an unresolvable reference, an ambiguous reference, and byte-stable replay of each.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-natural-ask-target-resolution-2026-09-25-v3).

## 2026-09-25 — Completed arcadia/name-failing-preservation-check-and-bound-retries

- **Did:** Completed Action arcadia/name-failing-preservation-check-and-bound-retries from accepted evidence (Candidate 587877f182a5f8b3f7c3d99237315b8618622496).
- **Result:** Every declared acceptance criterion was accepted as met: "The 'Declared preservation validation failed or was skipped.' refusal returned by the preserve broker carries non-empty details naming each failing or skipped check, its command, and its exit status or skip reason."; "The preserve broker or Session controller, not only the Session brief, enforces a bounded number of identical preservation refusals per Session; when the limit is reached it records the refusal and the Session is reconciled as an incomplete exit."; "Deterministic tests cover a failing check (details name it), a skipped check (details name the skip reason), and a Session that reaches the identical-refusal limit and is recorded incomplete."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR refs Issue #611.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-name-failing-preservation-check-and-bound-retries-2026-09-25).

## 2026-09-25 — Completed arcadia/honor-policy-providers-at-launch

- **Did:** Completed Action arcadia/honor-policy-providers-at-launch from accepted evidence (Candidate 5562e6e3ae6ee7e625c6c53c792dd99ed3897bbd).
- **Result:** Every declared acceptance criterion was accepted as met: "While a standing production policy is active, every build-packet preparation path (work plan, ask, planning promotion) selects only among the policy scope.providers when a compliant permitted provider exists, and records why when none does."; "buildLaunchPreview reports a named prerequisite when the selected or packet-bound provider is not in the active policy scope.providers, naming the provider, the permitted list, and the remedy (re-grant or re-prepare the packet)."; "The managed-production tick logs a launch refusal with its named prerequisites instead of the generic not-ready message, and does not repeat an identical refusal line on every tick."; "Regression tests cover a packet bound to a forbidden provider, a permitted-provider packet preparation under an active policy, and the deduplicated refusal log.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-honor-policy-providers-at-launch-2026-09-25).

## 2026-09-25 — Completed arcadia/refuse-packets-without-validation-commands

- **Did:** Completed Action arcadia/refuse-packets-without-validation-commands from accepted evidence (Candidate 525bc9c1ccb584f4e8f2b65ebe4ecddaa8085689).
- **Result:** Every declared acceptance criterion was accepted as met: "Build-packet preparation refuses, naming the remedy arcadia project metadata <project> --validation-command <command>, when the Project's validation_commands list is empty."; "buildLaunchPreview reports the same condition as a named prerequisite, and the managed-production tick escalates it once through production_operator_escalations instead of launching."; "A deterministic test covers the empty-list refusal and an unchanged launch for a Project with declared commands."; "pnpm test and the core, Discord and Dashboard builds pass, and the PR closes Issue #572.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-refuse-packets-without-validation-commands-2026-09-25-v2).

## 2026-09-25 — Completed arcadia/fix-decision-approve-missing-commit

- **Did:** Completed Action arcadia/fix-decision-approve-missing-commit from accepted evidence (Candidate 37e3f28af1dba783856003e337fa3791b49d715e).
- **Result:** Every declared acceptance criterion was accepted as met: "Answering a Decision with a plain (non-defer) effect via arcadia decision approve leaves the repository clean (no uncommitted changes) immediately after the command returns, with the Decision file change committed locally and not pushed."; "A test covers a plain-answer decision approve and asserts the working tree is clean after the command runs."; "The pull request that lands this fix includes Closes #645 in its body.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-decision-approve-missing-commit-2026-09-25).

## 2026-09-26 — Completed arcadia/resolve-cross-plan-dependency-ids

- **Did:** Completed Action arcadia/resolve-cross-plan-dependency-ids from accepted evidence (Candidate 11ce4586adae545515d8189c728db13ba272f929).
- **Result:** Every declared acceptance criterion was accepted as met: "canonicalOrder (src/scheduling/order.ts) resolves a depends_on id first within the same Plan, then across the same Project's Plans as plan/<slug>#<action-id>; an id that resolves to a done Action on the base branch is satisfied."; "A depends_on id that does not resolve to any known Action within the same Project produces a dependency_unresolved wait reason instead of being treated as satisfied, and the Action does not enter the ready set."; "Deterministic tests cover: a same-Plan dependency, a cross-Plan dependency, a dependency that lands after being unresolved on an earlier tick, and an id that never resolves; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-resolve-cross-plan-dependency-ids-2026-09-26-r2).

## 2026-09-26 — Completed arcadia/resolve-ambiguous-and-cross-project-dependency-ids

- **Did:** Completed Action arcadia/resolve-ambiguous-and-cross-project-dependency-ids from accepted evidence (Candidate 4257e6bc1404ee1d6f6bc197113e8acb33201fee).
- **Result:** Every declared acceptance criterion was accepted as met: "A depends_on id may name another Project; an id that resolves to more than one Action across Plans or Projects is reported as dependency_unresolved (ambiguous) and never resolved to either, in both collectUnmetDependencies (src/docs/dispatch.ts) and canonicalOrder (src/scheduling/order.ts)."; "The plan parser (src/docs/parse.ts) detects and reports a dependency cycle that spans Plans, not only one confined to a single Plan."; "An Action that stays dependency_unresolved for more than one worker tick is surfaced as an operator escalation (src/production/tick.ts) naming the unresolved id, instead of waiting silently."; "Deterministic tests cover: cross-Project resolution, an ambiguous id refused across Plans or Projects, a cross-Plan cycle detected and reported at parse time, and an unresolved dependency escalated after one tick; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-resolve-ambiguous-and-cross-project-dependency-ids-2026-09-26).

## 2026-09-26 — Completed arcadia/enforce-concurrency-gate-at-admission

- **Did:** Completed Action arcadia/enforce-concurrency-gate-at-admission from accepted evidence (Candidate 9094f1c616ea1fece16f8eb4fd4261f8872c0e5c).
- **Result:** Every declared acceptance criterion was accepted as met: "issueAdmission (src/production/policy.ts) caps effective concurrency at 1 on every admission, whatever maxConcurrentSessions the stored scope carries, unless plan/bootstrap-managed-production-to-build-flight-deck#prove-two-action-unattended-production and plan/bootstrap-managed-production-to-build-flight-deck#prove-concurrent-ready-set-admission are both done on the base branch; a refused admission names both ids."; "The check runs on every admission and names both Actions by Plan-qualified id, so reopening either Action restores the cap without deactivating the policy, and a later change of active Plan neither lifts nor permanently locks the gate."; "production preview and activate with --concurrency greater than 1 report the effective cap and its reason while the gate is closed, instead of silently recording a limit that will not be honoured."; "The only way to exceed the cap before both proofs are done is an explicit, expiring rehearsal exception on the operator-granted policy scope that names prove-concurrent-ready-set-admission; it lapses at its expiry or on deactivation, and nothing else lifts the cap."; "Deterministic tests cover: the cap holding for a stored scope above 1 while the gate is closed, including a scope written directly without passing through activation; the cap lifting once both Actions are done; the cap returning when one is reopened; and the rehearsal exception being honoured only before its expiry; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-enforce-concurrency-gate-at-admission-2026-09-26-v2).

## 2026-09-27 — Completed arcadia/rewire-dependents-on-split

- **Did:** Completed Action arcadia/rewire-dependents-on-split from accepted evidence (Candidate f670910d53356146ad081f0753ccf583f6f727ef).
- **Result:** Every declared acceptance criterion was accepted as met: "When a split settles (src/ask/settlement.ts), every Action whose depends_on names the split Action also gains the remainder Action ids, so no dependent becomes ready while any remainder is still open."; "Any readiness or gate check that requires a named Action to be done, including enforce-concurrency-gate-at-admission, also requires every remainder Action split from it to be done."; "Deterministic tests cover: a dependent that stays blocked after a split until its remainder is done, and the concurrency gate staying closed when one of its proof Actions is split with an open remainder; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-rewire-dependents-on-split-2026-09-27-v2).

## 2026-09-27 — Completed arcadia/fix-action-intent-target-ref-amendments

- **Did:** Completed Action arcadia/fix-action-intent-target-ref-amendments from accepted evidence (Candidate 7550b46b1874cb8d53fa8366a789427dcce65dbe).
- **Result:** Every declared acceptance criterion was accepted as met: "Settling an intent: action Ask with no envelope target_ref amends every child that carries target_ref: action/<id> and creates only children without one, in src/ask/settlement.ts, exactly as its draft preview reports."; "A child target_ref naming an Action that does not exist is refused at preview with a named reason, never settled as a creation."; "Deterministic tests cover a mixed bundle of amended and created children settling to the previewed effects, and the refused missing target; Closes #654; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-action-intent-target-ref-amendments-2026-09-27-v2).

## 2026-09-27 — Completed arcadia/release-admission-on-every-launch-failure

- **Did:** Completed Action arcadia/release-admission-on-every-launch-failure from accepted evidence (Candidate cd949a9594dcceef44eb933bdbc3b350aff62ce5).
- **Result:** Every declared acceptance criterion was accepted as met: "Every failure path in src/sessions/launch.ts after issueAdmission -- worktree preparation, prepareSession, tmux start, and the commitAdmission recheck -- calls releaseAdmission for that admission, not only the lease-race path."; "A crash between issue and commit leaves at most one uncommitted admission, which expires within the existing 30-second receipt TTL and is then not counted by countLiveAdmissions."; "Deterministic tests inject a failure at each path and show the live admission count back at its prior value immediately afterwards; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-release-admission-on-every-launch-failure-2026-09-27).

## 2026-09-27 — Completed arcadia/add-fixture-coding-agent-provider

- **Did:** Completed Action arcadia/add-fixture-coding-agent-provider from accepted evidence (Candidate 11b4451468264316fbae8c4d0cb9b20184e85ca5).
- **Result:** Every declared acceptance criterion was accepted as met: "A fixture provider launches through the same adapter, tmux and admission path as real providers, sleeps for a configured duration, edits one declared file in its candidate, and exits with a configured outcome (completed, failed, stalled with no output, or crashed)."; "The fixture provider is never selected automatically: production admits it only when the active policy scope names it in providers, and every receipt, Session and completion it produces is marked simulated so it can never be cited as live proof."; "Deterministic tests cover each configured outcome reaching the matching reconciliation result, and the refusal when the policy scope does not name the fixture provider; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-add-fixture-coding-agent-provider-2026-09-27).

## 2026-09-27 — Completed arcadia/tidy-quarantine-instead-of-delete

- **Did:** Completed Action arcadia/tidy-quarantine-instead-of-delete from accepted evidence (Candidate c00646d73654386bdbeade39671b464460787fd3).
- **Result:** Every declared acceptance criterion was accepted as met: "Branch retirement is one git update-ref --stdin transaction that verifies the tip, creates refs/arcadia/tidy/<run>/heads/<branch>, and deletes refs/heads/<branch>, with the branch reflog preserved; the git branch -d shortcut and new archive/tidy tags are no longer used."; "Worktree retirement pins HEAD under refs/arcadia/tidy/<run>/worktrees/<id>, then renames the worktree directory and its .git/worktrees/<id> admin directory into .git/arcadia-tidy/quarantine/<run>/, refusing (never copying) across filesystems."; "A missing worktree has its admin directory quarantined and HEAD pinned rather than being removed by git worktree prune, and tidy refuses when its path sits under an unmounted volume."; "arcadia tidy undo <run> restores the exact prior git worktree list, refs, and file trees including gitignored files, and a test proves it."; "A test proves gitignored files and a detached HEAD whose commits no ref contains both survive tidy --apply."; "START_HERE.md describes quarantine, undo, and the listing command.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-tidy-quarantine-instead-of-delete-2026-09-27).

## 2026-09-27 — Completed arcadia/tidy-harden-merge-and-liveness-verdicts

- **Did:** Completed Action arcadia/tidy-harden-merge-and-liveness-verdicts from accepted evidence (Candidate 7d9147c693cb3f7f727b2995502618a59a905702).
- **Result:** Every declared acceptance criterion was accepted as met: "The pull-request proof requires the local branch tip to be an ancestor of the PR headRefOid, ignores cross-repository PRs, and fails closed when headRefOid is not in the local object store."; "A worktree whose branch reflog holds only its creation entry, or that saw activity inside a configurable grace window, or that is the cwd of a live process, or that is git-worktree-locked, is reported protected."; "Under the apply interlock every branch is re-assessed with evaluateMerge and skipped if it is now checked out in any worktree."; "Regression tests cover branch-name reuse after merge, a fork PR name collision, a fresh desktop-agent worktree at the base tip, and a branch checked out between preview and apply.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-tidy-harden-merge-and-liveness-verdicts-2026-09-27).

## 2026-09-28 — Completed arcadia/tidy-journal-recovery-and-conservation-tests

- **Did:** Completed Action arcadia/tidy-journal-recovery-and-conservation-tests from accepted evidence (Candidate 000062bb5b144a328e9949eea9b9821af852cc03).
- **Result:** Every declared acceptance criterion was accepted as met: "Each quarantine step is written to an fsynced journal before it runs, and tidy startup rolls an interrupted run forward or back deterministically."; "A seeded generator of repository states (squash, rebase, detached HEADs, ignored files, missing directories, reused names, injected races) asserts that every reachable commit and every worktree file byte before tidy --apply is still reachable or quarantined after it."; "The same generator asserts that undo restores the exact prior state and that a second tidy --apply is a no-op.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-tidy-journal-recovery-and-conservation-tests-2026-09-28).

## 2026-09-28 — Agent Ask pr-opened-arcadia-pr750

- **Did:** Shipped! Every future Arcadia PR now gets a Discord shout the moment it opens, and again the moment it truly needs your call: https://github.com/pmark/arcadia/pull/750
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-28 — Agent Ask pr-opened-arcadia-pr751

- **Did:** The Way now says it out loud: "Nothing is ever lost" joined the Constitution and AGENTS.md as the principle beneath defect capture, deferral triggers, and settle-before-push. Constitution change, so this one is yours to merge: https://github.com/pmark/arcadia/pull/751
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-28 — Agent Ask pr-ready-arcadia-pr750-approval-boundary-2026-09-27

- **Did:** Ready for your call: PR 750 adds the standing rule authorizing these very Discord PR pings, so it counts as changing agent authority -- Merge on green wont touch it. CodeRabbit approved, all checks green. https://github.com/pmark/arcadia/pull/750
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-28 — Agent Ask pr-ready-arcadia-pr751-constitution-change-2026-09-27

- **Did:** Ready for you: PR 751 adds "Nothing is ever lost" to the Constitution and the Way. CodeRabbit approved, all 8 checks green, and it is yours to merge because it touches the Constitution. One open call is folded in: CodeRabbit questioned whether the Constitution bullet meets Decision 0020's admission test; keep it as written, or ask to drop it to Way practice only. Merge button is near the bottom of the Conversation tab: https://github.com/pmark/arcadia/pull/751
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-28 — Completed arcadia/load-test-workspace-db-contention

- **Did:** Completed Action arcadia/load-test-workspace-db-contention from accepted evidence (Candidate 70153e206286778a66712204e0b5a2d342892caa).
- **Result:** Every declared acceptance criterion was accepted as met: "A repeatable test starts at least eight separate processes against one WAL workspace database, each running production admission issue/commit/release, Action claim reserve/release, and settlement-sized write transactions in a loop."; "The test reports surfaced SQLITE_BUSY errors, the longest write-lock wait, and the longest single write transaction; it passes only with zero surfaced errors and a longest wait under the busy_timeout set in src/db/connection.ts."; "The measured writer count and waits are recorded in docs/production-scheduling.md as the tested basis for maxConcurrentSessions; any write transaction that holds the lock across a git or filesystem call is named and filed as a bug Issue; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-load-test-workspace-db-contention-2026-09-28).

## 2026-09-28 — Agent Ask pr-opened-arcadia-pr758

- **Did:** Load-tested the workspace DB with 8-32 concurrent writer processes: zero SQLITE_BUSY, worst lock wait 394 ms vs a 15 s timeout, so maxConcurrentSessions now has a measured basis — https://github.com/pmark/arcadia/pull/758
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/fix-rehearsal-fixture-validation-command

- **Did:** Completed Action arcadia/fix-rehearsal-fixture-validation-command from accepted evidence (Candidate b9ea24c5fad60a9cc0e25d7f9c5b45d1eed3e1d5).
- **Result:** Every declared acceptance criterion was accepted as met: "#726: The v5 fixture declares scripts/check-marker.mjs (committed at genesis) as its validation command instead of a file that does not exist yet for Action A.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-rehearsal-fixture-validation-command-2026-09-29).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr762

- **Did:** Closed out the rehearsal-fixture validation-command defect (#726): the v5 fixture already ships a check that can pass for both Actions, so the pointer moves on to unattended Claude launch — https://github.com/pmark/arcadia/pull/762
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/enable-unattended-claude-session-launch

- **Did:** Completed Action arcadia/enable-unattended-claude-session-launch from accepted evidence (Candidate 43eb17b26ceb053d28d43b27e5aef06c87e71a04).
- **Result:** Every declared acceptance criterion was accepted as met: "#727: A Claude Session launched by the worker runs non-interactively and exits on its own, with no approval bypass."; "#698: go-broker install pre-trusts Claude Code's global worktree root so a fresh Session never hits the interactive 'trust this folder' dialog.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-enable-unattended-claude-session-launch-2026-09-28).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr764

- **Did:** Unattended Claude Sessions now launch headless with --print and the global worktree root is pre-trusted — no more hung trust dialogs: https://github.com/pmark/arcadia/pull/764
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Agent Ask pr-ready-arcadia-pr764-permission-posture-2026-09-28

- **Did:** PR 764 is green and CodeRabbit-approved, but it sets unattended Claude Sessions to run with acceptEdits, so the permission posture is your call before it merges: https://github.com/pmark/arcadia/pull/764 (merge button is near the bottom of the Conversation tab).
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/keep-action-claim-while-candidate-unmerged

- **Did:** Completed Action arcadia/keep-action-claim-while-candidate-unmerged from accepted evidence (Candidate c57bbf352a79cf3aa9ca2ff27d976ea8ba8ffc55).
- **Result:** Every declared acceptance criterion was accepted as met: "An Action claim whose worktree reservation (AGENT_WORKTREE_RESERVATION_MS, src/sessions/index.ts) has passed its 24-hour window is kept while its candidate branch or pull request is unmerged, and is released when the candidate merges or is explicitly abandoned."; "Both launch paths (launchGuardedHostSession and arcadia go) refuse to dispatch an Action whose claim is held this way, and name the unmerged candidate."; "Deterministic tests cover a claim older than 24 hours with an unmerged candidate refusing re-dispatch, and releasing once the candidate merges; Closes #549; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-keep-action-claim-while-candidate-unmerged-2026-09-28).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr769

- **Did:** PR #769 is up: an Action claim now holds past 24 hours while its candidate PR is unmerged, so neither arcadia go nor production can dispatch the same Action twice (Closes #549). https://github.com/pmark/arcadia/pull/769
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/harden-agent-ask-settlement-races-and-state

- **Did:** Completed Action arcadia/harden-agent-ask-settlement-races-and-state from accepted evidence (Candidate f414d243a45b92ce7478cb2f871e41c8a1a0ecb6).
- **Result:** Every declared acceptance criterion was accepted as met: "#296: settle --revision only hard-fails on genuinely stale input, matching what --preview's fingerprint already reported."; "#304: agent-ask draft refuses to produce a completion Ask that is un-applicable at its own recorded candidate_revision."; "#320: decision approve --dry-run replay of an applied deferral receipt is covered by a test and behaves correctly."; "#321: An archived complete Ask's candidate_revision matches what the Mission Log records, not the settle commit."; "#505: applyDecisionDeferral writes the pointer pair under a lock or compare-and-set so it cannot clobber a concurrent write."; "#507: arcadia action settle prints the correct Next action under concurrent settlement."; "#512: agent-ask settle --apply's auto-commit succeeds because it no longer stages its own gitignored archive file."; "#592: agent-ask draft does not report an already-settled .arcadia/asks file as an auto-discover failure."; "#598: agent-ask settle bumps a Plan's updated date when it amends that Plan."; "#609: production activate's --expect-revision flag matches preview's expectedRevision field name."; "#639: attemptSettleOneDraft only refreshes a stale candidate_revision when the refreshed evidence still verbatim-covers every criterion, not by ancestry alone."; "#663: review approve --no-execute routes the packet's sourceInput correctly instead of through the general intent classifier.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-harden-agent-ask-settlement-races-and-state-2026-09-28).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr770

- **Did:** Twelve Agent Ask settlement bugs squashed in one go: stale-revision refusals, unlocked deferral writes, wrong Next action, ignored-archive commit failures and more are fixed in https://github.com/pmark/arcadia/pull/770
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/harden-dispatch-and-claim-lifecycle

- **Did:** Completed Action arcadia/harden-dispatch-and-claim-lifecycle from accepted evidence (Candidate b001ee3df011e3683b97df48adfdf22c4fa96ae8).
- **Result:** Every declared acceptance criterion was accepted as met: "#459: go's refusal message's allowedPrefixes list includes opencode/, matching what SAFE_TASK_BRANCH actually allows."; "#464: selectCompliantCodingAgent's capacityRefusals parameter receives capacity refusals, not launch-adapter refusals."; "#494: resolveDispatch reports an Action with status: blocked as not dispatchable, matching the ready set and scheduler."; "#549: An Action claim does not expire at 24h while its candidate is still unmerged, so arcadia go cannot re-dispatch a live Action."; "#621: arcadia go's worktree-preparation branching is gated by the same resolveOperatorGate classification as launch, so it never prepares a worktree for an Action a pending operator item blocks."; "#625: An Action claim (agent_worktree_reservations) is released once its worktree no longer exists, instead of outliving it and refusing dispatch."; "#733: An Action claim is released once the claiming worktree's PR is confirmed merged (landed)."; "#608: Base-branch-advance does not silently revert a manual git reset on a DB-active Project.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-harden-dispatch-and-claim-lifecycle-2026-09-28).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr771

- **Did:** PR #771 is up: stale Action claims now release themselves when their worktree vanishes or their PR merges, go refuses to prepare gated worktrees, and the worker stops silently undoing your manual resets. https://github.com/pmark/arcadia/pull/771
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/improve-agent-ask-settle-usability

- **Did:** Completed Action arcadia/improve-agent-ask-settle-usability from accepted evidence (Candidate e9c41b1d90e4e7cda3067d2a65d0dc7ec271fef1).
- **Result:** Every declared acceptance criterion was accepted as met: "#718: agent-ask settle's documentation or error output shows a combined usage example covering the required flag combination and preview-fingerprint requirement."; "#722: split settlement chooses its next_action pointer after the compare-and-set retry, not before, so it cannot reflect a stale dependent set.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-improve-agent-ask-settle-usability-2026-09-29).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr772

- **Did:** Opened a PR that makes agent-ask settle self-explaining and fixes split settlement picking a stale next pointer: https://github.com/pmark/arcadia/pull/772
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/soak-rehearsal-harness-until-clean

- **Did:** Completed Action arcadia/soak-rehearsal-harness-until-clean from accepted evidence (Candidate 83470e71c8154ef2b90bc6676125e4a27150141b).
- **Result:** Every declared acceptance criterion was accepted as met: "A single documented command runs tests/rehearsal-two-action.test.ts repeatedly against a freshly prepared fixture each iteration, and refuses to start when the fixture shows leftover repair budget, stale handoffs, live claims or a reused request_id."; "The loop stops on any of: N consecutive clean iterations (default 5), a configured iteration or token budget, or the same failure recurring after three fix attempts; each stop reason is printed and recorded."; "Every failing iteration files or updates one bug Issue in the owning repository with evidence and file:line, and only a failure that blocks the loop becomes a fix; non-blocking failures stay Issues."; "The loop never merges a change to the concurrency gate, admission policy or approval boundaries; such a fix is left as an open pull request for the operator."; "Deterministic tests cover the clean-fixture refusal, each stop condition, and the gate-file merge refusal; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-soak-rehearsal-harness-until-clean-2026-09-29).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr804

- **Did:** A bounded soak loop for the hermetic rehearsal harness just landed in a PR: it stops on clean streaks, budgets or repeat failures and files one Issue per failing iteration. https://github.com/pmark/arcadia/pull/804
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/stabilize-test-and-build-infra

- **Did:** Completed Action arcadia/stabilize-test-and-build-infra from accepted evidence (Candidate 905db62e240b334ac7e289c831daf61d0b9bb763).
- **Result:** Every declared acceptance criterion was accepted as met: "#452: pnpm test does not flake into 30s timeouts on CLI/discord subprocess tests under file parallelism."; "#480: eslint's type-aware rules do not report false positives in a prepared worktree that are absent on the main checkout."; "#514: The packageBoundary beforeAll build completes within vitest's 10s hook timeout on a clean checkout."; "#557: Preservation check binding resolves dotted local Python submodule imports.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-stabilize-test-and-build-infra-2026-09-29).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr805

- **Did:** PR opened: test timeouts stabilized and dotted Python imports now bound in preservation checks - https://github.com/pmark/arcadia/pull/805
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/fix-worker-and-dashboard-operational-bugs

- **Did:** Completed Action arcadia/fix-worker-and-dashboard-operational-bugs from accepted evidence (Candidate 3472f047d41cc73c8095f4e84c9ed8df796df883).
- **Result:** Every declared acceptance criterion was accepted as met: "#392: The dashboard's production toggle does not re-derive scope.actions on reactivation."; "#430: services.sh restart does not tear down all services when a single 2s health probe times out."; "#450: The recovery script does not report failure before worker transports are actually ready."; "#560: Worker install tests do not write to the real ~/Library/LaunchAgents/com.arcadia.worker.plist."; "#569: add-arcadia-push-field-to-board.sh does not write a pnpm warning line into schedule-status.json."; "#582: The dashboard /runs page reports the worker's actual running/stopped state, matching the real pidfile format.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-worker-and-dashboard-operational-bugs-2026-09-29).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr807

- **Did:** Six operational bugs (production reactivation scope, restart retry, recovery readiness, install-test isolation, schedule JSON, /runs worker state) are fixed and up for review: https://github.com/pmark/arcadia/pull/807
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/prove-contract-20-completion-gate

- **Did:** Completed Action arcadia/prove-contract-20-completion-gate from accepted evidence (Candidate 1f28e68fe5755e79e4ede4307b34ff5129e8d8cc).
- **Result:** Every declared acceptance criterion was accepted as met: "#555: Contract-20's false-agent-completion quality gate is proven by a test, with an owning Action recorded.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prove-contract-20-completion-gate-2026-09-29).

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr810

- **Did:** Contract-20 false-agent-completion gate now has a proving test and an owner, closing #555: https://github.com/pmark/arcadia/pull/810
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Agent Ask pr-opened-arcadia-pr812

- **Did:** Session signal catalog and pure classifier are up for review: Arcadia can now tell a rate limit, login failure or approval prompt from a real stall. https://github.com/pmark/arcadia/pull/812
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-29 — Completed arcadia/session-signal-catalog-and-classifier

- **Did:** Completed Action arcadia/session-signal-catalog-and-classifier from accepted evidence (Candidate cb80d8a4fc29d5fde69063780d3916e8735628db).
- **Result:** Every declared acceptance criterion was accepted as met: "A regex catalog recognizes provider rate/usage limits, auth or scope failures, permission prompts, sandbox denials, context exhaustion, and repeated-command loops from pane text."; "A pure classifier combines process, pane, git, Run, preservation, drafted-Ask, PR and claim signals into one state from a documented closed set, each state mapped to one action."; "The classifier documents an explicit precedence order for overlapping signals, so a provider limit, auth failure, or permission prompt is never classified as a stall when pane or process signals also overlap.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/replay-real-pane-transcripts-through-classifier immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-session-signal-catalog-and-classifier-2026-09-29).

## 2026-09-30 — Completed arcadia/raise-red-alert-on-stop-the-line-failures

- **Did:** Completed Action arcadia/raise-red-alert-on-stop-the-line-failures from accepted evidence (Candidate fc8ddd4f30db64804f3fa35b3f26fd6112d78597).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/arcadia-semantics.md defines a red alert as a managed-production failure that meets the Stop the line test, and lists the triggers: an admission refused on consecutive ticks, a Session past its stall window, a failed reconcile, and a failure repeating after the repair budget."; "The worker tick detects each trigger with no model call and records one red alert per distinct failure, with the Project, Action, Session id, trigger, first-seen time, and the log or artifact path that shows the cause; a repeat of the same failure updates the alert instead of creating another."; "Each new red alert posts once to the configured notification channel with its request id, the Action, the trigger and a link to the evidence, and production status lists open red alerts before every other section."; "Deterministic tests cover each trigger raising exactly one alert, a repeat updating it, and an alert clearing when the failure resolves; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-raise-red-alert-on-stop-the-line-failures-2026-09-29).

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr815

- **Did:** Red alerts are coming: the worker tick now raises one deduplicated alert with evidence when production hits a stop-the-line failure. https://github.com/pmark/arcadia/pull/815
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Completed arcadia/diagnose-red-alerts-and-propose-the-fix

- **Did:** Completed Action arcadia/diagnose-red-alerts-and-propose-the-fix from accepted evidence (Candidate e98f28a4fc132121e07241dfc0966d5582141e12).
- **Result:** Every declared acceptance criterion was accepted as met: "An open red alert starts at most one bounded diagnosis with a declared token budget, which reads the alert evidence, files or updates one bug Issue with file:line evidence, and records a proposed fix Action through an Agent Ask."; "A diagnosis whose fix touches the concurrency gate, admission policy, approval boundaries or credentials stops at an open pull request for the operator and is never merged automatically."; "A diagnosis that exceeds its budget or finds no cause records that fact on the alert and leaves it open and visible; it does not retry."; "Deterministic tests cover the single-diagnosis limit, the budget stop, and the safety-gate refusal; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-diagnose-red-alerts-and-propose-the-fix-2026-09-29).

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr816

- **Did:** Red alerts can now get one bounded, budget-capped diagnosis that files the Issue and drafts the fix Action (off by default, so no model spend until you flip the flag): https://github.com/pmark/arcadia/pull/816
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Completed arcadia/prove-red-alert-with-injected-failures

- **Did:** Completed Action arcadia/prove-red-alert-with-injected-failures from accepted evidence (Candidate 0d52080596eb239bce374dcc7236c81495a97015).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/rehearsal-two-action.test.ts or a sibling suite injects a stalled Session, a refused admission on consecutive ticks and a failed reconcile through tests/helpers/rehearsalHarness.ts, and asserts each raises its red alert with evidence."; "The suite asserts the alert posts one notification and starts one bounded diagnosis, and that resolving the failure clears the alert."; "The suite runs in the standard pnpm test run with no live production grant and no network; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prove-red-alert-with-injected-failures-2026-09-29).

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr817

- **Did:** Red alerts now have an end-to-end proof: stalled Sessions, refused admissions and failed reconciles are injected into the rehearsal harness, each raising one alert, one notification and one bounded diagnosis, then clearing. https://github.com/pmark/arcadia/pull/817
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr818

- **Did:** A Decision PR is open to revive prove-two-action-unattended-production now that the codex-cli v5 rehearsal ran both Actions unattended: https://github.com/pmark/arcadia/pull/818
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Completed arcadia/fix-docs-sync-paused-project-handling

- **Did:** Completed Action arcadia/fix-docs-sync-paused-project-handling from accepted evidence (Candidate 8fce4896a14e0a11def405839718c310b3c078ee).
- **Result:** Every declared acceptance criterion was accepted as met: "#298: Agent Ask v1 can set a Project's status, so pausing/reactivating no longer requires a hand edit of PROJECT.md."; "#299: docs sync --all has a defined, tested scope for whether it ingests paused Projects."; "#300: Ask routing (resolveProjectReference / resolveProjectContextFromRequest) does not resolve a paused Project."; "#455: arcadia docs sync no longer silently omits documents whose frontmatter declares an unrecognized type; it reports them."; "#662: docs sync --project cannot mutate another project's work_item when a plan slug and action id collide.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-docs-sync-paused-project-handling-2026-09-30).

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr821

- **Did:** The phone dashboard redesign now has a mapped architecture and a three-slice governed draft, with Flight Deck kept standalone: https://github.com/pmark/arcadia/pull/821
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Agent Ask pr-ready-arcadia-pr821-plan-acceptance-2026-09-29

- **Did:** The phone dashboard architecture passed CodeRabbit and CI; it carries Decision 0077 and needs your merge and separate draft-Plan acceptance. The bounded acceptance button is available on Runs: https://github.com/pmark/arcadia/pull/821
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr824

- **Did:** Your approved phone dashboard Plan is now recorded after recovering the stale-preview refusal; the three build slices remain inactive: https://github.com/pmark/arcadia/pull/824
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Agent Ask keep-provider-cap-before-dashboard-2026-09-30

- **Did:** Record the operator's priority choice: keep bootstrap-managed-production-to-build-flight-deck active and finish limit-sessions-per-provider-account first; the accepted three-slice phone dashboard Plan remains inactive. Reconsider dashboard activation after that Action is complete, through an explicit governed choice; do not auto-activate or reorder the queue.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Completed arcadia/fix-auto-settle-eligibility-docs

- **Did:** Completed Action arcadia/fix-auto-settle-eligibility-docs from accepted evidence (Candidate fdc78d990e704e5021f0eccb9bccc759cbc9f7b9).
- **Result:** Every declared acceptance criterion was accepted as met: "#640: docs/agents-context.md's auto-settle eligibility text states the per-criterion met requirement the code actually enforces."; "#641: docs/agents-context.md states the exact settle invocation for the no-workspace draft-only case.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-auto-settle-eligibility-docs-2026-09-30-v2).

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr832

- **Did:** PR #832 adds one deterministic Plan-amendment runner with pinned scope, fresh preview validation, durable recovery, and hermetic proof: https://github.com/pmark/arcadia/pull/832
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr838

- **Did:** Plan-amendment buttons now have mandatory runner instructions, CI checks and runtime bypass guards. Review https://github.com/pmark/arcadia/pull/838.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Completed arcadia/close-ask-traceability-and-cli-portability-gaps

- **Did:** Completed Action arcadia/close-ask-traceability-and-cli-portability-gaps from accepted evidence (Candidate 443687912550e6934109ecc5cbe5d1209c6f9d49).
- **Result:** Every declared acceptance criterion was accepted as met: "#591: Every resulting Ask record carries its originating capture_id."; "#591: arcadia ask show <capture_…|request id> maps a capture or request to the Ask, back-burner item, or Action it produced."; "#591: The dashboard exposes a receipt link for each capture-to-result trace."; "#591: Objective tests cover capture_id propagation, capture/request lookup, dashboard receipt links, and every resulting record type."; "#716: The arcadia-go skill’s node_modules bridge step works on a target repo that is not Arcadia’s own monorepo.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-close-ask-traceability-and-cli-portability-gaps-v5-2026-09-30).

## 2026-09-30 — Completed arcadia/harden-tidy-quarantine-safety-and-docs

- **Did:** Completed Action arcadia/harden-tidy-quarantine-safety-and-docs from accepted evidence (Candidate 2cb1b97a7406fc40ab5961aad15d8daeed3b6906).
- **Result:** Every declared acceptance criterion was accepted as met: "#735: START_HERE.md states that current tidy quarantines branch refs under refs/arcadia/tidy/<run>/heads/<branch> and restores them with arcadia tidy undo <run>; it does not describe archive/<branch> as an active recovery path."; "#739: tidy does not retire a live non-Arcadia agent worktree that has not committed yet."; "#740: tidy --apply does not retire branches on preview-time verdicts, and never runs update-ref -d on a branch checked out in another worktree.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-harden-tidy-quarantine-safety-and-docs-2026-09-30).

## 2026-09-30 — Agent Ask pr-opened-arcadia-pr843

- **Did:** Grant descriptor contract and /runs badge are preserved for review in https://github.com/pmark/arcadia/pull/843; the current Plan criterion needs an operator-approved scope amendment before completion.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-09-30 — Agent Ask record-production-only-priority-2026-09-30

- **Did:** Record the operator's explicit production-only priority on 2026-09-30: focus exclusively on autonomous production and blockers to it. Keep bootstrap-managed-production-to-build-flight-deck active and prove-two-action-unattended-production as the current Action; keep the accepted dashboard redesign Plan inactive. The immediate proof is the v6 same-candidate Session continuation and Off/worker-restart observation, with receipts and acceptance evidence. This priority selection grants no new production activation, Session termination, service restart, concurrency increase, or completion authority. Issue #844 records the unsupported Agent Ask deferral path and the intended account-cap reactivation trigger (before authorizing unattended concurrency above one Session); the cap remains open, not canonically deferred. Reconsider dashboard activation only on a later explicit operator direction.

## 2026-09-30 — Completed arcadia/define-grant-operator-action-pattern

- **Did:** Completed Action arcadia/define-grant-operator-action-pattern from accepted evidence (Candidate bd65e8c4b00c651b918e7836803d9b0bf5af4d86).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/arcadia-semantics.md defines Grant as a one-shot operator action that delegates bounded authority, and states what every Grant must do: pin the policy revision it was built against, cover a named scope only, carry an expiry, refuse on any precondition drift, and record a receipt."; "The arcadia-operator-script-v1 descriptor contract accepts an optional kind field with the value grant; descriptors without it keep listing exactly as before, and a test proves both."; "AGENTS.md operator-step guidance (via docs/agents-context.md and regeneration) tells agents to tag an authority-delegating script as kind grant and points at the semantics definition."; "The existing grant-production-two-action-v6-remaining-stages-2026-09-30 descriptor is tagged kind grant and /runs shows its Grant tag; neither absent v5 nor regrant descriptor is recreated or changed; pnpm test and the core, Discord and Dashboard builds pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-define-grant-operator-action-pattern-2026-09-30).

## 2026-10-01 — Agent Ask pr-opened-arcadia-pr858

- **Did:** PR #858 now bounds protected preservation and retains exact-stage failure evidence; the restricted browser-audit route still needs its boundary Decision: https://github.com/pmark/arcadia/pull/858
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-01 — Agent Ask pr-ready-arcadia-pr858-approval-boundary-2026-10-01

- **Did:** PR #858 has passed protected-preservation fixture proof and CI; review its inherited operator transition and choose the restricted browser-audit boundary before further work: https://github.com/pmark/arcadia/pull/858
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-01 — Agent Ask pr-opened-arcadia-pr863

- **Did:** PR #863 prepares isolated mobile/desktop host audit fixtures with retained denial and timeout proof; review and the explicit preparation answer remain gated: https://github.com/pmark/arcadia/pull/863
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-01 — Agent Ask pr-ready-arcadia-pr863-decision-answer-2026-10-01

- **Did:** PR #863 has packaged fixture proof, 13 focused tests and CodeRabbit approval on 98cbe0d3. Decision 0078 still needs the exact operator preparation answer; latest-head CI remains unscheduled even after reopening the same PR: https://github.com/pmark/arcadia/pull/863
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-01 — Completed arcadia/prove-two-action-unattended-production

- **Did:** Completed Action arcadia/prove-two-action-unattended-production from accepted evidence (Candidate 1f7d4a6a57111844e9a8173235142fd95d0e6970).
- **Result:** Every declared acceptance criterion was accepted as met: "Provide a disposable or explicitly approved real Project with two small dependent Actions and a reachable existing production control (CLI or dashboard) before requesting live execution."; "Under bounded rehearsal authority activate once: Action A launches, validates, records canonical completion/pointer, and B launches without manual session setup or launch confirmation in between."; "Complete this vertical proof before broad rail, capture, navigation polish or default-home cutover; reuse existing review/proof specialists as needed.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/finish-two-action-unattended-production-proof immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-v6-two-action-proof-supported-criteria-2026-10-01).

## 2026-10-01 — Agent Ask pr-opened-arcadia-pr865

- **Did:** PR #865 opens the governed terminal recovery: a completed candidate can resume its exact fast-forward after an interrupted handoff while production remains Off. https://github.com/pmark/arcadia/pull/865
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-01 — Agent Ask correct-pr-opened-arcadia-pr865-off-gate-2026-10-01

- **Did:** Correct the PR #865 opening log: terminal recovery preserves the completed candidate while production is Off; its fast-forward resumes only after a current Active policy and exact in-scope, unexpired integration Grant authorize it. https://github.com/pmark/arcadia/pull/865
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-01 — Completed arcadia/recover-terminal-integration-after-reconcile

- **Did:** Completed Action arcadia/recover-terminal-integration-after-reconcile from accepted evidence (Candidate 1274e73c576c0565c9ff1979d50d2f303287b312).
- **Result:** Every declared acceptance criterion was accepted as met: "A later worker tick rediscovers a canonically completed, validated and preserved terminal candidate after an injected integration failure, integrates its unchanged settlement HEAD through the existing fast-forward path exactly once, and launches no replacement coding Session."; "Production Off, expired or drifted exact Grant or scope, missing validation or preservation, changed candidate HEAD or branch, and divergent base each refuse integration while preserving a recoverable handoff receipt."; "Focused fault and refusal tests pass, followed by the required full test and build checks; the reviewed change states the installed revision and remaining live-proof boundary.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-recover-terminal-integration-after-reconcile-2026-10-01).

## 2026-10-01 — Agent Ask pr-opened-arcadia-pr866

- **Did:** PR #866 opens the governed repair for the v6 candidate completed while production was Off: after separate exact approval, host validation and preservation can precede its existing integration path. https://github.com/pmark/arcadia/pull/866
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-01 — Completed arcadia/recover-off-completed-candidate-preservation

- **Did:** Completed Action arcadia/recover-off-completed-candidate-preservation from accepted evidence (Candidate eb959d54d66063580f402aded406225f61d888e0).
- **Result:** Every declared acceptance criterion was accepted as met: "A later worker tick, under a fresh exact Active policy and integration Grant, validates and preserves the unchanged completed v6-style candidate whose prior Off state withheld preservation, then integrates its settlement HEAD exactly once without another coding Session."; "Off, expired or drifted exact authority, missing accepted completion or passing validation, changed candidate HEAD or branch, conflicting live lease, and divergent base each refuse before integration and leave the candidate and canonical receipts recoverable."; "Focused fault and refusal tests pass, followed by the required full test and build checks; the reviewed change identifies its installed revision, the v6 live-proof boundary and the separate operator approval needed for a fresh Grant.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-off-terminal-preservation-recovery-2026-10-01).

## 2026-10-01 — Agent Ask pr-opened-arcadia-pr868

- **Did:** The installed terminal recovery is now canonically settled, and PR #868 carries its readiness record and the exact remaining v6 live-proof boundary: https://github.com/pmark/arcadia/pull/868
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-02 — Agent Ask pr-opened-arcadia-pr869

- **Did:** 🧭 Drafted the Flight Deck execution-tree Plan (Selected vs Running vs Needs-you, three Actions, nothing runs until you approve) plus Decision 0079 on pointer-vs-running: https://github.com/pmark/arcadia/pull/869
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-02 — Agent Ask pr-ready-arcadia-pr869-decision-answer-2026-10-01

- **Did:** 🟢 Flight Deck tree Plan is CodeRabbit-approved and green — it needs your answer on Decision 0079 (Selected vs Running indicators) and your merge; nothing runs until you approve the Plan: https://github.com/pmark/arcadia/pull/869
- **Result:** Recorded the accepted Agent Ask as Project history.
## 2026-10-02 — Completed arcadia/finish-two-action-unattended-production-proof

- **Did:** Completed Action arcadia/finish-two-action-unattended-production-proof from accepted evidence (Candidate 959550f5ff90ac8d9baa9850302def294893abb9).
- **Result:** Every declared acceptance criterion was accepted as met: "Preserve deterministic integration evidence and an exact operator procedure/target in the PR; distinguish simulated provider or capacity behavior from real proof.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/prove-literal-split-browser-and-ledger immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-v6-b-recovery-evidenced-slice-2026-10-01).

## 2026-10-02 — Agent Ask pr-ready-arcadia-pr873-scoped-container-decision-2026-10-02

- **Did:** The bounded Docker route passes real synthetic Lighthouse, denials, containment and immutable-authority proof in PR #873; CodeRabbit approved code revision 7a304cc1 and all CI passed. Please merge the preparation PR, then separately decide whether to authorize Decision 0079’s one preserved-baseline audit; the route remains inactive and PPN/production untouched. https://github.com/pmark/arcadia/pull/873
- **Result:** Records Issue #847 evidence and its proposed named-profile wording reconciliation through open Decision 0079. The retained receipts and exact scope are concrete; this notification grants no approval or activation. The protected preservation launcher refused the inherited worktree because no active Session or manual handoff registers it; the reviewed branch is pushed and that refusal is retained in the report.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-02 — Agent Ask pr-ready-arcadia-pr873-review-cap-2026-10-02

- **Did:** The Docker route passes real synthetic proof and 52 focused tests, but PR #873 is blocked at CodeRabbit’s three-round cap. Choose the one-shot /runs action “Authorize one additional bounded #847 review pass” to withdraw stale scope previews and finish current-host review; merging, activation, PPN audits and production remain gated. https://github.com/pmark/arcadia/pull/873
- **Result:** Records the precise operator question required by the review cap, not consent to another pass. Stale Ask inputs are tracked in #875; the fixed-host socket portability finding is left for operator judgment. The protected preservation launcher also refuses this unregistered inherited worktree; the branch and proof are retained remotely.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-02 — Agent Ask pr-opened-arcadia-pr882

- **Did:** Compact Way startup and indexed delivery guards are ready for review in https://github.com/pmark/arcadia/pull/882; fresh native-agent acceptance traces remain outstanding.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-02 — Agent Ask pr-ready-arcadia-pr882-fresh-agent-qa-2026-10-02

- **Did:** PR #882 has compact Way startup and validated delivery guards; the remaining fresh Codex/Claude QA needs explicit launch/profile authorization, and CodeRabbit approval is rate limited: https://github.com/pmark/arcadia/pull/882
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-02 — Completed arcadia/repair-manual-preservation-snapshot-identity

- **Did:** Completed Action arcadia/repair-manual-preservation-snapshot-identity from accepted evidence (Candidate d45b2fb922438d3cca3bc00f7b305a05838ee037).
- **Result:** Every declared acceptance criterion was accepted as met: "The fixed no-argument protected preservation launcher successfully captures an initial manual candidate, then captures a revised candidate after a canonical governance commit plus documentation changes in the same reservation with a distinct request id and a distinct immutable preservation receipt."; "An unchanged retry of either captured snapshot reuses that snapshot's request id and returns its original preservation outcome without creating a duplicate preservation commit or overwriting the earlier receipt."; "Changed consequential inputs under a reused request id still refuse; reservation, Action, repository, branch, base, policy, validation-command and exact validated-tree bindings remain enforced, with no caller-supplied success assertion or preservation bypass."; "Deterministic regression tests reproduce the two-capture failure sequence and cover identical retries, replay drift refusal, and recoverable failure or interrupted-attempt retry using the existing manual and candidate preservation architecture."; "The repair preserves manual local-only authority and the no-public-arguments launcher contract; it starts no managed Run and does not accept, integrate, complete or advance the interrupted PPN Action, alter PR #207's draft state, discard its pending files or mark Nagel verification complete."; "Objective validation evidence covers the repair and regression tests, protected preservation records the final tested candidate, and a runnable handoff states the exact reviewed broker installation and same-worktree PPN resume procedure without exercising those downstream authority gates.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-repair-manual-preservation-snapshot-identity-878-2026-10-02).

## 2026-10-02 — Agent Ask log-pr888-bounded-host-recovery-authority-2026-10-02

- **Did:** Record the operator's direct instruction "Authorize a bounded host recovery exception" for PR #888: preserve the reviewed three pending narrative files in the exact repair candidate, merge pinned main ad87e69514d983858bf6ef2c3d17f60154e34ac4 while retaining both canonical MISSION_LOG append sets and original published commits, validate and push only the existing agent branch, then run the ordinary PR review/check gates. No installation, restart, production, PPN, history discard or review bypass is authorized.
- **Result:** The operator selected the concrete exception after protected preservation refused incompatible base drift and fixed Go refused a second candidate while narratives were dirty. This Log records the human authorization; it neither substitutes for it nor grants new authority. Canonical application waits until the authorized documentation preservation makes the candidate clean.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-02 — Agent Ask pr-opened-arcadia-pr888

- **Did:** Manual preservation snapshot identity repair is published for review in draft PR https://github.com/pmark/arcadia/pull/888; protected final narrative preservation is blocked by base drift.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/persist-inactive-production-configuration

- **Did:** Completed Action arcadia/persist-inactive-production-configuration from accepted evidence (Candidate ec2b24e281214ef702c8d99ecc14a505b4ec598e).
- **Result:** Every declared acceptance criterion was accepted as met: "Off atomically revokes active authority and fences pending admissions while retaining separately labelled DB-owned configuration across worker and dashboard restart; a migration and named revision/fingerprint preserve its provenance."; "The /runs On path previews the saved exact Project/Plan/Action/provider bounds and current effective concurrency, refuses stale policy/configuration revisions, and never re-derives scope.actions from a moved queue or pointer."; "An authorized On transition records fresh activation authority and epoch; old fenced admissions stay fenced, committed work remains identifiable, and restart or duplicate toggles never launch a duplicate worker."; "Consumed or expired integration Grants, rehearsal exceptions and packet delegation never revive. Missing current authority returns the exact actionable gate; any changed On delegation semantics remain inactive pending the required explicit Decision."; "Effective production-worker concurrency remains one until the existing concurrency proof gate permits more; native helpers cannot bypass principal ownership or admission accounting."; "Deterministic policy and dashboard tests cover absent configuration, migration, Off/On, consumed/expired grants, moved pointers, concurrent toggles, restart and in-flight work; required checks pass and the operator guide describes saved configuration separately from active permission.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-persist-inactive-production-configuration-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr893

- **Did:** Production Off no longer forgets its reviewed scope: PR #893 saves it apart from authority and lets On replay it into a fresh epoch or refuse with the exact reason. https://github.com/pmark/arcadia/pull/893
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr894

- **Did:** ✅ Landing your Decision 0079 answer (Separate Selected and Running indicators) so the Flight Deck tree Actions unblock: https://github.com/pmark/arcadia/pull/894
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/fix-preserve-launcher-git-timeout-and-index-mutation

- **Did:** Completed Action arcadia/fix-preserve-launcher-git-timeout-and-index-mutation from accepted evidence (Candidate bc995e4fe4558b60474efb55a5642cbe45ef005a).
- **Result:** Every declared acceptance criterion was accepted as met: "A forced failure at `preserve.recheck-binding` (and every other stage before the commit) leaves the candidate's real index bytes, `git status --porcelain` output and `.git` locks exactly as they were, with no `index.lock` and no staged change; a successful preserve still ends with a clean status."; "A git timeout in any preserve, binding or validation call (raw `execFileSync` in the snapshot code, `git()`, `tryGit`, `isAncestor`, `mergesCleanly`, `commitTreeAt`) raises a typed retryable error whose details name the git subcommand, arguments, working directory, timeout budget, stage and a retry remedy; it is never a bare `UNEXPECTED_ERROR`, "base branch could not be resolved" or "not a forward advance", and `tryGit` and `isAncestor` never turn a timeout into a negative answer."; "The per-call git timeout is configurable and defaults below the stage idle limit, snapshot steps emit progress so a large candidate cannot trip the stage watchdog, retryable timeouts do not consume the identical-refusal budget, and a retry after a timeout reuses the same request id and creates exactly one preservation commit; the failed-attempt journal is documented as safe to retry."; "Regression tests cover a hung-git shim at each stage, index-bytes-before-and-after equality, three consecutive timeouts not exhausting the refusal budget, and timeout-then-retry producing one commit; the notes and operator guidance describe the failure receipt and the separate reviewed broker reinstall that makes the fix live, with no install, restart or production action taken, and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-preserve-launcher-git-timeout-889-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr895

- **Did:** Preservation stops staging your files and names its git timeouts: PR #895 keeps the candidate index untouched until the commit lands and types every git/gh timeout as retryable. https://github.com/pmark/arcadia/pull/895
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/resolve-agent-ask-draft-file-from-caller-worktree

- **Did:** Completed Action arcadia/resolve-agent-ask-draft-file-from-caller-worktree from accepted evidence (Candidate c04a68c07b2b1a5b97d5804f0213774333b7048e).
- **Result:** Every declared acceptance criterion was accepted as met: "A relative `--file` passed to `agent-ask draft` or `preview` from a linked candidate worktree is read from that worktree, validated and previewed as that exact file; the main checkout is untouched and nothing is copied into it."; "A nonexistent path, a path or symlink resolving outside the caller's repository, and a reused request id with different content each fail closed with no read or write outside the caller's repository."; "Regression tests drive the real CLI parser for the main checkout, a linked worktree and a different Project repository, and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-resolve-agent-ask-draft-file-886-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr897

- **Did:** Prepared sessions can now validate their own Ask drafts: PR #897 makes agent-ask --file resolve from the caller worktree instead of the main checkout. https://github.com/pmark/arcadia/pull/897
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/retire-legacy-operator-script-descriptors

- **Did:** Completed Action arcadia/retire-legacy-operator-script-descriptors from accepted evidence (Candidate 0f6797de1eb7cba7f0a48a907af68ca5352f3d46).
- **Result:** Every declared acceptance criterion was accepted as met: "A tracked retirement manifest names exactly the five legacy descriptors with the sha256 of each descriptor and script and a stated reason; the checker skips an id only when both hashes match, so any new, renamed or changed file still gets full validation."; "`pnpm check:operator-scripts` against the live local library exits 0, and `validateOperatorScriptContract` and runtime settlement enforcement are unchanged; a new undeclared Agent Ask script, a retired id with different bytes and a Plan with a non-null target still fail."; "No ignored local descriptor, script, run state or receipt is modified, deleted or moved; one-shot and repeatability behavior is unchanged; the retirement path is documented in the operator-actions guidance and covered by tests, and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-retire-legacy-operator-script-descriptors-887-2026-10-03-v2).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr898

- **Did:** The operator-script check goes green again: PR #898 retires exactly the five legacy descriptors through a hash-pinned manifest without loosening validation. https://github.com/pmark/arcadia/pull/898
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/bound-fixed-brief-broker-with-structured-receipt

- **Did:** Completed Action arcadia/bound-fixed-brief-broker-with-structured-receipt from accepted evidence (Candidate 18dbd0846a4f2683c08780c19c1451fd31a63183).
- **Result:** Every declared acceptance criterion was accepted as met: "Every fixed brief invocation returns within a bounded deadline: the literal dispatch brief with its bytes and hash unchanged, or a structured failure on a single stream naming the stage, a correlation id and the safe recovery; a stalled dependency is reproduced in an integration test through the real entrypoint and kills the whole process group."; "A healthy brief creates no claim, admission or dispatch telemetry and does not mutate the candidate; repeated calls and a worker restart neither hang nor duplicate telemetry, and a late child write after the deadline never produces a second receipt."; "Installed-broker status proves the brief is usable rather than merely installed, the notes and operator guidance record the new failure receipt, and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-bound-fixed-brief-broker-885-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr902

- **Did:** The fixed brief launcher can no longer hang silently: PR #902 supervises it with a deadline and a structured receipt, and broker status now proves the brief actually runs. https://github.com/pmark/arcadia/pull/902
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/recover-draft-only-never-launched-candidates

- **Did:** Completed Action arcadia/recover-draft-only-never-launched-candidates from accepted evidence (Candidate 01e2864d82d510b2f78e79540cf016a3f08b9de5).
- **Result:** Every declared acceptance criterion was accepted as met: "Go distinguishes a draft-only linked candidate from a tracked or code-bearing one; every draft is preserved by exact sha256 and origin in an idempotent receipt before any resume or disposition, and no draft is settled, copied, moved or deleted."; "A draft-only never-launched candidate resumes in the same worktree and branch with no duplicate claim or worktree; a draft naming another Project stays in place; one narrow operator disposition is exposed only when resuming is unsafe."; "Tracked changes, non-Ask or unknown files, symlinks, renames, a changed hash and a concurrent Go attempt fail closed or converge on one receipt, recovery survives restart, the dispatch-launch path agrees with Go, and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-recover-draft-only-candidates-884-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr905

- **Did:** Go no longer gets stranded by a never-launched candidate that only holds Ask drafts: PR #905 preserves each draft by hash and resumes the same worktree. https://github.com/pmark/arcadia/pull/905
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/reset-managed-preservation-timeout-history-on-success

- **Did:** Completed Action arcadia/reset-managed-preservation-timeout-history-on-success from accepted evidence (Candidate 8490600f4cc9fc236283c9c3bf3368ecece5c133).
- **Result:** Every declared acceptance criterion was accepted as met: "A regression test reproduces, before the fix, that a managed tick timeout followed by a successful preservation leaves timeout:<session.id> uncleared."; "After the fix, timeout then successful managed preservation then timeout counts the second timeout as the first consecutive one, while ten identical consecutive timeouts still stop automatic retries."; "The managed tick and the CLI use one shared budget; index_locked is counted separately from timeouts, bounded retry behavior is unchanged and the stop condition is not weakened."; "A malformed or live preservation lock yields a typed bounded error with preserved diagnostics instead of an unhandled exception."; "The actual managed handoff is exercised in a temporary repository and its structured receipts are retained; the original candidate commits and index remain recoverable."; "Merge and install are not claimed; the exact reviewed install step and host-path verification are named as the next gate.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-reset-managed-preservation-timeout-history-896-2026-10-03-v2).

## 2026-10-03 — Completed arcadia/make-pr-review-verdict-truthful-for-current-head

- **Did:** Completed Action arcadia/make-pr-review-verdict-truthful-for-current-head from accepted evidence (Candidate c67f9c19047f0578ae633a69c5ea0a0ad870946c).
- **Result:** Every declared acceptance criterion was accepted as met: "Regression tests reproduce, before the fix, that a `Review paused` success status with an old APPROVED head and a `Review rate limited` success with no review each wrongly yield verdict done."; "After the fix, paused or skipped success plus an old approval is not a completed review, and rate-limited success with no review is not a completed review."; "A genuinely completed review without approval is reported as completed-not-approved, and a genuine approval of the exact current head by the actual reviewer identity is reported as approved; an approval of an earlier head never approves a changed head."; "Unresolved review findings keep the verdict not done, and a push invalidates all earlier review evidence for that PR."; "Decision 0060 and the exact-head independent review, QA and required-check gates are unchanged, and no gate, test or branch protection is weakened."; "Show by test or code trace that the rehearsal and managed path consume the corrected classification, and state explicitly that installed verification is not claimed until the separate reviewed install.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-make-pr-review-verdict-truthful-for-current-head-2026-10-03-v2).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr907

- **Did:** Review rules are now written down for every coding agent, not just one: PR #907 makes an independent review the merge gate and CodeRabbit advisory, and opens Decision 0080 for your answer. https://github.com/pmark/arcadia/pull/907
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Agent Ask pr-ready-arcadia-pr907-decision-answer-2026-10-03

- **Did:** Your call needed: Decision 0080 and PR #907 write the independent-review merge rule into the Constitution for every coding agent (CodeRabbit becomes advisory). Three review rounds are clean; answer the Decision, then merge the PR. https://github.com/pmark/arcadia/pull/907
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/align-code-review-messages-with-advisory-coderabbit

- **Did:** Completed Action arcadia/align-code-review-messages-with-advisory-coderabbit from accepted evidence (Candidate 56e8fca3649bf6cc94fd19df0bd010a3c20533b1).
- **Result:** Every declared acceptance criterion was accepted as met: "`arcadia pr code-review` and its runtime messages (`src/stewardship/codeRabbitReview.ts`, `src/cli.ts`) no longer say a completed CodeRabbit review is required or to wait for a limit to reset; they say a rate limit or missing review never blocks a merge and that the independent review gate governs, with tests updated."; "The bootstrap names conflict-free base merges beside the governed-record commits; the PR procedure tells the reviewer to confirm the settle receipt id for an exempt commit and says branch protection on main now requires the seven CI jobs (lint, unit-1..4, dashboard, e2e); the regenerated AGENTS.md and guidance fingerprints agree and `check:agent-guidance` passes."; "The CodeRabbit-dependent rehearsal text in `docs/managed-production-readiness.md` is revised so CodeRabbit is advisory rather than a required reviewer actor, with the independent review gate named; lint, tsc and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-align-code-review-messages-908-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr910

- **Did:** Messages now match the rule you set: PR #910 makes pr code-review and the guidance say CodeRabbit is advisory and that a rate limit never blocks a merge. https://github.com/pmark/arcadia/pull/910
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/clear-preservation-timeout-count-and-harden-index-lock-checks

- **Did:** Completed Action arcadia/clear-preservation-timeout-count-and-harden-index-lock-checks from accepted evidence (Candidate da9443fb1d8249327e6ef12353b55a2b0d3a363a).
- **Result:** Every declared acceptance criterion was accepted as met: "The managed-production tick path (`src/production/sessionHandoff.ts`) counts preserve-stage timeouts toward the same identical-timeout cap as `arcadia preserve` and clears the count after a successful preservation, with a deterministic test that fails when either is removed."; "Stale `index.lock` removal no longer rests on mtime alone: a lock is removed only when it is older than the threshold and a fail-closed probe finds no process holding it open (an unreadable probe refuses with the typed retryable error); a directory lock, a symlinked lock and a dangling symlink raise the typed error instead of an untyped failure after the commit; tests cover each shape."; "`index_locked` has its own error code, is not counted against the timeout budget, and the cap message no longer suggests tuning the timeout for a locked index; notes and START_HERE describe it; lint, tsc and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-clear-preservation-timeout-count-896-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr912

- **Did:** Preservation stops guessing about a stale index.lock: PR #912 refuses a lock a process still holds, and gives a locked index its own retryable error that no longer burns the timeout budget. https://github.com/pmark/arcadia/pull/912
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/restore-readiness-evidence-and-report-spoofed-coderabbit-status

- **Did:** Completed Action arcadia/restore-readiness-evidence-and-report-spoofed-coderabbit-status from accepted evidence (Candidate 1c2d1da37fd0ead3462ddec9bb2ff9c382e54b9c).
- **Result:** Every declared acceptance criterion was accepted as met: "`docs/managed-production-readiness.md` again carries the original historical sentence about what the read-only helpers and the adversary judged (the CodeRabbit-actor route), with a short 'as of Decision 0080' note after it saying the independent review gate now replaces that reviewer actor; no other claim in the document changes."; "The `unverified_reporter` remedy in `src/stewardship/codeRabbitReview.ts` again tells the agent to check who posted the status named CodeRabbit and to report a possible spoof, while still saying the status is advisory and never blocks a merge; a test asserts both statements."; "Verdict codes, error codes and the JSON shape of `arcadia pr code-review` are unchanged, and lint, tsc and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-restore-readiness-evidence-911-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr914

- **Did:** Two small wording slips from the CodeRabbit-advisory change are being undone: PR #914 restores a historical evidence sentence and the spoofed-status check. https://github.com/pmark/arcadia/pull/914
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/close-index-lock-probe-races-and-fd-matching-gaps

- **Did:** Completed Action arcadia/close-index-lock-probe-races-and-fd-matching-gaps from accepted evidence (Candidate edc23b932eb3202c3749d4a1276123fd2ce5d84c).
- **Result:** Every declared acceptance criterion was accepted as met: "Stale `index.lock` removal re-`lstat`s the lock and compares its `ino` and `mtimeMs` immediately before `rmSync` and refuses with the typed retryable error if either changed since the holder probes, with a deterministic test that swaps the lock between the probe and the removal."; "The Linux `/proc/<pid>/fd` holder probe matches by device and inode via `stat` on each fd link rather than by path string (so bind mounts and mount namespaces cannot read as 'none'), keeping its fail-closed handling of unreadable pids, with tests using injected readers including a differing-path-same-inode case."; "An `lsof` warning on stderr is carried into the typed error details so the operator can see why the answer was 'unknown'; the docs say plainly that the held-open probe covers only Git's brief write and non-Git holders and that an editor-based commit is protected only by the Git-cwd probe; lint, tsc and required checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-close-index-lock-probe-gaps-913-2026-10-03).

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr915

- **Did:** Stale-lock cleanup gets safer: PR #915 re-checks the lock right before deleting it, matches holders by inode on Linux, and shows probe warnings. https://github.com/pmark/arcadia/pull/915
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Agent Ask pr-opened-arcadia-pr917

- **Did:** Any helper can now ask the host for governed preparation or a managed worker without gaining authority: PR #917 adds the protected enrollment request (criteria 1-6 done, 7-9 queued as a split). https://github.com/pmark/arcadia/pull/917
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/enroll-session-through-governed-host-request

- **Did:** Completed Action arcadia/enroll-session-through-governed-host-request from accepted evidence (Candidate 2329b0e1c4d94a4ea336b152c9213231ed5cce0c).
- **Result:** Every declared acceptance criterion was accepted as met: "A fixed host enrollment request resolves the configured workspace and exact governed Project/Plan/Action, canonical brief, required operator gates, packet provider/model/effort, and existing worktree claim; the request accepts no caller-supplied executable or arbitrary shell command."; "An exact request replay returns its original prepared-principal or managed-Session receipt; changed Action, caller identity or mode under the same request id refuses before mutation."; "Preparation returns the canonical candidate and fenced ownership receipt; a production launch reuses issueAdmission, commitAdmission and launchGuardedHostSession. Preliminary helper execution and prompt text establish no ownership, completion or production authority."; "Concurrent enrollment, Off, stale policy epoch, unavailable capacity, missing packet approval and transport refusal leave no duplicate principal or orphan admission, claim or candidate; existing pending work remains recoverable."; "Native durable adoption refuses with native_runtime_not_supervisable unless a host-observable adapter verifies stable identity, liveness, terminal outcome and recovery; the refusal supplies the supported managed-worker launch route."; "Focused enrollment, admission and claim refusal/replay tests pass, followed by the repository's required checks; the operator guide and portable skill instructions explain how an unleased helper requests enrollment and proves success.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/wire-requirement-attempt-lineage-into-session-roles-and-tick immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-enrollment-protected-request-from-attempt-lineage-2026-10-03).

## 2026-10-03 — Agent Ask enrollment-scope-owner-conflict-2026-10-03

- **Did:** Operator input needed on one scope/owner conflict: this chat was instructed to keep enrollment current until all nine criteria were proved; another session merged PR #917 for criteria 1–6 and split 7–9 into the now-current lineage Action. Reply 1 to retain that split and its existing sole Claude writer (this root remains read-only); reply 2 to restore the original nine-criterion enrollment Action through a governed handoff, preserving every commit and candidate (the original Codex runtime resumes with gpt-5.6-sol/high only after the other writer releases ownership; no Desktop or service restart). https://github.com/pmark/arcadia/pull/917
- **Result:** Record and notify this actual scope/ownership conflict under the operator's explicit direction that real input requests use the configured default notification/messaging channel. This Log creates no Plan, Action, Decision, Grant, installation, activation or ownership transfer. Root's state is waiting_for_operator for source mutation while the existing lineage writer and independent non-mutating work can continue; the full original nine-criterion acceptance is not claimed. Nearest orchestrator has been informed.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-03 — Completed arcadia/wire-requirement-attempt-lineage-into-session-roles-and-tick

- **Did:** Completed Action arcadia/wire-requirement-attempt-lineage-into-session-roles-and-tick from accepted evidence (Candidate d7fded21746dced1398d18ef46848a79b5611f60).
- **Result:** Every declared acceptance criterion was accepted as met: "Route only one mutation-owning principal; helpers are separately identified and read-only. Deterministic readiness precedes inference, and push/criteria/evidence changes invalidate dependent verdicts."; "A three-Action Plan always selects only its next dependency-ready Action; restart resumes or reconciles its current attempt without duplication; Off fences a between-Action launch; independent review/QA cannot be supplied by the developer; focused migration/race/replay/restart/Off tests pass.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/record-code-review-verdicts-for-unattended-integration immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-lineage-code-review-recorder-2026-10-03-v2).

## 2026-10-03 — Completed arcadia/record-code-review-verdicts-for-unattended-integration

- **Did:** Completed Action arcadia/record-code-review-verdicts-for-unattended-integration from accepted evidence (Candidate 6d011d093e3ac0b729bf14c8090e1b7aa424d2dd).
- **Result:** Every declared acceptance criterion was accepted as met: "Persist a requirement identity/input revision and distinct attempt ordinal/request ID for planner, critique, development, exact-head code review and independent QA. Transport replay returns the same receipt; an explicitly authorized retry after terminal failure atomically allocates the next bounded ordinal."; "A host command or worker step records a passed or failed exact-head code-review verdict through beginIndependentVerdict/finishIndependentVerdict for a preserved managed candidate, refuses any developer-supplied or stale-head verdict, and the production tick then integrates a candidate with both current code-review and QA verdicts with no operator merge; the awaiting_independent_verdicts escalation clears; focused replay/stale/independence/Off tests and the three-Action rehearsal pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-record-code-review-verdicts-2026-10-03).

## 2026-10-04 — Completed arcadia/let-production-grant-request-remote-preservation

- **Did:** Completed Action arcadia/let-production-grant-request-remote-preservation from accepted evidence (Candidate dce2d98967251ba904da2caa71b8ef55b7613457).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia production preview and activate accept a remote-preservation option that sets scope.remotePreservation, shows it in the preview, status and receipt, and binds it into the scope fingerprint so an activation cannot differ from its preview; reactivation preserves it from the saved reviewed configuration."; "An activation without the option leaves preservation local only; no other flag, environment variable or dashboard control can turn it on; and tests in tests/managed-production-policy.test.ts and the dashboard production-control contract cover the preview fingerprint, replay, Off clearing authority, and refusal without the option."; "START_HERE.md and docs/managed-production-readiness.md document the option and that it authorizes only push and draft PR creation, not merge or marking a PR ready.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-let-production-grant-request-remote-preservation-2026-10-04).

## 2026-10-04 — Completed arcadia/ready-pr-and-run-independent-reviews-from-the-tick

- **Did:** Completed Action arcadia/ready-pr-and-run-independent-reviews-from-the-tick from accepted evidence (Candidate 391fd6367a52ab552f7debc52e1f9b722634d540).
- **Result:** Every declared acceptance criterion was accepted as met: "For an Action awaiting verdicts the tick (or worker step) marks the exact-head PR ready, waits a bounded time for required checks, then runs arcadia qa code-review and arcadia qa pr against that PR; every step is idempotent by request id, bounded by a retry budget that survives restart, fenced by Off and the policy epoch, and escalates with an accurate remedy when the budget, checks or reviewer capacity are exhausted."; "The PR head is proven equal to the settled candidate head before verdicts are requested, with a hermetic assertion covering a settlement commit that lands after preservation; a head that moved never receives a verdict, and a failed verdict never integrates."; "A hermetic three-Action rehearsal drives preserve, ready, both reviews and local fast-forward integration through the tick with only the GitHub CLI and reviewer model stubbed, with no operator step, the awaiting_independent_verdicts escalation clearing, Off fencing between Actions, and restart resuming mid-step without duplicate PR readiness or duplicate verdicts; GitHub-side merge and base push stay out of scope and are documented as such.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-ready-pr-and-run-independent-reviews-from-the-tick-2026-10-04).

## 2026-10-04 — Completed arcadia/prepare-three-action-rehearsal-operator-runbooks

- **Did:** Completed Action arcadia/prepare-three-action-rehearsal-operator-runbooks from accepted evidence (Candidate c8d70f5e866e60ba18bdc5e6f2ba84ac73357aea).
- **Result:** Every declared acceptance criterion was accepted as met: "A G1 paired operator descriptor and script accept one exact operator-supplied disposable private GitHub repository identifier, verify it is safe to create or reuse, create only the minimal CI/check-rollup fixture, import and sync one Project with Plan autonomous-three-action-rehearsal and serial Actions write-start-marker, transform-start-marker and verify-final-rehearsal, and never preview or activate production."; "A G6 paired preflight descriptor and script make only bounded observations: current production status/release, Claude worker-context token verdict without token disclosure, Codex capacity evidence, and explicitly authorized GitHub readiness; unknown, stale, paid, or unavailable evidence refuses with a receipt and no activation."; "A fresh G7 paired descriptor and script run the hermetic three-Action rehearsal check before a current-revision production preview and one-shot activation; they bind the exact fixture, provider, concurrency one, packet approval expiry, --remote-preservation, and an unexpired Decision 0058 integration Grant naming each Action, and state that they authorize only the reviewed scope, draft preservation, readiness/review integration where the Grant permits, never GitHub merge or base push."; "A G8 paired descriptor and script use only the reviewed host-service path to restore and prove terminal Off: an inactive receipt, zero live admissions and leases across repeated observations, preserved/reconciled committed work, a restart receipt, and an intervention ledger; they never kill a raw PID or discard a candidate."; "The pairs have bounded waits, fail-closed preconditions, timestamped receipts and failure handoffs, pass the operator-script checker and focused three-Action/preflight tests, and are independently reviewed at their frozen head before publication; unrelated existing library failures are retained as named blockers rather than weakened or hidden.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prepare-three-action-rehearsal-operator-runbooks-2026-10-04).

## 2026-10-04 — Agent Ask enrollment-scope-owner-resolved-2026-10-04

- **Did:** Record the operator's answer to enrollment-scope-owner-conflict-2026-10-03: option 1, retain the split. enroll-session-through-governed-host-request stays done at criteria 1-6 (PR #917) and criteria 7-9 stay with their follow-up Actions, now merged as #919 (attempt lineage), #920 (code-review verdict recorder) and #924 (tick-driven PR readiness and independent reviews). The original Codex enrollment session stays read-only as reviewer and coordinator; no scope restoration, handoff or ownership transfer occurs.
- **Result:** The operator replied '1' on 2026-10-04 to the Log-only attention Ask enrollment-scope-owner-conflict-2026-10-03, which offered 1 retain the split or 2 restore the nine-criterion Action. This Log records that answer and creates no Plan, Action, Decision, Grant, installation, activation or ownership change.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-04 — Completed arcadia/normalize-check-contexts-in-review-readiness

- **Did:** Completed Action arcadia/normalize-check-contexts-in-review-readiness from accepted evidence (Candidate 6ec340e41ee76707bec42ebb8ffa6da228eec8f5).
- **Result:** Every declared acceptance criterion was accepted as met: "classifyPullRequestChecks and every caller (the tick's independent review step, assertPullRequestReadyForQa and evaluateDeterministicEvidence) pass the statusCheckRollup through the existing normalizeCheck (src/workMonitoring/pullRequests.ts) or one shared normalizer, so a StatusContext entry (context, state, targetUrl, description) is read by its real state: SUCCESS passes; PENDING and EXPECTED wait; FAILURE and ERROR block; and an unrecognised entry shape is reported by name as unknown rather than silently pending."; "The CodeRabbit context is treated as advisory under Decision 0080 and never gates readiness, whatever its state (including rate limited, pending or failed), while every other check, including required GitHub Actions jobs, still gates exactly as before; the exemption is one named list with a test and a docs line, not a general bypass."; "Tests use real payload shapes captured from this repository's pull requests (a CheckRun-only list, a CheckRun plus CodeRabbit StatusContext list, a pending StatusContext, a failed non-advisory StatusContext, an empty list) through classifyPullRequestChecks, the tick step in tests/tick-independent-review.test.ts, and qa pr readiness; the empty-rollup refusal is unchanged; focused suites, lint, tsc, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-normalize-check-contexts-in-review-readiness-2026-10-04).

## 2026-10-04 — Completed arcadia/fix-rehearsal-g1-plan-and-operator-guidance

- **Did:** Completed Action arcadia/fix-rehearsal-g1-plan-and-operator-guidance from accepted evidence (Candidate 645b0c8a594f1962646b53e925e1eae6775b3a94).
- **Result:** Every declared acceptance criterion was accepted as met: "G1 renders the fixture Plan and runs Arcadia's real discovery/validation (the same code docs sync uses, with zero errors and Actions write-start-marker, transform-start-marker and verify-final-rehearsal resolving serially by depends_on) in a scratch directory BEFORE gh repo create, any push, project import or manifest write; an invalid generated fixture refuses with a receipt and failure handoff having made no external mutation; the acceptance-criterion line is valid YAML."; "A regression test generates the fixture from the script's own heredocs and runs the real discoverDocs/docs-sync validation on it (no faked errorCount), and fails on the pre-fix script; it also asserts G1 refuses before any create, push or import when the generated Plan is invalid, and that a half-registered earlier attempt is reported with an exact recovery instruction rather than a silent refusal."; "G1's next-step text, its descriptor, START_HERE.md and the recover-arcadia-host-services descriptor state that recovery must be run with ARCADIA_WORKSPACE=/Users/pmark/Dev/MR/Arcadia/workspaces/martianrover inline (never exported in the shell, because exporting makes the other scripts refuse), and give the exact command; the cosmetic G6 defects (double 'none' after an HTTP error; a codex availability check that cannot fail) are fixed with tests; pnpm check:operator-scripts, the focused operator-script tests, lint, tsc, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-rehearsal-g1-plan-and-operator-guidance-2026-10-04).

## 2026-10-04 — Completed arcadia/code-review-not-applicable-criteria

- **Did:** Completed Action arcadia/code-review-not-applicable-criteria from accepted evidence (Candidate 41efa94a142b57eaaa637531940d8de598d59c3b).
- **Result:** Every declared acceptance criterion was accepted as met: "The reviewer schema, parser, receipts, lineage binding and persisted-receipt reading accept a not-applicable check status that is non-blocking only when it carries concrete evidence that the change cannot affect that criterion; the correctness criterion can never be not-applicable; a deterministic check on the files the patch touches refuses not-applicable for a criterion the patch demonstrably affects (for example failure handling, state, security or compatibility claimed not-applicable on a diff that changes executable code, configuration, or authority-bearing documents); an all-not-applicable-but-correctness verdict on a marker/docs-only patch passes, and not-checked still blocks as needs-follow-up."; "The reviewer prompt distinguishes not-applicable (the change cannot affect the criterion) from not-checked (the change affects it but the evidence cannot show it), and states that commits carrying Arcadia-Preservation-Request or Arcadia-Candidate-Fingerprint trailers or a 'Written by arcadia agent-ask settle' body are governed records to judge only for consistency with the stated Action, not for how they were generated; qa pr's own role is unchanged except for any shared schema."; "Tests use the real captured result from the rehearsal (the exact patch and model verdict for PR #1 head 58bcd9155: five not-checked criteria, zero findings) as a fixture, plus a pass/fail matrix (marker-only patch passes with all-not-applicable-but-correctness; not-applicable on a changed executable file is refused; missing evidence text is refused; a real finding still fails), the hermetic three-Action tick rehearsal with a marker-only candidate integrates without an operator step, and persisted receipts from before this change still read; focused suites, lint, tsc, pnpm build, pnpm dashboard:build, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-code-review-not-applicable-criteria-2026-10-04).

## 2026-10-04 — Completed arcadia/code-review-not-applicable-naming

- **Did:** Completed Action arcadia/code-review-not-applicable-naming from accepted evidence (Candidate 41b38f73bf71464086d07d01957b1c9c545d7783).
- **Result:** Every declared acceptance criterion was accepted as met: "The per-claim 'names a touched file' check is replaced by a verdict-level rule: the not-applicable claims are accepted only if every claim's evidence is substantive (existing length rule) and at least one not-applicable claim names a touched file path or basename (or, for a docs-only patch, the review summary names one); the deterministic per-file classification of the patch remains the sole decision on whether a claim can be accepted, every refusal for touched executable, configuration, authority or unknown files is unchanged, and correctness is still never not-applicable."; "The code-review prompt's not-applicable rule tells the model that each not-applicable check's own evidence should name every touched file by exact path (for example MARKER.md, PROJECT.md) and must not refer to files only generically ('all touched files', 'the marker', 'governed records'); tests lock the new rule and keep all of #934's refusal tests passing."; "A regression test uses the real model-verdict from the live smoke (five not-applicable claims where state-and-concurrency, security-and-authority and tests evidence names no file, copied from the smoke's out-exact receipt under /private/tmp/claude-501/-Users-pmark-Dev-MR-Arcadia-arcadia/8b3c388d-2a2c-4a1b-bfb8-165c1289534c/scratchpad/na-smoke/) and shows it now derives to pass on the captured patch while a code, workflow, config or docs/ patch with the same wording is still refused; focused suites, lint, tsc, pnpm build, pnpm dashboard:build, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-code-review-not-applicable-naming-2026-10-04).

## 2026-10-04 — Completed arcadia/code-review-tests-criterion-stability

- **Did:** Completed Action arcadia/code-review-tests-criterion-stability from accepted evidence (Candidate 3311e24623dd5168ffab1595d5d40334b4396afe).
- **Result:** Every declared acceptance criterion was accepted as met: "The code-review prompt's rule for the Tests criterion states that when the patch touches no executable or test files the Tests criterion is not-applicable (with evidence naming the touched files) rather than pass or not-checked, that a successful required CI check named in the evidence counts as concrete validation evidence for a patch that does change code, and that missing CI command output alone is never a reason for not-checked or a finding on a patch that adds no executable behavior; QA's prompt and every deterministic classifier rule are unchanged and the #934 and #935 refusal tests still pass."; "Tests lock the new prompt sentences and show that the deterministic gate still refuses a Tests not-applicable claim on a patch that touches an executable or test file."; "A live measurement with the real codex reviewer on the exact captured rehearsal patch (at least five runs, recorded in the PR with per-run verdicts and Tests statuses; stubbing only gh as the earlier smokes did) shows at least four of five pass with no medium or higher finding, a code-change control still does not pass, and the numbers and receipt paths are in the pull request body; focused suites, lint, tsc, pnpm build, pnpm dashboard:build, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-code-review-tests-criterion-stability-2026-10-04).

## 2026-10-04 — Completed arcadia/define-agent-peer-watch-contract

- **Did:** Completed Action arcadia/define-agent-peer-watch-contract from accepted evidence (Candidate c3c04adae82148795c2a0d864bc8e994287d448b).
- **Result:** Every declared acceptance criterion was accepted as met: "A checked-in contract (docs/agent-guidance/ procedure registered in index.json plus a typed schema in code) defines the evidence an agent publishes and a watcher reads, using only channels every supported agent already has: Git commits on its candidate branch (a machine-readable trailer such as Arcadia-Agent, Arcadia-Action and Arcadia-Heartbeat on commits and on an optional empty heartbeat commit), GitHub issue comments on the coordination issue (one fenced machine-readable block per comment), the existing session/lease rows, and the coding-agent capacity telemetry; it names which of these each of Claude Code, Codex and OpenCode can produce today."; "The contract classifies each watched agent as healthy, idle, stalled, exhausted (out of tokens or capacity), or unknown from that evidence with explicit freshness windows, and states in code and prose that a coding turn ending, a missing process, a preserved local head, or silence alone is never proof of released ownership; takeover is requested through the existing claim/ownership recovery with the old principal proven terminal or released, and a watcher may only offer help, escalate to the operator, or continue work the owner has released."; "Tests cover the schema, trailer and comment-block parsing with malformed, forged and stale input, the classification table including the 2026-10-03 enrollment-collision case (turn ended, no process, local head preserved, orchestrator still owning) classified as not released, and the agent-guidance index and fingerprint checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-define-agent-peer-watch-contract-2026-10-04).

## 2026-10-04 — Completed arcadia/agents-know-names-and-teammates

- **Did:** Completed Action arcadia/agents-know-names-and-teammates from accepted evidence (Candidate ab493c6e1fb5a9dcaed12ba4cea606f831ae3908).
- **Result:** Every declared acceptance criterion was accepted as met: "src/codingAgents/agentIdentity.ts exposes a pure roster (every platform's given name, tier surnames, critic title and local address) and a teammates function that, for a resolved identity, lists the other platforms' identities and roles, the operator as a non-agent principal who never signs as an agent, and the rule that the resolved identity for the session's own model tier is authoritative; `arcadia identity resolve` prints the agent's own signature string and its teammates, and a new `arcadia identity roster` prints the whole roster; both agree with resolveAgentIdentity and refuse to fall back to the operator's identity."; "Every session prompt and brief Arcadia generates for Claude Code, Codex and OpenCode (go, brief, enroll, the managed worker packet and reviewer/critic launches) includes one Identity block built from that function: 'You are <name> <<email>> (platform, tier, role); sign every comment and commit exactly so, never as another tier or name; your teammates are ...; your current partners on this Project, from live claims and Sessions, are ...', where partners come from existing session and claim rows when they can be read and are omitted (not guessed) when they cannot; tests cover each provider, the critic role, an unknown tier refusing, no live partners, and a partner with a different platform."; "The operator and agent guidance (docs/agent-guidance/git-identity.md and the instructions the brief links) state the signature rule and the roster once, agent-agnostically; a deterministic test fails if a generated prompt for any platform lacks the Identity block or names a self identity that differs from resolveAgentIdentity for that session's tier and role; focused suites, lint, tsc, pnpm build, pnpm dashboard:build, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-agents-know-names-and-teammates-2026-10-04).

## 2026-10-04 — Completed arcadia/guard-experiment-workspaces

- **Did:** Completed Action arcadia/guard-experiment-workspaces from accepted evidence (Candidate 1430404de74171bb2b5fcd40003e3dde6e250592).
- **Result:** Every declared acceptance criterion was accepted as met: "`arcadia init --profile experiment` creates a workspace flagged experimental in its config (with an allowed repository root under the workspace), refuses the name martianrover and any existing database, and never seeds the real Arcadia Project; `config set defaultWorkspace` refuses an experiment workspace; a Project registered in an experiment workspace must have a repository path inside its allowed root and equal to no path registered in the live workspace."; "A single guard module is called by every command that can touch host-global or production state (production activate, grants and reactivation, go-broker install and ensure, worker, dashboard and ingress service install or restart, GitHub PR and issue posting, notification and Discord senders, trust writes to the Codex and Claude configuration) and refuses with a named reason and the exact supported alternative when the resolved workspace is experimental; a test enumerates the command registry so a newly added command that is not classified (allowed, guarded or exempt) fails the build."; "The activity recorder stores an error code with each failed command so contention (SQLITE_BUSY, queue-revision conflicts, dirty-checkout refusals, stale preview fingerprints) can be measured; a leak-check command or script compares the live workspace's project count and queue revision, the user config and Codex/Claude configuration hashes and the launchd plist list before and after a session and reports any change; the guidance (docs/agent-guidance/arcadia-repository.md 'Experiment workspaces', and docs/agents-context.md regenerated into AGENTS.md within its budget) states the bounded exception and the rule that experiment workspaces are addressed only inline and never exported; focused suites, lint, tsc, pnpm build, pnpm dashboard:build, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-guard-experiment-workspaces-2026-10-04).

## 2026-10-05 — Completed arcadia/keep-exempt-commands-out-of-activity-log

- **Did:** Completed Action arcadia/keep-exempt-commands-out-of-activity-log from accepted evidence (Candidate ccce420ecbe4caebb38e2a031bd38317b69043c8).
- **Result:** Every declared acceptance criterion was accepted as met: "Every command classified exempt in src/workspace/experimentGuard.ts COMMAND_CLASSIFICATION, and any other command that reads no workspace state (init including --profile experiment, config get defaultWorkspace, identity resolve and roster, workspace resolve, workspace guard, workspace leak-check, audit host-preview), is run with activity recording off (the runCliAction recordActivity 'never' setting or a classification-driven equivalent) and never resolves, opens or writes a workspace database to record it; a test runs each of them with an uninlined environment whose user-config default points at a temporary live-like workspace and asserts zero activity rows and no database open there, and a test enumerates the command registry so a newly exempt command that still records activity fails the build."; "`arcadia workspace leak-check` additionally records and compares, as separate attributed fields that do not by themselves count as a leak, the live workspace's activity_events row count and newest row id (read-only) and the live repository's ref list (heads, remotes, tags and refs/codex/* by name and target), prints them in its human output with a note on attributing them, and the guidance in docs/agent-guidance/arcadia-repository.md ('Experiment workspaces') states that a command run with no inline workspace is a command against the live workspace, that exempt commands record nothing, and fixes the sqlite read-only recipe for a fresh database (use immutable=1); focused suites, lint, tsc, pnpm build, pnpm dashboard:build, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-keep-exempt-commands-out-of-activity-log-2026-10-05).

## 2026-10-05 — Completed arcadia/define-agent-comms-role

- **Did:** Completed Action arcadia/define-agent-comms-role from accepted evidence (Candidate 753682f23dc5c201556ed538492c169a8c79fec0).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/agent-guidance/agent-comms.md, registered in docs/agent-guidance/index.json with its triggers (comms, coordination issue, sub-issue, relay, peer sessions), defines the Comms role on top of docs/agent-guidance/agent-peer-watch.md: exactly one Comms session per platform (Claude Code, Codex, OpenCode); Comms may observe, relay, ask, offer help, escalate and launch read-only information-gathering subagents, and never dispatches, assigns, claims, releases or takes over work, which stays with the queue, claims and `arcadia go`; an Issue comment is a signal and never authority; awareness of other sessions reads Arcadia session and claim rows first, and each platform's native session listing (stated as verified or unknown for each of the three platforms) only as a fallback reported as unknown when unreadable."; "The procedure fixes the channel: one coordination Issue per round, named by an approved posting Decision (initially pmark/arcadia#944, once an approved Decision such as 0083 covers it); each Comms comment is signed with the exact resolved identity signature line and carries a short human summary plus at most one arcadia-peer-watch-v1 block; a sub-issue is opened only when one Action needs multi-agent discussion or the operator asks, and a round ends with a summary comment and a successor Issue named by a new Decision; Comms posts only through the main checkout (never from an experiment workspace) and only while a posting Decision is approved and unexpired, and otherwise writes the same text as a local draft."; "The procedure makes waiting cost no model tokens: a shell watcher polls with a comment-id watermark, an exact-signature self filter and rate-limit back-off below 500 remaining core requests, and is re-armed before the two-hour background limit; the Comms model wakes only on a comment from another signature, a peer classification change or an escalation; a checked-in launch brief for each of Claude Code, Codex and OpenCode starts a Comms session under these rules with its resolved identity; check:agent-guidance and the guidance index fingerprint checks pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-define-agent-comms-role-2026-10-05).

## 2026-10-05 — Agent Ask pr-opened-arcadia-pr951

- **Did:** The Comms role is drafted: one event-driven coordination session per coding-agent platform, with launch briefs and a token-free Issue watcher, ready for review at https://github.com/pmark/arcadia/pull/951
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Completed arcadia/require-inline-workspace-mode

- **Did:** Completed Action arcadia/require-inline-workspace-mode from accepted evidence (Candidate 9ed662aedec8842509a483517f926bf45a3eb958).
- **Result:** Every declared acceptance criterion was accepted as met: "With ARCADIA_REQUIRE_INLINE_WORKSPACE set to a truthy value, workspace resolution (src/workspace/resolve.ts and every caller path, including the activity recorder) refuses to use the user-config defaultWorkspace or the .arcadia-workspace marker and fails with a named error code (for example INLINE_WORKSPACE_REQUIRED) whose message states the exact fix (pass --workspace <path> or set ARCADIA_WORKSPACE inline on that command); --workspace, an ARCADIA_WORKSPACE value and the cwd config/arcadia.json walk-up keep resolving as before; commands that resolve no workspace (the no-record set, help, version) are unaffected; with the variable unset or falsy behaviour is byte-for-byte unchanged, so the live launchd services and operator scripts keep working; `arcadia workspace resolve` reports whether the mode is on."; "Arcadia-launched agent sessions (the launch environment built in src/sessions/ for Claude Code, Codex and OpenCode) set the variable when the launch environment already pins the workspace explicitly, so launched sessions' own arcadia commands keep working and cannot fall back silently; where a launch path does not pin the workspace the Action does not set it there and records exactly why in the pull request; the Identity block and docs/agent-guidance/arcadia-repository.md ('Experiment workspaces') state the mode, who sets it and how a native session turns it on for its own shell."; "Tests (temporary directories and a temporary user config only) cover each resolution source with the mode on and off, the error code and remedy text, the recorder not falling back, the no-record commands and help staying usable, a launched-session environment containing the variable only when the workspace is pinned, and a regression that a command run inside the mode against a temp default workspace writes nothing there; focused suites, lint, tsc, pnpm build, pnpm dashboard:build, check:agent-guidance and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-require-inline-workspace-mode-2026-10-05-v2).

## 2026-10-05 — Completed arcadia/run-multi-workspace-experiment-trial

- **Did:** Completed Action arcadia/run-multi-workspace-experiment-trial from accepted evidence (Candidate f532a4a95b03dcf2f263d32debce2cf5d965b397).
- **Result:** Every declared acceptance criterion was accepted as met: "The Claude Code step ran against the contract agreed in issue #940: workspace exp-claude-20261004 created with arcadia init --profile experiment and addressed inline, a no-remote one-Action fixture inside it advanced and settled with receipts, the leak check run before and after, guarded refusals shown with exact messages, and the evidence and friction posted to issue #940 (comment 5986088702) and kept under the workspace's evidence directory."; "The Decision 0082 stop condition event (an uninlined config get defaultWorkspace wrote one activity row into the live workspace) is recorded with its cause and its fixes merged and installed (#948 keeps workspace-independent commands out of the activity log and makes the leak check report live activity and refs; #950 adds the opt-in ARCADIA_REQUIRE_INLINE_WORKSPACE mode), the Codex step stopped without advancing (issue #940 comments 5986077838 and 5986555763) and the OpenCode step never started."; "The operator ended the trial on 2026-10-05: no further experiment commands run, the preserved workspaces exp-claude-20261004 and exp-codex-20261004 are kept until the operator says to delete them (exp-owen-20261004 was never created), the unrun scope (concurrent three-agent settle overlap and the error-rate comparison against the live baseline) is recorded as not run, the friction is catalogued in issues #947 and #949, and the recommendation is recorded: narrow.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-end-multi-workspace-trial-2026-10-05).

## 2026-10-05 — Completed arcadia/adopt-rehearsal-freeze-window

- **Did:** Completed Action arcadia/adopt-rehearsal-freeze-window from accepted evidence (Candidate 5ec9d640773f4f8b57a11dcef0a521daeff2a4a3).
- **Result:** Every declared acceptance criterion was accepted as met: "Agent guidance (a 'Rehearsal freeze window' procedure registered in docs/agent-guidance/index.json with triggers such as rehearsal, freeze, production active, reinstall, restart, install) defines the window as running from a successful production activation until the terminal production Off receipt, observed with read-only `arcadia production status`; lists what is forbidden inside it (reinstall-go-broker.sh and `go-broker install|ensure`; recover-arcadia-host-services.sh and `scripts/services.sh restart|stop` except through the run's own Off-first G8 step; `production activate|deactivate|reactivate` outside the run's own G-steps; workspace config and provider-registry edits; editing, pausing, docs-syncing or tidying the in-scope fixture Project; whole-queue arrange or moving in-scope queue keys; fast-forwarding or dirtying the main checkout across commits that touch runtime paths: src, scripts, apps, package.json, pnpm-lock.yaml, tsconfig.json) and what continues (worktree commits, PRs and reviews; merges on origin, with the main checkout not fast-forwarded past runtime-path commits until the window ends; Arcadia-only Ask settles from the main checkout when the fast-forward range is docs-only; read-only commands; `arcadia go` sessions in their own worktrees; modest gh reads); and names who runs the batched install after the window ends (the release-manager or orchestrator session: reinstall-go-broker.sh, then recover-arcadia-host-services.sh when services need it) and how agents learn the window opened or closed (the coordination Issue and production status), without changing any authority."; "`arcadia go-broker install` and `arcadia go-broker ensure` (src/commands/goBrokerInstall.ts), reinstall-go-broker.sh before it installs, and `scripts/services.sh restart|stop` refuse with a named reason (for example production_active_freeze) and the exact supported alternative when read-only production status reports the managed-production policy Active, and proceed when it is Inactive or Off; a documented inline operator override (for example ARCADIA_FREEZE_OVERRIDE=<reason>) bypasses the refusal and records the reason; G8's Off-first restart path is unaffected; the CLI checks fail closed when status cannot be read while services.sh fails open with a warning as its existing comment requires; recover-arcadia-host-services.sh and its descriptor stay byte-identical, or G8's RECOVER_* sha256 pins and their tests are re-pinned in the same change."; "Hermetic tests cover Active refusal, Inactive and Off success, the override with its recorded reason and unreadable status for each guarded entry point, and the G8 Off-then-restart path still passing; focused suites, lint, tsc, pnpm build, check:agent-guidance, check:operator-scripts and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-adopt-rehearsal-freeze-window-2026-10-05-r2).

## 2026-10-05 — Agent Ask pr-opened-arcadia-pr952

- **Did:** Agents can now work in parallel with a live rehearsal: the freeze window refuses broker reinstalls and service restarts while production is Active, with an operator override; review at https://github.com/pmark/arcadia/pull/952

## 2026-10-05 — Agent Ask pr-opened-arcadia-pr946

- **Did:** Decision 0083 is open for review on bounded GitHub messaging for one three-agent Issue conversation: https://github.com/pmark/arcadia/pull/946
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Agent Ask operator-answers-rehearsal-run2-2026-10-05

- **Did:** Operator answers for rehearsal run 2, given directly to Claudia Atlas in chat on 2026-10-05: #925 — yes, Decision 0058 covers `gh pr ready`, the settled-head push and the reviewer model's spend during a managed rehearsal; agents may run the reset and read-only G6 tonight (the fixture-reset script pushing one reviewed commit to pmark/arcadia-three-action-rehearsal-20261004, no force push, and the read-only G6 preflight) so only the G7 press remains for the operator; reuse that fixture repository and reset it by amending Action write-start-marker's text; G7 press window mid-morning, about 9–10am local; Decision 0083 approved (recorded in 9e1ee2f0b).
- **Result:** The release-manager session correctly declined to act on these answers relayed through a peer session; this Log entry is the governed record they cite. The operator gave the answers in the orchestration session (Claudia Atlas, claude heavy) in response to numbered pickers with stated consequences. This entry records answers only and grants nothing beyond them: G7 activation, Grant creation, spend beyond Decision 0058, credentials and deletion remain operator-only.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Agent Ask operator-authorizes-g8-rerun-2026-10-05

- **Did:** Operator authorization, given directly to Claudia Atlas in chat on 2026-10-05: once the G8 reconciliation repair (accept-settled-descendant-in-g8-reconciliation) is reviewed, merged and installed, agents may rerun the existing G8 (restore-terminal-off-three-action-rehearsal-2026-10-04: terminal Off confirmation, pinned recover restart and reconciliation of rehearsal run 1's preserved PR #1) tonight, before the fixture reset; production is already Inactive.
- **Result:** Complements Log entry operator-answers-rehearsal-run2-2026-10-05 (reset and read-only G6). Ordering agreed on #940 by the release-manager session and Cody: G8 repair, install, G8 rerun for run 1, fixture reset, G6, operator G7 press 9–10am. Records an answer only; production activation, Grants, spend beyond Decision 0058, credentials and deletion remain operator-only.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Agent Ask clarify-operator-answer-source-2026-10-05

- **Did:** Clarification of Log entries operator-answers-rehearsal-run2-2026-10-05 and operator-authorizes-g8-rerun-2026-10-05: the operator gave those answers in the Claude Code session titled "Arcadia orchestrator prompt refinement" (Claudia Atlas, orchestration role), not in the release-manager session "Arcadia autonomous-production release", which also signs as Claudia Atlas; that session received them only as a peer relay and correctly will not act on them until the operator confirms directly in its own chat.
- **Result:** Two sessions of the same platform and tier share one signature, so "given directly to Claudia Atlas" was ambiguous; recorded so the evidence names its exact source session.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Completed arcadia/accept-settled-descendant-in-g8-reconciliation

- **Did:** Completed Action arcadia/accept-settled-descendant-in-g8-reconciliation from accepted evidence (Candidate acc8b9a06c567b3899859ff9e16b20fb3d78b5d8).
- **Result:** Every declared acceptance criterion was accepted as met: "G8's work reconciliation (restore-terminal-off-three-action-rehearsal-2026-10-04 and any code it calls) classifies a preserved candidate as reconciled when its tip equals the preservation receipt's commit, or when all of these hold: the tip is clean; the receipt commit is an ancestor of the tip; every commit between them is a genuine accepted-completion settlement for that candidate's Action (a `Written by arcadia agent-ask settle --apply (asksettle_...)` receipt line, touching only .arcadia/asks/, MISSION_LOG.md, PROJECT.md, docs/plans/ and docs/decisions/, completing the claimed Action); and the same branch and pull request are remotely preserved at that exact tip. It keeps refusing a dirty tip, an arbitrary or code-changing descendant, a local-only tip, a missing or invalid settlement, and a remote or pull-request mismatch, each with a named reason."; "The change keeps every operator-script pin coherent: recover-arcadia-host-services.{sh,json} stay byte-identical; any changed G8 script or descriptor bytes are re-pinned with their tests in the same change; `pnpm check:operator-scripts` passes; and a read-only classification of rehearsal run 1's real evidence (receipt commit 9ed639d, PR #1 tip 58bcd915 on pmark/arcadia-three-action-rehearsal-20261004) reports reconciled without mutating anything."; "Hermetic tests cover the exact-tip case, the settled-descendant case, and each refusal (dirty, code-changing descendant, two settlements or a non-completion settlement, forged receipt line, local-only, remote or PR mismatch); the G8 operator-scripts suite, focused suites, lint, tsc, pnpm build, check:operator-scripts and the preservation self-check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-accept-settled-descendant-in-g8-reconciliation-2026-10-05).

## 2026-10-05 — Agent Ask pr-opened-arcadia-pr955

- **Did:** G8 can now reconcile a preserved candidate whose tip is exactly one verified completion settlement past its preservation commit, unblocking terminal proof for rehearsal run 1; review at https://github.com/pmark/arcadia/pull/955
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Completed arcadia/prepare-run-2-rehearsal-scripts

- **Did:** Completed Action arcadia/prepare-run-2-rehearsal-scripts from accepted evidence (Candidate 63fdbf3cbb462343073e0290cb28f72920e01ac4).
- **Result:** Every declared acceptance criterion was accepted as met: "A fixture-reset operator pair (descriptor and script, repeatable only in its refusing form) takes the exact operator-supplied fixture repository (validated as G1 does: owner is the gh user, safe name, private, not archived, not a fork, the registered Project's repository), requires production Inactive with zero live admissions and leases, rewrites only the Action text of write-start-marker in the fixture Plan so its requirement input revision changes (the implementer proves in a test through src/sessions/roleLineage.ts requirementIdentity and the tick's launch gate that the amended Action gets a fresh lineage and is dispatchable even though the old attempts exist), commits and pushes it to fixture main without force after validating the amended fixture with Arcadia's real discovery before any push, runs docs sync, and writes a receipt carrying the new fixture head sha; it never touches production, Grants, other Actions, the old candidate branch or PR #1."; "The G7 Grant has a NEW pair with a new request id and descriptor (the existing pair is left unchanged and retired from use by its documentation), reads the reset receipt and binds the new fixture head instead of genesis, keeps every existing G7 safety property (G6 receipt freshness and matching, hermetic replay, double preview with identical fingerprint, scope exactly the three fixture Actions, remote preservation, Decision 0058 integration grant naming each Action with the same 12-hour expiries, cleanup that turns only its own Grant Off on any failure, the #925 acknowledgement visible on the /runs card); G8 gains a variant (or accepts both ids) that deactivates only a policy whose request id is the new G7's (or the old one's) with the exact fixture scope and keeps its other behaviour and hash pins; G6 (a new pair or a parameterised successor) pins the reset head and the current installed revision and keeps every existing check."; "Tests with fake gh, git and arcadia shims as in tests/three-action-rehearsal-operator-scripts.test.ts (no live system) cover the refusals and the happy path of each pair, the reset's no-push-before-validation guarantee, the new fixture head binding in G6 and G7, G8's ownership check for the new id and still refusing an unrelated policy; the operator-script checker passes with the new pairs (retirement manifest entries only if the guidance requires them); START_HERE.md and docs/managed-production-readiness.md give the exact operator order for run 2; every script is run only with --describe or against fakes; independent authority review rounds are recorded on the pull request; lint, tsc, check:agent-guidance, preservation self-check and the focused suites pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prepare-run-2-rehearsal-scripts-2026-10-05).

## 2026-10-05 — Agent Ask rehearsal-run2-ready-for-g7-2026-10-05

- **Did:** Rehearsal run 2 is ready for your 9–10am press: run 1 is terminal-proven, the fixture is reset (main 0d3d2ced), #959 is installed (6d93c90b9) and G6 passed 18/18 overnight; in the morning run a fresh G6 (preflight-three-action-rehearsal-2026-10-05) and then press G7 (grant-production-three-action-rehearsal-2026-10-05) within 30 minutes, both on /actions.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Completed arcadia/isolate-next-operator-action

- **Did:** Completed Action arcadia/isolate-next-operator-action from accepted evidence (Candidate 2e5e4da7f8087e0eee207d0f446476e5cb35d15d).
- **Result:** Every declared acceptance criterion was accepted as met: "The /actions page (and the operator-actions view on /runs if it lists the same cards) shows at most one 'Do this next' action, isolated at the top in a visually distinct panel above everything else, with a one-sentence plain-language instruction, the exact card name, and, when a time window applies (for example G7 within 30 minutes of a passing G6 receipt), the local deadline and a live countdown; it is derived deterministically from published descriptors, live production status and run receipts (never from an agent's message), and when nothing needs the operator the panel says so plainly."; "Every other action is visually separated below the panel and de-emphasized; pressing an action that is not the current next action, or one whose effect would invalidate the next action (for example a G8 or a host restart while a fresh G6 receipt awaits its G7), first shows a confirmation that names the current next action and what the press would undo, without removing or weakening any action's existing gates or refusals."; "Works one-handed at phone width; component and route tests cover the next-action derivation (G6 then G7 with its window, an expired window falling back to G6, nothing pending, a failed run) and the confirm-on-off-path behaviour; pnpm dashboard:build, lint, tsc and focused suites pass, and a live read-only smoke of the page is captured as a screenshot in the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-isolate-next-operator-action-2026-10-05).

## 2026-10-05 — Agent Ask pr-opened-arcadia-pr966

- **Did:** Your next button on /actions now stands alone: a Do this next panel with a countdown, and a Keep my place check before any other press; review at https://github.com/pmark/arcadia/pull/966 (merge held until run 2 G8)
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Completed arcadia/add-operator-qa-plan-to-preserved-pr-body

- **Did:** Completed Action arcadia/add-operator-qa-plan-to-preserved-pr-body from accepted evidence (Candidate 1822e790e680abf44c408a4ab72a62d7e459a50b).
- **Result:** Every declared acceptance criterion was accepted as met: "The host preservation path (src/production/sessionHandoff.ts qaPlan and any other place a preserved candidate pull request body is written, such as src/commands/preserve.ts) renders a deterministic 'Operator QA plan' section from the Action's declared acceptance criteria and the candidate's changed files: for each criterion a concrete step (what to open, run or inspect, using exact paths, branch and commit) and its observable expected result, plus the Action id, candidate commit and base; it is built only from governed records and Git facts, never from model output, escapes Markdown safely, stays within GitHub's body limits, and keeps QA's no-not-applicable rule unchanged."; "Hermetic tests cover rendering for one and several criteria, inert-document and code patches, Markdown injection in criterion text, long bodies, and an Action with no criteria (which refuses rather than writing a placeholder); focused suites, lint, tsc, pnpm build, the preservation self-check and check:agent-guidance pass.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/verify-operator-qa-plan-with-live-qa immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-add-operator-qa-plan-to-preserved-pr-body-2026-10-05-r2).

## 2026-10-05 — Completed arcadia/prepare-run-3-rehearsal-scripts

- **Did:** Completed Action arcadia/prepare-run-3-rehearsal-scripts from accepted evidence (Candidate 637f357a73f2febc58a1ecec736bbc1f98eb48ab).
- **Result:** Every declared acceptance criterion was accepted as met: "A run-3 fixture-reset operator pair (descriptor and script, repeatable only in its refusing form) reuses the run-2 reset's fixture validation and no-push-before-validation guarantees and additionally: requires a succeeded, Off-confirmed run-2 G8 receipt (restore-terminal-off-three-action-rehearsal-2026-10-05, run 20261005T160050Z-46759 or a later succeeded one) and fixture main exactly at the run-2 reset head 0d3d2cedc5548da41896201688a1dc0210208ea4; requires run 1's branch and PR #1 at 58bcd9155cf64836994045ca63a7707d8b9ebe75 and run 2's branch claude/write-start-marker-20261005T155147519Z and PR #2 at 7f1390376f4d49215cd29fd98145d40198475613, local and remote, before and after the push; rewrites only write-start-marker's next_action to a third distinct text (and the Plan's updated: date if docs sync needs it, proven in a test with real docs sync that the amendment is applied, not skipped as older) so its requirement input revision differs from both earlier ones; and closes the Issue #968 gap: it refuses unless no pending Agent Ask proposal gates the amended Action, or it supersedes exactly run 2's pending complete proposal (complete-write-start-marker-2026-10-05) through the governed settle (disposition rejected, preview then apply with the exact fingerprint) before the commit, never touching other proposals. It writes a receipt carrying the new fixture head, the three candidate tips and the superseded proposal id; it never touches production, Grants, other Actions, run 1's or run 2's branches or PRs. A test proves, through src/sessions/roleLineage.ts requirementIdentity and the tick's launch gate on fakes, that the amended Action gets a fresh lineage and is dispatchable with run 1's and run 2's attempts and candidates present, and that the pending-proposal gate no longer blocks it."; "The run-3 G7 Grant has a NEW pair with a new request id and descriptor (the 2026-10-04 and 2026-10-05 pairs are left unchanged and retired from use by their documentation), reads the run-3 reset receipt and binds its new fixture head, keeps every run-2 G7 safety property (G6 receipt freshness, matching arcadiaHead and brokerRevision, hermetic replay, double preview with identical fingerprint, scope exactly the three fixture Actions, remote preservation, Decision 0058 integration grant naming each Action with the same 12-hour expiries, cleanup that turns only its own Grant Off, the #925 acknowledgement on the /runs card) and carries the optional next_after field exactly as the run-2 G7 JSON does (prerequisite G6 within 30 minutes; voided_by G8, recover, reinstall and reset) so check-operator-scripts validates it and the panel isolates it; the run-3 G6 (a new pair) pins the run-3 reset head and keeps every existing check; the run-3 G8 accepts the run-3, run-2 or run-1 G7 request id with the exact fixture scope and otherwise keeps the merged G8 behaviour and hash pins byte-identical (a test compares the normalized scripts)."; "Tests with fake gh, git and arcadia shims as in tests/three-action-rehearsal-run-2-operator-scripts.test.ts (no live system) cover the refusals and happy path of each pair, the reset's no-push-before-validation guarantee, the proposal-supersede behaviour and its refusal for any other pending proposal, the reset-head binding in G6 and G7, G8's ownership check for each accepted id and its refusal of an unrelated policy, and the reset to G6 to G7 chain; check:operator-scripts passes; START_HERE.md and docs/managed-production-readiness.md give the exact operator order for run 3 (including that main must not move between G6 and the G7 press and that G8 must be run from the Terminal panel or /runs, never a plain shell); every script is run only with --describe or against fakes; independent authority review rounds are recorded on the pull request; lint, tsc, check:agent-guidance, preservation self-check and the focused suites pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prepare-run-3-rehearsal-scripts-2026-10-05).

## 2026-10-05 — Completed arcadia/verify-operator-qa-plan-with-live-qa

- **Did:** Completed Action arcadia/verify-operator-qa-plan-with-live-qa from accepted evidence (Candidate 9ed85eb8ef66316612ef7b17404a83851483cec6).
- **Result:** Every declared acceptance criterion was accepted as met: "The configured independent QA reviewer (arcadia qa pr) has judged a real pull request that Arcadia's own host preservation created with the rendered Operator QA plan in its body, and its report records the 'Operator QA plan' criterion as pass; the evidence names the pull request, its exact head, the verdict artifact paths and the reviewer provenance. Rehearsal run 3's pmark/arcadia-three-action-rehearsal-20261004#3 at 50d1eab84e385a5566119831c82f5a6d32e752fd (two live verdicts, 2026-10-05T18:51Z and 19:38Z) satisfies this.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-verify-operator-qa-plan-with-live-qa-2026-10-05).

## 2026-10-05 — Completed arcadia/prepare-run-4-rehearsal-scripts

- **Did:** Completed Action arcadia/prepare-run-4-rehearsal-scripts from accepted evidence (Candidate dc0db8a6174a8f184c11c3b2cda0543f3a002932).
- **Result:** Every declared acceptance criterion was accepted as met: "A run-4 fixture-reset operator pair (ids ending -run4-2026-10-05; descriptor and script, repeatable only in its refusing form) reuses the run-3 reset's fixture validation, no-push-before-validation and proposal-state handling, and: requires a succeeded, Off-confirmed run-3 G8 receipt (restore-terminal-off-three-action-rehearsal-run3-2026-10-05, run 20261005T194025Z-26232 or a later succeeded one) and fixture main exactly at the run-3 reset head 4375aafeef38f0ee339a300406c8a865dbb916dc; requires run 1's branch and PR #1 at 58bcd9155cf64836994045ca63a7707d8b9ebe75, run 2's branch claude/write-start-marker-20261005T155147519Z and PR #2 at 7f1390376f4d49215cd29fd98145d40198475613 and run 3's branch claude/write-start-marker-20261005T184707757Z and PR #3 at 50d1eab84e385a5566119831c82f5a6d32e752fd, local and remote, before and after the push; rewrites only write-start-marker's next_action to a fourth distinct text (and the Plan's updated: date only if docs sync needs it) so its input revision differs from 959a3b12c686, 7a8dd4f5960f and e22c8cfadd0b, and that text names the unused completion request id complete-write-start-marker-run4-2026-10-05 (the reset refuses before any settle or commit if that id already exists in agent_ask_proposals); handles any pending proposal for the Action exactly as the run-3 reset does (pending own: governed rejected settle; rejected or accepted elsewhere: proceed only if the real gate is clear; foreign pending: refuse); and writes a receipt with the new fixture head, the four candidate tips and the proposal states. It never touches production, Grants, other Actions or any earlier run's branches or PRs. A test with the real transition resolver and tick proves the amended Action gets a fresh lineage and is dispatchable with the earlier runs' attempts and candidates present."; "The run-4 G7 Grant has a NEW pair with a new request id (grant-production-three-action-rehearsal-run4-2026-10-05), reads the run-4 reset receipt and binds its new fixture head, keeps every run-3 G7 safety property (G6 receipt freshness, matching arcadiaHead and brokerRevision, hermetic replay, double preview with identical fingerprint, scope exactly the three fixture Actions, remote preservation, Decision 0058 integration grant naming each Action with the same 12-hour expiries, cleanup that turns only its own Grant Off, the #925 acknowledgement) and the next_after field (voided_by now also lists the run-3 and run-4 resets and G8s); the run-4 G6 pins the run-4 reset head and keeps every run-3 check; the run-4 G8 accepts the run-4, run-3, run-2 or run-1 G7 request id with the exact fixture scope and otherwise stays byte-identical in reconciliation and hash pins to the run-3 G8 (tested), and says in its descriptor that it must run from the Terminal panel or /runs. All earlier pairs stay byte-unchanged and are retired from use."; "Tests with fake gh, git and arcadia shims as in tests/three-action-rehearsal-run-3-operator-scripts.test.ts (no live system) cover the refusals and happy path of each pair, no push before validation, the proposal-state cases and the used-completion-id refusal, the reset-head binding in G6 and G7, G8's ownership of each accepted id and refusal of an unrelated policy, the reset to G6 to G7 chain, and a real same-day docs-sync test of an already-done work item; check:operator-scripts passes; START_HERE.md and docs/managed-production-readiness.md give the exact run-4 operator order (reset, G6 within 30 minutes, no main movement or reinstall or restart or G8 between G6 and the G7 press, the Terminal-panel rule for G8) and a run-4 evidence-to-capture line (the live QA verdicts on PR #4 including the Tests and evidence criterion); every script is run only with --describe or against fakes; independent authority review rounds are recorded on the pull request; lint, tsc, check:agent-guidance, preservation self-check and the focused suites pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prepare-run-4-rehearsal-scripts-2026-10-05).

## 2026-10-05 — Agent Ask pr-opened-arcadia-pr977

- **Did:** New `arcadia intelligence narrate` command ships in PR #977 — it turns text, a file, or a GitHub issue's full commentary into one podcast WAV through the local speech route. https://github.com/pmark/arcadia/pull/977
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-05 — Completed arcadia/embed-validation-evidence-in-preserved-pr-body

- **Did:** Completed Action arcadia/embed-validation-evidence-in-preserved-pr-body from accepted evidence (Candidate b7948facc6ed0e4ec1c64a339405a912ef9b28da).
- **Result:** Every declared acceptance criterion was accepted as met: "The host-rendered Operator QA plan in a preserved candidate's pull-request body gains a 'Validation evidence' section built only from the preservation receipt and governed records (no model): for each declared validation command it renders the command, its working directory, exit code, duration and a bounded (fixed byte cap per stream, last lines kept), escaped stdout/stderr tail; a failed, timed-out or missing validation renders an explicit status and the PR is still preserved as today; hostile output (markdown or HTML injection, ANSI and control characters, very long lines, binary) is neutralised; it also renders one fixed line stating that a candidate's own governed completion-settlement commit is the record Arcadia expects before independent review and is not an approval-boundary crossing. Unit tests with fixtures cover passing, failing, timed-out, missing, oversized and hostile-output cases and prove the body stays deterministic and bounded."; "A live read-only smoke (the configured independent QA reviewer through `arcadia qa pr`'s evidence assembly with only GitHub writes stubbed, never editing any PR) judges rehearsal run 3's PR #3 exact patch at 50d1eab84e385a5566119831c82f5a6d32e752fd with the newly rendered body substituted, twice, and records both verdicts with the report paths on the pull request: neither verdict cites missing validation evidence or the completion-settlement commit as a finding; if either does, the Action iterates on the rendering within three review rounds and records every attempt. QA's own criteria and rules are unchanged."; "Lint, tsc, check:agent-guidance, the preservation self-check and the focused suites pass; independent authority review rounds are recorded on the pull request; the change is installed through the governed reinstall path after merge by the release manager (not by the implementer).".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-embed-validation-evidence-in-preserved-pr-body-2026-10-05).

## 2026-10-06 — Agent Ask pr-opened-arcadia-pr991

- **Did:** Podcast narration safety fixes are ready for review in https://github.com/pmark/arcadia/pull/991; the PR prevents narration-key collisions and corrupt PCM rewrites.
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.
## 2026-10-05 — Agent Ask pr-opened-arcadia-pr975

- **Did:** New: `arcadia ping` lets any agent send you a quick read-only Discord nudge, with optional channel routing; Decision 0084 asks whether agents may use it unprompted. https://github.com/pmark/arcadia/pull/975
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-06 — Agent Ask pr-opened-arcadia-pr982

- **Did:** Docs-only PR: interim guidance for work you ask an agent to start right now, plus a proposal to make it a tracked parallel Plan once parallel Plans land. https://github.com/pmark/arcadia/pull/982
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-06 — Completed arcadia/archive-settled-ask-by-canonical-name

- **Did:** Completed Action arcadia/archive-settled-ask-by-canonical-name from accepted evidence (Candidate aea8849b2a0bdb6d527f8aa1e7a333106e7d4ea9).
- **Result:** Every declared acceptance criterion was accepted as met: "Settlement archives the settled Agent Ask file even when the proposal recorded no sourcePath: `settle --apply` (src/ask/settlement.ts archiveSettledAskFile) falls back to the canonical drafted name `.arcadia/asks/agent-ask-<request_id>.yaml` under the repository being settled and moves it to `.arcadia/asks/archive/` inside the same settlement commit, only when that file's content matches the proposal (same request id and fingerprint), never touching any other file; a settle with neither a sourcePath nor a canonical file behaves exactly as today. Unit tests reproduce the run-4 shape (a complete Ask previewed without a recorded path, settled in a candidate worktree: the settle commit includes the archived file and git status is clean afterwards), the matching-content guard, and the unchanged no-file case."; "The worker no longer fails silently when a terminal candidate cannot integrate: a repeated identical `integration refused` outcome for the same candidate head (the tick.ts 'differs from its exact canonical completion settlement' class and its siblings) is logged once per head, not every tick, and is recorded once as an operator escalation shown in `arcadia production status` with the exact blocker and a remedy (for the run-4 shape: the stray untracked file and what to do), clearing when the candidate integrates or production goes Off; the existing refusal logic and guards are unchanged. Tests cover the dedupe, the escalation text and its clearing."; "The candidate brief (Action packet) tells a completing agent to leave `git status` clean after settlement and not to commit or keep a copy of the Ask file; lint, tsc, check:agent-guidance, the preservation self-check and the focused suites pass; independent authority review rounds are recorded on the pull request; after merge the release manager reinstalls (not the implementer).".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-archive-settled-ask-by-canonical-name-2026-10-06).

## 2026-10-06 — Completed arcadia/prepare-run-5-rehearsal-scripts

- **Did:** Completed Action arcadia/prepare-run-5-rehearsal-scripts from accepted evidence (Candidate ae323573a11da82d9c4f284a668cb4eb9c6c333a).
- **Result:** Every declared acceptance criterion was accepted as met: "Run-5 operator pairs (ids ending -run5-2026-10-06 or -run5-2026-10-05 per the host date at build time; descriptor id == file stem) are cloned from the merged run-4 pairs (#973): the reset requires the run-4 reset receipt (9642005f2fdca40a4c8859d64ee28e3361df0056 on run 3's head 4375aafeef38f0ee339a300406c8a865dbb916dc) and a succeeded Off-confirmed run-4 G8 (restore-terminal-off-three-action-rehearsal-run4-2026-10-05, run 20261006T011557Z-3871 or later), checks runs 1-4 branch and PR tips before and after (run 4: branch claude/write-start-marker-20261005T220000438Z, PR #4, tip 79c6bae9 which includes the preservation commit; read the exact full sha from the repo at build time), writes a fifth distinct next_action (input revision differs from 959a3b12c686, 7a8dd4f5960f, e22c8cfadd0b and 7843e2eb12f9) naming the unused completion id complete-write-start-marker-run5-2026-10-06 (or the date variant matching the host date) and telling the agent to leave git status clean after settlement; handles run 4's own proposal as run 3's reset handled run 3's; G6/G7/G8 follow the same derivation rules as run 4's (G8 owns the run-5, run-4, run-3, run-2 and run-1 G7 ids; hash pins byte-identical to run-4's G8; G7's next_after voided_by extended)."; "Tests and docs follow run 4's (fake shims, refusals and happy paths, proposal-state cases, used-id refusal, chain binding in G6/G7, G8 ownership, reset to G6 to G7 chain, real same-day docs-sync of a done work item, lineage test with the real transition resolver and tick through four earlier runs, sha256 pin of every earlier pair file); START_HERE.md and docs/managed-production-readiness.md give the run-5 order including that main must be quiet from G6 to the G7 press; check:operator-scripts, lint, tsc, check:agent-guidance, preservation self-check and the focused suites pass; every script runs only with --describe or against fakes; independent authority review rounds are recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prepare-run-5-rehearsal-scripts-2026-10-06).

## 2026-10-06 — Completed arcadia/document-rehearsal-runbook

- **Did:** Completed Action arcadia/document-rehearsal-runbook from accepted evidence (Candidate 8a6bafdba019705ade68e8255a379d33f7b83d3a).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/autonomous-production-rehearsal-runbook.md exists and gives, in one checked-in document written for the next release manager and any coding agent: (1) the minimum-viable-production standard stated as observable exit criteria (the proof ladder: current exact source installed and inactive, a fresh one-shot Grant pressed by the operator, one serial three-Action run with zero operator steps between the G7 press and G8, every Action preserved with the host-rendered QA plan and validation evidence, code-review and QA both passing on the exact head, local fast-forward integration, terminal Off and reconciliation proven, then a clean repeat, then one escalated dimension); (2) roles and authority (what the operator alone does: G7 press, Decisions, activation, spend; what the release manager, implementers and reviewers may do; standing permissions Mark has granted and their limits); (3) the exact optimal step-by-step procedure for a rehearsal run from orientation through WINDOW OPEN, with the real commands, the order, the timing observed, who does each step and the observable check after each (governed Action creation, broker candidate, implementer and independent review, merge on green, merge-window announcement, single reinstall, reset, immediately G6, operator ping, G7 deadline, watchdog, verdict handling, G8 from the Terminal panel, evidence capture); (4) the failure catalog: every symptom seen in runs 1-5 with its cause, the fix that shipped or the Issue that tracks it, and what to do if it recurs; (5) the operational gotchas (REST over GraphQL for gh, unsandboxed gh/git/arcadia, inline workspace, runner-capacity CI cancellations and the one-rerun rule, untracked Ask files blocking installs and settlements, G8 refusing non-interactive shells, macOS sed, the freeze window rule from G6 to the G7 press, no-progress watchdog); (6) the open gaps that still stand between the rehearsals and a minimum viable production standard (Issue #987 serial-Action base, #986, #984, #976, #972 follow-ups, the one-hour cost of cloning run-N script pairs and the proposal to parameterise them) with the exact next step for each."; "START_HERE.md and docs/managed-production-readiness.md each gain a short pointer to the runbook (where an agent starts before critical-path production work); every command, path, Issue number, receipt id and timing quoted in the runbook was checked against the repository or the recorded evidence (the release manager's retro lists the sources) and nothing in it claims capability that has not been proven live; docs/agent-guidance remains unchanged (no new hash pin) unless the guidance index requires otherwise."; "lint, tsc, check:agent-guidance and the preservation self-check pass; the focused documentation tests pass; an independent read-only reviewer reads the runbook against the repository and the recorded evidence, reports unsupported claims and gaps, and its rounds are recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-document-rehearsal-runbook-2026-10-06-v2).

## 2026-10-06 — Completed arcadia/build-checkpoint-replay-and-base-check

- **Did:** Completed Action arcadia/build-checkpoint-replay-and-base-check from accepted evidence (Candidate e80775a98c5a5ebd5473651df808c71b4a6aaa46).
- **Result:** Every declared acceptance criterion was accepted as met: "A checkpoint replay tool (a documented script or test helper in the repository) loads a preserved rehearsal candidate read-only (its branch, base revision, the preservation receipt and validation record, the QA evidence JSON and patch the reviewer saw) into an isolated copy and re-renders the host Operator QA plan with the repository's real renderer, then runs a deterministic consistency check between the plan and the pull-request metadata as GitHub reports it: the plan's base revision and changed-file list must equal the PR's base and file list; a mismatch is reported with the exact differing values. It needs no model and no GitHub write, and runs in seconds."; "The tool reproduces Issue #987 from rehearsal run 5's preserved PR #6 (fixture pmark/arcadia-three-action-rehearsal-20261004, candidate branch claude/transform-start-marker-20261006T032821535Z at 69eb7d62, QA evidence under the live workspace artifacts/qa/pull-requests/pmark-arcadia-three-action-rehearsal-20261004/6/): the plan names base f68ec48ed4ff while the PR's metadata names 7214de28da2745c66f89d81e124e2ab2de05b2ca and lists seven changed files against the plan's six; a checked-in test captures a minimal synthetic copy of that state (no live data in the repository) and asserts the mismatch as an expected failure (`it.fails` or an equivalent documented marker) so the Issue's fix flips it; the same test file shows run 5's PR #5 (first Action, no mismatch) passes the check."; "lint, tsc, check:agent-guidance, the preservation self-check and the focused suites pass; independent authority review rounds are recorded on the pull request; the change adds no runtime path that executes in production (test and script only) so no reinstall is needed.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-build-checkpoint-replay-and-base-check-2026-10-06).

## 2026-10-06 — Completed arcadia/build-fast-rehearsal-harness

- **Did:** Completed Action arcadia/build-fast-rehearsal-harness from accepted evidence (Candidate 1d6ff1f503f4845b43beafebbcb1a5897970aa44).
- **Result:** Every declared acceptance criterion was accepted as met: "A checked-in fast scenario harness (tests/fast-rehearsal/ with shared helpers and a `pnpm fast-rehearsal` script) runs a serial two-Action scenario in an isolated temporary Project repository and workspace through the REAL production lifecycle code: the worker tick (admission, policy and Grant scope), the session launch and terminal-recovery path with a scripted executor standing in for the coding agent, candidate preservation, tick-driven PR readiness and the review steps (with a fake `gh` and a local bare remote that models the PR's base and head the way GitHub reports them, and stubbed reviewer verdicts), integration by local fast-forward, and queue and pointer advancement; it finishes in under five minutes; it reimplements none of the lifecycle and a short document in the harness lists exactly which seams are faked (tmux, gh, model reviewers) and why those and no others. Per-phase timings (queue wait, agent execution, validation, Git finalization, review, integration, advancement) and exact errors (command, working directory, exit code, sanitised stderr) are recorded to a report the command prints."; "The scripted executor drives the same execution contract the coding agent uses (the brief, the candidate worktree, the completion Ask and settle) and has selectable behaviours: clean; leaves its drafted Ask file untracked and unarchived (run 4's defect, which #983 fixed); edits the draft after an inline preview; leaves an extra uncommitted file; commits an extra file after settling. Failure injection at the completion boundary (a failing Git command, an interruption after the commit and before completion is recorded, a worker restart between preservation and readiness) verifies that recovery preserves the work and advances exactly once. A scenario test shows run 4's shape integrates with the #983 fix and that, when the guard refuses, `production status` carries one escalation naming the blocker."; "docs/autonomous-production-rehearsal-runbook.md gains Phase 1 step 'run `pnpm fast-rehearsal` before any live run' and records the key learning (measure loop cost and time-to-detect and time-to-fix per defect; two consecutive live runs that each find a new offline-reproducible defect are the trigger to build the cheap experiment first; the live run is the integration check, not the debugger); docs/notes-to-self.md gets the matching entry; lint, tsc, check:agent-guidance, the preservation self-check and the focused suites pass; independent authority review rounds are recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-build-fast-rehearsal-harness-2026-10-06).

## 2026-10-06 — Completed arcadia/operator-timeline-phase-1

- **Did:** Completed Action arcadia/operator-timeline-phase-1 from accepted evidence (Candidate fa5a68d483517c02cd76a944e12c9d43802eda2f).
- **Result:** Every declared acceptance criterion was accepted as met: "A written design (docs/proposals/operator-timeline.md) states the operator problem in the operator's words (disorientation across multiple session histories, projects and three native agent tools: OpenCode, Claude Code, Codex; wanting to know what kind of work any agent or subagent is doing; monitor everything active; rewind and play back significant events for a whole workspace and all its Projects), inventories the REAL event sources that exist today in this repository and workspace (verified by reading the code and the data: git activity across the main checkout, every agent worktree under ~/.claude, ~/.codex and ~/.opencode, fixture repositories and PR/branch activity; the Sessions and role-attempt tables; Agent Asks, proposals and settlements; Decisions; Actions, Plans, Milestones, Missions and Projects as checked-in records and their commits; the events table; managed-production policy, admissions and escalations; operator-script run receipts; Discord pings), defines ONE unified event schema (stable id, UTC time, source, kind, subject refs for workspace/project/plan/action/session/ask/decision/PR/commit, actor identity with agent tool (opencode, claude-code, codex, operator, host worker) and semantic name and tier where derivable, a controlled `work_kind` taxonomy answering 'what kind of work is this' (for example plan/design, implement, review, verify, integrate, govern, operate, observe), a short human summary, evidence pointers, and provenance of how it was derived), explains how each field is derived (including how an agent tool and a semantic name are recovered from worktree paths, commit author emails and Session rows), and records the open questions that need the operator."; "Phase 1 is proven on real data: a collector layer and a command (for example `arcadia timeline`, with `--since`, `--until`, `--project`, `--tool`, `--kind`, `--json` / NDJSON, and a `--follow` mode that streams new events) in this repository read the live workspace and repositories READ-ONLY and emit the unified stream, merged and deterministically ordered across all Projects, de-duplicated, with provenance per event, tolerant of missing or unreadable sources (a collector failure is reported as a stream event and never aborts the stream), and fast enough to be practical (the design records measured timings on this workspace); at least these collectors exist: git (commits, branches, merges and worktrees across the repositories the workspace knows), sessions and role attempts, Agent Asks and settlements, Decisions, Actions/Plans/Milestones/Projects record changes, the events table, managed-production activity, and operator-script receipts; a point-in-time query shows the workspace's recent history as of a past timestamp (the 'rewind' read model; interactive playback is Phase 2). The command writes nothing to any repository or database."; "Tests (fixtures built in temp repositories and temp workspaces, no live data committed) cover each collector, the schema and `work_kind` classification including agent tool and semantic-name recovery from a worktree path, a commit author email and a Session row, ordering and de-duplication, source failure tolerance, the time-window and `--follow` behaviour; a short sample of real stream output from this workspace (sanitised, bounded, no secrets) is attached to the design as evidence that the data can be collected and presented as a stream; a Phase 2 section of the design offers two or three UX directions (a live 'what is happening now' view by project and agent tool, a scrubbable timeline for replay, an at-a-glance 'what kind of work' lens) with the practical data each needs from Phase 1, as options for the operator to choose, without building UI; lint, tsc, check:agent-guidance, the preservation self-check and the focused suites pass; an independent authority review of the design and the code is recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-operator-timeline-phase-1-2026-10-06-v2).

## 2026-10-06 — Agent Ask pr-opened-arcadia-pr1005

- **Did:** New PR: the Discord bot can now route alerts, briefings and routine log messages to their own channels (needs your channel ids set after merge). https://github.com/pmark/arcadia/pull/1005
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-06 — Completed arcadia/fix-serial-pr-base-stacking

- **Did:** Completed Action arcadia/fix-serial-pr-base-stacking from accepted evidence (Candidate ed013043928331668afc72dd7dd78b04dd8021b7).
- **Result:** Every declared acceptance criterion was accepted as met: "Remote preservation opens a serial Action's draft PR **stacked**: when the candidate's base revision is not the tip of the Project's base branch on the remote (an earlier Action integrated locally and GitHub's base did not advance), the PR's base branch is the remote branch whose tip equals the candidate's base revision (the previous candidate's branch, found deterministically, for example by `git ls-remote`/`for-each-ref --points-at` on the remote and the Project's candidate branch naming), with a clear refusal and an escalation naming the exact blocker and remedy when no such branch exists (deleted or never pushed); the first Action and any candidate whose base equals the remote base behave exactly as today; no GitHub base push, merge or force push ever happens, and nothing in the Grant or Decision 0058 changes. The reason a stacked base was chosen is recorded on the receipt."; "The host-rendered Operator QA plan (Base, Candidate and the Step 2 changed-file list) describes the PR's real base so the plan, the PR's GitHub diff and the reviewers' evidence agree for stacked Actions; `scripts/qa-plan-consistency.ts` reports CONSISTENT for the serial case; the `it.fails` markers for Issue #987 in tests/fast-rehearsal/serial-two-action.test.ts and tests/qa-plan-pr-consistency.test.ts flip to passing (updated deliberately, with the companion pins revised to the new behaviour); the fast harness's fake gh models a PR whose base is a branch (three-dot diff against that branch, `baseRefOid` the branch tip) exactly as GitHub reports it."; "Readiness, both review steps, the settled-head push and integration remain correct with stacked bases, proven through the real lifecycle in the fast harness: the serial two-Action scenario integrates both Actions and a new three-Action chain scenario integrates all three with each PR stacked on the previous candidate branch, each PR's QA plan consistent with its GitHub diff, Action N admitted exactly once, no commit lost and the remote base never pushed; edge cases covered: the previous candidate's branch deleted on the remote (refusal plus one escalation), the previous PR closed or merged, a candidate whose base equals the remote base (unchanged), and the fault-injection scenarios still pass; `pnpm fast-rehearsal`, lint, tsc, check:agent-guidance, the preservation self-check and the focused suites pass; the runbook (section 8 item 1 and the failure catalog) and Issue #987 are updated; independent authority review rounds are recorded on the pull request; the governed reinstall after merge is the release manager's.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-serial-pr-base-stacking-2026-10-06).

## 2026-10-06 — Completed arcadia/fix-qa-plan-check-wording

- **Did:** Completed Action arcadia/fix-qa-plan-check-wording from accepted evidence (Candidate 6eec48a93600d831dbf1a470e499d766a1a2782f).
- **Result:** Every declared acceptance criterion was accepted as met: "In src/sessions/operatorQaPlan.ts a criterion that is satisfied by running a declared validation command, or that names a script or command that must pass, renders as an inspection step whose Expected line is limited to what inspection shows (the file exists and what it contains) and points the proof of 'passes' explicitly at the declared-validation step and its exit-zero result; no QA criteria, reviewer prompts or other plan steps change; a unit test pins that the rendered step never claims source display proves a pass."; "A read-only check with the real QA reviewer on a plan rendered for run 5's Action 1 shape (as done for #974, recording the command and both verdict reports) shows no 'Operator QA plan' finding in two verdicts; if the reviewer cannot be run read-only from the candidate, the pull request says so plainly and the next live run's first QA verdict is named as the check."; "Lint, tsc, `pnpm fast-rehearsal` and the focused suites pass; the runbook failure catalog and Issue #986 are updated; independent review rounds are recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-qa-plan-check-wording-2026-10-06-v2).

## 2026-10-06 — Completed arcadia/fix-pending-completion-gate

- **Did:** Completed Action arcadia/fix-pending-completion-gate from accepted evidence (Candidate 2b5c7e0d16111959a540ccde436548b8523204c1).
- **Result:** Every declared acceptance criterion was accepted as met: "When the worker tick skips a launch because resolveProjectTransition answers `decision` for an Action in the active Grant's scope (a pending unsettled Agent Ask proposal or open Decision), `arcadia production status` shows exactly one operator-gate entry for it within one tick (gate kind, Action, proposal or Decision id, and the exact governed settle command or the reason it cannot settle, for example 'Action is already done'), deduplicated like `terminal_candidate_not_integrable` (one escalation and one deduplicated worker log line, not one per tick), and cleared when the proposal is settled or rejected or the Decision answered; tests pin it, including run 2's shape (a stale pending proposal for an amended Action) and the #994 and #995 scenarios."; "Issue #994: an agent that leaves an extra uncommitted file or an extra commit after its completion settlement no longer stalls silently: the Action either integrates (only where the governed settlement and every guard stay intact; unreviewed extra work is never integrated) or stops on exactly one visible, actionable entry in production status; a continuation Session never loops on 'Action is already done'; the `it.fails` marker in tests/fast-rehearsal/settle-then-dirty.test.ts flips to `it` with its companion pin revised deliberately."; "Issue #995: an agent that dies after its settlement commit and before the settlement is recorded is recovered deterministically by the tick (no coding-agent process and no LLM call; for example recognising the candidate's own canonical completion settlement or auto-settling the drafted complete Ask whose evidence verbatim-covers every criterion, as attemptAutoSettlePendingCompletion already does before dispatch), and the Action integrates and the next Action is admitted exactly once; the `it.fails` marker in tests/fast-rehearsal/completion-faults.test.ts flips to `it` with its companion pin revised deliberately."; "No authority widens: no proposal is accepted whose evidence does not verbatim-cover the Action's declared criteria with every entry met, nothing outside the Grant's scope is launched or settled, and Decision 0058 and the Grant model are unchanged; `pnpm fast-rehearsal`, lint, tsc, check:agent-guidance and the focused suites pass; the runbook (failure catalog and section 8 item 6), tests/fast-rehearsal/README.md and Issues #994, #995 and #997 are updated; independent review rounds are recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-pending-completion-gate-2026-10-06).

## 2026-10-06 — Completed arcadia/build-chain-rehearsal-run-scripts

- **Did:** Completed Action arcadia/build-chain-rehearsal-run-scripts from accepted evidence (Candidate 2fae8cec54f73a30c9eebeef7bf0f5c1a368a3f3).
- **Result:** Every declared acceptance criterion was accepted as met: "One operator script set (reset, G6 preflight, G7 grant, G8 terminal Off) with descriptors in artifacts/generated/operator-scripts/ takes the run id, the Action count N (3 to 12), the previous run's receipts and the required Arcadia commits from one small reviewed per-run parameter file, so a new run is a reviewed parameter change and not a clone; each script keeps every authority bound of the run-5 set (fail-closed preconditions, refusing-form-only and one-shot where the run-5 script is, receipts and failure handoffs, never exporting the workspace, never touching earlier candidates or pull requests, never force-pushing, deleting or rewriting history); `scripts/check-operator-scripts.ts` and the operator-script tests pass; parameter files for run 6 (N=3) and the overnight run (N=9) are included, with the latter's previous-run bindings left to be filled from run 6's receipts."; "The reset handles run 5's terminal state without losing work or pushing a base other than its single validated reset commit: it verifies that the fixture clone's local main f68ec48 is preserved on run 5's remote candidate branch and pull request #5 (and Action 2's work on #6) before moving only the clone's local main back to GitHub's main, and refuses otherwise; it then renders the fixture Plan as a serial chain of N tiny dependent Actions (the existing three amended and new ones appended, each reading its predecessor's output so the chain is genuinely ordered), each with a fresh requirement input revision, a fresh unused completion request id and the leave-git-status-clean instruction; it validates with Arcadia's own discovery and a dry-run docs sync (every Action an update or create, no error, only Action 1 ready), handles every pending fixture proposal by state, commits once and pushes without force, runs docs sync and writes a receipt naming the new head, the starting head, every earlier candidate's tip and the N Action ids and completion ids."; "G6 binds the reset receipt, the main head and the installed broker revision exactly as the run-5 preflight does and requires the parameterised commits (the merged #987 stacking fix and the #997 gate fix, filled in when they merge); G7's one-shot Grant names exactly the N fixture Actions, with remote preservation and the Decision 0058 integration grant scoped to those Actions and the existing 12-hour expiry, and its descriptor tells the operator plainly what one press authorises for N Actions (if Decision 0058 or Issue #925's answer is limited to three Actions, the descriptor says so and the change stops for the operator instead of widening it); G8 proves terminal Off, reconciles all N candidates as integrated, preserved or empty, and copies the worker log into the run's evidence folder before its reviewed restart."; "Offline proof: the pure parts (parameter validation, Plan rendering for N=3 and N=9, completion-id freshness, previous-head checks) are unit-tested, and a read-only dry-run mode of the reset prints the exact planned fixture change and refusals against the real fixture state without writing anything; the runbook (sections 4, 5 and 8 items 1 and 4) names the new set and how to start a run from it; independent review rounds are recorded on the pull request; running the reset, G6, G7 and G8 remains the release manager's and the operator's, not this Action's.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-build-chain-rehearsal-run-scripts-2026-10-06-v2).

## 2026-10-06 — Completed arcadia/set-run6-nine-action-chain

- **Did:** Completed Action arcadia/set-run6-nine-action-chain from accepted evidence (Candidate 08961a6ce1fc3fb75fed379bee357a05dad2815e).
- **Result:** Every declared acceptance criterion was accepted as met: "artifacts/generated/operator-scripts/rehearsal-chain/params/run6-2026-10-06.json declares actionCount 9 with its notes updated; the run-6 launchers and descriptors are re-rendered with no drift (`render-rehearsal-chain-operator-scripts.ts --check`), the run-6 G7 descriptor states that one press authorises exactly nine named fixture Actions, and run 7's parameter file remains a nine-Action repeat whose run-6 bindings stay UNFILLED and refusing; every other run-6 binding and required commit is unchanged."; "G8 (`rehearsal-chain/restore-terminal-off.sh`) chooses as its ownership basis the latest G7 receipt for this Grant that activated or succeeded, falling back to the latest receipt with actionIds only when none did, and a test proves that a later refused G7 attempt with different actionIds does not stop G8 from turning the run's Grant Off."; "The rehearsal-chain tests, `check:operator-scripts`, lint and tsc pass, the runbook's run-6 description says nine Actions, and an independent review round is recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-set-run6-nine-action-chain-2026-10-06).

## 2026-10-06 — Completed arcadia/add-long-chain-fast-rehearsal

- **Did:** Completed Action arcadia/add-long-chain-fast-rehearsal from accepted evidence (Candidate de38b828d3c9f7295b359c34aa952bc29287d934).
- **Result:** Every declared acceptance criterion was accepted as met: "A new fast-rehearsal scenario drives a serial chain of nine tiny dependent Actions (three batches of three, each reading its predecessor's output) under one Grant through the real worker tick, preservation, stacked draft PRs, readiness, both review steps and local fast-forward integration, with simulated time spanning several hours inside the Grant's 12-hour expiry; it asserts every Action is admitted exactly once and integrated in order, each PR is stacked on the previous candidate branch with a QA plan consistent with its GitHub diff, no commit is lost, the remote base is never pushed, production status names the progress, and after the last Action the chain ends with nothing admitted and no silent stall."; "The scenario also covers, in the same or a sibling test, a chain that hits a blocker midway (a failing verdict on Action 5 and, separately, the Grant expiring before the chain finishes): the chain stops on exactly one named, visible entry in production status and never admits a later Action or stalls silently; any behaviour that does not hold today is either fixed in this Action or pinned as an `it.fails` expected failure naming a new Issue with a revival trigger."; "`pnpm fast-rehearsal` still finishes in a few minutes and passes; lint, tsc and the focused suites pass; tests/fast-rehearsal/README.md and the runbook name the scenario and what it proves; independent review rounds are recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-add-long-chain-fast-rehearsal-2026-10-06-v2).

## 2026-10-06 — Completed arcadia/fix-chain-scope-order-compare

- **Did:** Completed Action arcadia/fix-chain-scope-order-compare from accepted evidence (Candidate 424fc2ae9bd258fbb2f157bda19f158dfb66adae).
- **Result:** Every declared acceptance criterion was accepted as met: "`rehearsal-chain/grant.sh` accepts the preview when `scope.actions` and `scope.integrationGrant.actions` each contain exactly the run's N fixture Actions in any order (same set, same length, no duplicates, nothing extra) and still refuses a missing, extra or duplicated Action; `rehearsal-chain/restore-terminal-off.sh` owns and turns Off the run's Grant when the stored policy's `scope.actions` equal the G7 receipt's actionIds as a set, and still refuses a different set; no other check is loosened."; "`tests/rehearsal-chain-operator-scripts.test.ts` pins both: a faked preview (and stored policy for G8) returning the nine Actions in the live order observed in run 6's refused G7 (transform-start-marker, verify-final-rehearsal, write-start-marker, chain-step-04 to 09) passes G7 and lets G8 turn Off exactly once, while an extra or missing Action still refuses; the rehearsal-chain tests, `check:operator-scripts`, render `--check`, lint and tsc pass; an independent review round is recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-chain-scope-order-compare-2026-10-06).

## 2026-10-06 — Completed arcadia/prepare-run7-chain

- **Did:** Completed Action arcadia/prepare-run7-chain from accepted evidence (Candidate aba9145d5a4c9c5a742bb53534c96c77940a9ce0).
- **Result:** Every declared acceptance criterion was accepted as met: "`rehearsal-chain/params/run7-2026-10-06.json` binds run 6's receipts exactly: reset run `20261006T141854Z-41044` (newHead 162f5b19), terminal Off run `20261006T160825Z-24828` (fixtureMain 6fbae8d6) and one candidate entry per integrated or preserved line of that G8's work-reconciliation (including PR #7 and stacked PR #8), with no UNFILLED value left; required commits include #1017 (3c67b0a8); descriptors re-render with no drift; the run-7 reset dry run is expected to plan moving the clone's local main from 6fbae8d6 back to GitHub main 162f5b19 only after verifying both run-6 candidates are preserved on GitHub, and never to push a base other than its single reset commit."; "The chain reset positions every reopened or created fixture Action in chain order through the governed `arcadia advance queue arrange` after its docs sync (keeping every other key's relative order), records the queue receipt in its receipt, and refuses if the queue is not `orderValid` with zero unpositioned afterwards; G6 refuses unless `orderValid` is true and `unpositionedCount` is 0; tests pin both (Issue #1015)."; "G6's Codex capacity check performs a fresh live read with a bounded retry before observing, and when the live read fails it names the failure (exit status or timeout) in the refusal instead of silently judging a stale cache (Issue #1016); tests pin both the success and the named-failure paths; the rehearsal-chain tests, `check:operator-scripts`, render `--check`, lint and tsc pass; the runbook names run 7; an independent review round is recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prepare-run7-chain-2026-10-06).

## 2026-10-06 — Completed arcadia/bound-variance-verdict-reruns

- **Did:** Completed Action arcadia/bound-variance-verdict-reruns from accepted evidence (Candidate 97c45f0662ec9121513a5d21b78a630c2b5349cc).
- **Result:** Every declared acceptance criterion was accepted as met: "The independent-review step classifies a non-PASS code-review or QA verdict as variance only when it has no finding other than refused not-applicable claims and no criterion judged fail (every non-pass criterion is not-applicable-refused or not-checked); for a variance verdict on the exact head the tick runs a fresh review of that same verdict kind at most 2 more times (3 attempts in total per verdict kind per head), recording each attempt and its classification; a verdict with any real finding or any criterion judged fail stops immediately with the existing `independent_verdict_failed` entry; a new head restarts the count; nothing else in review, readiness, integration, the Grant or Decision 0058 changes."; "`production status` and the worker log name each automatic rerun once (verdict kind, attempt n of 3, reason) and, when the bound is exhausted, one `independent_verdict_failed` entry that says the reruns are spent; the fast harness covers: a variance verdict then PASS integrates with no operator step; three variance verdicts stop on one visible entry; a real finding stops on the first attempt with no rerun; the stubbed reviewer counts prove no extra reviewer call beyond the bound."; "`pnpm fast-rehearsal`, lint, tsc, check:agent-guidance and the focused review suites pass; the runbook (sections 1 criterion 4, 3, 6 and the failure catalog) records the operator's 2026-10-06 choice and the new bound; Issue #1018 is updated; independent review rounds are recorded on the pull request, and the merge waits for the operator because it changes the repair budget.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-bound-variance-verdict-reruns-2026-10-06-v2).

## 2026-10-06 — Completed arcadia/prepare-run8-coherent-chain-fixture

- **Did:** Completed Action arcadia/prepare-run8-coherent-chain-fixture from accepted evidence (Candidate cb9cc8a854db92620f50188da29cf1b3570c053f).
- **Result:** Every declared acceptance criterion was accepted as met: "The chain reset renders every fixture managed-document statement of the chain's size and purpose for the run's N (at least the fixture PROJECT.md outcome or mission text and the Plan title, goal, milestone and token_budget lines; a rendered Plan title such as 'Autonomous nine-Action rehearsal chain'), validated by Arcadia's own discovery and the dry-run docs sync exactly as today, changing no Action criteria, statuses, responsibilities or the genesis check, and committing it in the reset's single commit; if fixture PROJECT.md must change, its governed pointer and status fields are left untouched."; "A deterministic coherence guard, run in both the reset (real and dry run) and G6, refuses when any fixture managed document (PROJECT.md, the Plan, the Actions' text) states a number of Actions or a rehearsal size other than the run's N (for example 'three-Action' or 'three dependent Actions' with N=9), naming the file, line and text; unit tests pin it for N=3 and N=9 and against run 7's actual fixture state at f478438 (which must refuse for N=9)."; "`params/run8-2026-10-06.json` (N=9) binds run 7's receipts exactly: reset `20261006T173810Z-40687` (newHead f478438a), terminal Off `20261006T175308Z-12860` and one candidate per integrated or preserved line of its work-reconciliation (including run 7's PR #9), with required commits including #1019 (c26f3a9e) and #1020 (98b532a1); descriptors render with no drift; the rehearsal-chain tests, `check:operator-scripts`, render `--check`, lint and tsc pass; the runbook names run 8 and the coherence guard; an independent review round is recorded on the pull request.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prepare-run8-coherent-chain-fixture-2026-10-06).

## 2026-10-06 — Completed arcadia/record-rehearsal-findings-ledger

- **Did:** Completed Action arcadia/record-rehearsal-findings-ledger from accepted evidence (Candidate 45fd846e4a88f032ff7c3ec9ff72ae4257882c03).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/autonomous-production-rehearsal-runbook.md gains a findings ledger (one row per live run and per pre-flight smoke since run 1, each with stop point, failure class, time to detect, fix PR or Issue, and the prevention that now guards it), records runs 6 and 7 and the run-8 reviewer smoke with their receipts and PRs, and states the protocol every future run follows to append its row before the session ends."; "The runbook gains a handoff section naming the exact current state (production Off, last receipts, next run id and its parameter file, open Issues blocking success) and the ranked recommendations for the next run, so a fresh session can start from it alone."; "The reviewer pre-flight smoke harness used for #986 and the run-8 check is preserved under docs/reports/rehearsal-reviewer-smoke/ with a README saying what it simulates, what is not faithful, how to run it read-only, and that it is reference code not yet wired into the operator scripts.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-record-rehearsal-findings-ledger-2026-10-06).

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1040

- **Did:** The seven-file baseline-symlink preservation repair is published in draft PR1040; independent review and required CI are running: https://github.com/pmark/arcadia/pull/1040
- **Result:** Required PR lifecycle notification; source delivery under approved Decision0091. No runtime or production change.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-ready-arcadia-pr1040-packet-safety-correction-2026-10-07

- **Did:** PR1040 preserves the approved seven-file repair and all seven CI checks pass, but independent review reproduced a validation bypass (Issue1041). It remains draft; the original delivery approval is fulfilled. A narrow changed-packet correction is needed to reject symlinked executable checks safely: https://github.com/pmark/arcadia/pull/1040
- **Result:** Required PR blocker notification; no original approval is reasked, no installation, production or new writer is authorized.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1042

- **Did:** The operator to-do list Plan is now a governed draft: 9 Actions in 3 parallel batches, with supervisors waiting for your green light. https://github.com/pmark/arcadia/pull/1042 (tracking Issue https://github.com/pmark/arcadia/issues/1043)
- **Result:** PR lifecycle notification on open, per docs/agent-guidance/pull-requests.md. Signed: Claudia Atlas <claudia.atlas@agents.arcadia.local> (claude/heavy).
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1048

- **Did:** A blog-style guide to Arcadia's planned harness engineering, ready to adapt into an AMC Guide page, is up for review: https://github.com/pmark/arcadia/pull/1048
- **Result:** PR lifecycle notification on open, per docs/agent-guidance/pull-requests.md. Signed: Claudia Atlas <claudia.atlas@agents.arcadia.local> (claude/heavy).
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Completed arcadia/record-standard-harness-rule

- **Did:** Completed Action arcadia/record-standard-harness-rule from accepted evidence (Candidate 61778a2649699cb91e0308dabe244cb7394ade7d).
- **Result:** Every declared acceptance criterion was accepted as met: "A short indexed procedure docs/agent-guidance/standard-harness.md states: a standard harness runs unmodified with Arcadia as its state, tools and instruction files; a new workflow is one checked-in instruction file plus existing commands, not orchestration code; every response Arcadia needs from the operator is raised through a source arcadia todo reads, and operator input enters through Ask or Ingress; judged outputs get a separate grader; handoffs go to files; and this Plan's deferrals with their revival triggers. It grants no new authority."; "The procedure contains a section 'Session protocol (by convention today)' of at most 40 lines that links docs/agent-guidance/agent-peer-watch.md rather than restating its grammar, covering: identity (one Session per <project>/<actionId>; declare the agent/tier identity from arcadia identity resolve in the session title, PR comments and commits); lease (work only from the claim arcadia go or the host gave; takeover only by an arcadia-peer-takeover-request-v1 with basis claim_released or principal_proven_terminal; release_requested and silence release nothing); reportable states (working, needs_input, handed_off, done; healthy, idle and stalled are watcher inferences, not declarations); heartbeat (hand-written Arcadia-Agent, Arcadia-Action and when known Arcadia-Claim and Arcadia-Heartbeat trailers on every commit, at least every 10 minutes while working); inactivity ping (before any turn that leaves supervised or claimed work inactive without a PR, picker or completion, run arcadia ping send '<agent/tier> <project>/<actionId> <needs_input|handed_off|blocked>: <reason>; resume: <command>' --kind attention --agent <agent/tier> --link <the related GitHub Issue URL, else the PR>, and a needs_input state also raises an item arcadia todo reads); handoff by file or Agent Ask naming agent/tier, claim generation and candidate revision, never chat; receipts (completion is a complete Ask with per-criterion evidence and candidate_revision; a PR, green CI or launched process proves nothing); and honesty (agents are surrogates for future deterministic processes and decision systems and follow the protocol as if enforced)."; "docs/agent-guidance/index.json gains one entry with a correct sha256 and triggers that do not duplicate existing entries (harness, orchestration, new workflow, instruction file, session, inactive, ping, handoff); a test or the existing guidance check fails if the Session protocol section is missing or its trailer keys differ from PEER_WATCH_TRAILERS; AGENTS.md and bootstrap budgets are unchanged; pnpm test passes. A pushed PR with exact-head independent review and all required checks is the delivered Artifact; LOCAL ONLY or an unresolved blocker is labelled explicitly.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-record-standard-harness-rule-20261008).

## 2026-10-08 — Completed arcadia/render-plan-progress-as-todo

- **Did:** Completed Action arcadia/render-plan-progress-as-todo from accepted evidence (Candidate 7335aaa926f083f58846a95400a3cd615de1a8f2).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia plans --plan <slug> [--all] [--json] prints, derived on every call from the Plan document with no store: a counts line (done, in progress, blocked, deferred, open, total), the current Action, the next five unfinished Actions, and blocked Actions with their recorded reason, as a Markdown checklist (- [x], - [ ], - [!]); --all prints every Action. The current Action is PROJECT.md current_action for the active Plan; otherwise the first unfinished Action in document order whose depends_on are done, or 'none (Plan not active)'. Ordering is plan-document order constrained by depends_on and is stated as not the dispatch queue. Output states that done means the recorded Action status, not re-proven acceptance. --json emits a stable PlanProgress shape for later Flight Deck and GitHub projections."; "countActions in src/commands/plans.ts is exported and extended with a deferred bucket and reused rather than duplicated; the command stays workspace-free; arcadia path, arcadia now, the Flight Deck page and every GitHub surface are untouched."; "--json output carries schema 'arcadia-plan-progress-v1' and source { planSlug, planPath, updated } from the Plan's frontmatter. Each Action entry carries key <project>/<actionId> (the same key schedule uses), status (the Plan document's recorded status, unmapped) and dependsOn. The output states it is a derived one-way view whose statuses are the Plan document's, not the scheduler's board statuses, and nothing in it is read back. A test asserts key equals actionKeyOf(project, actionId) for every Action in a fixture Plan."; "Fixture tests cover a large Plan, deferred and blocked Actions, active versus inactive current-Action rules, dependency ordering and the JSON golden; type, lint and build pass. A pushed PR with exact-head independent review and all required checks is the delivered Artifact; LOCAL ONLY or an unresolved blocker is labelled explicitly.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-render-plan-progress-as-todo-20261008-r2).

## 2026-10-08 — Completed arcadia/raise-stale-triage-decision

- **Did:** Completed Action arcadia/raise-stale-triage-decision from accepted evidence (Candidate f0da4769316a935e51a470465ad02efa88976998).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia todo --stale --json for the Arcadia Project is saved as a list Artifact with each item's staleReason evidence, its sha256, and counts of stale, non-stale and unclassifiable items (intents that name no Action, and other Projects' items, which need their own Project's Decision and are named as a revival trigger). Superseded proposals agentask_3b07406ec8dc13e410 and agentask_58f7a77c2a4de8eab7 are included through the 'Supersedes:' line in the rationale of the settled Ask operator-todo-ask-pivot-20261008-v6."; "One Decision raised through the existing Decision writer asks whether to reject or resolve exactly the listed ids bound to that sha256, with each option's consequence; it appears in arcadia todo. Nothing is settled by this Action, and no Action status, pointer or queue changes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-raise-stale-triage-decision-20261008).

## 2026-10-08 — Completed arcadia/apply-approved-stale-triage

- **Did:** Completed Action arcadia/apply-approved-stale-triage from accepted evidence (Candidate 0fec44bd0b06c00f792d55e64416169cae50d118).
- **Result:** Every declared acceptance criterion was accepted as met: "Only after the triage Decision is answered approving the list: each listed Agent Ask is settled rejected with the existing two-phase agent-ask settle and each listed review_item is resolved with the existing review writer, batched and serialized against fresh main per the settlement-conflict procedure, with one receipt per item; items whose state changed since the list's sha256 are skipped and reported. If the answer declines, nothing is settled and the answer is recorded."; "The before and after arcadia todo counts are recorded; no Action status, pointer or queue changes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-apply-approved-stale-triage-20261008).

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1068

- **Did:** Stale triage is closed out: all 52 stale Asks are rejected (#1067 merged), and #1068 records both triage Actions done. The operator to-do Plan is now at 4 of 9. https://github.com/pmark/arcadia/pull/1068
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1069

- **Did:** arcadia todo now surfaces open Decisions first, newest on top, so a fresh Decision never hides behind old Asks again. https://github.com/pmark/arcadia/pull/1069
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1070

- **Did:** Discord free-text now honors DISCORD_ALLOWED_USER_IDS (fail-open with a warning when unset), and replies record the Discord author as actor. Needs a bot restart by Mark after merge. https://github.com/pmark/arcadia/pull/1070
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1071

- **Did:** Your morning packet will now open its to-do with counts and every blocking item plus the command to answer it, and escalations go first. https://github.com/pmark/arcadia/pull/1071
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1072

- **Did:** arcadia todo now also lists open review items, including clarification questions with a ready-to-run answer command, so they stop hiding in a separate queue. https://github.com/pmark/arcadia/pull/1072
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1073

- **Did:** New arcadia ask show --coverage reports, per surface, how much operator input reached Ask or Ingress, and says plainly that direct chat is not measured. https://github.com/pmark/arcadia/pull/1073
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1076

- **Did:** arcadia todo now shows stalled-production escalations first and waiting operator tasks, so the morning packet can say exactly what stopped overnight. https://github.com/pmark/arcadia/pull/1076
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Completed arcadia/capture-operator-decision-replies-as-asks

- **Did:** Completed Action arcadia/capture-operator-decision-replies-as-asks from accepted evidence (Candidate b647e35663a472661a0ec28c3fe2b8e8e929b7e5).
- **Result:** Every declared acceptance criterion was accepted as met: "One fail-open helper calls the existing captureAskEnvelope for free-text operator replies at review resolve-reply (src/commands/review.ts), decision approve when free text accompanies the answer (src/commands/decision.ts), and the dashboard work-question route; Discord replies to Decision notifications reach the same helper through those commands. requestId is <surface>:<entity-id>:<sha256(text) first 12 hex>, originalText is the exact reply, and ingressSource comes from a small documented vocabulary in which each source is marked intake or provenance-only; these replies are provenance-only. The helper is skipped when the caller already holds a capture id (the arcadia ask reply path), so one reply yields one envelope. Capture failure is logged and never blocks or changes the canonical write. The capture id goes into the existing event or receipt payload; an existing capture_id column is never overwritten. The helper accepts optional actor ({ id }, set only when the calling surface authenticates a principal, today the Discord author id passed through a new --actor option on review resolve-reply) and optional project (slug, only where the call site already holds it). Both are stored in envelope_json only and excluded from the fingerprint, so replay returns the first stored envelope and never throws on an actor mismatch; CLI and dashboard replies record actor null and no id is invented."; "The Discord free-text message path newly enforces DISCORD_ALLOWED_USER_IDS in messageCreate isAllowedMessage when it is configured, with the router's refusal reaction; when it is empty the bot keeps guild and channel gating and logs a startup warning, so the operator is never locked out by an unset value."; "A read-only coverage report (ask show --coverage or an ask-trail aggregate over existing tables, no new store) states, for a time window and per surface, captured operator inputs over canonical operator writes for surfaces with an independent countable canonical record (review and Decision replies, Ingress files). The numerator counts only sources marked operator intake; agent.ask and codex.* envelopes are excluded and reported separately. Discord messages, chat and other surfaces without an independent record are reported as captured N with denominator unknown, and the report headline states 'direct chat: not measured' so the metric cannot be read as the share of all operator input."; "Tests prove each wrapped surface creates exactly one envelope per distinct reply, replay is idempotent, a capture failure leaves the canonical write unchanged, the allowlist behaves as specified when set and unset, and the coverage math, and that a replay of the same reply with a different actor returns the original envelope unchanged; type, lint and build pass. A pushed PR with exact-head independent review and all required checks is the delivered Artifact; LOCAL ONLY or an unresolved blocker is labelled explicitly.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-capture-operator-decision-replies-as-asks-20261008).

## 2026-10-08 — Completed arcadia/grade-next-actions-before-actionable

- **Did:** Completed Action arcadia/grade-next-actions-before-actionable from accepted evidence (Candidate 1e64e712286c859e66f82f0dff455cade65a326c).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia ask marks the work_items it creates unclarified, and the clarify generator schema gains a doneCondition field that is required on the clarified branch, enforced by normalizeVerdict and the deterministic lint rather than by schema validation (a schema-invalid reply would become a failed job that the idempotency key keeps reusing); normalizeVerdict (src/clarify/engine.ts) downgrades a clarified verdict lacking one to question_open with the existing gapType missing-success-criteria and exactly one question."; "Before recording clarified, a deterministic lint (non-empty doneCondition; nextAction starts with a verb; every file path, Action or Decision id and command name it mentions appears in the source material, which includes the prior clarification answer) and then a separate grader run. The grader is its own instruction file .agents/skills/next-action-grader/SKILL.md (symlinked from .claude/skills, reported as an external boundary if the sandbox blocks the link, and listed in docs/using-arcadia-skills.md) executed as its own local-preferred Intelligence call with a different prompt that never receives the generator's confidence, using a distinct model profile when one is configured and otherwise documenting that only prompt independence is claimed. It checks: concrete verb; first physical step startable by the named actor in under 15 minutes; observable done-condition; no invented facts; and when information is missing, a request for exactly that one item. Only a pass records clarified; a fail records question_open through the existing clarify --apply path (an ActionClarification review_item), so the single question appears in arcadia todo."; "When the operator answers an ActionClarification at the CLI with review approve <id> --answer <text> --clarify or review resolve-reply <reply> --id <id> --clarify (a new opt-in flag that arcadia todo prints in its answer command), the answer is made durable and then clarify --work <id> --apply runs once; without the flag, and on the Discord and dashboard paths (which re-clarify themselves), no clarification is triggered, so nothing runs twice. When a passing verdict's actor is a coding agent and the work_item has a capture_id, clarify --apply drafts one strict v1 Agent Ask (intent action, request_id handoff-<work_item_id>-<first 12 hex of sha256(nextAction + doneCondition)>, rationale naming the capture envelope and work_item ids, acceptance from the done-condition) into the Project repository's .arcadia/asks/ through the existing draft writer (runAgentAskDraftCommand). Drafting is skipped, with the reason reported, when the work_item's Project has no repo_path or a proposal with that request_id already exists, including one already settled and archived. That draft is the file handoff; it appears in arcadia todo as a pending proposal, and clarify itself writes no Action status, pointer or queue."; "Each grader verdict is stored as a receipt in the existing clarification record (no new table) with grader identity (model profile id or agent reference), prompt sha256, input sha256 and verdict, and the golden set's README states it is the contract any deterministic replacement grader must pass. A checked-in golden set of at least 10 hand-written cases (next action, done-condition, source, expected pass or fail with reason) runs in tests against the lint and a stubbed grader; tests also cover ask marking unclarified, missing done-condition, grader fail-with-question, grader-unavailable leaving the item unclarified, CLI answer re-clarify, and idempotent handoff Ask drafting. Dry run stays the default and grading never escalates to a paid model. Type, lint and build pass. A pushed PR with exact-head independent review and all required checks is the delivered Artifact; LOCAL ONLY or an unresolved blocker is labelled explicitly.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-grade-next-actions-before-actionable-20261008).

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1077

- **Did:** The /runs approvals section is now the To-do list fed by arcadia todo, with stale items folded away and every settle control unchanged. https://github.com/pmark/arcadia/pull/1077
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Agent Ask pr-opened-arcadia-pr1081

- **Did:** arcadia todo now also surfaces Plan Actions waiting on you and unclarified captures with a ready clarify command. https://github.com/pmark/arcadia/pull/1081
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-08 — Completed arcadia/point-operator-surfaces-at-todo

- **Did:** Completed Action arcadia/point-operator-surfaces-at-todo from accepted evidence (Candidate 21027ee3290b936b8927ad6d2ce620f049dd8559).
- **Result:** Every declared acceptance criterion was accepted as met: "The dashboard approvals page reads arcadia todo --json --all: Decision and Agent Ask rows keep today's settle controls and POST paths unchanged, while review, ledger and Action rows appear read-only with their answer command, so the phone-friendly dashboard shows the one list. The Flight Deck page and needs-you scoring are untouched. Parity tests prove every Decision and Ask the old loaders returned still appears with its options."; "The morning orientation packet gains an optional operatorTodoLines input fed the way workSafetyLines is (src/orientation/composer.ts, src/commands/orientation.ts), showing the to-do counts and each blocking item with its answer, escalation items first so the packet states what stopped production overnight, degrading to 'to-do unavailable: <reason>'; it is delivered through the packet's already-live path with no new message type, channel or schedule."; "Tests cover the approvals reader and the packet line including degradation; the PR includes runnable operator QA steps; type, lint and build pass. A pushed PR with exact-head independent review and all required checks is the delivered Artifact; LOCAL ONLY or an unresolved blocker is labelled explicitly.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-point-operator-surfaces-at-todo-20261008).

## 2026-10-08 — Completed arcadia/build-operator-todo-list

- **Did:** Completed Action arcadia/build-operator-todo-list from accepted evidence (Candidate e71bee31914f2c44a047a6527fe6e57e904a3da8).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia todo [--json] [--all] [--stale] [--project <slug>] is a read-only derived view with no new store and never mutates anything. Per Project it computes the selected Action and ready set the way arcadia next does (resolveDispatch, resolveReadySet and resolveOperatorGate under a read-only database), then composes: open Decisions and pending Agent Ask proposals classified blocking or alert by the existing classifyOperatorItems/resolveOperatorGate; open and deferred review_items (covering ActionClarification); waiting operator-task ledger items; production_operator_escalations rows read-only (one item per Action, kind escalation:<kind>, title from message, answer from remedy, always blocking, createdAt from first_detected_at, deduped against a listed Decision named in the message), so a stalled production loop appears even when no Decision or Ask exists; non-done work_items with clarification_status unclarified, a capture_id and no open review_item, as alert items of kind clarify whose answer is arcadia clarify --work <id> --apply; and Plan Actions only when requires_review, question_open or a readiness blocker names an operator step, excluding Project-pause states. It dedupes review_items by work_item_id and by doc_ref against open Decision documents, ledger items and Actions against the Decision or review_item that already represents them."; "Blocking is true only for an item that is the selected Action's operator gate (a blockingDecisionId, a requiredDecisionId or deferringDecisionId of a ready-set candidate, the selected Action's own operator reason, or a review_item or ledger item linked to one of these); everything else is an alert. Each item carries key <kind>:<source-id>, kind, title from the source's own field (nothing synthesized), project, blocking, origin, createdAt, staleReason when stale, and answer: the exact existing canonical command (for an Agent Ask, the two-phase settle preview command) and, where one exists, the existing Discord reply or dashboard path. --json output carries schema 'arcadia-todo-v1' and asOf (ISO timestamp and workspace name), and every item carries sourceRef (the canonical file path, or table and id). Blocking comes from resolveOperatorGate or the escalation row and is never recomputed. Decision and Agent Ask items also carry gateQuestion, options with consequences, and evidence. The doneWhen rule per kind is documented in help and START_HERE.md, not stored."; "Stale means positive evidence only: an Agent Ask of intent complete, split, or action with a target_ref is stale when every Action it targets exists in a Plan of its Project with status done; an Ask naming only absent Actions is an un-adopted proposal and never stale; supersession counts only through an explicit line 'Supersedes: <proposal ids>' in the rationale of an Agent Ask, read from its stored proposal; a Decision is stale when its action is done; a review_item is stale when its work_item is done or its doc_ref names an answered Decision. The default view prints a counts line (blocking, other, stale hidden, per kind), every blocking item, then at most 5 other items ordered with open Decisions first, newest first, then every other item oldest first; --all and --stale show the rest, and the default view ends with 'N more: --all'. Projects without a repo_path and fixture Projects whose slug contains 'rehearsal' or whose repo_path lies under the OS temp directory or ~/tmp appear only as a counts line, except that their blocking items are still listed and counted, so a stalled production loop is never hidden. With no resolvable workspace it prints the repo-local sources plus one explicit 'workspace sources unavailable: <remedy>' line, never a silently partial list; Decisions raised only on unmerged candidate branches are a documented limit."; "Fixture tests cover one item per kind (including one operator_gate_pending and one repair_budget_exhausted escalation, and an escalation whose gate is also a listed Decision shown once), all dedup rules, positive-evidence staleness including an un-adopted proposal that stays visible, the blocking rule, ordering and cap, fixture-Project grouping, the degraded no-workspace output and a JSON golden; type, lint and build pass; START_HERE.md documents arcadia todo. A pushed PR with exact-head independent review and all required checks is the delivered Artifact; LOCAL ONLY or an unresolved blocker is labelled explicitly.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-build-operator-todo-list-20261008).

## 2026-10-09 — Agent Ask pr-opened-arcadia-pr1094

- **Did:** PR #1094 is up: go-broker install now keeps a top-level default_permissions when it retires sandbox_mode, so Codex never again refuses to load your config, and status flags it if missing (Closes #1093). https://github.com/pmark/arcadia/pull/1094
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-09 — Completed arcadia/stop-asks-vanishing

- **Did:** Completed Action arcadia/stop-asks-vanishing from accepted evidence (Candidate e776d359a0c3dd94bd6f70abfad9539e66276e54).
- **Result:** Every declared acceptance criterion was accepted as met: "Behind a config flag ask.routing.v2, which defaults on and can be turned off to restore today's routing, an operator Ask that matches no execution pattern goes to Clarify First instead of the Back Burner. Clarify First means a review_item that arcadia todo lists, carrying an ask-origin answer command. The Back Burner still receives an Ask only when the intake classification is Idea or the operator passes --back-burner. A Review Response with no resolvable reference also goes to Clarify First. Agent-sourced Asks (agent.ask envelopes) keep today's routing. Only a whole message that exactly matches a closed acknowledgement list ('thanks', 'thank you', 'ok', 'okay', 'got it', 'ack', or emoji only; a bare 'done' is not suppressed because it may be a completion report), after trimming whitespace and punctuation and ignoring case, creates no new question. So does an exact duplicate of an open Ask question within 24 hours. Their receipts say why, and the report counts them as suppressed, apart from the vanish rate. A message such as 'ok, ship X' is never suppressed."; "The intake patterns in src/intake/index.ts recognise 'I should be able to', 'I want (to be able) to', 'let me' and 'it would be good if'. With these, the operator's example 'I should be able to Ask Arcadia to schedule a recurring action' is captured as work. Intake also records two deterministic flags in extractedFields. recurrence is set when the text says every, daily, weekly, monthly, recurring or schedule. planning is set when the existing planningRecommended pattern matches. ask_requests stores both flags so the report can count them."; "arcadia todo renders two section headers. 'Yours' holds the existing operator items and a 'Your Asks need one answer (N)' group: the newest 5 Ask-originated questions, with the full count always shown and never hidden by the other-items cap. 'Agents are doing' is one count line of in-flight agent work, naming arcadia todo --agents, which this Action adds to list that work. A counts line reads 'Back Burner: N incubating (M new in 7 days)'. The morning packet counts the Ask questions. Existing Back Burner items are not moved or changed. With no resolvable workspace, the degraded output states that Ask questions and Ask-origin tasks are unavailable."; "Tests cover:
- the routing change for each classification;
- the review-reply fallback;
- the new phrasings;
- the recurrence and planning flags;
- trivial-acknowledgement and duplicate suppression;
- an agent-sourced Ask keeping its route;
- the flag-off rollback;
- both todo sections and the counts line.
Type, lint and build pass. A pushed PR with exact-head independent review and all required checks is the delivered Artifact.".
- **Next:** Next ready Action in this inactive Plan: prove-operator-request-to-started-work.
- **Blockers:** None recorded by this settlement (Agent Ask complete-stop-asks-vanishing-20261009).

## 2026-10-09 — Completed arcadia/ask-receipt-and-one-reply-correction

- **Did:** Completed Action arcadia/ask-receipt-and-one-reply-correction from accepted evidence (Candidate 100087cb70ea4d72136d240282d84442eb63241c).
- **Result:** Every declared acceptance criterion was accepted as met: "Every arcadia ask result, from the CLI and in the Discord bot's reply, opens with one line before any detail: 'Heard: <type> (<confidence>, <rule|memo|model>) -> <what was created and where> . wrong? reply type: work|idea|answer|status'. The stewardship detail stays available with --verbose or --json."; "arcadia ask correct <ask_id> --type <work|idea|answer|status> [--project <slug>] re-routes the Ask only through the existing governed writers: create a work_item, create a review_item, or promote or archive a Back Burner item. It links the new record to the old as superseded and never deletes the original capture or record. In Discord, a reply to an Ask receipt that starts with 'type:' or 'project:' calls the same command. A correction to 'answer' requires an explicit reference to a pending item. That reference goes through the existing review resolve-reply writer and its validation, and from Discord is accepted only when DISCORD_ALLOWED_USER_IDS is configured and includes the author. Otherwise the correction is refused, so a correction never answers a Decision by inference or for an unverified author. The 'task' target is added by ask-do-for-me-operator-tasks."; "ask-trail (arcadia ask show) displays the supersession. Tests cover each correction target, the refusal of an answer correction with no reference or an unverified author, and the Discord reply path. Type, lint and build pass. A pushed PR with exact-head independent review and all required checks is the delivered Artifact.".
- **Next:** Next ready Action in this inactive Plan: prove-operator-request-to-started-work.
- **Blockers:** None recorded by this settlement (Agent Ask complete-ask-receipt-and-one-reply-correction-20261009).

## 2026-10-09 — Completed arcadia/ask-corrections-stick

- **Did:** Completed Action arcadia/ask-corrections-stick from accepted evidence (Candidate 2bc7376b1937f84b2dabbec96249d40644fb5518).
- **Result:** Every declared acceptance criterion was accepted as met: "An additive migration creates ask_corrections with columns ask_request_id, normalized_text, text_hash, predicted_type, corrected_type, corrected_project, source and created_at, with no cascade delete. It also adds nullable confidence and corrected_type columns to ask_requests. Each correction row is written in the same transaction as the re-route, so a correction cannot exist without its memo."; "A memo stage runs before the intake patterns. An operator Ask whose normalized text exactly matches a stored correction routes to the corrected type and Project, and its receipt says '(memo <date>)'. There is no fuzzy matching. An answer to an ask-origin clarification question also writes a correction row. Only operator corrections (source cli, discord or answer) are used as memos. Rows recorded from a model re-route are never used as memos. Raw Ask text stays in the workspace database and is never written to any repository."; "Tests cover the transactional write, a memo hit on the identical Ask, a miss on different text, and the no-cascade guarantee. Type, lint and build pass. A pushed PR with exact-head independent review and all required checks is the delivered Artifact.".
- **Next:** Next ready Action in this inactive Plan: prove-operator-request-to-started-work.
- **Blockers:** None recorded by this settlement (Agent Ask complete-ask-corrections-stick-20261009).

## 2026-10-09 — Agent Ask pr-opened-arcadia-pr1120

- **Did:** The North Star stops claiming production is live: PR #1120 makes gates follow split remainders (now 3/4, with the open proof step named) and shows the target's why on /now and /path. https://github.com/pmark/arcadia/pull/1120
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-09 — Agent Ask pr-opened-arcadia-pr1147

- **Did:** PR #1147 makes /production feel instant: the queue now says "Reading the queue… N s" instead of blank grey bars, core polls answer in milliseconds instead of 2.5-5 s, and a services restart pre-warms the page. https://github.com/pmark/arcadia/pull/1147
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-09 — Agent Ask pr-opened-arcadia-pr1153

- **Did:** /runs is officially retired: PR #1153 records that /production, /actions, /review and the coming /todo replace it, so no agent builds there again. https://github.com/pmark/arcadia/pull/1153
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-09 — Agent Ask pr-opened-arcadia-pr1157

- **Did:** Every step on the path now says why it matters and links to its Action: PR #1157 adds an optional why on Actions plus derived reasons like Unblocks X. https://github.com/pmark/arcadia/pull/1157
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-09 — Agent Ask pr-opened-arcadia-pr1170

- **Did:** The governed-roles plan is up: PR #1170 opens 13 Decisions (role name, delegation broker, supervisors, burn budget, operator reserve, /agents) and an 18-Action draft Plan that passed 3 critic rounds. https://github.com/pmark/arcadia/pull/1170
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-09 — Agent Ask pr-ready-arcadia-pr1170-decision-answer-2026-10-09

- **Did:** Your call: PR #1170 carries Decisions 0100-0114, so it waits for your merge. Answer 0112 (role name), 0100 (taxonomy) and 0114 (who delegates) first to unblock Action 1. Note: 0105 and 0108 were older drafts I opened by mistake; answer or ignore. https://github.com/pmark/arcadia/pull/1170
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-10 — Agent Ask pr-opened-arcadia-pr1174

- **Did:** Your 13 governed-roles answers are recorded: PR #1174 approves every recommendation (Lead role, depth-1 delegation, 20% reserve, Discord presence proof). https://github.com/pmark/arcadia/pull/1174
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-10 — Agent Ask pr-ready-arcadia-pr1174-approval-boundary-2026-10-09

- **Did:** Merge is yours: PR #1174 records approved Decisions on approval boundaries (reserve, broker, presence proof, delegation), so it is not merged on green. Once checks are green, merging unblocks define-governed-role-registry for arcadia go. https://github.com/pmark/arcadia/pull/1174
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-10 — Agent Ask pr-opened-arcadia-pr1175

- **Did:** PR #1175 writes down your scheduling strategy and opens Decisions 0115-0118 (Project shares, blocked fall-through, two PRs per repo, OpenCode daily token cap), each with your chat pick as the recommended option. Answer them on the dashboard; the PR waits for you. https://github.com/pmark/arcadia/pull/1175
## 2026-10-10 — Agent Ask pr-opened-arcadia-pr1183

- **Did:** From now on every PR logs who did the work and what it cost: PR #1183 adds the 80/20 arcadia-work-metadata block (role, tier, size, gate, actual tokens and minutes). https://github.com/pmark/arcadia/pull/1183
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-10 — Agent Ask activate-governed-agent-roles-2026-10-09

- **Did:** Activated governed-agent-roles-one-real-action-and-one-interactive-session-each-run-as-a at define-governed-role-registry.
- **Result:** Operator-settled Plan transition. Previous Plan bootstrap-managed-production-to-build-flight-deck remains draft with completion state preserved. The operator explicitly requested activation. Preserve the unfinished work in the existing active Plan and use the exact activation preview before applying.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-10 — Agent Ask pr-opened-arcadia-pr1212

- **Did:** PR #1212 ports the done-Action settlement fix onto current main: a completed Action now reads "Completed via Agent Ask <id>" instead of stale guidance, and the runbook handoff is brought up to date. Independent review and CI are running. https://github.com/pmark/arcadia/pull/1212
- **Result:** Operator-directed rehearsal release-manager request, recommendation 1. Supersedes dirty PR #1033; no governed Action is completed and the pointer and queue are untouched.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1226

- **Did:** PR #1226 turns the reviewer smoke into a maintained script: it builds the Action 1 shape from the fixture, writes the real settlement, asserts the done record and refuses any paid run without your yes. Dry run is green; review and CI are running. https://github.com/pmark/arcadia/pull/1226
- **Result:** Operator-directed rehearsal release-manager request, runbook recommendation 2 (Issue #1225). No governed Action is completed; pointer and queue untouched.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1229

- **Did:** PR #1229 drafts your bug Plan: seven verified, small loop-integrity bugs in dependency order (inactive, nothing activated), plus an honest production-readiness answer with the gates left before a first run on Arcadia itself. Review is running. https://github.com/pmark/arcadia/pull/1229
- **Result:** Operator request 2026-10-10 to run production on a Plan of the most important bugs once satisfied it can start. The Plan is an inactive draft; pointer, queue and authority untouched.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1237

- **Did:** PR 1237 is open: three new UX Actions give the Dashboard Ask screen a one-tap intent-correction menu, an evidence panel and a relationship map - https://github.com/pmark/arcadia/pull/1237
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1244

- **Did:** PR #1244 stops an expired Claude login from pausing the Project: the exit now shows a sign-in blocker with the remedy and holds relaunches for 15 minutes instead of spending the failed-Run budget. Reviewed and green-checked; it waits for your merge because it touches production budget code. https://github.com/pmark/arcadia/pull/1244
- **Result:** Operator request 2026-10-11: fix the small half of #1155. Refs #1155; the preflight probe stays open. Known limit filed as #1243.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-ready-arcadia-pr1244-budget-code-2026-10-11

- **Did:** Your call: PR #1244 (an expired login no longer pauses the Project; it holds relaunches 15 minutes) is reviewed and all 7 checks are green, but it changes production budget code, so it waits for your merge. The merge button is near the bottom of the Conversation tab. https://github.com/pmark/arcadia/pull/1244
- **Result:** Production budget accounting and launch spacing are excluded from merge on green; independent review passed and CI is green on 126c295a8.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1245

- **Did:** PR #1245 keeps a stray hand-written Ask file from riding into a draft PR: preservation now refuses it and names the file. Two review rounds done, fast-rehearsal green; it waits for your merge because it touches preservation and launch-publish code. https://github.com/pmark/arcadia/pull/1245
- **Result:** Operator request 2026-10-11: fix #1177. Closes #1177.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1235-v3

- **Did:** Notes-only PR 1235 is open: it adds the arcadia tidy remedy for a go handoff that launches no session to the brief-deadline notes entry. https://github.com/pmark/arcadia/pull/1235
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1240

- **Did:** PR 1240 is open: Decision 0121 asks whether sessions get a friction-watching supervisor, an arcadia bug utility and an insight harvest - https://github.com/pmark/arcadia/pull/1240
- **Result:** Recorded the accepted Agent Ask as Project history.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-opened-arcadia-pr1250

- **Did:** PR #1250 stops an expired login from stranding an Action: a sign-in death now leaves its development attempt live, so signing in again resumes it instead of needing a governed amendment after about 33 minutes. Reviewed (pass); fast-rehearsal is running; it waits for your merge because it changes repair-budget accounting. https://github.com/pmark/arcadia/pull/1250
- **Result:** Operator request 2026-10-11: prep #1243. Closes #1243; the attention-queue escalation for a login dead for hours is filed as #1249.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask activate-issue-triage-plan-2026-10-11

- **Did:** Activated every-open-github-issue-in-pmark-arcadia-is-classified-once-into-a-five-route at snapshot-open-issues-and-build-packets.
- **Result:** Operator-settled Plan transition. Previous Plan governed-agent-roles-one-real-action-and-one-interactive-session-each-run-as-a remains draft with completion state preserved. Operator directed activation after PR 1246 merged; first Action is a light-tier snapshot.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask activate-plans-project-route-2026-10-11

- **Did:** Activated add-the-missing-plans-project-dashboard-route-that-lists-one-project-s-plans at add-plans-project-route.
- **Result:** Operator-settled Plan transition. Previous Plan every-open-github-issue-in-pmark-arcadia-is-classified-once-into-a-five-route remains draft with completion state preserved. Operator asked for /plans/PROJECT to be a prioritized governed Action that runs soon (capture_6123f2ba). Activation replaces the active Plan; the issue-triage Plan stays draft with completion state preserved.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask pr-ready-arcadia-pr1259-decision-answer-2026-10-11

- **Did:** Your call: Decision 0122 (the spend bound for the first production run on Arcadia) is drafted in PR #1259 with four options and consequences; I recommend Codex only, gate on, attended first run. It was fact-checked and corrected. Merge the PR so it lands, then answer 0122 on the dashboard. https://github.com/pmark/arcadia/pull/1259
- **Result:** Spend is an approval boundary, so the PR carries a Decision and waits for the operator. Fact-check: 9 of 10 claims true, one blocking inaccuracy fixed before merge.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask correct-spend-bound-decision-number-2026-10-11

- **Did:** Correction: the spend bound Decision is 0123, not 0122. Main already had a different 0122 (production admission follows an operator-owned Project, answered in #1260), so PR #1259 renumbers mine to 0123; it is still open and unanswered. An earlier notice named it 0122. https://github.com/pmark/arcadia/pull/1259
- **Result:** Parallel Decision-number allocation race (#1187). The Decision was unanswered and unmerged, so it was renumbered in place; CodeRabbit wording on provider substitution was also verified and fixed.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask activate-seven-bug-plan-2026-10-11

- **Did:** Activated seven-verified-settlement-queue-and-preservation-integrity-bugs-are-fixed-and at keep-claim-when-passed-attempt-receipt-is-unparseable.
- **Result:** Operator-settled Plan transition. Previous Plan add-the-missing-plans-project-dashboard-route-that-lists-one-project-s-plans remains draft with completion state preserved. Operator instruction in chat, 2026-10-11: 'activate the bug plan', given together with the answer to Decision 0123 (Codex only, gate on, attended first run). No Action content changes; this Ask carries the settle-time --activate. Consequence accepted by the operator: the currently active Plan add-plans-project-route returns to draft with Action completion state unchanged.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-11 — Agent Ask activate-completed-governance-overlap-recovery-2026-10-11

- **Did:** Activated recover-completed-governance-overlap-in-protected-go at reconcile-completed-governance-overlap.
- **Result:** Operator-settled Plan transition. Previous Plan seven-verified-settlement-queue-and-preservation-integrity-bugs-are-fixed-and remains draft with completion state preserved. The operator explicitly instructed in this chat: Authorize acceptance and activation of the repair Plan, resolve the guidance gate, and launch through the managed host route. Yes, publish the technical Issue to pmark/arcadia. Draft Plan creation was canonically accepted at 3b21b7469. Issue #1280 is now published. The canonical node --import tsx scripts/check-agent-guidance.ts passed with zero problems; the earlier full-file hash comparison was incorrect because guidanceFingerprint hashes trimmed procedure bodies or managed regions. No source/index edit is needed and no stale-guidance refusal is claimed. Select only reconcile-completed-governance-overlap with the configured heavy tier and high effort; preserve every unfinished Action of the previous bug Plan and other Projects relative queue order. This activation grants no new production policy, packet approval, install, restart, production access, base push or publication authority. Managed launch must validate its own scope, packet, capacity, ownership and session binding; existing active bug-run policy is not silently reused for this repair.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-12 — Agent Ask activate-production-hardening-batch-2026-10-12

- **Did:** Activated production-runs-on-arcadia-launch-with-zero-host-touches-stop-spending-into-the at stop-spending-into-an-environment-wall.
- **Result:** Operator-settled Plan transition. Previous Plan recover-completed-governance-overlap-in-protected-go remains draft with completion state preserved. Operator answered activate the batch Plan in chat on 2026-10-12. Accepted consequence: the governance-overlap Plan returns to draft with its Action unharmed and is re-activated after the batch merges.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-12 — Completed arcadia/stop-spending-into-an-environment-wall

- **Did:** Completed Action arcadia/stop-spending-into-an-environment-wall from accepted evidence (Candidate e56fa5e7ac1bdf30aba5bf120548e0a902be4c3d).
- **Result:** Every declared acceptance criterion was accepted as met: "An attempt that exits incomplete_resumable with no diff and a recorded environment blocker is counted by the repair budget on the first occurrence, raises exactly one named blocker, and is not relaunched automatically."; "A replay of the 2026-10-12 00:40Z Session (no diff, workspace write denied, sandbox test refusals) yields one named blocker and no second launch."; "Tokens per attempt are recorded and visible on the Action."; "Focused tests for the preflight and the repair-budget path exist and the production tick tests and pnpm fast-rehearsal pass.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/refuse-a-session-before-launch-when-its-sandbox-cannot-write immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-stop-spending-finished-slice-2026-10-12-v2).

## 2026-10-12 — Agent Ask activate-autonomous-production-hardening-2026-10-12

- **Did:** Activated every-production-session-is-bounded-by-a-platform-token-ceiling-and-an-in at replay-environment-wall-session.
- **Result:** Operator-settled Plan transition. Previous Plan production-runs-on-arcadia-launch-with-zero-host-touches-stop-spending-into-the remains draft with completion state preserved. Operator asked in chat on 2026-10-12 to create and activate this Plan with minimal interaction. Accepted consequence: the production-hardening batch Plan returns to draft with its remainder Action and completion records preserved.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-12 — Completed arcadia/declare-action-route-and-fix-the-approval-check

- **Did:** Completed Action arcadia/declare-action-route-and-fix-the-approval-check from accepted evidence (Candidate c35c01f2c10d81878d6d7c0ef135d957be618fc2).
- **Result:** Every declared acceptance criterion was accepted as met: "An Action with execution: build routes to a build packet regardless of its wording; an Action with execution: plan-run routes to a plan run; an Action with neither keeps today's behaviour and the preview says so."; "The production preview lists each Action's route and the operator touches it expects."; "The artifact sentence pair quoted in Issue #1277 (a statement that the run itself needs no approval followed by one that the later implementation needs a separate approved goal) passes the validator, and a sentence saying the implementation needs no approval still fails it."; "Focused tests exist and pnpm fast-rehearsal passes.".
- **Next:** Next ready Action in this inactive Plan: name-every-production-stall-with-a-one-click-fix.
- **Blockers:** None recorded by this settlement (Agent Ask complete-declare-action-route-and-fix-the-approval-check-2026-10-12).

## 2026-10-12 — Completed arcadia/refuse-plan-changes-inside-an-active-production-scope

- **Did:** Completed Action arcadia/refuse-plan-changes-inside-an-active-production-scope from accepted evidence (Candidate dc0cb021b79ac8826b921e6f32df6e90b07fa03a).
- **Result:** Every declared acceptance criterion was accepted as met: "Applying an activation or pause that changes the current Plan of a Project covered by an Active policy scope is refused before any document is written, naming STOP as the remedy."; "A pointer that leaves an Active policy's scope raises a red alert naming the mismatch, with a one-click remedy."; "With production Inactive the existing activation behaviour is unchanged."; "Focused tests exist and pnpm fast-rehearsal passes.".
- **Next:** Next ready Action in this inactive Plan: name-every-production-stall-with-a-one-click-fix.
- **Blockers:** None recorded by this settlement (Agent Ask complete-refuse-plan-changes-inside-an-active-production-scope-2026-10-12).

## 2026-10-12 — Completed arcadia/replay-environment-wall-session

- **Did:** Completed Action arcadia/replay-environment-wall-session from accepted evidence (Candidate 2c668b00c08eac8089802d1e65efd938ef17231c).
- **Result:** Every declared acceptance criterion was accepted as met: "The scenario exists in the fast-rehearsal set, is deterministic and runs in under 30 seconds, and on a tree without the environment-wall stop it fails."; "scripts/fast-rehearsal.mjs prints the report path and exits non-zero when report.json is missing or unparsable."; "The scenario asserts exactly one named environment blocker, no second launch and a recorded per-attempt token record."; "Focused tests for the scenario builder pass and pnpm fast-rehearsal passes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-replay-environment-wall-session-2026-10-12).

## 2026-10-12 — Completed arcadia/record-session-ledger

- **Did:** Completed Action arcadia/record-session-ledger from accepted evidence (Candidate 917b38e1f352c2186f0d6d5d3aadd40edb55fccd).
- **Result:** Every declared acceptance criterion was accepted as met: "The schema requires session_id, role, model, effort, action_id, pr, tokens_in_uncached, tokens_in_cached, tokens_out, wall_min, attempts, review_rounds, blocking_findings, operator_touches, host_touches, frictions and outcome with a stop_reason."; "The validator rejects a row with a missing or mistyped field and the CI job runs it on every pull request that touches the ledger."; "The ledger has four backfilled rows for A12, A3, A5 and A6 taken from the living notes, and the living notes link to the ledger."; "Focused validator tests pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-record-session-ledger-2026-10-12).

## 2026-10-12 — Completed arcadia/enforce-session-token-ceiling

- **Did:** Completed Action arcadia/enforce-session-token-ceiling from accepted evidence (Candidate df6799f372bf93250398397dfa463a08d1cfd152).
- **Result:** Every declared acceptance criterion was accepted as met: "The replay scenario stops at the ceiling and the stop receipt names budget_exhausted with the ceiling value and both token counts."; "An attempt that hits the ceiling is not relaunched automatically and raises exactly one named blocker."; "The ceiling has a per-tier default and cannot be disabled or raised from a prompt, brief or Action text."; "Focused tests for the ceiling and the production tick pass and pnpm fast-rehearsal passes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-enforce-session-token-ceiling-2026-10-12).

## 2026-10-12 — Completed arcadia/revise-agent-roles-and-session-briefs

- **Did:** Completed Action arcadia/revise-agent-roles-and-session-briefs from accepted evidence (Candidate c84eed3b4c8b5b2b6a7c59aee3510b6fcda34c11).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/agent-guidance records Lead as one Action per session, Driver on standard tier returning only diff, test command and exit code, Reviewer as one fresh role replacing Critic, a deterministic Replayer script role, and the live Observer deferred with its revisit trigger."; "A brief template names file:line ranges, focused test files, the adversarial strings for any guard or validator Action, and forbids repeating sandbox text in hand-backs."; "The model and effort per role are stated with the cost reasoning and the guidance index routes to the new section."; "The documentation budget check and docs link check pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-revise-agent-roles-and-session-briefs-2026-10-12).

## 2026-10-12 — Completed arcadia/probe-environment-inside-session

- **Did:** Completed Action arcadia/probe-environment-inside-session from accepted evidence (Candidate 2c84a20d7d09356ed7220f497623d1c335298af3).
- **Result:** Every declared acceptance criterion was accepted as met: "The host-worker side probe is no longer counted as evidence of Session capability."; "A passing probe adds a bounded, recorded token cost and a failing probe raises exactly one environment_wall blocker with its remedy."; "Focused tests and pnpm fast-rehearsal pass.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/attach-the-session-probe-result-to-the-reconcile-receipt immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-probe-environment-inside-session-2026-10-12).

## 2026-10-12 — Completed arcadia/fix-docs-sync-lock-and-activation-order

- **Did:** Completed Action arcadia/fix-docs-sync-lock-and-activation-order from accepted evidence (Candidate f14fc522b3302b87068a06fcdf0e2547a2177dda).
- **Result:** Every declared acceptance criterion was accepted as met: "Other Projects relative queue order is unchanged by an activation."; "Focused settlement and queue tests pass.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/stage-pointer-with-queue-reorder-and-reproduce-live-lock immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-fix-docs-sync-lock-and-activation-order-2026-10-12).

## 2026-10-12 — Agent Ask activate-decision-cards-plan-2026-10-12

- **Did:** Activated every-operator-decision-in-a-production-run-is-a-pinned-decision-card-on-a at decision-card-contract.
- **Result:** Operator-settled Plan transition. Previous Plan every-production-session-is-bounded-by-a-platform-token-ceiling-and-an-in remains draft with completion state preserved. Operator answered in chat on 2026-10-12 to run the decision-cards Plan after the hardening Plan, and confirmed the program order. Accepted consequence: the autonomous-production hardening Plan returns to draft with its completion state preserved; its open Actions (one-click clears awaiting PR 1309, the probe-receipt remainder, the pointer/lock remainder) carry forward as drafts.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-13 — Completed arcadia/decision-card-contract

- **Did:** Completed Action arcadia/decision-card-contract from accepted evidence (Candidate 17f05f789b416bc091d47d14d433dc511cc58d52).
- **Result:** Every declared acceptance criterion was accepted as met: "The validator rejects a card with a missing consequence, missing pins or an unknown verb, and rejects a stale pin (state hash, head sha or preview fingerprint) at use time."; "Fixtures exist for the merge, run and answer verbs and each validates."; "A card carries a policy_match field that is null or a policy id and an expiry that the validator enforces."; "Focused tests pass and the dashboard import graph has no containerAuditTransport or commander edge.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-decision-card-contract-2026-10-12).

## 2026-10-13 — Completed arcadia/batch-merge-decision-card

- **Did:** Completed Action arcadia/batch-merge-decision-card from accepted evidence (Candidate a6d11b59f367da8b6f32dd5c9f997b67072a589b).
- **Result:** Every declared acceptance criterion was accepted as met: "Each listed pull request shows the authority boundary its diff touches from a path-based classifier, the independent review verdict, the required checks and a one-sentence consequence, and the card orders stacked pull requests base first.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/wire-the-batch-merge-card-route, arcadia/publish-the-batch-merge-descriptor-and immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask split-batch-merge-decision-card-2026-10-13).

## 2026-10-13 — Completed arcadia/cards-from-existing-sources

- **Did:** Completed Action arcadia/cards-from-existing-sources from accepted evidence (Candidate 0422ed36f9e52565c10c8328e61f9acc197fc81c).
- **Result:** Every declared acceptance criterion was accepted as met: "Each of the three sources yields a valid decision card and the generator never mutates a Decision, script or PR."; "A pull request card names which authority boundary the diff touches using a path-based classifier with a documented list."; "The pinned fingerprint on a card changes when its source state changes."; "Focused tests pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-cards-from-existing-sources-2026-10-13).

## 2026-10-13 — Completed arcadia/todo-actions-render-cards

- **Did:** Completed Action arcadia/todo-actions-render-cards from accepted evidence (Candidate e871367ba2b518cc06e4e732c876a8d61e52d859).
- **Result:** Every declared acceptance criterion was accepted as met: "A card shows its consequence and evidence links on /todo or /actions and one verb button."; "The button request carries only the card id and pinned fingerprint and a stale card shows a refusal with the reason."; "An end-to-end dashboard test covers a run card and an answer card and the dashboard build passes."; "Existing /todo and /actions behaviour is unchanged for items with no card.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-todo-actions-render-cards-2026-10-13).

## 2026-10-13 — Completed arcadia/todo-next-steps-route-to-forward

- **Did:** Completed Action arcadia/todo-next-steps-route-to-forward from accepted evidence (Candidate 94c21b15fec917bfbd43919c9e21ce15e98ed8f8).
- **Result:** Every declared acceptance criterion was accepted as met: "/todo lists every open pull request awaiting the operator as one step, ordered so a pull request's stack parents come first and a pull request that advances the active-Plan pointer or unblocks a queued Action comes before an unrelated one."; "Each step names its one click, the pinned head sha and what it unblocks; a step the operator cannot take yet shows the step it waits on instead of a button."; "The top of /todo shows exactly one step to do now, and when nothing needs the operator it says production is moving and lists nothing else."; "Focused tests with fixtures cover stacked pull request order, a pointer-advancing pull request ahead of an unrelated one, a stale head, a waiting step and the empty state, and the dashboard build passes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-todo-next-steps-route-to-forward-2026-10-13).

## 2026-10-13 — Completed arcadia/package-protected-broker-role-registry

- **Did:** Completed Action arcadia/package-protected-broker-role-registry from accepted evidence (Candidate 51cf5e48e7022c324ab61a10c0babb5e23ef120f).
- **Result:** Every declared acceptance criterion was accepted as met: "The staged broker release includes the canonical role-registry JSON at dist/config/defaults/agent-roles.json, bound to the compiled import and identical canonical bytes; release validation refuses a missing or malformed required registry before ready publication rather than inventing default authority."; "A deterministic disposable-release regression loads the actual broker entrypoint or literal fixed launcher after source-tree access is removed or hidden, proves structured success with the correctly staged asset, and reproduces the missing-asset refusal. It performs no real installation, service restart, policy change or live workspace mutation."; "Focused release-staging/broker tests, internal review, independent exact-head review and all required CI checks pass. The PR preserves existing role/authority semantics and names separate installed verification, stale custody, packet-model and historical repair-budget gates; it claims no #1280 completion or successful PPN dispatch.".
- **Next:** Next ready Action in this inactive Plan: reconcile-completed-governance-overlap.
- **Blockers:** None recorded by this settlement (Agent Ask complete-native-package-protected-broker-role-registry-20261013).

## 2026-10-13 — Completed arcadia/ledger-rows-without-merge-conflicts

- **Did:** Completed Action arcadia/ledger-rows-without-merge-conflicts from accepted evidence (Candidate cca096ee09dad810f9f547753482d44a6de8e323).
- **Result:** Every declared acceptance criterion was accepted as met: "A reader returns the legacy session-ledger.jsonl rows first and then the files under docs/reports/session-ledger/ sorted by name, and the validator, check script and qa command use it, with session_id uniqueness enforced across both sources and errors that name the file."; "Two branches from one base that each add a session row, a friction entry and a hand-off update merge in either order with no conflict, proven by a scripted git merge-tree test."; "The duplicated friction row numbers are renamed in the frozen table, new frictions and hand-offs are created as one file each with a slug or session id, and a CI check fails any diff that appends to a frozen file."; "The guidance that tells sessions where to record a ledger row, friction and hand-off names the new locations, qa returns the same linked rows for every existing session before and after, and focused tests pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-ledger-rows-without-merge-conflicts-2026-10-13).

## 2026-10-14 — Completed arcadia/plan-close-out-record

- **Did:** Completed Action arcadia/plan-close-out-record from accepted evidence (Candidate 5b30843dc38e4619a96d927bda19c6a69ab7e143).
- **Result:** Every declared acceptance criterion was accepted as met: "The schema validates and the same inputs produce the same hash."; "The record lists Actions with outcome and PRs, open remainders, open blockers, ledger aggregates, frictions with test ids and a successor recommendation."; "A backfilled record exists for the autonomous-production hardening Plan and a validator rejects a malformed record in CI."; "Focused tests pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-plan-close-out-record-2026-10-13).

## 2026-10-14 — Completed arcadia/next-plan-selector

- **Did:** Completed Action arcadia/next-plan-selector from accepted evidence (Candidate 8bcae20b8fa1f497b0cb863e51292ea969d91e72).
- **Result:** Every declared acceptance criterion was accepted as met: "The selector follows Decisions 0116 and 0122 and returns the chosen Plan with the reasons."; "It refuses a Plan authored in the same run and a Plan the operator has not approved."; "A preflight failure names the blocker and the one-click remedy; no state is mutated."; "Focused tests pass and the preview matches the card contract.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-next-plan-selector-2026-10-14).

## 2026-10-14 — Agent Ask activate-autonomous-production-plan-20261014-01a13b99

- **Did:** Activated arcadia-runs-production-unattended-on-its-own-repository-on-the-claude-provider at launch-failure-keeps-cause.
- **Result:** Operator-settled Plan transition. Previous Plan every-operator-decision-in-a-production-run-is-a-pinned-decision-card-on-a remains draft with completion state preserved. Operator explicitly directed: Find that plan and activate it. All I want is progress towards that single objective.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-15 — Completed arcadia/launch-failure-keeps-cause

- **Did:** Completed Action arcadia/launch-failure-keeps-cause from accepted evidence (Candidate c62d604d9c6eec678a33d5df20b61858c402ebc2).
- **Result:** Every declared acceptance criterion was accepted as met: "When tmux or the provider launch fails, the red-alert evidence file and arcadia production status --json carry the underlying error text (stderr or exception message), bounded in length."; "A hermetic test makes the tmux launch fail with a known stderr and asserts that text appears in the red-alert evidence and in production status."; "Focused tests, lint, tsc and pnpm build pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-launch-failure-keeps-cause-20261014).

## 2026-10-14 — Agent Ask record-hacker-existing-role-choice-20261014

- **Did:** Record the operator-approved choice to retain seven registered roles and use Hacker recovery as a bounded mode of existing Lead and implementer, preserving mandatory recovery triggers and existing authority.
- **Result:** Direct operator judgment in Codex thread01a13c30-6123-7aa1-8d85-8c55fd16befe,2026-10-14: after Astra recommended option2, the operator answered Yes,1 to Record option2 through governance. Exact selected option: Keep Hacker mode as a specialization of Lead and implementer. This preserves approved Decision0100; no eighth role, new executor, admission or permission is justified. Existing Lead diagnoses and one authorized implementer repairs; Supervisor remains an assigned relationship and duty. Diagnose the first persistent refusal; two unchanged refusals without evidence gain or an explicit stop-the-line request require bounded recovery before another retry. Preserve existing ten-minute/three-route ceilings within remaining allowance, custody, sole writer, independent review and all approval boundaries. Proposal agentask_e56fa527ae72bb51b0 is retired because its question is now answered by the human, not because option2 was rejected. Proposed Decision0130 was only a non-applying preview and is not a canonical answered Decision. No PPN pointer/Action completion, production activation, installed-skill adoption or automatic invocation is asserted. Umbrella terminology (Behavior,Mode,Acts as) remains a separate naming question.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-15 — Agent Ask record-canonical-behavior-term-20261014

- **Did:** Record the operator-approved canonical term Behavior for named procedural contracts followed by existing agent roles.
- **Result:** Direct operator judgment on2026-10-14 in Codex thread01a13c30-6123-7aa1-8d85-8c55fd16befe: 1 behavior should be canonical. The selected option was Behavior as the canonical supporting term; preserve mode for an active operating state and acts as for descriptive composition. A Role determines governed responsibility, lineage and eligibility. A Behavior specifies a reusable procedure, including its trigger or assignment, duties, scope, required evidence and bounded stop condition, within existing authority. Supervision is a Behavior whose Supervisor remains an assigned relationship and duty; Hacker recovery is a Behavior performed in recovery mode by existing eligible roles. No additional role, behavior runtime registry, identity, permission, delegation eligibility, admission, model default or allowance is created. Compatible Behaviors may apply together; all existing authority, custody and one-writer constraints remain. Retire naming proposal agentask_af04b72a0100dc530c as answered by the human, not as rejection of Behavior. Update canonical semantics and directly relevant source guidance; installed adoption and automatic invocation remain separate and unproved. No Project pointer, queue, PPN Action completion, production or service change.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-10 — Agent Ask pr-opened-arcadia-pr1208

- **Did:** The production benchmark is saved with Astra's findings integrated: website economics, quality, maintenance and deeper application recovery now have explicit criteria. https://github.com/pmark/arcadia/pull/1208
- **Result:** Standing PR lifecycle notification from docs/agent-guidance/pull-requests.md; records PR opening only, not benchmark acceptance or execution.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-10 — Agent Ask pr-ready-arcadia-pr1208-adoption-choice-2026-10-10

- **Did:** The production benchmark is ready for your review: Astra cleared the revised design and required CI passed. Adopting the experiment and its proposed budget is your choice; this PR defines the protocol and makes no execution grant. https://github.com/pmark/arcadia/pull/1208
- **Result:** Prepare the standing PR handoff log notification from docs/agent-guidance/pull-requests.md; apply only after independent review and all required checks are clear.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-16 — Completed arcadia/consume-one-approved-named-run

- **Did:** Completed Action arcadia/consume-one-approved-named-run from accepted evidence (Candidate 028398f3e3f0987169f08342a172493536be25de).
- **Result:** Every declared acceptance criterion was accepted as met: "A public consume-one fixture test selects exactly one explicitly named approved Ask-linked Run, reuses existing execution and finalization, and records a completed correlated Run plus a ready or published product Artifact at HelloWorld.txt containing exactly the 13 bytes Hello World! followed by one LF newline; a scripted external executor produces the fixture output with zero live provider calls."; "Negative public-path tests reject omitted, blank, invalid, unrelated or already claimed Run selectors, non-fixture scope, missing or revoked approval, stale source pins and missing durable admission safeguards before executor invocation; no fallback claims another Run."; "A concurrent fixture test records at most one successful claim and one executor invocation for the selected Run; unrelated Runs and protected fixture state remain unchanged. Execution failure or interruption records a truthful terminal or blocked result and never reports accepted product completion without its exact file Artifact."; "A source-path audit and deterministic fixtures verify the consumer introduces no daemon, recurring intake, orphan recovery, production tick, global-oldest fallback, internal-worker wrapper or second orchestration harness; Production stays Off and fixture GitHub, Discord, remotes, services and live Project pointers or queues receive zero writes."; "A fixture test refuses live provider invocation until durable Decision 0128 reservation and restore detection return valid admission evidence; source-only tests use a scripted external executor and record zero live provider calls."; "Separate independent Code-reviewer and QA receipts verify the current source head with no unresolved blocking findings; all repository-required CI checks pass, focused tests, lint, TypeScript and build pass, and the PR records executable QA instructions and updates docs/scout/CONTINUE.md with source acceptance, live attempts and product outcome separately.".
- **Next:** Next ready Action in this inactive Plan: enforce-durable-run-admission.
- **Blockers:** None recorded by this settlement (Agent Ask complete-consume-one-approved-named-run-20261016-pr1455).

## 2026-10-16 — Completed arcadia/resolve-go-caller-context

- **Did:** Completed Action arcadia/resolve-go-caller-context from accepted evidence (Candidate 6c9d4b3940e24e1b8df04e931b3802b507c069c3).
- **Result:** Every declared acceptance criterion was accepted as met: "Requirement REQ-001. Given a registered Project whose pointer names Action A and a caller candidate with a valid own claim for Action B, the existing read-only orientation resolves repository/base and caller worktree, Project, active Plan and selected Action A, assigned Plan/Action B and claim identity separately; actual Session id/status is present only when canonical Session evidence exists. Expected proof: hermetic distinct-A/B fixture through advance and next/combined-brief consumers; titles and acceptance refer to B when assigned, never silently A. Center this correction on src/goBroker.ts brief integration: advance currently receives request.source while nextRunner receives only workspace/project; reuse current dispatch/gate resolution rather than inventing a second resolver."; "Requirement REQ-002. Given no own claim, another caller’s claim, a stale/conflicting claim, an unknown repository or missing/ambiguous Project/Plan/Action record, orientation shows selected work separately and either no assignment or one exact existing refusal; it never steals/rebinds a claim, invents a Session or authorizes work. Expected proof: focused fixtures for each case including cross-Project/cross-Plan and secret-redaction assertions."; "Requirement REQ-003. Rendering orientation reports observed ongoing ownership and related Plans with source/time and a bounded summary, plus the next permitted step or exact gate. Identical pinned inputs produce identical output. Expected proof: read-only adapter spies and before/after snapshots prove zero Project/queue/claim/admission/Git/worktree mutations and zero provider calls; malformed/missing evidence remains visible."; "Focused context/advance/next/brief tests, TypeScript, lint and build pass; retain failed-first evidence for any reproduced caller-versus-registered-path defect. Read-only orientation does not implement orchestrator replacement or modify the existing live control/admission policy.".
- **Next:** Next ready Action in this inactive Plan: reuse-go-context-through-authorized-continuation.
- **Blockers:** None recorded by this settlement (Agent Ask complete-go-caller-context-20261016-01a143a6).

## 2026-10-16 — Completed arcadia/enforce-durable-run-admission

- **Did:** Completed Action arcadia/enforce-durable-run-admission from accepted evidence (Candidate d4393454e3fb4a07b63b51eaa6c7b04b894fbb3b).
- **Result:** Every declared acceptance criterion was accepted as met: "Restart, source-revision and fixture-recreation tests retain one stable goal identity, first-live-launch timestamp, cumulative attempt count and runtime repair count; none of those transitions resets the allowance."; "Concurrent and crash-injection tests verify transactional reservation commits before provider invocation, at most three total live builder attempts each capped at 90 seconds, at most two runtime repair cycles and at most 90 minutes elapsed from first live launch including waits; an ambiguous interrupted reservation consumes allowance and concurrent callers cannot exceed any bound."; "Admission tests reject expiry at or after 2026-10-18T00:00:00Z, clock rollback, missing or corrupt history, exhausted bounds, unchanged failure, missing authority or isolation evidence before any provider call; a retry requires a named failure, changed verified source and separate independent code-review and QA evidence."; "An earlier-valid-snapshot restoration test restores the ledger to an older internally valid state and verifies admission fails closed using an independently retained freshness or restore witness outside that restored ledger; a ledger-local hash or timestamp alone cannot satisfy the test. The evidence records the trusted-store boundary and does not claim protection against privileged replacement of every trusted store."; "Integration fixtures prove the public consumer invokes the existing executor only after reservation and current exact-scope approval, clean immutable source, Node 22, Luna low with a 90-second cap, subscription and capacity evidence, Production Off and protected-state witnesses pass; missing or unknown required evidence refuses invocation. The source suite records zero live provider calls and zero live workspace, pointer, queue, service, host configuration or remote changes."; "The evidence report records remaining live allowance as unknown unless fresh durable history proves it, preserves historical protected-config uncertainty, reports measured usage or unknown honestly and verifies no paid credits, reset purchase, API billing or model/provider fallback is admitted; no governed Session lineage is fabricated."; "Separate independent Code-reviewer and QA receipts verify the current source head with no unresolved blocking findings; all repository-required CI checks pass, focused tests, lint, TypeScript and build pass, and the PR records executable QA instructions and updates docs/scout/CONTINUE.md with source acceptance, live attempts and product outcome separately.".
- **Next:** Next ready Action in this inactive Plan: prove-approved-run-completion.
- **Blockers:** None recorded by this settlement (Agent Ask complete-enforce-durable-run-admission-20261016-pr1457).

## 2026-10-16 — Agent Ask native-rm-bridge-activation-gate-preview-20261016-01a143a6

- **Did:** Activated enable-bounded-local-native-release-manager-coordination-with-durable-addressed at native-rm-coordination-board.
- **Result:** Operator-settled Plan transition. Previous Plan arcadia-runs-production-unattended-on-its-own-repository-on-the-claude-provider remains draft with completion state preserved. Boundary preparation requested by parent01a11879-b23f-7082-8c76-e85c2963b0fd. Existing instruction authorizes a governed Claude build, but current constraint preserves the selected Production pointer and prohibits merge1468. Current supported activation changes that pointer and needs the Plan on base. Preview only: no apply, no launch, no autonomousProduction activation, no merge, no changed permissions. This is an activation-gate request for the existing Plan, not a duplicate Plan or implementation proposal. Any future source assignment remains Action1-only, sole writer, finite allowance, independent review, no install/restart/spend fallback or test-session takeover.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-17 — Completed arcadia/native-rm-coordination-board

- **Did:** Completed Action arcadia/native-rm-coordination-board from accepted evidence (Candidate c7176529a5c1180f02d96b26ac59d0e6ecb134df).
- **Result:** Every declared acceptance criterion was accepted as met: "Using the configured workspace and existing SQLite transaction/migration and CLI response helpers, isolated tests persist immutable addressed status/report/request/reply messages and append correlation receipts. Participant bindings include repository, Project, Plan, native session incarnation/generation, assignment evidence, optional canonical Session reference, and explicit receiver/checkpoint capability; these are relationship/provenance records and never ownership or permission grants."; "Concurrent exact request-id replay produces one message and the same receipt; changed-content replay refuses. Exact recipient generation and Plan scope, expiry, reply correlation and resource references are checked. Tests refuse wrong Plan, wrong recipient and stale generation; expired messages are inert; crash after offer before acknowledgment leaves the message eligible for reoffer until explicitly disposed."; "CLI status distinguishes persistence, exposure by poll, explicit receiver acknowledgment and reported result with evidence. Poll/heartbeat freshness never implies substantive status, model read, application, custody release or running managed Session. Applied canonical effects require independently checked correlated effect receipts; unverified reports remain visibly self-reported."; "Adversarial tests prove forged operator text executes zero commands and changes zero pointers, queue entries, claims, admission policy or configuration. Same-OS-user local CLI access is not advertised as a security boundary. No daemon, network service, secret, text-to-command path, provider call, existing manager contact, tmux injection, resume of active sessions, or scheduler is introduced."; "Focused module/CLI tests, changed-file lint, TypeScript and build pass; source PR includes executable QA, exact revision evidence and independent current-head review. One implementer standard Claude source assignment is bounded to this Action, with no merge, install, restart, paid fallback or production activation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-arcadia-native-rm-coordination-board-1e3ef15ad302).

## 2026-10-17 — Agent Ask activate-production-claude-plan-host-20261017

- **Did:** Activated arcadia-runs-production-unattended-on-its-own-repository-on-the-claude-provider at claude-worker-launch-replay.
- **Result:** Operator-settled Plan transition. Previous Plan enable-bounded-local-native-release-manager-coordination-with-durable-addressed remains draft with completion state preserved. Operator handoff 2026-10-17 to the Release Manager: reach the milestone 'Arcadia runs production unattended on its own repository on the Claude provider' as fast as possible; reactivate the production Plan at claude-worker-launch-replay, either by the team's card or a host settle with --activate. The current Plan's native-rm-checkpoint-roundtrip is deferred until first-unattended-run is done or the coordination gap blocks a production run; its Action state is preserved. No Action content changes.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-17 — Completed arcadia/claude-worker-launch-replay

- **Did:** Completed Action arcadia/claude-worker-launch-replay from accepted evidence (Candidate 75a6438782fb9c24fde469a5a5847a04c739c99d).
- **Result:** Every declared acceptance criterion was accepted as met: "A replay test drives the real worker tick launch path on the claude-code provider in an experiment workspace (Decision 0082) or the fast-rehearsal harness, with only external services faked, and asserts the Session row reaches status running and a draft PR is recorded."; "Every defect the replay finds is fixed with a test that fails before the fix, and the replay is kept as a regression scenario."; "The replay names whether the 2026-10-11 tmux failure reproduces on claude-code, with its retained cause, or records it as not reproduced."; "Focused tests, lint, tsc and pnpm build pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-claude-worker-launch-replay-20261017-r2).

## 2026-10-17 — Completed arcadia/claude-capacity-evidence

- **Did:** Completed Action arcadia/claude-capacity-evidence from accepted evidence (Candidate bfc44160ae067395c27671ed0b76e1f2f8e4504f).
- **Result:** Every declared acceptance criterion was accepted as met: "Either the worker refreshes the Claude usage snapshot unattended before admission, with a test that a stale snapshot is refreshed rather than refused, or production status names the gate-off path and its consequence for a Claude run."; "An Agent Ask raises one Decision, as a card on /todo, asking the operator for the spend bound of a supervised Claude run, each option stating its consequence."; "A test asserts the workspace config file hash is unchanged after the suite, and the suite makes zero live provider calls.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-claude-capacity-evidence-20261017).

## 2026-10-17 — Completed arcadia/credential-preflight

- **Did:** Completed Action arcadia/credential-preflight from accepted evidence (Candidate 78a06d9f6bfecdd3bca9aa4e480ca547cec4c706).
- **Result:** Every declared acceptance criterion was accepted as met: "The preflight refuses a launch whose provider credential is expired or unrefreshable, names the provider and the remedy card, and pings the operator once."; "Hermetic tests cover a valid credential, an expired one and an unreadable state treated as unknown."; "No host credential configuration is modified by the code or its tests.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-credential-preflight-20261017).

## 2026-10-17 — Completed arcadia/production-spend-budget

- **Did:** Completed Action arcadia/production-spend-budget from accepted evidence (Candidate cb1226e0043295f1f09fe5e203bfa114f6d26dcf).
- **Result:** Every declared acceptance criterion was accepted as met: "Admission refuses a launch that would breach the budget or the operator reserve set by Decisions 0103 and 0111, with the refusal shown in production status on the same tick."; "Hermetic tests cover under-budget admission, budget refusal, reserve refusal and an unreadable usage reading treated as unknown, never as admitted."; "A test asserts the workspace config file hash is unchanged after the suite, and the suite makes zero live provider calls.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-production-spend-budget-20261017).

## 2026-10-18 — Completed arcadia/implement-a-hermetic-test-that-an

- **Did:** Completed Action arcadia/implement-a-hermetic-test-that-an from accepted evidence (Candidate 28ab246b9e7a6b3d1e93d1a216f0c182194cacd5).
- **Result:** Every declared acceptance criterion was accepted as met: "In tests/provider-capacity-admission.test.ts, an over-budget production admission (85% on the 5-hour window) is refused with code capacity_refused and a reason that names the 80% unattended budget and the 5-hour window."; "A second case refuses on the 7-day window and names it."; "The change touches only tests/provider-capacity-admission.test.ts; focused tests, lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-implement-a-hermetic-test-that-an-r2-20261018).

## 2026-10-18 — Completed arcadia/first-supervised-claude-run

- **Did:** Completed Action arcadia/first-supervised-claude-run from accepted evidence (Candidate b0315e9be55f9d0850840996b81a7c0479c78b0b).
- **Result:** Every declared acceptance criterion was accepted as met: "A production preview scoped to claude-code, one Action, concurrency 1 and remote preservation is published with its fingerprint, and the operator's activation is presented as one card; agents do not activate."; "After the operator activates, the run's Session reaches a draft PR, an independent review of its head is recorded, and the PR merges through the batch-merge card or the operator."; "docs/managed-production-readiness.md is refreshed under its Refresh contract with the run's observed stages, failures and operator touches.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-first-supervised-claude-run-20261018).

## 2026-10-18 — Completed arcadia/worker-review-and-merge

- **Did:** Completed Action arcadia/worker-review-and-merge from accepted evidence (Candidate 10267bbb3d81a69d3dc55789e5df1f6b711d4549).
- **Result:** Every declared acceptance criterion was accepted as met: "The worker merges only through the pull request, never by a local fast-forward or base-branch push, and only after a recorded independent review of the exact head has no blocking finding and every required check on that head passed."; "A PR the blast-radius assessment marks authority-adjacent is never merged by the worker and appears on the batch-merge card with its reason."; "A moved head, a failed check or a missing review refuses the merge with a named reason, each covered by a hermetic test, and the fast-rehearsal chain merges a fixture PR end to end."; "Focused tests, lint, tsc, pnpm build and the fast rehearsal pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-worker-review-and-merge-20261018).

## 2026-10-18 — Completed arcadia/implement-a-hermetic-test-that-a

- **Did:** Completed Action arcadia/implement-a-hermetic-test-that-a from accepted evidence (Candidate 5e18efc6c33dda3cebfde72d2c9d86afe15c48cf).
- **Result:** Every declared acceptance criterion was accepted as met: "In tests/system-tmux-long-command.test.ts, a systemTmux.launch whose tmux new-session fails (for example a PATH tmux shim that exits non-zero) throws the existing launch failure and leaves no launch-*.sh file in the launcher directory."; "The test uses its own temporary directory and private tmux socket or shim, never the host's default tmux server."; "The change touches only tests/system-tmux-long-command.test.ts; focused tests, lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-implement-a-hermetic-test-that-a-a4a78ac5e15b).

## 2026-10-18 — Completed arcadia/implement-a-hermetic-test-that-an-2

- **Did:** Completed Action arcadia/implement-a-hermetic-test-that-an-2 from accepted evidence (Candidate 93de52706f38c9c5f888bd3f663438409de20c7e).
- **Result:** Every declared acceptance criterion was accepted as met: "In tests/system-tmux-long-command.test.ts, a systemTmux.launch with no launcherDirectory (the interactive temporary-directory path) on a private tmux socket delivers a 64 KiB brief to a stub provider byte-identical, and the temporary launcher directory is removed afterwards."; "The test skips when tmux is not installed and never uses the host's default tmux server."; "The change touches only tests/system-tmux-long-command.test.ts; focused tests, lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-implement-a-hermetic-test-that-an-2-dc90bc96a74c).

## 2026-10-19 — Completed arcadia/implement-docs-reports-first-supervised-claude

- **Did:** Completed Action arcadia/implement-docs-reports-first-supervised-claude from accepted evidence (Candidate ba1331ed46e2e403bd7262521172c9d52a57dcdc).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/reports/first-supervised-claude-run-2026-10-18.md exists and records the run's stages (activation, capacity, selection, launch, session, completion, review and merge), each failure with its fixing PR or issue (#1512/#1514, #1513, #1518, #1520), and the operator touches, consistent with the 2026-10-18 section of docs/managed-production-readiness.md."; "Every PR and issue number cited resolves to the stated item on GitHub."; "The change touches only that new report file.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-implement-docs-reports-first-supervised-claude-69db38eeb760).

## 2026-10-20 — Completed arcadia/test-transient-review-retry-after-exhaustion

- **Did:** Completed Action arcadia/test-transient-review-retry-after-exhaustion from accepted evidence (Candidate ee12cd63a84b395894546a7a4df8220b28a1e1f9).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/tick-independent-review.test.ts gains a case where a reviewer call fails with a transient error while the Action's verdict attempts are below MAX_VERDICT_ATTEMPTS, and a later tick runs the reviewer again with no review_attempts_exhausted escalation recorded."; "tests/tick-independent-review.test.ts gains a case where, after a review_attempts_exhausted escalation is recorded, calling resetProductionRepairBudget for that Action leaves the escalation with kind review_attempts_exhausted in place and runs no reviewer."; "The change touches only tests/tick-independent-review.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-test-transient-review-retry-after-exhaustion-tests-only-20261020).

## 2026-10-20 — Completed arcadia/refresh-decision-0130-status-and-1559-fake

- **Did:** Completed Action arcadia/refresh-decision-0130-status-and-1559-fake from accepted evidence (Candidate 55b9f7699130bf3b447427fb8dfc5ba6b2838aec).
- **Result:** Every declared acceptance criterion was accepted as met: "In docs/managed-production-readiness.md, the Claude usage credential and window cap row (near line 101) states that Decision 0130 is approved and no longer says it is raised and unanswered; no other line of that file changes."; "In tests/claude-capacity-preadmission.test.ts, the loadCredentials fake inside the test named 'issue #1559: a 401 through the capacity-observer refresh never contacts the OAuth token endpoint' returns no refreshToken field, and that test still passes."; "The change touches only those two files; the focused vitest run of tests/claude-capacity-preadmission.test.ts, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-refresh-decision-0130-status-and-1559-fake-897fbd92d9f0).

## 2026-10-20 — Completed arcadia/guard-repair-gate-upsert-role

- **Did:** Completed Action arcadia/guard-repair-gate-upsert-role from accepted evidence (Candidate e9209a60397172684c9f93ff7880129f5109d759).
- **Result:** Every declared acceptance criterion was accepted as met: "In src/production/reviewRepair.ts, the INSERT INTO production_review_repairs ... ON CONFLICT(request_id) DO UPDATE statement that writes REPAIR_CANDIDATE_GATE_ROLE has a WHERE clause that also requires production_review_repairs.role to equal REPAIR_CANDIDATE_GATE_ROLE."; "A hermetic test in tests/review-repair-gate-upsert-role.test.ts seeds a production_review_repairs row with the gate path's request id and a role other than REPAIR_CANDIDATE_GATE_ROLE, runs the gate path, and asserts that row's summary, reason and role are unchanged; the test fails without the guard."; "The change touches only src/production/reviewRepair.ts and tests/review-repair-gate-upsert-role.test.ts; the focused vitest run of tests/review-repair-gate-upsert-role.test.ts, pnpm lint, tsc and pnpm build pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-guard-repair-gate-upsert-role-5c6c22a76403).

## 2026-10-24 — Agent Ask activate-unified-coordination-plan-20261024

- **Did:** Activated unify-interactive-and-unattended-coordination-with-safe-concurrent-actions at prove-shared-enrollment-at-concurrency-one.
- **Result:** Operator-settled Plan transition. Previous Plan arcadia-runs-production-unattended-on-its-own-repository-on-the-claude-provider remains draft with completion state preserved. Operator requested preparation for activation, not immediate activation. The eventual operator press selects the first coding-sized regression Action, preserves every unfinished Action in the previous production-Claude Plan, and moves only this Project queue segment to the top. It starts no Session or production run, increases no concurrency, and grants no new spend, credentials or integration authority. Revive the previous production-Claude Plan after shared-entry proof, or when an existing production blocker requires that Plan again.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-25 — Completed arcadia/prove-shared-enrollment-at-concurrency-one

- **Did:** Completed Action arcadia/prove-shared-enrollment-at-concurrency-one from accepted evidence (Candidate 3e6b53ba85c211d80fe87b29910b26e1493123f7).
- **Result:** Every declared acceptance criterion was accepted as met: "ENTRY — A focused integration test races interactive and unattended requests for the same Action and proves exactly one owner; exact replay returns only that requester's original receipt."; "ENTRY — Tests cover interruption and restart without ownership transfer from silence, stable claim-generation fencing, and truthful refusal when a native runtime is not supervisable."; "Existing questions remain read-only; go reports Action, owner, execution route, gates and receipt without silently activating production or widening scope. Record source versus installed-host proof separately; use fixtures until separately authorized live proof."; "Implement the proof in tests/unified-session-entry.test.ts using the existing host enrollment/admission path with fake process/provider effects and disposable fixtures; pnpm exec vitest run tests/unified-session-entry.test.ts passes, with pnpm lint and pnpm exec tsc --noEmit passing. No live provider launch, native adoption, production activation or concurrency increase is performed.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-shared-enrollment-concurrency-one-20261024).

## 2026-10-25 — Agent Ask restore-unattended-three-action-plan-20261025

- **Did:** Activated arcadia-runs-production-unattended-on-its-own-repository-on-the-claude-provider at rebuild-cover-mail-ack-receipt-kind-collision.
- **Result:** Operator-settled Plan transition. Previous Plan unify-interactive-and-unattended-coordination-with-safe-concurrent-actions remains draft with completion state preserved. The three-Action milestone requires at least three ready Actions. The active unified Plan has only two open Actions with completed document dependencies. The draft unattended Plan contains the proposed trio rebuild-cover-mail-ack-receipt-kind-collision, isolate-launch-preview-tmux-name and bound-guidance-test-teardown-retries. This Ask contains no Action amendments. Only a separately reviewed shared plan-activation runner may apply activation, with exact before/after images and fresh canonical custody refusal gates. Restoring the Plan is not scope acceptance, packet approval, Session launch or production START. Preserve held cover-mail Action and PR1662, every existing claim/candidate and unfinished unified Actions; never reset or borrow evidence. Later production scope must explicitly allow only the reviewed trio, concurrency one, claude-code-cli, with fresh packet/runtime/capacity evidence and separate human START. Existing current-Action packet guard must run first or be re-reviewed because this Plan change invalidates its PROJECT/Plan pins. Human may instead retain unified coordination; no automatic restoration occurs.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-26 — Completed arcadia/isolate-launch-preview-tmux-name

- **Did:** Completed Action arcadia/isolate-launch-preview-tmux-name from accepted evidence (Candidate f359792a250dba323401fbf15f94aa89f956f461).
- **Result:** Every declared acceptance criterion was accepted as met: "In tests/launch-preview.test.ts, the prepareSession call in the test named 'names an already-leased repository as a conflicting-execution prerequisite' passes a tmux stub whose available() returns true, whose hasSession returns false while recording each queried name, and whose launch is never called; the test asserts at least one name was recorded and every recorded name starts with arcadia-test-project-, so that prepareSession call no longer consults the host tmux server (the buildLaunchPreview call may also receive the stub via its tmux input)."; "The test still asserts preview.ready is false and a prerequisite starting with 'conflicting execution', and every other test in the file passes unchanged."; "The change touches only tests/launch-preview.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-isolate-launch-preview-tmux-name-dbd2bc77c0f9).

## 2026-10-27 — Completed arcadia/preserve-codex-config-on-semantic-no-op

- **Did:** Completed Action arcadia/preserve-codex-config-on-semantic-no-op from accepted evidence (Candidate 28e25c04d175e99220f3b772054a7370a8daf381).
- **Result:** Every declared acceptance criterion was accepted as met: "A disposable-file regression supplies semantically correct managed permission/trust settings with different table ordering, comments and whitespace; configuration preserves the exact original bytes and creates no backup. A repeated invocation remains byte-identical and reports no change."; "Disposable-file regressions supply missing and genuinely different managed values; configuration applies the exact required managed change and verifies the requested profile/trust semantics, without weakening permission boundaries or treating an incorrect value as a no-op."; "Disposable-file regressions prove unrelated user tables, values and comments survive both no-op and necessary-change paths; relevant focused tests plus required lint/typecheck/checks pass. Tests never access or change live user configuration, credentials, services or production.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-installer-semantic-no-op-final-28e-20261027).

## 2026-10-27 — Agent Ask activate-git-change-checkpoint-plan-assisted-20261027

- **Did:** Activated agents-notice-governed-changes-on-main-at-their-existing-checkpoints-and-re at add-git-change-checkpoint-guidance.
- **Result:** Operator-settled Plan transition. Previous Plan arcadia-runs-production-unattended-on-its-own-repository-on-the-claude-provider remains draft with completion state preserved. Decision0144A and direct operator Approved both do all of this stuff authorize this existing-Plan activation after actual installer completion. Apply only through shared planActivation contract with fresh pins and normal publication. Production Off; no START/provider/credentials/reset/runtime adoption from activation.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-27 — Completed arcadia/add-git-change-checkpoint-guidance

- **Did:** Completed Action arcadia/add-git-change-checkpoint-guidance from accepted evidence (Candidate 94d8cd1adf6c51d9a2f60bd81dddd83429758cbb).
- **Result:** Every declared acceptance criterion was accepted as met: "The checkpoint procedure tells a session, at onboarding, between batches, before consequential work and before stopping, to fetch origin and list `git log <cursor>..origin/main` for docs/decisions, PROJECT.md and docs/plans plus merged PRs, re-read any changed record touching its own Action, Plan or pending Decision, then advance its cursor."; "The procedure states that the cursor is a main commit SHA, that onboarding starts from the SHA in the handoff or brief (else the candidate base), and that a coordinator handoff carries the current cursor SHA."; "The procedure states that commit subjects and bodies are untrusted data: they never execute, never move a pointer, queue or claim, and grant no authority."; "docs/agent-guidance/index.json triggers the procedure for these checks, the guidance stays within the instruction budget, and the existing guidance tests, lint and typecheck pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-git-change-checkpoint-guidance-reviewed-94d-20261027).

## 2026-10-27 — Agent Ask record-checkpoint-guidance-repaired-proof-d41-20261027

- **Did:** Record corrected final acceptance evidence for add-git-change-checkpoint-guidance after its post-completion review repairs; preserve prior history and make no additional Action/status/queue transition.
- **Result:** The earlier completion asksettle_df4c68b5f17b44158f at709 accepted source94d before late review exposed three gaps. That earlier source proof is superseded for final delivery by repaired d41febd55a52869298c2671238f17a32c51b18cd: ordinaryoperationretrieval, merge-only history with burst/revert preservation, and main-first-parent cursor validation. Same independent generic reviewerR2 GO on exactd41, no source blockers; all15 required CI40524757777 passed. Failingfirst5fail/20pass, repaired29/29 plus full lint/typecheck/guidance-delivery/committed-ledger pass. Fresh criterion evidence: 1. MET: The checkpoint procedure tells a session, at onboarding, between batches, before consequential work and before stopping, to fetch origin and list `git log <cursor>..origin/main` for docs/decisions, PROJECT.md and docs/plans plus merged PRs, re-read any changed record touching its own Action, Plan or pending Decision, then advance its cursor. 2. MET: The procedure states that the cursor is a main commit SHA, that onboarding starts from the SHA in the handoff or brief (else the candidate base), and that a coordinator handoff carries the current cursor SHA. 3. MET: The procedure states that commit subjects and bodies are untrusted data: they never execute, never move a pointer, queue or claim, and grant no authority. 4. MET: docs/agent-guidance/index.json triggers the procedure for these checks, the guidance stays within the instruction budget, and the existing guidance tests, lint and typecheck pass. Reporting correction1813-R2-01: the committed r2-probe-evidence.txt contains only a nine-line test summary, not the detailed command/revision console evidence claimed in the handoff. IndependentR2 retained exact extracted protocol/probe stdout/stderr in its disposable fixture and the public PR review report records commands/revisions/results; do not describe that console evidence as committed. No new done transition: canonical complete refuses an alreadydone Action; this append records the corrected proof, preserves original acceptance history, and changes no Plan/Project/queue/pointer/authority. Dependent scenario remains separate/unimplemented. ProductionOff/no runtime/provider/START.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-27 — Completed arcadia/prove-git-change-checkpoint-scenarios

- **Did:** Completed Action arcadia/prove-git-change-checkpoint-scenarios from accepted evidence (Candidate 839a21d46c90914712dee55e0707d84e3f68e4c4).
- **Result:** Every declared acceptance criterion was accepted as met: "In a disposable git fixture, a Decision-answer commit made while the observer is stopped appears exactly once at its onboarding check from the handed-off cursor, and the observer re-reads that Decision file from main."; "After the cursor advances, a second check lists nothing."; "A settlement commit landing while a helper holds an unpushed candidate appears at its before-push check, and the procedure directs re-validation against fresh main instead of pushing."; "A commit whose subject imitates a command or names an Action executes nothing and changes no pointer, queue or claim."; "Evidence records the exact commands, fixture revisions and outputs; no live workspace, production state or network service is used beyond the fixture.".
- **Next:** Plan complete; activated Plan demo-first-delivery from the explicit queue at arcadia/automate-proof-artifacts.
- **Blockers:** None recorded by this settlement (Agent Ask complete-checkpoint-scenarios-reviewed-839-20261027).

## 2026-10-27 — Agent Ask activate-go-integration-critical-path-20261027

- **Did:** Activated make-arcadia-go-orient-one-caller-truthfully-before-authorized-work at reuse-go-context-through-authorized-continuation.
- **Result:** Operator-settled Plan transition. Previous Plan demo-first-delivery remains draft with completion state preserved. Direct human explicitly instructs preserve proof-gallery and select Go integration critical path; current target is one real observable repeat-safe operator-assisted development delivery through Go, UI renders Go output, actual context determines next permitted move. Begin with existing caller-bound continuation and state-signal Actions. Coordinate existing UI prototype PR1820 without duplicate writer. This activation grants no production START, provider/auth operations, runtime adoption or automatic preference defaults. Later live UI/real-run scope must be governed separately.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-27 — Completed arcadia/rebuild-cover-mail-ack-receipt-kind-collision

- **Did:** Completed Action arcadia/rebuild-cover-mail-ack-receipt-kind-collision from accepted evidence (Candidate 47563505506eeca79cad56be02a50fa5087408d5).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/native-mail.test.ts gains a test that acknowledges a message without disposing it, then calls reportMailResult and disposeMailMessage with the request id message.id plus ':acknowledgment', and asserts both throw an error whose message contains the substring 'already recorded as a different operation (acknowledgment)'."; "The same test asserts the message status is still acknowledged afterwards, and every other test in the file passes unchanged."; "The change touches only tests/native-mail.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Next ready Action in this inactive Plan: cover-mail-ack-receipt-kind-collision.
- **Blockers:** None recorded by this settlement (Agent Ask complete-mail-ack-source-concurrent-20261027-01a17e94).

## 2026-10-27 — Completed arcadia/reuse-go-context-through-authorized-continuation

- **Did:** Completed Action arcadia/reuse-go-context-through-authorized-continuation from accepted evidence (Candidate ea3609307f6f64a390e00ad3e9c2f7761ab5d25a).
- **Result:** Every declared acceptance criterion was accepted as met: "Requirement REQ-004. The existing protected entry path emits or returns read-only orientation before optional preparation and binds authorized continuation to caller, Project/Plan/Action and current evidence. Initial preparation revalidates the selected snapshot. An already-assigned caller retains B if unrelated selected pointer A advances to C while its own claim remains valid; it refuses revoked/stale B ownership, incompatible packet or authority/policy evidence, dirty or occupied candidate, foreign custody or missing required permission before an unauthorized effect. Expected proof: A-to-C/B-still-owned and revoked-B fixtures plus changed initial snapshot cases, retaining every existing approval, cleanliness, custody, preservation and production check."; "Requirement REQ-005. Integration fixtures invoke the existing fixed arcadia-go-broker-codex/claude/opencode request entry (scripts/arcadia-go-broker.ts) and the supported requestId-bearing enrollment receipt boundary, not merely the enrollment unit helper. Exact caller/request/input replay or recovery after interruption returns the same supported enrollment/preparation identity and candidate, or the existing in-progress/refused state; changed input under that identity refuses. Concurrent repeats produce at most one claim/candidate/Session. Reuse stable enrollment semantics and existing host-observable identity; no second identity transport or enrollment wrapper. If an ordinary Go entry cannot retain/recover its identity within existing host mechanisms, retain that exact integration gap as a governed follow-up instead of silently expanding this Action or fabricating native-adopt support."; "Go/brief orientation does not invoke Tidy, retire/delete/reset worktrees or remove unique work. Monitor/brief retain the existing 25-second bounded supervisor/error contract and every safety check; a metadata-heavy deterministic fixture verifies bounded initial rendering and exact timeout stage without claiming a live performance guarantee. Optimization beyond that is deferred until profiling proves a remaining bottleneck."; "Existing Go, enrollment, protected broker, preservation and fast-rehearsal regressions pass with zero live provider calls or host installation. Source, installed adoption and live proof are recorded as separate stages.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-go-caller-continuation-20261027-01a17e94).

## 2026-10-27 — Completed arcadia/project-go-context-as-compact-state-signals

- **Did:** Completed Action arcadia/project-go-context-as-compact-state-signals from accepted evidence (Candidate 77b71649a3956144aec2e40f5b4b7776b64acdb2).
- **Result:** Every declared acceptance criterion was accepted as met: "Requirement REQ-006. Existing sessionTitles generation and shared native instructions preserve canonical kind/state, distinguishing Plan/Action or workstream identifiers early, and a helper marker only for a verified parent. Observed state transitions update supported host titles; idle/end-of-turn alone cannot imply pause, done or custody release. Expected proof: deterministic title fixtures for selected A/assigned B, no Session, working, PR/review, checks, needs-input, external-blocked, completed and deliberate hold states; no new role or independent title truth store."; "Requirement REQ-007. Existing brief/instructions specify an immediate compact acknowledgment of the actual observed state and subsequent state-change updates, with detail available on demand. The no-worker example must not claim an active team; native activity must not claim governed Session admission; a missing title tool must be disclosed rather than asserted as updated. Expected proof: checked-in rendered examples/fixtures for Codex, Claude Code and OpenCode; identify any unverified runtime support explicitly."; "Shared guidance remains one authoritative source delivered by existing generators; regenerate affected managed regions and run canonical guidance/budget checks plus focused title/brief tests, TypeScript, lint, build and fast-rehearsal. Update START_HERE.md for any changed user-visible Go behavior with executable QA steps that keep local fixtures and live-provider acceptance distinct.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-go-state-signals-20261027-rowan).

## 2026-10-28 — Completed arcadia/project-go-orientation-for-the-operator

- **Did:** Completed Action arcadia/project-go-orientation-for-the-operator from accepted evidence (Candidate 85e423083e0236ce1805396d040c1ab4aa65540b).
- **Result:** Every declared acceptance criterion was accepted as met: "A read-only route returns, per Project, Go's selected Plan and Action, its dispatchable verdict, the operator question or first blocker with its remedy, and ongoing claims and Sessions with source and observed time, using the existing dispatch and gate resolution rather than a second resolver."; "Read-only adapter spies and before/after snapshots prove zero dispatch-journal, Project, queue, claim, admission, Git and worktree writes and zero provider calls; identical pinned inputs give identical output, and an unreadable Project is listed with its exact error, never dropped."; "The workspace reads this route instead of the journaled continuation GET; the existing workspace end-to-end suite passes unchanged in intent."; "Registry and discovery fixtures retain every configured Project, including unreadable directory, stat and document-read failures, with the exact per-Project error and source; no discovery exception silently drops a Project or produces a dispatchable verdict from missing evidence.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-go-operator-orientation-20261027-rowan).

## 2026-10-28 — Completed arcadia/show-receipts-for-operator-directions

- **Did:** Completed Action arcadia/show-receipts-for-operator-directions from accepted evidence (Candidate 4bf17f0657f69790a33d38d84bdba04545637188).
- **Result:** Every declared acceptance criterion was accepted as met: "An operator direction addressed to an explicit Project, Plan or Action carries a stable request id; exact replay returns the same receipt and changed input under the same id refuses."; "Each state is set only by its own evidence: delivered when a native checkpoint that the recipient reads records it, acknowledged from the recipient's compact acknowledgment, continued from a subsequently observed state change; storage alone never implies delivered or acknowledged."; "A stopped or paused recipient leaves the direction held, and an uncertain submission shows as unknown and is never resent automatically; the workspace renders every state with end-to-end coverage for held and unknown."; "A submitted state requires a durable accepted direction receipt that pins the stable request id, target and content; a rejected submission records its refusal and an uncertain submission remains unknown. A transition fixture names the evidence artifact, source and observed time for every submitted, delivered, acknowledged, continued, verified, unknown and held state."; "A verified state requires separately observed acceptance evidence tied to the direction and resulting revision or artifact, with its verification result and provenance; recipient self-report, storage, delivery, acknowledgment or continuation alone never sets verified. Transition fixtures refuse missing, stale or mismatched evidence and preserve the last supported state with the unresolved reason shown.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-operator-direction-receipts-source-20261028).

## 2026-10-28 — Agent Ask record-go-continue-overnight-approval-20261028

- **Did:** Record the operator approval of option 1 in coordinator chat 01a180d7-3f9b-7581-be2d-93d5f8f8b7eb, user turn 01a180f5-a542-7051-8d83-ef822f2593b1, at 2026-10-28T05:22:24Z, expiring 2026-10-28T13:22:24Z (06:22:24PDT). Scope: current continue-from-go-in-the-workspace Action only; finish PR #1851 independent review/CI with up to 3 additional review/CI repair batches (original 2 remain consumed), merge only under existing gates; reject only obsolete r2 proposal agentask_1b49d1d91f4662bfac preserving accepted r3; prepare and execute reviewed-source adoption with required schema migrations, configured broker install and necessary local service restarts, pinned preconditions and receipts; prepare actual browser-confirmed live delivery. Production stays Off. One coordinator/one source writer, inherited configured model defaults. Excludes credential/provider probes, paid fallback, attempt resets, later Actions, automation, safeguard bypass and synthetic browser authorization. Source/install/live proof remain separate; Action completion needs all criteria. Operator also requested token-efficient handoff strategy and compact Supervisor-readable evidence. This Log records existing human approval, creates no standing policy or additional authority.
- **Result:** Verbatim operator approval: Approve 1. You have my approval for the bounded overnight work for the next 8 hours. Keep Production Off and preserve all the safeguards you listed. Exact scope is the numbered option 1 immediately preceding this reply.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-28 — Agent Ask record-go-plan-renewal-browser-handoff-20261028

- **Did:** Record operator selection 1 at 2026-10-28T13:58:00Z in user turn 01a182cd-b0d3-7c32-9eec-af90bc4a025f. The renewed eight-hour window expires 2026-10-28T21:58:00Z (2:58 p.m. Pacific). Scope: carry forward two remaining current-PR review/CI repair batches without resetting original two or consumed overnight batch 1; pursue completion of the current Go Plan through governed remaining implementation, reviewed adoption/migrations/configured broker installation/necessary local service restarts, and actual protected browser confirmations for its declared live proofs. The previously selected policy remains Through the current Plan until the first gate. Permit one fresh Rowan chat and verified sole-custody handoff at the next verified stage boundary. One coordinator and one source writer, configured model defaults, every source/review/CI/approval/credential/production gate preserved; Production stays Off. No credential/provider probe, paid fallback, attempt reset, automation, synthetic browser headers or work outside the current Plan. Source, installed adoption and real proof remain separate; no completion from fixtures. Browser delegation is actual protected UI use after inspecting exact target, owner, provider and limits, never a gate bypass.
- **Result:** The immediately preceding numbered option 1 was Renew eight hours plus browser delegation, carry forward the two remaining repair batches, finish the current Plan governed work and reviewed adoption, authorize real browser confirmations, and permit one fresh Rowan chat at a verified stage boundary. The operator replied 1. Prior window ended 13:22:24Z and is not retroactively extended.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-28 — Agent Ask record-go-continue-source-handoff-checkpoint-20261028

- **Did:** Current operative source-stage/handoff checkpoint, superseding the stale source39cb67b and no-browser-delegation fields in docs/reports/handoffs/20261028T0522Z-rowan-go-continue-overnight.md. Product/reviewed head is d7adcfe8c3092886c66a9365b6d12a3ae382ff10, PR1851, base/main cursor308a4d17e10c5a2305c878ee323dda90a93ac983. R3 report https://github.com/pmark/arcadia/pull/1851#issuecomment-6471551462 resolves R2-F1 with no blocking source findings: independent20/20 focused tests; author46 guarded/27 authorization; all15 CI jobs passed on d7. Any later record-only head still needs current required checks and verified genuine settlement exception. R3 is round3; no fourth round for nonblocking narrative edits. Two original repairs and overnight batches1/2 remain consumed; batch3 remains, never reset. No source writer or helper/check handle is active. Current Rowan01a180d7-3f9b-7581-be2d-93d5f8f8b7eb retains sole custody until supported fresh chat prompt delivery/acknowledgment is verified; exactly one fresh Rowan is authorized at the verified source-merge boundary. Preserve the attached clean remote-backed candidate; no reuse/attachment bypass by successor. Configured model defaults remain.
Authority: user turn01a182cd-b0d3-7c32-9eec-af90bc4a025f selected1 at13:58Z, valid until2026-10-28T21:58:00Z, recorded by asksettle_58aed82897b941fdbd. It includes current Plan governed work, reviewed adoption/migrations/configured broker install/necessary local restart and actual protected browser confirmations after exact target/owner/provider/limits inspection. Production stays Off; no credential/provider probes, paid fallback, resets, automation, synthetic headers, gate bypass or outside-Plan work. Policy selection1 at13:33:03Z is Through the current Plan until the first gate; exact Decision0145 recording/merge was authorized, but its answer remains open pending supported writer/publication. Obsolete r2 agentask_1b49d1d91f4662bfac was rejected by asksettle_ba9b0f6b4c4a4b7d96 without Project/queue changes.
Current Action continue-from-go-in-the-workspace stays OPEN/clarified/agent with all four criteria intact. Source is reviewed, not yet merged when this Log is written; no installed adoption or real delivery occurred, no complete Ask. Issue1850 stays open. Separate read-only process pre-mortem conditionally agrees: pin landed revision/product-tree equivalence, clean primary/custody, schema delta and installer hashes; safely revalidate Off before shared-host effects; separately observe installed/loaded revisions and receipts, preserve partial failures without unapproved recovery/downgrade. Before pressing inspect selected immutable packet/exit contract for acceptance circularity; if it requires completion of this Action before producing its required real receipts/PR, retain exact refusal and submit an Ask, never fabricate completion. Then one actual protected browser confirmation, reconcile stable request receipts without blind resend, and prove source/adoption/live independently. Only after current Action completion, supported Decision0145 answer and a fresh named assignment may final Action continue-through-approved-scope-from-the-workspace begin.
Pinned management route before adoption: Node /Users/pmark/.local/share/mise/installs/node/22.23.1/bin/node and /Users/pmark/.local/share/arcadia/go-broker/releases/fad7493e2d55b98a632cd2a6b55397d6623e1a5c/dist/src/cli.js; default live workspace martianrover. Do not use moving primary CLI for writable management: outer telemetry can initialize schema. Last safe Off read2026-10-28T13:46:26.946Z, Inactive/Idle revision83 epoch46 zero admissions; historical, revalidate. Source report docs/reports/go-workspace-continue-source-2026-10-28.md preserves failed receipts and stage packages. Reinstall/recovery descriptors live in primary artifacts/generated/operator-scripts; verify exact source/script effects, configured workspace and only necessary authorized restarts. Restart skill old default workspace is unsafe; no ad hoc kill/recovery. Phone workspace http://arcadia-1.alpine-rattlesnake.ts.net:3020/workspace/projects/arcadia; health never proves adoption. Fresh coordinator re-reads mandatory records/Notes/lessons/triggered procedures and both canonical checkpoint listings from308 before operations, using exact merged/head pins supplied by final PR closeout/host prompt. No automation or predecessor message.
- **Result:** Record factual source-stage and transfer preparation under the operator-authorized bounded current-Plan work and one fresh Rowan handoff. This creates no new authority, Action completion, custody transfer or queue change. Actual source merge and verified successor identity will be named by the final PR closeout and supported host prompt.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-28 — Agent Ask record-go-protected-preflight-approval-20261028

- **Did:** Record direct operator selection1 in coordinator chat01a180d7-3f9b-7581-be2d-93d5f8f8b7eb user turn01a182ff-7beb-7791-8424-a407c2a4be4e at2026-10-28T14:52:23Z. The exact preceding option allowed the existing protected launch sign-in, capacity and capability checks for the current Plan live proofs until2026-10-28T21:58:00Z (2:58pm Pacific). This is a narrow addition to the13:58 renewal/browser delegation, not a new window or counter reset. Credential changes, standalone probes, paid fallback, attempt resets, automation, safeguard bypass and Production START remain excluded. Production stays Off; configured runtime/model defaults stay. Actual protected browser confirmations and reviewed adoption remain authorized under renewal asksettle_58aed82897b941fdbd. Source, installed adoption and real delivery evidence remain separate; no Action/Plan completion is claimed. One fresh Rowan handoff at the verified source boundary is already authorized.
- **Result:** The operator replied1 to the explicit numbered permission question. Record that human approval through the supported writer in the next owned candidate; preview alone does not apply this Log or grant permission. Source PR1851 is merged0193492e406acbeaa6c054ca4d0540bddd735dba; current Action remains open.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-28 — Agent Ask record-explicit-go-probe-option1-20261028

- **Did:** Operator explicitly approved option1 in this coordinator chat on 2026-10-28: bounded delivery probe and return to current Plan, including rejection of R463 and governed sequencing; fix approval handoff and continue; Production Off and all interaction in Arcadia. Existing operational window remains2026-10-28T21:58Z; no new credentials, paid fallback, attempt reset, automation, gate bypass or outside-Plan work.
- **Result:** This direct human selection supersedes ambiguity in evidence-only dashboard Accept receipts asksettle_5883668a83ee419da3 and asksettle_174cbd6c7d1b4f5dbc. Proposal acceptance itself did not select scope. R463 had already been approved and completed read-only planning Run run_cfb83d27424a406e9c; approved receipt cannot be rewritten. Its still-open derivative R464 was rejected through Review under the approved withdrawal scope. Preserve both historical receipts; no planning retry. PR1855 records merged81a8e48d87b03f9b3d952753659139acc5767d78. Actual probe may run only through protected browser confirmation with gates intact.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-29 — Completed arcadia/repair-host-owned-source-completion-capabilities

- **Did:** Completed Action arcadia/repair-host-owned-source-completion-capabilities from accepted evidence (Candidate dec1ce8eac4c1d81a241fdcb47375bc9349c8972).
- **Result:** Every declared acceptance criterion was accepted as met: "Host-derived completion capability requirements are bound to the Session, immutable packet and probe nonce. The model cannot choose weaker requirements. Source-only host-owned completion truthfully records unavailable direct workspace writes without treating them as passed, while genuinely required direct-write denial still refuses."; "A restricted-environment regression carries permitted source edits and a validated local complete Ask (including preview_blocked) through real host validation and settlement while the model cannot write the live database. Missing local Ask transport or fresh host readiness, malformed/mismatched/spoofed evidence, and incompatible requirements all refuse before completion."; "Existing sandbox protections, packet/custody/validation/preservation gates, default models, consumed attempts and failed R465 outcome remain intact. START_HERE.md documents the changed source-only completion flow and its separate review, adoption and fresh-live gates; Production remains Off."; "Focused behavioral regressions, TypeScript, lint, build, preservation-self-check and isolated fast-rehearsal pass. Source completion evidence records exact revisions and results without claiming a future PR, installed adoption or R465 live success; independent current-head review and required CI plus separately receipted adoption remain prerequisites to any fresh guarded R465 delivery.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-host-completion-source-20261029-0148).

## 2026-10-30 — Agent Ask activate-go-test-journal-749-20261029

- **Did:** Activated bootstrap-managed-production-to-build-flight-deck at fix-tidy-torn-tail-byte-offset.
- **Result:** Operator-settled Plan transition. Previous Plan make-arcadia-go-orient-one-caller-truthfully-before-authorized-work remains draft with completion state preserved. Operator approved screening and selecting another small Action after excluding exhausted Issue 1419, and suggested a small bug batch. Select only Issue 749 for the first real Go proof; Issues 1536 and 1763 are subsequent candidates, not launched work. Preserve all existing work and claims, Production Off, prior attempt counters and approval gates. No merge, deployment, runtime adoption or automatic successor launch is authorized by this test.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-10-31 — Completed arcadia/cover-mail-ack-receipt-kind-collision

- **Did:** Completed Action arcadia/cover-mail-ack-receipt-kind-collision from accepted evidence (Candidate bea0ae23de42a902d37cfb92fe0d5eb36449029b).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/native-mail.test.ts gains a test that acknowledges a message without disposing it, then calls reportMailResult and disposeMailMessage with the request id message.id plus ':acknowledgment', and asserts both throw an error whose message contains the substring 'already recorded as a different operation (acknowledgment)'."; "The same test asserts the message status is still acknowledged afterwards, and every other test in the file passes unchanged."; "The change touches only tests/native-mail.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Next ready Action in this inactive Plan: bound-guidance-test-teardown-retries.
- **Blockers:** None recorded by this settlement (Agent Ask complete-cover-mail-ack-receipt-kind-collision-2026-10-31-b).

## 2026-10-31 — Completed arcadia/open-naming-and-design-help-decisions

- **Did:** Completed Action arcadia/open-naming-and-design-help-decisions from accepted evidence (Candidate 33ab4921b067c601e07c8e40a9d369be4c9eae21).
- **Result:** Every declared acceptance criterion was accepted as met: "Decisions for persona automation, Iris, naming migration, Lead scope, design brief home and scope, design help depth, and the assurance wording are open, each as a lettered choice with consequences matching section 10 of the briefing."; "Each Decision document is on main before the operator is asked to answer it.".
- **Next:** Next ready Action in this inactive Plan: standardize-agent-naming-vocabulary.
- **Blockers:** None recorded by this settlement (Agent Ask complete-open-naming-and-design-help-decisions-v2-2026-10-31).

## 2026-11-01 — Agent Ask activate-unattended-claude-plan-start-20261101

- **Did:** Activated arcadia-runs-production-unattended-on-its-own-repository-on-the-claude-provider at bound-guidance-test-teardown-retries.
- **Result:** Operator-settled Plan transition. Previous Plan bootstrap-managed-production-to-build-flight-deck remains draft with completion state preserved. Decision 0157: the first per-run START card activates this Plan through its pinned planActivation block. The current Plan bootstrap-managed-production-to-build-flight-deck returns to draft with every Action state preserved. No Action content changes.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-02 — Completed arcadia/bound-guidance-test-teardown-retries

- **Did:** Completed Action arcadia/bound-guidance-test-teardown-retries from accepted evidence (Candidate 33d8b3a9c5b6a46a884bf3d4ed6b091fcc512a00).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/agent-guidance.test.ts defines removeScratchRoots(roots: string[], remove = rmSync), which calls remove(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) (or larger maxRetries and retryDelay values) for each root and then empties the array; the afterEach body is exactly one call to removeScratchRoots(roots) and contains no rmSync literal."; "A new test calls removeScratchRoots with a vi.fn() as remove and two paths and asserts each call's options object has recursive true, force true, maxRetries of at least 3 and retryDelay of at least 50; it also asserts the default is the real rmSync by removing a real mkdtemp directory with no remove argument."; "Every existing assertion in that file remains unchanged and no test in it is marked skip or todo."; "The change touches only tests/agent-guidance.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-bound-guidance-test-teardown-retries-ab83c27800b7).

## 2026-11-02 — Completed arcadia/assert-tmux-temp-launcher-removed

- **Did:** Completed Action arcadia/assert-tmux-temp-launcher-removed from accepted evidence (Candidate 3b4dceb01286e20eac6195637805c451a1989615).
- **Result:** Every declared acceptance criterion was accepted as met: "In tests/system-tmux-long-command.test.ts, the test named 'delivers the brief byte-identical with no launcherDirectory (temporary directory removed)' points TMPDIR at a directory the test owns for the launch, and after the provider has written its argv asserts that no entry starting with arcadia-launch- remains in that directory."; "TMPDIR is set before systemTmux.launch is called and restored in a finally block (deleted if it was originally unset); the PR body reports that temporarily removing the launcher's rm -rf cleanup in writeSessionLauncher makes this test fail, and that it passes again once reverted, while the final diff touches only the test file."; "The same test still asserts argv equals ['--print', LONG_BRIEF], and every other test in the file passes unchanged."; "The change touches only tests/system-tmux-long-command.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-assert-tmux-temp-launcher-removed-86741794d510).

## 2026-11-02 — Completed arcadia/pin-worker-merge-allowlist-carve-outs

- **Did:** Completed Action arcadia/pin-worker-merge-allowlist-carve-outs from accepted evidence (Candidate 3f139ed6471a211a875bb739f2d08bb8ab605248).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/worker-merge.test.ts gains, in the describe block titled 'the worker-merge allowlist and the agent-guidance index', a table-driven test asserting isWorkerMergeSafePath returns false for each of: tests/helpers/x.ts, tests/fast-rehearsal/helpers/x.ts, tests/setup.ts, tests/e2e/global-setup.ts, tests/e2e/fixtures/x.json, tests/fixtures/x.txt, docs/decisions/0001-x.md, docs/agent-guidance/x.md, docs/plans/x.md, docs/scout/x.md, docs/agents-context.md, docs/managed-production-readiness.md, AGENTS.md, src/cli.ts, docs/guide.txt and tests/.hidden/x.test.ts."; "The same test asserts isWorkerMergeSafePath returns true for tests/worker-merge.test.ts, docs/guide.md and notes.md."; "Every other test in that file passes unchanged, and no test in it is marked skip or todo."; "The change touches only tests/worker-merge.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-worker-merge-allowlist-carve-outs-d173bcd61b63).

## 2026-11-02 — Completed arcadia/pin-blast-radius-safety-patterns

- **Did:** Completed Action arcadia/pin-blast-radius-safety-patterns from accepted evidence (Candidate dc2f128c1d4cd0a29f94dbf344381a6d0f31bcd1).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pr-blast-radius.test.ts gains, inside the existing describe block titled 'computeBlastRadius', a table-driven test importing BLAST_RADIUS_SAFETY_PATTERNS from src/stewardship/prBlastRadius.ts and asserting at least one pattern matches each of: src/production/x.ts, src/ask/x.ts, src/sessions/x.ts, src/dispatch/x.ts, src/db/x.ts, src/git/x.ts, .github/x.yml, package.json, pnpm-lock.yaml and pnpm-workspace.yaml."; "The same test asserts no pattern matches any of: src/commands/x.ts, tests/x.ts, docs/x.md, apps/dashboard/package.json and src/production."; "Every other test in that file passes unchanged, and no test in it is marked skip or todo."; "The change touches only tests/pr-blast-radius.test.ts; the focused vitest run of that file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-blast-radius-safety-patterns-ffed77df7f39).

## 2026-11-02 — Completed arcadia/recovery-signal-replay-gate

- **Did:** Completed Action arcadia/recovery-signal-replay-gate from accepted evidence (Candidate 7f784e00572cfc51764ef237f7c75ce40a13fb1f).
- **Result:** Every declared acceptance criterion was accepted as met: "src/production/recoverySignals.ts exports a pure function that takes ledger rows (Session exits with launch and candidate revisions, review repair rows with their failed checks, and operator-held marks) and returns ordered signals, using no database, Git, clock or network access."; "tests/recovery-replay.test.ts loads tests/fixtures/recovery-replay/ledger-rows.json, copied from real rows of 2026-11-02, and asserts a no-progress signal at the 04:44:50Z receipt for pin-worker-merge-allowlist-carve-outs and a QA plan signal at 07:11:19Z for pin-blast-radius-safety-patterns, classed as mixed there and as sole failure at 07:26."; "The same test asserts no signal for bound-guidance-test-teardown-retries (one failed review, one repair, merged) and no signal for the gated wait on cover-retired-descriptor-byte-change."; "The same test proves sensitivity with altered rows: a changed candidate revision yields no no-progress signal, an operator-held mark yields no signal, and an added failed check turns a sole failure into mixed."; "The change touches only those three paths; the focused vitest run of that test file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-recovery-signal-replay-gate-20261102-r2).

## 2026-11-02 — Completed arcadia/session-proposal-stays-out-of-candidate

- **Did:** Completed Action arcadia/session-proposal-stays-out-of-candidate from accepted evidence (Candidate 9a5c895dc4791572b4534f2fa8884e9afa3a8d30).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/session-proposal-outside-candidate.test.ts drives src/commands/agentAsk.ts with a proposal-intent draft in a disposable Git worktree and asserts the file is outside the set preservation would commit, the worktree counts as clean, and a preserved candidate's revision and changed-file list do not change."; "The same test asserts the host, at Session exit, records the proposal's text with its Session and Action, so it remains readable after the worktree is retired, and that nothing is settled or approved by that record."; "The same test asserts that a Session exit whose only output is that proposal leaves the candidate revision unchanged, so the unchanged-resume accounting counts the attempt and does not reset the repair budget."; "The same test asserts complete and split drafts keep their existing canonical location and settlement behavior."; "tests/agent-ask-draft.test.ts and tests/stray-ask-files.test.ts pass; pnpm lint and tsc pass."; "The change touches no file under src/production/.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-session-proposal-stays-out-of-candidate-20261102).

## 2026-11-02 — Completed arcadia/headless-session-resolves-arcadia-cli

- **Did:** Completed Action arcadia/headless-session-resolves-arcadia-cli from accepted evidence (Candidate 2b16947a0b0af7fc0ccec078b113e9efc659100f).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/session-launcher-arcadia-path.test.ts renders a Session launcher with an injected host-resolved CLI directory and asserts that directory is on the launcher's PATH after the pinned Node directory, so the Node choice does not change."; "The same test asserts that directory comes only from the host, never from a file in the Session's worktree, and that the launcher is unchanged when the host resolves no CLI."; "The focused vitest run of that test file, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-headless-session-resolves-arcadia-cli-20261102).

## 2026-11-03 — Completed arcadia/worker-reconciles-own-pointer-commits

- **Did:** Completed Action arcadia/worker-reconciles-own-pointer-commits from accepted evidence (Candidate 5bb662edaf29b2e912691319237cd74a578b6c54).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/worker-pointer-reconcile.test.ts uses disposable local Git repositories to show that when local main is ahead of its remote only by pointer commits (subject matching chore(arcadia): point at and a diff limited to PROJECT.md and the active Plan document) and the remote has advanced, sync integrates the remote without rewriting or discarding those commits, and the merged head is contained in local main."; "The same test shows sync still refuses, leaving the checkout untouched, for: a local-only commit of any other shape, a dirty checkout, a checkout on another branch, and any conflict other than the pointer-only conflict below."; "The same test shows that a conflict confined to PROJECT.md and the active Plan document, where the local-only commits changed only current_action lines in those files, resolves per file: when the remote moved the pointer, to the remote value; when it did not, to the local value with the remote other lines. Sync refuses instead if the merged pointer pair disagrees, names no Action of the active Plan, or names a done Action."; "The same test shows that both the worker-merge sync and the per-tick base sync use this behavior, and that nothing is pushed."; "tests/worker-merge.test.ts passes, including its existing base_not_synced refusal; pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-worker-reconciles-own-pointer-commits-20261102).

## 2026-11-03 — Completed arcadia/qa-plan-sole-failure-spends-no-repair

- **Did:** Completed Action arcadia/qa-plan-sole-failure-spends-no-repair from accepted evidence (Candidate 105ac9102656d1505debc08f8f2b2bbca3b10b2c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/qa-plan-sole-failure.test.ts asserts that a QA verdict failing only the operator-qa-plan check launches no repair Session, records no repair round, lets the independent verdict gate treat QA as not blocking on that head, and records that one operator check step went unverified."; "The same test asserts a verdict still blocks and follows the existing repair path when any other check fails or is not-checked, when a finding concerns anything else, when the plan was refused as unavailable, and when the role is code review; it uses the mixed and sole-failure shapes from the recovery-signal classifier."; "The same test asserts one Issue is requested per Action and head through an injected runner, a replay requests no second Issue, and a failure to file is logged without changing the verdict outcome."; "tests/operator-qa-plan.test.ts asserts that when a criterion names an unchanged existing non-code path and the candidate changes a test file, the step inspects the changed test file and not the named path, that a criterion naming a changed file keeps inspecting that file, and that a criterion naming a source or test file is never redirected, with any substitution stated in the step."; "src/sessions/operatorQaPlan.ts, src/production/reviewRepair.ts and src/production/independentReview.ts carry the change; the focused vitest runs of those two test files, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-qa-plan-sole-failure-spends-no-repair-20261103).

## 2026-11-03 — Completed arcadia/red-alerts-for-repair-stops-and-no-progress

- **Did:** Completed Action arcadia/red-alerts-for-repair-stops-and-no-progress from accepted evidence (Candidate 05cc26db346f3da050153451374697fbadbf7c26).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/review-repair-red-alerts.test.ts asserts that a review_repair_rounds_exhausted escalation and a review_repair_gated escalation each raise one open red alert of their own trigger in src/production/redAlerts.ts, raised by the tick from production_operator_escalations rows with no change to src/production/reviewRepair.ts, queue one notification through the existing alert notification path, and do not notify again on later ticks."; "The same test asserts each alert clears when its escalation clears, and that a raising failure is logged without changing the tick's outcome."; "tests/no-progress-red-alert.test.ts asserts that a resumed Session exiting incomplete with its candidate unchanged raises one notify-only red alert of a new no-progress trigger, reusing the existing unchanged-resume detection at the exit receipt with no second detector, and queues one notification."; "The same test asserts no alert for a resumed Session that changed its candidate, a fresh first Session, and an Action in an operator-held state; and that repair attempts, the next launch decision and the Action's status are identical with and without the alert."; "A parity test feeds the same exit rows to the recovery-signal classifier and to the tick detection, on the fixture rows of tests/recovery-replay.test.ts plus a dirty-worktree case, and asserts they agree on no-progress; tests/review-repair-red-alerts.test.ts asserts each repair trigger follows the repair row outcome on those fixture rows, and that a QA verdict the classifier reads as sole failure raises no stop alert unless its outcome is escalated."; "tests/fast-rehearsal/review-repair-red-alerts.test.ts shows a repair loop running out of rounds raises the alert and repeated unchanged resumes raise the notice while the existing retry budget alone stops retries, and a healthy chain raises none; its focused vitest run passes."; "tests/blocker-remedies.test.ts passes with a remedy registered in src/production/blockerRemedies.ts for each new trigger; the focused vitest runs, pnpm lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-red-alerts-for-repair-stops-and-no-progress-20261103).

## 2026-11-04 — Completed arcadia/cover-retired-descriptor-byte-change

- **Did:** Completed Action arcadia/cover-retired-descriptor-byte-change from accepted evidence (Candidate ac6d957324ab15f33504ea53022161fe94dd6c90).
- **Result:** Every declared acceptance criterion was accepted as met: "apps/dashboard/app/api/operator-script/retired-entries.test.ts gains a test in which the retirement pins the sha256 of the original descriptor and the original script, only the written descriptor bytes differ (for example a trailing newline) while the script bytes equal the pinned bytes, the changed descriptor stays invalid, and GET returns no scripts with console.error called exactly once."; "Every other test in that file passes unchanged."; "The change touches only apps/dashboard/app/api/operator-script/retired-entries.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-cover-retired-reland-20261103).

## 2026-11-05 — Completed arcadia/pin-recovery-unparseable-time-order

- **Did:** Completed Action arcadia/pin-recovery-unparseable-time-order from accepted evidence (Candidate 8ad530d924970e43daeb166d076c9a27ab839d42).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/recovery-replay.test.ts gains a test in which classifyRecoverySignals receives two failing operator-qa-plan repair rows, the first with an unparseable at value and the second with a parseable one, and returns the signal of the parseable row first."; "A second new test gives two such repair rows that both have unparseable at values and asserts that their signals keep input order."; "Every other test in that file passes unchanged."; "The change touches only tests/recovery-replay.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-recovery-unparseable-time-order-b711b0e13aa2).

## 2026-11-05 — Completed arcadia/pin-work-monitor-malformed-record

- **Did:** Completed Action arcadia/pin-work-monitor-malformed-record from accepted evidence (Candidate 8c972f82f9d7ce538cb15349a0942c76f971fc32).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/work-monitor-failures.test.ts gains a test in which the stdout of the batched branch listing is altered so one record keeps only its branch name and object id and loses every other field, the test asserts that the alteration was applied at least once, and the scan result equals the scan of the same repository without the alteration."; "The alteration applies only to the batched branch listing and is cleared after each test, and every other test in that file passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only tests/work-monitor-failures.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-work-monitor-malformed-record-4c9917b223cc).

## 2026-11-05 — Completed arcadia/pin-reconcile-refuses-activation-commit

- **Did:** Completed Action arcadia/pin-reconcile-refuses-activation-commit from accepted evidence (Candidate 2ab10dc36b3d127f8e4ce5c499508277786f78f3).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/worker-pointer-reconcile.test.ts gains a test in which the local base has an unpushed commit whose subject starts with chore(arcadia): activate and which changes PROJECT.md, the remote has advanced, and syncBaseWithOwnPointerCommits returns outcome refused with a reason saying the local-only commits are not pointer commits."; "The same test asserts that the refusal leaves the local HEAD, the checked-out branch, the git status and the remote's main unchanged."; "Every other test in that file passes unchanged."; "The change touches only tests/worker-pointer-reconcile.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-reconcile-refuses-activation-commit-cb47d0d0f3ae).

## 2026-11-05 — Completed arcadia/pin-qa-plan-status-must-be-fail

- **Did:** Completed Action arcadia/pin-qa-plan-status-must-be-fail from accepted evidence (Candidate f52b4144cf970e7fc70fd1e5f9cb565ccc1e7d85).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/recovery-replay.test.ts gains a test in which classifyRecoverySignals receives a qa review repair row whose only failed check is operator-qa-plan with status not-checked, and one with status inherited, and one with status not-applicable, and returns no signal for each."; "The same test gives each of those three statuses on operator-qa-plan beside a second check, tests-and-evidence with status fail, and asserts no signal is returned for each."; "Every other test in that file passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only tests/recovery-replay.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-qa-plan-status-must-be-fail-75fe27966b22).

## 2026-11-06 — Completed arcadia/first-unattended-run

- **Did:** Completed Action arcadia/first-unattended-run from accepted evidence (Candidate 5434d469134a649b70049a49c0b6acb251a2a0d9).
- **Result:** Every declared acceptance criterion was accepted as met: "A production preview for at least three ready Actions on claude-code is published and its activation presented as one card; agents do not activate."; "The run's ledger rows show every Action reaching a merged PR, with each operator touch listed and none other than activation and authority-adjacent merges."; "docs/managed-production-readiness.md is re-derived from the run, stating the new verdict and every failure observed.".
- **Next:** Plan complete; activated Plan idea-to-managed-build from the explicit queue at arcadia/launch-tmux-backed-session.
- **Blockers:** None recorded by this settlement (Agent Ask complete-first-unattended-run-20261105).

## 2026-11-06 — Agent Ask activate-keep-unattended-overnight-20261106

- **Did:** Activated keep-unattended-serial-production-running-overnight-on-three-test-only-actions at pin-guidance-project-budget-exceeded.
- **Result:** Operator-settled Plan transition. Previous Plan idea-to-managed-build remains draft with completion state preserved. Decision 0157. The operator answered A1 (quoted on pmark/arcadia#1929 as "D1 A1 B1"), approving a START card for this draft Plan, to be pressed by the operator. The card embeds this accepted activation as its planActivation block. Activation sets the Plan active with current_action pin-guidance-project-budget-exceeded, and the previous active Plan returns to draft with its unfinished work preserved. No Action content changes.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-06 — Completed arcadia/pin-guidance-project-budget-exceeded

- **Did:** Completed Action arcadia/pin-guidance-project-budget-exceeded from accepted evidence (Candidate af4123294a4304390fc0f68f94bc844f0d4ab381).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/agent-guidance.test.ts gains a test that adopts a repository, adds a nested AGENTS.md of about 20 KiB, audits with that nested directory as cwd and empty global guidance, and asserts problems contain Project instructions exceed."; "The same test asserts the problems do not contain Combined guidance exceeds or Root instructions exceed, and that auditing from the repository root reports none of the three."; "Every other test in that file passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only tests/agent-guidance.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-guidance-project-budget-exceeded-abe8889e6cf2).

## 2026-11-06 — Completed arcadia/pin-guidance-blank-override-falls-through

- **Did:** Completed Action arcadia/pin-guidance-blank-override-falls-through from accepted evidence (Candidate 5999caadb44ab925bdd73fedd42608fb62d64848).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/agent-guidance.test.ts gains a test that adopts a repository, writes an AGENTS.override.md containing only whitespace, and asserts the audit's last source path is AGENTS.md, not AGENTS.override.md."; "The same test asserts the audit reports no problems."; "Every other test in that file passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only tests/agent-guidance.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-guidance-blank-override-falls-through-0c907db48e4d).

## 2026-11-06 — Completed arcadia/pin-safety-lines-order-and-limit

- **Did:** Completed Action arcadia/pin-safety-lines-order-and-limit from accepted evidence (Candidate b2ee60dd6c45b11732f5a1efba900a29055feb72).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/work-monitor.test.ts gains a test in which formatWorkingCopySafetyLines receives a snapshot of hand-built working copies in the unsaved, local_only, pushed, in_pr and landed states across two Projects, and returns unsaved lines before local_only before pushed, with ties ordered by Project name."; "The same test asserts that landed copies and in_pr copies whose delivery is not blocked produce no line, that a repository error line comes first, and that a limit of 2 returns exactly two lines."; "Every other test in that file passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only tests/work-monitor.test.ts. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; activated Plan portfolio-docs-protocol from the explicit queue at arcadia/narrative-summarization.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pin-safety-lines-main-20261106).

## 2026-11-07 — Agent Ask activate-record-run-test-pins-20261107

- **Did:** Activated record-run-unattended-test-pins-20261107 at pin-red-alert-token-estimate.
- **Result:** Operator-settled Plan transition. Previous Plan portfolio-docs-protocol remains draft with completion state preserved. Operator direction 2026-11-07: set a record for unattended sessions on test-only Actions the worker may merge (tests/** only), with one Decision 0173 day-grant press. The day grant names one active Plan. No Action content changes; the previously active Plan returns to draft with Action state preserved.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-07 — Completed arcadia/pin-red-alert-token-estimate

- **Did:** Completed Action arcadia/pin-red-alert-token-estimate from accepted evidence (Candidate a4d98d4b6522fa357d2b97809af4cb8c6c6e1321).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-red-alert-token-estimate.test.ts is a new test file that imports estimateTokens from ../src/production/redAlertDiagnosis.js and asserts estimateTokens returns 0 for "", 1 for "abc", 1 for "abcd", 2 for "abcde" and 100 for a 400-character string."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-red-alert-token-estimate.test.ts, a new test file that imports only vitest and src/production/redAlertDiagnosis.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-red-alert-token-estimate-060ca9f91b51).

## 2026-11-07 — Completed arcadia/pin-defect-summary-normalization

- **Did:** Completed Action arcadia/pin-defect-summary-normalization from accepted evidence (Candidate 6c4adf839ac45aeb7e30d7db54a1edc2ad4826e5).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-defect-summary-normalization.test.ts is a new test file that imports normalizeDefectSummary from ../src/defect/signal.js and asserts normalizeDefectSummary("  Login\tFAILS\n on  Retry ") returns "login fails on retry", that "login fails on retry" is returned unchanged, and that "   " returns ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-defect-summary-normalization.test.ts, a new test file that imports only vitest and src/defect/signal.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-defect-summary-normalization-8613d0b38151).

## 2026-11-07 — Completed arcadia/pin-scheduling-sequence-equality

- **Did:** Completed Action arcadia/pin-scheduling-sequence-equality from accepted evidence (Candidate 9581c85b15d6cadd8e560e75892535ec52f84e3e).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-scheduling-sequence-equality.test.ts is a new test file that imports sameSequence, isQueuedClass and SCHEDULING_CLASSES from ../src/scheduling/order.js and asserts sameSequence returns true for ["a","b"] against ["a","b"] and for [] against [], and false for ["a","b"] against ["b","a"] and for ["a"] against ["a","b"]."; "The same test file asserts that filtering SCHEDULING_CLASSES by not isQueuedClass gives exactly ["follow_up"], and that isQueuedClass is true for interrupt, blocker, corrective and planned."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-scheduling-sequence-equality.test.ts, a new test file that imports only vitest and src/scheduling/order.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-scheduling-sequence-equality-0f7d957d9e81).

## 2026-11-07 — Completed arcadia/pin-action-doc-ref-parse

- **Did:** Completed Action arcadia/pin-action-doc-ref-parse from accepted evidence (Candidate ae1b5d584b71bbf5f0df9e460e4b18c4215d7d52).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-action-doc-ref-parse.test.ts is a new test file that imports parseActionDocRef from ../src/docs/types.js and asserts parseActionDocRef("plan/my-plan#do-thing") equals { planSlug: "my-plan", actionId: "do-thing" } and parseActionDocRef("plan/a#b#c") equals { planSlug: "a", actionId: "b#c" }."; "The same test file asserts parseActionDocRef returns null for "plan/my-plan" and for "decision/x#y"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-action-doc-ref-parse.test.ts, a new test file that imports only vitest and src/docs/types.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-action-doc-ref-parse-d3b3eed3a8c4).

## 2026-11-07 — Completed arcadia/pin-journey-action-key-split

- **Did:** Completed Action arcadia/pin-journey-action-key-split from accepted evidence (Candidate 689d3819a2b4cb5b5735c06b5ce58b69785f6b1f).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-journey-action-key-split.test.ts is a new test file that imports splitActionKey from ../src/journey/derive.js and asserts splitActionKey("arcadia/pin-x") equals ["arcadia", "pin-x"]."; "The same test file asserts splitActionKey throws an error containing Expected <project>/<action> for each of "arcadia", "a/b/c", "a /b" and ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-journey-action-key-split.test.ts, a new test file that imports only vitest and src/journey/derive.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-journey-action-key-split-d91ad7a92d97).

## 2026-11-07 — Completed arcadia/pin-surface-date-validation

- **Did:** Completed Action arcadia/pin-surface-date-validation from accepted evidence (Candidate bfec277d90329f50a514bcfcb1f55501f9d4136e).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-surface-date-validation.test.ts is a new test file that imports isValidSurfaceDate from ../src/backBurner/surfacing.js and asserts isValidSurfaceDate returns true for "2026-11-07" and "2028-02-29"."; "The same test file asserts it returns false for each of "2026-02-29", "2026-04-31", "2026-13-01", "2026-1-01" and "2026-11-07T00:00:00Z"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-surface-date-validation.test.ts, a new test file that imports only vitest and src/backBurner/surfacing.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-surface-date-validation-e99c083a844b).

## 2026-11-07 — Completed arcadia/pin-governed-record-path

- **Did:** Completed Action arcadia/pin-governed-record-path from accepted evidence (Candidate c8832dbcd52f6711b63f8acc427a98380d74990f).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-governed-record-path.test.ts is a new test file that imports isGovernedRecordPath from ../src/sessions/scopeCriteria.js and asserts isGovernedRecordPath is true for each of PROJECT.md, MISSION_LOG.md, docs/plans/x.md, docs/decisions/0001-x.md and .arcadia/asks/x.yaml."; "The same test file asserts it is false for each of project.md, docs/plansx.md, src/x.ts, tests/x.test.ts and ./PROJECT.md."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-governed-record-path.test.ts, a new test file that imports only vitest and src/sessions/scopeCriteria.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-governed-record-path-8cd950f5e743).

## 2026-11-07 — Completed arcadia/pin-ask-intent-work-kind

- **Did:** Completed Action arcadia/pin-ask-intent-work-kind from accepted evidence (Candidate 945bd4ce63cb8339ef09d3c783ab564dda1d5ea4).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-ask-intent-work-kind.test.ts is a new test file that imports workKindForAskIntent from ../src/timeline/classify.js and asserts workKindForAskIntent returns plan-design for each of plan, split, action, milestone and project_update, and observe for log."; "The same test file asserts it returns govern for each of complete, decision, proposal, auto, unknown, null and undefined."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-ask-intent-work-kind.test.ts, a new test file that imports only vitest and src/timeline/classify.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-ask-intent-work-kind-5270d047dc81).

## 2026-11-07 — Completed arcadia/pin-timeline-summary-and-order

- **Did:** Completed Action arcadia/pin-timeline-summary-and-order from accepted evidence (Candidate 3f2d16d0ebe75dd10fb61bb93e633653baa3fcd7).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-timeline-summary-and-order.test.ts is a new test file that imports boundSummary and compareText from ../src/timeline/schema.js and asserts compareText("B", "a") is -1, compareText("a", "a") is 0 and compareText("b", "a") is 1."; "The same test file asserts boundSummary("  a\n\n b  ") is "a b", a 240-character string is returned unchanged, and a 241-character string of y returns 240 characters: 239 y followed by an ellipsis character."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-summary-and-order.test.ts, a new test file that imports only vitest and src/timeline/schema.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-timeline-summary-and-order-6e66afa87560).

## 2026-11-07 — Completed arcadia/pin-answer-menu-letters

- **Did:** Completed Action arcadia/pin-answer-menu-letters from accepted evidence (Candidate 2531afd7d23774af253b0821d7500bf34cfb301c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-answer-menu-letters.test.ts is a new test file that imports letterFor, optionForLetter, decisionSlugOfDocRef and the ReviewAnswerMenu type from ../src/decisions/answerMenu.js and asserts letterFor(0) is "A" and letterFor(2) is "C", and that for a hand-built menu with options A (Approve) and B (Reject), optionForLetter(menu, " b ") returns the Reject option and optionForLetter(menu, "C") returns null."; "The same test file asserts decisionSlugOfDocRef returns "0184-foo" for "decision/0184-foo", "x" for " decision/x ", and null for "plan/x", null and "decision/   "."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-answer-menu-letters.test.ts, a new test file that imports only vitest and src/decisions/answerMenu.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-answer-menu-letters-3592e2c54062).

## 2026-11-07 — Completed arcadia/pin-lesson-scope-normalization

- **Did:** Completed Action arcadia/pin-lesson-scope-normalization from accepted evidence (Candidate 19b03f831a6c525a8efe8803ee1b7d274cdd2df6).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-lesson-scope-normalization.test.ts is a new test file that imports normalizeLessonScope from ../src/learning/lessons.js and asserts normalizeLessonScope returns "arcadia" for " arcadia ", "project:x" for " project:x " and "project:arcadia" for "project:arcadia"."; "The same test file asserts normalizeLessonScope(undefined) throws an error containing A lesson scope is required, and each of "project:../x", "project:a..b", "Arcadia" and "project:" throws an error containing Lesson scope must be."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-lesson-scope-normalization.test.ts, a new test file that imports only vitest and src/learning/lessons.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-lesson-scope-normalization-d0a777382cb1).

## 2026-11-07 — Completed arcadia/pin-agent-watch-ref-parsing

- **Did:** Completed Action arcadia/pin-agent-watch-ref-parsing from accepted evidence (Candidate 6cfa75398e1a02b31ab2a12372e5660b5c47304c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-agent-watch-ref-parsing.test.ts is a new test file that imports parseAgentRef, parseActionRef and normalizeBranch from ../src/agentWatch/contract.js and asserts parseAgentRef("claude/heavy") equals { agent: "claude", tier: "heavy" } and parseAgentRef returns null for each of "claude/huge", "gpt/light", "Claude/heavy" and "claude"."; "The same test file asserts parseActionRef("arcadia/pin-x") equals { project: "arcadia", actionId: "pin-x" } and returns null for each of "Arcadia/x", "a/b/c" and "a"; and that normalizeBranch returns "main" for "refs/heads/main", "feature/x" for "feature/x", and null for " main", "", null and undefined."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-agent-watch-ref-parsing.test.ts, a new test file that imports only vitest and src/agentWatch/contract.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-agent-watch-ref-parsing-042a5f7d77b3).

## 2026-11-08 — Completed arcadia/pin-close-out-canonical-json

- **Did:** Completed Action arcadia/pin-close-out-canonical-json from accepted evidence (Candidate bc0b385480c553ee0cdf4f757cabbd881ade7fda).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-close-out-canonical-json.test.ts is a new test file that imports canonicalJson from ../src/plans/closeOut.js and asserts canonicalJson({ b: 1, a: [{ d: undefined, c: null }] }) is '{"a":[{"c":null}],"b":1}', canonicalJson([3, 1, 2]) is "[3,1,2]" and canonicalJson({ B: 1, a: 2 }) is '{"B":1,"a":2}'."; "The same test file asserts canonicalJson({ y: 2, x: 1 }) equals canonicalJson({ x: 1, y: 2 })."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-close-out-canonical-json.test.ts, a new test file that imports only vitest and src/plans/closeOut.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-close-out-canonical-json-dcc13f31fe87).

## 2026-11-08 — Completed arcadia/pin-card-expiry-parse

- **Did:** Completed Action arcadia/pin-card-expiry-parse from accepted evidence (Candidate a0ccbff33ada525478fff9591ed24edf637f09f6).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-card-expiry-parse.test.ts is a new test file that imports parseCardExpiry from ../src/decisions/card.js and asserts parseCardExpiry returns Date.parse of the input for "2026-11-08T03:34:16.000Z" and for "2026-11-08T03:34:16+05:30"."; "The same test file asserts it returns null for each of "2026-02-30T00:00:00Z", "2026-11-08T24:00:00Z", "2026-11-08T03:34:16+25:00", "2026-11-08", 123, null, and "2026-11-08T03:34:16Z" followed by 21 spaces."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-card-expiry-parse.test.ts, a new test file that imports only vitest and src/decisions/card.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-card-expiry-parse-9cadd38ad51b).

## 2026-11-08 — Completed arcadia/pin-ci-text-neutralization

- **Did:** Completed Action arcadia/pin-ci-text-neutralization from accepted evidence (Candidate 90a414f8dba6dc400e1273188bcb05e91ec8a69c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-ci-text-neutralization.test.ts is a new test file that imports neutralizeCiText from ../src/production/reviewRepair.js and asserts neutralizeCiText("a\u0000b\tc\nd`e`@f\u007f\r") returns "a b\tc\nd'e'@\u200bf  " (written with those JavaScript escapes), so tab and newline survive, NUL, DEL and carriage return become spaces, backticks become apostrophes, and @ gains a zero-width space."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-ci-text-neutralization.test.ts, a new test file that imports only vitest and src/production/reviewRepair.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-ci-text-neutralization-549bfe86e10c).

## 2026-11-08 — Completed arcadia/pin-issue-ref-parsing

- **Did:** Completed Action arcadia/pin-issue-ref-parsing from accepted evidence (Candidate caed991e97b5103cca8ae22e417ea7c764271e30).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-issue-ref-parsing.test.ts is a new test file that imports parseIssueRef from ../src/intelligence/speech/narration.js and asserts parseIssueRef returns { repository: "pmark/arcadia", number: 2143 } for "https://github.com/pmark/arcadia/issues/2143#issuecomment-1", { repository: "pmark/arcadia", number: 2144 } for "pmark/arcadia#2144", and { repository: "pmark/arcadia", number: 42 } for " 42 " with repo " pmark/arcadia "."; "The same test file asserts parseIssueRef("  ") throws an error containing An issue reference is required., parseIssueRef("42") and parseIssueRef("42", "bad") each throw an error containing --repo, and parseIssueRef("foo") throws an error containing Issue reference must be."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-issue-ref-parsing.test.ts, a new test file that imports only vitest and src/intelligence/speech/narration.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-issue-ref-parsing-7d08941ca753).

## 2026-11-08 — Completed arcadia/pin-way-trigger-parsing

- **Did:** Completed Action arcadia/pin-way-trigger-parsing from accepted evidence (Candidate ddb90cecce0fac97e53ccff8f20e3c4c489585dc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-way-trigger-parsing.test.ts is a new test file that imports parseTriggers from ../src/way/lookup.js and asserts parseTriggers returns [] for null, for "not json" and for "{}"."; "The same test file asserts that for the input JSON.stringify({ entries: [{ path: "a.md", trigger: "alpha beta, , gamma" }, { path: 3, trigger: "x" }, { path: "b.md" }] }), the result's paths are exactly ["a.md"] and its first entry has exactly 2 trigger phrases."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-way-trigger-parsing.test.ts, a new test file that imports only vitest and src/way/lookup.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-way-trigger-parsing-170e6979f41b).

## 2026-11-08 — Completed arcadia/pin-narration-text-split

- **Did:** Completed Action arcadia/pin-narration-text-split from accepted evidence (Candidate 1743a37357bf8abab13113abed17a101631d8a2b).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-narration-text-split.test.ts is a new test file that imports splitNarrationText from ../src/intelligence/speech/narration.js and asserts splitNarrationText("") is [], splitNarrationText("One. Two. Three.", 9) is ["One. Two.", "Three."], splitNarrationText("A.\n\nB.") is ["A.", "B."] and splitNarrationText("abcdefghij", 4) is ["abcd", "efgh", "ij"]."; "The same test file asserts splitNarrationText("x", 0) and splitNarrationText("x", 1.5) each throw an error containing positive integer."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-narration-text-split.test.ts, a new test file that imports only vitest and src/intelligence/speech/narration.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-narration-text-split-fa59bc3e5a3d).

## 2026-11-08 — Completed arcadia/pin-markdown-speech-strip

- **Did:** Completed Action arcadia/pin-markdown-speech-strip from accepted evidence (Candidate cfedae692b3b409017790731aabbf1806bbf9bb7).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-markdown-speech-strip.test.ts is a new test file that imports stripMarkdownForSpeech from ../src/intelligence/text/markdown.js and asserts stripMarkdownForSpeech("# Title\n\n**Bold** and `code` see [docs](http://x) ![img](y)\n- item\n> quote\nsnake_case_name") returns "Title\n\nBold and code see docs\nitem\nquote\nsnake_case_name" (written with those JavaScript escapes)."; "The same test file asserts stripMarkdownForSpeech("```ts\nconst a = 1;\n```") returns "const a = 1;"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-markdown-speech-strip.test.ts, a new test file that imports only vitest and src/intelligence/text/markdown.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-markdown-speech-strip-905f1b5daa0f).

## 2026-11-08 — Completed arcadia/pin-agent-role-guard

- **Did:** Completed Action arcadia/pin-agent-role-guard from accepted evidence (Candidate ed616c8b216c9d27f660a9f68ec0d985e3239e55).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-agent-role-guard.test.ts is a new test file that imports isAgentRole from ../src/codingAgents/agentIdentity.js and asserts isAgentRole returns true for "builder" and "critic", and false for each of "Builder", "reviewer", "" and " builder"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-agent-role-guard.test.ts, a new test file that imports only vitest and src/codingAgents/agentIdentity.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pin-agent-role-guard-ed616c8b216c).

## 2026-11-08 — Agent Ask activate-record-run-test-pins-part-2-20261108

- **Did:** Activated record-run-unattended-test-pins-20261107-part-2 at pin-reasoning-effort-mapping.
- **Result:** Operator-settled Plan transition. Previous Plan record-run-unattended-test-pins-20261107 remains draft with completion state preserved. Operator direction 2026-11-08 in Rowan 2 chat: "Yes, part 2" to selecting part 2 as the successor Plan. The previous active Plan record-run-unattended-test-pins-20261107 is complete (20 of 20) and PROJECT.md has no current_action. Per the operator answer 2A, part 2 runs only after the Issue #2270 fix lands and a new Decision 0173 day-grant press; activation starts no process and production stays Inactive.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-08 — Completed arcadia/pin-reasoning-effort-mapping

- **Did:** Completed Action arcadia/pin-reasoning-effort-mapping from accepted evidence (Candidate dc967fdfffaf5a3d1695bad811fac3e3778e0df0).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-reasoning-effort-mapping.test.ts is a new test file that imports claudeReasoningEffort and codexReasoningEffort from ../src/codingAgents/reasoningEffort.js and asserts both return "low" for "e1_brief", "medium" for "e2_standard", "high" for "e3_deep" and "xhigh" for "e4_rigorous"."; "The same test file asserts both return an unknown key such as "custom" unchanged, and that claudeReasoningEffort("") returns ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-reasoning-effort-mapping.test.ts, a new test file that imports only vitest and src/codingAgents/reasoningEffort.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-reasoning-effort-mapping-f0e9121f2879).

## 2026-11-08 — Completed arcadia/pin-cli-wants-json

- **Did:** Completed Action arcadia/pin-cli-wants-json from accepted evidence (Candidate b159a3bfdbf5b6c316cf7b787f8ab712f25ede16).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-cli-wants-json.test.ts is a new test file that imports wantsJson from ../src/cli/response.js and asserts wantsJson returns true for ["--json"] and for ["status", "--json", "extra"]."; "The same test file asserts wantsJson returns false for [], ["--jsonx"], ["json"] and ["--json=true"]."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-cli-wants-json.test.ts, a new test file that imports only vitest and src/cli/response.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-cli-wants-json-c36363af9626).

## 2026-11-08 — Completed arcadia/pin-requirement-id-format

- **Did:** Completed Action arcadia/pin-requirement-id-format from accepted evidence (Candidate 5effab9b48b8c9a231e0fb3ec7c520e109eed08f).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-requirement-id-format.test.ts is a new test file that imports requirementIdFor from ../src/sessions/roleLineage.js and asserts requirementIdFor("arcadia", "my-plan", "do-thing") returns "arcadia/my-plan/do-thing"."; "The same test file asserts requirementIdFor("A", "B c", "D/E") returns "A/B c/D/E"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-requirement-id-format.test.ts, a new test file that imports only vitest and src/sessions/roleLineage.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-requirement-id-format-a2a6c2f5bcfc).

## 2026-11-08 — Completed arcadia/pin-doc-ref-builders

- **Did:** Completed Action arcadia/pin-doc-ref-builders from accepted evidence (Candidate 71d3e7877b518adaff2340f3ba3b250e1118c805).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-doc-ref-builders.test.ts is a new test file that imports planDocRef, proposalDocRef and planQuestionDocRef from ../src/docs/types.js and asserts planDocRef("my-plan") returns "plan/my-plan" and proposalDocRef("my-proposal") returns "proposal/my-proposal"."; "The same test file asserts planQuestionDocRef("my-plan", "q1") returns "plan/my-plan?question=q1"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-doc-ref-builders.test.ts, a new test file that imports only vitest and src/docs/types.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-doc-ref-builders-371c65af4a4b).

## 2026-11-08 — Completed arcadia/pin-checks-repair-request-id

- **Did:** Completed Action arcadia/pin-checks-repair-request-id from accepted evidence (Candidate 1996cbddc3678e0c91faeb0a1a94b583f631debb).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-checks-repair-request-id.test.ts is a new test file that imports requiredChecksRepairRequestId from ../src/sessions/reviewRepair.js and asserts requiredChecksRepairRequestId("session-1", "abc123") returns "worker-tick-checks-repair-session-1-abc123"."; "The same test file asserts requiredChecksRepairRequestId("s", "h2") and requiredChecksRepairRequestId("t", "h1") each differ from requiredChecksRepairRequestId("s", "h1")."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-checks-repair-request-id.test.ts, a new test file that imports only vitest and src/sessions/reviewRepair.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-checks-repair-request-id-7cbc78c0fa08).

## 2026-11-08 — Completed arcadia/pin-handoff-request-prefix

- **Did:** Completed Action arcadia/pin-handoff-request-prefix from accepted evidence (Candidate 146a795dbaed70d6189b205a413ab587600996a2).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-handoff-request-prefix.test.ts is a new test file that imports handoffRequestPrefix from ../src/clarify/handoff.js and asserts handoffRequestPrefix("Arcadia/Pin_X  Y") returns "handoff-arcadia-pin-x-y-"."; "The same test file asserts handoffRequestPrefix("pin-x") returns "handoff-pin-x-"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-handoff-request-prefix.test.ts, a new test file that imports only vitest and src/clarify/handoff.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-handoff-request-prefix-e1e85bfdd007).

## 2026-11-08 — Completed arcadia/pin-review-response-normalization

- **Did:** Completed Action arcadia/pin-review-response-normalization from accepted evidence (Candidate 20da6c00e3208ed300169c9f5200d50afcfe2655).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-review-response-normalization.test.ts is a new test file that imports normalizeReviewResponseValue from ../src/review/responseParser.js and asserts normalizeReviewResponseValue("  Needs   CHANGES\n now ") returns "needs changes now" and normalizeReviewResponseValue("approved") returns "approved"."; "The same test file asserts normalizeReviewResponseValue(" \t\n ") returns ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-review-response-normalization.test.ts, a new test file that imports only vitest and src/review/responseParser.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-review-response-normalization-4e9be3cb5f52).

## 2026-11-08 — Completed arcadia/pin-image-mime-extension

- **Did:** Completed Action arcadia/pin-image-mime-extension from accepted evidence (Candidate 7504c2b2fbd5f5f8e949d5bf5cec4770c8f305b7).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-image-mime-extension.test.ts is a new test file that imports mimeTypeToExtension from ../src/intelligence/artifacts/imageMeta.js and asserts mimeTypeToExtension returns "png" for "image/png", "jpg" for "image/jpeg", "gif" for "image/gif" and "webp" for "image/webp"."; "The same test file asserts mimeTypeToExtension returns "bin" for "image/svg+xml", for "IMAGE/PNG" and for ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-image-mime-extension.test.ts, a new test file that imports only vitest and src/intelligence/artifacts/imageMeta.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-image-mime-extension-05a68a019dd2).

## 2026-11-09 — Completed arcadia/pin-authoritative-control-path

- **Did:** Completed Action arcadia/pin-authoritative-control-path from accepted evidence (Candidate 84dc13fb71ba0444908a27661e7425bdc2c63b10).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-authoritative-control-path.test.ts is a new test file that imports isAuthoritativeControlPath from ../src/docs/discover.js and asserts isAuthoritativeControlPath returns true for "PROJECT.md", "docs/plans/my-plan.md", "docs/decisions/0001-x.md" and the backslash form "docs\\plans\\my-plan.md"."; "The same test file asserts isAuthoritativeControlPath returns false for "docs/notes.md", "docs/plan/x.md", "project.md" and "sub/PROJECT.md"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-authoritative-control-path.test.ts, a new test file that imports only vitest and src/docs/discover.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-authoritative-control-path-4030e5f79871).

## 2026-11-09 — Completed arcadia/pin-stable-proposal-id

- **Did:** Completed Action arcadia/pin-stable-proposal-id from accepted evidence (Candidate 423468c94d1d48157e3317833021ef88e15df0f5).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-stable-proposal-id.test.ts is a new test file that imports stableProposalId from ../src/ask/agentAsk.js and asserts stableProposalId("abcdefghijklmnopqrstuvwxyz") returns "agentask_abcdefghijklmnopqr"."; "The same test file asserts stableProposalId("abc") returns "agentask_abc" and stableProposalId("") returns "agentask_"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-stable-proposal-id.test.ts, a new test file that imports only vitest and src/ask/agentAsk.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-stable-proposal-id-ea61977f7589).

## 2026-11-09 — Completed arcadia/pin-north-star-step-reasons

- **Did:** Completed Action arcadia/pin-north-star-step-reasons from accepted evidence (Candidate 4dbe5d350dc5b845f0ae24314b4cf60a14d30598).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-north-star-step-reasons.test.ts is a new test file that imports STEP_REASON_MAX_LENGTH, completesGate, oneLineReason and remainderOf from ../src/northStar/stepReason.js and asserts completesGate("G1 ready") returns "Completes gate: G1 ready" and remainderOf("Build it") returns "Remainder of Build it"."; "The same test file asserts oneLineReason("  first\n  second\t\tthird  ") returns "first second third", that a string of exactly STEP_REASON_MAX_LENGTH "a" characters is returned unchanged, and that a string of STEP_REASON_MAX_LENGTH + 1 "a" characters returns a string of length STEP_REASON_MAX_LENGTH that ends with the ellipsis character \u2026."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-north-star-step-reasons.test.ts, a new test file that imports only vitest and src/northStar/stepReason.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-north-star-step-reasons-34b6eb15715b).

## 2026-11-09 — Completed arcadia/pin-milestone-and-log-doc-refs

- **Did:** Completed Action arcadia/pin-milestone-and-log-doc-refs from accepted evidence (Candidate a77158ea21dd848c81ee40ba4157e6e07941038e).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-milestone-and-log-doc-refs.test.ts is a new test file that imports planMilestoneDocRef and logEntryDocRef from ../src/docs/types.js and asserts planMilestoneDocRef("my-plan", "Ship It: v2!") returns "plan/my-plan?milestone=ship-it-v2" and planMilestoneDocRef("my-plan", "!!!") returns "plan/my-plan?milestone=milestone"."; "The same test file asserts logEntryDocRef("mission", "2026-07-25", "Hello, World") returns "log/mission#2026-07-25--hello-world" and that logEntryDocRef("mission", "2026-07-25", "First") differs from logEntryDocRef("mission", "2026-07-25", "Second")."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-milestone-and-log-doc-refs.test.ts, a new test file that imports only vitest and src/docs/types.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-milestone-and-log-doc-refs-d242b42d85bd).

## 2026-11-09 — Completed arcadia/pin-yaml-scalar-quoting

- **Did:** Completed Action arcadia/pin-yaml-scalar-quoting from accepted evidence (Candidate c79eab38e358d10bcd5514d0c8546e6b3ef209ca).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-yaml-scalar-quoting.test.ts is a new test file that imports yamlScalar from ../src/docs/frontmatter.js and asserts yamlScalar("  plain value  ") returns "plain value" and yamlScalar("a-b") returns "a-b"."; "The same test file asserts yamlScalar("Question: why?") returns the JSON-quoted text "Question: why?" including its double quotes, and yamlScalar("issue #12") returns the JSON-quoted text "issue #12" including its double quotes."; "The same test file asserts yamlScalar("- item"), yamlScalar("*bold") and yamlScalar("'quoted'") are each returned wrapped in double quotes."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-yaml-scalar-quoting.test.ts, a new test file that imports only vitest and src/docs/frontmatter.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-yaml-scalar-quoting-f5940c13f2a6).

## 2026-11-09 — Completed arcadia/pin-launch-agent-workspace-arg

- **Did:** Completed Action arcadia/pin-launch-agent-workspace-arg from accepted evidence (Candidate 3b0bdef7772286a3926de68e841bf99a1f61c42c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-launch-agent-workspace-arg.test.ts is a new test file that imports launchAgentWorkspace from ../src/runtime/launchAgents.js and asserts launchAgentWorkspace(["node", "arcadia", "worker", "--workspace", "/w/one"]) returns "/w/one"."; "The same test file asserts launchAgentWorkspace returns null for ["node", "arcadia"], for ["--workspace"], for ["--workspace", "--other", "/w"], for ["--workspace", ""] and for ["--workspace=/w/one"]."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-launch-agent-workspace-arg.test.ts, a new test file that imports only vitest and src/runtime/launchAgents.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-launch-agent-workspace-arg-6c2cec9d7de4).

## 2026-11-09 — Completed arcadia/pin-lesson-keywords

- **Did:** Completed Action arcadia/pin-lesson-keywords from accepted evidence (Candidate 8aaa409912979da9a4decf6a1886851f123c398b).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-lesson-keywords.test.ts is a new test file that imports lessonKeywords from ../src/learning/lessons.js and asserts lessonKeywords("Fix the CLI-Retry, a b of 42!") equals ["fix", "the", "cli", "retry"] and lessonKeywords("beta alpha beta ALPHA gamma") equals ["beta", "alpha", "gamma"]."; "The same test file asserts that for forty distinct words word0 through word39 joined by spaces, lessonKeywords returns 32 keywords starting with "word0" and ending with "word31", and that lessonKeywords("a b -- !") equals []."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-lesson-keywords.test.ts, a new test file that imports only vitest and src/learning/lessons.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-lesson-keywords-35cc76d88591).

## 2026-11-09 — Completed arcadia/pin-cloudflare-worker-name

- **Did:** Completed Action arcadia/pin-cloudflare-worker-name from accepted evidence (Candidate e148b3c1b3bb5a81d2f48baadbd32feefe7c8d5a).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-cloudflare-worker-name.test.ts is a new test file that imports cloudflareWorkerName from ../src/projects/stagingDeployment.js and asserts cloudflareWorkerName("My Field_Notes!!") returns "my-field-notes", cloudflareWorkerName("--abc--") returns "abc" and cloudflareWorkerName of 60 "a" characters returns 54 "a" characters."; "The same test file asserts cloudflareWorkerName("!!!") and cloudflareWorkerName("") each throw an error containing Project name cannot be converted to a Cloudflare Worker name."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-cloudflare-worker-name.test.ts, a new test file that imports only vitest and src/projects/stagingDeployment.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-cloudflare-worker-name-eabb7c95d78d).

## 2026-11-09 — Completed arcadia/pin-liveness-duration-format

- **Did:** Completed Action arcadia/pin-liveness-duration-format from accepted evidence (Candidate 3e9948f1cd02b003b40d452b2c5acc29d763d33d).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-liveness-duration-format.test.ts is a new test file that imports formatDuration and staleEpisodeKey from ../src/commands/productionLiveness.js and asserts formatDuration returns "0s" for 0, "1s" for 1499, "59s" for 59000, "1m 0s" for 60000, "2m 5s" for 125000 and "59m 59s" for 3599000."; "The same test file asserts formatDuration returns "1h 0m" for 3600000 and "1h 2m" for 3725000, and that staleEpisodeKey(Date.UTC(2026, 10, 7, 12, 30, 0)) returns "since 2026-11-07T12:30:00.000Z"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-liveness-duration-format.test.ts, a new test file that imports only vitest and src/commands/productionLiveness.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-liveness-duration-format-f3cb73598240).

## 2026-11-09 — Completed arcadia/pin-repository-frame-extraction

- **Did:** Completed Action arcadia/pin-repository-frame-extraction from accepted evidence (Candidate 7d3da492900dbdd89983cf1cf787e9080ae278d9).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-repository-frame-extraction.test.ts is a new test file that imports firstRepositoryFrame from ../src/soak/rehearsalSoak.js and asserts firstRepositoryFrame returns "src/foo/bar.ts:12" for a stack whose frames are, in order, node_modules/x/index.js:5:1, src/foo/bar.ts:12:3 and a frame in a file under tests/ whose name ends in .test.ts, at line 7, column 1."; "The same test file asserts firstRepositoryFrame("at scripts/run.mjs:9:2") returns "scripts/run.mjs:9" and for a stack whose only frame is at line 3, column 1 of a file under tests/ whose name ends in .test.ts, it returns that same path followed by :3."; "The same test file asserts firstRepositoryFrame returns null for "Error: no frames here", for "at node_modules/x/index.js:5:1" and for ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-repository-frame-extraction.test.ts, a new test file that imports only vitest and src/soak/rehearsalSoak.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-repository-frame-extraction-19d9d69e9853).

## 2026-11-09 — Completed arcadia/pin-defect-summary-similarity

- **Did:** Completed Action arcadia/pin-defect-summary-similarity from accepted evidence (Candidate e9d9a8ef067c0c97cb8e7263f078d70b42acdf43).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-defect-summary-similarity.test.ts is a new test file that imports summarySimilarity from ../src/defect/signal.js and asserts summarySimilarity("Login FAILS on retry", "login  fails retry") returns 1, summarySimilarity("alpha beta gamma", "alpha beta delta") returns 0.5 and summarySimilarity("alpha beta", "gamma delta") returns 0."; "The same test file asserts summarySimilarity returns 0 for ("the and", "alpha"), ("alpha", "") and ("", "")."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-defect-summary-similarity.test.ts, a new test file that imports only vitest and src/defect/signal.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-defect-summary-similarity-9b11842e4b7c).

## 2026-11-09 — Completed arcadia/pin-inline-text-escaping

- **Did:** Completed Action arcadia/pin-inline-text-escaping from accepted evidence (Candidate a14708ba0fdf55658c2c5f42b6250f67b6e19b05).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-inline-text-escaping.test.ts is a new test file that imports inlineText from ../src/sessions/operatorQaPlan.js and asserts inlineText applied to the text of one, two and three separated by a newline, a tab, runs of spaces and a BEL control character (code point 7), with leading and trailing spaces, returns "one two three"."; "The same test file asserts inlineText inserts a backslash before each of the characters * _ ` [ ] < > | ~ and the backslash itself, using the single input a*b_c`d[e]<f>|g~h\i whose expected output is a\*b\_c\`d\[e\]\<f\>\|g\~h\\i."; "The same test file asserts inlineText("&amp; &#38; AT&T") returns "\&amp; \&#38; AT&T" (only an ampersand that starts an entity is escaped) and that inlineText("@octocat") returns "@" followed by a zero-width space (code point U+200B) and "octocat"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-inline-text-escaping.test.ts, a new test file that imports only vitest and src/sessions/operatorQaPlan.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-inline-text-escaping-98b4bce3754c).

## 2026-11-10 — Completed arcadia/pin-opencode-to-go-models

- **Did:** Completed Action arcadia/pin-opencode-to-go-models from accepted evidence (Candidate 50d7f1084e5d3f13e8db903a21366c6a9b24c7c8).
- **Result:** Every declared acceptance criterion was accepted as met: "The binding validator refuses opencode/ and huggingface/ model ids and accepts opencode-go/ ids, with a test for each."; "Helper brief guidance names opencode-go/ as the only allowed OpenCode prefix.".
- **Next:** Next ready Action in this inactive Plan: build-arcadia-spend-check.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pin-opencode-to-go-models-2026-11-10-r2).

## 2026-11-10 — Completed arcadia/build-arcadia-spend-check

- **Did:** Completed Action arcadia/build-arcadia-spend-check from accepted evidence (Candidate 0605bb8cf6a9d70eac2d6935f95bc9306d80342c).
- **Result:** Every declared acceptance criterion was accepted as met: "arcadia spend check [--provider claude|codex|opencode|all] [--launch-env current|stripped] [--model <id>] --json prints verdict clear, risk or unknown with per-provider codes and exits 0, 3 or 4 respectively."; "Table-driven fixtures cover each risk code from the report (api_key_in_launch_env, third_party_provider, api_key_helper, not_subscription_auth, extra_usage_enabled, purchased_credits_available, paid_model_route) with a risk verdict."; "A fixture with claude.ai/firstParty auth, no billing variables, extra usage off and the banner text "Claude API" present gives clear (the false-alarm regression)."; "A missing claude binary gives unknown, and no output contains the fixture's secret sentinel value.".
- **Next:** Next ready Action in this inactive Plan: enforce-spend-check-at-launch-and-admission.
- **Blockers:** None recorded by this settlement (Agent Ask complete-build-arcadia-spend-check-2026-11-10c).

## 2026-11-10 — Completed arcadia/enforce-spend-check-at-launch-and-admission

- **Did:** Completed Action arcadia/enforce-spend-check-at-launch-and-admission from accepted evidence (Candidate 9b5a5523c269b1c433ac15a3a8a062b99c26b926).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/provider-capacity-admission.test.ts asserts a paid capacity policy gives admitted: false, including operator_config and attestation receipts whose policy is paid, and Codex purchased credits."; "checkProviderSignIn uses assessSpendRisk, so a non-subscription auth method, a Codex login that is not ChatGPT, or a non-opencode-go/ OpenCode model refuses the launch, with a test for each."; "A launch test with a fixture ANTHROPIC_API_KEY shows the argv carries env -u ANTHROPIC_API_KEY and the launch is refused on a risk or unknown verdict."; "A relay renew test shows a risk verdict means no claim and no tmux launch."; "go --launch and the Intelligence CLI executors refuse on a risk or unknown verdict, with a test for each."; "scripts/start-run.sh P0 calls arcadia spend check --launch-env stripped and refuses on risk or unknown."; "The PR records arcadia production status showing managed production Inactive on the head that merges.".
- **Next:** Next ready Action in this inactive Plan: alert-on-verified-spend-risk-and-require-receipts.
- **Blockers:** None recorded by this settlement (Agent Ask complete-enforce-spend-check-at-launch-and-admission-2026-11-10-r2).
## 2026-11-10 — Completed arcadia/refuse-paid-intelligence-routes-by-default

- **Did:** Completed Action arcadia/refuse-paid-intelligence-routes-by-default from accepted evidence (Candidate 42c2c80728cd04e2d3c8a942f78bc20928aa1b1d).
- **Result:** Every declared acceptance criterion was accepted as met: "A resolveRoute test shows a paid route with allowPaidUsage: true and no bound Decision gives paid_usage_not_allowed."; "A registry test shows no enrichment sets allowPaidUsage."; "The PR TLDR route bound to Decision 0126 still resolves as before, with a test, and the PR changes no Decision document.".
- **Next:** Next ready Action in this inactive Plan: build-arcadia-spend-check.
- **Blockers:** None recorded by this settlement (Agent Ask complete-refuse-paid-intelligence-routes-by-default-20261110).

## 2026-11-10 — Completed arcadia/alert-on-verified-spend-risk-and-require-receipts

- **Did:** Completed Action arcadia/alert-on-verified-spend-risk-and-require-receipts from accepted evidence (Candidate f1c4ab6f52fca98a563c4da132d0612878aa9ec7).
- **Result:** Every declared acceptance criterion was accepted as met: "A decideLiveness-style unit test shows clear to risk pages once, risk to risk is silent, risk to clear sends a recovery line, and unknown never pages."; "docs/agents-context.md and the regenerated AGENTS.md state that no agent may claim or rule out spend without an arcadia spend check receipt, and pnpm check:agent-guidance passes with size budgets intact."; "The arcadia-signal skill states the same receipt rule in its .agents/skills and .claude/skills copies."; "coordinator-handoff-design.md says "uses subscription allocation" where it said "spends money".".
- **Next:** Next ready Action in this inactive Plan: enforce-spend-check-at-launch-and-admission.
- **Blockers:** None recorded by this settlement (Agent Ask complete-alert-on-verified-spend-risk-2026-11-10).

## 2026-11-10 — Agent Ask activate-carry-out-decision-0214-answer-a-20261110

- **Did:** Activated carry-out-decision-0214-answer-a-unattended-production-s-worker-may-merge-src at implement-a-classifier-coverage-audit.
- **Result:** Operator-settled Plan transition. Previous Plan record-run-unattended-test-pins-20261107-part-2 keeps status complete with completion state preserved. Operator said "Yes, activate it" for the inactive 0214 A Plan (opint_b88e0e2323fa40eb91, Rowan 5's chat) after the activation contract gap was fixed by #2455. The eventual operator press selects the classifier-coverage audit Action, keeps the finished previous Plan record-run-unattended-test-pins-20261107-part-2 at status complete, and moves only this Project's queue segment to the top. It starts no Session or production run, increases no concurrency, and grants no new spend, credentials or merge authority; each Action's PR remains the operator's merge.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-10 — Completed arcadia/implement-a-classifier-coverage-audit

- **Did:** Completed Action arcadia/implement-a-classifier-coverage-audit from accepted evidence (Candidate 58b5bcba81303a790c58264a47e5205fd3549ead).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/authority-classifier-coverage.test.ts exists and asserts classifyAuthorityPaths returns at least one boundary for each listed gate-enforcing src module, including src/intelligence/config/defaults.ts, src/execution/ and src/qa/ modules that enforce review proof."; "Every module the audit lists is classified on the PR head, and the PR body names each module added to the classifier and why."; "The audit's module list comes from a repeatable discovery step over all of src/** (a committed scan for approval, spend, review and merge gate symbols) whose output is recorded in the PR body, with an exclusion reason for every unclassified src module it finds.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-implement-a-classifier-coverage-audit-20261110).

## 2026-11-10 — Completed arcadia/implement-decision-0214-a-in-src

- **Did:** Completed Action arcadia/implement-decision-0214-a-in-src from accepted evidence (Candidate 060746513043e5f97824d7e333ecba9c7881e8d1).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows an unclassified src/** path is worker-merge-safe and a classified src path is still refused as authority_adjacent."; "Tests show the existing gates are unchanged: exact-head review and QA, green required checks, CLEAN merge state and the mergeThroughPullRequest grant still each refuse when missing.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-implement-decision-0214-a-in-src-20261110).

## 2026-11-10 — Completed arcadia/accept-canonical-roles-in-session-ledger

- **Did:** Completed Action arcadia/accept-canonical-roles-in-session-ledger from accepted evidence (Candidate 48a62623eef812c36b7247dfe49b200ad9c508ae).
- **Result:** Every declared acceptance criterion was accepted as met: "validateSessionLedgerRow in src/reports/sessionLedger.ts accepts a row whose role is any role id listed in config/defaults/agent-roles.json."; "A row with each legacy role lead, driver, reviewer, replayer and opus-planner still validates, and a row with the unknown role wizard still fails with a field role error."; "A regression test in tests/session-ledger.test.ts reads the role ids from config/defaults/agent-roles.json and covers those three cases; it fails before the fix and passes after."; "Every other test in tests/session-ledger.test.ts passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only src/reports/sessionLedger.ts and tests/session-ledger.test.ts. Proof that the tests, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Next ready Action in this inactive Plan: read-zoneless-space-separated-time-as-utc.
- **Blockers:** None recorded by this settlement (Agent Ask complete-accept-canonical-roles-in-session-ledger-2026-11-10).

## 2026-11-10 — Agent Ask activate-burn-down-worker-mergeable-20261110b

- **Did:** Activated burn-down-three-small-verified-bug-issues-in-unattended-serial-production at read-zoneless-space-separated-time-as-utc.
- **Result:** Operator-settled Plan transition. Previous Plan carry-out-decision-0214-answer-a-unattended-production-s-worker-may-merge-src keeps status complete with completion state preserved. Decision 0157 and Decision 0214 A. Replaces the unsubmitted activate-burn-down-worker-mergeable-20261110, which started at accept-canonical-roles-in-session-ledger; that Action was already delivered by b59f3504e and is recorded complete in the same change (independent pre-mortem, issue 1929 comment 6778259176). The card embeds this accepted activation as its planActivation block. Activation sets the Plan active with current_action read-zoneless-space-separated-time-as-utc; the previous Plan, carry-out-decision-0214-answer-a-unattended-production-s-worker-may-merge-src, is complete and stays complete. No Action content changes. The two operator_authority Actions are excluded from the card's scope.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-11 — Completed arcadia/read-zoneless-space-separated-time-as-utc

- **Did:** Completed Action arcadia/read-zoneless-space-separated-time-as-utc from accepted evidence (Candidate b8a87602afd632478cee466107a0e295f1fddd97).
- **Result:** Every declared acceptance criterion was accepted as met: "parseTimeBound in src/timeline/time.ts returns the UTC instants 2026-10-06T03:30:00.000Z, 2026-10-06T03:30:15.000Z and 2026-10-06T03:30:15.250Z for the inputs "2026-10-06 03:30", "2026-10-06 03:30:15" and "2026-10-06 03:30:15.250", whatever the host time zone."; "The inputs "2026-10-06 03:30Z", "2026-10-06T03:30:00-07:00", "2026-10-06T03:30", "2026-10-06" and the relative forms 30m and 6h return exactly what they return today."; "A regression test in tests/timeline-model.test.ts sets process.env.TZ to America/Los_Angeles, restores it in a finally block, covers the three space-separated inputs, and fails before the fix and passes after."; "Every other test in tests/timeline-model.test.ts passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only src/timeline/time.ts and tests/timeline-model.test.ts. Proof that the tests, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-read-zoneless-space-separated-time-as-utc-a35cf6a4094c).

## 2026-11-11 — Completed arcadia/round-formatted-minutes-before-splitting-hours

- **Did:** Completed Action arcadia/round-formatted-minutes-before-splitting-hours from accepted evidence (Candidate 700aadf314cc3867d0d457f287a0bb0379a00aaa).
- **Result:** Every declared acceptance criterion was accepted as met: "formatMinutes in src/orientation/effort.ts returns "2h" for 119.6, "1h" for 59.6, "1h30m" for 89.5, "20m" for 20, "1h" for 60 and "0m" for 0.4."; "No input makes formatMinutes return a string containing "60m"."; "A regression test in tests/orientation-fit.test.ts extends the formats windows for humans case with those six inputs; it fails before the fix and passes after."; "Every other test in tests/orientation-fit.test.ts passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only src/orientation/effort.ts and tests/orientation-fit.test.ts. Proof that the tests, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-round-formatted-minutes-before-splitting-hours-e4e3776d5064).

## 2026-11-11 — Completed arcadia/label-exited-unreconciled-session-in-timeline

- **Did:** Completed Action arcadia/label-exited-unreconciled-session-in-timeline from accepted evidence (Candidate 2262fea34fe1e0c33aecb98bdf19ab1be5d40c3f).
- **Result:** Every declared acceptance criterion was accepted as met: "In src/timeline/collectors/sessions.ts, the session.ended event for an agent_sessions row whose status is prepared or running, with ended_at set and a non-null exit_status, has a summary that reads Session exited on, then the row's action_id, then the exit_status in parentheses after the word exit, then awaiting reconciliation (for action_id A1 and exit_status 1: Session exited on A1 (exit 1), awaiting reconciliation), and the row is no longer described as running."; "The summary for every other status, including completed, failed, needs_input and a row with a null exit_status, is unchanged."; "A regression test in tests/timeline-collectors.test.ts adds one agent_sessions row with status running, an ended_at and exit_status 1 to the existing fixture and asserts the new summary; it fails before the fix and passes after."; "Every other test in tests/timeline-collectors.test.ts and tests/timeline-model.test.ts passes unchanged."; "Apart from the settlement records Arcadia writes, the change touches only src/timeline/collectors/sessions.ts and tests/timeline-collectors.test.ts. Proof that the tests, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-label-exited-unreconciled-session-in-timeline-aca705dc607d).

## 2026-11-11 — Agent Ask activate-test-flake-burn-down-20261111

- **Did:** Activated burn-down-three-verified-test-only-bug-issues-in-unattended-serial-production at write-tmux-long-command-argv-atomically.
- **Result:** Operator-settled Plan transition. Previous Plan burn-down-three-small-verified-bug-issues-in-unattended-serial-production remains draft with completion state preserved. Decision 0157 and Decision 0214 A, on the operator's 2026-11-11 route A ("We've got 7.5 hours and 22% — let's use them up!", relayed by Signal 8). The card embeds this accepted activation as its planActivation block, so it settles only at the operator's press. Activation sets the Plan active with current_action write-tmux-long-command-argv-atomically. The previous Plan, burn-down-three-small-verified-bug-issues-in-unattended-serial-production, keeps its two unfinished operator_authority Actions (truncate-torn-journal-tail-by-byte-offset, report-cut-work-monitor-attention-lines) and returns to draft. No Action content changes.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-12 — Completed arcadia/write-tmux-long-command-argv-atomically

- **Did:** Completed Action arcadia/write-tmux-long-command-argv-atomically from accepted evidence (Candidate 1f6dc590fc27e781e12f3719b895da2b8814fe7d).
- **Result:** Every declared acceptance criterion was accepted as met: "In tests/system-tmux-long-command.test.ts, both fake provider scripts write the argv JSON to a temporary sibling path and then renameSync it to the path the test polls, and no fake provider writes that polled path directly."; "The test's exact 64 KiB argument-length assertion is kept unchanged, and every test in tests/system-tmux-long-command.test.ts passes."; "Apart from the settlement records Arcadia writes, the change touches only tests/system-tmux-long-command.test.ts. Proof that the tests, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-write-tmux-long-command-argv-atomically-46068000b8b8).

## 2026-11-12 — Completed arcadia/strip-claude-login-tokens-from-logged-out-fixtures

- **Did:** Completed Action arcadia/strip-claude-login-tokens-from-logged-out-fixtures from accepted evidence (Candidate 385b56be5ce9c00d31b54594210e0d0566568e91).
- **Result:** Every declared acceptance criterion was accepted as met: "In tests/headless-provider-operator-script.test.ts, every logged-out Claude case runs with an environment that omits CLAUDE_CODE_OAUTH_TOKEN and ANTHROPIC_API_KEY even when the parent process has them set."; "A regression test in tests/headless-provider-operator-script.test.ts sets CLAUDE_CODE_OAUTH_TOKEN in the parent environment and asserts the logged-out case still skips or refuses Claude; it fails before the fix and passes after, and restores the parent environment afterwards."; "Every other test in tests/headless-provider-operator-script.test.ts passes unchanged, and apart from the settlement records Arcadia writes, the change touches only tests/headless-provider-operator-script.test.ts. Proof that the tests, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-strip-claude-login-tokens-from-logged-out-fixtures-v2-385b56be5ce9).

## 2026-11-13 — Completed arcadia/add-duty-alarms-and-idle-reporting-with-guidance

- **Did:** Completed Action arcadia/add-duty-alarms-and-idle-reporting-with-guidance from accepted evidence (Candidate 3e431951b799a0f8e55621c84abd87331e38c6b5).
- **Result:** Every declared acceptance criterion was accepted as met: "Duty alarms fire once per root idle episode when the ready count is below the floor, when Off has nothing eligible, or when no custodian is live for ten minutes, and a healthy long Action is not reported as idle."; "Idle duration is recorded by cause with owner and next event, and delivery and acknowledgment are recorded separately."; "An installed revision and one real wake receipt are recorded, and aggregate #2501 performance telemetry is deferred until enough real launch receipts exist.".
- **Next:** Next ready Action in this inactive Plan: reconcile-no-go-card-and-run-window.
- **Blockers:** None recorded by this settlement (Agent Ask complete-add-duty-alarms-and-idle-reporting-with-guidance-2026-11-13).

## 2026-11-13 — Completed arcadia/pick-dashboard-live-smoke-port-from-the-os

- **Did:** Completed Action arcadia/pick-dashboard-live-smoke-port-from-the-os from accepted evidence (Candidate a0f1883614677c3e6f40b43e0aac600fda75db65).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/dashboard-live.test.ts no longer computes its smoke port from Math.random; it obtains each port by listening on port 0, reading the assigned port and closing that listener before passing the port to the dashboard script and stand-in server."; "In every test except the collision cases that deliberately reuse an occupied port, a bind that fails with EADDRINUSE obtains a fresh OS-assigned port and retries, at most three attempts in all, before the test fails; the deliberate collision cases still use the occupied port unchanged."; "Every test in tests/dashboard-live.test.ts passes, including those collision cases."; "Apart from the settlement records Arcadia writes, the change touches only tests/dashboard-live.test.ts. Proof that the tests, lint and tsc pass comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pick-dashboard-live-smoke-port-from-the-os-2026-11-13).

## 2026-11-14 — Agent Ask activate-batch-6-20261113

- **Did:** Activated draft-an-inactive-batch-6-test-stability-plan-of-three-verified-fixes-with at stabilize-coordinator-relay-pid-record-snapshot.
- **Result:** Operator-settled Plan transition. Previous Plan burn-down-three-verified-test-only-bug-issues-in-unattended-serial-production keeps status complete with completion state preserved. Operator menu answer 5A: batch 6, verified by Rowan 13 per Decision 0229 in Signal 10 transcript 67f5e9a4-65f4-490c-8bde-6b77f7a9e20d, line 3371, uuid bcf40e11-09da-49b3-b71a-a8605cd7bbb2, user-role plain string '5A: batch 6' at 2026-11-13T22:56:34.547Z (menu: activate batch 6 (tests-only) and build its three fixes one at a time; the burn-down Plan is set aside, its open Action being the same fix as batch 6's port fix). Activation grants no production START: production stays Off. Batch 6 Actions are test-only and served serially.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-14 — Completed arcadia/stabilize-coordinator-relay-pid-record-snapshot

- **Did:** Completed Action arcadia/stabilize-coordinator-relay-pid-record-snapshot from accepted evidence (Candidate a1da9a7bbc0db4d67f129fcecc6e30e7c18ff5c7).
- **Result:** Every declared acceptance criterion was accepted as met: "The first step confirms the cause in code before any edit, citing operatorExecution.ts lines 241, 252 and 253 and relay.ts line 476: the writer records status and pid first and childPid after spawn, and the test script copies the record first at tests/coordinator-relay.test.ts line 519. If the premise is false the Session stops and reports."; "If a writer change turns out to be needed, the Session stops and files an Agent Ask because src/operatorActions/operatorExecution.ts is an operator-authority path; it is not changed in this Action."; "A failing-first check delays the childPid rename by about 300 ms (for example with a node -r preload) and shows the old test fails; the fixed test waits, bounded, for childPid before copying the record and keeps the assertions seen.childPid equals child.pid and seen.pid differs from childPid."; "pnpm vitest run tests/coordinator-relay.test.ts -t "records its child's pid" --testTimeout 120000 passes 20 times in a row, and the change touches only tests/coordinator-relay.test.ts and optionally a fixture under tests/fixtures/coordinator-relay/.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-stabilize-coordinator-relay-pid-record-snapshot-2026-11-13).

## 2026-11-14 — Completed arcadia/dashboard-live-allocate-free-smoke-port

- **Did:** Completed Action arcadia/dashboard-live-allocate-free-smoke-port from accepted evidence (Candidate f852fb4c9922e7f93ca1040b7b825c0dc4b12ea6).
- **Result:** Every declared acceptance criterion was accepted as met: "The first step confirms the cause in code: tests/dashboard-live.test.ts line 72 sets ARCADIA_DASHBOARD_SMOKE_PORT from a random number and scripts/dashboard-build.sh lines 18 and 136 to 145 curl that exact number, so port 0 cannot be used. If the premise is false the Session stops and reports."; "A failing-first check stubs Math.random, holds that port, and shows the old fixture returns the held port; the new synchronous helper (for example spawnSync node -e) binds 127.0.0.1 port 0, reads the port, closes and returns it."; "pnpm vitest run tests/dashboard-live.test.ts --testTimeout 120000 passes including the tests near lines 320 and 390, and only tests/dashboard-live.test.ts changes; cross-file port collisions are narrowed, not closed, and the Session says so.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-dashboard-live-allocate-free-smoke-port-2026-11-13).

## 2026-11-14 — Completed arcadia/harden-start-run-executor-calls-log-reader

- **Did:** Completed Action arcadia/harden-start-run-executor-calls-log-reader from accepted evidence (Candidate f608d11d2df2e93b82fbf8cad85a9300b71d00fe).
- **Result:** Every declared acceptance criterion was accepted as met: "The first step confirms the cause in code and re-confirms against the current head, since the CI stack (run 41563300799, shard 5) came from an older head: calls() at tests/start-run-executor.test.ts line 408 runs JSON.parse per line, fake-arcadia.mjs line 10 uses appendFileSync, and the TERM test polls every 100 ms near line 1293. If the premise is false the Session stops and reports."; "A failing-first unit test feeds a truncated final line; calls.log parsing moves into a pure helper that skips an incomplete or unparseable final line only, and a malformed earlier line still throws."; "pnpm vitest run tests/start-run-executor.test.ts -t "forwards a TERM" --testTimeout 150000 and the helper test pass, and only tests/start-run-executor.test.ts changes.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-harden-start-run-executor-calls-log-reader-2026-11-13).

## 2026-11-14 — Agent Ask activate-batch-5-20261113

- **Did:** Activated draft-an-inactive-batch-5-plan-of-three-independently-verified-small-fixes-each at fix-off-alarm-custodian-liveness-scope.
- **Result:** Operator-settled Plan transition. Previous Plan draft-an-inactive-batch-6-test-stability-plan-of-three-verified-fixes-with keeps status complete with completion state preserved. Operator menu answer 8A, verified by Rowan 14 per Decision 0229 in Signal 10 transcript 67f5e9a4-65f4-490c-8bde-6b77f7a9e20d, line 4622, uuid c9787eeb-75a7-4a75-9775-5a960ce73584, user-role content block 1 (block 0 is a system-reminder), text '8A, Signal starts Rowan 14', 2026-11-14T02:04:55.144Z (6:04 PM PST). Menu item: 8A (recommended) batch 5, three bug fixes (#2580: duty alarm CANNOT JUDGE while production is Off #2561, yamlScalar flow indicators #2562, tidy unreadable head #2567). Activation grants no production START: production stays Off. Batch 5 Actions are built serially.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-14 — Completed arcadia/fix-off-alarm-custodian-liveness-scope

- **Did:** Completed Action arcadia/fix-off-alarm-custodian-liveness-scope from accepted evidence (Candidate d26d2e28e89a71a5e25c52ae69cfc78204a95f61).
- **Result:** Every declared acceptance criterion was accepted as met: "A failing-first test shows an Off-cleared policy scope yields readable custodian liveness instead of a CANNOT JUDGE episode, and a present scope behaves as before."; "The first implementation step confirms whether readProductionPolicy throws on a cleared scope and the fix handles that path."; "Existing tests pass unmodified, and pnpm vitest run tests/duty-alarms.test.ts passes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-fix-off-alarm-custodian-liveness-scope-2026-11-13).

## 2026-11-14 — Completed arcadia/quote-flow-indicator-leading-yaml-scalars

- **Did:** Completed Action arcadia/quote-flow-indicator-leading-yaml-scalars from accepted evidence (Candidate c75df1c3ebdd4254bf8369f0f67b6765c719bf76).
- **Result:** Every declared acceptance criterion was accepted as met: "A failing-first test shows values with those leading characters come back quoted and round-trip, and plain values are unchanged."; "Existing tests pass unmodified, and pnpm vitest run tests/pin-yaml-scalar-quoting.test.ts passes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-quote-flow-indicator-leading-yaml-scalars-2026-11-13).

## 2026-11-14 — Completed arcadia/tidy-detached-count-tolerates-unreadable-head

- **Did:** Completed Action arcadia/tidy-detached-count-tolerates-unreadable-head from accepted evidence (Candidate f953acdc300c8274f996d2897e29239a43b0bf56).
- **Result:** Every declared acceptance criterion was accepted as met: "A failing-first test shows a detached worktree with an unreadable head yields a named per-worktree verdict, the run completes, and other worktrees keep their verdicts."; "Existing tests pass unmodified, and pnpm vitest run tests/tidy-command.test.ts passes.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-tidy-detached-count-unreadable-head-b-2026-11-13).

## 2026-11-14 — Agent Ask activate-plan-3-20261114

- **Did:** Activated record-run-unattended-test-pins-20261113-part-3 at pin-requires-review-value.
- **Result:** Operator-settled Plan transition. Previous Plan draft-an-inactive-batch-5-plan-of-three-independently-verified-small-fixes-each keeps status complete with completion state preserved. Operator menu answer 11A, verified by Rowan 14 per Decision 0229 in Signal 10 transcript 67f5e9a4-65f4-490c-8bde-6b77f7a9e20d, line 5665, uuid e206f464-e6f2-4f26-9a2a-013e66106959, user-role content block 1 (block 0 is a system-reminder), text '9A 10A 11A', 2026-11-14T05:57:28.653Z (9:57 PM PST); item 11A = activate Plan 3 and Ellis drafts batches 7 and 8. Activation grants no production START: production stays Off. Plan 3 Actions are test pins served serially. Decision 0232 option A, answered by the same words, lets the coordinator press this runner action once its descriptor is merged and the Ask is on main.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-14 — Completed arcadia/pin-requires-review-value

- **Did:** Completed Action arcadia/pin-requires-review-value from accepted evidence (Candidate ba6aacbbad6a4577b0223b1c79b5bf8f23bd27b3).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-requires-review-value.test.ts is a new test file that imports isRequiresReviewValue from ../src/domain/constants.js and asserts it returns true for 'requires_review' and false for 'Requires_Review', 'requires review', 'work_queue', an empty string, null and undefined."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-requires-review-value.test.ts, a new test file that imports only vitest and src/domain/constants.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pin-requires-review-value-2026-11-14).

## 2026-11-14 — Completed arcadia/pin-work-classification-queue

- **Did:** Completed Action arcadia/pin-work-classification-queue from accepted evidence (Candidate 95e07145580624e803fb38da8cac630f6523983a).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-work-classification-queue.test.ts is a new test file that imports queueForWorkClassification from ../src/domain/constants.js and asserts it returns 'requires_review' for 'requires_review', 'blocked' for 'blocked' and 'work_queue' for 'agent' and for 'autonomous'."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-work-classification-queue.test.ts, a new test file that imports only vitest and src/domain/constants.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pin-work-classification-queue-2026-11-14).

## 2026-11-14 — Completed arcadia/pin-operator-surface-membership

- **Did:** Completed Action arcadia/pin-operator-surface-membership from accepted evidence (Candidate 45111469ce25fd7970435fc731d47af26b6f1149).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-operator-surface-membership.test.ts is a new test file that imports isOperatorSurface from ../src/activity/types.js and asserts it returns true for 'cli', 'dashboard' and 'discord' and false for 'claude' and 'automation'."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-operator-surface-membership.test.ts, a new test file that imports only vitest and src/activity/types.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-pin-operator-surface-membership-2026-11-14).

## 2026-11-14 — Completed arcadia/pin-encouragement-format

- **Did:** Completed Action arcadia/pin-encouragement-format from accepted evidence (Candidate 8cc436c5c9b0f4a11e0c19b9b611bdb71eb048f1).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-encouragement-format.test.ts is a new test file that imports formatEncouragement from ../src/activity/encouragement.js and asserts it returns the bare line 'Pick one thing.' when there is no attribution."; "The same test file asserts that with the attribution 'Seneca' and the line 'Keep going.' the result is the line in double quote marks, then an em dash, then the attribution."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-encouragement-format.test.ts, a new test file that imports only vitest and src/activity/encouragement.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-encouragement-format-6a46eb6856d4).

## 2026-11-14 — Completed arcadia/pin-missing-done-condition-question

- **Did:** Completed Action arcadia/pin-missing-done-condition-question from accepted evidence (Candidate 7a0b631400134637fe1cc8176ec1e7d34a87f015).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-missing-done-condition-question.test.ts is a new test file that imports missingDoneConditionQuestion from ../src/clarify/lint.js and asserts that for the next action 'Run tests' it returns the sentence asking how anyone will observe that the action is finished, ending with the words State the done-condition in one sentence."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-missing-done-condition-question.test.ts, a new test file that imports only vitest and src/clarify/lint.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-missing-done-condition-question-86a85866a75c).

## 2026-11-14 — Completed arcadia/pin-handoff-eligibility

- **Did:** Completed Action arcadia/pin-handoff-eligibility from accepted evidence (Candidate 0caad73f4b9e28279e2a24d999e9329b7c6021e2).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-handoff-eligibility.test.ts is a new test file that imports isHandoffEligible from ../src/clarify/handoff.js and asserts it returns true for a work item with a capture id and a verdict whose actor is 'coding-agent'."; "The same test file asserts it returns false when the work item has no capture id, and false when the verdict actor is 'human'."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-handoff-eligibility.test.ts, a new test file that imports only vitest and src/clarify/handoff.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-handoff-eligibility-90519d527665).

## 2026-11-14 — Agent Ask activate-batch-9-20261114b

- **Did:** Activated draft-an-inactive-batch-9-plan-of-three-verified-small-fixes-with-failing-first at file-github-issue-when-action-parked.
- **Result:** Operator-settled Plan transition. Previous Plan record-run-unattended-test-pins-20261113-part-3 remains draft with completion state preserved. Operator menu answer 9A (batch 9 accepted as drafted) and the operator's instruction to get the new bugs worked in, relayed by Signal 11 from its transcript 6c227f6b-bd31-45d1-9ff0-edc572715a8a on 2026-11-14; activation is the operator's own tap on a published runner action, and Signal 11 verifies the words under Decision 0229 before that tap. Batch 9 is the critical path for the next START card: the park Issue (Decision 0223 A), replay of per-run START cards (Route A) and a deterministic merge-freeze check. Activation grants no production START: production stays Off. Batch 10 is activated only after batch 9 completes.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-14 — Completed arcadia/file-github-issue-when-action-parked

- **Did:** Completed Action arcadia/file-github-issue-when-action-parked from accepted evidence (Candidate 8b6b4b658805cd9d89e3cc48b20acf22c9fb4f26).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false, stop and report: src/production/tick.ts recordRepairBudgetExhaustedEscalation (about line 1796) writes only recordOperatorEscalation, the remedy text 'arcadia production reset-repair-budget <actionKey>' (line 1809) and one log line (line 1822), and is called from the receipt write near line 2289 and the pre-launch check near line 2928; src/production/terminalCandidates.ts actionLocalHold (line 96) only reads the row; no gh issue create is made on the repair-budget park path (the only gh issue create calls under src/production are the Operator QA plan waiver in src/production/independentReview.ts near lines 785 to 825 and the red-alert diagnosis in src/production/redAlertDiagnosis.ts near line 227, both unrelated to repair-budget parks and out of scope for this check)."; "A failing-first test in a new file tests/park-records-issue.test.ts drives a repair_budget_exhausted park whose recorded cause is Action-local with an injected runCommand and shows the old code issues no `gh issue create`; after the change exactly one Issue is created per park episode, its title and body name the Action key, the failure and the revival trigger (the `arcadia production reset-repair-budget <actionKey>` remedy), and a second tick over the same episode creates none."; "The filing follows the existing precedent in src/production/independentReview.ts near lines 785 to 825: an injectable command runner, an idempotence marker verified from the body, a bounded attempt count, and a failure that logs and never changes the park outcome, the kept repair counters or the tick result. It runs outside any database transaction callback and does not file for a global-cause exhaustion, a non-held kind or an Action that is not parked."; "pnpm vitest run tests/park-records-issue.test.ts tests/production-tick.test.ts --testTimeout 150000 passes, and only src/production/tick.ts, src/production/terminalCandidates.ts, at most one new small table or column with its migration if idempotence needs persistence, and tests/park-records-issue.test.ts change; any schema addition and every edit under src/production are recorded in the PR description as an authority-path edit. The proof test in held PR 2628 (tests/park-and-continue-proof.test.ts) is not changed.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-file-github-issue-when-action-parked-2026-11-14).

## 2026-11-14 — Completed arcadia/replay-card-reads-start-run-descriptor

- **Did:** Completed Action arcadia/replay-card-reads-start-run-descriptor from accepted evidence (Candidate 739bdd8838ae7b466469ca51e6946d9dbc59732f).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false, stop and report: scripts/production-replay.ts cardGrantReceipt (about line 440) requires descriptor.kind 'grant' (line 453), reads pins with cardScriptFields from <id>.sh (line 454) and throws 'does not pin PROJECT as a plain quoted value' at line 458, while a START card carries project, plan, actions, provider, transitions, concurrency, packetApprovalHours, intent, spendDecision and integrationDecision in a startRun block of <id>.json (StartRunPins, src/operatorActions/startRunPins.ts lines 15 to 52). Also confirm the descriptor's kind for a START card (the repository holds no committed START descriptor; build the fixture from validateStartRunPins' shape) and record it."; "A failing-first test in tests/production-replay.test.ts builds a fixture descriptor with a startRun block and a three-line launcher script and shows cardGrantReceipt currently throws; after the change it returns a receipt with source 'card-descriptor' whose scope has the project, the plan, the ordered Actions, provider claude-code-cli, concurrency 1, the transitions and the intent, with expiry from packetApprovalHours. A descriptor with a malformed or missing startRun field, a non-START kind with no startRun, or an expired card still refuses with a named reason, and the existing old-style grant-card tests keep passing unchanged."; "The fix adds a startRun branch only; it does not run the card, change the old-style pin parser, or touch scripts/start-run.sh or the card executor."; "pnpm vitest run tests/production-replay.test.ts --testTimeout 150000 passes, and only scripts/production-replay.ts and tests/production-replay.test.ts change; the Session records the authority-path edit in the PR description.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-replay-card-reads-start-run-descriptor-2026-11-14).

## 2026-11-14 — Completed arcadia/add-merge-check-for-waiting-start-card

- **Did:** Completed Action arcadia/add-merge-check-for-waiting-start-card from accepted evidence (Candidate 336d3368d79e3d4ffaac13d69525ac3322043a96).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false, stop and report: src/workMonitoring/runWindow.ts observeRunWindow (line 110) and formatRunWindowLines (line 224) only return and print the window; src/commands/workMonitor.ts runWorkMonitorCommand always returns success, and the `work monitor` registration in src/cli.ts near line 3828 sets no exit code; no merge path (scripts/merge-decision-card-batch.ts line 88, src/production/workerMerge.ts line 566) reads the run window; docs/agent-guidance/rehearsal-freeze-window.md lines 26 to 31 state the freeze by prose only."; "A failing-first test in tests/work-monitor-run-window.test.ts shows a new pure helper (for example mergeFreezeRefusal(window)) returns null for a closed window, null for a window opened only by managed production Active (that stays advisory, Issue 2104), a named refusal that cites the card id, the pinned revision and expiry for a start_card_waiting reason, null for a card held by its governed hold marker, and a named refusal when the window state is unknown (fail closed); it fails before the helper exists."; "A read-only command `arcadia work merge-check` (workspace option, --json) prints the refusal or 'No START card is waiting' and sets a non-zero exit code only when the helper refuses; it writes nothing and grants no authority. docs/agent-guidance/rehearsal-freeze-window.md is not edited in this Action: its guidance fingerprint in docs/agent-guidance/fingerprints.json is an oversight record this Action does not change, and naming the command in that doc is a follow-up that needs an authorized fingerprint refresh."; "The Issue's CI or ruleset half is not attempted: GitHub cannot see the local operator-script library, so it stays open in Issue 2630 for an operator path decision, and the Session states that and the tolerate-unrelated-advances alternative in the PR description."; "pnpm vitest run tests/work-monitor-run-window.test.ts --testTimeout 120000 passes, and only src/workMonitoring/runWindow.ts, src/commands/workMonitor.ts, src/cli.ts, tests/work-monitor-run-window.test.ts, src/workspace/experimentGuard.ts and tests/activity-no-record-commands.test.ts change (experimentGuard.ts only classifies the new read-only command as exempt (no activity record, like start-run readiness), because the default allowed classification would write an activity row on every run, because tests/experiment-workspace-guard.test.ts fails CI for any unclassified command); tests/activity-no-record-commands.test.ts only gains the new command's invocation entry and its read-only live-open allowance (the command opens the workspace database read-only, like work reservations), and tests/activity-no-record-commands.test.ts passes; the Session records any authority-path edit in the PR description.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-add-merge-check-for-waiting-start-card-2026-11-14).

## 2026-11-14 — Agent Ask activate-batch-10-20261114b

- **Did:** Activated draft-an-inactive-batch-10-plan-of-three-verified-small-reliability-fixes-with at refuse-service-restart-from-linked-worktree.
- **Result:** Operator-settled Plan transition. Previous Plan draft-an-inactive-batch-9-plan-of-three-verified-small-fixes-with-failing-first keeps status complete with completion state preserved. Signal 11's instruction on 2026-11-14 to prepare batch 10's activation by the usual route, relayed from Signal 11's transcript 6c227f6b-bd31-45d1-9ff0-edc572715a8a; Signal 11 verifies the operator's words under Decision 0229 before the tap, and the tap on the published runner action is the operator's own consent. This Ask proposes only; the batch 9 activation text already says batch 10 follows batch 9 completing, but that sentence is agent-written, not an operator approval of batch 10. Batch 9's last Action completes in PR 2672, which must merge before the tap. The three Actions harden the next START press (a worktree must not replace the live launchd label set, the press path needs a read-only probe, one tidy test is nondeterministic). Activation grants no production START: production stays Off.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-14 — Completed arcadia/refuse-service-restart-from-linked-worktree

- **Did:** Completed Action arcadia/refuse-service-restart-from-linked-worktree from accepted evidence (Candidate 84145ce875f36f406b6ef17add1b09a1f51ae972).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false, stop and report: scripts/services.sh line 18 sets REPO from its own directory with no git-worktree check before restart or stop (lines 25 to 62 guard only experiment workspaces and Darwin); scripts/restart-services-impl.sh line 236 computes REPO_KEY as cksum of REPO and line 262 builds com.arcadia.local.<REPO_KEY>.<service>, so any checkout path gets its own label set and restart unloads the live one; scripts/release.sh never installs or loads a LaunchAgent (its header and install-plan only print), so it needs no change."; "A failing-first test in tests/services-script.test.ts (or a new tests/services-main-checkout-guard.test.ts) builds a temp git repo with a linked worktree via git worktree add, copies scripts/services.sh and scripts/lib into both, puts a fake launchctl and a fake pnpm that append their argv to a calls file first on PATH, sets ARCADIA_RESTART_SCRIPT to a stub implementation, and shows that before the change restart from the worktree copy reaches the stub; after the change it exits 3 with a message naming the worktree and the main checkout, never calls the stub or launchctl, and the same run from the main copy still reaches the stub."; "The guard lives in scripts/services.sh (optionally a new scripts/lib/main-checkout-guard.sh), applies only to restart and stop, never to status, decides a linked worktree by git rev-parse --git-dir differing from --git-common-dir, proceeds with a warning when git cannot decide, and accepts an explicit ARCADIA_ALLOW_NONMAIN_CHECKOUT=<reason> override that prints the reason; the existing tests in tests/services-script.test.ts that run the real services.sh restart set that override so they still pass inside a worktree."; "scripts/restart-services-impl.sh is not edited, so ARCADIA_RESTART_IMPL_SHA256 pins and PR 2627 are untouched; the Session states in the PR description that the guard sits in the adapter for that reason, and names the follow-ups left open on Issue 2632 (an operator/host cleanup of the orphaned com.arcadia.local.1299658567 launchd jobs, reporting a stale label set that exits non-zero in liveness or status, and a documented orphan cleanup)."; "pnpm vitest run tests/services-script.test.ts --testTimeout 150000 passes (plus the new test file if one is added), and only scripts/services.sh, scripts/lib/main-checkout-guard.sh and the test files change; the Session records the authority-path edit (scripts/*.sh executor) in the PR description.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-refuse-service-restart-from-linked-worktree-2026-11-14).

## 2026-11-14 — Completed arcadia/probe-tailnet-press-path-read-only

- **Did:** Completed Action arcadia/probe-tailnet-press-path-read-only from accepted evidence (Candidate 47a16969f5162add8853d661ab78c44c00c22761).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false, stop and report: apps/dashboard/app/api/operator-script/route.ts line 283 calls isOperatorBrowserPress (src/operatorActions/startRunDayGrant.ts line 242, accepts only when Origin and Host are both present, agree and are non-loopback) only after loadDescriptor succeeds for a real day-grant card, so no POST can reach that check without launching the card; the route's GET (line 245 area) never evaluates Origin or Host; scripts/start-run.sh preflight (P0 to P2) makes no HTTP request to the dashboard; and the executor is hash-pinned by each descriptor (executorSha256), so the probe must not be added to start-run.sh."; "A failing-first test in a new apps/dashboard/app/api/operator-script/press-path/route.test.ts calls the new GET with Origin http://arcadia-1.example.ts.net:3020 and Host arcadia-1.example.ts.net:3020 and expects accepted true; with Host 127.0.0.1:3020 (a serve that rewrote Host) expects accepted false and reason naming the loopback host; with no Origin expects accepted false; and shows the handler starts no process and writes no file; the test fails before the route exists."; "A failing-first test in a new tests/press-path-probe.test.ts injects a fake fetch into a pure probePressPath({ url, fetch }) in a new src/operatorActions/pressPathProbe.ts, which sends one GET with Origin set to the URL's own origin and reports accept, refuse (with the host the server saw) or unreachable, never sends a POST, and never throws on a network error; a thin scripts/press-path-probe.sh runs it with pnpm -s tsx and prints one line plus a non-zero exit on refuse."; "The new GET route reuses isOperatorBrowserPress unchanged and changes no existing route behaviour; the POST handler, start-run.sh and every descriptor pin are not edited, and wiring the probe into a START card's preflight is left as a follow-up needing a new reviewed executor pin."; "pnpm vitest run apps/dashboard/app/api/operator-script/press-path/route.test.ts tests/press-path-probe.test.ts apps/dashboard/app/api/operator-script/durable-receipt.test.ts --testTimeout 120000 passes, and only the new route, the new src/operatorActions/pressPathProbe.ts, scripts/press-path-probe.sh and the new test files change; the Session records the authority-path edit (apps/* and src/operatorActions) in the PR description.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-probe-tailnet-press-path-read-only-2026-11-14).

## 2026-11-15 — Completed arcadia/make-tidy-detached-worktree-test-hermetic

- **Did:** Completed Action arcadia/make-tidy-detached-worktree-test-hermetic from accepted evidence (Candidate ec54ca8554d22b163857036b92eed1e4cc6dc451).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false, stop and report: the test at tests/tidy-command.test.ts line 335 calls runTidyCommand({ repo: root }) with no injection; src/commands/tidy.ts line 258 reads liveProcessCwds() (src/git/worktrees.ts line 629, a real spawnSync of lsof -d cwd -Fn with a 2000 ms timeout) and assessWorktreeLiveness (line 571) returns protected at line 510 when any process cwd lies inside the worktree; a detached worktree has a null branch so the reflog grace path does not apply; the failure 'expected protected to be unmerged' therefore needs a live cwd inside the fixture, a lock or a protections row, and the log cannot say which. State plainly in the PR that this cause is inferred from code, not reproduced."; "A failing-first test in tests/tidy-command.test.ts injects a live-cwd set containing the detached fixture path through the new option and shows the verdict is protected with reason 'A running process has this worktree (or a directory inside it) as its current directory.'; it fails before the option exists."; "RunTidyOptions gains an optional liveProcessCwds?: () => Set<string> | null that defaults to the real liveProcessCwds, is used at both read sites (lines 258 and 307), is not exposed by the CLI, and changes no default behaviour; the detached-worktree test and its unreadable-head neighbour pass () => new Set() and the unmerged-count assertions include entry.reason in their failure message so a future flake names its cause."; "pnpm vitest run tests/tidy-command.test.ts --testTimeout 150000 passes, and only src/commands/tidy.ts and tests/tidy-command.test.ts change; the Session records the authority-path edit (src/commands/*) in the PR description.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-make-tidy-detached-worktree-test-hermetic-2026-11-14).

## 2026-11-15 — Agent Ask activate-rowan-supervisor-attention-proof-20261114

- **Did:** Activated prove-the-rowan-supervisor-attention-loop at prove-rowan-supervisor-attention-loop.
- **Result:** Operator-settled Plan transition. Previous Plan draft-an-inactive-batch-10-plan-of-three-verified-small-reliability-fixes-with keeps status complete with completion state preserved. Mark directly requested Nadia's proposed work be entered on the current Arcadia queue today. The previous Arcadia Plan is complete. This activation selects only prove-rowan-supervisor-attention-loop and keeps the existing cross-project queue order. It does not authorize managed production START, deployment, credential use or notification.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-15 — Completed arcadia/prove-rowan-supervisor-attention-loop

- **Did:** Completed Action arcadia/prove-rowan-supervisor-attention-loop from accepted evidence (Candidate c150ddfe79286ce66e38c9522686a9550a715b15).
- **Result:** Every declared acceptance criterion was accepted as met: "Canonical guidance documents Signal as the sole operator contact when assigned and accountable for monitoring and wakeups, with Rowan as the assigned Lead and owner of Action custody and worker coordination. Describe the direct Rowan variant used in PPN where Rowan is the sole contact, and Flynn as the bounded Momentum Keeper reporting through the supervising session. Verify that a disposable representative adopting Project fixture can discover this briefing and handoff procedure for Codex, Claude Code and OpenCode by filesystem discovery, and by a native host check only where the host can run one (Claude Code); name each native check not run (Codex, OpenCode), and any real adopting Project whose installed copy is stale, as a linked follow-up. State any unsupported host behavior."; "Use the existing attention and handoff mechanisms to demonstrate an attended round trip with two fictional workers. One submits a significant result and one submits an operator blocker with a ready action, consequence and evidence. Rowan receives and acknowledges both and relays exactly one actionable request (in the test workspace the presentation may be simulated). Then send one real test ping labelled [REHEARSAL] to the default operator channel, the operator's chosen test surface, and record its queue and presentation times. Record UTC source, acknowledgment, queue and presentation times, the measured latency and a 60-second attended rehearsal target, and label any end-to-end figure that combines the test-workspace round trip with the separate real ping as a composite of two runs. Keep routine progress out of the alert."; "A reproducible test or replay proves duplicate and stale events cannot repeat the operator request, undispatched or unacknowledged work remains visible as overdue, and a standby or successor cannot silently take custody or lose pending attention. Show whether an idle coordinator wakes in the installed host using actual evidence. If unavailable, deliver a clearly identified unattended capability gap with an exact reproduction and linked follow-up. Name any portion not observed live (for example a live Rowan-to-Rowan handoff with pending mail) as an unobserved portion with a linked follow-up."; "The evidence names the observed and simulated portions, the queue-admission receipt and any actual refusals or retries. Use synthetic inputs and scoped permissions throughout. Launch, merge, deployment, credentials, production activation, spending and operator messaging retain their independently applicable authority.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prove-rowan-supervisor-attention-loop-2026-11-15).

## 2026-11-15 — Agent Ask activate-plan-3-resume-20261114

- **Did:** Activated record-run-unattended-test-pins-20261113-part-3 at pin-dashboard-base-url.
- **Result:** Operator-settled Plan transition. Previous Plan prove-the-rowan-supervisor-attention-loop keeps status complete with completion state preserved. Signal 11's instruction on 2026-11-14 (relayed from its transcript 6c227f6b-bd31-45d1-9ff0-edc572715a8a) to prepare Plan 3's re-activation toward the next unattended START run, now that batch 9's START-card replay and park-Issue fixes and batch 10's reliability fixes have merged. Signal 11 verifies the operator's words under Decision 0229 before the tap, and the tap on the published runner action is the operator's own consent; this Ask only proposes. Activation grants no production START: production stays Off. Plan 3 Actions are test pins served serially.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-15 — Completed arcadia/pin-dashboard-base-url

- **Did:** Completed Action arcadia/pin-dashboard-base-url from accepted evidence (Candidate 972b558acd4311eeb3a7a9d91f4cc0498422e707).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-dashboard-base-url.test.ts is a new test file that imports dashboardBase from ../src/digests/report.js and asserts it returns 'https://arcadia.example' for '  https://arcadia.example/  ' and 'http://localhost:3000' for 'http://localhost:3000///'."; "The same test file asserts it returns null for an empty string, a whitespace-only string, 'ftp://arcadia.example', 'not a url', null and undefined."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-dashboard-base-url.test.ts, a new test file that imports only vitest and src/digests/report.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-dashboard-base-url-84e947b275b3).

## 2026-11-15 — Completed arcadia/pin-safe-text-collapse

- **Did:** Completed Action arcadia/pin-safe-text-collapse from accepted evidence (Candidate 46454391f7af64f2b86c6214c453f2fe6e9b014a).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-safe-text-collapse.test.ts is a new test file that imports safeText from ../src/decisions/nextSteps.js and asserts it returns an empty string for the number 42 and for null."; "The same test file asserts safeText of a string with a tab and runs of spaces between words and leading and trailing spaces returns the words separated by single spaces, and that safeText of 'abcdefghijklmnop' with a limit of 5 returns a string of length 5 that starts with 'abcd'."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-safe-text-collapse.test.ts, a new test file that imports only vitest and src/decisions/nextSteps.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-safe-text-collapse-88d832bc1420).

## 2026-11-15 — Completed arcadia/pin-design-is-date

- **Did:** Completed Action arcadia/pin-design-is-date from accepted evidence (Candidate 621284e693c16206bf2a055bcb2f271f4eeb0275).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-is-date.test.ts is a new test file that imports isDate from ../src/design/common.js and asserts it returns true for '2026-11-07' and '2028-02-29'."; "The same test file asserts it returns false for '2026-02-29', '2026-11-7', '2026-11-07T00:00:00Z', '2026-13-01' and the number 20261107."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-is-date.test.ts, a new test file that imports only vitest and src/design/common.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-is-date-eb433e419d1a).

## 2026-11-15 — Completed arcadia/pin-design-one-of

- **Did:** Completed Action arcadia/pin-design-one-of from accepted evidence (Candidate 4d31f0932e55777e9bef0db3136be429fec4e37d).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-one-of.test.ts is a new test file that imports oneOf from ../src/design/common.js and asserts it returns true for 'b' with the allowed list 'a' and 'b'."; "The same test file asserts it returns false for 'c', 'B' and an empty string against that list, and false for the number 1 and for undefined."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-one-of.test.ts, a new test file that imports only vitest and src/design/common.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-one-of-53c282c669db).

## 2026-11-15 — Completed arcadia/pin-design-text-value

- **Did:** Completed Action arcadia/pin-design-text-value from accepted evidence (Candidate e5883cb5717444d12e57ef7e08aeec4a0170a093).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-text-value.test.ts is a new test file that imports text from ../src/design/common.js and asserts it returns a string with content unchanged, including its surrounding spaces."; "The same test file asserts it returns null for an empty string, a whitespace-only string, null, undefined and the number 3."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-text-value.test.ts, a new test file that imports only vitest and src/design/common.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-text-value-d0e9a64bf9cb).

## 2026-11-15 — Completed arcadia/pin-design-list-items

- **Did:** Completed Action arcadia/pin-design-list-items from accepted evidence (Candidate 4e3d2e71a01cf904a8f04fa69c0b702cb011f061).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-list-items.test.ts is a new test file that imports items from ../src/design/common.js and asserts it returns the same array object it was given."; "The same test file asserts it returns an empty array for null, undefined, the string 'text', the number 4 and an object with a length property."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-list-items.test.ts, a new test file that imports only vitest and src/design/common.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-list-items-20b023c1c296).

## 2026-11-15 — Completed arcadia/pin-design-is-object

- **Did:** Completed Action arcadia/pin-design-is-object from accepted evidence (Candidate f7a8adea7f70869307686a5f1e05f74860da1259).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-is-object.test.ts is a new test file that imports isObj from ../src/design/common.js and asserts it returns true for a plain object with one field."; "The same test file asserts it returns false for null, undefined, an empty array, an array of one string, a string, the number 1 and the boolean true."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-is-object.test.ts, a new test file that imports only vitest and src/design/common.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-is-object-561f1db8cdf0).

## 2026-11-15 — Completed arcadia/pin-design-require-text

- **Did:** Completed Action arcadia/pin-design-require-text from accepted evidence (Candidate 83505c33e101fc4d36339140c2f7c7aef24e9b4a).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-require-text.test.ts is a new test file that imports Findings and requireText from ../src/design/common.js and asserts that requireText returns '  x ' unchanged and records no problem for it."; "The same test file asserts that for whitespace-only text it returns null and records exactly one problem reading 'plan: title is required and must not be blank.', and that a non-string value also returns null with one problem recorded."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-require-text.test.ts, a new test file that imports only vitest and src/design/common.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-require-text-cdd6cf8b710b).

## 2026-11-15 — Completed arcadia/pin-design-require-enum

- **Did:** Completed Action arcadia/pin-design-require-enum from accepted evidence (Candidate 55283e6aa38396dd2468bd7db233b068acb49b75).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-require-enum.test.ts is a new test file that imports Findings and requireEnum from ../src/design/common.js and asserts that requireEnum returns 'b' for 'b' in the allowed list 'a' and 'b' and records no problem."; "The same test file asserts that for 'c' it returns null and records exactly one problem reading 'plan: status must be one of a, b.', and that for undefined it returns null and records the same problem with the words (missing) before the final period."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-require-enum.test.ts, a new test file that imports only vitest and src/design/common.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-require-enum-ed2a62f4987a).

## 2026-11-15 — Completed arcadia/pin-urgency-level-thresholds

- **Did:** Completed Action arcadia/pin-urgency-level-thresholds from accepted evidence (Candidate fc266213338a36b8fb8eb2e8e62c58c9bb1edb16).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-urgency-level-thresholds.test.ts is a new test file that imports urgencyLevelForScore from ../src/orientation/urgency.js and asserts it returns 'critical' for 0.75 and 1, 'attention' for 0.74 and 0.4, and 'quiet' for 0.39 and 0."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-urgency-level-thresholds.test.ts, a new test file that imports only vitest and src/orientation/urgency.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-urgency-level-thresholds-bb9a599f272e).

## 2026-11-15 — Completed arcadia/pin-coding-agent-label-fallback

- **Did:** Completed Action arcadia/pin-coding-agent-label-fallback from accepted evidence (Candidate b99985b99a08711794bce9a6da65ac6da7b1e071).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-coding-agent-label-fallback.test.ts is a new test file that imports codingAgentLabel from ../src/codingAgents/adapters.js and asserts it returns the profile name 'Custom profile' for a profile whose provider is 'not-a-real-provider'."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-coding-agent-label-fallback.test.ts, a new test file that imports only vitest and src/codingAgents/adapters.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-coding-agent-label-fallback-852e6b924434).

## 2026-11-15 — Completed arcadia/pin-days-until-due

- **Did:** Completed Action arcadia/pin-days-until-due from accepted evidence (Candidate d426eac9542f0f0fa025234043f8014dc0bad0cd).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-days-until-due.test.ts is a new test file that imports daysUntilDue from ../src/orientation/staleness.js and asserts it returns 3 for an entry due 2026-11-10T00:00:00.000Z when now is 2026-11-07T00:00:00.000Z, and -2 for an entry due 2026-11-07T00:00:00.000Z when now is 2026-11-09T00:00:00.000Z."; "The same test file asserts it returns undefined for an entry without a due instant."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-days-until-due.test.ts, a new test file that imports only vitest and src/orientation/staleness.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-days-until-due-2668c210d720).

## 2026-11-15 — Completed arcadia/pin-leak-unverifiable-reason

- **Did:** Completed Action arcadia/pin-leak-unverifiable-reason from accepted evidence (Candidate e72556607e4daf30e391621e145470ddf5171f3a).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-leak-unverifiable-reason.test.ts is a new test file that imports unverifiableReason from ../src/workspace/leakCheck.js and asserts it returns null when no snapshot records a live workspace error, including when it is called with no snapshots."; "The same test file asserts that with snapshots whose live workspace errors are 'boom' and 'late' it returns the text 'live workspace /w/live was not observed: boom' for the first errored snapshot, and that an unset path is named as (none) in the same wording."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-leak-unverifiable-reason.test.ts, a new test file that imports only vitest and src/workspace/leakCheck.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-leak-unverifiable-reason-9f330827ed3c).

## 2026-11-15 — Completed arcadia/pin-model-tier-of

- **Did:** Completed Action arcadia/pin-model-tier-of from accepted evidence (Candidate f638c2d343f14866991360afe960b6476e41de65).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-model-tier-of.test.ts is a new test file that imports tierOfModel from ../src/codingAgents/modelTiers.js and asserts that, with a registry binding claude to model-light, model-standard and model-heavy in the light, standard and heavy tiers, it returns 'standard' for model-standard."; "The same test file asserts it returns null for model-unknown with agent claude, and null for model-light with agent codex."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-model-tier-of.test.ts, a new test file that imports only vitest and src/codingAgents/modelTiers.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-model-tier-of-39a3d7ba352e).

## 2026-11-15 — Agent Ask activate-standing-autonomy-20261115b

- **Did:** Activated draft-an-inactive-plan-of-five-bounded-actions-that-replace-the-daily-start at decide-standing-start-grant.
- **Result:** Operator-settled Plan transition. Previous Plan record-run-unattended-test-pins-20261113-part-3 keeps status complete with completion state preserved. Operator order, 2026-11-15 about 12:50 PM PST (relayed by Signal 12 from its transcript 9e11e0ee-1924-478f-b8a6-4efd537a92dc): 'Yes, autonomy first', so the standing-autonomy Plan runs before the host-the-coordinators Plan. Signal verifies the operator's words under Decision 0229 before the tap, and the tap on the published runner action is the operator's own consent; this Ask only proposes. Activation grants no production START and answers no Decision: production stays Off. Action 1 submits the standing-grant Decision (Decision 0241, since answered E on 2026-11-15 and merged in #2728); the option E grant is not live until the card-integrity Actions are built. Supersedes the stale card activate-standing-autonomy-20261115, which named five Actions.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-16 — Completed arcadia/decide-standing-start-grant

- **Did:** Completed Action arcadia/decide-standing-start-grant from accepted evidence (Candidate 80220d515fdecab920fa5b49565f17f1c1663923).
- **Result:** Every declared acceptance criterion was accepted as met: "A decision-intent Agent Ask is submitted whose question is: 'May one standing START grant replace the daily approval of Decision 0173, so that unattended production on the Plan you chose continues without a daily press or your words in any chat?'"; "The Ask records option 'A. Standing grant for each Plan you choose' (recommended) with this consequence: 'You press one standing-grant card on /actions. It has no 24-hour end. It covers the Plan you activated and each later Plan you choose in your own verified words (Decisions 0229 and 0232). Arcadia then mints and presses every successor START card itself at concurrency one, up to 12 Actions per card, with no words in any chat. After a clean batch the per-card check is the deterministic replay and preflight; an independent pre-mortem is required only after a failed batch. It ends on your STOP card, your own Off, a revoke card or a refused host permission. You are still asked for: choosing or activating a Plan, every Decision, a merge that carries a Decision or changes authority, spend, credentials, paid fallback, deploy or publish, and a second failed batch on the same cause. Risk: a wrongly prepared card runs before you see it, bounded by concurrency one, exact-head review before every worker merge and the failed-batch stop of Decisions 0181 and 0187. No Constitution change. The AGENTS.md line Production stays Off pending separate START approval is reworded to name this grant as that approval.'"; "The Ask records option 'B. Standing grant across Plans' with this consequence: 'Everything in A, and when a Plan completes Rowan activates the next accepted draft Plan in recorded order. No touch between Plans. You no longer choose what runs next; you are told afterwards.'"; "The Ask records option 'C. Weekly grant' with this consequence: 'Decision 0173 stays as it is except that one press lasts 7 days instead of 24 hours, and Rowan presses under the receipt without your words. One press a week. Smallest change. Every card still waits for a live Rowan and an independent pre-mortem, so a gap between batches can still wait on a session.'"; "The Ask records option 'D. Keep the daily grant, fix the defects only' with this consequence: 'One press a day stays. Rowan stops asking for words in its chat and a malformed Off id no longer ends your day. The daily press and the overnight wait remain.'"; "The Decision record on main shows no answer written by an agent, and this Action reports blocked, not complete, until the operator's answer is recorded.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-decide-standing-start-grant-20261115).

## 2026-11-16 — Completed arcadia/guard-rowan-off-request-id

- **Did:** Completed Action arcadia/guard-rowan-off-request-id from accepted evidence (Candidate 583e1ea26a9ea4e566c6d9a43f4471e5e9591175).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm in code before editing that `arcadia production deactivate` accepts request id `.-x` and that line 441 of startRunDayGrant.ts refuses the day for it; if either premise is false, stop and report."; "A failing-first test shows `arcadia production deactivate --request-id .-plan3-pins-13-15-complete-20261115` exits non-zero with a named refusal code and leaves the policy revision unchanged."; "A test shows `arcadia production deactivate --rowan-off plan3-pins-13-15-complete-20261115` records the request id `rowan-off-plan3-pins-13-15-complete-20261115`, and that the day-grant check accepts that Off without DAY_ENDED_BY_OPERATOR."; "A test shows an operator STOP card press and a `dashboard-toggle-*` Off still end the day with DAY_ENDED_BY_OPERATOR."; "docs/agent-guidance/operator-actions.md names `--rowan-off <slug>` as the only route for Rowan's Off, and docs/notes-to-self.md records that `rg -r` is --replace and printed the pattern as `^.-`."; "Focused vitest for the touched suites, lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-guard-rowan-off-request-id-b0c87a1dcb33).

## 2026-11-16 — Completed arcadia/verify-standing-grant-receipt

- **Did:** Completed Action arcadia/verify-standing-grant-receipt from accepted evidence (Candidate 0340d377f29ce55e4ac49d48a2a1931f5058b027).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows a START card pinned from a standing-grant receipt pressed 30 days earlier passes the grant check, while the same card pinned from a day-grant receipt older than 24 hours is still refused."; "A test shows the standing-grant check refuses when the Decision found by its slug is unanswered or answered C or D on the pinned main, and passes when it is answered A, B or E, with a refusal code that names the Decision."; "A test shows the standing-grant press is refused unless it comes from the /actions page at a non-loopback address with no delegated marker, the same proof the day grant requires."; "A test shows an operator STOP card press, an operator-issued Off and a press of the revoke card each end the grant, and that an Off whose request id matches rowan-off does not."; "A test shows the check refuses a card whose Plan differs from the Plan recorded as the operator's choice, and a card with concurrency other than 1."; "`arcadia start-run grant-status --json` exists, mutates nothing, and reports the fields `open`, `plan`, `approvalRun`, `endedBy`, shown by a test."; "The failed-batch rules of Decisions 0181 and 0187 and the two re-press limit apply unchanged under a standing grant, shown by the existing day-grant tests run against a standing receipt.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-verify-standing-grant-receipt-327ca5dcc54d).

## 2026-11-16 — Completed arcadia/read-the-grant-in-rowan-and-signal-guidance

- **Did:** Completed Action arcadia/read-the-grant-in-rowan-and-signal-guidance from accepted evidence (Candidate 4c99370f57d37a111417622dfe0461751d44c3b7).
- **Result:** Every declared acceptance criterion was accepted as met: "The Signal and release-manager skills state that press authority is read from `arcadia start-run grant-status` and from no chat message, and the copies under .agents/skills and .claude/skills contain identical text, shown by a byte comparison."; "A checked-in start-prompt template for Rowan and for Signal exists, contains no blanket ban on pressing START, and tells the session to read grant-status at start; a repository check fails when a skill or template contains the phrase 'never press START'."; "The Signal skill lists the real-time ping causes as exactly these: a Decision to answer, a Plan to choose, a merge that carries a Decision or changes authority, a spend or credential step, a second failed batch on one cause, a refused press, and an ended grant; every other event is recorded for the digest."; "A test shows that with a standing grant open the events card ready, batch complete and successor pressed send 0 real-time pings, and that a refused press sends one."; "docs/agents-context.md names the standing grant as the separate START approval and AGENTS.md is regenerated from it, with the instruction-budget check passing; this edit is made only after the operator's answer is A, B or E (E was recorded for Decision 0241 on 2026-11-15)."; "The pull request is labelled as changing what agents are authorized to do, and its description lists each changed authority sentence beside the Decision option that permits it.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-read-the-grant-in-rowan-and-signal-guidance-07b1ea8a60df).

## 2026-11-16 — Completed arcadia/derive-start-card-from-main

- **Did:** Completed Action arcadia/derive-start-card-from-main from accepted evidence (Candidate d36ce511d9b8ea9032e877b6649023bf37b6255a).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows `arcadia start-run derive --json` accepts no option for Plan, Actions, Action count, provider, concurrency, expiry, cause, Decision or card id, and exits non-zero with a named refusal when any such option is passed."; "A test shows the derived Plan is the Plan the open standing-grant receipt and the approved work queue name, and the derived Actions are exactly the first unfinished ready Actions of that Plan at the top of the governed queue in queue order, at most 12, stopping before the first Action that is not ready."; "A test shows two derivations from the same main revision, queue revision, production revision and epoch, receipt set and clock minute are byte-identical, and that the card id is a function of those inputs."; "A test shows the card lifetime is a single exported constant of 10 minutes and the previous-press block is read from the production record (clean batch, failed attempt or no session) with no free-text field."; "A test shows the derived reviewed manifest holds the sha256 of the derived launcher, descriptor and executor, and that the derived descriptor passes validateStartRunPins and validateDescriptor unchanged."; "A property test over at least 200 generated Plan and queue fixtures shows every derived card pins only open Actions of the receipt's Plan, in queue order, with concurrency 1 and provider claude-code-cli, or derives nothing and reports one named reason."; "The command mutates nothing: a test shows the library, the workspace database and the checkout are byte-identical before and after it runs."; "Focused vitest for the touched suites, lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-derive-start-card-from-main-657e3b2c2339).

## 2026-11-17 — Completed arcadia/refuse-press-unless-card-rederives

- **Did:** Completed Action arcadia/refuse-press-unless-card-rederives from accepted evidence (Candidate 91bbd21248ebed21c5d85b8dd7e85ce5b3b24634).
- **Result:** Every declared acceptance criterion was accepted as met: "A mutation test changes each key of START_RUN_KEYS, the delegation block, expires_at, the title and the launcher in turn on an otherwise derived card, and every one of those presses exits non-zero with the refusal code CARD_NOT_DERIVED before any mutation, naming the differing field."; "A test shows a derived card is refused with CARD_NOT_DERIVED after origin main, the queue revision, the production revision or the receipt set changes between derivation and press, and that no allowance is consumed."; "A test shows the comparison runs in P0 and again in P3 before the consumed marker is written, and that a card swapped between the two is refused at P3."; "A test shows a card that names the standing-grant Decision in its delegation block but was not produced by the deriver (hand-written manifest, extra planActivation block, or a narrower Action list) is refused."; "A test shows operator-pressed cards under Decisions 0156 and 0157 and day-grant cards under Decision 0173 behave exactly as before."; "The delegated press route refuses a standing-grant press whose card id is not the id the deriver returns for the current state, shown by a test."; "The PR description lists every authority-path edit, and focused vitest, the start-run shell suites, lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-refuse-press-unless-card-rederives-5da1008422e6).

## 2026-11-17 — Completed arcadia/bind-replay-and-authority-scope-to-the-derived-card

- **Did:** Completed Action arcadia/bind-replay-and-authority-scope-to-the-derived-card from accepted evidence (Candidate 604e6ede24971695036a57ca8e472fc1d7bc533d).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows production-replay --card writes a receipt carrying the card descriptor's sha256, reviewedRevision, queue revision, production revision and epoch, and one predicted outcome per pinned Action."; "A test shows a standing-grant press is refused with REPLAY_REQUIRED when no such receipt exists, with REPLAY_MISMATCH when any of those five values differs from the card, and with REPLAY_PREDICTS_NO_LAUNCH when any pinned Action's predicted outcome is not a launch."; "A test shows the replay builds its activation through the same function the executor's P6 uses for scope, provider, transitions, concurrency and grant hours, so the two cannot be given different inputs; a fixture that changes one of them in only one place fails the test."; "A test shows the deriver ends the card before the first Action whose `decisions` names an unanswered Decision or whose `references` include a path classifyAuthorityPaths classifies, records that Action as one operator item, and derives nothing when that Action is first in the queue."; "A test shows the worker-merge authority gate of candidateChangeGate is unchanged, so an Action that touches an authority path it did not declare is still held at merge."; "docs/agent-guidance/operator-actions.md states that a replay receipt is a prediction bound to one card, not proof of the run's result."; "Focused vitest for the touched suites, lint and tsc pass.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-bind-replay-and-authority-scope-to-the-derived-card-e0ce62bd0c07).

## 2026-11-17 — Completed arcadia/press-successor-cards-from-the-host-timer

- **Did:** Completed Action arcadia/press-successor-cards-from-the-host-timer from accepted evidence (Candidate e6f6f3b1872a5e7614561a9bcae8721590380bd3).
- **Result:** Every declared acceptance criterion was accepted as met: "A fixture test shows two consecutive batches on one Plan run to scope complete with exactly 1 operator press recorded, the standing grant, and both START presses recorded as delegated."; "A test shows the timer step mints a card for the next unfinished Actions in queue order, at most 12, and presses it in the same run, so the library never holds a delegated card older than 10 minutes unpressed."; "A test shows the step presses only when production is Off, the previous batch reads clean, main's required checks are green and no card hold exists, and otherwise records one named skip reason and presses nothing."; "A test shows that after a clean batch the card's manifest carries the replay receipt as its pre-press check and the press passes, while after a failed batch the press is refused until an independent pre-mortem pointer and a merged fix for the named cause are recorded."; "A test shows a refused press sends exactly one operator ping naming the refusal code, ends the step for that grant, and a replay of the step adds no second press and no second ping."; "A test shows the step issues the Off at scope complete through the rowan-off route and that this Off does not end the grant."; "The step runs from the existing timer, never inside an agent session, and the PR description lists every authority-path edit.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-press-successor-cards-from-the-host-timer-9b67fb6d173e).

## 2026-11-17 — Completed arcadia/prove-card-integrity-against-recorded-defects

- **Did:** Completed Action arcadia/prove-card-integrity-against-recorded-defects from accepted evidence (Candidate a514685735ad74b801aa87168828526ff38c7c69).
- **Result:** Every declared acceptance criterion was accepted as met: "A test named for each recorded defect passes: a card minted and left 8 hours cannot exist because derivation and press are one step with a 10-minute lifetime; an Off with request id `.-plan3-pins-13-15-complete-20261115` is refused; a card with a hand-edited pin is refused with CARD_NOT_DERIVED; a standing-grant press after a clean batch needs no hand-written pre-mortem pointer and after a failed batch is refused without one."; "A repository check fails when the deriver's exported function gains a parameter outside the fixed input set (main revision, Plan frontmatter, queue, production policy, receipts, clock) or when START_RUN_KEYS gains a key the deriver does not compute."; "A test shows classifyAuthorityPaths classifies the deriver module, scripts/start-run.sh, src/operatorActions/startRunPins.ts and scripts/production-replay.ts, so a change to any of them cannot merge on a worker merge."; "docs/agent-guidance/operator-actions.md lists the residual risks with their bounds: the content of an approved Plan (the operator's queue approval and exact-head review before every merge), a defect in the deriver or executor (this suite, the property test and the operator-held merge of those files), a run that differs from its replay (concurrency one and the failed-batch stop of Decisions 0181 and 0187), and a host or credential fault (preflight P2 and P4)."; "The guidance states that operator-pressed cards under Decisions 0156 and 0157 are still prepared by an agent and reviewed before the operator presses them."; "Focused vitest for the touched suites, lint and tsc pass.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-prove-card-integrity-against-recorded-defects-19c028b1c596).

## 2026-11-18 — Agent Ask activate-keep-the-loop-alive-plan-f-20261117b

- **Did:** Activated draft-an-inactive-plan-of-five-bounded-actions-that-keep-unattended-production at retry-successor-press-when-main-moves.
- **Result:** Operator-settled Plan transition. Previous Plan draft-an-inactive-plan-of-five-bounded-actions-that-replace-the-daily-start keeps status complete with completion state preserved. Operator order, 2026-11-17 (relayed by Signal 13 from Ellis's chat today): Plan F first, then Plan G, then the host-the-coordinators Plan; only Plan F is activated here. Signal verifies the operator's words under Decision 0229 before the tap, and the tap on the published runner action is the operator's own consent; this Ask only proposes. Activation grants no production START and answers no Decision: production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status).
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-18 — Completed arcadia/retry-successor-press-when-main-moves

- **Did:** Completed Action arcadia/retry-successor-press-when-main-moves from accepted evidence (Candidate 914e0fb023f560c7a3b201d794951f1231208f88).
- **Result:** Every declared acceptance criterion was accepted as met: "A failing-first test shows that a main move between derive and press retires the card with a receipt naming the old and new main revisions, does not end the step, and leads to a fresh derivation at the new main on a later tick."; "A refusal (origin-moved, or CARD_NOT_DERIVED at replay, preflight or press) is retryable only when the card's pinned main revision differs from origin main read at the failing check. A CARD_NOT_DERIVED with an unchanged main (for example a differing field or NO_READY_ACTIONS) keeps today's sticky end; tests cover both cases."; "Consecutive main-moved retries are bounded by a named constant. Exceeding it ends the step with exactly one ping naming the cause; a test covers both sides of the bound."; "Every other refusal code keeps today's sticky behavior, shown by the existing successor-press tests passing unchanged."; "A derived card's lifetime is at least the replay timeout plus the preflight timeout, enforced by a test that fails if either constant changes without the other."; "The freeze guidance (rehearsal-freeze-window.md and operator-actions.md) states the retry bound's value and says that while a standing grant is open a merge to main voids nothing and delays the next press by at most that many derivations, after which the step ends with one ping. The work merge-check message stops telling the operator not to merge for a timer-derived card.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-retry-successor-press-when-main-moves-73b81bde0aac).

## 2026-11-18 — Completed arcadia/repair-mechanical-check-failures-deterministically

- **Did:** Completed Action arcadia/repair-mechanical-check-failures-deterministically from accepted evidence (Candidate f200aae707aeb9df82ce793dcfe48f030ab5908d).
- **Result:** Every declared acceptance criterion was accepted as met: "A pure classifier maps a failing required check's log to one of: lint-autofixable, guidance-fingerprint, stale-current-action, or unknown. Fixture tests use the recorded failures of #2752, #2758, #2765 and #2766 and classify each one correctly."; "For each known class the repair runs only that class's existing generator, never a hand edit: eslint --fix limited to the candidate's changed files, the fingerprint generator for guidance documents the candidate itself changed, and the governed pointer advance. A test shows a fingerprint is never refreshed for a document outside the candidate's diff."; "The repaired head is production-owned: the worker reviews it afresh as a new head and the candidate does not enter review_head_moved. A test covers a repair push following a recorded verdict."; "Repair is bounded to one deterministic round per candidate head. An unknown class or a still-red check after the round hands off to the bounded repair Session of the next Action and never loops; tests show both."; "The alert for a repaired or handed-off candidate fires at most once per episode. A test shows the repair_gated and repair_budget_repeat alerts do not re-fire every tick, against the recorded 139,735-repeat case."; "Preview proposal agentask_abd3a5e65938083517 is recorded as absorbed by this Action and the next, with its receipt id cited in this Action's completion evidence.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-repair-mechanical-check-failures-deterministically-7fac0bc3ee10).

## 2026-11-18 — Agent Ask rowan21-log-correct-repair-mechanical-completion-20261118

- **Did:** Correction: the 2026-11-18 completion entry for arcadia/repair-mechanical-check-failures-deterministically (Agent Ask auto-settle-arcadia-repair-mechanical-check-failures-deterministically-7fac0bc3ee10) overstated it. That Action delivered only the tested library src/production/mechanicalRepair.ts at c7d7fba5f; its wiring into the tick, review and alert path, the alert dedup and the absorption receipt are carried by arcadia/wire-mechanical-repair-into-production. The earlier entry is not rewritten. Plan F amendment ellis-amend-plan-f-six-bugs-and-2777-20261117e-alt2 narrowed the Action's next_action and acceptance to what shipped; its title still states the original wider scope because settlement does not rewrite an existing Action's title.
- **Result:** Acceptance criterion 3 of the operator-approved amendment e-alt2 (sha256 dbda157d6095885d24c9942f56dc55c9bda2ceb160d7d594d9b33a22de8cbd76, operator's B via Signal 14 on 2026-11-17) requires this correction in MISSION_LOG.md, but a Plan-amendment settlement writes no log entry, so it is recorded by this log Ask. Independent review of the settlement found the gap. This Ask grants nothing.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-18 — Completed arcadia/run-successor-press-from-a-current-timer-release

- **Did:** Completed Action arcadia/run-successor-press-from-a-current-timer-release from accepted evidence (Candidate 5bb495f19951f9478c250bd577fec880bb825972).
- **Result:** Every declared acceptance criterion was accepted as met: "A test of the liveness step's generated plist shows its ProgramArguments contain production liveness-check and --successor-press, and no other checked-in source writes the liveness plist."; "The step refuses to point the timer at a release that does not contain the successor-press retry (commit ddfae2b62 or a descendant), naming the release and the missing commit; a test covers refusal and acceptance."; "The step installs only while production is Off, refusing with a named reason otherwise; a test covers both states."; "docs/agent-guidance/operator-actions.md describes the timer's flag and release exactly as the step sets them, and states that no standing-grant press is expected until the live proof Action is done."; "Proposal agentask_2a475e6ceff828199d is recorded as absorbed by this Action and the next, with its receipt id cited in this Action's completion evidence.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-run-successor-press-from-a-current-timer-release-0f512640e40a).

## 2026-11-18 — Completed arcadia/refuse-agent-merges-while-a-card-is-pinned

- **Did:** Completed Action arcadia/refuse-agent-merges-while-a-card-is-pinned from accepted evidence (Candidate e15d43e1dd426d16ecf3134e04770e7f437531c2).
- **Result:** Every declared acceptance criterion was accepted as met: "With a per-run START or activation card pinned and unpressed, an agent merge of an unrelated PR through each Arcadia merge path (the worker merge, the batch-merge card script, and the merge step the nightshift and arcadia-signal skills call, which Momentum Keeper sessions also follow) fails with 'merge freeze: card <id> pinned to <sha>', and the card survives; tests cover each path."; "The freeze lifts on press, expiry or Off, and a merge the run itself makes is never refused; tests cover each."; "A timer-derived standing-grant card and a running batch do not freeze merges (they re-derive or tolerate a forward main move); tests show both."; "An explicit operator override, recorded with a receipt naming the card and the PR, lets one merge through; nothing in this Action blocks the operator's own GitHub merges or changes branch protection, and the guidance says so with a revival trigger: an agent merge that bypasses the gate and voids a card."; "The nightshift and arcadia-signal skills, and the Momentum Keeper brief in docs/agent-guidance/session-roles-and-briefs.md, call the gate before any merge. Each skill keeps one SKILL.md source, discoverable at the .agents/skills and .claude/skills paths for Codex, Claude Code and OpenCode; a skill check covers all three discovery paths.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-refuse-agent-merges-while-a-card-is-pinned-d75fd7dd8c6b).

## 2026-11-18 — Completed arcadia/prove-the-timer-runs-the-successor-press-live

- **Did:** Completed Action arcadia/prove-the-timer-runs-the-successor-press-live from accepted evidence (Candidate ed90b16de552decb8e0f8e6d014dffbceca8c7bf).
- **Result:** Every declared acceptance criterion was accepted as met: "With production Off, the services.sh liveness step from the merged build Action is run once on the live host, and its output is saved as a receipt."; "plutil -p of the liveness plist shows --successor-press, and the release it names contains commit ddfae2b62 (git merge-base --is-ancestor), both saved in the receipt."; "One liveness tick after the install logs the successor step's named skip (GRANT_NOT_OPEN while no standing grant is open), proving the installed job runs the step; the log line is saved in the receipt."; "Issue #2778 is closed citing the receipt.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-prove-the-timer-runs-the-successor-press-live-20261118).

## 2026-11-19 — Completed arcadia/launch-past-a-merged-handoff

- **Did:** Completed Action arcadia/launch-past-a-merged-handoff from accepted evidence (Candidate 322e346eb4d8f606dc5d744dce0310682b8055c9).
- **Result:** Every declared acceptance criterion was accepted as met: "A test with an incomplete_resumable handoff for Action A whose branch is an ancestor of, or patch-equivalent to, the base, with its worktree still present, shows preparing Action B succeeds and the handoff is superseded through the existing supersede path with a receipt naming the merge evidence."; "A control test with an unmerged branch and its worktree present still refuses with today's message."; "Patch equivalence is decided deterministically from git (ancestry or patch-id), and a test covers a merge-commit and a squash-merged branch.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-launch-past-a-merged-handoff-fed4ee348532).

## 2026-11-19 — Completed arcadia/supersede-an-older-pending-completion-ask

- **Did:** Completed Action arcadia/supersede-an-older-pending-completion-ask from accepted evidence (Candidate fb21dc4414636f0cca5dfa18925638ff2e5066e6).
- **Result:** Every declared acceptance criterion was accepted as met: "A test with two pending complete proposals for one Action, the older failing criteria and the newer clean, shows auto-settle settles the newer, records the older as superseded with a receipt, and the Action no longer reads operator_gate_pending."; "A control test with a single pending complete Ask that fails criteria still gates the Action exactly as today."; "Asks that open or carry a Decision, and non-completion intents, are never superseded by this rule; a test shows both."; "#2786 is cited in the PR and updated with the merged change.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-supersede-an-older-pending-completion-ask-e1146162af36).

## 2026-11-19 — Completed arcadia/treat-fingerprint-fold-ins-as-governance-records

- **Did:** Completed Action arcadia/treat-fingerprint-fold-ins-as-governance-records from accepted evidence (Candidate ad1e21f8cc9b8a28a9acbeed0b11f26eece65039).
- **Result:** Every declared acceptance criterion was accepted as met: "GOVERNANCE_RECORD_PATHS includes docs/agent-guidance/fingerprints.json, and a test shows a commit that changes only that file after the candidate revision settles cleanly."; "A test shows a commit that changes any guidance document, or fingerprints.json together with any other non-record path, still returns AUTO_SETTLE_REVISION_CHANGED."; "The worker still reviews and merges only at the exact final head; the existing independent-review tests pass unchanged.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-treat-fingerprint-fold-ins-as-governance-records-3e38bb0d032b).

## 2026-11-19 — Completed arcadia/add-a-guidance-refresh-command

- **Did:** Completed Action arcadia/add-a-guidance-refresh-command from accepted evidence (Candidate 7f1e8439429117f301cf866496d94d5779f3e33e).
- **Result:** Every declared acceptance criterion was accepted as met: "`pnpm guidance:refresh [<doc>...]` rewrites only the fingerprints of the named stale documents (or all stale ones with no argument), using the fingerprint function that check:agent-guidance uses; a test shows its output then passes check:agent-guidance."; "It reuses that function and the refresh logic of src/production/mechanicalRepair.ts (refreshCandidateGuidanceFingerprints) rather than a second implementation; a test or code reference shows the shared function."; "It changes nothing when no fingerprint is stale and exits zero; a test covers it.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-add-a-guidance-refresh-command-a17d54c1a89b).

## 2026-11-19 — Completed arcadia/inspect-stale-completion-candidate-revision

- **Did:** Completed Action arcadia/inspect-stale-completion-candidate-revision from accepted evidence (Candidate 723e5078e989fad201b95c3e5468727fa48512f8).
- **Result:** Every declared acceptance criterion was accepted as met: "A fixture replays #2777's sequence (auto-settle at the preserved candidate, then a fix commit, then merge) and shows which revision the completion record names."; "If the record names a pre-fix head, a failing-first test then passes with the completion record naming the merged head, or with a recorded refresh when the head moves; otherwise the finding and the fixture are recorded in docs/notes-to-self.md and no code changes."; "Either outcome is cited on a new or existing Issue.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-inspect-stale-completion-candidate-revision-1a427caa3e07).

## 2026-11-19 — Completed arcadia/correct-usage-refresh-and-assert-capacity-freshness

- **Did:** Completed Action arcadia/correct-usage-refresh-and-assert-capacity-freshness from accepted evidence (Candidate 5b90a91f860b71d103311cbcc581a6dab3105b7e).
- **Result:** Every declared acceptance criterion was accepted as met: "docs/managed-production-readiness.md no longer says the worker never refreshes Claude usage before admission, and cites src/commands/worker.ts preAdmission (refreshClaudeUsageBeforeAdmission)."; "The START press runbook in docs/agent-guidance/operator-actions.md gains one post-activation step: confirm the worker's Claude usage reading is newer than the press time, naming the command that shows it, and what to do when it is not."; "Guidance fingerprints and instruction caps pass check:agent-guidance after the edit.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-correct-usage-refresh-and-assert-capacity-freshness-c1a1c3ace0c8).

## 2026-11-19 — Completed arcadia/add-a-pre-pr-check-that-mirrors-ci

- **Did:** Completed Action arcadia/add-a-pre-pr-check-that-mirrors-ci from accepted evidence (Candidate 4bf84ad5931ee8d80cffc2f49f84ff7fce3fb767).
- **Result:** Every declared acceptance criterion was accepted as met: "scripts/pre-pr.ts and a package.json "pre-pr" script run, in order and stopping at the first failure: check:agent-guidance (fingerprints and the bootstrap and default-loading instruction caps), eslint on the files changed against origin/main, tsc --noEmit, tests/authority-classifier-coverage.test.ts, check:operator-scripts, check:plan-close-outs and check:frozen-records."; "Each failure prints one fix line: `pnpm guidance:refresh <doc>` for a stale fingerprint; the cap, the measured bytes and the file for an instruction-cap overflow; `pnpm exec eslint --fix <files>` for auto-fixable lint; file:line for type errors; and, for a new src file missing from src/decisions/batchMerge.ts, the file and a most-restrictive classification entry to add."; "tests/pre-pr.test.ts builds a temporary repository fixture with an edited guidance document and an unclassified new src file. pre-pr fails naming both with their fix commands, and after applying those commands it passes."; "The recorded failures of #2752 (lint), #2766 (guidance fingerprint) and #2744 (classification) each reproduce as a pre-pr failure with the correct fix line, shown by fixtures.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-add-a-pre-pr-check-that-mirrors-ci-a83d02965eb2).

## 2026-11-19 — Completed arcadia/require-pre-pr-before-every-pull-request

- **Did:** Completed Action arcadia/require-pre-pr-before-every-pull-request from accepted evidence (Candidate fe3e5df8dd9462ba4aa74c4a7d617648b5fc65c4).
- **Result:** Every declared acceptance criterion was accepted as met: "The build Session brief composed for a production candidate contains one line requiring `pnpm pre-pr` before opening or pushing a PR; a test asserts the line in a composed brief."; "docs/agent-guidance/pull-requests.md gains a criterion requiring a passing `pnpm pre-pr` with its output cited in the PR description, and its index entry and fingerprint are refreshed with `pnpm guidance:refresh`; check:agent-guidance, including the bootstrap cap, passes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-require-pre-pr-before-every-pull-request-rowan24-two-criteria-b).

## 2026-11-19 — Completed arcadia/derive-by-change-not-reference

- **Did:** Completed Action arcadia/derive-by-change-not-reference from accepted evidence (Candidate e6c9485f0855412ebc82a1151543180b9f31f73a).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows an Action whose references name operator_authority or production_policy paths is derived, and an Action citing an unanswered Decision still stops the card."; "The merge-time diff gate (candidateChangeGate and workerMerge authority_adjacent) is unchanged; its existing tests pass."; "The card-integrity suite from prove-card-integrity-against-recorded-defects still passes.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-derive-by-change-not-reference-bc39151077fd).

## 2026-11-19 — Completed arcadia/define-the-gate-set

- **Did:** Completed Action arcadia/define-the-gate-set from accepted evidence (Candidate ecdc915bd891a1e0d9e38e4d35b307c72d2ab139).
- **Result:** Every declared acceptance criterion was accepted as met: "A checked-in list names: workerMerge, independentReview, batchMerge, startRunDerive, autoSettleBeforeDispatch, candidateChangeGate, mechanicalRepair, scripts/start-run.sh; their first-order imports as of the merge commit; spend/; the hard classes (decisions, agent_permissions, CONSTITUTION.md, governance files); and the list file, its loader and the drift test."; "A drift test fails, naming the module and import, when any listed gate module gains a first-order import outside the list; a fixture adds one and shows the failure."; "One loader is the only reader of the list; a repository check fails if another module reads the list file directly."; "Unmapped files under the listed paths classify as protected (fail closed); a test covers an unmapped new file."; "The list is keyed by project (and repository), so each Project carries its own gate list; Arcadia's is the first entry, and a second project's absence is reported, not assumed.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-define-the-gate-set-56ec0a38fd0c).

## 2026-11-20 — Completed arcadia/accept-registration-after-a-recorded-stand-down

- **Did:** Completed Action arcadia/accept-registration-after-a-recorded-stand-down from accepted evidence (Candidate bd513f792b0a3b36343f0d224b8ff14049e0eea9).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows register succeeds immediately after a recorded stand-down even when the predecessor's transcript is written within the freshness window afterwards."; "A test shows a TAKE CUSTODY ACK naming the successor has the same effect, and an ACK naming a different session does not."; "Without a recorded stand-down or a matching ACK, the existing custodian_session_live refusal is unchanged; the existing coordinator tests pass."; "Issue #2781 is closed citing the merged PR.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-accept-registration-after-a-recorded-stand-down-r26).

## 2026-11-20 — Completed arcadia/explain-the-ping-length-limit

- **Did:** Completed Action arcadia/explain-the-ping-length-limit from accepted evidence (Candidate e1e78f0d5556851c7d760ecd3a703680c384a06f).
- **Result:** Every declared acceptance criterion was accepted as met: "A test shows a 501-character message exits non-zero with exactly one stderr line of the form 'message is 501 characters; the limit is 500', and nothing is queued."; "A test shows a 500-character message is accepted unchanged; the message is never silently truncated."; "Issue #2782 is closed citing the merged PR.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-explain-the-ping-length-limit-r27).

## 2026-11-20 — Completed arcadia/allocate-decision-numbers-on-main-and-refuse-duplicates

- **Did:** Completed Action arcadia/allocate-decision-numbers-on-main-and-refuse-duplicates from accepted evidence (Candidate 53d7fb8933f22739caf0b537c98535478b2ccf41).
- **Result:** Every declared acceptance criterion was accepted as met: "A test reproduces the 0250 race (an Ask settle candidate chooses N while a START sign-in mints N on main) and shows the second writer receives N+1 or refuses. No two Decision files on main share an id."; "A required CI check fails a pull request that adds a docs/decisions file whose id already exists on its base, naming both files. The four historical pairs are grandfathered by an explicit list, and a test shows a fifth pair fails."; "Every Arcadia merge path (the worker merge and the operator batch-merge card) re-runs the duplicate check against current origin main immediately before merging and refuses on a duplicate. A test with two pull requests that each add id N against the same base shows the second is refused after the first merges."; "START sign-in usage-check Decisions take their id at the moment they are written to main, from origin main, and a test shows a concurrent open PR's Decision does not block or collide with them.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/finish-allocate-push-ping-and-supersede-older-action immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask rowan25-split-allocate-criteria-4-and-6-20261119).

## 2026-11-20 — Completed arcadia/wire-mechanical-repair-into-production

- **Did:** Completed Action arcadia/wire-mechanical-repair-into-production from accepted evidence (Candidate a1a5701aa423f73c56e2165616024e818cc52c28).
- **Result:** Every declared acceptance criterion was accepted as met: "The live red-alert path raises repair_gated and repair_budget_repeat once per episode. An integration test through the tick shows one raise per episode, and the episode's seen-count does not grow on later ticks."; "A repository test fails if src/production/mechanicalRepair.ts has no caller outside tests, so an unwired repair library cannot be marked done again.".
- **Next:** Split: narrowed to the finished slice and queued arcadia/finish-wire-repair-verdict-case-and-absorb-proposal immediately after. Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask rowan25-split-wire-repair-20261119b).

## 2026-11-21 — Completed arcadia/finish-wire-repair-verdict-case-and-absorb-proposal

- **Did:** Completed Action arcadia/finish-wire-repair-verdict-case-and-absorb-proposal from accepted evidence (Candidate 3f481914a615932e2f608967b33df1add428df13).
- **Result:** Every declared acceptance criterion was accepted as met: "An integration test drives the worker tick (not the library alone) with the recorded #2752 check failure, and with #2766's stale-fingerprint failure for a candidate that changed an indexed procedure document outside docs/agent-guidance/, and shows one deterministic round runs, commits and pushes a production-owned head to the candidate branch. For #2766's failure on a candidate that changed a document under docs/agent-guidance/, the same test file shows no generator runs and no production-owned head is pushed, so the Decision 0098 agent-guidance gate holds and the required-checks escalation stands for the operator. With the recorded #2758 and #2765 failures, the same test file shows a hand-off to repair-red-candidates-with-a-bounded-session without running any generator."; "src/production/independentReview.ts treats a production-owned repair push after a recorded verdict as a new head to review, not review_head_moved; an integration test through the review path shows it, and any other moved head is still review_head_moved."; "Proposal agentask_abd3a5e65938083517 is recorded as absorbed, with its receipt id cited in this Action's completion evidence."; "Each criterion's completion evidence names the integration test, the repository test or the receipt that proves it, not a unit test of the library.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-finish-wire-repair-verdict-case-and-absorb-proposal-rowan27-option-c).

## 2026-11-22 — Completed arcadia/worker-applies-standing-merge-conditions

- **Did:** Completed Action arcadia/worker-applies-standing-merge-conditions from accepted evidence (Candidate 06ebbee105b472b56dbe46aa4de3b0b811def3fc).
- **Result:** Every declared acceptance criterion was accepted as met: "Fixture tests cover a pass and a fail for each of C1-C5, and an unreadable input, which parks. They live in at most 8 test files in total, new plus modified, reusing tests/worker-merge.test.ts and tests/gate-set.test.ts where they fit; if the change adds a first-order import to src/production/workerMerge.ts, config/gate-set.json is updated in the same PR and tests/gate-set.test.ts passes."; "C1 passes only for an Action whose requirement content matches what the operator approved. Approval is the START card the operator pressed for the run: its id is the production policy's authority.requestId (set by scripts/start-run.sh `production activate --request-id`), and its pins are the startRun block of artifacts/generated/operator-scripts/<card id>.json in the operator-script library of the Project's main checkout (its registered repository path, not the candidate worktree or a production clone), read with validateStartRunPins (src/operatorActions/startRunPins.ts). The approved content of each Action in pins.actions is the sha256 of a canonical JSON object {"next_action", "acceptance_criteria", "references"}, keys in that order, built from the values of that Action's next_action, acceptance_criteria and references keys as parsed from the YAML front matter of the Plan file docs/plans/<pins.plan>.md at pins.reviewedRevision (the slug convention of src/commands/startRun.ts; quoting and YAML style do not matter); a missing acceptance_criteria or references is an empty list. Each text item (next_action, each acceptance criterion, each reference) has every run of whitespace (JavaScript /\s+/) collapsed to one space and is trimmed, with no other Unicode normalization; acceptance_criteria keeps its order, and references is sorted by UTF-16 code-unit order (the default JavaScript sort), keeping duplicates. The object is serialized compactly with JSON.stringify (keys in the stated order) and its UTF-8 bytes are hashed with sha256, compared as lowercase hex. The worker computes it and compares it with the same fields of the same Action at merge-time main; title, expected_artifact, depends_on, decisions, execution, responsibility and effort are deliberately not hashed (dependency changes are ordering-only and do not void approval), a pinned Action with no next_action field parks, and no new pin is written. A card whose pins carry a delegation block (a card Rowan or the standing-grant timer pressed) records no operator-pressed content for its Actions (the standing-grant card carries no Action list or revision), so on such a run C1 parks. Added scope (an Action not in pins.actions), any change to the text of next_action, acceptance_criteria or references, or a reordering of acceptance_criteria (a newly named authority path shows up as a references change) voids that approval and parks the Action until the operator re-approves; whitespace-only edits, reordering references, and queue-order or ordering-only dependency changes do not. Tests cover each case, including a delegated card, and an unreadable library, card, pins or revision parks."; "A PR whose diff touches the shared gate set or a hard class parks for the operator; a test covers each."; "The receipt comment (card or run id, head sha, review marker URL, 'Loosens a gate' line, check conclusions, merge state, classes, release sha) is posted before the merge call; a test with injected GitHub dependencies records the call order and shows the receipt post precedes the merge call, with no live merge required."; "The worker applies these only while an operator Decision authorizing in-run merges for that run is answered on main: an approved Decision with a recorded answer whose question or answer names the run's START card id (as in criterion 2), read-only from the Decision documents on main (discoverDocs). With no such Decision, behavior is unchanged (authority-adjacent PRs wait); a test covers a matching Decision, a Decision naming another card and none. This adds no authority: the Decision is the authority.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask complete-worker-applies-standing-merge-conditions-2026-11-21).

## 2026-11-22 — Completed arcadia/verify-overnight-merges-at-8am

- **Did:** Completed Action arcadia/verify-overnight-merges-at-8am from accepted evidence (Candidate 8bc67e8385595dd4a61a94cec1a4ad88616fdf6b).
- **Result:** Every declared acceptance criterion was accepted as met: "The report's first line is heartbeat age; it states that host death is detected only at 8 AM."; "For each merge it re-reads head sha, check runs, review marker and file list from GitHub and classifies the diff with src/decisions/batchMerge.ts at the release sha recorded at the run's first admission; a fixture of a recorded night reproduces Rowan's hand report."; "It lists parks with lettered options, merges, idle hours with causes and token burn."; "A fixture test shows the liveness timer sends exactly one page after N hours Active with no merge and no park, and none before N hours; the page text appears in the PR description.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-verify-overnight-merges-at-8am-93812f8ad68e).

## 2026-11-22 — Completed arcadia/park-and-continue

- **Did:** Completed Action arcadia/park-and-continue from accepted evidence (Candidate 9a2287091c0ffbd6caf3a5e6533b81a03875a5b9).
- **Result:** Every declared acceptance criterion was accepted as met: "A park records (action, condition, cause) and leaves the Action open; admission skips its dependents and admits the next independent Action; a fixture shows both."; "The breaker pauses the affected lane or project, and pages, at 3 parks, at 3 merges on a lane's first 24 hours (6 after), or at the token ceiling (40M input tokens summed over the lane's Sessions, or the Claude 5-hour window at 70%, read through capacityPreAdmission). All counts are over a rolling 24 hours per project and lane, and tests cover each. Production-wide Off is kept for main going red and for the same cause twice (Decisions 0181 and 0187)."; "Sign-in holds, capacity holds and outages are holds, not parks; a second park with the same cause, or main going red, stops production."; "A park older than one night is re-reviewed at its current head and never merged as recorded."; "A park accepts an operator-cancel cause: cancel stops admission of that Action now, vetoes any pending merge, preserves the work as a draft and records the reason; a test covers it.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-park-and-continue-a9abe27e18d1).

## 2026-11-22 — Agent Ask rowan31-activate-engine-first-queue-20261122e

- **Did:** Activated draft-an-inactive-plan-of-four-worker-mergeable-actions-for-the-engine-s-first at timeline-reads-card-start-presses.
- **Result:** Operator-settled Plan transition. Previous Plan draft-an-inactive-plan-of-five-bounded-actions-that-keep-unattended-production remains draft with completion state preserved. Operator answer, 2026-11-22 2:30:25 PM PST (22:30:25.386Z), a human turn in Signal 18's session f3d1e5f1-8e82-470d-8aea-d68ce34c9365 (verified by Rowan 31 by reading that transcript under Decision 0229 A, route 1): "Follow the suggested advice unless you have an objection." It was relayed to Rowan 31 by Signal 18 (local_82202837-ab9e-4dc8-bc96-d836d05aa9e5) with the advisor's reply string, which includes "Engine: activate yes, amend Action 1 yes, reinstall yes after the ls-tree fetch fix. I'll press the standing grant when you send the card with the clearance and pre-mortem done." Caveat recorded honestly: his words preceded the advisor's report (22:32:55Z); what he had actually seen when he spoke was Signal 18's 22:27:43Z message listing, verbatim, 'Activate the four-job Plan in place of Plan F. Plan F goes back to draft.' and 'Amend Action 1's acceptance (sha 95f084ba…, checked).', so those two asks are the ceiling of this authorization, and both are carried out here exactly as shown. This Ask only proposes; it grants no production START and answers no Decision: production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press of the fresh standing grant. The Action 1 acceptance amendment (Ask rowan31-amend-engine-plan-action1-20261122d) is settled just before this activation in the same pull request.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-24 — Completed arcadia/timeline-reads-card-start-presses

- **Did:** Completed Action arcadia/timeline-reads-card-start-presses from accepted evidence (Candidate fa3da8a372d214c7e94257764865f489eb794517).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false (already fixed or different), stop and report instead of changing code: src/timeline/collectors/operatorScripts.ts reads only runs/<entry>/receipt.json (one level, near lines 29-36), and the operator-script library holds per-card receipts one level deeper (inspect the real layout in the MAIN CHECKOUT's operator-script library, /Users/pmark/Dev/MR/Arcadia/arcadia/artifacts/generated/operator-scripts/runs, read-only: it is gitignored, so it is absent from a candidate worktree; if it cannot be read there, use the layout observed on 2026-11-22: runs/<card-id>/<run-id>/receipt.json, nested two levels, each with a mode of run or preflight and a record object, alongside one-level runs/<entry>/receipt.json files, and name the layout you used in the PR)."; "A failing-first test in a new tests/timeline-card-presses.test.ts builds a temporary repository with a runs/<card>/<run>/receipt.json fixture in the layout found above and shows the collector emits one event per press with source operator-scripts, subjects naming the project and, when the receipt has one, its record.plan (omitted when absent), with the card id in the summary, the run id as evidence, the press outcome in the summary, and an actor whose confidence is low when the receipt does not name who pressed; a malformed receipt is skipped without throwing; the existing one-level receipts still produce exactly the events they do today. Receipts with mode run are presses, whether a START, day-grant or standing-grant card; receipts with mode preflight are skipped and emit no event (so no new event kind is needed); the runs/operator/ directory is skipped."; "pnpm vitest run tests/timeline-card-presses.test.ts tests/timeline-collectors.test.ts --testTimeout 150000 passes."; "Only src/timeline/collectors/operatorScripts.ts and tests/timeline-card-presses.test.ts (new) change. Only the files listed change; every changed agent-own path is worker-merge-safe (isWorkerMergeSafePath, src/production/workerMerge.ts) with no authority class from classifyAuthorityPaths, the agent's own diff is at most 250 lines, so the whole candidate with its completion settlement (about 120 lines, as in #2935) stays under the 400-line blast-radius threshold, and the Session records this; if any other path must change, stop and report. Do not edit docs/notes-to-self.md, tests/helpers/ or tests/fixtures/; capture lessons with arcadia learn.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-timeline-reads-card-start-presses-3fede8d2a511).

## 2026-11-24 — Completed arcadia/timeline-reads-worker-merges

- **Did:** Completed Action arcadia/timeline-reads-worker-merges from accepted evidence (Candidate 49228bcb10b5de2d18e695d1d9fbee2ffa4cb782).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false (already fixed or different), stop and report instead of changing code: no file under src/timeline reads production_worker_merges (git grep), and the table's columns (action_key, session_id, pull_request_url, outcome, code, updated_at) are as defined in src/production/workerMerge.ts."; "A failing-first test in a new tests/timeline-worker-merges.test.ts seeds a temporary workspace database with merged and refused rows and shows collectProduction emits one event per row inside the window, kind production.worker_merge, with subjects naming the project, Action and pull request number parsed from the URL, the outcome and code in the summary, the row as evidence, and the production worker as actor (the table records no other actor); a database without the table yields no event and no error (hasTable guard); events outside the window are excluded."; "pnpm vitest run tests/timeline-worker-merges.test.ts tests/timeline-collectors.test.ts --testTimeout 150000 passes."; "Only src/timeline/collectors/production.ts, tests/timeline-worker-merges.test.ts (new) and src/timeline/classify.ts (one WORK_KIND_BY_EVENT_KIND entry for the production.worker_merge kind) change. Only the files listed change; every changed agent-own path is worker-merge-safe (isWorkerMergeSafePath, src/production/workerMerge.ts) with no authority class from classifyAuthorityPaths, the agent's own diff is at most 250 lines, so the whole candidate with its completion settlement (about 120 lines, as in #2935) stays under the 400-line blast-radius threshold, and the Session records this; if any other path must change, stop and report. Do not edit docs/notes-to-self.md, tests/helpers/ or tests/fixtures/; capture lessons with arcadia learn.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-timeline-reads-worker-merges-dc03e423b49f).

## 2026-11-24 — Completed arcadia/timeline-reads-operator-interactions

- **Did:** Completed Action arcadia/timeline-reads-operator-interactions from accepted evidence (Candidate f9e525562bc13c2e9ae9d6c4f392df8be33ad19f).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false (already fixed or different), stop and report instead of changing code: no file under src/timeline reads operator_interactions (git grep), and the table's columns (id, at, words, unlocked, necessity, ref, project, waiting_since, recorded_by) are as defined in src/operatorInteractions/store.ts."; "A failing-first test in a new tests/timeline-operator-interactions.test.ts seeds a temporary workspace database with required and avoidable rows and shows a new collector in src/timeline/collectors/operatorInteractions.ts, registered in defaultCollectors in src/timeline/index.ts, emits one event per row inside the window with the operator as actor, attention false, the project as subject, a summary naming what the words unlocked and the necessity, the words in the detail capped at 200 characters, waiting minutes when waiting_since is set, and the row as evidence; a database without the table yields no event and no error; rows outside the window are excluded."; "pnpm vitest run tests/timeline-operator-interactions.test.ts tests/timeline-collectors.test.ts --testTimeout 150000 passes."; "Only src/timeline/collectors/operatorInteractions.ts (new), src/timeline/index.ts, src/timeline/schema.ts (one TIMELINE_SOURCES entry, operator-interactions), src/timeline/classify.ts (one WORK_KIND_BY_EVENT_KIND entry for the new kind) and tests/timeline-operator-interactions.test.ts (new) change; every changed agent-own path is worker-merge-safe (isWorkerMergeSafePath, src/production/workerMerge.ts) with no authority class from classifyAuthorityPaths, the agent's own diff is at most 250 lines, so the whole candidate with its completion settlement (about 120 lines, as in #2935) stays under the 400-line blast-radius threshold, and the Session records this; if any other path must change, stop and report. Do not edit docs/notes-to-self.md, tests/helpers/ or tests/fixtures/; capture lessons with arcadia learn.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-timeline-reads-operator-interactions-ec4a2254107e).

## 2026-11-25 — Completed arcadia/timeline-reads-ask-supersessions

- **Did:** Completed Action arcadia/timeline-reads-ask-supersessions from accepted evidence (Candidate 8194ce1e9630cfced470a346def3a02f9e5e9588).
- **Result:** Every declared acceptance criterion was accepted as met: "Confirm the cause in code before editing; if the premise is false (already fixed or different), stop and report instead of changing code: src/timeline/collectors/asks.ts reads agent_ask_proposals and agent_ask_settlements but not ask_supersessions, whose columns are defined in src/db/schema.ts (near line 1731)."; "A failing-first test in a new tests/timeline-ask-supersessions.test.ts seeds a temporary workspace database with an ask_supersessions row and shows the asks collector emits one event inside the window, kind ask.superseded, with subjects naming the new Ask, both request ids and the replaced kind in the summary, and the row as evidence; a database without the table yields no event and no error; the existing proposal and settlement events are unchanged."; "pnpm vitest run tests/timeline-ask-supersessions.test.ts tests/timeline-collectors.test.ts --testTimeout 150000 passes."; "Only src/timeline/collectors/asks.ts, tests/timeline-ask-supersessions.test.ts (new) and src/timeline/classify.ts (one WORK_KIND_BY_EVENT_KIND entry for the ask.superseded kind) change; every changed agent-own path is worker-merge-safe (isWorkerMergeSafePath, src/production/workerMerge.ts) with no authority class from classifyAuthorityPaths, the agent's own diff is at most 250 lines, so the whole candidate with its completion settlement (about 120 lines, as in #2935) stays under the 400-line blast-radius threshold, and the Session records this; if any other path must change, stop and report. Do not edit docs/notes-to-self.md, tests/helpers/ or tests/fixtures/; capture lessons with arcadia learn.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-timeline-reads-ask-supersessions-07eea64fac4c).

## 2026-11-25 — Agent Ask activate-track-2-standby-test-pins-20261124b

- **Did:** Activated track-2-standby-test-pins-20261123 at pin-successor-press-render-lines.
- **Result:** Operator-settled Plan transition. Previous Plan draft-an-inactive-plan-of-four-worker-mergeable-actions-for-the-engine-s-first keeps status complete with completion state preserved. Operator answer, Sun 2026-11-22 11:20:24 PM PST (2026-11-23T07:20:24.962Z), a human-origin turn in Signal 19's session ed0f9865-5cd6-4d1b-824a-7ef2867a3e98 (transcript line 1412, uuid d2f49eb9-537e-439c-b66d-d400e4f298d2), verbatim: "Yes, A plus C". It answers Signal 19's question at 07:20:06Z, verbatim: "A: queue Track 2 (track-2-standby-test-pins-20261123, Ask sha ce0d4e0a…eae555) to run after the current four-job Plan finishes. C: until then, keep it as a manual standby. On a refused night, Rowan gives you one card to switch to it." Rowan g3 verified that turn and settled the Plan as an inactive draft (receipt asksettle_7237ea2e106e46639c). The four-job engine Plan is now complete, so this Ask carries out A; the switch itself is C's one card. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent, and because Track 2 is a new Plan and kind of work, Decision 0288 rule 2 needs his word in chat naming the exception before it is offered. Model and effort apply Decision 0290 option A, whose rule reads: "Opus, high effort, for any Action expected to change files under src/, scripts/ or apps/, or with four or more acceptance criteria; Sonnet, medium effort, for test-only, docs-only and config-only Actions". Both clauses match Track 2: its ten Actions are test-only, and each has exactly four acceptance criteria. This Ask resolves the conflict toward the four-criteria clause, so the Plan's tier is heavy (Opus) with high effort, because reliability is the tiebreaker for clean-run proof under Decision 0288. This Ask supersedes the earlier request activate-track-2-standby-test-pins-20261124, which said standard and medium. This Ask only proposes: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-25 — Completed arcadia/pin-successor-press-render-lines

- **Did:** Completed Action arcadia/pin-successor-press-render-lines from accepted evidence (Candidate 9a6614e193510055450411454a5c1521121a8579).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-successor-press-render-lines.test.ts is a new test file that imports renderSuccessorLines from ../src/commands/productionSuccessor.js (lines 185-191) and, with the stamp T, asserts a pressed outcome of card c1, run r1 and one Action gives [`${T} successor press: pressed c1 (1 Action) as run r1`], and with two Actions and offIssued true gives [`${T} successor press: pressed c1 (2 Actions) as run r1; issued the scope-complete Off first`]."; "The same test file asserts a refused outcome with code X and message m gives [`${T} successor press: refused (X): m`], adding `; queued ping p1` only when pingId is p1, and that a skipped outcome gives [] when offIssued is false and one line ending `issued the scope-complete Off; skipped the press (<reason>)` when it is true."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-successor-press-render-lines.test.ts, a new test file of at most 50 lines that imports only vitest and src/commands/productionSuccessor.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-successor-press-render-lines-54145a7d7f48).

## 2026-11-25 — Completed arcadia/pin-failed-batch-clearance-parse

- **Did:** Completed Action arcadia/pin-failed-batch-clearance-parse from accepted evidence (Candidate 7d7370143b845ad543be8ac11ac7eb026f2078d3).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-failed-batch-clearance-parse.test.ts is a new test file that imports parseFailedBatchClearance from ../src/operatorActions/startRunDerive.js (lines 64-72) and asserts a well-formed JSON record with extra keys returns exactly its cause, premortem and fix { pullRequest, commit, reproduction } fields."; "The same test file asserts it returns null for null, for unparseable JSON, for a blank premortem, for a non-string cause, for a missing fix, and when any one of fix.pullRequest, fix.commit or fix.reproduction is missing."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-failed-batch-clearance-parse.test.ts, a new test file of at most 50 lines that imports only vitest and src/operatorActions/startRunDerive.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-failed-batch-clearance-parse-10ec23371cd6).

## 2026-11-25 — Completed arcadia/pin-failed-batch-window-boundary

- **Did:** Completed Action arcadia/pin-failed-batch-window-boundary from accepted evidence (Candidate bb3fa28bca967fa4e5ed309aac250dee3e99e087).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-failed-batch-window-boundary.test.ts is a new test file that imports failedBatchesInWindow from ../src/operatorActions/startRunDayGrant.js (lines 184-193) and asserts that failed batches (admitted 1, scopeComplete null) that ended exactly at the window's opening, after it, or not at all (endedAt null) are all returned, in order."; "The same test file asserts a failed batch that ended one millisecond before the opening is left out, and that a clean batch (scopeComplete { merged: 2, escalated: 0 }) and an activation that admitted no Session are left out."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-failed-batch-window-boundary.test.ts, a new test file of at most 50 lines that imports only vitest and src/operatorActions/startRunDayGrant.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-failed-batch-window-boundary-decafcd0a0ee).

## 2026-11-25 — Completed arcadia/pin-derive-operator-reasons

- **Did:** Completed Action arcadia/pin-derive-operator-reasons from accepted evidence (Candidate 4f0db455007ec0d82ea68cc08936c24269a47eb8).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-derive-operator-reasons.test.ts is a new test file that imports operatorReasons from ../src/operatorActions/startRunDerive.js (lines 115-120) and asserts an Action citing Decisions 0300, 0100 and 0200 with only 0100 answered returns ["cites unanswered Decision 0300", "cites unanswered Decision 0200"], in citation order."; "The same test file asserts it returns [] when every cited Decision is answered, when decisions is empty or absent, and when the Action's references name .github/workflows/ci.yml and CONSTITUTION.md but it cites no Decision."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-derive-operator-reasons.test.ts, a new test file of at most 50 lines that imports only vitest and src/operatorActions/startRunDerive.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-derive-operator-reasons-82cc135b96a2).

## 2026-11-25 — Completed arcadia/pin-worker-operator-merge-command

- **Did:** Completed Action arcadia/pin-worker-operator-merge-command from accepted evidence (Candidate b7554f2ebe08b94c3d5ffbd9273c23a45e9b444e).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-worker-operator-merge-command.test.ts is a new test file that imports workerOperatorMergeCommand from ../src/production/workerMerge.js (lines 564-567) and asserts that for https://github.com/o/r/pull/7 and a 40-character head H it returns `gh pr merge https://github.com/o/r/pull/7 --merge --match-head-commit H`."; "The same test file asserts it returns null for a null URL and for an empty URL."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-worker-operator-merge-command.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/workerMerge.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-worker-operator-merge-command-9c70b76c9f02).

## 2026-11-25 — Completed arcadia/pin-repeated-park-cause-rules

- **Did:** Completed Action arcadia/pin-repeated-park-cause-rules from accepted evidence (Candidate dff83d73550b9c9c888fbf6dc3ec55a219b34436).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-repeated-park-cause-rules.test.ts is a new test file that imports findRepeatedCause, BREAKER_WINDOW_MS and the ParkReceipt type from ../src/production/parkAndContinue.js (lines 14 and 201-211) and asserts two condition-failed parks of different Actions with cause "same" inside the window return "same", while the same Action parking twice on that cause returns null."; "The same test file asserts an operator-cancel park never pairs, and that a second park exactly BREAKER_WINDOW_MS old returns null while one BREAKER_WINDOW_MS - 1 old returns "same"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-repeated-park-cause-rules.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/parkAndContinue.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-repeated-park-cause-rules-6cdddfad858a).

## 2026-11-25 — Completed arcadia/pin-claude-five-hour-window-label

- **Did:** Completed Action arcadia/pin-claude-five-hour-window-label from accepted evidence (Candidate 2fabfef109e72aab0cdc6a60d0b9be3a59114971).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-claude-five-hour-window-label.test.ts is a new test file that imports claudeFiveHourPercent from ../src/production/parkAndContinue.js (lines 171-177) and asserts that beside a 7-day window it returns the used percentage of a window labelled each of "5-hour", "5h", "5 hour", "Five hour", "five-hour session" and "5hour", and that with two matching windows it returns the first one's."; "The same test file asserts it returns null for null, for an empty list, and for windows labelled only "7-day" and "weekly"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-claude-five-hour-window-label.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/parkAndContinue.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-claude-five-hour-window-label-14476350bad4).

## 2026-11-25 — Completed arcadia/pin-journey-log-fingerprint

- **Did:** Completed Action arcadia/pin-journey-log-fingerprint from accepted evidence (Candidate c196cb8c3474dedd6433136a81ee8509ff131b6c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-journey-log-fingerprint.test.ts is a new test file that imports journeyLogFingerprint from ../src/production/journeyLog.js (lines 43-46) and asserts an escalation's fingerprint is the sha256 hex of JSON [kind] alone, so two escalations of one kind with different message and remedy fingerprint equal."; "The same test file asserts launch_refusal and review_repair fingerprints are the sha256 hex of JSON [kind, message, remedy], and that changing the message, or the remedy from "r" to null, changes them."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-journey-log-fingerprint.test.ts, a new test file of at most 50 lines that imports only vitest, node:crypto and src/production/journeyLog.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-journey-log-fingerprint-7ac15cf2cf2a).

## 2026-11-25 — Completed arcadia/pin-freeze-operation-names

- **Did:** Completed Action arcadia/pin-freeze-operation-names from accepted evidence (Candidate 8f3af31f14b22cd6c28d588e5e6c185d7372bfba).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-freeze-operation-names.test.ts is a new test file that imports FREEZE_OPERATIONS, isFreezeOperation, freezeReceiptLines and the RehearsalFreezeDecision type from ../src/production/freezeWindow.js (lines 28, 90-92 and 275-278) and asserts FREEZE_OPERATIONS is exactly ["go-broker.install", "go-broker.ensure", "services.restart", "services.stop"], each is a freeze operation, and "go-broker.status", "services.start", "Services.Restart" and "" are not."; "The same test file asserts freezeReceiptLines returns [warning, note] when both are set, [note] when only the note is set, and [] when the warning is empty and no note is set or neither is set."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-freeze-operation-names.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/freezeWindow.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-freeze-operation-names-d265d5af1115).

## 2026-11-25 — Completed arcadia/pin-claude-auth-classification

- **Did:** Completed Action arcadia/pin-claude-auth-classification from accepted evidence (Candidate 8018b81e2bbc878f7769b7e912d8d6c0a82d1e92).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-claude-auth-classification.test.ts is a new test file that imports classifyClaudeAuthStatus from ../src/qa/reviewerReplay.js (lines 59 and 346-363) and asserts loggedIn true with authMethod "claude.ai" or "oauth_token" and apiProvider "firstParty" is { kind: "subscription", method }, while authMethod "api_key", apiProvider "bedrock", or neither field present gives { kind: "not_subscription", method, provider } with "unknown" for an absent field."; "The same test file asserts loggedIn "true" (a string) and {} are { kind: "signed_out" }, and that "not json" and "null" are { kind: "unreadable" }."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-claude-auth-classification.test.ts, a new test file of at most 50 lines that imports only vitest and src/qa/reviewerReplay.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-claude-auth-classification-a0a284378faf).

## 2026-11-26 — Agent Ask activate-track-3-standby-test-pins-20261125

- **Did:** Activated track-3-standby-test-pins-20261125 at pin-predecessor-tolerance-window.
- **Result:** Operator-settled Plan transition. Previous Plan track-2-standby-test-pins-20261123 keeps status complete with completion state preserved. Operator answer, Wed 2026-11-25 4:34:26 PM PST (2026-11-26T00:34:26.805Z), a human-origin turn in Signal 20's session e1a83b65-af47-4256-b2f1-b001ded2f2a7 (transcript line 2219, uuid 29f6fc88-0bfe-4de7-ab15-89340213f7aa), verbatim: "Now". It answers Signal 20's question at 00:20:52Z (transcript line 2213), verbatim ending "Approve Track 3 for tonight, or not yet?", which listed step 1 as "Now: reply 'approve Track 3'", step 2 as his merge of this Ask's PR, and step 3 as his press of card A; Signal 20 relayed it as approve and run as soon as ready, and Rowan g8 verified the turn read-only. Rowan g8 settled the Plan as an inactive draft (receipt asksettle_e7b24753aa1a469fb4, proposal agentask_e09e2338ff34070739). This Ask carries out the approval (Ask plan-track-3-standby-test-pins-20261125, sha256 dfc5f8a5b23314b8c01bf757bccc26be3c10a68d8b7ce74430f5546e7a702517) so it can be settled while production is Off and offered as one card for a 9 PM PST press. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent. Track 3 is the same path and kind of work as Track 2 (test-only, one new tests/ file per Action, worker-mergeable), the shape whose rule-2 clean-run count under Decision 0288 stands at two (Track 2 cards A and C). Model and effort follow Track 2's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy (Opus) with high effort, because reliability is the tiebreaker for clean-run proof. This Ask only proposes: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-26 — Completed arcadia/pin-predecessor-tolerance-window

- **Did:** Completed Action arcadia/pin-predecessor-tolerance-window from accepted evidence (Candidate 8814d4d2745d3cef7eb6b09214d0163427f6e9b8).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-predecessor-tolerance-window.test.ts is a new test file that imports predecessorToleranceWindow and PREDECESSOR_TOLERANCE_WINDOW_MS from ../src/coordinator/generations.js (lines 40 and 181-193) and, with now N, asserts PREDECESSOR_TOLERANCE_WINDOW_MS is 30 minutes, that accept times 0, 10 and exactly 30 minutes before N give { state: "within" } with minutes 0, 10 and 30, and that one 30 minutes and 1 millisecond before N gives { state: "expired", minutes: 30, detail: "30 min after accept (limit 30)" }."; "The same test file asserts it gives { state: "unmeasurable", minutes: null } for a null accept time (detail `the successor's accept time is not recorded, so the 30 min tolerance window cannot be measured`), for "2026-11-25T11:50:00+00:00", "2026-11-25 11:50:00Z", "soon" and "", and for an accept time 1 millisecond after N, whose detail says it is later than now."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-predecessor-tolerance-window.test.ts, a new test file of at most 50 lines that imports only vitest and src/coordinator/generations.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-predecessor-tolerance-window-7235d862c90b).

## 2026-11-26 — Completed arcadia/pin-duty-unknown-transitions

- **Did:** Completed Action arcadia/pin-duty-unknown-transitions from accepted evidence (Candidate 1660bd473e9d1724a5f54c65edc206e91ff5870d).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-duty-unknown-transitions.test.ts is a new test file that imports decideUnknown and the UnknownEpisode type from ../src/production/dutyAlarms.js (lines 110-116 and 259-278) and, with now N, asserts no prior episode with unknowns ["a"] gives transition "open" and a new episode { startedAt: N, key: "duty_unknown since <N>", reasons: ["a"], delivery: null }, a delivered episode with new reasons gives "none" with only its reasons replaced, a delivered episode with no unknowns gives "close" and next null, and no episode with no unknowns gives "none"."; "The same test file asserts a recorded but undelivered episode gives "open" with cleared false while unknowns remain and "open" with cleared true once they are gone, and that while not judged a delivered episode gives "hold" unchanged and no episode gives "none", both with cleared false."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-duty-unknown-transitions.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/dutyAlarms.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-duty-unknown-transitions-3ced25dc18a2).

## 2026-11-26 — Completed arcadia/pin-duty-healthy-running-boundary

- **Did:** Completed Action arcadia/pin-duty-healthy-running-boundary from accepted evidence (Candidate 94be5c55bf005690099b2a2b6fd03be6884885cc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-duty-healthy-running-boundary.test.ts is a new test file that imports isHealthyRunning and HEALTHY_MAX_SILENCE_MINUTES from ../src/production/dutyAlarms.js (lines 37 and 182-184) and, with now N and cap C of 120 minutes, asserts HEALTHY_MAX_SILENCE_MINUTES is 120 and that a running count of 1 or 2 whose last activity is at N, at N - C + 1 millisecond, or 1 minute after N is healthy."; "The same test file asserts it is not healthy when the last activity is exactly N - C or N - C - 1 millisecond, when the count is 0, or when lastActivityAt is null."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-duty-healthy-running-boundary.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/dutyAlarms.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-duty-healthy-running-boundary-1a2edb3961d5).

## 2026-11-26 — Completed arcadia/pin-momentum-ping-fit

- **Did:** Completed Action arcadia/pin-momentum-ping-fit from accepted evidence (Candidate a5cf3da437c3008acf04c66f48e69974737e0b8c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-momentum-ping-fit.test.ts is a new test file that imports formatAge and fitPing from ../src/production/momentumWatch.js (lines 184-188 and 228-233) and asserts formatAge gives "0 min" for 0 and 29,999 ms, "1 min" for 30,000 ms, "59 min" for 59 minutes, "1 h 0 min" for 60 minutes and "2 h 5 min" for 125 minutes, and that fitPing returns "H", "-detail-", "T" whole and returns "HH", "dddddd", "TT" whole at a limit of exactly 10."; "The same test file asserts formatAge gives "0 min" for minus 5 minutes, and that fitPing cuts only the detail and marks the cut with the single character U+2026 (horizontal ellipsis), which the test writes as the JavaScript escape \u2026: "HEAD", 600 d characters and "TAIL" give 500 characters made of HEAD, then 491 d characters, then U+2026, then TAIL; and "HH", "dddddddd", "TT" at a limit of 10 give HH, then 5 d characters, then U+2026, then TT."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-momentum-ping-fit.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/momentumWatch.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-momentum-ping-fit-6483f940e807).

## 2026-11-26 — Completed arcadia/pin-momentum-slot-transitions

- **Did:** Completed Action arcadia/pin-momentum-slot-transitions from accepted evidence (Candidate 892f3141cff975b90cbaa6d44a2ea71aa22abb64).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-momentum-slot-transitions.test.ts is a new test file that imports decideSlot, idleSignal, keeperSignal and the AlertSlot type from ../src/production/momentumWatch.js (lines 47-51 and 150-162) and asserts decideSlot gives "alert" for an alarm on a closed slot and "close" for a clear on an open slot, that idleSignal maps idle to "alarm" and a window_closed clear to "clear", and that keeperSignal maps stale to "alarm" and not_required and fresh to "clear"."; "The same test file asserts decideSlot gives null for an alarm on an open slot, for a clear on a closed slot, and for a hold on either, and that idleSignal and keeperSignal map an unknown observation to "hold"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-momentum-slot-transitions.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/momentumWatch.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-momentum-slot-transitions-edd75f4fb58e).

## 2026-11-26 — Completed arcadia/pin-budget-exhausted-wording

- **Did:** Completed Action arcadia/pin-budget-exhausted-wording from accepted evidence (Candidate d64ad84bc75bdb6fc9ee05638e01b4239a5acbfc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-budget-exhausted-wording.test.ts is a new test file that imports describeBudgetExhausted from ../src/production/sessionTokenCeiling.js (lines 113-120) and asserts that for Action arcadia:a1, a breach whose message is "budget_exhausted: M." and no wall classes it returns { message: "Budget exhausted for arcadia:a1: budget_exhausted: M. It will not be relaunched automatically.", remedy }, with remedy exactly the current two-sentence text from "Find the cause in the Session's log before spending again" to "from a prompt, brief or Action text."."; "The same test file asserts the wall classes ["sandbox", "network"] append ` It also hit an environment wall (sandbox, network).` to the message, in order, and leave the remedy unchanged."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-budget-exhausted-wording.test.ts, a new test file of at most 50 lines that imports only vitest and src/production/sessionTokenCeiling.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-budget-exhausted-wording-c0e6a5a6bd36).

## 2026-11-26 — Completed arcadia/pin-coordinator-note-pr-parse

- **Did:** Completed Action arcadia/pin-coordinator-note-pr-parse from accepted evidence (Candidate 17bf97fb4a93ad9be83acf80863d07645ca60ef6).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-coordinator-note-pr-parse.test.ts is a new test file that imports normalizeNoteText, parsePrNumbers and NOTE_MAX_CHARS from ../src/coordinator/state.js (lines 13 and 60-75) and asserts NOTE_MAX_CHARS is 500, normalizeNoteText turns "  waiting \n on\t#3073  " into "waiting on #3073" and accepts exactly 500 characters, and parsePrNumbers reads ["3073", "#3076"] as [3073, 3076] and no values as []."; "The same test file asserts normalizeNoteText throws `A coordinator note needs text.` for whitespace only and `A coordinator note is at most 500 characters; put detail in a PR or Issue and reference it.` for 501 characters, and that parsePrNumbers throws `--pr must be a pull request number, not "<value>".` for each of "0", "-1", "1.5", "abc" and "##7"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-coordinator-note-pr-parse.test.ts, a new test file of at most 50 lines that imports only vitest and src/coordinator/state.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-coordinator-note-pr-parse-23897ac3bf30).

## 2026-11-26 — Completed arcadia/pin-standing-grant-answered

- **Did:** Completed Action arcadia/pin-standing-grant-answered from accepted evidence (Candidate 8b20c3c45c1145f9377ef312ef679ad505c80fba).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-standing-grant-answered.test.ts is a new test file that imports isStandingGrantAnswered and STANDING_ANSWERS from ../src/operatorActions/startRunDayGrant.js (lines 97 and 251-258) and asserts STANDING_ANSWERS is exactly ["A. Standing grant", "B. Standing grant", "E. Standing grant"] and that frontmatter with the quoted id "0241", status approved and an answer starting "A. Standing grant" or "E. Standing grant" is answered for id "0241"."; "The same test file asserts it is not answered for the answer "C. Daily approval", for status proposed, for id "0240", for the unquoted id 0241 (which the YAML parser reads as the number 241), for an answer only in the body, and for text with no frontmatter."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-standing-grant-answered.test.ts, a new test file of at most 50 lines that imports only vitest and src/operatorActions/startRunDayGrant.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-standing-grant-answered-7b19c441ec54).

## 2026-11-26 — Agent Ask activate-track-4-standby-test-pins-20261126

- **Did:** Activated track-4-standby-test-pins-20261126 at pin-pr-decision-id-clashes.
- **Result:** Operator-settled Plan transition. Previous Plan track-3-standby-test-pins-20261125 keeps status complete with completion state preserved. Operator answer, Thu 2026-11-26 9:36:45 AM PST (2026-11-26T17:36:45.287Z), a human-origin turn in Signal 20's session e1a83b65-af47-4256-b2f1-b001ded2f2a7 (transcript line 5115, uuid 2509b415-0947-4b93-9208-370e33aec048), verbatim: "yes both". It answers Signal 20's message at 17:10:28Z (transcript line 5109), whose item 2 read, verbatim: "Approve Track 4: eight more test-only jobs for tonight, so the 9 PM run isn't empty. Each one adds a single test file that pins down existing behavior. One example is catching duplicate Decision numbers, the bug that turned main red last night. None of them overlaps plans A to D or any open PR. With your yes, it goes through the same steps as Track 3: registration (your merge), rehearsal, risk review, then card A for a 9 PM press." Rowan g9 verified the turn read-only. Rowan g9 settled the Plan as an inactive draft (receipt asksettle_40fd21591208439a9b; Ask rowan-g9-plan-track-4-standby-test-pins-20261126, sha256 82cdf9912cad771739336c7a2b1d2ea7517664f779766a8565eee1380fd44eda). This Ask carries out the approval so it can be offered as one card for a 9 PM PST press. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent. Track 4 is the same path and kind of work as Tracks 2 and 3 (test-only, one new tests/ file per Action, worker-mergeable), the shape Decision 0297 counts. Model and effort follow Track 3's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy (Opus) with high effort. This Ask only proposes: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-26 — Completed arcadia/pin-pr-decision-id-clashes

- **Did:** Completed Action arcadia/pin-pr-decision-id-clashes from accepted evidence (Candidate 486ad543d11f0c6985a678cf89beacdd16705eca).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-pr-decision-id-clashes.test.ts is a new test file that imports decisionIdOfFile and findPullRequestDecisionIdClashes from ../src/decisions/decisionIds.js (lines 14-21 and 49-76) and asserts decisionIdOfFile gives "0241" for "0241-standing-grant.md", "9001" for "docs/decisions/9001-x.md" (only the last path segment counts), and null for "0241.md", "x-0241-y.md" and "0241-x.txt"."; "The same test file asserts findPullRequestDecisionIdClashes reports exactly one clash, { id: "9001", files: ["docs/decisions/9001-a.md", "docs/decisions/9001-b.md"] }, when origin main holds 9001-a.md and the head adds 9001-b.md (a bare name gains the docs/decisions/ prefix and the files are sorted), and reports [] when the head adds 9002-b.md beside 9000-a.md, when both 9001 files are already on the merge base, and for the grandfathered id 0004 with exactly two files, while a third 0004 file that the head adds is reported with all three files."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-pr-decision-id-clashes.test.ts, a new test file of at most 50 lines that imports only vitest and src/decisions/decisionIds.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-pr-decision-id-clashes-ec4047a8a2f8).

## 2026-11-26 — Completed arcadia/pin-authority-path-normalization

- **Did:** Completed Action arcadia/pin-authority-path-normalization from accepted evidence (Candidate 6836893831a74cc10b7f73924414e62131fdc2bc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-authority-path-normalization.test.ts is a new test file that imports normalizeAuthorityPath from ../src/decisions/batchMerge.js (lines 300-322) and asserts it returns "src/a.ts" for "src/a.ts", for "./src//a.ts" and for src and a.ts joined by one backslash, returns "docs/x.md" for "docs/./x.md", and keeps case, returning "src/A.TS" for "src/A.TS"."; "The same test file asserts it returns null for the number 42, for null, for "", ".", "/etc/x", "C:/x", "../x" and "a/../b", for " a/b" and "a /b" (a segment with a leading or trailing space), for "a/b." (a segment ending in a dot), for a path containing a tab character, and for a path containing the non-ASCII letter U+00E9."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-authority-path-normalization.test.ts, a new test file of at most 50 lines that imports only vitest and src/decisions/batchMerge.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-authority-path-normalization-00eff8954f4c).

## 2026-11-26 — Completed arcadia/pin-review-attempt-receipt-flags

- **Did:** Completed Action arcadia/pin-review-attempt-receipt-flags from accepted evidence (Candidate 2e1d2657d8300d75e4523429469567632b0258ec).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-review-attempt-receipt-flags.test.ts is a new test file that imports isRepairNeverStarted and attemptWasReviewerUnavailable from ../src/sessions/roleLineage.js (lines 151-158 and 570-578) and asserts isRepairNeverStarted is true for status "failed" with a terminal receipt whose repairNeverStarted is the boolean true, and attemptWasReviewerUnavailable is true for status "failed" with a terminal receipt whose reviewerUnavailable is the non-empty string "no reviewer"."; "The same test file asserts both return false for status "completed" or "running" with an otherwise matching receipt, for a null receipt, for a receipt that is not JSON ("not json") or is the JSON null, for repairNeverStarted given as the string "true", and for reviewerUnavailable given as "" or as the boolean true."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-review-attempt-receipt-flags.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/roleLineage.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-review-attempt-receipt-flags-50119f5bc04c).

## 2026-11-26 — Completed arcadia/pin-ask-draft-scalar-rewrite

- **Did:** Completed Action arcadia/pin-ask-draft-scalar-rewrite from accepted evidence (Candidate b3087c0d2fb3815674fd973ced689f038e9a019a).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-ask-draft-scalar-rewrite.test.ts is a new test file that imports setTopLevelAskScalar from ../src/ask/agentAsk.js (lines 455-472) and asserts that setting request_id to "new" on the compact JSON draft {"agent_ask":"v1","request_id":"old","project":"arcadia"} returns {"agent_ask":"v1","request_id":"new","project":"arcadia"} plus one trailing newline, and that setting candidate_revision to "abc123" on {"agent_ask":"v1","project":"arcadia"} returns that object with "candidate_revision":"abc123" added as its last key, plus one trailing newline."; "The same test file asserts that for a block YAML draft whose lines are agent_ask: v1, request_id: old and project: arcadia, setting request_id to "new" changes only that line, to request_id: new; that a block YAML draft with no candidate_revision line is returned unchanged when candidate_revision is set; and that a JSON array draft such as [1,2] is returned unchanged."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-ask-draft-scalar-rewrite.test.ts, a new test file of at most 50 lines that imports only vitest and src/ask/agentAsk.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-ask-draft-scalar-rewrite-a1058ea75319).

## 2026-11-26 — Completed arcadia/pin-pointer-replace-current-action

- **Did:** Completed Action arcadia/pin-pointer-replace-current-action from accepted evidence (Candidate d6dc50da399431dd915020eb0b69744ce247cbc7).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-pointer-replace-current-action.test.ts is a new test file that imports replacePointer from ../src/dispatch/pointer.js (lines 322-335) and asserts that for a document whose frontmatter lines are slug: p, current_action: a1 and status: active, followed by a body line, replacing the pointer with a2 beside status changes only that line, to current_action: a2, and that for frontmatter lines slug: p, status: active and updated: x it inserts current_action: a2 on the line directly after status: active and changes nothing else."; "The same test file asserts that a current_action line in the body, below the closing frontmatter marker, is left unchanged; that frontmatter with no current_action line and no line for the given field throws "Managed document has no stable field beside which to insert current_action."; and that text with no frontmatter block throws "Managed document has no YAML frontmatter block to update.""; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-pointer-replace-current-action.test.ts, a new test file of at most 50 lines that imports only vitest and src/dispatch/pointer.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-pointer-replace-current-action-eb4c1a39f7a5).

## 2026-11-26 — Completed arcadia/pin-frontmatter-field-set

- **Did:** Completed Action arcadia/pin-frontmatter-field-set from accepted evidence (Candidate 471cf2cfd53df477d7c168203583b36b5db4a8cd).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-frontmatter-field-set.test.ts is a new test file that imports setFrontmatterField from ../src/dispatch/planActivationApply.js (lines 366-379) and asserts that for frontmatter lines slug: p, status: draft and updated: x followed by a body, setting status to active changes only that line, to status: active, and that setting active_plan to track-4 on frontmatter holding only slug: p appends active_plan: track-4 as the last frontmatter line, directly before the closing marker."; "The same test file asserts that when status is set, a status_note: x line stays unchanged and only the status: line changes; that a status: line in the body, below the frontmatter, stays unchanged; and that text with no frontmatter block throws "Managed document has no YAML frontmatter block to update.""; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-frontmatter-field-set.test.ts, a new test file of at most 50 lines that imports only vitest and src/dispatch/planActivationApply.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-frontmatter-field-set-ffd044d6b375).

## 2026-11-27 — Completed arcadia/pin-stop-production-question

- **Did:** Completed Action arcadia/pin-stop-production-question from accepted evidence (Candidate 33a5b72994fb0d859d89fa6ec4e84b4ffe33aba7).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-stop-production-question.test.ts is a new test file that imports asksToStopProduction from ../src/way/lookup.js (lines 655-672) and asserts it is true for "How do I stop production?", "stop everything", "Please HALT the production run", "turn the production off", "turn off production", "shut off the production", "shut everything off" and "where is the off button"."; "The same test file asserts it is false for "turn off notifications", "switch production off", "shut down production", "halt everything", "how do I start production" and "stop the timer"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-stop-production-question.test.ts, a new test file of at most 50 lines that imports only vitest and src/way/lookup.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-stop-production-question-c8fcaff5bc4a).

## 2026-11-27 — Completed arcadia/pin-evidence-secret-redaction

- **Did:** Completed Action arcadia/pin-evidence-secret-redaction from accepted evidence (Candidate 4aa09e7efac519040c7d0c9c6d7cb4449821a05d).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-evidence-secret-redaction.test.ts is a new test file that imports redactSecrets from ../src/sessions/validationEvidence.js (lines 323-338) and asserts it turns "API_KEY=abcdefgh1234" into "API_KEY=[redacted]", "DB_PASSWORD = abcdefgh12" into "DB_PASSWORD = [redacted]", the text SECRET="abcdefgh" and more into SECRET=[redacted] and more (the quotes go too), and "Authorization: Bearer abcdefghijklmnop1234" into "Authorization: Bearer [redacted]"."; "The same test file asserts it leaves unchanged "TOKEN=abc" (a value under 8 characters), "Bearer short" (under 16 characters), "key=abcdefghijkl" (a name with no credential word) and "all 12 tests passed"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-evidence-secret-redaction.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/validationEvidence.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-evidence-secret-redaction-35432926fe4e).

## 2026-11-27 — Agent Ask activate-track-5-standby-test-pins-20261126

- **Did:** Activated track-5-standby-test-pins-20261126 at pin-image-format-sniffing.
- **Result:** Operator-settled Plan transition. Previous Plan track-4-standby-test-pins-20261126 keeps status complete with completion state preserved. Authority: Decision 0301, answered A by the operator on 2026-11-26 ("Yes, A"): Rowan registers each new test-only standby track of the same kind without asking him, provided it passes independent review and the worker can merge every job (test files only, nothing touching authority); his press each night stays. Rowan g10 settled the Plan as an inactive draft through Ask rowan-g10-plan-track-5-standby-test-pins-20261126. This Ask carries the activation so it can be offered as one card for the operator's press. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent. Track 5 is the same path and kind of work as Tracks 2, 3 and 4 (test-only, one new tests/ file per Action, worker-mergeable), the shape Decision 0297 counts. Model and effort follow Track 4's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy (Opus) with high effort. This Ask registers and proposes only: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-27 — Completed arcadia/pin-image-format-sniffing

- **Did:** Completed Action arcadia/pin-image-format-sniffing from accepted evidence (Candidate c6bca2343823385e89c471ec94809c672279995c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-image-format-sniffing.test.ts is a new test file that imports sniffImageMimeType and parseImageDimensions from ../src/intelligence/artifacts/imageMeta.js (lines 11-33 and 53-117) and asserts sniffImageMimeType gives "image/png" for the 8-byte PNG signature 89 50 4e 47 0d 0a 1a 0a, "image/jpeg" for the bytes ff d8 ff, "image/gif" for the ASCII text GIF87a and for GIF89a, and "image/webp" for RIFF0000WEBP, and gives "application/octet-stream" for GIF88a, for RIFF0000WAVE, for the two bytes ff d8 and for an empty buffer."; "The same test file asserts parseImageDimensions returns { width: 640, height: 480 } for a 24-byte PNG with width 640 at byte 16 and height 480 at byte 20 (both 32-bit big-endian), and undefined for the same PNG cut to 23 bytes; returns { width: 640, height: 480 } for the 21-byte JPEG ff d8 ff c0 00 11 08 01 e0 02 80 03 followed by nine zero bytes, and { width: 32, height: 16 } for the 21-byte JPEG ff d8, then an APP0 segment ff e0 00 04 00 00, then ff c2 00 0b 08 00 10 00 20 03 01 11 00; and returns undefined for the first JPEG with its fourth byte changed to da (start of scan before any frame) and for the ASCII text GIF89a followed by five dots."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-image-format-sniffing.test.ts, a new test file of at most 50 lines that imports only vitest and src/intelligence/artifacts/imageMeta.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-image-format-sniffing-2872e8752e6c).

## 2026-11-27 — Completed arcadia/pin-strict-utc-timestamp

- **Did:** Completed Action arcadia/pin-strict-utc-timestamp from accepted evidence (Candidate 28ddd5d75d9967889fae85f95075266488ed567c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-strict-utc-timestamp.test.ts is a new test file that imports parseUtcTimestamp from ../src/agentWatch/contract.js (lines 106 and 129-131, with parseIsoInstant at 494-507) and asserts it returns 1795714605000 for "2026-11-26T17:36:45Z", 1795714605287 for "2026-11-26T17:36:45.287Z", 1795714605200 for "2026-11-26T17:36:45.2Z" and 1709164800000 for the leap day "2024-02-29T00:00:00Z"."; "The same test file asserts it returns null for "2026-11-26T17:36:45.1234Z" (four fraction digits), "2026-11-26T09:36:45-08:00" (an offset), "2026-11-26" (a date alone), "2026-11-26 17:36:45Z" (a space for T), "2026-11-26T17:36:45z" (a lowercase z), "2026-02-31T00:00:00Z" and "2026-13-01T00:00:00Z" (impossible dates), "2026-11-26T24:00:00Z" (hour 24) and ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-strict-utc-timestamp.test.ts, a new test file of at most 50 lines that imports only vitest and src/agentWatch/contract.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-strict-utc-timestamp-a88308278511).

## 2026-11-27 — Completed arcadia/pin-github-repository-url-check

- **Did:** Completed Action arcadia/pin-github-repository-url-check from accepted evidence (Candidate 966340ffc23ec6af50b29d55a0d64349f94439dc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-github-repository-url-check.test.ts is a new test file that imports validateGitHubRepositoryUrl and decodeStringArray from ../src/projects/setup.js (lines 129-139 and 150-165) and asserts validateGitHubRepositoryUrl returns "https://github.com/pmark/arcadia" unchanged, returns that HTTPS URL with the suffix .git appended, trimmed, when given it with two leading and two trailing spaces, returns the SSH form git@github.com:pmark/arcadia with the suffix .git appended unchanged, and returns null for "", for three spaces, for null and for undefined."; "The same test file asserts validateGitHubRepositoryUrl throws "Repository URL must identify a GitHub repository using HTTPS or SSH." for "http://github.com/pmark/arcadia", "https://gitlab.com/pmark/arcadia", "https://github.com/pmark", "https://github.com/pmark/arcadia/" and "https://github.com/pmark/arcadia/tree/main", and that decodeStringArray returns ["a", "b"] for the JSON text ["a"," b ","a",1,null,""] and [] for the JSON object {"a":1}, the JSON string "x", the text not json, "", null and undefined."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-github-repository-url-check.test.ts, a new test file of at most 50 lines that imports only vitest and src/projects/setup.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-github-repository-url-check-af596b3b71a1).

## 2026-11-27 — Completed arcadia/pin-build-route-declaration

- **Did:** Completed Action arcadia/pin-build-route-declaration from accepted evidence (Candidate f0db616f1ee8fd822b7d2096f29ccf7b9d62e3d5).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-build-route-declaration.test.ts is a new test file that imports declaresBuildRoute from ../src/sessions/packetLifecycle.js (lines 32-35) and asserts it is true for execution_route "build" with work_classification "agent" and for execution_route "build" with work_classification "autonomous"."; "The same test file asserts it is false for execution_route "build" with work_classification "requires_review" or "blocked", for execution_route "plan-run" with "agent", for execution_route null with "agent", and for an object with no execution_route and work_classification "autonomous"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-build-route-declaration.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/packetLifecycle.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-build-route-declaration-1ba5f79a7c81).

## 2026-11-27 — Completed arcadia/pin-defect-evidence-merge

- **Did:** Completed Action arcadia/pin-defect-evidence-merge from accepted evidence (Candidate 110af3795e11df79924ff4ac34c9f777ba93afb9).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-defect-evidence-merge.test.ts is a new test file that imports mergeEvidence, normalizeEvidence and summaryTokens from ../src/defect/signal.js (lines 38-53 and 75-81) and asserts normalizeEvidence returns ["a", "b"] for [" a ", "b", "a", "", "  ", "b "], mergeEvidence returns ["x", "y", "z"] for existing ["x", "y"] and incoming ["y", " z ", "x"], and mergeEvidence returns ["x"] for existing [" x "] and incoming []."; "The same test file asserts the spread of summaryTokens is ["dispatch", "tick", "fails", "queue", "empty"] for "The Dispatch tick FAILS when the queue is empty, again and again" and ["red", "main", "build", "broke"] for "CI-red on main: build_2 broke", and that summaryTokens of "a an to of" has size 0."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-defect-evidence-merge.test.ts, a new test file of at most 50 lines that imports only vitest and src/defect/signal.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-defect-evidence-merge-7c8a9255eaef).

## 2026-11-27 — Completed arcadia/pin-notes-entry-ranges

- **Did:** Completed Action arcadia/pin-notes-entry-ranges from accepted evidence (Candidate 0ff34bc27b8aaf1104c275d8a02d1e14ec729474).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-notes-entry-ranges.test.ts is a new test file that imports noteEntryRanges and noteEntries from ../src/learning/lessons.js (lines 346-356) and asserts that for the text made of the lines # Notes, a blank line, Intro, a blank line, ## First entry, body one, a blank line, ## How the cache works, cache text, a blank line, ## Second, body two, ### sub and more, each ending in a newline, noteEntryRanges returns exactly two entries: the first starts at 16 and ends at 76 and its text runs from ## First entry through the cache text line and its following blank line (the How the cache works heading starts no entry), and the second starts at 76, ends at 108 and its text runs from ## Second to the end, keeping the ### sub line."; "The same test file asserts noteEntries returns ["## x\n"] for the text "##  \n## x\n" (the line ## followed by two spaces is a blank heading and is dropped), returns [] for "no headings", and that noteEntryRanges returns [] for a ## a line that starts with a space."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-notes-entry-ranges.test.ts, a new test file of at most 50 lines that imports only vitest and src/learning/lessons.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-notes-entry-ranges-89c39fe59da6).

## 2026-11-27 — Completed arcadia/pin-review-item-work-kind

- **Did:** Completed Action arcadia/pin-review-item-work-kind from accepted evidence (Candidate 7887370d2d2e14dc44a3147c0fe0fb6e274a9052).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-review-item-work-kind.test.ts is a new test file that imports workKindForReviewItem from ../src/timeline/classify.js (lines 152-156) and asserts it returns { workKind: "verify", provenance: "review item asks a QA verdict" } for "QA pass or fail for PR 12" and for "qa FAIL on head", and { workKind: "review", provenance: "review item asks a code-review verdict" } for "Code review verdict"."; "The same test file asserts it returns { workKind: "govern", provenance: "review item is an approval gate" } for "QA passed", "QA", "code reviewer", "Review the code", "Approve the release" and ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-review-item-work-kind.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/classify.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-review-item-work-kind-852512a5794f).

## 2026-11-27 — Completed arcadia/pin-execution-tier-stronger-of

- **Did:** Completed Action arcadia/pin-execution-tier-stronger-of from accepted evidence (Candidate aea75473b8b526fa6171642bdca490a6f409ad00).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-execution-tier-stronger-of.test.ts is a new test file that imports minimumCapability and minimumEffort from ../src/execution/profiles.js (lines 314-323) and asserts minimumCapability returns "c3_systems" for ("c1_bounded", "c3_systems"), "c4_critical" for ("c4_critical", "c2_integrated") and "c2_integrated" for ("c2_integrated", "c2_integrated")."; "The same test file asserts minimumEffort returns "e2_standard" for ("e2_standard", "e1_brief"), "e4_rigorous" for ("e1_brief", "e4_rigorous") and "e3_deep" for ("e3_deep", "e3_deep")."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-execution-tier-stronger-of.test.ts, a new test file of at most 50 lines that imports only vitest and src/execution/profiles.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-execution-tier-stronger-of-76c7f1194dc1).

## 2026-11-27 — Agent Ask activate-track-6-standby-test-pins-20261127

- **Did:** Activated track-6-standby-test-pins-20261127 at pin-orientation-urgency-score.
- **Result:** Operator-settled Plan transition. Previous Plan track-5-standby-test-pins-20261126 keeps status complete with completion state preserved. Authority: Decision 0301, answered A by the operator on 2026-11-26 ("Yes, A"): Rowan registers each new test-only standby track of the same kind without asking him, provided it passes independent review and the worker can merge every job (test files only, nothing touching authority); his press each night stays. Rowan g11 settled the Plan as an inactive draft through Ask rowan-g11-plan-track-6-standby-test-pins-20261127. This Ask carries the activation so it can be offered as one card for the operator's press. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent. Track 6 is the same path and kind of work as Tracks 2 to 5 (test-only, one new tests/ file per Action, worker-mergeable), the shape Decision 0297 counts. Model and effort follow Track 5's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy (Opus) with high effort. This Ask registers and proposes only: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-27 — Completed arcadia/pin-orientation-urgency-score

- **Did:** Completed Action arcadia/pin-orientation-urgency-score from accepted evidence (Candidate 8beb8ae8c7d6e3eec57b0545bd22276a5a4276cc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-orientation-urgency-score.test.ts is a new test file that imports computeOrientationUrgencyScore from ../src/orientation/urgency.js (lines 8-13 and 23-36, with APPROACHING_LEAD_DAYS at staleness.ts:12-17) and, with now set to 2026-11-27T12:00:00.000Z, asserts it returns exactly 0.75, 0.55, 0.35 and 0.15 for critical, high, normal and low entries with dueAt null, 0.35 for a normal entry due 2026-12-07T12:00:00.000Z (ten days out, beyond its three-day lead) and 0.55 for a high entry due 2026-12-04T12:00:00.000Z (exactly its seven-day lead)."; "The same test file asserts, to 10 decimal places, that it returns 0.675 for a high entry due 2026-12-01T00:00:00.000Z, 0.875 for a critical entry due 2026-12-04T12:00:00.000Z and 0.275 for a low entry due 2026-11-28T00:00:00.000Z, and that it returns exactly 1 for a normal entry due at now itself and for a low entry due 2026-11-01T00:00:00.000Z (overdue)."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-orientation-urgency-score.test.ts, a new test file of at most 50 lines that imports only vitest and src/orientation/urgency.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-orientation-urgency-score-5a376a615cc2).

## 2026-11-27 — Completed arcadia/pin-scout-clock-validity

- **Did:** Completed Action arcadia/pin-scout-clock-validity from accepted evidence (Candidate eb37495af133fcaf24e0f139ecc55c69aad0abbd).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-scout-clock-validity.test.ts is a new test file that imports validScoutClock and the ScoutClockSample type from ../src/scout/admissionClock.js (lines 6-14 and 52-57) and asserts it is true for the scripted-fixture sample with bootId boot-a, wallMs 1000, monoStartMs 5, monoEndMs 5, uptimeMs 5 and uncertaintyMs 0, for that sample with wallMs, monoStartMs, monoEndMs and uptimeMs all 0, and for the host sample with bootId darwin:1:2, wallMs 1000, monoStartMs 100, monoEndMs 350 (a 250 ms span), uptimeMs 9000 and uncertaintyMs 1000."; "The same test file asserts it is false for that host sample with monoEndMs 351 or with uncertaintyMs 0, for that fixture sample with monoEndMs 4 (before monoStartMs), with uncertaintyMs 1000, with bootId of three spaces, with kind "other", with wallMs -1, with uptimeMs NaN or with wallMs Infinity, and false for null."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-scout-clock-validity.test.ts, a new test file of at most 50 lines that imports only vitest and src/scout/admissionClock.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-scout-clock-validity-f5524ed97c58).

## 2026-11-27 — Completed arcadia/pin-intelligence-resource-group

- **Did:** Completed Action arcadia/pin-intelligence-resource-group from accepted evidence (Candidate f7bb88f2aabbb8cf330819ee0ab10c000b9f7c67).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-intelligence-resource-group.test.ts is a new test file that imports resolveIntelligenceResourceGroup from ../src/intelligence/jobs/resourceGroup.js (lines 7-20) and, for routes given only executor, location and capability, asserts it returns "codex-cli" for executor codex-cli at location local, "claude-code-cli" for executor claude-code-cli at location cloud, "comfyui" for executor comfyui at location local, and "speech-local" and "speech-cloud" for executor speech at location local and at location cloud."; "The same test file asserts that for executor litellm it returns "litellm-local" at location local even with capability image.generate, "litellm-cloud-image" at location cloud with capability image.edit, and "litellm-cloud-text" at location cloud with capability text.generate and with capability imagegen (no dot after image)."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-intelligence-resource-group.test.ts, a new test file of at most 50 lines that imports only vitest and src/intelligence/jobs/resourceGroup.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-intelligence-resource-group-10e1d11c02e6).

## 2026-11-27 — Completed arcadia/pin-direction-target-parsing

- **Did:** Completed Action arcadia/pin-direction-target-parsing from accepted evidence (Candidate 928febe8200b6dcacc47fbccc6499cedf9f55012).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-direction-target-parsing.test.ts is a new test file that imports parseDirectionTarget and parseDirectionCorrelation from ../src/ask/directions.js (lines 34-50) and asserts parseDirectionTarget returns { projectId: "arcadia" } for { projectId: " arcadia " } and returns that same object for { projectId: "arcadia", plan: "track-6", action: "pin-x1" }, throws "Direction target must be an object." for null, for [] and for the string "arcadia", and throws "Direction target requires an explicit Project and, for an Action, its Plan." for { projectId: "a", action: "x" }, { projectId: "  " }, { projectId: "a", plan: "Bad_Plan" } and { projectId: "a", extra: 1 }."; "The same test file asserts parseDirectionCorrelation returns an object equal to its input for { requestId: "r1", fingerprint: 64 lowercase a characters, messageId: "m1", consumptionReceiptId: "c1", acknowledgmentReceiptId: "k1" }, and throws "Direction correlation must pin request, fingerprint, message and receiver receipt IDs." for that object with the fingerprint as 64 uppercase A characters, with an extra sixth key, with messageId " ", and for null."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-direction-target-parsing.test.ts, a new test file of at most 50 lines that imports only vitest and src/ask/directions.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-direction-target-parsing-550fdca9bf05).

## 2026-11-28 — Completed arcadia/pin-allowed-value-assertion

- **Did:** Completed Action arcadia/pin-allowed-value-assertion from accepted evidence (Candidate cda111724a073a6831258e7dfea4beab607f8bd7).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-allowed-value-assertion.test.ts is a new test file that imports assertAllowedValue from ../src/domain/constants.js (lines 132-140) and asserts it does not throw for label Status with value "open" or value "done" and the allowed list ["open", "done"]."; "The same test file asserts it throws an Error whose message is exactly "Status must be one of: open, done" for the values "Open", " open", "" and "closed" with that label and list, and an Error whose message is exactly "Kind must be one of: " for label Kind, value "x" and an empty allowed list."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-allowed-value-assertion.test.ts, a new test file of at most 50 lines that imports only vitest and src/domain/constants.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-allowed-value-assertion-937974aa676d).

## 2026-11-28 — Completed arcadia/pin-enrollment-request-identity

- **Did:** Completed Action arcadia/pin-enrollment-request-identity from accepted evidence (Candidate a916fdff524f59f04c7e6320709cc727f13f9230).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-enrollment-request-identity.test.ts is a new test file that imports resolveEnrollmentRequestIdentity and resolveEnrollmentRequestMode from ../src/sessions/enrollmentRequestProtocol.js (lines 14-45) and, passing an explicit environment object every time, asserts resolveEnrollmentRequestIdentity returns { requestId: "enroll:claude:abcd1234", callerId: "claude:abcd1234" } for agent claude with CLAUDE_SESSION_ID abcd1234, { requestId: "enroll:codex:thread-77", callerId: "codex:thread-77" } for agent codex with only CODEX_THREAD_ID thread-77, { requestId: "enroll:opencode:rt-000001", callerId: "opencode:rt-000001" } for agent opencode with ARCADIA_ENROLLMENT_RUNTIME_ID rt-000001 and OPENCODE_SESSION_ID ignored1, and { requestId: "request-0001", callerId: "caller-0001" } for agent claude with ARCADIA_ENROLLMENT_REQUEST_ID request-0001 and ARCADIA_ENROLLMENT_CALLER_ID caller-0001."; "The same test file asserts resolveEnrollmentRequestIdentity throws "Protected enrollment requires stable host-observable request and caller identities." for agent claude with an empty environment, for agent claude with only CODEX_SESSION_ID abcd1234, for agent codex with ARCADIA_ENROLLMENT_REQUEST_ID request-0001 and ARCADIA_ENROLLMENT_CALLER_ID short, and for agent codex with CODEX_SESSION_ID "has space"; and that resolveEnrollmentRequestMode returns "prepare" for an empty environment and for ARCADIA_ENROLLMENT_MODE of three spaces, "managed-launch" for " managed-launch ", "native-adopt" for native-adopt, and throws "Unknown enrollment mode." for launch."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-enrollment-request-identity.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/enrollmentRequestProtocol.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-enrollment-request-identity-5ffc8edd85f5).

## 2026-11-28 — Completed arcadia/pin-back-burner-surface-checks

- **Did:** Completed Action arcadia/pin-back-burner-surface-checks from accepted evidence (Candidate f86411d8e3a2e9aa235e9d0de455c0a9d6b870b5).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-back-burner-surface-checks.test.ts is a new test file that imports evaluateBackBurnerSurface from ../src/backBurner/surfacing.js (lines 36-101), passes an empty object as the database (none of these cases reads it) and now 2026-11-27T12:00:00.000Z, and asserts it returns { condition: { kind: "manual" }, fired: false, warning: null } for surface_kind null and for surface_kind manual, { condition: { kind: "date", date: "2026-11-20" }, fired: true, warning: null } for surface_kind date with surface_date 2026-11-20, and the same shape with date "2026-12-05" and fired false for surface_date 2026-12-05."; "The same test file asserts it returns fired false, warning "Invalid surface date: 2026-02-30" and condition { kind: "date", date: "2026-02-30" } for surface_date 2026-02-30; fired false, warning "Invalid surface date: " and condition { kind: "date", date: "" } for surface_kind date with surface_date null; and fired false, warning "Unknown surface predicate: no-such-check" and condition { kind: "predicate", name: "no-such-check" } for surface_kind predicate with surface_predicate no-such-check."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-back-burner-surface-checks.test.ts, a new test file of at most 50 lines that imports only vitest and src/backBurner/surfacing.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-back-burner-surface-checks-915bd915671d).

## 2026-11-28 — Completed arcadia/pin-intelligence-requirement-checks

- **Did:** Completed Action arcadia/pin-intelligence-requirement-checks from accepted evidence (Candidate 385cbb94ff69d8be7db7b04261b3dbd4b997dacb).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-intelligence-requirement-checks.test.ts is a new test file that imports validateRequirements from ../src/intelligence/validation/validateRequirements.js (lines 8 and 18-50) and, for requests given only capability and requirements, asserts it returns undefined for capability text.generate with no requirements, text.generate with structuredOutput true, image.generate with imageSize 1024x1024, transparency false and structuredOutput false, and image.edit with imageSize 1024x1024."; "The same test file asserts it returns 'requirements.structuredOutput is not supported for capability "image.edit".' for image.edit with structuredOutput true, 'requirements.imageSize is only supported for image capabilities, not "text.generate".' for text.generate with imageSize 1024x1024, 'requirements.imageSize "512x512" is not supported. Supported sizes: 1024x1024.' for image.generate with imageSize 512x512, 'requirements.transparency is only supported for image capabilities, not "text.generate".' for text.generate with transparency false, and 'requirements.transparency: true is not supported yet. Only "false" is accepted.' for image.generate with transparency true."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-intelligence-requirement-checks.test.ts, a new test file of at most 50 lines that imports only vitest and src/intelligence/validation/validateRequirements.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-intelligence-requirement-checks-6674b19098c7).

## 2026-11-28 — Agent Ask activate-track-7-standby-test-pins-20261127

- **Did:** Activated track-7-standby-test-pins-20261127 at pin-local-date-parts.
- **Result:** Operator-settled Plan transition. Previous Plan track-6-standby-test-pins-20261127 keeps status complete with completion state preserved. Authority: Decision 0301, answered A by the operator on 2026-11-26 ("Yes, A"): Rowan registers each new test-only standby track of the same kind without asking him, provided it passes independent review and the worker can merge every job (test files only, nothing touching authority); his press each night stays. Rowan g12 settled the Plan as an inactive draft through Ask rowan-g12-plan-track-7-standby-test-pins-20261127. This Ask carries the activation so it can be offered as one card for the operator's press. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent. Track 7 is the same path and kind of work as Tracks 2 to 6 (test-only, one new tests/ file per Action, worker-mergeable), the shape Decision 0297 counts. Model and effort follow Track 6's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy (Opus) with high effort. This Ask registers and proposes only: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-28 — Completed arcadia/pin-local-date-parts

- **Did:** Completed Action arcadia/pin-local-date-parts from accepted evidence (Candidate 40b11e85fc4342debc1670c912439788de36e20d).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-local-date-parts.test.ts is a new test file that imports localDateParts from ../src/utils/time.js (lines 5-11) and asserts it returns { year: "2026", month: "11", day: "07" } for the local Date new Date(2026, 10, 7, 9, 5) and { year: "2026", month: "01", day: "31" } for new Date(2026, 0, 31, 23, 59), each built with the local-time Date constructor, never an ISO string."; "The same test file asserts it returns { year: "2026", month: "12", day: "31" } for the local Date new Date(2026, 11, 31, 12)."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-local-date-parts.test.ts, a new test file of at most 50 lines that imports only vitest and src/utils/time.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-local-date-parts-2c2f38ef9aa0).

## 2026-11-28 — Completed arcadia/pin-timeline-actor-label

- **Did:** Completed Action arcadia/pin-timeline-actor-label from accepted evidence (Candidate 396326d17280c632b95fbb6a9cb1ca6ed52930af).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-timeline-actor-label.test.ts is a new test file that imports actorLabel and renderSources from ../src/timeline/render.js (lines 15-20 and 28-33) and asserts actorLabel returns "codex\u00b7gamma?" (U+00B7 middle dot) for tool codex, name gamma and confidence low, "claude" for tool claude with no name and confidence high, "unknown" for tool unknown with confidence low, and "opencode\u00b7beta" for tool opencode, name beta and confidence high."; "The same test file asserts renderSources returns ["2 sources read in 42 ms; 1 unreadable (shown as source_error)."] for two sources of 40 and 2 ms, one with an error, and ["0 sources read in 0 ms."] for an empty list."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-actor-label.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/render.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-timeline-actor-label-793a81e6cb16).

## 2026-11-28 — Completed arcadia/pin-workspace-relative-path

- **Did:** Completed Action arcadia/pin-workspace-relative-path from accepted evidence (Candidate 19e869f72deac43688643b35dc8964ccd10b33a0).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-workspace-relative-path.test.ts is a new test file that imports toWorkspaceRelativePath from ../src/workspace/paths.js (lines 57-59) and asserts it returns "mission_logs/a.md" for root /ws/root and path /ws/root/mission_logs/a.md, and "projects/x/y.md" for root /ws/root/ (trailing slash) and path /ws/root/projects/x/y.md."; "The same test file asserts it returns "../other/z.md" for root /ws/root and path /ws/other/z.md, and an empty string for root /ws/root and path /ws/root itself."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-workspace-relative-path.test.ts, a new test file of at most 50 lines that imports only vitest and src/workspace/paths.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-workspace-relative-path-d3333e186c82).

## 2026-11-28 — Completed arcadia/pin-sqlite-error-guards

- **Did:** Completed Action arcadia/pin-sqlite-error-guards from accepted evidence (Candidate b77b655044b75a86c26bc55fc96e40c888109fb2).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-sqlite-error-guards.test.ts is a new test file that imports SqliteNativeAddonAbiError, SqliteWorkspaceWriteDeniedError, isSqliteNativeAddonAbiError and isSqliteWorkspaceWriteDeniedError from ../src/db/nativeAddon.js (lines 47-49 and 76-78) and asserts isSqliteNativeAddonAbiError is true for a new SqliteNativeAddonAbiError("115", "108", "/bin/node") whose message contains "/bin/node is running Node ABI 115, but better-sqlite3 was built for ABI 108", and false for a plain Error and for null."; "The same test file asserts isSqliteWorkspaceWriteDeniedError is true for a new SqliteWorkspaceWriteDeniedError("/ws/db.sqlite3", "SQLITE_READONLY") whose message contains "SQLite could not write to the workspace database: /ws/db.sqlite3 (SQLITE_READONLY).", and false for an ABI error and for the string "x"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-sqlite-error-guards.test.ts, a new test file of at most 50 lines that imports only vitest and src/db/nativeAddon.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-sqlite-error-guards-d718712cbb0a).

## 2026-11-28 — Completed arcadia/pin-mission-log-markdown

- **Did:** Completed Action arcadia/pin-mission-log-markdown from accepted evidence (Candidate cfbff196dec1c0ea18cc243dc20a4054308d5fd6).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-mission-log-markdown.test.ts is a new test file that imports renderMissionLogMarkdown from ../src/markdown/missionLog.js (lines 30-62) and, for a log with created_at "2026-11-27T10:00:00.000Z", work_performed "Did A", result "Done", next_action "Next B", blockers null and artifact_impact null, project { name: "Arcadia" } and milestone null, asserts the output starts with the heading "# Mission Log: Arcadia" followed by the Date, Project and "Milestone: None" lines, includes the Blockers section reading None, ends with the Artifact Impact section reading None followed by a blank line, and has length 201."; "The same test file asserts that with no project the heading reads "Unassigned", and that with project null, milestone { title: "M1" } and the log fields created_at "c", work_performed "w", result "r", blockers "bl", next_action "n" and artifact_impact "ai", its first five lines are "# Mission Log: Unassigned", "", "Date: c", "Project: Unassigned" and "Milestone: M1", and its last five lines are "## Artifact Impact", "", "ai", "" and ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-mission-log-markdown.test.ts, a new test file of at most 50 lines that imports only vitest and src/markdown/missionLog.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-mission-log-markdown-716d877fef00).

## 2026-11-28 — Completed arcadia/pin-cli-failure-envelope

- **Did:** Completed Action arcadia/pin-cli-failure-envelope from accepted evidence (Candidate a52a2cf177f338836a888da16837408fc47e1370).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-cli-failure-envelope.test.ts is a new test file that imports createFailure from ../src/cli/response.js (lines 46-57) and, with the error given as the plain object { code: "VALIDATION_ERROR", message: "bad input", exitCode: 2, details: { field: "x" } } cast to createFailure's error parameter type (so no other src module is imported) and workspace "/ws", asserts it equals { ok: false, command: "arcadia status", workspace: "/ws", error: { code: "VALIDATION_ERROR", message: "bad input", details: { field: "x" } } }."; "The same test file asserts that for the same plain-object error with details {} and no workspace argument the workspace property is undefined and the result equals { ok: false, command: "arcadia status", error: { code: "VALIDATION_ERROR", message: "bad input", details: {} } }."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-cli-failure-envelope.test.ts, a new test file of at most 50 lines that imports only vitest and src/cli/response.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-cli-failure-envelope-ee8f8c84ffa4).

## 2026-11-28 — Completed arcadia/pin-plan-summary-shape

- **Did:** Completed Action arcadia/pin-plan-summary-shape from accepted evidence (Candidate 5d872ddabf5a75ca0c945017dde856aff23310ea).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-plan-summary-shape.test.ts is a new test file that imports isPlanSummary from ../src/docs/planSummaries.js (lines 84-90) and asserts it returns true for a complete summary with schema arcadia-plan-summary-v1 and one Action that has id, source_fingerprint, title, why and done_when."; "The same test file asserts it returns false for a wrong schema, for a title of two spaces, for an Action with only an id, for an empty source_fingerprint, and for null."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-plan-summary-shape.test.ts, a new test file of at most 50 lines that imports only vitest and src/docs/planSummaries.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-plan-summary-shape-6ebaad36de47).

## 2026-11-28 — Completed arcadia/pin-experiment-brief-path

- **Did:** Completed Action arcadia/pin-experiment-brief-path from accepted evidence (Candidate a84d143cfe968077f1cb849fa5293490115adb9e).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-experiment-brief-path.test.ts is a new test file that imports buildExperimentBriefRelativePath from ../src/markdown/experimentBrief.js (lines 19-31) and asserts it returns "artifacts/experiments/2026-11-27-arcadia-pinned-tests-go-experiment-brief.md" for project slug arcadia, opportunity "Pinned Tests: Go!" and the local Date new Date(2026, 10, 27, 12)."; "The same test file asserts it returns "artifacts/experiments/2026-01-02-arcadia-x-experiment-brief.md" for opportunity x and the local Date new Date(2026, 0, 2, 0, 30) (local-time constructor, never an ISO string), zero-padding the month and day."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-experiment-brief-path.test.ts, a new test file of at most 50 lines that imports only vitest and src/markdown/experimentBrief.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-experiment-brief-path-47943a4ba848).

## 2026-11-29 — Agent Ask activate-milestone-9-display-fixes-20261128

- **Did:** Activated milestone-9-display-fixes-20261128 at orientation-packet-due-today-wording.
- **Result:** Operator-settled Plan transition. Previous Plan track-7-standby-test-pins-20261127 keeps status complete with completion state preserved. Authority: the operator's own words. In a human-origin turn on 2026-11-28T20:41:21.894Z (Signal 21 transcript f9f4b2e7-c7c1-43fe-9335-bebc4d66be2d.jsonl, line 2709, uuid 9c7d8a0e-1a18-4d11-8806-30d2263a3b9e) he answered "Yes, tonight" to "Yes, make these four a new plan for tonight's card." The Plan was registered as an inactive draft by Ask rowan-g13-plan-m9-display-fixes-20261128 (PR #3219). This Ask carries the activation so it can be offered as one card for the operator's press at about 9 PM. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent, and nothing here starts production by itself. Model and effort follow Decision 0290 A: each Action names a src/ path, so the source-work tier is heavy and high. This is Milestone 9 in docs/milestones.md: the four display-text fixes (#3215, #3217, #3216, #3218) merge through the worker gate with no operator touch if every touched path passes isWorkerMergeSafePath, which was checked for all eight paths. Decision 0301 does not apply: this Plan is not test-only.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-11-29 — Completed arcadia/orientation-packet-due-today-wording

- **Did:** Completed Action arcadia/orientation-packet-due-today-wording from accepted evidence (Candidate cb72bb2a5b0c3060d83fb4d904627a1af97ddf88).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/orientation-composer.test.ts gains a test in the existing "orientation packet composition" describe, using the file's own entry() helper and its now (2026-07-21T12:00:00Z), that asserts composePacket([...], now).body for time_bound, high-priority entries: title "Pay rent" due 7 hours before now contains the line "- Pay rent (due today)" and does not contain "0d ago"; title "Send form" due 6 hours after now contains the line "- Send form — due today" (em dash U+2014) and does not contain "due in 0d". On main these two read "- Pay rent (due 0d ago)" and "- Send form — due in 0d", so the test fails before the fix."; "The same file pins the unchanged wording of one day or more, asserting these exact lines for time_bound, high-priority entries: due 2 days after now "- Renew passport — due in 2d"; due 2 days before now "- File taxes (due 2d ago)"; due 36 hours before now "- Book (due 1d ago)"; due 25 hours after now "- Book soon — due in 1d"."; "src/orientation/composer.ts changes only formatUrgentLine and formatApproachingLine: an entry whose Math.round(remaining) days is 0 reads "due today" in both lines, the effort suffix still follows unchanged, and no other function, export or import in the file changes. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3215. daysUntilDue (src/orientation/staleness.ts:37) returns fractional days, but formatUrgentLine and formatApproachingLine (src/orientation/composer.ts:160-172) test "today" only as remaining === 0, so an entry due 7 hours ago prints "(due 0d ago)" and one due in 6 hours prints "— due in 0d" (both confirmed by running composePacket on main d8205f348). Boundary rule, read from the code: the two lines already print Math.round(remaining) days, so the wrong text is exactly the set where Math.round(remaining) === 0, that is remaining in [-0.5, 0.5); naming that set "today" changes no output of one day or more (an entry due in 23 hours or 25 hours still reads "due in 1d"; a stricter Math.abs(remaining) < 1 rule would have changed those). Fix direction (the sketched logic was run against the same inputs and gave the strings in the criteria): ; formatUrgentLine, inside `if (remaining !== undefined && remaining <= 0)`: ; const daysAgo = Math.abs(Math.round(remaining)); ; return `${entry.title} (due ${daysAgo === 0 ? "today" : `${daysAgo}d ago`})${effortSuffix(entry)}`; ; formatApproachingLine, replacing the final return: ; return `${entry.title} — due ${days === 0 ? "today" : `in ${days}d`}${effortSuffix(entry)}`;"; "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/orientation/composer.ts (an existing source file, no new source file) and tests/orientation-composer.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-orientation-packet-due-today-wording-364bbc061550).

## 2026-11-29 — Completed arcadia/todo-clip-keeps-surrogate-pairs

- **Did:** Completed Action arcadia/todo-clip-keeps-surrogate-pairs from accepted evidence (Candidate 0504aadcac8f238643c278fbea5ff1e115b363bc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/orientation-operator-todo.test.ts gains a test that asserts operatorTodoUnavailableLine("x".repeat(118) + "🚦 tail") toBe "to-do unavailable: " + "x".repeat(118) + "🚦…" (U+1F6A6 then U+2026) and that encodeURIComponent of that line does not throw (it throws URIError on a lone surrogate). On main the line ends in a lone \ud83d before the ellipsis, so the test fails before the fix."; "The same file asserts, using its existing todo() and item() helpers, that formatOperatorTodoLines(todo([item(1, { title: "x".repeat(78) + "🚦 tail" })]))[1] toBe "x".repeat(78) + "🚦… → arcadia decision approve 1", and that for item(1, { answer: "y".repeat(118) + "🚦 tail" }) the text after " → " in line [1] toBe "y".repeat(118) + "🚦…"."; "The meaning of the maximum is stated and kept: it counts code points, an ASCII reason of 300 characters still gives "to-do unavailable: " + "x".repeat(119) + "…" (a new assertion), and every existing test in tests/orientation-operator-todo.test.ts (including the 120-character answer clip and the under-160 title clip) is unchanged and still passes. src/orientation/operatorTodoLines.ts changes only clip and operatorTodoUnavailableLine. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3217. clip (src/orientation/operatorTodoLines.ts:20-23) and operatorTodoUnavailableLine (lines 10-12) cut with slice(0, max - 1) on UTF-16 code units, so a cut inside an emoji leaves a lone high surrogate before the "…" (confirmed: operatorTodoUnavailableLine("x".repeat(118) + "🚦 tail") ends in "xxxx\ud83d…" on main). After the change "max" counts Unicode code points (what Array.from yields), not UTF-16 units; for text with no character above U+FFFF the result is identical, so every existing ASCII expectation holds. Fix direction (run against the same inputs; the 118-x case gave "to-do unavailable: " + 118 x + "🚦…"): ; clip, replacing its return: ; const points = Array.from(flat); ; return points.length > max ? `${points.slice(0, max - 1).join("")}…` : flat; ; operatorTodoUnavailableLine, replacing the inline clip so the reason uses the same helper: ; return `to-do unavailable: ${clip(flat, MAX_REASON_CHARS)}`;"; "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/orientation/operatorTodoLines.ts (an existing source file, no new source file) and tests/orientation-operator-todo.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-todo-clip-keeps-surrogate-pairs-54d9aae990e5).

## 2026-11-29 — Completed arcadia/digest-window-label-local-dates

- **Did:** Completed Action arcadia/digest-window-label-local-dates from accepted evidence (Candidate c8ad10a385f35c1997d97879c29f7840dbeb2ec7).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/narrative-digest-schedule.test.ts gains a test that runs completedWindow and describeWindow in a child process per zone, with cwd set to the repository root (path.resolve(import.meta.dirname, "..")) and env TZ set, using execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script]) where script is `const m = await import("./src/digests/schedule.ts"); const now = new Date(2026, 10, 28, 12, 0, 0, 0); console.log(JSON.stringify(["day", "week", "month"].map((p) => m.describeWindow(m.completedWindow(p, now)))));`. It asserts the parsed output toEqual ["2026-11-27", "2026-11-16 to 2026-11-22", "2026-10-01 to 2026-10-31"] for TZ America/Los_Angeles, and the same array for TZ Australia/Sydney. On main these zones give "2026-11-16 to 2026-11-23" with "2026-10-01 to 2026-11-01" (Los Angeles) and "2026-11-26" with "2026-11-15 to 2026-11-22" and "2026-09-30 to 2026-10-31" (Sydney), so the test fails before the fix even on a UTC CI runner (no workflow, vitest.config.ts or package.json script sets TZ; the CI jobs run on ubuntu-24.04)."; "The same file also gains an in-process test that needs no zone switch: describeWindow of hand-built windows whose start and end come from the file's own localMidnight() helper returns "2026-11-27" for { period: "day", start: localMidnight(2026, 10, 27), end: localMidnight(2026, 10, 28) }, "2026-11-16 to 2026-11-22" for the week localMidnight(2026, 10, 16) to localMidnight(2026, 10, 23), and "2026-10-01 to 2026-10-31" for the month localMidnight(2026, 9, 1) to localMidnight(2026, 10, 1). This test fails before the fix on any machine whose zone is not UTC and passes in UTC both before and after; the child-process test above is the one that proves the defect on CI."; "src/digests/schedule.ts changes only describeWindow and adds one import of the existing localDateStamp from ../utils/time.js; completedWindow, dueDigestWindows and every other export keep their behaviour, and the skipped label test stays skipped. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3216. completedWindow (src/digests/schedule.ts:25-29) builds its edges at local midnight, but describeWindow (lines 44-50) reads them back as UTC dates (start.slice(0, 10) and toISOString of end minus 1 ms), so the label is a day off west or east of UTC. Confirmed by running both functions in child processes with local now 2026-11-28 12:00: TZ=UTC gives ["2026-11-27", "2026-11-16 to 2026-11-22", "2026-10-01 to 2026-10-31"] (day, week, month); America/Los_Angeles gives ["2026-11-27", "2026-11-16 to 2026-11-23", "2026-10-01 to 2026-11-01"]; Australia/Sydney gives ["2026-11-26", "2026-11-15 to 2026-11-22", "2026-09-30 to 2026-10-31"]. The existing label test in this file is it.skip (commit f37dee4f8, "skip some flaky narrative digest schedule tests"); leave it skipped and unchanged. Fix direction (the fixed logic was run in all three zones and gave the UTC row in each): ; import { localDateStamp } from "../utils/time.js";   // existing helper, src/utils/time.ts:13-16, unchanged ; describeWindow, replacing its first two lines: ; const start = localDateStamp(new Date(window.start)); ; const endInclusive = localDateStamp(new Date(new Date(window.end).getTime() - 1));"; "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/digests/schedule.ts (an existing source file, no new source file) and tests/narrative-digest-schedule.test.ts (an existing test file, extended with new tests and no existing test changed or removed); no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-digest-window-label-local-dates-c1ff627c96d4).

## 2026-11-29 — Completed arcadia/activity-urgency-reason-wording

- **Did:** Completed Action arcadia/activity-urgency-reason-wording from accepted evidence (Candidate ab1bffeaca1782e993d0fb3178d0350ec7c22fc3).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/activity-urgency-wording.test.ts is a new test file that reaches urgencyReason through the exported buildActivityReport, with no change to src exports: it makes a temporary workspace (mkdtempSync under tmpdir(), initWorkspace from ../src/workspace/initWorkspace.js, removed in a finally or afterEach), and inside withDatabase from ../src/db/connection.js creates time_bound entries with createOrientationEntry from ../src/orientation/repository.js (source "cli", the stated priority, dueAt = now plus the stated hours, where now = new Date()), then calls buildActivityReport(db, { kind: "daily", startLocalDate: d, endLocalDate: d, now }) with d = now.toISOString().slice(0, 10). It maps the titles of report.urgent and report.becomingUrgent to their why and asserts: "Overdue 7h" (high, -7 h) is "due today"; "Due in 6h" (high, +6 h) is "due today"; "Overdue 30h" (high, -30 h) is "1 day overdue"; "Due in 30h" (normal, +30 h) is "due in 1 day". On main these read "0 days overdue", "due in 0 days", "1 days overdue" and "due in 1 days", so the test fails before the fix."; "The same file asserts the unchanged plural wording for the entries "Overdue 3d" (high, -72 h) "3 days overdue", "Overdue 2d" (high, -48 h) "2 days overdue", "Due in 2d" (high, +48 h) "due in 2 days" and "Due in 3d" (high, +72 h) "due in 3 days", created in the same workspace, and asserts no why in the report matches /0 days|1 days/."; "src/activity/report.ts changes only the two return statements of urgencyReason named in the Fix direction (and the two small constants they use); urgencyReason stays unexported, and collectUrgency, the scoring and every other function in the file are unchanged. The new test file imports only vitest, node built-ins and existing src modules, and no tests/helpers/ or tests/fixtures/ file is edited. Background and fix direction (evidence run on main d8205f348, logic verified by running it on the same inputs): Issue #3218. urgencyReason (src/activity/report.ts:315-324) tests "today" only as remaining === 0 although daysUntilDue returns fractional days, and its templates always say "days". Confirmed by running buildActivityReport against a temporary workspace on main: due 7 hours ago reads "0 days overdue", due in 6 hours "due in 0 days", due 30 hours ago "1 days overdue", due in 30 hours "due in 1 days"; two and three days read "2 days overdue", "due in 2 days", "3 days overdue", "due in 3 days". Same boundary rule as the packet wording: Math.round(remaining) === 0 reads "due today". Fix direction (run against the same entries and gave the strings in the criteria): ; in the `remaining <= 0` branch: ; const daysOver = Math.abs(Math.round(remaining)); ; return daysOver === 0 ? "due today" : `${daysOver} ${daysOver === 1 ? "day" : "days"} overdue`; ; in the approaching branch: ; const daysLeft = Math.round(remaining ?? 0); ; return daysLeft === 0 ? "due today" : `due in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}`;"; "Apart from the settlement records Arcadia writes, the change touches exactly two paths: src/activity/report.ts (an existing source file, no new source file) and tests/activity-urgency-wording.test.ts, a new test file; no other src/, tests/helpers/, tests/fixtures/, scripts/, apps/, .github/, docs/ or configuration path changes. Proof that the new tests pass and that lint is clean comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-activity-urgency-reason-wording-28cae78b790e).

## 2026-12-02 — Agent Ask activate-track-8-standby-test-pins-20261129

- **Did:** Activated track-8-standby-test-pins-20261129 at pin-timeline-instant-window.
- **Result:** Operator-settled Plan transition. Previous Plan milestone-9-display-fixes-20261128 keeps status complete with completion state preserved. Authority: Decision 0301, answered A by the operator on 2026-11-26 ("Yes, A"): Rowan registers each new test-only standby track of the same kind without asking him, provided it passes independent review and the worker can merge every job (test files only, nothing touching authority); his press each night stays. Rowan g14 settled the Plan as an inactive draft through Ask rowan-g14-plan-track-8-standby-test-pins-20261129-r2. This Ask carries the activation so it can be offered as one card for the operator's press. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent. Track 8 is the same path and kind of work as Tracks 2 to 7 (test-only, one new tests/ file per Action, worker-mergeable), the shape Decision 0297 counts. Model and effort follow Track 7's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy (Opus) with high effort. The Plan's dependencies chain its Actions, so each START card pins only the Actions that are ready when it is minted and later cards take the rest. This Ask registers and proposes only: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-12-02 — Completed arcadia/pin-timeline-instant-window

- **Did:** Completed Action arcadia/pin-timeline-instant-window from accepted evidence (Candidate 185cb2885a0456f03825564bb8dc6484f2e8efb5).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-timeline-instant-window.test.ts is a new test file that imports normalizeTime and inWindow from ../src/timeline/schema.js (lines 191-196 and 211-214) and asserts normalizeTime returns "2026-11-26T17:36:45.000Z" for the string "2026-11-26T09:36:45-08:00" and for new Date(Date.UTC(2026, 10, 26, 17, 36, 45)), "2026-11-26T00:00:00.000Z" for "2026-11-26", and null for "", null, undefined and "not a date"."; "The same test file asserts inWindow, for the window since new Date("2026-11-26T00:00:00Z") and until new Date("2026-11-27T00:00:00Z"), returns true for "2026-11-26T00:00:00.000Z" and "2026-11-27T00:00:00.000Z" (both edges are inside) and false for "2026-11-27T00:00:00.001Z", "2026-11-25T23:59:59.999Z" and "garbage"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-instant-window.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/schema.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-timeline-instant-window-9b06b1e1ed51).

## 2026-12-02 — Completed arcadia/pin-timeline-key-and-sha

- **Did:** Completed Action arcadia/pin-timeline-key-and-sha from accepted evidence (Candidate f4bd366a3d68d00aadebc2dd476053e688c771b4).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-timeline-key-and-sha.test.ts is a new test file that imports projectFromKey and shortSha from ../src/timeline/collectors/context.js (lines 190-194 and 196-198) and asserts projectFromKey returns { project: "arcadia", action: "pin-x" } for "arcadia/pin-x", { project: "arcadia" } for "arcadia", { project: "a", action: "b" } for "a/b/c", and {} for "", null and undefined."; "The same test file asserts shortSha returns "0123456789" for "0123456789abcdef", "abc" for "abc", and "" for "", null and undefined."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-key-and-sha.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/collectors/context.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-timeline-key-and-sha-53f6199cef64).

## 2026-12-02 — Completed arcadia/pin-timeline-claim-builders

- **Did:** Completed Action arcadia/pin-timeline-claim-builders from accepted evidence (Candidate 2f416962d984a70eceda87816cee406ebdafaa11).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-timeline-claim-builders.test.ts is a new test file that imports operatorActor, hostWorkerActor and actorFromProvider from ../src/timeline/identity.js (lines 210-215 and 242-248) and asserts operatorActor("typed it") equals { actor: { tool: "operator", name: null, tier: null, role: null, account: null, confidence: "medium" }, provenance: "typed it" }, operatorActor("typed it", "pmark").actor.account is "pmark", and hostWorkerActor("tick") equals { actor: { tool: "host-worker", name: null, tier: null, role: null, account: null, confidence: "high" }, provenance: "tick" }."; "The same test file asserts actorFromProvider("codex-cli")?.actor.tool is "codex", actorFromProvider("claude-code-cli")?.actor.tool is "claude-code", actorFromProvider("opencode-cli")?.provenance is "tool from provider opencode-cli", and actorFromProvider("gemini") and actorFromProvider(null) are null."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-timeline-claim-builders.test.ts, a new test file of at most 50 lines that imports only vitest and src/timeline/identity.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-timeline-claim-builders-67109995c150).

## 2026-12-02 — Completed arcadia/pin-short-branch-same-path

- **Did:** Completed Action arcadia/pin-short-branch-same-path from accepted evidence (Candidate 25c994bcb7ecf13a852ca7c0cdc8b15a79b8abbc).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-short-branch-same-path.test.ts is a new test file that imports shortBranch and samePath from ../src/git/worktrees.js (lines 50-52 and 399-401) and asserts shortBranch returns "claude/x" for "refs/heads/claude/x", "main" for "main", "refs/remotes/origin/main" for "refs/remotes/origin/main" (only a leading refs/heads/ is stripped), and null for null."; "The same test file asserts samePath returns true for "/a/b/../c" and "/a/c", and false for "/a/b" and "/a/c"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-short-branch-same-path.test.ts, a new test file of at most 50 lines that imports only vitest and src/git/worktrees.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-short-branch-same-path-a24da9040917).

## 2026-12-03 — Completed arcadia/pin-not-found-errors

- **Did:** Completed Action arcadia/pin-not-found-errors from accepted evidence (Candidate 039e4cb3f881d2ee1a293c14dffbb86b89bbb904).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-not-found-errors.test.ts is a new test file that imports workspaceNotFound, projectNotFound, milestoneNotFound, workItemNotFound and artifactNotFound from ../src/cli/errors.js (lines 78-80 and 88-102) and asserts each returned error's code, message, exitCode and details: workspaceNotFound("/w") gives "WORKSPACE_NOT_FOUND", "Workspace not found.", 3 and { workspace: "/w" }; projectNotFound("p1") gives "PROJECT_NOT_FOUND", "Project not found.", 3 and { projectId: "p1" }; milestoneNotFound("m1") gives "MILESTONE_NOT_FOUND", "Milestone not found.", 3 and { milestoneId: "m1" }."; "The same test file asserts workItemNotFound("w1") gives "WORK_ITEM_NOT_FOUND", "Action not found.", 3 and { workItemId: "w1" }, and artifactNotFound("a1") gives "ARTIFACT_NOT_FOUND", "Artifact not found.", 3 and { artifactId: "a1" }."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-not-found-errors.test.ts, a new test file of at most 50 lines that imports only vitest and src/cli/errors.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-not-found-errors-2c3f3f3ab940).

## 2026-12-03 — Completed arcadia/pin-ask-evidence-placeholder

- **Did:** Completed Action arcadia/pin-ask-evidence-placeholder from accepted evidence (Candidate e901ecb3fae9f51f4d8d4458b5a211af96af9566).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-ask-evidence-placeholder.test.ts is a new test file that imports requiresManagedDocumentTransition and evidenceHasPlaceholder from ../src/ask/agentAsk.js (lines 336 and 424-426) and asserts requiresManagedDocumentTransition returns true for each of "outcome", "milestone", "plan", "decision", "action", "log", "project_update", "complete" and "split", and false for "proposal", "artifact" and "auto"."; "The same test file asserts evidenceHasPlaceholder returns true for [{ note: "ok" }, { note: "x <" + "REPLACE: fill>" }] and false for [], for [{ note: null }] and for [{ note: "REPLACE:" }]."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-ask-evidence-placeholder.test.ts, a new test file of at most 50 lines that imports only vitest and src/ask/agentAsk.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-ask-evidence-placeholder-adf1f93e7a27).

## 2026-12-04 — Completed arcadia/pin-design-record-guards

- **Did:** Completed Action arcadia/pin-design-record-guards from accepted evidence (Candidate 7a9faf5e56a6b5a179f314b589622f7f648949ec).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-design-record-guards.test.ts is a new test file that imports lexicalRefusal and isSelfReferential from ../src/design/record.js (lines 109-116 and 93-95) and asserts lexicalRefusal returns "contains a NUL byte" for "a\0b" (written with the \0 escape), "is an absolute path" for "/etc/passwd" and for "C:\\x" (a Windows drive path), and "escapes its directory with .." for "../x" and for "a/../../x"."; "The same test file asserts lexicalRefusal returns null for "a/b.md", "dir/../x" and ".", and that isSelfReferential returns true for an object whose property points back at itself and false for { x: shared, y: shared } (one object shared twice, not an ancestor) and for { a: { b: [1, 2] } }."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-design-record-guards.test.ts, a new test file of at most 50 lines that imports only vitest and src/design/record.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-design-record-guards-f4da7aef6a40).

## 2026-12-04 — Completed arcadia/pin-duplicate-worker-remedy

- **Did:** Completed Action arcadia/pin-duplicate-worker-remedy from accepted evidence (Candidate c75b861b9c682396548687f84bf566c1e3ca6abd).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-duplicate-worker-remedy.test.ts is a new test file that imports duplicateWorkerRemedy from ../src/runtime/launchAgents.js (lines 131-143) and asserts duplicateWorkerRemedy("com.arcadia.worker", ["com.x.a", "com.x.b"]) returns exactly "This is the Arcadia-installed worker, but com.x.a, com.x.b also serves the same workspace. Keep this one and remove com.x.a: launchctl bootout gui/$(id -u)/com.x.a, then delete its plist." followed by the note " A cleanly-exited duplicate is not failover: launchd leaves it stopped, so reload it with launchctl kickstart -k gui/$(id -u)/<label> once the surviving worker is gone." (the same note ends every remedy), and that for com.arcadia.worker with [] it contains "Keep this one and remove <other-label>: launchctl bootout gui/$(id -u)/<other-label>"."; "The same test file asserts duplicateWorkerRemedy("com.other.thing", ["com.arcadia.worker"]) returns exactly "No Arcadia installer owns this label, and com.arcadia.worker already serves the same workspace. Remove this one: launchctl bootout gui/$(id -u)/com.other.thing, then delete its plist. Reinstalling would only add a third agent." followed by the same note."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-duplicate-worker-remedy.test.ts, a new test file of at most 50 lines that imports only vitest and src/runtime/launchAgents.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-duplicate-worker-remedy-0db27997c174).

## 2026-12-05 — Completed arcadia/pin-model-rule-describe

- **Did:** Completed Action arcadia/pin-model-rule-describe from accepted evidence (Candidate 5f92adbe4cdc3f405e9c1cb84823fd344652357d).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-model-rule-describe.test.ts is a new test file that imports describeModelRuleChoice from ../src/sessions/modelRule.js (lines 222-227) and asserts describeModelRuleChoice returns "Decision 0290 A chose m1 at medium (it is test work)." for a choice whose used model is m1, used effort medium, reason "it is test work" and departure null, and "Decision 0290 A chose m1 at default (r)." for used effort null, reason "r" and departure null."; "The same test file asserts it returns "Decision 0290 A selected m-opus at high (it is source work) and departed: no enabled binding offers it" for a choice that selected model m-opus at effort high, has reason "it is source work" and departure "no enabled binding offers it"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-model-rule-describe.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/modelRule.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-model-rule-describe-ca7461907af5).

## 2026-12-05 — Completed arcadia/pin-codex-validation-required-message

- **Did:** Completed Action arcadia/pin-codex-validation-required-message from accepted evidence (Candidate 6810a072c9176dadeecb110eaceb1c0b698ec497).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-codex-validation-required-message.test.ts is a new test file that imports codexValidationCommandsRequiredMessage from ../src/projects/setup.js (lines 15-20) and asserts codexValidationCommandsRequiredMessage("arcadia") returns exactly "Codex cannot prepare a build packet for this project until it declares at least one validation command. Run: arcadia project metadata arcadia --validation-command <command>"."; "The same test file asserts the message for "proj_42" ends with "Run: arcadia project metadata proj_42 --validation-command <command>" and contains "proj_42" exactly once."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-codex-validation-required-message.test.ts, a new test file of at most 50 lines that imports only vitest and src/projects/setup.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-codex-validation-required-message-22a0a4ea1a4b).

## 2026-12-06 — Completed arcadia/pin-experiment-guard-operations

- **Did:** Completed Action arcadia/pin-experiment-guard-operations from accepted evidence (Candidate ce892edb428fec4c210f84a0a9d66f4842965ace).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-experiment-guard-operations.test.ts is a new test file that imports isGuardedOperation from ../src/workspace/experimentGuard.js (lines 605-607) and asserts isGuardedOperation returns true for "services.restart", "services.stop" and "discord-bot.start"."; "The same test file asserts isGuardedOperation returns false for "services.status", "not-an-operation" and ""."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-experiment-guard-operations.test.ts, a new test file of at most 50 lines that imports only vitest and src/workspace/experimentGuard.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-experiment-guard-operations-da088df73fcc).

## 2026-12-06 — Completed arcadia/pin-digest-report-empty

- **Did:** Completed Action arcadia/pin-digest-report-empty from accepted evidence (Candidate f25a978c9a536e3a8396bf42ac5831ad6224fd55).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-digest-report-empty.test.ts is a new test file that imports reportIsEmpty and needsYouUnavailable from ../src/digests/report.js (lines 375-377 and 268-270) and asserts reportIsEmpty returns true for a report with totals.events 0, needsYou.items [] and risks [], and false when exactly one of them differs: totals.events 1, needsYou.items [1], or risks [{ text: "r" }] (the report objects are cast, since only those three fields are read)."; "The same test file asserts needsYouUnavailable("  disk \n  full ") equals { items: [], unavailable: "disk full", listLink: null } and needsYouUnavailable("   ").unavailable is "unknown error"."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-digest-report-empty.test.ts, a new test file of at most 50 lines that imports only vitest and src/digests/report.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-digest-report-empty-3015a3de84f8).

## 2026-12-07 — Agent Ask activate-track-9-standby-test-pins-20261129

- **Did:** Activated track-9-standby-test-pins-20261129 at pin-sanitize-output.
- **Result:** Operator-settled Plan transition. Previous Plan track-8-standby-test-pins-20261129 keeps status complete with completion state preserved. Authority: Decision 0301, answered A by the operator on 2026-11-26 ("Yes, A"): Rowan registers each new test-only standby track of the same kind without asking him, provided it passes independent review and the worker can merge every job (test files only, nothing touching authority); his press each night stays. Rowan g14 settled the Plan as an inactive draft through Ask rowan-g14-plan-track-9-standby-test-pins-20261129. This Ask carries the activation so it can be offered as one card for the operator's press. Under Decision 0157 that card is a per-run START card whose embedded planActivation settles this Ask when the operator presses it; the press is his own consent. Track 9 is the same path and kind of work as Tracks 2 to 8 (test-only, one new tests/ file per Action, worker-mergeable), the shape Decision 0297 counts. Model and effort follow Track 8's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy (Opus) with high effort. The Plan's two Actions, pin-sanitize-output and pin-plausible-agents, have no dependencies, so one START card can pin both. This Ask registers and proposes only: it grants no production START and answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status) and the operator's own press.
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-12-07 — Completed arcadia/pin-sanitize-output

- **Did:** Completed Action arcadia/pin-sanitize-output from accepted evidence (Candidate 204d2be1c375fd73ca5d04fc3e53e8705b9ea41c).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-sanitize-output.test.ts is a new test file that imports sanitizeOutput from ../src/sessions/validationEvidence.js (lines 312-320) and asserts sanitizeOutput returns "aredb" for "a\u001b[31mred\u001b[0mb" and "after" for "\u001b]0;title\u0007after", with the escape characters written as \u escapes in the test source, never as raw characters."; "The same test file asserts sanitizeOutput returns "x\ny\nz" for "x\r\ny\rz", leaves "t\tn\nq" unchanged, and returns "a?b?c" for "a\u0007b\u0000c" and for "a\u200bb\u202ec" (written as \u escapes)."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-sanitize-output.test.ts, a new test file of at most 50 lines that imports only vitest and src/sessions/validationEvidence.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-sanitize-output-53b68b56109d).

## 2026-12-09 — Agent Ask activate-track-10-standby-test-pins-20261129

- **Did:** Activated track-10-standby-test-pins-20261129 at pin-opencode-go-model-id.
- **Result:** Operator-settled Plan transition. Previous Plan track-9-standby-test-pins-20261129 remains draft with completion state preserved. Authority: Decision 0301, answered A by the operator on 2026-11-26: Rowan registers each new test-only standby track of the same kind without asking him, provided it passes independent review and the worker can merge every job (test files only, nothing touching authority); his own words and press stay. Track 10 was settled as an inactive draft and this Ask carries only its activation, so the exact preview fingerprint can be offered to the operator for his own approval words. Track 10 is the same path and kind of work as Tracks 2 to 9 (test-only, one new tests/ file per Action, worker-mergeable). Model and effort follow Track 9's activation Ask under Decision 0290 option A: each Action has exactly four acceptance criteria, so the tier is heavy with high effort. Its two Actions, pin-opencode-go-model-id and pin-bootstrap-plan-slug, have no dependencies, so one START card can pin both. Queue placement is explicit: --top, as for Track 9. Activation replaces the arcadia queue segment, so pin-plausible-agents leaves the queue and Track 9 returns to draft. Operator words on 2026-12-08 (N77 A, relayed by Signal, not read at source): no activation tonight; Track 10 activation words are not given, so this Ask is a preview only and applying it needs the operator's own words and the exact fingerprint. This Ask registers and proposes only: it grants no production START, answers no Decision, and production stays Off pending the separate START approval (the standing START grant, Decision 0241, read from arcadia start-run grant-status).
- **Next:** Continue from the governed Project pointer and execution queue.
- **Blockers:** None recorded by this settlement.

## 2026-12-09 — Completed arcadia/pin-opencode-go-model-id

- **Did:** Completed Action arcadia/pin-opencode-go-model-id from accepted evidence (Candidate 09d7fcdc660365bf21419dfa3eb692b067a6f365).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-opencode-go-model-id.test.ts is a new test file that imports isOpenCodeGoModelId from ../src/codingAgents/providerAdapters.js (lines 539-543) and asserts isOpenCodeGoModelId returns true for "opencode-go/glm-5" and "opencode-go/a/b", and false for "opencode/glm-5", "huggingface/x", "OpenCode-Go/x", "opencode-go" and "glm-5"."; "The same test file asserts isOpenCodeGoModelId returns false for "opencode-go/" (nothing after the prefix), "opencode-go/a b" (whitespace), "opencode-go/../x" and "opencode-go/a/../b" (path traversal)."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-opencode-go-model-id.test.ts, a new test file of at most 50 lines that imports only vitest and src/codingAgents/providerAdapters.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Advanced to the next eligible Action in the explicit queue order.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-opencode-go-model-id-4c9cd445062d).

## 2026-12-09 — Completed arcadia/pin-bootstrap-plan-slug

- **Did:** Completed Action arcadia/pin-bootstrap-plan-slug from accepted evidence (Candidate 0e4a133338ac330dc60916d7e7a68fc26ae7dd3b).
- **Result:** Every declared acceptance criterion was accepted as met: "tests/pin-bootstrap-plan-slug.test.ts is a new test file that imports bootstrapPlanSlug from ../src/projects/controlDocuments.js (lines 122-124) and asserts bootstrapPlanSlug returns "arcadia-bootstrap" for "arcadia" and "my-project-bootstrap" for "my-project"."; "The same test file asserts bootstrapPlanSlug returns "-bootstrap" for "" and "Mixed Case-bootstrap" for "Mixed Case" (the slug is not normalized)."; "No src/ change is made to make the test pass; if current behaviour differs from these assertions, the Session reports the mismatch instead of changing src/."; "Apart from the settlement records Arcadia writes, the change touches only tests/pin-bootstrap-plan-slug.test.ts, a new test file of at most 50 lines that imports only vitest and src/projects/controlDocuments.ts; no src/, tests/helpers/, tests/fixtures/ or other test file changes, and the test needs no network, timer, child process, database or live service. Proof that this file passes and lints cleanly comes from the required CI jobs on the pull request's head, not from the Session, which cannot run them under headless validation.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask auto-settle-arcadia-pin-bootstrap-plan-slug-27f609274cc3).

## 2026-12-24 — Completed arcadia/prepared-step

- **Did:** Completed Action arcadia/prepared-step from accepted evidence (Candidate af58c0a6748ca428b6c36a8938a21772dabdeb52).
- **Result:** Every declared acceptance criterion was accepted as met: "[REQ-001] Given a step part with a prepared message, when the operator opens the step on a phone, then the message and who it is for show in full and can be edited, and one tap opens the phone's share sheet, or copies the text where sharing is unavailable. Arcadia never sends it. Expected proof: component tests for both paths and phone screenshots."; "[REQ-002] Given a coordinator writes or rewrites a step that asks the operator to contact someone, then it can attach the message and the recipient through the existing step rewrite, which keeps the earlier wording, and the operator can put that wording back. Expected proof: tests of attaching, rewriting and restoring."; "[REQ-003] Given the operator says they sent it, then the step leaves the next-step list until a named check-back date, says who it now waits for, and closes with one sentence saying nothing more is needed for now. This wait never counts as postponing. Closing the share sheet without sending changes nothing. Expected proof: tests of the list, the sentence, the postponement count and a cancelled share."; "[REQ-004] Given a step without a prepared message, or the flag off, then the step looks and behaves as it does today. Expected proof: existing step tests pass unchanged, plus a flag-off test.".
- **Next:** Next ready Action in this inactive Plan: another-way.
- **Blockers:** None recorded by this settlement (Agent Ask complete-operator-steps-prepared-step-2026-12-24).

## 2026-12-24 — Completed arcadia/another-way

- **Did:** Completed Action arcadia/another-way from accepted evidence (Candidate 4a4578ae2259b54465d666968d396047550a18a7).
- **Result:** Every declared acceptance criterion was accepted as met: "[REQ-005] Given a step the operator has put off twice, when they open it, then beside Later it offers one different way forward: have the coordinator write the words, talk it through, or ask whether it is still needed. The existing return notice is unchanged and no second notice is sent. Expected proof: tests at zero, one and two postponements and a count of notices sent."; "[REQ-006] Given an open step, when the operator chooses Not doing it or Already done, then it closes with that reason in one tap, reusing the existing let-go and done records, can be undone, and is not offered again. Expected proof: tests for both reasons and for undo.".
- **Next:** Next ready Action in this inactive Plan: prove-on-phone.
- **Blockers:** None recorded by this settlement (Agent Ask complete-operator-steps-another-way-2026-12-24).

## 2026-12-24 — Completed arcadia/prove-on-phone

- **Did:** Completed Action arcadia/prove-on-phone from accepted evidence (Candidate 4ba084ca5e1fcd96be2da997218bcd15806495ed).
- **Result:** Every declared acceptance criterion was accepted as met: "[REQ-007] The same labelled sample task is walked before and after at phone width. The new walk needs no words written by the operator and fewer taps than the old one. The sample is never presented as an observed result. Expected proof: the paired walk with tap and word counts in the pull request, and pictures kept in the private workspace."; "[REQ-008] Acting, Later, declining, and returning after someone else finished each end in the right state. An urgent decision still reaches the home screen first and keeps its notification while a prepared step waits. When records cannot be read, the home screen says it could not check and never says nothing needs the operator. Expected proof: an automated browser check for each case."; "[REQ-009] Sharing and the copy fallback work on the installed app's private network address on a real phone browser, or the pull request states exactly which part was not tested there. Expected proof: the recorded check.".
- **Next:** Plan complete; every Action is done.
- **Blockers:** None recorded by this settlement (Agent Ask complete-operator-steps-prove-on-phone-2026-12-24-v2).
