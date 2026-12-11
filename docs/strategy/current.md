# Current strategy: Engine work paused, no freeze

## Now (Thu 2026-12-10): the engine freeze is lifted and engine work is paused indefinitely

The operator wrote (verbatim, 2026-12-10T18:11:41Z, 10:11 AM Pacific, Arcadia Relay project on claude.ai):

> Should we pause the engine work indefinitely, since what we're working on here could supersede it. I don't think we need to be asked anymore, or asking anymore, about admitting pull requests through the freeze. It shouldn't be frozen unless there's something really happening that we're going to use. I don't want to throw away the work that was being done by Signal and Rowan, but we're trying to determine if this different approach possibly obviates some of that work.

- **No freeze is active.** `current.json` moves the phase from `freeze-and-prove` to `paused`. The guard (`.github/scripts/strategyGuard.ts`) treats only `freeze-and-prove` as a freezing phase, so the lint job's freeze check passes every PR ("no engine freeze is active") and the track job's freeze audit and night check stop running. No PR needs a `Phase-cause:` line or a `phase-cause` Issue any more, and nobody asks the operator to admit one.
- **The guard's code is kept, unchanged.** Only the strategy record changed. It still refuses a PR that changes a guard file together with engine paths. To freeze again, a later strategy PR sets the phase back to `freeze-and-prove` (and a new `freeze.engineRevision`), quoting the operator.
- **Paused, not dropped: M3 and the unattended-production engine work** (the night lane, START cards and presses, the timer loop, heartbeats, coordinator handoffs and renewals, the host-load gates, and every held engine PR and open admission below). They stop while the new direction is evaluated: the simplified loop (`docs/loop.md`), the operator app (`apps/web`) and its voice and accessibility work. The question is how much of the engine work the new direction makes unnecessary.
- **Nothing is deleted.** Signal's and Rowan's Plans, Decisions, Actions, Issues, branches, handoffs and the records below all stay as they are. This section changes no Plan, Action, Milestone, queue or authority; it only records the pause. Open admissions below are not closed by it; they are simply no longer needed for a PR to merge.
- **Revisit:** when the operator has judged the new direction, or on his word. Then each paused item is kept, reworked or retired one by one.
- **Every other gate is unchanged:** independent review, required checks, merge rules, production Off and the START grant.

Everything below is the history of the freeze, kept as it was.

---

# Previous strategy: Run what works, prove what's next

Adopted 2026-11-22. The operator chose this route and typed "yes" to it in Signal 18's chat, then pressed standing grant `standing-grant-20261122a`. The machine-readable record is [`current.json`](current.json). It sets what day-lane work builds and what may merge. It changes no Plan, queue or authority: Decisions, the active Plan and CONSTITUTION.md still govern.

Sources: the advisor's stable-versus-next report (`workspaces/advice-stable-vs-next-20261122.md`) and the playbook (`workspaces/playbook-to-unattended-production.md`). Both are host-local files in the workspaces folder beside this repository, not in it.

## The idea

Production runs a frozen engine, inside the envelope where it has worked: one Action at a time, simple test-only work. The next engine version is built beside it, and it replaces the running engine only after proof.

## Phase 1: Freeze and prove (from 2026-11-22; continued by the Wednesday checkpoint verdict below)

- **Engine frozen** at `a5f041066`. A PR that changes an engine path merges only as a fix for a named failed-night cause. Engine paths are the runtime paths (`src`, `scripts`, `apps`, `config`, `database`, `package.json`, `pnpm-lock.yaml`, `tsconfig.json`) plus the freeze's `extraPaths` (`mise.toml`, `mise.lock`, `pnpm-workspace.yaml`, `schemas`). Production worker candidates (the night lane) are exempt.
- **Each night** the timer tries first. If it has not pressed by 9 PM, Signal pings once and the operator presses (route A2). Supervised nights are recorded separately and never count as clean.
- **Builders** fix the named causes (#2976 to #2978). They also build the release pin (B18a), the golden corpus and the two-cycle replay. Those three are built and reviewed now, but a PR of theirs that touches an engine path **waits, open, for the checkpoint**. It never uses the `phase-cause` label, which is only for failed-night causes and the PRs a checkpoint verdict admits (below). Work that touches no engine path (tests, docs) merges as usual. B6a to B6c (handoff at 400k) wait too, unless Rowan shows that their files are outside the engine paths.
- **The operator sees:** a morning result, a 9 PM ping only if needed, the Monday noon message, and the pin Decision to merge. Several questions a day means the plan is failing.

## Wednesday 8 AM checkpoint

| Result | Next phase |
|---|---|
| Two clean nights with no operator press | **Pin and promote:** write the first pin; engine changes ship as tested releases at most twice a week |
| Nights delivered only when the operator pressed | **Stay in Freeze and prove**, focused on the timer loop |
| Supervised nights failed on test-only work | **Fall back:** supervised only; investigate the pipeline before any loop work |

Then: three clean nights in a row on real work, with the four NORTH_STAR gates live, is done.

## Checkpoint verdict (Wed 2026-11-25): stay in Freeze and prove, focused on the timer loop

The operator answered the checkpoint menu with "1A 2A" (verbatim, a human-origin turn at 2026-11-25T17:01:37Z, 9:01 AM Pacific, in Signal 19's session `ed0f9865-5cd6-4d1b-824a-7ef2867a3e98`, uuid `4e9467f9-d440-4c55-a3bf-7fb393df3619`). Option 1A read: "stay frozen and prove, focused on the timer's self-pressing loop. The verdict also lists the reviewed timer-loop fixes as allowed through the freeze: #3033, #3036, #3006, #3028, #3025 and #2980." Every night delivered, but only when he pressed, which is the table's second row.

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. Nothing else in `current.json` changes.
- **Admitted through the freeze** (each Issue is the PR's stated cause; the guard admits a PR only by its `Phase-cause: #N` line and that Issue's `phase-cause` label, so Rowan or Signal labels these Issues and adds any missing line after this verdict merges):

  | PR | What it fixes | Phase-cause |
  |---|---|---|
  | #3033 | the host timer stops a handed-off predecessor; START tolerates it meanwhile | #3029 |
  | #3036 | START waits within a bound for a fresh worker heartbeat | #3030 |
  | #3006 | run-mode re-derivation leaves out the run's own press | #3005 |
  | #3028 | dispatch fresh instead of resuming a stale-base candidate | #3015 |
  | #3025 | refuse a met failing-first criterion whose proof contradicts it | #3017 |
  | #2980 | an expired, consumed or retired START card hold stops blocking | #2976 |

- **Only these six PRs are admitted.** Labelling their cause Issues admits nothing else: another engine PR that cites one of these Issues is not admitted by this verdict, and the morning audit checks each cited cause against its PR. Labels stay on after the merges, because the track check's audit re-judges merged PRs by their Issues' current labels.
- **Still frozen:** the Workspace Plan picker PRs #2996 and #3039, until the next step up.
- **The guard after a verdict:** once `checkpoint.verdict` is set, the lint and track jobs stop judging later changes to the strategy ("the next change starts the next phase"). Until a new checkpoint is recorded, a PR that loosens the strategy is not machine-refused: it is the operator's merge, checked against his words.
- Option 2A (one "merge all" in Rowan g7's simulated order, then one release install) is the operator's merge instruction for the admitted PRs; it is carried out PR by PR under the usual exact-head review, green-check and production-Off gates, and changes nothing here.

## Admission (Thu 2026-11-26): "1B 2B, sequenced"

The operator answered the freeze-admission menu with "1B 2B, sequenced" (verbatim, a human-origin turn at 2026-11-26T16:45:06Z, 8:45 AM Pacific, in Signal 20's session `e1a83b65-af47-4256-b2f1-b001ded2f2a7`, line 4876, uuid `a6d36052-0e24-4211-a20e-aac3634674c2`). He was answering Signal's message at line 4870, which recommended "1B 2B, with Rebuster waiting" and gave this order:

> **Now:** coding sessions build the safety set, starting with those two fixes. Each PR is held for its turn, and test-only runs keep going at night.
> **Once both fixes have merged:** production starts building these plans overnight. It first passes a full dress rehearsal, as every new kind of run must. Its clean-run count starts fresh at 0.
> **Keeping-nights-going pieces** (the plan queue, the timer starting the next plan, one-tap retry): they follow the safety set, and their new press code needs a full rehearsal before live use.

"Those two fixes" are Plan A Action 2 (`continue-past-a-stopped-action`) and Plan B Action 4 (`launch-production-builds-on-the-plan-model-rule`). The menu options 1B and 2B are from Ellis's checkpoint-admission menu of 2026-11-26 (host-local `workspaces/ellis-plans-20261126/checkpoint-admission-menu.md`). The Plans are the drafts registered by #3114 on his "Approve plans A through D".

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze** (option 1B), each PR citing `Phase-cause: #3116`, the admission Issue. Rowan or Signal labels #3116 `phase-cause` only after this section merges:

  | Plan or PR | Admitted Actions |
  |---|---|
  | Plan A `one-stop-never-ends-the-card-20261126` | 1 `wire-night-breaker-into-tick`, 2 `continue-past-a-stopped-action`, 3 `end-the-card-when-every-pin-is-merged-or-parked` |
  | Plan B `production-runs-clean-by-itself-20261126` | 1 to 4 |
  | Plan C `nights-never-run-empty-20261126` | 1 to 4 |
  | Plan D `coordinator-and-refusals-recover-without-the-operator-20261126` | 2 and 3; Action 1 is #3080, once its N2 is repaired |
  | #3083 (B12) | as reviewed |
  | #2960 (B9) | after its rebase |

- **This section is the checkpoint admission** that the label rules above refer to ("the PRs a checkpoint verdict admits").
- **Only these are admitted.** An engine PR citing #3116 must name its admitted Plan Action or PR in its body. The morning audit checks each one against this table.
- **When the admission closes:** every row has merged or been dropped, and Rowan or Signal notes that on #3116 and here. After that, a new engine PR citing #3116 is not admitted. The label stays on, so the audit can still re-judge the merged PRs.
- **Not admitted:** Rebuster's engine PRs (#3071, #3074, G5 #3078, G7 #3079), which wait by his answer, and every other held engine PR, including #2996 and #3039.
- **Each admitted PR still lands one at a time:**
  - on its own exact-head independent review and green checks;
  - in an Off window, with a release install before the next card;
  - by its stated merge route, so a PR that loosens a gate or changes authority stays the operator's merge.
- **Option 2B, who builds:**
  - Day-lane coding sessions build these items now, starting with the two fixes. Each PR is held until #3116 is labelled.
  - After both fixes merge, production may build these Plans' Actions overnight, as a new run shape under Decision 0288 rule 2. It needs a full rule-1 dress rehearsal first, and its clean-run count starts at 0. Its PRs park for the operator's merge or a C-03 merge.
  - The night-continuity pieces (Plan C Actions 3 and 4, Plan D Action 3) add new press-path code, which needs an unstubbed rule-1 rehearsal before live use.
- Test-only night cards continue meanwhile.

## Admission (Thu 2026-11-26, evening): "Yes, A" on #3122

The operator answered "Yes, A" (verbatim, a human-origin turn at 2026-11-27T02:37:53Z, 6:37 PM Pacific on 11-26, in Signal 20's session `e1a83b65-af47-4256-b2f1-b001ded2f2a7`, line 6700, uuid `5ddf5b27-6aad-45f3-8cf9-d8679e177d46`). He was answering Signal's two questions (lines 6685 and 6694):

> 1. 🔀 **Merge #3136** once tonight's run ends: yes or no?
> 2. 🗳️ **#3122:** A means admit the small 36-second fix now. B means admit it and the bigger thread fix. C means wait for the next checkpoint.

Before that he had seen A's full text: "A (recommended): admit the 30-second fix now. It's built and reviewed as a held PR, and merges after tonight's run while production is Off. The thread fix waits for the next checkpoint." Signal then told him the wait would be about 36 seconds rather than 30.

#3122 is the cause that refused Track 4 card A at P4 after consumption. The worker's usage beat goes stale for 21 to 30 s while its synchronous tick body runs, and the sign-in lead wait (16 s) refuses then.

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change. Question 1 (#3136) is already admitted above as Plan A Action 2; his "yes" only sets its merge after tonight's Off.
- **Admitted through the freeze**, the PR citing `Phase-cause: #3158`, the admission Issue. Rowan or Signal labels #3158 `phase-cause` only after this section merges:

  | PR | Admitted change |
  |---|---|
  | The small #3122 fix | `scripts/start-run.sh` only: `HEARTBEAT_SIGN_IN_LEAD_WAIT_SECONDS` 16 to 36, a re-run of the guards and the 8 s lead after a long wait, the fixture shortcut and its tests |

- **Only this is admitted.** A PR citing #3158 that changes any other engine path is not admitted.
- **Not admitted:** #3154, the worker-thread fix for #3122. It waits for the next checkpoint, which is option C for the thread fix. Every other held engine PR is also not admitted.
- **When the admission closes:** the PR has merged or been dropped, and Rowan or Signal notes that on #3158 and here.
- **It still lands like every admitted PR:** on its own exact-head independent review and green checks, in an Off window. It changes the executor (`scripts/start-run.sh`), so every START card after it needs a fresh mint, review and rule-1 rehearsal.

## Admission (Fri 2026-11-27, afternoon): "Pressed, A" on the in-card quiet check

The operator answered "Pressed, A" (verbatim, a human-origin turn at 2026-11-27T23:59:08Z, 3:59 PM Pacific, in Signal 20's session `e1a83b65-af47-4256-b2f1-b001ded2f2a7`, line 7810, uuid `b2fe91e3-c481-40b1-a8db-2e523e124aae`). "Pressed" reports his press of Track 6 card B. "A" answers Signal's menu at line 7798 (uuid `5d4588da-f6da-49db-bf08-c8a2fdfcb54b`), whose item reads, verbatim:

> 🗳️ **Ending these time windows: move the quiet check inside the card.**
> - **How it works:** when you press, the card itself spends about 90 seconds checking the host is quiet, before using anything up. If it isn't quiet, the card says "host not quiet" and nothing is lost, so you can just press again later. You press whenever suits you, with no pings or 10-minute windows.
> - **Size:** about 30 to 50 lines in the START script, plus tests. It gets built together with a fix for the gap limit found today (#3184), as one held PR with an independent review, after card B's run.
> - **Costs:**
>   - Each press takes about 90 seconds before anything happens. The dashboard should say "checking host".
>   - It lowers, but doesn't remove, the risk right after the worker restarts. The worker-thread fix does that later.
>   - While PPN is busy, it will often say "not now".
> - It's engine code, so it needs your freeze admission. Afterwards every card gets built and rehearsed fresh.
>
> **A (recommended): admit it.** **B: wait for the next checkpoint.**

- **Timing, from the menu:** built after Track 6 card B's run. It lands in an Off window.

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** as one PR citing `Phase-cause: #3189`, the admission Issue. Rowan or Signal labels #3189 `phase-cause` only after this section merges:

  | PR | Admitted change |
  |---|---|
  | The in-card quiet check plus the #3184 fix | `scripts/start-run.sh`: before P3 consumes the card, sample the bound worker's usage beat and load1 for about 90 s and refuse "host not quiet" without consuming anything. Fix #3184's re-check budget so steady beat gaps up to the intended bound pass. The dashboard (`apps/dashboard/`, per the menu's "The dashboard should say 'checking host'"): show that status line while the check runs, and the "host not quiet" refusal. Include the fixtures and tests for both |

- **Only this is admitted.** A PR citing #3189 that changes any engine path other than `scripts/start-run.sh`, the dashboard status display under `apps/dashboard/`, and their tests and fixtures is not admitted.
- **Not admitted:** #3154 (the worker-thread fix), which still waits for the next checkpoint. Every other held engine PR is also not admitted.
- **When the admission closes:** the PR has merged or been dropped, and Rowan or Signal notes that on #3189 and here.
- **It still lands like every admitted PR:** on its own exact-head independent review and green checks, in an Off window, by its stated merge route. It changes the executor, so every START card after it needs a fresh mint, review and rule-1 rehearsal.

## Admission (Sun 2026-11-29, evening): "A yes" on the forced launch

The operator directed (verbatim, a human-origin turn at 2026-11-29T23:53:45Z, 3:53 PM Pacific, in Signal 22's session `668384f1-9a40-425e-b0a4-2602aaf32b28`, line 1580, uuid `494a855c-0533-4ffe-bb9d-78af8f57065d`; other paragraphs of that turn are omitted here):

> Signal, get Decision 0284 A working and verified on the live Arcadia coordinator timer. Use 200k input tokens to prepare, 260k to hand off at the next safe point, 320k to force renewal, and 400k as the ceiling. Apply this to Rowan and relay-hosted Signal.
>
> Verify the release actually loaded by the host timer and the thresholds it uses. Then verify that a real handoff reaches custody acceptance, including that the forced path starts a successor when due. Record alert, launch, and acceptance separately so we know which part worked.

He then answered "A yes" (verbatim, a human-origin turn at 2026-11-30T00:43:26Z, 4:43 PM Pacific, in the same session, line 1983, uuid `1cce298e-6b16-46d0-a792-edd07cf616d4`). Signal 22 read it as option A for the capture fix (chain Arcadia's status-line capture script into his global status-line script, which Signal 22 then did by editing `~/.claude/statusline-command.sh`, transcript line 2046, not the `statusLine` setting) and "yes" to Rowan opening this admission PR. The menu is in the same transcript: the capture-fix options A, B and C at line 1870 (uuid `e0d64384-4fb1-47fe-8b6c-d1c365e54360`, 2026-11-30T00:00:03Z), and as item 2 at line 1891 (uuid `0d87b457-7756-4210-876d-2d5dbcdf83d6`, 2026-11-30T00:01:20Z): "Your word that Rowan may open the strategy-only admission PR. You'd merge it later."

- **Why it needs an admission.** The relay launch already exists (`arcadia coordinator renew`, Decision 0191), and Decision 0284 A's absolute lines are merged and loaded on the host timer (#3232, release `fa6b670b8`). At the forced line the timer still only pages ("HANDOFF OVERDUE ... start its successor now"); nothing on the timer calls `coordinator renew`. His "forced path starts a successor when due" therefore needs one new engine change, which is not in any earlier admission.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** as one PR citing `Phase-cause: #3233`, the admission Issue. Rowan or Signal labels #3233 `phase-cause` only after this section merges:

  | PR | Admitted change |
  |---|---|
  | New Plan D Action `start-the-successor-at-the-forced-line` (registered by its own governed Agent Ask before building) | The liveness timer's coordinator step (`src/commands/productionMomentum.ts` and `src/commands/coordinatorBudget.ts`, plus `src/coordinator/relay.ts` only if a test seam is needed there) calls `renewCoordinator` once per generation when a Claude Rowan or relay-hosted Signal reaches 320000 input tokens. Every refused or failed launch pages the operator once per generation with the reason and the token count, and a capacity refusal caused by a stale status-line capture pages with its age and file; the step never refreshes the capture or runs a usage or credential probe. The step calls `renewCoordinator` (`src/coordinator/relay.ts:220`) directly, so the CLI's custody check (`assertCoordinatorCustody`, `src/coordinator/generations.ts:593`, called only from `src/commands/coordinator.ts:358` to stop a non-custodian typing `renew`) is not on that path. That is the one loosening beyond a bare freeze admission: the step runs only on the host timer, for a registered custodian read from the generations table, and no change to `generations.ts` or the guard is admitted. The relay never stops the predecessor. A launch refused or failed at 400000 or more sends one distinct ceiling page. The relay's gates are unchanged (Decision 0191's 30-day expiry, 6 renewals a day, 2 attempts, the START-press-in-progress hold, the folder-trust check). Tests for each, plus the existing relay and coordinator budget tests. |

- **Only this is admitted.** A PR citing #3233 that changes any engine path other than `productionMomentum.ts`, `coordinatorBudget.ts`, a `relay.ts` test seam if one is needed, and their tests and fixtures is not admitted. Nothing here admits changes to a coordinator's context lines, the status-line capture, the relay's gates, `generations.ts` or the custody guard, or any START or press code.
- **Not admitted:** every other held engine PR.
- **Authority.** The launch is inside Decision 0191's standing authority (one successor per registered coordinator role at due or forced; it expires 30 days after its decided date), so this admission adds no new authority. It does widen what the timer does unattended, so the engine PR is the operator's merge, not an agent merge under Decision 0230, and it needs a rehearsal in a disposable HOME with a fake tmux before it is installed.
- **Risk: Decision 0191 expires about 2026-12-07** (decided 2026-11-07, 30 days; `src/coordinator/relay.ts:175`). Rehearsal and install may land near it. After it the timer step must fall back to pages, not errors.
- **When the admission closes:** the PR has merged or been dropped, and Rowan or Signal notes that on #3233 and here.
- **It still lands like every admitted PR:** on its own exact-head independent review and green checks, in an Off window, by its stated merge route, with a release install before it takes effect on the timer.

## Admission (Sun 2026-11-29, night): the acceptance watchdog and the handoffs path

The operator directed "Let's make that stop happening" (verbatim, a human-origin turn at 2026-11-30T02:59:17Z, 6:59 PM Pacific, in Signal 22's session `668384f1-9a40-425e-b0a4-2602aaf32b28`, line 2307, uuid `68830027-88bc-4b53-bed2-443a4dbc2151`), and then (same session, line 2383, uuid `1e9e2504-4e2c-46a7-87d3-a80157f141df`, 2026-11-30T03:06:02Z, 7:06 PM Pacific):

> I already answered Rowan. I just want to work around this problem, and it sounds like you've got a good solution. Let's not weaken security. Let's just avoid predictable issues. How should we proceed? Do you want to pass it off to Signal G3? Or are you going to commission the work, or what?

He did not answer Signal 22's placement menu (A: add to #3234, B: a separate admission PR, C: hold). His turns are direction, not approval of any governed step; this section takes effect only when he merges it.

- **What happened.** Signal g3 sat frozen for about 2 hours at Claude Code's "Allow this read outside the working directories?" dialog, and nothing paged. The pane classifier (`PANE_SIGNAL_CATALOG`, `src/production/sessionSignals.ts`) returns no class for that dialog, and no timer step pages on a launch that is not accepted; `renewCoordinator` (`src/coordinator/relay.ts:258-262`) fails a launch still unaccepted after `CLAIM_LAUNCHING_FRESH_MS` = 15 minutes (`src/coordinator/generations.ts:32`) and kills its tmux session, but only when a later renew call runs, and it pages no one.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** each PR citing `Phase-cause: #3237`, the admission Issue. Rowan or Signal labels #3237 `phase-cause` only after this section merges:

  | New Plan D Action (each registered by its own governed Agent Ask before building) | Admitted change |
  |---|---|
  | `page-when-a-successor-is-unaccepted-or-waits-on-a-dialog` | `src/commands/productionMomentum.ts`, a new timer-step module, and `src/production/sessionSignals.ts` only to add one catalog pattern: the liveness timer pages the operator once per cause per generation when a launched coordinator generation has not verified or accepted within 10 minutes (before the 15-minute failure above), or when a registered coordinator's tmux pane holds an unanswered permission dialog, naming the pane and the exact prompt, and never answers it. |
  | `keep-a-successors-first-reads-inside-the-allowed-directories` | `src/coordinator/relay.ts` only for `renderResumePrompt` and creating the handoffs directory at launch: the resume prompt names the coordinator's `handoffs/` directory under the workspace and the launch creates it. The path is built in `relay.ts` from the existing `coordinatorPaths` root; `src/coordinator/paths.ts` is not admitted and does not change. #3236 (merged as `f5ecad4d0`) already carries the guidance subsection, so `docs/agent-guidance/coordinator-handoff-design.md` is not admitted again. |

- **Only this is admitted.** A PR citing #3237 that changes any engine path other than those named above and their tests and fixtures is not admitted.
- **Not admitted:** every other held engine PR.
- **Limits.** The watchdog is read-only plus a ping: on tmux it calls only `hasSession` and `capturePane`, never send-keys, kill, launch or renew, and it makes no usage or credential probe. Neither change touches a permission or settings file or answers a dialog. This admission adds no new authority.
- **The catalog is shared.** `PANE_SIGNAL_CATALOG` also serves the production timer: `permission_prompt` is a blocking class for non-headless production Sessions (`src/production/sessionLifetime.ts:84-88`, run by `enforceSessionLifetime` from `src/production/tick.ts:2364`), so the one admitted pattern also changes when an interactive production Session whose pane shows that dialog is stopped. Headless Sessions are exempt there. The first Action's acceptance must include a test that such an interactive Session classifies as `permission_prompt` exactly as existing prompts do, and that a headless Session is unaffected.
- **The 10 minutes is a proposal.** The operator has not confirmed it. It would page once on a healthy handoff that takes about 10 minutes (the g14 to g15 handoff took 10 min 22 s), and the first Action's acceptance must say how the page relates to the 15-minute failure: the page fires first, the failure follows later and pages no one.
- **Each lands as the operator's merge under the freeze:** on its own exact-head independent review and green checks, in an Off window, with a rehearsal in a disposable HOME against a fake tmux before it is installed.
- **When the admission closes:** each PR has merged or been dropped, and Rowan or Signal notes that on #3237 and here.
- **Stacked.** This PR is stacked on #3234 and retargets to `main` after #3234 merges. It may need one further merge of `main` at that point, and any push resets its review proof.

## Answers (Mon 2026-11-30, morning): the watchdog note, the merge route for two small fixes, the relay renewal

The operator answered three questions by picker (verbatim, a human-origin AskUserQuestion result, 2026-11-30T16:58:16Z, 8:58 AM Pacific, in Signal g3's session `aee20816-8c56-425d-931a-4076ad05de63`, line 2007, uuid `42f4c4fd-afc1-44fa-b1ee-c027d4755cba`; the menu was written by Mira, read-only). Each answer was "A" and nothing wider:

- **Q1 "A: Allow the one note (Recommended)".** The acceptance watchdog (#3240) may write one per-generation sighting file `dialog-sighting-g<N>.json` beside `launch-proof-g<N>.json` under `coordinators/<project>/<role>/`. It holds a short fingerprint hash and a first-seen time, never pane text. No database table is added, and no single-sighting paging. This amends criterion 6 of Plan D Action `page-when-a-successor-is-unaccepted-or-waits-on-a-dialog` ("no file write other than the ping outbox") by a governed plan-amend Ask (`rowan-g16-plan-d-watchdog-criterion-6-amend-20261130`). #3240's independent review (PASS at `c26fd1073`, comment 7270642867) must be restated against the amended criterion before any merge.
- **Q2 "A: Rowan merges; record it first (Recommended)".** This replaces "the operator's merge" for **#3239 and #3240 only** (the admission above, "Each lands as the operator's merge under the freeze"). Rowan may merge each under Decision 0230 A only after all of these hold: this record is merged by the operator (Rowan does not merge it); an exact-head independent review PASS with no unresolved blocking finding; required checks green; the merge clean and `arcadia work merge-check` clean; production Off; the disposable-HOME fake-tmux practice run passes; and the Track 8 chain has ended (2026-12-01 at the earliest). The release install comes after the merge. **#3241 (forced launch) is not covered:** it stays held and stays the operator's merge, as the admission above says.
- **Q3 "A: The two Rowan handoffs count (Recommended)".** The handoffs Rowan g14 to g15 and Rowan g15 to g16 count as the two automatic handoffs of Decision 0246 (his 2026-11-16 answer A: renew Decision 0191 for 90 days once two automatic handoffs are recorded). This renews nothing by itself. The relay reads Decision 0191's `decided:` date against a 30-day limit (`src/coordinator/relay.ts:55`, `:175`), so the renewal needs a re-ratification of 0191 and, for 90 days, a change of that limit (an engine change that needs its own admission). Proposal Ask `rowan-g16-renew-decision-0191-relay-20261130` carries the finding. The deadline is 2026-12-07.

Not answered, so unchanged: the per-provider spend questions for #3241 (the open `paid_model_route` episode since 2026-11-10), whether to park #3241, and #3083, which stays held.

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change. This section grants no merge by itself: it records his answers so the admission text and his words agree.

## Admission (Mon 2026-11-30): the relay expiry from 30 to 90 days (Decision 0246 A)

The operator said "yes" (verbatim, a human-origin turn at 2026-11-30T17:36:20Z, 9:36 AM Pacific, in Signal g3's session `aee20816-8c56-425d-931a-4076ad05de63`, line 2380, uuid `b34f21be-0594-447f-8b45-c215c1d6fd71`) to this recommendation by Signal g3 (same session, line 2353): "**Now:** I tell Rowan to build the 90-day code change (b). It goes through the freeze admission, and it's your merge. ... **Around 12-05:** you record the Decision answer (a), but only if (b) hasn't merged by then." Option (a), re-recording Decision 0191, is a held backstop: no Decision answer is written now.

- **What it follows.** Decision 0246 (answer A, decided 2026-11-16): "Renew 0191 for 90 days once two automatic handoffs are recorded." On 2026-11-30 (8:58 AM, recorded in the section above) he confirmed the Rowan handoffs g14 to g15 and g15 to g16 count. Cause Issue #3246.
- **Why it needs an admission.** `src/coordinator/relay.ts:55` sets `RELAY_LIMITS.expiryDays` to 30, and `readRelayDecision` (`:151-178`) refuses every relay launch once `now` minus Decision 0191's `decided:` date exceeds it. 0191 was decided 2026-11-07, so launches stop after 2026-12-07 and handoffs go manual. This is an engine change under the freeze.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** as one new Plan D Action (registered by its own governed Agent Ask before building), one PR citing `Phase-cause: #3246`. Rowan or Signal labels #3246 `phase-cause` only after this section merges:

  | New Plan D Action | Admitted change |
  |---|---|
  | `lengthen-the-relay-launch-expiry-to-90-days` | `src/coordinator/relay.ts` only: `RELAY_LIMITS.expiryDays` from 30 to 90 and nothing else (the expiry message already reads the constant), plus the tests and fixtures that pin 30 or the 31-day refusal, and the one stale line `it expires after 30 days.` in `docs/agent-guidance/coordinator-handoff-design.md` (guidance only, with any pin it needs). Not admitted: the other relay limits, the gate logic, which Decision the relay reads, `generations.ts`, any START or press code. |

- **How 0191's own "30 days" is reconciled.** Decision 0191 says the standing order "expires 30 days after it is answered **unless a later Decision renews it**". Decision 0246 is that later Decision (answer A, 90 days after two automatic handoffs). The relay reads only 0191's file, so the code constant is where 0246's 90 days takes effect. The "later governed step" that Decision 0246 leaves open is two things, both his: his confirmation that the two handoffs count (the Answers section above, Q3) and his merge of the engine change below. 0191 is not edited and no Decision answer is hand-written; the Decision and the code agree because 0191 itself allows a later Decision to renew it.
- **The date this gives, so the review can check it.** The code counts `now` minus 0191's `decided:` date (2026-11-07), not minus the renewal date. With `expiryDays` at 90 launches stay in force until 2027-02-05, which is 60 days after 2026-12-07, not 90. Ninety days from 2026-12-07 is 2027-03-07, which would need 120. **This admission admits 90, as he answered.** Choosing 120 instead needs his word, and he can say so when he merges this record.
- **It is his merge, both PRs.** This record, then the engine PR: on its own exact-head independent review and green checks, in an Off window, after a passing rehearsal in a disposable HOME, a release install after the merge, and no merge to main before the Track 8 chain ends (2026-12-01 at the earliest). Target: merged before 2026-12-07. If it has not merged by 2026-12-05, Signal brings him the re-record of Decision 0191 (30 more days).
- **Not admitted:** every other held engine PR. **When the admission closes:** the PR has merged or been dropped, and Rowan or Signal notes that on #3246 and here.
- **Stacked.** This PR is stacked on #3244 and retargets to `main` after #3244 merges. It may need one further merge of `main` then, and any push resets its review proof.

## Answers (Mon 2026-11-30, night): the backlog menu

The operator answered the backlog menu by picker (verbatim, a human-origin AskUserQuestion result, 2026-12-01T06:48:09Z, 10:48 PM Pacific on 11-30, in Signal g6's session `c024502b-b05b-437f-ad3b-fb32d98694b2`, line 1308, uuid `df3f4af8-0965-46c3-8d44-c90e18af67fb`). Signal g6 relayed the selections and the pointer to Rowan g20, who then read that one line of the transcript and confirmed that it is an external (human-origin) tool result carrying exactly these four answers. The menu's Ask is `agentask_53196e71505a134343`. The selections:

1. Plan G UI: "B: Admit #2996 (read-only) only".
2. Relay UI gaps: "B: Authorize #2013 only (guidance gaps)".
3. Track 8 wait: "A: Treat it as ended now (Recommended)". The question read: "Your earlier merge condition says the held PRs (#3239, #3240, #3248) wait 'until the Track 8 chain ends'. Track 8 has never run, so the condition has no end, and relay launch authority expires Sun 12-06 at 4 PM Pacific. How should it be read?"
4. Second Lead: "A: Not now, but I’m concerned about using the lowest tier model (Haiku) for anything other than very specific tasks. Let’s make sure Rowan runs on standard/Mason (Sonnet) by default unless existing escalation rules call for an increase."

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **1. Admitted through the freeze: #2996 only** (the read-only Plan picker across every Project, Plan G). It changes `apps/dashboard/` and `src/commands/plans.ts`, which are engine paths. Its cause Issue is #3256, filed after this record existed; Rowan or Signal labels #3256 `phase-cause` only after this section merges, and the PR then cites `Phase-cause: #3256` and names #2996 in its body. Nothing else may cite #3256. **Still frozen:** #3039 and #2997. #2996 still needs an exact-head independent review, green required checks, an Off window and **his merge**. This admits nothing else.
- **2. Authorized: #2013 only** (the first-time operator guidance gaps, docs). Builders may build it; it is not an engine change and needs no admission. **Not authorized:** #2346 and #2347. Gaps in #2013 that name a missing capability (an image request path, a cost view) are written up as the plain current truth, and the capability is a proposal, not part of this authorization.
- **3. The Track 8 wait has ended as a precondition.** The condition "no merge to main before the Track 8 chain ends" (this file's "Answers (Mon 2026-11-30, morning)" Q2, and the 0246 admission's "no merge to main before the Track 8 chain ends") no longer holds for #3239, #3240 and #3248. They proceed through their **other** gates, unchanged:
  - **#3239 and #3240:** this file's Q2 route stays as he answered it (Rowan merges under Decision 0230 A; answer 3 changes the Track 8 precondition only, not who merges). It needs the Q2 record (#3244, merged) and this record both merged by him, an exact-head independent review PASS (for #3240, restated against the amended criterion 6), green required checks, a clean merge and `arcadia work merge-check` clean, production Off, and the disposable-HOME fake-tmux practice run passing. The release install comes after.
  - **#3248:** his merge, in an Off window, after a passing disposable-HOME practice run and a release install. The pre-approved fallback stands: if it has not merged by Sat 2026-12-05, the Decision 0191 30-day re-record is prepared for him as a tap (the recording is his), hard deadline Sun 2026-12-06 4:00 PM Pacific.
  - **#3241** is unchanged: held, his merge, and its spend question is still open.
  - **A Track 8 START card, once installed, still freezes merges to main until it is pressed or expires.** This is the existing run-window rule, not a new one: `arcadia work merge-check` refuses with `start_card_waiting` (`src/workMonitoring/runWindow.ts`), and a card can be held with `arcadia start-run hold`. Rowan tells Signal before installing it, and installs only after checking that no admitted PR is mid-merge, so a merge window can be taken first if he wants one.
- **4. No second Lead for now, and standard tier by default.** Rowan and its builders default to the standard tier (Sonnet, "Mason"). The light tier (Haiku) is for very specific, bounded tasks only. A tier rises only by the existing escalation rules (one tier after a named failure, or a role's own floor such as the heavy-tier adviser for critical judgment calls). This differs from `docs/agent-guidance/helper-launch.md` ("start light, `sessionStartTier` light by default") and from the role-brief default; that shared guidance is governed, so it changes only through an Agent Ask proposal, and this section edits no guidance. The proposal is Ask `agentask_a81607dd290763bbf2`. Until it settles, every Rowan launch passes an explicit `--tier standard` (or the role's named tier), as Signal g6 directed on 2026-11-30; that is a working rule for this coordinator, not a change to the shared default.
- **Not answered, so unchanged:** #3241's spend and parking questions, #3083, the optional multi-Lead Decision (his "Not now" defers it; it revives when he asks for a second Lead, and no Decision is opened until then).

## Admission (Tue 2026-12-01): 1A, one engine fix that bounds both slow worker loops

The operator answered the Track 8 blocker menu (question 1) with "1A, and have Rowan use a hacker if necessary. This must be fixed." (verbatim, a human-origin turn at 2026-12-01T18:04:19Z, 10:04 AM Pacific, in Signal g8's session `0d672f14-ade1-476a-bc64-202ad25ff903`, line 474, uuid `484ce1de-4073-4a12-b316-03ba71327f50`; Rowan g23 read that line at the source and confirmed it is `origin.kind: human`). Option A's text, from the same session (line 328, 2026-12-01T17:44:12Z): "one engine fix through the freeze, under a Phase-cause Issue. It would bound the two slow loops, #3263 and the `git cherry` over the terminal-candidate receipts. Review, your merge, the go-broker reinstall and the worker restart each stay a separate gate. It grants no START, spend or credentials." Option B (delete the stale local branches or repack the primary repository) was not chosen and is not authorized.

- **Why it needs an admission.** The worker tick runs two per-tick git loops over stale state (measured 2026-12-01: heartbeat gaps of 143 s and 222 s; a START press needs a worker beat of 15 s or less). The Track 8 card `start-run-track-8-standby-pins-20261130a` cannot pass its quiet check and expires 2026-12-02T07:23:31Z; it is not installed and will not be pressed. Both loops are in `src/` (an engine path), so the fix is an engine change under the freeze. Cause Issue #3264.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** as one PR citing `Phase-cause: #3264`, the admission Issue. Rowan or Signal labels #3264 `phase-cause` only after this section merges:

  | PR | Admitted change |
  |---|---|
  | One PR (the work vehicle is proposed by Ask `agentask_cdc1909b66d985e706`) | Bounds the per-tick cost of both loops: `releaseMergedReviewRepairs` (`src/production/reviewRepair.ts`, the #3263 loop) and the `isPatchEquivalent` / `git cherry` check over terminal-candidate receipts (`src/production/terminalCandidates.ts`, `src/git/worktrees.ts`), plus a test that a tick over N stale rows or receipts makes a bounded number of git calls. A call-site change in `src/production/tick.ts` only if unavoidable. Not admitted: any other engine path, the other tick phases, and deleting branches or repacking (option B). |

- **Only this is admitted.** A PR citing #3264 that changes any engine path other than those named above, and their tests and fixtures, is not admitted.
- **The success test.** The fix counts only if a LIVE worker heartbeat measures 15 s or less with `quiet15.sh` on the installed fix. A #3263-only fix leaves about 29 s of `git cherry` per tick, so both loops are bound. If the live measurement is still above 15 s, Rowan reports the numbers and the next cheapest step; a fix that cannot be shown to work is not merged. The disk-read and memory-pressure cause of the 0.2 s versus 1 to 19 s gap is inference, untested.
- **It is his merge,** and each later step is its own gate: an exact-head independent review (a separate Session, at most three rounds), green required checks, a clean merge with `arcadia work merge-check --pr <n>` run immediately before it, production Off, then the go-broker reinstall and the worker restart (the worker runs a pinned release, so a source merge alone changes nothing live). It grants no START, spend or credentials, and does not mint or install a Track 8 card; a fresh card follows only after the measurement passes.
- **Hacker.** "Use a hacker if necessary" is the existing `arcadia-hacker` route: it applies after a repeated unchanged refusal or procedural stall and finds an authorized route only. It bypasses no freeze, review or merge gate.
- **Not admitted:** every other held engine PR. **When the admission closes:** the PR has merged and the live measurement is recorded, or the PR is dropped, and Rowan or Signal notes that on #3264 and here.

## Admission (Tue 2026-12-01): #3220 and #3214 as the next two engine fixes after 1A

The operator answered menu question 3 with "2C 3A" (verbatim, a human-origin turn recorded as a mid-turn `queued_command` attachment, 2026-12-01T19:39:27Z, 11:39 AM Pacific, in Signal g8's session `0d672f14-ade1-476a-bc64-202ad25ff903`, line 986, uuid `8d24dd09-9960-497d-90c4-31085d4e6cda`, `origin.kind: human`, `humanTurn: true`). Rowan g23 read that line at the source. The menu it answers is Signal g8's message at line 842 (uuid `14b7fc05-3573-427e-a60f-f4c33b677624`, 2026-12-01T19:24:54Z): "close the 148 SAFE Issues plus #2772 with #2798 and #2903; leave #2796 and #2939 open; admit #3220 and #3214 as the next two engine fixes, in one admission PR for your merge." "2C" was the menu's "none yet" for question 2: no other freeze admissions.

- **What 3A authorizes, and what this record is.** Closing the mirror Issues and building the no-authority work needed no admission and were done or started separately. This record is the one admission PR the menu named. It admits the two engine fixes below, **after the 1A fix** (#3264, admitted by "Admission (Tue 2026-12-01): 1A" above): neither merges before the 1A PR has merged and its live measurement is recorded, so the 1A measurement is not confounded.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** each as one PR citing its own cause Issue. Rowan or Signal labels #3220 and #3214 `phase-cause` only after this section merges, and no builder starts either PR before then:

  | Cause Issue | Admitted change |
  |---|---|
  | #3220 (duplicate #3037): `pnpm pre-pr` fails on every checkout of this host because a spent standing-start card in the primary checkout's library is judged under the Project-library rule | `scripts/check-operator-scripts.ts` only: skip a registered Project's library when it is in the same git repository as the checkout being checked (compared by git common directory, never by Project slug; if git fails or the directories differ the library is kept under full Project rules), report the skipped slugs in the script's output, and add the focused cases to `tests/project-operator-libraries.test.ts`, including a control that the same card in another repository still fails. Not admitted: any change to `src/operatorActions/`, the operator-script generators or the retirement manifest; deleting, retiring or editing any card; any weakening of Project-library validation; `scripts/pre-pr.ts`; CI workflows. |
  | #3214: the dashboard production build runs out of Node heap (about 4 GB), so the live dashboard is stuck on the 2026-11-20 build | `scripts/dashboard-build.sh` only: give the `next build` child `--max-old-space-size` (default 8192 MB, overridable by `ARCADIA_DASHBOARD_BUILD_HEAP_MB`, an existing `NODE_OPTIONS` value preserved with no duplicate flag), log the chosen heap on the build line, and add the focused cases to `tests/dashboard-live.test.ts`. Not admitted: `scripts/dashboard-serve.sh`, `scripts/lib/dashboard-next-env.sh`, launchd or services code under `src/runtime/`, `apps/dashboard/` (including `next.config.mjs`), the build deadline, build-failure alerting or surfacing (a separate Issue), and any dashboard restart. |

- **Only these are admitted.** A PR citing #3220 or #3214 that changes any engine path other than those named in its row, and their tests and fixtures, is not admitted. Option 2C stands: no other admission. The three Agent Asks of menu question 2 stay held, and the standard-tier default is not admitted by this record.
- **Each lands as his merge,** on its own exact-head independent review (a separate Session, at most three rounds), green required checks, a clean merge with `arcadia work merge-check --pr <n>` run immediately before it, and production Off. The install (go-broker reinstall and worker restart) is its own gate and is put to him as its own item; a source merge changes nothing live. Neither fix mints or installs a START card. The dashboard fix can only be verified after install, and a real build needs a dashboard-affecting commit since the last built head.
- **Not admitted:** every other held engine PR. **When the admission closes:** both PRs have merged (or been dropped) and Rowan or Signal notes that on #3220, #3214 and here.

## Admission (Tue 2026-12-01): the worker's launchd `ProcessType` as its own small engine PR (1A of the 12:45 PM menu)

The operator answered Signal's 12:45 PM host-load menu with "1A 2A 3A" (verbatim, a human-origin turn at 2026-12-01T21:10:05.339Z, 1:10 PM Pacific, in Signal g9's session `0186c87f-ceab-450d-89ea-489239b647fb`, line 352, uuid `10ac3157-3bf5-4ded-a549-662685660539`). Rowan g23 read that line at the source. The menu's item 1 reads "Worker priority: Rowan drafts the `ProcessType=Interactive` design first"; Signal g9 relayed 1A as: admit a worker-priority (`ProcessType`) change as its own small engine PR, with the design drafted first, recorded through the governance path before any build, cause Issue or label. I did not read the full text of option 1A as first posted in Signal g8's earlier message, only the numbered summary above and Signal g9's relay, so the scope below is the narrowest reading of both. 2A (`sudo killall fseventsd`) is a host step Signal runs or hands to him; no agent runs it. 3A (stop PPN's stale processes through PPN's session; an Issue to cap the Discord bot's concurrent CLI children, filed as #3272) needs no admission: that Issue is a signal and grants nothing.

- **Why it needs an admission.** Production's worker tick must reach a heartbeat of 15 s or less (Issue #3264, admitted above). Measured on 2026-12-01: heartbeat gaps of 111 to 442 s per tick; the two loops the 1A fix bounds are about 60% of tick time and the other 40% (about 70 s per tick) is not git; an advisor put the chance that those code changes alone reach 15 s at about 10%. `buildWorkerPlist` (`src/commands/worker.ts`) writes no `ProcessType`, and this host's `man launchd.plist` says that with `ProcessType` unspecified "the system will apply light resource limits to the job, throttling its CPU usage and I/O bandwidth", while `Interactive` jobs "run with the same resource limitations as apps, that is to say, none." A read-only comparison by Mira (relayed by Signal g8, recorded on #3264) at load 71: the same `git merge-base` took 0.75 to 2.56 s at normal priority and 8.97 to 12.81 s under `taskpolicy -c utility`; the worker's `git cherry` took more than 80 s against 14 s by hand. That the missing `ProcessType` causes the throttle is documented and measured by proxy, not read from the worker's own launchd policy. It does not relieve memory pressure.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** as one PR citing `Phase-cause: #N`, where #N is the cause Issue **filed after this record merges** (title: "The production worker's launchd plist sets no ProcessType, so macOS throttles its CPU and I/O and the tick cannot reach a 15 s heartbeat"). Rowan or Signal labels it `phase-cause` only after this section has merged and only if its title matches. No Issue, label, branch or PR for it exists before then:

  | Cause Issue | Admitted change |
  |---|---|
  | The one named above (to be filed after this record) | `src/commands/worker.ts` only: `buildWorkerPlist` writes `ProcessType` = `Interactive` (one key, after the `KeepAlive` dictionary), plus the failing-first assertions in `tests/protected-worker-startup.test.ts` and/or `tests/runtime-pinning.test.ts` that the plist contains it exactly once, in the plain and the protected-release shapes, with `KeepAlive`, `RunAtLoad` and `EnvironmentVariables` unchanged. Not admitted: any other launchd plist (ingress service, dashboard, Discord, demo jobs), `src/runtime/launchAgents.ts`, `Nice`, `LowPriorityIO` or resource-limit keys, `Adaptive` (it switches on XPC activity the worker does not have), any worker or tick logic, and any plist rewrite, service restart or install. |

- **Only this is admitted.** A PR citing that Issue that changes any engine path other than those named, and their tests and fixtures, is not admitted. It is not bound to the 1A live measurement: it is a precondition candidate for it, so it may merge before or with the 1A fix, each on its own gates. Option 2C of the earlier menu still stands: no other admission.
- **It is his merge,** on its own exact-head independent review (a separate Session, at most three rounds), green required checks, a clean merge with `arcadia work merge-check --pr <n>` run immediately before it, and production Off. A plist edit changes nothing live: the live plist is rewritten only by the protected worker replacement inside the go-broker reinstall and service restart, which is its own gate and its own operator word, taken on a quiet host (load under 8). The change grants no START, spend or credentials and mints no card.
- **Risk he accepts by merging:** `Interactive` removes the worker's and its children's throttling, so under memory or CPU pressure it competes with foreground apps. Rollback is deleting the key and repeating the install gate.
- **Not admitted:** every other held engine PR. **When the admission closes:** the PR has merged and its live effect is recorded (the worker's process type read after the install, and a `quiet15.sh` reading), or the PR is dropped, and Rowan or Signal notes that here.

## Admission (Wed 2026-12-02, night): N1A, the Operator QA plan's literal search as one small engine PR (#3302)

The operator answered Signal g12's N1 to N5 menu with "N1A N2A N3A N4A N5A" (verbatim, a human-origin turn at 2026-12-03T07:34:46.417Z, 11:34 PM Pacific on 12-02, in Signal g12's session `868a3649-8408-4e31-b412-a04da52338b5`, line 1311, uuid `ab232bd0-9568-4898-9814-487b31de10db`, `origin.kind: human`). Rowan g28 read that line at the source. The menu it answers is Signal g12's message at line 1298 (uuid `10e1eedf-ad05-43f6-a922-b62f899e344c`, 2026-12-03T07:33:43Z). Its option N1A reads: "admit it. Rowan g28 builds it and an independent review follows. It unblocks the Track 8 Actions. It costs a docs admission PR for you to merge, and Rowan's time." N2A to N5A need no admission and are not recorded here.

- **Why it needs an admission.** The host-rendered Operator QA plan (`src/sessions/operatorQaPlan.ts`, line 269) searches each quoted literal of a criterion with `grep -Fxn` (whole line), also in test files, where the text only ever sits inside a longer line such as `expect(error.message).toBe("Workspace not found.")`. A correct file prints nothing, so independent QA returns `needs-follow-up`; the repair loop cannot clear it because the plan is re-rendered from the same generator and the Action may not change `src/`. That ended tonight's Track 8 run (Action `pin-not-found-errors`, PRs #3300 and #3301; Rowan's Off at rev 219). A second defect in the same generator: `MAX_PATHS_PER_CRITERION` (5) also caps how many literals a step searches, so `'Milestone not found.'` and `'Artifact not found.'` were never searched in #3301's plan, and Action `pin-ask-evidence-placeholder` quotes 12 test values in one criterion. Rowan g28 checked both by rendering the generator on those Actions' real criteria on 2026-12-02. Cause Issue #3302.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** as one PR citing `Phase-cause: #3302`, the admission Issue. Rowan or Signal labels #3302 `phase-cause` only after this section has merged:

  | PR | Admitted change |
  |---|---|
  | One engine PR (the builder is a Rowan-launched helper under Role `implementer`, not an Action) | `src/sessions/operatorQaPlan.ts` only: a quoted literal is searched as a substring (`grep -Fn`) in any target that is not a plain document or governed data file, and whole-line `-Fxn` stays only for those documents and for criteria whose wording asks for a whole line; the printed explanation matches each search; every quoted literal of a criterion is searched, and a bound, if one is kept, is stated in the plan text and never drops a literal silently; plus the failing-first tests in `tests/operator-qa-plan.test.ts` (and any other existing test that pins the old explanation text). Not admitted: any other file under `src/`, `scripts/`, `apps/`, `config/` or `database/`, the QA reviewer's prompt or verdict parsing, any gate or workflow, and the Action or Plan files. |

- **Only this is admitted.** A PR citing #3302 that changes any engine path other than the one named, and its tests, is not admitted.
- **How it merges.** This record is his merge. The engine PR then merges only under its own gates: an exact-head independent review (a separate Session, at most three rounds), green required checks, a clean merge with `arcadia work merge-check --pr <n>` run immediately before it, and production Off. N1A as relayed does not say whose merge the engine PR is, so this record leaves it to Decisions 0060, 0080 and 0230 and to what he says when he merges this record; Signal is told before any merge. The change grants no START, spend or credentials. A source merge changes nothing live until the worker's go-broker install, which is its own gate.
- **No card first.** Signal g12 relayed N1A as: the next START card is minted only after the engine PR has merged, main CI is green on exactly that tip and the pins are fresh. The preserved #3301 stays a draft and is not merged; its Action is re-run after the fix.
- **Not admitted:** every other held engine PR. **When the admission closes:** the PR has merged and a fresh render of the generator on the two Actions' criteria is recorded, or the PR is dropped, and Rowan or Signal notes that on #3302 and here.

## Admission (Fri 2026-12-04): N31A, four engine fixes for the timer loop (#3299, a quiet-host wait #3328, #3320, #3229)

The operator answered Signal g14's Gauntlet close picker with "N30A N31A N32A" (verbatim, a human-origin turn at 2026-12-04T17:44:51.642Z, 9:44 AM Pacific, in Signal g14's session `c3cbd142-aaaa-4868-b3f3-31d517b8d8f5`, line 362, uuid `70cb8c4b-ce28-4ab4-b00e-052f23ac8902`, `origin.kind: human`). Rowan g31 read that line at the source. The picker is Signal g14's message at line 340 of that session (2026-12-04T17:44:05.034Z); Rowan g31 read it at the source. Option N31 A reads: "Admit four fixes now: #3299, a quiet-host wait in the timer step, #3320 and #3229. Rowan drafts the admission record and you type "merge all" later. The timer step currently presses as soon as a batch ends and never checks load, so it needs the quiet-host wait; two "host not quiet" refusals end the grant." Option N31 B read: "Admit #3299 only. The timer will likely refuse on a night with load like last night's, so the unattended path slips." Option N30 A read: "The engine timer loop is the unattended path. There is no nightly tap from about Tue 12-08; until then, card taps are optional." Option N32 A read: "No run tonight." That card `start-run-track-8-standby-pins-20261203e` stays held and is not re-pinned is Rowan g31's reading (N32 B was the option that re-pins it, and the card was already held on his N29A). N30A and N32A need no admission and are recorded here only as context.

- **Why these four.** The timer loop cannot become the unattended path while its own rehearsal cannot predict a launch, its press ignores host load, and the tools around it leave stray state. Each failed a rehearsal or a press on 12-02 to 12-04, and none is a failed-night cause by the freeze's own wording, so each needs this word:
  - **#3299:** `pnpm production-replay` stops at `steady_state` ("launch skipped -- Terminal candidate landing is not yet proven") while the preserved candidate of the open Action `arcadia/narrative-summarization` (Session `session_ed6769f529404bc6bf`, #2173) exists. Decision 0288 rule 1 (a full dress rehearsal before any press) is therefore unmeetable. Cards `...20261201b`, `...20261202a`, `...20261203d` and `...20261203e` all replayed to the same hold. The real worker did not hold on the same candidate (the Issue cites its log).
  - **The quiet-host wait:** the timer step presses as soon as production is Off, the last batch is clean, main is green and nothing is held; it never reads load. Its press then runs the in-card quiet-host sample (P2: load1 at most 8 over 90 s). On 12-03 evening the host was quiet (load1 at most 8) in 18 and 79 percent of the 20:00 and 21:00 hours' samples, and the operator's own press of card e refused at load1 8.11 at 12:02 AM on 12-04 with nothing consumed.
  - **#3320:** `arcadia action settle --dry-run` registers a pending `complete` Agent Ask on the current Action, which gates the next START preflight and is dangerous if ever accepted.
  - **#3229:** `arcadia agent-ask settle --apply` run from an unregistered worktree writes its settlement commit to the primary checkout's local `main`, which leaves it ahead of `origin` and makes the next press refuse at P1.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze,** each as its own PR citing its own cause Issue as `Phase-cause: #N`. Rowan or Signal labels #3299, #3320, #3229 and #3328 `phase-cause` only after this section has merged. The quiet-host Issue is #3328, filed by Rowan g31 on 2026-12-04:

  | Cause | PR | Admitted change |
  |---|---|---|
  | #3299 | One engine PR (a Rowan-launched helper under Role `implementer`, not an Action) | `src/production/terminalCandidates.ts` (and `scripts/production-replay.ts` only if the failing-first test shows the replay path needs it): a candidate that was developed for a superseded input of its Action is dropped by the existing `developedForSupersededInput` test before its landing is proven, so it never waits on the asynchronous landing proof, plus the failing-first test that a replay with such a preserved candidate reaches a launch. **UNVERIFIED scope:** Rowan g31's read of source at `2fb4ba436` (the loop checks `landedOnBase`, and returns an unproven candidate to the hold, before it checks `developedForSupersededInput`), consistent with the Issue's own "likely cause". Not verified: that the candidate really is superseded, and why the proof does not answer inside the replay. The builder confirms both before choosing the scope. This reorder changes the live worker tick (`src/production/tick.ts:242` calls `listPendingTerminalCandidates`), not only the replay, so this admission supersedes the Issue's "No change to ... the worker's admission logic" line for this one change. |
  | #3328 | One engine PR | The timer step reads load1 before it mints and again right before it presses. Above about 6 (margin under P2's 8) it records a non-counted skip `HOST_NOT_QUIET` and retries on a later tick, as it does for a held card. It reads again after the step's own replay. It does not change whether a "host not quiet" refusal counts toward Decision 0173's re-press budget, and it does not change P2's threshold. The files are `src/production/successorPress.ts` (the timer step; its `CARD_HELD` skip is at line 175) and, only if the wait needs a port, `src/commands/productionSuccessor.ts`, plus the tests (**UNVERIFIED**: the builder confirms the files). |
  | #3320 | One engine PR | `src/commands/actionSettle.ts` and, only if the fix cannot be made there, the proposal registration in `runAgentAskPreviewCommand` in `src/commands/agentAsk.ts` (the dry run reaches it at `actionSettle.ts:212`; **UNVERIFIED**: the builder confirms), plus the test: `--dry-run` registers no Agent Ask. The failing-first test shows a dry run leaves the registry unchanged. |
  | #3229 | One engine PR | `runAgentAskSettleCommand` in `src/commands/agentAsk.ts` (line 301) and, only if needed, `src/ask/settlement.ts` (**UNVERIFIED**: the builder confirms the files): settle honours the worktree it runs in, or refuses with a clear message before writing anything when it is not a registered worktree, plus its test; the matching advice in `docs/notes-to-self.md` is corrected in the same PR. |

- **Only these four are admitted.** A PR citing one of these Issues that changes any engine path other than the one named, and its tests, is not admitted. Not admitted: P2's load threshold, the grant and re-press rules (Decision 0173), any START card or script (`scripts/start-run.sh`), the reviewer's prompts and verdict parsing, any gate or workflow, and the Plan and Action files. The morning audit checks each cited cause against its PR.
- **How each merges.** This record is his merge. Each engine PR then merges only under its own gates: an exact-head independent review (a separate Session, at most three rounds), green required checks, a clean merge with `arcadia work merge-check --pr <n>` run immediately before it, and production Off. All four engine PRs touch authority-classified paths (`production_policy` for `src/production/` and `operator_authority` for `src/commands/actionsettle.ts` and `src/commands/agentask.ts`, both in `src/decisions/batchMerge.ts`), so each is presented to him as his merge. He said he would type "merge all" for this record; whether that word also merges the four fixes is his to say when he merges it, and until he does no agent merges them under Decisions 0060, 0080 or 0230. The builder lists each touched path in its PR body. Signal is told before any merge. None of this grants a START, spend or credentials. A source merge changes nothing live until the worker's go-broker install, which is its own gate.
- **No builder starts before this record merges.** Rowan launches the four helpers only after it has merged and the labels are on. N32A: card `...20261203e` stays held and is not re-pinned; every merge here moves main, so a later card is re-pinned and re-minted fresh.
- **Not admitted:** every other held engine PR. **When the admission closes:** every row has merged or been dropped, and Rowan or Signal notes that on each cause Issue and here.
- **Closed (Fri 2026-12-04, Rowan g32).** Every row merged, each with an exact-head independent-review PASS, green CI and a clean merge-check, on the operator's "33A" (Signal g14's session `c3cbd142-aaaa-4868-b3f3-31d517b8d8f5`, uuid `26f4f35a-4c03-46ea-8985-6a6f6114abd7`, 2026-12-04T22:20:55.701Z) and, for the last row, "34A" (uuid `b8627e9e-78ce-4eaf-a1cc-2e43463fb415`, 2026-12-05T00:55:01.859Z; Rowan g32 read both at the source):

  | Cause | PR | Merged at | Note |
  |---|---|---|---|
  | #3299 | #3333 | `6b2338015` | The superseded-input test now runs before the landing proof. No live `production-replay` was run against the preserved candidate. |
  | #3328 | #3334 | `f2d682edf` | A non-counted `HOST_NOT_QUIET` skip when load1 is above 6. P2's threshold and Decision 0173's counting are unchanged. |
  | #3320 | #3335 | `0cfe63e16` | `--dry-run` registers no Agent Ask. It no longer surfaces refusals that only the preview or settlement steps raise. |
  | #3229 | #3336 | `aec3f3cad` | **Partial fix.** It refuses a worktree settlement that would write to the primary under `pnpm arcadia` and direct runs. The installed `arcadia` launcher (`scripts/arcadia`) is not covered; that gap is Issue #3337 and has no admission. #3229 stays open (`Refs`). |

  None of the four is live until a go-broker release install, which is the operator's gate. The cause Issues carry the same note (#3299, #3328 and #3320 closed by their PRs; #3229 open).

## Admission (Fri 2026-12-04): #3319, scoping the run-window merge gate to Arcadia's own repository (cause #3317)

The operator's directive behind this work is quoted in PR #3319: "I want you to remove whatever erroneous instruction is preventing you from merging to this repository because of anything related to Arcadia production run windows. Only Arcadia's main branch must be untouched. Make sure this never happens again." In Signal g14's session `c3cbd142-aaaa-4868-b3f3-31d517b8d8f5` his human turn "go\nmerge all" (uuid `1103e1b8-bdaf-41db-9537-32b0f398b876`, 2026-12-04T20:28:46.772Z, 12:28 PM Pacific) came after Signal listed #3319 as one of his go-items, and his next human turn "Merge if the consensus is that the process has provided more than adequate review." (uuid `e1bc704e-c4e6-4ad6-9f40-05ffbc6bc1b2`, 2026-12-04T21:18:39.731Z, 1:18 PM Pacific) follows it. Rowan g32 read both lines at the source. Signal g14 reads them as: admit #3319 through the freeze and merge it when independent review is more than adequate and every gate passes. This record carries that reading; it does not widen it.

- **Why it needs this word.** `arcadia work merge-check` read the run window from the launcher's working directory, so a Private Practice Now merge reported an Arcadia START card and held an unrelated repository. That is not a failed-night cause by the freeze's own wording, so it needs this admission. The cause Issue is #3317, which Rowan or Signal labels `phase-cause` only after this section has merged.
- **Admitted through the freeze,** as one PR citing `Phase-cause: #3317`: resolve the run window from the invoking directory, apply the merge gate only to Arcadia's own Git repository, keep refusing a pending card pinned to Arcadia main, and fail closed when repository identity cannot be established. The engine paths are `src/workMonitoring/runWindow.ts`, `src/commands/workMonitor.ts`, `src/operatorActions/projectLibraries.ts`, `src/cli.ts` and `scripts/arcadia`, with their tests, `START_HERE.md` and the guidance files and fingerprints that name the window.
- **The duplicate fix is dropped.** #3319's head `7fb1e76c3` also repairs the `pre-pr` operator-scripts failure of #3220 and #3037 in `scripts/check-operator-scripts.ts`. #3270 (`43b82e433`) merged that fix to main first. #3319 merges after #3270 with its copy of that fix dropped, so `scripts/check-operator-scripts.ts` and the #3220 and #3037 cases in `tests/project-operator-libraries.test.ts` come from main. The old head is stale; the new head is a rebase on main (a new branch and PR, because the original is a `codex/` branch), and its own independent review is of that head.
- **Only this is admitted.** A PR citing #3317 that changes any other engine path is not admitted. Not admitted: P2's load threshold, any START card or script, Decision 0173's rules, the grant, any gate or workflow, and the Plan and Action files. Not changed: the phase `freeze-and-prove`, the engine freeze at `a5f041066` and `current.json`.
- **How it merges.** Under its own gates: an exact-head independent review of the rebased head (a separate Session, at most three rounds; the original head had three, round 3 PASS), green required checks, a clean merge with `arcadia work merge-check --pr <n>` run immediately before it, and production Off. #3319's paths are authority-classified, so Signal g14 presents it as his merge and merges only what passes. **When the admission closes:** the rebased PR has merged or been dropped, and Rowan or Signal notes that on #3317 and here.

## Admission (Sun 2026-12-06): N50, seven engine PRs (#3347 to #3353)

The operator answered Signal g15's N50 AskUserQuestion, "Which engine PRs do you admit now?", with "Safe set: #3347, #3348, #3352,Surface set: #3349, #3350, #3351,Execution path: #3353" (verbatim, including the tool result's comma joins with no space; a tool result carrying his answer at 2026-12-06T18:33:35.150Z, 10:33 AM Pacific, in Signal g15's session `51c40f00-7ee5-4404-b4a3-e8b792cc7dab`, user turn uuid `aae71530-855e-4c9a-ad5d-db8238d82e4b`). Rowan g36 read that turn at the source. Signal relayed the time as about 10:52 AM; the transcript time is the one recorded here. The question offered four options: the three groups he picked and a fourth, "Failed-batch counting: #3345" ("Not recommended yet: it may not unblock #3303; wait for Rowan's evidence read (N52) before admitting"). He did not pick the fourth. The question also told him that #3349 first gets a Pacific-time tweak from a builder, that #3351 needs a dashboard rebuild and restart (a host step), that merging #3347 changes the START executor, and that #3353 changes how runs are spawned, so it merges last.

- **Why these need this word.** Each PR is a bundle of small fixes to open signal Issues, not a fix for a failed-night cause, so by the freeze's own wording each needs an admission. The one cause Issue for all seven is **#3356**, which Rowan or Signal labels `phase-cause` only after this section has merged.
- **Admitted through the freeze,** each PR citing `Phase-cause: #3356` on a line of its own in its body:

  | PR | Admitted change (signal Issues it refs) | Engine paths (the freeze guard's list) |
  |---|---|---|
  | #3347 | The START executor refuses at P1 and P3, with nothing consumed, when the primary has a git index lock; it never removes the lock (#3262; #3105 is not fixed) | `scripts/start-run.sh` |
  | #3348 | Three `arcadia tidy` fixes: byte-exact torn-tail repair, every merged PR per branch kept, an origin copy counts without an upstream (#2352, #2483, #1202, #1827) | `src/commands/tidy.ts`, `src/git/quarantine.ts`, `src/git/worktrees.ts` |
  | #3349 | Refuse mistyped `ping` read verbs, a status summary in the Ask answer, `wait-for-event.sh` reports repeated read failures on stderr (#2592, #2343, #2274); plus the Pacific-time summary tweak below | `scripts/wait-for-event.sh`, `src/cli.ts`, `src/commands/ask.ts` |
  | #3350 | Defang CI fence markers, strip control characters from the reviewer summary, report a real reviewer failure reason (#1600, #1021, #1660) | `src/qa/prReview.ts`, `src/sessions/reviewRepair.ts` |
  | #3351 | Dashboard shows packet-only approval, the press-path probe is bounded and refuses redirects, the operator-script runner drops a `NODE_OPTIONS` made only of three memory and source-map flags (#1759, #2679, #1775) | `apps/dashboard/app/api/operator-script/press-path/route.ts` and `route.test.ts`, `apps/dashboard/app/api/operator-script/route.test.ts`, `apps/dashboard/app/projects/[id]/page.tsx`, `apps/dashboard/app/review/page.tsx`, `apps/dashboard/components/dashboard-ui.tsx`, `apps/dashboard/components/review-card-packet-approval.test.tsx`, `src/operatorActions/operatorExecution.ts`, `src/operatorActions/pressPathProbe.ts` |
  | #3352 | Ignore the worker usage request file, `services.sh restart` refuses when the workspace is unset instead of guessing, pnpm glob members expanded (#1763, #1686, #1679) | `scripts/lib/configured-workspace.sh`, `scripts/services.sh`, `src/sessions/completionValidation.ts` (and `.gitignore`, which is not an engine path) |
  | #3353 | Planning validator and promotion share one concrete-verb rule, a legacy `work run` keeps the packet-bound model and effort, the statusline snapshot carries `arcadia_*` fields forward, the Codex sandbox check reads only the top-level key (#1897, #1909, #1585, #1095; the PR closes none of them, and fixes #1585 and #1095 only in part). Two behaviour changes follow: the managed worker's planning Runs also use the packet's recorded model and effort, and a planning document whose follow-up goal starts with fix, update or refactor is refused | `scripts/claude-code-statusline.sh`, `src/agentSetup/goBrokerAgentSetup.ts`, `src/codex/packets.ts`, `src/codingAgents/adapters.ts`, `src/execution/runner.ts`, `src/intent/registries.ts`, `src/projects/planningPromotion.ts`, `src/stewardship/artifactValidator.ts` |

  Reviewed heads when this record was filed (each carries an independent-review PASS comment on that head): #3347 `e6f679fa8`, #3348 `41f8e71ad`, #3349 `4a33f71cb`, #3350 `549406c48`, #3351 `90602348a`, #3352 `aeb2a6c87`, #3353 `224ca090a`. The admission covers each PR's scope above, not one head: a later push inside that scope needs an independent review of the new exact head (a delta read is enough) and merges on that head. **#3349's tweak:** the status summary shows its time in Pacific, not UTC (Signal g15's note; a builder applies it after this record merges); it stays within `src/commands/ask.ts` and its test.
- **Only these seven are admitted, and only for the paths above.** A PR citing #3356 that changes any other engine path is not admitted, and the morning audit checks each PR against this table. Not admitted: **#3345** (he left its option unpicked on the option's own words, "wait for Rowan's evidence read (N52) before admitting"; that read came after his answer. Rowan g36's read-only N52 read, Agent Ask `agentask_20e9f39250ceeab279`, shows the four failed batches in the grant's window (rev 178, 180, 192, 218) have no `managed_production.scope_complete` event, so they did not fail on `escalated > 0` and #3345 would not help them. That is Rowan's reason, not his; #3345 stays open), every other held engine PR, P2's load threshold, the grant and re-press rules (Decision 0173), how a reviewer verdict is parsed or who may pass a gate (#3350 changes the text a reviewer failure shows, not that), the START cards, the Plan and Action files, the guard, and any workflow. **#3347** edits the START executor: a change to `scripts/start-run.sh` invalidates the reviewed-hash manifest of every older card, so a card minted before it merges is minted again after it. **#3352** does not edit `scripts/restart-services-impl.sh`, which is byte-pinned.
- **How each merges.** This record is his merge. Each PR then merges only under its own gates: the label on #3356, `Phase-cause: #3356` on its own line in the PR body (not in code ticks) and the required `lint` job re-run, an exact-head independent review with no unresolved blocking finding (at most three rounds), every required check green, a clean merge with `arcadia work merge-check --pr <n>` run immediately before it, and production Off. All seven touch authority-classified paths (`operator_authority`, plus `ci_and_gates`, `dashboard_api_route`, `agent_guidance` and `project_governance` on some), so each is presented to him as his merge. The question he answered said Signal would merge each after merge-check, one at a time, and that nothing merges that he did not pick; whether that word also merges the seven is his to say when he merges this record, and until he does no agent merges one under Decisions 0060, 0080 or 0230. Signal is told before each merge. None of this grants a START, spend or credentials, and a source merge changes nothing live until the worker's go-broker install, which is its own gate.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change. **When the admission closes:** every row has merged or been dropped, and Rowan or Signal notes that on #3356 and here.

## Admission (Sun 2026-12-06, night): "do it all", three engine fixes so a press survives normal host load (#3360)

The operator answered a three-step plan with "I want you to do it all and more." (verbatim, a human-origin message at 2026-12-07T05:32:35Z, 9:32 PM Pacific, in the Claude project "Arcadia Relay", thread "Understand the low-load requirement for runs", message `cmsg_01DzX5RhS6c6AKj6DWb5UgRM6SEUCTFpueHaHnNGrZPaox`). That turn is outside Signal's and Rowan's transcripts, so Rowan or Signal confirms it with the operator before labelling. The plan he answered is in the analysis https://claude.ai/artifact/PZfs4rqY3UoMghzbpQKiQr, which records an independent second opinion from Mira (researcher). Its steps:

1. No code: drop the session-level "six load reads under 6" hold, and rerun a hand card's preflight right before pressing.
2. One small engine fix: the timer step also samples worker beat gaps before pressing. Also fix #3276.
3. The root-cause fix: revive #3154.

- **Why these need this word.** Tonight's card waited on a quiet host while load1 sat near 4 and its 2-hour preflight expired. The analysis traces the need for a quiet host to the worker's usage beat:
  - The beat is written on the worker's event loop (#3122).
  - Every services restart drops the worker's `ProcessType Interactive` (#3276).
  - The timer step reads load only, while P2 also refuses on beat gaps, so it can press into refusals that spend Decision 0173's re-press budget.

  None of these is a failed-night cause in the freeze's own wording, so each needs an admission. The one cause Issue for all three is **#3360**. Rowan or Signal labels it `phase-cause` only after this section has merged.
- **Admitted through the freeze,** each PR citing `Phase-cause: #3360` on a line of its own:

  | PR | Admitted change | Engine paths |
  |---|---|---|
  | #3361 | A services restart writes the worker plist with `ProcessType Interactive` (#3276). The terminal-Off template's pin of the restart implementation follows the new bytes | `scripts/restart-services-impl.sh` (and the git-ignored-but-tracked `artifacts/generated/operator-scripts/rehearsal-chain/restore-terminal-off.sh`, plus a new test) |
  | #3362 | Right before the press, the timer step samples the usage beat for 60 s and skips `HOST_NOT_QUIET` (non-counted) on P2's gap bounds | `src/production/successorPress.ts`, `src/commands/productionSuccessor.ts` |
  | #3364 | #3154's worker-thread usage poller, applied unchanged on main (#3122) | `src/commands/worker.ts`, `src/production/workerClaudeUsageDiagnostic.ts` |

- **Only these three are admitted, and only for the paths above.** Not admitted: P2's load threshold and sample window (relaxing them waits for a live beat-gap measurement after #3364 is installed), Decision 0173's counting, any START card, and every other held engine PR.
- **How each merges.** This record is his merge. Each PR then merges only under its own gates:
  - the label on #3360, and the `lint` job re-run;
  - an exact-head independent review with no unresolved blocking finding, at most three rounds (#3364 needs a fresh one: #3154's PASS was for another head);
  - green required checks;
  - a clean `arcadia work merge-check --pr <n>` run immediately before it;
  - production Off.

  Each PR is presented to him as his merge.
- **Nothing is live until a go-broker release install and services restart,** which is its own gate. After #3361 merges, re-publish `recover-arcadia-host-services` with the new restart-implementation pin in the same Off window, or it refuses.
- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change. **When the admission closes:** every row has merged or been dropped, and Rowan or Signal notes that on #3360 and here.

## Admission (Mon 2026-12-07): #3366, Signal pauses and resumes the operator's Codex work for a quiet host (cause #3363)

The operator's request, in his Claude project thread "Arcadia Relay" on 2026-12-07 (05:32Z): "Signal should be able to tell Codex to pause whenever necessary, and then Signal should tell Codex when to resume. Is that possible?" He then answered two decision cards in that thread, both platform-verified taps from his own client:
- 05:39Z: "Queue, then throttle" on "How hard may Signal push Codex work that doesn't pause on its own?";
- 06:05:54Z (10:05 PM Pacific, Dec 6): "Admit it now" on "Admit the Signal pause/resume PR through Arcadia's engine freeze now?". That option's stated consequence was: "I write a small admission record in docs/strategy and label #3363 phase-cause. You merge that, then #3366 in an Off window."

This record carries that answer and does not widen it.

- **Why it needs this word.** Private Practice Now's Codex work loads the same Mac. Under that load the worker's beat gaps fail P2 `quiet_host` (#3189) and slow batches (#3122, #3276). This is not a named failed-night cause by the freeze's wording, so it needs this admission. The cause Issue is #3363. Rowan or Signal labels it `phase-cause` only after this section has merged.
- **Admitted through the freeze:** one PR, #3366, citing `Phase-cause: #3363`. It adds `arcadia host-yield status|pause|renew|resume`, a timed lease at `~/.arcadia/host-yield.json`. New heavy PPN commands wait on the lease (through PPN's companion gate, private-practice-now #972) and running Codex app processes are put in background priority (freeze is opt-in only). The `production liveness-check` timer re-sweeps an active lease and reverts an expired one. The engine paths are `src/hostYield/hostYield.ts`, `src/commands/hostYield.ts`, `src/commands/productionMomentum.ts` (the timer step only), `src/cli.ts` (command registration), `src/workspace/experimentGuard.ts` (four exempt rows) and `src/decisions/batchMerge.ts` (two classification rows), with their tests and the Signal, nightshift, COMMANDS and source-reference docs.
- **Only this is admitted.** A PR citing #3363 that changes any other engine path is not admitted. Not admitted: an automatic pause from `scripts/start-run.sh` or the successor press, P2's load threshold, any START card or script, Decision 0173's rules, the grant, any gate or workflow, and the Plan and Action files. Not changed: the phase `freeze-and-prove`, the engine freeze at `a5f041066`, and `current.json`.
- **How it merges.** Under its own gates:
  - an exact-head independent review, at most three rounds (head `81672999a`: round 2 approved with non-blocking findings);
  - green required checks;
  - a clean merge with `arcadia work merge-check --pr 3366` run immediately before it;
  - production Off.

  Its paths are authority-classified, so it is his merge. Nothing changes live until the worker's release install. Signal uses the lease only as the operator chose: throttle by default, freeze only on his word. Before Signal relies on throttling to pass P2, a measurement on the Mac needs his OK. Confirmation: the operator told Signal g16 in its chat on 2026-12-07, in his own turn, to merge "#3367 (admission), then #3366 only while production is Off" after a fresh independent review of each; the project-thread answers above were outside Signal's and Rowan's transcripts and are quoted from the PR's own description of them, not verified here.
- **When the admission closes:** #3366 has merged or been dropped, and Rowan or Signal notes that on #3363 and here.

## Admission (Tue 2026-12-08): N76 A, the QA reviewer's pull request body text (#3379, cause #3373)

The operator answered Signal g19's menu item N76 with "N76 A" (verbatim, a human-origin turn in Signal g19's session `158c9121-708a-4c29-8efd-cf77755452c5`, answered before 12:20 PM Pacific on 2026-12-08; the host clock read 11:33 AM when the menu was posted). The menu's option A read: "Admit it to the engine freeze, then merge and install (recommended). I'd draft the `docs/strategy/current.md` section citing a Phase-cause Issue. It changes authority records, so it waits for your answer. Cost: a release install, and the install may need your terminal." This record carries that answer and does not widen it.

- **Why it needs this word.** A correct, test-only candidate cannot pass independent QA when its plan quotes a terminal escape sequence, because the QA reviewer reads the pull request body through `gh`, which rewrites control-character escapes into caret notation on read (Track 9's #3370, #3371 and #3372 were judged on that artifact). That is not a named failed-night cause by the freeze's wording, so it needs this admission. The cause Issue is #3373, which Rowan or Signal labels `phase-cause` only after this section has merged.
- **Admitted through the freeze:** one PR, #3379, citing `Phase-cause: #3373` (it carries no such line until this section merges). Its engine paths are `scripts/qa-plan-consistency.ts`, `src/qa/ghBodyText.ts`, `src/qa/prReview.ts`, `src/sessions/candidatePreservation.ts` and `src/sessions/writtenPullRequestBody.ts`, with its tests and the three byte-for-byte fixtures under `tests/fixtures/gh-caret-bodies/`.
- **Only this is admitted.** A PR citing #3373 that changes any other engine path is not admitted. Not admitted: #3372 and every other Track 9 candidate, any START card or script, Decision 0173's rules, the grant, any gate or workflow, and the Plan and Action files. Not changed: the phase `freeze-and-prove`, the engine freeze at `a5f041066` and `current.json`.
- **How it merges.** Under its own gates:
  - an exact-head independent review with no unresolved blocking finding (head `342693223e4a81fa5c6e3ce0ffb415b85ee56b5f`: PASS in round 3, https://github.com/pmark/arcadia/pull/3379#issuecomment-7511165367; the marker records "Loosens a gate: no" and "Blocking findings: none" and has no "Changes agent authority" line, so Signal reads that as unstated, not as "no");
  - green required checks, with `lint` passing once #3373 is labelled and the body carries the Phase-cause line;
  - a clean merge with `arcadia work merge-check --pr 3379` run immediately before it;
  - production Off.
- **Not covered by this record.** Installing a release containing #3379, a governed QA re-run of #3372, the real-reviewer replay (`pnpm reviewer-replay`, model spend) and any later Track 10 activation. Nothing changes live until the release install, and #3373 stays open until a rewritten or fresh body shows the fix.
- **When the admission closes:** #3379 has merged or been dropped, and Rowan or Signal notes that on #3373 and here.

## Admission (Thu 2026-12-10, night): "Yes, admit it through the freeze" on #3399

The operator wrote "You are free to merge" (verbatim, 2026-12-10T06:22:07Z, 10:22 PM Pacific on 12-09) in the Arcadia Relay project chat on claude.ai. At 06:32:55Z (10:32 PM Pacific) he was asked directly "Let PR 3399 through the engine freeze so I can merge it?" and tapped "Yes, admit it through the freeze". The consequence he read: open an admission Issue quoting his OK, label it phase-cause, cite it in the PR, record it here, merge once checks pass, and leave the loop off.

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze:** one PR, #3399 (the simplified production loop), citing `Phase-cause: #3401`. Its engine paths are `src/loop/**`, `src/commands/loop.ts`, the one `registerLoopCommands(program)` line in `src/cli.ts`, the loop's rows in `src/workspace/experimentGuard.ts` and `src/decisions/batchMerge.ts`, and their tests and fixtures.
- **Only this is admitted.** A PR citing #3401 that changes any other engine path is not admitted. Every other held engine PR stays held.
- **The loop stays off.** It shares no state with `src/production/tick.ts` and does nothing until `ARCADIA_LOOP=1` and `arcadia loop enable` are both set. Neither is part of this admission.
- **How it merged.** Three independent review rounds, each blocking finding fixed (final head reviewed in round 3, its one blocking finding fixed in `a5beeb5`), and green required checks.
- **Labelling note.** #3401 was labelled by the Claude Code session that built #3399, on the operator's tap above, not by Rowan or Signal.
- **When the admission closes:** #3399 has merged or been dropped.

## Admission (Thu 2026-12-10, night): "Yes, admit it" on #3403

At 2026-12-10T06:42:49Z (10:42 PM Pacific on 12-09), in the Arcadia Relay project on claude.ai, the operator was asked "Let the dry-run PR 3403 through the engine freeze too?" and tapped "Yes, admit it". The consequence he read: open an admission Issue quoting his answer, cite it in PR 3403, and it can merge after 3399 once checks pass; the loop stays off.

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze:** one PR, #3403 (`arcadia loop dry-run`), citing `Phase-cause: #3405`. Its engine paths are `src/loop/dryRun.ts`, `src/loop/index.ts`, the `loop dry-run` verb in `src/commands/loop.ts` and its row in `src/workspace/experimentGuard.ts`, and their tests and docs.
- **Only this is admitted.** A PR citing #3405 that changes any other engine path is not admitted. Every other held engine PR stays held.
- **The loop stays off.** The dry run simulates on a scratch copy with a launcher that spawns nothing and never writes the loop's state folder. This admission sets neither `ARCADIA_LOOP=1` nor `arcadia loop enable`.
- **Labelling note.** #3405 was labelled by the Claude Code session that built #3403, on the operator's tap above, not by Rowan or Signal.
- **When the admission closes:** #3403 has merged or been dropped.

## Admission (Thu 2026-12-10, night): "You can admit any PR through the engine freeze" on #3400

The operator wrote "You are free to merge" (verbatim, 2026-12-10T06:22:07Z, 10:22 PM Pacific on 12-09) in the Arcadia Relay project chat on claude.ai, relayed to #3400's thread as covering it after #3398 and #3399 land. At 06:43:24Z (10:43 PM Pacific) he wrote, verbatim: "I'm going to bed. You can admit any PR through the engine freeze. Just get it done please."

- **The phase stays `freeze-and-prove`** and the engine stays frozen at `a5f041066`. `current.json` does not change.
- **Admitted through the freeze:** one PR, #3400 (the operator web app), citing `Phase-cause: #3410`. Its engine paths are `apps/web/**`, the `- apps/web` line in `pnpm-workspace.yaml`, the `apps/web` entries in the root `package.json` lint scripts, and the matching `pnpm-lock.yaml` changes.
- **Only this is admitted.** A PR citing #3410 that changes any other engine path is not admitted. Every other held engine PR stays held.
- **Live wiring stays off.** No runtime path imports the web app's `operatorAppHandler`; mounting it in the host is later work, not part of this admission. `apps/dashboard` and `src/production/` are untouched.
- **How it merges.** Independent review of the final change set with no unresolved blocking finding, green required checks, and a clean merge.
- **Labelling note.** #3410 was labelled by the Claude Code session that built #3400, on the operator's words above, not by Rowan or Signal.
- **When the admission closes:** #3400 has merged or been dropped.

## Admission (Thu 2026-12-10): the live coordinator chat in the operator app (#3404, cause #3407)

The operator wrote "I'm going to bed. You can admit any PR through the engine freeze. Just get it done please." (verbatim) at 2026-12-10T06:43:24Z (10:43 PM Pacific on 12-09) in the Arcadia Relay project chat on claude.ai, about the overnight slate that includes this PR. This record carries that answer for #3404 and does not widen it.

- **Admitted through the freeze:** one PR, #3404, citing `Phase-cause: #3407`. Its engine paths are all under `apps/web/`: the coordinator chat server (`server/coordinator.ts`, `server/agentSdkRuntime.ts`), its routes in `server/handler.ts`, the flag in `server/host.ts`, `server/dev.ts` and `server/vitePlugin.ts`, the conversation view, client and contract files, styles, README and tests. No root `src/`, root `package.json` or lockfile change.
- **The chat stays off.** Nothing answers until the host process sets `ARCADIA_COORDINATOR_CHAT`, and this admission sets nothing. When on, the coordinator can only read the Project's repository. Not changed: the phase `freeze-and-prove`, the engine freeze at `a5f041066`, and `current.json`.
- **How it merges.** After #3400, which it is stacked on, under its own gates: an exact-head independent review with no unresolved blocking finding, green required checks, and a clean merge.
- **When the admission closes:** #3404 has merged or been dropped, noted on #3407.

## Admission (Thu 2026-12-10, night): standing "admit any PR" for the loop follow-ups

The operator wrote (verbatim, 2026-12-10T06:43:24Z, 10:43 PM Pacific on 12-09, Arcadia Relay project chat on claude.ai): "I'm going to bed. You can admit any PR through the engine freeze. Just get it done please."

- **Admitted under it:** the loop follow-up PR (branch `claude/project-thread-enx8oo`, after #3399), citing `Phase-cause: #3408`. It fixes the gaps the dry run (#3403) found. Its engine paths are `src/loop/**`, `src/commands/loop.ts` and the loop's row in `src/workspace/experimentGuard.ts`, plus their tests.
- **The phase stays `freeze-and-prove`.** `current.json` does not change, the frozen engine is untouched, and the loop stays off.
- **The operator's words reach further.** They cover other PRs too, and each must cite its own `phase-cause` Issue that quotes them. This section records only the loop follow-up.
- **#3399 merged** at 291dc25, which closes the admission above.

## Admission (Thu 2026-12-10): the operator app's switch-on, `arcadia loop serve` and the Agent SDK dependency (cause #3411)

The operator wrote "I'm going to bed. You can admit any PR through the engine freeze. Just get it done please." (verbatim) at 2026-12-10T06:43:24Z (10:43 PM Pacific on 12-09) in the Arcadia Relay project chat on claude.ai. This record carries that answer for the one PR citing `Phase-cause: #3411`, the follow-on to #3404, and does not widen it.

- **Admitted through the freeze:** that PR only. Its engine paths: `apps/web/**` (new `server/serve.ts` and its test, an error-handling fix in the coordinator, README), `apps/web/package.json` and `pnpm-lock.yaml` (adds `@anthropic-ai/claude-agent-sdk`), `src/commands/loop.ts` (a new `loop serve` command) and `src/workspace/experimentGuard.ts` (its classification row, guarded).
- **Everything stays off.** `arcadia loop serve` refuses unless `ARCADIA_OPERATOR_APP=1`, and the coordinator answers only with `ARCADIA_COORDINATOR_CHAT` also set. Serving never ticks, enables or launches the loop. Nothing here sets a flag or installs anything on the host. Not changed: the phase `freeze-and-prove`, the engine freeze at `a5f041066`, `src/production/**`, and `current.json`.
- **How it merges.** Under its own gates: an exact-head independent review with no unresolved blocking finding, green required checks, and a clean merge.
- **When the admission closes:** the PR has merged or been dropped, noted on #3411.

## Admission (Thu 2026-12-10, night): the loop timer and Discord digest, under the standing "admit any PR"

These are admitted under the operator's words recorded above: "I'm going to bed. You can admit any PR through the engine freeze. Just get it done please." (2026-12-10T06:43:24Z).

- **Admitted:** the loop timer and Discord digest PR (branch `claude/project-thread-enx8oo`, after #3409), citing `Phase-cause: #3413`. Its engine paths are `src/loop/**`, `src/commands/loop.ts` and the loop's rows in `src/workspace/experimentGuard.ts`, plus their tests.
- **Both are off by default.** The timer does nothing while the loop is off. The digest sends nothing until `arcadia loop discord on`. Nothing is installed.
- **#3409 merged** at 9b1c60b, which closes the loop follow-ups admission above.

## Admission (Thu 2026-12-10): the voice preview and the shared phone session (cause #3417)

The operator wrote "I'm going to bed. You can admit any PR through the engine freeze. Just get it done please." (verbatim) at 2026-12-10T06:43:24Z (10:43 PM Pacific on 12-09) in the Arcadia Relay project chat on claude.ai, and at 2026-12-10T18:10:13Z chose "Admit it inside PR 3416" on a decision card in that project's thread. This record carries that answer for PR #3416, citing `Phase-cause: #3417`, and does not widen it.

- **Admitted through the freeze:** PR #3416 only. Its engine paths: `apps/web/**` (the voice preview, the shared session hub `server/session.ts` and its routes, tests, README) and `src/commands/loop.ts` (the session switch in `loop serve`'s start line, and Ctrl-C closing open event streams).
- **Everything stays off.** The browser side runs only with `?voice=1`, and the shared session only with `ARCADIA_OPERATOR_SESSION=1` on the host. Every write still goes through the operator API's existing verbs. Nothing ticks, enables or launches the loop. Not changed: the phase `freeze-and-prove`, the engine freeze at `a5f041066`, `src/production/**`, and `current.json`.
- **How it merges.** Under its own gates: an exact-head independent review with no unresolved blocking finding, green required checks, and a clean merge.
- **When the admission closes:** the PR has merged or been dropped, noted on #3417.

## How it is enforced

_While the phase is `paused` (from 2026-12-10, above), the freeze check and the night check below are inactive. The table describes how they work when a freezing phase is set again._

| Guard | Where | What it does |
|---|---|---|
| Freeze check | CI's required `lint` job, every PR | Reads the strategy from the PR's **base** revision, so a PR cannot switch the guard off for itself. Fails a PR that changes an engine path unless its body has a line `Phase-cause: #N` and Issue #N carries the label `phase-cause`. Renames count on both sides. Also fails a PR that changes a guard file (`current.json`, the guard script, the two workflows) and engine paths together |
| Track check | `.github/workflows/strategy-track.yml`, at 8:15 AM and 9:15 PM Pacific | Goes red when an engine change reached main outside the freeze rule; when the strategy's phase or freeze changed without a checkpoint verdict; in the morning run only, when last night (9 PM to 8 AM Pacific) produced no worker merge; or when the checkpoint passed four hours ago with no verdict. It also prints an audit listing every engine change since the freeze and how each passed |
| Session start | `AGENTS.md`, "Current strategy" | Every Codex, Claude Code and OpenCode session reads this page |

**To let a fix through:** label its Issue `phase-cause`, only for a cause that failed a night, is named above (#2976 to #2978), or is admitted by a checkpoint verdict. Then add `Phase-cause: #N` to the PR body and re-run the lint job.

**What is honour-system, and audited:**
- **Labels.** Anyone with triage access can add the label, and agents share one GitHub identity, so the guard cannot tell who added it. Only Rowan or Signal applies it.
- **The worker exemption.** It is by branch name (`<agent>/<action>-<YYYYMMDD>T<9 digits>Z`). Day-lane `arcadia go` sessions get the same branch shape, so they must not open engine PRs from such a branch during the freeze.
- **The audit.** Signal reads the track job's list each morning and checks that each cited cause matches its change.

**To change the strategy** (record the checkpoint verdict, move to the next phase, change the freeze): use a PR that changes only `docs/strategy/`, citing the operator's words or the Decision that made the change. A phase change must record `checkpoint.verdict` in the same PR, on or after the checkpoint time. Before a verdict is on record, the lint job refuses an early verdict and any other loosening: moving the checkpoint later, lowering the night minimum, or changing the freeze. After one is recorded it no longer judges strategy changes (see the verdict section). Tightening, such as adding `extraPaths`, needs no verdict. Never change the strategy or its guard in the same PR as engine code. That rule applies even to a night worker whose Action edits `.github/` together with `src`: that worker is refused, as `.github/` is the operator's merge anyway.

The guard's code is `.github/scripts/strategyGuard.ts` and its tests are in `tests/strategy-guard.test.ts`. It lives under `.github/`, not `scripts/`, because `scripts/` is a runtime path, and changing it would make the installed engine stale.

## Admission (Thu 2026-12-10): PR #3402, the parking switch

The operator wrote, verbatim, at 2026-12-10T06:43:24Z in the Arcadia Relay project thread: "I'm going to bed. You can admit any PR through the engine freeze. Just get it done please." Under that OK, PR #3402 (`ARCADIA_PARK`, `src/parked/parked.ts`) is admitted with `Phase-cause: #3406`. It changes no behavior while `ARCADIA_PARK` is unset, and it stays unset. The phase, the freeze revision and `current.json` do not change.
