---
arcadia: v1
type: plan
slug: decision-desk-a-record-only-operator-question-store-return-path-and-desk-card
project: arcadia
status: draft
milestone: "Decision Desk: a record-only operator question store, return path and Desk card, so everything that needs the operator is one short list with real buttons, built as side work beside the critical path."
token_impact: medium
token_budget: Deterministic management and validation; one bounded implementation pass and scoped review per Action after activation. Additional attempts require a named failure and a finite repair budget.
updated: 2026-12-10
actions:
  - id: operator-question-record-and-cli
    title: Add an additive operator_questions table and the arcadia question ask, show, answer, withdraw and ack commands, record-only and fail-closed.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Add an additive operator_questions table and the arcadia question ask, show, answer, withdraw and ack commands, record-only and fail-closed.
    expected_artifact: Evidence satisfying Agent Ask operator-question-record-and-cli
    clarification: clarified
    confidence: high
    source: Agent Ask plan-decision-desk-operator-questions-20261209
    why: "One place to ask and answer that no generic review, approve or dispatch path can mistake for work to execute."
    acceptance_criteria:
      - An additive migration creates an operator_questions table (id, revision, status, asker, question, options, recommendation, answer, ack); no existing table, enum or column is changed and review_items is untouched.
      - "arcadia question ask refuses, naming the reason and writing nothing: more than 4 options, an option with no consequence, any default or auto-decide field, and a kind in DECISION_CARD_EXCLUDED_KINDS."
      - "arcadia question answer <id> <letter> --expect-revision <n> uses a conditional UPDATE: a stale revision is refused and writes nothing, and when two answers race exactly one wins, shown by a test."
      - arcadia question show, withdraw and ack exist; ack records the acknowledging session and appears on show; an answered item is never edited.
      - A test proves that ask, answer, withdraw and ack create no Action, Agent Ask, Run, review_item or operator_interaction row, and that no review, todo-approve or dispatch path lists or acts on an operator question.
      - "The change adds new files plus the CLI registration, the schema migration and tests only; src/decisions/card.ts, review.ts and the dashboard are unchanged. Engine-freeze rule: the candidate PR stays open and unmerged until the operator admits it (checkpoint admission with a Phase-cause Issue) and approves at the green light."
    depends_on: []
    decisions: []
    references: []
  - id: operator-question-answer-watcher
    title: Add an answer mode to scripts/wait-for-event.sh so an asking session learns of the operator's answer without polling by hand.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Add an answer mode to scripts/wait-for-event.sh so an asking session learns of the operator's answer without polling by hand.
    expected_artifact: Evidence satisfying Agent Ask operator-question-answer-watcher
    clarification: clarified
    confidence: high
    source: Agent Ask plan-decision-desk-operator-questions-20261209
    why: "The asker needs a cheap background signal; delivery is proved only by the asker's ack."
    acceptance_criteria:
      - scripts/wait-for-event.sh answer <id> prints ANSWER <id> rev <n> <letter> <channel> within one poll interval of an answer, and WITHDRAWN <id> when the item is withdrawn.
      - With no answer before WAIT_TIMEOUT it prints TIMEOUT and exits 3, in the existing modes' style, with failures on stderr only.
      - "It reads only through arcadia question show --json and writes nothing; a test covers answer, withdraw and timeout with a fixture. Engine-freeze rule: the candidate PR stays open and unmerged until the operator admits it (checkpoint admission with a Phase-cause Issue) and approves at the green light."
    depends_on: [operator-question-record-and-cli]
    decisions: []
    references: []
  - id: operator-question-guidance
    title: "Tell agents how to ask the operator: the tappable chat picker with his verbatim words recorded, no timed defaults, and standing-order items reported rather than asked."
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: "Tell agents how to ask the operator: the tappable chat picker with his verbatim words recorded, no timed defaults, and standing-order items reported rather than asked."
    expected_artifact: Evidence satisfying Agent Ask operator-question-guidance
    clarification: clarified
    confidence: high
    source: Agent Ask plan-decision-desk-operator-questions-20261209
    why: "Step 5 of the design needs no engine change and makes the Desk's rules the habit before the Desk ships."
    acceptance_criteria:
      - "docs/agent-guidance/operator-actions.md gains one paragraph, Asking the operator: use the tappable picker (up to 4 questions, 2 to 4 options each, recommendation first), record each pick with his verbatim words, offer no timed default, and report an item decided by a standing order instead of asking it."
      - The Signal and Rowan skills carry the same paragraph from one portable SKILL.md source, discoverable through both .agents/skills and .claude/skills, with the three-agent skill rule honoured and native checks reported apart from filesystem checks.
      - The instruction-budget caps still pass. Only these paths change; they are authority-boundary paths, so the PR merges only under Decision 0230.
    depends_on: []
    decisions: []
    references: []
  - id: decision-desk-card-source-and-press
    title: Show open operator questions as at most four cards on /todo through a question card source, with a press that records only his selection.
    status: open
    responsibility: agent
    execution: build
    effort: session
    next_action: Show open operator questions as at most four cards on /todo through a question card source, with a press that records only his selection.
    expected_artifact: Evidence satisfying Agent Ask decision-desk-card-source-and-press
    clarification: clarified
    confidence: high
    source: Agent Ask plan-decision-desk-operator-questions-20261209
    why: "The phone-first Desk the operator asked for, built on the existing card strip without changing its contract."
    acceptance_criteria:
      - A question target kind is added to the card sources, Desk display fields (recommended, cost, forecloses, confidence, obvious, asker, blocks, deadline, needs own words) live in a meta map beside the card, and src/decisions/card.ts is unchanged with its existing contract tests passing without edit.
      - "The press route branch for a question requires isOperatorBrowserPress as well as isSameOriginRequest: a request with no Origin header and one from the host's loopback origin are each refused by a test, and a stale revision is refused as stale_state_hash."
      - A press calls question answer --expect-revision and writes no operator_interaction row; the card then reads Answered, waiting for the asker, and Seen by <session> after ack.
      - "/todo shows at most 4 open question cards ordered by what blocks the critical path then soonest deadline, the rest collapsed to one line each, and no default, auto-decide or settle-default exists anywhere in the change. Engine-freeze rule: the candidate PR stays open and unmerged until the operator admits it (checkpoint admission with a Phase-cause Issue) and approves at the green light."
    depends_on: [operator-question-record-and-cli]
    decisions: []
    references: []
questions: []
decisions: []
---

# Decision Desk: a record-only operator question store, return path and Desk card, so everything that needs the operator is one short list with real buttons, built as side work beside the critical path.

Created as an inactive draft from accepted Agent Ask plan-decision-desk-operator-questions-20261209; creation changed no pointer. Current activation is recorded in frontmatter.
