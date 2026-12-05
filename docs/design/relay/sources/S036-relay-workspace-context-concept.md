# S036: Operator's Relay and Workspace context concept, 2026-12-01

The quotation below is verbatim. The operator wrote it in Signal g10's chat on Tue 2026-12-01, about 10:50 PM Pacific,
and said it "isn't fully thought out or vetted". It is a concept draft: not a Decision, not an approved Plan, and it
grants no authority. The operator also framed it: eventually the Arcadia Workspace with Relay chat could be an extremely
powerful native app, but first it is a web app.

> Drive the next Relay and Workspace increment toward this experience:
>
> I talk to Relay naturally. It understands which work I mean, and Workspace follows the conversation so I can see what Relay thinks we’re discussing. I can correct or change that context without breaking the thread. Workspace gives me the evidence and controls that matter for the work in view.
>
> Make automatic context extraction the priority. Relay should resolve references such as “the checkout fix,” “that design,” and “go back to the release blocker” using the conversation and current Arcadia records. It should recognize when I’ve changed subjects, distinguish the current subject from something I mentioned in passing, and ask one focused question when it cannot resolve the reference reliably.
>
> Make that understanding visible and correctable. When Relay resolves a new focus, Workspace should show the relevant Project, Plan, Action, Design, or Decision, along with the current status and evidence. I should be able to keep the current view, choose a different record, or correct Relay in plain language. A correction should carry into the next turn. Navigating in Workspace should give Relay context it can use, with a visible indication of what scope it will use.
>
> Make the controls follow the context. A design should surface its open questions and evidence. An Action should surface its owner, blocker, and next permitted step. A Decision should surface its choices and consequences. Reuse Arcadia’s existing controls and confirmation paths. When I’m drafting an instruction or reviewing a confirmation, keep its original target visible and fixed until I explicitly retarget it.
>
> Start by tracing the existing Relay overlay, Ask routing and receipts, Workspace navigation, and Next Move controls. Identify the smallest gap that prevents this experience and build one vertical slice through the real entry points. Reuse the existing record identifiers and scope model. Keep supervised use as the first delivery path so this work can provide value while unattended production is still being proven.
>
> Use this acceptance walkthrough. I start on a design, ask about a delivery blocker in another Project, correct Relay when two records could match, and return to the original design. At each step I can see Relay’s focus, understand why it chose that record, correct it, and reach the appropriate existing control. An ambiguous reference leaves any pending instruction attached to its original target. After a refresh, Workspace restores the conversation’s last confirmed focus and shows any unresolved context.
>
> Report the working walkthrough, what was verified, and the single next gap. Prefer a slice an experienced developer can use to manage real work over a broad redesign that delays that first useful experience.

## Agent note, not the operator's words

Copied from the Signal handoff `coordinators/arcadia/signal/handoffs/relay-workspace-context-concept-20261201.md` in the
`martianrover` workspace (file sha256 `6e4a6d729b6779d469bdec24828ac69236bc9ee725b38d014bbe8b96394ceb09`, which covers
that whole file, including Signal's header). Intake Issue: pmark/arcadia#3293. The operator's framing sentence above is
Signal's paraphrase, not a quotation.
