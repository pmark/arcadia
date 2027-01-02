/** Browser side of the PR flow (src/contract/prFlow.ts). */
import { useCallback, useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { PR_FLOW_ACT_PATH, PR_FLOW_OFF, PR_FLOW_PATH, type PrActInput, type PrActResult, type PrFlowView } from "../contract/prFlow.ts";
import { createFixturePrFlow } from "../fixtures/prFlow.ts";
import { useOverHttp } from "./data.tsx";

export interface PrFlowClient {
  view(): Promise<PrFlowView>;
  act(input: PrActInput): Promise<PrActResult>;
}

/** The server answered with a refusal before it could send the move to GitHub. */
export class PrActRefused extends Error {}

export function httpPrFlow(base = ""): PrFlowClient {
  return {
    async view() {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${PR_FLOW_PATH}`);
      // An older host without the route reads as off; any other failure is retried at the next poll.
      if (res.status === 404) return PR_FLOW_OFF;
      if (!res.ok) throw new Error(res.statusText);
      return (await res.json()) as PrFlowView;
    },
    async act(input) {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${PR_FLOW_ACT_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input)
      });
      const json = (await res.json().catch(() => ({}))) as Partial<PrActResult> & { error?: string; message?: string };
      if (json.ok === false && json.view) return json as PrActResult;
      const refused = (res.status === 400 && json.error === "invalid") ||
        (res.status === 403 && json.error === "forbidden") ||
        (res.status === 503 && json.error === "unavailable");
      if (refused && json.message) {
        throw new PrActRefused(json.message);
      }
      if (!res.ok || !json.view) throw new Error(json.message ?? json.line ?? res.statusText);
      return json as PrActResult;
    }
  };
}

let fixture: PrFlowClient | null = null;
/** An in-browser preview can bring a flow of its own (fixtures/ambient.ts). */
export const previewPrFlow = (client: PrFlowClient) => void (fixture = client);

/** Whether `view` is the host's own answer: not asked yet, answered, or the newest ask failed (the view is then the one before it). */
export type PrFlowRead = "reading" | "ready" | "failed";

/** Every screen reading the flow, so a merge pressed in one is known to all at once. */
const readers = new Set<(view: PrFlowView) => void>();
/** The newest answer any screen has had: a screen opened after a merge starts from it, not from nothing. */
let last: PrFlowView | null = null;
/** Asks are numbered as they are sent: an answer older than the newest one heard is dropped, whoever asked. */
let sent = 0;
let heard = 0;
/** Other tabs of this app hear a merge pressed here, and read the flow again. */
const CHANNEL = "arcadia.pr-flow";
let channel: BroadcastChannel | null | undefined;
function tabs(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL) : null;
  } catch {
    channel = null;
  }
  // Never what keeps a process (a test run) alive.
  (channel as { unref?: () => void } | null)?.unref?.();
  channel?.addEventListener("message", (event: MessageEvent<unknown>) => {
    const view = (event.data as { view?: PrFlowView } | null)?.view;
    if (view && typeof view === "object") {
      heard = ++sent;
      hearAll(view);
    }
  });
  return channel;
}
function hearAll(view: PrFlowView): void {
  last = view;
  readers.forEach((hear) => hear(view));
}
/** A merge (or any move) the host answered: every screen here and every other tab of the app shows it at once. */
export function tellAll(view: PrFlowView): void {
  heard = ++sent;
  hearAll(view);
  try {
    tabs()?.postMessage({ view });
  } catch {
    // Another tab reads it at its next poll.
  }
}
/** Tests start from nothing. */
export function forgetPrFlow(): void {
  last = null;
}

/** The PR flow, polled while the page is visible. Fixtures in the browser get an invented flow. */
export function usePrFlow(pollMs = 30_000): { view: PrFlowView; read: PrFlowRead; act: (input: PrActInput) => Promise<PrActResult> } {
  const overHttp = useOverHttp();
  const client = useRef<PrFlowClient>(overHttp ? httpPrFlow() : (fixture ??= createFixturePrFlow()));
  const [view, setView] = useState<PrFlowView>(() => last ?? PR_FLOW_OFF);
  const [answered, setAnswered] = useState<PrFlowRead>(() => (last ? "ready" : "reading"));
  useEffect(() => {
    let live = true;
    let off = false;
    const read = () => {
      // A host that says the flow is off stays off until the page reloads.
      if (off || document.visibilityState !== "visible") return;
      const mine = ++sent;
      client.current
        .view()
        .then((v) => {
          // An answer from before a merge was pressed is older than what the press brought back.
          if (!live || mine < heard) return;
          heard = mine;
          // Every screen here shows the same answer: the header's number and the page's are one.
          hearAll(v);
        })
        .catch(() => {
          if (live && mine > heard) setAnswered("failed");
        });
    };
    read();
    const hear = (v: PrFlowView) => {
      off = !v.on;
      setView(v);
      setAnswered("ready");
    };
    readers.add(hear);
    tabs();
    const timer = setInterval(read, pollMs);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      clearInterval(timer);
      readers.delete(hear);
      document.removeEventListener("visibilitychange", read);
    };
  }, [pollMs]);
  const act = useCallback(async (input: PrActInput) => {
    const result = await client.current.act(input);
    tellAll(result.view);
    return result;
  }, []);
  return { view, read: answered, act };
}
