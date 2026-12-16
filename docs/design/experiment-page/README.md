# An experiment's own page

**Status:** design for the Plan "Give each Lab experiment its own page", 2026-12-16 (Iris). It grants no authority and starts no build. Sketch: [`docs/design/prototypes/experiment-page.html`](../prototypes/experiment-page.html). Guides: [DESIGN.md](../../../DESIGN.md) (status vocabulary §3, show-don't-tell §5, places §6.2, accessibility §7) and [UX-VISION.md](../UX-VISION.md) §6. Both are proposals, not reviewed guides, so this is a disclosed design, not a conformance claim.

Screenshots (workspace asset store, light and dark):

| Frame | Light | Dark |
|---|---|---|
| Phone, the whole page | `asset:arcadia/design/experiment-page/experiment-page-phone-light.png` | `asset:arcadia/design/experiment-page/experiment-page-phone-dark.png` |
| Phone, the Lab room's threads | `asset:arcadia/design/experiment-page/experiment-page-room-light.png` | `asset:arcadia/design/experiment-page/experiment-page-room-dark.png` |
| Phone, Lab rows opening pages | `asset:arcadia/design/experiment-page/experiment-page-lab-light.png` | `asset:arcadia/design/experiment-page/experiment-page-lab-dark.png` |
| Laptop | `asset:arcadia/design/experiment-page/experiment-page-laptop-light.png` | `asset:arcadia/design/experiment-page/experiment-page-laptop-dark.png` |

## 1. The address

`#/lab/<name>`, where `<name>` is the experiment's folder name (`EXPERIMENT_NAME`). The app's routes are hash routes, so this never collides with the host's served experiment at `/lab/<name>/`. The router gets `{ name: "lab"; experiment: string | null }`; the existing `BackButton` then reads "Back to Lab", and the trail brings the operator back to the Lab list where they left it. An unknown name shows "No experiment called <name> in the Lab" with a link to the Lab, never a blank page.

## 2. The page, top to bottom (phone first)

Phone order follows the work's own route, near to far: what it is, what to do with it, what is moving, the conversation, what is waiting, what is done, and the one big step.

| # | Part | What it shows | Built from |
|---|---|---|---|
| 1 | **Head** | Back, "🧪 Lab" crumb, the title (`h1`), the `about` line, one status line: a status glyph and one sentence ("Rowan is changing it · 1 waiting to merge"). Rust accent edge = "this Lab", never a status. | `LabExperiment` + counts from parts 3 and 5 |
| 2 | **Open it** · **Share link** | Two large buttons in the head. Open it is primary and opens `/lab/<name>/` in a new tab. Share link opens the public address in a new tab; with no deploy yet it isn't drawn, and the status line says "Not shared yet: the Lab isn't deployed". | `NewTabLink`, `x.href`, `x.share` |
| 3 | **Being worked on** | Rowan's open tasks for this experiment: status glyph (working, stuck, waiting), the task's title linking to its task sheet in the Lab room, the worker's insignia. Not drawn when empty (never draw zero). | Lab Project's tasks whose `experiment` is this name (§4) |
| 4 | **Talk about it** | The last 3 messages of this experiment's thread, then **Tell Rowan what to change**: a box, a mic button, Send. "Whole thread in the Lab room" opens the thread over the room. | The Lab room's thread `topic:experiment.<name>` (§3); `AskBox` |
| 5 | **Waiting to merge** | Only the open pull requests that change `experiments/<name>/`, each with the existing **Preview** and its `PreviewLinks`. Not drawn when empty. | `LabView.pulls` with a new `experiments: string[]` per pull (§4); `PullRow` |
| 6 | **Latest changes** | Up to 5 merged commits that touched the folder: done glyph, subject, short date in the operator's zone. "N more on GitHub" when there are more. | `git log -- experiments/<name>/` on the Lab's folder |
| 7 | **Make it a project…** | Last and folded, as today. Once graduated it becomes "Now a project: <title>" with the link, and part 4's box says "This experiment is now its own project; talk about it there." | `ExperimentRow`'s graduate form, moved here unchanged |

On a laptop (1280 px) the page splits: parts 1, 3, 5, 6 and 7 on the left, **Talk about it** on the right at a fixed 440 px, so the conversation stays beside the work, as in the Project room.

The Lab list keeps the experiment rows but each row's title becomes a link to its page (`›`), with a small **Open it** button beside it so trying an experiment stays one tap from the list.

## 3. How it relates to the Lab room's conversation

**One conversation, two windows.** The page does not have a chat of its own. Each experiment is one thread of the Lab Project's room, keyed `topic:experiment.<name>` (a topic key the thread contract already accepts) and titled with the experiment's title.

- **From the page:** Send posts to the Lab Project's coordinator with `about: { kind: "topic", id: "experiment.<name>" }`, exactly as "Ask about this" does for a step. Rowan reads the experiment's folder and title as the context (server/about.ts gains an `experiment.` case beside the plain topic).
- **In the room:** the same messages show as the thread "Tide clock" in the Lab room's thread list, with a **Page** link back to `#/lab/<name>`. Replying in the room is replying on the page.
- **Work it starts:** a task Rowan starts from that thread records `experiment: <name>`. Its messages and result cards live in its own `task:<id>` thread, as every task's do, and it shows in part 3 on the page while open and part 6 once merged. Its pull request shows in part 5.
- **New experiments:** `newExperiment` opens the thread with the operator's idea as its first message, so the conversation starts where the experiment did.
- **Seen marks** are the room's (`threads.jsonl`): reading the thread on the page marks it seen in the room, on every screen.

Why this and not the others:

| Option | For | Against | Verdict |
|---|---|---|---|
| **A. A thread of the Lab room (chosen)** | Reuses threads, seen marks, cards and the coordinator; nothing is said twice; the room stays the full record | Needs the `experiment.` topic and a task field | Chosen: least new machinery, one place of truth |
| B. A separate conversation per experiment | Fully self-contained page | A second message store; Rowan's replies split across two places; the room loses the history | Rejected |
| C. Only a link to the room | No build | Fails the plan's line "you can tell Rowan what to change from that page" | Rejected |

## 4. Data the build needs

- Router: `#/lab/<name>`; `BackButton`'s place name for it is "Lab".
- `LabPull.experiments: string[]`: the experiment folders a pull request changes. The server already computes this for a preview (`server/lab.ts`, the `changed` list); compute it once when reading the pulls.
- `LabExperiment.changes: { subject; at; sha }[]` (latest 5) and `moreChanges: number`.
- `LoopTask.experiment?: string`, set when a task is started from an `experiment.` thread or by `newExperiment`.
- `about.ts`: the `experiment.<name>` topic reads the experiment's title, about line and folder for Rowan.

## 5. For screen readers (VoiceOver first)

Landmarks and order match the sight order, so swiping goes top to bottom as drawn.

| Part | What VoiceOver says |
|---|---|
| Arrival | Focus moves to the `h1`. Page title: "Tide clock · Lab · Arcadia". |
| Back | "Back to Lab, button". It is the first thing in the header. |
| Head | "Tide clock, heading level 1". The about line. Status (a `role="status"` line, announced politely when it changes): "Working. Rowan is changing it, 1 waiting to merge". |
| Open it | "Open Tide clock, opens in a new tab, link". |
| Share link | "Share link for Tide clock, opens in a new tab, link". When not deployed it is absent and the status line says why. |
| Being worked on | "Being worked on, heading level 2". Each row: "Working: Make the numbers bigger at night, Ellis, link". The glyph's name is the status word; the insignia's name is the worker. |
| Talk about it | "Talk about it, heading level 2". The last messages are a list "Latest in this thread", each read as "You, 9:12 AM: …" or "Rowan, 9:14 AM: …". A new reply is announced politely: "Rowan replied about Tide clock". |
| Message box | Form "Tell Rowan what to change in Tide clock"; text field labelled "Tell Rowan what to change"; "Speak instead, button"; "Send, button". After Send: "Sent to Rowan about Tide clock" (polite). |
| Whole thread | "Whole thread in the Lab room, link". |
| Waiting to merge | "Waiting to merge, heading level 2". Each: "Waiting: pull request 14, Bigger numbers at night, opens in a new tab, link", then "Preview, button". While getting it: "Getting the preview" (polite); when ready, focus moves to "Open Tide clock (preview), opens in a new tab". |
| Latest changes | "Latest changes, heading level 2". Each: "Done: Tide times from NOAA, not made up, Tuesday". Dates are spelled out in the name. |
| Make it a project | "Make it a project, collapsed, button"; opening it moves focus to the folder field. Afterwards: "Now a project: Tide clock, link". |
| Lab list row | "Tide clock, working, link" (opens the page) then "Open Tide clock, opens in a new tab, link". |

Floor carried from DESIGN.md §7: 44-point targets, visible focus, reduced motion stops the working arc, nothing on hover alone, light and dark. Voice: "open tide clock" opens the page, "try it" opens the experiment, "tell Rowan …" sends to the thread.

## 6. Not in this design

- Editing the experiment's files from the page (the conversation is the way to change it).
- A page per graduated experiment's Project: once graduated, its own room takes over.
- Merging from the page: merging keeps its existing gate in the room.
