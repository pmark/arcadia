/**
 * Browser side of the app's Update press (src/contract/appUpdate.ts).
 *
 * Polled while the page is visible. Once the host comes back running newer
 * code, the page reloads itself onto the new build, but never over something
 * the operator would lose: an answer still in its Undo window, words typed
 * and not sent, or work held in reloadHolds.ts. Until then the button offers
 * one press, and the page reloads by itself once nothing is held. Every open page follows,
 * whichever device pressed.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { APP_UPDATE_OFF, APP_UPDATE_PATH, type AppUpdateView } from "../contract/appUpdate.ts";
import { pendingAnswers } from "./answerSoon.ts";
import { reloadHeld } from "./reloadHolds.ts";
import { useOverHttp } from "./data.tsx";

export interface AppUpdateClient {
  view(): Promise<AppUpdateView>;
  update(): Promise<AppUpdateView>;
}

export function httpAppUpdate(base = ""): AppUpdateClient {
  const call = async (method: "GET" | "POST") => {
    const res = await fetch(`${base}${OPERATOR_API_PREFIX}${APP_UPDATE_PATH}`,
      method === "POST" ? { method, cache: "no-store", headers: { "content-type": "application/json" }, body: "{}" } : { cache: "no-store" });
    // An older host without the route can't update itself.
    if (res.status === 404) return APP_UPDATE_OFF;
    const json = (await res.json().catch(() => ({}))) as AppUpdateView & { message?: string };
    if (!res.ok) throw new Error(json.message ?? res.statusText);
    return json;
  };
  return { view: () => call("GET"), update: () => call("POST") };
}

/** An invented host for the in-browser preview: three changes behind, a short wait on a review, then back. */
export function createFixtureAppUpdate(stepMs = 2500): AppUpdateClient {
  let view: AppUpdateView = { on: true, running: "a1b2c3d", latest: "f6e5d4c", behind: 3, state: "behind", waitingOn: [] };
  let pressedAt = 0;
  const now = () => {
    if (!pressedAt) return view;
    const t = Date.now() - pressedAt;
    if (t < stepMs) return { ...view, state: "preparing" as const };
    if (t < 2 * stepMs) return { ...view, state: "waiting" as const, waitingOn: ["a review"] };
    if (t < 3 * stepMs) throw new Error("restarting"); // the host is down for a moment
    pressedAt = 0;
    view = { on: true, running: "f6e5d4c", latest: "f6e5d4c", behind: 0, state: "current", waitingOn: [] };
    return view;
  };
  return {
    view: async () => now(),
    update: async () => {
      if (!pressedAt && view.behind > 0) pressedAt = Date.now();
      return now();
    }
  };
}

/** Nothing on the page would be lost by reloading it now. */
export function safeToReload(doc: Document = document): boolean {
  if (pendingAnswers() > 0 || reloadHeld()) return false;
  for (const el of doc.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("textarea, input[type=text], input[type=search], input:not([type])")) {
    if (el.value.trim() !== "") return false;
  }
  return true;
}

export type AppUpdatePhase =
  /** Nothing to show. */
  | "hidden"
  | "behind"
  | "updating"
  | "failed"
  /** The host runs newer code than this page; one press reloads it. */
  | "reload";

let fixture: AppUpdateClient | null = null;

/** Whether an update is under way, for Arcadia's home mark to ping meanwhile. */
let updatingNow = false;
const updatingSubs = new Set<() => void>();
export function useUpdating(): boolean {
  return useSyncExternalStore(
    (f) => {
      updatingSubs.add(f);
      return () => updatingSubs.delete(f);
    },
    () => updatingNow,
    () => false
  );
}

export function useAppUpdate(pollMs = 60_000, fastMs = 2000): { view: AppUpdateView; phase: AppUpdatePhase; press: () => void } {
  const overHttp = useOverHttp();
  const client = useRef<AppUpdateClient>(overHttp ? httpAppUpdate() : (fixture ??= createFixtureAppUpdate()));
  const [view, setView] = useState<AppUpdateView>(APP_UPDATE_OFF);
  /** The commit this page first saw the host running; a different one means the host restarted onto new code. */
  const loadedOn = useRef<string | null>(null);
  const [pressed, setPressed] = useState(false);
  const [down, setDown] = useState(false);
  const [newer, setNewer] = useState(false);

  const take = useCallback((v: AppUpdateView) => {
    setDown(false);
    setView(v);
    if (!v.on || !v.running) return;
    loadedOn.current ??= v.running;
    if (v.running !== loadedOn.current) setNewer(true);
  }, []);

  const updating = pressed || down || ["preparing", "waiting", "restarting"].includes(view.state);

  useEffect(() => {
    let live = true;
    // The first read happens even in a hidden tab: it records the commit this page was loaded on.
    let first = loadedOn.current === null;
    const read = () => {
      if (!first && document.visibilityState !== "visible") return;
      first = false;
      client.current
        .view()
        .then((v) => live && take(v))
        .catch(() => live && updating && setDown(true));
    };
    read();
    const timer = setInterval(read, updating ? fastMs : pollMs);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [pollMs, fastMs, updating, take]);

  // Back on newer code: reload onto the new build when nothing would be lost, else wait for a press.
  // Held work (a draft, a reply on its way) postpones it; the check repeats until it is safe or pressed.
  useEffect(() => {
    if (!newer) return;
    const tryNow = () => {
      if (safeToReload()) window.location.reload();
    };
    tryNow();
    const timer = setInterval(tryNow, fastMs);
    return () => clearInterval(timer);
  }, [newer, fastMs]);

  const press = useCallback(() => {
    if (newer) {
      window.location.reload();
      return;
    }
    setPressed(true);
    client.current
      .update()
      .then(take)
      .catch(() => setDown(true))
      .finally(() => setPressed(false));
  }, [newer, take]);

  const phase: AppUpdatePhase = newer
    ? "reload"
    : !view.on
      ? "hidden"
      : updating
        ? "updating"
        : view.state === "failed"
          ? "failed"
          : view.behind > 0
            ? "behind"
            : "hidden";
  useEffect(() => {
    updatingNow = phase === "updating";
    updatingSubs.forEach((f) => f());
  }, [phase]);
  return { view, phase, press };
}
