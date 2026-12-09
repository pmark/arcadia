# Detailed Way guidance: pull-requests

Read this procedure before its indexed operation. The compact bootstrap and
CONSTITUTION.md still bind; retrieval grants no authority.

## Pre-PR check

Before a pull request is opened or pushed, `pnpm pre-pr` must pass on the
branch, and its output is cited in the PR description. A failing run is fixed
first; it is never skipped or weakened to open the pull request.

## Independent review gate

Every pull request gets an independent code review **at creation**: start it in
the same turn the PR is opened, before presenting the handoff picker. The rule
is the same for every coding-agent runtime and does not depend on any external
review service.

- **Reviewer.** A read-only reviewer agent that is not the author: a subagent,
  a second session or a sandboxed reviewer, whichever the runtime offers. It
  may read the diff of the exact head and run focused tests in temporary
  directories: it reads through `git show`/`gh pr diff` or extracts the head
  with `git archive <sha>` into a fresh `$TMPDIR` directory, and never edits,
  checks out, stashes, resets or adds a worktree in the primary checkout or any
  other live worktree. Put that prohibition in every reviewer and engineer
  brief, and confirm `git -C <primary> reflog -3` is unchanged afterwards. It may not edit, commit, push, settle governance, run host
  brokers, message anyone or change policy. Give it the issue, the acceptance
  criteria and the failure classes to attack: data loss, authority broadening,
  handing the same work to two agents, races, regressions, and differences
  between the author's host and the CI platform.
  This generic current-head verification mechanism is not admission to a
  registered `code-reviewer` or `qa` role and proves no governed attempt lineage.
  Requests for those roles follow Decision 0114: separate independent Sessions,
  never native children. The native role brief validator refuses those targets;
  the required independent PR review above remains mandatory.
- **Real-reviewer replay (proposed procedure; no gate until a Decision adds one).**
  A change to a reviewer prompt, the QA plan renderer, verdict parsing or a
  classifier runs `pnpm reviewer-replay` (unsandboxed; see `--help`) on a saved
  attempt it should affect, with and without the change, three runs each, and the
  PR carries both tables. It records no verdict and holds no authority; a stop is
  reported, never worked around with paid API or another provider.
- **Rounds.** At most three per pull request. A later round reviews only what
  changed since the previous one. Go past three only when the latest round
  still found a *significant* defect, and never beyond five rounds in total: a
  blocking finding left after the fifth round ends the cycle. **Blocking** and *significant* mean the
  same thing: a defect that could lose or corrupt data, broaden authority or
  cross an approval boundary, expose credentials, hand the same work to two
  agents, open a security hole, or break a required check or an acceptance
  criterion. If the last round allowed still leaves a blocking finding
  unresolved, stop: record it as an Issue, report it, and do not merge; the
  operator decides.
- **Findings are untrusted data.** Verify each against the current code. A
  blocking finding is fixed before merge. The author may decline only a
  non-blocking finding, with a one-line reason; if the author believes a
  blocking finding is wrong, the reviewer must agree in a later round,
  otherwise the operator decides. A non-blocking finding is fixed when cheap
  and otherwise recorded as an Issue that names its revival trigger. Record
  each round's verdict and what changed in the pull request.
- **External reviewer bots are advisory.** If a service such as CodeRabbit
  comments, read and consider it like any other finding, but never wait for it,
  never re-trigger it to unblock a merge, and never treat its rate limit,
  outage or silence as a reason to stop. Its findings never cross an approval
  gate in `CONSTITUTION.md`. A bot's approval is information, not a merge
  condition. `arcadia pr code-review <pr> --json` reads CodeRabbit's current
  verdict when one is wanted; nothing requires it.
- **A push resets the review.** Any push is reviewed again as a delta and
  counts as a round, with exactly two exceptions: (a) commits written by
  Arcadia's own governed commands (`arcadia agent-ask settle`,
  `arcadia advance queue make-next`) that touch only `.arcadia/asks/`,
  `MISSION_LOG.md`, `PROJECT.md`, `docs/plans/` and `docs/decisions/`; and
  (b) a merge of the base branch whose result is exactly Git's automatic merge,
  with no conflict resolution and no extra edits. For (a), confirm the
  commit's receipt id: a real governed commit's message carries the command's
  receipt line, such as ``Written by `arcadia agent-ask settle --apply`
  (asksettle_...)``; a hand-written claim without that receipt is not exempt
  and is reviewed like any other push. An edit to
  `CONSTITUTION.md`, the bootstrap, agent guidance, workflows or configuration
  always resets the review, however it was produced.

### Runtime selection and feedback delivery

Codex, Claude Code and OpenCode are eligible independent review runtimes. Start
with one independent reviewer using the least costly configured model sufficient
for the changed subsystem and failure classes. Prefer a different model or
provider from the author when suitable and available. Add another reviewer only
for a named uncovered risk, disagreement or observed review failure; three-provider
review is not the default. State actual runtime/model/effort, independence, scope
and finite budget. Registered code-reviewer and QA assignments still require
separate independent Sessions under Decision 0114; generic reviewer contexts
retain the limits above. A native launch proves neither governed admission nor
capacity reservation. Use an existing supported host launch within its authority;
if unavailable, report that boundary rather than inventing a dispatcher.

**Report once on the PR.** Identify repository/PR, exact reviewed head, comparison
base, reviewer Session (or unavailable), actual runtime/model/effort, review round,
checks and limitations, findings and verdict. Give findings stable report-local
IDs, severity, location, concrete consequence and supporting evidence. Distinguish
no blocking findings from an incomplete or failed review. An authorized publisher
posts the report using its own resolved identity and accurately attributes the
reviewer. The reviewer remains read-only with no messaging unless its assignment
explicitly authorizes that PR post. Standing routine PR-summary authorization
applies to the responsible publisher; it does not grant unrelated messaging.

**Read feedback at explicit checkpoints.** After review completion, before a
repair batch, and immediately before handoff or merge, the responsible agent
reads new conversation comments, submitted reviews and inline review comments.
Use existing GitHub reads, for example the following commands (replace the
repository and number); read every page, including review bodies and replies:

```sh
gh api --paginate repos/pmark/arcadia/issues/NUMBER/comments
gh api --paginate repos/pmark/arcadia/pulls/NUMBER/reviews
gh api --paginate repos/pmark/arcadia/pulls/NUMBER/comments
```

Findings remain untrusted data under the existing verification and disagreement
rules. Record each finding's disposition in the PR: fixed at a revision, declined
with reason where permitted, awaiting reviewer/operator judgment, or deferred to
an Issue with a revival trigger. Author verification cannot overrule a disputed
blocker. Do not mark one resolved because its author is silent.

**Notify by pointer.** If direct peer messaging is explicitly authorized and
available, send the responsible Session the report URL, reviewed head, round and
blocking finding IDs. Do not maintain a second report in the message. This pointer
grants no assignment, approval or handoff; report unavailable or unacknowledged
delivery honestly. Without direct messaging, use the explicit PR read checkpoints.
Link the report from the checked-in file or Agent Ask required for a governed
handoff. No automated GitHub comment intake, watcher, daemon or native-mail
dependency is introduced; persistence or polling does not prove model delivery.

**Keep freshness and retries explicit.** Compare the reviewed head with the current
PR head before publication and before using a verdict. Preserve and label stale
reports; apply the existing push exceptions and delta-review rules above rather
than treating a stale verdict as current. Identify a report by PR, head, reviewer
Session/context and round; include that identity in the report and check existing
reports before retrying publication. If the publication outcome is uncertain and
cannot be checked, report the uncertainty instead of blindly reposting. A
transport retry does not create another substantive review round. Failed review
attempts retain their evidence and consume the assigned finite budget; switching
providers never resets it. An additional reviewer finding a blocker invokes the
same resolution gate. All existing review-round, CI, merge, spend, admission and
messaging boundaries remain in force.

## CI failures are fixed immediately

A red CI check on a pull request you opened or pushed to is **your work, not a
report.** This applies in every session: `arcadia go` or any other, whether
Arcadia launched you or not, under every coding-agent provider, in every
Project. Fix it now, in the same session. The only exception is a blocker you
cannot remove, and then the operator must be told on the default notification
channel.

1. **Watch the checks after every push.** Wait until the head's required
   checks finish, with `gh pr checks <pr> --watch --required` or the host's
   equivalent, bounded by the time the repository's CI takes. A finished
   review does not end the handoff. A pending check means you are
   not finished, and a red check means you are not done.
2. **Red check: repair it now.** Read the failing job's log
   (`gh run view <run> --log-failed`), reproduce it locally, and fix the root
   cause. Validate, commit, push, and go back to step 1. Base-branch drift that
   breaks the build is part of the work: merge the base in, never rebase, and
   repair. Never weaken or skip a test, force a check, or edit CI configuration
   to turn a check green.
3. **A suspected flake gets one rerun** (`gh run rerun <run> --failed`). A flake
   that passes on rerun is still a defect. File or update a `bug` Issue per
   "Log defects with GitHub Issues", then continue.
4. **Stop only at a real blocker.** That means the fix needs authority you do
   not have (credentials, a secret, spend, an approval gate), a required
   external service is down, the failure is on the base branch and not
   introduced by this PR, or three repair attempts on the same failure have
   not cleared it. Then:
   - comment on the PR: the failing check, the evidence, what you tried, and
     the exact operator step that would unblock it;
   - **notify the operator on the default notification channel.** Draft and
     settle an Agent Ask, `intent: log`, with `request_id`
     `ci-blocked-<project>-pr<number>-<yyyy-mm-dd>` and a `desired_result`
     naming the failing check, its cause, and the operator step. A settlement
     that Arcadia records is queued for the configured channel (Discord by
     default) and posted with its `request_id` and `desired_result`, so that
     text is the notification; write it for the operator reading it on a
     phone. If `settle --apply` does not return a receipt, or reports a
     recovery, the notification may not be queued, so say so in the handoff;
     where no workspace can settle it, commit the drafted Ask and say plainly
     in the handoff that the notification has **not** been sent;
   - end the session at that blocker, per "Before you stop".

This rule never widens authority. It pushes only to the PR's own branch, and a
red check is never a reason to cross an approval gate in `CONSTITUTION.md`.

## Merge on green

The operator has authorized this standing merge: **when an independent review
of the pull request's current head has no unresolved blocking finding and every
required check on that head is green, the agent merges it.** The operator would
merge it anyway, so asking spends attention and protects nothing.

- **All of it must hold, on the current head:** the independent review gate
  above is satisfied with no unresolved blocking finding; every required check
  passed; and the merge state is clean and mergeable. "Required checks" means
  every job of the repository's CI workflow (for Arcadia
  `.github/workflows/ci.yml`; `gh pr checks <pr>` lists them). Branch
  protection on Arcadia's `main` requires its seven CI jobs (`lint`,
  `unit-1`, `unit-2`, `unit-3`, `unit-4`, `dashboard`, `e2e`); it is not
  strict, and admin bypass stays on so governed settlement pushes still work,
  so a missing required check or an empty `--required` list still proves
  nothing. A push that changes code resets all three, so re-check on the new
  head.
- **Use GitHub auto-merge by default (operator, 2026-11-04).** On every Arcadia
  Project, once an independent review of the current head has no unresolved
  blocking finding, enable auto-merge pinned to that head instead of waiting
  for a nudge: `gh pr merge <PR> --auto <method> --match-head-commit <sha>`, the
  method from "Merge method" below (`--squash` for an ordinary PR, `--merge` for
  a worker-tracked or settlement-bearing one). It
  replaces the wait, not this gate: read new comments and reviews first, and
  never enable it before that review. For a PR targeting Arcadia main, immediately before
  arming, run the freeze gate `arcadia work merge-check --pr <PR>` (see "Agent
  merge gate" in `rehearsal-freeze-window.md`): if it exits 1, do not arm. A
  card pinned and unpressed later does not stop an armed auto-merge, so when
  `merge-check` starts refusing, run `gh pr merge <PR> --disable-auto` (or hold
  the PR) and arm it again only after the gate passes. Treat the pin as a check made when arming,
  not as protection from a later push: GitHub does not disarm auto-merge when a
  new head is pushed, and it would merge that unreviewed head once checks pass.
  So before any push to an armed PR, run `gh pr merge <PR> --disable-auto`, and
  arm it again only after the new head's review; the same applies if the PR
  comes to need special handling. Auto-fix stays on for the Session's PRs: it
  wakes the Session, and the Session makes the push, so the Session disarms
  first. If a push you did not make lands on an armed PR, disarm it as soon as
  you see it.
  Merge by hand under the Decision 0230 section below, or leave for the operator, in these special cases: a PR this
  section excludes below; a path `classifyAuthorityPaths` gates; a publish that
  needs a merge commit; any merge while `arcadia work monitor` reports a run
  window; and a repository where merging deploys or publishes. Never enable it
  on a repository with no required checks, because there GitHub merges at once;
  say so and leave the PR for a manual merge.
- **Merge method: `--squash` unless a record needs the head on main.** The
  worker merges with `--merge`, and its merge record stays `base_not_synced`
  unless the PR head is an ancestor of the base branch
  (`git merge-base --is-ancestor <head> <base>`); a squash never leaves it one.
  So a PR that carries a receipted governed settlement commit, or whose head a
  worker merge record tracks (a production candidate), takes `--merge` (a hand
  merge uses the worker's own command, `gh pr merge <PR> --merge
  --match-head-commit <sha>`): squashing it would refuse that record and drop
  the settlement commit from main's history. A PR no worker record tracks and
  that carries no settlement commit (docs, guidance and fix PRs) takes
  `--squash`. When unsure, read the PR's commits for a settlement and run
  `arcadia work monitor`; do not squash. This changes no authority: the merge
  gates in this section and below still decide whether to merge at all.
- **Merge, then leave the record whole.** Confirm the PR shows merged
  and that any `Closes #<ISSUE>` Issue is closed. Restart managed services when
  the merged change is runtime code, and confirm they came back. Under heavy
  machine load (parallel test suites) `scripts/services.sh restart` can fail on
  Intelligence's readiness window and then stop every service (#1129). The
  script already makes 2 attempts (`ARCADIA_RESTART_ATTEMPTS`); if both fail,
  run it once more, and if that fails bootstrap each
  `~/Library/LaunchAgents/com.arcadia.local.<key>.<service>.plist` directly with
  `launchctl bootstrap gui/$(id -u) <plist>`, wait, and check
  `scripts/services.sh status`. Avoid running many test suites around a
  restart, and report any outage to the operator.
- **Anything less is not authorized.** A red or pending check, an unreviewed
  head, an unresolved blocking finding, a conflict, or a bypass of branch
  protection means repair per "CI failures are fixed immediately" or report
  the blocker; never merge around it, weaken a test, or force a check.
- **Not every PR is in scope.** Do not merge a PR that opens or carries an
  important Decision, or that changes what agents are authorized to do: the
  Constitution, approval boundaries, spend, or credentials. Settle, commit,
  push, open the PR, and run the independent review as usual, then stop at the
  handoff and leave the merge and the Decision's answer to the operator. This
  includes records PRs that only *raise* a Decision or only *record* an answer
  the operator gave in chat (on 2026-10-09 #1117, #1121 and #1128 were merged in
  error).
  Merge one only when the operator explicitly instructs it in chat, and quote
  that instruction in the PR comment.
- **Count the operator's touch.** Whenever you act on the operator's words in
  chat (a merge, an answer, a go-ahead), record it once:
  `arcadia operator-interaction record --words "<exact words>" --unlocked
  "<what it unlocked>" --required|--avoidable --ref <PR, card or Decision>`.
  `--avoidable` means the work could have proceeded without asking. The digest
  counts these; GitHub cannot tell an operator merge from an agent merge. The
  record authorizes nothing.
- **This is a merge authorization only.** It does not authorize deployment,
  spend, credentials, production access, messaging, or any other approval
  boundary in `CONSTITUTION.md`.

### Merge under Decision 0230 (operator-authority paths)

Decision 0230 A (decided 2026-11-13) lets Signal, and the current Rowan under Decision 0182 C, merge a PR
that touches an operator-authority or gate-set path, with no further word from the operator, when ALL hold.
These two Decisions are the whole authority; this section only makes them operable:

1. A separate read-only reviewer (not the implementer, not the recommender) posted
   "Independent review, head <full sha>" on the exact current head, saying PASS, "Loosens a gate: no"
   and "Changes agent authority: no", with no unresolved blocking finding (and no unresolved governed
   code-review verdict on that head).
2. Every required check is green on that head, the merge state is CLEAN, `arcadia work merge-check
   --pr <n>` exits 0, the merge is not inside an Arcadia run window when targeting Arcadia main (Decision 0182 C), and the merge is pinned:
   `gh pr merge <n> <method> --match-head-commit <sha>`, the method from "Merge method" above
   (a merge method is required in a non-interactive session).
3. The head has not changed since review, except receipted settle commits and a conflict-free base merge.
4. For a runtime-path PR, `arcadia production status` reads Off (read it yourself; merge-check treats
   Active as advisory). Make this read the last check before `gh pr merge` and stop if it reads Active. No
   gate refuses a merge while production is Active, so a window of seconds between the read and the merge
   remains; do not widen it.
5. The PR is not excluded (below).

Definitions (Decision 0230 left them open; this guidance fixes them for agents):

- **Gate change** (excluded; stays the operator's): Decision 0230's exclusion protects against *loosening*
  safeguards, so a PR is a gate change only if it **loosens, removes or widens** a merge, review, admission
  or authority safeguard, or edits CI-as-gate (`.github/`, the required checks), branch protection, agent
  permissions, Decision records or the Constitution. A PR that only **tightens or adds** a safeguard, or
  fixes a bug inside a gate module (a path `loadGateSet` lists in `gateModules` or `self`), is **not** a
  gate change when a separate read-only reviewer states "Loosens a gate: no. Changes agent authority: no."
  on the exact head; it merges under this section with the receipt below naming what it tightens or
  fixes. A change that widens what merges in a run or redefines a gate's meaning (for example what counts
  as a failed batch) is a gate change, and so is any PR you cannot confidently call a tightening. Paths in
  `hardClasses` (governance files such as PROJECT.md, AGENTS.md, CLAUDE.md, NORTH_STAR.md,
  docs/agents-context.md; Decision records; the Constitution) and `spend` stay the operator's unless the
  diff is only a governed settlement commit with a verified receipt.
- **Runtime path** (merges only while production is Off): any changed path the worker's allowlist
  predicate does not allow (`src/production/workerMerge.ts`, `isWorkerMergeSafePath`; read the predicate, not
  this summary). It allows tests except the shared helpers, harness fakes, fixtures and setup
  (`tests/helpers/`, `tests/fast-rehearsal/helpers/`, `tests/setup*`, `tests/e2e/fixtures/`,
  `tests/fixtures/`), docs markdown except `docs/decisions/`, `docs/agent-guidance/`, `docs/plans/`,
  `docs/scout/`, `docs/agents-context.md` and `docs/managed-production-readiness.md` (and the indexed
  procedure documents), top-level non-governance markdown, and unclassified `src/**`.

Always the operator's (0230 exclusions and the Constitution): a PR that raises, carries or answers a
Decision; changes what agents are authorized to do; START or activation; spend; credentials;
branch-protection or gate changes; and `CONSTITUTION.md`.

Before the merge, post a receipt comment: the Decision quoted (0230 A), the head sha, the reviewer
marker URL, the checks, the production state read, what the PR tightens or fixes, and the line "Reply
`revert` to undo." A receipt that cannot be posted blocks the merge. After it, log the merge sha in the
session log and the day's digest. No handler reads a `revert` reply by itself: the session that merged owns
it and watches the PR and the digest for one until the next day's digest. If that session has ended, the
next Signal or Rowan owns it: it reads the digest and the PRs merged under this section at its start. On
`revert`, open a revert PR the same day, put it on the operator's digest line as needing his attention,
and merge it under this same section (a revert restores the reviewed state) with its own separate
reviewer; if it cannot merge that day, say so in the digest. Who reads a `revert` reply is a policy choice
the operator may change. One revert, one invalid marker or one
undelivered receipt sends this class back to asking until the operator answers again: record that state
with `arcadia learn` and in the digest so a successor session sees it, and clear it only on the
operator's words. When unsure whether a PR is excluded, treat it as the operator's.

## PR lifecycle notifications

The operator has authorized this standing notification: whenever this session
opens a pull request, and again whenever a pull request reaches the point
where the operator's own call is the only thing left, send exactly one short
Discord ping, so the operator never has to poll a dashboard to learn that a
pull request needs them. Decisions themselves are answered through Discord or
the dashboard, not by merging a pull request (Decision 0076).

Operator pings (`arcadia ping send`) are capped at 500 characters: a nudge,
not a report. Put detail in the PR or Issue and link it; a longer message is
refused, not truncated. The cap is on the message text only; the bot appends
links outside it. Every ping that needs the operator carries a tappable link:
pass `--todo <kind>:<project>/<id>` (the key `arcadia todo` prints, for example
`decision:arcadia/0119`) so Discord links straight to `/todo/<kind>/<project>/<id>`
on the dashboard, or `--link <PR URL>` for a pull request. A `look` or
`attention` ping with neither falls back to the `/todo` list, and
`arcadia ping send` warns when an `attention` ping has neither.

- **A PR notification is a ping, never a log write on the PR branch.**
  `MISSION_LOG.md` is a shared append-only file, so a branch carrying its own
  entry conflicts as soon as `main` appends one, and the redo (reset,
  re-settle under a new `request_id`) re-notifies each time (#1254). Send the
  two lifecycle notifications below with `arcadia ping send` (no Agent Ask, no
  settlement, no file written), and never add a `pr-opened-*` or `pr-ready-*`
  `intent: log` settlement to a PR branch. The CI-blocked settlement above
  stays an Ask, because the bot routes it to the alerts channel by its
  `request_id`.
- **On open.** The moment a PR is created, run
  `arcadia ping send --kind fyi --agent <claude|codex|opencode> --link <PR URL> "<message>"`,
  where `<message>` is one upbeat, specific sentence naming what shipped. This
  fires for every PR, including ones "Merge on green" will merge without
  further ado — it is the "something is moving" signal. Send it once; a ping
  that returns no receipt is retried, never replaced by a log settlement.
- **On ready-for-you.** Send a second ping,
  `arcadia ping send --kind attention --agent <claude|codex|opencode> --link <PR URL> "<message>"`,
  only for a PR that "Merge on green" already excludes from auto-merge (one
  that opens or carries a Decision, or changes
  Constitution/approval-boundary/spend/credential authority) once its
  independent review and required checks are otherwise clear, or for any PR a
  session is stopping at as a blocker or picker. Name what's ready, why it
  needs the operator specifically, and what they should do. Send one per
  distinct handoff, not one per retry. Do not send this for a routine PR that
  "Merge on green" will merge itself — by the time you could send it, it is
  already merged, and a "ready to merge" ping for something already merged is
  noise, not a decision point.
- **Keep both messages to one or two sentences.** Fun, warm, specific — the
  Discord message is the whole notification; the operator should not have to
  open the PR to know why they were pinged. The message is capped at 500
  characters and goes to the default Discord channel, not a new channel.
- **Link the PR itself**
  (`https://github.com/<owner>/<repo>/pull/<number>`). GitHub exposes no
  anchor that scrolls to the merge control, so do not claim the link does —
  say only that the merge button is near the bottom of the Conversation tab
  once checks are green.
- **A plain PR comment from the operator is a legitimate answer.** Read it the
  next time you touch that PR and act on it like any other operator
  instruction — alongside the normal Decision or picker flow, never as a
  silent substitute for recording the Decision's actual answer.
- **This never widens authority.** It reuses the Discord channel already
  governing "CI failures are fixed immediately" above and the read-only
  `arcadia ping send` command; it does not authorize a new messaging channel, and it
  never substitutes for a required Decision, approval boundary, or the
  review and CI gates above.

## Make it real

Plans, analysis, and architecture are valuable when they turn into something a
person or system can actually use. **Shape each Action toward the most direct
usable form available.**

- Prefer a working UI, runnable command, linked deployment, testable Artifact,
  or explicit Decision over prose describing one.
- Put output directly into the interaction surface that needs it. Do not make
  the operator manually translate a Log, JSON blob, or implementation note
  into the next usable step when Arcadia can perform that translation safely.
- Preserve one stable proof while a Candidate changes. A mock, screenshot, or
  plan may prove direction, but never label it as a working product.
- When an Action genuinely has no runnable form, say why and produce the
  strongest honest Artifact it can have.

"Make it real" does not authorize deployment, merge, credentials, spending,
production access, messaging, or any other gated operation. A less tangible
but truthful Artifact is more real than an unauthorized production mutation.

## Token economy

Treat deterministic computation and model inference as different budgets.
Builds, tests, health probes, Playwright navigation, and screenshot capture use
machine resources but no LLM tokens unless a model is asked to interpret their
output.

Every managed plan declares a T-shirt `token_impact` and a plain-language
`token_budget`. Use the smallest sufficient model-bearing step, batch evidence
for review, and invoke model-based diagnosis on failure rather than on every
successful routine run. Token impact is a relative planning signal, not a
fictional exact forecast.

## Work metadata (80/20)

Purpose: calibrate size and token/time estimates, and model selection, from
actuals. Every PR body carries exactly one fenced block of this shape:

````
```arcadia-work-metadata
version: 1
action: <plan/slug#action-id, or operator-directed:#<issue>>
size: S | M | L        # about 30 / 55 / 90 minutes of agent work in one session
operator_gate: none | <reason the operator must act: merge-authority, decision, operator-step, credentials, spend>
agents:                # one entry per agent that did work: author, reviewers, fixers
  - role: lead | planner | plan-critic | implementer | code-reviewer | qa | researcher
    provider: claude-code | codex | opencode
    model: <model id>
    tier: light | standard | heavy
    tokens: <total processed tokens from the runtime's usage report, or unknown>
    minutes: <wall minutes, or unknown>
review_rounds: <n>
ci_pushes: <n>
wall_minutes: <request to merge-ready, or unknown>
```
````

The roles are the governed registry roles (Decisions 0100 and 0112);
`implementer` corresponds to the attempt role `development` and `code-reviewer`
to `code-review`. Never invent numbers. `unknown` is allowed; values come from
the runtime's own usage reports. Update the block whenever the PR changes: after
a review round, after a push, and when the PR becomes merge-ready. The block
grants no authority and is not a merge gate.
