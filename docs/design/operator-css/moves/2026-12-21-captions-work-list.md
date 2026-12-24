# Movement manifest, 2026-12-21: folded captions and work-list rows

Step 3 of the plan "Organize Operator CSS for agent-friendly maintenance":
consolidate feature styles only where the cascade is proven safe. Base
revision `7a8d9926575fa4e9c3c3759b09e34992aa27d5c0` (main). Rubric:
[baseline.md](../baseline.md#correctness-rubric-for-any-later-move).

## What moved

| Rules | From | To | Why there |
|---|---|---|---|
| `.work-list .node`, `.work-list .node > .t-small`, `.work-list .node > .grow` | `270-pass-polish-every-width` (the pass's first three rules) | `240-focus-compact-index`, straight after `.work-list ul` | The work list's rows now sit with its list. |
| `.caption-dock:not([data-open]) .captions` (both rules, in their order) and `.caption-dock:not([data-open]) .caption > span:last-child` | `290-pass-minimal` (two places, 116 and 179–188) | `220-voice-preview`, after the dock's 700px and 901px rules | The folded strip's lines now sit with the captions they fold. |

Six rules moved; nothing was edited, merged or renamed. No selector, token,
reset, cascade layer or brand-scope rule changed. The comments moved with
their rules, and each end says where the rest went.

## What stayed, and why

| Fragment | Where it stays | Why it can't be proven |
|---|---|---|
| `.caption-dock:not([data-open]) { pointer-events; padding-block }` | `290-pass-minimal` | Moving it to 220 crosses 249 rules; 5 set an overlapping property at equal specificity on an element that could be the dock: `.merge-fab[data-shown]` (230), `.step-row.compact` (240), `.work-list .node` (240), `.panel .panel, .panel .card` under 700px (270) and `.panel.path-row` (280). The dock *is* a `.panel`, so the 270 overlap is real, not just possible. |
| `@media (max-width: 700px) { .caption-dock { left; right; width; transform; border-radius } }` | `290-pass-minimal` | 35 conflicts against single-class rules between 220 and 290 (`.merge-fab`, `.companion-*`, `.ask-*`, `.sheet` under 700px …). |
| The badge ink trio in `300-pass-minimal-2`: `.count:not([data-tone])` and its dark pair (`:root[data-scheme="dark"] …`, `@media (prefers-color-scheme: dark) :root:not([data-scheme="light"]) …`) | `300-pass-minimal-2` | The light rule has 9 conflicts on the way to `100-badges` (`.icon-stage .t-label`, `.kind-tag[data-kind="you"]`, `.caption[data-who=…]` …). The dark pair alone would prove safe, but moving it would split a scheme set from its light default for no gain in equivalence, so the three stay together. |

The tool is conservative: two different classes are assumed able to sit on one
element unless a tag, pseudo-element, `:not()` or condition rules it out. A
"conflict" means unproven, not wrong. These fragments may move later only with
better evidence (for example, a proof from the components that the classes
never meet).

## Static proof (per moved rule)

From `node apps/web/scripts/css-moves.mjs 7a8d9926575fa4e9c3c3759b09e34992aa27d5c0`.
For each moved rule it gives the original and destination positions, its
specificity, conditions, declarations, shorthand expansion, inherited
properties and custom-property dependencies. It then lists every crossed rule
that sets an overlapping property, with the reason the pair cannot change a
computed value. Crossed-rule positions are as of the base revision. Positions
count rules in cascade order, from 0, across fonts, tokens, the app parts and
vision.

Inheritance and custom properties add no order dependence across elements:
an inherited value or a `var()` comes from each element's own cascade. They
are covered by the same-element pairs below and by the browser check. None of
the moved rules defines a custom property; they read only tokens.


**Result: 6 rules moved, 1,346 rules before and after, a pure move, every move proven (0 conflicts).**

### .work-list .node

- From `app/270-pass-polish-every-width.css:3` (rule #503) to `app/240-focus-compact-index.css:231` (rule #429).
- Conditions: none.
- Specificity: `.work-list .node` (0,2,0).
- Declarations: `display: grid; grid-template-columns: auto auto minmax(0, 1fr); column-gap: var(--space-gap-related); row-gap: 0; padding-block: var(--space-gap-related)`.
- Shorthands expanded: `padding-block` → padding-top, padding-bottom.
- Inherited properties: none.
- Custom properties: defines none; reads --space-gap-related (1 rule(s) in app, else tokens.css/inline).
- Crossed 80 rule(s); 34 set an overlapping property; 0 conflict(s).
  - ok `app/250-companion.css:18` `.main`: specificity differs for every element both could match (overlap padding-block ~ padding-bottom).
  - ok `app/250-companion.css:21` `.companion-fab`: specificity differs for every element both could match (overlap display, padding-block ~ padding).
  - ok `app/250-companion.css:54` `.companion-face`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:58` `.companion-badge`: specificity differs for every element both could match (overlap display, padding-block ~ padding).
  - ok `app/250-companion.css:75` `.companion-peek`: specificity differs for every element both could match (overlap display, column-gap ~ gap, row-gap ~ gap, padding-block ~ padding).
  - ok `app/250-companion.css:95` `.companion-peek-text`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:115` `.companion-panel`: specificity differs for every element both could match (overlap display, padding-block ~ padding).
  - ok `app/250-companion.css:152` `.companion-body`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/250-companion.css:165` `.companion-to`: specificity differs for every element both could match (overlap display, column-gap ~ gap, row-gap ~ gap).
  - ok `app/250-companion.css:171` `.companion-to select`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/250-companion.css:185` `.companion-list, .companion-thread`: specificity differs for every element both could match (overlap display, column-gap ~ gap, row-gap ~ gap, padding-block ~ padding).
  - ok `app/250-companion.css:213` `.companion-now`: specificity differs for every element both could match (overlap padding-block ~ padding-bottom).
  - ok `app/250-companion.css:217` `.companion-line`: specificity differs for every element both could match (overlap display, column-gap ~ gap, row-gap ~ gap).
  - ok `app/250-companion.css:231` `.companion-bubble`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/250-companion.css:249` `.companion-composer`: specificity differs for every element both could match (overlap display, column-gap ~ gap, row-gap ~ gap, padding-block ~ padding).
  - ok `app/250-companion.css:258` `.companion-composer textarea`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/250-companion.css:304` `.companion-fab, .companion-panel, .companion-peek` under @media print: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:311` `.shell:has([aria-modal="true"]) :is(.companion-fab, .companion-peek, .companion-panel)`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:2` `.ask-box`: specificity differs for every element both could match (overlap column-gap ~ gap, row-gap ~ gap).
  - ok `app/260-ask-box.css:6` `.offline-bar`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/260-ask-box.css:14` `.outbox`: specificity differs for every element both could match (overlap column-gap ~ gap, row-gap ~ gap, padding-block ~ padding).
  - ok `app/260-ask-box.css:20` `.outbox-list`: specificity differs for every element both could match (overlap column-gap ~ gap, row-gap ~ gap, padding-block ~ padding).
  - ok `app/260-ask-box.css:26` `.outbox-item`: specificity differs for every element both could match (overlap column-gap ~ gap, row-gap ~ gap).
  - ok `app/260-ask-box.css:36` `.ask-about`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/260-ask-box.css:61` `.ask-question`: specificity differs for every element both could match (overlap column-gap ~ gap, row-gap ~ gap, padding-block ~ padding).
  - ok `app/260-ask-box.css:68` `.ask-choices`: specificity differs for every element both could match (overlap display, column-gap ~ gap, row-gap ~ gap).
  - ok `app/260-ask-box.css:73` `.ask-tray, .ask-strip`: specificity differs for every element both could match (overlap display, column-gap ~ gap, row-gap ~ gap, padding-block ~ padding).
  - ok `app/260-ask-box.css:91` `.ask-pic img, .ask-strip img`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:104` `.ask-pic-state`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/260-ask-box.css:111` `.ask-pic-x`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:124` `.ask-pic-x svg`: specificity differs for every element both could match (overlap padding-block ~ padding).
  - ok `app/260-ask-box.css:141` `.ask-strip a`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:164` `.ask-inline`: specificity differs for every element both could match (overlap column-gap ~ gap, row-gap ~ gap).
  - ok `app/290-pass-minimal.css:183` `.caption-dock:not([data-open]) .caption > span:last-child`: specificity differs for every element both could match (overlap display).

### .work-list .node > .t-small

- From `app/270-pass-polish-every-width.css:10` (rule #504) to `app/240-focus-compact-index.css:238` (rule #430).
- Conditions: none.
- Specificity: `.work-list .node > .t-small` (0,3,0).
- Declarations: `grid-column: 3; color: var(--color-ink-secondary)`.
- Shorthands expanded: `grid-column` → grid-column-start, grid-column-end.
- Inherited properties: color.
- Custom properties: defines none; reads --color-ink-secondary (3 rule(s) in app, else tokens.css/inline).
- Crossed 80 rule(s); 10 set an overlapping property; 0 conflict(s).
  - ok `app/250-companion.css:21` `.companion-fab`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:58` `.companion-badge`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:75` `.companion-peek`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:115` `.companion-panel`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:165` `.companion-to`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:171` `.companion-to select`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:246` `.companion-new`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:258` `.companion-composer textarea`: specificity differs for every element both could match (overlap color).
  - ok `app/250-companion.css:276` `.companion-hint`: specificity differs for every element both could match (overlap color).
  - ok `app/260-ask-box.css:111` `.ask-pic-x`: specificity differs for every element both could match (overlap color).

### .work-list .node > .grow

- From `app/270-pass-polish-every-width.css:14` (rule #505) to `app/240-focus-compact-index.css:242` (rule #431).
- Conditions: none.
- Specificity: `.work-list .node > .grow` (0,3,0).
- Declarations: `font-family: var(--type-heading-family); font-weight: var(--type-heading-weight)`.
- Shorthands expanded: none.
- Inherited properties: font-family, font-weight.
- Custom properties: defines none; reads --type-heading-family (1 rule(s) in app, else tokens.css/inline), --type-heading-weight (1 rule(s) in app, else tokens.css/inline).
- Crossed 80 rule(s); 4 set an overlapping property; 0 conflict(s).
  - ok `app/250-companion.css:58` `.companion-badge`: specificity differs for every element both could match (overlap font-family, font-weight).
  - ok `app/250-companion.css:171` `.companion-to select`: specificity differs for every element both could match (overlap font-family ~ font, font-weight ~ font).
  - ok `app/250-companion.css:194` `.companion-item`: specificity differs for every element both could match (overlap font-family ~ font, font-weight ~ font).
  - ok `app/250-companion.css:258` `.companion-composer textarea`: specificity differs for every element both could match (overlap font-family ~ font, font-weight ~ font).

### .caption-dock:not([data-open]) .captions

- From `app/290-pass-minimal.css:116` (rule #598) to `app/220-voice-preview.css:285` (rule #351).
- Conditions: none.
- Specificity: `.caption-dock:not([data-open]) .captions` (0,3,0).
- Declarations: `max-height: calc(var(--size-target-min) * 2)`.
- Shorthands expanded: `max-height` → max-width.
- Inherited properties: none.
- Custom properties: defines none; reads --size-target-min (1 rule(s) in app, else tokens.css/inline).
- Crossed 244 rule(s); 16 set an overlapping property; 0 conflict(s).
  - ok `app/220-voice-preview.css:292` `.pair`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/220-voice-preview.css:308` `.pair-input`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/230-pr-flow.css:7` `.merge-fab`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/230-pr-flow.css:77` `.merge-fab[data-folded]:not(:hover):not(:focus-visible)`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/240-focus-compact-index.css:7` `.loop-switch-compact`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/250-companion.css:75` `.companion-peek`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/250-companion.css:115` `.companion-panel`: specificity differs for every element both could match (overlap max-height).
  - ok `app/250-companion.css:171` `.companion-to select`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/250-companion.css:217` `.companion-line`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/250-companion.css:258` `.companion-composer textarea`: specificity differs for every element both could match (overlap max-height).
  - ok `app/260-ask-box.css:36` `.ask-about`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/270-pass-polish-every-width.css:93` `.msg` under @media (max-width: 700px): specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/270-pass-polish-every-width.css:126` `.ask-choices .btn`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/280-new-project.css:2` `.new-project`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/280-new-project.css:18` `.new-project-discard`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/280-new-project.css:78` `.folder-list`: specificity differs for every element both could match (overlap max-height).

### .caption-dock:not([data-open]) .captions

- From `app/290-pass-minimal.css:179` (rule #611) to `app/220-voice-preview.css:288` (rule #352).
- Conditions: none.
- Specificity: `.caption-dock:not([data-open]) .captions` (0,3,0).
- Declarations: `max-height: none; overflow: visible`.
- Shorthands expanded: `max-height` → max-width; `overflow` → overflow-x, overflow-y, overflow-block, overflow-inline.
- Inherited properties: none.
- Custom properties: defines none; reads none.
- Crossed 256 rule(s); 30 set an overlapping property; 0 conflict(s).
  - ok `app/220-voice-preview.css:292` `.pair`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/220-voice-preview.css:308` `.pair-input`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/230-pr-flow.css:7` `.merge-fab`: specificity differs for every element both could match (overlap max-height ~ max-width, overflow).
  - ok `app/230-pr-flow.css:77` `.merge-fab[data-folded]:not(:hover):not(:focus-visible)`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/240-focus-compact-index.css:7` `.loop-switch-compact`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/240-focus-compact-index.css:75` `.project-name`: specificity differs for every element both could match (overlap overflow).
  - ok `app/240-focus-compact-index.css:116` `.step-line .step-title`: specificity differs for every element both could match (overlap overflow).
  - ok `app/240-focus-compact-index.css:122` `.step-latest`: specificity differs for every element both could match (overlap overflow).
  - ok `app/240-focus-compact-index.css:154` `.done-line a`: specificity differs for every element both could match (overlap overflow).
  - ok `app/250-companion.css:75` `.companion-peek`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/250-companion.css:95` `.companion-peek-text`: specificity differs for every element both could match (overlap overflow).
  - ok `app/250-companion.css:115` `.companion-panel`: specificity differs for every element both could match (overlap max-height, overflow).
  - ok `app/250-companion.css:152` `.companion-body`: specificity differs for every element both could match (overlap overflow ~ overflow-y).
  - ok `app/250-companion.css:171` `.companion-to select`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/250-companion.css:199` `.companion-item-text`: specificity differs for every element both could match (overlap overflow).
  - ok `app/250-companion.css:217` `.companion-line`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/250-companion.css:258` `.companion-composer textarea`: specificity differs for every element both could match (overlap max-height).
  - ok `app/260-ask-box.css:30` `.outbox-words`: specificity differs for every element both could match (overlap overflow).
  - ok `app/260-ask-box.css:36` `.ask-about`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/260-ask-box.css:45` `.ask-about-text`: specificity differs for every element both could match (overlap overflow).
  - ok `app/260-ask-box.css:82` `.ask-pic`: specificity differs for every element both could match (overlap overflow).
  - ok `app/260-ask-box.css:130` `.ask-strip li`: specificity differs for every element both could match (overlap overflow).
  - ok `app/270-pass-polish-every-width.css:93` `.msg` under @media (max-width: 700px): specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/270-pass-polish-every-width.css:126` `.ask-choices .btn`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/270-pass-polish-every-width.css:134` `.one-line` under @media (max-width: 700px): specificity differs for every element both could match (overlap overflow).
  - ok `app/280-new-project.css:2` `.new-project`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/280-new-project.css:18` `.new-project-discard`: specificity differs for every element both could match (overlap max-height ~ max-width).
  - ok `app/280-new-project.css:78` `.folder-list`: specificity differs for every element both could match (overlap max-height, overflow ~ overflow-y).
  - ok `app/290-pass-minimal.css:3` `.place-home`: specificity differs for every element both could match (overlap overflow).
  - ok `app/290-pass-minimal.css:150` `.clamp:not([data-open])`: specificity differs for every element both could match (overlap max-height, overflow).

### .caption-dock:not([data-open]) .caption > span:last-child

- From `app/290-pass-minimal.css:183` (rule #612) to `app/220-voice-preview.css:292` (rule #353).
- Conditions: none.
- Specificity: `.caption-dock:not([data-open]) .caption > span:last-child` (0,4,1).
- Declarations: `display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden`.
- Shorthands expanded: `-webkit-line-clamp` → line-clamp; `-webkit-box-orient` → box-orient; `overflow` → overflow-x, overflow-y, overflow-block, overflow-inline.
- Inherited properties: none.
- Custom properties: defines none; reads none.
- Crossed 256 rule(s); 65 set an overlapping property; 0 conflict(s).
  - ok `app/230-pr-flow.css:4` `.merge-fab[hidden]`: specificity differs for every element both could match (overlap display).
  - ok `app/230-pr-flow.css:7` `.merge-fab`: specificity differs for every element both could match (overlap display, overflow).
  - ok `app/230-pr-flow.css:69` `.merge-fab-mark`: specificity differs for every element both could match (overlap display).
  - ok `app/230-pr-flow.css:82` `.merge-fab[data-folded]:not(:hover):not(:focus-visible) .merge-fab-label, .merge-fab[data-folded]:not(:hover):not(:focus-visible) .merge-fab-wait`: specificity differs for every element both could match (overlap display).
  - ok `app/230-pr-flow.css:92` `.merge-fab` under @media print: specificity differs for every element both could match (overlap display).
  - ok `app/230-pr-flow.css:96` `.merge-list`: specificity differs for every element both could match (overlap display).
  - ok `app/230-pr-flow.css:103` `.merge-row`: specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:15` `.notice-line summary::-webkit-details-marker`: subjects cannot be one element (overlap display).
  - ok `app/240-focus-compact-index.css:60` `.project-toggle`: specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:75` `.project-name`: specificity differs for every element both could match (overlap overflow).
  - ok `app/240-focus-compact-index.css:109` `.step-line`: specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:116` `.step-line .step-title`: specificity differs for every element both could match (overlap overflow).
  - ok `app/240-focus-compact-index.css:122` `.step-latest`: specificity differs for every element both could match (overlap overflow).
  - ok `app/240-focus-compact-index.css:132` `.done-list summary`: subjects cannot be one element (overlap display).
  - ok `app/240-focus-compact-index.css:139` `.done-lines`: specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:146` `.done-line`: specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:154` `.done-line a`: subjects cannot be one element (overlap overflow).
  - ok `app/240-focus-compact-index.css:167` `.step-row.compact .step-latest, .done-line .step-latest, .step-row.compact .kind-tag` under @media (max-width: 700px): specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:175` `.project-route` under @media (max-width: 700px): specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:187` `.stage-foot .t-small` under @media (max-width: 700px), (hover: none): specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:190` `.stage-foot:not(:has(.btn))` under @media (max-width: 700px), (hover: none): specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:196` `.task-row`: specificity differs for every element both could match (overlap display).
  - ok `app/240-focus-compact-index.css:208` `.task-row-text`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:21` `.companion-fab`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:54` `.companion-face`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:58` `.companion-badge`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:75` `.companion-peek`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:95` `.companion-peek-text`: specificity differs for every element both could match (overlap display, -webkit-line-clamp, -webkit-box-orient, overflow).
  - ok `app/250-companion.css:115` `.companion-panel`: specificity differs for every element both could match (overlap display, overflow).
  - ok `app/250-companion.css:152` `.companion-body`: specificity differs for every element both could match (overlap overflow ~ overflow-y).
  - ok `app/250-companion.css:165` `.companion-to`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:185` `.companion-list, .companion-thread`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:199` `.companion-item-text`: specificity differs for every element both could match (overlap overflow).
  - ok `app/250-companion.css:217` `.companion-line`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:249` `.companion-composer`: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:304` `.companion-fab, .companion-panel, .companion-peek` under @media print: specificity differs for every element both could match (overlap display).
  - ok `app/250-companion.css:311` `.shell:has([aria-modal="true"]) :is(.companion-fab, .companion-peek, .companion-panel)`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:30` `.outbox-words`: specificity differs for every element both could match (overlap overflow).
  - ok `app/260-ask-box.css:45` `.ask-about-text`: specificity differs for every element both could match (overlap overflow).
  - ok `app/260-ask-box.css:68` `.ask-choices`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:73` `.ask-tray, .ask-strip`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:82` `.ask-pic`: specificity differs for every element both could match (overlap overflow).
  - ok `app/260-ask-box.css:91` `.ask-pic img, .ask-strip img`: subjects cannot be one element (overlap display).
  - ok `app/260-ask-box.css:111` `.ask-pic-x`: specificity differs for every element both could match (overlap display).
  - ok `app/260-ask-box.css:130` `.ask-strip li`: subjects cannot be one element (overlap overflow).
  - ok `app/260-ask-box.css:141` `.ask-strip a`: subjects cannot be one element (overlap display).
  - ok `app/270-pass-polish-every-width.css:28` `.as-of`: specificity differs for every element both could match (overlap display).
  - ok `app/270-pass-polish-every-width.css:117` `.step-row.compact .step-title` under @media (max-width: 700px): specificity differs for every element both could match (overlap display, -webkit-line-clamp, -webkit-box-orient).
  - ok `app/270-pass-polish-every-width.css:134` `.one-line` under @media (max-width: 700px): specificity differs for every element both could match (overlap overflow).
  - ok `app/280-new-project.css:47` `.new-project .stack-tight`: specificity differs for every element both could match (overlap display).
  - ok `app/280-new-project.css:78` `.folder-list`: specificity differs for every element both could match (overlap display, overflow ~ overflow-y).
  - ok `app/280-new-project.css:88` `.folder-row`: specificity differs for every element both could match (overlap display).
  - ok `app/280-new-project.css:106` `.swatches, .marks`: specificity differs for every element both could match (overlap display).
  - ok `app/280-new-project.css:112` `.swatch`: specificity differs for every element both could match (overlap display).
  - ok `app/280-new-project.css:143` `.mark-choice`: specificity differs for every element both could match (overlap display).
  - ok `app/280-new-project.css:169` `.summary-list`: specificity differs for every element both could match (overlap display).
  - ok `app/280-new-project.css:187` `.will-do`: specificity differs for every element both could match (overlap display).
  - ok `app/280-new-project.css:211` `.did-list`: specificity differs for every element both could match (overlap display).
  - ok `app/290-pass-minimal.css:3` `.place-home`: specificity differs for every element both could match (overlap overflow).
  - ok `app/290-pass-minimal.css:16` `.nav-badge`: specificity differs for every element both could match (overlap display).
  - ok `app/290-pass-minimal.css:38` `.update-button`: specificity differs for every element both could match (overlap display).
  - ok `app/290-pass-minimal.css:68` `.update-mark`: specificity differs for every element both could match (overlap display).
  - ok `app/290-pass-minimal.css:74` `.more-alarm`: specificity differs for every element both could match (overlap display).
  - ok `app/290-pass-minimal.css:92` `.menu-item, .menu-line`: specificity differs for every element both could match (overlap display).
  - ok `app/290-pass-minimal.css:150` `.clamp:not([data-open])`: specificity differs for every element both could match (overlap overflow).

## Computed styles (browser)

`node apps/web/scripts/check-css-moves.mjs 7a8d9926575fa4e9c3c3759b09e34992aa27d5c0 --app`
(Chromium, after `pnpm --filter arcadia-web build`) loads the whole cascade as
it was and as it is, and compares every computed property of the affected
elements at 390×844 and 1280×780, light and dark, and with reduced motion:

| Moved rule (base position) | Own selector matched | Shared-element pairs built and compared |
|---|---|---|
| 270:3 `.work-list .node` | 4 of 4 contexts | 152 of 156 |
| 270:10 `.work-list .node > .t-small` | 4 of 4 | 40 of 40 |
| 270:14 `.work-list .node > .grow` | 4 of 4 | 16 of 16 |
| 290:116 `.caption-dock:not([data-open]) .captions` | 4 of 4 | 64 of 64 |
| 290:179 `.caption-dock:not([data-open]) .captions` | 4 of 4 | 120 of 120 |
| 290:183 `.caption-dock:not([data-open]) .caption > span:last-child` | 4 of 4 | 268 of 300 |

**Result: no computed-style difference in any affected element.** A shared-element
pair is one element built to match both the moved selector and a crossed
selector that sets an overlapping property, so the pair's real cascade
decides it. The 36 pairs not built need a state the builder can't make (an
open modal under `:has()`, `::-webkit-details-marker`) or a tag the moved
selector's subject can't take (`img`, `li`, `a`, `summary` against a `span`);
they are counted, not hidden, and the static proof covers them.

The fixture pages (`?source=fixtures`: Focus, brief, projects, two rooms,
board, pair, settings, a task and its session, library, activity) render none
of these elements: the caption dock shows only with voice on, and `WorkList`
(`components/TaskRow.tsx`) has no caller today. So the app sweep read 0
elements and the synthetic elements carry the browser proof.

**Negative control.** Swapping the two moved `.captions` rules in 220 (so
`max-height: none` comes first) makes `css-moves.mjs` report one CONFLICT
and exit 1, and makes `check-css-moves.mjs` report `max-height: none → 88px`
on the strip in every context.

## Cascade fingerprint

The cascade-only fingerprint changes on purpose (rubric line 1): from
`339d8080c0d06dd172013465936afcedd23d6981f7ab8791f4b8725d78eae8e3` at the base
revision to `d26a995b508d02ec5e514595c52615334adbb870311b435a6a8d0ff2d0e713e7`.
The only differences are the six positions above: `css-moves.mjs` finds the
same 1,346 expanded rules before and after, none added or removed.
`inventory.generated.md` is regenerated here; on main it still described an
older revision (1,340 rules) and failed `--check`.

## Tests, build and browsers (rubric lines 6 and 7)

Run on this branch, with the base revision built in a throwaway worktree for
the browser comparisons. Loopback and Chromium need to run outside the coding
agent's sandbox.

| Check | Result |
|---|---|
| `pnpm exec vitest run apps/web --exclude 'apps/web/src/a11y/**'` | **Pass**: 119 files, 1,665 tests (includes the new `css-moves.test.ts`, 10 tests) |
| `pnpm exec vitest run apps/web/src/a11y` | **Pass**: 37 files, 350 tests |
| `pnpm --filter arcadia-web build` | **Pass**; built CSS 143,689 bytes, the same size as the base build (only the order changed) |
| `css-literals.mjs`, `css-inventory.mjs --check` | **Pass** (inventory regenerated) |
| `check-phone-controls.mjs targets` | 12 ok, 8 fail: the known `a.seg-item "Vision"` 45×23 failures, the same 8 lines as the base build |
| `check-phone-controls.mjs contrast` | 12 ok, the same as the base build |
| `check-phone-controls.mjs floating` (also the first part of `all`) | 21 ok, then the script stops: "Focus, after an answer (Undo)" can't find `.main .card .option-tap` on the fixtures. **The base build stops at the same place**, so this predates the move (a missing element, not styling). |
| `check-composer-steady.mjs` | **Pass**: 38 steps ok, "The field stayed put in every step." |
| `check-vision.ts` | **Pass** at 320 and 1440 px |
| `check-decision-previews.mjs` (Vite on 127.0.0.1:3030) | The same 9 runs pass, then the known failure at the room, 1280×780 light, as on the base build |
