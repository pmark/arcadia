/**
 * The live side of a Project's shared draft (src/loop/drafts.ts) for the
 * Operator app: a server-sent event stream that pushes the DraftView as soon
 * as the draft is durably written, by anyone (the app, the coordinator, a
 * coding agent's `arcadia loop draft submit` in another process), and "Why",
 * which reads the one conversation exchange an item came from, on demand.
 *
 * No new service and no model: one stat of the draft file per watched Project
 * every `intervalMs` (100 ms by default), shared by every open stream of that
 * Project, and a full read only when the stat changes.
 *
 * Reconnects and missed events: every event carries the draft's revision as
 * its id, and each event is the whole current view, so a stream that comes
 * back (EventSource sends Last-Event-ID by itself) gets the current Design at
 * once, plus the list of changes it missed for the record.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { DraftRefusal, DRAFT_SOURCE, type DraftItem, type DraftView, type ProjectDrafts } from "../../../src/loop/drafts.ts";
import type { ConversationMessage, OperatorSource } from "../src/contract/operator.ts";
import type { DraftWhy, DraftWhyLine } from "../src/contract/drafts.ts";

export type DraftReader = Pick<ProjectDrafts, "context" | "stamp">;

interface Listener {
  res: ServerResponse;
}

interface Watch {
  stamp: string;
  timer: ReturnType<typeof setInterval>;
  listeners: Set<Listener>;
}

export interface DraftStreams {
  /** Serves GET /drafts/stream for one Project until the client goes away. */
  serve(slug: string, lastEventId: number | null, req: IncomingMessage, res: ServerResponse): void;
  /** Open streams, for tests and the host's own view. */
  open(): number;
  close(): void;
}

const HEARTBEAT_MS = 15_000;

function frame(view: DraftView): string {
  return `event: draft\nid: ${view.revision}\ndata: ${JSON.stringify(view)}\n\n`;
}

export function createDraftStreams(drafts: DraftReader, opts: { intervalMs?: number } = {}): DraftStreams {
  const intervalMs = opts.intervalMs ?? 100;
  const watches = new Map<string, Watch>();

  const tick = (slug: string) => {
    const watch = watches.get(slug);
    if (!watch) return;
    const stamp = drafts.stamp(slug);
    if (stamp === watch.stamp) return;
    watch.stamp = stamp;
    let view: DraftView;
    try {
      view = drafts.context(slug);
    } catch {
      // Mid-write or unreadable: the next tick reads it again.
      watch.stamp = "";
      return;
    }
    const data = frame(view);
    for (const l of watch.listeners) l.res.write(data);
  };

  const unwatch = (slug: string, listener: Listener) => {
    const watch = watches.get(slug);
    if (!watch) return;
    watch.listeners.delete(listener);
    if (watch.listeners.size === 0) {
      clearInterval(watch.timer);
      watches.delete(slug);
    }
  };

  return {
    serve(slug, lastEventId, req, res) {
      // Read first: an unknown Project or a bad revision refuses before the stream opens.
      const stamp = drafts.stamp(slug);
      const head = drafts.context(slug);
      const missed = lastEventId !== null && lastEventId < head.revision ? drafts.context(slug, lastEventId) : head;
      res.statusCode = 200;
      res.setHeader("content-type", "text/event-stream; charset=utf-8");
      res.setHeader("cache-control", "no-store");
      res.setHeader("x-accel-buffering", "no");
      res.flushHeaders?.();
      res.write(`retry: 1000\n\n`);
      res.write(frame(missed));
      const listener: Listener = { res };
      let watch = watches.get(slug);
      if (!watch) {
        watch = { stamp, timer: setInterval(() => tick(slug), intervalMs), listeners: new Set() };
        watch.timer.unref?.();
        watches.set(slug, watch);
      }
      watch.listeners.add(listener);
      const beat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
      beat.unref?.();
      const done = () => {
        clearInterval(beat);
        unwatch(slug, listener);
      };
      req.on("close", done);
      res.on("close", done);
    },
    open: () => [...watches.values()].reduce((n, w) => n + w.listeners.size, 0),
    close() {
      for (const [slug, watch] of watches) {
        for (const l of watch.listeners) l.res.end();
        clearInterval(watch.timer);
        watches.delete(slug);
      }
    }
  };
}

function textOf(message: ConversationMessage): string {
  return message.parts
    .filter((p): p is { kind: "text"; text: string } => p.kind === "text")
    .map((p) => p.text)
    .join("\n")
    .trim();
}

function lineOf(message: ConversationMessage): DraftWhyLine {
  const who = message.from.kind === "operator" ? "operator" : message.from.kind === "persona" ? message.from.persona : "system";
  return { messageId: message.id, at: message.at, from: who, text: textOf(message) };
}

/**
 * Why an item is in the draft: the operator's own words it came from (intent),
 * the one reply around them (context the coordinator said, never intent), and
 * the item's ref (evidence). Reads only this Project's conversation, only on
 * demand, and only the item's own exchange; anything it can't reach is said
 * plainly, never guessed.
 */
export async function draftWhy(drafts: Pick<ProjectDrafts, "context">, source: Pick<OperatorSource, "conversation">, slug: string, itemId: string): Promise<DraftWhy> {
  const view = drafts.context(slug);
  const item: DraftItem | undefined = view.design.items.find((i) => i.id === itemId);
  if (!item) throw new DraftRefusal("invalid", `No item ${itemId} in ${slug}'s draft.`);
  const evidence = item.ref ? { ref: item.ref, ...(item.refRevision ? { refRevision: item.refRevision } : {}) } : null;
  const base = { kind: "draft-why" as const, project: slug, itemId, by: item.by, evidence };
  if (!item.source) {
    return { ...base, intent: null, context: [], source: { state: "none", reason: `No conversation is recorded for this item: ${item.by.surface === "operator" ? "it was added by hand" : `${item.by.surface} added it`}.` } };
  }
  if (!DRAFT_SOURCE.test(item.source)) return { ...base, intent: null, context: [], source: { state: "inaccessible", reason: "Its source isn't a message of this Project's conversation." } };
  const messageId = item.source.slice("msg:".length);
  let messages: ConversationMessage[];
  try {
    // This Project's conversation only: a message of another Project is never found here.
    messages = await source.conversation(slug);
  } catch (error) {
    return { ...base, intent: null, context: [], source: { state: "inaccessible", reason: `The conversation couldn't be read: ${error instanceof Error ? error.message : String(error)}` } };
  }
  const at = messages.findIndex((m) => m.id === messageId && m.project === slug);
  if (at < 0) return { ...base, intent: null, context: [], source: { state: "inaccessible", reason: "That message isn't in this Project's conversation any more (or never was), so its words can't be shown." } };
  const said = messages[at];
  let neighbour: ConversationMessage | undefined;
  if (said.from.kind === "operator") {
    // The next operator message starts another exchange. System notes aren't replies.
    const next = messages.slice(at + 1).find((m) => m.project === slug && m.from.kind !== "system");
    if (next?.from.kind === "persona") neighbour = next;
  } else {
    neighbour = messages.slice(0, at).reverse().find((m) => m.project === slug && m.from.kind === "operator");
  }
  const operatorLine = said.from.kind === "operator" ? said : neighbour?.from.kind === "operator" ? neighbour : null;
  const other = [said, neighbour].filter((m): m is ConversationMessage => Boolean(m) && m !== operatorLine);
  return {
    ...base,
    intent: operatorLine ? lineOf(operatorLine) : null,
    context: other.map(lineOf),
    source: { state: "available", messageId }
  };
}
