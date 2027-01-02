/**
 * Talking to a Project's coordinator, shared by the Project's room, its
 * threads and the floating companion (components/Companion.tsx). The turn in flight
 * lives here, above both, so a message sent from the companion streams into
 * the conversation too, and a turn survives the companion folding away.
 *
 * When the host runs the live coordinator, the operator's words go to it and
 * its reply streams in as it is written; otherwise they are stored with the
 * plain say verb.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { About, ConversationMessage } from "../contract/operator.ts";
import { coordinatorStatus, streamTurn, useCoordinatorStatus } from "./coordinator.ts";
import { useOverHttp, useRead, useWrite } from "./data.tsx";
import { useAnnouncer } from "./announcer.tsx";
import { replySentence } from "../voice/activity.ts";
import { replyReadBack } from "../voice/sentences.ts";
import { useHoldReload } from "./reloadHolds.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { focusComposer } from "./composer.ts";
import { Boxes } from "./boxState.ts";

export interface Pending {
  /** The operator's stored message, once the host confirms it. */
  said: ConversationMessage | null;
  /** The coordinator's reply so far. */
  text: string;
  /** A tool the coordinator is using right now, e.g. Read. */
  tool: string | null;
  /** The stored reply, held until the refetched thread carries it. */
  reply: ConversationMessage | null;
  /** The operator's words as sent, drawn at once in the thread they were sent in (before the host hands them back). */
  words?: string;
  /** What they were sent about: the thread they were sent in. */
  about?: About;
  /** Which send this is: a new number for each message sent, so a view can tell a second send from a turn that grew. */
  sent?: number;
  /** When it was sent (this device's clock). */
  sentAt?: string;
}

/** What the host did with a message, from its own answer. */
export interface Sent {
  /** The stored message, when the host handed it back. */
  said: ConversationMessage | null;
  /** Stored with the plain say verb: no live coordinator will read it now. */
  storedOnly: boolean;
  /** The coordinator's stored reply, when the turn ended with one. */
  reply?: ConversationMessage | null;
}

interface TalkCtx {
  /** The turn in flight per Project slug. */
  pending: Record<string, Pending | undefined>;
  /**
   * Sends the words, with what they are about and held pictures (ids) when
   * the host is live; resolves false when nothing was stored, so the caller
   * can put them back. Otherwise it says what the host stored and whether it
   * was only stored (no live coordinator to read it).
   */
  send: (slug: string, text: string, extra?: { about?: About; pictures?: string[]; quiet?: boolean }) => Promise<Sent | false>;
  busy: boolean;
  error: { slug: string; error: Error } | null;
  /** The refetched thread now carries the turn: stop drawing it separately. */
  settle: (slug: string) => void;
  /** The home box's and the conversation's state beside their words, by draft key. */
  boxes: Boxes;
}

const Ctx = createContext<TalkCtx | null>(null);
/** Counts messages sent (Pending.sent). */
let sends = 0;

export function TalkProvider({ children }: { children: ReactNode }) {
  const { run, busy, error } = useWrite();
  const overHttp = useOverHttp();
  const coordinator = useCoordinatorStatus(overHttp);
  const [pending, setPending] = useState<Record<string, Pending | undefined>>({});
  const [boxes] = useState(() => new Boxes());
  const [failedSlug, setFailedSlug] = useState<string | null>(null);
  // A turn on its way would be cut off by a reload, and the coordinator's reply with it.
  useHoldReload("talk", busy || Object.values(pending).some(Boolean));
  const turns = useRef(new Map<string, AbortController>());
  // The finished reply is announced once, whole; the text streaming in never reaches the live region.
  const announcer = useAnnouncer();
  const people = useRead("personas", (s) => s.personas());
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  // With voice on, a reply to the operator's own message is read aloud (and captioned) by the voice.
  const voiceNow = useVoice();
  const voice = useRef(voiceNow);
  voice.current = voiceNow;
  const names = useRef({ people: people.data, portfolio: portfolio.data });
  names.current = { people: people.data, portfolio: portfolio.data };
  const announceReply = useCallback(
    (slug: string, m: ConversationMessage) => {
      if (m.from.kind === "operator") return;
      // A reply that only raises a card is heard as the card itself (useCardAnnouncements), not as a reply.
      if (!m.parts.some((p) => p.kind === "text" && p.text.trim()) && m.parts.some((p) => p.kind === "card")) {
        announcer.claim(`message:${m.id}`);
        return;
      }
      const from = m.from;
      const who = from.kind === "persona" ? (names.current.people?.find((p) => p.id === from.persona)?.name ?? from.persona.charAt(0).toUpperCase() + from.persona.slice(1)) : "Arcadia";
      const where = names.current.portfolio?.projects.find((p) => p.slug === slug)?.title ?? slug;
      const words = replyReadBack(m);
      // Only the message's own key: the sentence says its words, not its cards, so a card it raises
      // stays unclaimed and is still named aloud by the card announcer (Activity).
      const hasAssignments = m.parts.some((part) => part.kind === "started" && part.assignments !== undefined);
      const sentence = replySentence(who, where, words, hasAssignments ? Infinity : undefined);
      const v = voice.current;
      if (v?.readBack && v.canSpeak) {
        // Spoken by Arcadia, so the live region stays quiet and the reply isn't heard twice.
        announcer.claim(`message:${m.id}`);
        v.say(sentence, "done");
        return;
      }
      announcer.announce(`message:${m.id}`, sentence);
    },
    [announcer]
  );
  useEffect(() => {
    const open = turns.current;
    return () => open.forEach((t) => t.abort());
  }, []);

  const patch = useCallback((slug: string, fn: (p: Pending) => Pending) => {
    setPending((all) => {
      const p = all[slug];
      return p ? { ...all, [slug]: fn(p) } : all;
    });
  }, []);
  const settle = useCallback((slug: string) => {
    setPending((all) => {
      if (!all[slug]) return all;
      const next = { ...all };
      delete next[slug];
      return next;
    });
  }, []);

  const send = useCallback(
    async (slug: string, t: string, extra: { about?: About; pictures?: string[]; quiet?: boolean } = {}): Promise<Sent | false> => {
      setFailedSlug(slug);
      // Sent before the host answered its status: ask it (the same cached lookup), never guess.
      const live = overHttp && coordinator.known === false ? (await coordinatorStatus()).live : coordinator.live;
      // Without the live coordinator, the item rides along in words; pictures need the live host.
      if (!live) {
        const stored = await run((s) => s.say(slug, extra.about ? `${t}\n\n(${aboutWords(extra.about)})` : t));
        // A host stored it and no coordinator turn ran. Off HTTP (fixtures) there is no host to say so.
        return stored ? { said: stored, storedOnly: overHttp } : false;
      }
      const abort = new AbortController();
      turns.current.get(slug)?.abort();
      turns.current.set(slug, abort);
      setPending((all) => ({ ...all, [slug]: { said: null, text: "", tool: null, reply: null, words: t, sent: ++sends, sentAt: new Date().toISOString(), ...(extra.about ? { about: extra.about } : {}) } }));
      let said: ConversationMessage | null = null;
      let stored: ConversationMessage | null = null;
      await run(async () => {
        try {
          for await (const ev of streamTurn(slug, { text: t, ...(extra.about ? { about: extra.about } : {}), ...(extra.pictures?.length ? { pictures: extra.pictures } : {}) }, abort.signal)) {
            if (ev.kind === "said") {
              said = ev.message;
              const message = ev.message;
              patch(slug, (p) => ({ ...p, said: message }));
            } else if (ev.kind === "delta") patch(slug, (p) => ({ ...p, text: p.text + ev.text, tool: null }));
            else if (ev.kind === "tool") patch(slug, (p) => ({ ...p, tool: ev.name }));
            else if (ev.kind === "reply" || (ev.kind === "error" && ev.reply)) {
              stored = ev.kind === "reply" ? ev.message : ev.reply!;
              const message = stored;
              patch(slug, (p) => ({ ...p, reply: message, tool: null }));
              // A caller that voices the reply itself (Catch me up) asks for quiet, so it isn't heard twice.
              if (!extra.quiet) announceReply(slug, message);
              else announcer.claim(`message:${message.id}`);
            }
            if (ev.kind === "error" && !ev.reply) throw new Error(ev.message);
          }
        } catch (e) {
          if (abort.signal.aborted) return false;
          throw e;
        }
        return true;
      });
      const owns = turns.current.get(slug) === abort;
      if (owns) turns.current.delete(slug);
      // Keep the turn on screen until the refetched thread carries the reply, so nothing blinks out.
      // A send that a newer one replaced leaves the newer one's turn alone.
      if (!stored && owns) settle(slug);
      return said ? { said, storedOnly: false, reply: stored } : false;
    },
    [overHttp, coordinator.known, coordinator.live, run, patch, settle, announceReply, announcer]
  );

  return <Ctx.Provider value={{ pending, send, busy, error: error && failedSlug ? { slug: failedSlug, error } : null, settle, boxes }}>{children}</Ctx.Provider>;
}

export function useTalk(): TalkCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useTalk outside TalkProvider");
  return ctx;
}

/**
 * The turn for one Project, cleared once the refetched thread carries its
 * reply. Every view that draws the thread calls this, so whichever is on
 * screen settles it.
 */
export function useTurn(slug: string, messages: ConversationMessage[] | undefined): Pending | undefined {
  const { pending, settle } = useTalk();
  const turn = pending[slug];
  const replyId = turn?.reply?.id;
  const arrived = !!replyId && !!messages?.some((m) => m.id === replyId);
  useEffect(() => {
    if (arrived) settle(slug);
  }, [arrived, settle, slug]);
  return turn;
}

function aboutWords(about: About): string {
  return about.kind === "step" ? `About ${about.code}${about.at !== undefined ? `, step ${about.at + 1}` : ""}` : `About ${about.kind} ${about.id}`;
}

/** What the companion opens on. */
export interface CompanionAsk {
  open: boolean;
  slug?: string;
  /** "Ask about this": the companion opens scoped to this item. */
  about?: About;
  /** Its chip's words, e.g. "Card: Pick the icon". */
  label?: string;
  /** Set by the companion when a sheet has the floor and nothing opened. */
  blocked?: boolean;
}

/** How many companions are drawn: none on the remote or the diary (App.tsx). */
let companions = 0;
/** The companion counts itself while drawn, so a request it can't hear says so. */
export function companionDrawn(): () => void {
  companions += 1;
  return () => {
    companions -= 1;
  };
}

/**
 * Ask the companion to open (optionally on one Project, or about one item) or
 * fold. Voice and the conversation use this. While a room or thread is on
 * screen the companion doesn't open: the chat's own composer takes focus
 * (client/composer.ts). Says which happened: "composer", "companion", or
 * "none" where neither is drawn (the remote, the diary) or a sheet has the floor, so no caller
 * claims a panel opened that isn't there.
 */
export function openCompanion(detail: CompanionAsk = { open: true }): "composer" | "companion" | "none" {
  if (detail.open !== false && focusComposer({ slug: detail.slug, about: detail.about, label: detail.label })) return "composer";
  if (companions === 0) return "none";
  // The companion cancels the event when the chat's composer took the ask.
  const asked = { ...detail };
  const opened = window.dispatchEvent(new CustomEvent("arcadia:companion", { detail: asked, cancelable: true }));
  if (asked.blocked) return "none";
  return opened ? "companion" : "composer";
}
