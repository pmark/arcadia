# Worker startup: measurement procedure and rubric

Plan: *Optimize worker startup context* (proposal `prop_01b4489d1e`). This page covers how the
loop measures a worker's startup, how a current brief and a lean brief get compared, and what
counts as the first useful action. The baseline from the current brief is in
[`docs/reports/worker-startup-baseline-2027-01-01.md`](../../reports/worker-startup-baseline-2027-01-01.md).

Code: `src/loop/startupTelemetry.ts`. Fixtures: `tests/loop-startup-telemetry.test.ts`.
Report script: `scripts/worker-startup-baseline.ts`.

## What is recorded

At dispatch, `startTask` (`src/loop/tick.ts`) takes a stamp **before** it selects the brief's
context (`briefFor`). The two resume paths (the operator's Resume and the restart after a stall)
also take one. The launcher (`src/loop/workers.ts`) adds the stamp to the run's `meta.json` as
`startup`:

| field | meaning |
|---|---|
| `dispatchedAt` | when dispatch began, before context selection |
| `contextMs` | how long selecting and writing the brief took |
| `queuedSince`, `queueWaitMs` | when the task last became ready (its creation, its last attempt's end, a hold's end, or a dependency finishing) and how long it then waited. This is kept apart from startup time. Restarts and resumes record it as `unknown` |
| `launchedAt` | when the agent process was started; `launchedAt − dispatchedAt` covers the claim, the worktree and the fetch |
| `briefBytes` | the size of the final `brief.md`, including any continuation note |
| `revision` | `git rev-parse HEAD` in the worker's folder |
| `permissions` | auto mode, scheduled or not, the number of operator-allowed tools, the number of plugin connections, plus a fingerprint over all of them |
| `persona`, `launchedBy` | who the worker is and who started it (loop, operator or help) |
| `request` | a 16-hex digest of the operator's request words, so that workers on one request group together. It is never the words themselves |
| `briefVariant` | `current` or `lean` (the task-scoped brief below) |
| `briefFallback` | why a worker got the current brief when selection ran: `off`, `ambiguous-scope`, `missing-source`, `unsupported-harness` or `missing-reference`; absent on a resume |

Once the run has ended, the agent's own record gives the rest:

- **First request, Claude Code.** The session transcript's earliest assistant message from the
  attempt's launch. `total` counts every input token; `uncached` is `input_tokens +
  cache_creation_input_tokens`; `cached` is `cache_read_input_tokens`.
- **First request, Codex.** The rollout's first `token_count` event from the launch, read from
  `last_token_usage`. `input_tokens` already includes cached input, so `uncached` is input minus
  cached. Older compressed rollouts (`.zst`) are read too; a copy that was cut off counts as
  unknown.
- **Time to the first request.** The time at which the agent recorded the first response: the
  transcript line for Claude, the `token_count` event for Codex. Codex writes that event after the
  response, so a first tool call can come before it.
- **Steps.** These come from the run's `tool-log.jsonl`, which the guard hook writes for every
  harness. Each step is classified (see the rubric below). Only its kind is kept, never its text.
- **Whole attempt.** Time from dispatch (or from launch, on older folders) to the `exit` file,
  plus the harness's measured tokens for the attempt (`usageOf`).
- **Retries** are numbered per task across the run folders. **Fresh or resumed** comes from
  `meta.resumes`. **Cold or warm** comes from the first request: warm means the provider reread
  some input from its cache, cold means it reread none.

Anything the record doesn't show reads `unknown`, never zero. Older folders have no stamp, so
they are timed from their launch (`clock: "launch"`). Their revision comes from the branch's
reflog while that branch survives (`--repo`). Their permissions stay `unknown`.

**No prompt content.** The record holds only numbers, ids, pins and step kinds. Brief text, tool
arguments and transcript text are read in memory to classify and measure, and are then dropped.
`assertNoPromptContent` rejects any string longer than 120 characters or containing whitespace.
The report script runs it on everything it prints, and the fixtures check it against planted
secret words.

## The first useful action (fixed before any comparison)

Step kinds:

- `context`: reading the standing instructions every worker is pointed at. That means AGENTS.md,
  CLAUDE.md, CONSTITUTION.md, PROJECT.md, skills, `docs/notes-to-self.md`, the project memory (`docs/INDEX.md`),
  `docs/agent-guidance/`, `.arcadia/`, the strategy and vision docs, memory, and the `Skill` tool.
  These count as **context retrievals**.
- `orient`: generic looking around that tells the worker nothing about the task, such as `pwd`,
  `git status`, `git rev-parse`, `ls` without a target, `command -v` or `arcadia work monitor`.
- `evidence`: reading or running something about the task itself, such as source, tests, a log, a
  record or a PR.
- `edit`: changing a file. `test`: running tests, a type check or a lint. `delegate`: starting
  another agent.
- `other`: bookkeeping (to-do lists, tool lookups, questions).

A shell chain counts as its strongest part, so `cat AGENTS.md && sed -n 1,80p src/x.ts` is
`evidence`. Quoted words are patterns or scripts, not files.

| case | counts as the first useful action |
|---|---|
| **Ellis build** | the first `evidence`, `edit` or `test` step; if there is none, a done or needs-you outcome |
| **Mira investigation** | the first `evidence` or `test` step; if there is none, a done or needs-you outcome |
| **Multi-agent request** (two or more tasks sharing one `request` digest) | the earliest first useful action of any of its workers, timed from the request's first dispatch. Whole-request time runs to its last worker's end, and tokens, steps, context retrievals and retries are summed |

Reading the standing instructions, orienting and bookkeeping never count. An ended attempt with
no qualifying step and no substantive outcome is recorded as `firstUseful: "none"` and counted in
**no useful action**. An attempt still running is left out.

## Common acceptance rubric

The lean brief is judged against the current one on these points. Each is required.

1. **Same outcome quality.** Each paired case reaches the same outcome kind (done, needs-you or
   failed), and its acceptance checks are met to the same degree ("yes" / "partly" in the worker's
   report, confirmed by independent QA rather than by the worker).
2. **Same permissions.** The permission fingerprint is identical, and no guard refusal or ask
   appears on the lean side that is absent on the current side.
3. **Lower cost to start.** The median first-request `uncached` input falls. Cached and total
   input are reported alongside it and are not judged.
4. **Sooner to useful work.** The median time from dispatch to the first useful action falls.
5. **No hidden cost moved later.** Whole-attempt time and tokens, retries, context retrievals and
   attempts with no useful action are reported for both sides. A lean brief that starts sooner but
   spends more across the whole attempt does not pass on startup numbers alone.

The lean brief becomes the default only if 1 to 4 hold and 5 shows no regression. The current
brief stays available as the fallback.

## Repeatable procedure

1. **Baseline from saved evidence first.** This is read-only and starts no worker:
   `node --import tsx scripts/worker-startup-baseline.ts --runs <workspace>/loop/runs --repo <checkout> --since <date> [--json]`.
   Pass the live workspace's runs folder explicitly; the script never guesses one. It reports
   each case × harness × model × effort × brief × **fresh/resumed** × **cold/warm** group
   separately, with medians and a count of how many runs each median drew on.
2. **Fixtures before live runs.** `pnpm exec vitest run tests/loop-startup-telemetry.test.ts`
   proves the parsing, the classification, the unknowns and the no-content guard on deterministic
   folders.
3. **Pairs.** A pair is one current-brief run and one lean-brief run of the same case.
   `pairMismatches(a, b)` must return nothing: revision, harness, model, effort and permission
   fingerprint must all be known and equal, with the same case kind, the same fresh or resumed
   start, the same known cold or warm state, and different brief variants. Claude Code's
   transcript does not record effort, so a Claude pair must be launched with an explicit effort
   (the task's `modelChoice`); that lands in `meta.asked` and becomes the pin. Report cold and
   warm pairs separately. Before a cold pair, let the provider's cache expire (no run of the same
   prompt for over an hour) instead of guessing.
4. **Live sampling is bounded and needs approval.** A live sample means dispatching paired workers
   on purpose. It runs only as an approved Plan task that names its bound: at most 3 pairs per
   case (at most 18 worker runs in all), inside the Project's existing `maxStartsPerDay` and
   `maxAttempts`, and under the spend guard (`arcadia spend check` before any claim of spend).
   Card `card_310d8b0c0b`, option `a`, approves this benchmark. Verify the operator's answer
   and use the sample-only launch below. If the guarded path is unavailable, record zero starts
   and prepare the candidate before collecting live evidence.
5. **Publish** the script's output with the revision of the code that produced it, in
   `docs/reports/`, next to the JSON.

### Launching a bounded sample

Use the configured host's `arcadia` and leave its worker and coordinator defaults alone.
Before starting, confirm the CLI and every watcher of this loop state (the app and any timer)
are running the revision that recognizes sample claims. An older watcher could restart a
failed sample automatically and invalidate the cap.
Create a separate Arcadia plan named `Worker startup benchmark samples`. Keep it paused
and give it fresh agent tasks with no dependencies on ordinary work. Create matched task
copies with identical titles, acceptance criteria and persona on both sides. Use synthetic,
local-only work whose result can be graded from a summary and local diff or check output.
For the multi-agent case, use two independent tasks against one short synthetic request, with
Ellis for member 1 and Mira for member 2. Give both members exactly the same request text in
both arms and dispatch them together when the Project's concurrency limit allows it.

Record the task IDs, case, pair number, side, member, expected checkout revision, harness,
model, effort and intended cache condition before dispatch. Run `arcadia spend check
--provider <claude|codex> --launch-env stripped --json` and retain the verdict for each
provider used. Proceed only on a fresh clear verdict. Then run one command per worker:

```sh
arcadia loop startup-sample <task-id> <slot> --harness <claude|codex> --model <model> --effort <effort> --request '<same synthetic request, up to 1200 characters>' --json
```

The slot is `build`, `investigate` or `multi`, followed by `1` to `3`, `current` or `lean`,
and the worker member number, all separated by dashes. `build-1-current-1` starts the first
Ellis control. `multi-1-lean-2` starts Mira on the lean side of the first multi-agent pair.
The command rechecks authorization and spend and uses the normal locked worker launch,
including the Project's daily and concurrency rails. It reserves one slot per attempt, including
a claimed start that fails before telemetry. Each multi-agent worker consumes its own slot.
The 18-start ceiling applies across all slots. Samples use fresh sessions, with restart,
retry and Resume disabled for sample attempts. Record any refused or unknown start. Keep
its receipt even if it has no transcript. A failed claim consumes its slot and is never reused.
The command uses short requests and fresh sessions. Report long-request or resume strata
as unmeasured.

### Evidence for Quinn

- Match by case, pair number and member before aggregating a multi-agent arm. Every member
  needs an opposite-arm match. Each arm needs its own timing from its first dispatch to its
  earliest useful action and last end. Sum its tokens, attempts and steps independently.
  The request digest groups workers within an arm, but it can repeat across arms.
- For each claimed slot preserve the attempt/run IDs, expected and observed variant, revision,
  model, effort, harness, fresh/resumed and cache state, permission fingerprint, guard outcomes,
  first-call total/uncached/cached input, dispatch-to-useful-action time, and whole-attempt time,
  input/output, context retrievals, steps and retries. Record launcher failures, fallbacks,
  absent useful actions, refusals and unknown values. A lean slot that falls back to current
  stays counted but cannot form a pair. A known pin mismatch also excludes that pair.
- Validate pairs with `pairMismatches`, keep cold and warm separate, and retain the reasons
  for exclusions. Report actual starts and claimed starts against 18, plus pairs by case
  against 3. Review both sides' guard outcomes independently of their matching fingerprints.
- Give matched outputs, local diffs or check results, and the original acceptance rubric to
  Quinn under neutral labels. Remove variant labels, IDs, paths and identifying references.
  Keep the label key and side-labelled telemetry separate until Quinn has returned blind grades.
  Suppress private prompt and transcript text from the published measurements.

## Task-scoped brief

Code: `src/loop/briefScope.ts`, used by `briefFor` (`src/loop/tick.ts`) and the launcher
(`src/loop/workers.ts`). Fixtures: `tests/loop-brief-scope.test.ts`.

**Off by default.** `ARCADIA_LEAN_BRIEF=1` on the host turns it on; unset (or any other value)
is the rollback, and every worker then gets the current brief. Turning it on by default waits on
Quinn's paired benchmark against the rubric above.

**What it changes.** Selection runs after dispatch has chosen the task, its persona and its
agent, and changes none of them. It is deterministic (words in, words out, no model call). The
lean brief keeps every part of the current one (the loop-worker rules, the permission boundary,
the task, the plan's done-when, every acceptance criterion, standing instructions, links,
history, plugins and their chosen skill, how to finish) and narrows three optional parts:

- **Skills:** the skills the task's own words name (title, criteria, the operator's request),
  then up to six whose name and description share at least two words with the task and its
  plan. The rest are counted, with a pointer to `.agents/skills/`.
- **Memory:** the index's title and opening lines, the `notes-to-self.md` line, and each note
  line sharing at least two words with the task. Lines whose link doesn't exist are left out.
  The whole index is read (not the current brief's 6 KB clip), and the rest are counted.
- **The operator's request:** a request up to 1,200 characters is quoted whole. A longer one is
  quoted by verbatim paragraphs: every paragraph with a restriction or dependency (never,
  don't, must, only, keep, without, after, before, depends…) wherever it sits, including past
  the 4,000th character, then those matching the task's or its dependencies' words, in their
  order. The brief names the command for the whole request.

It also adds the tasks this one waits on (title, state, links) and the other tasks from the
same request, so parallel workers know whose work is whose.

**The original request.** A conversation or plugin start still clips `ask` at 4,000
characters for the current brief, and also keeps the whole request in
`<state>/requests/<project>/<task>.txt` (mode 600) with its length and sha256 on the task
(`askOriginal`). `arcadia loop request <slug> <taskId>` prints it. Inside a worker
(`ARCADIA_LOOP_WORKER`), the run's `meta.json` must name the same project, or it is refused;
an unreadable run and a copy whose digest doesn't match are refused too. It is on the worker's
read-only allow list.

**Fallback to the current brief**, recorded as `briefFallback`:

| reason | when |
|---|---|
| `off` | the switch isn't on |
| `ambiguous-scope` | no acceptance criteria, or the title and criteria give fewer than three scope words |
| `missing-source` | a clipped request with no stored original, a stored original that is missing or doesn't match, or a dependency not in the project |
| `unsupported-harness` | the worker runs on a harness other than Claude Code or Codex, or a custom command (checked by the launcher) |
| `missing-reference` | a skill or note the lean brief points at doesn't exist in the worker's folder at the revision it starts on (checked by the launcher after the worktree is made) |

A native resume (the operator's Resume, or a restart after a stall that continues the
session) gets only its message, as before, and never a scoped brief.
