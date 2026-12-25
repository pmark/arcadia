import { useSyncExternalStore } from "react";
import { href, parse, type Place } from "./router.ts";

export type OperatorHome = "zen" | "full";
const HOME_KEY = "arcadia.zen";
const homeSubscribers = new Set<() => void>();
let fallbackHome: OperatorHome = "zen";

export function savedHome(): OperatorHome {
  try {
    const choice = localStorage.getItem(HOME_KEY);
    return choice === "0" ? "full" : "zen";
  } catch {
    return fallbackHome;
  }
}

export function saveHome(home: OperatorHome): void {
  fallbackHome = home;
  try {
    localStorage.setItem(HOME_KEY, home === "zen" ? "1" : "0");
  } catch {
    // The preference still applies while this page is open.
  }
  homeSubscribers.forEach((notify) => notify());
}

/** Old opt-in links used this same key. Absence never recorded an opt-out. */
export function adoptLegacyHomeLink(search: string): void {
  const flag = new URLSearchParams(search).get("zen");
  if (flag === "1" || flag === "0") saveHome(flag === "1" ? "zen" : "full");
}

/** Older builds kept a temporary Full visit in tab storage instead of the address. */
export function restoreLegacyFullVisit(continuing: boolean): void {
  try {
    const key = "arcadia.zen.full";
    if (sessionStorage.getItem(key) !== "1") return;
    sessionStorage.removeItem(key);
    if (!continuing) return;
    const place = parse(window.location.hash);
    if (place.name === "board" && !place.home && isZenHome(place, savedHome())) {
      window.history.replaceState(window.history.state, "", href({ name: "board", step: null, home: "full" }));
    }
  } catch {
    // A new page can still use its requested route and stored drafts.
  }
}

function subscribeHome(notify: () => void) {
  homeSubscribers.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    homeSubscribers.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export function useSavedHome(): OperatorHome {
  return useSyncExternalStore(subscribeHome, savedHome, () => "zen" as const);
}

export function isZenHome(place: Place, home: OperatorHome): boolean {
  return place.name === "board" && !place.step && !place.focus && (place.home ?? home) !== "full";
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
