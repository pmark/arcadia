---
name: arcadia-narrate
description: Turn any text (a TLDR, a recap, a PR body, an issue thread, a file) into an audio file spoken by Arcadia's own local voice, and hand the file to the operator to play on their phone. Use when the operator asks to have something read aloud, wants it "with TTS" or "Arcadia's local TTS", or is away from the Mac and wants to listen. Plays nothing out of the Mac speakers. Grants no authority.
---

# Narrate with Arcadia's local voice

Owner: whichever agent holds the operator's conversation. The voice is
Arcadia's own local speech route, so nothing leaves the machine and nothing
costs money.

First proven 2026-12-18: the weekly TLDR became a 2 min 50 s file the operator
played on their iPhone at 1 AM, with the Mac silent.

## The route

`arcadia intelligence narrate` splits text into chunks, sends each through the
ordinary Arcadia Intelligence `audio.speech.generate` job (one durable job per
chunk in the live workspace), and joins the clips into one WAV.
The chain is: Arcadia, then LiteLLM on `127.0.0.1:4000` (alias from
`ARCADIA_SPEECH_LOCAL_ROUTE`, normally `arcadia-tts`; when that variable is
unset the command falls back to `arcadia-speech`, so pass `--route arcadia-tts`
if it fails on the alias), then the oMLX app on port
8000 serving Kokoro. See `docs/intelligence/LITELLM_CONFIGURATION.md` and
`docs/intelligence/SPEECH_SMOKE.md`.

## Steps

1. **Write a speakable script** to a scratch file (never into the repository).
   Keep the source's words. Change only what a voice reads badly: expand
   abbreviations ("a11y" to "accessibility", "%" to "percent", "Dec 13" to
   "December 13"), say "PR 42" not "#42", drop emoji, arrows, tables, links
   and code formatting, and end each heading with a full stop so it is read
   as a heading. `--file` and `--text` reach the voice as written (only
   `--issue` and `--pull-request` have Markdown stripped), so this cleanup
   is yours.
2. **Narrate.**

   ```bash
   arcadia intelligence narrate --file "$SCRATCH/script.md" --out "$SCRATCH/narration.wav" --json
   ```

   Let Arcadia resolve the workspace. The JSON reports `durationSeconds`,
   `chunkCount` and the job ids. Other sources: `--text`, `--issue <ref>`,
   `--pull-request <ref>` (with `--repo` for a bare number); `--voice-id`
   defaults to `arcadia.narrator`.
3. **Make it phone-sized.** The WAV is about 48 KB a second. Convert to AAC:

   ```bash
   ffmpeg -loglevel error -y -i "$SCRATCH/narration.wav" -c:a aac -b:a 64k "$SCRATCH/narration.m4a"
   ```

   macOS `afconvert -d aac` refused the format inside the Claude Code sandbox;
   use ffmpeg. If neither is available, send the WAV.
4. **Deliver the file, don't play it.** Attach the `.m4a` where the operator
   will tap it: in a Claude Project thread, SendUserFile then attach the
   returned project path to the reply; elsewhere, the host's file-send tool.
   Say the length in one line. Never play audio on the Mac unless the operator
   asks for that, since they may be away or asleep.

## When it fails

- `SPEECH_UNAVAILABLE ... fetch failed` at `127.0.0.1:4000` inside a sandbox is
  the sandbox blocking the local port, not a dead server. Rerun the same
  command outside the sandbox (in Claude Code, `dangerouslyDisableSandbox`
  on that one command). The blocked job it left behind is harmless.
- Outside a sandbox, the same error means LiteLLM or oMLX is down. Check
  `curl -s http://127.0.0.1:4000/v1/models` for the alias, then ask the
  operator to open the oMLX app, or use the `restart-arcadia-services` skill
  for LiteLLM. Don't fall back to a cloud voice without a spend receipt.
- In Codex or OpenCode, run the same commands with that agent's shell; the
  only host-specific parts are the sandbox escape and the file-send tool. If
  the host can't send files, give the absolute path and say so.

## Boundaries

Reading aloud changes no record and answers no card. Narrate only text the
operator asked to hear or text you wrote for them; never narrate secrets or
credentials.
