/**
 * The rover world read aloud (docs/design/zen/rover-world.md, "Sound"): once
 * the operator turns sound on, what they are asked is spoken by itself. Off
 * until then, kept for this device alone, and played only by the browser it
 * was turned on in. Offered on phones and tablets only: a desk's speakers stay quiet.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { speak, speechAvailable, stopSpeaking } from "../voice/speech.ts";
import { hostVoice, unlockedPlayer } from "./catchUp.ts";

const KEY = "arcadia.world.sound";
/** Longer than this and the device's own voice says it instead of the host's. */
export const VOICE_MS = 8_000;

/** A device held in the hand, that can make a sound. */
export const canHold = () => typeof window !== "undefined" && !!window.matchMedia?.("(hover: none) and (pointer: coarse)").matches && (speechAvailable() || typeof Audio !== "undefined");

const saved = () => {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

let on: boolean | null = null;
let player: HTMLAudioElement | null = null;
/** What was said last, so the same words don't come again each time the view returns to them. */
let last = "";
/** Stops what is being said or fetched; null when nothing is. */
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();
const isOn = () => canHold() && (on ??= saved());

/** Phones let a page make sound only from a tap, once for each visit. */
const unlock = () => void (player ??= unlockedPlayer());

export function setSound(next: boolean): void {
  on = next;
  last = "";
  if (next) unlock();
  else hush();
  try {
    window.localStorage.setItem(KEY, next ? "1" : "0");
  } catch {
    // Private browsing: it holds until the page is closed.
  }
  listeners.forEach((hear) => hear());
}

export function hush(): void {
  stop?.();
  stop = null;
}

/** Says these words in Arcadia's own voice, or the device's where the host has none ready in time. */
function say(words: string, overHttp: boolean): void {
  if (words === last) return;
  hush();
  last = words;
  const fetching = new AbortController();
  let over = false;
  let url = "";
  const free = () => url && URL.revokeObjectURL(url);
  stop = () => {
    over = true;
    fetching.abort();
    player?.pause();
    stopSpeaking();
    free();
  };
  const mine = stop;
  const ended = () => {
    free();
    if (stop === mine) stop = null;
  };
  void (async () => {
    const late = window.setTimeout(() => fetching.abort(), VOICE_MS);
    const voice = overHttp && player ? await hostVoice(words, fetching.signal).catch(() => null) : null;
    window.clearTimeout(late);
    if (over) return;
    if (voice && player) {
      url = URL.createObjectURL(voice);
      player.src = url;
      player.onended = ended;
      const played = await player.play().then(() => true, () => false);
      if (played || over) return;
    }
    await speak(words);
    ended();
  })();
}

export function useSound(): { can: boolean; on: boolean; toggle: () => void } {
  const now = useSyncExternalStore((hear) => {
    listeners.add(hear);
    return () => void listeners.delete(hear);
  }, isOn, () => false);
  useEffect(() => {
    if (!now) return;
    window.addEventListener("pointerup", unlock, { once: true });
    // Nothing goes on talking in a pocket.
    const away = () => document.visibilityState === "hidden" && hush();
    document.addEventListener("visibilitychange", away);
    return () => {
      window.removeEventListener("pointerup", unlock);
      document.removeEventListener("visibilitychange", away);
    };
  }, [now]);
  return { can: canHold(), on: now, toggle: useCallback(() => setSound(!isOn()), []) };
}

/** Says `words` while they stand on the screen, and stops when they go. Null says nothing. */
export function useAloud(words: string | null, overHttp: boolean): void {
  const { on: sound } = useSound();
  useEffect(() => {
    if (!sound || !words) return;
    say(words, overHttp);
    return hush;
  }, [sound, words, overHttp]);
}
