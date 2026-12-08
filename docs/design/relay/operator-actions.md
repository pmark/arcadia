# Relay: the operator's actions, mapped onto Conversation, Card and Thread

Status: analysis, 2026-12-07. Prepared by Rowan (Claude Code, Opus) at the operator's request. It grants no authority,
changes no gate and is not part of the Relay brief's record until the brief takes it in as a source. Its purpose is to say
what the Workspace and Relay UI must be responsible for, using what the operator actually does.

## Method and limits

The list comes from the operator's own typed messages, not from a design. About 2,360 messages were read from 639 Arcadia
coding-agent session transcripts written to in the 21 days before 2026-12-07; some of those sessions began earlier, so
the messages reach back into October 2026 (main-chain user lines only; tool results, subagent lines and harness lines
excluded). Counts are approximate keyword counts: a few agent-written briefs were sent as user lines
and slipped into the sample, and one message can fall into several groups. Quotes are short and verbatim.

## The model used

Taken from the Claude Projects beta as the operator described it:

- **Conversation:** the umbrella the operator talks in.
- **Thread:** a child agent session tied to the Conversation, with its own transcript and state.
- **Card:** a message with interactive options, posted in the Conversation or a Thread.

Marks: **→** how the action maps onto the model. **⚠** a gap: the model, or Arcadia today, cannot do it.

## The actions, grouped

### 1. Continue and direct the work (the most common act)

- **Continue.** `arcadia go` was typed 108 times; also "what's next?", "keep going", "do option 2". → the Card's primary
  button or a Conversation message.
- **Run until a goal.** "keep going until the rehearsal can start"; "Yes, go ahead, but can you stop it after 24 hours?" →
  a Thread with a visible stop condition.
- **Reprioritize or correct scope.** "Finish the editor gate first, then activate". → Conversation message.
- **Defer.** "Leave it for the next arcadia go to surface". → dismiss a Card with a revival trigger.
- **Turn a signal into work.** "Turn #398 into a governed Action"; "File the lost-answer defect now". → a Card choice that
  produces an Agent Ask.

### 2. Make small decisions

- **Pick one option.** "A" (62), "1" (26), "B", "Yes". → Card answer.
- **Answer several at once.** "1A 2A 3A 4A"; "Merge all". → ⚠ a multi-question Card answered in one gesture.
- **Answer with a condition.** "A: yes, when green"; "yes, run G8 when it finishes". → ⚠ an armed answer that fires when
  its condition holds.
- **Answer plus a correction.** "A ⏎ and can you please sound a bit less grumpy?". → Card answer plus free text.
- **Answer only if still valid.** "Does this still apply? If so, then A, send it". → ⚠ the Card rechecks live state at
  the tap.
- **Reject every option.** "Let me put it another way…". → an "Other" choice that rebuilds the Card.
- **Answer a governed Decision.** "I answered Decision 0079 with…". → ⚠ the Card answer must be the governed record, not a
  chat "yes".

### 3. Get advice before deciding (about 80 messages)

- **Ask the current agent.** "what is the shortest path to a safe and reliable solution? Give me your advice"; "which model
  and effort level is best?". → Conversation message.
- **Ask a named advisor.** "Ask Claudia Atlas (Opus) if this friction is a bug"; "Ask Mira for a second opinion". → a
  Consult option on the Card that starts an advisor Thread and folds its verdict back into the Card.
- **Ask for a Gauntlet.** "ask an agent for an adversarial review using heavy reasoning". → ⚠ several reviewer Threads in
  rounds until they converge: a Thread group, not one Thread.
- **Probe risk and confidence.** "What are the risky consequences of this new direction?"; "Are you certain…?". → the Card
  already shows risk, recommendation and confidence.

### 4. Approve and press (acts that carry authority)

- **Press a START or grant card.** "Pressed" and variants (about 35). → press in place.
- **Merge.** "Merged"; "Merge when green"; "Yes, merge it"; "Signal merges 2568". → press, often with a condition.
- **One-time approval.** "I approve probe P1, once." → a scoped, single-use grant.
- **Accept or undo.** "I did accept ellis-batch-1"; "yes, reverse it"; "deactivate the v3 grant". → Card actions.
- **Standing permission.** "I'm giving you a blanket 'yes' for future permission requests"; "I don't know why I have to
  approve every day the exact same thing". → ⚠ a standing grant shown as its own renewable Card.
- Many presses happen on GitHub or `/actions`, and the operator then reports them back ("Pressed", "Merged", "I merged
  2089"). → ⚠ the system observes the press itself and closes the Card.

### 5. Manage sessions (about 150 messages)

- **Launch a named agent.** "Launch a new Iris with the Roadmap design"; "Signal starts Signal 10". → create a Thread.
- **Hand off or resume.** "write a prompt…" (73 messages); "Resume as Rowan from <path>". → ⚠ the umbrella Conversation
  itself runs out of context and must hand off.
- **Find a lost session.** "now I can't find that session!"; "Signal 4 does not appear in my list of chats". → ⚠ search
  across Threads, including ones started by Codex, OpenCode or tmux.
- **Rename, end, archive, recover.** "Make sure that the session is renamed…"; "The app was quit while you were
  working…". → Thread lifecycle.
- **Pick model, effort and identity.** → Thread settings at launch.
- **Message another session.** "Can you ask it to try to launch a session…". → message a Thread.

### 6. Check in on status

- **Ask about state.** "How's it going?"; "Please confirm that work is queued for the next 24 hours."; "Is 2120 a good
  stopping point for a while?". → ⚠ these should be ambient, not asked.
- **Find where to look.** "How do I see its status, what is being worked on currently, and where are the logs…?". → ⚠
  production runs, CI and PRs are not Threads, so the model has nowhere to show them.

### 7. Set availability and notifications

- **Say where you are.** "I'm going to bed."; "I'm on my phone and can't do that now"; "I need to be AFK for several
  hours". → ⚠ presence as a real state that changes what Cards may ask.
- **Ask for a ping.** "ping me when the card is ready". → Thread notification policy.
- **Report a missed ping or a dead link.** "I don't see a ping in Discord, and I'm stuck"; "the /todo link is not
  actionable". → ⚠ confirmed delivery and deep links that land on an actionable Card.

### 8. Set direction and capture lessons

- **Standing orders.** "Here's what I always want you to do… part of the Arcadia Way". → ⚠ a capture Card that classifies
  it: this once, lesson, Issue, or standing order (which needs a Decision).
- **Lessons.** "Capture a key learning please here and now". → `arcadia learn`.
- **Strategy.** "the Arcadia Field Notes blog … should be a no-nonsense project update feed". → proposal.
- **Frustration.** "I'm losing my patience…"; "way too much work spent on managing work". → ⚠ gap signals for the Relay
  loop ([relay-driven-operations.md](../../relay-driven-operations.md)); nothing classifies them yet.

### 9. Review artifacts

- **Review a PR.** "review this PR <url>"; "give a quick code review". → a review Thread whose result is an artifact on a
  Card.
- **Approve a revision.** "Revision 7 looks right; submit it". → ⚠ a Card pins the exact revision or PR head.
- **Iterate on a design.** "I love it! It just needs a few tweaks: …". → artifact pane plus revision loop.

### 10. Brainstorm and design

- **Explore.** "how can Arcadia help me in the brainstorming and planning process for a game idea"; "Launch a new Iris …
  so that she and I can discuss further". → ⚠ a Thread the operator talks to directly. That conflicts with "helpers never
  message the operator", so the rule needs an exception for Threads the operator opens.

### 11. Host and out-of-band steps

- "I made the config change"; "I ran `arcadia-go-broker-opencode` in …"; "Done, ended it". → ⚠ an operator-step Card
  (a validated `/runs` script) that checks its own result, or a recorded gap, because the host is offsite.

### 12. Recover from failure

- "Try again" (11); a pasted "REFUSED: go-broker status is not ready ⏎ Failure handoff: <path>"; "launch an agent in hacker
  mode". → ⚠ a failure Card offering Retry, Hacker, Mira or File Issue, never a file path.

## Gaps the model exposes

1. **Whose tap was it?** A Card answer in the umbrella must count as the operator's own approval for every Thread. Today an
   approval never crosses sessions; the proposed rule ([transcript-verified-operator-approvals.md](../transcript-verified-operator-approvals.md),
   Decision 0229) is not in force.
2. **The umbrella is mortal.** The model assumes the Conversation lives forever. Rowan and Signal hand off constantly, so
   the Conversation needs successor custody built in.
3. **Not everything is an agent.** Production runs, CI, PR heads, grants and the worker need first-class Run and External
   event objects beside Threads.
4. **More than one level.** Signal supervises Rowan, and Rowan starts helpers: nested Threads, or flat Threads with
   "supervised by" links.
5. **Threads from other runtimes.** Codex, OpenCode and tmux sessions must appear and be searchable.
6. **Conditional and batch answers.** "when green", "after 24 hours", "1A 2A 3A".
7. **Stale Cards.** A Card rechecks live state at the tap, and expires or is superseded when that state changes.
8. **Presses made elsewhere.** A Card closes itself when it observes the merge or press on GitHub or `/actions`.
9. **Presence and device.** A Card never offers a host step while the operator is on the phone.
10. **Operator-steered Threads.** The operator can open a Thread and talk to it without going through the umbrella.
11. **Cost before consulting.** Consult and Gauntlet options show tier, seat count and token cost first.

## What Workspace and Relay must own

- One **Continue** control.
- **Cards** carrying each option's consequence, a recommendation with confidence, **Consult** and **Gauntlet**, "Other",
  batch answers and conditional answers.
- **Press in place**, recorded as a governed answer.
- A **Thread list** with role, model, custody and state; launch, search, rename and archive.
- **Run and PR objects** inside the Conversation.
- **Waiting on you**, collecting Cards from every Thread
  ([operator-command-center.md](../operator-command-center.md) section 4 already defines what qualifies).
- **Presence**, and confirmed notification delivery.
- A **capture classifier** for standing orders, lessons and frustration.
- An **artifact pane** that pins exact revisions.
- **Failure Cards** with recovery routes.
