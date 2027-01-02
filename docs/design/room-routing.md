# Room routing replay

## Host result · 2027-01-01

Plain reading ran against 62 eligible operator messages. Two had a manual
thread correction. The other thread labels came from their recorded placement.

| Scope | Scored | Right | Wrong but sure | Asked | SDK cost per message |
| --- | ---: | ---: | ---: | ---: | ---: |
| Projects | 62 | 17 (27.4%) | 4 (6.5%) | 41 (66.1%) | $0 |
| Threads | 62 | 10 (16.1%) | 3 (4.8%) | 49 (79.0%) | $0 |

**Keep asking.** Neither scope met the bar. The four sure Project misses
came from plain reading. The smallest change was to ask when a Project name
matches, as well as when the classifier guesses. An explicit Focus Board
step code can still resolve the Project. The replay tried that change once
on the same messages. Project routing filed 2 of 62 right (3.2%), marked zero
wrong routes sure and asked on 60 (96.8%). The thread totals stayed the same.
The router now works that way. A Project's name alone never decides: the model does, and
without one the operator is asked. Before this change the four sure misses were 6.5% by themselves, over the 5%
bar, so no model-backed replay could have passed.
The model-backed result and cost are pending a host replay with a cleared
spend check. A larger sample of operator-confirmed placements is needed to
judge thread accuracy.

The earlier 2026-12-13 replay counted tentative General placements as right.
It reported 15 of 15 right without a model, including 14 placements that asked.
That denominator and definition differ from this replay.

## Run on the host

From the repository root, confirm the existing Claude route with
`arcadia spend check --provider claude`. Use the live Loop directory and the
installed app's `ARCADIA_ROUTE_MODEL` value (default `haiku`).

```sh
node --import tsx apps/web/server/routeReplay.ts <loop-state-dir> --model haiku
```

The operator can run the same replay from the app: Settings › Message filing
(`#/settings/filing`, `apps/web/server/filingTest.ts`). It says what it sends,
runs on the press for the last 100 eligible messages, and keeps only totals in
`<loop-state-dir>/web/filing-test.json`. With `--model`, both routes check for
extra cost first and send nothing if it isn't a go. No score turns automatic
filing on.

Omit `--model` to check plain reading. `--last` accepts 1–300 eligible
messages. `--json <new-file>` writes the same aggregate JSON as stdout to a
new file outside the Loop state directory.
Publish only the aggregate report and invented examples. The script keeps
the source records unchanged, removes its temporary snapshot on exit, and
uses no-tools model turns with session persistence disabled.

## How the numbers are scored

- Projects are scored against the Project the operator's message lives in.
  Threads are scored within that Project against their recorded thread,
  including the operator's final Move where present. Both placements are
  proxies for intent. `manuallyMoved` shows how many thread labels reflect
  a manual correction. Every eligible message contributes to both scores.
- The sample uses text from the last 300 eligible operator messages by
  default. Messages addressed to a specific item and picture-only messages
  are excluded. Earlier conversation turns and thread marks are cut off at
  each message time. The current portfolio and Focus Board, and surviving
  task and card records, cannot reconstruct every historical host state.
- Each measured route is right, wrong but sure, or asked. For example, if a
  message belongs in Orchard and the router asks whether it belongs in
  Orchard or Meadow, it counts as asked. A sure choice of Meadow counts as
  wrong but sure. Costs sum the SDK's reported USD per axis and divide by
  that axis's scored messages, including those resolved without a model call.
  A missing cost report yields `null` for the average. The report still
  includes the known subtotal and the number of calls that reported it.
- Both scopes must reach **at least 85% right and under 5% wrong but sure**
  with successful model coverage. Until a passing real replay is recorded,
  the host default is `ask` for both routers. `ARCADIA_ROUTE_MODE=ask` can
  force ask mode after promotion. `ARCADIA_ROUTE_MODE=auto` does not override
  the recorded default.
