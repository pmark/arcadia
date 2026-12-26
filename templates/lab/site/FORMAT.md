# The site's files, version 1

`node scripts/build-site.mjs` reads these files and builds the public site into
`public-site/` (Git ignores it). Building publishes nothing. Nothing is on the
site until its piece is listed here with `"shown": true`.

## site/site.json

```json
{
  "version": 1,
  "name": "My Lab",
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
| `name` | The site's name, on its front page. |
| `pieces` | One entry per piece, in front-page order. |

Each piece:

| Field | Meaning |
|---|---|
| `id` | Small letters, numbers and dashes. For an experiment, its folder in `experiments/`; for a post, its file `site/posts/<id>.md`. Unique. `play` and `posts` are kept for the site itself. |
| `kind` | `experiment` (the default), `link`, `post` or `borrowed`. |
| `shown` | `true` puts it on the site. Anything else, or no entry at all, keeps it hidden. |
| `embed` | `false` keeps other sites from embedding it. Default `true`. |
| `title`, `line` | When they differ from the experiment's own `title` and `about`. |
| `type` | `game`, `puzzle`, `music`, `art`, `tool` or `other` (the default). |
| `address` | For a `link` or `borrowed` piece: an `https:` address. |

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

The builder adds, for each shown experiment, `play/<id>/index.html`: the shell
that runs it in a sandboxed frame (no `allow-same-origin`) and keeps what it
saves in the visitor's browser (`play/shell.js`). The Lab's own
`experiments/_lab/lab.js` never leaves: the site's `_lab/lab.js` asks that
shell instead of a server. `_headers` gives each shown experiment's files and
`_lab/` a sandbox CSP and `Access-Control-Allow-Origin: *` (so modules and
fonts load from the frame's opaque origin), and its shell a CSP that frames
only the site's files. With `"embed": false`, both answer
`frame-ancestors 'self'`. Cloudflare reads up to 100 rules, so a site shows up
to 49 experiments at once; a build with more stops and says so.
