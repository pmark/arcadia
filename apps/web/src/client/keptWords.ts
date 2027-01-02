/**
 * Words the operator typed, kept on this device until they are really sent
 * (docs/proposals/offline-capture.md, slice 1: "nothing is ever lost").
 *
 * Each composer passes a key ("room:arcadia", "lab:new", …). What is in the
 * field is written to localStorage as it is typed, so a reload, a closed tab
 * or an app the phone killed brings it back. A message being sent is kept
 * apart under the same key until the host has it: if the page dies mid-send,
 * the words come back in the field next time, with a note that they may not
 * have gone. Nothing here is sent anywhere; it never leaves the device.
 *
 * Storage that refuses (private mode, full) leaves the field working as before:
 * the words then live only while the page does.
 */
import { useCallback, useEffect, useRef, useState } from "react";

const PREFIX = "arcadia:kept:";
const SENDING = "arcadia:kept-sending:";
/** Where AskBox kept drafts before (this tab only); read once, then moved. */
const OLD_SESSION = "arcadia:composer-draft:";
/** Keys whose words moved to another key. The old Talk page also kept a draft per topic ("zen:talk:orchard:card/…"). */
const MOVED: Record<string, (old: string) => boolean> = { one: (old) => old === "companion:auto" || old === "zen:talk" || old.startsWith("zen:talk:") };

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function get(name: string): string {
  try {
    return store()?.getItem(name) ?? "";
  } catch {
    return "";
  }
}

function put(name: string, text: string): void {
  try {
    const s = store();
    if (!s) return;
    if (text) s.setItem(name, text);
    else s.removeItem(name);
  } catch {
    // Refused: the words stay only in the field.
  }
}

function oldDraft(key: string): string {
  try {
    const s = window.sessionStorage;
    const v = s.getItem(OLD_SESSION + key) ?? "";
    if (v) s.removeItem(OLD_SESSION + key);
    if (v || !MOVED[key]) return v;
  } catch {
    if (!MOVED[key]) return "";
  }
  const names = movedFrom(PREFIX, key);
  const moved = names.map(get).filter(Boolean).join("\n\n");
  names.forEach((name) => put(name, ""));
  return moved;
}

/** The stored names, under `family`, of older keys whose words belong to `key` now. */
const movedFrom = (family: string, key: string): string[] => storedStartingWith(family).filter((name) => MOVED[key]?.(name.slice(family.length)));

/** This page's id: a send kept by another open tab is never taken over while that tab still beats. */
const PAGE = Math.random().toString(36).slice(2, 10);
/** How often a send in flight says it is still going, and how long before a silent one counts as cut off. */
export const BEAT_MS = 5_000;
export const STALE_MS = 20_000;

interface InFlight {
  words: string;
  page: string;
  at: number;
}

function readSending(key: string): InFlight | null {
  const raw = get(SENDING + key);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<InFlight>;
    if (typeof v.words === "string" && typeof v.page === "string" && typeof v.at === "number") return v as InFlight;
  } catch {
    // An older plain copy: its words, cut off.
  }
  return { words: raw, page: "", at: 0 };
}

/** How long until a send another page is still beating for may be taken over, or 0 for now. */
export function keptWait(key: string, now = Date.now()): number {
  const s = readSending(key);
  if (!s || s.page === PAGE) return 0;
  return Math.max(0, s.at + STALE_MS - now);
}

/** Sends this page is still waiting on, by key: their composer may have gone, and they still end in `done`. */
const underWay = new Set<string>();

/** What the field should hold for `key`, and whether a send was cut off. A send still going, here or in another tab, is left alone. */
export function recoverKept(key: string, now = Date.now()): { text: string; recovered: boolean } {
  const draft = get(PREFIX + key) || oldDraft(key);
  // A send cut off under an older key is this key's now, and comes back with the same warning.
  const cutOff = readSending(key) ? undefined : movedFrom(SENDING, key).find((name) => keptWait(name.slice(SENDING.length), now) === 0);
  if (cutOff) {
    put(SENDING + key, get(cutOff));
    put(cutOff, "");
  }
  const inFlight = readSending(key);
  const sending = inFlight && !underWay.has(key) && keptWait(key, now) === 0 ? inFlight.words : "";
  if (!sending) {
    if (draft) put(PREFIX + key, draft);
    return { text: draft, recovered: false };
  }
  // A send that never heard back: its words go first, anything typed after it follows.
  const text = draft && draft !== sending ? `${sending}\n\n${draft}` : sending;
  put(PREFIX + key, text);
  put(SENDING + key, "");
  return { text, recovered: true };
}

/** The words of a send in flight, kept until `sendDone`; call again to say it is still going. */
export function keepSending(key: string, words: string, now = Date.now()): void {
  put(SENDING + key, JSON.stringify({ words, page: PAGE, at: now } satisfies InFlight));
}

/** The send finished: sent, or its words are back in the field. Either way the copy goes. */
export function sendDone(key: string): void {
  put(SENDING + key, "");
}

export function keepDraft(key: string, text: string): void {
  put(PREFIX + key, text);
}

/** The words kept under `key`, as stored (nothing is moved or recovered). */
export function keptDraft(key: string): string {
  return get(PREFIX + key);
}

/** Words moved here from another key: kept, and shown by any composer already open on it. */
export function handWords(key: string, text: string): void {
  keepDraft(key, text);
  live.get(key)?.forEach((show) => show(text));
}

function storedStartingWith(prefix: string): string[] {
  try {
    return Object.keys(store() ?? {}).filter((key) => key.startsWith(prefix)).sort();
  } catch {
    return [];
  }
}

/** Read drafts from an older key family without moving or deleting them. */
export const keptDraftsStartingWith = (prefix: string): string[] => storedStartingWith(PREFIX + prefix).map(get).filter(Boolean);

/** A home screen can offer to resume without opening or migrating the draft. */
export function hasKeptDraft(key: string): boolean {
  return !!get(PREFIX + key).trim();
}

/** A conversation can resume a draft or an unconfirmed send without moving either one. */
export function hasKeptMessage(key: string): boolean {
  return hasKeptDraft(key) || !!readSending(key)?.words.trim();
}

export const RECOVERED_WORDS = "This may not have been sent: the page closed while it was sending. Check the conversation before you send it again.";

export interface Kept {
  text: string;
  setText: (next: string | ((t: string) => string)) => void;
  /** A send cut off last time put its words back in the field. */
  recovered: boolean;
  clearRecovered: () => void;
  /** Call before sending `words` (the field may then be cleared). */
  sending: (words: string) => void;
  /** Call when the send has finished, sent or not. */
  done: () => void;
}

/** Composers on screen now, by key: one that has gone can still hand its words to the one in its place. */
const live = new Map<string, Set<(text: string) => void>>();

/** Keys whose words may not have been sent: the warning goes along when another composer takes over the same words. */
const unsure = new Set<string>();
function openKept(key: string): { text: string; recovered: boolean } {
  const kept = recoverKept(key);
  if (kept.recovered) unsure.add(key);
  if (!kept.text) unsure.delete(key);
  return { text: kept.text, recovered: unsure.has(key) };
}

/**
 * A text field's words, kept on this device under `key`. With no key it is a
 * plain useState, for composers that shouldn't keep anything.
 */

export function useKeptText(key: string | undefined): Kept {
  const first = useRef<{ text: string; recovered: boolean } | null>(null);
  if (first.current === null) first.current = key ? openKept(key) : { text: "", recovered: false };
  const [text, draw] = useState(first.current.text);
  // The words as of now: kept at once, never when React next draws, because the composer can be gone by then.
  const words = useRef(text);
  const setTextNow = useCallback((next: string) => {
    words.current = next;
    draw(next);
  }, []);
  const [recovered, setRecovered] = useState(first.current.recovered);
  const keyNow = useRef(key);
  // A composer that moves to another Project shows that Project's words.
  useEffect(() => {
    if (keyNow.current === key) return;
    keyNow.current = key;
    const next = key ? openKept(key) : { text: "", recovered: false };
    setTextNow(next.text);
    setRecovered(next.recovered);
  }, [key]);
  // A send can fail after its composer has gone (the conversation opened in its place): its words still go back.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  useEffect(() => {
    if (!key) return;
    const here = live.get(key) ?? new Set();
    live.set(key, here.add(setTextNow));
    return () => void here.delete(setTextNow);
  }, [key]);
  const setText = useCallback((next: string | ((t: string) => string)) => {
    if (gone.current) {
      if (!keyNow.current) return;
      const now = keptDraft(keyNow.current);
      // A late "sent, so clear it" takes only the words this composer left, never ones typed since.
      if (next === "" && now !== words.current) return;
      const v = typeof next === "function" ? next(now) : next;
      keepDraft(keyNow.current, v);
      live.get(keyNow.current)?.forEach((show) => show(v));
      return;
    }
    const v = typeof next === "function" ? next(words.current) : next;
    if (keyNow.current) keepDraft(keyNow.current, v);
    setTextNow(v);
  }, []);
  // A send in flight beats until it is done, even once its composer has gone, so nothing on the same key takes it for cut off.
  const beat = useRef<{ key: string; timer: ReturnType<typeof setInterval> } | null>(null);
  const stopBeat = () => {
    if (beat.current) clearInterval(beat.current.timer);
    beat.current = null;
  };
  const sending = useCallback((words: string) => {
    const k = keyNow.current;
    if (!k) return;
    stopBeat();
    underWay.add(k);
    keepSending(k, words);
    beat.current = { key: k, timer: setInterval(() => keepSending(k, words), BEAT_MS) };
  }, []);
  const done = useCallback(() => {
    const k = beat.current?.key ?? keyNow.current;
    stopBeat();
    if (!k) return;
    underWay.delete(k);
    sendDone(k);
  }, []);
  // A send another tab was beating for: look again once it would count as cut off.
  useEffect(() => {
    if (!key) return;
    const wait = keptWait(key);
    if (!wait) return;
    const timer = setTimeout(() => {
      if (keptWait(key) > 0 || beat.current) return;
      const next = openKept(key);
      if (!next.recovered) return;
      setTextNow(next.text);
      setRecovered(true);
    }, wait + 50);
    return () => clearTimeout(timer);
  }, [key]);
  const clearRecovered = useCallback(() => {
    if (keyNow.current) unsure.delete(keyNow.current);
    setRecovered(false);
  }, []);
  return { text, setText, recovered, clearRecovered, sending, done };
}
