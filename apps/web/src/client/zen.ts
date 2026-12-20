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
 * When the operator last acknowledged Zen's "what finished" line on this
 * device: read once per page. Reading never writes: Zen drawn, visible, on a
 * paired screen, woken, read aloud or idle on a timer leaves it as it was
 * (Zen launchpad plan, zen-handoffs). Only markLooked, after an explicit
 * "Got it" on the recap, moves it. A value kept by older versions still reads.
 * With no earlier acknowledgement, the start of today.
 */
export function lastLooked(now: Date = new Date()): Date {
  if (since) return since;
  const prior = storedLook();
  since = prior && prior.getTime() <= now.getTime() ? prior : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return since;
}

/**
 * The operator explicitly acknowledged the recap composed at `through` ("Got
 * it"): what finished up to then is read, and nothing that finished after it.
 * Never moves the mark back, and never past `now`.
 */
export function markLooked(through: Date, now: Date = new Date()): void {
  const at = Math.min(through.getTime(), now.getTime());
  if (Number.isNaN(at)) return;
  // This page's read follows the explicit acknowledgement too, never backwards.
  if (!since || since.getTime() < at) since = new Date(at);
  const prior = storedLook();
  if (prior && prior.getTime() >= at) return;
  try {
    localStorage.setItem(SEEN_KEY, new Date(at).toISOString());
  } catch {
    /* storage off: this page's read still moved */
  }
}

function storedLook(): Date | null {
  try {
    const stored = localStorage.getItem(SEEN_KEY);
    const at = stored ? new Date(stored) : null;
    return at && !Number.isNaN(at.getTime()) ? at : null;
  } catch {
    return null;
  }
}

/** Test seam: forget this page's read, as a reload would. */
export function resetLookedForTests(): void {
  since = null;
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
