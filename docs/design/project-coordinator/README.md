# Give each Project its own coordinator

> Pictures here are workspace assets, kept out of git. Run `pnpm arcadia loop asset get` to put them back in your checkout, or open them in the operator app ([docs/loop.md](../../loop.md) "Workspace assets").

**Status:** design for the operator's review, 2026-12-11. Nothing is built from it until the operator approves. It grants no authority and changes no gate. Designed by Iris (design help, quick depth: no design brief kept). It follows [DESIGN.md](../../../DESIGN.md) and the UX vision in PR #3416 (`docs/design/UX-VISION.md`), and builds on the live coordinator chat (#3404), task sessions (#3422), card pictures (#3423) and the coordinator's operator verbs (#3425).

**The ask (the operator's model, 2026-12-10 and 11):** the Focus Board is the launchpad; each Project needs one conversation with a coordinator very like a Claude Projects coordinator. It knows the Project's memory (its `docs/`, indexed by `docs/INDEX.md`), starts and tracks worker tasks, raises cards when something needs the operator, is done or has failed, and acts on the operator's explicit approvals. A portfolio-wide chat comes later and is out of scope. Private Practice Now goes first.

## The design in one sentence

The Project room stays one conversation with **Rowan**, and Rowan does three new things in it: **it starts the work you ask for** (a live task row appears in the conversation and in a small "Work" list at the top), **it tells you when that work ends** (one sentence, with a card when something is yours to decide), and **it already knows the Project** (a "Rowan knows 6 notes" chip shows what it read).

Nothing else changes: no new screen, no new navigation item, no new colours, glyphs or tokens.

## Screens

The mocks are the real app on fixtures (invented data), with a throwaway component; nothing in them is built.

| | |
|---|---|
| ![The room while work runs](1-room-working.jpg) | ![The room when work ends](2-work-finished.jpg) |
| **1. You ask, Rowan starts.** "Can you fix it?" Rowan answers in one or two sentences, names who is doing it and what "done" means, and the task appears under its reply as a live row: worker insignia, title, status in words ("Ellis is working · 23 min"), the first acceptance line, and **Open session** (#3422). The **Work** list at the top holds whatever this conversation started that isn't settled. The header chip says what Rowan knows. | **2. Work ends.** The row updates in place. When something is yours to decide, Rowan raises a card and it pins at the top as cards do today ("Merge the confirmation email fix?"). The Work list now reads "yours to merge" and "couldn't finish". |
| ![A failed task, in the conversation](3-finished-detail.jpg) | ![Phone](4-phone.jpg) |
| **3. Rowan reports, in order.** One sentence per finished task. A failure carries its own way forward: **Try again** or **Ask Nadia** (or Mira, for causes), and Rowan says what it would do next. It waits for your word. | **4. Phone.** The same room in the Talk pane. The memory chip shrinks to its glyphs; the task row's button drops below its text. |

## What Rowan does, and what it may not

| Rowan's job | What you see | How it works (smallest build) |
|---|---|---|
| **Knows the Project** | "Rowan knows 6 notes from docs/INDEX.md" in the room's header; tap opens the Docs tab, which is the same list. | A fresh coordinator session starts with `docs/INDEX.md`, the Project's plans, running tasks and open cards in its brief, instead of being told to go and look. Rowan still reads files read-only (#3404). |
| **Starts the work you ask for** | Rowan's reply plus a task row: who, what, "done when". | New verb `start_task`: the loop's `addQuickTask` (title, persona, acceptance criteria) into a paused plan "From the conversation", then the existing operator launch path. Same gate as #3425: it runs only on the operator's own words in this turn. Caps, the OFF switch, pause and the spend guard still decide; a refusal comes back as Rowan's sentence. |
| **Tracks it** | The row and the Work list change in place: working, yours to merge, couldn't finish, done. | Rows are task refs drawn live from loop state (no new record). The Work list is a filter: this Project's "From the conversation" tasks not yet done. |
| **Tells you when it ends** | One sentence from Rowan, and the worker's card where one is needed. | When a task's attempt ends, the host starts a short coordinator turn with what changed (the resume context already does this on the next message). Workers keep raising their own cards. |
| **Asks you** | A card, pinned, like every other card. | New verb `raise_card`: a needs-you card with up to four options. No gate needed, since a question changes nothing; only your tap answers it. |
| **Acts on your approval** | "Merge it" on the card, or words that name it ("merge the email fix"). | #3425's `merge_pull_request` and `answer_card`, unchanged. |

**The approval line.** Rowan acts at once on what you can undo: start, stop or retry a task, pause the Project. Anything you can't undo (merge, deploy, spending beyond the caps, a message outside Arcadia) waits for your tap on a card or words that name it, never a bare "yes" (UX-VISION §3.9). The composer says so in one line: "Rowan starts the work you ask for. Merges, and anything that can't be undone, wait for your tap."

**The Focus Board.** It stays the launchpad. A Launch from the board posts the same task row into that Project's conversation ("Launched from the Focus Board"), so each Project's story lives in one place, and a board step and its conversation row are one object with one status.

**Personas.** Rowan picks the worker by function (Ellis builds, Mira finds causes, Iris designs, Nadia challenges, Clara writes, Quinn verifies) and says who in its reply. You can name one: "have Mira look".

## Accessibility and voice

- **Screen reader.** The Work list is a landmark with a heading ("Work from this conversation, 2"). Each task row is one group whose accessible name is a full sentence: "Use the practice's name in the confirmation email. Ellis is working, 23 minutes. Done when the email shows the practice's own name." Its one button is its only stop.
- **Live changes, rationed.** A row's status change is announced politely, coalesced: "Ellis finished the email fix; it's yours to merge." Nothing is assertive; a new card is announced the way cards are today.
- **Keyboard.** Rows are reached in reading order; Enter opens the task sheet; the row's button follows it. No new shortcuts.
- **Voice** (UX-VISION §5) maps onto the same verbs: "Fix the confirmation email" (start), "What's running?" (reads the Work list), "Open Ellis's session", "Try again", "Merge the email fix" (named, read back before it happens).
- **Sound off.** Everything is text already; the row's status word and glyph change together.
- **Child test.** "Ask Rowan, or give it work." The room answers "what needs me?" with the pinned card and "what's happening?" with the Work list.

## Build order (once approved)

Each step is its own PR, behind the existing off-by-default `ARCADIA_COORDINATOR_ACTIONS` switch, PPN first.

1. **Memory in the brief + the chip.** Preload `docs/INDEX.md` and a state summary into a fresh session; header chip. Read-only, smallest risk.
2. **`start_task` + live task rows + Work list.** The core of the design.
3. **Wake on task end + `raise_card`.** Rowan's one-sentence report and its own questions.
4. **Board launches post into the conversation.**

## Riskiest assumption, and the cheap test

**Assumption:** from one plain sentence, Rowan writes a task brief a worker can finish, with acceptance criteria the operator would agree with, and picks the right persona, without asking a string of questions first.

**Probe (about 20 minutes, no launch):** give the coordinator ten real PPN asks with `start_task` stubbed to record instead of launch, and have the operator mark each recorded task "would run as is", "needs a tweak" or "wrong". Seven of ten "as is" means go; fewer means Rowan proposes the task as a card with a **Start** button before running it (the cheaper, slower option below).

## Open for the operator

- **Start on your word, or propose first.** Recommended: start on your word, like a Claude Projects coordinator; stopping is one tap. Alternative: Rowan proposes each task as a card and you tap Start (safer, one more tap every time).
- **"Remember that…"** Recommended: Rowan starts a small Clara task that edits `docs/` through a pull request, so memory changes are reviewed like code. Alternative: a local notes file on the host, outside the repo, with no review.
- **Report on every ending, or only when it needs you.** Recommended: one sentence on every ending (it's how you know work finished). Alternative: only failures and cards, quieter.
