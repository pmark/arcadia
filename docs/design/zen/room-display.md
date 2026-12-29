---
title: The room display
description: The whole portfolio legible across a room on an always-open screen (REQ-09, Zen launchpad plan revision 2, step zen-ambient-display). What it shows, private mode, its controls, how it is tested, and the device glance test with per-device results.
---

# The room display

`#/display` in the operator app (`apps/web/src/views/Ambient.tsx`, model in
`views/ambient.ts`). Reached from **Projects → Room display**. It is the base
view the operator accepts before any theme design note. It has no 3D.

## What it shows

It draws over Arcadia's existing sky (`sky/`). That sky drifts from daylight
toward stars on its own slow sol. The sky is the only lasting motion, and it carries no
information. The one exception is a milestone moment (below): six seconds, once. Every status shape is drawn still.

- **Stable places.** Projects keep the portfolio's own order. The display never
  sorts them by state, so a project that changes state stays where it was.
- **Stable anonymous marks.** Each project has a letter and two digits, such as
  `J76`. The mark depends only on the set of project slugs. It is the same on
  every device and does not change when states or order change. Letters that
  are easy to confuse from across a room are left out.
- **Up to nine projects.** Each gets a tile with the brand mark, name, anonymous
  mark, state in words and shape, current milestone as exact step counts (for
  example "4 of 7 steps done"), last verified advance (the last finished step
  and when) and heartbeat. The heartbeat is said separately ("Heartbeat 4
  minutes ago, not progress") so activity is never presented as progress. The
  display has no percentages.
- **Ten or more projects.** The display shows one mark per project, with its
  state shape and anonymous mark, on the first screen. A readable index below
  lists every project in the same order. With Private off, each mark and each
  index entry links directly to its project. A button above the index gives its
  exact count. The display never drops projects without saying so.
- **The cue.** A strip at the top always shows exact whole-portfolio totals:
  projects, moving (projects with at least one running step), and need you with
  their anonymous marks. When counts are above zero it also shows failed,
  blocked and paused. Amber appears only for projects whose health is "needs
  you" ([amber audit](../calm/amber-audit.md)).

The display is passive. It does not acknowledge unread work: Zen's
"since you last looked" mark stays unchanged. It mounts no header, companion,
merge button, catch-up control, voice or announcer. It never changes view by
itself and never takes over scrolling. Its words refresh with each portfolio
read and each minute.

During a shared protected focus, the room display shows a quiet placeholder.
An urgent decision or a live product outage adds a cue to check Operator. Project names, the protected
step and decision details stay off the room display, and it has no focus controls.

With Private off, the tiles and index show the latest verified achievement or
**Proof unknown**. Arcadia uses the Vision Board's M0.6 proof
and the later landmarks' confirmed use and operator recognition. Find the
supporting records under **Vision → Arcadia landmarks**. Projects without an
authoritative achievement source show unknown.

The host seeds a baseline on the first readable source snapshot. Later proof
can create one durable recap event per achievement revision. A regression or
withdrawal corrects the next snapshot. Retrying a report or reconnecting uses
the same event identity.

## Milestone moments (REQ-11)

A fresh verified win can be celebrated once, calmly, on one screen
(`views/ambientMoment.ts`; host rules in `src/loop/milestoneMoments.ts`).
The project's place brightens in one slow rise and fall, and a soft light
traces a short arc up into the sky. The whole moment lasts six seconds
(`--motion-duration-moment`). It has no modal, sound, flashing, focus change
or dismissal. The arc is hidden from assistive technology, takes no presses,
and every link and control stays usable throughout.

- **Durable claim first.** A screen asks the host
  (`POST /api/v1/moments/claim`) and plays only after the host has written
  the single claim for that win's event (project, milestone and achievement
  revision, from REQ-10) to `visions/milestone-moments.json`. One claim per
  win, ever: a reload, a host restart, replayed proof or another screen is
  refused, so a claim never replays and never transfers after a disconnect.
- **Which screen.** The paired big screen (`stage` of a pair) may claim at
  once. While it is connected, other screens wait 5 seconds after the win
  before they may claim. Presence on the shared session proves no claim. It
  only delays the others. If the big screen is lost before it claims, another
  eligible visible screen may claim at once.
- **Window.** The opportunity opens at the verified achievement and closes 30
  seconds later. An unknown win, a time that does not parse, a time in the
  future, or a ledger that cannot be read or written leaves the recap only.
- **Eligible screens.** A screen asks only while it is visible, Private is off,
  **Pause motion** is off, the system's reduced motion is off and no answer
  field has focus. If any of those changes during the moment, it stops at once
  and does not resume. A screen that goes hidden after claiming plays nothing,
  and the win does not move to another screen. Reduced motion also turns the
  animation off in CSS.
- **Groups.** Wins within 10 minutes of a claimed win share its one animation.
- **Recap.** Every current win appears exactly once in **Recap: verified
  milestones** below the first screen, newest first. Wins within 10 minutes of
  each other are grouped. Private names marks only ("Project J76 reached a
  verified milestone on ..."). The recap has no live region, so nothing is
  announced, again or at all.

## Private mode

**Private** hides every project name, slug, summary, milestone title, advance
title and link on screen and in the accessibility tree. The tab title is
"Arcadia display". Projects read as "Project J76: Needs you". The only live
region is the controls' own note, which never names a project. The choice is
kept on that device (`localStorage` `arcadia.display.private`).

To go to a project from a private screen, use the private control device (for
example the operator's phone): open the room display without Private, or its
index, and tap the same mark.

## Controls

The controls are documented for the operator in START_HERE.md under "The room
display". They are **Full screen** (entered and left only by choice, with
**Edge to edge** as the fallback where full screen is missing or refused),
**Keep awake** (shown only where supported; held only while on and the page is
showing; released when hidden and requested again when shown), **Private** and
**Leave**. After 8 seconds without input they dim to a quarter opacity. Touch,
pointer, keys or focus bring them back, and they never dim while one of them has
focus. They stay in the accessibility tree throughout.

## Seeded portfolios

A fixture preview can stand in a seeded portfolio of any size, entirely in the
browser: `?source=fixtures&projects=<n>&seed=<seed>&urgent=<place>#/display`
(`apps/web/src/fixtures/ambient.ts`). The same count, seed and urgent place
always give the same projects and states. Only the times are relative to the
moment of loading. The glance test uses seed **2612**, with the only urgent
project at place **97** of 100.

## Automated evidence

| What | Where |
|---|---|
| Model: stable unique marks independent of order, source order kept, exact totals, layouts for 0/1/9/24/100, advance vs heartbeat, no percentages | `apps/web/src/a11y/roomDisplay.test.tsx` "the model" |
| Display: every place with direct access, named-tile content, index for 24 and 100, no chrome, axe clean (0/1/9/24/100) | same file, "the display" |
| Private: no title, slug, summary or advance title in text, labels, titles or hrefs; no project links; neutral tab title; axe clean (0/1/9/24/100) | same file |
| Urgent at place 97 of 100: one urgent place, cue names its mark and the exact moving count | same file |
| Passive: no "seen" write, no view change, no companion or catch-up after ten minutes | same file |
| Controls: full screen by choice, edge-to-edge fallback (missing and refused), keep-awake gating on support, request and visibility, idle recede and return on pointer, touch, keys and focus, Private by choice | same file, "the controls" |
| Real Chromium at 1024×768, 768×1024, 1440×900, 1920×1080 in light and dark, 0/1/9/24/100 projects. Every place is whole on the first screen with no sideways scroll; up to nine have no scrolling; 24 and 100 have a full index. Screenshots go to `test-results/room-display/` | `tests/e2e/room-display.ts`, registered by `tests/e2e/zen-phone-launchpad.spec.ts` |
| Real Chromium full-screen entry and exit by choice, refused full screen falling back to edge to edge, and no keep-awake before it is chosen | same spec |
| Primary control stays still and nothing on the display animates while the sky runs, in normal and reduced motion | same spec |
| At 200% zoom (512×384 CSS px), 9 and 24 projects stay in reading order, have no sideways scroll, and follow keyboard order | same spec |
| Moments, host: one durable claim per win under racing screens, reload, host restart and replayed proof; 30-second expiry; uncertain times; the paired big screen first, presence proves no claim, losing it before playback, no transfer after disconnect; one animation per 10-minute group; unreadable and unwritable ledger | `tests/milestone-moments.test.ts` (fake clock) |
| Moments over real REQ-10 win events: grant, refusal of replays and other screens, a win seen after 30 seconds, one recap entry | `tests/vision-trace.test.ts` "REQ-11 milestone moments" |
| Pairing and presence come from the host, never the screen | `apps/web/server/moments.test.ts` |
| Moments, display: one place brightens with a decorative arc for at most six seconds, no dialog, media, focus change or new live region; no replay on reload; zero motion and no claim with motion paused, reduced motion, a focused answer, Private or a hidden screen; hidden after claiming plays nothing; stops for good mid-moment; storage off; one recap group with every win; Private recap by mark | `apps/web/src/a11y/milestoneMoments.test.tsx` (fake clock) |

## Device glance test (physical, operator)

The automated tests cannot prove this part. The criterion stays open until each
row below has a recorded result. Record **pass**, **fail** or **untested** per
device, with the date and device.

**Set up** on the room device (desktop or tablet), on the host's address or a
fixture preview:

1. Open `?source=fixtures&projects=100&seed=2612&urgent=97#/display`. Press
   **Full screen** (or use **Edge to edge**). Leave it alone until the controls
   dim.
2. For nine projects, use `projects=9&seed=2612&urgent=9`.

**Five-second glance (each count, each device):** stand where the screen is
read from the room. Look for five seconds without scrolling or touching. Then
say:

- which project needs you, by its anonymous mark (for example "J76"), and
- exactly how many projects are moving.

It passes when both answers match the cue and the urgent place. In Private,
give the mark only and never a name. Then, **separately on the private control
device** (your phone), open the same preview without Private and reach that
project in one deliberate action (tap its mark or index entry).

**While the sky moves**, check that the totals match, each mark opens its
project with Private off, and **Full screen** stays in one place.

**Repeat** with Private on, with reduced motion on (system setting), using only
the keyboard (Tab through the controls and places), and at 200% browser zoom.

| Device | Count | Normal | Private | Reduced motion | Keyboard | 200% zoom | Control-device reach | Date |
|---|---|---|---|---|---|---|---|---|
| Desktop (physical) | 9 | untested | untested | untested | untested | untested | untested | — |
| Desktop (physical) | 100 | untested | untested | untested | untested | untested | untested | — |
| Tablet (physical) | 9 | untested | untested | untested | untested | untested | untested | — |
| Tablet (physical) | 100 | untested | untested | untested | untested | untested | untested | — |
| Phone (control device) | — | — | — | — | — | — | untested | — |

Missing evidence keeps acceptance open. Update this table with results. Do not
write a pass from automated tests.

### Milestone moment device check (physical, operator)

Automated tests cannot judge how calm the moment feels across a room. Record
**pass**, **fail** or **untested** with the date. With the room display open
on the big screen (paired) and on a second device, record a verified win on
the host. Check that only the big screen plays it, the moment reads as calm,
and both screens list the win in the recap. Repeat with the big screen's page
hidden, which should play on the second device, and with reduced motion,
which should play nowhere.

| Device | Plays once, calm | Only one screen | Hidden big screen gives way | Reduced motion still | Recap entry | Date |
|---|---|---|---|---|---|---|
| Desktop or TV (paired big screen) | untested | untested | untested | untested | untested | — |
| Tablet | untested | untested | untested | untested | untested | — |
| Phone | untested | untested | untested | untested | untested | — |
