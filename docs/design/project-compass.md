# Project compass

The operator, 2026-12-19: the Project page "feels pretty useless and directionless. It should be inspiring, and Arcadia should feel like it's constantly thinking about the best way to make progress for each project. If the operator is the blocker, help them get moving. It should be curious why progress is stalled. It should offer insightful menus."

The compass is the first thing on each Project page (`apps/web/src/components/Compass.tsx`). Its words come from one pure function, `projectCompass` in `apps/web/src/design/compass.ts`, so what is tested is what is drawn.

## What it shows

1. **Heading toward**: the plan the reading is about, its outcome and how many of its steps are finished. A step whose pull request has not merged is not finished, as in the loop's scheduler.
2. **Arcadia's read**: one sentence, the evidence lines under it and, when progress has stalled, what Arcadia is wondering about. "You can move this" marks a read where the operator holds the project.
3. **Also**: up to two other plans that are stalled, one line each.
4. **Next moves**: at most four, the best one first and marked. Each states what happens after the tap.

## How the read is chosen

The operator's open question comes first, then Pause. Otherwise each approved, unparked plan with work left is read, and the reading closest to moving leads: the operator's own step, a quiet run, a running step, a merge that holds later steps, a ready step not starting, a failed step, then anything else. Running work outside a plan (a conversation ask, a pull request fix) counts as moving. With no plan in motion it offers a recent failure, a paused plan, or the next direction (ask Rowan, approve a draft, plan an idea). The Focus Board, PR flow and conversation plans are the loop's bookkeeping and never become the heading.

## Authority

The compass only reads what the page already holds. Every move is an existing operation the operator taps: answer a card, resume, start a plan again, restart a step, approve a draft, promote an idea, or ask Rowan in the room. Asking Rowan grants nothing; Rowan's own limits apply to whatever it does next.

## Shared next step

With a host that serves the shared status, the compass shows the **Do this next** panel (docs/design/zen-work-snapshot.md, "Project and Focus show the same next step") in place of its own heading, so Focus and the Project page name the same milestone, top action and idle cause. The compass keeps its read, wondering and menu, without its own "Best next move".

## How it looks

The operator, 2027-01-01, on this page: "mediocre at best". It now opens on one thing (`components/ProjectNext.tsx`):

1. **The step**, the same one the opening list and the to-do list put first for this project, set large, with one line on why, its time and one press. "Why this, and what comes next" holds the wait, the consequence, the order and the next steps.
2. **The goal**: the milestone, its progress and what is running.
3. **Also here**: what Arcadia sees (the read, its evidence and its other moves), talk to the coordinator, catch me up, the conversation and the vision, a row each.

A request the page already leads with is a row in the conversation below, so nothing is asked twice.

The facts are the ones Focus shows, from the same read. On a phone nothing floats over the page while it has nothing to say: the companion, an idle Catch me up and a merge button with nothing ready are hidden, since the page has a row for each.

## Later

- Show the project's declared vision above the plan, from the Vision board, without slowing the page.
- Explain a ready step that isn't starting from the loop's real refusal (caps, gate, host) instead of the general list.
