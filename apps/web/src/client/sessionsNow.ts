/** What agents are on right now, read every few seconds while the page is in view (src/loop/sessionsNow.ts). */
import { useEffect, useState } from "react";
import type { SessionsNow } from "../contract/operator.ts";
import { useSource } from "./data.tsx";

/** With the host's own few seconds (server/sessionReads.ts), a change shows within about ten. */
const EVERY_MS = 5_000;
const OFF_MS = 60_000;

export interface SessionsNowRead {
  data: SessionsNow | null;
  /** reading: nothing came back yet. late: the last look failed, so `data` may be old. off: this host has no such reading, and is asked only once a minute, in case it was restarting. */
  state: "reading" | "ready" | "late" | "off";
  now: number;
}

export function useSessionsNow(): SessionsNowRead {
  const source = useSource();
  const [read, setRead] = useState<SessionsNowRead>(() => ({ data: null, state: source.sessionsNow ? "reading" : "off", now: Date.now() }));
  useEffect(() => {
    let gone = false;
    let asking = false;
    let offUntil = 0;
    const look = () => {
      if (asking || gone || Date.now() < offUntil || !source.sessionsNow || document.visibilityState !== "visible") return;
      asking = true;
      source.sessionsNow().then(
        (data) => { if (!gone) setRead({ data, state: "ready", now: Date.now() }); },
        (error: unknown) => {
          const off = (error as { code?: string } | null)?.code === "not_found";
          if (off) offUntil = Date.now() + OFF_MS;
          if (!gone) setRead((was) => ({ data: was.data, state: off ? "off" : "late", now: Date.now() }));
        }
      ).finally(() => { asking = false; });
    };
    look();
    const timer = setInterval(look, EVERY_MS);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
    };
  }, [source]);
  return read;
}
