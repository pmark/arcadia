# Zen base acceptance

Base acceptance is open. This record covers REQ-12, the REQ-14 replay and the two
REQ-09 device trials. Use the [room display procedure](room-display.md) for the
glance test and [MIDI Opener walk-away proof](../zen-walk-away-proof.md) for the
journey and evidence. Compare the original launchpad at
`15a0c550ab6e4f9d05b06dab57dff90bdc11b634` (includes #3760, #3762 and #3763)
with the exact revision under test. The original and prepared MIDI paths in
REQ-14 are a separate comparison from original and revised app builds.

## Physical QA

1. Record the device model, OS, browser version, exact build SHA, power mode,
   display size, date and evidence links. Open the build on an approved test
   host. For iPhone QA record the HTTPS Tailnet address after verifying that it
   serves the intended build and the Zen, Project and Focus routes.
2. Start on Zen with ready MIDI work in the scratch host. Visit the MIDI
   Project and Full view (Focus) and compare the recommendation and revision.
   Begin the checklist on iPhone, record one finished part, then disconnect.
   While the phone is offline, change the next item's owner or prerequisite
   on the scratch host. On reconnect wait for the same current recommendation
   across the three views. Verify the checked part, evidence and any unsent
   text survived. Replay a deliberately stale confirmation through the
   scratch fixture and verify refusal, zero duplicate jobs and no extra accepted write.
3. Repeat after backgrounding, sleep, low-power or battery-restricted mode,
   and rotation in both directions. Record checks per device. Verify Zen
   does not say “All calm” while the host is missing. Verify Keep awake
   refusal leaves display controls usable. Use Full view and return to Zen.
4. Navigate by keyboard through Full view, the recommended step and the room
   display. Check voice with speech unavailable or microphone permission
   declined, using typed input to finish the interaction. Enable system
   reduced motion and check that the display remains legible and still.
5. Run the two REQ-09 trials separately per device and build. On the same
   verified host use `?source=fixtures&projects=9&seed=2612&urgent=9#/display`
   for nine and `?source=fixtures&projects=100&seed=2612&urgent=97#/display`
   for position 97. Record each five-second answer, expected mark and moving
   count, and whether one deliberate tap opened the urgent project. Repeat in
   Private where the display should identify the project by mark alone.

## Eight-hour soak and human timing

1. Run eight elapsed hours in full screen on a physical desktop and a physical
   large tablet, for both revisions. Use the same seed, orientation, motion
   setting, power mode and testing intervals on both builds. For repeatable
   traffic and frame samples use the same fixed workload at each measurement
   point (the two seeded portfolios, full-screen entry, and one background
   and return). Record fixture measurements separately from the connected
   host's actual update traffic. During the connected run include one actual
   uninterrupted hour of inactivity, followed by the same REQ-14 replay.
2. After warmup and again at the end, record CPU, memory and retained heap
   where available using the OS process monitor and browser tooling. Use
   equal-duration samples. Record request counts and transferred bytes by
   endpoint, frame durations, active listeners and timers, and the glance
   results. Inspect a settled hidden interval for zero animation frames.
   Compare retained heap after collection under the same workload
   (`100 × (end − warm) / warm`, limit 10%) and require zero listener and
   timer growth. Mark unavailable measurements explicitly and link the
   traces or source used for each figure.
3. For each MIDI path record a ready timestamp and the timestamp of the first
   confirmed permitted step that advances the chosen work. Log start and end
   of each active interaction interval, pausing for passive display, sleep
   and host waits. Divide summed active minutes by confirmed resolved blockers.
   Record an unresolved blocker separately with its active intervals and no
   saving. Count every intentional input, including confirmations and physical
   setup. Retain the same listening evidence in both paths.
4. Log duplicate prompts, stale requests, unsolicited nonessential notices and
   interruptions with no permitted action as four avoidable-event counts.
   Require at least one fewer setup action, zero passive acknowledgments,
   zero duplicate jobs and no increase in avoidable interruption count.

| Physical device | Original build | Revised build | 9 projects | Position 97 | Voice, keyboard, reduced motion | Soak and timing | Observations / evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| iPhone | untested | untested | untested | untested | untested | timing untested | Tailnet candidate and phone evidence pending |
| Large tablet | untested | untested | untested | untested | untested | untested | physical device and measurements pending |
| Desktop | untested | untested | untested | untested | untested | untested | full-screen device run and measurements pending |

Copy the row per build and record pass, fail or untested, with the baseline
measurement, revised measurement, observation and evidence link for each trial.
Keep the base open wherever physical evidence is missing or a requirement
fails. Record the operator's explicit base UI and UX acceptance before opening
the theme question. No 3D is part of this work; the
[rover world](rover-world.md), asked for separately, became the first screen on 2026-12-27.

## Automated checks

- `pnpm exec vitest run apps/web/src/a11y/zenLaunchpad.test.tsx apps/web/src/a11y/roomDisplay.test.tsx apps/web/src/a11y/milestoneMoments.test.tsx apps/web/src/views/zenFlows.test.ts`
  exercises the delayed response, twenty reconnects, a simulated clock jump,
  backgrounding, wake-lock denial, viewport rotation, the Full view fallback
  and the separate room display model cases.
- `pnpm exec vitest run apps/web/src/a11y/themeBoundary.test.tsx apps/web/src/bundle3d.test.ts`
  is REQ-13: the same frozen, private snapshot with the sky visible, disabled
  or failed gives identical ranking, text, controls, approvals, focus and
  accessibility, and the built bundle keeps 3D inside the rover world's own chunk
  ([theme boundary](theme-boundary.md)).
- `pnpm build:artifacts`, then
  `pnpm exec playwright test tests/e2e/project-focus-shared.spec.ts tests/e2e/zen-walk-away.spec.ts tests/e2e/zen-phone-launchpad.spec.ts`
  exercises the integrated paths on an isolated host. The MIDI replay printed
  6 → 3 setup actions and 10 → 7 intentional UI inputs, with identical
  verification steps. It restored the saved first check after reconnect,
  rejected the outdated owner revision with HTTP 409 and recorded no
  worker starts or passive acknowledgments. The simulated idle hour and
  automation timing cannot supply the physical idle hour or human timing.
