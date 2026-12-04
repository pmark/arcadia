# Relay and Workspace delivery sequence

The operator confirmed the [experience](sources/S040-confirmed-workspace-experience.md) on December 4, 2026, and asked for [independent tests and iterative delivery in dependency order](sources/S039-operator-confirms-workspace-experience.md). The sequence below is Iris's proposal, informed by a bounded read-only planning consultation with Ellis. The operator confirmed the experience and method. The sequence awaits review as a proposal.

## The experience we are aiming for

On your phone, say “Make the first step of onboarding clearer.” Relay identifies the Project and asks one question if it needs your judgment. A first working version appears in Workspace. Try it, give feedback in context, and come back to see what moved. If a revision is waiting, open its exact Decision or Session from the answer and return to the same preview and draft.

This serves the Project mission to surface “exactly one question when it cannot proceed without an answer” and the Constitution's requirement to stay useful when the operator has almost no time. Relay is within reach, the work stays in view, and the Scene gives a quiet, truthful status. The [December 2 vision](../../strategy/arcadia-vision.md) keeps Production work first. [Project mission](../../../PROJECT.md) · [Constitution](../../../CONSTITUTION.md)

## Fit with the existing Relay design

The December 1 [Relay design track](https://github.com/pmark/arcadia/issues/3293) already has Mira's inventory, Iris's focus design, and a Convergence Review that stopped with open findings and choices. [PR #3294](https://github.com/pmark/arcadia/pull/3294) is the record of that work. This checkpoint provides new experience evidence for that design. Its next review can use the phone rehearsal to judge the proposed focus and preview behavior before settling the existing choices. Use the existing design track for that review and the later build Plan.

## Proposed build order

| Increment | Independently observable proof |
| --- | --- |
| **0. Try the whole experience with one phone fixture.** Use one disposable Project and Action, an inspectable onboarding preview, a staged revision, and a recorded Decision or Session. Script the transitions. | An operator can state a change, try the sample result, give feedback, inspect the exact blocker, and get back to the same result and draft. Record time to visible feedback, detours, lost context, and any moment requiring a hint. All writes and deliveries in this rehearsal are simulated. |
| **1. Keep context and conversation together.** Reuse the Workspace shell, scoped routes, Relay overlay, and status read. | A fixture changes subject, reloads, and temporarily loses a read. Its draft and receipt retain their original target, Back restores the subject, and stale status reads as unknown. Exercise restored history on a second client before claiming cross-device continuity. |
| **2. Let Relay clarify and preview one request.** Reuse Ask and the receipt path. Separate read-only answers and draft previews from applying a governed change. | From one Project, an ambiguous request produces one specific question. A correction changes the proposed scope, and the resulting preview has a stable receipt. Before confirmation, compare the fixture's governed files and queue with their starting values. |
| **3. Put one working result in Workspace.** Reuse the Artifact viewer and a result from the existing Action and PR delivery path. | Given one recorded Candidate, the operator opens the working result from Relay, sees exactly what version was delivered, and can reach its evidence. A missing Artifact produces a clear status while the conversation stays usable. Prove the real delivery path later on one approved Action. |
| **4. Let the operator refine, catch up, and decide.** Carry preview context into feedback. Reuse existing record and approval surfaces. | Feedback from a preview binds to its Project and Candidate. A separate return-visit test shows what changed, what is moving, and the one Decision that needs the operator. The existing governed control shows the consequence and accepts only its current scope. |
| **5. Open the exact blocker or Session and return.** Connect Relay and the work view to the managed Sessions and coordinator inventory. | A recorded request opens the exact Decision or Session, even across overlapping Rowan generations. A stalled Session has its own status. Back returns to the same work and draft. The inspection path performs no work or messaging effects. |
| **6. Prove the complete loop on one approved Action.** Run the same journey on a phone using an actual scoped delivery once it is authorized. | A request reaches a working Candidate with evidence, feedback produces a revision or an explicit blocker, and the operator sees a truthful next step. Keep the per-increment proofs and record every operator intervention. |

The [Workspace preview](../../../START_HERE.md#conversational-workspace-preview) already documents scoped navigation, drafts, receipts, and opening Artifacts. The Relay decision interface is a [written contract](decision-interface.md). Those are starting points for fixtures and implementation. They do not prove the combined journey.

The [Sessions visibility Plan](https://github.com/pmark/arcadia/pull/3325) supplies read-only inventory and identity evidence for increment 5. It can be validated against its own criteria, while the first phone walkthrough uses supplied records. Signal keeps the independent supervisor and operator contact role under [Decision 0254](../../decisions/0254-record-the-operator-s-answer-on-where-signal-sits-relative-to-rowan-s-team.md).

## The next proof

Iris owns the proposed next step, a phone-sized rehearsal of increment 0. The riskiest assumption is that context can shift between the result, Relay, and a blocker without the operator having to reorient or repeat their intent. The inexpensive disproof is a single unaided run of the fixture flow. If the operator loses their place, fix that interaction before planning additional surfaces. The fixture pass would support the interaction order. Live reliability and production outcomes require their own evidence.

Return to permanent terminal access after exact live identity is proven and the access Decision is answered. Revisit shell and agent creation after their launch scope is approved, direct Crew routing after recipient identity and handoff semantics are proven, and broadcast after one-recipient delivery is reliable. Broader conversation automation and any new write controls need their own evidence and approvals. The [existing Relay brief](brief.md) tracks its earlier open findings.

Ellis supplied one planning pass using Codex GPT-6 Luna at low effort. Iris checked the Sessions Plan against the exact candidate and kept the fixture first. This is exploratory interaction design informed by the recorded operator direction and the unreviewed [software architecture field guide, revision 1](../../../.agents/skills/arcadia-design/field-guides/software-architecture.yaml). Confidence is high in the stated experience and provisional in the order until the phone rehearsal.
