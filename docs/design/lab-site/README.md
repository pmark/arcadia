# An operator's own site, from the Lab

**Status:** approved design for the loop Plan "Operators' own Lab sites" (Iris, 2026-12-26). The operator's words: "I want the Arcadia Lab to make it easy for operators to create and update their own site containing their own curated collection of content. Each module should be easy to embed anywhere, and Arcadia operators would be able to embed other operators' content in their own sites if they choose. I think I'm envisioning a simple CMS." Then, on this design: "Great! Let's proceed. I want it to be governed by Arcadia so that it can be built unattended, asking me for my attention only when necessary."

This document grants no authority to publish. Every publish is the operator's own press. Guides: [DESIGN.md](../../../DESIGN.md) and the web interface guide, revision 2, which has no filled-in review, so this is disclosed design advice and not a conformance claim. Layouts and looks are taste.

Pictures (workspace asset store; samples of content, not a required style):

| What | Ref |
|---|---|
| Front page and feed | `asset:arcadia/design/lab-site/1-front-page-and-feed.png` |
| Feed and wall | `asset:arcadia/design/lab-site/2-feed-and-wall.png` |
| Gallery and a piece's own page | `asset:arcadia/design/lab-site/3-gallery-and-piece-page.png` |
| A second look, and another operator's site | `asset:arcadia/design/lab-site/4-night-look-and-another-operator.png` |
| The three Operator app screens | `asset:arcadia/design/lab-site/5-operator-app-screens.png` |

## 1. The model

- **Piece.** One Lab experiment, a link to something elsewhere (a finished product, a shop page), a post of only words, or a piece borrowed from another operator's site. Every own piece gets its own page.
- **Size.** Every piece can be shown four ways: **Play here** (runs in the page), **Card** (picture, name, one line), **Banner** (wide and short), **Button** (fits in a sentence). The operator's own pages use the same four that others embed.
- **Page.** A list of pieces with one layout: **Front page** (placed by hand in small, medium, large), **Feed** (newest first, with posts), **Wall** (uneven columns, filters), **Gallery** (one large, a strip to browse).
- **Look.** Type, colour and shape for the whole site. Changing a look or a layout never changes a piece or its place.

## 2. Rules that hold everywhere

1. **Hidden until shown.** An experiment is on the public site only when the operator switched it on. Off, missing or unreadable all mean hidden.
2. **Only what is needed leaves.** The public build copies only known web file types of the shown pieces, plus the shared `experiments/_lab/` files a shown piece uses. It never holds `notes/`, tests, check scripts, package files, patches, Markdown, dotfiles, links out of the folder, or any file of a hidden experiment. Its file list is checked before it is sent.
3. **A piece can't reach anything else.** Every running piece sits in a sandboxed frame with an opaque origin, on the operator's own site too. Its raw files also carry a sandbox CSP and CORS headers, so opening one directly is no way around the frame. It can't read the site, another piece or another piece's data.
4. **Saved data stays with the visitor.** On the public site `lab.get`, `lab.set`, `lab.remove` and `lab.keys` go by message to the frame's shell, which keeps them in that visitor's own browser (IndexedDB), apart for each piece, and says so when the browser runs out of room. The public site has no server store for pieces. The Operator app's local store is unchanged.
5. **No tracking.** No cookies, no accounts and no third-party requests made by the site itself (fonts are served with it), except to the maker's site for a borrowed piece. A piece's own requests are its own.
6. **Nobody else's words run.** Text and addresses from another site are treated as plain text and `https:` links only.
7. **Publishing is a press.** Building, previewing and testing never publish. Tests use a stand-in for Cloudflare.

## 3. What is kept in the Lab repository

```
site/site.json        name, address, look, pages, and one entry per piece
site/posts/*.md       one post per file: title (optional), date, words
site/covers/<piece>.* a piece's picture, when the operator or a capture set one
```

`site.json` carries a `version`. Each piece entry holds its kind, whether it is shown, whether others may embed it, its title and line when they differ from the experiment's own, its type (game, puzzle, music, art, tool, other), and for a link or a borrowed piece its address. Reading is tolerant: an unknown field is kept, a broken entry is skipped and named. Files are written whole, then renamed, and committed to the Lab the way new experiments are.

## 4. Public addresses

| Address | What |
|---|---|
| `/` and `/<page>/` | The operator's pages |
| `/<experiment>/` | The piece's own page |
| `/play/<experiment>/` | The shell that runs the piece in its sandboxed frame; what embeds load |
| `/embed.js` | Turns one pasted line into any of the four sizes |
| `/lab-site.json` | Public list of the shown pieces others may embed, readable from any site |
| `/feed.xml` | The feed, for feed readers |

A page can't take the address of an experiment, shown or hidden, or `play`: naming it so is refused with a plain reason and a free suggestion. If an experiment later takes a page's name, the page keeps its content and moves to the next free address, and the operator is told.

The pasted line is `<script src="https://<site>/embed.js" data-piece="<name>" data-show="player|card|banner|button" async></script>`, with a plain `<iframe>` offered for places that refuse scripts. A piece with embedding turned off answers `frame-ancestors 'self'` and is absent from `/lab-site.json`.

## 5. The builder

One script builds the whole public site from the Lab folder into a fresh output folder, `public-site/`, with relative links: plain HTML, CSS and a little JavaScript, with no framework. It is the only source of what is published. The Lab's `wrangler.jsonc` points at that output and never at `experiments/`, so a deploy made any other way can't publish a hidden experiment. The template's workflow checks and never deploys. A Lab made before this is brought up to date by the Operator app when the operator first opens **Your site**; files the operator changed by hand are left and named. With this feature on, the app does this before any push of its own to the Lab, a new experiment's included. The first commit it pushes already carries both the changed `wrangler.jsonc` and the workflow without its deploy job, so no push in between can deploy `experiments/`; if either can't be changed, nothing is committed or pushed and **Your site** names the file. **Publish** never trusts the Lab's copies: it runs Arcadia's own builder with a Wrangler config made beside the output, and is refused while the Lab's own deploy files could still publish `experiments/`.

## 6. The Operator app, phone first

Reached from the Lab as **Your site**. Three screens:

- **Your site** (`#/lab/site`): the pages as small layout pictures, **Add a page or a piece**, then every experiment with a switch and one status line ("On your site", "Goes up when you publish", "Only you"). A shown piece opens to "Others can put it on their sites" and its plays. A bar at the bottom says how many changes only the operator can see, with **Publish**.
- **Arrange a page**: the page as visitors will see it. Tap a piece, then Small, Medium, Large, Earlier, Later, Take off, Undo. **Or say what you want** sends the words to Iris, who changes the arrangement or the look as a pending change with Undo.
- **Add to your site**: one box that takes any `https:` address or a written post, then the Lab's hidden experiments. An address that is another Arcadia site lists its pieces to add.

**Preview** serves the exact build privately from the Operator app, on an opaque origin that can't call the operator API; saves there last only while the page is open, and it says so. **Publish** shows what will change (pages, pieces newly public, pieces taken down), builds, sends it to Cloudflare from this host, checks that the live site answers with the new version, and says so with the link. If anything fails the old site stays up and the message says why.

A Lab deployed the old way shows every experiment until the first new Publish. Publish says so, replaces it only on confirmation, and never deletes its saved data silently. The confirmation also says that visitors start fresh, because the new site doesn't read what the old one saved on the server.

## 7. Borrowing

The operator pastes another site's address and picks a piece. The site keeps only its address, title, maker and picture address. It always runs from the maker's site, with the maker's name and link. When the maker takes it down or turns embedding off, it disappears from the borrower's pages by itself. The operator is told before adding that the maker can change it later, and can hide it in one tap. The host's fetch of another site allows public `https:` addresses only, with a time and size limit, and never a private or local address.

## 8. Plays

Plays and minutes played per piece, by day, counted on the operator's own Cloudflare Worker, with the site it was played on (host name only). No visitor is identified and no cookie is set. New players are counted per browser: the browser itself remembers only that it has played a piece, and sends a yes or no. Daily totals per piece are kept for good, so growth can be shown later; which site a play came from is kept for 35 days. Counts are shown to the operator in the app. Visitors see them too, unless the operator turns that off: "Hot now" at the top of the front page, and a piece's plays, new players and growth over the last 7 days, only once it has 20 plays in them. Anyone can fake a play, so public numbers say "about". Obvious repeat counting from one page is dropped; the numbers are described as approximate.

## 9. A phone app

The operator's words (2026-12-28): "I want to be able to adapt a Lab site to be packaged with Capacitor for native apps so that I can launch an arcade app."

`scripts/build-app.mjs` turns the shown experiments into the web files of one Capacitor app, in the Lab's `app/`. It reuses this builder for what may leave, so rules 1, 2 and 6 hold unchanged. Building sends nothing to a store; that stays the operator's own press.

- **All of it is inside.** A piece that loads code or styles from the internet is left out, named; one that asks it for a picture, a sound or data is kept, and named where the builder can see the address. Every page, the wall's included, carries a policy that allows only the app's own files, so it works with no connection. (A worker a piece starts from a file of its own isn't held by that policy, and neither is a link that leaves the page: Capacitor opens a web page in the phone's browser. On iPhone that is only a link for a new window or the whole page; one inside the piece's frame does nothing.) The app itself sends nothing anywhere, and plays are not counted.
- **Rule 3 is different here.** A piece runs in a frame of the app's own origin, not an opaque one. Capacitor's web view sends no CORS headers for the app's files, so in an opaque frame module scripts and fonts fail and `localStorage` is lost. A piece could therefore reach the app's page and another piece's saves. Everything in the app is the operator's own, chosen and shipped by them; a borrowed piece is never in it.
- **Saves outlive the web view.** `lab.*` and `localStorage` are both kept, apart for each piece, in the app's settings store, which the system doesn't clear when space runs low. `lab.set` answers once that copy is made. A `localStorage` write is copied just after, so the web view's own value is always the newer one, and the copy only fills in what the system cleared. IndexedDB a piece opens itself is neither copied there nor kept apart.

## 10. Done when it holds together

A made-up Lab with a hidden experiment, notes pictures, a data-keeping game, a link, a post and a borrowed piece builds, previews and runs on a phone (390 and 320 wide) and a laptop, in both looks, with the hidden things absent from the output byte for byte. A second made-up site on another address embeds a piece in all four sizes and borrows one.
