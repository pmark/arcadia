# Beta install walkthrough, 2026-12-13

Plan [release-the-operator-app-beta-and-aim-arcadia-at-shipped-work](../../plans/release-the-operator-app-beta-and-aim-arcadia-at-shipped-work.md),
Action `beta-installs-alone`. Walked by Ellis (loop worker, attempt att_12796f2f5d)
from a throwaway HOME: a headless stand-in for a clean macOS account.

## Commit tested

| Walk | Commit | Result |
| --- | --- | --- |
| 1 (before fixes) | `a6e648cb45d09116eb5085874d4b9f2b1d81fee4` (main) | Installed in 167 s; found the two problems below |
| 2 (after fixes) | `b092f273baae2b14be8ec2a65113ac074cd2ce8a` (this PR's first commit) | `scripts/pilot/walk-install.sh`: install 159 s, app answered 5 s later, first step `HELLO-BETA-1` ready; verdict pass |

**For `beta-release`:** neither commit is the one you'll promote. Before you
send the invite, walk the commit you're promoting and check that the record
names it:

```sh
scripts/pilot/walk-install.sh <the commit promote-beta.sh will push>
# prints {"commit":"<sha>", ..., "verdict":"pass"}; that sha must equal beta's
```

## The stand-in

`scripts/pilot/walk-install.sh` builds the stand-in for any commit. It uses:

- a fresh HOME with no Arcadia, mise, Node, Claude Code, GitHub CLI or
  Arcadia state, a bare PATH (`/usr/bin:/bin:/usr/sbin:/sbin`) and an empty
  environment (`env -i`);
- that commit served as the `beta` branch of a local copy, and its
  `install.sh` piped to `bash` the way the install line does
  (`curl -fsSL … | bash`);
- a throwaway test repository (`~/Projects/hello-beta`, one commit);
- the installer's unattended defaults: `ARCADIA_YES=1`, no sign-in,
  `ARCADIA_NOTIFY=none` and `ARCADIA_NO_SERVICE=1`. The launchd service would
  have gone into this login's own launchd, not the throwaway one's. The script
  starts `arcadia-app serve` itself as the service's stand-in.

Harness limits, not tester problems: a sandboxed agent session can't do the
walk. mise's TLS check fails there (OSStatus -26276), and so does binding a
port. So the walk ran outside the sandbox. macOS `mktemp` ignores `TMPDIR`,
so the script shims it into the throwaway folder.

## Timeline

Measured on the stand-in, then estimated for the steps only a real clean
account can do. Times are minutes from pasting the install line.

| Step | How long | Source | Outside help? |
| --- | --- | --- | --- |
| Apple's command line tools, if missing | 5 to 15 | estimate | No: a macOS window installs them, then the tester pastes the same line again |
| Tools, Arcadia, packages, web build, Claude Code, gh | 2.7 | **measured** (159 s and 167 s) | No |
| Sign in to Claude (browser) | about 1 | estimate | No |
| Sign in to GitHub (browser, one-time code) | about 1.5 | estimate | No |
| Project: drag a folder in, or accept the practice repository | under 0.5 | estimate | **Was yes** with no repository on the Mac; fixed (see below) |
| Workspace, project registered, Focus Board seeded | under 0.1 | **measured** | No |
| Tailscale (optional) and ntfy (optional) | about 2 | estimate | No |
| Background service starts, app answers | 0.1 | **measured** (5 s, with `arcadia-app serve` standing in for launchd) | No |
| Launch "Get to know this project": Clara opens a PR adding `docs/INDEX.md` | 2 to 4.5 | measured on Arcadia's own loop: Clara tasks n=4, median 3.2, slowest 4.5 | No |
| PR flow sweeps (every 10 minutes), Sage reviews, merge | up to 10 for the sweep, plus about 5 for review and merge | estimate | No |

**Total:** about 15 to 27 minutes from the install line to a first merged PR.
The worst case adds the 10-minute sweep wait and a missing command line tools
install, and is still under 30. Only the install leg is measured. The rest
still needs a real account, below.

## Messages and commands

- **Messages to the operator: 0.**
- **Terminal commands beyond the install line: 0** on the path walked. On the
  stand-in, `arcadia-app serve` stood in for launchd. When the command line
  tools are missing, the tester pastes the same install line a second time.
- Before this walk, a tester with no GitHub repository cloned on their Mac
  needed `gh repo create` and `git clone` (or GitHub's website) before
  Arcadia could do anything. That was a terminal command beyond the install
  line, and it's fixed below.

## Steps that needed outside help, and their fixes

1. **No repository to try it on.** Fixed in this PR. When no project is
   registered, the installer offers a private practice repository on the
   tester's GitHub (`arcadia-practice`, one README commit). It clones it to
   `~/Arcadia/practice` and registers it, so the first Launch has somewhere to
   open a pull request. It asks first. An unattended install makes it only
   with `ARCADIA_PRACTICE_REPO=1`. Tested in `tests/pilot-install.test.ts`.
2. **An unattended install opened the app to the tailnet without asking.**
   Fixed in this PR. Walk 1 found that with `ARCADIA_YES=1`, the Tailscale
   question took its default yes and ran `tailscale serve` for the app's port
   on this Mac's real tailnet. The walk reverted it at once
   (`tailscale serve --https=3931 off`). An unattended install now leaves
   phone access off unless `ARCADIA_TAILSCALE=1`. A tester at a terminal is
   still asked. Tested in `tests/pilot-install.test.ts`.

Open blockers: none found on the stand-in. The steps below are unconfirmed,
not blocked.

## Steps that still need a real clean macOS account to confirm

1. Apple's command line tools prompt on a Mac that lacks them, and the rerun.
2. `claude auth login` with a Pro or Max account in the browser, then the
   installer's spend check reading "clear". On the stand-in, with no sign-in,
   it reads `risk (not_subscription_auth)`, and Launch refuses with the same
   reason, as it should.
3. `gh auth login --web` and `gh auth setup-git`, then the practice repository
   offer creating and cloning `arcadia-practice`.
4. The launchd service (`~/Library/LaunchAgents/dev.arcadia.app.plist`)
   starting at once and at login, and the app opening in the browser.
5. Launch on the first step: the worker runs on the tester's Claude plan,
   pushes a branch and opens the PR.
6. The PR flow's review and the merge, and the time from PR to merge
   (including the up-to-10-minute sweep).
7. ntfy subscription and the test ping, and Tailscale serve on the tester's
   own tailnet (both optional).

## Seen but not fixed (small)

- Every `arcadia` command an installed tester types prints
  `arcadia: main is not checked out in any worktree; running from beta.` and
  pnpm's `$ mise exec -- node …` line. These are harmless, but they read like
  errors. The launcher could stay quiet when the checkout is on the release
  channel.
