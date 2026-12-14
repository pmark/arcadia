# This game started from Arcadia's game starter

Made to be built together with a child: they say what they want, the agent
makes it, they play it a minute later. Keep every change small, visible and
fun.

## The files

| File | What it is |
| --- | --- |
| `game-settings.js` | **The kid's file.** Emoji, speeds, colours, sounds, lives. Plain named values with a comment each, and no logic. Put every new knob here. |
| `scenes/play.js` | The game: a Phaser 4 Scene with Arcade physics. |
| `overlay.js` | Buttons and words on top (start, score, game over): Preact + htm, which reads like React with no build step. |
| `background.js` | The moving 3D background (Three.js), loaded only when `FANCY_BACKGROUND` is true. |
| `store.js` | The small shared state the game and the overlay both use, and the best score kept in the Lab's store. |
| `sounds.js` | Sounds made by ZzFX from numbers, so there are no sound files. |
| `main.js`, `index.html`, `style.css` | Start-up, the import map and the three stacked layers. |

## Rules for the agent

- **Phaser 4, not 3.** Most tutorials online are Phaser 3. Before writing
  Phaser code, read the `phaser4-core` skill (and any skill for the topic) in
  the `phaser@4.3.0` npm package's `skills/` folder, e.g.
  `https://cdn.jsdelivr.net/npm/phaser@4.3.0/skills/phaser4-core/SKILL.md`.
  Use event constants (`Phaser.Input.Events.POINTER_DOWN`), not strings.
- **The kid's file stays readable.** A new idea ("make it rain cats") becomes a
  setting in `game-settings.js` with a short comment an 8-year-old can follow,
  then code elsewhere that reads it.
- **Emoji and shapes first.** `this.add.text(x, y, "🐸", { fontSize: "64px" })`
  needs no art. If a picture is wanted, put it in this folder, load it with a
  relative path (`./art/cat.png`), and note its licence in `CREDITS.md`
  (Kenney.nl assets are CC0).
- **The game and the overlay talk only through `store.js`**: the game calls
  `store.set({ score })`, the overlay calls `store.set({ screen: "play" })`.
- **Keep data with the Lab's store** (`window.lab.get/set`), never
  localStorage: the page runs in a sandbox where it isn't there.
- **Phone and tablet first.** Taps, drags and big buttons (48px or more); the
  keyboard is a bonus. Test it at phone size.
- **Libraries come from the import map in `index.html`**, pinned to one
  version. Add one there, from jsDelivr, only when it earns its place.

## Why this stack

Arcadia's researcher Mira checked it on 2026-12-14 (brief:
`docs/lab/game-starter-brief.md` in Arcadia). Phaser 4.3 is the current stable
line. Three.js r187 only draws the background, on its own canvas behind a
see-through Phaser canvas, at low resolution and about 30 frames a second to
spare iPad batteries; turn it off and the game is one engine. Preact + htm
gives React's components and hooks with no build step. To use React itself,
map `react` to `https://esm.sh/react@19.3.1` and `react-dom/client` to
`https://esm.sh/react-dom@19.3.1/client?deps=react@19.3.1` in the import map;
then in `overlay.js` import `{ createElement as h, useEffect, useState }` from
`react`, bind htm to that `h`, and mount with
``createRoot(holder).render(html`<${Overlay} />`)`` from `react-dom/client`.
