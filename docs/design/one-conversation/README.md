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
| `views/SayBar.tsx`, `components/Companion.tsx`, `views/ZenTalk.tsx` | The current Home and Talk entry points open one conversation. Reuse the current one-visible-composer behavior when a room or thread is open. |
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
- **Not built yet.** **No project**, Find across topics, and Talk (`ZenTalk.tsx`) opening the same list.

`node apps/web/scripts/check-one-conversation.mjs` checks the panel at 390 and 1440 px on sample data and times it opening. Medians of 9 opens on sample data: before 128–168 ms, after 103–167 ms, within run-to-run noise.

To check default routing and Undo, run `pnpm exec vitest run apps/web/server/oneConversation.test.ts` from the repository root. The tests send “make it bigger” through the host's routing endpoint and check that the Project question comes back with the latest Project first, with no message, task or coordinator turn created. They also check that Undo takes the original reply back when unrelated messages land between the moved message and reply in the destination timeline.
