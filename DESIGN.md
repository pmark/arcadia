# DESIGN.md

**Status:** proposal for the operator's review, 2026-12-10. It grants no authority and changes no gate. Once merged, it governs the Arcadia web app (TypeScript, Vite + React, served by the host; later wrapped for iOS with Capacitor). Where a component and this file disagree, this file wins and the component is the bug.

The machine-readable source of truth is [`docs/design/tokens/base.tokens.json`](docs/design/tokens/base.tokens.json), in the Design Tokens Community Group format, version 2025.10. This file says what the tokens mean and the rules for using them. The token files move into the app's package when the app exists; their contents don't change.

## 1. Five rules

1. **Tokens or nothing.** A component never contains a raw colour, size, duration, shadow or font. It uses a semantic token. Lint rejects hex, `rgb()`, `oklch()`, `px` and `ms` literals outside the token build.
2. **Semantic names only.** Components ask for a *role* (`color.status.blocked`, `space.gap.related`), never a *value* (`red-600`, `space-4`). Primitives exist only to feed semantic tokens.
3. **Brand orients, status informs.** A portfolio or Project may restyle its brand tokens and nothing else. Status, type, spacing, motion and accessibility never change between Projects, so the same state looks the same everywhere.
4. **Show before you say.** If a fact can be a shape, a position, a colour role, a mark or a fill, draw it. Text is the explanation behind it, available on request and always to assistive technology.
5. **Never colour alone.** Every state has a shape and an accessible name as well as a colour. A screenshot in greyscale must still be readable.

## 2. Token tiers

```
primitive  →  semantic  →  component (rare)
oklch(…)      color.status.blocked   card.edge.blocked
```

- **Primitive:** raw palette and scales. Private to the token file.
- **Semantic:** the only tier components may use. Named by role, not appearance.
- **Component:** allowed only when a component needs a named exception, and it must alias a semantic token.

Colours are written in OKLCH, so light and dark themes, tints and contrast can be derived from one value. The build emits CSS custom properties (`--color-status-blocked`) and a typed TS map, so a misspelt token fails to compile.

## 3. Semantic tokens

### Colour roles

| Group | Roles | Use |
|---|---|---|
| `surface` | `canvas`, `panel`, `raised`, `sunken`, `scrim` | Backgrounds, from furthest to nearest |
| `ink` | `primary`, `secondary`, `muted`, `inverse` | Text and glyphs on surfaces |
| `line` | `subtle`, `strong`, `focus` | Dividers, outlines, the focus ring |
| `status` | `done`, `working`, `waiting`, `attention`, `blocked`, `failed`, `idle`, `unknown` | State of an object. Never brand-tinted |
| `intent` | `primary`, `danger`, `neutral` | What an action will do |
| `brand` | `accent`, `accent-ink`, `tint` | Where you are. The only themeable group, with the brand mark and name |

Only these pairings are allowed, and the token build checks each one in light and dark against WCAG 2.2 AA (4.5:1 for text, 3:1 for glyphs and edges), failing on any miss:

- `ink.primary`, `ink.secondary` and `ink.muted` on `surface.canvas`, `surface.panel`, `surface.raised` and `surface.sunken`.
- `ink.inverse` on filled `intent.*`, and `brand.accent-ink` on `brand.accent`. Never on a surface.
- `ink.inverse` glyphs (not text) on filled `status.*`, at 3:1.
- `status.*`, `line.strong` and `line.focus` as glyphs or edges on any surface.

### Status vocabulary

Status is the most important thing the app draws, so it has one fixed encoding everywhere.

| Status | Colour role | Shape | Motion |
|---|---|---|---|
| `done` | green | filled circle | none |
| `working` | cyan | ring with a moving arc | slow rotation (stops under reduced motion) |
| `waiting` | slate | ring with a gap | none |
| `attention` | amber | upward triangle | one arrival pulse, then still |
| `blocked` | orange-red | square | none |
| `failed` | red | circle with a cross | none |
| `idle` | neutral | dashed ring | none |
| `unknown` | neutral | hollow diamond | none; never shown as calm |

`attention` means *the operator is needed*. Only an open Card may produce it.

### Type

One family for interface text, one monospace for ids and code. Five sizes, named by job: `type.display`, `type.title`, `type.body`, `type.label`, `type.caption`. Two weights. Line height belongs to the token. No other sizes.

### Space, size and radius

- Space is a 4-pixel scale exposed by relationship: `space.gap.tight`, `space.gap.related`, `space.gap.group`, `space.gap.section`, plus `space.inset.*` for padding. Closeness means relatedness, so the name says which.
- `size.target.min` is 44, and nothing tappable is smaller.
- Radius has three steps (`radius.control`, `radius.card`, `radius.sheet`) plus `radius.round`.

### Elevation = layer

Elevation matches the Workspace's approved three layers ([workspace-layers.md](docs/design/relay/workspace-layers.md)), not decoration.

| Token | Layer | Holds |
|---|---|---|
| `elevation.scene` | Scene | Sky, weather, status at a glance |
| `elevation.view` | View | The current context: routes, Plans, artifacts |
| `elevation.overlay` | Overlay | Relay, Cards, sheets, the composer |
| `elevation.alert` | Above all | Stop and urgent banners only |

Each step pairs a z-index with a shadow and, on the overlay, a scrim. Components pick a layer, never a z-index.

### Motion

| Token | Duration | Use |
|---|---|---|
| `motion.duration.instant` | 80 ms | Press feedback |
| `motion.duration.quick` | 160 ms | Small state changes |
| `motion.duration.settle` | 320 ms | Objects moving between places |
| `motion.duration.arrival` | about 5 s | A change landing vividly, then fading (weather rhythm) |
| `motion.duration.ambient` | long, looping | Breath of a settled state |

Easing is `motion.ease.standard`, `.enter` and `.exit`. Motion only animates `transform`, `opacity` and `filter`. Under `prefers-reduced-motion`, `arrival` and `ambient` become a single static change and `settle` becomes a cross-fade.

### Interaction states

`state.hover`, `state.pressed`, `state.selected`, `state.disabled` and `state.stale` are overlays expressed as opacity tokens, applied the same way to every control. Focus is always visible and uses `line.focus`, never the brand accent. Stale dims the object and adds a "changed" mark; it never just greys out.

## 4. Theming: portfolio and Project

Theming exists so the operator knows *where they are* without reading. It is resolved in three layers, each overriding only the brand group:

```
base (Arcadia)  →  portfolio  →  Project
```

A theme file sets at most these. The two colours are tokens (`color.brand.*`); the mark and name are metadata under `$extensions` → `com.arcadia.brand`, because the token format has no type for them.

| Token | What it is | Limits |
|---|---|---|
| `color.brand.accent` | One OKLCH colour | `accent-ink` and the dark-mode variant are derived, not chosen |
| mark | An SVG glyph or a single emoji | Shown at 16, 24 and 48 px; must read in one colour |
| `color.brand.tint` | Hue cast on `surface.canvas` and `surface.panel` | Chroma capped at 0.02, so surfaces stay neutral and contrast holds |
| name | Short display name | Used in the accessible name of the mark |

Where brand appears: the Project's mark and name, a thin accent edge on the frame, selection, the primary button and the Project's routes in the portfolio view. Where it never appears: status, warnings, focus and Cards' answer buttons.

The build warns when an accent sits within 20° of hue of a status colour with chroma above 0.1, and suggests the nearest safe hue. Status shapes keep it unambiguous either way.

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
| Health overall | The sky's weather | The status line, with reasons |

A screen's own words are capped at one plain sentence of summary. Records written for agents (Plans, Actions, logs) stay behind "Read the full record". A label that repeats what a glyph already says is removed, unless the glyph stands alone where no hover or long-press exists, in which case the word is shown at `type.caption`.

## 6. Interaction principles

These are written without screens, so they hold on a phone, a desk or in XR.

1. **Objects.** Everything the operator deals with is an object with an identity, a kind, a place and a state. One object looks like itself everywhere: as a node in the sky, a row in a list, or a Card. It never gets a second icon or name in another view.
2. **Places.** Context is a place. Zooming out reaches the parent, zooming in reaches detail, and relationships keep their positions so the operator can learn where things live. Moving between portfolios and Projects is moving between places, marked by brand.
3. **States.** Each kind of object declares its finite states, and every state has an encoding from §3. Appearance follows the recorded state only. Animation can show a change that happened; it never implies approval or progress that hasn't.
4. **Decisions.** Only a Card asks for anything. One question, up to four options with a one-line consequence each, a marked recommendation, and the answer given in place. An answered Card is sealed with who, where and when. Nothing else, including a chat message, asks for a choice.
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

WCAG 2.2 AA contrast, verified by the token build. 44-pixel targets. Visible focus. Every glyph, mark and route has an accessible name. Reduced motion and reduced transparency are honoured. Light and dark are both first-class. Nothing depends on hover alone.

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

The sol sky and weather are reused as the Scene ([mission-control-sky-react-reuse.md](docs/design/mission-control-sky-react-reuse.md)). Their palettes become scene tokens rather than literals when ported.

## 10. Open

- Typeface for the interface and the lowercase **arcadia** wordmark.
- Whether a Project may also restyle the sky, or only tint it.
- The final Arcadia mark and base accent. The skeleton uses a placeholder violet.
