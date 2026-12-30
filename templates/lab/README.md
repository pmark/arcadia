# Lab

Quick experiments, each one a page you can open right away. Made and kept by
[Arcadia](https://github.com/pmark/arcadia): its Operator app made this
repository from `templates/lab/`, serves every experiment on your own machine,
and can promote one that earns it into a project of its own.

## What it is for

The Lab is the quickest way to find out whether an idea is worth more of your
time. You say an idea, open a page on your phone, change it by talking, and
then keep going, turn it into something real, or leave it. Leaving one costs
almost nothing, so you can try dozens.

It is a repository of its own because an idea needs a home before it has a
project. Your experiments stay in your own repository, with history, previews
and a crew like any other Arcadia project.

It isn't the place to run a product. When people start to depend on an
experiment, make it a project. More:
[What the Lab is for](https://github.com/pmark/arcadia/blob/main/docs/lab/README.md).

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
site/app.json          a phone app made from the site: its name, its id, its pieces
scripts/build-app.mjs  builds that app's files into app/, for Capacitor
scripts/app/           the app's one screen
scripts/add-games.mjs  copies built games into the Lab, each as an experiment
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

## Bringing in games made elsewhere

`node scripts/add-games.mjs <folder> [name ...]` copies built games into the
Lab. The folder holds one folder per game, each with its `index.html` and, if
it has one, a `picture.jpg` that becomes its cover. For the
[Web Game DSL](https://github.com/pmark/web-game-dsl) games, make it in a
clone of that repository:

```sh
npm ci
npm run site:build -- /tmp/games      # a folder that doesn't exist yet
```

That build takes each game's picture, so it needs Google Chrome, or
`CHROME_PATH` set to another Chromium.

Without names it takes every game. A new one stays hidden from your site; add
`--show` to switch it on. Run it again to bring the games up to date, titles
and pictures too, except any you changed in the Lab. One that is already
switched on is public with your next Publish. It never touches an experiment
it didn't add, a game whose files you changed, or a name your site already
uses for a post, a link or a page, and it says which it left alone.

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

In the Operator app, open **Lab → Your site** and switch on the experiments
you want visitors to see. Use **Preview** to try your changes privately.
Press **Publish** to review the changes, then **Confirm Publish** to make
them public. A push to GitHub only runs checks.

`site/site.json` records which pieces are shown.
`node scripts/build-site.mjs` builds the site into `public-site/` (Git ignores
it) from only those pieces, and `wrangler.jsonc` serves that folder, never
`experiments/`. Building publishes nothing. On the public site, each
visitor's saves stay in their own browser on that device. A published
experiment then plays at
`https://lab.<your-subdomain>.workers.dev/play/<name>/`; any other site can
frame that address unless the piece's `"embed"` is `false`. Each piece also
has its own page at `/<name>/`, and the site's pages (front page, feed, wall,
gallery; see `site/FORMAT.md`) are plain HTML in one of two looks, newsprint
or night. The feed is also at `/feed.xml`. To try the built
site first, use **Preview** in the Operator app. The Lab shows share links
for experiments in the verified public build.

## A phone app from the site

The shown experiments can also be one app for iPhone and Android: an arcade
wall, and one piece playing at a time. It works with no connection, and
everything a piece saves stays on the phone.

1. Write `site/app.json` (see `site/FORMAT.md`) and put a 1024 by 1024 picture
   at `site/app-icon.png`.
2. `node scripts/build-app.mjs` writes `app/`. It names every experiment it
   left out and why. The usual reason is a library from a CDN: an app holds
   all its own code, so keep a copy of the library in the experiment's folder.
3. The first time, in `app/`: `npm install`, `npx cap add ios`, for Android
   too `npx cap add android`, and then `npm run icons`.
4. `npm run ios` opens it in Xcode, `npm run android` in Android Studio. Press
   run there to play it on a phone.

After changing an experiment, do steps 2 and 4 again. Commit `app/`, with the
Xcode and Android Studio projects in it: they hold the app's version and
signing. Only its `node_modules/` and `www/` are ignored. It needs Node 24, and
Xcode 27 or Android Studio. Building sends nothing to a store.

## Graduating

When an experiment deserves to grow, press **Make it a project** in the Lab.
Arcadia makes a new private repository from the experiment's folder, keeping
its history, and registers it as a project of its own. The experiment stays
here as it was.
