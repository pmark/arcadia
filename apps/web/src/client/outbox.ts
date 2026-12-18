/**
 * The outbox (docs/proposals/offline-capture.md, slice 2): a message sent
 * while the host can't be reached waits on this device and goes, in order,
 * once the host answers again. Nothing is lost and nothing is sent twice on
 * purpose: an item leaves the outbox only after the host has it.
 *
 * Only messages to a Project's coordinator wait here. Answers to cards,
 * approvals, merges and anything else with a gate are never queued: offline
 * they fail as before and wait for the operator. Pictures are held on the
 * host, so a message with pictures isn't queued either; its words go back in
 * the box (keptWords.ts).
 *
 * Kept in localStorage, so it survives a reload, a closed tab and a phone
 * that killed the app. Each open tab may send the queue; a claim with a
 * heartbeat keeps two tabs from sending the same item at once.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { About } from "../contract/operator.ts";
import { useOverHttp } from "./data.tsx";
import { hostReachable, useHostReachable } from "./network.ts";
import { useTalk } from "./talk.tsx";

export interface Queued {
  id: string;
  slug: string;
  words: string;
  about?: About;
  /** The composer it was written in (its Project's slug, "*" for one with none), when that isn't `slug`. */
  from?: string;
  /** When it was queued (ms). */
  at: number;
  /** Failed sends while the host answered (a 5xx, a timeout): retried until MAX_TRIES. */
  tries?: number;
  /** Why the host refused it, once it did: it then stays for the operator, and isn't retried. */
  refused?: string;
}

const KEY = "arcadia:outbox";
const CLAIM = "arcadia:outbox-claim";
const PAGE = Math.random().toString(36).slice(2, 10);
/** How long a tab's claim on sending holds without a beat. */
const CLAIM_MS = 15_000;
/** How often a waiting outbox tries again while the host seems away. */
export const RETRY_MS = 30_000;
/** Failed sends, with the host answering, before a message waits for the operator instead. */
export const MAX_TRIES = 3;
/** How often a sending tab renews its claim, well inside CLAIM_MS. */
const BEAT_MS = 5_000;
/** How long a tab waits after claiming before trusting the claim (localStorage has no compare-and-set). */
const SETTLE_MS = 150;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

function readAll(): Queued[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Queued[]).filter((q) => q && typeof q.id === "string" && typeof q.slug === "string" && typeof q.words === "string") : [];
  } catch {
    return [];
  }
}

let snapshot: Queued[] = [];
let snapshotRaw: string | null = null;
function current(): Queued[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (raw !== snapshotRaw) {
    snapshotRaw = raw;
    snapshot = readAll();
  }
  return snapshot;
}

function writeAll(items: Queued[]): boolean {
  try {
    if (items.length) localStorage.setItem(KEY, JSON.stringify(items));
    else localStorage.removeItem(KEY);
    emit();
    return true;
  } catch {
    return false;
  }
}

/** Puts a message in the outbox; false when this device can't keep it (storage refused). */
export function queueMessage(item: { slug: string; words: string; about?: About; from?: string }, now = Date.now()): Queued | null {
  const q: Queued = {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    slug: item.slug,
    words: item.words,
    ...(item.about ? { about: item.about } : {}),
    ...(item.from && item.from !== item.slug ? { from: item.from } : {}),
    at: now
  };
  return writeAll([...readAll(), q]) ? q : null;
}

export function dropQueued(id: string): void {
  writeAll(readAll().filter((q) => q.id !== id));
}

/** One more failed send while the host answered; past MAX_TRIES it waits for the operator. */
function markFailed(id: string, why: string): void {
  writeAll(
    readAll().map((q) => {
      if (q.id !== id) return q;
      const tries = (q.tries ?? 0) + 1;
      return tries >= MAX_TRIES ? { ...q, tries, refused: why } : { ...q, tries };
    })
  );
}

export function queued(): Queued[] {
  return current();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
};

/** The outbox, live; with a slug, only that Project's messages. */
export function useOutbox(slug?: string | null): Queued[] {
  const all = useSyncExternalStore(subscribe, current, () => snapshot);
  return slug ? all.filter((q) => q.slug === slug) : all;
}

/** This tab may send the outbox now: no other tab holds a fresh claim. Takes or renews the claim. */
export function claimOutbox(now = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(CLAIM);
    const held = raw ? (JSON.parse(raw) as { page?: string; at?: number }) : null;
    if (held && held.page !== PAGE && typeof held.at === "number" && now - held.at < CLAIM_MS) return false;
    localStorage.setItem(CLAIM, JSON.stringify({ page: PAGE, at: now }));
    return true;
  } catch {
    return true;
  }
}

/** This tab still holds the claim: no other tab wrote over it. */
function ownsClaim(): boolean {
  try {
    const raw = localStorage.getItem(CLAIM);
    return !raw || (JSON.parse(raw) as { page?: string }).page === PAGE;
  } catch {
    return true;
  }
}

function releaseOutbox(): void {
  try {
    const raw = localStorage.getItem(CLAIM);
    if (raw && (JSON.parse(raw) as { page?: string }).page === PAGE) localStorage.removeItem(CLAIM);
  } catch {
    // Nothing to release.
  }
}

/**
 * Sends the outbox, oldest first, whenever the host can be reached: at once,
 * when the device comes back online, when any request gets an answer again,
 * and every RETRY_MS while something waits. Draws nothing.
 */
const inFlight = (p: { reply: unknown } | undefined) => !!p && !p.reply;

export function OutboxRunner() {
  const { send, pending } = useTalk();
  // Only a real host drains the outbox: fixtures (?source=fixtures) would "send" and drop it.
  const overHttp = useOverHttp();
  // The operator's own turn in flight for a Project: the outbox waits, so neither cancels the other.
  const busyRef = useRef(pending);
  useEffect(() => {
    busyRef.current = pending;
  }, [pending]);
  const reachable = useHostReachable();
  const items = useOutbox();
  const running = useRef(false);
  const again = useRef(false);
  const latest = useRef<(() => Promise<void>) | null>(null);
  const waiting = items.filter((q) => !q.refused).length;

  useEffect(() => {
    if (!waiting || !overHttp) return;
    let stopped = false;
    const drain = async () => {
      // One already running: it picks up whatever is still queued when it ends.
      if (running.current) {
        again.current = true;
        return;
      }
      if (stopped || !claimOutbox()) return;
      running.current = true;
      // Keep the claim fresh through a slow send, so no other tab takes over mid-send.
      const beat = setInterval(() => claimOutbox(), BEAT_MS);
      try {
        // Two tabs can claim in the same instant; the later write wins. Wait, then check it's still ours.
        await new Promise((r) => setTimeout(r, SETTLE_MS));
        for (;;) {
          // Skip a Project whose own turn is in flight; the others still go.
          // A pending entry with its reply is a finished turn kept for display, not one in flight.
          const next = readAll().find((q) => !q.refused && !inFlight(busyRef.current?.[q.slug]));
          if (!next || stopped || !ownsClaim() || !claimOutbox()) break;
          const sent = await send(next.slug, next.words, next.about ? { about: next.about } : {}).catch(() => false as const);
          if (sent) {
            dropQueued(next.id);
            continue;
          }
          // Still away: try again later. The host answered but didn't take it (maybe a passing 5xx or
          // timeout): count it and retry, and after MAX_TRIES keep it for the operator.
          if (hostReachable()) markFailed(next.id, "The host didn't take it.");
          break;
        }
      } finally {
        clearInterval(beat);
        running.current = false;
        if (again.current) {
          again.current = false;
          setTimeout(() => void latest.current?.(), 0);
        }
        releaseOutbox();
      }
    };
    latest.current = drain;
    if (reachable) void drain();
    const timer = setInterval(() => void drain(), RETRY_MS);
    const online = () => void drain();
    window.addEventListener("online", online);
    return () => {
      stopped = true;
      // A drain still running stops early: hand over to the next effect's drain when it ends,
      // so a message queued meanwhile isn't left for the retry interval.
      if (running.current) again.current = true;
      clearInterval(timer);
      window.removeEventListener("online", online);
    };
  }, [waiting, reachable, send, overHttp]);
  return null;
}

/** Sends a refused message again on the next try. */
export function retryQueued(id: string): void {
  writeAll(readAll().map((q) => (q.id === id ? { id: q.id, slug: q.slug, words: q.words, ...(q.about ? { about: q.about } : {}), at: q.at } : q)));
}
