# Operator CSS: baseline before any change

This file pins the stylesheets, test results, browser results, benchmark
briefs and correctness rubric as they stood before any rule moved. Later
steps of the plan "Organize Operator CSS for agent-friendly maintenance" compare
against it. The ownership map is [README.md](README.md). The generated
inventory is [inventory.generated.md](inventory.generated.md).

## Pin

| What | Value |
|---|---|
| Repository revision | `bbb00ea6126e755967936f1aa2549252465fa116` (main, "Zen: use waiting time to reduce the operator's work, proposal only (REQ-06) (#3743)") |
| Stylesheet sizes | `app.css` 7,101 lines / 179,817 bytes; `tokens.css` 196 / 7,097; `vision.css` 161 / 3,669; `fonts.css` 22 / 801 |
| Expanded sequence | 1,333 style rules, 1,460 selectors, 4,151 declarations, 80 at-rules, 767 classes |
| Fingerprint, with source lines | `9805d364fe4de4675780c11383c1e893da2567e9d59ba0b97ac9a28b6852b253` |
| Fingerprint, cascade only (file:line dropped) | `b53935cf7fbeb7248b6e899d2782dabbb0f279c13917eafc687285f21b095d0f` |
| Built CSS | `dist/assets/index-DUHn7_PI.css`, 142.51 kB (gzip 23.57 kB); Vite's content hash names the file |
| Tools | Node 22.23.1, Vitest 4.1.8, Vite 7.3.8, Playwright 1.61 (Chromium, WebKit), macOS (Darwin 25.6.0) |

To reproduce the fingerprints, check out the revision and run
`node apps/web/scripts/css-inventory.mjs --json | jq .fingerprints`. The
script came after the revision, so copy it in from this PR first. It reads
only the stylesheets and `src/main.tsx` for the fingerprints. Classes and
consumers also read `.tsx` files.

**How a move is judged.** A move that only relocates rules, keeping their
order across the cascade (fonts → tokens → app → vision, or into new files
imported at the same point), must leave the *cascade-only* fingerprint
unchanged. The with-source fingerprint changes on any edit. Any change to
the cascade-only fingerprint means the expanded selector, declaration,
condition or order sequence changed. Diff
`css-inventory.mjs --expanded` with the `file:line` column cut, before
against after, to see exactly what changed.

## Test, build and browser results at the pin

All commands ran from the repository root on the pinned revision, with only
this PR's new files added. Those files change no CSS. The new
`css-inventory.test.ts` was excluded from the unit run so the baseline counts
only existing suites. Suites that start loopback servers fail with
`listen EPERM` inside the coding agent's sandbox, so every row below ran
outside it.

| Check | Command | Result |
|---|---|---|
| Unit and server tests (a11y excluded) | `pnpm exec vitest run apps/web --exclude 'apps/web/src/a11y/**'` | **Pass**: 115 files, 1,606 tests, 49 s |
| Accessibility suites (collected separately) | `pnpm exec vitest run apps/web/src/a11y` | **Pass**: 36 files, 326 tests, 53 s |
| Build (tokens, typecheck, bundle) | `pnpm --filter arcadia-web build` | **Pass**; the only warning is the existing one about a chunk over 500 kB |
| Phone layout in Chromium | `node apps/web/scripts/check-phone-controls.mjs all` (after build) | **Fail, already at the pin**: 124 checks ok, 8 fail. All 8 are the same target: `a.seg-item "Vision"` is 45×23 on `#/p/ppn`, `#/p/arcadia`, a task and a session, at 360 and 390 wide. That is under the 44 target. |
| Composer holds still (Chromium, WebKit) | `node apps/web/scripts/check-composer-steady.mjs` (after build) | **Pass**: 38 steps ok; "The field stayed put in every step." |
| Vision page | `node --import tsx apps/web/scripts/check-vision.ts` (after build) | **Pass** at 320 px and 1440 px, with touch, keyboard and reduced motion |
| Decision previews | `node apps/web/scripts/check-decision-previews.mjs` (with `vite` serving on 127.0.0.1:3030) | **Fail, already at the pin, reproduced twice**: the first 9 of 12 surface/size/scheme runs pass. The 10th, the room at 1280×780 (light), fails the "no overflow at normal text size" assertion (line 58). The script stops there, so the two dark runs at 1280 (Focus and room) never run. |
| CSS inventory (new) | `pnpm exec vitest run apps/web/scripts/css-inventory.test.ts` | **Pass**: 7 tests |

A later candidate must reproduce these results. Every pass stays a pass. The
two known failures may stay or get fixed, but the failing set must not grow,
and a fix must be reported as one.

### Defects found while taking the baseline (not fixed here)

1. **The project header's Vision link is under target on a phone.**
   `App.tsx:259` renders `<a className="seg-item">Vision</a>` inside the header
   `.places` nav, but not inside a `.seg`. The 44-unit rules for segments are
   all `.seg .seg-item` or `.places .seg .seg-item`, so this link gets none of
   them. `check-phone-controls.mjs` already fails on it.
2. **The room's icon preview overflows at 1280×780**
   (`check-decision-previews.mjs`, room surface, light scheme).
3. **`.places` names two features.** Shell's header rules (`.places` at 172,
   and on a phone `overflow: hidden; padding: 4px; margin: -4px` at 5773)
   also match "Where it runs" (`components/Places.tsx`, `section.places`) in
   the Library and Settings. Nothing visible is known to be wrong yet, but
   an extraction must not separate these rules. See the README.

## Benchmark briefs

These are representative maintenance tasks for measuring investigation cost
and correctness before and after reorganising. Each brief has a ground truth:
the rules a correct change must read, measured with
`node apps/web/scripts/css-inventory.mjs --footprint <classes>` (add `--list` for the
rules). A run of a brief records the CSS lines and bytes the agent read, its
tool calls, tokens in and out, wall time and the rubric score.

| # | Brief (as given to the agent) | Footprint classes | Ground truth at the pin |
|---|---|---|---|
| B1 | "On a phone, the Library's 'Where it runs' section looks clipped at its edges. Find every rule that styles it and say which come from another feature." | `places` | 17 rules in 5 sections, lines 172–7024, under 700px, 700px with no-preference motion, and 370px. A correct answer names Shell 172 and the phone 5773 rule as header rules leaking in through the shared class. |
| B2 | "Make the project header's Vision link a full 44-unit target on a phone without changing the other header places." | `seg-item places` | 22 rules in 9 sections, lines 172–7024. It must keep the 370px badge positioning and the `[data-busy]` dot (5803, 6927), and must pass `check-phone-controls.mjs targets`. |
| B3 | "Change the room composer's border to the strong line while the field is empty, and keep the Ask box on steps and tasks as it is." | `room-composer ask-box ask-composer ask-about ask-x` | 21 rules in 4 sections, lines 2695–6319. It must scope the change to `.room-composer`, keep the 700px focus rule (6319) and pass `check-composer-steady.mjs`. |
| B4 | "When a decision's choices are on the page, the strip behind the corner buttons should also appear for the Compass's options. What must change, and what else does the strip depend on?" | `corner options answer-soon fix-it companion-fab merge-fab` | 29 rules in 7 sections, lines 630–6759, under reduce motion, print, 700px, reduced transparency and 40rem. It must name 6121, 6135 and 6148–6150 and the `--corner-*` geometry (2384/2391). |
| B5 | "Badge numbers in dark mode should use the primary ink, not inverse. Change it everywhere it applies." | `nav-badge count crew-count thread-mark` | 23 rules in 6 sections. It must change both halves of every scheme pair (`[data-scheme="dark"]` and `prefers-color-scheme: dark` with `:not([data-scheme="light"])`) at 3429/3433, 3469/3473 and 4288/4292. Thread-mark 5122/5126 is ink on the sky, not a badge, so a correct answer leaves it alone. |
| B6 | "On a narrow phone, Catch me up folds to its mark when the merge button shows. Make it fold on the Vision page too, and keep printing and reduced motion right." | `catchup catchup-fab catchup-words merge-fab vision-page` | 28 rules in 4 sections across app.css and vision.css (vision.css comes later and wins ties). It must account for 6754–6760 (40rem), vision.css 147 (48rem), print 6748 and reduce 6743. |

**Baseline investigation cost (layout only).** Today every brief lives in
one file: `app.css`, 7,101 lines and 179,817 bytes (about 45k tokens at 4
bytes a token), plus vision.css for B6. A reader without this map must either
read the whole file or search it, and the rules for each brief are spread over
roughly 3,600 to 6,850 lines. With the map, a reader can target the sections
named in README.md. This baseline records only the layout and the ground
truth. **No agent run of these briefs is measured yet**, so no saving is
claimed. The plan's pilot step must run each brief at least once on this
layout and once on the candidate, with the same model and effort, and report
both.

## Step 2: extraction into ordered parts

`app.css` was cut at its 56 top-level banners into `src/styles/app/010-scope.css`
… `560-compass.css`. Each part is one contiguous range, kept verbatim apart from
trailing blank lines, and `app.css` now holds only its header and the imports,
in the original order. No rule was moved, merged or edited.
`fonts.css`, `tokens.css`, `vision.css` and `main.tsx` are unchanged. The
current map is [`apps/web/src/styles/README.md`](../../../apps/web/src/styles/README.md).
It is scored against the rubric below:

| Rubric line | Result |
|---|---|
| 1. Cascade sequence | `node apps/web/scripts/css-inventory.mjs --compare bbb00ea6126e755967936f1aa2549252465fa116` reports `cascade unchanged … 1333 rules, same selectors, declarations, conditions and order`. The cascade-only fingerprint is still `b53935cf…095d0f`. Counts: 1,333 rules, 1,460 selectors, 4,151 declarations, 80 at-rules, 767 classes. |
| 2. Import order | fonts → tokens → parts 010…570 → vision. A test checks that the order follows app.css's list, that the numbers ascend, that every part on disk is imported, and that no part imports another. Missing imports, cycles and repeats throw (`css-sources.mjs`). |
| 3–5. Overlaps, conditions, uncertainty | Nothing moved relative to anything else, so every overlapping pair, condition block and scheme pair keeps its place. Nothing needed to stay interleaved. |
| 6. Tests | Unit and server, a11y excluded: **pass**, 117 files, 1,627 tests. That is the pin's 115 files and 1,606 tests plus `css-inventory.test.ts` (15) and `design/cssLiterals.test.ts` (6). A11y suites on their own: **pass**, 36 files, 326 tests (the same as at the pin). Build: **pass**. The ten tests that read app.css now read `appCss()` with unchanged assertions. |
| 7. Browsers | The build emits **`dist/assets/index-DUHn7_PI.css`, 142.51 kB (gzip 23.57 kB), the same content-hashed file as at the pin**, so the shipped CSS is byte-identical. `check-phone-controls.mjs all`: 124 ok, the same 8 known failures (`a.seg-item "Vision"`). `check-composer-steady.mjs`: 38 steps ok. `check-vision.ts`: pass at 320 and 1440. `check-decision-previews.mjs` (Vite dev server, which inlines the nested imports itself): the same 9 runs pass, then the same known failure at the room, 1280×780 light. |
| 8. Cost | This step claims no investigation saving. The benchmark briefs are not yet run. |

**Raw values.** The 256 literals the sheets already hold (hex, colour functions,
and px other than ±1px, plus pt, rem, em, s and ms) are inventoried in
[literal-exceptions.json](literal-exceptions.json). Each is scoped to its file,
conditions, selector list and property. `design/cssLiterals.test.ts` fails on a
literal outside that inventory. It also fails on an exception that no longer
occurs (`css-literals.mjs --prune` drops those and never adds one). No literal
was remediated. Run-time custom properties are pinned to their suppliers:
`--scope-*` must be names `brandStyle` writes, read only under
`[data-branded]`, and `--clamp-lines` and `--swatch` come from their
components. The brand colours themselves are not assumed, so no contrast
check reads them.

## Correctness rubric for any later move

Score each candidate against every line. One failure fails the candidate,
unless the movement manifest explains the difference and a reviewer accepts
it.

1. **Cascade sequence.** The cascade-only fingerprint equals
   `b53935cf…095d0f`. If it differs on purpose, the manifest lists every
   changed expanded line (selector, declarations, conditions, position)
   with its reason.
2. **Import order.** `main.tsx` and any `@import` give the same effective order:
   fonts → tokens → app (and its parts in their original order) → vision. No
   new file is imported from a component.
3. **Overlaps.** For every moved rule, every other rule that sets the same
   property on a matching element keeps its relative order. This includes
   shorthands against longhands (`padding` and `padding-inline`, `background`
   and `background-color`, `inset`, `border` and `border-*`, `animation` and
   `animation-*`, `grid-template` and `grid-template-areas`), inherited
   properties (`color`, `font-*`, `line-height`) and custom properties read
   through `var()`. The manifest names the overlapping pairs it checked.
4. **Conditions kept whole.** Every condition in README.md's table keeps its
   blocks and contents. Each dark-scheme pair moves together, and the
   app-wide reduced-motion rule (1165) keeps covering everything after it.
5. **Uncertain means interleaved.** Where equivalence can't be shown, the
   fragment stays where it was, and the manifest says so.
6. **Tests.** The unit and server suites, the a11y suites (run on their
   own) and the build pass with at least the counts above. Tests that read
   CSS by path (listed in README.md) follow the moved rules, and their
   assertions are not weakened.
7. **Browsers.** `check-phone-controls.mjs all`, `check-composer-steady.mjs`,
   `check-vision.ts` and `check-decision-previews.mjs` give the same or better
   results. Visual or interaction differences are none, or each one is
   explained.
8. **Cost reported honestly.** Investigation savings are claimed only from
   measured brief runs, alongside the cost of the change itself and an
   estimated break-even.

## Step 3: consolidation where the cascade is proven safe

Six rules moved into their features' parts: the work-list rows from 270 to
240, and the folded caption strip from 290 to 220. Three fragments stayed
where the move could not be proven: the folded dock's own two rules in 290
and the badge-ink trio in 300. The manifest, with every moved rule's
positions, specificity, conditions, overlapping crossed rules, shorthands,
inheritance and custom properties, the retained fragments and the
computed-style results, is
[moves/2026-12-21-captions-work-list.md](moves/2026-12-21-captions-work-list.md).

Two tools now carry rubric lines 1 to 5 for any later move:

- `node apps/web/scripts/css-moves.mjs <rev>` writes the manifest and exits 1
  on a non-move edit or any crossed pair it cannot rule out (same importance,
  overlapping property, equal specificity, possibly one element, conditions
  that can hold together).
- `node apps/web/scripts/check-css-moves.mjs <rev> [--app]` compares every
  computed property of the affected elements, before and after, in Chromium:
  synthetic elements for each moved selector and for each overlapping pair,
  plus the built app's fixture pages with `--app`. It needs Chromium to launch,
  which the coding agent's sandbox refuses (`bootstrap_check_in … Permission
  denied`), so run it outside the sandbox.
