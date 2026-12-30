# arcadia-web: the operator app

The operator's one app for running a portfolio of Projects: Vite + React + TypeScript, served by the Arcadia host, later wrapped for iOS with Capacitor. It follows [`/DESIGN.md`](../../DESIGN.md) strictly; where a component and DESIGN.md disagree, the component is the bug.

Before changing anything the operator sees, hears or answers, read [What the Operator app should feel like](../../docs/design/OPERATOR-VISION.md) and name the sign of success the change should move.

Nothing here touches the live crew, production or the existing Next.js dashboard. Until the host mounts it, it runs on fixtures.

## Run it

```sh
pnpm install
pnpm --filter arcadia-web dev        # http://127.0.0.1:3030, API on fixtures
pnpm --filter arcadia-web build      # tokens + typecheck + bundle to dist/
pnpm --filter arcadia-web serve      # dist/ + API on one port (3031), the host's shape
pnpm exec vitest run apps/web        # seam, status, brand and token-literal tests
pnpm exec vitest run apps/web/src/a11y  # VoiceOver reach, sheet focus and axe, every place in jsdom
node apps/web/scripts/check-phone-controls.mjs  # after build: layout in Chromium (floating controls, 44 targets, contrast on the sky)
node apps/web/scripts/check-composer-steady.mjs  # after build: the room's composer holds still (typing, sending, a reply streaming, keyboard) in Chromium and WebKit
node --import tsx apps/web/scripts/check-prepared-steps.ts  # after build: a prepared step from start to finish on a phone-sized screen, with unreadable records and a lost server
```

`?source=fixtures` runs the app with no server at all (the fixture source lives in the browser).

## What's on screen

| Place | What it shows |
|---|---|
| Focus (`#/`, the home screen) | The Focus Board: one "Do this next" step in front (a card waiting on you first), then each project's steps in order with their live status and latest news. Agent steps have a Launch button; your own steps open (`#/board/:code`) as numbered instructions with big tick buttons, Copy buttons for anything to paste, links to where to do it, and "Read step N aloud". Ticks are saved, so a step can be finished in pieces |
| Activity (`#/activity`, between Focus and Projects in the header) | Who is working on what across every Project now, and what moved in the last 24 hours (`views/Activity.tsx`). Portfolio counts first, then one row per task: Project, task, persona and role, coding agent, elapsed time, last activity, the worker's own to-do progress and its last written line, with links to the task, its thread, its session and its pull requests when they exist. What the host doesn't know is said ("Progress unknown", "Coding agent unknown"), never drawn as progress. It only watches: answers live on Focus, delivery rates on Velocity |
| Portfolio (`#/projects`) | The one card that needs you in front, the rest queued as chips, then every Project as a branded tile: mark, health glyph, a bar of task states, one sentence |
| Project (`#/p/:slug`) | The room (`views/Room.tsx`): a glyph head, a condensed list of threads that need you or are still going on (52-unit rows; the first question opens in place as its card; `⌄ N` adds 10 up to 25; ≡ opens All threads), then the composer. Only the pair just sent shows; Views › History (`#/p/:slug/history`) holds the whole conversation with Find. Screens: `docs/design/room/screens/` |
| Thread (`#/p/:slug/thread/:key`, a card's `#/p/:slug/card/:id`) | One thread over the room (`views/ThreadView.tsx`): the whole phone, or a pane at a desk's right edge with ✕. A summary line (glyph, title, who, age, ⌄), then the open card, the first message, `⌃ N` and the newest five. The operator speaks in a solid bubble, Rowan on its plate, workers dashed under their name, Arcadia in a pill. The composer replies in the thread. In History and the room, a thread mark (`components/ThreadMark.tsx`) names each run's thread and links into it. Voice: open thread, read thread, earlier, reply, back to room |
| Sheets | Task (acceptance criteria, persona, attempts, dependencies), plan (route, approve), proposal (promote to plan), doc |
| Back (every place but the Portfolio) | `‹ Back` first in the header, and at the top-left of a routed sheet (which covers the header on a phone). It returns to the place this tab came from (`src/client/back.ts` keeps the trail; closing a sheet or the browser's back counts as a step back), or to the Portfolio when there is none. Its name says where: "Back to Private Practice Now". Typed text in a field with no draft of its own asks before leaving; mark a field's container `data-keeps-draft` when it keeps its own |
| Docs tab | The Project's `docs/` as its index file groups it |
| Crew tab | Persona insignia and what each one holds now |

## Screen readers

Every place is built to be run with VoiceOver, and `src/a11y/a11y.test.tsx` draws the whole app over the fixtures at every place and with every sheet open to prove it:

- **Landmarks.** The header (`header.chrome`) holds the Places navigation and the tools; the place is the one `main`; the bottom-right merge button and Rowan share one `aside` ("Rowan and pull requests"). Each place has exactly one `h1` (a `sr-only` one where the header already shows the place's name), and headings go down one level at a time.
- **Names.** Every control has a spoken name. A name leads with the words the control shows, so Voice Control's "tap <words>" finds what VoiceOver reads (axe's label-in-name rule). A summary row that reads out a line of data (a project tile, a learning, a velocity line) must hold its title word for word instead; the test lists them in `SUMMARY_ROWS`. Separate visible words with a real space (`{" "}` between flex children costs nothing visually), or screen readers and axe run them together ("General4d").
- **Sheets.** A modal sheet uses `useSheetFocus` (`src/components/useSheetFocus.ts`): focus moves in when it opens, Tab stays inside, and on close focus goes back to the control that opened it, found again by `id`, `data-focus-key`, `href` or name if its place redrew, else to the place's `h1`. Give a redrawn opener a stable `data-focus-key`.
- **axe.** Every rule runs except colour contrast (jsdom has no layout; `src/design/brand.test.ts` checks brand accent contrast, and the rest needs a browser), and a rule that errors instead of running fails the test.

## The seam

`src/contract/operator.ts` is the only interface the UI reads and writes through (`OperatorSource`). The loop shapes in it mirror `src/loop/types.ts` from the simplified production loop (PR #3399) field for field; the conversation, portfolio, brand, docs and weather shapes are the app's own.

- `src/contract/routes.ts`: the HTTP table, written once and used by both server and client.
- `server/handler.ts`: `createOperatorHandler(source)`, a plain `node:http` handler the host process can mount with no framework.
- `src/client/http.ts`: the browser's `OperatorSource` over that API.
- `src/fixtures/`: an in-memory `OperatorSource` with a realistic portfolio. Every state in it is invented.

To go live, `ARCADIA_OPERATOR_APP=1 arcadia loop serve` runs `server/serve.ts`, which mounts `server/host.ts` on the loop (steps below). In code:

```ts
import { LoopApi } from "./src/loop/index.ts";            // #3399
import { createLoopSource } from "./apps/web/server/loopSource.ts";
import { operatorAppHandler } from "./apps/web/server/host.ts";
const source = createLoopSource(new LoopApi(stateDir), { conversationsDir: join(stateDir, "conversations") });
http.createServer(operatorAppHandler({ source })).listen(3031, "127.0.0.1");
```

`server/loopSource.ts` takes `LoopApi` structurally (it was type-checked against #3399's class), so it builds before that PR merges. Each verb is one `LoopApi` call (`answerCard`, `promoteProposal`, `setPlanStatus(…, "approved")`, `addQuickTask`, `updateSettings`), and the loop's own refusals come back as API errors. It also:

- keeps each Project's conversation as append-only JSON lines (`ConversationStore`), which the coordinator appends to as well;
- shows every card in its Project's conversation at the moment it was raised, unless a message already carries it;
- keeps every message in a thread (`src/contract/threads.ts`): `card:<id>`, `task:<id>` (a pull request's thread is its task's), `step:<CODE>` or `topic:<id>` (`topic:general` for the rest). New messages carry `about`; an older one is placed only when drawn: a reply within five minutes joins the thread of the operator's message it answers. The operator's marks (topics, seen, cleared, moves) are one ledger per operator, `<stateDir>/operators/operator/threads.jsonl`, so a thread seen on the phone is seen everywhere. `GET /projects/:slug/threads` lists needs-you first (an open card, or something unseen), then by last activity, paged with `limit` and `cursor`; `GET /projects/:slug/conversation?about=<key>` reads one thread; `POST` / `DELETE /projects/:slug/threads/:key/seen` mark or unmark it seen (`{ clear: true }` also puts it away until something new); `POST /projects/:slug/threads` starts a topic (`{ title }`) or moves a message (`{ messageId, to }`);
- reads the docs index (`## Section` + `- [Title](path): description`) and serves only `.md` files inside the repo, symlinks included;
- reads a Project's brand from `<repo>/docs/design/theme.json` (DTCG, DESIGN.md §4).

## Live coordinator (off by default)

The project room can talk to a live coordinator (the Signal-to-Relay role) and stream its reply as it is written. It is off unless the host process sets `ARCADIA_COORDINATOR_CHAT`:

| Value | What answers |
|---|---|
| unset, `off` | nobody: the room stores the operator's words with the plain `say` verb, as before |
| `echo` | a canned stream, no model (dev and demos) |
| `agent-sdk` | the Claude Agent SDK, signed in the way Claude Code is on the host; Rowan runs on `sonnet` (the standard tier) unless `ARCADIA_COORDINATOR_MODEL` names another model |

```ts
import { ConversationStore } from "./apps/web/server/loopSource.ts";
import { coordinatorFromEnv, operatorAppHandler } from "./apps/web/server/host.ts";
const coordinator = coordinatorFromEnv({ source, log: new ConversationStore(conversationsDir), stateDir });
http.createServer(operatorAppHandler({ source, coordinator })).listen(3031, "127.0.0.1");
```

- `src/contract/coordinator.ts`: `GET /api/v1/coordinator` says whether it is live; `POST /api/v1/projects/:slug/conversation/stream` answers with server-sent events (`said`, `tool`, `delta`, then `reply` or `error`). The same Host/Origin/JSON guard as every other write applies.
- `server/coordinator.ts`: stores both sides in the conversation log, allows one turn per Project at a time, and keeps each Project's SDK session id and the last message it saw in `<stateDir>/coordinator-sessions.<runtime>.json` (one file per runtime, so an echo session id never reaches the SDK), so the conversation resumes across turns and restarts and a resumed turn is told what was added since (messages, cards raised, cards answered). A failed turn leaves a system note in the thread. When a turn starts work (`start_task`, or `launch_step` once the step has a task), the new task's thread takes it over: the operator's words (appended again under the same id; `withCards` keeps the newest copy), the verb's note and Rowan's reply all carry `about: task:<id>`, and a turn asked in another thread (a card, a step, a topic) leaves a line each way, "Started from …" first in the new thread and "Carried on in …" in the old one. The row heads the room unseen, with the worker's insignia and the task's live glyph.
- `src/contract/names.ts`: Rowan names work, never ids. Before a reply or a verb's note is stored, a known `task_` or `card_` id becomes its thread's name as a link (`#/p/:slug/thread/:key`), a known step code a link to its thread, and an unknown id plain words ("a task", "a card"). The coordinator brief asks for names too.
- Reply rules (`REPLY_RULES` in `server/agentSdkRuntime.ts`): every reply opens with the outcome or the ask, and progress goes on the task's checklist, not into messages. Each turn carries `awayMinutes`, the minutes since the operator's last message in the conversation (`awayMinutes()` in `server/coordinator.ts`; no earlier message counts as away). At 30 or more, the brief adds "Keep this reply under 80 words". Report turns get it too. `server/replyRules.test.ts` covers the rules. `server/replyCheck.ts` checks a reply's words against them (outcome or ask first, no progress narration, under 80 words when away, names not ids), and `server/replySamples.test.ts` runs the sample replies in `server/replySamples.ts` through it: a kept reply that breaks a rule fails the test with the rule's name. Add a reply there when a real one slips past.
- `server/memory.ts`: what the coordinator knows before you speak. A fresh session is given the Project's docs index (`docs/INDEX.md`, by section, up to 60 notes) and where the work stands (plans under way, running tasks, open cards); a resumed session gets the index again only when it changed (its hash is kept beside the session id). The room's header shows it as "Rowan knows N notes from docs/INDEX.md", which opens the Docs tab; the chip appears only while a live coordinator answers. Design: [docs/design/project-coordinator](../../docs/design/project-coordinator/README.md).
- Work from the conversation: with `ARCADIA_COORDINATOR_ACTIONS=1` and `ARCADIA_BOARD_LAUNCH=1`, the coordinator's `start_task` verb turns the operator's ask into one task (title, acceptance criteria, persona, and the operator's whole message as the worker's ask) in the Project's paused "From the conversation" plan and starts it at once (`LoopApi.startConversationTask`: OFF switch, pause, caps and spend guard still decide). `stop_task` and the row's Stop button stop its worker and set it aside (only conversation tasks, never while a worker is still starting, never one waiting on a card). After a card is answered the task is ready again: `restart_task` or the row's Start again button starts the same task (`LoopApi.restartConversationTask`); asking for the same title twice while it is live is refused. A worker that fails to start leaves the task waiting on its failed card, and Rowan says so. These plans hide Resume plan, so ticks never start them.
- Rowan tells you when that work ends (`server/taskReports.ts`): after each watch of the workers, every newly ended attempt of a conversation task gets one short coordinator turn (`CoordinatorChat.report`), whose sentence lands in the conversation with the task row. Only `raise_card` is open in that turn. If Rowan can't answer, a plain sentence goes in its place; a Stop you pressed isn't reported; the first run only notes what had already ended (`<state>/web/task-reports.json`). Needs `ARCADIA_COORDINATOR_ACTIONS=1` and `ARCADIA_BOARD_LAUNCH=1`.
- Focus Board launches join the Project's conversation: a Launch (button or `launch_step`) posts "Launched from the Focus Board: CODE, title" with the task's live row, the "Work under way" list holds board tasks too, and Rowan reports their endings like its own (endings before reporting began are never news: the ledger keeps a `since`). Start again and Stop stay on conversation tasks; a board step relaunches from the board.
- Pending Agent Asks as cards (`server/agentAsks.ts`, on unless `ARCADIA_OPERATOR_ASKS=0`): each Project's 20 newest unsettled Asks from the last 30 days that ask for a choice (not `log` or `complete`; inline `auto` Asks are included) join every card list as open "needs you" cards with Accept and Reject. They are read with the same read-only list as `arcadia agent-ask pending`. A press runs the dashboard's two-phase `arcadia agent-ask settle` (preview, then apply with its fingerprint); a refusal comes back as a conflict and the card stays. The coordinator's `answer_card` refuses Ask cards: only the operator's own press settles one.
- `log_arcadia_problem` (on the operator's word): a problem with Arcadia itself (something it couldn't do, a refusal, a confusing screen, a step done by hand) becomes a waiting task in the Arcadia Project's "Arcadia problems" plan (a draft, so the loop never starts it by itself), with the full text as a note in that Project's conversation. It stays on the machine; nothing goes to GitHub. `ARCADIA_SELF_PROJECT` names the Project if it isn't `arcadia`; without one it refuses in plain words.
- `remember_preference` (on the operator's word): a standing preference about how the coordinator works with them ("don't presume how I feel") goes into `<state>/web/operator-preferences.md` (`server/preferences.ts`, newest 40 kept). Every fresh coordinator session in every Project gets the list first; a resumed session hears once when it changed. A logged problem (`log_arcadia_problem`) also carries the operator's words and the last 12 messages of the conversation, with card and task ids.
- What Arcadia learns (`server/learned.ts`, on unless `ARCADIA_LEARNED=0`): one owner-only file, `<state>/web/learned.json`, holds the operator's preferences, a Project's facts and practices, and problems with Arcadia itself. With it, `learn` (on the operator's word: "remember…", "from now on…") replaces `remember_preference`, and `forget_learning`, `edit_learning` and `rescope_learning` change one on their word. `propose_learning` needs no quote, at most one per turn: a fact or practice for this Project with evidence is in force at once; anything about the operator, for everywhere, replacing a learning or without evidence waits for the operator to keep it (three open per Project at most, lapsing after 14 days). Nothing about permission, gates, spending or secrets is kept. Each turn gets a Learned block (what applies in this Project, the operator's asks first, 40 lines or 6 KB; `recall_learnings` finds the rest). Rowan cites `[L12]` when one shapes a reply: the server strips it, counts the use and puts a `learned` part on the message, beside marks for what the turn saved or proposed. A logged problem is also kept as a problem learning for the Arcadia Project. The old `operator-preferences.md` is imported once and renamed `.imported`. `GET /learned[?project=]` and `POST /learned/act` (keep, decline, forget, restore, edit, rescope) serve the Learned views.
- `raise_card` (any turn, no quote needed, since asking changes nothing): Rowan's own question as a needs-you card with 2 to 4 options and no task behind it (`LoopApi.raiseCoordinatorCard`). The same question is never asked twice: an open card is reused, and an answered one comes back with its answer. The task shows where it was started as a live row (`src/components/TaskRow.tsx`), and a "Work from this conversation" list above the thread holds what isn't settled.
- `server/agentSdkRuntime.ts`: the coordinator can only read the Project's repository. Its tools are `Read`, `Grep` and `Glob`; every use goes through `canReadInside`, which refuses any path outside the repo (symlinks resolved); no settings files load, so the repo's hooks, permission rules and MCP servers don't run. It cannot change files, run commands, answer cards or approve plans; those stay the operator's verbs. The SDK (`@anthropic-ai/claude-agent-sdk`, a dependency of this app) is imported on the first turn, so a process with the flag off never loads it.
- `server/tldr.ts`: Clara's TLDR skin (`.agents/skills/arcadia-tldr`). When the operator's whole message is "TLDR", the turn also gets a snapshot (open cards, tasks and plans waiting on the operator, the operator's own board steps, what finished and what failed since their last TLDR) and the skin's brief, so the reply says only what needs them, what is done and what is stuck. Always on with the live coordinator; it reads, never writes.
- Try it on fixtures: `ARCADIA_COORDINATOR_CHAT=echo pnpm --filter arcadia-web dev`, open a Project, and talk.

## Turn it on (first real test on the Mac)

Both switches are off until you set them, and only for the process you start. Nothing here ticks, enables or launches the loop.

1. Update and install: `git pull && pnpm install` in the Arcadia checkout.
2. Check Claude Code is signed in on the Mac: `claude auth status`. The coordinator uses that sign-in.
3. Build the app: `pnpm --filter arcadia-web build`.
4. See what the loop knows: `pnpm arcadia loop status`. If no project is listed, register one, e.g. `pnpm arcadia loop register arcadia "$PWD" --title Arcadia`.
5. Start it:
   ```sh
   ARCADIA_OPERATOR_APP=1 ARCADIA_COORDINATOR_CHAT=agent-sdk pnpm arcadia loop serve
   ```
   It prints `Operator app on http://127.0.0.1:3031/ (coordinator chat: agent-sdk)`.
6. Open http://127.0.0.1:3031/, open the project and ask something only the repo knows, e.g. "What does docs/INDEX.md say we're working on?". Expected: a working glyph with "Reading", then an answer streaming in that cites files. Reload: both messages are still there.
7. Optional, from the phone over Tailscale (the same way the dashboard is served on 3020): once, `tailscale serve --bg --https=3031 http://127.0.0.1:3031`, then restart step 5 with `--allow-host <this-mac>.<tailnet>.ts.net` (and `ARCADIA_OPERATOR_LOGIN=<your Tailscale login>` so Plan approvals can be pressed) and open `https://<this-mac>.<tailnet>.ts.net:3031`. The app itself still binds 127.0.0.1, so only your tailnet reaches it, never the LAN. The `--bg` entry stays after you stop the app; run `tailscale serve --https=3031 off` when you no longer want phone access, so nothing else that later uses 127.0.0.1:3031 is reachable from the tailnet.

Ctrl-C stops it. Leave out `ARCADIA_COORDINATOR_CHAT` to get the app without the live coordinator (messages are stored, nobody answers); leave out both to keep everything off. If a turn fails (for example, not signed in), the thread shows a system note saying why, and the next turn starts a fresh session.

## Launch workers from the Focus Board (off by default)

1. Update and install: `git pull && pnpm install`, then `pnpm --filter arcadia-web build`.
2. Register each project once with its repo folder, e.g. `pnpm arcadia loop register ppn ~/Dev/PrivatePracticeNow/platform --title "Private Practice Now"`. `pnpm arcadia loop status` lists what's registered.
3. Load the board: `pnpm arcadia loop board import <board.json>`. Re-importing keeps a step's launch link when its code and project are unchanged, and its done mark when its code is. Instruction ticks are kept by position, so check them if you reorder a step's instructions. A relaunch uses the step as it reads now (criteria, persona, `allowTools`).
4. Start the app with launching on:
   ```sh
   ARCADIA_OPERATOR_APP=1 ARCADIA_BOARD_LAUNCH=1 pnpm arcadia loop serve
   ```
5. Open http://127.0.0.1:3031/ and press Launch on an agent step. Expected: the step turns blue ("Working", "<persona> started just now"); a worker starts in its own worktree under `<state>/runs/`; within 30 seconds of it finishing, the step shows its summary and PR, or a failed card with Try again / Skip.

To keep each step's pull requests fresh (and mark a step done when its pull request merges), add `ARCADIA_BOARD_REFRESH=1` to step 4. The app then reads GitHub through `gh` at start, every 15 minutes and when you press Refresh beside "Status as of" at the top of the board. Give a project `"repo": "owner/name"` and a step `"prs": ["#123"]` (or end its title with `(#123)`) in the board file; `pnpm arcadia loop board refresh` does one refresh by hand. Expected: the step's line reads e.g. "#1009 is open: checks pass, merges cleanly", and once it merges, "Done: #1009 merged 5 minutes ago".

Without `ARCADIA_BOARD_LAUNCH=1` the board still shows status and your own steps still tick off; Launch says how to turn it on. The OFF switch (`pnpm arcadia loop off`), project pause, one-worker-per-project cap, daily cap and spend guard all still refuse a press, with the reason under the button.

## Make a new project

Projects → **New project** (or `#/new`, or say "new project" with voice on) walks through a folder, a name, a colour and mark, and what it's for, then makes the Project with one press: theme file, registration, `docs/INDEX.md`, a place on the Focus Board, and a first note in its room. It starts no work. On by default with `loop serve`; `ARCADIA_NEW_PROJECT=0` turns it off, and `ARCADIA_PROJECTS_ROOT` narrows where folders can be picked (default: your home folder). Details: docs/loop.md "New projects".

### The Lab

What it is for and where it is going: [docs/lab/README.md](../../docs/lab/README.md).

The menu's **Lab** (`#/lab`) keeps quick experiments, each a page you can try at once. The first press sets it up: a folder made from `templates/lab/` (with a first experiment), committed, a private GitHub repository made with the host's `gh` when you name one, and registered as a Project. **Try something new** puts a starter page in `experiments/<name>/`, commits and pushes it to the Lab's `main`, and asks Rowan's crew to build your idea (where launching is on). Each experiment opens at `/lab/<name>/` on the app's own address, in a sandbox (an opaque origin that can't call the operator API), with a small key-value store (`../_lab/lab.js`) kept in `<state>/web/lab-kv/`. Each experiment's title in the list opens its own page, `#/lab/<name>`: **Open it** and **Share link** (each in a new tab), **Tell Rowan what to change**, a message box that starts a task for Rowan's crew in the Lab Project naming `experiments/<name>/` (`POST /api/v1/lab/ask`; refused with its reason where launching is off), what Rowan's crew is working on for it (the Lab Project's open tasks that name `experiments/<name>/`, and done ones whose pull request still waits) with each task's three newest replies from its thread in the Lab's room, the pull requests that change its folder with **Preview**, and **Make it a project**. **Waiting to merge** lists the Lab's open pull requests; **Preview** checks one out as a git worktree in `<state>/web/lab-previews/pr-<n>/` and opens the experiments it changes, with a store of their own, so you can try a pull request before merging it. **Being built** lists the crew's own copies of the Lab on this host (the git worktrees the loop makes for each worker) before any pull request exists; **Preview** opens the experiments a copy changes against `main`, served straight from the worker's folder as it stands (edits not yet committed included, so a reload shows its latest), with a store of their own (`lab-kv/w<id>.<name>.json`). A copy leaves the list once its worker's folder is gone. **Make it a project** turns an experiment's folder, with its history, into a new repository and Project beside the Lab. A new Lab's public site holds only the pieces switched on in its `site/site.json`: its `scripts/build-site.mjs` builds them into a Git-ignored `public-site/`, which its `wrangler.jsonc` serves (never `experiments/`), and its workflow only checks, never deploys; each shown experiment plays at `/play/<name>/` in a sandboxed frame whose saves stay in the visitor's browser, with no server store (format: the template's `site/FORMAT.md`; design: `docs/design/lab-site/README.md`). Labs made before this keep their old deploy files until they are brought up to date. **Your site** is available by default. Set `ARCADIA_LAB_SITE=0` to turn it off. **Your site** (`#/lab/site`) has **Preview** (`POST /api/v1/lab/site/preview`): Arcadia's own copy of the builder (never the Lab's `scripts/`) builds into `<state>/web/lab-site-builds/<id>/public-site/` with a `wrangler.jsonc` made beside it that serves only that folder; the file list is checked against the shown pieces (one unexpected file stops it, named), a plain list says what changes against what is live, and the build opens privately at `/lab/_/s<id>.<token>/`, every answer sandboxed to an opaque origin, so saves there last only while the page is open and the shell says so. That build is what Publish will send; nothing is sent yet. The Lab shows share links for pieces in the verified public build. Off wherever New project is off, or with `ARCADIA_LAB=0`.

## Talk from the corner (the companion)

The coordinator lives in a small round button at the bottom-right corner of every page, folded by default so it covers nothing; the merge button sits just to its left. Tap it, press `/`, or say "open messages" (voice preview) to open its panel: the cards waiting on you across Projects, the newest unread line from any other Project's coordinator, the last few messages of the Project you're in (or the one you pick), and the composer. Escape, the fold button or "close messages" folds it again, and focus returns to the button. A message that lands while it is folded raises a count badge and one short peek above the button (announced politely to screen readers); a card waiting anywhere turns its ring amber. The companion is the shortcut for outside chat. While a Project's room or an open thread is on screen, there is only one composer: tapping the button, pressing `/` or saying "open messages" puts the cursor in that room's or thread's own composer (an open thread's before the room behind it) and no panel opens; going into a room, or bringing the room back from Map, Docs or Crew on a phone, folds an open panel. Seen marks live in the browser (`localStorage`), so a fresh browser starts quiet. The remote and Zen's calm home have no companion (see below).

## Ask about this, with screenshots

**Ask about this** is one interaction for a Focus Board step, a task and a Decision card, wherever it shows (a sheet, the board, a room, the remote; `askAbout` in `src/client/composer.ts`). It opens the same conversation, the item's Project room, and puts the item on the room composer as a chip that names it, who it goes to and the Project ("About Task: … To Rowan · Private Practice Now"); the chip's × takes it off, and the cursor is in the composer. If the room is already on screen it stays put; otherwise a **Back to <item>** link above the room returns to the step, task or card it came from and puts focus back on the button pressed (or the scroll where it was), and **Earlier about this** opens the item's thread when one exists. In an open thread it goes to the thread's composer, which is already about its item. A question about a card is only a question: it never answers the card, whose options and Answer stay on the card. A step whose Project isn't set up yet shows **Set up** in place of going anywhere. The message goes to the item's Project coordinator with the item read from the records (server/about.ts): the step's words and the line you're on, the card's question and options, or the task's criteria and last attempt. Voice: "ask about this".

The remote and Zen's calm home draw no message box. On the remote a card's **Ask about this** goes to its room like anywhere else, with Back to the remote. Zen's calm home shows no Ask about this (one ask at a time, answered on the ask itself). In both, saying "open messages" or "ask about this" says there is no message box on this screen and to say "go to" and a Project's name, never that a panel opened.

Paste, drop or attach up to four pictures (PNG, JPEG, WebP or GIF, 8 MB each). The host holds each one in memory until you send, then keeps it in the Project's workspace asset store at `asset:<project>/chat/<date>/<hash>.<ext>` (docs/assets.md), never in git. The coordinator sees the pictures themselves (image blocks to the Agent SDK). Pictures need the live coordinator and `loop serve`'s workspace asset store.

In the companion with no Project page open, "any Project (works it out)" is the default. The host reads the message for a step code (PPN-2) or one Project's name; failing that, a no-tools model turn that sees the pictures (`ARCADIA_ROUTE_MODEL`, default haiku) guesses, and only a guess naming a real Project or step counts. When it can't tell, Rowan asks one short question with up to four choices, and the message waits for your pick.

## Every room message lives in its thread

A message sent from the room without naming a thread is filed by the host (`server/threadRoute.ts`) before Rowan answers, in this order: an explicit about (Ask about this, a thread's own composer) is never touched; then plain reading, no model: "new thread", a Focus Board step code, "PR n", a thread's title in the words, the answer to a question Rowan asked in the last five minutes, or a follow-up ("make it bigger") within ten minutes of work the room started; then a no-tools classifier (`ARCADIA_ROUTE_MODEL`, default haiku) over 12 threads or fewer plus your last 10 moves. Sure: filed. Unsure: filed where it fits best with one question under it, up to three threads plus New. Nothing fits: a new topic thread titled in five words or fewer. Echo mode has no classifier and never holds a message up: it goes to General with the question. Rowan's reply always joins the message's thread; a follow-up about running work comes with a line asking Rowan to pass it on with `tell_worker`.

The pair stays above the composer with its thread mark (tap the name to open the thread) and folds into its row 30 seconds after the reply or when you leave. `···` shows for 8 seconds, and a long-press opens it any time: Move and New, each with an undo. Screen readers hear "You, in thread <name>: … Say move or new to change it." Voice: "where did that go?", "move", "move to <thread>", "new", "undo". Moving messages to one thread three times in your last ten proposes a Learned note; it never takes effect on its own.

**Receipts.** Under each of your bubbles (the room's just-said pair, a thread, History) a line shows what has happened to it so far: ✓ Sent, ✓ Seen by Rowan (the coordinator's turn on it has begun writing or using a tool, or anything below came of it), ✓ Handed to <worker> (a task it started went to a worker), ✓ Answered (a crew member spoke after it in its thread). Each step is read from the log, the live turn and the tasks, never guessed (`src/design/receipt.ts`). With voice on, each new step is said once as it happens, after anything being read aloud, and captioned; receipts that were already there when a room opens stay quiet. The companion's compact lines don't carry receipts yet.

**Who gets it.** Under every Rowan composer (room, thread, companion) a line names the recipient before you send: "To Rowan · <Project>." (or "To Rowan; it works out the Project."). Once the host's own status lookup (`GET /api/v1/coordinator`) answers that no coordinator runs, the line adds "Rowan isn't running here, so this is saved for later, not answered now.", a message sent then reads **Saved only, in <Project>. Rowan isn't running here, so nobody has read it yet.** with **Open the message** (its thread), and its receipt reads "Saved only: Rowan isn't running here" instead of Sent. Before the lookup answers, nothing is claimed. A worker's session composer is never Rowan: while the worker runs it says "To Ellis directly, not Rowan: a note Ellis reads after the current step. Nothing new starts." (button **Send note**), and once it has stopped "Resumes Ellis's stopped session as a new attempt. Not a message to Rowan." (button **Resume**). What happened is read from the host's answer, not from what the page thought: a new attempt on the returned task is **Started attempt N** with **Open the task**; no new attempt is **Queued** (the note shows above the field until the worker reads it, then "Ellis has this", or "Ellis ended before reading this"); a refusal is **Blocked:** in the host's words, and your words stay in the field. A second Enter or tap before the page redraws sends nothing, so one message, note or Resume never goes twice (`src/design/delivery.ts`).

`ARCADIA_ROUTE_MODE=auto` lets the classifier file on its own word; the default is ask mode, where a classifier guess always comes with the question, until the replay (`node --import tsx server/routeReplay.ts <loop dir> --model haiku`) scores at least 85% right and under 5% wrong-but-sure. The score is recorded in [docs/design/room-routing.md](../../docs/design/room-routing.md).

With `ARCADIA_COORDINATOR_ACTIONS=1`, Rowan may rewrite the step you're asking about (`revise_step`, that step only): the earlier wording is kept on the step (`revisions`), its ticks clear when the instructions change, and a note says what changed and why. A later `loop board import` of your board file puts your words back and keeps the history.

### Steps that arrive prepared (off by default)

Triage is on by default. Arcadia judges who can act on each open item, when it needs action and what it holds up. The shared order leads with importance, and `GET /triage` serves the list and what Arcadia handled by itself in the last day. Turn Triage off in Projects › Settings to order work by how many steps it unblocks first.

With `ARCADIA_PREPARED_STEPS=1`, a part of your own step can carry a message written for you: who it's for and every word, on the step. Change it if you like, then **Share** opens the phone's share sheet (**Copy** where there is none). Arcadia never sends it, and closing the share sheet changes nothing. When you say you sent it, the step waits for the reply until the day shown, leaves your next steps, and says nothing more is needed. It comes back once on that day; waiting never counts as putting it off. Rowan writes the message with `revise_step` (`message`, `message_to`, `message_part`), and **Put the earlier wording back** undoes any rewrite. In a board file it is `"message": { "to": "Sam", "body": "…" }` on an instruction. Turn the switch off and steps look as they did. Try it on fixtures: `?source=fixtures&prepared=1#/board/PPN-5`.

The same switch puts everything about not doing a step now in one place. **Later** says when it comes back. Once you have put a step off twice, one other way sits beside it: **Write it for me** when the part asks you to contact someone and no message is written, **Talk it through** otherwise, and from the third time the question whether it is still needed. Nothing is asked and no notice is sent until you press it. **Not doing it** and **Already done** close the step in one tap, say so, and offer **Undo**; undoing also puts the step back in its plan, unless later work has started. A step finished anywhere says so and asks nothing more.

### The one calm screen (off by default)

**The one calm screen** (`?one=1`, remembered on this browser; `?one=0` turns it off). In place of Zen's home: one thing in front, finished where it stands, or "Nothing needs you"; everything else Arcadia is holding in one list; and one box for anything you want to say. Requests with one outside cause, such as an unpaid GitHub bill, are asked once, and "It's fixed" gives each its own "try again". What you put off with **Not now** waits in the list for this tab. Every other place is in the ••• menu. Try it on fixtures: `?source=fixtures&one=1`.

### The rover world (what Operator opens on)

**The rover world** is what an ordinary visit opens (`?world=0`, or Zen in Settings, goes back to Zen on this browser; `?world=1` returns): the whole portfolio as one 3D scene with hardly a word, where a gold beam marks what only the operator can help with. It asks one question at a time (yes, **Not now**, **Something else**), merges with the app's own merge button, and a tap on open ground hides it all. A list with every fact stands in for the scene where it can't be drawn, or whenever the operator chooses it. `three` loads only while it is on. What everything means: [rover-world.md](../../docs/design/zen/rover-world.md). Try it on fixtures: `?source=fixtures`, and add `&projects=6&seed=2612` for goals and progress.

## Keep pull requests moving (PR flow, off by default)

No pull request should sit ready and unmerged. With `ARCADIA_PR_FLOW=1` the app sweeps every open pull request in the registered Projects' repositories (plus `ARCADIA_PR_FLOW_REPOS` and `ARCADIA_COORDINATOR_REPOS`, comma-separated owner/name) every 10 minutes (`ARCADIA_PR_FLOW_MINUTES`) and sorts each into one stage with one move: needs a fix (Ellis), needs review (Sage), in review, checks running, draft, **ready to merge** or **stale** (untouched 7 days: get it moving, or archive it when the base branch already has everything in it). It starts the independent review a head needs on its own, once per head, two at a time, through the same review gate as the coordinator's merge verb.

While any pull request is open, a small "3 open" button sits at the bottom corner of every page; it opens the sheet listing every open pull request, its stage and a "Next:" line saying who moves it and who merges it. When you are the blocker, that button becomes the loud one: an amber "needs you" triangle and "2 to merge". While a question is on the page (its choices, a fix-it, or an answer's Undo), the corner row is reserved: a strip under this button and Rowan's, so no choice, explanation, evidence or Undo shows half under either, and keyboard focus scrolls clear of it (`scroll-padding-bottom`). It arrives once, folds while you scroll down, pulses once when more arrives or the wait climbs, shows the oldest wait after an hour, and from four hours its edge turns amber and the tab title carries the count. It opens the merge sheet, where one tap merges (or "Merge both" / "Merge all 3"), Archive closes a stale one and keeps its branch (the main button only when nothing would be lost, with the reason beside it; otherwise Get it moving, Fix or Review is), and Fix sends Ellis (needs `ARCADIA_BOARD_LAUNCH=1`). A merge refuses unless an independent review of exactly the head you saw has passed and GitHub says it merges cleanly; it never overrides branch protection. Every press is a line in `<state>/web/pr-flow-actions.jsonl` and a note in the owning Project's conversation.

- `ARCADIA_PR_FLOW_PINGS=1` adds Discord pings that escalate: one short line and a link to `#/merge` (the app's merge sheet; `pnpm arcadia loop discord off --app-url <url>` records the app URL and leaves the digest off) when the oldest wait reaches 15 minutes, 1 hour, 4 hours and 12 hours, then every 12 hours, plus one when another pull request joins the wait. Channel: `ARCADIA_PR_FLOW_CHANNEL`, else the loop's Discord channel. They go through the bot's outbox, so its dedup window and hourly cap apply. Phone push (`loop notify`) gets them too; `ARCADIA_PR_FLOW_DISCORD=0` leaves Discord out.
- `ARCADIA_PR_FLOW_AUTO_MERGE=1` lets Arcadia merge a ready pull request itself (reviewed at its head, green, clean) unless the merge is consequential: CI or repository rules, agent rules, Decisions, database migrations, sign-in/payments/secrets, deploy or signing config, over 1,500 changed lines, or the label `arcadia:operator-merge`. Only those wait for your Merge, each saying why; `arcadia:auto-merge` overrides the path rules. A pull request from a fork is never reviewed or merged without your press, and until you press Review its GitHub page shows no review status. Without it, every merge is yours.
- Every sweep also brings each registered checkout's default branch up to the latest merged code, fast-forward only: never over uncommitted changes, never over local commits, never another branch. What it can't move is listed in the sheet, with why. `ARCADIA_PR_FLOW_PULL=0` turns it off. The running app keeps its old code until it restarts; with `ARCADIA_APP_SELF_RESTART=1` on `loop serve`, it restarts itself (install, build, same command and flags) once a pull changes its own code and no review, sweep or coordinator reply is running. A failed build keeps the old app running.
- Under that supervisor the header also shows **Update** (an arrow with a count) whenever merged code that changes the app is newer than what runs; on a phone it is in the More menu, marked by a dot. One press pulls, installs, builds and restarts once nothing would be cut off (the tooltip says what it waits on), while Arcadia's mark pings. Every open page then reloads onto the new build, unless an answer is still in its Undo window or words are typed and unsent; then the button turns green and one press reloads. Workers keep running through a restart (they are separate processes the new app adopts), and PR waits, escalation pings, stall checks and the worker watch keep their clocks on disk, so none of them restart from zero. A picture pasted into the companion but not yet sent is held in memory and is lost.
- `ARCADIA_REVIEW_COMMENTS=1` keeps one comment on each pull request current with its independent review, the way CodeRabbit does: ⏳ waiting for review, 🔎 reviewing since, then ✅ passed (with its minor notes), ❌ blocking (with the findings) or ⚠️ didn't finish. The `arcadia/independent-review` status links to it. Without it the status alone says the same (pending while waiting or running), so a green pull request never looks ready before its review.
- `ARCADIA_PR_FLOW_AUTO_FIX=1` (with launching on) starts Ellis on one pull request that can't merge per sweep without waiting for your press, even while the loop's own switch is off. The OFF switch, pause, caps and spend guard still hold.

```sh
ARCADIA_OPERATOR_APP=1 ARCADIA_BOARD_LAUNCH=1 ARCADIA_PR_FLOW=1 ARCADIA_PR_FLOW_PINGS=1 pnpm arcadia loop serve
```

Expected: the start line ends `PR flow: every 10 minutes, pings on`; with a reviewed, green pull request open, the button shows "1 to merge" within a minute; pressing Merge merges it and the button goes away.

## Pictures on cards (workers' half off by default)

A card about something you should look at shows it: an image, a before and after, site icons at real size (in a browser tab and on a phone home screen, light and dark), or a link, between the question and the options. The worker's long record folds behind "Read the full record". Every picture carries alt text, which is what a screen reader reads. Press a picture to see it full size.

- **By hand, any time:** put the pictures and a `spec.json` in one folder and run `pnpm arcadia loop attach <cardId> spec.json` (`pnpm arcadia loop cards` lists card ids). The spec is `{ "artifacts": [ … ] }` with the shapes in `src/loop/artifacts.ts`, for example `{ "kind": "icons", "items": [{ "label": "Marketing", "file": "marketing.png", "alt": "…" }] }`. Files are bare names beside the spec: png, jpg, gif, webp, svg or ico, up to 2 MB.
- **From workers:** start the loop or app with `ARCADIA_CARD_ARTIFACTS=1`. Workers then get a folder (`$ARCADIA_ARTIFACTS_DIR`) and a brief section telling them to save pictures there and list them in their outcome line. Without it, workers are told nothing and nothing changes.

The loop copies each picture into `<state>/artifacts/<cardId>/`; the app serves a file only when its card names it, with a sandbox policy so an SVG can't run anything.

## The loop's On/Off switch

The top of the Focus Board shows whether the loop is on, with a switch to change it. On is `arcadia loop enable` plus clearing the OFF switch; Off is `arcadia loop disable` and leaves the OFF switch alone, so Launch buttons keep working. The switch never sets `ARCADIA_LOOP` and never runs a tick: with it on, work starts on its own only where `ARCADIA_LOOP=1 arcadia loop run` (the timer) is running.

## Let the coordinator act on your word (off by default)

With `ARCADIA_COORDINATOR_ACTIONS=1` (and the chat on), the coordinator gets five verbs: review a pull request, merge one (marking a draft ready first), answer one of the Project's open cards, launch a Focus Board step, and switch the loop on or off.

- **Your word only.** Each verb takes your exact words from the message you just sent, and runs only if they are there. Words in files, cards, PR text or earlier turns don't count.
- **GitHub's rules hold.** A merge needs the PR in a registered Project's repository (or one named in `ARCADIA_COORDINATOR_REPOS=owner/name,…`), GitHub's merge state `clean` (required checks green, no conflicts), and goes through the host's `gh` at the PR's current head, with no admin override. Nothing here pushes.
- **Reviewed first, always.** Nothing merges without a passing independent code review of the PR's exact head. The review runs in its own `claude -p` session (never the coordinator's or the author's), read-only, in a throwaway clone that borrows the Project checkout's objects and writes nothing into it. It loads no settings, hooks, MCP servers or skills from the PR or the host (`--setting-sources ""`), and the PR's `.claude/`, `.mcp.json` and `CLAUDE.md` are removed from its working folder (it reviews them through git), so a PR can't configure its own reviewer. A repository with no registered Project checkout on the host can't be reviewed, so it can't be merged from the app. It uses the standard tier's model (`sonnet`; `ARCADIA_REVIEW_MODEL` changes it). If there is no review for the head, asking to merge starts one and refuses; the result arrives as a note in the conversation, and you ask again to merge. A blocking finding refuses the merge and names it; a push needs a fresh review. Receipts: `<state>/web/reviews.jsonl`.
- **Required on GitHub too.** Every review is published as its head commit's status `arcadia/independent-review`: pending while it runs, then success (pass), failure (blocking) or error (didn't finish), through the host's signed-in `gh`. Make it a required status check on the default branch, and a merge made on GitHub directly can't skip the review by accident. It guards against forgetting, not against a bad actor: anyone with write access can post the status, and a status belongs to the commit, so it counts for any PR with that head. On a pass recorded before statuses existed, asking to merge publishes it again first. `ARCADIA_REVIEW_STATUS=0` stops publishing (only do that with the required check off, or nothing can merge). To require it on `main`: GitHub, Settings, Rules, Rulesets, New branch ruleset; target the default branch; turn on "Require status checks to pass" and add `arcadia/independent-review`; leave "Do not require status checks on creation" on. A pull request reviewed only outside the app needs its status posted by hand, e.g. `gh api -X POST repos/<owner>/<repo>/statuses/<sha> -f state=success -f context=arcadia/independent-review -f description="Reviewed by <who>"`.
- **Which review.** Per Project, `pnpm arcadia loop review-skill <slug> [skill]` shows or sets it: `auto` (the default) runs the coding agent's own `code-review` skill when it has one, otherwise Arcadia's `arcadia-code-review` (`.agents/skills/arcadia-code-review`); a skill name runs that skill's text, found on the host (Arcadia's or the Project's `.agents/skills`, or `~/.claude/skills`); a repo-relative `.md` path runs that procedure from the Project's own checkout. The procedure never comes from the PR under review. Swapping it changes which review runs, never whether one runs: every review ends with the same verdict line.
- **A record.** Every attempt, done or refused, is a line in `<state>/web/coordinator-actions.jsonl`, and each one done is a system note in the conversation quoting your words.

Try it: say "merge https://github.com/<owner>/<repo>/pull/<n>" in the Project's conversation. Expected: a reply that the review has started, then within a few minutes a note "Independent review of #<n> at <sha> passed …" (or the blocking issues it found). Say "merge it" again. Expected: a note "Merged …, reviewed at <sha> (Rowan, on your words: “merge it”)". Say "is it merged?" instead and nothing merges.

## Read and resume a task's session (off by default)

A worker's session is its own Claude Code transcript (`~/.claude/projects/<folder>/<session>.jsonl`, or under `CLAUDE_CONFIG_DIR`). Workers launched after this change are pinned to a session id, so the app can find it; workers started before it have none.

1. Start the app with sessions and launching on:
   ```sh
   ARCADIA_OPERATOR_APP=1 ARCADIA_BOARD_LAUNCH=1 ARCADIA_TASK_SESSIONS=1 pnpm arcadia loop serve
   ```
   It prints `task sessions: resume`. With `ARCADIA_TASK_SESSIONS=1` alone it prints `read`: you can read sessions but not resume them.
2. Launch an agent step, then open its task (from the board, or `#/p/<slug>/task/<id>`). Expected: a "Now" strip with what the worker is doing and **Open session**.
3. Open session. Expected: the brief as one folded line, the worker's words as bubbles, its tool calls folded into short lines. It refreshes every 5 seconds while the worker runs. Esc goes back to the task.
4. When the worker has finished (done, or failed), the line under the field says "Resumes Ellis's stopped session as a new attempt. Not a message to Rowan." Write in "Ask Ellis to keep going…" and press **Resume**. Expected: "Started attempt N: Ellis picked its session back up with your words. Open the task", your words appear as a blue bubble, the task turns Working, and a new attempt starts in the same worktree with `claude -p --resume <session>`. Once the worker answers, the bubble says "Ellis read this". While the worker runs, the field is a note instead ("To Ellis directly, not Rowan…", **Send note**), marked Queued until read.

Resume holds every rail a Launch does (OFF switch, pause, caps, spend guard). It refuses while the worker runs, while a question card waits (answer the card instead), and for a task that never ran. An open failure card is sealed as "Try again" with your words.

## Voice preview (off by default)

The first slice of [the UX vision](../../docs/design/UX-VISION.md): talk to Arcadia, hear it answer, watch activity land, jump anywhere, and use a phone as the big screen's remote. Nothing of it runs until you turn it on for a browser.

| Switch | Where | What it turns on |
|---|---|---|
| `?voice=1` (remembered; `?voice=0` turns it off) | the browser | Talk button (Alt+V), read-aloud, captions dock with a typed command line, activity in the chrome, the Ctrl+K / Cmd+K switcher, and `#/remote` |
| `?full=1` (remembered; `?full=0` turns it off) | the browser | Nothing at the moment: ideas (proposals) are back in beta 1. Kept for the next lab switch |
| `ARCADIA_OPERATOR_SESSION=1` | the host process | The shared session: the phone and the big screen see each other, follow "Show on the big screen", share captions and re-read at once when either one changes something |

**Things to say** (or type): "what's new", "read the card", "next card", "option two" then "yes", "the recommended one", "go to NumberTrek", "how is PPN", "pause" then "undo", "add task Write release notes" then "yes", "tell Rowan what's blocking billing" then "yes", "repeat", "stop", "help". Anything that isn't a command, said inside a project, is offered to the coordinator and waits for your yes.

**Rules it keeps.** Answering a Card, adding a task and sending words to the coordinator are read back and wait for "yes" (or the Yes button). Pause happens at once and offers undo. Arcadia speaks only in answer to you; a new Card gets one soft sound and a caption. Everything spoken is also written in the captions dock. A Card answered by voice carries the note "Answered by voice".

**Phone as remote.** Open `http://<host>/?voice=1#/remote` on the phone (from the Mac over Tailscale, as in step 7 above, with the host also started with `ARCADIA_OPERATOR_SESSION=1`), and the stage at `/?voice=1` on the laptop or iPad. The phone shows what the big screen is on, a big Talk button, the current Card with its options, and buttons for what is hard to say: picking a project to show on the big screen, stepping through Cards, adding a note.

**Limits.** Speech recognition is the browser's Web Speech API. Some browsers (Chrome among them) send the audio to their vendor's recognition service; Safari on iPhone and Mac supports it too. Arcadia stores only the recognised words, never audio, and listens only after you press Talk, until you stop speaking or press it again. Vibration works on Android, not iOS Safari. The shared session is in memory: a host restart forgets focus and captions (nothing in it is a record).

Try it on fixtures: `pnpm --filter arcadia-web build && ARCADIA_OPERATOR_SESSION=1 ARCADIA_COORDINATOR_CHAT=echo pnpm --filter arcadia-web serve`, then open `http://127.0.0.1:3031/?voice=1` and, in a second window sized like a phone, `http://127.0.0.1:3031/?voice=1#/remote`.

## Design system in code

- `scripts/build-tokens.mjs` turns `docs/design/tokens/*.json` into `src/styles/tokens.css` and a typed `src/design/tokens.ts`, and fails on any WCAG AA miss in DESIGN.md §3's allowed pairs (translucent surfaces composited over the canvas; the worst-case sky check is still owed).
- `src/design/brand.ts` derives a Project's `accent-ink`, `accent-text` and dark-scheme accent from its one accent colour by walking OKLCH lightness, and caps the tint. Brand scopes nest portfolio → Project through `data-scope` / `data-branded`.
- `src/design/status.ts` maps every record state onto the eight-status vocabulary; `StatusGlyph` draws shape + colour + accessible word.
- `src/components/Insignia.tsx` draws the persona glyphs from `docs/design/arcadia-agent-insignia-prompts.md`. Iris has no glyph there yet, so hers is provisional.
- `src/design/literals.test.ts` fails on any raw colour, `px` or `ms` in a component.
- `src/sky/` is the Mission Control sol sky, copied from the dashboard's port with only the scheme attribute renamed.

## Owed next

- The first real test above, on the Mac.
- Let the coordinator raise cards and record proposals through the operator's verbs, behind the same review as any new authority.
- SVG marks from theme files (emoji and inline paths work now).
- The worst-case-sky contrast check; visual tests under two sample Project themes (DESIGN.md §8).
