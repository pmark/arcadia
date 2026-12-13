import { useEffect, useState, useSyncExternalStore } from "react";
import { PHONE_QUERY } from "./labs.ts";
import type { About } from "../contract/operator.ts";

/**
 * Small shared chrome state: whether the typed command dock is open and the
 * Ctrl+K switcher is showing. Lives outside React so the header's menu, the
 * mic and the dock can open each other without threading props through.
 */
/** Where the operator came into a room from (a step's ask box), so the room can say so and lead back. */
export type Arrival = { slug: string; about: About; label: string; back: string };
type Ui = { dock: boolean; switcher: boolean; arrival: Arrival | null };
let state: Ui = { dock: false, switcher: false, arrival: null };
const subs = new Set<() => void>();

export function setUi(next: Partial<Ui>): void {
  state = { ...state, ...next };
  subs.forEach((f) => f());
}

/** The current state, read outside render (event handlers). */
export function uiNow(): Ui {
  return state;
}

export function useUi(): Ui {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state
  );
}

/** True on a phone-width screen; follows rotation and resizing. */
export function usePhone(): boolean {
  const query = () => window.matchMedia?.(PHONE_QUERY);
  const [phone, setPhone] = useState(() => !!query()?.matches);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    // Older Safari has only addListener.
    if (mq.addEventListener) {
      mq.addEventListener("change", on);
      return () => mq.removeEventListener("change", on);
    }
    mq.addListener(on);
    return () => mq.removeListener(on);
  }, []);
  return phone;
}
