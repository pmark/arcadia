/**
 * Work the page holds that a reload would lose and that no mounted field
 * shows: a draft kept while its step is off screen, a chat turn on its way.
 * An automatic reload onto a new build waits while any is held
 * (src/client/appUpdate.ts).
 */
import { useEffect } from "react";

const holds = new Set<string>();

export function holdReload(key: string, held: boolean): void {
  if (held) holds.add(key);
  else holds.delete(key);
}

export function reloadHeld(): boolean {
  return holds.size > 0;
}

/** Holds a reload for as long as `held` is true and the component is mounted. */
export function useHoldReload(key: string, held: boolean): void {
  useEffect(() => {
    holdReload(key, held);
    return () => holdReload(key, false);
  }, [key, held]);
}
