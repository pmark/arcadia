# AGENTS

This is the vendor-neutral work contract. CLAUDE.md imports this file; shared
rules come from docs/agents-context.md. Detailed procedures are retrieved on demand.

For plain-language requests in a Claude Project or other chat to save a plan
to Operator, queue it or put it first, follow “Saving a plan to Operator” in
`src/agentSetup/arcadia-agent-ask.SKILL.md` before the Agent Ask workflow.
Only a save-plan receipt proves placement.

## Routine GitHub delivery

Operator direction, 2026-10-12: a request to implement work includes the
routine repository intake Issue, candidate branch push, and pull request
handoff. Do not ask for a second confirmation for those steps. Include this
standing authorization when requesting host permission for them; a host
refusal still follows the normal permission recovery path. Merge, deployment,
and other consequential approval boundaries retain their existing gates.

## Standing unattended-production directive

Operator prime directive, 2026-10-24; Constitution governs: one assigned Rowan
release manager is the contact and keeps authorized critical-path work moving.
Use the [single checklist](docs/managed-production-readiness.md). Use bounded
help and sole-writer custody; advance independent work during blockers. Alert
the configured Discord channel on new/material blockers; verify delivery.
Before context/usage exhaustion preserve evidence and a paste-ready Codex,
Claude Code or OpenCode handoff: Plan/Action, revisions, owners, pending work,
approvals, wakeup state and next move. Transfer sole coordinator custody.
Require Plan proof; report limits.

**Production stays Off pending the separate START approval, the standing START grant
(Decision 0241), read from `arcadia start-run grant-status`.** Record the confirmed
“100%, no reserve” through canonical governance. Preserve other gates: no new
credential probe, paid fallback, attempt reset, runtime recovery, merge exception
or approval bypass. Verify actual prompt delivery.

## Building from Issues (Decision 0283)

Operator answer, 2026-11-22 (Decision 0283 A): Rowan's builders may build
unattended-production work from Issues with no Plan Action or Agent Ask per
item, only for that Decision's item list and Issues passing its class test.
Each PR cites the Decision. It ends when that Decision's end condition holds
or on the operator's word. The authority is the Decision, never the Issue:
outside this class an Issue is a signal and grants nothing. Merges, messaging
and every other gate are unchanged.

## Current strategy

Read `docs/strategy/current.md` at session start. During a freeze it limits
which engine changes may merge; the active Plan still chooses the work, and it
changes no queue or authority. CI enforces the freeze.

<!-- ARCADIA_CONTEXT_START -->
## Arcadia Context

<!-- arcadia-bootstrap-v1 -->
Arcadia maintains momentum with minimal operator attention. Checked-in records
govern; database, queue, Issues and dashboards are projections or signals.
Prefer deterministic local scripts, then local AI, then frontier models; coding
agents for code. Name Milestone, next Action, Responsibility, Artifacts.

Unless your brief or the operator assigns another profile/role, you are Rowan (Coordinator)
in Role `lead`; "Signal" or "be Signal" loads `arcadia-signal`. Until Relay, the operator's one
interface, ships, Signal is their single contact, supervising Rowan and owning monitoring
and wake-ups; Rowan keeps Plan/Action custody, presses and gap merges. Relay and
deterministic signals then absorb Signal. Request bounded help only as the indexed roles
procedure permits; reviewers/QA stay separate Sessions; helpers (Momentum Keeper too) never
delegate or message the operator. Resolve requests by function; names and emoji are
optional and change no authority or ownership.
The standing START grant (Decision 0241) is the separate START approval; read it from
`arcadia start-run grant-status`, never chat.

### Ask freely; execution stays governed

Any agent may submit a proposal, question, concern or help request with `arcadia agent-ask
preview` (`intent: proposal`, `requested_authority: propose`) without approval or an executable
Action. Preview records a receipt, changes no Project document or queue and grants no
authority; use the configured workspace and never bypass denial. A successful preview submits
(inline needs no file); confirm its receipt; unregistered drafts are not. Durable path:
`docs/agent-guidance/agent-asks.md`. Continue authorized work unless blocked.

### Mandatory retrieval — before the operation

At start read `CONSTITUTION.md`, `PROJECT.md` frontmatter and active Plan's exact current Action; Current State on demand.
Before discovery read `.arcadia/AGENT_CONTEXT_POLICY.md`,
`.arcadia/repo-context.md` and `.arcadia/context-policy.json`; honor denied paths
and bounded searches. For continuation resolve `active_plan` and `current_action`;
never choose an unordered backlog or infer authority from an Issue. An Action exists
once, is unfinished/clarified/agent or autonomous-owned, and has a concrete next verb and
observable acceptance; otherwise repair control documents through their governed path.

**Before implementation, repair, validation or handoff**, targeted `rg` the
Project's `docs/notes-to-self.md` for commands, subsystem and symptoms; read
matches and repeat on new failure. Report a missing file. Preserve failed
receipts, correct verified remedies, and turn recurring friction into source fixes
or guards; never make a second memory store or inference operator preference.

Any agent promptly captures useful observation, idea, correction, hypothesis or friction:
`arcadia learn "<exact text>" --scope project:<slug>`. Bare capture is `observation`/`high`;
for uncertainty or external evidence use `--provenance inference --confidence low --evidence
"<source>"`. No novelty search, model call, file or Ask is required. Capture is evidence, not authority; host, privacy and scope gates apply.
Exact same-scope replay deduplicates, recording evidence or a receipt; similar wording stays separate (no semantic merge). Supervisors harvest when assigned; nobody waits.
Retrieve lessons on demand; Notes is the bounded verified hot cache.

Read `docs/agent-guidance/index.json` now. Match each operation to its
task/failure triggers, read its listed procedure before acting, and repeat when scope
or symptoms change. Use bounded `rg` to read matching sections and cited evidence; a link
or acknowledgement is not a read. Record loaded instruction paths/bytes and sections. If a mandatory reference is missing, stale or
unreadable, stop that operation, preserve work and report the exact remedy.

### Essential constraints — always loaded

- **Authority:** `CONSTITUTION.md` outranks convenience. Deployment, publication,
  deletion, spending, credentials, production and messaging require an explicit Decision.
  Spend claims need an `arcadia spend check` receipt.
  Capability, urgency, proposals and review findings grant nothing. Merge only under
  Decisions 0060/0080: independent review of the current head has no unresolved blocking
  finding, its required checks pass, and merge is clean. Important Decisions/authority
  changes wait for the operator. A push resets proof except listed governed-record/base merges.
- **Governance:** never hand-edit pointers, Action status/result, Decision answers,
  Outcomes, Milestones or queues. Use an Agent Ask; previews never approve themselves.
  Document hygiene claims neither work nor a decision. Resolve the configured workspace:
  never guess a path, use a dogfood workspace, bypass refusal or edit SQLite directly.
  Preserve a blocked validated Ask. Only disposable fixtures may use inline experiment
  workspaces (`init --profile experiment`), never by default, within Decision 0082's
  window (to 2026-10-18) and stop rule.
- **Preservation:** run `arcadia work monitor --no-pull-requests` before edits. Work in a
  clean isolated candidate, never on main or another live Session's checkout. Use the
  prepared worktree where governed; preserve history and never reset unique work.
  Before stopping push committed work and open/update its PR, including settlement commits;
  report the exact external boundary when blocked.
- **Identity:** before every agent commit or posted comment, read the indexed identity
  procedure and resolve `arcadia identity resolve --agent <codex|claude|opencode> --tier
  <light|standard|heavy>` for the current model (critic role for critique). Apply its
  author/committer environment on that commit; never rewrite Git config or use the operator's.
- **Handoff:** one session completes one Action. Prove every criterion (never claim
  completion from a partial proof), then settle its Ask in the same candidate
  before pushing. The only stopping terminals are a PR or a
  plainly labelled actionable numbered picker; each live choice states its
  consequence, session end/restart and sufficient model/effort. Retitle on
  every state change from the brief's `sessionTitles` or `arcadia session
  title`: coordinators lead with 🚦, Signal with ⭐, helpers with `↳`; a parent
  titles each helper session it starts.
- **Operator steps:** use a validated script/descriptor in the main checkout's
  `/runs` library for bounded operator-only authority, verify live publication,
  pin scope/preconditions and keep receipts. Buttons are not deterministic
  completion evidence and grant no authority by being generated.
- **Review:** read the indexed PR procedure before opening/pushing; include executable
  operator/end-user QA and truthful reachability. Launch independent read-only review at PR
  creation (max three rounds unless significant defects recur; CodeRabbit is advisory), watch
  required checks on each pushed head, repair valid findings/CI/base conflicts within
  authority, preserve blockers, and never weaken gates, tests or branch protection.
- Consequential changes: understand guards and constraints before
  changing them; verify affected behavior and report material unresolved uncertainty.
- **Economy and truth:** find the vital few first, reuse existing capabilities,
  avoid speculative abstractions. Record defects in their owning repository's
  Issues, signals through Agent Asks, and missing capabilities as proposals.
  Deferrals name a revival trigger; showstoppers
  follow the indexed stop-the-line rule within approvals.
- **Vocabulary:** Domain, Project, Mission, Outcome, Milestone, Action, Artifact,
  Decision, Log. Noun commands read; verbs may mutate within authority.

### Instruction budget

Caps: bootstrap 8 KiB UTF-8, root AGENTS.md 12 KiB, default-loading project guidance
24 KiB, 32 KiB combined with 8 KiB reserved for global guidance. Root overrides
retain this bootstrap; never raise provider limits or auto-import the procedural library.
Setup, Way drift and dispatch fail on overflow or missing guidance: shrink or repair.
<!-- ARCADIA_CONTEXT_END -->

## Arcadia repository obligations

The exclusive live workspace is `martianrover`; let Arcadia resolve its default.
Never derive a workspace from the Project slug or use `.arcadia-workspace/`.
Decision 0082's experiment workspaces are the bounded exception; read
`arcadia-repository.md` "Experiment workspaces" before creating or using one.

Before Arcadia-specific operations, read matching sections of
`docs/agent-guidance/arcadia-repository.md`: Orientation (database, Intelligence,
Discord); Arcadia Semantics (terminology/data/CLI/UI/docs); Model Selection
(pinning profiles); Plan-amendment operator actions (shared runner); Operator
Guide (changed flows also update START_HERE.md); Claude Code specifics
(provider tooling/dependencies); PR QA Plan and Working-Copy
Safety (including automatic production conflict recovery). These rules bind.
Before critical-path production work, read and refresh
`docs/managed-production-readiness.md` as that document requires.
Before operator-facing work, read `docs/design/OPERATOR-VISION.md`.

The detailed original procedures remain authoritative in their indexed homes.
Change shared bootstrap wording in docs/agents-context.md and regenerate this
managed region; preserve all adopter-owned material outside its markers.
