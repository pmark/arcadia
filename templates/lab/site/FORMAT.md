# The site's files, version 1

`node scripts/build-site.mjs` reads these files and builds the public site into
`public-site/` (Git ignores it). Building publishes nothing. Nothing is on the
site until its piece is listed here with `"shown": true`.

## site/site.json

```json
{
  "version": 1,
  "name": "My Lab",
  "address": "https://lab.example.workers.dev/",
  "look": "newsprint",
  "pages": [
    { "id": "front", "layout": "front", "places": [{ "piece": "hello", "size": "large" }, { "piece": "kites-are-back", "size": "medium" }] },
    { "id": "feed", "layout": "feed" },
    { "id": "games", "layout": "gallery", "title": "Games", "type": "game" }
  ],
  "pieces": [
    { "id": "hello", "kind": "experiment", "shown": true, "type": "game" },
    { "id": "shop", "kind": "link", "shown": true, "address": "https://example.com/shop", "title": "My shop" },
    { "id": "kites-are-back", "kind": "post", "shown": true }
  ]
}
```

| Field | Meaning |
|---|---|
| `version` | The format's version. Missing means 1. A newer version than the builder reads builds an empty site and says to update the builder. |
| `name` | The site's name, at the top of every page. |
| `address` | The site's own `https:` address, optional. With it the feed's addresses are absolute. |
| `maker` | Who made the site, for the feed. Default: `name`. |
| `look` | `newsprint` (the default) or `night`, each a file in `scripts/site/looks/`; or a look made from words, `{ "label", "base": "newsprint" \| "night", "scheme": "light" \| "dark", "colors": { "paper": "#rrggbb", … } }`, which takes its shape and any colour it leaves out from `base`. A look sets type, colour and shape only; it never changes a piece, its size, its place or its words. The Operator app checks a made look's words reach 4.5:1 on their ground before it saves one. |
| `hot` | `false` keeps play numbers from visitors. Otherwise a piece with at least 20 plays in the last 7 days shows about how many, its new players and its growth, and the front page opens with the three hottest ("Hot now"). |
| `pages` | The site's pages, below. Missing means one front page with every shown piece. |
| `pieces` | One entry per piece. |

Each page:

| Field | Meaning |
|---|---|
| `id` | Small letters, numbers and dashes. The first page is the site's `/`; the others are at `/<id>/`. A page never takes an experiment's name (shown or hidden), a piece's or the site's own: it moves to `<id>-2/` and the build says so. |
| `layout` | `front` (placed by hand, sizes small, medium and large), `feed` (newest first, posts in full), `wall` (uneven columns, with a filter page per type at `/<id>/<type>/`) or `gallery` (one large, a strip to browse, a stop per piece at `/<id>/<piece>/`). |
| `title` | Its name in the site's menu. Default: Front page, Feed, Wall or Gallery. |
| `places` | `[{ "piece": "<id>", "size": "small" \| "medium" \| "large" }]`, in order. A hidden piece keeps its place and isn't drawn. Missing means every shown piece, small. |
| `type` | Without `places`: show only pieces of this type. |

Switching a page's layout or the site's look keeps every place as it is. Every
page is plain HTML that reads without JavaScript, with relative links, and all
text from these files is shown as text.

Each piece:

| Field | Meaning |
|---|---|
| `id` | Small letters, numbers and dashes. For an experiment, its folder in `experiments/`; for a post, its file `site/posts/<id>.md`. Unique. `play`, `pieces`, `posts`, `covers` and `fonts` are kept for the site itself. |
| `kind` | `experiment` (the default), `link`, `post` or `borrowed`. |
| `shown` | `true` puts it on the site. Anything else, or no entry at all, keeps it hidden. |
| `embed` | `false` keeps other sites from embedding it. Default `true`. |
| `title`, `line` | When they differ from the experiment's own `title` and `about`. |
| `type` | `game`, `puzzle`, `music`, `art`, `tool` or `other` (the default). |
| `address` | For a `link` or `borrowed` piece: an `https:` address. |
| `date` | YYYY-MM-DD, for the feed's order. A post's comes from its file. |
| `maker`, `picture` | For a `borrowed` piece: its maker's name, and its picture's address on the maker's own site (any other is ignored, so the site asks no other host). |
| `site`, `from`, `show` | For a `borrowed` piece: the maker's site (where its `lab-site.json` is, on the same site as `address`), the piece's name there, and the maker's size it runs in, `player` (the default) or `card`. With only one of `site` and `from`, or either one wrong, it is skipped and named. With neither (an entry written before borrowing by address), it stays a plain card: its picture, its maker and a link to `address`, never running here. |

A piece's picture is `site/covers/<id>.png` (or `.jpg`, `.jpeg`, `.webp`,
`.avif`, `.gif`). A piece without one gets a drawn title card.

Reading is tolerant. A broken entry (no valid `id`, an unknown `kind`, a link
without an `https:` address, a repeated `id`) is skipped and named in the
build's output; the rest still build. An unknown field, on the site or on a
piece, is kept as it was, so a newer Arcadia's settings survive an older one.
Whoever writes the file writes it whole, then renames it into place.

An experiment that is shown but missing, without `index.html`, or without a
readable `experiment.json` with a `title` is hidden and named.

## site/posts/&lt;id&gt;.md

```markdown
---
title: Kites are back
date: 2026-12-20
---
The words of the post. A blank line starts a new paragraph.
```

`date` (YYYY-MM-DD) and some words are required; `title` is optional (the date
stands in); `version` is optional (missing means 1). Unknown front-matter
fields are kept. A post that breaks these is hidden and named. Its words are
shown as plain text: no HTML, no Markdown formatting runs.

## What leaves

For a shown experiment, only files of known web types (HTML, CSS, JavaScript,
JSON, pictures, sound, video, fonts, WebAssembly, 3D models) are copied, plus
the files in `experiments/_lab/` its pages and scripts name. A named `_lab`
file that is missing is named in the output. Never copied: `notes/`, `tests/`,
`test/`, `__tests__/`, `node_modules/`, test and check scripts, package and
lock files, `tsconfig*.json`, Markdown, patches, dotfiles, links (symbolic or
hard), and every file of a hidden experiment. The finished folder's file list
is checked once more before it replaces the last build.

A shown experiment's files are published under `pieces/<id>/` (and shared
files under `pieces/_lab/`); `/<id>/` is the piece's own page. The builder
also adds the pages, `site.css`, `feed.xml` (Atom), each shown picture under
`covers/`, and the site's font with its licence under `fonts/` (Public Sans,
SIL Open Font License; no font is fetched from anywhere else).

The builder adds, for each shown experiment, `play/<id>/index.html`: the shell
that runs it in a sandboxed frame (no `allow-same-origin`) and keeps what it
saves in the visitor's browser (`play/shell.js`). The Lab's own
`experiments/_lab/lab.js` never leaves: the site's `_lab/lab.js` asks that
shell instead of a server. `_headers` gives each shown experiment's files and
`_lab/` a sandbox CSP and `Access-Control-Allow-Origin: *` (so modules and
fonts load from the frame's opaque origin), and its shell a CSP that frames
only the site's files. Every page of the site answers `frame-ancestors
'self'`, so with `"embed": false` no other site can frame the piece, its page,
its shell or its files, however many such pieces there are. Only a piece others
may embed gets the two rules that let any page frame its shell and files, a
sandboxed one (such as another operator's Preview) included.
Cloudflare reads up to 100 rules, so up to 46 experiments may be embeddable at
once; a build with more stops and says so.

## Embedding

Each shown piece of your own (not a borrowed one) with embedding on gets four
sizes under `embed/<id>/`: `player/` (starts only when pressed and names you,
with a link), `card/`, `banner/` and `button/`. On any web page, one line makes
one of them:

    <script src="https://<your site>/embed.js" data-piece="<id>" data-show="player|card|banner|button" async></script>

`embed.js` reads only its own tag, adds one frame after it and sizes it so the
page's styles can't bend it. For places that refuse scripts, a plain `<iframe>`
of the same address works. The piece's own page has **Put it on your site**,
with both lines for each size; set `address` in `site.json` so they name your
site (without it the page fills in the address it was opened at).
`lab-site.json` lists those pieces, readable from any site, with addresses
relative to it. `site.js` starts a player when pressed, copies a line, and lets
an embed tell its frame its size.

## Borrowing

A `borrowed` piece is another Arcadia site's piece that its maker lets others
embed. The Operator app adds one from **Add to your site**: paste that site's
address, read what it says about the maker, and pick a piece. It is never
copied: on every page and at every size it runs from the maker's own
`embed/<from>/<show>/`, so in the maker's sandbox, with the maker's name and a
link to their site. The built page holds it hidden; `site.js` reads the maker's
`lab-site.json` (no cookies, no referrer) and shows it only while that list
still offers it. When the maker takes it down, turns embedding off or doesn't
answer within 8 seconds, or its frame doesn't say it is there within 12, the
piece leaves the page by itself and no gap or broken frame stays. A borrowed
piece is never in this site's own `lab-site.json`.

## site/app.json

Only for a phone app made from the site (`node scripts/build-app.mjs`).

```json
{ "version": 1, "name": "Pocket Arcade", "id": "com.example.arcade", "line": "Small games for a spare minute.", "pieces": ["hello"] }
```

| Field | Meaning |
|---|---|
| `version` | The format's version, 1. |
| `name` | The app's name, under its icon and at the top of its wall. |
| `id` | The app's id in the stores: letters and numbers between dots. It can never change once the app has been sent to a store. |
| `line` | One line under the name, optional. |
| `pieces` | Which shown experiments are in the app, in order. Missing means all of them, in the order of `site.json`. A hidden one is never in the app. Links, posts and borrowed pieces aren't either. |

The app takes the site's look, titles, lines and covers. `site/app-icon.png`, 1024
by 1024, is its icon.
