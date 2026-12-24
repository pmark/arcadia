---
arcadia: v1
type: plan
slug: operator-steps-arrive-ready-to-do-a-small-task-that-waits-on-the-operator-comes
project: arcadia
status: draft
milestone: "Operator steps arrive ready to do: a small task that waits on the operator comes with its words written, takes a tap or two, offers another way once it has been put off, and says plainly when the operator can put the phone down."
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-12-24
actions:
  - id: prepared-step
    title: "Let an operator step carry a ready message, share it in one tap, and wait quietly for the reply. Precondition: the launch condition is recorded as met. Responsibility agent, role implementer, size M, no operator gate."
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: "Let an operator step carry a ready message, share it in one tap, and wait quietly for the reply. Precondition: the launch condition is recorded as met. Responsibility agent, role implementer, size M, no operator gate."
    expected_artifact: Evidence satisfying Agent Ask prepared-step
    clarification: clarified
    confidence: high
    source: Agent Ask operator-steps-arrive-ready-2026-12-22
    why: "A message nobody has written is a common reason a five-minute step waits for days."
    acceptance_criteria:
      - "[REQ-001] Given a step part with a prepared message, when the operator opens the step on a phone, then the message and who it is for show in full and can be edited, and one tap opens the phone's share sheet, or copies the text where sharing is unavailable. Arcadia never sends it. Expected proof: component tests for both paths and phone screenshots."
      - "[REQ-002] Given a coordinator writes or rewrites a step that asks the operator to contact someone, then it can attach the message and the recipient through the existing step rewrite, which keeps the earlier wording, and the operator can put that wording back. Expected proof: tests of attaching, rewriting and restoring."
      - "[REQ-003] Given the operator says they sent it, then the step leaves the next-step list until a named check-back date, says who it now waits for, and closes with one sentence saying nothing more is needed for now. This wait never counts as postponing. Closing the share sheet without sending changes nothing. Expected proof: tests of the list, the sentence, the postponement count and a cancelled share."
      - "[REQ-004] Given a step without a prepared message, or the flag off, then the step looks and behaves as it does today. Expected proof: existing step tests pass unchanged, plus a flag-off test."
    depends_on: []
    decisions: []
    references: ["docs/design/OPERATOR-VISION.md"]
  - id: another-way
    title: Offer another way through a step that has been put off, and let the operator close one that is no longer needed. Responsibility agent, role implementer, size S, no operator gate.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Offer another way through a step that has been put off, and let the operator close one that is no longer needed. Responsibility agent, role implementer, size S, no operator gate.
    expected_artifact: Evidence satisfying Agent Ask another-way
    clarification: clarified
    confidence: high
    source: Agent Ask operator-steps-arrive-ready-2026-12-22
    why: "Putting a step off again changes nothing about it today."
    acceptance_criteria:
      - "[REQ-005] Given a step the operator has put off twice, when they open it, then beside Later it offers one different way forward: have the coordinator write the words, talk it through, or ask whether it is still needed. The existing return notice is unchanged and no second notice is sent. Expected proof: tests at zero, one and two postponements and a count of notices sent."
      - "[REQ-006] Given an open step, when the operator chooses Not doing it or Already done, then it closes with that reason in one tap, reusing the existing let-go and done records, can be undone, and is not offered again. Expected proof: tests for both reasons and for undo."
    depends_on: [prepared-step]
    decisions: []
    references: ["docs/design/OPERATOR-VISION.md"]
  - id: prove-on-phone
    title: Prove the whole journey on a phone against the old one. Responsibility agent, role qa, size S, independent of the implementer, no operator gate.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Prove the whole journey on a phone against the old one. Responsibility agent, role qa, size S, independent of the implementer, no operator gate.
    expected_artifact: Evidence satisfying Agent Ask prove-on-phone
    clarification: clarified
    confidence: high
    source: Agent Ask operator-steps-arrive-ready-2026-12-22
    why: "One proven improvement is worth more than several unfinished ones."
    acceptance_criteria:
      - "[REQ-007] The same labelled sample task is walked before and after at phone width. The new walk needs no words written by the operator and fewer taps than the old one. The sample is never presented as an observed result. Expected proof: the paired walk with tap and word counts in the pull request, and pictures kept in the private workspace."
      - "[REQ-008] Acting, Later, declining, and returning after someone else finished each end in the right state. An urgent decision still reaches the home screen first and keeps its notification while a prepared step waits. When records cannot be read, the home screen says it could not check and never says nothing needs the operator. Expected proof: an automated browser check for each case."
      - "[REQ-009] Sharing and the copy fallback work on the installed app's private network address on a real phone browser, or the pull request states exactly which part was not tested there. Expected proof: the recorded check."
    depends_on: [another-way]
    decisions: []
    references: ["docs/design/OPERATOR-VISION.md"]
questions: []
decisions: []
---

# Operator steps arrive ready to do: a small task that waits on the operator comes with its words written, takes a tap or two, offers another way once it has been put off, and says plainly when the operator can put the phone down.

Created as an inactive draft from accepted Agent Ask operator-steps-arrive-ready-2026-12-22; creation changed no pointer. Current activation is recorded in frontmatter.
