/**
 * The app's one polite live region (UX-VISION.md §6; eyes-free-loop §6, "One
 * voice at a time"). Everything a screen reader should hear unprompted goes
 * through here: a finished coordinator reply, a new card, a message landing,
 * activity, and Arcadia's own sentences when the screen reader speaks them.
 *
 * Two rules, kept by `Announcer` (pure, so it is tested without a browser):
 * - Once: each announcement carries keys (`message:<id>`, `card:<id>`). A key
 *   already announced is never announced again, whichever part of the app
 *   noticed it first, so a reply streamed here and the same message landing
 *   in the companion are heard once. The first key decides; a message's card
 *   keys only ride along, so a card heard first never silences the message.
 * - No interrupting: one sentence shows at a time, for about as long as it
 *   takes to say; the next waits in a queue. Streaming text never reaches
 *   the region, only the finished reply.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { ConversationMessage } from "../contract/operator.ts";

/** The shortest time a sentence stays before the next replaces it (the 1.5 s the eyes-free design allows). */
export const MIN_HOLD_MS = 1500;
/** The longest, so a long reply can't hold the region for minutes. */
export const MAX_HOLD_MS = 20_000;
/** About 180 words a minute: how long a screen reader takes per character. */
export const MS_PER_CHAR = 60;
/** The region is emptied this long before each sentence, so the same words said twice are still a change. */
export const CLEAR_MS = 50;
/** How many keys are remembered; the oldest are forgotten first. */
const KEYS_KEPT = 1000;

export function holdMs(text: string): number {
  return Math.min(MAX_HOLD_MS, Math.max(MIN_HOLD_MS, text.length * MS_PER_CHAR));
}

/** A message's keys: itself, and any card it raises (so the card isn't heard again as "new"). */
export function messageKeys(m: Pick<ConversationMessage, "id" | "parts">): string[] {
  return [`message:${m.id}`, ...m.parts.flatMap((p) => (p.kind === "card" ? [`card:${p.cardId}`] : []))];
}

export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>)
};

export class Announcer {
  private readonly claimed = new Set<string>();
  private readonly queue: string[] = [];
  private timer: unknown = null;
  private showing = false;

  constructor(
    private readonly emit: (text: string) => void,
    private readonly timers: Timers = realTimers
  ) {}

  /**
   * Claims keys for one announcement. The first key is the announcement's
   * own: false when it was claimed before (it was heard already). The rest
   * ride along: they are claimed too, so what they name isn't heard again
   * later, but one heard before doesn't silence this announcement (a reply
   * with words and a card already announced is still heard for its words).
   */
  claim(keys: string | string[]): boolean {
    const all = typeof keys === "string" ? [keys] : keys;
    if (all.length === 0 || this.claimed.has(all[0]!)) return false;
    for (const k of all) {
      if (this.claimed.has(k)) continue;
      this.claimed.add(k);
      if (this.claimed.size > KEYS_KEPT) this.claimed.delete(this.claimed.values().next().value!);
    }
    return true;
  }

  /** Says `text` once for these keys; false (and nothing said) when they were heard already. */
  announce(keys: string | string[], text: string): boolean {
    if (!text.trim() || !this.claim(keys)) return false;
    this.say(text);
    return true;
  }

  /** Queues a sentence with no key (Arcadia's own speech, which may rightly repeat). */
  say(text: string): void {
    const t = text.trim();
    if (!t) return;
    this.queue.push(t);
    if (!this.showing) this.next();
  }

  private next(): void {
    const text = this.queue.shift();
    if (text === undefined) {
      this.showing = false;
      this.timer = null;
      return;
    }
    this.showing = true;
    this.emit("");
    this.timer = this.timers.set(() => {
      this.emit(text);
      this.timer = this.timers.set(() => this.next(), holdMs(text));
    }, CLEAR_MS);
  }

  /** Stops the queue (unmount). What was claimed stays claimed. */
  dispose(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
    this.queue.length = 0;
    this.showing = false;
  }
}

export interface Announce {
  announce: (keys: string | string[], text: string) => boolean;
  claim: (keys: string | string[]) => boolean;
  say: (text: string) => void;
}

const Ctx = createContext<Announce | null>(null);

/** Holds the one live region, after the app. */
export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  const [announcer] = useState(() => new Announcer(setText));
  const [api] = useState<Announce>(() => ({
    announce: (k, t) => announcer.announce(k, t),
    claim: (k) => announcer.claim(k),
    say: (t) => announcer.say(t)
  }));
  useEffect(() => () => announcer.dispose(), [announcer]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-announcer="">
        {text}
      </div>
    </Ctx.Provider>
  );
}

const silent: Announce = { announce: () => false, claim: () => false, say: () => {} };

/** The announcer; outside its provider (a view drawn alone in a test) nothing is said. */
export function useAnnouncer(): Announce {
  return useContext(Ctx) ?? silent;
}
