---
title: Rooms, a colour, mark and sky for each current Project
status: design for the operator's review, 2026-12-14
description: Each of the five current Projects (Arcadia, MartianRover, Private Practice Now, MIDI Opener, Number Trek) gets its own accent colour, a one-colour mark drawn from its own icon, and its own daylight in the shared Mars sol. All five pass contrast in light and dark over their own sky.
---

# Rooms: a colour, mark and sky for each current Project

**Status:** design for the operator's review, 2026-12-14. It grants no authority and changes no gate. Designed by Iris for the plan "Brand-themed rooms" (module: themes). It follows [DESIGN.md](../../../DESIGN.md) §3 (contrast pairs, status), §4 (theming) and §6.2 (places).

**Sketch:** [prototypes/rooms.html](../prototypes/rooms.html). Each room is shown at noon in light and dark, with a band showing one whole sol. The page is generated from the code, so it can't drift. **Source of truth:** [`apps/web/src/design/rooms.ts`](../../../apps/web/src/design/rooms.ts). **Proof:** [`rooms.test.ts`](../../../apps/web/src/design/rooms.test.ts) and [`server/theme.test.ts`](../../../apps/web/server/theme.test.ts).

**This task's bar, word for word:** "Colour, mark and sky for Arcadia, PPN, MIDI Opener, Number Trek and Martian Rover; Contrast passes in light and dark".

## 1. The design in one sentence

**Each room keeps the one house, with the same night, stars, clock, status and type. It changes three things: the accent (buttons, edge, selection), a mark drawn from the Project's own icon, and the hue of the daylight in the sky. You know where you are from the colour of the light before you read a word.**

```
            accent      mark                         sky (day → sunset)               why
 Arcadia    ██ rust     △  open A                    butterscotch → blue   (Mars sol) the house colour, Mission Control's sky
 MartianRvr ██ olivine  ◎  treads in orbit           green mineral → rust  (Olivine)  Mars's green mineral; the studio's rust at dusk
 PPN        ██ navy     ◓  sun on the horizon        periwinkle → peach    (Morning calm) its navy, its favicon's sunrise
 MIDI Opnr  ██ magenta  ♫  two beamed notes          magenta → cool blue   (Encore)   stage light; music needed a hue no status uses
 Number Trk ██ teal     ⊕  plus in a sun             teal → gold           (Trail sky) the game's sky and sun, its + icon
```

## 2. The five rooms

The accent is chosen once. The light and dark values, accent text and button ink are derived (`brand.ts`). The ratios are the **worst** found anywhere over the room's own sky. They are sampled every 0.005 of a sol, at zenith, mid-sky and horizon, on both the panel and the raised surface, with the room's tint applied.

| Room | Accent (chosen) | Light: accent · text · button ink | Dark: accent · text · button ink | Tint | Mark | Sky |
|---|---|---|---|---|---|---|
| Arcadia | `#c43f16` | `#c43f16` 3.38 · `#a72d02` 4.56 · white 5.16 | `#d25431` 3.25 · `#e97252` 4.50 · ink 4.64 | none (base) | open A ([svg](marks/arcadia.svg)) | Mars sol |
| MartianRover | `#6b7d2a` | `#637423` 3.22 · `#4b590d` 4.78 · white 5.18 | `#7a8c3f` 3.46 · `#99aa65` 5.08 · ink 5.19 | 0.05 | treads in orbit ([svg](marks/martianrover.svg)) | Olivine |
| Private Practice Now | `#102443` | `#102443` 9.46 · `#102443` 9.46 · white 15.49 | `#71829c` 3.34 · `#90a0b9` 4.91 · ink 4.94 | 0.04 | sun on the horizon ([svg](marks/ppn.svg)) | Morning calm |
| MIDI Opener | `#a23b84` | `#a23b84` 3.70 · `#8c2c71` 4.77 · white 6.01 | `#c163a3` 3.42 · `#de86c0` 5.07 · ink 5.12 | 0.05 | two beamed notes ([svg](marks/midi-opener.svg)) | Encore |
| Number Trek | `#00a093` | `#00796e` 3.24 · `#005b51` 4.91 · white 5.30 | `#00a093` 3.89 · `#47b8ab` 5.26 · ink 5.92 | 0.06 | plus in a sun ([svg](marks/number-trek.svg)) | Trail sky |

The bar is 3:1 for the accent edge and 4.5:1 for text: every cell passes. Ink (primary, secondary and muted) also holds 4.5:1 on every surface over every room's sky. The muted ink's worst case is 4.59 (PPN and Number Trek, light).

### How each was chosen

| Room | Options weighed | Chosen, and why |
|---|---|---|
| MartianRover | Keep its rust `#b8552e` (its current `theme.json`); its orbit blue `#2f7fd8`; graphite tread | **Olivine.** Its rust sits 5° of hue from Arcadia's, so the two rooms would look the same. The orbit blue *is* `status.working`. Graphite reads as disabled. Olivine is Mars's own green mineral and the only open hue band left near it. The studio's rust comes back in its sunset. |
| PPN | Its navy `#102443`; its rust `#8d362a`; the fixture's steel `#2f6f8f` | **Its navy**, exactly as on its site. Its chroma (0.064) sits under the status-clash threshold, so it never reads as `working`. Rust would collide with Arcadia. |
| MIDI Opener | Its iOS system blue and yellow; the fixture's violet `#8a4fbf` | **Magenta.** Its blue is `working`, its yellow is `attention` and violet is `blocked`. Magenta is the open hue nearest to "music", 38° from `failed`. |
| Number Trek | Its orange `#fb8500` and gold `#ffb703`; the fixture's teal `#2f8f8a`; a brighter teal `#00a093` | **The brighter teal**, the game's sky. Orange and gold sit on `attention`. The fixture teal and PPN's navy came out too close in dark (ΔE<sub>OK</sub> 0.083). The brighter teal clears 0.1 from every other room in both schemes. The game's gold returns as its golden hour. |
| Arcadia | none | The base theme's rust, unchanged. It is the house colour. |

The hues spread around the wheel at roughly 75° steps, each clear of every status hue: rust 36°, olivine 121°, teal 185°, navy 259° (low chroma), magenta 341°. The test checks that every pair of rooms differs by more than 0.1 in OKLab in both schemes, and every pair of noon skies by more than 0.04.

## 3. Marks

Each mark is one 24×24 path, filled even-odd in `currentColor`. It reads in one colour at 16, 24 and 48 px (the sheet shows all three) and is drawn from the Project's real icon:

- **Arcadia**: the open A, the mark the app already used.
- **MartianRover**: its favicon "treads in orbit", with the orbit ring, Mars, and two rover tracks cut across it.
- **PPN**: its favicon, the sun rising over a horizon line.
- **MIDI Opener**: two beamed eighth notes. The app has no icon mark of its own in the repo.
- **Number Trek**: its favicon, a plus in a sun.

The server now reads such a mark. A theme whose `mark` names a `.svg` inside its own `docs/design` folder, holding exactly one path, is inlined as `{ kind: "path" }`. Anything else falls back, as before, to an emoji or the name's initial (`readTheme`, `loopSource.ts`).

## 4. The sky

DESIGN.md §4 said the sky "is shared by every Project and is never themed", because it carries system weather. The plan asks for a sky per room. This design keeps both:

```
 phase   0 ─── 0.2 ── 0.25 ── 0.32 ───── 0.5 ───── 0.68 ── 0.74 ── 0.775 ── 0.83 ─── 1
 rows    night  night  TWILIGHT  DAY       DAY       DAY     DAY    TWILIGHT  night   night
         └ shared ┘   └ room's  └──────── room's day hue ────────┘ room's    └ shared ┘
                        twilight hue                                twilight hue
```

- **Shared, never themed:** the sol clock, the night rows, the stars and the weather. At night every room is the same house.
- **The room's own:** the OKLCH *hue* of the four day rows and the two twilight rows. Their lightness and chroma are kept, so the light on the panels hardly moves. The test proves that each surface still passes over the room's actual sky, not over an assumed one.
- A room's sky is a name in its theme (`$extensions.com.arcadia.brand.sky`), from a closed set in `ROOM_SKIES`. A Project can't paint arbitrary sky colours, so the contrast proof always covers every sky that can exist.

| Sky | Day hue | Twilight hue | Reads as |
|---|---|---|---|
| Mars sol | (base) | (base) | Butterscotch day, blue sunset |
| Olivine | 130 | 40 | Green-mineral day, rust sunset |
| Trail sky | 205 | 80 | Clear teal day, golden hour |
| Morning calm | 265 | 25 | Soft periwinkle day, peach sunrise |
| Encore | 335 | 235 | Magenta stage light, cool blue sunset |

`roomSkyTable(sky)` returns the sol table for a room, and `skyAt(p, dark, table)` already accepts it. Wiring the shell's sky to the current room is the next build step. Crossing rooms should cross-fade the table over `motion.duration.settle`, as the tint does.

### Card patterns

Project tiles, decision and fix-it cards, room-thread cards, and loading cards
use the same tile within a Project's scope. The existing room sky selects the tile.

| Room sky | Tile |
|---|---|
| Mars sol, unspecified or unrecognized | Interlocking waves |
| Morning calm and Encore | Tall, fine-line waves |
| Olivine and Trail | Isometric cube maze |

Portfolio cards outside a Project's scope use interlocking waves by default.
The New project tile uses the portfolio scope. The mask uses inverse ink from
the current color scheme, keeping amber available for requests and other
items that need the operator.

## 5. Contrast: what changed, and one defect found

**Accent derivation now accounts for the sky.** Before, `brand.ts` checked accent text against the opaque panel. Panels are translucent (80% light, 86% dark), so over the night sky in light Arcadia's own accent text measured 3.38:1, not 4.5. The build script says this check "is still owed". `deriveBrand` now walks each accent against every backdrop it can land on: panel and raised, over every sol sky colour, under the room's tint. If a fill can carry neither white nor near-black ink at 4.5:1, it keeps walking. This applies to every brand, the portfolio and new Projects included. One visible effect: Arcadia's dark-scheme accent moves from `#ca4722` to `#d25431`.

**Base-token defect found (not themed, not fixed here).** On the light scheme's night sky, four status colours fall under 3:1 on the panel in *every* room, Arcadia's included: `done` 2.28, `working` 2.67, `waiting` 2.50 and `attention` 2.50 (each is above 3:1 on the opaque panel). Status is never themed (DESIGN.md §1.3), so no room can fix it. The test holds every room to "3:1, or no worse than the base sky by more than its tint", and PPN's tint was lowered to 0.04 to meet that. **Fixed 2027-01-01:** the panels became near-solid (97% in light, 94% in dark) and `done` a little darker in light, so all of them read at 3:1 or better in every room, and the test holds them to it.

## 6. Installing a room

Each room's theme is [`<slug>.theme.json`](.) with [`marks/<slug>.svg`](marks). To install one, copy both into the Project's `docs/design/` folder (`theme.json`, `marks/<slug>.svg`). Arcadia's own is installed in this repository ([`docs/design/theme.json`](../theme.json)). The plan's Settings task will do this from the room's Look row ([settings](../settings/README.md) §2). Until then, the other four Projects show their current theme or none. MartianRover's repository still has its rust `🌐` theme.

To change a room, edit `rooms.ts`, then run `cd apps/web && node --import tsx scripts/rooms-sheet.ts` to rewrite the theme files, marks and sheet, and run `rooms.test.ts`.

## 7. The Project's own icon

A Project's real app icon, found in its own checkout, takes the place of the drawn mark wherever the Operator app draws a Project's `Mark` (Focus Board, Project page and room head, Projects and home lists, cards, Activity, Zen, the room display, Remote, the back burner and Velocity). It sits in the mark's own box on a fixed light plate with a hairline, so it reads the same in light and dark. The room keeps its accent, tint and sky; only the mark changes. A future surface that names a Project (the dockable status bar in design, #3738) gets the icon by drawing `<Mark project={slug} …>`.

- **Where it is found** (`apps/web/server/projectIcon.ts`, read-only): `docs/design/icon.svg|png` first, then a native app's own icon (the biggest PNG under the cap in an Xcode `AppIcon.appiconset` at `ios/App/App/Assets.xcassets/`, `<top-level folder>/Assets.xcassets/` or `apps/<app>/ios/…`, then an Android `mipmap-*/ic_launcher.png`), then a web app's `apple-touch-icon`, `icon`, `logo` or `favicon` under the root, `apps/web`, `apps/app`, `apps/site`, `apps/marketing` and the other `apps/*`. The list is fixed and bounded, and what it finds is kept five minutes; the icon shown is opened again on every read.
- **What is served:** only a `.png`, `.jpg`, `.webp`, `.gif`, `.svg` or `.ico` file inside the checkout, after links are followed, of at most 256 KB, whose bytes are the format its name says. Anything else is no icon. `GET /api/v1/projects/<slug>/icon` serves it with the picture guards (`sandbox` CSP, `nosniff`).
- **Fallback:** a Project with no icon, or one whose file fails to load, keeps its drawn mark and colour. The mark draws as before until the icon has loaded, so nothing changes size and no broken image shows.
- **Choosing:** Settings › App icon offers Automatic (the first found), each icon found, any other image file inside the folder, or None (the room's own mark). The choice is the Project's `icon` setting in Arcadia's own record; nothing in the checkout changes.
- **Accessibility:** the mark keeps its role and name (the Project's name), or stays hidden beside the name it decorates; the picture itself has empty alt text.

Found on 2026-12-24 in the registered checkouts: Arcadia `apps/web/public/apple-touch-icon.png`; MartianRover `public/favicon.svg`; MIDI Opener `MIDI Opener/Assets.xcassets/AppIcon.appiconset/512.png`; Number Trek `ios/App/App/Assets.xcassets/AppIcon.appiconset/mac-512@2x.png`; Private Practice Now `apps/marketing/public/apple-touch-icon.png`. Lab and Web Game DSL have none and keep their marks.
