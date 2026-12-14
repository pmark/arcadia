import { useSyncExternalStore } from "react";

/**
 * Whether Zen's calm screens are showing or the operator stepped out to the
 * full app (Zen design §4.8: "Full view", then "Back to calm"). Kept for this
 * tab only: a new tab opens calm again.
 */
const KEY = "arcadia.zen.full";
const subs = new Set<() => void>();

function read(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return fallback;
  }
}
let fallback = false;

/** True while the operator has stepped out of Zen into the full app. */
export function zenFullNow(): boolean {
  return read();
}

export function setZenFull(full: boolean): void {
  fallback = full;
  try {
    if (full) sessionStorage.setItem(KEY, "1");
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage off: the choice lasts this page */
  }
  subs.forEach((f) => f());
}

export function useZenFull(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    read,
    () => false
  );
}

/* ---------- Since you last looked, and the last project (Zen design §5.4, §4.5) ---------- */

const SEEN_KEY = "arcadia.zen.seen";
const LAST_PROJECT_KEY = "arcadia.zen.project";
let since: Date | null = null;

/**
 * When the operator last looked at Zen on this device: read once per page,
 * then this visit becomes the next "last looked". With no earlier visit, the
 * start of today. Kept per device, like the "Full view" choice.
 */
export function lastLooked(now: Date = new Date()): Date {
  if (since) return since;
  let prior: Date | null = null;
  try {
    const stored = localStorage.getItem(SEEN_KEY);
    if (stored) prior = new Date(stored);
    localStorage.setItem(SEEN_KEY, now.toISOString());
  } catch {
    /* storage off: since the start of today */
  }
  since = prior && !Number.isNaN(prior.getTime()) && prior.getTime() <= now.getTime() ? prior : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return since;
}

/** The project the operator last asked Zen to plan for, suggested first next time. */
export function lastProject(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setLastProject(slug: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, slug);
  } catch {
    /* storage off: no suggestion next time */
  }
}
