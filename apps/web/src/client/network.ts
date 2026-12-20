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
  if (!next) liveHomeReads.clear();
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
const liveHomeReads = new Set<string>();

export function recordHomeRead(address: string, response: Response): void {
  if (typeof window === "undefined" || !hostReachable() || response.headers.get("x-arcadia-saved")) return;
  const url = new URL(address, window.location.href);
  if (url.origin !== window.location.origin) return;
  const path = url.pathname;
  if (path !== `${OPERATOR_API_PREFIX}/portfolio` && path !== `${OPERATOR_API_PREFIX}/work-priority` &&
    !(path === `${OPERATOR_API_PREFIX}/cards` && url.searchParams.get("open") === "true" && !url.searchParams.has("project"))) return;
  if (!liveHomeReads.has(path)) {
    liveHomeReads.add(path);
    emit();
  }
}

export function homeReadsLive(): boolean {
  return hostReachable() && liveHomeReads.size === 3;
}

export function useHomeReadsLive(): boolean {
  return useSyncExternalStore(subscribe, homeReadsLive, () => false);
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
