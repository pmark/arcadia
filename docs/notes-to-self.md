# Notes To Self

Indexed answers to things agents here keep re-deriving. **Grep before you dig:**

```sh
grep -n -i -B2 -A25 "keys:.*<word>" docs/notes-to-self.md
```

Every entry has a `keys:` line of the words you would search for, so one grep
lands on the answer instead of a codebase sweep. `docs/AGENT_ORIENTATION.md`
explains *how the system is built*; this file answers *how do I do X right now*.

## How the cache works

This file is a **hot cache**, not an archive. It holds only friction that is
still live. Durable `arcadia learn` records are the backing store. Before every
removal or shortening — including expiry and write-back — retain the exact entry
text with its receipt, then confirm it can be shown by stable lesson id. Git
history is additional provenance, never a substitute for that receipt.

| Cache idea | Here |
| --- | --- |
| Key | The `keys:` line. Grep it. |
| Capacity | **At most 25 entries.** `tests/notes-to-self.test.ts` enforces this. |
| Validation | Every backticked repo path in an entry must still exist, and the same test fails when one moves. |
| Expiry | `Expires when #NNN closes` marks a workaround. Retain it through `arcadia learn` with an exact-content receipt before the closing PR removes the cache entry. |
| Write-back | The best eviction fixes the friction at its source: a clearer error, a `--help` line, a command that prints the answer. Retain the exact former entry and receipt before shortening the cache. |
| Eviction | At capacity, retain every current entry first, then use explicit `learn cache-maintain --evict <lesson-id> --apply`; it moves the actual source into durable custody, verifies retention, and only exclusively installs a replacement when no concurrent writer recreated the path. |

**Rules:**
1. **Look first.** Before searching for a path, command, flag, id, or database, grep this file.
2. **Pay it forward.** If something took more than two failed tool calls to learn, add an entry in the same change. Keep it to five lines or fewer: the exact command, what it prints, and one gotcha.
3. **Fix on contact.** If an entry is wrong, correct it in the change that found out.
4. **Prefer write-back to write-in.** If fixing the friction takes less effort than writing its entry, fix it instead.

**When this outgrows a file.** Capture the exact entry first with
`arcadia learn "<entry>" --scope project:<slug>` (or explicit `--scope arcadia`).
`arcadia learn import-notes --file docs/notes-to-self.md` retains current cache
entries as stale imported evidence; `import-history` retains only available Git
history and reports a shallow gap. `cache-maintain` imports every entry before
an explicit receipt-verified eviction. The broader
`build-agent-agnostic-learning-loop` Action still owns automatic reflection;
these commands make no model call. Use them when any of these first happens:
- the cap is hit and no entry is evictable, because all of the friction is still live;
- a second repository needs its own notes and agents must search across them;
- the same friction is rediscovered while its entry exists, which shows grep-on-demand
  isn't reaching agents and answers have to be put in the dispatch brief instead; or
- that Action lands anyway.

---

## Why does a public Docker image pull hang?

keys: Docker, pull, credential-desktop, Chromium, Lighthouse, 847

From the host: `docker --config "$(mktemp -d)" --host "unix://$HOME/.docker/run/docker.sock" pull mcr.microsoft.com/playwright:v1.61.1-noble` prints layer progress and an immutable digest.
Gotcha: the default config can stall in `docker-credential-desktop get` even for public MCR images; the fresh empty config avoids it without reading credentials.
Runtime must use the reviewed local SHA256 image ID with `--pull never`. See `docs/reports/issue-847-container-route-2026-10-02.md`; expires when #847 closes.

## How do I preserve a revised manual candidate without widening authority?

keys: 878, manual preservation, snapshot identity, fixed launcher, replay, LOCAL ONLY

Run only `/Users/pmark/.local/bin/arcadia-preserve-broker-codex` with no arguments from the registered candidate; a revised validated tree must get a distinct `preserve:<reservation>:<tree>` identity and an unchanged retry reuses its receipt.
Gotcha: if an older installed runtime returns the reservation-only identity or refuses the revised candidate, retain that exact receipt/refusal; do not raw-commit, install, restart, or alter production/PPN to work around it.
The hermetic fixed-launcher proof is retained with the host receipts; an explicit operator recovery exception may preserve exact pending docs and reconcile canonical Log appends, retaining both histories. See `docs/reports/issue-878-manual-preservation-continuation.md`; this older-runtime workaround expires after the reviewed repair is installed.

## Preserve launcher failed with a git timeout, or left the candidate staged

keys: 889, 896, preserve, broker, launcher, timeout, ETIMEDOUT, PRESERVATION_GIT_TIMEOUT, PRESERVATION_INDEX_LOCKED, read-tree, index.lock, index_locked, index_lock_malformed, holderPids, staged, retry, managed tick

A fixed runtime refuses with `PRESERVATION_GIT_TIMEOUT` (`retryable: true`, `reason: timeout`; details name the command, `gitSubcommand`, `args`, `cwd`, `timeoutMs`, `stage`, `remedy`): follow the stage-aware remedy and rerun the same launcher unchanged; it reuses the request id and recovers an existing commit by trailer. A timed-out `gh pr create`/`edit`: check `gh pr view <branch>` first. Timeouts skip the refusal budget; 10 identical ones stop automatic retries. The CLI and the managed tick share that budget per Session id (#896). A blocked lock is `PRESERVATION_INDEX_LOCKED`, never a timeout, on its own 10-attempt limit: `index_locked` (retryable) or `index_lock_malformed` (`retryable: false`: a directory or symlink; remove it by hand, then rerun). An old lock is kept while any process holds it open (`holderPids`), a probe cannot tell, or any Git process runs in the candidate (a `git fsmonitor--daemon` too: `git -C <candidate> fsmonitor--daemon stop`).
`liveness: changed` = the lock's inode/mtime moved between the probes and removal (another preservation): rerun. `holderProbeWarning` is lsof's stderr behind an `unknown`. Held-open never protects an editor-waiting `git commit` (its lock fd is closed); only the Git-cwd probe does (#913).
Gotcha: an older installed runtime instead says `UNEXPECTED_ERROR`/`spawnSync git ETIMEDOUT`, "base branch could not be resolved" or "not a forward advance", and a refusal after `preserve.snapshot` left ` M` as `M ` in the real index. Retain that receipt and the staged index; never raw-commit or reset. Per-call bound: `ARCADIA_PRESERVATION_GIT_TIMEOUT_MS`, a positive integer (default 90000, capped at 120000 under the 150000 stage watchdog).
The fix is live only after the separate reviewed **Reinstall the protected go broker** `/runs` action (managed tick: after the host-services recovery restarts the worker). Regressions: `tests/preservation-git-timeout.test.ts` (and its `-stages`, `-commit-stages`, `-base` siblings), `tests/preservation-index-lock.test.ts`, `tests/candidate-preservation.test.ts`.

Issue #1414: an observed `hash-object -w --stdin` timeout left Git blocked reading stdin while Node waited. Root cause remains unproved; ordinary input probes passed. The candidate's private regular-file stdin mitigation has a failing-first withheld-EOF regression plus binary/empty-byte, cleanup and timeout checks; it is not installed-runtime proof. See `docs/reports/preservation-input-repair-2026-10-14.md`. Respect the current finite recovery budget before any retry; source changes do not authorize invoking or reinstalling the live broker.

## Go refused or resumed a never-launched candidate holding only Agent Ask drafts

keys: 884, draft-only, never launched, orphan candidate, already holds uncommitted changes, candidateKind, disposition, candidate_draft_recoveries, liveness, lsof, handed out

Go and the managed tick (same rule) hand the worktree and branch out ONCE when its only dirt is `??` `.arcadia/asks/agent-ask-*.yaml` drafts, no Session row or `.arcadia-go-request`/`.arcadia-preserve-request` shows a session ran, HEAD equals the current local base tip, the claim is its own and the host probe (`/proc`, else `lsof`; `src/sessions/worktreeLiveness.ts`) finds no process with its cwd inside. `data.draftRecovery` is the receipt in `candidate_draft_recoveries`: hashes and origin only; the drafts stay on disk. `resumed_at`/`resumed_route` mark the handout, voided if the launch fails before a Session row exists.
Anything else draft-only refuses with `details.disposition` (receipt id, `handedOut`, drafts, next step); a probe that cannot tell refuses too. Base check is against local base: once main moves the candidate must be re-prepared. Residual risk: the probe cannot see a session whose cwd is outside the worktree or another user's process; the one-shot marker bounds it. Other dirt keeps "already holds uncommitted changes" + `details.candidateKind`. Do not widen `uncommittedChanges`. Code: `src/sessions/draftOnlyCandidate.ts`.

## Where is the live workspace and its database?

keys: workspace, database, sqlite, db path, arcadia.sqlite3, config

```sh
pnpm -s arcadia workspace resolve --json   # data.workspacePath
sqlite3 -readonly "<workspacePath>/database/arcadia.sqlite3"
```

Resolved from `~/.config/arcadia/config.json` (`defaultWorkspace`). Do not
`find` for `arcadia.sqlite3`: stale ones exist (e.g. `~/Arcadia/workspace`, old
schema) and throwaway test ones under `/tmp`. With
`ARCADIA_REQUIRE_INLINE_WORKSPACE=1` on, that fallback is refused:
`data.workspacePath` is null and `data.refused` names the default it would
have used; any other uninlined command fails `INLINE_WORKSPACE_REQUIRED`.

## What happened to an Ask? (capture id → outcome)

keys: ask, capture, capture_, back burner, lost, shelved, dashboard ask, trace, trail

```sh
pnpm -s arcadia ask-trail <capture_…|request id|ask_…> [--json]
```

It prints the classification and reason, the routed Project, and every
Action, Decision, or Back Burner item the Ask produced. Rescue a shelved item
with `arcadia back-burner promote <bb_id>`, or plan it with an Agent Ask and
then `arcadia back-burner archive <bb_id>`.

## Show the ordered queue

keys: queue, order, position, revision, advance queue, next

```sh
pnpm -s arcadia advance queue --json | jq -r '.data.revision, (.data.ordered[] | "\(.projectSlug)/\(.actionId) \(.state) \(.planSlug)")'
```

`arcadia queue` is a different, grouped view with no revision. Use
`advance queue`.

## Settle an Agent Ask that adds Actions to the queue

keys: agent-ask, settle, apply, fingerprint, --after, --top, revision, proposal

Queue-placing Asks must settle from the **main checkout**, and the main
checkout must stay clean. So `draft` inside a worktree and settle by proposal id:

```sh
# in a worktree
pnpm -s arcadia agent-ask draft '<json>'
# in the main checkout: preview, which prints "Preview fingerprint: <fp>"
pnpm -s arcadia agent-ask settle --proposal <request_id> --request-id settle-<request_id> \
  --disposition accepted --responsibility agent --after <project>/<action> --revision <queue revision>
# same command plus: --preview <fp> --apply
git push origin main   # settlement commits locally and never pushes
```

`--request-id`, `--disposition`, and one of `--top/--before/--after` are all
required. A draft-Plan or log Ask places nothing in the queue and can settle
inside the worktree, so it ships with that PR. Settle writes to the checkout
its invoking directory resolves. An inherited `ARCADIA_INVOKED_FROM` naming the
primary can send a worktree's settle to the primary. Under `pnpm arcadia` or a
direct run, settle refuses before writing (#3229). Via the `arcadia` launcher
it does not refuse, so until the launcher is fixed, run the settle from the
worktree with `ARCADIA_INVOKED_FROM="$PWD"`, or settle from the primary checkout.

`complete` and `decision` (and other non-queue-placing) intents settle inside
your own **candidate worktree** instead — no `--top/--before/--after`, no
main-checkout requirement — but still need both `--proposal <request_id>` and
`--request-id <settle-id>` (two different ids) plus `--disposition accepted`
just to get the preview/fingerprint; expect `USAGE_ERROR: required option
'--proposal'` or `'--request-id'` or `'--disposition'` in some order if you
guess the flag set instead of passing all three from the start.

For `decision approve`, current `src/commands/decision.ts:778` also uses
`projectCheckoutFor(repoPath, process.cwd())`: a registered linked worktree of
the same repository receives the canonical answer and commit. The primary-only
Issue1122 workaround in `docs/agent-guidance/arcadia-repository.md` is stale for this implementation.
Verified by `tests/decision-command.test.ts`'s candidate-worktree regression and
Decision0147 receipt `decisionanswer_789e8bace9b04c4183` (2026-10-29); primaryf319
remained unchanged. Canonical answer recording, publication and operator-owned
merge remain separate gates. Recheck this advice when Issue1122 closes or the
resolver changes; details: `docs/reports/decision0147-a-publication-2026-10-29.md`.

## Publish a `/runs` action that settles an Agent Ask

keys: operator script, runs, agent-ask, settlement, fingerprint, plan amendment, retry

Use the shared settlement runner; fresh-preview and validate the pinned effects before applying the same fingerprint.
After a failure, reproduce the entire preview → apply → commit → publication path in a disposable workspace before offering a retry; shell syntax and descriptor checks are insufficient.
Include an untracked Ask archival case: preview `before` content can exist on disk without existing in the Git parent; validate its pinned bytes separately from tracked parent documents.
Changing only a stale queue revision/fingerprint does not repair the transaction. Expires when #830 closes.

## Operator action failed after settlement: was the work accepted?

keys: applied true, accepted, publication, LOCAL ONLY, failure handoff, operator script, process launch, candidate_revision, auto-settle, stale revision, hand fix, 2777, completion record, merged head, inspect-stale-completion-candidate-revision

Read the run's settlement receipt, failure handoff, publication receipt, and Git history separately: `applied: true` proves local acceptance, not publication or pointer advancement.
An absent publication receipt after an applied settlement is an unresolved publication stage; verify current remote state before claiming it is local only.
Preserve the accepted commit and failed run; recovery must validate the exact existing result rather than reapply acceptance or reset the button.
See `docs/reports/autonomous-production-session-friction-2026-10-02.md` for the untracked-Ask failure and exact retained receipts.

**Which head does an auto-settled completion name after a hand fix? (not a bug)** Replaying #2777's sequence (auto-settle at the preserved candidate, then a fix commit, then merge) in `tests/auto-settle-before-dispatch.test.ts` ("replays #2777") shows the Mission Log and the archived Ask both name the head the settlement bound (the evidenced tree, refreshed only across governance-record commits), never the later fix commit. That is intended: the fix is code the evidence never validated, and `attemptSettleOneDraft` refuses to refresh across a code change (Issue #639), so no code changed. A completion naming the merged head needs a fresh validation and a new completion Ask, which the independent review and required checks on the merged head supply. The fixture was not run in the authoring Session (test commands refused); host pre-acceptance validation runs it (2026-11-18).

## Preserve exact generated-script preparation

keys: dirty main, recovery, ignored, generated script, force add, custody, test shim

Inspect `git status --porcelain`, `git ls-files` and `git check-ignore`: new generated pairs can be ignored while older pairs are tracked; normal explicit `git add` can refuse the ignored directory. Stage only named tracked paths with `-u`, and force-add only the reviewed new pair.
Preserve unrelated runtime receipts with exact hashes in ignored custody; inspect private metadata before choosing what a public recovery PR may contain.
Hermetic Git shims must pass through `-c` options unchanged; stripping `core.hooksPath` invalidates the hook-isolation test. See `docs/reports/three-action-managed-production-scope-design-2026-10-02.md` for the disclosed operator recovery boundary.

## Protected brief fails at `next` despite the correct Codex profile

keys: sandbox, brief broker, arcadia-unattended, SQLITE_WORKSPACE_WRITE_DENIED, readonly database, restart

Issue #836 reproduced a mismatch in installed broker release
`df6589f932b670960340acbda85d42f127439cb0`: `brief` called the host's journaled
`runNextCommand`, which opened SQLite read-write and initialized schema, while
the named sandbox excluded that shared database. Profile selection and restart
could not repair the code path. The corrected broker uses
`runNextReadOnlyCommand`, sharing canonical dispatch and operator gates with the
host command while making no schema or journal writes. Reinstall the reviewed
broker using the existing **Reinstall the protected go broker** `/runs` action.
Do not widen permissions, copy the database, or build a replacement reader in
the adopting Project. Shared Git writes likewise belong to host preservation.
Regression: `tests/dispatch-journal.test.ts`, sandbox-callable broker section.

## Brief launcher returned `BRIEF_DEADLINE_EXCEEDED` (or seemed to hang)

keys: brief broker, hang, timeout, deadline, correlationId, stage, recovery, BRIEF_DEADLINE_EXCEEDED, go-broker status, arcadia go, tidy, no session, quarantine

The fixed brief supervises itself: one JSON document on stdout within 25s.
A failure names `error.details.stage`, `correlationId` and `recovery`; it is read-only, so rerun the same launcher once.
`work-monitor` = many worktrees or a hung git; `advance`/`next` = a SQLite lock. Never run mutable `next` or widen the sandbox.
If `go` prepares a worktree but no session launches, preview `pnpm -s arcadia tidy --repo <main checkout>` (quarantines merged worktrees and branches, nothing deleted), then `tidy --apply` only after reviewing it; `tidy undo <run>` restores them. Unverified that this clears a `work-monitor` stall.
Older releases lack this until the reviewed **Reinstall the protected go broker** `/runs` action (their status self-test runs one real read-only brief and reports NOT READY); then `Brief supervisor: READY`.
Code: `src/briefSupervisor.ts`; proof: `tests/brief-supervisor.test.ts`.

2026-10-24 recovery: a prepared candidate in `arcadia-unattended` succeeded with the same fixed brief launcher after prepending the already-installed Homebrew Git (`PATH="/opt/homebrew/bin:$PATH" /Users/pmark/.local/bin/arcadia-brief-broker-codex`) and removing diagnostic tracing. Apple Git timed out at `work-monitor`; Homebrew Git with tracing reached `next`, then the permitted unchanged retry without tracing completed. This is a measured route on this host, not a guaranteed latency fix or authority to change the 25s deadline. Preserve the receipt and verify caller-owned claim/generation before editing. Evidence: `docs/reports/unified-session-entry-2026-10-24.md`, lesson `lesson_4cc0d6e816bcf7427028`.

2026-10-29 prevention (#1863): an installed runtime predating the compact index cannot parse it. Use reviewed source plus a guarded requested restart/broker verification; never hand-edit fingerprints. Evidence: `/private/tmp/r465-repair-host-focused-tests.log`, `docs/reports/handoffs/20261029T0112Z-r465-host-completion-ellis.md`. Revive before the current repair window expires.

## Arcadia CLI workspace writes fail with `SQLITE_WORKSPACE_WRITE_DENIED`

keys: SQLITE_WORKSPACE_WRITE_DENIED, readonly database, workspace write denied, SQLite, sandbox, approved host execution, host permission, agent-ask preview, arcadia next, arcadia ping send, tidy, tidy --apply, work monitor, Claude Code, trust settings, TMPDIR

Preserve the exact error. If the host offers its ordinary permission request or approved host execution, request access and, only if granted, retry the same supported CLI command against the same configured workspace; for `agent-ask preview`, keep the exact request id and content. This covers `arcadia next`, `arcadia ping send`, `work monitor`, `tidy --apply`, and `agent-ask preview`, which can write workspace receipts or SQLite WAL state even when they look read-only.
Never retry the denied write in the unchanged sandbox, disable restrictions, guess another workspace, or edit SQLite directly. For a blocked `agent-ask preview` only: if host access is unavailable or denied and no receipt was recorded, use `arcadia agent-ask draft` in an isolated checkout and preserve its validated file through the normal Git/PR handoff; report that no preview receipt exists. For every other command, follow its command-specific recovery procedure. A sandboxed shell may have a different `$TMPDIR`, so keep scratch-file writes and reads in the same execution mode. For Claude trust-settings copy errors, run `gh` and `git push` through the host as well.

## Lint or tests fail in an agent worktree but not in CI

keys: lint, worktree, bridge, node_modules, checkout, older branch, .claude/skills, port binding, 120s timeout, discord.js, no-unnecessary-type-assertion, error type, vitest, CODEX_SANDBOX, host controller, GitHub Actions, failed job logs, gh api, new dependency, pnpm add, EPERM, jsdom, axe-core, Cannot find package

Bridge dependencies with the script, never with a hand-made symlink:

```sh
node scripts/bridge-worktree-deps.mjs   # links root and every app's node_modules
```

A root-only `ln -s …/node_modules` leaves the `apps/dashboard` and
`apps/discord-bot` dependencies unresolved. Then `pnpm lint` reports false
errors ("`Message` is an error type", "assertion is unnecessary") and those
app tests fail to load, even in files you changed. The script skips a tree
whose target already exists, so rerunning it is safe. CI does a clean install
and is the source of truth.

A **new** dependency isn't in the bridged tree, and `pnpm add` there fails
with EPERM (and must not write into the main checkout's `node_modules/.pnpm`).
Update only the manifest and lockfile, then put the packages on disk outside
the repository:

```sh
pnpm add -D -w <pkg> --lockfile-only          # registry.npmjs.org; may EPERM after writing the lock
# add the same specifier to package.json by hand if it didn't land, then check:
pnpm install --lockfile-only --frozen-lockfile
cd "$TMPDIR/deps" && npm install --cache "$TMPDIR/npmcache" <pkg>@<locked version>
ln -s "$TMPDIR/deps/node_modules/<pkg>" <worktree>/node_modules/<pkg>
```

`// @vitest-environment jsdom` still fails there ("Cannot find package
'jsdom'"): Vitest resolves an environment from its own real path in the main
checkout. The operator app's accessibility suite builds its DOM in
`apps/web/src/a11y/dom.ts` instead, which resolves from the test's own path.
Run it with `pnpm exec vitest run apps/web/src/a11y`.

In a sandboxed agent session the operator app's HTTP suites
(`apps/web/server/*.test.ts`, `apps/web/src/contract/routes.test.ts`) each
time out at 120 s: the sandbox refuses local port binding, so the test server
never answers. That is not a regression. Re-run those files outside the
sandbox; on 2026-12-14 all 65 `apps/web` files passed there.

Moving a loop worktree onto an older pull request's branch: the sandbox
refuses writes under `.claude/skills`, so a sandboxed `git checkout` aborts
half-way, leaving HEAD on the old branch and the new tree staged. A forced
checkout then discards every uncommitted change, so first read `git status`
and commit or copy out anything that isn't on `<branch>`; stop if you can't
tell whose it is. Then run `git checkout -f <branch>` outside the sandbox. If `git merge origin/main` then
refuses an untracked `.claude/skills/<name>`, compare `readlink` with
`git show origin/main:.claude/skills/<name>`; when they match, remove the link
and merge, which puts it back. Verified 2026-12-26 (#3799).

When a CI job has failed but the workflow still runs, `gh run view <run> --job
<job> --log-failed` may say the log is unavailable. The read-only endpoint
`gh api --allow-escape-sequences repos/<owner>/<repo>/actions/jobs/<job>/logs`
returned a completed job log while other shards ran. Filter to the failing step
and preserve its check URL. If `gh run view` cannot write its log cache, use
`gh api repos/<owner>/<repo>/check-runs/<job>/annotations` for GitHub's recorded
test failures and their file locations (verified on #3901).

Five Go-parity cases in `tests/session-launch.test.ts` refuse an inherited `CODEX_SANDBOX` marker before fixture assertions; ordinary host escalation still inherited it on 2026-10-14. Do not unset the marker or weaken tests. `vitest run tests/session-launch.test.ts -t '^launchGuardedHostSession'` covers the launch path; preserve the broader refusal and require clean-environment CI for the full file. Evidence: `docs/reports/launch-failure-keeps-cause-2026-10-14.md`.

## Run one Vitest file without launching the whole suite

keys: vitest, focused test, pnpm test, double dash, whole suite

Use `pnpm exec vitest run tests/notes-to-self.test.ts` for this document's checks.
Here, `pnpm test -- tests/notes-to-self.test.ts` launched unrelated tests; avoid the extra `--` on this pnpm installation.

The `apps/web` config (`vitest run --root .`) includes only `*.test.ts`. Its React render tests (`apps/web/server/*.test.tsx`) run from the repository root: `npx vitest run apps/web/server/workPriority.test.tsx`. In a Claude Code sandbox, server tests that listen on a port time out after 120 s, and a default Playwright Chromium launch aborts with `MachPortRendezvousServer … Permission denied`. Rerun port-listening tests outside the sandbox. Chromium itself runs in the sandbox with `--single-process` (next paragraph). Verified 2026-12-20 (#3745).

In a jsdom test that fakes `setTimeout`, `axe.run` never resolves and the test times out at 120 s. Call `vi.useRealTimers()` just before it: `await (vi.useRealTimers(), axe.run(node, …))`, as `apps/web/src/a11y/oneScreen.test.tsx` does. Verified 2026-12-28.

A browser test of the operator app needs no host or port: build it with `vite build --outDir <tmp>` and serve that directory through `context.route("http://<name>.test/**", …)`, with `?source=fixtures` for data (`tests/e2e/room-display.ts`). Chromium runs inside the sandbox as one process (`--single-process`), one Chromium per context: use `pnpm run test:browser` or `launchCheckBrowser()` from `apps/web/scripts/check-browser.mjs` (docs/browser-checks.md). Verified 2026-12-27. The sample source answers `workPriority` with null, so nothing that reads the shared order (request facts: what waits on it, its minutes) shows on `?source=fixtures`. For that, build scratch host records (`sharedNextState` in `tests/e2e/fixtures/sharedNext.ts`) and answer `/api/v1/` in the route with `matchRoute` and `ROUTES` over `createLoopSource`, still with no port (`apps/web/scripts/check-world-facts.ts`, `check-vision.ts`). Verified 2026-12-29.

To count listeners, intervals or frames in an `apps/web` jsdom test, spy on both `window` and `globalThis`. `apps/web/src/a11y/dom.ts` copies window's functions onto the globals as bound copies, so the sky's bare `addEventListener`, `requestAnimationFrame` and `clearInterval` never reach a `window.*` spy. Draw and unmount once before counting: React adds one `document` `selectionchange` listener for good on its first root. A test file that imports Vite must live under `apps/web`, because `vite` does not resolve from `tests/`. Pattern: `apps/web/src/a11y/themeBoundary.test.tsx`, `apps/web/src/bundle3d.test.ts`. Verified 2026-12-21.

## Do not reuse a succeeded rehearsal Grant

keys: v6, Grant, recovery, rehearsal, literal split, browser close, ledger

The succeeded v6 recovery Grant and B candidate are consumed evidence, not a
shortcut for a new proof. `/runs` reads only the main-checkout library, so a
fresh Grant needs a reviewed merged pair, a new fixture/candidate, hermetic
replay, and a current-revision preview. The CLI-only control has no browser
close event; do not relabel worker restart as literal browser proof.

## Accept a draft Plan before activating it

keys: editor, draft Plan, acceptance, activation, --activate, responsibility, target_ref, track registration, ls tail sort, track-10, duplicate plan, -2 slug, agent-ask draft, settle rejected, pending Ask, 0301

Untargeted `intent: plan` creation accepts an **inactive draft**; it cannot activate that Plan in the same settlement.
Then draft a separate `intent: plan` Ask with `target_ref: plan/<slug>` and no Action amendments.
Preview activation with `--activate --action <id> --model <model> --effort <level> --top`; omit `--responsibility`, which makes activation refuse as an amendment.
Apply only with operator authority and that exact preview fingerprint; preserve unfinished work in the previous Plan.

Before registering a track, check main: `ls docs/plans | tail` sorts `track-10` before `track-4` and hides Tracks 10 to 12 (settled in `6bfd51106`, `ea3fa657e` and `28c9e098e`), so use `git ls-tree --name-only origin/main docs/plans/ | rg <slug>`. An Ask for an existing slug is not refused; its settle preview says `Created draft Plan <slug>-2`, a duplicate (`uniquePlanSlug`), and a used `request_id` with changed content is refused (the draft file is already written: delete it).
Withdraw your own preview with `arcadia agent-ask settle --proposal <id> --disposition rejected --request-id <id> --apply --preview <sha>`: no Project or queue change, only the archived Ask, shipped in a PR. The adapter sends that settle ping to the `log` category channel within about a minute (observed, not guaranteed). From a worktree set `ARCADIA_INVOKED_FROM="$PWD"` or `agent-ask draft` refuses the shared checkout (#3337).

## Check the operational queue after settlement commits

keys: activation, operational sync, Batch order, database locked, orderValid, unpositionedCount

`applied: true` and `documentsCommit` prove the managed documents landed, even when operational sync subsequently fails; retain the receipt rather than accepting or activating again.
Run `arcadia docs sync --project <slug> --apply --json`; a transient database lock warrants a bounded retry of that same command.
Inspect `arcadia advance queue --json`: require `orderValid: true`, `unpositionedCount: 0`, and the intended selected Action and positions.
If batch repair is needed, preview/apply canonical `advance queue arrange` at the current revision, retaining every approved key and every other Project's relative order; never edit SQLite or infer success from exit code alone.

## Recover a primary checkout without guessing authority

keys: primary checkout, beta branch, recovery Ask, non-agent-owned, merge conflict, hooks, prepared worktree

Check the clean primary branch, worktree inventory, and local-only commits first: protected Go refuses an ordinary beta branch, and an ad hoc reviewed worktree may have no registered host route.
An `intent: proposal` recovery Ask preserves evidence; accepting it does not execute recovery. Use protected Go first; any manual exception requires explicit operator authority and preservation of every history.
For the authorized PPN overlap, the merged Plan already contained the beta Action marked done: retain both histories and take the exact landed records, rather than writing new completion state or resetting away commits.
Keep normal Git hooks enabled. Verify the recovered tree against the landed commit, publish authorized settlements, then rerun protected Go; hand off its exact returned path with `arcadia advance`, model, effort, and required profile.

## Test operator scripts behaviorally outside the agent sandbox

keys: operator script, bash, ERR trap, BASH_SUBSHELL, /dev/fd, process substitution, receipt, fake gh, fake mise, fixture, docs sync, passthrough, stub codex, codex app-server, headless provider, test-headless-provider-single-action, logged out, CLAUDE_CODE_OAUTH_TOKEN, expected refused

The library's `exec > >(tee -a "$LOG")` needs `/dev/fd`, which the agent sandbox denies (`/dev/fd/62: Operation not permitted`): the script exits before writing any receipt. Run `tests/three-action-rehearsal-operator-scripts.test.ts` unsandboxed.
Under `set -E` an ERR trap also runs inside `$(...)` and wrapper subshells, even when the parent handles the failure with `||` or `if`; return early when `BASH_SUBSHELL > 0` so only the top-level shell writes the receipt and handoff. Host bash is 3.2: no associative arrays, and avoid heredocs inside `$(...)`.
A fake CLI that `process.exit`s right after `process.stdout.write` truncates a pipe answer over 64 KB (the real `advance queue --json`: `jq: parse error: Unfinished string`); set `process.exitCode` and return instead.
A generated managed document is judged by real Arcadia code, never a canned `errorCount`: the fake's `{ passthrough: "probe" | "cli" }` reply runs the checkout's code (G1's fixture once hid invalid YAML behind a faked docs sync).
A stub `codex`/`opencode` must exit quietly unless `args[0]` is `exec`/`run` (and answer `codex exec --help` with `--json --sandbox`, which the launch preflight checks): Arcadia's capacity probe spawns `codex app-server` with the PATH `codex` in the checkout's directory (an always-acting stub once committed a MARKER.md on the checkout's branch). The headless-provider test keeps its experiment workspace in `$TMPDIR`, not `workspaces/exp-*`, because Codex's workspace-write sandbox can write the temp directory and not the workspaces directory; its provider-side `arcadia` shim pins that workspace. A Codex workspace-write sandbox cannot create Git's `index.lock` even in a gitdir under `$TMPDIR` (`.git` stays read-only inside writable roots), so the commit is the host's job: the test then runs `runPreserveCommand` (the manual-handoff path after reconcile; the worker's leased path needs an Active production policy that an experiment workspace cannot hold, and the Seatbelt validation cannot nest inside the agent sandbox), falling back to "PASS (agent); host preservation not exercised". OpenCode `run` auto-rejects any `external_directory` prompt, and its allowlist in `~/.config/opencode` omits `/private/var/folders`, so the test grants its own tree through `OPENCODE_CONFIG_CONTENT`. Codex persists `[projects."<repo>"] trust_level = "trusted"` to `~/.codex/config.toml` for a new project directory (it showed as a changed `hashes.codexConfig` in the leak check, ruled by the operator on 2026-10-09 to be neither attributed nor a Decision 0082 stop condition (the test now reports it as "Codex trust entry (operator ruled 2026-10-09: not a stop condition)"); any other leak-check change, including Claude's `hashes.claudeTrust`/`claudeSettings`, is still a possible stop condition to attribute); the test passes a per-invocation `--config projects."<path>".trust_level="trusted"` for its own paths to try to avoid the write (unverified until a run), and `codex exec` also has `--ignore-user-config` and `--ephemeral`, untried. The library checker refuses an operator `.sh` whose text names the Agent Ask command without a declared settlement, so `test-headless-provider-single-action` keeps its logic in `scripts/headless-provider-test.ts`; `mise exec` writes a trust link the agent sandbox denies, so test that entry with `node --import tsx` and the launcher with a fake `mise`. The test now tries Codex, OpenCode and Claude independently (a missing precondition SKIPs only that provider); Claude runs the builder's exact argv (`--print --output-format stream-json --verbose --permission-mode acceptEdits --settings <per-session file> --setting-sources ""`), its allow list carries only the Project's registered validation command (`node scripts/check-fixture.mjs`) and `arcadia agent-ask draft`, so it cannot commit and the host step commits (its result event's `permission_denials` is the evidence); a stub `claude` must answer `--help` with the six headless flags and `auth status --json`, and a model already bound in another tier cannot be a light-tier override (ambiguous identity), so `--model-<provider>` selects that tier via `sessionStartTier` instead. `env -u CLAUDE_CODE_OAUTH_TOKEN pnpm exec vitest run tests/headless-provider-operator-script.test.ts -t 'skips Claude when|refuses when no selected provider'` passes both logged-out cases; production preflight accepts an inherited token despite the fake loggedIn:false reply. Remove it only from the test process, never the host credential configuration. Fixture isolation is a separate defect; preserve token-login coverage.
A direct Claude Code resume must pass its positional query before the variadic `--allowedTools` list; a trailing query may be consumed as another tool value and fail before inference. Query an existing long-running task with native `TaskOutput` before rerunning validation; task `bfuefcl1z` returned `[killed]` with no rehearsal report.
For the Luna scout, a config hash delta alone is not trust-only proof: retain exact content-equivalence evidence, or keep the historical hold blocked. Named-Run source proof requires a full explicit synthetic admission bundle: run `tests/run-consume-one.test.ts` and `tests/scout-run-admission.test.ts` from a clean committed checkout; never seed live allowance from fixtures. A parent-side timeout disappears on consumer SIGKILL, so the shared executor requires an existing independent GNU timeout process-group boundary. Retained evidence: `lesson_08543e6d3b09c9cde384`. `scripts/scout-isolation-preflight.ts` and `tests/scout-isolation-preflight.test.ts` replay saved receipts offline; zero replay inference excludes development agents. Expires when #1365 closes.

### Outer Seatbelt cannot wrap Codex's own workspace-write sandbox

keys: primary checkout, Seatbelt, sandbox-exec, Codex, workspace-write, sandbox_apply, prototype

On 2026-10-15, a disposable no-inference probe wrapped `codex sandbox` in an
outer `/usr/bin/sandbox-exec` profile that denied a separate primary directory
and allowed a candidate directory. The outer boundary itself correctly allowed
candidate writes and denied direct, patch-like, symlink, and shared-Git-path
writes to the primary. Codex's inner macOS sandbox then failed before its
command with `sandbox-exec: sandbox_apply: Operation not permitted`. The
prototype was abandoned and never installed or merged; do not reintroduce an
outer Seatbelt launch wrapper or a blanket Codex-launch refusal on that result.
Reproduce only in disposable directories with no model invocation. Evidence:
prototype commit `46ac2b1d8` and draft PR #1437. A future solution must use a
compatible supported permission boundary and prove it independently.

## Re-run a passed Action on a reused fixture

keys: rehearsal run 2, rehearsal run 3, rehearsal run 4, rehearsal run 5, rehearsal run 6, chain set, parameter file, UNFILLED, reset, amend Action, requirement input revision, attempt_retry_not_authorized, docs sync skipped, older than the record, superseded candidate, Action claim, Transition: decision, pending Agent Ask, operator_gate_pending, Issue 968, Issue 997

A passed development attempt is never relaunched for the same input. `requirementIdentity` hashes `next_action`, the acceptance criteria, the responsibility and the execution; editing the title changes nothing. Docs sync skips a Plan whose `updated:` date is older than the synced record, and its JSON still reports `errorCount: 0`, so also bump `updated:` and require the Action's change to be `update` (`unchanged` only when resuming an already-synced reset).
A finished, unmerged candidate from the earlier input used to stop dispatch twice: the tick's terminal handoff deferred every admission, and the Action claim refused the new worktree. Both now skip it only when the worker preserved it and its own passed attempts are all for a superseded input (`developedForSupersededInput`). See `tests/rehearsal-run-2-amended-action.test.ts`.
An equal `updated:` date applies (day-granular `stalenessOf` in `src/docs/sync.ts`); only an older one is skipped.
A pending (unsettled) Agent Ask proposal naming the selected Action makes `resolveProjectTransition` answer `Transition: decision`, and the tick launches nothing (#968; run 2 lost 33 minutes); since #997 `production status` shows it as one `operator_gate_pending` entry with the settle command or the reason it cannot settle. Read it with `arcadia agent-ask pending`; the run-3 reset rejects only run 2's own one (the run-4 reset only run 3's, the run-5 reset only run 4's), and only while it is pending, and refuses any other. See `tests/rehearsal-run-3-amended-action.test.ts` to `tests/rehearsal-run-5-amended-action.test.ts`.
Run 4's Plan says `updated: 2026-10-05`, so a reset on a later UTC day bumps the date line; the run-5 tests prove that bump (and the reopening of a `done` record) with the real docs sync. Pin the records' `updated_at` before such a test so it stays valid on any later day.
From run 6 on, do not clone a run-N set: write `artifacts/generated/operator-scripts/rehearsal-chain/params/<run-id>.json`, render with `scripts/render-rehearsal-chain-operator-scripts.ts`, and preview the reset with `--dry-run` (runbook section 5). The chain reset refuses a pending fixture proposal instead of settling it. In its jq, `all($ids[]; ...)` rebinds `.` to each id: bind the document first (`.x as $changes | all($ids[]; ...)`), or every check silently compares against a string (`Cannot index string`).

## Reproduce a rehearsal defect offline before a live run

keys: fast rehearsal, fast-rehearsal, production replay, production-replay, live state, re-run, RE-RUN, harness, live run, rehearsal loop, scripted executor, fake gh, it.fails, expected failure, Issue 987, Issue 989, long chain, nine-Action, Grant expiry, operator launch, olauth, Launch, /production, preview-launch, planning_required, build_packet_approval_pending, work plan, haiku, light tier, OAuth expired, failed_execution, incomplete_resumable, agent-ask draft, completion recipe, fixture reset, request id used, run 8, services restart, ARCADIA_WORKSPACE, self-approval, approval queue, retire-handoff, unpreservable candidate, stalled Action, 2490

Run `mise exec -- pnpm fast-rehearsal` unsandboxed before any live run and after changing the tick, preservation, review steps or settlement (a few minutes; the nine-Action chain files dominate): the real worker tick and settlement with only tmux, GitHub, the reviewer models and the agent faked; it prints per-phase timings and every error and writes `report.json` to a temporary directory. Reproduce a live defect there first (`tests/fast-rehearsal/README.md`, "Add a scenario").
Its `it.fails` tests are open defects: the fix that flips one changes it to `it`.
Before pressing a grant card again after STOP, predict it: `pnpm production-replay --source-workspace <live workspace> --grant <grant request-id prefix> --github live --keep` (unsandboxed for `gh`; about a minute) snapshots the live database read-only, rebuilds the repository from its objects, activates the receipt's scope in a temporary root and runs the real tick until it launches, integrates, asks for an external effect (any `gh` write, provider, tmux) or idles, printing each refusal. It writes nothing to the live workspace, repository or GitHub (`scripts/production-replay.ts`). A value hashed into a fingerprint must keep its source bytes in the snapshot: rewriting `validationEvidenceRef` once made every recorded verdict look stale and predicted a false `review_paused_as_draft`.
To see past a stop at a PR write or the reviewer, add `--simulate-github-writes` (pr ready/comment/close/edit/merge answered, later reads overlaid) and `--simulate-verdict pass|fail-repairable`; output marks these SIMULATED and they never predict the real reviewer. A change to `src/qa/patchApplicability.ts` or `src/qa/reviewCriteria.ts` that can alter a verdict bumps `JUDGEMENT_REVISION` (pinned by `tests/judgement-revision.test.ts`): it is hashed into every verdict's criteria binding, so old verdicts stop being current and the tick re-reviews (PR #1554, 2026-10-19).
A long serial chain's likely stop is the Grant's 12-hour expiry: an Action finishing after it is preserved but never readied, reviewed or integrated, now shown as `terminal_candidate_not_integrable` "The integration grant expired at ..." (it showed nothing before); see `long-chain-grant-expiry.test.ts`.
A replay scenario that needs a resumable candidate worktree outside `~/.<agent>/worktrees` passes `worktreeRoots` (the Rehearsal's `worktrees`), and a source database left quiescent in WAL mode by ticks needs an open connection while the snapshot runs (sqlite3 `mode=ro` cannot create `-shm`); `tests/production-replay.test.ts` "false completion Ask" (Issue #1640) shows both. A resumed Session's refused `complete` draft that a later Session deleted (not archived) is exempt from the launch hold (`resumedSessionSupersededAskIds`).
A stalled Action whose `incomplete_resumable` candidate the worker never preserved (the host capture refuses its tree on every resume; Issue #2490) is released only by `arcadia session retire-handoff <session-id> --request-id <id> --reason <why>`, then `--apply --preview <fingerprint>`, while Production is Off. It sets the exit receipt's `superseded_by_session_id` to `retired:<request-id>`, releases that candidate's Action claim and records `session_handoff_retirements`; the worktree stays on disk for manual salvage and the next tick dispatches fresh. `pnpm production-replay --retire-preserved` only models this in a scratch copy. Rejecting the drafted completion Ask is still separate. See `docs/COMMANDS.md` "Retire An Unpreservable Incomplete Handoff".
Since Issue #3015 any standing-policy launch (the tick, `session launch --standing-policy`, host enrollment) does this itself, tolerating `production_active` and `preserved_candidate` (the reason then names the preserved commit and PR URL), with the same receipt (request id `stale-base-<session-id>`), instead of resuming a same-Action handoff whose base and head both lack a main commit touching a file the Action's criteria name (paths mentioned as work, including test files a command runs, and "touches only" lists; a negated or `path:line` mention, governed records and the append-only `docs/notes-to-self.md`/`docs/COMMANDS.md` excluded); it then dispatches fresh from current main (`src/sessions/staleBaseHandoff.ts`). Unknown (no named file, unreadable revision) or a refused retirement resumes as before and logs `Stale-base check ... unknown` or `... refused`. Look for `Retired the resumable handoff` in the worker log.
Pre-acceptance requires every test file a criterion names (`namedTestFiles`), except a path quoted as data: `path:line`, or an item in a "true/false for (each of) ..." list. A quoted command still names a required file. Before 2026-11-07 (Issue #2240), such a path ("false for each of ..., tests/x.test.ts") refused 26 relaunches as missing. The identical drafted-refusal hold (`completion_refused_repeatedly`, 3 in a row) fingerprints only the refusal itself, never the draft file name or candidate revision, which change on every redraft.
A zero-finding non-pass reviewer verdict ("variance", Issue #1018) is rerun by the tick up to 3 attempts per kind per head (`MAX_VARIANCE_REVIEW_ATTEMPTS`, counted from lineage receipts' `variance`); `world.github.verdict` returns `"variance"` to simulate it (`serial-verdict-variance.test.ts`); the gate's own "code-review: failed; qa: none" wait line during a rerun needs `world.expectError`.
Red required checks (`required_checks_failed`) enter the same repair loop only when `judgeRequiredChecksFailure` (`src/production/reviewRepair.ts`) attributes them to the candidate: a plain FAILURE that passes on the PR's base revision and whose `gh run view --log-failed` names a failing test in a file the candidate changed; inherited, unattributed or infrastructure failures stay on the worker's `required_checks_failed` handling (no ping, clears when green; the row caches the judgement as `released`). CI log text is untrusted: neutralized (`neutralizeCiText`) and fenced in the brief and comment. `gh` prints ESC as the two characters `^[` off a terminal, and the replay's gh guard must write synchronously before `process.exit` or a large log is cut off (2026-10-19, PR #1595).
Pending checks past the window (`required_checks_timeout`) are re-triggered once per head before escalating (Decision 0175, #2062): no gating check at all (`none`, CodeRabbit only) closes and reopens the PR; stuck GitHub Actions runs of the PR's repo are verified on the head, cancelled, then `gh run rerun` once they read CANCELLED/SKIPPED. Recorded on `production_review_steps.checks_retrigger_*` before the first `gh` call, so restarts and `reset-repair-budget` never repeat it; a failure attributed on the head, a status context or another app's check is never re-triggered (`tests/tick-checks-retrigger.test.ts`).
A reviewer's real non-pass now starts the review repair loop (`src/production/reviewRepair.ts`: PR back to draft with one comment, then a repair Session on a new branch, at most 3 rounds per Action per epoch): a scenario that must stop on a real finding gives it an authority-adjacent title (`world.github.findingTitle`, gated) or executes the repair Session (`review-repair.test.ts`); a log line containing "failed" is a recorded lifecycle error unless expected.

Live single-Action run on a fixture (operator Launch, 2026-10-09):
- Prove the path on a one-line fixture Action first. The Plan's current Action can be large (`preserve-unchanged-baseline-skill-symlinks` has five security-sensitive criteria); count its criteria before offering it for a live proof.
- A fresh Action's preview is `planning_required` until `arcadia work plan <work-id>` prepares its packet (the tick does this automatically), and then `build_packet_approval_pending` until the operator approves the packet. Only then does Launch work.
- `claude auth status --json` reports `loggedIn: true` while a dead OAuth refresh token is still in the keychain; the session then fails in under a second with "OAuth session expired and could not be refreshed" and uses up the one-shot authorization (Decision 0096). Since #1159 the exit reason says "Provider sign-in failure". The preflight half is #1155. `claude setup-token` into the workspace token file outlives `claude auth login`.
- The rehearsal fixture's Action text names a per-run completion request id. After a run settles or uses it, reset with the next run's chain reset (`reset-rehearsal-chain-fixture-<run-id>.sh --dry-run` first; it refuses until the checkout's main is level with origin). The reset takes about a minute.
- A headless light model given only "`arcadia agent-ask draft` it instead" fought refused git calls and hand-wrote a non-canonical Ask, and the host committed it into the preserved candidate (#1162). Since #1163 the brief carries one exact `agent-ask draft` command with the criteria prefilled, and draft refuses unfilled `<REPLACE:` notes.
- Read a headless Claude log by parsing `.arcadia/sessions/<id>.log` as stream-json: `assistant` tool_use entries, `user` tool_result errors and the final `result` (`is_error`, `permission_denials`).
- Before #1161 the worker logged every superseded terminal candidate on every tick (651k lines); filter `superseded input of its Action` when reading older `worker.log`.
- `scripts/services.sh restart` from the checkout refuses without an inline `ARCADIA_WORKSPACE=<live workspace>` and leaves the old services running.
- An agent cannot settle its own Agent Ask (the auto-mode classifier denies it as self-approval). The operator accepts it in the approval queue on /runs, then answers the Decision it opens (Discord or /review).
- The desktop app's built-in browser pane blocks the dashboard's `/_next` assets (`ERR_BLOCKED_BY_CLIENT`), so pages look empty there; check with `curl` against `127.0.0.1:3020` instead.
- A rehearsal handoff prompt (runbook section 10) goes stale within a day: before acting, `git log` the runbook, `rg -l -i "chain|rehears" docs/decisions` for Decisions answered since (0097 retired stacked chains on 2026-10-09), list open PRs and ask the peer session that last held the fixture. A fix a prior release manager left as a dirty open PR (#1033) is cheaper to port with `git apply --3way` onto fresh main than to rebase.
- Do not put a literal dollar-ampersand (`$&`), dollar-backtick or dollar-apostrophe in an Agent Ask that amends an Action until #1213 lands: `amendAction` passes the text to `String.replace` as a string, the replacement pattern expands, the Plan stops parsing, and `settle --apply` fails with "did not produce a ready canonical Action" (the preview still passes; the apply rolls back, nothing is written). Spell the sequence in words, reject the proposal and re-draft under a new request id (2026-10-10, bug Plan amendment).

## Before announcing a production run as startable or hands-off

keys: production, START, press, pre-press, playbook, release manager, replay past launch, supervision, poll, supervised run, hands-off, planning run, planStepsForWorkItem, unpublished settlement, main level, merge commit, 1277, 1284, momentum keeper, keeper-heartbeat, MOMENTUM KEEPER NOT ACTIVE, MOMENTUM CHECK FAILING, critical path idle, run window, momentum-watch.json, liveness-check, Decision 0188, 2231, coordinator budget, HANDOFF DUE, context unmeasured, CLAUDE_CONTEXT_WINDOWS, 2242

Check each Action's route: `planStepsForWorkItem` sends text without "implement", "code" or "prototype" to a planning run (extra Decision, validation, acceptance; the validator flags "no approval" next to "implementation", #1277). Check the Plan file and pointer are on the remote main and that the checkout is level with it; a settlement can sit only in the local main, and a squash merge of it makes local main diverge, so merge it as a merge commit. Full report and plan: `docs/reports/first-supervised-production-run-learnings-2026-10-11.md`; sandbox write denial is covered by the SQLITE_WORKSPACE_WRITE_DENIED entries above.

The full pre-press gate, supervision cadence and operator-communication rules are the Release Manager's [production run playbook](../.agents/skills/arcadia-release-manager/references/production-run-playbook.md); read it before any press and update it after every run.

**Momentum Keeper and the momentum alarm (Decision 0188, #2231).** The liveness timer (`production liveness-check`, once a minute) pages `🚨🚨🚨 MOMENTUM ...` when the critical path idles 20 min and `🚨🚨🚨 MOMENTUM KEEPER NOT ACTIVE ...` when no keeper heartbeat is live, each only while a run window is open (Active, or Off with a scope Action unmerged), once per episode plus one recovery line; `MOMENTUM CHECK FAILING` when it cannot read for 3 min (`docs/COMMANDS.md`, "Momentum Alarm And Keeper Heartbeat"). It never starts a keeper.
- **Keeper start-brief line (paste it):** "At start and at every wake, run `arcadia production keeper-heartbeat --minutes <minutes until your next fallback wake, at most 360> --session <your session title>`; if you stop refreshing, the operator is paged 10 minutes after that time."
- A keeper handing off: the successor's first heartbeat closes the alarm; nothing to delete. Ending the keeper on purpose while a window is open pages the operator, which is intended.
- The timer runs a go-broker release, not the checkout, so a change here is live only after a services restart installs a release with it (a production gap; Rowan or the operator). Until then a manual `production liveness-check` from the checkout pages for real; it shares the timer's state files, so the timer never repeats a page it sent.
- **Coordinator budget (#2242).** The same run pages `👆 HANDOFF PREPARE` / `👆👆 HANDOFF DUE` / `👆👆👆 HANDOFF OVERDUE` once per line per ⭐/🚦 session, and `context unmeasured` when it cannot read one (`docs/COMMANDS.md`, "Coordinator Context Budget"); `arcadia coordinator budget` is the read-only view. An `unmeasured: no registered context window for model X` page means a new Claude model needs a row in `CLAUDE_CONTEXT_WINDOWS` (`src/coordinators/budget.ts`), registered only with status-line or >80%-occupancy evidence; never guess one. Tests never read real sessions: `defaultBudgetSources` returns nulls under VITEST.
- **START heartbeat waits (#3030).** The card waits up to 90 s for a worker beat younger than 15 s at P2, at P4 before the sign-in guards, and at both P6 reads; after the P4 guards it waits at most 36 s for a beat younger than 8 s (#3122: beat gaps reach 21-30 s at low load) and then invokes the sign-in; a lead wait longer than 16 s re-runs the Off, no-Session and capacity guards and re-requires the 8 s lead once, within the rest of the 36 s gap since the last beat and never less than 16 s (#3184: a fixed 16 s after a ~10 s re-run tolerated only ~26 s steady gaps; `signInLeadGuardRecheck`, `signInLeadRecheckBudget`, `signInLeadRecheckHeartbeatWait`), and a second long wait refuses. Each wait is recorded as `{outcome, polls}` under the receipt's `*HeartbeatWait` keys (`signInLeadHeartbeatWait` is the 8 s one). A guard must stay fresh at the step it guards, so a P6 wait that polled more than once re-runs the activation recheck (HEAD, preview, queue) and the credential, Off and capacity gates; a new wait goes after its guards or re-runs them. A tick slower than 90 s (one 97 s gap at load 29) still refuses, and `start-run sign-in`'s own one-shot read is outside the card, so keep the host quiet from the press to P6. A press (never a preflight) first samples the pre-restart worker's beat and load1 for about 90 s after P1 (`P2 quiet_host`, receipt `record.quietHost`; the dashboard run page says "Checking host") and refuses `host not quiet` with nothing consumed on a gap over 25 s, two consecutive gaps over 22 s, any unreadable heartbeat or load1 sample, or load1 over 8 (#3189); the executor tests fake `sysctl` and move a virtual clock (`quietBeats`, `periodSeconds`) instead of sleeping.
- **Handed-off predecessor tmux (#3029 fix A).** `coordinator accept` runs its predecessor stop inside the agent sandbox, where tmux answers `unknown` (receipt `predecessor-stop-g<N>.json`, outcome `failed`), and the host classifier refuses a manual `tmux kill-session`; do not retry either. The same timer run stops it (`src/coordinator/predecessorStopTimer.ts`: immediate predecessor only, `handed_off`, stand-down recorded, exact `arcadia-coord-<role>-g<N>`, pane runs the recorded `--session-id`; deferred during a START press) and rewrites the receipt to `stopped` with `supersedes`; until then `coordinator relay-sessions` allows that exact session, so START's P2 tolerates it, but only while its receipt is missing or non-terminal (`failed`, `deferred`): a terminal or unreadable receipt holds it, and so does the end of the 30 min window after the accept (`PREDECESSOR_TOLERANCE_WINDOW_MS`; a missing or unreadable accept time holds at once), after which the timer pages once per generation (outbox episode key `[predecessor-tolerance-expired <project>/<role>/g<N>]`); a multi-pane session is never killed (`failed`; stop it by hand). Live only once a release with it is installed (above).

## A Rowan Off id came out as `.-...` and ended the day (rg -r is --replace)

keys: rowan-off, deactivate, request-id, DAY_ENDED_BY_OPERATOR, rg -r, replace, malformed request id, MALFORMED_REQUEST_ID

`rg -r` is `--replace`, not recursive: a command that fed it a pattern printed it as `^.-`, and that text was pasted as the Off request id (`.-plan3-pins-13-15-complete-20261115`). The day-grant check accepts only `rowan-off-<slug>` (`ROWAN_OFF_REQUEST`), so the day ended with `DAY_ENDED_BY_OPERATOR`. Rowan runs `arcadia production deactivate --rowan-off <slug>`, which composes the id; `--request-id` now refuses an id that does not start with a letter or digit (`MALFORMED_REQUEST_ID`). Never type the id by hand (2026-11-15).

## Reading a Codex worker's session (code mode, rollout files)

keys: codex, rollout, session view, checklist, update_plan, last output, code mode, exec cell, wait, import cycle, TDZ, Cannot access before initialization

The task session reads `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*-<thread>.jsonl` by its `response_item` lines (`src/loop/harness/codexTranscript.ts`); older days are `.jsonl.zst` and are not read (`zstdcat` them to look). Codex 0.17x workers run in code mode: one `exec` script per step calling `tools.exec_command(...)`; a long one answers "Script running with cell ID N" and its output comes through later `wait` calls on that cell. One user message carries AGENTS.md, `<environment_context>` and the brief as separate parts. Plans appear only as `tools.update_plan({...})` inside a script, and no Codex or Claude worker on this host kept one in 2026-12 (the row shows run time). Rollouts are large with few messages, so "last wrote" reads further back than 256 KB when the tail holds none. The session readers must not import `workers.ts` (cycle through `harness/claude.ts` → "Cannot access 'claudeHarness' before initialization"); the outcome parser is in `src/loop/outcome.ts`. New fixtures: `scripts/clean-session-fixture.mjs`, then check the output by eye for names and keys.
