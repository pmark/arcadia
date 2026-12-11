# Open a task's live session

> Pictures here are workspace assets, kept out of git. Run `pnpm arcadia loop asset get` to put them back in your checkout, or open them in the operator app ([docs/loop.md](../../loop.md) "Workspace assets").

**Status:** design, 2026-12-11. The operator chose **Resume only** to start (2026-12-11, "Let's start with resume only."), and that slice is built behind `ARCADIA_TASK_SESSIONS=1` (see apps/web/README.md, "Read and resume a task's session"). Writing to a running worker is not built. It grants no authority and changes no gate. Designed by Iris (design help, quick depth: no design brief kept). It follows [DESIGN.md](../../../DESIGN.md) and the UX vision in PR #3416 (`docs/design/UX-VISION.md`).

**The ask, in the operator's words (2026-12-11):** "From the task view (`#/p/ppn/task/task_0a7e2673e4`) I should be able to open the session. ... there's already code that lets me read and write to active sessions! Can you first have Iris design the simplest possible way to do this with excellent UX, abiding all constraints that the UI already is following so well?"

## The design in one sentence

A task whose worker is running shows **who is working and what they are doing now**, with one **Open session** button; the session opens as the task sheet's second face, drawn exactly like the Project conversation (bubbles, insignia, one composer), and anything you type there is **a note to that worker**.

## Screens

The mocks are the real app on fixtures, with a throwaway component; no new tokens, classes or colours were needed.

| | |
|---|---|
| ![Task sheet with the Now strip](1-task-live.jpg) | ![The live session](2-session-live.jpg) |
| **1. Task sheet.** A "Now" strip under the title: Ellis's insignia, a working glyph, one plain sentence ("Ellis is running the tests"), how long, and **Open session**. Each attempt row also gets a **Session** link, so ended attempts can be read too. | **2. Live session.** Same sheet, one level deeper (`#/p/ppn/task/<id>/session`, back arrow returns to the task). The brief is one collapsed line at the top. Ellis's words are bubbles; tool calls fold into a quiet activity block with done/working glyphs. Your notes are blue bubbles, sealed "Ellis read this · 2:29 PM" once the transcript shows it. Composer: "Tell Ellis…". |
| ![Ended session](3-session-ended.jpg) | ![Phone](4-phone-session.jpg) |
| **3. After the worker finishes.** The same view, read-only history plus a composer that says what sending will do: "Ellis finished. Sending starts a new attempt that picks up this same session." The button reads **Resume**. | **4. Phone.** The sheet goes full width; nothing else changes. |

## Why this shape (Iris's reasoning)

- **One conversation shape, not a terminal.** The operator already knows the Project conversation. A worker session drawn the same way costs nothing to learn, reads well to a screen reader, works one-handed on a phone and can be spoken. A raw terminal (the xterm.js work in PRs #3311, #3313, #3315 and #3318) fails the eyes-closed test, the child test and "show before you say", so it stays out of this view. It can come back later as an "advanced: raw terminal" escape hatch for tmux sessions, if the operator ever misses it.
- **It lives in the task, not in a new place.** DESIGN.md §6 "Places": the session belongs to the task, so it opens over the Project like every other record, and back goes where you came from. No new navigation item.
- **Writing is a note, not control.** The verb is "Tell Ellis". It never approves anything; a worker that needs a decision still raises a Card (DESIGN.md §6.4, UX-VISION §3.8), and the hint under the composer says so.
- **Honest state.** "Ellis read this" appears only when the worker's transcript shows the note arrived, never on send (DESIGN.md §6.3: every status on screen is real). Until then the bubble shows a waiting glyph.
- **Show before you say.** Tool calls are glyph rows ("Read 6 files", "Edited IntakePage.tsx and 2 more"), expandable to the raw steps. The worker's prose is what you read.

## Accessibility and voice

- The log is a `role="log"` region with polite announcements, coalesced: a burst of tool calls becomes one sentence ("Ellis edited 2 files"); a worker message is announced whole. Nothing is assertive.
- Headings: "Ellis's session" (h2), then the log. The Now strip's sentence is the task's accessible status.
- Keyboard: Open session is the strip's one button; Esc goes back to the task, then closes the sheet.
- Voice (UX-VISION §5), all mapping to the same two verbs: "Open Ellis's session", "What's Ellis doing?" (reads the Now sentence), "Tell Ellis to save on every step" (read back, then sent; reversible, so no extra confirmation).
- Deaf and muted: everything is already text.
- Phone as remote: the session is an object like any other, so "send to the big screen" works on it unchanged.

## What exists, and what the build would need

What the operator remembered is real, but it reads and writes **tmux** sessions, and loop workers don't run in tmux:

| Piece | Where | Fit |
|---|---|---|
| Browser terminal over live tmux sessions, read-only by default, explicit take-control | PRs #3311 → #3313 → #3315 → #3318 (open, Codex) | Reads and writes Rowan/Signal-style tmux sessions. Not loop workers. |
| Agent SDK session with `resume` | `apps/web/server/agentSdkRuntime.ts`, `coordinator.ts` (merged) | The coordinator chat already streams a Claude session into this UI and resumes it by id. The rendering pattern to reuse. |
| Transcript reader | `src/coordinator/launchProof.ts` `observeTranscript` | Parses Claude Code's own session JSONL. The reading pattern to reuse. |
| Loop worker | `src/loop/workers.ts` `CliWorkerLauncher` | Runs `claude -p --output-format text` detached, brief on stdin, output to `out.log` only at the end. No session id is kept, and nothing can be sent to it while it runs. |

So the smallest build is:

1. **Read.** Keep the worker's session id on its attempt and read its live transcript (Claude Code writes `~/.claude/projects/<worktree>/<session>.jsonl` as it goes, even headless). One read route plus an SSE tail; the view reuses the conversation components.
2. **Write while running.** Launch workers with `--input-format stream-json --output-format stream-json` and keep stdin open through a small per-worker inbox the host appends to. This changes the launcher and `parseWorkerOutcome` (read the outcome from the final result event).
3. **Write after it ends.** "Resume" starts a new attempt with `claude -p --resume <session-id>`, through the existing operator launch path (`launchedBy: "operator"`), so caps and the attempt record stay as they are.
4. Behind an off-by-default switch, like every other new piece of the app.

## Riskiest assumption, and the cheap test

**Assumption:** a headless Claude Code worker reads a user message pushed on its stream-json stdin *before its next step*, not only after it finishes the whole task. If it only reads queued messages at the end of a turn, a mid-run note arrives too late to matter.

**Probe (about 10 minutes, no product code):** start `claude -p --input-format stream-json --output-format stream-json --verbose` on a scratch folder with a long multi-step task, push a second user message after the first tool call, and see where in the transcript it lands. If it lands only at the end, the fallback is honest wording ("Ellis will see this when the current step finishes") and the same design otherwise holds.

## Open for the operator

- **Mid-run writing or only between runs.** Recommended: both (steps 2 and 3). Cheaper alternative: only Resume after the worker ends (step 3 alone, no launcher change); the composer then reads "Ellis is working. Your note goes with the next run."
- **Stop.** A Stop control (the launcher already has `stop`) is left out to keep this minimal. Add it to the session header if wanted.
- **The tmux terminal PRs.** Park them with this revival condition: the operator wants raw access to a Rowan/Signal/Codex tmux session from the app.
