# Pinned Plan-amendment Operator actions

`arcadia-plan-amendment-v1` is the shared contract for an operator click that
amends one existing Plan Action. The implementation is
`src/operatorActions/planAmendment.ts`; `scripts/run-plan-amendment.mjs` bounds
its complete preview, apply, and publication invocation to four minutes.
Generated executable scripts only pass their descriptor and `run` or
`--describe` to that shared launcher. They contain no settlement flags, parsing,
fingerprints, or retry logic.

This is required by `AGENTS.md`, not an optional example. Prepare an exact
`planAmendment` descriptor and generate its five-line executable with
`planAmendmentLauncher(id)` from `src/operatorActions/libraryContract.ts`.
That pure function supplies the one accepted launcher shape. Run
`mise exec -- pnpm check:operator-scripts` before publishing; the CI lint job
checks **every** library pair with the same validator `/runs` uses before launch.
Extra executable commands, cross-wired descriptors, unsupported flags and
repeatable approvals are refused. The checker reads files only: no button,
workspace or settlement is executed.

Other Agent Ask operator scripts declare `agentAsk` with exactly `proposal`,
`intent`, and `targetRef`. Inactive draft-Plan creation uses `intent: plan` and
`targetRef: null`; an existing Plan target requires the shared runner instead.
The detached dashboard runner preserves its operator execution context. The
canonical settlement path checks the actual proposal before preview, apply or
receipt replay, so falsely declaring draft creation cannot authorize an
amendment. Only the shared runner's synchronous in-process scope satisfies
that fence; there is no CLI flag or environment value granting runner authority.
Ordinary manual/candidate settlement keeps its existing approval rules. When
Arcadia launches a newly governed managed Session, it clears the two operator
markers at that child-process boundary. The dispatching operator script and its
ordinary helpers keep their markers and remain subject to the fence.

For entries without `planAmendment`, detecting settlement tokens in shell text
is only a diagnostic heuristic: a wrapper can hide those strings. The actual
proposal check in `assertOperatorSettlementContract` is authoritative at runtime,
including for an undeclared helper. Declared Plan amendments still require the
exact canonical launcher in both CI and `/runs`; do not expand the token regex
as a substitute for the runtime fence.

These are deterministic guards for the supported operator-action paths, not a
sandbox against malicious host code that deliberately strips context or rewrites
the checker. Such bypasses are forbidden by `AGENTS.md` and remain subject to
review. The runner still supports only its declared single-Action envelope;
unsupported amendments need a capability proposal instead of custom logic.

A descriptor's `planAmendment` pins the primary checkout, origin, branch,
reviewed ancestor, exact Ask bytes and proposal id, settlement request id, and
publication destination. Its envelope pins Project and Plan no-change fields,
the complete Action before and after, and an explicit list of preserved Action
fields. It contains no publication-time preview fingerprint. Version 1 refuses
extra settlement options: responsibility, activation, placement, and queue
revision flags cannot slip into the generated command.

On a click, the runner validates the checkout, source and workspace, previews
only the named proposal through the real Agent Ask settlement command, and
checks its fingerprint-bound structured document and queue effects. The only
allowed document effects are the pinned Action replacement, the canonical
Plan update date, and byte-identical archival of that Ask. All other Action
fields, Plan fields and body text, other Actions, and the queue remain unchanged.
The runner applies with exactly those settlement flags and that fresh
fingerprint. It rechecks source bytes, descriptor, Project, document before
images and queue under the canonical workspace write interlock before mutation.

A timestamped `runs/<timestamp-pid>/` folder preserves preview, canonical
settlement receipt, result, log and failure handoff. The atomic
`runs/receipts/<id>.json` is the dashboard projection, with a stable reason,
plain-language changed field and recovery step. `/runs` only launches the
executable and displays this receipt; it performs no settlement interpretation.
Old run folders and dashboard one-shot success state remain the audit trail.

A failed precondition changes no governance. A publication failure leaves the
canonical settlement commit local and reports `PUBLICATION_FAILED`. The same
request verifies its committed diff, archived Ask and current target, then
publishes that exact commit without another apply. It refuses unrelated local
commits or remote divergence. Dead process locks are reclaimable under a shared local SQLite write interlock,
with an ownership recheck before removal; live claims
refuse duplicate clicks. An invocation that dies before recording its result
gets a launcher failure receipt and preserves any existing canonical receipt.

## Plan activation

`arcadia-plan-activation-v1` is the second pinned shape of the same runner: a
descriptor's `planActivation` settles one accepted `intent: plan` Ask that
targets a draft Plan and carries no Actions, with exactly
`--activate --action <id> --model <id> --effort <level> --top`. It uses the same
launcher, lock, receipts, canonical preview/apply with identical flags, write
fence, replay and normal push. Besides the checkout, Ask and settlement pins,
its envelope pins the `PROJECT.md` before-image (`slug`, `active_plan`,
`current_action`, `milestone`) and after-image, both Plans' before-images and
after-images (`status`, `current_action`; the activated Plan also its
`recommended_model` and `recommended_reasoning_effort`), the first Action's
identity, status, responsibility and clarification, the Mission Log path, and
the Project queue segment in dependency order. In images, `null` means absent.
The contract refuses after-images that do not follow from the before-images and
flags. The previous Plan is either `active`, which returns to `draft`, or finished
(`complete`), which keeps `complete`, as canonical settlement does (Issue #2278). The only allowed effects are those images plus each document's update
date, one appended Mission Log entry, the Ask archival, and this Project's queue
segment at the top with every other Project's order preserved. The canonical
settlement still refuses a running Session or Run and an Active production
scope covering the current Plan. `tests/plan-activation-runner.test.ts` covers
it.

### First activation

Publish a standalone activation card in Arcadia’s operator library using
the same launcher. The dashboard and runner must both support this contract.
Use the Project’s registered clean primary checkout, its origin, branch and
exact reviewed commit. Pin the existing draft and its first eligible Action,
the full dependency-ordered queue segment, model, effort and Mission Log path
(`MISSION_LOG.md` if absent). The Runs display uses the card’s authored text. In
`desired_effect` and `authority.does`, state the Project, Plan, reviewed
revision, first Action, model, effort and complete ordered segment at the
top. Explain that other Projects retain their current order and that the
commit stays local for review. Include these first-only fields.

- Set `envelope.previousPlan` to `null`, both predecessor images to `{}`,
  both Project pointers and the draft’s current Action before activation to
  `null`. The first Action must lead the segment.
- Put the original strict Ask text including line endings in `ask.inline`.
  Pin its UTF-8 SHA-256, request id in `ask.proposal`, and the reserved
  `.arcadia/asks/agent-ask-<request-id>.yaml` path. No source or archive
  file may exist there. An existing inline preview must match exactly.
- Add `mode: local-review` to `publication`. Keep the origin and branch pins.
  A START card cannot include this variant. A CLI operator flag alone cannot
  apply it.

Approval updates the local Project, draft, Mission Log and Project queue
segment. It authorizes no push, merge, grant or Session. Keep the
`SETTLED_LOCAL` receipt and preserve its exact commit on a review branch for
a Project PR. A retry at that commit verifies the settlement and returns
`REPLAY_LOCAL`. If HEAD has moved or recovery is reported, preserve the
original receipt and reconcile that commit before proceeding.

Validate candidate descriptors before publishing their buttons:

```sh
mise exec -- pnpm exec vitest run tests/plan-amendment-runner.test.ts \
  apps/dashboard/app/api/operator-script/accept-close-ask-traceability-scope.test.ts \
  apps/dashboard/lib/operatorScriptReceipt.test.ts
```

These tests execute the generated action against a real temporary workspace
and local bare origin. They use the real preview/apply implementation and no
network, model, production Grant, or live operator amendment. CI includes them
in the normal unit shards. The migrated traceability action is inspected and
only described in tests; it is never executed against the live checkout.
