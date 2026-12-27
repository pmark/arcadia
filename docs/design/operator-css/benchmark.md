# Operator CSS context benchmark

## What was measured

The [baseline briefs and rubric](baseline.md#benchmark-briefs) define six
investigations. B3 is feature-local because its intended edit is scoped to the
room composer. B1, B2, B4, B5 and B6 cross component boundaries, feature
stylesheets, or shared visual state. The comparison pins three Git revisions:

| Role | Revision | Layout |
|---|---|---|
| Original | `bbb00ea6126e755967936f1aa2549252465fa116` | Monolithic `app.css` |
| Prior | `9ffdbcba52b16428edd7ea1e5539b35191c4ac04` | Ordered extraction |
| Candidate | `19867a38f90a5e4c752a11851c4053fb8ea6608f` | Proven consolidation |

These are the actual Project revisions. Parallel product work also landed in
the interval, so a difference across commits cannot be attributed to CSS
ownership alone. The [movement manifest](moves/2026-12-21-captions-work-list.md)
holds the separate equivalence evidence for the moves.

The allowance for the deterministic comparison was one pass per brief per
revision (18 probes) and one disposable B3 edit per original and candidate
(two pilots). A preliminary implementation run was repeated after correcting
the component search scope and map matching. The worker had no approved path
to launch independent model trials. The tests and replay commands make the procedure verifiable
without model calls or deployed services.

## Reproduce the measurements

Run from the repository root with the pinned commits in local Git history.

1. `node apps/web/scripts/css-context-benchmark.mjs probe`. This prints one JSON
   row per brief and revision. Add `--reads` to see the prompt, requested
   reads, search results and ordered CSS rules with source lines.
2. `node apps/web/scripts/css-context-benchmark.mjs pilot`. This writes the same
   patch into separately created temporary files on the original and the
   candidate, overlays each edit on its revision's stylesheets, compares the
   expanded cascade, and removes the files.
3. `pnpm exec vitest run apps/web/scripts/css-context-benchmark.test.mjs apps/web/scripts/css-inventory.test.ts`.
   Check map and tool-read accounting, the selector filter, and rejection of
   widened selectors or changes to the phone focus rule.

The probe uses identical bounded map and component searches plus the same
[ordered selector rule reader](../../../apps/web/scripts/css-inventory.mjs) on
each revision. Its map query returns up to five lines from the concise map
when present. Component search returns up to three matching lines per file.
The selector reader supplies conditions and the full declarations without
truncating matches. Its backing source reads are fresh for every probe. File
lists refer to files whose contents appeared in a result. `readBytes` sums
all returned text, `toolRequestBytes` includes even empty-result requests,
and `contextBytes` adds the brief. `cssFileBytes` sums the complete sizes of
the CSS files containing matching rules. It is a whole-file reading scenario.
It excludes extra dependencies identified by the rubric, so it is specific to
the pinned footprint classes. `elapsedMs` includes source loading and parsing.
These UTF-8 byte counts and tool timings describe the deterministic procedure.
Input tokens, cached input tokens and output tokens are each unavailable
(`null` in the JSON). The probe does not convert bytes to tokens.

## Results

Each triple is original / prior / candidate. File counts and read bytes
describe returned evidence. Context bytes also include requests and the brief.
Every row used three logical reads. Run `probe --reads` for paths and excerpts.

| Brief | Files | Read bytes | Context bytes | Elapsed ms | Selector rules |
|---|---:|---:|---:|---:|---:|
| B3, feature-local | 4 / 8 / 8 | 4,082 / 5,039 / 5,039 | 4,804 / 5,761 / 5,761 | 917 / 4,033 / 2,276 | 21 / 21 / 21 |
| B1, cross-cutting | 7 / 12 / 12 | 4,113 / 5,242 / 5,242 | 4,701 / 5,830 / 5,830 | 1,315 / 4,415 / 2,026 | 17 / 17 / 17 |
| B2, cross-cutting | 9 / 18 / 18 | 5,885 / 7,086 / 7,100 | 6,468 / 7,669 / 7,683 | 927 / 2,783 / 2,128 | 22 / 22 / 22 |
| B4, cross-cutting | 19 / 26 / 26 | 11,514 / 12,936 / 12,981 | 12,310 / 13,732 / 13,777 | 680 / 2,996 / 2,174 | 29 / 29 / 29 |
| B5, cross-cutting | 22 / 28 / 28 | 13,117 / 13,835 / 13,835 | 13,767 / 14,485 / 14,485 | 658 / 2,262 / 2,055 | 23 / 23 / 23 |
| B6, cross-cutting | 5 / 8 / 8 | 7,025 / 7,260 / 7,260 | 7,789 / 8,024 / 8,024 | 382 / 2,153 / 2,103 | 28 / 28 / 28 |

**Feature-local.** The four B3 files with matching rules total 13,857 bytes
after the split, down 92.3% from 179,817. That exceeds the proposed 50%
reduction for this whole-file scenario. The bounded CSS result grew from
3,271 to 3,605 bytes as paths became longer. With 623 bytes of map excerpts
and the other reads, the transcript grew by 19.9%. It is unchanged from the
prior split. The proposed 30% actual-input reduction remains unmeasured.

**Cross-cutting.** Candidate whole-file footprints for B1, B2, B4, B5 and B6
were 15,810, 39,357, 28,494, 20,186 and 13,891 bytes. Bounded transcripts totaled
49,799 bytes, up 10.6% from the original 45,035 and 0.1% from the prior 49,740.
The candidate includes 2,833 bytes of map excerpts across those briefs.
Bounded bytes increased for every cross-cutting brief relative to the original.

**Correctness coverage.** All three revisions returned the six expected
selector counts, with the matched conditions and cascade order. B1 includes
the shell and phone `.places` rules. B2 includes the 370px badge and busy-dot
rules. B3 includes the shared Ask box and phone focus rules. B4 returns
the options and strip rules but misses the `--corner-*` definitions on
`:root`. B5 returns the scheme pairs and thread-mark rules. It takes judgment
to distinguish the badge ink from the thread-mark ink. B6 includes both
sheets, print and reduced motion, and both width conditions. The excerpts do
not trace inherited values, token suppliers or all component call sites.
These omissions apply across the three revisions. Selector counts show no
regression. There are no independent answers to score for quality.

## Pilot and break-even

| B3 edit and verification | Original | Candidate |
|---|---|---|
| Edited file | `src/styles/app.css` | `src/styles/app/510-room-composer.css` |
| Source files / bytes loaded for verification | 5 / 192,786 | 64 / 205,234 |
| Script elapsed | 543 ms | 2,888 ms |
| Expanded rule checks | One scoped addition, 1,333 existing rules preserved | One scoped addition, 1,387 existing rules preserved |

Both pilots add the strong border only to a room Ask box containing a
placeholder-shown textarea. The verifier compares every existing selector,
condition and declaration in order, including the shared Ask box and phone
focus rule. This static pilot did not run the patched app, exercise browser
interactions, or measure model discovery or review effort. The slower candidate
timings include loading more Git blobs and cannot predict app performance.

The one-time costs include inventory ([#3746](https://github.com/pmark/arcadia/pull/3746)),
extraction ([#3747](https://github.com/pmark/arcadia/pull/3747)), consolidation
([#3761](https://github.com/pmark/arcadia/pull/3761)), independent review and
the benchmark. Open-to-merge elapsed times were 11m 35s, 215m 48s and 72m 34s.
Those intervals include CI and waiting and omit pre-PR work. The PRs do not
report measured migration or review minutes or complete token totals. The 18
reported probes and two static pilots sum to 46.94 seconds of script wall time.
The final pilot verification added 6.02 seconds. Those subtotals exclude the
preliminary run, harness and report work, and review. Total program cost is unknown.

To estimate break-even in active worker-minutes, divide `migration + review +
benchmark` by `mean minutes saved per comparable, verified edit`, weighting
local and cross-cutting edits by their maintenance frequency. No finite estimate
is supported by observed agent savings. As a sensitivity example, if migration,
review and benchmarking cost 120, 30 and 30 active minutes, then saving one,
two or five active minutes per edit would pay back in 180, 90 or 36 edits.
Zero or negative time saved yields no finite break-even. A model-cost estimate
would price uncached input, cached input and output consistently on both sides.

## Agent trials when inference is available

Before any model run, record the allowance for the entire batch, including
review and both pilots. One matched pair for each brief plus one pilot per
revision requires 14 sessions. Three matched pairs plus those pilots requires
38. Choose three only if that total and the per-session limits fit. If the
allowance is exhausted, record unfinished pairs and keep them out of paired
aggregates. Record model ID and build, reasoning effort, runtime version,
enabled tools, per-session cap, exact prompts, revision, trial order and the
actual permission receipt when required.

- Start each trial with a fresh context, its revision alone, the corresponding
  brief from [the baseline](baseline.md#benchmark-briefs), and the same extra
  instruction: “Investigate only. Identify affected selectors, consumers,
  rule order, shared dependencies and validation commands. Cite file and line.
  Report anything you could not establish. Make no edits.” Keep the expected
  answer and the other revision's transcript outside the context. Alternate
  which revision goes first. Keep tools and environment matched. Permit normal
  targeted `rg` and bounded reads in both layouts and charge any map,
  instructions, tool declarations, tool calls and returned text the model sees.
- Save final answers and score them without revision labels using the ground
  truth and rubric in the baseline. Record each missed or misidentified
  dependency, including new dependencies verified at a later revision. Report
  correctness and missing dependencies per brief. Compare matched trials of
  comparable correctness and report any excluded or failed trial separately.
- For each session, record elapsed time, distinct files, bytes of returned
  text including duplicates, tool calls, actual total input, cached-input
  subset and actual output from the runtime. If the runtime reports separate
  input and cache categories, normalize to total and cached subset before
  comparing. Keep unavailable counters blank. A pinned tokenizer, if used,
  estimates a serialized footprint and needs its own column and version.
- Run B3 once per revision in disposable copies with the same wording minus
  “Investigate only” and “Make no edits.” Ask for the edit, the focused room
  composer tests and `check-composer-steady.mjs` after the build. Score the
  empty-room and non-room cases, mobile focus behavior, and checks run. Capture
  setup, discovery, editing, verification, review and rework. Keep the patch
  out of the delivery branch. Report the pilot separately from investigations.

After each CSS ownership-map or import-boundary change and at the first CSS
maintenance review each month, run `probe` against the original pin, the last
measured ownership revision, and the new revision. Save the new SHA with the
report as the next prior baseline and preserve the original pin. If inference
is authorized, repeat the fixed model trials with the same protocol. Track a
tool or model change as a separate series. The command takes explicit SHAs,
for example `node apps/web/scripts/css-context-benchmark.mjs probe bbb00ea6 19867a38f HEAD`.
