# Outputs and the Library: what each reply delivered, and everything a Project made

**Status:** design, 2026-12-13. Built so far: the reply's Outputs part and the `library.jsonl` ledger; the Library view (Views › Library, `#/p/:slug/library`, read from `GET /api/v1/projects/:slug/library`) with day groups and a preview sheet. Not built yet: kind filters, search, Markdown snapshots in the preview, live PR state and `#/p/:slug/output/:id`. This design grants no authority and changes no gate. Iris designed it for the plan "Outputs on replies and a Library", at quick depth, so no design brief is kept. It follows [DESIGN.md](../../../DESIGN.md) and [UX-VISION.md](../UX-VISION.md).

**The plan's outcome:** "Every reply carries its outputs, and each project has one Library of what it produced: screenshots, PRs, designs and reports."

**The plan is done when:** "Messages show an Outputs part listing what they delivered."; "Each room has a Library view in its Views menu listing every output: glyph, name, who, when."; "Tapping an output previews it."; "The Library reads from the workspace asset store, never from git."

**Sketch:** [prototypes/library.html](../prototypes/library.html), a throwaway HTML file that uses the app's real `tokens.css`. Open it from a checkout. Screenshots in light and dark are in the workspace asset store:

| Phone (360 px) | Laptop (1280 px) |
|---|---|
| 1. A reply with its Outputs (`asset:arcadia/design/library/phone-reply-light.png`, `…-dark.png`) | The room, the Library beside it and a PR previewed (`asset:arcadia/design/library/laptop-light.png`, `…-dark.png`) |
| 2. Views › Library (`asset:arcadia/design/library/phone-library-light.png`, `…-dark.png`) | |
| 3. Tapping an output previews it (`asset:arcadia/design/library/phone-preview-light.png`, `…-dark.png`) | |

`arcadia asset path <ref>` prints each one's file and app link.

## 1. The design in one sentence

**An output is one object.** It has a kind glyph, a name, who made it and when. It looks the same in three places:

- a row in the **Outputs** part at the foot of the reply that delivered it;
- a row in the Project's **Library** (Views › Library), newest first, grouped by day;
- a **preview sheet**, which opens when either row is tapped.

This follows DESIGN.md §6.1: one object looks like itself everywhere.

## 2. Sketches

### Phone 1: a reply carries its Outputs

```
┌──────────────────────────────────────┐
│ (C) Cody · Builder · 4:12 PM          │
│ ┌──────────────────────────────────┐ │
│ │ Done. The Velocity view is in…   │ │  ← the reply's words, unchanged
│ │ ──────────────────────────────── │ │
│ │ OUTPUTS · 3                      │ │  ← type.label; a hairline sets it apart
│ │ [▦] Velocity on a phone  Picture›│ │  ← picture: its own thumbnail (32 px)
│ │ [⑂] #3531 Project and…  ◌ Open ›│ │  ← PR: kind glyph + status glyph + word
│ │ [≡] QA walk: velocity…   Report ›│ │  ← kind glyph + kind word
│ └──────────────────────────────────┘ │
│ (I) Iris · Designer · 3:40 PM         │
│ │ OUTPUTS · 6                      │ │
│ │ … first three rows …             │ │
│ │ 3 more in the Library ›          │ │  ← past three, the rest are one tap away
└──────────────────────────────────────┘
```

### Phone 2: Views › Library

```
┌──────────────────────────────────────┐
│ Plans  Docs  Crew [Library] History  │  ← a new tab in the Views pill and menu
│ (All 24) (▦ Pictures 11) (⑂ PRs 8) (◇…│  ← kind filters; the strip scrolls sideways
│ TODAY                                │
│ [▦] Velocity on a phone      4:12 PM │  ← glyph · name           · when
│     (C) Cody · Picture               │      who · kind (or PR state)
│ [⑂] #3531 Project and Port…  4:12 PM │
│     (C) Cody · ◌ Open                │
│ [◇] Velocity design          3:40 PM │
│     (I) Iris · Design                │
│ YESTERDAY                            │
│ [▶] Install walk, full run       Sat │
│     (Q) Quinn · Recording 2:41       │
└──────────────────────────────────────┘
```

### Phone 3: tap previews (a sheet from the bottom)

```
┌──────────────────────────────────────┐
│ [▦] Velocity on a phone           ✕  │
│ ┌──────────────────────────────────┐ │
│ │        the picture, fitted       │ │  ← preview.light behind a light capture
│ └──────────────────────────────────┘ │
│ The Velocity panel at 360 pixels: …  │  ← its alt text, always shown
│ Who   (C) Cody, Builder              │
│ When  Today, 4:12 PM                 │
│ From  Velocity view · the reply ›    │  ← back to the message it came in
│ Size  PNG · 780 × 1688 · 214 KB      │
│ ( ‹ )      1 of 24      ( › ) (↗ Full size)
└──────────────────────────────────────┘
```

### Laptop

The room keeps its column on the left. The Library sits in the views pane on the right, as Docs and History do today. A tapped output opens as a **side sheet between them**. The Library row it came from stays visible, marked by the brand edge and `state.selected`, so ‹ and › walk the list in place. The laptop frame in the sketch shows a PR previewed: its state, title, summary, size and branch, with **Open on GitHub** at the foot.

## 3. Why this shape (Iris's reasoning)

Three ways to show "what a reply delivered" were compared at 360 px:

| Option | Reads well for | Fails at |
|---|---|---|
| **A. A titled list of rows at the foot of the reply** (chosen) | Mixed kinds: a PR, a report and a picture side by side. Every row has a name and a 44 px target, and the rows are the same as the Library's | Pure picture sets, which are less vivid than a grid. The thumbnail in each row and the preview's ‹ › make up for it |
| B. A thumbnail strip, as `PictureStrip` draws pasted pictures today | Pictures | A PR or a report has no picture, so it would become a grey tile with a caption: text in a box, worse than a row |
| C. Inline chips inside the reply's sentence | Short replies | Wrapping chips of uneven width on a phone, a separate design from the Library's rows, and nothing tells you where the outputs end |

A wins for these reasons:

- **One row grammar everywhere.** It's the same row in the reply, the Library and the preview header, so the operator learns it once.
- **Every row has a name, so mixed kinds work.** No kind has to pretend to be a picture.

Other choices:

- **Kinds are shapes, never colours** (rule 5). A frame with a hill is a picture. A frame with a play mark is a recording. Three joined nodes are a pull request. A pen nib is a design. Lined paper is a report. A page with a folded corner is any other file. Glyphs are set in `ink.secondary`. Pictures and recordings show their own first frame in the tile instead of the glyph; a 32 px tile (`size.preview.toolbar`) is a real sight of the thing.
- **A PR shows its state with the existing status glyphs.** Open is `waiting`, merged is `done`, and closed without merging is `idle`. The state word sits beside the glyph, because a phone has no hover. A PR never uses `attention`, which stays reserved for a Card. Every other kind shows its kind word in that slot instead.
- **At most three rows per reply.** After three comes "N more in the Library ›", which opens the Library filtered to that message. A worker that emits 30 screenshots can't bury the conversation.
- **The Library is a list, not a grid.** "Glyph, name, who, when" is a row. A grid would hide who and when or shrink them below `type.small`. The Pictures filter keeps the same rows; a grid toggle for pictures alone is deferred (§8).
- **Grouped by day in the operator's local time**, newest first: Today, Yesterday, then weekday and date. Times are Pacific, never UTC.
- **Filters are kinds, with counts.** The choices are All, Pictures (recordings included), PRs, Designs, Reports and Files. A kind with nothing in it is hidden. On a laptop a "Find an output" field searches by name. On a phone, search is skipped until a Project has more than about 40 outputs; the filters carry it until then.
- **Who is the persona insignia** (DESIGN.md §5, Who), followed by the name. It is never a raw agent identity.
- **The preview is a sheet, not a new page.** It sits on the Overlay layer. Escape or ✕ returns focus to the row that opened it. ‹ and ›, the arrow keys and a swipe move through the current filter's list. "From" links back to the message and thread it came in, so an output never loses its context.
- **Preview by kind:**
  - Pictures fit the sheet over `preview.light` or `preview.dark`, whichever the capture was taken on, with the alt text always shown underneath. Pinch zooms, and Full size opens the file.
  - Recordings play in the native `<video>` or `<audio>` element with its controls. They never autoplay, and any captions shown come from a `.vtt` file beside the recording.
  - PRs show their state, title, summary, size and branch, all from the snapshot taken when the output was recorded, plus Open on GitHub.
  - Designs and reports render their Markdown snapshot with the app's `Markdown` component, plus Open the PR when they came with one.
  - PDFs and other files show name, type and size with Open, which uses a new tab. They are never embedded.
- **It informs and asks nothing** (§6.4). An output never raises a Card, a ping or an arrival pulse. A new output appears quietly in the Library and in its reply.

## 4. Where outputs come from, and why it isn't git

The Library reads **only** `<workspace>/assets/<project>/`, the store `src/assets/workspaceAssets.ts` already owns. Two pieces are added to that store:

1. **A ledger, `library.jsonl`**, at `<workspace>/assets/<project>/library.jsonl`. It has one line per output and is append-only. The loop writes a line when a task's worker finishes. It reads the worker outcome's `links` and any assets the task added with `arcadia asset add`. Each line looks like this:

   ```json
   {"id":"out_…","kind":"picture|recording|pr|design|report|file",
    "title":"Velocity on a phone","by":"cody","at":"2026-12-13T16:12:00-08:00",
    "task":"task_…","thread":"…","message":"msg_…",
    "asset":"design/library/phone-reply-light.png","alt":"…",
    "url":"https://github.com/…/pull/3531",
    "pr":{"number":3531,"state":"open","branch":"…","summary":"…","files":12,"add":840,"del":16},
    "snapshot":"outputs/out_….md"}
   ```

   A PR is a ledger line with a `url` and a small `pr` snapshot. A design or report written as a Markdown file in a PR is copied into the store as a `snapshot`. The Library never opens a checkout, never runs `git` and never reads `docs/` from a branch, so a design shows the same whether its PR is open, merged or closed.

2. **A PR's live state** (open, merged, closed) comes from the PR flow the app already reads (`usePrFlow`, from GitHub's API, not git). When that read has nothing, the snapshot's state is shown with the `stale` mark (DESIGN.md §3, Interaction states). It is never guessed.

The reply's Outputs part is a new `MessagePart`, `{ kind: "outputs", ids: string[] }`, which points into the same ledger. That gives the reply and the Library one source.

## 5. Screen readers, voice and the keyboard

- **The reply's part** is a `<section aria-label="Outputs, 3">` holding a list. Each row is one link, named in full, for example: "Velocity on a phone, picture by Cody, today 4:12 PM. Opens a preview." A PR row reads like this: "Pull request 3531, Project and Portfolio velocity, open, waiting for review, by Cody."
- **The Library** is an `h2` "Library", followed by the filters as a `role="group"` of toggle buttons (`aria-pressed`) whose names include their counts, then an `h3` per day and a list under each. Each row has the same accessible name as in a reply.
- **The preview** is a `role="dialog"` named after its title and kind. Focus moves to its heading. "1 of 24" is `aria-live="polite"`, so ‹ and › announce the new item. A picture's alt text is visible text, not only an `alt` attribute, which helps deaf and sighted operators too. Recordings without captions say "No captions" beside the player.
- **Voice** (UX-VISION §5) needs these phrases, all of them reads, so nothing waits for a yes:
  - "What did we make today?" reads the day's count by kind and who made each, for example: "Today Arcadia made 5 outputs: 2 pull requests, 1 picture, 1 design and 1 report, by Cody and Iris."
  - "Show the library" opens the Library.
  - "Open the latest picture" or "open PR 3531" opens a preview.
  - "Next" and "previous" move the preview. "Describe it" reads a picture's alt text.
- **Keyboard:** Tab moves to a row, Enter opens it, Escape closes the preview, and ← → move within it.
- **Reduced motion:** the sheet cross-fades instead of sliding.

## 6. Empty and edge states

- **No outputs yet:** "Nothing made yet. Pictures, pull requests, designs and reports appear here as the crew finishes work." No illustration is shown.
- **An asset file missing from the store** (deleted by hand): the row stays, its tile shows the kind glyph with the `unknown` diamond, and the preview says "The file is no longer in the workspace." The row is never silently dropped.
- **A reply from before this ships** has no Outputs part. Nothing is backfilled from git. A one-off import from the store's existing `design/…` assets is deferred (§8).

## 7. What the build needs (not built here)

| Need | Where | Note |
|---|---|---|
| The `library.jsonl` ledger, with read, append and per-message lookup | `src/assets/` beside `workspaceAssets.ts` | Append-only. Ids are stable. Lines whose `asset` key is unsafe are rejected with the existing `safeAssetKey` |
| Writing the ledger lines and the `outputs` part when a task finishes | `src/loop/` (where the worker outcome is recorded) | The kind comes from the asset's extension, a GitHub PR URL, or a `.md` under `design/` or `reports/`. The `by` field is the task's persona |
| `.md` (served as `text/markdown`, rendered by the app, never as HTML) added to `ASSET_TYPES` for snapshots | `src/assets/workspaceAssets.ts` | `.vtt` is needed too, for captions |
| `MessagePart` `{ kind: "outputs"; ids: string[] }` | `apps/web/src/contract/operator.ts` | An old client that sees the new part ignores it |
| `GET /api/v1/projects/:slug/library?kind=&message=` | Operator app server | Reads the store only, with no model call. Files are still served by the existing `/api/v1/assets/…` route |
| An `OutputRow`, an `OutputsPart`, a `Library` view, an `OutputSheet`, and the `library` tab, plus `#/p/:slug/library` and `#/p/:slug/output/:id` | `apps/web/src` | Uses existing tokens and `StatusGlyph`. Six kind glyphs join the glyph set. **No new tokens** |

Like every other new piece of the app, it ships behind an off-by-default switch.

## 8. Deferred, each with what would bring it back

A proposed extension, a project's links to where it runs (live sites, previews, dev servers, tools) at the top of this view, is specified in [where-it-runs.md](where-it-runs.md).


- **A grid view for Pictures.** Revive it when a Project has more than about 40 pictures and the operator scrolls for them.
- **A portfolio-wide Library.** Revive it when the operator asks "what did we make this week?" across Projects.
- **Importing existing `design/…` assets into the ledger.** Revive it if the operator wants the history from before this ships.
- **Search on phones.** Revive it when a Project passes about 40 outputs.
