# Screenshots of a design sketch, into the workspace asset store

Use this when a design needs to be proven on a phone and a laptop. Sketches live in `docs/design/prototypes/<name>.html` and use `apps/web/src/styles/tokens.css`. Screenshots never go in git; they go in the workspace asset store.

1. In a worktree, run `node scripts/bridge-worktree-deps.mjs` first. It makes `@playwright/test` resolvable. The bare `playwright` package is not linked at the root.
2. Give each frame an `id`: a 360 px phone and a 1280 px laptop. Write a small script that imports `chromium` from `@playwright/test`. For each frame and each `colorScheme` (light and dark), it should call `page.locator("#<id>").screenshot()`. Put the script in the worktree root, because it has to resolve `node_modules`, and delete it afterwards.
3. Chromium won't launch inside the Claude Code sandbox. Run that one command unsandboxed, and write the output to an absolute path such as `/private/tmp/claude/<name>-shots`. `$TMPDIR` differs between sandboxed and unsandboxed runs.
4. Look at each PNG before you cite it. Grid and flex children overflow at 360 px unless their tracks are `minmax(0, 1fr)`. Status glyphs drawn as SVG `<symbol>`s and placed with `<use>` render black if their colour comes from an outer selector such as `.g .done`, because selectors don't reach into the `<use>` copy. Set the fill or stroke inline on the symbol's shapes, for example `style="fill:var(--color-status-done)"`.
5. Run `arcadia asset add design/<slug> <absolute paths…> --project <slug>`. The paths must be absolute: the CLI runs from the repository, so relative paths fail with "is not a plain file". Cite the refs it prints (`asset:<project>/design/<slug>/<file>`) in the design's README.
