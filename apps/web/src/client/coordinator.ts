/** Browser side of the live coordinator stream (src/contract/coordinator.ts). */
import { useEffect, useState } from "react";
import { OPERATOR_API_PREFIX, OperatorError } from "../contract/operator.ts";
import {
  COORDINATOR_STATUS_PATH,
  coordinatorStreamPath,
  readCoordinatorEvents,
  startIdeaPath,
  type CoordinatorEvent,
  type CoordinatorStatus
} from "../contract/coordinator.ts";
import type { TurnInput } from "../contract/ask.ts";

const OFF: CoordinatorStatus = { live: false, persona: null };
let cached: Promise<CoordinatorStatus> | null = null;

/** Asked once per page. Any failure (fixtures in the browser, an older host) reads as off. */
export function coordinatorStatus(base = ""): Promise<CoordinatorStatus> {
  return (cached ??= fetch(`${base}${OPERATOR_API_PREFIX}${COORDINATOR_STATUS_PATH}`)
    .then((r) => (r.ok ? (r.json() as Promise<CoordinatorStatus>) : OFF))
    .catch(() => OFF));
}

export async function startConversationIdea(slug: string, messageId: string): Promise<{ taskId: string }> {
  const res = await fetch(`${OPERATOR_API_PREFIX}${startIdeaPath(slug, messageId)}`, { method: "POST", headers: { "content-type": "application/json" } });
  if (!res.ok) {
    const error = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(error.message ?? res.statusText);
  }
  return res.json() as Promise<{ taskId: string }>;
}

/**
 * The host's coordinator status. `known` is true only once a host has
 * answered the lookup over HTTP, so nothing claims the coordinator is
 * unavailable on a guess: before the answer, and off HTTP (fixtures, with no
 * host to ask), it is false.
 */
export function useCoordinatorStatus(enabled: boolean): CoordinatorStatus & { known: boolean } {
  const [status, setStatus] = useState<CoordinatorStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void coordinatorStatus().then((s) => live && setStatus(s));
    return () => {
      live = false;
    };
  }, [enabled]);
  return status ? { ...status, known: true } : { ...OFF, known: false };
}

/** One turn: posts the operator's words (with what they are about and their pictures) and yields the coordinator's events as they arrive. */
export async function* streamTurn(slug: string, input: TurnInput, signal?: AbortSignal, base = ""): AsyncGenerator<CoordinatorEvent> {
  const res = await fetch(`${base}${OPERATOR_API_PREFIX}${coordinatorStreamPath(slug)}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(input),
    signal
  });
  if (!res.ok || !res.body) {
    const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    const code = (["not_found", "invalid", "conflict", "unavailable"] as const).find((c) => c === json.error) ?? "unavailable";
    throw new OperatorError(code, json.message ?? res.statusText);
  }
  yield* readCoordinatorEvents(res.body);
}
