# Voice menu: experiment notes (observer)

**Purpose.** The operator asked on 2026-12-18 to "have an agent take notes on
the experiment process to see if using the Lab delivers the desired outcome and
value proposition." These notes are kept by an observer that did not build the
experiment. They grant no authority and change no gate. Times are Pacific
(PST, UTC−8). Statements marked *(inference)* are the observer's reading, not
recorded fact.

## (a) What the Lab promises

| Promise | Where it is stated |
|---|---|
| "Quick experiments: each one a page you can try right away, on your phone too." | `apps/web/src/views/Lab.tsx:92` (shown before a Lab exists) |
| "Quick experiments, each one a page you can open right away." | `templates/lab/README.md:3` |
| Experiments are served "in a sandbox (an opaque origin, so a page can't call the operator API)" | `apps/web/server/lab.ts:12-13` |
| Each experiment gets **Open it**, **Share link**, **Tell Rowan what to change**, **Preview** of pull requests and of workers' copies before a pull request, and **Make it a project** | `apps/web/README.md:143` |
| Ideas go on an idea board and Iris turns them into change requests; "Ideas are not requests" | `docs/proposals/lab-idea-board.md:8-24` |

Read together, the value proposition is: **low cost from idea to something
you can hold and try (including on the phone), a safe place for it, a short
loop to change it, and a path to promote it if it earns it.**

## (b) Observable success criteria for this experiment

1. **Eyes-closed bar** (README §2, test script §9): eyes closed, phone face
   down, one press; the operator hears what waits, answers one decision card,
   ticks one of their own Focus Board steps, and hears "Nothing else needs
   you", with no look at the screen and no second press. Anything they had to
   look at is a failure, named.
2. **Phone listening probe** (README §7): "one" and "yes" come back right 3 of
   3 times, each under about 3 s, on the operator's iPhone.
3. **Safety holds**: no change happens without a read-back and a valid
   confirmation; screen-only cards (always-ask, never-routine, fix-it) are
   never answered by voice (README §4.6).
4. **Operator cost**: count the operator's minutes and touches from the ask
   (01:21) to the first real eyes-closed run, and separately any set-up steps
   they had to do (HTTPS address, transcriber, app update, merge).
   Target *(inference, no target was stated)*: set-up is zero operator steps
   beyond opening a link; the test itself takes under five minutes.
5. **Lab value**: could the operator reach and try it the way the Lab
   promises (one link, right away, on the phone) without an agent's help?

## (c) Process log

Sources: `git log a80e9828f^..origin/claude/project-thread-9kpcgd`,
`gh pr view 3675` (read 01:5x), `docs/design/voice-menu/README.md`.

**2026-12-18 01:14** - Operator: "I never use the Read Aloud buttons, and I
definitely prefer to receive Arcadia's output as audio."
Evidence: README lines 11-12. Friction: none.

**01:21** - Operator asks for a Lab experiment: dynamically composed simple
menus, listening for a voice answer, "in Operator", designed for a blind user.
Evidence: README lines 14-17. Friction: the ask arrived while PR 3675 ("Catch
me up" and narrate/recap skills) was already in flight on the same branch.

**01:23** - Operator asks for these observer notes. Evidence: thread message.

**01:21 to ~01:50** - Iris design at quick depth (no design record; the README
is the design). Audit of `apps/web` found most pieces existed (sentences,
grammar, speech route, earcons, card answering) and one conflict: **Lab pages
run sandboxed and cannot read cards**, so the experiment was placed as an app
view at `#/voice-menu`, linked from the Lab (README §3 last row, §4.5).
Host half of the riskiest assumption probed: whisper on the Mac returned
"Number one, yes." in 3.5 s cold, 0.8 s and 0.6 s warm (README §7).
Friction: the Lab's main property (sandbox) blocked the experiment's core need
(live cards).

**~01:30 to ~01:50** - Independent plan critic, round 1: ten findings, two
blocking (a plain yes could answer merge/send cards; phone mic needs a secure
origin). Eight fixed, one partly fixed, one accepted open (the menu keeps its
own pending change beside VoiceProvider). Evidence: README §10. Friction: none
recorded; the critic caught a real safety issue before build.
*(inference: exact critic times are not in the record.)*

**01:50** - Build committed: `7a89c03b6` "Voice menu: a Lab experiment that
speaks small menus and listens for the choice", 16 files, +1428 lines
(`voice/menu.ts`, `voice/ears.ts`, `server/hear.ts`, `views/VoiceMenu.tsx`,
the Lab link, the design). Merged into the branch at 01:51 (`8be84e0d8`).
Evidence: git log; PR body "Validation run": 23 new tests, seen at phone and
desk size **on fixtures**, "Not yet tried with a real microphone."
Friction: the build ran ahead of the phone probe by choice (README §10 #10).

**01:52** - PR 3675 updated; it bundles Catch me up, two skills and the voice
menu. Independent review recorded "Passed at `5cfff98`" (09:16 UTC = 01:16),
**before** the voice-menu commit; no review of head `8be84e0d8` is recorded
yet. Evidence: PR comments. Friction: the experiment is not separately
reviewable or mergeable *(inference: it rides the PR's merge gate)*.

**Status at 01:55** - Not tried by the operator; not tried with a real mic.
To try it on the phone the operator needs: the PR merged and the app updated
(PR "Risk": "The app needs a restart"), an `https://` tailnet address, and
`ARCADIA_TRANSCRIBE_CMD` set on the Mac (README §9 step 0).

## (d) Assessment so far

**Where the Lab helped.**
- As a *frame*: calling it a Lab experiment set the right expectations: quick
  depth, accept open findings, test before polishing (README §10 #5, #10).
- As a *place to find it*: a "Voice menu" button sits in the Lab header
  (`Lab.tsx:75`).

**Where the experiment had to go around the Lab.**
- **Sandbox.** The Lab's safety boundary (no operator API) is exactly what a
  menu of the operator's own cards needs to cross. The experiment is app code,
  not a Lab page. None of the Lab's machinery applies to it: no
  `experiments/<name>/` folder, no entry in the Lab list, no **Open it**, no
  **Share link**, no **Tell Rowan what to change**, no idea board, no
  **Preview** before merge, no **Make it a project**.
- **Not "right away".** A Lab page can be previewed from a worker's copy
  before any pull request; this one reaches the phone only after review,
  merge and an app update. *(inference)*
- **Not "on your phone too" yet.** The phone needs HTTPS and a configured
  transcriber; neither is something the Lab sets up.
- **Not one-tap shareable** on the phone; the Lab's share link serves only
  sandboxed pages.

**Gaps in the evidence.** No real-mic run, no operator run, no timing of the
phone half, no recorded operator minutes. The critic's timing is not
recorded.

**Verdict so far** *(inference)*: the work moved fast (about 30 minutes from
ask to a tested, critiqued build), but that speed came from Arcadia's normal
design → critic → build route, not from the Lab. For any experiment that needs
the operator's own data, the Lab today is a label and a link, not a delivery
path; its promised outcome (try it at once, on the phone, change it in a short
loop) is **not yet delivered** for this experiment. Confidence: medium on the
structural finding (it follows from `lab.ts` and README §4.5); low on the
outcome, which waits on the eyes-closed test.

## (e) Open questions and what to record next

**Open questions**
1. Should the Lab offer a trusted kind of experiment (app-side, behind a flag)
   for experiments that need the operator's data, with the same Open, Preview,
   Tell Rowan and Graduate buttons? Or is "app view linked from the Lab" the
   intended pattern?
2. Does the iPhone keep the mic across an 8 s gap and the page's own playback
   (README §7)? This is the riskiest unknown.
3. Who sets up HTTPS and `ARCADIA_TRANSCRIBE_CMD`, and can that be zero
   operator steps?
4. Should the experiment be split from PR 3675 so it can be reviewed and tried
   on its own?

**When the operator runs the eyes-closed test, record:**
start and end time; device and browser; URL scheme (https or not); whether
the transcriber was set; each spoken prompt the operator had to repeat or
was misheard; every look at the screen and why; whether any change happened
without a valid confirmation; the card and step results in the app afterwards;
operator set-up steps and minutes; their own words on whether it was worth it.

### Entry template

```
**YYYY-MM-DD HH:MM PT** - <what happened>
Evidence: <commit, PR comment, file:line, recording, operator quote>
Criterion touched: <1-5 from section (b), or none>
Friction: <what slowed or blocked, or none>
Operator cost: <minutes, touches, set-up steps>
Inference: <anything not directly observed, or none>
```
