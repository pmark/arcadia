# Lab

Quick experiments, each one a page you can open right away. Made and kept by
[Arcadia](https://github.com/pmark/arcadia): its Operator app made this
repository from `templates/lab/`, serves every experiment on your own machine,
and can promote one that earns it into a project of its own.

## How it is laid out

```
experiments/
  _lab/lab.js          the Lab's little library: a key-value store every experiment can use
  <name>/index.html    one experiment; everything it needs sits in its folder
  <name>/experiment.json  its title and one line on what it is for
site/site.json         your public site: which pieces are shown, in what order
site/posts/<id>.md     a post of only words
site/covers/<id>.png   a piece's picture (a piece without one gets a drawn title card)
site/FORMAT.md         what those files may hold
scripts/build-site.mjs builds public-site/ from only the shown pieces
scripts/site/          the site's pages and stylesheet, its two looks, its font, the
                       shell each shown piece plays in, and the site's lab.js
scripts/serve-site.mjs serves public-site/ on this machine as Cloudflare would
worker/index.js        one Cloudflare Worker serves public-site/; it keeps no data
wrangler.jsonc         that Worker's settings
lab.json               marks this repository as an Arcadia Lab
```

An experiment is a folder with an `index.html`. It can be one file, or a few
files beside it. A build step is welcome only when the experiment's own
folder builds to static files by itself; most experiments never need one.

## Starting a game

In the Operator app's **Try something new**, choose **A game 🎮**. The
experiment then starts as a small game that already plays: Phaser 4, an
optional Three.js background, and Preact buttons on top. All of it comes
from a CDN, so there is no build step. Its `game-settings.js` holds the
emoji, speeds, colours and sounds, so it's the file to change together.
`GAME.md` in the experiment's folder tells the agent how to grow the game.

## Keeping data

Add the Lab's library and use `lab.get`, `lab.set`, `lab.remove` and `lab.keys`:

```html
<script src="../_lab/lab.js"></script>
<script>
  const count = (await lab.get("count")) ?? 0;
  await lab.set("count", count + 1);
</script>
```

Each experiment has its own store, named after its folder. Values are JSON, up
to 64 KB each and 1,000 keys per experiment. In the Operator app they are kept
on your machine. On your public site they stay in each visitor's own browser:
a shown experiment plays at `/play/<name>/`, a shell that runs it in a
sandboxed frame and keeps what it saves in that browser (IndexedDB), apart for
each experiment. The site keeps nothing on a server. When the browser is out
of room, or keeps no data for the site, `lab.set` says it could not save, and
the experiment still runs. Opened on its own (not from `/play/<name>/`), an
experiment runs but saves nothing.

## Trying an experiment

In the Arcadia Operator app, open **Lab** and press an experiment's name. It
opens at `/lab/<name>/` on the app's own address, so it works on your phone
over the same link as the app.

## Sharing it

Nothing here is public until you show it. `site/site.json` lists the pieces of
your public site; an experiment is on it only with `"shown": true` there.
`node scripts/build-site.mjs` builds the site into `public-site/` (Git ignores
it) from only those pieces, and `wrangler.jsonc` serves that folder, never
`experiments/`. Building publishes nothing, and a push to `main` only checks
the Lab: the site goes to Cloudflare only when you publish it yourself
(build, then `npx wrangler@4 deploy` here; the Operator app's **Publish** is
coming to do both from your phone). A shown experiment then plays at
`https://lab.<your-subdomain>.workers.dev/play/<name>/`; any other site can
frame that address unless the piece's `"embed"` is `false`. Each piece also
has its own page at `/<name>/`, and the site's pages (front page, feed, wall,
gallery; see `site/FORMAT.md`) are plain HTML in one of two looks, newsprint
or night. The feed is also at `/feed.xml`. To try the built
site first, `node scripts/serve-site.mjs` serves it at `http://127.0.0.1:8788/`. Put that address (without
the name) in `lab.json` as `url`, and the Operator app shows a share link
beside every experiment.

## Graduating

When an experiment deserves to grow, press **Make it a project** in the Lab.
Arcadia makes a new private repository from the experiment's folder, keeping
its history, and registers it as a project of its own. The experiment stays
here as it was.
