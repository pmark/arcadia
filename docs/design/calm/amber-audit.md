---
title: Amber audit, every use in the operator app
status: built, 2026-12-14 (calm slice 1); plans stopped at the operator added 2026-12-29
description: Every place the operator app can draw amber (status `attention`, the `--color-status-attention` token, the badge, Zen's ▲), why it stays or what it became. A test keeps this list complete.
---

# Amber audit: every use in the operator app

**The rule** ([README.md](README.md) §3.1, DESIGN.md §3): amber means *the operator is needed now*. It comes from one rule in `apps/web/src/design/attention.ts`, with two parts:

- `needsYouNow`: a card with options and no answer. That covers a question, a permission, a given-up failure (Retry / Set aside) and a "Start it?" card.
- `stepsNeedingYou`: a plan stopped at the operator's own step. The host lists them (`stoppedAtYou` in `src/loop/operatorSteps.ts`, on each `ProjectSummary` as `yourSteps`): the operator step whose turn has come in a started plan. Not counted: a step in a paused, held ("for now") or back-burner plan or a paused project, a later step, a step whose Focus Board row is parked or done, and a Focus Board step with no plan behind it. A step and an open card about the same task count once, as the card.

The header's badge, Portfolio, Everything and the home screen now share `needCount` (`apps/web/src/views/one.ts`; see README §"One number").

`needsYouCount(cards, steps)` is the number everywhere else. The weather, Zen, the brief and the voice summary count with it, so they say the same number. On Focus itself (issue 3990) the "Needs you" index, its listeners' line, each folded project's count and the since-you-were-away line say it too, and the index lists the stopped plans after the cards; Remote, the switcher and the companion still list cards only.

**Kept by exception:** the merge button (`MergeDock`) is amber when pull requests wait on the operator's merge or archive. That is not a card, but only the operator may merge (agents never do), so it does need him now. Folding merge waits into a card, or dropping the amber, is the operator's call (see "Open" below).

**Kept by this list:** `apps/web/src/design/attention.test.ts` fails when the string `"attention"` appears in a source file not named below, or appears more times than listed, and when a stylesheet rule that paints with `--color-status-attention` has a selector not listed below. `apps/web/src/a11y/calm.test.tsx` draws the whole app with every asking card answered, while drafts, failed tasks, a design with choices, steps that are the operator's and work to merge are all still there, and finds no amber outside the merge button.

## 1. Where `attention` is produced or read (TypeScript)

Counts are occurrences of the literal `"attention"` in the file, as the test counts them.

| File | n | What it does | Needs the operator now? | Verdict |
|---|---|---|---|---|
| `src/contract/operator.ts` | 1 | The `Status` type | — | keep (vocabulary) |
| `src/design/attention.ts` | 1 | The predicate's doc comment | — | keep (the one source) |
| `src/design/brief.ts` | 1 | The brief's rows for plans stopped at the operator; its headline counts them with the cards (`needsYouCount`), and its first item is the first in the host's shared work order | yes | keep (stopped plans) |
| `src/design/digest.ts` | 1 | The digest's "need you" rows (`needsYouNow` cards only); the line's ▲ is amber only when that count is above zero | yes | keep (slice 4) |
| `src/design/status.ts` | 4 | Status list, rollup precedence, `taskStatus("needs-you")`, `boardStepStatus` for a `needs-you` task | yes: a task at `needs-you` always holds an open card | keep |
| `src/design/work.ts` | 1 | `needs-you` work group | yes, same reason | keep |
| `src/design/thread.ts` | 2 | A thread whose `openCardId` is set | yes: an open card | keep |
| `server/serve.ts` | 1 | The ping that says a site's new preview is ready: its push priority, not a colour | — | keep (no amber drawn) |
| `src/components/StatusGlyph.tsx` | 1 | Draws the ▲ | — | keep (the glyph) |
| `src/components/DecisionCardView.tsx` | 1 | An unanswered card of kind `needs-you` | yes | keep |
| `src/components/ThreadCard.tsx` | 1 | A question opened in a room's thread list | yes | keep |
| `src/components/Companion.tsx` | 2 | The companion's asks (filtered by `needsYouNow`) | yes | keep; the filter now uses the predicate |
| `src/components/Switcher.tsx` | 1 | Open cards in the switcher | yes | keep; filter now uses the predicate (was kind-based, missed nothing but could include a card with no options) |
| `src/components/VoiceDock.tsx` | 1 | "Waiting for your yes" on a spoken action | yes: nothing happens until he says yes | keep |
| `src/voice/activity.ts` | 2 | A newly raised open card in the activity feed | yes: fed only open cards | keep |
| `src/components/MergeDock.tsx` | 3 | Merge button and rows for pull requests waiting on the operator | yes, by exception (above) | keep, flagged |
| `src/views/Focus.tsx` | 4 | "Needs you" index of open cards, then each plan stopped at the operator (its row's ▲); the since-you-were-away line's ▲ when the one number is above zero | yes: now `needsYouNow` and `stepsNeedingYou` (was kind-based, cards only) | keep |
| `src/views/Portfolio.tsx` | 2 | Sort order; "Needs you" row (its total in words; tiles carry no badge, their count is in the status line) | yes | keep; the row's cards now use the predicate |
| `src/views/Plans.tsx` | 1 | A plan in state `needs-you` (a task holds an open card) | yes | keep |
| `src/views/Crew.tsx` | 1 | A persona's count turns amber when one of its tasks is at `needs-you` | yes | keep |
| `src/views/One.tsx` | 1 | The one warning beside the box while the operator writes: an urgent request that arrived meanwhile (triage level 1, or a consequence due within 12 hours) | yes: only an open request ranked urgent by the host | keep |
| `src/views/crewGraph.ts` | 1 | Rollup order | — | keep (vocabulary) |
| `server/loopSource.ts` | 2 | Weather and a project's health | yes: any open card or plan stopped at the operator (`needsYouCount`), so a given-up failure card counts too (was `needs-you` only, L6) and so does a plan waiting on the operator's step (L12) | keep |
| `src/fixtures/source.ts` | 2 | The fixtures' weather and project health, same rule as the host | yes | keep |
| `src/views/ambient.ts` | 2 | The room display's urgent projects (a project's health from the host, so `needsYouCount`) and the ▲ beside its "need you" total | yes | keep |
| `src/fixtures/ambient.ts` | 3 | The seeded room-display portfolio: the one urgent place's health, its one open card | yes | keep (fixture) |

## 2. Where amber leaked, and what it became

| # | Where | Was | Now |
|---|---|---|---|
| L1 | `Focus.tsx` `PlansWaiting` | Draft plans: amber ▲ on each row and the section | `waiting` (grey ring with a gap) |
| L2 | `Plans.tsx` `STATE_STATUS.draft`, `DESIGN_STATUS.choosing`, the plan row's amber edge for draft and stuck plans and for designs with choices | amber | `waiting`; the edge only for a plan in state `needs-you` |
| L3 | `NewProject.tsx` | A setup line that couldn't run: amber | `failed` |
| L4 | `Focus.tsx` `WaitingCards` heading | Counted every open `needs-you` or `failed` card | Counts `needsYouNow` cards only |
| L5 | `App.tsx` Focus badge | `needs-you` and `failed` kinds | `needsYouCount` |
| L6 | `server/loopSource.ts`, `fixtures/source.ts` weather and project health | Missed a given-up failure card | `needsYouNow`, so the sky, the badge and the tiles agree |
| L8 | `Focus.tsx` `ProjectSection` folded count | Amber when a step had only *failed* | Amber only when a step is at `needs-you` or the project has an open card; a failed-only count is quiet. Since issue 3990 the count is the project's share of the one number (its open cards and stopped plans) and is drawn only then; failed and working are said in words |
| L9 | `Closeout.tsx` "Partly met" check | amber | `waiting` (the word carries the meaning) |
| L10 | `TaskSession.tsx` transcript line "Asked you a question" | amber, even long after it was answered | `waiting`: it is history; the card it raised carries the amber while open |
| L11 | `zen.ts`, `Zen.tsx`, `Remote.tsx`, `Portfolio.tsx`, `voice/sentences.ts`, `voice/VoiceProvider.tsx`, `Companion.tsx` | Each counted "needs you" by card kind | All use `needsYouNow`: one number everywhere |
| L12 | `App.tsx` badge, weather, `zen.ts`/`Zen.tsx`, `Portfolio.tsx`, `brief.ts`, `voice/sentences.ts` | A plan stopped at the operator's own step counted nowhere: the badge and the brief said nothing while the plan waited | Counted with the open cards (`needsYouCount(cards, steps)`), named with what waits on it, one tap from Portfolio, Zen and the brief |

(L7, the stage's wording when nothing is open, is slice 2's calm stage, not amber.)

## 3. Where amber is painted (stylesheet)

Every rule in `apps/web/src/styles/app.css` whose body uses `--color-status-attention`, by selector. Each is reached only from a use in §1.

| Selector | Drawn when |
|---|---|
| `0%` | The ▲ glyph's one arrival pulse (`@keyframes glyph-arrive`) |
| `.count` | A count with no `data-tone`: only beside a needs-you heading (no longer on Portfolio tiles or its Needs you row) |
| `.card` | A decision card's 4 px edge |
| `.taskbar-seg[data-status="attention"]` | Tasks at `needs-you` in a project's bar |
| `.merge-fab[data-loud]` | Merge button after 4 hours of waiting on the operator |
| `.merge-row[data-stage="ready"]:not([data-owner="arcadia"]), .merge-row[data-stage="stale"]` | A pull request waiting on the operator's merge or archive |
| `.companion-fab[data-urgent]:not([data-open])` | The companion has an ask (`needsYouNow`) |
| `.nav-badge` | Everything's badge, never at zero, and not on the Focus Board |
| `.plan-row[data-need]` | A plan in state `needs-you` |
| `.plan-pill[data-status="attention"]` | Same, in the plan sheet |
| `.crew-count.nav-badge` | A persona with a task at `needs-you` |
| `.zen-amber` | Zen's ▲ when something asks |
| `.thread-row[data-asks] .thread-dot` | A thread holding an open card |
| `.thread-item[data-asks] > .thread-row` | Same |
| `.thread-card` | A question opened in place |
| `.thread-card-star` | Its suggested option |
| `.threads-group-ask` | The ▲ before the "asks" group |
| `.thread-mark-ask` | A thread mark with an open card |
| `.ambient-cue li[data-urgent]` | The room display's "need you" total, when above zero |
| `.ambient-place[data-urgent] > *` | A project on the room display that needs the operator |
| `.ambient-index li[data-urgent]` | Same, in the display's index |

## 4. Not amber, listed so nothing is missed

- `src/loop/notify.ts`, `src/loop/prFlow.ts`, `src/loop/push.ts`: a ping's `kind: "attention"` sets its push priority, not a colour. Pings for cards and for waiting merges keep it.
- The "Needs you" *group word* in `Plans.tsx` still gathers drafts and stuck plans; it is no longer amber anywhere (see Open).

## Open

- Whether waiting merges should become cards (so the predicate covers them) or lose the amber.
- Whether the plan list's "Needs you" group should be renamed for drafts and stuck plans ("To start", "Stuck"), now that none of them is amber.
