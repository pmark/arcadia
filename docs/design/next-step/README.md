# The next best step

pmark, 2026-12-31: on the Zen screen, "a button that shows me the next best step I can take for maximum effect or highest impact or just something that has waited too long". What piles up should first be "pruned or delegated", then "batched into time-boxed chunks and/or by urgency".

Operator's job here is to keep the list small and honest, then make starting easy. It never says there is one right move: one step is offered, and another is always one tap away.

## On Zen

**My next best step** leads Zen's home. It opens `#/zen/next`. The home names the same step the screen opens on. With nothing of the operator's own ready, it reads **Shorten my list**. From the rovers it is under **Something else**, and the one calm screen has the same link.

## Where Operator opens

pmark, 2027-01-01, on the list Operator opened on: "Not great. We can do better. Where is the new stuff?" So that list (the rovers' **Everything in a list**) now leads with the same step, with **Do this now** and **Show me another**, and a row each for what can leave the list, a sitting that fits the time there is, and the step they had open last (`views/HomeStep.tsx`). Both screens keep one place in the order, so a step passed over on one is passed over on the other.

## The screen, top to bottom

1. **What can leave the list first.** One line says what it is, and nothing changes until it is opened and pressed:
   - agents' work that waits for a press (see "What starts by itself"), started together. A deploy still asks for Allow on its exact command;
   - steps that arrived with no time, recommendation, link or message and aren't written out in parts, which the project's coordinator is asked to prepare;
   - steps whose every part is ticked, which only lack "done";
   - old groups nobody has touched: "still yours to do?", with **Keep** beside **Set aside**;
   - requests from agents that nobody answered for a week. Nothing starts ticked, each opens in full, and one press turns down what is ticked through the request's own **Reject**.
2. **One step**, with why now, how long it takes, and whether it needs the Mac. **Show me another** passes it over for this visit only. **Not now, or not me** asks Arcadia to do it, brings it back Monday, or drops it; the last two have Undo.
3. **How long do you have?** 5, 15, 30 or 60 minutes lists what fits, best first. Starting goes through those steps one at a time and ends with "That's your 15 minutes", not with the rest of the list.
4. **What Arcadia started, or will start, by itself**, by name, with the setting. **What waits its turn**, by name, and a link to the whole list.

## How it looks

pmark, 2027-01-01: "more white space, better font size/weight variation and typography all around. Always use project logos and names on steps, or group items by card so that I know the context".

- **Every step shows its project's logo and name.** A single step carries them above its title, a row carries them beside it, and a list shows each project once as a card with its steps beneath (`components/ProjectGroups.tsx`). Zen's home does the same for the step it names.
- **One thing is large.** The step's title is the display size, or the title size when it is long. Card titles are the title size, the reason is body text, and the time is bold.
- **Each kind of thing has its own card** (`views/NextPart.tsx`): a title, one plain line, its projects, then its press. Space separates, not rules.
- What is rarely needed sits behind one quiet row with a chevron.

## The to-do list

pmark, 2027-01-01: "starting with a Tinder style card swipe, where I can easily reduce the list. The first step, I think, is to get rid of stuff that I don't want to do right now. And since nothing is lost, the system will schedule it appropriately."

`#/todo` (`views/Todo.tsx`), one press away in the header of every screen:

1. **What can wait?** One card at a time, best first, then the steps still to be prepared. Swipe left or press **Not now** to put it off; swipe right or press **Keep for today**. The card says beforehand which day "Not now" means and why. **Undo** takes back the last one. The arrow keys work too, and nothing needs a swipe.
2. **Today.** Only what was kept, each project once as a card, with one press to start with the first. Finished changes that wait for the operator's OK have one row, because they can't be put off here. A question from an agent is always on today's list for the same reason.

What is kept lasts until the day ends, on that device. Putting off is the back burner's own "on a date" (`src/loop/backBurner.ts`), so the step returns by itself and the shelf shows it meanwhile.

`comesBack` in `src/loop/nextStep.ts` picks the day, the first row that holds:

| Comes back | When |
| --- | --- |
| Tomorrow | Customers or money are affected, or its time is nearly up |
| In 2 days | The operator had put it first, or other work waits for it |
| In 3 days | Its project has an agent at work, the first time it is put off |
| In a week, then 2, then 4 | Nothing waits for it |

A date on record always wins: the step returns at least a day ahead of it.

### Adding something

pmark, the same morning: "There also should be a process for adding more things to my list." **Add something to my list**, under both halves, opens three questions: what, which project and roughly how long. Arcadia remembers the last project on that device and never guesses one. It goes straight to today's list, and **Undo** lets it go.

It is an ordinary step of the operator's on the Focus Board (`src/loop/ownStep.ts`), under "Your own list" and marked `own`. These steps hold nothing back from each other, are never sent to an agent to prepare, and an import keeps them.

## Today's brief

pmark, the same morning: "The today's brief has some good info, but it's a wall of text. I want the initial view to LMK which projects have urgent needs and which have momentum, and maybe what has been put aside or backburnered and should receive attention without any details yet."

`#/brief` (`views/Brief.tsx`) opens on a greeting, one sentence, one press to the to-do list, and up to three groups of project names (`design/briefGlance.ts`):

| Group | A project is in it when |
| --- | --- |
| Needs you soon | One of its steps is there for harm, a date or work that waits for it, or has held later steps up for 5 days. Opened: the step, why, how long, and what starts after it |
| Moving | It isn't above, and an agent is at work or finished something since the last look |
| Set aside a while ago | Something was put away 7 days ago or more with no day to come back. What returns by itself, waits for a reply or was handled elsewhere isn't shown |

Each name opens in place. What happened since the last look is one fold, with **Hear it**; it reads the greeting, the sentence and the fold's own words. When the list can't be read, the brief says so and never says "nothing".

## The order

`src/loop/nextStep.ts` sorts the shared order (`GET /work-priority`, which carries the result as `next`). It is pure and is worked out on every read.

| First | Because |
| --- | --- |
| The operator's own first choice | They said so on Focus |
| Harm to customers or money | It costs now |
| A time within 12 hours, soonest first | It is lost otherwise |
| Work that waits for it, most first | It frees agents |
| Waited 5 days or more | It should not be put off again |
| Opens later steps of its group, most first | It moves a launch along |
| Everything else | Oldest day, then shortest |

Groups written by hand are lists in order, so a later step waits for the first open one, unless that one was put off with no day to come back. The operator's own steps in the first three rows never wait for their group. An agent's step always waits for the one before it, put off or not, because that one may be the operator's OK; only the operator's first choice passes. Deploys and plan steps only share a heading and never hold each other back.

## Rules

- **Age asks, it never decides.** An old group gets a question with no recommendation, once for the same steps (`setAside.ts` keeps the answer). A step's age counts from when it became the operator's, or came back from the back burner; without that record nothing is called old.
- **Nothing leaves or is sent without a press**, and only the agents' steps below start without one.
- **An untimed step is never said to fit**, and on a phone neither is one that needs the Mac.
- **Plans and ideas sent by agents are counted, not ranked.** They can wait for a quiet moment. After a week they are asked about, because most old ones have been overtaken.
- **Zen, the rovers and the one calm screen name the same first step.** They all follow `next.order`; an agent's work and later steps come after it.
- No score, streak or countdown.
- When the sorting can't be worked out, the host leaves `next` out and Zen works as it did before.

## What starts by itself

pmark, 2027-01-01, asked whether Arcadia may start agents' steps without a press, except deploys: "Yes". `src/loop/selfStart.ts` holds the rule.

An agent's step on the Focus Board starts once every step before it in its group is finished (one only ticked through, or set aside, isn't), one step at a time, by the process that has `ARCADIA_LOOP=1` (the loop's timer, or the app). Autopilot must be on, and the project's pause, its limits, the spend guard and the OFF switch all hold.

These still wait for the press:

- a deploy, and any step whose words say it puts something live: deploy, publish, release, go live, production, TestFlight, App Store and the like. Reading one into a harmless step costs one press. The worker's own permission cards stay the real guard on outward commands;
- a step whose words say it deletes, sends, pays for or migrates something, or handles a password or key;
- a step that gives its worker extra permissions, because the press is the yes to them;
- a step the operator left for now, put off or stopped. A failed one follows the loop's own rules for trying again.

The screen says a step starts by itself only while a process that starts them has looked within half an hour. Without one, the step keeps its press.

Turn it off in **Settings > Agents' steps**. Then every agent's step waits for a press again.

## Not built yet

- Answering several steps that are one decision in one go.

## Answering

**Answer it**, on any list, opens the request by itself at `#/ask/:id` (`views/Ask.tsx`): whose it is, the question, the suggested answer and what it does, one other answer, and **Not now**. **More choices** opens the whole request in the same place, with its pictures, every choice and a note. After an answer its result stays, with **What's next** back to the list it came from. Focus keeps its own address for a request (`#/focus/card/:id`).

A step of the operator's own opens on its parts. Below them are **Ask about this** and **Already done**, then two rows that stay closed until wanted: **Not now, or not me** (later, not doing it, handled elsewhere) and **Notes and history** (the working record).
