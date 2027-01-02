# One conversation across every project

Iris’s design for the Loop task **Design the one conversation**. The sketch uses invented records. Its coordinator name stands in for **Settings → Agent names**.

## Where it opens

Use the message box already on Home and the existing Talk entry elsewhere. The conversation opens above that box. On a phone it fills the screen. On a wide screen it opens in a right column, leaving the current view beside it. Close returns to the same place and keeps the draft. The existing Talk route becomes another way into this same conversation. A Project room or thread keeps its existing, scoped view of the same messages and its own visible composer while the conversation is closed.

| Option | What it costs |
| --- | --- |
| **One chronological conversation beside the current view** | Project and topic are repeated on every message. The operator can read a reply on its own and keep their place in the app. |
| Full-page Talk at every width | More space for history. On a large screen, opening a message takes the current work out of view. |
| Group conversation into project columns or tabs | Easy to scan a single project. A follow-up or an unfiled idea requires choosing where to look before finding it. |

Choose the first. The existing composer remains the entry point and the Project rooms remain the place to see a project's work. This serves the Operator Vision goals for clarity and protecting focus, especially when the operator changes topics mid-conversation. The 390 px check tests whether repeated labels still leave room for the message. The 1440 px check tests whether the conversation fits beside the view.

## What the operator sees

| Moment | What appears and what happens |
| --- | --- |
| Message and reply | The thread arc, **Project · Topic**, and the bubble. Every message carries both labels. Tap the label for the existing thread. An inferred reference like “that” is echoed in plain words when it affects where the request goes. |
| Correct the filing | **Move** opens destinations beside the message. One tap on a destination files it, with recent topics first and search for the rest. Show the new label only after the write succeeds. **Undo** restores filing. It never reruns work. If downstream work exists, say what was withdrawn, saved, or still needs checking using confirmed facts. Preserve the original exchange and its links under the corrected destination. |
| Idea | Keep the idea in a topic and show **Start** on the reply. Start requests work for the named topic under the existing rules. Saving the idea starts zero work. While Start is in flight, keep one request and wait for its receipt. |
| Project unclear | Keep the words in the one composer. A short question sits above it with up to two likely projects, **Another project** and **No project**. A choice shows the destination before Send. Revising the draft can clarify it. Nothing starts or changes while the destination is unresolved. |
| No project | Show **No project · Topic**. Keep it in the coordinator’s conversation under a topic, outside all project rooms. Find and Move still reach it. General conversation can stay there. Before starting work from an idea there, ask which project owns it. |
| Work still stopped after two attempts | One reply in the same thread says what is **Saved**, what is **Uncertain** and what each choice does. **Check and continue** checks the uncertain effect first. **Leave it for now** preserves the work and leaves it waiting. The reply stays in place after the choice. |

Moving a message corrects the filing. Any subsequent work at the new destination is a separate routing decision. If an earlier effect might already have happened, the reply must say so before a retry. The correction preview shows a saved draft that can safely stop receiving edits.

## Finding an older topic

Open **Find in the conversation** or say “find the reader photos.” Search across what the operator can already read, including No project topics. Show one result per topic, with the project, recency and matching words. Open the matching point in the conversation and show **About [topic]** above the same box. Clear it before speaking about something else. A Project room reaches the same stored topic through its existing topic list.

## Build from the current Operator app

| Existing component | How it carries the design |
| --- | --- |
| `views/SayBar.tsx`, `components/Companion.tsx`, `components/TalkDoor.tsx` | The current Home and Talk entry points open one conversation. Reuse the current one-visible-composer behavior when a room or thread is open. |
| `components/AskBox.tsx` and `ZenComposer.tsx` | Keep the same draft, send, dictation, and route question in the existing input. The question and selected destination are available to voice and assistive technology. |
| `views/Conversation.tsx`, `components/ThreadMark.tsx` | Keep the bubbles, time and thread arc. Add the project name and let both titles wrap. The reader hears the project and topic together. |
| `views/RoutedPair.tsx`, `components/StartIdea.tsx` | Reuse the Move/Undo and Start interaction patterns. Cross-project corrections and unfiled messages need their own backing records and checks. |
| `views/Conversation.tsx`, `views/Room.tsx`, `views/ThreadView.tsx` | Use existing message matching as the basis for Find. Group hits by topic and link to the same records the room uses. |

The conversation retains the operator’s access across projects. The project handling a request sees only the information it is authorized to use. Keep No project content in the coordinator’s record until the operator files it. This design adds no approvals, cards, attention badges or pings. The failed-work reply never asks the operator to manage an agent.

## Visual proof

The [prototype](../prototypes/one-conversation.html) uses Operator’s CSS and generated tokens from [DESIGN.md](../../../DESIGN.md) as of `155f7d9cb`. The Web Interface Taste field guide revision 2 informed the responsive checks. Its review is still open. The layout judgment is Iris’s, based on the app’s current Home, Talk, room and thread source. The offline preview tests the density, labels and control sequence. Installed-app behavior, work safety and filing accuracy need real-record validation.

Run `node docs/design/one-conversation/check.mjs` from the checkout with the repository dependencies and Playwright Chromium available. The check uses a throwaway browser, no server and no live records. It writes pictures to `test-results/one-conversation/`. The prototype supports `?state=talk`, `move`, `moved`, `idea`, `unclear`, `stuck`, `none`, and `find`, with `&scheme=dark` and `&name=Rowan` to exercise the dark palette and alternate Settings name.

The `v2-talk`, `v2-idea`, `v2-unclear` and `v2-stuck` pictures show the required states at 390 and 1440 px. `v2-move`, `v2-moved`, `v2-find` and `v2-none` show the paths around them. Workspace asset delivery needs write access to the configured asset store. This worker reproduced the pictures locally after that store refused the write.

## Built (first slice)

- **The conversation.** The coordinator panel (`components/Companion.tsx`) shows every Project's messages in one time-ordered list, each labelled **Project · Thread** with a link to that thread in its room. Messages stay in their own Project's file (`client/oneConversation.ts` only reads them side by side).
- **Working out the Project.** `server/askRoute.ts` looks for a step code or Project name, then checks whether the message refers to the newest exchange within 30 minutes. In ask mode, a follow-up such as “make it bigger” asks which Project, with the newest exchange's Project first. Auto mode can file a plain follow-up there. Either mode asks first for a consequential follow-up such as “publish that”. While the question is open the words stay in the composer.
- **Move between Projects.** `contract/messageMove.ts` and `POST /projects/:slug/messages/:id/move`. The operator's message and its reply are written to the new Project under a new topic, or the thread given, and the source file is rewritten without them. Undo is the same verb back to the thread they left. An exchange that started work, raised a card or sent a worker an instruction is refused, and the panel offers no Move on it.
- **Privacy.** Each Project's coordinator reads only its own conversation. The router hands on a Project's name, never its words. Words reach another Project only by the operator's Move (`server/oneConversation.test.ts`).
- **The layout.** Under 1,200 px wide the conversation fills the screen, and the page behind it is out of reach until Close. From 1,200 px it is a column beside the page, which narrows and stays in use. On the home screen the message box opens it, by its button or by sending, and steps aside while it is open, so there is one composer. The words being written go along both ways (`client/keptWords.ts`). What needs the operator is no longer listed here: the home screen and Everything count and hold it, and a message that raised a request links to that request.
- **Talk.** "Talk with Arcadia" and its address, `#/zen/talk`, open this conversation over the page they were used from, or over the home screen. The separate Talk page is gone: the list it opened with is the home screen's own. Words left unsent there are in the conversation's box.
- **Work no fresh session could take over.** One system message in the task's thread (`server/taskReports.ts`, fixed words, no model turn) says what is **Saved**, what is **Uncertain** and what **Check and continue** and **Leave it for now** do, and links to the one card that takes the answer. A handoff that worked, or is being retried, says nothing.
- **Not built yet.** **No project** and Find across topics.

`node apps/web/scripts/check-one-conversation.mjs` checks the panel at 390 and 1440 px on sample data and times it opening. Medians of 9 opens on sample data: before 128–168 ms, after 103–167 ms, within run-to-run noise.

To check default routing and Undo, run `pnpm exec vitest run apps/web/server/oneConversation.test.ts` from the repository root. The tests send “make it bigger” through the host's routing endpoint and check that the Project question comes back with the latest Project first, with no message, task or coordinator turn created. They also check that Undo takes the original reply back when unrelated messages land between the moved message and reply in the destination timeline.

## Built: a session per topic

`server/coordinator.ts` keeps one coordinator session per topic (`<project>|<thread key>`) instead of one per Project, in the same `coordinator-sessions.<agent>.json` files, so a topic keeps its session across restarts. A file from before keys sessions by Project alone; each of those becomes that Project's General topic.

- **New concern, follow-up.** A message filed in a new topic starts a fresh session. A follow-up filed in an existing topic resumes that topic's session. When a turn starts one piece of work and moves into its task's thread, the session moves with it, so a follow-up there reaches the session that knows the work.
- **Gone, full or out of usage.** A resumed session that fails before saying or doing anything is replaced by a fresh one on the same agent, in the same turn. This covers a session that no longer exists and an agent that says the prompt is too long. A session is also full, and replaced before its turn, once its last turn carried 150,000 input tokens (`fullAtTokens`). The Claude runtime reports this with a `usage` event. A session on an agent out of usage goes to the next allowed agent, as before. The operator sees one reply in the same thread and is asked nothing. Each takeover is noted in `session-handoffs.jsonl` with its topic (`thread`), its reason (`failed`, `context` or `unavailable`) and, for a full session, its tokens.
- **What a fresh session gets.** That topic's messages (the last 30), one line saying it holds this one topic, the work started in it and the decisions raised for that work. It still gets the Project's memory and its short "where the work stands" summary. It never gets the other topics' messages.
- **Order.** A Project's turns run one at a time in the order they arrived. A second message sent during a reply is no longer refused: it waits, then the same session answers it. A message whose sender left while it waited is never sent. A report from a finished task still gets "busy" while a turn is running or waiting, and the host tries it again later.

Proof: `pnpm exec vitest run apps/web/server/topicSessions.test.ts`. It covers a new topic and a follow-up, a restart, a session that is gone, full by count or by the agent's words, or on an agent out of usage, two messages at once, and a restart in the middle of a reply.

### Input per reply, before and after

`pnpm exec tsx apps/web/scripts/topic-session-tokens.ts` runs the same ten invented exchanges over four topics, on sample data, through the previous commit's `coordinator.ts` and the current one. No model runs. A stand-in runtime counts what each reply would send. **Fresh session** counts the turn's prompt alone. **Kept session** adds everything already in the session it resumes. Tokens are characters / 4. The system prompt and tools are the same on both sides and are left out.

| # | Topic | Fresh session, before | Fresh session, after | Kept session, before | Kept session, after |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | reader-photos | 1115 | 461 | 1115 | 461 |
| 2 | invoice-emails | 1195 | 462 | 1211 | 462 |
| 3 | reader-photos | 1274 | 538 | 1305 | 555 |
| 4 | weekly-note | 1354 | 461 | 1400 | 461 |
| 5 | invoice-emails | 1433 | 540 | 1495 | 557 |
| 6 | intake-ship | 1510 | 458 | 1588 | 458 |
| 7 | reader-photos | 1589 | 617 | 1682 | 650 |
| 8 | weekly-note | 1664 | 534 | 1772 | 551 |
| 9 | invoice-emails | 1694 | 617 | 1865 | 650 |
| 10 | intake-ship | 1707 | 532 | 1955 | 549 |
| | **Total** | **14535** | **5220** | **15388** | **5354** |

Base `ee5757637`. Before, every reply carried the Project's last 30 messages, whatever they were about, and one session grew across all topics. After, a reply carries its topic only. The sample conversation is small. On a real Project with months of history the "before" column is capped by the 30-message window and the session's growth, and the "after" column by the topic's own length.

## Built: watching how full each worker session is

`src/loop/contextWatch.ts` reads how full a running worker's session is from the file its agent already writes. It uses the readers in `src/coordinators/budget.ts`: the Claude Code transcript's last main-chain `usage`, and the Codex rollout's last `token_count` with its `model_context_window`. It calls no model and never asks the agent. The launcher's poll looks at a running worker at most once a minute, and only when the file has changed (`CliWorkerLauncher.watchSize`). It keeps the last reading in `<run folder>/context-watch.json`.

- **The line.** There is one setting, `ARCADIA_SAVE_PLACE_TOKENS`. By default it is Arcadia's existing prepare line of 200,000 tokens (Decision 0284 A). A smaller window lowers it with the budget's 50% cap, so a 272,000-token window is told at 136,000. A 1,000,000-token window still has 800,000 tokens free for a long step. The agents' own compaction is not touched and stays the safety net.
- **The note.** Past the line, Arcadia leaves one note in the worker's notes folder as `<time>-arcadia-save.md`. The notes hook (`scripts/loop-notes-hook.mjs`, also used by Codex and the OpenCode plugin) hands it over after the worker's next step. It goes under "Arcadia sent you this automatically while you work. It is not from the operator". The note tells the worker to write an up-to-date `ARCADIA_HANDOFF` line and carry on. It arrives once. A resumed session reads the record of the run it continues, so it is not told twice. It never keeps a finishing worker going: only the operator's notes do that at Stop. It does not appear in the operator's list of notes.
- **Size unknown.** Some sizes can't be read. OpenCode records none. A Claude model may have no registered window. A file may have a changed format, in which case nothing readable turns up within 10 minutes. In any of these cases the worker is told once to save its place after each finished step instead. The Sessions screen shows a working worker's size in its details. When the size is unknown, it says so and gives the reason.

Proof: `pnpm exec vitest run tests/loop-context-watch.test.ts`. On this host on 2027-01-01 the same reader was run on real files, read-only:
- This worker's own Claude Code transcript read 166,769 of 1,000,000 tokens, under the line, so no note.
- An earlier Claude Code session read 351,195, past the line, so it would get the save note.
- A real Codex rollout read 229,735 of 475,000, past the 200,000 line. The save note was written once and handed over by the new hook with Arcadia's label.
- An OpenCode worker was unknown and got the one "after each step" note.

Not run live: a running agent receiving the note. The installed hook is the main checkout's copy until this merges.

## Built: every handoff in Sessions

Sessions' **Handoffs** list shows each handoff with its project, task or conversation, when it happened, from and to (the coding agent on each side), why it happened, and whether it worked, was retried or failed. A context-line handoff and its retry are one entry, with reason `context`. Worker handoffs and conversation handoffs appear in the same list. The tokens come from the agents' own logs (`src/loop/sessionsView.ts`, `handoffTokens`). The save counts what the old worker used after Arcadia's save note. The restart counts all the input the new session's first request read. A conversation saves nothing first, because its new session reads the topic's record. The list only shows: it has no control and raises no ping or card.

Proof: `pnpm exec vitest run tests/loop-sessions-view.test.ts` and `apps/web/src/design/sessions.test.ts`. On 2027-01-01 a 24-hour read of a copy of this host's records took 0.3 s the first time, against 0.27 s before the change, and about 70 ms after that. The copy had 175 sessions and 2 worker handoffs. No conversation handoff or context-line receipt had been recorded yet.

## Built: a week of real use

`arcadia loop week-of-use` (`src/loop/weekOfUse.ts`) is the one report for the week after the route proof passes. Run it once, seven days after, with the passing replay's JSON (`--proof <file>`) or the time it passed (`--proof-passed <time>`). It refuses before the week is over. The counts cover exactly those seven days, so a later run of the same week gives the same counts, apart from sessions still open.

It uses only Arcadia's records: each Project's conversation (`conversations/<slug>.jsonl`), the operator's thread marks (`operators/operator/threads.jsonl`), the Project records, workers' notes folders, and what the Sessions screen reads (`SessionsReader` with `readOnly`, so no token cache is written). It asks the operator nothing, raises no card, sends no message and calls no model.

| Count | From |
| --- | --- |
| Filed right, moved, asked, wrong but marked sure | Each operator message in the week. It is moved if it arrived by a Move between Projects or its last thread Move left its thread. It is asked if the room asked which thread (`route.sure` false). A message about an item the operator named is counted apart. The shares are set against the plan's bar (85% right, under 5% wrong but sure). |
| Starts, and starts in the wrong Project | Tasks a reply's `started` part names, and tasks made by Start on an idea. A start is wrong when its task is in another Project or it started while the thread question was open. |
| Ideas, and ideas that started work | Replies with a Start offer. Tasks a later Start made (`conversationIdea`) are the operator's. A start in the idea's own turn is counted as wrong. |
| Handoffs, failures and tokens | The Sessions screen's handoffs in the week, by reason and outcome, with the save and restart tokens. Also failed worker sessions and every session's tokens. |
| Times the operator had to choose a session or write a handoff | An operator Resume (`launchedBy` operator with `resumedFrom`). A new attempt after "Arcadia stopped the handoff.". A session opened by hand (watched sessions). An operator message or worker note whose words are about a session or handoff. Each comes with the smallest fix. |

Gaps are printed, never counted as zero. The question of which Project a message is for is answered in the browser and never recorded, so it can't be counted as asked. Sessions opened by hand are seen only for agents the operator lets Arcadia watch.

Proof: `pnpm exec vitest run tests/loop-week-of-use.test.ts`. On 2027-01-01 a read of this host's real records, with a made-up proof time of 2026-12-24, took 16 s and wrote nothing. It found 5 operator messages (4 filed right, 1 asked), 1 start, 18 worker handoffs (all worked, 806k restart tokens), 5 failed worker sessions and no time the operator had to manage a session. That week came before the one conversation shipped, so its counts only test the reader.

