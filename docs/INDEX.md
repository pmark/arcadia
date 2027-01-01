# Arcadia: project memory

This file indexes Arcadia's notes in `docs/`. Loop workers read it first (it goes into every worker's brief) and keep it current: one line per note, saying what it is and when to read it. Agent procedures have their own index, [`agent-guidance/index.json`](agent-guidance/index.json).

## Start here

- [operating-model.md](operating-model.md): how Arcadia works, in plain terms. Read first.
- [arcadia-semantics.md](arcadia-semantics.md): the vocabulary (Project, Plan, Action, Decision) and the personas (Rowan, Mira, Ellis, Nadia, Sage, Quinn, Vida, Clara).
- [architecture.md](architecture.md): how the code is laid out and how the parts fit.
- [COMMANDS.md](COMMANDS.md): the `arcadia` CLI, by task.
- [notes-to-self.md](notes-to-self.md): verified fixes for recurring failures. Search it before you debug.

## The simplified loop (new direction, 2026-12)

- [pilot/GETTING_STARTED.md](pilot/GETTING_STARTED.md): the pilot tester's guide to the one-line installer (`install.sh`), phone notifications and the app service. Read before changing the installer or `scripts/pilot/`.
- [pilot/walkthroughs/](pilot/walkthroughs/): timed walks of the beta install line, each naming the commit it tested. `scripts/pilot/walk-install.sh <commit>` makes a new one from a throwaway HOME. Read before promoting beta.
- [loop.md](loop.md): the simplified production loop. It covers projects, modules, proposals, plans, tasks, personas, cards and rails, the release record (releases that reached customers, `src/loop/releases.ts`), the Releases page with finished work still waiting (`src/loop/finishedWaiting.ts`), and a project's site, previewed and published from its Site view (`src/loop/sitePublish.ts`, `apps/web/server/publishing/projectSite.ts`). Read it before changing `src/loop/` or site publishing.
- [vision-board.md](vision-board.md): `arcadia agent-ask vision` (read-only recovery of the operator's vision and intentions F01–F14) and `arcadia loop vision` (operator-declared portfolio and Project visions; `trace`, `synthesis` and `record` link intentions, aspirations and evidence). Read before changing `src/ask/visionRecovery.ts`, `src/loop/visions.ts` or `src/loop/visionTrace.ts`.
- [design/worker-startup/README.md](design/worker-startup/README.md): how a worker's startup is measured (brief bytes, dispatch and queue times, first-request total/uncached/cached input, first useful action), the fixed rubric and the paired-comparison procedure; baseline in `reports/worker-startup-baseline-2027-01-01.md`; and the task-scoped (lean) brief behind `ARCADIA_LEAN_BRIEF=1`, its fallback reasons and the stored original request (`src/loop/briefScope.ts`, `arcadia loop request`). Read before changing the brief, `src/loop/briefScope.ts`, `src/loop/startupTelemetry.ts` or the `startup` field in a run's `meta.json`.
- [browser-checks.md](browser-checks.md): `pnpm run test:browser`, the one command for browser checks of Operator from any worker: sample data only, no port, Playwright's own Chromium with a throwaway profile, screenshots and console errors in `test-results/browser-check`. Read before adding or running a browser check.
- [design/OPERATOR-VISION.md](design/OPERATOR-VISION.md): what the Operator app should feel like, in the operator's terms, with seven signs of success. Read first, before planning, designing, building or reviewing anything the operator sees or answers.
- [design/UX-VISION.md](design/UX-VISION.md): Arcadia's UX vision. UX is the differentiator; the core loop by voice, best-in-class accessibility for blind and deaf operators, and phone-plus-big-screen as one session. Read before designing any operator surface or the API it uses.
- [design/](design/): design documents, including Relay UX and the operator web app's look. The root DESIGN.md and its tokens are proposed in PR #3398.
- [design/operator-css/README.md](design/operator-css/README.md): who owns which part of the operator app's CSS (`apps/web/src/styles/`), import order, cross-feature selectors, every media condition, plus the pinned baseline and benchmark briefs. Read before changing `app.css`, its ordered parts in `styles/app/` or `vision.css`. [apps/web/src/styles/README.md](../apps/web/src/styles/README.md) is the concise map of the parts and their checks. `node apps/web/scripts/css-inventory.mjs --footprint <class>` lists the rules a change must read. Before moving a rule between parts, `css-moves.mjs <rev>` must prove the move and `check-css-moves.mjs <rev>` must show no computed-style change; manifests live in `design/operator-css/moves/`.
- [design/zen/room-display.md](design/zen/room-display.md): the room display (`#/display`, REQ-09): the whole portfolio legible across a room, private mode, its controls, and the device glance-test protocol with per-device results. Read before changing `views/Ambient.tsx` or `views/ambient.ts`.
- [design/zen/rover-world.md](design/zen/rover-world.md): the rover world, the first screen Operator opens: what every thing in the 3D scene means and which record it comes from, what it never does, and what is still unproven. Read before changing `views/World.tsx`, `views/world.ts` or `apps/web/src/world/`.
- [design/zen/theme-boundary.md](design/zen/theme-boundary.md): where a future optional visual theme can attach (the Scene slot), its smallest inputs and teardown, what it may never own, and the REQ-13 rendering and bundle tests. Read before changing `sky/` or adding any visual layer.
- [design/themes/README.md](design/themes/README.md): each current Project's room (accent, mark, sky) and its contrast proof. Read before changing a Project's theme, `brand.ts` or the sky.

## Planning and governance

- [plugins.md](plugins.md): what a plugin can add, how to write one, turn it on and use it for a client's Arcadia. Read before changing or adding a plugin.
- [planning-process.md](planning-process.md): how Plans are written, critiqued and approved.
- [plans/](plans/): governed Plans, one file each, with Actions and acceptance criteria in YAML front matter. `arcadia loop import` brings one into the loop.
- [proposals/](proposals/): ideas not yet promoted to Plans.
- [proposals/front-doors.md](proposals/front-doors.md): many chat front doors (Discord, Slack, Telegram, GitHub Projects) into one Relay, with answerable decisions. Not planned yet; read before adding a chat adapter.
- [proposals/offline-capture.md](proposals/offline-capture.md): 80/20 offline mode so nothing the operator types or says is lost (keep unsent text, outbox, offline shell). Read before changing composers or sending.
- [lab/README.md](lab/README.md): what the Lab is for, why it has its own repository, and where it is going. Read before changing the Lab or deciding whether something belongs in it.
- [proposals/lab-in-any-project.md](proposals/lab-in-any-project.md): the plan for experiments in any project, a site made of pieces for any project, and the arcade as its first project. Not built or queued. Read before planning Lab, arcade or experiment work.
- [proposals/lab-idea-board.md](proposals/lab-idea-board.md): Lab idea board: loose ideas and pictures that aren't requests, debounced, which Iris batches into change requests at a chosen level of involvement. Read before changing Lab input.
- [proposals/product-need-capture.md](proposals/product-need-capture.md): how a need noticed while building a product becomes Arcadia work, with one Issue as its home. Read when a product wants something Arcadia lacks.
- [proposals/project-sharing-and-inbox.md](proposals/project-sharing-and-inbox.md): share and inbox folders for a Project in Google Drive, and why managing people comes last. Read before adding sharing, a Google sign-in or a new way for files to arrive.
- [proposals/operator-app-stalls.md](proposals/operator-app-stalls.md): what still freezes the Operator app, the measurements, and the plan to move the worker poll off its main thread. Not built or queued. Read before any work on the app's speed.
- [proposals/arcadia-plugins.md](proposals/arcadia-plugins.md): the reasoning behind plugins, and why private Projects belong in core. What was built is in plugins.md.
- [decisions/](decisions/): the operator's numbered Decisions. They are authoritative.
- [strategy/current.md](strategy/current.md): the current strategy, the engine freeze and the PRs admitted through it.
- [strategy/studies/](strategy/studies/): ongoing studies. [how-arcadia-makes-money.md](strategy/studies/how-arcadia-makes-money.md) holds the conclusions, experiments and decision date behind the North Star's revenue check.
- [settling-actions.md](settling-actions.md): closing a finished Action.
- [roadmap.md](roadmap.md) and [milestones.md](milestones.md): where Arcadia is headed.

## Production (frozen engine)

- [managed-production-readiness.md](managed-production-readiness.md): the checklist for unattended production.
- [autonomous-production-operator-guide.md](autonomous-production-operator-guide.md): running production as the operator.
- [autonomous-production-rehearsal-runbook.md](autonomous-production-rehearsal-runbook.md): rehearsals before live runs.
- [production-scheduling.md](production-scheduling.md): scheduling, and the GitHub board.
- [working-copy-safety.md](working-copy-safety.md): never lose or clobber work in a checkout.
- [self-blocking-guards.md](self-blocking-guards.md): how guards have blocked Arcadia itself, and the lesson from each.

## Agents and sessions

- [AGENT_ORIENTATION.md](AGENT_ORIENTATION.md): orientation for a new agent session.
- [agent-guidance/](agent-guidance/): the procedural library, indexed by `index.json`.
- [agent-execution-policy.md](agent-execution-policy.md) and [agent-continuation-protocol.md](agent-continuation-protocol.md): what agents may do, and how work continues across sessions.
- [model-selection.md](model-selection.md): which model and effort to use for which work.
- [using-arcadia-skills.md](using-arcadia-skills.md): the installed skills.

## Contracts and integrations

- [ADAPTER_CONTRACT.md](ADAPTER_CONTRACT.md), [service-contract.md](service-contract.md), [rebuster-arcadia-contract.md](rebuster-arcadia-contract.md): the interfaces other systems rely on.
- [intelligence/](intelligence/): the local Intelligence gateway.
- [avrea.md](avrea.md): running a private repository's GitHub Actions on Avrea's machines: setup, which jobs to move, cost and troubleshooting. Read before adding or changing a workflow in a private repository, or when GitHub refuses jobs over billing.
- [mission-control/](mission-control/): the Arcadia Mission Control site.

## Records

- [reports/](reports/), [reviews/](reviews/), [evidence/](evidence/): dated run reports, review records and proof artifacts. Read only when one is cited.
- [articles/](articles/): published and draft articles.
