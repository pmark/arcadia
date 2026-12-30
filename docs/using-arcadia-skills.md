# Using Arcadia Skills

These examples show how to use the local Codex skills for real Arcadia work.
Installed skills are personal agent configuration under `~/.codex/skills/`;
Arcadia keeps the `arcadia-go` source template in the repository and installs a
rendered, machine-specific copy.

Repository-owned, agent-neutral skills live in `.agents/skills/`. The entrypoint
and supporting files stay together so agents can load them directly without
changing global configuration.

## Skills

- [`arcadia-design`](../.agents/skills/arcadia-design/SKILL.md): give design help
  in any field, keep a sustained design brief, or compile plans and ideas from any
  source into a large module design that traces to the mission and survives
  independent critics. It leaves only as Agent Ask previews and grants no authority.
- [`arcadia-relay`](../.agents/skills/arcadia-relay/SKILL.md): run any coding agent in
  Relay mode, a labelled simulation of the Relay experience until Relay v1.0 exists. It
  separates what Arcadia did from what the agent improvised and grants no authority.
- [`arcadia-signal`](../.agents/skills/arcadia-signal/SKILL.md): run the operator's
  Signal session, which supervises the Rowan coordinator, owns monitoring and wake-ups,
  verifies merges and production state, and opens each operator message with a loud
  banner for every open urgent item. Say "Signal" or "be Signal". It grants no authority.
- [`arcadia-github-issues`](../.agents/skills/arcadia-github-issues/SKILL.md):
  classify the complete issue backlog, reconcile Issues with governed Actions in
  both directions, and propose evidence-backed closures or coherent repair
  batches. The first pass classifies all Issues; deep verification focuses on
  the vital few and leaves the remainder explicitly unknown. GitHub changes and
  governed corrections remain separately authorized. Use the
  [OpenCode/DeepSeek handoff prompt](../.agents/skills/arcadia-github-issues/references/opencode-prompt.md)
  from a fresh session in the repository root. Codex and OpenCode discover the
  `.agents/skills/` source; Claude Code uses the checked-in `.claude/skills/`
  symlink. Follow the [installation instructions](../.agents/skills/arcadia-github-issues/references/installation.md)
  for exact invocation and personal installation across other projects.
- [`next-action-grader`](../.agents/skills/next-action-grader/SKILL.md):
  the criteria a separate, local-preferred grader applies to a clarified next
  action and its done-condition. `arcadia clarify` runs it after the
  deterministic lint; a pass records `clarified`, a fail opens one question, and
  an unreachable grader leaves the Action as it was. It is not invoked by hand.
  Claude Code uses the `.claude/skills/next-action-grader` symlink to the same
  source.
- [`arcadia-tldr`](../.agents/skills/arcadia-tldr/SKILL.md): Clara's TLDR
  skin. When the operator's whole message is "TLDR", the coordinator answers
  with only what needs them, what finished and what is stuck, written to be read
  aloud. The operator app's coordinator applies it on its own
  (`apps/web/server/tldr.ts`); any agent can load it by hand. Read-only.
- [`arcadia-recap`](../.agents/skills/arcadia-recap/SKILL.md): Clara's recap,
  the long sibling of the TLDR. A detailed, plain-language account of what just
  happened, set against the past week or the time since the operator was last
  active, written to be read or listened to. Read-only.
- [`arcadia-idea-to-mvp`](../.agents/skills/arcadia-idea-to-mvp/SKILL.md): takes
  a raw product idea through a bar set in advance, validation against existing
  solutions, a preliminary SWOT with a rough market size, a one-page go, change
  or drop verdict and a cheap test with real people, then a small design and a
  reviewed MVP in the Lab. It stops at a pull request and grants no authority.
- [`arcadia-product-name`](../.agents/skills/arcadia-product-name/SKILL.md): finds
  a name once an idea is a go, checking finalists in stores, on the web, for
  domains and in the trademark register. It buys and registers nothing. Both
  belong to the [New product plugin](plugins.md).
- [`arcadia-narrate`](../.agents/skills/arcadia-narrate/SKILL.md): turns any
  text into an audio file in Arcadia's own local voice
  (`arcadia intelligence narrate`, LiteLLM, oMLX) and hands the file to the
  operator to play on their phone. Plays nothing on the Mac; changes no
  governed record.
- [`arcadia-guardrail`](../.agents/skills/arcadia-guardrail/SKILL.md):
  a narrow quality supplement for focused implementation, economical
  delegation, and evidence-based validation. It references the governing
  procedures and grants no authority. Codex and OpenCode discover the
  `.agents/skills/` source; Claude Code uses the `.claude/skills/arcadia-guardrail`
  symlink to the same source.
- `arcadia-dogfood-workflow`: use only when explicitly managing the repo-local `.arcadia-workspace/` compatibility workflow.
- `arcadia-workspace-operator`: use when inspecting or operating any Arcadia workspace.
- `arcadia-development-loop`: use when explicitly asked to change Arcadia code while keeping the work tracked through an Arcadia workspace.
- `arcadia-go`: reconcile a completed agent worktree and prepare the next one;
  Codex and Claude Code share this personal skill through
  `~/.claude/skills/arcadia-go -> ~/.codex/skills/arcadia-go`.
- `arcadia-agent-ask`: draft, edit, and preview isolated
  `.arcadia/asks/agent-ask-<request_id>.yaml` inputs without an approval
  pause, and keep a Project's shared draft Design and draft Plan in step with
  the conversation (`arcadia loop draft show|submit`, see
  [loop.md](loop.md#coding-agents-in-the-pilot)). Its source is
  `src/agentSetup/arcadia-agent-ask.SKILL.md`; `go-broker install` renders it
  to `~/.codex/skills/arcadia-agent-ask` (Codex) and links
  `~/.claude/skills/arcadia-agent-ask` to it (Claude Code and OpenCode).

Codex should still prefer deterministic Arcadia CLI commands over inference.

## Protected unattended worktree handoff

After reviewing an Arcadia commit, install its broker and agent configuration
once as the operator:

```sh
pnpm arcadia go-broker install
pnpm arcadia go-broker status
```

The installer performs those edits atomically and preserves unrelated settings;
do not copy its output back into configuration by hand. It owns
`~/.codex/rules/arcadia.rules` and the installed `arcadia-go` skill, removes
recognized older broad Arcadia-go allowances, creates recovery backups for
other files it changes, keeps both sandboxes enabled, and keeps bypass mode
disabled. `status` must report `READY` before unattended handoff is considered
installed.

The `go` launcher is host-only because it mutates shared Git metadata. The
`arcadia-go` skill invokes only fixed, no-argument prepared-worktree brokers:

```sh
~/.local/bin/arcadia-brief-broker-codex
# Claude Code uses: ~/.local/bin/arcadia-brief-broker-claude
```

The host runs the matching `go` executable with no arguments from the completed
worktree; no `--apply` or `--agent` flag belongs in the agent skill. In the
prepared worktree it uses the fixed `brief` launcher — one process invocation
that runs the advance reconciliation, the read-only work-monitor preflight,
and the next dispatch-brief resolution together — then proceeds with ordinary
local read-only discovery without asking for approval. The standalone
`advance` and `work-monitor` launchers remain installed for manual use outside
this flow. The launchers reject every public argument. Re-run the installer
only after reviewing a new Arcadia commit.

## Daily Arcadia Workspace Startup

Use this when starting an Arcadia work session.

Prompt:

```text
Use the arcadia-workspace-operator skill. Initialize or refresh `.arcadia-workspace` with the Arcadia profile, then tell me the current milestone, next action, responsibility, required artifacts, open queues, and any Requires Review Decisions.
```

Expected commands:

```sh
pnpm arcadia init .arcadia-workspace --profile arcadia
pnpm arcadia status --workspace .arcadia-workspace --json
pnpm arcadia project list --workspace .arcadia-workspace --json
pnpm arcadia queue --workspace .arcadia-workspace --json
```

Good output should answer:

- Current milestone
- Next action
- Responsibility
- Required artifacts
- Requires Review count and items
- Whether `.arcadia-workspace/` is still Git-ignored

## Create A New Arcadia Development Action

Use this when you have an idea but do not want Codex to implement it immediately.

Prompt:

```text
Use the arcadia-workspace-operator skill. In `.arcadia-workspace`, create an ask for: Add a command that lists stale projects with no open next action. Do not implement yet. Report the Action, plan, artifacts, and whether it requires review.
```

Expected command:

```sh
pnpm arcadia ask --workspace .arcadia-workspace "Add a command that lists stale projects with no open next action." --json
```

Good output should include:

- Ask id
- Action id
- Plan id
- Queue
- Responsibility
- Prompt packet or artifact paths
- Requires Review status

## Implement An Arcadia Feature

Use this when Codex should both track and implement the work.

Prompt:

```text
Use the arcadia-development-loop skill. Track this through `.arcadia-workspace` and then implement it: Add `arcadia project stale --workspace <path>` to list active projects that have no open next action. Keep the change small and add tests.
```

Expected commands:

```sh
pnpm arcadia init .arcadia-workspace --profile arcadia
pnpm arcadia ask --workspace .arcadia-workspace "Add arcadia project stale --workspace <path> to list active projects that have no open next action." --json
git status --short
pnpm test
pnpm build
pnpm arcadia project list --workspace .arcadia-workspace --json
pnpm arcadia queue --workspace .arcadia-workspace --json
```

Good final report should include:

- Commands added or changed
- Files modified
- Tests performed and results
- Current milestone
- Next action
- Responsibility
- Required artifacts

## Get Workspace Status

Use this for any Arcadia workspace, not just `.arcadia-workspace`.

Prompt:

```text
Use the arcadia-workspace-operator skill. Inspect `/path/to/workspace` and summarize project outcomes, current milestones, next actions, queued Actions, artifacts, mission logs, and Requires Review Decisions. Do not modify anything.
```

Expected commands:

```sh
pnpm arcadia status --workspace /path/to/workspace --json
pnpm arcadia project list --workspace /path/to/workspace --json
pnpm arcadia queue --workspace /path/to/workspace --json
pnpm arcadia run list --workspace /path/to/workspace --json
```

For Arcadia itself, point the same workflow at `.arcadia-workspace` or any other workspace initialized with `--profile arcadia`:

```text
Use the arcadia-workspace-operator skill. Inspect `.arcadia-workspace` and summarize project outcomes, current milestones, next actions, queued Actions, artifacts, mission logs, and Requires Review Decisions. Do not modify anything.
```

## Update A Project Outcome

Use this when the outcome changes but the project mission remains stable.

Prompt:

```text
Use the arcadia-workspace-operator skill. In `.arcadia-workspace`, update the Arcadia project outcome to: Manage Arcadia development through the same workspace model used for every other project. Then show the project detail.
```

Expected commands:

```sh
pnpm arcadia project list --workspace .arcadia-workspace --json
pnpm arcadia project update <project-id> --workspace .arcadia-workspace --outcome "Manage Arcadia development through the same workspace model used for every other project." --json
pnpm arcadia project show <project-id> --workspace .arcadia-workspace --json
```

Good output should confirm:

- Mission
- Outcome
- Status
- Current milestone
- Next action
- Required artifacts

## Review Requires Review Decisions

Use this when you want decisions, approvals, or blocked human review surfaced cleanly.

Prompt:

```text
Use the arcadia-workspace-operator skill. Show only Arcadia Decisions in `.arcadia-workspace` that require review. For each Decision, include the project, milestone, reason, next action, artifact path if any, and the exact command I can run next.
```

Expected commands:

```sh
pnpm arcadia queue --workspace .arcadia-workspace --json
pnpm arcadia run list --workspace .arcadia-workspace --json
```

User-facing output should say `Requires Review`, not `requires_review`.

## Generate A Status Report Artifact

Use this when you want a Markdown status artifact written into the workspace.

Prompt:

```text
Use the arcadia-workspace-operator skill. Generate a deterministic status report for `.arcadia-workspace`, then summarize where it was written and the most important next action.
```

Expected command:

```sh
pnpm arcadia report status --workspace .arcadia-workspace --json
```

Expected artifact:

```text
.arcadia-workspace/reports/status.md
```

## Prepare A Weekly Review

Use this when reviewing recent work and deciding what to do next.

Prompt:

```text
Use the arcadia-workspace-operator skill. Create a weekly review for `.arcadia-workspace` for this week. Summarize completed Actions, mission logs, blocked Actions, Requires Review Decisions, and the top three next actions.
```

Expected command:

```sh
pnpm arcadia review weekly --workspace .arcadia-workspace --json
```

Good output should separate:

- Completed Actions
- Mission logs
- Blocked Actions
- Requires Review
- Suggested next actions

## Turn A Vague Idea Into A Better Ask

Use this when the idea needs sharpening before implementation.

Prompt:

```text
Use the arcadia-workspace-operator skill. I have a vague idea: Arcadia should be better at telling me what to do next. Convert that into one concrete ask in `.arcadia-workspace`, issue it, and report the resulting Action and expected artifact. Do not implement.
```

Expected behavior:

1. Rewrite the vague idea into a concrete request.
2. Run `pnpm arcadia ask --workspace .arcadia-workspace "<concrete request>" --json`.
3. Report the ask id, Action id, plan id, next action, and required artifact.

## Continue Existing Arcadia Work

Use this when returning after context loss or a break.

Prompt:

```text
Use the arcadia-development-loop skill. Continue the highest-value Arcadia work already represented in `.arcadia-workspace`. Inspect status and queues first, pick the next action, tell me what you selected and why, then implement only that scoped task.
```

Expected commands:

```sh
pnpm arcadia init .arcadia-workspace --profile arcadia
pnpm arcadia status --workspace .arcadia-workspace --json
pnpm arcadia project list --workspace .arcadia-workspace --json
pnpm arcadia queue --workspace .arcadia-workspace --json
git status --short
```

Codex should explain the selected task before editing files.

## Audit The Repo-Local Compatibility Workspace

Use this only to verify the repo-local compatibility shortcuts.

Prompt:

```text
Use the arcadia-dogfood-workflow skill. Audit whether the `.arcadia-workspace/` compatibility workflow is set up correctly. Verify `.arcadia-workspace/` is ignored, the Arcadia project is Active, the mission and outcome are present, there is an active milestone, there is an open next action, and the compatibility ask shortcut works without Discord, iCloud, servers, or external services.
```

Expected commands:

```sh
git check-ignore -v .arcadia-workspace/
pnpm arcadia dogfood init --json
pnpm arcadia project list --workspace .arcadia-workspace --json
pnpm arcadia dogfood ask "Create a small audit Action to verify dogfood ask routing." --json
```

Good output should classify every requirement as:

- Proven
- Missing
- Incomplete
- Not checked

## Fast Phrases

Use these as shorthand prompts:

```text
Use arcadia-workspace-operator. Start my Arcadia day in .arcadia-workspace.
```

```text
Use arcadia-workspace-operator. Create an ask in .arcadia-workspace for: <request>. Do not implement.
```

```text
Use arcadia-development-loop. Track and implement: <request>.
```

```text
Use arcadia-workspace-operator. Show status for <workspace>. Do not modify anything.
```

```text
Use arcadia-workspace-operator. Update the outcome for <project> in <workspace> to: <outcome>.
```

```text
Use arcadia-workspace-operator. Show Requires Review Decisions in <workspace> only.
```

## What To Expect From Codex

A good Codex response should be command-grounded. It should not guess workspace state when the CLI can inspect it.

For Arcadia work, expect every substantial response to identify:

- Current milestone
- Next action
- Responsibility
- Required artifacts

For implementation work, expect:

- Workspace ask created or referenced
- Files changed
- Tests run
- Remaining Requires Review Decisions or blockers
