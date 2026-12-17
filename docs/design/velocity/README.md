# Velocity: how fast work is planned and merged

**Status:** design, 2026-12-13. Built: the numbers (`src/loop/velocity.ts`, PR #3530) and the views (`apps/web/src/views/Velocity.tsx`). Since 2026-12-16 Velocity shows by default: the portfolio home's Velocity row and every Project's Views menu carry it, with no `?velocity=1` address parameter (now ignored) and nothing stored in the browser; `#/velocity` and `#/p/<slug>/velocity` open from a link as before. Not built yet: sizing from the unsized list, the voice answers, and the portfolio rows beside the chart on a big screen. It grants no authority and changes no gate. Designed by Iris for the plan "Show production velocity per project and across the portfolio" (design help, quick depth: no design brief kept). It follows [DESIGN.md](../../../DESIGN.md) and [UX-VISION.md](../UX-VISION.md). Throwaway sketch: [prototypes/velocity.html](../prototypes/velocity.html). It uses the app's real `tokens.css`, so open it from a checkout.

**The plan's outcome:** "You can see, for each Project and for the whole portfolio, how fast work is planned and merged, as current and recent velocity plus a 7-day chart, using rough T-shirt sizes."

## The design in one sentence

One **Velocity** panel, the same in a Project and in the portfolio. It shows two number tiles (**Merged** and **Planned**, each this week against last week), a 7-day chart where merged work is a **filled** bar and planned work an **outlined** bar beside it, and a chip counting the **unsized** tasks the numbers leave out. The portfolio version adds one row per Project underneath.

## Sketches (phone first, 360 px wide)

### 1. A Project (`#/p/ppn/velocity`, a new "Velocity" tab in the Project's Views)

```
┌──────────────────────────────────────┐
│ ◆ PPN · Velocity                      │  ← brand mark + name (where you are)
│                                      │
│ Merged 21 points this week, up from  │  ← the one sentence (also the chart's
│ 14. Planned 26, so the queue grew 5. │    accessible description)
│                                      │
│ ┌────────────────┐┌────────────────┐ │
│ │ MERGED         ││ PLANNED        │ │  ← type.label
│ │ 21 pts         ││ 26 pts         │ │  ← type.title
│ │ ↑7 · last wk 14││ ↑8 · last wk 18│ │  ← arrows in ink, never status colour
│ └────────────────┘└────────────────┘ │
│                                      │
│ 8 ┤           ▯              █        │  █ filled = merged (status.done)
│   │  ▯        █▯             █▯       │  ▯ outlined = planned (line.strong)
│   │  █▯       █▯   ▯   █     █▯   ▯   │
│ 0 ┼  █▯  █    █▯   ▯   █     █▯   ▯   │
│      Mon Tue  Wed  Thu Fri   Sat Today│  ← each day a 44 px tap target
│                                      │
│ Today: planned 4 · merged 0          │  ← readout for the tapped day
│                                      │
│ ◇ 3 unsized tasks not counted   ›    │  ← unknown glyph; opens the list
│                                      │
│ [ Show as table ]   Sizes: XS1 S2 M3 L5 XL8 │
└──────────────────────────────────────┘
```

### 2. The portfolio (`#/velocity`, reached from one row on the portfolio home)

```
┌──────────────────────────────────────┐
│ Arcadia portfolio · Velocity          │
│                                      │
│ Merged 40 points this week, down from│
│ 44. Planned 52, so the queue grew 12.│
│                                      │
│ ┌ MERGED 40 pts ─┐┌ PLANNED 52 pts ─┐│
│ │ ↓4 · last wk 44││ ↑5 · last wk 47 ││
│ └────────────────┘└─────────────────┘│
│                                      │
│  [ same 7-day chart, all Projects ]  │
│                                      │
│ ◇ 7 unsized tasks not counted   ›    │
│                                      │
│ BY PROJECT          merged this week │
│ ◆ PPN       ▁▁▃▁▂▅▁   21  ↑7  ◇3   › │  ← mini merged bars, filled only
│ ◆ Arcadia   ▂▁▃▁ ▂▁   15  ↓7  ◇4   › │
│ ◆ Mission…  ▁ ▁ ▁▁     4  ↓4       › │
│                                      │
│ [ Show as table ]                    │
└──────────────────────────────────────┘
```

On the portfolio home, a single row under the Projects links here: `Velocity · 40 pts merged this week ↓4 ›`.

On a big screen the panel keeps its width (`space.measure`). The portfolio's Project rows move beside the chart in a second column. Nothing else changes.

## Why this shape (Iris's reasoning)

Three chart forms were compared for "how fast is work planned and merged, over 7 days":

| Option | Reads well for | Fails at |
|---|---|---|
| **A. Paired daily bars, planned outlined beside merged filled** (chosen) | Which days work landed, and whether planning outruns merging, at a glance on a phone | The running total, which the tiles carry instead |
| B. Cumulative burn-up lines, planned against merged | The widening gap between the two | Lines alone fail "never colour alone" unless dashed, and with 7 points a flat line hides which day merged nothing |
| C. Diverging bars, planned up and merged down | Showing the two flows as opposites | It reads as good against bad, and merging isn't the opposite of planning |

A wins for these reasons:

- **It reuses the route's grammar** (DESIGN.md §5, Progress: "done stops filled … ahead ones outlined"). Merged work is done, so it's filled in `status.done`. Planned work is ahead, so it's outlined in `line.strong`. Fill against outline tells them apart in greyscale with no legend, which meets rule 5.
- **Seven groups of two bars fit 360 px** with each day a 44 px tap target (`size.target.min`).
- **Numbers live in the tiles, not on the bars.** At phone width, labels on 14 bars would crowd and overlap. Tapping a day fills one readout line, and the table holds every number.

Other choices:

- **Points, not hours.** Sizes are rough T-shirts converted to points: XS 1, S 2, M 3, L 5, XL 8. The gaps widen with size because a big task's estimate is less certain. "pts" is the only unit shown, and the size key sits in one quiet line under the chart.
- **Unsized work is counted apart, never guessed.** A task without a size adds nothing to the points. The chip says how many tasks were left out, with the `unknown` glyph (a hollow diamond, "never shown as calm"), and opens the list where they can be sized. Mission Control's rule holds: every number on screen is real. If nothing in the window has a size, the view counts tasks instead and the sentence says "No sizes yet, so this counts tasks."
- **The week is rolling: the last 7 days, today included.** "Last week" is the 7 days before that. A calendar week would show near zero every Monday. The tiles say "this week" and their accessible names say "the last 7 days". Days run in the operator's local time (Pacific), never UTC.
- **Change is an arrow, never a status colour.** ↑ and ↓ are set in `ink.secondary`. Merging less this week isn't `failed`, and more isn't `done`. Amber stays reserved for needs-you, and the ↑ is not the `attention` triangle.
- **"The queue grew 5" is the only judgement shown.** Planned minus merged says whether work is piling up. That's the one sentence the screen may say (§5: one plain sentence of summary).
- **Portfolio rows don't stack by Project colour.** Brand orients and doesn't inform (rule 3), so the portfolio chart is a plain sum, and each Project gets its own row with its mark and mini merged bars. Rows are sorted by merged points this week, so the busiest Project comes first.
- **It's a place, not a card.** Velocity informs and asks nothing (§6.4), so it never raises an `attention` glyph or a ping.

## Screen readers, voice and the table

**Structure.** `h2` "Velocity", then the summary sentence as a plain paragraph. Next come the two tiles as a list, then the chart, the unsized link, and the "Show as table" toggle.

**Text summary.** One sentence, built from the same numbers as the tiles. It's the first thing read, and the voice answer too:

> "PPN merged 21 points in the last 7 days, up from 14. It planned 26, so the queue grew by 5. 3 unsized tasks aren't counted."

Each tile's accessible name is a full phrase ("Merged: 21 points in the last 7 days, up 7 from 14"), so the arrow glyph isn't needed.

**Chart.** The SVG is `role="img"` with `aria-label` "Planned and merged points per day, last 7 days" and `aria-describedby` pointing at the summary sentence. Its bars are not separately focusable. The day buttons under it are: each is a real `<button>` named "Saturday: planned 6, merged 8" that fills the readout, and the readout is `aria-live="polite"`. The arrow keys move between days.

**Table alternative.** It is always in the DOM. Screen readers get it straight after the chart; sighted users open it with **Show as table** (`aria-expanded`), which swaps it in for the chart.

Project table, `<caption>` "PPN velocity, points per day":

| Day | Planned | Merged |
|---|---|---|
| Mon 7 Dec | 5 | 3 |
| … | … | … |
| Today, Sun 13 Dec | 4 | 0 |
| **This week** | **26** | **21** |
| **Last week** | **18** | **14** |
| **Unsized tasks (not counted)** | **3** | |

Portfolio table, `<caption>` "Portfolio velocity by Project, points":

| Project | Merged this week | Merged last week | Planned this week | Planned last week | Unsized |
|---|---|---|---|---|---|
| PPN | 21 | 14 | 26 | 18 | 3 |
| Arcadia | 15 | 22 | 20 | 21 | 4 |
| Mission Control | 4 | 8 | 6 | 8 | 0 |
| **All** | **40** | **44** | **52** | **47** | **7** |

These are real `<th scope>` headers with no visual-only abbreviations: "pts" is written "points" in the table.

**Voice** (UX-VISION §5). "How fast is PPN going?" and "What's our velocity?" read the summary sentence. "Show velocity" opens the place. "What's unsized?" reads the unsized list. Everything here is a read, so there's nothing to confirm.

**Deaf and sound-off.** Nothing here uses sound.

**Reduced motion.** Bars appear without growing.

## Delivery (built 2026-12-17)

Under the unsized chip, a **Delivery · last 7 days** list of plain facts (`<dl>`), the same in a Project and the portfolio (`src/loop/velocity.ts` `VelocityDelivery`, words in `apps/web/src/design/velocity.ts` `deliveryRows`):

| Fact | What it measures |
|---|---|
| Completed | Tasks merged this week (the Merged rule). A disclosure lists each, linked to its task, with points (or "unsized"), time from request, attempts and tokens (or "usage not measured") |
| Queue | Planned minus merged this week, in tasks (and points when sized) |
| Request to completion | Median and longest, from a task's creation to its merge |
| Waiting | The completions' time split three ways, each moment once: waiting on you (a card with options open, or your own step), agents working (an attempt running), queued or merging (neither) |
| Retries and failures | Attempts started this week that weren't their task's first; attempts that ended failed this week (out of usage isn't a failure) |
| Usage per completion | Mean measured tokens over completions whose every attempt was measured, with "N of M measured" |

A measurement that isn't there reads "Not available: …" or "Not measured …" with the `unknown` glyph, never a zero. Nothing here is a target, a capacity or a utilization: Velocity informs, it never grades.

## What the build needs (not built here)

| Need | Where | Note |
|---|---|---|
| `size?: "XS" \| "S" \| "M" \| "L" \| "XL" \| null` on a task | `src/loop/types.ts` `LoopTask` | Set by the planner in a governed plan's YAML, by Rowan when a conversation creates a task, or by the operator from the unsized list. Never by the task's own worker |
| When a task was planned | Derived: the later of `task.createdAt` and its plan's `approvedAt` | No new field |
| When a task's work merged | New `mergedAt` on the task, written when its last pending PR settles (the tick and PR-flow already read merge time from GitHub) | A task done without a pull request counts on the day it's done |
| A read-only route returning per-day planned and merged points plus unsized counts, per Project and summed | Operator app server | Computed from the store, with no model call |
| A `Velocity` view, a Views tab, `#/velocity` and the portfolio-home row | `apps/web/src/views` | Uses existing tokens and `StatusGlyph`. No new tokens are needed |

Behind an off-by-default switch, like every other new piece of the app.

## Open for the operator

- **The point scale.** The recommendation is XS 1 · S 2 · M 3 · L 5 · XL 8. The alternative is plain task counts with no sizes, which is simpler but treats a typo fix like a new module.
- **Who sizes.** The recommendation is the planner at plan time, with the unsized list as the safety net. The alternative is to let workers size their own task at the end, which is faster but marks its own homework.
