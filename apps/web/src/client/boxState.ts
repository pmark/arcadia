/**
 * What a composer holds beside its words (client/keptWords.ts): pictures, the
 * question about where they go, whether a send is being worked out, and what
 * went wrong. The home screen's message box and the one conversation are one
 * box in two places, so they share one of these (client/talk.tsx): a send
 * begun in one is finished, asked about or reported in whichever is on screen.
 * Words about one item are kept under that item's key, and so is their box: a
 * question or picture never ends up beside another message's words.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AskRoute, HeldPicture } from "../contract/ask.ts";

export interface Tray {
  key: string;
  name: string;
  url: string;
  held: HeldPicture | null;
  problem: string | null;
}

export interface BoxState {
  tray: Tray[];
  asking: Extract<AskRoute, { kind: "ask" }> | null;
  /** The host is working out the Project. */
  routing: boolean;
  problem: string | null;
  /** Where the last worked-out message went, said on screen. */
  went: string | null;
  /** The last message was only stored (no live coordinator): what to say, and its thread. */
  saved: { words: string; href: string } | null;
  announce: string;
  /** The Project the last message from here went to: why it, or its reply, failed shows here too. */
  sentTo: string | null;
}

export class Box {
  /** As of now, not the last render. */
  now: BoxState = { tray: [], asking: null, routing: false, problem: null, went: null, saved: null, announce: "", sentTo: null };
  /** A send in flight: a second Enter or tap, here or in the box's other place, sends nothing. */
  inFlight = false;
  private listeners = new Set<() => void>();
  set<K extends keyof BoxState>(key: K, next: BoxState[K] | ((was: BoxState[K]) => BoxState[K])): void {
    const value = typeof next === "function" ? (next)(this.now[key]) : next;
    if (Object.is(value, this.now[key])) return;
    this.now = { ...this.now, [key]: value };
    this.listeners.forEach((tell) => tell());
  }
  get onScreen(): boolean {
    return this.listeners.size > 0;
  }
  get = () => this.now;
  watch = (tell: () => void) => {
    this.listeners.add(tell);
    return () => void this.listeners.delete(tell);
  };
  /** Picture previews are released when they leave the tray, or with a box of its own. */
  drop(gone: Tray[]): void {
    gone.forEach((p) => URL.revokeObjectURL(p.url));
    this.set("tray", (t) => t.filter((p) => !gone.some((g) => g.key === p.key)));
  }
}

/** The key of the general message: the home box about nothing in particular, and the conversation. */
export const TALK_DRAFT = "one";

/** The shared boxes, each under the key its words are kept under. */
export class Boxes {
  private all = new Map<string, Box>();
  of(key: string): Box {
    const box = this.all.get(key) ?? new Box();
    this.all.set(key, box);
    return box;
  }
  /**
   * The words under `from` moved to `to`. The box itself goes along, so a send
   * begun in it still reports where its words are; pictures already at `to` stay.
   */
  move(from: string, to: string): void {
    if (from === to) return;
    const box = this.of(from);
    const there = this.of(to);
    if (there.onScreen) {
      // The conversation is open on these: it keeps its box and takes the pictures, unless a send still has them.
      if (box.inFlight) return;
      there.set("tray", (t) => [...t, ...box.now.tray]);
      box.set("tray", []);
      return;
    }
    box.set("tray", (t) => [...there.now.tray, ...t]);
    // It asked where to send the words; they have a new subject now.
    box.set("asking", null);
    this.all.set(to, box);
    this.all.set(from, new Box());
  }
}

/** This composer's box: the shared one, or its own for as long as it is drawn. */
export function useBox(shared: Box | null): [Box, BoxState] {
  const [own] = useState(() => new Box());
  const box = shared ?? own;
  const state = useSyncExternalStore(box.watch, box.get, box.get);
  useEffect(() => () => own.now.tray.forEach((p) => URL.revokeObjectURL(p.url)), [own]);
  // What was said about the last send was read in the place being left; a problem or question stays until it is dealt with.
  useEffect(() => () => {
    if (!shared) return;
    shared.set("went", null);
    shared.set("saved", null);
    shared.set("announce", "");
  }, [shared]);
  return [box, state];
}
