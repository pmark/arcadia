# Screenshots of a design sketch, into the workspace asset store

Use this when a design needs to be proven on a phone and a laptop. Sketches live in `docs/design/prototypes/<name>.html` and use `apps/web/src/styles/tokens.css`. Screenshots never go in git; they go in the workspace asset store.

1. In a worktree, run `node scripts/bridge-worktree-deps.mjs` first. It makes `@playwright/test` resolvable. The bare `playwright` package is not linked at the root.
2. Give each frame an `id`: a 360 px phone and a 1280 px laptop. Write a small script that imports `chromium` from `@playwright/test`. For each frame and each `colorScheme` (light and dark), it should call `page.locator("#<id>").screenshot()`. Put the script in the worktree root, because it has to resolve `node_modules`, and delete it afterwards.
3. Chromium won't launch inside the Claude Code sandbox. Run that one command unsandboxed, and write the output to an absolute path such as `/private/tmp/claude/<name>-shots`. `$TMPDIR` differs between sandboxed and unsandboxed runs.
4. Look at each PNG before you cite it. Grid and flex children overflow at 360 px unless their tracks are `minmax(0, 1fr)`. Status glyphs drawn as SVG `<symbol>`s and placed with `<use>` render black if their colour comes from an outer selector such as `.g .done`, because selectors don't reach into the `<use>` copy. Set the fill or stroke inline on the symbol's shapes, for example `style="fill:var(--color-status-done)"`.
5. Run `arcadia asset add design/<slug> <absolute paths…> --project <slug>`. The paths must be absolute: the CLI runs from the repository, so relative paths fail with "is not a plain file". Cite the refs it prints (`asset:<project>/design/<slug>/<file>`) in the design's README.

## Before and after shots of the live operator app (fixtures, no host)

Use this when a change to `apps/web` must be proven before and after at several widths, in both themes, on noon and night skies.

1. Copy the app twice, outside the repo: `/private/tmp/claude/{before,after}/apps/web`. Use `rsync -a --exclude node_modules --exclude dist`. In each copy, symlink `node_modules` to the worktree's `apps/web/node_modules`, and symlink `/private/tmp/claude/<side>/src` to the worktree's `src`. The fixtures import `../../../../src/loop/…`, so the copy must sit at `apps/web` under a root that has `src`. For "before", overwrite the changed files with `git show HEAD:apps/web/<path> > <path>`.
2. Don't use the app's `vite.config.ts`. Its server plugin imports host code. Put a plugin-less config in each copy, `vite.shots.mjs`, containing `react()` and `server: { host: "127.0.0.1", strictPort: true, fs: { strict: false } }`. `fs.strict: false` lets fonts served through the symlink load. Start each copy unsandboxed with `node node_modules/vite/bin/vite.js --config vite.shots.mjs --port <p>` (the sandbox refuses `listen`). Open `/?source=fixtures#/p/<slug>`: the fixtures run in the browser, so no server is needed.
3. Import `chromium` from the pnpm store's absolute path (`node_modules/.pnpm/playwright@<v>/node_modules/playwright/index.mjs`, resolved with `pwd -P`); a script outside the repo can't resolve the bare name.
4. Theme and sky: in `addInitScript`, set `localStorage.scheme` to `light` or `dark`, and set `sessionStorage["sol-start"]` to `Date.now() - ago`. Create the context with `reducedMotion: "reduce"`. Reduced motion makes the phase `ago / 600000`, so `ago = 0` gives night and `ago = 300000` gives noon. The `#night` freeze in `sky/controller.ts` can't be used here, because the app's routes use the hash.
5. To prove that nothing floats over a field, use `document.elementFromPoint` at its corners and centre, not the picture. `fullPage` shots draw fixed buttons mid-page.
