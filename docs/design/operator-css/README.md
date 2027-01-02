# Operator CSS: who owns what, and what depends on what

This map covers the operator web app's styles (`apps/web/src/styles/`). It
tells an agent which part of the former 7,100-line `app.css` to read for a
change, what else that part leans on, and which rules must keep their order.
It describes the CSS at revision `bbb00ea6126e755967936f1aa2549252465fa116`.

**app.css is now split into ordered parts.** Each of its 56 banner sections is
a file under `src/styles/app/`, and `app.css` imports them in their original
order. The cascade (`css-inventory.mjs --compare bbb00ea6`) and the built CSS
are unchanged. The concise current map, with each part, its former line range,
its components, its dependencies and the checks, is
[`apps/web/src/styles/README.md`](../../../apps/web/src/styles/README.md).
**Line numbers below are lines of the single app.css at the pin.** To find
one, take the part whose "Was" range holds line *N*; the rule is at line
*N − start + 1* of that part. `css-inventory.mjs --expanded` prints the current
`file:line` of every rule.

- **The generated half:** [inventory.generated.md](inventory.generated.md). It
  lists every condition with its line numbers, every state selector, each
  section with its related components, the keyframes, the classes styled in
  more than one section, and the run-time custom properties. It also holds the
  baseline fingerprints. To refresh it, run
  `node apps/web/scripts/css-inventory.mjs --write`. The script also prints
  `--json` (the full inventory, including every class's consumers) and
  `--expanded` (one line per rule: `file:line | conditions | selectors |
  declarations`).
- **The baseline:** [baseline.md](baseline.md). It pins the revision and
  records the test, build and browser results before any change. It also holds
  the benchmark briefs and the correctness rubric for later moves.
- **The benchmark:** [benchmark.md](benchmark.md) compares bounded reads on
  the original, extracted and consolidated styles and records the repeat protocol.

## Entry points and import order

The browser applies the sheets in this order, and the order decides ties
between rules of equal specificity:

1. `src/main.tsx` imports `./styles/app.css`.
2. `app.css` holds no rules. It imports `./fonts.css`, `./tokens.css` and
   then `./app/010-scope.css` … `./app/570-shared-next.css`, in order. Vite inlines
   each import where it stands. `scripts/css-sources.mjs` walks the same graph,
   and fails on a missing import, a cycle or a sheet imported twice.
3. `src/main.tsx` imports `./styles/vision.css`. It comes last, so it wins
   ties against app.css. It overrides `.btn` inside `.vision-page` and
   `.vision-landmarks`, and `.catchup` at 48rem.

`CardPattern.tsx` imports `styles/card-pattern.css`. Its narrowly scoped rules
own the SVG masks and loading animation, and the literal check includes that
sheet. There is no CSS module, `@layer` or CSS nesting.
`css-inventory.mjs` refuses `@layer` and nesting if they appear. Every class is
global.

| File | Owner | Notes |
|---|---|---|
| `fonts.css` | Type pack (DESIGN.md §3) | Three self-hosted `@font-face` rules. |
| `tokens.css` | **Generated** by `scripts/build-tokens.mjs` from `docs/design/tokens/*.json` | Never edit it by hand. It holds light `:root`, dark `:root[data-scheme="dark"]`, `@media (prefers-color-scheme: dark) :root:not([data-scheme="light"])` and the phone type sizes in `@media (max-width: 700px)`. `build-tokens.mjs` also writes `src/design/tokens.ts` and checks AA contrast. |
| `app.css` and `app/*.css` | Every place and component | `app.css` only orders the parts. The 56 parts hold 1,302 rules, one `---------- Title ----------` banner each. See the next section and the parts table. |
| `vision.css` | Vision page (`views/Vision.tsx`, `views/VisionLandmarks.tsx`) | The only sheet with literal colours: the landmark gradients. `literals.test.ts` checks `.tsx` files. The sheets' own raw values are inventoried as scoped exceptions in [literal-exceptions.json](literal-exceptions.json), and `design/cssLiterals.test.ts` fails on a new one. |

Tests that read the CSS as text, and so pin wording or rules in it:
`design/attention.test.ts`, `design/phoneControls.test.ts`,
`views/roomComposer.test.ts`, `views/routedPair.test.ts`, `views/room.test.ts`,
`views/thread.test.ts`, `client/back.test.ts`, `a11y/roomComposer.test.tsx` and
`a11y/brief.test.tsx`, plus `design/hidden.test.ts`. Several also read
`tokens.css`. They read app.css's rules through `appCss()` in
`scripts/css-sources.mjs`, which returns the parts' text in import order, so a
rule can move between parts without the tests changing.

## Layers inside app.css

app.css has three kinds of section. Banners give coarse ownership only. Many
features begin under a plain comment inside another banner, so the
generated section table can file a feature under the wrong name. Line ranges
below come from `--expanded`.

### 1. Shared foundations (within lines 9–1466, between the early features)

Every place depends on these. A change here reaches every feature.

| Lines | Section | What it owns | Main consumers |
|---|---|---|---|
| 9–40 | Scope | `--tint-cast` and the sky custom properties. Maps `--scope-accent-*-light/dark` (set inline by `design/brand.ts` `brandStyle`) onto `--color-brand-accent*` for `[data-branded]`, in both schemes. | `App.tsx`, `views/Settings.tsx`, `views/NewProject.tsx` |
| 41–102 | Base | box-sizing; the `html, body` sky gradient (`--sky-zenith`/`--sky-horizon`, set by `sky/controller.ts`); text breaking; the focus ring; `.scene-sky` | everything |
| 103–146 | Type roles | `.t-display` … `.t-small`, `.muted`, `.sr-only` | everything |
| 147–217 | Shell | `.shell`, sticky `.chrome`, `.wordmark`, header nav `.places`, `.chrome-tools`, `.main` | `App.tsx` |
| 218–273 | Surfaces | `.panel`, `.stack`, `.stack-group`, `.row`, `.row-tight`, `.grow`, `.one-line` | everything |
| 274–421 | Controls | `.btn` and its variants, `.seg`/`.seg-item`, `.switch`, `.field` and form controls (DESIGN.md §5a) | everything |
| 422–533 | Status glyph, Brand mark | `.glyph` and its `glyph-*` keyframes, `.mark`, the Arcadia mark and its ping | `StatusGlyph.tsx`, `ArcadiaMark.tsx`, `App.tsx` |
| 534–569 | Route, Badges | `.route` stops, `.badge`, `.count` | `Route.tsx`, `App.tsx` |
| 1076–1117 | Sheet | `.scrim`, `.sheet` (z = overlay + 1), `fade-in`/`sheet-in` | every sheet |
| 1142–1182 | Loading/empty/error | `.loading`, `.empty`, `.error`, `.stale`. It also holds the app-wide `prefers-reduced-motion: reduce` rule (1165) and the first `prefers-reduced-transparency` rule (1174). | everything |
| 1183–1466 | "Sizes" | Size classes (`.sz-*`) for glyphs, marks and insignia, then several features filed under plain comments: card answers, the Portfolio TaskBar and "What the bars mean", the room/view panes and the views pill (`max-width: 700px`, `900px`), and Markdown inside bubbles | `Portfolio.tsx`, `Project.tsx`, `Markdown.tsx` |

### 2. Feature sections

Each row gives the feature, every place its rules live (dated passes
included), and the components that render it.

| Feature | Rules at (app.css lines unless noted) | Components |
|---|---|---|
| Portfolio and project tiles | 570–599, 1245–1305 (TaskBar), 3480–3516 (compact rows) | `views/Portfolio.tsx`, `design/taskBar.ts` |
| Decision card (cards, options, fix-it) | 600–720; option labels in Base 41–102; 3517–3525 (permissions); 4557–4602 (one-tap answer-soon, consequence column); 7040– (Compass options) | `DecisionCardView.tsx`, `ThreadCard.tsx`, `Compass.tsx`, `client/answerSoon.ts` |
| Card evidence | 721–879; 3526–3541 (icon evidence, phone) | `CardEvidence.tsx`, `Closeout.tsx` |
| Project page | 880–914, 1316–1439 (panes, views pill), 3551–3596 | `views/Project.tsx` |
| Conversation and messages | 915–1015 (`.convo`, `.msg`, `.bubble`, sticky `.composer` at 986); 3715–3777 (dates, code copy, Now list); 4534–4556 (spring-in) | `Conversation.tsx`, `TaskSession.tsx`, `Room.tsx` |
| Map | 1016–1075 | `views/ProjectMap.tsx` |
| Crew | 1118–1141, 4174–4326 | `views/Crew.tsx`, `Insignia.tsx` |
| Focus Board | 1467–1680; 2147–2340 (compact index, since-you-were-away); 5725–5815 (Focus line); 6850–7039 (phone pass) | `views/Focus.tsx`, `StepSheet.tsx`, `TaskRow.tsx`, `ActiveWork.tsx` |
| Voice preview, captions, switcher, remote, pairing | 1681–2016; 3344–3364, 3414–3424 (folded captions: the strip's three rules moved into part 220 on 2026-12-21, the dock's two stay in 290; see [moves/](moves/2026-12-21-captions-work-list.md)) | `VoiceDock.tsx`, `Switcher.tsx`, `views/Remote.tsx` |
| Header activity popover | 1766–1831 | `App.tsx`, `components/Activity.tsx` |
| PR flow (merge dock) | 2017–2146 | `MergeDock.tsx` |
| Work started from a conversation | 2341–2379 | `Conversation.tsx` |
| Companion and corner row | 2380–2693. Defines the corner geometry `--corner-right/-bottom/-button/-row` on `:root`, with a 700px override. | `Companion.tsx` |
| Ask box, outbox, offline bar, push-to-talk | 2694–2860; 3671–3714 (on a step or task); 6229–6323 (room composer) | `AskBox.tsx`, `InlineAsk.tsx`, `AskParts.tsx`, `Outbox.tsx`, `OfflineBar.tsx`, `PictureTray.tsx` |
| New project | 3000–3236 | `views/NewProject.tsx` |
| Learned, Plans, jump-to-newest, Closeout, design rows | 3778–4173 | `views/Learned.tsx`, `views/Plans.tsx`, `Closeout.tsx` |
| Task session (queued notes, tool calls) | 4327–4383 | `views/TaskSession.tsx` |
| Zen mode and Zen composer | 4384–4533 (includes `Checklist.tsx`); 6611–6672 (`.zen-composer`, a fixed overlay at overlay + 1) | `views/Zen.tsx`, `ZenComposer.tsx`, `Checklist.tsx` |
| Work list groups | 4603–4621; 2862–2877 (rows, moved into part 240 after `.work-list ul` on 2026-12-21) | `design/work.ts` consumers, `TaskRow.tsx` (`WorkList`, no caller today) |
| Room | 4622–4847 | `views/Room.tsx`, `RoutedPair.tsx` |
| Thread | 4848–5063 | `views/ThreadView.tsx`, `client/chatScroll.ts` |
| Thread mark | 5064–5130 | `ThreadMark.tsx` |
| Back, Lab, experiment page, Velocity | 5131–5139 (Back), 5140–5198 (Lab), 5199–5418 (Velocity) | `client/back.ts`, `views/Lab.tsx`, `views/ExperimentPage.tsx`, `views/Velocity.tsx` |
| Outputs, Library, Places ("Where it runs"), receipts, Way | 5419–5639 | `Outputs.tsx`, `views/Library.tsx`, `components/Places.tsx`, `Receipt.tsx`, `WayPanel.tsx` |
| Settings | 5640–5724 | `views/Settings.tsx`, `views/PortfolioSettings.tsx` |
| Shared draft | 5816–5885 | `DraftPanel.tsx` |
| Back burner | 5886–6112 | `BackBurner.tsx` |
| Activity page, idea board | 6324–6610 | `views/Activity.tsx`, `ActivitySessions.tsx`, `views/IdeaBoard.tsx` |
| Catch me up | 6673–6766 | `CatchUpFab.tsx` |
| Voice menu | 6767–6849 | `views/VoiceMenu.tsx` |
| Compass | 7040–7101 | `components/Compass.tsx` |
| Shared next step (Project and Focus) | added after the baseline; part `570-shared-next` | `components/SharedNext.tsx` |
| Room display (`#/display`) | added after the baseline; part `590-room-display` | `views/Ambient.tsx` |
| One calm screen (`?one=1`) | added after the baseline; part `600-one` | `views/One.tsx` |
| Rover world | added after the baseline; part `610-world` | `views/World.tsx` |
| Vision page | vision.css 1–161 | `views/Vision.tsx`, `views/VisionLandmarks.tsx` |

### 3. Cross-feature passes (order-sensitive)

These dated sections override earlier rules across many features. They work
because they come later at equal specificity. Moving one, or moving the
feature rules it overrides past it, changes what wins. Treat each as
interleaved with the features it touches until a movement manifest proves
otherwise. Manifests: [moves/](moves/).

| Lines | Pass | What it reaches into |
|---|---|---|
| 2861–2999 | Polish for every width (2026-12-11; its first three rules, the work-list rows, moved to part 240) | `.btn`, `.panel`, `.card`, `.msg`, `.bubble`, `.main`, `.sheet`, `.t-*`, step rows. 19 of its 27 rules sit under `max-width: 700px`. |
| 3237–3441 | Minimal pass | the header (`.chrome-tools`, `.places .seg`, `.place-home`, `.nav-badge`, update), the folded caption dock (its strip moved to part 220), `.clamp` (`--clamp-lines`, set by `Clamp.tsx`) |
| 3442–3596 | Minimal pass 2 | Portfolio and Focus project rows, `.tile`, `.count`, evidence, project head, the dark-scheme badge ink |
| 3597–3670 | Quinn's phone check | `.switcher`, `.more-panel`, `.mark`, `.tile`, `.taskbar`, `.md-code`, targets |
| 5725–5815 | Phone header and Focus line | header `.places` on a phone (5773–5807), `.back-button`, `.focus-header`, `.card`, `.panel` |
| 6113–6228 | Floating controls stay off choices (issue 3631) | the corner strip, `.on-sky`, 44-unit targets, sheet top lines, header tool words at 2099px/859px |
| 6229–6323 | The room's composer | `.room-composer .ask-*`, `html:has(.room-composer)`, and the floating buttons while the composer has focus |
| 6850–7039 | Focus Board on a phone (2026-12-19) | Focus, active work, header `.places` at 700px and 370px, `.back-button`, `.nav-badge`, `.switch`, `.mic` |

## Cross-feature selectors and cascade dependencies

These rules couple features. Each must move with its dependants, or be proven
safe to separate.

### `.places`: two features, one class name

- `App.tsx:192` gives the header navigation `<nav className="places">` (Shell,
  line 172: flex, `flex: 1`, `min-width: 0`).
- `components/Places.tsx:64` gives "Where it runs" `<section className="places
  stack-group">` (line 5561 styles `section.places`).
- Because of that, Shell's `.places` rule (flex, `flex: 1`) also applies to the
  Library and Settings section. So does the phone rule at 5773 (`overflow:
  hidden; padding: 4px; margin: -4px`). The `.places .seg` and `.seg-item`
  rules (3244, 5778–5782, 6938–6942, 7015–7024) would match any segmented
  control inside that section.
- The 700px and 370px header rules use `.places:has(.seg)` and
  `[data-place=…]` (`App.tsx` sets `data-place` and `data-busy` on the nav),
  together with `.back-button`, `.place-home` and `.nav-badge`.
- Any extraction must keep the header `.places` rules and `section.places`
  together, or first rename one of the two. A rename changes behaviour and
  needs its own browser check. See "Deferred" in [baseline.md](baseline.md).

### Shell, composer and decision interactions

- **Choices push the corner aside.** `.shell:has(.main .options, .main
  .answer-soon, .main .fix-it) .corner::before` (6121) draws an opaque strip
  under the corner row at `z = overlay − 1` while a decision's options, a
  one-tap Undo or a fix-it is on the page. This depends on the Decision card
  (`.options`, `.fix-it`, 600–720), answer-soon (4557) and the Companion's
  corner geometry (2384). Its transparency variant is at 6148–6150.
- **A focused composer clears the corner.** On a phone, `.shell:has(.room-composer
  textarea:focus)` hides that strip (6135) and hides `.companion-fab`,
  `.companion-peek`, `.merge-fab`, `.jump-end-page` and `.catchup` (6319). The
  rule ties the room composer to the Companion, PR flow, Learned
  (`.jump-end-page`) and Catch me up.
- **A modal sheet takes the floor.** `.shell:has([aria-modal="true"])` hides the
  companion (2690).
- **The room composer turns off scroll anchoring.** `html:has(.room-composer)`
  sets `overflow-anchor: none` (6255). `client/stayPut.ts` and `chatScroll.ts`
  keep the composer in place themselves, and `check-composer-steady.mjs`
  proves it.
- **Three composer styles stack.** The plain `.composer` (Conversation, 986,
  sticky) is overridden by `.composer.note-edit` (4340). The ask box is styled
  in three places: base (2694), on a step or task (3671), and in the room
  (6229, `.room-composer`-scoped, so higher specificity). The Zen composer is
  separate, a fixed full-screen overlay (6611).
- **Catch me up gives way to the merge button.** `body:has(.merge-fab[data-shown]:not([hidden]))
  .catchup-fab` (6754, max-width 40rem) folds Catch me up to its mark when the
  merge button shows. vision.css then moves `.catchup` into the flow on the
  Vision page at 48rem (`.shell:has(.vision-page) > .catchup`).
- **Catch me up's second button raises the corner row** (530, issue 3991). Inside a
  Project the catch-up stands two buttons tall ("Just <project>" above it), so
  `html:has(.shell > .catchup .catchup-narrow)` redefines `--corner-row` to clear
  both and `.shell:has(> .catchup .catchup-narrow) .main` raises the page's bottom
  padding to match. Every reader of `--corner-row` (the corner strip, scroll
  padding, the caption dock, the room textarea) follows. The phone-controls
  `forms` check proves no floating button covers a form's buttons at the end of
  the page at 390 and 360 pixels.
- **Corner geometry.** `--corner-right`, `--corner-bottom`, `--corner-button` and
  `--corner-row` are defined once in the Companion section (2384, with a 700px
  override at 2391). Readers: `.merge-fab`, `.caption-dock`, `.jump-end-page`,
  `.catchup`, `.main` padding (2397), `main[data-labs]` (1682), the corner strip
  (6121) and the room textarea's `scroll-margin` (6244). Those rules must stay
  after the definition or within the same `:root` scope. A custom property does
  not depend on order, but its 700px override does.
- **Stacking.** The elevation tokens order the layers: `--elevation-scene-z`
  (sky), `--elevation-view-z` (`.shell`, sticky `.arrival`) and
  `--elevation-overlay-z` (`.chrome`, `.scrim`, the floating buttons, popovers).
  `.sheet`, `.switcher` and `.zen-composer` sit at overlay + 1, and the corner
  strip at overlay − 1.

### Shared controls restyled by features

The generated "Classes styled in more than one section" table lists 101
classes. The heaviest are `.btn` (11 sections, vision.css included), `.panel`
(9), `.grow` (8), `.row-tight` (7), `.seg-item` (7), `.glyph` (6), `.t-label`
(6), `.t-small` (6) and `.focus-header` (5). A change to any of them must read
every section listed.

## Conditions

All conditions, as at the pinned revision. The generated file lists each
block's line number.

| Condition | Blocks | What it is for |
|---|---:|---|
| `(max-width: 2099px)` | 1 | A narrower desk: header tool words hide, but the update word stays (6203) |
| `(max-width: 1199px)` | 1 | The open conversation fills the screen, so the page behind doesn't scroll and Catch me up isn't drawn over it (`250-companion`, added after the baseline; the same width as `useTalkCovers` in `client/ui.ts`) |
| `(min-width: 1200px)` | 1 | The open conversation is a column beside the page, which narrows to make room (`250-companion`, added after the baseline) |
| `(max-width: 900px)` | 2 | The project page goes to one column, its side panel goes static and the main padding narrows (902). The map pane hides the talk pane (1357). |
| `(min-width: 901px)` | 4 | A desk: the caption dock sits bottom right (1955). The one calm screen's list sits beside its front (`600-one`, added after the baseline). The rover world's details and its open rover show together, at the side (`610-world`, added after the baseline). The next step screen's cards get more room (`360-zen`, added after the baseline). It pairs with 900px; together they split at 900/901. |
| `(max-width: 859px)` | 1 | The update button's lead word hides (6208) |
| `(max-width: 700px)` | 30 | The phone. Type sizes in tokens.css, corner geometry, and 28 feature and pass blocks in app.css. |
| `(max-width: 700px) and (prefers-reduced-motion: no-preference)` | 1 | The busy dot on the header's first place breathes (5802) |
| `(max-width: 700px), (hover: none)` | 1 | Focus stage foot actions on a phone or touch device (2332) |
| `(max-width: 390px)` | 1 | Keep the message field wide when the composer also shows picture and microphone controls (`260-ask-box`). |
| `(max-width: 370px)` | 1 | The smallest phones: the header drops Back on top-level places, nav badges move onto the segment's shoulder, and the Focus "as of" date goes short (7010) |
| `(max-width: 40rem)` | 1 | Catch me up folds to its mark beside the merge button (6754). This is a rem breakpoint, so it moves with the text size, unlike the px ones. |
| `(max-width: 48rem)` | 1 | vision.css: the day route goes to one column and Catch me up joins the flow (144) |
| `(prefers-color-scheme: dark)` | 6 | **Scheme overrides.** Each dark rule is written twice: once as `:root[data-scheme="dark"] …` (the operator's choice) and once inside this media query as `:root:not([data-scheme="light"]) …` (the system's). The pairs are tokens.css 117/151, Scope 21/28, `.nav-badge` 3429/3433, `.count:not([data-tone])` 3469/3473, `.crew-count.nav-badge` 4288/4292 and `.thread-mark[data-sky]` 5122/5126. Keep each pair together. |
| `(prefers-reduced-motion: no-preference)` | 5 | Motion that only plays when allowed: the Arcadia ping (502), Focus arrivals (2244), message spring-in (4535), thread rise (4953) and draft arrival (5850) |
| `(prefers-reduced-motion: reduce)` | 6 | **Motion.** The app-wide cut of transitions and animations to 1ms (1165; `check-vision.ts` relies on it). Feature cuts: merge button (2102), companion (2662), answer-soon bar (4591), Catch me up spinner (6743), vision.css (155). |
| `(prefers-reduced-transparency: reduce)` | 2 | **Transparency.** `.panel`, `.chrome` and `.sheet` become opaque with no blur (1174). `.on-sky` and the corner strip become opaque (6148). |
| `print` | 3 | **Print.** Hides the merge button (2107), the companion (2682) and Catch me up (6748) |

The generated file also covers state conditions in selectors (`:hover`,
`:focus-visible`, `:has()`, `[data-state]`, `[open]`, `[aria-expanded]`,
`[data-scheme]` and 80 more), each with its count and first line.
