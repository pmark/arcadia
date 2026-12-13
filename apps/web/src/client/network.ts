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

export function trackNetwork(target: { fetch: typeof fetch } = window): void {
  const original = target.fetch;
  if ((original as { arcadiaTracked?: boolean }).arcadiaTracked) return;
  const tracked = ((...args: Parameters<typeof fetch>) => {
    inFlight++;
    emit();
    return original.apply(target, args).finally(() => {
      inFlight--;
      emit();
    });
  }) as typeof fetch & { arcadiaTracked?: boolean };
  tracked.arcadiaTracked = true;
  target.fetch = tracked;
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
