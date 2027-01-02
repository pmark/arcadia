# Browser checks of Operator

One command runs the repository's browser checks of Operator from any worker
on the Mac. It needs no card, no port and no wider permission:

```sh
pnpm run test:browser
```

It builds Operator, opens it in a real Chromium on sample data and writes:

- `test-results/browser-check/report.json`: one entry per place and size and
  one per check, each with `ok`, its console errors, page errors and refused
  addresses;
- `test-results/browser-check/screens/`: a screenshot of each place at
  `phone` (390×844, touch) and `laptop` (1440×900), and each check's own
  screenshots in a folder named after it;
- `test-results/browser-check/logs/`: each check's full output.

It prints one `ok` or `FAIL` line per item. Exit 0 means everything passed,
1 means something failed, and 2 means it refused its arguments before opening
anything. `test-results/` is kept out of Git.

## What it runs

| Name | What it proves |
| --- | --- |
| `scheduled` | The built Operator reads and changes schedules at both sizes through the host routes on disposable Loop records. No live workspace or port. |
| `conversation-ideas` | A saved idea stays in its own thread with no task or plan. Start works by touch and keyboard at 390 and 1440 pixels, and the opened thread shows the work link after navigation. Uses disposable Loop records and stand-ins for the coordinator and worker models. |
| `tour` | Each Operator place (`world`, `#/`, `#/focus`, `#/projects`, `#/p/arcadia`, `#/display`, `#/vision`, `#/releases`, `#/activity`, `#/settings`) renders at both sizes with no console error, page error or refused address. |
| `walk-away` | `apps/web/scripts/check-walk-away.mjs`: the M2–M5 rehearsals on an iPhone-sized screen. |
| `focus-period` | `apps/web/scripts/check-focus-period.mjs`: the focus period on an iPhone-sized screen. |
| `focus-priority` | Shows both deciding values from the host's work order, changes the same energy choice in **Why first?** and Day Fit, and keeps the operator's first step at phone and laptop sizes. Runs on throwaway host records with no port. Ask for it by name. |
| `protected-focus` | `apps/web/scripts/check-protected-focus.mjs`: **Protect this focus** is one solid view with nothing of the app in or around it. It is checked for four Project rooms, light and dark, at phone and laptop sizes, and it holds through a reload until **End focus**. |
| `card-patterns` | `apps/web/scripts/check-card-patterns.mjs`: card loading, reduced motion and tile masks, light and dark, phone to desktop. |
| `phone-controls` | `apps/web/scripts/check-phone-controls.mjs`, asked for by name (about 90 s): nothing hidden under the floating controls, no floating button (Catch me up and its "Just <project>" included) over a form's buttons at the end of a page (`forms`: a Project's Site and Settings, Settings, New project, at 390, 360 and 1280 pixels), tap targets, contrast on the sky. |
| `check-world-facts` | `apps/web/scripts/check-world-facts.ts`, run by hand (`node --import tsx apps/web/scripts/check-world-facts.ts` after building arcadia-web): the rover world's question, rover report and list say what waits on a request and its minutes, at 390 and 1440 pixels, against the real host code on scratch records with no port. `ARCADIA_PROOF_DIR` keeps the pictures. |
| `check-stopped-at-you` | `apps/web/scripts/check-stopped-at-you.ts`, run by hand like `check-world-facts` (`node --import tsx apps/web/scripts/check-stopped-at-you.ts` after building arcadia-web): a plan stopped at the operator's own step counts with the open cards, so the Focus badge, Portfolio's Needs you row, Zen and the brief say one number and name what waits on it, at 390 and 1440 pixels, against the real host code on scratch records with no port. `?world=0` opens Zen instead of the rover world. `ARCADIA_PROOF_DIR` keeps the pictures. |
| `check-customer-pages` | `node --import tsx apps/web/scripts/check-customer-pages.ts` after building arcadia-web. Opens a release result and the Customer pages disclosure at 390 and 1440 pixels. It uses real host routes on isolated records and opens no port. |
| `check-product-usage` | `node --import tsx apps/web/scripts/check-product-usage.ts` after building arcadia-web. Opens a Project's **Customers** section in its Velocity view (its counting check, its own events and the full daily report), a product's one prepared connection step, and the **Releases → Counting** list, at 390 and 1440 pixels. It uses real host routes on isolated records with made-up reports and opens no port. `ARCADIA_PROOF_DIR` keeps the pictures. |
| `check-site-counting` | `pnpm run test:browser site-counting`, or `node --import tsx apps/web/scripts/check-site-counting.ts` after building arcadia-web. Sets a Project's site up as counted in its **Site** view (the choice, address filter, Cloudflare's public token and tag, a folder left out), sees it say visits are counted and its entry written to a made-up daily report config that keeps its account, email, key name and hand-made entry, previews it with Cloudflare's tag added, and sees an uncounted site carrying the tag refused, at 390 and 1440 pixels. Real host module and LoopApi on isolated records, no port; Wrangler is a stand-in that refuses, and Publish is never pressed. |
| `check-site-latest` | `pnpm run test:browser site-latest`, or `node --import tsx apps/web/scripts/check-site-latest.ts` after building arcadia-web. A merge builds its own preview; Zen's home and the **Site** view say how far behind the live version is, **Look at it** opens the newest build and **Publish** makes it live, at 390 and 1440 pixels. Real host module on isolated records, no port; Wrangler and the live address are stand-ins. |
| `check-agent-picker` | `node apps/web/scripts/check-agent-picker.mjs` after building arcadia-web, run by hand (WebKit needs to run outside a worker sandbox). In WebKit by touch at 320 and 390 pixels: a plain request keeps its words with no suggestion chips, the room composer's @ picker shows all nine insignias, names and specialties, "programming" finds Ellis and "review code" finds Sage, and a tapped row adds `@Ellis` to the draft and returns focus without sending. `SHOTS=<dir>` keeps the pictures. |
| `check-one-conversation` | `node apps/web/scripts/check-one-conversation.mjs` after building arcadia-web, run by hand. At 390 (touch) and 1440 pixels it opens the coordinator's panel from Projects and prints the median time to open; then the panel must show messages from more than one Project in time order, each labelled "Project · Thread", and Move must take the operator's message to another Project in one tap with one copy, and Undo bring it back. `MEASURE_ONLY=1 DIST=<older dist>` times an older build. Sample data, no port. `SHOTS=<dir>` keeps the pictures. |
| `lab-site` | `apps/web/scripts/check-lab-site.mjs`, asked for by name: two made-up Lab sites, private preview, play counts, embeds and takedown at 320, 390 and 1440 pixels in both looks. |

With no names it runs the tour and the default checks.
Name what you want instead, and add places by themselves to tour only those:

```sh
pnpm run test:browser walk-away focus-period
pnpm run test:browser world '#/p/arcadia'
```

`--dist <folder>` checks a build you already have, and `--out <folder>`
writes somewhere else. Flags are fine to use, but a worker's permission table
asks the operator about a test command with flags. The forms above, with
names and places only, need no card.

## What it may open

Only Operator's sample data or throwaway records, served on this Mac:

- The runner serves the built app from disk to the browser itself, through
  Playwright's request routing, on made-up `.test` addresses
  (`http://operator.test`, and the older checks' `http://app.test` and
  `http://card-patterns.test`). It opens no port. Every tour place asks for
  `?source=fixtures`, and the runner answers no `/api/` request, so nothing
  real is read or written.
- For a host-only feature, follow `apps/web/scripts/check-scheduled.ts`.
  Reopen fresh Loop records for each viewport with the same source options
  the view needs in `server/serve.ts` (including `threadsFile` for Project
  links). Route requests through `matchRoute` and `ROUTES` on the sample
  origin. Verify writes after reload and use `elementFromPoint` to check
  the floating controls leave an open form usable. This proves the built
  client and host handlers. An installed device is a separate check.
- Every other address is refused: the web, the operator's live Operator on
  `127.0.0.1`, any other port, files and browser pages. A place given on the
  command line is refused before anything is built (exit 2). A request a page
  makes is refused in the browser and listed in the report. Anything that slips
  past the router goes to a proxy that isn't there. See
  `apps/web/scripts/check-browser.mjs` and `tests/browser-check.test.ts`.
- The browser is Playwright's own headless Chromium, never the operator's
  Chrome. Each context gets a fresh Chromium with the throwaway profile
  Playwright makes and deletes, so no sign-in, cookie, history or file of the
  operator's is ever in it. Service workers are blocked.

## Why it runs inside a worker's sandbox

On December 27 two whole-day walkthroughs went unproven because the browser
couldn't start or was refused. Inside the Claude Code and Codex sandboxes a
normal Chromium launch dies at once (`MachPortRendezvousServer … Permission
denied`), because its helper processes check in through a Mach port the
sandbox refuses. Binding a local port is refused too.

The check browser runs Chromium as one process (`--single-process`), which
needs no Mach port, and serves the app without a port. A single-process
Chromium can't open a second context's page, so the launcher starts one
Chromium per context (about 0.2 s each). WebGL works, so the 3D rover world
renders too.

Any new browser check should use `launchCheckBrowser()` from
`apps/web/scripts/check-browser.mjs` and add itself to `CHECKS` in
`apps/web/scripts/browser-check.mjs`. If a check can only run with wider
permissions (a real port, another browser, the network, a sandbox
exception), don't widen them. Stop and ask the operator one plain question.

## Still outside it

- `check-decision-previews.mjs` opens a dev server on port 3030, and
  `check-draft-kept.ts` and `check-prepared-steps.ts` start the Arcadia
  server on a port. A worker's sandbox refuses both ports.
- `check-composer-steady.mjs` also runs WebKit, which can't start in the
  sandbox. `check-css-moves.mjs` compares two revisions and is a tool for
  CSS moves, not a check.
- `phone-controls` fails at "Focus, after an answer (Undo)" (checked
  2026-12-27): its `#/` Focus page renders but shows no question to answer,
  so the check waits for one. Its earlier steps pass in the check browser.
  The fault is in the check or its sample data, not the browser.
