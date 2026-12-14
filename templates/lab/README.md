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
worker/index.js        one Cloudflare Worker serves every experiment and keeps their data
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

Every experiment in a deployed Lab shares one address, and its store is open
to anyone who knows the address, with any tool, not only from the page. So
experiments can reach each other's stores. Graduate an experiment before it
keeps anything another shouldn't touch.

Each experiment has its own store, named after its folder. Values are JSON, up
to 64 KB each and 1,000 keys per experiment. Locally the Operator app keeps
them on your machine; once deployed, a Durable Object keeps them at Cloudflare.
Anyone with an experiment's link can read and change its store, so keep
nothing private in it.

## Trying an experiment

In the Arcadia Operator app, open **Lab** and press an experiment's name. It
opens at `/lab/<name>/` on the app's own address, so it works on your phone
over the same link as the app.

## Sharing it

A push to `main` deploys every experiment to Cloudflare Workers, once the
repository has two secrets: `CLOUDFLARE_API_TOKEN` (a token with the "Edit
Cloudflare Workers" template) and `CLOUDFLARE_ACCOUNT_ID`. Each experiment is
then at `https://lab.<your-subdomain>.workers.dev/<name>/`. Put that address
(without the name) in `lab.json` as `url`, and the Operator app shows a share
link beside every experiment.

Without the secrets the deploy step is skipped and nothing else changes.

## Graduating

When an experiment deserves to grow, press **Make it a project** in the Lab.
Arcadia makes a new private repository from the experiment's folder, keeping
its history, and registers it as a project of its own. The experiment stays
here as it was.
