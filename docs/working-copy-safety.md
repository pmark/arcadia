# Working-Copy Safety

Arcadia treats the repository as the recovery source of truth for coding work.
Agent conversation state is useful context, but work is not preserved until Git
can name it and a remote can recover it.

## The safety states

| Preservation | Meaning | Required response |
| --- | --- | --- |
| `UNSAVED` | Modified, staged, or untracked files exist only in one working copy. | Review the scope, create a branch if necessary, commit intentionally, and push. |
| `LOCAL ONLY` | One or more commits are not present on the upstream branch, or an unmerged branch has no upstream. | Push the branch and open a draft PR. |
| `PUSHED` | The remote can recover the commits. Arcadia reports whether an open PR was found or PR state is unknown. | Open a draft PR when none exists. |
| `IN PR` | A pull request records the branch, purpose, and delivery state. | Validate, review, and merge or close deliberately. |
| `LANDED` | No unique or uncommitted work remains. | Nothing required to preserve it — but see "Retiring safely landed work" below; `LANDED` state that nobody clears is exactly what accumulated into 15 worktrees and 54 branches before `arcadia tidy` existed. |

Delivery is reported separately. A branch can be safely preserved in a draft PR
while still being blocked, failing Validation, or far from merge-ready.

## Daily check

Run the read-only monitor whenever the Morning Packet reports an exception:

```sh
pnpm arcadia work monitor
pnpm arcadia work monitor --json
```

The command starts from every active Project's configured repository path. It
finds linked Git worktrees, dirty files, detached work, unpushed commits,
unmerged local branches, remote branches, and pull requests. It does not fetch,
checkout, stage, commit, push, open a PR, or change repository state. Use
`--no-pull-requests` when offline or when only local Git evidence is wanted.

## Retiring safely landed work

`work monitor` answers one question: is anything at risk of being lost? It
deliberately says nothing about the opposite failure — a worktree or branch
whose work is entirely safe, already on the base branch, and simply never
retired. Left alone, `LANDED` state accumulates silently, because nothing in
the preservation model above has any reason to flag it. That accumulation is
not hypothetical: this repository reached 15 worktrees and 54 local branches
before anyone noticed, and two of the branches that looked most alarming when
finally reviewed — reported as "the only copy" of their work — turned out to
be stale content that would have *damaged* `main` if merged, not work at risk
of being lost. The report itself was the problem.

`arcadia tidy` is the counterpart tool. Run it from any repository:

```sh
arcadia tidy              # dry run; nothing is changed
arcadia tidy --apply      # retires exactly what the dry run listed
```

Apply requires a resolved Arcadia workspace. `tidy` protects every worktree
named by a live `prepared` or `running` Session lease and every unexpired
24-hour handoff reservation written by `arcadia go --apply`. It rechecks those
records and Git state while holding the same immediate database interlock used
to create reservations, so two applies serialize and a stale pre-lock read
cannot authorize removal. A preview that cannot inspect the workspace says so;
`--apply` refuses in that state.

Its Git removal rule is: **nothing is removed unless every branch change is
still present on the base branch and its working tree is clean.** A branch
whose commits are all ancestors of base has no commits of its own to lose;
rewritten-history proofs receive the extra checks below.

Proving "already reachable" takes three checks, run in order, each catching
what the others miss:

1. **Ancestry** — the ordinary case: the branch's commits are literal
   ancestors of the base branch.
2. **Patch equivalence** (`git cherry`) — catches cherry-picks, rebases, and
   amended commits, then reverse-checks the branch's cumulative diff against a
   temporary index loaded from the current base. This prevents an old
   apply-then-revert from being mistaken for content that is still present.
   Local, offline, no credentials.
3. **Verified pull-request merge** — checks GitHub for a merged pull request on
   the branch and verifies *that commit's* ancestry, not merely GitHub's
   "merged" label. This is what catches a squash or rebase merge, which
   rewrites history the same way a manual rebase does.
4. **Squash match** — the offline counterpart of 3: the branch's cumulative
   diff since it left the base has the same `git patch-id --stable` as one
   non-merge commit on the base from the last 120 days (read once per run),
   and the same reverse-apply check as 2 confirms it is still present.

A branch is only reported unmerged once all four decline it. An unmerged
branch with no worktree is then archived, never deleted, once untouched 30 days
(7 once its remote branch is gone or a pull request from it merged): its ref
moves under `refs/arcadia/tidy/` with every commit, and `tidy undo` restores it.
A detached
worktree is retired on ancestry, on an exact merged pull-request head, or on
the squash match.

`tidy --apply` never deletes on its own verdict: it quarantines. The files of a
quarantined worktree are deleted only by `tidy purge` (or the daily
`tidy projects --apply`) once the run is 14 days old, and its commit stays
pinned under `refs/arcadia/tidy/` so `tidy undo` re-creates the worktree at it.
`tidy purge` and the applied `tidy projects` (not a direct `tidy --apply`)
also delete rebuildable folders (`node_modules`, framework caches) from a
quarantined worktree at once, unless the commit tracks files there. After the
retention (14 days by default; `--quarantine-days` changes it), an archived ref
whose content the freshly fetched base branch already has (or that landed on it
as one squashed commit, even if later edited) is dropped, and
`tidy undo` no longer restores it; its tip is logged first in
`arcadia-tidy/dropped.jsonl` under the common Git directory
(`git rev-parse --git-common-dir`), so `git branch <name> <tip>` brings it back
while git still has the objects. With an unfetched base nothing is dropped.
Archived branches still holding work are listed each run, never dropped.
The Operator app runs `tidy projects --if-due --apply` daily for every project
and sooner after new merges reach a checkout (`ARCADIA_TIDY_DAILY=0` turns it
off). Before comparing
anything, `tidy` fetches `origin` by default — every worktree in a repository
shares one set of refs, so a base branch nobody has pulled in recently makes
every worktree's ancestry check stale at once, with nothing to indicate it.
That staleness is what produced this repository's false alarms in the first
place.

When git's own `branch -d` refuses a branch this process has already proven
safe — which happens for squash/rebase merges and for any branch whose remote
counterpart still exists, since git compares against the upstream rather than
the base — `tidy` writes a non-overwriting
`archive/tidy/<full-commit-sha>` tag, then deletes the branch only if its ref
still equals that exact SHA. Branch-name collisions and branch reuse therefore
cannot overwrite an earlier archive, and a concurrent new commit prevents the
delete. The restore command is printed. Push those tags and the commit is
recoverable by name from any clone, independent of the branch that pointed to
it.

`arcadia go` reports a local-only count of extra worktrees and already-merged
branches at the end of every run, pointing at `tidy` when there is anything to
clear. No fetch, no GitHub call — it costs nothing at the session boundary
where it runs, and its only job is to make sure this state is never silently
invisible again.

See `START_HERE.md`'s "Working across many projects without losing the
thread" for the operator-facing walkthrough, including every flag.

## Preserving a candidate through the host controller

A coding agent runs inside a sandbox that protects the Git common directory, so
it cannot commit, push, or open a pull request itself. Rather than make `.git`
writable or escalate approvals per session, the host controller's
`arcadia-preserve-broker` executable preserves the completed candidate from
outside the sandbox. It stages exactly the one registered candidate worktree
into a single recoverable commit on its agent-owned branch, binding the exact
worktree, branch, base revision, Action, packet, policy epoch, staged-tree
fingerprint, and validation into a receipt keyed by request id. A lost response
or a rerun returns that same receipt — the commit carries the request id as a
trailer, so a crash between committing and recording the receipt is recovered by
finding the existing commit instead of creating a second one.

Manual Go handoffs use the same protected capture, validation and commit path.
Their authority identity is an immutable host-owned reservation binding, not a
fabricated managed Session or planning approval. The binding freezes the current
Action, configured objective checks and exact Git identities; every preservation
rechecks them. Manual receipts say `authorityKind: manual_handoff`; their legacy
`packetSha256` field contains the binding fingerprint and their policy epoch and
revision are zero, meaning no production policy is claimed. Manual preservation
is always LOCAL ONLY. No managed-production grant is inferred from ordinary Go.

Preservation never writes the candidate's own index before its commit exists.
Snapshots use a scratch index under the Git common directory, so a refusal or
failure at any stage before the commit leaves the candidate's index bytes,
`git status` and lock files exactly as they were. Only after the preservation
commit is durable on the branch (or found again by its trailer, or replayed)
does the host point the real index at the preserved tree, so a successful
preservation ends with a clean status. If a killed earlier sync left the
candidate's `index.lock` behind, the host removes it only when it is a regular
file older than five minutes, no Git process is running in the candidate
worktree, and a fail-closed probe (`/proc/<pid>/fd` on Linux, matched by
device and inode rather than path so a bind mount cannot hide a holder; `lsof`
elsewhere) finds no process holding the lock file open; age alone never
suffices. The held-open probe covers only Git's own brief lock write and
non-Git holders: a `git commit` waiting on an editor has already closed its
lock, so that lock is protected only by the Git-process-in-the-candidate probe,
never by age or the held-open probe. Immediately before removal the host
`lstat`s the lock again and keeps it if its inode or mtime changed while the
probes ran (another preservation's fresh lock, `liveness: changed`). A
fresher lock, one a running Git process (such as `git commit` waiting on an
editor) may own, one a process holds open, or one whose liveness or holders
could not be checked, is kept and the attempt refuses with its own code,
`PRESERVATION_INDEX_LOCKED` (exit 1, `retryable: true`, `reason:
index_locked`, naming the lock path, its age, `liveness` and any
`holderPids` or `livenessError`, and any `lsof` stderr warning as
`holderProbeWarning`). A lock path that is not a regular file (a
directory, or a symlink, dangling or not) is never removed or followed: it
refuses as `PRESERVATION_INDEX_LOCKED` with `reason: index_lock_malformed`
(`retryable: false`, naming `lockKind`) until an operator removes it.
Index-lock refusals are not timeouts: they never count against the timeout
budget below, they count on their own ten-attempt identical limit, neither
resets the other, and their remedies never suggest tuning the timeout.

Every Git call on the preservation, binding and validation path (snapshot,
check-definition binding, materialization, ancestry and merge checks, commit,
index sync and push) and the three `gh` calls that find, edit or create the
draft pull request (`gh pr view`, `gh pr edit`, `gh pr create`) are bounded per
call. The bound defaults to 90000 ms. `ARCADIA_PRESERVATION_GIT_TIMEOUT_MS` on
the host overrides it with a positive integer number of milliseconds, capped at
120000 so that one heartbeat interval plus one maximal call stays below the
150-second stage watchdog; any other value is ignored. Each bounded call
reports progress as it starts, so a run of slow but successful calls never
looks idle to that watchdog.

A call that exceeds its bound fails with the retryable
`PRESERVATION_GIT_TIMEOUT` receipt (`retryable: true`, `reason: timeout`): its
details name the command, Git subcommand, arguments, working directory,
timeout, stage and remedy, and the remedy says whether the commit can already
exist. A timeout is never reported as a missing base, a rewritten base, a
missing preservation commit, a missing pull request or a refused candidate. It
does not count against the identical-refusal budget; instead ten identical
timeouts in a row stop automatic retries with a non-retryable refusal until an
operator resolves the cause, and a successful preservation clears that count.
The CLI broker and the managed-production tick's terminal-exit handoff share
that one budget per Session id, so a success on either path clears it; the
managed tick runs this only once the worker is restarted by the separately
authorized host-services recovery.
Retrying is otherwise safe: the same launcher derives the same request id, so a
timeout before the commit retries from scratch with nothing committed, and a
commit already made is recovered by its trailer rather than duplicated. A timed
out `gh pr create` or `gh pr edit` may already have taken effect remotely, so
its remedy says to check for an existing pull request before retrying. A failed
attempt's journal (`<nonce>.attempt.json` with its `.events.jsonl` and
`.result.json` siblings) is evidence only; it holds no claim, and the claim is
released when the attempt ends, so it never blocks the retry. These behaviors
reach the installed launchers only after the separate, reviewed **Reinstall the
protected go broker** `/runs` action.

Remote preservation is gated. Only when the standing production policy's scope
explicitly sets `remotePreservation` does the controller push the branch and
create or update its draft pull request (with the required operator QA plan).
Otherwise, and whenever no remote is reachable, the commit is retained locally
and reported as `LOCAL ONLY` with the exact push-and-open-a-draft-PR retry
action — never as work recoverable from another machine. Merge, deployment,
publication, credential expansion, and messaging remain separate gates.

## Start-session rule

A candidate worktree has at most one live coding-agent execution. Do not start
agent code changes on `main`, and never point two live coding sessions at the
same working directory. A session title is not an isolation boundary; a
worktree is.

Separate, fresh candidate worktrees may progress concurrently when they serve
separate tasks. Coordinate before touching the same source file; keep the
primary checkout out of ordinary agent edits; and serialize shared-governance
writers, main integration, and host-controller operations. Concurrency grants
no additional spend, capacity, claim, installation, or approval authority.

Sequential sessions for the same governed Action may continue in that Action's
candidate worktree and branch once the previous session is proven terminal and
the repository lease is handed over (Decision 0051). Arcadia prepares, resumes,
preserves and retires candidates on the host; the agent never creates, moves or
repairs worktrees itself. An accepted Action's successor gets a fresh candidate
from the governed base.

Before editing:

1. Run the monitor.
2. Confirm the intended working directory is clean or contains only the work
   explicitly assigned to this session.
3. Create a dedicated branch/worktree from the current remote default branch.
4. Record the Project, branch, and intended module in the session title or Run.

## Stop-session rule

A coding session may stop only in one of these states:

- The work is merged.
- The branch is pushed and represented by a draft or ready PR.
- The operator has explicitly chosen a local-only exception, and the final
  report names the exact repository, worktree, branch, dirty paths, and recovery
  action.

Never silently leave dirty files on `main` or a detached HEAD.

Settling an Agent Ask (`arcadia agent-ask settle --apply`) is a second,
easy-to-miss way to land in `LOCAL ONLY` state on a branch nobody was actively
committing to — it writes and commits the managed documents its effects
describe, but by design never pushes them. See the indexed [Agent Ask publication procedure](agent-guidance/agent-asks.md#settling-commits-locally-and-never-pushes)
for why, and publish through the authorized candidate/PR or operator handoff before this rule
lets the session stop.

## Recovery playbook

When the monitor finds vulnerable work, preserve before reconciling:

1. Stop every session writing to the same working directory.
2. Inspect `git status`, changed paths, and the last commits. Do not clean or
   reset anything.
3. If detached or on the default branch, create a clearly named recovery branch
   without changing the files.
4. Check for credentials, generated binaries, unrelated files, and overlapping
   features before staging.
5. Commit the understood scope. If the scope is mixed, say so in the commit and
   draft PR instead of pretending it is ready.
6. Push immediately and open a draft recovery PR.
7. Validate on that branch.
8. Replay coherent commits onto current `main` in a fresh worktree. Resolve
   conflicts there, never in the only preserved copy.
9. Merge only after the recovered behavior and current behavior both pass their
   Validation.

Automatic WIP commits are intentionally deferred. Reconsider them only when a
second overnight `UNSAVED` incident occurs after this monitor is in normal use,
and only after a repository-specific secret scan and generated-file policy are
configured.
