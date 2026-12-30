---
arcadia: v1
type: proposal
project: arcadia
question: Should any project be able to run Lab experiments, with the arcade moving out of the Lab into a repository of its own as the first project to use them?
---

# The Lab in any project, and the arcade in its own repository

Status: plan written 2026-12-30 for the operator to read. Nothing here is built, queued or approved. It says what would happen and in what order. Why the Lab exists: [docs/lab/README.md](../lab/README.md).

## What the operator asked

> Come to think of it, why shouldn't the Lab functionality be available for any project? The first real usage of the Lab project, for me personally, is to rapidly iterate on dozens of video games and publish an arcade website. So really what we should probably do is create a dedicated repo for the arcade site and then use the Lab to build the games, then publish using Arcadia's [soon to be] built-in facilities for deployment and hosting.

The direction is the operator's. The details below are recommendations.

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
- **The arcade is already in the Lab.** Since 2026-12-29 the Lab's site is the arcade: 34 finished games, their source in `arcade/`, and two pages. Fifteen other experiments sit beside it, hidden.
- **The Lab has no public address recorded**, so as far as Arcadia knows the arcade has never been published.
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

## Order of work

**First, already being planned elsewhere:** publishing moves out of the Lab and into Arcadia's core, so any project can preview and publish a site. This plan starts after it and doesn't repeat it.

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

### 4. Give the arcade its own repository

This one waits for the operator, who asked to discuss the arcade before anything more is built for it.

**The operator's part:** press **New project** in Operator, or make an empty private repository on GitHub. A plain working name is fine: GitHub sends old links on when a repository is renamed.

**The crew's part.** Done when:

- The new repository holds the 34 games, their source and tests, the site, its covers and its builder. It starts with a fresh history and a note of the Lab commit it came from, so no other experiment's history travels with it.
- A build there and a build in the Lab give the same games and pages, checked file by file.
- All games start, change on screen and keep a save, on the check the Lab already uses.
- Operator previews the arcade from its new home. Nothing is published.

### 5. Tidy the Lab

Only after the operator has seen the arcade working from its new repository.

Done when:

- The 34 games, `arcade/` and the arcade's pages are gone from the Lab's `main`, in one pull request that can be undone. History keeps them.
- The 15 other experiments, their saves and their idea boards are untouched.
- The Lab's **Your site** still works, empty, for anyone who wants to share a few experiments from it.

## If the arcade should go public sooner

It can be published from the Lab today, with one thing to settle first. The Lab's site is set to go out under the name `lab`, and a player's saves belong to the address they played at. Moving the arcade to another address later would lose those saves and break shared links.

**So choose the arcade's lasting address before the first Publish**, and keep that address when the repository changes. Step 4 then also has to show that the same address, play counts and saves carry on.

## What this leaves alone

- What the arcade is as a product, and its name. The operator has paused those.
- The phone app made from a Lab site.
- Web Game DSL, which stays a public library. Games use it as a package.
- A shared arcade across operators.

## What could go wrong

- **Too many screens.** If Experiments makes a project's page busier for people who never use it, it has failed. It is off by default for that reason.
- **Experiments that never end.** Ten projects could each gather a pile. They never count as waiting work, and never ask for attention.
- **Moving the arcade twice.** Doing step 4 before steps 2 and 3 would leave it without its own **Try something new** and **Your site**. If the operator wants the repository early, it can hold the source, while the Lab keeps the site until step 3.

## Question for the operator

**Recommended:** agree this order and queue steps 1 to 3 after publishing moves to core. Steps 4 and 5 wait until the operator wants to talk about the arcade again.
