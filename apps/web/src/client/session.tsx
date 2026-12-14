/**
 * Browser side of the shared session (src/contract/session.ts). Connects only
 * when the voice preview is on or this device is paired (or pairing), and the
 * host says the session is live; on fixtures or an older host it stays quiet
 * and every device works alone.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import {
  SESSION_EVENTS_PATH,
  SESSION_STATUS_PATH,
  SESSION_STREAM_PATH,
  type Device,
  type Focus,
  type SessionEvent,
  type SessionInput,
  type SessionRole,
  type SessionStatus
} from "../contract/session.ts";
import { deviceId } from "./labs.ts";
import { dropPair, reconcilePairs, rememberPair, sideOf } from "./pairing.ts";
import { useSourceWithRefresh } from "./data.tsx";

type FocusEvent = Extract<SessionEvent, { kind: "focus" }>;
type CaptionEvent = Extract<SessionEvent, { kind: "caption" }>;

export interface SessionCtx {
  live: boolean;
  connected: boolean;
  me: string;
  role: SessionRole;
  devices: Device[];
  /** The latest focus another device published. */
  theirFocus: FocusEvent | null;
  /** Subscribe to every event from other devices. Returns an unsubscribe. */
  onEvent: (fn: (ev: FocusEvent | CaptionEvent) => void) => () => void;
  /** held: the view is on the phone and the big screen holds (client/handoff.ts). */
  publishFocus: (focus: Focus, follow: boolean, held?: boolean) => void;
  /** speak: a paired phone asks its big screen to read this "said" line aloud (contract/session.ts). */
  publishCaption: (who: "heard" | "said", text: string, speak?: boolean) => void;
}

const Ctx = createContext<SessionCtx | null>(null);

/** `device` overrides this tab's id: a paired device uses its stable pairing id (client/pairing.ts). */
export function SessionProvider({ enabled, role, device, children }: { enabled: boolean; role: SessionRole; device?: string; children: ReactNode }) {
  const [live, setLive] = useState(false);
  const [connected, setConnected] = useState(false);
  const [devices, setDevices] = useState<Device[]>([]);
  const [theirFocus, setTheirFocus] = useState<FocusEvent | null>(null);
  const listeners = useRef(new Set<(ev: FocusEvent | CaptionEvent) => void>());
  const tab = useRef(deviceId()).current;
  const me = device ?? tab;
  const { refresh } = useSourceWithRefresh();

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void fetch(`${OPERATOR_API_PREFIX}${SESSION_STATUS_PATH}`)
      .then((r) => (r.ok ? (r.json() as Promise<SessionStatus>) : { live: false }))
      .catch(() => ({ live: false }))
      .then((s) => alive && setLive(s.live));
    return () => {
      alive = false;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !live || typeof EventSource === "undefined") return;
    // EventSource reconnects by itself and sends Last-Event-ID, so the hub replays what was missed.
    const es = new EventSource(`${OPERATOR_API_PREFIX}${SESSION_STREAM_PATH}?device=${encodeURIComponent(me)}&role=${role}`);
    es.onopen = () => {
      setConnected(true);
      // Pairs made while this stream was down, or forgotten by a host restart (client/pairing.ts).
      if (device) void reconcilePairs(me).catch(() => {});
    };
    es.onerror = () => setConnected(false);
    const parse = (e: MessageEvent<string>) => {
      try {
        return JSON.parse(e.data) as SessionEvent;
      } catch {
        return null;
      }
    };
    es.addEventListener("presence", (e) => {
      const ev = parse(e as MessageEvent<string>);
      if (ev?.kind === "presence") setDevices(ev.devices);
    });
    const relay = (e: Event) => {
      const ev = parse(e as MessageEvent<string>);
      if (!ev || (ev.kind !== "focus" && ev.kind !== "caption") || ev.device === me) return;
      if (ev.kind === "focus") setTheirFocus(ev);
      for (const fn of listeners.current) fn(ev);
    };
    es.addEventListener("focus", relay);
    es.addEventListener("caption", relay);
    // Pairing, from either side and live: a code accepted on the phone pairs the big screen, Forget on one side unpairs both.
    es.addEventListener("paired", (e) => {
      const ev = parse(e as MessageEvent<string>);
      if (ev?.kind === "paired" && sideOf(ev.pair, me)) rememberPair(ev.pair);
    });
    es.addEventListener("unpaired", (e) => {
      const ev = parse(e as MessageEvent<string>);
      if (ev?.kind === "unpaired" && sideOf(ev.pair, me)) dropPair(ev.pair.id);
    });
    es.addEventListener("changed", (e) => {
      const ev = parse(e as MessageEvent<string>);
      if (ev?.kind === "changed" && ev.device !== me) refresh();
    });
    return () => {
      es.close();
      setConnected(false);
    };
  }, [enabled, live, me, device, role, refresh]);

  const post = useCallback(
    (input: SessionInput) => {
      if (!live) return;
      void fetch(`${OPERATOR_API_PREFIX}${SESSION_EVENTS_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input)
      }).catch(() => {});
    },
    [live]
  );

  useEffect(() => {
    if (!live) return;
    const wrote = () => post({ kind: "changed", device: me, role });
    window.addEventListener("arcadia:wrote", wrote);
    return () => window.removeEventListener("arcadia:wrote", wrote);
  }, [live, post, me, role]);

  const value: SessionCtx = {
    live,
    connected,
    me,
    role,
    devices,
    theirFocus,
    onEvent: (fn) => {
      listeners.current.add(fn);
      return () => listeners.current.delete(fn);
    },
    publishFocus: (focus, follow, held) => post({ kind: "focus", device: me, role, focus, follow, ...(held ? { held: true } : {}) }),
    publishCaption: (who, text, speak) => post({ kind: "caption", device: me, role, who, text, ...(speak ? { speak: true } : {}) })
  };
  return <Ctx.Provider value={enabled ? value : null}>{children}</Ctx.Provider>;
}

/** Null when the voice preview is off. */
export function useSession(): SessionCtx | null {
  return useContext(Ctx);
}
