# Field Notes evidence: give-the-next-agent-a-place-to-start

- Type: essay
- Article: docs/articles/2026-11-29-give-the-next-agent-a-place-to-start.md
- Source repository and pinned revision: pmark/arcadia@fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3
- Source reviewed: 2026-11-29, scoped policy clarification on 2026-11-30
- Cadence window: November 2026, America/Los_Angeles. The monthly essay slot is occupied. The next eligible calendar month begins December 1, 2026 at 00:00 Pacific (08:00 UTC). Recheck the slot before any release.
- Evidence collection: bounded public-source reading on 2026-11-29, pinned policy rereading and Lead-supplied publication verification on 2026-11-30
- Previous verified essay: [AI-written articles and their first fact-check failures](https://pmark.github.io/arcadia/posts/ai-written-articles-first-fact-check-failures/), published November 18, 2026. The Lead verified the live November feed on 2026-11-30. This draft has not been published.
- Eligibility: PENDING. A qualifying proven Milestone still needs to be identified and evidenced independently of merged PR #3232. The next calendar month alone does not establish eligibility. Keep status draft until the publication gates are satisfied.
- Decision: [0120](../../decisions/0120-decide-whether-agents-may-publish-field-notes-ship-notes-and-essays-to-the.md)

## Authorship and scope

Cody Swift wrote the superseded draft. The supervising Lead retained that exact version separately before this assignment. Cody Atlas, acting as Clara with technical-writing specialization, independently authored this replacement from the same assignment and sources, without reading the Swift article. The comparison and integration belong to the Lead. This receipt records no independent review of either version.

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

Decision 0120 permits essays at genuine Milestones, at most monthly. The Lead's live [feed](https://pmark.github.io/arcadia/feed.xml) verification identified the November 18 essay above, so November is occupied. December 1 Pacific opens the next calendar month, subject to a fresh slot check before release. A qualifying proven Milestone remains pending independently of PR #3232. No eligibility or publication approval follows from this repair.

The prior-publication verification is Lead-supplied. This repair's optional web-reader requests for the page and feed returned inaccessible/internal error and provide no additional verification.

## Mechanical checks

- Focused Python check exited 0 for exact required metadata, one matching H1, claims-receipt linkage, the two required public source links, substantive limitation section and pending review gates.
- Final body has 372 words excluding headings and link targets, including the scoped coordinator and builder clarification.
- `git diff --check` and a direct whitespace check of both untracked files exited 0. The latter checked trailing whitespace, tabs and the final newline in the actual file contents.
- `PATH=/opt/homebrew/bin:/usr/bin:/bin node site/stage.mjs <fresh temporary output>` exited 0. It logged `not published: 2026-11-29-give-the-next-agent-a-place-to-start.md: status is "draft", not approved`. No matching post appeared in staged `_posts`.
- Bounded repair on 2026-11-30 reran exact metadata, scope and 372-word checks successfully. Full-file `git diff --no-index --check /dev/null <file>` returned 1 for each new file with empty diagnostics, indicating differences without whitespace findings. An initial wrapper incorrectly expected exit 0 and stopped before staging. The corrected wrapper accepts the documented difference result and requires empty diagnostics. Direct whitespace checks passed. Fresh source staging exited 0 and again skipped this draft. Evidence is retained in the task temporary directory. No successful hosted-page check was performed by this writer.
- Candidate changes are limited to the assigned article and receipt. Both remain untracked for the Lead to integrate. No claim of independent validation or approval follows from these author checks.

## Independent review

- Reviewer identity and independent lineage: Cody Swift, separate Codex researcher session. Reviewed November 30, 2026.
- Review checkout revision: `1565c02cfae86405b8ef91c3353457a16bb4b4d7`.
- Reviewed article SHA-256: `1d73f593c48dda537b32b0ffc340102e23091ed12942117075061ce7e80c0189`.
- Reviewed pre-verdict receipt SHA-256: `2a5db8c6fe8d0d10b00f36a3753ef7097a2e1b3fd56e3c48391c681081857877`.
- Source revision: `fa6b670b8cd4a0a9a18ca8afa6751aceefe40ba3`.
- Verdict: PASS
- Findings and resolution: The initial fact-check held the article for the scope of Decision 0284. Clara scoped the four lines to hosted coordinators and recorded the separate builder stop at 260,000 tokens. The independent delta check confirmed the scope, the measurement and alert evidence, and the documented release hold. No factual blockers remain.

## Editorial review

- Reviewer identity and independent lineage: Critic Cody Swift, separate Codex editorial critic session. Reviewed November 30, 2026.
- Reviewed article SHA-256: `1d73f593c48dda537b32b0ffc340102e23091ed12942117075061ce7e80c0189`.
- Reviewed pre-verdict receipt SHA-256: `2a5db8c6fe8d0d10b00f36a3753ef7097a2e1b3fd56e3c48391c681081857877`.
- Editorial verdict: APPROVE
- The hypothetical CSV handoff gives the reader a checkable first move. The scoped delta preserves that example and clarifies the coordinator policy and the publication evidence still required.

## Delivery handoff

Draft returned to Rowan for comparison, integration and independent review. No commit, push, publication, deployment, verified hosted page, RSS delivery, notification or unpublish action occurred in this assignment. The intended canonical URL is not a preview or verified delivery receipt.
