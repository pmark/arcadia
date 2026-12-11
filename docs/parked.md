# Parked production machinery

**Changes nothing until someone sets `ARCADIA_PARK`.** The new direction comes first (pmark, 2026-12-10); this is how the old machinery steps aside without being deleted.

Arcadia is moving to the simplified loop (`docs/loop.md`). The machinery that
kept unattended nights alive stays in the repository, but it can be taken off
the host timer's main path with one environment variable, without deleting
any code, command or test. The switch lives in `src/parked/parked.ts`.

| `ARCADIA_PARK` word | What stops | What keeps working |
|---|---|---|
| `host-yield` | `arcadia host-yield pause` and `renew` refuse | `status`, `resume`, and the host timer's revert of any existing lease, so Codex is never left paused |
| `generation-handoff` | On the host timer: the coordinator context-budget check (#2242), the forced relay launch (Decision 0284 A, #3233) and the predecessor stop (#3029) | `arcadia coordinator renew`, `accept` and every handoff command run by hand |
| `night-supervision` | On the host timer: the momentum alarm, the acceptance watchdog (#3237), the overnight report and night-silence page | The worker liveness check itself, and the successor press (still set by its own flag) |
| `all` | All of the above | |

Unset or empty parks nothing. An unknown word is refused: the timer reports it
as a failure and parks nothing, so a typo never stops the rest of the timer.

## Still in live use

Park these only once the crew using them has stopped or moved to the loop.

Signal and Rowan's M3 work depends on these as of 2026-12-10:

- **Host-load gates.** START's P2 `quiet_host` (`scripts/start-run.sh`) and the
  successor press's load1 skip (`src/production/successorPress.ts`). These are
  production safety gates and this switch does not touch them.
- **Worker heartbeats.** The heartbeat beacon (`src/commands/workerHeartbeatBeacon.ts`)
  and the usage heartbeat are how START and liveness tell a busy worker from a
  hung one. Not parkable here; only the timer's alarms that read them are.
- **Generation handoffs.** Rowan and Signal renew generations through the
  budget check and the forced launch. Parking `generation-handoff` during a
  live run would stop automatic relay launches.
- **Host yield.** Signal pauses PPN Codex work through it (`docs/` design in the
  project's codex-yield notes).

## Not parked yet (candidates for later PRs)

Local Intelligence, preservation stages, Agent Ask settlement, Apple/native
mail and the START card machinery. Each needs its own look at who calls it
before it can move off the main path.

## To park

Set the variable where the host timer runs (its launchd plist, via
`arcadia go-broker install`), for example `ARCADIA_PARK=host-yield,night-supervision`,
then reinstall. Remove the word to unpark.
