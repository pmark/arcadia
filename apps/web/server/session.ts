/**
 * The shared session hub (src/contract/session.ts): an in-memory, ordered,
 * resumable event stream for presence, focus and captions. Off unless the
 * host sets ARCADIA_OPERATOR_SESSION=1. It keeps the last `max` events in
 * memory only; a restart forgets them, which is fine because none is a record.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes, randomInt } from "node:crypto";
import {
  checkSessionInput,
  PAIR_CODE_TTL_MS,
  PAIR_MAX_TRIES,
  type Device,
  type Pair,
  type PairOffer,
  type PairSide,
  type SessionEvent,
  type SessionInput,
  type SessionRole
} from "../src/contract/session.ts";
import { OperatorError } from "../src/contract/operator.ts";

export interface SessionHub {
  publish(input: SessionInput): SessionEvent;
  /** Holds the response open as a server-sent-event stream until the client leaves. */
  stream(req: IncomingMessage, res: ServerResponse, who: { device: string; role: SessionRole }): void;
  devices(): Device[];
  /** The big screen asks for a pairing code. Replaces this screen's older code. */
  offer(stage: PairSide): PairOffer;
  /** The phone enters a code. Single use; publishes `paired`. */
  accept(code: string, remote: PairSide): Pair;
  /** A pair both sides remember, offered back after a host restart. Refused once forgotten. */
  restore(pair: Omit<Pair, "since">): Pair;
  pairs(): Pair[];
  /** Forget, from either side of the pair; publishes `unpaired`. */
  forget(id: string, by: string): Pair[];
  /** Closes every open stream (tests, shutdown). */
  close(): void;
}

export { checkSessionInput };

export function createSessionHub(opts: { max?: number; heartbeatMs?: number; now?: () => Date; pairBase?: string | null } = {}): SessionHub {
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

  // Pairing (docs/design/two-screen/README.md §3.1): in memory only, like everything here.
  const offers = new Map<string, { stage: PairSide; expires: number }>();
  const pairs = new Map<string, Pair>();
  const forgotten = new Set<string>();
  let wrong = 0;
  const sweep = () => {
    const t = now().getTime();
    for (const [code, o] of offers) if (o.expires <= t) offers.delete(code);
    if (offers.size === 0) wrong = 0;
  };
  /** One phone drives one stage: a new pair replaces this phone's pair with the same stage. */
  const add = (pair: Pair) => {
    for (const [id, p] of pairs) if (p.stage.device === pair.stage.device && p.remote.device === pair.remote.device) pairs.delete(id);
    pairs.set(pair.id, pair);
    append({ kind: "paired", pair, seq: ++seq, at: now().toISOString() });
    return pair;
  };

  return {
    offer(stage) {
      // A code holds only the tailnet link (§3.1 rule 2): never a loopback address, and no code without one.
      if (!opts.pairBase) throw new OperatorError("unavailable", "Phone pairing needs Tailscale. Run the installer's phone step.");
      sweep();
      for (const [code, o] of offers) if (o.stage.device === stage.device) offers.delete(code);
      if (offers.size >= 50) throw new OperatorError("unavailable", "Too many pairing codes are open. Try again in two minutes.");
      let code: string;
      do code = String(randomInt(0, 10_000)).padStart(4, "0");
      while (offers.has(code));
      const expires = now().getTime() + PAIR_CODE_TTL_MS;
      offers.set(code, { stage, expires });
      return { code, url: `${opts.pairBase}/#/pair/${code}`, expiresAt: new Date(expires).toISOString() };
    },
    accept(code, remote) {
      sweep();
      const o = offers.get(code);
      if (!o) {
        // Guessing: the fifth wrong code voids every open one, so the big screen must show a new one.
        if (offers.size > 0 && ++wrong >= PAIR_MAX_TRIES) offers.clear();
        throw new OperatorError("not_found", "That code didn't match. Check the big screen for a new one.");
      }
      if (o.stage.device === remote.device) throw new OperatorError("invalid", "Enter the code on your phone, not on the screen that shows it.");
      offers.delete(code);
      return add({ id: `pair-${randomBytes(6).toString("hex")}`, stage: o.stage, remote, since: now().toISOString() });
    },
    restore(pair) {
      const have = pairs.get(pair.id);
      if (have) return have;
      if (forgotten.has(pair.id)) throw new OperatorError("not_found", "This pair was forgotten. Pair again with a new code.");
      return add({ ...pair, since: now().toISOString() });
    },
    pairs: () => [...pairs.values()],
    forget(id, by) {
      const pair = pairs.get(id);
      if (!pair) throw new OperatorError("not_found", "No such pair. It may already be forgotten.");
      if (by !== pair.stage.device && by !== pair.remote.device) throw new OperatorError("invalid", "Only a device in the pair can forget it.");
      pairs.delete(id);
      forgotten.add(id);
      append({ kind: "unpaired", pair, by, seq: ++seq, at: now().toISOString() });
      return [...pairs.values()];
    },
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
        // A fresh device (or one that fell too far behind) gets the latest focus to start from:
        // where things are, never a stale command to move ("Show on big screen", "Bring to phone").
        const focus = [...events].reverse().find((e) => e.kind === "focus");
        if (focus) write(res, { ...focus, follow: false });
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

/**
 * The hub, or undefined when it is off. ARCADIA_OPERATOR_SESSION=1 turns it
 * on; with a tailnet link to put in pairing codes (`pairBase`) it is on unless
 * ARCADIA_OPERATOR_SESSION=0 (docs/design/two-screen/README.md §3.1 rule 6).
 */
export function sessionFromEnv(env: NodeJS.ProcessEnv = process.env, pairBase: string | null = null): SessionHub | undefined {
  const flag = env.ARCADIA_OPERATOR_SESSION;
  return flag === "1" || (flag !== "0" && pairBase) ? createSessionHub({ pairBase }) : undefined;
}

/**
 * The tailnet link a pairing code opens: the first allowed host that is a
 * tailnet name, on the app's port (install.sh serves the same port over
 * `tailscale serve --https`). Never a loopback address, and null without one.
 */
export function pairBaseFor(allowedHosts: string[] | undefined, port: number): string | null {
  const host = (allowedHosts ?? []).map((h) => h.trim().toLowerCase()).find((h) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(h));
  return host ? `https://${host}:${port}` : null;
}
