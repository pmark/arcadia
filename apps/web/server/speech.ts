/**
 * The host's voice for the app (contract/speech.ts): text in, audio out, made
 * with Arcadia's local speech route, the same one `arcadia intelligence
 * narrate` and the arcadia-narrate skill use (LiteLLM, then oMLX). The audio
 * goes back to the browser that asked; nothing plays on the host.
 *
 * One narration at a time, and the last few results are kept by their text,
 * so pressing play again costs nothing.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { OperatorError } from "../src/contract/operator.ts";
import { MAX_SPEECH_CHARS, speakable } from "../src/contract/speech.ts";

export interface SpokenAudio {
  type: "audio/mp4" | "audio/wav";
  bytes: Buffer;
}

export interface LocalSpeech {
  speak(text: string): Promise<SpokenAudio>;
}

/** Writes `text` as a WAV at `out`. The default runs Arcadia's own narrate command in this process. */
export type Narrator = (text: string, out: string) => Promise<void>;
/** Converts a WAV to AAC in an MP4 container; rejects when it can't. */
export type Compressor = (wav: string, m4a: string) => Promise<void>;

const KEEP = 4;

export function createLocalSpeech(opts: { narrate?: Narrator; compress?: Compressor; env?: NodeJS.ProcessEnv } = {}): LocalSpeech {
  const env = opts.env ?? process.env;
  const narrate = opts.narrate ?? arcadiaNarrator(env);
  const compress = opts.compress ?? ffmpegCompressor;
  const kept = new Map<string, SpokenAudio>();
  /** The same words asked twice at once narrate once. */
  const making = new Map<string, Promise<SpokenAudio>>();
  let queue: Promise<unknown> = Promise.resolve();

  async function make(text: string): Promise<SpokenAudio> {
    const dir = mkdtempSync(join(tmpdir(), "arcadia-voice-"));
    try {
      const wav = join(dir, "voice.wav");
      const m4a = join(dir, "voice.m4a");
      await narrate(text, wav);
      try {
        await compress(wav, m4a);
        return { type: "audio/mp4", bytes: readFileSync(m4a) };
      } catch {
        // No converter on this host: the WAV plays too, only larger.
        return { type: "audio/wav", bytes: readFileSync(wav) };
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  return {
    async speak(raw) {
      const text = speakable(raw);
      if (!text) throw new OperatorError("invalid", "Nothing to say.");
      if (text.length > MAX_SPEECH_CHARS) throw new OperatorError("invalid", `At most ${MAX_SPEECH_CHARS} characters at a time.`);
      const key = createHash("sha256").update(text).digest("hex");
      const hit = kept.get(key);
      if (hit) return hit;
      const already = making.get(key);
      if (already) return already;
      // One narration at a time: the local voice is one model on one machine.
      const run = queue.then(() => make(text));
      queue = run.catch(() => undefined);
      const done = run.then(
        (audio) => {
          kept.set(key, audio);
          while (kept.size > KEEP) kept.delete(kept.keys().next().value!);
          return audio;
        },
        (error: unknown) => {
          throw new OperatorError("unavailable", `Arcadia's voice couldn't speak: ${error instanceof Error ? error.message : String(error)}`);
        }
      );
      making.set(key, done);
      try {
        return await done;
      } finally {
        making.delete(key);
      }
    }
  };
}

/** Arcadia's narrate command, in this process, on the configured workspace and the local speech route. */
function arcadiaNarrator(env: NodeJS.ProcessEnv): Narrator {
  return async (text, out) => {
    const { runIntelligenceNarrateCommand } = await import("../../../src/commands/narrate.ts");
    await runIntelligenceNarrateCommand({
      workspace: env.ARCADIA_WORKSPACE ?? "",
      text,
      out,
      route: env.ARCADIA_SPEECH_LOCAL_ROUTE?.trim() || "arcadia-tts"
    });
  };
}

const execFileAsync = promisify(execFile);

const ffmpegCompressor: Compressor = async (wav, m4a) => {
  await execFileAsync("ffmpeg", ["-loglevel", "error", "-y", "-i", wav, "-c:a", "aac", "-b:a", "64k", m4a], { timeout: 120_000 });
};
