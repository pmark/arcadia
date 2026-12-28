/**
 * Browser side of a Project's shared draft (contract/drafts.ts): one live
 * view per Project over the host's /drafts/stream, and the few writes the
 * Draft panel makes. Over a host only; on fixtures there is no draft.
 *
 * Live: EventSource pushes the whole view on every durable write, by anyone.
 * When the stream drops, EventSource comes back by itself with Last-Event-ID
 * and the host sends the current view at once, so nothing missed is lost.
 * Without EventSource, it reads every few seconds instead.
 *
 * Latency: each pushed view says when its revision was written (`at`); the
 * panel records how long after that it was drawn (`recordDrawn`), and
 * `draftLatency()` reports the p95 of the newest samples.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import {
  DRAFTS_CONSENT_PATH,
  DRAFTS_PATH,
  DRAFTS_STREAM_PATH,
  DRAFTS_SUBMIT_PATH,
  DRAFTS_WHY_PATH,
  type DraftOp,
  type DraftReceipt,
  type DraftScope,
  type DraftView,
  type DraftWhy
} from "../contract/drafts.ts";

export type DraftLink = "connecting" | "live" | "reconnecting" | "polling" | "off";

/** A refused draft write, with the service's refusal code (no-consent, excluded, stale, …). */
export class DraftWriteError extends Error {
  constructor(readonly refusal: string | null, message: string) {
    super(message);
    this.name = "DraftWriteError";
  }
}

const POLL_MS = 3000;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${OPERATOR_API_PREFIX}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { refusal?: string; message?: string };
  if (!res.ok) throw new DraftWriteError(json.refusal ?? null, json.message ?? res.statusText);
  return json;
}

/** A fresh request id for one write (the service replays a repeated one). */
export function draftRequestId(): string {
  return `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const draftClient = {
  async read(project: string): Promise<DraftView | null> {
    const res = await fetch(`${OPERATOR_API_PREFIX}${DRAFTS_PATH}?project=${encodeURIComponent(project)}`);
    if (res.status === 503 || res.status === 404) return null;
    if (!res.ok) throw new Error(res.statusText);
    return (await res.json()) as DraftView;
  },
  submit: (project: string, baseRevision: number, ops: DraftOp[], requestId = draftRequestId()) =>
    post<DraftReceipt>(DRAFTS_SUBMIT_PATH, { project, requestId, baseRevision, ops }),
  consent: (project: string, scope: DraftScope, state: "on" | "off", first = false) => post<DraftView>(DRAFTS_CONSENT_PATH, { project, scope, state, first }),
  async why(project: string, item: string): Promise<DraftWhy> {
    const res = await fetch(`${OPERATOR_API_PREFIX}${DRAFTS_WHY_PATH}?project=${encodeURIComponent(project)}&item=${encodeURIComponent(item)}`);
    const json = (await res.json().catch(() => ({}))) as DraftWhy & { message?: string };
    if (!res.ok) throw new Error(json.message ?? res.statusText);
    return json;
  }
};

// ---- visible update latency ----

const samples: number[] = [];
const SAMPLE_CAP = 200;

/** One drawn update: milliseconds from the durable write to the screen. */
export function recordDrawn(ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  samples.push(ms);
  if (samples.length > SAMPLE_CAP) samples.shift();
}

/** The p95 and count of the newest drawn updates, or null before any. */
export function draftLatency(): { p95: number; count: number } | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return { p95: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)], count: sorted.length };
}

export function resetDraftLatency(): void {
  samples.length = 0;
}

// ---- the live view ----

export interface LiveDraft {
  view: DraftView | null;
  link: DraftLink;
  /** True when this view arrived pushed, after the first one: the panel measures it. */
  pushed: boolean;
  /** Puts a view the panel already has (a write's answer) in place, unless a newer one arrived. */
  accept: (view: DraftView) => void;
}

/** Newer wins; the same revision is taken again only when something else (consent, the ask) changed. */
function newer(prev: DraftView | null, next: DraftView): boolean {
  if (!prev || prev.project !== next.project) return true;
  if (next.revision !== prev.revision) return next.revision > prev.revision;
  return next.asked !== prev.asked || next.consent.operator !== prev.consent.operator || next.consent.agents !== prev.consent.agents;
}

export function useLiveDraft(project: string, enabled: boolean): LiveDraft {
  const [state, setState] = useState<{ view: DraftView | null; pushed: boolean }>({ view: null, pushed: false });
  const [link, setLink] = useState<DraftLink>(enabled ? "connecting" : "off");
  const first = useRef(true);

  const take = useCallback((view: DraftView, pushed: boolean) => {
    setState((s) => (newer(s.view, view) ? { view, pushed } : s));
  }, []);

  useEffect(() => {
    first.current = true;
    setState({ view: null, pushed: false });
    if (!enabled) {
      setLink("off");
      return;
    }
    let alive = true;
    if (typeof EventSource === "undefined") {
      // No push here: read now, and again every few seconds while the host has drafts.
      setLink("polling");
      let timer: ReturnType<typeof setTimeout> | null = null;
      const read = () =>
        draftClient
          .read(project)
          .then((view) => {
            if (!alive) return;
            if (!view) return setLink("off");
            take(view, false);
            timer = setTimeout(() => void read(), POLL_MS);
          })
          .catch(() => alive && setLink("off"));
      void read();
      return () => {
        alive = false;
        if (timer) clearTimeout(timer);
      };
    }
    setLink("connecting");
    const es = new EventSource(`${OPERATOR_API_PREFIX}${DRAFTS_STREAM_PATH}?project=${encodeURIComponent(project)}`);
    es.onopen = () => alive && setLink("live");
    es.onerror = () => {
      if (!alive) return;
      // EventSource tries again by itself (CONNECTING); CLOSED means the host refused (drafts off, unknown Project).
      setLink(es.readyState === 2 ? "off" : "reconnecting");
    };
    es.addEventListener("draft", (e) => {
      let view: DraftView;
      try {
        view = JSON.parse((e as MessageEvent<string>).data) as DraftView;
      } catch {
        return;
      }
      if (!alive) return;
      setLink("live");
      take(view, !first.current);
      first.current = false;
    });
    return () => {
      alive = false;
      es.close();
    };
  }, [project, enabled, take]);

  return { view: state.view, pushed: state.pushed, link, accept: useCallback((view: DraftView) => take(view, false), [take]) };
}
