# What the Operator app should feel like

**Status:** the operator's vision, 2026-12-21, restated for this public repository. It sets direction for every operator surface. It grants no authority, starts no work and changes no gate, queue or Plan. The operator's own fuller version, with personal examples, is private: `operator-vision/vision.md` in the live workspace. Where the two differ, the private one wins.

**How to use it.** Read it before you plan, design, build or review anything the operator sees, hears or has to answer: a screen, a card, a ping, a report or a coordinator's reply. Name the sign of success your change should move. If it moves none of them, question the change. [UX-VISION.md](UX-VISION.md) covers how each modality works and [DESIGN.md](../../DESIGN.md) how things look; this file says what they are for.

## The outcome

**Arcadia helps the operator accomplish what they want to accomplish, even on the days when it is hard to get started.**

The operator opens Arcadia and knows within ten seconds what matters. A few taps or words are usually enough. When there is more to do, Arcadia helps them start and stays until it is done. They put the phone down confident that the work carries on. The whole portfolio takes under an hour a day, mostly from a phone.

**Arcadia gets better at helping without making the operator manage its improvement.**

## What success feels like

- **Opening it is a relief.** It shows the one thing that most needs the operator, or says that nothing does. If Arcadia couldn't check, it says so.
- **Every question earns its place.** Only the operator can answer it. It says why it matters, what Arcadia recommends, what each choice means and what happens if they wait.
- **It helps with follow-through.** The draft is written, the right page is open and the operator's part is obvious.
- **It is a good counselor.** At most one unprompted suggestion a day, plus one more if the operator drifts from the chosen project or an important decision sits too long. Unprompted help with a postponed task counts toward that limit. It answers whenever asked. Advice is easy to act on and easy to decline.
- **It protects focus.** One project is in front. The others keep moving or wait quietly.
- **Hands can be busy.** Catching up, deciding and handing out work all work by voice, without looking at the phone.
- **Closing it is easy.** Even when something goes wrong, the operator knows who has it, what happens next and when they will hear back.

## Helping with follow-through

Before asking again, check whether the task still matters and how much of it the operator really has to do. Gather what is missing and offer the smallest useful step.

**Repeated postponement is a reason to change the approach.** Try a draft, a rehearsal, a short conversation, or room to doubt the decision behind the task. A delay by itself says very little about why. Respect a deliberate choice to wait, change direction or let something go.

## Knowing when to interrupt

- Check what has already been decided, do what can be done, and keep independent work moving.
- Interrupt only when the operator's judgment or approval can prevent a meaningful setback or restart work that is otherwise stalled. Say when the answer is needed and what can wait.
- Urgent warnings always get through. Silence never counts as permission.
- A quiet app is a success only when the work is moving, deliberately waiting or visibly blocked. If Arcadia loses track of a project, it says what it last verified and when.

## How it sounds

Plain, short and specific. The outcome comes first, then the choice.

> Nothing needs you. The site launch is on track for Friday. I'll let you know if that changes.

> We could launch Friday without the welcome email, or Tuesday with it. I recommend Friday.
>
> **Plan for Friday** · **Wait until Tuesday** · **Tell me more**

> The launch stopped making progress two hours ago. I'm looking into it. There's nothing you need to do yet. I'll have an update by noon.

## How Arcadia improves it

1. Start with a real delay, and trace what happened from the moment progress stopped.
2. Learn what helps. The operator can see, correct or undo what was learned. It stays private and out of this repository.
3. Revisit old limits when a model, tool or platform changes. Keep a working fallback.
4. Try one change at a time, and say how to undo it. Being reversible is not an approval: every boundary in `CONSTITUTION.md` (deployment, production, credentials, spending, publishing, deleting, messaging and the rest) still needs its own. Within the approvals that exist, whole screens may change if the change can be undone. Anything that can't be undone waits for the operator's answer.
5. Check after a week. Keep what helps, undo what hurts, and look for costs elsewhere.
6. Report weekly, starting with something finished or something the operator no longer has to do. Numbers come last.

The operator decides when this work runs. It gives way to their launches.

## Leave out

- More time in the app, or more screens and features for their own sake.
- Making the operator follow the agents' work. The detail stays one tap away.
- Nagging, flattery, guilt, streaks, scores or invented tasks.
- A new visual style.
- Fewer questions by hiding risk or quietly widening permissions. Every approval boundary in `CONSTITUTION.md` stays.

## Signs of success

The targets are proposed, and most have no baseline yet. Establish the baselines first, using four representative weeks for follow-through. Then all seven should hold for four weeks in a row.

| Sign | Proposed target |
|---|---|
| Operator's time | Under 60 minutes a day across all projects, including time directing agents outside the app |
| Clarity | A ten-year-old can tell within 10 seconds what needs the operator, including when the answer is nothing |
| Questions | Five a day or fewer, all kinds together. A necessary sixth is still asked |
| Follow-through | Halve the project-hours spent waiting on the operator or on Arcadia, added together |
| Trust | No missed decisions that should have reached the operator, and at most one false alarm a week |
| One-tap advice | Nine of ten accepted suggestions get underway with one tap |
| Hands-free | Catch up, decide and direct by voice on a phone without touching the screen |

**Counting follow-through.** Every stalled project-hour belongs to the operator, to Arcadia or to an outside dependency. An hour is the operator's only when progress depends on them alone, Arcadia has prepared what it can, a clear request has reached them and they have had a reasonable opportunity to act. When it is unclear, the hour is Arcadia's. Postponing doesn't reset the clock. The responsibility for improving the number belongs to Arcadia.
