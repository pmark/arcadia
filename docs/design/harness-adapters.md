# Harness adapters: one worker launcher for every coding agent

Status: design, 2026-12-12. Thread "Make workers harness-neutral".

## Why

Arcadia must run workers on any coding-agent harness: Claude Code and Codex
first, then OpenCode and others. Today the loop's worker launcher
(`src/loop/workers.ts`, `CliWorkerLauncher`) is Claude Code with a side door.
The default command is `claude -p`; anything else is a custom `--worker` shell
command, which loses every feature Arcadia layers on a worker:

| Feature | Claude Code today | Custom command (how Codex runs today) |
|---|---|---|
| Deploy/publish guard (`DEFAULT_WORKER_ASK`) | `permissions.ask` in `--settings` | none |
| Allow/deny lists (no merges, no force pushes) | `--allowedTools`, `--disallowedTools` | none |
| Mid-run asks (Allow cards) | `--permission-prompt-tool mcp__arcadia__ask` | none |
| Operator notes to a running worker | PostToolUse + Stop hooks | none |
| Resume a stalled or answered session | `--session-id`, `--resume` | refused |
| Stall check (last activity) | Claude transcript mtime | `out.log` only |
| Commit author | Claudia Atlas | Claudia Atlas (wrong) |
| Spend guard provider | `--provider claude` | `--provider` typed by hand, unchecked against the command |

Review, CI and auto-merge already run outside the worker and don't care which
harness wrote the code.

## The interface

One adapter per harness, in `src/loop/harness/`. The launcher keeps the
harness-neutral work (run folder, worktree, brief, pid/exit files, process
group stop, retry continuation, pictures folder, billing scrub) and asks the
adapter only what differs:

```ts
interface HarnessAdapter {
  id: "claude" | "codex" | ...;
  label: string;                 // "Claude Code", "Codex"
  spendProvider: string;         // what the spend guard checks
  identityAgent: string;         // agentIdentity platform: commit author
  capabilities: { guard; asks; notes; resume; transcript };
  preflight(env): string | null; // why this host can't run it (old version, missing binary)
  launch(ctx): { argv; sessionId; capabilities in effect };
  sessionIdOf?(runDir): string | null;      // harnesses that name their own session
  outcomeText(runDir): string;              // where the outcome line is
  transcriptOf?(sessionId, env): string | null; // stall check and session reading
  session?: { entries(text); checklist(text) };  // the session view, the same entry kinds for every harness
}
```

`guard` is required. The launcher refuses an adapter whose guard isn't in
effect for a run, and a custom `--worker` command (no guard) only runs with
`ARCADIA_ALLOW_UNGUARDED_WORKER=1`.

The rule lists (`DEFAULT_WORKER_ALLOW`, `DEFAULT_WORKER_DENY`,
`DEFAULT_WORKER_ASK`) stay one harness-neutral policy, in Claude Code's rule
syntax. Each adapter turns it into the harness's own mechanism:

- **Claude Code** passes it natively (flags and `permissions.ask`), exactly as
  today. No behavior change; the conformance tests pin today's argv.
- **Codex** gets the same policy enforced by Arcadia's own PreToolUse hook
  (`scripts/loop-guard-hook.mjs`): deny rules deny, ask rules and anything
  outside the allow list become an operator question through the same asks
  folder the Claude permit server writes (so the same cards, Allow and Allow
  always), and with asks off they are refused. The hook is configured with
  `onFailure: "block"`, so a broken hook blocks the command instead of letting
  it through.

Shared pieces the harnesses reuse: the notes hook
(`scripts/loop-notes-hook.mjs`, Codex's PostToolUse/Stop hook format matches
Claude's), the asks folder and its cards (`permit.ts`), the outcome line.

## OpenCode workers

Arcadia supports stable OpenCode **1.x from 1.19.3**. Earlier releases,
prereleases and **2.x** are refused. The adapter uses the 1.x JSON config
and local plugin API. It runs `opencode run --format json`, which rejects
unanswered native permission prompts in headless 1.x unless auto approval
is requested. Arcadia omits auto approval. The plugin waits on
Arcadia's approval card inside `tool.execute.before`, then allows the call
or throws. An unanswered card follows the same deadline and refusal policy
as Codex. OpenCode 2 moves terminal settings to `cli.json`, supports an
ordered server `permissions` array and uses a new plugin API. Its
noninteractive runner rejects unanswered prompts, including required
permission requests when auto approval is enabled. Arcadia needs a
separate conformance pass before supporting it.
[1.19.3 run source](https://github.com/anomalyco/opencode/blob/v1.19.3/packages/opencode/src/cli/cmd/run.ts) ·
[1.19.3 config docs](https://github.com/anomalyco/opencode/blob/v1.19.3/packages/web/src/content/docs/config.mdx) ·
[1.19.3 plugin docs](https://github.com/anomalyco/opencode/blob/v1.19.3/packages/web/src/content/docs/plugins.mdx) ·
[2.x migration](https://opencode.ai/v2/docs/migrate-v1/) ·
[2.x runner](https://github.com/anomalyco/opencode/blob/a131618/packages/cli/src/run/noninteractive.ts)

- The launcher generates a config and plugin inside the run folder. Native
  config starts with all tools denied and no usable model provider. The
  plugin installs the shared guard and opens the supported tools and
  OpenCode Go provider. The launcher refuses the outcome if the plugin
  never initializes. Each tool call passes through the shared worker
  policy before execution. OpenCode adds no OS sandbox.
- The adapter refuses managed configuration and well-known auth entries
  that can introduce remote plugins. Its dedicated worker session database
  keeps resumes available without loading an active Console organization's
  config. The native Go sign-in stays in OpenCode's existing auth store.
- The plugin uses the existing notes folder and tool log. A pending note
  reaches the model with the next completed tool result or its next system
  prompt.
- OpenCode assigns a `ses_…` ID. Resume passes `--session <id>` with the
  new brief on stdin in the original working directory. The plugin keeps
  a live session transcript under
  `$XDG_DATA_HOME/opencode/arcadia-worker-sessions/<id>.jsonl` (default
  `~/.local/share`). It records prompts, completed assistant text and
  tool results, including TodoWrite. The reader folds tools and applies
  the shared display cleaning. The final outcome comes from the CLI's
  assistant text events.
- OpenCode is off until saved under **Settings → Coding agents**. It uses
  the existing Go subscription spend check with the pinned standard-tier
  model. The adapter scopes OpenCode's
  config to the run and disables automatic updates. The host supplies
  the binary and its existing sign-in. Keep Claude Code or Codex enabled
  for Rowan's chat.

### First local model trial

Keep the same plugin and permission rules. Add an explicitly approved
OpenAI-compatible provider using `@ai-sdk/openai-compatible`, with its
`baseURL` set to Arcadia Intelligence's existing
`ARCADIA_LITELLM_BASE_URL` plus `/v1` (default
`http://127.0.0.1:4000/v1`). Pin
`ARCADIA_LITELLM_LOCAL_TEXT_ROUTE` (default `arcadia-default`) after
verifying that alias supports tool calls and has a local-only backend.
Supply the existing proxy credential through the host's secret mechanism.
The launch allowlist and spend check must explicitly accept that local
route before the trial. See the [LiteLLM route registry](../intelligence/LITELLM_CONFIGURATION.md)
and [OpenCode custom providers](https://opencode.ai/docs/providers/#custom-provider).

Start with read-only documentation questions in a fixture repo, then a
documentation correction and a deterministic unit test in a throwaway
worktree. Verify denial, an unanswered ask, note delivery, resume,
checklist and outcome before trying broader code changes.

## Codex specifics (checked against openai/codex main, 2026-12-12)

- `codex exec --json --output-last-message <run>/last-message.txt ... -` with
  the brief on stdin. Outcome is read from `last-message.txt`, then `out.log`.
- Hooks come from `-c hooks.<Event>=[...]` (the session-flags config layer)
  plus `--dangerously-bypass-hook-trust`, so nothing is written to the
  operator's `~/.codex`. PreToolUse sees shell commands as tool `Bash` with
  `tool_input.command`; it honors only `deny` (allow/ask fail open), so the
  hook waits for the operator itself and answers deny or nothing.
- Session id: Codex names its own thread; the adapter reads it from the
  `thread.started` event in `out.log`. Resume is
  `codex exec [options] resume <id> -`. Transcript for the stall check:
  `$CODEX_HOME/sessions/**/rollout-*-<id>.jsonl`.
- Sandbox: `-s workspace-write` with network on and `--add-dir` for the
  repository's Git folder (a worktree commits into the main `.git`).
- Preflight refuses a Codex older than 0.173.0, the first whose hooks take
  `onFailure` (older ones let a call through when the guard crashes).
- Preflight also refuses a host whose Codex requirements set
  `allow_managed_hooks_only = true`, read as TOML from
  `/etc/codex/requirements.toml`, `$CODEX_HOME/requirements.toml` and, on
  macOS, the MDM-forced `com.openai.codex` `requirements_toml_base64`
  preference. Policy delivered any other way is caught only by the check below.
- `-c features.hooks=true` turns hooks on whatever the operator's config says.
  The guard marks every call it sees (`<run>/guard-seen`); a tool call in the
  event log with no mark (hooks excluded by a managed policy, say) stops the
  worker at once, without a retry.
- Commit author: Cody Atlas (`agentIdentity`, codex/heavy).

## Rowan (the coordinator) on Codex (checked against Codex 0.178.0, 2026-12-30)

Rowan's chat has its own runtime interface (`CoordinatorRuntime`,
`apps/web/server/coordinator.ts`), separate from the worker harnesses. It has
two implementations: the Claude Agent SDK (`agentSdkRuntime.ts`) and Codex
(`codexRuntime.ts`). One suite, `coordinatorRuntimeConformance.test.ts`, runs
the same checks on both: the same tools (reads and the turn's verbs, nothing
else), verbs only on the operator's own words, reads only inside the Project,
no commands, writes or web, and the same prompt and brief.

Codex reads with shell commands Arcadia can't hold inside a folder, so Rowan
on Codex gets no Codex tools at all:

- `codex exec --json --ignore-user-config --ignore-rules --sandbox read-only
  -c approval_policy="never" -c web_search="disabled"` and
  `-c features.<name>=false` for the shell, apps, plugins, browser, computer
  use, images, sub-agents and the rest (`CODEX_FEATURES_OFF`). Codex refuses a
  `-c` key it doesn't know, so only features `codex features list` names are
  passed; a Codex without `shell_tool` is refused.
- Its tools are one MCP server, `arcadia`, served by the host on a private
  Unix socket for the turn; `codexMcpBridge.mjs` is the stdio server Codex
  starts, which only relays lines. The read tools (`coordinatorReads.ts`:
  read_file, grep, list_files) go through the same `canReadInside` check
  Claude Code's Read, Grep and Glob do. `enabled_tools` takes the server's own
  tool names (`read_file`), not `mcp__arcadia__read_file`: with the long names
  Codex offered none.
- A PreToolUse hook (`codexGuardHook.mjs`, `onFailure: "block"`) refuses
  every call but `mcp__arcadia__<tool>` for this turn's tools. Codex 0.178 runs
  tools from a code-mode `exec` script; the hook still sees each nested call by
  name (`view_image`, `list_mcp_resources`, `collaborationlist_agents` were all
  refused in a real turn). Codex still lists `apply_patch` and `view_image`;
  the hook refuses both, and the sandbox is read-only.
- A `command_execution`, `file_change`, `web_search` or other server's
  `mcp_tool_call` in the event stream stops the turn: Rowan won't run on Codex
  with less protection.
- The brief goes in as `-c developer_instructions=...`, the prompt on stdin,
  pictures as `--image=<file>`.

The chat asks the agents the operator allows (Settings, Coding agents), the
chosen one first. When it is out of usage, signed out or refused, and has
streamed no words and started no tool, the next allowed one answers with the
conversation so far and the reply ends with one line ("Answered on Codex:
Claude Code is out of usage until 8:00 PM."). Only the agent that answered
last keeps a session, so a switch always starts fresh with the recent
conversation. Usage limits set the agent aside in the loop's agent state,
which workers read too.

## Reading a session

The operator app's task session (conversation, live checklist, "last wrote"
and the Stuck sign) is read by `src/loop/session.ts` through the adapter of
the harness the attempt ran on (`meta.json`'s `harness` in its run folder;
Claude Code when unknown, as before adapters). `transcriptOf` finds the file
and `session` reads it as the shared entry kinds in
`src/loop/harness/transcript.ts`: brief, the operator's words, the worker's
words, folded tool runs, outcome, and the checklist. Every tool output goes
through the same cleaning (`shownOutput`: secrets masked, `.env` reads hidden,
long outputs trimmed).

- **Claude Code** (`claudeTranscript.ts`): `<config>/projects/*/<id>.jsonl`;
  checklist from TodoWrite or TaskCreate/TaskUpdate.
- **Codex** (`codexTranscript.ts`): the rollout's `response_item` lines.
  Context Codex adds as user turns (AGENTS.md, `<environment_context>` and the
  like) is not the brief. In code mode a step is one `exec` script, named by
  the tools it calls and its first command; a long script's later output
  arrives through `wait` calls on its cell and lands on the same step. A
  non-zero `exit_code` marks the step failed. Checklist from `update_plan`,
  called directly or as `tools.update_plan({ plan: [...] })` in a script.
  Most Codex workers keep no plan; the row then says how long it has run.

Both readers take an outcome line one closing bracket short, as the loop
does when the run ends (`sessionOutcome`, `src/loop/outcome.ts`). Fixtures
are recorded sessions cleaned with `scripts/clean-session-fixture.mjs`
(`tests/fixtures/harness-sessions/`); check a new fixture by eye for names
and keys.

Traps when changing the readers:

- Codex rollouts live in `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*-<thread>.jsonl`.
  The task conversation can also open a `.jsonl.zst` archive from the same
  folder. The host reads it on the background reading thread and applies the
  same display cleaning, 8 MiB tail and 400-entry limit as a plain rollout.
  Archives have a 64 MiB cap both on disk and after decompression, since the
  decoder must read from the start to reach the tail.
- Rollouts are large with few messages, so "last wrote" reads further back
  than the last 256 KB when the tail holds no message.
- The session readers must not import `src/loop/workers.ts`: the cycle through
  `src/loop/harness/claude.ts` fails with "Cannot access 'claudeHarness' before
  initialization". The outcome parser lives in `src/loop/outcome.ts` for that
  reason.
- No Codex or Claude worker on this host kept a plan in 2026-12, so the
  checklist row usually shows run time.

## Choosing the harness

`--harness claude|codex` on `loop tick`, `loop run` and `loop launch`, or
`ARCADIA_WORKER_HARNESS`; default `claude`. `loop serve` takes no flag: the
app's workers follow `ARCADIA_WORKER_HARNESS`. The spend-guard provider comes
from the adapter, so `--provider` is no longer needed (kept as an override).
The app's shared Settings (Coding agents, `src/loop/agents.ts`) picks the harness
for each start; `docs/loop.md` has the rules. Per-project and per-task choice
comes later, on top of the same registry.

## Adding a harness

One file implementing `HarnessAdapter`, one line in the registry, and the
shared conformance suite (`tests/loop-harness-conformance.test.ts`) run
against it: guard in effect, deny and ask rules enforced, asks wired, notes
wired, resume argv, session id, outcome parsing, preflight refusal, and
session reading (a recorded, cleaned session fixture, where its files live,
and one secrets seed in its own format).

## Steps

1. Claude Code becomes the first adapter. No behavior change (argv pinned by tests).
2. Codex adapter, guard hook, conformance suite.
3. `--harness` switch; custom commands need the unguarded opt-in.
4. OpenCode as an opt-in worker. Run the shared suite and a Mac smoke test
   before using it for daily work.
