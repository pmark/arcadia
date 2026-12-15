# Assets: keep development media in the workspace

Arcadia is an open-source Project and is run like any other Arcadia Project:
its repository holds code and the documents people read. Pictures,
recordings and other media made while working (design screenshots, QA
captures, concept art, report evidence) belong to the Project's
**workspace**, not to the repository. They are large, they churn, they are
often private to the operator's setup, and git keeps every version forever.

## Where they go

Each workspace has an asset store:

```
<workspace>/assets/<project slug>/<folder>/<file>
```

A document cites one by its ref, `asset:<project>/<folder>/<file>`, for example
`asset:arcadia/design/task-session/1-task-live.jpg`.

| Kind | Folder |
|---|---|
| Design mockups and screenshots (Iris, design briefs) | `design/<slug>/` |
| QA and end-to-end captures | `qa/<topic>/` |
| Report and investigation evidence | `reports/<report>/` |
| Draft Markdown reports, as verified revisions (`arcadia report deliver`) | `drafts/<name>/` |
| Pictures pasted into the operator app's companion (kept when sent) | `chat/<yyyy-mm-dd>/` |
| Anything else | `evidence/` |

## Commands

```bash
arcadia asset add design/task-session shots/*.jpg   # copy in; prints each asset: ref (and app link)
arcadia asset list design/task-session              # what's stored
arcadia asset path asset:arcadia/design/task-session/1-task-live.jpg   # local file + app link
```

`--project <slug>` picks the Project; by default it is the `slug` in the
nearest `PROJECT.md`. `--workspace <path>` picks the workspace; by default
Arcadia resolves it as for every command. `add` refuses to overwrite unless
`--replace`.

## Seeing them

The operator app serves the store read-only at
`/api/v1/assets/<project>/<folder>/<file>`, so on the host's Tailnet an asset
opens in the browser (`arcadia asset path` prints the link when the loop's
app URL is set). The route serves only plain media files inside the store:
no links out of it, no other file types, and SVGs can't run scripts.

In a document, write the description and the ref, not an image link:

```markdown
| Task sheet with the Now strip (`asset:arcadia/design/task-session/1-task-live.jpg`) | ... |
```

Readers without the workspace still get the description; the operator and
the Project's agents can open the file.

## Draft reports

A Markdown report an agent writes in a worktree (a draft Design, a draft
Plan, an investigation) is not media, but it is often private and not ready
to commit, and the worktree it sits in is disposable. `arcadia report
deliver <file>` keeps it in the asset store as a revision of its Project:

```
<workspace>/assets/<project>/drafts/<name>/ledger.jsonl
<workspace>/assets/<project>/drafts/<name>/<sha256>.md
```

- **Permitted:** a plain `.md` file inside the checkout, valid UTF-8, up to
  1 MiB, delivered to the checkout's own Project. Refused: anything on the
  repository's `denied_context_paths` (`.arcadia/context-policy.json`) and
  always `.git/`, `node_modules/`, `.env*`; `..` traversal; links, and
  folders that lead out of the checkout through one.
- **Verified:** a delivery writes a `pending` line, then the bytes (fsynced,
  renamed, read back), and only when their SHA-256 matches an `available`
  line. Cut off between the two, it stays pending; delivering again
  completes it. The same bytes again are the same revision, so a retry adds
  nothing. Different bytes are a correction: a new revision that supersedes
  the last; every earlier one stays and opens with `--revision`.
- **States, from evidence only:** `local` (in a checkout, never delivered),
  `pending` (not verified yet: nobody can open it), `available` (bytes match
  their hash), `stale` (available, but the local file has changed since),
  `missing` (the store lost or altered the bytes; they are never served).
  Only the store is read, never the worktree path, so saying a report is
  available is the delivery evidence.
- **Opening:** `arcadia report open <name>` from any checkout of the Project,
  and the operator app's Docs view, under "Draft reports" (path
  `report:<name>`, with its revision and hash). Both give the same bytes. The
  `/api/v1/assets/` route never serves Markdown, and another Project can't
  see the report.

## What stays committed

Media the repository truly needs: what ships. Today that is the public site
(`site/`) and the apps' own UI (`apps/`). `scripts/committed-media.json` lists
those roots. CI (`pnpm check:large-files`) fails a PR that tracks raster
images, video, audio or PDFs anywhere else. To commit one anyway, add its
path to `files` in that list and say why in the PR. Text formats (SVG
diagrams, JSON, Markdown) are not media and stay in the repository as usual.

Files over 1 MiB still need `scripts/large-files-allowlist.json` (#2488).

## Moving existing media out

1. `arcadia asset add <folder> <files...>` and check each copy (`cmp`).
2. `git rm` the files.
3. Replace each image link with its description and `asset:` ref.
4. `pnpm check:large-files` passes.

Git history still holds media that were committed before; rewriting history
is a separate, operator-approved step.
