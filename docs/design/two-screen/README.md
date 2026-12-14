---
title: The two-screen workspace (phone as remote, big screen as stage)
status: design for the operator's review, 2026-12-14
description: Pair a phone to a laptop or TV in one scan over the tailnet, move the current view between them with "Show on big screen" and "Bring to phone", define what each screen shows while paired, and route voice heard on the phone to the big screen.
---

# The two-screen workspace

**Status:** design for the operator's review, 2026-12-14. Most of it isn't built yet. §2 lists what is. It grants no authority and changes no gate. Iris designed it for the plan "Phone and big screen as one workspace", at quick depth, so no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md) (§3 status vocabulary and layers, §6 interaction principles), [UX-VISION.md](../UX-VISION.md) §3.6 (shared focus), §5 (voice) and §7 (many devices, one session), the yes contract in [eyes-free-loop](../eyes-free-loop/README.md) §4, and the calm rules in [calm](../calm/README.md) §3.1. Sketch: [prototypes/two-screen.html](../prototypes/two-screen.html). Screenshots (a 1280 px laptop and a 360 px phone, light and dark) are in the workspace asset store, not in git: `asset:arcadia/design/two-screen/<frame>-<light|dark>.png`, where the frames are `laptop-pair`, `phone-pair`, `phone-paired`, `laptop-stage`, `phone-remote`, `laptop-held`, `phone-brought` and `phone-voice`.

**The plan's bar, word for word:** "The phone and laptop pair to one session in under 30 seconds." "'Show on big screen' moves the current view from phone to laptop and back." "Talking into the phone drives the view on the big screen." "Pairing stays on the tailnet; nothing is exposed to the public internet." This task's bar: "A design shows pairing, 'show on big screen', and what each screen displays while paired; It covers how voice from the phone steers the big screen."

## 1. The design in one sentence

**The big screen shows a code, the phone scans it, and from then on there is one view and one focus: the view lives on whichever screen it was sent to, the phone always keeps the mic and the thumbs, and anything said into the phone that goes somewhere moves the big screen.**

```
  LAPTOP / TV  (stage)                          PHONE  (remote)
 ┌──────────────────────────┐   scan once   ┌───────────────┐
 │  the view (Focus, a room,│ ◀──────────── │  ◉ Talk        │
 │  a plan, a doc)          │               │  the focused   │
 │  ╭ shared focus ╮        │ ◀─ focus ───▶ │  object + its  │
 │  ╰──────────────╯        │               │  verbs         │
 │  captions ▁▁▁▁▁▁▁▁▁▁▁▁   │ ◀─ captions ─ │  ‹  ›  Bring ↓ │
 └──────────────────────────┘               └───────────────┘
            ▲                                       │
            └────── one session hub on the host ◀───┘
                    (127.0.0.1, reached only through `tailscale serve`)
```

## 2. What exists today

Audit of `apps/web` at `e9edbd42a`.

| Piece | Where | State | Meets the bar? |
|---|---|---|---|
| Session hub: an ordered, resumable server-sent event stream carrying presence, focus, captions and "changed" | `apps/web/server/session.ts`, `src/contract/session.ts` | built, off unless `ARCADIA_OPERATOR_SESSION=1` | yes, reused as is |
| Browser side: connects, relays focus and captions, re-reads on "changed" | `client/session.tsx` | built, **only with the voice preview on** (`?voice=1`) | partly: hidden behind a lab flag |
| Device roles | `App.tsx`: `#/remote` is a remote; **every other page is a stage** | built | **no**: a phone on Focus counts as a second stage, and nothing says which stage belongs to which phone |
| Joining | open the app on any device on the tailnet | built | **no pairing**: there's no step and no list of paired devices, and with two stages it's ambiguous |
| Remote view: Talk, What's new, Read card, card pager, "Show on big screen", a list of places | `views/Remote.tsx` | built | yes (slice 3): "Show on big screen" from any place on a paired phone, "Bring to phone" from the remote or the big screen, the held stage with "Show here", and the same verbs spoken ("show it on the big screen", "bring it to my phone", "show it here"); `client/handoff.ts` |
| Stage follows the remote | `App.tsx` `StageSync` | built | yes for buttons |
| Voice navigation on the phone | `voice/VoiceProvider.tsx` `go` | built | yes (the phone as the mic): on a paired remote the Talk button is push-to-talk (hold, speak, let go; a tap latches), what it heard is captioned on the session, and "show me PPN", "go to the portfolio" and "open plans" or "docs" move the big screen while the phone stays the remote. Commands about "here" (tell, open plans) mean the room on the big screen. Not yet: point phrases, `targets`, and waiting for the stage to confirm before the reply (§3.4 Latency) |
| Captions across devices | `VoiceProvider.tsx` (`publishCaption`, "phone"/"screen") | built | yes |
| Where replies are read aloud | `views/Remote.tsx` "Read replies aloud on": this phone (default) or the paired big screen; a `said` caption with `speak: true` asks the big screen to read it, and it reads only its own paired phone's | built | yes: replies are read on the phone while the chosen big screen isn't connected |
| Tailnet-only reach | `install.sh` `setup_tailscale`: `tailscale serve --https`, never `funnel`; app binds `127.0.0.1`; `ARCADIA_ALLOW_HOSTS` holds the tailnet name; `hostAllowed` refuses other Host headers | built | yes, but nothing tests that it stays that way |

## 3. Choices made

### 3.1 How the phone pairs

| Option | Time | Tailnet only? | Verdict |
|---|---|---|---|
| A. Open the app on both, as today | ~10 s | yes | rejected: nothing says *these two* are one workspace. With a second laptop or a TV, "show on big screen" has no single target |
| B. **The big screen shows a QR code. The phone's camera opens it** | 8–15 s (§8) | yes: the code holds the tailnet URL, which doesn't resolve off the tailnet | **chosen** |
| C. A 4-digit code typed on the phone | 15–25 s | yes | **kept as the fallback**: for a phone whose camera can't open the installed web app (§8), for VoiceOver users, and for a TV across the room |
| D. Auto-pair any device signed in to the same Tailscale user (`Tailscale-User-Login` from `tailscale serve`) | 0 s | yes | rejected for now: it can't say *which* screen, and it would make a Tailscale header an identity. Revisit if the operator wants zero-touch on a personal tailnet |

**Rules:**

1. **The stage offers, the phone accepts.** On a laptop or TV, More › "Pair a phone" (or the first visit after install) shows the pairing panel (§4.1): a QR code, the same code as four digits, and a two-minute countdown. A new code replaces the old one, and each code works once.
2. **The code is a URL on the tailnet**, `https://<mac>.<tailnet>.ts.net:3031/#/pair/<code>`, built from `ARCADIA_ALLOW_HOSTS`. With no tailnet name set, the panel doesn't show a code. It says: "Phone pairing needs Tailscale. Run the installer's phone step." A `127.0.0.1` URL is never put in a code.
3. **Pairing is remembered.** Each side keeps the pair (stage device id, remote device id, the names the operator sees, such as "iPhone" and "MacBook") in local storage, and the host keeps the list in memory. The next time both are open, the phone reconnects with no scan. Settings › Paired devices lists each pair with **Forget**.
4. **One phone drives one stage at a time.** A phone paired to two screens shows a "Big screen:" switcher with the most recent one first. A second phone may pair to the same stage, and the stage shows both chips. The last one to touch the stage moves it.
5. **Pairing is routing, not access control.** It decides where "show on big screen" goes and whose focus is whose. Any device the tailnet admits can already open the whole app, and pairing changes nothing about that. The pair id is not a credential. It grants nothing, and answering a Card still goes through the operator API's own verbs and gates. If the operator ever wants pairing to *keep devices out* (on a shared tailnet, say), that is UX-VISION §8.7's separate decision, with its own security review.
6. **Pairing turns the session on for that device.** A paired device joins the session without `?voice=1`. The host's `ARCADIA_OPERATOR_SESSION` defaults to on when `ARCADIA_ALLOW_HOSTS` is set (slice 1).

### 3.2 What "Show on big screen" moves

| Option | Verdict | Why |
|---|---|---|
| A. Mirror: both screens always show the same thing | rejected | A phone can't hold a room or a plan's route usefully, and it would lose the remote |
| B. **Move: the view lives on one screen at a time. The phone always keeps the remote strip** | **chosen** | One view means one truth and no drift. It's what "moves the current view … and back" asks for |
| C. Follow by proximity or gaze | rejected | It's guesswork, and the platform can't do it in a web app |

**The two verbs.** The same words appear on buttons, in voice and in the screen-reader actions:

| Verb | From | What happens on the phone | What happens on the stage |
|---|---|---|---|
| **Show on big screen** | the phone, solo on a place (a project room, a plan, a doc, a Card) | it becomes the remote of that place (§4.3), and its status line reads "On the big screen: Number Trek, map" | goes to that place within the latency budget, with the same Card or row in shared focus, and one `motion.duration.settle` arrival |
| **Bring to phone** | the remote, or the stage itself (More › Bring to phone) | opens the stage's place solo, scrolled to the same focus. A slim bar at the top reads "From the big screen · Show on big screen ↑" | goes to the **held** state (§4.4) |

- "Back" is the same verb in the other direction, so the operator never has to learn a third.
- The stage's own navigation, by mouse or keyboard, keeps working while paired. The remote's status line follows it.
- A sheet open on the phone, such as a Card's detail or a task sheet, travels with the view. A half-typed message stays on the phone.
- Moving the view never answers, sends or changes anything. It is an ephemeral focus event (`follow: true`) and is never stored.

### 3.3 What each screen shows while paired

| | Stage (laptop or TV) | Remote (phone) |
|---|---|---|
| **Holds** | the view: Focus, Projects, a room, a plan's route, a doc | the mic, the focused object and its verbs, and the places list |
| **Chrome** | the usual header and a **presence chip** at the top right, "📱 iPhone" with a green `done` dot while connected or a grey `waiting` ring while reconnecting. The composer folds away while a remote is connected and comes back with "Type here" | a **status line**, "On the big screen: Number Trek, map", then the Talk button |
| **Shared focus** | the focused object carries a `line.focus` ring and a small "📱" tag, so the operator sees what "this" means. Under reduced motion the ring appears without moving | the same object in full: a Card with its options, or a step with its verbs. Pager ‹ › walks the stage's targets (§3.4) |
| **Captions** | a caption band at the bottom of the View layer: the last two lines of what was heard ("“show me Garden Log”") and said ("Showing Garden Log."), held for `motion.duration.arrival`, then faded. The full history is under the presence chip | the dock's caption line, as today |
| **Sound** | silent by default. Earcons play on the phone. Settings › This device › "Speak on this device" lets a TV with speakers speak | speaks read-backs and summaries (the operator's ear is here, often in AirPods) |
| **Attention** | the amber badge and Card edge exactly as [calm §3.1](../calm/README.md). The pairing UI never adds amber | the same count on the remote's Card section |
| **When the other side is gone** | after 30 s the chip turns to "📱 Phone away", and the stage is a complete solo app again | the status line reads "Big screen away. Reconnecting…", and every verb still works on the phone |

### 3.4 How voice from the phone steers the big screen

**Rule: on a paired remote, a spoken command that *goes somewhere* moves the stage, a command that *reads* speaks on the phone and captions on the stage, and a command that *changes something* follows the yes contract on the phone while the stage shows what it applies to.**

| Kind of phrase | Examples | Phone | Stage |
|---|---|---|---|
| **Go** (today's `go` and `nav`) | "show me Garden Log", "open plans", "go to the portfolio", "show the billing plan" | stays on the remote. Speaks "Showing Garden Log." Its status line updates | goes there (focus `follow: true`). Captions the heard line and the reply |
| **Point** (new) | "next", "previous", "the second one", "open it", "back" | speaks the newly focused object's plain sentence | moves the focus ring. "Open it" opens the focused object's sheet. "Back" is the browser's back on the stage |
| **Move the view** (new) | "show it on the big screen", "on the TV", "bring it here", "on my phone" | runs §3.2's verbs | runs §3.2's verbs |
| **Read** | "what's new", "read the card", "how's PPN?", "read me the summary" | speaks the answer | captions it, and highlights the object being read |
| **Change** (answer, add task, tell, pause …) | "option two", "approve the billing plan", "add a task: PDF export" | the read-back and the wait for "yes" happen here, as in eyes-free §4. The seal says "by voice on iPhone" | shows the read-back as a caption **and** puts the focus ring on the Card or project it applies to, so the operator can check it by eye before saying yes. The result arrives through "changed" |
| **Not a command** | anything else | goes to the coordinator of the project *on the stage* after the read-back, as today | the reply streams into the stage's conversation, if it shows one |

**Deixis.** "This", "that", "it" and "the next one" resolve against the shared focus, and when the phone is paired, the stage's focus wins. For "the second one" to work, the stage publishes its **targets**: the objects in its current view that can take focus, in reading order, up to 30, each with an id, a kind and its plain label from `sentences.ts`. "The second one" picks `targets[1]`, and the pager walks the same list.

**Exactly once.** Only the device that heard an utterance acts on it. The stage never runs a remote's words, it only captions them. Every write carries the client id UX-VISION §8.2 asks for, so a retry can't act twice.

**Latency.** The "heard" caption appears on the phone within `motion.duration.instant` (80 ms). The stage moves within the 300 ms local target that UX-VISION §8.8 sets. A go command speaks its reply only after the stage confirms it arrived, through the stage's next focus event, or after 1 s ("Sent to the big screen; it hasn't answered."). The phone never says "Showing Garden Log" over a stage that didn't move.

## 4. The screens

### 4.1 Pairing: the stage offers a code

```
┌──────────────────────────────────────────────────────────────┐
│ Focus  Projects                                  More ▾       │
├──────────────────────────────────────────────────────────────┤
│        ┌──────────────── Pair a phone ────────────────┐       │
│        │  ▄▄▄▄▄▄▄  ▄ ▄▄                                │       │
│        │  █ ▄▄▄ █ ▀█▄█   1  Open your phone's camera   │       │
│        │  █ ███ █ ▄▀▀▄   2  Point it at this code      │       │
│        │  █▄▄▄▄▄█ █▀▄█   3  Tap the link it shows      │       │
│        │                                               │       │
│        │  Or open Arcadia on your phone and enter      │       │
│        │  4 7 1 9                         1:52 left    │       │
│        │                                               │       │
│        │  🔒 Only devices on your tailnet can open it. │       │
│        │                          [ New code ] [ Done ]│       │
│        └───────────────────────────────────────────────┘       │
└──────────────────────────────────────────────────────────────┘
```

- The panel sits in the Overlay layer (`surface.raised`). The QR code is drawn black on white in both schemes, because scanners need contrast. It's 240 px on a laptop and 40% of the short side on a TV.
- The QR image's accessible name is "Pairing code 4 7 1 9. It expires in 1 minute 52 seconds." The countdown is announced at 1:00 and at 0:15, not every second.
- The 🔒 line is real: it shows only when the host has checked that the app is served by `tailscale serve` and not by Funnel (§6).

### 4.2 Pairing: the phone accepts

```
┌─────────────────────────────┐    ┌─────────────────────────────┐
│ Pair with a big screen      │    │ ● Paired with MacBook        │
│                             │    │                             │
│ Enter the code it shows     │    │ This phone is now the       │
│ ┌───┐┌───┐┌───┐┌───┐        │    │ remote. Talk here; the big  │
│ │ 4 ││ 7 ││ 1 ││ 9 │        │ ─▶ │ screen shows the view.      │
│ └───┘└───┘└───┘└───┘        │    │                             │
│                             │    │ [   ◉  Tap and talk    ]    │
│ or scan its QR code with    │    │                             │
│ your camera                 │    │ Try: “show me Number Trek”  │
└─────────────────────────────┘    └─────────────────────────────┘
       (the fallback, C)                (after a scan or a code)
```

On the stage, the panel closes by itself and the presence chip appears with one arrival pulse. The phone plays the `done` earcon and a success haptic (in the iOS app), and the stage captions "iPhone paired." A wrong or expired code reads "That code didn't match. Check the big screen for a new one." with the `failed` glyph, and the phone stays on the entry screen.

### 4.3 Paired: stage and remote together

```
 STAGE (laptop)                                                PHONE (remote)
┌────────────────────────────────────────────────────┐        ┌───────────────────────┐
│ ◎ Number Trek › Plans             📱 iPhone ●       │        │ ● On the big screen:   │
├────────────────────────────────────────────────────┤        │   Number Trek, plans   │
│ Sound plan     ●──●──◐──○──○   3 of 5               │        │                       │
│ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓ 📱    │        │ [  ◉  Tap and talk  ] │
│ ┃ ▲ The builder wants to add a sound library┃       │        │ What's new · Read ·   │
│ ┃   [ Allow · suggested ]  [ Don't allow ]  ┃       │        │                       │
│ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛       │        │ ‹   1 of 3   ›         │
│ Level map            ● done                         │        │ ▲ Add a sound library?│
│ Score screen         ● done                         │        │ [Allow · suggested]   │
│                                                     │        │ [Don't allow]         │
│ ▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁    │        │                       │
│ 📱 “show me Number Trek's plans”                     │        │ [ Bring to phone ↓ ]  │
│    Showing Number Trek's plans.                      │        │ Show on big screen: › │
└────────────────────────────────────────────────────┘        └───────────────────────┘
```

### 4.4 Brought to the phone: the stage holds

```
 STAGE (held)                                                  PHONE (solo, from the stage)
┌────────────────────────────────────────────────────┐        ┌───────────────────────┐
│                       (the sky)                     │        │ From the big screen   │
│                                                     │        │      [Show on big ↑]  │
│         ◌  Number Trek's plans are on your phone.   │        ├───────────────────────┤
│            Say “show it on the big screen”          │        │ ◎ Number Trek › Plans  │
│            or press Show here.                       │        │ Sound plan  3 of 5     │
│                         [ Show here ]               │        │ …the full room…        │
│                                     📱 iPhone ●      │        │                       │
└────────────────────────────────────────────────────┘        └───────────────────────┘
```

The held stage is calm on purpose. It shows the sky and one plain sentence with the `waiting` ring, and no amber unless a Card is open. A Card that arrives while the stage is held still shows its badge and its pulse there, by the calm rule. **Show here** pulls the view back from the stage side. Nothing private stays on a TV the operator walked away from.

### 4.5 Voice from the phone, step by step

```
 t=0      PHONE  ◉ listening…                       STAGE  (unchanged)
 t+1.2s   PHONE  “show me Garden Log”               STAGE  caption 📱 “show me Garden Log”
 t+1.4s                                             STAGE  → Garden Log, plans  (settle 320 ms)
 t+1.5s   PHONE  status: On the big screen: Garden Log, plans
          PHONE  ◀─ “Showing Garden Log. One stuck: the export.”  STAGE caption, same words
 t+4s     PHONE  “the export”                       STAGE  focus ring → Export step
          PHONE  ◀─ “Export: checks failed twice. Retry or set aside?”
 t+7s     PHONE  “retry”                            STAGE  caption + ring stays on Export
          PHONE  ◀─ “Retry Garden Log's export. Say yes, or cancel.”
 t+9s     PHONE  “yes”  ♪done                       STAGE  Export → working ◐ (via "changed")
          PHONE  ◀─ “Retrying.”                     seal: by voice on iPhone, 9:41 AM
```

## 5. Sight, sound and touch

- Every state of the pair is a glyph, a word and a sentence. The chip is "📱 iPhone" plus `done` or `waiting`, and its name is "iPhone is your remote, connected."
- The stage's focus ring is `line.focus`, never amber and never brand, so it can't be read as "needs you."
- VoiceOver on the phone with a visual stage works: when the stage's focus changes, the phone's polite live region reads the object's sentence once (UX-VISION §7). The phone's own VoiceOver cursor isn't moved.
- Sound off: everything heard or said appears in the stage's caption band and in the phone's dock, so nothing reaches the operator by sound alone (UX-VISION §3.3).
- The 4-digit entry is four separate large inputs, at least `size.target.min` each, with `inputmode="numeric"` and `autocomplete="one-time-code"`. Paste fills all four.
- Keyboard on the stage: `P` opens "Pair a phone", and `B` brings the view to the phone when one is paired. Both are listed in Help.

## 6. Staying on the tailnet

| Guard | Where | Status |
|---|---|---|
| The app listens on `127.0.0.1` only | `serve.ts` `server.listen(…, "127.0.0.1")` | built |
| Phone reach is `tailscale serve --https`, never `funnel` | `install.sh` `setup_tailscale` | built; **add a test** that fails if `funnel` appears in `install.sh` or `scripts/pilot/` (slice 1) |
| Only loopback and the tailnet name are accepted as Host, which guards against DNS rebinding | `handler.ts` `hostAllowed`, `ARCADIA_ALLOW_HOSTS` | built |
| The pairing code holds only the tailnet URL and is refused without one | pairing panel (§3.1 rule 2) | new |
| `/api/v1/pair` answers only on an allowed Host, single-use codes, 2 minutes, 5 tries per code | host | new |
| The 🔒 line: the host runs `tailscale serve status --json` at start and every 10 minutes. If Funnel is on for the app's port, pairing is refused with "Funnel is on for Arcadia's port. Turn it off to pair." and the chip turns `failed` | host + panel | new |
| Nothing new leaves the host. The session hub, pairing and focus stay in memory and never reach ntfy or any outside service | host | design rule |

## 7. API

Small additions to `src/contract/session.ts`, still ephemeral and still granting nothing:

| Call or event | Shape | Notes |
|---|---|---|
| `POST /api/v1/pair/offer` | `{ device, name }` → `{ code, url, expiresAt }` | from a stage only, with an allowed Host and a tailnet name configured |
| `POST /api/v1/pair/accept` | `{ code, device, name }` → `{ pair: { id, stage, remote, names } }` or `{ error }` | single use; the hub publishes `paired` |
| `GET /api/v1/pair` | `{ pairs: Pair[] }` | Settings › Paired devices |
| `DELETE /api/v1/pair/:id` | `{}` | Forget; the hub publishes `unpaired` |
| `focus` event | adds `pair?: string`, `targets?: { id, kind, label }[]` (≤ 30) and `held?: boolean` | `held: true` is the stage's state in §4.4 |
| `paired`, `unpaired` events | `{ pair }` | drive the chip, the status line and the arrival pulse |
| session role | `"stage" \| "remote" \| "solo"` | a device is `solo` until it pairs; `#/remote` no longer decides the role |

The pairs list lives in host memory and in each device's local storage. A host restart forgets it, and the next visit re-pairs from local storage with no scan, because each side still holds the other's id and the host takes the pair back from the first device that offers it with both ids present.

## 8. Riskiest assumption, and its test

**Assumption:** the operator can pair in under 30 seconds on an iPhone. iOS's camera opens a scanned link in **Safari**, not in the installed home-screen web app, so the phone might end up paired in a tab the operator doesn't use.

**Cheapest test, before slice 2:** time three runs of each path on an iPhone and the MacBook with a stopwatch, starting when "Pair a phone" is pressed and stopping when the stage's chip turns green. The paths: (a) scan, ending in Safari; (b) the installed app with the 4-digit code; (c) the second time, with no scan. Record each time and where the phone ended up. **The design holds either way:** if (a) lands in Safari, the installed app's first screen offers "Pair with a big screen", which is the code entry (§4.2), and the code is the documented path for the installed app. The plan's 30 seconds has to hold on the path the operator really uses.

**Second risk:** iOS suspends the event stream when the phone locks. On unlock it resumes from `Last-Event-ID` (built), and the stage chip waits 30 s before it says "Phone away", so a quick lock doesn't flicker.

## 9. What to build, in order

| # | Slice | Proves (plan line) | Size |
|---|---|---|---|
| 1 | Session on by default when `ARCADIA_ALLOW_HOSTS` is set; roles become `solo`, `stage` or `remote`; the no-`funnel` test; the Funnel check | tailnet only | S |
| 2 | Pairing: offer, accept, remembered pairs, the panel (§4.1), the phone's entry and paired screens (§4.2), Settings › Paired devices; the stopwatch test (§8) | pair in under 30 s | M |
| 3 | "Show on big screen" from any solo place on the phone, "Bring to phone", the held stage (§4.4), the "From the big screen" bar | moves the view and back | M |
| 4 | Stage chrome while paired: presence chip, focus ring with 📱 tag, caption band, folded composer, `targets` on focus | what each screen shows | S |
| 5 | Voice routing on a paired remote: go and point phrases move the stage, read-backs show on the stage, deixis over `targets`, a reply only after the stage confirms | voice drives the big screen | M |
| 6 | Walkthrough on an iPhone and a MacBook (and a TV if one is at hand), light and dark, sound off once and VoiceOver once: the four plan lines; findings filed | the plan's bar | — |

## 10. Open

- Whether to offer zero-touch pairing (option D) on a personal tailnet once the operator has used QR pairing for a while.
- Whether a TV stage should speak by default when no phone is paired.
- Whether a second phone may move the stage while the first is talking. Today the last one to touch it wins, and both see the caption.
