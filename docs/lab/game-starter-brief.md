# Lab game starter: resource brief (Mira, 2026-12-14)

The research behind `templates/lab-starters/game/`, Arcadia's starter for
games made with a child in the Lab. Versions were checked against
registry.npmjs.org on 2026-12-14. A later reader should re-check them
before bumping the pins.

## Verdict

pmark proposed Phaser for the game, Three.js for the backgrounds and React
for the overlays. Mira's verdict:

- **Keep Phaser.**
- **Keep Three.js only as an optional background.** It gets its own canvas,
  behind a see-through Phaser canvas. Do not try to share one WebGL
  context: Phaser 4 rebuilt its renderer, so sharing is fragile.
- **Use Preact + htm for the overlay.** It has React's hooks API and needs
  no build step. Real React 19 also works through esm.sh, but it is heavier
  and loading two copies of React can break hooks.

The three together are more than a child's prototype strictly needs: about
830 KB gzipped and two WebGL contexts. That is why the background is one
setting away from off.

## Versions and how they load (no build step)

| Library | Pinned | Loaded from |
| --- | --- | --- |
| Phaser | 4.3.0 (4.0.0 shipped 2026-04; the last 3.x is 3.90) | `phaser@4.3.0/dist/phaser.esm.min.js` |
| Three.js | 0.187.0 (r187) | `three@0.187.0/build/three.module.js` |
| Preact | 11.3.0 | `preact@11.3.0/dist/preact.mjs` and `hooks/dist/hooks.mjs` |
| htm | 3.1.1 | `htm@3.1.1/dist/htm.mjs` |
| ZzFX | 1.4.0 (MIT) | `zzfx@1.4.0/ZzFX.js` |

All of them come from jsDelivr through an import map in `index.html`.

- **Phaser 4.3.0 is four days old.** If it regresses, fall back to 4.2.1.
- **Phaser's npm package ships agent skills** (`skills/*/SKILL.md`). Agents
  must read `phaser4-core` before writing Phaser code. Most tutorials online
  are Phaser 3, and v3 habits break in v4.

## Pitfalls and how the starter handles them

- **Sandboxed pages.** Pages in the Lab have the sandboxed origin `null`.
  - **Files in the experiment's own folder load cross-origin.** The
    Operator app already sends `Access-Control-Allow-Origin: null` on
    experiment files. The deployed Worker serves the page from its own
    origin, so the question does not arise there.
  - **CDN files need `*`.** jsDelivr sends it.
  - **There is no localStorage.** Use `lab.get/set`.
- **Two WebGL contexts on iPad and iPhone.** The background runs at pixel
  ratio 1 and about 30 fps with the low-power setting. Its loop runs on
  requestAnimationFrame, so it stops when the tab is hidden.
- **iOS sound.** Sound stays off until a tap. The "Tap to play" button
  resumes ZzFX's audio context.
- **Touch.**
  - The overlay is `pointer-events: none`; only its buttons and panels take
    taps.
  - The stage is `touch-action: none`, and the viewport turns off zoom.
- **Speed.** Movement uses delta time, so it stays right when iOS throttles
  the frame rate.

## Alternatives considered

- **Phaser alone with a parallax or gradient background.** One engine.
  This is the starter with `FANCY_BACKGROUND = false`.
- **KAPLAY (formerly Kaboom).** The friendliest API for a child, but its
  stable line has been quiet since June 2025 and v4000 is still alpha.
- **Excalibur 1.0.** Solid, but more engineering-flavoured than a child
  needs.
- **Plain DOM for the overlay.** Enough for a score and one menu.

## Making it fun to build together

- **Emoji sprites mean no art pipeline.**
- **One kid's file, `game-settings.js`**, holds plain named values, each
  with a comment.
- **Sounds come from ZzFX number lists.** The ZzFX designer page produces
  them ready to paste.
- **Kenney.nl assets are CC0** for when real art is wanted. Record every
  licence in `CREDITS.md`.

## Sources

- Phaser 4.0.0: https://github.com/phaserjs/phaser/discussions/7274
- Phaser 4.3.0 notes: https://newreleases.io/project/npm/phaser/release/4.3.0
- Phaser skills: https://github.com/phaserjs/phaser/tree/master/skills
- three.js releases: https://github.com/mrdoob/three.js/releases
- React 19.3: https://react.dev/blog/2026/09/09/react-19-3
- React 19 dropping UMD: https://react.dev/blog/2024/04/25/react-19-upgrade-guide
- ZzFX: https://github.com/KilledByAPixel/ZzFX
- Kenney licence: https://kenney.nl/support
