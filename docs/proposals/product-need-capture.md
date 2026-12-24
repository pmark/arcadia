---
arcadia: v1
type: proposal
project: arcadia
question: When work on a product shows a need Arcadia could fill, should every Project capture it the same way, as one GitHub Issue in Arcadia that later becomes Arcadia work?
---

# Product needs become Arcadia work

Status: proposal, 2026-12-24, tracked in #3813. Summarized from an operator request made while working on Number Trek. It
authorizes nothing.

## The need

While building a product, the operator notices something Arcadia should do for every product. Today that
thought either stays in the product's chat or becomes a local script that only one product has.

Number Trek supplied the first example on 2026-12-24. It needed its store videos backed up. The request
became #3810 (backups) and #3811 (sharing), and the first is already a pull request (#3812). This proposal
makes that path the normal one.

## What Arcadia already has

| Piece | What it covers | What it leaves out |
|---|---|---|
| [`proposals.md`](../agent-guidance/proposals.md) | "File a proposal and continue without it", for a capability the Way lacks | Starts when an agent is stuck, not when the operator has an idea. The file sits in the product's repository. |
| `arcadia learn` | One-line observations and friction | It is evidence. Nothing turns it into work. |
| `arcadia-idea-to-mvp` skill | A new **product** idea: validate, size, design, build in the Lab | A need for Arcadia itself. It has no market to size and does not belong in the Lab. |
| Agent Asks (`intent: proposal`) | A governed record of a request | Needs a reachable workspace, which a cloud session lacks. |

So nearly everything exists. What is missing is one agreed route and someone to say what became of the need.

## The route

1. **Notice.** The operator says something like "Arcadia should do this", or an agent is about to write a
   script a second product would also want. An agent working in another Project asks the operator before
   filing its own idea, because step 4 is public.
2. **Sort it with one question:** would another Project want this unchanged? If not, it is product work and
   stays there. If unsure, treat it as product work and note the doubt with `arcadia learn`.
3. **Look first.** Search Arcadia's open Issues, `docs/proposals/` and `docs/COMMANDS.md`. If it is there, add
   the new example to that Issue, because a second real example is what justifies building.
4. **Capture it as one Issue in `pmark/arcadia`**, holding the need, the product moment that showed it, what
   the product does meanwhile, and the smallest version that would help. The repository is public, so the
   Issue describes the need in general terms: no unreleased product details, personal details or
   customer data. If it can't be described that way, file nothing public. On the Mac, an inline `arcadia
   agent-ask preview` keeps it in the private workspace. In a cloud session, tell the operator and stop:
   a drafted Ask file would be committed to the repository.
5. **Carry on with the product.** The product never waits unless the operator says so.
6. **Turn it into work** the usual way. An Issue is a signal and grants nothing. A small, clear need can be
   built when the operator asks for it. One with a real choice in it gets a proposal here.
7. **Tell the product.** When the Issue closes, whoever closes it says in it how a Project turns the feature
   on, and the product replaces its stopgap.

## What would change

Today's rules send a missing capability to other places, so they have to change together or agents will have
several homes to choose from:

- `docs/agent-guidance/proposals.md`: the route itself, plus its triggers in the guidance index. It now says to
  file a document in the product's repository.
- `docs/agents-context.md` (and the `AGENTS.md` text made from it) and `docs/agent-guidance/principles.md`: they
  say a missing capability is a proposal.
- `docs/relay-driven-operations.md`: it says a proposal Agent Ask.
- `arcadia-idea-to-mvp`: one line sending a need for Arcadia here instead of to the Lab.

The division would be: **an Issue is where a need starts; a proposal is written only when there is a real
choice for the operator.** The changes reach adopting Projects through the normal Way update. No new
command, skill, label or store.

## Left out on purpose

- **A scheduled sweep of product chats for needs.** Revival trigger: two needs are found to have been lost
  after this route is in use.
- **A new inbox or board.** Issues already serve, and a triage pass exists.

## Question for the operator

Is a GitHub Issue the right single home? **Recommended: yes.** It works from the Mac, a cloud session and a
phone, and the Number Trek work used it without being told to. The alternative is a proposal file per
need, which adds an item to "Waiting on you" every time.
