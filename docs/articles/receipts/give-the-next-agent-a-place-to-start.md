# Field Notes evidence: give-the-next-agent-a-place-to-start

- Type: essay
- Article: docs/articles/2026-11-29-give-the-next-agent-a-place-to-start.md
- Source repository and pinned revision: pmark/arcadia@fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3
- Source reviewed: 2026-11-29, scoped policy clarification on 2026-11-30
- Cadence window: none applies. Decision 0257 (2026-11-17) dropped enforcement of the old monthly essay count.
- Evidence collection: bounded public-source reading on 2026-11-29, pinned policy rereading and Lead-supplied publication verification on 2026-11-30
- Previous verified essay: [AI-written articles and their first fact-check failures](https://pmark.github.io/arcadia/posts/ai-written-articles-first-fact-check-failures/), published November 18, 2026. The Lead verified the live November feed on 2026-11-30. This draft has not been published.
- Eligibility: NOT released. The editorial review below is REJECT (2026-11-30). That stops publication whatever the operator's release instruction; status is draft.
- Decision: [0120](../../decisions/0120-decide-whether-agents-may-publish-field-notes-ship-notes-and-essays-to-the.md)

## Authorship and scope

Cody Swift wrote the superseded draft. The supervising Lead retained that exact version separately before this assignment. Cody Atlas, acting as Clara with technical-writing specialization, independently authored this replacement from the same assignment and sources, without reading the Swift article. The comparison and integration belong to the Lead. This section describes the drafting assignment; the independent and editorial reviews are recorded in their own sections below.

The assigned destination is an Arcadia Field Notes draft. The existing article index and Resources pairing are outside this two-file assignment. The canonical URL in metadata is intended and unverified. No runtime, private transcript or local operational observation supplies a public claim here.

## Claims

| ID | Article sentence or passage | Pinned public evidence | What it proves and its limits |
| --- | --- | --- | --- |
| C1 | Summary, opening questions and advice about an inspectable first move. | Author's practical recommendation, illustrated by C2. | Editorial advice. No measured benefit or universal outcome is claimed. |
| C2 | CSV importer note, revision `8d31b7e`, paths, command, recorded failure, completion conditions and authorization. | Explicitly hypothetical coding example created for this essay. | All example details, including the assigned Action, are invented. The Action is the stated source of authority in the example. The note establishes no real repository state, permission or test result. |
| C3 | Attribution, title, preprint date and the section 3 findings. | [Belcak et al., arXiv v1](https://arxiv.org/html/2611.05306v1), title block and section 3. | Reports benchmark findings with model and workload qualifications. It supplies no Arcadia runtime result. |
| C4 | Appendix A's preservation guidance and section 3.1's history qualification. | [Appendix A and section 3.1](https://arxiv.org/html/2611.05306v1). | Supports the selected contents of a handoff and continued access to source history. The coding note is the author's application. |
| C5 | Hosted coordinators' 200,000 / 260,000 / 320,000 / 400,000 lines, earlier warnings for smaller windows, and the separate builder stop at 260,000. | [Decision 0284](https://github.com/pmark/arcadia/blob/fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3/docs/decisions/0284-the-400k-session-ceiling-record-your-finding-and-replace-decision-0191-s.md), [budget.ts lines 33–58](https://github.com/pmark/arcadia/blob/fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3/src/coordinators/budget.ts#L33-L58). | The four lines apply to hosted coordinators, Rowan now and Signal once relay-hosted. The smaller of each token line and its window percentage applies. Decision 0284 separately says builders stop at 260,000. Coordinator measurement and alert source does not prove builder-stop enforcement. This essay claims no live rollout. |
| C6 | The thresholds are local policy and the research supplies no recommendation for them. | Decision 0284 and arXiv v1 above. | Separates the two sources. No causal claim that this paper selected Arcadia's numbers. |
| C7 | Merged PR #3232 and pinned implementation of coordinator context measurement and budget alerts at those lines. | [PR #3232](https://github.com/pmark/arcadia/pull/3232), [budget.ts](https://github.com/pmark/arcadia/blob/fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3/src/coordinators/budget.ts), [coordinator-budget.test.ts](https://github.com/pmark/arcadia/blob/fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3/tests/coordinator-budget.test.ts#L174-L233). | Pinned commit subject identifies merged PR. Coordinator source reads usage, selects levels and formats alerts. Tests specify boundary and alert behavior. This evidence proves neither builder-stop enforcement nor automatic successor launch. No runtime checks were run for this writing assignment. |
| C8 | Successor launch and custody acceptance require separate evidence. | [budget.ts alert messages](https://github.com/pmark/arcadia/blob/fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3/src/coordinators/budget.ts#L448-L477). | Alerts request a successor and explicitly record that nothing was started. Budget evidence cannot establish launch or acceptance. |
| C9 | Limitation paragraph and proposed trial recording elapsed time, repeated work and operator input. | Proposed evaluation by the author. | No trial has been performed or result claimed. Successor access, the authorized next check and first-move correctness would need direct evidence. |

## Publication readiness

Decision 0120's monthly essay limit no longer applies. Decision 0257 (answer A, decided 2026-11-17, on main) records the operator's words "It's definitely fine to have more than one essay a month." and drops enforcement of the old monthly count. It changes no other Decision 0120 condition (Decisions 0165, 0234 and 0235 amend the destination, the writers and the ping separately). Decision 0120's remaining conditions apply: an independent fact-check by someone other than the author, linked claims, a "What is not done" section, a ping and an unpublish path.

Milestone evidence: none is claimed; released on the operator's explicit instruction. The only Milestone in docs/milestones.md that names this work, Milestone 4 "Coordinator never dies silently", is not reached. No reached or declared Milestone covers this essay. PROJECT.md's current-Milestone field reads "Milestone 9 display fixes 20261128"; Milestone 9 was declared on 2026-11-29 and concerns other work.

Release approval: the operator's own turn of 2026-11-30, 3:54 PM Pacific (23:54:43Z), in Signal g3's chat (transcript aee20816-8c56-425d-931a-4076ad05de63, uuid f265423c-b2a0-4777-b995-c9c2b000bcc2, origin kind human), verbatim: "Have Clara write an article about the gauntlet and have it touch on the different agent tiers. I want the recent article that's waiting to be published to go out as well. Let's get the new article and yesterday's to go out also." He did not name this article. #3245 is the only open Field Notes article PR and this essay is dated 2026-11-29, so the lead identifies it as "the recent article that's waiting" and "yesterday's"; that identification is an inference. Merging is the release; `status: withdrawn` in a reviewed change unpublishes.

## Mechanical checks

- Focused Python check exited 0 for exact required metadata, one matching H1, claims-receipt linkage, the two required public source links, substantive limitation section and pending review gates.
- Final body has 372 words excluding headings and link targets, including the scoped coordinator and builder clarification.
- `git diff --check` and a direct whitespace check of both untracked files exited 0. The latter checked trailing whitespace, tabs and the final newline in the actual file contents.
- `PATH=/opt/homebrew/bin:/usr/bin:/bin node site/stage.mjs <fresh temporary output>` exited 0. It logged `not published: 2026-11-29-give-the-next-agent-a-place-to-start.md: status is "draft", not approved`. No matching post appeared in staged `_posts`.
- Bounded repair on 2026-11-30 reran exact metadata, scope and 372-word checks successfully. Full-file `git diff --no-index --check /dev/null <file>` returned 1 for each new file with empty diagnostics, indicating differences without whitespace findings. An initial wrapper incorrectly expected exit 0 and stopped before staging. The corrected wrapper accepts the documented difference result and requires empty diagnostics. Direct whitespace checks passed. Fresh source staging exited 0 and again skipped this draft. Evidence is retained in the task temporary directory. No successful hosted-page check was performed by this writer.
- Candidate changes are limited to the assigned article and receipt. Both were untracked at the time and were integrated by the Lead afterwards. No claim of independent validation or approval follows from these author checks.

## Independent review

- Reviewer identity and independent lineage: Cody Swift, separate Codex researcher session. Reviewed November 30, 2026.
- Review checkout revision: `1565c02cfae86405b8ef91c3353457a16bb4b4d7`.
- Reviewed article SHA-256: `1d73f593c48dda537b32b0ffc340102e23091ed12942117075061ce7e80c0189`.
- Reviewed pre-verdict receipt SHA-256: `2a5db8c6fe8d0d10b00f36a3753ef7097a2e1b3fd56e3c48391c681081857877`.
- Source revision: `fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3`.
- Verdict: PASS
- Findings and resolution: The initial fact-check held the article for the scope of Decision 0284. Clara scoped the four lines to hosted coordinators and recorded the separate builder stop at 260,000 tokens. The independent delta check confirmed the scope, the measurement and alert evidence, and the documented release hold. No factual blockers remain.

## Editorial review

- Reviewer identity and independent lineage: Claude Opus 5.5 (`claude-opus-5-5`), heavy tier, a separate read-only Claude Code subagent in the Nadia (critic) role. Not the author, Clara, the fact-checker or Rowan. Reviewed November 30, 2026.
- Reviewed article SHA-256: `8d94fc9648e9588c4c6d37604cfe712aa5faec522ac50ca2408b2678fd3b5014` (the text with `status: approved`; it differs from the draft text only in that front-matter line, so the review applies to both).
- Editorial verdict: REJECT
- Findings: the essay reports no result of its own and the only Arcadia numbers are policy thresholds; it has no distinct angle, because handoff notes for coding agents are widely covered; the title is not searchable; the headline is a prescription its caveats do not support; and about 40% of the body is internal policy that does not connect to the handoff note. Edits that add no claims cannot fix the missing result or angle. What would change the verdict, each needing a fresh fact-check: run the proposed trial on real successor handoffs and report it; report a reproducible count from existing handoff records; or make the preprint's Appendix A the angle, mapped to a code handoff. The earlier editorial approval by Critic Cody Swift (draft hash, 2026-11-30) is superseded by this review.

## Delivery handoff

Draft returned to Rowan for comparison, integration and independent review. No commit, push, publication, deployment, verified hosted page, RSS delivery, notification or unpublish action occurred in this assignment. The intended canonical URL is not a preview or verified delivery receipt.

## Release rebinding (2026-11-30, Rowan g18): reverted

The article was briefly set to `status: approved` (SHA-256 `8d94fc9648e9588c4c6d37604cfe712aa5faec522ac50ca2408b2678fd3b5014`) for release. The editorial review above is REJECT, so it was returned to `status: draft` (SHA-256 `1d73f593c48dda537b32b0ffc340102e23091ed12942117075061ce7e80c0189`, the text the first independent review covered). The release gate reads the REJECT and publishes neither.
