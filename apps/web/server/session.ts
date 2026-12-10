/**
 * The shared session hub (src/contract/session.ts): an in-memory, ordered,
 * resumable event stream for presence, focus and captions. Off unless the
 * host sets ARCADIA_OPERATOR_SESSION=1. It keeps the last `max` events in
 * memory only; a restart forgets them, which is fine because none is a record.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { checkSessionInput, type Device, type SessionEvent, type SessionInput, type SessionRole } from "../src/contract/session.ts";

export interface SessionHub {
  publish(input: SessionInput): SessionEvent;
  /** Holds the response open as a server-sent-event stream until the client leaves. */
  stream(req: IncomingMessage, res: ServerResponse, who: { device: string; role: SessionRole }): void;
  devices(): Device[];
  /** Closes every open stream (tests, shutdown). */
  close(): void;
}

export { checkSessionInput };

export function createSessionHub(opts: { max?: number; heartbeatMs?: number; now?: () => Date } = {}): SessionHub {
  const max = opts.max ?? 200;
  const now = opts.now ?? (() => new Date());
  const events: SessionEvent[] = [];
  const clients = new Set<{ res: ServerResponse; device: Device }>();
  let seq = 0;

  const write = (res: ServerResponse, ev: SessionEvent) => {
    res.write(`id: ${ev.seq}\nevent: ${ev.kind}\ndata: ${JSON.stringify(ev)}\n\n`);
  };

  const devices = (): Device[] => {
    const byId = new Map<string, Device>();
    for (const c of clients) byId.set(c.device.id, c.device);
    return [...byId.values()];
  };

  const append = (ev: SessionEvent) => {
    events.push(ev);
    if (events.length > max) events.splice(0, events.length - max);
    for (const c of clients) write(c.res, ev);
    return ev;
  };

  const presence = () => append({ kind: "presence", devices: devices(), seq: ++seq, at: now().toISOString() });

  return {
    publish(input) {
      return append({ ...input, seq: ++seq, at: now().toISOString() });
    },
    devices,
    stream(req, res, who) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-accel-buffering": "no"
      });
      res.write("retry: 2000\n\n");
      const last = Number(req.headers["last-event-id"] ?? new URL(req.url ?? "/", "http://l").searchParams.get("after") ?? 0);
      if (Number.isFinite(last) && last > 0 && last >= (events[0]?.seq ?? 1) - 1) {
        for (const ev of events) if (ev.seq > last) write(res, ev);
      } else {
        // A fresh device (or one that fell too far behind) gets the latest focus to start from.
        const focus = [...events].reverse().find((e) => e.kind === "focus");
        if (focus) write(res, focus);
      }
      const client = { res, device: { id: who.device, role: who.role, since: now().toISOString() } };
      clients.add(client);
      presence();
      const beat = setInterval(() => res.write(": ping\n\n"), opts.heartbeatMs ?? 20_000);
      beat.unref?.();
      const leave = () => {
        clearInterval(beat);
        if (clients.delete(client)) presence();
      };
      req.on("close", leave);
      res.on("close", leave);
    },
    close() {
      for (const c of [...clients]) c.res.end();
      clients.clear();
    }
  };
}

/** The hub, or undefined when the flag is off (the default). */
export function sessionFromEnv(env: NodeJS.ProcessEnv = process.env): SessionHub | undefined {
  return env.ARCADIA_OPERATOR_SESSION === "1" ? createSessionHub() : undefined;
}
