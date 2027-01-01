import { useEffect, useState, useSyncExternalStore } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";

/**
 * Network activity for the chrome: how many of the app's own requests are in
 * flight. `trackNetwork()` wraps window.fetch once at start-up. A request
 * counts until its response headers arrive, so a long stream (the
 * coordinator's reply) counts only while it connects, and EventSource (the
 * session hub) never counts.
 */
let inFlight = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const fn of listeners) fn();
};

/** Only the app's own host counts: a failed request to another site says nothing about it. */
function sameOrigin(input: Parameters<typeof fetch>[0]): boolean {
  try {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return true;
  }
}

/** Zen's look at who is at work, every few seconds (client/sessionsNow.ts): in the background, so the home mark doesn't ping for it,
 * and one that fails or answers says nothing about the home's own reads. */
function background(input: Parameters<typeof fetch>[0]): boolean {
  return typeof input === "string" && input.endsWith(`${OPERATOR_API_PREFIX}/sessions/now`);
}

export function trackNetwork(target: { fetch: typeof fetch } = window): void {
  const original = target.fetch;
  if ((original as { arcadiaTracked?: boolean }).arcadiaTracked) return;
  const tracked = ((...args: Parameters<typeof fetch>) => {
    if (background(args[0])) return original.apply(target, args);
    inFlight++;
    emit();
    return original
      .apply(target, args)
      .then(
        (res) => {
          // Any answer, even a refusal, means the host is there; one the offline shell saved earlier (public/sw.js) means it isn't.
          if (sameOrigin(args[0])) setReachable(!res.headers?.get?.("x-arcadia-saved"));
          return res;
        },
        (error: unknown) => {
          // A request that never reached anything (no network, host down) rejects with a TypeError; an abort doesn't count.
          if (error instanceof TypeError && sameOrigin(args[0])) setReachable(false);
          throw error;
        }
      )
      .finally(() => {
        inFlight--;
        emit();
      });
  }) as typeof fetch & { arcadiaTracked?: boolean };
  tracked.arcadiaTracked = true;
  target.fetch = tracked;
}

/** Whether the host answered the app's last request (offline capture, docs/proposals/offline-capture.md). */
let reachable = true;
function setReachable(next: boolean): void {
  if (!next && (reachable || liveHomeReads.size)) invalidateHomeReads();
  if (reachable === next) return;
  reachable = next;
  emit();
}

export function hostReachable(): boolean {
  return reachable && (typeof navigator === "undefined" || navigator.onLine !== false);
}

/** Re-renders when the host stops or starts answering, or the device goes on or off line. */
export function useHostReachable(): boolean {
  useEffect(() => {
    const offline = () => setReachable(false);
    window.addEventListener("offline", offline);
    return () => {
      window.removeEventListener("offline", offline);
    };
  }, []);
  return useSyncExternalStore(subscribe, hostReachable, () => true);
}

export function requestsInFlight(): number {
  return inFlight;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// These reads jointly determine Zen's recommendation. An unrelated live response or the
// browser's `online` event cannot make a recommendation from the saved shell actionable.
const liveHomeReads = new Map<string, number>();
let homeReadEpoch = 0;
// Two normal poll periods. A sleeping device can wake without a visibility event.
const HOME_READ_MAX_AGE = 30_000;

export function homeReadGeneration(): number {
  return homeReadEpoch;
}

export function invalidateHomeReads(): void {
  homeReadEpoch++;
  liveHomeReads.clear();
  emit();
}

export function recordHomeRead(address: string, response: Response, epoch: number, startedAt: number): void {
  if (epoch !== homeReadEpoch || typeof window === "undefined" || !hostReachable() ||
    document.hidden || response.headers.get("x-arcadia-saved")) return;
  const url = new URL(address, window.location.href);
  if (url.origin !== window.location.origin) return;
  const path = url.pathname;
  if (path !== `${OPERATOR_API_PREFIX}/portfolio` && path !== `${OPERATOR_API_PREFIX}/work-priority` &&
    !(path === `${OPERATOR_API_PREFIX}/cards` && url.searchParams.get("open") === "true" && !url.searchParams.has("project"))) return;
  liveHomeReads.set(path, Math.max(startedAt, liveHomeReads.get(path) ?? 0));
  emit();
}

export function homeReadsLive(): boolean {
  const now = Date.now();
  return hostReachable() && !document.hidden && liveHomeReads.size === 3 &&
    [...liveHomeReads.values()].every((at) => now >= at && now - at < HOME_READ_MAX_AGE);
}

export function useHomeReadsLive(): boolean {
  return useSyncExternalStore(subscribe, homeReadsLive, () => false);
}

/** The device says it has a network and this page is in view, whether or not the host has answered. */
const canAsk = () => navigator.onLine !== false && !document.hidden;
const HOME_RETRY_MS = [1_000, 2_000, 4_000, 8_000];

/**
 * Asks again soon while the home reads aren't live. A device can say it is
 * online a moment before requests get through, so the first reads after a
 * reconnect may still be saved copies, and the next poll is 15 seconds off.
 * It stops after the last delay (the poll carries on) and starts over after
 * the reads were live, or the device was offline or hidden.
 */
export function useHomeReadRetry(on: boolean, ask: () => void): void {
  const fresh = useHomeReadsLive();
  const able = useSyncExternalStore(subscribe, canAsk, () => false);
  const waiting = on && able && !fresh;
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!waiting) {
      setTries(0);
      return;
    }
    if (tries >= HOME_RETRY_MS.length) return;
    const askWhenQuiet = () => {
      // A slow host is still answering: asking again would only add to its load.
      if (inFlight > 0) {
        timer = setTimeout(askWhenQuiet, 250);
        return;
      }
      setTries(tries + 1);
      ask();
    };
    let timer = setTimeout(askWhenQuiet, HOME_RETRY_MS[tries]);
    return () => clearTimeout(timer);
  }, [waiting, tries, ask]);
}

/**
 * True while requests are in flight, after `showAfterMs` (quick polls never
 * flash) and for at least `holdMs` once shown (one full ping, never a flicker;
 * the default matches `motion.duration.ping`).
 */
export function useNetworkBusy(showAfterMs = 250, holdMs = 1200): boolean {
  const busy = useSyncExternalStore(subscribe, () => inFlight > 0, () => false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = busy && !shown ? setTimeout(() => setShown(true), showAfterMs) : !busy && shown ? setTimeout(() => setShown(false), holdMs) : undefined;
    return () => clearTimeout(t);
  }, [busy, shown, showAfterMs, holdMs]);
  return shown;
}
