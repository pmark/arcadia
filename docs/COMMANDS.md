# Arcadia Command Guide

## Governed specialist roles

Read the seven canonical roles and render a bounded brief from the repository:

```sh
node --import tsx src/cli.ts roles --json
node --import tsx src/cli.ts roles show researcher
node --import tsx src/cli.ts role brief --role researcher --agent codex --tier light --specialization 'database migration research'
```

For an existing Action add `--action '<plan-slug>#<action-id>'` and optionally
`--repo <repository>`. `--json` returns a structured brief. These commands make
no model calls, write no workspace state and do not claim or admit a Session.
The tier selects the displayed model/identity; it does not change the running
agent. Unknown roles and unsafe specialization labels fail.

For an explicitly authorized native delegate, add `--requested-by lead --depth 0`
to `role brief`. Both options must be supplied together. This validates supplied
policy labels only: only top-level Lead can prepare planner, plan-critic,
implementer or researcher at depth 1. Nested/unknown targets and code-reviewer/QA
native targets fail; review and QA require separate independent Sessions.
Pass the full brief plus bounded assignment and mandatory arcadia-role skill read
to existing Codex `spawn_agent` or Claude `Agent`. Native dispatch requires host
authorization and records its own launch evidence; this command launches nothing.
Governed capacity admission remains unavailable. Use installed `arcadia` and the
installed role skill in adopting Projects; missing skills stop dispatch until
installed. Lead and implementer never write concurrently.

The registry is `config/defaults/agent-roles.json`. Optional read-only workspace
`config/agent-roles.json` overrides use schema `arcadia-agent-roles-v1` and a
`roles` object keyed by registered ID, with only `default_tier` and
`default_effort` patches; authority fields cannot be overridden. For example:
`{"schema":"arcadia-agent-roles-v1","roles":{"researcher":{"default_tier":"standard"}}}`.
Pass `--workspace` or let Arcadia resolve its configured workspace; never infer
one from a Project slug. Model bindings use the existing coding-agent-models
registry. Action launch briefs include the canonical Lead charter, preserving
existing launcher ownership and sole-writer constraints.

Use the repository's [shared role skill](../.agents/skills/arcadia-role/SKILL.md) and
[supervisor skill](../.agents/skills/arcadia-supervisor/SKILL.md) for the common protocol and assigned
supervision. Supervisor event automation and enforced caps remain unavailable;
the installed release-manager skill remains usable.

### Log a bug without searching for duplicates: `arcadia bug`

```bash
arcadia bug "loop tick crashes when the plan file is missing" --evidence logs/tick.log
arcadia bug --dry-run "same bug, other words"    # say what would happen, write nothing
```

First slice of #2379. It searches the owning repository's open and closed
Issues (default: this checkout's GitHub origin; `--repo owner/name` overrides),
then prints one receipt: **created** (new Issue), **appended** (a comment on the
matching open Issue, with a recurrence count), **regression** (a new Issue that
links the closed match; it never reopens or closes one) or **unchanged** (this
exact text and evidence is already recorded). Matching is deterministic: the bug
key printed in every report it writes, then word similarity with the Issue title.
It writes only Issues and comments. Not yet built: matching `arcadia learn`
lessons and governed Actions, and promoting recurring lessons.

### Run the local LiteLLM proxy: `arcadia local`

```bash
arcadia local status              # running? healthy? budget, served and parked models, checks
arcadia local budget 0            # no paid spend: paid models stop being served
arcadia local budget 20 --duration 30d --restart
arcadia local start | stop | restart
arcadia local key set             # prompted by the keychain; or pipe the key on stdin
```

The operator's only interface to the local LiteLLM proxy (Part of #2376). Never
edit its YAML by hand. Budget 0 is not LiteLLM's `max_budget: 0` (LiteLLM reads
that as no budget): it parks every paid model in
`arcadia-local-parked-models.yaml` beside the config and removes `max_budget`,
so only local models are served. A positive budget puts them back under
`max_budget`. Provider keys live in the macOS keychain only; a budget change is
refused while one is still written in the config. A change takes effect on
`arcadia local restart` (or `--restart`). The Operator app reaches the same code
through `LoopApi.localStatus`, `localSetBudget`, `localControl` and
`localSetKey`. Details: `docs/intelligence/LITELLM_CONFIGURATION.md`.


This guide shows the most common command paths for daily use.

All examples use:

```sh
WORKSPACE=./tmp/demo-workspace
```

## Initialize A Workspace

```sh
pnpm arcadia init "$WORKSPACE"
```

## Capture Intent

Use `capture` when you have natural-language intent and want Arcadia to structure it as an Action.

```sh
pnpm arcadia capture \
  --workspace "$WORKSPACE" \
  --text "Generate status report" \
  --json
```

Safe known Actions are placed in `work_queue` as `autonomous`. Ambiguous Actions are placed in `requires_review`.

```sh
pnpm arcadia capture \
  --workspace "$WORKSPACE" \
  --text "Improve Rebuster candidate review flow" \
  --json
```

## Ask Natural Language

Use `ask` when you want Arcadia to resolve a natural-language request through Phase 3 intent registries, create an audit record, create an Action, and create a workflow plan.

```sh
pnpm arcadia ask \
  --workspace "$WORKSPACE" \
  "Create a new blog site named MartianRover Field Notes." \
  --json
```

When a request needs Codex, Arcadia writes a prompt packet under `prompts/codex/<invocation-id>/` and records the invocation. It does not invoke Codex, deploy, publish, use credentials, or make unsafe changes by default.

### Prepare a new software Project idea

Use the explicit Project path when the input should become active planning work
rather than a Back Burner item:

```sh
pnpm arcadia project prepare \
  "Teacher Commons" \
  "A calm web app where teachers exchange classroom resources and keep attribution intact." \
  --workspace "$WORKSPACE" \
  --path /path/to/teacher-commons \
  --json
```

The response reports **Project Work**, **Plan First**, and **Codex**
responsibility, plus the Project, managed planning Action, packet, Decision,
and exact approval trigger. Preparation writes the valid managed pointer chain
and coding-agent context but invokes no model and starts no Run. Omit `--path`
to use the workspace Projects directory. Existing Project names, registered
repositories, `PROJECT.md` files, and managed plans are never overwritten.

After the approved read-only planning Run produces a validated Artifact,
accept its Planning Decision with `arcadia review approve <decision>`. For this
explicit Project-preparation workflow, acceptance deterministically updates the
checked-in plan first: the planning Action becomes done and its smallest useful
follow-up goal becomes exactly one clarified current Codex Action. Arcadia then
syncs that Action and prepares one immutable build packet. The response includes
the promoted Action, packet path, and exact `arcadia work run ...
--allow-codex-build` trigger. Acceptance itself starts no build Run. Repeating
the acceptance returns the original receipt; stale or malformed planning output
is refused without moving the managed pointers. Other planning workflows keep
their existing acceptance behavior.

### Shelve and resurface an idea

`ask --back-burner` uses the existing deterministic Ask/Intake path to shelve
an idea. With no surface option its condition is `manual`, so it never fires
automatically. A legacy Idea without condition metadata may still display as
opportunistic for compatibility.

```sh
pnpm arcadia ask "Revisit the compact status view" \
  --workspace "$WORKSPACE" \
  --back-burner \
  --project proj_example \
  --surface-date 2026-10-01 \
  --source-ref docs/ideas/compact-status.md \
  --tag quick-win experiment
```

Use exactly one automatic condition:

- `--surface-date YYYY-MM-DD`
- `--surface-dependency <action-id> --dependency-status done`
- `--surface-predicate <registered-name>`; the initial registry includes
  `project-has-three-open-actions`

Predicates are named deterministic checks registered in code. Arcadia never
stores or evaluates predicate expressions. An unknown name stays visible as a
warning rather than crashing or silently reading as false.

Filter and group the shelf without turning it into a work queue:

```sh
pnpm arcadia back-burner list \
  --workspace "$WORKSPACE" \
  --status all \
  --fired yes \
  --project proj_example \
  --tag quick-win \
  --group-by project
```

`--group-by` accepts `fired`, `project`, `tag`, or `none`. Facet tags are
limited to `quick-win`, `experiment`, `nice-to-have`, `chore`, and
`capability`. The stored Back Burner status remains for lifecycle and legacy
Idea compatibility; conditioned items derive their effective opportunistic
status and fired state on every read. No fired flag is stored.

Inspect an item with `back-burner show <id>`. Only the explicit
`back-burner promote <id>` command creates an Action; condition evaluation,
`back-burner list`, `arcadia next`, and Dashboard reads never promote,
dispatch, schedule, or execute an item.

## Codex Companion

Use `codex list` to observe current Codex Cloud tasks and local Codex goals, then show the Arcadia snapshot:

```sh
pnpm arcadia codex list \
  --workspace "$WORKSPACE" \
  --active-only \
  --json
```

Associate an observed Codex task with an Arcadia project:

```sh
pnpm arcadia codex associate ctask_example \
  --workspace "$WORKSPACE" \
  --project proj_example \
  --milestone ms_example \
  --json
```

You can pass either the Arcadia task id, such as `ctask_example`, or the Codex source id, such as a local thread id or cloud task id.

Refresh the snapshot without relying on the list command output:

```sh
pnpm arcadia codex sync \
  --workspace "$WORKSPACE" \
  --source all \
  --json
```

Arcadia only observes Codex state. Codex remains responsible for implementation work, task execution, and goal lifecycle. When an associated Codex task transitions to a successful terminal status, Arcadia writes a mission log and links it to the observed task.

## Arcadia Intelligence

Start the local Intelligence API and in-process worker:

```sh
pnpm arcadia intelligence serve \
  --workspace "$WORKSPACE" \
  --port 4710
```

Run one local Codex image-generation smoke job through the normal
Intelligence lifecycle:

```sh
ARCADIA_CODEX_IMAGE_ROUTE=codex-cli \
pnpm arcadia intelligence smoke-image \
  --workspace "$WORKSPACE" \
  --prompt "a simple black square centered on a white background" \
  --json
```

The smoke command returns the terminal job, artifact URIs, and the isolated
job workspace path under `.arcadia/intelligence/jobs/`.

Narrate text, a local file, or a GitHub issue's full commentary into a single
WAV using the configured local speech route:

```sh
pnpm arcadia intelligence narrate \
  --workspace "$WORKSPACE" \
  --issue "https://github.com/pmark/arcadia/issues/944" \
  --voice-id arcadia.narrator \
  --out "$WORKSPACE/artifacts/narration/issue-944.wav" \
  --json
```

Long sources are split deterministically, synthesized one chunk at a time
through the ordinary `audio.speech.generate` lifecycle, and concatenated into
one PCM WAV. It needs the same `ARCADIA_SPEECH_LOCAL_ROUTE` / LiteLLM setup as
`smoke-speech`; see `docs/intelligence/NARRATION.md`.

Show read-only current-day Intelligence usage and coding-agent availability:

```sh
pnpm arcadia intelligence usage --workspace "$WORKSPACE" --json
```

Arcadia aggregates token and cost data recorded by completed jobs and exposes a provider-neutral coding-agent availability snapshot. Codex account windows come from the local Codex app-server protocol. Claude Code 5-hour/7-day account limits are refreshed from Claude Code's local OAuth credentials when available; its context data still comes from the status-line JSON payload, captured by:

```sh
scripts/claude-code-statusline.sh
```

Configure that script as Claude Code's `statusLine.command`. The script writes the latest payload to `~/.arcadia/telemetry/claude-code.json`; override the location with `ARCADIA_CLAUDE_USAGE_PATH`. Arcadia also retains the most recently reported normalized provider snapshots in `~/.arcadia/telemetry/coding-agent-usage.json` (override with `ARCADIA_CODING_AGENT_USAGE_CACHE_PATH`). If a live read is temporarily unavailable, the CLI and Intelligence screen show that retained value as a **Last reported snapshot**. Missing or unsupported provider fields remain explicitly unknown.

Run deterministic safe steps immediately:

```sh
pnpm arcadia ask \
  --workspace "$WORKSPACE" \
  "Prepare a weekly Martian Rover Labs update from recent mission logs." \
  --run-safe \
  --json
```

## Process iCloud Drive Ingress Files

Apple Shortcuts can create Arcadia requests by writing files to the default iCloud Drive root:

```text
~/Library/Mobile Documents/com~apple~CloudDocs/ArcadiaIngress/iCloudIdeas/In/YYYYMMDD-HHMMSS.txt
```

The file contents are treated as the natural-language request. To process pending files explicitly, use the iCloud Drive root:

```sh
pnpm arcadia ingress process \
  --workspace "$WORKSPACE" \
  --source iCloudIdeas \
  --ingress-root "$HOME/Library/Mobile Documents/com~apple~CloudDocs/ArcadiaIngress"
```

Run deterministic safe steps for matching requests:

```sh
pnpm arcadia ingress process \
  --workspace "$WORKSPACE" \
  --source iCloudIdeas \
  --run-safe
```

Preview pending files without moving files or executing work:

```sh
pnpm arcadia ingress process \
  --workspace "$WORKSPACE" \
  --source iCloudIdeas \
  --dry-run
```

Inspect the current queue, active Workflow Runs, watcher health, and recent
completion/failure sidecars without changing files:

```sh
pnpm arcadia ingress activity \
  --workspace "$WORKSPACE" \
  --limit 20
```

Arcadia processes `.txt`, `.md`, and `.markdown` requests and media files matched by enabled Workflows oldest first. Workflow and unmatched binary files remain pending until two observations show their size and modification time unchanged for at least 30 seconds; Workflows also require `--run-safe`. Requests are claimed in `Processing`. Idea captures move to `<ingress-root>/iCloudIdeas/Done/Ideas/`, unmatched files are preserved in `Done/Unclassified/`, other successful requests move to `Done/`, and failures move to `Failed/`. Each moved file gets a readable JSON sidecar, and every non-empty processed request gets an ingress Log. Files placed in `Attachments/<request-basename>/` are recorded as ready Artifacts.

To stage local files from an Admin Ask/upload surface using the same convention as the Apple shortcuts:

```sh
pnpm arcadia ingress capture \
  --workspace "$WORKSPACE" \
  --file /path/to/idea.md \
  --description "Capture and organize this idea."
```

Watch mode is intentionally not implemented. For periodic processing, configure macOS `launchd` to run `arcadia ingress process` on an interval. See `docs/APPLE_INGEST.md` for the macOS Quick Action and iPhone/iPad Shortcut flow.

Install and maintain that periodic macOS service through Arcadia rather than hand-editing a LaunchAgent:

```sh
pnpm arcadia ingress service install --workspace "$WORKSPACE"
pnpm arcadia ingress service status --workspace "$WORKSPACE"
pnpm arcadia ingress service doctor --workspace "$WORKSPACE"
pnpm arcadia ingress service uninstall --workspace "$WORKSPACE"
```

The service uses the iCloud Drive `ArcadiaIngress` root by default, checks every 60 seconds, waits 30 seconds for Workflow media to stabilize, and passes `--run-safe` so only Workflows explicitly marked safe can execute. Standard output is discarded because Arcadia retains Run evidence; errors go to `~/Library/Logs/Arcadia/ingress-iCloudIdeas.err.log`.

## Deterministic Workflows

```sh
pnpm arcadia workflow list --workspace "$WORKSPACE" --json
pnpm arcadia workflow show thundertonk-practice --workspace "$WORKSPACE" --json
pnpm arcadia workflow match './Thundertonk practice 2026 July 16.m4a' --source iCloudIdeas --workspace "$WORKSPACE" --json
pnpm arcadia workflow validate thundertonk-practice --workspace "$WORKSPACE" --json
pnpm arcadia workflow add ./workflow.json --workspace "$WORKSPACE" --json
pnpm arcadia workflow enable thundertonk-practice --workspace "$WORKSPACE" --json
pnpm arcadia workflow disable thundertonk-practice --workspace "$WORKSPACE" --json
pnpm arcadia workflow run thundertonk-practice './Thundertonk practice 2026 July 16.m4a' --workspace "$WORKSPACE" --dry-run --json
pnpm arcadia workflow runs --workspace "$WORKSPACE" --json
pnpm arcadia workflow run-info show <run-id> --workspace "$WORKSPACE" --json
```

Workflow definitions are JSON files in `config/workflows/`; workspace definitions override built-ins with the same stable ID. Executables and argument arrays are stored separately, and `{input}` must be one complete argument. A successful Run preserves raw stdout/stderr Logs and a JSON Run manifest below `artifacts/workflow-runs/<run-id>/`.

Attach captured work to project context when known:

```sh
pnpm arcadia capture \
  --workspace "$WORKSPACE" \
  --project proj_example \
  --milestone ms_example \
  --text "Write specification for the next review flow" \
  --expected-artifact "Review flow specification" \
  --json
```

## Export A Morning Packet To Obsidian

```sh
pnpm arcadia orientation packet export <packet-id> --workspace "$WORKSPACE" --json
```

New Morning Packets automatically add one bounded local-AI headline and one
why-it-matters paragraph after the deterministic narrative, then project the
packet into `Arcadia/Records/Orientation/` when memory is enabled. A failed AI
call or vault write is reported as a warning and never prevents deterministic
Discord delivery. The explicit command backfills an existing packet and adds
the AI perspective to its Obsidian Record without mutating an already-sent
Discord message.

## Compose A Project Digest

```sh
pnpm arcadia digest compose \
  --workspace "$WORKSPACE" \
  --project arcadia \
  --period week \
  --from 2026-07-24T00:00:00.000Z \
  --to 2026-07-31T00:00:00.000Z \
  --json
```

`--project` accepts an id or slug. `--period` labels the explicit window as
`day`, `week`, or `month`; it does not calculate the boundaries. `--from` is
inclusive and `--to` exclusive. Use this for a window the scheduled cadences
below do not cover; for the ordinary case, prefer `digest run`.

The command queues unpaid local-preferred narration, persists the gathered fact
snapshot, writes the Markdown under `artifacts/narrative-digests/` inside the
Arcadia workspace, and creates or updates one `narrative_digest` Artifact for
the exact Project/period/boundaries tuple.

## Export A Narrative Digest To Obsidian

```sh
pnpm arcadia digest export digest_example --workspace "$WORKSPACE" --json
```

This projects an already-composed `narrative_digest` Artifact into the
configured Obsidian vault. The Record is explicitly labelled
`local_preferred_ai`, preserves the Artifact as source of truth, uses an
atomic ownership-checked write, and skips an unchanged Artifact without
rewriting the vault file. It does nothing when workspace memory is disabled.

## Run Every Due Digest Cadence

```sh
pnpm arcadia digest run --workspace "$WORKSPACE" --json
```

This is what the Discord bot's digest scheduler calls. For each cadence it
composes, stores, and exports one digest per **active** Project plus one
collective **portfolio** roll-up, then reports which of them still need
delivering.

Windows are calendar-aligned, local, and always the last *completed* period:
yesterday for `day`, the last Monday-to-Monday week for `week`, the last
calendar month for `month`. Nothing is backfilled beyond the most recent
completed period.

The once-per-subject-per-period guard is the stored
`(scope, period, window_start, window_end)` row itself — there is no separate
schedule ledger to disagree with it. Each returned entry carries a `status`:

| Status | Meaning |
| --- | --- |
| `composed` | Newly narrated and stored on this run; deliver it. |
| `pending-delivery` | Stored earlier but never posted; deliver it. |
| `skipped` | Already stored and already delivered. |
| `failed` | This subject failed; every other subject and cadence still ran. |

A failure is reported as an entry and a warning, never thrown, so one
Project's failure cannot cost any other Project or cadence its digest. An
unreachable local model is not a failure at all: the headline falls back to a
computed summary, labelled as such, and the reason is kept in the Artifact's
`summary_fallback_reason`. A failed vault export is likewise a warning on an
otherwise good entry — the digest still composed and can still be posted.

The model sees only `DigestSummaryFacts`, the numbers and names the page
already shows, never raw Log or Decision text.

```sh
pnpm arcadia digest mark-posted digest_example --message-id 123 --workspace "$WORKSPACE" --json
```

Records that a composed digest reached its delivery surface. Until it is
recorded, the digest comes back as `pending-delivery` on the next run rather
than being lost behind the once-per-period guard.

## Preview Or Show A Digest

```sh
pnpm arcadia digest preview --workspace "$WORKSPACE" [--project arcadia] [--period day] [--from <iso> --to <iso>] [--ai] [--detail]
pnpm arcadia digest show digest_example --workspace "$WORKSPACE" [--detail]
```

`preview` computes and prints a digest without storing it: no Artifact, no
row, no vault write. Without `--ai` the headline is computed; with it, one
local Intelligence job writes the headline. `show` prints a stored digest as
delivered; `--detail` adds every recorded fact behind it.

## Record An Operator Interaction

```sh
pnpm arcadia operator-interaction record --workspace "$WORKSPACE" \
  --words "Yes merge them" --unlocked "merge of PR #2184" --required \
  --ref "#2184" --project arcadia --waiting-since 2026-11-07T07:21:48Z
pnpm arcadia operator-interaction list --workspace "$WORKSPACE" [--since <iso>]
```

When an agent acts on the operator's words in chat, it records one
append-only row: when, the exact words, what it unlocked, and whether only
the operator could have done it (`--required`) or it could have been avoided
(`--avoidable`). Replaying the same `--at` and words returns the existing row.
The digest counts these together with what records already prove: operator
card presses (run receipts without a delegation) and Offs switched from the
dashboard. GitHub merges are never counted from GitHub, because every merge
uses the operator's token. Recording authorizes nothing.

## Manage Artifacts And Expected Outcomes

An Action's `expected_artifact` is the concrete "done" signal — the thing
that should exist when the Action is finished. It matters beyond
description: coding-agent planning preparation refuses to run without one
(`work plan` requires `expectedArtifact` to be set on the Action before a
managed Codex/Claude planning packet can be created), and it is what tells
you and any reviewing agent whether a Run actually finished the job or just
did *something*.

Set or change it after capture, without re-writing the whole Action:

```sh
pnpm arcadia work update work_example \
  --workspace "$WORKSPACE" \
  --expected-artifact "Published status report at reports/2026-07-status.md" \
  --json
```

Use `--expected-artifact none` to clear it (for example, if an Action turns
out to be exploratory and has no single deliverable).

**Example scenario:** you `capture` "Investigate why the nightly sync job
is slow" with no expected artifact. A day into investigating, you realize
the real deliverable is a short root-cause writeup. `work update
--expected-artifact "Root-cause writeup for nightly sync slowness"` turns
that vague Action into one that can pass through planning preparation,
without losing its history or requiring you to re-capture it.

Create an Artifact directly — for a deliverable that already exists (a
document you wrote by hand, a design doc from a call), or to link a
Milestone/Action to a piece of evidence before Arcadia produces one itself:

```sh
pnpm arcadia artifact create \
  --workspace "$WORKSPACE" \
  --title "Nightly sync root-cause writeup" \
  --type document \
  --status ready \
  --path reports/nightly-sync-root-cause.md \
  --project proj_example \
  --work-item work_example \
  --json
```

`--project` and `--work-item` are both optional, but if given they must
refer to Actions/Projects that already exist — Arcadia validates the link
rather than silently dropping it. `--status` defaults to `planned`; omit
`--path` for an Artifact that is expected but not produced yet (planning
packets do this automatically for the Action's `expected_artifact`).

**Example scenario:** during a dogfood session you manually write a
decision memo in Obsidian before Arcadia has any orchestrator to produce
one. `artifact create --path <vault path> --work-item <id>` registers that
memo as the Action's real output, so `artifact list` and the Dashboard
reflect what actually happened instead of showing the Action as artifact-less.

### Keep a draft report past its worktree: `arcadia report deliver`

A draft Design, Plan or write-up an agent leaves untracked in a worktree is
lost when the worktree is cleaned. Deliver it into the workspace instead: it
is kept as a content-verified revision of the Project, never committed or
published, and any checkout of that Project (or the app's Docs view) opens it
afterwards.

```sh
pnpm arcadia report deliver docs/drafts/number-trek-design.md   # revision 1; again: "nothing new"
pnpm arcadia report check docs/drafts/number-trek-design.md     # local, pending, available, stale or missing
pnpm arcadia report list                                        # this Project's reports and their states
pnpm arcadia report open number-trek-design > copy.md           # exact bytes; revision and hash on stderr
pnpm arcadia report open number-trek-design --revision 1        # an earlier, superseded revision
pnpm arcadia report history number-trek-design
```

The Project is PROJECT.md's slug in the checkout (or `--project`); the
workspace resolves as for every command (or `--workspace`). Details and the
states: [assets.md](assets.md#draft-reports).

## Clarify Actions

Capture is not clarify. `capture` routes an Action into a queue and writes a
placeholder next action — usually *"Clarify the desired outcome or approve a
Codex execution path."* — but nobody has yet decided what to actually do. The
`next_action` column can't record that, because it is `NOT NULL` and always
holds *some* string. So `clarification_status` is the field that carries GTD's
"clarify" step: it, not the text, is the source of truth for whether an Action
has a real next action.

Every Action captured from now on lands as `unclarified`. The three states:

| Status | Meaning |
| ------ | ------- |
| `unclarified` | No concrete next action has been named yet. The `next_action` text is a placeholder — listings mark it `— (pending clarification)`. |
| `question_open` | Someone looked, and something is missing. `gap_type` says what kind, `open_question` holds the single question whose answer unblocks it. |
| `clarified` | A real, physically doable next action is recorded, with `clarification_source` for what justified it and `confidence` for how far to trust it. |

A `NULL` status is a fourth, distinct case: the Action predates clarification
or was never evaluated. That is deliberately *not* the same as `unclarified`,
which asserts that the Action is known to lack a next action.

Why the field matters beyond bookkeeping: it is what makes "which Actions are
actually ready to work?" answerable without reading every row by eye, and it is
the input any later automation gates on — a policy like *"a clarified Action
with high confidence and effort ≤ short may dispatch without a per-instance
Decision"* is expressible only because these columns exist.

Record a gap and the one question that unblocks it:

```sh
pnpm arcadia work update work_example \
  --workspace "$WORKSPACE" \
  --clarification-status question_open \
  --gap-type missing-decision \
  --question "Should the nightly sync retry on partial failure, or fail the whole run?" \
  --confidence medium \
  --json
```

`--gap-type` takes exactly one of the rubric's four kinds, because each one
implies a different question:

| Gap type | The Action is blocked because… | What the question should ask for |
| -------- | ------------------------------ | -------------------------------- |
| `missing-decision` | a choice hasn't been made | the decision, plus the 2–4 criteria that matter |
| `missing-external-input` | you're waiting on someone or something outside | who/what, plus a draft of the ask |
| `missing-definition` | it's a problem label, not an action | a proposed decomposition into 2–5 subtasks, as a proposal to approve |
| `missing-success-criteria` | the action is clear but "done" is not | what finished looks like, specific to this Action |

Record a resolved clarification once the answer arrives:

```sh
pnpm arcadia work update work_example \
  --workspace "$WORKSPACE" \
  --clarification-status clarified \
  --next-action "Add a per-batch retry to the nightly sync and log partial failures" \
  --source "Decision review_0007; docs/plans/nightly-sync.md" \
  --confidence high \
  --gap-type none \
  --question none \
  --json
```

`--source` records *what justified* the next action — an Action detail, a
linked doc, a resolved Decision — so a later reader can tell a considered call
from a guess. `--confidence` is `high`, `medium`, or `low`; it is a coarse
label on an Action, distinct from the `0–1` confidence score on a Decision.
Every one of these flags takes `none` to clear it, which is how an Action that
was `question_open` sheds its stale gap when it becomes `clarified`.

**Example scenario:** you capture "Fix the flaky checkout test" on a walk. It
lands `unclarified`, and `work list` shows its next action as pending, so it
never looks ready. Reviewing the queue later you realize you can't name a fix
until you know whether flakiness is a timing issue or a fixture issue —
`--gap-type missing-definition --question "Which of the three failing
assertions fails in isolation?"` puts that question on the record instead of
letting the Action rot in the queue looking actionable. When you find the
answer, `--clarification-status clarified --next-action …` promotes it, and the
`[GAP …]` prefixes an earlier dogfood pass had to jam into the next-action text
are no longer needed.

## Clarify Automatically

Everything above is the manual version of the clarify step. `arcadia clarify`
runs the same rubric over every `unclarified` Action for you.

```sh
pnpm arcadia clarify --workspace "$WORKSPACE"
```

**This is a dry run.** It prints what it would write and changes nothing. That
is the default on purpose: clarification rewrites `next_action` and
Responsibility — the two fields that decide whether work gets dispatched — and a
batch pass that silently re-routed your queue would be exactly the kind of
unobservable automation Arcadia is built to avoid. Add `--apply` when the
preview looks right:

```sh
pnpm arcadia clarify --workspace "$WORKSPACE" --project proj_example --apply
```

Scope it with `--project <id>`, `--limit <n>`, or `--work <id>` for a single
Action. `--work` evaluates that Action whatever its current state; without it,
a pass only considers Actions that are `unclarified` and not done. Actions with
a `NULL` clarification status are skipped — those predate the feature, and
sweeping your whole history into a model pass on first run would be a surprise
rather than a feature.

For each Action the rubric produces one of two outcomes, and `--apply` writes
it:

| Verdict | What gets written |
| ------- | ----------------- |
| **YES** — a concrete next action exists | `next_action` is replaced, `clarification_status` becomes `clarified`, `clarification_source` records what justified it, `confidence` records how far to trust it, and the rubric's `actor` sets Responsibility (`operator` → Requires Review, `coding-agent` → Codex, `external-party` → Blocked), which moves the Action to the matching queue. |
| **NO** — something is missing | A clarification Decision is opened with the single question (exactly what `review open` does by hand), and the Action moves to `question_open` with its `gap_type`. |

A YES verdict must also carry a `doneCondition`, printed as `Done when:` in the
preview. Before a YES is recorded, a deterministic lint (`src/clarify/lint.ts`)
checks, in preview and `--apply` alike, that the done-condition is non-empty,
that the next action does not open with a clearly non-imperative word (an
article, a hedge, a gerund, a pronoun), and that every file path, Action id,
Decision id and `arcadia <subcommand>` named in the next action or
done-condition appears in the Action's title, raw input, current next action,
expected artifact, prior question or prior answer. A failure turns the verdict
into one `question_open` naming what is missing (`missing-success-criteria` when
the done-condition is absent, otherwise `missing-definition`), shown with a
`Lint:` line.

A YES that passes the lint is then graded by a separate call: its own
instruction file (`.agents/skills/next-action-grader/SKILL.md`), its own
operation id and prompt, the `standard` local text profile instead of the
generator's `fast`, and never the generator's confidence. By default both
profiles resolve to the same local model alias, so only prompt independence is
claimed until the route configuration separates them. The grader checks for a
concrete verb, a first step the named actor can start in under 15 minutes, an
observable done-condition, no facts beyond the source, and, when something is
missing, a request for exactly that one item. A pass records `clarified`; a fail
records `question_open` with the grader's single request as the clarification
Decision, which `arcadia todo` shows. If the grader is unreachable or returns
something unusable, the Action is skipped with a `Grader unavailable` reason and
keeps its state; grading never escalates to a paid model. On `--apply`, each
grade is stored as a `clarify.grader.verdict` event (no new table) holding the
grader identity (the resolved route), the prompt sha256, the input sha256, the
verdict, and the graded next action and done-condition. Preview runs the grader
but writes nothing. The checked-in golden set in `tests/fixtures/clarify-golden/`
is the contract any deterministic replacement grader must pass.

`arcadia ask` creates its Actions `unclarified`, so they enter this pass. When a
graded YES names a coding agent as the actor and the Action came from a captured
Ask, `--apply` also registers one strict v1 Agent Ask (intent `action`, request id
`handoff-<work-item-id with underscores as hyphens>-<first 12 hex of sha256(next action + done-condition)>`,
the done-condition as its acceptance) inline through `agent-ask preview` in the
configured workspace. The returned proposal receipt is the handoff; no draft
file or Git dirt is created in the Project checkout. It appears
in `arcadia todo` as a pending proposal. It is skipped, with the reason printed
under `Handoff:`, when the Project has no `repo_path` or any handoff Ask for that
Action already exists (proposed, settled or archived), so one Action is handed
off once even if a re-run words the next action differently. Clarify itself writes no Action status,
pointer or queue entry; the operator accepts or rejects the Ask.

A `missing-definition` verdict comes back with a proposed decomposition.
**`clarify` never creates those subtasks.** They are printed and returned so you
can act on them, and `work add-subtask` is how they become real. Decomposition
is a proposal until you approve it.

The engine is Arcadia Intelligence — the local structured-generation service —
requested as `local-preferred` with `allowPaidUsage: false`. A pass runs over
every unclarified Action, and one that quietly billed a frontier model per
Action is not one anybody would leave running. If the local model is
unreachable, the command fails with `CLARIFY_ENGINE_UNAVAILABLE` and writes
nothing.

A verdict that comes back unusable — a "clarified" with no next action, a gap
type outside the taxonomy — is skipped and reported, and that Action keeps
exactly the state it had. One bad response does not abandon the rest of the
pass.

**Example scenario:** you capture six things on a walk. `clarify` names concrete
next actions for four of them and routes two to Codex; the other two come back
as questions — one `missing-decision`, one `missing-definition` with a proposed
three-way split. You answer the first with `review approve … --answer`, and turn
the second into real subtasks with `work add-subtask`. Nothing moved without
you seeing it first.

## Ask One Question As A Decision

Recording a gap on the Action (above) says *that* it is blocked. Opening a
Decision puts the question where the operator will actually see it — `review`,
`attention`, and the Dashboard all list open Decisions, so a clarification
question queues alongside every other thing waiting on a human instead of
sitting in a field nobody reads.

```sh
pnpm arcadia review open work_example \
  --workspace "$WORKSPACE" \
  --question "Do we cut over per-tenant or all at once?" \
  --gap-type missing-decision \
  --recommendation "Per-tenant keeps rollback cheap." \
  --json
```

This writes both records at once: a Decision carrying the question, and the
Action moved to `question_open` with the same `gap_type` and `open_question`.
The rubric's rule holds here — **one** question, the single highest-leverage
one. If you find yourself wanting `--question` twice, the Action probably needs
decomposing (`missing-definition`) rather than a longer interrogation.

Answer it when you know:

```sh
pnpm arcadia review approve R1 \
  --workspace "$WORKSPACE" \
  --answer "Per-tenant, starting with the three smallest accounts." \
  --json
```

`--answer` is **required** for a clarification Decision, and no executor runs —
unlike approving a planning Decision, answering a question is information, not
authorization to do work. The answer lands in `clarification_source`, the open
question is cleared, and the Action returns to `unclarified` rather than jumping
to `clarified`: an answer is an *input* to clarification, not the concrete next
action itself. At the CLI, re-clarifying remains an explicit `arcadia clarify
--apply` step unless you opt in: add `--clarify` to `review approve <id>
--answer <text>` or to `review resolve-reply <reply> --id <id>`, and once the
answer is durable Arcadia runs `clarify --work <action-id> --apply` exactly once
(only for an answered clarification; a rejected or deferred reply runs nothing).
If clarifying cannot finish, the answer stays recorded and the output names the
command to re-run. Interactive surfaces perform that same observable step
automatically only after the answer is durable, and do not use the flag.

The Dashboard exposes this as a **Your answer** field rather than an Approve
button. In Discord, reply directly to the clarification notification with
free-form text. Both surfaces route through `review resolve-reply`, record the
same durable Decision note and `clarification_source`, and confirm that no
executor ran. AI advice in the Dashboard may be copied into the field as a
draft, but the operator must edit or submit it explicitly. Those interactive
surfaces immediately run clarification again after the answer is durable, so
the operator sees either the concrete next Action or one focused follow-up
question without a second command.

Each free-text operator reply is also preserved as an Ask capture envelope
(`ask_capture_envelopes`, ingress source `operator.reply.*`, provenance-only)
after the canonical write, so the exact words survive: `review resolve-reply`,
`work resolve-question` (the Dashboard work-question route) and `decision
approve` with a free-text answer (an offered option label is not free text).
The request id is `<surface>:<entity-id>:<first 12 hex of sha256(text)>`, so a
replay returns the first envelope. `review resolve-reply --actor <id>` records
a caller-asserted, untrusted provenance id for the sender (the Discord bot
passes the author id, at most 128 characters) in the envelope only; CLI and
Dashboard replies record actor null. Capture is fail-open: a failure is logged
to stderr and never blocks or changes the canonical write. The capture id is in
the `operator.reply.captured` event payload; `capture_id` columns are untouched.

`arcadia ask show --coverage [--since <ISO|Nd>] [--ingress-root <path>] [--json]`
is a read-only report (no new store; default window 7d) of how much operator
input passed through Ask or Ingress. Its headline always says **direct chat: not
measured**, so it is never the share of all operator input. Per surface it states
captured envelopes over the surface's independent canonical record: Ingress files
(`ingress:*` envelopes over Done/Failed sidecars under the Ingress root, which is
reported unavailable when absent), review replies (`operator.reply.review` and
`operator.reply.work-question` envelopes over decided review items) and Decision
replies (`operator.reply.decision` envelopes over free-text-answered Decision
documents). Only sources classified as operator intake (`ingress:*`,
`discord.message`, `discord.request`) feed the intake total; the reply sources are
provenance-only, shown per surface and never added to it. Discord messages are
reported as captured N with denominator unknown, and that count is marked not
comparable to the Ingress percentage (`comparableToIntakeCoverage: false`;
`intake.capturedDenominatorUnknownComparable: false`). `agent.ask` and `codex.*`
envelopes are excluded and counted separately, and unclassified sources (`ask`,
`cli.ask`) are listed but not counted.

`arcadia ask report [--since <ISO|Nd>] [--json]` is a read-only report (default
window 7d) of whether Ask routing is improving, per operator source (agent-written
and reply-provenance envelopes excluded). The unit is an operator Ask with an Ask
record; a correction re-routes the same Ask. It prints the **vanish rate** (target
zero: classified Asks at least an hour old with no open record listed by `arcadia
todo`, decided by running todo's own projection, and no acted, answered or
on-purpose Idea outcome; suppressed Asks are counted apart), corrected ÷ classified,
questions ÷ Asks, Back Burner arrivals (filed on purpose versus shelved as a
fallback), memo hits, Asks flagged `recurrence` (the Schedule revival trigger is 3 or
more) and `planning`, and the operator memos no golden case backs (all time, read
from `tests/fixtures/ask-golden.jsonl` in the current checkout). When 3 or more
memos share a corrected type and the same first three words, it says so as a hint
for a reviewed rule and golden case; no rule is ever generated. Vanished Asks are
named by id only. The vanish rate is judged at report time and excludes suppressed
Asks. Memos and the count no golden case backs are attributed per source (the source
of the Ask that was corrected), as well as in total. The command is read-only and
records no activity. `--json` schema: `arcadia-ask-report-v1`.

Ingress files are matched to envelopes by shared id: a sidecar's Ask response
capture id or request id, else the request id Ingress derives from its source and
file name. When every counted sidecar names one, the numerator is the number of
sidecars with a matching envelope (`matched`), so coverage cannot exceed 100%;
envelopes with no processed file yet are noted. Otherwise the report compares
counts and says a captured but unprocessed file raises captured above canonical.
The database is opened read-only. A `--since` later than the window end (now) is
rejected with a validation error.

JSON (`--json`, command `ask.coverage`), schema `arcadia-ask-coverage-v1`:

| Field | Meaning |
| --- | --- |
| `schema` | `arcadia-ask-coverage-v1` |
| `headline`, `directChat` | The "direct chat: not measured" statement |
| `window` | `{ since, until }` ISO times |
| `intake` | `{ surfaces, captured, canonical, coverage, capturedDenominatorUnknown, capturedDenominatorUnknownComparable }`; the total over measured intake surfaces only |
| `surfaces[]` | `id`, `label`, `kind` (`intake` or `provenance`), `countsAsIntake`, `sources` (envelope count per ingress source), `captured`, `canonical` (null when unknown or unavailable), `denominator` (`known`, `unknown` or `unavailable`), `matched` (Ingress only; null when counts were compared), `comparableToIntakeCoverage`, `coverage` (null when unknown or zero), `canonicalRecord`, `note` |
| `excludedAgent`, `unclassified` | `{ total, bySource }` |
| `notes` | Explanatory strings |

`review reject R1` withdraws a question that turned out to be wrong — the
Decision keeps the history, and the Action drops back to `unclarified` so it
stops advertising a question nobody will answer. `review defer R1` leaves it
`question_open`, because the question is still live.

## Break An Action Into Subtasks

When the gap is `missing-definition` — the Action is a problem label, not a
task — the fix is decomposition. Subtasks are real Actions with a
`parent_work_item_id`, not checklist strings, so each one can be queued,
planned, and run on its own.

```sh
pnpm arcadia work add-subtask work_example \
  --workspace "$WORKSPACE" \
  --title "Migrate the invoice table" \
  --json
```

One subtask per call, on purpose: a proposed decomposition stays a *proposal*
until you approve it, and creating children one at a time keeps that boundary in
your hands rather than letting a whole tree materialize from a suggestion.

A subtask inherits the parent's Project and Milestone, defaults to the parent's
Responsibility, and starts `unclarified` — naming a subtask is not the same as
deciding how to do it. Pass `--next-action` when you already know the concrete
step, and it is recorded as given instead:

```sh
pnpm arcadia work add-subtask work_example \
  --workspace "$WORKSPACE" \
  --title "Backfill historical invoices" \
  --next-action "Run the backfill script against staging" \
  --json
```

`work list` and `queue` indent children beneath their parent, so a decomposition
reads as one piece of work. A queue view is filtered, so a subtask sitting in a
different queue from its parent renders at top level there rather than
disappearing.

Re-parent or promote an existing Action with `work update --parent <id>`, or
`--parent none` to make it top-level again. Arcadia refuses a parent that
doesn't exist, self-parenting, and any cycle. Deleting a parent clears its
children's link rather than cascading — a child is independently captured work,
and losing a parent should never destroy it.

**Example scenario:** "Improve onboarding" is a label, not an action. You open a
`missing-definition` Decision asking which step actually loses people; the
answer is the email verification step. You then add two subtasks — "Instrument
the verification screen" and "Draft a fallback email" — each of which is small
enough to clarify, size, and plan on its own, while the parent keeps the
history of why they exist.

## Ingest Documentation As Data

Conversations with frontier models produce Markdown. `docs sync` turns that
Markdown into Projects, Milestones, Actions, and Decisions, so the portfolio can
be managed from Arcadia rather than by re-reading files. The schema and the
paste-able chatbot prompt live in
[docs/plans/portfolio-docs-protocol.md](plans/portfolio-docs-protocol.md).

```sh
pnpm arcadia docs sync --workspace "$WORKSPACE"
```

**Dry run by default**, the same posture as `clarify`: ingestion rewrites the
Actions and Decisions you plan against, and a job that silently rewrote a queue
from a file someone edited is exactly the unobservable automation Arcadia
avoids. The preview runs the identical code path with the writes withheld, so it
cannot drift from what `--apply` does.

```sh
pnpm arcadia docs sync --workspace "$WORKSPACE" --project arcadia --apply
```

Paused Projects are excluded from both portfolio-wide and explicitly scoped
syncs: Arcadia does not read their repositories or refresh their document
projection. Reactivate the Project first with the governed status-update path.

Arcadia crawls each Project's recorded `repo_path`, so point a Project at a real
repository first:

```sh
pnpm arcadia project metadata proj_example --workspace "$WORKSPACE" --repo-path ~/Dev/example
```

Discovery is **by marker, not by path**: any `.md` file whose frontmatter
contains `arcadia: v1` is managed, wherever it sits. Organize `docs/` however
you like; a file becomes Arcadia's business only when it opts in.

### What survives a re-run

Every ingested row carries a `doc_ref` — `plan/<slug>#<action-id>`,
`decision/<slug>`, `log/<slug>#<date>--<title-slug>` — built only from
identifiers the protocol promises never change. Reword an action's title and the existing Action is **updated**; it does
not fork a duplicate. Re-running with no document changes reports everything as
unchanged and writes nothing.

Rows with **no** `doc_ref` — everything you captured by hand, or that `clarify`
produced — are invisible to ingestion and can never be overwritten by a document
that happens to describe something similar.

A document older than the record it describes is **skipped**, not applied: if
`clarify` moved an Action on Tuesday and the file is dated Monday, the file
describes a world that no longer exists.

### When a document is wrong

Validation refuses rather than guesses. An out-of-vocabulary enum, a
non-kebab-case slug, an action marked `clarified` with no `next_action`, or two
files claiming the same reference are all reported per-file with the field path,
and that file is not ingested — the rest of the crawl continues.

Malformed YAML in a file that claims `arcadia: v1` is reported as an error, not
skipped. An unquoted value containing a colon is the way generated frontmatter
most often breaks, and a document that silently vanished from the portfolio
would be far worse than one that loudly failed.

### What to work on next

`docs sync` and `portfolio` answer "what exists" and "how healthy is it".
`arcadia next` answers the only question a dispatched coding agent needs:

```sh
pnpm arcadia next --workspace "$WORKSPACE" --project arcadia
```

It resolves the **authoritative work pointer** — `PROJECT.md`'s `active_plan`,
then that plan's `current_action` — and prints the objective with its
acceptance criteria, required decisions, references, and what the agent is
authorized to do. It reads the repository, not the database, because
checked-in documentation is authoritative when the two disagree.

Supporting records (`continuation`, `proposal`, `template`, `review`) and plans
marked `dormant` or `proposed` are recognized but cannot block, redirect, or
compete with that pointer. Their lifecycle and activation conditions belong to
their repository-local protocol.

When one or more Back Burner conditions have fired, `next` adds one final line
with the count and the `back-burner list --fired yes` discovery command. It
does not preview the items. When the count is zero, the output is unchanged.

Exactly one action may be current across a project. A second plan declaring
`current_action` is reported as a competing objective rather than silently
losing to the active plan.

An action's `depends_on` ordering is a dispatch constraint, not a note. `next`
refuses while any Action the current one depends on is unfinished, naming the
prerequisite and offering three repairs — finish it, point `current_action` at
it, or delete the dependency if it no longer holds:

```text
  ! docs/plans/portfolio-docs-protocol.md [actions.persist-dependencies.depends_on]: Depends on "build-upsert" ("Build the upsert layer"), which is "open", not done.
      Finish "build-upsert" first, or point current_action at it, or remove the dependency if it no longer holds.
```

`docs sync` persists those edges, replacing the set each run so deleting a
`depends_on` line in a document actually removes the constraint. A dependency
recorded outside ingestion is never removed by a document that fails to mention
it.

An action may also name its own `milestone:` when a plan spans more than one
(Decision 0005). It inherits the plan's otherwise, and the plan's own milestone
keeps its existing identity, so adding an override migrates nothing. A plan's
status decides its milestone's: a `complete` or `superseded` plan ends its
milestone rather than leaving it active forever.

A plan-level question may name the `decision:` that answers it, and ingestion
mirrors that decision's resolution onto the question. This is how an answered
question leaves the review queue: ingestion never deletes, and treating a
question's absence as resolution would let a document that merely trails reality
silently close live work.

When the pointer cannot be resolved, `next` refuses and names the repair:

```text
No current action could be resolved.

  ! PROJECT.md [active_plan]: PROJECT.md declares no active_plan, so no plan governs current work.
      Set `active_plan` to one of: clarification-pass, portfolio-docs-protocol.

Repairing the control documentation is the immediate work.
```

That is the intended behavior, not a failure: incomplete control documentation
*is* the work, and guessing an objective from commit history or backlog order
is exactly what this command exists to prevent.

Three outcomes are possible, and each is a complete answer:

| Outcome | Meaning |
| ------- | ------- |
| **Dispatchable** | One action resolved, no blockers, responsibility is `agent` or `autonomous`. An agent may begin. |
| **One operator question** | The current action is `question_open`. The single question is surfaced; no other action is promoted to fill the gap. |
| **Blockers** | Named file, field, and remedy for each. Repair those first. |

An action owned by `requires_review` or `blocked` resolves cleanly but is never
dispatchable — the pointer is valid, the work simply is not a coding agent's.

### The whole ready set, not just the pointer

`next` answers "what is current"; `--ready` answers "what could be current" —
every Action in the active plan with no unmet prerequisite, no unanswered
required Decision, and no open clarification question:

```sh
pnpm arcadia next --ready --workspace "$WORKSPACE" --project arcadia
```

```text
Active plan: dispatch-contract-enforcement — docs/plans/dispatch-contract-enforcement.md

Ready set (2):
  * compute-ready-set — Compute the ready set instead of only refusing a bad pointer [agent]
    surface-dispatch-journal — Surface the dispatch journal where the operator already looks [agent]

Suggested current_action: compute-ready-set (the operator still decides; nothing was written).
```

The `*` marks the suggestion. It changes nothing: if the current
`current_action` is itself in the ready set it is suggested unchanged,
otherwise the first ready Action in the plan's own declaration order is
suggested — no invented scoring, and never written without the operator
setting it themselves.

Every candidate is checked the same way a single-action lookup is, so this can
never disagree with what `next` says about that one Action. An empty ready set
still names the unfinished Action nearest to it, with its actual blockers,
rather than printing nothing:

```text
Ready set: empty. No unfinished Action is fully ready.

Nearest to ready: ship-it
  Ship the thing
  Responsibility: agent
  Blockers:
  ! docs/plans/sample-plan.md [actions.ship-it.depends_on]: Depends on "migrate", which is "open", not done.
      Finish "migrate" first, or make it the current_action, or drop the dependency if it no longer holds.
```

Not journalled like `next` and `work plan` are: it reports a whole set on
every call rather than resolving one dispatch attempt, and recording every
Action it inspects would swamp the journal's real purpose — tracking actual
dispatch attempts — with exploratory queries that never dispatched anything.

### The Agent Queue

When the operator wants to keep work moving across Projects, `advance queue`
is the single portfolio feeder view. It composes every approved, unfinished
Action in active Projects with the document-authoritative ready set, active
Runs, pending coding-agent packets, open Decisions, and known repository or
dispatch blockers:

```sh
pnpm arcadia advance queue --workspace "$WORKSPACE"
```

The response includes an optimistic revision, explicit positions, order
validity, and `nextActionKey`. It reports four lanes:

- **Ready to feed** — Actions that satisfy the same readiness and
  responsibility rules as `next --ready`.
- **Running or queued** — Runs already admitted to the worker; wait for their
  evidence before starting another one for the same stream.
- **Flagged for agent review** — parked Decisions awaiting a later
  repository-aware assessment; no Run has started.
- **Needs attention before dispatch** — every known stop, with its reason,
  concrete next action, and named file/field remedy where applicable.

The queue stores only revisioned ordering metadata over canonical Actions; it
is not a second task store and is not an approval shortcut. The checked-in
Project pointer remains dispatch authority, so a ready Action elsewhere in the
order is labelled `waiting_for_pointer` and cannot become `nextActionKey`.
Unpositioned new Actions invalidate the order rather than inheriting priority.

Mutations live under the verb `advance` and preview by default:

```sh
# Move one Action.
pnpm arcadia advance queue reorder --move demo/write-copy --before demo/ship \
  --revision 3 --request-id reorder-1 --workspace "$WORKSPACE"

# Replace the full active order.
pnpm arcadia advance queue arrange \
  --order demo/write-copy arcadia/fix-queue demo/ship \
  --revision 3 --request-id arrange-1 --workspace "$WORKSPACE"

# Restore the current applied receipt.
pnpm arcadia advance queue undo --receipt qorder_example \
  --revision 4 --request-id undo-1 --workspace "$WORKSPACE"
```

Add `--apply` only after inspecting the before/after preview. Exact request-id
replays return the original receipt; changed replays, stale revisions,
incomplete batch orders, and stale undo attempts are refused. A plan's
declared T-shirt Token Impact and plain-language Token Budget remain visible;
provider usage limits are still observed by the existing coding-agent
availability gate and are not treated as unlimited when unknown.

Changing order still does not grant dispatch authority. Promote one eligible
`waiting_for_pointer` Action through an exact governed pointer transition:

```sh
pnpm arcadia advance queue make-next --action demo/write-copy \
  --revision 4 --request-id pointer-1 --workspace "$WORKSPACE"
pnpm arcadia advance queue make-next --action demo/write-copy \
  --revision 4 --request-id pointer-1 --preview <sha256> --apply \
  --workspace "$WORKSPACE"
```

The preview fingerprints the queue revision, repository HEAD, and before/after
Project and active Plan contents. Apply requires that exact fingerprint, a
clean Project worktree, and an eligible Action; after writing both pointer
fields atomically, Arcadia re-runs the shared dispatch resolver before it
records the idempotent receipt. Any failure restores both files. A successful
apply commits the two pointer documents on whatever branch it ran from and
never pushes, so the governed pointer is durable and the next clean-tree-gated
settlement is not blocked by the move. If that commit cannot be made, the
command reports the failure rather than claiming success and leaves the pointer
documents as an uncommitted working-tree change.

### Whether the documents are earning their keep

Every resolution — from `next` and from `work plan` alike — is journalled:
what was asked, whether it was allowed, and which fields blocked it.

```sh
pnpm arcadia next history --workspace "$WORKSPACE" --limit 20
```

```text
Dispatch resolutions: 34 · dispatchable 21 · blocked 13

Blocked on:
  actions.ship-it.depends_on — 9 of 34 resolutions (26%)
  current_action — 4 of 34 resolutions (12%)

Recent:
  2026-07-26T05:43:24.205Z work.plan arcadia / portfolio-docs-protocol / ingest-mission-logs — question
```

The control documents are worth their overhead only if refusals are rare and for
good reasons, and that is not answerable from memory. A field that blocks a
quarter of all resolutions is either a rule worth relaxing or a habit worth
fixing; the tally is what tells the two apart. Fields are counted once per
resolution, so a plan with many dependencies does not outrank a rule that
quietly blocks everything.

### The executive view

```sh
pnpm arcadia portfolio --workspace "$WORKSPACE"
```

One block per Project: status, goal, current milestone, Actions in flight, and —
the number that actually decides where the next hour goes — the **clarity**
breakdown. "12 open Actions" flatters a portfolio; "4 ready, 6 unclarified, 2
awaiting an answer" tells you whether any of it is workable. Decisions waiting on
you are listed oldest-first, because the oldest unanswered question is usually
the most expensive one.

**Example scenario:** you spend an hour with a chatbot designing a migration. It
emits `docs/plans/nightly-sync-rework.md` with six actions, two of them carrying
questions instead of next actions. `docs sync --apply` creates six Actions and
two Decisions. `arcadia portfolio` then shows the project as four ready and two
blocked, and answering the two Decisions is visibly the thing standing between
you and a workable queue.

### Mission Logs

Each dated entry in a `MISSION_LOG.md` becomes one row. The whole
`## YYYY-MM-DD — title` heading is the key — `log/<slug>#<date>--<title-slug>` —
so re-running an append-only file creates only the row for the new entry, and
several entries may share a date, which real Logs do routinely. Two entries
sharing a whole heading are reported as an error, because the key cannot tell
them apart. Editing an entry's body updates its row; retitling an old entry
records it as a new one.

An entry with no `**Next:**` bullet records that it has none rather than
inventing one. Re-ingesting rewrites only what the document owns — the Did,
Result, Next, and Blockers text — and leaves any Project, Milestone, or Artifact
that Arcadia later attached to that Log alone.

### Not yet ingested

Narrative docs (`type: architecture | strategy | reference`) are parsed and
validated but not yet turned into rows; `docs sync` reports them as skipped so
you can see the protocol recognizes them.

### Action ordering and acceptance criteria

Action `depends_on` links are validated at parse time: a dependency on an id
that does not exist is an error, and so is a dependency cycle — no action in a
cycle can ever become ready, so the plan describes work that cannot start.

`arcadia next` enforces the ordering. If the current action depends, directly or
transitively, on an action that is not `done`, the dispatch is blocked and each
unmet prerequisite is named with its status and the chain that reached it.
Finish it, make it the current action, or drop the dependency. Ordering is still
not persisted to the database — it is enforced from the documents, which are
authoritative.

`arcadia work plan` enforces the same rules for any Action that came from a
managed plan, whether or not it is the current action: unfinished prerequisites,
unanswered required Decisions, and an open clarification question all refuse the
preparation and name the file and field to repair. Actions Arcadia captured
itself have no plan to be judged against and are unaffected.

An action's `acceptance_criteria` are carried through `docs sync` onto the
Action and quoted verbatim to the coding agent in the packet's Acceptance
Criteria section, ahead of Arcadia's generated guardrails. Write them as the
conditions you would check at review; they are what the agent is asked to
satisfy.

## Author A Decision Document

`review open`/`review approve` (above) manage a Decision tied to one Action's
clarification. This is the other kind: the free-standing narrative Decisions
under `docs/decisions/` — Arcadia's own portfolio-level record of "what was
decided and why." Until now those were hand-written markdown, validated only
by running a full `docs sync` or `arcadia next` afterward — which is exactly
how Decision 0014 shipped `approved` with no `answer`, and how Decision 0033
briefly carried an out-of-enum `gap_type`. Both mistakes were only caught
minutes later, by the full validator, after the fact.

`arcadia decision new` and `arcadia decision approve` write the same
documents deterministically and validate them with that same parser
*before* anything touches disk — one file in, one file out, no model call,
no repository-wide crawl:

```sh
pnpm arcadia decision new ask-request-deduplication \
  --project arcadia \
  --question "Should ask refuse a near-duplicate request instead of creating another packet?" \
  --recommendation "Check undecided packets for an exact-match request first." \
  --gap-type missing-decision \
  --confidence high \
  --json
```

This assigns the next `NNNN` id automatically, quotes any field containing a
colon so the frontmatter can't break, and refuses to write anything that
fails validation. Ratifying is the same shape:

```sh
pnpm arcadia decision approve ask-request-deduplication \
  --project arcadia \
  --answer "Yes: exact-match check before writing a new packet." \
  --json
```

`approve` accepts the numeric id, the slug, or the exact filename. It sets
`status`, `answer`, and `decided` in place — every other field an operator or
prior agent wrote is left untouched, in the order it was written — and
refuses to write if the result would fail validation, e.g. approving without
`--answer`.

A Decision that offers options records one of their labels. When the
operator's real answer is an option the Decision did not offer, open a
successor Decision that offers it, then close the original as superseded:

```sh
pnpm arcadia decision approve 0153 \
  --project arcadia \
  --superseded-by 0156 \
  --answer "The operator's answer was an option this Decision did not offer." \
  --json
```

`--superseded-by` records `status: rejected` and the answer
`Superseded by Decision <id>: <answer>`, skips the option-label match and
applies no option effect. Only an open Decision can be superseded, and the
successor must exist in the same Project and still be open. It also refuses a
Decision superseding itself and any `--status` other than `rejected`. The
supersession text is not captured as an operator reply. The operator then answers
the successor normally.

A Decision that names the Action it governs (`action: <id>`) applies its
answer's consequence in the same command. When the chosen option carries
`effect: defer`, `approve` parks that Action (`status: deferred` in its Plan)
and, if it was the governed pointer, advances the pointer to the next eligible
Action in the explicit queue — one recoverable commit, no second command and no
hand-edited field. Re-running is idempotent. Add `--dry-run` to see exactly
which Action would be parked and where the pointer would land, writing nothing;
`--request-id` keys the pointer move for retries.

```sh
pnpm arcadia decision approve 0057 \
  --project arcadia \
  --answer "Defer until the next opencode-cli live rehearsal" \
  --dry-run
```

A deferred Action is unfinished but never dispatchable: `arcadia next`,
`advance queue`, and the ready set skip it until its Decision is answered the
other way or its deferral is reversed.

**Recovery and revival.** If the commit fails, `approve` exits with an error and
names the Git failure rather than reporting a successful deferral; fix it and
re-run the same command with the same `--request-id`, which retries exactly the
recorded commit. To revive a deferred Action once its trigger fires, reverse the
applied deferral:

```sh
pnpm arcadia decision reverse 0057 \
  --project arcadia \
  --dry-run
```

`decision reverse` re-opens the Decision (clearing its answer), restores the
Action's prior status, and puts the pointer back where the deferral found it —
one recoverable commit, no hand-edited field. `--dry-run` previews it and
`--request-id` keys the retry. It refuses, writing nothing, when the Action or
the pointer has moved on since the deferral, so a reversal can never silently
discard newer truth. `--receipt <receipt-id>` reverses a specific applied
deferral instead of the latest one. The trigger firing does not revive anything
by itself. See
[`managed-documents.md`](managed-documents.md#deferring-an-action-and-reviving-it)
for the Decision fields.

A deferral old enough for real dispatch to have legitimately advanced the
pointer past it would otherwise be stuck forever behind that pointer guard —
there is no separate "reconcile the pointer" command. `--keep-pointer` un-parks
the Action and re-opens the Decision in that case without touching today's
pointer at all, instead of restoring the historical one:

```sh
pnpm arcadia decision reverse 0057 --project arcadia --keep-pointer
```

`arcadia decision validate <id> --project <project>` checks one existing file
against the same rule set with no write at all, for a hand-edited document or
a suspicious one found in `advance queue`.

## Plan Work

```sh
pnpm arcadia work plan work_example \
  --workspace "$WORKSPACE" \
  --agent-profile claude_planning \
  --json
```

The plan records each step, executor type, command label, and whether the step is safe to run. Omit `--agent-profile` to use the workspace default (Codex by default). A managed planning Decision is permanently bound to the profile used when its packet was created.

## Run Safe Work

Run the latest plan for an Action:

```sh
pnpm arcadia work run work_example \
  --workspace "$WORKSPACE" \
  --json
```

Run a specific plan:

```sh
pnpm arcadia work run work_example \
  --workspace "$WORKSPACE" \
  --plan plan_example \
  --json
```

Arcadia executes only deterministic safe steps. Codex, publishing, destructive, unclear, or review-required steps pause as `requires_review`.

Explicitly approved coding-agent steps can be run through configured profiles:

```sh
pnpm arcadia work run work_example \
  --workspace "$WORKSPACE" \
  --plan plan_example \
  --allow-codex-planning \
  --agent-profile codex_planning \
  --json
```

`--allow-codex-build` is separate from `--allow-codex-planning`. Arcadia refuses `danger-full-access` profiles in managed runs.

The built-in managed profiles are `codex_planning`, `codex_build`, `claude_planning`, `claude_build`, and `opencode_build`. The `codex` wording in the two allow flags is retained as a compatibility name for coding-agent work.

For a generic approved implementation Decision, choose a built-in review executor directly:

```sh
pnpm arcadia review approve review_example \
  --workspace "$WORKSPACE" \
  --execute \
  --executor claude-code \
  --json
```

The other built-in review executors are `codex` and `gemini`. Custom CLI adapters such as OpenCode or Aider can be configured in `config/arcadia.json` or the target repository's `.arcadia/executors.json`.

## Review A Run

```sh
pnpm arcadia run show run_example \
  --workspace "$WORKSPACE" \
  --json
```

This includes run status, plan steps, step outcomes, mission log path, linked artifacts, and the compact `needsOperator` compatibility list.

## Consume One Approved Fixture Run

```sh
pnpm arcadia run consume-one --workspace <experiment-workspace> \
  --run-id <exact-approved-Run-id> --ask-id <original-Ask-id> \
  --source-head <source-HEAD-sha> --fixture-script <experiment-local-script.mjs> \
  --admission-evidence <pinned-evidence.json> --admission-ledger <existing-history.sqlite> \
  --admission-witness <independent-witness.sqlite> --json
```

This is a single named-Run operation with Production Off: no omitted selector,
FIFO fallback, daemon or production tick. It accepts only an approved Ask-linked
Run in a clean experiment repository under its allowed root, with no remotes.
The explicit script is trusted fixture code executed by Node through the shared
review executor; it is not a security sandbox. Configured provider adapters and
metadata shell validation are bypassed. The fixed oracle requires only
`HelloWorld.txt`, exactly `Hello World!` followed by one LF, before linking a ready
product Artifact and completing the Run. Missing/wrong output, extra files,
execution failure or signal termination never establish product completion.
The claim commits an unresolved `requires_review` posture before execution;
consumer SIGINT/SIGTERM/SIGKILL leaves that conservative record without automatic
recovery or retry. Only the claiming consumer can finalize it after receiving the result.
Executor timeout uses SIGKILL and propagates its error as failure.

Admission is mandatory in both modes: omitting any or all admission arguments refuses invocation. Evidence is exact-scope JSON (`ScoutAdmissionEvidence` in `src/scout/runAdmission.ts`), pinned by a separate protected witness. It includes canonical Decision 0128 isolation inputs, current source review/QA, approved assignment, included subscription/capacity and zero-spend policy. A copied or fabricated reservation JSON cannot invoke the shared executor. Production stays Off and the source checkout must be clean at the pinned HEAD.

Both existing SQLite stores contain one `scout_admission` goal row; the runtime creates no schema or seed. Live stores have fixed paths in the normal user config directory: `scout-admission/decision-0128.sqlite` and sibling `scout-admission-witness/decision-0128.sqlite`. They must be outside the fixture and each other's restore directory. The witness retains sequence, lineage, full-history digest and the approved evidence SHA-256. Source/fixture recreation and alternate CLI paths cannot reset live allowance. A newer retained witness detects an older internally valid ledger. The trusted host custodian must preserve the witness independently; privileged replacement of all trusted stores/anchors is outside this guarantee. Missing authentic history stays **remaining allowance unknown**. Do not initialize an empty live ledger or hand-edit history to pass this command. This change provides no live seed/reset or approval-pin update operation.

Every reservation counts even after interruption; ambiguous attribution refuses retry. A retry needs a retained named failure, changed verified source and separate current-source code-review/QA pinned by the independent witness. Three attempts, two repairs, 90 seconds per attempt, 90 minutes including waits, clock rollback and Decision expiry are enforced. Clock admission also requires the existing kernel boot identity, monotonic intervals and uptime; refused bound observations persist, and missing/rebooted clock continuity cannot reset allowance. On macOS the kernel read requires ordinary host execution; unsupported or restricted environments refuse. Terminal auth/quota diagnostics and unknown failures never grant retry. The existing GNU `timeout` utility kills the executor process group even after consumer-parent death; missing utility fails closed without installing infrastructure. Omitting `--fixture-script` additionally requires real evidence, fixed host stores and the configured protected workspace. The adapter pins Codex/Luna low, ChatGPT login and OpenAI provider, with no paid key/fallback or metadata shell-command route.

No live history or trial is initialized by this source change. Historical protected-config uncertainty remains unresolved. A scripted fixture result proves source behavior only. From a clean committed checkout, `pnpm exec vitest run tests/run-consume-one.test.ts tests/scout-run-admission.test.ts` runs explicit synthetic stores and the public path with only the external executor scripted. The CLI is local-only; no service or phone/web demo is published. Operator and end-user verification are the same command; expect passing tests, zero live providers and no live workspace/service/remote changes.

## Common Execution Loop

```sh
capture_json="$(pnpm arcadia capture --workspace "$WORKSPACE" --text "Generate status report" --json)"
work_id="$(printf '%s' "$capture_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>console.log(JSON.parse(s).data.workItem.id))')"

plan_json="$(pnpm arcadia work plan "$work_id" --workspace "$WORKSPACE" --json)"
plan_id="$(printf '%s' "$plan_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>console.log(JSON.parse(s).data.plan.id))')"

run_json="$(pnpm arcadia work run "$work_id" --workspace "$WORKSPACE" --plan "$plan_id" --json)"
run_id="$(printf '%s' "$run_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>console.log(JSON.parse(s).data.run.id))')"

pnpm arcadia run show "$run_id" --workspace "$WORKSPACE" --json
```

## Existing Daily Commands

```sh
pnpm arcadia project list --workspace "$WORKSPACE"
pnpm arcadia queue --workspace "$WORKSPACE"
pnpm arcadia dashboard snapshot --workspace "$WORKSPACE" --json
pnpm arcadia work list --workspace "$WORKSPACE"
pnpm arcadia report status --workspace "$WORKSPACE"
pnpm arcadia review weekly --workspace "$WORKSPACE"
pnpm arcadia artifact list --workspace "$WORKSPACE" --json
```

### Progress review, per Project or portfolio-wide

```sh
pnpm arcadia review weekly --workspace "$WORKSPACE"                       # whole workspace
pnpm arcadia review weekly --workspace "$WORKSPACE" --project rebuster    # one Project
pnpm arcadia review weekly --workspace "$WORKSPACE" --project rebuster \
  --since 2026-07-01 --until 2026-07-31                                   # any bucket
```

Deterministic throughout — it compiles completed Actions, Logs, blocked work,
Decisions, and Artifact changes from existing rows. No model runs.

`--project` narrows every section to that Project and writes to
`reports/weekly/<slug>/<until>.md`, so a Project review never overwrites the
portfolio one for the same date. The two answer different questions: pooled
says what happened, scoped says whether *this* moved — which pooling hides,
because one busy Project reads as a productive week while four others sat
still. The "Projects Without Open Next Actions" section is portfolio-level and
is omitted from a scoped report.

`--since`/`--until` are free-form, so the "weekly" name is only the default
window — daily, monthly, or quarterly buckets are the same command.

When the workspace has opted into vault memory (`memory.enabled`), each review
is also projected into Obsidian as a `record_type: progress_review` Record under
`Arcadia/Records/Progress/<scope>/<year>/`. Unlike an accepted planning
Artifact, this is **not** gated behind a Decision: a progress review is a
deterministic compilation of things that already happened, so there is no
generated content to accept. Re-running a review that found nothing new is a
no-op — the Record is hashed with its generation timestamp excluded, so an
unchanged window does not churn the vault. A vault misconfiguration is reported
but never costs you the report.

### Preview or refresh a Project living-system story

```sh
pnpm arcadia memory system sync --workspace "$WORKSPACE" --project arcadia
pnpm arcadia memory system sync --workspace "$WORKSPACE" --project arcadia --apply
pnpm arcadia memory system sync --workspace "$WORKSPACE" --all --json
```

Exactly one of `--project` and `--all` is required. Preview is read-only and
reports created, updated, unchanged, stale, skipped, and refused entries;
`--apply` writes the same deterministic projection beneath
`Projects/<project-slug>/`. One bad Project does not stop `--all`. The command
uses the configured repository and Obsidian vault, makes no model or network
call, never installs a plugin, and never treats vault edits as authority.

Each repository owns its `docs/living-system.yaml`. Managed Project documents
and optional explicit `Action: plan-slug#action-id` Log lines supply history.
Generated pages expose provenance and freshness and remain useful as plain
Markdown; WikiLinks, transclusions, Markmap panes, and the Canvas split view are
progressive enhancements. To rebuild or roll back, operate only on the marked
generated Project subtree and re-run `--apply`; collisions with unmarked files
are refused and stale generated pages are retained rather than deleted.

Update an Action manually:

```sh
pnpm arcadia work update work_example \
  --workspace "$WORKSPACE" \
  --queue work_queue \
  --responsibility autonomous \
  --next-action "Run the deterministic skill" \
  --status in_progress \
  --json
```

Mark an Action done:

```sh
pnpm arcadia work done work_example --workspace "$WORKSPACE" --json
```

## Time, Scale, And Reports

Give a ledger entry a coarse size so Arcadia can reason about time cost.
Sizes are `quick` (≤15m), `short` (≤1h), `session` (1–3h), and `project`
(multi-session). Use `none` to clear one.

```sh
pnpm arcadia orientation entry update oentry_example --workspace "$WORKSPACE" --effort session
pnpm arcadia work update work_example --workspace "$WORKSPACE" --effort short
```

Say what today actually holds, then ask what fits a real gap. Both the fit
query and the packet's plan are deterministic — no model call.

The daily Discord Orientation Packet also includes a deterministic morning
narrative assembled from recent Logs, completed Actions, ready Artifacts,
pending Decisions, and blocked Actions. It highlights recent operating
changes, compares the last seven days of completed-Action throughput with the
preceding seven, names visible drag, and points out a likely coding-agent
handoff. It never invents causes or outcomes, and it does not depend on a model
being available at send time.

```sh
pnpm arcadia orientation capacity set --workspace "$WORKSPACE" \
  --note "one client session + ~1h of fragments; evening gone" \
  --session-blocks 1 --fragment-minutes 60
pnpm arcadia orientation fits --workspace "$WORKSPACE" --minutes 20
pnpm arcadia orientation timeline --workspace "$WORKSPACE"
```

Log real work you already did. `--at` is a local clock time and is optional;
so is linking the block to a ledger entry.

```sh
pnpm arcadia time log --workspace "$WORKSPACE" \
  --minutes 90 --description "Nav and contact form on the practice site" \
  --at 09:00 --entry oentry_example
pnpm arcadia time list --workspace "$WORKSPACE" --days 7
```

Read the story back. `activity` shows the raw interaction log Arcadia keeps
for free; the reports compose it into what moved, where the time went, and
what is becoming urgent.

```sh
pnpm arcadia activity --workspace "$WORKSPACE" --days 7
pnpm arcadia report daily --workspace "$WORKSPACE"
pnpm arcadia report weekly --workspace "$WORKSPACE"
```

The same natural-language reply loop understands all of it — sizes, capacity,
and time already spent:

```sh
pnpm arcadia orientation reply "the disposal's a whole afternoon" --workspace "$WORKSPACE"
pnpm arcadia orientation reply "today I have one client session and about an hour of gaps" --workspace "$WORKSPACE"
pnpm arcadia orientation reply "I spent about an hour on the car mirror this morning" --workspace "$WORKSPACE"
pnpm arcadia orientation reply "I have 20 minutes, what fits?" --workspace "$WORKSPACE"
```

## Watch And Rewind Workspace Activity

`arcadia timeline` is one read-only event stream for the whole workspace and
every Project: commits and worktrees across the main checkouts and every
registered Claude Code, Codex and OpenCode worktree, managed Sessions and their
roles, Agent Asks, Decisions, governed-record changes (Action done, pointer
moved, Plan activated), managed production, operator-script receipts and
Discord pings. Each event names its agent tool, semantic agent name where
derivable, kind of work (`plan-design`, `implement`, `review`, `verify`,
`integrate`, `govern`, `operate`, `observe`) and how each field was derived.

```sh
arcadia timeline                                   # last 24h, newest 200 events
arcadia timeline --since 6h --project arcadia --tool codex --kind verify
arcadia timeline --as-of 2026-10-06T03:31Z --since 6h   # the workspace as of then
arcadia timeline --ndjson --limit 1000             # one JSON event per line
arcadia timeline --follow --json                   # stream new events (polls every 15 s)
arcadia timeline --pull-requests                   # also read GitHub PRs (gh api GET)
```

It opens the workspace database read-only, reads repositories with read-only
Git, and records no activity row. An unreadable source becomes a
`source_error` event; the stream continues. Design, sources and Phase 2
options: `docs/proposals/operator-timeline.md`.

## Reconcile A Dead Session

A coding-agent Session sometimes exits (crashes, is killed, or the host
restarts) without ever calling back to report what happened. `session
reconcile` reads that Session's actual state directly — its worktree, its most
recent Run, the checked-in Plan — and writes one durable exit receipt plus the
resulting canonical next move. It never trusts a bare exit code: a clean exit
with no recorded Run is `missing_evidence`, not success, and a Run that
finished with `status: failed` or `requires_review` is never treated as
evidence of success either, even if the process itself exited zero.

```sh
pnpm arcadia session reconcile <session-id> --workspace "$WORKSPACE" --repo "$REPO" --json
```

When a Session's candidate has a clean, passing Run, reconciliation also
checks whether the standing production policy explicitly names this exact
`<project>/<action>` and delegates both its "acceptance" and "pointer"
mechanical transitions. If so, it settles a `complete` Agent Ask on the
Session's own candidate branch — the same canonical writer a manual `agent-ask
settle --operator` call would use — marking the Action done, appending its
Log entry and advancing the pointer, without a separate operator step. The
operator's own act of naming the Action in policy scope is the review this
relies on; it never marks a criterion "met" from the criterion's own text.
Outside that declared scope, or when the policy has lapsed, the Session is
left `successful_exit`/`incomplete_resumable` exactly as before, awaiting a
manual `agent-ask` settlement. Settlement still only commits locally on the
candidate's own branch — pushing and opening its pull request remain a
separate Working-Copy Safety step.

Operator QA steps:

1. Find a Session id to test with: `pnpm arcadia session show --workspace "$WORKSPACE" --json` shows the latest Session (pass a specific id as `session show <id>` once you have one), and the dashboard's Sessions view lists all of them, including ones left `prepared`/`running` after their process died.
2. Run the command above against that id.
3. Confirm the printed `Outcome:` line matches what actually happened to that Session (its worktree contents and last recorded Run), and that `Admitted for automatic next admission:` is `yes` only when the Action is genuinely done and the production policy is active.
4. Run the exact same command again with the same session id. Expect an identical result annotated `(already reconciled)` — reconciliation is idempotent and never re-transitions a Session or duplicates a receipt.

This command is normally invoked automatically as part of Session-exit handling; running it by hand is for diagnosing a specific stuck or ambiguous Session, or for the QA steps above.

## Check The Installed Runtime Is Current

```bash
pnpm arcadia production runtime-check [--repository <path>] [--json]
```

Read-only report, no workspace needed: is the installed broker release an
ancestor of the repository's `HEAD` with no differences in `src`, `scripts`,
`apps`, `config`, `database`, `package.json`, `pnpm-lock.yaml` or
`tsconfig.json`? Docs-only
differences stay current. It prints `current`, `head`, `installedRevision` and
the reasons (no installed revision, unknown revision, not an ancestor, differing
runtime paths) and does not refuse when the result is stale.

`pnpm arcadia production activate ... --require-current-runtime [--repository <path>]`
applies the same check as a gate: a new grant is refused before it is written when
the runtime is stale, naming the installed revision, `HEAD` and the reasons. A
replay of an already-settled `--request-id` still replays. Without the flag,
activation is unchanged. `--repository` defaults to the git toplevel of the
current directory.

## Measure Critical-Path Idle Time (Momentum Keeper Layer 1)

```bash
pnpm arcadia production idle-front [--workspace <path>] [--wakes-dir <path>] [--expect-wake <session-or-role>]... [--tap-ready-at <time>] [--route-at <time>] [--json]
```

Read-only, while production is Active or Inactive. Line 1 is one JSON row
(`arcadia-idle-front-row-v1`): `ts`, `critical_path` (`moving`, `blocked`,
`inactive` or `unreadable`), `blocker_class`, `blocked_since`, `detected_at`,
`route_at`, `tap_ready`, `idle_minutes` and `idle_minutes_by_cause`
(`detection_lag`, `no_route`, `waiting_on_operator`, `no_ready_work`, always
summing to the idle time), plus `armed_wakes`, `no_armed_wake` and
`missing_wakes`. Each further line is a timeline event
(`momentum.idle_front.check`, and `momentum.no_armed_wake` when no wake is
armed or the armed state is unknown) in the `arcadia-timeline-event-v1` shape.

- Only the production scope is the critical path. Side work never offsets idle
  time. One operator-bound blocker on any scope Action marks the whole path
  blocked, even while another scope Action is admitted, because production
  runs its scope serially.
- Detection lag ends at the first record strictly after `blocked_since` that
  shows someone learned of the block: an operator-granted policy receipt, or a
  ping naming a scope Action or production. An activation's own receipt, an
  automated Terminal Off and unrelated pings do not count.
- Never a false zero. An unreadable state, an unreadable blocker time or no
  movement record gives `null` minutes. An unknown scope gives
  `blocker_class: unknown` and a `null` split. An unreadable `ps` gives
  `no_armed_wake: null`. Parts are whole tenths and sum exactly to
  `idle_minutes`.
- `--tap-ready-at` and `--route-at` must not be later than now.

It reads production status, the last 200 worker merges, the timeline's
production and ping records, waiter processes (`ps`, anchored on an interpreter
running `wait-for-event.sh`, `quiet-watch.sh` or `comms-watch-issue.mjs`, or the
CLI running `timeline --wait` on this workspace) and armed-until files
(`{"schema":"arcadia-armed-wake-v1","session","role","armedAt","armedUntil"}`
under `<workspace>/.arcadia/armed-wakes/`, deferral D2 of
`docs/design/session-notifications.md`; only `production keeper-heartbeat`
writes one today; an `armedUntil` more than 6 hours ahead is ignored). It pings
nobody and writes nothing; the events are printed, not stored.

## Momentum Alarm And Keeper Heartbeat (Decision 0188)

```bash
pnpm arcadia production liveness-check [--idle-minutes <n>] [--keeper-grace-minutes <n>] ...
pnpm arcadia production keeper-heartbeat [--minutes <n>] [--session <name>] [--workspace <path>]
```

`production liveness-check` is the existing once-a-minute launchd timer. After
its worker check, unchanged, it computes the idle-front row above and runs two
alarms, each paging once through `arcadia ping` (agent `Momentum watch`, kind
`attention`) when its episode opens and once when it closes:

- **Run window.** Open while production is Active, and while it is Off with at
  least one scope Action (active or retained) not merged. Closed when Off with
  nothing waiting, so this alarm pages nobody on a finished run or a quiet
  night. Unknown while production is unreadable: an open alarm holds and
  nothing new opens; the worker check already pages an unreadable policy.
- **Duty.** Three conditions page once per root idle episode (agent `Duty
  alarm`), and only one episode is open at a time. Root precedence is custodian,
  then Off with nothing eligible, then ready below the floor.
  - **Off gate.** While production is Off, every duty condition pages only with
    `--duty-off-alarm` on `production liveness-check`. Otherwise a quiet Off
    night pages nobody. When production is not Off (Active, or unreadable), the
    custodian and floor conditions page by default. Turning the Off alarm on by
    default is the operator's decision. While Off with the flag off, nothing is
    judged: an open episode is carried, neither closed nor reopened, and it
    continues when production is not Off again.
  - **Cannot judge.** When a count or the custodian cannot be read, the duty
    alarm pages once per unknown episode (`🚨🚨🚨 DUTY CANNOT JUDGE`, with the
    reason), and prints `duty alarm cannot judge: <reason>` on every timer run
    while the reason holds. It closes with `✅ DUTY can judge again` when the
    read recovers. A custodian with no recorded coordinator is also reported
    this way, so a deployment without one pages once and logs the reason each
    minute.
  - **No custodian:** no live coordinator transcript (`rowan`) for 10 minutes.
    Unknown, not silent, when no custodian is recorded or the record cannot be
    read.
  - **Ready below floor:** the startable count is below `--ready-floor`
    (default 6). The count is the readiness read model's ready Actions across
    accepted Plans (the `arcadia start-run readiness` walk), so blocked Actions
    are not counted. It is read from the invocation checkout's documents. A
    successful read is reused for up to 5 minutes; a failed read is retried on
    every timer run. If it cannot be read, the count is unknown and the duty
    alarm cannot judge (see above). The
    default is uncalibrated, and it counts Actions, not batches. The operator's
    "always at least 2 batches ready" direction is not encoded yet.
    **Healthy-window limit:** a running Action suppresses the floor only while
    the live-admission **count** changed within 120 minutes. The read model has
    a count, not identities, so a swap of one admission for another does not
    restart the clock. Merges and settlements are not in the read model either,
    so they do not restart it. A first observation is not progress, so the clock
    starts only at a real change. Past 120 minutes, a stuck admission pages.
  - **Off with nothing eligible:** the startable count is zero while Off, and it
    pages only with `--duty-off-alarm`.
  - A recorded episode is written before its page is queued. If the queue then
    fails, the next run queues it again under the same key. If the condition has
    cleared by then, the page says it cleared before it was sent, and the episode
    closes at once. Dedupe on the outbox key is tested with a mocked outbox.
  - Each page's close line reports the episode's duration. Delivery (the outbox
    row) is recorded in the state file. Acknowledgment is not captured yet.
- **Idle.** `idle_minutes` at or above `--idle-minutes` (default 20, minimum
  5) in an open window pages `🚨🚨🚨 MOMENTUM: critical path idle <n> min —
  cause: <waiting on operator | no route | no ready work | unknown> — <remedy>`,
  linking `/todo` when a tap waits there, else `/production`. It closes with
  `✅ MOMENTUM: critical path moving again` or `run window closed`. `null`
  minutes hold, never page.
- **Keeper.** No live keeper heartbeat in an open window pages `🚨🚨🚨 MOMENTUM
  KEEPER NOT ACTIVE — last heartbeat <age | never> — start a keeper: …`. A
  heartbeat is live until its `armedUntil` plus `--keeper-grace-minutes`
  (default 10). It closes with `✅ MOMENTUM KEEPER active again` or `alarm
  closed` when the window closes. It never starts a helper: Rowan or the
  operator does, under Decisions 0188 and 0114.

- **Blind check.** When the momentum step cannot read the critical path for 3
  unbroken minutes, it pages `🚨🚨🚨 MOMENTUM CHECK FAILING for <n> min — the
  idle and keeper alarms are blind …` and closes with `✅ MOMENTUM check
  reading again`. The other alarms hold meanwhile. When the cause is the ping
  database itself, the page cannot be queued and shows only in `pnpm logs
  liveness` and the exit code, as with the worker alarm.

The duty thresholds are set with `--ready-floor <n>` and `--duty-off-alarm`
on a manual run; the timer uses the defaults (floor 6, Off alarm off):

```bash
pnpm arcadia production liveness-check --ready-floor 6 --duty-off-alarm
```

State lives in `<workspace>/.arcadia/momentum-watch.json`; an unreadable file
restarts both episodes, and the ping outbox's episode key stops a retry from
paging twice. A failure in either check never stops the other; the run exits
non-zero after both, carrying any page the other queued.

The same timer run also stops a coordinator predecessor whose custody has moved (#3029,
#3033), a step separate from the momentum alarms above. `coordinator accept` runs
its own stop inside the incoming coordinator's agent sandbox, where tmux can
answer unknown, so it can kill nothing and nothing retries it once custody has
moved. The timer runs outside any sandbox. Once a minute it finds each current
custodian's immediate predecessor generation that has yielded custody (status
`handed_off`), has its stand-down
recorded for that custodian, was relay-launched under exactly
`arcadia-coord-<role>-g<N>`, has a recorded session id and has no terminal stop
receipt. For each it runs the stop from "Predecessor stop after accept" as
runner `host-timer`, with the same interlocks, settled probe, pane-identity
check and `predecessor-stop-g<N>.json` receipt (a `failed` receipt becomes
`stopped`, keeping the earlier one as `supersedes`). A terminal receipt ends
candidacy, so later runs probe and kill nothing. Only that exact tmux case is a
target: never a bg, desktop or unrecorded predecessor, an older generation or
the successor. A deferral, including a held relay lock, is not paged; the next
minute retries. START's no-competing-Session check tolerates the live
predecessor only until its stop receipt becomes terminal, and for at most 30
minutes after the accept (see `coordinator relay-sessions`). If a run still
leaves it unconfirmed stopped past that window, START holds it and the operator
is paged once for that generation; stop it by hand.

`production keeper-heartbeat` is the keeper's side: it writes
`<workspace>/.arcadia/armed-wakes/momentum-keeper.json`
(`arcadia-armed-wake-v1`, role `momentum-keeper`, `armedUntil` = now plus
`--minutes`, default 60, at most 360); besides the CLI's usual activity row it writes nothing else. A keeper runs it at
every wake with `--minutes` covering its next fallback wake.

## Host Yield (Codex pause and resume)

`arcadia host-yield` lets Signal or Rowan ask the operator's Codex app work on the
Arcadia Mac to give the host to a production run, and give it back. One lease file,
`~/.arcadia/host-yield.json` (`arcadia-host-yield-v1`, override with
`ARCADIA_HOST_YIELD_FILE`), is the only state. It grants no production, press or
merge authority and opens no workspace.

| Command | Effect |
| --- | --- |
| `host-yield status [--json]` | Lease, level, minutes left, processes acted on. An expired lease is reverted and cleared. |
| `host-yield pause --reason "<why>" [--ttl 90m] [--level yield\|throttle] [--include-cli] [--dry-run]` | Writes the lease, then acts on processes running under the Codex app. Refuses while a lease is active. `--level freeze` is refused: freeze is not available until a Decision records it. |
| `host-yield renew [--ttl 90m]` | Extends the active lease from now. `--level freeze` is refused; a freeze lease found on disk is renewed as throttle. |
| `host-yield resume [--force]` | Reverts every process the lease acted on, then removes background priority from every live Codex app target (and continues any process an earlier freeze stopped with `SIGCONT`), then clears the lease. An unreadable process table keeps the lease. `--force` clears an unreadable lease, continuing and unthrottling every live Codex app target. |

Levels. `yield` touches no process: adopting repositories run a gate before their heavy
scripts that waits while a lease is active (private-practice-now:
`scripts/host-yield-gate.mjs`). `throttle` (default, operator's choice 2026-12-07)
also puts each target in macOS background priority (`taskpolicy -b -p`; resume `-B`).
`freeze` is not available until a Decision records it: `pause` and `renew` refuse it with
a non-zero error, and nothing in `host-yield` sends `SIGSTOP`. A freeze lease found on disk
(hand-written or from an earlier version) is enforced as `throttle`; resume and the host
timer still send `SIGCONT` to any process an earlier freeze stopped.

Targets are strict descendants of a process inside `Codex.app` that are not themselves
inside the bundle: the Codex agent and app processes keep running so their streams stay
up. `--include-cli` adds descendants of `codex` CLI processes. Whole subtrees of every
running `com.arcadia.*` launchd agent, every `arcadia-*` tmux pane and the caller's own
ancestry are excluded by pid; an unreadable `launchctl list` refuses. Each acted-on
process is recorded with its `ps` start time, and resume skips a pid whose start time
changed.

Every lease expires (default 90 minutes, at most 4 hours). The once-a-minute
`production liveness-check` timer, outside any agent sandbox, re-sweeps an active lease
so Codex commands started after the pause are acted on too, and reverts and clears an
expired one, so a lease never outlives its TTL if Signal dies. A sweep that finds the lease resumed while it ran undoes its own changes. Its line is quiet unless
it acted, a lease expired or a revert failed (a failed revert keeps the lease for the
next run).

Unmeasured: whether throttling alone brings load1 under the START card's `quiet_host`
limit (`scripts/start-run.sh`, `QUIET_HOST_MAX_LOAD1`). Load average counts runnable
threads, and background-priority threads stay runnable. Measure before relying on it.

## Coordinator Context Budget (#2242)

```bash
pnpm arcadia coordinator budget [--session <id>] [--workspace <path>] [--json]
```

Change (1) of the coordinator handoff design (PR #2223). After the momentum
alarm, the same `production liveness-check` timer run measures each live
coordinator's context occupancy from the host's own files and pages once per
threshold per session through `arcadia ping` (agent `Coordinator budget`, kind
`attention`). It calls no model and starts, stops or messages no session.

- **Coordinators** are sessions whose title starts with ⭐ (Signal) or 🚦
  (Rowan) and whose file was written in the last 120 minutes. Helpers (↳) and
  untitled sessions are ignored. Claude: the last `custom-title` line of
  `~/.claude/projects/*/<session>.jsonl`. Codex: `thread_name` in
  `~/.codex/session_index.jsonl`, with its `sessions/**/rollout-*-<id>.jsonl`.
- **Occupancy.** Claude: the last main-chain (not `isSidechain`) assistant
  `message.usage`, `input_tokens + cache_creation_input_tokens +
  cache_read_input_tokens`; after a `compact_boundary` with no turn yet, its
  `compactMetadata.postTokens`. The window comes from the status-line capture
  when its `session_id` is this session, else from a hand-registered table in
  `src/coordinators/budget.ts` with each model's evidence. Codex: the last
  `token_count` event's `info.last_token_usage.input_tokens` over
  `info.model_context_window`.
- **Thresholds** (the design's starting values): prepare 50%, due 60%, forced
  75%. `👆 HANDOFF PREPARE: <title> at 51% context — …`, `👆👆 HANDOFF DUE:
  <title> at 61% context — start its successor: …`, `👆👆👆 HANDOFF OVERDUE: …`.
  A jump past several lines pages only the highest. Each line pages at most
  once per episode; a compaction starts a new episode.
- **Unmeasured.** No usage line, no registered window, a window below an
  observed compaction, tokens above the window, or a session file that cannot
  be read: `👆👆 HANDOFF DUE: <title> context unmeasured — treat it as due: …`,
  with the reason and the main-chain turn count as a labelled coarse proxy,
  never a percentage. A session with no usage at all is held for its first 60
  minutes, and one just compacted with no new count for 10 minutes.
- **Marker.** Each coordinator past prepare, or unmeasured, has
  `<workspace>/.arcadia/coordinator-budget/<agent>-<session>.json` (level,
  `handoff_due`, tokens, window, next step, pings sent), removed when it is
  back under prepare. State is in `state.json` beside it; the outbox's episode
  key (`budget <level> <agent>:<session>`) stops a repeat after a lost state.

`coordinator budget` is the read-only view a coordinator runs at each wake:
it measures every live coordinator now, shows the pages the timer already
sent, and leads with this session's banner (`--session`, default
`CLAUDE_CODE_SESSION_ID` or `CODEX_THREAD_ID`). It writes and records nothing.
It opens no custody registry: for this session or `--session`, a registered
custodian whose title has no ⭐ or 🚦 is listed as a coordinator through the
timer's marker (its `role`), and when none is found the view says it did not
read the registry, never that none is registered (#3383). The timer measures and pages the custodian either way.

## Coordinator Relay Sessions (#2286)

```bash
pnpm arcadia coordinator relay-sessions --project <slug> [--workspace <path>] [--json]
```

Read-only. Lists the exact tmux names of registered, relay-launched, current
coordinator custodians that `scripts/start-run.sh`'s no-competing-Session check
tolerates, with a reason for each name it holds back (a handoff in flight, not
relay-launched). Besides custodians it tolerates one more name per role: a
current custodian's immediate predecessor generation that has yielded custody
with its stand-down recorded, recorded under exactly `arcadia-coord-<role>-g<N>` and its
own session id, whose stop receipt is absent or not terminal (`failed`,
`deferred`), and only within 30 minutes of the custodian's recorded accept. That
tolerance lasts until the host liveness timer stops it (see `production
liveness-check`); a terminal receipt, an unreadable receipt, an expired window or
an unreadable accept time holds it, and a live session under that name is then a
competing Session to stop by hand. It starts, stops and records nothing and
grants no authority.
See `docs/agent-guidance/coordinator-handoff-design.md`, "START and the relay's
tmux sessions". A live session is tolerated only if it also runs the row's
recorded `--session-id`, which START checks itself.

## Coordinator Registration And Stand-Down (#2500, Decision 0227 A)

```bash
pnpm arcadia coordinator register --project <slug> --role <rowan|signal> --challenge
pnpm arcadia coordinator register --project <slug> --role <rowan|signal> --confirm <nonce> --session-id <id> --tier <light|standard|heavy> --identity "<label>" [--correct]
pnpm arcadia coordinator stand-down --project <slug> --role <role> --successor <n> [--challenge | --confirm <nonce> --session-id <id>]
```

`register` records a Claude Code coordinator as the generation-1 custodian,
bound to a verified Session (Decision 0227 A's reviewed first-registration and
correction route). `--challenge` prints a one-time nonce (10 minutes). Run it
inside the Session being registered: Claude Code writes the command output into
that Session's own transcript, and `--confirm` finds
`~/.claude/projects/*/<session-id>.jsonl`, requires the nonce in it, requires the
transcript to have been written within 10 minutes, and records the provider
(`claude`) and model **the transcript names**, not a caller-supplied value. The
session id is `CLAUDE_CODE_SESSION_ID` in that Session. Tier and identity are
declared and checked only for shape. A second registration is refused;
`--correct` repeats the same proof and is refused for a relay-launched custodian
(it moves only through `accept`), while a successor is launching, and while a
different recorded Session is still live (it must correct itself or end first).
The previous values go to the generations log.

`stand-down` is the predecessor's own record that it yields to launching
generation N; `accept` refuses (`predecessor_not_stood_down`) until the current
custodian has recorded it for exactly that generation. A relay-launched custodian
proves itself with its custody token. A registered desktop custodian uses the
same challenge, and the Session must be the one recorded in its row. It records
only. After `accept` succeeds, the relay stops the handed-off predecessor by its
exact recorded identity (next subsection), so the predecessor need not stop itself.
Not a cryptographic bind: a process that can write the transcript directory can
forge the proof. Neither command launches, spends or grants authority.

### Predecessor stop after accept (gate 10, stop half)

`accept` stops the predecessor under the same relay lock as the custody transfer.
The START press interlock is bound to the Project's registered primary checkout
(`project_metadata.repo_path` for the Project's slug, the same registration planning
promotion and plan activation read), not to where the command runs. The stop reads
that checkout only when the registration is a primary worktree and the checkout
that the command runs in, or an explicit `--repo`, resolves by realpath to the same
checkout. Running `accept` from another clone's primary, or passing another clone
or a linked worktree as `--repo`, defers the stop as `interlock_repository_unbound`.
A Project with no registered checkout, or a registered path that is missing or not
a primary worktree, defers too. A missing operator-scripts library, or one without
`runs/operator`, is unknown and defers on this path; the shared reader used by
`renew` still reads a missing directory as no press (unchanged here). The stop runs only when the successor is custodian
and the predecessor is `handed_off` with its stand-down recorded for exactly that
generation. Its identity is decided by recorded fields only:

- `tmux`: a relay-launched predecessor (it holds a custody token) whose recorded
  tmux name is exactly `arcadia-coord-<role>-g<N>` for its own generation. Runs
  `tmux kill-session -t =<name>`, then checks `has-session`. A session still live
  is `failed`, never `stopped`.
- `bg`: a relay-launched predecessor with a recorded `claude --bg` id (`bg_stop_id`,
  and no tmux name). Runs `claude stop <id>`. An id equal to the successor's is refused.
- `desktop` or unrecorded: never stopped. The outcome is `manual_stop_required`, with
  the exact title and session id, and one ping. Nothing is guessed.

Each run writes `predecessor-stop-g<N>.json` beside the generations log (schema
`arcadia-coordinator-predecessor-stop-v1`): predecessor and successor identity, the
exact command, the outcome, the detail and start and finish times.

| Outcome | Meaning | Terminal? |
| --- | --- | --- |
| `stopped` | The exact session or background id was stopped. | yes |
| `already_stopped` | No live tmux session of that name, or `claude` no longer knows the id. | yes |
| `manual_stop_required` | Desktop or unrecorded identity; the operator ends it by hand. Pinged once. | yes |
| `failed` | The stop was attempted and did not take. Pinged loudly. Custody is unaffected. | no (a re-run tries again) |
| `deferred` | Refused: a START press is running or unreadable, a launch of the role is in flight, or the repository is unresolved. Nothing is stopped. Pinged. | no |

A re-run after a terminal outcome reports the receipt (`reused: true`), runs
nothing and pings nothing. Still open: a live proof with a real tmux pane or
`claude` session; desktop predecessors are never stopped automatically; nothing in
the relay writes `bg_stop_id` yet (the relay launches in tmux); and a `deferred` or
`failed` stop of a `bg`, desktop or unrecorded predecessor has no command that
re-runs it on its own (it waits for a later accept or a manual stop by the
identity in its receipt). Only the exact-name tmux method is retried: the host
liveness timer re-runs it every minute (see `production liveness-check`) until a
terminal receipt exists.

## Check A Design Record Or Field Guide

```bash
pnpm arcadia design check <path> [--ready] [--matrix] [--json] [--workspace <path>]
```

Read-only validation of an Arcadia Design file, dispatched on its `schema`:
`arcadia-design-record-v1` (`docs/design/<slug>/record.yaml`) or
`arcadia-design-field-guide-v1` (`.agents/skills/arcadia-design/field-guides/`).
The contracts are `references/record-format.md` and `references/field-guide-format.md`
in the `arcadia-design` skill. It reports every problem, not only the first, and
prints the record's `record_hash`. Exit 0 means no problems; otherwise it fails with
`VALIDATION_ERROR` and exit 1, listing the problems in the message and, with
`--json`, in `error.details.problems`.

- `--ready` adds the ready gate (confirmed frame, traced requirements, settled
  choices, verified or accepted risk, independent current scrutiny).
- `--matrix` prints the derived shared, differentiated, choices, trace and cut-or-later
  views. They are computed on each run and never stored.
- A record must be at `<project root>/docs/design/<slug>/record.yaml` with `PROJECT.md`
  at the project root; a `PROJECT.md` anywhere else does not count. Paths stay inside
  their root (the record's directory, the project root, or the workspace); an
  absolute path, a `..` escape or a symlink that leaves it is a problem.
- Mission `file` is exactly `PROJECT.md`, `CONSTITUTION.md` or `NORTH_STAR.md`, and a
  quote has at least 20 non-whitespace characters. `--ready` also resolves each
  `confirmed_ref` and `decision_ref` to an approved `docs/decisions/NNNN-*.md` or an
  operator `repo` source, and requires each review report to contain its hash.
- A `workspace` source is verified only when a workspace directory resolves (the
  flag, then the normal resolver) and the file exists there; otherwise it is a
  warning, and a problem under `--ready`. A present file with a different hash is a
  problem.
- It opens no database and writes nothing, including no activity record.

## Look Up The Exact Way Passage

```bash
pnpm arcadia way lookup "<question>" [--budget <bytes>] [--limit <n>] [--json]
```

Aliases: `way find`, `way consult`. Finds the smallest passages of the checked-in
guidance that answer a question, so an agent need not read whole documents. It
is read-only evidence tooling: deterministic (BM25 over lightly stemmed words, no
model, no network), it opens no database, writes nothing, records no activity,
and grants no authority.

- **Corpus (a fixed list under the Way root):** `docs/agent-guidance/*.md`,
  `CONSTITUTION.md`, `AGENTS.md`, `START_HERE.md`, `OPERATOR_CONTEXT.md`,
  `INSTALL_WITH_A_CODING_AGENT.md`, `SETUP.md`, `docs/arcadia-semantics.md`,
  `docs/managed-documents.md`, `docs/planning-process.md`,
  `docs/working-copy-safety.md`, `docs/operating-model.md`, `docs/COMMANDS.md`,
  `docs/operator-demo-and-release-contract.md`,
  `docs/managed-production-readiness.md`, `docs/notes-to-self.md` and
  `.agents/skills/*/SKILL.md`. A missing file is skipped. A symlink, or a file whose
  real path leaves the root, is never read.
- **Way root:** the enclosing Project when it holds `docs/agent-guidance/index.json`,
  otherwise Arcadia's own checkout. `--json` reports which (`rootSource`). With
  neither, it says so and exits 1. The package does not ship this corpus (`files`
  in `package.json` lists only the Intelligence client), so an installed copy finds
  it only inside a checkout.
- **Passages:** each file is split at `##` and `###` (not inside code fences); text
  before the first heading belongs to the title. An address is `path#slug` with
  GitHub's slug and its `-1` numbering for duplicates, and `sha` identifies the
  passage text. A `<details>` block counts only when the tag starts a line outside
  a code fence, and only when it closes; an unterminated one is not a block, its
  text is kept and a warning names the file. Text inside a block, and sections whose
  heading says superseded, historical, obsolete or outdated, are left out
  (`supersededSkipped` counts them); text after a block's close returns to the
  section that was open when it began.
- **Results:** at most `--limit` (default 3) passages and `--budget` (default 1500)
  excerpt bytes, each with `address`, `heading`, `excerpt`, `line` (where the
  excerpt starts in the file), `sha`, `score` and `sourceClass` (`canonical`,
  `operator_guide`, `hot_cache`). A passage over budget returns its best-matching
  chunk and `truncated: true`; read the address for the rest. `CONSTITUTION.md`
  and any passage that states a rule with an exception come back whole when they
  fit, never as an unmarked fragment. `--budget 0` returns addresses with no
  excerpt; negative or non-numeric numbers are refused.
- **`matched` is about wording, not correctness.** It is true when the best chunk
  scores at least 4, holds 60% of the question's term weight (a word found nowhere
  in the corpus counts against it), matches two distinct terms, and, for a
  one-word question, has that word in its heading. A match does not mean the
  passages answer the question: on the development fixture, many matched results
  miss the material a reader would want. The human output therefore begins "These
  are the closest passages by wording and may not answer the question; read them
  before relying on them." When nothing matches it says the Way does not clearly
  answer and lists only the nearest addresses, with no excerpts.
- **Output:** the human output is that notice, the Way root, then the excerpts and
  their addresses. The root line always says which guidance was read, and says
  plainly when a Project without `docs/agent-guidance/index.json` fell back to
  Arcadia's own checkout. `--json` adds `elapsedMs`, `passagesScanned`,
  `largestPassageBytes`, `root`, `rootSource`, `projectRoot` and `warnings`;
  everything but `elapsedMs` is identical between runs.

## Retire An Unpreservable Incomplete Handoff

A Session that exits `incomplete_resumable` leaves a lease handoff that the next
tick resumes in the same worktree. When the host can never capture that
candidate (Issue #2490: a 71.9 MiB tree the capture refuses on every resume), the
Action deadlocks. This verb retires exactly that handoff so the next tick
dispatches the Action fresh. Two phases, like `agent-ask settle`:

```sh
pnpm arcadia session retire-handoff <session-id> --request-id <id> --reason "<why>" --workspace "$WORKSPACE" [--json]
pnpm arcadia session retire-handoff <session-id> --request-id <id> --reason "<why>" --workspace "$WORKSPACE" --apply --preview <fingerprint> [--json]
```

The preview writes only the CLI activity entry and prints the fingerprint, the
candidate worktree and the claim it would release. Apply refuses unless every
fact still matches. Refusal codes: `session_unknown`, `not_incomplete_resumable`
(no exit receipt, another outcome, or no lease handoff), `already_superseded`
(including an earlier retirement under another request id), `preserved_candidate`
(a `worker-tick-preserve-<session>` preservation receipt exists: resume or
integrate it instead), `session_live` (a prepared or running Session for the
same Project, Plan and Action, or the handoff's terminal is live),
`production_active` and `production_unknown` (retire only while managed
production is Off, the same stance as `session dispose-recovery`), `request_reused`
(the request id retired a different Session), `stale_preview`.

Effect, in one transaction: the exit receipt's `superseded_by_session_id` becomes
`retired:<request-id>` (so the Session is no longer a resumable handoff or a
terminal candidate gating admission), the Action claim held by that candidate is
released (its worktree reservation stays, so `tidy` still protects it), and one
append-only row in `session_handoff_retirements` records the reason, Session,
Action, worktree, branch, base revision and time. It never touches the worktree,
branch, files, Agent Asks or Plan documents. The candidate stays on disk,
untouched, for manual salvage. The same request id and state replays the same
receipt (`already recorded`).

A drafted completion Ask for the stalled candidate is separate: reject it through
`agent-ask settle` before the next START so it cannot hold the Action.

Automatic retirement of a stale base (Issue #3015). Any standing-policy launch
(the managed tick, `session launch --standing-policy`, host enrollment) applies
the same retirement itself, with request id `stale-base-<session-id>`, instead
of resuming a same-Action handoff whose base and head both lack a main commit
that touches a file the Action's criteria name; it then dispatches the Action
fresh from current main. Unlike this verb it tolerates `production_active` (it
runs only under an Active standing policy) and `preserved_candidate` (the
commit is already pushed); every other refusal, or an undecidable check, keeps
the resume. The receipt's reason lists the main commits and files, and, for a
preserved candidate, its commit and pull request URL, which then needs closing
or salvage by hand. A worktree whose resume chain ends in a retirement (A
resumed as B, B retired) no longer counts as an orphan candidate for a later
fresh launch or `arcadia go`. Look for `Retired the resumable handoff` in the
worker log.

Operator QA:

1. With Production Off, run the preview for a Session whose exit is
   `incomplete_resumable` and which has no preservation receipt. Expect
   `Ready: yes`, a fingerprint, and the worktree path.
2. Run it against a Session that is not such a handoff (or while Production is
   Active). Expect `Refused (...)` with the matching code and no change.
3. Run the apply with the fingerprint. Expect `Retired handoff: hretire_...` and
   the worktree path "left on disk, untouched".
4. Run the apply again. Expect `(already recorded)` and no second row.
5. Check the worktree: `git -C <path> status --porcelain` and `git -C <path>
   rev-parse HEAD` are unchanged.
6. After the next START, the tick launches a new Session in a new worktree from
   the current base, with a new completion request id.

## Dispose A Failed Recovery Successor With No Recorded Start

An explicit `--recover-session` successor can fail with no recorded provider
start (Issue #1920: a worker exit receipt borrowed from an unrelated Run made
the launcher refuse its own successor). Every later recovery of the original
then refuses. The supported disposition appends one record and changes nothing
else:

```sh
pnpm arcadia session preview-dispose-recovery --original <session-id> --successor <session-id> --workspace "$WORKSPACE" --repo "$REPO" --json
pnpm arcadia session dispose-recovery --original <session-id> --successor <session-id> --workspace "$WORKSPACE" --repo "$REPO" --fingerprint <previewed-sha256> --json
```

The preview writes only the CLI activity entry. The record binds the original,
successor, consumed request, the successor's exit receipt (if any), candidate
HEAD, claim generation and the evidence of no recorded provider start: no
start time, exit status, live terminal, candidate process or Session log (the
recording wrapper creates that log before the provider runs). It never
rewrites or deletes a Session, receipt, attempt or claim, never releases a
claim and launches nothing. Refusal codes:
`foreign_pair`, `original_not_terminal`, `successor_live`, `successor_started`,
`successor_exited`, `successor_not_failed`, `successor_recording_present`,
`candidate_reused`,
`candidate_dirty`, `candidate_moved`, `candidate_process_live`,
`claim_missing`, `production_active`, `production_unknown`,
`already_disposed`, `stale_preview` (any bound fact, such as the claim
generation, changed). Repeating the apply with the same fingerprint returns the
same receipt. Afterwards a fresh `session preview-launch --recover-session
<original>` request may become ready; the consumed request stays consumed, and
that launch still needs its own separate approval.

## Assess A Candidate PR's Blast Radius Before Merge

Before a candidate merges, independently assess its blast radius against the
base revision it branched from: which paths it touches, how large the diff is,
and whether it touches controller safety, authority, concurrency, or canonical
state-transition code (`src/production/`, `src/ask/`, `src/sessions/`,
`src/dispatch/`, `src/db/`, `src/git/`, `.github/`, or a dependency
manifest). This is the "Independent Arcadia QA" step named in
[`docs/arcadia-development-orchestration-vision.md`](arcadia-development-orchestration-vision.md)'s
target development loop — it produces a recommendation only and never merges,
deploys, or grants itself authority to.

```sh
pnpm arcadia pr assess-blast-radius --workspace "$WORKSPACE" --repo "$REPO" \
  --project my-project --plan my-plan --action my-action \
  --base main --candidate <candidate-sha> --json
```

An unambiguous, narrow change with no matched safety path and a diff under the
configured size threshold proceeds automatically: a durable, pre-approved
review record is written, and nothing further happens. Any other case —
a matched safety path, a large diff, a review pass that could not run, or no
diff at all — escalates by opening exactly one Decision naming the concern,
the touched paths, and a recommendation; the PR must not merge until that
Decision is answered. Reassessing the same candidate revision always replays
the original recommendation rather than computing again or opening a
duplicate Decision.

Operator QA steps:

1. Pick a real merged or open PR's base and candidate SHAs (`git merge-base main <branch>` and the branch's tip).
2. Run the command above against that repository, Project, Plan, and Action.
3. For a narrow, non-safety change: confirm `Outcome: proceed` and that a new `review_items` row was written (`arcadia review` — filtered locally, or inspect the workspace database directly).
4. For a change touching one of the named safety paths, or a large diff: confirm `Outcome: escalated`, that exactly one Decision opened (visible via `arcadia review` or the dashboard), and that the PR is not merged.
5. Run the exact same command again with the same `--candidate`. Expect an identical result annotated `(already assessed)` — assessment is idempotent and never re-computes or opens a duplicate Decision for the same revision.

Automating the actual merge on top of this assessment is a separate, explicit
approval boundary (see the orchestration vision document's trigger table) and
is not part of this command.

## Read CodeRabbit's Verdict On A PR (Advisory)

Every PR gets an independent agent review at creation (see the "Independent
review gate" in `docs/agent-guidance/pull-requests.md`). CodeRabbit, where a
repository has a `.coderabbit.yaml`, is an advisory second opinion: this
command reads its current verdict, and an agent considers what it says but
never waits for it and never needs its approval to merge.

```sh
pnpm arcadia pr code-review 325 --json
pnpm arcadia pr decline-finding PRRT_kwDO... "Not reachable: the caller already validates this." --json
```

`code-review` only reads. It waits (up to `--timeout-min`, default 20) for the
`CodeRabbit` commit status on the PR's pushed head to finish, then returns
`verdict`: `done` (approved, or nothing unresolved; `note` says which), `fix`
(unresolved `findings`, each with its `threadId`), or `cap` (findings remain
after three fix rounds; a significant finding is reported to the operator, and
the command never gates a merge). Findings CodeRabbit places
outside the diff have no thread, so they are flagged by `outsideDiffFindings`
with their text in `prompt` but never block `done` on their own. A draft PR, an unpushed local HEAD, a timeout, or a
CodeRabbit failure is an error rather than a verdict, and so is a paused,
skipped or rate-limited head (`CODE_REVIEW_NOT_COMPLETED`). None of these
blocks a merge: the independent review gate governs, so never wait for a rate
limit to reset or re-trigger CodeRabbit to unblock one.

`decline-finding` replies on the thread with the reason and resolves it, so a
wrong finding stops being open on the bot's side without being silently
ignored; it never replaces the independent review gate.
CodeRabbit only approves when `.coderabbit.yaml` sets
`reviews.request_changes_workflow: true`.

## Working-Copy Safety

Scan every active Project's configured repository and all of its Git worktrees
and unmerged local branches without changing repository state:

```sh
pnpm arcadia work monitor --workspace "$WORKSPACE"
pnpm arcadia work monitor --workspace "$WORKSPACE" --json
pnpm arcadia work monitor --workspace "$WORKSPACE" --no-pull-requests
```

The scan reports preservation (`UNSAVED`, `LOCAL ONLY`, `PUSHED`,
`IN PR`, `LANDED`) separately from delivery (`WORKING`, `DRAFT`, `REVIEWABLE`,
`MERGE-READY`, `BLOCKED`). GitHub lookup is best-effort and read-only; with
`--no-pull-requests`, local Git evidence remains complete except for PR state.

Reconcile one completed coding-agent worktree and verify the repository's next
governed handoff:

```sh
pnpm arcadia go --repo /path/to/project --source /path/to/finished-worktree
pnpm arcadia go --repo /path/to/project --source /path/to/finished-worktree --agent codex --apply
pnpm arcadia go --repo /path/to/project --source /path/to/finished-worktree --agent claude --apply
pnpm arcadia go --repo /path/to/project --source /path/to/finished-worktree --agent claude --apply --model claude-opus-5 --effort high
pnpm arcadia go --repo /path/to/project --source /path/to/finished-worktree --agent opencode --apply --model opencode-go/deepseek-v4.1-flash --effort high
pnpm arcadia go --repo /path/to/project --source /path/to/finished-worktree --json
```

The first command is a deterministic preview. `--apply` is accepted only when:

- the source and any checked-out base worktree are clean;
- the source has a named agent-owned branch (`codex/`, `claude/`, `opencode/`,
  `agent/`, or Claude Code's `worktree-` prefix);
- either the local base branch is an ancestor of the source, so integration is
  a strict fast-forward, or the source is already integrated: it is an
  ancestor of the base, or `git cherry <base> <source>` finds no source-only
  patches and Arcadia's local net-diff proof confirms those patches remain on
  the base;
- the repository resolves exactly one dispatchable Arcadia Action with no open
  Decision or document blocker; and
- the source is not detached and has no source-only patch; a genuinely
  divergent source remains preserved and requires a reviewed Arcadia repair.

On `--apply`, Arcadia first fetches the base branch's tracked remote and
fast-forwards local base onto it when that is a clean ancestor relationship.
The fetch names only the configured upstream branch and lands first in an
isolated controller ref, so a rewritten upstream cannot overwrite the prior
remote-tracking evidence and become acceptable on retry.
When the checked-out base is genuinely ahead and behind, the host controller
reconciles only if every local-only commit has recognized Arcadia governance
provenance and managed-document paths, history has exactly one complete merge
base, no custom merge driver can execute, the remote was not rewritten, and
Git computes a conflict-free tree. Arcadia checks the result in a temporary
detached checkout by first creating an unreferenced two-parent candidate from
the exact local and fetched remote heads. It requires a dispatchable governed
Action before that candidate can move any branch. It then rechecks every pinned
ref, advances the clean checked-out base with hooks disabled, verifies the
result, and reports all input and result SHAs in `baseRemoteSync`. A prepared
source is accepted only when its work is already present in one of the pinned
histories. Conflicting, unrelated, rewritten,
unrecognized, missing-observation, or concurrently changed history refuses
without a prepared worktree and without a manual rebase/merge remedy.

An already-integrated source leaves the base unchanged, then follows the same
retirement and dispatch path. Arcadia removes
a linked source worktree or switches a primary task checkout back to the base
branch, deletes only the verified-safe local source branch, prunes worktree
metadata, rechecks dispatch, and reports the base ref plus the `arcadia
advance` handoff. Cleanup never pushes, deletes, or otherwise mutates a remote
ref; a stale source tracking ref cannot veto local retirement after the local
proof succeeds. With
`--agent codex`, `--agent claude`, or `--agent opencode`, it also creates a uniquely named isolated
worktree from that updated local base and prints an exact launch command,
pinned to a model resolved for that agent, in this order:

1. an explicit `--model`, trusted as-is and never re-resolved;
2. else the plan's `recommended_model`, read from the plan as it exists *after*
   the fast-forward — the recommendation itself may be new content the merge
   just introduced. A logical tier (`light`, `standard`, `heavy`) resolves to
   that agent's tier model from the registry in `src/codingAgents/modelTiers.ts`
   (overridable per workspace by `config/coding-agent-models.json`); a concrete
   model is used as-is when it plausibly belongs to the agent, and otherwise
   falls back to the agent's `standard` tier with the substitution printed. A
   value that is neither a known tier nor recognizable for any agent is refused.

Effort resolves independently: `--effort`, else the plan's
`recommended_reasoning_effort`, else the tier's own default. Resolving no model
at all is a refusal; Arcadia will not launch an agent session unpinned. That
refusal does not
undo an already-completed fast-forward, since the two are independent
outcomes: retiring the finished worktree is valid on its own, with or without
a next agent session. It does not stage arbitrary files, reset, force-merge,
push, open a PR, or launch an agent process implicitly. The one commit it may
create is the audited divergent-base reconciliation described above.

This command intentionally evaluates only the named source worktree. Other
worktrees remain untouched. Unsafe source state is a refusal with an exact
remedy, not permission to clean it automatically.

Install the protected broker used by unattended Codex, Claude Code, and
opencode `arcadia-go` skills:

```sh
pnpm arcadia go-broker install
```

Installation is refused unless Arcadia is at a clean, committed repository
root. The command builds the CLI, copies the resolved local dependency tree into a self-contained runtime at
`~/.local/share/arcadia/go-broker/releases/<git-sha>/`, atomically updates
provider-specific launchers under `~/.local/bin/` for `go`, prepared-worktree
`advance`, read-only `work monitor`, and the combined read-only `brief` (which
runs `advance`, `work monitor`, and the next dispatch-brief resolution
together), installs the shared managed skill, and
converges both providers' permission and sandbox configuration. It
preserves unrelated settings, removes recognized legacy broad Arcadia-go
allowances, and backs up changed user-owned files. It makes no registry request:
missing local dependencies refuse with the `pnpm bridge:worktree` recovery command.
Installation is an operator
setup/update action. Before success it creates and retires a disposable
candidate beneath `~/.codex/worktrees`, verifying candidate/source writes,
dependency bridging, a temporary SQLite database, candidate and Dashboard
builds, Vitest, and syntax-checking the revision-pinned compiled broker. A
failure reports the blocked operation and one recovery command without
loosening Codex's sandbox. Both installed provider `go` executables always
submit a bounded host-worker request, even from a host terminal, and never
mutate shared Git metadata in the calling process. The agent runtime
exposes only this contract:

```sh
~/.local/bin/arcadia-go-broker-codex
# Claude Code uses: ~/.local/bin/arcadia-go-broker-claude
# opencode uses: ~/.local/bin/arcadia-go-broker-opencode
~/.local/bin/arcadia-advance-broker-codex
# Claude Code uses: ~/.local/bin/arcadia-advance-broker-claude
# opencode uses: ~/.local/bin/arcadia-advance-broker-opencode
~/.local/bin/arcadia-work-monitor-broker-codex
# Claude Code uses: ~/.local/bin/arcadia-work-monitor-broker-claude
# opencode uses: ~/.local/bin/arcadia-work-monitor-broker-opencode
~/.local/bin/arcadia-preserve-broker-codex
# Claude Code uses: ~/.local/bin/arcadia-preserve-broker-claude
# opencode uses: ~/.local/bin/arcadia-preserve-broker-opencode
~/.local/bin/arcadia-brief-broker-codex
# Claude Code uses: ~/.local/bin/arcadia-brief-broker-claude
# opencode uses: ~/.local/bin/arcadia-brief-broker-opencode
```

Run the matching `go` executable with no arguments from the completed worktree.
The worker runs `runGoCommand` in a child process, first in preview mode and
then with identical fixed inputs plus apply. The shared skill waits for the
host worker's protected response while the worker continues heartbeat and Run
admission ticks. In the prepared worktree, the skill calls its fixed
`preserve` and combined read-only `brief` launchers — `brief` runs the
`advance` reconciliation, the read-only `work-monitor` preflight, and the next
dispatch-brief resolution in one process invocation, returning the exact
rendered brief text the operator must see — then performs ordinary local
read-only inspection without an approval question. The standalone `advance`
and `work-monitor` launchers remain installed and independently callable for
manual troubleshooting or other automation; the skill's own workflow calls
only `brief`.
Apply repeats all validation, so a race or state change fails closed. Every
public argument is refused. No launcher can request
`--launch`, choose a model or effort, override the workspace, or redirect the
repository. Its success output is canonical JSON; a refusal is JSON on stderr.

`brief` is the exception: it always writes exactly one JSON document to
stdout. The launcher supervises a child copy of itself in its own process
group under a 25-second deadline (`ARCADIA_BRIEF_DEADLINE_MS` may only shorten
it). A small reaper outside both groups stops that child group if the
launcher itself is killed, including by a SIGKILL of the caller's process
group; a descendant still holding stdout after the child exits is stopped
after a 300ms drain, and the child's complete answer is kept. The
`ARCADIA_BRIEF_CHILD` and `ARCADIA_GO_BROKER_SELFTEST` environment markers are
internal: setting them grants no authority (the child runs the same read-only
brief; the self-test touches nothing). On success the child's receipt, including `data.dispatchBrief`, is copied
byte-for-byte and carries `data.correlationId`. A stalled stage (a hung Git
call, a held SQLite lock) yields `ok: false` with code
`BRIEF_DEADLINE_EXCEEDED`, after the whole group is stopped; every brief
refusal names `error.details.stage`, `correlationId`, `readOnly: true` and
`recovery`. The brief writes no claim, admission or dispatch telemetry, so a
retry is safe, and child output after the deadline is discarded. Releases
installed before this change need the reviewed broker reinstall.

Protected `preserve` requests also run in a fixed host child process. The worker
keeps its event loop and route heartbeat responsive while Seatbelt validation
and candidate Git work run, while pausing new Run and managed-Session admission
until the handoff settles. A job is bounded to 22 minutes (the maximum ten
120-second checks plus a two-minute preservation margin); the caller waits up
to 22 minutes 30 seconds for the structured result. If the host child reaches
its limit or exits without a result, the refusal names its last reported stage
and leaves the candidate intact.

For browser or Lighthouse checks when `arcadia-unattended` denies local
listeners, serve a built static site from a **plain host terminal**:

```sh
pnpm arcadia audit host-preview --root <built-site-directory> --seconds 900
```

The command refuses `CODEX_SANDBOX`, binds only `127.0.0.1`, serves regular
files from the selected build root with `GET` and `HEAD`, and stops within the
requested 60–1800 second lifetime. It does not change the named profile, enable
agent networking, or pass credentials to the server. Open its printed URL in a
host browser and run the desired local audit while it is available.

Verify the complete installed chain without changing it:

```sh
pnpm arcadia go-broker status
pnpm arcadia go-broker status --json
```

Check `data.agentGoTransport` before an agent `go` request. `state: ready` means
the worker serviced the go route within the freshness window; `state: busy`
means a go-capable worker is alive but has not run the route recently, so retry
in a few seconds rather than restarting it; `state: unavailable` means no
go-capable worker is there. `ready` is true only for `ready`, so a merely fresh
heartbeat is liveness, not go serviceability: an older preservation-only worker,
or a worker whose tick is stuck in managed production, never reads as ready.

A `busy` worker still accepts a request, which it services at its next tick
within the five-minute budget. A go timeout or refusal removes the caller's
pending untracked `.arcadia-go-request`; if an interrupted run leaves one behind,
delete that single file and retry. A tracked file with that name is always
refused.

`status` verifies that every launcher resolves to one valid protected release,
the default Codex config and every present named `*.config.toml` profile have
safe approval/sandbox settings and all three provider worktree roots, the
dedicated Codex rule grants every fixed request launcher, the installed skill matches Arcadia's
current template, Claude resolves that same skill, its exact provider
permission exists, no legacy broad permission remains, and Claude's sandbox is
enabled fail-closed with bypass mode disabled. It also runs each installed
brief launcher in an internal self-test (no workspace, claim, database or Git):
`Brief supervisor: READY` means the release entrypoint actually self-spawned
and returned a structured receipt, and a launcher that cannot is a broker
issue that makes status `NOT READY`; `install` applies the same check after
linking. During the transition, a release installed before this change
ignores the self-test marker, so that one status run performs a real
read-only brief from the release directory against the inherited or default
workspace and reports `NOT READY` until the reviewed reinstall. It exits nonzero with
structured issues unless every check passes; a missing present profile root is
reported with that profile's name. Success reports `READY`. Re-running
`install` on a READY host is a no-op.

List every open GitHub pull request across Project repositories with
plain-English readiness ratings. This is read-only and reports repository
configuration or GitHub lookup errors explicitly:

```sh
pnpm arcadia work prs --workspace "$WORKSPACE"
pnpm arcadia work prs --workspace "$WORKSPACE" --json
```

## Loop

`arcadia loop` runs the simplified production loop beside the engine.
A tick does nothing until `ARCADIA_LOOP=1` is set and `arcadia loop enable`
has been run. Every verb takes `--state <dir>` (default
`$ARCADIA_LOOP_STATE` or `<workspace>/loop`) and `--json`. For the loop's
shape, rails, personas and dry run, read [loop.md](loop.md).

| Verb | Purpose |
| --- | --- |
| `status` | Show the switches and each project's queue. |
| `register <slug> <repoPath>` | Register a project for the loop (`--title`). |
| `review-skill <slug> [skill]` | Show or set the code review every PR must pass before the coordinator merges it: `auto` (the agent's code-review skill, else `arcadia-code-review`), a skill name, or a repo-relative `.md` procedure. |
| `import <slug> <planFile>` | Import a governed plan from `docs/plans/` as a draft loop plan, or refresh one (`--module`). |
| `add <slug> <line...>` | Add a task in one line: `"[module/][plan:] Title -- criterion; criterion @persona"`. |
| `propose <slug> <title>` | Capture an idea as a proposal (`--body`, `--module`). |
| `promote <slug> <proposalId>` | Promote a proposal to a draft plan (`--outcome`). |
| `plan <slug> <planId> <status>` | Set a plan's status: `draft`, `approved`, `paused` or `done`. |
| `save-plan <slug> <plan>` | Save a plan from any chat and place it in one write: `plan` is JSON (inline, a file, or `-`) with agents' and operator steps; `--to draft\|queued\|first\|back-burner` (`--wake`, `--comes-back-as`, `--why` for the back burner). Queueing needs `--words "<the operator's own words>"`, else it is saved as a draft. A title that exists updates that draft or is refused. Replies with the link, steps by owner and times in Pacific. See [loop.md](loop.md). |
| `task <slug> <planId> <title>` | Add a task to a plan (`--accept` criteria, required; `--persona`, `--after`). |
| `cards` | List open decision cards (`--all` includes answered and informational ones; `--project`). |
| `answer <cardId> [optionId]` | Answer a decision card (`--note`). |
| `attach <cardId> <spec>` | Show pictures on a card; `spec` is a JSON file `{ "artifacts": [...] }` whose files sit beside it. |
| `reset <slug> <taskId> <to>` | Move a stuck, running or failed task back to `ready`, or mark it `skipped`. |
| `enable` | Mark the loop enabled in its config (a tick still needs `ARCADIA_LOOP=1`). |
| `disable` | Mark the loop disabled in its config. |
| `off [reason...]` | Start no new loop task; running workers finish. |
| `on` | Let the loop start tasks again. |
| `dry-run` | Show what the next ticks would do on a scratch copy of the state; starts no worker and never writes the state. |
| `run` | Run a tick every few minutes until stopped (`--every <minutes>`, `--harness`, `--provider`, `--worker`; see [Loop workers](#loop-workers-a-harness-or-a-custom-command)). |
| `discord <on\|off>` | Send each digest as one short Discord ping with one link (`--channel`, `--app-url`). |
| `notify [status]` | Show which phone notification backends (ntfy, Pushover) are on; all are off by default. |
| `notify ntfy <on\|off>` | Send pings to the ntfy app; on picks a private random topic unless you name one (`--topic`, `--new-topic`, `--server`, `--token`, `--app-url`). |
| `notify pushover <on\|off>` | Send pings to the Pushover app (`--user`, `--token`, `--app-url`). |
| `notify test` | Send one test ping through every backend that is on (`--message`). |
| `tick` | Run one pass: record finished workers, start the next ready tasks, batch cards (`--harness`, `--provider`, `--worker`; see [Loop workers](#loop-workers-a-harness-or-a-custom-command)). |
| `board [show]` | List the Focus Board's steps and their status. |
| `board import <file>` | Load a board JSON file, keeping launches and ticks for steps whose codes survive. |
| `board refresh` | Read every step's pull requests from GitHub (read-only) and mark steps whose pull requests merged as done. |
| `board done <code>` | Mark a board step done (`--undo` marks it not done). |
| `launch <code>` | Launch one Focus Board agent step now; the loop's stop, caps and spend guard still hold (`--harness`, `--provider`, `--worker`; see [Loop workers](#loop-workers-a-harness-or-a-custom-command)). |
| `serve` | Serve the operator web app on `127.0.0.1:3031` (needs `ARCADIA_OPERATOR_APP=1`; the coordinator chat also needs `ARCADIA_COORDINATOR_CHAT`, the phone-and-screen session `ARCADIA_OPERATOR_SESSION=1`; `--port`, `--allow-host`). |

### Releases that reached customers

`arcadia loop releases` keeps the host's record of which releases reached customers. See [loop.md](loop.md) "Releases that reached customers".

| Verb | Purpose |
| --- | --- |
| `releases [--since <date>]` | Which releases reached customers, by product (default: the last seven days), from the host's record alone. A bare day starts at midnight Pacific. A project that says nothing about its releases shows "not tracked", never 0. |
| `releases weeks` | This week's releases by product with a link to each, the four weeks before, and finished work not yet with customers, with who it waits on (you, Arcadia or someone outside) and since when. The same read as the Operator's Releases page (`#/releases`). |
| `releases check` | Read each tracked project's App Store listing (Apple's public lookup) and public sites once, and append new releases to the record. No sign-in, key or deploy. |
| `releases import <slug>` | Add past releases from public evidence, read only: each watched app's App Store version history, and with `--deploys <owner/name> --site <watched url> --paths <list>` (`--branch`, `--check`) the site's production deploy checks on GitHub. A deploy that changed nothing a visitor gets isn't counted; one that can't be judged is listed as unknown. Each line is marked as added later; running it again adds nothing. `--since` (default four weeks ago), `--dry-run`. See docs/loop.md. |
| `releases watch <slug>` | Show or set how a project's releases are recognized: `--app <bundleId>` (`--country`, default `us`), `--site <https address>` with `--pattern <regex>` (its first group is the version the page serves) or without one (the page itself is compared, with tokens, nonces, times and the parts it rotates between visits left out; see docs/loop.md), `--clear`. Naming a place already watched replaces it (a new country or pattern); naming a site again without `--pattern` keeps its pattern, and `--no-pattern` drops it. A switch between a pattern and the page starts a new baseline, not a release. |

### Loop workers: a harness or a custom command

`loop tick`, `loop run` and `loop launch` start workers. Two flags choose what
runs.

| Flag | What runs | Guard | Use it when |
| --- | --- | --- | --- |
| `--harness claude\|codex` | A coding agent Arcadia knows how to drive: Claude Code (`claude -p`) or Codex (`codex exec`). | Arcadia's worker guard: an allow list, a deny list no task can lift (no merges, no force pushes, no `git config`) and deploys and publishes that always come to you as a card. | Always, for real work. |
| `--worker "<shell command>"` | Any shell command. The brief arrives on its standard input; its output is read for the outcome line. | None: Arcadia passes it no allow or deny list, and it has no way to ask you before a risky step. | Testing the loop with a stand-in worker, or trying an agent Arcadia has no harness for. |

Without either flag the harness is `$ARCADIA_WORKER_HARNESS`, else Claude
Code. `loop serve` has no flag: its Launch buttons use
`$ARCADIA_WORKER_HARNESS`. If you pass both flags, `--worker` wins.

`--worker` refuses to start unless `ARCADIA_ALLOW_UNGUARDED_WORKER=1` is set,
because nothing stops that command merging, force-pushing or deploying:

```sh
ARCADIA_ALLOW_UNGUARDED_WORKER=1 arcadia loop tick --worker "cat > /dev/null; echo '{\"kind\":\"done\",\"summary\":\"stub\"}'"
```

The spend guard checks the harness's own provider (`claude` or `codex`), and
`--provider` overrides it. With `--worker` it checks `claude`, so name the
provider your command actually spends with `--provider`.

#### Setting up Codex workers

1. Install Codex 0.173.0 or later, so `codex` is on the `PATH` the loop runs
   with. Older versions are refused: before 0.173.0 a failed hook lets the
   call through instead of blocking it. Check with `codex --version`.
2. Sign Codex in as you normally would. Arcadia doesn't check this before it
   launches a worker.
3. Make sure no managed policy sets `allow_managed_hooks_only = true`
   (`/etc/codex/requirements.toml`, `$CODEX_HOME/requirements.toml`, or the
   `com.openai.codex` managed preferences on macOS). That setting would drop
   Arcadia's guard, so Arcadia refuses to start Codex workers on that host.
4. Choose Codex for one command or for the host:

   ```sh
   arcadia loop tick --harness codex
   arcadia loop run --harness codex
   export ARCADIA_WORKER_HARNESS=codex   # also used by loop serve
   ```

Arcadia changes nothing in your `~/.codex`. Each worker runs
`codex exec --json` in Codex's `workspace-write` sandbox with network on and
approvals set to `never`. Its guard is a PreToolUse hook
(`scripts/loop-guard-hook.mjs`), passed as session config and set to block the
call if the hook fails. `ARCADIA_CODEX_SANDBOX=off` turns Codex's own sandbox
off; the hook still applies.

Codex has no permission classifier, so auto mode works differently. The
guard puts each call that isn't on the allow list in the run's asks folder.
The loop approves routine ones without a card while the hook waits, and the
hook itself still refuses anything on the deny list. If a Codex worker runs a
tool call that its guard didn't see, the loop stops it. Asks, notes, resume,
the stall check and commit authors (Cody Atlas for Codex, Claudia Atlas for
Claude Code) work the same way on both harnesses. For more detail, see
[loop.md](loop.md) ("Auto mode") and
[design/harness-adapters.md](design/harness-adapters.md).

## Count A Week Of The One Conversation

Run this once, seven days after the route proof passed
(`apps/web/server/routeReplay.ts ... --json <file>` with `"passes": true`):

```sh
arcadia loop week-of-use --proof <replay.json>        # the week starts at the start of the replay's date, UTC
arcadia loop week-of-use --proof-passed 2027-01-02T18:00:00Z --json
```

From Arcadia's own records only, it counts the operator's messages filed
right, moved or asked (against the plan's 85% and 5% bars), starts in the wrong
Project, ideas that started work, handoffs with how each went, failures and
tokens. It then lists each time the operator had to resume a session, retry
a failed handoff, open a session by hand or write about a session, with the
smallest fix for each. It refuses before the week is over. It writes nothing,
raises no card, sends nothing and calls no model, and its output names
records, never the operator's words. What the records can't show is printed as
`Gap:` lines. See `src/loop/weekOfUse.ts`.
