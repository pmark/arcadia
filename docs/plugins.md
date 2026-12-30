# Plugins

A plugin holds what one operator's Arcadia does differently: their rules, their
skills, work they start with one press, and the services their agents can reach.
It lives in a folder of its own, so Arcadia stays the same for everyone and an
update never overwrites it. Setting up Arcadia for someone else is Arcadia plus
the plugins they need.

Turn plugins on and off on the Operator app's **Plugins** page (More menu), or
with `arcadia loop plugin`. Everything starts off.

## What a plugin can add

| Part | What it does | Where it is written |
| --- | --- | --- |
| Rules | Standing instructions every worker and the coordinator get, in the Projects it is on for | a Markdown file, up to 4,000 characters |
| Skills | How to do one kind of work; a worker reads the one that fits its task | `skills/<name>/SKILL.md` |
| Starts | One-press work: the operator types a few words and picks a Project | `starts` in `plugin.json` |
| Connections | A service or program workers can use (an MCP server) | `mcp.json` |

It can't add screens, crew members or commands to Arcadia, and Arcadia never
loads its code into itself. The Lab, Rebuster and Blogging are still part of
Arcadia, not plugins.

## Write one

The folder follows the open [Agent Plugins 1.0](https://code.visualstudio.com/docs/agents/reference/agent-plugin-reference)
layout. Arcadia's own parts sit under `extensions`, which other tools ignore, so
the skills and connections can work elsewhere too.

```text
bakery-client/
  plugin.json
  rules.md
  skills/weekly-note/SKILL.md
  mcp.json
```

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "bakery-client",
  "version": "0.1.0",
  "description": "How the bakery likes its reports, and a look at its task board.",
  "extensions": {
    "com.martianrover.arcadia": {
      "title": "Bakery client",
      "rules": "rules.md",
      "allow": { "task-board": ["list_tasks"] },
      "starts": [
        {
          "id": "weekly-note",
          "label": "Write the weekly note",
          "prompt": "What happened this week?",
          "title": "Weekly note: {input}",
          "persona": "mira",
          "skill": "weekly-note",
          "acceptance": ["The note fits on one page", "Nothing was sent"]
        }
      ]
    }
  }
}
```

- `name`: lowercase letters, numbers and single hyphens. Keep it and each
  connection's name under 30 characters together, so agents can call its tools: a
  tool's own name then has at least 17. `description` and
  `name` are required; the rest is optional.
- `persona`: a crew id from `src/loop/types.ts`. Only personas that build may
  change files; the others report in words.
- `{input}` in a title is the first line of what the operator typed.
- `allowTools` on a start can name `WebSearch` and `WebFetch`. Commands stay with
  the worker's own rules and cards.

`mcp.json` holds each connection:

```json
{
  "mcpServers": {
    "task-board": {
      "command": "node",
      "args": ["${PLUGIN_ROOT}/server.mjs"],
      "env": { "BOARD_TOKEN": "${BOARD_TOKEN}" }
    }
  }
}
```

- An address uses `"type": "http"`, `"url"` and `"headers"` instead. It must be
  `https`, except on this computer.
- `${PLUGIN_ROOT}` is the plugin's folder and `${PLUGIN_DATA}` a folder it may
  write in, which outlives updates. A program must not write in its own folder:
  that changes the plugin, and Arcadia stops using it.
- **Never write a secret in a plugin.** Arcadia refuses the obvious ones. Name an environment variable, as
  `BOARD_TOKEN` above, and set it where Arcadia runs. The Plugins page says when
  one isn't set, and agents work without that connection until it is. In `env` both sides must have the same name; in headers use
  `"Bearer ${NAME}"` or `"${NAME}"`.
- A worker asks on a card before it uses a connection's tool, unless `allow`
  names that tool. The page shows that list before the plugin is turned on.
- While a connection is on for a Project, Claude Code workers there run without
  Claude Code's own auto approval, because it would approve the connection's
  tools unasked. Arcadia's auto mode still answers routine requests.
- Scheduled work follows a plugin's rules and skills but gets none of its
  connections: it only reads, and nobody is watching it.

Hidden characters in its rules, skills and settings are refused, so what you read
is all there is. Its other files are listed by name and not checked. A folder may
hold no links, at most 500 files and 10 MB, and no skill over 50,000 characters.
A connection also describes its own tools to agents once it runs; Arcadia can't
show you that beforehand.

## Turn one on

1. On the Plugins page open **Add a plugin**, give the folder and press **Add
   plugin**. Arcadia checks it and keeps its own copy, off. In a terminal:
   `arcadia loop plugin add ~/plugins/bakery-client`.
2. Open its row, read what it adds, pick every Project or only some, and press
   **Turn on** (at the app's Tailscale address). In a terminal: `arcadia loop plugin on bakery-client --project bakery`
   shows what it adds and gives the command, with a code, that turns it on.
3. To update it, add the folder again. The new copy starts off, and the old one
   is kept in `<loop state>/plugins/.removed/`.

It applies to work that starts afterwards. Work already running keeps the brief
it began with.

`arcadia loop plugin list`, `off <id>` and `remove <id>` do what they say.
Removing keeps the folder in `.removed`.

## What keeps it safe, and what doesn't

- Only the operator changes plugins. The page takes a change only from the verified
  operator, as [Plan approvals](operator-app-governed-activation.md) do: the app
  opened at its Tailscale address, with `ARCADIA_OPERATOR_LOGIN` set. Opened
  another way, it says to use the terminal.
- No coordinator verb changes one, and the command refuses inside a worker. A
  worker's file tools are refused the record of which are on (`plugins-on.json`),
  and a command naming that file or the app's plugins address asks first. Pressing
  a plugin's start needs no such check: it starts work like any other press. This
  stops a worker's mistake, not a program written to get round it: Arcadia trusts
  what runs on its own computer as the operator, here as with every other record
  it keeps.
- Turning on records a fingerprint of every file. If a file changes later,
  Arcadia stops using the plugin and says so until the operator turns it on again.
  Plugins that come with Arcadia are the exception: they have no such check, so
  what is in the checkout Arcadia runs from is what is used.
- A plugin holds no authority. Arcadia's own rules win over anything it says, and
  merges, deploys and publishing ask as they always do.
- A plugin that can't be read is listed with the reason and left out. It never
  stops work.
- **It is not a security wall.** A connection's program runs as the operator, with
  the operator's access. Turn on only what you would run yourself.

## Plugins that come with Arcadia

They live in this repository's `plugins/<id>/` and change only by reviewed pull
request, so an update keeps them on. Their skills are also linked from
`.agents/skills`, so coding agents opened in this repository find them.

- **New product** (`plugins/new-product/`): checks an idea against a bar set
  before the research, plans a cheap test with real people, and finds a name once
  the idea holds up. Each check ends in one page that says go, change or drop.

## For a client's Arcadia

Keep each client's plugin in a private repository or folder, never in this public
one. Install Arcadia on their computer, add their plugin, set the environment
variables it names, and turn it on. Theirs and Arcadia's then update separately.

The code is `src/loop/plugins.ts` (reading, checking, turning on),
`src/loop/pluginShape.ts` (what the page and host share) and
`apps/web/src/views/Plugins.tsx`.
