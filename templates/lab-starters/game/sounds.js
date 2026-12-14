// Sounds are made by ZzFX from a list of numbers, so there are no sound files.
import { ZZFX } from "zzfx";
import { store } from "./store.js";

// iPhones and iPads keep sound off until someone taps: the Start button calls this.
export function unlockSound() {
  if (ZZFX.audioContext.state !== "running") ZZFX.audioContext.resume().catch(() => {});
}

export function play(sound) {
  if (store.get().muted || !sound) return;
  try {
    ZZFX.play(...sound);
  } catch {
    // A broken sound never stops the game.
  }
}
