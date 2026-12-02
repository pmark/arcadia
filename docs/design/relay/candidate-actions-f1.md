# Candidate Actions: Relay focus card, slice F1 (for Rowan to submit as an Agent Ask preview)

Author: Claudia Atlas (Iris, design Behavior), revised after Gauntlet round 3 (final author pass). This is a candidate only. It grants nothing,
and Iris did not submit it.

| Item | Value |
|---|---|
| Design | `docs/design/relay/workspace-focus-and-context.md` (S038) |
| Branch | `claude/relay-workspace-context-design-20261202T0700Z` |
| Base | `62f2a6715` plus the uncommitted round-3 revision |
| Design sha256 | `5f4c1c13b692938828cf5ab4dfcca4a964e3750c1ca528a8cd503a4e788a5ea3` |
| record_hash | `a31790b34bdf8662dee05a1b2355d7aefd748d3305d00226f9d72ef5b8b5faf9` |
| Intake | Issue #3293 |

**Authority.**
- **Decision 0283 doesn't cover this work.** Its class excludes an operator-facing surface
  (`docs/decisions/0283-build-straight-from-issues-may-rowan-s-builders-build-unattended-production.md:14`).
- **F1a and F1b touch engine paths.** They need the operator's freeze admission (Choice 3) or the next phase.
- **The probe, the held-out set and F1c touch no engine path** (`src/production/runtimeCurrency.ts:8`).

**Plan placement.** The operator chooses it when answering the choices. The `source` value is Rowan's Agent Ask request
id; the placeholder below stands for it.

```yaml
- id: probe-relay-focus-resolution-premise
  title: Probe whether the walkthrough's references resolve by the design's rules and how long resolution through Ask takes, with a docs-only design probe.
  status: open
  responsibility: agent
  execution: build
  effort: session
  next_action: Extend docs/design/relay/probes/focus-0-score.py into probes/focus-1.md with today's resolveIntake results, the section C rules with focus history, and measured spawn timings.
  expected_artifact: docs/design/relay/probes/focus-1.md with its script and raw results
  clarification: clarified
  confidence: medium
  source: Agent Ask <request id>
  why: "S038 section J step 0: the slice assumes the gap is resolution, not conversation, vocabulary or transport (S037 sections E and F)."
  acceptance_criteria:
    - "focus-1.md reports, for every phrase in S038 section I plus 'go back to the release blocker', today's resolveIntake (src/intake/index.ts:329) result (route, confidence, Plan or Action reference), called in process with a disposable copy of the workspace database opened read-only."
    - "It reports each phrase's outcome under S038 section C's rules (confirmed, menu with its candidates, fall-through or 'couldn't tell') with only the View and a focus history as context, and names any phrase whose result differs from section I."
    - "It reports, three times each with the host load, the wall time of one `arcadia ask show <existing request id>` spawn run against the disposable copy (ARCADIA_WORKSPACE pointing at it), and of in-process discoverDocs over each Project repository listed in that copy (read-only file reads), judged against the provisional P8 budget in S038 section A."
    - "It states which row of section J's probe table holds, with the evidence."
    - "Apart from the settlement records Arcadia writes, the change touches only files under docs/design/relay/probes/. No command runs against the live workspace: every database read uses the disposable copy, no `arcadia ask` capture is made, and no live service starts."
  depends_on: []
  decisions: []
  references: ["docs/design/relay/workspace-focus-and-context.md", "docs/design/relay/probes/focus-0-score.py", "src/intake/index.ts"]

- id: write-relay-focus-heldout-phrases
  title: Write and freeze a held-out set of reference phrases from real operator language before any resolver rule is built.
  status: open
  responsibility: agent
  execution: build
  effort: session
  next_action: Collect reference phrases from Relay mode `Relay improvised:` lessons and operator messages, write each expected outcome, and freeze the file.
  expected_artifact: tests/fixtures/ask-reference-heldout.jsonl, written by a session that will not build F1a
  clarification: clarified
  confidence: medium
  source: Agent Ask <request id>
  why: "The approved scorecard needs a held-out set from a non-author, frozen first (docs/proposals/relay.md:135-139)."
  acceptance_criteria:
    - "At least 40 phrases. Each has its source (a lesson id or message date), assumed context (View, focus history) and expected outcome (record ref, menu candidates, fall-through or couldn't tell). At least half come from real operator or Relay-mode text. At least ten are near-misses of existing Ask phrasings that must fall through."
    - "The file header records the author session, which is not the F1a builder."
    - "Apart from the settlement records Arcadia writes, the change touches only that file."
  depends_on: [probe-relay-focus-resolution-premise]
  decisions: []
  references: ["docs/design/relay/workspace-focus-and-context.md", "docs/proposals/relay.md"]

- id: build-ask-reference-routes
  title: Add the typed-answer contract and read-only reference routes to Ask, with coverage scoring, the menu, held instructions and the focus update (F1a; shape per Choices 4 and 5).
  status: open
  responsibility: agent
  execution: build
  effort: session
  next_action: Add the reference IntakeAction kinds and slot scorer to src/intake, and candidates, the menu, held instructions and the focus packet to arcadia ask, with unit tests.
  expected_artifact: A PR changing src/intake/index.ts, src/commands/ask.ts and src/ask/captureEnvelope.ts, adding src/ask/focusRestore.ts, src/design/summary.ts and tests
  clarification: clarified
  confidence: medium
  source: Agent Ask <request id>
  why: "S038 sections B and C: Ask goes first, with no second router (docs/proposals/relay.md:60,126-129)."
  acceptance_criteria:
    - "The reference kinds run only for the dashboard.ask ingress. A slot that names no record falls through unchanged. tests/ask-golden.test.ts passes, with only the new reference cases added."
    - "Under Choice 4 C, status and reference routes return the typed-answer contract, so 'Status shown.' (src/commands/ask.ts:790) shows the status."
    - "Every phrase in S038 section I gets its computed or specified outcome with no model, the near-misses fall through, and the frozen held-out report gives precision and coverage per class with no confident wrong focus on a Decision."
    - "On a temporary workspace, a reference message writes exactly the rows Choice 5 allows (A: one envelope, updated with the focus; B: one envelope and one ask_requests row) and no sqlite_master change."
    - "An instruction whose reference is ambiguous or lands in another Project is held: no create_work and no safe run until Send, Send to the referent's Project instead, or Discard. The hold survives a superseded menu and a reload; a stale or repeated tap does nothing."
    - "Undo focus reverts only the focus and is refused when a newer focus exists. A correction by sentence applies to the latest focus act, with or without an open menu."
    - "No database schema change and no apps/ change."
  depends_on: [write-relay-focus-heldout-phrases]
  decisions: []
  references: ["docs/design/relay/workspace-focus-and-context.md", "src/intake/index.ts", "src/commands/ask.ts", "src/ask/captureEnvelope.ts"]

- id: build-relay-focus-card
  title: Show the focus in Relay as a card with a factual reply, cues, Undo, Choose another and a read-only peek (F1b).
  status: open
  responsibility: agent
  execution: build
  effort: session
  next_action: Pass the View subject, last known focus and menu taps through /api/ask, add GET /api/ask/focus, and build the focus card and peek with an integration test.
  expected_artifact: A PR changing apps/dashboard/app/api/ask/**, apps/dashboard/lib/arcadia-cli.ts, the composer, and adding components/workspace/relay/focus-card.tsx
  clarification: clarified
  confidence: medium
  source: Agent Ask <request id>
  why: "S038 sections D and F."
  acceptance_criteria:
    - "An integration test over a temporary workspace calls the real routes. GET /api/ask/focus uses only withReadOnlyDatabase. It restores the focus and an open menu after a reload and in a second client. A stale Undo is refused."
    - "Cues use workspaceHref or todoHrefOf. The peek fetches a Design brief or Decision text through the project file route by Project id and shows it as text. Nothing navigates to the raw file route, and no href comes from message text."
    - "The card's reply is composed by code from facts. A persistent polite live region announces each change once. The field is not refocused on touch."
    - "The existing Workspace end-to-end tests pass."
  depends_on: [build-ask-reference-routes]
  decisions: []
  references: ["docs/design/relay/workspace-focus-and-context.md", "apps/dashboard/components/workspace/workspace-ask.tsx", "apps/dashboard/lib/approvals.ts"]

- id: test-relay-focus-walkthrough
  title: Prove the focus walkthrough and its accessibility in the browser (F1c).
  status: open
  responsibility: agent
  execution: build
  effort: session
  next_action: Extend tests/e2e/workspace-relay.spec.ts with S038 section I steps 1 to 10 and the P7 checks at 390 px and desktop.
  expected_artifact: A PR changing tests/e2e only
  clarification: clarified
  confidence: medium
  source: Agent Ask <request id>
  why: "S038 sections A and I; the operator's acceptance walkthrough (S036)."
  acceptance_criteria:
    - "Playwright passes steps 1 to 10 against stubs (tests/e2e/workspace-relay.spec.ts:27): the held instruction's target and that nothing is routed at steps 4 to 6, the URL at steps 1, 2, 3, 7 and 8, the restored focus and hold at step 9, and the refused stale Undo at step 10. No step sends an instruction."
    - "Keyboard alone completes steps 1, 4, 5 and 8, each completed reply announced once. Reduced motion shows no animation. The collapsed card fits 390 × 844 with the keyboard up and down."
    - "Apart from the settlement records Arcadia writes, only tests/e2e changes."
  depends_on: [build-relay-focus-card]
  decisions: []
  references: ["docs/design/relay/workspace-focus-and-context.md", "tests/e2e/workspace-relay.spec.ts"]
```

**Operator step.** Outside any agent's acceptance: after F1c merges and the dashboard is rebuilt, the operator runs steps 1
to 8 once on his phone. Rowan records the result.

**Gate.**
- **Choice 3 A (admit now)** follows the path #2996 took (`docs/strategy/current.md:229`):
  1. an admission section merges through its governed path;
  2. the cause Issue is labelled `phase-cause`;
  3. each PR cites it;
  4. each PR needs an exact-head review, green checks, an Off window and his merge.
- **Choice 3 B (probe now, PRs wait):** the PRs are built and wait open, stacked (F1b on F1a, F1c on F1b), and each is
  refreshed after the one below it merges.
