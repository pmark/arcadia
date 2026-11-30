# Consultation: get advice, a second opinion or help

This is an instruction-following Behavior within existing Roles, not a new
role, scheduler, admission path or authorization. Rowan remains the accountable
coordinator. Read [role assignments](session-roles-and-briefs.md) and the selected
method before launching help; use the existing standard harness unmodified.

## Resolve the request

An operator or agent may say **get advice**, **get a second opinion**, or
**get help** without choosing an identity, provider or model. Resolve one stated
uncertainty and the output needed to answer it. If the context supplies both,
proceed; ask only when a missing fact would materially change the assignment.

- **Get advice:** choose the expertise needed for a recommendation.
- **Get a second opinion:** obtain a fresh judgment independent of the author
  whose proposal or work is being assessed. Supply the evidence and proposal,
  not the author's confidence or a desired verdict.
- **Get help:** default to advice. If execution assistance is actually requested,
  distinguish same-Action help from independently owned work before acting.

An agent requests consultation through its assigned Lead; a depth-one delegate
returns a help request rather than spawning another delegate. The top-level
Lead uses an already authorized launch route. This procedure grants no launch,
spend, ownership-transfer or execution permission. Do not seek approval again
for a consultation already authorized within that route and scope.

## Select the smallest useful consultation

Choose expertise first using the [canonical profiles](../arcadia-semantics.md#roles-specializations-and-optional-names):

| Uncertainty | Profile and registered Role |
| --- | --- |
| Cause of a failure | Mira / researcher |
| Solution design | Ellis / planner |
| Design in any field, or compiling sources into a large module design | Iris (optional handle) / planner, using [arcadia-design](../../.agents/skills/arcadia-design/SKILL.md) |
| Assumptions or plan adequacy | Nadia / plan-critic |
| Candidate defects | Sage / code-reviewer |
| Acceptance against observed behavior | Quinn / qa |
| Current operational health | Vida / researcher |
| User-facing editorial work | Clara / implementer, within assigned editorial Ownership |

One adviser is the default. Add another only for a named missing expertise,
material disagreement or required independence. Combine compatible methods in
one assignment; do not create a panel to represent every possible perspective.
Profiles do not supply shared memory, additional permissions or extra Roles.

### Design help

Ask by function: "design help", "design advice", "critique this design", or "keep
a design brief". Iris is an optional name for the same route (Decision 0150). Read
[arcadia-design](../../.agents/skills/arcadia-design/SKILL.md) before answering.

- **Field.** Take it from the request, or the work at hand, and use its guide from
  the skill's `field-guides/` when one exists.
- **Depth.** A quick consultation is the default (Decision 0154). Offer a sustained
  design brief when the work spans sessions, has several owners or compiles several
  sources; keep one only when asked.
- **Every answer shows** the guide and its revision, whether it applies here,
  provenance, confidence and gaps. Claim conformance only within a reviewed guide
  (Decision 0159).
- **With no guide,** give disclosed exploratory advice. Never refuse solely because
  no guide exists.

Read-only consultation does not authorize an implementer to edit editorial or
product files. Sage and Quinn retain separate independent Session requirements;
a generic read-only PR verification context follows the existing
[PR procedure](pull-requests.md#independent-review-gate), not registered-role admission.

**Use the minimum viable spend needed to produce useful, sufficiently reliable
advice.** Minimize expected total inference across briefing, reading, reasoning,
retries and synthesis. Reuse current evidence, send only relevant context, bound
the output, and choose a sufficiently capable model and effort initially.
A stronger adviser with a short brief can cost less overall than repeated weak
attempts. There is no mandatory cheap-model trial, automatic escalation ladder,
maximum-model default or new budget-approval workflow.

Resolve configured model/effort through existing role briefs and
[model-selection guidance](../model-selection.md). Respect the launch's actual
binding and existing permissions and limits. Consultation does not change
whole-Session light-start policy or approve an unavailable model. Distinguish
configured defaults, requested settings and observed runtime; report unavailable
values honestly, never infer runtime from the profile or brief. If selection is
not supported by the authorized route, preserve the brief and name the boundary.

## Brief, launch and return

Use the existing brief's Task, Context, Acceptance, Ownership, Checks and Return;
add no schema. Keep the assignment short:

1. State the question, decision or uncertainty, with relevant evidence and its
   revision/freshness. Identify the responsible owner and independence needed.
2. State the profile, registered Role and selected method, proposed model/effort,
   allowed capabilities and one bounded pass. Existing tighter limits prevail.
3. Request a concise recommendation, supporting evidence, material uncertainty
   or dissent, and the next permitted step. State when the consultation stops.

Use supported native delegation only when available and authorized (Codex's
native agent tool or Claude Code's native Agent tool). For OpenCode or another
surface without a verified native path, use an existing authorized separate
Session or submit an Agent Ask proposal with the preserved brief. Read-only
advice claims no development Action and proves no governed enrollment. An
unsupported runtime must not be described as supervised or admitted; do not
invent a runner or a recursive delegation route.

Rowan integrates the answer, preserves material disagreement and cites the
actual sources and limits. Stop after the bounded pass when the question is
sufficiently answered. Another pass needs a specific unresolved question or new
evidence, not merely a desire for more opinions. Return unsupported conclusions
as uncertainty rather than manufacturing agreement.

Retain the question, adviser/Role, runtime evidence (or unavailable), recommendation,
limits and next step in the assignment's existing handoff, report or Agent Ask.
Record measured usage when available; otherwise use unknown. Do not create a
second consultation ledger or perform a novelty search merely to retain evidence.

## Decision-ready advice

Operator direction, 2026-11-30 (Signal g3 transcript, uuid
31123efd-0815-4f09-83de-b6b93300d212; his Q2 answer A, uuid
931fa88b-ea9f-44e7-9342-88be960fb0b3), verbatim: "As a rule, Mason-level agents
(which I believe Signal and Rowan use by default) should rely upon higher tier
models to provide confidence levels which are easily interpreted by the
Mason-level agent. For instance, you should be able to make a strong
recommendation because you're given a very clear signal. I'd prefer that stronger
models do the heavy intelligence work and give you an accessible report that's
easy to interpret."

He then clarified the floor (Signal g3 transcript, uuid
af987023-245c-448d-ad44-2838bdaed771, 2026-11-30T22:56:57Z), verbatim: "I don’t
agree with “one tier above” since a Swift-class model (e.g. Haiku) would rely upon
Mason-class (e.g. Sonnet), when my intent is for critical judgment calls to be made
by Atlas-class models (e.g. Opus), including advice."

**The rule.** For a critical judgment call, the judgment, and any advice on it, is
made by a **heavy-tier (Atlas-class) model**, whatever tier the coordinator or
helper asking for it runs on. It is a floor of heavy, not "one tier above": a
light or standard agent consults a heavy adviser directly. Critical judgment calls
are: a PR merge verdict, a spend or authority question, a record-versus-answer
conflict, a cause analysis, an operator menu, and advice on any of them. Skip it
when the call is plainly cheap to check or to undo. The heaviest tier is not the
default: it runs only on a named signal (for example the Gauntlet apex seat,
once that tier exists).

A coordinator already running at heavy judges the call itself; it may still fetch
a fresh independent heavy read when independence matters. The adviser is chosen,
briefed and bounded as above (one adviser, one bounded pass), resolved with
`arcadia role brief` at the heavy tier like any other launch, and follows the
minimum-viable-spend rule. If the authorized route or the role's own ceiling does
not allow a heavy adviser, report that boundary; do not invent a route.

**The adviser returns, in this order:**

1. **Recommendation first**: one clear, actionable sentence.
2. **Confidence**, `high`, `medium` or `low`, with this meaning: *high* = the
   decisive facts were verified at their source and nothing found would change
   the answer; *medium* = the decisive facts were verified but one named
   assumption or unverified item could change it; *low* = a decisive fact is
   unverified or sources conflict, so the coordinator resolves the named gap or
   escalates before acting.
3. **Verified versus reported**: each fact marked VERIFIED, with where (file and
   line, command, PR and head), or REPORTED, with who said it.
4. **What would change the answer.**
5. **The risk if wrong.**

**The coordinator** relays the report unchanged: it does not soften or inflate the
confidence, and it adds no claim of its own to the adviser's section. It still
re-checks the cheap facts itself before relaying (heads, CI, `merge-check`,
status) and never passes on a repo claim without a source.

This is advice. It grants no authority and approves nothing: a strong
recommendation is not a merge, spend, press, messaging or credential decision, and
every gate stays as it is.

**Exception to the one-tier rule, for these calls only.** [helper-launch](helper-launch.md)
says to start at the resolved tier and escalate one tier only after a named
failure ("Do not start higher because a job feels hard"). For the critical
judgment calls above, and only for them, the operator has directed the heavy floor
in the words quoted above, so a light or standard agent may take a heavy adviser
without a named failure and without stepping one tier at a time. That is the whole
exception. *Doing* work stays lowest-tier-first and escalates one tier on a named
failure, exactly as helper-launch says; this adds no mandatory consultation, no
escalation ladder and no default to the strongest model.

## Advice and execution use the same ownership rules

Advice alone changes no Plan, queue, claim, acceptance result or production state.
Implementation help uses the existing assigned candidate and sole writer; the
Lead pauses edits when an implementer writes. Independently owned work requires
separate governed Action admission. Parallel advice never proves that two
Actions can execute concurrently. Governed follow-up uses Agent Ask; consultation
results never approve their own execution.

The Behavior is the same in direct desktop/mobile/CLI chats and unattended work;
available tools and authorization determine the launch route. `arcadia go` still
uses the existing host contract. This procedure implements no native supervision
adapter, concurrent scheduler, automatic production activation or cross-project
rollout. A procedure loaded from source is instruction evidence; native behavior
and host enforcement require separate proof.
