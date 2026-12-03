# Relay practice run (disposable HOME, fake tmux)

The "passing practice run in a disposable HOME against a fake tmux" that PRs #3239 (resume prompt names the
handoffs directory), #3240 (acceptance watchdog) and #3248 (relay launch expiry 30 to 90 days) need before they merge
and install. One command, deterministic, no network, no spend.

## Run it

Check out the PR head somewhere (a worktree, `gh pr checkout`, or `git archive` plus a `node_modules` link) and run
`node scripts/bridge-worktree-deps.mjs` in it. Then, from any checkout that has this directory:

```sh
node --import ./node_modules/tsx/dist/loader.mjs tests/rehearsals/relay-practice/run.ts \
  --source <path to the PR-head checkout> --expect <features>
```

(`pnpm exec tsx tests/rehearsals/relay-practice/run.ts ...` is equivalent outside an agent sandbox; the tsx CLI opens an
IPC socket that a sandboxed shell refuses, so the command above uses the loader.)

| PR | `--expect` |
|---|---|
| #3239 handoffs path | `handoffs` |
| #3240 watchdog | `watchdog` |
| #3248 expiry | `expiry90` |
| combined head | `handoffs,watchdog,expiry90` |

`--expect` names the changes the head must show; a named change that is absent or wrong FAILS the run. **Always pass
`--expect` for the PR under test.** Without it, a change the source lacks is reported as `SKIP` with the reason, the run
prints `PASS (n skipped: ...)`, and the receipt has `ok: true`, `complete: false` and a `skipped` list; that is not a
clean pass. `--require-complete` exits non-zero when anything was skipped. `--keep` keeps the disposable root (path in
the receipt `kept` field) for inspection; without it the root is removed on every path.

Exit code 0: every step passed or skipped. Exit 1: any failed step, a refusal, or a driver crash. Exit 2: bad arguments.

## What it does

It creates a temporary root under the OS temp directory with its own `HOME`, `TMPDIR`, Arcadia workspace, a fake `tmux`
and fake `claude` first on `PATH` (`fake-tmux.mjs`, `tests/fixtures/coordinator-relay/fake-claude.mjs`), and tripwires
for `gh`, `curl`, `wget` and `ssh`. It then runs the SOURCE checkout's own code (`src/coordinator/relay.ts`, the real
`systemTmux` adapter, the watchdog's real `systemAcceptanceWatchTmux`) with that environment:

1. `preflight`: `tmux` on PATH is the fake; HOME is inside the root.
2. `launch`: `renewCoordinator`; has-session then new-session; the fake claude receives the exact prompt, custody
   variables, `--permission-mode auto`, no bypass flag; delivery proof read back from the transcript.
3. `accept-timeline`: verify, predecessor stand-down, accept; the successor is the custodian.
4. `stalled-launch`: tmux creates the session but claude never starts; both attempts fail, one ping, custody stays,
   each stalled session is killed by exact name.
5. `watchdog-unaccepted`, `watchdog-dialog` (when the source has `acceptanceWatchdog.ts`): a page exactly at 10
   minutes; an unanswered "Allow this read outside the working directories?" pane pages once after two sightings 60 s
   apart, names the prompt, and tmux only ever saw `has-session` and `capture-pane` (never `send-keys`).
6. `expiry-90-days` (`--expect expiry90`): the source's `readRelayDecision` with an injected Decision dated
   2026-11-07: in force at day 60 and day 90, expired 1 ms later.
7. `handoffs-path` (`--expect handoffs`): the prompt names the coordinator's `handoffs/` directory and launch created it.
8. `containment`: zero tripwire calls; no tmux command outside launch and read.

## Receipt

Readable lines, then one JSON line as the last output line:

```json
{"schema":"relay-practice-receipt/1","ok":true,"source":{"path":"...","head":"<sha or null>"},"expect":["watchdog"],
 "complete":true,"skipped":[],
 "steps":[{"id":"launch","status":"pass|fail|skip","detail":"..."}],"observed":{"relayExpiryDays":30,...},
 "authority":"A pass is evidence for one head only. ...","kept":"<root, only with --keep>"}
```

A refusal has `ok:false`, a `refusal` message and no steps.

## Containment, as enforced

- `guard.ts` resolves symlinks and refuses (before creating anything) a root, HOME or workspace that is the real home
  directory, contains it, names a live workspace (`martianrover`, `.arcadia-workspace`, any letter case), is outside
  the OS temp directory or the disposable root, already exists and is not empty, or overlaps the source checkout. It
  also refuses a temp directory that is `/` or contains the real HOME. Paths compare case-insensitively on macOS.
  `--home` and `--root` exist so this refusal can be tested and used; they must still pass the guard.
- The child environment is a whitelist (HOME, TMPDIR, PATH, proxies pointing at a closed local port): no token, key
  or provider variable passes. `git` config is nulled. The relay's sign-in, capacity, decision and worktree
  dependencies are injected stand-ins, so no code path used calls `gh`, `git fetch` or a provider.
- This is environment-level containment (whitelisted environment, PATH shadows, disposable roots, proxies at a closed
  port with `NODE_USE_ENV_PROXY=1`), not OS-level enforcement. A process that calls an absolute path such as
  `/usr/bin/curl`, or opens a socket itself, is not intercepted.
- The fake tmux never executes a real tmux, and exits 2 on any command outside the launch and read set. Its launcher is bounded (60 s, process group killed).

## What a pass proves, and does not

Proves: for that exact head, the relay's launch, delivery check, accept timeline, stalled-launch failure and
(where present) the watchdog's pages behave as specified against a scripted tmux and claude, and the changed behaviour
(handoffs prompt, 90-day window) is observable.

Does NOT prove: anything about the real tmux, the real `claude` CLI, real transcripts, Claude Code's real dialog
wording, the live Decision file, a real worktree or `git fetch`, or the installed release. It does not replace
independent review, required checks, or the "real launch proof" in
`docs/agent-guidance/coordinator-handoff-design.md`. **It grants no merge, install, deployment or START authority.**
The receipt is evidence for the Plan's gate, nothing more. A push to the head makes it stale; run it again.

Tests of the runner itself: `pnpm vitest run tests/rehearsals/relay-practice --testTimeout 240000`.
