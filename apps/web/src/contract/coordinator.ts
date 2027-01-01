/**
 * The live coordinator stream, shared by server/coordinator.ts and the
 * browser. One POST answers with server-sent events, in this order:
 * `said` (the operator's stored message), any `tool` and `delta` events, then
 * one `reply` (the coordinator's stored message) or one `error`.
 */
import type { ConversationMessage, PersonaId } from "./operator.ts";

export const COORDINATOR_STATUS_PATH = "/coordinator" as const;
/** Below the API prefix; :slug is the Project. */
export const COORDINATOR_STREAM_PATH = /^\/projects\/([^/]+)\/conversation\/stream$/;
export const coordinatorStreamPath = (slug: string) => `/projects/${encodeURIComponent(slug)}/conversation/stream`;
export const START_IDEA_PATH = /^\/projects\/([^/]+)\/conversation\/ideas\/([^/]+)\/start$/;
export const startIdeaPath = (slug: string, messageId: string) => `/projects/${encodeURIComponent(slug)}/conversation/ideas/${encodeURIComponent(messageId)}/start`;

export interface CoordinatorStatus {
  /** False when the host runs without a coordinator; the room then uses the plain say verb. */
  live: boolean;
  persona: PersonaId | null;
  /** The coordinator may act on the operator's word (merge an approved PR, answer a card, launch a step, switch the loop). */
  actions?: boolean;
  /** The companion can take pictures (contract/ask.ts PICTURES_PATH). */
  pictures?: boolean;
  /** The host can work out which Project a message is about (ASK_ROUTE_PATH). */
  route?: boolean;
}

export type CoordinatorEvent =
  | { kind: "said"; message: ConversationMessage }
  | { kind: "tool"; name: string }
  | { kind: "delta"; text: string }
  | { kind: "reply"; message: ConversationMessage }
  /** The turn failed; `reply` is the stored system note that says so, when one was written. */
  | { kind: "error"; message: string; reply?: ConversationMessage };

/** Parses a server-sent-event stream into CoordinatorEvents. Unknown events are skipped. */
export async function* readCoordinatorEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<CoordinatorEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const ev = parseBlock(block);
        if (ev) yield ev;
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

const KINDS = new Set(["said", "tool", "delta", "reply", "error"]);

function parseBlock(block: string): CoordinatorEvent | null {
  let kind = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) kind = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  if (!KINDS.has(kind) || data.length === 0) return null;
  try {
    return { kind, ...(JSON.parse(data.join("\n")) as object) } as CoordinatorEvent;
  } catch {
    return null;
  }
}
