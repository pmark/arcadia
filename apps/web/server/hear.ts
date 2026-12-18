/**
 * The host's ears for the app (contract/speech.ts HEAR_PATH): a short
 * recording in, its words out, transcribed on the Mac by the same command as
 * the Telegram front door (ARCADIA_TRANSCRIBE_CMD, e.g. whisper.cpp). Lets a
 * phone whose browser can't recognise speech (iPhone Safari) still answer the
 * voice menu by voice. One transcription at a time.
 */
import { OperatorError } from "../src/contract/operator.ts";
import { commandTranscriber, type Transcriber } from "./messaging.ts";

export interface HostEars {
  hear(audio: Buffer, type: string): Promise<string>;
}

const EXT: Record<string, string> = { "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/webm": "webm", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3" };

/** The extension a recording's content type calls for; null for anything that isn't audio this host reads. */
export function audioExt(type: string): string | null {
  return EXT[type.split(";")[0].trim().toLowerCase()] ?? null;
}

export function createHostEars(transcribe: Transcriber): HostEars {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    async hear(audio, type) {
      const ext = audioExt(type);
      if (!ext) throw new OperatorError("invalid", "Send audio (audio/mp4, audio/webm, audio/ogg or audio/wav).");
      if (audio.byteLength === 0) return "";
      const run = queue.then(() => transcribe(audio, ext));
      queue = run.catch(() => undefined);
      try {
        return silenceToEmpty(await run);
      } catch (error) {
        throw new OperatorError("unavailable", `Couldn't hear that: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
}

/** The host's ears from ARCADIA_TRANSCRIBE_CMD; undefined when it isn't set or is malformed (the app then listens only where the browser can). */
export function hostEarsFromEnv(env: NodeJS.ProcessEnv, log: (line: string) => void = () => {}): HostEars | undefined {
  const command = env.ARCADIA_TRANSCRIBE_CMD?.trim();
  if (!command) return undefined;
  try {
    return createHostEars(commandTranscriber(command));
  } catch (error) {
    log(`Voice menu listening: off (${error instanceof Error ? error.message : String(error)}).`);
    return undefined;
  }
}

/** What whisper.cpp often "hears" in silence or room noise; taken as nothing said. */
const SILENCE = /^(you|thank you|thanks|thank you for watching|thanks for watching|bye|okay)[.!]?$/i;

export function silenceToEmpty(words: string): string {
  const t = words.trim();
  return SILENCE.test(t) ? "" : t;
}
