---
arcadia: v1
type: proposal
project: arcadia
question: Should the worker poll move off the Operator app's main thread, so it can't freeze the app?
---

# What still freezes the Operator app, and the plan for it

Status: kept for later, 2026-12-30. Not built or queued. The operator was offered step 3 below that evening and answered: "Not yet. Let me see how it feels. And maybe you can somehow stash that plan somewhere so that when we come back and want to do performance improvements, that's an issue that we understand." Start here when performance comes up again.

## The problem in one paragraph

The app answers every page, press and poll on one Node thread. Anything that keeps that thread busy for a second stops the whole app for a second. A busy Mac makes it worse: a read that takes 50 ms at rest can take many seconds when builds and tests hold the CPUs.

## What was fixed

Issue #3962, all merged 2026-12-29 and 30.

| PR | What left the main thread |
| --- | --- |
| #3963 | The home screen's order (`/work-priority`), the stall the operator reported |
| #3966 | The Focus Board, the cards, triage and the 30-second wait check |
| #3973 | The portfolio and its weather. It also added the freeze log (below) |
| #3981 | The pending Agent Asks and the Arcadia Way report, on a second thread |
| #4001 | The brief's order. The worker poll also pauses between its checks |

`apps/web/server/readThread.ts` holds the pages' reads and `hostReads.ts` the workspace's. `workerLine.ts` starts a thread and handles losing one. Neither thread writes the board, the cards or a Project's record.

## Measurements on the operator's Mac

**Coordinator status asked while another read ran**, 2026-12-30, 12 pairs a run, one-minute load 3 to 8:

| While this ran | Median | Worst |
| --- | --- | --- |
| `/work-priority` (about 600 ms when reported) | 1.3 ms | 3.2 ms |
| Board | 1.2 ms | 5 ms |
| Portfolio | 1.3 ms | 2 ms |
| Weather | 1.4 ms | 11 ms |
| Arcadia Way | 1.3 ms | 175 ms |
| Arcadia's own project page | 36 to 41 ms | 347 ms |

The operator's report was at load 27 to 35. That load has not been measured since.

**Freezes of a second or more, from the app's log:**

| | Before #3981 | After #3981 |
| --- | --- | --- |
| Hours covered | 6.2 | 9.6 |
| Freezes | 66 | 58 |
| Longest | 79.1 s, load 49 | 34.3 s, load 40 |
| Total | 235.7 s | 169.2 s |

The effect of #4001 has not been measured. The log writes at most one line a minute, so these are the least there were.

## What still causes freezes

From the 58 after #3981:

| Cause | Freezes | Seconds | What is known |
| --- | --- | --- | --- |
| Worker poll | 16 | 70.0 | The longest one. Mostly `readJson`: the poll reads `cards.json` and each Project's record again in every check |
| No function recorded | 27 | 54.8 | All under 5 s. The profiler is off until a freeze happens and goes off 10 minutes later, so an isolated freeze has no name |
| Starting a worker, and choosing its agent | 7 | 22.2 | Up to 6.5 s, at low load. `start` in `src/loop/workers.ts` waits for `git worktree add` (`spawnSync`) |
| Looking for a Project's icon | 1 | 10.8 | `iconCandidates` in `apps/web/server/projectIcon.ts` |
| Everything else | 7 | 11.4 | Board and priority reads, the restart check's count of open requests, resuming a step, a notification |

Arcadia's own project page also holds the thread for about 40 ms each time, because its record is about 3 MB.

## The plan

Do the steps in order and read the log after each one. Stop when the app feels right.

1. **Measure first.** Leave the app running for a day on current `main`, then count the freezes as below. #4001 may have shortened the poll's.
2. **Read less in the poll.** Give one pass of `pollWorkers` (`src/loop/tick.ts`) a record of what it has read, and read a file again only when its size or time changed or the pass wrote it. #3981 did this for permission requests alone. It moves nothing between threads, so it is the cheap step, and it may be enough.
3. **Move the poll to its own process.** This is the step the operator put off. See below.
4. **Start workers without blocking.** Make the git commands in `start` asynchronous. This one is independent and can be done at any time.

### Moving the poll: a process, not a thread

The poll writes: attempts, cards, permission answers, digests. That is why it can't join the reading threads. A separate process fits better, because the loop is already built for one: `arcadia loop run` is a timer in a process of its own that takes the same tick lock and file locks.

What has to be worked out, all checked in the code on 2026-12-30:

- **The tick lock names a process.** A lock is given back when its process is dead (`acquireLock` in `src/loop/store.ts`). A thread that died would leave a lock held by the living app, for up to 60 minutes. A process avoids this.
- **File locks wait by sleeping.** `withFileLock` retries for up to 10 seconds without letting anything else run. If the poll holds a Project's file while the app wants to write it, the app freezes for that long. Writes must stay short, or the app needs an asynchronous wait.
- **Functions can't be passed over.** `serve.ts` hands the poll live functions: the launcher, pings, quiet hours, merge checks and `deployApp`, which is the app's own restart. The process would build the first ones itself, as `loop run` does. The restart must be asked for by message.
- **The app's restart waits for the poll.** `waitingOn` in `serve.ts` looks at `pollingWorkers`, because a poll may be running an approved command. It must learn that from the other process.
- **What follows a poll.** `reporter.check()` runs in the app after each one, so the app must hear that a poll ended.
- **Two pollers must never run.** If the process is lost, start another. Falling back to polling in the app is safe only once the tick lock is free.

Done when, over a day of normal use including heavy load, no freeze names the poll, a worker's questions and results still arrive within a minute, and the app still restarts itself.

## How to measure again

The app's log is `~/Library/Logs/arcadia-app.log`. The lines carry no time, only their order after each start.

```sh
grep -c "answered nothing for" ~/Library/Logs/arcadia-app.log
grep "answered nothing for" ~/Library/Logs/arcadia-app.log | tail -20
```

To test one read against another request, with the app running:

```sh
curl -s -o /dev/null http://127.0.0.1:3031/api/v1/work-priority & sleep 0.015
curl -s -o /dev/null -w '%{time_total}\n' http://127.0.0.1:3031/api/v1/coordinator; wait
```

Repeat it a dozen times and write down the load (`uptime`) with the result: the numbers mean little without it.
