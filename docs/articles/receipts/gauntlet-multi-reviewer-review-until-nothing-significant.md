# Field Notes evidence: gauntlet-multi-reviewer-review-until-nothing-significant

- Type: essay
- Article: docs/articles/2026-11-30-gauntlet-multi-reviewer-review-until-nothing-significant.md
- Source repository and pinned revision: pmark/arcadia@02082d8bd10510c889ea0a08768433115f7b567c (origin/main on 2026-11-30)
- Source reviewed: 2026-11-30
- Eligibility: NOT released. The editorial review below is REJECT (2026-11-30). That stops publication whatever the operator's release instruction; status is draft.
- Decision: [0120](../../decisions/0120-decide-whether-agents-may-publish-field-notes-ship-notes-and-essays-to-the.md)

## Authorship and scope

Drafted by Claudia Mason acting as Clara. Every source is a file on the pinned revision. No chat transcript, private workspace document, runtime observation or token baseline outside the repository is used. No independent review has been done. This receipt records none.

Paths below are relative to the repository root. S = `.agents/skills/arcadia-convergence-review/SKILL.md`, F = `.../formats.md`, B = `.../seat-briefs.md`, G = `docs/agent-guidance/convergence-review.md`, D = `docs/decisions/0311-open-the-decision-that-records-the-operator-s-answer-on-making-the-gauntlet.md`, M = `docs/model-selection.md`, T = `src/codingAgents/modelTiers.ts`, I = `src/codingAgents/agentIdentity.ts`, C = `docs/agent-guidance/consultation.md`.

## Claims

| ID | Article sentence or passage | Pinned evidence | What it proves and its limits |
| --- | --- | --- | --- |
| C1 | Gauntlet is a review where fresh reviewers read until no significant finding on the same revision; formal name Convergence Review. | G:6-7; S:3, 9-11 | Definition from the guidance. |
| C2 | An author writes, fresh reviewers read one round at a time. | S:93-104 (stages), B:11-35 | Describes the procedure as written. |
| C3 | Skill and guidance merged 2026-11-30. | `git log` commit 57f688b06, subject "docs(skills): Gauntlet (Convergence Review) skill, not in force (#3249)", committed 2026-11-30T15:13:51-08:00, ancestor of the pinned revision. | Merge date from commit metadata, not a file line. |
| C4 | Decision 0311 was answered "A" on 2026-11-30. | D:28-29 | Front matter records answer and date. |
| C5 | Skill files still carry a banner: not in force until the Decision is answered and the change is merged. | S:6-7; F:3-4; B:3-4; G:3-4 | Banner text on the pinned revision. |
| C6 | "Both conditions look met" and "banner has not been removed". | Inference from C3-C5. | Labelled as reading in the article. The Decision text (D:8, D:43) also says it is in force only after the operator merges the skill PR; the receipt does not show who merged #3249. |
| C7 | Skill contains a test that can fail it: control run, and efficiency claim fails if no 30% cut in reported tokens per run against a normalized baseline. | S:172 | Quoted rule, labelled by the skill as estimates. The skill does not define the baseline. |
| C8 | Skill calls its numbers estimates; token figures are reported, not billed. | S:122, 170, 172; F:96-97 | |
| C9 | No results from the control test appear in the sources read. | Absence in S, G, F, B, D at the pinned revision. | Negative claim, bounded to those files. |
| C10 | Entry rule: costly or hard-to-see mistake; others act on the work; checkable against sources. | S:21-23; G:16 | |
| C11 | A full Gauntlet applies to six listed classes, including campaign plan, loosened safety gate or widened authority, hard-to-reverse migration. | S:25-32 | The six items are at S:27-32. |
| C12 | Light form: one challenger seat plus a final read; covers a multi-lane build plan or new standing procedure. | S:34-35 | |
| C13 | Skip list: single-Action work, routine test-only tracks, copy or visual iteration, status reports, anything cheaper to try and undo. | S:37-38 | The article says "single-task work" for "single-Action work", where Action is Arcadia's term for one governed unit. |
| C14 | A PR doubt, such as a review covering an old revision, blocks asking the operator to merge. | S:53-58 | |
| C15 | A single checkable fact goes to a fresh exact-head re-review; an authority, safety, production or spend doubt, or one surviving a re-review, goes to a full Gauntlet. | S:65-68; G:17 | |
| C16 | Four seats: author, fresh reviewer, coordinator, conditional apex judge. | S:86-96; B:11-53 | |
| C17 | Author never approves its own work. | S:90; B:17-18 | |
| C18 | Fresh reviewer is read-only, new context each round, never authored any part. | S:91; B:22-24 | |
| C19 | Coordinator keeps the record and judges no content. | S:95-96; B:45-47 | |
| C20 | Apex judge: one whole read, never authored or reviewed in the run; the seat list says only when the document drives authority, safety, production or committed dates (S:168 and G:25 also allow a named signal; see C32). | S:93-95, 107; B:37-43; G:25 | |
| C21 | Mechanical gate checks cited files, commands, PRs and Decisions exist before a model reads. | S:102 | |
| C22 | Definition of significant: changes a recommendation, the order of work or a dependency; an authority or safety claim; a committed date by 2 or more days; a fact or mechanism that would change an action. Everything else is minor. | F:8-15 | The article states the full definition. |
| C23 | Minor items are listed, not looped on. | S:110-112 | |
| C24 | Converged means every part has a fresh reviewer and an author verdict with zero significant items on the same sha, and the last round was a whole read. | S:110-112 | |
| C25 | Each round is logged in an append-only file. | S:162-164; F:65-68 | |
| C26 | Helper commands in the original proposal do not exist; method is by hand today. | S:178-181; G:21 | |
| C27 | Three registered tiers: light, standard, heavy. | T:15; M:19 | |
| C28 | Agent identities call them Swift, Mason, Atlas. | I:72-76 | |
| C29 | For the Claude agent they map to Haiku, Sonnet, Opus. | M:27-29; T:54-68 | Bundled defaults, overridable per workspace (T:46-49 comment, M:22). |
| C30 | Start each seat at the smallest sufficient tier; move up one tier only on a named signal (reviewer disagreement, low adviser confidence, live-risk alert); record it in the log. | S:168; F:72-76; G:25 | |
| C31 | Arcadia's consultation guidance refers to a heaviest tier for the Gauntlet apex seat, "once that tier exists"; it does not exist in the code; no model is bound to it. | T:15 and I:72-76 (three tiers only); C:141-143 ("once that tier exists"). | The only mention on main is the C phrase. No surname for a fourth tier is cited. Whether a tier was proposed elsewhere is outside the cited sources. |
| C32 | The skill names an apex seat that runs only when the document drives authority, safety, production or committed dates, or on a named signal, never by default. | S:93-95, 107, 168; G:25 | S:168 and G:25 allow a named signal as well as the consequence test. The article now says so. |
| C33 | The skill says to use existing tiers only. | S:168; F:72 | |
| C34 | "So I infer that today such a read can use at most heavy." | Inference from C33 and C31. | Labelled inference. The skill does not state it. |
| C35 | Caps include four rounds per part, six per run, about 200,000 tokens per reviewer round, about 1.0M per run excluding apex, about 250,000 for apex, about 60 minutes; labelled estimates. | S:122-129 | |
| C36 | At a cap the run stops, records open items and goes to the closing step. | S:131 | |
| C37 | Hypothetical walk-through. | Invented example, labelled as such in the article. | Its mechanics follow C21, C30, C24, C20. Its round counts and findings are invented and not evidence. |
| C38 | A full run is capped near a million reported tokens; the Decision says it costs more tokens and slows doubtful PRs. | S:127; D:14, D:36 | |
| C39 | The Gauntlet grants no authority: does not merge, spend or deploy, and does not replace independent review and checks. | S:13-17, 81-84; G:29-32 | |
| C40 | The skill says never to run one for something cheaper to try and undo. | S:69; S:38 | Close to the skill's wording. |
| C41 | "What is not done": control results unanswered (C9), caps untuned (S:122 "tune from the metrics row"), helpers absent (C26), the heavier tier the guidance mentions is not built (C31). | as cited | |
| C42 | One suggestion: publish tokens and significant-item counts at first control run. | Author's editorial suggestion. | Not a factual claim. The control run is S:172. |

## Mechanical checks

- Word count of the article body from the H1 to the end: 1120 words (limit about 1,200).
- Not run: staging check (`site/stage.mjs`), link check, independent fact-check, editorial review.
- No `site/_data/resources.yml` entry added: the article cites no outside resource.

## Independent review

Not done. A separate read-only fact-checker must re-verify every claim above on the pinned revision.

## Editorial review

- Reviewer identity and independent lineage: Claude Opus 5.5 (`claude-opus-5-5`), heavy tier, a separate read-only Claude Code subagent in the Nadia (critic) role. Not the author, Clara, the fact-checker, Rowan or the earlier Nadia session. Reviewed November 30, 2026.
- Reviewed article SHA-256: `e07b31fe8791ab9242cab56fc27502e5e111b30d49dcaedf0f687c9bb0aa0a8d` (commit 5dc55acba; judged as if the opening banner sentences were already rewritten for #3253).
- Editorial verdict: REJECT
- Findings: the article is honest that it has no result, but nothing has been attempted to report: the procedure was merged the day it was written up and no run, ledger or control result exists on main. It fails the no-result test as the other rejected essays did, and no edit can create a result. The one distinct element, a test written in up front that fails the efficiency claim unless reported tokens per run fall by at least 30% against a control, cannot be reported. About 40% of the body is internal policy (the governance and banner paragraph, the merge-policy paragraph, identity names, the paragraph on a heavier tier that does not exist) or an invented walk-through. The title is long and not searchable. The tier section's first paragraph (three tiers, smallest sufficient tier first, one step up only on a named signal, every move logged) is the strongest part.
- What would change the verdict, each needing a fresh fact-check: (a) the first control run of the 30% test, with reported tokens, significant items found, the baseline definition (the skill does not define "normalized baseline") and the denominator; a failed test is publishable too; (b) three to five real recorded runs from the append-only logs: rounds to convergence, significant items per round, how many tier escalations fired and why, tokens against the caps, how often a cap stopped a run; (c) one documented case where a fresh reviewer in a later round found a significant item that earlier rounds or the normal independent review missed, with the PR or commit link. If resubmitted with data: lead with the result and the 30% test, cut the governance paragraph to "adopted 2026-11-30", drop the merge-policy paragraph, the identity names and the nonexistent-tier paragraph, and replace the walk-through with a real run. Suggested title: "Review until fresh AI reviewers find nothing significant: rounds, tokens and when to escalate the model" with the real numbers inserted.
- Placement: not published. The content already lives as the Arcadia guide (docs/agent-guidance/convergence-review.md and the skill).

## Delivery handoff

Draft files only, uncommitted, in the author's worktree. No commit, push, PR, publication or status change.
