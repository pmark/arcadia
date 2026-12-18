import { useEffect, useState, useSyncExternalStore } from "react";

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

export function trackNetwork(target: { fetch: typeof fetch } = window): void {
  const original = target.fetch;
  if ((original as { arcadiaTracked?: boolean }).arcadiaTracked) return;
  const tracked = ((...args: Parameters<typeof fetch>) => {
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
    // Back online: try again rather than keep a stale "no connection" until some request happens.
    const online = () => {
      reachable = true;
      emit();
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", emit);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", emit);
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
