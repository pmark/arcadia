/**
 * Minimal data layer: one OperatorSource in context, `useRead` for queries
 * and `useWrite` for verbs. Every write bumps a revision so all reads refetch;
 * the place changes at once and data fills in (DESIGN.md §6, "Never wait").
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { OperatorSource } from "../contract/operator.ts";

interface Ctx {
  source: OperatorSource;
  revision: number;
  bump: () => void;
  /** The source talks to a host, which may offer the live coordinator stream. */
  overHttp: boolean;
}
const SourceContext = createContext<Ctx | null>(null);

export function SourceProvider({ source, children, pollMs, overHttp = false }: { source: OperatorSource; children: ReactNode; pollMs?: number; overHttp?: boolean }) {
  const [revision, setRevision] = useState(0);
  const bump = useCallback(() => setRevision((r) => r + 1), []);
  useEffect(() => {
    if (!pollMs) return;
    const refreshVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) bump();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) refreshVisible();
    };
    const timer = setInterval(refreshVisible, pollMs);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("online", refreshVisible);
    window.addEventListener("pageshow", restore);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      window.removeEventListener("pageshow", restore);
    };
  }, [pollMs, bump]);
  return <SourceContext.Provider value={{ source, revision, bump, overHttp }}>{children}</SourceContext.Provider>;
}

function useCtx(): Ctx {
  const ctx = useContext(SourceContext);
  if (!ctx) throw new Error("SourceProvider missing");
  return ctx;
}

export type Read<T> = { state: "reading"; data?: T } | { state: "ready"; data: T } | { state: "error"; error: Error; data?: T };

/**
 * Reads one key. A poll or write bump that lands while a read is in flight is
 * coalesced: the in-flight read finishes, then exactly one more runs. A newer
 * key, source or unmount discards older results. A failed refresh keeps the
 * last data and reports `error`, so views can show it is stale (<Stale>).
 */
export function useRead<T>(key: string, fn: (s: OperatorSource) => Promise<T>): Read<T> {
  const { source, revision } = useCtx();
  const [tagged, setTagged] = useState<{ key: string; source: OperatorSource; read: Read<T> }>({ key, source, read: { state: "reading" } });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastKey = useRef(key);
  const lastSource = useRef(source);
  const seq = useRef(0);
  const inFlight = useRef(false);
  const again = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      // Results after unmount are dropped by this flag. Not by bumping seq:
      // StrictMode remounts at once, and the read in flight must still land.
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const changed = lastKey.current !== key || lastSource.current !== source;
    lastKey.current = key;
    lastSource.current = source;
    if (!changed && inFlight.current) {
      again.current = true;
      return;
    }
    if (changed) setTagged({ key, source, read: { state: "reading" } });
    const start = () => {
      const mine = ++seq.current;
      inFlight.current = true;
      again.current = false;
      const settle = (next: (prev: Read<T>) => Read<T>) => {
        if (mine !== seq.current) return;
        inFlight.current = false; // cleared even when unmounted, so a remount reads again
        if (!mounted.current) return;
        setTagged((prev) => ({ key, source, read: next(prev.key === key && prev.source === source ? prev.read : { state: "reading" }) }));
        if (again.current) start();
      };
      Promise.resolve()
        .then(() => fnRef.current(source))
        .then(
          (data) => settle(() => ({ state: "ready", data })),
          (error: unknown) => settle((prev) => ({ state: "error", error: error instanceof Error ? error : new Error(String(error)), data: prev.data }))
        );
    };
    start();
  }, [key, revision, source]);
  // A result for an older key is never shown under a new one, even for the
  // render before the effect above runs.
  return tagged.key === key && tagged.source === source ? tagged.read : { state: "reading" };
}

export function useWrite() {
  const { source, bump } = useCtx();
  const [pending, setPending] = useState(0); // overlapping writes: busy until all settle
  const [error, setError] = useState<Error | null>(null);
  const run = useCallback(
    async <T,>(fn: (s: OperatorSource) => Promise<T>): Promise<T | undefined> => {
      setPending((n) => n + 1);
      setError(null);
      try {
        const value = await fn(source);
        bump();
        notifyWrote();
        return value;
      } catch (e) {
        setError(e instanceof Error ? e : new Error(String(e)));
        return undefined;
      } finally {
        setPending((n) => n - 1);
      }
    },
    [source, bump]
  );
  return { run, busy: pending > 0, error };
}

/** Makes every read refetch, after a write that went around the source (e.g. the PR flow's merge). */
export function useBump(): () => void {
  return useCtx().bump;
}

export function useOverHttp(): boolean {
  return useCtx().overHttp;
}

/** The source itself, for synchronous helpers such as a picture's address. */
export function useSource(): OperatorSource {
  return useCtx().source;
}

/** Refreshes every read on an interval while `on` (a live view, such as a running worker's session). */
export function useRefreshEvery(ms: number, on: boolean): void {
  const { bump } = useCtx();
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") bump();
    }, ms);
    return () => clearInterval(timer);
  }, [ms, on, bump]);
}

/** The source and a refresh, for controllers (voice) that read fresh data on demand. */
export function useSourceWithRefresh(): { source: OperatorSource; refresh: () => void } {
  const { source, bump } = useCtx();
  return { source, refresh: bump };
}

/** Tells the shared session (when on) that this device changed something, so the other devices re-read. */
export function notifyWrote(): void {
  window.dispatchEvent(new Event("arcadia:wrote"));
}
