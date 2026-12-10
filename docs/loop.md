# The simplified production loop

A thin loop beside the frozen engine (`src/production/tick.ts`). It shares none of that engine's state and is **off by default**.

## Shape

```
Project → Module → Proposal (explore; optionally promote) → Plan (draft → approved) → Task (acceptance criteria, persona)
```

Each tick, for every registered project:

1. Poll running workers and record their results on the task.
2. If the rails allow, start the next ready task from an approved plan (plan priority, then task order, dependencies done) with a fresh worker and a short persona brief.
3. Batch any new cards into one short digest, at most one per `digestEveryMinutes` (config, default 60).

**Done means merged.** When a worker reports done with GitHub pull request links, the task is done but its PRs are pending. Its dependents and its plan wait until every PR has merged; the tick checks with `gh`. A PR closed without merging raises a Try again / Skip card.

**Personas are routed.** A task that names no persona gets one from its title, or failing that its criteria: investigate → Mira, critique → Nadia, review → Sage, verify → Quinn, design → Iris, write docs → Clara, health → Vida, break down → Rowan, anything else → Ellis.

**Governed plans come in by import.** `arcadia loop import <slug> docs/plans/<plan>.md` brings a governed plan's agent Actions in as a draft loop plan, with their criteria, roles and dependencies. Actions the operator owns, and Actions that depend on them, are left out and listed. Re-importing refreshes tasks that haven't started. Approval stays the operator's act.

Cards are raised only for **needs you**, **done** and **failed**. An answer is stored by its question key, so a worker that asks the same question later gets the stored answer in its brief instead of a new card.

## Rails

| Rail | Where | Default |
| --- | --- | --- |
| Flag | `ARCADIA_LOOP=1` **and** `arcadia loop enable` | off |
| Kill switch | `arcadia loop off` (an `OFF` file in the state folder). Running workers finish; nothing new starts. | clear |
| Per-project cap | `maxConcurrent`, `maxStartsPerDay` (the day ends at midnight in `timeZone`), `maxAttempts`, `paused` | 1, 6, 2, false, America/Los_Angeles |
| Spend guard | `evaluateLaunchSpend`, the same check every launcher uses. Risk, unknown or an unrecognised provider refuses. `--provider` must name what `--worker` really runs. | on, no bypass |
| Run deadline | A worker still running after `maxRunMinutes`, or whose shell died without an exit code, is failed (retryable). `arcadia loop reset` frees a task by hand. | 120 min |
| One tick at a time | `tick.lock` in the state folder; a lock older than 30 minutes is treated as abandoned. | on |

Not built here, on purpose: host-load gating, heartbeats, generation handoffs.

## Personas

Rowan coordinates; the loop plays Rowan's dispatch role and hands each task to its persona: Ellis (engineer), Mira (investigator), Nadia (critic), Iris (designer), Sage (reviewer), Quinn (verifier), Clara (writer), Vida (health). A persona is a brief template in `src/loop/personas.ts`, not an authority. Read-only personas are told not to push; no persona may merge, deploy or message anyone.

## Project memory

Each project's `docs/INDEX.md` (configurable) indexes its notes. The brief includes it; `LoopApi.ensureMemoryIndex` creates it if missing.

## Using it

```sh
arcadia loop register ppn ~/Dev/ppn --title "Private Practice Now"
arcadia loop add ppn "billing/Invoices: Add PDF export -- PDF opens; totals match @ellis"
arcadia loop import ppn docs/plans/billing-v1.md --module billing
arcadia loop propose ppn "Patient portal" --module scheduling --body "Let patients book online"
arcadia loop promote ppn <proposalId>
arcadia loop plan ppn <planId> approved
arcadia loop status
arcadia loop cards
arcadia loop answer <cardId> <optionId> --note "…"
ARCADIA_LOOP=1 arcadia loop tick          # e.g. from a timer; does nothing until enabled
arcadia loop off "going to bed"
ARCADIA_OPERATOR_APP=1 arcadia loop serve # the operator web app on 127.0.0.1:3031; add ARCADIA_COORDINATOR_CHAT=agent-sdk for the live coordinator
```

State lives in plain JSON under `<workspace>/loop/` (or `--state`, or `$ARCADIA_LOOP_STATE`): `projects/<slug>.json`, `cards.json`, `config.json`, `OFF`, and `runs/<worker>/` (brief, log, exit code, git worktree).

## For the web app

Import `LoopApi` from `src/loop/index.ts`. Every method returns plain JSON-safe types from `src/loop/types.ts`.

## Dry run

```sh
arcadia loop dry-run --state <dir> [--ticks 8] [--every 30] [--outcome done|failed|needs-you] [--briefs] [--json]
```

Reports the real switches and the spend guard's verdict, then runs real ticks on a scratch copy of the state with a simulated worker that reports the chosen outcome at the next tick. It prints each pick, its persona and (with `--briefs`) the brief, every skip reason, every notification headline and every card. It starts no worker and never writes the state folder (a symlinked state folder is copied, not shared); the scratch copy is deleted afterwards. A task that is really running is kept running in the simulation, past its deadline too, so the preview can be pessimistic about a worker that has really finished. Only cards the simulation raised are listed. Pending pull requests copied from the state are checked read-only on GitHub, as a real tick does; simulated completions open no pull request, so their dependents start at the next simulated tick. The spend reading runs the same read-only sign-in probes as every launcher.
