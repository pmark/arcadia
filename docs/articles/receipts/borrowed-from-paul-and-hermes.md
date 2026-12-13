# Field Notes evidence: borrowed-from-paul-and-hermes

- Type: ship
- Article: docs/articles/2026-12-13-borrowed-from-paul-and-hermes.md
- Source repository and pinned revision: pmark/arcadia@d178652 (main with #3521 merged); #3522 code at its head c386c16
- Prior art read at: ChristopherKahler/paul@f8552c72d0e69309a0cb61b5de5c85a06838ddcb; NousResearch/hermes-agent@16f2d5e1526fad0ca8a5379929ec005c70eacc45
- Cadence window: [2026-12-07T08:00:00Z, 2026-12-14T08:00:00Z); timezone: America/Los_Angeles (week in progress)
- Evidence collection: [2026-12-13T21:00:00Z, 2026-12-13T22:00:00Z): the work in thread "Absorb the best of PAUL into Arcadia"
- Previous verified publication/cutoff: newest dated article is 2026-11-18 (essay); no ship note in this window
- Eligibility: merged work (#3521) plus one open PR (#3522), labelled In review in the article
- Decision: [0120](../../decisions/0120-decide-whether-agents-may-publish-field-notes-ship-notes-and-essays-to-the.md)
- Requested by the operator on 2026-12-13: a Field Notes piece by Clara showing appreciation for the two pieces of prior art and explaining how their scenarios and user types differ from Arcadia's.

## Claims

| ID | Exact factual sentence, summary or number | Pinned public evidence | What it proves and its limits |
| --- | --- | --- | --- |
| C1 | "Two open-source projects gave Arcadia five ideas this week." | Both repos carry an MIT LICENSE; #3521 (close-out, done with concerns, failure sorting = 3) and #3522 (project skills, Telegram front door = 2), both opened 2026-12-13 | Counts the ideas built, not every idea considered |
| C2 | PAUL is by Christopher Kahler; Hermes Agent is by Nous Research | github.com/ChristopherKahler/paul; hermes-agent README "built by Nous Research" | Authorship as the repos state it |
| C3 | "We read their source code before building, not only their READMEs." | PAUL `src/workflows/apply-phase.md`, `unify-phase.md`, `templates/SUMMARY.md`; Hermes `agent/background_review.py`, `tools/skill_manager_tool.py`, `plugins/platforms/telegram/adapter.py`, `gateway/run_inbound_transcription.py`; cited in both PR descriptions | Read before the code was written in this thread; not an audit of either project |
| C4 | PAUL: a developer in a Claude Code session; plan, apply and close one piece of work at a time | PAUL README: "Plan-Apply-Unify Loop — Structured AI-assisted development for Claude Code"; "In-session context over subagent sprawl"; `workflows/unify-phase.md` | Our summary of its stated purpose |
| C5 | Hermes: one person, with an agent that runs on any model; chat, automations and research from a terminal or chat apps | Hermes README: "Use any model you want"; "Telegram, Discord, Slack, WhatsApp, Signal, and CLI"; "Built-in cron scheduler"; "Research-ready" | Our summary of its stated purpose |
| C6 | Arcadia: a solo operator with a portfolio of projects; many workers build and maintain many projects in parallel, with the operator deciding | `docs/loop.md` (per-project caps, decision cards, personas); `MISSION_LOG.md`/project memory on the portfolio goal | Describes the design; parallel portfolio use is not yet proven at scale |
| C7 | #3521: plans close with a planned-against-actual record; "done, with concerns"; failures sorted into code, spec, intent or blocked before a retry | `src/loop/closeout.ts`, `src/loop/tick.ts` (applyOutcome) at d178652; `tests/loop-closeout.test.ts` | Merged; tested with a fake launcher, not yet in real use |
| C8 | #3522: workers keep project skills inside reviewed pull requests | `src/loop/skills.ts` (skillsBrief: "Commit it in your pull request"), `tests/loop-skills.test.ts` at c386c16 | Open PR; the brief instructs this, nothing enforces it beyond review |
| C9 | #3522: a private Telegram bot carries typed messages and voice memos to Rowan | `apps/web/server/messaging.ts`, `apps/web/server/messaging.test.ts` at c386c16 | Open PR; tested with a faked Telegram API |
| C10 | "The Telegram door is off by default and has not run against Telegram itself." | `frontDoorFromEnv` returns off unless `ARCADIA_TELEGRAM=1`; the cloud container cannot reach api.telegram.org | Limit stated |
| C11 | "No worker has written a report or a skill in real use yet." | Both features were merged or opened on 2026-12-13; no live run is recorded | Absence claim as of 2026-12-13 22:00Z |
| S1 | Summary sentence | C7, C8, C9 | As above |

## Mechanical checks

- Front matter: type ship, status draft, channels [site, rss], not_done true, 2 existing tags, writer clara, operator_suggestion set.
- Body: about 207 words excluding link URLs (100–250 allowed); "What is not done" section present; no placeholders.

## Independent review

- Pending. A separate reviewer must fact-check every row and record the verdict and the editorial verdict here before `status` may become `approved`.

## Delivery handoff

- Pending: not approved, so the site build skips it.
