/**
 * "Show on big screen" and "Bring to phone" (docs/design/two-screen/README.md
 * §3.2, §4.3, §4.4): between a paired phone and big screen the current view
 * lives on one screen at a time. Sent to the big screen, the phone becomes the
 * remote; brought to the phone, the big screen holds. The same two verbs serve
 * the buttons and the voice. Moving the view is an ephemeral focus event: it
 * answers, sends and changes nothing, and grants nothing.
 *
 * On the session, a follow focus from one side of a pair to the other moves
 * the view: `held: true` puts it on the phone at `focus.hash` and the big
 * screen holds; without it the big screen shows `focus.hash` and the phone is
 * the remote.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Portfolio } from "../contract/operator.ts";
import type { Focus, PairSide } from "../contract/session.ts";
import { useRead } from "./data.tsx";
import { pairDeviceId, sideOf, usePairs } from "./pairing.ts";
import { href, usePlace, type Place } from "./router.ts";
import { useSession } from "./session.tsx";

/** Where a device is, in words, for the other devices in the session. */
export function placeLabel(place: Place, portfolio: Portfolio | null): string {
  if (place.name === "portfolio") return "the portfolio";
  if (place.name === "new") return "a new project";
  if (place.name === "remote") return "the remote";
  if (place.name === "pair") return "pairing";
  if (place.name === "learned") return "what Arcadia has learned";
  if (place.name === "plugins") return "plugins";
  if (place.name === "lab") return "the Lab";
  if (place.name === "health") return "Health & Status";
  if (place.name === "velocity") return "the portfolio's velocity";
  if (place.name === "releases") return "releases";
  if (place.name === "scheduled") return "scheduled work";
  if (place.name === "voice-menu") return "the voice menu";
  if (place.name === "everything") return "Everything";
  if (place.name === "activity") return "Activity";
  if (place.name === "sessions") return "Sessions";
  if (place.name === "vision") return place.project ? `${place.project} Vision` : "Portfolio Vision";
  if (place.name === "diary") return "Operator diary";
  if (place.name === "zen-talk") return "Talk with Arcadia";
  if (place.name === "next") return "the next step";
  if (place.name === "todo") return "the to-do list";
  if (place.name === "ask") return "a request";
  if (place.name === "brief") return "the morning brief";
  if (place.name === "settings") return "the shared settings";
  if (place.name === "board") return "the Focus Board";
  if (place.name === "display") return "the room display";
  const title = portfolio?.projects.find((p) => p.slug === place.slug)?.title ?? place.slug;
  if (place.sheet) return `${title}, a ${place.sheet.kind}`;
  return place.tab === "map" ? title : `${title}, ${place.tab}`;
}

// ---------- the big screen's held state: the view it gave to the phone ----------

let held: Focus | null = null;
const heldSubs = new Set<() => void>();

/** On the big screen: the view now on the phone, or null to show it here again. */
export function setHeld(next: Focus | null): void {
  if (held === next) return;
  held = next;
  for (const fn of heldSubs) fn();
}

export function useHeld(): Focus | null {
  return useSyncExternalStore(
    (fn) => {
      heldSubs.add(fn);
      return () => heldSubs.delete(fn);
    },
    () => held,
    () => null
  );
}

// ---------- the verbs ----------

/** Where to move the view: "here" and "other" are read from the device that heard it. */
export type HandoffTo = "stage" | "phone" | "here" | "other";

export interface Handoff {
  /** This device's side of its newest pair, or null when it isn't paired. */
  side: "stage" | "remote" | null;
  /** The other device of that pair. */
  other: PairSide | null;
  /** Which screen holds the view now. */
  viewOn: "stage" | "phone";
  /** On the phone: what its paired big screen last said it shows, or null while it hasn't. */
  stageView: Focus | null;
  /** Moves the view and returns the one sentence to say. Changes nothing when it can't move. */
  move: (to: HandoffTo) => string;
}

const UNKNOWN = "The big screen hasn't said what it shows yet, so nothing moved. Try again in a moment.";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function useHandoff(): Handoff {
  const session = useSession();
  const pairs = usePairs();
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const heldNow = useHeld();
  const me = pairs.length ? pairDeviceId() : "";
  const pair = pairs.find((p) => sideOf(p, me)) ?? null;
  const side = pair ? sideOf(pair, me) : null;
  const other = pair ? (side === "stage" ? pair.remote : pair.stage) : null;
  // What the paired big screen last said it shows (the phone's view of the stage).
  const theirs = session?.theirFocus;
  const stageFocus = side === "remote" && pair && theirs?.device === pair.stage.device ? theirs : null;
  // On the phone, the view is on the phone while it shows a place of its own. On the remote it is with
  // the big screen, even one that still holds a view it gave away: both verbs then move that view.
  const onPhone = side === "remote" && place.name !== "remote";
  const stageHolds = side === "remote" && !onPhone && !!stageFocus?.held;
  const viewOn: "stage" | "phone" = side === "stage" ? (heldNow ? "phone" : "stage") : onPhone ? "phone" : "stage";

  const move = (to: HandoffTo): string => {
    if (place.name === "diary") return "This diary is saved in this browser. Use Export all visits to share it.";
    if (!side || !other) return "Pair a phone and a big screen first: press Pair a phone on the big screen.";
    if (!session?.live) return "The shared session is off on this host, so the view can't move.";
    const target = to === "here" ? (side === "stage" ? "stage" : "phone") : to === "other" ? (viewOn === "stage" ? "phone" : "stage") : to;
    if (target === viewOn && !stageHolds) return target === "stage" ? "It's already on the big screen." : "It's already on your phone.";
    const here: Focus = { hash: href(place), cardId: null, label: placeLabel(place, portfolio.data ?? null) };
    if (side === "stage") {
      if (target === "phone") {
        setHeld(here);
        session.publishFocus(here, true, true);
        return `${cap(here.label)} is on ${other.name} now.`;
      }
      const back = heldNow ?? here;
      setHeld(null);
      session.publishFocus(back, true);
      if (window.location.hash !== back.hash) window.location.hash = back.hash.slice(1);
      return `Showing ${back.label} here.`;
    }
    if (target === "stage") {
      // From a place on the phone, that place; from the remote, the view the big screen holds.
      const view = onPhone ? here : stageFocus?.focus;
      if (!view) return UNKNOWN;
      session.publishFocus(view, true);
      window.location.hash = href({ name: "remote" }).slice(1);
      return `Showing ${view.label} on ${other.name}.`;
    }
    const view = stageFocus?.focus;
    // Never a made-up view: one the big screen hasn't named would replace what it really shows.
    if (!view) return UNKNOWN;
    session.publishFocus(view, true, true);
    window.location.hash = view.hash.slice(1);
    return `${cap(view.label)}, on your phone.`;
  };

  return { side, other, viewOn, stageView: stageFocus?.focus ?? null, move };
}

/**
 * The phone's half: when its paired big screen moves the view (the big
 * screen's own "Bring to phone", or "Show here" on a held stage), the phone
 * opens that view on its own, or becomes the remote again.
 */
export function useFollowStage(): void {
  const session = useSession();
  const pairs = usePairs();
  const me = pairs.length ? pairDeviceId() : "";
  const stages = pairs.filter((p) => sideOf(p, me) === "remote").map((p) => p.stage.device);
  const key = stages.join(",");
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const live = !!session?.live;
  useEffect(() => {
    if (!live || !key) return;
    const mine = new Set(key.split(","));
    return sessionRef.current?.onEvent((ev) => {
      if (ev.kind !== "focus" || !ev.follow || ev.role !== "stage" || !mine.has(ev.device)) return;
      const hash = ev.held ? ev.focus.hash : href({ name: "remote" });
      if (window.location.hash !== hash) window.location.hash = hash.slice(1);
    });
  }, [live, key]);
}
