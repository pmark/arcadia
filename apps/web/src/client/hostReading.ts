/**
 * Words read in Arcadia's own voice on the device in hand (today's brief's
 * "Hear it"): the host voices them (client/catchUp.ts hostVoice), this
 * browser plays them, nothing plays on the host. When the host's voice can't
 * be reached the screen says so and the device's voice reads them.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { speak, speechAvailable, stopSpeaking } from "../voice/speech.ts";
import { hostVoice, unlockedPlayer, unreachableNote } from "./catchUp.ts";

export type Reading = "idle" | "voicing" | "playing";

/**
 * Reads words in Arcadia's own voice on this device (today's brief's "Hear
 * it"): the host voices them, this browser plays them. The press makes the
 * player, so a phone lets it play once the voice is ready. When the host's
 * voice can't be reached, `note` says so and the device's voice reads them.
 */
export function useHostReading(): { reading: Reading; note: string | null; read: (words: string) => void; stop: () => void } {
  const [reading, setReading] = useState<Reading>("idle");
  const [note, setNote] = useState<string | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const abort = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);
  const free = () => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  };
  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    player.current?.pause();
    stopSpeaking();
    free();
    setReading("idle");
  }, []);
  useEffect(() => stop, [stop]);
  const read = useCallback((words: string) => {
    if (abort.current) return stop();
    const audio = (player.current ??= unlockedPlayer());
    const controller = new AbortController();
    abort.current = controller;
    setNote(null);
    setReading("voicing");
    void (async () => {
      let blob: Blob | null = null;
      let why = "";
      try {
        blob = await hostVoice(words, controller.signal);
      } catch (error) {
        why = error instanceof Error ? error.message : String(error);
      }
      if (controller.signal.aborted) return;
      const done = () => {
        if (abort.current !== controller) return;
        abort.current = null;
        free();
        setReading("idle");
      };
      if (blob && audio) {
        url.current = URL.createObjectURL(blob);
        audio.src = url.current;
        audio.onended = done;
        setReading("playing");
        try {
          await audio.play();
          return;
        } catch {
          if (controller.signal.aborted) return;
          setNote("This device didn't let Arcadia's voice play. Tap Hear it again.");
          return done();
        }
      }
      const device = speechAvailable();
      setNote(unreachableNote(device, why));
      if (!device) return done();
      setReading("playing");
      await speak(words);
      done();
    })();
  }, [stop]);
  return { reading, note, read, stop };
}
