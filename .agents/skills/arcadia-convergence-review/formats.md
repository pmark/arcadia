# Gauntlet formats

> **NOT IN FORCE until Decision 0311 is answered and this change is merged.**
> Decision: `0311`. Grants no authority.

## Significance

A finding is **significant** when, if acted on as written, it would:

- change a recommendation, the order of work, or a dependency;
- change an authority or safety claim;
- move a committed milestone date by 2 or more days;
- correct a fact or mechanism that would change an action.

Everything else is **minor**. A step tagged `UNVERIFIED:` counts as one open
significant item until it carries a citation.

## Finding (one YAML list item)

Seats never assign IDs. The coordinator assigns `R<round>-<n>`.

```yaml
- id: R4-1
  reviewed: {part: part2, sha256: ce3bb8103452}
  severity: significant            # significant | minor
  class: mechanism                 # recommendation|order|dependency|authority|safety|date|fact|mechanism|consistency
  live_risk_now: false             # true: tell the coordinator at once, not at round end
  anchor: "C4 rehearsal row"       # heading or line range in that part
  quote: "<challenged text, at most 200 chars>"
  consequence: "<what goes wrong if acted on>"
  evidence: [{kind: file, ref: "scripts/example.sh", line: null, at: "<commit or file sha>"}]
  reopens: R3-1                    # or null
  proposed_fix: "<one line>"
```

## Response

```yaml
finding: R4-1
verdict: accepted            # accepted | rebutted | partly
verified: [<evidence entries>]
change: "<one line>"
new_sha: {part2: <sha256>}
beyond_finding: null
```

A rebuttal of a significant finding must cite evidence. It stands only if the next
fresh reviewer agrees; otherwise it becomes an operator picker item.

## Verdict

```yaml
seat: reviewer              # reviewer | author | apex
round: 4
read_mode: whole            # whole | delta | part
reviewed: {part2: <sha256>}
significant: 0
minor: 2
converged_parts: [part1, part2]
verdict: converged          # converged | not_converged | split | escalate
tokens_reported: 0
wall_min: 0
```

## Round ledger (`ledger.jsonl`)

Append-only: one JSON object per line. Never rewrite or delete a line; correct by
appending a new event. Each event carries UTC time, seat, round and sha.

Event types: `snapshot`, `packet`, `finding`, `response`, `verdict`, `rule`, `escalation`, `tokens`, `operator_answer`, `metrics`.

`escalation` names the signal and the tier change (only `light`, `standard`, `heavy`; the ceiling comes from `arcadia role brief` `escalationTier`):

```json
{"t":"<utc>","type":"escalation","round":4,"seat":"reviewer","named_signal":"reviewer disagreement","from_tier":"light","to_tier":"standard"}
```

`tokens` records reported tokens per seat and per significant finding. Reported is not billed.

```json
{"t":"<utc>","type":"tokens","seat":"reviewer","round":2,"tokens_reported":0,"note":"reported is not billed"}
```

```json
{"t":"2026-12-01T10:00:00Z","type":"snapshot","round":1,"seat":"coordinator","parts":{"part1":"<sha256>"}}
{"t":"2026-12-01T10:20:00Z","type":"verdict","round":1,"seat":"reviewer","significant":2,"minor":1,"verdict":"not_converged","read_mode":"whole"}
{"t":"2026-12-01T10:40:00Z","type":"operator_answer","round":null,"seat":"operator","decision":"<number>","answer":"<verbatim letter>"}
```

## Metrics row (written at close)

```json
{"t":"<utc>","type":"metrics","run":"<subject>","parts":2,"kb_final":0,"rounds":0,"significant_by_round":[0],"tokens_reported":0,"tokens_by_seat":{"author":0,"reviewer":0,"apex":0},"tokens_per_significant":0,"significant_total":0,"tiers_escalated":[],"control":{"ref":"<control run id or none>","tokens_reported":0,"significant_missed_by_control":0},"wall_min":0,"apex":false,"operator_touches":0,"note":"reported is not billed; estimates to be tuned"}
```

Use it to tune the caps in `SKILL.md` section 6 and the falsification rule in section 9. Figures are self-reported
subagent counts. Reported is not billed.

## Merge verdict card (PR body or handoff)

```
Merge verdict card
- class: <routine class>
- verdict: merge now | merge later with named condition: <condition> | do not merge
- confidence: high | medium | low (reason: <one line>)
- rationale: <a few lines> · head <full sha> · review marker: "Independent review, head <short sha>"
```

A card with a doubt trigger present and no completed re-review or Gauntlet is
invalid and must not be presented.
