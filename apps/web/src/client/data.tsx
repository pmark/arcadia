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
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") bump();
    }, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, bump]);
  return <SourceContext.Provider value={{ source, revision, bump, overHttp }}>{children}</SourceContext.Provider>;
}

function useCtx(): Ctx {
  const ctx = useContext(SourceContext);
  if (!ctx) throw new Error("SourceProvider missing");
  return ctx;
}

export type Read<T> = { state: "reading"; data?: T } | { state: "ready"; data: T } | { state: "error"; error: Error; data?: T };

export function useRead<T>(key: string, fn: (s: OperatorSource) => Promise<T>): Read<T> {
  const { source, revision } = useCtx();
  const [result, setResult] = useState<Read<T>>({ state: "reading" });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastKey = useRef(key);
  useEffect(() => {
    let live = true;
    const keyChanged = lastKey.current !== key;
    lastKey.current = key;
    setResult((prev) => (keyChanged ? { state: "reading" } : prev.state === "ready" ? prev : { state: "reading", data: prev.data }));
    fnRef.current(source).then(
      (data) => live && setResult({ state: "ready", data }),
      (error: unknown) => live && setResult((prev) => ({ state: "error", error: error instanceof Error ? error : new Error(String(error)), data: prev.data }))
    );
    return () => {
      live = false;
    };
  }, [key, revision, source]);
  return result;
}

export function useWrite() {
  const { source, bump } = useCtx();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const run = useCallback(
    async <T,>(fn: (s: OperatorSource) => Promise<T>): Promise<T | undefined> => {
      setBusy(true);
      setError(null);
      try {
        const value = await fn(source);
        bump();
        return value;
      } catch (e) {
        setError(e instanceof Error ? e : new Error(String(e)));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [source, bump]
  );
  return { run, busy, error };
}

export function useOverHttp(): boolean {
  return useCtx().overHttp;
}
