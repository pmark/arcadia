---
title: Settings, for each room and for the portfolio
status: design for the operator's review, 2026-12-14
description: One Settings view per room and one for the portfolio. Each setting is one line that expands in place, and each line has its own link that other screens point to.
---

# Settings, for each room and for the portfolio

**Status:** design for the operator's review, 2026-12-14. **Built, 2026-12-14:** the room's Settings view with rows 1 to 6 (§4.1), their links (§5.1, §5.3) and their saves through the loop API, with read-back and Undo (slices 1, 2 and the room half of 4, plus the repository row of 6), and row 7 Look (`setTheme`, writing the folder's `docs/design/theme.json` directly rather than through a pull request). **Built, 2026-12-14 (second PR):** the portfolio's Settings view (§4.2) with the rows already stored on the host (`autopilot`, `push`, `digest`, `app-link`), their links (`#/settings/:row[/:field]`) and saves through `LoopApi.updatePortfolioSettings`, with read-back and Undo; and links from other screens (§5.4): Projects › Settings, a room's Settings foot and its push row, and any loop refusal naming a rail (daily cap, at once, pause, the OFF switch) on Focus, a task row and a plan's Start. Not built yet: the portfolio rows that need new storage (`defaults`, `time-zone`, `brief`), the this-device rows (`voice`, `scheme`, `zen`), Send a test, the history line per change, the remaining §5.4 links (room-header rename, stall time on a failure card, review skill on a PR, brief footer, times) and voice (§6). §2 lists what existed underneath before. It grants no authority and changes no gate. Designed by Iris for the plan "Project settings screen", at quick depth: no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md) (§3 status vocabulary, §5 show don't tell, §6.2 places, §6.7 reversible by default), [UX-VISION.md](../UX-VISION.md), the calm rule in [calm](../calm/README.md) §3.1 and the yes contract in [eyes-free-loop](../eyes-free-loop/README.md) §4. Sketch: [prototypes/settings.html](../prototypes/settings.html) (a 360 px phone and a 1280 px laptop frame; rows open and close and the address line shows each row's link). Screenshots (light and dark) are in the workspace asset store, not git: `asset:arcadia/design/settings/phone-room-{light,dark}.png` (a room's Settings opened by `#/p/number-trek/settings/caps/starts`) and `asset:arcadia/design/settings/laptop-portfolio-{light,dark}.png` (the portfolio's Settings with push channels open).

**The plan's bar, word for word:** "Each room has a Settings view with name, standing instructions, repository and folder, review skill, push channels and Autopilot caps." "The project's Name can be changed there." "A portfolio Settings view holds the settings shared by all rooms." "Each row has its own link that other screens can point to." This task's bar: "A design lists every row for a project and for the portfolio, each one line that expands" and "It shows how a row is linked to".

## 1. The design in one sentence

**Settings is a short list of one-line rows, each showing its name, its current value and whether it is set here or follows the portfolio; a tap opens that one row in place, and the row's address is a link (`#/p/arcadia/settings/caps`) that any screen, card or ping can point to.**

```
 Number Trek › Settings                         (Views › Settings)
 ┌───────────────────────────────────────────────────────────────┐
 │ ●  Name                 Number Trek                         › │
 │ ●  Standing instructions  "Kid-friendly words. No ads…"     › │
 │ ●  Repository and folder  ~/Dev/number-trek · main          › │
 │ ◌  Review skill          Automatic (arcadia-code-review)    › │
 │ ◌  Push channels         Follows portfolio: ntfy, Discord   › │
 │ ●  Autopilot caps        2 at once · 12 a day · 3 tries     › │
 │ ●  Look                  🚀 Rust accent                     › │
 └───────────────────────────────────────────────────────────────┘
   ● set for this room   ◌ follows the portfolio or the default
   ✕ can't be used as set (crimson, never amber)
```

## 2. What exists today

Audit at `0de0ee326`.

| Setting | Where it lives now | Changed by | Web surface |
|---|---|---|---|
| Name (`title`) | loop record, `LoopProject.title` | `api.renameProject` (slug, folder, history kept) | none |
| Standing instructions | nowhere: a worker reads only the Project memory index (`memoryIndex`) | editing a file in the repo | none |
| Repository and folder | `LoopProject.repoPath`, `memoryIndex` | set once by New project | none after creation |
| Review skill | `settings.reviewSkill` ("auto", a skill name or a `.md` path; `reviewSkillProblem` validates) | `api.updateSettings`, CLI | none |
| Push channels | portfolio only: `config.json` `push` (ntfy, Pushover) and `discord`; keys only in the environment or `~/.config/arcadia/secrets.env` | editing `config.json` | none |
| Autopilot caps | `settings.maxConcurrent`, `maxStartsPerDay`, `maxAttempts`, `stallMinutes`, `maxRunMinutes`, `paused`, `autoMode`, `timeZone` | `api.updateSettings`, CLI | none |
| Look (accent, mark) | the folder's `docs/design/theme.json` | editing the file | New project only |
| App icon | `settings.icon` ("auto", "none" or a repo-relative image path; `iconChoiceProblem` validates, the app checks the file; [themes](../themes/README.md) §7) | `api.updateSettings` | Settings › App icon |
| Autopilot on/off | `config.json` `enabled` + the OFF file; the host's `ARCADIA_LOOP=1` | `LoopSwitch` | the switch |
| Digest window, app link | `config.json` `digestEveryMinutes`, `appUrl` | editing `config.json` | none |
| Operator time zone, morning brief time | designed in [calm](../calm/README.md) §3.5 and §3.6 (`operator.timeZone`, `brief.at`), not built | — | — |
| Read-back, scheme, Zen | this browser's `localStorage` (`arcadia.readBack`, `scheme`, `arcadia.zen`) | their own toggles | scattered |

So most of the room's settings already have a validated write path (`updateSettings`, `renameProject`). The view is mostly a face on them. Three need new storage: standing instructions, a room's push choice, and the portfolio defaults for new rooms.

## 3. Choices made

### 3.1 Where Settings sits

| Option | Verdict | Why |
|---|---|---|
| A. A gear that opens a modal sheet | rejected | A sheet has no address of its own beyond the room, and a sheet over a sheet loses the row the operator came for |
| B. A separate top-level Settings page that lists every room | rejected | It breaks the room as a place (DESIGN.md §6.2): the operator would leave Number Trek to change Number Trek |
| C. **Room: a view beside Map, Docs, Crew (Views › Settings). Portfolio: a Settings place reached from Projects** | **chosen** | Each is a place with an address, inside the scope it changes, under that scope's brand. The room's view links up to the portfolio for anything it follows |

### 3.2 How a row shows itself

| Option | Verdict | Why |
|---|---|---|
| A. A full form, every field visible | rejected | 20-plus fields on a phone; the operator can't see what is set at a glance |
| B. A list of labels with no values, each opening a page | rejected | Hides the one fact he came to check; every look costs a navigation |
| C. **One line: mark, name, current value in plain words, chevron. Tap expands that row in place** | **chosen** | The whole room reads in one screen. The value line is the answer most visits need, so most visits don't expand anything |

The mark at the start of each row says where the value comes from, by shape (never colour alone):

| Mark | Meaning | Glyph |
|---|---|---|
| Set here | this room's own value | filled dot, `ink.secondary` (not a status; brand never) |
| Follows | inherited from the portfolio or the default | hollow ring, `ink.muted` |
| Can't be used | the value is invalid or a key it needs is missing | crimson ✕ (`status.failed`), and the value line says why |

**No amber anywhere in Settings** (calm rule 1): a broken setting is a failure, not a question. If a broken setting stops work, the loop's own card asks, and that card links to this row.

### 3.3 How a change is made

1. Expanding a row shows its fields and one **Save** button for that row alone. Rows never save together, so a half-typed field elsewhere can't ride along.
2. Save shows a **read-back** line in the row before it writes: "Daily starts: 12 → 20." On voice it is said and waits for a spoken yes (eyes-free §4).
3. After the write, the row closes to its new value line with **Undo** for 5 seconds (DESIGN.md §6.7). Where a change can't be undone simply (moving the folder), the button says so: "Move folder (can't undo while a worker runs)".
4. Every change writes one line to the room's history: who, when, before and after. The row's expanded face shows its last change ("Changed 9:12 AM by you").
5. Validation runs as he types, with the host's own checks (`reviewSkillProblem`, the slug rule, number ranges); a refusal names the fix in the row, never in a toast.
6. Secrets are never shown or typed in a row. A key row shows only "Key set ✓" or "Key missing ✕" and the exact line to add to `~/.config/arcadia/secrets.env` (push.ts, operator 2026-12-13).

### 3.4 What a row's link is

| Option | Verdict | Why |
|---|---|---|
| A. `#settings` plus a scroll anchor (`#caps`) | rejected | The app already uses the hash for routes; a second anchor fights it |
| B. A query string (`?row=caps`) | rejected | Hash routes have no query parsing; two ways to say one place |
| C. **A route segment: `#/p/:slug/settings/:row` and `#/settings/:row`, with an optional field after it** | **chosen** | Same shape as every other place in `router.ts`, so `href()` builds it, back and forward work, and a copied URL opens exactly that row |

## 4. Every row

Each row is one line when closed. "Opens to" is what the row shows when expanded. Row ids are stable, lowercase and never reused; the label may change, the id may not.

### 4.1 A room's Settings (Views › Settings)

| # | Row id | One line (closed) | Opens to | Writes through |
|---|---|---|---|---|
| 1 | `name` | **Name** · Number Trek | Name field; under it, fixed: "Link name: number-trek (stays the same, so old links keep working)". Save | `renameProject` (exists) |
| 2 | `instructions` | **Standing instructions** · first line of the text, or "None" | A text box (up to 2,000 characters): what every worker in this room is told, in his words. A link to the room's memory index, read-only: "Workers also read docs/MEMORY.md ›" | new field `settings.instructions`; the worker brief adds it under "Standing instructions" |
| 3 | `repository` | **Repository and folder** · `~/Dev/number-trek` · main | Folder (with the same folder picker and checks as New project), GitHub remote (read-only, from git), default branch (read-only), memory index path. **Move folder** is refused while a worker runs, and says so | new `api.moveProject` reusing New project's folder checks |
| 4 | `review` | **Review skill** · Automatic (arcadia-code-review) | Three choices: Automatic (the coding agent's own review, else Arcadia's), a skill (picked from the repo's `.agents/skills`), or a procedure file (repo-relative `.md`). Line under it: "Every pull request is reviewed before merge. This changes which review, never whether." | `updateSettings` (exists) |
| 5 | `push` | **Push channels** · Follows portfolio: ntfy, Discord | Three choices: Follow the portfolio (default), Quiet for this room (cards still wait on Focus; no ping), or Pick channels (a switch per portfolio channel that is on). Channels themselves are set up only on the portfolio's `push` row, linked: "Set up channels ›" | new field `settings.push: "follow" \| "quiet" \| string[]`; notify.ts filters per room |
| 6 | `caps` | **Autopilot caps** · 2 at once · 12 a day · 3 tries | Fields, each with its unit: At once (`maxConcurrent`), Starts a day (`maxStartsPerDay`), Tries per task (`maxAttempts`), Quiet minutes before a worker is stopped (`stallMinutes`), Longest run in minutes (`maxRunMinutes`), Routine asks approved without a card (`autoMode`), Pause this room (`paused`), Day starts at midnight in (`timeZone`, defaulting to "Follows portfolio"). A bar under "Starts a day" shows today's starts against the cap | `updateSettings` (exists) |
| 7 | `look` | **Look** · 🚀 rust accent | Mark (emoji or SVG), accent colour (with the DESIGN.md §4 hue warning), tint. A live preview of the room's header | writes the folder's `docs/design/theme.json` (the theme's home stays the repo) |

Row 7 is beyond the plan's list of six. It is in because the plan's outcome says nothing he needs to change "lives only in files", and today the look does. Dropping it removes one row and nothing else.

### 4.2 The portfolio's Settings (Projects › Settings)

Grouped in two: **All rooms** (on the host, shared) and **This device** (in this browser only, marked with a 📱/💻 glyph so he knows it won't follow him).

| # | Row id | One line (closed) | Opens to | Writes through |
|---|---|---|---|---|
| 1 | `autopilot` | **Autopilot** · On | The existing switch, and the host flag read-only: "Host flag ARCADIA_LOOP: set ✓". If unset, the exact line to set it, because the flag is a rail the app must not turn on by itself | `LoopSwitch` (exists) |
| 2 | `defaults` | **Caps for new rooms** · 2 at once · 12 a day · 3 tries | The same fields as a room's `caps`. A note: "Changes new rooms only. Existing rooms keep their own." | new `config.json` `defaults` |
| 3 | `time-zone` | **Time zone** · Pacific (Los Angeles) | A zone picker with the current local time beside each choice. Every time shown or spoken uses it (calm §3.5) | `operator.timeZone` (calm §3.5) |
| 4 | `brief` | **Morning brief** · 7:30 AM, on the phone | Time, on or off, and "read aloud when voice is on" | `brief.at` (calm §3.6) |
| 5 | `push` | **Push channels** · ntfy on · Discord on · Pushover off | One sub-line per channel (ntfy, Pushover, Discord), each with on/off, its non-secret fields (server, topic, channel), "Key set ✓ / missing ✕", and **Send a test** | `config.json` `push`, `discord` (exist) |
| 6 | `digest` | **Ping at most** · once an hour | Choices: every card, every 15 min, every hour, every 4 hours | `config.json` `digestEveryMinutes` (exists) |
| 7 | `app-link` | **App address** · http://arcadia.local:5173 | The address pings link to, with "Open it ›" to prove it loads | `config.json` `appUrl` (exists) |
| 8 | `voice` | 📱 **Read-back** · On | On or off for spoken read-backs on this device | `localStorage` `arcadia.readBack` (exists) |
| 9 | `scheme` | 📱 **Light or dark** · Follows the system | Auto, Light, Dark | `localStorage` `scheme` (exists) |
| 10 | `zen` | 📱 **Zen** · Off | Zen on or off for this device | `localStorage` `arcadia.zen` (exists) |

Each room's Settings shows, at its foot, one line: "Shared by all rooms: time zone, ping limits, channels ›", linking to `#/settings`.

## 5. How a row is linked to

### 5.1 The addresses

```
#/p/:slug/settings                 the room's Settings, every row closed
#/p/:slug/settings/:row            that row open, scrolled into view, focus on its first field
#/p/:slug/settings/:row/:field     that row open, focus on one field   (e.g. …/caps/starts)
#/settings                         the portfolio's Settings
#/settings/:row                    that row open
#/settings/:row/:field             one field  (e.g. #/settings/push/ntfy)
```

Opening or closing a row replaces the hash (no new history entry per tap), so the address bar always holds the link to what is open, and **Copy link** in the open row copies it. Back leaves Settings rather than stepping through rows.

### 5.2 One source for the ids

```ts
// apps/web/src/design/settingsRows.ts: the only list of row and field ids.
export const ROOM_ROWS = ["name", "instructions", "repository", "review", "push", "caps", "look"] as const;
export const PORTFOLIO_ROWS = ["autopilot", "defaults", "time-zone", "brief", "push", "digest", "app-link", "voice", "scheme", "zen"] as const;
export const CAPS_FIELDS = ["at-once", "starts", "tries", "quiet", "longest", "auto", "pause", "day"] as const;

// client/router.ts
type Place = … | { name: "settings"; row: PortfolioRow | null; field: string | null }
// and the project place gains tab "settings" with row and field.
export const settingsHref = (slug: string | null, row?: RoomRow | PortfolioRow, field?: string) => …;
```

Other screens build links only with `settingsHref`, so a misspelt row fails to compile. The host sends the same ids (`{ settings: { scope: "room", slug, row, field } }`) when a card or ping needs a link, and `appUrl` + `settingsHref` turns that into the URL.

### 5.3 A link that no longer matches

An unknown row or field opens the Settings view with every row closed and one plain line at the top: "That setting isn't here any more." A removed id is kept in a `MOVED` map to its new row for as long as old pings may exist.

### 5.4 Who points where

| From | Says | Links to |
|---|---|---|
| A rail-held plan on Focus or the board ("daily cap reached (12 of 12 starts)") | "Change the cap ›" | `#/p/:slug/settings/caps/starts` |
| A stalled or timed-out worker's failure card | "Stall time ›" | `#/p/:slug/settings/caps/quiet` |
| A pull request whose review skill can't be found | "Review skill ›" | `#/p/:slug/settings/review` |
| A push that failed for a missing key | "Fix ntfy ›" | `#/settings/push/ntfy` |
| The room header's name, long-pressed or right-clicked | "Rename" | `#/p/:slug/settings/name` |
| The Autopilot switch, when the host flag is unset | "Why can't it turn on? ›" | `#/settings/autopilot` |
| The morning brief's footer | "Change the time ›" | `#/settings/brief` |
| Any time shown on Velocity, the digest or the brief, on hover or long-press | "Pacific time ›" | `#/settings/time-zone` |
| A room row that follows the portfolio | "Follows portfolio ›" | the matching portfolio row |
| Voice: "open Number Trek's caps" | — | `#/p/number-trek/settings/caps`, said back first |

## 6. Accessibility and voice

- Each closed row is one button with `aria-expanded`; its accessible name is the whole line: "Autopilot caps, 2 at once, 12 a day, 3 tries, set for this room. Expand to change." The source mark is in the name, so the shape never stands alone.
- Opening by link moves focus to the row's first field (or the named field) and announces the row name.
- Every target is at least 44 px; values are text, never only a slider.
- Voice: "set Number Trek's daily starts to 20" opens the row, fills the field and says the read-back; nothing writes before the spoken yes. "What are Number Trek's caps?" reads the closed line.
- Zen has no Settings view; this design adds nothing to Zen.

## 7. Build slices

Each slice ships on its own and leaves nothing half-shown.

1. **Addresses and the room's view, read-only.** `settingsRows.ts`, the router places, Views › Settings with all seven closed rows showing live values. Proof: every `#/p/:slug/settings/:row` opens that row; an unknown id shows the plain line.
2. **Rows that already have a write path.** Name (`renameProject`), Review skill and Autopilot caps (`updateSettings`), each with read-back, Undo and a history line.
3. **The portfolio view.** Autopilot, push, digest, app address and the three device rows (all exist underneath), plus "Send a test".
4. **New storage.** Standing instructions in the brief, a room's push choice in notify.ts, caps for new rooms, time zone and brief (with calm).
5. **Links from other screens.** The §5.4 table, starting with the rail-held "daily cap reached" line.
6. **Repository move and Look.** The two rows that touch the folder.

## 8. Riskiest assumption, and its cheap test

That one line per row carries enough. Test: on the 360 px sketch, read each closed row and ask, "Could he answer 'what is it set to?' without opening it?" On the laptop every row passes. On the 360 px phone the three long names (Standing instructions, Repository and folder, Push channels) leave room for only part of the value, which ends in an ellipsis; the accessible name always carries the whole line. If the phone test fails with the operator, the fallback is shorter phone labels (Instructions, Folder, Pings) with the full names kept for screen readers and the laptop, not a second line.

## 9. Open

- Whether a room may override the portfolio's time zone at all, or whether `timeZone` per room should be retired once the portfolio zone exists. This design shows it as "Follows portfolio" by default and keeps the override.
- Whether Look's write to the repository's `theme.json` should open a pull request rather than writing the folder directly.
