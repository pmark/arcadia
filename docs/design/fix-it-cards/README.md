---
title: Fix-it cards for broken setup
status: design for the operator's review, 2026-12-14
description: When Claude sign-in, the GitHub token, ntfy or the tailnet breaks, one card says what broke and what it blocks, gives one button, one Settings link or one copyable step, and closes itself once its check passes.
---

# Fix-it cards for broken setup

**Status:** design for the operator's review, 2026-12-14. Nothing here is built yet; §2 lists what exists underneath. It grants no authority and changes no gate. Designed by Iris for the plan "Fix-it cards for broken setup" (module `fix-it-cards`), at quick depth: no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md) (§3 status vocabulary, §5 show don't tell, §6.4 decisions, §6.5 attention), [UX-VISION.md](../UX-VISION.md), the amber rule in [calm](../calm/README.md) §3.1 and the row links in [settings](../settings/README.md) §5. Sketch: [prototypes/fix-it-cards.html](../prototypes/fix-it-cards.html) (a 1280 px laptop frame with all four cards and the closed state, and a 360 px phone frame with Focus as it looks when two setups are broken). Screenshots (light and dark) are in the workspace asset store, not git: `asset:arcadia/design/fix-it-cards/laptop-cards-{light,dark}.png` (every card and the closed state) and `asset:arcadia/design/fix-it-cards/phone-focus-{light,dark}.png`.

**The plan's bar, word for word:** "Known setup failures (Claude sign-in, GitHub token, ntfy, tailnet) each raise one fix-it card." "Each card names what broke, what it blocks, and one button, link to the right Settings row, or one copyable step." "A card closes itself when its check passes." This task's bar: "A design shows the card for each listed failure, with its one action."

## 1. The design in one sentence

**A fix-it card is a Card with no options: a crimson ✕ and what broke as its title, a row of violet ■ chips for what it blocks, exactly one action (a button, a Settings link or a copyable step, chosen by who can safely do the fix), and a quiet footer naming the check that will close it.**

```
 ┃ FIX-IT · SETUP                                   ✕ failed
 ┃ Claude is signed out
 ┃ Blocks  ■ every worker   ■ the coordinator   ■ 3 rooms stopped
 ┃
 ┃ On your Mac, in Terminal:
 ┃ ┌────────────────────────────────────────────┬────────┐
 ┃ │ claude auth login                          │  Copy  │
 ┃ └────────────────────────────────────────────┴────────┘
 ┃ ◌ Closes itself when `claude auth status` passes · checked 9:12 AM
 ┃                                                     Details ›
 ┗ amber 4 px edge: only you can fix it
```

## 2. What exists today

Audit at `db9eb7138`.

| Failure | Where it is noticed now | What the operator sees now |
|---|---|---|
| Claude sign-in | `install.sh` step 2 (`claude auth status`); the spend rail's sign-in probes (`rails.ts` `spendCheckWith`, `spendRefusalMessage`) refuse every launch | A rail reason string on the board ("Spend check didn't pass…") and, in GETTING_STARTED, "run `claude`, type `/login`" |
| GitHub token | `install.sh` step 2 (`gh auth status`); `github.ts` rejects with gh's own words ("Bad credentials", 401) | gh's words, one line on the board; merges and the PR reader stop quietly |
| ntfy | `push.ts` `ntfyBackend` throws ("ntfy is on but has no topic…", "<server> answered 401…"); `notify.ts` sends | Nothing in the app: the ping just doesn't arrive |
| Tailnet | `install.sh` `setup_tailscale` (signed out, `serve` refused, HTTPS off) | Nothing in the app; the phone can't open the link in a ping |

Already built and reused: `DecisionCardView` (the card frame, the amber edge, sealing), `CopyBlock` (mono text with one Copy button and a select fallback), `StatusGlyph`, the Settings row links (`settingsHref`, designed in [settings](../settings/README.md) §5.2) and `notify.ts` (pings with dedup).

## 3. Choices made

### 3.1 What a fix-it card is

| Option | Verdict | Why |
|---|---|---|
| A. A `failed` card with options (Retry / Set aside) | rejected | Retry can't fix a sign-out, and Set aside hides a fault that stops every room. Options imply the operator is choosing; here he is doing |
| B. A banner across the top (`elevation.alert`) | rejected | Banners are for Stop and urgent (DESIGN.md §6.5). A signed-out GitHub is not an emergency, and four banners would stack |
| C. **A new card kind, `fix-it`: no options, one `action`, one `check`, closed by Arcadia when the check passes** | **chosen** | It sits where every ask sits (Focus, the overlay, voice) and seals the way every card seals, so nothing new is learned. Only Arcadia answers it, and only by its check passing |

The card is keyed by its check (`fixit:claude-signin`, `fixit:github-token`, `fixit:ntfy`, `fixit:tailnet`). While one is open, a failing check updates it (cause, "checked at") and never raises a second. After it closes, a new failure raises a new card, so the history shows each outage.

### 3.2 Which of the three actions, per failure

The rule: **a button only when Arcadia can do the fix itself without a secret or a new exposure; a Settings link when the fix is a value Arcadia keeps; a copyable step when only the operator may do it (a sign-in, or opening the Mac to the tailnet).** Sign-ins are `always-ask` in `plain.ts`, and Arcadia never sees the password, so neither sign-in is a button.

| Failure | Cause the check reports | What broke (title) | What it blocks (chips) | The one action | Kind |
|---|---|---|---|---|---|
| **Claude sign-in** | `claude auth status` fails, or the spend rail names a sign-in | Claude is signed out | every worker · the coordinator · N rooms stopped | On your Mac, in Terminal: `claude auth login` | copyable step |
| **GitHub token** | `gh auth status` fails, or gh answers 401 "Bad credentials" | GitHub sign-in has expired | new pull requests · merges · N PRs waiting to merge | On your Mac, in Terminal: `gh auth login --web && gh auth setup-git` | copyable step |
| **ntfy** | the last send failed (no topic, server refused, token missing or refused) | Pings to your phone aren't arriving | pings to your phone · N cards you weren't told about | **Fix ntfy ›** to `#/settings/push/ntfy`, where the topic, the key state and **Send a test** are | Settings link |
| **Tailnet**, signed out | `tailscale status` has no online Self | Tailscale is signed out on this Mac | the app on your phone · links in pings | **Open Tailscale** (the host runs `open -a Tailscale`; the operator signs in himself) | button |
| **Tailnet**, not serving | Tailscale is online but `serve` doesn't list the app's port | Your phone can't reach the app | the app on your phone · links in pings | On your Mac, in Terminal: `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=3031 http://127.0.0.1:3031` | copyable step |
| **Tailnet**, HTTPS off | `serve` refused with HTTPS certificates off | Your tailnet has HTTPS turned off | the app on your phone · links in pings | **Turn on HTTPS ›**, opening the Tailscale admin console's DNS page | link (outside) |

The tailnet is one card whose cause picks its one action; the card never shows two. Opening the app to the tailnet stays a person's own step (the installer's rule), so "not serving" is copyable, never a button. The port and paths are filled from the host's own config, not the sketch's `3031`.

"N rooms stopped" and "N PRs waiting" are counts from the board at the time of the check, drawn as chips so the cost of the fault is a shape and a number, not a paragraph (DESIGN.md §5).

### 3.3 Where it shows and how loud it is

| Option | Verdict | Why |
|---|---|---|
| A. Amber for every fix-it card | **chosen** | Only the operator can fix any of them, which is calm's own test for amber (§3.1: "only the operator can move this, now"). The ✕ inside says what it is; the amber edge says it's his (calm rule 3) |
| B. Amber only for the two that stop work, crimson notice for ntfy and tailnet | rejected | A quiet ntfy failure is exactly the one he'd never see: the channel that would tell him is the broken one |

`needsYouNow` gains one clause, so the badge, weather, Zen and brief still read one number:

```ts
export const needsYouNow = (c: DecisionCard) =>
  c.answer === null && (c.options.length > 0 || c.kind === "fix-it");
```

**The action's button** uses the card-answer fill (`intent.neutral`, the app's `.btn-answer`), never the brand accent (DESIGN.md §4).

**Order, and one at a time.** At most one thing calls at a time (DESIGN.md §6.5). Open fix-it cards sort by what they block: Claude, GitHub, tailnet, ntfy. Focus shows the first in full; the rest sit under it as one-line rows ("✕ Pings to your phone aren't arriving ›"), each opening its card. A fix-it card sorts above ordinary asks, because while Claude is signed out no answer can start anything.

**Pings.** A fix-it card pings once when raised, through the normal digest rules, with two exceptions that follow from what broke:

- The **ntfy** card doesn't ping through ntfy. It goes to any other channel that is on (Discord, Pushover) and otherwise waits on Focus.
- The **tailnet** card's ping says "Open Arcadia on your Mac" and carries no link, because the link is what's broken.

### 3.4 How it closes itself

1. Each card names its check in the footer, in plain words with the exact command behind **Details**: "Closes itself when Claude says you're signed in."
2. Arcadia runs the check at every loop tick while the card is open, and again at once when the app comes back into view (`visibilitychange`), so after running the step and switching back the card closes within a moment, with no "Check now" button to press.
3. When the check passes, Arcadia seals the card (`answer.by = "arcadia"`, `optionId = "fixed"`): the ✕ becomes the green `done` circle, the title becomes "Fixed: Claude is signed in", the amber edge goes, and a line says what resumed ("Work resumed in 3 rooms"). It stays for `motion.duration.arrival`, then leaves Focus; the room's history keeps it.
4. Under reduced motion the change is one cross-fade. Voice, if on, says "Claude is signed in again. Work resumed."
5. A check that hasn't run yet is never shown as passing: until the first result the footer shows the `unknown` diamond ("Not checked yet").

### 3.5 Details, behind the fold

**Details ›** opens: the check's exact command and its last output (gh's words, the spend guard's sentence), first seen and last checked times, and, for a copyable step, why it isn't a button ("Arcadia never sees your password"). Nothing in Details is needed to fix it.

## 4. The cards

Shown in the sketch, light and dark, in this order. Text is the card's whole on-screen text; the action is the only control besides Details.

| # | Title | Blocks | Action | Footer |
|---|---|---|---|---|
| 1 | Claude is signed out | ■ every worker · ■ the coordinator · ■ 3 rooms stopped | "On your Mac, in Terminal:" `claude auth login` **Copy** | ◌ Closes itself when Claude says you're signed in · checked 9:12 AM |
| 2 | GitHub sign-in has expired | ■ new pull requests · ■ merges · ■ 2 PRs waiting | "On your Mac, in Terminal:" `gh auth login --web && gh auth setup-git` **Copy** | ◌ Closes itself when GitHub accepts the sign-in · checked 9:12 AM |
| 3 | Pings to your phone aren't arriving | ■ pings to your phone · ■ 4 cards you weren't told about | **Fix ntfy ›** (to Settings › Push channels › ntfy) | ◌ Closes itself when a ping goes through · last try 8:47 AM: "ntfy.sh answered 403" |
| 4 | Your phone can't reach the app | ■ the app on your phone · ■ links in pings | "On your Mac, in Terminal:" the `tailscale serve` line **Copy** | ◌ Closes itself when the phone address answers · checked 9:12 AM |
| 4b | Tailscale is signed out on this Mac | as 4 | **Open Tailscale** | as 4 |
| ✓ | Fixed: Claude is signed in | — | — | ● Work resumed in 3 rooms · 9:14 AM |

## 5. Accessibility and voice

- The card is a `region` named by its title. Its accessible description is the whole card in one sentence: "Fix-it. Claude is signed out. Blocks every worker, the coordinator and 3 rooms. On your Mac, in Terminal, run: claude auth login. Closes itself when Claude says you're signed in."
- Chips are a list; each chip's name includes "blocked", so the violet square never stands alone.
- The copy button is 44 px and says "Copy claude auth login"; where the clipboard is out of reach (plain http from the phone) `CopyBlock` selects the text instead.
- Voice reads the sentence above and, for a copyable step, offers "Say *copy it* and I'll put it on the clipboard." A voice "done" doesn't close the card; only the check does, and voice says so: "I'll close it when the check passes."
- Closing announces politely; it never steals focus.

## 6. Build slices

1. **The card kind and the Claude card.** `CardKind` gains `fix-it` with `action: { kind: "copy" | "button" | "settings" | "link"; … }` and `check: { id; plain; command }`; `needsYouNow` gains its clause; the spend rail's sign-in refusal raises `fixit:claude-signin`; the tick re-runs `claude auth status` while it is open and seals it on a pass. Proof: sign out in a scratch HOME, see one card, sign in, see it close.
2. **GitHub.** `gh auth status` and a 401 from `github.ts` raise `fixit:github-token`.
3. **ntfy.** A failed send in `notify.ts` raises `fixit:ntfy`; a successful send (including Settings' **Send a test**) closes it. Needs the Settings `push` row (settings slice 3) for its link; until then the link opens `#/settings`.
4. **Tailnet.** A host check of `tailscale status --json` and `serve status`, run only when `appUrl` is a tailnet address (no Tailscale, no card: it is optional). The three causes pick the action.
5. **Order and pings.** The Focus stack, the ntfy and tailnet ping exceptions.

## 7. Riskiest assumption, and its cheap test

That a copyable step is enough for a non-technical operator. Test: hand the 360 px phone frame to someone who has never opened Terminal and ask what they'd do. If "On your Mac, in Terminal" stops them, the fallback is a **Show me how ›** link under the step to a two-line GETTING_STARTED section (open Terminal with ⌘-Space, paste, Return), not a second action on the card.

## 8. Open

- Whether "Open Tailscale" is worth being a button at all, since it only helps when the operator is at the Mac. The alternative is the copyable `open -a Tailscale`. This design keeps the button because the operator must be at the Mac to read that card anyway (the phone can't reach the app).
- Whether a fix-it card should also hold the room's own cards back from pinging while it is open (they can't move until it's fixed). This design doesn't; it only sorts the fix-it card first.

## 9. The operator's word (added 2026-12-15)

The first real card was wrong: "Tailscale is signed out on this Mac" while Tailscale was running and connected, and the card gave no way to say so. Two changes follow.

**The check only claims what it read.** The tailnet check parses stdout alone (a version-mismatch warning on stderr used to break the JSON), skips a stray line before the JSON, and treats a timeout, an unreadable answer, a CLI that can't reach Tailscale from a background job, or a state it doesn't know ("Starting") as *couldn't tell*, which opens nothing. It claims "signed out" only for `NeedsLogin`/`NeedsMachineAuth`, and a separate "Tailscale isn't running on this Mac" only for `Stopped`/`NoState` or the CLI's own "Tailscale is stopped." An unreadable `serve status` no longer claims HTTPS is off.

**Two quiet buttons on every open fix-it card** (under the one action, never competing with it):

| Button | What happens |
|---|---|
| **It's fixed** | The card closes as the operator's (`optionId "fixed"`, `by "operator"`) and Arcadia runs every setup check at once (`LoopApi.recheckSetup`). If the check still fails, a new card opens saying "You said this was fixed at 9:12, but the check still fails. If it works for you, tell Arcadia the check is wrong." |
| **This check is wrong** | Asks for one optional line of what is really true, then closes the card (`optionId "check-wrong"`) with those words on it. No card opens for that check *and that cause* until the check next passes; a different cause is news and opens a card. The closed card is the record a fix to the check starts from. |

This replaces §3.1 C's "Only Arcadia answers it": the check still closes it by itself, but the operator is never stuck with a card he knows is wrong.

## 10. Why the false Tailscale card came back (added 2026-12-16)

§9's fix merged and the card still returned three times. Two causes, both fixed:

1. **The check never worked from a background job.** The Mac app's one binary is both the app and its command line. Without a terminal's `TERM` or `SHLVL` (a launchd job has neither) it tries to open the app and fails with "The Tailscale GUI failed to start … CLIError error 3", while Tailscale is connected. Every check now runs with `TAILSCALE_BE_CLI=1`, which makes it the command line always.
2. **The loop timer was still running the old code.** The operator app restarts itself on merged code; `arcadia loop run` didn't, so it kept raising the old card and ignored "This check is wrong". It now starts itself again, between ticks, when its checkout moves to newer loop code.

**Tailscale as a background service.** With no `/Applications/Tailscale.app`, the check uses `tailscale` from the `PATH` (Homebrew's `tailscaled`, say). Its cards give that setup's own step: `sudo tailscale up` when signed out or off, and a service restart when nothing answers ("daemon-down"). With the app installed, a command line that can't reach Tailscale still means *couldn't tell*.
