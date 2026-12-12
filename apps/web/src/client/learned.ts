/** Browser side of what Arcadia has learned (src/contract/learned.ts, server/learned.ts). */
import { useCallback, useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { LEARNED_ACT_PATH, LEARNED_PATH, type LearnedAct, type LearnedView, type Learning } from "../contract/learned.ts";
import { createFixtureLearned } from "../fixtures/learned.ts";
import { useOverHttp } from "./data.tsx";

export interface LearnedClient {
  /** null when the host keeps no learnings (off, or an older host). */
  view(project?: string): Promise<LearnedView | null>;
  act(input: LearnedAct): Promise<Learning>;
}

export function httpLearned(base = ""): LearnedClient {
  return {
    async view(project) {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${LEARNED_PATH}${project ? `?project=${encodeURIComponent(project)}` : ""}`);
      if (res.status === 404 || res.status === 503) return null;
      if (!res.ok) throw new Error(res.statusText);
      return (await res.json()) as LearnedView;
    },
    async act(input) {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${LEARNED_ACT_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
      const json = (await res.json().catch(() => ({}))) as Partial<Learning> & { message?: string };
      if (!res.ok || !json.id) throw new Error(json.message ?? res.statusText);
      return json as Learning;
    }
  };
}

let fixture: LearnedClient | null = null;
/** One read at a time per view: every mark and list on the page shares it when a change sends them all to read again. */
const inflight = new Map<string, Promise<LearnedView | null>>();
/** Counts changes: a read begun before the latest one is stale, and a fresher read is on its way. */
let generation = 0;
const shared = (client: LearnedClient, project?: string): Promise<LearnedView | null> => {
  const key = project ?? "";
  let p = inflight.get(key);
  if (!p) {
    const mine: Promise<LearnedView | null> = client.view(project).finally(() => {
      // A change may have cleared this entry and a newer read taken its place: leave that one.
      if (inflight.get(key) === mine) inflight.delete(key);
    });
    p = mine;
    inflight.set(key, p);
  }
  return p;
};
const changed = () => {
  generation += 1;
  inflight.clear();
  window.dispatchEvent(new Event(CHANGED));
};
const CHANGED = "arcadia:learned";

/**
 * What has been learned, for one Project (what applies there) or the whole
 * portfolio. Every view on the page reads again when any of them changes one,
 * and when the conversation brings a new mark.
 */
export function useLearned(project?: string): { view: LearnedView | null; state: "reading" | "ready" | "off" | "error"; act: (input: LearnedAct) => Promise<Learning> } {
  const overHttp = useOverHttp();
  const client = useRef<LearnedClient>(overHttp ? httpLearned() : (fixture ??= createFixtureLearned()));
  const [view, setView] = useState<LearnedView | null>(null);
  const [state, setState] = useState<"reading" | "ready" | "off" | "error">("reading");
  useEffect(() => {
    let live = true;
    // Another Project's learnings never stand in while this one's are read.
    setView(null);
    setState("reading");
    const read = () => {
      const asOf = generation;
      void shared(client.current, project)
        .then((v) => {
          if (!live || asOf !== generation) return;
          setView(v);
          setState(v ? "ready" : "off");
        })
        .catch(() => live && asOf === generation && setState((s) => (s === "ready" ? s : "error")));
    };
    read();
    window.addEventListener(CHANGED, read);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, read);
    };
  }, [project]);
  const act = useCallback(async (input: LearnedAct) => {
    const done = await client.current.act(input);
    // A read begun before the change would show the old state: every view reads afresh.
    changed();
    return done;
  }, []);
  return { view, state, act };
}

let pending = false;
/** Tells every Learned view to read again (a reply brought a new mark). */
export const learnedChanged = (): void => {
  // Many marks mounting together ask once.
  if (pending) return;
  pending = true;
  queueMicrotask(() => {
    pending = false;
    changed();
  });
};
