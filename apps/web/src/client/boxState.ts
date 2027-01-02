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
  private own: BoxState = { tray: [], asking: null, routing: false, problem: null, went: null, saved: null, announce: "", sentTo: null };
  private sends = 0;
  private listeners = new Set<() => void>();
  /** The box this one was emptied into: work still running on this one goes on there. */
  private into: Box | null = null;
  constructor(private readonly name: string | null = null) {}
  private get real(): Box {
    return this.into ? this.into.real : this;
  }
  /** As of now, not the last render. */
  get now(): BoxState {
    return this.real.own;
  }
  /** The draft key this box's words are under now; null for a box of a composer's own. */
  get key(): string | null {
    return this.real.name;
  }
  get moved(): boolean {
    return !!this.into;
  }
  /** A send is in flight: a second Enter or tap, here or in the box's other place, sends nothing. */
  get inFlight(): boolean {
    return this.real.sends > 0;
  }
  begin(): void {
    this.real.sends++;
  }
  end(): void {
    this.real.sends--;
  }
  set<K extends keyof BoxState>(key: K, next: BoxState[K] | ((was: BoxState[K]) => BoxState[K])): void {
    const box = this.real;
    const value = typeof next === "function" ? (next)(box.own[key]) : next;
    if (Object.is(value, box.own[key])) return;
    box.own = { ...box.own, [key]: value };
    box.listeners.forEach((tell) => tell());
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
  /** Everything here goes to `to`, and so does whatever a send or an upload begun here still has to say. */
  emptyInto(to: Box): void {
    const was = this.own;
    const there = to.now;
    to.real.sends += this.sends;
    to.set("tray", [...there.tray, ...was.tray]);
    to.set("routing", was.routing || there.routing);
    to.set("problem", was.problem ?? there.problem);
    to.set("saved", was.saved ?? there.saved);
    to.set("sentTo", was.sentTo ?? there.sentTo);
    if (was.announce) to.set("announce", was.announce);
    // Its question is left behind: it asked where the words go, and they have a new subject now.
    this.into = to;
  }
}

/** The key of the general message: the home box about nothing in particular, and the conversation. */
export const TALK_DRAFT = "one";

/** The shared boxes, each under the key its words are kept under. */
export class Boxes {
  private all = new Map<string, Box>();
  of(key: string): Box {
    const box = this.all.get(key) ?? new Box(key);
    this.all.set(key, box);
    return box;
  }
  /** The words under `from` moved to `to`: what goes with them follows, a send under way included. */
  move(from: string, to: string): void {
    if (from === to) return;
    this.of(from).emptyInto(this.of(to));
    this.all.delete(from);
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
    // Moved to another subject, it is still in the same place, and still to be read.
    if (!shared || shared.moved) return;
    shared.set("went", null);
    shared.set("saved", null);
    shared.set("announce", "");
  }, [shared]);
  return [box, state];
}
