import { useSyncExternalStore } from "react";
import { forgetRecord } from "./workingRecord.ts";

/**
 * The one thing the operator protected (F01). While it is set the app shows
 * only the protected view (App.tsx). It lives in this device's storage, so
 * closing or reloading the app keeps it, and only `endProtectedFocus` (the
 * operator's own "End focus") clears it. Sample data keeps its own key, so a
 * rehearsal on fixtures never protects a step on the live host.
 */
export interface ProtectedFocus {
  /** A Focus Board step, or a loop task the calm screen put in front. */
  kind: "step" | "task";
  /** The step's code or the task's id. */
  id: string;
  project: string;
  /** The words it had when protected, shown before the records are read and if it later leaves them. */
  title: string;
  /** ISO time it was protected. */
  since: string;
}

const subscribers = new Set<() => void>();
let fallback: string | null = null;

function key(): string {
  const samples = new URLSearchParams(window.location.search).get("source") === "fixtures";
  return samples ? "arcadia.focus.protected.fixtures" : "arcadia.focus.protected";
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(key());
  } catch {
    return fallback;
  }
}

let lastRaw: string | null = null;
let lastValue: ProtectedFocus | null = null;

export function parseProtectedFocus(raw: string | null): ProtectedFocus | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ProtectedFocus>;
    if ((value.kind !== "step" && value.kind !== "task") || typeof value.id !== "string" || !value.id) return null;
    if (typeof value.project !== "string" || typeof value.title !== "string" || typeof value.since !== "string") return null;
    return { kind: value.kind, id: value.id, project: value.project, title: value.title, since: value.since };
  } catch {
    return null;
  }
}

export function protectedFocus(): ProtectedFocus | null {
  const raw = readRaw();
  if (raw !== lastRaw) {
    lastRaw = raw;
    lastValue = parseProtectedFocus(raw);
  }
  return lastValue;
}

function write(raw: string | null): void {
  fallback = raw;
  try {
    if (raw === null) localStorage.removeItem(key());
    else localStorage.setItem(key(), raw);
  } catch {
    // It still holds while this page is open.
  }
  subscribers.forEach((notify) => notify());
}

export function protectFocus(focus: Omit<ProtectedFocus, "since">, now: Date = new Date()): void {
  write(JSON.stringify({ ...focus, since: now.toISOString() }));
  window.scrollTo?.({ top: 0 });
}

/** The operator's own "End focus": the only way it ends. */
export function endProtectedFocus(): void {
  forgetRecord();
  write(null);
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    subscribers.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export function useProtectedFocus(): ProtectedFocus | null {
  return useSyncExternalStore(subscribe, protectedFocus, () => null);
}
