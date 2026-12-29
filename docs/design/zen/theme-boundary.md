---
title: Where a future optional visual theme can attach
description: The theme boundary (REQ-13, Zen launchpad plan revision 2, step zen-theme-boundary). The one place a visual layer attaches today, the smallest rendering inputs and the teardown the base already demonstrates, what such a layer may never own, the tests that hold the line, and the conditions for a future, separately requested rover-theme exploration.
---

# Where a future optional visual theme can attach

**Status:** a design note, 2026-12-21. It builds nothing new for a theme. No 3D,
no plugin loader and no theme marketplace are part of it, and it grants no
authority and changes no gate. Base acceptance is still open
([base-acceptance.md](base-acceptance.md)): until the base passes and the
operator accepts it, the theme question stays closed. This note only records
where a theme could attach, so that later work starts from what the base has
already proved.

**Changed 2026-12-24:** the operator asked for the rover world as the first
thing Operator shows, and, asked whether to allow 3D before accepting the
current screens, chose "Yes, build it switched off". It is built that way:
[rover-world.md](rover-world.md). It isn't a theme in this note's sense but a
view of its own, over the same sky. Sections 1 to 4 still bind the sky and any
theme, and section 7 lists what is owed for the world. On 2026-12-27 the operator asked
for it to be the first screen at once, ahead of those checks.

## 1. The one attachment point

Arcadia has exactly one visual layer today: the sky (`apps/web/src/sky/`). It
mounts in one slot, the Scene, in two places in `apps/web/src/App.tsx`:

- the room display branch (`place.name === "display"`): `<Sky />`, then `<Ambient />`;
- the persistent shell (`Shell`): `<Sky />`, then the views and overlays.

It mounts once and never restarts across places. Its canvases are
`.scene-sky` and `.scene-stars` (`styles/app/020-base.css`): fixed, behind
everything at `--elevation-scene-z`, `pointer-events: none` and
`aria-hidden="true"`. Behind them the page itself paints a static gradient
from `--sky-zenith` to `--sky-horizon`. That gradient is the fallback when the
canvases are missing, disabled or failed.

A future theme would replace or sit beside `<Sky />` in that same slot, and
nowhere else. Views, panels, text, controls, focus and live regions stay
outside it.

## 2. The smallest rendering inputs the base already demonstrates

**What the sky reads today.** Only its surroundings, never Arcadia:

| Input | Where it comes from |
|---|---|
| A surface to publish its colours on | `document.documentElement` (`--night`, `--haze`, `--sky-*`) |
| Two canvases | the Scene slot's refs |
| Viewport size and pixel ratio | `innerWidth`, `innerHeight`, `devicePixelRatio`, on `resize` |
| The clock | `Date.now()`, with the session's first page kept in `sessionStorage` (`sol-start`) |
| Light or dark | `data-scheme` on the surface, else `prefers-color-scheme` |
| Reduced motion | `prefers-reduced-motion` |
| Showing or hidden | `visibilitychange` |
| Scroll | `scrollY` and `sky-scroll.ts`, for star parallax |
| A frozen phase for verification | the URL hash (`FROZEN_PHASES`) |

It makes no request, subscribes to nothing, and receives no project, card,
prompt or worker.

**What a theme could take, if the operator ever asks for one.** The same
surroundings, plus the **privacy-filtered room-display model** that the base
already computes and tests (`ambientModel` in `views/ambient.ts`), passed in
as plain read-only values. Per project, only the following:

| Field | Meaning |
|---|---|
| `code` | the stable anonymous mark, such as `J76` |
| `position` | its fixed place in the portfolio order |
| `status` | the health shown in words beside it |
| `moving`, `urgent`, `paused` | a running step; needs the operator; paused |
| `milestone.done`, `milestone.total` | exact step counts, never a percentage |
| `wins[].id`, `wins[].at` | verified wins with their durable event identity (REQ-10) |

Plus the totals the cue already shows, and the display's own **Private** and
**Pause motion** choices. Titles, slugs, summaries, brands and advance titles
stay out. A theme needs no words: the words stay on the panels, where every
operator can read them, whatever the theme draws. The REQ-11 milestone moment
already shows the shape of this. The view decides when a moment plays (a
durable host claim, one screen, the 30-second window), and decoration only
receives "play this one place now".

## 3. Teardown the base already demonstrates

`mountSky` returns one `dispose` that stops the frame loop and the 250 ms
colour timer, cancels the resize debounce, removes the `resize`,
`hashchange` and `visibilitychange` listeners and both media-query listeners,
and disconnects the `data-scheme` observer. Beyond that:

- **Hidden:** no frames and no timer while the page is hidden. Drawing resumes
  when it shows.
- **Reduced motion:** no animation frames. The timer steps the sun along its
  slow arc and the stars hold still.
- **Failed (this step):** if the canvas cannot be had at mount, or if any
  paint throws later, the sky disposes itself for good, removes its canvases
  and leaves the static gradient. Before this step, a failed mount took the
  whole operator screen down with it.
- **Left:** unmounting releases everything above. Every case leaves the same
  listeners, timers and frames as having no sky at all.

A theme must meet the same contract: one `dispose`, nothing left behind, and
failure that ends quietly in the static fallback.

## 4. What a visual layer may never own

A visual layer is decoration. It owns no scheduling of work, no subscriptions
to live workers or sessions, no raw prompts, no authority, no approvals and no
completion or acceptance logic. It also owns no text, controls, focus, live
regions, ranking or reading order, and no network requests. It takes no
presses (`pointer-events: none`) and is hidden from assistive technology.
Removing it changes nothing the operator can read or do.

## 5. The tests that hold the line

| What | Where |
|---|---|
| REQ-13: one frozen, read-only fixture snapshot with Private on (9 and 24 projects), drawn with the sky visible, disabled, failed at mount and failed on its first frame. Every case gives identical ranking, text, controls, focus order, focused element, DOM and axe result. Pressing **Pause motion** and **Private** gives identical results, and the display makes read calls only. The snapshot is unchanged afterwards. A failed sky leaves exactly what an absent sky does, and every case leaves nothing behind when unmounted | `apps/web/src/a11y/themeBoundary.test.tsx` |
| REQ-13 for approvals: Zen's home and its first ask in each case, with identical words, choices, focus and accessibility; answering the ask produces the identical `answerCard` call | same file |
| The built bundle: `three` is the only 3D package, declared by `apps/web` alone and bundled only in the chunk that the switched-on [rover world](rover-world.md) loads for itself, under a size ceiling. Everywhere else: no 3D module, no 3D model, scene or texture file, and no WebGL, WebGPU, glTF, `THREE.` or `BABYLON.` code | `apps/web/src/bundle3d.test.ts` (builds `apps/web` with its own Vite config into a scratch folder) |

```sh
pnpm exec vitest run apps/web/src/a11y/themeBoundary.test.tsx apps/web/src/bundle3d.test.ts
```

## 6. A future exploration: the rover theme

**Superseded 2026-12-24** by the operator's own request: see
[rover-world.md](rover-world.md), which keeps this table's idea and changes
some of its meanings. What this section said before then is kept as the record.

This was **not planned**. It could be explored only when all three held:

1. the base passes every row of [base-acceptance.md](base-acceptance.md) and
   [room-display.md](room-display.md) on physical devices;
2. the operator has explicitly accepted the base UI and UX; and
3. the operator separately asks for the exploration.

The idea is a calm landscape on Mars drawn in the Scene slot, with the
portfolio's meaning carried by places on that landscape:

| Arcadia | In the theme | Source in the base, as read-only input |
|---|---|---|
| Projects | bases, each at its fixed place | `code`, `position`, `status`, `paused` |
| Agents | little rovers | not in the room-display model today: would need a new, privacy-filtered count per project, read by the view and never by subscribing to workers |
| Sessions | excursions, a rover out and back | not in the model today: same rule as agents |
| Steps | routes between places | `milestone.done`, `milestone.total`, `moving` |
| Blockers | stops on a route | `status` of blocked, failed or needs you, and `urgent` |
| Verified milestones | infrastructure that stays built | `wins` (REQ-10), with the REQ-11 claim deciding any one-time moment |
| Releases that reached customers | rockets, one per release from its product's base | the release record (`src/loop/releases.ts`), read as `GET /releases` (`ReleasesView.weeks`): the same facts the Releases page shows, with no streak or score |

Where the model lacks a field (agents, sessions), the exploration proposes a
pure field in the same snapshot first. The visual layer never reaches for a
live source itself.

## 7. Before adoption could even be considered

Exploration is not adoption. Any theme must show all four of these on the same
devices and in the same runs as the base:

1. **Calm motion.** The only lasting motion stays slow and carries no
   information, as the sky does now. Anything else is still, apart from the
   REQ-11 moment, with its single claim and six seconds. Nothing flashes,
   nothing makes sound, and nothing moves a control.
2. **Equivalent static rendering.** With reduced motion, with **Pause
   motion**, in Private and with the theme off, the operator reads and does
   exactly the same. The REQ-13 test extends to the theme unchanged, with a
   case for each.
3. **Failure fallback.** A theme that cannot load or throws while drawing
   disposes itself and leaves the static gradient, as the sky now does. A
   failed-theme case must sit beside the failed-sky cases.
4. **The same display budget.** The base's eight-hour soak and its measures
   ([base-acceptance.md](base-acceptance.md), "Eight-hour soak"): no added
   requests, retained heap growth within 10%, zero listener and timer growth,
   zero animation frames while hidden, and frame durations no worse than the
   base on the same physical desktop and large tablet. Any 3D dependency or
   rover asset would also need the bundle test changed in the same reviewed
   pull request, with the operator's request cited.
