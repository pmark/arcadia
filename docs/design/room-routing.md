# Room routing: the replay score

Every message sent from the room without naming a thread is filed by
`apps/web/server/threadRoute.ts`: an explicit about first, then plain reading
(no model), then a classifier on `ARCADIA_ROUTE_MODEL` (default haiku). The
classifier may file on its own word only once a replay of the room's last
300 messages scores **at least 85% right and under 5% wrong-but-sure**. Until
then the room ships **ask mode** (`DEFAULT_ROUTE_MODE = "ask"`): a classifier
guess is filed with one question under it, and plain reading still files on
its own. `ARCADIA_ROUTE_MODE=auto` turns the classifier's word on.

## How to replay

```sh
cd apps/web
node --import tsx server/routeReplay.ts <loop state dir> --model haiku --json replay.json
```

The script copies the loop's records to a temporary folder and never touches
the live files. It routes each operator message as it would have been routed
when it was sent, using only the messages, thread marks and moves from before
it, through the router itself. It scores each one against the thread the
message lives in now. "Right" means it was filed there, or in a new topic when
it lives in a topic of its own. "Wrong-but-sure" means it was filed sure
somewhere else. Classifier calls that came back empty are counted as
`modelFailures` and are not scored as guesses.

## Recorded score (2026-12-13)

Loop: the `martianrover` workspace's loop, all five Projects.

| Run | Window | Scored | Right | Wrong-but-sure | Bar met |
|---|---|---|---|---|---|
| Plain reading only (the echo host) | last 300 messages | 15 | 15 (100%) | 0 (0%) | yes, but see below |
| With the haiku classifier | last 300 messages | not run | | | no |

What this score means:

- Only 15 of the last 300 room messages were sent by the operator with no
  thread named. The rest are Rowan's replies, notes and reports, or messages
  asked about an item.
- Before this change, nothing filed those 15 messages, so 14 of them still
  live in General. Plain reading left those 14 in General with a question
  (`by: none`). It filed the other one, an answer to Rowan's question, in that
  question's thread (`by: reply`). The 100% shows that plain reading is never
  wrong-but-sure on this history. It does not show that the classifier is
  right, because the history's answer key is mostly "General".
- The classifier replay could not run where this change was built: the
  worker's sandbox refused network access to api.anthropic.com.

**So the room ships ask mode.** Revival trigger: run the replay with
`--model haiku` on the host, once the room has filed enough messages by hand
to make a real answer key (a few dozen moves into threads other than General).
If the replay meets the bar, set `ARCADIA_ROUTE_MODE=auto` and record the new
score here.
