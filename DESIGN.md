# DESIGN.md

**Status:** proposal for the operator's review, 2026-12-10. It grants no authority and changes no gate. Once merged, it governs the Arcadia web app (TypeScript, Vite + React, served by the host; later wrapped for iOS with Capacitor). Where a component and this file disagree, this file wins and the component is the bug.

What the operator should feel, and the signs that it works, are in [`docs/design/OPERATOR-VISION.md`](docs/design/OPERATOR-VISION.md). What the experience is for, and what every surface must let the operator do by sight, voice, touch or screen reader, is in [`docs/design/UX-VISION.md`](docs/design/UX-VISION.md). This file governs how it looks.

The machine-readable source of truth is [`docs/design/tokens/base.tokens.json`](docs/design/tokens/base.tokens.json) (light) and [`base.dark.tokens.json`](docs/design/tokens/base.dark.tokens.json) (dark), in the Design Tokens Community Group format, version 2025.10.

**Look and feel come from Mission Control.** The app adopts the approved visual language of [arcadiamissioncontrol.com](https://arcadiamissioncontrol.com): the Mars sol sky behind everything, neutral translucent panels the sky shows through, one rust accent, and the "Quiet engineering" type pack. Values are taken from the site's `src/styles/global.css` and its theme plan (`docs/design/mars-mission-control-theme.md`), both at commit `fd845e7` of the `mission-control-site` repository. Section 10 lists where this file departs from the site and why. This file says what the tokens mean and the rules for using them. The token files move into the app's package when the app exists; their contents don't change.

## 1. Five rules

1. **Tokens or nothing.** A component never contains a raw colour, size, duration, shadow or font. It uses a semantic token. Lint rejects hex, `rgb()`, `px` and `ms` literals outside the token build.
2. **Semantic names only.** Components ask for a *role* (`color.status.blocked`, `space.gap.related`), never a *value* (`red-600`, `space-4`). Primitives exist only to feed semantic tokens.
3. **Brand orients, status informs.** A portfolio or Project may restyle its brand tokens and nothing else. Status, type, spacing, motion and accessibility never change between Projects, so the same state looks the same everywhere.
4. **Show before you say.** If a fact can be a shape, a position, a colour role, a mark or a fill, draw it. Text is the explanation behind it, available on request and always to assistive technology.
5. **Never colour alone.** Every state has a shape and an accessible name as well as a colour. A screenshot in greyscale must still be readable.

## 2. Token tiers

```
value  →  semantic  →  component (rare)
#c43f16   color.brand.accent   button.fill
```

- **Value:** raw colours and sizes, written only inside the token files.
- **Semantic:** the only tier components may use. Named by role, not appearance.
- **Component:** allowed only when a component needs a named exception, and it must alias a semantic token.

Colours are sRGB with their hex, matching the site. Light is the base file; dark overrides only the colour group. The scheme follows the system unless the operator picks Light or Dark (the site's Auto / Light / Dark switch, applied before first paint). The build emits CSS custom properties (`--color-status-blocked`) and a typed TS map, so a misspelt token fails to compile.

## 3. Semantic tokens

### Colour roles

| Group | Roles | Use |
|---|---|---|
| `surface` | `canvas`, `panel`, `raised`, `sunken`, `scrim`, `bubble`, `featured` | `canvas` is the fallback behind the sky. `panel` is near-solid (97% light, 94% dark) and never blurred: the sky carries the mood around it, and words read the same at noon and at night. At 80% the light panels turned a muddy grey over the night sky. `raised` is the near-solid version for sheets. `bubble` is the operator's own messages, in sunset blue. `featured` is the one panel a screen puts forward (the Focus stage): a calm violet tint, near-solid, that stands apart without alarm; amber stays for needs-you |
| `ink` | `primary`, `secondary`, `muted`, `inverse` | Text and glyphs on surfaces |
| `line` | `subtle`, `strong`, `focus`, `bubble` | Hairlines, outlines, the blue focus ring, the bubble edge |
| `status` | `done`, `working`, `waiting`, `attention`, `blocked`, `failed`, `idle`, `unknown` | State of an object. Never brand-tinted |
| `intent` | `primary`, `danger`, `neutral` | What an action will do |
| `preview` | `light`, `light-ink`, `dark`, `dark-ink` | Stand-ins for where an artifact really lives (a light and a dark browser or home screen), so a picture on a Card is judged in context. The same in both schemes, and used only behind artifacts |
| `brand` | `accent`, `accent-ink`, `accent-text`, `tint` | Where you are. Rust in the base theme. `accent-ink` is text on an accent fill; `accent-text` is accent-coloured text on a panel. The only themeable group, with the brand mark and name |
| `mark` | `dot`, `ring` | Arcadia's own logo: the home mark when no portfolio brand is set, the app icon and the network ping. Never themed and never status |

Only these pairings are allowed, and the token build checks each one in light and dark against WCAG 2.2 AA (4.5:1 for text, 3:1 for glyphs and edges), failing on any miss:

- `ink.primary`, `ink.secondary` and `ink.muted` on `surface.canvas`, `surface.panel`, `surface.raised` and `surface.sunken`. Translucent surfaces are checked over the worst-case sky (dawn, day, dusk and night, sun included), as the site does.
- `brand.accent-text` on any surface.
- `ink.inverse` on filled `intent.*`, and `brand.accent-ink` on `brand.accent`. Never on a surface.
- `ink.inverse` glyphs (not text) on filled `status.*`, at 3:1.
- `status.*`, `line.strong` and `line.focus` as glyphs or edges on any surface.
- `preview.light-ink` on `preview.light`, and `preview.dark-ink` on `preview.dark`.

### Status vocabulary

Status is the most important thing the app draws, so it has one fixed encoding everywhere.

| Status | Colour role | Shape | Motion |
|---|---|---|---|
| `done` | green (site `ok`) | filled circle | none |
| `working` | blue (site `explore`) | ring with a moving arc | slow rotation (stops under reduced motion) |
| `waiting` | warm grey (site `later`) | ring with a gap | none |
| `attention` | amber (site `busy`) | upward triangle | one arrival pulse, then still |
| `blocked` | violet | square | none |
| `failed` | crimson | circle with a cross | none |
| `idle` | warm grey | dashed ring | none |
| `unknown` | faint ink | hollow diamond | none; never shown as calm |

`attention` means *the operator is needed*. Only an open Card, or a plan stopped at the operator's own step, may produce it: the one rule in `apps/web/src/design/attention.ts`. A plan stops at the operator when the step of theirs whose turn has come waits in a started plan; a paused, held or back-burner plan, a later step and a Focus Board step with no plan behind it do not count, and a step and an open Card about the same thing count once. The header's badge, the home screen, Everything, Portfolio and the voice share one number (`needCount` in `apps/web/src/views/one.ts`), and the weather beside the badge only says how Arcadia is doing. Next to a status glyph, the status word is set in `type.label`, the way the site's status board pairs a dot with a mono word. Rust is never a status colour: it means "Arcadia" or "this Project", not "something is wrong".

### Type

The site's "Quiet engineering" pack, self-hosted as variable woff2 files, so the app makes no third-party font requests:

| Family | Token | Job |
|---|---|---|
| Instrument Sans | `font.display` | Headings and buttons, tight tracking |
| Public Sans | `font.text` | Everything read at length |
| JetBrains Mono | `font.mono` | Labels, status words and ids, uppercase and tracked |

Six sizes, named by job: `type.display` (fluid, 30 to 48 px), `type.title` (fluid, 22 to 28 px), `type.heading`, `type.body` (17 px, line height 1.6), `type.small` and `type.label` (11 px mono, uppercase). On phones (700 px and narrower) the same six are set a step smaller: display 26, title 20, heading 16, body 16 (line height 1.45), small 14; labels stay 11, the floor. Line height and tracking belong to the token. No other sizes. A heading may set one phrase in `brand.accent-text`, the site's two-tone heading, and never more than one.

### Space, size and radius

- Space is a 4-pixel scale exposed by relationship: `space.gap.tight`, `space.gap.related`, `space.gap.group`, `space.gap.section`, plus `space.inset.*` for padding. Closeness means relatedness, so the name says which.
- `size.target.min` is 44, and nothing tappable is smaller.
- `size.column.list` (980) is the widest a list screen's column grows (Focus, Activity). `space.measure` (34rem) stays the measure for prose.
- `size.preview.*` are real-world sizes, not layout: `tab` (16, a favicon in a browser tab), `toolbar` (32), `tile` (60, a phone home-screen icon) and `picture` (320, the tallest a picture sits on a Card before it opens full size).
- Radius: `radius.control` (10), `radius.card` (20, the site's panel), `radius.sheet` (24) and `radius.round` for pills. Message bubbles use `radius.card` with one `radius.bubble-tail` corner.
- Wide gaps between panels are windows onto the sky. Don't fill them.
- `blur.chrome` (16 px) is for the sticky header and the open overlay only.

### Elevation = layer

Elevation matches the Workspace's approved three layers ([workspace-layers.md](docs/design/relay/workspace-layers.md)), not decoration.

| Token | Layer | Holds |
|---|---|---|
| `elevation.scene` | Scene | The Mission Control sol sky and stars (two canvases, reused verbatim), weather, status at a glance |
| `elevation.view` | View | The current context: routes, Plans, artifacts |
| `elevation.overlay` | Overlay | Relay, Cards, sheets, the composer |
| `elevation.alert` | Above all | Stop and urgent banners only |

Each step pairs a z-index with, above the View, a shadow and a scrim. View panels carry no shadow: they sit flat over the sky, as on the site. Stars show faintly through panels and never in front of them. Components pick a layer, never a z-index.

### Motion

| Token | Duration | Use |
|---|---|---|
| `motion.duration.instant` | 80 ms | Press feedback |
| `motion.duration.quick` | 160 ms | Small state changes |
| `motion.duration.settle` | 320 ms | Objects moving between places |
| `motion.duration.ping` | 1.2 s | One network ping from the Arcadia mark while the app talks to the host; one still arc under reduced motion |
| `motion.duration.arrival` | about 5 s | A change landing vividly, then fading (weather rhythm) |
| `motion.duration.ambient` | long, looping | Breath of a settled state |

`motion.duration.sol` (10 minutes) is one simulated Martian day in the sky, which continues across pages and never restarts. Easing is `motion.ease.standard`, `.enter` and `.exit`. Motion only animates `transform`, `opacity` and `filter`. Under `prefers-reduced-motion`, `arrival` and `ambient` become a single static change and `settle` becomes a cross-fade.

### Interaction states

`state.hover`, `state.pressed`, `state.selected`, `state.disabled` and `state.stale` are overlays expressed as opacity tokens, applied the same way to every control. Focus is always visible and uses `line.focus`, never the brand accent. Stale dims the object and adds a "changed" mark; it never just greys out.

## 4. Theming: portfolio and Project

Theming exists so the operator knows *where they are* without reading. The sky's clock, night, stars and weather are shared by every Project and never themed: they belong to Arcadia and carry system weather. A Project may name its own *daylight*, one sky from a closed set that re-hues only the day and twilight rows and keeps their lightness, so every surface's contrast is proved over every sky that can exist ([themes](docs/design/themes/README.md) §4). It is resolved in three layers, each overriding only the brand group:

```
base (Arcadia)  →  portfolio  →  Project
```

A theme file sets at most these. The two colours are tokens (`color.brand.*`); the mark and name are metadata under `$extensions` → `com.arcadia.brand`, because the token format has no type for them.

| Token | What it is | Limits |
|---|---|---|
| `color.brand.accent` | One colour | `accent-ink`, `accent-text` and the dark-scheme variants are derived, not chosen, so text on and in the accent passes AA |
| mark | An SVG glyph or a single emoji | Shown at 16, 24 and 48 px; must read in one colour |
| `color.brand.tint` | A low-alpha cast over `surface.panel` | Alpha capped at 0.08, so panels stay neutral, the sky still carries the colour, and contrast holds. The base theme has none |
| name | Short display name | Used in the accessible name of the mark |
| sky | A name from `ROOM_SKIES` (`apps/web/src/design/rooms.ts`), metadata like the mark | Day and twilight hue only; night, stars and weather stay shared. Omit for the Mars sol |

Where brand appears: the Project's mark and name, a thin accent edge on the frame, selection, the primary button and the Project's routes in the portfolio view. Where it never appears: status, warnings, focus and Cards' answer buttons.

The build warns when an accent sits within 20° of hue of a status colour and is saturated, and suggests the nearest safe hue. Status shapes keep it unambiguous either way.

Crossing from one Project to another transitions the tint and mark over `motion.duration.settle`. That transition is the orientation cue: it should feel like walking into a different room of the same house.

Implementation: themes are applied as CSS custom properties on a `data-scope` container (portfolio, then Project), so nested views inherit the nearest brand and nothing else.

## 5. Show, don't tell

Each kind of fact has a default visual form. Use it before writing a sentence.

| Fact | Visual form | Text behind it |
|---|---|---|
| State | Status glyph (shape + colour role) | The status word, in the accessible name and on hover or long-press |
| Progress | A route with stops: done stops filled, the current one ringed, ahead ones outlined | "3 of 5 stops", on request |
| Containment | Nesting and spatial grouping: portfolio → Project → module → Plan → Action | Breadcrumb, on request |
| Sequence and time | Position along a route, left to right or near to far | Timestamps, on request |
| Who | Persona insignia ([agent insignia](docs/design/arcadia-agent-insignia-prompts.md)) | Name |
| Where | Brand mark and tint | Project name |
| How much | Fill, length or count badge | The number |
| Needs you | The Card at the top, and an `attention` glyph on its object | The Card's one question |
| What a decision is about | The artifact itself on the Card, above the options: the picture, the before and after, the icon at real size in a tab and on a home screen | Its alt text, which a screen reader and the voice read-back say; the worker's record behind "Read the full record" |
| Health overall | The sky's weather | The status line, with reasons |

A screen's own words are capped at one plain sentence of summary. Records written for agents (Plans, Actions, logs) stay behind "Read the full record". A label that repeats what a glyph already says is removed, unless the glyph stands alone where no hover or long-press exists, in which case the word is shown at `type.label`.

## 5a. Screen patterns

How the common pieces of a screen look, so every screen reads as one app. The Activity view (`#/activity`) is the reference for each.

- **Words on the sky.** Text never sits directly on the sky: the sky is dark at night and bright by day, so no ink passes over every phase. A section's heading lives inside its panel. Muted ink is used only on a panel.
- **Sections.** A section is one panel: its heading (`type.heading`) and, at the right, a quiet count badge or one quiet fact (such as "Checked 5:00 AM"), then its content. Panels stack with `space.gap.group` between them.
- **List rows.** A list is one panel of one-line rows on `surface.sunken`, each at least `size.target.min` tall: status glyph, the Project's mark, the title in `type.heading`'s family, then the Project or one quiet fact in `ink.muted`, a short glance at the right ("2/4", "8 days", "To merge") and a chevron. Detail opens in place, one row at a time, and the closed row keeps its detail in the page, so find-in-page still reaches it; a screen reader opens the row like anyone else, and the summary alone must say what the row is. A row that goes elsewhere is a whole-row link with a chevron pointing on; a row that opens in place turns its chevron down. On a phone the title may take two lines and the quiet fact gives way to it. The glance uses whole units only ("38 h", never "38 h 1 min").
- **Folds.** What matters less (earlier items, coverage notes) folds into one sunken row with a glyph, a count or sentence and a chevron, inside the same panel. Folded content stays in the page.
- **Feeds.** History is newest first, grouped by day under `type.label` dividers ("Today", "Yesterday", "Wed 10 Dec"). Each entry is one row with a still glyph for the state it left behind. Past events never animate and never use `attention`: Focus owns what needs the operator now. Show about twenty, then a quiet "Show N more".
- **Counts.** A count is a small glyph, the number in bold and a short word beside it ("4 working"), laid out as a wrapping line. Zero is not drawn. The full phrase ("4 tasks working") is what a screen reader hears. Say a summary once: a sentence or counts, never both on screen.
- **Links and actions.** Accent-coloured, underlined text is for links inside prose only. Navigation in a list is a row. Actions are buttons; a row's secondary actions (Work, Thread, Session, a pull request) are quiet buttons in one wrapping line. Never rust text as an action.
- **Form controls.** Selects and inputs use the shared `.select` look: `surface.sunken`, a `line.subtle` edge (`line.strong` on hover), `radius.control`, `ink.primary` in `type.small`, at least `size.target.min` tall, a drawn chevron and the `line.focus` ring. Never the browser default. Each has a visible caption in `type.label` above it; a group's legend sits inside its panel or is for screen readers only.
- **Phone header.** One row that never clips or overlaps, down to 320 px: Arcadia's mark (the way to Zen), the two places, then the tools. Everything and Projects show no Back; anything deeper starts with Back and its own name, and its other links go in the More menu. Under 1680 px the tools fold into that menu too, so they never cover the places.
- **Tools on a screen.** A tool that isn't always wanted (time to fit, creative time) is one folded row with a drawn chevron until it's opened.
- **Filters.** One compact row of controls inside the panel at the top of the screen it filters, applied in place as they change. A list with no matches says so inside its own panel.
- **Timestamps.** Relative under a day ("8 min ago"); beyond that a clock time under a day divider. A row shows a short time in `type.label`; the full date and time go in `title` and `datetime`. Never a full locale string in a row.
- **Unknown.** Said in two words in `ink.muted`, upright ("Progress unknown"); the reason goes in `title` and to assistive technology. Italic is not a state.
- **Empty.** The section's panel and heading stay, with one plain line inside in `ink.muted`. A section this host can never fill is left out.

## 5b. Taste

What keeps a screen from looking and reading machine-made. These rules are adapted from [taste-skill](https://github.com/Leonxlnx/taste-skill) v2.6 (MIT, read at commit `bada7b7`), kept where they fit a control surface. They apply to the Operator app and to any page an agent builds for a Project. A Project owner's stated look wins over them. The [web interface taste field guide](.agents/skills/arcadia-design/field-guides/web-interface-taste.yaml) holds the same rules as checks a design critique can run.

**Review order.** Learned 2026-12-21, when a Project owner rejected most suggestions from a taste review that had started with this section. Every design review runs in this order:

1. Check the screen against the Project's own written system first: its style guide, tokens, design notes and sibling screens. A suggestion that contradicts a written rule is not made. Propose changing the rule instead, as its own item.
2. An exception without a dated owner decision is a finding. Where one page or element departs from the system (a different font, colour or layout) and no dated record backs it, report it.
3. Start from the owner's recorded taste. Generate a ledger of the owner's dated decisions from the repository (for example, comments in the form "(Owner, date)") and read the Project's verdict log. Do not raise what a decision or verdict already settles. After the review, log one verdict per answered suggestion, and leave a dated comment in the code for each one built.

Only then use the checks below. Judge motion live or from a recording, never from a still frame.

**Clear in three seconds.** On first look, the screen shows what it is about and the one next step. One thing leads, and there is at most one short paragraph.

**Not the default look.** These read as generated, so they are not used:

- Eyebrow labels above headings, and "01 / 02" numbering of steps. The app's own `type.label` (mono, uppercase) for status words and ids is a system role, not an eyebrow: it never sits above a heading as decoration.
- A row of three look-alike cards, badges on everything, glow, and preset purple or neon.
- Decorative rules and arrows after every link.
- A strip of three or four big numbers, each over a one-word label. A number goes in the sentence or row it proves.

**Words.** Plain words and short sentences in the operator's language.

- No filler words: seamless, robust, powerful, unlock, elevate, empower, leverage, cutting-edge, best-in-class. Each one stands in for a fact; write the fact instead.
- No stock lines ("Say goodbye to…", "X made simple", "Ready to…?"), no "X. Y." two-fragment headings, no question answered in the next breath ("The result? …"), no "-ing" tail tacked onto a fact (", ensuring…").
- No exclamation marks in body text, emoji as bullets or em dashes in UI copy.
- Never invent a number, a time, a detail or a success. Use the record's facts; without them, write a plainer line.
- Watch for one warm, wry "house voice" across every Project. Each Project speaks in its own register.

**Honest controls.**

- A button says its action and object in two to four words ("Merge PR", "Send reply"), and does exactly that. "Send" sends.
- Never show success before the write is saved. Say when the cause or result is unknown. Give the smallest fix with an error, and keep what the operator typed.
- Tell draft, preview and saved apart at a glance. Label samples and demos as such.
- Prevent a second write from a double tap, and return focus to the control that started an action, or its nearest successor.

**Edge cases before it ships.** Try a very long name, an empty result, a rejected save, the last item in a filter, a phone at 320 px with large text, and the keyboard open over a form.

**Motion.** Small, short and in answer to the operator or a real change (§3 Motion). At most one big moment on a screen. No bounce or overshoot, no scroll hijacking, no loop on a heading or a whole card. The sky and `motion.duration.ambient` are the app's own sanctioned loops. A loop longer than five seconds can be paused, and reduced motion goes straight to the end state.

**Look at your own work.** Before a UI PR is called ready, render the changed screens at 2x on a phone (360 to 390 px) and a laptop (1280 px), plus a 320 px overflow check, in light and dark ([design screenshots](.agents/skills/arcadia-design/references/design-screenshots.md)). Judge each changed piece cropped on its own, then the whole screen. Write what reads cheaper in measurable terms (tone, shadow, size, weight, spacing), fix only those, and look again. After five rounds, draw less: a smaller idea done fully beats a large one left rough.

## 6. Interaction principles

These are written without screens, so they hold on a phone, a desk or in XR.

1. **Objects.** Everything the operator deals with is an object with an identity, a kind, a place and a state. One object looks like itself everywhere: as a node in the sky, a row in a list, or a Card. It never gets a second icon or name in another view.
2. **Places.** Context is a place. Zooming out reaches the parent, zooming in reaches detail, and relationships keep their positions so the operator can learn where things live. Moving between portfolios and Projects is moving between places, marked by brand.
3. **States.** Each kind of object declares its finite states, and every state has an encoding from §3. Appearance follows the recorded state only. Animation can show a change that happened; it never implies approval or progress that hasn't. Mission Control's rule holds here too: every status on screen is real, and nothing pretends to be a readout.
4. **Decisions.** Only a Card asks for anything. One question, up to four options with a one-line consequence each, a marked recommendation, and the answer given in place: one tap answers, held a few seconds with Undo before it goes; a permission ask that must always be asked keeps pick, then Answer. An answered Card is sealed with who, where and when. Nothing else, including a chat message, asks for a choice. A Card about something visible shows it: typed artifacts (image, before and after, icons, link) sit between the question and the options, every picture with alt text, and the worker's longer record is folded away. A question that asks the operator to judge what they can't see is a defect.
5. **Attention.** Attention is spent, not grabbed. Three levels: *ambient* (the sky; the default), *notice* (a badge or arrival pulse) and *interrupt* (Stop and urgent banners only). At most one thing calls for the operator at a time. Everything else waits in its place.
6. **Never wait.** Every input gets a response within `motion.duration.instant`: the place changes at once and the data fills in, with a line saying what it is reading.
7. **Reversible by default.** Where a step can be undone, do it and offer undo. Where it can't, say so on the option itself.

### Mapping to other media

| Principle | Phone and web | XR |
|---|---|---|
| Layers | Scene, View, Overlay as z-order | Far field, working plane, near field at hand |
| Places | Routes and nesting, zoom | Rooms and anchored positions in space |
| Brand | Tint, mark, accent edge | Ambient light and a marker at the room's threshold |
| Status | Glyph shape + colour | Glyph form on the object, plus a spatial sound |
| Attention | Ambient, notice, interrupt | Periphery, glance-at, in front of you |
| Decisions | Card in the overlay | Card brought to hand; answered by touch, gaze or voice |

## 7. Accessibility floor

WCAG 2.2 AA contrast, verified by the token build. 44-pixel targets. Visible focus. Every glyph, mark and route has an accessible name. Reduced motion and reduced transparency are honoured. Light and dark are both first-class. Nothing depends on hover alone. This is the floor; [UX-VISION.md §6](docs/design/UX-VISION.md#6-accessibility-past-the-floor) sets the bar above it for blind and deaf operators and for voice.

## 8. Changing the design

- A design change is a PR that edits the token file and, when meaning changes, this file. Components should rarely change for a design change; if many do, a token is missing.
- The app's visual tests screenshot a reference screen under the base theme and two sample Project themes, in light and dark.
- New semantic tokens need a role that no existing token covers. Prefer reusing a role over adding one.

## 9. From the current dashboard

The Next.js dashboard's palette maps onto roles, so nothing learned there is lost:

| Dashboard | Role |
|---|---|
| `canvas`, `panel`, `line` | `surface.canvas`, `surface.panel`, `line.subtle` |
| `ink`, `muted` | `ink.primary`, `ink.muted` |
| `moss` | `status.done`, and `intent.primary` in the base theme only |
| `steel` | `status.working` |
| `gold` | `status.attention` |
| `clay` | `status.failed` |

The dashboard's colours are superseded by the Mission Control values. The sol sky and weather are reused as the Scene ([mission-control-sky-react-reuse.md](docs/design/mission-control-sky-react-reuse.md)); the sky keeps its own keyframe tables (`sol-phase.ts`) and is not driven by these tokens.

## 10. Where this departs from Mission Control

The site is a marketing page that measures demand; the app is a control surface. These are the deliberate differences:

| Mission Control site | This app | Why |
|---|---|---|
| Amber (`busy`) means "in progress" | Amber means "needs you" (`attention`); in progress is blue | The operator's attention is the scarcest thing, so the warmest status colour is reserved for it |
| Four statuses: ok, busy, explore, later | Eight, adding violet `blocked` and crimson `failed` | The app must show stuck and broken work. Both hues sit at least 20° from rust so they never read as brand |
| Status is a dot plus a mono word | Status is a shape plus colour plus word | Never colour alone, and the shape must survive without the word in dense views |
| One file, "a few tokens", no design system (site PRD §21 #12) | Strict semantic tokens with a lint rule | The app is large, themed per Project and must change from one place |
| Theme is the site's only one | Portfolio and Project can set accent, tint, mark and name | Orientation across many Projects |
| Panels are 80% opaque | 97% in light, 94% in dark | The sky here follows the hour, and a light panel over a night sky turned a muddy grey. Words come first in an app that is read all day |
| Rust everywhere a brand moment appears | Rust only in the base theme; a Project's accent replaces it inside that Project | Each Project's room needs its own light |

## 11. Open

- The lowercase **arcadia** wordmark and the final Arcadia mark.
- Whether `waiting` and `idle` need different colours, not just different shapes.
