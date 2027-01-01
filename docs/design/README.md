# Design documents

- [What the Operator app should feel like](OPERATOR-VISION.md): the operator's vision for every operator surface: the outcome, follow-through, when to interrupt, what to leave out and seven signs of success. Read it first (2026-12-21).

- [Arcadia's UX vision](UX-VISION.md) — why UX is Arcadia's differentiator: the core loop in every modality (sight, voice and screen reader, sound off, touch and haptics), accessibility past the floor for blind and deaf operators, the phone as remote and the big screen as stage in one event-driven session, what that asks of the API, and a staged path (proposal, 2026-12-10).

- [DESIGN.md](../../DESIGN.md) — the web app's strict design contract: semantic tokens in the Mission Control site's styling ([light](tokens/base.tokens.json), [dark](tokens/base.dark.tokens.json), [example Project theme](tokens/theme.example.json)), portfolio and Project brand theming, show-don't-tell visual forms and medium-independent interaction principles (proposal, 2026-12-10).

- [Open a task's live session](task-session/README.md) — Iris's design for opening a loop worker's session from the task sheet in the web app, reading it as a conversation and telling the worker something, with mocks (proposal, 2026-12-11; nothing built).

- [One conversation across every project](one-conversation/README.md): a draft for the plan step of that name: one place to talk to the coordinator, the project and thread over each message, Move between projects, the question when the project is unclear, and finding an older thread, with a throwaway [sketch](prototypes/one-conversation.html) (draft, 2027-01-01; nothing built).

- [Velocity](velocity/README.md): Iris's design for how fast work is planned and merged, per Project and across the portfolio. It has phone-first sketches, merged and planned tiles for this week against last week, a 7-day chart (filled merged bars beside outlined planned bars), the unsized count, T-shirt points, a screen-reader summary and table, and a throwaway [sketch](prototypes/velocity.html) (design, 2026-12-13; nothing built).

- [The eyes-free loop](eyes-free-loop/README.md): Iris's design for running the loop by voice, hands-free or with VoiceOver and eyes closed: hearing what needs you, answering a card, starting a plan and adding a task, each with its read-back and spoken yes; the yes contract (expiry, re-check, one pending), talk triggers without a wake word, earcon twins, build slices and the riskiest assumption (design, 2026-12-13; nothing built).

- [Outputs and the Library](library/README.md): Iris's design for the Outputs part on replies and each Project's Library (Views › Library). An output is one object (kind glyph, name, who, when) shown as a row in its reply, a row in the Library and a preview sheet. It has phone and laptop sketches, screenshots in the workspace asset store, a `library.jsonl` ledger so the Library never reads git, and a throwaway [sketch](prototypes/library.html) (design, 2026-12-13; nothing built).

- [Zen Mode as a complete layer](zen/README.md): Iris's design for Zen as a child-simple layer: every screen is one plain sentence, at most two big buttons and a quiet way back. It covers four walks, all without leaving Zen: see what needs you, answer it, start a plan ("Start something", then the draft comes back as a "Start it?" ask) and hear status ("Tell me"). It adds a plain-words guard with fallbacks, a table showing every Zen action uses an existing call and gate, and build slices (design, 2026-12-13; the calm home and one-at-a-time asks are built).
- [Zen composer](zen/composer.md): the operator's idea (2026-12-17) of a full-screen, voice-first composer where at least 80% of use happens, with local speech that works offline. Captured, not planned.

- [Calm by design, the digest and the morning brief](calm/README.md): Iris's design for amber only when the operator is needed now (one predicate, one count on every surface, the six places amber leaks today), the plain "Nothing needs you." stage and its variants, the "Since <time>: N merged, N stuck, N need you" line with one row each, the 7:30 AM morning brief as a phone ping, a Brief view and speech, and one operator time zone setting for every time shown or spoken, with a throwaway [sketch](prototypes/calm.html) (design, 2026-12-14; nothing built).
- [The status bar, docked to the Operator header](status-bar/README.md): Iris's design for one horizontal bar under the header with three parts (status from the weather, the operator's mood on this device, notifications from the one `needsYouNow` count), docked or undocked per device, every width, light and dark, reduced motion, screen reader, keyboard (Alt+B) and voice, a Heads down mode that holds every new notice until a natural break, segment seams for a possible extension, and a T-shirt-sized build brief, with a throwaway [sketch](prototypes/status-bar.html) (design, 2026-12-19; nothing built).

- [The two-screen workspace](two-screen/README.md): Iris's design for the phone as remote and the laptop or TV as stage. Pairing is one QR scan (or a 4-digit code) over the tailnet, remembered after the first time. "Show on big screen" and "Bring to phone" move one view between the screens, and the stage holds a calm placeholder while the view is on the phone. The design sets out what each screen shows while paired (presence chip, shared focus ring, caption band, remote strip) and how voice heard on the phone steers the stage: go and point phrases move it, read-backs show there, and "this" resolves against the stage's targets. It has the tailnet-only guards, API additions, build slices and a throwaway [sketch](prototypes/two-screen.html) (design, 2026-12-14; the session hub and Remote view are built).

- [Settings, for each room and for the portfolio](settings/README.md): Iris's design for Views › Settings in each room (name, standing instructions, repository and folder, review skill, push channels, Autopilot caps, look) and a portfolio Settings place (Autopilot, caps for new rooms, time zone, morning brief, push channels, ping limit, app address, and this device's read-back, scheme and Zen). Each row is one line showing its value and whether it is set here or follows the portfolio, expands in place with read-back and Undo, and has its own link (`#/p/:slug/settings/:row[/:field]`, `#/settings/:row[/:field]`) built from one typed list of ids, with a table of which screens link to which row and a throwaway [sketch](prototypes/settings.html) (design, 2026-12-14; nothing built).

- [Fix-it cards for broken setup](fix-it-cards/README.md): Iris's design for one card per broken setup (Claude sign-in, GitHub token, ntfy, tailnet). Each card is a new `fix-it` kind with no options: a crimson ✕ and what broke, violet ■ chips for what it blocks, exactly one action (a copyable Terminal step for sign-ins and opening the tailnet, a Settings link for ntfy, a button only where Arcadia can safely do it) and a footer naming the check that closes it by itself. It covers the amber rule's one new clause, ordering when several are open, the ntfy and tailnet ping exceptions, build slices and a throwaway [sketch](prototypes/fix-it-cards.html) (design, 2026-12-14; nothing built).

- [Arcadia Design skill](../../.agents/skills/arcadia-design/SKILL.md) — the method for design help and large module designs, with its [record format](../../.agents/skills/arcadia-design/references/record-format.md). Sustained designs live here as `docs/design/<slug>/`. [Revision 8](agent-naming-and-design-help/arcadia-design-revision-8.md) records how it was filled in.

- [Agent insignia and generation prompts](arcadia-agent-insignia-prompts.md) — Astra’s proposed visual language for identities, roles, skills and Behaviors, with reusable prompts and validation limits.

- [Arcadia conversational workspace UX design specification](arcadia-conversational-workspace.md) — living product design specification, visual references, interaction rules, operator feedback, and open questions.
- [Relay: the three Workspace layers](relay/workspace-layers.md) — the scene shows status, the view defines context, and the Relay overlay is always available; approved by the operator with 1A and 2A.
- [Relay: the operator's actions](relay/operator-actions.md) — about 2,360 real operator messages grouped into 12 kinds of action, mapped onto the Conversation, Card and Thread model, with the 11 gaps that model exposes and what Workspace and Relay must own (analysis, 2026-12-07).
- [Relay Stack: a minimal Relay UX](relay/minimal-relay-ux.md) — Iris's exploratory proposal: five primitives (Sky, Thread, Card, Composer, Pin) covering every operator action and gap, four lettered choices for the operator, and a throwaway [prototype](prototypes/relay-stack.html) (proposal, 2026-12-07; no Action yet).
- [The operator's command center](operator-command-center.md) — one page for catching up after time away: ready taps that block progress first, then topic overviews clustered deterministically from the operator timeline, then a scoped feed with read, unread and pin, with a throwaway [sketch](prototypes/operator-command-center.html) (proposed, Issue 2224).
- [Session notifications](session-notifications.md) — how a coding session is woken by the events it waits on (merges, red checks, card presses, production changes, escalations): one read-only `arcadia timeline --wait` over existing records, a resumable cursor, and the first build step (proposal only).
- [Session evidence](arcadia-conversational-workspace-evidence.md) — source and validation limits for the design draft.

The companion [article](../articles/2026-10-14-arcadia-spatial-background.md) explains the experience conversationally.

- [Focused MVP milestone map and estimate](arcadia-mvp-milestones.md) — three milestones around the required real Ask experience; numeric estimates withdrawn.

- [Astra technical 80/20 analysis](arcadia-mvp-80-20-technical-analysis.md) — historical source-backed analysis; notebook scope and timing estimates are explicitly superseded.

- [Mission Control sky reuse in React](mission-control-sky-react-reuse.md) — pinned source, exact renderer behavior and mechanical Astro-to-React adaptation with visual-parity checks.

- [Operator presence and the workspace feed](operator-presence.md) — the status sky, the Presence profile menu (Quiet or Expressive), the Journey button and the throwaway moonlet prototype (Issue 1761); the registered Plan Ask predates the 2026-10-26 revision and needs an amendment.

- [Downlink: artifacts drawn in the sky's ink](downlink.md) — transparent schematics, annotated captures, reveals and sandboxed instruments that lift onto a Stage over the sol sky; artifact kinds, trust boundaries, choreography, candidate Actions, Decisions and a throwaway prototype (no Action yet).

- [Implemented shell](conversational-ui-shell.md) — merged routes, React sky, captures and proof limits.
- [Next Ask integration handoff](../reports/handoffs/20261015T0621Z-01a13dbc-5c50-7ef1-b48b-a9678ff4fb9b.md) — the next bounded implementation task and current coordination hold.
- [The next best step](next-step/README.md) — Zen's button to one next step: what can leave the list first, the order and its reasons, and steps batched into the time there is.
