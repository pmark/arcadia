/** Browser side of plugins (src/contract/plugins.ts, the host's src/loop/plugins.ts). */
import { useCallback, useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { PLUGINS_PATH, PLUGINS_START_PATH, type PluginChange, type PluginStarted, type PluginStartRequest, type PluginsView } from "../contract/plugins.ts";
import { createFixturePlugins } from "../fixtures/plugins.ts";
import { useOverHttp } from "./data.tsx";

export interface PluginsClient {
  /** null when the host has no plugins (an older one). */
  view(): Promise<PluginsView | null>;
  change(change: PluginChange): Promise<PluginsView>;
  start(request: PluginStartRequest): Promise<PluginStarted>;
}

const UNREAD = "Couldn't read your plugins. Open this page again to retry.";

export function httpPlugins(base = ""): PluginsClient {
  const post = async <T,>(path: string, body: unknown): Promise<T> => {
    const res = await fetch(`${base}${OPERATOR_API_PREFIX}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) throw new Error(json.message ?? res.statusText);
    return json;
  };
  return {
    async view() {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${PLUGINS_PATH}`).catch(() => null);
      if (!res) throw new Error(UNREAD);
      if (res.status === 404 || res.status === 503) return null;
      const json = (await res.json().catch(() => ({}))) as PluginsView & { message?: string };
      if (!res.ok) throw new Error(json.message || UNREAD);
      return json;
    },
    change: (change) => post(PLUGINS_PATH, change),
    start: (request) => post(PLUGINS_START_PATH, request)
  };
}

let fixture: PluginsClient | null = null;

export function usePlugins(): { view: PluginsView | null; state: "reading" | "ready" | "off" | "error"; problem: string; change: (change: PluginChange) => Promise<PluginsView>; start: PluginsClient["start"] } {
  const overHttp = useOverHttp();
  const client = useRef<PluginsClient>(overHttp ? httpPlugins() : (fixture ??= createFixturePlugins()));
  const [view, setView] = useState<PluginsView | null>(null);
  const [state, setState] = useState<"reading" | "ready" | "off" | "error">("reading");
  const [problem, setProblem] = useState(UNREAD);
  useEffect(() => {
    let live = true;
    client.current.view().then(
      (next) => {
        if (!live) return;
        setView(next);
        setState(next ? "ready" : "off");
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof Error && error.message) setProblem(error.message);
        setState("error");
      }
    );
    return () => {
      live = false;
    };
  }, []);
  // One change at a time, so an answer never puts back what a later change replaced.
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const change = useCallback((input: PluginChange) => {
    const work = async () => {
      try {
        const next = await client.current.change(input);
        setView(next);
        return next;
      } catch (error) {
        // A refusal can mean the page is out of date (files changed since it was read): show what is there now.
        await client.current.view().then((next) => next && setView(next), () => undefined);
        throw error;
      }
    };
    const mine = last.current.then(work);
    last.current = mine.catch(() => undefined);
    return mine;
  }, []);
  const start = useCallback((request: PluginStartRequest) => client.current.start(request), []);
  return { view, state, problem, change, start };
}
