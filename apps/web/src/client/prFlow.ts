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
      const json = (await res.json().catch(() => ({}))) as Partial<PrActResult> & { message?: string };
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

/** The PR flow, polled while the page is visible. Fixtures in the browser get an invented flow. */
export function usePrFlow(pollMs = 30_000): { view: PrFlowView; read: PrFlowRead; act: (input: PrActInput) => Promise<PrActResult> } {
  const overHttp = useOverHttp();
  const client = useRef<PrFlowClient>(overHttp ? httpPrFlow() : (fixture ??= createFixturePrFlow()));
  const [view, setView] = useState<PrFlowView>(PR_FLOW_OFF);
  const [answered, setAnswered] = useState<PrFlowRead>("reading");
  useEffect(() => {
    let live = true;
    let turn = 0;
    let off = false;
    const read = () => {
      // A host that says the flow is off stays off until the page reloads.
      if (off || document.visibilityState !== "visible") return;
      const asked = turn;
      client.current
        .view()
        .then((v) => {
          // An answer from before a merge was pressed is older than what the press brought back.
          if (!live || asked !== turn) return;
          off = !v.on;
          setView(v);
          setAnswered("ready");
        })
        .catch(() => {
          if (live && asked === turn) setAnswered("failed");
        });
    };
    read();
    const hear = (v: PrFlowView) => {
      turn += 1;
      setView(v);
      setAnswered("ready");
    };
    readers.add(hear);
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
    setView(result.view);
    setAnswered("ready");
    readers.forEach((hear) => hear(result.view));
    return result;
  }, []);
  return { view, read: answered, act };
}
