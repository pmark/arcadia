# MIDI Opener walk-away proof

REQ-14 is the browser fixture gate for Zen visual work. Run the gate from the
candidate before beginning that work.

```sh
pnpm build:artifacts
pnpm exec playwright test tests/e2e/zen-walk-away.spec.ts
```

The replay starts a temporary loopback operator host with scratch records. It
uses the real HTTP handler, shared priority selector, Focus checklist and host
completion path. One Chromium context shows desktop Focus and another shows
phone Zen. The fixture build opts into a plain readout of the shared priority
and unread digest. The test prints and attaches `walk-away-evidence.json`.

## Inputs and counts

Both paths use the same MIDI keyboard, USB cable, headphones, MIDI Opener and
the same musical source, a channel-1 C4 at velocity 64 for 96 ticks with 96 ticks
per quarter. The old path starts at the Focus recommendation and includes the
off-screen work of opening the clip editor, entering those source values and
exporting `fixture-c4.mid`. The prepared path starts at Zen's recommendation.
The fixture encoder builds the MIDI file once from the same source values,
without hand entry or an agent launch. Both paths still connect the keyboard,
select the verified input, open the clip, listen and record the result.

| Measurement | Old | Prepared |
| --- | ---: | ---: |
| Human setup actions represented in the checklist, including off-screen preparation | 6 | 3 |
| Verification and final confirmation controls | 3 | 3 |
| Intentional UI inputs, including opening the checklist | 10 | 7 |
| Host writes for ticks and final confirmation | 9 | 6 |
| Avoidable prompts or interruptions observed in the replay | 0 | 0 |

The setup count treats a checklist tick as the fixture stand-in for the
corresponding action. The UI input count measures the actual click separately.
The deliberate refusal replay follows confirmation and sits outside both
journey totals. Ready-to-confirmed starts at the host's first eligible
observation and ends at the saved `operatorCompletedAt`. The fixture clock
holds during scripted actions and advances by an hour during the walk-away
segment. The test also reports automation active time, from the first
deliberate navigation through the host confirmation, excluding the prepared
path's idle and disconnect setup. Human active minutes are unmeasured.

## What the replay checks

1. Both screens show the same revision and one due human request with an empty
   card inbox. The imported tasks belong to a different eligible plan and are
   available work. No worker is shown as running.
2. A recap arrives with both screens visible through one fixture hour. It
   stays unread, the listening recommendation stays available and the host
   sees zero writes, acknowledgments, turns or starts. The single MIDI clip
   preparation is retained.
3. The phone ticks the simulated listening result and confirms completion
   with the desktop offline. The desktop shows uncertainty. On reconnect it
   reads the same next item as the phone. The listening request has no further
   eligible occurrence and the host records one confirmed turn.
4. The host refuses a press on the next item after its revision changes. The
   step sheet reports the refusal, unrelated eligible work remains available,
   and no attempt or worker is created.

The fixture simulates the physical actions and successful listening result.
It exercises one Chromium browser engine with service workers disabled. REQ-12
repeats the journey through the integrated surfaces on real devices, including
listening, reconnect behavior and human timing.
