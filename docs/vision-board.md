# Vision Board: recovering the vision and declaring visions

Commands for Plan "Arcadia Vision Board · Nothing is lost" (M0.1). Read before changing `src/ask/visionRecovery.ts` or `src/loop/visions.ts`.

## Recover the vision and its 14 intentions: `arcadia agent-ask vision`

```bash
arcadia agent-ask vision            # Arcadia: operator-flow-vision-20261217 + iris-vision-board-20261217 + lesson_79e1652676ed3a54684b
arcadia agent-ask vision --json     # every intention F01–F14 with its exact recommendation, motivation, test and source ids
```

Reads the recorded Asks (settled or not, following supersession links) and the
vision lesson with all its versions; never a pending summary. Opens the
database read-only. Missing, unreadable, duplicate or other-Project evidence
exits non-zero with every problem and the partial recovery in the error
details. Raw capture text and lesson evidence are never read. Code:
`src/ask/visionRecovery.ts`. `--project`, `--flow-request`, `--flow-proposal`,
`--board-request`, `--board-proposal` and `--lesson` read other records.

## Declare a portfolio or Project vision: `arcadia loop vision`

```bash
arcadia loop vision show --portfolio                 # the portfolio vision and the shareable Project visions
arcadia loop vision show --project number-trek
arcadia loop vision declare --project number-trek --request-id trek-vision-1 --text "…" --shareable yes
arcadia loop vision revise --project number-trek --request-id trek-vision-2 --base 1 --text "…" [--corrects 1]
arcadia loop vision declare --portfolio --request-id portfolio-vision-1 --text "…" --cites number-trek
```

Anyone may read. Declaring and revising take the operator's own terminal (a
coding agent can't declare a vision for them) and, for a Project, the
operator's capture consent for it (`arcadia loop draft consent <slug> operator on`).
Every revision is kept with its author, source and base revision; a stale
revise, a reused request id or a citation of a Project vision not marked
shareable is refused and writes nothing. Nothing is seeded. Code:
`src/loop/visions.ts`.
