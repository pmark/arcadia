# Where it runs: a project's links beside its Library (80/20 spec)

**Status:** Beta slice built 2026-12-14 (the operator chose "Build it for the beta"), in the same PR as this spec. Built: R1, R2, R4 to R12 (R9 without Lab PR previews), R15 to R17. R3 folds a list longer than four on every screen size, not only phones. Not built: everything marked Later. Mira (Investigator) wrote this spec at the operator's request: "what the 80/20 essential solution's requirements specification would include for providing the Arcadia Operator user with a well-organized place in the app for accessing artifacts, but also links to all of a project's related deployments and dev servers." The operator offered Claude's Artifacts page as a reference. This spec grants no authority and changes no gate. It builds on [Outputs and the Library](README.md) and follows [DESIGN.md](../../../DESIGN.md).

**Beta context:** the exclusive focus is the Operator app beta on Friday 2026-12-18. Each requirement below is marked **Beta** or **Later**. The Beta slice is one small PR. If beta must-haves are at risk, the whole spec waits until after Friday and nothing is lost.

## 1. The answer in one paragraph

Don't build a second place. A project already has one Library (Views › Library) listing every output its replies delivered. Add one section at the top of that same view, **Where it runs**: a short list of links to the project's live site or app, its previews, its dev servers and its tools. The links come from two sources. Arcadia fills in what it already knows (the GitHub repo, the Lab's share address and PR previews). The operator, or Rowan on the operator's word, adds the rest ("the site is numbertrek.com"). The same list is a row in the room's Settings, and workers read it in their brief. That is the 20% that answers the everyday question "where do I go to see this project?"

## 2. What exists today (checked on main at 57b43fb)

| Piece | What it does | Gap for this ask |
|---|---|---|
| Outputs part on replies (PR #3539) | Each reply lists what it delivered: pictures, recordings, PRs, designs, reports, other web links | Outputs are things made once. A deployment is a place that stays and changes |
| Library view (PR #3541), `#/p/:slug/library` | Every output of the project, newest first, by day, with a preview sheet. Reads `<workspace>/assets/<project>/library.jsonl` only | No kind filters, no search, Markdown reports and designs don't preview yet, no links to places |
| Lab (PRs #3520, #3528) | Local experiment pages, a share address from `lab.json` `url`, and "Waiting to merge" PR previews | Lives on its own screen, only for the Lab project |
| Room Settings (PR #3564, #3567) | Name, repository and folder, review skill, push, caps, look | No row for a project's addresses |
| Portfolio settings `appUrl` | Where pings link to | It is the Operator app's own address, not a project's |

Nothing in the app or the loop records a project's production URL, store listing, preview builds or dev server. Today those live in the operator's head and bookmarks, and in files such as PPN's `wrangler.jsonc`.

## 3. What Claude's Artifacts page teaches, and what to skip

The reference page works because it is one place, every item is a card that looks like itself, it is newest first and it opens in one tap. The Library already has all four. Two things on that page don't carry over to an operator's project:

- **"Make something new" tiles.** Making things happens by asking in the room, so a second way to start work would split attention. **Skip.**
- **All / Yours / Shared tabs.** An Arcadia project has one owner. A portfolio-wide "All" is already deferred in the Library design with its revival trigger. **Skip for now.**

What the reference lacks, and an operator needs, is places that keep running: a live site, a TestFlight build, a dev server. That is the new part of this spec.

## 4. Requirements

### 4.1 One place (Beta)

- R1. **Where it runs** is a section at the top of the room's Library view, above the day groups. It has a heading, then one row per link, then "Add a link". There is no new tab and no new route. (Beta)
- R2. With no links it shows one line: "No addresses yet. Tell Rowan where this project runs, or add a link." plus the Add button. (Beta)
- R3. On a laptop the section sits in the same column as the Library. On a phone it folds to its first three rows and "Show all n". (Beta)

### 4.2 A link is one object (Beta)

- R4. A link has: a **kind**, a **name** the operator chose ("Number Trek site"), a **URL**, and **where it opens**: anywhere, or "on the Mac only" for a loopback address (`localhost`, `127.0.0.1` or `[::1]`). (Beta)
- R5. Four kinds, each with one glyph, in this order: **Live** (production site, Worker, App Store or Play listing), **Preview** (PR preview, staging, TestFlight), **Dev** (a local dev server), **Tool** (repo, dashboards such as Cloudflare, App Store Connect, analytics). Rows group by kind in that order. No new design tokens. (Beta)
- R6. A row shows glyph, name and the host only (`numbertrek.com`, `localhost:5173`). Tapping it opens the URL in a new tab. A long press or a ⋯ button offers Copy link, Edit and Remove. (Beta)
- R7. A "Mac only" row on a phone says so in its line ("Opens on the Mac") instead of opening a page that can't load. (Beta)
- R8. The screen reader name of a row reads in full, for example: "Number Trek site, live, numbertrek.com, opens in a new tab." (Beta)

### 4.3 Where links come from (Beta: R9 to R12)

- R9. **Arcadia's own links, never stored:** the project's GitHub repo (from the room's repository row), and for the Lab project its share address (`lab.json` `url`) and its PR previews. A PR preview is listed only once the operator has pressed Preview on the Lab screen and that preview has pages: the hub lists what the Lab's preview step returned, and never makes a checkout itself. An open PR with no preview yet shows one row, "PR n · Preview on the Lab screen ›", and a preview that returned no pages shows "PR n · no experiment pages". These show with a small "found" mark and can't be removed, only hidden. (Beta: repo; Lab rows Later if time is short)
- R10. **Operator links:** the Add form asks for name, URL and kind (kind guessed from the URL: `localhost` → Dev, `testflight.apple.com` or a `pr-`/`preview` host → Preview, `github.com` or a known dashboard host → Tool, else Live). (Beta)
- R11. **By voice or chat:** a Rowan verb `add_link` (and `remove_link`) so "the PPN site is privatepracticenow.com" adds it. Like `rename_project`, it acts only on the operator's own words. (Beta)
- R12. **Storage:** operator links live in the loop Project's settings (`settings.links`, at most 30), written through the existing `updateSettings` path. Not in the repo: nothing is written to the Mac's main checkout, and nothing private reaches a public repo. (Beta)
- R13. Links from a project's files: read `wrangler.jsonc` routes and names, a Capacitor `appId`, a `package.json` dev script port, a `CNAME`, and offer each as "Found in the repo, add it?" (**Built 2026-12-16 as Detect services**, below, for the PPN pilot.)

### 4.3a Detect services (built 2026-12-16)

- **The press.** Where it runs has a **Detect services** button (only where the host launches workers). It starts the project's one Detect services task (`src/loop/detectServices.ts`, source id `places:detect`) in the paused "From the conversation" plan, as the operator's own launch: OFF switch, pause, caps and spend guard still decide, and a second press while it runs or waits on its card is refused. The same task runs again on each later press, so presses never pile up tasks. While it runs, the section says so; when it ends, it shows the run's summary.
- **The worker.** Quinn, told to change no file, deploy nothing and start nothing. It reads the repo's evidence (deploy configs, package scripts and dev ports, deployment docs), lists each browser-accessible service's stable Development, Staging and Production address, and reads how each development service starts. It gets no extra permission and requests no address: a Claude Code allow rule is a prefix match, so any `curl` allowance would also let a prompt-injected worker send a repo file anywhere. It reports a `services` list on its outcome line.
- **The check** (`checkDetected`, in the loop when the worker finishes done). The loop requests each distinct reported origin once itself (a GET of scheme, host and port with path `/`, no body or credentials, redirects not followed, 10 seconds each) and sets `verified` from what it saw, replacing whatever the worker claimed: 200 to 399, 401 or 403 is verified. It requests a loopback host as given, any other host only when the project's tracked files name it (`git grep -F -w`, so never one only an untracked `.env` holds), and a link-local or metadata host never. So a worker can't carry data out in a path, a query or a made-up host name. An address it doesn't request stays "not verified", and the reason or the status it saw leads the entry's evidence. The brief block `Detect services: how to report` gives the exact shape. The task is the same for every project.
- **The merge** (`mergeDetected`, applied when the worker finishes done). Production becomes a Live link, Staging a Preview link and Development a Dev link named "Service · Environment", carrying `service`, `env`, a `detected` mark (when, verified or not, evidence) and, for development, a `launch` setting (a package script command with no shell operators, a relative folder and a port). Saving a launch setting never runs it.
  - A link the operator wrote or edited has no `detected` mark and is never changed. A different address for the same service and environment is reported as a conflict, and theirs is kept. Editing a detected link makes it theirs.
  - A link an earlier detection wrote is updated in place. One address is listed once, however often it is reported.
  - Branch and pull request previews (environment `preview`) are counted and never listed, so they never displace a stable link.
  - An entry that fails its checks is named and skipped, and the rest still apply. A worker that fails, asks, or reports no list changes no link.
- **What the room shows.** A summary line ("Detected: 5 configured, 3 not verified, 4 missing, 2 branch previews left out.") with the missing, unverified and conflicting entries listed under it, and "Not verified" on each such row and in its screen reader name. The done card says the same. The summary lives in `settings.placesDetection`, which only the loop writes.
- **Not built here.** Starting a stopped development service from the phone is §4.6a. Removing a detected link doesn't stop the next detection from adding it again (revive: the operator removes the same detected link twice).
- R14. A deploy task's worker outcome that names its deployed URL updates the matching Live row's "deployed 2h ago" line, and the deploy reply's Outputs links to it. (Later. Revive after the first deploy through the app lands.)

### 4.4 Settings and workers (Beta)

- R15. Room Settings gains row 8, `links`: "**Where it runs** · 3 links", which opens to the same list and form. One source, two doors, as DESIGN.md §6.1 asks. (Beta)
- R16. The worker brief gains a short "Where it runs" block listing the links, so a worker checking a deploy or a page knows the address without asking. (Beta)

### 4.5 The artifacts half (one Beta fix, the rest Later)

- R17. Reports and designs (`.md` assets) preview in the Library's sheet as rendered Markdown. They are the most common output and today they don't open, which is the largest artifacts gap. This is already listed as unbuilt in the Library design. (Beta)
- R18. The Library design's kind filters (All, Pictures, PRs, Designs, Reports, Files), which are designed but not built yet. (Later. This spec defers them to after the beta. That is a new call made here, not a trigger from the Library design. Revive right after the beta, or sooner if a tester can't find an output.)
- R19. Pin an output or a link to the top of the room. (Later. Revive when the operator asks for the same item twice in a week.)
- R20. A portfolio-wide Library and "Where it runs" on Focus. (Later. Same trigger as the Library design §8.)

### 4.6 Dev servers (Later, on purpose)

- R21. Start, stop and show the status of a dev server from the app (a supervised process per project, with a port the app proxies over the tailnet like Lab pages). Start is built for the PPN pilot (§4.6a). Stop and a status dot are still Later. Revive them when the operator asks to stop one from his phone.

### 4.6a Start from a tap (built 2026-12-16, PPN pilot)

- **Only what the operator configured on the Mac.** A development service can start from the app only when the host's own file names a launcher for it: `~/.config/arcadia/dev-services.json` (or `ARCADIA_DEV_SERVICES_FILE`), owner-only (a file other users can write is refused). It sits outside every repo and workspace, so no worker, Detect services report or project setting can add one. A detected `launch` setting stays a hint: that row says "Starting from here isn't set up". `ARCADIA_DEV_SERVICES=0` turns the feature off. The file is read on every tap, so an edit applies at once. Shape (one entry per service, under the project's slug):

  ```json
  { "projects": { "ppn": { "design-system": {
      "start": ["scripts/services.sh", "run-service", "design-system"],
      "cwd": ".", "port": 4324, "readyPath": "/",
      "url": "https://<mac>.<tailnet>.ts.net:4324/",
      "owner": "apps/design-system-preview",
      "dependsOn": [], "readyTimeoutSeconds": 60 } } } }
  ```

  `start` is an argument list run without a shell in `<repo>/<cwd>`, detached, with its output in `<loop state>/web/dev-services/<project>.<service>.log`. It gets `PATH`, `HOME` and a few basics plus its own `env`, never the app's keys. `url` is the stable address it opens at, cold or warm: the Mac's Tailscale Serve route for the port. Arcadia doesn't create that route. `dependsOn` names other services in the same project entry; each starts (or is reused) and must be ready first.
- **The tap.** A Dev row with a launcher is a button (`src/components/Places.tsx` `DevStartRow`). It shows "Starting design-system…" and opens a blank tab within the tap, because a phone blocks a tab opened later. The host answers within 1.5 seconds: ready, or starting (`POST /projects/:slug/services/:service/open`). The app then follows `GET /projects/:slug/services/:service`, which never starts anything, and sends the tab to `url` once the service is ready. Where the phone blocked the tab, an "Open" link takes its place. Staging and Production rows stay plain links and open directly.
- **Authority.** A start is a same-origin JSON POST through the operator API's guard: an allowed Host, the app's own Origin and `application/json`. A link prefetch, a GET of the open path, a form post, another site or a foreign host name starts nothing (`server/devServicesRoute.test.ts`).
- **Ready, reuse and sharing** (`server/devServices.ts`). Ready means `http://127.0.0.1:<port><readyPath>` answers 2xx or 3xx within `readyTimeoutSeconds` (default 60, at most 600). An already ready service opens as it is, with nothing relaunched, even after the app restarts. Taps while a start is under way share it. With `owner`, the loopback listener's working folder must be `<repo>/<owner>` (`lsof`; Tailscale's own listener on the Tailnet address is ignored). Another checkout holding the port is reported as occupied and never opened. This is the pilot inventory's readiness rule.
- **Failure.** A missing launcher says so, with no retry. An unreachable host ("Can't reach the Mac that runs Arcadia"), a launcher that exits before it is ready, a timeout (the start is stopped first) and an occupied port each show their reason with **Try again**. The next tap starts afresh.
- **PPN pilot boundary** (from the pilot inventory, 2026-12-16). Tap-startable: `design-system` (the cold-start test service), `calibration-lab` and `nagel-full-review`, then `marketing` and `client-demos` once the strays on :4325 and :4322 are released. Never `intake` (it reads production data) or `keystatic` (it writes the checkout). Writing the host file, stopping the strays and changing Tailscale Serve are host changes that each need the operator's approval. Merging this code makes none of them.
- R22. Health dots (up, down, slow) from a periodic check of Live links. (Later. Revive after the first time a site is down and nobody noticed.)

## 5. Acceptance for the Beta slice

1. In Number Trek's room, Views › Library shows **Where it runs** with the GitHub repo already there.
2. Saying "the Number Trek site is numbertrek.com" to Rowan adds a Live row; tapping it opens the site.
3. Adding `http://localhost:5173` (and, separately, `http://[::1]:5173`) shows a Dev row that says "Opens on the Mac" on the phone.
4. The same links show and edit in the room's Settings › Where it runs.
5. A worker's brief in that room lists the links.
6. A `.md` report in the Library opens as rendered Markdown in the sheet.
7. VoiceOver reads each row's name, kind, host and what tapping does.

**Size:** S to M, one PR (settings field, two verbs, one section, one Settings row, brief block, Markdown preview). It ships behind the app's usual off-by-default switch until the operator has used it.

## 6. Riskiest assumption, and its cheap test

The assumption: the operator will open a project's live site and dashboards from Arcadia instead of from his browser's bookmarks. The cheap test, before building R13 onward: after the Beta slice, fill in links for PPN and Number Trek and watch whether he uses the section during beta week. If he doesn't, stop at the Beta slice.

## 7. The strongest alternative considered

**A file in each repo (`docs/links.md`) as the record.** It travels with the project and any agent can read it, which fits "each project's docs/ folder is its memory". It lost for beta because writing it means a commit and a PR for every link, the arcadia repo is public, and the operator expects to change settings in the app, not in files. Revive it if links need to travel to a second machine or to Martin's install.
