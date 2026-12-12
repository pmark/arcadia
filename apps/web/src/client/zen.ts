import { useSyncExternalStore } from "react";

/**
 * Whether Zen's calm screens are showing or the operator stepped out to the
 * full app (Zen design §4.8: "Full view", then "Back to calm"). Kept for this
 * tab only: a new tab opens calm again.
 */
const KEY = "arcadia.zen.full";
const subs = new Set<() => void>();

function read(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return fallback;
  }
}
let fallback = false;

/** True while the operator has stepped out of Zen into the full app. */
export function zenFullNow(): boolean {
  return read();
}

export function setZenFull(full: boolean): void {
  fallback = full;
  try {
    if (full) sessionStorage.setItem(KEY, "1");
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage off: the choice lasts this page */
  }
  subs.forEach((f) => f());
}

export function useZenFull(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    read,
    () => false
  );
}
