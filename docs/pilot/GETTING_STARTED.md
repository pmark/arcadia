# Getting started with Arcadia (pilot)

Arcadia runs on your Mac and looks after your projects: you talk to a coordinator about each project, it starts Claude workers on real tasks in your repositories, and it pings your phone when something is done or needs you. Decisions happen in Arcadia's app, never in a notification.

This is a pilot. Expect rough edges, and please tell pmark about every one.

## What you need

- A Mac with Apple silicon (M1 or later).
- A **Claude Pro or Max** subscription. Workers run on your Claude plan; Arcadia refuses to run them on a pay-per-use API key, so nothing can surprise you with a bill.
- A GitHub account. Your projects should be GitHub repositories cloned on this Mac. If you have none, the installer can make you a private practice repository to try Arcadia on.
- An iPhone for notifications (optional, but it's the fun part).
- Optional: [Tailscale](https://tailscale.com) (free) to open the app from your phone. Use your own personal tailnet: any device your tailnet admits can reach the app.

## Install: one line

Open Terminal and paste:

```sh
curl -fsSL https://raw.githubusercontent.com/pmark/arcadia/beta/install.sh | bash
```

The install itself takes about three minutes, plus your answers. From pasting the line to your first merged pull request takes about 15 to 30 minutes, with no other commands to type ([the timed walkthrough](walkthroughs/2026-12-13-beta-install.md)). It asks a few things on the way:

1. **Tools.** It installs what is missing (mise, which pins Node; Claude Code; the GitHub CLI) into your home folder. Nothing needs your password, and nothing outside your home folder changes. If Apple's command line tools are missing, a window asks to install them first; then run the line again.
2. **Sign in.** Your browser opens once for Claude and once for GitHub.
3. **Your projects.** Drag a project's folder into the Terminal window and press Return. Repeat for each project, then press Return on an empty line when done. No projects on this Mac yet? Press Return straight away, and it offers to make a private repository, `arcadia-practice`, on your GitHub. It clones it to `~/Arcadia/practice`, so your first pull request has somewhere safe to land.
4. **Phone access.** If Tailscale is installed and signed in, it offers to make the app reachable from your phone. Any device your tailnet admits can reach it, so use a personal tailnet, not a shared one.
5. **Notifications.** Pick ntfy (recommended), Pushover, or not now. See below.
6. **Background service.** Arcadia starts now and at every login.

When it finishes, the app opens at <http://127.0.0.1:3031/>. Open a new Terminal window before typing `arcadia` or `arcadia-app` yourself: the window you installed from doesn't know where they are yet.

You can run the same line again at any time. It skips what is done and offers what is missing, for example after you install Tailscale.

## Notifications on your iPhone

**ntfy** (recommended, free, no account):

1. Install **ntfy** from the App Store.
2. The installer shows a private topic such as `arcadia-rT6krKZXbwRriKKhNxgeGw` and puts it on your clipboard (with Handoff on, your iPhone's clipboard too).
3. In ntfy, tap **+** (top right). In **Topic**, paste the topic. Leave **Use another server** off. Tap **Subscribe**, and allow notifications when iOS asks.
4. Press Return in Terminal; a test notification arrives.

Treat the topic like a password: anyone who knows it can read your pings. Each ping is one line, such as "Arcadia: 1 needs you in ios-app.", and tapping it opens the app (over Tailscale). The pings pass through the public ntfy.sh server; your code and conversations never do. (A self-hosted ntfy server doesn't avoid ntfy.sh on an iPhone: Apple's push still goes through it.)

**Pushover** (about $5 once): choose it in the installer and paste your Pushover user key and an application token (create one at <https://pushover.net/apps/build>, name it Arcadia). The installer keeps them in `~/.config/arcadia/secrets.env`, readable only by you, never in Arcadia's settings.

Change your mind later:

```sh
arcadia loop notify                 # what's on
arcadia loop notify ntfy on         # turn on ntfy (keeps your topic)
arcadia loop notify ntfy on --new-topic   # a fresh topic; subscribe again on the phone
arcadia loop notify pushover on    # after putting your Pushover keys in ~/.config/arcadia/secrets.env (chmod 600)
arcadia loop notify ntfy off
arcadia loop notify test            # send a test ping
```

## Your first ten minutes

1. Open <http://127.0.0.1:3031/>. The **Focus** page already has one step per project: "Get to know this project and suggest what to do next".
2. Press **Launch** on one. A worker (Clara, the technical writer) reads that repository in its own copy and opens a pull request adding `docs/INDEX.md`: what the project is, how to build and test it, and the three most valuable next steps. Arcadia reads that file first on every later task. Nothing lands on your main branch without you.
3. Meanwhile, choose **Projects**, then the project, and ask the coordinator something only your repository knows: "What does this project do, and what looks unfinished?" It reads your code (read-only) and answers.
4. When the worker finishes or needs a decision, your phone gets a ping. Open the card in the app and choose.
5. A pull request that waits on you shows as a floating "to merge" button. Every merge needs an independent code review of exactly that version first; Arcadia starts the review for you. You can also say "merge it" to the coordinator; it acts only on your own words.

More steps go on the board from a file: `arcadia loop board import <file.json>` (the format is in `docs/loop.md`, "Focus Board"). Ask pmark for a template if you'd like one.

## Contribute to someone else's project

You can point Arcadia at a public repository you don't own. In Terminal:

```sh
cd ~/Arcadia
gh repo fork OWNER/REPO --clone
arcadia loop register REPO ~/Arcadia/REPO --title "REPO"
```

Then ask its coordinator in the app for one task from the project's own list. The worker reads the project's contributing guide, does the task in your fork, and opens the pull request on the original repository. Read the pull request yourself: it is public and carries your name. The project's maintainers decide whether to merge it.

The work runs on this computer, on your own Claude plan. Nobody else gets your sign-in. A worker can run the project's code here, so only do this with projects you trust.

## Every day

```sh
arcadia-app status     # is it running, and where
arcadia-app logs       # what it's doing (Ctrl-C to stop watching)
arcadia-app restart    # restart; it picks up the latest beta on the way up
arcadia-app stop       # stop until the next login (arcadia-app start to bring it back)
```

Updates: you're on Arcadia's **beta** channel. pmark promotes a version to beta only after it has passed review and its checks on main, so you never get work in progress. The app looks for a new beta every hour and each time it starts. When there is one and no review or reply is running, it installs what changed, rebuilds and starts again, which takes it offline for a minute or two; workers keep going. If a new version fails to build, it goes back to the one that worked and skips that version. Updating means you run what pmark promotes, on your Mac, with your sign-ins; set `ARCADIA_AUTO_UPDATE=0` if you'd rather update by hand (`arcadia-app update`).

Your projects follow along: when your Arcadia has newer working rules for agents (the Arcadia Way), it opens one pull request in each project on GitHub, reviews it and asks you to merge it. It never merges those itself. Settings › Arcadia Way shows which projects are current and any that aren't getting updates. Set `ARCADIA_WAY_SYNC=0` to stop it.

Turn parts off in `~/.config/arcadia/app.env` (set a line to 0), then `arcadia-app restart`. `ARCADIA_AUTO_UPDATE=0` stops updates.

The **Loop** switch in the app stays off unless you turn it on. Off means Arcadia only starts work when you (or the coordinator, on your word) ask.

## If something goes wrong

- **"Spend check didn't pass" at the end of the install.** You're not signed in to a Claude subscription. Run `claude`, type `/login`, choose your Pro or Max account, then `arcadia spend check --provider claude --launch-env stripped` should say clear.
- **The app doesn't open.** `arcadia-app status`, then `arcadia-app logs` for the reason; `arcadia-app restart` after fixing it.
- **No notification arrives.** `arcadia loop notify test`. If it says sent, check the ntfy app is subscribed to exactly that topic and notifications are allowed in iOS Settings.
- **Tailscale wouldn't serve the port.** Turn on HTTPS certificates in the Tailscale admin console (DNS page), then run the install line again.
- **Anything else:** send pmark the last lines of `arcadia-app logs`.

## Where things are

| What | Where |
| --- | --- |
| Arcadia itself | `~/Arcadia/arcadia` |
| Your workspace (Arcadia's records, loop state, conversations) | `~/Arcadia/workspace` |
| The practice repository, if you made one | `~/Arcadia/practice` (and `arcadia-practice` on your GitHub) |
| App settings | `~/.config/arcadia/app.env` |
| Log | `~/Library/Logs/arcadia-app.log` |
| Background service | `~/Library/LaunchAgents/dev.arcadia.app.plist` |

## Uninstall

```sh
arcadia-app stop
rm ~/Library/LaunchAgents/dev.arcadia.app.plist ~/.local/bin/arcadia ~/.local/bin/arcadia-app
rm -rf ~/Arcadia/arcadia ~/.config/arcadia
```

That removes Arcadia itself. Your workspace, `~/Arcadia/workspace`, holds your conversations, cards and loop history: delete it too only if you don't want them (`rm -rf ~/Arcadia/workspace`). Don't delete `~/Arcadia` as a whole if you keep any project in it. Your project repositories are never touched. The practice repository stays on your GitHub until you delete it there. If you set up Tailscale access, also run `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --https=3031 off`.

## For pmark: releasing to beta

Pilot testers install from, and update from, the `beta` branch. It only moves when you promote a commit of `main` that has passed its checks:

```sh
scripts/pilot/promote-beta.sh --dry-run   # what would go out
scripts/pilot/promote-beta.sh             # promote main's head (or name a commit)
```

Before you send an invite, walk the commit you're promoting from a throwaway HOME. The walk installs it headless, times it and starts the app. It prints a record naming the commit, which must equal the one you promote ([what it covers, and what still needs a real clean account](walkthroughs/2026-12-13-beta-install.md)):

```sh
scripts/pilot/walk-install.sh <commit>    # needs the network; run it from your own Terminal, not a sandboxed agent
```

`promote-beta.sh` refuses a commit that isn't on `main`, that is missing a result for any of CI's required checks (lint, unit-1 to unit-4, dashboard, e2e), whose check runs aren't all success, skipped or neutral (skipped and neutral are jobs GitHub didn't need to run; pending, failed, cancelled and anything else refuse), whose commit statuses aren't all success, or that isn't a fast-forward of `beta`. To roll back, land a fix or revert on `main` and promote that.
