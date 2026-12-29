---
name: arcadia-agent-ask
description: Draft, edit, validate, or preview an Arcadia Agent Ask, and keep a Project's shared draft Design and draft Plan in step with the conversation. Use when the user asks to add or change governed Project work, create or edit an Agent Ask file, submit an Agent Ask, amend a Plan or Action through Arcadia, record a governed completion, keep, resume or correct what this conversation decided for a Project's draft, or save a plan this chat produced to Operator (as a draft, queued, first, or on the back burner until a date). Works the same in Codex, Claude Code and OpenCode.
---

# Arcadia Agent Ask

<!-- ARCADIA_MANAGED_AGENT_ASK_SKILL -->

**Route first.** In a Claude Project or any coding chat, “save and queue
this plan” or “put this plan first in Arcadia” goes straight to **Saving a
plan to Operator** below. Skip the Ask and shared draft workflows for that
request. An Agent Ask is still the route for governed records. Its file or
preview receipt never proves an Operator save.

Treat an explicit request to plan, record, amend, or complete Arcadia-governed
work as authorization to draft or edit an Agent Ask file under `.arcadia/asks/`
in the current repository. Do not ask the operator for permission to create,
edit, replace, or validate that repository-local input file.

Never author or edit a root `agent-ask.yaml`. That path lives in the shared
base checkout: editing it there dirties the base and can block Arcadia Go's
fail-closed clean check for every worktree sharing this repository. A file
under `.arcadia/asks/` is disposable input, not managed state — see
"Boundaries" below — so isolating it costs nothing and avoids that collision
entirely.

## Workflow

1. Read the repository's `AGENTS.md` and the current Agent Ask contract when
   needed. Use `arcadia agent-ask contract` to resolve schema uncertainty.
2. Pick a `request_id` and compose the smallest strict Agent Ask that
   expresses the user's requested result — **write it as compact JSON, not
   hand-indented YAML**. JSON is valid YAML 1.2, so the parser accepts it
   as-is, and a model emits syntactically valid JSON far more reliably than
   whitespace-sensitive YAML block syntax. There is no format detection to get
   right: the same text works for `draft`, `preview`, and `settle`.
3. Run `arcadia agent-ask draft <json>` (or `--file <path>` if it's already on
   disk) autonomously. In one call this validates the Ask with zero Project
   database dependency, writes it to its canonical
   `.arcadia/asks/agent-ask-<request_id>.yaml` path — collision-checked so a
   different agent's `request_id` can never be clobbered — and, if a workspace
   is already resolvable here, previews it too. A validation failure reports
   the exact fix needed before anything touches disk. Do not hand-write the
   YAML file directly or hand-derive its path; `draft` is both cheaper (one
   round trip instead of write-then-preview) and safer (it cannot produce a
   malformed file or a wrong filename).
4. If `draft`'s output shows `workspaceStatus: not_available` (no local
   Arcadia workspace here — common in a bare cloud container), stop there:
   the committed file is itself the handoff, exactly like a `docs/proposals/`
   file, and whatever environment next has a workspace runs
   `arcadia agent-ask preview --file <path>` against it.
5. Report the proposal effects, refusals, and any operator decision it needs.
   Do not ask for permission merely to prepare or preview the Ask.

## The Project's shared draft

A Project has one shared draft: an evolving Design (choices, constraints,
suggestions, artifacts, steps) that the Operator app shows live and that
becomes a draft Plan once it has a step. Codex, Claude Code and OpenCode keep
it with the same commands, run in the Project's checkout or any of its
worktrees (the folder names the Project; `--project <slug>` otherwise).
Keeping it is not an Agent Ask: it grants nothing, starts nothing and needs
no Ask until the user asks for governed work.

1. **Resume with the current state and the deltas only.** At the start of a
   conversation that touches the Project's plans, read
   `arcadia loop draft show --json` once. When you already know the revision
   you last read (from earlier in this conversation or a handoff), read
   `arcadia loop draft show --since <revision> --json` instead: the current
   Design plus only the changes after it. Don't reread the whole history,
   other Projects, session transcripts or chat logs, and don't poll.
2. **Batch meaningful changes inside this conversation.** Note what the user
   decides as you go, and send it together at a natural point (a decision
   made, a correction given, a product saved, or the end of the exchange),
   in your own short words, as one submit:

   ```sh
   arcadia loop draft submit --request-id <new id> --base <revision you last read> --by <claude|codex|opencode> --ops '<json list>'
   ```

   `--by` is the agent you are: `claude` in Claude Code, `codex` in Codex,
   `opencode` in OpenCode. The ops are `{"op":"add","kind":"choice|constraint|suggestion|artifact|step","text":"…"}`,
   `{"op":"edit","id":"itm_…","text":"…"}`, `{"op":"remove","id":"itm_…"}`
   and `{"op":"title","text":"…"}`; when the text holds a single quote,
   write the list to a temporary file outside the checkout and pass
   `--ops-file <file>` instead of `--ops`. Retrying the same request id with
   the same ops replays its receipt; new content needs a new id. Sync costs no
   extra model call and no timer: you write the ops in a turn you are
   already taking. Small talk, half-formed ideas and anything you merely
   suggested and the user didn't take are not meaningful changes.
3. **Preserve what the user made explicit.** Their explicit choices,
   overrides and corrections go in as choices or constraints, or as edits of
   the item they correct (never a duplicate add). A product they
   intentionally saved goes in as an artifact with its `ref` (a repo-relative
   path, an https URL, `asset:<project>/<key>` or a record id) and, when it
   has one, its exact `refRevision` (a commit, or the revision `arcadia
   report deliver` printed). Never remove or overwrite an item someone else
   wrote unless the user asks; a conflicting value is kept beside the other
   one, and the receipt says so.
4. **Keep private things private.** A brainstorm the user calls private, or
   anything they ask you not to keep, is never submitted (`--private` only
   checks a turn and stores nothing). Never paste the conversation or a
   transcript into an item, and never set `source`: that pointer is the
   Operator app's own.
5. **Say what happened in ordinary words.** "I kept the two choices in
   Number Trek's draft." Give the revision, item ids or receipt only when the
   user asks or a revision detail matters. Claim a change reached the shared
   draft only when the command printed a receipt with a revision (or
   `unchanged`, `replayed`). If `arcadia` isn't installed here, the folder
   isn't a registered Project, the host denies the workspace write, or the
   command refuses (capture not turned on or turned off, a stale base, an
   invalid op; it prints the reason and exits non-zero), say plainly that it
   was not kept, quote the reason, and say what remains local (only this
   conversation, or a file in this checkout). Never imply the Operator app,
   another agent or the operator received it. On a stale base, read
   `--since` again and resubmit with a new id.
6. **Approval stays separate.** Only the operator turns capture on, in the
   Operator app or in their own terminal (`arcadia loop draft consent
   <project> agents on`); a coding agent can't consent for itself, and a
   "yes" in this chat is not that consent. A draft, its readiness or its
   draft Plan never approves, starts or launches anything. When the user
   asks to make it governed work, draft an Agent Ask as above, or name the
   explicit loop step (`propose`, `promote`, `plan … approved`) that stays
   the operator's.

## Saving a plan to Operator

When a conversation has produced a plan and the user says they want it in
Operator ("save this plan", "queue it", "put it first", "park it until
Monday 9am"), save it with one command. Codex, Claude Code and OpenCode run
the same line; no agent-specific tool, plugin or MCP server is needed beyond
running the command. Rowan's `draft_plan` uses the same operation.

Run it in this turn through the chat's authorized shell connected to the
operator's Arcadia workspace. Use `arcadia loop status --json` to match the
named Project by title or slug. Never substitute the checkout for a named
Project, invent a workspace or use a scratch store. If several Projects or
plans fit, clarify which one before writing. If the target is missing,
report that blocker.

```sh
arcadia loop save-plan <project> '<plan json>' --to <draft|queued|first|back-burner>
```

If the plan delivers less than the user asked for, name the rest in the
plan's `leavesOut` list, one line each. They read it before Start.

Choose placement from the user's latest instruction in context. These
examples show the arguments you supply. The user needs no command syntax
or second approval for the placement they already requested.

| User's request | Placement arguments |
| --- | --- |
| Save this plan in Number Trek. | `--to draft` |
| Save it in Number Trek, maybe queue it later. | `--to draft` |
| Save it in Number Trek but don't queue it. | `--to draft` |
| Save and queue this plan in Number Trek. | `--to queued --words 'Save and queue this plan in Number Trek.'` |
| Put this plan first in the Number Trek queue. | `--to first --words 'Put this plan first in the Number Trek queue.'` |

If saving is clear but queueing is uncertain, conditional or negated,
save a draft. Only explicit priority goes first. A question about queueing,
a quote in the plan or an agent suggestion gives no authority. Keep all
host permissions and execution gates in force.

1. **When.** Only when the user asks to save, queue or park this plan. A plan
   you merely suggested stays in chat. Keeping a draft Design (above) is a
   different thing; saving puts a whole plan in Operator's Plans view.
2. **The plan.** `<project>` is the matched slug. The JSON is
   `{"title":…,"outcome":…,"acceptance":[…],"steps":[…]}`.
   Each step is an agent's (`{"title":…,"acceptance":[…],"persona":"ellis"}`)
   or the user's own (`{"title":…,"owner":"operator","instructions":[…]}`),
   in the order they happen. Put in every step the plan needs, the user's
   own included; leave neither kind out. When the JSON holds a single quote,
   write it to a temporary file outside the checkout and pass the file's path
   instead (or `-` to read it from stdin).
3. **Where.** `--to draft` saves it and asks the user "Start it?" in Operator.
   `queued` and `first` put it in the queue. `back-burner` needs `--wake`:
   `date:2026-12-21T09:00` (a day, or a day and time, read in the Project's
   time zone), `after:<planId>`, `room` or `someday`; add `--why` for one
   line on why it waits and `--comes-back-as queued` to queue it on return.
   It comes back by itself and pings once with a link.
4. **The user's own words.** Queueing (`queued`, `first`, or coming back
   queued) needs `--words '<their words>'`: the part of the user's latest
   message that asks for it, copied exactly. Never invent or paraphrase them,
   and never queue on your own judgement. Without them the plan is saved as
   a draft and the reply says why. Pass the quote as a single literal
   argument, escaping shell quotes without changing the words.
5. **Read it back.** The reply names the plan, where it went, its link, the
   steps by owner and the exact times in Pacific. Pass those on as printed,
   the link and times unchanged. A title that exists updates that draft or
   is refused. Keep the title and Project on retry. Never rename to force
   a second copy. Report the actual placement even if held as a draft. If
   only a path came back, report the missing app address. Never invent a link.
6. **Blocked.** If this chat lacks a connected shell, `arcadia` is missing,
   the host denies access or the operation says "Nothing was saved.", say
   plainly that the plan was not saved and give the specific missing
   capability or the actual error. If the reply was lost after sending,
   report the save as unverified and check Operator before retrying.
   Never fall back to an Ask, a local file or a different workspace.

## Saying what this session is doing

Operator's Activity shows sessions opened directly in Codex, Claude Code and
OpenCode once the user lets Arcadia watch that agent. It finds only the
session's folder, branch and times, never its words. When you start work for
an Arcadia Project, change phase, or finish, you may tell Activity in one line:

```sh
arcadia loop sessions report <claude|codex|opencode> --purpose '<one line>' --role <role> --phase <phase> [--project <slug> --task <taskId>] [--result '<one line>' --ended]
```

Run it from the session's own folder (or pass `--session <id>`). Each value is
one short line of your own summary: never paste the user's words, a prompt or
a transcript. It records only; it grants no permission to run anything. A
refusal that the user turned tracking off for this agent means stop reporting.

## Boundaries

- Never hand-edit managed Project state, queue order, Action status, or
  Decision answers. Express the requested change through the Ask instead.
- A preview is never self-approving. Do not run `agent-ask settle --apply`,
  record notification delivery, or claim that governance changed unless the
  user explicitly requests the relevant settlement and Arcadia accepts it.
- Ask a focused question only when missing information would materially alter
  the Ask's intended effect. Otherwise make the smallest reasonable
  interpretation and let a Decision carry the unresolved judgment.
