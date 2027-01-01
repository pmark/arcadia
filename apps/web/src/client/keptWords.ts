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
    return v;
  } catch {
    return "";
  }
}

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

/** What the field should hold for `key`, and whether a send was cut off. A send still beating in another tab is left alone. */
export function recoverKept(key: string, now = Date.now()): { text: string; recovered: boolean } {
  const draft = get(PREFIX + key) || oldDraft(key);
  const inFlight = readSending(key);
  const sending = inFlight && keptWait(key, now) === 0 ? inFlight.words : "";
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

/** Read drafts from an older key family without moving or deleting them. */
export function keptDraftsStartingWith(prefix: string): string[] {
  try {
    const storage = store();
    if (!storage) return [];
    return Object.keys(storage).filter((key) => key.startsWith(PREFIX + prefix)).sort().map(get).filter(Boolean);
  } catch {
    return [];
  }
}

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

/**
 * A text field's words, kept on this device under `key`. With no key it is a
 * plain useState, for composers that shouldn't keep anything.
 */
export function useKeptText(key: string | undefined): Kept {
  const first = useRef<{ text: string; recovered: boolean } | null>(null);
  if (first.current === null) first.current = key ? recoverKept(key) : { text: "", recovered: false };
  const [text, setTextNow] = useState(first.current.text);
  const [recovered, setRecovered] = useState(first.current.recovered);
  const keyNow = useRef(key);
  // A composer that moves to another Project shows that Project's words.
  useEffect(() => {
    if (keyNow.current === key) return;
    keyNow.current = key;
    const next = key ? recoverKept(key) : { text: "", recovered: false };
    setTextNow(next.text);
    setRecovered(next.recovered);
  }, [key]);
  const setText = useCallback((next: string | ((t: string) => string)) => {
    setTextNow((t) => {
      const v = typeof next === "function" ? next(t) : next;
      if (keyNow.current) keepDraft(keyNow.current, v);
      return v;
    });
  }, []);
  // A send in flight beats, so another tab on the same key doesn't take it for cut off.
  const beat = useRef<{ key: string; timer: ReturnType<typeof setInterval> } | null>(null);
  const stopBeat = () => {
    if (beat.current) clearInterval(beat.current.timer);
    beat.current = null;
  };
  useEffect(() => stopBeat, []);
  const sending = useCallback((words: string) => {
    const k = keyNow.current;
    if (!k) return;
    stopBeat();
    keepSending(k, words);
    beat.current = { key: k, timer: setInterval(() => keepSending(k, words), BEAT_MS) };
  }, []);
  const done = useCallback(() => {
    const k = beat.current?.key ?? keyNow.current;
    stopBeat();
    if (k) sendDone(k);
  }, []);
  // A send another tab was beating for: look again once it would count as cut off.
  useEffect(() => {
    if (!key) return;
    const wait = keptWait(key);
    if (!wait) return;
    const timer = setTimeout(() => {
      if (keptWait(key) > 0 || beat.current) return;
      const next = recoverKept(key);
      if (!next.recovered) return;
      setTextNow(next.text);
      setRecovered(true);
    }, wait + 50);
    return () => clearTimeout(timer);
  }, [key]);
  const clearRecovered = useCallback(() => setRecovered(false), []);
  return { text, setText, recovered, clearRecovered, sending, done };
}
