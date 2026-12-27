---
title: The rover world
description: What Operator shows first. The whole portfolio as one near-wordless 3D scene. What each thing in it means, where each fact comes from, what it never does, and what is still unproven.
---

# The rover world

The operator, 2026-12-24, on what to see first when coming back after a while:
a scene with little to no text that conveys the whole portfolio in a single
view, where every element is rich with data and trouble is abundantly clear. A
rover broken down, stuck in a crevasse, facing a hill too steep, or too few
rovers and builders. It should become obvious whether to engage at all. There
may be several right next moves, and the operator makes one when they are
ready. An excellent view of the data itself is always needed too.

On 2026-12-27 the operator asked for it to be the first screen, "immediately".
It is what an ordinary visit opens. **Settings → Home on this device → Zen**, or
`?world=0`, goes back to Zen for a browser (`apps/web/src/client/oneScreen.ts`),
and then none of the 3D library loads.

The same day, after trying it: the projects "would be separated. They're really
not at all connected. They shouldn't be in the same space", with "a 10,000 foot
view of the Arcadia Plains", each project with "its own complex of
infrastructure, plans, milestones", easy ways between them, and relationships
shown only for "things that are directly related".

## Two heights

- **High over the plain**: the whole portfolio. Each project is a site of its
  own, hundreds of paces from the next, under its own mark. Sites are drawn
  larger than they are from up here, as on a map.
- **Down at one site**: that project alone, with its base, what its plans are
  building, its trail and its goal, and the other sites' light on the horizon.

A tap on a site, or pinching in, goes down to it. **‹** and **›** beside its name fly to
the next project. Pinching out, a tap on the open plain or **Zoom out** goes back up. A
site's place comes only from its place in the portfolio, so a new project moves
none of the others.

## What each thing means

One pure function decides all of it, for the scene and the words alike:
`worldOf` in `apps/web/src/views/world.ts`.

| In the scene | It means | Read from |
|---|---|---|
| A site, its color and mark | One project, in the portfolio's own order, always in the same place | `portfolio.projects` |
| The base, one part larger each time the number doubles, nine at most | Steps ever finished there | `counts.done` |
| A building in scaffolding, with a crane | A plan that is running | `plans.running` |
| A laid foundation | A plan that is up next (four with the running ones, at most) | `plans.next` |
| Stakes and a white flag | A draft the operator hasn't started, three at most | `plans.toStart` |
| A **gold road** between two sites | One and the same request holds up both. Arcadia's records tie projects together in no other way, so nothing else is drawn as related | a shared cause (`linksOf`) |
| The landmark at the end of its trail | The current goal, under the project's own mark | `statuses[].milestone` |
| A lamp on the trail, lit | A step of that goal, finished | `milestone.done` of `milestone.total` |
| Small robots, six at most beside one rover, and a dark pad at home base for each, eight at most | Agents working now on the projects drawn | `activeTasks` |
| A **gold beam** | Only the operator can help. Every one shines alike; none is said to come first | the one calm screen's own requests (`frontsOf`, `views/one.ts`) |
| A gold beam at home base | It needs the operator and belongs to no one project. A finished change stands there only when no project here owns its repository | the same |
| A **rocket** on a project's pad, under crossed gold searchlights, four at most | A finished change, reviewed and passing its checks, that only the operator can merge | `GET /prs`: ready, owner `operator`, by its repository's project |
| A rocket lifting off | That change was merged, by the operator or by Arcadia. A change that was only closed never launches | `landed`: Arcadia's own merges, and a merge read back from GitHub |
| An obelisk with a ring, five at most, the newest the tallest | A goal the project reached: a plan of its own with every step finished | `plans.finished` |
| A satellite over the site, five at most | A release customers have, in the five weeks the record holds | `GET /releases` |
| A small gold lantern | They chose **Not now** | the same list the one calm screen keeps |
| In a crevasse | It waits for an answer or a step from the operator | a request there |
| At a steep hill, slipping back | The same work has failed three times or more, not counting questions it asked | `tries` |
| Smoke, a wheel off | Something broke | a failure |
| A bubble with a robot in it | Ready, but every agent here is busy or the day's starts are used up | cause `capacity` |
| Panels folded, head down | The operator paused it, or Arcadia's own work is switched off; the words say which | `paused`, or cause `off` |
| At its landmark | Every step of the goal is finished | cause `complete`, or all steps done |
| A trail with no lamps | The project has no current goal | no milestone |
| A dust storm over it | Arcadia can't read this project | `unavailable`, or cause `stale` |
| The whole scene grey, with a line saying why | Arcadia can't be reached, or is checking | the host's reads |

The sky is Arcadia's own (`sky/`); the scene is drawn over it and takes only
its light from it. When the operator comes back after ten minutes or more, each
rover first drives the steps it finished meanwhile; a project whose last plan
finished meanwhile (the host's `finishedAt`, which leaves out bookkeeping plans
such as the board) drives to its landmark. When they answer something
and come back out, the ground closes and the rover drives on.

## Merging, and what lasts

The operator, 2026-12-27: merging "should be handled specifically, and with due
recognition of notable achievements". So a merge is no longer one more beam. A
beam asks a question; a rocket is finished work, waiting for a go.

- A tap on its site names each change. **Review and merge** opens the merge
  sheet over the world, with its own checks. The scene waits under the sheet,
  then flies to each project that got a merge and shows its launch, with what
  was merged in words. What merged while the operator was away lifts off when
  they come back.
- The host notes a merge only when it made it or read it back from GitHub, and
  keeps a week of them (`src/loop/prFlow.ts` `noteLanded`). It asks again after
  a failed read or a restart. It doesn't note who merged, so no report says so.
- Goals and releases stay at the site. One from the last week also gets its own
  report in the tour, right after its project's.
- With reduced motion or **Pause** nothing flies: the words say it, and the
  rocket is gone.

## The weather

The operator, 2026-12-27: the whole atmosphere should be involved, "using clear
skies and dust storms to indicate something useful". One rule: **the weather is
Arcadia's own work, and gold is the operator's.** Something waiting for the
operator never darkens the sky. `airOf` in `world.ts` decides it.

| Over the plain | It means |
|---|---|
| Clear skies, to the horizon | Arcadia could read everything, and nothing has broken down |
| Dust in the air, thicker with each | Projects broke down, are stuck, or can't be read. A dust devil turns beyond each of them, five at most |
| A dust storm | Arcadia can't see: a record behind the scene couldn't be read, or at least half of the projects |

So dust over one project and dust over them all say the same thing. The haze is
the color of the sky's own horizon, and it never hides a gold beam.

## The tour

Left alone, the view goes round a list of short status reports, for as long as
the page is open (`apps/web/src/views/tour.ts`): the whole plain and its
weather; each drawn project in the portfolio's own order, with what is
happening, how far along it is, who is working and when it last finished
something; what Arcadia finished without the operator since the last visit
(the triage record); and the releases that reached customers this week (the
releases record). A report with nothing behind it is left out, and a record that
couldn't be read says so.

- Each stays nine seconds. It waits while a project or the details are open and
  while the page is hidden, and for half a minute after the operator touches
  the scene.
- **‹** and **›** step through it, and **Pause** stops it. With reduced motion it
  never goes by itself; the buttons cut from place to place.
- It isn't announced as it changes. **Details** holds every project at once.

## The list

The operator, 2026-12-27: "a tabular view or a list view that contains all of
the data that the view uses to render the scene", which "should be something
that's a totally usable interface when I don't want to have a graphical view".
**List** puts it in the scene's place, and that choice is kept on the device;
**Rovers** goes back. It also stands in wherever the scene can't be drawn
(`apps/web/src/views/WorldList.tsx`).

- Every fact has its name, what it looks like in the scene, and what the record
  says (`worldRows.ts`). A new thing in the scene that stands for something
  needs its row there first.
- It names every request at a project, each with **Open it** and **Not now**.
  The scene draws them as one.
- A table from 1,200 pixels wide. Narrower, one block for each project, with
  the goal and what waits to merge in view and the rest one tap away.

Panels over the scene let it show through, at a strength that keeps their words
readable; a device set to less transparency gets solid ones.

## The land

Modelled on Arcadia Planitia, which the operator chose: a wide, smooth lava
plain with broad craters floored with ice, ridges carved by the wind, small
cinder cones, and Alba Mons low on the horizon. It says nothing about any
project. Craters and cones keep clear of the sites, and on a phone held upright
the sites spread deeper than wide.

## What it never does

- It never picks one next move for the operator, and never ranks. If better
  triage arrives, it feeds the same request list, and this view needs no change.
- It never looks calm when something couldn't be read: it says so in words.
- It answers nothing. A tap says what is happening there; **Open it** opens
  the one calm screen, with its own Undo, revision checks and confirmations.
- It makes no claim of its own. The scene has room for twelve projects. With
  more, it draws every one that needs the operator now, then what is stuck or
  moving; the details name them all and say how many aren't drawn. What is
  drawn keeps its place for the visit: answering one leaves its rover where it
  stands while the ground closes, and only a new request with no place left
  adds one. Tap areas never overlap, so a tap means one.
- No sound, no flashing, and it moves no control.

## Without the scene

**Details** gives every project in words, grouped by what one would ask first.
At the top are three counts: what needs the operator (each request once, each
finished change once), agents working, and releases that reached customers this
week. Each project has its steps as a bar in its own color. The operator said
they like it as a side panel (2026-12-27), so on a wide window it stands beside
the scene, which moves over; on a phone it covers it, with **Back to the world**.
The same list stands in for the scene where there is no WebGL, where the
library doesn't load or where drawing fails. The page's heading holds the whole
scene in one sentence for a screen reader, and the canvas is hidden from it.
With reduced motion or **Pause** the scene is a still picture of the
same facts. It draws no frames while the page is hidden, and leaving it frees
everything it made.

## Still unproven

It was checked in a desktop browser at phone and desktop sizes, on sample data.
It became the first screen on the operator's word before these were
done, so they are owed now: the operator's own reaction to it on a phone; the four conditions
of [theme-boundary.md §7](theme-boundary.md), including the eight-hour soak and
frame times on real devices; battery use on a phone; and Safari.

Tests: `apps/web/src/views/world.test.ts` (the facts and the weather),
`apps/web/src/views/tour.test.ts` (the reports),
`apps/web/src/world/ground.test.ts` (the land),
`apps/web/src/a11y/world.test.tsx` (the whole app, without WebGL) and
`apps/web/src/bundle3d.test.ts` (3D stays in its own chunk).
