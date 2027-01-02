import { useEffect, useState, useSyncExternalStore } from "react";
import { PHONE_QUERY } from "./labs.ts";
import type { About } from "../contract/operator.ts";

/**
 * Small shared chrome state: whether the typed command dock is open and the
 * Ctrl+K switcher is showing. Lives outside React so the header's menu, the
 * mic and the dock can open each other without threading props through.
 */
/**
 * Where the operator came into a room from ("Ask about this" on a step, task
 * or card), so the room can say so and lead back: the address, the button's
 * mark (client/composer.ts askMark) and the page's scroll then.
 */
export type Arrival = { slug: string; about: About; label: string; back: string; mark?: string; y?: number };
type Ui = { dock: boolean; switcher: boolean; arrival: Arrival | null; /** The one conversation is open (components/Companion.tsx). */ talk: boolean };
let state: Ui = { dock: false, switcher: false, arrival: null, talk: false };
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
export const usePhone = (): boolean => useMedia(PHONE_QUERY);

/** Too narrow for the header's places and every tool side by side: the tools fold into the More menu, as on a phone. */
export const useNarrowHeader = (): boolean => {
  const narrow = useMedia("(max-width: 1679px)");
  // The conversation beside the page takes a column of its own.
  return useUi().talk || narrow;
};

/** Too narrow to keep a page beside the conversation: it fills the screen (styles: 250-companion.css). */
export const useTalkCovers = (): boolean => useMedia("(max-width: 1199px)");

function useMedia(media: string): boolean {
  const query = () => window.matchMedia?.(media);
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
