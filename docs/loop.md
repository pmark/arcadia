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

**Governed plans come in by import.** `arcadia loop import <slug> docs/plans/<plan>.md` brings a governed plan's Actions in as a draft loop plan, with their criteria, roles and dependencies. Actions the operator owns (`responsibility: operator`) come in as operator steps: their `instructions` list if the Action has one, else one line from `next_action` checked against its criteria. Re-importing refreshes tasks that haven't started. Approval stays the operator's act.

**A plan can hold the operator's own steps.** A task with `owner: "operator"` (`arcadia loop task <slug> <planId> <title> --operator --accept … --do …`, or `--instructions '<json>'`) carries instructions, each with an optional command or https link, rough minutes, how to tell it worked (`check`) and how to undo it (`undo`). No worker ever starts for one (`src/loop/tick.ts` refuses it on every launch path). When its turn comes (its plan approved, its dependencies and every earlier step done or set aside) the loop puts a "you" step for it on the Focus Board under "Your steps in plans" (`src/loop/operatorSteps.ts`). Only the operator marks it done: Mark done on that step, or `arcadia loop step-done <slug> <taskId>`. Every step after an operator step still to do waits for it, dependency or not. Letting the board step go sets the plan step aside, and the plan moves on without it.

**A whole plan can go on the back burner.** A draft, queued (approved) or paused plan is parked with one of the Focus Board's four ways back (`src/loop/planBurner.ts`; `LoopApi.parkPlan`, `arcadia loop park <slug> <planId> <wake> [--why …]`): `date:` a day (`2026-12-20`, the start of that day), a day and time of day (`2026-12-20T09:30`), both read in the Project's time zone, or a full ISO time with its offset; `after:<planId>` (another plan of the Project is done); `room` (nothing running or waiting on the operator and no other started plan with steps left); `someday`. It keeps its status and priority; while parked it is out of the queue, its steps never start (the tick, Start and hand launches all refuse) and its operator steps leave Focus. Ways back that would return at once or never (a time already passed, a plan waiting on itself or on another parked plan, room in a project already quiet) are refused, as is a plan with a step running or waiting on an answer. Each tick (and the app's worker watch) brings back what is due, in the state it was parked in (`src/loop/returns.ts`), then sends one ping per return through the digest's backends, with a link to the plan's sheet (or, for a Focus Board step, to the step). The ping is claimed (`cameBack.pingedAt`) under the tick lock before it is sent, so no two ticks send the same return; a ping that reached no backend (the project's pings off, or every send failed) is released after the send and tried again on a later tick. Parking again starts a new return. A return nobody could be told about within a day is never pinged late. `arcadia loop unpark` brings one back by hand, without a ping.

**Any chat can save a plan and place it in one command.** `arcadia loop save-plan <slug> <plan> --to draft|queued|first|back-burner [--wake <way back>] [--comes-back-as draft|queued] [--why …] [--words "<the operator's own words>"]` (`src/loop/savePlan.ts`; `LoopApi.savePlan`) takes the plan as JSON (inline, a file, or `-` for stdin): `{title, outcome, acceptance, steps: [{title, acceptance, persona?, size?}, {title, owner: "operator", instructions: [...]}], inOrder?, module?}`. Agents' steps and the operator's own steps sit in one plan, in order; an operator step without criteria gets "Done: <its title>". Saving and placing is one store write: any refusal (a missing outcome, a step with no criteria, an operator step with no instructions, a back burner with no way back or one that would return at once) saves nothing, and the message starts "Nothing was saved." and names what is missing. Queueing (`queued`, `first`, or a back-burner plan that comes back `queued`) is the operator's act: it needs `--words`, the operator's own words quoted with the request, which are kept on the plan (`operatorWords`). Without them the plan is saved as a draft and the reply says why. A title that exists (any case) updates that plan when it is a draft whose steps never ran (its steps are replaced, a parked draft is placed anew); otherwise it is refused, never twinned. The reply reads back the plan's link in the operator app, its steps grouped by owner, the save time and any way-back time, exactly, in Pacific. Rowan's `draft_plan` is this same operation (the host's `savePlan`, server-side only, `apps/web/server/coordinatorActions.ts`): an `operator | title | instruction; instruction` step line is the operator's own step, `place` is draft (the default, which still raises "Start it?"), queued, first or back-burner with `wake`, and queueing needs the operator's quote, checked against their latest message, else it is saved as a draft. Codex, Claude Code and OpenCode learn the command from the managed `arcadia-agent-ask` skill ("Saving a plan to Operator"); it is one shell command, with no agent-specific tool.

**The operator declares visions; nothing is seeded.** `LoopApi.visions` (`src/loop/visions.ts`, `arcadia loop vision`) keeps one portfolio vision and one per Project, each an append-only file of revisions under `<state>/visions/` with author, source and base revision. Only the operator's surface writes; a Project's vision needs the operator's capture consent for that Project (the draft consent). The portfolio shows a Project vision only while its current revision is marked shareable, and may cite only those. Stale, replayed-with-other-content and unshareable writes are refused and change nothing. A vision approves, starts and reprioritizes nothing.

**Drafts come back as a question.** A Project that runs dry while drafted plans wait asks once to start them (the momentum keeper, `src/loop/momentum.ts`; `ARCADIA_MOMENTUM=0` turns it off). A plan the coordinator drafts at the operator's request (`draft_plan`, or Zen's "Start something") gets its own "Start it?" card at once (`LoopApi.askToStartPlan`, key `momentum:asked:<planId>`). Asking changes nothing; answering Start approves the plan, and the rails decide when its step runs. The card closes quietly once the plan is started or dropped another way, and the dry-Project card leaves out drafts that have their own. `ARCADIA_MOMENTUM=0` turns this card off too.

**A draft is revised in place.** On a draft plan's sheet, Revise edits its "Done when" checks and its steps' titles, criteria and order, and withdraws steps, then saves the whole revision at once (`LoopApi.revisePlan`, route `POST /projects/:slug/plans/:id/revise`). The plan and its step ids stay; a withdrawn step is marked `withdrawn` and skipped, so it never runs and holds nothing up. A plan whose steps ran one after another is re-chained in the new order; otherwise each step keeps what it waits on, and an order that puts it first is refused. Only drafts: a started plan is paused or closed instead, and a plan imported from a governed document is changed in that document. A step whose worker is on it can't be changed or withdrawn. Revise adds no steps.

Cards are raised only for **needs you**, **done**, **failed** and **fix-it**. An answer is stored by its question key, so a worker that asks the same question later gets the stored answer in its brief instead of a new card.

**Fix-it cards** ([design](design/fix-it-cards/README.md), `src/loop/fixIt.ts`). Each tick runs four setup checks: `claude auth status`, `gh auth status`, ntfy's last send (recorded by the push guard in `<state>/ntfy-health.json`; a topic-less ntfy fails at once) and, only when `appUrl` is a `.ts.net` address, `tailscale status --json` and `serve status --json`. A failing check raises one `fix-it` card keyed `fixit:<check>` (filed under the first project: setup is the whole host's) with what broke, the chips it blocks and one action: a copyable step for the sign-ins and `tailscale serve`, the Settings `push` row for ntfy, the Tailscale admin console when HTTPS is off. While it is open a failing check only updates it; a passing one closes it (`answer.by: "arcadia"`, `optionId: "fixed"`). The operator can't answer it away, and a check that can't tell (a tool not installed) changes nothing. It counts as needing the operator and pings at once, like a question.

## Rails

| Rail | Where | Default |
| --- | --- | --- |
| Flag | `ARCADIA_LOOP=1` **and** `arcadia loop enable` (a Focus Board press needs neither; see below) | off |
| Kill switch | `arcadia loop off` (an `OFF` file in the state folder). Running workers finish; nothing new starts. | clear |
| Per-project cap | `maxConcurrent`, `maxStartsPerDay` (the day ends at midnight in `timeZone`), `maxAttempts`, `paused` | 1, 6, 2, false, America/Los_Angeles |
| Spend guard | `evaluateLaunchSpend`, the same check every launcher uses. Risk, unknown or an unrecognised provider refuses. An unknown caused only by a probe that failed once (`probe_failed`, `unreadable`) is checked once more before it refuses (`spendCheckWith` in `src/loop/rails.ts`). The provider is the worker harness's own (`--provider` overrides it). | on, no bypass |
| Stall check | A worker with no output for `stallMinutes` (nothing written to its Claude Code transcript, its subagents' transcripts or its log) and no busy build is stopped. A long build writes nothing until it ends, so the check also samples the CPU of the worker's process tree (`src/loop/busy.ts`, kept in the run's `cpu.json`): a tree that used a tenth of a core since the last sample counts as active now. The app's Stuck heading reads the same activity. The first stall restarts the task once, at once, whoever launched it: the same session continues in the same worktree when it can, else a fresh worker starts from the stalled attempt's branch. A second stall, or a restart the rails refuse, raises a Try again / Skip card. | 15 min |
| Run backstop | A worker still running after `maxRunMinutes` of wall time (never in the first `stallMinutes` after a sleep), output or not, or whose shell died without an exit code, is stopped and failed (retryable). `arcadia loop reset` frees a task by hand. A project saved with the old 120-minute default reads as the new default. | 360 min |
| One tick at a time | `tick.lock` in the state folder. A lock whose process is gone is broken at once; a live holder keeps it for up to 60 minutes, so a tick caught by the host's sleep isn't joined by a second. | on |
| One writer at a time | Every read-change-write of a project file or `cards.json` holds that file's own `.lock`, so the timer's tick and the operator app never lose each other's writes. | on |

Not built here, on purpose: host-load gating, heartbeats, generation handoffs.

### A project's Settings

The operator app's Settings view (`#/p/<slug>/settings`, one link per row: `name`, `instructions`, `repository`, `review`, `push`, `caps`, `look`; ids in `apps/web/src/design/settingsRows.ts`, design in [design/settings](design/settings/README.md)) changes a project only through `LoopApi`: `renameProject` for Name; `updateSettings` for the caps above, `reviewSkill`, `instructions` and `push`; `moveProject` for the folder and memory index; and `setTheme` for Look.

- **`instructions`** (at most 2,000 characters): standing instructions every worker in the project gets in its brief, quoted under "Standing instructions for this project".
- **`push`**: `"follow"` (unset; every channel the portfolio has on), `"quiet"` (no pings; cards still wait in the app) or a list of `ntfy`, `pushover`, `discord`. The digest gives each channel only the cards whose project allows it.
- **`moveProject`** points the project at another folder (New project's checks: a real folder inside the projects root, and no other project's) or memory index. It moves no files, and refuses a folder change while one of the project's workers runs.
- **`setTheme`** (Look) writes the project folder's `docs/design/theme.json`, the theme's one home (DESIGN.md §4): a `#rrggbb` accent and one emoji mark (or none: the name's first letter), with New project's checks and no write through a link. The file's tint is kept, capped at 0.08; the name is the project's. Every room view reads that file, so the room's frame and mark change on the next read. Undo writes the old look back. The file is not committed: it changes in the folder like any other edit there.

### The portfolio's Settings

`#/settings` (rows `autopilot`, `push`, `digest`, `app-link`; links `#/settings/<row>[/<field>]`) holds what every project shares. Autopilot keeps its own switch (`setLoopOn`); the rest go through `LoopApi.updatePortfolioSettings` into the loop's `config.json`, with the same checks as `arcadia loop discord` and `loop notify`: `digestEveryMinutes` (0 to 1,440), `appUrl`, ntfy's `enabled`/`server`/`topic` (a private random topic when it turns on with none), Pushover's `enabled` (refused until its keys are in the environment or the secrets file) and Discord's `enabled`/`channel`. Keys never pass through it: `portfolioSettings()` reports each only as set or not. A loop refusal that names a rail ("daily cap reached", "workers running", "project is paused", the OFF switch) shows a link to the Settings row that changes it (`settingsFixFor`).

### Safe to repeat

The Mac can sleep, and the app or the timer can stop at any moment. Every step is written so the next poll picks up where things stood:

- **Sleep isn't a stall.** `watch.json` in the state folder records each watch of the workers. A gap of more than 20 minutes between watches means the host slept (which suspends the workers too) or nothing was watching, so the quiet clock restarts at that watch. Watching needs a poll at least every 20 minutes: the operator app polls every 30 seconds, the timer every 10 minutes. A sleep shorter than 20 minutes is counted as quiet time, so at worst it costs one restart.
- **A start is adopted, never doubled.** A task is claimed (ready to running) before its worker starts. If the host stops between starting a worker and saving its handle, the next poll finds the worker by its attempt id in `runs/*/meta.json` and adopts it. A run folder that never got as far as its process is failed after a minute.
- **One worker per task.** A task is never started while an earlier worker on it still runs; an attempt closes only once its worker has stopped. A worker shell that died while the agent it ran lives on has its process group stopped before anything retries.
- **A retry builds on what's there.** A fresh worker for a task starts from the previous attempt's branch (for a resumed attempt, the branch of the attempt it continued) when that branch has commits the checkout lacks, and its brief says so: push to the pull request the earlier attempt opened instead of opening another.
- **Merges settle once.** A pull request that has merged clears from its task the next time it's read, however many polls see it; a merge that finds the pull request already merged counts as done.

## Timer and Discord digest

Both are off by default.

- **Timer.** `arcadia loop run --every 10` runs a tick every 10 minutes (1 to 1440) until it is stopped with Ctrl-C or SIGTERM. All the rails live in the tick, so the timer does nothing while the loop is off, and it is safe to leave running. Each tick re-reads `config.json`, so `loop enable`, `loop off` and `loop discord` take effect without a restart. A failed tick is logged and the timer keeps going. Two timers never tick at once, because of the tick lock. When the checkout it runs from moves to newer loop code, it starts itself again on that code between ticks, so a merged fix needs no restart by hand (a timer started before this existed needs one last restart). To run it at login on the Mac, use a LaunchAgent with `ProgramArguments` set to `arcadia loop run --every 10`, `EnvironmentVariables` holding `ARCADIA_LOOP=1`, and `KeepAlive` true. This PR installs nothing.
- **Discord digest.** `arcadia loop discord on --channel <alias> --app-url http://<host>:<port>` turns it on, and `arcadia loop discord off` turns it off.
  - Each digest becomes one short ping, such as "Arcadia: 1 needs you, 2 done in ppn.". It carries one link: to the task when there is one, to the project, or to the portfolio.
  - Decisions are made in the app, never in Discord.
  - The ping goes through the operator-ping outbox the Discord bot already drains, so the bot's dedup window and hourly cap apply. A digest with anything that needs you is sent as `attention`; any other digest is `fyi`. Two identical headlines within the bot's 10-minute dedup window collapse into one ping.
  - The ping always goes to the resolved Arcadia workspace's outbox, even when `--state` points at a throwaway loop state, so keep Discord off for experiments.
  - A ping that cannot be queued (hourly cap, bad channel) is logged; the tick and its digest still stand, and the cards are in the app.
  - Turning it on in production makes the loop message the operator unattended, which the Constitution treats as messaging: record a messaging Decision first.

## Phone push (ntfy, Pushover)

Discord is one way to hear from the loop, not a requirement. The same one-line digest (and the PR flow's pings) can go to a phone, with no server to run. All off by default; any mix can be on.

- **ntfy** (free, open source, no account): `arcadia loop notify ntfy on [--app-url <url>]` picks a private random topic (`--topic` names one, `--new-topic` replaces it, `--server` for a self-hosted server; a protected topic's token goes in `ARCADIA_NTFY_TOKEN`, see Keys below). The operator subscribes to the topic in the ntfy app. The topic is the only secret: anyone who knows it can read the pings.
- **Pushover**: put `ARCADIA_PUSHOVER_USER` and `ARCADIA_PUSHOVER_TOKEN` in the secrets file (below), then `arcadia loop notify pushover on`.
- **Keys live in the environment, never in `config.json`.** Push keys (`ARCADIA_PUSHOVER_USER`, `ARCADIA_PUSHOVER_TOKEN`, `ARCADIA_NTFY_TOKEN`) are read at each send from the process environment, else from `~/.config/arcadia/secrets.env` (`ARCADIA_SECRETS_FILE` overrides), one `NAME=value` per line. The file must be owner-only (`chmod 600`); one others can read is refused. One file serves both the app and the tick timer, which start from different places. Turning a backend on with keys in its environment, or with keys an older `config.json` still holds, moves them into that file and blanks them in `config.json`.
- `arcadia loop notify` shows what is on (never a token); `arcadia loop notify test` sends one test ping through everything that is on.
- Each push is one line with a tap-to-open link (to the app when `appUrl` is set); "needs you" is sent above normal (ntfy priority 4 with a bell tag; Pushover normal priority, with everything else sent quiet at -1). The same line to the same backend within 10 minutes is sent once, and each backend sends at most 20 an hour (`<state>/push-log.json`). Settings (on/off, topic, server) live in `config.json` under `push`, written owner-only; keys do not.
- **Where digests come from.** A tick (`arcadia loop run`) sends them. The operator app sends them too for the workers it watches when started with `ARCADIA_APP_NOTIFY=1` (and launching on), so a phone hears about hand-launched work while the loop is off.
- **PR flow pings** (`ARCADIA_PR_FLOW_PINGS=1`) go to every push backend that is on. They also go to Discord as before, unless `ARCADIA_PR_FLOW_DISCORD=0` (the pilot installer sets it, since a tester has no Discord bot); with no push backend on, Discord gets them regardless.

- A push backend that is on but misconfigured is left out and logged; the others, and Discord, still send.
- **Privacy.** ntfy.sh and Pushover are third-party relays: they see each line (project names and headlines) and the link, never code or conversations. Self-host ntfy (`--server`) to keep even that in.
- **Authority.** As with the Discord digest, switching any of these on for unattended production runs is messaging and needs a messaging Decision first; on a pilot tester's own host, the tester turning it on for themselves is that choice.

The pilot installer (`install.sh`, guide in `docs/pilot/GETTING_STARTED.md`) sets up ntfy by default. Pilot installs follow the `beta` branch, promoted from `main` by hand with `scripts/pilot/promote-beta.sh`.

## Talk to Rowan from a chat app (Telegram, voice memos)

Borrowed from Hermes Agent's messaging gateway. Code: `apps/web/server/messaging.ts`. Off by default.

The operator writes, or sends a voice memo, to a private Telegram bot, and the current Project's Rowan answers there. Each message is an ordinary turn of that Project's conversation: it shows in the Operator app too, and every verb keeps its gates. The host long-polls Telegram, so no port is opened.

Set up on the Arcadia host:

1. In Telegram, talk to @BotFather, send `/newbot`, and copy the token. Put it in `~/.config/arcadia/secrets.env` (owner-only) as `ARCADIA_TELEGRAM_TOKEN=...`, never in Arcadia's JSON or on a command line.
2. Start the app with `ARCADIA_TELEGRAM=1` and Rowan's live conversation on (`ARCADIA_COORDINATOR_CHAT`). Send the bot any message: the app's log names your chat id. Set `ARCADIA_TELEGRAM_CHAT=<that id>` and restart. Only that private chat is ever answered; any other chat, and every group chat (where anyone could speak as you), is dropped and only logged.
3. Optional: `ARCADIA_TELEGRAM_PROJECT=<slug>` picks the Project a fresh chat starts on.
4. Voice memos: set `ARCADIA_TRANSCRIBE_CMD`, run without a shell. `{wav}` becomes a 16 kHz mono WAV made with `ffmpeg`; `{audio}` is the file as sent. With whisper.cpp (`brew install whisper-cpp ffmpeg`, then download a model): `ARCADIA_TRANSCRIBE_CMD="whisper-cli -m /path/to/ggml-base.en.bin -nt -np -f {wav}"`. Audio stays on the Mac. The bot says back what it heard and waits: say or type yes to send it to Rowan; anything else drops it. A mishearing ("start" for "don't start") is never acted on unseen.

In the chat: plain words or a memo go to Rowan; `/projects` lists Projects, `/use <slug>` switches, `/where` names the current one. Messages in the chat are handled one at a time, in order. If Rowan is already answering that Project elsewhere (in the Operator app), the message is refused with a note, not queued.

## Focus Board (hand launches)

The Focus Board is the operator's launchpad across every project: a short, ordered list of steps per project, kept in `<state>/board.json` (`arcadia loop board import <file>` loads one; `src/loop/board.ts` has the format). A step is an **agent** step (a worker can do it), an **agent-mac** step (a worker on the Mac, with the Mac's own tools) or a **you** step (numbered instructions the operator ticks off).

Pressing **Launch** on an agent step (in the operator app, or `arcadia loop launch <code>`) turns it into a task in the project's **Focus Board** plan and starts that one task now:

- It needs no `ARCADIA_LOOP` flag or `loop enable`: the press is the operator's own act. Every other rail holds: the OFF switch, the project's pause, `maxConcurrent`, the daily cap and the spend guard. A refusal comes back with its reason and changes nothing.
- The Focus Board plan stays **paused**, so the loop's own ticks never start its tasks. Only a press does.
- The attempt is marked `launchedBy: "operator"`, so its **first** failure raises a card at once (loop-started tasks still retry code failures quietly up to `maxAttempts`).
- A step can carry `allowTools` (Claude Code `--allowedTools` rules, e.g. `Bash(xcodebuild:*)`) that its worker gets on top of the default list.

In the app, Launch buttons work only when the host process sets `ARCADIA_BOARD_LAUNCH=1`; that process also polls running workers every 30 seconds so results land on the board while the loop is off. Polling starts no new work; its one start is the single restart of a worker that went quiet (see the stall check), under the same rails.

### Keeping the board's status fresh

A step can name the pull requests it is about: `"prs": ["#1009"]` (resolved against the project's `"repo": "owner/name"`), `"owner/repo#12"` or a full URL. A step whose title ends `(#1009)` counts too, when its project names a repo. A launched step also tracks the pull requests its worker opened.

`arcadia loop board refresh` reads each of them from GitHub through `gh` (read-only: state, draft, merge time, mergeability and the head commit's checks) and writes them onto the board with the time it read them (`refreshedAt`). When every pull request of a step has merged (or closed, with at least one merged) and its worker isn't busy, the step is marked done (`doneBy: "merged"`, `doneAt` the merge time). If the operator then marks it not done, refreshes leave it open. Re-importing the board keeps what refreshes found. The words of each project's "where it stands" are not refreshed: they carry the board's own `asOf`.

In the app, `ARCADIA_BOARD_REFRESH=1` refreshes at start, every 15 minutes (`ARCADIA_BOARD_REFRESH_MINUTES`, at least 2) and when the operator presses Refresh beside the board's "Status as of" time. A refresh never starts, launches or changes work, and needs no loop flag.

### Every board project has a coordinator

A board project the loop doesn't know yet (one a board import brought in) is set up on its own: Arcadia looks for a checkout of the project's `repo` inside the projects root (home, or `ARCADIA_PROJECTS_ROOT`; at most 5 levels, never inside `node_modules`, hidden folders or another repository, and never a worktree) and registers the Project on it when exactly one is found. This happens after every `board import`, when the app reads the board (at most every ten minutes), and when a step of that project is launched. Nothing inside the checkout is written.

When there is no copy, or more than one, the step sheet and "Ask about this" show **Set up**, which searches again and offers each copy found as a one-press choice, plus "Pick another folder" (New project). `POST /api/v1/board/projects/:slug/set-up {"folder"?}` is the same call (`src/loop/setUpBoard.ts`). A search that runs out of its folder budget (20,000) never registers on its own, and a picked folder must be a repository's own folder (not a worktree) whose origin is the board's repo.

## PR flow (keep every pull request moving)

Done means merged, so nothing ready may sit unmerged. The operator app's host process (not the tick, which stays off) sweeps every open pull request of the registered Projects' repositories every 10 minutes when `ARCADIA_PR_FLOW=1`. `src/loop/prFlow.ts` sorts each into one stage with one owner and one move:

| Stage | When | Owner, move |
| --- | --- | --- |
| needs-fix | failing checks, conflicts, behind, a blocking review, or GitHub blocks it | Ellis: fix, on the pull request's own branch (a task in the project's paused "PR flow" plan) |
| needs-review | no passing independent review of the current head | Sage: the sweep starts one, once per head, two at a time |
| reviewing / checking | a review or the checks are running | wait |
| draft | still a draft | its author |
| ready | reviewed at this head, green, merges cleanly | **the operator: merge** |
| stale | untouched for 7 days | **the operator: archive** (close, branch kept) |

`<state>/pr-flow.json` records when each pull request entered its stage (a new head restarts "ready"), so waits stay true across restarts. When the operator is the blocker, the app shows a floating merge button and, with `ARCADIA_PR_FLOW_PINGS=1`, Discord pings escalate at 15 minutes, 1 hour, 4 hours and 12 hours of the oldest wait, then every 12 hours, each one line with a link to the app's merge sheet. Merges pass the same gates as the coordinator's merge verb: a passing independent review of exactly the head, green checks, GitHub's clean mergeability, branch protection. With `ARCADIA_PR_FLOW_AUTO_MERGE=1` (operator, 2026-12-11: "Arcadia decides when I need to merge", the rest merge as soon as review and CI are green) the sweep merges a ready pull request itself, up to three a sweep, unless `operatorMergeReason` finds its merge consequential: the label `arcadia:operator-merge`; changes to `.github/`, CONSTITUTION/AGENTS/CLAUDE.md, `docs/decisions` or `docs/strategy`, migrations or SQL, sign-in/payments/secrets paths, deploy config, or app signing; more than 1,500 changed lines; or files it couldn't read. Those, and only those, wait for the operator's Merge, with the reason shown. `arcadia:auto-merge` lets Arcadia merge despite the path rules (never past the size limit or unreadable files). A head whose automatic merge is refused three times goes to the operator. A branch that is only behind its base (same repository, not a draft) is brought up to date by the sweep through GitHub's update-branch, once per head, and its new head gets a fresh review; a real conflict (`dirty`) is never shown as ready and goes to Ellis. Each sweep also keeps every registered checkout's default branch at the latest merged code (`src/loop/syncMain.ts`; on with the PR flow, `ARCADIA_PR_FLOW_PULL=0` turns it off): fetch, then fast-forward only, and only with a clean working tree when it is checked out (another branch checked out: the default branch's ref alone moves, compare-and-swap). Local commits not on origin, uncommitted changes, or the branch checked out in another worktree leave it alone; the sheet lists why and the Project's conversation hears it once. With `ARCADIA_APP_SELF_RESTART=1`, `loop serve` supervises the app as a child: when a pull changes the app's own code it waits until no review or sweep runs, installs and builds, and exits 75; the supervisor starts it again with the same command (`apps/web/server/selfRestart.ts`). A restart also waits for a coordinator reply in progress, and the operator can start one with the header's Update button (`/api/v1/app/update`), which pulls first and takes the same path. An app installed by `install.sh` follows its release channel instead (`apps/web/server/channelUpdate.ts`): it looks every hour, and once a newer version is promoted and nothing is running it exits 75 so `scripts/pilot/arcadia-app.sh` can update, roll back a version that doesn't build, and start it again; `ARCADIA_AUTO_UPDATE=0` turns that off. After an automatic merge the sweep reads GitHub again a minute later, so pull requests the merge left behind or conflicting don't show as ready for long. With `ARCADIA_REVIEW_COMMENTS=1` the review gate keeps one comment per pull request current with its review (waiting, reviewing, passed/blocking with findings) and links the status to it; the sweep marks heads waiting for a free reviewer as pending. A pull request is ready only once CI on its head has finished green: every check run (paged), every commit status other than Arcadia's own review, and each workflow's newest run for the head (a queued run counts as running, one that failed to start counts as failing; a run waiting on a deployment approval doesn't count); checks it can't read keep it waiting. `ARCADIA_PR_FLOW_AUTO_FIX=1` lets the sweep start one fix worker per sweep by itself. On failing CI, Ellis reads the failed jobs' logs (`gh run list/view`, the only extra commands that task is allowed, with `gh run rerun`), fixes the cause and runs those tests before pushing; a cancelled or infrastructure failure gets a re-run of the failed jobs instead. Ellis never skips or weakens a test. apps/web/README.md has the steps.

## Workers

The default worker is `claude -p` with `--permission-mode acceptEdits`, an allow list that covers the brief's job (read and edit files in its worktree; `git`; `gh pr create/view/list/checks`; `pnpm`, `npm`, `npx`, `node`; a few read-only shell tools) and a deny list that no task can lift (`gh pr merge`, the common force-push spellings, `git config`, `git reset --hard`). The deny list matches command text, so it is a guard rail, not a guarantee: an unusual spelling such as `git push -uvf` isn't caught. Keep branch protection on every repo's default branch; a parsed-command hook is a planned follow-up. Anything else becomes a question for the operator instead of a quiet refusal (below). The lists live in `src/loop/harness/policy.ts`.

Workers run on a coding-agent harness: Claude Code (the default) or Codex. The operator chooses in the app's shared Settings, **Coding agents** (see below); until that is saved, `ARCADIA_WORKER_HARNESS` decides. `--harness claude|codex` on `loop tick`, `loop run` and `loop launch` overrides both. Each harness is one adapter in `src/loop/harness/` that enforces the same policy in its own way: Claude Code through its native allow/deny flags and `permissions.ask`, Codex through Arcadia's PreToolUse hook (`scripts/loop-guard-hook.mjs`, set to block if the hook fails) inside Codex's `workspace-write` sandbox with network on (`ARCADIA_CODEX_SANDBOX=off` drops the sandbox, the hook still holds). Asks, notes, resume, the stall check and the commit author (Claudia Atlas, Cody Atlas) work the same on both, and the spend guard checks the harness's own provider. A run whose guard isn't in effect, or a Codex older than 0.173.0, is refused, and a Codex worker seen running a tool call its guard didn't see is stopped. A custom `--worker` command gets no flags and no guard, so it runs only with `ARCADIA_ALLOW_UNGUARDED_WORKER=1`. Adding a harness: docs/design/harness-adapters.md.

### How a worker ends: planned against actual

Borrowed from PAUL (github.com/ChristopherKahler/paul): its UNIFY close-out, its finer task endings, and sorting a failure before fixing it. Code: `src/loop/closeout.ts`.

- **Check fresh, then report.** The brief asks the worker to re-read what it changed and re-run each check before saying done, and to end with a `report`: each acceptance criterion with `met` (yes, partly, no) and its evidence, plus `concerns`, `deviations`, `decisions` and `deferred` lists. Every part is optional; a malformed report is dropped, never the outcome.
- **Done, with concerns.** A done worker with concerns, or a criterion it didn't fully meet, gets a card titled "…, with concerns" listing them, a "done, with concerns" task row, and Rowan names the one that matters in the conversation.
- **Sort the failure.** A failed worker may give `cause`: `code` (retried quietly as before), `spec` (the step's Done when must change first), `intent` (the step asks for the wrong thing) or `blocked` (access, a tool or a service). Anything but `code` goes to the operator at once with a card that says which, instead of burning attempts on a plan that is wrong. Missing information is still a `needs-you` question, never a guess.
- **Blocked tasks.** The card recommends **Escalate the blocker**. This saves an exploring proposal in the plan’s module with the task ID, blocker, links, earlier answers and your note. The task stays failed and dependent steps wait. After the fix, use `arcadia loop reset <slug> <taskId> ready`. On an open card, **The blocker is fixed** makes the task ready and **Skip it** sets it aside. An old **Try again** answer cannot restart a blocked task.
- **Close-out.** When a plan's last step settles, the loop writes `plan.closeout` once, with no model call: the plan's and each step's Done when as the workers checked them (a line no worker checked reads "Not checked", never met), concerns, decisions, and one exploring proposal per deferred idea in the plan's module. The plan sheet shows it as "How it went" while the plan is done, and Rowan reports it once, on its own, when the plan closes (often when the last PR merges). A plan that closes again gets a fresh close-out; an idea already saved isn't saved twice.

### Project skills: workers keep their own

Borrowed from Hermes Agent (github.com/NousResearch/hermes-agent), whose agent writes and improves its own skills after hard tasks. Code: `src/loop/skills.ts`.

- A project's skills are its procedural memory ("how to do this kind of task here"), beside `docs/` (what is true). They live in the project repo at `.agents/skills/<name>/SKILL.md` (Codex reads it) with a link at `.claude/skills/<name>` (Claude Code reads it).
- Every brief lists the project's skills by name and description, so a worker reads the one that covers its task first.
- A worker that may change the repo keeps a skill when the task taught it something the next worker needs: a hard-won technique or fix, an operator's correction, or a skill that proved wrong. It patches the skill it used before creating one, names new skills for a class of work, never writes up failed attempts, and keeps secrets out. It lists them in its report's `skills`.
- Unlike Hermes, nothing is written outside a reviewed change: the skill rides in the worker's pull request and merges with the code or not at all. The done card, Rowan's report and the plan's close-out ("Skills learned") say which skills changed.

### Telling a running worker something

The operator can say something to a worker while it works: in the task session ("Tell Ellis"), or by asking Rowan in the Project's conversation (`tell_worker`, on the operator's own words). A running worker takes it as a note; a stopped one picks its session back up with it, as before (Resume).

A worker in print mode has no input channel, so each default worker gets two Claude Code hooks in its run folder's `settings.json` (passed with `--settings`), both running `scripts/loop-notes-hook.mjs`:

- **PostToolUse:** after each tool call, any waiting note is added to the worker's context.
- **Stop:** a note that arrives as the worker is about to finish keeps it going, with the note as the reason.

Notes are files in `<run folder>/notes/`; the hook renames each to `.delivered` as it hands it over, so a note reaches the worker once. A note that arrives after the worker's last Stop hook never reaches it: when the attempt ends, the poll renames it to `.missed` and the attempt's summary says the worker finished before it read the note, so the operator can write again to resume. A note starts nothing, so no rail is involved, and the worker's allow and deny lists still apply. `ARCADIA_WORKER_NOTES=0` turns this off.

### Workers ask before they act

Print mode can't show a permission prompt, so each default worker also gets `--permission-prompt-tool mcp__arcadia__ask` and a one-tool MCP server (`scripts/loop-permit-server.mjs`, no dependencies) configured in its run folder's `mcp.json`. When the worker wants something outside its allow list, Claude Code asks that server instead of refusing:

1. The server writes the question to `<run folder>/asks/<id>.json` and waits.
2. The next poll (the operator app polls every 30 seconds, the timer every 10 minutes) raises a needs-you card: "Ellis wants to run curl", with the exact command, and **Allow once**, **Allow for this run** (that exact command again, any page on that web host, or web search) and **Don't allow**.
3. The operator's answer goes back on the next poll, and the worker carries on, or is told no and finishes without it.

Merged is not deployed. A worker whose change only takes effect once deployed ends its summary with "Merging doesn't deploy this; to ship it: <command and environment>". When a task finishes with that line, its card leads with it ("Ready to merge (then deploy)") and the Focus Board gets an agent step `DEPLOY-<task>` under "Deploys waiting", for Ellis, naming the command (`src/loop/deployStep.ts`). Nothing launches by itself: the operator launches the step once the pull request merges, and the deploy command still waits for Allow on its card.

For Arcadia's own shared host, the loop acts as orchestrator (`src/loop/hostDeploy.ts`). Launch checks every source pull request against origin/main. One **Allow once** card binds the batch to its revision, checkout, workspace and exact commands. The loop checks managed production is inactive before updating clean main and before each host operation. It runs fixed commands only. The supervised operator app (`ARCADIA_APP_SELF_RESTART=1`) confirms its running revision after an update. An interrupted install or service restart needs a new approval. Other projects keep their worker deployment path.

Deploys and publishes always ask, even when a task's own `allowTools` or a broad rule such as `Bash(npx:*)` would allow them: the run's `settings.json` lists them under `permissions.ask` (`DEFAULT_WORKER_ASK` in `src/loop/workers.ts`: `wrangler deploy`, `vercel --prod`, `npm publish`, `cargo publish`, `docker push`, `fastlane`, `gh release create` and similar), and Claude Code checks ask rules before allow rules. If the settings file can't be written, those commands are denied outright instead.

Deny rules are checked by Claude Code before it asks, so no card can allow a merge, a force push, `git config` or `git reset --hard`. A question nobody answers within `ARCADIA_PERMIT_WAIT_MINUTES` (default 240) is a no. The server says nothing while the operator decides, and Claude Code aborts a silent stdio MCP call after 30 minutes, so the run's `mcp.json` gives the server a `timeout` of that wait plus ten minutes (`permitCallTimeoutMs`): the card waits its full time, and the server's own no comes first. A waiting question keeps its file fresh, so the stall check doesn't stop a worker that is waiting on the operator; the 360-minute run backstop still applies. When a worker ends with a question still open, its card is closed by Arcadia (`answer.by: "arcadia"`), which allows nothing. `ARCADIA_WORKER_ASKS=0` turns asking off, and workers are refused quietly as before.

### Renaming a project

A project's name is what people see in the app and on the Focus Board. Ask the
project's coordinator ("rename this project to MIDI Opener"; verb
`rename_project`) or call `POST /projects/:slug/rename {title}`. Both change the
title on the loop record and on its board entry. The slug, folder, history and
settings stay the same. A later board import keeps the new name.

## Coding agents (splitting the work)

Shared Settings → Coding agents (`config.json` `agents`, `src/loop/agents.ts`) turns agents on and says how tasks are split: one goes first and the rest take over when it can't, or they take turns. It applies from the next start, with no restart.

- **Every start picks an agent.** One that is out of usage, can't run on this host (a Codex too old for the worker guard, say) or is refused by the spend guard is passed over. Codex's account limits are read live first, at most every 10 minutes, which also renews the credits reading its spend check needs; Claude Code's come from its last status line.
- **Running out mid-task moves the task.** A run that ends on "You've hit your limit" sets that agent aside until the reset it names (an hour when it names none; `<state>/agents.json`), and a fresh worker on the next agent carries on at once from the same branch. Work the first agent hadn't committed stays in its own worktree. It never counts as a failed attempt. With no agent left, a loop task waits for the reset; one the operator launched raises its card.
- **Sessions stay put.** Resume, and the restart after a stall, continue on the agent that ran the session. If that agent can't run after a stall, the task raises its card.
- Saving the setting tries every agent afresh. `--harness`, `--provider` or `--worker` on a command turns the picker off for that command.

This covers workers only: the coordinator chat, plan drafting and the pull request reviewer still run on Claude.

## Auto mode (fewer cards)

Auto mode is on for every project unless turned off. It keeps cards for the steps that matter and lets routine work go ahead:

- **Claude Code's own auto mode.** A default worker runs with `--permission-mode auto` instead of `acceptEdits`, when its `claude --version` is 2.1.228 or later (an older one keeps `acceptEdits`). Claude Code's classifier then approves routine steps the allow list doesn't name (a `for` loop over files, `python3` reading a file, `which`) and blocks risky ones, telling the worker why. Deny rules still refuse, and `permissions.ask` rules (deploys and publishes) still come to the operator as cards. After repeated blocks Claude Code goes back to asking, which reaches the operator through the permit server as before. If auto mode is unavailable to the account or model, Claude Code starts in its default mode and the allow list still applies.
- **Arcadia's routine reading.** An ask the plain-language table (`src/loop/plain.ts`) reads as `routine` gets an "allow" answer with no card (`answer.by: "auto"`). That includes checks of the current folder and time, where a program is (`which`, `command -v`), two Arcadia lookups every session runs (`arcadia work monitor --no-pull-requests`, which lists working copies across Projects, and `arcadia learn search "<words>" --scope project:<its own slug>`), ordinary ripgrep searches and file lists, line reads with sed, and a single sed substitution of literal text in existing regular files within the worker's own copy. Search options that bypass ignore rules or follow links, edits to protected files, and shell scripts with further effects still need a card. Claude workers start each shell call in their worktree. To work in a subfolder, use `cd` in the same call.
- **Requests worth doing another way.** With auto mode on, a request that names no danger but isn't routine doesn't go straight to the operator: a shell command the table can't explain (a loop, `$VARIABLES`, an unknown program), one that only reads in a form the templates don't cover (`gh api` reads, another repository), or an unknown call to a local code or browser tool. The loop answers it "no" (`answer.by: "auto"`), says why, and tells the worker how to do it another way. Nothing is allowed. If the worker sends the same command from the same folder again, however it describes it, it goes to the operator as a card. A request the table names as risky gets a card the first time, and so does an unreadable command with a word that may mean deleting, going live, posting, keys or Arcadia's rules (`DANGER_WORDS` in `plain.ts`).
- **GitHub checks on the project's own repository.** `gh run watch`, `gh run view`, `gh run list`, `gh pr view`, `gh pr checks` and `gh pr list` are routine when they only read the project's own repository (its checkout's `origin`), and so are the GitHub tools Codex workers have for a pull request's details, a commit's workflow runs and a job's log (`get_pr_info`, `fetch_commit_workflow_runs`, `fetch_workflow_job_logs`). `--repo`/`-R` must name that repository; without it the command must run at the top of the worker's own copy. A single check that names the repository (with `--repo`, or by a pull request's full address) is routine from any folder, since it reads GitHub and not the folder; any other command this table reads outside the worker's own copy still needs a card. A `--jq` filter that reads the environment needs one too. Only the options that filter or format what gh reads are routine (`--exit-status`, `--interval`, `--compact`, `--log`, `--log-failed`, `--job`, `--watch`, `--required`, `--json`, `--jq`, `--template`, `--state`, `--limit`, `--branch`, `--head` and the like). Example: `gh run watch 50140120308 --repo pmark/arcadia --exit-status --interval 60 --compact`. Still a card, with the reason on it: another repository, an option such as `--web` or `--search`, an unknown project repository, `gh api` reads (they can reach any part of GitHub), merges, pull request creates, edits and comments, `gh run rerun` or `cancel`, `gh api` with a write method or fields, `gh auth`, secrets, releases, and any command chained with a piece that isn't routine. `gh pr view`, `list` and `checks` stay on the worker allow list as before, so they run without asking whatever they name.
- **What a card tells you.** Every worker permission card leads with one everyday sentence, then a **Risk** line (Low, Medium, High or Unknown, with its reason), the four facts (what happens, undo, cost, who sees it) and **Why you're asked**: why auto mode left it to you ("Auto mode is off for this project", or what kind of request auto mode never approves). The exact request stays in view above the options. The table reads a short script the worker wrote on the spot (`python3 - <<'EOF' … EOF`, `python3 -c`, `node -e`) and names the files in its own copy it mentions; a script that loads other code, reaches an absolute, home or parent path, or hides its text stays "can't explain". `rm` of a link in the worker's own copy (such as its `node_modules` link) reads as removing the link, not deleting what it points to. A script and any removal are still never approved automatically.
- **Fewer cards to begin with.** The worker brief recommends native editing tools for changes that need more than a simple substitution. Browser and curl asks for a local web address name the port and explain why Arcadia needs a decision.
- **Codex workers** (`--harness codex`) have no classifier of their own, so this routine reading is their whole auto mode. The guard hook puts every call off the allow list into the run's asks folder (a shell command sent as an argv array is written as one command line, so it can be read); the loop answers routine ones with no card while the hook waits, and the hook still refuses deny rules itself. `tests/loop-harness-conformance.test.ts` ("a Codex worker in auto mode") runs a task this way end to end.

Every step a worker takes, auto-approved ones included, is written to `<run folder>/tool-log.jsonl` (time, tool, permission mode, the command or path; never a file's new contents) by the PostToolUse hook, with inline secrets (`*TOKEN=`, JSON `"api_key": …`, `--password`, `Bearer`, `user:pass@`, known token shapes) blanked. Auto-approved asks also keep their `asks/<id>.answer.json` with `by: "auto"`.

Turn it off for one project with `autoMode: false` in its settings (the Operator app's `POST /api/v1/projects/:slug/auto-mode {"on": false}`, or tell Rowan "turn off auto mode"), or for the whole host with `ARCADIA_WORKER_AUTO=0`. Off, workers run in `acceptEdits` and every ask is a card.

This is a guard rail, not a sandbox: the answer files live in the worker's own run folder, and a worker that can run `node` could write one itself. Deny rules and branch protection remain the boundary; the cards make the worker's requests visible and answerable.

Each worker's process carries `GIT_AUTHOR_*` and `GIT_COMMITTER_*` for the agent identity (Claudia Atlas by default; `docs/agent-guidance/git-identity.md`), so its commits never carry the operator's name and it never needs to set them itself.

## Personas

Rowan coordinates; the loop plays Rowan's dispatch role and hands each task to its persona: Ellis (engineer), Mira (investigator), Nadia (critic), Iris (designer), Sage (reviewer), Quinn (verifier), Clara (writer), Vida (health). A persona is a brief template in `src/loop/personas.ts`, not an authority. Read-only personas are told not to push; no persona may merge, deploy or message anyone.

## Project memory

Each project's `docs/INDEX.md` (configurable) indexes its notes. The brief includes it; `LoopApi.ensureMemoryIndex` creates it if missing.

## New projects

The Operator app's **New project** (Projects → New project, `#/new`, or say "new project") makes a Project from a folder in five short screens: where it lives, its name, its colour and mark, what it's for, then one press. That press (`LoopApi.createProjectFromFolder`, `src/loop/newProject.ts`):

1. makes the folder, if the operator asked for a new one;
2. runs `git init` if it isn't a repository and the operator left "Start a git repository" on, and adds `origin` as `https://github.com/<owner>/<name>.git` if the operator gave a GitHub repo and there is no origin yet (it never creates a GitHub repository);
3. writes `docs/design/theme.json` (DESIGN.md §4: accent, tint, mark, name only);
4. registers the Project, starts `docs/INDEX.md` if it is missing, and adds it to the Focus Board (making the board if there is none) with no steps. When the host has a workspace database, it adds the Project there too, with no Milestone or Action, so `agent-ask`, `docs sync` and `next` know it (a name or short name another Project holds is reported, not merged);
5. sets the folder up with the Arcadia Way, exactly as `arcadia setup-context` does (AGENTS.md region, CLAUDE.md wrapper, `CONSTITUTION.md`, the indexed agent guidance under `docs/`), and starts the files the rules tell an agent to read first: `PROJECT.md`, `.arcadia/` and `docs/notes-to-self.md`, keeping a repository's own text outside the managed regions. It skips Arcadia's own checkout, and a folder that already has `CONSTITUTION.md`, `.arcadia/AGENT_CONTEXT_POLICY.md` or `.arcadia/context-policy.json` (setup would replace those): `arcadia way propagate` updates such a folder by pull request. It never writes through a link. A refusal (an AGENTS.md too big to add to, a linked file) is reported in the press's summary and the Project is still made;
6. the app then leaves a first note in the Project's room. Nothing starts: no plan, no task, no commit.

Everything is checked before the first write: a short name in use, a folder already registered, a new folder that already exists, a colour or mark that isn't one. Folders are browsed and picked only inside the host user's home folder, or `ARCADIA_PROJECTS_ROOT` if set, following links, so the app can't be walked out to the rest of the disk. The flow is on with `loop serve`; `ARCADIA_NEW_PROJECT=0` turns it off. `arcadia loop register` still works for scripts.

## Sessions opened directly in coding agents

Activity (`#/activity`, section "In coding agents") also shows sessions the operator or anyone opened directly in Claude Code, Codex or OpenCode, beside the loop's own workers (`src/loop/directSessions.ts`; `LoopApi.directSessions`; `arcadia loop sessions list|watch|report|link`; routes `GET /sessions`, `POST /sessions/watch`, `POST /sessions/link`). The registry is `<stateDir>/sessions.json` (owner-only).

- **Consent per agent.** Nothing is looked for until the operator turns watching on for that agent (Activity's Watch button, or `arcadia loop sessions watch <agent> on`). Off forgets that agent's sessions and refuses its reports. The operator's own link is always accepted.
- **Found automatically, metadata only.** Each look reads, for the last 24 hours: Claude Code's `<CLAUDE_CONFIG_DIR|~/.claude>/projects/*/<id>.jsonl` (the first 128 KB for `cwd`, `gitBranch`, `timestamp`; the file's time is the last evidence), Codex's `<CODEX_HOME|~/.codex>/sessions/YYYY/MM/DD/rollout-*.jsonl` (its `session_meta`), and OpenCode's `<XDG_DATA_HOME|~/.local/share>/opencode/opencode.db` (`session` table: id, directory and times only, top-level sessions). Transcripts, prompts and titles are never stored. Runs a program started are left out: Claude Code's `sdk-*` entrypoints and `derived-from … via subprocess` sessions, Codex's `exec` and subagent threads, OpenCode's child sessions, and anything under the loop's own state folder (those are tasks already).
- **Project** comes from the session's folder: inside a registered Project's folder, or a worktree of its repository; the deepest Project wins. A report or the operator's link overrides it.
- **Purpose, role, phase and result** come only from the session's own report (`arcadia loop sessions report <agent> --purpose … --role … --phase … [--project … --task …] [--result … --ended]`, taught by the managed `arcadia-agent-ask` skill) as single redacted lines, or are shown as unknown.
- **State is evidence only.** Active while the last evidence is at most 15 minutes old, then uncertain ("it may have closed or be waiting"). Only a session report can mark it ended. A new report can reopen it immediately. A file change reopens it only if written more than 15 minutes after the end, so saving the final reply leaves it ended. One record per `<agent>:<session id>` survives repeated looks, reports, links and restarts. Records older than 7 days are forgotten. The app's polling reads reuse a look under 15 seconds old.
- **Coverage gaps** are listed in plain sentences: agents not watched, agents whose store this host doesn't have or can't read, sessions outside any Project, sessions not linked to work, sessions that never said their purpose. Each row offers a link to a Project and one of its current or recent tasks.
- **No authority.** Watching, reporting and linking write only `sessions.json`. They start, claim or change no task, plan or card, and nothing reads the registry to decide what runs.

## A Project's draft (Design and draft Plan)

One shared draft per Project (`src/loop/drafts.ts`, `LoopApi.drafts`) holds what a conversation is keeping: attributed **choices**, **constraints**, **suggestions**, **artifacts** (a repo-relative path, an https URL, `asset:<this project>/<key>` or this Project's `prop_`/`plan_`/`task_` id, with an optional exact `refRevision`) and **steps**. It is one evolving Design; once it has a step it also shows a linked draft Plan (always `draft`). The Operator app and coding agents use the same service:

```sh
arcadia loop draft consent number-trek agents on          # the operator, in their own terminal, once per Project and scope (operator or agents)
arcadia loop draft show --since 3 --json                  # in the Project's checkout or any of its worktrees
arcadia loop draft submit --request-id <id> --base 3 --by claude --ops '[{"op":"add","kind":"choice","text":"One continuous journey"}]'
```

The app: `GET /api/v1/drafts?project=<slug>[&since=<n>]`, `POST /api/v1/drafts/submit` (always written as the operator) and `POST /api/v1/drafts/consent`.

- **Consent first.** Nothing is kept until the operator turns capture on for that Project and scope; `off` excludes it. Only the operator turns it on: from the Operator app or the CLI in an interactive terminal (a coding agent's shell has none, so it can't consent for itself). Anyone may turn it off. The CLI writes only as a coding agent (`--by claude|codex|opencode`); the operator's changes come from the app. Unknown or ambiguous folders and Projects, and `--private` turns, persist nothing.
- **Revisions.** Each change is stored as its ops, base revision and author; the Design is their fold, so a restart reproduces it. `--since <n>` returns every change after `n` for an author that missed updates.
- **Request ids** follow Agent Ask's rule: the same id and content replays the same typed receipt; the same id with other content is refused. A request that changes nothing records no revision.
- **Merging, no model.** Adds always apply; edits merge per field; a field someone else changed after your base keeps its value and preserves yours as an attributed conflict; a removal of an item changed after your base is refused as stale. An edit can settle a conflict it has seen. A write that would clear a newer proposal on the same field is refused.
- **No authority.** A draft never writes a Plan, task, card, Agent Ask or governed document, and has no op to approve or start anything. Making it a loop Plan is a separate, explicit act (`propose`, `promote`, `plan … approved`).

**Live in the Operator app.** The same draft shows in the room (folded above the composer), in Plans and in Docs (`apps/web/src/components/DraftPanel.tsx`), and grows as anyone adds to it. `GET /api/v1/drafts/stream?project=<slug>` is a server-sent event stream (`apps/web/server/draftStream.ts`): one stat of the draft file per watched Project every 100 ms, shared by every open stream, pushes the whole view on each durable write by the app, the coordinator or a coding agent's CLI. Each event's id is the revision, so a dropped stream comes back (Last-Event-ID) with the current view and the changes it missed. Each view carries `at`, when its revision was written; the app measures drawn-minus-`at` (`draftLatency()` in `client/drafts.ts`). The tests measured a p95 of about 30 ms against a target of one second. No new service, deployment or model.

- **Asked once.** Until the Project has an answer, the panel shows a quiet hint. The first meaningful save, the operator's Add or a coordinator `keep_in_draft`, asks once: Keep or Don't keep. A refused operator-surface save records only that the ask is due (`asked`), never what was sent. The answer is the Project's consent for the operator scope, so it is the same on every surface. Only that question and the panel's Sharing switches change consent; the coordinator has no consent verb, so an answer to any other menu or card can't turn keeping on.
- **In place.** Edit corrects an item, Remove excludes it, and Sharing turns either scope off (revokes). A conflict shows on its item with both values: "Use this" takes the other value, "Keep the one above" restates the kept one, which settles the conflicts its author had seen. If a new proposal arrives while you choose a value, review the refreshed choices before trying again. Other items can still change meanwhile. If Keep grants consent for a pending edit or removal, that operation still uses the revision you saw when you chose it.
- **Why.** An item the coordinator keeps points at the operator's message that turn (`source: msg:<id>`), never a copy of it. `GET /api/v1/drafts/why?project=&item=` reads only that exchange, on demand and only from that Project's conversation. It returns the operator's words as intent, the reply beside them as context (not intent), and the item's ref as evidence. A message that is gone or belongs to another Project is reported as inaccessible. Coding agents get the pointer only, never the transcript.
- **The coordinator, with no coding agent.** With its verbs on (`ARCADIA_COORDINATOR_ACTIONS=1`), Rowan has `read_draft` (resume), `keep_in_draft` (a choice, constraint, suggestion, artifact or step, plus an optional title) and `correct_draft` (edit or remove, with both versions kept on conflict). Corrections, removals and title replacements carry the revision returned by `read_draft`. A title collision is reported in the tool result. These verbs write on the operator's surface, attributed to the persona, under the operator's consent.
- **Coding agents in the pilot.** <a id="coding-agents-in-the-pilot"></a> Codex, Claude Code and OpenCode keep the draft through one managed skill, `arcadia-agent-ask` (source `src/agentSetup/arcadia-agent-ask.SKILL.md`). For the pilot, the operator: (1) installs or refreshes it once with `pnpm arcadia go-broker install`, then `pnpm arcadia go-broker status` says the agent configuration is ready (a stale or missing copy is listed as the issue `managedAgentAskSkill` or `sharedClaudeAgentAskSkill`); (2) turns capture on for the Project, in the Operator app or their own terminal (`arcadia loop draft consent <slug> agents on`); (3) talks to any of the three in the Project's checkout. The agent reads the current draft once (or only the changes since the revision it last read), sends what the conversation decided in batches at natural points, and says in plain words what it kept, with revision details on request. It keeps explicit choices, corrections and saved products (with their exact revision), never a private brainstorm or the transcript, makes no extra model call and doesn't poll. When it can't keep something (no `arcadia` there, an unregistered folder, capture off, a sandbox that refuses the workspace write) it says so and what stays local, and never claims the app got it. Nothing it keeps approves or starts anything, and a "yes" in chat is not consent. A template change reaches an agent only after `go-broker install`; until then `go-broker status` lists the installed copy as an issue.
- **Quiet readiness, no Start.** The panel says "Draft Plan: N steps · ready to review" once the draft has a title, a step and no open conflict, or else what it still needs. A draft raises no card, no momentum question and no Start button. Plans' own Start stays the only way to begin.

## The Arcadia Way, one report

`arcadia way` and the app's Settings › Arcadia Way show one report (`src/loop/way.ts` `wayReport`): every project the loop knows and every active engine Project, one per repository (the same folder in both is one project, named as the app names it), each checked by the same comparison (`src/projects/wayDrift.ts`). Arcadia's own checkout is the source the others copy, so it reads current. `arcadia way propagate` works over the same list, opening one reviewable pull request per stale repository. It also starts a Project's own files (`PROJECT.md`, `.arcadia/`, `docs/notes-to-self.md`) where they are missing, never replacing one, and adds a Project only the app knew to the workspace database; `--dry-run` lists both. Nothing writes into a project's primary checkout.

**Kept current by itself.** While the app runs with its PR flow on, it runs `arcadia way propagate --if-due` a minute after it starts and then every hour, in a process of its own (`src/loop/waySync.ts`). A project is due when the Way this Arcadia carries has changed, an hour after a failed try, or once a day otherwise. An update already open is brought up to date on its own branch (the base merged in, then one commit, never a force push), at most once a day, so a project has one update pull request and not a pile. Nothing merges by itself: a pull request on an `arcadia-way/` branch always waits for a person (Decision 0024), even with automatic merging on. What happened to each project is in `<state>/way-sync.json`; the report shows its open update, or why updates aren't getting through, and the merge sheet and the Project's conversation say the latter too. It sends only merged rules: an Arcadia checkout on unmerged commits or with edits holds, and says so. A project opts out with `upgrade_policy: "explicit-only"` in `.arcadia/arcadia-way/adoption.json`; `ARCADIA_WAY_SYNC=0` turns it off for the host, and an app on a throwaway loop state never does it.

## Using it

```sh
arcadia loop register ppn ~/Dev/ppn --title "Private Practice Now"
arcadia loop add ppn "billing/Invoices: Add PDF export -- PDF opens; totals match @ellis"
arcadia loop import ppn docs/plans/billing-v1.md --module billing
arcadia loop propose ppn "Patient portal" --module scheduling --body "Let patients book online"
arcadia loop promote ppn <proposalId>
arcadia loop plan ppn <planId> approved
arcadia loop size ppn <taskId> M          # T-shirt size: XS, S, M, L, XL or none
arcadia loop velocity [ppn]               # planned and merged points, last 7 days
arcadia loop status
arcadia loop cards
arcadia loop answer <cardId> <optionId> --note "…"
ARCADIA_LOOP=1 arcadia loop tick          # e.g. from a timer; does nothing until enabled
arcadia loop off "going to bed"
ARCADIA_OPERATOR_APP=1 arcadia loop serve # the operator web app on 127.0.0.1:3031; add ARCADIA_COORDINATOR_CHAT=agent-sdk for the live coordinator
arcadia loop board import ~/focus-board.json   # load the Focus Board
arcadia loop board                             # list its steps and status
arcadia loop launch PPN-1                      # start one agent step now (or press Launch in the app)
arcadia loop board done PPN-2 [--undo]         # mark a step done by hand
ARCADIA_OPERATOR_APP=1 ARCADIA_BOARD_LAUNCH=1 arcadia loop serve  # the app with working Launch buttons
```

State lives in plain JSON under `<workspace>/loop/` (or `--state`, or `$ARCADIA_LOOP_STATE`): `projects/<slug>.json`, `cards.json`, `config.json`, `board.json`, `OFF`, and `runs/<worker>/` (brief, log, exit code, git worktree).

## Sizes and velocity

Each task, and each step of a plan, may carry a rough T-shirt size: XS, S, M, L or XL. The planner proposes it: Rowan sets it with `draft_plan`'s `sizes` field, and a governed plan sets it with an action's `size:` line. The operator may change it with `arcadia loop size <slug> <taskId> <size|none>` (`LoopApi.setTaskSize`), even while the task runs. A task's own worker never sizes it. A re-import keeps a size that is already set.

The one points table is `SIZE_POINTS` in `src/loop/velocity.ts`: XS 1, S 2, M 3, L 5, XL 8. `arcadia loop velocity [slug] [--json]` (`LoopApi.projectVelocity` and `LoopApi.portfolioVelocity`) returns planned and merged points for each of the last 7 days, today included. It also gives this week against the 7 days before, and the unsized tasks it left out. It covers one Project, or every Project and their sum. Days are Pacific calendar days (`--time-zone` changes this). A task counts as planned on the later of its creation and its plan's approval. It counts as merged when its last pull request merges, or, if it has none, when it finishes done (`task.mergedAt`). An unsized task adds no points; it shows up only in task counts and in `unsizedTasks`. Its `delivery` block measures how this week's work got done, with no target or utilization: each completed task (linked by id), the queue change (planned minus merged, in tasks and points), request-to-completion time (median and longest, from the task's creation to its merge), the wait split into agent work, operator wait (a card with options open, or an operator's own step) and the rest, retries, failures (running out of usage is not one), and measured tokens per completion. Usage is read from the coding agent's own record when an attempt ends (`TaskAttempt.usage`: Claude Code's session transcript, Codex's event log; `src/loop/harness/usage.ts`), never from the worker's outcome line. A measurement that isn't there is `null`, shown as unavailable, never zero. The view design is in [design/velocity/README.md](design/velocity/README.md).

## For the web app

Import `LoopApi` from `src/loop/index.ts`. Every method returns plain JSON-safe types from `src/loop/types.ts`.

## Dry run

```sh
arcadia loop dry-run --state <dir> [--ticks 8] [--every 30] [--outcome done|failed|needs-you] [--briefs] [--json]
```

Reports the real switches and the spend guard's verdict, then runs real ticks on a scratch copy of the state with a simulated worker that reports the chosen outcome at the next tick. It prints each pick, its persona and (with `--briefs`) the brief, every skip reason, every notification headline and every card. It starts no worker and never writes the state folder (a symlinked state folder is copied, not shared); the scratch copy is deleted afterwards. A task that is really running is kept running in the simulation, past its deadline too, so the preview can be pessimistic about a worker that has really finished. Only cards the simulation raised are listed. Pending pull requests copied from the state are checked read-only on GitHub, as a real tick does; simulated completions open no pull request, so their dependents start at the next simulated tick. The spend reading runs the same read-only sign-in probes as every launcher.
