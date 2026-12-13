# Field Notes evidence: borrowed-from-paul-and-hermes

- Type: ship
- Article: docs/articles/2026-12-13-borrowed-from-paul-and-hermes.md
- Source repository and pinned revision: pmark/arcadia@d178652 (main with #3521 merged); #3522 code checked at c386c16; later commits on the branch are review fixes to the same features
- Prior art read at: ChristopherKahler/paul@f8552c72d0e69309a0cb61b5de5c85a06838ddcb; NousResearch/hermes-agent@16f2d5e1526fad0ca8a5379929ec005c70eacc45
- Cadence window: [2026-12-07T08:00:00Z, 2026-12-14T08:00:00Z); timezone: America/Los_Angeles (week in progress)
- Evidence collection: [2026-12-13T21:00:00Z, 2026-12-13T22:00:00Z): the work in thread "Absorb the best of PAUL into Arcadia"
- Previous verified publication/cutoff: newest dated article is 2026-11-18 (essay); no ship note in this window
- Eligibility: merged work (#3521). Ship notes normally cover merged work only; the open PR (#3522) is included, labelled Done with "tested with fakes", which is true when it publishes: the article publishes only when #3522 merges, under the operator's 2026-12-13 request for a piece about both enhancements
- Decision: [0120](../../decisions/0120-decide-whether-agents-may-publish-field-notes-ship-notes-and-essays-to-the.md)
- Requested by the operator on 2026-12-13: a Field Notes piece by Clara showing appreciation for the two pieces of prior art and explaining how their scenarios and user types differ from Arcadia's.

## Claims

| ID | Exact factual sentence, summary or number | Pinned public evidence | What it proves and its limits |
| --- | --- | --- | --- |
| C1 | "This week Arcadia built five ideas from two open-source projects; all five are merged." | Both repos carry an MIT LICENSE; #3521 (close-out, done with concerns, failure sorting = 3) and #3522 (project skills, Telegram front door = 2), both opened 2026-12-13; #3521 merged 2026-12-13 | Counts the ideas built, not every idea considered. True at publication: the article publishes only when #3522 merges (status approved, released by that merge) |
| C2 | PAUL is by Christopher Kahler; Hermes Agent is by Nous Research | github.com/ChristopherKahler/paul; hermes-agent README "built by Nous Research" | Authorship as the repos state it |
| C3 | "We read their source before building." | PAUL `src/workflows/apply-phase.md`, `unify-phase.md`, `src/templates/SUMMARY.md`; Hermes `agent/background_review.py`, `tools/skill_manager_tool.py`, `plugins/platforms/telegram/adapter.py`, `gateway/run_inbound_transcription.py`; cited in both PR descriptions | Read before the code was written in this thread; not an audit of either project |
| C4 | PAUL: a builder in Claude Code, shipping software, campaigns or automations; plan, apply and close one piece of work at a time | PAUL README: "Plan-Apply-Unify Loop — Structured AI-assisted development for Claude Code"; "Who This Is For": "Builders who use AI to ship — software, campaigns, workflows, automations"; "Every plan closes with UNIFY"; `workflows/unify-phase.md` | Our summary of its stated purpose |
| C5 | Hermes: one person, with an agent that runs on any model; a personal agent on a laptop or server, reached by terminal or chat apps, that runs scheduled jobs and writes its own skills | Hermes README: "Use any model you want"; "Telegram, Discord, Slack, WhatsApp, Signal, and CLI"; "Built-in cron scheduler"; "Autonomous skill creation after complex tasks"; "Runs anywhere, not just your laptop" | Our summary of its stated purpose |
| C6 | Arcadia: a solo operator with a portfolio of projects; many workers build and maintain many projects in parallel, with the operator deciding | `docs/loop.md` (per-project caps, decision cards, personas); `MISSION_LOG.md`/project memory on the portfolio goal | Describes the design; parallel portfolio use is not yet proven at scale |
| C7 | #3521: plans close with a planned-against-actual record; "done, with concerns"; a failing worker can name the cause code, spec, intent or blocked, and spec, intent and blocked go to the operator (no cause or code still retries); tested with a fake worker | `src/loop/closeout.ts`, `src/loop/tick.ts` (applyOutcome) at d178652; `tests/loop-closeout.test.ts` | Merged; tested with a fake launcher, not yet in real use |
| C8 | #3522: workers keep project skills inside reviewed pull requests | `src/loop/skills.ts` (skillsBrief: "Commit it in your pull request"), `tests/loop-skills.test.ts` at c386c16 | Built in #3522, merged when the article publishes; the brief instructs this, nothing enforces it beyond review |
| C9 | #3522: a private Telegram bot carries typed messages and voice memos to Rowan | `apps/web/server/messaging.ts`, `apps/web/server/messaging.test.ts` at c386c16 | Built in #3522, merged when the article publishes; tested with a faked Telegram API |
| C10 | "The Telegram bot is off by default and untested against Telegram itself; voice memos need a transcription command on the host." | `frontDoorFromEnv` returns off unless `ARCADIA_TELEGRAM=1`; memos refused without `ARCADIA_TRANSCRIBE_CMD` (`createFrontDoor`); the cloud container cannot reach api.telegram.org | Limit stated |
| C11 | "No worker has written a report or skill in real use." | Both features were merged or opened on 2026-12-13; no live run is recorded | Absence claim as of 2026-12-13 22:00Z |
| C12 | Operator suggestion: a closed plan's sheet shows "How it went" with each Done when line marked | `apps/web/src/components/Closeout.tsx`, `apps/web/src/views/Sheets.tsx` at d178652 | Merged UI; shown only while the plan is done |
| S1 | Summary sentence | C7, C8, C9 | As above |

## Mechanical checks

- Front matter: type ship, status approved, channels [site, rss], not_done true, 2 existing tags, writer clara, operator_suggestion set.
- Body: about 245 words excluding the H1, link URLs, emoji and the table rule (100–250 allowed); "What is not done" section present; no placeholders.

## Independent review

- Round 1: independent read-only reviewer (a separate subagent session, not the author), article at e449a59, source d178652 / c386c16. Verdict: HOLD; editorial: REVISE. Findings: table undersold PAUL (C4) and misread Hermes "Research-ready" (C5); Arcadia scenario unlabelled; "In review" not a Clara label; failure sorting overstated (cause is optional) and no fixture label; "front door" metaphor; ❓ items without owner; receipt path and missing suggestion row. All applied in the next revision.
- Round 2: a second independent read-only reviewer session, article at 5636e73. Verdict: HOLD; editorial: REVISE. Findings: "only code failures retry quietly" false (a failure with no cause also retries); "Proposed" label contradicted "built and tested"; trailing blank line; C11 quote mismatch. All applied in the next revision; advisory on stating where the proof ran in the opening left as is (stated in the Done and What is not done lines).

- Round 3: a third independent read-only reviewer session, article at bf0667e, PAUL f8552c7 and Hermes 16f2d5e1 re-cloned. Reviewer's verdict PASS, editorial APPROVE, no blocking findings. Advisories: thin word-count margin; missing Drafts link in the README (not added: that README is a pinned source reference); receipt pin older than the article head (noted above); ❓ items have no owner (left honest).

- After round 3 (not re-run): "not merged" became "built and tested with fakes", and the ❓ line dropped "#3522 is not merged", because the article would publish only when #3522 merges (code review note at bf0667e). Both edits remove a claim; none adds one.
- Delta check: a fourth independent read-only reviewer session checked the article's changes since bf0667e (status, "built and tested with fakes", the shortened ❓ line) and the two new `site/_data/resources.yml` entries against the code and this receipt. No blocking findings; its advisories (resources wording firmer than the article, a stale Eligibility label) were applied. Verdict: PASS.
- Delta check 2: a fifth independent read-only reviewer session checked the release-state wording (summary, "all five are merged", "✅ Done, from Hermes … tested with fakes"), which adds a Done claim that is true only once #3522 merges, the merge that publishes the article. Verdict: PASS; its advisory (C8/C9 wording) applied.
- Verdict: PASS

## Editorial review

- Critic: the round 3 reviewer (a separate read-only session) applied the Field Notes gate: plain claim, real result with its limits, honest certainty labels, credit to both projects without overclaiming.
- Editorial verdict: APPROVE
- Release approval: the operator chose "Publish on merge" on the decision card "Publish Clara's PAUL and Hermes article when PR 3522 merges?" (2026-12-13 22:00Z). Merging PR #3522 is the release; set `status: withdrawn` in a reviewed change to unpublish.

## Delivery handoff

- Publishes when PR #3522 merges.
