---
arcadia: v1
type: proposal
project: arcadia
question: Should Arcadia get a small plugin system, where a host adds commands, skills and Project kinds without changing core, built only when the first real plugin needs it?
---

# Arcadia plugins

> **Built in part, 2026-12-30**, at the operator's request: see [plugins.md](../plugins.md) for what exists.
> It keeps this proposal's rules (copied to the host, off until the operator turns it on, a fingerprint, no
> authority, honest about not being a security wall). It differs in shape: the folder follows the open Agent
> Plugins 1.0 layout, and a plugin adds rules, skills, one-press starts and MCP connections instead of a
> `bin/` program. Project kinds, swappable crews and moving the Lab out are not built.

Status: proposal, 2026-12-24, tracked in #3814. It authorizes nothing and changes no code. It would extend
[the module integration contract](module-integration-contract.md) (Decision 0074), which today says "no new
plugin mechanism".

## The need

The operator wants coding agents to be able to customize one host's Arcadia without changing how Arcadia
behaves for everyone. Two uses came up on the same day:

1. **A feature** some Projects want, such as backups to a particular service.
2. **A Project kind**: Arcadia acting like an app for one subject, with its own questions, rules and
   screens, as it already does for Rebuster. One such Project may hold very private records.

## What exists today

- **Skills** in a Project's `.agents/skills` already change how agents work there, with no core change. Many
  "plugins" are only this, and should stay this.
- **Capability modules** (`src/capabilities`) are the closest thing to plugins, but the list is fixed in code:
  Blogging and Rebuster. Adding one means editing core in more places than that list. Rebuster also appears
  in `src/cli.ts`, `src/utils/id.ts`, `src/db/repositories.ts`, `src/dashboard/snapshot.ts` and the
  dashboard's own screens, among others.
- **The four-layer contract** already says how a module should be shaped: a library, a command that prints
  versioned JSON, an Arcadia layer holding all authority, and an optional MCP layer.

What is missing is only a way to add a module to one host from outside the checkout.

## The smallest version

A plugin is a folder in the host's private workspace, never in the Arcadia checkout, so an update can't
overwrite it and nothing private lands in the public repository.

```text
<workspace>/plugins/<id>/
  plugin.json     what it is, what it adds, what it asks to touch
  bin/<command>   a program that prints versioned JSON
  skills/         optional
  rules/          optional: checked facts and rules, as data
```

It can add three things:

- **Commands**, run as `arcadia x <id> <command>`, so a plugin can never replace a core command.
- **Skills**, offered only in Projects that use the plugin.
- **A Project kind**: the starting questions, the rules file and the skill a new Project of that kind gets.

Screens are not included. A plugin's results appear in the cards, plans and artifacts Arcadia already has.

## The rules it holds to

- **Core never loads plugin code into itself.** It runs the program and checks the JSON against one general
  format kept in Arcadia, the same for every plugin. A plugin's own details travel inside it and are
  described in the plugin's folder, so a new plugin changes nothing in core. A broken or missing plugin shows as unavailable, and Arcadia runs without it.
- **A plugin returns findings and drafts. It holds no authority.** It can't approve, merge, publish, spend,
  message, answer a Decision, or loosen a gate or guard. Work it suggests goes through the usual Ask.
- **An agent may write a plugin. Only the operator turns it on.** Turning it on records a fingerprint of its
  files. If they change, it goes off until the operator turns it on again.
- **Off is one step** and leaves the plugin's data in place.
- **Say what this doesn't protect against.** A plugin program runs as the operator, with the operator's
  access to the Mac. The separate process keeps Arcadia stable; it is not a security wall. So
  `plugin.json` states what it touches for the operator to read, and Arcadia doesn't claim to enforce it.
  There is no plugin store, and no installing from a web address.

## Private Projects belong in core

A Project that must stay on one machine needs a promise that covers every route: no remote repository, local
models only, no backup or sharing to a cloud drive, no notification text, and no copy on a server if
Arcadia later spans one. A plugin can't make that promise, because it doesn't control those routes. It needs a
`private` mark on the Project that core checks wherever work or data leaves the machine, and refuses by
default when unsure.

A plugin's Project kind can require the mark. It can never remove it. Encrypting the folder and choosing a local
model good enough for the subject are separate questions this proposal leaves open.

## Should backups be a plugin?

**Recommended: no, keep `arcadia backup` in core.** #3812 already builds it there, small and without a credential.
Most Projects need it, and it protects data, so it shouldn't be something a host can lack or an agent can swap.
Moving it now would delay the first backup and prove nothing.

It is still the best test on paper. If a second destination, such as another cloud drive, can't be described
with the folder above, the design is wrong. A second destination would be a fair plugin.

## When to build it

Arcadia's [own rule](../agent-guidance/principles.md) is that a plugin point waits for a second real caller.

1. **Now, on paper:** describe three cases in the format (a second backup destination, Rebuster, and a
   private Project kind) and fix whatever doesn't fit. No code.
2. **On the trigger, in code:** the operator chooses to build one plugin that should not live in the public
   repository. Build only the parts it uses.
3. **After it works:** consider moving Rebuster out of core. That is a harder test: it has its own dashboard
   panel, which this version of the format can't provide.

## Question for the operator

**Recommended: agree the shape now and build it with the first real plugin.** The alternatives are to build
the framework first, which risks designing for guesses, or to keep adding modules to core, which puts
private subjects in a public repository.
