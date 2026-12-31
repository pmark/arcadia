---
arcadia: v1
type: proposal
project: arcadia
question: Should any project be able to run Lab experiments, with the arcade moving out of the Lab into a repository of its own as the first project to use them?
---

# The Lab in any project, and the arcade in its own repository

Status: plan written 2026-12-30. The operator said yes to the split that night: the Lab as a feature any project can switch on, the Lab repository for ideas without a project, the arcade in its own repository, and publishing in Arcadia's core. The operator then made the arcade's repository. Step 1's machinery is built (2026-12-31; how it works: the Experiments section of [apps/web/README.md](../../apps/web/README.md)), except that the Lab's code hasn't moved into one folder (`docs/not-built.json`, NB-lab-code-one-folder). Step 2 is built (2026-12-31; the project's switch and page, in the same section): it hasn't yet been tried in the installed app on a real project. Steps 3 to 5 are not built. It grants no authority to publish. Why the Lab exists: [docs/lab/README.md](../lab/README.md).

## What the operator asked

> Come to think of it, why shouldn't the Lab functionality be available for any project? The first real usage of the Lab project, for me personally, is to rapidly iterate on dozens of video games and publish an arcade website. So really what we should probably do is create a dedicated repo for the arcade site and then use the Lab to build the games, then publish using Arcadia's [soon to be] built-in facilities for deployment and hosting.

Then: "I want the arcade site up pronto". The direction is the operator's. The details below are recommendations.

## How it would work when it is done

1. In any project you turn on **Experiments**. The project then has **Try something new**, a page for each experiment and the idea board, as the Lab has now.
2. You describe an idea, open it on your phone, and change it by talking.
3. You **keep it**, and the crew works it into the product. Or you leave it, and it bothers nobody.
4. The arcade is an ordinary project that uses this. Its experiments are games. Keeping a game puts it on the arcade's site, and you press **Publish**.
5. The Lab is still there for ideas that don't belong to any project.

## What is true today

Checked in the code on 2026-12-30.

- **Arcadia finds one Lab.** It takes the first project marked as a Lab (`look()` in `apps/web/server/lab.ts`). A second one would be ignored.
- **An experiment is known only by its name.** Its address, its private key, its saves and its idea board all use the name alone. Two projects with a "maze" experiment would share saves.
- **A new experiment is pushed straight to `main`.** That is fine in the Lab. In a project whose `main` goes live, or whose checks cost money, it is not.
- **The arcade started in the Lab** and was the Lab's own site. Its games, their source and the site are now being copied to a private repository of their own.
- **The Lab can already publish its site**, on the operator's press. Only a Lab can, until publishing moves to core.
- **Make it a project** moves one experiment's folder. It can't move the arcade, which is many folders, a site and a build.

## The choices that matter

| Question | Recommended | Why not the other way |
|---|---|---|
| Where do a project's experiments live? | In that project's own repository, in `experiments/` | Keeping them all in the Lab is less work, but then they can't use the project's own code, and the work is split across two places |
| How does an experiment start in a project that isn't the Lab? | On a branch with a pull request, playable from the crew's copy at once | Pushing to `main` could put a product live or run paid checks |
| Can experiments reach customers? | Never by themselves. Turning Experiments on is refused until the project's published folder is known to leave them out | A hidden page on a live site is still public |
| Is it on for every project? | Off until you turn it on for that project | Most projects don't need another screen |
| What about public repositories? | Say plainly, before the first one, that anyone can read the experiment | The Lab is private, so people will expect the same |
| Does this need a plugin system? | No. Put the Lab's code in one folder with a real off switch as part of step 1 | Nothing here needs one, and it would delay the part that helps |

## The arcade goes public first

It doesn't wait for anything below. Its repository holds the games, the site, its builder and its own Cloudflare settings, so it can be published from the operator's Mac on the operator's word for one exact version.

- **Use an address that doesn't need the arcade's name** and can last, such as `arcade.` on a domain the operator already owns. A player's saves belong to the address they played at, so changing it later loses saves and breaks shared links.
- **When the name is chosen**, change one line in the site's settings and publish again.
- **Don't publish it from the Lab as well.** Operator can do that today, but it would need a second move later, with the address and its records handed over.
- This is the site only, not an app.

## Order of work after that

**First, being planned elsewhere:** publishing moves out of the Lab and into Arcadia's core, so any project can preview and publish a site. This plan starts after it and doesn't repeat it.

### 1. Let the Lab's machinery work for more than one project

Done when:

- Experiments belong to a project. Two projects can each have one called "maze", with separate addresses, saves and idea boards.
- Every existing Lab address, save, idea and preview works as before, and the existing Lab tests pass without being weakened.
- Outside the Lab, a new experiment starts on a branch with a pull request. A test shows nothing is pushed to `main`.
- An experiment still runs in its sandbox and can't read Arcadia or another project.
- The Lab's code sits in one folder. Switched off, its menu entry goes too, and publishing still works.

### 2. Put Experiments in a project's page

Iris designs it first, phone first, reusing the Lab's screens instead of adding new ones.

Done when:

- Experiments can be turned on for a project, and turning them off hides them and deletes nothing.
- Turning them on is refused, with the reason, while the project's published folder could include them.
- For a public repository, it says before the first one that anyone can read it.
- **Keep it** starts ordinary work in that project, naming the experiment. **Make it a project** still works.
- A project can offer its own starters. The arcade's would be a [Web Game DSL](https://github.com/pmark/web-game-dsl) game.
- It works in the installed app at 390 and 1440 pixels with a real project.

### 3. Let any project have a site made of pieces

The Lab's **Your site** screens (switch a piece on, arrange a page, see plays) become available to a project whose site is built that way.

Done when:

- A project with a `site/site.json` gets **Your site**, and the Lab's own works as before.
- It publishes through Arcadia's core publishing, only on the operator's press.
- Play counts and **Hot now** stay with the site they belong to.

### 4. Make the arcade an ordinary Arcadia project

Its repository exists. This step brings it into Operator with the features above. A game's own source lives in it. The engine, and any mechanic many games share, stay in Web Game DSL.

Done when:

- The arcade is a project in Operator, with Experiments on and **Your site** for arranging its pages.
- Arcadia's core publishes it at the address it already has and to the same Worker, so shared links, players' saves and play counts carry on. The first press after the change is tried on a copy first.
- The operator can see its play counts, which the site keeps from the first day.
- A new game goes from a sentence to a playable trial to the public site without leaving the arcade's project.

The same games are also playable on Web Game DSL's own site, from copies in its `demos/`. Once the arcade is live, that site should keep a few as examples and link to the arcade for the rest, so no game has two sources. That change belongs to the Web Game DSL project.

### 5. Tidy the Lab

This one can happen any time after the operator has seen the arcade live.

Done when:

- The Lab's copy of the arcade is gone from its `main`, in one pull request that can be undone. History keeps it.
- Every other experiment, its saves and its idea board are untouched.
- The Lab's **Your site** still works, empty, for anyone who wants to share a few experiments from it.

## What this leaves alone

- The arcade's name, which the operator is choosing.
- The arcade as an app, and the phone app made from a Lab site.
- Web Game DSL, which stays a public library. Games use it as a package.
- A shared arcade across operators.

## What could go wrong

- **Too many screens.** If Experiments makes a project's page busier for people who never use it, it has failed. It is off by default for that reason.
- **Experiments that never end.** Ten projects could each gather a pile. They never count as waiting work, and never ask for attention.
- **Two copies of the arcade.** Until step 5 the Lab still has one. Its documents say to change games only in the arcade's repository.

## Question for the operator

**Recommended:** publish the arcade now, then queue steps 1 to 5 in this order once publishing has moved to core.
