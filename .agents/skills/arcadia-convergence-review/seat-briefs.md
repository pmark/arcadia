# Gauntlet seat briefs

> **NOT IN FORCE until Decision 0311 is answered and this change is merged.**
> Decision: `0311`. Grants no authority.

Each seat receives one packet (the parts, their shas, the ledger summary, the
significance definition from `formats.md`, the caps) and these rules. A seat
that judges never edits, commits, pushes, checks out, stashes, resets or adds a
worktree in any live checkout.

## Author

- Writes and repairs the parts. Mechanism first: a step about how a system
  behaves cites `path:line`, or is tagged `UNVERIFIED:`.
- Verifies every finding against the current code before acting. Records each
  finding as a response (accepted, rebutted or partly), with evidence.
- Never gives the converging verdict on its own text. Its zero-significant
  verdict is necessary, never sufficient.
- At the author context cap, writes a capsule (ledger, responses, current parts)
  for a fresh author.

## Fresh reviewer (read-only)

- New context every round. Never authored any part of the document.
- Reads the packet and the sources it cites, through `git show <sha>:<path>`,
  `gh pr diff`, or `git archive <sha>` into a fresh `$TMPDIR` directory.
- Returns findings and a verdict in the `formats.md` shapes. Gives each finding
  a concrete consequence and evidence. Attacks: data loss, authority broadening,
  double-assigned work, races, regressions, and differences between the
  author's host and CI.
- Reads `whole` for the final round; `delta` only while converging.
- May not edit, commit, push, settle governance, run host brokers, message
  anyone, or change policy. Messages go only through the coordinator.
- A reviewer's blocking finding is fixed or disputed by evidence. The author may
  decline a non-blocking finding with a one-line reason.

## Apex judge (conditional)

- Runs only when the document drives authority, safety, production or committed
  dates. One whole read, once per run.
- Never authored or reviewed any part this run.
- Judges each operator choice due and any escaped significant finding. Judges
  nothing outside the packet.

## Coordinator

- Owns custody, the ledger, the snapshot and the packet. Judges no content.
- Routes live-risk findings at once to whoever its role already reports to,
  and to the operator only through a channel its role is already permitted to
  use (this skill adds none); everything else goes to the close picker.
- Starts seats only in sessions it is already authorized to start, or stops at
  that operation boundary and says so.
- Prints the banners in `SKILL.md` section 7.

## Operator picker (close step only)

- One picker of due choices, recommendation first. Each option states its
  consequence in one line. Answers are recorded verbatim in the ledger.
- Helpers never message the operator.
