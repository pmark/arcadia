---
arcadia: v1
type: proposal
project: arcadia
question: How should the Lab take loose ideas, text and pictures, without treating each one as a request to build, and turn them into clear change requests?
---

# Lab idea board: spitball freely, Iris turns it into change requests

Status: captured from the operator on 2026-12-17; first version built 2026-12-18 (see Next actions). It builds on [the Lab](../../templates/lab/README.md) (PRs #3520, #3528, #3574) and on Iris, the design-help handle ([arcadia-design](../../.agents/skills/arcadia-design/SKILL.md)).

## The operator's words

> On a Lab project, I should be able to queue up a backlog of lightweight thoughts and ideas that do not get treated as normal Relay requests. Specifically, I should be able to save content as a type of TODO item in a tasteful, accessible list which is incapable of overwhelming the user, with excellent progressive disclosure and adaptation based on number of TODO items and length/detail of each.

> I should be able to attach images to the Lab Relay input.

> The Lab TODO item queue should be handled differently than the default Relay input. There should be a kind of debouncing in effect where I'm free to enter any amount of content (text, images) and have it treated in a sense like a virtual whiteboard for spitballing ideas. An Iris agent should be assigned to help make sense of the ideas in batches and given the entire prototype's broader contexts (concentrically working out from the prototype's latest submissions, recent changes, synthesized prototype summary, abstract, direction, purpose, vision, north star, then lightly considering the synthesized gestalt of all Lab portfolio work, and even the whole Arcadia Project Portfolio). Rather than building directly from raw operator input, Iris takes notes and refines one or more ideas into a crystal clear change request. The operator should be able to set their preference for level of involvement from Iris, from nothing at all to advice only, to polishing only, or full "yes, and..." mode that goes beyond polishing the concept and actually offers lots of great suggestions spanning a spectrum of temperature, creativity vs. predictability.

## The parts

### 1. Ideas are not requests

Each experiment gets an **idea board** beside its normal input. Anything put on the board is an idea: it starts no work, sends no worker, opens no card. Only a change request that comes out of the board (part 4) and that the operator accepts starts work.

### 2. A list that can't overwhelm

The board adapts to how much is on it:

| On the board | Shown |
|---|---|
| 1 to 5 short ideas | each in full |
| longer ideas | first line, "more" opens the rest; pictures as small thumbnails |
| many ideas | grouped by Iris's batches ("3 ideas about sound"), newest batch open, the rest folded with a count |
| after a change request | the ideas it used fold under it, marked "used" |

Keyboard and screen-reader friendly, plain words, no ids (DESIGN.md, Zen README §6).

### 3. Whiteboard input with a debounce

The operator can add text and pictures freely, in as many pieces as they like. Iris does not react to each piece. Iris starts a batch only after a quiet spell (for example a few minutes with nothing new), or when the operator says "make sense of this". Pictures attach the way Ask about this already does (`apps/web/src/components/AskBox.tsx`: paste, drop or "Add a picture").

### 4. Iris refines ideas into change requests

For each batch Iris reads context in rings, closest first and lightest last:

1. the latest submissions on the board,
2. the experiment's recent changes,
3. a kept summary of the experiment: abstract, direction, purpose, vision, north star,
4. lightly, a summary of all Lab work,
5. more lightly, the whole Arcadia portfolio.

Iris keeps notes on the board, then writes one or more **change requests**: what to change, why, what done looks like. The operator accepts, edits or drops each. An accepted one becomes the experiment's next task through the existing Lab flow.

### 5. How much Iris joins in

A per-operator setting (and per experiment, if wanted):

| Level | Iris does |
|---|---|
| Off | nothing; ideas stay as written until the operator turns one into a request |
| Advice | comments and questions on ideas, never rewrites them |
| Polish | tightens the operator's ideas into clear change requests, adds nothing new |
| Yes, and… | polishes and adds suggestions, with a temperature range the operator sets, from predictable to wild, and labels each suggestion by where it sits |

## What exists today (checked 2026-12-17)

- The Lab: set up, new experiment from one text box ("A page that…" / "A game where…"), preview PRs, graduate (`apps/web/src/views/Lab.tsx`, `apps/web/server/lab.ts`).
- Pictures with a message: Ask about this and the companion (`AskBox.tsx`, up to `MAX_PICTURES`). **Built 2026-12-18:** the Lab's "Try something new" and an experiment's "Tell Rowan what to change" take pictures too (`components/PictureTray.tsx`); the host saves them in `experiments/<name>/notes/`, commits them so a worker's copy has them, and the crew's ask lists them first.
- Iris exists as a design skill, not as a standing per-experiment agent. Nothing batches or debounces input.

## Next actions

1. The operator asked on 2026-12-18 to build this now (no beta gate).
2. Pictures on the Lab input: built.
3. **Built 2026-12-18** (the operator asked to build now, without a separate design pass): `apps/web/server/labIdeas.ts`, `src/contract/labIdeas.ts`, `src/views/IdeaBoard.tsx` on each experiment's page. Ideas and their pictures live on the host (`<state>/lab-ideas/`), never in git and never as tasks. After a quiet spell (3 minutes by default) or "Make sense of these now", Iris is one model turn with no tools (`createAgentSdkIris`, `ARCADIA_LAB_IRIS_MODEL`) that reads the rings above and answers JSON; the host keeps only what fits the level (advice only at Advice; requests from the operator's ideas at Polish; plus her own suggestions inside the chosen 0 to 10 range at Yes, and…). Build it sends a request through the Lab's usual ask with its ideas' pictures; Drop puts its ideas back on the board. Iris needs `ARCADIA_COORDINATOR_CHAT=agent-sdk`; without it the board still keeps ideas.
4. Next: a kept per-experiment summary (abstract, direction, north star) that Iris updates, a whole-Lab gestalt, per-experiment involvement, and an Iris design review of the board's look.

Revival trigger: the beta ships, or the operator starts a Lab experiment and wants the board.
