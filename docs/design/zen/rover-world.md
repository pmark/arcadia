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

A tap on a site, or pinching in, goes down to it. **Zoom out**, always
in the same corner, pinching out and Escape go back up, whatever is on: a
question, a tour stop or a launch (the operator, 2026-12-27: "I need a way to
zoom out to the portfolio overview at any time, including during rocket
launches"). The view then stays up there: launches go on, every rocket is seen
from above, only something urgent is asked, and nothing takes the view back down.
**Go back down** returns to what was in front; a tap on a site goes there. A
site's place comes only from its place in the portfolio, so a new project moves
none of the others.

## Getting around

A project is seen as **its base, its rover, then each of its robots**, one robot
for each session under way (`views/spots.ts`). A visit goes through them by
itself, and so does the tour. It waits at the rover while something is asked
there, so the question comes after the base has been seen.

One row (`components/WorldNav.tsx`) holds the way: back, the stops of this
project, on, and the number of robots. The arrow keys do the same. A step of the
operator's own ends the visit's own pace. The number opens every session under
way, by project; a tap flies to that robot, and from there back and on go from
robot to robot across all projects. Tapping a robot in the scene goes to it too.

All robots are the same robot. A named agent's carries that agent's **insignia**
on its antenna, turned to whoever is watching (the operator, 2026-12-31: "minor
distinctions based on their insignias"). Its stop in the row and its line in the
list show the same one. All three are drawn from `design/insignia.ts`. A session
that is none of the named agents keeps a plain light, as do counted robots.

Each stop says its name and one line. **More** opens the facts, and only then the
link to the session, the task or the project. While it is open nothing moves on.

- What only waits for a merge has no robot. A session that has gone quiet says so
  and is never called working.
- A session opened by hand is there when Arcadia is allowed to see it. One in no
  project here is listed, not drawn. When Arcadia can't see every coding agent,
  the list says there may be more.
- An older host only counts its agents: the robots are drawn without names.
- The scene has room for twelve robots at one site, always with the one you are
  looking at; the list has them all.

## Why it matters, and how long it takes

The plan "Every request says what it holds up and how long it takes" asked
that the rover world's reports, too, give a true reason to act and the minutes
it takes. So a rover that needs the operator says, after its request, what
waits on it by name and its minutes: "“Run the release test” waits on it. It
takes about 10 minutes." The question over the scene says it under its own
line, the rover's report in the tour and a visit's stop say it after the
request, and the list says it under each request (`whyFor` in
`views/world.ts`).

- These are the facts Project, Focus and Zen read: the shared order's
  `waitsOn` and `effort` for that request (`src/loop/workSnapshot.ts`), named
  by the same words (`src/loop/requestWords.ts`). Nothing new is worked out
  here.
- With no record it says nothing: no "unknown", no "nothing waits". Where the
  plans behind it disagree it says nothing too.
- Three names at most; a name too technical to show is only counted ("and 1
  more"). A shared cause names what waits on any of its requests, and gives
  minutes only when it holds one.
- It adds no panel, no button and no ranking: the same words go where the
  request's own words already are.

## Three things

The operator, 2026-12-27: "reduce the actions that I need to perform down to 2,
possibly 3 things. That's it. Just very tiny." It should be managed "without
thinking about it", because each decision "is presented in such a clear way.
This is not a power user interface."

So over the scene there is one decision at a time, with at most three things to
press (`views/decision.ts`, `views/Decide.tsx`):

1. **The yes**, in its own words, such as **Renew it**. It is only ever what
   Arcadia recommends, a permission's own yes, or the one answer there is. A
   real choice between things, a step or a repair says **Show me** instead and
   opens the one calm screen on it.
2. **Not now.** Nothing is answered. It also ends the asking: no other question
   comes up until the operator presses **I'm ready**, taps a site that has one,
   or comes back after time away. Something urgent still comes. A worker's
   permission has its own no here instead, and Not now moves behind the third.
3. **Something else**: the other answers, the list,
   keeping the rovers still, Catch me up and the rest of Arcadia.

**Say anything**, the message box, stays at the bottom of the list and the
rovers, one line until it is used (`views/SayBar.tsx`). A screen's name opens
that screen (`contract/screens.ts`). Otherwise it sends a message that
names one project to that project. If the words name several projects or none,
the box keeps the words and asks where they go. Each **Send to** button names
its project before sending. The same rule applies to new words in the box
beside an open request.

- Before a yes that costs money, reaches other people or can't be undone, one
  line says so from the card's own facts. A card without such facts whose words
  suggest it says that Arcadia can't tell. That one, and any the card itself
  marks as always deliberate, is asked twice. The answers behind **Something
  else** follow the same rule, each with its own warning.
- Every answer waits a moment with **Undo**, as on the one calm screen. An
  answer given on the one calm screen keeps its Undo when the operator goes
  back to the rovers before it is sent: it stands in front there, in the
  scene or the list, until it is sent, undone or fails (`views/World.tsx`,
  `client/answerSoon.ts` `usePendingKeys`).
- **Not now** lasts on this device (localStorage), also after the app is
  closed. A read that leaves a put-off request out doesn't end it: only a
  second, different full read in a row without it does, and a read that says
  a record behind the order couldn't be read counts for nothing
  (`views/oneFacts.ts` `pruneLater`).
- On the one calm screen, words written about something (a task, a request, a
  step, or its project) that is gone when they are read back stay in the box.
  Nothing is sent until the operator chooses a project for them, even where
  Arcadia could work one out (`views/One.tsx` `useSubjectGone`).
- Which question comes first is the request list's order, so better triage
  changes it with no change here.

## The base

The operator, 2026-12-27: each base should "reflect the level of development":
very basic for a new project, more for one with "lots of modules or systems".
"Basically just a complexity measure for the project."

- Arcadia's own records can't say it: they miss what a project had before
  Arcadia worked on it. So the host counts the separate parts of the code git
  tracks in the project's folder, and the files in each
  (`apps/web/server/projectSize.ts`). It reads file names, never contents, in
  the background, and again after a quarter of an hour. A failed read keeps
  the last size and can retry after 30 seconds. Sizes expire after an hour
  unused, with a cleanup pass at most every 30 seconds while the app is polling.
  Tests, documents, generated files and other
  people's code are left out.
- One building is one part, taller for a bigger one, 24 at most. The middle is
  a tent, then a dome that grows: camp, outpost, station, settlement, city.
  The step is decided by all parts together, each doubling in files counting as
  much as the last (`baseOf` in `world.ts`), so many systems weigh more than one
  long pile of files.
- Until it is measured, or where git can't say, the base goes by finished steps
  and the list says so. A project that can't be read keeps its base.
- The host measures after it starts, so for a while it knows no size. The
  2026-12-28 check of the real projects found the finished-step guess a stage
  or two low for all seven, so every base jumped once the measure came in. Each
  device therefore keeps the last measure it saw, file counts only, and a base
  keeps that look until the host measures again (`client/knownSizes.ts`). Only
  a device that has never seen a measure guesses from the steps.
- A project with more than 24 parts draws its 24 biggest; the list gives the
  whole count. The same check found two real projects over it.
- Goals reached and releases have their own places, so they aren't counted here.

## Nobody's trouble

The operator, 2026-12-27, about a smoking rover that said only "It broke down":
"This rover is broken without a way to resolve it." So nothing looks like
trouble without saying who has it (`views/one.ts` `withStopped`,
`src/loop/trouble.ts`):

- **Arcadia has it.** The words say what it does next, when, and that it asks
  only if that doesn't work. The time is the loop's own (`recovery.ts`).
- **The operator has it.** It is a question like any other.
- **Nobody has it.** It becomes a question: **Try again** puts one fresh agent
  on it, inside every limit a start by hand has, and a refusal leaves it asked.
  Where another try can't help, it says so, and **Show me** opens it.
- Work set aside on purpose, or accepted as it is, is no trouble and looks like
  none.
- A change that didn't launch says who has it now, from the pull request's own
  record, with **Try again** or **Fix it** where nobody does.
- What Arcadia can't read, it keeps trying to read. A saved file that is damaged
  doesn't mend itself, and nothing here repairs one yet.

## Launches

The operator, 2026-12-27: merging should be "extremely clear, fun and fast"; "I
almost always want to merge all that are ready"; "they actually launch only when
the merge is confirmed"; and why not "just reuse the exact UI" of Operator's own
merge button. Here it is called **Launch**, because that is what it looks
like; the list says that a launch is a merge. So that button and its list (`components/MergeDock.tsx`) stand
here too, whenever a finished change waits for the operator, and **Launch all** is
one press.

- The press closes the list and starts the sequence (`client/launches.ts`).
  Merges go to GitHub one after another, each pinned to the version that was
  reviewed. Closing or leaving the view neither stops nor repeats one.
- A rocket counts down with a slow white lamp and steam while its merge is under
  way. It lifts off only when the host lists it as merged.
- One GitHub refuses stays down, leaning, with a red lamp. One with no answer
  yet has a blue lamp. After the last launch the view says which didn't go, and
  why, in words.
- The view flies to the next rocket and stays eight seconds with each launch, so
  it never jumps however fast the answers come. **Zoom out** shows every
  launch from above at once.

## Sound

The operator prefers to hear Arcadia, and a child can't read the question. On a
phone or tablet one speaker button stands beside **Zoom out**. Sound is off until
it is pressed; then each question, each launch and whatever went wrong is spoken
by itself, once, and one tap silences it at once.

- It is spoken in the host's own voice, or the device's after eight seconds.
  What a visit says comes often, so the device's voice says that.
- A visit moves on only once its words are spoken.
- Only the device it was turned on for speaks. A desk shows no speaker button,
  so a computer's speakers stay quiet.
- The tour isn't read out: it never ends.
- It stops with the page hidden, the controls cleared, a sheet open or a recap
  playing. Speaking unasked is otherwise for interrupts only (UX-VISION); here
  the operator asked, by turning it on.

`client/aloud.ts` does it.

## The glass over the merge button

The operator, 2026-12-27: until it is time to merge, the button is disabled under
glass "with a sheen", and a tap turns the glass into "a little LCD screen that
tells you what's going on".

- It shows when nothing is ready yet and a change is coming whose merge will be
  the operator's (`forOperator`, from the same rules that decide the merge).
  What Arcadia merges itself never shows here.
- The screen says what is happening, who has it, and three lights: Tests, Second
  look, Your turn. It gives no time, because nothing on record knows one.
  Where the title or reason needs technical words, **Details** opens the original text.
- Where nobody is on a fix, it offers **Fix it**. After a second look that failed
  it offers **Try again**.
- The glass lifts by itself when the change is ready.
- A hold counts only when it is on record: make the pull request a draft and put
  "on hold" in its title. Then the glass says so, and Arcadia neither marks it
  ready nor merges it. A hold said only in a chat reaches nobody.

`views/cover.ts` decides all of it.

## The launch list

The bar is a five-year-old, so the list behind **Launch** holds only what is
ready: one press for all of it, or one each. A row says whose it is, what it is
and, in a few plain words, why it's the operator's to launch
(`views/launchWords.ts`). Pull request numbers, commits, checks and everything
not ready yet are behind **Details**, which is Operator's own full list.
**See old changes** opens that full list directly so the operator can review an
old change or close it and keep the work behind it. The list has a row for it,
**Decide what to do with**, under the finished changes, and names each change once.

## What each thing means

One pure function decides all of it, for the scene and the words alike:
`worldOf` in `apps/web/src/views/world.ts`.

| In the scene | It means | Read from |
|---|---|---|
| A site, its color and mark | One project, in the portfolio's own order, always in the same place | `portfolio.projects` |
| The base, from a tent to a city, with a building for each part of the code | How developed the project is ("The base") | `size` |
| A building in scaffolding, with a crane | A plan that is running | `plans.running` |
| A laid foundation | A plan that is up next (four with the running ones, at most) | `plans.next` |
| Stakes and a white flag | A draft the operator hasn't started, three at most | `plans.toStart` |
| A **gold road** between two sites | One and the same request holds up both. Arcadia's records tie projects together in no other way, so nothing else is drawn as related | a shared cause (`linksOf`) |
| The landmark at the end of its trail | The current goal, under the project's own mark | `statuses[].milestone` |
| A lamp on the trail, lit | A step of that goal, finished | `milestone.done` of `milestone.total` |
| Small robots, twelve at most beside one rover (six where the host only counts them), and a dark pad at home base for each, eight at most | Agents working now on the projects drawn | `activeTasks` |
| A **gold beam** | Only the operator can help. Every one shines alike; none is said to come first | the one calm screen's own requests (`frontsOf`, `views/one.ts`) |
| A gold beam at home base | It needs the operator and belongs to no one project. A finished change stands there only when no project here owns its repository | the same |
| A **rocket** on a project's pad, under crossed gold searchlights, four at most | A finished change, reviewed and passing its checks, that only the operator can merge | `GET /prs`: ready, owner `operator`, by its repository's project |
| A rocket lifting off | That change was merged, by the operator or by Arcadia. A change that was only closed never launches | `landed`: Arcadia's own merges, and a merge read back from GitHub |
| An obelisk with a ring, five at most, the newest the tallest | A goal the project reached: a plan of its own with every step finished | `plans.finished` |
| A satellite over the site, five at most | A release customers have, in the five weeks the record holds | `GET /releases` |
| A small gold lantern | They chose **Not now** | the same list the one calm screen keeps |
| In a crevasse | It waits for an answer or a step from the operator | a request there |
| At a steep hill, slipping back | The same work has failed three times or more, not counting questions it asked | `tries` |
| Tilted, a wheel off | Something stopped or broke; the words say who has it | `troubles`, a failure's request, or an agent gone quiet |
| A bubble with a robot in it | Ready, but every agent here is busy or the day's starts are used up | cause `capacity` |
| Panels folded, head down | The operator paused it, or Arcadia's own work is switched off; the words say which | `paused`, or cause `off` |
| At its landmark | Every step of the goal is finished | cause `complete`, or all steps done |
| A trail with no lamps | The project has no current goal | no milestone |
| Its sign faded, from above | Arcadia can't read this project | `unavailable`, or cause `stale` |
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

- The operator's own merges launch as "Launches" says. What merged while they
  were away lifts off when they come back.
- The host notes a merge only when it made it or read it back from GitHub, and
  keeps a week of them, at most the newest 40 (`src/loop/prFlow.ts`
  `noteLanded`), so only those can lift off on a return. It asks again after
  a failed read or a restart. It doesn't note who merged, so no report says so.
- A merge pressed anywhere, the scene's button, the sheet or the one calm
  screen, shows on every screen at once, also on one opened after it, and in
  the app's other tabs on the same device (`client/prFlow.ts` `tellAll`).
- Goals and releases stay at the site. One from the last week also gets its own
  report in the tour, right after its project's.
- With reduced motion or the rovers kept still, nothing flies: the words say it, and the
  rocket is gone.

## The weather

**Off since 2026-12-27.** The operator: "The dark dust just looks weird. Let's
disable the dust feature entirely for now." `DUST_ON` in `world.ts` is false, so
no haze, storm, dust devil, smoke or wheel dust is drawn. The first tour report
and the list still say the same facts in words, and what needs the operator is
still gold. The rest of this section is how it works when it is on.

The operator, 2026-12-27: the whole atmosphere should be involved, "using clear
skies and dust storms to indicate something useful". One rule: **the weather is
Arcadia's own work, and gold is the operator's.** Something waiting for the
operator never darkens the sky. `airOf` in `world.ts` decides it.

| Over the plain | It means |
|---|---|
| Clear skies, to the horizon | Arcadia could read everything, and nothing has broken down |
| Dust in the air, thicker with each | Projects where work stopped, or that can't be read. A dust devil turns beyond each of them, five at most |
| A dust storm | Arcadia can't see: a record behind the scene couldn't be read, or at least half of the projects |

So dust over one project and dust over them all say the same thing. The haze is
the color of the sky's own horizon, and it never hides a gold beam. The words
name each project the dust is about, and who has each: "Garden and Shed broke
down or are stuck. Arcadia has Garden in hand, and asks you about Shed."

## The tour

Left alone, the view goes round a list of short status reports, for as long as
the page is open (`apps/web/src/views/tour.ts`).

It opens over the whole plain with what finished since the last visit, then
what needs the operator, each by its project's name (the operator's plan,
2026-12-28: "After time away, the first thing told is what finished and what
needs the operator, by project name"):

- What Arcadia finished without the operator, from the triage record, counted
  at each project: "Since 7:02 AM, Arcadia finished 5 things without you: 1 at
  Garden, 2 at Shed and 2 more." Each thing counts once, at the first project it
  names; what names none here, or the record didn't list, is "more". A record
  that couldn't be read says so, never zero.
- Goals reached since then, and changes merged, each at its project.
- Then each project that needs the operator, by name, and finished changes
  with the projects they stand at. After **Not now**, or from above, the same
  names come as "has something for you when you're ready", so nothing is asked.
- Its quieter line is the weather in words, also by project name.

The page's heading says the same names. Then: each drawn project in the portfolio's own order, with what is
happening, how far along it is, who is working and when it last finished
something; a few of the things Arcadia finished without the operator, by
name (the triage record); and the releases that reached customers this week (the
releases record). A report with nothing behind it is left out, and a record that
couldn't be read says so.

- Each stays nine seconds. It waits while a question is asked, a project is open or
  the page is hidden, and for half a minute after the operator touches
  the scene.
- **Keep the rovers still**, behind **Something else**, stops it. With reduced
  motion it never goes by itself.
- It isn't announced as it changes. The list holds every project at once.

## Nothing in the way

The operator, 2026-12-27: the controls "block the scene and there's no way to
get rid of them. I feel like I should be able to tap the scene in order to hide
them". A tap on open ground, or on the site the view is already at, hides every
control and panel, the header too. The next tap brings them back. The device
keeps the choice, and the tour goes on meanwhile. Going down to a site keeps the
scene clear. Two things still show: the merge sheet, and the line that Arcadia
can't be reached. Escape, or a button that appears for a keyboard or a screen
reader, brings the controls back too.

## The list

The operator, 2026-12-27: "a tabular view or a list view that contains all of
the data that the view uses to render the scene", which "should be something
that's a totally usable interface when I don't want to have a graphical view".
**Everything in a list**, behind **Something else**, puts it in the scene's
place, and that choice is kept on the device; **Back to the rovers** goes back.
The list leaves **Something else** out: each place behind it has its own way
there, and **See everything** opens the one list across every project. It also stands in wherever the scene can't be drawn
(`apps/web/src/views/WorldList.tsx`).

- Every fact has its name, what it looks like in the scene, and what the record
  says (`worldRows.ts`). A new thing in the scene that stands for something
  needs its row there first.
- It opens with the operator's next best step
  ([next-step](../next-step/README.md), "Where Operator opens"): pmark,
  2027-01-01, "We can do better. Where is the new stuff?"
- It names every request at a project. The scene draws them as one.
- **Your projects** is one card with a row for each project, those that need the
  operator first: its logo and name, one line (how many things are for the
  operator, or what it is doing), and a thin bar for the steps of its goal. The
  row opens to its requests, two and then "3 more", each a row that opens it,
  where it is answered or put off; then the way into the project, and **How it's
  going** with every other fact. Each request is said once: the titles wait
  behind the row, because the next best step is already on top.
- From 1,200 pixels wide, **Show as a table** in the last card sets the same
  facts out as a table, with **Open it** and **Not now** on each request.
- Nothing lies over it except what the operator just set going, or what went
  wrong with it. What merged meanwhile is a line in its last card, **Everything
  else**, with the counts, and **Back to the rovers**.

Panels over the scene let it show through, at a strength that keeps their words
readable; a device set to less transparency gets solid ones.

## The land

Modelled on Arcadia Planitia, which the operator chose: a wide, smooth lava
plain with broad craters floored with ice, ridges carved by the wind, small
cinder cones, and Alba Mons low on the horizon. It says nothing about any
project. Craters and cones keep clear of the sites, and on a phone held upright
the sites spread deeper than wide.

## What it never does

- The scene never picks one next move for the operator, and never ranks; only
  the list names one, as an offer with another a tap away. If better
  triage arrives, it feeds the same request list, and this view needs no change.
- It never looks calm when something couldn't be read: it says so in words.
- It guesses no answer. Where Arcadia recommends nothing it says **Show me**,
  and every answer keeps the one calm screen's Undo, revision checks and
  confirmations.
- It makes no claim of its own. The scene has room for twelve projects. With
  more, it draws every one that needs the operator now, then what is stuck or
  moving; the list names them all and say how many aren't drawn. What is
  drawn keeps its place for the visit: answering one leaves its rover where it
  stands while the ground closes, and only a new request with no place left
  adds one. Tap areas never overlap, so a tap means one.
- No sound, no flashing, and it moves no control.

## Without the scene

The list stands in for the scene where there is no WebGL, where the library
doesn't load or where drawing fails. Each request in it opens where it is
answered. Its last card counts what needs the operator (each request once, each finished
change once), agents working, and releases that reached customers this week. The
page's heading holds the whole scene in one sentence for a screen reader, and
the canvas is hidden from it. With reduced motion or the rovers kept still, the
scene is a still picture of the same facts. It draws no frames while the page is
hidden, and leaving it frees everything it made.

## Still unproven

It was checked in a desktop browser at phone and desktop sizes, on sample data.
It became the first screen on the operator's word before these were
done, so they are owed now: the operator's own reaction to it on a phone; the four conditions
of [theme-boundary.md §7](theme-boundary.md), including the eight-hour soak and
frame times on real devices; battery use on a phone; and Safari.

Tests: `apps/web/src/views/world.test.ts` (the facts and the weather),
`apps/web/src/views/tour.test.ts` (the reports),
`apps/web/src/world/ground.test.ts` (the land),
`apps/web/src/a11y/world.test.tsx` (the whole app, without WebGL),
`apps/web/src/bundle3d.test.ts` (3D stays in its own chunk) and
`apps/web/scripts/check-world-facts.ts` (why a request matters and its
minutes, in Chromium at 390 and 1440 pixels on scratch host records).
