# Worker startup baseline: current brief, 2027-01-01

This is the baseline for the *Optimize worker startup context* Plan, taken from saved evidence
only. No worker was started, no model was called and nothing was spent. The procedure and rubric
are in [`docs/design/worker-startup/README.md`](../design/worker-startup/README.md), and the
numbers, with no prompt content, are in
[`worker-startup-baseline-2027-01-01.json`](worker-startup-baseline-2027-01-01.json).

- **Produced by:** `scripts/worker-startup-baseline.ts` at base revision
  `0b4e9b0ac78b9c0ae57f1263cc0be9f1ceab1c69`, plus this change
- **Command:** `node --import tsx scripts/worker-startup-baseline.ts --runs <live workspace>/loop/runs --repo <main checkout> --since 2026-12-18 --json`
- **Input:** 432 run folders started from 2026-12-18 on this host, with their Claude Code
  transcripts and Codex rollouts. The 36 runs still going were left out
- **Brief:** all `current`. Each harness's "start" and "cache" are reported separately. All values
  are medians

## Results

| case | harness | model | effort | start | cache | runs | no useful action | failed or no outcome | retries | brief bytes | first request: total | uncached | cached | to first response | to first useful action | context retrievals | whole attempt | whole tokens |
|---|---|---|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| build | claude | claude-opus-5-5 | unknown | fresh | warm | 111 | 1 | 5 | 6 | 20022 | 54627 | 37689 | 17037 | 13 s | 24.8 s | 0 | 25.7 min | 5070262 |
| build | claude | claude-opus-5-5 | unknown | fresh | cold | 41 | 0 | 3 | 7 | 15529 | 48019 | 48019 | 0 | 10.8 s | 22 s | 0 | 23.3 min | 4741619 |
| build | codex | gpt-6.2-sol | high | fresh | warm | 85 | 0 | 12 | 6 | 19601 | 25434 | 12477 | 13056 | 33.3 s | 29.8 s | 9 | 26.9 min | 16127609 |
| build | codex | gpt-6.2-sol | medium | fresh | warm | 43 | 0 | 8 | 0 | 19928 | 25649 | 12593 | 13056 | 23.3 s | 28.2 s | 5 | 17.4 min | 7482671 |
| build | codex | gpt-6.3-astra | high | fresh | warm | 14 | 0 | 1 | 1 | 20316 | 23884 | 12748 | 11136 | 38.5 s | 85.2 s | 17 | 42.7 min | 16034210 |
| build | codex | gpt-6.1-terra | high | fresh | warm | 6 | 0 | 6 | 0 | 18833 | 24239 | 12335 | 11904 | 15.4 s | 17.4 s | 9 | 2.2 min | 534818 |
| build | codex | gpt-6.1-terra | medium | fresh | warm | 2 | 0 | 2 | 0 | 10609 | 20798 | 8894 | 11904 | 16.6 s | 18.7 s | 1 | 121.4 min | 352986 |
| build | codex | gpt-6.2-sol | medium | fresh | cold | 1 | 0 | 0 | 0 | 19950 | 25582 | 25582 | 0 | 43.4 s | 49.6 s | 10 | 47.3 min | 40179614 |
| build | codex | gpt-6.1-terra | low | fresh | warm | 1 | 0 | 1 | 0 | 8822 | 21194 | 9290 | 11904 | 21.6 s | 21.3 s | 6 | 14.3 min | 1852243 |
| investigation | claude | claude-opus-5-5 | unknown | fresh | cold | 2 | 0 | 0 | 0 | 12436 | 47812 | 47812 | 0 | 8.8 s | 14.2 s | 1 | 8.6 min | 2813375 |
| investigation | claude | claude-opus-5-5 | unknown | fresh | warm | 2 | 0 | 1 | 1 | 16435 | 51089 | 35039 | 16051 | 17.9 s | 24.2 s | 0 | 7.9 min | 2145437 |
| investigation | codex | gpt-6.2-sol | high | fresh | warm | 3 | 0 | 0 | 0 | 17518 | 25061 | 12005 | 13056 | 17.2 s | 38.6 s | 6 | 5.9 min | 1462888 |
| investigation | codex | gpt-6.2-sol | medium | fresh | warm | 1 | 0 | 1 | 0 | 18020 | 25181 | 12125 | 13056 | 31.9 s | 57.4 s | 2 | 11.2 min | 3916318 |
| other | claude | claude-opus-5-5 | unknown | resumed | warm | 19 | 0 | 0 | 19 | 2719 | 264853 | 8312 | 255492 | 5.6 s | 13.5 s | 0 | 10.9 min | 8146203 |
| other | claude | claude-opus-5-5 | unknown | fresh | warm | 17 | 0 | 3 | 5 | 18255 | 53978 | 37221 | 17037 | 15.4 s | 21.2 s | 0 | 15.3 min | 5767998 |
| other | claude | claude-opus-5-5 | unknown | fresh | cold | 9 | 0 | 2 | 5 | 18209 | 53893 | 53893 | 0 | 11.6 s | 20.6 s | 0 | 6 min | 2836602 |
| other | codex | gpt-6.2-sol | high | fresh | warm | 20 | 0 | 9 | 4 | 18265 | 25256 | 12210 | 13056 | 46.2 s | 53.8 s | 12 | 16.3 min | 9261861 |
| other | codex | gpt-6.2-sol | medium | resumed | warm | 8 | 0 | 0 | 8 | 2616 | 296725 | 4194 | 213885 | 15.2 s | 15.9 s | 1 | 10.4 min | 142584465 |
| other | codex | gpt-6.2-sol | medium | fresh | warm | 4 | 0 | 2 | 0 | 17912 | 25183 | 12127 | 13056 | 31.7 s | 115.7 s | 8 | 11.5 min | 6720812 |
| other | codex | gpt-6.3-astra | high | fresh | warm | 4 | 0 | 0 | 0 | 19231 | 23613 | 12477 | 11136 | 32.5 s | 62 s | 24 | 36.2 min | 20978864 |
| other | codex | gpt-6.2-sol | high | resumed | warm | 1 | 0 | 1 | 1 | 4122 | 348379 | 4169 | 344210 | 12.4 s | 13.1 s | 3 | 0.7 min | 100205546 |
| other | codex | gpt-6.3-astra | high | resumed | warm | 1 | 0 | 0 | 1 | 532 | 133822 | 122686 | 11136 | 15.1 s | 25.2 s | 12 | 28.7 min | 35626601 |
| other | codex | gpt-6.1-terra | high | resumed | warm | 1 | 0 | 1 | 1 | 804 | 49681 | 2833 | 46848 | 28.8 s | 10.6 s | 2 | 10.7 min | 5835983 |

"other" covers every persona apart from Ellis and Mira: Rowan, Sage, Quinn, Nadia and so on. It
also covers resumed sessions, whose brief is the operator's message and names no persona; the
stamp records the persona from now on.

## What the baseline shows

1. **Claude Code's first request is about twice the size of Codex's.** A fresh Ellis build's
   first request is about 48k to 55k input tokens on Claude against about 24k to 26k on Codex,
   and the brief is about 15 to 20 KB on both. On Claude the standing instructions (CLAUDE.md
   importing AGENTS.md) and the harness's own system prompt are in the first request. Codex
   workers instead read them with tools.
2. **Codex spends its first steps reading guidance.** A fresh Codex build makes a median of 1 to
   17 context retrievals; Claude makes 0. Even so, the time to the first useful action is similar:
   22 to 25 s on Claude and 17 to 85 s on Codex, depending on the model.
3. **Warm and cold differ mainly in what the cache pays for.** A warm fresh Claude build rereads
   about 17k tokens from cache and still sends about 38k uncached; a cold one sends about 48k
   uncached. Codex's warm cached share is a fixed prefix of about 11k to 13k tokens.
4. **Resumed sessions are a different case.** A resumed session's first request is almost all
   cached (Claude: about 255k of 265k) and its time to first useful action is about 13 to 16 s.
   Never pair resumed runs with fresh ones.
5. **No useful action is rare.** 1 of the 396 ended attempts had no qualifying step and no substantive
   outcome.

## Known limits of this baseline

- **Timed from launch, not dispatch.** No saved folder predates the stamp, so every time here
  runs from the agent's launch. Queue wait, context-selection time and dispatch-to-launch time are
  `unknown` until instrumented runs accumulate. From now on every dispatched worker records them.
- **Pins are incomplete on old folders.** Revision is known for 23 of 432 folders (those whose
  branch reflog survives) and permissions for none. Claude effort is `unknown` because its
  transcript doesn't record it. Pairs therefore come only from instrumented runs, where
  `pairMismatches` enforces every pin.
- **No multi-agent cases yet.** The request digest is new, so no saved folder can be grouped by
  request.
- **The step classification is a fixed heuristic** over the guard's tool log. It reads only each
  step's kind and is covered by fixtures. A lean brief will be measured with the same rules.
